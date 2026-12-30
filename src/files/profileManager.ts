import * as v from 'vscode'
import { report } from '../core/connections'
import { tr } from '../i18n'
import type { ResourceCatalog } from '../core/resources'
import { chooseEnvironment, EnvironmentDiscovery, type ManagedEnvironment } from '../core/environments'
import { configPath } from '../core/ssh'
import { sshConfiguration } from './sshConfiguration'
import { targetAddress } from '../tunnels/types'
import { confirm } from '../operations'
import type { Location } from '../types'
import {
  profileSections,
  type Reference,
  locationId,
  type Profile,
  type Profiles,
  type ProfileSection,
} from './profiles'
import { basename, child, type Storage } from './storage'
import type { FilesSidebar } from './sidebar'

type Entry = Location & { key: string; name: string }
export type ManagedProfile = Omit<Profile, 'roots'> & {
  roots: Entry[]
  repositories: Entry[]
  linked: string[]
  collapsed: ProfileSection[]
}
export type Asset = { key: string; name: string; detail: string; host?: string }
export type Inventory = {
  environments: ManagedEnvironment[]
  discovery: EnvironmentDiscovery['status']
  roots: Entry[]
  repositories: Entry[]
  tunnels: Asset[]
  snippets: Asset[]
  searches: Asset[]
  canWSL: boolean
}
const modernSetting = 'workbench.experimental.modernUI'
const densitySetting = 'window.density.layout'
const uppercaseSetting = 'workbench.experimental.modernUIUppercaseViewHeaders'

