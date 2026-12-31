import { build } from 'esbuild'

export async function editorOptions(outfile) {
  // Only the Git workbench loads Monaco. Bundle the worker locally because webviews
  // cannot start a worker directly from a vscode-resource URL.
  const worker = await build({
    entryPoints: ['monaco-editor/editor/editor.worker.js'],
    bundle: true,
    minify: true,
    write: false,
    format: 'iife',
    legalComments: 'none',
  })
  return {
    entryPoints: ['webviews/git/editor.ts'],
    outfile,
    globalName: 'ResourcesDiff',
    format: 'iife',
    bundle: true,
    minify: true,
    legalComments: 'eof',
    loader: { '.ttf': 'dataurl' },
    define: { __MONACO_WORKER__: JSON.stringify(worker.outputFiles[0].text) },
  }
}

export function extensionOptions(outfile) {
  return {
    entryPoints: ['src/extension.ts'],
    outfile,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    bundle: true,
    alias: { util: './scripts/util-compat.cjs' },
    external: ['vscode', './pty/lib/index.js'],
    legalComments: 'eof',
  }
}
