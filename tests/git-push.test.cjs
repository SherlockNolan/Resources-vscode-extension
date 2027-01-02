const test = require('node:test')
const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const bundle = buildSync({
  stdin: {
    contents: ['dialog', 'push', 'accounts', 'runner', 'repository', 'github', 'publish', 'pushModel']
      .map((x) => "export * from './src/git/" + x + "'")
      .join(';'),
    resolveDir: process.cwd(),
  },
  platform: 'node',
  bundle: true,
  external: ['vscode'],
  write: false,
}).outputFiles[0].text
const head = 'a'.repeat(40)
const remote = 'https://github.com/org/demo.git'
const hooks = { compare: assert.fail, activity: assert.fail, clean: () => {} }
function setup() {
  const seen = [],
    requests = [],
    data = new Map()
  const user = { id: '1', label: 'maya' }
  const ui = {
    showInformationMessage: async (message) => seen.push(message),
    showWarningMessage: async (title, detail, yes) => {
      seen.push([title, detail])
      return yes
    },
    showErrorMessage: async () => undefined,
    showQuickPick: async (items) => items[0],
    showInputBox: async (params) => params.value ?? '',
  }
  const vscode = {
    window: ui,
    CancellationTokenSource: class {
      controller = new AbortController()
      token = {
        onCancellationRequested: (fn) => this.controller.signal.addEventListener('abort', fn, { once: true }),
      }
      cancel() {
        this.controller.abort()
      }
      dispose() {}
    },
    authentication: {
      getAccounts: async () => [user],
      getSession: async () => ({ account: user, accessToken: 'test-session-secret' }),
    },
    env: { openExternal: async (url) => seen.push(url) },
    Uri: { parse: (x) => x },
    CancellationError: class extends Error {},
  }
  const responses = []
  const mod = { exports: {} }
  const mock = async (url, options) => {
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.Authorization, 'Bearer test-session-secret')
    assert.ok(url.startsWith('https://api.github.com/'))
    requests.push([options.method, url.slice(22), options.body && JSON.parse(options.body)])
    const json = responses.shift()
    if (json === undefined) throw Error('Unexpected request')
    return { status: json.status || 200, ok: !json.status, json: async () => json }
  }
  new Function('require', 'module', 'exports', 'fetch', bundle)(
    (id) => (id === 'vscode' ? vscode : require(id)),
    mod,
    mod.exports,
    mock,
  )
  const { Runner, Accounts, gitDialogs } = mod.exports
  gitDialogs.standalone = ({ kind, title, detail, buttons }) =>
    (kind === 'error' ? ui.showErrorMessage : ui.showWarningMessage)(title, { detail }, ...buttons)
  const runner = new Runner(() => assert.fail('No SSH'))
  const ctx = {
    globalState: {
      get: (key, other) => data.get(key) ?? other,
      update: async (key, value) => data.set(key, value),
    },
    secrets: { get: async () => 'test-credential' },
  }
  const accounts = new Accounts(
    ctx,
    runner,
    async () => 'server',
    () => 'auto',
    () => false,
  )
  const git = [],
    logins = [],
    urls = { origin: remote }
  const repo = {
    loc: { host: '', path: '/work/demo' },
    state: { branch: 'feature/x', head, upstream: 'origin/feature/x', remotes: ['origin'], refs: [] },
    async run(args, opt = {}) {
      git.push(args)
      if (args[0] === 'rev-parse') return head + '\nrefs/heads/feature/x'
      if (args[0] === 'remote') {
        if (args[1] === 'get-url') return urls[args.at(-1)]
        if (args[1] === 'add') urls[args[2]] = args[3]
        if (args[1] === 'rename') {
          urls[args[3]] = urls[args[2]]
          delete urls[args[2]]
        }
        return Object.keys(urls).join('\n')
      }
      if (opt.login) {
        logins.push(await opt.login(new AbortController().signal))
        if (repo.failure) {
          const error = repo.failure
          repo.failure = undefined
          throw error
        }
      }
      return ''
    },
  }
  const run = (id, form, feedback) => mod.exports.pushAction(repo, accounts, { id, form }, hooks, feedback)
  return {
    ...mod.exports,
    accounts,
    runner,
    repo,
    git,
    logins,
    urls,
    run,
    seen,
    ui,
    requests,
    responses,
    data,
  }
}

