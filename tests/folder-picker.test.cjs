const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { homedir } = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { buildSync } = require('esbuild')
const fs = require('node:fs')

const local = (path) => ({ host: '', path })
const drives = process.platform === 'win32' ? ['C:\\', 'D:\\'] : ['/', '/mnt/second']
const fixtures = path.resolve('.test-output')
fs.mkdirSync(fixtures, { recursive: true })
for (const name of ['ssh/dispatcher.sh', 'collectors/process-snapshot.sh'])
  fs.copyFileSync(path.join('src/monitor', name), path.join(fixtures, path.basename(name)))
const bundle = buildSync({
  stdin: {
    contents:
      "export * from './src/files/folderPicker'; export * from './src/files/directories'; export * from './src/i18n'",
    resolveDir: process.cwd(),
  },
  platform: 'node',
  bundle: true,
  external: ['vscode'],
  define: { __dirname: JSON.stringify(fixtures) },
  write: false,
}).outputFiles[0].text

async function setup({
  system = false,
  initial,
  onRead,
  extraFolders = [],
  environments = [],
  pageSize,
  language = 'en',
} = {}) {
  const events = new EventEmitter()
  const connections = []
  const reads = []
  const all = new Map()
  const commands = new Map()
  const contexts = []
  const dialogs = []
  const subscribe = (name) => (listener) => {
    events.on(name, listener)
    return { dispose: () => events.removeListener(name, listener) }
  }
  let selectedItems = []
  let items = []
  const renders = []
  const picker = {
    busy: false,
    value: '',
    activeItems: [],
    get selectedItems() {
      return selectedItems
    },
    set selectedItems(items) {
      selectedItems = items
      if (this.canSelectMany) events.emit('selection', items)
    },
    get items() {
      return items
    },
    set items(value) {
      renders.push(value)
      items = value
      if (this.canSelectMany && selectedItems.length) {
        selectedItems = []
        events.emit('selection', selectedItems)
      }
    },
    onDidTriggerButton: subscribe('button'),
    onDidTriggerItemButton: subscribe('itemButton'),
    onDidAccept: subscribe('accept'),
    onDidChangeValue: subscribe('value'),
    onDidChangeActive: subscribe('active'),
    onDidChangeSelection: subscribe('selection'),
    onDidHide: subscribe('hide'),
    show() {
      events.emit('show')
    },
    hide() {
      events.emit('hide')
    },
    dispose() {},
  }
  if (initial?.host) all.set(initial.host, { online: true, home: '/home/user' })
  const sessions = {
    all,
    list: () =>
      ['gpu', 'lab', 'instance'].map((host) => ({
        host,
        status: all.has(host) ? 'Connected' : 'Not Connected',
      })),
    get: (host) => all.get(host),
    async connect(host) {
      connections.push(host)
      const session = { online: true, home: '/home/user' }
      all.set(host, session)
      return session
    },
  }
  const storage = {
    get: sessions.get,
    roots: async () => [homedir(), ...drives].map(local),
    async *directory(folder) {
      reads.push(folder)
      await onRead?.(folder)
      const system = folder.host ? path.posix : path
      yield [
        ...extraFolders.map((name) => ({
          ...folder,
          path: system.join(folder.path, name),
          name,
          directory: true,
        })),
        { ...folder, path: system.join(folder.path, '.hidden'), name: '.hidden', directory: true },
        { ...folder, path: system.join(folder.path, 'project'), name: 'project', directory: true },
        { ...folder, path: system.join(folder.path, 'project.txt'), name: 'project.txt', directory: false },
        { ...folder, path: system.join(folder.path, 'data'), name: 'data', directory: true },
      ]
    },
    async stat() {
      return { directory: true }
    },
  }
  const vscode = {
    window: {
      createQuickPick: () => picker,
      showWarningMessage: assert.fail,
      async showOpenDialog(options) {
        dialogs.push(options)
        return [{ scheme: 'file', fsPath: homedir() }]
      },
    },
    commands: {
      async executeCommand(_id, name, value) {
        contexts.push([name, value])
      },
      registerCommand(name, callback) {
        commands.set(name, callback)
        return { dispose: () => commands.delete(name) }
      },
    },
    QuickPickItemKind: { Separator: -1 },
    ThemeIcon: class {},
    Uri: { file: (fsPath) => ({ scheme: 'file', fsPath }) },
  }
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', bundle)(
    (id) => (id === 'vscode' ? vscode : require(id)),
    mod,
    mod.exports,
  )
  const shown = new Promise((resolve) => events.once('show', resolve))
  const shortcuts = [local(path.join(drives[0], 'Inkfront'))]
  mod.exports.setDisplayLanguage(language)
  const tree = {
    directories: new mod.exports.DirectoryListings(storage, () => pageSize),
    resources: {
      inventory: () => [
        ...sessions.list().map((h) => ({ ...h, kind: 'ssh' })),
        ...environments.map((h) => ({ status: 'Not Connected', ...h })),
      ],
      subscribe: subscribe('inventory'),
      discover() {},
    },
  }
  const result = mod.exports.pickWorkspaceFolders(
    sessions,
    storage,
    'Add Folder',
    shortcuts,
    system,
    initial,
    tree,
  )
  await shown
  const waitFor = async (predicate) => {
    for (let i = 0; i < 150; i++) {
      if (predicate()) return
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    assert.fail('Picker state did not update: ' + picker.items.map((item) => item.label).join(', '))
  }
  const type = (value) => {
    picker.value = value
    events.emit('value', value)
  }
  const select = async (predicate) => {
    await waitFor(() => picker.items.some(predicate))
    picker.selectedItems = [picker.items.find(predicate)]
    events.emit('accept')
    picker.selectedItems = []
  }
  const key = (id) => commands.get('resources.' + id)()
  const check = (predicate) => {
    const item = picker.items.find(predicate)
    assert.ok(item)
    picker.selectedItems = [...picker.selectedItems, item]
  }
  const finish = () => events.emit('accept')
  const button = (tooltip) =>
    events.emit(
      'button',
      picker.buttons.find((item) => item.tooltip === tooltip),
    )
  const listed = (folder) => waitFor(() => picker.items.some((item) => item.folder?.path === folder))
  const clearActive = () => {
    picker.activeItems = []
    events.emit('active', [])
  }
  return {
    picker,
    result,
    waitFor,
    listed,
    type,
    select,
    finish,
    key,
    check,
    button,
    connections,
    contexts,
    dialogs,
    reads,
    renders,
    clearActive,
    updateInventory: () => events.emit('inventory', 'files'),
  }
}

