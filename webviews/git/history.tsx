import React from 'react'
import { displayLanguage, tr } from '../../src/i18n'
import type { Ref } from '../../src/git/model'
import { defaultColumns, type HistoryColumns } from '../../src/git/navigation'
import { icon } from '../common'
import { MenuItem } from '../menu'
import { clippedTitle } from './parts'
import { branchTitle, checkoutMap, directoryName, refKey, type HistoryRow, type historyFocus } from './refs'

const names = { worktree: 'Worktree', author: 'Author', date: 'Date', commit: 'Commit ID' }
export function ColumnOptions({
  columns,
  change,
}: {
  columns: HistoryColumns
  change: (next: HistoryColumns) => void
}) {
  return (
    <>
      {(Object.keys(names) as (keyof HistoryColumns)[]).map((k) => (
        <MenuItem
          key={k}
          label={tr(names[k])}
          checked={columns[k]}
          run={() => change({ ...columns, [k]: !columns[k] })}
        />
      ))}
      <hr />
      <MenuItem label={tr('Reset Columns')} run={() => change(defaultColumns)} />
    </>
  )
}

export type Highlight = ReturnType<typeof historyFocus>
interface Pair {
  branch?: Ref
  tree?: Ref
}

// Match checkouts by ref, not just by SHA. Multiple branches, or even multiple
// checkouts of the same branch, can legitimately point at the same commit.
export function historyLabels(refs: Ref[]) {
  const byHash = new Map<string, Ref[]>()
  const checkouts = checkoutMap(refs)
  const pairs = new Map<string, Pair[]>()
  for (const ref of refs) {
    if (ref.type === 'branch' || ref.type === 'tag' || ref.type === 'remote') {
      const group = byHash.get(ref.oid) ?? []
      group.push(ref)
      byHash.set(ref.oid, group)
    }
    const rows = pairs.get(ref.oid) ?? []
    if (ref.type === 'branch') {
      const trees = checkouts.get(ref.name)
      if (trees) for (const tree of trees) rows.push({ branch: ref, tree })
      else rows.push({ branch: ref })
    } else if (
      ref.type === 'worktree' &&
      'detached' in ref &&
      ref.detached &&
      !('missing' in ref && ref.missing)
    ) {
      rows.push({ tree: ref })
    } else continue
    pairs.set(ref.oid, rows)
  }
  return { byHash, checkouts, pairs }
}
type Labels = ReturnType<typeof historyLabels>

export function historyLayout(width: number, columns: HistoryColumns, right: boolean) {
  const split = columns.worktree
  const stacked = split && width < 540
  const compact = right && !split
  const space = width - (split ? 265 : 0)
  const author = columns.author && !compact && space > 470
  const date = columns.date && !compact && space > 670
  const commit = columns.commit && !compact && space > 300
  const tracks = [
    'var(--graph-width)',
    split && (stacked ? 'minmax(0, 1.45fr)' : 'minmax(132px, 20%)'),
    split && (stacked ? 'minmax(0, 1fr)' : 'minmax(98px, 15%)'),
    !stacked && 'minmax(0, 1fr)',
    author && (space > 670 ? 'minmax(76px, 12%)' : '90px'),
    date && '135px',
    commit && (space > 670 ? '85px' : '77px'),
  ]
    .filter(Boolean)
    .join(' ')
  return { split, stacked, compact, author, date, commit, tracks }
}
type Layout = ReturnType<typeof historyLayout>

// The virtual list and SVG share one set of row boundaries. Only an optional
// checkout column can add lines, including when two tips occupy one commit.
export function historyOffsets(rows: HistoryRow[], labels: Labels, layout: Layout) {
  const offsets = [0]
  for (const row of rows) {
    const count = layout.split ? (row.tree ? 1 : labels.pairs.get(row.oid)?.length || 0) : 0
    const lines = layout.stacked ? count : Math.max(0, count - 1)
    offsets.push(offsets[offsets.length - 1] + (layout.compact ? 44 : 27) + lines * 21)
  }
  return offsets
}

export function rowAt(offsets: number[], top: number) {
  let lo = 0,
    hi = offsets.length - 1
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1
    if (offsets[mid] <= top) lo = mid
    else hi = mid
  }
  return lo
}

