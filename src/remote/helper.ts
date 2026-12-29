import * as v from 'vscode'
import * as fs from 'node:fs/promises'
import { randomUUID, createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { spawn } from 'node:child_process'
import { homedir, hostname, userInfo } from 'node:os'
import { Session } from '../core/ssh'
import { launch } from '../git/runner'
import { agentFingerprints } from './agent'
import {
  remoteKinds,
  notify,
  openNativeGit,
  protocol,
  rpc,
  take,
  type RemoteRequest,
  type RemoteEvent,
  type Response,
} from './protocol'

const disk = (p: string) => v.Uri.from({ scheme: 'file', path: p }).fsPath
const uriPath = (p: string) => v.Uri.file(p).path
type NativeGit = {
  repositories: { rootUri: v.Uri; inputBox: { value: string }; status(): Promise<void> }[]
  onDidOpenRepository: v.Event<unknown>
  onDidCloseRepository: v.Event<unknown>
}
function meta(s: import('node:fs').Stats) {
  return {
    size: s.size,
    mtimeMs: s.mtimeMs,
    mode: s.mode,
    directory: s.isDirectory(),
    link: s.isSymbolicLink(),
  }
}
export class WorkspaceService {
  private local = new Session('', '', 'local')
  private files = new Map<string, fs.FileHandle>()
  private dirs = new Map<string, import('node:fs').Dir>()
  private jobs = new Map<string, AbortController>()
  private api?: NativeGit
  private last = ''
  private timer?: NodeJS.Timeout
  private disposed = false
  constructor(private send: (event: RemoteEvent) => Thenable<unknown>) {
    this.local.on('sample', () => {
      if (this.local.model)
        this.publish({
          type: 'frame',
          model: this.local.model,
          details: { ...this.local.details, local: false },
          warnings: this.local.warnings,
        })
    })
    this.local.on('finished', (err?: Error) => {
      if (err) this.publish({ type: 'error', message: err.message })
    })
  }
  private publish(event: RemoteEvent) {
    if (!this.disposed)
      void Promise.resolve(this.send(event)).catch(() => {
        if (this.local.monitoring && !this.local.paused) this.local.toggle()
      })
  }
  async init(ctx: v.ExtensionContext) {
    await this.local.connect()
    const git = v.extensions.getExtension('vscode.git')
    if (!git) return
    try {
      const api: NativeGit = (await git.activate()).getAPI(1)
      if (this.disposed) return
      this.api = api
      const update = () => {
        const repos = this.repositories()
        const key = JSON.stringify(repos)
        if (this.last !== key) {
          this.last = key
          this.publish({ type: 'repos', repos })
        }
      }
      ctx.subscriptions.push(api.onDidOpenRepository(update), api.onDidCloseRepository(update))
      // The public Git API has no inputBox change event.
      this.timer = setInterval(update, 750)
    } catch {
      /* Git may be disabled. Resources can still manage the worktree. */
    }
  }
  private repositories() {
    return (this.api?.repositories ?? []).map((r) => ({
      path: r.rootUri.path,
      draft: r.inputBox.value,
      autoFetch: !!v.workspace.getConfiguration('git', r.rootUri).get('autofetch', false),
    }))
  }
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
    const p = disk(key)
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
        return uriPath(await fs.realpath(p))
      case 'chmod':
        return fs.chmod(p, value)
      default:
        throw Error('Unsupported file operation')
    }
  }
  private async git(id: string, r: Extract<RemoteRequest, { type: 'git' }>, signal: AbortSignal) {
    const spec = launch({ host: '', path: disk(r.cwd) }, r.args, { env: r.env, input: r.input }, r.login)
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
        if (over || failed) reject(Error(over ? 'Git output too large' : 'Lost VS Code connection'))
        else resolve(code)
      })
      proc.stdin.on('error', () => {})
      proc.stdin.end(spec.input)
    })
  }
  async handle(id: string, req: RemoteRequest): Promise<any> {
    if (this.disposed) throw Error('Workspace closed')
    switch (req.type) {
      case 'hello':
        return {
          protocol,
          platform: process.platform,
          home: uriPath(homedir()),
          repos: this.repositories(),
          endpoint: createHash('sha256')
            .update(
              JSON.stringify([
                hostname(),
                userInfo().username,
                homedir(),
                await fs.readFile('/etc/machine-id', 'utf8').catch(() => ''),
              ]),
            )
            .digest('hex'),
        }
      case 'agent':
        return agentFingerprints()
      case 'draft':
      case 'status': {
        const repo = this.api?.repositories.find((r) => r.rootUri.path === req.path)
        if (repo) {
          if (req.type === 'status') await repo.status()
          else repo.inputBox.value = req.value
        }
        return
      }
      case 'monitor': {
        if (!this.local.monitoring && !req.paused) this.local.startMonitor(req.interval)
        this.local.setInterval(req.interval)
        if (this.local.paused !== req.paused) this.local.toggle()
        return
      }
      case 'stopProcess': {
        const row = this.local.model?.processes.find((p) => p.processKey === req.key)
        if (!row) throw Error('Process changed')
        return this.local.stopWindows(row)
      }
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
          if (req.type === 'exec' && this.local.windows && req.command === 'powershell.exe')
            return await promisify(execFile)(req.command, req.args, {
              signal: ctrl.signal,
              windowsHide: true,
              timeout: 300000,
              maxBuffer: 8388608,
            })
          return await (req.type === 'git'
            ? this.git(id, req, ctrl.signal)
            : this.local.exec(req.command, req.args, { ...req.options, signal: ctrl.signal }))
        } finally {
          this.jobs.delete(id)
        }
      }
    }
  }
  dispose() {
    this.disposed = true
    clearInterval(this.timer)
    for (const job of this.jobs.values()) job.abort()
    for (const file of [...this.files.values(), ...this.dirs.values()]) void file.close().catch(() => {})
    this.local.dispose()
  }
}
export async function activate(ctx: v.ExtensionContext) {
  if (
    !remoteKinds.includes(v.env.remoteName || '') ||
    ctx.extension.extensionKind !== v.ExtensionKind.Workspace ||
    !v.workspace.isTrusted
  )
    return
  let channel: string | undefined
  const service = new WorkspaceService((event) =>
    channel ? v.commands.executeCommand(notify, channel, event) : Promise.resolve(),
  )
  ctx.subscriptions.push(service)
  const ready = service.init(ctx)
  ctx.subscriptions.push(
    // VS Code resolves the SCM provider handle in its owning extension host.
    v.commands.registerCommand('personalResources.git.fullRemote', (scm?: v.SourceControl) => {
      if (!v.workspace.isTrusted) return
      const root = scm?.rootUri
      const path = scm?.id === 'git' && root?.scheme === 'file' ? root.path : undefined
      return v.commands.executeCommand(openNativeGit, path)
    }),
    // Accept only opaque, single-use requests issued by our UI in this window.
    v.commands.registerCommand(rpc, async (id: string): Promise<Response> => {
      if (!v.workspace.isTrusted || typeof id !== 'string') return { error: 'Untrusted workspace' }
      const req = await v.commands.executeCommand<RemoteRequest>(take, id)
      if (!req) return { error: 'Expired workspace request' }
      try {
        await ready
        if (req.type === 'hello') channel = req.channel
        return { value: await service.handle(id, req) }
      } catch (e: any) {
        return { error: e.message || String(e), code: e.code, exitCode: e.exitCode }
      }
    }),
  )
}
