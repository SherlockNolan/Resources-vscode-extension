import { tr } from '../i18n'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { promisify } from 'node:util'
import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import path from 'node:path'
import { topLevel, basename, type Storage } from './storage'
import { keyOf, type Location, type Entry } from '../types'
import { desktop, encode, decode } from './desktop'

interface RecordData {
  items: Location[]
  move: boolean
  id: string
  time: number
}
const lifetime = 12 * 3600000
export async function virtualEntries(store: Storage, items: Location[]) {
  const rows: { file: Entry; name: string }[] = []
  const seen = new Set<string>()
  async function walk(file: Entry, prefix: string) {
    const name = prefix + file.name
    if (
      file.link ||
      (!file.directory && (file.mode & 0o170000) !== 0o100000) ||
      /[\\:*?"<>|\x00-\x1f]|[. ]$/.test(file.name) ||
      /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(file.name) ||
      name.length > 259 ||
      rows.length >= 100000 ||
      seen.has(name.toLowerCase())
    )
      throw Error(tr('Use Download to Local for unsupported names, links or very large selections.'))
    seen.add(name.toLowerCase())
    rows.push({ file, name })
    if (file.directory)
      for await (const page of store.directory(file)) for (const next of page) await walk(next, name + '\\')
  }
  for (const item of items) await walk(await store.stat(item), '')
  return rows
}
export class FileClipboard {
  private held?: RecordData
  private owner?: ChildProcess
  constructor(
    private store?: Storage,
    private dir?: string,
    private report?: (e: unknown) => void,
  ) {}
  private file(id: string) {
    return path.join(this.dir!, 'clip-' + id + '.json')
  }
  dispose() {
    this.owner?.kill()
  }
  async copy(items: Location[], move: boolean) {
    const rec = {
      items: topLevel(items).map(({ host, path }) => ({ host, path })),
      move,
      id: randomUUID(),
      time: Date.now(),
    }
    this.held = rec
    if (!this.store || !this.dir || process.platform !== 'win32') return
    await fs.mkdir(this.dir, { recursive: true })
    for (const file of await fs.readdir(this.dir)) {
      if (!/^clip-[\da-f-]{36}\.json$/.test(file)) continue
      const p = path.join(this.dir, file)
      if (Date.now() - (await fs.stat(p).catch(() => ({ mtimeMs: Date.now() }))).mtimeMs > lifetime)
        await fs.unlink(p).catch(() => {})
    }
    await fs.writeFile(this.file(rec.id), JSON.stringify(rec), { flag: 'wx', mode: 0o600 })
    const exe = await desktop(this.dir)
    if (rec.items.every((i) => !i.host)) {
      await new Promise<void>((resolve, reject) => {
        const p = execFile(exe, ['local', rec.id], { windowsHide: true, timeout: 5000 }, (e) =>
          e ? reject(e) : resolve(),
        )
        p.stdin!.on('error', reject)
        p.stdin!.end(rec.items.map((x) => encode(x.path)).join('\n') + '\n')
      })
      return
    }
    // Shell virtual files. The clipboard carries an opaque id, never credentials or file bytes.
    const store = this.store
    this.owner?.kill()
    const child = spawn(exe, ['remote', rec.id], { windowsHide: true, stdio: 'pipe' })
    this.owner = child
    child.stdin.on('error', () => {})
    const lines = createInterface({ input: child.stdout })
    let files: Awaited<ReturnType<typeof virtualEntries>> = []
    let error = ''
    child.stderr.on('data', (b) => {
      error += String(b).slice(0, 500)
    })
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', () => {
        reject(Error(error || tr('Clipboard unavailable')))
      })
      void (async () => {
        for await (const line of lines) {
          if (line === 'ready') {
            resolve()
            continue
          }
          try {
            if (Date.now() - rec.time > lifetime) throw Error(tr('Copy the files again'))
            if (line === 'list') {
              files = await virtualEntries(store, rec.items)
              child.stdin.write(
                files.length +
                  '\n' +
                  files
                    .map(({ name, file }) => (file.directory ? -1 : file.size) + ' ' + encode(name))
                    .join('\n') +
                  '\n',
              )
            } else {
              const [, idx, off, n] = line.split(' ').map(Number)
              const { file } = files[idx]
              if (
                !Number.isSafeInteger(n) ||
                !Number.isSafeInteger(off) ||
                off < 0 ||
                n < 1 ||
                n > 786432 ||
                off + n > file.size ||
                file.directory
              )
                throw Error(tr('Invalid file range'))
              const current = await store.stat(file)
              if (current.link || current.mtime !== file.mtime || current.size !== file.size)
                throw Error(tr('The file changed'))
              const chunks = []
              for await (const chunk of store.chunks(file, n, off)) chunks.push(chunk)
              child.stdin.write(Buffer.concat(chunks).toString('base64') + '\n')
            }
          } catch (e) {
            child.stdin.write('error\n')
            this.report?.(e)
          }
        }
      })().catch(reject)
    })
  }
  async paste() {
    let data = this.held
    if (this.dir && process.platform === 'win32') {
      const { stdout } = await promisify(execFile)(await desktop(this.dir), ['read'], {
        windowsHide: true,
        timeout: 6000,
        maxBuffer: 8388608,
      })
      const [, first, ...rest] = stdout.trim().split(/\r?\n/)
      if (/^id [a-f0-9-]{36}$/.test(first)) {
        const id = first.slice(3)
        data = await fs
          .readFile(this.file(id), 'utf8')
          .then((t) => JSON.parse(t) as RecordData)
          .catch(() => undefined)
        if (data?.id !== id) data = undefined
      } else {
        const files = [first, ...rest]
          .filter((s) => s?.startsWith('file '))
          .map((s) => ({ host: '', path: decode(s.slice(5)) }))
        data = files.length ? { items: files, move: false, id: '', time: Date.now() } : undefined
      }
    }
    if (!data?.items.length || Date.now() - data.time > lifetime)
      throw Error(tr('Copy files in Resources or Windows File Explorer first'))
    const record = data
    return {
      ...record,
      complete: (finished: Location[]) => {
        if (!record.move) return
        const ids = new Set(finished.map(keyOf))
        record.items = record.items.filter((x) => !ids.has(keyOf(x)))
        if (!record.items.length && this.owner && this.held?.id === record.id) this.dispose()
        if (this.dir && record.id && process.platform === 'win32')
          void fs.writeFile(this.file(record.id), JSON.stringify(record)).catch((e) => this.report?.(e))
      },
    }
  }
}
