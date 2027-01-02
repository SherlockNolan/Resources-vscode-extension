import * as v from 'vscode'
import { gitDialogs } from './dialog'
import { tr } from '../i18n'
import { ask, confirm, pick, type Accounts } from './accounts'
import { checkedURL, command, type CommandFeedback } from './runner'
import { oid, valid, type Repository } from './repository'
import { checkPushRef } from './refFilter'
import { checkedRef, collaboration, fork, publish, type PushPlan } from './publish'
import { githubSlug } from './github'
import { tracking, type Publication, type PushAction, type PushDestination } from './pushModel'

export function rejection(text: string) {
  if (/non-fast-forward|fetch first|tip of your current branch is behind/i.test(text)) return 'behind'
  if (/protected branch|GH006|GH013|repository rule|push protection|pre-receive hook declined/i.test(text))
    return 'protected'
  if (
    /permission to .* denied to |write access .*not granted|403\b|not allowed to push|access denied to .*repository/i.test(
      text,
    )
  )
    return 'permission'
  if (
    /authentication failed|could not read (?:username|password)|invalid username or (?:password|token)|permission denied \(publickey|401\b|terminal prompts disabled|repository not found|bad credentials/i.test(
      text,
    ) ||
    [
      'Local credentials unavailable. Switch accounts or sign in locally.',
      'Token removed',
      'The selected GitHub account is unavailable.',
      'The GitHub account is signed out. Sign in again in VS Code.',
      'Authorization expired',
    ].some((x) => text.includes(tr(x)))
  )
    return 'login'
  return 'other'
}

type Hooks = {
  compare: (base: string, head: string) => Promise<unknown>
  activity: () => Promise<unknown>
  clean: () => void
  failed?: () => void
}
type Message = { id: PushAction; remote?: string; form?: Publication; destination?: PushDestination }

export async function pushAction(
  r: Repository,
  a: Accounts,
  m: Message,
  hooks: Hooks,
  feedback: CommandFeedback = {},
) {
  const { signal } = feedback
  const { branch, head, remotes } = r.state
  const upstream = tracking(r.state)
  if (m.id !== 'pushAccount' && m.id !== 'fetchUpstream' && m.id !== 'syncFork') {
    if (branch === '(detached)') throw Error(tr('HEAD is detached. Create or switch branches first.'))
    if (!head) throw Error(tr('Create a commit before publishing a branch.'))
    if (m.id !== 'pullRequest') checkPushRef('refs/heads/' + branch, r.state.excludedRefs)
  }
  const check = async (expected: string) => {
    signal?.throwIfAborted()
    const [actual, ref] = (
      await r.run(['rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD'], {
        quiet: true,
        group: 'credentials',
        signal,
      })
    )
      .trim()
      .split(/\r?\n/)
    if (actual !== expected || ref !== 'refs/heads/' + branch)
      throw Error(tr('Branch or commit changed. Select the operation again.'))
  }
  const remote = async () => {
    if (m.remote && remotes.includes(m.remote)) return m.remote
    if (!remotes.length) throw Error(tr('Add a remote or publish to GitHub first.'))
    if (m.id === 'fetchUpstream' && remotes.includes('upstream')) return 'upstream'
    if ((m.id === 'sync' || m.id === 'force') && upstream) return upstream.remote
    if (m.id === 'push') {
      for (const key of ['branch.' + valid(branch) + '.pushRemote', 'remote.pushDefault']) {
        const name = (await r.run(['config', '--get', key], { ok: [1], quiet: true, signal })).trim()
        if (name && remotes.includes(name)) return name
        if (name) throw Error(tr('Push remote {0} is missing. Choose Push to…', name))
      }
      if (upstream) return upstream.remote
    }
    if (remotes.length === 1 && m.id !== 'pushTo') return remotes[0]
    const ordered = upstream ? [upstream.remote, ...remotes.filter((x) => x !== upstream.remote)] : remotes
    return pick(tr('Select Remote'), ordered, signal)
  }
  const planFor = async (): Promise<PushPlan> => {
    if (m.id === 'publishGithub') {
      await check(head)
      return publish(r, m.form!, signal)
    }
    if ((m.id === 'pushTo' || m.id === 'publishBranch') && m.destination) {
      const destination = m.destination
      if (destination.head !== head || destination.local !== branch)
        throw Error(tr('Branch or commit changed. Select the operation again.'))
      if (!remotes.includes(destination.remote)) throw Error(tr('Select Remote'))
      await check(destination.head)
      const url = await a.url(r, destination.remote, true, false, tr('Push'), signal)
      if (url !== destination.url)
        throw Error(tr('The authorization or remote changed. Select it again.'))
      return {
        remote: destination.remote,
        url,
        branch: await checkedRef(r, destination.branch),
        track: m.id === 'publishBranch',
      }
    }
    const name = await remote()
    signal?.throwIfAborted()
    const url = await a.url(r, name, true, false, tr('Push') + ' · ' + name, signal)
    const target = upstream?.remote === name ? upstream.branch : branch
    const custom = m.id === 'pushTo' || m.id === 'publishBranch'
    const dest = custom
      ? await checkedRef(r, await ask(tr('Destination branch on {0}', name), target))
      : target
    const plan: PushPlan = {
      remote: name,
      url,
      branch: dest,
      track: m.id === 'publishBranch' || (!r.state.upstream && m.id !== 'pushTo'),
    }
    if (m.id === 'fork') return fork(r, a, plan, signal)
    if (!['pushAccount', 'fetchUpstream', 'syncFork', 'pullRequest'].includes(m.id))
      checkPushRef('refs/heads/' + dest, r.state.excludedRefs)
    if (m.id === 'force') {
      if (upstream?.remote !== name) throw Error(tr('Set the upstream branch on this remote first'))
      const hash = r.state.refs.find((x) => x.type === 'remote' && x.name === r.state.upstream)?.oid
      if (!hash) throw Error(tr('Fetch the latest remote branches first'))
      const ref = 'refs/heads/' + dest
      plan.lease = '--force-with-lease=' + ref + ':' + oid(hash)
      await confirm(
        tr('Overwrite remote branch {0}?', ref),
        [
          (r.loc.host || tr('Local')) + ' · ' + r.loc.path,
          url,
          hash.slice(0, 10) + ' → ' + head.slice(0, 10),
          command(['push', '--progress', plan.lease, name, 'HEAD:' + ref]),
        ].join('\n'),
        tr('Force Push with Lease'),
      )
    }
    return plan
  }
  feedback.progress?.('Running')
  let plan = await planFor()
  signal?.throwIfAborted()
  if (m.id === 'pushAccount') {
    if (checkedURL(plan.url) === 'file') throw Error(tr('This remote uses a local path.'))
    await a.authorize(r.loc, plan.remote, plan.url, true, signal, true)
    return
  }
  if (m.id === 'fetchUpstream' || m.id === 'syncFork' || m.id === 'pullRequest')
    return collaboration(r, a, plan, m.id, signal)

  let expected = head
  const pull = async (mode: '--rebase' | '--ff-only' | '--no-rebase') => {
    hooks.clean()
    await check(expected)
    if (
      (await a.url(r, plan.remote, false, false, tr('Pull'), signal)) !== plan.url ||
      upstream?.remote !== plan.remote ||
      upstream.branch !== plan.branch
    )
      throw Error(tr('Pull requires a matching upstream and fetch URL.'))
    await a.network(r, 'pull', plan.remote, [mode], false, feedback)
    expected = oid((await r.run(['rev-parse', 'HEAD'], { quiet: true, signal })).trim())
  }
  if (m.id === 'sync') {
    if (!upstream || plan.remote !== upstream.remote)
      throw Error(tr('Set the upstream branch on this remote first'))
    await confirm(
      tr('Sync Changes'),
      [
        branch + ' ↔ ' + r.state.upstream,
        plan.url,
        tr('Pull fast-forward changes, then push this branch.'),
      ].join('\n'),
      tr('Sync Changes'),
    )
    await pull('--ff-only')
  }
  let source = m.id === 'pushTo' || m.id === 'publishBranch' ? m.destination?.source : undefined
  let switchAccount = false
  for (;;) {
    signal?.throwIfAborted()
    try {
      const options = [
        ...(plan.track ? ['-u'] : []),
        ...(plan.lease ? [plan.lease] : []),
        'HEAD:refs/heads/' + valid(plan.branch),
      ]
      await a.network(r, 'push', plan.remote, options, false, feedback, {
        url: plan.url,
        verify: () => check(expected),
        switchAccount,
        source,
        github: plan.github,
      })
      if (m.id === 'publishGithub' || m.id === 'fork')
        void v.window.showInformationMessage(tr('Pushed to {0}.', plan.remote + '/' + plan.branch))
      return
    } catch (e) {
      signal?.throwIfAborted()
      const message = e instanceof Error ? e.message : String(e)
      const cause = rejection(message)
      if (cause === 'other' || (e as { unknown?: boolean })?.unknown) throw e
      const details = tr('Show Details'),
        change = tr('Switch Account'),
        signIn = tr('Sign in Again'),
        compare = tr('Compare'),
        pullAction = tr('Pull'),
        rebase = tr('Pull with Rebase'),
        toFork = tr('Push to Fork…')
      const compatible = upstream?.remote === plan.remote && upstream.branch === plan.branch && !plan.lease
      const hosted = githubSlug(plan.url)
      const canFork = hosted && !plan.lease && m.id !== 'fork'
      const options =
        cause === 'behind'
          ? [...(compatible ? [pullAction, rebase] : []), compare]
          : cause === 'protected'
            ? []
            : [
                ...(cause === 'login' && hosted && checkedURL(plan.url) === 'https' ? [signIn] : []),
                change,
                ...(cause === 'permission' && canFork ? [toFork] : []),
              ]
      const reason = {
        login: 'Authentication failed.',
        permission: 'Write access denied.',
        behind: 'The remote branch contains other commits.',
        protected: 'The remote rejected this push. Check branch protection and repository rules.',
      }[cause]
      if (cause === 'permission' || cause === 'login') feedback.progress?.('Waiting for authorization')
      const result = await gitDialogs.ask(
        {
          kind: 'error',
          title: tr(reason),
          detail:
            plan.url + '\n' + branch + ' → ' + plan.remote + '/' + plan.branch + '\n\n' + message.slice(-700),
          buttons: [...options, details],
        },
        signal,
      )
      if (result === details) {
        hooks.failed?.()
        await hooks.activity()
        return
      }
      if (!result) {
        hooks.failed?.()
        return
      }
      if (result === change) {
        switchAccount = true
        source = undefined
        plan.github = undefined
      } else if (result === signIn) {
        const session = await v.authentication.getSession('github', ['repo'], { forceNewSession: true })
        plan.github = { name: session.account.label, accountId: session.account.id }
        source = undefined
        switchAccount = false
      } else if (result === toFork) {
        plan = await fork(r, a, plan, signal)
        source = undefined
        switchAccount = false
      } else if (result === compare) {
        if ((await a.url(r, plan.remote)) !== plan.url)
          throw Error(tr('The authorization or remote changed. Select it again.'))
        await a.network(r, 'fetch', plan.remote, [], false, feedback)
        const base = oid(
          (
            await r.run(['rev-parse', '--verify', 'refs/remotes/' + plan.remote + '/' + plan.branch], {
              signal,
              quiet: true,
            })
          ).trim(),
        )
        await hooks.compare(base, expected)
        return
      } else {
        await pull(result === rebase ? '--rebase' : '--no-rebase')
        return
      }
    }
  }
}