function managerAppearance() {
  const config = v.workspace.getConfiguration()
  const modern = config.get<boolean>(modernSetting, false)
  return {
    modern,
    compact: modern && config.get<string>(densitySetting) === 'compact',
    uppercase: !modern || config.get<boolean>(uppercaseSetting, false),
  }
}
export type ProfileState = {
  inventory: Inventory
  profiles: ManagedProfile[]
  opened?: string
  last: string
  appearance: ReturnType<typeof managerAppearance>
}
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
  resources: ResourceCatalog,
  browse: (loc?: Location) => void,
  recent: () => Location[],
) {
  let current: v.WebviewPanel | undefined
  const title = tr('Resources Manager')
  const sessions = resources.sessions
  let discovery = new EnvironmentDiscovery()
  const environments = () => discovery.merge(resources.environments(), sessions.targets)
  const inventory = (): Inventory => ({
    environments: environments(),
    discovery: { ...discovery.status },
    roots: resources.folders.map(entry),
    repositories: resources.repositories.map(entry),
    tunnels: resources.tunnels().map((t) => ({
      key: t.id,
      name: t.name || targetAddress(t),
      detail: [t.host, targetAddress(t), tr(t.phase)].join(' · '),
      host: t.host,
    })),
    snippets: resources
      .library('snippets')
      .map((s) => ({ key: s.id, name: s.name, detail: s.cwd || tr('Login folder') })),
    searches: resources
      .library('searches')
      .map((s) => ({ key: s.id, name: s.name, detail: tr('{0} folders', s.roots.length) })),
    canWSL: process.platform === 'win32',
  })
  const snapshot = (): ProfileState => ({
    appearance: managerAppearance(),
    inventory: inventory(),
    opened: profiles.opened?.id,
    last: profiles.active.id,
    profiles: profiles.all.map((p) => ({
      ...p,
      name: profiles.title(p),
      linked: [...resources.links(p)],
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
  async function addReferences(p: Profile, section: Reference) {
    const items = inventory()
    const choices: { label: string; description?: string; key?: string; action?: string }[] = []
    if (section === 'environments') {
      const known = resources.members(p)
      for (const e of items.environments)
        if (!known.has(e.host))
          choices.push({
            label: e.name || e.host,
            description: e.local ? tr('Local') : e.stopped ? tr('Stopped') : tr(e.status),
            key: e.host,
          })
      if (items.canWSL)
        choices.push({ label: '$(terminal-linux) ' + tr('Select a WSL distribution'), action: 'wsl' })
      choices.push({ label: '$(server-environment) ' + tr('Select a running container'), action: 'docker' })
    } else {
      for (const item of items[section])
        if (!p[section]?.includes(item.key))
          choices.push({ label: item.name, description: item.detail, key: item.key })
      choices.push({
        label:
          section === 'snippets'
            ? tr('New Snippet…')
            : section === 'searches'
              ? tr('Open Search to Save a Query')
              : tr('Manage Port Forwards'),
        action: 'create',
      })
    }
    const picks = await v.window.showQuickPick(choices, {
      title: tr('Add to {0}', profiles.title(p)),
      canPickMany: true,
      matchOnDescription: true,
    })
    for (const choice of picks ?? []) {
      if (choice.action === 'create') {
        if (section === 'snippets')
          await v.commands.executeCommand('personalResources.manageSnippet', p.id, '')
        else if (section === 'searches') await v.commands.executeCommand('personalResources.searchAll', p.id)
        else await v.commands.executeCommand('personalResources.forward')
        continue
      }
      const host = choice.action
        ? await chooseEnvironment(sessions, choice.action === 'wsl' ? 'wsl' : 'docker', false)
        : choice.key
      if (host !== undefined) {
        if (section === 'environments') await discovery.remember(host, sessions)
        await resources.link(p.id, section, host, true)
      }
    }
  }
  async function addFromCatalog(section: ProfileSection, key: string) {
    if (typeof key !== 'string' || !['environments', 'roots', 'repositories', 'tunnels'].includes(section))
      return
    const items = inventory()
    const item =
      section === 'environments'
        ? items.environments.find((e) => e.host === key)
        : items[section].find((x) => x.key === key)
    if (!item) return
    const name = item.name ?? (key || tr('Local'))
    const location = section === 'roots' || section === 'repositories'
    const choices = profiles.all.flatMap((p) => {
      if (location) {
        const rows = section === 'roots' ? p.roots : profiles.repositories(p.id)
        if (rows.some((loc) => locationId(loc) === key)) return []
      } else if (p[section]?.includes(key)) return []
      const linked = section === 'environments' && resources.links(p).has(key)
      return [
        {
          id: p.id,
          label: profiles.title(p),
          description: linked ? tr('Keep in profile independently') : undefined,
        },
      ]
    })
    if (!choices.length) {
      void v.window.showInformationMessage(tr('{0} is already in every workspace profile.', name))
      return
    }
    const target = await v.window.showQuickPick(choices, { title: tr('Add {0} to Workspace Profile', name) })
    if (!target) return
    // Use the normal add path, but keep the catalog and the previously previewed profile in place.
    await manage({ type: location ? 'location' : 'reference', id: target.id, section, key, action: 'add' })
  }
  async function manage(m: any) {
    const p = profiles.all.find((x) => x.id === m.id)
    if (!p) return
    const id = p.id
    switch (m.type) {
      case 'sshConfig':
      case 'addSshHost':
        await sshConfiguration(sessions.config, m.type === 'addSshHost')
        if (m.type === 'addSshHost') await sessions.load()
        return
      case 'settings':
        await v.commands.executeCommand('workbench.action.openSettings', '@ext:SherlockNolan.resources')
        return
      case 'accounts':
        await v.commands.executeCommand('personalResources.git.accounts')
        return
      case 'discover':
        await chooseEnvironment(sessions, m.kind === 'wsl' ? 'wsl' : 'docker', false)
        return
      case 'reference': {
        if (!profileSections.includes(m.section) || m.section === 'roots' || m.section === 'repositories')
          return
        const section = m.section as Reference
        if (m.action === 'pick') await addReferences(p, section)
        else if (typeof m.key === 'string') {
          if (m.action === 'remove') await resources.link(p.id, section, m.key, false)
          else if (section === 'environments') {
            const env = environments().find((e) => e.host === m.key)
            if (!env || (env.stopped && !['favorite', 'add'].includes(m.action))) return
            if (['add', 'favorite', 'connect', 'terminal', 'monitor', 'files'].includes(m.action))
              await discovery.remember(m.key, sessions)
            if (m.action === 'add') await resources.link(p.id, section, m.key, true)
            if (m.action === 'favorite') await resources.favorite(m.key)
            if (m.action === 'connect' && m.key) await sessions.connect(m.key)
            if (m.action === 'scan' && (env.local || sessions.all.get(env.host)?.online))
              await v.commands.executeCommand('personalResources.git.scan', { host: env.host })
            if (m.action === 'terminal')
              await v.commands.executeCommand('personalResources.interactive', env.host)
            if (m.action === 'monitor') {
              if (env.local) await sessions.chooseMonitor('')
              await v.commands.executeCommand('personalResources.monitor', env.host)
            }
            if (m.action === 'files') {
              const session = env.host ? await sessions.connect(env.host) : undefined
              if (!env.host || session)
                browse(
                  session
                    ? (session.workspace?.roots[0] ?? { host: env.host, path: session.home })
                    : undefined,
                )
            }
          } else {
            const item = inventory()[section].find((x) => x.key === m.key)
            if (!item) return
            if (m.action === 'add') await resources.link(p.id, section, item.key, true)
            if (m.action === 'open' && p[section]?.includes(item.key)) {
              if (section === 'tunnels')
                await v.commands.executeCommand('personalResources.forward', item.host)
              if (section === 'snippets')
                await v.commands.executeCommand('personalResources.manageSnippet', id, item.key)
              if (section === 'searches')
                await v.commands.executeCommand('personalResources.openSavedSearch', item.key, id)
            }
            if (
              m.action === 'delete' &&
              section === 'searches' &&
              (await confirm(tr('Delete from all profiles?'), item.name))
            )
              await resources.delete('searches', item.key)
          }
        }
        break
      }
      case 'location': {
        if (m.section !== 'roots' && m.section !== 'repositories') return
        const repo = m.section === 'repositories'
        const loc = (repo ? resources.repositories : resources.folders).find(
          (loc) => locationId(loc) === m.key,
        )
        if (!loc) return
        if (m.action === 'open') {
          if (repo) await v.commands.executeCommand('personalResources.git.open', { loc })
          else browse(loc)
        } else if (m.action === 'add') {
          if (repo) {
            await profiles.saveRepositories(id, [...profiles.repositories(id), loc])
            if (profiles.opened?.id === id) profiles.onOpen?.()
          } else await profiles.add([loc], id)
        }
        break
      }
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
    let scannedAt = 0
    const refresh = (kind?: 'docker' | 'wsl') => {
      if (panel.visible && v.workspace.isTrusted && (kind || Date.now() - scannedAt > 15000)) {
        if (!kind) scannedAt = Date.now()
        if (kind !== 'docker' && process.platform === 'win32')
          void discovery.refresh('wsl').then(() => post())
        if (kind !== 'wsl') void discovery.refresh('docker').then(() => post())
      }
      post()
    }
    const savedConfig = v.workspace.onDidSaveTextDocument((doc) => {
      if (doc.uri.scheme === 'file' && doc.uri.fsPath === v.Uri.file(configPath(sessions.config)).fsPath)
        void sessions.load().catch(report)
    })
    const listener = resources.subscribe(() => post())
    const live = sessions.onChange(() => post())
    const appearance = v.workspace.onDidChangeConfiguration((e) => {
      if ([modernSetting, densitySetting, uppercaseSetting].some((key) => e.affectsConfiguration(key))) post()
    })
    panel.onDidChangeViewState(() => {
      if (panel.visible) refresh()
    })
    panel.onDidDispose(() => {
      if (current === panel) {
        current = undefined
        discovery = new EnvironmentDiscovery()
      }
      savedConfig.dispose()
      listener.dispose()
      live.dispose()
      appearance.dispose()
    })
    panel.webview.onDidReceiveMessage(async (m) => {
      if (m?.type === 'ready') return refresh()
      if (m?.type === 'refreshEnvironments' && (m.kind === 'docker' || m.kind === 'wsl'))
        return refresh(m.kind)
      if (m?.type === 'collapse') {
        if (profileSections.includes(m.section) && typeof m.collapsed === 'boolean')
          await profiles.setCollapsed(m.id, m.section, m.collapsed).catch(report)
        return
      }
      if (busy || !m) return
      busy = true
      let selection: string | undefined
      try {
        if (m.type === 'addToProfile') await addFromCatalog(m.section, m.key)
        else selection = await manage(m)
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