test('location filters stay on the available drives, shortcuts and servers until explicitly opened', async () => {
  const ui = await setup()
  if (process.platform === 'win32') {
    ui.type('c')
    assert.equal(ui.picker.activeItems[0].folder.path, drives[0])
  }
  ui.type('in')
  assert.equal(ui.picker.canSelectMany, false)
  assert.equal(ui.picker.activeItems[0].host, 'instance')
  assert.ok(ui.picker.items.every((item) => item.label.toLowerCase().includes('in')))
  assert.deepEqual(ui.reads, [])
  ui.key('enterFolderCandidate')
  assert.ok(ui.picker.items.some((item) => item.action === 'connect'))
  assert.deepEqual(ui.connections, [])
  ui.picker.hide()
  assert.deepEqual(await ui.result, [])
})

test('cached typing keeps identical rows, checks and toolbar without flashing the progress bar', async () => {
  const ui = await setup()
  const project = path.join(drives[0], 'project')
  ui.type(path.join(drives[0], 'p'))
  await ui.listed(project)
  ui.check((item) => item.folder?.path === project)
  const { items, selectedItems, buttons } = ui.picker
  for (const prefix of ['pr', 'pro', 'proj']) {
    ui.type(path.join(drives[0], prefix))
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(ui.picker.items, items)
    assert.equal(ui.picker.selectedItems, selectedItems)
    assert.equal(ui.picker.buttons, buttons)
    assert.equal(ui.picker.busy, false)
  }
  assert.equal(ui.reads.length, 1)
  ui.finish()
  assert.deepEqual(await ui.result, [local(project)])
})

