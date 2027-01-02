const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { buildSync } = require('esbuild')
const file = path.resolve('.test-output/profiles.cjs')
fs.mkdirSync(path.dirname(file), { recursive: true })
for (const fixture of ['ssh/dispatcher.sh', 'collectors/process-snapshot.sh'])
  fs.copyFileSync('src/monitor/' + fixture, path.join(path.dirname(file), path.basename(fixture)))
buildSync({ entryPoints: ['src/files/profiles.ts'], bundle: true, platform: 'node', outfile: file })
const { Profiles, closestRoot, orderEntries } = require(file)
class State extends Map {
  get(k, initial) {
    return super.get(k) ?? initial
  }
  async update(k, v) {
    this.set(k, structuredClone(v))
  }
}
const remote = (host, path) => ({ host, path })
const a = remote('A', '/code/train'),
  b = remote('B', '/code/train'),
  z = remote('B', '/code/alpha')
test('a stale storage notification during add keeps concurrent roots and profile edits', async () => {
  const state = new State()
  const profiles = new Profiles(state, new State())
  await profiles.add([a])
  let overwritten = false
  state.update = async (key, value) => {
    if (!overwritten && Array.isArray(value) && value[0]?.roots) {
      overwritten = true
      value = [{ ...value[0], roots: [a, z], name: 'Renamed' }]
    }
    state.set(key, value)
  }
  await profiles.add([b])
  assert.equal(profiles.active.name, 'Renamed')
  assert.deepEqual(profiles.active.roots, [a, z, b])
})
test('project aliases are scoped to profiles and follow physical moves on the same host', async () => {
  const state = new State()
  const profiles = new Profiles(state, new State())
  const { locationId } = require(file)
  const nested = remote('A', '/code/train/sub')
  const sibling = remote('A', '/code/training')
  await profiles.add([a, b, nested, sibling])
  await profiles.visit(nested)
  await profiles.saveRepositories('default', [a, nested, b])
  await profiles.setAlias('default', a, 'First')
  const second = await profiles.create('Other', profiles.active)
  await profiles.setAlias(second, a, 'Second')
  state.set('pins', [a, b, sibling])
  const moved = remote('A', '/code/new')
  const child = remote('A', '/code/new/sub')
  await profiles.relocate(a, moved)
  for (const profile of profiles.all) {
    assert.deepEqual(profile.roots, [moved, b, child, sibling])
    assert.deepEqual(profiles.repositories(profile.id), [moved, child, b])
    assert.equal(profile.aliases[locationId(moved)], profile.id === second ? 'Second' : 'First')
    assert.equal(profile.aliases[locationId(a)], undefined)
  }
  assert.deepEqual(profiles.last('A'), child)
  assert.deepEqual(profiles.recent, [child])
  assert.deepEqual(state.get('pins'), [moved, b, sibling])
  await profiles.forget([moved])
  assert.equal(profiles.active.aliases[locationId(moved)], undefined)
})
test('profiles isolate grouped roots, sort choices, expansion and current selections across workspaces', async () => {
  const shared = new State(),
    windowA = new State(),
    windowB = new State()
  const left = new Profiles(shared, windowA)
  await left.add([a, b, z, remote('A', '/code/archive/../train/')])
  assert.deepEqual(left.active.roots, [a, b, z])
  const before = left.active.id
  await left.select(before)
  await left.update({ grouped: true, field: 'size', descending: true })
  await left.expand(before, 'root/expanded', true)
  const right = new Profiles(shared, windowB)
  await right.create('New')
  assert.deepEqual(right.active.roots, [])
  assert.equal(right.expanded(right.active.id, 'root/expanded'), false)
  assert.equal(left.active.grouped, true)
  await right.add([b])
  const restored = new Profiles(shared, windowA)
  assert.equal(restored.active.id, before)
  assert.equal(restored.active.field, 'size')
  assert.equal(restored.expanded(before, 'root/expanded'), true)
  await right.remove()
  assert.equal(right.active.id, before)
  assert.equal(right.active.roots.length, 3)
  await right.remove()
  assert.equal(right.all.length, 1)
})
test('saved profile folders and Git repositories stay dormant until selected in each new window', async () => {
  const state = new State()
  const window = new State()
  const original = new Profiles(state, window)
  await original.add([a])
  const first = original.opened.id
  await original.trackRepository(a, true)
  await original.trackRepository(a, true)
  await original.create('Another project')
  const second = original.opened.id
  await original.trackRepository(b, true)
  const next = new Profiles(state, window)
  const opened = []
  next.onOpen = () => opened.push(next.opened.id)
  assert.equal(next.active.id, second)
  assert.equal(next.opened, undefined)
  assert.deepEqual(next.repositories(first), [a])
  assert.deepEqual(next.repositories(second), [b])
  await next.select(first)
  assert.deepEqual(next.opened.roots, [a])
  assert.equal(original.opened.id, second)
  await next.trackRepository(a, false)
  assert.deepEqual(next.repositories(first), [])
  await next.select(second)
  await next.remove()
  assert.deepEqual(next.repositories(second), [])
  assert.deepEqual(opened, [first, second, first])
})
test('folded sections persist independently per profile without switching or scanning', async () => {
  const global = new State()
  const profiles = new Profiles(global, new State())
  const id = profiles.active.id
  const other = await profiles.create('Other', undefined, false)
  profiles.onOpen = () => assert.fail('layout must not activate a profile')
  await profiles.setCollapsed(id, 'roots', true)
  await profiles.setCollapsed(id, 'repositories', true)
  assert.deepEqual(profiles.collapsedSections(id), ['roots', 'repositories'])
  await profiles.setCollapsed(id, 'roots', false)
  assert.deepEqual(new Profiles(global, new State()).collapsedSections(id), ['repositories'])
  assert.deepEqual(profiles.collapsedSections(other), [])
  await profiles.remove(id)
  assert.deepEqual(profiles.collapsedSections(id), [])
})

