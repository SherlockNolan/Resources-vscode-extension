import * as v from 'vscode'
import { report, safely } from '../core/connections'
import { message } from '../core/ssh'
import { render } from '../webview'
import type { Git } from '../git'
import type { FileActions } from './actions'
import type { Item, Tree } from './tree'
import { basename, contains, parent } from './storage'
import { locationId } from './profiles'
import { displayName, windowsNames, type NameAction } from './inlineName'
import { currentIconTheme, loadIconTheme } from './iconTheme'
import { uri } from './provider'

interface Branch {
  id: number
  item?: Item
  expanded: boolean
  children: Map<string, Branch>
  pending?: Promise<void>
  version: number
}
interface Edit {
  token: number
  action: NameAction
  target: Branch
  alias?: boolean
  busy?: boolean
}
const fileKinds = ['file', 'folder']
const folders = ['project', 'folder', 'root', 'pin', 'visit']
const contextId = (row: v.TreeItem, item: Item) => row.id ?? item.kind + '/' + item.parent?.kind

// Keep the same providers in both placements. Only the host resolves a row id to
// a location or command. No file operation uses a path supplied by the webview.
export class ExplorerView implements v.WebviewViewProvider, v.Disposable {
  private view?: v.WebviewView
  private ready = false
  private iconTheme?: ReturnType<typeof currentIconTheme>
  private readIcons = 0
  private lastDecorations?: string
  private revealRequest = 0
  private locations = new Map<string, boolean>()
  private caption?: string
  private root: Branch = { id: 0, expanded: true, children: new Map(), version: 0 }
  private rows = new Map<number, Branch>()
  private sequence = 0
  private selected: number[] = []
  private pendingReveal?: number
  private update?: NodeJS.Immediate
  private activeEdit?: Edit
  private get editing() {
    return this.activeEdit
  }
  private set editing(edit: Edit | undefined) {
    if (!!edit !== !!this.activeEdit)
      void v.commands.executeCommand('setContext', 'resources.inlineEditing', !!edit)
    this.activeEdit = edit
  }
  private subscriptions: v.Disposable[] = []
  private selections = new v.EventEmitter<{ selection: Item[] }>()
  private visibility = new v.EventEmitter<{ visible: boolean }>()
  readonly onDidChangeSelection = this.selections.event
  readonly onDidChangeVisibility = this.visibility.event
  private get provider() {
    return this.workspace ? this.tree.projects : this.tree
  }
  constructor(
    readonly id: string,
    private workspace: boolean,
    private ctx: v.ExtensionContext,
    private tree: Tree,
    private actions: FileActions,
    private git: Git,
  ) {
    this.subscriptions.push(
      this.selections,
      this.visibility,
      v.window.registerWebviewViewProvider(id, this, { webviewOptions: { retainContextWhenHidden: true } }),
      this.provider.onDidChangeTreeData!((item) => {
        if (!this.visible) return
        const branch = item && !Array.isArray(item) ? this.find(item) : this.root
        if (branch?.expanded) safely(this.load(branch, !item))
      }),
      v.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('workbench') || e.affectsConfiguration('explorer')) this.configure()
        else if (e.affectsConfiguration('git.decorations.enabled')) this.decorate()
      }),
      v.window.onDidChangeActiveColorTheme(() => this.configure()),
      git.tree.onDidChangeTreeData(() => this.decorate()),
    )
  }
  get visible() {
    return !!this.view?.visible
  }
  get selection() {
    return this.selected.flatMap((id) => this.rows.get(id)?.item ?? [])
  }
  get isEditing() {
    return !!this.editing
  }
  set description(value: string | undefined) {
    this.caption = value
    if (this.view) this.view.description = value
  }
  resolveWebviewView(view: v.WebviewView) {
    this.view = view
    this.ready = false
    view.description = this.caption
    const subscriptions = [
      view.webview.onDidReceiveMessage((m) => safely(this.receive(m))),
      view.onDidChangeVisibility(() => this.show()),
      view.onDidDispose(() => {
        for (const d of subscriptions) d.dispose()
        if (this.view !== view) return
        this.view = undefined
        this.ready = false
        this.show()
      }),
    ]
    this.iconTheme = currentIconTheme()
    render(view.webview, this.ctx.extensionUri, 'explorerTree', this.iconTheme?.base)
    this.show()
  }
  private show() {
    if (this.visible) {
      this.configure()
      safely(this.load(this.root, true))
    } else {
      this.editing = undefined
      this.tree.releaseDirectories(this.workspace)
      this.revealRequest++
      this.reset(this.root)
    }
    this.visibility.fire({ visible: this.visible })
  }
  private send(data: object) {
    if (this.ready && this.visible) void this.view?.webview.postMessage(data)
  }
  private decorate() {
    if (!this.ready || !this.visible) return
    const config = v.workspace.getConfiguration('explorer.decorations')
    const badges = config.get('badges', true),
      colors = config.get('colors', true)
    const decorations = [...this.git.fileDecorations()].map(([key, value]) => [
      key,
      { badge: badges ? value.badge : undefined, tint: colors ? value.color?.id : undefined },
    ])
    const next = JSON.stringify(decorations)
    if (this.lastDecorations === next) return
    this.lastDecorations = next
    this.send({ type: 'decorations', decorations })
  }
  private configure() {
    if (!this.ready || !this.visible) return
    const config = v.workspace.getConfiguration()
    this.send({
      type: 'options',
      workspace: this.workspace,
      indent: config.get('workbench.tree.indent', 8),
      guides: config.get('workbench.tree.renderIndentGuides', 'onHover'),
      double: config.get('workbench.list.openMode') === 'doubleClick',
      twistie: config.get('workbench.tree.expandMode') === 'doubleClick',
      multiAlt: config.get('workbench.list.multiSelectModifier') === 'alt',
      modern: config.get('workbench.experimental.modernUI', false),
    })
    const web = this.view!.webview
    const active = currentIconTheme()
    if (active?.base.toString() !== this.iconTheme?.base.toString()) {
      const folder = v.Uri.joinPath(this.ctx.extensionUri, 'dist')
      web.options = { ...web.options, localResourceRoots: active ? [folder, active.base] : [folder] }
    }
    this.iconTheme = active
    const n = ++this.readIcons
    safely(
      loadIconTheme(web, active).then((theme) => {
        if (this.view?.webview === web && n === this.readIcons) this.send({ type: 'icons', theme })
      }),
    )
    this.decorate()
    this.schedule()
  }
  private find(item: Item): Branch | undefined {
    const parent = item.parent ? this.find(item.parent) : this.root
    return parent?.children.get(contextId(this.tree.getTreeItem(item), item))
  }
  private reset(branch: Branch) {
    branch.version++
    branch.pending = undefined
    for (const child of branch.children.values()) {
      this.reset(child)
      this.rows.delete(child.id)
    }
    branch.children.clear()
  }
  private load(parent: Branch, recursive = false): Promise<void> {
    const version = ++parent.version
    const job = Promise.resolve(this.provider.getChildren(parent.item))
      .then((items) => {
        if (!this.visible || version !== parent.version) return
        const next = new Map<string, Branch>()
        for (const item of items ?? []) {
          const row = this.tree.getTreeItem(item)
          const key = contextId(row, item)
          const old = parent.children.get(key)
          const node: Branch = old ?? {
            id: ++this.sequence,
            expanded: this.locations.get(key) ?? row.collapsibleState === v.TreeItemCollapsibleState.Expanded,
            children: new Map(),
            version: 0,
          }
          node.item = item
          if (!row.collapsibleState && node.expanded) {
            node.expanded = false
            this.reset(node)
          }
          this.rows.set(node.id, node)
          next.set(key, node)
          if (node.expanded && (!old || recursive)) safely(this.load(node, true))
        }
        for (const [key, removed] of parent.children) {
          if (next.has(key)) continue
          if (removed.expanded && removed.item) this.tree.releaseDirectories(this.workspace, removed.item)
          this.reset(removed)
          this.rows.delete(removed.id)
        }
        parent.children = next
      })
      .finally(() => {
        if (version !== parent.version) return
        parent.pending = undefined
        this.schedule()
      })
    parent.pending = job
    return job
  }
  private expand(node: Branch, expanded: boolean) {
    if (!node.item || node.expanded === expanded) return node.pending
    node.expanded = expanded
    if (this.workspace) void this.tree.rememberExpansion(node.item, expanded)?.catch(report)
    else {
      const key = contextId(this.tree.getTreeItem(node.item), node.item)
      if (expanded || ['local', 'ssh'].includes(node.item.kind)) this.locations.set(key, expanded)
      else this.locations.delete(key)
    }
    if (expanded) {
      this.schedule()
      return this.load(node)
    }
    this.tree.releaseDirectories(this.workspace, node.item)
    this.reset(node)
    this.schedule()
  }
  collapseAll() {
    for (const child of this.root.children.values()) this.expand(child, false)
  }
  private schedule() {
    if (!this.ready || !this.visible || this.update) return
    this.update = setImmediate(() => {
      this.update = undefined
      if (!this.visible) return
      const serialize = (branch: Branch): object[] =>
        Array.from(branch.children.values(), (node) => {
          const item = node.item!
          const row = this.tree.getTreeItem(item)
          const icon = row.iconPath instanceof v.ThemeIcon ? row.iconPath : undefined
          return {
            id: node.id,
            kind: item.kind,
            context: row.contextValue,
            resourcesCanRename: item.kind === 'project' ? this.canRenameProject(item) : undefined,
            resourcesHasAlias:
              item.kind === 'project' && !!this.tree.savedProject(item)?.aliases?.[locationId(item.loc!)],
            label: row.label,
            description: row.description,
            tip: row.tooltip,
            icon: icon?.id,
            color: icon?.color?.id,
            uri: row.resourceUri?.toString() ?? (item.loc && uri(item.loc).toString()),
            expanded: row.collapsibleState ? node.expanded : undefined,
            busy: !!node.pending,
            children: node.expanded ? serialize(node) : undefined,
          }
        })
      this.selected = this.selected.filter((id) => this.rows.has(id))
      if (this.editing && !this.rows.has(this.editing.target.id) && !this.editing.busy)
        this.editing = undefined
      this.send({
        type: 'rows',
        rows: serialize(this.root),
        selected: this.selected,
        reveal: this.pendingReveal,
        edit: this.editDescriptor(),
      })
      this.pendingReveal = undefined
    })
  }
  async reveal(item: Item, options: { expand: boolean; select: boolean; focus: boolean }) {
    if (this.editing) return
    const request = ++this.revealRequest
    if (!this.visible) await v.commands.executeCommand(this.id + '.focus', { preserveFocus: true })
    if (!this.visible) return
    const chain: Item[] = []
    for (let at: Item | undefined = item; at; at = at.parent) chain.unshift(at)
    let node = this.root
    for (const part of chain) {
      const key = contextId(this.tree.getTreeItem(part), part)
      if (!node.expanded) await this.expand(node, true)
      while (node.pending) await node.pending
      if (!node.children.has(key)) {
        if (node.item?.loc) await this.tree.waitForDirectory(node.item)
        if (!node.children.has(key)) await this.load(node)
        while (node.pending) await node.pending
      }
      const next = node.children.get(key)
      if (!next || this.editing || !this.visible || this.revealRequest !== request) return
      node = next
    }
    if (options.expand && this.tree.getTreeItem(node.item!).collapsibleState) await this.expand(node, true)
    if (!this.rows.has(node.id) || this.editing || this.revealRequest !== request) return
    this.selected = [node.id]
    // A file already visible in a large folder only needs a selection update.
    if (this.ready && !this.update) {
      this.send({ type: 'reveal', id: node.id })
      return
    }
    this.pendingReveal = node.id
    this.schedule()
  }
  context(id: number): [Item, Item[]] | undefined {
    const item = this.rows.get(id)?.item
    if (item && this.visible) return [item, this.selected.includes(id) ? this.selection : [item]]
  }
  private canRenameProject(item: Item) {
    const loc = item.loc
    return (
      !!loc &&
      !!this.tree.savedProject(item) &&
      this.tree.online(loc) &&
      !contains(loc, parent(loc)) &&
      !(loc.host && /^\/[a-z]:\/?$/i.test(loc.path))
    )
  }
  private editDescriptor() {
    if (!this.editing) return
    const { action, target, token } = this.editing
    const item = target.item!,
      loc = item.loc!
    return {
      action,
      token,
      id: target.id,
      alias: this.editing.alias,
      name: action === 'rename' ? (this.editing.alias ? item.label : basename(loc)) : '',
      directory: action === 'newFolder' || (action === 'rename' && item.kind !== 'file'),
      windows: windowsNames(loc),
    }
  }
  begin(action: NameAction, selected?: Item, alias = false) {
    if (!this.visible || this.editing?.busy) return
    this.revealRequest++
    const item =
      selected ??
      this.selection[0] ??
      (this.workspace ? this.root.children.values().next().value?.item : undefined)
    const target = action !== 'rename' && item?.kind === 'file' ? item.parent : item
    if (
      !target?.loc ||
      (alias
        ? !this.tree.savedProject(target)
        : action === 'rename' && target.kind === 'project'
          ? !this.canRenameProject(target)
          : !(action === 'rename' ? fileKinds : folders).includes(target.kind) ||
            !this.tree.online(target.loc))
    )
      return
    const node = this.find(target)
    if (!node) return
    if (action !== 'rename') void this.expand(node, true)?.catch(report)
    this.editing = { token: ++this.sequence, action, alias, target: node }
    this.view?.show(false)
    this.schedule()
  }
  private async finish(token: number, name?: string) {
    const edit = this.editing
    if (!edit || edit.token !== token || edit.busy) return
    const item = edit.target.item!
    if (name === undefined) {
      this.editing = undefined
      this.schedule()
      return
    }
    if (
      !this.rows.has(edit.target.id) ||
      !item.loc ||
      (!edit.alias && !this.tree.online(item.loc)) ||
      (item.kind === 'project' && edit.action === 'rename' && !this.tree.savedProject(item))
    ) {
      this.editing = undefined
      this.schedule()
      return
    }
    edit.busy = true
    try {
      if (edit.alias) {
        await this.tree.profiles.setAlias(item.profile!, item.loc, displayName(name))
        this.editing = undefined
        this.tree.refresh()
        this.schedule()
        return
      }
      const dest = await this.actions.applyName(edit.action, item.loc, name)
      if (this.editing !== edit) return
      this.editing = undefined
      this.schedule()
      const request = this.revealRequest
      if (item.kind === 'project' && edit.action === 'rename') {
        const project = this.tree.projectItem(dest)
        if (project && this.visible)
          await this.reveal(project, { expand: edit.target.expanded, select: true, focus: false })
        return
      }
      const file =
        edit.action === 'rename'
          ? item.kind === 'file'
          : edit.action === 'newFile' &&
            !name.endsWith('/') &&
            !(windowsNames(item.loc) && name.endsWith('\\'))
      const folder = edit.action === 'rename' ? item.parent! : item
      const target = await this.tree.targetUnder(folder, dest, file)
      if (target && this.visible && request === this.revealRequest)
        await this.reveal(target, { expand: false, select: true, focus: false })
    } catch (error) {
      if (this.editing !== edit) throw error
      edit.busy = false
      this.send({ type: 'invalid', token, message: message(error) })
    }
  }
  private async receive(m: any) {
    if (m.type === 'ready') {
      this.lastDecorations = undefined
      this.ready = true
      this.configure()
      return
    }
    if (!this.visible) return
    if (m.type === 'finish') return this.finish(m.token, m.name)
    if (m.type === 'select' && Array.isArray(m.ids)) {
      this.revealRequest++
      this.selected = m.ids.filter((id: number) => this.rows.has(id))
      this.selections.fire({ selection: this.selection })
      return
    }
    if (m.type === 'add') return v.commands.executeCommand('resources.pickProject')
    if (m.type === 'profiles') return v.commands.executeCommand('resources.profiles')
    if (m.type === 'drop') {
      const data = new v.DataTransfer()
      const source = typeof m.source === 'string' && ExplorerView.drag
      if (source && source.token === m.source) {
        this.tree.handleDrag(source.items, data)
        ExplorerView.drag = undefined
      } else if (typeof m.uris === 'string') data.set('text/uri-list', new v.DataTransferItem(m.uris))
      return this.tree.handleDrop(this.rows.get(m.id)?.item, data)
    }
    const node = this.rows.get(m.id)
    if (!node?.item) return
    const item = node.item
    if (m.type === 'expand' && this.tree.getTreeItem(item).collapsibleState)
      return this.expand(node, !!m.expanded)
    if (m.type === 'drag') {
      ExplorerView.drag = { token: m.source, items: this.context(m.id)![1] }
    }
    if (
      m.type === 'command' &&
      (item.loc || ['connect', 'explore', 'refresh'].includes(m.command)) &&
      [
        'connect',
        'disconnect',
        'explore',
        'unpin',
        'copy',
        'paste',
        'cut',
        'delete',
        'copyPath',
        'copyRelativePath',
        'findInFolder',
        'refresh',
        'rename',
        'newFile',
        'newFolder',
      ].includes(m.command)
    ) {
      return v.commands.executeCommand('resources.' + m.command, ...this.context(node.id)!)
    }
    if (m.type === 'open') {
      const cmd = this.tree.getTreeItem(item).command
      if (!cmd) return
      const args = cmd.arguments ?? []
      if (cmd.command === 'vscode.open') {
        const preview =
          !!m.preview && v.workspace.getConfiguration('workbench.editor').get('enablePreview', true)
        return v.commands.executeCommand(cmd.command, ...args, {
          preview,
          preserveFocus: !!m.preview,
          viewColumn: m.side ? v.ViewColumn.Beside : v.ViewColumn.Active,
        })
      }
      return v.commands.executeCommand(cmd.command, ...args)
    }
  }
  private static drag?: { token: string; items: Item[] }
  dispose() {
    clearImmediate(this.update)
    for (const d of this.subscriptions) d.dispose()
  }
}
