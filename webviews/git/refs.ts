import type { Commit, Ref, State, Worktree, WorktreeOverview } from '../../src/git/model'
import type { NavigationLayout, Section } from '../../src/git/navigation'
import { displayLanguage, tr } from '../../src/i18n'

interface Entry {
  label: string
  glyph: string
  detail?: string
  current?: boolean
  title?: string
  ref: Ref
}

export interface Folder {
  id: string
  label: string
  remote: boolean
  count: number
  folders: Map<string, Folder>
  entries: Entry[]
}

export const refKey = (ref: Ref) => ref.type + ':' + ref.name
export const isBranch = (ref: Ref) => ref.type === 'branch' || ref.type === 'remote'
export const isFilterRef = (ref: Ref) => isBranch(ref) || ref.type === 'worktree'
export const directoryName = (name: string) => name.split(/[\\/]/).pop() || name
export const filterLabel = (ref: Ref) => (ref.type === 'worktree' ? directoryName(ref.name) : ref.name)
export function checkoutMap(refs: Ref[]) {
  const map = new Map<string, Ref[]>()
  for (const ref of refs) {
    if (
      ref.type !== 'worktree' ||
      !ref.note ||
      ('missing' in ref && ref.missing) ||
      ('detached' in ref ? ref.detached : ref.note === 'detached')
    )
      continue
    const entries = map.get(ref.note) ?? []
    entries.push(ref)
    map.set(ref.note, entries)
  }
  return map
}

export function branchTitle(ref: Ref, trees?: Ref[]) {
  return (
    ref.name +
    ' · ' +
    (trees?.length
      ? tr('Worktree: {0}', trees.map((t) => t.name).join(', '))
      : tr('Not checked out in any worktree'))
  )
}

export type TreeFilter = 'trees' | 'unmerged'
export type HistoryRow = Commit & { tree?: Worktree }
export const treeLabel = (tree: Worktree) =>
  tree.detached ? tr('Detached at {0}', tree.oid.slice(0, 8)) : tree.note || tree.name
export const merged = (tree: Worktree, base: string) =>
  !!base && !tree.detached && tree.note !== base && tree.ahead === 0

export function scopedBranches(refs: Ref[], mode: TreeFilter, overview?: WorktreeOverview) {
  const names = new Set(
    mode === 'trees'
      ? overview?.trees.filter((t) => !t.missing && !t.detached).map((t) => t.note)
      : overview?.unmerged,
  )
  return refs.filter((x) => x.type === 'branch' && names.has(x.name))
}

// Insert display rows after pagination. Git never receives synthetic IDs or offsets.
export function historyRows(
  commits: Commit[],
  trees: Worktree[],
  refs: Ref[],
  mode?: TreeFilter,
): HistoryRow[] {
  const dirty = new Map<string, HistoryRow[]>()
  // Local paths and branch names remain separate selections even at a shared HEAD.
  const selected = new Set(refs.map(refKey))
  for (const t of trees) {
    if (!t.dirty || t.missing || t.unavailable) continue
    if (mode ? t.detached || !selected.has('branch:' + t.note) : refs.length && !selected.has(refKey(t)))
      continue
    const row = {
      oid: refKey(t),
      parents: t.oid ? [t.oid] : [],
      subject: tr('Working Changes'),
      author: '',
      time: 0,
      tree: t,
    }
    dirty.set(t.oid, [...(dirty.get(t.oid) || []), row])
  }
  if (!dirty.size) return commits
  const out = dirty.get('') || []
  for (const c of commits) out.push(...(dirty.get(c.oid) || []), c)
  return out
}

// Limit hover to the loaded commit DAG. No log, checkout or other request on pointer movement.
export function historyFocus(rows: HistoryRow[], ref?: Ref) {
  if (!ref) return
  const tip = ref.type === 'worktree' ? refKey(ref) : ref.oid
  const active = new Set<string>()
  let found = false
  for (const row of rows) {
    if (row.oid === tip || row.oid === ref.oid || active.has(row.oid)) {
      found = true
      active.add(row.oid)
      for (const parent of row.parents) active.add(parent)
    }
  }
  if (found) return { ref, tip, active }
}

