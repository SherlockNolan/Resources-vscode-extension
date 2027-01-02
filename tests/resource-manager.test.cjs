const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const Module = require('node:module')
const { buildSync } = require('esbuild')
const file = path.resolve('.test-output/resource-manager.cjs')
fs.mkdirSync(path.dirname(file), { recursive: true })
for (const fixture of ['ssh/dispatcher.sh', 'collectors/process-snapshot.sh'])
  fs.copyFileSync('src/monitor/' + fixture, path.join(path.dirname(file), path.basename(fixture)))
buildSync({
  stdin: {
    resolveDir: process.cwd(),
    contents: [
      'src/files/profiles',
      'src/files/profileManager',
      'src/files/sshConfiguration',
      'src/core/environments',
      'src/core/resources',
      'src/core/settings',
      'src/core/profileRuntime',
      'src/core/ssh',
      'src/core/connections',
    ]
      .map((p) => "export * from './" + p + "'")
      .join('\n'),
  },
  bundle: true,
  platform: 'node',
  external: ['vscode', './pty/lib/index.js'],
  outfile: file,
})
let config
const vscode = {
  ProgressLocation: { Notification: 1 },
  ConfigurationTarget: { Global: 1, Workspace: 2 },
  commands: {},
  workspace: {
    isTrusted: true,
    onDidSaveTextDocument: () => ({ dispose() {} }),
    getConfiguration: () => ({ get: (k, d) => config[k] ?? d }),
  },
  window: {
    showWarningMessage: (...args) => config.confirm(...args),
    showErrorMessage: (err) => config.errors.push(err),
  },
  CancellationError: class extends Error {},
}
const original = Module._load
Module._load = function (id, ...args) {
  return id === 'vscode' ? vscode : original.call(this, id, ...args)
}
const {
  ProfileRuntime,
  ResourceCatalog,
  migrateSettings,
  Profiles,
  Session,
  Connections,
  registerProfileManager,
  EnvironmentDiscovery,
  sshConfiguration,
} = require(file)
Module._load = original
test('Resources settings and commands use the product name and migrate only explicit values by scope', async (t) => {
  const packageJSON = require('../package.json')
  const { configuration, commands } = packageJSON.contributes
  assert.equal(configuration.title, 'Resources')
  assert.ok(Object.keys(configuration.properties).every((name) => name.startsWith('resources.')))
  assert.ok(commands.every((entry) => entry.command.startsWith('resources.')))
  const old = 'personal' + configuration.title
  const user = { [old + '.git.autoOpenPreview']: false, [old + '.interval']: 9, 'resources.interval': 4 }
  const workspace = { [old + '.interval']: 2, [old + '.sshConfig']: 'ignored' }
  const values = {
    has: (key) => key === old,
    inspect: (key) => ({ globalValue: user[key], workspaceValue: workspace[key] }),
    update: async (key, value, target) => {
      const scope = target === 1 ? user : workspace
      if (value === undefined) delete scope[key]
      else scope[key] = value
    },
  }
  t.mock.method(vscode.workspace, 'getConfiguration', () => values)
  await migrateSettings({ extension: { packageJSON } })
  assert.equal(user['resources.git.autoOpenPreview'], false)
  assert.equal(user[old + '.git.autoOpenPreview'], undefined)
  assert.equal(user['resources.interval'], 4)
  assert.equal(workspace['resources.interval'], 2)
  assert.equal(workspace['resources.sshConfig'], undefined)
})

