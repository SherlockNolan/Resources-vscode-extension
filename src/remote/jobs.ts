import * as fs from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { execFile, spawn } from 'node:child_process'
import { launch } from '../git/runner'
import type { RemoteRequest, RemoteEvent } from './protocol'

export type JobRequest = Extract<RemoteRequest, { type: 'git' | 'exec' | 'fs' | 'cancel' }>

function meta(s: import('node:fs').Stats) {
  return {
    size: s.size,
    mtimeMs: s.mtimeMs,
    mode: s.mode,
    directory: s.isDirectory(),
    link: s.isSymbolicLink(),
  }
}
// Both the VS Code workspace extension and the direct stdio helper own jobs and file handles
// locally. Only request data crosses the channel, never the UI process environment.
export class RemoteJobs {
  private files = new Map<string, fs.FileHandle>()
  private dirs = new Map<string, import('node:fs').Dir>()
  private jobs = new Map<string, AbortController>()
  constructor(
    private send: (event: RemoteEvent) => PromiseLike<unknown>,
    private disk: (path: string) => string,
    private uriPath: (path: string) => string,
    private exec: (command: string, args: string[], options: object) => Promise<unknown>,
  ) {}
  private async io(method: string, args: any[]) {
    const [key, value, offset] = args
    if (method === 'close') {
      const file = this.files.get(key) ?? this.dirs.get(key)
      this.files.delete(key)
      this.dirs.delete(key)
      return file?.close()
    }
    if (method === 'read') {
      const file = this.files.get(key)!
      const buffer = Buffer.alloc(value)
      const { bytesRead } = await file.read(buffer, 0, value, offset)
      return buffer.subarray(0, bytesRead).toString('base64')
    }
    if (method === 'write') {
      const bytes = Buffer.from(value, 'base64')
      let n = 0
      while (n < bytes.length) {
        const result = await this.files.get(key)!.write(bytes, n, bytes.length - n, offset + n)
        if (!result.bytesWritten) throw Error('Short write')
        n += result.bytesWritten
      }
      return
    }
    if (method === 'readdir') {
      const dir = this.dirs.get(key)!
      const names: string[] = []
      while (names.length < 256) {
        const entry = await dir.read()
        if (!entry) break
        names.push(entry.name)
      }
      return Promise.all(
        names.map(async (filename) => {
          const path = require('node:path').join(dir.path, filename)
          return { filename, attrs: await fs.lstat(path).then(meta, () => undefined) }
        }),
      )
    }
    const p = this.disk(key)
    const id = randomUUID()
    switch (method) {
      case 'open':
        this.files.set(id, await fs.open(p, value, 0o600))
        return id
      case 'opendir':
        this.dirs.set(id, await fs.opendir(p, { bufferSize: 128 }))
        return id
      case 'lstat':
        return meta(await fs.lstat(p))
      case 'stat':
        return meta(await fs.stat(p))
      case 'realpath':
        return this.uriPath(await fs.realpath(p))
      case 'mkdir':
        return fs.mkdir(p)
      case 'rmdir':
        return fs.rmdir(p)
      case 'unlink':
        return fs.unlink(p)
      case 'rename':
      case 'ext_openssh_rename': {
        const dest = this.disk(value)
        if (method === 'rename') {
          const existing = await fs.lstat(dest).catch((error) => {
            if (error.code !== 'ENOENT') throw error
          })
          if (existing) throw Object.assign(Error('Destination already exists'), { code: 'EEXIST' })
        }
        return fs.rename(p, dest)
      }
      case 'chmod':
        return fs.chmod(p, value)
      default:
        throw Error('Unsupported file operation')
    }
  }
  private async git(id: string, r: Extract<RemoteRequest, { type: 'git' }>, signal: AbortSignal) {
    const spec = launch({ host: '', path: this.disk(r.cwd) }, r.args, { env: r.env, input: r.input }, r.login)
    return new Promise<number | null>((resolve, reject) => {
      if (r.login.agent)
        Object.assign(spec.options.env!, {
          GIT_SSH_COMMAND:
            'ssh -o BatchMode=yes -o ForwardAgent=no -o ControlPath=none -o IdentityFile=none -o PreferredAuthentications=publickey',
        })
      const proc = spawn(spec.exe, spec.args, {
        ...spec.options,
        windowsHide: true,
        stdio: 'pipe',
        detached: process.platform !== 'win32',
      })
      let total = 0,
        over = false
      const stop = () => {
        if (proc.exitCode !== null || proc.signalCode !== null || !proc.pid) return
        if (process.platform === 'win32') {
          spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
          }).on('error', () => proc.kill())
        } else
          try {
            process.kill(-proc.pid, 'SIGKILL')
          } catch {
            proc.kill('SIGKILL')
          }
      }
      signal.addEventListener('abort', stop, { once: true })
      const pending = new Set<Promise<unknown>>()
      let failed = false
      for (const stream of ['stdout', 'stderr'] as const) {
        proc[stream].on('data', (chunk: Buffer) => {
          if (stream === 'stdout' && (total += chunk.length) > r.limit) {
            over = true
            stop()
            return
          }
          proc[stream].pause()
          const sent = Promise.resolve(
            this.send({ type: 'output', id, stream, data: chunk.toString('base64') }),
          )
          pending.add(sent)
          void sent
            .then(
              () => proc[stream].resume(),
              () => {
                failed = true
                stop()
              },
            )
            .finally(() => pending.delete(sent))
        })
      }
      proc.on('error', reject)
      proc.on('close', async (code) => {
        signal.removeEventListener('abort', stop)
        await Promise.allSettled([...pending])
        if (over || failed) reject(Error(over ? 'Git output too large' : 'Lost remote connection'))
        else resolve(code)
      })
      proc.stdin.on('error', () => {})
      proc.stdin.end(spec.input)
    })
  }
  async handle(id: string, req: JobRequest) {
    switch (req.type) {
      case 'fs':
        return this.io(req.method, req.args)
      case 'cancel':
        this.jobs.get(req.target)?.abort()
        return
      case 'exec':
      case 'git': {
        const ctrl = new AbortController()
        this.jobs.set(id, ctrl)
        try {
          if (req.type === 'exec' && process.platform === 'win32' && req.command === 'powershell.exe')
            return await promisify(execFile)(req.command, req.args, {
              signal: ctrl.signal,
              windowsHide: true,
              timeout: 300000,
              maxBuffer: 8388608,
            })
          return await (req.type === 'git'
            ? this.git(id, req, ctrl.signal)
            : this.exec(req.command, req.args, { ...req.options, signal: ctrl.signal }))
        } finally {
          this.jobs.delete(id)
        }
      }
    }
  }
  dispose() {
    for (const job of this.jobs.values()) job.abort()
    for (const file of [...this.files.values(), ...this.dirs.values()]) void file.close().catch(() => {})
  }
}
