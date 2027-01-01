import * as v from 'vscode'
import { randomUUID } from 'node:crypto'
import type { Location } from '../types'
import { tr } from '../i18n'
import { basename } from '../files/storage'
import { closeRestoredTabs, restorePanel, tabSettings } from '../core/tabRestore'

const viewType = 'resources.gitPreview'
const scheme = 'resources-git-tab'
const key = 'git.editorLocations'
// Older editors used the whole path as their storage key.
const idOf = (uri: v.Uri) => (uri.authority === 'editor' ? uri.query : uri.path)
type SavedTab = Location & { pinned?: boolean }
type Document = v.CustomDocument & { loc?: Location; pinned: boolean }

// A custom editor lets VS Code manage preview replacement and Keep Open in each group.
export class GitEditors<T> implements v.CustomReadonlyEditorProvider<Document> {
  private opening = new Map<string, T>()

  constructor(
    private ctx: v.ExtensionContext,
    private resolve: (panel: v.WebviewPanel, doc: Document, initial?: T) => void,
  ) {
    // Snapshot native previews before any user command opens a new one. Keep Open
    // and VS Code's own sticky tabs are independent of our repository lock.
    const previews = tabSettings().get('restorePreviewTabs', false)
    const saved = ctx.workspaceState.get<Record<string, SavedTab>>(key, {})
    closeRestoredTabs(
      ({ input, isPreview, isPinned }, restore) =>
        input instanceof v.TabInputCustom &&
        input.viewType === viewType &&
        input.uri.scheme === scheme &&
        (!restore || (!previews && isPreview && !isPinned && !saved[idOf(input.uri)]?.pinned)),
    )
    ctx.subscriptions.push(
      v.window.registerCustomEditorProvider(viewType, this, {
        webviewOptions: { retainContextWhenHidden: true },
      }),
    )
  }

  isActivePreview(uri: v.Uri) {
    const tab = v.window.tabGroups.activeTabGroup.activeTab
    return (
      tab?.isPreview && tab.input instanceof v.TabInputCustom && tab.input.uri.toString() === uri.toString()
    )
  }

  async remember(uri: v.Uri, loc: Location, pinned: boolean) {
    const saved = this.ctx.workspaceState.get<Record<string, SavedTab>>(key, {})
    // Preserve restored editors and in-flight opens, without accumulating closed tabs.
    const live = new Set(this.opening.keys())
    for (const group of v.window.tabGroups.all)
      for (const { input } of group.tabs)
        if (input instanceof v.TabInputCustom && input.uri.scheme === scheme) live.add(idOf(input.uri))
    const entries = Object.entries(saved).filter(([id]) => live.has(id))
    await this.ctx.workspaceState.update(key, {
      ...Object.fromEntries(entries),
      [idOf(uri)]: { ...loc, pinned },
    })
  }

  async open(loc: Location, initial: T, selection?: { column: v.ViewColumn; current: () => boolean }) {
    // VS Code uses the URI basename before it resolves a background editor.
    // Keep the opaque identity out of the label. The mapping owns the current
    // repository, which can change in place when following an SCM selection.
    const name =
      basename(loc)
        .replace(/[\\/\x00-\x1f]/g, '')
        .trim() || 'Git'
    const uri = v.Uri.from({ scheme, authority: 'editor', path: '/Git/' + name, query: randomUUID() })
    this.opening.set(idOf(uri), initial)
    try {
      await this.remember(uri, loc, false)
      if (selection && !selection.current()) return
      await v.commands.executeCommand('vscode.openWith', uri, viewType, {
        preview: true,
        preserveFocus: !!selection,
        viewColumn: selection?.column ?? v.ViewColumn.Active,
      })
    } finally {
      this.opening.delete(idOf(uri))
    }
  }

  openCustomDocument(uri: v.Uri): Document {
    const saved = this.ctx.workspaceState.get<Record<string, SavedTab>>(key, {})[idOf(uri)]
    if (uri.scheme !== scheme) throw Error(tr('This Git tab is no longer available.'))
    const loc = saved && { host: saved.host, path: saved.path }
    return { uri, loc, pinned: saved?.pinned === true, dispose() {} }
  }

  resolveCustomEditor(doc: Document, panel: v.WebviewPanel) {
    panel.webview.options = { enableScripts: true }
    const initial = this.opening.get(idOf(doc.uri))
    if (initial === undefined) restorePanel(panel, () => this.resolve(panel, doc))
    else this.resolve(panel, doc, initial)
  }
}
