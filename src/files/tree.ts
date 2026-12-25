import { tr } from '../i18n'
import * as v from 'vscode'
import { Connections, report } from '../core/connections'
import { basename, Storage } from './storage'
import { uri } from './provider'
import { Transfers } from './transfers'
import { keyOf, type Location, type Entry, type TransferInfo } from '../types'
export type NodeKind = 'local' | 'ssh' | 'stars' | 'connected' | 'host' | 'folder' | 'file' | 'pin' | 'root'
export interface Item {
  label: string
  kind: NodeKind
  loc?: Location
  parent?: Item
  host?: string
  entry?: Entry
}
const command = (name: string) => 'personalResources.' + name
export const fileMime = 'application/vnd.code.tree.personalresources.files'
export class Tree implements v.TreeDataProvider<Item>, v.TreeDragAndDropController<Item> {
  private changed = new v.EventEmitter<void>()
  readonly onDidChangeTreeData = this.changed.event
  readonly dragMimeTypes = [fileMime, 'text/uri-list']
  readonly dropMimeTypes = this.dragMimeTypes
  readonly groups: Item[] = [
    { label: tr('Favorites'), kind: 'stars' },
    { label: tr('Local'), kind: 'local' },
    { label: tr('SSH Servers'), kind: 'ssh' },
  ]
  constructor(
    private sessions: Connections,
    private files: Storage,
    private ctx: v.ExtensionContext,
    private transfers: Transfers,
  ) {}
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
    this.refresh()
  }
  refresh() {
    this.changed.fire()
  }
  getParent(item: Item) {
    return item.parent
  }
  getTreeItem(item: Item) {
    const group = this.groups.includes(item)
    const type =
      group && item.kind !== 'stars'
        ? v.TreeItemCollapsibleState.Expanded
        : ['file', 'host'].includes(item.kind)
          ? v.TreeItemCollapsibleState.None
          : v.TreeItemCollapsibleState.Collapsed
    const row = new v.TreeItem(item.label, type)
    row.contextValue = item.kind
    if (group) {
      if (item.kind === 'local') row.iconPath = new v.ThemeIcon('device-desktop')
      if (item.kind === 'stars') row.iconPath = new v.ThemeIcon('star-empty')
      row.id = item.kind
    } else if (item.host) {
      const active = this.sessions.all.get(item.host)
      row.iconPath = new v.ThemeIcon(
        active?.online ? 'vm-connect' : active ? 'sync~spin' : 'vm',
        active?.online ? new v.ThemeColor('testing.iconPassed') : undefined,
      )
      row.description = active ? tr(active.state) : undefined
      row.id = 'ssh/' + item.host
      if (!active?.online)
        row.command = { command: command('connect'), title: tr('Connect'), arguments: [item] }
    } else if (item.loc) {
      row.resourceUri = uri(item.loc)
      // File icon themes can intentionally hide folders. Keep one icon column at every depth.
      if (item.kind === 'file') row.iconPath = v.ThemeIcon.File
      else if (item.kind === 'root') {
        const home =
          item.loc.host || process.platform === 'linux'
            ? item.loc.path !== '/'
            : !/^[A-Za-z]:[\\/]$/.test(item.loc.path)
        row.iconPath = new v.ThemeIcon(home ? 'home' : 'root-folder')
        row.id = 'root/' + keyOf(item.loc)
      } else row.iconPath = new v.ThemeIcon(item.kind === 'pin' ? 'star-full' : 'folder-opened')
      row.tooltip = (item.loc.host || tr('Local')) + ' · ' + item.loc.path
      if (item.kind === 'pin') row.description = item.loc.host || tr('Local')
      if (item.kind === 'file')
        row.command = { command: command('open'), arguments: [item], title: tr('Open') }
      if (item.kind === 'pin' && item.loc.host && !this.sessions.all.get(item.loc.host)?.online) {
        row.collapsibleState = v.TreeItemCollapsibleState.None
        row.command = { command: command('connect'), title: tr('Connect'), arguments: [item.loc.host] }
      }
    }
    return row
  }
  async getChildren(parent?: Item): Promise<Item[]> {
    if (!parent) return this.groups
    if (parent.kind === 'ssh')
      return this.sessions.list().map((h) => {
        const connected = this.sessions.all.get(h.host)?.online
        return {
          label: h.host,
          host: h.host,
          kind: connected ? 'connected' : 'host',
          parent,
          loc: connected ? { host: h.host, path: h.home || '/' } : undefined,
        }
      })
    if (parent.kind === 'stars')
      return this.pins.map((loc) => ({ label: basename(loc), kind: 'pin', loc, parent }))
    if (parent.kind === 'local')
      return (await this.files.roots()).map((loc) => ({ label: loc.name, kind: 'root', loc, parent }))
    if (!parent.loc) return []
    if (parent.kind === 'connected') {
      const { host, path } = parent.loc
      return [...new Set([path, '/'])].map((dir) => ({
        label: dir,
        loc: { host, path: dir },
        parent,
        kind: 'root',
      }))
    }
    try {
      return (await this.files.list(parent.loc, this.hidden)).map((entry) => ({
        label: entry.name,
        loc: entry,
        entry,
        parent,
        kind: entry.directory ? 'folder' : 'file',
      }))
    } catch (e) {
      report(e)
      return []
    }
  }
  handleDrag(source: Item[], data: v.DataTransfer) {
    const files = source.flatMap((item) => (item.loc ? [item.loc] : []))
    data.set(fileMime, new v.DataTransferItem(files))
    data.set('text/uri-list', new v.DataTransferItem(files.map((f) => uri(f).toString()).join('\r\n')))
  }
  async handleDrop(target: Item | undefined, data: v.DataTransfer) {
    const folder = target?.kind === 'file' ? target.parent?.loc : target?.loc
    if (!folder) return
    const source = data.get(fileMime)?.value
    if (Array.isArray(source)) {
      this.transfers.add(source, folder)
      return
    }
    const list = await data.get('text/uri-list')?.asString()
    if (list)
      this.transfers.add(
        list
          .split(/\r?\n/)
          .filter((s) => s.startsWith('file:'))
          .map((raw) => ({ host: '', path: v.Uri.parse(raw).fsPath })),
        folder,
      )
  }
}
export class TaskTree implements v.TreeDataProvider<TransferInfo> {
  private changed = new v.EventEmitter<void>()
  readonly onDidChangeTreeData = this.changed.event
  constructor(private transfers: Transfers) {
    transfers.on('change', () => this.changed.fire())
  }
  getChildren() {
    return this.transfers.items
  }
  getTreeItem(task: TransferInfo) {
    const row = new v.TreeItem(task.name)
    const running = ['In Progress', 'Queued'].includes(task.status)
    row.contextValue = running ? 'running' : tr(task.status) === 'Completed' ? 'done' : 'failed'
    row.iconPath = new v.ThemeIcon(
      running ? 'sync~spin' : tr(task.status) === 'Completed' ? 'check' : 'warning',
    )
    row.description =
      running && task.total
        ? Math.floor((100 * task.bytes) / task.total) + '% · ' + (task.speed / 1048576).toFixed(1) + ' MB/s'
        : tr(task.status)
    row.tooltip = task.name + '\n' + (task.error || row.description)
    row.command = { command: command('task'), title: tr('Details'), arguments: [task] }
    return row
  }
}
