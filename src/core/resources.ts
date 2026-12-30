import { randomUUID } from 'node:crypto'
import type { Memento } from 'vscode'
import { tr } from '../i18n'
import { locationId, type Profiles, type Profile, type Reference } from '../files/profiles'
import { contains } from '../files/storage'
import type { Query } from '../files/query'
import type { Tunnel } from '../tunnels/types'
import type { Connections } from './connections'
import {
  resourceScopes,
  type HostInfo,
  type Location,
  type ResourceModule,
  type ResourceScope,
} from '../types'

export type Snippet = { id: string; name: string; command: string; cwd: string }
export type SearchPreset = { id: string; name: string; query: Query; roots: Location[] }
type Library = { snippets: Snippet; searches: SearchPreset }
const libraryKey = (kind: keyof Library) => 'resources.library.' + kind
const starsKey = 'resources.favoriteEnvironments'

export function linkedHosts(p: Profile, repos: Location[], tunnels: Tunnel[]) {
  return new Set([
    ...p.roots.map((x) => x.host),
    ...repos.map((x) => x.host),
    ...tunnels.filter((t) => p.tunnels?.includes(t.id)).map((t) => t.host),
  ])
}

export function uniqueLocations(items: Location[]) {
  return [...new Map(items.map((x) => [locationId(x), { host: x.host, path: x.path }])).values()]
}

