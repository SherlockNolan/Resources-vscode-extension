const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { homedir } = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { buildSync } = require('esbuild')
const fs = require('node:fs')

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

function setup() {
  const machineSelections = []
  const directorySelections = []
  const confirmations = []
  const connections = []
  const reads = []
  const all = new Map()
  const sessions = {
    all,
    list: () =>
      ['gpu', 'lab'].map((host) => ({ host, status: all.has(host) ? 'Connected' : 'Not Connected' })),
    get: (host) => all.get(host),
    async connect(host) {
      connections.push(host)
      const session = { online: true, home: '/home/user' }
      all.set(host, session)
      return session
    },
  }
  const storage = {
    async *directory(folder) {
      reads.push(folder)
      const system = folder.host ? path.posix : path
      yield [
        { host: folder.host, path: system.join(folder.path, 'project'), name: 'project', directory: true },
        { host: folder.host, path: system.join(folder.path, 'README'), name: 'README', directory: false },
      ]
    },
    async stat() {
      return { directory: true }
    },
  }
  const window = {
    async showQuickPick(items, options) {
      if (typeof items[0] === 'string') {
        assert.match(options.title, /gpu/)
        assert.deepEqual(items, ['Connect', 'Cancel'])
        return confirmations.shift() ? items[0] : items[1]
      }
      const choose = machineSelections.shift()
      assert.ok(choose, 'Unexpected machine or location picker')
      return choose(items)
    },
    showInformationMessage: assert.fail,
    showWarningMessage: assert.fail,
    showOpenDialog: assert.fail,
    createQuickPick() {
      const choose = directorySelections.shift()
      assert.ok(choose, 'Unexpected folder listing')
      const events = new EventEmitter()
      const subscribe = (name) => (listener) => {
        events.on(name, listener)
        return { dispose: () => events.removeListener(name, listener) }
      }
      return {
        value: '',
        activeItems: [],
        items: [],
        onDidTriggerButton: subscribe('button'),
        onDidAccept: subscribe('accept'),
        onDidChangeValue: subscribe('filter'),
        onDidHide: subscribe('hide'),
        dispose() {},
        hide: () => events.emit('hide'),
        show() {
          setImmediate(() => {
            const item = choose(this)
            if (item === 'back') events.emit('button', this.buttons[0])
            else if (!item) this.hide()
            else {
              this.selectedItems = [item]
              events.emit('accept')
            }
          })
        },
      }
    },
  }
  const vscode = {
    window,
    QuickPickItemKind: { Separator: -1 },
    QuickInputButtons: { Back: {} },
    ThemeIcon: class {},
    Uri: { file: (fsPath) => ({ scheme: 'file', fsPath }) },
  }
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', bundle)(
    (id) => (id === 'vscode' ? vscode : require(id)),
    mod,
    mod.exports,
  )
  const pick = (system = false) =>
    mod.exports.pickWorkspaceFolders(sessions, storage, 'Add Folder', [], system)
  return { pick, window, machineSelections, directorySelections, confirmations, connections, reads }
}

const chooseHost = (host) => (items) => items.find((item) => item.host === host)
const currentFolder = (picker) => picker.items.find((item) => item.action === 'add')

test('unified picker browses local folders and can back up to the machine list', async () => {
  const ui = setup()
  ui.machineSelections.push(chooseHost(''), chooseHost(''))
  ui.directorySelections.push(
    () => 'back',
    (picker) => {
      assert.ok(!picker.items.some((item) => item.label.includes('README')))
      return picker.items.find((item) => item.label === '$(folder) project')
    },
    currentFolder,
  )
  assert.deepEqual(await ui.pick(), [{ host: '', path: path.join(homedir(), 'project') }])
  assert.deepEqual(ui.connections, [])
})

test('all aliases are shown and only the explicitly confirmed SSH server is read', async () => {
  const ui = setup()
  ui.machineSelections.push((items) => {
    assert.deepEqual(
      items.flatMap((item) => (item.host === undefined ? [] : [item.host])),
      ['', 'gpu', 'lab'],
    )
    assert.equal(chooseHost('gpu')(items).description, 'Not Connected')
    return chooseHost('gpu')(items)
  }, chooseHost('gpu'))
  ui.confirmations.push(false, true)
  ui.directorySelections.push(currentFolder)
  assert.deepEqual(await ui.pick(true), [{ host: 'gpu', path: '/home/user' }])
  assert.deepEqual(ui.connections, ['gpu'])
  assert.deepEqual(ui.reads, [{ host: 'gpu', path: '/home/user' }])
})

test('system dialog setting affects only the local computer', async () => {
  const ui = setup()
  ui.machineSelections.push(chooseHost(''))
  ui.window.showOpenDialog = async (options) => {
    assert.equal(options.canSelectFolders, true)
    assert.equal(options.canSelectFiles, false)
    return [{ scheme: 'file', fsPath: homedir() }]
  }
  assert.deepEqual(await ui.pick(true), [{ host: '', path: homedir() }])
  assert.deepEqual(ui.reads, [])
})
