const { buildSync } = require('esbuild')
const fs = require('node:fs')
const path = require('node:path')
const folder = path.resolve('.test-output')
fs.mkdirSync(folder, { recursive: true })
for (const file of ['ssh/dispatcher.sh', 'collectors/process-snapshot.sh'])
  fs.copyFileSync('src/monitor/' + file, path.join(folder, path.basename(file)))
buildSync({
  stdin: {
    contents:
      "export {replaced} from './src/files/search'; export {SearchFolders} from './src/files/searchFolders'; export {locationId} from './src/files/profiles';" +
      "export * from './src/files/inlineName';export * from './src/files/indexCache';export * from './src/files/discovery';export * from './src/files/query';export * from './src/files/desktop';export * from './src/files/hostOps';export { launch, Runner } from './src/git/runner';export { sshSessionCommand } from './src/remote/sessionChannel';export { forward } from './src/tunnels/forward';export * from './src/core/platform'; export * from './src/core/linuxFiles'; export * from './src/files/browserTree';" +
      "export * from './src/core/ssh'; export * from './src/core/windows'; export * from './src/core/windowsModel'; export * from './src/core/cuda'; export * from './src/files/storage'; export * from './src/files/transfers'; export * from './src/files/clipboard'; export * from './src/files/address'; export * from './src/files/directories'; export * from './src/core/processViews'",
    resolveDir: process.cwd(),
  },
  outfile: folder + '/engine.cjs',
  platform: 'node',
  alias: { util: './scripts/util-compat.cjs' },
  bundle: true,
})
module.exports = require(folder + '/engine.cjs')
