// SPDX-License-Identifier: AGPL-3.0-or-later
// The original checkout is never edited. Use the exact release, including its service protocol.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('.', import.meta.url))
const origin = 'https://github.com/Ray-lea/Argus.git'
const revision = '44461ebd2980238940e4406cdfa9691e69db6ed2' // v0.9.2
const sibling = [
  process.env.ARGUS_SOURCE,
  path.resolve(root, '../../Argus'),
  path.resolve(root, '../../../Argus'),
].find((dir) => dir && existsSync(path.join(dir, '.git')))
const argus = path.join(root, 'argus')
const run = (command, args, cwd = root) => execFileSync(command, args, { cwd, stdio: 'inherit' })
const repo = sibling || path.join(root, 'checkout')
if (!existsSync(path.join(repo, '.git')))
  run('git', ['clone', '--no-checkout', '--depth', '1', '--branch', 'v0.9.2', origin, repo])
const archive = path.join(root, 'argus.tar')
const upstream = readFileSync(path.join(root, 'source-files.txt'), 'utf8')
  .trim()
  .split(/\r?\n/)
  .filter((file) => file.startsWith('argus/'))
  .map((file) => file.slice('argus/'.length))
run('git', ['archive', '-o', archive, revision, ...upstream], repo)
mkdirSync(argus, { recursive: true })
run('tar', ['-xf', archive], argus)
rmSync(archive)
const manifest = path.join(argus, 'Cargo.toml')
const source = readFileSync(manifest, 'utf8')
writeFileSync(
  manifest,
  '[workspace]\nresolver = "3"\nmembers = ["crates/argus-core", "crates/argus-service"]\n\n' +
    source.slice(source.indexOf('[workspace.package]')),
)
run(
  'git',
  ['apply', '--no-index', '--directory=native/argus', 'native/argus.patch'],
  path.dirname(path.resolve(root)),
)
