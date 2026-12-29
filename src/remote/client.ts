import * as v from 'vscode'
import { createHash, randomUUID } from 'node:crypto'
import { tr } from '../i18n'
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
  const client = (workspace = new WorkspaceClient(host, first))
  ctx.subscriptions.push(client, {
    dispose() {
      if (workspace === client) workspace = undefined
    },
  })
  return client
}
export class WorkspaceClient {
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
  ) {
    this.subscriptions.push(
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
    if (!v.workspace.isTrusted) return false
    return (this.connecting ??= this.request<WorkspaceInfo>({ type: 'hello', channel: this.channel })
      .then((info) => {
        if (info?.protocol !== protocol) return false
        this.info = info
        return true
      })
      .catch(() => false)
      .finally(() => {
        this.connecting = undefined
      }))
  }
  async request<T = void>(
    req: RemoteRequest,
    signal?: AbortSignal,
    stream?: (key: 'stdout' | 'stderr', data: Buffer) => void,
  ): Promise<T> {
    signal?.throwIfAborted()
    if (!v.workspace.isTrusted) throw Error(tr('Trust this workspace first'))
    if (req.type !== 'hello' && !this.info)
      throw Error(tr('Install Resources Remote Helper in this remote window first.'))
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
  private io<T = any>(method: string, ...args: unknown[]) {
    return this.request<T>({ type: 'fs', method, args })
  }
  private attrs(st: { mode: number; size: number; mtimeMs: number; directory: boolean; link: boolean }) {
    return { ...st, isDirectory: () => st.directory, isSymbolicLink: () => st.link }
  }
  private async fallback(path: string) {
    const stat = await v.workspace.fs.stat(this.uri(path))
    const directory = !!(stat.type & v.FileType.Directory),
      link = !!(stat.type & v.FileType.SymbolicLink)
    return this.attrs({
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
      const names = await v.workspace.fs.readDirectory(this.uri(path))
      for (let i = 0; i < names.length; i += 32) {
        signal?.throwIfAborted()
        const entries = await Promise.all(
          names.slice(i, i + 32).map(async ([filename]) => {
            const attrs = await this.fallback(v.Uri.joinPath(this.uri(path), filename).path).catch(
              () => undefined,
            )
            return attrs ? { filename, attrs } : undefined
          }),
        )
        yield entries.filter((entry) => entry !== undefined)
      }
      return
    }
    const id = await this.io('opendir', path)
    try {
      while (true) {
        signal?.throwIfAborted()
        const results = await this.io<{ filename: string; attrs: any }[]>('readdir', id)
        if (!results.length) break
        yield results
          .filter((r) => r.attrs)
          .map(({ filename, attrs }) => ({ filename, attrs: this.attrs(attrs) }))
      }
    } finally {
      await this.io('close', id)
    }
  }
  async call<T = void>(method: string, ...args: any[]): Promise<T> {
    const [key, value, start, size, offset] = args
    const fs = v.workspace.fs
    let result
    switch (method) {
      case 'stat':
      case 'lstat':
        result = this.info ? this.attrs(await this.io(method, key)) : await this.fallback(key)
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
      case 'readData': {
        const bytes = Buffer.from(await this.io('read', key, size, offset), 'base64')
        result = bytes.copy(value, start)
        break
      }
      case 'writeData':
        await this.io('write', key, value.subarray(start, start + size).toString('base64'), offset)
        break
      default:
        result = await this.io(method, ...args)
    }
    return result as T
  }
  dispose() {
    this.pending.clear()
    this.streams.clear()
    for (const item of this.subscriptions) item.dispose()
  }
}
