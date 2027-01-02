import { restorePanel, tabSettings } from '../core/tabRestore'
import { GitEditors } from './preview'
import { tr } from '../i18n'
import { navigationLayout } from './navigation'
import { workspace } from '../remote/client'
import { openNativeGit } from '../remote/protocol'
import * as v from 'vscode'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import { Connections, safely, report } from '../core/connections'
import { sshExe, message } from '../core/ssh'
import { Storage, paths, basename, child } from '../files/storage'
import type { TabLabels } from '../core/tabLabels'
import type { ResourceCatalog } from '../core/resources'
import { relocated, type Profiles } from '../files/profiles'
import { uri, RemoteFiles } from '../files/provider'
import type { Operations } from '../operations'
import type { Location } from '../types'
import { Accounts, ask, confirm, pick } from './accounts'
import { inspectWorktree, worktreeOverview } from './worktrees'
import { SCM, RepoTree, type Node } from './scm'
import { Runner, checkedURL, clean, type CommandFeedback } from './runner'
import { discoverAccounts, setupLocal } from './accountSources'
import { repoKey, Repository, oid } from './repository'
import { defaultExcludedRefs, refPatterns } from './refFilter'
import { operate, chooseAction, repositoryMenus, remoteOf, noDirty, smartCommitSettings } from './actions'
import { canPostCommit, isPushAction } from './pushModel'
import { pushAction } from './push'
import { gitDialogs, GitDialogHost, type GitPrompt } from './dialog'
import { GitHubWriteUnknown } from './github'
import {
  patchChoices,
  type FileChange,
  type AccountData,
  type ActivitySource,
  type CommandProgress,
} from './model'
import { createStash, inspectStash, stashDiff, stashDiffVersion, stashLineIndices, stashPart } from './stash'
import { stashKey, type StashPick } from './stashModel'
type InitialView =
  | string
  | { type: 'pushCompare'; base: string; head: string }
  | { type: 'filterFile'; file: string }
  | { type: 'rebase'; base: string; steps: Awaited<ReturnType<Repository['rebasePlan']>> }
