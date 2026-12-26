const { test } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const { existsSync, mkdtempSync, readFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')

const exe = path.resolve('dist/resources-monitor.exe')
const archive = 'dist/resources-monitor-source.tar.gz'
const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n').trim()
const unpack = (source, file) =>
  execFileSync('tar', ['-xOf', source, file], { encoding: 'utf8' }).replaceAll('\r\n', '\n').trim()

test('extension and collector have separate license declarations and complete notices', () => {
  assert.equal(require('../package.json').license, 'SEE LICENSE IN LICENSE')
  assert.match(read('native/Cargo.toml'), /license = "AGPL-3\.0-or-later"/)
  for (const file of ['README.md', 'LICENSE', 'COMMERCIAL-LICENSE.md', 'THIRD-PARTY-NOTICES.md']) {
    for (const [, href] of read(file).matchAll(/\]\((?!https?:)([^)#]+)[^)]*\)/g))
      assert.ok(existsSync(href), file + ' → ' + href)
  }
  const sources = read('native/source-files.txt').split('\n')
  for (const file of [
    'src',
    'argus.patch',
    'Cargo.lock',
    'build.rs',
    'argus/LICENSE',
    'argus/THIRD-PARTY-NOTICES.txt',
  ])
    assert.ok(sources.includes(file), file)
})

test(
  'the Windows binary exports its own license and patched sources without overwriting a file',
  { skip: process.platform !== 'win32' || !existsSync(exe) },
  () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'resources-source-'))
    const exported = path.join(folder, 'collector.tar.gz')
    try {
      const license = read('licenses/Argus-AGPL-3.0.txt')
      const output = execFileSync(exe, ['--license'], { encoding: 'utf8' }).replaceAll('\r\n', '\n')
      assert.ok(output.includes(license))
      execFileSync(exe, ['--source', exported])
      assert.notEqual(spawnSync(exe, ['--source', exported]).status, 0)
      assert.equal(unpack(exported, 'argus/LICENSE'), license)
      assert.match(unpack(exported, 'argus/crates/argus-core/src/gpu_process.rs'), /by_adapter/)
      for (const file of ['src/main.rs', 'build.rs', 'argus.patch', 'Cargo.lock', 'source-files.txt'])
        assert.equal(unpack(exported, file), read('native/' + file), file)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  },
)

test(
  'the full source bundle matches the executable and includes offline build inputs',
  { skip: !existsSync(archive) && !existsSync(exe) },
  async () => {
    await import('../scripts/check-licenses.mjs')
    assert.equal(unpack(archive, 'argus/LICENSE'), read('licenses/Argus-AGPL-3.0.txt'))
    assert.equal(unpack(archive, 'Cargo.lock'), read('native/Cargo.lock'))
  },
)