class State extends Map {
  get(k, d) {
    return super.get(k) ?? d
  }
  async update(k, v) {
    this.set(k, structuredClone(v))
  }
}
const tick = () => new Promise(setImmediate)
const loc = (host, path = '/train') => ({ host, path })
function fixture(opts = {}) {
  config = { errors: [], ...opts }
  const state = new State(),
    workspace = new State(),
    p = new Profiles(state, workspace)
  const all = new Map(),
    events = [],
    listeners = new Set(),
    notify = (host) => listeners.forEach((l) => l(host))
  const sessions = {
    discovery: new EnvironmentDiscovery(),
    aliases: ['A', 'B', 'C', 'D', 'box', 'WSL', 'remote'],
    all,
    targets: new Map([
      ['box', { kind: 'docker', owner: 'A', id: 'abc123456', name: 'box' }],
      ['WSL', { kind: 'wsl', name: 'Ubuntu' }],
    ]),
    onChange(f) {
      listeners.add(f)
      return { dispose: () => listeners.delete(f) }
    },
    monitor: (h) => all.get(h),
    list() {
      return this.aliases.map((host) => ({
        host,
        status: all.get(host)?.online ? 'Connected' : 'Not Connected',
      }))
    },
    monitorList() {
      return this.list()
    },
    group(h) {
      return this.targets.get(h)?.kind ?? 'ssh'
    },
    async connect(host) {
      events.push('connect ' + host)
      if (config.wait) await config.wait(host)
      if (config.fail === host) throw Error('unavailable')
      if (host === 'box') assert.ok(all.get('A')?.online)
      const s = { host, online: true, workspace: host === 'remote' }
      all.set(host, s)
      notify(host)
      return s
    },
    chooseMonitor() {
      return this.connect('')
    },
    closeMonitor(host) {
      events.push('stop ' + host)
      Object.assign(all.get(host), { monitoring: false, monitorSource: undefined })
      notify(host)
    },
    close(host) {
      events.push('close ' + host)
      all.delete(host)
      notify(host)
    },
  }
  const cat = new ResourceCatalog(p, sessions, state)
  const runtime = new ProfileRuntime(
    cat,
    (s) => {
      assert.ok(s.online)
      assert.ok(!s.monitoring)
      events.push('monitor ' + s.host)
      s.monitoring = true
      s.monitorSource = 'profile'
      notify(s.host)
    },
    (host) => config.impact?.(host) ?? ['upload ' + host],
  )
  const add = async (name, hosts) => {
    const id = await p.create(name, undefined, false)
    await p.update({ environments: hosts }, id)
    return id
  }
  const open = async (id) => {
    await p.select(id)
    await tick()
  }
  return { state, p, all, sessions, cat, events, runtime, open, add, notify }
}
test('native SSH commands take priority and the local chooser supports settings and cancellation', async (t) => {
  const calls = []
  const native = ['opensshremotes.openConfigFile', 'opensshremotes.addNewSshHost']
  let available = native,
    pick,
    choices
  vscode.commands.getCommands = async () => available
  vscode.commands.executeCommand = async (...args) => calls.push(args)
  vscode.window.showQuickPick = async (rows) => {
    choices = rows
    return rows.find((row) => row.action === pick)
  }
  t.after(() => {
    delete vscode.commands.getCommands
    delete vscode.commands.executeCommand
    delete vscode.window.showQuickPick
  })
  await sshConfiguration('', false)
  await sshConfiguration('', true)
  assert.deepEqual(
    calls,
    native.map((k) => [k]),
  )
  assert.equal(choices, undefined)
  available = []
  await sshConfiguration('', false)
  assert.deepEqual(
    choices.map((x) => x.action),
    ['file', 'file', 'settings', 'help'],
  )
  assert.equal(path.basename(choices[0].label), 'config')
  assert.equal(path.basename(choices[1].label), 'ssh_config')
  assert.equal(calls.length, 2)
  pick = 'settings'
  await sshConfiguration('my-ssh-config', false)
  assert.equal(choices[0].label, path.resolve('my-ssh-config'))
  assert.deepEqual(calls.at(-1), ['workbench.action.openSettings', 'resources.sshConfig'])
})

