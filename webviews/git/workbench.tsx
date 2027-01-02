import { tr } from '../../src/i18n'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { send, Button, icon, useMessages } from '../common'
import {
  graph,
  isCommitQuery,
  type Ref,
  type Commit,
  type State,
  type Step,
  type DetailsPosition,
  type WorktreeOverview,
} from '../../src/git/model'
import { remember, rememberPosition, savedPosition, Split, ErrorBar } from './parts'
import { act, request, Workspace } from './diff'
import { navigationLayout, type HistoryColumns, type NavigationLayout } from '../../src/git/navigation'
import {
  ColumnOptions,
  HistoryCells,
  historyLabels,
  historyLayout,
  historyOffsets,
  rowAt,
  type Highlight,
} from './history'
import { Inspector, type DetailTab } from './inspector'
import { GitNavigation } from './navigation'
import {
  historyRows,
  branchTitle,
  isBranch,
  isFilterRef,
  filterLabel,
  historyFocus,
  merged,
  refKey,
  scopedBranches,
  type HistoryRow,
  type TreeFilter,
} from './refs'
import { useWorktrees, WorktreeChanges } from './worktrees'
import { ToolbarAction } from './toolbar'
import { StashButton, StashReview, useStash } from './stash'
import { PushButton } from './push'
import './push.css'
import { atPointer, Menu, MenuItem, MoreMenu, type MenuTarget } from '../menu'
const actions: Record<string, string[][]> = {
  branch: [
    ['switch', 'Switch'],
    ['merge', 'Merge into Current Branch'],
    ['onto', 'Rebase onto This Branch'],
    ['rename', 'Rename'],
    ['delete', 'Delete'],
  ],
  remote: [
    ['track', 'Track This Branch'],
    ['merge', 'Merge'],
    ['upstream', 'Set as Upstream'],
  ],
  tag: [['untag', 'Delete Tag']],
  stash: [
    ['apply', 'Apply'],
    ['pop', 'Pop'],
    ['drop', 'Delete'],
  ],
  worktree: [
    ['tree', 'Open Worktree'],
    ['treeTerminal', 'Open Terminal'],
  ],
  module: [
    ['moduleOpen', 'Open Submodule'],
    ['updateModule', 'Initialize or Update'],
    ['deinit', 'Deinitialize'],
  ],
  commit: [
    ['checkoutCommit', 'Checkout Commit (Detached HEAD)'],
    ['create', 'Create Branch Here'],
    ['tag', 'Create Tag'],
    ['cherry', 'Cherry-pick'],
    ['revert', 'Revert'],
    ['reset', 'Reset…'],
    ['rebase', 'Interactive Rebase from Here…'],
  ],
}
const palette = [
  'var(--vscode-scmGraph-historyItemRefColor, var(--accent))',
  'var(--vscode-scmGraph-historyItemRemoteRefColor, var(--vscode-charts-purple, #b180d7))',
  'var(--vscode-scmGraph-foreground4, #40b0a6)',
  'var(--vscode-scmGraph-foreground2, #dc267f)',
  'var(--vscode-scmGraph-foreground1, #ffb000)',
  'var(--vscode-scmGraph-foreground3, #994f00)',
  'var(--vscode-scmGraph-foreground5, #b66dff)',
]
type Scope = { refs: Ref[]; query: string; file: string; mode?: TreeFilter }
const empty: Scope = { refs: [], query: '', file: '' }

