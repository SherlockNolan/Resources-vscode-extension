import { randomUUID } from 'node:crypto'
import { isIPv6 } from 'node:net'
import type { Memento } from 'vscode'
import { tr } from '../i18n'
import { forward, suggestPort, type Endpoint } from './forward'
import { validPort, type Draft, type Rule, type Tunnel } from './types'

const prefix = 'routes.'
type Runtime = {
  rule: Rule
  phase: Tunnel['phase']
  port?: number
  error?: string
  owner?: Endpoint
  close?: () => Promise<void>
}

function clean(d: Draft): Draft {
  const { host, remote, local, target, name } = d
  if (
    typeof host !== 'string' ||
    !host ||
    !validPort(remote) ||
    (local !== 0 && !validPort(local)) ||
    typeof target !== 'string' ||
    target.length > 253 ||
    (!/^[\w.-]+$/.test(target) && !isIPv6(target)) ||
    typeof name !== 'string' ||
    name.length > 100 ||
    /[\0\r\n]/.test(name)
  )
    throw Error(tr('Check the host and port numbers'))
  return { host, remote, local, target, name: name.trim() }
}

export class Tunnels {
  private records = new Map<string, Runtime>()
  private disposed = false
  private queue = Promise.resolve()
  constructor(
    private store: Memento,
    private exe: string,
    private session: (host: string) => Endpoint | undefined,
    private changed: () => void,
  ) {
    for (const key of store.keys()) {
      if (!key.startsWith(prefix)) continue
      const host = key.slice(prefix.length)
      const values = store.get<unknown[]>(key)
      if (!Array.isArray(values)) continue
      for (const value of values) {
        // 0.2.x stored local:target:remote strings. Convert only when saving this server.
        try {
          let rule: Rule
          if (typeof value === 'string') {
            const [local, target, remote] = value.split(':')
            rule = {
              ...clean({ host, local: Number(local), target, remote: Number(remote), name: '' }),
              id: 'legacy-' + JSON.stringify([host, value]),
            }
          } else {
            const old = value as Rule
            if (typeof old.id !== 'string' || !old.id) continue
            rule = { ...clean({ ...old, host }), id: old.id }
          }
          this.records.set(rule.id, { rule, phase: 'Stopped' })
        } catch {
          /* Ignore malformed entries without initiating a connection. */
        }
      }
    }
  }
  list(): Tunnel[] {
    return Array.from(this.records.values(), ({ rule, phase, error, port }) => ({
      ...rule,
      phase,
      error,
      port,
    }))
  }
  get(id: string) {
    const row = this.records.get(id)
    if (!row) throw Error(tr('Tunnel no longer exists'))
    return row
  }
  count(host?: string) {
    let count = 0
    for (const r of this.records.values())
      if (r.phase === 'Running' && (!host || r.rule.host === host)) count++
    return count
  }
  preview(port: number, except?: string) {
    return suggestPort(port, (n) => {
      for (const r of this.records.values()) {
        if (r.port === n && r.rule.id !== except && r.phase !== 'Failed') return true
      }
      return false
    })
  }
  // Serialize short storage updates and port reservations, never the SSH handshake.
  private serial<T>(fn: () => Promise<T>) {
    const result = this.queue.then(() => {
      if (this.disposed) throw Error(tr('The session is closed'))
      return fn()
    })
    this.queue = result.then(
      () => {},
      () => {},
    )
    return result
  }
  private async persist(host: string, id: string, next?: Rule) {
    const rules = [...this.records.values()].map((r) => r.rule).filter((r) => r.host === host)
    if (next) {
      if (
        rules.some(
          (x) =>
            x.id !== id && x.local === next.local && x.target === next.target && x.remote === next.remote,
        )
      )
        throw Error(tr('This tunnel already exists'))
      const index = rules.findIndex((x) => x.id === id)
      if (index < 0) rules.push(next)
      else rules[index] = next
    }
    const stored = next ? rules : rules.filter((r) => r.id !== id)
    await this.store.update(prefix + host, stored.length ? stored : undefined)
  }
  save(draft: Draft, id?: string, start = false) {
    return this.serial(async () => {
      const data = clean(draft)
      const old = id ? this.get(id) : undefined
      if (old && old.rule.host !== data.host) throw Error(tr('Invalid SSH host alias'))
      if (!old && !this.session(data.host)?.online) throw Error(tr('Connect to the server first'))
      const rule = { ...data, id: old?.rule.id ?? randomUUID() }
      await this.persist(rule.host, rule.id, rule)
      const r: Runtime = old || { rule, phase: 'Stopped' }
      const same =
        old &&
        old.rule.local === rule.local &&
        old.rule.target === rule.target &&
        old.rule.remote === rule.remote
      if (!same && old) await this.stop(r)
      r.rule = rule
      this.records.set(rule.id, r)
      if (start && r.phase !== 'Running' && r.phase !== 'Starting') await this.launch(r)
      this.changed()
      return rule.id
    })
  }
  rename(id: string, name: string) {
    return this.serial(async () => {
      const row = this.get(id)
      const rule = { ...clean({ ...row.rule, name }), id }
      await this.persist(rule.host, id, rule)
      row.rule = rule
      this.changed()
    })
  }
  run(id: string, action: 'start' | 'stop' | 'restart' | 'delete') {
    return this.serial(async () => {
      const row = this.get(id)
      if (action === 'delete') await this.persist(row.rule.host, id)
      if (action !== 'start') await this.stop(row)
      if (action === 'delete') this.records.delete(id)
      if (action === 'start' || action === 'restart') await this.launch(row)
      this.changed()
    })
  }
  private async stop(r: Runtime) {
    const close = r.close
    r.close = r.owner = r.error = r.port = undefined
    r.phase = 'Stopped'
    await close?.()
  }
  private async launch(r: Runtime, resume = false) {
    const rule = r.rule
    const owner = this.session(rule.host)
    if (
      this.disposed ||
      r.close ||
      !owner?.online ||
      (resume && (owner !== r.owner || r.phase !== 'Reconnecting'))
    )
      return
    r.error = undefined
    r.phase = 'Starting'
    r.owner = owner
    this.changed()
    try {
      const fixed = rule.local || (resume && r.port) || 0
      const port = await this.preview(fixed || rule.remote, rule.id)
      if (this.disposed || !owner.online || owner !== r.owner || this.session(rule.host) !== owner) return
      if (fixed && fixed !== port)
        throw Error(tr('Local port {0} is unavailable. Edit the tunnel to use {1} or Auto.', fixed, port))
      r.port = port
      const close = forward(this.exe, owner, rule, port, (event, error) => {
        if (this.disposed || r.close !== close) return
        r.error = error
        if (event === 'listening') r.phase = 'Running'
        if (event === 'error') {
          // Retain an active tunnel's owner until the SSH session reports a drop.
          if (r.phase !== 'Running') r.owner = undefined
          r.phase = 'Failed'
          r.close = undefined
        }
        this.changed()
      })
      r.close = close
    } catch (error) {
      if (r.owner !== owner || !owner.online || this.disposed) return
      r.owner = undefined
      r.phase = 'Failed'
      r.error = (error as Error).message
      this.changed()
    }
  }
  sync() {
    for (const r of this.records.values()) {
      if (!r.owner) continue
      const current = this.session(r.rule.host)
      if (current !== r.owner) {
        // A manual disconnect or a replacement session cancels any intent to resume.
        void this.stop(r)
      } else if (!current.online && r.phase !== 'Reconnecting') {
        const close = r.close
        r.close = r.error = undefined
        r.phase = 'Reconnecting'
        if (close) {
          const pending = close()
          void this.serial(() => pending)
        }
      } else if (current.online && r.phase === 'Reconnecting') {
        void this.serial(() => this.launch(r, true))
      }
    }
    this.changed()
  }
  dispose() {
    this.disposed = true
    for (const row of this.records.values()) void this.stop(row)
  }
}
