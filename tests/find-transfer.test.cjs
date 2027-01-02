const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises'),
  path = require('node:path'),
  { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')
const { randomUUID } = require('node:crypto')
const {
  Discovery,
  emptyQuery,
  PathCache,
  Storage,
  Transfers,
  child,
  FileClipboard,
  virtualEntries,
  hostCopy,
  sameEnvironment,
  indexId,
} = require('./engine.cjs')
const signal = () => new AbortController().signal
const storage = new Storage(() => {
  throw Error('unexpected SSH')
})
const budget = { memory: 8, disk: 8, days: 30, limit: 40 }
async function dir(t) {
  const root = { host: '', path: path.resolve('.test-output', randomUUID()) }
  await fs.mkdir(root.path, { recursive: true })
  t.after(() => fs.rm(root.path, { recursive: true, force: true }))
  return root
}
test('names and content filter in the same scope, include and exclude paths, report lines; honor a zero cache', async (t) => {
  const root = await dir(t),
    cache = await dir(t)
  for (const name of ['src', 'tmp']) await fs.mkdir(path.join(root.path, name))
  for (const file of ['src/a b.ts', 'src/b.txt', 'tmp/a b.ts', 'top.ts', 'src/.hidden'])
    await fs.writeFile(path.join(root.path, file), 'repeat\nmatch phrase\nmatch phrase\n')
  const engine = new Discovery(
    storage,
    cache.path,
    () => budget,
    'rg',
    () => false,
  )
  const lookup = async (q) => {
    const rows = [],
      issues = []
    await engine.run(
      root,
      { ...emptyQuery, ...q },
      { push: (x) => rows.push(...x), partial: (x) => issues.push(x) },
      signal(),
      true,
    )
    assert.deepEqual(issues, [])
    return rows
  }
  assert.equal((await lookup({ name: 'a b', include: 'src/**', extension: 'ts' })).length, 1)
  assert.equal((await lookup({ name: 'top', minimum: '1' })).length, 0)
  assert.equal((await lookup({ name: 'top', ignore: false })).length, 1)
  const content = await lookup({
    name: '^[ab]',
    regex: true,
    exclude: 'tmp/**',
    extension: '.ts',
    content: true,
    text: 'match\\sphrase',
  })
  assert.ok(content.length > 0)
  assert.equal(content[0].line, 2)
  assert.equal(content[0].name, 'a b.ts')
  assert.equal((await lookup({ name: 'hidden', hidden: true })).length, 1)
  assert.equal((await lookup({ name: 'hidden' })).length, 0)
  const disk = await engine.cache.info()
  assert.ok(disk.length > 0 && disk.every((r) => r.memory && r.disk))
  const cold = new PathCache(path.join(cache.path, 'file-index-v1'), () => ({ ...budget, disk: 0 }))
  await cold.prune()
  assert.deepEqual(await cold.info(), [])
  await engine.cache.clear()
  assert.deepEqual(await engine.cache.info(), [])
  assert.notEqual(indexId(root, 'user1'), indexId(root, 'user2'))
})
test('workspace searches use VS Code Files without commands or persistent indexes during setup', async (t) => {
  const cache = await dir(t)
  const root = { host: 'remote', path: '/project' }
  const workspace = {
    fallback: true,
    readFile: async (file) => {
      assert.equal(file, '/project/src/sample.txt')
      return Buffer.from('hello\nworld')
    },
  }
  const files = new Storage(() => ({ workspace, exec: () => assert.fail('unexpected remote command') }))
  files.directory = async function* (base) {
    const directory = base.path === root.path
    yield [{ ...child(base, directory ? 'src' : 'sample.txt'), name: directory ? 'src' : 'sample.txt', directory }]
  }
  files.stat = async () => ({ mode: 0o100644, size: 11 })
  const engine = new Discovery(files, cache.path, () => budget, 'rg', () => false)
  const rows = []
  const sink = { push: (hits) => rows.push(...hits), partial: assert.fail }
  await engine.run(root, emptyQuery, sink, signal(), true, 'index')
  await engine.run(root, { ...emptyQuery, name: 'sample' }, sink, signal(), true)
  await engine.run(root, { ...emptyQuery, content: true, text: 'world' }, sink, signal(), true)
  assert.deepEqual(rows.map((r) => [r.name, r.line]), [['sample.txt', undefined], ['sample.txt', 2]])
  assert.deepEqual(await engine.cache.info(), [])
})
test('oversized subtree prompts only on demand, other folders can finish, skip then resume', async (t) => {
  const root = await dir(t),
    cache = await dir(t)
  await fs.mkdir(path.join(root.path, 'huge'))
  await fs.mkdir(path.join(root.path, 'small'))
  await fs.writeFile(path.join(root.path, 'small', 'ok.txt'), 'test')
  for (let i = 0; i < 23; i++) await fs.writeFile(path.join(root.path, 'huge', i + '.txt'), 'test')
  const engine = new Discovery(
    storage,
    cache.path,
    () => ({ ...budget, limit: 10 }),
    'rg',
    () => false,
  )
  const rows = [],
    issues = []
  let prompts = 0
  const sink = {
    push: (x) => rows.push(...x),
    partial: (x) => issues.push(x),
    large: async (d) => {
      prompts++
      assert.equal(path.basename(d.path), 'huge')
      return false
    },
  }
  const q = { ...emptyQuery, kind: 'file' }
  await engine.run(root, q, sink, signal(), false, 'index')
  assert.equal(prompts, 0)
  assert.ok(issues.length)
  await engine.run(root, q, sink, signal(), false)
  assert.equal(prompts, 1)
  assert.ok(rows.some((r) => r.name === 'ok.txt'))
  rows.length = 0
  await engine.run(root, q, { ...sink, large: async () => true }, signal(), false)
  assert.equal(rows.length, 24)
  assert.ok((await engine.cache.info()).every((r) => !r.disk))
})
const entry = (name, size, host = 'A') => ({
  host,
  path: '/' + name,
  name,
  mode: 0o100644,
  size,
  mtime: 1,
  directory: false,
})
function relayMock(sizes, slow = 0) {
  const files = sizes.map((size, i) => entry('file' + i, size)),
    stats = { reads: 0, writes: 0, deletes: 0 }
  const storage = {
    real: async (x) => x,
    existing: async () => undefined,
    get: (host) => ({
      host,
      exec: async () => ({ stdout: (host === 'A' ? 'a' : 'b').repeat(36) + ' 1 mnt:[2]' }),
    }),
    stat: async (x) => files.find((f) => x.path === f.path),
    async *chunks(f) {
      stats.reads++
      if (slow) await delay(slow)
      yield Buffer.from([0])
    },
    writeAtomic: async (dest, stream, old, mode, progress) => {
      for await (const x of stream) {
        stats.writes++
        progress(x.length)
      }
      return 'hash'
    },
    hash: async (x) => (x.host === 'B' ? 'bad' : 'hash'),
    removeOne: async () => stats.deletes++,
  }
  return { storage, stats, files }
}
async function transfer(f, confirm, move = false) {
  const task = new Transfers(
    f.storage,
    async () => {
      throw Error('unexpected conflict')
    },
    { limits: () => ({ mb: 100, seconds: 0.2 }), confirm },
  )
  const done = once(task, 'refresh')
  task.add(f.files, { host: 'B', path: '/dst' }, move)
  await done
  return task.items[0]
}
test('100 MB is allowed, 60+50 MB and unknown totals prompt once before any file read', async () => {
  const fit = relayMock([100000000])
  assert.equal((await transfer(fit, async () => assert.fail())).status, 'Completed')
  for (const sizes of [[60000000, 50000000], [NaN]]) {
    let n = 0
    const f = relayMock(sizes)
    const result = await transfer(f, async (r) => {
      n++
      assert.equal(f.stats.reads, 0)
      assert.equal(r.total, sizes.length === 1 ? undefined : 110000000)
      return false
    })
    assert.equal(n, 1)
    assert.equal(result.status, 'Canceled')
    assert.equal(f.stats.reads, 0)
  }
})
test('slow relay is gated once, cancellation blocks writes, verification failure keeps sources', async () => {
  const slow = relayMock([1000, 1000], 400)
  let n = 0
  const result = await transfer(slow, async (r) => {
    n++
    assert.ok(r.seconds >= 0.2)
    return false
  })
  assert.equal(n, 1)
  assert.equal(result.status, 'Canceled')
  assert.equal(slow.stats.writes, 0)
  const bad = relayMock([200, 100])
  assert.equal((await transfer(bad, async () => true, true)).status, 'Failed')
  assert.equal(bad.stats.deletes, 0)
})
test('remote copy and EXDEV move never call file read/write or hash on the client', async () => {
  for (const variant of ['copy', 'EXDEV', 'container']) {
    const move = variant !== 'copy'
    const scripts = []
    const src = entry('file', 12),
      dest = { host: 'A', path: '/dst' }
    const mock = {
      real: async (a) => a,
      stat: async (a) => ({ ...src, path: a.path }),
      existing: async () => undefined,
      mkdir: async () => {},
      remove: async () => {},
      get: () => ({
        runtime: variant === 'container' ? {} : undefined,
        exec: async (command, argv) => {
          if (command === 'stat') return { stdout: '1\n2\n' }
          scripts.push(argv[1])
          return { stdout: '' }
        },
      }),
      rename: async (a, b) => {
        if (a.path === src.path && b.path === '/dst/file') {
          assert.notEqual(variant, 'container', 'mv would copy across volumes without verification')
          throw Object.assign(Error(), { code: 'EXDEV' })
        }
      },
    }
    const task = new Transfers(mock, async () => assert.fail())
    const done = once(task, 'refresh')
    task.add([src], dest, move)
    await done
    assert.equal(task.items[0].status, 'Completed', task.items[0].error)
    assert.match(scripts[0], /cp -pR/)
    if (move) assert.match(scripts[1], /cmp -s/)
  }
})
test('aliases require the same identity and mount namespace. Unverifiable aliases stop', async () => {
  const a = { host: 'A', path: '/foo' },
    b = { host: 'B', path: '/bar' }
  const testIdentity = (rhs) =>
    sameEnvironment(
      {
        real: async (x) => x,
        get: (host) => ({
          host,
          exec: async () => ({ stdout: 'a'.repeat(36) + ' ' + (host === 'A' ? '1000 mnt:[1]' : rhs) }),
        }),
      },
      a,
      b,
      signal(),
    )
  assert.equal(await testIdentity('1000 mnt:[1]'), true)
  assert.equal(await testIdentity('1000 mnt:[2]'), false)
  await assert.rejects(testIdentity('999 mnt:[1]'))
  await assert.rejects(testIdentity('broken'))
})
test('clipboard keeps pending cut items until completion, offers virtual paths without reading data', async () => {
  const clip = new FileClipboard(),
    files = [entry('x', 1), entry('z', 2)]
  await clip.copy(files, true)
  const first = await clip.paste()
  first.complete([files[0]])
  assert.equal((await clip.paste()).items[0].path, '/z')
  const listing = await virtualEntries({ stat: async (loc) => loc }, files)
  assert.deepEqual(
    listing.map((row) => row.name),
    ['x', 'z'],
  )
  await assert.rejects(virtualEntries({ stat: async (loc) => loc }, [entry('bad:name', 2)]))
  first.complete([files[1]])
  await assert.rejects(clip.paste())
})

test('real cp and cmp move a directory in an isolated host path; no SFTP payload', async (t) => {
  const shell = process.platform === 'win32' ? 'C:/Program Files/Git/bin/sh.exe' : '/bin/sh'
  try {
    await fs.access(shell)
  } catch {
    return t.skip('POSIX shell not installed')
  }
  const run = require('node:util').promisify(require('node:child_process').execFile)
  const dirpath = (await dir(t)).path
  const root = {
    host: 'isolated',
    path: dirpath.replace(/\\/g, '/').replace(/^([A-Z]):/i, (_, d) => '/' + d.toLowerCase()),
  }
  const local = (loc) => ({
    ...loc,
    host: '',
    path: process.platform === 'win32' ? loc.path.replace(/^\/([a-z])\//i, '$1:/') : loc.path,
  })
  const from = child(root, "raw ' dir"),
    to = child(root, 'dest'),
    data = Buffer.alloc(123456, 77)
  await storage.mkdir(local(from))
  await fs.writeFile(local(child(from, 'f.txt')).path, data)
  const calls = []
  const host = {
    get: () => ({
      exec: async (_, argv, opt) => {
        calls.push(argv[1])
        return run(shell, argv, { signal: opt.signal, windowsHide: true })
      },
    }),
    stat: (x) => storage.stat(local(x)),
    existing: (x) => storage.existing(local(x)),
    mkdir: (x) => storage.mkdir(local(x)),
    rename: (x, y) => storage.rename(local(x), local(y)),
    remove: (x) => storage.remove(local(x)),
  }
  await hostCopy(host, { ...(await storage.stat(local(from))), ...from }, to, undefined, true, signal())
  assert.equal(await storage.existing(local(from)), undefined)
  assert.deepEqual(await fs.readFile(local(child(to, 'f.txt')).path), data)
  assert.equal(calls.length, 2)
})
test('only the selected host stops, while remote content is matched at source', async (t) => {
  const entry = { host: 'gpu', path: '/repo', directory: true, name: 'repo' }
  const calls = []
  const session = {
    home: '/home/test',
    exec: async (cmd, args) => {
      calls.push(args)
      if (args[1].startsWith('id')) return { stdout: '1000\ngpu\n/repo\n' }
      if (args[1].includes('rg --')) throw Error('expected positional args')
      if (args.includes('-nH')) return { stdout: '/repo/app.ts\0' + '7:hello from device\n', stderr: '' }
      return { stdout: 'app.ts\0', stderr: '' }
    },
  }
  const remote = {
    get: () => session,
    async *directory() {
      yield [{ ...entry, path: '/repo/app.ts', directory: false, name: 'app.ts' }]
    },
  }
  const tasks = new Transfers(remote, async () => assert.fail()),
    a = tasks.track(entry, 'search', signal()),
    b = tasks.track({ ...entry, host: 'cpu' }, 'index', signal())
  tasks.disconnect('cpu')
  assert.ok(b.signal.aborted && !a.signal.aborted)
  const root = await dir(t),
    engine = new Discovery(
      remote,
      root.path,
      () => budget,
      'rg',
      () => false,
    )
  const rows = []
  await engine.run(
    entry,
    { ...emptyQuery, content: true, text: 'hello' },
    { push: (x) => rows.push(...x), partial: (e) => assert.fail(e) },
    a.signal,
    true,
  )
  assert.equal(rows[0].line, 7)
  assert.equal(rows[0].path, '/repo/app.ts')
  assert.ok(calls.at(-1).includes('hello'))
  a.finish()
  b.finish()
  assert.equal(tasks.active, 0)
})
