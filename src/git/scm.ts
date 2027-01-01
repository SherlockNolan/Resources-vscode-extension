import { watchGitSelection, type NativeSelection } from './selection'
import { tr } from '../i18n'
import { workspace } from '../remote/client'
import * as v from 'vscode'
import { uri } from '../files/provider'
import { basename } from '../files/storage'
import { Repository, repoKey } from './repository'
import { tracking } from './pushModel'
import type { FileChange } from './model'
import type { Location } from '../types'
const prefix = 'resources.git.'
type Row = v.SourceControlResourceState & { repo: Repository; change: FileChange }
type Native = NativeSelection & { inputBox: { value: string } }
type Badges = Map<string, { uri: v.Uri; value: v.FileDecoration }>
type Controller = {
  repo: Repository
  scm: v.SourceControl
  selection?: v.Disposable
  groups: v.SourceControlResourceGroup[]
  badges: Badges
}

function badge(letter: string, title: string, color: string) {
  return new v.FileDecoration(letter, title, new v.ThemeColor(`gitDecoration.${color}ResourceForeground`))
}

// SCM and the full-page toolbar dispatch the same repository actions, regardless of transport.
function repositoryCommands({ state }: Repository, scm: v.SourceControl): v.Command[] {
  const { branch, head, ahead, upstream } = state
  const detached = branch === '(detached)'
  const command = (id: string, title: string, tooltip: string) => ({
    command: prefix + id,
    title,
    tooltip,
    arguments: [scm],
  })
  const label = detached ? '$(git-commit) ' + head.slice(0, 8) : '$(git-branch) ' + branch
  const commands = [command('switch', label, tr('Switch Branch'))]
  if (!head || detached || !branch) return commands
  if (tracking(state)) {
    const [, outgoing, incoming] = /^\+(\d+) -(\d+)$/.exec(ahead) ?? []
    const counts = Number(incoming) || Number(outgoing) ? ` ${incoming}↓ ${outgoing}↑` : ''
    commands.push(command('sync', '$(sync)' + counts, tr('Sync Changes') + ' · ' + upstream))
  } else if (!upstream) {
    const publish = state.remotes.length ? 'publishBranch' : 'push'
    commands.push(command(publish, '$(cloud-upload)', tr('Publish Branch')))
  }
  return commands
}

