import { tr } from '../i18n'
import type { Location } from '../types'
export type Area = 'changes' | 'index' | 'conflicts' | 'history'
export type DetailsPosition = 'bottom' | 'right'
export type CommandProgress = 'In Queue' | 'Waiting for authorization' | 'Running' | 'Finished'
export interface CommitDetail {
  hash: string
  parents: string[]
  base: string
  body: string
  author: string
  date: string
  files: FileChange[]
}
export interface TreeEntry {
  name: string
  type: 'blob' | 'tree' | 'commit'
  oid: string
  mode: string
}
export interface FileChange {
  file: string
  old?: string
  kind: string
  area: Area
  plus?: string
  minus?: string
}
export interface Ref {
  name: string
  oid: string
  type: 'branch' | 'remote' | 'tag' | 'stash' | 'worktree' | 'log' | 'module'
  note?: string
}
export interface Worktree extends Ref {
  type: 'worktree'
  primary: boolean
  detached: boolean
  locked: boolean
  missing: boolean
  current?: boolean
  unavailable?: boolean
  dirty?: number
  conflicts?: number
  ahead?: number
  behind?: number
  added?: number
  deleted?: number
}
export type WorktreeOverview = { base: string; trees: Worktree[]; unmerged: string[] }
export function parseWorktrees(text: string, nulTerminated = true): Worktree[] {
  const trees: Worktree[] = []
  const records = nulTerminated ? text.split('\0\0') : text.split(/\r?\n\r?\n/)
  for (const [i, record] of records.entries()) {
    const [root, ...fields] = nulTerminated ? record.split('\0') : record.split(/\r?\n/)
    if (!root.startsWith('worktree ') || fields.includes('bare')) continue
    // Older Git prints paths with embedded newlines verbatim. Skip truncated paths.
    if (!nulTerminated && !/^HEAD (?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(fields[0] ?? '')) continue
    const field = (key: string) => fields.find((s) => s === key || s.startsWith(key + ' '))
    const head = field('HEAD')?.slice(5) || ''
    const detached = fields.includes('detached')
    trees.push({
      type: 'worktree',
      name: root.slice(9),
      oid: /^0+$/.test(head) ? '' : head,
      note: detached ? 'detached' : field('branch')?.slice('branch refs/heads/'.length),
      primary: i === 0,
      detached,
      locked: !!field('locked'),
      missing: !!field('prunable'),
    })
  }
  return trees
}
export const isCommitQuery = (query: string) => /^[0-9a-f]{7,64}$/i.test(query)
export interface Commit {
  oid: string
  parents: string[]
  author: string
  time: number
  subject: string
}
export interface State extends Location {
  branch: string
  upstream: string
  ahead: string
  head: string
  files: FileChange[]
  refs: Ref[]
  excludedRefs?: string[]
  remotes: string[]
  operation: string
  account: string
  draft: string
  identity: string
  smartCommit?: SmartCommit
}

export interface SmartCommit {
  enabled: boolean
  suggest: boolean
  trackedOnly: boolean
}

export type AfterCommit = 'push' | 'sync'

export function commitScope(state: State, amend = false) {
  if (state.files.some((file) => file.area === 'conflicts')) return
  if (amend && (!state.head || (state.operation && state.operation !== 'rebase'))) return
  if (!amend && state.operation) return 'continue'
  if (state.files.some((file) => file.area === 'index')) return 'index'
  const options = state.smartCommit
  if (
    (options?.enabled || (!amend && options?.suggest)) &&
    state.files.some((file) => file.area === 'changes' && (!options.trackedOnly || file.kind !== '?'))
  )
    return options.trackedOnly ? 'tracked' : 'all'
  if (amend) return 'index'
}

export type ActivitySource = 'user' | 'background' | 'browse'

export interface Activity extends Location {
  id: number
  label: string
  command: string
  background: boolean
  source: ActivitySource
  queued: number
  started?: number
  ended?: number
  last: number
  status:
    | 'In Queue'
    | 'Running'
    | 'Waiting for authorization'
    | 'Canceled'
    | 'Succeeded'
    | 'Failed'
    | 'Result unknown'
  code?: number
  output: string
  retry: boolean
  stall: number
}
export type Source = {
  type: 'github' | 'gcm' | 'token' | 'agent' | 'server'
  id?: string
  name: string
  accountId?: string
}
export interface AccountDiscovery {
  github: { id: string; label: string }[] | null
  gcm: string[] | null
  agent: number | null
}
export interface Binding extends Location {
  push?: boolean
  inherited?: string
  remote: string
  url: string
  source: Source
  approved: boolean
  scope: string
}
export interface AccountData {
  defaults?: { global: string; hosts: Record<string, string>; repos: Record<string, string> }
  sources: Source[]
  bindings: Binding[]
  repos: (Location & {
    key: string
    identity: string
    remotes: string[]
    workspace?: boolean
    nativeFetch?: boolean
    access?: Record<string, { fetch: string; push: string }>
  })[]
}
export type Step = { oid: string; action: string; subject: string; message?: string }
export type Hunk = { header: string; lines: string[]; start: number }
export function hunks(diff: string) {
  const parts = diff.split('\n')
  if (parts.at(-1) === '') parts.pop()
  const result: Hunk[] = []
  for (const [i, line] of parts.entries()) {
    if (line.startsWith('@@ ')) result.push({ header: line, lines: [], start: i })
    else if (result.length) result[result.length - 1].lines.push(line)
  }
  return result
}
// Keep the raw patch and its indices in the extension host. Native picker rows
// address the same change even when a hunk contains both deletions and additions.
export function patchChoices(diff: string) {
  const choices: { label: string; description: string; indices: number[] }[] = []
  for (const h of hunks(diff)) {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)/.exec(h.header)
    if (!match) throw Error(tr('Unsupported patch format'))
    let before = Number(match[1]),
      after = Number(match[2])
    const indices: number[] = []
    choices.push({
      label: '$(diff) ' + tr('Entire Hunk') + '  −' + before + '  +' + after,
      description: match[3].trim(),
      indices,
    })
    for (const [i, line] of h.lines.entries()) {
      const sign = line[0]
      if (sign === '\\') continue
      if (sign === '+' || sign === '-') {
        const n = h.start + i + 1
        indices.push(n)
        choices.push({
          label: sign === '+' ? '$(add) ' + after : '$(remove) ' + before,
          description: line.slice(1, 301).replaceAll('$(', '\\$('),
          indices: [n],
        })
      }
      if (sign !== '+') before++
      if (sign !== '-') after++
    }
  }
  return choices
}
export function selectedPatch(diff: string, indices: number[], reverse: boolean) {
  const lines = diff.split('\n'),
    blocks = hunks(diff),
    selected = new Set(indices)
  if (!blocks.length || !indices.length) throw Error(tr('Select changed lines first'))
  const patch = lines.slice(0, blocks[0].start).filter((x) => !x.startsWith('index '))
  const creating = patch.some((x) => x.startsWith('new file mode ')) && !reverse
  if (patch.some((x) => /^(deleted file|rename |copy |old mode|new mode)/.test(x)))
    throw Error(tr('Apply deletes, renames and mode changes to the whole file'))
  let delta = 0,
    count = 0
  for (const h of blocks) {
    const m = h.header.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if (!m) throw Error(tr('Unsupported patch format'))
    const out: string[] = []
    let touched = false,
      omitted = false,
      a = 0,
      b = 0
    for (const [j, x] of h.lines.entries()) {
      if (x.startsWith('\\')) {
        if (!omitted) out.push(x)
        continue
      }
      const change = /^[+-]/.test(x)
      const pick = change && selected.has(h.start + j + 1)
      omitted = change && !pick && x[0] === (reverse ? '-' : '+')
      if (omitted) continue
      const row = change && !pick ? ' ' + x.slice(1) : x
      if (row[0] !== '+') a++
      if (row[0] !== '-') b++
      if (pick) touched = true
      out.push(row)
    }
    if (!touched) continue
    count++
    const base = Number(m[reverse ? 2 : 1])
    const old = reverse ? base + delta : base,
      next = creating ? 1 : reverse ? base : base + delta
    patch.push('@@ -' + old + ',' + a + ' +' + next + ',' + b + ' @@', ...out)
    delta += reverse ? a - b : b - a
  }
  if (!count) throw Error(tr('The selection contains no valid changes'))
  return patch.join('\n') + '\n'
}
export function parseStatus(text: string) {
  let branch = '',
    upstream = '',
    ahead = '',
    head = ''
  const files: FileChange[] = []
  const all = text.split('\0')
  for (let i = 0; i < all.length; i++) {
    const record = all[i]
    if (record.startsWith('# branch.head ')) branch = record.slice(14)
    if (record.startsWith('# branch.oid ')) head = record.slice(13).replace('(initial)', '')
    if (record.startsWith('# branch.upstream ')) upstream = record.slice(18)
    if (record.startsWith('# branch.ab ')) ahead = record.slice(12)
    if (record.startsWith('? ')) files.push({ file: record.slice(2), area: 'changes', kind: '?' })
    if (!/^[12u] /.test(record)) continue
    const [type, xy] = record.split(' ', 2)
    const file = record
      .split(' ')
      .slice(type === 'u' ? 10 : type === '2' ? 9 : 8)
      .join(' ')
    const old = type === '2' ? all[++i] : undefined
    if (type === 'u') files.push({ area: 'conflicts', file, kind: xy })
    else {
      if (xy[0] !== '.') files.push({ area: 'index', kind: xy[0], file, old })
      if (xy[1] !== '.')
        files.push({ area: 'changes', kind: xy[1], file, old: xy[0] === '.' ? old : undefined })
    }
  }
  return { branch, head, upstream, ahead, files }
}
export function parseLog(text: string): Commit[] {
  const all = text.split('\0'),
    commits: Commit[] = []
  for (let i = 0; i + 4 < all.length; i += 5) {
    const [oid, parents, author, time, subject] = all.slice(i, i + 5)
    commits.push({ oid, parents: parents ? parents.split(' ') : [], author, time: Number(time), subject })
  }
  return commits
}
export function changes(text: string) {
  const a = text.split('\0'),
    files: FileChange[] = []
  for (let i = 0; i < a.length && a[i];) {
    const kind = a[i++][0],
      old = 'RC'.includes(kind) ? a[i++] : undefined
    files.push({ kind, file: a[i++], old, area: 'history' })
  }
  return files
}
type Route = {
  source: string
  target: string
  from: number
  index: number
  color: number
  first: boolean
  dashed?: true
}

