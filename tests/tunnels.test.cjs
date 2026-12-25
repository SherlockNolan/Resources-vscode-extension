const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')
const { generateKeyPairSync } = require('node:crypto')
const { Server } = require('ssh2')
const { createServer, connect } = require('node:net')
const { buildSync } = require('esbuild')
const fs = require('node:fs/promises')
const path = require('node:path')
const output = path.resolve('.test-output/tunnels.cjs')
buildSync({ entryPoints: ['src/tunnels/manager.ts'], bundle: true, platform: 'node', outfile: output })
const { Tunnels } = require(output)
const exe =
  process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32/OpenSSH/ssh.exe') : 'ssh'
const addr = '127.0.0.1'
function store(data = {}) {
  return {
    keys: () => Object.keys(data),
    get: (k) => data[k],
    update: async (k, v) => {
      if (v) data[k] = v
      else delete data[k]
    },
  }
}
const draft = (host, remote, local = 0) => ({ host, remote, local, target: addr, name: 'Notebook' })
const noop = () => {}
async function waitFor(f, why) {
  for (let i = 0; i < 130; i++) {
    if (f()) return
    await delay(50)
  }
  assert.fail(why())
}
async function listen(server) {
  server.listen(0, addr)
  await once(server, 'listening')
  return server.address().port
}
async function echo(port) {
  const sock = connect(port, addr)
  try {
    const bytes = Buffer.from([0, 255, 7])
    sock.setTimeout(3000, () => sock.destroy(Error('Echo timeout')))
    sock.write(bytes)
    const chunks = []
    for await (const chunk of sock) chunks.push(chunk)
    return Buffer.concat(chunks)
  } finally {
    sock.destroy()
  }
}
test('read legacy forwarding rules offline, preserve edits without implicitly starting SSH', async () => {
  const state = { 'routes.dev': ['8777:127.0.0.1:8888'], 'routes.lab': ['8000:foo.internal:80'] }
  const m = new Tunnels(store(state), exe, () => undefined, noop)
  const [a, b] = m.list()
  assert.equal(a.local, 8777)
  assert.equal(b.target, 'foo.internal')
  assert.equal(state['routes.dev'][0], '8777:127.0.0.1:8888')
  await m.rename(b.id, 'Demo')
  await m.save({ ...a, remote: 8111 }, a.id)
  await assert.rejects(m.save(draft('dev', 1234), undefined, true), /Connect/)
  await assert.rejects(m.save({ ...a, target: 'bad:80:90' }, a.id), /Check/)
  await assert.rejects(m.save({ ...a, local: 65536 }, a.id), /Check/)
  await assert.rejects(m.save({ ...a, host: 'lab' }, a.id), /alias/)
  const fresh = new Tunnels(store(state), exe, () => undefined, noop)
  assert.equal(fresh.get(a.id).rule.remote, 8111)
  assert.equal(fresh.get(b.id).rule.name, 'Demo')
  assert.equal(fresh.count(), 0)
  await fresh.run(a.id, 'delete')
  assert.equal(state['routes.dev'], undefined)
  assert.equal(fresh.list().length, 1)
})
test(
  'real OpenSSH local forwarding across servers, collision handling, stop, reconnect and session boundaries',
  { timeout: 30000 },
  async (t) => {
    const root = await fs.mkdtemp(path.join(path.dirname(output), 'tunnel-'))
    const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      type: 'pkcs1',
      format: 'pem',
    })
    const endpoints = new Map()
    const servers = []
    const clients = new Set()
    const events = []
    const db = store()
    const m = new Tunnels(
      db,
      exe,
      (host) => endpoints.get(host),
      () => events.push(m.list().map((r) => r.phase)),
    )
    t.after(async () => {
      m.dispose()
      for (const c of clients) c.end()
      for (const s of servers) s.close()
      await fs.rm(path.join(root, 'known_hosts'), { force: true })
      await fs.rmdir(root)
    })
    const blocker = createServer((s) => s.destroy())
    servers.push(blocker)
    const remote = await listen(blocker)
    for (const label of ['lab', 'dev']) {
      const server = new Server({ hostKeys: [key] }, (client) => {
        clients.add(client)
        client
          .on('error', noop)
          .on('authentication', (auth) => auth.accept())
          .on('ready', () => {
            client.on('tcpip', (accept, reject, info) => {
              if (info.destIP !== addr || info.destPort !== remote) return reject()
              const stream = accept()
              stream
                .on('error', noop)
                .once('data', (data) => stream.end(Buffer.concat([Buffer.from(label), data])))
            })
          })
      })
      const port = await listen(server)
      servers.push(server)
      endpoints.set(label, {
        online: true,
        args: (...args) => [
          '-F',
          process.platform === 'win32' ? 'NUL' : '/dev/null',
          '-o',
          'StrictHostKeyChecking=accept-new',
          '-o',
          'UserKnownHostsFile=' + path.join(root, 'known_hosts'),
          '-p',
          String(port),
          ...args,
          '--',
          addr,
        ],
      })
    }
    const ready = async (id) => {
      await waitFor(
        () => !['Starting', 'Reconnecting'].includes(m.get(id).phase),
        () => JSON.stringify(m.list()),
      )
      assert.equal(m.get(id).phase, 'Running', m.get(id).error)
      return m.get(id).port
    }
    const busy = await m.save(draft('dev', remote, remote), undefined, true)
    assert.match(m.get(busy).error, /unavailable/)
    assert.equal(clients.size, 0)
    await m.run(busy, 'delete')
    const [a, b] = await Promise.all(
      ['lab', 'dev'].map((host) => m.save(draft(host, remote), undefined, true)),
    )
    const [p, q] = await Promise.all([ready(a), ready(b)])
    assert.notEqual(p, remote)
    assert.notEqual(p, q)
    assert.equal(m.count(), 2)
    assert.equal(m.count('dev'), 1)
    assert.ok(events.some((items) => items.includes('Starting')))
    const bytes = Buffer.from([0, 255, 7])
    assert.deepEqual(await echo(p), Buffer.concat([Buffer.from('lab'), bytes]))
    assert.deepEqual(await echo(q), Buffer.concat([Buffer.from('dev'), bytes]))
    await assert.rejects(m.save(draft('lab', remote), undefined, true), /already exists/)
    await m.run(b, 'restart')
    await ready(b)
    await m.run(b, 'stop')
    assert.equal(await m.preview(q), q)
    const session = endpoints.get('lab')
    session.online = false
    m.sync()
    assert.equal(m.get(a).phase, 'Reconnecting')
    session.online = true
    m.sync()
    assert.equal(await ready(a), p)
    assert.deepEqual(await echo(p), Buffer.concat([Buffer.from('lab'), bytes]))
    assert.equal(m.get(b).phase, 'Stopped')
    endpoints.delete('lab')
    m.sync()
    endpoints.set('lab', { ...session })
    m.sync()
    assert.equal(m.get(a).phase, 'Stopped')
    await waitFor(
      () => !m.count(),
      () => JSON.stringify(m.list()),
    )
    assert.equal(new Tunnels(db, exe, (h) => endpoints.get(h), noop).count(), 0)
    await m.run(b, 'start')
    await ready(b)
    await m.run(b, 'delete')
    assert.equal(m.list().length, 1)
  },
)
