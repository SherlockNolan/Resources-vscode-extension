const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const { AddressBar, Storage, addressTarget } = require('./engine.cjs')
const { DiskTopologyCollector } = require('../src/monitor/collectors/disk-topology-collector')
const { buildMonitorViewModel } = require('../src/monitor/services/monitor-view-model')

test('address bar resolves relative, home and absolute paths against only its own host', async () => {
  const current = { host: 'ssh-one', path: '/home/demo/projects' }
  const resolve = (value) => addressTarget(current, value, '/home/demo')
  assert.deepEqual(resolve('~/models'), { host: 'ssh-one', path: '/home/demo/models' })
  assert.equal(resolve('../cache').path, '/home/demo/cache')
  assert.equal(resolve('/').path, '/')
  assert.throws(() => resolve('/a\0b'))
  const local = { host: '', path: 'C:\\Users\\demo' }
  assert.equal(addressTarget(local, 'D:', 'C:\\Users\\demo').path, 'D:\\')
  assert.equal(addressTarget(local, '../lib', 'C:\\Users\\demo').path, 'C:\\Users\\lib')
  let calls = 0,
    online = true
  const bar = new AddressBar({
    get(host) {
      assert.equal(host, current.host)
      if (!online) throw Error('offline')
      return { home: '/home/demo' }
    },
    async *directory(folder) {
      assert.deepEqual(folder, current)
      calls++
      yield [
        { name: 'tools', directory: true },
        { name: 'notes.txt', directory: false },
        { name: 'tools.txt', directory: false },
        { name: '.tools', directory: false },
      ]
    },
  })
  const result = await bar.suggest(current, '~/projects/to', false)
  assert.deepEqual(
    result.choices.map((c) => c.path),
    [current.path + '/tools', current.path + '/tools.txt'],
  )
  assert.equal((await bar.suggest(current, './.t', false)).choices[0].name, '.tools')
  assert.equal((await bar.suggest(current, '', true)).total, 4)
  assert.equal(calls, 1)
  online = false
  await assert.rejects(bar.suggest(current, 'to', false), /offline/)
  assert.equal(calls, 1)
})
test('local completions navigate directories and preserve spaces and non-ASCII filenames', async (t) => {
  const dir = await fs.mkdtemp(path.resolve('.test-output', 'address-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const folder = { host: '', path: dir }
  const bar = new AddressBar(
    new Storage(() => {
      throw Error('unexpected SSH')
    }),
  )
  await fs.mkdir(path.join(dir, '模型 A'))
  await fs.writeFile(path.join(dir, '模型 A', 'run #1.txt'), 'data')
  const [entry] = (await bar.suggest(folder, '模', false)).choices
  assert.equal(entry.directory, true)
  const [child] = (await bar.suggest(folder, entry.path + '\\R', false)).choices
  assert.equal(child.name, 'run #1.txt')
  assert.equal(child.directory, false)
  assert.equal(child.path, path.join(dir, '模型 A', 'run #1.txt'))
})
test('storage capacity falls back to df when findmnt returns no sizes', async () => {
  const collector = new DiskTopologyCollector({
    getDiskConfig: () => ({}),
    fileReader: { readFile: async () => '10 9 8:1 / / rw - ext4 /dev/root rw' },
    commandRunner: {
      execFile: async (cmd) => ({
        stdout:
          cmd === 'sh'
            ? '{"filesystems":[]}'
            : 'Filesystem Type 1024-blocks Used Available Capacity Mounted on\n/dev/root ext4 10000 4000 5500 43% /',
      }),
    },
  })
  const disks = await collector.collect()
  assert.equal(disks[0].availableBytes, 5500 * 1024)
  assert.equal(disks[0].mountPath, '/')
})
test('GPU overview uses mean utilization and capacity-weighted VRAM', () => {
  const devices = [
    { nativeIndex: 0, utilizationPercent: 60, memory: { usedBytes: 100, totalBytes: 100 } },
    { nativeIndex: 1, utilizationPercent: 0, memory: { usedBytes: 0, totalBytes: 300 } },
  ].map((d) => ({ ...d, deviceKey: String(d.nativeIndex), name: 'Demo' }))
  const snapshot = {
    accelerators: {
      value: { devices, usagesByPid: new Map(), currentUserDeviceKeys: [], occupancyKnown: true },
    },
  }
  const { gpuSummary } = buildMonitorViewModel(snapshot).performance
  assert.equal(gpuSummary.averageUtil, 30)
  assert.equal(gpuSummary.memPct, 25)
  devices[0].utilizationPercent = null
  assert.equal(buildMonitorViewModel(snapshot).performance.gpuSummary.averageUtil, null)
})