// Profile references are durable. Scope filters and live session state are window-local.
export class ResourceCatalog {
  tunnels: () => Tunnel[] = () => []
  workspaceRoots: () => Location[] = () => this.sessions.workspace?.roots ?? []
  private filters = new Map<ResourceModule, ResourceScope>()
  private listeners = new Set<(area?: ResourceModule) => void>()
  private subscription
  constructor(
    readonly profiles: Profiles,
    readonly sessions: Connections,
    private state: Memento,
  ) {
    this.subscription = profiles.subscribe(() => this.changed())
  }
  dispose() {
    this.subscription.dispose()
    this.listeners.clear()
  }
  subscribe(listener: (area?: ResourceModule) => void) {
    this.listeners.add(listener)
    return {
      dispose: () => {
        this.listeners.delete(listener)
      },
    }
  }
  changed(area?: ResourceModule) {
    for (const listener of this.listeners) listener(area)
  }
  get favorites() {
    return this.state.get<string[]>(starsKey, [])
  }
  get pins() {
    return this.state.get<Location[]>('pins', [])
  }
  get recentRepos() {
    return this.state.get<{ loc?: Location; pin?: boolean }[]>('git.recent', [])
  }
  get folders() {
    return uniqueLocations([
      ...this.workspaceRoots(),
      ...this.profiles.all.flatMap((p) => p.roots),
      ...this.pins,
      ...this.profiles.recent,
    ])
  }
  get repositories() {
    return uniqueLocations([
      ...this.profiles.all.flatMap((p) => this.profiles.repositories(p.id)),
      ...this.recentRepos.flatMap((x) => (x.loc ? [x.loc] : [])),
    ])
  }
  async favorite(host: string) {
    if (host && !this.sessions.aliases.includes(host))
      await this.sessions.discovery.remember(host, this.sessions)
    if (host && !this.sessions.aliases.includes(host) && !this.favorites.includes(host)) return
    const set = new Set(this.favorites)
    if (set.has(host)) set.delete(host)
    else set.add(host)
    await this.state.update(starsKey, [...set])
    this.changed()
  }
  links(p: Profile) {
    return linkedHosts(p, this.profiles.repositories(p.id), this.tunnels())
  }
  members(p: Profile) {
    return new Set([...(p.environments ?? []), ...this.links(p)])
  }
  async link(id: string, field: Reference, key: string, add: boolean) {
    const p = this.profiles.all.find((x) => x.id === id)
    if (!p) return
    const values = new Set(p[field] ?? [])
    if (values.has(key) === add) return
    if (add && field === 'environments') await this.sessions.discovery.remember(key, this.sessions)
    if (add) values.add(key)
    else values.delete(key)
    await this.profiles.update({ [field]: [...values] }, id)
  }
  async unlinkAll(field: Reference, key: string) {
    for (const p of this.profiles.all) if (p[field]?.includes(key)) await this.link(p.id, field, key, false)
  }
  library<K extends keyof Library>(kind: K): Library[K][] {
    return this.state.get<Library[K][]>(libraryKey(kind), [])
  }
  // Import per-profile snippets without exposing command text to a webview.
  async initialize() {
    for (const p of this.profiles.all) {
      if (p.snippets !== undefined) continue
      const old = this.state.get<Omit<Snippet, 'id'>[]>('resources.snippets.' + p.id, [])
      if (!old.length) continue
      const rows = old.map((s, i) => ({ ...s, id: 'legacy-' + p.id + '-' + i }))
      const all = new Map([...rows, ...this.library('snippets')].map((x) => [x.id, x]))
      await this.state.update(libraryKey('snippets'), [...all.values()])
      await this.profiles.update({ snippets: rows.map((x) => x.id) }, p.id)
      await this.state.update('resources.snippets.' + p.id, undefined)
    }
  }
  async save<K extends keyof Library>(
    kind: K,
    profileId: string,
    item: Omit<Library[K], 'id'>,
    key?: string,
  ) {
    const id = key ?? randomUUID()
    const entries = this.library(kind).filter((x) => x.id !== id)
    await this.state.update(libraryKey(kind), [...entries, { ...item, id }])
    await this.link(profileId, kind, id, true)
    this.changed()
    return id
  }
  async delete(kind: keyof Library, key: string) {
    await this.unlinkAll(kind, key)
    await this.state.update(
      libraryKey(kind),
      this.library(kind).filter((x) => x.id !== key),
    )
    this.changed()
  }
  scope(area: ResourceModule): ResourceScope {
    // Locations provides a way back to favorites outside the separate Resources Workspace tree.
    return (
      this.filters.get(area) ??
      (area === 'search' || (area !== 'files' && this.profiles.opened) ? 'workspace' : 'all')
    )
  }
  filter(area: ResourceModule, scope: ResourceScope) {
    if (!resourceScopes.includes(scope)) return
    this.filters.set(area, scope)
    this.changed(area)
  }
  visible(area: ResourceModule) {
    const scope = this.scope(area)
    if (scope === 'all') return (_: string) => true
    if (scope === 'connected')
      return (h: string) =>
        !h ||
        !!(area === 'monitor' || area === 'tunnels' ? this.sessions.monitor(h) : this.sessions.all.get(h))
          ?.online
    const current = this.members(this.profiles.active)
    if (this.sessions.workspace) current.add(this.sessions.workspace.host)
    const include =
      scope === 'favorites'
        ? new Set([
            ...this.favorites,
            ...this.pins.map((x) => x.host),
            ...this.recentRepos.flatMap((x) => (x.pin && x.loc ? [x.loc.host] : [])),
          ])
        : new Set([...current, ...this.workspaceRoots().map((x) => x.host)])
    return (h: string) => include.has(h)
  }
  repositoryFilter() {
    const scope = this.scope('git')
    const visible = this.visible('git')
    const p = this.profiles.active
    const roots = [...this.workspaceRoots(), ...p.roots]
    const saved = new Set(this.profiles.repositories(p.id).map(locationId))
    const pinned = new Set(this.recentRepos.flatMap((r) => (r.pin && r.loc ? [locationId(r.loc)] : [])))
    const favorites = new Set(this.favorites)
    return (loc: Location) => {
      if (scope === 'favorites')
        return (
          favorites.has(loc.host) ||
          pinned.has(locationId(loc)) ||
          this.pins.some((root) => contains(root, loc))
        )
      if (scope === 'workspace') return saved.has(locationId(loc)) || roots.some((r) => contains(r, loc))
      return visible(loc.host)
    }
  }
  environments(): HostInfo[] {
    const members = this.members(this.profiles.active)
    const fav = new Set(this.favorites)
    const all = this.sessions.monitorList()
    if (!all.some((h) => h.local)) all.unshift({ host: '', local: true, status: 'Not Connected' })
    return all.map((info) => {
      const host = info.host,
        target = this.sessions.targets.get(host)
      const kind = host ? this.sessions.group(host) : 'local'
      const owner = target?.kind === 'docker' ? target.owner : undefined
      const name = !host
        ? tr('Local')
        : target?.kind === 'docker'
          ? target.name + ' · ' + (owner || tr('Local')) + ' · ' + target.id.slice(0, 7)
          : (target?.name ?? host)
      return { ...info, name, kind, owner, included: members.has(host), favorite: fav.has(host) }
    })
  }
  discover(kind?: 'wsl' | 'docker') {
    this.sessions.discovery.request(() => {
      this.changed('files')
      this.changed('monitor')
    }, kind)
  }
  inventory() {
    return this.sessions.discovery.merge(this.environments(), this.sessions.targets)
  }
  hosts(area: 'files' | 'monitor', current?: string) {
    const visible = this.visible(area)
    const files = area === 'files' ? new Map(this.sessions.list().map((h) => [h.host, h])) : undefined
    return this.inventory().flatMap((info) => {
      if (files && info.local) return []
      if (!files && info.local && !['win32', 'linux'].includes(process.platform)) return []
      const outside = !visible(info.host)
      if (outside && info.host !== current) return []
      return [{ ...info, ...files?.get(info.host), outside }]
    })
  }
}