test('discovery is transient, independent by provider and stable across duplicate refreshes', async () => {
  const calls = [],
    saved = []
  const distro = { kind: 'wsl', name: 'Ubuntu' }
  const target = { kind: 'docker', owner: '', id: 'a'.repeat(64), name: 'dev', context: 'default' }
  const known = [{ host: 'VSCode-WSL:Ubuntu', kind: 'wsl', workspace: true, status: 'Connected' }]
  let fail = false
  const discovery = new EnvironmentDiscovery(async (kind) => {
    calls.push(kind)
    if (kind === 'wsl') return [{ target: distro }, { target: { kind: 'wsl', name: 'Debian' } }]
    await tick()
    if (fail) throw Error('unavailable')
    return [{ target, dev: true, stopped: true }]
  })
  const pending = discovery.refresh('docker')
  await discovery.refresh('docker')
  await discovery.refresh('wsl')
  assert.equal(discovery.status.docker, 'loading')
  await pending
  assert.deepEqual(calls, ['docker', 'wsl'])
  const sessions = { targets: new Map(), remember: (t) => saved.push(t) }
  const rows = discovery.merge(known, sessions.targets)
  assert.deepEqual(
    rows.map((x) => x.host),
    ['VSCode-WSL:Ubuntu', 'WSL:Debian', 'Docker:local:dev:aaaaaaaaaaaa'],
  )
  assert.ok(rows[2].stopped && rows[2].dev)
  assert.deepEqual(saved, [])
  await discovery.remember(rows[1].host, sessions)
  assert.deepEqual(saved, [{ kind: 'wsl', name: 'Debian' }])
  const old = { kind: 'docker', host: 'old-name', status: 'Connected' }
  const merged = discovery.merge([...known, old], new Map([['old-name', target]]))
  assert.equal(merged.length, 3)
  assert.equal(merged[1].status, 'Connected')
  assert.equal(merged[1].stopped, false)
  fail = true
  await discovery.refresh('docker')
  assert.equal(discovery.status.docker, 'unavailable')
  assert.deepEqual(
    discovery.merge(known, new Map()).map((x) => x.host),
    ['VSCode-WSL:Ubuntu', 'WSL:Debian'],
  )
})

test('Monitor, Files and manager share local inventory without enrolling idle targets or bypassing scopes', async (t) => {
  const { cat, sessions, p, events } = fixture()
  const target = { kind: 'docker', owner: '', id: 'f'.repeat(64), name: 'sandbox', context: 'default' }
  const alias = 'Docker:local:sandbox:ffffffffffff'
  let calls = 0
  sessions.discovery = new EnvironmentDiscovery(async (kind) => {
    if (kind !== 'docker') return []
    calls++
    return [{ target }]
  })
  t.after(() => {
    vscode.workspace.isTrusted = true
  })
  vscode.workspace.isTrusted = false
  cat.discover()
  assert.equal(calls, 0)
  vscode.workspace.isTrusted = true
  cat.discover()
  cat.discover()
  await tick()
  cat.discover()
  assert.equal(calls, 1)
  assert.equal(cat.inventory().filter((x) => x.host === alias).length, 1)
  assert.ok(cat.hosts('monitor').some((x) => x.host === alias))
  assert.ok(cat.hosts('files').some((x) => x.host === alias))
  assert.ok(!sessions.aliases.includes(alias))
  for (const scope of ['connected', 'favorites', 'workspace']) {
    cat.filter('monitor', scope)
    assert.ok(!cat.hosts('monitor').some((x) => x.host === alias))
  }
  sessions.remember = async (t) => {
    sessions.targets.set(alias, t)
    sessions.aliases.push(alias)
  }
  await cat.link(p.active.id, 'environments', alias, true)
  assert.equal(cat.hosts('monitor').filter((x) => x.host === alias).length, 1)
  assert.equal(sessions.targets.get(alias), target)
  cat.discover('docker')
  await tick()
  assert.equal(calls, 2)
  assert.deepEqual(events, [])
})

