import { tr } from '../i18n'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import type { Location } from '../types'
const ps = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
)
const script = [
  '[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)',
  'Add-Type -Namespace Resources -Name Clipboard -MemberDefinition \'[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();\'',
  '$sequence=[Resources.Clipboard]::GetClipboardSequenceNumber()',
  '$files=@(Get-Clipboard -Format FileDropList -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })',
  'ConvertTo-Json -InputObject @{sequence=$sequence;files=$files} -Compress',
].join('\n')
async function windowsFiles() {
  if (process.platform !== 'win32') return { sequence: 0, files: [] as string[] }
  const { stdout } = await promisify(execFile)(
    ps,
    [
      '-NoProfile',
      '-NonInteractive',
      '-STA',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    { windowsHide: true, timeout: 6000, maxBuffer: 4 * 1024 * 1024 },
  )
  return JSON.parse(stdout.replace(/^\uFEFF/, '')) as { sequence: number; files: string[] }
}
export class FileClipboard {
  private pending?: Promise<{ items: Location[]; move: boolean; sequence: number }>
  async copy(items: Location[], move: boolean) {
    this.pending = windowsFiles().then(({ sequence }) => ({ items, move, sequence }))
    await this.pending
  }
  async paste() {
    const held = await this.pending
    const { sequence, files } = await windowsFiles()
    if (held?.sequence === sequence) {
      if (held.move) this.pending = undefined
      return held
    }
    this.pending = undefined
    if (!files.length) throw new Error(tr('Copy files in Resources or Windows File Explorer first'))
    return { items: files.map((path) => ({ host: '', path })), move: false }
  }
}