const prefix = 'resources.git.'
const config = () => v.workspace.getConfiguration('resources.git')
const positionSetting = 'commitDetailsPosition'
const activitySettings = ['activityHistoryThreshold', 'activityRetentionMinutes']
const repositoryViewReads = new Set([
  'ready',
  'history',
  'extra',
  'detail',
  'comparisonFiles',
  'treeEntries',
  'treePreview',
  'diff',
  'worktrees',
  'worktreeFiles',
  'stashInventory',
  'pushSources',
])
const detailsPosition = () => ({ type: positionSetting, position: config().get(positionSetting, 'bottom') })
const settingsKey = (loc: Location) => (loc.host || 'local') + ':' + loc.path
export function option<T>(loc: Location, key: string, fallback: T): T {
  const c = config()
  const host = c.get<Record<string, any>>('hostOverrides', {})[loc.host || 'local']
  const specific = c.get<Record<string, any>>('repositoryOverrides', {})[settingsKey(loc)]
  return (
    specific?.[key] ??
    host?.[key] ??
    (loc.host && key === 'scanRepositories' ? fallback : c.get<T>(key, fallback))
  )
}
type Render = (web: v.Webview, root: v.Uri, kind: string) => void
type RepositoryChoice = v.QuickPickItem & { loc?: Location }
type ProfileScan = { version: number; found: Map<string, Location> }
type Tab = {
  p: v.WebviewPanel
  resource?: v.Uri
  pinned: boolean
  scan?: AbortController
  scanRequest?: number
  loc: Location
  repo?: Repository
  ready?: boolean
  followWhenReady?: () => void
  waitingForProfile?: boolean
}
export class Git {
  readonly repos = new Map<string, Repository>()
  readonly tabs = new Set<Tab>()
  readonly runner: Runner
  readonly accounts: Accounts
  readonly tree: RepoTree
  fileDecorations() {
    const badges = new Map<string, v.FileDecoration>()
    const config = v.workspace.getConfiguration()
    if (!config.get('git.decorations.enabled', true)) return badges
    for (const repo of this.repos.values())
      for (const change of repo.state.files) {
        const badge = this.scm.fileBadge(change)
        if (badge && !change.file.endsWith('/')) badges.set(uri(repo.file(change.file)).toString(), badge)
      }
    return badges
  }
  private scm: SCM
  private editors: GitEditors<InitialView>
  private followTimer?: NodeJS.Timeout
  private selection = 0
  private activity?: v.WebviewView
  private readonly dialogs = new Map<v.WebviewPanel | v.WebviewView, GitDialogHost>()
  private account?: v.WebviewPanel
  private detailId = -1
  private status = v.window.createStatusBarItem(v.StatusBarAlignment.Right, 39)
  private nextFetch = new Map<string, number>()
  private updating = new Map<Repository, Promise<void>>()
  private revision = new Map<Repository, string>()
  private known = new Set<string>()
  private profileVersion = 0
  private profileRepos = new Set<Repository>()
  private userUpdates = Promise.resolve()
  private disposed = false
  constructor(
    private ctx: v.ExtensionContext,
    private sessions: Connections,
    private fs: Storage,
    private provider: RemoteFiles,
    private ops: Operations,
    private render: Render,
    private filesChanged: () => void,
    private profiles: Profiles,
    private tabLabels: TabLabels,
    private resources: ResourceCatalog,
  ) {
    const sub = ctx.subscriptions
    gitDialogs.standalone = (prompt, signal) => this.showCommandDialog(prompt, signal)
    this.runner = new Runner(
      (host) => {
        const s = sessions.get(host)
        return {
          runtime: s.runtime,
          helper: s.helper,
          windows: s.windows,
          exe: sshExe,
          args: (...options) => s.args(...options),
        }
      },
      () => this.showActivity(),
      (host) => (host === workspace?.host ? workspace : undefined),
    )
    const configureHistory = () => {
      const c = config()
      this.runner.setActivityRetention(
        c.get<number>('activityHistoryThreshold'),
        c.get<number>('activityRetentionMinutes'),
      )
    }
    configureHistory()
    this.accounts = new Accounts(
      ctx,
      this.runner,
      async (host) => {
        const s = sessions.get(host)
        if (s.workspace) {
          if (!s.workspace.info)
            throw Error(s.workspace.unavailable)
          return JSON.stringify(['vscode-remote', s.workspace.base.authority, s.workspace.info.endpoint])
        }
        const target = s.runtime?.target
        if (target && (target.kind === 'wsl' || !target.owner)) return JSON.stringify(target)
        const parent = target?.kind === 'docker' ? sessions.get(target.owner) : s
        const { stdout } = await promisify(execFile)(sshExe, parent.args('-G'), {
          windowsHide: true,
          timeout: 10000,
        })
        const endpoint = stdout
          .split(/\r?\n/)
          .filter((x) => /^(hostname|port|user|proxyjump|proxycommand|hostkeyalias) /i.test(x))
        return createHash('sha256')
          .update((target ? JSON.stringify(target) : '') + endpoint.join('\n'))
          .digest('hex')
      },
      (loc) => option<string>(loc, 'authorization', 'auto'),
      (loc) => workspace?.host === loc.host || sessions.targets.has(loc.host),
    )
    this.editors = new GitEditors<InitialView>(ctx, (panel, { loc, uri, pinned }, initial) => {
      if (!loc || !this.valid(loc)) {
        panel.title = 'Git'
        this.bind(panel, 'git', async (m) => {
          if (m.type === 'ready') await panel.webview.postMessage({ type: 'unavailable' })
          if (m.type === 'closeTab') panel.dispose()
          if (m.type === 'openRepository') {
            await this.open(await this.target())
            panel.dispose()
          }
        })
        return
      }
      this.bindTab(panel, loc, initial, initial === undefined, uri, pinned)
    })
    this.scm = new SCM(
      ctx,
      () => {
        for (const r of this.repos.values()) if (this.online(r.loc.host)) this.scm.sync(r)
      },
      (loc) => this.selectedRepository(loc),
    )
    profiles.onOpen = () => safely(this.syncProfile())
    this.tree = new RepoTree(
      () => [...new Set([...sessions.aliases, ...resources.repositories.map((x) => x.host).filter(Boolean)])],
      (h) => this.online(h),
      () => {
        const visible = resources.repositoryFilter()
        const nodes = this.recent.filter((x) => x.loc && visible(x.loc))
        const keys = new Set(nodes.map((n) => repoKey(n.loc!)))
        for (const loc of resources.repositories)
          if (!keys.has(repoKey(loc)) && visible(loc)) nodes.push({ loc, host: loc.host })
        return nodes
      },
      this.repos,
      () => resources.visible('git'),
    )
    sub.push(
      resources.subscribe((area) => {
        if (!area || area === 'git') this.tree.refresh()
      }),
    )
    const view = v.window.createTreeView(prefix + 'repos', {
      treeDataProvider: this.tree,
      showCollapseAll: true,
    })
    sub.push(this, this.runner, this.tree, view, this.status)
    this.status.command = prefix + 'activities'
    for (const cmd of [
      'open',
      'init',
      'clone',
      'scan',
      'accounts',
      'activities',
      'settings',
      'connect',
      'pin',
      'forget',
      'options',
      'close',
      'diff',
      'openFile',
      'commitPush',
      'commitSync',
      'amend',
      'refresh',
      'commit',
      'fetch',
      'pull',
      'push',
      'switch',
      'sync',
      'publishBranch',
      ...Object.keys(repositoryMenus),
      'full',
      'stageAll',
      'unstageAll',
      'discardAll',
      'stage',
      'unstage',
      'discard',
      'menu',
    ]) {
      sub.push(
        v.commands.registerCommand(prefix + cmd, async (...args: any[]) => {
          try {
            await this.command(cmd, args)
          } catch (e) {
            report(e)
          }
        }),
      )
    }
    sub.push(
      v.commands.registerCommand(openNativeGit, async (path?: string) => {
        try {
          const peer = workspace
          if (!peer) throw Error(tr('Open a Remote-SSH, WSL or Dev Container folder first.'))
          if (!v.workspace.isTrusted) throw Error(tr('Trust this workspace first'))
          if (typeof path !== 'string' || !this.valid({ host: peer.host, path }))
            throw Error(tr('Select a valid directory'))
          if (!peer.fallback && !(await peer.connect())) throw Error(peer.unavailable)
          await this.open({ host: peer.host, path })
        } catch (e) {
          report(e)
        }
      }),
      v.window.registerWebviewViewProvider(
        prefix + 'activity',
        {
          resolveWebviewView: (view) => {
            this.activity = view
            this.bind(view, 'gitActivity', async (m) => {
              if (m.type === 'activityDetail') this.detailId = m.id
              if (m.type === 'clearActivities' && Array.isArray(m.ids))
                return this.runner.clearActivities(new Set<number>(m.ids))
              if (m.type === 'cancel') this.runner.cancel(m.id)
              if (m.type === 'retry') {
                const row = this.runner.history.find((t) => t.id === m.id)
                if (row?.status === 'Result unknown')
                  await confirm(
                    tr('The previous result is unknown. Verify the remote before retrying.'),
                    row.command,
                    tr('Run Again'),
                  )
                await this.runner.retry(m.id)
                const r = row && this.repos.get(repoKey(row))
                if (r) await this.refresh(r)
              }
              if (m.type === 'copy' || m.type === 'terminal') {
                const row = this.runner.history.find((t) => t.id === m.id)
                if (row)
                  if (m.type === 'copy') await v.env.clipboard.writeText(row.command)
                  else this.ops.terminal(row)
              }
              this.showActivity()
            })
            view.onDidDispose(() => {
              this.activity = undefined
            })
            view.onDidChangeVisibility(() => this.showActivity())
          },
        },
        { webviewOptions: { retainContextWhenHidden: true } },
      ),
      v.window.registerWebviewPanelSerializer('resources.git', {
        deserializeWebviewPanel: async (p, state: any) => {
          const loc = state?.loc
          if (loc && this.valid(loc)) restorePanel(p, () => this.bindTab(p, loc, '', true))
          else p.dispose()
        },
      }),
      v.window.registerWebviewPanelSerializer('resources.gitAccounts', {
        deserializeWebviewPanel: async (p) => restorePanel(p, () => this.accountPanel(p)),
      }),
      sessions.onChange((host) => this.changed(host)),
      v.workspace.onDidGrantWorkspaceTrust(() => {
        safely(this.discover(''))
        safely(this.syncProfile())
      }),
      v.workspace.onDidSaveTextDocument((d) => {
        if (!['resources-ssh', 'file'].includes(d.uri.scheme) && !workspace?.matches(d.uri)) return
        for (const r of this.repos.values())
          if (d.uri.toString().startsWith(uri(r.loc).toString() + '/'))
            safely(this.refresh(r, { full: false, saved: d.uri }))
      }),
      v.workspace.onDidChangeConfiguration((e) => {
        const commitSettings = ['enableSmartCommit', 'suggestSmartCommit', 'smartCommitChanges', 'untrackedChanges']
        for (const r of this.repos.values()) {
          if (!commitSettings.some((key) => e.affectsConfiguration('git.' + key, uri(r.loc)))) continue
          r.state.smartCommit = smartCommitSettings(r)
          this.post(r, { type: 'state', state: r.state })
        }
        const changed = (key: string) => e.affectsConfiguration(prefix + key)
        const historyChanged = activitySettings.some(changed)
        if (historyChanged) configureHistory()
        if (changed(positionSetting)) {
          for (const tab of this.tabs) if (tab.ready) void tab.p.webview.postMessage(detailsPosition())
        }
        if (historyChanged || changed(positionSetting) || changed('excludedRefs')) {
          // View and history preferences must not trigger discovery or reschedule fetches.
          if (
            !Object.keys(config()).some(
              (k) => k !== positionSetting && k !== 'excludedRefs' && !activitySettings.includes(k) && changed(k),
            )
          ) {
            if (changed('excludedRefs')) {
              for (const r of this.repos.values()) {
                if (this.online(r.loc.host)) safely(this.refresh(r))
              }
            }
            return
          }
        }
        if (e.affectsConfiguration('resources.git')) {
          for (const host of ['', ...sessions.online().map((s) => s.host)]) safely(this.discover(host))
          if (
            ['autoRepositoryDetection', 'scanMaxDepth', 'ignoredFolders', 'hostOverrides', 'repositoryOverrides']
              .some(changed)
          )
            safely(this.syncProfile())
          for (const r of this.repos.values()) {
            this.schedule(r)
            if (this.online(r.loc.host)) safely(this.refresh(r))
          }
          this.sendAccounts()
          safely(this.syncWorkspace())
        }
      }),
    )
    let beat = 0
    const timer = setInterval(() => {
      beat++
      if (beat % 20 === 0) this.runner.pruneActivities()
      for (const r of this.repos.values()) {
        if (!this.online(r.loc.host)) continue
        const draft = this.scm.input(r)?.value
        if (draft !== undefined && draft !== r.state.draft) {
          r.state.draft = draft
          this.post(r, { type: 'draft', draft })
        }
        if (beat % 20 === 0 && !this.updating.has(r))
          this.refresh(r, { full: beat % 120 === 0 }).catch((e) =>
            this.post(r, { type: 'error', message: message(e) }),
          )
        if (Date.now() >= (this.nextFetch.get(r.key) ?? Infinity)) {
          this.schedule(r)
          void this.autoFetch(r)
        }
      }
      if (beat % 4 === 0 && this.runner.history.some((x) => !x.ended)) this.showActivity()
    }, 500)
    sub.push({ dispose: () => clearInterval(timer) })
    if (workspace)
      sub.push(
        workspace.onDidChangeHelper(() => {
          if (!workspace?.fallback) return
          for (const tab of this.tabs)
            if (tab.ready && !tab.repo && tab.loc.host === workspace.host)
              void tab.p.webview.postMessage({ type: 'unavailable', loc: tab.loc, message: workspace.unavailable })
        }),
        workspace.onEvent((e) => {
          if (e.type === 'repos') safely(this.syncWorkspace())
          if (e.type === 'selectedRepository' && workspace?.info?.repos.some((r) => r.path === e.path))
            this.selectedRepository({ host: workspace.host, path: e.path })
        }),
      )
    safely(this.discover(''))
  }
  private workspaceRoots = new Set<string>()
  async syncWorkspace() {
    const peer = workspace
    if (!peer?.info || !v.workspace.isTrusted || this.disposed) return
    const roots = peer.info.repos.map((x) => ({ host: peer.host, path: x.path }))
    for (const loc of peer.roots) {
      if (
        !roots.some((r) => r.path === loc.path) &&
        (await this.fs.existing(child(loc, '.git')).catch(() => undefined))
      )
        roots.push(loc)
    }
    for (const r of this.repos.values())
      if (r.loc.host === peer.host) {
        this.scm.sync(r)
      }
    const previous = this.workspaceRoots
    this.workspaceRoots = new Set(
      roots.filter((loc) => option(loc, 'autoRepositoryDetection', true)).map(repoKey),
    )
    for (const loc of roots) {
      if (previous.has(repoKey(loc)) || !option(loc, 'autoRepositoryDetection', true)) continue
      await this.runner.withActivitySource('background', () => this.load(loc)).catch(report)
    }
    this.tree.refresh()
    this.sendAccounts()
  }
  dispose() {
    clearTimeout(this.followTimer)
    this.selection++
    this.disposed = true
    gitDialogs.standalone = undefined
    for (const host of this.dialogs.values()) host.dispose()
    this.dialogs.clear()
    this.profiles.onOpen = undefined
  }
  online(host: string) {
    if (host === workspace?.host) return !!workspace.info
    return !host || !!this.sessions.all.get(host)?.online
  }
  valid(loc: Location) {
    return (
      typeof loc.host === 'string' &&
      typeof loc.path === 'string' &&
      !loc.path.includes('\0') &&
      paths(loc).isAbsolute(loc.path)
    )
  }
  get recent() {
    return this.ctx.globalState.get<Node[]>('git.recent', [])
  }
  private remember(loc: Location, mode: 'pin' | 'forget' | 'open' | 'scan' = 'open') {
    const pending = this.userUpdates.then(() => this.rememberOne(loc, mode))
    this.userUpdates = pending.catch(() => {})
    return pending
  }
  private async rememberOne(loc: Location, mode: 'pin' | 'forget' | 'open' | 'scan') {
    const old = this.recent.find((x) => repoKey(x.loc!) === repoKey(loc))
    if (mode === 'scan' && old) return
    const list = this.recent.filter((x) => x !== old && repoKey(x.loc!) !== repoKey(loc))
    if (mode !== 'forget')
      list.unshift({
        host: loc.host,
        loc: { host: loc.host, path: loc.path },
        pin: mode === 'pin' ? !old?.pin : old?.pin,
      })
    await this.ctx.globalState.update('git.recent', list)
    this.resources.changed('git')
  }
  private changed(host: string) {
    this.tree.refresh()
    if (!host) return
    const online = this.online(host)
    if (online === this.known.has(host)) return
    if (online) {
      this.known.add(host)
      safely(this.discover(host))
      if (this.profiles.opened) safely(this.syncProfile())
      for (const r of this.repos.values()) if (r.loc.host === host) safely(this.refresh(r))
      for (const tab of this.tabs)
        if (tab.ready && tab.loc.host === host && !tab.repo) safely(this.attach(tab))
    } else {
      this.known.delete(host)
      for (const tab of this.tabs) if (tab.loc.host === host) tab.scan?.abort()
      this.runner.disconnect(host)
      for (const r of this.repos.values())
        if (r.loc.host === host) {
          this.scm.close(r)
          this.post(r, { type: 'offline', loc: r.loc })
        }
    }
  }
  private async discover(host: string) {
    const base = { host, path: host ? this.sessions.get(host).home : homedir() }
    if (!v.workspace.isTrusted || !option(base, 'autoRepositoryDetection', true)) return
    for (const root of option<string[]>(base, 'scanRepositories', [])) {
      const loc = { host, path: root.replace(/^~(?=\/|$)/, () => base.path) }
      if (this.valid(loc)) await this.scan(loc)
    }
  }
  private async syncProfile() {
    const profile = this.profiles.opened
    if (!profile || !v.workspace.isTrusted) return
    const scan: ProfileScan = { version: ++this.profileVersion, found: new Map() }
    const current = () => !this.disposed && scan.version === this.profileVersion
    for (const loc of this.profiles.repositories(profile.id)) {
      if (this.valid(loc)) scan.found.set(repoKey(loc), loc)
    }
    for (const root of profile.discover === false ? [] : profile.roots) {
      if (!current()) return
      if (!this.valid(root) || !this.online(root.host)) continue
      await this.scan(root, 0, new Set(), scan).catch(() => {})
    }
    if (!current()) return
    // Only retire registrations we created. Open tabs, drafts, and user tasks
    // must survive switching or editing a profile.
    for (const r of this.profileRepos) {
      if (scan.found.has(r.key) || this.workspaceRoots.has(r.key)) continue
      if ([...this.tabs].some((t) => t.repo === r) || this.scm.input(r)?.value || r.state.draft) continue
      if (this.runner.history.some((t) => !t.ended && !t.background && repoKey(t) === r.key)) continue
      this.close(r.loc)
    }
    for (const [key, loc] of scan.found) {
      if (!current()) return
      if (!this.online(loc.host)) continue
      try {
        await this.load(loc, scan.version)
        if (!current()) return
        for (const tab of this.tabs)
          if (tab.ready && tab.waitingForProfile && repoKey(tab.loc) === key) await this.attach(tab)
      } catch (error) {
        // A saved drive or checkout can be missing. Keep scanning its siblings.
        if (current() && !(error instanceof v.CancellationError))
          console.warn('Resources Git', loc.path, message(error))
      }
    }
  }
  async scan(loc: Location, depth = 0, seen = new Set<string>(), profile?: ProfileScan) {
    if (this.disposed || seen.has(repoKey(loc))) return
    // Repository discovery only needs directory access, even while Git is offline.
    if (!this.online(loc.host) && !(workspace?.fallback && loc.host === workspace.host)) return
    if (profile && (profile.version !== this.profileVersion || !option(loc, 'autoRepositoryDetection', true)))
      return
    seen.add(repoKey(loc))
    const leaf = depth >= Math.min(12, option(loc, 'scanMaxDepth', 1))
    const entries = leaf ? [] : await this.fs.list(loc)
    if (leaf ? await this.fs.existing(child(loc, '.git')) : entries.some((e) => e.name === '.git')) {
      if (profile) profile.found.set(repoKey(loc), { host: loc.host, path: loc.path })
      else await this.remember(loc, 'scan')
    }
    if (leaf) return
    const ignored = new Set(option<string[]>(loc, 'ignoredFolders', ['.git', 'node_modules', '.venv']))
    for (const item of entries) {
      if (profile && profile.version !== this.profileVersion) return
      if (item.directory && !item.link && item.name !== '.git' && !ignored.has(item.name))
        await this.scan(item, depth + 1, seen, profile).catch(() => {})
    }
  }
  private async target(host?: string): Promise<Location> {
    if (host === undefined) {
      const list = [
        { label: tr('Local'), host: '' },
        ...this.sessions.online().map((s) => ({ label: s.host, host: s.host })),
      ]
      const answer = await v.window.showQuickPick(list, {
        title: tr('Select the local computer or a connected server'),
      })
      if (!answer) throw new v.CancellationError()
      host = answer.host
    }
    if (host) {
      const home = this.sessions.get(host).home
      const folder = await ask(tr('Enter an absolute directory path on {0}', host), home)
      const loc = { host, path: folder.replace(/^~(?=\/|$)/, () => home) }
      if (!this.valid(loc)) throw Error(tr('Enter an absolute path'))
      return loc
    }
    const folder = await v.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      defaultUri: v.Uri.file(homedir()),
    })
    if (!folder?.length) throw new v.CancellationError()
    return { host: '', path: folder[0].fsPath }
  }
  private async options(loc: Location) {
    const current = { ...config().get<Record<string, any>>('repositoryOverrides', {}) }
    const choose = async (title: string, choices: Record<string, string>) => {
      const item = await v.window.showQuickPick(
        Object.entries(choices).map(([value, label]) => ({ value, label })),
        { title, ignoreFocusOut: true },
      )
      if (!item) throw new v.CancellationError()
      return item.value
    }
    const field = await choose(tr('Repository Settings · {0}', loc.path), {
      autoFetch: tr('Auto Fetch'),
      fetchInterval: tr('Fetch interval (minutes)'),
      stallSeconds: tr('No output warning (seconds)'),
      authorization: tr('Default authentication'),
      reset: tr('Reset to Global Settings'),
    })
    const key = settingsKey(loc)
    if (field === 'reset') delete current[key]
    else {
      const value =
        field === 'autoFetch'
          ? await choose(tr('Auto Fetch'), {
              periodic: tr('Periodically'),
              open: tr('When opening the repository'),
              manual: tr('Manual only'),
            })
          : field === 'authorization'
            ? await choose(tr('Default authentication'), {
                auto: tr('Auto'),
                local: tr('Prefer local credentials'),
                server: tr('Use Git configuration on the target'),
                ...Object.fromEntries(
                  this.accounts.tokens.map((t) => ['token:' + t.id, t.name + ' · HTTPS']),
                ),
              })
            : Number(
                await ask(
                  field === 'stallSeconds'
                    ? tr('No output warning (seconds)')
                    : tr('Fetch interval (minutes)'),
                ),
              )
      if (typeof value === 'number' && (!Number.isInteger(value) || value < 1))
        throw Error(tr('Enter a positive integer'))
      current[key] = { ...current[key], [field]: value }
    }
    await config().update('repositoryOverrides', current, v.ConfigurationTarget.Global)
  }
  private async command(cmd: string, args: any[]) {
    const x = args[0]
    if (cmd === 'accounts') return this.accountPanel()
    if (cmd === 'activities') return v.commands.executeCommand(prefix + 'activity.focus')
    if (cmd === 'settings')
      return v.commands.executeCommand('workbench.action.openSettings', 'resources.git')
    if (cmd === 'connect') {
      if (workspace?.fallback && x.host === workspace.host) return workspace.ensureHelper(true)
      return this.sessions.connect(x.host)
    }
    if (cmd === 'full') {
      // Native SCM can own a repository that Resources has never opened.
      const root = x instanceof v.Uri ? x : x?.rootUri
      const loc = root instanceof v.Uri ? this.provider.locate(root) : x?.loc
      if (loc) return this.open(loc)
    }
    if (cmd === 'open' && args[1] === 'sidebar' && x?.loc && this.online(x.loc.host))
      return this.followRepository(x.loc, ++this.selection, true)
    if (cmd === 'open')
      return this.open(x instanceof v.Uri ? this.provider.locate(x) : x?.loc || (await this.target(x?.host)))
    if (cmd === 'scan') {
      const loc = await this.target(x?.host)
      if (workspace?.fallback && loc.host === workspace.host) void workspace.ensureHelper(true)
      return this.scan(loc)
    }
    if (cmd === 'init' || cmd === 'clone') {
      const base = await this.target()
      if (workspace?.fallback && base.host === workspace.host && !(await workspace.ensureHelper(true))) return
      if (cmd === 'init') {
        await this.runner.run(base, ['init'], { write: true })
        return this.open(base)
      }
      const url = await ask(tr('Repository URL')),
        name = await ask(
          tr('Clone into subfolder'),
          url
            .split(/[/:]/)
            .pop()
            ?.replace(/\.git$/, ''),
        )
      checkedURL(url)
      const loc = child(base, name)
      await this.runner.run(base, ['clone', '--progress', '--', url, name], {
        write: true,
        login: async (signal) =>
          this.accounts.login(
            await this.accounts.authorize(loc, 'origin', url, false, signal),
            false,
            signal,
          ),
      })
      return this.open(loc)
    }
    if (cmd === 'options') return this.options(x.loc)
    if (cmd === 'pin' || cmd === 'forget') {
      if (cmd === 'forget') {
        this.close(x.loc)
        await this.profiles.trackRepository(x.loc, false)
      }
      return this.remember(x.loc, cmd)
    }
    const r = x?.loc
      ? this.repos.get(repoKey(x.loc))
      : typeof x === 'string'
        ? this.repos.get(x)
        : this.scm.find(x)
    if (!r) throw Error(tr('Open a Resources repository first'))
    if (cmd === 'full') return this.open(r.loc)
    if (cmd === 'close') {
      this.close(r.loc)
      return this.profiles.trackRepository(r.loc, false)
    }
    if (cmd === 'diff') return this.scm.diff(r, x?.change ?? args[1])
    if (cmd === 'openFile') {
      for (const row of args) {
        if (
          row?.repo !== r ||
          !row.change ||
          row.change.kind === 'D' ||
          row.contextValue === 'nestedRepository'
        )
          continue
        await v.commands.executeCommand('vscode.open', uri(r.file(row.change.file)), { preview: false })
      }
      return
    }
    if (cmd === 'refresh') return this.refresh(r, { source: 'user' })
    const files = args
      .flatMap((item) => item?.resourceStates || [item])
      .filter((row) => row.repo === r && row.contextValue !== 'nestedRepository')
      .map((row) => row.change)
    if (cmd === 'stageAll' || cmd === 'unstageAll' || cmd === 'discardAll') cmd = cmd.slice(0, -3)
    const after = cmd === 'commitPush' ? 'push' : cmd === 'commitSync' ? 'sync' : undefined
    const run = () => this.action(r, { id: after ? 'commit' : cmd, after, files, fromSCM: true })
    const tab = [...this.tabs].find((t) => t.repo === r && t.p.active)
    const dialog = tab && this.dialogs.get(tab.p)
    return dialog ? gitDialogs.run(dialog.present, run) : run()
  }
  private schedule(r: Repository) {
    this.nextFetch.set(
      r.key,
      option<string>(r.loc, 'autoFetch', 'periodic') === 'periodic'
        ? Date.now() + Math.max(1, option(r.loc, 'fetchInterval', 5)) * 60000
        : Infinity,
    )
  }
  private async autoFetch(r: Repository) {
    if (workspace?.native(r.loc)?.autoFetch) return
    const remote = remoteOf(r)
    if (
      !remote ||
      !this.accounts.bindings.some((b) => !b.push && repoKey(b) === r.key && b.remote === remote)
    )
      return
    try {
      await this.accounts.network(r, 'fetch', remote, [], true)
      await this.refresh(r)
    } catch (e) {
      this.post(r, { type: 'error', message: message(e) })
    }
  }
  async load(loc: Location, profileVersion?: number) {
    if (!v.workspace.isTrusted) throw Error(tr('Trust this workspace first'))
    if (workspace?.host === loc.host && !workspace.info)
      throw Error(workspace.unavailable)
    if (!this.valid(loc) || !this.online(loc.host)) throw Error(tr('Connect to the server first'))
    const active = this.repos.get(repoKey(loc))
    if (active) return active
    const r = await Repository.open(this.runner, loc, () => option(loc, 'stallSeconds', 30), {
      background: profileVersion !== undefined,
    })
    // A saved checkout may have disappeared, leaving a different repo above it.
    if (
      this.disposed ||
      (profileVersion !== undefined && (profileVersion !== this.profileVersion || r.key !== repoKey(loc)))
    )
      throw new v.CancellationError()
    const existing = this.repos.get(r.key)
    if (existing) return existing
    this.repos.set(r.key, r)
    if (profileVersion !== undefined) this.profileRepos.add(r)
    try {
      // Try once per newly loaded checkout, before refresh can register our SCM.
      // Rescans and status updates must not reopen a provider the user closed.
      await this.scm.preferNative(r)
      if (this.repos.get(r.key) !== r) throw new v.CancellationError()
      await this.refresh(r)
      if (this.repos.get(r.key) !== r) throw new v.CancellationError()
      await this.remember(r.loc, profileVersion === undefined ? 'open' : 'scan')
      this.schedule(r)
      if (option<string>(r.loc, 'autoFetch', 'periodic') !== 'manual') void this.autoFetch(r)
      return r
    } catch (e) {
      if (this.repos.get(r.key) === r) this.close(r.loc)
      throw e
    }
  }
  async relocate(from: Location, to: Location) {
    await this.userUpdates
    const recent = this.recent
    const next = recent.map((node) => (node.loc ? { ...node, loc: relocated(node.loc, from, to) } : node))
    if (next.some((entry, i) => entry.loc !== recent[i].loc)) {
      await this.ctx.globalState.update('git.recent', next)
      this.resources.changed('git')
    }
    for (const repo of [...this.repos.values()]) {
      const loc = relocated(repo.loc, from, to)
      if (loc === repo.loc) continue
      const tabs = [...this.tabs].filter((t) => t.repo === repo)
      const tracked = this.profileRepos.has(repo)
      const draft = this.scm.input(repo)?.value ?? repo.state.draft
      for (const tab of tabs) {
        tab.scan?.abort()
        tab.ready = false
        tab.repo = undefined
        tab.loc = loc
        if (tab.resource) safely(this.editors.remember(tab.resource, loc, tab.pinned))
        this.tabLabels.update(tab.p, loc)
      }
      this.close(repo.loc)
      try {
        const moved = await this.load(loc)
        if (tracked) this.profileRepos.add(moved)
        const input = this.scm.input(moved)
        if (input && draft) input.value = draft
      } catch (error) {
        report(error)
      }
      for (const tab of tabs)
        if (this.tabs.has(tab) && tab.loc === loc)
          await tab.p.webview.postMessage({ type: 'repositoryChanged', loc })
    }
  }
  close(loc: Location) {
    const key = repoKey(loc),
      r = this.repos.get(key)
    if (!r) return
    for (const task of this.runner.history)
      if (!task.ended && repoKey(task) === key && (task.background || !task.started))
        this.runner.cancel(task.id)
    this.repos.delete(key)
    this.profileRepos.delete(r)
    this.nextFetch.delete(key)
    this.scm.close(r)
    this.revision.delete(r)
    for (const tab of this.tabs) if (tab.repo === r) tab.p.dispose()
    this.tree.refresh()
    this.sendAccounts()
  }
  async refresh(
    r: Repository,
    {
      full = true,
      saved,
      source = 'background',
    }: {
      full?: boolean
      saved?: v.Uri
      source?: ActivitySource
    } = {},
  ) {
    const pending = this.updating.get(r)
    if (pending) {
      await pending
      if (!full && !saved) return
    }
    const current = () => this.repos.get(r.key) === r && this.online(r.loc.host)
    if (!current()) return
    const update = this.runner.withActivitySource(source, async () => {
      if (full) r.state.excludedRefs = refPatterns(option(r.loc, 'excludedRefs', defaultExcludedRefs))
      await r.refresh(full)
      if (!current()) return
      r.state.smartCommit = smartCommitSettings(r)
      if (full || r.state.files.some((f) => f.area === 'conflicts') || r.state.operation) {
        const entries = await this.fs.list(r.dir)
        const markers = [
          ['rebase-merge', 'rebase'],
          ['rebase-apply', 'rebase'],
          ['MERGE_HEAD', 'merge'],
          ['CHERRY_PICK_HEAD', 'cherry-pick'],
          ['REVERT_HEAD', 'revert'],
        ]
        r.state.operation = markers.find(([name]) => entries.some((e) => e.name === name))?.[1] || ''
      }
      if (full || !r.state.account) {
        const access: Record<string, { fetch: string; push: string }> = Object.create(null)
        for (const remote of r.state.remotes) {
          access[remote] = {
            fetch: await this.accounts.describe(r, remote),
            push: await this.accounts.describe(r, remote, true),
          }
        }
        this.access.set(r, access)
        r.state.account = access[remoteOf(r)]?.fetch || tr('Account')
      }
      // The repository can close during the directory or account reads above.
      // Do not recreate its SCM provider when the pending refresh finishes.
      if (!current()) return
      const rev = JSON.stringify({ ...r.state, draft: '' })
      if (full || this.revision.get(r) !== rev) {
        this.revision.set(r, rev)
        this.scm.sync(r)
        this.tree.refresh()
        r.state.draft = this.scm.input(r)?.value ?? r.state.draft
        this.post(r, { type: 'state', state: r.state })
        this.sendAccounts()
      } else if (saved) {
        const change = r.state.files.find(
          (f) =>
            f.area === 'changes' && !f.file.endsWith('/') && uri(r.file(f.file)).toString() === saved.toString(),
        )
        if (change) this.post(r, { type: 'saved', file: change.file })
      }
    })
    this.updating.set(r, update)
    try {
      await update
    } finally {
      if (this.updating.get(r) === update) this.updating.delete(r)
    }
  }

  private async showCommandDialog(prompt: GitPrompt, signal?: AbortSignal) {
    // SCM and palette commands may have no editor. Only reveal Git Activity when a decision is needed.
    await v.commands.executeCommand(prefix + 'activity.focus')
    return this.activity && this.dialogs.get(this.activity)?.present(prompt, signal)
  }

  private bind(panel: v.WebviewPanel | v.WebviewView, kind: string, handler: (m: any) => Promise<unknown>) {
    const web = panel.webview
    const dialogs = new GitDialogHost(web)
    this.dialogs.set(panel, dialogs)
    panel.onDidDispose(() => {
      dialogs.dispose()
      this.dialogs.delete(panel)
    })
    web.onDidReceiveMessage(async (m) => {
      try {
        if (dialogs.receive(m)) return
        if (m.type === 'ready')
          await web.postMessage({ type: 'layout', layout: this.ctx.globalState.get('git.layout', {}) })
        if (m.type === 'layout') {
          if (
            typeof m.id === 'string' &&
            /^[a-zA-Z]{1,30}$/.test(m.id) &&
            typeof m.value === 'number' &&
            m.value >= 0 &&
            m.value <= 1
          )
            await this.ctx.globalState.update('git.layout', {
              ...this.ctx.globalState.get<object>('git.layout', {}),
              [m.id]: m.value,
              ...(typeof m.restore === 'number' && m.restore > 0 && m.restore < 1
                ? { [m.id + 'Open']: m.restore }
                : {}),
            })
          return
        }
        if (kind === 'git' && repositoryViewReads.has(m.type))
          await this.runner.withActivitySource('browse', () => handler(m))
        else await gitDialogs.run(dialogs.present, () => handler(m))
      } catch (e) {
        if (!(e instanceof v.CancellationError))
          void web.postMessage({ type: 'error', message: clean(message(e)), request: m.request })
      }
    })
    this.render(web, this.ctx.extensionUri, kind)
  }
  private showActivity() {
    if (this.disposed) return
    const tasks = this.runner.history,
      active = tasks.filter((x) => !x.ended)
    const warning =
      active.some((x) => Date.now() - x.last > x.stall * 1000 && x.status === 'Running') ||
      tasks.slice(0, 15).some((x) => x.status === 'Failed' || x.status === 'Result unknown')
    if (active.length || warning) {
      this.status.text = (warning ? '$(warning)' : '$(sync~spin)') + ' Git ' + active.length
      this.status.tooltip = warning
        ? tr('Git Activity · {0} active, attention required', active.length)
        : tr('Git Activity · {0} active', active.length)
      this.status.show()
    } else this.status.hide()
    if (this.activity?.visible)
      void this.activity.webview.postMessage({
        type: 'activities',
        tasks: tasks.map((t) => (t.id === this.detailId ? t : { ...t, output: '' })),
      })
  }
  private access = new WeakMap<Repository, Record<string, { fetch: string; push: string }>>()
  private async changePolicy(m: { target: string; key: string; value: string }) {
    if (!['global', 'hosts', 'repos'].includes(m.target)) throw Error(tr('Invalid content'))
    const valid = ['auto', 'server', 'local', ...this.accounts.tokens.map((t) => 'token:' + t.id)]
    if (!(m.value === '' && m.target !== 'global') && !valid.includes(m.value))
      throw Error(tr('Invalid content'))
    if (m.target === 'global') return config().update('authorization', m.value, v.ConfigurationTarget.Global)
    const byHost = m.target === 'hosts'
    const name = byHost ? 'hostOverrides' : 'repositoryOverrides'
    const current = { ...config().get<Record<string, any>>(name, {}) }
    if (byHost && m.key !== 'local' && !this.sessions.aliases.includes(m.key))
      throw Error(tr('Invalid host alias'))
    const repo = this.repos.get(m.key)
    if (!byHost && !repo) throw Error(tr('Open a repository first'))
    const key = byHost ? m.key : settingsKey(repo!.loc)
    const entry = { ...current[key] }
    if (m.value) entry.authorization = m.value
    else delete entry.authorization
    if (Object.keys(entry).length)
      Object.defineProperty(current, key, { value: entry, enumerable: true, configurable: true })
    else delete current[key]
    await config().update(name, current, v.ConfigurationTarget.Global)
  }
  private sendAccounts() {
    if (!this.account) return
    const c = config()
    const hostPolicies = c.get<Record<string, any>>('hostOverrides', {})
    const repoPolicies = c.get<Record<string, any>>('repositoryOverrides', {})
    const data: AccountData = {
      defaults: {
        global: c.get('authorization', 'auto'),
        hosts: Object.fromEntries(
          ['local', ...this.sessions.aliases].map((h) => [h, hostPolicies[h]?.authorization ?? '']),
        ),
        repos: Object.fromEntries(
          [...this.repos.values()].map((r) => [r.key, repoPolicies[settingsKey(r.loc)]?.authorization ?? '']),
        ),
      },
      sources: this.accounts.sources,
      bindings: this.accounts.bindings,
      repos: [...this.repos.values()].map((r) => ({
        ...r.loc,
        key: r.key,
        workspace: r.loc.host === workspace?.host,
        nativeFetch: workspace?.native(r.loc)?.autoFetch,
        access: this.access.get(r),
        identity: r.state.identity,
        remotes: r.state.remotes,
      })),
    }
    void this.account.webview.postMessage({ type: 'accounts', data })
  }
  private accountPanel(existing?: v.WebviewPanel) {
    if (!existing && this.account) {
      this.account.reveal()
      this.sendAccounts()
      return
    }
    const panel = (this.account =
      existing ||
      v.window.createWebviewPanel(
        'resources.gitAccounts',
        tr('Git · Accounts and Access'),
        v.ViewColumn.Active,
        {
          enableScripts: true,
          retainContextWhenHidden: true,
        },
      ))
    panel.onDidDispose(() => {
      if (this.account === panel) this.account = undefined
    })
    this.bind(panel, 'gitAccounts', async (m) => {
      if (m.type === 'discoverAccounts') {
        const discovery = await discoverAccounts()
        return panel.webview.postMessage({ type: 'accountDiscovery', discovery, request: m.request })
      }
      if (m.type === 'setupAccount' && (m.provider === 'agent' || m.provider === 'gcm')) {
        setupLocal(m.provider)
        return
      }
      if (m.type === 'addAccount') {
        try {
          await this.accounts.add(m.provider, m.account)
          this.sendAccounts()
          await panel.webview.postMessage({ type: 'accountAdded' })
        } finally {
          await panel.webview.postMessage({ type: 'accountDone' })
        }
      }
      if (m.type === 'moveAccount') await this.accounts.move(m.id, m.to)
      if (m.type === 'token') await this.accounts.saveToken(m.id)
      if (m.type === 'policy') await this.changePolicy(m)
      if (m.type === 'remove') await this.accounts.remove(m.id)
      if (m.type === 'revoke') await this.accounts.revoke(m.scope)
      if (m.type === 'settings') await this.command('settings', [])
      if (m.type === 'open') await this.command('open', [])
      if (m.key && m.type !== 'policy') {
        const r = this.repos.get(m.key)
        if (!r) throw Error(tr('Open a repository first'))
        if (m.type === 'identity') await this.action(r, { id: 'identity' })
        if (m.type === 'select' || m.type === 'test') {
          if (!r.state.remotes.includes(m.remote)) throw Error(tr('Choose a remote'))
          const url = await this.accounts.url(r, m.remote, m.push === true)
          if (m.type === 'select')
            await this.accounts.authorize(
              r.loc,
              m.remote,
              url,
              true,
              undefined,
              m.push === true && checkedURL(url) !== 'file',
            )
          else {
            await this.accounts.network(r, 'test', m.remote)
            void v.window.showInformationMessage(tr('Successfully connected to {0}', m.remote))
          }
        }
      }
      if (m.type !== 'ready')
        for (const r of this.repos.values()) if (this.online(r.loc.host)) safely(this.refresh(r))
      this.sendAccounts()
    })
  }
  private post(r: Repository, m: any) {
    for (const t of this.tabs) if (t.ready && t.repo === r) void t.p.webview.postMessage(m)
  }
  private async keepOpen(r: Repository) {
    this.profileRepos.delete(r)
    await this.profiles.trackRepository(r.loc, true)
  }
  private async togglePin(tab: Tab) {
    if (!tab.p.active || !this.tabs.has(tab)) return
    // Pinning locks the repository and protects a preview from replacement. Unpinning only
    // resumes following future selections. Never close, recreate or refocus the editor here.
    clearTimeout(this.followTimer)
    this.selection++
    const pinned = !tab.pinned
    tab.pinned = pinned
    this.tabLabels.pin(tab.p, pinned)
    void tab.p.webview.postMessage({ type: 'pinState', pinned })
    if (tab.resource) safely(this.editors.remember(tab.resource, tab.loc, pinned))
    if (pinned && tab.resource && this.editors.isActivePreview(tab.resource))
      await v.commands.executeCommand('workbench.action.keepEditor')
  }
  private selectedRepository(loc: Location) {
    clearTimeout(this.followTimer)
    const selection = ++this.selection
    const active = v.window.tabGroups.activeTabGroup.activeTab
    this.followTimer = setTimeout(() => {
      if (active === v.window.tabGroups.activeTabGroup.activeTab) safely(this.followRepository(loc, selection))
    }, 120)
  }
  private async followRepository(loc: Location, selection: number, explicit = false) {
    if (this.disposed || selection !== this.selection || !v.workspace.isTrusted || !this.online(loc.host))
      return
    const group = v.window.tabGroups.activeTabGroup
    const active = group.activeTab
    const current = () =>
      selection === this.selection &&
      !this.disposed &&
      group.viewColumn === v.window.tabGroups.activeTabGroup.viewColumn &&
      active === v.window.tabGroups.activeTabGroup.activeTab
    // Route by the active editor, never by whether the destination is already open elsewhere.
    const git = [...this.tabs].find((t) => t.p.visible && t.p.viewColumn === group.viewColumn)
    if (git && !git.pinned) {
      const following = () => current() && git.p.visible && !git.pinned
      if (git.ready) return this.switchRepository(git, loc, following, explicit)
      // A selection may arrive while the webview is mounting. Keep only the most recent one.
      git.followWhenReady = () => {
        if (following()) safely(this.switchRepository(git, loc, following, explicit))
      }
      return
    }
    if (!explicit) {
      if (!config().get('autoOpenPreview', true)) return
      if (!v.workspace.getConfiguration('workbench.editor').get('enablePreview', true)) return
    }
    const r = await this.load(loc)
    if (!current()) return
    if (explicit) await this.keepOpen(r)
    if (current()) await this.editors.open(r.loc, '', { column: group.viewColumn, current })
  }
  async open(loc: Location, initial: InitialView = '') {
    this.selection++
    if (!this.valid(loc)) throw Error(tr('Select a valid directory'))
    if (workspace?.fallback && workspace.host === loc.host) {
      void workspace.ensureHelper(true)
      // The built-in Git command accepts a path on its own extension host.
      // Keep the Resources tab so it can attach when the helper becomes ready.
      if (v.workspace.getConfiguration('git', uri(loc)).get('enabled', true)) {
        const path = loc.path.replace(/^\/([a-z]:\/)/i, '$1')
        safely(Promise.resolve(v.commands.executeCommand('git.openRepository', path)))
        safely(Promise.resolve(v.commands.executeCommand('workbench.view.scm')))
      }
    }
    const r = this.online(loc.host) ? await this.load(loc) : undefined
    if (r) await this.keepOpen(r)
    const tab = [...this.tabs].find((x) => repoKey(x.loc) === (r?.key || repoKey(loc)))
    if (tab) {
      tab.p.reveal()
      if (r && tab.ready && tab.waitingForProfile) await this.attach(tab)
      if (initial) await tab.p.webview.postMessage(typeof initial === 'string' ? { type: initial } : initial)
      return
    }
    await this.editors.open(r?.loc || loc, initial)
  }
  private repositoryChoices(current: Location): RepositoryChoice[] {
    const choices = new Map<string, RepositoryChoice>()
    const currentKey = repoKey(current)
    const visible = this.resources.repositoryFilter()
    const add = (loc: Location, pinned = false) => {
      if (!this.valid(loc) || !this.online(loc.host)) return
      const key = repoKey(loc)
      if (choices.has(key) || (key !== currentKey && !visible(loc))) return
      choices.set(key, {
        label: basename(loc),
        description: loc.host || tr('Local'),
        detail: loc.path,
        iconPath: new v.ThemeIcon(key === currentKey ? 'check' : pinned ? 'star-full' : 'repo'),
        loc,
      })
    }
    add(current)
    const recent = this.recent
    for (const item of recent) if (item.pin && item.loc) add(item.loc, true)
    for (const r of this.repos.values()) add(r.loc)
    for (const loc of this.scm.localRoots()) add(loc)
    for (const item of recent) if (item.loc) add(item.loc)
    for (const loc of this.resources.repositories) add(loc)
    return [
      ...choices.values(),
      { label: tr('Open Repository') + '…', iconPath: new v.ThemeIcon('folder-open') },
    ]
  }
  private async pickRepository(tab: Tab) {
    const item = await v.window.showQuickPick(this.repositoryChoices(tab.loc), {
      title: tr('Switch Repository'),
      matchOnDescription: true,
      matchOnDetail: true,
    })
    if (!item || !this.tabs.has(tab)) return
    await this.switchRepository(tab, item.loc ?? (await this.target()))
  }
  private async switchRepository(tab: Tab, loc: Location, current = () => true, explicit = true) {
    const previous = tab.loc
    if (!this.tabs.has(tab) || repoKey(previous) === repoKey(loc)) return
    if (workspace?.fallback && workspace.host === loc.host && !(await workspace.ensureHelper(true))) return
    // Resolve the new root before disturbing the current view or its draft.
    const r = await this.load(loc)
    if (!current() || !this.tabs.has(tab) || !tab.ready || tab.loc !== previous || r.key === repoKey(previous))
      return
    // A transient SCM selection must not add every previewed repository to the profile.
    if (explicit) await this.keepOpen(r)
    if (!current() || !this.tabs.has(tab) || tab.loc !== previous) return
    tab.ready = false
    tab.scan?.abort()
    tab.repo = undefined
    tab.loc = r.loc
    if (tab.resource) safely(this.editors.remember(tab.resource, r.loc, tab.pinned))
    this.tabLabels.update(tab.p, r.loc)
    await tab.p.webview.postMessage({ type: 'repositoryChanged', loc: r.loc })
  }
  private async attach(tab: Tab) {
    const web = tab.p.webview
    await web.postMessage({ type: 'location', loc: tab.loc })
    if (workspace?.fallback && workspace.host === tab.loc.host) {
      void workspace.ensureHelper()
      return web.postMessage({ type: 'unavailable', loc: tab.loc, message: workspace.unavailable })
    }
    if (!this.online(tab.loc.host)) return web.postMessage({ type: 'offline', loc: tab.loc })
    const loc = tab.loc
    let r: Repository
    try {
      r = await this.load(loc)
    } catch (error) {
      if (this.tabs.has(tab) && tab.loc === loc && !(error instanceof v.CancellationError))
        await web.postMessage({ type: 'unavailable', loc, message: clean(message(error)) })
      return
    }
    if (!this.tabs.has(tab) || tab.loc !== loc) return
    tab.waitingForProfile = false
    tab.repo = r
    tab.loc = r.loc
    this.tabLabels.update(tab.p, r.loc)
    r.state.draft = this.scm.input(r)?.value ?? r.state.draft
    await web.postMessage(detailsPosition())
    await web.postMessage({
      type: 'gitNavigation',
      layout: this.ctx.globalState.get('git.navigation.' + r.key),
    })
    return web.postMessage({ type: 'state', state: r.state })
  }
  private bindTab(
    p: v.WebviewPanel,
    loc: Location,
    initial: InitialView = '',
    restored = false,
    resource?: v.Uri,
    pinned = false,
  ) {
    const tab: Tab = {
      p,
      loc,
      resource,
      pinned,
      waitingForProfile: restored && !loc.host && !v.workspace.getWorkspaceFolder(uri(loc)),
    }
    const pushes = new Map<number, AbortController>()
    this.tabs.add(tab)
    this.tabLabels.bind(p, 'git', loc)
    if (pinned) this.tabLabels.pin(p, true)
    p.onDidDispose(() => {
      tab.scan?.abort()
      this.tabs.delete(tab)
    })
    const web = p.webview
    this.bind(p, 'git', async (m) => {
      if (m.type === 'ready') {
        tab.ready = true
        tab.followWhenReady?.()
        tab.followWhenReady = undefined
        await web.postMessage({ type: 'pinState', pinned: tab.pinned })
        if (restored && tabSettings().get('restoreNavigationState', true))
          await web.postMessage({ type: 'restoreNavigation', loc: tab.loc })
        restored = false
        if (tab.waitingForProfile && !this.repos.has(repoKey(tab.loc))) {
          await web.postMessage({ type: 'chooseProfile', loc: tab.loc })
          return
        }
        await this.attach(tab)
        if (initial) {
          await web.postMessage(typeof initial === 'string' ? { type: initial } : initial)
          initial = ''
        }
        return
      }
      if (!tab.ready) return
      if (m.type === 'closeTab') return p.dispose()
      if (!tab.repo && m.type === 'retryRepository') {
        if (workspace?.fallback && workspace.host === tab.loc.host) return workspace.ensureHelper(true)
        return this.attach(tab)
      }
      if (tab.waitingForProfile && m.type === 'chooseProfile')
        return v.commands.executeCommand('resources.profiles')
      if (tab.waitingForProfile && m.type === 'openRepository') return this.open(tab.loc)
      if (m.type === 'cancelPush') {
        pushes.get(m.request)?.abort(new v.CancellationError())
        return
      }
      if (m.type === 'stopWorktrees') {
        if (m.request === tab.scanRequest) tab.scan?.abort()
        return
      }
      if (m.type === 'togglePin') return this.togglePin(tab)
      if (m.type === 'switchRepository') return this.pickRepository(tab)
      if (m.type === 'connect') {
        await this.sessions.connect(tab.loc.host)
        return
      }
      const r = tab.repo
      if (!r || !this.online(r.loc.host)) throw Error(tr('Connect to the server first'))
      const reply = (data: any) =>
        tab.repo === r && web.postMessage({ type: m.type, request: m.request, ...data })
      let finished = false
      const progress = Number.isSafeInteger(m.request)
        ? (phase: CommandProgress, failed = false) => {
            if (!finished && tab.repo === r && this.tabs.has(tab)) {
              finished = phase === 'Finished'
              void web.postMessage({ type: 'commandProgress', request: m.request, phase, failed })
            }
          }
        : undefined
      const f = m.change as FileChange
      switch (m.type) {
        case 'publishAccounts': {
          const accounts = await v.authentication.getAccounts('github')
          return reply({ accounts: accounts.map(({ id, label }) => ({ id, label })) })
        }
        case 'pushSources':
          if (!r.state.remotes.includes(m.remote)) throw Error(tr('Select Remote'))
          return reply(await this.accounts.pushSources(r, m.remote))
        case positionSetting: {
          if (m.position !== 'bottom' && m.position !== 'right') return
          const target =
            config().inspect(positionSetting)?.workspaceValue === undefined
              ? v.ConfigurationTarget.Global
              : v.ConfigurationTarget.Workspace
          await config().update(positionSetting, m.position, target)
          return web.postMessage(detailsPosition())
        }
        case 'gitNavigation':
          return this.ctx.globalState.update('git.navigation.' + r.key, navigationLayout(m.layout))
        case 'refresh':
          try {
            progress?.('Running')
            await this.refresh(r, { source: 'user' })
            this.post(r, { type: 'refreshWorktrees' })
          } finally {
            progress?.('Finished')
          }
          return
        case 'pickWorktreeBase': {
          const base = await pick(
            tr('Choose Worktree Base Branch'),
            r.state.refs.filter((x) => x.type === 'branch').map((x) => x.name),
          )
          if (tab.repo !== r) return
          await this.ctx.globalState.update('git.worktreeBase.' + r.group, base)
          for (const t of this.tabs)
            if (t.ready && t.repo?.group === r.group)
              void t.p.webview.postMessage({ type: 'refreshWorktrees' })
          break
        }
        case 'worktrees': {
          tab.scan?.abort()
          tab.scanRequest = m.request
          const scan = (tab.scan = new AbortController())
          try {
            const overview = await worktreeOverview(
              r,
              this.ctx.globalState.get('git.worktreeBase.' + r.group, ''),
              scan.signal,
            )
            if (!scan.signal.aborted) return reply({ overview })
          } catch (e) {
            if (!scan.signal.aborted) throw e
          }
          break
        }
        case 'worktreeFiles': {
          const { other } = await inspectWorktree(r, m.path, m.head)
          return reply({ files: other.state.files })
        }
        case 'draft':
          this.draft(r, m.draft)
          for (const other of this.tabs)
            if (other !== tab && other.ready && other.repo === r)
              void other.p.webview.postMessage({ type: 'draft', draft: m.draft })
          break
        case 'history':
          return reply({ rows: await r.history(m.skip, m.filter, m.query, m.file) })
        case 'extra':
          return reply({ group: m.group, rows: await r.extra(m.group === 'log' ? 'log' : 'module') })
        case 'detail':
          return reply({ detail: await r.detail(m.hash, m.base) })
        case 'comparisonFiles':
          return reply({ base: m.base, files: await r.changedFiles(oid(m.hash), oid(m.base)) })
        case 'treeEntries':
          return reply({ entries: await r.tree(m.hash, m.directory) })
        case 'treePreview':
          try {
            return reply({ text: await r.blob(oid(m.hash), m.file) })
          } catch (error) {
            return reply({ error: clean(message(error)) })
          }
        case 'copyHash':
          return v.env.clipboard.writeText(oid(m.hash))
        case 'copyRefName':
        case 'copyDiffSelection':
          if (typeof m.text === 'string') return v.env.clipboard.writeText(m.text)
          return
        case 'diff':
          try {
            if (m.worktree) {
              const { other } = await inspectWorktree(r, m.worktree.path, m.worktree.head)
              const live = other.state.files.find(
                (x) => x.file === f.file && x.area === f.area && x.kind === f.kind && x.old === f.old,
              )
              if (!live) throw Error(tr('The diff has changed'))
              return reply(await this.diffContents(other, live, '', '', m.conflict))
            }
            return reply(await this.diffContents(r, f, m.hash, m.base, m.conflict))
          } catch (error) {
            return reply({ error: clean(message(error)) })
          }
        case 'snapshot':
          return v.window.showTextDocument(this.scm.snapshot(r, m.rev, m.file), {
            preview: true,
            viewColumn: v.ViewColumn.Beside,
          })
        case 'edit':
          return v.window.showTextDocument(uri(r.file(m.file)), {
            preview: false,
            viewColumn: v.ViewColumn.Beside,
          })
        case 'patch':
          return this.pickPatch(r, f, m.id)
        case 'stashInventory':
          return reply({ inventory: await inspectStash(r, this.fs) })
        case 'stashAdd': {
          const inventory = await inspectStash(r, this.fs, new Set([stashKey(f)]))
          if (inventory.blocked) throw Error(inventory.blocked)
          const current = inventory.candidates.find(({ change }) =>
            stashKey(change) === stashKey(f) && change.kind === f.kind && change.old === f.old,
          )
          if (!current) throw Error(tr('The diff has changed'))
          if (!m.lines && !m.pick) return reply({ pick: current, head: inventory.head, branch: inventory.branch })
          if (f.kind !== 'M') throw Error(tr('Only plain text changes are supported'))
          noDirty(r, [f.file])
          const diff = await stashDiff(r, current.change)
          if (diff.length > 4 * 1024 * 1024) throw Error(tr('Diff exceeds 4 MiB. Apply changes to the whole file.'))
          let indices: number[]
          if (m.pick) {
            const choices = patchChoices(diff)
            if (!choices.length) throw Error(tr('Only plain text changes are supported'))
            const selected = await v.window.showQuickPick(choices, {
              title: tr('Add Lines to Stash List') + ' · ' + f.file,
              placeHolder: tr('Select hunks or individual lines'),
              canPickMany: true,
              matchOnDescription: true,
            })
            if (!selected?.length) return reply({})
            indices = [...new Set(selected.flatMap((c) => c.indices))]
          } else {
            if (m.version !== stashDiffVersion(diff)) throw Error(tr('The diff has changed'))
            indices = stashLineIndices(diff, m.lines)
          }
          if ((await stashDiff(r, current.change)) !== diff) throw Error(tr('The diff has changed'))
          return reply({
            head: inventory.head,
            branch: inventory.branch,
            pick: { ...current, part: stashPart(diff, indices) },
          })
        }
        case 'stashCreate': {
          if (!Array.isArray(m.picks) || typeof m.note !== 'string' || m.note.length > 300 || /[\0\r\n]/.test(m.note))
            throw Error(tr('Invalid stash selection'))
          try {
            const revision = await createStash(r, this.fs, m, m.picks as StashPick[], m.note, (files) => noDirty(r, files))
            return reply({ revision })
          } finally {
            this.filesChanged()
            if (workspace?.native(r.loc))
              await workspace.request({ type: 'status', path: r.loc.path }).catch(report)
            if (this.online(r.loc.host)) await this.refresh(r)
          }
        }
        case 'action': {
          if (!progress) return this.action(r, m)
          const push = isPushAction(m.id) ? new AbortController() : undefined
          if (push) pushes.set(m.request, push)
          let failed = false
          try {
            // One toolbar request can span several Git commands and interactive retries.
            return await this.action(
              r,
              m,
              {
                signal: push?.signal,
                progress: (phase) => {
                  if (phase !== 'Finished') progress(phase)
                },
              },
              () => {
                failed = true
              },
            )
          } catch (e) {
            failed =
              e instanceof GitHubWriteUnknown ||
              (!push?.signal.aborted && !(e instanceof v.CancellationError))
            if (!push?.signal.aborted || e instanceof GitHubWriteUnknown) throw e
          } finally {
            if (push) pushes.delete(m.request)
            progress('Finished', failed)
          }
          return
        }
      }
    })
  }
  private async diffContents(
    r: Repository,
    f: FileChange,
    hash = '',
    base = '',
    conflict?: 'ours' | 'theirs',
  ) {
    if (
      f.area !== 'history' &&
      !r.state.files.some((x) => x.file === f.file && x.area === f.area && x.kind === f.kind)
    )
      throw Error(tr('The diff has changed'))
    if (f.plus === '-') return { error: tr('Cannot open a binary file as text') }
    const { from, to, label } = await r.comparison(f, hash, base, conflict)
    const working = async () => {
      const loc = r.file(f.file)
      if ((await this.fs.stat(loc)).link) throw Error(tr('Only regular files can be read'))
      const data = await this.fs.read(loc)
      if (data.includes(0)) throw Error(tr('Cannot open a binary file as text'))
      return data.toString('utf8')
    }
    const inspectPatch = () => stashDiff(r, f).catch(() => undefined)
    const patch =
      f.kind === 'M' && (f.area === 'changes' || f.area === 'index') ? await inspectPatch() : undefined
    const [original, modified] = await Promise.all([
      r.blob(from, f.old || f.file),
      to === undefined ? working() : r.blob(to, f.file),
    ])
    const stashVersion = patch && patch === (await inspectPatch()) ? stashDiffVersion(patch) : undefined
    return { original, modified, label, stashVersion }
  }
  private async pickPatch(r: Repository, f: FileChange, action: 'stage' | 'unstage' | 'discard') {
    const file = r.state.files.find((x) => x.file === f.file && x.area === f.area && x.kind === f.kind)
    if (!file || !['stage', 'unstage', 'discard'].includes(action)) throw Error(tr('The diff has changed'))
    noDirty(r, [file.file])
    const diff = await r.diff(file)
    if (diff.length > 4 * 1024 * 1024) throw Error(tr('Diff exceeds 4 MiB. Apply changes to the whole file.'))
    const choices = patchChoices(diff)
    if (!choices.length) throw Error(tr('Only plain text changes are supported'))
    const title = action === 'discard' ? tr('Discard') : action === 'stage' ? tr('Stage') : tr('Unstage')
    const selected = await v.window.showQuickPick(choices, {
      title: title + ' · ' + file.file,
      placeHolder: tr('Select hunks or individual lines'),
      canPickMany: true,
      matchOnDescription: true,
    })
    if (!selected?.length) return
    const indices = [...new Set(selected.flatMap((x) => x.indices))]
    if (action === 'discard')
      await confirm(tr('Discard the selected changes?'), file.file + '\ngit apply --reverse -', tr('Discard'))
    if (this.repos.get(r.key) !== r || !this.online(r.loc.host))
      throw Error(tr('Reopen the repository first'))
    noDirty(r, [file.file])
    await r.patch(file, diff, indices, action)
    this.filesChanged()
    await this.refresh(r)
  }
  private draft(r: Repository, text: string) {
    r.state.draft = text
    const box = this.scm.input(r)
    if (box && box.value !== text) box.value = text
  }
  async action(r: Repository, m: any, feedback?: CommandFeedback, failed?: () => void): Promise<unknown> {
    if ((m.id === 'push' && !r.state.remotes.length) || (m.id === 'publishGithub' && !m.form)) {
      if (!r.state.head || r.state.branch === '(detached)')
        throw Error(tr('Create or switch to a branch with a commit first.'))
      return this.open(r.loc, 'publishForm')
    }
    if (m.id === 'menu' || Object.hasOwn(repositoryMenus, m.id)) {
      const id = await chooseAction(repositoryMenus[m.id])
      if (id && this.repos.get(r.key) === r) return this.action(r, { ...m, id })
      return
    }
    switch (m.id) {
      case 'stash':
        return this.open(r.loc, 'stashForm')
      case 'accounts':
      case 'activities':
      case 'options':
      case 'close':
        return this.command(m.id, [{ loc: r.loc }])
      case 'terminal':
        return this.ops.terminal(r.loc)
      case 'treeTerminal':
        return this.ops.terminal((await inspectWorktree(r, m.ref, m.hash)).other.loc)
      case 'rebase': {
        const base = m.hash
          ? oid(m.hash)
          : oid(
              (
                await r.run([
                  'rev-parse',
                  '--verify',
                  '--end-of-options',
                  (await ask(tr('Select rebase base (exclusive)'), 'HEAD~3')) + '^{commit}',
                ])
              ).trim(),
            )
        const steps = await r.rebasePlan(base)
        if (!steps.length) throw Error(tr('No commits to edit after the selected commit'))
        if (m.fromSCM) return this.open(r.loc, { type: 'rebase', base, steps })
        return this.post(r, { type: 'rebase', base, steps })
      }
      case 'history':
      case 'blame': {
        const file = m.file || (await ask(tr('Enter a repository-relative file path')))
        r.file(file)
        if (m.id === 'history' && m.fromSCM) return this.open(r.loc, { type: 'filterFile', file })
        if (m.id === 'history') return this.post(r, { type: 'filterFile', file })
        const text = await r.run(['blame', '--date=short', ...(m.hash ? [oid(m.hash)] : []), '--', file], {
          quiet: true,
        })
        return v.window.showTextDocument(
          await v.workspace.openTextDocument({ content: text }),
          v.ViewColumn.Beside,
        )
      }
    }
    const committing = m.id === 'commit' || m.id === 'amend'
    const after = m.id === 'commit' && (m.after === 'push' || m.after === 'sync') ? m.after : undefined
    if (committing) r.state.draft = this.scm.input(r)?.value ?? r.state.draft
    const { head, branch, draft } = r.state
    let committedHead: string | undefined
    try {
      await this.runner.withRetry(
        async () => {
          if (this.repos.get(r.key) !== r || !this.online(r.loc.host))
            throw Error(tr('Reopen the repository first'))
          await this.refresh(r)
          if (r.state.head !== head || r.state.branch !== branch)
            throw Error(tr('Branch or commit changed. Select the operation again.'))
          return this.action(r, m)
        },
        async () => {
          if (isPushAction(m.id)) {
            await pushAction(
              r,
              this.accounts,
              m,
              {
                compare: (base, head) => this.open(r.loc, { type: 'pushCompare', base, head }),
                activity: () => this.command('activities', []),
                clean: () => noDirty(r),
                failed,
              },
              feedback,
            )
            return
          }
          const run = () => operate(r, this.accounts, m.id, m, (loc) => this.open(loc), feedback)
          if (!committing) {
            await run()
            return
          }
          await this.runner.withGroup(r.group, async () => {
            await r.refresh(false)
            if (r.state.head !== head || r.state.branch !== branch)
              throw Error(tr('Branch or commit changed. Select the operation again.'))
            if (after && !canPostCommit(r.state, after))
              throw Error(tr('Configure a remote or upstream branch first.'))
            await run()
            if (after)
              committedHead = oid((await r.run(['rev-parse', 'HEAD'], { quiet: true, retry: false })).trim())
          })
        },
      )
      if (committing && (this.scm.input(r)?.value ?? r.state.draft) === draft) {
        this.draft(r, '')
        this.post(r, { type: 'draft', draft: '' })
      }
      if (m.id === 'rebaseApply') this.post(r, { type: 'rebased' })
    } finally {
      feedback?.progress?.('Finished')
      this.filesChanged()
      if (workspace?.native(r.loc))
        await workspace.request({ type: 'status', path: r.loc.path }).catch(report)
      if (this.online(r.loc.host)) await this.refresh(r)
    }
    if (after && committedHead) {
      if (!this.online(r.loc.host) || this.repos.get(r.key) !== r)
        throw Error(tr('Commit saved. Reconnect to push or sync it.'))
      if (r.state.head !== committedHead || r.state.branch !== branch)
        throw Error(tr('Commit saved. The checkout changed before pushing or syncing.'))
      return this.action(r, { id: after }, feedback, failed)
    }
  }
}
