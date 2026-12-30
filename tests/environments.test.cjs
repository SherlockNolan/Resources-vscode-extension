const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const path = require('node:path')
const fs = require('node:fs')
const net = require('node:net')
const {
  aliasOf,
  containers,
  validTarget,
  runtimeFor,
  Session,
  Storage,
  child,
  digest,
  launch,
  addressTarget,
  forward,
} = require('./engine.cjs')
const id = 'a'.repeat(64)
const target = { kind: 'docker', name: 'dev', owner: '', context: 'default', id }
const windows = process.platform === 'win32'
const sh = windows ? path.join(process.env.ProgramFiles, 'Git/bin/bash.exe') : '/bin/sh'
test('Docker discovery reads only running containers and pins context and ID including SSH placement', async () => {
  const calls = []
  const [row] = await containers('lab', async (...args) => {
    calls.push(args)
    return calls.length === 1
      ? 'default\n'
      : JSON.stringify({ Names: 'dev', ID: id, Labels: 'devcontainer.local_folder=/repo', Image: 'image' })
  })
  assert.ok(row.dev)
  assert.deepEqual(calls[1].slice(0, 4), ['--context', 'default', 'ps', '--no-trunc'])
  assert.notEqual(aliasOf(row.target), aliasOf(target))
  assert.throws(() => runtimeFor(row.target))
  const remote = runtimeFor(row.target, { exe: 'ssh', args: ['-a'] })
  const s = remote.launch(['sh', '-c', "echo 'a b'"])
  assert.deepEqual(s.args.slice(0, -1), ['-a', '-T', '--', 'lab'])
  assert.ok(s.args.at(-1).includes(id))
  assert.equal(remote.launch(['sh'], true).args[1], '-tt')
  assert.deepEqual(runtimeFor(target).launch(['sh']).args, ['--context', 'default', 'exec', '-i', id, 'sh'])
  assert.equal(validTarget({ ...target, id: 'dev' }), false)
  assert.equal(validTarget({ ...target, context: '--other' }), false)
  assert.throws(() => launch({ host: 'dev', path: '/' }, ['fetch'], {}, { agent: true }, { runtime: remote }))
})
test('local inventory includes stopped Dev Containers without starting them or probing remote engines', async () => {
  for (const endpoint of [
    'unix:///var/run/docker.sock',
    'npipe:////./pipe/dockerDesktopLinuxEngine',
    'ssh://lab',
    'tcp://lab:2375',
    'npipe:////lab/pipe/docker',
  ]) {
    const calls = []
    const listing = containers(
      '',
      async (...args) => {
        calls.push(args)
        if (args[1] === 'show') return 'desktop-linux'
        if (args[1] === 'inspect') return endpoint
        return [
          { ID: id, Names: 'dev', Labels: 'devcontainer.config_file=devcontainer.json', State: 'exited' },
          { ID: 'b'.repeat(64), Names: 'workspace', State: 'running' },
        ]
          .map((x) => JSON.stringify(x))
          .join('\n')
      },
      true,
    )
    if (endpoint.startsWith('unix:') || endpoint.startsWith('npipe:////.')) {
      const rows = await listing
      assert.deepEqual(
        rows.map((r) => [r.target.name, r.dev, r.stopped]),
        [
          ['dev', true, true],
          ['workspace', false, false],
        ],
      )
      assert.deepEqual(calls[2].slice(0, 4), ['--context', 'desktop-linux', 'ps', '--all'])
      assert.equal(calls.length, 3)
    } else {
      await assert.rejects(listing)
      assert.equal(calls.length, 2)
    }
  }
})
test('WSL launch keeps distro, executable and arguments separate', { skip: !windows }, () => {
  const env = runtimeFor({ kind: 'wsl', name: 'Ubuntu Dev' })
  assert.deepEqual(env.launch(['git', 'status']).args, [
    '--distribution',
    'Ubuntu Dev',
    '--cd',
    '~',
    '--exec',
    'git',
    'status',
  ])
})
test(
  'Windows SSH address and Git bridge preserve paths, stdin and binary stdout',
  { skip: !windows || !fs.existsSync(sh), timeout: 20000 },
  async (t) => {
    const loc = { host: 'win', path: '/' + process.cwd().replaceAll('\\', '/') }
    assert.equal(addressTarget(loc, 'D:\\repo with spaces', loc.path).path, '/D:/repo with spaces')
    async function run(argv, input) {
      const cmd = launch(loc, argv, { input }, {}, { windows: true, exe: 'ssh', args: () => [] })
      const [exe, ...args] = cmd.args.at(-1).split(' ')
      const proc = spawn(exe, args, { windowsHide: true, timeout: 15000 })
      t.after(() => proc.kill())
      const output = []
      let err = ''
      proc.stdout.on('data', (b) => output.push(b))
      proc.stderr.on('data', (b) => (err += b))
      proc.stdin.write(cmd.input)
      const [code] = await once(proc, 'close')
      assert.equal(code, 0, err)
      return Buffer.concat(output)
    }
    const root = await run(['rev-parse', '--show-toplevel'])
    assert.equal(root.toString().trim().toLowerCase(), loc.path.slice(1).toLowerCase())
    const input = Buffer.from([0, 255, 10, 13, 0])
    const expected = require('node:child_process').execFileSync('git', ['hash-object', '--stdin'], { input })
    assert.deepEqual(await run(['hash-object', '--stdin'], input), expected)
    assert.deepEqual(await run(['ls-files', '-z', '--', 'README.md']), Buffer.from('README.md\0'))
  },
)
test(
  'portable file adapter works on a shell without an SSH daemon',
  { skip: !fs.existsSync(sh), timeout: 90000 },
  async (t) => {
    const root = fs.mkdtempSync(path.resolve('.test-output/env-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const runtime = { target, launch: (argv) => ({ exe: sh, args: argv.slice(1) }) }
    const s = new Session('Docker:local:dev', '', 'ssh', undefined, undefined, runtime, 'never')
    t.after(() => s.dispose())
    s.transport.requireLinux = false // Git Bash in the Windows test harness.
    await s.connect()
    s.sftpProgram = undefined
    // MSYS2 dd doesn't provide Linux O_NOFOLLOW. Only adapt the temporary Windows test fixture.
    if (windows) {
      const exec = s.exec.bind(s)
      s.exec = (cmd, args, options) =>
        exec(
          cmd,
          args.map((a) => a.replace('seek_bytes,nofollow', 'seek_bytes')),
          options,
        )
    }
    const storage = new Storage(() => s)
    const base = {
      host: s.host,
      path: windows ? '/' + root[0].toLowerCase() + root.slice(2).replaceAll('\\', '/') : root,
    }
    const dir = child(base, 'folder with spaces')
    await storage.mkdir(dir)
    const loc = child(dir, "a' b.bin")
    const data = Buffer.alloc(70000, 247)
    data[17] = 0
    await storage.save(loc, data, true, false)
    assert.equal((await storage.list(dir))[0].name, "a' b.bin")
    assert.deepEqual(await storage.read(loc), data)
    await storage.save(loc, Buffer.from('updated'), false, true, digest(data))
    assert.equal((await storage.read(loc)).toString(), 'updated')
    await storage.remove(loc)
    await storage.remove(dir)
  },
)
test('runtime forwarding binds only loopback and closes the listener', { timeout: 10000 }, async (t) => {
  const listener = net.createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  await new Promise((resolve) => listener.close(resolve))
  let close
  const runtime = {
    launch: (argv) => {
      assert.deepEqual(argv.slice(4, 6), ['localhost', '8000'])
      return { exe: process.execPath, args: ['-e', 'process.stdin.pipe(process.stdout)'] }
    },
  }
  await new Promise((resolve, reject) => {
    close = forward('', { runtime }, { target: 'localhost', remote: 8000 }, port, (event, detail) =>
      event === 'listening' ? resolve() : reject(Error(detail)),
    )
  })
  t.after(() => close())
  const client = net.connect(port, '127.0.0.1')
  client.write('test')
  const [body] = await once(client, 'data')
  assert.equal(body.toString(), 'test')
  client.destroy()
  await close()
  const check = net.connect(port, '127.0.0.1')
  const [error] = await once(check, 'error')
  assert.equal(error.code, 'ECONNREFUSED')
})
