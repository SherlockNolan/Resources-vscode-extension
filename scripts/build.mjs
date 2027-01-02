import { buildSessionHelper } from './build-session-helper.mjs'
import { createVSIX } from '@vscode/vsce'
import { build } from 'esbuild'
import { editorOptions, extensionOptions } from './bundles.mjs'
import { build as vite } from 'vite'
import { mkdir, copyFile, cp, writeFile, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

await vite({
  configFile: false,
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    lib: {
      entry: resolve('webviews/main.tsx'),
      formats: ['iife'],
      name: 'Resources',
      fileName: () => 'view.js',
      cssFileName: 'view',
    },
    rollupOptions: { output: { assetFileNames: '[name][extname]' } },
  },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
})
// Isolate the Monaco tree's list/input styles from other panels and the diff editor.
await build({
  entryPoints: ['webviews/explorer.ts'],
  outfile: 'dist/explorer.js',
  format: 'iife',
  bundle: true,
  minify: true,
  legalComments: 'eof',
  loader: { '.ttf': 'dataurl' },
})
await build(await editorOptions('dist/git-editor.js'))
for (const name of ['LICENSE', 'ThirdPartyNotices.txt']) {
  await copyFile('node_modules/monaco-editor/' + name, 'dist/monaco-' + name)
}
await buildSessionHelper('dist/session-worker.mjs')
await build(extensionOptions('dist/extension.js'))
for (const file of ['ssh/dispatcher.sh', 'collectors/process-snapshot.sh']) {
  const text = await readFile('src/monitor/' + file, 'utf8')
  await writeFile('dist/' + file.split('/').pop(), text.replaceAll('\r\n', '\n'))
}
await mkdir('dist/pty', { recursive: true })
for (const folder of ['lib', 'prebuilds/win32-x64']) {
  await cp('node_modules/node-pty/' + folder, 'dist/pty/' + folder, {
    recursive: true,
    filter: (source) => !/[.](map|pdb|ts)$/.test(source),
  })
}
await copyFile('node_modules/node-pty/LICENSE', 'dist/pty/LICENSE')
await import('../native/build.mjs')
await copyFile('native/Desktop.cs', 'dist/Desktop.cs')
if (process.platform === 'win32') {
  const { execFileSync } = await import('node:child_process')
  execFileSync(
    resolve(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
    ['/nologo', '/optimize+', '/out:' + resolve('dist/resources-desktop.exe'), resolve('native/Desktop.cs')],
    { windowsHide: true, stdio: 'inherit' },
  )
}
await build({
  entryPoints: ['src/remote/helper.ts'],
  outfile: 'remote-helper/dist/extension.js',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  alias: { util: './scripts/util-compat.cjs' },
  external: ['vscode'],
  legalComments: 'eof',
})
for (const file of [
  'resources-monitor.exe',
  'resources-monitor-source.tar.gz',
  'dispatcher.sh',
  'process-snapshot.sh',
])
  await copyFile('dist/' + file, 'remote-helper/dist/' + file)

// Development hosts need the same installable helper as the packaged extension.
await cp('licenses', 'remote-helper/dist/licenses', { recursive: true })
for (const file of ['LICENSE', 'COMMERCIAL-LICENSE.md', 'THIRD-PARTY-NOTICES.md'])
  await copyFile(file, 'remote-helper/dist/' + file)
await createVSIX({
  cwd: resolve('remote-helper'),
  packagePath: resolve('dist/resources-remote.vsix'),
  dependencies: false,
  githubBranch: 'main',
  skipLicense: true,
})
