import type { EnvironmentKind, HostInfo, Location } from '../types'
import { tr } from '../i18n'
import { paths } from './storage'

// A picker address, not an editor URI. Profiles keep the real host and native path.
export const workspaceRoot = 'resources://'
export const environmentKinds: EnvironmentKind[] = ['local', 'ssh', 'wsl', 'docker']
export type WorkspaceAddress =
  | { view: 'locations'; filter: string }
  | { view: 'environments'; kind: EnvironmentKind; filter: string }
  | { view: 'folder'; host: string; path: string }

// Leave spaces and Unicode readable while keeping separators and literal escapes unambiguous.
function escapePart(part: string) {
  return part.replace(/[%#?\\/\x00-\x1f]/g, encodeURIComponent)
}

function unescapePart(part: string) {
  const decoded = decodeURIComponent(part.replace(/%(?![a-f0-9]{2})/gi, '%25'))
  if (/[\0/]/.test(decoded)) throw Error(tr('Invalid path'))
  return decoded
}

export function environmentKey(info: HostInfo) {
  if (info.kind === 'wsl' && info.host.startsWith('WSL:')) return decodeURIComponent(info.host.slice(4))
  if (info.kind === 'docker' && info.host.startsWith('Docker:')) return info.host.slice(7)
  return info.host
}

export function workspacePath(loc: Location, hosts: HostInfo[]) {
  const host = loc.host && hosts.find((h) => h.host === loc.host)
  if (loc.host && !host) throw Error(tr('Invalid environment'))
  const root = host ? (host.kind ?? 'ssh') + '/' + escapePart(environmentKey(host)) : 'local'
  const path = loc.path.split(paths(loc).sep).map(escapePart).join('/')
  return workspaceRoot + root + (path.startsWith('/') ? '' : '/') + path
}

export function parseWorkspacePath(value: string, hosts: HostInfo[]): WorkspaceAddress {
  const [type, ...parts] = value.slice(workspaceRoot.length).split('/')
  if (!parts.length) return { view: 'locations', filter: type }
  const kind = environmentKinds.find((item) => item === type.toLowerCase())
  if (!kind) throw Error(tr('Invalid environment'))
  if (kind === 'local') {
    const path = parts.map(unescapePart).join('/')
    if (process.platform !== 'win32') return { view: 'folder', host: '', path: '/' + path }
    if (!path.includes('/')) return { view: 'environments', kind, filter: path }
    if (!/^(?:[a-z]:\/|\/[^/]+\/[^/]+)/i.test(path)) throw Error(tr('Invalid path'))
    return { view: 'folder', host: '', path: path.startsWith('/') ? '/' + path : path }
  }
  const key = unescapePart(parts[0])
  if (parts.length === 1) return { view: 'environments', kind, filter: key }
  const info = hosts.find((item) => (item.kind ?? 'ssh') === kind && environmentKey(item) === key)
  if (!info || !info.host || info.stopped) throw Error(tr('Invalid environment'))
  return { view: 'folder', host: info.host, path: '/' + parts.slice(1).map(unescapePart).join('/') }
}
