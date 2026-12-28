import * as v from 'vscode'
import { setTimeout as delay } from 'node:timers/promises'
import { tr } from '../i18n'
import { githubSession } from './accountSources'

export const validOwner = (s: string) => /^[a-z\d][a-z\d-]{0,38}$/i.test(s)
export const validRepo = (s: string) => /^[a-z\d._-]{1,100}$/i.test(s) && s !== '.' && s !== '..'
export function githubSlug(url: string) {
  const match =
    /^(?:https:\/\/github\.com(?::443)?\/|git@github\.com:|ssh:\/\/git@github\.com(?::22)?\/)([^/]+)\/([^/]+?)\/?$/i.exec(
      url,
    )
  if (!match) return
  const name = match[2].replace(/\.git$/i, '')
  if (validOwner(match[1]) && validRepo(name)) return match[1] + '/' + name
}
export function slug(value: string) {
  const [owner, name, ...extra] = value.split('/')
  if (!validOwner(owner) || !name || !validRepo(name) || extra.length)
    throw Error(tr('Enter a GitHub repository as owner/name.'))
  return value
}
export type GithubRepo = {
  id: number
  full_name: string
  default_branch: string
  fork: boolean
  parent?: GithubRepo
  source?: GithubRepo
}

export class GitHubWriteUnknown extends Error {}

export class GitHub {
  private constructor(
    readonly user: string,
    readonly accountId: string,
    private token: string,
    private signal?: AbortSignal,
  ) {}
  static async connect(id?: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const session = await githubSession(id)
    const api = new GitHub(session.account.label, session.account.id, session.accessToken, signal)
    const me = await api.request<{ login: string }>('/user')
    if (!validOwner(me.login) || me.login.toLowerCase() !== api.user.toLowerCase())
      throw Error(tr('The selected GitHub account is unavailable.'))
    return api
  }

  // Never follow redirects with credentials. Keep GitHub API sessions out of webviews and Git settings.
  private async request<T>(path: string, body?: object, optional?: false): Promise<T>
  private async request<T>(path: string, body: undefined, optional: true): Promise<T | undefined>
  private async request<T>(path: string, body?: object, optional = false): Promise<T | undefined> {
    this.signal?.throwIfAborted()
    const timeout = AbortSignal.timeout(30000)
    const signal = this.signal ? AbortSignal.any([this.signal, timeout]) : timeout
    try {
      const res = await fetch('https://api.github.com' + path, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        signal,
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Resources-VSCode',
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + this.token,
        },
        body: body && JSON.stringify(body),
      })
      if (res.status === 404 && optional) return
      if (!res.ok) {
        const reasons: Record<number, string> = {
          401: 'Sign in to GitHub again.',
          403: 'Check your GitHub permissions, organization policies and API limits.',
          404: 'Repository not found or inaccessible.',
          409: 'The branches conflict. Resolve the changes locally.',
          422: 'Check the repository name, branches, permissions and existing pull requests.',
        }
        throw Error(
          'GitHub · ' +
            res.status +
            ' · ' +
            tr(reasons[res.status] || 'Check the repository on GitHub before retrying.'),
        )
      }
      return (await res.json()) as T
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('GitHub · ')) throw e
      if (body)
        throw new GitHubWriteUnknown(
          tr('GitHub could not confirm the result. Check the repository on GitHub before retrying.'),
        )
      this.signal?.throwIfAborted()
      throw Error(tr('Cannot reach GitHub. Check your network and proxy settings.'))
    }
  }

  async repo(name: string) {
    return this.request<GithubRepo>('/repos/' + slug(name))
  }
  async create(owner: string, name: string, description: string, privateRepo: boolean) {
    const target = slug(owner + '/' + name)
    const path = this.user.toLowerCase() === owner.toLowerCase() ? '/user/repos' : '/orgs/' + owner + '/repos'
    const repo = await this.request<GithubRepo>(path, {
      name,
      description,
      private: privateRepo,
      auto_init: false,
    })
    if (repo.full_name.toLowerCase() !== target.toLowerCase())
      throw Error(tr('Check the repository on GitHub before retrying.'))
    return repo
  }
  async existing(name: string) {
    return this.request<GithubRepo>('/repos/' + slug(name), undefined, true)
  }
  async branchTip(name: string, branch: string) {
    const ref = await this.request<{ commit: { sha: string } }>(
      '/repos/' + slug(name) + '/branches/' + encodeURIComponent(branch),
      undefined,
      true,
    )
    return ref?.commit.sha
  }
  async fork(parent: GithubRepo) {
    const fork = await this.request<GithubRepo>('/repos/' + slug(parent.full_name) + '/forks', {})
    for (const ms of [0, 500, 1000, 2000, 4000, 8000]) {
      if (ms) await delay(ms, undefined, { signal: this.signal })
      const ready = await this.existing(fork.full_name)
      if (ready?.id === fork.id && ready.parent) return ready
    }
    throw Error(tr('GitHub is preparing {0}. Use Existing Fork when it is ready.', fork.full_name))
  }
  async sync(repo: GithubRepo, branch: string) {
    await this.request('/repos/' + slug(repo.full_name) + '/merge-upstream', { branch })
  }
  async pullRequest(
    baseRepo: GithubRepo,
    base: string,
    headRepo: GithubRepo,
    head: string,
    title: string,
    body: string,
  ) {
    const same = baseRepo.id === headRepo.id
    const result = await this.request<{ number: number }>('/repos/' + slug(baseRepo.full_name) + '/pulls', {
      title,
      body,
      base,
      head: same ? head : slug(headRepo.full_name).split('/')[0] + ':' + head,
      ...(!same ? { head_repo: headRepo.full_name.split('/')[1] } : {}),
    })
    if (Number.isSafeInteger(result.number))
      await v.env.openExternal(
        v.Uri.parse('https://github.com/' + baseRepo.full_name + '/pull/' + result.number),
      )
  }
}
