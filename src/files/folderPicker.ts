import * as v from 'vscode'
import { homedir } from 'node:os'
import type { Connections } from '../core/connections'
import { tr } from '../i18n'
import type { Location } from '../types'
import { AddressBar } from './address'
import { canonical, locationId } from './profiles'
import { basename, parent, paths, type Storage } from './storage'

const context = 'personalResources.addFolderPicker'
const focusContext = 'personalResources.addFolderCandidateFocused'
const command = 'personalResources.'
type Choice = v.QuickPickItem & {
  action: 'enter' | 'folder' | 'parent' | 'host' | 'connect' | 'locations' | 'finish' | 'system' | 'note'
  folder?: Location
  host?: string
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
    if (!name.includes(term)) continue
    const exact = name === term || name === term + ':\\'
    let rank = 3
    if (exact) rank = 0
    else if (name.startsWith(term)) rank = item.action === 'host' ? 1 : 2
    matches.push({ item, rank })
  }
  return matches.sort((a, b) => a.rank - b.rank).map(({ item }) => item)
}

export async function pickWorkspaceFolders(
  sessions: Connections,
  storage: Storage,
  title: string,
  shortcuts: Location[],
  useSystemPicker: boolean,
  initial?: Location,
): Promise<Location[]> {
  const picker = v.window.createQuickPick<Choice>()
  const address = new AddressBar(storage)
  const selected = new Map<string, Location>()
  const local = { host: '', path: homedir() }
  const remove = { iconPath: new v.ThemeIcon('close'), tooltip: tr('Remove from Selection') }
  const open = { iconPath: new v.ThemeIcon('chevron-right'), tooltip: tr('Browse This Folder') }
  const locations = { iconPath: new v.ThemeIcon('folder-library'), tooltip: tr('Folder Locations') }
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
  let pendingKey: 'tab' | 'enter' | 'next' | 'previous' | undefined
  let pendingHost: string | undefined
  let acting = false
  let suspended = false
  let closed = false
  let confirmed: Location[] = []
  let folderFocused = false
  let restoringChecks = false
  picker.ignoreFocusOut = true
  picker.keepScrollPosition = true
  picker.placeholder = tr('Folder path (use Space to select items)')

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
  const recommendations = (): Choice[] => {
    const options: Choice[] = []
    if (base.host && sessions.all.get(base.host)?.online) {
      const remoteHome = home(base.host)
      options.push(group('Current Server'), row(remoteHome, tr('Home Folder'), 'enter'))
      if (remoteHome.path !== '/') options.push(row({ host: base.host, path: '/' }, '/', 'enter'))
    }
    options.push(group(process.platform === 'win32' ? 'Local Drives' : 'File System Roots'))
    for (const root of roots.filter((loc) => paths(loc).parse(loc.path).root === loc.path))
      options.push({ ...row(root, root.path, 'enter'), description: undefined })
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
    const hosts = sessions.list()
    if (hosts.length)
      options.push(
        group(sessions.targets?.size ? 'Servers and Environments' : 'SSH Servers'),
        ...hosts.map(({ host, status }): Choice => ({
          label: (sessions.all.get(host)?.online ? '$(vm-connect) ' : '$(vm) ') + host,
          description: tr(status),
          action: 'host',
          host,
        })),
      )
    return options
  }

  const browsing = () => isPath(text) && pendingHost === undefined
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
    const caption = title + ' · ' + (base.host || tr('Local'))
    if (picker.title !== caption) picker.title = caption
    if (picker.canSelectMany !== browsing()) picker.canSelectMany = browsing()
    const buttons = browsing() ? [hidden ? hideHidden : showHidden, locations] : [locations]
    if (picker.buttons?.length !== buttons.length || buttons.some((b, i) => picker.buttons[i] !== b))
      picker.buttons = buttons
  }

  function render(keepFocus = false) {
    syncHeader()
    const old = keepFocus ? focused : undefined
    const finish: Choice = { label: '$(check) ' + tr('Add Selected ({0})', selected.size), action: 'finish' }
    const exit: Choice = { label: tr('Back to Locations'), action: 'locations' }
    const rows: Choice[] =
      pendingHost !== undefined
        ? [
            { label: '$(plug) ' + tr('Connect to {0}', pendingHost), host: pendingHost, action: 'connect' },
            exit,
          ]
        : browsing()
          ? candidates
          : recommendations()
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
      ...(!browsing() && selected.size ? [finish] : []),
      ...rows,
      ...(queue.length ? [group('Selected Folders'), ...queue] : []),
    ]
    const filtering = !browsing() && !!text.trim()
    picker.items = filtering ? filterLocations(items, text) : items
    preview = filtering ? picker.items[0] : candidates.find((item) => item.action === 'folder')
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
    if (!focused && choices[0].action === 'parent') return setFocus(choices[0])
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
    if (choice?.folder) enterFolder(choice.folder)
    else if (choice) void accept(choice)
    else if (target) void navigate(target)
  }

  async function update(value: string) {
    text = value
    // Typing must release Space immediately, even while a remote listing is pending.
    setKeyboardFocus(undefined)
    pendingHost = undefined
    pendingKey = undefined
    target = undefined
    const id = ++request
    if (!browsing()) {
      address.clear()
      candidates = []
      stopLoading()
      render()
      return
    }
    if (
      base.host &&
      process.platform === 'win32' &&
      (/^[a-z]:(?:[\\/]|$)/i.test(text) || text.startsWith('\\\\'))
    )
      base = local
    const folder = base
    try {
      target = address.resolve(folder, value)
    } catch {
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
    const result = await address.suggest(folder, value, hidden, true).catch(() => undefined)
    if (closed || id !== request) return
    stopLoading()
    const next = (result?.choices ?? []).map(({ path }) => row({ host: typed.host, path }))
    if (result && !result.prefix) next.unshift({ label: '..', action: 'parent', alwaysShow: true })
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
    syncChecks()
  }
  function goUp() {
    if (!target) return
    const up = parent(target)
    if (locationId(up) === locationId(target)) showLocations()
    else enterFolder(up)
  }
  function checked(choices: readonly Choice[]) {
    if (!browsing()) return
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
    for (const choice of picker.items) {
      if (choice.action !== 'folder' || !choice.folder) continue
      const id = locationId(choice.folder)
      if (checkedIds.has(id)) add(choice.folder)
      else selected.delete(id)
    }
    if (includesParent) syncChecks()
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
    if (!selected.size || closed || acting) return
    confirmed = [...selected.values()]
    picker.hide()
  }
  async function accept(choice: Choice | undefined) {
    if (!choice || acting || closed) return
    if (choice.action === 'parent') return goUp()
    if (choice.folder) return navigate(choice.folder)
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
          showLocations()
          pendingHost = choice.host
          render()
        }
      } else if (choice.action === 'connect' && choice.host) {
        const session = await sessions.connect(choice.host)
        if (closed) return
        showLocations()
        if (session?.online) enterFolder(home(choice.host))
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
      } else showLocations()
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
