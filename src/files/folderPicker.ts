import * as v from 'vscode'
import { homedir } from 'node:os'
import type { Connections } from '../core/connections'
import { displayLanguage, tr } from '../i18n'
import type { Location } from '../types'
import { addressTarget } from './address'
import { DirectoryListing } from './directories'
import { locationId } from './profiles'
import { basename, parent, type Storage } from './storage'

type FolderChoice = v.QuickPickItem & { folder?: Location; action?: 'add' | 'more' | 'retry' }
type DirectoryChoice = FolderChoice | 'back' | 'path' | 'locations'

export async function pickWorkspaceFolders(
  sessions: Connections,
  storage: Storage,
  title: string,
  shortcuts: Location[],
  useSystemPicker: boolean,
): Promise<Location[]> {
  for (;;) {
    const hosts = sessions.list()
    const machines: (v.QuickPickItem & { host?: string })[] = [
      { label: '$(device-desktop) ' + tr('Local'), host: '' },
    ]
    if (hosts.length) machines.push({ label: tr('SSH Servers'), kind: v.QuickPickItemKind.Separator })
    for (const { host, status } of hosts) {
      const connected = sessions.all.get(host)?.online
      machines.push({
        label: (connected ? '$(vm-connect) ' : '$(vm) ') + host,
        description: tr(status),
        detail: connected || status === 'Connecting' ? undefined : tr('Select to connect and browse folders'),
        host,
      })
    }
    const choice = await v.window.showQuickPick(machines, {
      title,
      placeHolder: tr('Select the computer or SSH server'),
      matchOnDescription: true,
    })
    const host = choice?.host
    if (host === undefined) return []
    if (host && !sessions.all.get(host)?.online) {
      if (sessions.all.get(host)?.state === 'Connecting') {
        void v.window.showInformationMessage(tr('Resources · Connecting to {0}', host))
        continue
      }
      const connect = tr('Connect')
      const confirmation = await v.window.showQuickPick([connect, tr('Cancel')], {
        title: tr('Connect to {0} to browse folders?', host),
      })
      if (confirmation !== connect) continue
      if (!(await sessions.connect(host))?.online) continue
    }
    const home = { host, path: host ? sessions.get(host).home || '/' : homedir() }
    if (!host && useSystemPicker) {
      const dirs = await v.window.showOpenDialog({
        title,
        openLabel: tr('Add This Folder'),
        canSelectMany: true,
        canSelectFiles: false,
        canSelectFolders: true,
        defaultUri: v.Uri.file(home.path),
      })
      return (dirs ?? []).filter((u) => u.scheme === 'file').map((u) => ({ host, path: u.fsPath }))
    }
    const folders = await browse(
      storage,
      home,
      title,
      shortcuts.filter((loc) => loc.host === host),
    )
    if (folders) return folders
  }
}

async function browse(storage: Storage, home: Location, title: string, shortcuts: Location[]) {
  const heading = title + ' · ' + (home.host || tr('Local'))
  let folder = home
  for (;;) {
    const choice = await pickDirectory(storage, heading, folder)
    if (choice === 'back') return
    if (!choice) return []
    let target: Location | undefined
    if (choice === 'locations') {
      const roots = home.host ? [{ host: home.host, path: '/' }] : await storage.roots()
      const locations = [
        ...new Map([home, ...roots, ...shortcuts].map((loc) => [locationId(loc), loc])).values(),
      ]
      target = (
        await v.window.showQuickPick(
          locations.map((loc) => ({ label: basename(loc), description: loc.path, loc })),
          { title: heading, placeHolder: tr('Choose a root or recent folder'), matchOnDescription: true },
        )
      )?.loc
    } else if (choice === 'path') {
      const value = await v.window.showInputBox({
        title: heading,
        prompt: tr('Enter a folder path on {0}', home.host || tr('Local')),
        value: folder.path,
      })
      if (value) {
        try {
          target = addressTarget(folder, value, home.path)
        } catch (error) {
          void v.window.showWarningMessage(error instanceof Error ? error.message : String(error))
        }
      }
    } else {
      target = choice.folder
    }
    if (!target) continue
    try {
      if (!(await storage.stat(target, true)).directory) {
        void v.window.showWarningMessage(tr('Select a valid directory'))
        continue
      }
    } catch (error) {
      void v.window.showWarningMessage(
        target.path + ' · ' + (error instanceof Error ? error.message : String(error)),
      )
      continue
    }
    if (typeof choice !== 'string' && choice.action === 'add') return [target]
    folder = target
  }
}

function pickDirectory(
  storage: Storage,
  title: string,
  folder: Location,
): Promise<DirectoryChoice | undefined> {
  const picker = v.window.createQuickPick<FolderChoice>()
  const listing = new DirectoryListing(folder, storage, () => 1000)
  const collator = new Intl.Collator(displayLanguage(), { numeric: true })
  const up = parent(folder)
  const locations = { iconPath: new v.ThemeIcon('folder-library'), tooltip: tr('Folder Locations') }
  const path = { iconPath: new v.ThemeIcon('edit'), tooltip: tr('Go to Folder Path…') }
  picker.title = title + ' · ' + folder.path
  picker.placeholder = tr('Type to filter folders')
  picker.buttons = [v.QuickInputButtons.Back, locations, path]
  picker.keepScrollPosition = true
  const update = () => {
    picker.busy = listing.loading
    const items: FolderChoice[] = []
    if (!picker.value) {
      items.push({
        label: '$(add) ' + tr('Add This Folder'),
        description: folder.path,
        folder,
        action: 'add',
      })
      if (locationId(up) !== locationId(folder))
        items.push({ label: '$(arrow-up) ' + tr('Parent Folder'), folder: up })
    }
    for (const item of listing
      .items(true)
      .filter((item) => item.directory || item.link)
      .sort((a, b) => collator.compare(a.name, b.name))) {
      items.push({
        label: (item.directory ? '$(folder) ' : '$(link) ') + item.name,
        folder: { host: item.host, path: item.path },
      })
    }
    if (listing.error) {
      const detail = listing.error instanceof Error ? listing.error.message : String(listing.error)
      items.push({ label: '$(warning) ' + tr('Retry loading'), detail, action: 'retry', alwaysShow: true })
    } else if (listing.more && !listing.loading) {
      items.push({ label: '$(more) ' + tr('Load More'), action: 'more', alwaysShow: true })
    }
    const active = picker.activeItems[0]
    picker.items = items
    const match = active && items.find((item) => item.label === active.label)
    if (match) picker.activeItems = [match]
  }
  return new Promise((resolve) => {
    let result: DirectoryChoice | undefined
    const subscriptions = [
      picker.onDidTriggerButton((button) => {
        result = button === locations ? 'locations' : button === path ? 'path' : 'back'
        picker.hide()
      }),
      picker.onDidAccept(() => {
        const choice = picker.selectedItems[0]
        if (!choice) return
        if (choice.action === 'more' || choice.action === 'retry') return void listing.next()
        result = choice
        picker.hide()
      }),
      picker.onDidChangeValue(update),
      picker.onDidHide(() => {
        listing.listeners.delete(update)
        listing.cancel()
        subscriptions.forEach((subscription) => subscription.dispose())
        picker.dispose()
        resolve(result)
      }),
    ]
    listing.listeners.add(update)
    picker.show()
    void listing.ensure()
  })
}
