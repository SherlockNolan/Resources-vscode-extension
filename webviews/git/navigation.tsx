import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { tr } from '../../src/i18n'
import type { Ref, State, WorktreeOverview } from '../../src/git/model'
import { navigationLayout, type Section, type NavigationLayout, type Weights } from '../../src/git/navigation'
import { Button, icon, send, useMessages } from '../common'
import { MenuItem, MoreMenu } from '../menu'
import { act, request } from './diff'
import { clippedTitle } from './parts'
import {
  filterRange,
  isFilterRef,
  navigationRefs,
  refKey,
  merged,
  treeLabel,
  type Folder,
  type TreeFilter,
} from './refs'
import { treeStatus } from './worktrees'

const info: Record<Section, { title: string; empty: string; action?: string }> = {
  worktree: { title: 'Worktrees', empty: 'No worktrees.', action: 'addTree' },
  branch: { title: 'Branches', empty: 'No branches.', action: 'create' },
  remote: { title: 'Remotes', empty: 'No remotes.', action: 'addRemote' },
  stash: { title: 'Stashes', empty: 'No stashes.', action: 'stash' },
  tag: { title: 'Tags', empty: 'No tags.', action: 'tag' },
  log: { title: 'Reflog', empty: 'No reflog entries.' },
  module: { title: 'Submodules', empty: 'No submodules.', action: 'addModule' },
}
const toggle = <T,>(items: T[], key: T) =>
  items.includes(key) ? items.filter((x) => x !== key) : [...items, key]
type Props = {
  state: State
  layout: NavigationLayout
  update: (next: NavigationLayout) => void
  work: boolean
  onWork: () => void
  all: boolean
  onAll: () => void
  overview?: WorktreeOverview
  filter?: TreeFilter
  onFilter: (mode: TreeFilter) => void
  selected: Ref[]
  highlight: (ref?: Ref) => void
  choose: (refs: Ref[]) => void
  context: (e: React.MouseEvent, x: Ref) => void
}

function useExtra(state: State, log: boolean, module: boolean) {
  const [rows, set] = useState<Partial<Record<Section, Ref[]>>>({})
  const [failed, fail] = useState<Partial<Record<Section, boolean>>>({})
  const pending = useRef<Record<string, number>>({})
  useMessages((m) => {
    if (!m.request || (m.type !== 'extra' && m.type !== 'error')) return
    const group = Object.keys(pending.current).find((k) => pending.current[k] === m.request)
    if (!group) return
    delete pending.current[group]
    fail((old) => ({ ...old, [group]: m.type === 'error' }))
    if (m.type === 'extra') set((old) => ({ ...old, [group]: m.rows }))
  }, false)
  function load(group: Section) {
    send('extra', { group, request: (pending.current[group] = request()) })
  }
  useEffect(() => {
    if (log) load('log')
  }, [state.head, state.refs, log])
  useEffect(() => {
    if (module) load('module')
  }, [state.head, state.refs, module])
  return { rows, load, failed }
}

// Leave the subtree mounted for the exit transition, but take it out of
// keyboard navigation immediately. CSS handles reversals and reduced motion.
function Disclosure({
  open,
  nested,
  children,
}: {
  open: boolean
  nested?: boolean
  children: React.ReactNode
}) {
  const [present, setPresent] = useState(open)
  const node = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (open) return setPresent(true)
    const transitions = node.current?.getAnimations() ?? []
    if (!transitions.length) return setPresent(false)
    let active = true
    void Promise.allSettled(transitions.map((t) => t.finished)).then(() => {
      if (active) setPresent(false)
    })
    return () => {
      active = false
    }
  }, [open])
  if (!present && !open) return null
  return (
    <div ref={node} className={nested ? 'gfolderContent' : 'gsectionContent'} inert={!open}>
      {nested ? <div>{children}</div> : children}
    </div>
  )
}

