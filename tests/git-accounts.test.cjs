const test = require('node:test')
const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const { createRequire } = require('node:module')
const path = require('node:path')

// Exercise the extension's real account and network selection code without signing in or contacting a host.
const bundle = buildSync({
  stdin: {
    contents: "export * from './src/git/accounts';export * from './src/git/dialog'",
    resolveDir: process.cwd(),
  },
  external: ['vscode'],
  bundle: true,
  platform: 'node',
  write: false,
}).outputFiles[0].text
const load = createRequire(path.resolve('src/git/accounts.ts'))
const github = { type: 'github', name: 'alice', id: 'vscode', accountId: '42' }
const agent = { type: 'agent', name: 'SSH', id: 'agent' }
const token = { type: 'token', name: 'team', id: 'token' }
const gcm = { type: 'gcm', name: 'local', id: 'gcm' }
const origin = 'https://github.com/team/repo.git'

function fixture() {
  const state = new Map([['git.accounts', [github, gcm, agent, token]]])
  const choices = [],
    prompts = [],
    sessions = []
  const vscode = {
    CancellationTokenSource: class {
      controller = new AbortController()
      token = {
        onCancellationRequested: (fn) => this.controller.signal.addEventListener('abort', fn, { once: true }),
      }
      cancel() { this.controller.abort() }
      dispose() {}
    },
    authentication: {
      getAccounts: async () => [{ id: '42', label: 'alice' }],
      getSession: async (provider, scopes, options) => {
        sessions.push({ provider, scopes, options })
        return { account: options.account, accessToken: 'temporary-value' }
      },
    },
    window: {
      showQuickPick: async (items) => {
        choices.push(items.map((i) => i.source?.type ?? 'add'))
        return items[0]
      },
      showWarningMessage: async (title, options, ...buttons) => {
        prompts.push({ title, options, buttons })
        return buttons[0]
      },
    },
  }
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', bundle)(
    (id) => (id === 'vscode' ? vscode : load(id)),
    mod,
    mod.exports,
  )
  mod.exports.gitDialogs.standalone = ({ title, detail, buttons }) =>
    vscode.window.showWarningMessage(title, { detail }, ...buttons)
  const ctx = {
    globalState: { get: (k, d) => state.get(k) ?? d, update: async (k, v) => state.set(k, v) },
    secrets: { get: async () => 'user-token' },
  }
  const runner = {
    text: async (_loc, _args, options) => {
      assert.equal(options.sensitive, true)
      assert.ok(options.input.includes('\nusername=local\n'))
      return 'username=local\npassword=mock-password\n'
    },
  }
  const accounts = new mod.exports.Accounts(
    ctx,
    runner,
    async () => 'host:22',
    () => 'auto',
    () => false,
  )
  const repo = {
    loc: { path: '/repo', host: 'lab' },
    url: origin,
    state: { branch: 'main', upstream: 'origin/main' },
    async run(argv, options) {
      options.signal?.throwIfAborted()
      if (argv[0] === 'remote') return this.url
      return options.login(options.signal ?? new AbortController().signal)
    },
  }
  return { state, choices, prompts, sessions, accounts, repo, vscode }
}

test('Push filters by URL, one-shot approval stays private, GitHub tokens stay out of persisted settings', async () => {
  const { accounts, repo, choices, state, sessions } = fixture()
  const push = () => accounts.network(repo, 'push', 'origin')
  assert.equal((await push()).user, 'alice')
  assert.equal(sessions[0].options.account.id, '42')
  assert.equal(accounts.bindings.length, 0)
  assert.ok(!JSON.stringify([...state]).includes('temporary-value'))
  repo.url = 'https://github.com.example.org/team/repo'
  assert.equal((await push()).user, 'team')
  repo.url = 'git@github.com:team/repo.git'
  assert.deepEqual(await push(), { agent: true })
  assert.deepEqual(choices, [
    ['github', 'gcm', 'token', 'add'],
    ['token', 'add'],
    ['agent', 'add'],
  ])
  assert.equal(sessions.length, 1)
})

