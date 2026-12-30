import * as v from 'vscode'
import { tr } from '../i18n'
import type { ResourceCatalog } from '../core/resources'
import type { Connections } from '../core/connections'
import { message, sshExe } from '../core/ssh'
import { confirm } from '../operations'
import { Tunnels } from './manager'
import { localAddress, targetAddress, type Snapshot } from './types'

const viewId = 'personalResources.tunnels'
type Focus = { host: string; add: boolean }

export class TunnelPanel implements v.WebviewViewProvider {
  readonly tunnels: Tunnels
  private view?: v.WebviewView
  private ready = false
  private focus?: Focus
  private status = v.window.createStatusBarItem('resources.tunnels', v.StatusBarAlignment.Right, 38)
  constructor(
    private ctx: v.ExtensionContext,
    private sessions: Connections,
    private render: (web: v.Webview, root: v.Uri, kind: string) => void,
    private resources: ResourceCatalog,
    private countsChanged: () => void,
  ) {
    this.tunnels = new Tunnels(
      ctx.globalState,
      sshExe,
      (host) => (host ? sessions.monitor(host) : undefined),
      () => this.changed(),
    )
    this.status.name = tr('SSH Tunnels')
    this.status.command = 'personalResources.forward'
    ctx.subscriptions.push(
      this.status,
      this.tunnels,
      sessions.onChange(() => {
        this.tunnels.sync()
        this.publish()
      }),
      resources.subscribe((area) => {
        if (!area || area === 'tunnels') this.publish()
      }),
      v.window.registerWebviewViewProvider(viewId, this, {
        webviewOptions: { retainContextWhenHidden: true },
      }),
    )
  }
  async show(host = '', add = false) {
    if (this.sessions.workspace?.host === host && this.sessions.workspace.kind !== 'ssh-remote') {
      await v.commands.executeCommand(
        add ? 'remote.tunnel.forwardCommandPalette' : '~remote.forwardedPorts.focus',
      )
      return
    }
    if (host && !this.resources.visible('tunnels')(host)) this.resources.filter('tunnels', 'all')
    this.focus = { host, add }
    await v.commands.executeCommand(viewId + '.focus')
    this.publish()
  }
  resolveWebviewView(view: v.WebviewView) {
    this.view = view
    this.ready = false
    const received = view.webview.onDidReceiveMessage(async (m) => {
      try {
        await this.handle(view.webview, m)
      } catch (e) {
        void view.webview.postMessage({ type: 'error', message: message(e), request: m.request })
      }
    })
    const visible = view.onDidChangeVisibility(() => this.publish())
    view.onDidDispose(() => {
      if (this.view === view) this.view = undefined
      received.dispose()
      visible.dispose()
    })
    this.render(view.webview, this.ctx.extensionUri, 'tunnels')
  }
  private snapshot(): Snapshot {
    const scope = this.resources.scope('tunnels')
    const visible = this.resources.visible('tunnels')
    const rules = this.resources.profiles.active.tunnels ?? []
    const tunnels = this.tunnels
      .list()
      .filter((r) => visible(r.host) && (scope !== 'workspace' || rules.includes(r.id)))
    const hosts = new Set([...this.sessions.aliases, ...tunnels.map((r) => r.host)])
    const peer = this.sessions.workspace
    if (peer && peer.kind !== 'ssh-remote') hosts.delete(peer.host)
    const servers = [...hosts].filter(visible).map((host) => {
      const session = this.sessions.monitor(host)
      return {
        host,
        online: !!session?.online,
        connecting: session?.state === 'Connecting',
        configured: this.sessions.aliases.includes(host),
      }
    })
    return { servers, tunnels, scope }
  }
  private publish() {
    if (!this.ready || !this.view?.visible) return
    void this.view.webview.postMessage({ type: 'tunnels', data: this.snapshot(), focus: this.focus })
    this.focus = undefined
  }
  private changed() {
    const rows = this.tunnels.list()
    const active = this.tunnels.count()
    const failures = rows.filter((r) => r.error)
    if (active || failures.length) {
      this.status.text =
        (failures.length ? '$(warning) ' : '$(radio-tower) ') +
        (active === 1 ? tr('1 Tunnel') : tr('{0} Tunnels', active))
      this.status.tooltip = [
        tr('SSH Tunnels'),
        ...rows
          .filter((r) => r.phase !== 'Stopped')
          .map(
            (r) => r.host + ' · ' + targetAddress(r) + ' · ' + tr(r.phase) + (r.error ? ' · ' + r.error : ''),
          ),
      ].join('\n')
      this.status.show()
    } else this.status.hide()
    this.resources.changed('tunnels')
    this.countsChanged()
  }
  private async handle(web: v.Webview, m: any) {
    const { id, type, request } = m
    switch (type) {
      case 'ready':
        this.ready = true
        this.publish()
        return
      case 'manager':
        return v.commands.executeCommand('personalResources.manageProfiles', 'environments')
      case 'scope':
        return this.resources.filter('tunnels', m.scope)
      case 'refresh':
        await this.sessions.load()
        return
      case 'config':
        return v.commands.executeCommand('personalResources.config')
      case 'connect':
        if (typeof m.host === 'string' && this.sessions.aliases.includes(m.host))
          await this.sessions.connect(m.host)
        return
      case 'preview': {
        const old = id ? this.tunnels.get(id) : undefined
        const port = old?.close && old.port === m.port ? old.port : await this.tunnels.preview(m.port)
        return web.postMessage({ type, request, port })
      }
      case 'save': {
        const profile = this.resources.profiles.opened
        const saved = await this.tunnels.save(m.draft, id, m.start === true)
        if (!id && profile) await this.resources.link(profile.id, 'tunnels', saved, true)
        this.resources.changed('tunnels')
        return web.postMessage({ type: 'saved', request, id: saved })
      }
      case 'rename':
        return this.tunnels.rename(id, m.name)
      case 'delete': {
        const r = this.tunnels.get(id).rule
        if (
          await confirm(
            tr('Delete this SSH tunnel?'),
            r.host + ' · ' + targetAddress(r) + ' · ' + r.name,
            tr('Delete Rule'),
          )
        ) {
          await this.tunnels.run(id, type)
          await this.resources.unlinkAll('tunnels', id)
          this.resources.changed('tunnels')
        }
        return
      }
      case 'stop':
      case 'start':
      case 'restart':
        if (type !== 'stop' && !this.sessions.monitor(this.tunnels.get(id).rule.host)?.online)
          throw Error(tr('Connect to the server first'))
        return this.tunnels.run(id, type)
      case 'copy':
      case 'open': {
        const r = this.tunnels.get(id)
        if (!r.port || r.phase !== 'Running') return
        const address = localAddress(r.port)
        if (type === 'copy') {
          await v.env.clipboard.writeText(address)
          v.window.setStatusBarMessage(tr('Copied {0}', address), 2000)
        } else await v.env.openExternal(v.Uri.parse('http://' + address))
        return
      }
    }
  }
}
