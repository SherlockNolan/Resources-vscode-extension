import { FileChannel } from './fileChannel'
import * as v from 'vscode'
import { createHash, randomUUID } from 'node:crypto'
import { tr } from '../i18n'
import { helperMode } from './mode'
import { agentFingerprints } from './agent'
import type { Location } from '../types'
import {
  notify,
  protocol,
  rpc,
  remoteKinds,
  sshAlias,
  take,
  type WorkspaceInfo,
  type NativeRepo,
  type RemoteRequest,
  type RemoteEvent,
  type Response,
} from './protocol'

export let workspace: WorkspaceClient | undefined
export function detectWorkspace(ctx: v.ExtensionContext) {
  const kind = v.env.remoteName
  if (!kind || !remoteKinds.includes(kind)) return
  const first = v.workspace.workspaceFolders?.find((w) => w.uri.scheme === 'vscode-remote')?.uri
  if (!first) return
  if (!first.authority.startsWith(kind + '+')) return
  const host =
    kind === 'ssh-remote'
      ? sshAlias(first.authority)
      : kind === 'wsl'
        ? 'VSCode-WSL:' + encodeURIComponent(first.authority.slice(4))
        : 'VSCode-Container:' + createHash('sha256').update(first.authority).digest('hex').slice(0, 12)
  if (!host) return
  const vsix = v.Uri.joinPath(ctx.extensionUri, 'dist', 'resources-remote.vsix')
  const client = (workspace = new WorkspaceClient(host, first, vsix))
  ctx.subscriptions.push(client, {
    dispose() {
      if (workspace === client) workspace = undefined
    },
  })
  return client
}
export class WorkspaceClient {
  readonly mode = helperMode()
  private disposed = false
  private readonly helperChanges = new v.EventEmitter<void>()
  readonly onDidChangeHelper = this.helperChanges.event
  private setup?: Promise<boolean>
  private finishSetup?: (ready: boolean) => void
  private installCommand?: Promise<void>
  private handshakeError?: string
  installError?: string
  needsReload = false
  get installing() {
    return !!this.setup && !this.info
  }
  get fallback() {
    return this.mode === 'auto' && !this.info && v.workspace.isTrusted
  }
  get unavailable() {
    if (this.installing) return tr('Installing Remote Helper…')
    if (this.installError) return this.installError
    return this.mode === 'never'
      ? tr('Remote Helper is disabled. Change Remote Helper Mode and reload the window.')
      : tr('Install Resources Remote Helper in this remote window first.')
  }
  info?: WorkspaceInfo
  private readonly channel = randomUUID()
  private pending = new Map<string, RemoteRequest>()
  private streams = new Map<string, (stream: 'stdout' | 'stderr', data: Buffer) => void>()
  private subscriptions: v.Disposable[] = []
  private events = new v.EventEmitter<RemoteEvent>()
  readonly onEvent = this.events.event
  private connecting?: Promise<boolean>
  constructor(
    readonly host: string,
    readonly base: v.Uri,
    private readonly vsix: v.Uri,
  ) {
    this.subscriptions.push(
      this.helperChanges,
      this.events,
      v.commands.registerCommand(take, (id: string) => {
        const req = this.pending.get(id)
        this.pending.delete(id)
        return req
      }),
      v.commands.registerCommand(notify, (channel: string, event: RemoteEvent) => {
        if (channel !== this.channel || !v.workspace.isTrusted) return
        if (event.type === 'output') {
          this.streams.get(event.id)?.(event.stream, Buffer.from(event.data, 'base64'))
          return
        }
        if (!this.info) return
        if (event.type === 'repos') this.info.repos = event.repos
        this.events.fire(event)
      }),
    )
  }
  get kind() {
    return this.base.authority.split('+')[0]
  }
  get label() {
    return this.kind === 'ssh-remote' ? 'Remote-SSH' : this.kind === 'wsl' ? 'WSL' : 'Dev Container'
  }
  matches(u: v.Uri) {
    return u.scheme === this.base.scheme && u.authority === this.base.authority
  }
  uri(path: string) {
    return this.base.with({ path, query: '', fragment: '' })
  }
  get roots(): Location[] {
    return (v.workspace.workspaceFolders || [])
      .filter((w) => this.matches(w.uri))
      .map((w) => ({ host: this.host, path: w.uri.path }))
  }
  native(loc: Location): NativeRepo | undefined {
    return loc.host === this.host ? this.info?.repos.find((r) => r.path === loc.path) : undefined
  }
  async connect() {
    if (this.info) return true
    if (this.disposed || this.mode === 'never' || !v.workspace.isTrusted) return false
    if (this.connecting) return this.connecting
    const attempt = this.request<WorkspaceInfo>({ type: 'hello', channel: this.channel })
      .then((info) => {
        if (this.disposed || !v.workspace.isTrusted) return false
        if (this.info) return true
        if (info?.protocol !== protocol) throw Error(tr('Incompatible Remote Helper version.'))
        this.info = info
        this.needsReload = false
        this.installError = undefined
        this.finishSetup?.(true)
        this.helperChanges.fire()
        return true
      })
      .catch((error) => {
        this.handshakeError = error instanceof Error ? error.message : String(error)
        return false
      })
      .finally(() => {
        if (this.connecting === attempt) this.connecting = undefined
      })
    this.connecting = attempt
    return attempt
  }
  ensureHelper(explicit = false): Promise<boolean> {
    if (this.info) return Promise.resolve(true)
    if (this.disposed || !v.workspace.isTrusted || this.mode === 'never') return Promise.resolve(false)
    if (this.setup) return this.setup
    if (!explicit && (this.installError || this.mode !== 'auto')) return Promise.resolve(false)
    this.installError = undefined
    this.setup = this.install().finally(() => {
      this.setup = undefined
      if (this.info || this.disposed) return
      this.helperChanges.fire()
      if (this.installError) this.showFailure(this.installError)
    })
    this.helperChanges.fire()
    return this.setup
  }
  private showFailure(reason: string) {
    const action = this.needsReload ? tr('Reload Window') : tr('Retry')
    void v.window.showWarningMessage(reason, action).then((choice) => {
      if (choice !== action || this.disposed || this.info || reason !== this.installError) return
      if (this.needsReload) void v.commands.executeCommand('workbench.action.reloadWindow')
      else void this.ensureHelper(true)
    })
  }
  private async install() {
    const seconds = 30
    let stage = tr('Remote Helper handshake')
    let timer: NodeJS.Timeout | undefined
    let timedOut = false
    // VS Code may announce activation before its install command returns.
    const attached = new Promise<boolean>((resolve) => {
      this.finishSetup = resolve
    })
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true
        this.connecting = undefined
        reject(Error(tr('Timed out after {0} seconds waiting for {1}.', seconds, stage)))
      }, seconds * 1000)
    })
    const run = async () => {
      if ((await this.connect()) || this.info) return true
      if (timedOut || this.disposed || !v.workspace.isTrusted) return false
      if (!this.needsReload) {
        stage = tr('VS Code extension installation')
        // Retrying a timed-out VSIX command must not start a second installation.
        this.installCommand ??= Promise.resolve(
          v.commands.executeCommand<void>('workbench.extensions.installExtension', this.vsix),
        ).finally(() => {
          this.installCommand = undefined
        })
        await this.installCommand
        stage = tr('Remote Helper activation')
        if (await this.connect()) return true
      }
      if (timedOut || this.disposed) return false
      this.needsReload = true
      throw Error(
        [this.handshakeError, tr('Reload this remote window to activate Resources Remote Helper.')].join(' '),
      )
    }
    try {
      return await Promise.race([run(), attached, deadline])
    } catch (error) {
      if (this.info) return true
      if (!this.disposed) {
        const reason = error instanceof Error ? error.message : String(error)
        this.installError = tr('Remote Helper setup failed on {0}. {1}', this.host, reason)
      }
      return false
    } finally {
      this.finishSetup = undefined
      clearTimeout(timer)
    }
  }
  async request<T = void>(
    req: RemoteRequest,
    signal?: AbortSignal,
    stream?: (key: 'stdout' | 'stderr', data: Buffer) => void,
  ): Promise<T> {
    signal?.throwIfAborted()
    if (!v.workspace.isTrusted) throw Error(tr('Trust this workspace first'))
    if (this.fallback && req.type !== 'hello' && req.type !== 'cancel') {
      await this.ensureHelper()
      signal?.throwIfAborted()
    }
    if (this.mode === 'never' || (req.type !== 'hello' && !this.info)) throw Error(this.unavailable)
    const id = randomUUID()
    const cancel = () => {
      this.pending.delete(id)
      void this.request({ type: 'cancel', target: id }).catch(() => {})
    }
    this.pending.set(id, req)
    if (stream) this.streams.set(id, stream)
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      const reply = await v.commands.executeCommand<Response>(rpc, id)
      if (!reply) throw Error(tr('Remote Helper is unavailable. Reload the remote window.'))
      if (reply.error) throw Object.assign(Error(reply.error), { code: reply.code, exitCode: reply.exitCode })
      return reply.value
    } finally {
      signal?.removeEventListener('abort', cancel)
      this.pending.delete(id)
      this.streams.delete(id)
    }
  }
  async verifyAgent(signal?: AbortSignal) {
    const [local, remote] = await Promise.all([
      agentFingerprints(signal),
      this.request<string[]>({ type: 'agent' }, signal),
    ])
    signal?.throwIfAborted()
    if (!local.length || local.join() !== remote.join())
      throw Error(
        tr(
          'The current VS Code connection does not expose the same SSH agent identities as this computer. Choose another account.',
        ),
      )
  }
  exec(command: string, args: string[], options: { signal?: AbortSignal } = {}) {
    const { signal, ...safe } = options
    return this.request<{ stdout: string; stderr: string }>(
      { type: 'exec', command, args, options: safe },
      signal,
    )
  }
  private files = new FileChannel((req) => this.request(req))
  async readFile(path: string) {
    return Buffer.from(await v.workspace.fs.readFile(this.uri(path)))
  }
  private async fallbackStat(path: string) {
    const stat = await v.workspace.fs.stat(this.uri(path))
    const directory = !!(stat.type & v.FileType.Directory),
      link = !!(stat.type & v.FileType.SymbolicLink)
    return this.files.attrs({
      mode: directory ? 0o040755 : 0o100644,
      size: stat.size,
      mtimeMs: stat.mtime,
      directory,
      link,
    })
  }
  async *directory(path: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (!this.info) {
      if (this.mode === 'always') throw Error(this.unavailable)
      const names = await v.workspace.fs.readDirectory(this.uri(path))
      for (let i = 0; i < names.length; i += 32) {
        signal?.throwIfAborted()
        const entries = await Promise.all(
          names.slice(i, i + 32).map(async ([filename]) => {
            const attrs = await this.fallbackStat(v.Uri.joinPath(this.uri(path), filename).path).catch(
              () => undefined,
            )
            return attrs ? { filename, attrs } : undefined
          }),
        )
        yield entries.filter((entry) => entry !== undefined)
      }
      return
    }
    yield* this.files.directory(path, signal)
  }
  async call<T = void>(method: string, ...args: any[]): Promise<T> {
    const [key, value] = args
    if (!this.info && this.mode === 'always') throw Error(this.unavailable)
    const fs = v.workspace.fs
    let result
    switch (method) {
      case 'stat':
      case 'lstat':
        result = this.info ? await this.files.call<T>(method, key) : await this.fallbackStat(key)
        break
      case 'mkdir':
        await fs.createDirectory(this.uri(key))
        break
      case 'rename':
      case 'ext_openssh_rename':
        await fs.rename(this.uri(key), this.uri(value), { overwrite: method !== 'rename' })
        break
      case 'unlink':
      case 'rmdir':
        await fs.delete(this.uri(key), { recursive: false, useTrash: false })
        break
      default:
        return this.files.call<T>(method, ...args)
    }
    return result as T
  }
  dispose() {
    this.disposed = true
    this.finishSetup?.(false)
    this.pending.clear()
    this.streams.clear()
    for (const item of this.subscriptions) item.dispose()
  }
}