// Every edge spans two row centres. Keep separate routes to a shared parent
// until its own row, even when two children are waiting for the same oid.
export function graph(
  commits: (Pick<Commit, 'oid' | 'parents'> & { tree?: Worktree })[],
  head = '',
  more = false,
  colorCount = 7,
) {
  const positions = new Map(commits.map((c, i) => [c.oid, i]))
  const current = positions.get(head) ?? 0
  let routes: Route[] = []
  let nextColor = 1
  function allocate() {
    const occupied = new Set(routes.map((r) => r.index))
    let index = 1
    while (occupied.has(index)) index++
    // Reusing a column must not recycle the previous branch's colour.
    const active = new Set(routes.map((r) => r.color))
    for (let n = 1; n < colorCount; n++) {
      const color = nextColor
      nextColor = (nextColor % (colorCount - 1)) + 1
      if (!active.has(color) || n === colorCount - 1) return { index, color }
    }
    return { index, color: 0 }
  }
  return commits.map((c, i) => {
    const incoming = routes.filter((r) => r.target === c.oid)
    // HEAD and its first-parent chain stay on the left, including when a
    // newer independent branch is first in Git's topological order.
    const primary = incoming.find((r) => r.index === 0) ?? incoming.find((r) => r.first) ?? incoming[0]
    const { index, color } =
      i === current || (!routes.length && i > current) ? { index: 0, color: 0 } : (primary ?? allocate())
    const edges = routes.map((r) => {
      const ends = r.target === c.oid
      return {
        // Keep the child, even on intermediate rows where the lane just passes through.
        source: r.source,
        from: r.from,
        to: ends ? index : r.index,
        color: ends && r.from !== r.index ? color : r.color,
        ...(r.dashed && { dashed: true }),
      }
    })
    routes = routes.filter((r) => r.target !== c.oid)
    for (const route of routes) route.from = route.index
    for (const [p, target] of c.parents.entries()) {
      const dest = positions.get(target)
      // Search and file history may omit the real parent. Never connect to
      // an unrelated result or keep a missing parent alive indefinitely.
      if (dest === undefined ? !more : dest <= i) continue
      const first = p === 0
      const lane = first ? { index, color } : allocate()
      routes.push({ source: c.oid, target, from: index, ...lane, first, dashed: c.tree ? true : undefined })
    }
    const width = 1 + Math.max(index, ...edges.map((e) => Math.max(e.from, e.to)))
    return { index, color, edges, width }
  })
}
