import * as v from 'vscode'
import { homedir } from 'node:os'
import type { Connections } from '../core/connections'
import { tr } from '../i18n'
import type { EnvironmentKind, HostInfo, Location } from '../types'
import { AddressBar } from './address'
import { canonical, locationId } from './profiles'
import { basename, parent, paths, type Storage } from './storage'
import type { Tree } from './tree'
import {
  environmentKey,
  environmentKinds,
  parseWorkspacePath,
  workspacePath,
  workspaceRoot,
  type WorkspaceAddress,
} from './workspacePaths'

const context = 'resources.addFolderPicker'
const focusContext = 'resources.addFolderCandidateFocused'
const command = 'resources.'
const batchSize = 120
const categories = {
  local: ['device-desktop', 'Local'],
  ssh: ['remote', 'SSH Servers'],
  wsl: ['terminal-linux', 'WSL'],
  docker: ['server-environment', 'Docker / Dev Containers'],
} as const
type Choice = v.QuickPickItem & {
  action:
    'enter' | 'folder' | 'parent' | 'host' | 'connect' | 'locations' | 'finish' | 'system' | 'note' | 'path'
  folder?: Location
  host?: string
  address?: string
}

function isPath(text: string) {
  return /[\\/]/.test(text) || /^[a-z]:/i.test(text) || ['~', '.', '..'].includes(text)
}

function filterLocations(items: Choice[], query: string) {
  const term = query.trim().toLowerCase()
  const matches = []
  for (const item of items) {
    if (item.action === 'note' || item.action === 'finish') continue
    const name = item.label.replace(/^\$\([^)]+\)\s*/, '').toLowerCase()
    if (!name.includes(term) && !item.host?.toLowerCase().includes(term)) continue
    const exact = name === term || name === term + ':\\'
    let rank = 3
    if (exact) rank = 0
    else if (name.startsWith(term)) rank = item.action === 'host' ? 1 : 2
    matches.push({ item: { ...item, alwaysShow: true }, rank })
  }
  return matches.sort((a, b) => a.rank - b.rank).map(({ item }) => item)
}