test('full paths retain the first matching folder through native multi-select refiltering', async () => {
  const ui = await setup({ extraFolders: ['Design Patterns', 'Desktop'] })
  const base = path.join(drives[1], 'Code')
  const folder = path.join(base, 'Design Patterns')
  ui.type(path.join(base, 'desi'))
  await ui.listed(folder)
  const rows = ui.picker.items
  assert.equal(rows.length, 1)
  ui.clearActive()
  assert.deepEqual(ui.picker.activeItems, [])
  ui.type(path.join(base, 'desig'))
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(ui.picker.activeItems[0], rows[0])
  ui.type(path.join(base, 'Design '))
  await new Promise((resolve) => setImmediate(resolve))
  ui.clearActive()
  await ui.waitFor(() => ui.picker.activeItems[0] === rows[0])
  assert.equal(ui.picker.items, rows)
  assert.equal(ui.reads.length, 1)
  ui.key('toggleFolderSelection')
  assert.equal(ui.picker.selectedItems.length, 0)
  ui.key('nextFolderCandidate')
  ui.key('toggleFolderSelection')
  ui.finish()
  assert.deepEqual(await ui.result, [local(folder)])
})

test('opening a path does not render an empty list before the first result', async () => {
  const ui = await setup()
  await ui.listed(drives[0])
  ui.renders.length = 0
  ui.type(path.join(drives[0], 'pro'))
  await ui.listed(path.join(drives[0], 'project'))
  assert.deepEqual(
    ui.renders.map((rows) => rows.length),
    [1],
  )
  ui.type(path.join(drives[0], 'missing'))
  await ui.waitFor(() => !ui.picker.items.length)
  assert.deepEqual(ui.picker.activeItems, [])
  ui.picker.hide()
  await ui.result
})

test('a slow listing keeps previous rows, delays progress and applies Tab to the new matches', async () => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const ui = await setup({
    initial: { host: 'gpu', path: '/home/user' },
    onRead: (folder) => (folder.path === '/slow' ? gate : undefined),
  })
  ui.type('/fast/')
  await ui.listed('/fast/data')
  const rows = ui.picker.items
  ui.key('nextFolderCandidate')
  ui.type('/slow/pr')
  assert.deepEqual(ui.contexts.at(-1), ['resources.addFolderCandidateFocused', false])
  ui.key('completeFolderPath')
  assert.equal(ui.picker.items, rows)
  assert.equal(ui.picker.busy, false)
  await ui.waitFor(() => ui.picker.busy)
  assert.equal(ui.picker.items, rows)
  release()
  await ui.listed('/slow/project/data')
  assert.equal(ui.picker.value, '/slow/project/')
  assert.equal(ui.picker.busy, false)
  ui.picker.hide()
  await ui.result
})

test('a superseded read cannot replace the latest results or restart progress', async () => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const ui = await setup({
    initial: { host: 'gpu', path: '/home/user' },
    onRead: (folder) => (folder.path === '/old' ? gate : undefined),
  })
  ui.type('/old/')
  await ui.waitFor(() => ui.reads.some((folder) => folder.path === '/old'))
  ui.type('/latest/')
  await ui.listed('/latest/project')
  const rows = ui.picker.items
  release()
  await new Promise((resolve) => setTimeout(resolve, 350))
  assert.equal(ui.picker.items, rows)
  assert.equal(ui.picker.busy, false)
  ui.picker.hide()
  await ui.result
})