type TreeProps = Pick<Props, 'layout' | 'update' | 'context' | 'overview' | 'highlight'> & {
  selected: ReadonlyMap<string, Ref>
  choose: (ref: Ref, event: React.MouseEvent) => void
}
function RefTree({ root, props, depth = 0 }: { root: Folder; props: TreeProps; depth?: number }) {
  const { layout, update, context, choose, selected } = props
  const style = { paddingLeft: 6 + depth * 14 }
  return (
    <>
      {[...root.folders.values()].map((f) => {
        const closed = layout.folders.includes(f.id)
        return (
          <React.Fragment key={f.id}>
            <button
              className="gfolder"
              style={style}
              aria-expanded={!closed}
              onClick={() => update({ ...layout, folders: toggle(layout.folders, f.id) })}
            >
              {icon('chevron-down')}
              {f.remote && icon('cloud')}
              <span className="gname" onMouseEnter={(e) => clippedTitle(e.currentTarget, f.label)}>
                {f.label}
              </span>
              {f.remote && <small>{f.count}</small>}
            </button>
            <Disclosure open={!closed} nested>
              <RefTree root={f} props={props} depth={depth + 1} />
            </Disclosure>
          </React.Fragment>
        )
      })}
      {root.entries.map(({ ref: x, current, glyph, detail, label, title }, index) => {
        const active = selected.has(refKey(x))
        const tree =
          x.type === 'worktree' && props.overview?.trees.find((t) => t.name === x.name && t.oid === x.oid)
        const base = props.overview?.base || ''
        return (
          <button
            key={x.type === 'log' ? index : x.name}
            className={'gref ' + (tree ? 'gcheckout ' : '') + (active ? 'gsel' : '')}
            style={x.type === 'branch' || x.type === 'remote' ? { paddingLeft: 26 + depth * 14 } : style}
            data-ref={x.name}
            aria-pressed={isFilterRef(x) ? active : undefined}
            aria-current={current || undefined}
            title={title || (x.type === 'worktree' ? x.name : undefined)}
            onContextMenu={(e) => context(e, x)}
            onClick={(e) => (x.type === 'module' ? context(e, x) : choose(x, e))}
            onDoubleClick={(e) => {
              if (x.type === 'branch' && !current && !e.ctrlKey && !e.metaKey && !e.shiftKey)
                act('switch', { ref: x.name })
            }}
            onMouseEnter={(e) => {
              if (isFilterRef(x)) props.highlight(x)
              const el = e.currentTarget
              const cut = Array.from(el.children).some((c) => c.scrollWidth > c.clientWidth)
              el.title = tree
                ? [tree.name, treeLabel(tree), treeStatus(tree, base)].join(' · ')
                : [title || (cut || x.type === 'worktree' ? x.name : ''), cut && detail]
                    .filter(Boolean)
                    .join(' · ')
            }}
            onMouseLeave={() => props.highlight()}
            onFocus={(e) => {
              if (isFilterRef(x) && e.currentTarget.matches(':focus-visible')) props.highlight(x)
            }}
            onBlur={() => props.highlight()}
          >
            {icon(glyph)}
            {tree ? (
              <>
                <span className="gcheckoutLabel grow">
                  <span className="gname">
                    {label}
                    {current && icon('check')}
                  </span>
                  <small>{treeLabel(tree)}</small>
                </span>
                <span className="gcheckoutStatus" aria-label={treeStatus(tree, base)}>
                  <small className={tree.conflicts ? 'gconflictCount' : tree.dirty ? 'gdirtyCount' : ''}>
                    {tree.missing
                      ? tr('Missing')
                      : tree.unavailable
                        ? tr('Unavailable')
                        : tree.conflicts
                          ? tr('{0} conflicts', tree.conflicts)
                          : tree.dirty
                            ? tr('{0} changed', tree.dirty)
                            : tr('Clean')}
                  </small>
                  <small>
                    {tree.locked && icon('lock')}
                    {merged(tree, base)
                      ? tr('Merged')
                      : tree.ahead !== undefined && (tree.note !== base || tree.detached)
                        ? '↑' + tree.ahead
                        : ''}
                    {!!tree.behind && ' ↓' + tree.behind}
                  </small>
                </span>
              </>
            ) : (
              <>
                <span className="gname">{label}</span>
                {detail && <small>{detail}</small>}
              </>
            )}
            {!tree && current && icon('check')}
          </button>
        )
      })}
    </>
  )
}