test('manage inactive profiles without activating them or changing the source', async () => {
  const p = new Profiles(new State(), new State())
  await p.add([a, b])
  await p.trackRepository(a, true)
  const active = p.opened.id
  let scans = 0
  p.onOpen = () => scans++
  const copy = await p.create('Copy', p.active, false)
  await p.add([z], copy)
  await p.forget([b], copy)
  await p.saveRepositories(copy, [a, b, b])
  await p.update({ name: 'Edited', discover: false }, copy)
  const other = p.all.find((t) => t.id === copy)
  await p.move(z, a, other)
  assert.deepEqual(p.all.find((t) => t.id === copy).roots, [z, a])
  assert.deepEqual(p.repositories(copy), [a, b])
  assert.deepEqual(p.repositories(active), [a])
  assert.deepEqual(p.opened.roots, [a, b])
  await p.remove(copy)
  assert.equal(p.opened.id, active)
  assert.equal(scans, 0)
  assert.deepEqual(p.repositories(copy), [])
  await p.update({ discover: false })
  assert.equal(scans, 1)
  assert.equal(p.opened.discover, false)
})

test('matched project uses deepest directory, respects host and path boundaries, retains per-host history', async () => {
  const p = new Profiles(new State(), new State())
  const root = remote('A', '/code')
  await p.add([a, root, b, z])
  assert.equal(closestRoot(p.active.roots, remote('A', '/code/train-x/a.py')).path, '/code')
  assert.equal(closestRoot(p.active.roots, remote('C', '/code/train/a.py')), undefined)
  assert.equal(closestRoot(p.active.roots, remote('A', '/code/train/jobs')).path, a.path)
  await p.visit(b)
  await p.visit(b)
  await p.visit(remote('A', '/code/train/jobs'))
  await p.update({ order: 'frequent' })
  assert.deepEqual(p.ordered().slice(0, 2), [b, a])
  await p.update({ order: 'name' })
  assert.deepEqual(p.ordered()[0], z)
  await p.move(a, z)
  assert.equal(p.active.order, 'manual')
  assert.deepEqual(p.ordered()[0], a)
  await p.update({ order: 'recent' })
  for (let i = 0; i < 34; i++) await p.visit(remote('A', '/code/task' + i))
  assert.equal(p.recent.length, 30)
  assert.equal(p.last('A').path, '/code/task33')
  assert.deepEqual(p.last('B'), b)
  assert.deepEqual(p.ordered()[0], root)
  await p.clearRecent()
  assert.deepEqual(p.recent, [])
  assert.equal(p.last('B'), undefined)
  assert.equal(p.active.roots.length, 4)
})
test('sidebar orders entries naturally and keeps folders first in both directions', () => {
  const rows = [
    ['file11.py', 2, 20],
    ['folder', 0, 0, true],
    ['file2.ts', 5, 30],
    ['file1.txt', 8, 10],
  ].map(([name, size, mtime, directory = false]) => ({ ...a, name, size, mtime, directory }))
  const order = (field, descending) => orderEntries([...rows], { field, descending }).map((x) => x.name)
  assert.deepEqual(order('name', false), ['folder', 'file1.txt', 'file2.ts', 'file11.py'])
  assert.deepEqual(order('size', true), ['folder', 'file1.txt', 'file2.ts', 'file11.py'])
  assert.deepEqual(order('mtime', true), ['folder', 'file2.ts', 'file11.py', 'file1.txt'])
  assert.deepEqual(order('type', false), ['folder', 'file11.py', 'file2.ts', 'file1.txt'])
})
test('Explorer and dedicated Files use distinct views with complementary conditions and translated commands', () => {
  const c = require('../package.json').contributes
  const ids = Object.values(c.views)
    .flat()
    .map((x) => x.id)
  assert.equal(ids.length, new Set(ids).size)
  const cfg = 'resources.files.integrateInExplorer'
  assert.equal(c.configuration.properties[cfg].default, true)
  const standalone = c.views['resources-filesContainer']
  assert.equal(standalone.length, 3)
  assert.equal(c.views.explorer.length, 3)
  for (const view of standalone) assert.equal(view.when, '!config.' + cfg)
  for (const view of c.views.explorer) assert.equal(view.when, 'config.' + cfg)
  for (const nls of ['package.nls.json', 'package.nls.zh-cn.json']) {
    const keys = require('../' + nls)
    for (const [, k] of fs.readFileSync('package.json', 'utf8').matchAll(/"%([\w.-]+)%"/g))
      assert.ok(keys[k], nls + ' missing ' + k)
  }
})
test('workspace header opens a picker independently of the folder context menus', () => {
  const { menus } = require('../package.json').contributes
  const picker = 'resources.pickProject'
  const add = 'resources.addProject'
  const button = menus['view/title'].find((entry) => entry.command === picker)
  assert.ok(button.group.startsWith('navigation'))
  assert.ok(button.when.includes('workspace|explorerWorkspace'))
  assert.ok(!menus['view/title'].some((entry) => entry.command === add))
  for (const menu of ['webview/context', 'explorer/context']) {
    assert.ok(menus[menu].some((entry) => entry.command === add))
    assert.ok(!menus[menu].some((entry) => entry.command === picker))
  }
  assert.ok(menus.commandPalette.some((entry) => entry.command === picker && entry.when === 'false'))
})
test('folder menus group native actions first and scope transfers and root operations to the right nodes', () => {
  const { menus, keybindings } = require('../package.json').contributes
  const server = menus['webview/context'].filter(({ group }) => group?.startsWith('1_server@'))
  for (const action of ['monitor', 'terminal', 'addForward', 'services', 'cron'])
    assert.ok(server.some(({ command }) => command === 'resources.' + action))
  const menu = (kind, view = 'explorerWorkspace') =>
    menus['webview/context']
      .filter(({ when, group }) => {
        if (group === 'inline') return false
        const match = when.match(/^webviewId =~ \/(.+)\/ && webviewSection =~ \/(.+)\/$/)
        return match && new RegExp(match[1]).test('resources.' + view) && new RegExp(match[2]).test(kind)
      })
      .sort((a, b) => a.group.localeCompare(b.group))
      .map(({ command }) => command.slice('resources.'.length))
  const local = menu('project')
  assert.deepEqual(local, [
    'newFile',
    'newFolder',
    'revealInOS',
    'terminal',
    'findInFolder',
    'searchHere',
    'copy',
    'paste',
    'copyPath',
    'copyRelativePath',
    'explore',
    'folderGit',
    'pin',
    'removeProject',
    'renameDisplayName',
    'localProperties',
  ])
  assert.deepEqual(menu('project', 'workspace'), local)
  const folderGit = menus['explorer/context'].find((entry) => entry.command === 'resources.git.full')
  for (const target of ['file', 'ssh-remote', 'wsl', 'dev-container', 'attached-container'])
    assert.ok(folderGit?.when.includes('== ' + target), 'Git folder action available for ' + target)
  const remote = menu('projectRemote')
  assert.deepEqual(
    remote.filter((x) => !local.includes(x)),
    ['upload', 'download', 'properties'],
  )
  assert.deepEqual(
    local.filter((x) => !remote.includes(x)),
    ['revealInOS', 'localProperties'],
  )
  assert.deepEqual(menu('projectOffline'), ['connectFolder', 'removeProject', 'renameDisplayName'])
  for (const view of ['files', 'explorerFiles', 'workspace', 'explorerWorkspace']) {
    const folder = menu('folder', view)
    for (const action of ['cut', 'rename', 'delete']) assert.ok(folder.includes(action))
    assert.ok(!folder.includes('removeProject'))
    const file = menu('fileRemote', view)
    assert.ok(file.includes('download') && !file.includes('upload') && !file.includes('findInFolder'))
    for (const action of ['copyPath', 'copyRelativePath', 'findInFolder']) {
      const binding = keybindings.find(
        (x) =>
          x.command === 'resources.' + action &&
          new RegExp(x.when.match(/focusedView =~ \/(.+?)\//)[1]).test('resources.' + view),
      )
      assert.equal(binding.args.filesPane, view.toLowerCase().includes('workspace') ? 'workspace' : 'files')
    }
  }
})
