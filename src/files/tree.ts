import { tr } from '../i18n'
import * as v from 'vscode'
import { ResourceCatalog } from '../core/resources'
import { Connections } from '../core/connections'
import { basename, child, paths, Storage } from './storage'
import { closestRoot, locationId, orderEntries, Profiles } from './profiles'
import { scheme, uri } from './provider'
import { Transfers } from './transfers'
import { keyOf, type Location, type Entry, type TransferInfo } from '../types'
import { DirectoryListings, type DirectoryLease } from './directories'
import { explorerExclusions } from './exclusions'
export type NodeKind =
  | 'local'
  | 'ssh'
  | 'wsl'
  | 'docker'
  | 'discover'
  | 'stars'
  | 'connected'
  | 'host'
  | 'connectHost'
  | 'folder'
  | 'file'
  | 'pin'
  | 'root'
  | 'recent'
  | 'visit'
  | 'project'
  | 'serverGroup'
  | 'loadDirectory'
  | 'cancelDirectory'
export interface Item {
  label: string
  kind: NodeKind
  loc?: Location
  parent?: Item
  host?: string
  entry?: Entry
  profile?: string
  branch?: string
}
const command = (name: string) => 'resources.' + name
function treeRoot(item: Item) {
  while ((item.kind === 'folder' || item.kind === 'file') && item.parent?.loc) item = item.parent
  return item
}
export const fileMime = 'application/vnd.code.tree.resources.files'
export class Tree implements v.TreeDataProvider<Item>, v.TreeDragAndDropController<Item> {
  private changed = new v.EventEmitter<Item | undefined>()
  private projectsChanged = new v.EventEmitter<Item | undefined>()
  private directoryReads = new Map<string, { item: Item; lease: DirectoryLease; ready: boolean }>()
  readonly profiles: Profiles
  readonly resources: ResourceCatalog
  readonly projects: v.TreeDataProvider<Item> = {
    getTreeItem: (item) => this.getTreeItem(item),
    getParent: (item) => item.parent,
    getChildren: (item) =>
      !item || item.kind === 'serverGroup' ? this.projectItems(item) : this.getChildren(item),
    onDidChangeTreeData: this.projectsChanged.event,
  }
  readonly onDidChangeTreeData = this.changed.event
  readonly dragMimeTypes = [fileMime, 'text/uri-list', 'application/vnd.resources.project']
  readonly dropMimeTypes = this.dragMimeTypes
  readonly groups: Record<'favorites' | 'recent' | 'local' | 'ssh' | 'docker' | 'wsl', Item> = {
    favorites: { label: tr('Favorites'), kind: 'stars' },
    recent: { label: tr('Recent'), kind: 'recent' },
    local: { label: tr('Local'), kind: 'local' },
    wsl: { label: 'WSL', kind: 'wsl' },
    docker: { label: 'Docker / Dev Containers', kind: 'docker' },
    ssh: { label: tr('SSH Servers'), kind: 'ssh' },
  }
  private localRoots?: Promise<Entry[]>
  constructor(
    private sessions: Connections,
    private files: Storage,
    private ctx: v.ExtensionContext,
    private transfers: Transfers,
    readonly directories: DirectoryListings,
  ) {
    this.profiles = new Profiles(ctx.globalState, ctx.workspaceState)
    this.resources = new ResourceCatalog(this.profiles, sessions, ctx.globalState)
  }
  dispose() {
    this.resources.dispose()
    this.releaseDirectories()
    this.changed.dispose()
    this.projectsChanged.dispose()
  }
  get integrated() {
    return v.workspace.getConfiguration('resources.files').get('integrateInExplorer', true)
  }
  online(loc: Location) {
    return !loc.host || !!this.sessions.all.get(loc.host)?.online
  }
  projectRoots() {
    const saved = this.profiles.opened ? this.profiles.ordered() : []
    const roots = this.sessions.workspace?.roots ?? []
    return [...roots.filter((r) => !saved.some((x) => locationId(x) === locationId(r))), ...saved]
  }
  private projectItems(parent?: Item): Item[] {
    const profile = this.profiles.active
    const folders = this.projectRoots()
    if (profile.grouped && !parent) {
      return [...new Set(folders.map((f) => f.host))].map((host) => ({
        kind: 'serverGroup',
        host,
        label: host || tr('Local'),
        profile: profile.id,
        branch: 'group/' + host,
      }))
    }
    return folders
      .filter((f) => !parent || parent.host === f.host)
      .map((loc) => ({
        label: profile.aliases?.[locationId(loc)] ?? basename(loc),
        loc,
        parent,
        kind: 'project',
        profile: profile.id,
        branch: 'project/' + locationId(loc),
      }))
  }
  private branch(item: Item) {
    return item.branch || item.kind + '/' + (item.loc ? locationId(item.loc) : item.label)
  }
  private identity(item: Item) {
    return JSON.stringify([this.branch(item), item.loc ? locationId(item.loc) : ''])
  }
  private directoryId(item: Item) {
    return JSON.stringify([item.profile || '', this.identity(item)])
  }
  releaseDirectories(workspace?: boolean, subtree?: Item) {
    const id = subtree && this.directoryId(subtree)
    for (const [key, watch] of this.directoryReads) {
      if (workspace !== undefined && Boolean(watch.item.profile) !== workspace) continue
      if (id) {
        let item: Item | undefined = watch.item
        while (item && this.directoryId(item) !== id) item = item.parent
        if (!item) continue
      }
      this.directoryReads.delete(key)
      watch.lease.dispose()
    }
  }
  // A refresh can deliver a loading row before the first refreshed page lands.
  async waitForDirectory(item: Item) {
    await this.directoryReads.get(this.directoryId(item))?.lease.listing.ensure()
  }
  directoryAction(item: Item) {
    if (!item.parent) return
    const listing = this.directoryReads.get(this.directoryId(item.parent))?.lease.listing
    if (item.kind === 'cancelDirectory') listing?.cancel()
    if (item.kind === 'loadDirectory') return listing?.next()
  }
  rememberExpansion(item: Item, expanded: boolean) {
    if (item.profile && (!item.loc || this.online(item.loc)))
      return this.profiles.expand(item.profile, this.identity(item), expanded)
  }
  private descendant(parent: Item, loc: Location, file: boolean, entry?: Entry): Item {
    return {
      label: basename(loc),
      loc,
      entry,
      parent,
      kind: file ? 'file' : 'folder',
      profile: parent.profile,
      branch: this.branch(parent),
    }
  }
  private exclusions(item: Item) {
    if (this.hidden || !item.loc) return
    return explorerExclusions(item.loc, treeRoot(item).loc ?? item.loc)
  }
  pathText(items: readonly Item[], relative: boolean) {
    const separator = v.workspace
      .getConfiguration('explorer')
      .get(relative ? 'copyRelativePathSeparator' : 'copyPathSeparator')
    const roots = relative ? this.projectRoots() : []
    const lines: string[] = []
    for (const item of items) {
      const loc = item.loc
      if (!loc) continue
      const p = paths(loc)
      let text = loc.path
      if (relative) {
        // The same file can appear under more than one workspace root.
        const top = treeRoot(item)
        let base = top.kind === 'project' ? top.loc : closestRoot(roots, loc)
        if (!base) {
          const folder = v.workspace.getWorkspaceFolder(uri(loc))
          base = folder ? { host: loc.host, path: loc.host ? folder.uri.path : folder.uri.fsPath } : top.loc
        }
        if (base) text = p.relative(base.path, loc.path) || '.'
      }
      if (!loc.host && (separator === '/' || separator === '\\')) text = text.split(p.sep).join(separator)
      lines.push(text)
    }
    return lines.join(process.platform === 'win32' ? '\r\n' : '\n')
  }
  private visibleEntries(item: Item, entries: Entry[]) {
    const excludes = this.exclusions(item)
    if (!excludes) return entries
    const names = new Set(entries.map((entry) => excludes.nameKey(entry.name)))
    return entries.filter(({ name }) => {
      const match = excludes.match(name)
      return Array.isArray(match) ? !match.some((sibling) => names.has(excludes.nameKey(sibling))) : !match
    })
  }
  // Saved roots can be selected even when their SSH server is offline.
  savedProject(item: Item) {
    const profile = this.profiles.opened
    if (item.kind !== 'project' || !item.loc || !profile || profile.id !== item.profile) return
    const key = locationId(item.loc)
    if (profile.roots.some((root) => locationId(root) === key)) return profile
  }
  projectItem(folder: Location) {
    const group = this.profiles.active.grouped
      ? this.projectItems().find((i) => i.host === folder.host)
      : undefined
    const id = locationId(folder)
    return this.projectItems(group).find((i) => i.loc && locationId(i.loc) === id)
  }
  // Construct only the ancestor chain. VS Code loads each visible parent on demand.
  async target(loc: Location, file: boolean, workspace: boolean): Promise<Item | undefined> {
    if (!this.online(loc)) return
    let node: Item | undefined
    if (workspace) {
      const folder = closestRoot(this.projectRoots(), loc)
      if (!folder) return
      node = this.projectItem(folder)
    } else {
      const pin = closestRoot(this.pins, loc)
      if (pin) node = { label: basename(pin), loc: pin, kind: 'pin', parent: this.groups.favorites }
      else {
        const parent = loc.host
          ? (await this.getChildren(this.groups[this.sessions.group(loc.host)])).find(
              (i) => i.host === loc.host,
            )
          : this.groups.local
        if (!parent) return
        // A changing last-folder shortcut must not become the anchor of a reveal.
        const roots = (await this.getChildren(parent)).filter((i) => i.kind === 'root')
        const folder = closestRoot(
          roots.flatMap((i) => (i.loc ? [i.loc] : [])),
          loc,
        )
        node = roots.find((i) => i.loc === folder)
      }
    }
    if (node) return this.targetUnder(node, loc, file)
  }
  async targetUnder(node: Item, loc: Location, file: boolean): Promise<Item | undefined> {
    if (!node.loc) return
    const p = paths(loc),
      relative = p.relative(node.loc.path, loc.path)
    if (!relative) return node
    let current = node.loc
    const segments = relative.split(p.sep)
    for (const [i, name] of segments.entries()) {
      const exclusion = this.exclusions(node)?.match(name)
      if (exclusion === true) return node
      if (Array.isArray(exclusion)) {
        for (const sibling of exclusion) {
          if (await this.files.existing(child(current, sibling))) return node
        }
      }
      current = child(current, name)
      node = this.descendant(node, current, file && i === segments.length - 1)
    }
    return node
  }
  async visited(folder: Location) {
    await this.profiles.visit(folder)
    this.changed.fire(this.groups.recent)
    if (['recent', 'frequent'].includes(this.profiles.active.order)) this.projectsChanged.fire(undefined)
  }
  get hidden() {
    return this.ctx.globalState.get<boolean>('hidden', false)
  }
  get pins() {
    return this.ctx.globalState.get<Location[]>('pins', [])
  }
  async toggleHidden() {
    await this.ctx.globalState.update('hidden', !this.hidden)
    this.refresh()
  }
  async pin(loc: Location, add: boolean) {
    const next = this.pins.filter((item) => keyOf(item) !== keyOf(loc))
    if (add) next.unshift({ host: loc.host, path: loc.path })
    await this.ctx.globalState.update('pins', next)
    this.resources.changed()
    this.refresh()
  }
  refreshLocations() {
    this.changed.fire(undefined)
  }
  refresh() {
    this.localRoots = undefined
    const profile = this.profiles.active
    const projectBranches = new Set(this.projectRoots().map((root) => 'project/' + locationId(root)))
    for (const [key, watch] of this.directoryReads) {
      const { item } = watch
      if (
        (item.loc && !this.online(item.loc)) ||
        (item.profile && (item.profile !== profile.id || !projectBranches.has(this.branch(item))))
      ) {
        this.directoryReads.delete(key)
        watch.lease.dispose()
      }
    }
    this.changed.fire(undefined)
    this.projectsChanged.fire(undefined)
  }
  getParent(item: Item) {
    return item.parent
  }
  getTreeItem(item: Item) {
    const group = Object.values(this.groups).includes(item)
    const type =
      group && !this.integrated && (item.kind === 'local' || item.kind === 'ssh')
        ? v.TreeItemCollapsibleState.Expanded
        : ['file', 'discover', 'connectHost', 'loadDirectory', 'cancelDirectory'].includes(item.kind)
          ? v.TreeItemCollapsibleState.None
          : v.TreeItemCollapsibleState.Collapsed
    const row = new v.TreeItem(item.label, type)
    row.contextValue = item.kind
    if (item.loc || item.profile) row.id = JSON.stringify([item.profile || '', this.identity(item)])
    if (
      item.profile &&
      type !== v.TreeItemCollapsibleState.None &&
      this.profiles.expanded(item.profile, this.identity(item))
    )
      row.collapsibleState = v.TreeItemCollapsibleState.Expanded
    if (group) {
      if (item.kind === 'local') row.iconPath = new v.ThemeIcon('device-desktop')
      if (item.kind === 'stars') row.iconPath = new v.ThemeIcon('star-empty')
      if (item.kind === 'recent') row.iconPath = new v.ThemeIcon('history')
      if (item.kind === 'wsl' || item.kind === 'docker')
        row.iconPath = new v.ThemeIcon(item.kind === 'wsl' ? 'terminal-linux' : 'server-environment')
      row.id = item.kind
    } else if (item.kind === 'discover') {
      row.iconPath = new v.ThemeIcon('plug')
      row.command = {
        command: command('connectEnvironment'),
        title: item.label,
        arguments: [item.parent?.kind],
      }
    } else if (item.kind === 'serverGroup') {
      row.iconPath = new v.ThemeIcon(item.host ? 'server' : 'device-desktop')
      if (item.host && !this.sessions.all.get(item.host)?.online) row.description = tr('Disconnected')
    } else if (item.kind === 'connectHost' && item.host) {
      const connecting = this.sessions.all.get(item.host)?.state === 'Connecting'
      row.id = JSON.stringify(['connectHost', item.host])
      row.iconPath = new v.ThemeIcon(connecting ? 'sync~spin' : 'plug')
      if (connecting) row.label = tr('Connecting')
      else row.command = { command: command('connect'), title: tr('Connect'), arguments: [item.host] }
    } else if (item.parent && (item.kind === 'loadDirectory' || item.kind === 'cancelDirectory')) {
      const listing = this.directoryReads.get(this.directoryId(item.parent))?.lease.listing
      const error = listing?.error
      row.id = JSON.stringify(['directoryAction', this.directoryId(item.parent)])
      row.iconPath = new v.ThemeIcon(
        item.kind === 'cancelDirectory' ? 'close' : error ? 'refresh' : 'ellipsis',
      )
      row.command = { command: command('directoryAction'), title: item.label, arguments: [item] }
      if (error) row.tooltip = String(error instanceof Error ? error.message : error)
      else if (listing?.more)
        row.description = tr('{0} items loaded', this.visibleEntries(item.parent, listing.items(true)).length)
    } else if (item.host) {
      const active = this.sessions.all.get(item.host)
      row.iconPath = new v.ThemeIcon(
        active?.online ? 'vm-connect' : active ? 'sync~spin' : 'vm',
        active?.online ? new v.ThemeColor('testing.iconPassed') : undefined,
      )
      row.description = active?.workspace
        ? 'VS Code · ' + active.workspace.label
        : active
          ? tr(active.state)
          : undefined
      row.id = 'ssh/' + item.host
      if (!active?.online)
        row.command = { command: command('connect'), title: tr('Connect'), arguments: [item] }
    } else if (item.loc) {
      if (item.kind === 'project' && !item.parent) {
        const host = item.loc.host || tr('Local')
        if (this.profiles.active.prefix) row.label = host + ' / ' + item.label
        else row.description = host
      }
      if (
        item.kind === 'project' &&
        this.sessions.workspace?.roots.some((x) => locationId(x) === locationId(item.loc!)) &&
        !this.profiles.opened?.roots.some((x) => locationId(x) === locationId(item.loc!))
      ) {
        row.description = 'VS Code · ' + item.loc.host
        row.contextValue = 'root'
      }
      row.tooltip = (item.loc.host || tr('Local')) + ' · ' + item.loc.path
      if (item.kind === 'pin' || item.kind === 'visit') row.description = item.loc.host || tr('Local')
      // A resource URI also lets the active file icon theme add an icon.
      if (item.kind === 'file') {
        row.resourceUri = uri(item.loc)
        row.iconPath = v.ThemeIcon.File
        // The tree supplies native preview, double-click and open-to-side options to vscode.open.
        const guarded =
          item.entry?.link ||
          (row.resourceUri.scheme === scheme && (!item.entry || item.entry.size > 32 * 1024 * 1024))
        row.command = guarded
          ? { command: command('open'), arguments: [item], title: tr('Open') }
          : { command: 'vscode.open', arguments: [row.resourceUri], title: tr('Open') }
      }
      if (['pin', 'visit', 'project'].includes(item.kind) && !this.online(item.loc)) {
        row.collapsibleState = v.TreeItemCollapsibleState.None
        row.contextValue = item.kind + 'Offline'
        row.description = [row.description, tr('Disconnected')].filter(Boolean).join(' · ')
        row.command = { command: command('connectFolder'), title: tr('Connect'), arguments: [item] }
      } else if (item.loc.host) row.contextValue += 'Remote'
    }
    return row
  }
  async getChildren(parent?: Item): Promise<Item[]> {
    if (!parent)
      return Object.values(this.groups).filter(
        (g) =>
          (g.kind !== 'wsl' || process.platform === 'win32') &&
          (g.kind !== 'local' || this.resources.visible('files')('')),
      )
    if (parent.kind === 'recent' || parent.kind === 'stars') {
      const visible = this.resources.visible('files')
      const recent = parent.kind === 'recent'
      return (recent ? this.profiles.recent : this.pins)
        .filter((loc) => visible(loc.host))
        .map((loc) => ({ label: basename(loc), kind: recent ? 'visit' : 'pin', loc, parent }))
    }
    if (parent.kind === 'ssh' || parent.kind === 'wsl' || parent.kind === 'docker') {
      if (parent.kind !== 'ssh' && this.resources.scope('files') === 'all') this.resources.discover()
      const rows = this.resources
        .hosts('files')
        .filter((h) => !h.stopped && h.kind === parent.kind)
        .map((h): Item => {
          const connected = this.sessions.all.get(h.host)?.online
          return {
            label: h.name ?? h.host,
            host: h.host,
            kind: connected ? 'connected' : 'host',
            parent,
            loc: connected ? { host: h.host, path: h.home || '/' } : undefined,
          }
        })
      if (parent.kind !== 'ssh')
        rows.unshift({
          kind: 'discover',
          label: parent.kind === 'wsl' ? tr('Select a WSL distribution') : tr('Select a running container'),
          parent,
        })
      return rows
    }
    if (parent.kind === 'local')
      return (await (this.localRoots ??= this.files.roots())).map((loc) => ({
        label: loc.name,
        kind: 'root',
        loc,
        parent,
      }))
    // An offline host keeps its native disclosure column. Expanding only shows the connect action.
    if (parent.kind === 'host' && parent.host)
      return [{ label: tr('Connect'), kind: 'connectHost', host: parent.host, parent }]
    if (!parent.loc) return []
    if (parent.kind === 'connected') {
      const { host, path } = parent.loc
      const last = this.profiles.last(host)?.path
      const workspace = this.sessions.workspace
      const roots: Item[] = [
        ...new Set([...(workspace?.host === host ? workspace.roots.map((x) => x.path) : []), path, '/']),
      ].map((dir) => ({
        label: dir,
        loc: { host, path: dir },
        parent,
        kind: 'root',
      }))
      if (last && !roots.some((root) => root.loc?.path === last))
        roots.unshift({
          label: tr('Last folder · {0}', last),
          kind: 'visit',
          parent,
          loc: { host, path: last },
          branch: 'last/' + host,
        })
      return roots
    }
    if (!this.online(parent.loc)) return []
    const id = this.directoryId(parent)
    let watch = this.directoryReads.get(id)
    if (!watch) {
      const lease = this.directories.acquire(parent.loc, () => {
        const current = this.directoryReads.get(id)
        if (!current?.ready) return
        const node = current.item
        if (node?.profile) this.projectsChanged.fire(node)
        else if (node) this.changed.fire(node)
      })
      watch = { item: parent, lease, ready: false }
      this.directoryReads.set(id, watch)
    }
    watch.item = parent
    const { listing } = watch.lease
    if (!watch.ready) {
      // Native reveal resolves a parent chain through getChildren. Refresh only after the first result.
      await listing.ensure()
      watch.ready = true
    } else {
      void listing.ensure()
    }
    if (this.directoryReads.get(id) !== watch || !this.online(parent.loc)) return []
    const entries = orderEntries(this.visibleEntries(parent, listing.items(true)), this.profiles.active)
    const children = entries.map((entry) => this.descendant(parent, entry, !entry.directory, entry))
    if (listing.loading) children.push({ parent, kind: 'cancelDirectory', label: tr('Cancel loading') })
    else if (listing.more)
      children.push({
        parent,
        kind: 'loadDirectory',
        label: listing.error ? tr('Retry loading') : tr('Load more'),
      })
    return children
  }
  handleDrag(source: Item[], data: v.DataTransfer) {
    if (source.some((s) => s.kind === 'project')) {
      if (source.length === 1)
        data.set('application/vnd.resources.project', new v.DataTransferItem(source[0].loc))
      return
    }
    const files = source.flatMap((item) => (item.loc ? [item.loc] : []))
    data.set(fileMime, new v.DataTransferItem(files))
    data.set('text/uri-list', new v.DataTransferItem(files.map((f) => uri(f).toString()).join('\r\n')))
  }
  async handleDrop(target: Item | undefined, data: v.DataTransfer) {
    const moving = data.get('application/vnd.resources.project')?.value
    if (moving) {
      if (!target || target.kind === 'project') {
        await this.profiles.move(moving, target?.loc)
        this.projectsChanged.fire(undefined)
      }
      return
    }
    const folder = target?.kind === 'file' ? target.parent?.loc : target?.loc
    if (!folder || !this.online(folder)) return
    const source = data.get(fileMime)?.value
    if (Array.isArray(source)) {
      this.transfers.add(source, folder)
      return
    }
    const list = await data.get('text/uri-list')?.asString()
    if (list)
      this.transfers.add(
        list.split(/\r?\n/).flatMap((raw) => {
          if (!raw || raw.startsWith('#')) return []
          const u = v.Uri.parse(raw)
          const ws = this.sessions.workspace
          return u.scheme === 'file'
            ? [{ host: '', path: u.fsPath }]
            : ws?.matches(u)
              ? [{ host: ws.host, path: u.path }]
              : []
        }),
        folder,
      )
  }
}
type Group = { label: string; host?: string; children: TransferInfo[] }
export class TaskTree implements v.TreeDataProvider<TransferInfo | Group> {
  private changed = new v.EventEmitter<void>()
  readonly onDidChangeTreeData = this.changed.event
  constructor(private transfers: Transfers) {
    transfers.on('change', () => this.changed.fire())
  }
  getChildren(parent?: TransferInfo | Group) {
    if (parent) return 'children' in parent ? parent.children : []
    const byHost = this.transfers.groupBy === 'host'
    const groups = new Map<string, Group>()
    for (const task of this.transfers.items) {
      const kind =
        task.kind === 'search' ? tr('Search') : task.kind === 'index' ? tr('Indexing') : tr('Transfers')
      for (const key of byHost ? (task.hosts ?? [task.host ?? '']) : [kind]) {
        const group: Group = groups.get(key) ?? {
          label: key || tr('Local'),
          host: byHost ? key : undefined,
          children: [],
        }
        group.children.push(task)
        groups.set(key, group)
      }
    }
    return [...groups.values()]
  }
  getTreeItem(task: TransferInfo | Group) {
    if ('children' in task) {
      const item = new v.TreeItem(task.label, v.TreeItemCollapsibleState.Expanded)
      item.contextValue = task.host === undefined ? 'taskGroup' : 'taskHost'
      item.description = String(task.children.length)
      item.iconPath = new v.ThemeIcon(task.host ? 'remote' : 'list-tree')
      return item
    }
    const row = new v.TreeItem(task.name)
    const running = ['In Progress', 'Queued'].includes(task.status)
    row.contextValue = running ? 'running' : task.status === 'Completed' ? 'done' : 'failed'
    row.iconPath = new v.ThemeIcon(running ? 'sync~spin' : task.status === 'Completed' ? 'check' : 'warning')
    row.description =
      running && task.total
        ? Math.floor((100 * task.bytes) / task.total) + '% · ' + (task.speed / 1048576).toFixed(1) + ' MB/s'
        : running && task.phase
          ? task.phase
          : tr(task.status)
    row.tooltip = task.name + '\n' + (task.error || row.description)
    row.command = { command: command('task'), title: tr('Details'), arguments: [task] }
    return row
  }
}