export function HistoryCells({
  row,
  labels,
  layout,
  head,
  compare,
  highlight,
  color,
}: {
  row: HistoryRow
  labels: Labels
  layout: Layout
  head: string
  compare: string
  highlight?: Highlight
  color: string
}) {
  const { tree, oid, subject } = row
  const { split, stacked, compact } = layout
  const active = highlight?.ref
  const dim = !!highlight && !highlight.active.has(oid)
  const muted = dim ? ' gmutedHistory' : ''
  const style = { '--ref-color': color } as React.CSSProperties
  const stamp = new Date(row.time * 1000)
  const refs = labels.byHash.get(oid) || []
  const pairs: Pair[] = tree ? [{ tree }] : labels.pairs.get(oid) || []
  const headLabel = oid === head && (
    <em className={'gheadRef' + muted} title="">
      HEAD
    </em>
  )
  const base = compare === oid && <em className={'gbaseMark' + muted}>{tr('BASE')}</em>
  function badge(x: Ref) {
    const match =
      active &&
      (active.type === 'worktree'
        ? x.type === 'branch' && active.note === x.name && !('detached' in active && active.detached)
        : refKey(active) === refKey(x))
    const tone = match ? ' grefFocus' : active && active.type !== 'worktree' ? ' gmutedHistory' : ''
    return (
      <em
        key={refKey(x)}
        className={x.type + tone}
        title={x.type === 'branch' ? branchTitle(x, labels.checkouts.get(x.name)) : undefined}
        onMouseEnter={(e) => {
          if (x.type !== 'branch') clippedTitle(e.currentTarget, x.name)
        }}
      >
        {icon(x.type === 'branch' ? 'git-branch' : x.type === 'remote' ? 'cloud' : 'tag')}
        {x.name}
      </em>
    )
  }
  function directory(t: Ref) {
    return (
      <span className="ghistoryDirectory" title={t.name}>
        {icon('worktree')}
        {directoryName(t.name)}
      </span>
    )
  }
  const details = tree ? (
    <>
      <span className="gworkingTitle">
        {!split && directory(tree)}
        <span>{subject}</span>
      </span>
      <small className="gcounts">
        {tr('{0} changed', tree.dirty!)}
        {!!tree.conflicts && <span className="gdel">{tr('{0} conflicts', tree.conflicts)}</span>}
        {tree.added !== undefined && (
          <>
            <span className="gadd">+{tree.added}</span>
            <span className="gdel">−{tree.deleted}</span>
          </>
        )}
      </small>
    </>
  ) : compact ? (
    <>
      <span className={muted}>{subject}</span>
      <small>
        {base}
        <span className={muted}>
          {oid.slice(0, 8)} · {stamp.toTimeString().slice(0, 5)} · {refs.length ? null : row.author}
        </span>
        {refs.map(badge)}
      </small>
    </>
  ) : (
    <>
      {base}
      {headLabel}
      {refs.map((x) => (split && x.type === 'branch' ? null : badge(x)))}
      <span className={'gsummaryText' + muted}>{subject}</span>
    </>
  )
  return (
    <>
      <span aria-hidden="true" />
      {split && (!stacked || pairs.length > 0) && (
        <>
          <span className="gsubject gpairStack" style={style}>
            {pairs.map(({ branch, tree: t }, i) => (
              <span key={i}>
                {branch ? badge(branch) : !tree && t ? tr('Detached at {0}', t.oid.slice(0, 8)) : null}
              </span>
            ))}
          </span>
          <span className="gpairStack">
            {pairs.map(({ tree: t, branch }, i) => {
              const fade =
                active &&
                (active.type === 'worktree'
                  ? active.name !== t?.name
                  : active.type !== 'branch' || active.name !== branch?.name)
              return (
                <span key={i} className={fade ? 'gmutedHistory' : ''}>
                  {t && directory(t)}
                </span>
              )
            })}
          </span>
        </>
      )}
      <span
        className={'gsubject gmessage' + (tree ? muted : '')}
        style={style}
        onMouseEnter={(e) => {
          const text = e.currentTarget.querySelector<HTMLElement>('.gsummaryText')
          if (text && text.scrollWidth > text.clientWidth) e.currentTarget.title = subject
          else clippedTitle(e.currentTarget, subject, tree?.name)
        }}
      >
        {details}
      </span>
      {!tree && layout.author && <span className={muted}>{row.author}</span>}
      {!tree && layout.date && (
        <span className={muted}>
          {stamp.toLocaleDateString(displayLanguage())} {stamp.toTimeString().slice(0, 5)}
        </span>
      )}
      {!tree && layout.commit && (
        <code className={muted} title={oid}>
          {oid.slice(0, 8)}
        </code>
      )}
    </>
  )
}
