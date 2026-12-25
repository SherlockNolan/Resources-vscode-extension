import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { tr } from '../i18n'
import type { ProcessRow } from '../types'
import type { WindowsSnapshot } from './windowsModel'

export type Launch = { exe: string; args: string[] }
export type Approve = () => Promise<boolean>

// A single, shell-neutral echo works with Windows OpenSSH's cmd and PowerShell
// defaults, as well as POSIX shells. Never invoke this when enumerating hosts.
export const probeCommand = 'echo %OS% $env:OS $OS'
export function isWindowsReply(stdout: string) {
  return stdout.split(/\s+/).includes('Windows_NT')
}
export async function probeWindows(ssh: Launch, signal: AbortSignal) {
  const { stdout } = await promisify(execFile)(ssh.exe, [...ssh.args, probeCommand], {
    signal,
    timeout: 21000,
    windowsHide: true,
    maxBuffer: 65536,
  })
  return isWindowsReply(stdout)
}

// Use one unprivileged SSH session. The script receives a content-addressed
// executable over stdin only on cache misses. Do not take a path from the server.
export function bootstrap(hash: string) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error('Invalid build digest')
  const script = [
    "$ErrorActionPreference='Stop'",
    "$ProgressPreference='SilentlyContinue'",
    "function Get-ResourcesDigest($file) { $sha=[Security.Cryptography.SHA256]::Create(); try { [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($file))).Replace('-','') } finally { $sha.Dispose() } }",
    '[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)',
    "$root=Join-Path $env:LOCALAPPDATA 'Resources\\Monitor'",
    "$digest='" + hash + "'",
    "$exe=Join-Path $root ($digest+'.exe')",
    'if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {',
    "  [Console]::WriteLine('RESOURCES_UPLOAD_1')",
    '  $line=[Console]::ReadLine()',
    '  if (!$line) { exit 2 }',
    '  [void][IO.Directory]::CreateDirectory($root)',
    "  $tmp=Join-Path $root ([guid]::NewGuid().ToString()+'.tmp')",
    '  try {',
    '    [IO.File]::WriteAllBytes($tmp,[Convert]::FromBase64String($line))',
    "    if ((Get-ResourcesDigest $tmp) -ne $digest) {throw 'Invalid monitor digest'}",
    '    if (!(Test-Path -LiteralPath $exe)) { Move-Item -LiteralPath $tmp -Destination $exe }',
    '  } finally { if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp } }',
    '}',
    "if ((Get-ResourcesDigest $exe) -ne $digest) {throw 'Invalid cached monitor digest'}",
    '& $exe',
    'exit $LASTEXITCODE',
  ].join('\n')
  return [
    'powershell.exe',
    '-NoLogo',
    '-NoProfile',
    '-NonInteractive',
    '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64'),
  ]
}

export class WindowsCollector {
  private proc?: ChildProcessWithoutNullStreams
  private timer?: NodeJS.Timeout
  private active = false
  private opened = false
  private ready = false
  private stopped = false
  private retry?: NodeJS.Timeout
  private timeout?: NodeJS.Timeout
  private pending?: { resolve: (ok: boolean) => void; row: ProcessRow }
  private sampling = false
  private sendingStop = false
  private epoch = 0
  constructor(
    private ssh: Launch | undefined,
    private approve: Approve,
    public seconds: number,
    private snapshot: (frame: WindowsSnapshot) => void,
    private state: (event: 'lost' | 'failed' | 'cancelled', error?: Error) => void,
    private executable = path.join(__dirname, 'resources-monitor.exe'),
  ) {}

