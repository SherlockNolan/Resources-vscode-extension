import React from 'react'
import { tr } from '../src/i18n'
import { resourceScopes, type ResourceScope, type HostInfo } from '../src/types'
import { send } from './common'

export const scopeLabel = (scope: ResourceScope) =>
  tr(
    {
      all: 'All Environments',
      connected: 'Connected Only',
      workspace: 'Current Workspace',
      favorites: 'Favorites',
    }[scope],
  )

export function ScopeSelect({ scope }: { scope: ResourceScope }) {
  return (
    <select
      className="resourceScope"
      aria-label={tr('Resource Scope')}
      value={scope}
      onChange={(e) => send('scope', { scope: e.target.value })}
    >
      {resourceScopes.map((key) => (
        <option value={key} key={key}>
          {scopeLabel(key)}
        </option>
      ))}
    </select>
  )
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
) {
  const group = (h: HostInfo) =>
    h.outside ? 'current' : h.favorite ? 'starred' : h.local ? 'local' : (h.kind ?? 'ssh')
  return (['current', 'starred', 'local', 'wsl', 'ssh', 'docker'] as const)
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
