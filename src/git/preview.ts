import * as v from 'vscode'
import { randomUUID } from 'node:crypto'
import type { Location } from '../types'
import { tr } from '../i18n'

const viewType = 'personalResources.gitPreview'
const scheme = 'resources-git-tab'
const key = 'git.editorLocations'
type SavedTab = Location & { pinned?: boolean }
type Document = v.CustomDocument & { loc: Location; pinned: boolean }

// A custom editor lets VS Code manage preview replacement and Keep Open in each group.
export class GitEditors<T> implements v.CustomReadonlyEditorProvider<Document> {
  private opening = new Map<string, T>()

  constructor(
    private ctx: v.ExtensionContext,
    private resolve: (panel: v.WebviewPanel, doc: Document, initial?: T) => void,
  ) {
    ctx.subscriptions.push(
      v.window.registerCustomEditorProvider(viewType, this, {
        webviewOptions: { retainContextWhenHidden: true },
      }),
    )
  }

  isActivePreview(uri: v.Uri) {
    const tab = v.window.tabGroups.activeTabGroup.activeTab
    return tab?.isPreview && tab.input instanceof v.TabInputCustom && tab.input.uri.toString() === uri.toString()
  }

  async remember(uri: v.Uri, loc: Location, pinned: boolean) {
    const saved = this.ctx.workspaceState.get<Record<string, SavedTab>>(key, {})
    // Preserve restored editors and in-flight opens, without accumulating closed tabs.
    const live = new Set(this.opening.keys())
    for (const group of v.window.tabGroups.all)
      for (const { input } of group.tabs)
        if (input instanceof v.TabInputCustom && input.uri.scheme === scheme) live.add(input.uri.path)
    const entries = Object.entries(saved).filter(([id]) => live.has(id))
    await this.ctx.workspaceState.update(key, { ...Object.fromEntries(entries), [uri.path]: { ...loc, pinned } })
  }

  async open(loc: Location, initial: T, selection?: { column: v.ViewColumn; current: () => boolean }) {
    const uri = v.Uri.from({ scheme, path: '/' + randomUUID() + '.resources-git-view' })
    this.opening.set(uri.path, initial)
    try {
      await this.remember(uri, loc, false)
      if (selection && !selection.current()) return
      await v.commands.executeCommand('vscode.openWith', uri, viewType, {
        preview: true,
        preserveFocus: !!selection,
        viewColumn: selection?.column ?? v.ViewColumn.Active,
      })
    } finally {
      this.opening.delete(uri.path)
    }
  }

  openCustomDocument(uri: v.Uri): Document {
    const saved = this.ctx.workspaceState.get<Record<string, SavedTab>>(key, {})[uri.path]
    if (uri.scheme !== scheme || !saved) throw Error(tr('This Git tab is no longer available.'))
    const { pinned = false, ...loc } = saved
    return { uri, loc, pinned, dispose() {} }
  }

  resolveCustomEditor(doc: Document, panel: v.WebviewPanel) {
    panel.webview.options = { enableScripts: true }
    this.resolve(panel, doc, this.opening.get(doc.uri.path))
  }
}
