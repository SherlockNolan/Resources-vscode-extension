import { build } from 'esbuild'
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
await build({
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.js',
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  bundle: true,
  alias: { util: './scripts/util-compat.cjs' },
  external: ['vscode', './pty/lib/index.js'],
  legalComments: 'eof',
})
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