test('Canceling a push closes the account picker and leaves credentials unused', async () => {
  const { accounts, repo, vscode, sessions, prompts } = fixture()
  const controller = new AbortController()
  let opened
  const pickerOpen = new Promise((resolve) => { opened = resolve })
  vscode.window.showQuickPick = (_items, _options, token) =>
    new Promise((resolve) => {
      token.onCancellationRequested(() => resolve(undefined))
      opened()
    })
  const push = accounts.network(repo, 'push', 'origin', [], false, { signal: controller.signal })
  await pickerOpen
  controller.abort()
  await assert.rejects(push)
  assert.deepEqual(sessions, [])
  assert.deepEqual(prompts, [])
  assert.deepEqual(accounts.bindings, [])
})

test('Priority sorts compatible accounts. Named GCM grants stay separate from read access and pinned after reorder', async () => {
  const { accounts, repo, choices, vscode } = fixture()
  await accounts.move(gcm.id, github.id)
  vscode.window.showWarningMessage = async (_title, _options, ...buttons) =>
    buttons.includes('Allow and Remember') ? 'Allow and Remember' : buttons[0]
  const push = () => accounts.network(repo, 'push', 'origin')
  assert.equal((await push()).user, 'local')
  assert.equal(await accounts.network(repo, 'fetch', 'origin', [], true), undefined)
  await accounts.move(github.id, gcm.id)
  assert.equal((await push()).user, 'local')
  assert.equal(choices.length, 1)
  assert.equal((await accounts.network(repo, 'fetch', 'origin')).user, 'alice')
  assert.equal(accounts.bindings.length, 2)
  await accounts.remove(gcm.id)
  assert.equal(accounts.bindings.length, 1)
  assert.equal(accounts.tokens[0].id, 'token')
})

test('Ask every time never saves a push grant. Explicit push access restores remembered choices', async () => {
  const { accounts, repo, choices, vscode } = fixture()
  const push = () => accounts.network(repo, 'push', 'origin')
  vscode.window.showWarningMessage = async () => 'Ask every time'
  await push()
  assert.equal(await accounts.describe(repo, 'origin', true), 'Ask every time')
  vscode.window.showWarningMessage = async (_title, _options, ...buttons) => {
    assert.deepEqual(buttons, ['Only this time'])
    return buttons[0]
  }
  await push()
  assert.equal(accounts.bindings.length, 0)
  vscode.window.showWarningMessage = async () => 'Allow and Remember'
  await accounts.authorize(repo.loc, 'origin', repo.url, true, undefined, true)
  await push()
  assert.equal(choices.length, 3)
  assert.equal(accounts.bindings.length, 1)
})

test('Background GitHub access uses silent, account-bound sessions. A URL change cancels a push', async () => {
  const { accounts, repo, vscode, sessions } = fixture()
  await accounts.network(repo, 'fetch', 'origin')
  await accounts.network(repo, 'fetch', 'origin', [], true)
  assert.equal(sessions.at(-1).options.silent, true)
  vscode.authentication.getSession = async () => ({ account: { id: '99' }, accessToken: 'other-user' })
  await assert.rejects(accounts.network(repo, 'fetch', 'origin'), /unavailable/)
  await accounts.move(token.id, github.id)
  vscode.window.showWarningMessage = async () => {
    repo.url = 'https://github.com/team/other'
    return 'Only this time'
  }
  await assert.rejects(accounts.network(repo, 'push', 'origin'), /remote changed/)
})

test('a late Memento snapshot cannot reuse revoked credentials or drop an independent push grant', async () => {
  const { state, accounts, repo } = fixture()
  const scope = await accounts.authorize(repo.loc, 'origin', origin)
  const before = state.get('git.bindings')
  const push = await accounts.authorize(repo.loc, 'origin', origin, true, undefined, true)
  const current = state.get('git.bindings')
  state.set('git.bindings', before)
  assert.equal(accounts.bindings[0].scope, push)
  setTimeout(() => state.set('git.bindings', current), 55)
  const login = accounts.login(push, true)
  await accounts.revoke(scope)
  assert.equal((await login).user, 'alice')
  assert.deepEqual(accounts.bindings.map(b => b.scope), [push])
  state.set('git.bindings', current)
  await assert.rejects(accounts.login(scope, true))
  assert.equal((await accounts.login(push, true)).user, 'alice')
})
