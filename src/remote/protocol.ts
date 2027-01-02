import type { Login } from '../git/runner'
import type { Details, Model } from '../types'

export const rpc = '_resources.remote.request'
export const take = '_resources.ui.take'
export const notify = '_resources.ui.event'
export const openNativeGit = '_resources.ui.openGit'
export const protocol = 1

export type NativeRepo = { path: string; draft: string; autoFetch: boolean }
export type WorkspaceInfo = {
  protocol: number
  home: string
  platform: string
  endpoint: string
  repos: NativeRepo[]
  canOpenRepository?: boolean
}
export type RemoteEvent =
  | { type: 'selectedRepository'; path: string }
  | { type: 'repos'; repos: NativeRepo[] }
  | { type: 'frame'; model: Model; details: Details; warnings: string[] }
  | { type: 'error'; message: string }
  | { type: 'output'; id: string; stream: 'stdout' | 'stderr'; data: string }
export type RemoteRequest =
  | { type: 'hello'; channel: string }
  | { type: 'agent' }
  | { type: 'monitor'; interval: number; paused: boolean }
  | { type: 'stopProcess'; key: string }
  | { type: 'cancel'; target: string }
  | { type: 'draft'; path: string; value: string }
  | { type: 'status'; path: string }
  | { type: 'openRepository'; path: string }
  | { type: 'exec'; command: string; args: string[]; options: object }
  | { type: 'fs'; method: string; args: any[] }
  | {
      type: 'git'
      cwd: string
      args: string[]
      env?: Record<string, string>
      input?: string
      login: Login
      limit: number
    }
export type Response = { value?: any; error?: string; code?: string | number; exitCode?: number }

// A remote authority is opaque to the file provider. Decode only for display
// and matching an OpenSSH alias. Never reconstruct the URI from this label.
export const remoteKinds = ['ssh-remote', 'wsl', 'dev-container', 'attached-container']
export function sshAlias(authority: string) {
  if (!authority.startsWith('ssh-remote+')) return
  let name = authority.slice('ssh-remote+'.length)
  if (/^7b(?:[a-f\d]{2})+7d$/i.test(name)) {
    try {
      const data = JSON.parse(Buffer.from(name, 'hex').toString('utf8'))
      if (typeof data.hostName === 'string') name = data.hostName
    } catch {}
  }
  return name && !/^[\-]|[\s\0/\\]/.test(name) ? name : undefined
}
