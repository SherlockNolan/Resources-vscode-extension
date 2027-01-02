const { test, before } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { generateKeyPairSync } = require('node:crypto')
const { Server } = require('ssh2')
const { Session, Runner, Storage, child, sshSessionCommand } = require('./engine.cjs')

const output = path.resolve('.test-output')
const sh = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/sh'
before(async () => {
  const { buildSessionHelper } = await import('../scripts/build-session-helper.mjs')
  await buildSessionHelper(path.join(output, 'session-worker.mjs'))
})

test('the application setting defaults to Auto and explains each policy in both display languages', () => {
  const prop =
    require('../package.json').contributes.configuration.properties['resources.remote.helperMode']
  assert.deepEqual(prop.enum, ['auto', 'always', 'never'])
  assert.equal(prop.default, 'auto')
  assert.equal(prop.scope, 'application')
  for (const locale of ['package.nls.json', 'package.nls.zh-cn.json']) {
    const labels = require('../' + locale)
    for (const item of [prop.description, ...prop.enumItemLabels, ...prop.enumDescriptions])
      assert.ok(labels[item.slice(1, -1)])
  }
})

function remoteWindow(t, install) {
  const source = require('esbuild').buildSync({
    entryPoints: ['src/remote/client.ts'],
    external: ['vscode'],
    bundle: true,
    platform: 'node',
    write: false,
  }).outputFiles[0].text
  const warnings = []
  const vscode = {
    EventEmitter: class {
      fire() {}
      dispose() {}
    },
    workspace: { isTrusted: true, getConfiguration: () => ({ get: () => 'auto' }) },
    window: {
      async showWarningMessage(text) {
        warnings.push(text)
      },
    },
    commands: {
      registerCommand: () => ({ dispose() {} }),
      async executeCommand(command) {
        if (command === 'workbench.extensions.installExtension') return install()
        assert.equal(command, '_resources.remote.request')
        if (!vscode.ready) throw Error('command unavailable')
        return { value: { protocol: 1, repos: [] } }
      },
    },
  }
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', source)(
    (id) => (id === 'vscode' ? vscode : require(id)),
    mod,
    mod.exports,
  )
  const peer = new mod.exports.WorkspaceClient('lab', { authority: 'ssh-remote+lab' }, {})
  t.after(() => peer.dispose())
  return { peer, warnings, vscode }
}

test('Auto reuses an available helper and does not install again', async (t) => {
  const install = t.mock.fn()
  const { peer, warnings, vscode } = remoteWindow(t, install)
  vscode.ready = true
  assert.ok(await peer.ensureHelper())
  assert.equal(peer.fallback, false)
  assert.equal(install.mock.callCount(), 0)
  assert.deepEqual(warnings, [])
})

test('Auto reports a stalled install once, shares the VSIX command and accepts late activation', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = Promise.withResolvers()
  const install = t.mock.fn(() => pending.promise)
  const { peer, warnings, vscode } = remoteWindow(t, install)
  const setup = peer.ensureHelper()
  assert.equal(peer.ensureHelper(true), setup)
  await new Promise(setImmediate)
  assert.equal(install.mock.callCount(), 1)
  t.mock.timers.tick(30000)
  assert.equal(await setup, false)
  assert.match(warnings[0], /lab.*30 seconds.*installation/)
  assert.equal(peer.installing, false)
  assert.ok(peer.fallback)
  const retry = peer.ensureHelper(true)
  await new Promise(setImmediate)
  assert.equal(install.mock.callCount(), 1)
  vscode.ready = true
  // VS Code can signal an extension change before the install command settles.
  assert.ok(await peer.connect())
  assert.ok(await retry)
  pending.resolve()
  assert.ok(await peer.ensureHelper())
  assert.equal(peer.installError, undefined)
  assert.equal(warnings.length, 1)
})

