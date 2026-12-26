import { createVSIX } from '@vscode/vsce'
import { readFile, access, writeFile, cp, copyFile } from 'node:fs/promises'
import { resolve } from 'node:path'
for (const file of [
  'resources-monitor.exe',
  'resources-monitor-source.tar.gz',
  'git-editor.js',
  'git-editor.css',
  'monaco-LICENSE',
  'monaco-ThirdPartyNotices.txt',
])
  await access('dist/' + file)

await import('./check-licenses.mjs')

const { publisher, name, displayName, description, version } = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
)
const helper = JSON.parse(await readFile('remote-helper/package.json', 'utf8'))
if (helper.version !== version) throw Error('Helper version mismatch')
if (publisher !== 'SherlockNolan' || helper.publisher !== publisher)
  throw Error('Resources and Remote Helper must use Marketplace publisher SherlockNolan')
await cp('licenses', 'remote-helper/dist/licenses', { recursive: true })
for (const file of ['LICENSE', 'COMMERCIAL-LICENSE.md', 'THIRD-PARTY-NOTICES.md'])
  await copyFile(file, 'remote-helper/dist/' + file)
const helperPackage = resolve(publisher + '.' + helper.name + '-' + version + '.vsix')
await createVSIX({
  cwd: resolve('remote-helper'),
  packagePath: helperPackage,
  dependencies: false,
  allowMissingRepository: true,
  skipLicense: true,
})
await copyFile(helperPackage, 'dist/resources-remote.vsix')
// The repository masthead can include HTML, badges and a preview. Start the
// installed Details page with extension metadata, then keep the README sections.
const readmePath = 'dist/readme.md'
const readme = await readFile('README.md', 'utf8')
const guide =
  '**Illustrated user guide.** Run **Developer: Open Extensions Folder** from the Command Palette. ' +
  `Open \`${publisher}.${name}-${version}/docs/README.md\` in VS Code and press \`Ctrl+Shift+V\` to preview it.`
await writeFile(
  readmePath,
  readme
    .replace(/^[\s\S]*?(?=^## )/m, () => `# ${displayName}\n\n${description}.\n\n${guide}\n\n`)
    // Strip figure lines before flattening links so no orphaned !alt text remains.
    .replace(/^!\[[^\]]*\]\(docs\/images\/[^)]+\)\r?\n\r?\n/gm, '')
    .replace(/\[([^\]]+)\]\((?:docs\/[^)]+|LICENSE|COMMERCIAL-LICENSE\.md|THIRD-PARTY-NOTICES\.md)\)/g, '$1'),
)
await createVSIX({
  packagePath: publisher + '.' + name + '-' + version + '.vsix',
  dependencies: false,
  readmePath,
  allowMissingRepository: true,
})
