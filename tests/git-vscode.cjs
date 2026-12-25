const v = require('vscode')
const fs = require('node:fs/promises')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const assert = require('node:assert/strict')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
async function wait(check, label) {
  for (let n = 0; n < 200; n++) {
    if (check()) return
    await pause(100)
  }
  throw Error('Timeout ' + label)
}
exports.run = async () => {
  const target = path.resolve(__dirname, '../.test-output')
  const result = path.join(target, 'git-host-results.json')
  const log = []
  const report = async (msg) => {
    log.push(msg)
    await fs.writeFile(result, JSON.stringify(log, null, 2))
  }
  const root = await fs.mkdtemp(path.join(target, 'host-repo-'))
  const env = { ...process.env }
  for (const key of Object.keys(env))
    if (/^GIT_CONFIG_KEY_\d+$/.test(key)) env[key.replace('_KEY_', '_VALUE_')] ??= ''
  const git = (...args) =>
    execFileSync('git', args, { env, cwd: root, windowsHide: true, encoding: 'utf8' }).trim()
  try {
    const api = await v.extensions.getExtension('personal.resources').activate()
    const app = api.git
    assert.equal(api.sessions.all.size, 0)
    const command = (id, ...args) => v.commands.executeCommand('personalResources.git.' + id, ...args)
    assert.ok((await v.commands.getCommands()).includes('personalResources.git.repos.focus'))
    await command('repos.focus')
    await report('SCM view registered without SSH')
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'Resources test')
    git('config', 'user.email', 'test@example.invalid')
    git('config', 'commit.gpgsign', 'false')
    await fs.writeFile(path.join(root, 'sample.txt'), 'first\n')
    git('add', '.')
    git('commit', '-qm', 'initial')
    await fs.writeFile(path.join(root, 'sample.txt'), 'second\n')
    await command('open', v.Uri.file(root))
    await wait(() => [...app.tabs].some((t) => t.ready && t.repo), 'git webview startup')
    const r = [...app.repos.values()][0]
    await wait(
      () => app.runner.history.some((x) => x.command.startsWith('git log') && x.status === 'Succeeded'),
      'history',
    )
    await wait(
      () => app.runner.history.some((x) => x.command.startsWith('git show') && x.status === 'Succeeded'),
      'detail',
    )
    assert.equal(r.state.files[0].area, 'changes')
    const ctrl = app.scm.controllers.get(r.key)
    assert.ok(ctrl)
    const zh = /^zh(?:$|-(?:cn|sg|hans)(?:-|$))/i.test(v.env.language)
    assert.equal(ctrl.scm.inputBox.placeholder, zh ? '提交消息 (Ctrl+Enter)' : 'Commit message (Ctrl+Enter)')
    assert.equal(r.state.account, zh ? '账号' : 'Account')
    const expired = zh ? /授权已失效/ : /Authorization expired/
    const row = ctrl.groups.find((g) => g.id === 'changes').resourceStates[0]
    assert.equal(row.change.file, 'sample.txt')
    await command('stage', row)
    assert.equal(r.state.files[0].area, 'index')
    await report('Repo opened, webview fetched graph, native SCM resource staged')
    ctrl.scm.inputBox.value = 'from input box'
    await command('commit', ctrl.scm)
    assert.equal(git('log', '-1', '--format=%s'), 'from input box')
    assert.equal(r.state.files.length, 0)
    const doc = await v.workspace.openTextDocument(
      app.scm.snapshot(r, git('rev-parse', 'HEAD~1'), 'sample.txt'),
    )
    assert.equal(doc.getText().trim(), 'first')
    await report('SCM commit, shared state and resources-git snapshot')
    await command('accounts')
    await command('activities')
    await wait(() => app.activity?.visible && app.account, 'accounts / activity')
    const remote = { host: 'fake-unconnected', path: '/test/training' }
    await app.open(remote)
    await wait(() => [...app.tabs].some((t) => t.ready && t.loc.host === 'fake-unconnected'), 'offline tab')
    assert.equal(api.sessions.all.size, 0)
    const account = app.accounts
    const example = 'https://example.invalid/fake.git'
    const scope = await account.scope(r.loc, 'origin', example)
    const binding = {
      ...r.loc,
      scope,
      remote: 'origin',
      url: example,
      source: { type: 'token', id: 'test', name: 'test' },
      approved: true,
    }
    await app.ctx.secrets.store('git.token.test', 'synthetic-secret')
    await app.ctx.globalState.update('git.bindings', [binding])
    assert.equal((await account.login(scope, false)).token, 'synthetic-secret')
    await assert.rejects(
      account.login(await account.scope(r.loc, 'origin', example + '-other'), false),
      expired,
    )
    await account.revoke(scope)
    await assert.rejects(account.login(scope, false), expired)
    await app.ctx.secrets.delete('git.token.test')
    await report('Activity, accounts, SecretStorage binding and revocation, offline tab')
    const bare = path.join(root, '.git', 'offline.git')
    git('init', '-q', '--bare', '-b', 'main', bare)
    git('remote', 'add', 'origin', bare)
    await app.refresh(r)
    const url = await account.url(r, 'origin')
    const localScope = await account.scope(r.loc, 'origin', url)
    await app.ctx.globalState.update('git.bindings', [
      { ...binding, url, scope: localScope, source: { type: 'server', name: 'test-only' } },
    ])
    await app.action(r, { id: 'push' })
    assert.equal(git('--git-dir=' + bare, 'rev-parse', 'main'), git('rev-parse', 'HEAD'))
    assert.equal(r.state.upstream, 'origin/main')
    await app.action(r, { id: 'pull' })
    const snapshot = app.runner.history[0].id
    await app.autoFetch(r)
    assert.ok(
      app.runner.history.some(
        (x) =>
          x.id > snapshot &&
          x.background &&
          x.command === 'git fetch --progress origin' &&
          x.status === 'Succeeded',
      ),
    )
    await account.revoke(localScope)
    const before = app.runner.history.length
    await app.autoFetch(r)
    assert.equal(app.runner.history.length, before)
    await report('Push, pull and automatic Fetch with a temporary bare origin, revoked Fetch skipped')
    app.close(r.loc)
    const native = (await v.extensions.getExtension('vscode.git').activate()).getAPI(1)
    const second = path.join(root, '第二个 repo')
    git('init', '-q', '-b', 'main', second)
    const roots = [root, second].map((folder) => v.Uri.file(folder))
    for (const uri of roots) assert.ok(await native.openRepository(uri))
    const openNative = async (rootUri) => {
      await command('full', { rootUri })
      await wait(
        () =>
          [...app.tabs].some(
            (t) => t.repo && t.p.active && v.Uri.file(t.loc.path).toString() === rootUri.toString(),
          ),
        'open selected native repository ' + rootUri.fsPath,
      )
    }
    await openNative(roots[1])
    await openNative(roots[0])
    await openNative(roots[1])
    assert.equal(app.repos.size, 2)
    assert.equal([...app.tabs].filter((t) => t.repo).length, 2)
    assert.equal(app.scm.controllers.size, 0)
    assert.equal(api.sessions.all.size, 0)
    for (const repo of app.repos.values()) app.close(repo.loc)
    await report('Native Git roots selected independently, reusing tabs without duplicate SCM entries or SSH')
    await report('success')
  } catch (e) {
    await report(e.stack || String(e))
    throw e
  } finally {
    if (path.dirname(root) === target && path.basename(root).startsWith('host-repo-'))
      await fs.rm(root, { recursive: true, force: true, maxRetries: 5 })
  }
}
