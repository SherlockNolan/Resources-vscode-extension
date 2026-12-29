import { execFile } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'

let bridge: Promise<string> | undefined
export function desktop(dir: string) {
  return (bridge ??= (async () => {
    const exe = path.join(__dirname, 'resources-desktop.exe')
    if (existsSync(exe)) return exe
    // Cross-built VSIXs carry the same source. Compile once with the in-box framework.
    const source = path.join(__dirname, 'Desktop.cs')
    const id = createHash('sha256')
      .update(await fs.readFile(source))
      .digest('hex')
      .slice(0, 16)
    const output = path.join(dir, 'desktop-' + id + '.exe')
    if (!existsSync(output)) {
      await fs.mkdir(dir, { recursive: true })
      await promisify(execFile)(
        path.join(process.env.SystemRoot!, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
        ['/nologo', '/optimize+', '/out:' + output, source],
        { windowsHide: true },
      )
    }
    return output
  })())
}
export const encode = (s: string) => Buffer.from(s).toString('base64')
export const decode = (s: string) => Buffer.from(s, 'base64').toString('utf8')
export async function everything(
  dir: string,
  root: string,
  term: string,
  signal: AbortSignal,
  offset = 0,
  limit = 1024,
) {
  if (process.platform !== 'win32' || !path.isAbsolute(root) || /["\r\n]/.test(root + term))
    throw Error('Unavailable')
  const prefix = path.resolve(root).replace(/[\\/]?$/, '\\')
  const expr = '"' + prefix + '" ' + (term ? '"' + term + '"' : '')
  const { stdout } = await promisify(execFile)(
    await desktop(dir),
    ['find', encode(expr), String(limit), String(offset)],
    { signal, windowsHide: true, timeout: 5500, maxBuffer: 8388608 },
  )
  const [count, ...lines] = stdout.trim().split(/\r?\n/)
  return {
    total: Number(count),
    rows: lines
      .map((s) => ({ path: decode(s.slice(1)), directory: s.startsWith('D') }))
      .filter((x) => x.path.toLowerCase().startsWith(prefix.toLowerCase())),
  }
}
