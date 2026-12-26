import { createVSIX } from '@vscode/vsce'
import { readFile, access, writeFile } from 'node:fs/promises'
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

const { publisher, name, version } = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
)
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
    .replace(/\[([^\]]+)\]\((?:docs\/[^)]+|LICENSE|COMMERCIAL-LICENSE\.md|THIRD-PARTY-NOTICES\.md)\)/g, '$1'),
)
await createVSIX({
  packagePath: publisher + '.' + name + '-' + version + '.vsix',
  dependencies: false,
  readmePath,
  allowMissingRepository: true,
})
