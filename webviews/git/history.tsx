import React, { useLayoutEffect, useRef, useState } from 'react'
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
export function historyLabels(refs: Ref[], current?: string) {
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
  const priority = (ref: Ref) =>
    ref.type === 'branch' ? (ref.name === current ? 0 : 1) : ref.type === 'remote' ? 2 : 3
  for (const group of byHash.values()) group.sort((a, b) => priority(a) - priority(b))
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

type HistoryBadge = { key: string; label: string; content: React.ReactNode }

function HistoryBadges({ badges }: { badges: HistoryBadge[] }) {
  const strip = useRef<HTMLSpanElement>(null)
  const overflow = useRef<HTMLElement>(null)
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set())
  const keys = badges.map((badge) => badge.key).join('\n')

  useLayoutEffect(() => {
    const group = strip.current!
    const line = group.parentElement!
    const counter = overflow.current!
    const items = [...group.querySelectorAll<HTMLElement>('.ghistoryBadge')]
    const fit = () => {
      const css = getComputedStyle(line)
      const available =
        (line.clientWidth -
          parseFloat(css.paddingLeft) -
          parseFloat(css.paddingRight) -
          (parseFloat(css.columnGap) || 0)) /
        2
      const widths = items.map((item) => item.getBoundingClientRect().width)
      const next = new Set<number>()
      // Only reserve the counter when the complete strip actually overflows.
      if (widths.reduce((sum, width) => sum + width, 0) > available) {
        let remaining =
          available -
          counter.getBoundingClientRect().width -
          parseFloat(getComputedStyle(counter).marginInlineEnd)
        widths.forEach((width, index) => {
          if (width <= remaining) remaining -= width
          else next.add(index) // A shorter, lower-priority ref may still fit.
        })
      }
      setCollapsed((prev) => (prev.size === next.size && [...next].every((i) => prev.has(i)) ? prev : next))
    }
    fit()
    const observer = new ResizeObserver(fit)
    for (const element of [line, counter, ...items]) observer.observe(element)
    return () => observer.disconnect()
  }, [keys])

  const hidden = badges.filter((_, index) => collapsed.has(index))
  const hiddenNames = hidden.map((badge) => badge.label).join('\n')
  return (
    <span className="ghistoryBadges" ref={strip}>
      {badges.map((badge, index) => (
        <span key={badge.key} className="ghistoryBadge" data-hidden={collapsed.has(index) || undefined}>
          {badge.content}
        </span>
      ))}
      <em
        ref={overflow}
        className="ghistoryBadgeCount"
        data-hidden={!hidden.length || undefined}
        data-capacity={'+' + badges.length}
        title={hiddenNames || undefined}
        role="img"
        aria-label={hiddenNames || undefined}
      >
        <span>+{hidden.length}</span>
      </em>
    </span>
  )
}

export function HistoryCells({
  row,
  onRefContext,
  labels,
  layout,
  head,
  compare,
  highlight,
  color,
}: {
  row: HistoryRow
  onRefContext: (e: React.MouseEvent, ref: Ref) => void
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
        onContextMenu={tree ? undefined : (e) => onRefContext(e, x)}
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
  const badges: HistoryBadge[] = []
  if (!tree) {
    if (!compact && headLabel) badges.push({ key: 'head', label: 'HEAD', content: headLabel })
    if (!compact && base) badges.push({ key: 'base', label: tr('BASE'), content: base })
    for (const ref of refs) {
      if (!split || ref.type !== 'branch')
        badges.push({ key: refKey(ref), label: ref.name, content: badge(ref) })
    }
  }
  const refBadges = badges.length ? <HistoryBadges badges={badges} /> : null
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
      <small className="ghistoryMeta">
        <span className="ghistoryMetaText">
          <span className="ghistoryText">
            {base}
            <span className={muted}>
              {oid.slice(0, 8)} · {stamp.toTimeString().slice(0, 5)} · {refs.length ? null : row.author}
            </span>
          </span>
        </span>
        {refBadges}
      </small>
    </>
  ) : (
    <>
      {refBadges}
      <span className={'gsummaryText' + muted}>
        <span className="ghistoryText">{subject}</span>
      </span>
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
          const text = e.currentTarget.querySelector<HTMLElement>('.gsummaryText .ghistoryText')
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
