import * as v from 'vscode'
import { tr } from '../i18n'
import { settings, safely, report } from './connections'
import type { Session } from './ssh'
import type { ResourceCatalog } from './resources'
import type { Profile } from '../files/profiles'

export function withParents(hosts: Iterable<string>, parent: (host: string) => string | undefined) {
  const set = new Set(hosts)
  for (const host of set) {
    const owner = parent(host)
    if (owner) set.add(owner)
  }
  return set
}

// Only explicit profile opens start connections. Profile edits can refresh the UI without network I/O.
export class ProfileRuntime {
  private version = 0
  private observed = new WeakSet<Session>()
  private autoOpened?: string
  private subscription
  private loading = new Map<string, Promise<Session | undefined>>()
  private get hosts() {
    return this.catalog.sessions
  }
  private get profiles() {
    return this.catalog.profiles
  }
  private parent = (host: string) => {
    const target = this.hosts.targets.get(host)
    return target?.kind === 'docker' ? target.owner : undefined
  }
  constructor(
    private catalog: ResourceCatalog,
    private start: (s: Session) => void,
    private impact: (host: string) => string[],
  ) {
    this.profiles.prepareSwitch = (p) => this.prepare(p)
    this.subscription = this.hosts.onChange((host) => {
      if (!host) return
      const s = this.hosts.monitor(host)
      if (!s?.online || this.observed.has(s)) return
      this.observed.add(s)
      const p = this.profiles.opened
      if (p && this.autoOpened === p.id && this.catalog.members(p).has(host)) this.collect(s)
    })
  }
  private collect(s: Session) {
    if (!s.online || s.monitoring || !settings().get('profiles.autoMonitor', true)) return
    if (s.workspace && (!s.workspace.info || !settings().get('remote.autoMonitor', true))) return
    try {
      this.start(s)
    } catch (e) {
      report(e)
    }
  }
  private async prepare(next: Profile) {
    const prev = this.profiles.opened
    const outgoing = prev ? this.catalog.members(prev) : new Set<string>()
    const members = this.catalog.members(next)
    const required = withParents(members, this.parent)
    const old = [...outgoing].filter((h) => !members.has(h))
    const policy = settings().get<string>('profiles.onSwitch', 'stopMonitoring')
    const disconnect = new Map<string, Session>()
    if (policy === 'disconnect') {
      const affected = new Set(old.filter((h) => !required.has(h)))
      // Closing the host also closes its Docker sessions. Never include a separate task's container.
      for (const child of this.hosts.all.keys()) {
        const owner = this.parent(child)
        if (owner && !affected.has(child)) affected.delete(owner)
      }
      for (const host of affected) {
        const s = this.hosts.monitor(host)
        if (host && s && !s.workspace) disconnect.set(host, s)
      }
      if (disconnect.size) {
        const detail = () =>
          [...disconnect.keys()]
            .map((host) => {
              const items = this.impact(host)
              return host + (items.length ? '\n  ' + items.join('\n  ') : '')
            })
            .join('\n\n')
        const keep = tr('Keep Connected')
        const close = tr('Disconnect')
        const before = detail()
        const choice = await v.window.showWarningMessage(
          tr('Disconnect environments before switching to {0}?', this.profiles.title(next)),
          {
            modal: true,
            detail:
              before +
              '\n\n' +
              tr('Disconnecting can interrupt remote tasks. Cancel to stay in this profile.'),
          },
          keep,
          close,
        )
        if (choice !== keep && choice !== close) return false
        // Never close a new session or an unlisted container after a delayed answer.
        if (choice === keep || before !== detail()) disconnect.clear()
      }
    }
    return () => {
      const generation = ++this.version
      this.autoOpened = next.id
      this.observed = new WeakSet()
      const selected = this.catalog.members(this.profiles.active)
      const live = withParents(selected, this.parent)
      for (const [host, s] of disconnect) {
        if (live.has(host) || s !== this.hosts.monitor(host)) continue
        const children = [...this.hosts.all].filter(([child]) => this.parent(child) === host)
        if (
          children.some(([id, child]) => !disconnect.has(id) || disconnect.get(id) !== child || live.has(id))
        )
          continue
        this.hosts.close(host)
      }
      if (policy !== 'keep')
        for (const host of old) {
          if (selected.has(host)) continue
          const s = this.hosts.monitor(host)
          if (s?.monitorSource === 'profile' && (policy === 'stopMonitoring' || !host || s.workspace))
            this.hosts.closeMonitor(host)
        }
      safely(this.open(selected, generation))
    }
  }
  private async open(members: Set<string>, generation: number) {
    const current = (host: string) =>
      generation === this.version &&
      this.profiles.opened?.id === this.autoOpened &&
      this.catalog.members(this.profiles.active).has(host)
    const auto = settings().get('profiles.autoConnect', true) && v.workspace.isTrusted
    const connect = (host: string): Promise<Session | undefined> => {
      const s = this.hosts.monitor(host)
      if (s?.online && (!host || this.hosts.all.has(host) || !auto)) return Promise.resolve(s)
      const pending = this.loading.get(host)
      if (pending) return pending
      if (host && (!auto || !this.hosts.aliases.includes(host))) return Promise.resolve(undefined)
      const promise = (host ? this.hosts.connect(host) : this.hosts.chooseMonitor('')).finally(() =>
        this.loading.delete(host),
      )
      this.loading.set(host, promise)
      return promise
    }
    const queue = [...members]
    const worker = async () => {
      while (queue.length) {
        const host = queue.shift()!
        if (!current(host)) continue
        try {
          if (
            !host &&
            (!settings().get('profiles.autoMonitor', true) || !['win32', 'linux'].includes(process.platform))
          )
            continue
          const owner = this.parent(host)
          if (owner && (!(await connect(owner)) || !current(host))) continue
          const s = await connect(host)
          if (!current(host)) {
            if (
              s?.monitorSource === 'profile' &&
              this.profiles.opened &&
              !this.catalog.members(this.profiles.opened).has(host) &&
              settings().get<string>('profiles.onSwitch', 'stopMonitoring') === 'stopMonitoring'
            )
              this.hosts.closeMonitor(host)
            continue
          }
          if (s && s === this.hosts.monitor(host) && s.online && !this.observed.has(s)) {
            this.observed.add(s)
            this.collect(s)
          }
        } catch (e) {
          if (current(host)) report(e)
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker))
  }
  dispose() {
    this.version++
    this.subscription.dispose()
    this.profiles.prepareSwitch = undefined
  }
}
