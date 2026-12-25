import { tr, displayLanguage } from '../i18n'
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { child, paths, type Storage } from './storage'
import { keyOf, type Location, type PathChoice } from '../types'

type DirectoryItem = Pick<PathChoice, 'name' | 'directory'>

export function addressTarget(folder: Location, text: string, home: string): Location {
  if (typeof text !== 'string' || text.includes('\0')) throw new Error(tr('Invalid path'))
  const system = paths(folder)
  const raw = system.sep === '/' ? text : text.replaceAll('/', '\\')
  const expanded = raw === '~' || raw.startsWith('~' + system.sep) ? system.join(home, raw.slice(1)) : raw
  const value = !folder.host && /^[a-z]:$/i.test(expanded) ? expanded + '\\' : expanded
  if (!folder.host && /^[a-z]:[^\\]/i.test(value))
    throw new Error(tr('Enter a backslash after the drive letter'))
  return { host: folder.host, path: system.resolve(folder.path, value) }
}

export class AddressBar {
  private cache?: { key: string; expires: number; entries: Promise<DirectoryItem[]> }
  constructor(private storage: Storage) {}
  clear() {
    this.cache = undefined
  }

  private read(folder: Location) {
    const key = keyOf(folder)
    if (this.cache?.key === key && this.cache.expires > Date.now()) return this.cache.entries
    // The dropdown only needs names and types. Avoid stat calls for every local child.
    const entries = folder.host
      ? this.storage
          .list(folder, true)
          .then((rows) => rows.map(({ name, directory }) => ({ name, directory })))
      : readdir(folder.path, { withFileTypes: true }).then((rows) =>
          rows.map((item) => ({ name: item.name, directory: item.isDirectory() })),
        )
    this.cache = { key, expires: Date.now() + 3500, entries }
    entries.catch(() => {
      if (this.cache?.entries === entries) this.clear()
    })
    return entries
  }

  resolve(folder: Location, raw: string) {
    const home = folder.host ? this.storage.get(folder.host).home : homedir()
    return addressTarget(folder, raw, home)
  }

  async suggest(folder: Location, text: string, hidden: boolean) {
    const system = paths(folder)
    const input = system.sep === '/' ? text : text.replaceAll('/', '\\')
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
    const matches = (await this.read(base))
      .filter(
        ({ name }) =>
          (hidden || prefix.startsWith('.') || !name.startsWith('.')) &&
          name.toLocaleLowerCase().includes(query),
      )
      .sort(
        (a, b) =>
          rank(a.name) - rank(b.name) ||
          Number(b.directory) - Number(a.directory) ||
          a.name.localeCompare(b.name, displayLanguage(), { numeric: true }),
      )
    const choices: PathChoice[] = matches
      .slice(0, 120)
      .map((item) => ({ ...item, path: child(base, item.name).path }))
    return { choices, total: matches.length, prefix }
  }
}
