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
  action: 'enter' | 'folder' | 'host' | 'connect' | 'locations' | 'finish' | 'system' | 'note'
  folder?: Location
  host?: string
}

function atDirectory(text: string, separator: string) {
  return (
    text.endsWith(separator) ||
    (separator === '\\' && (text.endsWith('/') || /^[a-z]:$/i.test(text))) ||
    text === '~' ||
    text === '..' ||
    text === '.'
  )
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
  const up = { iconPath: new v.ThemeIcon('arrow-up'), tooltip: tr('Parent Directory') }
  let base = initial && (!initial.host || sessions.all.get(initial.host)?.online) ? initial : local
  let roots: Location[] = []
  let candidates: Choice[] = []
  let focused: Choice | undefined
  let target: Location | undefined
  let text = ''
  let request = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let pendingKey: 'tab' | 'next' | 'previous' | undefined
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
    alwaysShow: true,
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
        group('SSH Servers'),
        ...hosts.map(({ host, status }): Choice => ({
          label: (sessions.all.get(host)?.online ? '$(vm-connect) ' : '$(vm) ') + host,
          description: tr(status),
          action: 'host',
          host,
        })),
      )
    return options
  }

  const browsing = () => !!text.trim() && pendingHost === undefined
  const setFocus = (choice: Choice | undefined) => {
    focused = choice
    picker.activeItems = choice ? [choice] : []
    const selectable = browsing() && choice?.action === 'folder'
    if (selectable !== folderFocused) {
      folderFocused = selectable
      void v.commands.executeCommand('setContext', focusContext, selectable)
    }
  }
  const sameRow = (a: Choice, b: Choice) =>
    a.action === b.action &&
    a.host === b.host &&
    (a.folder && b.folder ? locationId(a.folder) === locationId(b.folder) : a.label === b.label)

  function render(keepFocus = false) {
    const old = keepFocus ? focused : undefined
    picker.title = title + ' · ' + (base.host || tr('Local'))
    picker.canSelectMany = browsing()
    picker.buttons = browsing() ? [up, locations] : [locations]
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
    const listed = new Set(rows.flatMap((choice) => (choice.folder ? [locationId(choice.folder)] : [])))
    const queue = [...selected.entries()]
      .filter(([id]) => !browsing() || !listed.has(id))
      .map(([, loc]) => ({
        ...row(loc, basename(loc), browsing() ? 'folder' : 'enter'),
        description: locationLabel(loc),
        buttons: [remove],
      }))
    restoringChecks = browsing() && selected.size > 0
    picker.items = [
      ...(!browsing() && selected.size ? [finish] : []),
      ...rows,
      ...(queue.length ? [group('Selected Folders'), ...queue] : []),
    ]
    syncChecks()
    setFocus(old ? picker.items.find((choice) => sameRow(choice, old)) : undefined)
  }

  function syncChecks() {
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
    setValue('')
    render()
  }
  function enterFolder(loc: Location) {
    base = canonical(loc)
    const sep = paths(loc).sep
    setValue(loc.path.endsWith(sep) ? loc.path : loc.path + sep)
  }
  function move(direction: 1 | -1) {
    if (acting) return
    if (picker.busy) {
      pendingKey = direction === 1 ? 'next' : 'previous'
      return
    }
    const choices = picker.items.filter((item) => item.action !== 'note')
    if (!choices.length) return
    const index = focused ? choices.indexOf(focused) : -1
    setFocus(
      choices[
        index < 0
          ? direction === 1
            ? 0
            : choices.length - 1
          : (index + direction + choices.length) % choices.length
      ],
    )
  }
  function tab() {
    if (acting) return
    if (picker.busy) {
      pendingKey = 'tab'
      return
    }
    const choice =
      focused ??
      candidates.find(
        (item) =>
          item.action === 'folder' &&
          item.folder &&
          (!target ||
            !atDirectory(text, paths(target).sep) ||
            locationId(item.folder) !== locationId(target)),
      )
    if (choice?.folder) enterFolder(choice.folder)
    else if (target) void navigate(target)
    else if (choice) void accept(choice)
  }

  function update(value: string) {
    text = value
    pendingHost = undefined
    pendingKey = undefined
    candidates = []
    target = undefined
    const id = ++request
    clearTimeout(timer)
    if (!text.trim()) {
      address.clear()
      picker.busy = false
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
      picker.busy = false
      render()
      return
    }
    const typed = target
    picker.busy = true
    render()
    timer = setTimeout(async () => {
      const inside = atDirectory(value, paths(typed).sep)
      const [result, stat] = await Promise.all([
        address.suggest(folder, value, true, true).catch(() => undefined),
        inside ? storage.stat(typed, true).catch(() => undefined) : undefined,
      ])
      if (closed || id !== request) return
      candidates = (result?.choices ?? []).map(({ path }) => row({ host: typed.host, path }))
      if (inside && stat?.directory)
        candidates.unshift({ ...row(typed, tr('Current Folder')), buttons: [] })
      picker.busy = false
      render()
      const key = pendingKey
      pendingKey = undefined
      if (key === 'tab') tab()
      else if (key) move(key === 'next' ? 1 : -1)
    }, 75)
  }

  function add(loc: Location) {
    selected.set(locationId(loc), canonical(loc))
  }
  function toggle() {
    if (focused?.action !== 'folder' || !focused.folder || !browsing()) return
    const id = locationId(focused.folder)
    if (selected.has(id)) selected.delete(id)
    else add(focused.folder)
    syncChecks()
  }
  function checked(choices: readonly Choice[]) {
    if (!browsing()) return
    const checkedIds = new Set(
      choices.flatMap((choice) =>
        choice.action === 'folder' && choice.folder ? [locationId(choice.folder)] : [],
      ),
    )
    if (restoringChecks) {
      // Quick Pick clears the old checkboxes as it replaces the list, then restores the checked items.
      if (checkedIds.size === selected.size && [...checkedIds].every((id) => selected.has(id)))
        restoringChecks = false
      return
    }
    for (const choice of picker.items) {
      if (choice.action !== 'folder' || !choice.folder) continue
      const id = locationId(choice.folder)
      if (checkedIds.has(id)) add(choice.folder)
      else selected.delete(id)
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
    if (!selected.size || closed || acting) return
    confirmed = [...selected.values()]
    picker.hide()
  }
  async function accept(choice: Choice | undefined) {
    if (!choice || acting || closed) return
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
    if (focused?.action === 'finish') finish()
    else if (focused) void accept(focused)
    else if (target) void navigate(target)
  }

  const subscriptions = [
    picker.onDidChangeValue((value) => {
      if (value !== text) update(value)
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
      if (button === up) {
        const loc = target ?? base
        void navigate(parent(loc))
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
