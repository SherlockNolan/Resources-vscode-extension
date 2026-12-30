import { tr, displayLanguage, setDisplayLanguage } from './i18n'
import * as v from 'vscode'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import path from 'node:path'
import { chooseEnvironment } from './core/environments'
import { ProfileRuntime } from './core/profileRuntime'
import { resourceScopes, type ResourceModule } from './types'
import { TabLabels } from './core/tabLabels'
import { Connections, report, safely, settings } from './core/connections'
import { configPath, message, Session } from './core/ssh'
import { detectWorkspace } from './remote/client'
import { cudaExportCommand } from './core/cuda'
import { Storage, basename, contains, parent } from './files/storage'
import { Tree, Item } from './files/tree'
import { registerProfileManager } from './files/profileManager'
import { FilesSidebar } from './files/sidebar'
import { RemoteFiles, scheme, uri } from './files/provider'
import { FileClipboard } from './files/clipboard'
import { registerSearch } from './files/searchViews'
import { registerFileTools, showTask, confirmRelay } from './files/fileTools'
import { Transfers } from './files/transfers'
import { FileActions } from './files/actions'
import { AddressBar } from './files/address'
import { BrowserTree } from './files/browserTree'
import {
  DirectoryListings,
  directoryPageSetting,
  directoryPageSize,
  type DirectoryLease,
} from './files/directories'
import { locationId } from './files/profiles'
import { Operations } from './operations'
import type {
  Action,
  Location,
  TransferInfo,
  MonitorPage,
  FilePage,
  SearchOptions,
  QuickAccess,
} from './types'
import { Git } from './git'
import { TunnelPanel } from './tunnels'
import { registerQuickStart } from './quickStart'
import { monitorSettings, validMonitorValue, type MonitorSetting } from './monitorSettings'
const id = 'personalResources.'
const localHome = { host: '', path: homedir() }
type View = v.WebviewPanel | v.WebviewView
interface Board {
  target: View
  host?: string
  ready: boolean
  lastSent?: number
}
interface Tab {
  panel: v.WebviewPanel
  folder: Location
  firstVisit: boolean
  serial: number
  address: AddressBar
  navigation: BrowserTree
  navHidden?: boolean
  roots?: Location[]
  abort?: AbortController
  directory?: DirectoryLease
  directoryShown?: boolean
  search?: { text: string; content: boolean; options: SearchOptions }
  ready: boolean
}
function render(web: v.Webview, root: v.Uri, kind: string) {
  const folder = v.Uri.joinPath(root, 'dist')
  web.options = { enableScripts: true, localResourceRoots: [folder] }
  const src = (file: string) => web.asWebviewUri(v.Uri.joinPath(folder, file))
  const nonce = randomBytes(18).toString('hex')
  const editor =
    kind === 'git'
      ? `<link rel="stylesheet" href="${src('git-editor.css')}"><script nonce="${nonce}" src="${src('git-editor.js')}"></script>`
      : ''
  web.html =
    '<!doctype html><html lang="' +
    displayLanguage() +
    '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src ' +
    web.cspSource +
    ' &apos;unsafe-inline&apos;; font-src ' +
    web.cspSource +
    ' data:; img-src data:; ' +
    (kind === 'git' ? 'worker-src blob:; ' : '') +
    'script-src &apos;nonce-' +
    nonce +
    '&apos;"><link rel="stylesheet" href="' +
    src('view.css') +
    '"></head><body data-view="' +
    kind +
    '"><div id="root"></div>' +
    editor +
    '<script nonce="' +
    nonce +
    '" src="' +
    src('view.js') +
    '"></script></body></html>'
}
function validate(loc: Location) {
  if (
    !loc ||
    typeof loc.host !== 'string' ||
    typeof loc.path !== 'string' ||
    loc.path.includes('\0') ||
    !(loc.host ? path.posix : path).isAbsolute(loc.path)
  )
    throw new Error(tr('Enter a valid absolute path'))
  return { host: loc.host, path: (loc.host ? path.posix : path).normalize(loc.path) }
}

