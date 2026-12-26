import { tr, displayLanguage } from '../../src/i18n'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { send, Button, icon, useMessages } from '../common'
import {
  graph,
  type Ref,
  type Commit,
  type State,
  type Step,
  type DetailsPosition,
} from '../../src/git/model'
import { remember, Split, ErrorBar, clippedTitle } from './parts'
import { act, request, Workspace } from './diff'
import { navigationLayout } from '../../src/git/navigation'
import { Inspector, type DetailTab } from './inspector'
import { GitNavigation } from './navigation'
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
    ['removeTree', 'Remove This Worktree'],
  ],
  module: [
    ['moduleOpen', 'Open Submodule'],
    ['updateModule', 'Initialize or Update'],
    ['deinit', 'Deinitialize'],
  ],
  commit: [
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
type Scope = { filter: string; query: string; file: string; label?: string; kind?: Ref['type'] }
const empty: Scope = { filter: '', query: '', file: '' }
type Menu = { x: number; y: number; kind: string; ref?: string; hash: string }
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
  rowHeight,
}: {
  lanes: ReturnType<typeof graph>
  rows: Commit[]
  head: string
  from: number
  end: number
  width: number
  columns: number
  rowHeight: number
}) {
  const pitch = Math.min(16, (width - 30) / Math.max(1, columns - 1))
  const x = (n: number) => 15 + Math.round(n * pitch)
  const visible = lanes.slice(from, end)
  const straight: React.ReactNode[] = [],
    curves: React.ReactNode[] = []
  const nodes = visible.map((lane, i) => {
    const c = rows[from + i],
      y = i * rowHeight + Math.floor(rowHeight / 2)
    const cx = x(lane.index),
      color = palette[lane.color]
    const merge = c.parents.length > 1,
      current = c.oid === head
    lane.edges.forEach((edge, k) => {
      const left = x(edge.from),
        right = x(edge.to),
        key = i + ':' + k
      const start = y - rowHeight
      if (left === right) {
        straight.push(<path key={key} d={`M${left} ${start}V${y}`} stroke={palette[edge.color]} />)
      } else {
        const d = `M${left} ${start}C${left} ${start + rowHeight * 0.55} ${right} ${y - rowHeight * 0.55} ${right} ${y}`
        curves.push(
          <g key={key}>
            {Math.abs(edge.from - edge.to) > 1 && (
              <path d={d} stroke="var(--surface)" strokeWidth={5} strokeLinecap="butt" />
            )}
            <path d={d} stroke={palette[edge.color]} />
          </g>,
        )
      }
    })
    return (
      <g key={c.oid} transform={`translate(${cx} ${y})`} fill={color}>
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
      height={visible.length * rowHeight}
      style={{ top: from * rowHeight }}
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
  selection: string
  select: (hash: string) => void
  position: DetailsPosition
  tab: DetailTab
  setTab: (value: DetailTab) => void
  expanded: boolean
  maximize: () => void
  scope: Scope
  state: State
  context: (e: React.MouseEvent, x: Ref) => void
  compare: string
  setCompare: (s: string) => void
}) {
  const [rows, setRows] = useState<Commit[]>([]),
    [more, next] = useState(true),
    [pos, scroll] = useState(0)
  const [wide, setWide] = useState(false)
  const mode = useState(false)
  const right = position === 'right' && wide
  const rowHeight = right ? 44 : 27
  const [count, size] = useState(35),
    list = useRef<HTMLDivElement>(null)
  const pending = useRef(0),
    append = useRef(false)
  const [maxWidth, setMaxWidth] = useState(220)
  const paged = more && !scope.query && !scope.file
  const lanes = useMemo(() => graph(rows, state.head, paged, palette.length), [rows, state.head, paged])
  const columns = Math.max(1, ...lanes.slice(Math.max(0, pos - 8), pos + count + 10).map((l) => l.width))
  const width = Math.min(maxWidth, Math.max(right ? 49 : 76, (columns - 1) * 16 + 30))
  const refs = useMemo(() => {
    const map = new Map<string, Ref[]>()
    for (const x of state.refs)
      if (['branch', 'remote', 'tag'].includes(x.type)) map.set(x.oid, [...(map.get(x.oid) || []), x])
    return map
  }, [state.refs])
  const load = (skip: number) => {
    append.current = skip > 0
    const filter =
      state.refs.find((x) => x.type === scope.kind && x.name === scope.label)?.oid || scope.filter
    send('history', { ...scope, filter, skip, request: (pending.current = request()) })
  }
  const key = JSON.stringify(scope),
    sig = state.head + state.refs.map((x) => x.oid).join()
  useEffect(() => {
    setRows([])
    select('')
    scroll(0)
    if (list.current) list.current.scrollTop = 0
    load(0)
  }, [key, sig])
  useEffect(() => {
    const el = list.current
    if (!el) return
    const container = el.closest('.gsplit')!
    const observe = new ResizeObserver(() => {
      if (!expanded) setWide(container.clientWidth >= 680)
      if (!el.clientHeight) return
      size(Math.ceil(el.clientHeight / rowHeight) + 6)
      setMaxWidth(el.clientWidth <= 470 ? 90 : 220)
    })
    observe.observe(el)
    observe.observe(container)
    return () => observe.disconnect()
  }, [rowHeight, expanded])
  useEffect(() => {
    const el = list.current
    if (!el || expanded) return
    const top = rows.findIndex((c) => c.oid === selection) * rowHeight
    if (top >= 0 && (top < el.scrollTop || top + rowHeight > el.scrollTop + el.clientHeight))
      el.scrollTop = Math.max(0, top - el.clientHeight / 2)
  }, [rowHeight, expanded])
  useMessages((m) => {
    if (m.request === pending.current) {
      pending.current = 0
      if (m.type === 'history') {
        setRows((old) => (append.current ? [...old, ...m.rows] : m.rows))
        next(m.rows.length === 160)
        if (!append.current) select(m.rows[0]?.oid || '')
      }
    }
  }, false)
  function pick(commit: Commit, e?: React.MouseEvent) {
    if (e?.ctrlKey || e?.shiftKey) {
      setCompare(commit.oid)
      return
    }
    select(commit.oid)
  }
  const from = Math.max(0, pos - 5),
    end = Math.min(rows.length, pos + count)
  const col = { '--graph-width': width + 'px' } as React.CSSProperties
  return (
    <Split vertical={!right} start={right ? 0.45 : 0.48} id={right ? 'timelineRight' : 'timeline'}>
      <div className={'gcol gtimeline' + (right ? ' gcompact' : '')}>
        <div className="growHead" style={col}>
          <span>{tr('Graph')}</span>
          <span>{tr('Message')}</span>
          <span>{tr('Author')}</span>
          <span>{tr('Date')}</span>
          <span>{tr('Commit ID')}</span>
        </div>
        <div
          className="gscroll"
          ref={list}
          onScroll={(e) => {
            const el = e.currentTarget
            scroll(Math.floor(el.scrollTop / rowHeight))
            if (el.scrollHeight - el.scrollTop - el.clientHeight < 360 && more && !pending.current)
              load(rows.length)
          }}
        >
          <div style={{ height: rows.length * rowHeight, position: 'relative' }}>
            {rows.slice(from, end).map((c, j) => {
              const i = from + j,
                l = lanes[i],
                stamp = new Date(c.time * 1000)
              return (
                <button
                  key={c.oid}
                  className={
                    'gcommitRow ' +
                    ((selection === c.oid ? 'gsel ' : '') + (compare === c.oid ? 'gpick' : ''))
                  }
                  style={{ ...col, top: i * rowHeight, height: rowHeight }}
                  aria-pressed={selection === c.oid}
                  aria-description={tr('Ctrl+click to set the comparison base')}
                  onClick={(e) => pick(c, e)}
                  onContextMenu={(e) => context(e, { type: 'log', name: '', oid: c.oid })}
                >
                  <span aria-hidden="true" />
                  <span
                    className="gsubject"
                    onMouseEnter={(e) => clippedTitle(e.currentTarget, c.subject)}
                    style={{ '--ref-color': palette[l.color] } as React.CSSProperties}
                  >
                    {right ? (
                      <>
                        <span>{c.subject}</span>
                        <small>
                          {compare === c.oid && <em className="gbaseMark">{tr('BASE')}</em>}
                          {c.oid.slice(0, 8)} · {stamp.toTimeString().slice(0, 5)} ·{' '}
                          {refs.get(c.oid)?.[0]?.name || c.author}
                        </small>
                      </>
                    ) : (
                      <>
                        {compare === c.oid && <em className="gbaseMark">{tr('BASE')}</em>}
                        {c.oid === state.head && (
                          <em className="gheadRef" title="">
                            HEAD
                          </em>
                        )}
                        {refs.get(c.oid)?.map((x) => (
                          <em
                            key={x.type + x.name}
                            className={x.type}
                            onMouseEnter={(e) => clippedTitle(e.currentTarget, x.name)}
                          >
                            {x.type === 'remote' && icon('cloud')}
                            {x.type === 'tag' && icon('tag')}
                            {x.name}
                          </em>
                        ))}
                        {c.subject}
                      </>
                    )}
                  </span>
                  <span>{c.author}</span>
                  <span>
                    {stamp.toLocaleDateString(displayLanguage())} {stamp.toTimeString().slice(0, 5)}
                  </span>
                  <code title={c.oid}>{c.oid.slice(0, 8)}</code>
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
              rowHeight={rowHeight}
            />
          </div>
          {more && rows.length > 0 && <button onClick={() => load(rows.length)}>{tr('Load More')}</button>}
          {!rows.length && (
            <div className="resourcesEmptyState">
              {icon('git-commit')}
              {state.head ? tr('No matching commits') : tr('No commits yet')}
            </div>
          )}
        </div>
      </div>
      {!!rows.length && selection && (
        <Inspector
          key={selection}
          mode={mode}
          hash={selection}
          repo={state.path.split(/[\\/]/).pop() || state.path}
          refs={refs.get(selection) || []}
          compare={compare}
          clear={() => setCompare('')}
          tab={tab}
          setTab={setTab}
          expanded={expanded}
          maximize={maximize}
          right={right && !expanded}
          actions={(e) => context(e, { type: 'log', name: '', oid: selection })}
        />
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
  const [state, set] = useState<State>(),
    [offline, off] = useState(''),
    [err, error] = useState(''),
    [work, working] = useState(false),
    [scope, filter] = useState<Scope>(empty),
    [query, search] = useState('')
  const [menu, popup] = useState<Menu>(),
    [compare, pin] = useState(''),
    [selection, select] = useState(''),
    [tab, setTab] = useState<DetailTab>('Changes'),
    [position, setPosition] = useState<DetailsPosition>('bottom'),
    [expanded, expand] = useState(false),
    [plan, rebase] = useState<{ base: string; steps: Step[] }>()
  const [nav, setNav] = useState(() => navigationLayout())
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
  useMessages((m) => {
    if (m.type === 'error') error(m.message)
    if (m.type === 'location') remember(m.loc)
    if (m.type === 'offline') off(m.loc.host)
    if (m.type === 'draft') set((s) => (s ? { ...s, draft: m.draft } : s))
    if (m.type === 'state') {
      off('')
      set(m.state)
      remember({ host: m.state.host, path: m.state.path })
    }
    if (m.type === 'menu') act('menu')
    if (m.type === 'filterFile') go({ ...empty, file: m.file })
    if (m.type === 'commitDetailsPosition') setPosition(m.position === 'right' ? 'right' : 'bottom')
    if (m.type === 'gitNavigation') setNav(navigationLayout(m.layout))
    if (m.type === 'rebase') rebase(m)
    if (m.type === 'rebased') rebase(undefined)
  })
  useEffect(() => {
    const hide = () => popup(undefined)
    window.addEventListener('click', hide)
    return () => window.removeEventListener('click', hide)
  }, [])
  const errorBar = <ErrorBar error={err} clear={() => error('')} />
  if (offline || !state)
    return (
      <div className="git resourcesEmptyState">
        {errorBar}
        {offline ? (
          <>
            <span>{tr('{0} · Disconnected', offline)}</span>
            <button className="primary" onClick={() => send('connect')}>
              {tr('Connect to Server')}
            </button>
          </>
        ) : (
          !err && tr('Opening repository…')
        )}
      </div>
    )
  const context = (e: React.MouseEvent, x: Ref) => {
    e.preventDefault()
    e.stopPropagation()
    popup({
      kind: x.type === 'log' ? 'commit' : x.type,
      ref: x.name,
      hash: x.oid,
      x: Math.max(0, Math.min(e.clientX, window.innerWidth - 210)),
      y: Math.max(0, Math.min(e.clientY, window.innerHeight - 265)),
    })
  }
  return (
    <div
      className={'git gcol' + (expanded && !work && selection ? ' gexpanded' : '')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') popup(undefined)
      }}
    >
      <div className="gbar gtop">
        <button className="gbranch" title={tr('Switch Branch')} onClick={() => act('switch')}>
          {icon('git-branch')}
          <span className="grow">{state.branch}</span>
          {state.ahead && <span className="gahead">{state.ahead}</span>}
          {icon('chevron-down')}
        </button>
        <span className="toolSeparator" aria-hidden="true" />
        {['Fetch', 'Pull', 'Push', 'Stash'].map((s, i) => (
          <Button
            name={['cloud-download', 'arrow-down', 'arrow-up', 'archive'][i]}
            key={s}
            title={tr(s)}
            label={tr(s)}
            click={() => act(s.toLowerCase())}
          />
        ))}
        {!work && (
          <>
            <span className="toolSeparator" aria-hidden="true" />
            {compare ? (
              <button
                className="tool gbaseActive"
                title={tr('Clear Comparison · {0}', compare.slice(0, 8))}
                onClick={() => setCompare('')}
              >
                {icon('git-compare')}
                <span>{tr('Base')}</span>
                <code>{compare.slice(0, 8)}</code>
                {icon('close')}
              </button>
            ) : (
              <Button
                name="git-compare"
                title={tr('Set Comparison Base')}
                label={tr('Set Comparison Base')}
                disabled={!selection}
                click={() => setCompare(selection)}
              />
            )}
          </>
        )}
        <span className="grow gproject">
          {icon('repo')} {state.path.split(/[\\/]/).pop()} · {state.host || tr('Local')}
        </span>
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
              if (e.key === 'Enter') go({ ...scope, query })
              if (e.key === 'Escape') go(empty)
            }}
          />
          <Button name="search" title={tr('Search')} click={() => go({ ...scope, query })} />
        </div>
        <span className="toolSeparator" aria-hidden="true" />
        <Button name="refresh" title={tr('Refresh')} click={() => send('refresh')} />
        <Button name="terminal" title={tr('Open Terminal')} click={() => act('terminal')} />
        <Button name="pulse" title={tr('Git Activity')} click={() => act('activities')} />
        <button
          className="tool"
          title={tr('More Git Actions')}
          aria-expanded={menu?.kind === 'layout'}
          onClick={(e) => {
            e.stopPropagation()
            popup(
              menu?.kind === 'layout'
                ? undefined
                : { kind: 'layout', hash: '', x: 0, y: e.currentTarget.getBoundingClientRect().bottom + 3 },
            )
          }}
        >
          {icon('ellipsis')}
        </button>
      </div>
      {errorBar}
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
          update={(layout) => {
            setNav(layout)
            send('gitNavigation', { layout })
          }}
          work={work}
          onWork={() => {
            expand(false)
            working(true)
          }}
          onAll={() => go(empty)}
          all={!work && !scope.filter}
          selected={work ? undefined : scope.label}
          kind={scope.kind}
          choose={(x) => go({ ...empty, filter: x.oid, label: x.name, kind: x.type })}
          context={context}
        />
        {work ? (
          <Workspace state={state} drafted={(draft) => set({ ...state, draft })} />
        ) : (
          <>
            {(scope.filter || scope.file || scope.query) && (
              <div className="gbar">
                <span className="grow">
                  {icon('filter')} {scope.label || scope.filter} {scope.file} {scope.query}
                </span>
                <button onClick={() => go(empty)}>
                  {icon('close')} {tr('Clear Filters')}
                </button>
              </div>
            )}
            <History
              scope={scope}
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
      {menu?.kind === 'layout' ? (
        <div className="gmenu gposition" style={{ top: menu.y, right: 8 }}>
          <div>{tr('Commit Details Position')}</div>
          {(['bottom', 'right'] as const).map((p) => (
            <button
              key={p}
              aria-pressed={p === position}
              onClick={() => send('commitDetailsPosition', { position: p })}
            >
              {icon(p === 'bottom' ? 'layout-panel' : 'layout-sidebar-right')}
              <span className="grow">{p === 'bottom' ? tr('Bottom') : tr('Right')}</span>
              {p === position && icon('check')}
            </button>
          ))}
          <button onClick={() => act('menu')}>
            {icon('ellipsis')}
            {tr('More Git Actions')}
          </button>
        </div>
      ) : (
        menu && (
          <div className="gmenu" style={{ top: menu.y, left: menu.x }}>
            {menu.hash && (
              <button
                onClick={() => {
                  working(false)
                  setCompare(menu.hash)
                }}
              >
                {tr('Set Comparison Base')}
              </button>
            )}
            {(actions[menu.kind] || []).map(([id, label]) => (
              <button key={id} onClick={() => act(id, { ref: menu.ref, hash: menu.hash })}>
                {tr(label)}
              </button>
            ))}
            {menu.hash && (
              <button onClick={() => send('copyHash', { hash: menu.hash })}>{tr('Copy Commit ID')}</button>
            )}
          </div>
        )
      )}
      {plan && <Rebase {...plan} close={() => rebase(undefined)} />}
    </div>
  )
}