test('Auto respects trust, surfaces installation failures and allows explicit retry', async (t) => {
  const install = t.mock.fn(async () => {
    throw Error('Disk full')
  })
  const { peer, warnings, vscode } = remoteWindow(t, install)
  vscode.workspace.isTrusted = false
  assert.equal(await peer.ensureHelper(true), false)
  assert.equal(install.mock.callCount(), 0)
  vscode.workspace.isTrusted = true
  assert.equal(await peer.ensureHelper(), false)
  assert.match(warnings[0], /lab.*Disk full/)
  await peer.ensureHelper()
  assert.equal(install.mock.callCount(), 1)
  install.mock.mockImplementation(async () => {})
  assert.equal(await peer.ensureHelper(true), false)
  assert.ok(peer.needsReload)
  assert.match(warnings[1], /command unavailable.*Reload/)
  vscode.ready = true
  assert.ok(await peer.ensureHelper(true))
  assert.equal(peer.needsReload, false)
  assert.equal(install.mock.callCount(), 2)
})

function simulated(t, mode, code) {
  const attempts = []
  const runtime = {
    target: { kind: 'wsl', name: 'fixture' },
    launch(argv) {
      attempts.push(argv[0])
      if (argv[0] === 'node') return { exe: process.execPath, args: ['-e', 'process.exit(' + code + ')'] }
      assert.deepEqual(argv, ['sh', '-s'])
      return { exe: sh, args: ['-s'] }
    },
  }
  const s = new Session('WSL:fixture', '', 'ssh', undefined, undefined, runtime, mode)
  t.after(() => s.dispose())
  const setup = s.setupTransport.bind(s)
  s.setupTransport = (useHelper) => {
    setup(useHelper)
    s.transport.requireLinux = false // Git Bash in Windows CI
  }
  s.transport.requireLinux = false
  s.detectCapabilities = async () => {}
  return { s, attempts }
}

test('Auto falls back only at bootstrap. Never skips the helper, Always requires it', async (t) => {
  for (const mode of ['auto', 'never', 'always']) {
    const { s, attempts } = simulated(t, mode, 127)
    assert.equal(attempts.length, 0)
    if (mode === 'always') {
      await assert.rejects(s.connect(), /Node\.js/)
      assert.deepEqual(attempts, ['node'])
      assert.equal(s.online, false)
    } else {
      await s.connect()
      assert.deepEqual(attempts, mode === 'auto' ? ['node', 'sh'] : ['sh'])
      assert.equal((await s.exec('printf', ['ok'])).stdout, 'ok')
    }
  }
  const { s, attempts } = simulated(t, 'auto', 255)
  await assert.rejects(s.connect())
  assert.deepEqual(attempts, ['node'])
})

test('WSL and Docker launch the same per-session helper without a VS Code host', async (t) => {
  for (const kind of ['wsl', 'docker']) {
    const launches = []
    const runtime = {
      target: { kind, name: 'fixture' },
      launch: ([exe, ...args]) => {
        launches.push(exe)
        return { exe: process.execPath, args }
      },
    }
    const s = new Session(kind + ':fixture', '', 'ssh', undefined, undefined, runtime, 'always')
    t.after(() => s.dispose())
    await s.connect(true)
    assert.equal(s.helper.ready, true)
    // The simulated runtime uses the test machine's Node, which can be Windows.
    const result = await s.helper.execFile(process.execPath, ['-e', "console.log('ok')"], {
      timeoutMilliseconds: 5000,
    })
    assert.equal(result.stdout.trim(), 'ok')
    assert.deepEqual(launches, ['node'])
    const channel = s.helper
    s.dispose()
    await channel.exitPromise
  }
})

