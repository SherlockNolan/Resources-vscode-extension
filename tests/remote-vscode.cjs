const v = require('vscode')
const fs = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const wait = async (predicate, label) => {
  for (let i = 0; i < 160; i++) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw Error('Timeout ' + label)
}
exports.run = async () => {
  const results = path.resolve(__dirname, '../.test-output/remote-host-results.json')
  const messages = []
  const report = (msg) => {
    messages.push(msg)
    return fs.writeFile(results, JSON.stringify(messages, null, 2))
  }
  try {
    const { app, repo, uri, helperInstalls, prompts, finishInstall, nativeOpens } = await v.extensions
      .getExtension('SherlockNolan.resources')
      .activate()
    const { sessions, git, storage, provider, tree } = app
    const loc = provider.locate(uri)
    if (uri.authority.startsWith('wsl+')) assert.equal(loc.host, 'VSCode-WSL:Ubuntu-Test')
    else if (/^(dev|attached)-container\+/.test(uri.authority))
      assert.match(loc.host, /^VSCode-Container:[a-f0-9]{12}$/)
    else assert.equal(loc.host, 'Current-Test')
    assert.throws(() => provider.locate(uri.with({ authority: 'ssh-remote+other' })))
    const peer = sessions.workspace
    assert.equal(peer.uri(loc.path).toString(), uri.toString())
    assert.equal(sessions.all.size, 1)
    assert.equal(peer.info, undefined)
    assert.ok(tree.projectRoots().some((x) => x.host === loc.host && x.path === loc.path))
    assert.equal(peer.mode, process.env.RESOURCES_TEST_HELPER_MODE || 'auto')
    if (peer.mode === 'always') {
      await assert.rejects(storage.list(loc), /Remote Helper/)
    } else {
      assert.ok((await storage.list(loc)).some((x) => x.name === 'sample.txt'))
    }
    assert.equal(git.online(loc.host), false)
    await report('Current folder auto-detected. Files works before helper install and no other host opens.')
    const session = sessions.get(loc.host)
    if (peer.mode === 'auto') {
      if (peer.kind === 'ssh-remote') await wait(() => helperInstalls.length === 1, 'automatic SSH install')
      else assert.equal(helperInstalls.length, 0)
      await v.commands.executeCommand('resources.git.full', { rootUri: uri })
      await wait(() => helperInstalls.length === 1 && nativeOpens.length === 1, 'Git fallback during install')
      assert.equal(nativeOpens[0], uri.path.replace(/^\/([a-z]:\/)/i, '$1'))
      assert.equal((await storage.read({ host: loc.host, path: loc.path + '/sample.txt' })).toString(), 'hello\n')
      await git.scan(loc)
      assert.ok(git.recent.some((item) => item.loc?.host === loc.host && item.loc.path === loc.path))
      assert.ok(peer.installing)
      await report('Auto opens native Git, scans repositories and reads files during installation.')
    }
    await v.commands.executeCommand('resources.monitor', loc.host)
    await wait(() => [...app.boards].some((board) => board.host === loc.host && board.ready), 'Monitor ready')
    assert.equal(session.monitoring, false)
    assert.equal(helperInstalls.length, peer.mode === 'auto' ? 1 : 0)
    if (peer.mode === 'never') {
      assert.equal(await peer.connect(), false)
      await assert.rejects(peer.exec('whoami', []), /disabled/)
      assert.equal(session.monitoring, false)
      assert.equal(helperInstalls.length, 0)
      await report('Never keeps VS Code Files access without a helper handshake or monitor.')
      return
    }
    finishInstall()
    if (peer.mode === 'always') await v.commands.executeCommand('resources.installHelper')
    await wait(() => peer.info && session.monitoring, 'automatic helper handshake and sampling')
    if (peer.mode === 'auto') await wait(() => [...git.tabs].some((tab) => tab.repo), 'pending Git tab attached')
    await v.commands.executeCommand('resources.installHelper')
    assert.equal(helperInstalls.length, 1)
    assert.match(helperInstalls[0].path, /\/dist\/resources-remote\.vsix$/)
    assert.ok((await fs.stat(helperInstalls[0].fsPath)).size > 0)
    await report(
      'Monitor opens before helper setup. The install command uses the bundled VSIX and starts sampling.',
    )
    assert.equal(
      (await v.commands.executeCommand('_resources.remote.request', 'unknown')).error,
      'Expired workspace request',
    )
    await v.commands.executeCommand('_resources.ui.event', 'unknown', { type: 'repos', repos: [] })
    await wait(
      () => [...git.repos.values()].some((x) => x.state.branch === 'main'),
      'repository ' + JSON.stringify(git.runner.history.slice(0, 2)),
    )
    const r = [...git.repos.values()][0]
    assert.equal(r.loc.host, loc.host)
    assert.equal(git.repos.size, 1)
    assert.ok(peer.native(r.loc), JSON.stringify([peer.info.repos, r.loc]))
    assert.equal(git.scm.controllers.size, 0)
    git.scm.input(r).value = 'test draft'
    await wait(() => repo.inputBox.value === 'test draft', 'draft to native SCM')
    repo.inputBox.value = 'edited'
    await wait(() => git.scm.input(r)?.value === 'edited', 'draft from native SCM')
    await v.commands.executeCommand('resources.git.full', { rootUri: uri })
    await wait(() => [...git.tabs].some((tab) => tab.p.active && tab.ready && tab.repo === r), 'full Git')
    await report('Real Git history, native SCM entry and two-way drafts share one repository.')
    const remoteTab = [...git.tabs].find((tab) => tab.p.active && tab.repo === r)
    await git.togglePin(remoteTab)
    await wait(
      () => remoteTab.pinned && !v.window.tabGroups.activeTabGroup.activeTab.isPreview,
      'keep remote Git tab',
    )
    const secondPath = path.join(repo.rootUri.fsPath, 'second repo')
    execFileSync('git', ['clone', '-q', '--no-hardlinks', repo.rootUri.fsPath, secondPath], {
      windowsHide: true,
    })
    const second = v.Uri.file(secondPath)
    assert.ok(peer.info.canOpenRepository)
    assert.ok(!peer.native({ host: loc.host, path: second.path }))
    const scm = v.scm.createSourceControl('git', 'Second native repository', second)
    try {
      // Native SCM passes a SourceControl in the workspace extension host.
      await v.commands.executeCommand('resources.git.fullRemote', scm)
      await wait(
        () =>
          [...git.tabs].some(
            (tab) => tab.ready && tab.repo?.loc.host === loc.host && tab.loc.path === second.path,
          ),
        'Remote-SSH menu opened the selected repository',
      )
      assert.ok([...git.tabs].some((tab) => tab.repo === r))
      assert.equal(sessions.all.size, 1)
      const current = [...git.repos.values()].find((x) => x.loc.path === second.path)
      assert.ok(peer.native(current.loc))
      assert.equal(git.scm.controllers.size, 0)
      const native = (await v.extensions.getExtension('vscode.git').activate()).getAPI(1)
      const opened = native.repositories.find((x) => x.rootUri.path === second.path)
      assert.ok(opened)
      git.scm.input(current).value = 'second draft'
      await wait(() => opened.inputBox.value === 'second draft', 'new native repo draft')
      assert.equal(repo.inputBox.value, 'edited')
    } finally {
      scm.dispose()
    }
    await report('Remote SCM opens the exact selected repository through the workspace helper.')
    const fallback = { host: loc.host, path: loc.path + '/fallback' }
    execFileSync('git', ['init', '-q', path.join(repo.rootUri.fsPath, 'fallback')], { windowsHide: true })
    const request = peer.request.bind(peer)
    const requested = []
    peer.request = async (req, ...args) => {
      if (req.type !== 'openRepository') return request(req, ...args)
      requested.push(req.path)
      throw Error('Git unavailable')
    }
    try {
      const other = await git.load(fallback)
      const controller = git.scm.controllers.get(other.key)
      assert.ok(controller)
      assert.equal(controller.scm.rootUri.scheme, 'vscode-remote')
      controller.scm.inputBox.value = 'fallback draft'
      await git.refresh(other)
      await git.scm.preferNative({ loc: { ...fallback, host: 'unrelated-host' } })
      assert.deepEqual(requested, [fallback.path])
      assert.equal(git.scm.input(other).value, 'fallback draft')
      // Helpers released before active opening still advertise existing repositories.
      delete peer.info.canOpenRepository
      await git.scm.preferNative(other)
      assert.deepEqual(requested, [fallback.path])
      assert.equal(git.scm.input(r).value, 'edited')
    } finally {
      peer.info.canOpenRepository = true
      peer.request = request
    }
    await report('Unavailable Git falls back once. Other hosts never use this workspace helper.')
    const file = { ...loc, path: loc.path + '/data.bin' }
    const bytes = Buffer.alloc(150000, 0xff)
    bytes[10] = 0
    await storage.save(file, bytes, true, false)
    assert.deepEqual(await storage.read(file), bytes)
    await storage.remove(file)
    const blob = await git.runner.run(loc, ['show', 'HEAD:sample.txt'])
    assert.equal(blob.toString(), 'hello\n')
    await report('Remote directory paging, binary reads and writes, Git output passed.')
    const a = git.accounts,
      url = 'https://example.invalid/path.git'
    const scope = await a.authorize(loc, 'origin', url)
    const original = r.state.remotes
    r.state.remotes = ['origin']
    const fetch = a.network
    let attempts = 0
    a.network = async () => {
      attempts++
    }
    peer.native(r.loc).autoFetch = true
    await git.autoFetch(r)
    assert.equal(attempts, 0)
    peer.native(r.loc).autoFetch = false
    await git.autoFetch(r)
    assert.equal(attempts, 1)
    a.network = fetch
    r.state.remotes = original
    assert.equal(a.bindings[0].source.type, 'server')
    assert.equal(prompts.length, 1)
    await a.authorize(loc, 'origin', url)
    assert.equal(prompts.length, 1)
    assert.notEqual(scope, await a.scope(loc, 'origin', url, true))
    assert.notEqual(scope, await a.scope(loc, 'origin', url + '2'))
    assert.deepEqual(await a.login(scope, false), {})
    await git.changePolicy({ target: 'global', value: 'local' })
    await assert.rejects(a.login(scope, true))
    await git.changePolicy({ target: 'hosts', key: loc.host, value: 'server' })
    await a.authorize(loc, 'origin', url)
    assert.equal(a.bindings[0].source.type, 'server')
    await git.changePolicy({ target: 'repos', key: r.key, value: 'local' })
    await a.authorize(loc, 'origin', url)
    assert.equal(a.bindings[0].source.type, 'gcm')
    await git.changePolicy({ target: 'repos', key: r.key, value: 'server' })
    const pushScope = await a.authorize(loc, 'origin', url, false, undefined, true)
    assert.ok(a.bindings.some((b) => b.scope === pushScope && b.push))
    assert.notEqual(pushScope, scope)
    await report('Push scope persisted independently from the read grant.')
    assert.equal(a.bindings[0].source.type, 'server')
    await git.changePolicy({ target: 'repos', key: r.key, value: '' })
    await assert.rejects(a.login(scope, true))
    await a.authorize(loc, 'origin', url)
    assert.deepEqual(await a.login(scope, true), {})
    assert.ok(a.bindings.some((b) => b.scope === pushScope && b.push))
    await a.revoke(scope)
    await assert.rejects(a.login(scope, true))
    assert.deepEqual(await a.login(pushScope, true), {})
    await report(
      'Authorization precedence, explicit overrides, target changes, separate push and revocation passed without networking.',
    )
    await wait(() => session.model, 'monitor frame ' + session.error)
    assert.equal(session.details.local, false)
    session.toggle()
    assert.equal(session.paused, true)
    sessions.close(loc.host)
    assert.equal(session.monitoring, false)
    assert.equal(sessions.all.get(loc.host), session)
    assert.equal(sessions.all.size, 1)
    await report('Live monitor, pause and stop preserve VS Code connection.')
  } catch (e) {
    await report(String(e.stack || e))
    throw e
  }
}
