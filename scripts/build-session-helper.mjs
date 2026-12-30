import { build } from 'esbuild'

export async function buildSessionHelper(outfile) {
  await build({
    entryPoints: ['src/remote/sessionWorker.ts'],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node18',
    minify: true,
    format: 'esm',
    banner: {
      js: "import {createRequire} from 'node:module';const require=createRequire(process.execPath);",
    },
  })
}
