import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import type { Runtime } from '../core/platform'
import type { Rule } from './types'
import { tr } from '../i18n'

// No container restart, published Docker port or inbound listener in the guest.
const copy = [
  'import os,socket,sys,threading',
  's=socket.create_connection((sys.argv[1],int(sys.argv[2])),10)',
  's.settimeout(None)',
  'def upload():',
  ' while True:',
  '  data=os.read(0,65536)',
  '  if not data: break',
  '  s.sendall(data)',
  ' s.shutdown(socket.SHUT_WR)',
  'threading.Thread(target=upload,daemon=True).start()',
  'while True:',
  ' data=s.recv(65536)',
  ' if not data: break',
  ' sys.stdout.buffer.write(data)',
  ' sys.stdout.buffer.flush()',
].join('\n')
const bridge = [
  'if command -v python3 >/dev/null; then exec python3 -I -S -c "$3" "$1" "$2"; fi',
  'if command -v nc >/dev/null; then exec nc "$1" "$2"; fi',
  'exit 127',
].join('\n')
export function forwardRuntime(
  runtime: Runtime,
  rule: Rule,
  port: number,
  update: (event: 'listening' | 'error' | 'warning', detail?: string) => void,
) {
  if (rule.target.startsWith('-')) throw Error(tr('Check the host and port numbers'))
  const cmd = runtime.launch(['sh', '-c', bridge, 'resources', rule.target, String(rule.remote), copy])
  const clients = new Set<() => void>()
  let stopped = false
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    if (stopped) {
      socket.destroy()
      return
    }
    const child = spawn(cmd.exe, cmd.args, { windowsHide: true })
    let detail = ''
    const close = () => {
      clients.delete(close)
      socket.destroy()
      child.kill()
    }
    clients.add(close)
    const warn = (e: Error) => {
      if (!stopped) update('warning', e.message)
      close()
    }
    child.on('error', warn)
    child.stderr.on('data', (b) => {
      detail = (detail + b).slice(-800)
    })
    child.stdin.on('error', () => socket.destroy())
    child.stdout.on('error', warn)
    socket.on('error', close)
    socket.once('close', close)
    child.once('close', (code) => {
      if (!stopped && code !== null) {
        if (code === 127) update('warning', tr('Port forwarding needs python3 or nc in the environment.'))
        else update('warning', code ? detail.trim() || tr('Connection failed') : undefined)
      }
      clients.delete(close)
      socket.end()
    })
    socket.pipe(child.stdin)
    child.stdout.pipe(socket)
  })
  server.once('error', (err) => {
    if (!stopped) update('error', err.message)
  })
  server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
    if (!stopped) update('listening')
  })
  return () => {
    stopped = true
    for (const close of clients) close()
    return new Promise<void>((resolve) => server.close(() => resolve()))
  }
}
