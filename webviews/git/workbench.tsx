import { tr, displayLanguage } from '../../src/i18n'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { send, Button, icon, useMessages } from '../common'
import { graph, type Ref, type Commit, type State, type Step, type FileChange } from '../../src/git/model'
import { remember, Split, ErrorBar } from './parts'
import { act, request, FileList, FileActions, Workspace } from './diff'
const groups = [
  ['branch', 'Local Branches', 'git-branch'],
  ['remote', 'Remote Branches', 'cloud'],
  ['tag', 'Tags', 'tag'],
  ['stash', 'Stash', 'archive'],
  ['worktree', 'Worktrees', 'repo'],
  ['log', 'Reflog', 'history'],
  ['module', 'Submodules', 'package'],
]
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
const palette = ['#3794ff', '#be82fa', '#30b6a5', '#e8ae41', '#f17d97', '#9bc870']
type Detail = {
  hash: string
  parents: string[]
  base: string
  body: string
  author: string
  date: string
  files: FileChange[]
}
type Scope = { filter: string; query: string; file: string; label?: string }
const empty: Scope = { filter: '', query: '', file: '' }
type Menu = { x: number; y: number; kind: string; ref?: string; hash: string }
const rowHeight = 27
function History({
  scope,
  state,
  context,
  compare,
  setCompare,
}: {
  scope: Scope
  state: State
  context: (e: React.MouseEvent, x: Ref) => void
  compare: string
  setCompare: (s: string) => void
}) {
  const [rows, setRows] = useState<Commit[]>([]),
    [more, next] = useState(true),
    [pos, scroll] = useState(0)
  const [hash, select] = useState(''),
    [base, parent] = useState(''),
    [detail, show] = useState<Detail>(),
    [f, choose] = useState<FileChange>()
  const [count, size] = useState(35),
    list = useRef<HTMLDivElement>(null)
  const pending = useRef(0),
    details = useRef(0),
    append = useRef(false)
  const lanes = useMemo(() => graph(rows), [rows]),
    width = Math.max(
      76,
      Math.min(
        220,
        Math.max(1, ...lanes.slice(Math.max(0, pos - 8), pos + count + 10).map((l) => l.width)) * 14 + 20,
      ),
    )
  const refs = useMemo(() => {
    const map = new Map<string, Ref[]>()
    for (const x of state.refs)
      if (['branch', 'remote', 'tag'].includes(x.type)) map.set(x.oid, [...(map.get(x.oid) || []), x])
    return map
  }, [state.refs])
  const load = (skip: number) => {
    append.current = skip > 0
    const filter = state.refs.find((x) => x.name === scope.label)?.oid || scope.filter
    send('history', { ...scope, filter, skip, request: (pending.current = request()) })
  }
  const key = JSON.stringify(scope),
    sig = state.head + state.refs.map((x) => x.oid).join()
  useEffect(() => {
    setRows([])
    select('')
    parent('')
    show(undefined)
    choose(undefined)
    scroll(0)
    if (list.current) list.current.scrollTop = 0
    load(0)
  }, [key, sig])
  useEffect(() => {
    const el = list.current
    if (!el) return
    const observe = new ResizeObserver(() => size(Math.ceil(el.clientHeight / rowHeight) + 6))
    observe.observe(el)
    return () => observe.disconnect()
  }, [])
  useEffect(() => {
    if (hash) {
      send('detail', { hash, base: base || compare, request: (details.current = request()) })
    }
  }, [hash, base, compare])
  useMessages((m) => {
    if (m.request === pending.current) {
      pending.current = 0
      if (m.type === 'history') {
        setRows((old) => (append.current ? [...old, ...m.rows] : m.rows))
        next(m.rows.length === 160)
        if (!append.current && m.rows.length) select(m.rows[0].oid)
      }
    } else if (m.request === details.current && m.type === 'detail') {
      show(m.detail)
      choose(undefined)
    }
  }, false)
  function pick(hash: string, e?: React.MouseEvent) {
    if (e?.ctrlKey || e?.shiftKey) {
      setCompare(hash)
      return
    }
    select(hash)
    parent('')
  }
  const from = Math.max(0, pos - 5),
    end = Math.min(rows.length, pos + count)
  const col = { '--graph-width': width + 'px' } as React.CSSProperties
  return (
    <Split vertical start={0.53} id="timeline">
      <div className="gcol gtimeline">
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
                  className={'gcommitRow ' + (hash === c.oid ? 'gsel' : compare === c.oid ? 'gpick' : '')}
                  style={{ ...col, top: i * rowHeight }}
                  title={c.subject + '\n' + c.oid + '\n' + tr('Ctrl+click to set the comparison base')}
                  onClick={(e) => pick(c.oid, e)}
                  onContextMenu={(e) => context(e, { type: 'log', name: '', oid: c.oid })}
                >
                  <svg width={width} height={rowHeight}>
                    {l.edges.map(({ from, to }, k) => (
                      <path
                        key={k}
                        fill="none"
                        stroke={palette[(to === l.index ? from : to) % palette.length]}
                        strokeWidth={2}
                        d={
                          'M' +
                          (15 + from * 14) +
                          ' 0 V12 Q' +
                          (15 + from * 14) +
                          ' 16 ' +
                          (15 + (from + to) * 7) +
                          ' 19 T' +
                          (15 + to * 14) +
                          ' 28'
                        }
                      />
                    ))}
                    {!c.parents.length && (
                      <path
                        stroke={palette[l.index % palette.length]}
                        strokeWidth={2}
                        d={'M' + (15 + l.index * 14) + ' 0v14'}
                      />
                    )}
                    <circle
                      cx={15 + l.index * 14}
                      cy={13}
                      r={4.6}
                      fill={palette[l.index % palette.length]}
                      stroke="var(--surface)"
                    />
                  </svg>
                  <span className="gsubject">
                    {c.oid === state.head && <em>HEAD</em>}
                    {refs.get(c.oid)?.map((x) => (
                      <em key={x.type + x.name} className={x.type} title={x.name}>
                        {x.name}
                      </em>
                    ))}
                    {c.subject}
                  </span>
                  <span>{c.author}</span>
                  <span>
                    {stamp.toLocaleDateString(displayLanguage())} {stamp.toTimeString().slice(0, 5)}
                  </span>
                  <code>{c.oid.slice(0, 8)}</code>
                </button>
              )
            })}
          </div>
          {more && rows.length > 0 && <button onClick={() => load(rows.length)}>{tr('Load More')}</button>}
          {!rows.length && (
            <div className="center">
              {icon('git-commit')}
              {state.head ? tr('No matching commits') : tr('No commits yet')}
            </div>
          )}
        </div>
      </div>
      <div className="gcol">
        {detail && (
          <>
            <div className="gbar gflow">
              <code>{detail.hash.slice(0, 8)}</code>
              <b className="grow" title={detail.body + '\n' + detail.author + '\n' + detail.date}>
                {detail.body.split('\n')[0]}
              </b>
              {detail.parents.length > 1 && (
                <select
                  value={detail.base}
                  onChange={(e) => {
                    setCompare('')
                    parent(e.target.value)
                  }}
                >
                  {detail.parents.map((p, i) => (
                    <option key={p} value={p}>
                      {tr('Parent {0}', i + 1)} · {p.slice(0, 7)}
                    </option>
                  ))}
                </select>
              )}
              <button onClick={() => setCompare(compare ? '' : detail.hash)}>
                {icon('git-compare')}
                {compare ? tr('Clear Comparison · {0}', compare.slice(0, 8)) : tr('Set Comparison Base')}
              </button>
              <button
                title={tr('Commit Actions')}
                onClick={(e) => context(e, { type: 'log', name: '', oid: detail.hash })}
              >
                {icon('ellipsis')}
              </button>
            </div>
            <div className="gcol gchanged">
              <div className="gbar">
                <span>{tr('Changed Files ({0})', detail.files.length)}</span>
                <FileActions change={f} hash={detail.hash} base={detail.base} />
              </div>
              <div className="gscroll">
                <details className="gdetails">
                  <summary>{detail.author}</summary>
                  <small>{detail.date}</small>
                  <p>{detail.body}</p>
                  <code>{detail.hash}</code>
                </details>
                <FileList
                  items={detail.files}
                  select={choose}
                  chosen={f}
                  hash={detail.hash}
                  base={detail.base}
                />
              </div>
            </div>
          </>
        )}
      </div>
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
    [compare, setCompare] = useState(''),
    [plan, rebase] = useState<{ base: string; steps: Step[] }>(),
    [extra, add] = useState<Record<string, Ref[]>>({})
  const [closed, fold] = useState<string[]>(['log', 'module'])
  function go(s: Scope) {
    filter(s)
    search(s.query)
    working(false)
    setCompare('')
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
    if (m.type === 'extra') add((x) => ({ ...x, [m.group]: m.rows }))
    if (m.type === 'rebase') rebase(m)
    if (m.type === 'rebased') rebase(undefined)
  })
  useEffect(() => {
    if (state) for (const group of ['log', 'module']) if (!closed.includes(group)) send('extra', { group })
  }, [state?.head, state?.refs, closed])
  useEffect(() => {
    const hide = () => popup(undefined)
    window.addEventListener('click', hide)
    return () => window.removeEventListener('click', hide)
  }, [])
  const errorBar = <ErrorBar error={err} clear={() => error('')} />
  if (offline || !state)
    return (
      <div className="git center">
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
      className="git gcol"
      onKeyDown={(e) => {
        if (e.key === 'Escape') popup(undefined)
      }}
    >
      <div className="gbar gtop gflow">
        <button className="gbranch" title={tr('Switch Branch')} onClick={() => act('switch')}>
          {icon('git-branch')}
          <span className="grow">
            {state.branch} {state.ahead}
          </span>
          {icon('chevron-down')}
        </button>
        {['Fetch', 'Pull', 'Push', 'Stash'].map((s, i) => (
          <Button
            name={['cloud-download', 'arrow-down', 'arrow-up', 'archive'][i]}
            key={s}
            title={tr(s)}
            label={tr(s)}
            click={() => act(s.toLowerCase())}
          />
        ))}
        <span className="grow" />
        <Button
          name="account"
          title={tr('Accounts and Access')}
          label={state.account}
          click={() => act('accounts')}
        />
        <div className="row gsearch">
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
        <Button name="refresh" title={tr('Refresh')} click={() => send('refresh')} />
        <Button name="terminal" title={tr('Open Terminal')} click={() => act('terminal')} />
        <Button name="pulse" title={tr('Git Activity')} click={() => act('activities')} />
        <Button name="ellipsis" title={tr('More Git Actions')} click={() => act('menu')} />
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
      {!work && (scope.filter || scope.file || scope.query) && (
        <div className="gbar">
          <span>
            {icon('filter')} {scope.label || scope.filter} {scope.file} {scope.query}
          </span>
          <button onClick={() => go(empty)}>
            {icon('close')} {tr('Clear Filters')}
          </button>
        </div>
      )}
      <Split id="navigation" start={0.175} min={145}>
        <div className="gscroll gnav">
          <button
            className={work ? 'gsel' : ''}
            title={tr('Working Tree Changes')}
            onClick={() => working(true)}
          >
            {icon('files')}
            <span className="grow gworkLong">{tr('Working Tree Changes')}</span>
            <span className="grow gworkShort">{tr('Changes')}</span>
            <span className="gbadge">{state.files.length}</span>
          </button>
          <button className={!work && !scope.filter ? 'gsel' : ''} onClick={() => go(empty)}>
            {icon('history')}
            {tr('All Commits')}
          </button>
          {groups.map(([kind, title, glyph]) => {
            const collapsed = closed.includes(kind)
            const items = extra[kind] || state.refs.filter((x) => x.type === kind)
            return (
              <div key={kind}>
                <div className="growLine">
                  <button
                    className="grow"
                    onClick={() => fold(collapsed ? closed.filter((x) => x !== kind) : [...closed, kind])}
                  >
                    {icon(collapsed ? 'chevron-right' : 'chevron-down')}
                    <b>{tr(title)}</b>
                  </button>
                  {kind !== 'log' && (
                    <Button
                      name="add"
                      title={tr('Add {0}', tr(title))}
                      click={() =>
                        act(
                          (
                            {
                              branch: 'create',
                              remote: 'addRemote',
                              tag: 'tag',
                              stash: 'stash',
                              worktree: 'addTree',
                              module: 'addModule',
                            } as Record<string, string>
                          )[kind],
                        )
                      }
                    />
                  )}
                </div>
                {!collapsed &&
                  items.map((x, i) => (
                    <button
                      key={i}
                      title={x.name + '　' + (x.note || '')}
                      className={'gref ' + (scope.label === x.name ? 'gsel' : '')}
                      onContextMenu={(e) => context(e, x)}
                      onClick={(e) =>
                        x.type === 'worktree'
                          ? act('tree', { ref: x.name })
                          : x.type === 'module'
                            ? context(e, x)
                            : go({ ...empty, filter: x.oid, label: x.name })
                      }
                      onDoubleClick={() => {
                        if (kind === 'branch' && state.branch !== x.name) act('switch', { ref: x.name })
                      }}
                    >
                      {icon(glyph)}
                      <span className="grow">
                        {x.name}
                        {['log', 'stash'].includes(kind) ? ' ' + (x.note || '') : ''}
                      </span>
                      {state.branch === x.name && kind === 'branch' && icon('check')}
                    </button>
                  ))}
              </div>
            )
          })}
        </div>
        {work ? (
          <Workspace state={state} drafted={(draft) => set({ ...state, draft })} />
        ) : (
          <History scope={scope} state={state} compare={compare} setCompare={setCompare} context={context} />
        )}
      </Split>
      {menu && (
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
      )}
      {plan && <Rebase {...plan} close={() => rebase(undefined)} />}
    </div>
  )
}
