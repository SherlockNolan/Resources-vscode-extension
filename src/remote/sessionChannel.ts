import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import type { Launch } from '../core/windows'
import type { JobRequest } from './jobs'
import { FileChannel } from './fileChannel'
import { protocol, type Response } from './protocol'

// Keep the command line short and shell-neutral for cmd, PowerShell and POSIX sh.
// Only the extension's bundled module is sent at bootstrap. Job inputs follow the handshake.
const boot = 'RESOURCES_SESSION_1'
const bootstrap = [
  "const l=require('readline').createInterface({input:process.stdin,crlfDelay:Infinity})",
  "l.once('line',s=>import('data:text/javascript;base64,'+require('zlib').gunzipSync(Buffer.from(s,'base64')).toString('base64')).then(m=>m.start(l)).catch(()=>process.exit(78)))",
  "console.log('" + boot + "')",
].join(';')
export const sessionCommand = ['node', '-e', bootstrap]
export const sshSessionCommand = 'node -e "' + bootstrap + '"'
let modulePayload: string | undefined
export class HelperUnavailable extends Error {}
export interface ChannelOptions {
  connectionTimeoutMilliseconds: number
  onClose: (channel: SessionChannel, error: Error, intentional: boolean, wasReady: boolean) => void
  onExit: (channel: SessionChannel) => void
}
type Stream = (name: 'stdout' | 'stderr', value: Buffer) => void
type Pending = { finish: (error?: Error, value?: any) => void; stream?: Stream }
type Options = {
  input?: string | Buffer
  signal?: AbortSignal
  timeoutMilliseconds: number
  maxBufferBytes?: number
}

// One connection per target. SshTransport owns reconnect timing, and only after a successful login.
// Each request is independent. Dropping the connection rejects everything without replaying writes.
export class SessionChannel {
  ready = false
  closed = false
  timeoutAvailable = true
  windows = false
  home = '/'
  connection?: { clientIp: string; clientPort: number; serverIp: string; serverPort: number }
  readonly files = new FileChannel((req) => this.request(req))
  private proc?: ChildProcessWithoutNullStreams
  private next = 0
  private jobs = new Map<string, Pending>()
  private exited!: () => void
  readonly exitPromise = new Promise<void>((resolve) => (this.exited = resolve))
  private handshake?: Pending
  private sent = false
  private buffer = ''
  constructor(
    private launch: Launch,
    private options: ChannelOptions,
  ) {}