test(
  'a direct connection shares a single helper for files, commands, cancellation and binary Git',
  { timeout: 30000 },
  async (t) => {
    const root = await fs.mkdtemp(path.join(output, 'helper-'))
    const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      type: 'pkcs1',
      format: 'pem',
    })
    const clients = new Set()
    const commands = []
    const server = new Server({ hostKeys: [key] }, (client) => {
      clients.add(client)
      client
        .on('close', () => clients.delete(client))
        .on('error', () => {})
        .on('authentication', (a) => a.accept())
        .on('ready', () => {
          client.on('session', (accept) => {
            accept().on('exec', (open, reject, { command }) => {
              commands.push(command)
              if (command !== sshSessionCommand) return reject()
              const stream = open()
              const proc = spawn(process.execPath, ['-e', command.slice('node -e "'.length, -1)], {
                cwd: root,
                windowsHide: true,
              })
              proc.stdout.pipe(stream, { end: false })
              proc.stderr.pipe(stream.stderr, { end: false })
              stream.on('error', () => {}).pipe(proc.stdin)
              proc.stdin.on('error', () => {})
              stream.on('close', () => proc.stdin.end())
              proc.on('close', (code) => {
                if (!stream.destroyed) {
                  stream.exit(code ?? 1)
                  stream.end()
                }
              })
            })
          })
        })
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const config = path.join(root, 'config')
    const s = new Session('helper-loopback', config)
    const runner = new Runner(() => ({ helper: s.helper }))
    t.after(async () => {
      runner.dispose()
      s.dispose()
      for (const c of clients) c.end()
      server.close()
      await fs.rm(root, { recursive: true, force: true, maxRetries: 5 })
    })
    await fs.writeFile(
      config,
      [
        'Host helper-loopback',
        '  HostName 127.0.0.1',
        '  Port ' + server.address().port,
        '  User fixture',
        '  StrictHostKeyChecking accept-new',
        '  UserKnownHostsFile "' + path.join(root, 'known_hosts').replaceAll('\\', '/') + '"',
      ].join('\n') + '\n',
    )
    await s.connect(true)
    assert.equal(s.helper.ready, true)
    assert.equal(s.helperMode, 'auto')
    const loc = { host: s.host, path: process.platform === 'win32' ? '/' + root.replaceAll('\\', '/') : root }
    const storage = new Storage(() => s)
    const dir = child(loc, "folder ' with spaces")
    const file = child(dir, '测试.bin')
    await storage.mkdir(dir)
    const binary = Buffer.alloc(160000, 0xff)
    binary[7] = 0
    await storage.save(file, binary, true, false)
    assert.deepEqual(await storage.read(file), binary)
    assert.equal((await storage.list(dir))[0].name, '测试.bin')
    const ctrl = new AbortController()
    const pending = s.helper.execFile(process.execPath, ['-e', 'setTimeout(()=>{},20000)'], {
      signal: ctrl.signal,
      timeoutMilliseconds: 25000,
    })
    const echo = s.helper.execFile(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], {
      input: 'a\0b',
      timeoutMilliseconds: 5000,
    })
    ctrl.abort()
    await assert.rejects(pending)
    assert.equal((await echo).stdout, 'a\0b')
    const expected = execFileSync('git', ['hash-object', '--stdin'], { input: binary, windowsHide: true })
    assert.deepEqual(
      await runner.run(loc, ['hash-object', '--', path.basename(dir.path) + '/测试.bin']),
      expected,
    )
    await storage.remove(file)
    await storage.remove(dir)
    assert.equal(commands.length, 1)
    const session = s.helper
    const inFlight = session.execFile(process.execPath, ['-e', 'setTimeout(()=>{},20000)'], {
      timeoutMilliseconds: 25000,
    })
    const request = session.request.bind(session)
    let writes = 0
    session.request = (job, ...args) => {
      const result = request(job, ...args)
      if (job.type === 'git') {
        writes++
        // Lose the transport after dispatch, before the caller receives Git's exit status.
        session.close(new Error('simulated connection loss'))
      }
      return result
    }
    await Promise.all([
      assert.rejects(inFlight, /connection loss/),
      assert.rejects(runner.run(loc, ['init', '--quiet'], { write: true }), /connection loss/),
    ])
    assert.equal(runner.history[0].status, 'Result unknown')
    assert.equal(s.online, false)
    await session.exitPromise
    assert.equal(commands.length, 1)
    await s.transport.retryNow()
    assert.equal(s.online, true)
    assert.equal(commands.length, 2)
    assert.equal(writes, 1)
    const replacement = s.helper
    s.dispose()
    await replacement.exitPromise
  },
)