function refreshScope(scope: Scope, state: State): Scope {
  if (!scope.refs.length) return scope
  const current = new Map(state.refs.map((x) => [refKey(x), x]))
  const refs = scope.refs.flatMap((x) => current.get(refKey(x)) ?? (isFilterRef(x) ? [] : [x]))
  return { ...scope, refs }
}
function GitActions({
  item,
  historyRef,
  compare,
  overview,
}: {
  item: Ref
  historyRef?: Ref
  compare: (hash: string) => void
  overview?: WorktreeOverview
}) {
  const { name: ref, oid: hash, type } = item
  const commands = actions[type === 'log' ? 'commit' : type] || []
  const tree = type === 'worktree' && overview?.trees.find((t) => t.name === ref && t.oid === hash)
  const base = overview?.base || ''
  const removable = tree && !tree.current && !tree.primary && !tree.locked && tree.dirty === 0
  const worktreeName = type === 'worktree' ? filterLabel(item) : ''
  const detached = 'detached' in item ? item.detached : item.note === 'detached'
  const branchName = isBranch(item) ? ref : worktreeName && !detached ? item.note : undefined
  return (
    <>
      {historyRef?.type === 'branch' && (
        <MenuItem label={tr('Checkout {0}', historyRef.name)} run={() => act('switch', { ref: historyRef.name })} />
      )}
      {historyRef?.type === 'remote' && (
        <MenuItem label={tr('Track This Branch')} run={() => act('track', { ref: historyRef.name })} />
      )}
      {hash && <MenuItem label={tr('Set Comparison Base')} run={() => compare(hash)} />}
      {hash && commands.length > 0 && <hr />}
      {commands.map(([id, label]) => (
        <MenuItem key={id} label={tr(label)} run={() => act(id, { ref, hash })} />
      ))}
      {tree && !tree.current && !tree.detached && !tree.missing && hash && (
        <MenuItem label={tr('Merge into Current Branch')} run={() => act('mergeTree', { ref, hash })} />
      )}
      {removable && merged(tree, base) ? (
        <MenuItem label={tr('Clean Up Merged Worktree')} run={() => act('cleanTree', { ref, hash, base })} />
      ) : (
        type === 'worktree' &&
        (!tree || removable) && (
          <MenuItem label={tr('Remove This Worktree')} run={() => act('removeTree', { ref, hash })} />
        )
      )}
      {commands.length > 0 && (worktreeName || branchName || hash) && <hr />}
      {worktreeName && (
        <MenuItem label={tr('Copy Worktree Name')} run={() => send('copyRefName', { text: worktreeName })} />
      )}
      {branchName && (
        <MenuItem label={tr('Copy Branch Name')} run={() => send('copyRefName', { text: branchName })} />
      )}
      {hash && <MenuItem label={tr('Copy Commit ID')} run={() => send('copyHash', { hash })} />}
    </>
  )
}
// One overlay across the visible rows keeps curves continuous across row
// boundaries. The list still owns selection, scrolling and hit testing.
function CommitGraph({
  lanes,
  rows,
  head,
  from,
  end,
  width,
  columns,
  offsets,
  focus,
}: {
  lanes: ReturnType<typeof graph>
  rows: HistoryRow[]
  head: string
  from: number
  end: number
  width: number
  columns: number
  offsets: number[]
  focus?: Highlight
}) {
  const pitch = Math.min(16, (width - 30) / Math.max(1, columns - 1))
  const x = (n: number) => 15 + Math.round(n * pitch)
  const visible = lanes.slice(from, end)
  const center = (n: number) => Math.floor((offsets[n] + offsets[n + 1]) / 2) - offsets[from]
  const straight: React.ReactNode[] = [],
    curves: React.ReactNode[] = []
  const nodes = visible.map((lane, i) => {
    const c = rows[from + i],
      y = center(from + i)
    const cx = x(lane.index),
      color = palette[lane.color]
    const merge = c.parents.length > 1 || !!c.tree,
      current = c.oid === head
    lane.edges.forEach((edge, k) => {
      const left = x(edge.from),
        right = x(edge.to),
        key = i + ':' + k
      const start = center(from + i - 1)
      const rowHeight = y - start
      const muted = focus && !focus.active.has(edge.source) ? 'gmutedHistory' : undefined
      const strokeDasharray = edge.dashed ? '3 4' : undefined
      if (left === right) {
        straight.push(
          <path
            key={key}
            className={muted}
            d={`M${left} ${start}V${y}`}
            stroke={palette[edge.color]}
            strokeDasharray={strokeDasharray}
          />,
        )
      } else {
        const d = `M${left} ${start}C${left} ${start + rowHeight * 0.55} ${right} ${y - rowHeight * 0.55} ${right} ${y}`
        curves.push(
          <g key={key} className={muted}>
            {Math.abs(edge.from - edge.to) > 1 && (
              <path d={d} stroke="var(--surface)" strokeWidth={5} strokeLinecap="butt" />
            )}
            <path d={d} stroke={palette[edge.color]} strokeDasharray={strokeDasharray} />
          </g>,
        )
      }
    })
    return (
      <g
        key={c.oid}
        className={focus && !focus.active.has(c.oid) ? 'gmutedHistory' : undefined}
        transform={`translate(${cx} ${y})`}
        fill={color}
      >
        {current && <circle r={7} stroke={color} fill="var(--surface)" strokeWidth={1.5} />}
        <circle
          r={merge ? 4.5 : 4.8}
          stroke={merge ? color : 'var(--surface)'}
          strokeWidth={merge ? 2.2 : 1}
          fill={merge ? 'var(--surface)' : color}
        />
      </g>
    )
  })
  return (
    <svg
      className="ggraph"
      aria-hidden="true"
      width={width}
      height={offsets[end] - offsets[from]}
      style={{ top: offsets[from] }}
      fill="none"
      strokeWidth={2}
      strokeLinecap="round"
    >
      {straight}
      {curves}
      {nodes}
    </svg>
  )
}
function History({
  resume,
  resumed,
  labels,
  settings,
  showColumns,
  hoverRef,
  overview,
  scope,
  state,
  context,
  compare,
  setCompare,
  selection,
  select,
  position,
  tab,
  setTab,
  expanded,
  maximize,
}: {
  resume?: ReturnType<typeof savedPosition>
  resumed: () => void
  overview?: WorktreeOverview
  selection: string
  settings: HistoryColumns
  labels: ReturnType<typeof historyLabels>
  showColumns: (target: MenuTarget) => void
  hoverRef: React.RefObject<((ref?: Ref) => void) | null>
  select: (hash: string) => void
  position: DetailsPosition
  tab: DetailTab
  setTab: (value: DetailTab) => void
  expanded: boolean
  maximize: () => void
  scope: Scope
  state: State
  context: (e: React.MouseEvent, x: Ref, historyRef?: Ref) => void
  compare: string
  setCompare: (s: string) => void
}) {
  const initial = useRef(resume)
  const [commits, setRows] = useState<Commit[]>([]),
    [more, next] = useState(true),
    [pos, scroll] = useState(0)
  const [wide, setWide] = useState(false)
  const mode = useState(false)
  const right = position === 'right' && wide
  const [count, size] = useState(500),
    list = useRef<HTMLDivElement>(null)
  const pending = useRef(0),
    append = useRef(false)
  const [available, setAvailable] = useState(0)
  const [hover, highlight] = useState<Ref>()
  React.useImperativeHandle(hoverRef, () => highlight, [])
  const layout = useMemo(() => historyLayout(available, settings, right), [available, settings, right])
  const paged = more && !scope.query && !scope.file
  const rows = useMemo<HistoryRow[]>(
    () =>
      scope.query || scope.file || !overview || (scope.mode && !scope.refs.length)
        ? commits
        : historyRows(commits, overview.trees, scope.refs, scope.mode),
    [commits, overview, scope],
  )
  const preview = overview?.trees.find((tree) => refKey(tree) === selection)
  const graphHead = useMemo(() => rows.find((c) => c.tree?.current)?.oid || state.head, [rows, state.head])
  const lanes = useMemo(() => graph(rows, graphHead, paged, palette.length), [rows, graphHead, paged])
  const focus = useMemo(() => historyFocus(rows, hover), [rows, hover])
  const offsets = useMemo(() => historyOffsets(rows, labels, layout), [rows, labels, layout])
  const from = Math.max(0, rowAt(offsets, pos) - 5)
  const end = Math.min(rows.length, rowAt(offsets, pos + count) + 6)
  const columns = Math.max(1, ...lanes.slice(from, end).map((l) => l.width))
  const maxWidth = available <= 470 ? 90 : Math.min(220, available * 0.25)
  const width = Math.min(Math.max(49, maxWidth), Math.max(right ? 49 : 76, (columns - 1) * 16 + 30))
  // Directory choices can change the pending rows without changing the Git walk.
  const filter = useMemo(() => [...new Set(scope.refs.map((x) => x.oid).filter(Boolean))], [scope.refs])
  const noTips = !!(scope.mode || scope.refs.length) && !filter.length
  const load = (skip: number) => {
    append.current = skip > 0
    const { query, file } = scope
    if (noTips) {
      pending.current = 0
      next(false)
      return
    }
    send('history', { filter, query, file, skip, request: (pending.current = request()) })
  }
  const key = JSON.stringify([noTips, scope.query, scope.file, filter, state.excludedRefs]),
    sig = state.head + state.refs.map((x) => x.oid).join()
  useEffect(() => {
    setRows([])
    highlight(undefined)
    select('')
    scroll(0)
    if (list.current) list.current.scrollTop = 0
    load(0)
  }, [key, sig])
  useEffect(() => {
    if (selection.startsWith('worktree:') && !rows.some((row) => row.oid === selection)) {
      select(commits[0]?.oid || '')
      if (expanded) maximize()
    } else if (!selection && rows[0]?.tree && !rows[0].tree.oid) select(rows[0].oid)
  }, [rows, selection])
  useEffect(() => {
    const el = list.current
    if (!el) return
    const container = el.closest('.gsplit')!
    const observe = new ResizeObserver(() => {
      if (!expanded) setWide(container.clientWidth >= 680)
      if (!el.clientHeight) return
      size(el.clientHeight)
      setAvailable(el.clientWidth)
    })
    observe.observe(el)
    observe.observe(container)
    return () => observe.disconnect()
  }, [expanded])
  useEffect(() => {
    const el = list.current
    if (!el || expanded) return
    const index = rows.findIndex((c) => c.oid === selection)
    if (index < 0) return
    const top = offsets[index]
    if (top < el.scrollTop || offsets[index + 1] > el.scrollTop + el.clientHeight)
      el.scrollTop = Math.max(0, top - el.clientHeight / 2)
  }, [layout.compact, layout.split, layout.stacked, expanded])
  useMessages((m) => {
    if (m.request === pending.current) {
      pending.current = 0
      if (m.type === 'history') {
        setRows((old) => (append.current ? [...old, ...m.rows] : m.rows))
        next(m.rows.length === 160)
        if (!append.current) {
          const previous = initial.current
          initial.current = undefined
          const match = previous && m.rows.some((row: Commit) => row.oid === previous.hash)
          select(match ? previous.hash : m.rows[0]?.oid || '')
          if (match && list.current && previous.scroll) {
            const el = list.current
            requestAnimationFrame(() => {
              if (list.current === el) el.scrollTop = previous.scroll || 0
            })
          }
        }
      }
    }
  }, false)
  useEffect(() => {
    if (resume && selection) resumed()
    if (!selection || selection.startsWith('worktree:')) return
    const timer = setTimeout(() => rememberPosition({ hash: selection, tab, scroll: pos }), 180)
    return () => clearTimeout(timer)
  }, [selection, tab, pos])
  function pick(commit: Commit, e?: React.MouseEvent) {
    if (e?.ctrlKey || e?.shiftKey) {
      setCompare(commit.oid)
      return
    }
    select(commit.oid)
  }
  const col = { '--graph-width': width + 'px', '--history-columns': layout.tracks } as React.CSSProperties
  return (
    <Split vertical={!right} start={right ? 0.45 : 0.48} id={right ? 'timelineRight' : 'timeline'}>
      <div
        className={
          'gcol gtimeline' +
          (layout.compact ? ' gcompact' : '') +
          (layout.split ? ' gshowTrees' : '') +
          (layout.stacked ? ' gstackedHistory' : '')
        }
        style={col}
      >
        <div className="growHead" onContextMenu={(e) => showColumns(atPointer(e))}>
          <span className="ggraphTitle">
            {tr('Graph')}
            <button
              className="tool"
              aria-label={tr('Columns')}
              title={tr('Columns')}
              aria-haspopup="menu"
              onClick={(e) => showColumns({ anchor: e.currentTarget, keyboard: !e.detail })}
            >
              {icon('layout-column')}
            </button>
          </span>
          {layout.split && (
            <>
              <span>{tr('Branch')}</span>
              <span>{tr('Worktree')}</span>
            </>
          )}
          {!layout.stacked && <span>{tr('Message')}</span>}
          {layout.author && <span>{tr('Author')}</span>}
          {layout.date && <span>{tr('Date')}</span>}
          {layout.commit && <span>{tr('Commit ID')}</span>}
        </div>
        <div
          className="gscroll"
          ref={list}
          onScroll={(e) => {
            const el = e.currentTarget
            scroll(el.scrollTop)
            if (el.scrollHeight - el.scrollTop - el.clientHeight < 360 && more && !pending.current)
              load(commits.length)
          }}
        >
          <div style={{ height: offsets[rows.length], position: 'relative' }}>
            {rows.slice(from, end).map((c, j) => {
              const i = from + j
              const hot = focus && (c.oid === focus.tip || c.oid === focus.ref.oid)
              return (
                <button
                  key={c.oid}
                  className={[
                    'gcommitRow',
                    c.tree && 'gpendingRow',
                    selection === c.oid && 'gsel',
                    compare === c.oid && 'gpick',
                    hot && 'ghistoryFocus',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={{ top: offsets[i], height: offsets[i + 1] - offsets[i] }}
                  title={c.tree?.name}
                  aria-pressed={selection === c.oid}
                  aria-description={c.tree ? undefined : tr('Ctrl+click to set the comparison base')}
                  onClick={(e) => (c.tree ? select(c.oid) : pick(c, e))}
                  onContextMenu={(e) => context(e, c.tree ?? { type: 'log', name: '', oid: c.oid })}
                >
                  <HistoryCells
                    row={c}
                    onRefContext={(e, ref) => context(e, { type: 'log', name: '', oid: c.oid }, ref)}
                    labels={labels}
                    layout={layout}
                    head={state.head}
                    compare={compare}
                    highlight={focus}
                    color={palette[lanes[i].color]}
                  />
                </button>
              )
            })}
            <CommitGraph
              lanes={lanes}
              rows={rows}
              head={state.head}
              from={from}
              end={end}
              width={width}
              columns={columns}
              offsets={offsets}
              focus={focus}
            />
          </div>
          {more && commits.length > 0 && (
            <button onClick={() => load(commits.length)}>{tr('Load More')}</button>
          )}
          {!rows.length && (
            <div className="resourcesEmptyState">
              {icon('git-commit')}
              {scope.mode && !overview
                ? tr('Loading…')
                : state.head
                  ? tr('No matching commits')
                  : tr('No commits yet')}
            </div>
          )}
        </div>
      </div>
      {preview ? (
        <WorktreeChanges
          key={selection}
          mode={mode}
          tree={preview}
          currentFiles={preview.current ? state.files : undefined}
          right={right && !expanded}
          expanded={expanded}
          maximize={maximize}
        />
      ) : (
        !!rows.length &&
        selection &&
        !selection.startsWith('worktree:') && (
          <Inspector
            key={selection}
            mode={mode}
            initialFile={resume?.hash === selection ? resume.file : undefined}
            hash={selection}
            repo={state.path.split(/[\\/]/).pop() || state.path}
            refs={labels.byHash.get(selection) || []}
            compare={compare}
            setCompare={setCompare}
            tab={tab}
            setTab={setTab}
            expanded={expanded}
            maximize={maximize}
            right={right && !expanded}
            actions={<GitActions item={{ type: 'log', name: '', oid: selection }} compare={setCompare} />}
          />
        )
      )}
    </Split>
  )
}
function Rebase({ base, steps, close }: { base: string; steps: Step[]; close: () => void }) {
  const [rows, set] = useState(steps)
  function move(i: number, to: number) {
    const a = [...rows]
    a.splice(to, 0, ...a.splice(i, 1))
    set(a)
  }
  const edit = (i: number, s: Partial<Step>) => set(rows.map((x, n) => (n === i ? { ...x, ...s } : x)))
  return (
    <div className="gshade">
      <div className="gmodal">
        <h3>{tr('Interactive Rebase · {0}', base.slice(0, 8))}</h3>
        <p>{tr('Steps run from top to bottom. Use the arrows to reorder commits.')}</p>
        <div className="gscroll">
          {rows.map((s, i) => (
            <div key={s.oid} className="gbar">
              <select
                value={s.action}
                onChange={(e) => edit(i, { action: e.target.value, message: s.message || s.subject })}
              >
                {['pick', 'edit', 'reword', 'squash', 'fixup', 'drop'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
              <code>{s.oid.slice(0, 8)}</code>
              {s.action === 'reword' ? (
                <input
                  className="grow"
                  value={s.message || ''}
                  onChange={(e) => edit(i, { message: e.target.value })}
                />
              ) : (
                <span className="grow">{s.subject}</span>
              )}
              <Button name="arrow-up" title={tr('Move Up')} disabled={!i} click={() => move(i, i - 1)} />
              <Button
                name="arrow-down"
                title={tr('Move Down')}
                disabled={i === rows.length - 1}
                click={() => move(i, i + 1)}
              />
            </div>
          ))}
        </div>
        <div className="row">
          <span className="grow" />
          <button onClick={close}>{tr('Cancel')}</button>
          <button className="primary" onClick={() => act('rebaseApply', { base, steps: rows })}>
            {tr('Start Rebase')}
          </button>
        </div>
      </div>
    </div>
  )
}
export function Workbench() {
  const [revision, reset] = useState(0)
  useMessages((m) => {
    if (m.type === 'repositoryChanged') {
      remember(m.loc)
      reset((n) => n + 1)
    }
  }, false)
  // Keep the editor panel, but discard the previous repository's filters, selection and diff.
  return <RepositoryView key={revision} />
}
function RepositoryView() {
  const [pinned, setPinned] = useState(false)
  const [resume, setResume] = useState<ReturnType<typeof savedPosition>>()
  const [unavailable, missing] = useState<{ path?: string; message?: string }>()
  const [state, set] = useState<State>(),
    [waitingForProfile, waitForProfile] = useState(''),
    [offline, off] = useState(''),
    [err, error] = useState(''),
    [work, working] = useState(false),
    [scope, filter] = useState<Scope>(empty),
    [query, search] = useState('')
  const [menu, popup] = useState<{ target: MenuTarget; item: Ref; historyRef?: Ref }>(),
    [compare, pin] = useState(''),
    [selection, select] = useState(''),
    [tab, setTab] = useState<DetailTab>('Changes'),
    [position, setPosition] = useState<DetailsPosition>('bottom'),
    [expanded, expand] = useState(false),
    [plan, rebase] = useState<{ base: string; steps: Step[] }>()
  const [nav, setNav] = useState(() => navigationLayout())
  const labels = useMemo(() => historyLabels(state?.refs || [], state?.branch), [state?.refs, state?.branch])
  const [columnMenu, showColumns] = useState<MenuTarget>()
  const [publish, setPublish] = useState(false)
  const stash = useStash()
  const hoverRef = useRef<((ref?: Ref) => void) | null>(null)
  function updateNav(layout: NavigationLayout) {
    setNav(layout)
    send('gitNavigation', { layout })
  }
  const overview = useWorktrees(
    state,
    !offline && (!work || (!nav.hidden.includes('worktree') && !nav.closed.includes('worktree'))),
  )
  const effective = useMemo(
    () =>
      scope.mode && state ? { ...scope, refs: scopedBranches(state.refs, scope.mode, overview) } : scope,
    [scope, overview, state?.refs],
  )
  function setCompare(hash: string) {
    pin(hash)
    if (hash) {
      setTab('Changes')
      expand(false)
    }
  }
  function go(s: Scope) {
    filter(s)
    search(s.query)
    working(false)
    expand(false)
  }
  // A SHA starts its own history walk. Don't show branch chips for a query
  // that replaces the branch tips.
  function submitSearch() {
    go(isCommitQuery(query) ? { ...empty, query } : { ...scope, query })
  }
  useMessages((m) => {
    if (m.type === 'error') error(m.message)
    if (m.type === 'pinState') setPinned(m.pinned)
    if (m.type === 'restoreNavigation') {
      const previous = savedPosition(m.loc)
      setResume(previous)
      if (previous?.tab === 'Commit' || previous?.tab === 'File Tree') setTab(previous.tab)
    }
    if (m.type === 'unavailable') missing({ path: m.loc?.path, message: m.message })
    if (m.type === 'location') remember(m.loc)
    if (m.type === 'chooseProfile') {
      remember(m.loc)
      waitForProfile(m.loc.path)
    }
    if (m.type === 'offline') off(m.loc.host)
    if (m.type === 'draft') set((s) => (s ? { ...s, draft: m.draft } : s))
    if (m.type === 'state') {
      waitForProfile('')
      missing(undefined)
      off('')
      set(m.state)
      filter((previous) => refreshScope(previous, m.state))
      remember({ host: m.state.host, path: m.state.path })
    }
    if (m.type === 'menu') act('menu')
    if (m.type === 'publishForm') setPublish(true)
    if (m.type === 'pushCompare') {
      go({ ...empty, query: m.head })
      select(m.head)
      setCompare(m.base)
    }
    if (m.type === 'filterFile') go({ ...empty, file: m.file })
    if (m.type === 'commitDetailsPosition') setPosition(m.position === 'right' ? 'right' : 'bottom')
    if (m.type === 'gitNavigation') setNav(navigationLayout(m.layout))
    if (m.type === 'rebase') rebase(m)
    if (m.type === 'rebased') rebase(undefined)
  })
  const errorBar = <ErrorBar error={err} clear={() => error('')} />
  if (unavailable || offline || !state)
    return (
      <div className="git resourcesEmptyState">
        {errorBar}
        {unavailable ? (
          <>
            <span>{unavailable.path || tr('This Git tab is no longer available.')}</span>
            {unavailable.message && <span>{unavailable.message}</span>}
            {unavailable.path && <button onClick={() => send('retryRepository')}>{tr('Retry')}</button>}
            <button
              className="primary"
              onClick={() => send(unavailable.path ? 'switchRepository' : 'openRepository')}
            >
              {tr('Open Repository')}
            </button>
          </>
        ) : waitingForProfile ? (
          <>
            <span>{waitingForProfile}</span>
            <button className="primary" onClick={() => send('chooseProfile')}>
              {tr('Switch Workspace Profile…')}
            </button>
            <button onClick={() => send('openRepository')}>{tr('Open Repository')}</button>
            <button onClick={() => send('switchRepository')}>{tr('Switch Repository')}</button>
          </>
        ) : offline ? (
          <>
            <span>{tr('{0} · Disconnected', offline)}</span>
            <button className="primary" onClick={() => send('connect')}>
              {tr('Connect to Server')}
            </button>
            <button onClick={() => send('switchRepository')}>{tr('Switch Repository')}</button>
          </>
        ) : (
          !err && tr('Opening repository…')
        )}
        {(unavailable || offline || waitingForProfile) && (
          <button onClick={() => send('closeTab')}>{tr('Close')}</button>
        )}
      </div>
    )
  const context = (e: React.MouseEvent, item: Ref, historyRef?: Ref) =>
    popup({ target: atPointer(e), item, historyRef })
  return (
    <div
      className={'git gcol' + (expanded && !work && selection ? ' gexpanded' : '')}
      onKeyDown={(e) => {
        if (
          e.key === 'Escape' &&
          !e.defaultPrevented &&
          !work &&
          !expanded &&
          !plan &&
          !menu &&
          !columnMenu &&
          (scope.mode || scope.refs.length) &&
          !(e.target as HTMLElement).closest(
            'input, textarea, select, [contenteditable], .monaco-editor, [role="menu"]',
          )
        )
          go(empty)
      }}
    >
      <div
        className="gbar gtop"
        onContextMenu={(e) => {
          if (!(e.target as HTMLElement).closest('input')) showColumns(atPointer(e))
        }}
      >
        <button
          className="tool gproject"
          aria-label={tr('Switch Repository')}
          title={[tr('Switch Repository'), state.host || tr('Local'), state.path].join(' · ')}
          onClick={() => send('switchRepository')}
        >
          {icon('repo')}
          <span className="grow">{state.path.split(/[\\/]/).pop() || state.path}</span>
        </button>
        <Button
          name={pinned ? 'pinned' : 'pin'}
          title={tr(pinned ? 'Follow Repository Selection' : 'Pin Repository')}
          active={pinned}
          click={() => send('togglePin')}
        />
        <button className="gbranch" title={tr('Switch Branch')} onClick={() => act('switch')}>
          {icon('git-branch')}
          <span className="grow">{state.branch}</span>
          {state.ahead && <span className="gahead">{state.ahead}</span>}
          {icon('chevron-down')}
        </button>
        <span className="toolSeparator" aria-hidden="true" />
        <ToolbarAction id="fetch" />
        <ToolbarAction id="pull" />
        <PushButton state={state} openPublish={publish} clearPublish={() => setPublish(false)} />
        <StashButton state={state} stash={stash} />
        <span className="grow" />
        <Button
          name="account"
          title={[tr('Accounts and Access'), state.account].filter(Boolean).join(' · ')}
          label={tr('Account')}
          click={() => act('accounts')}
        />
        <div className="row gsearch" role="search">
          <input
            aria-label={tr('Search Commits')}
            placeholder={tr('Message, SHA, author:name')}
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitSearch()
              if (e.key === 'Escape') go(empty)
            }}
          />
          <Button name="search" title={tr('Search')} click={submitSearch} />
        </div>
        <span className="toolSeparator" aria-hidden="true" />
        <ToolbarAction id="refresh" />
        <Button name="terminal" title={tr('Open Terminal')} click={() => act('terminal')} />
        <Button name="pulse" title={tr('Git Activity')} click={() => act('activities')} />
        <MoreMenu title={tr('More Git Actions')} className="gposition">
          {(['bottom', 'right'] as const).map((p) => (
            <MenuItem
              key={p}
              label={p === 'bottom' ? tr('Commit Details at Bottom') : tr('Commit Details on Right')}
              checked={p === position}
              radio
              run={() => send('commitDetailsPosition', { position: p })}
            />
          ))}
          <hr />
          <MenuItem label={tr('More Git Actions') + '…'} run={() => act('menu')} />
        </MoreMenu>
      </div>
      {errorBar}
      <div className="gstashNotice" role="status">{stash.notice}</div>
      <StashReview state={state} stash={stash} />
      {state.operation && (
        <div className="gbar gwarn">
          <b>{tr('{0} in progress', state.operation)}</b>
          <button onClick={() => act('continue')}>{tr('Continue')}</button>
          {state.operation !== 'merge' && <button onClick={() => act('skip')}>{tr('Skip')}</button>}
          <button onClick={() => act('abort')}>{tr('Abort')}</button>
        </div>
      )}
      <Split id="navigation" start={0.22} min={210}>
        <GitNavigation
          state={state}
          layout={nav}
          update={updateNav}
          highlight={(ref) => hoverRef.current?.(ref)}
          work={work}
          onWork={() => {
            expand(false)
            working(true)
          }}
          onAll={() => go(empty)}
          all={!work && !scope.mode && !scope.refs.length}
          overview={overview}
          filter={work ? undefined : scope.mode}
          onFilter={(mode) => go({ ...empty, mode })}
          selected={work ? [] : effective.refs}
          choose={(refs) =>
            go({ ...empty, refs, query: work || isCommitQuery(scope.query) ? '' : scope.query })
          }
          context={context}
        />
        {work ? (
          <Workspace state={state} drafted={(draft) => set({ ...state, draft })} onStash={stash.add} />
        ) : (
          <>
            {(scope.mode || scope.refs.length > 0 || scope.file || scope.query) && (
              <div className="gbar" onContextMenu={(e) => showColumns(atPointer(e))}>
                {icon('filter')}
                <div className="gfilterItems">
                  {scope.mode && (
                    <button className="gfilterChip" onClick={() => go({ ...empty, query: scope.query })}>
                      {scope.mode === 'trees'
                        ? tr('Worktree Branches')
                        : tr('Not merged into {0}', overview?.base || '…')}
                      {icon('close')}
                    </button>
                  )}
                  {scope.refs.map((ref) => (
                    <button
                      key={refKey(ref)}
                      className="gfilterChip"
                      title={
                        ref.type === 'branch' ? branchTitle(ref, labels.checkouts.get(ref.name)) : ref.name
                      }
                      aria-label={tr('Remove filter: {0}', ref.name)}
                      onClick={() => go({ ...scope, refs: scope.refs.filter((x) => x !== ref) })}
                    >
                      {isFilterRef(ref) &&
                        icon(
                          ref.type === 'worktree'
                            ? 'worktree'
                            : ref.type === 'remote'
                              ? 'cloud'
                              : 'git-branch',
                        )}
                      <span className="grow">{filterLabel(ref)}</span>
                      {icon('close')}
                    </button>
                  ))}
                  {(scope.file || scope.query) && (
                    <span>
                      {scope.file} {scope.query}
                    </span>
                  )}
                </div>
                <button onClick={() => go(empty)}>{tr('Clear All')}</button>
              </div>
            )}
            <History
              resume={resume}
              resumed={() => setResume(undefined)}
              labels={labels}
              hoverRef={hoverRef}
              settings={nav.columns}
              showColumns={showColumns}
              scope={effective}
              overview={overview}
              state={state}
              selection={selection}
              select={select}
              position={position}
              tab={tab}
              setTab={setTab}
              expanded={expanded}
              maximize={() => expand(!expanded)}
              compare={compare}
              setCompare={setCompare}
              context={context}
            />
          </>
        )}
      </Split>
      {columnMenu && (
        <Menu target={columnMenu} className="gmenu" close={() => showColumns(undefined)}>
          <ColumnOptions columns={nav.columns} change={(columns) => updateNav({ ...nav, columns })} />
        </Menu>
      )}
      {menu && (
        <Menu target={menu.target} close={() => popup(undefined)} className="gmenu">
          <GitActions
            item={menu.item}
            historyRef={menu.historyRef}
            overview={overview}
            compare={(hash) => {
              working(false)
              setCompare(hash)
            }}
          />
        </Menu>
      )}
      {plan && <Rebase {...plan} close={() => rebase(undefined)} />}
    </div>
  )
}
