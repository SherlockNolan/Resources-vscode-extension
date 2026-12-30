// Bundled separately. Runs with the target user's Node.js, without a VS Code host,
// installed files, a listening port, or a service that outlives the connection.
import type { Interface } from 'node:readline'
import { homedir } from 'node:os'
import { RemoteJobs, type JobRequest } from './jobs'
import { protocol, type RemoteEvent } from './protocol'

const { CommandRunner } = require('../monitor/core/command-runner')
const windows = process.platform === 'win32'
const disk = (path: string) => (windows ? path.replace(/^\/([a-z]:)(?:\/|$)/i, '$1/') : path)
const uriPath = (path: string) => (windows ? '/' + path.replaceAll('\\', '/') : path)

export function start(lines: Interface) {
  if (Number(process.versions.node.split('.')[0]) < 18 || (!windows && process.platform !== 'linux'))
    process.exit(78)
  const runner = new CommandRunner()
  const write = (packet: object) =>
    new Promise<void>((resolve, reject) => {
      process.stdout.write(JSON.stringify(packet) + '\n', (error) => (error ? reject(error) : resolve()))
    })
  const service = new RemoteJobs(
    (event: RemoteEvent) => write(event),
    disk,
    uriPath,
    (cmd, args, options) => runner.execFile(cmd, args, options),
  )
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    service.dispose()
    runner.dispose()
    lines.close()
    process.stdin.destroy()
  }
  const handle = async ({ id, req }: { id: string; req: JobRequest }) => {
    if (req.type === 'exec') {
      const options = req.options as { input?: string | Buffer }
      if (typeof options.input === 'string') options.input = Buffer.from(options.input, 'base64')
    }
    let value
    try {
      value = await service.handle(id, req)
    } catch (e: any) {
      if (!stopped)
        await write({
          id,
          error: e.message || 'Remote command failed',
          code: e.code,
          exitCode: e.exitCode,
          stderr: e.stderr,
          stdout: e.stdout,
        })
      return
    }
    if (!stopped && req.type !== 'cancel') await write({ id, value })
  }
  process.stdout.on('error', stop)
  process.on('SIGTERM', stop)
  process.on('SIGHUP', stop)
  lines.on('close', stop)
  lines.on('line', (text) => {
    if (stopped) return
    try {
      void handle(JSON.parse(text)).catch(stop)
    } catch {
      stop()
    }
  })
  return write({
    type: 'ready',
    protocol,
    home: uriPath(homedir()),
    platform: process.platform,
    connection: process.env.SSH_CONNECTION,
  })
}
