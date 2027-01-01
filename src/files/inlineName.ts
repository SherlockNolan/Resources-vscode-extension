import { tr } from '../i18n'
import type { Location } from '../types'

export function windowsNames(loc: Location) {
  return loc.host ? /^\/[a-z]:(\/|$)/i.test(loc.path) : process.platform === 'win32'
}

export function invalidChild(name: string, windows: boolean) {
  return (
    !name ||
    name === '.' ||
    name === '..' ||
    /[/\0]/.test(name) ||
    (windows &&
      (/[\\:*?"<>|\x00-\x1F]|[. ]$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)))
  )
}

export function displayName(input: string) {
  const name = input.trim()
  if (!name || /[\0\r\n]/.test(name)) throw Error(tr('Enter a name'))
  return name
}

export type NameAction = 'newFile' | 'newFolder' | 'rename'

// Split before joining so neither an absolute path nor a parent segment can change
// the chosen directory. Backslashes are legal file names on POSIX hosts.
export function parseName(action: NameAction, input: string, windows: boolean) {
  const value = windows ? input.replaceAll('\\', '/') : input
  const directory = action === 'newFolder' || (action === 'newFile' && value.endsWith('/'))
  const parts = (directory && value.endsWith('/') ? value.slice(0, -1) : value).split('/')
  if (!value.trim()) throw Error(tr('Enter a name'))
  if (action === 'rename' && parts.length !== 1) throw Error(tr('Enter a single name to rename this item.'))
  for (const name of parts) {
    if (!name.trim() || /[\r\n]/.test(name) || invalidChild(name, windows))
      throw Error(tr('Invalid file name: {0}', name || input))
  }
  return { parts, directory }
}
