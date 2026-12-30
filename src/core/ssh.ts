import type { HelperMode } from '../remote/mode'
import {
  SessionChannel,
  HelperUnavailable,
  sessionCommand,
  sshSessionCommand,
  type ChannelOptions,
} from '../remote/sessionChannel'
import type { WorkspaceClient } from '../remote/client'
import { tr } from '../i18n'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { homedir } from 'node:os'
import path from 'node:path'
import { LinuxFiles } from './linuxFiles'
import type { Runtime } from './platform'
import { WindowsCollector, probeWindows, type Approve } from './windows'
import { windowsModel } from './windowsModel'
import { monitorSettings } from '../monitorSettings'
const { CommandRunner } = require('../monitor/core/command-runner')
import type { Details, HostInfo, Model, Point } from '../types'
const { SshTransport } = require('../monitor/ssh/ssh-transport')
const { listSshHosts, expandHome } = require('../monitor/ssh/ssh-config')
const { RemoteSystemInfo } = require('../monitor/ssh/remote-system-info')
const { MonitorService } = require('../monitor/services/monitor-service')
const { buildMonitorViewModel } = require('../monitor/services/monitor-view-model')
const { DEFAULT_CONFIG } = require('../monitor/config/default-config')
const { SFTPStream } = require('ssh2-streams')

export const sshExe =
  process.platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe')
    : 'ssh'
export const monitorSsh = (host: string, config: string) => ({
  exe: sshExe,
  args: [
    ...(config ? ['-F', configPath(config)] : []),
    '-T',
    '-o',
    'RemoteCommand=none',
    '-o',
    'BatchMode=yes',
    '-o',
    'ClearAllForwardings=yes',
    '-o',
    'ConnectTimeout=15',
    '-o',
    'ServerAliveInterval=10',
    '-o',
    'ServerAliveCountMax=2',
    '--',
    host,
  ],
})
export const configPath = (p: string) =>
  p ? path.resolve(expandHome(p)) : path.join(homedir(), '.ssh', 'config')
export async function hosts(config: string): Promise<string[]> {
  const names: string[] = await listSshHosts(configPath(config))
  return names.filter((name) => !/^[-]/.test(name) && !/[ \t\r\n\0]/.test(name))
}
export type Output = { stdout: string; stderr: string }
export const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
type Callback = (err: Error | null, value?: any) => void
type DirectoryEntry = { filename: string; attrs: any }

export class SftpChannelError extends Error {}

