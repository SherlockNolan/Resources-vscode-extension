import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import type { Launch } from './windows'
import { tr } from '../i18n'

export type Target =
  { kind: 'wsl'; name: string } | { kind: 'docker'; name: string; id: string; owner: string; context: string }
export type Runtime = { target: Target; launch: (argv: string[], tty?: boolean) => Launch }
export const wsl = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wsl.exe')
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"
export const aliasOf = (t: Target) =>
  t.kind === 'wsl'
    ? 'WSL:' + encodeURIComponent(t.name)
    : 'Docker:' +
      (t.owner ? 'ssh-' + encodeURIComponent(t.owner) : 'local') +
      ':' +
      t.name +
      ':' +
      t.id.slice(0, 12)
export function validTarget(t: Target) {
  return (
    !!t &&
    typeof t.name === 'string' &&
    /^[^-\0\r\n][^\0\r\n]*$/.test(t.name) &&
    (t.kind === 'wsl'
      ? process.platform === 'win32'
      : t.kind === 'docker' &&
        /^[a-f0-9]{64}$/.test(t.id) &&
        /^[\w][\w.-]*$/.test(t.name) &&
        typeof t.owner === 'string' &&
        !/[\s\0]/.test(t.owner) &&
        typeof t.context === 'string' &&
        /^[\w][\w.-]*$/.test(t.context))
  )
}
export function runtimeFor(target: Target, parent?: Launch): Runtime {
  if (!validTarget(target)) throw Error(tr('Invalid environment'))
  if (target.kind === 'wsl')
    return {
      target,
      launch: (args) => ({ exe: wsl, args: ['--distribution', target.name, '--cd', '~', '--exec', ...args] }),
    }
  if (target.owner && !parent) throw Error(tr('Connect to {0} first', target.owner))
  return {
    target,
    launch: (argv, tty = false) => {
      const args = ['--context', target.context, 'exec', tty ? '-it' : '-i', target.id, ...argv]
      if (!target.owner) return { exe: 'docker', args }
      return {
        exe: parent!.exe,
        args: [
          ...parent!.args,
          tty ? '-tt' : '-T',
          '--',
          target.owner,
          'docker ' + args.map(quote).join(' '),
        ],
      }
    },
  }
}
export async function distributions() {
  const { stdout } = await promisify(execFile)(wsl, ['--list', '--quiet'], {
    encoding: 'buffer',
    windowsHide: true,
    timeout: 12000,
  })
  return stdout
    .toString(stdout.includes(0) ? 'utf16le' : 'utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
}
export class RemoteDockerContext extends Error {}

export async function containers(
  owner: string,
  run: (...args: string[]) => Promise<string>,
  localInventory = false,
) {
  const context = (await run('context', 'show')).trim()
  if (!/^[\w][\w.-]*$/.test(context)) throw Error(tr('Invalid Docker context'))
  if (localInventory) {
    // Context inspection reads local CLI metadata. Never open a remote socket just to populate the list.
    const endpoint = (await run('context', 'inspect', context, '--format', '{{.Endpoints.docker.Host}}')).trim()
    if (owner || !/^(?:unix:\/\/\/(?!\/)|npipe:\/\/\/\/\.\/pipe\/)/i.test(endpoint))
      throw new RemoteDockerContext()
  }
  const options = localInventory ? ['--all'] : []
  const rows = await run('--context', context, 'ps', ...options, '--no-trunc', '--format', '{{json .}}')
  return rows
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const row = JSON.parse(line)
      const target: Target = { kind: 'docker', id: row.ID, name: row.Names, owner, context }
      return {
        target,
        description: String(row.Image),
        stopped: localInventory && row.State !== 'running',
        dev: /devcontainer\.(local_folder|config_file)=/.test(row.Labels),
      }
    })
    .filter((x) => validTarget(x.target))
}

export const powershell = (script: string) =>
  'powershell.exe -NoLogo -NoProfile -EncodedCommand ' + Buffer.from(script, 'utf16le').toString('base64')
export const windowsPath = (p: string) => p.replace(/^\/([a-z]:)(?:\/|$)/i, '$1/')
// Keep stdout binary and inherit stdin without passing credentials through PowerShell or argv.
export const windowsGit = powershell(
  [
    "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'",
    '$root=Split-Path (Split-Path (Get-Command git.exe -CommandType Application | Select-Object -First 1).Source)',
    "$bash=Join-Path $root 'bin\\bash.exe'",
    "if(!(Test-Path -LiteralPath $bash)){throw 'Git for Windows with Bash is required'}",
    '$p=New-Object Diagnostics.ProcessStartInfo',
    '$p.FileName=$bash',
    '$p.UseShellExecute=$false',
    '$p.Arguments=\'--noprofile --norc -c "export PATH=/usr/bin:$PATH; IFS= read -r code || exit 1; eval \\"$(printf %s $code | base64 -d)\\""\'',
    '$job=[Diagnostics.Process]::Start($p)',
    '$job.WaitForExit()',
    'exit $job.ExitCode',
  ].join(';'),
)
