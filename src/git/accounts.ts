import * as v from 'vscode'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { checkedURL, Runner, type Login } from './runner'
import { repoKey, Repository, valid } from './repository'
import type { Location } from '../types'
import type { Binding, Source } from './model'
export const authorizeText =
  '仅向可信服务器授权。远端进程在任务期间可能访问令牌或使用转发的 SSH 代理签名，已经披露的令牌需要到托管平台撤销。'
const gcm: Source = { type: 'gcm', name: 'Git Credential Manager' }
const agent: Source = { type: 'agent', name: '本机 SSH Agent' }
const server: Source = { type: 'server', name: '执行端 Git 配置' }
const tokenKey = (id: string) => 'git.token.' + id
export const ask = async (prompt: string, value = '', password = false) => {
  const raw = await v.window.showInputBox({ prompt, value, password, ignoreFocusOut: true })
  if (!raw?.trim()) throw new v.CancellationError()
  return raw.trim()
}
export const pick = async (title: string, items: string[]) => {
  if (!items.length) throw Error('没有可用的选项')
  const item = await v.window.showQuickPick(items, { title, ignoreFocusOut: true })
  if (!item) throw new v.CancellationError()
  return item
}
export const confirm = async (title: string, detail: string, button = '继续') => {
  if (!(await v.window.showWarningMessage(title, { modal: true, detail }, button)))
    throw new v.CancellationError()
}
export class Accounts {
  constructor(
    private ctx: v.ExtensionContext,
    private runner: Runner,
    private endpoint: (h: string) => Promise<string>,
    private localFirst: (loc: Location) => boolean,
  ) {}
  get tokens() {
    return this.ctx.globalState.get<Source[]>('git.accounts', [])
  }
  get sources() {
    return [gcm, agent, ...this.tokens, server]
  }
  get bindings() {
    return this.ctx.globalState.get<Binding[]>('git.bindings', [])
  }
  async saveToken(id?: string) {
    const old = this.tokens.find((t) => t.id === id)
    const name = await ask('HTTPS 账号用户名', old?.name)
    const token = await ask('访问令牌，仅保存在本机密钥存储', '', true)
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
    await confirm('移除此账号及仓库授权？', '仅清理 Resources 的本机记录。')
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
  async url(repo: Repository, remote: string, push = false, background = false, label = '读取 Remote') {
    const all = (
      await repo.run(['remote', 'get-url', ...(push ? ['--push'] : []), '--all', valid(remote)], {
        quiet: true,
        background,
        label,
      })
    )
      .trim()
      .split(/\r?\n/)
    if (all.length !== 1) throw Error('此远端包含多个地址，请分别配置独立 Remote')
    checkedURL(all[0])
    return all[0]
  }
  async scope(loc: Location, remote: string, url: string) {
    return JSON.stringify([repoKey(loc), remote, url, loc.host ? await this.endpoint(loc.host) : ''])
  }
  async authorize(loc: Location, remote: string, url: string, select = false, signal?: AbortSignal) {
    const protocol = checkedURL(url),
      scope = await this.scope(loc, remote, url)
    const previous = this.bindings.find((b) => b.scope === scope)
    let source =
      previous?.source ||
      (!this.localFirst(loc) ? server : protocol === 'https' ? gcm : protocol === 'ssh' ? agent : server)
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
          description: item.type === 'token' ? 'HTTPS Token · ' + item.id!.slice(0, 6) : item.type,
          item,
        })),
        { title: '选择用于 ' + remote + ' 的账号' },
      )
      if (!choice) throw new v.CancellationError()
      source = choice.item
    }
    if (select || !previous) {
      await confirm(
        '允许此仓库使用 ' + source.name + '？',
        [
          loc.host || '本机',
          loc.path,
          remote + ' · ' + url,
          loc.host && source.type !== 'server' ? authorizeText : '授权后允许此仓库按设置自动 Fetch。',
        ].join('\n'),
        '授权并记住',
      )
      signal?.throwIfAborted()
      const binding: Binding = { host: loc.host, path: loc.path, scope, remote, url, source, approved: true }
      await this.ctx.globalState.update('git.bindings', [
        binding,
        ...this.bindings.filter((b) => b.scope !== scope),
      ])
    }
    return scope
  }
  async login(scope: string, background: boolean, signal?: AbortSignal): Promise<Login> {
    const binding = this.bindings.find((b) => b.scope === scope)
    if (!binding || scope !== (await this.scope(binding, binding.remote, binding.url)))
      throw Error('授权已失效')
    signal?.throwIfAborted()
    const { source, url } = binding
    if (source.type === 'server') return {}
    if (source.type === 'agent') return { agent: true }
    if (source.type === 'token') {
      const token = await this.ctx.secrets.get(tokenKey(source.id!))
      if (!token) throw Error('令牌已删除')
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
      label: '读取 Git Credential Manager',
      write: true,
      env: { GCM_INTERACTIVE: background ? 'false' : 'true' },
    })
    const token = out.match(/^password=(.*)$/m)?.[1]
    if (!token) throw Error('请在账号与授权面板选择可用的 HTTPS 账号')
    return { url, user: out.match(/^username=(.*)$/m)?.[1], token }
  }
  async network(
    repo: Repository,
    op: 'fetch' | 'pull' | 'push' | 'test',
    remote: string,
    extra: string[] = [],
    background = false,
  ): Promise<string | undefined> {
    const url = await this.url(repo, remote, op === 'push', background, op + ' ' + remote + ' · 检查地址')
    const target = await this.scope(repo.loc, remote, url)
    if (op === 'push' && repo.state.branch === '(detached)')
      throw Error('当前 HEAD 已分离，请先创建或切换分支')
    if (background && !this.bindings.some((b) => b.scope === target)) return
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
      label: (op === 'test' ? '测试授权' : op) + ' ' + remote,
      write: op !== 'test',
      background,
      login: async (signal) => {
        if (!background) await this.authorize(repo.loc, remote, url, false, signal)
        const login = await this.login(target, background, signal)
        if (login.agent || login.token) {
          const current = await repo.run(
            ['remote', 'get-url', ...(op === 'push' ? ['--push'] : []), '--all', remote],
            { quiet: true, signal, group: 'credentials', label: '核对授权目标', background },
          )
          if (current.trim() !== url || !this.bindings.some((b) => b.scope === target))
            throw Error('授权或 Remote 已变化，请重新选择')
        }
        return login
      },
      retry: op === 'fetch' || op === 'test' ? () => this.network(repo, op, remote, extra) : undefined,
    })
  }
}
