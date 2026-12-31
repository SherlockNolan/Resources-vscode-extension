import * as v from 'vscode'
import { randomUUID } from 'node:crypto'
import type { Location } from '../types'
import { tr } from '../i18n'

const viewType = 'personalResources.gitPreview'
const scheme = 'resources-git-tab'
const key = 'git.editorLocations'
type Document = v.CustomDocument & { loc: Location }

// A custom editor lets VS Code manage preview replacement and Keep Open in each group.
export class GitEditors<T> implements v.CustomReadonlyEditorProvider<Document> {
  private opening = new Map<string, T>()

  constructor(
    private ctx: v.ExtensionContext,
    private resolve: (panel: v.WebviewPanel, loc: Location, uri: v.Uri, initial?: T) => void,
    changed: () => void,
  ) {
    ctx.subscriptions.push(
      v.window.registerCustomEditorProvider(viewType, this, {
        webviewOptions: { retainContextWhenHidden: true },
      }),
      v.window.tabGroups.onDidChangeTabs(changed),
    )
  }

  find(uri: v.Uri) {
    for (const group of v.window.tabGroups.all) {
      const tab = group.tabs.find(
        ({ input }) => input instanceof v.TabInputCustom && input.uri.toString() === uri.toString(),
      )
      if (tab) return tab
    }
  }

  async remember(uri: v.Uri, loc: Location) {
    const saved = this.ctx.workspaceState.get<Record<string, Location>>(key, {})
    // Preserve restored editors and in-flight opens, without accumulating closed tabs.
    const live = new Set(this.opening.keys())
    for (const group of v.window.tabGroups.all)
      for (const { input } of group.tabs)
        if (input instanceof v.TabInputCustom && input.uri.scheme === scheme) live.add(input.uri.path)
    const entries = Object.entries(saved).filter(([id]) => live.has(id))
    await this.ctx.workspaceState.update(key, { ...Object.fromEntries(entries), [uri.path]: loc })
  }

  async open(loc: Location, initial: T, preserveFocus = false, viewColumn = v.ViewColumn.Active) {
    const uri = v.Uri.from({ scheme, path: '/' + randomUUID() + '.resources-git-view' })
    this.opening.set(uri.path, initial)
    try {
      await this.remember(uri, loc)
      await v.commands.executeCommand('vscode.openWith', uri, viewType, {
        preview: true,
        preserveFocus,
        viewColumn,
      })
      return uri
    } finally {
      this.opening.delete(uri.path)
    }
  }

  openCustomDocument(uri: v.Uri): Document {
    const loc = this.ctx.workspaceState.get<Record<string, Location>>(key, {})[uri.path]
    if (uri.scheme !== scheme || !loc) throw Error(tr('This Git tab is no longer available.'))
    return { uri, loc, dispose() {} }
  }

  resolveCustomEditor({ uri, loc }: Document, panel: v.WebviewPanel) {
    panel.webview.options = { enableScripts: true }
    this.resolve(panel, loc, uri, this.opening.get(uri.path))
  }
}
