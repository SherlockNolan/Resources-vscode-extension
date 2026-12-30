const { test } = require('node:test')
const assert = require('node:assert/strict')
const { PassThrough } = require('node:stream')
const { EventEmitter, once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')
const fs = require('node:fs/promises')
const path = require('node:path')
const { Session, Sftp, SftpChannelError, Transfers, Storage, child, digest } = require('./engine.cjs')
const { SFTPStream } = require('ssh2-streams')
const { SshTrafficCollector } = require('../src/monitor/collectors/ssh-traffic-collector')
function fakeProcess(pass) {
  const proc = Object.assign(new EventEmitter(), {
    pid: 123,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: new PassThrough(),
    exitCode: null,
    signalCode: null,
  })
  proc.kill = () => {
    proc.exitCode = 1
    proc.emit('exit', 1)
    proc.emit('close', 1)
  }
  proc.stdin.once('data', (data) => {
    if (!pass) {
      queueMicrotask(() => proc.kill())
      return
    }
    const prefix = data.toString().match(/__SYSMON_[a-f0-9]+_/)[0]
    queueMicrotask(() => proc.stdout.write(prefix + 'READY 1\n'))
  })
  proc.stdin.on('end', () => proc.kill())
  return proc
}
test('a failed first login never retries, and a dropped session retries only until disposed', async (t) => {
  const tries = []
  const make = (host) => {
    const s = new Session(host, '', 'ssh', undefined, undefined, undefined, 'never')
    t.after(() => s.dispose())
    s.detectCapabilities = async () => {}
    s.transport.retryDelayMilliseconds = 15
    s.transport.spawnProcess = (exe, args) => {
      assert.equal(args.at(-3), host)
      assert.ok(args.includes('BatchMode=yes'))
      const proc = fakeProcess(host === 'a')
      tries.push({ host, proc })
      return proc
    }
    return s
  }
  const a = make('a'),
    b = make('b')
  make('idle')
  assert.equal(tries.length, 0)
  await assert.rejects(b.connect())
  await a.connect()
  assert.ok(a.online)
  tries[1].proc.kill()
  await delay(90)
  assert.ok(a.online)
  a.dispose()
  await delay(80)
  assert.deepEqual(
    tries.map((t) => t.host),
    ['b', 'a', 'a'],
  )
})
test('missing ss degrades only SSH counters', async () => {
  const collector = new SshTrafficCollector({
    isSsh: true,
    commandRunner: {
      execFile: async (_, args) => {
        assert.match(args[1], /if command -v ss/)
        return { stdout: '__SYSMON_SSH_SAMPLE_START__ 12\n__SYSMON_SSH_SAMPLE_END__ 13\n' }
      },
    },
  })
  const sample = await collector.collect()
  assert.equal(sample.clientUploadBytesPerSecond, null)
  assert.equal(sample.latencyMilliseconds, null)
})
function directoryServer(t) {
  const protocol = new SFTPStream({ server: true })
  const proc = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  })
  proc.kill = () => {
    for (const stream of [proc.stdin, proc.stdout, proc.stderr, protocol]) stream.destroy()
    proc.emit('close')
  }
  proc.stdin.pipe(protocol).pipe(proc.stdout)
  t.after(() => proc.kill())
  protocol.on('OPENDIR', (id) => protocol.handle(id, Buffer.from('directory')))
  protocol.on('CLOSE', (id) => protocol.status(id, SFTPStream.STATUS_CODE.OK))
  return { protocol, proc }
}
test('SFTP pages can keep arriving after the old whole-directory deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { protocol, proc } = directoryServer(t)
  const channel = new Sftp(
    [],
    () => {},
    () => proc,
  )
  let next = once(protocol, 'READDIR')
  const reading = (async () => {
    const entries = []
    for await (const batch of channel.directory('/slow-directory')) entries.push(...batch)
    return entries
  })()
  void reading.catch(() => {})
  for (let page = 1; page <= 4; page++) {
    const [id] = await next
    t.mock.timers.tick(19000)
    next = once(protocol, 'READDIR')
    protocol.name(id, [{ filename: String(page), longname: String(page) }])
  }
  const [last] = await next
  protocol.status(last, SFTPStream.STATUS_CODE.EOF)
  assert.deepEqual(
    (await reading).map((item) => item.filename),
    ['1', '2', '3', '4'],
  )
})
test('directory timeout replaces the SFTP channel once for a connected server', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const blocked = directoryServer(t)
  const replacement = directoryServer(t)
  replacement.protocol.on('READDIR', (id) => replacement.protocol.status(id, SFTPStream.STATUS_CODE.EOF))
  let channel
  let starts = 0
  const session = {
    online: true,
    files: () => {
      channel ??= new Sftp(
        [],
        () => {
          channel = undefined
        },
        () => [blocked.proc, replacement.proc][starts++],
      )
      return channel
    },
  }
  const storage = new Storage(() => session)
  const waiting = once(blocked.protocol, 'READDIR')
  const reading = storage.list({ host: 'fixture', path: '/workspace' })
  await waiting
  t.mock.timers.tick(60000)
  assert.deepEqual(await reading, [])
  assert.equal(starts, 2)
})
test('directory requests preserve server errors and skip retries after disconnect', async () => {
  const path = { host: 'fixture', path: '/workspace' }
  for (const [online, failure] of [
    [true, Object.assign(new Error('Permission denied'), { code: 3 })],
    [false, new SftpChannelError('Disconnected')],
  ]) {
    let requests = 0
    const storage = new Storage(() => ({
      online,
      files: () => ({
        directory: async function* () {
          requests++
          throw failure
        },
      }),
    }))
    await assert.rejects(storage.list(path), (error) => error === failure)
    assert.equal(requests, 1)
  }
})
test('copy and verified move between two simulated SFTP hosts', async (t) => {
  const dir = await fs.mkdtemp(path.resolve('.test-output', 'sftp-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  function filename(host, remote) {
    const root = path.join(dir, host)
    const file = path.join(root, remote)
    assert.ok(file === root || file.startsWith(root + path.sep))
    return file
  }
  const store = new Storage((host) => {
    const resolve = (f) => filename(host, f)
    return {
      host,
      exec: async (cmd, args) => ({
        stdout:
          cmd === 'sh'
            ? host.repeat(36) + ' 1 mnt:[5]'
            : digest(await fs.readFile(resolve(args[1]))) + '  file\n',
      }),
      files: () => ({
        directory: async function* (folder) {
          yield await Promise.all(
            (await fs.readdir(resolve(folder))).map(async (name) => ({
              filename: name,
              attrs: await fs.lstat(path.join(resolve(folder), name)),
            })),
          )
        },
        call: async (method, file, ...args) => {
          if (method === 'close') return file.close()
          if (method === 'readData') return (await file.read(...args)).bytesRead
          if (method === 'writeData') return file.write(...args)
          if (method === 'open') return fs.open(resolve(file), args[0])
          if (method === 'realpath') return file
          if (method === 'rename') return fs.rename(resolve(file), resolve(args[0]))
          if (method === 'chmod') return
          return fs[method](resolve(file))
        },
      }),
    }
  })
  const a = { host: 'a', path: '/' },
    b = { host: 'b', path: '/' }
  const src = child(a, 'dataset')
  await store.mkdir(a)
  await store.mkdir(b)
  await store.mkdir(src)
  const file = child(src, 'test #中文.txt')
  const bytes = Buffer.alloc(899999, 116)
  await store.save(file, bytes, true, false)
  const transfers = new Transfers(store, async () => 'Keep Both')
  for (const cut of [false, true]) {
    const done = once(transfers, 'refresh')
    transfers.add([src], b, cut)
    await done
    assert.equal(transfers.items[0].status, 'Completed', transfers.items[0].error)
    assert.equal(!!(await store.existing(file)), !cut)
    const dest = child(child(b, cut ? 'dataset (2)' : 'dataset'), 'test #中文.txt')
    assert.equal(digest(await store.read(dest)), digest(bytes))
  }
})
