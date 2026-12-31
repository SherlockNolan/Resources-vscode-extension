const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const { DirectoryListings, Storage, parseName } = require('./engine.cjs')

test('Explorer names follow the target filesystem and support nested creates', () => {
  assert.deepEqual(parseName('newFile', '项目\\src\\index.ts', true), {
    parts: ['项目', 'src', 'index.ts'],
    directory: false,
  })
  assert.deepEqual(parseName('newFile', 'foo/bar/', false), { parts: ['foo', 'bar'], directory: true })
  assert.deepEqual(parseName('newFolder', 'foo\\bar', false), { parts: ['foo\\bar'], directory: true })
  assert.deepEqual(parseName('rename', '.env', false), { parts: ['.env'], directory: false })
  for (const name of ['', ' ', '/tmp', '../file', './file', 'src//file', 'x/../y', 'file\0.txt']) {
    assert.throws(() => parseName('newFile', name, false))
    assert.throws(() => parseName('newFolder', name, true))
  }
  for (const name of ['C:\\file', 'D:unsafe', 'NUL.txt', 'a\\LPT1', 'a.', 'bad<name'])
    assert.throws(() => parseName('newFile', name, true))
  assert.throws(() => parseName('rename', 'other/path', false))
})

const remote = { host: 'fixture', path: '/data' }
function files(loc, count, start = 0) {
  return Array.from({ length: count }, (_, index) => {
    const name = 'file-' + (start + index)
    return { host: loc.host, path: loc.path + '/' + name, name, directory: false }
  })
}

test('the default page stops at 10,000 and views share reads and continuation', async (t) => {
  let opened = 0
  let batches = 0
  const directories = new DirectoryListings({
    async *directory(loc) {
      opened++
      for (let i = 0; i < 10500; i += 100) {
        batches++
        yield files(loc, 100, i)
      }
    },
  })
  t.after(() => directories.dispose())
  const tree = directories.acquire(remote)
  const tab = directories.acquire({ ...remote, path: '/data/./' })
  assert.equal(tree.listing, tab.listing)
  await Promise.all([tree.listing.ensure(), tab.listing.ensure()])
  assert.equal(opened, 1)
  assert.equal(batches, 101)
  assert.equal(tree.listing.items(true).length, 10000)
  assert.equal(tree.listing.more, true)
  await Promise.all([tab.listing.next(), tree.listing.next()])
  assert.equal(opened, 1)
  assert.equal(batches, 105)
  assert.equal(tree.listing.items(true).length, 10500)
  assert.equal(tree.listing.more, false)
})

test('leaving the last view stops an in-flight read without starting another batch', async (t) => {
  const unblock = Promise.withResolvers()
  const reading = Promise.withResolvers()
  const closed = Promise.withResolvers()
  const directories = new DirectoryListings(
    {
      async *directory(loc, signal) {
        try {
          yield files(loc, 3)
          reading.resolve(signal)
          await unblock.promise
          signal.throwIfAborted()
          assert.fail('Requested another batch after leaving the directory')
        } finally {
          closed.resolve()
        }
      },
    },
    () => 2,
  )
  t.after(() => directories.dispose())
  const first = directories.acquire(remote)
  const second = directories.acquire(remote)
  await first.listing.ensure()
  const next = first.listing.next()
  const signal = await reading.promise
  first.dispose()
  assert.equal(signal.aborted, false)
  second.dispose()
  assert.equal(signal.aborted, true)
  await next
  unblock.resolve()
  await closed.promise
})

test('cancel retains loaded files and continuation skips rows replayed by a reopened cursor', async (t) => {
  let openings = 0
  const directories = new DirectoryListings(
    {
      async *directory(loc) {
        openings++
        yield files(loc, 4)
      },
    },
    () => 2,
  )
  t.after(() => directories.dispose())
  const { listing } = directories.acquire(remote)
  await listing.ensure()
  listing.cancel()
  assert.equal(listing.items(true).length, 2)
  await listing.next()
  assert.deepEqual(
    listing.items(true).map((entry) => entry.name),
    ['file-0', 'file-1', 'file-2', 'file-3'],
  )
  assert.equal(listing.more, false)
  assert.equal(openings, 2)
})

test('local directories respect the configured page size, and zero loads everything', async (t) => {
  const folder = await fs.mkdtemp(path.resolve('.test-output', 'directory-pages-'))
  const storage = new Storage(() => assert.fail('Local listing started an SSH session'))
  let pageSize = 2
  const directories = new DirectoryListings(storage, () => pageSize)
  t.after(async () => {
    directories.dispose()
    await fs.rm(folder, { recursive: true, force: true })
  })
  await Promise.all(['one', 'two'].map((name) => fs.writeFile(path.join(folder, name), name)))
  const loc = { host: '', path: folder }
  const { listing } = directories.acquire(loc)
  await listing.ensure()
  assert.equal(listing.items(true).length, 2)
  assert.equal(listing.more, false, 'An exact full page has no continuation')
  await fs.writeFile(path.join(folder, 'three'), 'three')
  directories.invalidate(loc)
  await listing.ensure()
  assert.equal(listing.items(true).length, 2)
  assert.equal(listing.more, true)
  pageSize = 0
  directories.invalidate(loc)
  await listing.ensure()
  assert.equal(listing.items(true).length, 3)
  assert.equal(listing.more, false)
})
