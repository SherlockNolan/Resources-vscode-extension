import type { Session } from '../core/ssh'
import { monitorSsh } from '../core/ssh'
import { powershell, windowsPath } from '../core/platform'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { tr } from '../i18n'
import type { Entry, Location } from '../types'
import { child, parent, type Storage } from './storage'

export async function onWindows(s: Session, code: string, args: string[], signal?: AbortSignal) {
  const params = args.map((a) => "'" + a.replace(/'/g, "''") + "'").join(' ')
  if (!s.online) throw Error(tr('Connect to the server first'))

  const script =
    "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); & { " +
    code +
    ' } ' +
    params
  const helper = s.workspace ?? s.helper
  if (helper)
    return (
      await helper.exec(
        'powershell.exe',
        ['-NoLogo', '-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
        { signal },
      )
    ).stdout
  const spec = monitorSsh(s.host, s.config)
  return (
    await promisify(execFile)(spec.exe, [...spec.args, powershell(script)], {
      windowsHide: true,
      timeout: 300000,
      maxBuffer: 8388608,
      signal,
    })
  ).stdout
}

// Never infer a shared filesystem from an IP or from a matching hostname.
export async function machine(s: Session, signal?: AbortSignal) {
  if (s.windows) {
    const text = await onWindows(
      s,
      "[Console]::Write((Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Cryptography').MachineGuid+' '+[Security.Principal.WindowsIdentity]::GetCurrent().User.Value)",
      [],
      signal,
    )
    if (!/^[\da-f-]+ S-[\d-]+$/i.test(text.trim())) throw Error(tr('Cannot verify server identity'))
    return text.trim()
  }
  const { stdout } = await s.exec(
    'sh',
    [
      '-c',
      'set -e; boot=$(cat /proc/sys/kernel/random/boot_id); ns=$(readlink /proc/self/ns/mnt); printf "%s %s %s" "$boot" "$(id -u)" "$ns"',
    ],
    { signal },
  )
  if (!/^[\da-f-]{36} \d+ mnt:\[\d+\]$/i.test(stdout.trim())) throw Error(tr('Cannot verify server identity'))
  return stdout.trim()
}
export async function sameEnvironment(fs: Storage, a: Location, b: Location, signal: AbortSignal) {
  if (!a.host || !b.host) return false
  if (a.host === b.host) return true
  const sa = fs.get(a.host),
    sb = fs.get(b.host)
  if (sa.windows !== sb.windows) return false
  const [left, right] = await Promise.all([machine(sa, signal), machine(sb, signal)])
  if (left === right) {
    const actual = await Promise.all([fs.real(a), fs.real({ ...a, host: b.host })])
    if (actual[0].path !== actual[1].path) throw Error(tr('Cannot verify server identity'))
    return true
  }
  const [id, user, ns] = left.split(' '),
    [other, otherUser, otherNs] = right.split(' ')
  if (id === other && user !== otherUser && ns === otherNs)
    throw Error(tr('Use the same login for both paths on this server.'))
  return false
}

// Stage on the destination volume. Do not fall back to SFTP read/write even on EXDEV.
export async function hostCopy(
  fs: Storage,
  source: Entry,
  to: Location,
  old: Entry | undefined,
  move: boolean,
  signal: AbortSignal,
) {
  const session = fs.get(to.host)
  const work = child(parent(to), '.resources-' + randomUUID() + '.part')
  const check = async () => {
    const now = await fs.existing(to)
    if (now?.mtime !== old?.mtime || now?.size !== old?.size || now?.link || now?.directory)
      throw Error(tr('The destination changed. Refresh and try again'))
  }
  if (source.directory && move && old) throw Error(tr('Cannot replace a folder or symbolic link'))
  const run = async (script: string, ps: string, files: Location[]) => {
    signal.throwIfAborted()
    if (session.windows)
      return onWindows(
        session,
        ps,
        files.map((x) => windowsPath(x.path)),
        signal,
      )
    return (
      await session.exec('sh', ['-c', 'set -eu; ' + script, 'resources', ...files.map((x) => x.path)], {
        timeoutMilliseconds: 86400000,
        signal,
      })
    ).stdout
  }
  let owned = false
  try {
    // Create a private container rather than handing cp a predictable staging path.
    await fs.mkdir(work)
    owned = true
    const staged = child(work, 'data')
    const verify = source.directory ? 'diff -qr -- "$1" "$2" >/dev/null' : 'cmp -s -- "$1" "$2"'
    const psVerify = String.raw`
   function checkCopy($a,$b) {
     $list=Get-Item -LiteralPath $a -Force
     if($list.PSIsContainer){$list=Get-ChildItem -LiteralPath $a -Force -Recurse}
     foreach($file in $list){
       if($file.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unsupported link'}
       $dest=$b+$file.FullName.Substring($a.Length)
       if(!(Test-Path -LiteralPath $dest)){throw 'Missing target'}
       if(!$file.PSIsContainer -and ((Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $dest).Hash)){throw 'Verification failed'}
     }
   }
   `
    await run(
      'test ! -L "$1"; if test -d "$1"; then other=$(find "$1" ! -type d ! -type f -print -quit); test -z "$other" || exit 66; else test -f "$1"; fi; cp -pR -- "$1" "$2"; ' +
        verify,
      psVerify +
        "$a=[IO.Path]::GetFullPath($args[0]); $b=[IO.Path]::GetFullPath($args[1]); if((Get-Item -LiteralPath $a -Force).PSIsContainer -and (Get-ChildItem -LiteralPath $a -Force -Recurse -Attributes ReparsePoint)){throw 'Unsupported link'}; Copy-Item -LiteralPath $a -Destination $b -Recurse -Force; checkCopy $a $b",
      [source, staged],
    )
    signal.throwIfAborted()
    const copy = await fs.stat(staged)
    if (copy.link || source.directory !== copy.directory || (!copy.directory && copy.size !== source.size))
      throw Error(tr('Written size did not match the expected size'))
    await check()
    if (old) {
      await fs.beforeOverwrite?.(old, signal)
      await check()
    }
    signal.throwIfAborted()
    await fs.rename(staged, to, !!old)
    if (move) {
      // Quarantine the source before final comparison, so a new file at its old path survives.
      const pending = child(parent(source), '.resources-move-' + randomUUID())
      signal.throwIfAborted()
      await fs.rename(source, pending)
      try {
        await run(
          verify,
          psVerify + 'checkCopy ([IO.Path]::GetFullPath($args[0])) ([IO.Path]::GetFullPath($args[1]))',
          [pending, to],
        )
        signal.throwIfAborted()
      } catch (e) {
        await fs.rename(pending, source).catch(() => {
          throw Error(tr('Source retained at {0}', pending.path))
        })
        throw e
      }
      await fs.remove(pending).catch(() => {
        throw Error(tr('Source retained at {0}', pending.path))
      })
    }
  } finally {
    if (owned) await fs.remove(work).catch(() => {})
  }
}
