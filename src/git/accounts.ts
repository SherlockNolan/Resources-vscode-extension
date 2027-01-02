import { gitDialogs } from './dialog'
import { tr } from '../i18n'
import * as v from 'vscode'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { checkedURL, Runner, type CommandFeedback, type Login } from './runner'
import { repoKey, Repository, valid } from './repository'
import { checkPushRef, excluded } from './refFilter'
import type { Location } from '../types'
import type { Binding, Source } from './model'
import {
  compatible,
  discoverAccounts,
  githubSession,
  setupLocal,
  sourceLabel,
  sourceName,
} from './accountSources'
const authorizeText = () =>
  tr(
    'Only authorize trusted servers. Remote processes may access the token or use the forwarded SSH agent during the task. Revoke exposed tokens at the hosting provider.',
  )
const gcm: Source = { type: 'gcm', name: 'Git Credential Manager' }
const agent = (): Source => ({ type: 'agent', name: tr('Local SSH Agent') })
const server = (): Source => ({ type: 'server', name: tr('Use Git configuration on the target') })
const tokenKey = (id: string) => 'git.token.' + id
export type PushRequest = {
  url: string
  verify: () => Promise<void>
  switchAccount: boolean
  source?: string
  github?: { name: string; accountId: string }
}
export const ask = async (prompt: string, value = '', password = false) => {
  const raw = await v.window.showInputBox({ prompt, value, password, ignoreFocusOut: true })
  if (!raw?.trim()) throw new v.CancellationError()
  return raw.trim()
}
async function withCancelToken<T>(show: (token?: v.CancellationToken) => Thenable<T>, signal?: AbortSignal) {
  if (!signal) return show()
  signal.throwIfAborted()
  const source = new v.CancellationTokenSource()
  const cancel = () => source.cancel()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return await show(source.token)
  } finally {
    signal.removeEventListener('abort', cancel)
    source.dispose()
  }
}
export const pick = async (title: string, items: string[], signal?: AbortSignal) => {
  if (!items.length) throw Error(tr('No options available'))
  const item = await withCancelToken(
    (token) => v.window.showQuickPick(items, { title, ignoreFocusOut: true }, token),
    signal,
  )
  if (!item) throw new v.CancellationError()
  return item
}
export const confirm = async (title: string, detail: string, button = tr('Continue')) => {
  if ((await gitDialogs.ask({ kind: 'confirm', title, detail, buttons: [button] })) !== button)
    throw new v.CancellationError()
}
export class Accounts {
  constructor(
    private ctx: v.ExtensionContext,
    private runner: Runner,
    private endpoint: (h: string) => Promise<string>,
    private policy: (loc: Location) => string,
    private current: (loc: Location) => boolean,
  ) {}
  get tokens() {
    return this.sources.filter((s) => s.type === 'token')
  }
  get sources() {
    return this.ctx.globalState
      .get<Source[]>('git.accounts', [])
      .map((s) => (s.type === 'agent' ? { ...s, name: agent().name } : s))
  }
  async move(id: string, to: string) {
    const rows = this.sources
    const from = rows.findIndex((s) => s.id === id)
    const dest = rows.findIndex((s) => s.id === to)
    if (from < 0 || dest < 0 || from === dest) return
    rows.splice(dest, 0, rows.splice(from, 1)[0])
    await this.ctx.globalState.update('git.accounts', rows)
  }
  async add(type: string, account?: string): Promise<Source> {
    if (type === 'token') return this.saveToken()
    let source: Source
    if (type === 'github') {
      const session = await githubSession(account)
      source = { type, accountId: session.account.id, name: session.account.label }
    } else {
      const detected = await discoverAccounts()
      if (type === 'gcm' && account && detected.gcm?.includes(account)) source = { type, name: account }
      else if (type === 'agent' && detected.agent) source = agent()
      else throw Error(tr('Account unavailable. Refresh and try again.'))
    }
    const existing = this.sources.find(
      (s) =>
        s.type === type &&
        (type === 'agent' || (type === 'github' ? s.accountId === source.accountId : s.name === source.name)),
    )
    if (existing) return existing
    source.id = randomUUID()
    await this.ctx.globalState.update('git.accounts', [...this.sources, source])
    return source
  }
  private pending = Promise.resolve()
  private lastGrantWrite?: { records: Binding[]; expires: number }
  private get records() {
    return this.ctx.globalState.get<Binding[]>('git.bindings', [])
  }
  // VS Code can deliver the preceding Memento snapshot after update() resolves.
  // Never authorize from a stale snapshot or overwrite unrelated grants with it.
  private settling(scope?: string) {
    const last = this.lastGrantWrite
    if (!last || Date.now() >= last.expires) return false
    // A stale read grant must not prevent use of an unchanged push grant.
    const snapshot = (rows: Binding[]) => JSON.stringify(scope ? rows.find((b) => b.scope === scope) : rows)
    return snapshot(this.records) !== snapshot(last.records)
  }
  private async waitForBindings(scope?: string) {
    while (this.settling(scope)) await new Promise((resolve) => setTimeout(resolve, 25))
  }
  private updateBindings(update: (current: Binding[]) => Binding[]) {
    const task = this.pending.then(async () => {
      await this.waitForBindings()
      const next = update(this.records)
      await this.ctx.globalState.update('git.bindings', next)
      this.lastGrantWrite = { records: next, expires: Date.now() + 1000 }
      await this.waitForBindings()
    })
    this.pending = task.catch(() => {})
    return task
  }
  get bindings() {
    // Keep the list stable during a delayed echo. grant() separately checks live storage for this scope.
    const rows = this.settling() ? this.lastGrantWrite!.records : this.records
    return rows.map((b) => ({
      ...b,
      source:
        b.source.type === 'agent'
          ? { ...b.source, ...agent() }
          : b.source.type === 'server'
            ? server()
            : b.source,
    }))
  }
  async saveToken(id?: string): Promise<Source> {
    const old = this.tokens.find((t) => t.id === id)
    if (id && !old) throw Error(tr('Token removed'))
    const name = await ask(tr('HTTPS account username'), old?.name)
    const token = await ask(tr('Access token saved only in local secret storage'), '', true)
    const key = id || randomUUID()
    await this.ctx.secrets.store(tokenKey(key), token)
    const source: Source = { type: 'token', id: key, name }
    await this.ctx.globalState.update(
      'git.accounts',
      old ? this.sources.map((s) => (s.id === key ? source : s)) : [...this.sources, source],
    )
    await this.updateBindings((rows) => rows.filter((b) => b.source.id !== key))
    return source
  }
  async remove(id: string) {
    const source = this.sources.find((s) => s.id === id)
    if (!id || !source) return
    await confirm(
      tr('Remove this account and its repository permissions?'),
      tr('This only clears the local records in Resources.'),
    )
    if (source.type === 'token') await this.ctx.secrets.delete(tokenKey(id))
    await this.ctx.globalState.update(
      'git.accounts',
      this.sources.filter((t) => t.id !== id),
    )
    await this.updateBindings((rows) => rows.filter((b) => b.source.id !== id))
  }
  async revoke(scope: string) {
    await this.updateBindings((rows) => rows.filter((b) => b.scope !== scope))
  }
  async url(
    repo: Repository,
    remote: string,
    push = false,
    background = false,
    label = tr('Read Remote'),
    signal?: AbortSignal,
  ) {
    const all = (
      await repo.run(['remote', 'get-url', ...(push ? ['--push'] : []), '--all', valid(remote)], {
        quiet: true,
        background,
        label,
        signal,
      })
    )
      .trim()
      .split(/\r?\n/)
    if (all.length !== 1)
      throw Error(tr('This remote has multiple URLs. Configure a separate remote for each URL.'))
    checkedURL(all[0])
    return all[0]
  }
  async scope(loc: Location, remote: string, url: string, push = false) {
    return JSON.stringify([
      repoKey(loc),
      remote,
      url,
      loc.host ? await this.endpoint(loc.host) : '',
      ...(push ? ['push'] : []),
    ])
  }
  private grant(scope: string) {
    if (this.settling(scope)) return
    return this.bindings.find(
      (b) => b.scope === scope && b.approved && (b.inherited === undefined || b.inherited === this.policy(b)),
    )
  }
  private preferred(loc: Location, url: string): Source {
    const policy = this.policy(loc)
    const protocol = checkedURL(url)
    if (protocol === 'file' || policy === 'server' || (policy === 'auto' && this.current(loc)))
      return server()
    if (policy.startsWith('token:')) {
      const token = this.tokens.find((t) => t.id === policy.slice(6))
      if (protocol !== 'https' || !token)
        throw Error(tr('Choose an available HTTPS account in Accounts and Access'))
      return token
    }
    return this.sources.find((s) => compatible(s, url)) ?? (protocol === 'https' ? gcm : agent())
  }
  private get askPush() {
    return this.ctx.globalState.get<string[]>('git.askPush', [])
  }
  async describe(repo: Repository, remote: string, push = false) {
    try {
      const url = await this.url(repo, remote, push, true)
      const scope = await this.scope(repo.loc, remote, url, push && checkedURL(url) !== 'file')
      const saved = this.grant(scope)
      if (saved) return sourceName(saved.source)
      if (push && this.askPush.includes(scope)) return tr('Ask every time')
      if (push && !repo.loc.host && this.policy(repo.loc) === 'auto') return tr('Local Git credentials')
      return sourceName(this.preferred(repo.loc, url)) + ' · ' + tr('Not authorized')
    } catch {
      return tr('Select Account')
    }
  }

