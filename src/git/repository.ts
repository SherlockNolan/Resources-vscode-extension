import { tr } from '../i18n'
import path from 'node:path'
import type { Location } from '../types'
import { keyOf } from '../types'
import { Runner, type Options, quote } from './runner'
import { defaultExcludedRefs, excluded } from './refFilter'
import {
  parseLog,
  parseStatus,
  parseWorktrees,
  isCommitQuery,
  changes,
  selectedPatch,
  type FileChange,
  type TreeEntry,
  type CommitDetail,
  type Ref,
  type State,
  type Step,
} from './model'
export function valid(s: string) {
  if (typeof s !== 'string' || !s || /^[-\s]|[\0\n\r]/.test(s)) throw Error(tr('Invalid name or revision'))
  return s
}
export function oid(s: string) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(s)) throw Error(tr('Invalid commit ID'))
  return s
}
export function relative(s: string, local: boolean) {
  if (
    typeof s !== 'string' ||
    !s ||
    /^\//.test(s) ||
    s.includes('\0') ||
    (local && /[:\\]/.test(s)) ||
    s.split('/').some((x) => !x || x === '..' || x === '.' || x.toLowerCase() === '.git')
  )
    throw Error(tr('Invalid repository-relative path'))
  return s
}
export function resolvePath(loc: Location, s: string) {
  // Git for Windows reports D:/... even when the SSH shell uses /d/... or /d:/... .
  if (loc.host && /^\/[a-z]:?\//i.test(loc.path) && /^[a-z]:[\\/]/i.test(s))
    return {
      host: loc.host,
      path: '/' + s[0].toLowerCase() + s.slice(loc.path[2] === ':' ? 1 : 2).replaceAll('\\', '/'),
    }
  const p = loc.host ? path.posix : path.win32
  return { host: loc.host, path: p.resolve(loc.path, s) }
}
export function repoKey(loc: Location) {
  return keyOf(loc.host ? loc : { host: '', path: path.win32.normalize(loc.path).toLowerCase() })
}
const logFormat = '--format=%H%x00%P%x00%an%x00%at%x00%s'
const lines = (text: string) => text.split(/\r?\n/).filter(Boolean)
const diffOptions = ['--no-color', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/']
export class Repository {
  readonly group: string
  state: State
  private worktreeListUsesNul?: boolean
  constructor(
    readonly loc: Location,
    readonly dir: Location,
    common: Location,
    readonly runner: Runner,
    readonly stall: () => number = () => 30,
  ) {
    this.group = repoKey(common)
    this.state = {
      ...loc,
      branch: '',
      head: '',
      upstream: '',
      ahead: '',
      files: [],
      refs: [],
      excludedRefs: [...defaultExcludedRefs],
      remotes: [],
      operation: '',
      draft: '',
      identity: '',
      account: '',
    }
  }
  static async open(runner: Runner, at: Location, stall?: () => number, options?: Options) {
    const fields = lines(
      await runner.text(at, ['rev-parse', '--show-toplevel', '--absolute-git-dir', '--git-common-dir'], {
        label: tr('Open Repository'),
        ...options,
      }),
    )
    if (fields.length !== 3) throw Error(tr('Select a Git working tree'))
    return new Repository(
      resolvePath(at, fields[0]),
      resolvePath(at, fields[1]),
      resolvePath(at, fields[2]),
      runner,
      stall,
    )
  }
  get key() {
    return repoKey(this.loc)
  }
  file(s: string) {
    return resolvePath(this.loc, relative(s, !this.loc.host))
  }
  run(argv: string[], opt: Options = {}) {
    return this.runner.text(this.loc, argv, { group: this.group, stall: this.stall(), ...opt })
  }
  async listWorktrees(options: Options) {
    if (this.worktreeListUsesNul === undefined) {
      const version = /^git version (\d+)\.(\d+)/.exec(await this.run(['version'], { ...options, quiet: true }))
      // Git 2.36 added NUL delimiters to the worktree list.
      this.worktreeListUsesNul =
        !version || Number(version[1]) > 2 || (version[1] === '2' && Number(version[2]) >= 36)
    }
    const nulTerminated = this.worktreeListUsesNul
    const args = ['worktree', 'list', '--porcelain']
    if (nulTerminated) args.push('-z')
    const list = await this.run(args, options)
    return parseWorktrees(list, nulTerminated).map((tree) => ({
      ...tree,
      current: repoKey(resolvePath(this.loc, tree.name)) === this.key,
    }))
  }
  async refresh(full = true) {
    const options = { background: true, label: tr('Refresh Repository') }
    const read = (argv: string[]) => this.run(argv, options)
    const next = parseStatus(await read(['status', '--porcelain=v2', '--branch', '-z', '-uall']))
    if (full || next.head !== this.state.head || next.branch !== this.state.branch) {
      const [heads, remotes, worktrees, stashes, config] = await Promise.all([
        read([
          'for-each-ref',
          '--format=%(refname)%00%(objectname)%00%(upstream:short)%00%(*objectname)',
          'refs/heads',
          'refs/remotes',
          'refs/tags',
        ]),
        read(['remote']),
        this.listWorktrees(options),
        read(['stash', 'list', '--format=%H%x00%gd%x00%s']),
        this.run(['config', '--get-regexp', '^user[.](name|email)$'], { background: true, ok: [1] }),
      ])
      const refs: Ref[] = []
      for (const s of lines(heads)) {
        const [name, hash, note, peeled] = s.split('\0')
        if (excluded(name, this.state.excludedRefs)) continue
        refs.push({
          name: name.replace(/^refs\/(heads|remotes|tags)\//, ''),
          type: name.startsWith('refs/heads/') ? 'branch' : name.startsWith('refs/tags/') ? 'tag' : 'remote',
          oid: peeled || hash,
          note,
        })
      }
      for (const s of lines(stashes)) {
        const [hash, name, note] = s.split('\0')
        refs.push({ type: 'stash', name, oid: hash, note })
      }
      refs.push(...worktrees)
      const identity = Object.fromEntries(
        lines(config).map((x) => [x.split(' ')[0], x.slice(x.indexOf(' ') + 1)]),
      )
      Object.assign(this.state, {
        refs,
        remotes: lines(remotes),
        identity: [identity['user.name'], identity['user.email']].filter(Boolean).join(' · '),
      })
    }
    Object.assign(this.state, next)
  }
  private allRefs() {
    // Exclude starting refs before walking the graph. Shared ancestors remain
    // reachable and --skip/-n count only commits in the visible history.
    return [...(this.state.excludedRefs ?? defaultExcludedRefs).map((ref) => '--exclude=' + ref), '--all']
  }
  async history(skip: number, filter: string | string[], query: string, file: string, limit = 160) {
    const args = ['log', logFormat, '-z', '--topo-order', '--skip=' + Math.max(0, skip | 0), '-n' + limit]
    if (file) args.push('--follow')
    if (query) {
      if (query.startsWith('author:')) args.push('-i', '--fixed-strings', '--author=' + query.slice(7))
      else if (isCommitQuery(query)) filter = query
      else args.push('-i', '--fixed-strings', '--grep=' + query)
    }
    const tips = Array.isArray(filter) ? [...new Set(filter.map(oid))] : filter ? [valid(filter)] : []
    // One traversal gives the union in topological order, with shared ancestors
    // counted once. Read large selections via stdin to avoid argv length limits.
    let input: string | undefined
    if (tips.length > 1) {
      args.push('--stdin')
      input = tips.join('\n') + '\n'
    } else if (tips.length) args.push(tips[0])
    else if (!file) {
      args.push(...this.allRefs())
      if (this.state.head) args.push('HEAD')
    } else if (!this.state.head) return []
    args.push('--')
    if (file) args.push(relative(file, !this.loc.host))
    return parseLog(await this.run(args, { label: tr('Read Commit History'), quiet: true, input }))
  }
  async extra(type: 'log' | 'module'): Promise<Ref[]> {
    if (type === 'module') {
      const list = await this.run(['ls-files', '--stage', '-z'], { quiet: true })
      return list
        .split('\0')
        .filter((x) => x.startsWith('160000 '))
        .map((x) => ({ name: x.slice(x.indexOf('\t') + 1), oid: x.split(' ')[1], type }))
    }
    if (!this.state.head) return []
    return lines(await this.run(['reflog', '--format=%H%x00%gd%x00%gs', ...this.allRefs()], { quiet: true })).map(
      (x) => {
        const [hash, name, note] = x.split('\0')
        return { type, name, oid: hash, note }
      },
    )
  }
  async tree(hash: string, directory = ''): Promise<TreeEntry[]> {
    const spec = oid(hash) + (directory ? ':' + relative(directory, !this.loc.host) : '')
    const output = await this.run(['ls-tree', '-z', spec, '--'], { quiet: true, label: tr('File Tree') })
    return output
      .split('\0')
      .filter(Boolean)
      .map((line) => {
        // The first tab separates metadata. Subsequent tabs belong to the filename.
        const tab = line.indexOf('\t')
        const [mode, type, id] = line.slice(0, tab).split(' ')
        const name = line.slice(tab + 1)
        if (
          tab < 0 ||
          !name ||
          name.includes('/') ||
          (type !== 'blob' && type !== 'tree' && type !== 'commit')
        )
          throw Error(tr('Invalid tree entry'))
        return { mode, type, oid: oid(id), name }
      })
  }
  async detail(hash: string, from = ''): Promise<CommitDetail> {
    const summary = await this.run(['show', '-s', '--format=%P%n%an <%ae>%n%ai%n%B', oid(hash)])
    const [names, author, date, ...body] = summary.split('\n')
    const parents = names ? names.split(' ') : []
    const base = from ? oid(from) : parents[0] || ''
    const files = await this.changedFiles(hash, base)
    return { hash, base, parents, author, date, body: body.join('\n').trim(), files }
  }
  async changedFiles(hash: string, base: string) {
    oid(hash)
    if (base) oid(base)
    const revs = base ? [base, hash] : [hash]
    const files = changes(
      await this.run(
        ['diff-tree', '--no-commit-id', '--root', '-r', '-M', '--name-status', '-z', ...revs, '--'],
        { quiet: true },
      ),
    )
    const byName = new Map(files.map((f) => [f.file, f]))
    const nums = (
      await this.run(
        ['diff-tree', '--no-commit-id', '--root', '-r', '-M', '--numstat', '-z', ...revs, '--'],
        { quiet: true },
      )
    ).split('\0')
    for (let i = 0; i < nums.length && nums[i]; i++) {
      const [plus, minus, ...rest] = nums[i].split('\t')
      let name = rest.join('\t')
      if (!name) {
        i++
        name = nums[++i]
      }
      const f = byName.get(name)
      if (f) Object.assign(f, { plus, minus })
    }
    return files
  }
  async diff(f: FileChange, hash = '', base = '') {
    const paths = [...new Set([f.old, f.file].filter(Boolean).map((x) => relative(x!, !this.loc.host)))]
    let args = ['diff', ...diffOptions]
    if (f.area === 'history') {
      if (base) args.push(oid(base), oid(hash))
      else
        return this.run(['show', '--format=', '--root', ...diffOptions, oid(hash), '--', ...paths], {
          quiet: true,
        })
    } else if (f.area === 'index') args.push('--cached')
    else if (f.kind === '?')
      return this.run([...args, '--no-index', '--', '/dev/null', paths[0]], { ok: [1], quiet: true })
    else if (f.area === 'conflicts') args.push('--ours')
    return this.run([...args, '--', ...paths], { quiet: true })
  }
  // Empty revision means an absent side. Only undefined reads the working file.
  async comparison(f: FileChange, hash = '', base = '', conflict?: 'ours' | 'theirs') {
    if (f.area === 'conflicts') {
      if (!this.state.files.some((x) => x.area === 'conflicts' && x.file === f.file))
        throw Error(tr('The file has no conflicts'))
      const stages = await this.run(['ls-files', '-u', '-z', '--', relative(f.file, !this.loc.host)], {
        quiet: true,
      })
      const available = new Set(stages.split('\0').map((entry) => entry.split('\t', 1)[0].split(' ')[2]))
      const stage = (n: string) => (available.has(n) ? ':' + n : '')
      const label =
        conflict === 'ours'
          ? tr('Base ↔ Ours')
          : conflict === 'theirs'
            ? tr('Base ↔ Theirs')
            : tr('Ours ↔ Theirs')
      return { from: stage(conflict ? '1' : '2'), to: stage(conflict === 'ours' ? '2' : '3'), label }
    }
    const index = f.area === 'index',
      history = f.area === 'history'
    const from = ['A', '?'].includes(f.kind) ? '' : history ? base : index ? 'HEAD' : ':'
    const to = f.kind === 'D' ? '' : history ? oid(hash) : index ? ':' : undefined
    const label = history
      ? (base ? base.slice(0, 8) : tr('Initial Version')) + ' ↔ ' + hash.slice(0, 8)
      : index
        ? tr('Staged')
        : tr('Working Tree')
    return { from, to, label }
  }
  async blob(rev: string, file: string) {
    if (!rev) return ''
    if (!['HEAD', ':', ':1', ':2', ':3'].includes(rev)) oid(rev)
    const spec = (rev === ':' ? '' : rev) + ':' + relative(file, !this.loc.host)
    const out = await this.run(['cat-file', 'blob', spec], { quiet: true, limit: 32 * 1024 * 1024 })
    if (out.includes('\0')) throw Error(tr('Cannot open a binary file as text'))
    return out
  }
  async patch(f: FileChange, previous: string, indices: number[], action: 'stage' | 'unstage' | 'discard') {
    if (
      !['changes', 'index'].includes(f.area) ||
      !(f.kind === 'M' || (action === 'stage' && f.kind === '?')) ||
      (action === 'unstage') !== (f.area === 'index')
    )
      throw Error(tr('Only plain text changes are supported'))
    const now = await this.diff(f)
    if (now !== previous) throw Error(tr('The file changed. Refresh and select the lines again.'))
    const input = selectedPatch(now, indices, action !== 'stage')
    const args = [
      'apply',
      '--whitespace=nowarn',
      ...(action === 'stage' ? [] : ['--reverse']),
      ...(action === 'discard' ? [] : ['--cached']),
    ]
    await this.run([...args, '--check', '-'], { input, write: true })
    await this.run([...args, '-'], { input, write: true, label: tr('Apply Selected Changes') })
  }
  async rebasePlan(base: string) {
    if (!this.state.head) return []
    const range = oid(base) + '..' + this.state.head
    await this.run(['merge-base', '--is-ancestor', base, this.state.head])
    const list = parseLog(await this.run(['log', '--reverse', logFormat, '-z', range, '--'], { quiet: true }))
    if (list.some((x) => x.parents.length > 1))
      throw Error(
        tr(
          'This range contains merge commits. Select a linear history or rebase with merge preservation in the terminal.',
        ),
      )
    return list.map((x) => ({ oid: x.oid, subject: x.subject, action: 'pick' }))
  }
  async rebase(base: string, steps: Step[]) {
    const plan = await this.rebasePlan(base)
    if (
      !plan.length ||
      plan
        .map((x) => x.oid)
        .sort()
        .join() !==
        steps
          .map((x) => x.oid)
          .sort()
          .join()
    )
      throw Error(tr('The commit range changed'))
    const todo: string[] = []
    for (const s of steps) {
      if (!['pick', 'reword', 'edit', 'squash', 'fixup', 'drop'].includes(s.action))
        throw Error(tr('Invalid rebase action'))
      if (s.action === 'reword') {
        if (!s.message?.trim()) throw Error(tr('Enter a new commit message'))
        todo.push(
          'pick ' + oid(s.oid),
          'exec printf %s ' +
            quote(Buffer.from(s.message).toString('base64')) +
            ' | base64 -d | git commit --amend -F -',
        )
      } else todo.push(s.action + ' ' + oid(s.oid))
    }
    if (todo.join('\n').length > 24000)
      throw Error(tr('Rebase range too large. Split the operation into smaller steps.'))
    const editor = 'sh -c ' + quote('printf "%s\\n" ' + quote(todo.join('\n')) + ' > "$1"') + ' -'
    await this.run(['rebase', '-i', oid(base)], {
      env: { GIT_SEQUENCE_EDITOR: editor },
      write: true,
      label: tr('Interactive Rebase'),
    })
  }
}
