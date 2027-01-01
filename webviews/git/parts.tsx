import { tr, displayLanguage } from '../../src/i18n'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { send, saved, persist, Button, icon, useMessages } from '../common'
import type { Activity } from '../../src/git/model'
import '../git/style.css'
const layout: Record<string, number> = { ...saved.layout }
window.addEventListener('message', (e) => {
  if (e.data?.type === 'layout') Object.assign(layout, e.data.layout, saved.layout)
})
type Position = { hash: string; tab: string; file?: string; scroll?: number }
let current = saved.loc
let position: Position | undefined = saved.position
export function remember(loc: any) {
  if (current?.path !== loc?.path || current?.host !== loc?.host) position = undefined
  current = loc
  persist({ loc, layout, position })
}
export function rememberPosition(update: Position) {
  if (!current) return
  position = { ...(position?.hash === update.hash ? position : {}), ...update }
  remember(current)
}
export function savedPosition(loc: { host: string; path: string }): Position | undefined {
  if (saved.loc?.host === loc.host && saved.loc?.path === loc.path) return saved.position
}
// Measure on demand because pane widths and graph columns can change while the row is mounted.
export function clippedTitle(el: HTMLElement, text: string, detail?: string) {
  el.title = detail || (el.scrollWidth > el.clientWidth ? text : '')
}
export function Split({
  id,
  start,
  min = 90,
  vertical = false,
  children,
}: {
  id: string
  start: number
  min?: number
  vertical?: boolean
  children: [React.ReactNode, React.ReactNode]
}) {
  // Old layouts used 0.996 to leave room for the handle at the far edge.
  const read = () => (layout[id] === 0.996 ? 1 : (layout[id] ?? start))
  const [frac, set] = useState(read)
  const drag = useRef<{
    pointer: number
    origin: number
    offset: number
    length: number
    before: number
    restore: number
  }>(undefined)
  const restoreKey = id + 'Open'
  useLayoutEffect(() => {
    drag.current = undefined
    set(read())
  }, [id])
  const expanded = (value: number) => value > 0 && value < 1
  const previous = () => (expanded(frac) ? frac : (layout[restoreKey] ?? start))
  useMessages((m) => {
    if (m.type === 'layout' && !drag.current) set(read())
  }, false)
  const commit = (value: number, before = previous()) => {
    const restore = expanded(value) ? value : before
    layout[restoreKey] = restore
    layout[id] = value
    set(value)
    remember(current)
    send('layout', { id, value, restore })
  }
  const coordinate = (e: React.PointerEvent) => (vertical ? e.clientY : e.clientX)
  const begin = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.isPrimary || drag.current) return
    const handle = e.currentTarget
    const box = handle.parentElement!.getBoundingClientRect()
    const rect = handle.getBoundingClientRect()
    const length = vertical ? box.height - rect.height : box.width - rect.width
    if (length <= 0) return
    handle.setPointerCapture(e.pointerId)
    drag.current = {
      pointer: e.pointerId,
      origin: coordinate(e),
      length,
      offset: vertical ? rect.top - box.top : rect.left - box.left,
      before: frac,
      restore: previous(),
    }
  }
  const move = (e: React.PointerEvent<HTMLDivElement>, finish = false) => {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    const delta = coordinate(e) - d.origin
    const offset = d.offset + delta
    const snap = Math.min(36, d.length * 0.1)
    const lower = Math.min(0.35, min / d.length)
    let next = d.before
    if (Math.abs(delta) >= 2) {
      // A short inward pull restores the last open position. Continue dragging
      // past that position to resize with the same gesture.
      if (d.before === 0 && delta < 10) next = 0
      else if (d.before === 1 && delta > -10) next = 1
      else if (d.before !== 0 && offset <= snap) next = 0
      else if (d.before !== 1 && offset >= d.length - snap) next = 1
      else if (d.before === 0 && offset <= d.restore * d.length) next = d.restore
      else if (d.before === 1 && offset >= d.restore * d.length) next = d.restore
      else next = Math.max(lower, Math.min(1 - lower, offset / d.length))
    }
    if (!finish) return set(next)
    drag.current = undefined
    if (next === d.before) set(next)
    else commit(next, d.restore)
  }
  const cancel = () => {
    if (!drag.current) return
    set(drag.current.before)
    drag.current = undefined
  }
  return (
    <div className={'gsplit ' + (vertical ? 'gvert' : '')} data-split={id}>
      <div
        className="gpane"
        hidden={frac === 0}
        style={{
          flex: frac,
          minWidth: !vertical && expanded(frac) ? 'min(35%, ' + min + 'px)' : undefined,
        }}
      >
        {children[0]}
      </div>
      <div
        className="gdivider"
        role="separator"
        tabIndex={0}
        aria-label={tr('Resize panes')}
        aria-orientation={vertical ? 'horizontal' : 'vertical'}
        aria-valuenow={Math.round(frac * 100)}
        onDoubleClick={() => commit(expanded(frac) ? start : previous())}
        onPointerDown={begin}
        onPointerMove={(e) => move(e)}
        onPointerUp={(e) => move(e, true)}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onKeyDown={(e) => {
          if (e.key === 'Escape') return cancel()
          if (drag.current) return
          const back = vertical ? 'ArrowUp' : 'ArrowLeft'
          const forward = vertical ? 'ArrowDown' : 'ArrowRight'
          if (e.key === 'Home') commit(0)
          else if (e.key === 'End') commit(1)
          else if (e.key === 'Enter') commit(expanded(frac) ? 0 : previous())
          else if (e.key === back || e.key === forward) {
            const direction = e.key === back ? -1 : 1
            if (expanded(frac)) commit(Math.min(0.92, Math.max(0.08, frac + direction * 0.04)))
            else if ((frac === 0) === (direction === 1)) commit(previous())
          } else return
          e.preventDefault()
        }}
      />
      <div className="gpane" hidden={frac === 1} style={{ flex: 1 - frac }}>
        {children[1]}
      </div>
    </div>
  )
}
export function ErrorBar({ error, clear }: { error: string; clear: () => void }) {
  return error ? (
    <div className="gerror row">
      <span>{error}</span>
      <Button name="close" title={tr('Close')} click={clear} />
    </div>
  ) : null
}
const host = (x: Activity) => x.host || tr('Local')
const name = (x: Activity) => x.path.split(/[\\/]/).pop() || x.path
const activityRepo = (x: Activity) => JSON.stringify([x.host, x.path])
const activitySourceLabel = (x: Activity) => {
  if (x.source === 'user') return tr('User')
  if (x.source === 'browse') return tr('Background') + ' · ' + tr('View Read')
  return tr('Background')
}
const seconds = (ms: number) =>
  ms < 1000
    ? ms + ' ms'
    : ms < 60000
      ? (ms / 1000).toFixed(1) + ' s'
      : Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')
