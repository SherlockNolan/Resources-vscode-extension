import * as v from 'vscode'
import { tr } from '../i18n'
import { Connections, safely } from '../core/connections'
import { Tree, TaskTree, type Item } from './tree'
import {
  closestRoot,
  type Profile,
  locationId,
  type FileOrder,
  type ProjectOrder,
  type Profiles,
} from './profiles'
import { ExplorerView } from './explorerView'
import type { FileActions } from './actions'
import type { Git } from '../git'
import { RemoteFiles } from './provider'
import { basename, parent, Storage } from './storage'
import { pickWorkspaceFolders } from './folderPicker'
import { Transfers } from './transfers'
import type { Location } from '../types'

type Focus = { loc: Location; file: boolean }
type Register = (name: string, handler: (...args: any[]) => unknown) => void
const config = () => v.workspace.getConfiguration('resources.files')
const id = 'resources.'
const orderLabels = {
  manual: 'Manual Order',
  name: 'Name',
  recent: 'Recently Visited',
  frequent: 'Most Visited',
}
const fieldLabels = { name: 'Name', mtime: 'Date Modified', type: 'Type', size: 'Size' }

export class FilesSidebar {
  private layouts: ReturnType<FilesSidebar['createViews']>[]
  private selected?: ExplorerView
  context(arg: { webview: string; resourcesRow: number }) {
    return [this.files, this.workspace].find((v) => v.id === arg.webview)?.context(arg.resourcesRow)
  }
  edit(action: 'newFile' | 'newFolder' | 'rename', item?: Item) {
    const view = item
      ? item.profile
        ? this.workspace
        : this.files
      : this.selected?.visible
        ? this.selected
        : this.workspace
    view.begin(action, item)
  }
  private revealing = 0
  private timer?: NodeJS.Timeout
  private serial = 0
  private pickingProject = false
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
    private actions: FileActions,
    private git: Git,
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
        if (e.affectsConfiguration('resources.files')) {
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
    register('workspaceNewFile', () => this.workspace.begin('newFile'))
    register('workspaceNewFolder', () => this.workspace.begin('newFolder'))
    register('collapseWorkspace', () => this.workspace.collapseAll())
    register('collapseLocations', () => this.files.collapseAll())
    register('folderGit', (item: Item) => item?.loc && v.commands.executeCommand('resources.git.full', item))
    register('profiles', () => this.chooseProfile())
    register('newProfile', () => this.editName(false))
    register('renameProfile', () => this.editName(true))
    register('deleteProfile', () => this.deleteProfile())
    // VS Code forwards the focused tree item and selection to view title actions too.
    register('pickProject', () => this.pickProject())
    register('addProject', (arg?: v.Uri | Item, multi?: (v.Uri | Item)[]) => this.addProject(arg, multi))
    register('renameDisplayName', (item: Item) => this.workspace.begin('rename', item, true))
    register('resetDisplayName', async (item: Item) => {
      if (!item || !this.tree.savedProject(item)) return
      await this.profiles.setAlias(item.profile!, item.loc!)
      this.tree.refresh()
    })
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
    const create = (name: string, workspace: boolean) =>
      new ExplorerView(id + name, workspace, this.ctx, this.tree, this.actions, this.git)
    const layout = {
      workspace: create(integrated ? 'explorerWorkspace' : 'workspace', true),
      files: create(integrated ? 'explorerFiles' : 'files', false),
      tasks: v.window.createTreeView(id + (integrated ? 'explorerTasks' : 'tasks'), {
        treeDataProvider: tasks,
      }),
    }
    const sub = this.ctx.subscriptions
    sub.push(layout.tasks)
    for (const view of [layout.files, layout.workspace]) {
      sub.push(
        view,
        view.onDidChangeSelection((e) => {
          if (e.selection.length) this.selected = view
          const [item] = e.selection
          if (!this.revealing && e.selection.length === 1 && item.kind === 'file' && item.loc)
            safely(this.tree.visited(parent(item.loc)))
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
        }),
      )
    }
    return layout
  }
  private titles() {
    for (const { workspace } of this.layouts)
      workspace.description = this.profiles.opened ? this.profiles.title() : undefined
  }
  profileChanged() {
    this.selected = undefined
    this.changed()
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
    if (!this.follow || this.files.isEditing || this.workspace.isEditing) return
    this.timer = setTimeout(() => {
      if (n === this.serial) safely(this.reveal(this.active(), false))
    }, 140)
  }
  private async show(view: ExplorerView, node: Item, expand: boolean) {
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
    const profile = this.profiles.active
    const missing = (items: Location[]) => {
      const saved = new Set(this.profiles.active.roots.map(locationId))
      return items.filter((folder) => !saved.has(locationId(folder)))
    }
    const additions = missing(folders)
    if (additions.length) {
      await this.profiles.add(additions)
      if (this.profiles.opened?.id !== profile.id) return
      // A delayed storage notification can replace the just-written profile snapshot.
      // Merge only absent roots, once, into the original profile.
      const pending = missing(additions)
      if (pending.length) await this.profiles.add(pending, profile.id)
      if (this.profiles.opened?.id !== profile.id) return
      this.titles()
      this.tree.refresh()
    }
    // VS Code can still have the previous profile's tree handles while refreshing.
    if (reveal) {
      const folder = additions[0] ?? folders[0]
      const node = this.tree.projectItem(folder)
      if (!node) return
      try {
        await this.show(this.workspace, node, false)
      } catch (error) {
        if (this.profiles.opened?.id !== profile.id) return
        this.tree.refresh()
        // Consecutive additions can share VS Code's 200 ms tree refresh debounce.
        // Only defer the retry, after a failed reveal of the new root.
        await new Promise((resolve) => setTimeout(resolve, 250))
        if (this.profiles.opened?.id !== profile.id) return
        const current = this.tree.projectItem(folder)
        if (!current) throw error
        await this.show(this.workspace, current, false)
      }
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
    await this.add(await this.pickFolders(tr('Add Folder to {0}', this.profiles.title())))
  }
  async pickFolders(title: string, extra: Location[] = []): Promise<Location[]> {
    if (this.pickingProject) return []
    const active = this.active()
    const here = active && (active.file ? parent(active.loc) : active.loc)
    const shortcuts = [
      ...(here ? [here] : []),
      ...(v.workspace.workspaceFolders || []).flatMap((w) => {
        const l = this.resource(w.uri)?.loc
        return l ? [l] : []
      }),
      ...extra,
      ...this.tree.pins,
      ...this.profiles.recent,
      ...this.tree.projectRoots(),
    ]
    this.pickingProject = true
    try {
      return await pickWorkspaceFolders(
        this.sessions,
        this.storage,
        title,
        shortcuts,
        config().get<boolean>('useSystemFolderPicker', false),
        here,
        this.tree,
      )
    } finally {
      this.pickingProject = false
    }
  }
  private async chooseProfile() {
    const active = this.profiles.opened
    const choices = this.profiles.all.map((p) => ({
      label: (p.id === active?.id ? '$(check) ' : '$(folder-library) ') + this.profiles.title(p),
      description:
        tr('{0} environments', this.tree.resources.members(p).size) +
        ' · ' +
        tr('{0} folders', p.roots.length) +
        ' · ' +
        tr('{0} saved repositories', this.profiles.repositories(p.id).length),
      id: p.id,
    }))
    const last = this.profiles.active.id
    if (!active) choices.sort((a, b) => Number(b.id === last) - Number(a.id === last))
    choices.push(
      { label: '$(add) ' + tr('New Workspace Profile…'), description: '', id: '' },
      { label: '$(settings-gear) ' + tr('Manage Workspace Profiles…'), description: '', id: 'manage' },
    )
    const choice = await v.window.showQuickPick(choices, { title: tr('Switch Workspace Profile…') })
    if (!choice) return
    if (choice.id === 'manage') return v.commands.executeCommand(id + 'manageProfiles')
    if (!choice.id) return this.editName(false)
    await this.profiles.select(choice.id)
    this.selected = undefined
    this.changed()
  }
  private async editName(rename: boolean) {
    const active = this.profiles.active
    const name = await this.profileName(rename ? 'rename' : 'new', active)
    if (!name) return
    if (rename) await this.profiles.update({ name }, active.id)
    else await this.profiles.create(name)
    this.profileChanged()
  }
  async profileName(mode: 'rename' | 'new' | 'copy', active: Profile) {
    const rename = mode === 'rename'
    const name = await v.window.showInputBox({
      title: rename
        ? tr('Rename Workspace Profile')
        : mode === 'copy'
          ? tr('Duplicate Profile')
          : tr('New Workspace Profile…'),
      value: rename
        ? this.profiles.title(active)
        : mode === 'copy'
          ? tr('{0} Copy', this.profiles.title(active))
          : '',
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
    return name?.trim()
  }
  async deleteProfile(profile = this.profiles.active) {
    if (this.profiles.all.length <= 1)
      return v.window.showInformationMessage(tr('Keep at least one workspace profile.'))
    const remove = tr('Delete Profile')
    if (
      (await v.window.showWarningMessage(
        tr('Delete workspace profile “{0}”?', this.profiles.title(profile)),
        { modal: true, detail: tr('Folders and files on disk will be kept.') },
        remove,
      )) !== remove
    )
      return
    await this.profiles.remove(profile.id)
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
