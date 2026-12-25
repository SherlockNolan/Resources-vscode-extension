import { tr } from '../i18n'
import * as v from 'vscode'
import { hosts, Session, message } from './ssh'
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
  aliases: string[] = []
  config = settings().get<string>('sshConfig', '')
  private events = new v.EventEmitter<string>()
  readonly onChange = this.events.event
  private frames = new v.EventEmitter<string>()
  readonly onFrame = this.frames.event
  private generation = 0
  constructor(private stopped: (alias: string) => void) {}
  async load() {
    const generation = ++this.generation
    const config = settings().get<string>('sshConfig', '')
    const list = await hosts(config)
    if (generation !== this.generation) return
    for (const [host] of this.all) if (config !== this.config || !list.includes(host)) this.close(host)
    this.config = config
    this.aliases = list
    this.events.fire('')
  }
  list(): HostInfo[] {
    return this.aliases.map((host) => this.all.get(host)?.info() || { host, status: 'Not Connected' })
  }
  online() {
    return Array.from(this.all.values()).filter((s) => s.online)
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
    const previous = this.all.get(host)
    if (!previous) return
    this.all.delete(host)
    this.stopped(host)
    previous.dispose()
    this.events.fire(host)
  }
  dispose() {
    this.events.dispose()
    this.frames.dispose()
    for (const session of this.all.values()) session.dispose()
    this.all.clear()
  }
}
