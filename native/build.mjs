// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process'
import { existsSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('.', import.meta.url))
const run = (exe, args) => execFileSync(exe, args, { cwd, stdio: 'inherit', windowsHide: true })
const copy = (name, source) => copyFileSync(path.join(source, name), path.resolve('dist', name))
const exe = 'resources-monitor.exe'
const archive = 'resources-monitor-source.tar.gz'
if (process.env.RESOURCES_NATIVE_DIR) {
  for (const name of [exe, archive]) copy(name, process.env.RESOURCES_NATIVE_DIR)
} else if (process.platform === 'win32') {
  const stamp = path.join(cwd, 'argus', '.prepared')
  const sources = readFileSync(path.join(cwd, 'source-files.txt'), 'utf8')
  const key = createHash('sha256')
    .update(sources)
    .update(readFileSync(path.join(cwd, 'prepare.mjs')))
    .update(readFileSync(path.join(cwd, 'argus.patch')))
    .digest('hex')
  if (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== key) {
    run(process.execPath, ['prepare.mjs'])
    writeFileSync(stamp, key)
  }
  const bin = path.join(process.env.USERPROFILE, '.cargo', 'bin', 'cargo.exe')
  const rustup = path.join(process.env.USERPROFILE, '.cargo', 'bin', 'rustup.exe')
  const cargo = (...args) =>
    run(existsSync(bin) ? bin : 'cargo', [...(existsSync(rustup) ? ['+1.100.0'] : []), ...args])
  cargo('build', '--locked', '--release')
  copy(exe, path.join(cwd, 'target/release'))
  // The full distribution also supports offline builds, including registry crates.
  cargo('vendor', '--locked', '--quiet', '--versioned-dirs', 'target/vendor')
  const digest = createHash('sha256').update(readFileSync(path.resolve('dist', exe))).digest('hex')
  writeFileSync(path.join(cwd, 'target/BINARY.sha256'), digest + '  ' + exe + '\n')
  run('tar', [
    '-czf',
    path.resolve('dist', archive),
    ...sources.trim().split(/\r?\n/),
    '-C',
    'target',
    'BINARY.sha256',
    'vendor',
  ])
} else {
  console.warn(
    'Linux development build. Set RESOURCES_NATIVE_DIR to include the Windows collector before packaging.',
  )
}
