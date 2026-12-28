const { test } = require('node:test')
const assert = require('node:assert/strict')
const {
  Session,
  windowsModel,
  isWindowsReply,
  processEntries,
  WindowsCollector,
  probeWindows,
  monitorSsh,
} = require('./engine.cjs')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')
const path = require('node:path')
const fs = require('node:fs/promises')
const { existsSync } = require('node:fs')
const { spawn } = require('node:child_process')

test('changing monitor history trims one session without restoring expired samples', () => {
  const first = new Session('history-a', '')
  const second = new Session('history-b', '')
  const now = Date.now()
  const points = [12, 4, 1, 0].map((minutes) => ({ t: now - minutes * 60000, values: { cpu: 20 } }))
  first.points = [...points]
  second.points = [...points]
  first.setHistoryMinutes(2)
  assert.deepEqual(first.points, points.slice(2))
  assert.deepEqual(second.points, points)
  first.setHistoryMinutes(30)
  assert.deepEqual(first.points, points.slice(2))
})

test('Windows detection only accepts Windows OS expansion, no shell side effects', () => {
  assert.equal(isWindowsReply('%OS% :OS'), false)
  assert.equal(isWindowsReply('%OS%\r\nWindows_NT\r\n'), true)
  assert.equal(isWindowsReply('Windows_NT $env:OS $OS'), true)
  assert.equal(isWindowsReply('NotWindows_NT'), false)
})
test('app groups, tree ordering, reversals of PID age and cycles', () => {
  const rows = [
    { pid: 70, ppid: 71, startTicks: '3', mem: 12, name: 'a' },
    { pid: 71, ppid: 70, startTicks: '2', mem: 5, name: 'a' },
    { pid: 72, ppid: 72, startTicks: '5', mem: 1, name: 'b' },
  ].map((r) => ({ ...r, vram: 0, gpus: [], user: 'u', processKey: r.pid + ':' + r.startTicks }))
  const run = (view, keys = []) => processEntries(rows, view, 'mem', new Set(keys))
  assert.deepEqual(
    run('tree').map((e) => [e.row.pid, e.depth]),
    [
      [71, 0],
      [70, 1],
      [72, 0],
    ],
  )
  assert.equal(run('tree', ['71:2']).length, 2)
  assert.equal(run('apps')[0].row.mem, 17)
  assert.equal(run('apps', ['app:a']).length, 4)
  assert.equal(run('list').length, 3)
  rows[0].startTicks = '2'
  assert.equal(run('tree').length, 3)
})
test('dedicated / shared memory, idle GPU process, unavailable values and sensor metadata', () => {
  const detail = {}
  const card = { name: 'NVIDIA RTX', util: 0, dedicated: 10, total: 32, shared: 1, sharedTotal: 300 }
  const model = windowsModel(
    {
      version: 1,
      cpu: 10,
      threads: 8,
      temp: null,
      sensorState: 'disabled',
      fans: null,
      total: 100,
      used: 25,
      free: 75,
      rx: 10,
      tx: 12,
      read: null,
      write: null,
      disks: [{ mount: 'C:', total: 100, free: 25 }],
      gpus: [
        { ...card, name: 'Intel', integrated: true },
        { ...card, cudaIndex: 0 },
      ],
      processes: [
        {
          name: 'demo',
          pid: 23,
          birth: 100,
          mem: 120,
          gpus: [{ idx: 1, dedicated: 10, shared: 0, util: 0 }],
        },
      ],
    },
    detail,
  )
  assert.equal(model.performance.gpus[1].cudaIndex, 0)
  assert.equal(model.performance.gpus[0].cudaIndex, null)
  assert.equal(model.performance.gpus[0].shared, true)
  assert.equal(model.performance.disks[0].pct, 75)
  assert.equal(model.performance.diskIo.totalText, '—')
  assert.equal(model.processes[0].processKey, '23:100')
  assert.equal(model.performance.gpus[1].availability, 'busy')
  assert.equal(detail.windows.sensorState, 'disabled')
  assert.throws(() => windowsModel({ version: 2 }, {}))
})
const binary = path.resolve('dist/resources-monitor.exe')
const windows = process.platform === 'win32' && existsSync(binary)
test(
  'manual local monitoring, live Argus snapshots, pause, resume, disposal and process identity',
  { skip: !windows, timeout: 35000 },
  async (t) => {
    await fs.copyFile(binary, '.test-output/resources-monitor.exe')
    const s = new Session('', '', 'local')
    t.after(() => s.dispose())
    assert.equal(s.monitoring, false)
    await s.connect()
    assert.equal(s.monitoring, false)
    const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},30000)'], { windowsHide: true })
    t.after(() => child.kill())
    s.startMonitor(1)
    await once(s, 'sample')
    await once(s, 'sample')
    assert.equal(s.details.platform, 'windows')
    assert.ok(s.model.performance.cpu.coreCount > 0)
    assert.ok(s.model.performance.disks.length)
    assert.ok(s.model.processes.length)
    const row = s.model.processes.find((p) => p.pid === child.pid)
    assert.ok(row?.startTicks)
    await assert.rejects(s.stopWindows({ ...row, startTicks: '1' }))
    assert.equal(child.exitCode, null)
    const exited = once(child, 'exit')
    await s.stopWindows(row)
    await exited
    s.toggle()
    const n = s.points.length
    await delay(1300)
    assert.equal(s.points.length, n)
    s.toggle()
    await once(s, 'sample')
    assert.ok(s.points.length > n)
    s.dispose()
    assert.equal(s.online, false)
  },
)
test(
  'Windows SSH via isolated loopback OpenSSH client and PowerShell, consent, digest cache and streaming',
  { skip: !windows, timeout: 60000 },
  async (t) => {
    const { Server, utils } = require('ssh2')
    const key = utils.generateKeyPairSync('ed25519')
    const root = await fs.mkdtemp(path.resolve('.test-output', 'win-ssh-'))
    const clients = new Set(),
      procs = new Set()
    const server = new Server({ hostKeys: [key.private] }, (client) => {
      clients.add(client)
      client.on('error', () => {}).on('close', () => clients.delete(client))
      client
        .on('authentication', (ctx) => ctx.accept())
        .on('ready', () =>
          client.on('session', (accept) => {
            accept().on('exec', (accept, reject, { command }) => {
              if (command === 'echo %OS% $env:OS $OS') {
                const stream = accept()
                stream.write('Windows_NT $env:OS $OS\r\n')
                stream.exit(0)
                stream.end()
                return
              }
              if (
                !/^powershell\.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand [A-Za-z0-9+/=]+$/.test(
                  command,
                )
              )
                return reject()
              const stream = accept()
              const [exe, ...args] = command.split(' ')
              const proc = spawn(exe, args, {
                windowsHide: true,
                env: { ...process.env, LOCALAPPDATA: root, APPDATA: root },
              })
              procs.add(proc)
              proc.stdin.on('error', () => {})
              stream.pipe(proc.stdin)
              proc.stdout.pipe(stream, { end: false })
              proc.stderr.pipe(stream.stderr, { end: false })
              stream.on('close', () => proc.stdin.end())
              proc.once('close', (code) => {
                procs.delete(proc)
                stream.exit(code ?? 1)
                stream.end()
              })
            })
          }),
        )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      for (const client of clients) client.end()
      for (const proc of procs) proc.kill()
      server.close()
      await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
    })
    const file = path.join(root, 'config')
    await fs.writeFile(
      file,
      [
        'Host win-fixture',
        ' HostName 127.0.0.1',
        ' Port ' + server.address().port,
        ' StrictHostKeyChecking accept-new',
        ' UserKnownHostsFile "' + path.join(root, 'known_hosts').replaceAll('\\', '/') + '"',
        ' IdentitiesOnly yes',
        ' IdentityFile none',
        ' IdentityAgent none',
      ].join('\n'),
    )
    const ssh = monitorSsh('win-fixture', file)
    assert.ok(await probeWindows(ssh, new AbortController().signal))
    let approvals = 0
    const collect = (allow) =>
      new Promise((resolve, reject) => {
        let count = 0
        const collector = new WindowsCollector(
          ssh,
          async () => {
            approvals++
            return allow
          },
          1,
          (frame) => {
            assert.equal(frame.version, 1)
            if (++count === 2) {
              collector.dispose()
              resolve(count)
            }
          },
          (event, error) => {
            if (event === 'cancelled') resolve(0)
            if (error) reject(error)
          },
          binary,
        )
        t.after(() => collector.dispose())
        collector.start()
      })
    assert.equal(await collect(false), 0)
    assert.equal(await collect(true), 2)
    assert.equal(await collect(true), 2)
    assert.equal(approvals, 2)
    await delay(600)
    assert.equal(procs.size, 0)
  },
)
