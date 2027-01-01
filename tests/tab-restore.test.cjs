const test = require('node:test')
const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const source = buildSync({
  entryPoints: ['src/git/preview.ts'],
  external: ['vscode', '../core/ssh'],
  bundle: true,
  platform: 'node',
  write: false,
}).outputFiles[0].text

class TabInputCustom {
  constructor(uri) {
    this.uri = uri
    this.viewType = 'resources.gitPreview'
  }
}
class TabInputWebview {
  constructor(viewType) {
    this.viewType = viewType
  }
}
const loc = { host: 'lab', path: '/home/test/训练 project' }
const legacy = (id) => ({ scheme: 'resources-git-tab', path: '/' + id + '.resources-git-view' })
const preview = (id) => ({ input: new TabInputCustom(legacy(id)), isPreview: true })

function fixture(settings = {}, tabs = []) {
  const closed = [],
    opened = [],
    bound = []
  let saved = { [legacy('locked').path]: { ...loc, pinned: true } }
  const ctx = {
    subscriptions: [],
    workspaceState: {
      get: () => saved,
      update: async (_, value) => {
        saved = value
      },
    },
  }
  const vscode = {
    TabInputCustom,
    TabInputWebview,
    ViewColumn: { Active: -1 },
    Uri: { from: (uri) => uri },
    window: {
      tabGroups: {
        all: [{ tabs }],
        close: async (list, preserveFocus) => {
          assert.ok(preserveFocus)
          closed.push(...list)
        },
      },
      registerCustomEditorProvider() {},
    },
    workspace: { getConfiguration: () => ({ get: (key, fallback) => settings[key] ?? fallback }) },
    commands: {
      executeCommand: async (cmd, uri, editor, options) => {
        assert.equal(cmd, 'vscode.openWith')
        assert.equal(editor, 'resources.gitPreview')
        assert.ok(options.preview)
        tabs.push({ input: new TabInputCustom(uri), isPreview: true })
        opened.push(uri)
      },
    },
  }
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', source)(
    (id) => (id === 'vscode' ? vscode : id === '../core/ssh' ? {} : require(id)),
    mod,
    mod.exports,
  )
  const editors = new mod.exports.GitEditors(ctx, (_, doc) => bound.push(doc))
  return { closed, opened, bound, editors }
}

test('startup discards only temporary Git previews, protecting pinned, sticky and unrelated tabs', () => {
  const git = preview('temporary')
  const pinned = preview('locked')
  const sticky = { ...preview('sticky'), isPinned: true }
  const retained = { ...preview('kept'), isPreview: false }
  const other = preview('foreign')
  other.input.viewType = 'other'
  const profiles = { input: new TabInputWebview('mainThreadWebview-resources.profileManager') }
  const tabs = [
    git,
    pinned,
    sticky,
    retained,
    other,
    profiles,
    { input: new TabInputWebview('other') },
    { input: {} },
  ]
  assert.deepEqual(fixture({}, tabs).closed, [git])
  assert.deepEqual(fixture({ restorePreviewTabs: true }, tabs).closed, [])
  assert.deepEqual(fixture({ restoreOnStartup: false }, tabs).closed, [
    git,
    pinned,
    sticky,
    retained,
    profiles,
  ])
})

test('duplicate names have distinct identities, and legacy hidden tabs keep their mappings', async () => {
  const { editors, opened, closed } = fixture({}, [preview('locked')])
  const other = { ...loc, host: 'other' }
  await editors.open(loc, '')
  await editors.open(other, '')
  assert.equal(opened[0].path, '/Git/训练 project')
  assert.equal(opened[1].path, opened[0].path)
  assert.notEqual(opened[0].query, opened[1].query)
  assert.deepEqual(editors.openCustomDocument(opened[0]).loc, loc)
  assert.deepEqual(editors.openCustomDocument(opened[1]).loc, other)
  await editors.remember(opened[0], other, true)
  assert.deepEqual(editors.openCustomDocument(opened[0]).loc, other)
  assert.equal(editors.openCustomDocument(legacy('locked')).pinned, true)
  assert.equal(editors.openCustomDocument(legacy('missing')).loc, undefined)
  assert.deepEqual(closed, [])
})

test('restored editors defer binding until visible and dispose without loading', () => {
  const { editors, bound } = fixture()
  const doc = editors.openCustomDocument(legacy('locked'))
  let listener, dispose
  const panel = {
    visible: false,
    webview: {},
    onDidChangeViewState(cb) {
      listener = cb
      return {
        dispose() {
          listener = undefined
        },
      }
    },
    onDidDispose(cb) {
      dispose = cb
    },
  }
  editors.resolveCustomEditor(doc, panel)
  listener()
  assert.deepEqual(bound, [])
  dispose()
  assert.equal(listener, undefined)
  editors.resolveCustomEditor(doc, panel)
  panel.visible = true
  listener()
  assert.equal(listener, undefined)
  assert.deepEqual(bound, [doc])
})