test('Tab and Enter browse, and Space only toggles a folder explicitly focused by arrow keys', async () => {
  const ui = await setup()
  await ui.waitFor(() => drives.every((drive) => ui.picker.items.some((item) => item.folder?.path === drive)))
  assert.deepEqual(ui.reads, [])
  const prefix = path.join(drives[0], 'pro')
  ui.type(prefix)
  await ui.listed(path.join(drives[0], 'project'))
  assert.equal(ui.picker.activeItems[0].folder.path, path.join(drives[0], 'project'))
  ui.key('toggleFolderSelection')
  assert.equal(ui.picker.selectedItems.length, 0)
  ui.key('nextFolderCandidate')
  ui.key('toggleFolderSelection')
  assert.equal(ui.picker.selectedItems.length, 1)
  ui.key('completeFolderPath')
  await ui.waitFor(() => ui.picker.value === path.join(drives[0], 'project') + path.sep)
  await ui.listed(path.join(drives[0], 'project', 'data'))
  assert.equal(ui.picker.canSelectMany, true)
  assert.equal(ui.picker.items[0].label, '..')
  assert.equal(ui.picker.activeItems[0].folder.path, path.join(drives[0], 'project', 'data'))
  ui.key('toggleFolderSelection')
  assert.equal(ui.picker.selectedItems.length, 1)
  assert.ok(!ui.picker.items.some((item) => item.label.includes('project.txt')))
  ui.key('nextFolderCandidate')
  ui.key('enterFolderCandidate')
  await ui.waitFor(() => ui.picker.value === path.join(drives[0], 'project', 'data') + path.sep)
  await ui.listed(path.join(drives[0], 'project', 'data', 'data'))
  assert.equal(ui.picker.selectedItems.length, 1)
  ui.type('')
  assert.ok(ui.picker.items.some((item) => item.folder?.path === drives[1]))
  assert.ok(ui.picker.items.some((item) => item.label === 'Selected Folders'))
  ui.type(drives[1] + (drives[1].endsWith(path.sep) ? '' : path.sep))
  await ui.listed(path.join(drives[1], 'data'))
  const second = path.join(drives[1], 'data')
  ui.check((item) => item.action === 'folder' && item.folder.path === second)
  assert.equal(ui.picker.selectedItems.length, 2)
  ui.finish()
  assert.deepEqual(await ui.result, [local(path.join(drives[0], 'project')), local(second)])
  assert.deepEqual(ui.connections, [])
  assert.deepEqual(
    ui.contexts.filter(([key]) => key === 'resources.addFolderPicker').map(([, value]) => value),
    [true, false],
  )
})

test('the eye toggles dot folders and .. navigates up without adding a directory', async () => {
  const ui = await setup()
  const folder = path.join(drives[0], 'project')
  ui.type(folder + path.sep)
  await ui.listed(path.join(folder, 'data'))
  const dot = () => ui.picker.items.some((item) => item.label.includes('.hidden'))
  assert.equal(dot(), false)
  ui.button('Show Hidden Files')
  await ui.waitFor(dot)
  ui.button('Hide Hidden Files')
  await ui.waitFor(() => !dot())
  assert.equal(dot(), false)
  ui.key('previousFolderCandidate')
  assert.equal(ui.picker.activeItems[0].label, '..')
  ui.key('enterFolderCandidate')
  await ui.listed(path.join(drives[0], 'data'))
  assert.equal(ui.picker.value, drives[0])
  ui.check((item) => item.action === 'parent')
  assert.equal(ui.picker.value, '')
  assert.equal(ui.picker.selectedItems.length, 0)
  ui.picker.hide()
  assert.deepEqual(await ui.result, [])
})

test('select all and parent navigation only add actual folders to the workspace', async () => {
  const ui = await setup()
  const folder = path.join(drives[0], 'project')
  ui.type(folder + path.sep)
  await ui.listed(path.join(folder, 'data'))
  ui.key('previousFolderCandidate')
  assert.equal(ui.picker.activeItems[0].action, 'parent')
  assert.deepEqual(ui.contexts.at(-1), ['resources.addFolderCandidateFocused', true])
  ui.key('toggleFolderSelection')
  assert.equal(ui.picker.selectedItems.length, 0)
  assert.equal(ui.picker.value, folder + path.sep)

  ui.picker.selectedItems = ui.picker.items
  assert.equal(ui.picker.value, folder + path.sep)
  assert.deepEqual(
    ui.picker.selectedItems.map((item) => item.action),
    ['folder', 'folder'],
  )
  ui.check((item) => item.action === 'parent')
  await ui.listed(path.join(drives[0], 'data'))
  assert.equal(ui.picker.value, drives[0])
  ui.finish()
  assert.deepEqual(await ui.result, [local(path.join(folder, 'data')), local(path.join(folder, 'project'))])
})

