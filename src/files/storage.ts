import { tr, displayLanguage } from '../i18n'
import { invalidChild, windowsNames } from './inlineName'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { keyOf, type Location, type Entry, type SearchOptions } from '../types'
import { SftpChannelError, type Session } from '../core/ssh'
import { compileSearch, localMatcher, remoteSearchArgs, searchLimit } from './search'

export function paths(loc: Location) {
  return loc.host ? path.posix : path
}
export function parent(loc: Location): Location {
  return { host: loc.host, path: paths(loc).dirname(loc.path) }
}
export function basename(loc: Location) {
  return paths(loc).basename(loc.path) || loc.path
}
export function child(loc: Location, name: string): Location {
  if (invalidChild(name, windowsNames(loc))) throw new Error(tr('Invalid file name: {0}', name))
  return { host: loc.host, path: paths(loc).join(loc.path, name) }
}
export function contains(folder: Location, target: Location) {
  if (folder.host !== target.host) return false
  const p = paths(folder),
    relative = p.relative(folder.path, target.path)
  return !p.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + p.sep)
}
export function topLevel(items: Location[]) {
  const unique = Array.from(new Map(items.map((item) => [keyOf(item), item])).values())
  return unique.filter(
    (item, i) =>
      !unique.some((other, j) => i !== j && contains(other, item) && (!contains(item, other) || j < i)),
  )
}
export function missing(error: any) {
  return error?.code === 2 || error?.code === 'ENOENT' || error?.code === 'FileNotFound'
}
export function entry(loc: Location, st: any): Entry {
  return {
    ...loc,
    name: basename(loc),
    size: st.size ?? 0,
    mtime: st.mtimeMs ?? st.mtime * 1000,
    mode: st.mode ?? 0,
    directory: st.isDirectory(),
    link: st.isSymbolicLink(),
  }
}
export const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const batchSize = 32 * 1024
const parallel = 24
export class Storage {
  beforeOverwrite?: (old: Entry, signal?: AbortSignal) => Promise<void>
  constructor(readonly get: (host: string) => Session) {}
  private remote(loc: Location) {
    return this.get(loc.host).files()
  }
  async roots() {
    if (process.platform === 'linux')
      return [...new Set([homedir(), '/'])].map((p) => this.place({ host: '', path: p }))
    const drives = await Promise.all(
      Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', async (letter) => {
        const root = letter + ':\\'
        try {
          await fs.access(root)
          return root
        } catch {
          return ''
        }
      }),
    )
    return [homedir(), ...drives.filter(Boolean)].map((p) => this.place({ host: '', path: p }))
  }
  place(loc: Location): Entry {
    return { ...loc, name: basename(loc), directory: true, mode: 0, size: 0, mtime: 0 }
  }
  async stat(loc: Location, follow = false) {
    const fn = follow ? 'stat' : 'lstat'
    const metadata = loc.host ? await this.remote(loc).call(fn, loc.path) : await fs[fn](loc.path)
    return entry(loc, metadata)
  }
  async existing(loc: Location) {
    try {
      return await this.stat(loc)
    } catch (error) {
      if (!missing(error)) throw error
    }
  }
  async real(loc: Location): Promise<Location> {
    const realPath = loc.host
      ? await this.remote(loc).call<string>('realpath', loc.path)
      : await fs.realpath(loc.path)
    return { host: loc.host, path: realPath }
  }
  async *directory(loc: Location, signal?: AbortSignal): AsyncGenerator<Entry[]> {
    signal?.throwIfAborted()
    if (loc.host) {
      const session = this.get(loc.host)
      for (let attempt = 0; ; attempt++) {
        try {
          for await (const batch of session.files().directory(loc.path, signal))
            yield batch
              .filter(({ filename }) => filename !== '.' && filename !== '..')
              .map(({ filename, attrs }) => entry(child(loc, filename), attrs))
          return
        } catch (error) {
          signal?.throwIfAborted()
          if (!(error instanceof SftpChannelError) || !session.online) throw error
          if (attempt)
            throw new SftpChannelError(
              tr('Could not list {0} on {1} after retry: {2}', loc.path, loc.host, error.message),
            )
        }
      }
    }
    const dir = await fs.opendir(loc.path, { bufferSize: 64 })
    let batch: Promise<Entry>[] = []
    for await (const file of dir) {
      signal?.throwIfAborted()
      const fileLoc = child(loc, file.name)
      batch.push(this.stat(fileLoc).catch(() => entry(fileLoc, file)))
      if (batch.length === 64) {
        yield await Promise.all(batch)
        batch = []
      }
    }
    if (batch.length) yield await Promise.all(batch)
  }
  async list(loc: Location, hidden = true) {
    // A reconnect can replay the prefix of a directory. Keep one row per name.
    const entries = new Map<string, Entry>()
    for await (const batch of this.directory(loc)) for (const item of batch) entries.set(item.name, item)
    return [...entries.values()]
      .filter((f) => hidden || !f.name.startsWith('.'))
      .sort(
        (a, b) =>
          Number(b.directory) - Number(a.directory) ||
          a.name.localeCompare(b.name, displayLanguage(), { numeric: true }),
      )
  }
  mkdir(loc: Location) {
    return loc.host ? this.remote(loc).call('mkdir', loc.path, {}) : fs.mkdir(loc.path)
  }
  chmod(loc: Location, mode: number) {
    return loc.host ? this.remote(loc).call('chmod', loc.path, mode) : fs.chmod(loc.path, mode)
  }
  private checkMutable(loc: Location) {
    if (contains(loc, parent(loc)) || (loc.host && /^\/[a-z]:\/?$/i.test(path.posix.normalize(loc.path))))
      throw new Error(tr('Cannot delete the root folder'))
  }
  async remove(loc: Location) {
    this.checkMutable(loc)
    const info = await this.stat(loc)
    if (info.directory && !info.link) {
      for (const file of await this.list(loc)) await this.remove(file)
    }
    await this.removeOne(info)
  }
  async removeOne(loc: Entry) {
    this.checkMutable(loc)
    if (loc.directory && !loc.link) {
      if (loc.host) await this.remote(loc).call('rmdir', loc.path)
      else await fs.rmdir(loc.path)
    } else if (loc.host) await this.remote(loc).call('unlink', loc.path)
    else await fs.unlink(loc.path)
  }
  async rename(from: Location, to: Location, replace = false) {
    this.checkMutable(from)
    this.checkMutable(to)
    if (from.host !== to.host) throw new Error(tr('Cannot rename across devices'))
    if (!replace && (await this.existing(to))) throw new Error(tr('Destination already exists'))
    if (from.host) await this.remote(from).call(replace ? 'ext_openssh_rename' : 'rename', from.path, to.path)
    else await fs.rename(from.path, to.path)
  }
  private async open(loc: Location, writing = false) {
    const flag = writing ? 'wx' : 'r'
    if (!loc.host) {
      const handle = await fs.open(loc.path, flag, 0o600)
      return {
        close: () => handle.close(),
        read: async (offset: number, size: number) => {
          const buffer = Buffer.allocUnsafe(size)
          const { bytesRead } = await handle.read(buffer, 0, size, offset)
          return buffer.subarray(0, bytesRead)
        },
        write: async (offset: number, data: Buffer) => {
          let written = 0
          while (written < data.length) {
            const { bytesWritten } = await handle.write(
              data,
              written,
              data.length - written,
              offset + written,
            )
            if (!bytesWritten) throw new Error(tr('Write interrupted'))
            written += bytesWritten
          }
        },
      }
    }
    const remote = this.remote(loc)
    const handle = await remote.call<Buffer>('open', loc.path, flag, { mode: 0o600 })
    return {
      close: () => remote.call('close', handle),
      read: async (offset: number, size: number) => {
        const buffer = Buffer.allocUnsafe(size)
        let n = 0
        while (n < size) {
          const count = await remote.call<number>('readData', handle, buffer, n, size - n, offset + n)
          if (!count) break
          n += count
        }
        return buffer.subarray(0, n)
      },
      write: (offset: number, data: Buffer) => remote.call('writeData', handle, data, 0, data.length, offset),
    }
  }
  async *chunks(loc: Location, size: number, start = 0) {
    const handle = await this.open(loc)
    try {
      for (let offset = 0; offset < size; offset += batchSize * parallel) {
        const requests = []
        for (let pos = offset; pos < size && pos < offset + batchSize * parallel; pos += batchSize)
          requests.push(handle.read(start + pos, Math.min(batchSize, size - pos)))
        const buffer = Buffer.concat(await Promise.all(requests))
        if (!buffer.length) throw new Error(tr('The read was interrupted or the file size changed'))
        yield buffer
        if (buffer.length !== Math.min(size - offset, batchSize * parallel))
          throw new Error(tr('The file changed'))
      }
    } finally {
      await handle.close()
    }
  }
  async read(loc: Location, limit = 32 * 1024 * 1024, tail = false) {
    const info = await this.stat(loc, true)
    if ((info.mode & 0o170000) !== 0o100000) throw new Error(tr('Only regular files can be read'))
    if (!tail && info.size > limit)
      throw new Error(tr('The file is too large. Preview its end or download it'))
    const workspace = loc.host ? this.get(loc.host).workspace : undefined
    if (workspace?.fallback && info.size <= limit) {
      const data = await workspace.readFile(loc.path)
      if (data.length > limit) throw Error(tr('The file changed'))
      return data
    }
    const pieces = []
    for await (const chunk of this.chunks(
      loc,
      Math.min(limit, info.size),
      tail ? Math.max(0, info.size - limit) : 0,
    ))
      pieces.push(chunk)
    return Buffer.concat(pieces)
  }
  async hash(loc: Location, size: number) {
    if (loc.host && this.get(loc.host).windows) {
      const { onWindows } = await import('./hostOps')
      const out = await onWindows(
        this.get(loc.host),
        '[Console]::Write((Get-FileHash -LiteralPath $args[0]).Hash)',
        [loc.path.slice(1)],
      )
      if (!/^[a-f0-9]{64}$/i.test(out)) throw Error(tr('Remote checksum failed'))
      return out.toLowerCase()
    }
    if (loc.host && !this.get(loc.host).windows) {
      const { stdout } = await this.get(loc.host).exec('sha256sum', ['--', loc.path], {
        timeoutMilliseconds: 300000,
      })
      const hash = stdout.match(/^\\?([a-f0-9]{64}) /)
      if (!hash) throw new Error(tr('Remote checksum failed'))
      return hash[1]
    }
    const hash = createHash('sha256')
    for await (const chunk of this.chunks(loc, size)) hash.update(chunk)
    return hash.digest('hex')
  }
  async save(loc: Location, data: Uint8Array, create: boolean, overwrite: boolean, expected?: string) {
    const old = await this.existing(loc)
    if (old && !overwrite) throw new Error(tr('The file already exists'))
    if (!old && (!create || expected)) throw new Error(tr('The file was moved or deleted'))
    if (old?.directory || old?.link) throw new Error(tr('Select a regular file to edit'))
    if (old && expected && digest(await this.read(loc)) !== expected)
      throw new Error(tr('The file changed externally. Review the differences before saving'))
    await this.writeAtomic(loc, [Buffer.from(data)], old, old?.mode ?? 0o644, () => {}, undefined, expected)
  }
  async writeAtomic(
    loc: Location,
    data: AsyncIterable<Buffer> | Buffer[],
    old: Entry | undefined,
    mode: number,
    progress: (n: number) => void,
    signal?: AbortSignal,
    expected?: string,
  ) {
    const temp = child(parent(loc), '.resources-' + randomUUID() + '.part')
    const handle = await this.open(temp, true)
    let committed = false
    const hash = createHash('sha256')
    let written = 0
    try {
      try {
        for await (const piece of data) {
          for (let base = 0; base < piece.length; base += parallel * batchSize) {
            signal?.throwIfAborted()
            const chunk = piece.subarray(base, base + parallel * batchSize)
            const writes = []
            for (let pos = 0; pos < chunk.length; pos += batchSize)
              writes.push(handle.write(written + pos, chunk.subarray(pos, pos + batchSize)))
            await Promise.all(writes)
            written += chunk.length
            hash.update(chunk)
            progress(chunk.length)
          }
        }
      } finally {
        await handle.close()
      }
      signal?.throwIfAborted()
      if ((await this.stat(temp)).size !== written)
        throw new Error(tr('Written size did not match the expected size'))
      if (loc.host && !this.get(loc.host).windows) await this.chmod(temp, mode & 0o777)
      if (old && loc.host) await this.beforeOverwrite?.(old, signal)
      const now = await this.existing(loc)
      if (
        now?.mtime !== old?.mtime ||
        now?.size !== old?.size ||
        now?.link ||
        now?.directory ||
        (expected && digest(await this.read(loc)) !== expected)
      )
        throw new Error(tr('The destination changed. Refresh and try again'))
      signal?.throwIfAborted()
      await this.rename(temp, loc, !!old)
      committed = true
      return hash.digest('hex')
    } finally {
      if (!committed) await this.remove(temp).catch(() => {})
    }
  }
  async search(
    loc: Location,
    query: string,
    content: boolean,
    signal: AbortSignal,
    options: SearchOptions = { caseSensitive: false, wholeWord: false, regex: false },
  ) {
    signal.throwIfAborted()
    const pattern = compileSearch(query, options)
    const matches: Entry[] = []
    if (loc.host && !this.get(loc.host).windows) {
      const args = remoteSearchArgs(loc.path, query, content, options)
      const { stdout } = await this.get(loc.host)
        .exec('sh', args, {
          signal,
          timeoutMilliseconds: 60000,
          maxBufferBytes: 4 * 1024 * 1024,
        })
        .catch((error) => {
          if (error.exitCode === 65) throw new Error(tr('The server cannot use this regular expression.'))
          throw error
        })
      const lines = stdout.split('\n').filter(Boolean).slice(0, searchLimit)
      for (let i = 0; i < lines.length; i += 16) {
        signal.throwIfAborted()
        await Promise.all(
          lines.slice(i, i + 16).map(async (line) => {
            const parsed = content ? line.match(/^(.*?):(\d+):(.*)$/) : null
            const file = { host: loc.host, path: parsed?.[1] ?? line }
            if (!file.path || !contains(loc, file)) return
            const found = await this.existing(file)
            if (found)
              matches.push({
                ...found,
                line: parsed ? Number(parsed[2]) : undefined,
                excerpt: parsed?.[3].slice(0, 180),
              })
          }),
        )
      }
    } else {
      const matcher = localMatcher(pattern, options.regex)
      const visit = async (dir: Location) => {
        const entries = await this.list(dir)
        const names = !content && matcher.names(entries.map((item) => item.name))
        for (const [index, item] of entries.entries()) {
          signal.throwIfAborted()
          if (matches.length >= searchLimit) return
          if (names && names[index]) matches.push(item)
          if (item.link) continue
          if (item.directory) {
            if (!['.git', 'node_modules'].includes(item.name))
              await visit(item).catch((e) => {
                if (e.code !== 'EPERM' && e.code !== 'EACCES') throw e
              })
          } else if (content && item.size <= 4 * 1024 * 1024) {
            const text = await (
              item.host
                ? this.read(item, 4 * 1024 * 1024).then((b) => b.toString('utf8'))
                : fs.readFile(item.path, 'utf8')
            ).catch(() => '')
            if (text.includes('\0')) continue
            const lines = text.split(/\r?\n/)
            const idx = matcher.line(lines)
            if (idx !== -1) matches.push({ ...item, line: idx + 1, excerpt: lines[idx].slice(0, 180) })
          }
        }
      }
      await visit(loc)
    }
    return matches
  }
}
