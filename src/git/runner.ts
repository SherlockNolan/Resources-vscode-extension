import { windowsGit, windowsPath, type Runtime } from '../core/platform'
import { tr } from '../i18n'
import { AsyncLocalStorage } from 'node:async_hooks'
import { spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import type { Location } from '../types'
import type { SessionChannel } from '../remote/sessionChannel'
import type { WorkspaceClient } from '../remote/client'
import type { Activity, ActivitySource, CommandProgress } from './model'

export interface Login {
  user?: string
  token?: string
  agent?: boolean
  url?: string
}
export interface Options {
  background?: boolean
  label?: string
  write?: boolean
  input?: string
  env?: Record<string, string>
  ok?: number[]
  login?: (signal: AbortSignal) => Promise<Login>
  progress?: (phase: CommandProgress) => void
  signal?: AbortSignal
  retry?: (() => Promise<unknown>) | false
  quiet?: boolean
  limit?: number
  group?: string
  stall?: number
  sensitive?: boolean
}
export interface Remote {
  helper?: SessionChannel
  runtime?: Runtime
  windows?: boolean
  exe: string
  args: (...a: string[]) => string[]
}
export type CommandFeedback = Pick<Options, 'progress' | 'signal'>
export const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"
export const command = (args: string[]) =>
  'git ' + args.map((x) => (/^[\w./:@+=,-]+$/.test(x) ? x : quote(x))).join(' ')
export function clean(s: string, secrets: string[] = []) {
  for (const t of secrets) if (t) s = s.replaceAll(t, '***')
  return s
    .replace(/(https?:\/\/)[^/\s]*@/gi, '$1***@')
    .replace(/(https?:\/\/[^\s?]+)\?[^\s]*/gi, '$1?***')
    .replace(
      /((?:proxy-)?authorization|password|access_token|private-token|oauth_token|token)\s*[:=]\s*[^\r\n]*/gi,
      '$1=***',
    )
    .replace(/\b(?:gh[pousr]_|github_pat_|glpat-)[\w-]+/gi, '***')
}
export function checkedURL(url: string) {
  if (
    typeof url !== 'string' ||
    !url ||
    /%(?:00|0a|0d)/i.test(url) ||
    /[\x00-\x20]|^[-!]|::(?![0-9a-f]*\])/i.test(url)
  )
    throw Error(tr('Invalid Git URL'))
  if (/^https:\/\//i.test(url)) {
    const u = new URL(url)
    if (u.password || u.username || u.search || u.hash)
      throw Error(tr('Remove credentials and parameters from the URL and choose an account in Git Accounts'))
    return 'https'
  }
  if (/^ssh:\/\//i.test(url)) {
    const u = new URL(url)
    if (!u.hostname || u.password || u.search || u.hash)
      throw Error(tr('SSH URLs cannot contain passwords or parameters'))
    return 'ssh'
  }
  if (/^(?:[\w.-]+@)?[\w.-]+:[^/\\].+/.test(url)) return 'ssh'
  if (/^(file:\/\/|\/|[A-Za-z]:[\\/]|\.{1,2}\/)/.test(url)) return 'file'
  throw Error(tr('Use HTTPS, SSH or a file path'))
}
// The helper handles only the target which was authorized. Never persist credentials via "store".
const helper = String.raw`!f() {
 [ "$1" = get ] || exit 0
 p= h= r=
 while IFS='=' read -r k v; do
 case "$k" in protocol) p=$v;; host) h=$v;; path) r=$v;; esac
 done
 if [ "$p://$h/$r" = "$RES_URL" ]; then printf 'username=%s\npassword=%s\n' "$RES_USER" "$RES_SECRET"; fi
}; f`
// Electron may omit an intentionally empty GIT_CONFIG_VALUE_n inherited from a parent.
function localEnvironment() {
  const env = { ...process.env }
  for (const key of Object.keys(env))
    if (/^GIT_CONFIG_KEY_\d+$/.test(key)) env[key.replace('_KEY_', '_VALUE_')] ??= ''
  return env
}
export function launch(loc: Location, argv: string[], opt: Options, login: Login, remote?: Remote) {
  const args = ['--no-pager', '--literal-pathspecs', '-c', 'color.ui=false', '-c', 'core.quotePath=false']
  const extra: Record<string, string> = {
    GIT_TERMINAL_PROMPT: '0',
    GIT_EDITOR: 'true',
    GIT_MERGE_AUTOEDIT: 'no',
    GCM_INTERACTIVE: 'never',
    GIT_OPTIONAL_LOCKS: '0',
    LC_ALL: 'C',
    ...opt.env,
  }
  if (login.token) {
    if (!login.url || checkedURL(login.url) !== 'https' || /[\r\n\0]/.test(login.token + (login.user || '')))
      throw Error(tr('Invalid HTTPS credentials'))
    const u = new URL(login.url)
    Object.assign(extra, {
      RES_URL: u.protocol + '//' + u.host + '/' + decodeURIComponent(u.pathname.slice(1)),
      RES_USER: login.user || 'oauth2',
    })
    args.push(
      '-c',
      'credential.helper=',
      '-c',
      'credential.useHttpPath=true',
      '-c',
      'credential.helper=' + helper,
      '-c',
      'http.followRedirects=false',
      '-c',
      'http.extraHeader=',
    )
  }
  if (login.token || login.agent) {
    args.push('-c', 'fetch.recurseSubmodules=false', '-c', 'push.recurseSubmodules=no')
    Object.assign(extra, {
      GIT_TRACE: '0',
      GIT_TRACE_CURL: '0',
      GIT_CURL_VERBOSE: '0',
      GIT_TRACE_REDACT: '1',
    })
  }
  if (login.agent) extra.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes -o ForwardAgent=no'
  args.push(...argv)
  if (!loc.host)
    return {
      exe: 'git',
      args,
      options: { cwd: loc.path, env: { ...localEnvironment(), ...extra, RES_SECRET: login.token || '' } },
      input: opt.input || '',
    }
  if (!remote) throw Error(tr('SSH is disconnected'))
  // Keep stdin open as a cancellation pipe. The remote supervisor owns only this task's process group.
  const script = [
    'set +x',
    'cd ' + quote(remote.windows ? windowsPath(loc.path) : loc.path) + ' || exit 1',
    'IFS= read -r RES_SECRET || exit 1',
    'export RES_SECRET',
    'IFS= read -r payload || exit 1',
    ...Object.entries(extra).map(([k, v]) => 'export ' + k + '=' + quote(v)),
    'group=; if command -v setsid >/dev/null; then group=setsid; fi',
    'printf %s "$payload" | base64 -d | $group git ' + args.map(quote).join(' ') + ' &',
    'job=$!',
    'target=$job; if [ -n "$group" ]; then target=-$job; fi',
    'exec 3<&0',
    '(read -r stop <&3; kill -TERM "$target" 2>/dev/null; sleep 2; kill -KILL "$target" 2>/dev/null) >/dev/null 2>&1 &',
    'guard=$!',
    'wait "$job"; rc=$?',
    'kill "$guard" 2>/dev/null; exit "$rc"',
  ].join('\n')
  const input = (login.token || '') + '\n' + Buffer.from(opt.input || '').toString('base64') + '\n'
  if (remote.runtime) {
    if (login.agent) throw Error(tr('Use the environment’s Git configuration for SSH keys.'))
    return { ...remote.runtime.launch(['sh', '-c', script]), options: {}, input }
  }
  return {
    exe: remote.exe,
    args: [
      ...remote.args(
        '-T',
        login.agent ? '-A' : '-a',
        '-o',
        'ControlPath=none',
        '-o',
        'BatchMode=yes',
        '-o',
        'ClearAllForwardings=yes',
      ),
      remote.windows ? windowsGit : 'sh -c ' + quote(script),
    ],
    options: {},
    input: remote.windows ? Buffer.from(script).toString('base64') + '\n' + input : input,
  }
}
interface Task {
  info: Activity
  loc: Location
  argv: string[]
  opt: Options
  group: string
  owner?: symbol
  stop?: () => void
  canceled?: boolean
  controller: AbortController
  promise: Promise<Buffer>
  resolve: (x: Buffer) => void
  reject: (e: Error) => void
}
// Each entry can hold 32k of output and a retry closure. Keep the original memory bound.
const maxCompleted = 350
export class Runner {
  private serial = 0
  private repeats = new AsyncLocalStorage<() => Promise<unknown>>()
  withRetry<T>(retry: () => Promise<unknown>, action: () => Promise<T>) {
    return this.repeats.run(retry, action)
  }
  private activitySource = new AsyncLocalStorage<ActivitySource>()
  withActivitySource<T>(source: ActivitySource, action: () => Promise<T>) {
    return this.activitySource.run(source, action)
  }
  private operation = new AsyncLocalStorage<symbol | undefined>()
  private reserved = new Map<string, symbol>()
  async withGroup<T>(group: string, action: () => Promise<T>) {
    if (this.reserved.has(group)) throw Error(tr('A Git operation is already using this repository.'))
    const owner = Symbol(group)
    this.reserved.set(group, owner)
    try {
      return await this.operation.run(owner, action)
    } finally {
      this.reserved.delete(group)
      this.pump()
    }
  }
  pendingWrites(host: string) {
    return [...this.tasks.values()]
      .filter((t) => t.loc.host === host && t.opt.write && !t.canceled)
      .map((t) => t.info.label)
  }
  private tasks = new Map<number, Task>()
  private archive = new Map<number, () => Promise<unknown>>()
  history: Activity[] = []
  private keep = maxCompleted
  private retentionMs = 0
  private groups = new Set<string>()
  private running = 0
  private timer?: NodeJS.Timeout
  private disposed = false
  constructor(
    private remote: (host: string) => Remote,
    private notify: () => void = () => {},
    private workspace?: (host: string) => WorkspaceClient | undefined,
  ) {}
  private changed() {
    if (!this.timer)
      this.timer = setTimeout(() => {
        this.timer = undefined
        this.notify()
      }, 90)
  }
  setActivityRetention(threshold = 100, minutes = 10) {
    if (Number.isInteger(threshold) && threshold >= 0) this.keep = Math.min(threshold, maxCompleted)
    if (Number.isInteger(minutes) && minutes >= 0) this.retentionMs = minutes * 60_000
    this.pruneActivities()
  }
  pruneActivities(now = Date.now()) {
    if (this.history.length - this.tasks.size <= this.keep) return
    // A long-running command can finish after many newer entries in the queue.
    const completed = this.history.filter((x) => x.ended !== undefined).sort((a, b) => b.ended! - a.ended!)
    const expired = completed
      .slice(this.keep)
      .filter((x, i) => i + this.keep >= maxCompleted || now - x.ended! >= this.retentionMs)
    if (expired.length) this.clearActivities(new Set(expired.map((x) => x.id)))
  }
  clearActivities(ids: ReadonlySet<number>) {
    this.history = this.history.filter((x) => {
      if (x.ended === undefined || !ids.has(x.id)) return true
      this.archive.delete(x.id)
      return false
    })
    this.changed()
  }
  private finishTask(t: Task) {
    t.info.ended = Date.now()
    this.tasks.delete(t.info.id)
    t.opt.progress?.('Finished')
    this.pruneActivities(t.info.ended)
  }
  run(loc: Location, argv: string[], opt: Options = {}) {
    if (this.disposed) return Promise.reject(Error(tr('The Git service is closed')))
    const group = opt.group || JSON.stringify([loc.host, loc.path]),
      now = Date.now()
    const active = this.operation.getStore()
    const owner = this.reserved.get(group) === active ? active : undefined
    const display = clean(command(argv))
    const repeat = opt.sensitive ? undefined : opt.retry || this.repeats.getStore()
    const source = this.activitySource.getStore() ?? (opt.background ? 'background' : 'user')
    if (opt.background && !opt.input) {
      for (const t of this.tasks.values())
        if (
          !t.canceled &&
          t.owner === owner &&
          t.info.background &&
          t.info.source === source &&
          t.loc.host === loc.host &&
          t.loc.path === loc.path &&
          t.info.command === display
        )
          return t.promise
    }
    const info: Activity = {
      host: loc.host,
      path: loc.path,
      id: ++this.serial,
      label: opt.label || argv[0],
      background: !!opt.background,
      source,
      command: display,
      status: 'In Queue',
      last: now,
      queued: now,
      output: '',
      retry: opt.retry !== false && (!!repeat || !opt.write),
      stall: opt.stall || 30,
    }
    let resolve!: (x: Buffer) => void, reject!: (e: Error) => void
    const promise = new Promise<Buffer>((ok, no) => {
      resolve = ok
      reject = no
    })
    // The queue may be drained by a different webview. Keep authorization in the requesting one.
    const queued = opt.login ? { ...opt, login: AsyncLocalStorage.bind(opt.login) } : opt
    const task = {
      info,
      loc,
      argv,
      opt: queued,
      group,
      owner,
      promise,
      resolve,
      reject,
      controller: new AbortController(),
    }
    this.tasks.set(info.id, task)
    this.history.unshift(info)
    if (info.retry)
      this.archive.set(
        info.id,
        repeat || (() => this.run(loc, argv, { ...opt, background: false, progress: undefined })),
      )
    opt.progress?.('In Queue')
    if (opt.signal) {
      const cancel = () => this.cancel(info.id)
      if (opt.signal.aborted) cancel()
      else {
        opt.signal.addEventListener('abort', cancel, { once: true })
        const done = () => opt.signal?.removeEventListener('abort', cancel)
        void promise.then(done, done)
      }
    }
    this.changed()
    this.pump()
    return promise
  }
  async text(loc: Location, args: string[], opt?: Options) {
    return (await this.run(loc, args, opt)).toString('utf8')
  }
  private pump() {
    if (this.disposed) return
    const pending = Array.from(this.tasks.values())
      .filter((t) => !t.info.started && !t.canceled)
      .sort((a, b) => Number(a.info.background) - Number(b.info.background))
    for (const t of pending) {
      if (this.running >= 8 && t.group !== 'credentials') continue
      if (this.groups.has(t.group)) continue
      if (this.reserved.has(t.group) && this.reserved.get(t.group) !== t.owner) continue
      this.groups.add(t.group)
      this.running++
      t.info.started = Date.now()
      void this.operation.run(t.owner, () => this.withActivitySource(t.info.source, () => this.execute(t)))
        .then(t.resolve, t.reject)
        .finally(() => {
          this.finishTask(t)
          this.running--
          this.groups.delete(t.group)
          this.changed()
          this.pump()
        })
    }
  }
  private async execute(t: Task) {
    const { info, loc, argv, opt } = t
    let secrets: string[] = []
    const append = (s: string) => {
      info.output = (info.output + clean(s, secrets)).slice(-32000)
      this.changed()
    }
    try {
      info.status = opt.login ? 'Waiting for authorization' : 'Running'
      if (opt.login) opt.progress?.('Waiting for authorization')
      this.changed()
      const signal = t.controller.signal
      const login = opt.login
        ? await Promise.race([
            opt.login(signal),
            new Promise<never>((_, reject) =>
              signal.addEventListener('abort', () => reject(Error(tr('Canceled'))), { once: true }),
            ),
          ])
        : {}
      if (t.canceled) throw Error(tr('Canceled'))
      if (login.token)
        secrets = [
          login.token,
          encodeURIComponent(login.token),
          Buffer.from((login.user || 'oauth2') + ':' + login.token).toString('base64'),
        ]
      const native = loc.host ? this.workspace?.(loc.host) : undefined
      if (native && login.agent) await native.verifyAgent(signal)
      const remote = loc.host && !native ? this.remote(loc.host) : undefined
      // Forwarding the agent must remain isolated to one authorized SSH task.
      const peer = native ?? (login.agent ? undefined : remote?.helper)
      signal.throwIfAborted()
      info.status = 'Running'
      info.last = Date.now()
      opt.progress?.('Running')
      this.changed()
      return await new Promise<Buffer>((resolve, reject) => {
        const chunks: Buffer[] = []
        let size = 0,
          over = false,
          err = '',
          killTimer: NodeJS.Timeout | undefined
        const decoder = new StringDecoder('utf8')
        const stdout = (b: Buffer) => {
          info.last = Date.now()
          size += b.length
          if (size > (opt.limit || 64 * 1024 * 1024)) {
            over = true
            t.stop?.()
            return
          }
          chunks.push(b)
          if (!opt.quiet && !opt.sensitive && !login.token && info.output.length < 31000)
            append(b.toString().replaceAll('\0', ' '))
        }
        const stderr = (b: Buffer) => {
          info.last = Date.now()
          const s = decoder.write(b)
          err = (err + s).slice(-32000)
          if (opt.sensitive) return
          if (!login.token) append(s)
          else {
            info.output = clean(err.replace(/[^\r\n]*$/, ''), secrets)
            this.changed()
          }
        }
        const finish = (code: number | null) => {
          clearTimeout(killTimer)
          info.code = code ?? undefined
          const result = Buffer.concat(chunks)
          if (login.token)
            info.output = clean(err + (opt.quiet ? '' : result.subarray(0, 16000).toString()), secrets)
          if (over)
            return reject(
              Error(tr('Git output is too large. Narrow the filter or open the file separately.')),
            )
          if (t.canceled || code === null || (!opt.ok?.includes(code) && code !== 0)) {
            if (opt.write && (code === 255 || code === null || t.canceled)) info.status = 'Result unknown'
            return reject(
              Error(
                t.canceled
                  ? tr('Task stopped')
                  : opt.sensitive
                    ? tr('Local credentials unavailable. Switch accounts or sign in locally.')
                    : clean(
                        err || result.toString().slice(0, 1000) || tr('Git exit code {0}', String(code)),
                        secrets,
                      ),
              ),
            )
          }
          if (opt.quiet)
            append(opt.sensitive ? tr('Credentials retrieved') : '\n' + tr('Returned {0} bytes', size))
          info.status = 'Succeeded'
          resolve(result)
        }
        if (peer) {
          t.stop = () => t.controller.abort()
          void peer
            .request<number | null>(
              {
                type: 'git',
                cwd: loc.path,
                args: argv,
                login,
                input: opt.input,
                env: opt.env,
                limit: opt.limit || 64 * 1024 * 1024,
              },
              signal,
              (key, data) => (key === 'stdout' ? stdout : stderr)(data),
            )
            .then(finish, (error) => {
              if (opt.write) info.status = 'Result unknown'
              reject(error)
            })
          return
        }
        const spec = launch(loc, argv, opt, login, remote)
        const child = spawn(spec.exe, spec.args, { ...spec.options, windowsHide: true, stdio: 'pipe' })
        t.stop = () => {
          if (child.exitCode !== null || killTimer) return
          if (loc.host) child.stdin.end('cancel\n')
          else if (process.platform === 'win32' && child.pid)
            spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
              windowsHide: true,
              stdio: 'ignore',
            }).on('error', () => child.kill())
          else child.kill()
          killTimer = setTimeout(() => child.kill('SIGKILL'), 3500)
        }
        child.stdin.on('error', () => {})
        child.on('error', reject)
        child.stdout.on('data', stdout)
        child.stderr.on('data', stderr)
        child.on('close', finish)
        if (loc.host) child.stdin.write(spec.input)
        else child.stdin.end(spec.input)
      })
    } catch (e) {
      if ((info.status as string) !== 'Result unknown') info.status = t.canceled ? 'Canceled' : 'Failed'
      const m = clean(e instanceof Error ? e.message : String(e), secrets)
      if (e instanceof Error && e.name === 'Canceled') info.status = 'Canceled'
      if (!info.output.includes(m)) append('\n' + m)
      throw Object.assign(Error(m), { unknown: info.status === 'Result unknown' })
    }
  }
  cancel(id: number) {
    const t = this.tasks.get(id)
    if (!t) return
    t.canceled = true
    t.controller.abort()
    if (!t.info.started) {
      t.info.status = 'Canceled'
      this.finishTask(t)
      t.reject(Error(tr('Canceled')))
    } else t.stop?.()
    this.changed()
  }
  disconnect(host: string) {
    for (const t of this.tasks.values()) if (t.loc.host === host) this.cancel(t.info.id)
  }
  retry(id: number) {
    const repeat = this.tasks.has(id) ? undefined : this.archive.get(id)
    if (repeat) return this.withActivitySource('user', repeat)
  }
  dispose() {
    this.disposed = true
    for (const id of this.tasks.keys()) this.cancel(id)
    clearTimeout(this.timer)
  }
}