test('remote paths use the chosen host and only explicit connection confirmation runs SSH', async () => {
  const ui = await setup()
  await ui.select((item) => item.action === 'host' && item.host === 'gpu')
  assert.deepEqual(ui.connections, [])
  await ui.select((item) => item.action === 'locations')
  await ui.select((item) => item.action === 'host' && item.host === 'gpu')
  await ui.select((item) => item.action === 'connect' && item.host === 'gpu')
  await ui.waitFor(() => ui.picker.value === 'resources://ssh/gpu/home/user/')
  ui.type('/data/')
  await ui.listed('/data/data')
  ui.key('nextFolderCandidate')
  ui.key('toggleFolderSelection')
  const expected = [{ host: 'gpu', path: '/data/data' }]
  if (process.platform === 'win32') {
    ui.type(drives[1])
    await ui.listed(path.join(drives[1], 'data'))
    ui.key('nextFolderCandidate')
    ui.key('toggleFolderSelection')
    expected.push(local(path.join(drives[1], 'data')))
  }
  ui.key('finishFolderSelection')
  assert.deepEqual(await ui.result, expected)
  assert.deepEqual(ui.connections, ['gpu'])
})

test('the optional system dialog contributes to the same selection', async () => {
  const ui = await setup({ system: true })
  await ui.select((item) => item.action === 'system')
  await ui.select((item) => item.action === 'finish' && item.label.endsWith('(1)'))
  assert.deepEqual(await ui.result, [local(homedir())])
  assert.equal(ui.dialogs[0].canSelectFolders, true)
  assert.equal(ui.dialogs[0].canSelectMany, true)
})

test('resources:// completes environment names and paths, with an explicit connect step', async () => {
  const ui = await setup()
  ui.type('resources://')
  assert.ok(ui.picker.items.some((item) => item.address === 'resources://local/'))
  ui.type('resources://s')
  ui.key('completeFolderPath')
  assert.equal(ui.picker.value, 'resources://ssh/')
  ui.type('resources://ssh/g')
  ui.key('completeFolderPath')
  assert.equal(ui.picker.value, 'resources://ssh/gpu/')
  ui.type('resources://ssh/gpu/srv/pr')
  ui.key('completeFolderPath')
  assert.equal(ui.picker.activeItems[0].action, 'connect')
  assert.deepEqual(ui.connections, [])
  assert.deepEqual(ui.reads, [])
  ui.key('enterFolderCandidate')
  await ui.listed('/srv/project')
  ui.key('completeFolderPath')
  await ui.listed('/srv/project/data')
  assert.equal(ui.picker.value, 'resources://ssh/gpu/srv/project/')
  ui.finish()
  assert.deepEqual(await ui.result, [{ host: 'gpu', path: '/srv/project' }])
  assert.deepEqual(ui.connections, ['gpu'])
})

test('one confirmation returns like-named folders on two servers and a local folder in selection order', async () => {
  const ui = await setup()
  for (const host of ['gpu', 'lab']) {
    ui.type('resources://ssh/' + host + '/data/')
    await ui.select((item) => item.action === 'connect' && item.host === host)
    const match = (item) => item.folder?.host === host && item.folder.path === '/data/project'
    await ui.waitFor(() => ui.picker.items.some(match))
    ui.check(match)
    ui.button('Folder Locations')
    assert.equal(ui.picker.value, '')
  }
  assert.match(ui.picker.title, /2 selected/)
  ui.type('resources://ssh/gpu/data/')
  await ui.listed('/data/data')
  assert.equal(ui.picker.selectedItems.length, 2)
  ui.picker.selectedItems = ui.picker.selectedItems.filter((item) => item.folder.host === 'lab')
  assert.equal(ui.picker.selectedItems.length, 1)
  ui.check((item) => item.folder?.host === 'gpu' && item.folder.path === '/data/project')
  const folder = process.platform === 'win32' ? 'D:\\Workspace' : '/Workspace'
  ui.type('resources://local/' + (process.platform === 'win32' ? 'D:/' : '') + 'Workspace/')
  await ui.listed(path.join(folder, 'data'))
  ui.button('Select Current Folder')
  assert.match(ui.picker.title, /3 selected/)
  assert.equal(ui.picker.selectedItems.length, 3)
  ui.key('finishFolderSelection')
  assert.deepEqual(await ui.result, [
    { host: 'lab', path: '/data/project' },
    { host: 'gpu', path: '/data/project' },
    local(folder),
  ])
  assert.deepEqual(ui.connections, ['gpu', 'lab'])
})