export async function pickWorkspaceFolders(
  sessions: Connections,
  storage: Storage,
  title: string,
  shortcuts: Location[],
  useSystemPicker: boolean,
  initial: Location | undefined,
  tree: Pick<Tree, 'resources' | 'directories'>,
): Promise<Location[]> {
  const picker = v.window.createQuickPick<Choice>()
  const address = new AddressBar(storage, tree.directories)
  const selected = new Map<string, Location>()
  const local = { host: '', path: homedir() }
  const remove = { iconPath: new v.ThemeIcon('close'), tooltip: tr('Remove from Selection') }
  const open = { iconPath: new v.ThemeIcon('chevron-right'), tooltip: tr('Browse This Folder') }
  const locations = { iconPath: new v.ThemeIcon('folder-library'), tooltip: tr('Folder Locations') }
  const selectCurrent = { iconPath: new v.ThemeIcon('add'), tooltip: tr('Select Current Folder') }
  const more = { iconPath: new v.ThemeIcon('arrow-down'), tooltip: tr('Load More') }
  const showHidden = { iconPath: new v.ThemeIcon('eye'), tooltip: tr('Show Hidden Files') }
  const hideHidden = { iconPath: new v.ThemeIcon('eye-closed'), tooltip: tr('Hide Hidden Files') }
  let hidden = false
  let base = initial && (!initial.host || sessions.all.get(initial.host)?.online) ? initial : local
  let roots: Location[] = []
  let candidates: Choice[] = []
  let focused: Choice | undefined
  let preview: Choice | undefined
  let target: Location | undefined
  let text = ''
  let request = 0
  let loading = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let pendingKey: 'tab' | 'enter' | 'next' | 'previous' | 'finish' | undefined
  let pendingHost: string | undefined
  let view: WorkspaceAddress | undefined
  let current: Location | undefined
  let limit = batchSize
  let continuation: 'matches' | 'directory' | undefined
  let hosts: HostInfo[] = []
  let acting = false
  let suspended = false
  let closed = false
  let confirmed: Location[] = []
  let folderFocused = false
  let restoringChecks = false
  picker.ignoreFocusOut = true
  picker.keepScrollPosition = true
  picker.placeholder = tr('Folder path, environment or resources://')

  function refreshHosts() {
    const known = sessions.list()
    // Monitor may have its own session. Only the Files session can browse a directory.
    const files = new Map(known.map((item) => [item.host, item]))
    hosts = tree.resources
      .inventory()
      .filter((h) => h.host && !h.stopped)
      .map((h) => ({ ...h, ...files.get(h.host) }))
  }
  refreshHosts()

  const locationLabel = (loc: Location) => (loc.host || tr('Local')) + ' · ' + loc.path
  const group = (label: string): Choice => ({
    label: tr(label),
    kind: v.QuickPickItemKind.Separator,
    action: 'note',
  })
  const row = (
    folder: Location,
    label = basename(folder),
    action: 'folder' | 'enter' = 'folder',
  ): Choice => ({
    label: '$(folder) ' + label,
    description: action === 'enter' ? locationLabel(folder) : undefined,
    alwaysShow: action === 'folder',
    action,
    folder,
    buttons: action === 'folder' ? [open] : [],
  })
  const home = (host: string): Location => ({ host, path: sessions.get(host).home || '/' })
  const categoryRows = () =>
    environmentKinds
      .filter((kind) => kind !== 'wsl' || process.platform === 'win32' || hosts.some((h) => h.kind === kind))
      .map((kind): Choice => ({
        label: '$(' + categories[kind][0] + ') ' + tr(categories[kind][1]),
        description: workspaceRoot + kind + '/',
        action: 'path',
        address: workspaceRoot + kind + '/',
      }))
  const hostRow = (h: HostInfo): Choice => ({
    label: (sessions.all.get(h.host)?.online ? '$(vm-connect) ' : '$(vm) ') + (h.name ?? h.host),
    description: tr(h.status),
    action: 'host',
    host: h.host,
  })
  const driveRows = () =>
    roots
      .filter((loc) => paths(loc).parse(loc.path).root === loc.path)
      .map((root) => ({ ...row(root, root.path, 'enter'), description: undefined }))
  function environments(kind: EnvironmentKind, filter: string): Choice[] {
    const matches = (name: string) => name.toLowerCase().includes(filter.toLowerCase())
    const items =
      kind === 'local'
        ? driveRows().filter((item) => matches(item.folder!.path))
        : hosts
            .filter(
              (h) => (h.kind ?? 'ssh') === kind && (matches(environmentKey(h)) || matches(h.name ?? '')),
            )
            .map(hostRow)
    if (!filter) items.unshift({ label: '..', action: 'path', address: workspaceRoot })
    return items
  }
  const recommendations = (): Choice[] => {
    const options: Choice[] = [group('Environments'), ...categoryRows()]
    if (base.host && sessions.all.get(base.host)?.online) {
      const remoteHome = home(base.host)
      options.push(group('Current Server'), row(remoteHome, tr('Home Folder'), 'enter'))
      if (remoteHome.path !== '/') options.push(row({ host: base.host, path: '/' }, '/', 'enter'))
    }
    options.push(group(process.platform === 'win32' ? 'Local Drives' : 'File System Roots'))
    options.push(...driveRows())
    options.push(row(local, tr('Home Folder'), 'enter'))
    if (useSystemPicker)
      options.push({
        label: '$(folder-opened) ' + tr('Choose Local Folders in System Dialog…'),
        action: 'system',
      })
    const recommended = [
      ...new Map(
        [base, ...shortcuts]
          .filter((loc) => !loc.host || sessions.all.get(loc.host)?.online)
          .map((loc) => [locationId(loc), loc]),
      ).values(),
    ]
    if (recommended.length)
      options.push(
        group('Recent and Recommended'),
        ...recommended.map((loc) => row(loc, basename(loc), 'enter')),
      )
    if (hosts.length) options.push(group('Servers and Environments'), ...hosts.map(hostRow))
    return options
  }

  const browsing = () => !!target && pendingHost === undefined
  function syncHighlight() {
    const highlighted = focused ?? preview
    if (picker.activeItems[0] === highlighted) return
    picker.activeItems = highlighted ? [highlighted] : []
  }
  function setKeyboardFocus(choice: Choice | undefined) {
    focused = choice
    // Keep Space out of the input on ".." too. Only folder rows can be toggled.
    const candidateFocused = browsing() && !!choice
    if (candidateFocused !== folderFocused) {
      folderFocused = candidateFocused
      void v.commands.executeCommand('setContext', focusContext, candidateFocused)
    }
  }
  function setFocus(choice: Choice | undefined) {
    setKeyboardFocus(choice)
    syncHighlight()
  }
  const sameRow = (a: Choice, b: Choice) =>
    a.action === b.action &&
    a.host === b.host &&
    (a.folder && b.folder ? locationId(a.folder) === locationId(b.folder) : a.label === b.label)

  function syncHeader() {
    let caption = title
    if (browsing() && !view) caption += ' · ' + (target?.host || tr('Local'))
    if (selected.size) caption += ' · ' + tr('{0} selected', selected.size)
    if (picker.title !== caption) picker.title = caption
    if (picker.canSelectMany !== browsing()) picker.canSelectMany = browsing()
    const buttons = [locations]
    if (browsing()) {
      buttons.unshift(hidden ? hideHidden : showHidden)
      if (continuation) buttons.unshift(more)
      if (current && !selected.has(locationId(current))) buttons.unshift(selectCurrent)
    }
    if (picker.buttons?.length !== buttons.length || buttons.some((b, i) => picker.buttons[i] !== b))
      picker.buttons = buttons
  }

  function locationRows(): Choice[] {
    if (pendingHost)
      return [
        { label: '$(plug) ' + tr('Connect to {0}', pendingHost), host: pendingHost, action: 'connect' },
        { label: tr('Back to Locations'), action: 'locations' },
      ]
    if (browsing()) return candidates
    if (view?.view === 'locations') {
      const filter = view.filter.toLowerCase()
      return categoryRows().filter((row) => row.address!.slice(workspaceRoot.length).startsWith(filter))
    }
    if (view?.view === 'environments') return environments(view.kind, view.filter)
    if (isPath(text))
      return [
        {
          label: '$(warning) ' + tr('Invalid path'),
          description: tr('Back to Locations'),
          action: 'locations',
        },
      ]
    return recommendations()
  }

  function render(keepFocus = false) {
    syncHeader()
    const old = keepFocus ? focused : undefined
    const finish: Choice = { label: '$(check) ' + tr('Add Selected ({0})', selected.size), action: 'finish' }
    const rows = locationRows()
    const listed = new Set(candidates.flatMap((choice) => (choice.folder ? [locationId(choice.folder)] : [])))
    const queue = [...selected.entries()]
      .filter(([id]) => !browsing() || !listed.has(id))
      .map(([, loc]) => ({
        ...row(loc, basename(loc), browsing() ? 'folder' : 'enter'),
        description: locationLabel(loc),
        buttons: [remove],
      }))
    restoringChecks = browsing() && selected.size > 0
    const items = [
      ...(!text && !pendingHost && selected.size ? [finish] : []),
      ...rows,
      ...(queue.length ? [group('Selected Folders'), ...queue] : []),
    ]
    const filtering = !isPath(text) && !pendingHost && !!text.trim()
    picker.items = filtering
      ? filterLocations(items, text)
      : !browsing() && text
        ? items.map((item) => ({ ...item, alwaysShow: true }))
        : items
    preview = browsing()
      ? candidates.find((item) => item.action === 'folder')
      : picker.items.find(
          (item) => item.action !== 'note' && item.label !== '..' && !item.buttons?.includes(remove),
        )
    syncChecks()
    setFocus(old ? picker.items.find((choice) => sameRow(choice, old)) : undefined)
  }

  function syncChecks() {
    if (!selected.size && !picker.selectedItems.length) return
    picker.selectedItems = browsing()
      ? picker.items.filter(
          (choice) => choice.action === 'folder' && choice.folder && selected.has(locationId(choice.folder)),
        )
      : []
  }

  function setValue(value: string) {
    if (picker.value !== value) picker.value = value
    if (text !== value) update(value)
  }
  function showLocations() {
    pendingHost = undefined
    if (text) setValue('')
    else render()
  }
  function enterFolder(loc: Location) {
    base = canonical(loc)
    if (view || !isPath(text)) {
      const uri = workspacePath(base, hosts)
      return setValue(uri.endsWith('/') ? uri : uri + '/')
    }
    const sep = paths(loc).sep
    setValue(loc.path.endsWith(sep) ? loc.path : loc.path + sep)
  }
  function move(direction: 1 | -1) {
    if (acting) return
    if (loading) {
      pendingKey = direction === 1 ? 'next' : 'previous'
      return
    }
    const choices = picker.items.filter((item) => item.action !== 'note')
    if (!choices.length) return
    if (!focused && direction === 1) return setFocus(preview ?? choices[0])
    if (!focused && choices[0].label === '..') return setFocus(choices[0])
    const index = focused ? choices.indexOf(focused) : 0
    setFocus(choices[(index + direction + choices.length) % choices.length])
  }
  function tab() {
    if (acting) return
    if (loading) {
      pendingKey = 'tab'
      return
    }
    const choice = focused ?? preview
    if (choice?.action === 'connect' || choice?.action === 'finish') return
    if (choice?.action === 'host' && choice.host && view?.view === 'environments') {
      return setValue(workspacePath({ host: choice.host, path: '/' }, hosts))
    }
    if (choice?.folder && (!choice.folder.host || sessions.all.get(choice.folder.host)?.online))
      enterFolder(choice.folder)
    else if (choice) void accept(choice)
    else if (target) void navigate(target)
  }

  async function update(value: string, loadMore = false) {
    if (closed) return
    const nextPage = loadMore && continuation === 'directory'
    limit = loadMore ? limit + batchSize : batchSize
    text = value
    // Typing must release Space immediately, even while a remote listing is pending.
    setKeyboardFocus(undefined)
    pendingHost = undefined
    pendingKey = undefined
    target = undefined
    current = undefined
    continuation = undefined
    view = undefined
    const id = ++request
    let folder = base
    let path = value
    try {
      if (text.toLowerCase().startsWith(workspaceRoot) || /^resources:\/$/i.test(text)) {
        view = parseWorkspacePath(text, hosts)
        if (view.view === 'folder') {
          path = view.path
          if (view.host && !sessions.all.get(view.host)?.online) pendingHost = view.host
          else if (base.host !== view.host) folder = view.host ? home(view.host) : local
        }
      } else if (/^[a-z][\w+.-]+:\/\//i.test(text)) throw Error(tr('Invalid path'))
      if (!pendingHost && (view ? view.view === 'folder' : isPath(text))) {
        if (
          !view &&
          folder.host &&
          process.platform === 'win32' &&
          (/^[a-z]:(?:[\\/]|$)/i.test(text) || text.startsWith('\\\\'))
        )
          folder = local
        target = address.resolve(folder, path)
        base = folder
      }
    } catch {
      view = undefined
    }
    if (!target) {
      address.clear()
      candidates = []
      stopLoading()
      render()
      return
    }
    const typed = target
    // Keep keyboard navigation queued even when a fast lookup never shows the spinner.
    if (!loading) {
      loading = true
      timer = setTimeout(() => {
        if (!closed && loading) picker.busy = true
      }, 300)
    }
    const result = await address
      .suggest(folder, path, hidden, true, { limit, next: nextPage })
      .catch(() => undefined)
    if (closed || id !== request) return
    stopLoading()
    const next = (result?.choices ?? []).map(({ path }) => row({ host: typed.host, path }))
    if (result) {
      if (result.total > result.choices.length) continuation = 'matches'
      else if (result.partial) continuation = 'directory'
      if (!result.prefix) {
        current = typed
        next.unshift({ label: '..', action: 'parent', alwaysShow: true })
      }
    }
    // Switch to multi-select with the results, without an intermediate empty list.
    if (
      !picker.canSelectMany ||
      next.length !== candidates.length ||
      next.some((item, i) => !sameRow(item, candidates[i]))
    ) {
      candidates = next
      render()
    } else {
      syncHeader()
      syncHighlight()
    }
    const key = pendingKey
    pendingKey = undefined
    if (key === 'tab') tab()
    else if (key === 'enter') enter()
    else if (key === 'finish') finish()
    else if (key) move(key === 'next' ? 1 : -1)
  }

  function stopLoading() {
    loading = false
    clearTimeout(timer)
    if (picker.busy) picker.busy = false
  }

  function add(loc: Location) {
    selected.set(locationId(loc), canonical(loc))
  }
  function toggle() {
    if (loading || focused?.action !== 'folder' || !focused.folder || !browsing()) return
    const id = locationId(focused.folder)
    if (selected.has(id)) selected.delete(id)
    else add(focused.folder)
    if (candidates.includes(focused)) {
      syncHeader()
      syncChecks()
    } else render(true)
  }
  function goUp() {
    if (!target) return
    const up = parent(target)
    if (locationId(up) !== locationId(target)) return enterFolder(up)
    if (view?.view === 'folder' && (target.host || process.platform === 'win32')) {
      const { host } = target
      const kind = host ? (hosts.find((h) => h.host === host)?.kind ?? 'ssh') : 'local'
      setValue(workspaceRoot + kind + '/')
    } else showLocations()
  }
  function checked(choices: readonly Choice[]) {
    if (!browsing() || loading) return
    const checkedIds = new Set(
      choices.flatMap((choice) =>
        choice.action === 'folder' && choice.folder ? [locationId(choice.folder)] : [],
      ),
    )
    const unchanged = checkedIds.size === selected.size && [...checkedIds].every((id) => selected.has(id))
    if (restoringChecks) {
      // Quick Pick clears the old checkboxes as it replaces the list, then restores the checked items.
      if (unchanged) restoringChecks = false
      return
    }
    // Native multi-select gives every row a checkbox, including the navigation row.
    const includesParent = choices.some((choice) => choice.action === 'parent')
    if (includesParent && unchanged) {
      goUp()
      return
    }
    let removedFromQueue = false
    for (const choice of picker.items) {
      if (choice.action !== 'folder' || !choice.folder) continue
      const id = locationId(choice.folder)
      if (checkedIds.has(id)) add(choice.folder)
      else if (selected.delete(id) && !candidates.includes(choice)) removedFromQueue = true
    }
    if (removedFromQueue) render(true)
    else {
      syncHeader()
      if (includesParent) syncChecks()
    }
  }

  async function navigate(loc: Location) {
    if (acting || closed) return
    acting = true
    const id = request
    try {
      if ((await storage.stat(loc, true)).directory) {
        if (!closed && id === request) enterFolder(loc)
      } else if (!closed && id === request) void v.window.showWarningMessage(tr('Select a valid directory'))
    } catch (error) {
      if (!closed && id === request)
        void v.window.showWarningMessage(error instanceof Error ? error.message : String(error))
    } finally {
      acting = false
    }
  }

  function finish() {
    if (closed || acting) return
    if (!selected.size) {
      if (loading) {
        pendingKey = 'finish'
        return
      }
      const typed = target
      if (current) add(current)
      else if (
        typed &&
        candidates.some((item) => item.folder && locationId(item.folder) === locationId(typed))
      )
        add(typed)
      else return
    }
    confirmed = [...selected.values()]
    picker.hide()
  }
  async function accept(choice: Choice | undefined) {
    if (!choice || acting || closed) return
    if (choice.action === 'parent') return goUp()
    if (choice.action === 'path' && choice.address) return setValue(choice.address)
    if (choice.action === 'finish') return finish()
    if (choice.folder) return navigate(choice.folder)
    const id = request
    acting = true
    try {
      if (choice.action === 'locations') {
        showLocations()
      } else if (choice.action === 'system') {
        suspended = true
        picker.hide()
        try {
          await v.commands.executeCommand('setContext', context, false)
          const folders = await v.window.showOpenDialog({
            title,
            openLabel: tr('Add to Selection'),
            canSelectMany: true,
            canSelectFiles: false,
            canSelectFolders: true,
            defaultUri: v.Uri.file(local.path),
          })
          for (const folder of folders ?? [])
            if (folder.scheme === 'file') add({ host: '', path: folder.fsPath })
        } finally {
          await v.commands.executeCommand('setContext', context, true)
          suspended = false
          showLocations()
          picker.show()
        }
      } else if (choice.action === 'host' && choice.host) {
        if (sessions.all.get(choice.host)?.online) enterFolder(home(choice.host))
        else {
          pendingHost = choice.host
          render()
        }
      } else if (choice.action === 'connect' && choice.host) {
        const session = await sessions.connect(choice.host)
        if (closed || id !== request) return
        refreshHosts()
        if (session?.online) {
          if (view?.view === 'folder') void update(text)
          else enterFolder(home(choice.host))
        } else showLocations()
      }
    } catch (error) {
      if (!closed) void v.window.showWarningMessage(error instanceof Error ? error.message : String(error))
    } finally {
      acting = false
    }
  }
  function enter() {
    if (loading) {
      pendingKey = 'enter'
      return
    }
    const choice = focused ?? preview
    if (choice?.action === 'finish') finish()
    else if (choice) void accept(choice)
    else if (target) void navigate(target)
  }

  const subscriptions = [
    picker.onDidChangeValue((value) => {
      if (value !== text) update(value)
    }),
    picker.onDidChangeActive((items) => {
      // Native filtering can clear the active row before or after the value event.
      // A pending edit will choose its own match. Only repair a late clear.
      if (items.length || loading || picker.value !== text || !browsing() || !(focused ?? preview)) return
      const id = request
      setImmediate(() => {
        if (!closed && id === request && !picker.activeItems.length) syncHighlight()
      })
    }),
    picker.onDidChangeSelection(checked),
    picker.onDidAccept(() => {
      if (browsing()) finish()
      else {
        const choice = picker.selectedItems[0] ?? picker.activeItems[0]
        if (choice?.action === 'finish') finish()
        else void accept(choice)
      }
    }),
    picker.onDidTriggerButton((button) => {
      if (button === showHidden || button === hideHidden) {
        hidden = button === showHidden
        update(text)
      } else if (button === more && !loading) void update(text, true)
      else if (button === selectCurrent && current) {
        add(current)
        render(true)
      } else if (button === locations) showLocations()
    }),
    picker.onDidTriggerItemButton(({ button, item }) => {
      if (!item.folder) return
      if (button === open) void navigate(item.folder)
      else if (button === remove) {
        selected.delete(locationId(item.folder))
        render(true)
      }
    }),
    v.commands.registerCommand(command + 'completeFolderPath', tab),
    v.commands.registerCommand(command + 'nextFolderCandidate', () => move(1)),
    v.commands.registerCommand(command + 'previousFolderCandidate', () => move(-1)),
    v.commands.registerCommand(command + 'toggleFolderSelection', toggle),
    v.commands.registerCommand(command + 'enterFolderCandidate', enter),
    v.commands.registerCommand(command + 'finishFolderSelection', finish),
  ]
  subscriptions.push(
    tree.resources.subscribe((area) => {
      if (closed || (area && area !== 'files')) return
      refreshHosts()
      if (!browsing() && !pendingHost) void update(text)
    }),
  )
  try {
    await v.commands.executeCommand('setContext', context, true)
    return await new Promise<Location[]>((resolve) => {
      subscriptions.push(
        picker.onDidHide(() => {
          if (!suspended) {
            closed = true
            resolve(confirmed)
          }
        }),
      )
      render()
      picker.show()
      tree.resources.discover()
      void storage.roots().then(
        (localRoots) => {
          roots = localRoots
          if (!closed && !browsing() && pendingHost === undefined) render(true)
        },
        () => {},
      )
    })
  } finally {
    closed = true
    clearTimeout(timer)
    address.clear()
    subscriptions.forEach((subscription) => subscription.dispose())
    picker.dispose()
    await v.commands.executeCommand('setContext', context, false)
    await v.commands.executeCommand('setContext', focusContext, false)
  }
}
