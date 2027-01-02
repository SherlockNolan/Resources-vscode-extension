import * as v from 'vscode'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tr } from '../i18n'
import { aliasOf, containers, distributions, validTarget, RemoteDockerContext, type Target } from './platform'
import type { Connections } from './connections'
import type { DiscoveryState, HostInfo } from '../types'

const localDocker = async (...args: string[]) =>
  (
    await promisify(execFile)('docker', args, {
      windowsHide: true,
      timeout: 12000,
      maxBuffer: 8 * 1024 * 1024,
    })
  ).stdout

type Kind = Target['kind']
type Found = { target: Target; dev?: boolean; stopped?: boolean }

async function discover(kind: Kind): Promise<Found[]> {
  if (kind === 'docker') return containers('', localDocker, true)
  return (await distributions())
    .map((name) => ({ target: { kind: 'wsl' as const, name } }))
    .filter((x) => validTarget(x.target))
}

// One cache per VS Code window. Listing targets must not register them as saved
// environments or trigger connection/monitoring for an open profile.
export class EnvironmentDiscovery {
  private readonly found = new Map<Kind, Found[]>()
  private readonly targets = new Map<string, Target>()
  readonly status: DiscoveryState = {}
  private readonly scanned = new Map<Kind, number>()
  constructor(private readonly list = discover) {}

  // Automatic scans are shared by the visible pickers. Only an explicit refresh bypasses the TTL.
  request(changed: () => void, kind?: Kind) {
    if (!v.workspace.isTrusted) return
    for (const provider of ['wsl', 'docker'] as const) {
      if (kind && provider !== kind) continue
      if (provider === 'wsl' && process.platform !== 'win32') continue
      if (this.status[provider] === 'loading') continue
      if (!kind && Date.now() - (this.scanned.get(provider) ?? 0) < 15000) continue
      void this.refresh(provider).then(changed)
    }
  }

  lookup(host: string) {
    return this.targets.get(host)
  }

  async refresh(kind: Kind) {
    if (this.status[kind] === 'loading') return
    this.status[kind] = 'loading'
    try {
      this.found.set(kind, await this.list(kind))
      delete this.status[kind]
    } catch (error) {
      this.found.delete(kind)
      this.status[kind] = error instanceof RemoteDockerContext ? 'remote' : 'unavailable'
    } finally {
      this.scanned.set(kind, Date.now())
    }
  }
  merge(known: HostInfo[], saved: ReadonlyMap<string, Target>): HostInfo[] {
    const rows = new Map<string, HostInfo>(known.map((h) => [h.host, h]))
    const ids = new Map<string, string>()
    for (const [key, t] of saved) if (t.kind === 'docker' && !t.owner) ids.set(t.id, key)
    this.targets.clear()
    for (const group of this.found.values())
      for (const { target, dev, stopped } of group) {
        const alias = aliasOf(target)
        const host = target.kind === 'docker' ? (ids.get(target.id) ?? alias) : alias
        const existing = rows.get(host)
        if (existing && existing.kind !== target.kind) continue
        if (!existing && target.kind === 'wsl' && rows.get('VSCode-' + alias)?.workspace) continue
        if (!existing) this.targets.set(host, target)
        const name =
          target.kind === 'docker'
            ? target.name + ' · ' + tr('Local') + ' · ' + target.id.slice(0, 7)
            : target.name
        rows.set(host, {
          ...existing,
          host,
          kind: target.kind,
          name,
          status: existing?.status ?? 'Not Connected',
          dev,
          stopped: stopped && existing?.status !== 'Connected',
        })
      }
    return [...rows.values()]
  }
  async remember(host: string, sessions: Connections) {
    const target = this.targets.get(host)
    if (target && !sessions.targets.has(host)) await sessions.remember(target)
  }
}

export async function chooseEnvironment(
  sessions: Connections,
  kind?: 'wsl' | 'docker',
  connect = true,
): Promise<string | undefined> {
  if (!kind) {
    const pick = await v.window.showQuickPick(
      [
        ...(process.platform === 'win32'
          ? [{ label: '$(terminal-linux) WSL', platform: 'wsl' as const }]
          : []),
        { label: '$(server-environment) Docker / Dev Containers', platform: 'docker' as const },
      ],
      { title: tr('Connect to WSL or a Container…') },
    )
    kind = pick?.platform
  }
  if (!kind) return
  let choices: { label: string; description?: string; target: Target }[]
  if (kind === 'wsl') {
    if (process.platform !== 'win32') return
    choices = (await discover('wsl')).map(({ target }) => ({ label: target.name, target }))
  } else {
    const sources = [
      { label: tr('Local'), host: '' },
      ...sessions
        .online()
        .filter((s) => !s.windows && !s.runtime && !s.workspace)
        .map((s) => ({ label: s.host, host: s.host })),
    ]
    const source =
      sources.length === 1
        ? sources[0]
        : await v.window.showQuickPick(sources, { title: tr('Choose a Docker host') })
    if (!source) return
    const host = source.host
    const items = await containers(
      host,
      host
        ? async (...args) =>
            (await sessions.get(host).exec('docker', args, { timeoutMilliseconds: 20000 })).stdout
        : localDocker,
    )
    choices = items.map((x) => ({
      label: x.target.name,
      target: x.target,
      description: (x.dev ? 'Dev Container · ' : '') + x.description + ' · ' + x.target.id.slice(0, 12),
    }))
  }
  if (!choices.length) {
    await v.window.showInformationMessage(
      kind === 'wsl' ? tr('No WSL distributions found.') : tr('No running containers found.'),
    )
    return
  }
  const picked = await v.window.showQuickPick(choices, {
    title: kind === 'wsl' ? tr('Select a WSL distribution') : tr('Select a running container'),
    matchOnDescription: true,
  })
  if (!picked) return
  await sessions.remember(picked.target)
  const host = aliasOf(picked.target)
  if (connect) await sessions.connect(host)
  return host
}