test('Git reviews stay in the requesting view, serialize and reject stale, foreign or invalid replies', async () => {
  const { GitDialogHost, gitDialogs } = setup()
  const sent = [],
    other = []
  const host = (log) =>
    new GitDialogHost({
      postMessage: async (m) => {
        log.push(m)
        return true
      },
    })
  const a = host(sent),
    b = host(other)
  const ask = (view, signal) =>
    gitDialogs.run(view.present, () =>
      gitDialogs.ask(
        {
          kind: 'access',
          title: 'Confirm',
          detail: 'https://demo:secret@example.invalid/repo',
          buttons: ['Once', 'Remember'],
        },
        signal,
      ),
    )
  const ready = { type: 'ready' }
  const reply = (id, choice) => ({ type: 'gitDialogReply', id, choice })
  const first = ask(a)
  assert.equal(sent.length, 0)
  a.receive(ready)
  b.receive(ready)
  const second = ask(a),
    third = ask(b)
  assert.equal(sent.length, 1)
  assert.equal(other.length, 1)
  assert.doesNotMatch(sent[0].detail, /secret/)
  b.receive(reply(sent[0].id, 1))
  assert.equal(other.length, 1)
  a.receive(reply(sent[0].id, 0))
  assert.equal(await first, 'Once')
  assert.equal(sent[1].type, 'gitDialogClose')
  const next = sent[2].id
  a.receive(reply(sent[0].id, 1))
  a.receive(reply(next, 99))
  assert.equal(await second, undefined)
  b.dispose()
  assert.equal(await third, undefined)
  const canceled = new AbortController()
  const request = ask(a, canceled.signal)
  canceled.abort()
  await assert.rejects(request, { name: 'AbortError' })
  assert.equal(sent.at(-1).type, 'gitDialogClose')
  const stale = ask(a)
  a.receive(ready)
  assert.equal(await stale, undefined)
  const detached = new GitDialogHost({
    postMessage: async () => {
      throw Error('detached')
    },
  })
  detached.receive(ready)
  assert.equal(await ask(detached), undefined)
})

test('Queued Git credentials keep their dialog owner when another view releases a repository', async () => {
  const { runner, gitDialogs } = setup()
  const loc = { host: '', path: process.cwd() }
  let release
  const pending = new Promise((resolve) => {
    release = resolve
  })
  const owners = []
  const run = (name, login) =>
    gitDialogs.run(
      async () => {
        owners.push(name)
      },
      () => runner.run(loc, ['--version'], { login }),
    )
  const first = run('first', async () => {
    await pending
    return {}
  })
  const second = run('second', async () => {
    await gitDialogs.ask({ kind: 'access', title: 'Test', detail: '', buttons: ['Allow'] })
    return {}
  })
  release()
  await Promise.all([first, second])
  assert.deepEqual(owners, ['second'])
})

