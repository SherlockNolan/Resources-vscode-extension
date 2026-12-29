import type { Runtime } from '../core/platform'
import { forwardRuntime } from './runtime'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { tr } from '../i18n'
import { localAddress, targetAddress, validPort, type Rule } from './types'

export interface Endpoint {
  runtime?: Runtime
  online: boolean
  args(...options: string[]): string[]
}

// Test an exclusive bind instead of connecting to another application's service.
function available(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer((s) => s.destroy())
    server.once('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'EADDRINUSE' || e.code === 'EACCES') resolve(0)
      else reject(e)
    })
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
      const bound = server.address()
      server.close(() => resolve(bound && typeof bound !== 'string' ? bound.port : 0))
    })
  })
}

export async function suggestPort(preferred: number, reserved: (n: number) => boolean) {
  if (!validPort(preferred)) throw Error(tr('Check the host and port numbers'))
  for (let port = preferred; port <= Math.min(preferred + 63, 65535); port++) {
    if (!reserved(port) && (await available(port))) return port
  }
  const port = await available(0)
  if (!port || reserved(port)) throw Error(tr('No local port is available'))
  return port
}

export function forward(
  exe: string,
  session: Endpoint,
  rule: Rule,
  port: number,
  update: (event: 'listening' | 'error' | 'warning', detail?: string) => void,
) {
  if (session.runtime) return forwardRuntime(session.runtime, rule, port, update)
  const args = session.args(
    '-NT',
    '-v',
    '-o',
    'BatchMode=yes',
    '-o',
    'ExitOnForwardFailure=yes',
    '-o',
    'ControlPath=none',
    '-o',
    'ControlMaster=no',
    '-L',
    localAddress(port) + ':' + targetAddress(rule),
  )
  const child = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
  let pending = '',
    diagnostic = '',
    listening = false,
    closing = false
  const timer = setTimeout(() => {
    diagnostic = tr('Timed out waiting for SSH to listen on {0}', localAddress(port))
    child.kill()
  }, 35000)
  // OpenSSH -v confirms the specific bind. A successful spawn alone does not mean
  // authentication or port allocation succeeded. Never publish verbose SSH logs.
  const line = (text: string) => {
    if (closing) return
    if (text.includes('Local forwarding listening on 127.0.0.1 port ' + port + '.')) {
      clearTimeout(timer)
      listening = true
      update('listening')
    } else if (
      !/^debug\d:|^OpenSSH|^Authenticated to |^Transferred:|^Bytes per second:/.test(text) &&
      text.trim()
    ) {
      diagnostic = (diagnostic + text + '\n').slice(-1200)
      if (listening && /open failed:/.test(text)) update('warning', text)
    } else if (listening && text.includes('Connection to port ' + port + ' forwarding to ')) {
      update('warning')
    }
  }
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    const lines = (pending + chunk).split(/\r?\n/)
    pending = lines.pop()!.slice(-4096)
    lines.forEach(line)
  })
  const closed = new Promise<void>((resolve) => {
    child.on('error', (error) => {
      diagnostic = error.message
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      if (!closing) update('error', (diagnostic + pending).trim() || tr('SSH exited ({0})', String(code)))
      resolve()
    })
  })
  return () => {
    closing = true
    clearTimeout(timer)
    child.kill()
    return closed
  }
}
