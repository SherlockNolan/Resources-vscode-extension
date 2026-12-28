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

async function setup({ system = false, initial } = {}) {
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
  const picker = {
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
      const system = folder.host ? path.posix : path
      yield [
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
  return { picker, result, waitFor, type, select, finish, key, check, button, connections, contexts, dialogs, reads }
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

test('Tab and Enter browse, and Space only toggles a folder explicitly focused by arrow keys', async () => {
  const ui = await setup()
  await ui.waitFor(() => drives.every((drive) => ui.picker.items.some((item) => item.folder?.path === drive)))
  assert.deepEqual(ui.reads, [])
  const prefix = path.join(drives[0], 'pro')
  ui.type(prefix)
  await ui.waitFor(() => !ui.picker.busy)
  assert.equal(ui.picker.activeItems[0].folder.path, path.join(drives[0], 'project'))
  ui.key('toggleFolderSelection')
  assert.equal(ui.picker.selectedItems.length, 0)
  ui.key('nextFolderCandidate')
  ui.key('toggleFolderSelection')
  assert.equal(ui.picker.selectedItems.length, 1)
  ui.key('completeFolderPath')
  await ui.waitFor(() => ui.picker.value === path.join(drives[0], 'project') + path.sep)
  await ui.waitFor(() => !ui.picker.busy)
  assert.equal(ui.picker.canSelectMany, true)
  assert.equal(ui.picker.items[0].label, '..')
  assert.equal(ui.picker.activeItems[0].folder.path, path.join(drives[0], 'project', 'data'))
  ui.key('toggleFolderSelection')
  assert.equal(ui.picker.selectedItems.length, 1)
  assert.ok(!ui.picker.items.some((item) => item.label.includes('project.txt')))
  ui.key('nextFolderCandidate')
  ui.key('enterFolderCandidate')
  await ui.waitFor(() => ui.picker.value === path.join(drives[0], 'project', 'data') + path.sep)
  await ui.waitFor(() => !ui.picker.busy)
  assert.equal(ui.picker.selectedItems.length, 1)
  ui.type('')
  assert.ok(ui.picker.items.some((item) => item.folder?.path === drives[1]))
  assert.ok(ui.picker.items.some((item) => item.label === 'Selected Folders'))
  ui.type(drives[1] + (drives[1].endsWith(path.sep) ? '' : path.sep))
  await ui.waitFor(() => !ui.picker.busy)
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
  await ui.waitFor(() => !ui.picker.busy)
  const dot = () => ui.picker.items.some((item) => item.label.includes('.hidden'))
  assert.equal(dot(), false)
  ui.button('Show Hidden Files')
  await ui.waitFor(dot)
  ui.button('Hide Hidden Files')
  await ui.waitFor(() => !ui.picker.busy)
  assert.equal(dot(), false)
  ui.key('previousFolderCandidate')
  assert.equal(ui.picker.activeItems[0].label, '..')
  ui.key('enterFolderCandidate')
  await ui.waitFor(() => !ui.picker.busy)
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
  await ui.waitFor(() => !ui.picker.busy)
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
  await ui.waitFor(() => !ui.picker.busy)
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
  await ui.waitFor(() => !ui.picker.busy)
  ui.key('nextFolderCandidate')
  ui.key('toggleFolderSelection')
  const expected = [{ host: 'gpu', path: '/data/data' }]
  if (process.platform === 'win32') {
    ui.type(drives[1])
    await ui.waitFor(() => !ui.picker.busy)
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