test('Push uses system Git on local Auto, verifies the exact ref and protects a lease with the expected SHA', async () => {
  const { run, repo, logins, seen, git } = setup()
  await run('push')
  assert.deepEqual(logins, [{}])
  assert.deepEqual(
    git.find((a) => a[0] === 'push'),
    ['push', '--progress', 'origin', 'HEAD:refs/heads/feature/x'],
  )
  assert.equal(seen.length, 0)
  repo.state.refs = [{ type: 'remote', name: 'origin/feature/x', oid: 'b'.repeat(40) }]
  await run('force')
  assert.ok(
    git
      .filter((a) => a[0] === 'push')
      .at(-1)
      .includes('--force-with-lease=refs/heads/feature/x:' + 'b'.repeat(40)),
  )
  assert.match(seen.at(-1)[1].detail, /github.com\/org\/demo.git/)
})
test('Cancel before choosing a push destination closes the picker without granting access', async () => {
  const { ui, run, repo, logins, git } = setup()
  repo.state.remotes.push('upstream')
  const cancel = new AbortController()
  ui.showQuickPick = (_items, _options, token) =>
    new Promise((resolve) => {
      token.onCancellationRequested(() => resolve(undefined))
      cancel.abort()
    })
  await assert.rejects(run('pushTo', undefined, { signal: cancel.signal }))
  assert.equal(cancel.signal.aborted, true)
  assert.deepEqual(logins, [])
  assert.equal(
    git.some((args) => args[0] === 'push'),
    false,
  )
})

