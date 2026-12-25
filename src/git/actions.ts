import * as v from 'vscode'
import { ask, Accounts, confirm, pick } from './accounts'
import { oid, Repository, valid, resolvePath } from './repository'
import type { FileChange, Ref } from './model'
import { checkedURL, command } from './runner'
import { uri } from '../files/provider'
import type { Location } from '../types'
const menu: Record<string, string> = {
  create: '创建分支',
  switch: '切换分支',
  track: '跟踪远程分支',
  rename: '重命名分支',
  delete: '删除分支',
  merge: '合并到当前分支',
  upstream: '设置上游',
  rebase: '交互式变基…',
  onto: '变基到…',
  cherry: 'Cherry-pick',
  revert: 'Revert',
  reset: 'Reset…',
  amend: '修改上次提交',
  tag: '创建标签',
  untag: '删除标签',
  stash: '储藏更改',
  apply: '应用 Stash',
  pop: '弹出 Stash',
  drop: '删除 Stash',
  addRemote: '添加 Remote',
  editRemote: '修改 Remote 地址',
  removeRemote: '删除 Remote',
  force: '强制推送（带租约）',
  addTree: '添加 Worktree',
  removeTree: '移除 Worktree',
  addModule: '添加子模块',
  updateModule: '初始化或更新子模块',
  syncModule: '同步子模块配置',
  deinit: '停用子模块',
  identity: '提交身份',
  history: '文件历史',
  blame: 'Blame',
  terminal: '打开终端',
  options: '仓库设置',
  accounts: '账号与授权',
  activities: 'Git 活动',
  close: '关闭仓库',
}
export function remoteOf(repo: Repository) {
  const { upstream, remotes } = repo.state
  return (
    remotes.find((x) => upstream.startsWith(x + '/')) || remotes.find((x) => x === 'origin') || remotes[0]
  )
}
export async function chooseAction() {
  const choice = await v.window.showQuickPick(
    Object.entries(menu).map(([id, label]) => ({ id, label })),
    { title: 'Git 操作', matchOnDescription: true },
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
      throw Error('请先保存或关闭有未保存更改的文件 · ' + u.path)
  }
}
export async function applyFiles(r: Repository, action: string, files: FileChange[]) {
  if (!files.length) throw Error('请选择文件')
  const live = files.map((f) =>
    r.state.files.find((x) => x.file === f.file && x.area === f.area && x.kind === f.kind),
  )
  if (live.some((x) => !x)) throw Error('工作区已变化，请重新选择')
  const paths = [...new Set(live.flatMap((f) => (f!.old ? [f!.file, f!.old] : [f!.file])))]
  paths.forEach((x) => r.file(x))
  noDirty(r, paths)
  const exec = (argv: string[]) => r.run(argv, { write: true })
  if (action === 'stage') await exec(['add', '-A', '--', ...paths])
  else if (action === 'unstage')
    await exec(r.state.head ? ['restore', '--staged', '--', ...paths] : ['rm', '--cached', '--', ...paths])
  else if (action === 'discard') {
    if (live.some((f) => f!.area !== 'changes')) throw Error('请先取消暂存')
    const untracked = live.filter((f) => f!.kind === '?').map((f) => f!.file)
    const tracked = paths.filter((x) => !untracked.includes(x))
    const commands = [
      ...(tracked.length ? [['restore', '--worktree', '--', ...tracked]] : []),
      ...(untracked.length ? [['clean', '-f', '--', ...untracked]] : []),
    ]
    await confirm(
      '永久丢弃 ' + files.length + ' 个文件的更改？',
      r.loc.path + '\n' + commands.map(command).join('\n'),
      '丢弃',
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
) {
  const state = r.state,
    refs = state.refs
  const byType = (type: Ref['type']) => refs.filter((x) => x.type === type).map((x) => x.name)
  const ref = async (type: Ref['type']) =>
    valid(byType(type).includes(m.ref) ? m.ref : await pick('选择 ' + type, byType(type)))
  const commit = async () => (m.hash ? oid(m.hash) : valid(await ask('提交 ID、标签或分支', state.head)))
  const branch = () => ref('branch')
  const remote = async () =>
    valid(
      m.remote && state.remotes.includes(m.remote)
        ? m.remote
        : state.remotes.length === 1
          ? state.remotes[0]
          : await pick('选择 Remote', state.remotes),
    )
  const file = () => {
    r.file(m.file)
    return m.file as string
  }
  const run = async (args: string[], risk = '', input?: string) => {
    if (risk)
      await confirm(
        risk,
        [r.loc.host || '本机', r.loc.path, state.branch + ' · ' + state.head.slice(0, 9), command(args)].join(
          '\n',
        ),
      )
    return r.run(args, { write: true, input, label: menu[id] || id })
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
      if (state.files.some((f) => f.area === 'conflicts')) throw Error('请先解决冲突')
      if (!amend && !state.files.some((f) => f.area === 'index') && !state.operation)
        throw Error('没有暂存的更改')
      const draft = state.draft.trim()
      if (!draft && !amend) throw Error('请填写提交信息')
      await run(
        ['commit', ...(amend ? ['--amend'] : []), ...(draft ? ['-F', '-'] : ['--no-edit'])],
        amend ? '改写上次提交？' : '',
        draft,
      )
      state.draft = ''
      break
    }
    case 'create':
      await run(['switch', '-c', valid(await ask('新分支名称')), ...(m.hash ? [oid(m.hash)] : [])])
      break
    case 'switch':
      await run(['switch', await branch()])
      break
    case 'track':
      await run(['switch', '--track', await ref('remote')])
      break
    case 'rename':
      await run(['branch', '-m', await branch(), valid(await ask('新的分支名'))])
      break
    case 'delete': {
      const name = await branch()
      const merged = await r.run(['branch', '--merged', 'HEAD', '--format=%(refname:short)'])
      const safe = merged.split(/\r?\n/).includes(name)
      await run(['branch', safe ? '-d' : '-D', name], safe ? '' : '删除尚未合并的分支 ' + name + '？')
      break
    }
    case 'merge':
      await run(['merge', '--no-edit', m.ref ? valid(m.ref) : await branch()])
      break
    case 'upstream':
      await run(['branch', '--set-upstream-to=' + (await ref('remote'))])
      break
    case 'onto':
      await run(['rebase', valid(m.ref || (await ask('目标分支', 'main')))], '变基并改写当前分支？')
      break
    case 'rebaseApply': {
      noDirty(r)
      await confirm(
        '执行交互式变基？',
        [
          r.loc.path,
          'git rebase -i ' + oid(m.base),
          ...m.steps.map((s: any) => s.action + ' ' + s.oid.slice(0, 8) + ' ' + s.subject),
        ].join('\n'),
        '执行变基',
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
        mode = await pick('Reset 模式', ['mixed', 'soft', 'hard'])
      await run(
        ['reset', '--' + mode, dest],
        '重置当前分支' + (mode === 'hard' ? '并覆盖暂存区和工作区' : '') + '？',
      )
      break
    }
    case 'tag':
      await run(['tag', valid(await ask('标签名')), await commit()])
      break
    case 'untag':
      await run(['tag', '-d', await ref('tag')], '删除本地标签？')
      break
    case 'stash':
      await run(['stash', 'push', '-u'])
      break
    case 'pop':
    case 'apply':
    case 'drop':
      await run(['stash', id, await ref('stash')], id === 'drop' ? '永久删除这份储藏？' : '')
      break
    case 'fetch':
    case 'push':
    case 'pull': {
      const target = await remote()
      await a.network(r, id, target, id === 'push' && !state.upstream ? ['-u'] : [])
      break
    }
    case 'force': {
      const target = await remote()
      if (!state.upstream.startsWith(target + '/')) throw Error('请先设置此 Remote 的上游分支')
      const hash = refs.find((x) => x.type === 'remote' && x.name === state.upstream)?.oid
      if (!hash) throw Error('请先 Fetch 最新的远程分支')
      const dest = 'refs/heads/' + state.upstream.slice(target.length + 1)
      const lease = '--force-with-lease=' + dest + ':' + oid(hash)
      await confirm(
        '覆盖远程分支 ' + dest + '？',
        command(['push', '--progress', lease, target, 'HEAD:' + dest]),
      )
      await a.network(r, 'push', target, [lease, 'HEAD:' + dest])
      break
    }
    case 'addRemote':
    case 'editRemote': {
      const name = id === 'addRemote' ? valid(await ask('Remote 名称', 'origin')) : await remote()
      const url = await ask('Remote 地址')
      checkedURL(url)
      await run(['remote', id === 'addRemote' ? 'add' : 'set-url', name, url])
      break
    }
    case 'removeRemote':
      await run(['remote', 'remove', await remote()], '移除远端及对应跟踪分支？')
      break
    case 'addTree':
      await run(['worktree', 'add', valid(await ask('新工作区路径')), await branch()])
      break
    case 'removeTree':
      await run(['worktree', 'remove', await ref('worktree')], '移除此工作区？')
      break
    case 'tree':
      return open(resolvePath(r.loc, await ref('worktree')))
    case 'moduleOpen':
      return open(r.file(valid(m.ref)))
    case 'addModule': {
      const url = await ask('子模块地址')
      checkedURL(url)
      const dest = valid(await ask('仓库内的子模块路径'))
      r.file(dest)
      await r.run(['submodule', 'add', '--', url, dest], {
        write: true,
        label: '添加子模块',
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
            '选择子模块',
            (await r.extra('module')).map((x) => x.name),
          )),
      )
      r.file(dest)
      if (id === 'deinit') {
        await run(['submodule', 'deinit', '--', dest], '停用子模块？')
        break
      }
      const mappings = await r.run(
        ['config', '-f', '.gitmodules', '-z', '--get-regexp', '^submodule[.].*[.]path$'],
        { quiet: true },
      )
      const match = mappings.split('\0').find((x) => x.slice(x.indexOf('\n') + 1) === dest)
      if (!match) throw Error('无法匹配子模块配置')
      const urlKey = match.slice(0, match.indexOf('\n')).replace(/\.path$/, '.url')
      await run(['submodule', 'init', '--', dest])
      const url = (await r.run(['config', '--get', urlKey], { quiet: true })).trim()
      checkedURL(url)
      // Only the selected submodule may receive the chosen account. Nested URLs require separate grants.
      await r.run(['submodule', 'update', '--checkout', '--', dest], {
        write: true,
        label: '更新子模块',
        login: async (signal) => {
          const scope = await a.authorize(r.loc, 'submodule:' + dest, url, false, signal)
          return a.login(scope, false, signal)
        },
      })
      break
    }
    case 'identity': {
      const name = await ask('此仓库的 user.name'),
        email = await ask('此仓库的 user.email')
      await run(['config', '--local', 'user.name', name])
      await run(['config', '--local', 'user.email', email])
      break
    }
    case 'restore':
      await run(
        ['restore', '--source=' + oid(m.hash), '--worktree', '--', file()],
        '用此历史版本覆盖工作区文件？',
      )
      break
    case 'useOurs':
    case 'useTheirs':
      await run(['checkout', id === 'useOurs' ? '--ours' : '--theirs', '--', file()], '覆盖当前冲突文件？')
      break
    case 'continue':
    case 'abort':
    case 'skip': {
      if (!['merge', 'rebase', 'cherry-pick', 'revert'].includes(state.operation))
        throw Error('未检测到正在进行的操作')
      await run([state.operation, '--' + id], id !== 'continue' ? '放弃当前操作或跳过提交？' : '')
      break
    }
    default:
      throw Error('未知 Git 操作')
  }
}
