const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { buildSync } = require('esbuild')
const file = path.resolve('.test-output/profiles.cjs')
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
  const cfg = 'personalResources.files.integrateInExplorer'
  assert.equal(c.configuration.properties[cfg].default, true)
  const standalone = c.views['personalResources-filesContainer']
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
