import React, { useEffect, useRef, useState } from 'react'
import { tr } from '../src/i18n'
import { localAddress, targetAddress, type Server, type Snapshot, type Tunnel } from '../src/tunnels/types'
import { Button, icon, persist, saved, send, useMessages } from './common'
import { ScopeSelect } from './resourceControls'
import { TunnelForm, type Editor } from './tunnelForm'
import { atPointer, Menu, MenuItem, MoreMenu, type MenuTarget } from './menu'
import './tunnels.css'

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
}: {
  r: Tunnel
  online: boolean
  edit: () => void
  inspect: () => void
}) {
  const [rename, setRename] = useState(false)
  const running = r.phase === 'Running'
  const active = running || r.phase === 'Starting' || r.phase === 'Reconnecting'
  const address = r.port || r.local
  const command = (type: string) => send(type, { id: r.id })
  const toggle = () => command(active ? 'stop' : 'start')
  const toggleLabel = active ? tr('Stop') : r.phase === 'Failed' ? tr('Retry') : tr('Start')
  const [popup, menu] = useState<MenuTarget>()
  const statusIcon = running
    ? 'circle-filled'
    : r.phase === 'Failed'
      ? 'error'
      : active
        ? 'loading codicon-modifier-spin'
        : 'circle-outline'
  const actions = (
    <>
      <MenuItem label={toggleLabel} run={toggle} disabled={!active && !online} />
      <MenuItem label={tr('Restart')} run={() => command('restart')} disabled={!online || !running} />
      <hr />
      <MenuItem label={tr('Open in Browser')} run={() => command('open')} disabled={!running} />
      <MenuItem label={tr('Copy Address')} run={() => command('copy')} disabled={!running} />
      <hr />
      <MenuItem label={tr('Edit Rule')} run={edit} shortcut="Enter" />
      <MenuItem label={tr('Rename')} run={() => setRename(true)} shortcut="F2" />
      {r.error && <MenuItem label={tr('View Error')} run={inspect} />}
      <MenuItem label={tr('Delete Rule')} run={() => command('delete')} shortcut="Delete" />
    </>
  )
  return (
    <div
      className="tn-grid tn-row"
      tabIndex={0}
      data-tunnel={r.id}
      data-phase={r.phase}
      onContextMenu={(e) => menu(atPointer(e))}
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
        <MoreMenu title={tr('Tunnel Actions')}>{actions}</MoreMenu>
        {popup && (
          <Menu target={popup} close={() => menu(undefined)}>
            {actions}
          </Menu>
        )}
      </div>
    </div>
  )
}