// Match RefTree's order, including section moves and collapsed folders. During
// a collapse animation the DOM still contains rows that are no longer selectable.
export function filterRange(
  roots: Record<Section, Folder>,
  layout: NavigationLayout,
  anchor: string,
  target: Ref,
) {
  const rows: Ref[] = []
  const closed = new Set(layout.folders)
  function visit(folder: Folder) {
    for (const child of folder.folders.values()) if (!closed.has(child.id)) visit(child)
    for (const entry of folder.entries) rows.push(entry.ref)
  }
  for (const section of layout.order) {
    if (section !== 'branch' && section !== 'remote' && section !== 'worktree') continue
    if (!layout.hidden.includes(section) && !layout.closed.includes(section)) visit(roots[section])
  }
  const from = rows.findIndex((x) => refKey(x) === anchor)
  const to = rows.indexOf(target)
  if (from < 0 || to < 0) return [target]
  return rows.slice(Math.min(from, to), Math.max(from, to) + 1)
}

function folder(id: string, label: string, remote = false): Folder {
  return { id, label, remote, count: 0, folders: new Map(), entries: [] }
}

function child(root: Folder, name: string, remote = false) {
  let f = root.folders.get(name)
  if (!f) {
    f = folder(root.id + '/' + name, name, remote)
    root.folders.set(name, f)
  }
  return f
}

const glyphs = {
  branch: 'git-branch',
  remote: 'git-branch',
  stash: 'archive',
  worktree: 'worktree',
  tag: 'tag',
  module: 'package',
  log: 'history',
}

// Only the presentation is split. History, checkout and context commands keep the original ref.
export function navigationRefs(
  state: State,
  extra: Partial<Record<Section, Ref[]>>,
  flat: boolean,
  sort: NavigationLayout['sort'],
) {
  const roots: Record<Section, Folder> = {
    branch: folder('branch', ''),
    remote: folder('remote', ''),
    tag: folder('tag', ''),
    stash: folder('stash', ''),
    worktree: folder('worktree', ''),
    log: folder('log', ''),
    module: folder('module', ''),
  }
  const pathKey = (path: string) =>
    !state.host && /^[a-z]:|^\\\\/i.test(path) ? path.replaceAll('\\', '/').toLowerCase() : path
  const currentPath = pathKey(state.path)
  const trees = checkoutMap(state.refs)
  const remotes = [...state.remotes].sort((a, b) => b.length - a.length)
  for (const name of remotes) child(roots.remote, name, true)
  const collator = new Intl.Collator(displayLanguage(), { numeric: true })
  const compare = (a: string, b: string) => (sort === 'desc' ? -1 : 1) * collator.compare(a, b)
  for (const ref of [...state.refs, ...(extra.log || []), ...(extra.module || [])]) {
    const { type, name, note, oid } = ref
    let group = roots[type]
    let label = name,
      detail = oid.slice(0, 7),
      current = false
    if (type === 'remote') {
      const remote = remotes.find((r) => name.startsWith(r + '/')) || name.split('/')[0]
      group = child(group, remote, true)
      label = name.slice(remote.length + 1) || name
      group.count++
    }
    if (!flat && (type === 'branch' || type === 'remote')) {
      const parts = label.split('/')
      label = parts.pop()!
      for (const part of parts) group = child(group, part)
    }
    if (type === 'branch') {
      current = state.branch === name
      detail = [
        note || tr('local only'),
        current ? state.ahead : trees.get(name)?.map(filterLabel).join(', '),
      ]
        .filter(Boolean)
        .join(' · ')
    } else if (type === 'worktree') {
      label = directoryName(name)
      current = 'current' in ref ? ref.current === true : pathKey(name) === currentPath
      const branch = note && note !== 'detached' ? note : detail
      detail = current
        ? [state.branch || branch, state.files.length ? '*' : '', state.ahead].filter(Boolean).join(' ')
        : branch
    } else if (type === 'stash' || type === 'log') detail = note || detail
    const title = type === 'branch' ? branchTitle(ref, trees.get(name)) : undefined
    group.entries.push({ label, glyph: glyphs[type], detail, current, ref, title })
  }
  function order(group: Folder) {
    group.folders = new Map([...group.folders].sort(([a], [b]) => compare(a, b)))
    for (const f of group.folders.values()) order(f)
    group.entries.sort(
      (a, b) =>
        Number(b.current && b.ref.type === 'worktree') - Number(a.current && a.ref.type === 'worktree') ||
        (a.ref.type === 'tag' && sort === 'default' ? compare(b.label, a.label) : compare(a.label, b.label)),
    )
  }
  // Git already returns stashes and reflog entries in reverse chronological order.
  for (const root of [roots.worktree, roots.branch, roots.remote, roots.tag, roots.module]) order(root)
  return roots
}
