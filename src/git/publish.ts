import * as v from 'vscode'
import { tr } from '../i18n'
import { ask, confirm, type Accounts } from './accounts'
import { GitHub, githubSlug, slug, type GithubRepo } from './github'
import { valid, type Repository } from './repository'
import { checkPushRef } from './refFilter'
import type { Publication } from './pushModel'

export interface PushPlan {
  remote: string
  url: string
  branch: string
  track: boolean
  lease?: string
  github?: { name: string; accountId: string }
}

const local = (r: Repository) => (r.loc.host || tr('Local')) + ' · ' + r.loc.path
const remoteURL = (repo: GithubRepo, ssh = false) =>
  (ssh ? 'git@github.com:' : 'https://github.com/') + slug(repo.full_name) + '.git'

export async function checkedRef(r: Repository, branch: string) {
  if (branch === 'HEAD') throw Error(tr('Invalid name or revision'))
  await r.run(['check-ref-format', 'refs/heads/' + valid(branch)], { quiet: true })
  return branch
}
async function names(r: Repository) {
  return (await r.run(['remote'], { quiet: true })).split(/\r?\n/).filter(Boolean)
}
async function attach(r: Repository, remote: string, url: string, signal?: AbortSignal) {
  await r.run(['remote', 'add', valid(remote), url], { write: true, signal, label: tr('Add Remote') })
}

export async function publish(r: Repository, form: Publication, signal?: AbortSignal): Promise<PushPlan> {
  if (!form || form.head !== r.state.head || form.local !== r.state.branch)
    throw Error(tr('Branch or commit changed. Select the operation again.'))
  await checkedRef(r, form.branch)
  checkPushRef('refs/heads/' + form.branch, r.state.excludedRefs)
  const remote = valid(form.remote)
  await r.run(['check-ref-format', 'refs/remotes/' + remote + '/check'], { quiet: true })
  if ((await names(r)).includes(remote))
    throw Error(tr('Remote {0} already exists. Choose a different name.', remote))
  const api = await GitHub.connect(form.account || undefined, signal)
  const owner = form.owner.trim() || api.user
  if (
    !form.name.trim() ||
    typeof form.private !== 'boolean' ||
    /[\r\n\0]/.test(form.name + owner + form.description)
  )
    throw Error(tr('Invalid content'))
  const target = slug(owner + '/' + form.name)
  const privateRepo = form.private !== false
  const track = form.track === true
  await confirm(
    tr('Publish to GitHub'),
    [
      local(r),
      api.user + ' → ' + target + ' · ' + tr(privateRepo ? 'Private' : 'Public'),
      form.local + ' → ' + remote + '/' + form.branch,
      track ? tr('Set as upstream') : tr('Keep current upstream'),
      form.description,
    ]
      .filter(Boolean)
      .join('\n'),
    tr('Create and Push'),
  )
  const repo = await api.create(owner, form.name, form.description, privateRepo)
  const url = remoteURL(repo)
  try {
    await attach(r, remote, url, signal)
  } catch {
    throw Error(tr('Created {0} on GitHub. Add it as a remote to finish publishing.', target))
  }
  return { remote, url, track, branch: form.branch, github: { name: api.user, accountId: api.accountId } }
}

async function githubFor(remote: string, url: string, signal?: AbortSignal) {
  const target = githubSlug(url)
  if (!target) throw Error(tr('Choose a github.com remote.'))
  const available = await v.authentication.getAccounts('github')
  let id = available[0]?.id
  if (available.length > 1) {
    const item = await v.window.showQuickPick(available, {
      title: tr('GitHub Account') + ' · ' + remote,
      placeHolder: target,
    })
    if (!item) throw new v.CancellationError()
    id = item.id
  }
  const api = await GitHub.connect(id, signal)
  const repo = await api.repo(target)
  return { api, repo }
}

async function findRemote(r: Repository, a: Accounts, name: string, push: boolean) {
  for (const remote of await names(r)) {
    const url = await a.url(r, remote, push)
    if (githubSlug(url)?.toLowerCase() === name.toLowerCase()) return { remote, url }
  }
}

