import * as v from 'vscode'
import path from 'node:path'
import { existsSync } from 'node:fs'
import { tr } from '../i18n'
import { type Connections, safely } from '../core/connections'
import { resourceScopes, type Entry, type Location, type SearchOptions } from '../types'
import { Discovery, type Sink } from './discovery'
import { emptyQuery, type Query, type Scope } from './query'
import { basename, contains, parent, paths, type Storage } from './storage'
import { locationId } from './profiles'
import { SearchFolders, distinctFolders } from './searchFolders'
import { replaceResults } from './searchEdit'
import { uri, type RemoteFiles } from './provider'
import type { Tree, Item } from './tree'
import type { FileActions } from './actions'
import type { Transfers } from './transfers'

const config = () => v.workspace.getConfiguration('resources.search')
const id = 'resources.'
type Render = (web: v.Webview, root: v.Uri, kind: string) => void
type Register = (name: string, handler: (...args: any[]) => unknown) => unknown
function query(raw: any): Query {
  const q = { ...emptyQuery }
  for (const [k, value] of Object.entries(emptyQuery)) {
    if (typeof raw?.[k] !== typeof value) continue
    if (typeof value === 'string' && (/[\u0000\r\n]/.test(raw[k]) || raw[k].length > 2000))
      throw Error(tr('Invalid search input'))
    Object.assign(q, { [k]: raw[k] })
  }
  return q
}
function rgPath() {
  const exe = process.platform === 'win32' ? 'rg.exe' : 'rg'
  return (
    ['node_modules.asar.unpacked', 'node_modules']
      .flatMap((mod) =>
        [
          '@vscode/ripgrep/bin',
          '@vscode/ripgrep-' + process.platform + '-' + process.arch + '/bin',
          '@vscode/ripgrep-universal/bin/' + process.platform + '-' + process.arch,
        ].map((p) => path.join(v.env.appRoot, mod, p, exe)),
      )
      .find(existsSync) ?? exe
  )
}