  async pushSources(repo: Repository, remote: string) {
    const url = await this.url(repo, remote, true)
    const accounts =
      checkedURL(url) === 'file'
        ? []
        : this.sources.flatMap((source) =>
            source.id && compatible(source, url) ? [{ id: source.id, label: sourceName(source) }] : [],
          )
    return { url, accounts }
  }

  private async addFor(url: string) {
    if (checkedURL(url) === 'ssh') {
      if ((await discoverAccounts()).agent) return this.add('agent')
      await confirm(
        tr('No SSH keys loaded'),
        tr('Load a key in the terminal, then retry.'),
        tr('Open Terminal'),
      )
      setupLocal('agent')
      throw new v.CancellationError()
    }
    if (new URL(url).origin !== 'https://github.com') return this.saveToken()
    const { github, gcm } = await discoverAccounts()
    const choice = await v.window.showQuickPick(
      [
        ...(github ?? []).map((a) => ({
          label: a.label,
          description: 'GitHub · VS Code',
          type: 'github',
          account: a.id,
        })),
        ...(gcm ?? []).map((name) => ({
          label: name,
          description: 'Git Credential Manager',
          type: 'gcm',
          account: name,
        })),
        { label: tr('Sign in with GitHub'), description: 'VS Code', type: 'github', account: undefined },
        { label: tr('Add HTTPS Token'), description: '', type: 'token', account: undefined },
      ],
      { title: tr('Add Account') },
    )
    if (!choice) throw new v.CancellationError()
    return this.add(choice.type, choice.account)
  }