function defaultWeight(group: Folder): number {
  let count = group.entries.length
  for (const f of group.folders.values()) {
    if (count >= 6) break
    count += 1 + defaultWeight(f)
  }
  return Math.min(6, count)
}

// Share only the space above the one-row minimum. Other sections keep their size.
function SectionDivider({
  before,
  after,
  weights,
  save,
}: {
  before: Section
  after: Section
  weights: Weights
  save: (w: Weights) => void
}) {
  const drag = useRef<{
    start: number
    left: HTMLElement
    right: HTMLElement
    free: number
    sum: number
    ratio: number
  }>(undefined)
  const a = weights[before]!,
    b = weights[after]!
  const resize = (left: number) => save({ ...weights, [before]: left, [after]: a + b - left })
  const cancel = () => {
    const d = drag.current
    if (!d) return
    d.left.style.setProperty('--weight', String(a))
    d.right.style.setProperty('--weight', String(b))
    drag.current = undefined
  }
  return (
    <div
      role="separator"
      className="gsectionDivider"
      aria-orientation="horizontal"
      tabIndex={0}
      aria-label={tr('Resize {0} and {1}', tr(info[before].title), tr(info[after].title))}
      aria-valuenow={a + b ? Math.round((100 * a) / (a + b)) : 0}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return
        const right = e.currentTarget.parentElement!
        const left = right.parentElement!.querySelector<HTMLElement>('[data-section="' + before + '"]')!
        const free = [left, right].reduce(
          (v, el) => v + el.getBoundingClientRect().height - parseFloat(getComputedStyle(el).flexBasis),
          0,
        )
        if (free <= 0 || !(a + b)) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { start: e.clientY, left, right, free, sum: a + b, ratio: a / (a + b) }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        const next = d.sum * Math.max(0, Math.min(1, d.ratio + (e.clientY - d.start) / d.free))
        d.left.style.setProperty('--weight', String(next))
        d.right.style.setProperty('--weight', String(d.sum - next))
      }}
      onPointerUp={() => {
        if (!drag.current) return
        const left = Number(drag.current.left.style.getPropertyValue('--weight'))
        drag.current = undefined
        resize(left)
      }}
      onLostPointerCapture={cancel}
      onPointerCancel={cancel}
      onDoubleClick={() => save({})}
      onKeyDown={(e) => {
        if (e.key === 'Escape') return cancel()
        if (e.key === 'Enter') return save({})
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
        e.preventDefault()
        resize(Math.min(a + b, Math.max(0, a + (e.key === 'ArrowDown' ? 1 : -1) * (a + b) * 0.08)))
      }}
    />
  )
}

function Options({
  section: key,
  layout,
  change,
}: {
  section?: Section
  layout: NavigationLayout
  change: (p: Partial<NavigationLayout>) => void
}) {
  const { order, hidden, sort, flat } = layout
  const visible = order.filter((k) => !hidden.includes(k))
  const item = (title: string, patch: Partial<NavigationLayout>, checked?: boolean, disabled = false) => (
    <MenuItem key={title} label={title} checked={checked} disabled={disabled} run={() => change(patch)} />
  )
  const step = (k: Section, direction: number) => {
    const index = order.indexOf(k),
      dest = order.indexOf(visible[visible.indexOf(k) + direction])
    const next = [...order]
    if (dest >= 0) [next[index], next[dest]] = [next[dest], next[index]]
    return item(tr(direction === 1 ? 'Move Down' : 'Move Up'), { order: next }, undefined, dest < 0)
  }
  return (
    <>
      {key ? (
        <>
          {step(key, -1)}
          {step(key, 1)}
          <hr />
          {item(tr('Hide Section'), { hidden: [...hidden, key] })}
        </>
      ) : (
        <>
          {order.map((k) => item(tr(info[k].title), { hidden: toggle(hidden, k) }, !hidden.includes(k)))}
          <hr />
          {item(tr('Branch Tree'), { flat: false }, !flat)}
          {item(tr('Flat Branch List'), { flat: true }, flat)}
          <hr />
          {item(tr('Default Order'), { sort: 'default' }, sort === 'default')}
          {item(tr('Name Ascending'), { sort: 'asc' }, sort === 'asc')}
          {item(tr('Name Descending'), { sort: 'desc' }, sort === 'desc')}
          <hr />
          {item(tr('Reset Navigation Layout'), { ...navigationLayout(), columns: layout.columns })}
        </>
      )}
    </>
  )
}