test('WSL and container discovery skips stopped targets, preserves aliases and escapes path components', async () => {
  const environments = [{ kind: 'wsl', name: 'My Ubuntu', host: 'WSL:My%20Ubuntu' }]
  const ui = await setup({ environments, extraFolders: ['模型 #1%?'] })
  ui.type('resources://docker/')
  environments.push(
    { kind: 'docker', name: 'Dev', host: 'Docker:local:dev:abcdef123456' },
    { kind: 'docker', name: 'Stopped', host: 'Docker:local:stopped:abc', stopped: true },
  )
  ui.updateInventory()
  assert.deepEqual(
    ui.picker.items.filter((i) => i.host).map((i) => i.host),
    ['Docker:local:dev:abcdef123456'],
  )
  assert.deepEqual(ui.connections, [])
  ui.type('resources://wsl/My%20Ubuntu/home/模')
  await ui.select((item) => item.action === 'connect')
  await ui.listed('/home/模型 #1%?')
  ui.key('completeFolderPath')
  await ui.listed('/home/模型 #1%?/data')
  assert.equal(ui.picker.value, 'resources://wsl/My Ubuntu/home/模型 %231%25%3F/')
  ui.button('Select Current Folder')
  ui.type('resources://docker/local:dev:abcdef123456/workspace/')
  await ui.select((item) => item.action === 'connect')
  await ui.listed('/workspace/data')
  ui.button('Select Current Folder')
  ui.finish()
  assert.deepEqual(await ui.result, [
    { host: 'WSL:My%20Ubuntu', path: '/home/模型 #1%?' },
    { host: 'Docker:local:dev:abcdef123456', path: '/workspace' },
  ])
})

test('virtual parent rows return to the host list and root without selecting either', async () => {
  const ui = await setup({ initial: { host: 'gpu', path: '/' } })
  ui.type('resources://ssh/gpu/')
  await ui.listed('/project')
  ui.check((item) => item.action === 'parent')
  assert.equal(ui.picker.value, 'resources://ssh/')
  ui.key('previousFolderCandidate')
  ui.key('enterFolderCandidate')
  assert.equal(ui.picker.value, 'resources://')
  assert.deepEqual(ui.picker.selectedItems, [])
  ui.picker.hide()
  assert.deepEqual(await ui.result, [])
})

test('invalid virtual paths and unknown hosts cannot fall back to a local path or connect', async () => {
  const ui = await setup()
  for (const value of [
    'resources://other/',
    'resources://ssh/not-saved/root/',
    'resources://ssh/gpu/a%2Fb/',
    'resources://ssh/gpu/%00/',
    'ftp://bad/',
  ]) {
    ui.type(value)
    assert.ok(ui.picker.items.some((item) => item.label.includes('Invalid path')))
  }
  assert.deepEqual(ui.reads, [])
  assert.deepEqual(ui.connections, [])
  ui.picker.hide()
  assert.deepEqual(await ui.result, [])
})

test('a picker can continue a paged directory without rescanning or dropping previous checks', async () => {
  const ui = await setup({ pageSize: 2, extraFolders: ['first', 'second'] })
  ui.type(drives[0])
  const first = path.join(drives[0], 'first')
  await ui.listed(first)
  ui.check((item) => item.folder?.path === first)
  ui.button('Load More')
  await ui.listed(path.join(drives[0], 'project'))
  ui.button('Load More')
  await ui.listed(path.join(drives[0], 'data'))
  assert.equal(
    ui.picker.buttons.some((b) => b.tooltip === 'Load More'),
    false,
  )
  assert.equal(ui.reads.length, 1)
  ui.finish()
  assert.deepEqual(await ui.result, [local(first)])
})

test('Chinese labels follow VS Code and cancelling discards the whole selection', async () => {
  const ui = await setup({ language: 'zh-cn' })
  ui.type(drives[0])
  await ui.listed(path.join(drives[0], 'project'))
  ui.button('勾选当前文件夹')
  assert.match(ui.picker.title, /已选 1 个/)
  ui.picker.hide()
  assert.deepEqual(await ui.result, [])
})
