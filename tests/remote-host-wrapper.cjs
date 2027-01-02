// Runs only in the test profile. Supply a synthetic remote authority to the
// packaged UI, with a local scratch Git workspace backing the other host.
const v = require('vscode')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const shadow = (api, props) => Object.create(api, Object.getOwnPropertyDescriptors(props))
const wire = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)))
function load(filename, api) {
  const mod = { exports: {} }
  const loadModule = require('node:module').createRequire(filename)
  const run = new Function(
    'exports',
    'require',
    'module',
    '__filename',
    '__dirname',
    fs.readFileSync(filename, 'utf8'),
  )
  run(
    mod.exports,
    (name) => (name === 'vscode' ? api : loadModule(name)),
    mod,
    filename,
    path.dirname(filename),
  )
  return mod.exports
}
exports.activate = async (ctx) => {
  const root = path.resolve(__dirname, '../../fixture')
  fs.mkdirSync(root, { recursive: true })
  const git = (...args) => execFileSync('git', args, { cwd: root, windowsHide: true })
  git('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(root, 'sample.txt'), 'hello\n')
  git('add', 'sample.txt')
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'initial',
  )
  const remoteName = process.env.RESOURCES_TEST_REMOTE_KIND || 'ssh-remote'
  const folder = v.Uri.file(root)
  const uri = folder.with({
    scheme: 'vscode-remote',
    authority:
      remoteName === 'wsl'
        ? 'wsl+Ubuntu-Test'
        : remoteName === 'dev-container' || remoteName === 'attached-container'
          ? remoteName + '+1234'
          : 'ssh-remote+' + Buffer.from('{"hostName":"Current-Test"}').toString('hex'),
  })
  const toFile = (u) => (u?.scheme === uri.scheme ? u.with({ scheme: 'file', authority: '' }) : u)
  const fileSystem = new Proxy(
    {},
    {
      get(_, key) {
        return (...args) => v.workspace.fs[key](...args.map(toFile))
      },
    },
  )
  const helperInstalls = []
  const install = Promise.withResolvers()
  const nativeOpens = []
  const commands = shadow(v.commands, {
    async executeCommand(id, ...args) {
      if (id === 'workbench.extensions.installExtension') {
        helperInstalls.push(args[0])
        await install.promise
        await start()
        return
      }
      if (id === 'git.openRepository') nativeOpens.push(args[0])
      if (!id.startsWith('_resources.')) return v.commands.executeCommand(id, ...args)
      return wire(await v.commands.executeCommand(id, ...wire(args)))
    },
  })
  const env = shadow(v.env, { remoteName })
  const base = shadow(v, { env, commands })
  const prompts = []
  const installed = new v.EventEmitter()
  ctx.subscriptions.push(installed)
  const ui = shadow(base, {
    extensions: shadow(v.extensions, { onDidChange: installed.event }),
    workspace: shadow(v.workspace, {
      fs: fileSystem,
      workspaceFolders: [{ uri, index: 0, name: 'fixture' }],
    }),
    window: shadow(v.window, {
      showQuickPick: async (options) => options.find((o) => o.item?.type === 'server'),
    }),
  })
  const gitAPI = (await v.extensions.getExtension('vscode.git').activate()).getAPI(1)
  const repo = await gitAPI.openRepository(folder)
  const helper = load(path.resolve(__dirname, '../helper/extension.js'), base)
  const start = async () => {
    await helper.activate(
      shadow(ctx, { extension: shadow(ctx.extension, { extensionKind: v.ExtensionKind.Workspace }) }),
    )
    installed.fire()
  }
  if (process.env.RESOURCES_TEST_HELPER_MODE)
    await v.workspace
      .getConfiguration('resources')
      .update('remote.helperMode', process.env.RESOURCES_TEST_HELPER_MODE, v.ConfigurationTarget.Global)
  const app = await load(path.join(__dirname, 'ui.cjs'), ui).activate(ctx)
  app.git.showCommandDialog = async ({ title, detail, buttons }) => {
    prompts.push({ title, detail })
    // Reviewing access yields to the host before the next Memento update.
    await new Promise((resolve) => setTimeout(resolve, 150))
    return buttons[0]
  }
  return { app, repo, uri, helperInstalls, prompts, finishInstall: install.resolve, nativeOpens }
}
