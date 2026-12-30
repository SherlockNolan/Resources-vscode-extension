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
  entryPoints: ['src/files/folderPicker.ts'],
  platform: 'node',
  bundle: true,
  external: ['vscode'],
  define: { __dirname: JSON.stringify(fixtures) },
  write: false,
}).outputFiles[0].text

async function setup({ system = false, initial, onRead, extraFolders = [] } = {}) {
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
      ['gpu', 'lab', 'instance'].map((host) => ({ host, status: all.has(host) ? 'Connected' : 'Not Connected' })),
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
  const result = mod.exports.pickWorkspaceFolders(sessions, storage, 'Add Folder', shortcuts, system, initial)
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
  const key = (id) => commands.get('personalResources.' + id)()
  const check = (predicate) => {
    const item = picker.items.find(predicate)
    assert.ok(item)
    picker.selectedItems = [...picker.selectedItems, item]
  }
  const finish = () => events.emit('accept')
  const button = (tooltip) => events.emit('button', picker.buttons.find((item) => item.tooltip === tooltip))
  const listed = (folder) => waitFor(() => picker.items.some((item) => item.folder?.path === folder))
  const clearActive = () => {
    picker.activeItems = []
    events.emit('active', [])
  }
  return {
    picker, result, waitFor, listed, type, select, finish, key, check, button,
    connections, contexts, dialogs, reads, renders, clearActive,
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
  assert.deepEqual(ui.contexts.at(-1), ['personalResources.addFolderCandidateFocused', false])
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
    ui.contexts.filter(([key]) => key === 'personalResources.addFolderPicker').map(([, value]) => value),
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
  assert.deepEqual(ui.contexts.at(-1), ['personalResources.addFolderCandidateFocused', true])
  ui.key('toggleFolderSelection')
  assert.equal(ui.picker.selectedItems.length, 0)
  assert.equal(ui.picker.value, folder + path.sep)

  ui.picker.selectedItems = ui.picker.items
  assert.equal(ui.picker.value, folder + path.sep)
  assert.deepEqual(ui.picker.selectedItems.map((item) => item.action), ['folder', 'folder'])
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
  await ui.waitFor(() => ui.picker.value === '/home/user/')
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
