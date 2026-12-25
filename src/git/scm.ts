import { tr } from '../i18n'
import * as v from 'vscode'
import { uri } from '../files/provider'
import { basename } from '../files/storage'
import { Repository, repoKey } from './repository'
import type { FileChange } from './model'
import type { Location } from '../types'
const prefix = 'personalResources.git.'
type Row = v.SourceControlResourceState & { repo: Repository; change: FileChange }
type Native = { rootUri: v.Uri; inputBox: { value: string } }
type Controller = { repo: Repository; scm: v.SourceControl; groups: v.SourceControlResourceGroup[] }
export class SCM implements v.TextDocumentContentProvider {
  private controllers = new Map<string, Controller>()
  private native?: { repositories: Native[] }
  private content = new Map<string, { r: Repository; file: string; rev: string }>()
  private events = new v.EventEmitter<v.Uri>()
  readonly onDidChange = this.events.event
  constructor(
    private ctx: v.ExtensionContext,
    private refresh: () => void,
  ) {
    ctx.subscriptions.push(
      this,
      this.events,
      v.workspace.registerTextDocumentContentProvider('resources-git', this),
    )
  }
  async link() {
    const ext = v.extensions.getExtension('vscode.git')
    if (!ext) return
    try {
      const api = (await ext.activate()).getAPI(1)
      this.native = api
      this.ctx.subscriptions.push(
        api.onDidOpenRepository(() => this.refresh()),
        api.onDidCloseRepository(() => this.refresh()),
      )
      this.refresh()
    } catch {}
  }
  private builtin(r: Repository) {
    return !r.loc.host
      ? this.native?.repositories.find(
          (x) => x.rootUri.scheme === 'file' && repoKey({ host: '', path: x.rootUri.fsPath }) === r.key,
        )
      : undefined
  }
  input(r: Repository) {
    return this.builtin(r)?.inputBox || this.controllers.get(r.key)?.scm.inputBox
  }
  find(arg: any) {
    for (const { repo, scm, groups } of this.controllers.values())
      if (arg === scm || groups.includes(arg) || arg === repo || arg?.repo === repo) return repo
  }
  close(r: Repository) {
    this.controllers.get(r.key)?.scm.dispose()
    this.controllers.delete(r.key)
  }
  dispose() {
    for (const { scm } of this.controllers.values()) scm.dispose()
    this.controllers.clear()
  }
  sync(r: Repository) {
    // Opening the working file can hand SCM to VS Code's Git extension.
    // Our open diff documents still need live HEAD and index snapshots.
    for (const { uri: u } of v.workspace.textDocuments) {
      if (u.scheme !== 'resources-git') continue
      const entry = this.content.get(u.toString())
      if (entry?.r === r && ['HEAD', ':', ':1', ':2', ':3'].includes(entry.rev)) this.events.fire(u)
    }
    if (this.builtin(r)) {
      this.close(r)
      return
    }
    let record = this.controllers.get(r.key)
    if (!record) {
      const scm = v.scm.createSourceControl(
        'resourcesGit',
        basename(r.loc) + ' · ' + (r.loc.host || tr('Local')),
        uri(r.loc),
      )
      scm.inputBox.placeholder = tr('Commit message (Ctrl+Enter)')
      scm.inputBox.value = r.state.draft
      scm.acceptInputCommand = { command: prefix + 'commit', title: tr('Commit'), arguments: [scm] }
      scm.quickDiffProvider = {
        provideOriginalResource: (u) => {
          const f = r.state.files.find((x) => uri(r.file(x.file)).toString() === u.toString())
          return f && f.kind !== '?' && f.kind !== 'A' ? this.snapshot(r, 'HEAD', f.old || f.file) : undefined
        },
      }
      const groups = [
        ['conflicts', tr('Merge Changes')],
        ['index', tr('Staged Changes')],
        ['changes', tr('Changes')],
      ].map(([id, label]) => {
        const g = scm.createResourceGroup(id, label)
        g.hideWhenEmpty = id !== 'changes'
        return g
      })
      record = { repo: r, scm, groups }
      this.controllers.set(r.key, record)
    }
    const { scm, groups } = record
    scm.count = new Set(r.state.files.map((f) => f.file)).size
    scm.statusBarCommands = [
      {
        command: prefix + 'full',
        title: '$(git-branch) ' + r.state.branch + ' ' + r.state.ahead,
        arguments: [scm],
        tooltip: r.loc.path,
      },
    ]
    for (const group of groups) {
      group.resourceStates = r.state.files
        .filter((f) => f.area === group.id)
        .map((f): Row => ({
          resourceUri: uri(r.file(f.file)),
          contextValue: f.area,
          repo: r,
          change: f,
          command: { command: prefix + 'diff', title: tr('Open Changes'), arguments: [r.key, f] },
          decorations: {
            strikeThrough: f.kind === 'D',
            tooltip: f.kind,
            iconPath: new v.ThemeIcon(
              f.area === 'conflicts'
                ? 'warning'
                : f.kind === 'D'
                  ? 'diff-removed'
                  : f.kind === 'A' || f.kind === '?'
                    ? 'diff-added'
                    : 'diff-modified',
            ),
          },
        }))
    }
  }
  snapshot(r: Repository, rev: string, file: string) {
    const src = uri(r.file(file))
    const u = v.Uri.from({
      scheme: 'resources-git',
      authority: src.authority,
      path: src.path,
      query: JSON.stringify([r.key, rev, file]),
    })
    this.content.set(u.toString(), { r, rev, file })
    return u
  }
  async provideTextDocumentContent(u: v.Uri) {
    const entry = this.content.get(u.toString())
    if (!entry) throw Error(tr('Reopen the historical version from the repository'))
    return entry.r.blob(entry.rev, entry.file)
  }
  async diff(
    r: Repository,
    f: FileChange,
    hash = '',
    base = '',
    preview?: { pinned: boolean; conflict?: 'ours' | 'theirs' },
  ) {
    const index = f.area === 'index',
      history = f.area === 'history'
    let left: v.Uri, right: v.Uri, label: string
    if (f.area === 'conflicts') {
      if (!r.state.files.some((x) => x.area === 'conflicts' && x.file === f.file))
        throw Error(tr('The file has no conflicts'))
      const stages = await r.run(['ls-files', '-u', '-z', '--', f.file], { quiet: true })
      const available = new Set(stages.split('\0').map((entry) => entry.split('\t', 1)[0].split(' ')[2]))
      const stage = (n: string) => this.snapshot(r, available.has(n) ? ':' + n : '', f.file)
      left = stage(preview?.conflict ? '1' : '2')
      right = stage(preview?.conflict === 'ours' ? '2' : '3')
      label =
        preview?.conflict === 'ours'
          ? tr('Base ↔ Ours')
          : preview?.conflict === 'theirs'
            ? tr('Base ↔ Theirs')
            : tr('Ours ↔ Theirs')
    } else {
      const from = ['A', '?'].includes(f.kind) ? '' : history ? base : index ? 'HEAD' : ':'
      left = this.snapshot(r, from, f.old || f.file)
      right =
        f.kind === 'D'
          ? this.snapshot(r, '', f.file)
          : history || index
            ? this.snapshot(r, history ? hash : ':', f.file)
            : uri(r.file(f.file))
      label = history
        ? (base ? base.slice(0, 8) : tr('Initial Version')) + ' ↔ ' + hash.slice(0, 8)
        : index
          ? tr('Staged')
          : tr('Working Tree')
    }
    // Keep the repository visible and let VS Code own preview reuse and the diff layout.
    const options: v.TextDocumentShowOptions = preview
      ? { viewColumn: v.ViewColumn.Beside, preserveFocus: !preview.pinned, preview: !preview.pinned }
      : {}
    await v.commands.executeCommand('vscode.diff', left, right, f.file + ' · ' + label, options)
  }
}
export type Node = { host: string; loc?: Location; pin?: boolean }
export class RepoTree implements v.TreeDataProvider<Node> {
  private changes = new v.EventEmitter<void>()
  readonly onDidChangeTreeData = this.changes.event
  constructor(
    private hosts: () => string[],
    private online: (h: string) => boolean,
    private recent: () => Node[],
    private repos: Map<string, Repository>,
  ) {}
  refresh() {
    this.changes.fire()
  }
  dispose() {
    this.changes.dispose()
  }
  getChildren(node?: Node): Node[] {
    if (!node) return ['', ...this.hosts()].map((host) => ({ host }))
    return node.loc
      ? []
      : this.recent()
          .filter((x) => x.host === node.host)
          .sort((a, b) => Number(!!b.pin) - Number(!!a.pin))
  }
  getTreeItem(x: Node) {
    const { host, loc } = x,
      online = this.online(host)
    const row = new v.TreeItem(
      loc ? basename(loc) : host || tr('Local'),
      loc
        ? v.TreeItemCollapsibleState.None
        : online
          ? v.TreeItemCollapsibleState.Expanded
          : v.TreeItemCollapsibleState.Collapsed,
    )
    row.id = loc ? repoKey(loc) : 'host:' + host
    if (loc) {
      const repo = this.repos.get(repoKey(loc))
      row.iconPath = new v.ThemeIcon(x.pin ? 'star-full' : 'repo')
      row.contextValue = repo ? 'gitActive' : 'gitRecent'
      row.description = repo?.state.branch || loc.path
      row.tooltip = loc.path
      row.command = { command: prefix + 'open', title: tr('Open'), arguments: [x] }
    } else {
      row.iconPath = new v.ThemeIcon(host ? (online ? 'vm-connect' : 'vm') : 'device-desktop')
      row.contextValue = online ? 'gitHost' : 'gitOffline'
      row.description = host ? (online ? tr('Connected') : tr('Disconnected')) : ''
    }
    return row
  }
}
