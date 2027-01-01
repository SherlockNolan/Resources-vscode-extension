import { watchGitSelection, type NativeSelection } from '../git/selection'
import * as v from 'vscode'
import * as fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { RemoteJobs } from './jobs'
import { homedir, hostname, userInfo } from 'node:os'
import { Session } from '../core/ssh'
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
  repositories: (NativeSelection & { inputBox: { value: string }; status(): Promise<void> })[]
  openRepository(root: v.Uri): Promise<NativeSelection | null>
  onDidOpenRepository: v.Event<NativeSelection>
  onDidCloseRepository: v.Event<NativeSelection>
}
export class WorkspaceService {
  private local = new Session('', '', 'local')
  private jobs = new RemoteJobs(
    (event) => this.send(event),
    disk,
    uriPath,
    (cmd, args, options) => this.local.exec(cmd, args, options),
  )
  private api?: NativeGit
  private last = ''
  private repoUpdate?: Promise<unknown>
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
      const update = () => this.updateRepositories()
      ctx.subscriptions.push(
        watchGitSelection(api, (uri) => this.publish({ type: 'selectedRepository', path: uri.path })),
        api.onDidOpenRepository(update),
        api.onDidCloseRepository(update),
      )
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
  private updateRepositories() {
    if (this.disposed) return
    const repos = this.repositories()
    const key = JSON.stringify(repos)
    if (this.last !== key) {
      this.last = key
      this.repoUpdate = Promise.resolve(this.send({ type: 'repos', repos })).catch(() => {
        if (this.last === key) this.last = ''
      })
    }
    return this.repoUpdate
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
          canOpenRepository: !!this.api?.openRepository,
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
      case 'openRepository': {
        if (!this.api) return
        const root = v.Uri.from({ scheme: 'file', path: req.path })
        if (!v.workspace.getConfiguration('git', root).get('enabled', true)) return
        await this.api.openRepository(root)
        // Deliver the actual roots before the UI chooses a provider. Git can
        // decline the request or return an enclosing repository instead.
        await this.updateRepositories()
        return
      }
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
      default:
        return this.jobs.handle(id, req)
    }
  }
  dispose() {
    this.disposed = true
    clearInterval(this.timer)
    this.jobs.dispose()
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
  let ready: Promise<void> | undefined
  ctx.subscriptions.push(
    // VS Code resolves the SCM provider handle in its owning extension host.
    v.commands.registerCommand('resources.git.fullRemote', (scm?: v.SourceControl) => {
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
        if (req.type === 'hello') {
          channel = req.channel
          ready ??= service.init(ctx)
        }
        if (!ready) return { error: 'Remote Helper has not been requested' }
        await ready
        return { value: await service.handle(id, req) }
      } catch (e: any) {
        return { error: e.message || String(e), code: e.code, exitCode: e.exitCode }
      }
    }),
  )
}
