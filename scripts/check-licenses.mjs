import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, readFile } from 'node:fs/promises'

const notices = await readFile('THIRD-PARTY-NOTICES.md', 'utf8')
for (const file of ['LICENSE', 'COMMERCIAL-LICENSE.md']) await access(file)
for (const [, file] of notices.matchAll(/\]\((licenses\/[^)]+)\)/g)) await access(file)

// Check prebuilt Windows artifacts too, including packages assembled on Linux.
const archive = 'dist/resources-monitor-source.tar.gz'
const members = new Set(
  execFileSync('tar', ['-tf', archive], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).split(/\r?\n/),
)
for (const name of [
  'BINARY.sha256',
  'Cargo.lock',
  '.cargo/vendor.toml',
  'vendor/',
  'README.md',
  'argus/LICENSE',
  'argus/THIRD-PARTY-NOTICES.txt',
  'argus/crates/argus-core/src/collector.rs',
  'argus/crates/argus-service/src/lib.rs',
  'argus.patch',
  'src/main.rs',
  'build.rs',
  'source-files.txt',
]) {
  if (!members.has(name)) throw Error(`Collector source archive is missing ${name}. Rebuild it on Windows.`)
}
const digest = createHash('sha256')
  .update(await readFile('dist/resources-monitor.exe'))
  .digest('hex')
const expected = execFileSync('tar', ['-xOf', archive, 'BINARY.sha256'], { encoding: 'utf8' })
if (expected.trim() !== digest + '  resources-monitor.exe')
  throw Error('Windows collector and corresponding source do not match. Rebuild both together.')
