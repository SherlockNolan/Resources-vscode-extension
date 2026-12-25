import type { ProcessRow } from '../types'
export type ProcessView = 'list' | 'apps' | 'tree'
export type ProcessSort = 'cpu' | 'mem' | 'vram' | 'pid' | 'gpu' | 'read' | 'write'
export type ProcessEntry = { row: ProcessRow; depth: number; key: string; group?: number; branch?: boolean }
const id = (r: ProcessRow) => r.processKey || 'host:' + r.pid
export function processEntries(
  rows: ProcessRow[],
  mode: ProcessView,
  sort: ProcessSort,
  toggled: Set<string>,
): ProcessEntry[] {
  const order = (a: ProcessRow, b: ProcessRow) =>
    (b[sort] ?? -1) - (a[sort] ?? -1) || (b.cpu ?? 0) - (a.cpu ?? 0) || a.pid - b.pid
  const entry = (row: ProcessRow, depth = 0) => ({ row, depth, key: id(row) })
  const result: ProcessEntry[] = []
  if (mode === 'list') return [...rows].sort(order).map((r) => entry(r))
  if (mode === 'apps') {
    const groups = new Map<string, ProcessRow[]>()
    for (const r of rows) {
      const key = r.driverOnly ? id(r) : r.path || r.name || id(r)
      const members = groups.get(key) ?? []
      members.push(r)
      groups.set(key, members)
    }
    const summaries = [...groups].map(([key, members]) => {
      if (members.length === 1) return { header: entry(members[0]), members }
      const sum = (field: 'mem' | 'cpu' | 'vram' | 'read' | 'write') =>
        members.reduce((n, r) => n + (r[field] ?? 0), 0)
      const row: ProcessRow = {
        pid: 0,
        name: members[0].name,
        user: '',
        gpus: [],
        vram: sum('vram'),
        mem: sum('mem'),
        cpu: sum('cpu'),
        gpu: Math.max(...members.map((m) => m.gpu ?? 0)),
        read: members.some((r) => r.read != null) ? sum('read') : null,
        write: members.some((r) => r.write != null) ? sum('write') : null,
      }
      return { header: { row, key: 'app:' + key, depth: 0, group: members.length, branch: true }, members }
    })
    for (const { header, members } of summaries.sort((a, b) => order(a.header.row, b.header.row))) {
      result.push(header)
      if (members.length > 1 && toggled.has(header.key))
        for (const r of members.sort(order)) result.push(entry(r, 1))
    }
    return result
  }
  const byId = new Map(rows.filter((r) => !r.driverOnly).map((r) => [r.pid, r]))
  const children = new Map<ProcessRow, ProcessRow[]>()
  const roots: ProcessRow[] = []
  for (const r of [...rows].sort(order)) {
    const parent = r.ppid ? byId.get(r.ppid) : undefined
    if (!parent || parent === r || Number(parent.startTicks) > Number(r.startTicks)) roots.push(r)
    else {
      const siblings = children.get(parent) ?? []
      siblings.push(r)
      children.set(parent, siblings)
    }
  }
  const seen = new Set<ProcessRow>()
  // Discard cycles from racing process snapshots without recursive traversal.
  const visit = (root: ProcessRow) => {
    const stack = [{ row: root, depth: 0, hidden: false }]
    while (stack.length) {
      const { row, depth, hidden } = stack.pop()!
      if (seen.has(row)) continue
      seen.add(row)
      const item = entry(row, depth)
      const kids = children.get(row) ?? []
      if (!hidden) result.push({ ...item, branch: kids.length > 0 })
      for (let i = kids.length - 1; i >= 0; --i)
        stack.push({ row: kids[i], depth: depth + 1, hidden: hidden || toggled.has(item.key) })
    }
  }
  for (const root of roots) visit(root)
  for (const row of rows) if (!seen.has(row)) visit(row)
  return result
}
