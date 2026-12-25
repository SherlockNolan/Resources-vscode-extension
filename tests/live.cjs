const { Storage, Session, Transfers, child, digest } = require('./engine.cjs')
const assert = require('node:assert/strict')
const { randomUUID, randomBytes } = require('node:crypto')
const { once } = require('node:events')
const path = require('node:path')
const host = process.argv[2]
if (!host) throw new Error('Specify an SSH alias to run an explicit live test')
const session = new Session(host, '')
const store = new Storage((alias) => {
  assert.equal(alias, host)
  return session
})
async function live() {
  const id = 'resources-check-' + randomUUID()
  const root = { host, path: '/tmp/' + id }
  const local = { host: '', path: path.resolve('.test-output', id) }
  try {
    await session.connect()
    await session.detectCapabilities()
    session.startMonitor(1)
    console.log('Connected with system OpenSSH')
    await store.mkdir(root)
    try {
      await store.mkdir(local)
      const name = "模型 ' #001.txt"
      const file = child(root, name)
      const data = Buffer.from('Hello World 远程测试')
      await store.save(file, data, true, false)
      assert.equal(digest(await store.read(file)), digest(data))
      const signal = new AbortController().signal
      assert.equal((await store.search(root, '001', false, signal)).length, 1)
      assert.equal((await store.search(root, 'Hello', true, signal)).length, 1)
      const large = randomBytes(2 * 1024 * 1024 + 5)
      await store.save(file, large, false, true, digest(data))
      await assert.rejects(store.save(file, data, false, true, digest(data)))
      const queue = new Transfers(store, async () => 'Replace')
      async function copy(src, dest, cut) {
        const done = once(queue, 'refresh')
        queue.add([src], dest, cut)
        await done
        const task = queue.items[0]
        assert.equal(task.status, 'Completed', task.error)
      }
      await copy(file, local, false)
      assert.equal(digest(await store.read(child(local, name))), digest(large))
      await copy(child(local, name), root, true)
      assert.ok(!(await store.existing(child(local, name))))
      assert.equal(await store.hash(file, large.length), digest(large))
      console.log('SFTP create, edit, conflict, search, download, cut, checksum passed')
      if (!session.model?.processes.length) await new Promise((r) => setTimeout(r, 3500))
      const model = session.model
      assert.ok(model.processes.length)
      console.log(
        'GPUs',
        model.performance.gpus.length,
        'Driver PIDs',
        model.processes.filter((p) => p.driverOnly).length,
        'Warnings',
        session.warnings,
        'Limits',
        session.details,
      )
    } finally {
      await store.remove(root)
      if (await store.existing(local)) await store.remove(local)
    }
  } finally {
    session.dispose()
  }
}
live().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
