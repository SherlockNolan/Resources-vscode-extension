import { tr } from '../i18n'
import { EventEmitter } from 'node:events'
import { Storage, basename, child, contains, parent, topLevel } from './storage'
import type { Location, TransferInfo, Entry } from '../types'
import { message } from '../core/ssh'
import { hostCopy, sameEnvironment } from './hostOps'

export type Conflict = 'Skip' | 'Replace' | 'Keep Both' | 'Cancel'
type Choice = Conflict | { id: Conflict; all: boolean }
export interface Relay {
  sources: Location[]
  destination: Location
  count: number
  bytes: number
  total?: number
  seconds: number
}
export interface TransferPolicy {
  limits: () => { mb: number; seconds: number }
  confirm: (request: Relay) => Promise<boolean>
}
interface Transfer {
  info: TransferInfo
  sources: Location[]
  folder: Location
  move: boolean
  abort: AbortController
  done?: (finished: Location[]) => void
}
type Verified = { file: Entry; to: Location; hash?: string }
export class Transfers extends EventEmitter {
  private queue: Transfer[] = []
  groupBy: 'host' | 'type' = 'host'
  private busy = false
  private serial = 0
  constructor(
    private fs: Storage,
    private conflict: (to: Location, dir: boolean) => Promise<Choice>,
    private policy?: TransferPolicy,
  ) {
    super()
  }
  private running = new Map<number, { info: TransferInfo; abort: AbortController }>()
  get items() {
    return [...this.queue.map((t) => t.info), ...[...this.running.values()].map((t) => t.info)].sort(
      (a, b) => b.id - a.id,
    )
  }
  track(root: Location, kind: 'search' | 'index', parent: AbortSignal) {
    const abort = new AbortController(),
      id = ++this.serial
    const stop = () => abort.abort()
    if (parent.aborted) stop()
    else parent.addEventListener('abort', stop, { once: true })
    const info: TransferInfo = {
      id,
      kind,
      host: root.host,
      hosts: [root.host],
      name: root.path,
      phase: kind === 'index' ? tr('Indexing') : tr('Searching'),
      updated: Date.now(),
      bytes: 0,
      total: 0,
      speed: 0,
      status: 'In Progress',
    }
    this.running.set(id, { abort, info })
    this.emit('change')
    return {
      signal: abort.signal,
      finish: () => {
        parent.removeEventListener('abort', stop)
        this.running.delete(id)
        this.emit('change')
      },
    }
  }
  get active() {
    return (
      this.running.size + this.queue.filter((t) => ['Queued', 'In Progress'].includes(t.info.status)).length
    )
  }
  add(items: Location[], folder: Location, move = false, done?: Transfer['done']) {
    const sources = topLevel(items)
    if (!sources.length) return
    const from = sources.map((x) => (x.host || tr('Local')) + ' / ' + basename(x)).join(', ')
    const name = from + ' → ' + (folder.host || tr('Local')) + ' ' + folder.path
    this.queue.push({
      sources,
      folder,
      move,
      done,
      abort: new AbortController(),
      info: {
        id: ++this.serial,
        name,
        host: folder.host || sources[0].host,
        hosts: [...new Set([...sources.map((s) => s.host), folder.host])],
        bytes: 0,
        total: 0,
        speed: 0,
        status: 'Queued',
      },
    })
    this.emit('change')
    void this.run()
  }
  cancel(id: number) {
    this.running.get(id)?.abort.abort()
    const task = this.queue.find((t) => t.info.id === id)
    if (!task) return
    task.abort.abort()
    if (task.info.status === 'Queued') task.info.status = 'Canceled'
    this.emit('change')
  }
  disconnect(host: string) {
    for (const task of this.items) if (task.hosts?.includes(host)) this.cancel(task.id)
  }
  retry(id: number) {
    const task = this.queue.find((t) => t.info.id === id)
    if (task && ['Failed', 'Canceled'].includes(task.info.status))
      this.add(task.sources, task.folder, task.move, task.done)
  }
  private async run() {
    if (this.busy) return
    this.busy = true
    try {
      for (const t of this.queue) {
        if (t.info.status !== 'Queued') continue
        t.info.status = 'In Progress'
        this.emit('change')
        try {
          await this.execute(t)
          t.info.status = 'Completed'
        } catch (e) {
          t.info.status = t.abort.signal.aborted ? 'Canceled' : 'Failed'
          t.info.error = message(e)
        }
        this.emit('change')
        this.emit('refresh')
      }
      this.queue = this.queue.filter(
        (t, i) =>
          i >= this.queue.length - 60 || t.info.status === 'In Progress' || t.info.status === 'Queued',
      )
    } finally {
      this.busy = false
    }
  }
  private async *walk(file: Entry, to: Location, signal: AbortSignal): AsyncGenerator<Verified> {
    signal.throwIfAborted()
    if (file.link) throw Error(tr('Handle the symbolic link separately: {0}', file.path))
    if (!file.directory && (file.mode & 0o170000) !== 0o100000)
      throw Error(tr('Unsupported special file: {0}', file.path))
    yield { file, to }
    if (file.directory) {
      const seen = new Set<string>()
      for await (const page of this.fs.directory(file, signal))
        for (const sub of page) {
          if (seen.has(sub.name)) continue
          seen.add(sub.name)
          yield* this.walk(sub, child(to, sub.name), signal)
        }
    }
  }
  private async execute(t: Transfer) {
    const { info, sources, folder, move, abort } = t,
      { signal } = abort,
      fs = this.fs
    const target = await fs.real(folder)
    const stage = (s: string) => {
      info.phase = s
      info.updated = Date.now()
      this.emit('change')
    }
    stage(tr('Checking destination'))
    const limits = this.policy?.limits() ?? { mb: 100, seconds: 30 }
    const batch: { origin: Location; root: Entry; relay: boolean }[] = []
    const identities = new Map<string, boolean>()
    for (const origin of sources) {
      if (!identities.has(origin.host))
        identities.set(origin.host, await sameEnvironment(fs, origin, target, signal))
      const local = identities.get(origin.host)
      const source = local ? { host: target.host, path: origin.path } : origin
      if (contains(source, parent(source)) || (source.host && /^\/[a-z]:\/?$/i.test(source.path)))
        throw Error(tr('Cannot copy a root folder'))
      const root = await fs.stat(source)
      if (root.link) throw Error(tr('Handle the symbolic link separately: {0}', root.path))
      if (root.directory && contains(await fs.real(root), target))
        throw Error(tr('Cannot copy a folder into itself or one of its subfolders'))
      batch.push({ origin, root, relay: !!target.host && !!source.host && !local })
    }
    // Keep the batch together for consent, even when it contains hundreds of small files.
    const remote = batch.filter((x) => x.relay)
    const request: Relay = {
      sources: remote.map((x) => x.origin),
      destination: target,
      count: 0,
      bytes: 0,
      total: 0,
      seconds: 0,
    }
    let approved = false,
      elapsed = 0,
      started = 0,
      last = 0
    const ask = async () => {
      stage(tr('Waiting for confirmation'))
      if (!this.policy || !(await this.policy.confirm({ ...request }))) abort.abort()
      signal.throwIfAborted()
      approved = true
      stage(tr('Relaying via this computer'))
    }
    if (remote.length) {
      const deadline = Date.now() + 4500
      outer: for (const { root } of remote)
        for await (const { file } of this.walk(root, target, signal)) {
          if (!file.directory) {
            request.count++
            request.total! += file.size
          }
          if (!Number.isSafeInteger(request.total) || Date.now() > deadline) {
            request.total = undefined
            break outer
          }
        }
      if (request.total === undefined || request.total > limits.mb * 1e6) await ask()
    }
    const decisions = new Map<boolean, Conflict>()
    const pending: Verified[] = [],
      done: Location[] = [],
      waitForDelete: Location[] = []
    let timer: NodeJS.Timeout | undefined, gate: Promise<void> | undefined
    const checkpoint = async () => {
      if (gate) await gate
      signal.throwIfAborted()
    }
    const stopClock = () => {
      if (timer) clearInterval(timer)
      if (started) elapsed += Date.now() - started
      started = 0
    }
    function clock() {
      return elapsed + (started ? Date.now() - started : 0)
    }
    const startClock = () => {
      started = Date.now()
      if (approved) return
      timer = setInterval(() => {
        if (approved || gate || signal.aborted) return
        request.seconds = clock() / 1000
        if (request.seconds >= limits.seconds) {
          gate = ask().catch(() => {
            abort.abort()
          })
        }
      }, 250)
    }
    const initial = Date.now()
    const progress = (n: number, relay: boolean) => {
      info.bytes += n
      if (relay) request.bytes += n
      info.updated = Date.now()
      info.speed = (info.bytes * 1000) / Math.max(1, info.updated - initial)
      if (info.updated - last > 150) {
        last = info.updated
        this.emit('change')
      }
    }
    let planned = 0
    try {
      for (const { root, origin, relay } of batch) {
        await checkpoint()
        let dest = child(target, basename(root)),
          existing = await fs.existing(dest)
        if (existing) {
          const same = contains(await fs.real(root), dest)
          if (same && move) {
            done.push(origin)
            continue
          }
          const restricted =
            root.directory || existing.directory || !!existing.link || (move && root.host !== dest.host)
          const pick = same
            ? 'Keep Both'
            : (decisions.get(restricted) ?? (await this.conflict(dest, restricted)))
          const decision = typeof pick === 'string' ? pick : pick.id
          if (typeof pick !== 'string' && pick.all) decisions.set(restricted, decision)
          if (decision === 'Cancel') abort.abort()
          signal.throwIfAborted()
          if (decision === 'Skip') continue
          if (decision === 'Keep Both') {
            const index = root.directory ? -1 : root.name.lastIndexOf('.')
            const stem = index > 0 ? root.name.slice(0, index) : root.name,
              ext = index > 0 ? root.name.slice(index) : ''
            for (let i = 2; existing; i++) {
              dest = child(target, stem + ' (' + i + ')' + ext)
              existing = await fs.existing(dest)
            }
          } else if (restricted) throw Error(tr('Cannot replace a folder or symbolic link'))
        }
        if (move && root.host === dest.host && !existing) {
          try {
            // The WSL/container shell adapter uses mv, which can silently copy
            // across devices. Make EXDEV explicit so moves use our verify step.
            if (root.host && fs.get(root.host).runtime) {
              const { stdout } = await fs
                .get(root.host)
                .exec('stat', ['-c', '%d', '--', root.path, target.path], { signal })
              const ids = stdout.trim().split(/\s+/)
              if (ids.length !== 2 || ids[0] !== ids[1])
                throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' })
            }
            await fs.rename(root, dest)
            done.push(origin)
            continue
          } catch (e: any) {
            if (e.code !== 'EXDEV' && e.code !== 4) throw e
          }
        }
        if (root.host && root.host === dest.host) {
          stage(tr('On server · no relay'))
          if (!root.directory) info.total += root.size
          await hostCopy(fs, root, dest, existing, move, signal)
          if (!root.directory) progress(root.size, false)
          done.push(origin)
          continue
        }
        stage(relay ? tr('Relaying via this computer') : tr('Transferring'))
        if (relay) startClock()
        for await (const pair of this.walk(root, dest, signal)) {
          await checkpoint()
          const { file, to } = pair
          if (file.directory) await fs.mkdir(to)
          else {
            info.total += file.size
            if (relay && !approved && (planned += file.size) > limits.mb * 1e6) {
              request.total = undefined
              await ask()
            }
            async function* data() {
              await checkpoint()
              for await (const piece of fs.chunks(file, file.size)) {
                await checkpoint()
                yield piece
              }
              await checkpoint()
            }
            pair.hash = await fs.writeAtomic(
              to,
              data(),
              existing,
              file.host ? file.mode : 0o644,
              (n) => progress(n, relay),
              signal,
            )
            const now = await fs.stat(file)
            if (file.size !== now.size || file.mtime !== now.mtime)
              throw Error(tr('The source changed. Check the destination and try again'))
          }
          if (move) pending.push(pair)
        }
        await checkpoint()
        if (relay) stopClock()
        if (move) waitForDelete.push(origin)
        else done.push(origin)
      }
      if (pending.length) {
        stage(tr('Verifying before move'))
        for (const { file, to, hash } of pending) {
          signal.throwIfAborted()
          if (hash && ((await fs.hash(to, file.size)) !== hash || (await fs.hash(file, file.size)) !== hash))
            throw Error(tr('Checksum mismatch. The source file was kept'))
        }
        signal.throwIfAborted()
        for (const { file } of pending.reverse()) {
          const now = await fs.stat(file)
          if (
            now.link ||
            now.directory !== file.directory ||
            (!file.directory && (now.size !== file.size || now.mtime !== file.mtime))
          )
            throw Error(tr('The source changed. Move canceled'))
          await fs.removeOne(file)
        }
        done.push(...waitForDelete)
      }
    } finally {
      stopClock()
      if (done.length) {
        t.done?.(done)
        t.sources = sources.filter((x) => !done.includes(x))
      }
      info.phase = tr('{0} of {1} items completed', done.length, sources.length)
    }
  }
}
