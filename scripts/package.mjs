import { createVSIX } from '@vscode/vsce'
import { readFile } from 'node:fs/promises'

const { publisher, name, version } = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
)
await createVSIX({
  packagePath: publisher + '.' + name + '-' + version + '.vsix',
  target: 'win32-x64',
  dependencies: false,
  allowMissingRepository: true,
  skipLicense: true,
})
