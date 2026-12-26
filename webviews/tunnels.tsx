import React, { useEffect, useRef, useState } from 'react'
import { tr } from '../src/i18n'
import { localAddress, targetAddress, type Server, type Snapshot, type Tunnel } from '../src/tunnels/types'
import { Button, icon, persist, saved, send, useMessages } from './common'
import { TunnelForm, type Editor } from './tunnelForm'
import './tunnels.css'

type Popup = { id: string; x: number; y: number }
const defaults = [142, 202, 155]
const minimum = [98, 132, 80]
function Columns({ widths, change }: { widths: number[]; change: (w: number[]) => void }) {
  return (
    <div className="tn-grid tn-columns">
      {['Remote Port', 'Forwarded Address', 'Name', 'Status'].map((title, i) => (
        <div key={title}>
          {tr(title)}
          {i < 3 && (
            <span
              className="tn-resize"
              title={tr('Drag to resize · Double-click to reset')}
              onDoubleClick={() => change(widths.map((x, j) => (i === j ? defaults[i] : x)))}
              onPointerDown={(e) => {
                const el = e.currentTarget
                el.setPointerCapture(e.pointerId)
                const initial = e.clientX
                el.onpointermove = (event) =>
                  change(
                    widths.map((x, j) =>
                      i === j ? Math.min(600, Math.max(minimum[i], x + event.clientX - initial)) : x,
                    ),
                  )
                el.onlostpointercapture = () => {
                  el.onpointermove = null
                }
              }}
            />
          )}
        </div>
      ))}
    </div>
  )
}

function TunnelRow({
  r,
  online,
  edit,
  inspect,
  popup,
  menu,
}: {
  r: Tunnel
  online: boolean
  edit: () => void
  inspect: () => void
  popup?: Popup
  menu: (m?: Popup) => void
}) {
  const [rename, setRename] = useState(false)
  const running = r.phase === 'Running'
  const active = running || r.phase === 'Starting' || r.phase === 'Reconnecting'
  const address = r.port || r.local
  const command = (type: string) => send(type, { id: r.id })
  const toggle = () => command(active ? 'stop' : 'start')
  const toggleLabel = active ? tr('Stop') : r.phase === 'Failed' ? tr('Retry') : tr('Start')
  const show = (x: number, y: number) => menu({ id: r.id, x, y })
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!popup || !ref.current) return
    const el = ref.current
    el.style.left = Math.max(2, Math.min(popup.x, window.innerWidth - el.offsetWidth - 4)) + 'px'
    el.style.top = Math.max(2, Math.min(popup.y, window.innerHeight - el.offsetHeight - 4)) + 'px'
    el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }, [popup])
  const statusIcon = running
    ? 'circle-filled'
    : r.phase === 'Failed'
      ? 'error'
      : active
        ? 'loading codicon-modifier-spin'
        : 'circle-outline'
  const actions: [string, string, () => void, boolean?][] = [
    [active ? 'debug-stop' : 'play', toggleLabel, toggle, !active && !online],
    ['debug-restart', tr('Restart'), () => command('restart'), !online || !running],
    ['link-external', tr('Open in Browser'), () => command('open'), !running],
    ['copy', tr('Copy Address'), () => command('copy'), !running],
    ['edit', tr('Edit Rule'), edit],
    ['pencil', tr('Rename'), () => setRename(true)],
    ...(r.error ? [['warning', tr('View Error'), inspect] as [string, string, () => void]] : []),
    ['trash', tr('Delete Rule'), () => command('delete')],
  ]
  return (
    <div
      className="tn-grid tn-row"
      tabIndex={0}
      data-phase={r.phase}
      onContextMenu={(e) => {
        e.preventDefault()
        show(e.clientX, e.clientY)
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'F2') setRename(true)
        if (e.key === 'Enter') edit()
        if (e.key === 'Delete') command('delete')
      }}
    >
      <div className="tn-remote" title={targetAddress(r)}>
        {r.target === '127.0.0.1' ? r.remote : targetAddress(r)}
      </div>
      <div className="row tn-address">
        {running ? (
          <>
            <button className="tn-link" title={tr('Open in Browser')} onClick={() => command('open')}>
              {localAddress(address)}
            </button>
            <Button name="copy" title={tr('Copy Address')} click={() => command('copy')} />
          </>
        ) : (
          <span>{address ? localAddress(address) : tr('Auto')}</span>
        )}
      </div>
      <div className="tn-ruleName" title={r.name || tr('Rename')} onDoubleClick={() => setRename(true)}>
        {rename ? (
          <input
            aria-label={tr('Rename')}
            autoFocus
            maxLength={100}
            defaultValue={r.name}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => {
              const name = e.target.value.trim()
              if (name !== r.name) send('rename', { id: r.id, name })
              setRename(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.currentTarget.value = r.name
                e.currentTarget.blur()
              }
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
          />
        ) : (
          r.name || '—'
        )}
      </div>
      <div className="row tn-status" title={tr(r.phase)}>
        {icon(statusIcon)}
        {r.error ? (
          <button className="tn-link tn-error" title={r.error} onClick={inspect}>
            {tr(r.phase === 'Failed' ? 'Failed' : 'Warning')}
          </button>
        ) : (
          <span>{tr(r.phase)}</span>
        )}
      </div>
      <div className="row tn-actions">
        {running && (
          <Button name="link-external" title={tr('Open in Browser')} click={() => command('open')} />
        )}
        <Button
          name={active ? 'debug-stop' : r.phase === 'Failed' ? 'debug-restart' : 'play'}
          title={toggleLabel}
          disabled={!active && !online}
          click={toggle}
        />
        <Button
          name="ellipsis"
          title={tr('Tunnel Actions')}
          click={() => {
            const rect = ref.current?.parentElement?.getBoundingClientRect()
            if (rect) show(rect.right - 2, rect.bottom)
          }}
        />
        <div
          ref={ref}
          className="tn-menu"
          role="menu"
          hidden={!popup}
          onKeyDown={(e) => {
            if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
            e.preventDefault()
            const options = Array.from(
              e.currentTarget.querySelectorAll('button:not(:disabled)'),
            ) as HTMLButtonElement[]
            options[
              (options.indexOf(document.activeElement as HTMLButtonElement) +
                (e.key === 'ArrowDown' ? 1 : -1) +
                options.length) %
                options.length
            ]?.focus()
          }}
        >
          {popup &&
            actions.map(([glyph, title, click, disabled]) => (
              <button
                key={title}
                role="menuitem"
                disabled={disabled}
                onClick={() => {
                  menu()
                  click()
                }}
              >
                {icon(glyph)}
                {title}
              </button>
            ))}
        </div>
      </div>
    </div>
  )
}

