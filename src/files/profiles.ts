import type { Memento } from 'vscode'
import { randomUUID } from 'node:crypto'
import { displayLanguage, tr } from '../i18n'
import { contains, paths } from './storage'
import type { Entry, Location } from '../types'

export const profileSections = [
  'environments',
  'roots',
  'repositories',
  'tunnels',
  'snippets',
  'searches',
] as const
export type ProfileSection = (typeof profileSections)[number]
export type Reference = Exclude<ProfileSection, 'roots' | 'repositories'>
export type ProjectOrder = 'manual' | 'name' | 'recent' | 'frequent'
export type FileOrder = 'name' | 'mtime' | 'type' | 'size'
export interface Profile {
  id: string
  name: string
  roots: Location[]
  aliases?: Record<string, string>
  environments?: string[]
  tunnels?: string[]
  snippets?: string[]
  searches?: string[]
  grouped: boolean
  prefix: boolean
  order: ProjectOrder
  field: FileOrder
  descending: boolean
  discover?: boolean
}
interface Visit extends Location {
  time: number
  count: number
}

function fresh(id: string, name: string): Profile {
  return {
    id,
    name,
    roots: [],
    grouped: false,
    prefix: false,
    order: 'manual',
    field: 'name',
    descending: false,
  }
}
export function canonical(loc: Location): Location {
  const p = paths(loc)
  const path = p.resolve(loc.path)
  return { host: loc.host, path }
}
export function locationId(loc: Location) {
  const { host, path } = canonical(loc)
  return JSON.stringify([host, !host && process.platform === 'win32' ? path.toLowerCase() : path])
}
export function relocated<T extends Location>(loc: T, from: Location, to: Location): T {
  if (!contains(from, loc)) return loc
  const p = paths(from)
  return { ...loc, path: p.join(to.path, p.relative(from.path, loc.path)) }
}
export function closestRoot(roots: Location[], target: Location) {
  return roots.filter((r) => contains(r, target)).sort((a, b) => b.path.length - a.path.length)[0]
}
function collator() {
  return new Intl.Collator(displayLanguage(), { numeric: true, sensitivity: 'base' })
}
export function orderEntries(files: Entry[], profile: Profile) {
  const { field, descending } = profile
  const { compare } = collator()
  const type = (e: Entry) => (e.directory ? '' : paths(e).extname(e.name))
  return files.sort((a, b) => {
    if (a.directory !== b.directory) return a.directory ? -1 : 1
    const delta =
      field === 'type'
        ? compare(type(a), type(b))
        : field === 'name'
          ? compare(a.name, b.name)
          : a[field] - b[field]
    return (descending ? -delta : delta) || compare(a.name, b.name)
  })
}

