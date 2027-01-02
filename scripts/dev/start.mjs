import { context } from 'esbuild'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { existsSync, writeFileSync } from 'node:fs'
import { cp, mkdir } from 'node:fs/promises'
import { resolve, basename } from 'node:path'
import { spawn } from 'node:child_process'
import { editorOptions, extensionOptions } from '../bundles.mjs'
import { host, syncAssets, watchAssets } from './sync.mjs'

const ui = process.argv.includes('--ui')
const launch = !process.argv.includes('--no-open')
const watches = []
let server
let stopping = false
let stopWatching
function reloadNeeded() {
  writeFileSync(host + '/.reload', String(Date.now()))
  console.log('Resources changed. Use Developer: Reload Window in the development host.')
}
async function stop() {
  if (stopping) return
  stopping = true
  stopWatching?.()
  await Promise.all([...watches.map((w) => w.dispose()), server?.close()])
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)

async function watch(options, onBuild) {
  const initial = Promise.withResolvers()
  const build = await context({
    ...options,
    plugins: [
      ...(options.plugins ?? []),
      {
        name: 'resources-watch',
        setup(builder) {
          builder.onEnd((result) => {
            if (result.errors.length) initial.reject(Error(result.errors[0].text))
            else {
              onBuild(result)
              initial.resolve()
            }
          })
        },
      },
    ],
  })
  watches.push(build)
  await build.watch()
  await initial.promise
}

async function stageExtension() {
  // Build once on a fresh checkout. Development scripts never replace the packaged entry point.
  if (!existsSync('dist/session-worker.mjs') || !existsSync('dist/pty') || !existsSync('dist/resources-remote.vsix'))
    await import('../build.mjs')
  await mkdir(host, { recursive: true })
  await cp('dist', host + '/dist', {
    recursive: true,
    filter: (source) =>
      !/^((git-editor|view|explorer)\.(js|css)|extension\.js|resources-monitor-source\.tar\.gz)$/.test(
        basename(source),
      ),
  })
}

async function run() {
  if (!ui) {
    console.log('Starting Resources Development Host')
    await stageExtension()
  }
  const assets = new Map()
  await watch({ ...(await editorOptions('git-editor.js')), write: false }, ({ outputFiles }) => {
    for (const file of outputFiles) assets.set('/' + basename(file.path), file.contents)
    server?.ws.send({ type: 'full-reload' })
  })

  const page = '/scripts/dev/index.html'
  server = await createServer({
    configFile: false,
    publicDir: false,
    envFile: false,
    cacheDir: 'node_modules/.vite-resources-' + (ui ? 'ui' : 'host'),
    optimizeDeps: {
      include: ui ? [] : ['monaco-editor/base/browser/ui/tree/objectTree.js'],
      entries: ui ? ['scripts/dev/surface.html'] : ['scripts/dev/host.mjs', 'webviews/explorer.ts'],
    },
    plugins: [
      react(),
      {
        name: 'resources-preview',
        configureServer(vite) {
          vite.middlewares.use((req, res, next) => {
            const url = req.url.split('?')[0]
            if (ui && url === '/') {
              res.writeHead(302, { Location: page })
              return res.end()
            }
            if (!assets.has(url)) return next()
            res.setHeader('Content-Type', url.endsWith('.css') ? 'text/css' : 'text/javascript')
            res.end(assets.get(url))
          })
        },
      },
    ],
    server: {
      host: '127.0.0.1',
      port: ui ? 5173 : 5174,
      cors: ui ? false : { origin: /^vscode-webview:\/\/[a-z0-9-]+$/i },
      open: ui && launch ? page : false,
      fs: {
        allow: [
          'node_modules',
          'src',
          'webviews',
          'resources',
          'scripts/dev',
          'tests/fixtures',
          ...(process.env.RESOURCES_PREVIEW_TEST ? [process.env.RESOURCES_PREVIEW_TEST] : []),
        ],
      },
      watch: { ignored: ['**/.test-output/**', '**/dist/**', '**/native/**', '**/artifacts/**'] },
    },
  })
  await server.listen()
  const origin = new URL(server.resolvedUrls.local[0]).origin
  // Absolute asset URLs keep CSS font requests on loopback in vscode-webview:// documents.
  server.config.server.origin = origin
  if (ui) {
    console.log('Resources UI Preview  ' + origin + page)
    return
  }

  stopWatching = watchAssets(server.watcher, reloadNeeded)
  syncAssets()
  let compiled = false
  await watch(
    {
      ...extensionOptions(host + '/dist/extension.js'),
      entryPoints: ['scripts/dev/extension.ts'],
      sourcemap: 'linked',
      define: { DEV_ORIGIN: JSON.stringify(origin) },
      plugins: [
        {
          name: 'development-webview',
          setup(build) {
            // Both top-level and nested providers must use the development renderer.
            build.onResolve({ filter: /\/webview$/ }, ({ resolveDir, path }) => {
              if (resolve(resolveDir, path) === resolve('src/webview'))
                return { path: resolve('scripts/dev/render.ts') }
            })
          },
        },
      ],
    },
    () => {
      if (compiled) reloadNeeded()
      compiled = true
    },
  )
  const developmentPath = resolve(host)
  const workspacePath = resolve('.vscode/Resources.code-workspace')
  console.log('Resources Development Host  ' + origin + '  ' + developmentPath)
  if (!launch) return
  // The running VS Code process cannot resolve this path against our shell's cwd.
  const args = ['--new-window', '--extensionDevelopmentPath=' + developmentPath, workspacePath]
  const cli =
    process.platform === 'win32'
      ? spawn(
          'cmd.exe',
          [
            '/d',
            '/v:off',
            '/c',
            'code.cmd --new-window "--extensionDevelopmentPath=%RESOURCES_DEV_PATH%" "%RESOURCES_DEV_WORKSPACE%"',
          ],
          {
            stdio: 'inherit',
            windowsVerbatimArguments: true,
            env: { ...process.env, RESOURCES_DEV_PATH: developmentPath, RESOURCES_DEV_WORKSPACE: workspacePath },
          },
        )
      : spawn('code', args, { stdio: 'inherit' })
  cli.on('error', (error) => {
    console.error(error)
    process.exitCode = 1
    void stop()
  })
  cli.on('exit', (code) => {
    // VS Code may exit its CLI after handing the launch to a running window.
    // Keep the dev server tied to this terminal so the webviews stay available.
    if (code === 0 || stopping) return
    process.exitCode = code ?? 1
    void stop()
  })
}
run().catch(async (error) => {
  console.error(error)
  process.exitCode = 1
  await stop()
})