export class Sftp {
  private stream = new SFTPStream({})
  private process: ChildProcessWithoutNullStreams
  private pending = new Set<Callback>()
  private stopped?: SftpChannelError
  readonly ready: Promise<void>
  constructor(
    args: string[],
    private onEnd: () => void,
    start: (args: string[]) => ChildProcessWithoutNullStreams = (args) =>
      spawn(sshExe, args, { windowsHide: true }),
  ) {
    const proc = (this.process = start(args))
    let diagnostic = ''
    const stop = (error: Error) => this.stop(error.message)
    const closed = () => this.stop(diagnostic.trim() || tr('SFTP disconnected'))
    this.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.stop(tr('SFTP handshake timed out')), 20000)
      const init: Callback = (error) => {
        clearTimeout(timer)
        this.pending.delete(init)
        if (error) reject(error)
        else resolve()
      }
      this.pending.add(init)
      this.stream.once('ready', () => init(null))
    })
    proc.stderr.on('data', (b) => {
      diagnostic = (diagnostic + b).slice(-1500)
    })
    proc.on('error', stop)
    proc.stdin.on('error', stop)
    proc.stdout.on('error', stop)
    proc.stdout.once('end', closed)
    this.stream.on('error', stop)
    proc.once('close', closed)
    proc.stdout.pipe(this.stream).pipe(proc.stdin)
  }
  private stop(reason: string) {
    if (this.stopped) return
    this.stopped = new SftpChannelError(reason)
    this.onEnd()
    for (const callback of this.pending) callback(this.stopped)
    this.process.kill()
  }
  async call<T = void>(method: string, ...args: unknown[]): Promise<T> {
    await this.ready
    if (this.stopped) throw this.stopped
    return new Promise<T>((resolve, reject) => {
      const done: Callback = (error, val) => {
        if (!this.pending.delete(done)) return
        clearTimeout(timer)
        if (error) reject(error)
        else resolve(val)
      }
      const timer = setTimeout(() => this.stop(tr('SFTP request timed out')), 60000)
      this.pending.add(done)
      try {
        this.stream[method](...args, done)
      } catch (error) {
        done(error as Error)
      }
    })
  }
  async *directory(path: string, signal?: AbortSignal): AsyncGenerator<DirectoryEntry[]> {
    signal?.throwIfAborted()
    const handle = await this.call<Buffer>('opendir', path)
    let failed = false
    try {
      for (;;) {
        signal?.throwIfAborted()
        const batch = await this.call<DirectoryEntry[]>('readdir', handle).catch((error) => {
          if (error.code !== SFTPStream.STATUS_CODE.EOF) throw error
        })
        signal?.throwIfAborted()
        if (!batch) return
        yield batch
      }
    } catch (error) {
      failed = true
      throw error
    } finally {
      await this.call('close', handle).catch((error) => {
        if (!failed && !signal?.aborted) throw error
      })
    }
  }
  dispose() {
    this.stop(tr('SFTP disconnected'))
  }
}
const detect = [
  'printf "%s\\n" "$HOME"',
  'if [ -d /run/systemd/system ] && command -v systemctl >/dev/null; then echo yes; else echo no; fi',
  'if command -v crontab >/dev/null; then echo yes; else echo no; fi',
  'if [ -f /.dockerenv ] || [ -f /run/.containerenv ] || [ -n "$KUBERNETES_SERVICE_HOST" ] || [ "$(systemd-detect-virt --container 2>/dev/null)" = docker ]; then echo yes; else echo no; fi',
  'if command -v ss >/dev/null; then echo yes; else echo no; fi',
].join('\n')
const extra = [
  "awk '/^Cached:|^SwapTotal:|^SwapFree:/ {print $1,$2}' /proc/meminfo",
  'cd /sys/fs/cgroup 2>/dev/null || exit 0',
  'if [ -r cpu.max ]; then echo cpu $(cat cpu.max); fi',
  'if [ -r memory.max ]; then echo memory $(cat memory.max); fi',
  'if [ -r memory.current ]; then echo used $(cat memory.current); fi',
  "if [ -r cpu.stat ]; then awk '/^usage_usec / {print $1,$2}' cpu.stat; fi",
].join('\n')
export class Session extends EventEmitter {
  state: HostInfo['status'] = 'Connecting'
  error = ''
  home = '/'
  everConnected = false
  disposed = false
  paused = false
  interval = 1
  details: Details = {}
  model?: Model
  warnings: string[] = []
  points: Point[] = []
  private historyMinutes: number = monitorSettings['monitor.historyMinutes'].default
  private lastCpu?: { t: number; v: number }
  private capabilities?: Promise<void>
  private fetching = false
  private sftp?: Sftp
  private sftpProgram?: string
  private probe = new AbortController()
  monitorSource?: 'manual' | 'profile' | 'native'
  private monitor: any
  private transport: any
  readonly children = new Set<{ dispose(): unknown }>()
  constructor(
    readonly host: string,
    readonly config: string,
    readonly mode: 'ssh' | 'local' | 'windows' | 'workspace' = 'ssh',
    private readonly approve: Approve = async () => false,
    readonly workspace?: WorkspaceClient,
    readonly runtime?: Runtime,
    readonly helperMode: HelperMode = 'auto',
  ) {
    super()
    if (workspace) {
      this.useWorkspace(workspace)
      this.children.add(
        workspace.onEvent((event) => {
          if (this.disposed) return
          if (event.type === 'frame' && this.monitor && !this.paused) {
            this.details = { ...this.details, ...event.details, local: false }
            this.warnings = event.warnings
            this.record(event.model)
          }
          if (event.type === 'error') {
            this.error = event.message
            this.emit('state')
          }
        }),
      )
      return
    }
    if (mode === 'local') {
      if (host || !['win32', 'linux'].includes(process.platform))
        throw Error(tr('Unsupported local operating system'))
      this.home = homedir()
      this.details = { local: true, platform: process.platform === 'win32' ? 'windows' : 'linux' }
      if (!this.windows) this.transport = new CommandRunner()
      return
    }
    if (!host || host.startsWith('-') || /[\s\0]/.test(host)) throw new Error(tr('Invalid SSH host alias'))
    this.details.platform = mode === 'windows' ? 'windows' : 'linux'
    if (this.windows) return
    this.setupTransport(this.helperMode !== 'never')
  }
  get helper(): SessionChannel | undefined {
    return this.transport?.helper
  }
  private setupTransport(useHelper: boolean) {
    const { host, config, runtime } = this
    this.transport = new SshTransport({
      host,
      createHelper: useHelper
        ? (options: ChannelOptions) => {
            const cmd = runtime
              ? runtime.launch(sessionCommand)
              : {
                  exe: sshExe,
                  args: [
                    ...this.args('-T', '-a', '-o', 'ClearAllForwardings=yes', '-o', 'BatchMode=yes'),
                    sshSessionCommand,
                  ],
                }
            return new SessionChannel(cmd, options)
          }
        : undefined,
      configFile: config ? configPath(config) : null,
      requireLinux: !!runtime,
      spawnProcess: (_: string, args: string[], options: object) => {
        if (runtime) {
          const cmd = runtime.launch(['sh', '-s'])
          return spawn(cmd.exe, cmd.args, options)
        }
        return spawn(sshExe, ['-o', 'ClearAllForwardings=yes', '-o', 'RemoteCommand=none', ...args], options)
      },
      shouldReconnect: () => this.everConnected && !this.disposed,
    })
    this.transport.onDidChangeState((state: string, err?: Error) => {
      if (this.disposed) return
      if (state === 'connected') {
        if (this.helper) {
          this.details.platform = this.helper.windows ? 'windows' : 'linux'
          this.home = this.helper.home
        }
        this.everConnected = true
        this.state = 'Connected'
        this.error = ''
        if (!this.windows)
          this.capabilities = this.detectCapabilities().catch(() => {
            this.details.isolated = true
          })
        if (this.monitor && !this.paused) this.monitor.resume({ force: true })
      } else {
        if (!this.everConnected && err instanceof HelperUnavailable && this.helperMode === 'auto') return
        this.state = state === 'connecting' ? 'Connecting' : 'Disconnected'
        this.error = err?.message || ''
        this.monitor?.pause()
        this.sftp?.dispose()
        this.sftp = undefined
      }
      this.emit('state')
    })
  }
  useWorkspace(client: WorkspaceClient) {
    this.state = 'Connected'
    this.home = client.info?.home || client.base.path
    this.details = { platform: client.info?.platform === 'win32' ? 'windows' : 'linux', local: false }
  }
  private syncWorkspace() {
    const client = this.workspace
    if (!client || !client.info) return
    void client.request({ type: 'monitor', interval: this.interval, paused: this.paused }).catch((e) => {
      this.error = message(e)
      this.warnings = [this.error]
      this.emit('state')
    })
  }
  stopWorkspaceMonitor() {
    if (this.workspace && this.monitor) {
      this.paused = true
      this.syncWorkspace()
      this.monitor = undefined
      this.monitorSource = undefined
      this.paused = false
      this.emit('state')
    }
  }
  args(...options: string[]) {
    const config = this.config ? ['-F', configPath(this.config)] : []
    return [
      ...config,
      '-o',
      'RemoteCommand=none',
      '-o',
      'ConnectTimeout=15',
      '-o',
      'ServerAliveInterval=10',
      '-o',
      'ServerAliveCountMax=2',
      ...options,
      '--',
      this.host,
    ]
  }
  info(): HostInfo {
    return {
      host: this.host,
      workspace: !!this.workspace,
      platform: this.details.platform,
      local: this.details.local,
      status: this.state,
      home: this.home,
      message: this.error,
      paused: this.paused,
      monitoring: this.monitoring,
    }
  }
  get online() {
    return !this.disposed && this.state === 'Connected'
  }
  get windows() {
    return this.details.platform === 'windows'
  }
  async connect(detectWindows = false) {
    if (this.disposed) throw new Error(tr('The session is closed'))
    if (this.mode !== 'ssh') {
      this.state = 'Connected'
      if (!this.windows) await this.detectCapabilities()
      return
    }
    if (this.transport.createHelper) {
      try {
        await this.transport.connect()
        await this.capabilities
        return
      } catch (error) {
        // Never retry a login failure, interrupted operation or an already established session.
        if (this.disposed || this.everConnected || !(error instanceof HelperUnavailable)) throw error
        if (this.helperMode === 'always')
          throw new HelperUnavailable(
            tr(
              'Cannot start the session helper on {0}. Check that Node.js 18 or later is on the remote PATH, or change Remote Helper Mode.',
              this.host,
            ),
          )
        this.transport.dispose()
        this.setupTransport(false)
      }
    }
    if (
      detectWindows &&
      !this.runtime &&
      (await probeWindows(monitorSsh(this.host, this.config), this.probe.signal))
    ) {
      this.details.platform = 'windows'
      const home = await this.sftpChannel().call<string>('realpath', '.')
      this.home = home.replaceAll('\\', '/').replace(/^([A-Za-z]:)/, '/$1')
      if (!this.home.startsWith('/')) throw Error(tr('Invalid path'))
      this.state = 'Connected'
      this.everConnected = true
      this.emit('state')
      return
    }
    if (this.disposed) throw Error(tr('The session is closed'))
    await this.transport.connect()
    await this.capabilities
  }
  exec(command: string, args: string[] = [], options: object = {}): Promise<Output> {
    if (this.windows) return Promise.reject(new Error(tr('This action requires Linux')))
    if (!this.online) return Promise.reject(new Error(tr('{0} is not connected', this.host)))
    if (this.workspace) return this.workspace.exec(command, args, options)
    return this.transport.execFile(command, args, options)
  }
  async detectCapabilities() {
    const { stdout } = await this.exec('sh', [
      '-c',
      this.runtime
        ? detect +
          '\nfor f in /usr/lib/openssh/sftp-server /usr/libexec/openssh/sftp-server /usr/lib/ssh/sftp-server; do if [ -x "$f" ]; then echo "$f"; break; fi; done'
        : detect,
    ])
    const [home, services, cron, isolated, ss, program] = stdout.trimEnd().split('\n')
    this.sftpProgram = program
    if (this.mode !== 'local') this.home = home.startsWith('/') ? home : '/'
    Object.assign(this.details, {
      systemd: services === 'yes',
      cron: cron === 'yes',
      isolated: isolated === 'yes',
      ss: ss === 'yes',
    })
    this.emit('state')
  }
  files() {
    if (this.workspace) return this.workspace
    if (!this.online || this.mode !== 'ssh') throw new Error(tr('Connect to {0} first', this.host))
    if (this.helper) return this.helper.files
    if (this.runtime && !this.sftpProgram) return new LinuxFiles(this)
    return this.sftpChannel()
  }
  private sftpChannel() {
    if (!this.sftp) {
      const launch = this.runtime?.launch([this.sftpProgram!])
      const channel = new Sftp(
        launch?.args ?? [
          ...this.args('-T', '-o', 'ClearAllForwardings=yes', '-o', 'BatchMode=yes', '-s'),
          'sftp',
        ],
        () => {
          if (this.sftp === channel) this.sftp = undefined
        },
        launch ? (args) => spawn(launch.exe, args, { windowsHide: true }) : undefined,
      )
      this.sftp = channel
    }
    return this.sftp
  }
  async supplemental() {
    if (this.fetching || !this.online) return
    this.fetching = true
    try {
      const { stdout } = await this.exec('sh', ['-c', extra])
      const data: Record<string, string[]> = Object.fromEntries(
        stdout
          .trim()
          .split('\n')
          .map((s) => {
            const [key, ...parts] = s.split(' ')
            return [key, parts]
          }),
      )
      const value = (key: string) => Number(data[key]?.[0])
      const cpuLimit = value('cpu') / Number(data.cpu?.[1])
      const memoryLimit = value('memory')
      const t = Date.now(),
        v = value('usage_usec')
      const swap = value('SwapTotal:')
      this.details.cache = Math.round(value('Cached:') / 1024) + ' MiB'
      this.details.swap =
        Math.round((swap - value('SwapFree:')) / 1024) + ' / ' + Math.round(swap / 1024) + ' MiB'
      if (Number.isFinite(cpuLimit) && cpuLimit > 0) {
        this.details.cpuLimit = cpuLimit
        if (this.lastCpu && t > this.lastCpu.t && v >= this.lastCpu.v)
          this.details.cpuUsed = Math.min(100, (v - this.lastCpu.v) / (t - this.lastCpu.t) / cpuLimit / 10)
        this.lastCpu = { t, v }
      }
      if (Number.isFinite(memoryLimit)) {
        this.details.memoryLimit = memoryLimit
        this.details.memoryUsed = value('used')
      }
    } finally {
      this.fetching = false
    }
  }
  private sample(snapshot: any) {
    if (!this.online || this.paused) return
    const view = buildMonitorViewModel(snapshot, { ...DEFAULT_CONFIG.disk, hideParentMounts: false }) as Model
    this.warnings = Object.entries(snapshot).flatMap(([key, item]: [string, any]) =>
      item.lastError ? [key + ' · ' + (item.lastError.message || item.lastError.code)] : [],
    )
    this.supplemental().catch(() => {})
    this.record(view)
  }
  private record(view: Model) {
    this.model = view
    const p = view.performance
    const values: Point['values'] = {
      cpu: p.cpu.usagePercent,
      mem: p.memory.usagePercent,
      sshUp: p.sshTraffic.uploadBytesPerSecond ?? null,
      sshDown: p.sshTraffic.downloadBytesPerSecond ?? null,
      read: p.diskIo.readBytesPerSecond,
      write: p.diskIo.writeBytesPerSecond,
      rx: p.network.receiveBytesPerSecond,
      tx: p.network.transmitBytesPerSecond,
    }
    for (const card of p.gpus) {
      values['gpu' + card.idx] = card.util
      values['vram' + card.idx] = card.memPct
    }
    const t = Date.now()
    this.points.push({ t, interval: this.interval, values })
    this.trimHistory(t)
    this.emit('sample')
  }
  setHistoryMinutes(minutes: number) {
    if (minutes === this.historyMinutes) return
    this.historyMinutes = minutes
    this.trimHistory(Date.now())
  }
  private trimHistory(now: number) {
    const cutoff = now - this.historyMinutes * 60000
    let expired = 0
    while (expired < this.points.length && this.points[expired].t < cutoff) expired++
    if (expired) this.points.splice(0, expired)
  }
  stopMonitoring() {
    if (this.workspace) return this.stopWorkspaceMonitor()
    const collector = this.monitor
    if (!collector) return
    this.monitor = undefined
    this.monitorSource = undefined
    this.paused = false
    // The SSH transport also serves file operations and must outlive the collector.
    if (this.windows) collector.dispose()
    else collector.dispose({ keepRunner: true })
    this.emit('state')
  }
  startMonitor(interval: number, source: NonNullable<Session['monitorSource']> = 'manual') {
    if (!this.online) throw new Error(tr('Connect to the server first'))
    if (this.monitor) {
      this.setInterval(interval)
      return
    }
    this.monitorSource = source
    this.interval = interval
    if (this.workspace) {
      if (!this.workspace.info) throw Error(this.workspace.unavailable)
      this.monitor = {
        pause: () => this.syncWorkspace(),
        resume: () => this.syncWorkspace(),
        updateConfig: () => this.syncWorkspace(),
        stop: async (row: import('../types').ProcessRow) => {
          await this.workspace!.request({ type: 'stopProcess', key: row.processKey! })
          return true
        },
        dispose: () => this.stopWorkspaceMonitor(),
      }
      this.syncWorkspace()
      this.emit('state')
      return
    }
    if (this.windows) {
      if (this.mode !== 'ssh') this.state = 'Connecting'
      const collector = new WindowsCollector(
        this.host ? monitorSsh(this.host, this.config) : undefined,
        this.approve,
        interval,
        (frame) => {
          if (this.monitor !== collector || this.disposed) return
          const view = windowsModel(frame, this.details)
          this.error = ''
          this.warnings = []
          if (this.state !== 'Connected') {
            this.state = 'Connected'
            this.everConnected = true
            this.error = ''
            this.emit('state')
          }
          this.record(view)
        },
        (event, error) => {
          if (this.monitor !== collector || this.disposed) return
          this.error = error?.message || ''
          if (this.mode === 'ssh') {
            this.warnings = this.error ? [this.error] : []
            if (event !== 'lost') {
              this.monitor = undefined
              this.monitorSource = undefined
            }
            this.emit('state')
            return
          }
          this.state = 'Disconnected'
          if (event === 'lost') this.emit('state')
          else this.emit('finished', error)
        },
      )
      this.monitor = collector
      this.monitor.start()
      this.emit('state')
      return
    }
    const remote = this.transport
    const ssh = this.mode === 'ssh'
    const systemInfo = ssh ? new RemoteSystemInfo({ commandRunner: remote, fileReader: remote }) : null
    if (systemInfo) systemInfo.isolated = () => this.details.isolated
    const collector = new MonitorService({
      runtimeConfig: { ...DEFAULT_CONFIG, refreshInterval: interval },
      statusBarAvailable: false,
      commandRunner: remote,
      fileReader: ssh ? remote : null,
      systemInfo,
      isSsh: ssh,
      sshConnectionInfo: ssh ? () => remote.sshConnections : null,
      onSnapshot: (s: any) => {
        if (this.monitor === collector && !this.disposed) this.sample(s)
      },
    })
    this.monitor = collector
    this.monitor.start()
    this.emit('state')
  }
  get monitoring() {
    return !!this.monitor
  }
  async stopWindows(row: import('../types').ProcessRow) {
    if (!this.windows || !this.online || this.paused || !(await this.monitor?.stop(row)))
      throw Error(tr('The process changed or access was denied'))
  }
  setInterval(seconds: number) {
    if (seconds === this.interval) return
    this.interval = seconds
    this.monitor?.updateConfig({ ...DEFAULT_CONFIG, refreshInterval: seconds })
  }
  toggle() {
    if (!this.monitor || !this.online) return
    this.paused = !this.paused
    if (this.paused) this.monitor.pause()
    else this.monitor.resume({ force: true })
    this.emit('state')
  }
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.probe.abort()
    this.removeAllListeners()
    for (const child of this.children) child.dispose()
    this.sftp?.dispose()
    if (this.monitor) this.monitor.dispose()
    if (!this.monitor || this.windows) this.transport?.dispose()
  }
}