const listKey = 'files.profiles'
const selectedKey = 'files.activeProfile'
const visitsKey = 'files.recent'
const lastKey = 'files.lastFolders'
const collapsedKey = (id: string) => 'files.collapsedSections.' + id
const repositoryKey = (id: string) => 'git.profile.' + id
export class Profiles {
  // Remember the last choice for the picker, but opening a profile is window-local.
  private openedId?: string
  onOpen?: () => void
  onChange?: () => void
  prepareSwitch?: (next: Profile) => Promise<false | (() => void)>
  private selecting = Promise.resolve()
  private listeners = new Set<() => void>()
  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return {
      dispose: () => {
        this.listeners.delete(listener)
      },
    }
  }
  notify() {
    this.onChange?.()
    for (const listener of this.listeners) listener()
  }
  constructor(
    private global: Memento,
    private workspace: Memento,
  ) {}
  get all() {
    return this.global.get<Profile[]>(listKey, [fresh('default', '')])
  }
  title(p = this.active) {
    return p.name || tr('Default')
  }
  get active() {
    const list = this.all
    const id =
      this.openedId || this.workspace.get<string>(selectedKey) || this.global.get<string>(selectedKey)
    return list.find((p) => p.id === id) || list[0]
  }
  get opened() {
    return this.openedId ? this.all.find((p) => p.id === this.openedId) : undefined
  }
  collapsedSections(id: string) {
    return this.global.get<ProfileSection[]>(collapsedKey(id), [])
  }
  async setCollapsed(id: string, section: ProfileSection, collapsed: boolean) {
    if (!this.all.some((p) => p.id === id)) return
    const sections = new Set(this.collapsedSections(id))
    if (collapsed) sections.add(section)
    else sections.delete(section)
    await this.global.update(collapsedKey(id), sections.size ? [...sections] : undefined)
  }
  repositories(id: string) {
    return this.global.get<Location[]>(repositoryKey(id), [])
  }
  async trackRepository(loc: Location, open: boolean) {
    const profile = this.opened
    if (!profile) return
    const repos = this.repositories(profile.id)
    const key = locationId(loc)
    const saved = repos.some((r) => locationId(r) === key)
    if (saved === open) return
    await this.saveRepositories(
      profile.id,
      open ? [...repos, loc] : repos.filter((r) => locationId(r) !== key),
    )
  }
  async saveRepositories(id: string, locations: Location[]) {
    if (!this.all.some((p) => p.id === id)) return
    const unique = new Map(locations.map((loc) => [locationId(loc), canonical(loc)]))
    await this.global.update(repositoryKey(id), [...unique.values()])
    this.notify()
  }
  select(id: string, explicit = true) {
    const pending = this.selecting.then(() => this.open(id, explicit))
    this.selecting = pending.catch(() => {})
    return pending
  }
  private async open(id: string, explicit: boolean) {
    const next = this.all.find((p) => p.id === id)
    if (!next) return
    const apply = explicit ? await this.prepareSwitch?.(next) : undefined
    if (apply === false || !this.all.some((p) => p.id === id)) return
    await Promise.all([this.workspace.update(selectedKey, id), this.global.update(selectedKey, id)])
    this.openedId = id
    apply?.()
    this.notify()
    this.onOpen?.()
  }
  async create(name: string, template?: Profile, activate = true) {
    const id = randomUUID()
    const next = template ? { ...template, id, name } : fresh(id, name)
    if (template) await this.global.update(repositoryKey(id), this.repositories(template.id))
    await this.global.update(listKey, [...this.all, next])
    if (activate) await this.select(id)
    else this.notify()
    return id
  }
  async remove(id = this.active.id) {
    const rest = this.all.filter((p) => p.id !== id)
    if (!rest.length || rest.length === this.all.length) return
    const wasOpen = this.openedId === id
    await this.global.update(listKey, rest)
    await this.global.update('files.expanded.' + id, undefined)
    await this.global.update(collapsedKey(id), undefined)
    await this.global.update(repositoryKey(id), undefined)
    if (wasOpen) await this.select(rest[0].id, false)
    else this.notify()
  }
  async update(change: Partial<Omit<Profile, 'id'>>, id = this.active.id) {
    await this.global.update(
      listKey,
      this.all.map((p) => (p.id === id ? { ...p, ...change } : p)),
    )
    this.notify()
    if (change.discover !== undefined && id === this.openedId) this.onOpen?.()
  }
  async add(folders: Location[], id?: string) {
    const profile = id === undefined ? this.active : this.all.find((p) => p.id === id)
    if (!profile) return
    const roots = new Map(profile.roots.map((r) => [locationId(r), r]))
    for (const loc of folders) roots.set(locationId(loc), canonical(loc))
    await this.update({ roots: [...roots.values()] }, profile.id)
    // A delayed VS Code storage notification can replace the just-written snapshot.
    // Retry once, preserving the latest roots and any concurrent edits to this profile.
    const current = this.all.find((p) => p.id === profile.id)
    if (!current) return
    const saved = new Map(current.roots.map((r) => [locationId(r), r]))
    for (const loc of folders) saved.set(locationId(loc), canonical(loc))
    if (saved.size > current.roots.length) await this.update({ roots: [...saved.values()] }, profile.id)
    if (this.openedId === profile.id) this.onOpen?.()
    else if (id === undefined) await this.select(profile.id, false)
  }
  async forget(folders: Location[], id = this.active.id) {
    const profile = this.all.find((p) => p.id === id)
    if (!profile) return
    const ids = new Set(folders.map(locationId))
    const aliases = { ...profile.aliases }
    for (const key of ids) delete aliases[key]
    await this.update({ roots: profile.roots.filter((r) => !ids.has(locationId(r))), aliases }, id)
    if (this.openedId === id) this.onOpen?.()
  }
  async move(source: Location, target?: Location, profile = this.active) {
    const roots = this.ordered(profile)
    const from = roots.findIndex((r) => locationId(r) === locationId(source))
    const to = target ? roots.findIndex((r) => locationId(r) === locationId(target)) : roots.length - 1
    if (from < 0 || to < 0 || from === to) return
    if (profile.grouped && target && target.host !== source.host) return
    roots.splice(to, 0, ...roots.splice(from, 1))
    await this.update({ roots, order: 'manual' }, profile.id)
  }
  private get stats() {
    return this.global.get<Visit[]>('files.usage', [])
  }
  ordered(p = this.active) {
    const { compare } = collator()
    const by = new Map(this.stats.map((v) => [locationId(v), v]))
    const rank = (r: Location) => by.get(locationId(r))?.[p.order === 'recent' ? 'time' : 'count'] || 0
    return [...p.roots].sort((a, b) =>
      p.order === 'manual'
        ? 0
        : p.order === 'name'
          ? compare(
              p.aliases?.[locationId(a)] ?? paths(a).basename(a.path),
              p.aliases?.[locationId(b)] ?? paths(b).basename(b.path),
            )
          : rank(b) - rank(a),
    )
  }
  get recent() {
    return this.global.get<Location[]>(visitsKey, [])
  }
  last(host: string) {
    return this.global.get<Location[]>(lastKey, []).find((l) => l.host === host)
  }
  async setAlias(id: string, root: Location, value?: string) {
    const profile = this.all.find((p) => p.id === id)
    const key = locationId(root)
    if (!profile?.roots.some((r) => locationId(r) === key)) return
    const aliases = { ...profile.aliases }
    if (value === undefined) delete aliases[key]
    else aliases[key] = value
    await this.update({ aliases }, id)
  }

  async relocate(from: Location, to: Location) {
    const move = (loc: Location) => relocated(loc, from, to)
    const writes: Thenable<void>[] = []
    const updateList = (key: string) => {
      const items = this.global.get<Location[]>(key, [])
      const next = items.map(move)
      if (next.some((loc, i) => loc !== items[i])) {
        writes.push(this.global.update(key, [...new Map(next.map((r) => [locationId(r), r])).values()]))
      }
    }
    const profiles = this.all
    const next = profiles.map((profile) => {
      updateList(repositoryKey(profile.id))
      const roots = profile.roots.map(move)
      if (roots.every((r, i) => r === profile.roots[i])) return profile
      const aliases: Record<string, string> = {}
      profile.roots.forEach((root, i) => {
        const alias = profile.aliases?.[locationId(root)]
        if (alias) aliases[locationId(roots[i])] = alias
      })
      return { ...profile, aliases, roots: [...new Map(roots.map((r) => [locationId(r), r])).values()] }
    })
    if (next.some((p, i) => p !== profiles[i])) writes.push(this.global.update(listKey, next))
    for (const key of [visitsKey, lastKey, 'files.usage', 'pins']) updateList(key)
    if (!writes.length) return
    await Promise.all(writes)
    this.notify()
  }

  async clearRecent() {
    await Promise.all([
      this.global.update(visitsKey, []),
      this.global.update(lastKey, []),
      this.global.update('files.usage', []),
    ])
  }
  // Count deliberate navigation only. Tree reveals and background refreshes never update recents.
  async visit(folder: Location) {
    const loc = canonical(folder)
    const project = closestRoot(this.active.roots, loc)
    const writes = [
      this.global.update(
        visitsKey,
        [loc, ...this.recent.filter((r) => locationId(r) !== locationId(loc))].slice(0, 30),
      ),
      this.global.update(lastKey, [
        loc,
        ...this.global.get<Location[]>(lastKey, []).filter((r) => r.host !== loc.host),
      ]),
    ]
    if (project) {
      const stats = this.stats
      const key = locationId(project)
      const count = (stats.find((v) => locationId(v) === key)?.count || 0) + 1
      writes.push(
        this.global.update(
          'files.usage',
          [{ ...project, time: Date.now(), count }, ...stats.filter((v) => locationId(v) !== key)].slice(
            0,
            500,
          ),
        ),
      )
    }
    await Promise.all(writes)
  }
  expanded(profile: string, key: string) {
    return this.global.get<string[]>('files.expanded.' + profile, []).includes(key)
  }
  async expand(profile: string, key: string, open: boolean) {
    const name = 'files.expanded.' + profile
    const keys = new Set(this.global.get<string[]>(name, []))
    if (keys.has(key) === open) return
    if (open) keys.add(key)
    else keys.delete(key)
    await this.global.update(name, [...keys].slice(-500))
  }
}
