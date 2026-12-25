import { tr } from '../i18n'
import { EventEmitter } from 'node:events'
import { Storage, basename, child, contains, parent, topLevel } from './storage'
import type { Location, TransferInfo, Entry } from '../types'
import { message } from '../core/ssh'

export type Conflict = 'Skip' | 'Replace' | 'Keep Both' | 'Cancel'
interface Transfer {
  info: TransferInfo
  source: Location
  folder: Location
  move: boolean
  abort: AbortController
}
export class Transfers extends EventEmitter {
  private queue: Transfer[] = []
  private busy = false
  private serial = 0
  constructor(
    private fs: Storage,
    private conflict: (to: Location, dir: boolean) => Promise<Conflict>,
  ) {
    super()
  }
  get items() {
    return this.queue.map((t) => t.info).reverse()
  }
  get active() {
    return this.queue.filter((t) => ['Queued', 'In Progress'].includes(t.info.status)).length
  }
  add(items: Location[], folder: Location, move = false) {
    for (const source of topLevel(items)) {
      const name =
        (source.host || tr('Local')) +
        ' / ' +
        basename(source) +
        ' → ' +
        (folder.host || tr('Local')) +
        ' ' +
        folder.path
      this.queue.push({
        source,
        folder,
        move,
        abort: new AbortController(),
        info: { id: ++this.serial, name, bytes: 0, total: 0, speed: 0, status: 'Queued' },
      })
    }
    this.emit('change')
    void this.run()
  }
  cancel(id: number) {
    const task = this.queue.find((t) => t.info.id === id)
    if (!task) return
    task.abort.abort()
    if (task.info.status === 'Queued') task.info.status = 'Canceled'
    this.emit('change')
  }
  disconnect(host: string) {
    for (const t of this.queue) if (t.folder.host === host || t.source.host === host) this.cancel(t.info.id)
  }
  retry(id: number) {
    const task = this.queue.find((t) => t.info.id === id)
    if (task && ['Failed', 'Canceled'].includes(task.info.status))
      this.add([task.source], task.folder, task.move)
  }
  private async run() {
    if (this.busy) return
    this.busy = true
    try {
      for (const task of this.queue) {
        if (task.info.status !== 'Queued') continue
        task.info.status = 'In Progress'
        this.emit('change')
        try {
          await this.execute(task)
          task.info.status = 'Completed'
        } catch (error) {
          task.info.status = task.abort.signal.aborted ? 'Canceled' : 'Failed'
          task.info.error = message(error)
        }
        this.emit('change')
        this.emit('refresh')
      }
      this.queue = this.queue.filter((t, i) => t.info.status !== 'Completed' || i >= this.queue.length - 60)
    } finally {
      this.busy = false
    }
  }
  private async execute({ source, folder, move, info, abort }: Transfer) {
    const signal = abort.signal
    const fs = this.fs
    const root = await fs.stat(source)
    if (root.link || contains(source, parent(source)))
      throw new Error(tr('Select a regular file or a non-root folder'))
    const target = await fs.real(folder)
    if (root.directory && contains(await fs.real(source), target))
      throw new Error(tr('Cannot copy a folder into itself or one of its subfolders'))
    let dest = child(target, basename(source))
    let existing = await fs.existing(dest)
    if (existing) {
      const same = contains(await fs.real(source), dest)
      if (same && move) return
      const decision = same
        ? 'Keep Both'
        : await this.conflict(
            dest,
            root.directory || existing.directory || !!existing.link || (move && source.host !== dest.host),
          )
      signal.throwIfAborted()
      if (decision === 'Skip' || decision === 'Cancel') {
        abort.abort()
        throw new Error(tr(decision))
      }
      if (decision === 'Keep Both') {
        const index = root.directory ? -1 : root.name.lastIndexOf('.')
        const stem = index > 0 ? root.name.slice(0, index) : root.name
        const ext = index > 0 ? root.name.slice(index) : ''
        for (let i = 2; existing; i++) {
          dest = child(target, stem + ' (' + i + ')' + ext)
          existing = await fs.existing(dest)
        }
      } else if (root.directory || existing.directory || existing.link)
        throw new Error(tr('Cannot replace a folder or symbolic link'))
    }
    signal.throwIfAborted()
    if (move && source.host === dest.host && !existing) {
      try {
        await fs.rename(source, dest)
        return
      } catch (error: any) {
        if (error.code !== 'EXDEV' && error.code !== 4) throw error
      }
    }
    const files: { file: Entry; to: Location; hash?: string }[] = []
    const scan = async (file: Entry, to: Location) => {
      signal.throwIfAborted()
      if (file.link) throw new Error(tr('Handle the symbolic link separately: {0}', file.path))
      files.push({ file, to })
      if (file.directory) {
        for (const sub of await fs.list(file)) await scan(sub, child(to, sub.name))
      } else {
        if ((file.mode & 0o170000) !== 0o100000)
          throw new Error(tr('Unsupported special file: {0}', file.path))
        info.total += file.size
      }
    }
    await scan(root, dest)
    const start = Date.now()
    let last = 0
    const progress = (n: number) => {
      info.bytes += n
      const now = Date.now()
      info.speed = (info.bytes * 1000) / Math.max(1, now - start)
      if (now - last > 150) {
        last = now
        this.emit('change')
      }
    }
    for (const pair of files) {
      const { file, to } = pair
      signal.throwIfAborted()
      if (file.directory) await fs.mkdir(to)
      else {
        const mode = file.host ? file.mode : 0o644
        pair.hash = await fs.writeAtomic(to, fs.chunks(file, file.size), existing, mode, progress, signal)
        const current = await fs.stat(file)
        if (file.size !== current.size || file.mtime !== current.mtime)
          throw new Error(tr('The source changed. Check the destination and try again'))
      }
    }
    if (!move) return
    for (const { file, to, hash } of files) {
      signal.throwIfAborted()
      if (hash && ((await fs.hash(to, file.size)) !== hash || (await fs.hash(file, file.size)) !== hash))
        throw new Error(tr('Checksum mismatch. The source file was kept'))
    }
    signal.throwIfAborted()
    // Only delete the verified set. A newly added file makes rmdir fail safely.
    for (const { file } of files.reverse()) {
      const current = await fs.stat(file)
      if (!file.directory && (current.size !== file.size || current.mtime !== file.mtime))
        throw new Error(tr('The source changed. Move canceled'))
      await fs.removeOne(file)
    }
  }
}