test('manager reads shell settings live and only adds catalog items to a chosen profile', async (t) => {
  const { p, cat, add, events } = fixture({
    'workbench.colorTheme': 'Light Modern',
    'window.density.layout': 'compact',
  })
  const source = await add('Training', ['A'])
  const target = await add('Review', [])
  await p.add([loc('A')], source)
  let openPanel, receive, close, change, choices, pick
  const updates = []
  const panel = {
    webview: {
      postMessage: (m) => updates.push(m),
      onDidReceiveMessage: (fn) => {
        receive = fn
      },
    },
    onDidChangeViewState() {},
    onDidDispose: (fn) => {
      close = fn
    },
  }
  vscode.commands.registerCommand = (_, fn) => {
    openPanel = fn
  }
  vscode.window.registerWebviewPanelSerializer = () => {}
  vscode.workspace.onDidChangeConfiguration = (fn) => {
    change = (key) => fn({ affectsConfiguration: (k) => k === key })
    return {
      dispose: () => {
        change = undefined
      },
    }
  }
  vscode.window.showQuickPick = async (rows) => {
    choices = rows
    return rows.find((row) => row.id === pick)
  }
  t.after(() => {
    delete vscode.commands.registerCommand
    delete vscode.window.registerWebviewPanelSerializer
    delete vscode.workspace.onDidChangeConfiguration
    delete vscode.window.showQuickPick
  })
  registerProfileManager(
    { subscriptions: [] },
    () => panel,
    () => {},
    {},
    p,
    {},
    cat,
  )
  openPanel()
  await receive({ type: 'ready' })
  assert.deepEqual(updates.at(-1).appearance, { modern: false, compact: false, uppercase: true })
  change('workbench.colorTheme')
  assert.equal(updates.length, 1)
  config['workbench.experimental.modernUI'] = true
  change('workbench.experimental.modernUI')
  assert.deepEqual(updates.at(-1).appearance, { modern: true, compact: true, uppercase: false })
  config['window.density.layout'] = 'default'
  change('window.density.layout')
  assert.equal(updates.at(-1).appearance.compact, false)
  config['workbench.experimental.modernUIUppercaseViewHeaders'] = true
  change('workbench.experimental.modernUIUppercaseViewHeaders')
  assert.equal(updates.at(-1).appearance.uppercase, true)

  const message = { type: 'addToProfile', section: 'roots', key: updates.at(-1).inventory.roots[0].key }
  await receive(message)
  assert.ok(!choices.some((row) => row.id === source))
  const profile = () => p.all.find((x) => x.id === target)
  assert.deepEqual(profile().roots, [])
  pick = target
  await receive(message)
  assert.deepEqual(profile().roots, [loc('A')])
  await receive({ type: 'addToProfile', section: 'environments', key: '' })
  assert.deepEqual(profile().environments, [''])
  assert.equal(updates.at(-1).selection, undefined)
  assert.equal(p.opened, undefined)
  assert.deepEqual(events, [])
  assert.deepEqual(config.errors, [])
  close()
  assert.equal(change, undefined)
})
test('offline inventory and legacy profile references stay deduplicated, scoped and dormant', async () => {
  const { p, state, cat, events, open, add } = fixture({ 'profiles.autoConnect': false })
  const a = await add('Train', ['A'])
  const b = await add('Deploy', [])
  await p.add([loc('A'), loc('B')], a)
  await p.saveRepositories(a, [loc('A'), loc('C')])
  await p.saveRepositories(b, [loc('A', '/deploy')])
  assert.deepEqual([...cat.members(p.all.find((x) => x.id === a))], ['A', 'B', 'C'])
  assert.equal(cat.folders.length, 2)
  assert.equal(cat.environments().filter((x) => x.host === 'A').length, 1)
  assert.match(cat.environments().find((x) => x.host === 'box').name, /box .* A /)
  await p.forget([loc('A')], a)
  await p.saveRepositories(a, [loc('C')])
  assert.deepEqual([...cat.members(p.all.find((x) => x.id === a))], ['A', 'B', 'C'])
  await state.update('resources.snippets.' + a, [{ name: 'status', cwd: '.', command: 'pwd' }])
  await cat.initialize()
  await cat.initialize()
  assert.equal(cat.library('snippets').length, 1)
  const copy = await p.create(
    'Copy',
    p.all.find((x) => x.id === a),
    false,
  )
  await p.remove(a)
  assert.deepEqual(p.all.find((x) => x.id === copy).snippets, [cat.library('snippets')[0].id])
  assert.deepEqual(events, [])
  await open(copy)
  assert.equal(cat.repositoryFilter()(loc('A', '/deploy')), false)
  assert.equal(cat.repositoryFilter()(loc('C')), true)
  await open(b)
  assert.equal(cat.repositoryFilter()(loc('A', '/deploy')), true)
  assert.equal(cat.repositoryFilter()(loc('C')), false)
  await cat.favorite('B')
  cat.filter('files', 'favorites')
  assert.deepEqual(
    cat.hosts('files').map((h) => h.host),
    ['B'],
  )
  cat.filter('monitor', 'connected')
  assert.deepEqual(
    cat.hosts('monitor').map((h) => h.host),
    [''],
  )
  const key = await cat.save('searches', b, { name: 'logs', roots: [loc('A')], query: { text: 'error' } })
  await cat.link(copy, 'searches', key, true)
  await cat.link(b, 'searches', key, false)
  assert.equal(cat.library('searches').length, 1)
  assert.deepEqual(p.all.find((x) => x.id === copy).searches, [key])
  assert.deepEqual(events, [])
})
for (const connect of [false, true])
  for (const monitor of [false, true])
    test(
      'profile open and subsequent manual connection, autoConnect=' + connect + ' autoMonitor=' + monitor,
      async () => {
        const { p, sessions, events, open, add, notify, all } = fixture({
          'profiles.autoConnect': connect,
          'profiles.autoMonitor': monitor,
        })
        const a = await add('Train', ['A', 'B'])
        await p.add([loc('B')], a)
        await sessions.connect('A')
        await open(a)
        assert.equal(all.has('B'), connect)
        assert.equal(!!all.get('A').monitoring, monitor)
        if (!connect) await sessions.connect('B')
        assert.equal(!!all.get('B').monitoring, monitor)
        for (const h of ['A', 'B']) {
          assert.equal(events.filter((e) => e === 'connect ' + h).length, 1)
          if (monitor) {
            assert.ok(events.indexOf('monitor ' + h) > events.indexOf('connect ' + h))
            sessions.closeMonitor(h)
            notify(h)
            assert.ok(!all.get(h).monitoring)
          }
        }
        await p.update({ environments: ['A', 'B', 'C'] })
        assert.ok(!all.has('C'))
      },
    )