export function registerSearch(
  ctx: v.ExtensionContext,
  sessions: Connections,
  fs: Storage,
  tree: Tree,
  actions: FileActions,
  provider: RemoteFiles,
  transfers: Transfers,
  render: Render,
  register: Register,
  browse: (loc: Location) => void,
  pickFolders: (title: string, extra: Location[]) => Promise<Location[]>,
  changedFiles: () => Location[],
) {
  const budget = () => ({
    memory: config().get('memoryMB', 128),
    disk: config().get('diskMB', 512),
    days: config().get('retentionDays', 30),
    limit: config().get('largeFolderThreshold', 50000),
  })
  const engine = new Discovery(fs, ctx.globalStorageUri.fsPath, budget, rgPath(), () =>
    config().get('everything', true),
  )
  const views = new Set<() => void>()
  const state = ctx.globalState
  const catalog = tree.resources
  const roots = (extra?: Location, background = false): Scope[] => {
    const scope = background ? 'workspace' : catalog.scope('search')
    const saved =
      scope === 'workspace' ? tree.profiles.active.roots : tree.profiles.all.flatMap((p) => p.roots)
    let list: Location[] = [...catalog.workspaceRoots(), ...saved]
    if (scope === 'connected') list = list.filter((x) => tree.online(x))
    if (scope === 'favorites') {
      const starred = new Set(catalog.favorites)
      list = [
        ...catalog.pins,
        ...list.filter((x) => starred.has(x.host)),
        ...catalog.recentRepos.flatMap((r) => (r.pin && r.loc ? [r.loc] : [])),
      ]
    }
    if (extra) list.push(extra)
    return [
      ...new Map(
        list.map((loc) => [
          locationId(loc),
          { host: loc.host, path: loc.path, id: locationId(loc), online: tree.online(loc) },
        ]),
      ).values(),
    ]
  }
  const folders = new SearchFolders(
    ctx.workspaceState,
    () => tree.profiles.active.id,
    () => roots(undefined, true),
  )
  const searchPanels = new Set<() => void>()
  const exclusions = () => 'resources.search.skip.' + tree.profiles.active.id
  const recent = 'resources.search.recent'
  const running = new Map<string, AbortController>()
  const run = async (
    root: Location,
    q: Query,
    signal: AbortSignal,
    mode: 'index' | 'browser' | 'quick' | 'query',
    sink: Sink,
    limit?: number,
  ) => {
    if (!tree.online(root)) return sink.partial(tr('Disconnected'))
    const task = transfers.track(root, mode === 'index' ? 'index' : 'search', signal)
    const key = exclusions(),
      excluded = state.get<Location[]>(key, []).filter((loc) => contains(root, loc) || contains(loc, root))
    const skip = (dir: Location) => excluded.some((x) => contains(x, dir))
    try {
      if (skip(root)) return sink.partial(tr('Excluded in this profile'))
      const large = async (dir: Location, n: number) => {
        const keep = tr('Continue'),
          skipOnce = tr('Skip Once'),
          forever = tr('Exclude from Profile')
        const pick = await Promise.race([
          v.window.showWarningMessage(
            tr(
              'Already checked {0} entries in {1}. Continue?',
              n,
              (dir.host || tr('Local')) + ' · ' + dir.path,
            ),
            keep,
            skipOnce,
            forever,
          ),
          new Promise<undefined>((resolve) =>
            task.signal.addEventListener('abort', () => resolve(undefined), { once: true }),
          ),
        ])
        task.signal.throwIfAborted()
        if (pick === forever) {
          excluded.push(dir)
          await state.update(key, [...state.get<Location[]>(key, []), { host: dir.host, path: dir.path }])
        }
        return pick === keep
      }
      const exclude = [q.exclude]
      if (mode === 'query' && q.ignore)
        for (const name of ['files', 'search']) {
          const patterns = v.workspace
            .getConfiguration(name, uri(root))
            .get<Record<string, unknown>>('exclude', {})
          for (const [pattern, on] of Object.entries(patterns)) if (on === true) exclude.push(pattern)
        }
      await engine.run(
        root,
        { ...q, exclude: exclude.filter(Boolean).join(',') },
        { ...sink, large, excluded: excluded.length ? skip : undefined },
        task.signal,
        roots(undefined, true).some((r) => contains(r, root)),
        mode,
        limit,
      )
    } catch (e) {
      if (!signal.aborted) sink.partial(task.signal.aborted ? tr('Canceled') : (e as Error).message)
    } finally {
      task.finish()
    }
  }
  let fingerprint = '',
    indexFingerprint = '',
    timer: NodeJS.Timeout | undefined
  const changed = (force = false) => {
    const all = roots(undefined, true).filter(
      (root) => root.host !== sessions.workspace?.host || sessions.workspace.info,
    )
    const stamp = JSON.stringify([
      tree.profiles.active.id,
      catalog.scope('search'),
      folders.snapshot().folders.map((f) => [locationId(f), tree.online(f)]),
      roots()
        .map((r) => [r.id, r.online])
        .sort(),
    ])
    if (force || stamp !== fingerprint) {
      fingerprint = stamp
      for (const f of views) f()
    }
    const backgroundStamp = JSON.stringify([tree.profiles.active.id, all.map((x) => [x.id, x.online])])
    if (!force && backgroundStamp === indexFingerprint) return
    indexFingerprint = backgroundStamp
    if (timer) clearTimeout(timer)
    for (const ctrl of running.values()) ctrl.abort()
    running.clear()
    if (!v.workspace.isTrusted) return
    timer = setTimeout(() => {
      for (const root of all) {
        if (!root.online || !root.host) continue
        const ctrl = new AbortController()
        running.set(root.id, ctrl)
        void run(root, emptyQuery, ctrl.signal, 'index', { push: () => {}, partial: () => {} }).finally(
          () => {
            if (running.get(root.id) === ctrl) running.delete(root.id)
          },
        )
      }
    }, 1800)
  }
  const clear = async () => {
    const rows = await engine.cache.info()
    const format = (list: typeof rows) =>
      [list.reduce((n, x) => n + x.memory, 0), list.reduce((n, x) => n + x.disk, 0)]
        .map((n) => (n / 1048576).toFixed(2) + ' MB')
        .join(' / ')
    const option = (label: string, list: typeof rows) => ({
      label,
      description: format(list),
      ids: list.map((x) => x.id),
    })
    const pick = await v.window.showQuickPick(
      [
        option(tr('Clear All Indexes'), rows),
        ...[...new Set(rows.map((x) => x.root.host))].map((host) =>
          option(
            host || tr('Local'),
            rows.filter((r) => r.root.host === host),
          ),
        ),
        ...[...new Map(rows.map((r) => [locationId(r.root), r.root])).values()].map((loc) =>
          option(
            (loc.host || tr('Local')) + ' · ' + loc.path,
            rows.filter((r) => locationId(r.root) === locationId(loc)),
          ),
        ),
        {
          label: tr('Reset Folder Exclusions for This Profile'),
          description: String(state.get<Location[]>(exclusions(), []).length),
          ids: undefined,
        },
      ],
      { title: tr('Clear Search Cache · Memory / Disk') },
    )
    if (!pick) return
    if (pick.ids) await engine.cache.clear(pick.ids)
    else {
      await state.update(exclusions(), undefined)
      changed(true)
    }
  }
  const open = (
    extra?: Location,
    initial?: { q: Query; ids?: string[] },
    saveTo?: string,
    presetRoots: Location[] = [],
  ) => {
    const panel = v.window.createWebviewPanel(
      'resources.searchPage',
      tr('Resources Search'),
      v.ViewColumn.Active,
      { retainContextWhenHidden: true },
    )
    panel.iconPath = v.Uri.joinPath(ctx.extensionUri, 'resources', 'search.svg')
    bind(panel, false, extra, initial, saveTo, presetRoots)
  }
  function bind(
    view: v.WebviewPanel | v.WebviewView,
    sidebar: boolean,
    extra?: Location,
    initial?: { q: Query; ids?: string[] },
    saveTo?: string,
    presetRoots: Location[] = [],
  ) {
    const originalProfile = tree.profiles.active.id
    let temporary =
      extra || presetRoots.length
        ? { folders: distinctFolders([...presetRoots, ...(extra ? [extra] : [])]), ids: initial?.ids }
        : undefined
    const selection = () => {
      if (originalProfile !== tree.profiles.active.id) temporary = undefined
      const current = folders.snapshot()
      if (!temporary) return current
      return {
        scope: 'custom' as const,
        folders: temporary.folders,
        ids: temporary.ids ?? temporary.folders.map(locationId),
      }
    }
    const offered = () =>
      selection().folders.map((loc) => ({
        ...loc,
        id: locationId(loc),
        online: tree.online(loc),
        kind: loc.host ? sessions.group(loc.host) : 'local',
        label: basename(loc),
      }))
    const web = view.webview
    let control: AbortController | undefined
    let hits: Entry[] = []
    let completed: Query | undefined
    let editing = false
    const post = (type: string, body = {}) => void web.postMessage({ type, ...body })
    function invalidate() {
      control?.abort()
      completed = undefined
      hits = []
    }
    function update() {
      invalidate()
      const { scope, ids } = selection()
      post('scopes', {
        roots: offered(),
        profile: tree.profiles.title(tree.profiles.all.find((x) => x.id === saveTo)),
        scope,
        ids,
        initial,
      })
      initial = undefined
    }
    const notify = () => {
      if (temporary) update()
      else for (const refresh of searchPanels) refresh()
    }
    searchPanels.add(update)
    views.add(update)
    const listener = web.onDidReceiveMessage((m) =>
      safely(
        (async () => {
          switch (m.type) {
            case 'ready':
              update()
              break
            case 'manager':
              return v.commands.executeCommand('resources.manageProfiles', 'environments')
            case 'scope': {
              if (m.scope !== 'workspace' && m.scope !== 'custom') return
              const previous = selection()
              const selected = previous.folders.filter((f) => previous.ids.includes(locationId(f)))
              temporary = undefined
              await folders.switchTo(m.scope, selected)
              notify()
              break
            }
            case 'checkFolders': {
              if (!Array.isArray(m.ids)) return
              const ids = offered()
                .map((f) => f.id)
                .filter((id) => m.ids.includes(id))
              if (temporary) temporary.ids = ids
              else await folders.check(ids)
              notify()
              break
            }
            case 'addFolders': {
              const profile = tree.profiles.active.id
              const before = selection()
              if (before.scope !== 'custom') return
              const added = await pickFolders(tr('Add Folders to Search…'), before.folders)
              if (!added.length || profile !== tree.profiles.active.id || !views.has(update)) return
              if (temporary) {
                temporary.folders = distinctFolders([...temporary.folders, ...added])
                temporary.ids = [...new Set([...before.ids, ...added.map(locationId)])]
              } else await folders.add(added)
              notify()
              break
            }
            case 'removeFolder': {
              if (temporary) {
                temporary.folders = temporary.folders.filter((f) => locationId(f) !== m.id)
                temporary.ids = temporary.ids?.filter((i) => i !== m.id)
              } else await folders.remove(m.id)
              notify()
              break
            }
            case 'preview': {
              const hit = hits[m.index]
              if (!hit?.line || !tree.online(hit)) return
              const signal = control?.signal
              try {
                const resource = uri(hit)
                const doc = v.workspace.textDocuments.find((d) => d.uri.toString() === resource.toString())
                const start = Math.max(0, hit.line - 16)
                const text = doc ? doc.getText() : (await fs.read(hit, 2 * 1024 * 1024)).toString('utf8')
                if (!signal?.aborted)
                  post('preview', {
                    index: m.index,
                    start,
                    lines: text.split(/\r?\n/).slice(start, start + 36),
                  })
              } catch {
                if (!signal?.aborted)
                  post('preview', { index: m.index, start: hit.line - 1, lines: [hit.excerpt] })
              }
              break
            }
            case 'replace': {
              if (editing || !completed?.content || !control || !v.workspace.isTrusted) return
              editing = true
              try {
                const signal = control.signal
                if (
                  (await replaceResults(hits, completed, m.replacement, !!m.preserve, signal)) &&
                  !signal.aborted
                )
                  update()
              } finally {
                editing = false
              }
              break
            }
            case 'saveSearch': {
              const profile = tree.profiles.all.find((x) => x.id === saveTo) ?? tree.profiles.active
              const selected = offered()
                .filter((x) => Array.isArray(m.ids) && m.ids.includes(x.id))
                .map(({ host, path }) => ({ host, path }))
              if (!selected.length) break
              const name = await v.window.showInputBox({
                title: tr('Save Search'),
                prompt: tr('Stored locally with search terms and selected folders. Omit secrets.'),
              })
              if (name?.trim())
                await catalog.save('searches', profile.id, {
                  name: name.trim(),
                  query: query(m.q),
                  roots: selected,
                })
              break
            }
            case 'savedSearches':
              await pickSearch()
              break
            case 'cache':
              await clear()
              break
            case 'openPage':
              open(undefined, { q: query(m.q), ids: m.ids }, saveTo, temporary?.folders)
              break
            case 'quickFile':
              await quick()
              break
            case 'cancel':
              control?.abort()
              post('finished', { canceled: true })
              break
            case 'hit': {
              const item = hits[m.index]
              if (!item || !tree.online(item)) return
              if (m.action === 'locate') browse(item.directory ? item : parent(item))
              else if (m.action === 'copy' || m.action === 'cut')
                await actions.run(m.action, parent(item), [item])
              else await actions.open(item)
              break
            }
            case 'run': {
              const q = query(m.q)
              invalidate()
              control = new AbortController()
              const signal = control.signal
              hits = []
              post('begin')
              const selected = offered().filter((r) => Array.isArray(m.ids) && m.ids.includes(r.id))
              const only = q.openOnly || q.changedOnly ? filterLocations(q) : undefined
              const seen = new Set<string>()
              await Promise.all(
                selected.map(async (root) => {
                  const push = (list: Entry[]) => {
                    if (signal.aborted) return
                    const rows = []
                    for (const row of list) {
                      const key = locationId(row) + '/' + row.line
                      if (seen.has(key)) continue
                      seen.add(key)
                      rows.push({
                        index: hits.length,
                        label: row.name,
                        path: paths(root).relative(root.path, row.path),
                        line: row.line,
                        excerpt: row.excerpt,
                        directory: row.directory,
                        size: row.size,
                      })
                      hits.push(row)
                    }
                    if (rows.length) post('rows', { rows, id: root.id })
                  }
                  await run(root, q, signal, 'query', {
                    accept: only ? (loc) => only.has(locationId(loc)) : undefined,
                    push,
                    partial: (reason) => {
                      if (!signal.aborted) post('partial', { id: root.id, reason })
                    },
                  })
                }),
              )
              if (!signal.aborted) {
                completed = q
                post('finished')
              }
            }
          }
        })(),
      ),
    )
    view.onDidDispose(() => {
      searchPanels.delete(update)
      views.delete(update)
      listener.dispose()
      control?.abort()
    })
    render(web, ctx.extensionUri, sidebar ? 'searchSidebar' : 'searchPage')
  }
  function filterLocations(q: Query) {
    const ids = new Set<string>()
    const include = (resource: v.Uri) => {
      try {
        ids.add(locationId(provider.locate(resource)))
      } catch {
        /* Non-file tabs */
      }
    }
    if (q.openOnly) {
      for (const g of v.window.tabGroups.all)
        for (const t of g.tabs) {
          if (t.input instanceof v.TabInputText) include(t.input.uri)
          if (t.input instanceof v.TabInputTextDiff) include(t.input.modified)
        }
    } else {
      for (const f of changedFiles()) ids.add(locationId(f))
      const ext = v.extensions.getExtension('vscode.git')
      if (ext?.isActive && ext.exports?.enabled) {
        for (const repo of ext.exports.getAPI(1).repositories)
          for (const change of [
            ...repo.state.indexChanges,
            ...repo.state.workingTreeChanges,
            ...repo.state.mergeChanges,
            ...(repo.state.untrackedChanges ?? []),
          ])
            include(change.uri)
      }
    }
    return ids
  }
  async function quick() {
    const picker = v.window.createQuickPick<v.QuickPickItem & { loc: Location }>(),
      controller = new AbortController()
    const scope = roots().filter((r) => r.online)
    const items = new Map<string, v.QuickPickItem & { loc: Location }>()
    let redraw: NodeJS.Timeout | undefined,
      partial = false
    picker.matchOnDescription = true
    const labels = {
      all: tr('All Environments'),
      workspace: tr('Current Workspace'),
      connected: tr('Connected Only'),
      favorites: tr('Favorites'),
    }
    picker.title = tr('Go to File · Resources') + ' · ' + labels[catalog.scope('search')]
    picker.buttons = [{ iconPath: new v.ThemeIcon('filter'), tooltip: tr('Resource Scope') }]
    picker.onDidTriggerButton(() => {
      picker.hide()
      safely(
        (async () => {
          const chosen = await v.window.showQuickPick(
            resourceScopes.map((value) => ({ label: labels[value], value })),
            { title: tr('Resource Scope') },
          )
          if (chosen) catalog.filter('search', chosen.value)
          await quick()
        })(),
      )
    })
    picker.placeholder = tr('Type a file name or path')
    picker.busy = true
    const cancel = () => picker.hide()
    views.add(cancel)
    picker.onDidHide(() => {
      controller.abort()
      clearTimeout(redraw)
      views.delete(cancel)
      picker.dispose()
    })
    picker.onDidAccept(() => {
      const row = picker.selectedItems[0]
      if (row) {
        picker.hide()
        safely(actions.open(row.loc))
      }
    })
    picker.show()
    const paint = () => {
      redraw = undefined
      if (!controller.signal.aborted) picker.items = [...items.values()]
    }
    const push = (list: Location[]) => {
      for (const loc of list) {
        const key = locationId(loc)
        if (!items.has(key))
          items.set(key, {
            label: basename(loc),
            description: (loc.host || tr('Local')) + ' · ' + loc.path,
            loc,
          })
      }
      if (!redraw && !controller.signal.aborted) redraw = setTimeout(paint, picker.items.length ? 120 : 12)
    }
    try {
      const previous = state.get<Location[]>(recent, []).filter((x) => scope.some((r) => contains(r, x)))
      const recentJobs = Promise.all(
        previous.slice(0, 25).map(async (item) => {
          if ((await fs.existing(item).catch(() => undefined))?.directory === false) push([item])
        }),
      )
      await Promise.all([
        recentJobs,
        ...scope.map((root) =>
          run(
            root,
            { ...emptyQuery, kind: 'file', ignore: !!root.host },
            controller.signal,
            'quick',
            {
              push,
              partial: () => {
                partial = true
              },
            },
            60000,
          ),
        ),
      ])
    } finally {
      if (!controller.signal.aborted) {
        clearTimeout(redraw)
        paint()
        picker.busy = false
        if (partial) picker.title = tr('Go to File · Partial results')
      }
    }
  }
  async function pickSearch(key?: string, profileId?: string) {
    const profile = tree.profiles.all.find((p) => p.id === profileId) ?? tree.profiles.active
    const presets = catalog.library('searches').filter((x) => profile.searches?.includes(x.id))
    if (!presets.length) {
      await v.window.showInformationMessage(tr('No saved searches in this profile.'))
      return
    }
    const id =
      key ??
      (
        await v.window.showQuickPick(
          presets.map((x) => ({ label: x.name, id: x.id })),
          { title: tr('Saved Searches') },
        )
      )?.id
    const item = presets.find((x) => x.id === id)
    if (item)
      open(undefined, { q: query(item.query), ids: item.roots.map(locationId) }, profileId, item.roots)
  }
  register('openSavedSearch', pickSearch)
  register('searchAll', (profileId?: string) => {
    const p = tree.profiles.all.find((x) => x.id === profileId)
    if (p) open(undefined, { q: emptyQuery, ids: p.roots.map(locationId) }, p.id, p.roots)
    else open()
  })
  register('searchSidebar', () => v.commands.executeCommand(id + 'searchView.focus'))
  register('quickFile', quick)
  register('searchCache', clear)
  register('searchHere', (item: Item | v.Uri) => {
    const loc = item instanceof v.Uri ? provider.locate(item) : item.loc
    if (loc) open(loc, { q: { ...emptyQuery, ignore: false }, ids: [locationId(loc)] })
  })
  ctx.subscriptions.push(
    v.window.registerWebviewViewProvider(
      id + 'searchView',
      { resolveWebviewView: (view) => bind(view, true) },
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    v.workspace.onDidChangeWorkspaceFolders(() => changed()),
    v.workspace.onDidGrantWorkspaceTrust(() => changed(true)),
    v.window.onDidChangeActiveTextEditor((editor) => {
      if (!editor) return
      try {
        const loc = provider.locate(editor.document.uri)
        if (!roots().some((r) => contains(r, loc))) return
        const rows = state.get<Location[]>(recent, [])
        void state.update(
          recent,
          [loc, ...rows.filter((x) => locationId(x) !== locationId(loc))].slice(0, 60),
        )
      } catch {
        /* Non-file editors */
      }
    }),
    v.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('resources.search')) {
        safely(engine.cache.prune())
        changed(true)
      }
    }),
    tree.projects.onDidChangeTreeData!(() => changed()),
    sessions.onChange(() => changed()),
    catalog.subscribe((area) => {
      if (!area || area === 'search' || area === 'git') changed()
    }),
    {
      dispose: () => {
        clearTimeout(timer)
        for (const ctrl of running.values()) ctrl.abort()
      },
    },
  )
  safely(engine.cache.prune())
  changed()
  return {
    open: (loc: Location, m: any) =>
      open(loc, {
        ids: [locationId(loc)],
        q: query({ ...m, name: m.content ? '' : m.text, text: m.content ? m.text : '' }),
      }),
    async browser(
      loc: Location,
      text: string,
      content: boolean,
      signal: AbortSignal,
      options: SearchOptions,
      progress: (items: Entry[]) => void,
    ) {
      const rows: Entry[] = [],
        partial = new Set<string>()
      await run(
        loc,
        {
          ...emptyQuery,
          ...options,
          text,
          content,
          name: content ? '' : text,
          hidden: tree.hidden,
          ignore: false,
        },
        signal,
        'browser',
        {
          push: (list) => {
            rows.push(...list)
            progress(rows)
          },
          partial: (s) => partial.add(s),
        },
        300,
      )
      signal.throwIfAborted()
      if (partial.size)
        void v.window.showWarningMessage(tr('Partial results') + ' · ' + [...partial].slice(0, 3).join('\n'))
      return rows
    },
  }
}
