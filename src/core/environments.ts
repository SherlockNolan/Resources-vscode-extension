import * as v from 'vscode'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tr } from '../i18n'
import { aliasOf, containers, distributions, validTarget, type Target } from './platform'
import type { Connections } from './connections'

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
      { title: tr('Connect to Environment…') },
    )
    kind = pick?.platform
  }
  if (!kind) return
  let choices: { label: string; description?: string; target: Target }[]
  if (kind === 'wsl') {
    if (process.platform !== 'win32') return
    const names = await distributions()
    choices = names
      .map((name) => ({ label: name, target: { kind: 'wsl' as const, name } }))
      .filter((x) => validTarget(x.target))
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
    const items = await containers(host, async (...args) => {
      if (host) return (await sessions.get(host).exec('docker', args, { timeoutMilliseconds: 20000 })).stdout
      return (
        await promisify(execFile)('docker', args, {
          windowsHide: true,
          timeout: 20000,
          maxBuffer: 8 * 1024 * 1024,
        })
      ).stdout
    })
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
