import * as v from 'vscode'
import { homedir } from 'node:os'
import { tr } from '../i18n'
import { Connections, safely } from '../core/connections'
import { Tree, TaskTree, type Item } from './tree'
import { closestRoot, locationId, type FileOrder, type ProjectOrder, type Profiles } from './profiles'
import { RemoteFiles } from './provider'
import { basename, parent, paths, Storage } from './storage'
import { Transfers } from './transfers'
import type { Location } from '../types'

type Focus = { loc: Location; file: boolean }
type Register = (name: string, handler: (...args: any[]) => unknown) => void
const config = () => v.workspace.getConfiguration('personalResources.files')
const id = 'personalResources.'
const orderLabels = {
  manual: 'Manual Order',
  name: 'Name',
  recent: 'Recently Visited',
  frequent: 'Most Visited',
}
const fieldLabels = { name: 'Name', mtime: 'Date Modified', type: 'Type', size: 'Size' }

export class FilesSidebar {
  private layouts: ReturnType<FilesSidebar['createViews']>[]
  private selected?: v.TreeView<Item>
  private revealing = 0
  private timer?: NodeJS.Timeout
  private serial = 0
  private get profiles() {
    return this.tree.profiles
  }
  private get current() {
    return this.layouts[this.tree.integrated ? 0 : 1]
  }
  get files() {
    return this.current.files
  }
  get workspace() {
    return this.current.workspace
  }
  get selection() {
    return this.selected?.visible ? this.selected.selection : []
  }
  private get follow() {
    return config().get<boolean>('autoReveal', true)
  }
  constructor(
    private ctx: v.ExtensionContext,
    private tree: Tree,
    private provider: RemoteFiles,
    private sessions: Connections,
    private storage: Storage,
    transfers: Transfers,
    private browser: () => Location | undefined,
    private followInBrowser: (folder: Location) => boolean,
    register: Register,
  ) {
    const tasks = new TaskTree(transfers)
    this.layouts = [this.createViews(true, tasks), this.createViews(false, tasks)]
    ctx.subscriptions.push(
      this,
      tree,
      v.window.onDidChangeActiveTextEditor(() => this.schedule()),
      v.window.tabGroups.onDidChangeTabs(({ opened, changed }) => {
        const active = v.window.tabGroups.activeTabGroup.activeTab
        if (active && (opened.includes(active) || changed.includes(active))) this.schedule()
      }),
      v.window.tabGroups.onDidChangeTabGroups(() => this.schedule()),
      v.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('personalResources.files')) {
          this.selected = undefined
          this.changed()
        } else if (e.affectsConfiguration('files.exclude')) {
          this.tree.refresh()
          this.schedule()
        }
      }),
    )
    transfers.on('change', () => {
      for (const layout of this.layouts)
        layout.tasks.badge = transfers.active
          ? { value: transfers.active, tooltip: tr('Transfers') }
          : undefined
    })
    register('profiles', () => this.chooseProfile())
    register('newProfile', () => this.editName(false))
    register('renameProfile', () => this.editName(true))
    register('deleteProfile', () => this.deleteProfile())
    // VS Code forwards the focused tree item and selection to view title actions too.
    register('pickProject', () => this.pickProject())
    register('addProject', (arg?: v.Uri | Item, multi?: (v.Uri | Item)[]) => this.addProject(arg, multi))
    register('removeProject', async (arg?: Item, multi?: Item[]) => {
      const items = multi?.length ? multi : arg ? [arg] : this.selection
      await this.profiles.forget(items.flatMap((i) => (i.kind === 'project' && i.loc ? [i.loc] : [])))
      this.changed()
    })
    register('sortFiles', () => this.sort())
    register('toggleFollow', () => {
      const target =
        config().inspect('autoReveal')?.workspaceValue === undefined
          ? v.ConfigurationTarget.Global
          : v.ConfigurationTarget.Workspace
      return config().update('autoReveal', !this.follow, target)
    })
    register('locateFile', (arg?: v.Uri) =>
      this.reveal(arg instanceof v.Uri ? this.resource(arg) : this.active(), true),
    )
    register('directoryAction', (item: Item) => this.tree.directoryAction(item))
    register('clearRecent', async () => {
      const ok = tr('Clear')
      if (
        (await v.window.showWarningMessage(
          tr('Clear recent folders, last locations and visit counts?'),
          { modal: true },
          ok,
        )) !== ok
      )
        return
      await this.profiles.clearRecent()
      this.changed()
    })
    register('connectFolder', async (item: Item) => {
      if (!item?.loc?.host) return
      if (await this.sessions.connect(item.loc.host)) {
        await this.reveal({ loc: item.loc, file: false }, true)
      }
    })
    this.titles()
    this.schedule()
  }
  dispose() {
    clearTimeout(this.timer)
    this.serial++
  }
  private createViews(integrated: boolean, tasks: TaskTree) {
    const create = (name: string, treeDataProvider: v.TreeDataProvider<Item>) =>
      v.window.createTreeView(id + name, {
        treeDataProvider,
        canSelectMany: true,
        dragAndDropController: this.tree,
        showCollapseAll: true,
      })
    const layout = {
      workspace: create(integrated ? 'explorerWorkspace' : 'workspace', this.tree.projects),
      files: create(integrated ? 'explorerFiles' : 'files', this.tree),
      tasks: v.window.createTreeView(id + (integrated ? 'explorerTasks' : 'tasks'), {
        treeDataProvider: tasks,
      }),
    }
    const sub = this.ctx.subscriptions
    sub.push(
      layout.tasks,
      layout.workspace.onDidExpandElement(({ element }) => this.tree.rememberExpansion(element, true)),
      layout.workspace.onDidCollapseElement(({ element }) => this.tree.rememberExpansion(element, false)),
    )
    for (const view of [layout.files, layout.workspace]) {
      const workspace = view === layout.workspace
      sub.push(
        view,
        view.onDidCollapseElement(({ element }) => this.tree.releaseDirectories(workspace, element)),
        view.onDidChangeSelection((e) => {
          if (e.selection.length) this.selected = view
          const [item] = e.selection
          if (
            !this.revealing &&
            e.selection.length === 1 &&
            item.loc &&
            this.tree.online(item.loc) &&
            ['root', 'project', 'folder', 'pin'].includes(item.kind) &&
            (!this.profiles.recent[0] || locationId(this.profiles.recent[0]) !== locationId(item.loc))
          ) {
            safely(this.tree.visited(item.loc))
          }
        }),
        view.onDidChangeVisibility((e) => {
          if (e.visible) this.schedule()
          else this.tree.releaseDirectories(workspace)
        }),
      )
    }
    return layout
  }
  private titles() {
    for (const { workspace } of this.layouts)
      workspace.description = this.profiles.opened ? this.profiles.title() : undefined
  }
  private changed() {
    this.titles()
    this.tree.refresh()
    this.schedule()
  }
  private resource(u: v.Uri): Focus | undefined {
    try {
      return { loc: this.provider.locate(u), file: true }
    } catch {
      return
    }
  }
  private active(): Focus | undefined {
    const folder = this.browser()
    if (folder) return { loc: folder, file: false }
    const input = v.window.tabGroups.activeTabGroup.activeTab?.input
    if (input instanceof v.TabInputTextDiff) return this.resource(input.modified)
    if (
      input instanceof v.TabInputText ||
      input instanceof v.TabInputNotebook ||
      input instanceof v.TabInputCustom
    )
      return this.resource(input.uri)
    const editor = v.window.activeTextEditor
    if (editor) return this.resource(editor.document.uri)
  }
  // A hidden view would be opened by reveal(). Never change sidebars on a passive event.
  schedule() {
    clearTimeout(this.timer)
    const n = ++this.serial
    if (!this.follow) return
    this.timer = setTimeout(() => {
      if (n === this.serial) safely(this.reveal(this.active(), false))
    }, 140)
  }
  private async show(view: v.TreeView<Item>, node: Item, expand: boolean) {
    this.revealing++
    try {
      await view.reveal(node, { select: true, focus: false, expand })
    } finally {
      this.revealing--
    }
  }
  private async reveal(focus: Focus | undefined, explicit: boolean) {
    const n = ++this.serial
    if (!focus || !this.tree.online(focus.loc)) return
    const { loc, file } = focus
    if (!explicit && this.followInBrowser(file ? parent(loc) : loc)) return
    const inProfile = !!closestRoot(this.tree.projectRoots(), loc)
    // Let native Explorer reveal files in the user's actual VS Code workspace.
    if (
      !explicit &&
      !inProfile &&
      this.tree.integrated &&
      !loc.host &&
      v.workspace.getWorkspaceFolder(v.Uri.file(loc.path))
    )
      return
    const view = inProfile ? this.workspace : this.files
    if (!explicit && !view.visible) return
    const node = await this.tree.target(loc, file, inProfile)
    if (!node || (!explicit && (n !== this.serial || !view.visible || !this.follow))) return
    try {
      await this.show(view, node, !file)
    } catch (e) {
      // A refresh, rename or tab switch may invalidate a passive reveal.
      if (explicit) throw e
    }
  }
  async visit(folder: Location) {
    await this.tree.visited(folder)
    this.schedule()
  }
  async add(folders: Location[], reveal = true) {
    if (!folders.length) return
    if (!this.profiles.opened && (this.profiles.all.length > 1 || this.profiles.active.roots.length)) {
      await this.chooseProfile()
      if (!this.profiles.opened) return
    }
    const existing = new Set(this.profiles.active.roots.map(locationId))
    const additions = folders.filter((folder) => !existing.has(locationId(folder)))
    if (additions.length) {
      await this.profiles.add(additions)
      this.titles()
      this.tree.refresh()
    }
    // Adding a root is explicit, so show the result even when Explorer initially collapsed the view.
    if (reveal) {
      const node = this.tree.projectItem(additions[0] ?? folders[0])
      if (node) await this.show(this.workspace, node, false)
    }
    const message = additions.length
      ? tr('Added to workspace · {0}', this.profiles.title())
      : tr('Already in workspace · {0}', this.profiles.title())
    v.window.setStatusBarMessage(message, 3000)
  }
  private async addProject(arg?: v.Uri | Item, multi?: (v.Uri | Item)[]) {
    const selected = multi?.length ? multi : arg ? [arg] : []
    // Preserve the existing command ID for the command palette and Welcome link.
    if (!selected.length) return this.pickProject()
    const folders: Location[] = []
    for (const item of selected) {
      if (item instanceof v.Uri) {
        const loc = this.resource(item)?.loc
        if (loc) folders.push((await this.storage.stat(loc, true)).directory ? loc : parent(loc))
      } else if (item.loc) folders.push(item.kind === 'file' ? parent(item.loc) : item.loc)
    }
    return this.add(folders)
  }
  private async pickProject() {
    const active = this.active()
    const here = active && (active.file ? parent(active.loc) : active.loc)
    const choices: (v.QuickPickItem & { loc?: Location; host?: string })[] = [
      { label: '$(folder-opened) ' + tr('Browse Local Folders…'), host: '' },
      ...this.sessions.online().map((s) => ({
        label: '$(remote) ' + s.host,
        description: tr('Enter remote folder path'),
        host: s.host,
      })),
    ]
    const known = new Set<string>()
    for (const loc of [
      ...(here ? [here] : []),
      ...(v.workspace.workspaceFolders || []).flatMap((w) => {
        const l = this.resource(w.uri)?.loc
        return l ? [l] : []
      }),
      ...this.tree.pins,
      ...this.profiles.recent,
    ]) {
      const key = locationId(loc)
      if (known.has(key)) continue
      known.add(key)
      choices.push({ label: basename(loc), description: (loc.host || tr('Local')) + ' · ' + loc.path, loc })
    }
    const choice = await v.window.showQuickPick(choices, {
      title: tr('Add Folder to {0}', this.profiles.title()),
      matchOnDescription: true,
    })
    if (!choice) return
    if (choice.loc) return this.add([choice.loc])
    if (!choice.host) {
      const dirs = await v.window.showOpenDialog({
        canSelectMany: true,
        canSelectFiles: false,
        canSelectFolders: true,
        defaultUri: v.Uri.file(homedir()),
      })
      return this.add(
        (dirs || []).filter((u) => u.scheme === 'file').map((u) => ({ host: '', path: u.fsPath })),
      )
    }
    const host = choice.host
    const path = await v.window.showInputBox({
      title: tr('Enter an absolute directory path on {0}', host),
      value: this.profiles.last(host)?.path || this.sessions.get(host).home,
    })
    if (!path) return
    const loc = { host, path }
    if (!paths(loc).isAbsolute(path) || !(await this.storage.stat(loc, true)).directory)
      throw Error(tr('Select a valid directory'))
    return this.add([loc])
  }
  private async chooseProfile() {
    const active = this.profiles.opened
    const choices = this.profiles.all.map((p) => ({
      label: (p.id === active?.id ? '$(check) ' : '$(folder-library) ') + this.profiles.title(p),
      description:
        tr('{0} folders', p.roots.length) + ' · ' +
        tr('{0} saved repositories', this.profiles.repositories(p.id).length),
      id: p.id,
    }))
    const last = this.profiles.active.id
    if (!active) choices.sort((a, b) => Number(b.id === last) - Number(a.id === last))
    choices.push({ label: '$(add) ' + tr('New Workspace Profile…'), description: '', id: '' })
    const choice = await v.window.showQuickPick(choices, { title: tr('Switch Resources Workspace') })
    if (!choice) return
    if (!choice.id) return this.editName(false)
    await this.profiles.select(choice.id)
    this.selected = undefined
    this.changed()
  }
  private async editName(rename: boolean) {
    const active = this.profiles.active
    const name = await v.window.showInputBox({
      title: rename ? tr('Rename Workspace Profile') : tr('New Workspace Profile…'),
      value: rename ? this.profiles.title(active) : '',
      validateInput: (s) =>
        !s.trim()
          ? tr('Enter a name')
          : this.profiles.all.some(
                (p) =>
                  (!rename || p.id !== active.id) &&
                  this.profiles.title(p).toLowerCase() === s.trim().toLowerCase(),
              )
            ? tr('This name is already in use')
            : undefined,
    })
    if (!name?.trim()) return
    if (rename) await this.profiles.update({ name: name.trim() })
    else await this.profiles.create(name.trim())
    this.selected = undefined
    this.changed()
  }
  private async deleteProfile() {
    if (this.profiles.all.length <= 1)
      return v.window.showInformationMessage(tr('Keep at least one workspace profile.'))
    const remove = tr('Delete Profile')
    if (
      (await v.window.showWarningMessage(
        tr('Delete workspace profile “{0}”?', this.profiles.title()),
        { modal: true, detail: tr('Folders and files on disk will be kept.') },
        remove,
      )) !== remove
    )
      return
    await this.profiles.remove()
    this.selected = undefined
    this.changed()
  }
  private async sort() {
    const p = this.profiles.active
    type Change = Parameters<Profiles['update']>[0]
    const items: (v.QuickPickItem & { change?: Change })[] = []
    const line = (label: string) => items.push({ label: tr(label), kind: v.QuickPickItemKind.Separator })
    const choice = (label: string, active: boolean, change: Change) =>
      items.push({ label: (active ? '$(check) ' : '$(blank) ') + tr(label), change })
    line('Workspace Layout')
    choice('Group by Server', p.grouped, { grouped: !p.grouped })
    if (!p.grouped) choice('Show Server as Prefix', p.prefix, { prefix: !p.prefix })
    line('Project Order')
    for (const [order, label] of Object.entries(orderLabels))
      choice(label, p.order === order, { order: order as ProjectOrder })
    line('Folder Contents')
    for (const [field, label] of Object.entries(fieldLabels))
      choice(label, p.field === field, { field: field as FileOrder })
    choice('Descending', p.descending, { descending: !p.descending })
    const picked = await v.window.showQuickPick(items, {
      title: tr('Group and Sort · {0}', this.profiles.title()),
    })
    if (!picked?.change) return
    await this.profiles.update(picked.change)
    this.changed()
  }
}
