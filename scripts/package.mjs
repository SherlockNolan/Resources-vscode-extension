import { createVSIX } from '@vscode/vsce'
import { readFile, access } from 'node:fs/promises'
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
await createVSIX({
  packagePath: publisher + '.' + name + '-' + version + '.vsix',
  dependencies: false,
  allowMissingRepository: true,
  skipLicense: true,
})
