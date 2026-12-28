import { tr } from '../i18n'
import { workspace } from '../remote/client'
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
        v.workspace.onDidChangeWorkspaceFolders(() => this.refresh()),
      )
      this.refresh()
    } catch {}
  }
  localRoots(): Location[] {
    return (this.native?.repositories ?? [])
      .filter((x) => x.rootUri.scheme === 'file')
      .map((x) => ({ host: '', path: x.rootUri.fsPath }))
  }
  private builtin(r: Repository) {
    // In an empty window vscode.git lists file-backed repositories in its API
    // but hides their SCM providers. Keep our visible provider and its draft.
    return !r.loc.host && v.workspace.workspaceFolders !== undefined
      ? this.native?.repositories.find(
          (x) => x.rootUri.scheme === 'file' && repoKey({ host: '', path: x.rootUri.fsPath }) === r.key,
        )
      : undefined
  }
  input(r: Repository) {
    const peer = workspace
    const native = peer?.native(r.loc)
    if (peer && native)
      return {
        get value() {
          return native.draft
        },
        set value(value: string) {
          native.draft = value
          void peer
            .request({ type: 'draft', path: r.loc.path, value })
            .catch((e) => v.window.showErrorMessage(String(e)))
        },
      }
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
    const native = this.builtin(r)
    if (workspace?.native(r.loc) || native) {
      const draft = this.controllers.get(r.key)?.scm.inputBox.value
      if (native && draft && !native.inputBox.value) native.inputBox.value = draft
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
        .map((f): Row => {
          // Even with -uall, Git reports an untracked nested checkout as "dir/".
          // It is a repository shortcut, not a file for diff or discard.
          if (f.kind === '?' && f.file.endsWith('/')) {
            const resourceUri = uri(r.file(f.file.slice(0, -1)))
            return {
              resourceUri,
              contextValue: 'nestedRepository',
              repo: r,
              change: f,
              command: {
                command: prefix + 'open',
                title: tr('Open Git Repository'),
                arguments: [resourceUri],
              },
              decorations: { iconPath: new v.ThemeIcon('repo') },
            }
          }
          return {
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
          }
        })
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
  async diff(r: Repository, f: FileChange) {
    const { from, to, label } = await r.comparison(f)
    const left = this.snapshot(r, from, f.old || f.file)
    const right = to === undefined ? uri(r.file(f.file)) : this.snapshot(r, to, f.file)
    await v.commands.executeCommand('vscode.diff', left, right, f.file + ' · ' + label)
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
    if (!node)
      return [...new Set([...(workspace ? [workspace.host] : []), '', ...this.hosts()])].map((host) => ({
        host,
      }))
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
      row.description =
        host === workspace?.host
          ? 'VS Code · Remote-SSH'
          : host
            ? online
              ? tr('Connected')
              : tr('Disconnected')
            : ''
    }
    return row
  }
}
