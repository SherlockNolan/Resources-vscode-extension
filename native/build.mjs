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
  const key = createHash('sha256')
    .update(readFileSync(path.join(cwd, 'prepare.mjs')))
    .update(readFileSync(path.join(cwd, 'argus.patch')))
    .digest('hex')
  if (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== key) {
    run(process.execPath, ['prepare.mjs'])
    writeFileSync(stamp, key)
  }
  const bin = path.join(process.env.USERPROFILE, '.cargo', 'bin', 'cargo.exe')
  const rustup = path.join(process.env.USERPROFILE, '.cargo', 'bin', 'rustup.exe')
  run(existsSync(bin) ? bin : 'cargo', [
    ...(existsSync(rustup) ? ['+1.100.0'] : []),
    'build',
    '--locked',
    '--release',
  ])
  copy(exe, path.join(cwd, 'target/release'))
  run('tar', [
    '-czf',
    path.resolve('dist', archive),
    'Cargo.toml',
    'Cargo.lock',
    'build.rs',
    'src',
    'prepare.mjs',
    'build.mjs',
    'argus.patch',
    'README.md',
    'argus',
  ])
} else {
  console.warn(
    'Linux development build. Set RESOURCES_NATIVE_DIR to include the Windows collector before packaging.',
  )
}
