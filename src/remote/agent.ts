import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'

// Never read private keys. Compare only the identities advertised by each
// agent, so a missing forward cannot silently select keys on the server.
export async function agentFingerprints(signal?: AbortSignal) {
  const exe =
    process.platform === 'win32'
      ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'OpenSSH', 'ssh-add.exe')
      : 'ssh-add'
  try {
    const { stdout } = await promisify(execFile)(exe, ['-l', '-E', 'sha256'], {
      signal,
      timeout: 5000,
      windowsHide: true,
    })
    return [...stdout.matchAll(/^\d+\s+(SHA256:[A-Za-z0-9+/=]+)/gm)].map((m) => m[1]).sort()
  } catch {
    return []
  }
}
