import { tr } from '../i18n'
import * as v from 'vscode'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { checkedURL, Runner, type Login } from './runner'
import { repoKey, Repository, valid } from './repository'
import type { Location } from '../types'
import type { Binding, Source } from './model'
const authorizeText = () =>
  tr(
    'Only authorize trusted servers. Remote processes may access the token or use the forwarded SSH agent during the task. Revoke exposed tokens at the hosting provider.',
  )
const gcm: Source = { type: 'gcm', name: 'Git Credential Manager' }
const agent = (): Source => ({ type: 'agent', name: tr('Local SSH Agent') })
const server = (): Source => ({ type: 'server', name: tr('Use Git configuration on the target') })
const tokenKey = (id: string) => 'git.token.' + id
export const ask = async (prompt: string, value = '', password = false) => {
  const raw = await v.window.showInputBox({ prompt, value, password, ignoreFocusOut: true })
  if (!raw?.trim()) throw new v.CancellationError()
  return raw.trim()
}
export const pick = async (title: string, items: string[]) => {
  if (!items.length) throw Error(tr('No options available'))
  const item = await v.window.showQuickPick(items, { title, ignoreFocusOut: true })
  if (!item) throw new v.CancellationError()
  return item
}
export const confirm = async (title: string, detail: string, button = tr('Continue')) => {
  if (!(await v.window.showWarningMessage(title, { modal: true, detail }, button)))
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
    return this.ctx.globalState.get<Source[]>('git.accounts', [])
  }
  get sources() {
    return [gcm, agent(), ...this.tokens, server()]
  }
  get bindings() {
    return this.ctx.globalState.get<Binding[]>('git.bindings', []).map((b) => ({
      ...b,
      source: b.source.type === 'agent' ? agent() : b.source.type === 'server' ? server() : b.source,
    }))
  }
  async saveToken(id?: string) {
    const old = this.tokens.find((t) => t.id === id)
    const name = await ask(tr('HTTPS account username'), old?.name)
    const token = await ask(tr('Access token saved only in local secret storage'), '', true)
    const key = id || randomUUID()
    await this.ctx.secrets.store(tokenKey(key), token)
    await this.ctx.globalState.update('git.accounts', [
      ...this.tokens.filter((t) => t.id !== key),
      { type: 'token', id: key, name },
    ])
    await this.ctx.globalState.update(
      'git.bindings',
      this.bindings.filter((b) => b.source.id !== key),
    )
  }
  async remove(id: string) {
    if (!id || !this.tokens.some((t) => t.id === id)) return
    await confirm(
      tr('Remove this account and its repository permissions?'),
      tr('This only clears the local records in Resources.'),
    )
    await this.ctx.secrets.delete(tokenKey(id))
    await this.ctx.globalState.update(
      'git.accounts',
      this.tokens.filter((t) => t.id !== id),
    )
    await this.ctx.globalState.update(
      'git.bindings',
      this.bindings.filter((b) => b.source.id !== id),
    )
  }
  async revoke(scope: string) {
    await this.ctx.globalState.update(
      'git.bindings',
      this.bindings.filter((b) => b.scope !== scope),
    )
  }
  async url(repo: Repository, remote: string, push = false, background = false, label = tr('Read Remote')) {
    const all = (
      await repo.run(['remote', 'get-url', ...(push ? ['--push'] : []), '--all', valid(remote)], {
        quiet: true,
        background,
        label,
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
    return this.bindings.find(
      (b) => b.scope === scope && b.approved && (b.inherited === undefined || b.inherited === this.policy(b)),
    )
  }
  private preferred(loc: Location, protocol: ReturnType<typeof checkedURL>): Source {
    const policy = this.policy(loc)
    if (protocol === 'file' || policy === 'server' || (policy === 'auto' && this.current(loc)))
      return server()
    if (policy.startsWith('token:')) {
      const token = this.tokens.find((t) => t.id === policy.slice(6))
      if (protocol !== 'https' || !token)
        throw Error(tr('Choose an available HTTPS account in Accounts and Access'))
      return token
    }
    return protocol === 'https' ? gcm : agent()
  }
  async describe(repo: Repository, remote: string, push = false) {
    try {
      const url = await this.url(repo, remote, push, true)
      const saved = this.grant(await this.scope(repo.loc, remote, url, push && checkedURL(url) !== 'file'))
      if (saved) return saved.source.name
      return this.preferred(repo.loc, checkedURL(url)).name + ' · ' + tr('Not authorized')
    } catch {
      return tr('Select Account')
    }
  }
  async authorize(
    loc: Location,
    remote: string,
    url: string,
    select = false,
    signal?: AbortSignal,
    push = false,
  ) {
    const protocol = checkedURL(url),
      scope = await this.scope(loc, remote, url, push)
    const previous = this.grant(scope)
    const inherited = this.policy(loc)
    let source = previous?.source ?? (select ? server() : this.preferred(loc, protocol))
    if (select) {
      const options = this.sources.filter(
        (x) =>
          x.type === 'server' ||
          (protocol === 'ssh'
            ? x.type === 'agent'
            : protocol === 'https' && ['token', 'gcm'].includes(x.type)),
      )
      const choice = await v.window.showQuickPick(
        options.map((item) => ({
          label: item.name,
          description: item.type === 'token' ? 'HTTPS · ' + item.id!.slice(0, 6) : undefined,
          item,
        })),
        { title: tr('Select an account for {0}', remote) },
      )
      if (!choice) throw new v.CancellationError()
      source = choice.item
    }
    if (select || !previous) {
      await confirm(
        tr('Allow this repository to use {0}?', source.name),
        [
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
          .join('\n'),
        tr('Allow and Remember'),
      )
      signal?.throwIfAborted()
      const binding: Binding = {
        host: loc.host,
        path: loc.path,
        scope,
        remote,
        url,
        source,
        approved: true,
        push,
        inherited: select ? undefined : inherited,
      }
      await this.ctx.globalState.update('git.bindings', [
        binding,
        ...this.bindings.filter((b) => b.scope !== scope),
      ])
    }
    return scope
  }
  async login(scope: string, background: boolean, signal?: AbortSignal): Promise<Login> {
    const binding = this.grant(scope)
    if (!binding || scope !== (await this.scope(binding, binding.remote, binding.url, binding.push)))
      throw Error(tr('Authorization expired'))
    signal?.throwIfAborted()
    const { source, url } = binding
    if (source.type === 'server') return {}
    if (source.type === 'agent') return { agent: true }
    if (source.type === 'token') {
      const token = await this.ctx.secrets.get(tokenKey(source.id!))
      if (!token) throw Error(tr('Token removed'))
      return { url, user: source.name, token }
    }
    const input = 'url=' + url + '\n\n'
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
    return { url, user: out.match(/^username=(.*)$/m)?.[1], token }
  }
  async network(
    repo: Repository,
    op: 'fetch' | 'pull' | 'push' | 'test',
    remote: string,
    extra: string[] = [],
    background = false,
  ): Promise<string | undefined> {
    const label = tr({ fetch: 'Fetch', pull: 'Pull', push: 'Push', test: 'Test Access' }[op]) + ' ' + remote
    const url = await this.url(repo, remote, op === 'push', background, tr('{0} · Check URL', label))
    const push = op === 'push' && checkedURL(url) !== 'file'
    const target = await this.scope(repo.loc, remote, url, push)
    if (op === 'push' && repo.state.branch === '(detached)')
      throw Error(tr('HEAD is detached. Create or switch branches first.'))
    if (background && !this.grant(target)) return
    const args =
      op === 'test'
        ? ['ls-remote', '--symref', url, 'HEAD']
        : [
            op,
            '--progress',
            ...extra.filter((x) => !x.startsWith('HEAD:')),
            remote,
            ...extra.filter((x) => x.startsWith('HEAD:')),
          ]
    if (op === 'push' && !repo.state.upstream) args.push('HEAD:refs/heads/' + valid(repo.state.branch))
    if (op === 'pull' && repo.state.upstream.startsWith(remote + '/'))
      args.push(repo.state.upstream.slice(remote.length + 1))
    return repo.run(args, {
      label,
      write: op !== 'test',
      background,
      login: async (signal) => {
        if (!background) await this.authorize(repo.loc, remote, url, false, signal, push)
        const login = await this.login(target, background, signal)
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
          if (current.trim() !== url || !this.grant(target))
            throw Error(tr('The authorization or remote changed. Select it again.'))
        }
        return login
      },
      retry: op === 'fetch' || op === 'test' ? () => this.network(repo, op, remote, extra) : undefined,
    })
  }
}