test('only old auto-started collectors stop and keep policy preserves history', async () => {
  const { all, open, add, events } = fixture()
  const a = await add('Train', ['A', 'B', 'C']),
    b = await add('Other', ['C', 'WSL'])
  await open(a)
  all.get('B').monitorSource = 'manual'
  const shared = all.get('C')
  await open(b)
  assert.deepEqual(
    events.filter((x) => x.startsWith('stop')),
    ['stop A'],
  )
  assert.ok(all.get('A').online && all.get('B').monitoring)
  assert.equal(all.get('C'), shared)
  assert.equal(events.filter((x) => x === 'monitor C').length, 1)
  config['profiles.onSwitch'] = 'keep'
  await open(a)
  assert.ok(all.get('WSL').monitoring)
})
test('disconnect confirmation protects tasks, shared hosts, container owners and VS Code sessions', async () => {
  const { open, add, p, all, events } = fixture({ 'profiles.onSwitch': 'disconnect' })
  const a = await add('Train', ['A', 'B', 'C', 'remote']),
    b = await add('Dev', ['C', 'box'])
  await open(a)
  config.confirm = (_, options) => {
    assert.match(options.detail, /upload B/)
    assert.doesNotMatch(options.detail, /upload (A|C|remote)/)
  }
  await open(b)
  assert.equal(p.opened.id, a)
  assert.ok(!all.has('box'))
  config.confirm = (_, options, keep) => keep
  await open(b)
  assert.ok(all.has('B') && all.has('box'))
  config.confirm = (_, options, keep, disconnect) => disconnect
  await open(a)
  await open(b)
  assert.deepEqual(
    events.filter((e) => e.startsWith('close')),
    ['close box', 'close B'],
  )
  assert.ok(all.has('remote') && all.has('A'))
})
test('pending sessions cannot start stale collectors and a failed connection leaves peers usable', async () => {
  let release
  const delayed = new Promise((r) => (release = r))
  const { open, add, all, events } = fixture({ wait: (h) => (h === 'A' ? delayed : undefined), fail: 'B' })
  await open(await add('Train', ['A', 'B', 'C']))
  assert.ok(all.get('C').online)
  assert.equal(config.errors.length, 1)
  await open(await add('Other', ['D']))
  release()
  await tick()
  assert.ok(!events.includes('monitor A'))
  assert.ok(all.get('D').monitoring)
})
test('Auto starts an SSH monitor without a Node bootstrap and reuses existing Files sessions', async (t) => {
  config = {}
  vscode.window.withProgress = (_, run) => run({}, { onCancellationRequested() {} })
  t.after(() => {
    delete vscode.window.withProgress
  })
  t.mock.method(Session.prototype, 'connect', async function () {
    this.state = 'Connected'
  })
  const connections = Object.assign(Object.create(Connections.prototype), {
    stopped() {},
    aliases: ['monitor', 'files', 'required'],
    targets: new Map(),
    all: new Map(),
    standalone: new Map(),
    config: '',
    events: { fire() {} },
  })
  t.after(() => {
    for (const session of connections.all.values()) session.dispose()
  })
  const monitor = await connections.chooseMonitor('monitor')
  assert.equal(monitor.transport.createHelper, undefined)
  assert.equal(await connections.connect('monitor'), monitor)
  const files = await connections.connect('files')
  assert.equal(typeof files.transport.createHelper, 'function')
  assert.equal(await connections.chooseMonitor('files'), files)
  config['remote.helperMode'] = 'always'
  assert.equal(typeof (await connections.chooseMonitor('required')).transport.createHelper, 'function')
})

