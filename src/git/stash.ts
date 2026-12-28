import { createHash, randomUUID } from 'node:crypto'
import { tr } from '../i18n'
import type { Storage } from '../files/storage'
import { hunks, parseStatus, selectedPatch, type FileChange } from './model'
import { oid, resolvePath, type Repository } from './repository'
import type { Options } from './runner'
import { stashable, stashKey, type LineRange, type StashInventory, type StashLine, type StashPick } from './stashModel'

const status = ['status', '--porcelain=v2', '--branch', '-z', '-uall']
const diffOptions = [
  '--binary',
  '--full-index',
  '--no-renames',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '--src-prefix=a/',
  '--dst-prefix=b/',
  '--diff-algorithm=myers',
  '--no-indent-heuristic',
  '-U3',
]
const pathsFor = (f: FileChange) => [...new Set([f.file, ...(f.old ? [f.old] : [])])]
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const stale = () => Error(tr('The stash selection changed. Review the affected files and select them again.'))
const patchVersion = (patch: string) => hash(patch.replace(/^index .*$/gm, ''))
const read = { quiet: true, retry: false as const, label: tr('Prepare Stash') }
type StashFiles = Pick<Storage, 'existing' | 'remove'>

export async function inspectStash(
  r: Repository,
  fs: StashFiles,
  keys?: ReadonlySet<string>,
): Promise<StashInventory> {
  const raw = await r.run(status, read)
  const { head, branch, files } = parseStatus(raw)
  const blocked = !head
    ? tr('Create a commit before stashing changes.')
    : files.some((f) => f.area === 'conflicts')
      ? tr('Resolve merge conflicts before stashing changes.')
      : undefined
  // Porcelain v2 gives the recorded HEAD and index object IDs even when the
  // staged and working changes belong to the same path.
  const recorded = new Map<string, string>()
  const records = raw.split('\0')
  for (let i = 0; i < records.length; i++) {
    const row = records[i].split(' ')
    if (row[0] === '1' || row[0] === '2') {
      const renamed = row[0] === '2'
      const file = row.slice(renamed ? 9 : 8).join(' ')
      recorded.set(file, JSON.stringify([row[3], row[4], row[6], row[7], renamed ? records[++i] : '']))
    }
  }
  const candidates = []
  const eligible = files.filter(
    (f) => stashable(f) && !f.file.endsWith('/') && (!keys || keys.has(stashKey(f))),
  )
  for (let i = 0; i < eligible.length; i += 16) {
    candidates.push(
      ...(await Promise.all(
        eligible.slice(i, i + 16).map(async (change) => {
          const metadata =
            change.area === 'changes'
              ? await Promise.all(
                  pathsFor(change).map(async (file) => {
                    const s = await fs.existing(r.file(file))
                    return s && [s.size, s.mtime, s.mode, s.directory, s.link]
                  }),
                )
              : []
          return { change, stamp: hash(JSON.stringify([change, recorded.get(change.file), metadata])) }
        }),
      )),
    )
  }
  return { head, branch, candidates, blocked }
}

export async function stashDiff(r: Repository, f: FileChange) {
  return r.run(['diff', ...diffOptions, ...(f.area === 'index' ? ['--cached'] : []), '--', f.file], read)
}

export function stashDiffVersion(patch: string) {
  return patchVersion(patch)
}

function* changedLines(patch: string): Generator<StashLine> {
  for (const h of hunks(patch)) {
    const coordinates = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(h.header)
    if (!coordinates) continue
    let original = Number(coordinates[1]),
      modified = Number(coordinates[2])
    for (const [i, line] of h.lines.entries()) {
      const sign = line[0]
      if (sign === '\\') continue
      if (sign === '+' || sign === '-')
        yield {
          index: h.start + i + 1,
          line: sign === '+' ? modified : original,
          side: sign === '+' ? 'modified' : 'original',
          text: line.slice(1),
        }
      if (sign !== '+') original++
      if (sign !== '-') modified++
    }
  }
}

export function stashLineIndices(patch: string, ranges: LineRange[]) {
  if (ranges.length > 100) throw Error(tr('Select changed lines first'))
  const indices: number[] = []
  for (const { index, line, side } of changedLines(patch)) {
    if (ranges.some((r) => r.side === side && r.start <= line && line <= r.end)) indices.push(index)
  }
  return indices
}

