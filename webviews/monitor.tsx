import { tr } from '../src/i18n'
import React, { useState, useMemo, useEffect } from 'react'
import { Button, icon, persist, saved, send, size, useMessages } from './common'
import { processEntries, type ProcessView, type ProcessSort as Sort } from '../src/core/processViews'
import { monitorSettings } from '../src/monitorSettings'
import { environmentIcon, groupMessage, groups, ScopeSelect } from './resourceControls'
import { Overview } from './cards'
import type { MonitorPage, ProcessRow } from '../src/types'

const pct = (n?: number | null) => (n == null ? '—' : Math.round(n * 10) / 10 + '%')
function Processes({ rows, gpu, clear }: { rows: ProcessRow[]; gpu?: number; clear: () => void }) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('vram')
  const [limit, setLimit] = useState(60)
  const [gpuOnly, setGpuOnly] = useState(false)
  const [mode, setMode] = useState<ProcessView>('list')
  const [toggled, setToggled] = useState(new Set<string>())
  const windows = rows.some((r) => r.gpu != null)
  const list = useMemo(
    () =>
      rows.filter((r) => {
        if ((gpu != null && !r.gpus.some((g) => g.idx === gpu)) || (gpuOnly && !r.gpus.length)) return false
        const index = [
          r.user,
          r.pid,
          r.name,
          r.path,
          r.cmd,
          r.session?.name,
          r.driverOnly ? tr('Host') : '',
          ...r.gpus.map((g) => 'gpu' + g.idx + ' #' + g.idx),
        ]
          .join(' ')
          .toLocaleLowerCase()
        return query
          .trim()
          .toLocaleLowerCase()
          .split(/\s+/)
          .every((part) => index.includes(part))
      }),
    [rows, query, gpu, gpuOnly],
  )
  const entries = useMemo(() => processEntries(list, mode, sort, toggled), [list, mode, sort, toggled])
  const toggle = (key: string) =>
    setToggled((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  return (
    <section className="processes">
      <div className="row sectionTitle">
        <strong>{tr('Processes')}</strong>
        <small>
          {list.length} / {rows.length}
        </small>
        {gpu != null && (
          <button onClick={clear} className="active">
            GPU {gpu} {icon('close')}
          </button>
        )}
        <span className="grow" />
        <Button
          name="chip"
          title={tr('Show Only GPU Processes')}
          active={gpuOnly}
          click={() => setGpuOnly(!gpuOnly)}
          label="GPU"
        />
      </div>
      <div className="row filters">
        {(['apps', 'tree', 'list'] as const).map((view) => (
          <button
            key={view}
            className={view === mode ? 'active' : ''}
            aria-pressed={view === mode}
            onClick={() => {
              setMode(view)
              setToggled(new Set())
              setLimit(60)
            }}
          >
            {icon(view === 'apps' ? 'symbol-module' : view === 'tree' ? 'list-tree' : 'list-flat')}
            {view === 'apps' ? tr('Apps') : view === 'tree' ? tr('Tree') : tr('List')}
          </button>
        ))}
      </div>
      <div className="row filters">
        <input
          className="grow"
          aria-label={tr('Filter processes')}
          placeholder={tr('Search PID, user, command, or GPU…')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setLimit(60)
          }}
        />
        <select
          aria-label={tr('Sort processes')}
          value={sort}
          onChange={(e) => setSort(e.target.value as Sort)}
        >
          <option value="vram">{tr('VRAM ↓')}</option>
          <option value="cpu">CPU ↓</option>
          <option value="mem">{tr('Memory ↓')}</option>
          {windows && <option value="gpu">GPU ↓</option>}
          {windows && <option value="read">{tr('Read')} ↓</option>}
          {windows && <option value="write">{tr('Write')} ↓</option>}
          <option value="pid">PID ↓</option>
        </select>
      </div>
      {entries.slice(0, limit).map(({ row: r, depth, key, group, branch }) => (
        <article key={key} className="proc" style={{ paddingInlineStart: 3 + Math.min(8, depth) * 12 }}>
          <div className="row">
            {branch && (
              <button
                aria-expanded={group ? toggled.has(key) : !toggled.has(key)}
                title={tr('Expand or collapse')}
                onClick={() => toggle(key)}
              >
                {icon((group ? toggled.has(key) : !toggled.has(key)) ? 'chevron-down' : 'chevron-right')}
              </button>
            )}
            <span className="pid">{group ? '× ' + group : r.pid}</span>
            <strong className="grow" title={r.path || r.cmd}>
              {r.driverOnly ? tr('Host process') : r.name || r.cmd || '—'}
            </strong>
            <small>{r.user}</small>
            {r.session && (
              <Button
                name="terminal"
                title={tr('Attach to ') + r.session.type + ' ' + r.session.name}
                click={() => send('attach', { key: r.processKey })}
              />
            )}
            {!r.driverOnly && r.pid > 1 && r.startTicks && r.processKey && (
              <Button
                name="debug-stop"
                title={tr('End Process…')}
                click={() => send('kill', { key: r.processKey })}
              />
            )}
          </div>
          <div className="usage">
            {r.gpus
              .filter((g) => gpu == null || g.idx === gpu)
              .map((g) => (
                <span key={g.idx}>
                  GPU {g.idx} · {g.vramStr} {g.engine && g.engine + ' ' + pct(g.util)}
                </span>
              ))}
            {!r.driverOnly && (
              <>
                CPU {pct(r.cpu)} · {tr('Memory')} {r.memStr || size(r.mem)}
                {group && r.vram > 0 && (
                  <>
                    {' '}
                    · {tr('VRAM')} {size(r.vram * 1024 ** 2)}
                  </>
                )}
                {r.read != null && r.write != null && (
                  <>
                    {' '}
                    · ↓ {size(r.read)}/s ↑ {size(r.write)}/s
                  </>
                )}
              </>
            )}
          </div>
          {r.cmd && (
            <div className="cmd" title={r.cmd}>
              {r.cmd}
            </div>
          )}
        </article>
      ))}
      {!list.length && <p>{tr('No matching processes')}</p>}
      {limit < entries.length && (
        <button className="more" onClick={() => setLimit(limit + 100)}>
          {tr('Show more ({0} left)', entries.length - limit)}
        </button>
      )}
    </section>
  )
}
function HelperSetup({ host, helper }: { host: string; helper: NonNullable<MonitorPage['helper']> }) {
  const { state, error } = helper
  if (state === 'disabled')
    return (
      <div className="resourcesEmptyState monitorHelper">
        <p>{tr('Remote Helper is disabled. Change Remote Helper Mode and reload the window.')}</p>
        <button type="button" onClick={() => send('helperSettings')}>
          {tr('Remote helper settings')}
        </button>
      </div>
    )
  const reload = state === 'reload'
  const installing = state === 'installing'
  const untrusted = state === 'untrusted'
  const explanation = untrusted
    ? tr('Trust this workspace first')
    : reload
      ? tr('Reload this remote window to activate Resources Remote Helper.')
      : tr('Install Resources Remote Helper to monitor this remote workspace.')
  const label = reload
    ? tr('Reload Window')
    : installing
      ? tr('Installing Remote Helper…')
      : tr('Install Remote Helper')
  return (
    <div className="resourcesEmptyState monitorHelper">
      <p>{explanation}</p>
      {state === 'required' && error && <p role="alert">{error}</p>}
      {!untrusted && (
        <button
          className="primary"
          type="button"
          disabled={installing}
          onClick={() => send(reload ? 'reloadWindow' : 'installHelper', { host })}
        >
          {label}
        </button>
      )}
    </div>
  )
}