export function GitNavigation(props: Props) {
  const { layout, state, work, onWork, all, onAll, update } = props
  const { order, hidden, closed } = layout
  const change = (patch: Partial<NavigationLayout>) => update({ ...layout, ...patch })
  const open = (k: Section) => !hidden.includes(k) && !closed.includes(k)
  const { rows, load, failed } = useExtra(state, open('log'), open('module'))
  const roots = useMemo(
    () => navigationRefs(state, rows, layout.flat, layout.sort),
    [
      state.refs,
      state.branch,
      state.path,
      state.host,
      state.remotes,
      state.files.length,
      state.ahead,
      rows,
      layout.flat,
      layout.sort,
    ],
  )
  const [drag, start] = useState<Section>()
  const anchor = useRef('')
  const selected = new Map(props.selected.map((x) => [refKey(x), x]))
  function choose(ref: Ref, event: React.MouseEvent) {
    props.highlight()
    const key = refKey(ref)
    const additive = event.ctrlKey || event.metaKey
    const remove = !event.shiftKey && selected.has(key) && (additive || ref.type === 'worktree')
    if (!isFilterRef(ref) || (!additive && !event.shiftKey && !remove)) {
      anchor.current = key
      return props.choose([ref])
    }
    const next = new Map<string, Ref>()
    if (!selected.has(anchor.current)) anchor.current = [...selected.keys()].at(-1) || ''
    // Extending a branch range preserves explicitly selected directories, and vice versa.
    const sameGroup = (x: Ref) => (x.type === 'worktree') === (ref.type === 'worktree')
    const start = selected.get(anchor.current)
    for (const [id, item] of selected) {
      if (
        isFilterRef(item) &&
        (additive || remove || (event.shiftKey && start && sameGroup(start) && !sameGroup(item)))
      )
        next.set(id, item)
    }
    if (event.shiftKey && selected.has(anchor.current)) {
      for (const x of filterRange(roots, layout, anchor.current, ref)) next.set(refKey(x), x)
    } else {
      if (remove) next.delete(key)
      else next.set(key, ref)
      anchor.current = next.has(key) ? key : [...next.keys()].at(-1) || ''
    }
    props.choose([...next.values()])
  }
  const [target, mark] = useState<Section>()
  const visible = order.filter((k) => !hidden.includes(k))
  const flexible = visible.filter((k) => open(k) && (roots[k].entries.length || roots[k].folders.size))
  const weights: Weights = { ...layout.weights }
  for (const k of flexible) {
    const lines = k === 'worktree' && props.overview ? 2 : 1
    weights[k] ??= Math.min(8, defaultWeight(roots[k]) * lines)
  }
  // Normalize the visible weights so even the last open section transitions
  // smoothly from its full height. Keep saved and dragged weights unscaled.
  const total = flexible.reduce((sum, k) => sum + weights[k]!, 0) || 1
  const more = (section?: Section) => {
    const title = section ? tr('{0} Options', tr(info[section].title)) : tr('Navigation Options')
    return (
      <MoreMenu title={title} className="gnavMenu">
        <Options section={section} layout={layout} change={change} />
      </MoreMenu>
    )
  }
  const finish = () => {
    start(undefined)
    mark(undefined)
  }
  return (
    <>
      <div className="gnav">
        <div className="gpin">
          <button className={work ? 'gsel' : ''} aria-label={tr('Working Tree Changes')} onClick={onWork}>
            {icon('files')}
            <span className="grow gworkLong">{tr('Working Tree Changes')}</span>
            <span className="grow gworkShort">{tr('Changes')}</span>
            <span className="gbadge">{state.files.length}</span>
          </button>
          {more()}
        </div>
        <button className={all ? 'gsel' : ''} onClick={onAll}>
          {icon('history')}
          {tr('All Commits')}
        </button>
        <div className="gtreeFilters">
          <button className={props.filter === 'trees' ? 'gsel' : ''} onClick={() => props.onFilter('trees')}>
            {icon('worktree')}
            <span className="grow">{tr('Worktree Branches')}</span>
          </button>
          <div className="row">
            <button
              className={props.filter === 'unmerged' ? 'gsel grow' : 'grow'}
              onClick={() => props.onFilter('unmerged')}
            >
              {icon('git-branch')}
              <span className="grow">{tr('Unmerged Branches')}</span>
            </button>
            <button
              className="tool gtreeBase"
              title={tr('Choose Worktree Base Branch')}
              aria-label={tr('Choose Worktree Base Branch')}
              onClick={() => send('pickWorktreeBase')}
            >
              <span className="grow">{props.overview?.base || tr('Base')}</span>
              {icon('chevron-down')}
            </button>
          </div>
        </div>
        <div className="gscroll gsections" style={{ '--weight-total': total } as React.CSSProperties}>
          {visible.map((k) => {
            const group = roots[k]
            const { title, action, empty } = info[k]
            const pos = flexible.indexOf(k)
            const expanded = open(k)
            const isExtra = k === 'log' || k === 'module'
            const direction =
              drag && target === k && drag !== k
                ? order.indexOf(drag) < order.indexOf(k)
                  ? 'after'
                  : 'before'
                : undefined
            return (
              <section
                key={k}
                data-section={k}
                data-drop={direction}
                aria-label={tr(title)}
                className={expanded ? 'expanded' : ''}
                style={{ '--weight': pos < 0 ? 0 : weights[k] } as React.CSSProperties}
                onDragOver={(e) => {
                  if (drag) {
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                    mark(k)
                  }
                }}
                onDrop={(e) => {
                  if (!drag) return
                  e.preventDefault()
                  const next = order.filter((x) => x !== drag)
                  next.splice(order.indexOf(k), 0, drag)
                  change({ order: next })
                  finish()
                }}
              >
                {pos > 0 && (
                  <SectionDivider
                    before={flexible[pos - 1]}
                    after={k}
                    weights={weights}
                    save={(weights) => change({ weights })}
                  />
                )}
                <div className="grefGroup">
                  <button
                    className="grow"
                    draggable
                    aria-expanded={expanded}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('application/x-resources-git-section', k)
                      start(k)
                    }}
                    onDragEnd={finish}
                    onClick={() => change({ closed: toggle(closed, k) })}
                  >
                    {icon('chevron-down')}
                    <span className="grow" onMouseEnter={(e) => clippedTitle(e.currentTarget, tr(title))}>
                      {tr(title)}
                    </span>
                  </button>
                  {action && <Button name="add" title={tr('Add {0}', tr(title))} click={() => act(action)} />}
                  <Button
                    name="refresh"
                    title={tr('Refresh {0}', tr(title))}
                    click={() => (isExtra ? load(k) : send('refresh'))}
                  />
                  {more(k)}
                </div>
                <Disclosure open={expanded}>
                  {group.entries.length || group.folders.size ? (
                    <div className="gscroll gsectionBody">
                      <RefTree
                        root={group}
                        props={{
                          layout,
                          update,
                          context: props.context,
                          selected,
                          highlight: props.highlight,
                          choose,
                          overview: props.overview,
                        }}
                      />
                    </div>
                  ) : failed[k] ? (
                    <button onClick={() => load(k)}>
                      {icon('refresh')}
                      {tr('Retry')}
                    </button>
                  ) : (
                    <div className="gsectionEmpty">{isExtra && !rows[k] ? tr('Loading…') : tr(empty)}</div>
                  )}
                </Disclosure>
              </section>
            )
          })}
        </div>
      </div>
    </>
  )
}
