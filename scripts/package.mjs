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

const { publisher, name, version } = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
)
const helper = JSON.parse(await readFile('remote-helper/package.json', 'utf8'))
if (helper.version !== version) throw Error('Helper version mismatch')
await cp('licenses', 'remote-helper/dist/licenses', { recursive: true })
await copyFile('THIRD-PARTY-NOTICES.md', 'remote-helper/dist/THIRD-PARTY-NOTICES.md')
const helperPackage = resolve(publisher + '.' + helper.name + '-' + version + '.vsix')
await createVSIX({
  cwd: resolve('remote-helper'),
  packagePath: helperPackage,
  dependencies: false,
  allowMissingRepository: true,
  skipLicense: true,
})
await copyFile(helperPackage, 'dist/resources-remote.vsix')
// VS Code strips relative links and images from the extension Details page.
// Keep the illustrated guides intact for the built-in Markdown preview.
const readmePath = 'dist/readme.md'
const readme = await readFile('README.md', 'utf8')
const guide =
  '**Illustrated user guide.** Run **Developer: Open Extensions Folder** from the Command Palette. ' +
  `Open \`${publisher}.${name}-${version}/docs/README.md\` in VS Code and press \`Ctrl+Shift+V\` to preview it.`
await writeFile(
  readmePath,
  readme
    .replace(/<!-- repository-preview -->[\s\S]*?<!-- \/repository-preview -->/, guide)
    .replace(/\[([^\]]+)\]\(docs\/[^)]+\)/g, '$1'),
)
await createVSIX({
  packagePath: publisher + '.' + name + '-' + version + '.vsix',
  dependencies: false,
  readmePath,
  allowMissingRepository: true,
  skipLicense: true,
})