export async function activate(ctx: v.ExtensionContext) {
  setDisplayLanguage(v.env.language)
  const tabs = new Set<Tab>(),
    boards = new Set<Board>()
  let visibleMonitor: Board | undefined
  const native = detectWorkspace(ctx)
  let helperInstall: Promise<void> | undefined
  let helperNeedsReload = false
  let helperInstallError: string | undefined
  const sessions = new Connections((host) => transfers.disconnect(host), native, ctx.globalState)
  const storage = new Storage((host) => sessions.get(host))
  const directories = new DirectoryListings(storage, () =>
    v.workspace.getConfiguration().get(directoryPageSetting, directoryPageSize),
  )
  const transfers = new Transfers(
    storage,
    async (loc, dir) => {
      const choices = dir ? (['Keep Both', 'Skip'] as const) : (['Replace', 'Keep Both', 'Skip'] as const)
      const pick = await v.window.showQuickPick(
        choices.flatMap((choice) =>
          [false, true].map((all) => ({
            id: choice,
            all,
            label: tr(choice),
            description: all ? tr('Apply to all similar conflicts') : tr('This item only'),
          })),
        ),
        { title: tr('Destination already exists'), placeHolder: loc.path, ignoreFocusOut: true },
      )
      return pick ?? 'Cancel'
    },
    {
      limits: () => ({
        mb: settings().get('transfers.relayMB', 100),
        seconds: settings().get('transfers.relaySeconds', 30),
      }),
      confirm: confirmRelay,
    },
  )
  const tree = new Tree(sessions, storage, ctx, transfers, directories)
  const provider = new RemoteFiles(storage, () => sessions.online().map((s) => s.host), refresh)
  const resources = tree.resources
  resources.workspaceRoots = () =>
    (v.workspace.workspaceFolders ?? []).flatMap((f) => {
      try {
        return [provider.locate(f.uri)]
      } catch {
        return []
      }
    })
  await resources.initialize()
  const ops = new Operations(sessions, ctx, resources)
  const tunnelPanel = new TunnelPanel(ctx, sessions, render, resources, () => {
    for (const board of boards) send(board)
  })
  resources.tunnels = () => tunnelPanel.tunnels.list()
  const tabLabels = new TabLabels(ctx)
  const git = new Git(
    ctx,
    sessions,
    storage,
    provider,
    ops,
    render,
    refresh,
    tree.profiles,
    tabLabels,
    resources,
  )
  const runtime = new ProfileRuntime(
    resources,
    (s) => startMonitor(s, 'profile'),
    (host) => {
      const list: string[] = []
      for (const t of transfers.items)
        if (
          (t.host === host || t.hosts?.includes(host)) &&
          (t.status === 'Queued' || t.status === 'In Progress')
        )
          list.push(tr('Transfer') + ' · ' + t.name)
      for (const label of git.runner.pendingWrites(host)) list.push('Git · ' + label)
      for (const t of resources.tunnels())
        if (t.host === host && !['Failed', 'Stopped'].includes(t.phase))
          list.push(tr('Port Forward') + ' · ' + (t.name || t.remote))
      const count = sessions.all.get(host)?.children.size
      if (count) list.push(tr('Open terminals: {0}', count))
      for (const doc of v.workspace.textDocuments) {
        if (!doc.isDirty || doc.uri.scheme !== scheme) continue
        try {
          if (provider.locate(doc.uri).host === host) list.push(tr('Unsaved') + ' · ' + doc.uri.path)
        } catch {}
      }
      return list
    },
  )
  ctx.subscriptions.push(runtime)
  const clipboard = new FileClipboard(storage, ctx.globalStorageUri.fsPath, report)
  ctx.subscriptions.push(clipboard)
  const actions = new FileActions(storage, provider, transfers, tree, ops, browse, refresh, clipboard)
  const status = v.window.createStatusBarItem(v.StatusBarAlignment.Right, 40)
  status.command = id + 'monitor'
  ctx.subscriptions.push(
    sessions,
    directories,
    status,
    v.workspace.registerFileSystemProvider(scheme, provider, { isCaseSensitive: true }),
  )
  const register = (name: string, handler: (...args: any[]) => unknown) =>
    ctx.subscriptions.push(
      v.commands.registerCommand(id + name, async (...args: any[]) => {
        try {
          return await handler(...args)
        } catch (error) {
          report(error)
        }
      }),
    )
  const discovery = registerSearch(
    ctx,
    sessions,
    storage,
    tree,
    actions,
    provider,
    transfers,
    render,
    register,
    browse,
  )
  const tools = registerFileTools(ctx, sessions, storage, tree, ops, provider, render, register)
  const sidebar = new FilesSidebar(
    ctx,
    tree,
    provider,
    sessions,
    storage,
    transfers,
    () => [...tabs].find((tab) => tab.panel.active && tab.ready && !tab.firstVisit)?.folder,
    (folder) => {
      const visible = [...tabs].filter((tab) => tab.panel.visible)
      const candidates = visible.filter((tab) => !tab.navHidden && tab.roots)
      const match =
        candidates.find((tab) => tab.panel.active) ??
        candidates
          .filter((tab) => contains(tab.folder, folder))
          .sort((a, b) => b.folder.path.length - a.folder.path.length)[0] ??
        candidates.find((tab) => tab.folder.host === folder.host) ??
        candidates[0]
      match?.navigation.focus(folder)
      return visible.length > 0
    },
    register,
  )
  function updateNavigation(tab: Tab) {
    if (!tab.ready || !tab.panel.visible || !tab.roots || !tree.online(tab.folder)) return
    const quick: QuickAccess = {
      profile: tree.profiles.title(),
      projects: tree.projectRoots(),
      recent: tree.profiles.recent,
      favorites: tree.pins,
    }
    void tab.panel.webview.postMessage({ type: 'quickAccess', quick })
    if (tab.navHidden) return
    const roots = [...tab.roots, ...sessions.online().map((s) => ({ host: s.host, path: '/' }))]
    tab.navigation.show(
      tab.folder,
      roots,
      v.workspace.getConfiguration('personalResources.files').get('autoReveal', true),
      tree.hidden,
    )
  }
  ctx.subscriptions.push(
    tree.onDidChangeTreeData((item) => {
      if (!item || item.kind === 'recent') for (const tab of tabs) updateNavigation(tab)
    }),
  )
  const selectHost = (arg?: Item | string) => (typeof arg === 'string' ? arg : arg?.host || arg?.loc?.host)
  const current = async (arg?: Item | string) => {
    const alias = selectHost(arg) || (await sessions.choose())
    if (alias) return sessions.get(alias)
  }
  function panel(kind: string, title: string) {
    return v.window.createWebviewPanel(id + kind, title, v.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
    })
  }
  function browse(loc = localHome, search: boolean | 'contents' = false) {
    bindTab(panel('browser', basename(loc)), loc, search)
  }
  function refresh() {
    directories.invalidate()
    tree.refresh()
    for (const tab of tabs) if (tab.ready && tab.panel.visible) safely(loadTab(tab, 'refresh'))
  }
  function releaseDirectory(tab: Tab) {
    tab.directoryShown = false
    tab.directory?.dispose()
    tab.directory = undefined
  }
  function directoryPage(tab: Tab) {
    const listing = tab.directory?.listing
    if (!listing) return
    return {
      items: listing.items(tree.hidden),
      directory: {
        more: listing.more,
        loading: listing.loading,
        error: listing.error === undefined ? undefined : message(listing.error),
      },
    }
  }
  let drives: ReturnType<Storage['roots']> | undefined
  async function loadTab(tab: Tab, reason: string, next?: Location, query?: Tab['search']) {
    const loc = validate(next || tab.folder)
    const serial = ++tab.serial
    tab.address.clear()
    const web = tab.panel.webview
    tab.abort?.abort()
    const request = (tab.abort = new AbortController())
    if (reason === 'refresh') query = tab.search
    tab.directoryShown = false
    if (query || (tab.directory && locationId(tab.directory.listing.location) !== locationId(loc)))
      releaseDirectory(tab)
    void web.postMessage({ type: 'busy' })
    const scan = (drives ??= storage.roots())
    void scan.then(
      (roots) => {
        if (serial === tab.serial && tab.roots !== roots) void web.postMessage({ type: 'fileRoots', roots })
      },
      () => {},
    )
    try {
      if (loc.host && !sessions.all.get(loc.host)?.online) {
        releaseDirectory(tab)
        tab.navigation.dispose()
        tab.roots = undefined
        tab.folder = loc
        tabLabels.update(tab.panel, loc)
        void web.postMessage({
          type: 'offline',
          host: loc.host,
          hosts: resources.hosts('files', loc.host),
          scope: resources.scope('files'),
          folder: loc,
        })
        return
      }
      if (!query) {
        tab.directory ??= directories.acquire(loc, () => {
          if (tab.directoryShown) void web.postMessage({ type: 'directoryPage', ...directoryPage(tab) })
        })
        await tab.directory.listing.ensure()
      }
      const results = query
        ? await discovery.browser(loc, query.text, query.content, request.signal, query.options, (items) => {
            if (serial === tab.serial)
              void web.postMessage({ type: 'searchProgress', text: query?.text, items })
          })
        : undefined
      const roots = await scan
      if (serial !== tab.serial) return
      tab.folder = loc
      tab.roots = roots
      tab.search = query
      tabLabels.update(tab.panel, loc)
      const page: FilePage = {
        folder: loc,
        items: results ?? [],
        ...directoryPage(tab),
        roots,
        favorites: tree.pins,
        hosts: resources.hosts('files', loc.host),
        scope: resources.scope('files'),
        hidden: tree.hidden,
        query: query?.text,
        tasks: transfers.items.slice(0, 30),
      }
      tab.directoryShown = !!page.directory
      await web.postMessage({ type: 'files', page, reason })
      // A visibility refresh can supersede the initial request. Record the first successful
      // listing once, without counting restored tabs or subsequent refreshes as visits.
      if (serial !== tab.serial || !tabs.has(tab)) return
      updateNavigation(tab)
      if (tab.firstVisit || ['push', 'back', 'forward'].includes(reason)) {
        tab.firstVisit = false
        safely(sidebar.visit(loc))
      } else if (tab.panel.active) sidebar.schedule()
    } catch (error) {
      if (serial === tab.serial)
        void web.postMessage({
          type: 'error',
          message: request.signal.aborted ? tr('Search canceled') : message(error),
        })
    }
  }
  function bindTab(
    panel: v.WebviewPanel,
    folder: Location,
    search: boolean | 'contents' = false,
    restored = false,
  ) {
    const address = new AddressBar(storage, directories)
    const navigation = new BrowserTree(
      directories,
      (loc) => tree.online(loc),
      (rows, reveal) => {
        if (panel.visible) void panel.webview.postMessage({ type: 'folderRows', rows, reveal })
      },
    )
    const tab: Tab = { panel, folder, serial: 0, ready: false, address, firstVisit: !restored, navigation }
    tabs.add(tab)
    tabLabels.bind(panel, 'files', folder)
    panel.onDidDispose(() => {
      tab.abort?.abort()
      address.clear()
      releaseDirectory(tab)
      navigation.dispose()
      tabs.delete(tab)
      sidebar.schedule()
    })
    panel.onDidChangeViewState(() => {
      sidebar.schedule()
      if (panel.visible && tab.ready) {
        if (resources.scope('files') === 'all') resources.discover()
        safely(loadTab(tab, 'refresh'))
      } else if (!panel.visible) {
        tab.serial++
        tab.abort?.abort()
        address.clear()
        releaseDirectory(tab)
        navigation.dispose()
        tab.roots = undefined
      }
    })
    const web = panel.webview
    web.onDidReceiveMessage((m) =>
      safely(
        (async () => {
          switch (m.type) {
            case 'ready':
              tab.ready = true
              if (panel.visible && resources.scope('files') === 'all') resources.discover()
              await loadTab(tab, 'initial')
              if (search) void web.postMessage({ type: 'focusSearch', content: search === 'contents' })
              break
            case 'navigation':
              tab.navHidden = m.hidden === true
              if (tab.navHidden) navigation.dispose()
              else updateNavigation(tab)
              break
            case 'folderTree':
              if (panel.visible && !tab.navHidden && tab.roots)
                navigation.action(m.action, validate(m.folder))
              break
            case 'git':
              await git.open(tab.folder)
              break
            case 'addProject':
              await sidebar.add([tab.folder], false)
              break
            case 'monitor':
              showMonitor(tab.folder.host, true)
              break
            case 'suggest': {
              const revision = tab.serial
              try {
                const result = await address.suggest(tab.folder, m.text, tree.hidden)
                if (revision === tab.serial && tabs.has(tab))
                  void web.postMessage({ type: 'choices', request: m.request, ...result })
              } catch (error) {
                if (revision === tab.serial && tabs.has(tab))
                  void web.postMessage({
                    type: 'choices',
                    request: m.request,
                    choices: [],
                    error: message(error),
                  })
              }
              break
            }
            case 'closeSuggestions':
              address.clear()
              break
            case 'addressOpen': {
              const revision = tab.serial
              try {
                const target = address.resolve(tab.folder, m.text)
                const stat = await storage.stat(target, true)
                if (revision !== tab.serial || !tabs.has(tab)) break
                if (stat.directory) await loadTab(tab, 'push', target)
                else {
                  void web.postMessage({ type: 'addressDone' })
                  await actions.open(target)
                }
              } catch (error) {
                if (revision === tab.serial && tabs.has(tab))
                  void web.postMessage({ type: 'error', message: message(error) })
              }
              break
            }
            case 'home':
              await loadTab(tab, 'push', localHome)
              break
            case 'go':
              if (m.reason === 'refresh') {
                drives = undefined
                if (!tab.search && !tab.directory?.listing.loading) directories.invalidate(validate(m.folder))
              }
              await loadTab(
                tab,
                ['back', 'forward', 'refresh'].includes(m.reason) ? m.reason : 'push',
                m.folder,
              )
              break
            case 'advancedSearch':
              discovery.open(tab.folder, m)
              break
            case 'fileTool':
              await tools(m.action, validate(m.item))
              break
            case 'search': {
              const options = {
                caseSensitive: m.caseSensitive === true,
                wholeWord: m.wholeWord === true,
                regex: m.regex === true,
              }
              const text = typeof m.text === 'string' ? m.text : ''
              await loadTab(
                tab,
                'search',
                tab.folder,
                text ? { text, content: m.content === true, options } : undefined,
              )
              break
            }
            case 'abort':
              if (tab.directory) tab.directory.listing.cancel()
              else tab.abort?.abort()
              break
            case 'loadMore':
              if (tab.panel.visible && tab.directoryShown) await tab.directory?.listing.next()
              break
            case 'scope':
              if (m.scope === 'all') resources.discover()
              resources.filter('files', m.scope)
              break
            case 'manager':
              await v.commands.executeCommand(id + 'manageProfiles')
              break
            case 'discover': {
              const host = await chooseEnvironment(sessions, undefined, false)
              if (!host) break
              m.host = host
              m.type = 'connect'
            }
            case 'switchHost':
            case 'connect': {
              const revision = tab.serial
              const s = m.host
                ? m.type === 'connect'
                  ? await sessions.connect(m.host)
                  : sessions.get(m.host)
                : undefined
              if (m.host && !s) break
              const host = s?.host || ''
              let target = s ? { host, path: s.home } : localHome
              if (host === tab.folder.host) target = tab.folder
              else {
                const last = tree.profiles.last(host)
                if (last && (await storage.stat(last, true).catch(() => undefined))?.directory) target = last
              }
              if (tabs.has(tab) && tab.serial === revision) await loadTab(tab, 'push', target)
              break
            }
            case 'preview': {
              const file = validate(m.item)
              try {
                const img = /\.(png|jpe?g|gif|webp)$/i.exec(file.path)
                const bytes = await storage.read(file, img ? 5 * 1024 * 1024 : 128 * 1024, !img)
                const text = img ? '' : bytes.includes(0) ? tr('Binary file') : bytes.toString('utf8')
                void web.postMessage({
                  type: 'preview',
                  key: m.key,
                  text,
                  img: img ? 'data:image/' + img[1] + ';base64,' + bytes.toString('base64') : '',
                })
              } catch (error) {
                void web.postMessage({ type: 'preview', key: m.key, text: message(error) })
              }
              break
            }
            case 'action':
              await actions.run(
                m.action,
                validate(m.folder || tab.folder),
                m.items.map((i: any) => ({ ...validate(i), line: i.line })),
              )
              break
            case 'hidden':
              await tree.toggleHidden()
              refresh()
              break
            case 'cancel':
              transfers.cancel(m.id)
              break
            case 'retry':
              transfers.retry(m.id)
              break
          }
        })(),
      ),
    )
    render(web, ctx.extensionUri, 'files')
  }
  function monitorSetting(key: MonitorSetting) {
    const value = settings().get(key)
    return validMonitorValue(key, value) ? value : monitorSettings[key].default
  }
  function interval(session: Session) {
    const fg =
      v.window.state.focused &&
      Array.from(boards).some((board) => board.target.visible && board.host === session.host)
    return monitorSetting(fg ? 'interval' : 'backgroundInterval')
  }
  function startMonitor(session: Session, source: NonNullable<Session['monitorSource']> = 'manual') {
    if (needsHelper(session.host)) return
    session.setHistoryMinutes(monitorSetting('monitor.historyMinutes'))
    session.startMonitor(interval(session), source)
  }
  function cadence() {
    for (const s of sessions.monitored()) {
      s.setHistoryMinutes(monitorSetting('monitor.historyMinutes'))
      s.setInterval(interval(s))
    }
  }
  function needsHelper(host?: string) {
    return !!native && host === native.host && !native.info
  }
  function send(board: Board) {
    if (!board.ready || !board.target.visible) return
    const s = sessions.monitor(board.host)
    const historyMinutes = monitorSetting('monitor.historyMinutes')
    s?.setHistoryMinutes(historyMinutes)
    const history = s?.points || []
    const offset = board.lastSent ? history.findIndex((point) => point.t === board.lastSent) : -1
    const points = offset === -1 ? history : history.slice(offset + 1)
    board.lastSent = history.at(-1)?.t
    const page: MonitorPage = {
      host: board.host,
      tunnels: board.host ? tunnelPanel.tunnels.count(board.host) : 0,
      hosts: resources.hosts('monitor', board.host),
      scope: resources.scope('monitor'),
      discovery: { ...sessions.discovery.status },
      canWSL: process.platform === 'win32',
      profile: tree.profiles.title(),
      model: s?.model,
      points,
      details: s?.details,
      warnings: s?.warnings,
      refreshSeconds: monitorSetting('interval'),
      historyMinutes,
      helper: needsHelper(board.host)
        ? {
            state: native?.mode === 'never'
              ? 'disabled'
              : !v.workspace.isTrusted
                ? 'untrusted'
                : helperInstall
                  ? 'installing'
                  : helperNeedsReload
                    ? 'reload'
                    : 'required',
            error: helperInstallError,
          }
        : undefined,
    }
    void board.target.webview.postMessage({ type: 'monitor', page, append: offset !== -1 })
  }
  function indicators() {
    const running = sessions.monitored().filter((s) => !s.paused)
    if (visibleMonitor && 'onDidChangeVisibility' in visibleMonitor.target)
      visibleMonitor.target.badge = running.length
        ? { value: running.length, tooltip: tr('Monitored servers') }
        : undefined
    const foreground = Array.from(boards).find((b) => 'active' in b.target && b.target.active)
    const s =
      running.find((s) => s.host === foreground?.host) ||
      running.find((s) => s.host === visibleMonitor?.host) ||
      running[0]
    if (!s) {
      status.hide()
      return
    }
    const perf = s.model?.performance
    status.command = { command: id + 'monitor', title: 'Monitor', arguments: [s.host] }
    status.text =
      '$(pulse) ' +
      (s.host || tr('Local')) +
      '  CPU ' +
      (perf?.cpu.usagePercent ?? '—') +
      '%  RAM ' +
      (perf?.memory.usagePercent ?? '—') +
      '%  GPU ' +
      (perf?.gpus.filter((g) => g.availability === 'idle').length || 0) +
      '/' +
      (perf?.gpus.length || 0)
    status.tooltip = tr('Resources · Idle GPUs / total GPUs')
    status.show()
  }
  function bindBoard(target: View, host = native?.host) {
    const board: Board = { target, host, ready: false }
    boards.add(board)
    const visible = () => {
      if (target.visible && board.ready && resources.scope('monitor') === 'all') resources.discover()
      cadence()
      send(board)
    }
    if ('onDidChangeVisibility' in target) {
      visibleMonitor = board
      target.onDidChangeVisibility(visible)
    } else {
      target.iconPath = v.Uri.joinPath(ctx.extensionUri, 'resources', 'monitor.svg')
      target.onDidChangeViewState(visible)
    }
    target.onDidDispose(() => {
      boards.delete(board)
      if (visibleMonitor === board) visibleMonitor = undefined
      cadence()
    })
    target.webview.onDidReceiveMessage((m) =>
      safely(
        (async () => {
          if (m.type === 'ready') {
            board.lastSent = undefined
            board.ready = true
            visible()
            indicators()
            return
          }
          if (m.type === 'scope') {
            if (m.scope === 'all') resources.discover()
            return resources.filter('monitor', m.scope)
          }
          if (m.type === 'refreshEnvironments' && (m.kind === 'docker' || m.kind === 'wsl')) {
            resources.discover(m.kind)
            return send(board)
          }
          if (m.type === 'manager') return v.commands.executeCommand(id + 'manageProfiles', 'environments')
          if (m.type === 'favorite' && typeof m.host === 'string') return resources.favorite(m.host)
          if (
            m.type === 'addEnvironment' &&
            typeof m.host === 'string' &&
            (!m.host || sessions.aliases.includes(m.host) || sessions.discovery.lookup(m.host))
          )
            return resources.link(tree.profiles.active.id, 'environments', m.host, true)
          if (m.type === 'choose' || m.type === 'discover') {
            const host =
              m.type === 'discover'
                ? await chooseEnvironment(sessions, m.kind === 'wsl' ? 'wsl' : 'docker', false)
                : m.host
            if (typeof host !== 'string') return
            const wasRunning = sessions.monitor(host)?.monitoring
            const s = await sessions.chooseMonitor(host)
            if (s) {
              board.lastSent = undefined
              board.host = s.host
              if ('title' in target && 'onDidChangeViewState' in target)
                target.title = 'Monitor · ' + (s.host || tr('Local'))
              startMonitor(s)
              if (!wasRunning && s.monitoring) s.monitorSource = 'manual'
              cadence()
              send(board)
            }
            return
          }
          if (m.type === 'helperSettings')
            return v.commands.executeCommand('workbench.action.openSettings', '@id:personalResources.remote.helperMode')
          if (m.type === 'installHelper' || m.type === 'reloadWindow') {
            if (!board.ready || m.host !== board.host || !needsHelper(board.host) || !v.workspace.isTrusted)
              return
            if (m.type === 'reloadWindow') {
              if (helperNeedsReload && !helperInstall)
                await v.commands.executeCommand('workbench.action.reloadWindow')
            } else if (!helperNeedsReload) {
              await install(true)
            }
            return
          }
          if (m.type === 'batch') return ops.batch()
          if (m.type === 'config') return v.commands.executeCommand(id + 'config')
          if (m.type === 'monitorSettings')
            return v.commands.executeCommand(
              'workbench.action.openSettings',
              Object.keys(monitorSettings)
                .map((key) => '@id:' + id + key)
                .join(' '),
            )
          if (m.type === 'refreshInterval') {
            if (!validMonitorValue('interval', m.seconds)) return
            const config = settings()
            const scope =
              config.inspect('interval')?.workspaceValue === undefined
                ? v.ConfigurationTarget.Global
                : v.ConfigurationTarget.Workspace
            await config.update('interval', m.seconds, scope)
            return
          }
          if (m.type === 'full') return showMonitor(board.host)
          if (m.type === 'stopMonitor' || m.type === 'disconnect') {
            if (typeof m.host !== 'string') return
            if (m.type === 'stopMonitor' || !m.host || m.host === native?.host) sessions.closeMonitor(m.host)
            else sessions.close(m.host)
            return
          }
          const session = sessions.monitor(board.host)
          if (m.type === 'cuda') {
            let ok = false
            try {
              if (!session?.online) throw Error(tr('The selected GPUs are no longer available'))
              const gpus = session.model?.performance.gpus ?? []
              await v.env.clipboard.writeText(cudaExportCommand(gpus, m.ids, session.windows))
              ok = true
              v.window.setStatusBarMessage(tr('Copied CUDA_VISIBLE_DEVICES'), 2500)
            } catch (error) {
              report(error)
            }
            await target.webview.postMessage({ type: 'cudaCopyResult', request: m.request, ok })
            return
          }
          if (!session?.online) return
          switch (m.type) {
            case 'files':
              {
                const files = session.mode === 'windows' ? await sessions.connect(session.host) : session
                if (files) browse(files.workspace?.roots[0] ?? { host: files.host, path: files.home })
              }
              break
            case 'pause':
              session.toggle()
              break
            case 'forward':
              await tunnelPanel.show(session.host)
              break
            case 'services':
            case 'cron':
              if ((session.mode === 'ssh' || session.workspace) && !session.windows)
                await ops[m.type as 'services' | 'cron'](session)
              break
            case 'terminal':
              ops.terminal(
                session.workspace?.roots[0] ?? { host: session.host, path: session.home },
                session.mode === 'windows',
              )
              break
            case 'kill':
            case 'attach': {
              const row = session.model?.processes.find((r) => r.processKey && r.processKey === m.key)
              if (!row) throw new Error(tr('The process changed. Refresh and try again'))
              if (m.type === 'kill') await ops.stop(session, row)
              else if (row.session)
                ops.terminal({ host: session.host, path: session.home }, false, row.session)
              break
            }
          }
        })(),
      ),
    )
    render(target.webview, ctx.extensionUri, 'onDidChangeVisibility' in target ? 'monitorSidebar' : 'monitor')
  }
  function showMonitor(host?: string, explicit = false) {
    const target = panel('metrics', host === undefined ? 'Monitor' : 'Monitor · ' + (host || tr('Local')))
    bindBoard(target, host)
    const s = sessions.monitor(host ?? native?.host)
    if (explicit && s?.online && !s.monitoring) startMonitor(s)
    cadence()
  }
  ctx.subscriptions.push(
    v.window.registerWebviewViewProvider(
      id + 'monitor',
      { resolveWebviewView: (view) => bindBoard(view) },
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    v.window.registerWebviewPanelSerializer(id + 'browser', {
      deserializeWebviewPanel: async (p, state) =>
        bindTab(p, (state as { folder?: Location })?.folder || localHome, false, true),
    }),
    v.window.registerWebviewPanelSerializer(id + 'metrics', {
      deserializeWebviewPanel: async (p, state) => bindBoard(p, (state as { host?: string })?.host),
    }),
    v.window.onDidChangeWindowState(() => cadence()),
    v.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('personalResources.sshConfig')) safely(sessions.load())
      if (native?.info && e.affectsConfiguration('personalResources.remote.autoMonitor')) {
        const s = sessions.get(native.host)
        if (settings().get('remote.autoMonitor', true)) startMonitor(s, 'native')
        else s.stopWorkspaceMonitor()
      }
      if (e.affectsConfiguration(directoryPageSetting)) refresh()
      cadence()
      if (Object.keys(monitorSettings).some((key) => e.affectsConfiguration(id + key))) {
        for (const board of boards) {
          if (e.affectsConfiguration(id + 'monitor.historyMinutes')) board.lastSent = undefined
          send(board)
        }
      }
    }),
    sessions.onChange((host) => {
      tree.refresh()
      sidebar.schedule()
      for (const board of boards) send(board)
      indicators()
      for (const tab of tabs)
        if (tab.panel.visible && tab.ready) {
          void tab.panel.webview.postMessage({
            type: 'hosts',
            hosts: resources.hosts('files', tab.folder.host),
            scope: resources.scope('files'),
          })
          const loc = tab.directory?.listing.location ?? tab.folder
          if (host && loc.host === host) safely(loadTab(tab, 'refresh', loc))
        }
    }),
    resources.subscribe((area) => {
      if (!area || area === 'files') {
        // Profile commands own workspace reveals. Rebuilding that tree here races the pending selection.
        tree.refreshLocations()
        for (const tab of tabs)
          if (tab.ready && tab.panel.visible) {
            void tab.panel.webview.postMessage({
              type: 'hosts',
              hosts: resources.hosts('files', tab.folder.host),
              scope: resources.scope('files'),
            })
            updateNavigation(tab)
          }
      }
      if (!area || area === 'monitor') for (const board of boards) send(board)
    }),
    sessions.onFrame((host) => {
      for (const b of boards) if (b.host === host) send(b)
      indicators()
    }),
  )
  transfers.on('refresh', refresh)
  transfers.on('change', () => {
    for (const tab of tabs)
      if (tab.panel.visible)
        void tab.panel.webview.postMessage({ type: 'tasks', tasks: transfers.items.slice(0, 30) })
  })
  async function pickScope(area: ResourceModule) {
    const labels = {
      workspace: tr('Current Workspace'),
      all: tr('All Environments'),
      connected: tr('Connected Only'),
      favorites: tr('Favorites'),
    }
    const selected = await v.window.showQuickPick(
      resourceScopes.map((scope) => ({
        scope,
        label: (resources.scope(area) === scope ? '$(check) ' : '') + labels[scope],
      })),
      { title: tr('Resource Scope') },
    )
    if (selected) resources.filter(area, selected.scope)
  }
  for (const area of ['files', 'git', 'terminal'] as const) register(area + 'Scope', () => pickScope(area))
  register('connectEnvironment', (kind?: unknown) =>
    chooseEnvironment(sessions, kind === 'wsl' || kind === 'docker' ? kind : undefined),
  )
  register('forgetEnvironment', async () => {
    const host = await v.window.showQuickPick([...sessions.targets.keys()], {
      title: tr('Forget Environment…'),
    })
    if (host) await sessions.forget(host)
  })
  register('connect', (arg?: Item | string) => sessions.connect(selectHost(arg)).then(() => undefined))
  register('disconnect', async (arg?: Item) => {
    const host = selectHost(arg) || (await sessions.choose())
    if (host) sessions.close(host)
  })
  register('config', () => v.commands.executeCommand('vscode.open', v.Uri.file(configPath(sessions.config))))
  register('interactive', async (arg?: Item | string) => {
    let host = selectHost(arg)
    if (host === undefined) {
      const visible = resources.visible('terminal')
      const choice = await v.window.showQuickPick(
        [
          { label: '$(filter) ' + tr('Resource Scope'), host: undefined },
          ...resources
            .environments()
            .filter((e) => visible(e.host))
            .map((e) => ({
              label: e.name || e.host,
              host: e.host,
              description: e.local ? tr('Local') : tr(e.status),
            })),
        ],
        { title: tr('Open Terminal') },
      )
      if (!choice) return
      if (choice.host === undefined) {
        await pickScope('terminal')
        return v.commands.executeCommand(id + 'interactive')
      }
      host = choice.host
    }
    if (host === '') return v.window.createTerminal({ cwd: v.Uri.file(homedir()) }).show()
    if (host && (sessions.targets.has(host) || sessions.discovery.lookup(host) || native?.host === host)) {
      const s = await sessions.connect(host)
      if (s) ops.terminal({ host, path: s.home })
    } else if (host) ops.terminal({ host, path: '/' }, true)
  })
  register('refresh', async () => {
    drives = undefined
    await sessions.load()
    refresh()
  })
  register('hidden', async () => {
    await tree.toggleHidden()
    refresh()
  })
  register('forward', (arg?: Item | string) => tunnelPanel.show(selectHost(arg)))
  register('addForward', (arg?: Item | string) => tunnelPanel.show(selectHost(arg), true))
  for (const name of ['cron', 'services', 'pause'] as const)
    register(name, async (arg?: Item) => {
      const s =
        name === 'pause' && !arg && visibleMonitor?.host !== undefined
          ? sessions.monitor(visibleMonitor.host)
          : await current(arg)
      if (s) return name === 'pause' ? s.toggle() : ops[name](s)
    })
  register('monitor', (arg?: Item | string) =>
    showMonitor(selectHost(arg) ?? visibleMonitor?.host, selectHost(arg) !== undefined),
  )
  register('task', (task: TransferInfo) => task && showTask(task, sessions))
  register('cancelHostTasks', (item: { host: string }) => {
    if (typeof item?.host === 'string') transfers.disconnect(item.host)
  })
  register('groupTasks', () => {
    transfers.groupBy = transfers.groupBy === 'host' ? 'type' : 'host'
    transfers.emit('change')
  })
  register('cancel', (task: TransferInfo) => task && transfers.cancel(task.id))
  register('retry', (task: TransferInfo) => task && transfers.retry(task.id))
  const fileActions: (Action | 'copyRelativePath' | 'findInFolder' | 'revealInOS' | 'localProperties')[] = [
    'open',
    'explore',
    'terminal',
    'newFile',
    'newFolder',
    'rename',
    'delete',
    'copy',
    'cut',
    'paste',
    'pin',
    'unpin',
    'upload',
    'download',
    'copyPath',
    'copyRelativePath',
    'revealInOS',
    'findInFolder',
    'localProperties',
    'properties',
    'search',
    'reveal',
  ]
  for (const action of fileActions)
    register(action, async (arg?: Item | { filesPane: 'workspace' | 'files' } | v.Uri, multi?: Item[]) => {
      if (arg instanceof v.Uri) {
        const loc = provider.locate(arg)
        if (action === 'explore' || action === 'search') return browse(loc, action === 'search')
        arg = { kind: 'root', label: basename(loc), loc }
      }
      const selection = arg && 'filesPane' in arg ? sidebar[arg.filesPane].selection : sidebar.selection
      const clicked = arg && 'kind' in arg ? arg : undefined
      if (action === 'explore' && clicked?.kind === 'host' && clicked.host) {
        return browse(tree.profiles.last(clicked.host) ?? { host: clicked.host, path: '/' })
      }
      const item = clicked || selection[0]
      if (arg && 'filesPane' in arg && !item?.loc) return
      const loc = item?.loc || native?.roots[0] || localHome
      if (
        action === 'terminal' &&
        !arg &&
        visibleMonitor?.target.visible &&
        visibleMonitor.host !== undefined
      ) {
        const s = sessions.monitor(visibleMonitor.host)
        if (s?.online) return ops.terminal({ host: s.host, path: s.home }, s.mode === 'windows')
      }
      const folder = item?.kind === 'file' ? parent(loc) : loc
      const chosen =
        multi?.length && (!clicked || multi.includes(clicked)) ? multi : clicked ? [clicked] : selection
      if (action === 'copyPath' || action === 'copyRelativePath') {
        const text = tree.pathText(chosen, action === 'copyRelativePath')
        if (text) await v.env.clipboard.writeText(text)
        return
      }
      if (action === 'findInFolder') {
        if (
          !item?.loc ||
          !['folder', 'project', 'root', 'pin', 'visit'].includes(item.kind) ||
          !tree.online(loc)
        )
          return
        const target = uri(loc)
        if (target.scheme !== scheme && v.workspace.getWorkspaceFolder(target))
          return v.commands.executeCommand('filesExplorer.findInFolder', target)
        return browse(loc, 'contents')
      }
      if (action === 'revealInOS') {
        if (item?.loc && !loc.host) return v.commands.executeCommand('revealFileInOS', v.Uri.file(loc.path))
        return
      }
      if (action === 'localProperties') {
        if (item?.loc && !loc.host) return actions.run('properties', folder, [loc])
        return
      }
      if (action === 'terminal' && item?.loc && !loc.host && !v.env.remoteName)
        return v.window.createTerminal({ cwd: v.Uri.file(folder.path) }).show()
      const items = chosen.flatMap((n) => (n.loc ? [n.loc] : []))
      if (
        ['cut', 'delete', 'rename'].includes(action) &&
        (!items.length || chosen.some((n) => !['file', 'folder'].includes(n.kind)))
      )
        return
      const multiple = ['cut', 'copy', 'delete', 'download'].includes(action)
      await actions.run(action, folder, multiple || !item?.loc ? items : [loc])
    })
  const attach = async () => {
    if (!native || native.mode === 'never') return
    const available = await native.connect()
    const s = sessions.attach()
    if (s && available) {
      if (settings().get('remote.autoMonitor', true) && !s.monitoring) startMonitor(s, 'native')
      await git.syncWorkspace()
    }
    refresh()
    return available
  }
  async function install(inMonitor = false) {
    if (!native) throw Error(tr('Open a Remote-SSH, WSL or Dev Container folder first.'))
    if (!v.workspace.isTrusted) throw Error(tr('Trust this workspace first'))
    if (native.mode === 'never') throw Error(native.unavailable)
    const updateBoards = () => {
      for (const board of boards) if (board.host === native.host) send(board)
    }
    if (!helperInstall) {
      helperInstallError = undefined
      helperNeedsReload = false
      helperInstall = Promise.resolve()
        .then(async () => {
          const vsix = v.Uri.joinPath(ctx.extensionUri, 'dist', 'resources-remote.vsix')
          await v.commands.executeCommand('workbench.extensions.installExtension', vsix)
          helperNeedsReload = !(await attach())
        })
        .catch((error) => {
          if (!(error instanceof v.CancellationError)) helperInstallError = message(error)
          throw error
        })
        .finally(() => {
          helperInstall = undefined
          updateBoards()
        })
      updateBoards()
    }
    try {
      await helperInstall
    } catch (error) {
      if (!inMonitor || native.info) throw error
      return
    }
    if (helperNeedsReload && !inMonitor)
      void v.window.showInformationMessage(
        tr('Reload this remote window to activate Resources Remote Helper.'),
      )
  }
  register('installHelper', () => install())
  const offer = async () => {
    if (!native || native.mode === 'never' || !v.workspace.isTrusted || (await attach())) return
    const button = tr('Install Remote Helper')
    const answer = await v.window.showInformationMessage(
      native.mode === 'always'
        ? native.unavailable
        : tr('Files is using VS Code. Install Resources Remote Helper on {0} for Monitor and Git?', native.host),
      button,
    )
    if (answer === button) await install()
  }
  if (native) {
    sessions.attach()
    ctx.subscriptions.push(
      v.workspace.onDidGrantWorkspaceTrust(() => safely(offer())),
      v.workspace.onDidChangeWorkspaceFolders(() => {
        refresh()
        safely(git.syncWorkspace())
      }),
      v.extensions.onDidChange(() => {
        if (!native.info && v.workspace.isTrusted) safely(attach())
      }),
    )
    safely(offer())
  }
  registerProfileManager(ctx, panel, render, sidebar, tree.profiles, storage, resources, browse, () =>
    git.recent.flatMap((x) => (x.loc ? [x.loc] : [])),
  )
  registerQuickStart(ctx, panel, render)
  await sessions.load()
  if (ctx.extensionMode === v.ExtensionMode.Test)
    return {
      sessions,
      tabs,
      boards,
      storage,
      tree,
      provider,
      get filesView() {
        return sidebar.files
      },
      sidebar,
      git,
    }
}