test('one SSH transport survives repeated collector stops and is not closed with the monitor', () => {
  const disposals = []
  const session = Object.create(Session.prototype)
  Object.assign(session, {
    host: 'A',
    monitor: { dispose: (opts) => disposals.push(opts) },
    monitorSource: 'profile',
    mode: 'ssh',
    details: { platform: 'linux' },
    paused: true,
  })
  const connections = Object.create(Connections.prototype)
  Object.assign(connections, { all: new Map([['A', session]]), standalone: new Map() })
  connections.closeMonitor('A')
  connections.closeMonitor('A')
  assert.deepEqual(disposals, [{ keepRunner: true }])
  assert.equal(connections.all.get('A'), session)
  assert.equal(session.monitoring, false)
  assert.equal(session.monitorSource, undefined)
  assert.equal(session.paused, false)
})

test('a new job or replacement session invalidates the pending disconnect decision', async () => {
  for (const reason of ['job', 'session']) {
    const { open, add, all, events, sessions } = fixture({ 'profiles.onSwitch': 'disconnect' })
    const a = await add('Train', ['A'])
    const b = await add('Dev', ['B'])
    await open(a)
    config.confirm = async (_, detail, keep, disconnect) => {
      if (reason === 'job') config.impact = () => ['new terminal']
      else await sessions.connect('A')
      return disconnect
    }
    await open(b)
    assert.ok(all.has('A') && all.has('B'))
    assert.ok(!events.includes('close A'))
  }
})
test('a separately opened container keeps its parent alive, no unrelated disconnect or prompt', async () => {
  const { open, add, all, sessions } = fixture({ 'profiles.onSwitch': 'disconnect' })
  await open(await add('Train', ['A']))
  await sessions.connect('box')
  config.confirm = () => assert.fail('no controlled sessions to disconnect')
  await open(await add('Other', ['C']))
  assert.ok(all.has('A') && all.has('box'))
})
test('concurrent profile opens reuse one pending SSH connection for the container owner', async () => {
  let release
  const pending = new Promise((r) => (release = r))
  const { open, add, all, events } = fixture({ wait: (h) => (h === 'A' ? pending : undefined) })
  const first = await add('Train', ['A', 'box']),
    second = await add('Eval', ['box'])
  await open(first)
  await open(second)
  release()
  await tick()
  assert.equal(events.filter((e) => e === 'connect A').length, 1)
  assert.equal(events.filter((e) => e === 'monitor box').length, 1)
  assert.ok(!all.get('A').monitoring)
})
test('noninteractive actions and untrusted windows do not open any remote hosts', async () => {
  const { open, add, p, cat, events } = fixture()
  const id = await add('Test', ['A', 'box'])
  await cat.link(id, 'tunnels', 'rule', true)
  cat.tunnels = () => [{ id: 'rule', host: 'B' }]
  await p.select(id, false)
  cat.filter('files', 'all')
  cat.filter('search', 'workspace')
  assert.ok(cat.members(p.active).has('B'))
  vscode.workspace.isTrusted = false
  try {
    await open(id)
  } finally {
    vscode.workspace.isTrusted = true
  }
  assert.deepEqual(events, [])
})
