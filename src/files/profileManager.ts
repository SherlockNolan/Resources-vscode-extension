import * as v from 'vscode'
import { report } from '../core/connections'
import { tr } from '../i18n'
import type { Location } from '../types'
import { locationId, type Profile, type Profiles, type ProfileSection } from './profiles'
import { basename, child, type Storage } from './storage'
import type { FilesSidebar } from './sidebar'

type Entry = Location & { key: string; name: string }
export type ManagedProfile = Omit<Profile, 'roots'> & {
  roots: Entry[]
  repositories: Entry[]
  collapsed: ProfileSection[]
}
export type ProfileState = { profiles: ManagedProfile[]; opened?: string; last: string }
const entry = (loc: Location): Entry => ({
  host: loc.host,
  path: loc.path,
  key: locationId(loc),
  name: basename(loc),
})
export function registerProfileManager(
  ctx: v.ExtensionContext,
  create: (kind: string, title: string) => v.WebviewPanel,
  render: (web: v.Webview, root: v.Uri, kind: string) => void,
  sidebar: FilesSidebar,
  profiles: Profiles,
  storage: Storage,
  recent: () => Location[],
) {
  let current: v.WebviewPanel | undefined
  const title = tr('Workspace Profiles')
  const snapshot = (): ProfileState => ({
    opened: profiles.opened?.id,
    last: profiles.active.id,
    profiles: profiles.all.map((p) => ({
      ...p,
      name: profiles.title(p),
      collapsed: profiles.collapsedSections(p.id),
      roots: profiles.ordered(p).map(entry),
      repositories: profiles.repositories(p.id).map(entry),
    })),
  })
  async function pickRepositories(p: Profile) {
    const known = new Map<string, Location>()
    for (const loc of [...recent(), ...profiles.all.flatMap((x) => profiles.repositories(x.id))])
      known.set(locationId(loc), loc)
    for (const loc of profiles.repositories(p.id)) known.delete(locationId(loc))
    const browse = { label: '$(folder-opened) ' + tr('Browse for Repository…'), loc: undefined }
    const choices = [
      browse,
      ...[...known.values()].map((loc) => ({
        label: '$(repo) ' + basename(loc),
        description: loc.host || tr('Local'),
        detail: loc.path,
        loc,
      })),
    ]
    const picked = known.size
      ? await v.window.showQuickPick(choices, {
          title: tr('Add Repository to {0}', profiles.title(p)),
          canPickMany: true,
          matchOnDescription: true,
          matchOnDetail: true,
        })
      : [browse]
    const result: Location[] = []
    for (const item of picked || []) {
      if (item.loc) result.push(item.loc)
      else {
        const folders = await sidebar.pickFolders(tr('Select Git repository folders'), p.roots)
        for (const folder of folders) {
          if (!(await storage.existing(child(folder, '.git'))))
            throw Error(tr('Select a Git repository root. No .git entry in {0}.', folder.path))
          result.push(folder)
        }
      }
    }
    return result
  }
  async function manage(m: any) {
    const p = profiles.all.find((x) => x.id === m.id)
    if (!p) return
    const id = p.id
    switch (m.type) {
      case 'select':
        await profiles.select(id)
        break
      case 'new':
      case 'copy':
      case 'rename': {
        const name = await sidebar.profileName(m.type, p)
        if (!name) return
        if (m.type !== 'rename') return profiles.create(name, m.type === 'copy' ? p : undefined, false)
        await profiles.update({ name }, id)
        break
      }
      case 'delete':
        await sidebar.deleteProfile(p)
        return
      case 'preference': {
        const { field, value } = m
        if (['grouped', 'prefix', 'discover', 'descending'].includes(field) && typeof value === 'boolean')
          await profiles.update({ [field]: value }, id)
        else if (field === 'order' && ['name', 'recent', 'frequent', 'manual'].includes(value))
          await profiles.update({ order: value }, id)
        else if (field === 'field' && ['name', 'mtime', 'type', 'size'].includes(value))
          await profiles.update({ field: value }, id)
        else return
        break
      }
      case 'addFolders': {
        const folders = await sidebar.pickFolders(tr('Add Folder to {0}', profiles.title(p)), p.roots)
        if (!folders.length) return
        await profiles.add(folders, id)
        break
      }
      case 'addRepositories': {
        const additions = await pickRepositories(p)
        if (!additions.length) return
        await profiles.saveRepositories(id, [...profiles.repositories(id), ...additions])
        if (profiles.opened?.id === id) profiles.onOpen?.()
        break
      }
      case 'move':
      case 'remove': {
        const repos = m.section === 'repositories'
        if (!repos && m.section !== 'roots') return
        const items = repos ? [...profiles.repositories(id)] : profiles.ordered(p)
        const i = items.findIndex((x) => locationId(x) === m.key)
        if (i < 0) return
        if (m.type === 'move') {
          const j = items.findIndex((x) => locationId(x) === m.target)
          if (j < 0 || j === i) return
          if (repos) items.splice(j, 0, ...items.splice(i, 1))
          else await profiles.move(items[i], items[j], p)
        } else if (repos) items.splice(i, 1)
        else await profiles.forget([items[i]], id)
        if (repos) {
          await profiles.saveRepositories(id, items)
          if (m.type === 'remove' && profiles.opened?.id === id) profiles.onOpen?.()
        }
        break
      }
      default:
        return
    }
    if (profiles.opened?.id === id) sidebar.profileChanged()
    return id
  }
  function bind(panel: v.WebviewPanel) {
    current = panel
    panel.title = title
    let busy = false
    const post = (selection?: string) => {
      if (current === panel && !busy)
        void panel.webview.postMessage({ type: 'profiles', ...snapshot(), selection })
    }
    profiles.onChange = () => post()
    panel.onDidChangeViewState(() => {
      if (panel.visible) post()
    })
    panel.onDidDispose(() => {
      if (current === panel) {
        current = undefined
        profiles.onChange = undefined
      }
    })
    panel.webview.onDidReceiveMessage(async (m) => {
      if (m?.type === 'ready') return post()
      if (m?.type === 'collapse') {
        if ((m.section === 'roots' || m.section === 'repositories') && typeof m.collapsed === 'boolean')
          await profiles.setCollapsed(m.id, m.section, m.collapsed).catch(report)
        return
      }
      if (busy || !m) return
      busy = true
      let selection: string | undefined
      try {
        selection = await manage(m)
      } catch (e) {
        report(e)
      } finally {
        busy = false
        post(selection)
      }
    })
    render(panel.webview, ctx.extensionUri, 'profiles')
  }
  ctx.subscriptions.push(
    v.commands.registerCommand('personalResources.manageProfiles', () =>
      current ? current.reveal() : bind(create('profileManager', title)),
    ),
    v.window.registerWebviewPanelSerializer('personalResources.profileManager', {
      async deserializeWebviewPanel(panel) {
        if (current) {
          panel.dispose()
          current.reveal()
        } else bind(panel)
      },
    }),
    { dispose: () => current?.dispose() },
  )
}