export function Monitor() {
  const [page, setPage] = useState<MonitorPage>({ hosts: [] })
  const [filter, setFilter] = useState('')
  const [picking, setPicking] = useState(false)
  const [closed, setClosed] = useState<string[]>(saved.closed ?? [])
  const [searchClosed, setSearchClosed] = useState<string[]>([])
  const [section, setSection] = useState<'all' | 'process'>('all')
  const [gpu, setGpu] = useState<number>()
  useMessages((m) => {
    if (m.type === 'monitor')
      setPage((prev) => {
        if (!m.append || prev.host !== m.page.host) return m.page
        const points = [...(prev.points || []), ...(m.page.points || [])]
        const minutes = m.page.historyMinutes ?? monitorSettings['monitor.historyMinutes'].default
        const cutoff = (points.at(-1)?.t || 0) - minutes * 60000
        return { ...m.page, points: points.filter((p) => p.t >= cutoff) }
      })
  })
  const { host, model, details: d = {}, hosts, helper } = page
  const current = hosts.find((h) => h.host === host)
  const local = hosts.find((h) => h.local)
  const localLabel = tr('Local') + ' · ' + (local?.platform === 'windows' ? 'Windows' : 'Linux')
  const online = current?.status === 'Connected'
  const p = model?.performance
  useEffect(() => {
    persist({ host, closed })
  }, [host, closed])
  useEffect(() => {
    setGpu(undefined)
    setPicking(false)
    setSection('all')
  }, [host])
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [section])
  const refreshSeconds = page.refreshSeconds ?? monitorSettings.interval.default
  const intervals = [...new Set([1, 2, 3, 5, 10, 15, 30, 60, refreshSeconds])].sort((a, b) => a - b)
  const history = {
    points: page.points || [],
    span: (page.historyMinutes ?? monitorSettings['monitor.historyMinutes'].default) * 60000,
  }
  const tool = (type: string, name: string, title: string, label?: string) => (
    <Button name={name} title={title} click={() => send(type, { host })} label={label} />
  )
  const pick = () => send('choose', { host })
  if (picking || !online || !current) {
    const query = filter.trim().toLowerCase()
    const folds = query ? searchClosed : closed
    const toggle = (kind: string) =>
      (query ? setSearchClosed : setClosed)((prev) =>
        prev.includes(kind) ? prev.filter((k) => k !== kind) : [...prev, kind],
      )
    const visible = groups(
      hosts.filter(
        (h) =>
          !h.outside &&
          [h.host, h.name, h.kind, h.owner, h.dev ? 'Dev Container' : '', h.local ? localLabel : '']
            .join(' ')
            .toLowerCase()
            .includes(query),
      ),
      !query && page.scope === 'all' ? (page.canWSL ? ['wsl', 'docker'] : ['docker']) : [],
      false,
    )
    const update = (text: string) => {
      setFilter(text)
      setSearchClosed([])
    }
    return (
      <main className="monitor chooser">
        <header className="row">
          {online && <Button name="arrow-left" click={() => setPicking(false)} title={tr('Back')} />}
          <strong className="grow">{tr('Monitor')}</strong>
          {tool('batch', 'terminal', tr('Batch Command'))}
          {tool('config', 'gear', tr('Open SSH Configuration'))}
          {tool('full', 'open-preview', tr('Open in Editor'))}
        </header>
        <div className="row envFilter">{page.scope && <ScopeSelect scope={page.scope} />}</div>
        <input
          aria-label={tr('Find environment')}
          value={filter}
          onChange={(e) => update(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') update('')
          }}
          placeholder={tr('Filter environments…')}
        />
        {visible.map(({ kind, title, rows }) => {
          const discover = kind === 'docker' || (kind === 'wsl' && page.canWSL)
          const status = discover && page.scope === 'all' ? page.discovery?.[kind] : undefined
          const message = groupMessage(kind, rows.length, status)
          const expanded = !folds.includes(kind)
          return (
            <section key={kind} className="envGroup">
              <h4 className="row">
                <button
                  className="grow"
                  aria-expanded={expanded}
                  aria-controls={'env-' + kind}
                  onClick={() => toggle(kind)}
                >
                  {icon('chevron-right')}
                  <span>{title}</span>
                  {(!status || rows.length > 0) && <small>{rows.length}</small>}
                </button>
                {discover && (
                  <>
                    <Button
                      name="refresh"
                      title={tr('Refresh {0}', title)}
                      disabled={status === 'loading'}
                      click={() => send('refreshEnvironments', { kind })}
                    />
                    <Button
                      name="add"
                      title={
                        kind === 'wsl' ? tr('Select a WSL distribution') : tr('Select a running container')
                      }
                      click={() => send('discover', { kind })}
                    />
                  </>
                )}
              </h4>
              <div id={'env-' + kind} hidden={!expanded}>
                {message && <p role="status">{message}</p>}
                {rows.map((h) => {
                  const name = h.local ? localLabel : (h.name || h.host) + (h.dev ? ' · Dev Container' : '')
                  const busy = h.status === 'Connecting'
                  const connected = h.status === 'Connected'
                  return (
                    <div className="row server" key={h.host}>
                      <button
                        className="grow"
                        disabled={busy || h.stopped}
                        onClick={() => {
                          if (h.host === host) setPicking(false)
                          send('choose', { host: h.host })
                        }}
                        title={h.local ? localLabel : h.message || h.host}
                      >
                        {icon(environmentIcon(h))}
                        <span className="grow">{name}</span>
                        <small className={connected && !h.paused ? 'live' : ''}>
                          {h.stopped
                            ? tr('Stopped')
                            : busy
                              ? tr('Connecting')
                              : h.paused
                                ? tr('Paused')
                                : h.monitoring
                                  ? tr('Monitoring')
                                  : h.local
                                    ? tr('Start Monitoring')
                                    : h.workspace
                                      ? 'VS Code'
                                      : tr(h.status)}
                        </small>
                      </button>
                      <div className="envActions row">
                        {page.profile && !h.included && (
                          <Button
                            name="folder-library"
                            title={tr('Add to {0}', page.profile)}
                            click={() => send('addEnvironment', { host: h.host })}
                          />
                        )}
                        <Button
                          name={h.favorite ? 'star-full' : 'star-empty'}
                          title={h.favorite ? tr('Remove from Favorites') : tr('Add to Favorites')}
                          click={() => send('favorite', { host: h.host })}
                        />
                        {h.monitoring && (
                          <Button
                            name="debug-stop"
                            title={tr('Stop Monitoring')}
                            click={() => send('stopMonitor', { host: h.host })}
                          />
                        )}
                        {!h.local && !h.workspace && h.status !== 'Not Connected' && (
                          <Button
                            name="debug-disconnect"
                            title={tr('Disconnect')}
                            click={() => send('disconnect', { host: h.host })}
                          />
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          )
        })}
        {!visible.length && (
          <p>{query ? tr('No matching environments.') : tr('No environments in this scope.')}</p>
        )}
      </main>
    )
  }
  return (
    <main className="monitor">
      <header className="row">
        <button
          className="grow"
          onClick={() => {
            setPicking(true)
            setFilter('')
          }}
          title={tr('Switch Server')}
        >
          {icon(environmentIcon(current))}
          <strong className="grow">
            {current.local
              ? localLabel
              : (current.name || host) +
                (current.workspace ? ' · VS Code' : current.platform === 'windows' ? ' · Windows' : '')}
          </strong>
          {icon('chevron-down')}
        </button>
        {!helper &&
          current.monitoring &&
          tool(
            'pause',
            current.paused ? 'play' : 'debug-pause',
            current.paused ? tr('Resume Refreshing') : tr('Pause Refreshing'),
          )}
        {tool('full', 'open-preview', tr('Open in Editor'))}
        {!helper &&
          current.monitoring &&
          tool(current.local ? 'disconnect' : 'stopMonitor', 'debug-stop', tr('Stop Monitoring'))}
        {!helper &&
          !current.local &&
          !current.workspace &&
          tool('disconnect', 'debug-disconnect', tr('Disconnect'))}
      </header>
      <div className="row monitorTools">
        {tool('files', 'files', tr('Browse Files'))}
        {tool(
          'terminal',
          'terminal',
          current.local || current.kind === 'wsl' || current.kind === 'docker'
            ? tr('Open Terminal')
            : tr('SSH Terminal'),
        )}
        {!current.local &&
          tool('forward', 'radio-tower', tr('SSH Tunnels'), page.tunnels ? String(page.tunnels) : undefined)}
        {!helper && !current.local && current.platform !== 'windows' && (
          <>
            {tool(
              'services',
              'server-process',
              d.systemd === false ? tr('Services unavailable · systemd is not running') : tr('Services'),
            )}
            {tool(
              'cron',
              'calendar',
              d.cron === false
                ? tr('Scheduled tasks unavailable · crontab is missing')
                : tr('Scheduled Tasks'),
            )}
            {tool('batch', 'run-all', tr('Batch Command'))}
          </>
        )}
        {!helper && (
          <>
            <span className="grow" />
            {current.paused && <small>{tr('Paused')}</small>}
            <select
              value={refreshSeconds}
              aria-label={tr('Refresh Interval')}
              onChange={(e) => send('refreshInterval', { seconds: Number(e.target.value) })}
            >
              {intervals.map((n) => (
                <option key={n} value={n}>
                  {tr('{0} s', n)}
                </option>
              ))}
            </select>
            {tool('monitorSettings', 'gear', tr('Monitor Settings'))}
          </>
        )}
      </div>
      {!!page.warnings?.length && (
        <details className="warning">
          <summary>{tr('Some metrics are unavailable')}</summary>
          {page.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </details>
      )}
      {helper && host ? (
        <HelperSetup host={host} helper={helper} />
      ) : !p || !model || !current.monitoring ? (
        <div className="resourcesEmptyState">
          {current.monitoring ? (
            current.paused ? (
              tr('Paused')
            ) : (
              tr('Waiting for metrics…')
            )
          ) : (
            <button className="primary" onClick={pick}>
              {tr('Start Monitoring')} {host}
            </button>
          )}
        </div>
      ) : (
        <>
          <nav className="row sections" aria-label={tr('Monitoring views')}>
            <button
              className={section === 'all' ? 'current' : ''}
              onClick={() => {
                setSection('all')
                setGpu(undefined)
              }}
            >
              {tr('Overview')}{' '}
            </button>
            <button
              className={section === 'process' ? 'current' : ''}
              onClick={() => {
                setGpu(undefined)
                setSection('process')
              }}
            >
              {tr('Processes ·')}{' '}
              {model.processes.length < model.processTotalCount ? model.processes.length + ' / ' : ''}
              {model.processTotalCount ?? model.processes.length}
            </button>
          </nav>
          {section === 'all' && (
            <Overview
              key={host}
              performance={p}
              details={d}
              history={history}
              driverOnly={model.processes.some((entry) => entry.driverOnly)}
              showProcesses={(idx) => {
                setGpu(idx)
                setSection('process')
              }}
            />
          )}
          {section === 'process' && (
            <Processes key={host} rows={model.processes} gpu={gpu} clear={() => setGpu(undefined)} />
          )}
        </>
      )}
    </main>
  )
}