test('Switch Account retries once after user selection and only remembers successful credentials', async () => {
  const { accounts, run, repo, logins, ui, data } = setup()
  data.set('git.accounts', [{ type: 'token', name: 'alice', id: 'alice' }])
  repo.failure = Error('fatal: Authentication failed')
  ui.showErrorMessage = async () => 'Switch Account'
  ui.showWarningMessage = async () => 'Allow and Remember'
  await run('push')
  assert.equal(logins[1].user, 'alice')
  assert.equal(accounts.bindings[0].source.id, 'alice')
  await run('push')
  assert.equal(logins[2].user, 'alice')
  assert.equal(accounts.bindings.length, 1)
  assert.ok(!JSON.stringify([...data]).includes('test-credential'))
})
test('Classifies errors, never retries uncertain writes and does not silently switch identities', async () => {
  const { rejection, run, repo, logins, ui, accounts, data } = setup()
  assert.equal(rejection('Permission to org/project.git denied to maya.'), 'permission')
  assert.equal(rejection('Permission denied (publickey).'), 'login')
  assert.equal(rejection('rejected (non-fast-forward)'), 'behind')
  assert.equal(rejection('GH013: Repository rule violations'), 'protected')
  ui.showErrorMessage = () => assert.fail()
  repo.failure = Object.assign(Error('403'), { unknown: true })
  await assert.rejects(run('push'), /403/)
  assert.equal(logins.length, 1)
  repo.loc.host = 'lab'
  repo.failure = Error('proxy disconnected')
  data.set('git.accounts', [{ type: 'token', name: 'alice', id: 'alice' }])
  ui.showWarningMessage = async () => 'Allow and Remember'
  await assert.rejects(run('push'), /proxy disconnected/)
  assert.equal(accounts.bindings.length, 0)
})
test('Create a private GitHub repository, use one approved branch ref and never expose a session to an unapproved remote', async () => {
  const { repo, run, git, logins, requests, responses, urls, data } = setup()
  repo.state.remotes = []
  repo.state.upstream = ''
  delete urls.origin
  const form = {
    name: 'work',
    branch: 'main',
    local: 'feature/x',
    private: true,
    owner: '',
    description: 'new',
    head,
    remote: 'origin',
    track: true,
    account: '1',
  }
  responses.push({ login: 'maya' }, { full_name: 'maya/work', id: 33 })
  await run('publishGithub', form)
  assert.equal(requests[1][1], '/user/repos')
  assert.deepEqual(requests[1][2], { name: 'work', private: true, description: 'new', auto_init: false })
  assert.equal(urls.origin, 'https://github.com/maya/work.git')
  assert.equal(logins[0].token, 'test-session-secret')
  assert.deepEqual(
    git.find((a) => a[0] === 'push'),
    ['push', '--progress', '-u', 'origin', 'HEAD:refs/heads/main'],
  )
  assert.ok(!JSON.stringify([git, ...data]).includes('test-session-secret'))
  await assert.rejects(run('publishGithub', form), /already exists/)
  assert.equal(requests.length, 2)
})
test('Existing fork can be reused, conflicts do not replace remotes, unrelated repos cannot be used as forks', async () => {
  const { repo, run, urls, git, responses, requests, githubSlug, ui } = setup()
  assert.equal(githubSlug('https://github.com.evil.invalid/org/demo'), undefined)
  assert.equal(githubSlug('git@github.com:org/demo.git'), 'org/demo')
  const base = { full_name: 'org/demo', id: 10 }
  const fork = { full_name: 'maya/demo', id: 20, parent: base, fork: true }
  urls.upstream = 'https://github.com/old/repo.git'
  repo.state.remotes.push('upstream')
  ui.showQuickPick = async (items) => items.find((x) => x === 'origin') || items[0]
  responses.push({ login: 'maya' }, base, fork)
  await run('fork')
  assert.equal(urls.upstream, 'https://github.com/old/repo.git')
  assert.equal(urls.origin, remote)
  assert.equal(urls.fork, 'https://github.com/maya/demo.git')
  assert.equal(
    requests.some((x) => x[0] === 'POST'),
    false,
  )
  assert.equal(git.filter((x) => x[0] === 'push').length, 1)
  responses.push({ login: 'maya' }, base, { id: 99 }, { id: 99, fork: false })
  await assert.rejects(run('fork'), /not a fork/)
  assert.equal(git.filter((x) => x[0] === 'push').length, 1)
})
test('Asynchronous fork creation, syncing and pull request target the verified parent', async () => {
  const { run, urls, seen, requests, responses, ui, data, git } = setup()
  const base = { full_name: 'org/demo', id: 10, default_branch: 'main' }
  const dest = { full_name: 'maya/demo', id: 20, parent: base, fork: true, default_branch: 'main' }
  responses.push({ login: 'maya' }, base, { status: 404 }, dest, dest)
  await run('fork')
  assert.equal(urls.upstream, remote)
  assert.equal(urls.origin, 'https://github.com/maya/demo.git')
  assert.equal(requests[3][1], '/repos/org/demo/forks')
  data.set('git.accounts', [{ type: 'github', name: 'maya', accountId: '1', id: 'linked' }])
  responses.push({ login: 'maya' }, dest, {})
  await run('syncFork')
  assert.deepEqual(
    git.find((args) => args[0] === 'fetch'),
    ['fetch', '--progress', 'origin'],
  )
  assert.equal(requests.at(-1)[1], '/repos/maya/demo/merge-upstream')
  ui.showInputBox = async (opts) => opts.value || 'title'
  responses.push({ login: 'maya' }, dest, { commit: { sha: head } }, { number: 23 })
  await run('pullRequest')
  assert.equal(requests.at(-1)[1], '/repos/org/demo/pulls')
  assert.equal(requests.at(-1)[2].head, 'maya:feature/x')
  assert.equal(seen.at(-1), 'https://github.com/org/demo/pull/23')
})
test('A changed checkout stops the push, and a rejected push never auto-pulls or forces', async () => {
  const { repo, run, logins, git, ui } = setup()
  repo.state.head = 'f'.repeat(40)
  await assert.rejects(run('push'), /Branch or commit changed/)
  assert.equal(logins.length, 0)
  repo.state.head = head
  repo.failure = Error('[rejected] feature/x -> feature/x (fetch first)')
  ui.showErrorMessage = async (title, opts, ...choices) => {
    assert.deepEqual(choices, ['Pull', 'Pull with Rebase', 'Compare', 'Show Details'])
    return undefined
  }
  await run('push')
  assert.equal(logins.length, 1)
  assert.equal(
    git.some((a) => a[0] === 'pull' || a.some((x) => x.startsWith('--force'))),
    false,
  )
})
test('Remote GitHub publication requires explicit per-host approval before the first push', async () => {
  const { repo, run, seen, logins, responses, accounts } = setup()
  repo.loc.host = 'lab'
  responses.push({ login: 'maya' }, { full_name: 'research/demo' })
  await run('publishGithub', {
    name: 'demo',
    branch: 'release',
    local: 'feature/x',
    private: false,
    owner: 'research',
    description: 'test',
    head,
    remote: 'github',
    track: false,
    account: '1',
  })
  assert.match(seen[1][1].detail, /lab[\s\S]*github.com\/research\/demo.git[\s\S]*trusted servers/)
  assert.equal(logins[0].user, 'maya')
  assert.equal(accounts.bindings.length, 0)
})
test('Canceling the publication review does not create a repository or add a remote', async () => {
  const { run, ui, responses, requests, git } = setup()
  responses.push({ login: 'maya' })
  ui.showWarningMessage = async () => undefined
  await assert.rejects(
    run('publishGithub', {
      name: 'demo',
      branch: 'release',
      local: 'feature/x',
      private: true,
      owner: 'research',
      description: '',
      head,
      remote: 'github',
      track: false,
      account: '1',
    }),
  )
  assert.equal(
    requests.some((r) => r[0] === 'POST'),
    false,
  )
  assert.equal(
    git.some((a) => a[0] === 'push' || a[1] === 'add'),
    false,
  )
})
test('excluded source and destination branches stop push before writes', async () => {
  const { repo, run, git, runner, accounts } = setup()
  try {
    repo.state.excludedRefs = ['refs/heads/feature/*']
    await assert.rejects(run('push'), /excludedRefs/)
    await assert.rejects(run('publishGithub'), /excludedRefs/)
    repo.state.excludedRefs = ['refs/heads/private']
    repo.state.upstream = 'origin/private'
    await assert.rejects(run('sync'), /excludedRefs/)
    await assert.rejects(accounts.network(repo, 'push', 'origin'), /excludedRefs/)
    assert.ok(!git.some(([op]) => ['push', 'pull'].includes(op)))
  } finally {
    runner.dispose()
  }
})
test('Real local Git publishes a new branch then pushes a commit to a temporary bare remote', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'resources-push-'))
  t.after(() => fs.rm(root, { force: true, recursive: true }))
  const { Repository, runner, accounts, pushAction } = setup()
  t.after(() => runner.dispose())
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim()
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.org')
  git('commit', '--allow-empty', '-qm', 'test')
  git('init', '--bare', '-q', '-b', 'main', '.git/bare')
  git('remote', 'add', 'origin', path.join(root, '.git/bare'))
  git('update-ref', 'refs/orca/checkpoints/session/turn', 'HEAD')
  git('config', 'remote.origin.push', 'refs/*:refs/*')
  const r = await Repository.open(runner, { host: '', path: root })
  await r.refresh()
  await pushAction(r, accounts, { id: 'push' }, hooks)
  await r.refresh()
  assert.equal(r.state.upstream, 'origin/main')
  git('commit', '--allow-empty', '-qm', 'second')
  await r.refresh()
  await pushAction(r, accounts, { id: 'push' }, hooks)
  assert.equal(git('--git-dir=.git/bare', 'rev-parse', 'main'), r.state.head)
  git('commit', '--allow-empty', '-qm', 'third')
  await r.refresh()
  await pushAction(r, accounts, { id: 'sync' }, hooks)
  assert.equal(git('--git-dir=.git/bare', 'rev-parse', 'main'), r.state.head)
  git('config', 'branch.main.pushRemote', 'origin')
  git('remote', 'add', 'mirror', path.join(root, '.git/bare'))
  await r.refresh()
  await pushAction(r, accounts, { id: 'push' }, hooks)
  assert.equal(
    runner.history.find((x) => x.command.startsWith('git push')).command,
    'git push --progress origin HEAD:refs/heads/main',
  )
  git('config', 'push.followTags', 'true')
  git('tag', '-a', 'private', '-m', 'local only')
  r.state.excludedRefs.push('refs/tags/private')
  await accounts.network(r, 'push', 'origin')
  assert.equal(git('--git-dir=.git/bare', 'for-each-ref', '--format=%(refname)'), 'refs/heads/main')
})
