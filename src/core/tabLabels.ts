import * as v from 'vscode'
import { basename } from '../files/storage'
import type { Location } from '../types'

type Mode = 'smart' | 'always' | 'iconOnly'
type Kind = 'files' | 'git'
type Entry = { name: string; host: string; kind: Kind }
const setting = 'personalResources.tabs.remoteLabel'

// One registry per window, including hidden and restored panels in all editor groups.
export class TabLabels {
  private entries = new Map<v.WebviewPanel, Entry>()
  constructor(private ctx: v.ExtensionContext) {
    ctx.subscriptions.push(
      v.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration(setting)) this.refresh()
      }),
    )
  }

  bind(panel: v.WebviewPanel, kind: Kind, loc: Location) {
    this.entries.set(panel, { kind, name: basename(loc), host: loc.host })
    panel.onDidDispose(() => {
      this.entries.delete(panel)
      this.refresh()
    })
    this.icon(panel, kind, !!loc.host)
    this.refresh()
  }

  update(panel: v.WebviewPanel, loc: Location) {
    const entry = this.entries.get(panel)
    if (!entry) return
    const name = basename(loc)
    if (entry.name === name && entry.host === loc.host) return
    if (!!entry.host !== !!loc.host) this.icon(panel, entry.kind, !!loc.host)
    entry.name = name
    entry.host = loc.host
    this.refresh()
  }

  private icon(panel: v.WebviewPanel, kind: Kind, remote: boolean) {
    const svg = (suffix: string) => v.Uri.joinPath(this.ctx.extensionUri, 'resources', kind + suffix + '.svg')
    panel.iconPath = remote ? { light: svg('-ssh-light'), dark: svg('-ssh-dark') } : svg('')
  }

  private refresh() {
    const mode = v.workspace.getConfiguration().get<Mode>(setting, 'smart')
    const hosts = new Map<string, Set<string>>()
    for (const { name, host } of this.entries.values()) {
      if (!hosts.has(name)) hosts.set(name, new Set())
      hosts.get(name)!.add(host)
    }
    for (const [panel, { name, host }] of this.entries) {
      const show = host && (mode === 'always' || (mode === 'smart' && hosts.get(name)!.size > 1))
      const title = show ? name + ' [' + host + ']' : name
      if (panel.title !== title) panel.title = title
    }
  }
}
