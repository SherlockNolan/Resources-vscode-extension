import { tr } from '../i18n'
import { parseStatus, type Worktree, type WorktreeOverview } from './model'
import { oid, repoKey, Repository, resolvePath } from './repository'
import { command } from './runner'

const read = {
  quiet: true,
  background: true,
  get label() {
    return tr('Refresh Worktrees')
  },
}
const changed = () => Error(tr('Worktree changed. Refresh and try again.'))

async function registered(r: Repository) {
  const list = await r.run(['worktree', 'list', '--porcelain', '-z'], read)
  return r.worktrees(list)
}

// A removed checkout may now be inside an unrelated repo. Never follow it
// silently or register a preview with SCM, auto-fetch or the repository list.
async function checkout(r: Repository, tree: Worktree) {
  const loc = resolvePath(r.loc, tree.name)
  const other = await Repository.open(r.runner, loc, r.stall, read)
  if (other.group !== r.group || other.key !== repoKey(loc)) throw changed()
  return other
}

async function status(other: Repository, tree: Worktree, includeIgnored = false) {
  const raw = await other.run(
    [
      '--no-optional-locks',
      'status',
      '--porcelain=v2',
      '--branch',
      '--no-ahead-behind',
      '-z',
      '-uall',
      ...(includeIgnored ? ['--ignored=matching', '--ignore-submodules=none'] : []),
    ],
    read,
  )
  const live = parseStatus(raw)
  if (live.head !== tree.oid || live.branch !== (tree.detached ? '(detached)' : tree.note)) throw changed()
  if (includeIgnored && (live.files.length || raw.split('\0').some((line) => line.startsWith('! '))))
    throw Error(tr('Worktree contains changes or ignored files. Nothing was removed.'))
  return live
}

export async function inspectWorktree(r: Repository, path: string, expected?: string, removing = false) {
  const tree = (await registered(r)).find((t) => t.name === path)
  if (!tree || tree.missing || (expected !== undefined && expected !== tree.oid)) throw changed()
  if (removing && (tree.primary || tree.current || tree.locked))
    throw Error(tr('Cannot remove the primary, current or locked worktree.'))
  const other = await checkout(r, tree)
  Object.assign(other.state, await status(other, tree, removing))
  return { tree, other }
}

async function distance(r: Repository, base: string, tip: string) {
  if (base === tip) return { ahead: 0, behind: 0 }
  const out = await r.run(['rev-list', '--left-right', '--count', oid(base) + '...' + oid(tip)], read)
  const [behind, ahead] = out.trim().split(/\s+/).map(Number)
  if (!Number.isInteger(ahead) || !Number.isInteger(behind)) throw changed()
  return { ahead, behind }
}

export async function checkMerged(r: Repository, tree: Worktree, name: string) {
  const base = r.state.refs.find((x) => x.type === 'branch' && x.name === name)
  if (!base || tree.detached || tree.note === name || !tree.oid) throw changed()
  const live = (await r.run(['rev-parse', '--verify', 'refs/heads/' + base.name], read)).trim()
  if (live !== base.oid || (await distance(r, live, tree.oid)).ahead !== 0)
    throw Error(tr('Branch is not merged into {0}. Nothing was removed.', name))
}

interface Review {
  confirm: (title: string, detail: string, button?: string) => Promise<void>
  noDirty: (r: Repository) => void
}

export async function mergeWorktree(
  r: Repository,
  path: string,
  expected: string | undefined,
  review: Review,
) {
  const { branch: target, head } = r.state
  const { tree } = await inspectWorktree(r, path, expected)
  if (tree.current || tree.detached || !tree.note || !target || target === '(detached)' || !head)
    throw Error(tr('Select a different worktree with a checked-out branch.'))
  const args = ['merge', '--no-edit', oid(tree.oid)]
  await review.confirm(
    tr('Merge committed changes from {0} into {1}?', tree.note, target),
    [r.loc.host || tr('Local'), path + ' → ' + r.loc.path, command(args)].join('\n'),
    tr('Merge'),
  )
  const source = await inspectWorktree(r, path, tree.oid)
  const dest = parseStatus(
    await r.run(['--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-z'], { quiet: true }),
  )
  if (source.tree.note !== tree.note || source.tree.detached || dest.head !== head || dest.branch !== target)
    throw Error(tr('Branch or commit changed. Select the operation again.'))
  review.noDirty(r)
  if (dest.files.length) throw Error(tr('Commit or stash changes in the current worktree first.'))
  await r.run(args, { write: true, label: tr('Merge Worktree into Current Branch') })
}

export async function removeWorktree(
  r: Repository,
  path: string,
  expected: string | undefined,
  base: string | undefined,
  review: Review,
) {
  const { tree } = await inspectWorktree(r, path, expected, true)
  const args = ['worktree', 'remove', '--', path]
  if (base !== undefined) await checkMerged(r, tree, base)
  await review.confirm(
    tr('Remove this worktree?'),
    [
      r.loc.host || tr('Local'),
      path,
      base ? tr('Merged into {0}', base) : tree.note,
      tree.detached ? tree.oid : tr('The branch will be kept.'),
      command(args),
    ].join('\n'),
  )
  const live = await inspectWorktree(r, path, tree.oid, true)
  if (live.tree.note !== tree.note || live.tree.detached !== tree.detached) throw changed()
  if (base !== undefined) await checkMerged(r, live.tree, base)
  review.noDirty(live.other)
  await r.run(args, { write: true, label: tr('Remove Worktree') })
}

export async function worktreeOverview(
  r: Repository,
  preferred: string,
  signal?: AbortSignal,
): Promise<WorktreeOverview> {
  const branches = r.state.refs.filter((x) => x.type === 'branch')
  const base =
    [preferred, 'main', 'master', r.state.branch]
      .map((name) => branches.find((x) => x.name === name))
      .find(Boolean) ?? branches[0]
  const trees: Worktree[] = await registered(r)
  const unmerged = base
    ? (
        await r.run(
          ['for-each-ref', '--no-merged=' + oid(base.oid), '--format=%(refname:strip=2)', 'refs/heads'],
          read,
        )
      )
        .split(/\r?\n/)
        .filter(Boolean)
    : []
  const distances = new Map<string, Awaited<ReturnType<typeof distance>>>()
  for (const t of trees) {
    signal?.throwIfAborted()
    if (t.missing) continue
    try {
      if (base && t.oid) {
        if (!distances.has(t.oid)) distances.set(t.oid, await distance(r, base.oid, t.oid))
        Object.assign(t, distances.get(t.oid))
      }
      signal?.throwIfAborted()
      const other = t.current ? r : await checkout(r, t)
      const files = t.current && t.oid === r.state.head ? r.state.files : (await status(other, t)).files
      t.dirty = new Set(files.map((f) => f.file)).size
      t.conflicts = files.filter((f) => f.area === 'conflicts').length
      if (!t.conflicts && t.oid && files.some((f) => f.kind !== '?')) {
        // Net tracked changes only. Binary entries and untracked files have no line counts.
        const stats = await other.run(
          ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--numstat', '-z', oid(t.oid), '--'],
          read,
        )
        for (const line of stats.split('\0')) {
          const numbers = /^(\d+)\t(\d+)\t/.exec(line)
          if (!numbers) continue
          t.added = (t.added ?? 0) + Number(numbers[1])
          t.deleted = (t.deleted ?? 0) + Number(numbers[2])
        }
      }
    } catch {
      signal?.throwIfAborted()
      t.unavailable = t.dirty === undefined
    }
  }
  return { base: base?.name || '', trees, unmerged }
}