  private async chooseSource(
    url: string,
    remote: string,
    push: boolean,
    local: boolean,
    signal?: AbortSignal,
  ) {
    const items: (v.QuickPickItem & { source?: Source })[] = this.sources
      .filter((s) => compatible(s, url))
      .map((source) => ({ label: source.name, description: sourceLabel(source), source }))
    if (local && push) items.push({ label: tr('Local Git credentials'), source: server() })
    items.push({ label: '$(add) ' + tr('Add Account') })
    const choice = await withCancelToken(
      (token) =>
        v.window.showQuickPick(
          items,
          {
            title: (push ? tr('Push Access') : tr('Read Access')) + ' · ' + remote,
            placeHolder: url,
            ignoreFocusOut: true,
          },
          token,
        ),
      signal,
    )
    signal?.throwIfAborted()
    if (!choice) throw new v.CancellationError()
    return choice.source ?? this.addFor(url)
  }

  async authorize(
    loc: Location,
    remote: string,
    url: string,
    select = false,
    signal?: AbortSignal,
    push = false,
  ) {
    const scope = await this.scope(loc, remote, url, push)
    await this.approve(loc, remote, url, scope, { select, push, signal })
    return scope
  }

  // A one-shot push returns its binding to the running task only. Never expose it to another task.
  private async approve(
    loc: Location,
    remote: string,
    url: string,
    scope: string,
    options: {
      select?: boolean
      push: boolean
      pushing?: boolean
      signal?: AbortSignal
      request?: PushRequest
      remember?: (binding: Binding) => void
    },
  ): Promise<Binding | undefined> {
    const { select, push, pushing, signal } = options
    const request = options.request
    const sourceId = request?.source
    const selected = sourceId
      ? this.sources.find((source) => source.id === sourceId && compatible(source, url))
      : undefined
    if (sourceId && !selected) throw Error(tr('Account unavailable. Refresh and try again.'))
    const github: Source | undefined =
      request?.github && checkedURL(url) === 'https' && new URL(url).origin === 'https://github.com'
        ? (this.sources.find((s) => s.type === 'github' && s.accountId === request.github!.accountId) ?? {
            type: 'github',
            ...request.github,
          })
        : undefined
    if (!select && !github && !selected) {
      await this.waitForBindings(scope)
      if (this.grant(scope)) return
    }
    const policy = this.policy(loc)
    if (
      !loc.host &&
      pushing &&
      !select &&
      !selected &&
      !this.askPush.includes(scope) &&
      (github || policy === 'auto')
    ) {
      return {
        ...loc,
        remote,
        url,
        scope,
        push,
        source: github ?? server(),
        approved: true,
        inherited: policy,
      }
    }
    const preferred = select || selected ? undefined : this.preferred(loc, url)
    const choose = checkedURL(url) !== 'file' && (select || (push && preferred?.type !== 'server'))
    const source =
      selected ??
      github ??
      (choose ? await this.chooseSource(url, remote, push, !loc.host, signal) : (preferred ?? server()))
    signal?.throwIfAborted()
    const title = tr('Allow this repository to use {0}?', sourceName(source))
    const detail = [
      loc.host || tr('Local'),
      loc.path,
      (push ? tr('Push Access') : tr('Read Access')) + ' · ' + remote + ' · ' + url,
      loc.host && source.type !== 'server' ? authorizeText() : '',
      this.current(loc) && source.type === 'agent'
        ? tr(
            'Remote-SSH must already expose your local agent. Resources cannot turn off forwarding for the VS Code connection.',
          )
        : '',
      push ? '' : tr('Authorization allows automatic fetch for this repository as configured.'),
    ]
      .filter(Boolean)
      .join('\n')
    const binding: Binding = {
      host: loc.host,
      path: loc.path,
      scope,
      remote,
      url,
      source,
      approved: true,
      push,
      inherited: select || selected ? undefined : policy,
    }
    const remember = tr('Allow and Remember')
    const ask = tr('Ask every time')
    const once = tr('Only this time')
    const buttons = pushing
      ? this.askPush.includes(scope)
        ? [once]
        : [once, remember, ask]
      : push && select
        ? [remember, ask]
        : [remember]
    const decision = await gitDialogs.ask({ kind: 'access', title, detail, buttons }, signal)
    if (!decision) throw new v.CancellationError()
    signal?.throwIfAborted()
    if (push && decision !== once) {
      // Avoid a redundant Memento write immediately before storing the grant.
      if (this.askPush.includes(scope) !== (decision === ask)) {
        const others = this.askPush.filter((s) => s !== scope)
        await this.ctx.globalState.update('git.askPush', decision === ask ? [...others, scope] : others)
      }
      if (decision === ask) await this.revoke(scope)
    }
    if (decision !== remember) return binding
    if (options.remember) {
      options.remember(binding)
      return binding
    }
    await this.remember(binding)
  }
  private async remember(binding: Binding) {
    await this.updateBindings((rows) => [binding, ...rows.filter((b) => b.scope !== binding.scope)])
  }
  async login(scope: string, background: boolean, signal?: AbortSignal, once?: Binding): Promise<Login> {
    if (!once && this.lastGrantWrite?.records.some((b) => b.scope === scope))
      await this.waitForBindings(scope)
    const binding = once ?? this.grant(scope)
    if (!binding || scope !== (await this.scope(binding, binding.remote, binding.url, binding.push)))
      throw Error(tr('Authorization expired'))
    signal?.throwIfAborted()
    const { source, url } = binding
    if (!compatible(source, url)) throw Error(tr('Authorization expired'))
    if (source.type === 'server') return {}
    if (source.type === 'agent') return { agent: true }
    if (source.type === 'github') {
      if (!source.accountId) throw Error(tr('Authorization expired'))
      const session = await githubSession(source.accountId, background)
      return { url, user: session.account.label, token: session.accessToken }
    }
    if (source.type === 'token') {
      const token = await this.ctx.secrets.get(tokenKey(source.id!))
      if (!token) throw Error(tr('Token removed'))
      return { url, user: source.name, token }
    }
    const input = 'url=' + url + '\n' + (source.id ? 'username=' + source.name + '\n' : '') + '\n'
    const out = await this.runner.text({ host: '', path: homedir() }, ['credential-manager', 'get'], {
      quiet: true,
      sensitive: true,
      input,
      signal,
      group: 'credentials',
      background,
      label: tr('Read Git Credential Manager'),
      write: true,
      env: { GCM_INTERACTIVE: background ? 'false' : 'true' },
    })
    const token = out.match(/^password=(.*)$/m)?.[1]
    if (!token) throw Error(tr('Choose an available HTTPS account in Accounts and Access'))
    const user = out.match(/^username=(.*)$/m)?.[1]
    if (source.id && user?.toLowerCase() !== source.name.toLowerCase())
      throw Error(tr('The selected GitHub account is unavailable.'))
    return { url, user, token }
  }
  async network(
    repo: Repository,
    op: 'fetch' | 'pull' | 'push' | 'test',
    remote: string,
    extra: string[] = [],
    background = false,
    feedback: CommandFeedback = {},
    request?: PushRequest,
  ): Promise<string | undefined> {
    const label = tr({ fetch: 'Fetch', pull: 'Pull', push: 'Push', test: 'Test Access' }[op]) + ' ' + remote
    const url = await this.url(
      repo,
      remote,
      op === 'push',
      background,
      tr('{0} · Check URL', label),
      feedback.signal,
    )
    if (request && request.url !== url)
      throw Error(tr('The authorization or remote changed. Select it again.'))
    const push = op === 'push' && checkedURL(url) !== 'file'
    const target = await this.scope(repo.loc, remote, url, push)
    if (op === 'push' && repo.state.branch === '(detached)')
      throw Error(tr('HEAD is detached. Create or switch branches first.'))
    if (background && !this.grant(target)) return
    const args =
      op === 'test'
        ? ['ls-remote', '--symref', url, 'HEAD']
        : op === 'push'
          ? pushArguments(repo, remote, extra)
          : [op, '--progress', ...extra, remote]
    if (op === 'pull' && repo.state.upstream.startsWith(remote + '/'))
      args.push(repo.state.upstream.slice(remote.length + 1))
    let pending: Binding | undefined
    const result = await repo.run(args, {
      label,
      write: op !== 'test',
      background,
      ...feedback,
      login: async (signal) => {
        const once = background
          ? undefined
          : await this.approve(repo.loc, remote, url, target, {
              push,
              pushing: push,
              signal,
              request,
              select: request?.switchAccount,
              remember: push
                ? (b) => {
                    pending = b
                  }
                : undefined,
            })
        const login = await this.login(target, background, signal, once)
        await request?.verify()
        if (checkedURL(url) !== 'file') {
          const current = await repo.run(
            ['remote', 'get-url', ...(op === 'push' ? ['--push'] : []), '--all', remote],
            {
              quiet: true,
              signal,
              group: 'credentials',
              label: tr('Verify Authorization Target'),
              background,
            },
          )
          if (
            current.trim() !== url ||
            (once
              ? once.inherited !== undefined && once.inherited !== this.policy(repo.loc)
              : !this.grant(target))
          )
            throw Error(tr('The authorization or remote changed. Select it again.'))
        }
        return login
      },
      retry: op === 'fetch' || op === 'test' ? () => this.network(repo, op, remote, extra) : undefined,
    })
    if (pending && (!pending.source.id || this.sources.some((s) => s.id === pending?.source.id)))
      await this.remember(pending)
    return result
  }
}

// Never fall back to remote.*.push or push.default, even with an upstream.
function pushArguments(repo: Repository, remote: string, extra: string[]) {
  const { branch, upstream, excludedRefs } = repo.state
  const options: string[] = []
  let dest: string | undefined
  for (const arg of extra) {
    if (arg === '-u' || arg.startsWith('--force-with-lease=')) options.push(arg)
    else if (!dest && arg.startsWith('HEAD:refs/heads/')) dest = arg.slice('HEAD:'.length)
    else throw Error(tr('Invalid name or revision'))
  }
  const target = upstream.startsWith(remote + '/') ? upstream.slice(remote.length + 1) : branch
  dest ??= 'refs/heads/' + valid(target)
  checkPushRef('refs/heads/' + branch, excludedRefs)
  checkPushRef(dest, excludedRefs)
  // An explicit branch refspec still permits implicit annotated tags via push.followTags.
  if (excluded('refs/tags/', excludedRefs) || excludedRefs?.some((ref) => ref.startsWith('refs/tags/')))
    options.push('--no-follow-tags')
  return ['push', '--progress', ...options, remote, 'HEAD:' + dest]
}