  private async open(epoch: number) {
    let data: Buffer | undefined
    try {
      if (this.ssh) data = await readFile(this.executable)
      if (this.epoch !== epoch) return
      const args = this.ssh
        ? [...this.ssh.args, bootstrap(createHash('sha256').update(data!).digest('hex')).join(' ')]
        : []
      const child = spawn(this.ssh?.exe ?? this.executable, args, { windowsHide: true })
      this.proc = child
      let current = '',
        diagnostic = '',
        uploading = false
      const fail = (e: Error) => {
        if (epoch === this.epoch) this.fail(e)
      }
      child.on('error', fail)
      child.stdin.on('error', fail)
      child.stdout.on('error', fail)
      child.stderr.on('data', (chunk) => {
        diagnostic = (diagnostic + chunk).slice(-1000)
      })
      child.once('close', () => fail(Error(diagnostic.trim() || tr('Windows monitor disconnected'))))
      this.arm(30000)
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        if (this.epoch !== epoch) return
        current += chunk
        if (current.length > 32 * 1024 * 1024) return fail(Error(tr('Invalid Windows monitor snapshot')))
        let end
        while ((end = current.indexOf('\n')) >= 0 && this.epoch === epoch) {
          const line = current.slice(0, end).trim()
          current = current.slice(end + 1)
          if (!this.ready && !uploading && line === 'RESOURCES_UPLOAD_1' && data) {
            uploading = true
            clearTimeout(this.timeout)
            void this.approve()
              .then((yes) => {
                if (this.epoch !== epoch) return
                if (!yes) {
                  this.dispose()
                  this.state('cancelled')
                  return
                }
                this.arm(90000)
                child.stdin.write(data!.toString('base64') + '\n')
                data = undefined
              })
              .catch(fail)
          } else if (!this.ready && line === 'RESOURCES_READY_1') {
            this.ready = true
            data = undefined
            this.request()
          } else if (this.ready && line) {
            try {
              const parsed = JSON.parse(line)
              if (this.sendingStop && this.pending) {
                clearTimeout(this.timeout)
                this.pending.resolve(parsed.stopped === true)
                this.pending = undefined
                this.sendingStop = false
                this.request()
              } else if (this.sampling) {
                clearTimeout(this.timeout)
                this.sampling = false
                this.snapshot(parsed)
                this.opened = true
                if (this.epoch !== epoch) return
                if (this.pending) this.request()
                else this.timer = setTimeout(() => this.request(), this.seconds * 1000)
              }
            } catch {
              fail(Error(tr('Invalid Windows monitor snapshot')))
            }
          }
        }
      })
    } catch (e) {
      if (this.epoch === epoch) this.fail(e as Error)
    }
  }
  private arm(ms: number) {
    clearTimeout(this.timeout)
    this.timeout = setTimeout(() => this.fail(Error(tr('Windows monitor timed out'))), ms)
  }
  private request() {
    if (!this.ready || !this.proc || this.sampling || this.sendingStop) return
    clearTimeout(this.timer)
    this.arm(30000)
    if (this.pending) {
      const { pid, startTicks } = this.pending.row
      this.sendingStop = true
      this.proc.stdin.write('stop ' + pid + ' ' + startTicks + '\n')
    } else {
      this.sampling = true
      this.proc.stdin.write('sample ' + this.seconds + '\n')
    }
  }
  stop(row: ProcessRow): Promise<boolean> {
    if (
      !this.active ||
      !this.ready ||
      !this.opened ||
      !this.proc ||
      this.pending ||
      !Number.isSafeInteger(row.pid) ||
      !row.startTicks ||
      !/^\d+$/.test(row.startTicks)
    )
      return Promise.resolve(false)
    return new Promise((resolve) => {
      this.pending = { row, resolve }
      this.request()
    })
  }
  private fail(error: Error) {
    const retry = !!this.ssh && this.opened && this.active && !this.stopped
    this.pause()
    if (retry) this.retry = setTimeout(() => this.resume(), 10000)
    this.state(retry ? 'lost' : 'failed', error)
  }
  start() {
    this.resume()
  }
  resume() {
    if (this.stopped || this.active) return
    clearTimeout(this.retry)
    this.active = true
    void this.open(++this.epoch)
  }
  updateConfig({ refreshInterval }: { refreshInterval: number }) {
    this.seconds = refreshInterval
    if (this.active && this.timer && !this.sampling && !this.sendingStop) this.request()
  }
  pause() {
    ++this.epoch
    this.ready = false
    this.active = false
    clearTimeout(this.retry)
    clearTimeout(this.timer)
    clearTimeout(this.timeout)
    this.timer = undefined
    this.sampling = this.sendingStop = false
    this.pending?.resolve(false)
    this.pending = undefined
    const proc = this.proc
    this.proc = undefined
    if (proc) {
      proc.stdin.end()
      const kill = setTimeout(() => proc.kill(), 1500)
      kill.unref()
      proc.once('close', () => clearTimeout(kill))
    }
  }
  dispose() {
    this.stopped = true
    this.pause()
  }
}
