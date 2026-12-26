import type { WorkspaceClient } from '../remote/client'
import { tr } from '../i18n'
import * as v from 'vscode'
import { hosts, Session, message, monitorSsh } from './ssh'
import { probeWindows } from './windows'
import type { HostInfo } from '../types'
export const settings = () => v.workspace.getConfiguration('personalResources')
export const report = (error: unknown) => {
  if (!(error instanceof v.CancellationError)) void v.window.showErrorMessage('Resources · ' + message(error))
}
export const safely = (promise: Promise<unknown>) => {
  promise.catch(report)
}
export class Connections {
  readonly all = new Map<string, Session>()
  // Local and Windows collectors do not provide a POSIX Files or Git connection.
  private readonly standalone = new Map<string, Session>()
  private readonly probes = new Map<string, AbortController>()
  aliases: string[] = []
  config = settings().get<string>('sshConfig', '')
  private events = new v.EventEmitter<string>()
  readonly onChange = this.events.event
  private frames = new v.EventEmitter<string>()
  readonly onFrame = this.frames.event
  private generation = 0
  constructor(
    private stopped: (alias: string) => void,
    readonly workspace?: WorkspaceClient,
  ) {}
  attach() {
    const peer = this.workspace
    if (!peer) return
    const host = peer.host
    let session = this.all.get(host)
    if (!session) {
      session = new Session(host, this.config, 'workspace', undefined, peer)
      this.all.set(host, session)
      session.on('state', () => this.events.fire(host))
      session.on('sample', () => this.frames.fire(host))
    }
    session.useWorkspace(peer)
    if (peer.info && !session.windows) void session.detectCapabilities().catch(() => {})
    this.aliases = [host, ...this.aliases.filter((a) => a !== host)]
    this.events.fire(host)
    return session
  }
  async load() {
    const generation = ++this.generation
    const config = settings().get<string>('sshConfig', '')
    const list = await hosts(config)
    if (generation !== this.generation) return
    for (const [host] of this.all)
      if (host !== this.workspace?.host && (config !== this.config || !list.includes(host))) this.close(host)
    for (const host of [...this.standalone.keys(), ...this.probes.keys()])
      if (host && (config !== this.config || !list.includes(host))) this.closeMonitor(host)
    this.config = config
    this.aliases = this.workspace
      ? [this.workspace.host, ...list.filter((x) => x !== this.workspace!.host)]
      : list
    this.events.fire('')
  }
  list(): HostInfo[] {
    return this.aliases.map((host) => this.all.get(host)?.info() || { host, status: 'Not Connected' })
  }
  online() {
    return Array.from(this.all.values()).filter((s) => s.online)
  }
  monitor(host?: string) {
    if (host === undefined) return
    return this.standalone.get(host) ?? this.all.get(host)
  }
  monitorList(): HostInfo[] {
    const local: HostInfo = this.standalone.get('')?.info() ?? {
      host: '',
      local: true,
      status: 'Not Connected',
      platform: process.platform === 'win32' ? 'windows' : 'linux',
    }
    const remote = this.list().map(
      (s) =>
        this.standalone.get(s.host)?.info() ??
        (this.probes.has(s.host) ? { ...s, status: 'Connecting' as const } : s),
    )
    return ['win32', 'linux'].includes(process.platform) ? [local, ...remote] : remote
  }
  monitored() {
    return [...this.all.values(), ...this.standalone.values()].filter((s) => s.monitoring && s.online)
  }
  async chooseMonitor(host: string) {
    if (typeof host !== 'string' || (host !== '' && !this.aliases.includes(host)))
      throw Error(tr('Invalid SSH host alias'))
    const previous = this.monitor(host)
    if (previous?.online) return previous
    if (previous?.state === 'Connecting' || this.probes.has(host)) return
    if (previous) this.closeMonitor(host)
    if (host) {
      const token = new AbortController()
      this.probes.set(host, token)
      this.events.fire(host)
      try {
        const windows = await probeWindows(monitorSsh(host, this.config), token.signal)
        if (token.signal.aborted) return
        if (!windows) return this.connect(host)
      } catch (e) {
        if (token.signal.aborted) return
        throw e
      } finally {
        if (this.probes.get(host) === token) this.probes.delete(host)
        this.events.fire(host)
      }
    }
    const session = new Session(host, this.config, host ? 'windows' : 'local', async () => {
      const accept = tr('Upload and Run')
      return (
        (await v.window.showWarningMessage(
          tr('Install the Windows monitor on {0}?', host),
          {
            modal: true,
            detail: tr(
              'Resources will upload its Argus-based collector to %LOCALAPPDATA%\\Resources\\Monitor on {0} and run it as your SSH user. The verified executable stays cached. No service or driver is installed.\n\nAGPL-3.0-or-later. Get the source free in dist/resources-monitor-source.tar.gz in the extension or run the collector with --source collector.tar.gz.',
              host,
            ),
          },
          accept,
        )) === accept
      )
    })
    this.standalone.set(host, session)
    session.on('state', () => this.events.fire(host))
    session.on('sample', () => this.frames.fire(host))
    session.on('finished', (error?: Error) => {
      if (this.standalone.get(host) !== session) return
      this.closeMonitor(host)
      if (error) report(error)
    })
    this.events.fire(host)
    try {
      await session.connect()
      if (!session.disposed) return session
    } catch (e) {
      if (this.standalone.get(host) !== session) return
      this.closeMonitor(host)
      throw e
    }
  }
  closeMonitor(host: string) {
    this.probes.get(host)?.abort()
    this.probes.delete(host)
    const standalone = this.standalone.get(host)
    if (standalone) {
      this.standalone.delete(host)
      standalone.dispose()
    } else if (this.workspace?.host === host) return this.all.get(host)?.stopWorkspaceMonitor()
    else if (this.all.has(host)) return this.close(host)
    this.events.fire(host)
  }
  get(host: string) {
    const session = this.all.get(host)
    if (!session?.online) throw new Error(tr('Connect to {0} first', host))
    return session
  }
  async choose(connected = true) {
    const choices = this.list()
      .filter((h) => !connected || this.all.get(h.host)?.online)
      .map((h) => ({ label: h.host, description: tr(h.status) }))
    if (!choices.length)
      throw new Error(
        connected ? tr('Connect to a server first') : tr('No host aliases found in SSH configuration'),
      )
    return (
      await v.window.showQuickPick(choices, {
        placeHolder: connected ? tr('Select a connected server') : tr('Select an SSH server to connect to'),
      })
    )?.label
  }
  async connect(alias?: string) {
    const host = alias || (await this.choose(false))
    if (!host) return
    if (!this.aliases.includes(host)) throw new Error(tr('Refresh the SSH configuration'))
    if (this.workspace?.host === host) return this.all.get(host) ?? this.attach()
    const old = this.all.get(host)
    if (old?.online) return old
    if (old?.state === 'Connecting') return
    if (old) this.close(host)
    const session = new Session(host, this.config)
    this.all.set(host, session)
    session.on('state', () => this.events.fire(host))
    session.on('sample', () => this.frames.fire(host))
    this.events.fire(host)
    try {
      await v.window.withProgress(
        {
          location: v.ProgressLocation.Notification,
          title: tr('Resources · Connecting to {0}', host),
          cancellable: true,
        },
        async (_, cancel) => {
          cancel.onCancellationRequested(() => {
            if (this.all.get(host) === session) this.close(host)
          })
          await session.connect()
        },
      )
      return session
    } catch (error) {
      if (session.disposed) return
      this.close(host)
      const result = await v.window.showErrorMessage(host + ' · ' + message(error), tr('Sign In in Terminal'))
      if (result) await v.commands.executeCommand('personalResources.interactive', host)
    }
  }
  close(host: string) {
    if (this.workspace?.host === host) return this.all.get(host)?.stopWorkspaceMonitor()
    const previous = this.all.get(host)
    if (!previous) return
    this.all.delete(host)
    this.stopped(host)
    previous.dispose()
    this.events.fire(host)
  }
  dispose() {
    for (const token of this.probes.values()) token.abort()
    this.probes.clear()
    for (const session of this.standalone.values()) session.dispose()
    this.standalone.clear()
    this.events.dispose()
    this.frames.dispose()
    for (const session of this.all.values()) session.dispose()
    this.all.clear()
  }
}