export function TunnelsPage() {
  const [{ servers, tunnels, scope }, update] = useState<Snapshot>({ servers: [], tunnels: [] })
  const [ready, loaded] = useState(false)
  const [filter, select] = useState<string>(saved.filter || '')
  const [query, search] = useState('')
  const [closed, fold] = useState<string[]>(saved.closed || [])
  const [widths, resize] = useState<number[]>(saved.widths || defaults)
  const [editor, edit] = useState<Editor>()
  const [error, fail] = useState('')
  const [inspect, detail] = useState<string>()
  const searchBox = useRef<HTMLInputElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const savedTunnel = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (editor?.original || inspect || error) scroll.current?.scrollTo(0, 0)
  }, [editor, inspect, error])
  useEffect(() => {
    if (editor || !savedTunnel.current) return
    const row = scroll.current?.querySelector<HTMLElement>(
      `.tn-row[data-tunnel="${CSS.escape(savedTunnel.current)}"]`,
    )
    if (!row) return
    savedTunnel.current = undefined
    row.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    row.focus({ preventScroll: true })
  }, [editor, tunnels])
  function focus(host: string) {
    savedTunnel.current = undefined
    scroll.current?.scrollTo(0, 0)
    select(host)
    search('')
    fold((list) => list.filter((x) => x !== host))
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
        if (m.focus.add) add(host, data.servers)
      } else {
        if (filter && !data.servers.some((s) => s.host === filter)) select('')
        if (editor?.inGroup && !data.servers.some((s) => s.host === editor.host)) edit(undefined)
      }
    }
    if (m.type === 'error' && !m.request) fail(m.message)
  })
  useEffect(() => {
    persist({ closed, widths, filter })
  }, [closed, widths, filter])
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') detail(undefined)
      if (e.ctrlKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        searchBox.current?.focus()
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [])
  const connected = servers.filter((s) => s.online)
  const addLabel = tr('Add Port')
  function add(host?: string, candidates = servers) {
    const preferred = host ?? filter
    const target =
      candidates.find((s) => s.host === preferred) ||
      candidates.find((s) => s.online) ||
      candidates.find((s) => s.configured)
    if (!target) return
    const inGroup = !!host && target.host === host
    savedTunnel.current = undefined
    fail('')
    detail(undefined)
    if (inGroup) fold((list) => list.filter((x) => x !== target.host))
    edit({ host: target.host, inGroup })
  }
  const inlineHost = editor?.inGroup ? editor.host : undefined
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
    .filter(
      ({ server, rows }) => server.host === inlineHost || rows.length || (!keyword && (server.online || filter)),
    )
    .sort((a, b) => Number(b.server.online) - Number(a.server.online))
  const current = tunnels.find((r) => r.id === inspect)
  const names = (s: Server) => s.host + (s.online ? '' : ' · ' + tr(s.connecting ? 'Connecting' : 'Offline'))
  const collapsed = groups.length > 0 && groups.every((g) => closed.includes(g.server.host))
  const all = groups.flatMap((g) => g.rows)
  const onlineCount = all.filter((r) => r.phase === 'Running').length
  if (!ready) return null
  const form = editor && (
    <TunnelForm
      key={editor.original?.id || editor.host}
      editor={editor}
      servers={servers}
      close={() => {
        edit(undefined)
        if (inlineHost)
          requestAnimationFrame(() =>
            scroll.current
              ?.querySelector<HTMLButtonElement>(
                `.tn-group[data-host="${CSS.escape(inlineHost)}"] .tn-add-row button`,
              )
              ?.focus({ preventScroll: true }),
          )
      }}
      saved={(host, id) => {
        if (!editor.original) savedTunnel.current = id
        select(filter ? host : '')
        search('')
        fold((list) => list.filter((x) => x !== host))
        edit(undefined)
        fail('')
        detail(undefined)
      }}
    />
  )
  return (
    <main
      className="tn"
      style={{ '--tn-widths': widths.map((w) => w + 'px').join(' ') } as React.CSSProperties}
    >
      <header className="tn-header row">
        {scope && <ScopeSelect scope={scope} />}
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
          title={addLabel}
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
      <div ref={scroll} className="tn-scroll">
        {editor?.original && form}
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
        {!groups.length && !editor && (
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
              <>
                {icon('radio-tower')}
                <span>{tr('Select a server to connect and forward a port.')}</span>
                <button type="button" className="primary" onClick={() => add()}>
                  {addLabel}
                </button>
              </>
            )}
          </section>
        )}
        {groups.length > 0 && (
          <div className="tn-table">
            <Columns widths={widths} change={resize} />
            {groups.map(({ server: s, rows }) => {
              const hidden = closed.includes(s.host)
              return (
                <section key={s.host} className="tn-group" data-host={s.host}>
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
                      hidden && <Button name="add" title={addLabel} click={() => add(s.host)} />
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
                        inspect={() => {
                          fail('')
                          detail(r.id)
                        }}
                        edit={() => edit({ host: s.host, original: r })}
                      />
                    ))}
                  {inlineHost === s.host ? (
                    <div hidden={hidden}>{form}</div>
                  ) : !hidden && s.online ? (
                    <div className="tn-add-row">
                      <button type="button" className="primary" onClick={() => add(s.host)}>
                        {addLabel}
                      </button>
                    </div>
                  ) : null}
                </section>
              )
            })}
          </div>
        )}
        {editor && !editor.original && !inlineHost && form}
      </div>
    </main>
  )
}
