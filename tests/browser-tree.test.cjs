const { test } = require('node:test')
const assert = require('node:assert/strict')
const { BrowserTree, DirectoryListings, child } = require('./engine.cjs')

const folder = (path, host = 'lab') => ({ host, path })
function setup(t) {
  const reads = []
  const directories = new DirectoryListings(
    {
      async *directory(loc) {
        reads.push(loc)
        yield ['.other', 'a', 'b', 'c', 'd'].map((name) => ({ ...child(loc, name), name, directory: true }))
      },
    },
    () => 2,
  )
  const tree = new BrowserTree(
    directories,
    (loc) => loc.host !== 'offline',
    () => {},
  )
  t.after(() => {
    tree.dispose()
    directories.dispose()
  })
  return { tree, reads, directories }
}
test('full-page tree follows a deep path without consuming later pages or opening other hosts', async (t) => {
  const { tree, reads, directories } = setup(t)
  const target = folder('/data/.private/models')
  const page = directories.acquire(target)
  t.after(() => page.dispose())
  await page.listing.ensure()
  tree.show(target, [folder('/', 'other')], true, false)
  await Promise.all([...tree.branches.values()].map((b) => b.lease.listing.ensure()))
  assert.equal(reads.length, 4)
  assert.ok(reads.every((loc) => loc.host === 'lab'))
  const rows = tree.rows()
  assert.deepEqual(
    rows.filter((r) => r.expanded).map((r) => r.loc.path),
    ['/', '/data', '/data/.private', target.path],
  )
  assert.equal(rows.find((r) => r.selected).loc.path, target.path)
  assert.ok(!rows.some((r) => r.label === '.other'))
  assert.ok(rows.some((r) => r.action === 'more'))
  assert.equal(page.listing.items(true).length, 2)
  tree.action('more', target)
  await page.listing.ensure()
  assert.equal(page.listing.items(true).length, 4)
  tree.action('toggle', folder('/data'))
  assert.equal(
    tree.rows().some((r) => r.selected),
    false,
  )
  tree.action('locate', target)
  assert.equal(tree.rows().find((r) => r.selected).loc.path, target.path)
  tree.dispose()
  assert.equal(page.listing.listeners.size, 1)
})
test('paused automatic reveal, explicit navigation and server isolation', async (t) => {
  const { tree, reads } = setup(t)
  const target = folder('/project')
  tree.show(target, [folder('/', 'other')], false, false)
  tree.focus(target)
  assert.equal(tree.branches.size, 0)
  tree.action('locate', target)
  assert.equal(tree.branches.size, 2)
  tree.action('collapse', target)
  assert.equal(tree.branches.size, 0)
  tree.show(folder('/project', 'other'), [folder('/')], true, false)
  assert.equal(tree.rows().find((r) => r.selected).loc.host, 'other')
  tree.action('toggle', folder('/', 'offline'))
  assert.ok(!reads.some((r) => r.host === 'offline'))
})
