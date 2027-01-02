import React from 'react'
import { tr } from '../src/i18n'
import { resourceScopes, type ResourceScope, type HostInfo, type DiscoveryStatus } from '../src/types'
import { send } from './common'
import { Dropdown } from './dropdown'
import { MenuItem } from './menu'

export const scopeLabel = (scope: ResourceScope) =>
  tr(
    {
      all: 'All Environments',
      connected: 'Connected Only',
      workspace: 'Current Workspace',
      favorites: 'Favorites',
    }[scope],
  )

export function ScopeSelect({ scope, search }: { scope: ResourceScope | 'custom'; search?: boolean }) {
  return (
    <Dropdown
      className="resourceScope"
      label={tr('Resource Scope')}
      value={scope}
      options={
        search
          ? [
              { value: 'workspace', label: tr('Current Workspace') },
              { value: 'custom', label: tr('Custom Folders') },
            ]
          : resourceScopes.map((value) => ({ value, label: scopeLabel(value) }))
      }
      change={(value) => send('scope', { scope: value })}
    >
      {!search && <MenuItem label={tr('Manage Environments…')} run={() => send('manager')} />}
    </Dropdown>
  )
}
export function groupMessage(kind: string, count: number, state?: DiscoveryStatus) {
  if (state === 'loading') return tr('Loading…')
  if (state === 'remote') return tr('Automatic discovery only checks local Docker engines.')
  if (state === 'unavailable')
    return kind === 'wsl'
      ? tr('Cannot list WSL distributions. Check WSL and refresh.')
      : tr('Cannot reach Docker. Check the local engine and refresh.')
  if (count) return
  if (kind === 'ssh') return tr('No SSH hosts configured.')
  if (kind === 'wsl') return tr('No WSL distributions found.')
  return tr('No containers found.')
}

export function environmentIcon(h: HostInfo) {
  return h.local
    ? 'device-desktop'
    : h.kind === 'docker'
      ? 'server-environment'
      : h.kind === 'wsl'
        ? 'terminal-linux'
        : 'remote'
}
export function groups<T extends HostInfo>(
  hosts: T[],
  includeEmpty: readonly ('wsl' | 'docker' | 'ssh')[] = [],
  groupFavorites = true,
) {
  const group = (h: HostInfo) =>
    h.outside ? 'current' : groupFavorites && h.favorite ? 'starred' : h.local ? 'local' : (h.kind ?? 'ssh')
  return (['current', 'starred', 'local', 'ssh', 'wsl', 'docker'] as const)
    .map((kind) => ({
      kind,
      title: {
        current: tr('Current Environment'),
        starred: tr('Favorites'),
        local: tr('Local'),
        wsl: 'WSL',
        ssh: tr('SSH Servers'),
        docker: 'Docker / Dev Containers',
      }[kind],
      rows: hosts.filter((h) => group(h) === kind),
    }))
    .filter((g) => g.rows.length > 0 || includeEmpty.some((kind) => kind === g.kind))
}