const status = (x: Activity) =>
  ({
    'In Queue': 'clock',
    Succeeded: 'pass',
    Running: 'loading codicon-modifier-spin',
    'Waiting for authorization': 'key',
    Canceled: 'circle-slash',
    Failed: 'error',
    'Result unknown': 'question',
  })[x.status]
export function Activities() {
  const [tasks, set] = useState<Activity[]>([]),
    [err, error] = useState(''),
    [filter, scope] = useState(0),
    [server, chooseHost] = useState(''),
    [repo, chooseRepo] = useState(''),
    [id, select] = useState(-1),
    [now, tick] = useState(Date.now())
  const pre = useRef<HTMLPreElement>(null),
    follow = useRef(true)
  useMessages((m) => {
    if (m.type === 'activities') {
      const next: Activity[] = m.tasks
      set(next)
      if (server && !next.some((x) => host(x) === server)) chooseHost('')
      if (repo && !next.some((x) => activityRepo(x) === repo)) chooseRepo('')
      tick(Date.now())
    }
    if (m.type === 'error') error(m.message)
  })
  useEffect(() => {
    const t = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const subset = tasks.filter((x) => !server || host(x) === server),
    inRepo = subset.filter((x) => !repo || activityRepo(x) === repo)
  const filtered = [
    inRepo,
    inRepo.filter((x) => x.source === 'user'),
    inRepo.filter((x) => x.source !== 'user'),
  ]
  const rows = filtered[filter],
    finished = rows.filter((x) => x.ended !== undefined),
    t =
      rows.find((x) => x.id === id) ||
      rows.find((x) => x.status === 'Running') ||
      rows.find((x) => !x.ended) ||
      rows[0]
  useEffect(() => {
    follow.current = true
    if (t) send('activityDetail', { id: t.id })
  }, [t?.id])
  useEffect(() => {
    if (follow.current && pre.current) pre.current.scrollTop = pre.current.scrollHeight
  }, [t?.id, t?.output])
  const duration = (x: Activity) => seconds(Math.max(0, (x.ended || now) - (x.started || x.queued)))
  return (
    <div className="git gcol">
      <ErrorBar error={err} clear={() => error('')} />
      <div className="gbar gactivityBar">
        <strong>{tr('Git Activity')}</strong>
        <span className="gbadge">{tasks.filter((x) => !x.ended).length}</span>
        <select
          aria-label={tr('Server')}
          value={server}
          onChange={(e) => {
            chooseHost(e.target.value)
            chooseRepo('')
          }}
        >
          <option value="">{tr('All Servers')}</option>
          {[...new Set(tasks.map(host))].map((h) => (
            <option key={h}>{h}</option>
          ))}
        </select>
        <select aria-label={tr('Repository')} value={repo} onChange={(e) => chooseRepo(e.target.value)}>
          <option value="">{tr('All Repositories')}</option>
          {[...new Map(subset.map((x) => [activityRepo(x), x]))].map(([k, x]) => (
            <option key={k} value={k}>
              {host(x)} · {x.path}
            </option>
          ))}
        </select>
        <Button
          name="clear-all"
          title={tr('Clear completed activities in this view')}
          label={tr('Clear')}
          disabled={!finished.length}
          click={() => send('clearActivities', { ids: finished.map((x) => x.id) })}
        />
      </div>
      <Split id="activity" start={0.32} min={185}>
        <div className="gcol">
          <div className="gtabs">
            {[tr('All'), tr('User'), tr('Background')].map((s, i) => (
              <button key={s} className={filter === i ? 'on' : ''} onClick={() => scope(i)}>
                {s} <small>{filtered[i].length}</small>
              </button>
            ))}
          </div>
          <div className="gscroll">
            {rows.map((x) => (
              <button
                key={x.id}
                title={x.command}
                className={'gjob ' + (x === t ? 'gsel' : '')}
                onClick={() => {
                  select(x.id)
                  follow.current = true
                }}
              >
                <span data-state={x.status}>{icon(status(x))}</span>
                <div className="grow">
                  <b>{x.label}</b>
                  <small>
                    {name(x)} · {host(x)}　{activitySourceLabel(x)}
                  </small>
                </div>
                <small>{x.status === 'In Queue' ? tr(x.status) : duration(x)}</small>
              </button>
            ))}
            {!rows.length && <div className="resourcesEmptyState gactivityEmpty">{tr('No Activities')}</div>}
          </div>
        </div>
        {t ? (
          <div className="gcol gpad">
            <div className="row gflow">
              <span data-state={t.status}>{icon(status(t))}</span>
              <b className="grow">
                {t.label}　<small>{activitySourceLabel(t)}</small>
              </b>
              <Button
                name="copy"
                title={tr('Copy Command')}
                label={tr('Copy Command')}
                click={() => send('copy', { id: t.id })}
              />
              <Button
                name="terminal"
                title={tr('Open Terminal Here')}
                click={() => send('terminal', { id: t.id })}
              />
              {!t.ended ? (
                <button className="primary" onClick={() => send('cancel', { id: t.id })}>
                  {tr('Cancel Task')}
                </button>
              ) : (
                t.retry &&
                t.status !== 'Succeeded' && (
                  <Button
                    name="refresh"
                    title={tr('Retry')}
                    label={tr('Retry')}
                    click={() => send('retry', { id: t.id })}
                  />
                )
              )}
            </div>
            <div className="row gflow">
              {icon('server')}
              {host(t)}　{icon('folder')}
              {t.path}
            </div>
            <div className="gmeta">
              {tr(t.status)}　{new Date(t.started || t.queued).toLocaleTimeString(displayLanguage())}　
              {duration(t)}　{t.code != null ? tr('Exit code {0}', t.code) : ''}
            </div>
            {t.status === 'Running' && now - t.last >= t.stall * 1000 && (
              <div className="gwarn">
                {icon('warning')}{' '}
                {tr(
                  'No new output for {0} seconds. Check the network, proxy or authentication.',
                  Math.floor((now - t.last) / 1000),
                )}
              </div>
            )}
            {t.status === 'Result unknown' && (
              <div className="gwarn">
                {tr(
                  'Check the repository and remote before continuing. This write will not be replayed automatically.',
                )}
              </div>
            )}
            <strong>{tr('Command')}</strong>
            <code className="gcmd">{t.command}</code>
            <strong>{t.ended ? tr('Result') : tr('Live Output')}</strong>
            <pre
              ref={pre}
              onScroll={(e) => {
                const a = e.currentTarget
                follow.current = a.scrollHeight - a.scrollTop - a.clientHeight < 25
              }}
              className="goutput"
            >
              {(t.output || '').replace(/\r(?!\n)/g, '\n') ||
                (t.ended ? tr(t.status) : tr('Waiting for output…'))}
            </pre>
          </div>
        ) : (
          <div className="resourcesEmptyState gactivityEmpty">
            {icon('pulse')}
            <span>{tr('No Selected Activity')}</span>
          </div>
        )}
      </Split>
    </div>
  )
}
