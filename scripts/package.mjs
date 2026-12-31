import { createVSIX } from '@vscode/vsce'
import { readFile, access, cp, copyFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
for (const file of [
  'session-worker.mjs',
  'resources-monitor.exe',
  'resources-monitor-source.tar.gz',
  'explorer.js',
  'explorer.css',
  'git-editor.js',
  'git-editor.css',
  'monaco-LICENSE',
  'monaco-ThirdPartyNotices.txt',
])
  await access('dist/' + file)

await import('./check-licenses.mjs')

const { publisher, name, version } = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
)
const helper = JSON.parse(await readFile('remote-helper/package.json', 'utf8'))
if (helper.version !== version) throw Error('Helper version mismatch')
if (publisher !== 'SherlockNolan' || helper.publisher !== publisher)
  throw Error('Resources and Remote Helper must use Marketplace publisher SherlockNolan')
await cp('licenses', 'remote-helper/dist/licenses', { recursive: true })
for (const file of ['LICENSE', 'COMMERCIAL-LICENSE.md', 'THIRD-PARTY-NOTICES.md'])
  await copyFile(file, 'remote-helper/dist/' + file)
const output = resolve('artifacts', 'vsix', version)
await mkdir(output, { recursive: true })
const packagePath = (extension) => resolve(output, `${publisher}.${extension}-${version}.vsix`)
const helperPackage = packagePath(helper.name)
await createVSIX({
  cwd: resolve('remote-helper'),
  packagePath: helperPackage,
  dependencies: false,
  githubBranch: 'main',
  skipLicense: true,
})
await copyFile(helperPackage, 'dist/resources-remote.vsix')
await createVSIX({
  packagePath: packagePath(name),
  dependencies: false,
  githubBranch: 'main',
})
