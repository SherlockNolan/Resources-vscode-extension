import type { Ref } from './model'

export type Section = Ref['type']
const sections: Section[] = ['worktree', 'branch', 'remote', 'stash', 'tag', 'log', 'module']
export type Weights = Partial<Record<Section, number>>
export const defaultColumns = { worktree: false, author: true, date: true, commit: true }
export type HistoryColumns = typeof defaultColumns
export interface NavigationLayout {
  columns: HistoryColumns
  order: Section[]
  hidden: Section[]
  closed: Section[]
  folders: string[]
  weights: Weights
  flat: boolean
  sort: 'default' | 'asc' | 'desc'
}

// Both sides of the webview boundary accept only known sections and bounded preferences.
export function navigationLayout(raw?: Partial<NavigationLayout> | null): NavigationLayout {
  const list = (value: unknown, fallback: Section[] = []) =>
    Array.isArray(value) ? [...new Set<Section>(value.filter((x) => sections.includes(x)))] : fallback
  const order = list(raw?.order)
  const weights: Weights = {}
  const columns = { ...defaultColumns }
  for (const key of Object.keys(columns) as (keyof HistoryColumns)[]) {
    const value = raw?.columns?.[key]
    if (typeof value === 'boolean') columns[key] = value
  }
  for (const key of sections) {
    if (!order.includes(key)) order.push(key)
    const v = raw?.weights?.[key]
    if (typeof v === 'number' && Number.isFinite(v)) weights[key] = Math.min(10000, Math.max(0, v))
  }
  return {
    columns,
    order,
    weights,
    hidden: list(raw?.hidden),
    closed: list(raw?.closed, ['log', 'module']),
    folders: Array.isArray(raw?.folders)
      ? raw.folders
          .filter((x) => typeof x === 'string' && /^(branch|remote)\//.test(x) && x.length <= 1024)
          .slice(-512)
      : [],
    flat: raw?.flat === true,
    sort: raw?.sort === 'asc' || raw?.sort === 'desc' ? raw.sort : 'default',
  }
}
