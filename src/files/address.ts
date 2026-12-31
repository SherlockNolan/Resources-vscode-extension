import { tr, displayLanguage } from '../i18n'
import { homedir } from 'node:os'
import { child, paths, type Storage } from './storage'
import type { Location, PathChoice } from '../types'
import { DirectoryListings, type DirectoryLease } from './directories'
import { locationId } from './profiles'

type DirectoryItem = Pick<PathChoice, 'name' | 'directory'>
type Candidates = { entries: DirectoryItem[]; partial: boolean }

function addressInput(folder: Location, text: string) {
  if (typeof text !== 'string' || text.includes('\0')) throw new Error(tr('Invalid path'))
  if (folder.host && /^\/[a-z]:(?:\/|$)/i.test(folder.path))
    return text.replaceAll('\\', '/').replace(/^([a-z]:)(?=\/|$)/i, '/$1')
  return paths(folder).sep === '/' ? text : text.replaceAll('/', '\\')
}

export function addressTarget(folder: Location, text: string, home: string): Location {
  const system = paths(folder)
  const raw = addressInput(folder, text)
  const expanded = raw === '~' || raw.startsWith('~' + system.sep) ? system.join(home, raw.slice(1)) : raw
  const value = !folder.host && /^[a-z]:$/i.test(expanded) ? expanded + '\\' : expanded
  if (!folder.host && /^[a-z]:[^\\]/i.test(value))
    throw new Error(tr('Enter a backslash after the drive letter'))
  return { host: folder.host, path: system.resolve(folder.path, value) }
}

export class AddressBar {
  private cache?: { key: string; expires: number; candidates: Promise<Candidates>; lease: DirectoryLease }
  constructor(
    private storage: Storage,
    private directories = new DirectoryListings(storage),
  ) {}
  clear() {
    this.cache?.lease.dispose()
    this.cache = undefined
  }

  private read(folder: Location, page?: { next: boolean }) {
    const key = locationId(folder)
    if (!page?.next && this.cache?.key === key && this.cache.expires > Date.now())
      return this.cache.candidates
    // Acquire first so another request for the same path keeps its in-flight scan.
    const lease = this.directories.acquire(folder)
    this.clear()
    const { listing } = lease
    const candidates = Promise.resolve(page?.next ? listing.next() : listing.ensure())
      .then(() => {
        if (listing.error) throw listing.error
        return {
          entries: listing.items(true).map(({ name, directory }) => ({ name, directory })),
          partial: listing.more,
        }
      })
      .finally(() => {
        // The folder picker can continue a partial listing. Release it when it changes directories.
        if (!page || !listing.more || listing.error) lease.dispose()
      })
    this.cache = { key, expires: Date.now() + 3500, candidates, lease }
    candidates.catch(() => {
      if (this.cache?.candidates === candidates) this.clear()
    })
    return candidates
  }

  resolve(folder: Location, raw: string) {
    const home = folder.host ? this.storage.get(folder.host).home : homedir()
    return addressTarget(folder, raw, home)
  }

  async suggest(
    folder: Location,
    text: string,
    hidden: boolean,
    foldersOnly = false,
    page?: { limit: number; next: boolean },
  ) {
    const system = paths(folder)
    const input = addressInput(folder, text)
    if (!folder.host && input.startsWith('\\\\') && !folder.path.startsWith('\\\\'))
      throw new Error(tr('Press Enter to open the network share'))
    const target = this.resolve(folder, input)
    const last = input.split(system.sep).at(-1)
    const inside =
      !last || last === '.' || last === '..' || input === '~' || (!folder.host && /^[a-z]:$/i.test(input))
    const base = inside ? target : { host: folder.host, path: system.dirname(target.path) }
    const prefix = inside ? '' : system.basename(target.path)
    const query = prefix.toLocaleLowerCase()
    const rank = (name: string) =>
      name === prefix ? 0 : name.startsWith(prefix) ? 1 : name.toLocaleLowerCase().startsWith(query) ? 2 : 3
    const { compare } = new Intl.Collator(displayLanguage(), { numeric: true })
    const { entries, partial } = await this.read(base, page)
    const matches = entries
      .filter(
        ({ name, directory }) =>
          (!foldersOnly || directory) &&
          (hidden || prefix.startsWith('.') || !name.startsWith('.')) &&
          name.toLocaleLowerCase().includes(query),
      )
      .sort(
        (a, b) =>
          rank(a.name) - rank(b.name) || Number(b.directory) - Number(a.directory) || compare(a.name, b.name),
      )
    const choices: PathChoice[] = matches
      .slice(0, page?.limit ?? 120)
      .map((item) => ({ ...item, path: child(base, item.name).path }))
    return { choices, total: matches.length, prefix, partial }
  }
}