export class SCM implements v.TextDocumentContentProvider, v.FileDecorationProvider {
  private controllers = new Map<string, Controller>()
  private opening = new Set<Repository>()
  private readonly badges: Record<string, v.FileDecoration> = {
    M: badge('M', tr('Modified'), 'modified'),
    indexM: badge('M', tr('Index Modified'), 'stageModified'),
    A: badge('A', tr('Added'), 'added'),
    '?': badge('U', tr('Untracked'), 'untracked'),
    D: badge('D', tr('Deleted'), 'deleted'),
    indexD: badge('D', tr('Index Deleted'), 'stageDeleted'),
    R: badge('R', tr('Renamed'), 'renamed'),
    C: badge('C', tr('Copied'), 'renamed'),
    T: badge('T', tr('Type Changed'), 'modified'),
    '!': badge('!', tr('Merge Conflicts'), 'conflicting'),
  }
  private badgeChanges = new v.EventEmitter<v.Uri[]>()
  readonly onDidChangeFileDecorations = this.badgeChanges.event
  private readonly linked: Promise<void>
  private native?: { repositories: Native[]; openRepository(uri: v.Uri): Promise<Native | null> }
  private content = new Map<string, { r: Repository; file: string; rev: string }>()
  private events = new v.EventEmitter<v.Uri>()
  readonly onDidChange = this.events.event
  constructor(
    private ctx: v.ExtensionContext,
    private refresh: () => void,
    private select?: (loc: Location) => void,
  ) {
    ctx.subscriptions.push(
      this,
      this.events,
      this.badgeChanges,
      v.window.registerFileDecorationProvider(this),
      v.workspace.registerTextDocumentContentProvider('resources-git', this),
      v.workspace.onDidChangeConfiguration((e) => {
        const settings = [
          'showCommitInput',
          'alwaysShowStagedChangesResourceGroup',
          'untrackedChanges',
          'openDiffOnClick',
          'decorations.enabled',
          'countBadge',
        ]
        if (settings.some((key) => e.affectsConfiguration('git.' + key))) this.refresh()
      }),
    )
    this.linked = this.link()
  }
  private async link() {
    // In a remote window the workspace helper owns the Git API.
    if (v.env.remoteName) return
    const ext = v.extensions.getExtension('vscode.git')
    if (!ext) return
    try {
      const api = (await ext.activate()).getAPI(1)
      this.native = api
      this.ctx.subscriptions.push(
        watchGitSelection(api, (uri) => this.select?.({ host: '', path: uri.fsPath })),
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
  private localGit(r: Repository) {
    return !r.loc.host
      ? this.native?.repositories.find(
          (x) => x.rootUri.scheme === 'file' && repoKey({ host: '', path: x.rootUri.fsPath }) === r.key,
        )
      : undefined
  }
  async preferNative(r: Repository) {
    // Git hides its provider in a folderless window. An empty .code-workspace
    // has an empty array instead and can display the native action button.
    if (!v.workspace.workspaceFolders || this.opening.has(r)) return
    this.opening.add(r)
    try {
      if (r.loc.host) {
        const peer = workspace
        if (peer?.host === r.loc.host && peer.info?.canOpenRepository && !peer.native(r.loc))
          await peer.request({ type: 'openRepository', path: r.loc.path })
        return
      }
      await this.linked
      if (!this.native || this.localGit(r)) return
      const root = uri(r.loc)
      if (!v.workspace.getConfiguration('git', root).get('enabled', true)) return
      await this.native.openRepository(root)
    } catch {
      // The next sync will supply a Resources controller if Git declined the root.
    } finally {
      this.opening.delete(r)
    }
  }
  private nativeInput(r: Repository) {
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
    // In a folderless window Git can decorate files but hides its SCM provider.
    return v.workspace.workspaceFolders && this.localGit(r)?.inputBox
  }
  input(r: Repository) {
    return this.nativeInput(r) ?? this.controllers.get(r.key)?.scm.inputBox
  }
  find(arg: any) {
    for (const { repo, scm, groups } of this.controllers.values())
      if (arg === scm || groups.includes(arg) || arg === repo || arg?.repo === repo) return repo
  }
  close(r: Repository) {
    const record = this.controllers.get(r.key)
    if (!record) return
    this.controllers.delete(r.key)
    record.selection?.dispose()
    record.scm.dispose()
    this.updateBadges(record, new Map())
  }
  fileBadge(f: FileChange) {
    const staged = f.area === 'index' && (f.kind === 'M' || f.kind === 'D')
    return this.badges[f.area === 'conflicts' ? '!' : staged ? 'index' + f.kind : f.kind]
  }
  provideFileDecoration(resource: v.Uri) {
    const key = resource.toString()
    for (const { badges } of this.controllers.values()) {
      const entry = badges.get(key)
      if (entry) return entry.value
    }
  }
  private updateBadges(record: Controller, next: Badges) {
    const changed: v.Uri[] = []
    for (const [key, entry] of record.badges) if (!next.has(key)) changed.push(entry.uri)
    for (const [key, entry] of next)
      if (record.badges.get(key)?.value !== entry.value) changed.push(entry.uri)
    record.badges = next
    if (changed.length) this.badgeChanges.fire(changed)
  }
  dispose() {
    for (const { scm, selection } of this.controllers.values()) {
      selection?.dispose()
      scm.dispose()
    }
    this.controllers.clear()
  }
  sync(r: Repository) {
    // Git activation and repository events can call sync while openRepository
    // is still pending. Avoid creating a temporary second provider.
    if (this.opening.has(r)) return
    // Opening the working file can hand SCM to VS Code's Git extension.
    // Our open diff documents still need live HEAD and index snapshots.
    for (const { uri: u } of v.workspace.textDocuments) {
      if (u.scheme !== 'resources-git') continue
      const entry = this.content.get(u.toString())
      if (entry?.r === r && ['HEAD', ':', ':1', ':2', ':3'].includes(entry.rev)) this.events.fire(u)
    }
    const native = this.nativeInput(r)
    if (native) {
      const draft = this.controllers.get(r.key)?.scm.inputBox.value
      if (draft && !native.value) native.value = draft
      this.close(r)
      return
    }
    let record = this.controllers.get(r.key)
    if (!record) {
      // VS Code keys Quick Diff commands by provider id but deduplicates them by
      // provider label. The root URI supplies the individual repository name.
      const scm = v.scm.createSourceControl('resourcesGit', 'Resources Git', uri(r.loc))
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
        ['untracked', tr('Untracked Changes')],
      ].map(([id, label]) => {
        const g = scm.createResourceGroup(id, label)
        g.hideWhenEmpty = id !== 'changes'
        return g
      })
      // Resources providers share the native Repositories list but have no vscode.git UI event.
      // Some hosts expose selection on the provider itself. Keep the explicit open action on others.
      const provider = scm as v.SourceControl & { onDidChangeSelection?: v.Event<boolean> }
      // In an empty window Git can report roots even though it shows no providers.
      let initial = !this.controllers.size && (!v.workspace.workspaceFolders || !this.localRoots().length)
      const selection = provider.onDidChangeSelection?.((selected) => {
        // VS Code focuses the first provider automatically at registration.
        const automatic = initial && this.controllers.size === 1
        initial = false
        if (selected && !automatic && this.controllers.get(r.key)?.scm === scm) this.select?.(r.loc)
      })
      record = { repo: r, scm, selection, groups, badges: new Map() }
      this.controllers.set(r.key, record)
    }
    const { scm, groups } = record
    const config = v.workspace.getConfiguration('git', uri(r.loc))
    const { branch } = r.state
    // The workbench expands {0} using the active SCM accept-input keybinding.
    scm.inputBox.placeholder =
      branch && branch !== '(detached)'
        ? tr('Message ({0} to commit on "{1}")', '{0}', branch)
        : tr('Message ({0} to commit)')
    scm.inputBox.visible = config.get('showCommitInput', true)
    const untracked = config.get<string>('untrackedChanges', 'mixed')
    const badgeMode = config.get<string>('countBadge', 'all')
    const includeUntracked = badgeMode === 'all' && untracked !== 'hidden'
    // Like the built-in Git provider, count staged and working tree entries separately.
    scm.count =
      badgeMode === 'off' ? 0 : r.state.files.filter((f) => includeUntracked || f.kind !== '?').length
    const openDiff = config.get('openDiffOnClick', true)
    scm.statusBarCommands = repositoryCommands(r, scm)
    const decorate = !this.localGit(r) && config.get('decorations.enabled', true)
    const next: Badges = new Map()
    for (const group of groups) {
      if (group.id === 'index')
        group.hideWhenEmpty = !config.get('alwaysShowStagedChangesResourceGroup', false)
      group.resourceStates = r.state.files
        .filter((f) => {
          if (f.kind !== '?' || untracked === 'mixed') return f.area === group.id
          return untracked === 'separate' && group.id === 'untracked'
        })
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
                title: tr('Open in Resources Git'),
                arguments: [resourceUri],
              },
              decorations: { iconPath: new v.ThemeIcon('repo') },
            }
          }
          const resourceUri = uri(r.file(f.file))
          const value = this.fileBadge(f)
          // VS Code shows one badge per URI. Working tree changes supersede the index.
          if (decorate && value) next.set(resourceUri.toString(), { uri: resourceUri, value })
          return {
            resourceUri,
            contextValue: f.kind === 'D' ? 'deleted' : f.area,
            repo: r,
            change: f,
            command:
              openDiff || f.kind === 'D'
                ? { command: prefix + 'diff', title: tr('Open Changes'), arguments: [r.key, f] }
                : { command: 'vscode.open', title: tr('Open File'), arguments: [resourceUri] },
            decorations: {
              strikeThrough: f.kind === 'D',
              tooltip: value?.tooltip ?? f.kind,
            },
          }
        })
    }
    this.updateBadges(record, next)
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
    private visible: () => (host: string) => boolean = () => () => true,
  ) {}
  refresh() {
    this.changes.fire()
  }
  dispose() {
    this.changes.dispose()
  }
  getChildren(node?: Node): Node[] {
    if (!node)
      return [...new Set([...(workspace ? [workspace.host] : []), '', ...this.hosts()])]
        .filter(this.visible())
        .map((host) => ({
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
      row.command = { command: prefix + 'open', title: tr('Open'), arguments: [x, 'sidebar'] }
    } else {
      row.iconPath = new v.ThemeIcon(host ? (online ? 'vm-connect' : 'vm') : 'device-desktop')
      row.contextValue = online ? 'gitHost' : 'gitOffline'
      row.description =
        host === workspace?.host
          ? 'VS Code · ' + workspace?.label
          : host
            ? online
              ? tr('Connected')
              : tr('Disconnected')
            : ''
    }
    return row
  }
}