export async function fork(
  r: Repository,
  accounts: Accounts,
  from: PushPlan,
  signal?: AbortSignal,
): Promise<PushPlan> {
  const { api, repo } = await githubFor(from.remote, from.url, signal)
  const suggested = api.user + '/' + repo.full_name.split('/')[1]
  const existing = await api.existing(suggested)
  const linked = existing && (existing.parent?.id === repo.id || (existing.id === repo.id && existing.fork))
  const choose = tr('Use Existing Fork…')
  const create = tr('Create Fork')
  const use = tr('Use {0}', suggested)
  const decision = await v.window.showQuickPick([...(linked ? [use] : existing ? [] : [create]), choose], {
    title: tr('Push to Fork') + ' · ' + repo.full_name,
    placeHolder: api.user,
    ignoreFocusOut: true,
  })
  if (!decision) throw new v.CancellationError()
  let dest: GithubRepo
  if (decision === create) {
    await confirm(tr('Create Fork'), repo.full_name + ' → ' + suggested, create)
    dest = await api.fork(repo)
  } else {
    dest =
      decision === use && existing
        ? existing
        : await api.repo(await ask(tr('Existing fork (owner/name)'), suggested))
  }
  if (
    !dest.fork ||
    (dest.parent?.id !== repo.id &&
      dest.id !== repo.id &&
      (dest.source?.id ?? dest.parent?.id) !== (repo.source?.id ?? repo.id))
  )
    throw Error(tr('The selected repository is not a fork of {0}.', repo.full_name))
  const reuse = await findRemote(r, accounts, dest.full_name, true)
  const remotes = await names(r)
  const original =
    from.remote === 'origin' &&
    !remotes.includes('upstream') &&
    !reuse &&
    githubSlug(await accounts.url(r, from.remote))?.toLowerCase() === repo.full_name.toLowerCase()
  const remote =
    reuse?.remote ??
    (original || !remotes.includes('origin')
      ? 'origin'
      : !remotes.includes('fork')
        ? 'fork'
        : valid(await ask(tr('New remote name'), 'my-fork')))
  if (!reuse && !original && remotes.includes(remote))
    throw Error(tr('Remote {0} already exists. Choose a different name.', remote))
  const url = reuse?.url || remoteURL(dest, !/^https:/i.test(from.url))
  const branch = await checkedRef(r, await ask(tr('Branch on the fork'), r.state.branch))
  checkPushRef('refs/heads/' + branch, r.state.excludedRefs)
  await confirm(
    tr('Push to Fork'),
    [
      local(r),
      original ? 'origin → upstream · ' + repo.full_name : '',
      remote + ' → ' + url,
      r.state.branch + ' → ' + remote + '/' + branch,
      tr('Set as upstream'),
    ]
      .filter(Boolean)
      .join('\n'),
    tr('Push'),
  )
  if (original) {
    if (
      (await accounts.url(r, 'origin', true)) !== from.url ||
      githubSlug(await accounts.url(r, 'origin'))?.toLowerCase() !== repo.full_name.toLowerCase()
    )
      throw Error(tr('The authorization or remote changed. Select it again.'))
    await r.run(['remote', 'rename', 'origin', 'upstream'], {
      write: true,
      signal,
      label: tr('Rename Remote'),
    })
  }
  if (!reuse) {
    try {
      await attach(r, remote, url, signal)
    } catch (error) {
      if (original) throw Error(tr('The original remote is now upstream. Add {0} as origin to finish.', url))
      throw error
    }
  }
  return {
    remote,
    url,
    branch,
    track: true,
    github: reuse ? undefined : { name: api.user, accountId: api.accountId },
  }
}

export async function collaboration(
  r: Repository,
  a: Accounts,
  plan: PushPlan,
  action: 'fetchUpstream' | 'syncFork' | 'pullRequest',
  signal?: AbortSignal,
) {
  const { remote, url, branch } = plan
  if (action === 'fetchUpstream' && r.state.remotes.includes('upstream'))
    return a.network(r, 'fetch', 'upstream', [], false, { signal })
  const { api, repo } = await githubFor(remote, url, signal)
  const parent = repo.parent
  if (action === 'pullRequest') {
    const tip = await api.branchTip(repo.full_name, branch)
    if (!tip || tip !== r.state.head)
      throw Error(
        tr('Push your current commit to {0} before creating a pull request.', remote + '/' + branch),
      )
    const target = parent || repo
    const base = await checkedRef(
      r,
      await ask(tr('Base branch in {0}', target.full_name), target.default_branch),
    )
    if (target.id === repo.id && base === branch) throw Error(tr('Choose a different base branch.'))
    const title = await ask(
      tr('Pull request title'),
      (await r.run(['log', '-1', '--format=%s'], { quiet: true })).trim(),
    )
    const body = await v.window.showInputBox({ prompt: tr('Description (optional)'), ignoreFocusOut: true })
    if (body === undefined) throw new v.CancellationError()
    await confirm(
      tr('Create Pull Request'),
      [api.user, repo.full_name + ':' + branch + ' → ' + target.full_name + ':' + base, title, body].join(
        '\n',
      ),
      tr('Create Pull Request'),
    )
    return api.pullRequest(target, base, repo, branch, title, body)
  }
  if (!parent) throw Error(tr('Choose a GitHub fork.'))
  if (action === 'syncFork') {
    const target = await checkedRef(r, await ask(tr('Branch on the fork'), repo.default_branch))
    await confirm(
      tr('Sync Fork'),
      [
        api.user,
        parent.full_name + ':' + target + ' → ' + repo.full_name + ':' + target,
        tr('Update the fork on GitHub and fetch it. Local files will stay unchanged.'),
      ].join('\n'),
      tr('Sync Fork'),
    )
    await api.sync(repo, target)
    if (githubSlug(await a.url(r, remote))?.toLowerCase() !== repo.full_name.toLowerCase())
      throw Error(tr('Fork updated. Fetch it from its own remote.'))
    return a.network(r, 'fetch', remote, [], false, { signal })
  }
  const upstream = await findRemote(r, a, parent.full_name, false)
  if (!upstream) {
    const parentURL = remoteURL(parent, !/^https:/i.test(url))
    await confirm(tr('Add Remote'), local(r) + '\nupstream → ' + parentURL, tr('Fetch Upstream'))
    await attach(r, 'upstream', parentURL, signal)
  }
  return a.network(r, 'fetch', upstream?.remote ?? 'upstream', [], false, { signal })
}
