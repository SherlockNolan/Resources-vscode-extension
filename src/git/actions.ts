import { tr } from '../i18n'
import * as v from 'vscode'
import { ask, Accounts, confirm, pick } from './accounts'
import { oid, Repository, valid } from './repository'
import { inspectWorktree, mergeWorktree, removeWorktree } from './worktrees'
import type { FileChange, Ref } from './model'
import { checkedURL, command, type CommandFeedback } from './runner'
import { uri } from '../files/provider'
import type { Location } from '../types'
const menu: Record<string, string> = {
  create: 'Create Branch',
  switch: 'Switch Branch',
  track: 'Track Remote Branch',
  rename: 'Rename Branch',
  delete: 'Delete Branch',
  merge: 'Merge into Current Branch',
  upstream: 'Set Upstream',
  rebase: 'Interactive Rebase…',
  onto: 'Rebase onto…',
  cherry: 'Cherry-pick',
  revert: 'Revert',
  reset: 'Reset…',
  amend: 'Amend Last Commit',
  tag: 'Create Tag',
  untag: 'Delete Tag',
  stash: 'Stash Changes',
  apply: 'Apply Stash',
  pop: 'Pop Stash',
  drop: 'Drop Stash',
  addRemote: 'Add Remote',
  editRemote: 'Change Remote URL',
  removeRemote: 'Remove Remote',
  force: 'Force Push with Lease',
  addTree: 'Add Worktree',
  removeTree: 'Remove Worktree',
  mergeTree: 'Merge Worktree into Current Branch',
  addModule: 'Add Submodule',
  updateModule: 'Initialize or Update Submodule',
  syncModule: 'Sync Submodule Configuration',
  deinit: 'Deinitialize Submodule',
  identity: 'Commit Identity',
  history: 'File History',
  blame: 'Blame',
  terminal: 'Open Terminal',
  options: 'Repository Settings',
  accounts: 'Accounts and Access',
  activities: 'Git Activity',
  close: 'Close Repository',
}
export function remoteOf(repo: Repository) {
  const { upstream, remotes } = repo.state
  return (
    remotes.find((x) => upstream.startsWith(x + '/')) || remotes.find((x) => x === 'origin') || remotes[0]
  )
}
export async function chooseAction() {
  const choice = await v.window.showQuickPick(
    Object.entries(menu).map(([id, label]) => ({ id, label: tr(label) })),
    { title: tr('Git Actions'), matchOnDescription: true },
  )
  return choice?.id
}
export function noDirty(r: Repository, files: string[] = []) {
  const root = uri(r.loc)
  for (const d of v.workspace.textDocuments) {
    const u = d.uri
    if (!d.isDirty || root.scheme !== u.scheme || root.authority !== u.authority) continue
    if (
      files.length
        ? files.some((x) => uri(r.file(x)).toString() === u.toString())
        : u.path.startsWith(root.path + '/')
    )
      throw Error(tr('Save or close the modified file first · {0}', u.path))
  }
}
export async function applyFiles(r: Repository, action: string, files: FileChange[]) {
  if (!files.length) throw Error(tr('Select files'))
  const live = files.map((f) =>
    r.state.files.find((x) => x.file === f.file && x.area === f.area && x.kind === f.kind),
  )
  if (live.some((x) => !x)) throw Error(tr('The working tree changed. Select the files again.'))
  const paths = [...new Set(live.flatMap((f) => (f!.old ? [f!.file, f!.old] : [f!.file])))]
  paths.forEach((x) => r.file(x))
  noDirty(r, paths)
  const exec = (argv: string[]) => r.run(argv, { write: true })
  if (action === 'stage') await exec(['add', '-A', '--', ...paths])
  else if (action === 'unstage')
    await exec(r.state.head ? ['restore', '--staged', '--', ...paths] : ['rm', '--cached', '--', ...paths])
  else if (action === 'discard') {
    if (live.some((f) => f!.area !== 'changes')) throw Error(tr('Unstage the changes first'))
    const untracked = live.filter((f) => f!.kind === '?').map((f) => f!.file)
    const tracked = paths.filter((x) => !untracked.includes(x))
    const commands = [
      ...(tracked.length ? [['restore', '--worktree', '--', ...tracked]] : []),
      ...(untracked.length ? [['clean', '-f', '--', ...untracked]] : []),
    ]
    await confirm(
      tr('Permanently discard changes to {0} file(s)?', files.length),
      r.loc.path + '\n' + commands.map(command).join('\n'),
      tr('Discard'),
    )
    for (const args of commands) await exec(args)
  }
}
export async function operate(
  r: Repository,
  a: Accounts,
  id: string,
  m: any,
  open: (loc: Location) => Promise<unknown>,
  feedback: CommandFeedback = {},
) {
  const state = r.state,
    refs = state.refs
  const byType = (type: Ref['type']) => refs.filter((x) => x.type === type).map((x) => x.name)
  const prompts = {
    branch: 'Select Branch',
    remote: 'Select Remote Branch',
    tag: 'Select Tag',
    stash: 'Select Stash',
    worktree: 'Select Worktree',
  }
  const ref = async (type: keyof typeof prompts) =>
    valid(byType(type).includes(m.ref) ? m.ref : await pick(tr(prompts[type]), byType(type)))
  const commit = async () =>
    m.hash ? oid(m.hash) : valid(await ask(tr('Commit ID, tag or branch'), state.head))
  const branch = () => ref('branch')
  const remote = async () =>
    valid(
      m.remote && state.remotes.includes(m.remote)
        ? m.remote
        : state.remotes.length === 1
          ? state.remotes[0]
          : await pick(tr('Select Remote'), state.remotes, feedback.signal),
    )
  const file = () => {
    r.file(m.file)
    return m.file as string
  }
  const run = async (args: string[], risk = '', input?: string) => {
    if (risk)
      await confirm(
        risk,
        [
          r.loc.host || tr('Local'),
          r.loc.path,
          state.branch + ' · ' + state.head.slice(0, 9),
          command(args),
        ].join('\n'),
      )
    return r.run(args, { write: true, input, label: tr(menu[id] || id) })
  }
  if (
    [
      'merge',
      'onto',
      'switch',
      'track',
      'cherry',
      'revert',
      'reset',
      'pop',
      'apply',
      'continue',
      'abort',
      'skip',
      'create',
      'pull',
      'useOurs',
      'useTheirs',
      'restore',
    ].includes(id)
  )
    noDirty(r)
  switch (id) {
    case 'stage':
    case 'unstage':
    case 'discard':
      return applyFiles(r, id, m.files)
    case 'commit':
    case 'amend': {
      const amend = id === 'amend'
      if (state.files.some((f) => f.area === 'conflicts')) throw Error(tr('Resolve conflicts first'))
      if (!amend && !state.files.some((f) => f.area === 'index') && !state.operation)
        throw Error(tr('No staged changes'))
      const draft = state.draft.trim()
      if (!draft && !amend) throw Error(tr('Enter a commit message'))
      await run(
        ['commit', ...(amend ? ['--amend'] : []), ...(draft ? ['-F', '-'] : ['--no-edit'])],
        amend ? tr('Amend the last commit?') : '',
        draft,
      )
      state.draft = ''
      break
    }
    case 'create':
      await run(['switch', '-c', valid(await ask(tr('New branch name'))), ...(m.hash ? [oid(m.hash)] : [])])
      break
    case 'switch':
      await run(['switch', await branch()])
      break
    case 'track':
      await run(['switch', '--track', await ref('remote')])
      break
    case 'rename':
      await run(['branch', '-m', await branch(), valid(await ask(tr('New branch name after renaming')))])
      break
    case 'delete': {
      const name = await branch()
      const merged = await r.run(['branch', '--merged', 'HEAD', '--format=%(refname:short)'])
      const safe = merged.split(/\r?\n/).includes(name)
      await run(['branch', safe ? '-d' : '-D', name], safe ? '' : tr('Delete the unmerged branch {0}?', name))
      break
    }
    case 'merge':
      await run(['merge', '--no-edit', m.ref ? valid(m.ref) : await branch()])
      break
    case 'upstream':
      await run(['branch', '--set-upstream-to=' + (await ref('remote'))])
      break
    case 'onto':
      await run(
        ['rebase', valid(m.ref || (await ask(tr('Target branch'), 'main')))],
        tr('Rebase and rewrite the current branch?'),
      )
      break
    case 'rebaseApply': {
      noDirty(r)
      await confirm(
        tr('Run interactive rebase?'),
        [
          r.loc.path,
          'git rebase -i ' + oid(m.base),
          ...m.steps.map((s: any) => s.action + ' ' + s.oid.slice(0, 8) + ' ' + s.subject),
        ].join('\n'),
        tr('Rebase'),
      )
      await r.rebase(m.base, m.steps)
      break
    }
    case 'cherry':
      await run(['cherry-pick', await commit()])
      break
    case 'revert':
      await run(['revert', '--no-edit', await commit()])
      break
    case 'reset': {
      const dest = await commit(),
        mode = await pick(tr('Reset mode'), ['mixed', 'soft', 'hard'])
      await run(
        ['reset', '--' + mode, dest],
        mode === 'hard'
          ? tr('Reset the current branch and overwrite the index and working tree?')
          : tr('Reset the current branch?'),
      )
      break
    }
    case 'tag':
      await run(['tag', valid(await ask(tr('Tag name'))), await commit()])
      break
    case 'untag':
      await run(['tag', '-d', await ref('tag')], tr('Delete this local tag?'))
      break
    case 'stash':
      await r.run(['stash', 'push', '-u'], { write: true, label: tr(menu.stash), ...feedback })
      break
    case 'pop':
    case 'apply':
    case 'drop':
      await run(['stash', id, await ref('stash')], id === 'drop' ? tr('Permanently drop this stash?') : '')
      break
    case 'fetch':
    case 'push':
    case 'pull': {
      const target = await remote()
      await a.network(r, id, target, id === 'push' && !state.upstream ? ['-u'] : [], false, feedback)
      break
    }
    case 'force': {
      const target = await remote()
      if (!state.upstream.startsWith(target + '/'))
        throw Error(tr('Set the upstream branch on this remote first'))
      const hash = refs.find((x) => x.type === 'remote' && x.name === state.upstream)?.oid
      if (!hash) throw Error(tr('Fetch the latest remote branches first'))
      const dest = 'refs/heads/' + state.upstream.slice(target.length + 1)
      const lease = '--force-with-lease=' + dest + ':' + oid(hash)
      await confirm(
        tr('Overwrite remote branch {0}?', dest),
        command(['push', '--progress', lease, target, 'HEAD:' + dest]),
      )
      await a.network(r, 'push', target, [lease, 'HEAD:' + dest])
      break
    }
    case 'addRemote':
    case 'editRemote': {
      const name = id === 'addRemote' ? valid(await ask(tr('Remote name'), 'origin')) : await remote()
      const url = await ask(tr('Remote URL'))
      checkedURL(url)
      await run(['remote', id === 'addRemote' ? 'add' : 'set-url', name, url])
      break
    }
    case 'removeRemote':
      await run(['remote', 'remove', await remote()], tr('Remove the remote and its tracking branches?'))
      break
    case 'addTree': {
      const path = valid(await ask(tr('New worktree path')))
      const used = new Set(refs.filter((x) => x.type === 'worktree').map((x) => x.note))
      const create = tr('Create Branch Here')
      const source = await pick(tr('Select Branch'), [
        create,
        ...byType('branch').filter((x) => !used.has(x)),
      ])
      if (source === create)
        await run(['worktree', 'add', '-b', valid(await ask(tr('New branch name'))), '--', path, 'HEAD'])
      else await run(['worktree', 'add', '--', path, valid(source)])
      break
    }
    case 'mergeTree':
      return mergeWorktree(r, m.ref ?? (await ref('worktree')), m.hash, { confirm, noDirty })
    case 'cleanTree':
    case 'removeTree':
      return removeWorktree(
        r,
        m.ref ?? (await ref('worktree')),
        m.hash,
        id === 'cleanTree' ? valid(m.base) : undefined,
        { confirm, noDirty },
      )
    case 'tree':
      return open((await inspectWorktree(r, m.ref ?? (await ref('worktree')), m.hash)).other.loc)
    case 'moduleOpen':
      return open(r.file(valid(m.ref)))
    case 'addModule': {
      const url = await ask(tr('Submodule URL'))
      checkedURL(url)
      const dest = valid(await ask(tr('Submodule path in repository')))
      r.file(dest)
      await r.run(['submodule', 'add', '--', url, dest], {
        write: true,
        label: tr('Add Submodule'),
        login: async (signal) => {
          const scope = await a.authorize(r.loc, 'submodule:' + dest, url, false, signal)
          return a.login(scope, false, signal)
        },
      })
      break
    }
    case 'syncModule':
      await run(['submodule', 'sync', '--recursive'])
      break
    case 'updateModule':
    case 'deinit': {
      const dest = valid(
        m.ref ||
          (await pick(
            tr('Select Submodule'),
            (await r.extra('module')).map((x) => x.name),
          )),
      )
      r.file(dest)
      if (id === 'deinit') {
        await run(['submodule', 'deinit', '--', dest], tr('Deinitialize this submodule?'))
        break
      }
      const mappings = await r.run(
        ['config', '-f', '.gitmodules', '-z', '--get-regexp', '^submodule[.].*[.]path$'],
        { quiet: true },
      )
      const match = mappings.split('\0').find((x) => x.slice(x.indexOf('\n') + 1) === dest)
      if (!match) throw Error(tr('No matching submodule configuration'))
      const urlKey = match.slice(0, match.indexOf('\n')).replace(/\.path$/, '.url')
      await run(['submodule', 'init', '--', dest])
      const url = (await r.run(['config', '--get', urlKey], { quiet: true })).trim()
      checkedURL(url)
      // Only the selected submodule may receive the chosen account. Nested URLs require separate grants.
      await r.run(['submodule', 'update', '--checkout', '--', dest], {
        write: true,
        label: tr('Update Submodule'),
        login: async (signal) => {
          const scope = await a.authorize(r.loc, 'submodule:' + dest, url, false, signal)
          return a.login(scope, false, signal)
        },
      })
      break
    }
    case 'identity': {
      const name = await ask(tr('Repository user.name')),
        email = await ask(tr('Repository user.email'))
      await run(['config', '--local', 'user.name', name])
      await run(['config', '--local', 'user.email', email])
      break
    }
    case 'restore':
      await run(
        ['restore', '--source=' + oid(m.hash), '--worktree', '--', file()],
        tr('Replace the working tree file with this version?'),
      )
      break
    case 'useOurs':
    case 'useTheirs':
      await run(
        ['checkout', id === 'useOurs' ? '--ours' : '--theirs', '--', file()],
        tr('Overwrite the current conflicted file?'),
      )
      break
    case 'continue':
    case 'abort':
    case 'skip': {
      if (!['merge', 'rebase', 'cherry-pick', 'revert'].includes(state.operation))
        throw Error(tr('No operation in progress'))
      await run(
        [state.operation, '--' + id],
        id !== 'continue' ? tr('Abort this operation or skip the commit?') : '',
      )
      break
    }
    default:
      throw Error(tr('Unknown Git action'))
  }
}