  connect() {
    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => this.close(new Error('Remote Helper connection timed out')),
        this.options.connectionTimeoutMilliseconds,
      )
      this.handshake = {
        finish: (error) => {
          clearTimeout(timeout)
          error ? reject(error) : resolve()
        },
      }
      const fail = (error: Error) => this.close(error)
      let diagnostic = ''
      try {
        const child = (this.proc = spawn(this.launch.exe, this.launch.args, {
          windowsHide: true,
          stdio: 'pipe',
        }))
        child.on('error', fail)
        child.stdin.on('error', fail)
        child.stdout.on('error', fail)
        child.stderr.on('data', (b) => {
          if (!this.ready) diagnostic = (diagnostic + b).slice(-1024)
        })
        child.stdout.setEncoding('utf8')
        child.stdout.on('data', (chunk) => {
          try {
            this.receive(chunk)
          } catch {
            this.close(new Error('Invalid Remote Helper response'))
          }
        })
        child.once('close', (code) => {
          // An authentication or network error (ssh 255) must not cause a second login attempt.
          const unavailable = !this.ready && code !== null && code !== 255
          this.close(
            unavailable
              ? new HelperUnavailable()
              : new Error(diagnostic.trim() || 'Remote Helper disconnected'),
          )
          this.exit()
        })
      } catch (error) {
        fail(error as Error)
        this.exit()
      }
    })
  }
  private receive(chunk: string) {
    if (this.closed) return
    this.buffer += chunk
    let end
    while ((end = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, end).trimEnd()
      this.buffer = this.buffer.slice(end + 1)
      if (!this.sent) {
        if (line !== boot) continue
        this.sent = true
        modulePayload ??= gzipSync(readFileSync(path.join(__dirname, 'session-worker.mjs'))).toString(
          'base64',
        )
        this.proc!.stdin.write(modulePayload + '\n')
        continue
      }
      const data = JSON.parse(line)
      if (!this.ready) {
        if (
          data.type !== 'ready' ||
          data.protocol !== protocol ||
          !['linux', 'win32'].includes(data.platform) ||
          typeof data.home !== 'string' ||
          !data.home.startsWith('/')
        ) {
          this.close(new HelperUnavailable())
          return
        }
        this.windows = data.platform === 'win32'
        this.home = data.home
        const [clientIp, client, serverIp, server] = String(data.connection ?? '').split(' ')
        if (+client > 0 && +server > 0)
          this.connection = { clientIp, clientPort: +client, serverIp, serverPort: +server }
        this.ready = true
        this.handshake!.finish()
        this.handshake = undefined
        continue
      }
      this.reply(data)
    }
    if (this.buffer.length > (this.ready ? 128 * 1024 * 1024 : 16384))
      this.close(new Error('Oversized Remote Helper response'))
  }
  private reply(
    data: Response & {
      id: string
      type?: string
      stream: 'stdout' | 'stderr'
      data: string
      stderr?: string
      stdout?: string
    },
  ) {
    const task = this.jobs.get(data.id)
    if (!task) return
    if (data.type === 'output') {
      task.stream?.(data.stream, Buffer.from(data.data, 'base64'))
      return
    }
    if (data.error)
      task.finish(
        Object.assign(new Error(data.error), {
          code: data.code,
          exitCode: data.exitCode,
          stderr: data.stderr,
          stdout: data.stdout,
        }),
      )
    else task.finish(undefined, data.value)
  }
  exec(command: string, args: string[], options: { signal?: AbortSignal }) {
    return this.execFile(command, args, { ...options, timeoutMilliseconds: 300000 })
  }
  async execFile(command: string, args: string[], options: Options) {
    const { signal, timeoutMilliseconds, maxBufferBytes } = options
    const input = options.input == null ? undefined : Buffer.from(options.input).toString('base64')
    return this.request<{ stdout: string; stderr: string }>(
      {
        type: 'exec',
        command,
        args,
        options: { timeoutMilliseconds, maxBufferBytes, input },
      },
      signal,
      undefined,
      timeoutMilliseconds,
    )
  }
  async request<T>(
    req: JobRequest,
    signal?: AbortSignal,
    stream?: Stream,
    timeout = req.type === 'fs' ? 60000 : 0,
  ): Promise<T> {
    signal?.throwIfAborted()
    if (!this.ready || this.closed) throw Error('Remote Helper disconnected')
    const id = String(++this.next)
    const packet = JSON.stringify({ id, req }) + '\n'
    return new Promise<T>((resolve, reject) => {
      const finish = (error?: Error, value?: T) => {
        if (!this.jobs.delete(id)) return
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        error ? reject(error) : resolve(value!)
      }
      const cancel = (reason: Error) => {
        if (this.ready) this.proc!.stdin.write(JSON.stringify({ req: { type: 'cancel', target: id } }) + '\n')
        finish(reason)
      }
      const abort = () => cancel(signal?.reason ?? new Error('Request cancelled'))
      const timer =
        timeout > 0
          ? setTimeout(
              () => cancel(Object.assign(Error('Remote request timed out'), { code: 'ETIMEDOUT' })),
              timeout,
            )
          : undefined
      this.jobs.set(id, { finish, stream })
      signal?.addEventListener('abort', abort, { once: true })
      this.proc!.stdin.write(packet)
    })
  }
  close(error: Error, intentional = false) {
    if (this.closed) return
    this.closed = true
    const wasReady = this.ready
    this.ready = false
    this.handshake?.finish(error)
    for (const job of this.jobs.values()) job.finish(error)
    const child = this.proc
    if (child && child.exitCode === null && child.signalCode === null) {
      child.stdin.end()
      const timer = setTimeout(() => child.kill(), 1000)
      timer.unref()
      child.once('exit', () => clearTimeout(timer))
    }
    this.options.onClose(this, error, intentional, wasReady)
  }
  private exit() {
    this.exited()
    this.options.onExit(this)
  }
}