export function stashPart(patch: string, indices: number[]) {
  // Build both directions now so unsupported edits fail before they enter the draft.
  selectedPatch(patch, indices, false)
  selectedPatch(patch, indices, true)
  const selected = new Set(indices)
  const preview = []
  for (const line of changedLines(patch)) {
    if (selected.has(line.index)) preview.push(line)
  }
  return {
    version: patchVersion(patch),
    indices,
    preview,
  }
}

async function treeDiff(r: Repository, from: string, to: string, paths?: string[]) {
  if (from === to || paths?.length === 0) return ''
  if (!paths) return r.run(['diff', ...diffOptions, from, to, '--'], read)
  // Keep each argv below shell and Windows limits, including for long paths.
  const batches: string[][] = [[]]
  let size = 0
  for (const file of paths) {
    if (size && size + file.length > 6000) {
      batches.push([])
      size = 0
    }
    batches.at(-1)!.push(file)
    size += file.length + 4
  }
  let patch = ''
  for (const batch of batches) patch += await r.run(['diff', ...diffOptions, from, to, '--', ...batch], read)
  return patch
}

async function splitLayer(r: Repository, from: string, to: string, picks: StashPick[]) {
  const whole = picks.filter((p) => !p.part)
  const files = [...new Set(whole.flatMap((p) => pathsFor(p.change)))]
  let picked = await treeDiff(r, from, to, files)
  let reversed = picked
  for (const { change, part } of picks) {
    if (!part) continue
    if (files.includes(change.file)) throw Error(tr('Review overlapping stash selections.'))
    const diff = await treeDiff(r, from, to, [change.file])
    if (patchVersion(diff) !== part.version) throw stale()
    picked += selectedPatch(diff, part.indices, false)
    reversed += selectedPatch(diff, part.indices, true)
  }
  return { picked, reversed }
}

export async function createStash(
  r: Repository,
  fs: StashFiles,
  expected: Pick<StashInventory, 'head' | 'branch'>,
  picks: StashPick[],
  message: string,
  checkEditors: (paths: string[]) => void,
) {
  if (!picks.length) throw Error(tr('Select changes to stash'))
  if (new Set(picks.map((p) => stashKey(p.change))).size !== picks.length) throw stale()
  return r.runner.withGroup(r.group, () => storeSelection(r, fs, expected, picks, message, checkEditors))
}

