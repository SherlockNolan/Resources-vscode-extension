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
function checkRepositoryActions(scm, repo, expected) {
  const provider = scm.controllers.get(repo.key).scm
  const commands = provider.statusBarCommands
  assert.deepEqual(
    commands.map((c) => c.command),
    expected.map((id) => 'resources.git.' + id),
  )
  for (const c of commands) assert.equal(scm.find(c.arguments[0]), repo)
  return commands.map((c) => c.title)
}
function checkRemoteSCM(scm, Repository) {
  const repo = (host) => {
    const loc = { host, path: '/sample' }
    return new Repository(loc, loc, loc, undefined)
  }
  const a = repo('offline-a')
  const b = repo('offline-b')
  const changes = []
  const subscription = scm.onDidChangeFileDecorations((uris) => changes.push(...uris.map(String)))
  const rows = (r) => scm.controllers.get(r.key).groups.flatMap((g) => g.resourceStates)
  try {
    const main = { branch: 'main', head: '1'.repeat(40), remotes: ['origin'] }
    Object.assign(a.state, main, { upstream: 'origin/main', ahead: '+0 -0' })
    Object.assign(b.state, main)
    a.state.files = [
      { area: 'index', kind: 'A', file: 'same.txt' },
      { area: 'changes', kind: 'M', file: 'same.txt' },
      { area: 'changes', kind: 'D', file: 'deleted' },
      { area: 'index', kind: 'R', file: 'renamed' },
      { area: 'index', kind: 'C', file: 'copied' },
      { area: 'changes', kind: 'T', file: 'type' },
      { area: 'conflicts', kind: 'UU', file: 'merge' },
    ]
    b.state.files = [{ area: 'changes', kind: '?', file: 'same.txt' }]
    scm.sync(a)
    scm.sync(b)
    assert.equal(scm.controllers.get(a.key).scm.label, scm.controllers.get(b.key).scm.label)
    assert.deepEqual(checkRepositoryActions(scm, a, ['switch', 'sync']), ['$(git-branch) main', '$(sync)'])
    assert.equal(checkRepositoryActions(scm, b, ['switch', 'publishBranch'])[1], '$(cloud-upload)')
    a.state.ahead = '+3 -2'
    scm.sync(a)
    assert.equal(checkRepositoryActions(scm, a, ['switch', 'sync'])[1], '$(sync) 2↓ 3↑')
    b.state.branch = '(detached)'
    scm.sync(b)
    checkRepositoryActions(scm, b, ['switch'])
    const badge = (uri) => scm.provideFileDecoration(uri)?.badge
    const file = rows(a).find((x) => x.change.file === 'same.txt').resourceUri
    const other = rows(b)[0].resourceUri
    assert.equal(file.scheme, 'resources-ssh')
    assert.notEqual(file.authority, other.authority)
    assert.equal(badge(other), 'U')
    for (const row of rows(a)) {
      assert.equal(row.decorations.iconPath, undefined)
      assert.equal(row.decorations.strikeThrough, row.change.kind === 'D')
      assert.equal(badge(row.resourceUri), ({ A: 'M', UU: '!' })[row.change.kind] ?? row.change.kind)
    }
    changes.length = 0
    scm.sync(a)
    assert.deepEqual(changes, [])
    a.state.files.splice(1, 1)
    scm.sync(a)
    assert.equal(badge(file), 'A')
    assert.deepEqual(changes, [file.toString()])
    scm.close(a)
    assert.equal(badge(file), undefined)
    assert.equal(badge(other), 'U')
  } finally {
    subscription.dispose()
    scm.close(a)
    scm.close(b)
  }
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
    const api = await v.extensions.getExtension('SherlockNolan.resources').activate()
    const app = api.git
    assert.equal(api.sessions.all.size, 0)
    const command = (id, ...args) => v.commands.executeCommand('resources.git.' + id, ...args)
    assert.ok((await v.commands.getCommands()).includes('resources.git.repos.focus'))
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
    const firstEditor = [...app.tabs].find((t) => t.p.active)
    assert.ok(firstEditor.resource && !firstEditor.pinned)
    assert.equal(firstEditor.resource.path, '/Git/' + path.basename(root))
    assert.ok(firstEditor.resource.query)
    assert.equal(app.editors.openCustomDocument(firstEditor.resource).loc.path, firstEditor.loc.path)
    await wait(
      () => v.window.tabGroups.activeTabGroup.activeTab.label === path.basename(root),
      'native Git tab title',
    )
    assert.equal(v.window.tabGroups.activeTabGroup.activeTab.isPreview, true)
    await app.togglePin(firstEditor)
    await wait(
      () => firstEditor.pinned && !v.window.tabGroups.activeTabGroup.activeTab.isPreview,
      'toolbar keep open',
    )
    assert.ok(firstEditor.p.iconPath.light.path.endsWith('/git-light-pinned.svg'))
    await report('Pin keeps the Git editor when another native preview is opened')
    const r = [...app.repos.values()][0]
    await wait(
      () => app.runner.history.some((x) => x.command.startsWith('git log') && x.status === 'Succeeded'),
      'history',
    )
    await wait(
      () => app.runner.history.some((x) => x.command.startsWith('git show') && x.status === 'Succeeded'),
      'detail',
    )
    const browseTasks = () =>
      app.runner.history.filter(
        (x) => x.path === r.loc.path && /^git (log|show|diff-tree|cat-file) /.test(x.command),
      )
    await wait(() => browseTasks().some((x) => x.command.startsWith('git cat-file blob ')), 'automatic diff')
    assert.ok(browseTasks().every((x) => x.source === 'browse'))
    const beforeRefresh = app.runner.history[0].id
    await command('refresh', { loc: r.loc })
    assert.ok(
      app.runner.history.some(
        (x) => x.id > beforeRefresh && x.path === r.loc.path && x.command.startsWith('git status ') && x.source === 'user',
      ),
    )
    await report('Automatic history, commit detail and diff are browsing activity. Manual refresh is user activity.')
    assert.equal(r.state.files[0].area, 'changes')
    const ctrl = app.scm.controllers.get(r.key)
    assert.ok(ctrl)
    const zh = /^zh(?:$|-(?:cn|sg|hans)(?:-|$))/i.test(v.env.language)
    assert.equal(
      ctrl.scm.inputBox.placeholder,
      zh ? '消息（按 {0} 提交到“main”）' : 'Message ({0} to commit on "main")',
    )
    const setting = (key, value) =>
      v.workspace.getConfiguration('git', v.Uri.file(root)).update(key, value, v.ConfigurationTarget.Global)
    const group = (id) => ctrl.groups.find((g) => g.id === id)
    assert.equal(group('changes').resourceStates[0].resourceUri.scheme, 'file')
    await setting('showCommitInput', false)
    await setting('alwaysShowStagedChangesResourceGroup', true)
    await setting('openDiffOnClick', false)
    await wait(
      () =>
        !ctrl.scm.inputBox.visible &&
        !group('index').hideWhenEmpty &&
        group('changes').resourceStates[0].command.command === 'vscode.open',
      'SCM preferences',
    )
    await setting('showCommitInput', undefined)
    await setting('alwaysShowStagedChangesResourceGroup', undefined)
    await setting('openDiffOnClick', undefined)
    await wait(
      () =>
        ctrl.scm.inputBox.visible &&
        group('index').hideWhenEmpty &&
        group('changes').resourceStates[0].command.command === 'resources.git.diff',
      'restore SCM preferences',
    )
    assert.equal(r.state.account, zh ? '账号' : 'Account')
    const expired = zh ? /授权已失效/ : /Authorization expired/
    const row = ctrl.groups.find((g) => g.id === 'changes').resourceStates[0]
    assert.equal(row.change.file, 'sample.txt')
    assert.equal(row.decorations.iconPath, undefined)
    const decoration = () => app.scm.provideFileDecoration(row.resourceUri)
    assert.equal(decoration().badge, 'M')
    assert.equal(decoration().color.id, 'gitDecoration.modifiedResourceForeground')
    assert.equal(decoration().tooltip, zh ? '已修改' : 'Modified')
    checkRepositoryActions(app.scm, r, ['switch', 'push'])
    checkRemoteSCM(app.scm, r.constructor)
    const menus = app.ctx.extension.packageJSON.contributes.menus
    for (const key of ['scm/repository', 'scm/sourceControl', 'scm/title']) {
      const full = menus[key].filter((item) => item.command === 'resources.git.full')
      assert.equal(full.length, 1)
      assert.doesNotMatch(full[0].group, /^(inline|navigation)/)
    }
    for (const id of ['switch', 'branches', 'tags', 'stashes', 'fetch', 'pull', 'push']) {
      const entry = menus['scm/repository'].find((item) => item.command === 'resources.git.' + id)
      assert.equal(entry.when, 'scmProvider == resourcesGit')
    }
    assert.equal(api.sessions.all.size, 0)
    await report('Native Git letter badges remain independent across local and simulated SSH roots')
    const workbench = [...app.tabs].find((t) => t.repo === r).p
    const diffs = () =>
      v.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.input instanceof v.TabInputTextDiff)
    assert.equal(diffs().length, 0)
    const preview = async (f, hash, base) => {
      const { original, modified } = await app.diffContents(r, f, hash, base)
      assert.equal(diffs().length, 0)
      assert.ok(workbench.active)
      return [original.trim(), modified.trim()]
    }
    const rootCommit = await r.detail(r.state.head)
    const entries = await r.tree(rootCommit.hash)
    assert.ok(entries.some((e) => e.type === 'blob' && e.name === 'sample.txt'))
    assert.equal((await r.blob(rootCommit.hash, 'sample.txt')).trim(), 'first')
    const preferences = v.workspace.getConfiguration('resources.git')
    assert.equal(preferences.get('activityHistoryThreshold'), 100)
    assert.equal(preferences.get('activityRetentionMinutes'), 10)
    await preferences.update('activityHistoryThreshold', 1, v.ConfigurationTarget.Global)
    await preferences.update('activityRetentionMinutes', 0, v.ConfigurationTarget.Global)
    await wait(() => app.runner.history.filter((x) => x.ended).length === 1, 'activity retention')
    await preferences.update('activityHistoryThreshold', undefined, v.ConfigurationTarget.Global)
    await preferences.update('activityRetentionMinutes', undefined, v.ConfigurationTarget.Global)
    await report('Git Activity retention updates without a reload')
    assert.equal(preferences.get('commitDetailsPosition'), 'bottom')
    await preferences.update('commitDetailsPosition', 'right', v.ConfigurationTarget.Global)
    assert.equal(v.workspace.getConfiguration('resources.git').get('commitDetailsPosition'), 'right')
    await preferences.update('commitDetailsPosition', undefined, v.ConfigurationTarget.Global)
    await report('Commit snapshots read the historical blob and the details position can be switched')
    assert.deepEqual(await preview(rootCommit.files[0], rootCommit.hash, rootCommit.base), ['', 'first'])
    await command('stageAll', group('changes'))
    assert.equal(r.state.files[0].area, 'index')
    await command('unstageAll', group('index'))
    assert.equal(r.state.files[0].area, 'changes')
    await command('stage', row)
    assert.equal(r.state.files[0].area, 'index')
    assert.equal(decoration().color.id, 'gitDecoration.stageModifiedResourceForeground')
    assert.deepEqual(await preview(r.state.files[0]), ['first', 'second'])
    await report('Repo opened, webview fetched graph, native SCM resource staged')
    ctrl.scm.inputBox.value = 'from input box'
    await command('commit', ctrl.scm)
    assert.equal(git('log', '-1', '--format=%s'), 'from input box')
    assert.equal(r.state.files.length, 0)
    assert.equal(decoration(), undefined)
    const doc = await v.workspace.openTextDocument(
      app.scm.snapshot(r, git('rev-parse', 'HEAD~1'), 'sample.txt'),
    )
    assert.equal(doc.getText().trim(), 'first')
    const detail = await r.detail(git('rev-parse', 'HEAD'))
    assert.deepEqual(await preview(detail.files[0], detail.hash, detail.base), ['first', 'second'])
    await report(
      'Embedded staged, initial and historical comparisons keep the repository open without diff tabs',
    )
    await fs.writeFile(path.join(root, 'sample.txt'), 'third\n')
    await app.refresh(r)
    assert.deepEqual(await preview(r.state.files[0]), ['second', 'third'])
    // The separate Source Control tree keeps its normal VS Code command.
    await command('diff', group('changes').resourceStates[0])
    await wait(() => diffs().length === 1, 'SCM diff')
    assert.equal(diffs()[0].input.modified.scheme, 'file')
    const indexDoc = await v.workspace.openTextDocument(diffs()[0].input.original)
    await app.action(r, { id: 'stage', files: [r.state.files[0]] })
    assert.equal(r.state.files[0].area, 'index')
    await wait(() => indexDoc.getText().trim() === 'third', 'open diff refreshed after staging')
    await app.action(r, { id: 'unstage', files: [r.state.files[0]] })
    await wait(() => indexDoc.getText().trim() === 'second', 'open diff refreshed after unstaging')
    await v.window.tabGroups.close(diffs(), true)
    await fs.writeFile(path.join(root, 'sample.txt'), 'second\n')
    await app.refresh(r)
    assert.equal(r.state.files.length, 0)
    await report('Native working file, repository focus, staging and unstaging after opening the diff')
    await report('SCM commit, shared state and resources-git snapshot')
    const linked = path.join(root, 'linked checkout')
    await fs.appendFile(path.join(root, '.git', 'info', 'exclude'), '\n/linked checkout/\n')
    git('worktree', 'add', '-qb', 'linked', '--', linked, 'HEAD')
    await fs.writeFile(path.join(linked, 'sample.txt'), 'linked\n')
    await app.refresh(r)
    await wait(
      () =>
        app.runner.history.some(
          (x) =>
            path.normalize(x.path).toLowerCase() === linked.toLowerCase() &&
            x.command.includes('--numstat') &&
            x.status === 'Succeeded',
        ),
      'linked worktree scan',
    )
    assert.equal(app.repos.size, 1)
    assert.equal(api.sessions.all.size, 0)
    assert.equal(r.state.files.length, 0)
    const ref = r.state.refs.find((x) => x.type === 'worktree' && x.note === 'linked')
    await assert.rejects(app.action(r, { id: 'cleanTree', ref: ref.name, hash: ref.oid, base: 'main' }))
    assert.equal((await fs.readFile(path.join(linked, 'sample.txt'), 'utf8')).trim(), 'linked')
    await report('Linked checkout scanned without extra SCM registration or SSH. Dirty cleanup refused.')
    await command('accounts')
    await command('activities')
    await wait(() => app.activity?.visible && app.account, 'accounts / activity')
    const cancelReview = new AbortController()
    const review = app.showCommandDialog(
      { kind: 'confirm', title: 'Review', detail: 'Local test', buttons: ['Confirm'] },
      cancelReview.signal,
    )
    const host = app.dialogs.get(app.activity)
    await wait(() => host.ready && host.pending.length === 1, 'Git Activity review')
    cancelReview.abort()
    assert.equal(await review, undefined)
    assert.equal(host.pending.length, 0)
    await report('Git Activity hosts command reviews and cancels without approving')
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
    checkRepositoryActions(app.scm, r, ['switch', 'publishBranch'])
    const url = await account.url(r, 'origin')
    const localScope = await account.scope(r.loc, 'origin', url)
    await app.ctx.globalState.update('git.bindings', [
      { ...binding, url, scope: localScope, source: { type: 'server', name: 'test-only' } },
    ])
    await app.action(r, { id: 'push' })
    assert.equal(git('--git-dir=' + bare, 'rev-parse', 'main'), git('rev-parse', 'HEAD'))
    assert.equal(r.state.upstream, 'origin/main')
    assert.equal(checkRepositoryActions(app.scm, r, ['switch', 'sync'])[1], '$(sync)')
    await report('SCM keeps branch selection and changes the publish action to sync after setting upstream')
    const destination = {
      remote: 'origin',
      url,
      branch: 'review/destination',
      source: '',
      local: r.state.branch,
      head: r.state.head,
    }
    await assert.rejects(
      app.action(r, { id: 'pushTo', destination: { ...destination, url: url + '-old' } }),
      /The authorization or remote changed|授权或 Remote 已变化/,
    )
    await app.action(r, { id: 'pushTo', destination })
    assert.equal(git('--git-dir=' + bare, 'rev-parse', destination.branch), git('rev-parse', 'HEAD'))
    assert.equal(r.state.upstream, 'origin/main')
    await report('Push to validates the displayed destination and pushes only to the reviewed branch')
    const remoteHead = git('--git-dir=' + bare, 'rev-parse', 'main')
    const hook = path.join(bare, 'hooks', 'pre-receive')
    await fs.writeFile(hook, '#!/bin/sh\necho "Waiting for test cancellation" >&2\nsleep 25\n', { mode: 0o755 })
    git('commit', '--allow-empty', '-qm', 'canceled push')
    await app.refresh(r)
    const stop = new AbortController()
    const phases = []
    const push = app.action(r, { id: 'push' }, {
      signal: stop.signal,
      progress: (phase) => phases.push(phase),
    })
    const rejected = assert.rejects(push)
    try {
      await wait(
        () =>
          app.runner.history.some(
            (x) => x.command.startsWith('git push ') && x.output.includes('Waiting for test cancellation'),
          ),
        'push reached the local receive hook',
      )
    } finally {
      stop.abort()
      await rejected
    }
    assert.ok(phases.includes('Running') && phases.at(-1) === 'Finished')
    assert.equal(git('--git-dir=' + bare, 'rev-parse', 'main'), remoteHead)
    await fs.unlink(hook)
    await app.action(r, { id: 'push' })
    assert.equal(git('--git-dir=' + bare, 'rev-parse', 'main'), git('rev-parse', 'HEAD'))
    await report('Canceled a running push to a local test remote, then successfully retried it')
    await assert.rejects(app.action(r, { id: 'commit' }), /No changes to commit|没有可提交的更改/)
    const gitSettings = v.workspace.getConfiguration('git', v.Uri.file(root))
    const previousSmart = gitSettings.inspect('enableSmartCommit').globalValue
    const previousScope = gitSettings.inspect('smartCommitChanges').globalValue
    await gitSettings.update('enableSmartCommit', true, v.ConfigurationTarget.Global)
    await gitSettings.update('smartCommitChanges', 'tracked', v.ConfigurationTarget.Global)
    try {
      await fs.writeFile(path.join(root, 'sample.txt'), 'smart commit\n')
      await fs.writeFile(path.join(root, 'excluded-from-smart.txt'), 'untracked\n')
      await app.refresh(r)
      assert.ok(r.state.files.every((f) => f.area === 'changes'))
      app.draft(r, 'smart commit and push')
      await setting('untrackedChanges', 'separate')
      await wait(() => group('untracked').resourceStates.length === 1, 'separate untracked')
      assert.equal(group('changes').resourceStates.length, 1)
      assert.equal(group('untracked').resourceStates[0].change.file, 'excluded-from-smart.txt')
      assert.equal(ctrl.scm.count, 2)
      await setting('countBadge', 'tracked')
      await wait(() => ctrl.scm.count === 1, 'count tracked entries')
      await setting('countBadge', 'off')
      await wait(() => ctrl.scm.count === 0, 'hide badge')
      await setting('countBadge', undefined)
      await setting('untrackedChanges', 'hidden')
      await wait(() => !group('untracked').resourceStates.length, 'hide untracked')
      assert.equal(group('changes').resourceStates.length, 1)
      assert.equal(ctrl.scm.count, 1)
      await setting('untrackedChanges', undefined)
      await wait(() => group('changes').resourceStates.length === 2, 'restore mixed changes')
      await command('commitPush', ctrl.scm)
      assert.equal(git('log', '-1', '--format=%s'), 'smart commit and push')
      assert.equal(git('--git-dir=' + bare, 'rev-parse', 'main'), git('rev-parse', 'HEAD'))
      assert.equal(git('status', '--porcelain'), '?? excluded-from-smart.txt')
      assert.equal(r.state.draft, '')
      await fs.unlink(path.join(root, 'excluded-from-smart.txt'))
    } finally {
      await gitSettings.update('enableSmartCommit', previousSmart, v.ConfigurationTarget.Global)
      await gitSettings.update('smartCommitChanges', previousScope, v.ConfigurationTarget.Global)
    }
    await report('Clean commit refused. Tracked-only Smart Commit pushed the commit and left untracked files alone.')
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
    await openNative(roots[0])
    const original = [...app.tabs].find((t) => t.p.active)
    const first = original.repo
    const activeTab = () => v.window.tabGroups.activeTabGroup.activeTab
    assert.equal(activeTab().isPreview, true)
    assert.ok(activeTab().input instanceof v.TabInputCustom)
    assert.ok(original.p.iconPath.light.path.endsWith('/git-light.svg'))
    assert.ok(original.p.iconPath.dark.path.endsWith('/git-dark.svg'))
    assert.equal(original.pinned, false)
    const tip = git('rev-parse', 'HEAD')
    await app.action(first, { id: 'checkoutCommit', hash: tip })
    assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD')
    assert.equal(git('rev-parse', 'HEAD'), tip)
    await app.action(first, { id: 'switch', ref: 'main' })
    assert.equal(git('branch', '--show-current'), 'main')
    await report('Checkout commit detaches HEAD and branch checkout reattaches it')
    assert.equal(preferences.get('autoOpenPreview'), true)
    await report('Git opens in the native preview slot')
    if (v.workspace.workspaceFolders === undefined) {
      const nestedRow = app.scm.controllers.get(first.key).groups
        .flatMap((g) => g.resourceStates)
        .find((row) => row.contextValue === 'nestedRepository')
      assert.equal(nestedRow.resourceUri.toString(), roots[1].toString())
      assert.equal(nestedRow.command.command, 'resources.git.open')
    }
    const choices = app.repositoryChoices(original.loc)
    const choice = choices.find((x) => x.label === path.basename(second))
    assert.equal(choices[0].iconPath.id, 'check')
    assert.equal(choices.filter((x) => x.loc && x.detail === first.loc.path).length, 1)
    assert.equal(choice.detail, second)
    assert.equal(choice.description, zh ? '本机' : 'Local')
    assert.ok(!choices.some((x) => x.loc?.host === remote.host))
    app.scm.input(first).value = 'original draft'
    await assert.rejects(app.switchRepository(original, remote))
    assert.equal(original.repo, first)
    app.scm.select(choice.loc)
    app.scm.select(first.loc)
    app.scm.select(choice.loc)
    await wait(() => original.repo && original.repo !== first, 'switch to native root in place')
    assert.ok(original.p.active)
    assert.equal(original.p.title, path.basename(second))
    await wait(
      () => activeTab().label === path.basename(second) && activeTab().isPreview,
      'preview title follows selection',
    )
    assert.equal([...app.tabs].filter((t) => t.repo).length, 1)
    assert.equal(original.repo.state.draft, '')
    app.scm.input(original.repo).value = 'second draft'
    await app.switchRepository(original, first.loc)
    await wait(() => original.repo === first, 'switch back')
    assert.equal(first.state.draft, 'original draft')
    assert.equal(original.p.title, path.basename(root))
    await report('Git picker finds native roots, switches in place and preserves separate drafts')
    await v.commands.executeCommand('workbench.action.keepEditor')
    await wait(() => !activeTab().isPreview, 'native Keep Open')
    assert.equal(original.pinned, false)
    assert.ok(original.p.iconPath.light.path.endsWith('/git-light.svg'))
    assert.ok(original.p.iconPath.dark.path.endsWith('/git-dark.svg'))
    await app.togglePin(original)
    assert.ok(original.p.iconPath.dark.path.endsWith('/git-dark-pinned.svg'))
    await openNative(roots[1])
    await openNative(roots[0])
    await openNative(roots[1])
    assert.equal(app.repos.size, 2)
    assert.equal([...app.tabs].filter((t) => t.repo).length, 2)
    const other = [...app.tabs].find((t) => t.p.active)
    const otherRepo = other.repo
    await app.switchRepository(other, first.loc)
    await wait(() => other.repo === first, 'switch to a repository also open in another editor')
    assert.ok(other.p.active && original.repo === first)
    await app.switchRepository(other, otherRepo.loc)
    await wait(() => other.repo === otherRepo, 'return to second root')
    assert.equal(otherRepo.state.draft, 'second draft')
    // In a folderless window Git reports both roots but hides its UI.
    assert.equal(app.scm.controllers.size, v.workspace.workspaceFolders === undefined ? 2 : 0)
    if (!v.workspace.workspaceFolders) {
      // Drive VS Code's real Repositories list instead of calling the selection callback.
      await v.commands.executeCommand('workbench.view.scm')
      const selectRow = async (repo) => {
        const provider = app.scm.controllers.get(repo.key).scm
        if (provider.selected) return
        // Native Git may also list linked checkouts. Walk the actual rows instead
        // of assuming the two Resources providers occupy both ends of the tree.
        await pause(150)
        await v.commands.executeCommand('workbench.action.focusSideBar')
        await v.commands.executeCommand('workbench.scm.repositories.focus')
        await pause(200)
        for (let i = 0; i < app.scm.controllers.size + native.repositories.length; i++) {
          await v.commands.executeCommand(i === 0 ? 'list.focusFirst' : 'list.focusDown')
          await pause(90)
          await v.commands.executeCommand('list.select')
          await pause(350)
          if (provider.selected) return
        }
        assert.ok(provider.selected, 'native SCM selection ' + provider.rootUri.fsPath)
      }
      await selectRow(first)
      original.p.reveal()
      await wait(
        () => original.p.active && activeTab()?.input?.uri?.path === original.resource.path,
        'pinned editor beside a preview',
      )
      await selectRow(otherRepo)
      const preview = () => [...app.tabs].find((t) => t.p.active && !t.pinned && t.repo)
      await wait(() => preview()?.repo === otherRepo, 'select second SCM row beside pinned Git')
      const followingTab = activeTab()
      assert.ok(followingTab.isPreview && original.pinned && original.repo === first)
      await selectRow(first)
      await wait(() => preview()?.repo === first, 'select first SCM row in place')
      assert.equal(activeTab(), followingTab)
      await report('Native Repositories selection opens a separate preview and follows in place')
    }
    assert.equal(api.sessions.all.size, 0)
    for (const repo of app.repos.values()) app.close(repo.loc)
    await report('Native Git roots selected independently, reusing tabs without duplicate SCM entries or SSH')
    await wait(() => !app.tabs.has(original) && !app.tabs.has(other), 'closing kept tabs')
    await preferences.update('autoOpenPreview', false, v.ConfigurationTarget.Global)
    await app.followRepository(first.loc, app.selection)
    assert.ok(![...app.tabs].some((t) => t.loc.path === first.loc.path))
    await preferences.update('autoOpenPreview', true, v.ConfigurationTarget.Global)
    app.scm.select(first.loc)
    await wait(
      () => [...app.tabs].some((t) => t.repo && t.loc.path === first.loc.path && !t.pinned),
      'auto preview',
    )
    const automatic = [...app.tabs].find((t) => t.repo && t.loc.path === first.loc.path)
    await wait(() => automatic.p.active, 'automatic editor active')
    const kept = activeTab()
    const document = () => app.editors.openCustomDocument(automatic.resource)
    await app.togglePin(automatic)
    await wait(() => automatic.pinned && !kept.isPreview, 'pin automatic tab')
    assert.ok(document().pinned)
    const tabCount = v.window.tabGroups.activeTabGroup.tabs.length
    const activeRepo = automatic.repo
    // A pending selection must not move us as soon as we unpin.
    app.scm.select(choice.loc)
    await app.togglePin(automatic)
    await pause(250)
    assert.equal(activeTab(), kept)
    assert.equal(kept.isPreview, false)
    assert.equal(automatic.pinned, false)
    assert.equal(document().pinned, false)
    assert.equal(automatic.repo, activeRepo)
    assert.ok(automatic.p.iconPath.light.path.endsWith('/git-light.svg'))
    assert.ok(automatic.p.iconPath.dark.path.endsWith('/git-dark.svg'))
    assert.equal(v.window.tabGroups.activeTabGroup.tabs.length, tabCount)
    await preferences.update('autoOpenPreview', false, v.ConfigurationTarget.Global)
    app.scm.select(choice.loc)
    await wait(() => automatic.repo?.loc.path === otherRepo.loc.path, 'kept Git page follows in place')
    assert.equal(activeTab(), kept)
    assert.equal(kept.isPreview, false)
    assert.equal(document().loc.path, otherRepo.loc.path)
    await app.togglePin(automatic)
    await app.followRepository(first.loc, app.selection)
    assert.equal(activeTab(), kept)
    await report('Unpin preserves the editor, native Keep Open, current repository and tab count')

    await preferences.update('autoOpenPreview', undefined, v.ConfigurationTarget.Global)
    const previewOf = (folder) =>
      [...app.tabs].find((t) => t.p.active && t.repo?.loc.path === folder && !t.pinned)
    app.scm.select(first.loc)
    await wait(() => previewOf(first.loc.path), 'SCM opens a separate preview beside pinned Git')
    const following = previewOf(first.loc.path)
    assert.ok(activeTab().isPreview && automatic.pinned && automatic.repo.loc.path === otherRepo.loc.path)
    app.scm.select(choice.loc)
    await wait(
      () => following.repo?.loc.path === otherRepo.loc.path,
      'preview follows even if destination is pinned elsewhere',
    )
    assert.ok(following.p.active && activeTab().isPreview)
    assert.equal(v.window.tabGroups.activeTabGroup.tabs.length, tabCount + 1)
    const sidebarRow = app.tree.getTreeItem({ host: '', loc: first.loc })
    await v.commands.executeCommand(sidebarRow.command.command, ...sidebarRow.command.arguments)
    await wait(() => following.repo?.loc.path === first.loc.path, 'Resources sidebar also follows in place')
    assert.ok(following.p.active && automatic.pinned)
    await report('Pinned Git stays put while the native preview follows both repository lists')

    const file = v.Uri.file(path.join(root, 'sample.txt'))
    await v.window.showTextDocument(file, { preview: true })
    await wait(() => !app.tabs.has(following), 'native file preview replaces unpinned Git')
    await v.commands.executeCommand('workbench.action.keepEditor')
    const editing = activeTab()
    await wait(() => !editing.isPreview, 'file kept open')
    app.scm.select(choice.loc)
    await wait(
      () => previewOf(otherRepo.loc.path),
      'SCM opens a preview from a file even for an already pinned repository',
    )
    assert.ok(activeTab().isPreview && automatic.pinned)
    assert.ok(v.window.tabGroups.activeTabGroup.tabs.includes(editing))
    assert.ok(v.window.tabGroups.activeTabGroup.tabs.includes(kept))

    // Close the preview's repository while a refresh is reading Git operation markers.
    const closing = previewOf(otherRepo.loc.path).repo
    const list = app.fs.list
    app.fs.list = async function (loc, ...args) {
      const entries = await list.call(this, loc, ...args)
      if (loc === closing.dir) app.close(closing.loc)
      return entries
    }
    try {
      await app.refresh(closing)
    } finally {
      app.fs.list = list
    }
    assert.ok(!app.repos.has(closing.key))
    assert.ok(!app.scm.controllers.has(closing.key))
    for (const repo of app.repos.values()) app.close(repo.loc)
    await report('File editors and hidden pinned repositories survive automatic previews')
    const profiles = api.tree.profiles
    assert.equal(profiles.opened, undefined)
    const workspace = path.join(root, 'profile')
    const project = path.join(workspace, 'project')
    const ignored = path.join(workspace, 'node_modules')
    const nested = path.join(project, 'nested')
    for (const dir of [project, ignored, nested]) git('init', '-q', '-b', 'main', dir)
    const local = (path) => ({ host: '', path })
    const registered = (folder) =>
      [...app.repos.values()].find((r) => r.loc.path.toLowerCase() === folder.toLowerCase())
    await profiles.add([local(workspace), remote])
    const initial = profiles.opened.id
    await wait(() => registered(project) && app.scm.controllers.size === 1, 'profile SCM')
    assert.equal(app.repos.size, 1)
    assert.equal(api.sessions.all.size, 0)
    await profiles.update({ discover: false })
    await wait(() => !registered(project), 'profile discovery switched off')
    await profiles.update({ discover: true })
    await wait(() => registered(project)?.state.branch && app.scm.controllers.size === 1, 'profile discovery restored')
    assert.equal(api.sessions.all.size, 0)
    const auto = registered(project)
    const provider = app.scm.controllers.get(auto.key)
    assert.ok(await native.openRepository(v.Uri.file(project)))
    await app.refresh(auto)
    if (v.workspace.workspaceFolders === undefined) {
      assert.equal(app.scm.controllers.get(auto.key), provider)
      assert.equal(app.scm.input(auto), provider.scm.inputBox)
    } else assert.equal(app.scm.controllers.size, 0)
    await profiles.create('Second profile')
    await wait(() => !registered(project), 'previous profile released')
    await profiles.select(initial)
    await wait(() => registered(project)?.state.branch, 'reopen saved profile')
    await profiles.forget([local(workspace)])
    await wait(() => !registered(project), 'removed folder released')
    await profiles.add([local(nested)])
    await wait(() => registered(nested)?.state.branch, 'added folder detected')
    await command('full', { kind: 'folder', loc: local(project) })
    const saved = [...app.tabs].find((t) => t.loc.path.toLowerCase() === project.toLowerCase())
    await wait(() => saved?.repo, 'open project manually')
    saved.p.dispose()
    await wait(() => !app.tabs.has(saved), 'closed tab')
    assert.ok(registered(project))
    assert.equal(profiles.repositories(initial).length, 1)
    app.close(local(project))
    const panel = v.window.createWebviewPanel('resources.git', 'Restored', v.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
    })
    app.bindTab(panel, local(project), '', true)
    const restored = [...app.tabs].find((t) => t.p === panel)
    await wait(() => restored.ready, 'restored tab ready')
    assert.ok(restored.waitingForProfile && !registered(project))
    await profiles.select(initial)
    await wait(() => restored.repo && !restored.waitingForProfile, 'profile restores tab and saved repo')
    await command('close', { loc: local(project) })
    assert.deepEqual(profiles.repositories(initial), [])
    assert.equal(api.sessions.all.size, 0)
    assert.ok(!registered(ignored))
    await report('Manual workspace profiles, scanning depth, exclusions, SCM visibility and offline hosts')
    await report('success')
  } catch (e) {
    await report(e.stack || String(e))
    throw e
  } finally {
    if (path.dirname(root) === target && path.basename(root).startsWith('host-repo-'))
      await fs.rm(root, { recursive: true, force: true, maxRetries: 5 })
  }
}
