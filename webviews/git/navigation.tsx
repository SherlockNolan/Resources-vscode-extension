import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { tr } from '../../src/i18n'
import type { Ref, State } from '../../src/git/model'
import { navigationLayout, type Section, type NavigationLayout, type Weights } from '../../src/git/navigation'
import { Button, icon, send, useMessages } from '../common'
import { act, request } from './diff'
import { clippedTitle } from './parts'
import { navigationRefs, type Folder } from './refs'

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
  selected?: string
  kind?: Section
  choose: (x: Ref) => void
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

function RefTree({ root, props, depth = 0 }: { root: Folder; props: Props; depth?: number }) {
  const { layout, update, context, choose, selected, kind } = props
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
      {root.entries.map(({ ref: x, current, glyph, detail, label }, index) => {
        const active = kind === x.type && selected === x.name
        return (
          <button
            key={x.type === 'log' ? index : x.name}
            className={'gref ' + (active ? 'gsel' : '')}
            style={x.type === 'branch' || x.type === 'remote' ? { paddingLeft: 26 + depth * 14 } : style}
            data-ref={x.name}
            aria-current={current || undefined}
            aria-pressed={x.type === 'worktree' || x.type === 'module' ? undefined : active}
            onContextMenu={(e) => context(e, x)}
            onClick={(e) =>
              x.type === 'worktree'
                ? act('tree', { ref: x.name })
                : x.type === 'module'
                  ? context(e, x)
                  : choose(x)
            }
            onDoubleClick={() => {
              if (x.type === 'branch' && !current) act('switch', { ref: x.name })
            }}
            onMouseEnter={(e) => {
              const el = e.currentTarget
              const cut = Array.from(el.children).some((c) => c.scrollWidth > c.clientWidth)
              el.title = cut || x.type === 'worktree' ? [x.name, detail].filter(Boolean).join(' · ') : ''
            }}
          >
            {icon(glyph)}
            <span className="gname">{label}</span>
            {detail && <small>{detail}</small>}
            {current && icon('check')}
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

type Popup = { anchor: HTMLElement; section?: Section }
function Options({
  menu,
  layout,
  change,
  close,
}: {
  menu: Popup
  layout: NavigationLayout
  change: (p: Partial<NavigationLayout>) => void
  close: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const panel = ref.current!
    const box = menu.anchor.getBoundingClientRect()
    panel.style.left =
      Math.max(0, Math.min(box.right - panel.offsetWidth, innerWidth - panel.offsetWidth)) + 'px'
    panel.style.top = Math.max(0, Math.min(box.bottom, innerHeight - panel.offsetHeight)) + 'px'
    panel.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    const outside = (e: Event) => {
      if (!panel.contains(e.target as Node) && !menu.anchor.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      window.removeEventListener('resize', close)
    }
  }, [menu])
  const { section: key } = menu
  const { order, hidden, sort, flat } = layout
  const visible = order.filter((k) => !hidden.includes(k))
  const item = (title: string, patch: Partial<NavigationLayout>, checked?: boolean, disabled = false) => (
    <button
      key={title}
      role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => {
        close()
        menu.anchor.focus()
        change(patch)
      }}
    >
      <span>{checked && icon('check')}</span>
      {title}
    </button>
  )
  const step = (k: Section, direction: number) => {
    const index = order.indexOf(k),
      dest = order.indexOf(visible[visible.indexOf(k) + direction])
    const next = [...order]
    if (dest >= 0) [next[index], next[dest]] = [next[dest], next[index]]
    return item(tr(direction === 1 ? 'Move Down' : 'Move Up'), { order: next }, undefined, dest < 0)
  }
  return (
    <div
      className="gmenu gnavMenu"
      role="menu"
      ref={ref}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          close()
          menu.anchor.focus()
          return
        }
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
        e.preventDefault()
        const buttons = Array.from(
          e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
        )
        buttons[
          (buttons.indexOf(document.activeElement as HTMLButtonElement) +
            (e.key === 'ArrowDown' ? 1 : -1) +
            buttons.length) %
            buttons.length
        ]?.focus()
      }}
    >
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
          {item(tr('Reset Navigation Layout'), navigationLayout())}
        </>
      )}
    </div>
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
  const [menu, popup] = useState<Popup>()
  const [drag, start] = useState<Section>()
  const [target, mark] = useState<Section>()
  const visible = order.filter((k) => !hidden.includes(k))
  const flexible = visible.filter((k) => open(k) && (roots[k].entries.length || roots[k].folders.size))
  const weights: Weights = { ...layout.weights }
  for (const k of flexible) weights[k] ??= defaultWeight(roots[k])
  // Normalize the visible weights so even the last open section transitions
  // smoothly from its full height. Keep saved and dragged weights unscaled.
  const total = flexible.reduce((sum, k) => sum + weights[k]!, 0) || 1
  const more = (section?: Section) => {
    const title = section ? tr('{0} Options', tr(info[section].title)) : tr('Navigation Options')
    return (
      <button
        className="tool"
        title={title}
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={!!menu && menu.section === section}
        onClick={(e) =>
          popup(menu?.anchor === e.currentTarget ? undefined : { anchor: e.currentTarget, section })
        }
      >
        {icon('ellipsis')}
      </button>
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
          <button
            className={work ? 'gsel' : ''}
            aria-pressed={work}
            aria-label={tr('Working Tree Changes')}
            onClick={onWork}
          >
            {icon('files')}
            <span className="grow gworkLong">{tr('Working Tree Changes')}</span>
            <span className="grow gworkShort">{tr('Changes')}</span>
            <span className="gbadge">{state.files.length}</span>
          </button>
          {more()}
        </div>
        <button className={all ? 'gsel' : ''} aria-pressed={all} onClick={onAll}>
          {icon('history')}
          {tr('All Commits')}
        </button>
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
                      <RefTree root={group} props={props} />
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
      {menu && <Options menu={menu} layout={layout} change={change} close={() => popup(undefined)} />}
    </>
  )
}
