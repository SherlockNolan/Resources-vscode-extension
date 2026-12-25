import { tr } from '../i18n'
import type { Location } from '../types'
export type Area = 'changes' | 'index' | 'conflicts' | 'history'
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
  remotes: string[]
  operation: string
  account: string
  draft: string
  identity: string
}
export interface Activity extends Location {
  id: number
  label: string
  command: string
  background: boolean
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
export type Source = { type: 'gcm' | 'token' | 'agent' | 'server'; id?: string; name: string }
export interface Binding extends Location {
  remote: string
  url: string
  source: Source
  approved: boolean
  scope: string
}
export interface AccountData {
  sources: Source[]
  bindings: Binding[]
  repos: (Location & { key: string; identity: string; remotes: string[] })[]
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
export function graph(commits: Commit[]) {
  const lanes: string[] = []
  return commits.map((c) => {
    let index = lanes.indexOf(c.oid)
    if (index < 0) {
      index = lanes.length
      lanes.push(c.oid)
    }
    const before = [...lanes]
    lanes.splice(index, 1)
    let offset = 0
    for (const parent of c.parents) if (!lanes.includes(parent)) lanes.splice(index + offset++, 0, parent)
    const edges = before.flatMap((x, i) =>
      (i === index ? c.parents : [x]).map((p) => ({ from: i, to: lanes.indexOf(p) })),
    )
    return { index, edges, width: Math.max(before.length, lanes.length) }
  })
}
