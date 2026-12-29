import { workspace } from '../remote/client'
import { tr } from '../i18n'
import * as v from 'vscode'
import { createHash } from 'node:crypto'
import type { Entry, Location } from '../types'
import { Storage, digest, missing, parent } from './storage'
export const scheme = 'resources-ssh'
export const authority = (host: string) =>
  host
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .slice(0, 32) +
  '-' +
  createHash('sha256').update(host).digest('hex').slice(0, 12)
export function uri(loc: Location) {
  if (workspace?.host === loc.host) return workspace.uri(loc.path)
  return loc.host
    ? v.Uri.from({ scheme, authority: authority(loc.host), path: loc.path })
    : v.Uri.file(loc.path)
}
function fileType(item: Entry) {
  const type = item.directory ? v.FileType.Directory : v.FileType.File
  return item.link ? type | v.FileType.SymbolicLink : type
}
export class RemoteFiles implements v.FileSystemProvider {
  private versions = new Map<string, string>()
  private writes = new Map<string, Promise<void>>()
  private events = new v.EventEmitter<v.FileChangeEvent[]>()
  readonly onDidChangeFile = this.events.event
  constructor(
    private fs: Storage,
    private active: () => string[],
    private refresh: () => void,
  ) {}
  locate(resource: v.Uri): Location {
    if (workspace?.matches(resource)) return { host: workspace.host, path: resource.path }
    if (resource.scheme === 'file') return { host: '', path: resource.fsPath }
    const host = this.active().find((h) => authority(h) === resource.authority)
    if (!host || resource.scheme !== scheme || !resource.path.startsWith('/'))
      throw v.FileSystemError.Unavailable(tr('Connect to this server in Resources'))
    return { host, path: resource.path }
  }
  private async io<T>(resource: v.Uri, action: (item: Location) => Promise<T>) {
    try {
      return await action(this.locate(resource))
    } catch (error: any) {
      if (missing(error)) throw v.FileSystemError.FileNotFound(resource)
      if (error.code === 3) throw v.FileSystemError.NoPermissions(resource)
      throw error
    }
  }
  watch(resource: v.Uri) {
    // VS Code can restore an editor before the user has explicitly connected.
    let stamp: string | undefined,
      checking = false
    const timer = setInterval(async () => {
      if (checking) return
      checking = true
      try {
        const info = await this.fs.existing(this.locate(resource))
        const current = info ? info.mtime + '/' + info.size : 'missing'
        if (stamp !== undefined && stamp !== current)
          this.changed(resource, !info ? v.FileChangeType.Deleted : v.FileChangeType.Changed)
        stamp = current
      } catch {
      } finally {
        checking = false
      }
    }, 5000)
    return new v.Disposable(() => clearInterval(timer))
  }
  changed(resource: v.Uri, type = v.FileChangeType.Changed) {
    this.events.fire([{ uri: resource, type }])
  }
  notify(loc: Location, type = v.FileChangeType.Changed) {
    if (loc.host) {
      this.changed(uri(loc), type)
      this.changed(uri(parent(loc)))
    }
    this.refresh()
  }
  stat(resource: v.Uri) {
    return this.io(resource, async (loc) => {
      const item = await this.fs.stat(loc)
      return { type: fileType(item), size: item.size, ctime: 0, mtime: item.mtime }
    })
  }
  readDirectory(resource: v.Uri) {
    return this.io(resource, async (loc) =>
      (await this.fs.list(loc)).map((i): [string, v.FileType] => [i.name, fileType(i)]),
    )
  }
  reviewed(resource: v.Uri, data: Buffer) {
    this.versions.set(resource.toString(), digest(data))
  }
  diverged(resource: v.Uri, bytes: Buffer) {
    return digest(bytes) !== this.versions.get(resource.toString())
  }
  readFile(resource: v.Uri) {
    return this.io(resource, async (loc) => {
      const data = await this.fs.read(loc)
      const dirty = v.workspace.textDocuments.some(
        (d) => d.uri.toString() === resource.toString() && d.isDirty,
      )
      if (!dirty) this.versions.set(resource.toString(), digest(data))
      return data
    })
  }
  async writeFile(resource: v.Uri, data: Uint8Array, options: { create: boolean; overwrite: boolean }) {
    const key = resource.toString()
    const next = (this.writes.get(key) ?? Promise.resolve())
      .catch(() => {})
      .then(() =>
        this.io(resource, async (loc) => {
          if (
            !this.versions.has(key) &&
            v.workspace.textDocuments.some((d) => d.uri.toString() === key && d.isDirty) &&
            (await this.fs.existing(loc))
          )
            throw Error(tr('Review the remote version before saving'))
          await this.fs.save(loc, data, options.create, options.overwrite, this.versions.get(key))
          this.versions.set(key, digest(data))
          this.notify(loc)
        }),
      )
    this.writes.set(key, next)
    try {
      await next
    } finally {
      if (this.writes.get(key) === next) this.writes.delete(key)
    }
  }
  async createDirectory(resource: v.Uri) {
    await this.io(resource, async (loc) => {
      await this.fs.mkdir(loc)
      this.notify(loc, v.FileChangeType.Created)
    })
  }
  async delete(resource: v.Uri, options: { recursive: boolean }) {
    await this.io(resource, async (loc) => {
      if (options.recursive) await this.fs.remove(loc)
      else await this.fs.removeOne(await this.fs.stat(loc))
      this.versions.delete(resource.toString())
      this.notify(loc, v.FileChangeType.Deleted)
    })
  }
  async rename(from: v.Uri, to: v.Uri, options: { overwrite: boolean }) {
    const target = this.locate(to)
    await this.io(from, async (loc) => {
      await this.fs.rename(loc, target, options.overwrite)
      this.versions.delete(from.toString())
      this.notify(loc, v.FileChangeType.Deleted)
      this.notify(target, v.FileChangeType.Created)
    })
  }
}