async function storeSelection(
  r: Repository,
  fs: StashFiles,
  expected: Pick<StashInventory, 'head' | 'branch'>,
  picks: StashPick[],
  message: string,
  checkEditors: (paths: string[]) => void,
) {
  const name = 'resources-stash-' + randomUUID()
  const temporary = resolvePath(r.dir, name)
  const keys = new Set(picks.map((p) => stashKey(p.change)))
  const run = (args: string[], opt: Options = {}) => r.run(args, { ...read, ...opt })
  // Use Git's path syntax for the index; VS Code uses URI paths for cleanup.
  const env = {
    GIT_INDEX_FILE: (await run(['rev-parse', '--git-path', name])).trim(),
  }
  const check = async () => {
    const live = await inspectStash(r, fs, keys)
    if (live.blocked) throw Error(live.blocked)
    if (live.head !== expected.head || live.branch !== expected.branch) throw stale()
    const byKey = new Map(live.candidates.map((c) => [stashKey(c.change), c]))
    for (const p of picks) {
      const current = byKey.get(stashKey(p.change))
      if (
        !current ||
        current.stamp !== p.stamp ||
        current.change.kind !== p.change.kind ||
        current.change.old !== p.change.old
      )
        throw stale()
    }
  }
  const tempTree = async (tree: string, patch = '', reverse = false, merge = false) => {
    await run(['read-tree', tree || '--empty'], { env })
    if (patch)
      await run(
        [
          'apply',
          '--cached',
          '--whitespace=nowarn',
          ...(reverse ? ['--reverse'] : []),
          ...(merge ? ['--3way'] : []),
          '-',
        ],
        { env, input: patch },
      )
    return oid((await run(['write-tree'], { env })).trim())
  }
  const add = async (tree: string, files: string[]) => {
    await run(['read-tree', tree || '--empty'], { env })
    await run(['add', '--pathspec-from-file=-', '--pathspec-file-nul'], {
      env,
      input: files.join('\0') + '\0',
    })
    return oid((await run(['write-tree'], { env })).trim())
  }
  try {
    for (const { change } of picks) pathsFor(change).forEach((file) => r.file(file))
    const selectedFiles = [...new Set(picks.flatMap((p) => pathsFor(p.change)))]
    checkEditors(selectedFiles)
    await check()
    const head = oid(expected.head)
    // Native Git snapshots tracked changes without updating refs or clearing
    // the real working tree. Its parents record HEAD and the real index.
    const snapshot = (await run(['stash', 'create'])).trim()
    const work = snapshot ? oid(snapshot) : head
    const index = snapshot ? oid((await run(['rev-parse', work + '^2'])).trim()) : head
    if (snapshot && (await run(['rev-parse', work + '^1'])).trim() !== head) throw stale()
    const untracked = picks.filter((p) => p.change.kind === '?').map((p) => p.change.file)
    if (
      untracked.some((file) => picks.some((p) => p.change.kind !== '?' && pathsFor(p.change).includes(file)))
    )
      throw Error(tr('Review overlapping stash selections.'))
    const staged = await splitLayer(
      r,
      head,
      index,
      picks.filter((p) => p.change.area === 'index'),
    )
    const working = await splitLayer(
      r,
      index,
      work,
      picks.filter((p) => p.change.area === 'changes' && p.change.kind !== '?'),
    )
    if (!staged.picked && !working.picked && !untracked.length) throw stale()
    const selectedIndex = await tempTree(head, staged.picked)
    const remainingIndex = await tempTree(index, staged.reversed, true)
    const selectedWorking = await tempTree(index, working.picked)
    const remainingWorking = await tempTree(work, working.reversed, true)
    let selectedTree: string, remainingTree: string
    try {
      // Rebase each unstaged half on its corresponding staged half. A
      // dependency between halves appears as a conflict in the shadow index.
      selectedTree = await tempTree(selectedIndex, await treeDiff(r, index, selectedWorking), false, true)
      remainingTree = await tempTree(remainingIndex, await treeDiff(r, index, remainingWorking), false, true)
    } catch {
      throw Error(
        tr(
          'Some selected changes depend on unselected changes. Select both parts of the affected file and try again.',
        ),
      )
    }
    const workWithUntracked = untracked.length ? await add(work, untracked) : work
    const untrackedTree = untracked.length ? await add('', untracked) : undefined
    const workingEdit = await treeDiff(r, workWithUntracked, remainingTree)
    const indexEdit = await treeDiff(r, index, remainingIndex)
    const apply = (patch: string, cached: boolean, checkOnly: boolean) =>
      patch
        ? run(
            [
              'apply',
              '--whitespace=nowarn',
              ...(cached ? ['--cached'] : []),
              ...(checkOnly ? ['--check'] : []),
              '-',
            ],
            {
              input: patch,
              write: !checkOnly,
            },
          )
        : Promise.resolve('')
    const commit = async (tree: string, parents: string[], text: string) =>
      oid(
        (
          await run(['commit-tree', '--no-gpg-sign', tree, ...parents.flatMap((p) => ['-p', p]), '-F', '-'], {
            input: text + '\n',
          })
        ).trim(),
      )
    const summary = (await run(['show', '-s', '--format=%h %s', head])).trim()
    const branch = expected.branch === '(detached)' ? '(no branch)' : expected.branch
    const label = message.trim()
      ? 'On ' + branch + ': ' + message.trim()
      : 'WIP on ' + branch + ': ' + summary
    const parents = [head, await commit(selectedIndex, [head], 'index on ' + branch + ': ' + summary)]
    if (untrackedTree)
      parents.push(await commit(untrackedTree, [], 'untracked files on ' + branch + ': ' + summary))
    const stash = await commit(selectedTree, parents, label)
    await check()
    checkEditors(selectedFiles)
    await apply(workingEdit, false, true)
    await apply(indexEdit, true, true)
    // Publish the native stash entry before touching real files. Even a
    // disconnect during cleanup leaves the selected bytes recoverable.
    await run(['stash', 'store', '-m', label, stash], { write: true, label: tr('Create Stash') })
    try {
      await apply(workingEdit, false, false)
      await apply(indexEdit, true, false)
    } catch {
      throw Error(
        tr(
          'Stash {0} was saved, but cleanup could not finish. Review Working Tree Changes before retrying.',
          stash.slice(0, 8),
        ),
      )
    }
    return stash
  } finally {
    for (const location of [temporary, resolvePath(r.dir, name + '.lock')])
      await fs.remove(location).catch(() => {})
  }
}