export function TunnelsPage() {
  const [{ servers, tunnels }, update] = useState<Snapshot>({ servers: [], tunnels: [] })
  const [ready, loaded] = useState(false)
  const [filter, select] = useState<string>(saved.filter || '')
  const [query, search] = useState('')
  const [closed, fold] = useState<string[]>(saved.closed || [])
  const [widths, resize] = useState<number[]>(saved.widths || defaults)
  const [popup, menu] = useState<Popup>()
  const [editor, edit] = useState<Editor>()
  const [error, fail] = useState('')
  const [inspect, detail] = useState<string>()
  const searchBox = useRef<HTMLInputElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (editor || inspect || error) scroll.current?.scrollTo(0, 0)
  }, [editor, inspect, error])
  function focus(host: string) {
    scroll.current?.scrollTo(0, 0)
    select(host)
    search('')
    fold((list) => list.filter((x) => x !== host))
    menu(undefined)
    edit(undefined)
    fail('')
    detail(undefined)
  }
  useMessages((m) => {
    if (m.type === 'tunnels') {
      const data: Snapshot = m.data
      update(data)
      loaded(true)
      if (m.focus) {
        const host = m.focus.host
        focus(host)
        if (m.focus.add)
          edit({ host: host || data.servers.find((s) => s.online)?.host || data.servers[0]?.host || '' })
      } else if (filter && !data.servers.some((s) => s.host === filter)) select('')
    }
    if (m.type === 'error' && !m.request) fail(m.message)
  })
  useEffect(() => {
    persist({ closed, widths, filter })
  }, [closed, widths, filter])
  useEffect(() => {
    const dismiss = (e: PointerEvent) => {
      if (!(e.target as Element).closest('.tn-menu')) menu(undefined)
    }
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        menu(undefined)
        detail(undefined)
      }
      if (e.ctrlKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        searchBox.current?.focus()
      }
    }
    window.addEventListener('pointerdown', dismiss)
    window.addEventListener('keydown', keys)
    return () => {
      window.removeEventListener('pointerdown', dismiss)
      window.removeEventListener('keydown', keys)
    }
  }, [])
  const connected = servers.filter((s) => s.online)
  const add = (host = filter || connected[0]?.host || servers.find((s) => s.configured)?.host || '') => {
    fail('')
    detail(undefined)
    edit({ host })
  }
  const keyword = query.trim().toLowerCase()
  const groups = servers
    .filter((s) => !filter || s.host === filter)
    .map((server) => {
      const rows = tunnels.filter((r) => r.host === server.host)
      const match = !keyword || server.host.toLowerCase().includes(keyword)
      return {
        server,
        rows: match
          ? rows
          : rows.filter((r) =>
              [r.name, targetAddress(r), localAddress(r.port || r.local), tr(r.phase)]
                .join(' ')
                .toLowerCase()
                .includes(keyword),
            ),
      }
    })
    .filter(({ server, rows }) => rows.length || (!keyword && (server.online || filter)))
    .sort((a, b) => Number(b.server.online) - Number(a.server.online))
  const current = tunnels.find((r) => r.id === inspect)
  const names = (s: Server) => s.host + (s.online ? '' : ' · ' + tr(s.connecting ? 'Connecting' : 'Offline'))
  const collapsed = groups.length > 0 && groups.every((g) => closed.includes(g.server.host))
  const all = groups.flatMap((g) => g.rows)
  const onlineCount = all.filter((r) => r.phase === 'Running').length
  if (!ready) return null
  return (
    <main
      className="tn"
      style={{ '--tn-widths': widths.map((w) => w + 'px').join(' ') } as React.CSSProperties}
    >
      <header className="tn-header row">
        <select value={filter} aria-label={tr('Server')} onChange={(e) => focus(e.target.value)}>
          <option value="">{tr('All Servers')}</option>
          {[...connected, ...servers.filter((s) => !s.online)].map((s) => (
            <option key={s.host} value={s.host}>
              {names(s)}
            </option>
          ))}
        </select>
        <div className="tn-search row">
          {icon('search')}
          <input
            ref={searchBox}
            type="search"
            placeholder={tr('Filter by port, name or server')}
            aria-label={tr('Search')}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        <span className="grow" />
        <span className="tn-total">{tr('{0} running', onlineCount)}</span>
        <Button
          name="add"
          title={tr('Forward a Port')}
          label={tr('Forward a Port')}
          active={!!editor && !editor.original}
          disabled={!servers.some((s) => s.configured)}
          click={() => add()}
        />
        <Button name="refresh" title={tr('Refresh')} click={() => send('refresh')} />
        <Button
          name={collapsed ? 'expand-all' : 'collapse-all'}
          title={collapsed ? tr('Expand All') : tr('Collapse All')}
          disabled={!groups.length}
          click={() => fold(collapsed ? [] : groups.map((g) => g.server.host))}
        />
      </header>
      <div ref={scroll} className="tn-scroll" onScroll={() => menu(undefined)}>
        {editor && (
          <TunnelForm
            key={editor.original?.id || editor.host}
            editor={editor}
            servers={servers}
            close={() => edit(undefined)}
            saved={(host) => {
              focus(filter ? host : '')
              fold((list) => list.filter((x) => x !== host))
            }}
          />
        )}
        {(error || current?.error) && (
          <div className="row tn-notice" role="alert">
            {icon('warning')}
            <span>{error || current?.error}</span>
            <Button
              name="close"
              title={tr('Close')}
              click={() => {
                detail(undefined)
                fail('')
              }}
            />
          </div>
        )}
        {!groups.length ? (
          <section className="resourcesEmptyState tn-empty">
            {keyword ? (
              <>
                {tr('No matching tunnels')}
                <button className="tn-link" onClick={() => search('')}>
                  {tr('Clear')}
                </button>
              </>
            ) : !servers.length ? (
              <button className="primary" onClick={() => send('config')}>
                {tr('Open SSH Configuration')}
              </button>
            ) : (
              !editor && (
                <>
                  {icon('radio-tower')}
                  <span>{tr('Select a server to connect and forward a port.')}</span>
                  <button className="primary" onClick={() => add()}>
                    {icon('add')}
                    {tr('Forward a Port')}
                  </button>
                </>
              )
            )}
          </section>
        ) : (
          <div className="tn-table">
            <Columns widths={widths} change={resize} />
            {groups.map(({ server: s, rows }) => {
              const hidden = closed.includes(s.host)
              return (
                <section key={s.host} className="tn-group">
                  <div className="row tn-heading">
                    <button
                      className="tn-fold"
                      aria-expanded={!hidden}
                      onClick={() => fold(hidden ? closed.filter((x) => x !== s.host) : [...closed, s.host])}
                    >
                      {icon(hidden ? 'chevron-right' : 'chevron-down')}
                      {icon(s.online ? 'vm-connect' : 'server')}
                      <strong>{s.host}</strong>
                    </button>
                    <span className="grow">
                      {s.online
                        ? tr('{0} running', rows.filter((r) => r.phase === 'Running').length)
                        : tr(
                            s.connecting
                              ? 'Connecting'
                              : s.configured
                                ? 'Offline'
                                : 'Missing SSH configuration',
                          )}
                    </span>
                    {s.online ? (
                      <Button name="add" title={tr('Forward a Port')} click={() => add(s.host)} />
                    ) : (
                      s.configured && (
                        <Button
                          name="plug"
                          title={tr('Connect')}
                          label={tr('Connect')}
                          disabled={s.connecting}
                          click={() => send('connect', { host: s.host })}
                        />
                      )
                    )}
                  </div>
                  {!hidden &&
                    rows.map((r) => (
                      <TunnelRow
                        key={r.id}
                        r={r}
                        online={s.online}
                        menu={menu}
                        popup={popup?.id === r.id ? popup : undefined}
                        inspect={() => {
                          fail('')
                          detail(r.id)
                        }}
                        edit={() => edit({ host: s.host, original: r })}
                      />
                    ))}
                  {!hidden && !rows.length && s.online && (
                    <button className="tn-link tn-first" onClick={() => add(s.host)}>
                      {icon('add')}
                      {tr('Forward a Port')}
                    </button>
                  )}
                </section>
              )
            })}
          </div>
        )}
      </div>
    </main>
  )
}
