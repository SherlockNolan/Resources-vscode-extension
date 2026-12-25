import { tr } from '../src/i18n'
import React, { useState, useMemo, useEffect } from 'react'
import { Button, icon, persist, saved, send, useMessages } from './common'
import { Overview } from './cards'
import type { MonitorPage, ProcessRow } from '../src/types'

const pct = (n?: number | null) => (n == null ? '—' : Math.round(n * 10) / 10 + '%')
type Sort = 'cpu' | 'mem' | 'vram' | 'pid'
function Processes({ rows, gpu, clear }: { rows: ProcessRow[]; gpu?: number; clear: () => void }) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('vram')
  const [limit, setLimit] = useState(60)
  const [gpuOnly, setGpuOnly] = useState(false)
  const list = useMemo(
    () =>
      rows
        .filter((r) => {
          if ((gpu != null && !r.gpus.some((g) => g.idx === gpu)) || (gpuOnly && !r.gpus.length)) return false
          const index = [
            r.user,
            r.pid,
            r.name,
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
        })
        .sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1) || (b.cpu || 0) - (a.cpu || 0)),
    [rows, query, gpu, sort, gpuOnly],
  )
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
          <option value="pid">PID ↓</option>
        </select>
      </div>
      {list.slice(0, limit).map((r) => (
        <article key={r.processKey || 'driver' + r.pid} className="proc">
          <div className="row">
            <span className="pid">{r.pid}</span>
            <strong className="grow" title={r.cmd}>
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
            {r.gpus.map((g) => (
              <span key={g.idx}>
                GPU {g.idx} · {g.vramStr}
              </span>
            ))}
            {!r.driverOnly && (
              <>
                CPU {pct(r.cpu)}
                {tr('Memory')} {r.memStr || '—'}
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
      {limit < list.length && (
        <button className="more" onClick={() => setLimit(limit + 100)}>
          {tr('Show more ({0} left)', list.length - limit)}
        </button>
      )}
    </section>
  )
}
export function Monitor() {
  const [page, setPage] = useState<MonitorPage>({ host: '', hosts: [] })
  const [filter, setFilter] = useState('')
  const [picking, setPicking] = useState(false)
  const [section, setSection] = useState<'all' | 'process'>('all')
  const [minutes, setMinutes] = useState<number>(saved.minutes || 5)
  const [gpu, setGpu] = useState<number>()
  const [selected, setSelected] = useState<number[]>([])
  useMessages((m) => {
    if (m.type === 'monitor')
      setPage((prev) => {
        if (!m.append || prev.host !== m.page.host) return m.page
        const points = [...(prev.points || []), ...m.page.points]
        const cutoff = (points.at(-1)?.t || 0) - 1800000
        return { ...m.page, points: points.filter((p) => p.t >= cutoff) }
      })
  })
  const { host, model, details: d = {}, hosts } = page
  const current = hosts.find((h) => h.host === host)
  const online = current?.status === 'Connected'
  const p = model?.performance
  useEffect(() => {
    persist({ host, minutes })
  }, [host, minutes])
  useEffect(() => {
    setGpu(undefined)
    setSelected([])
    setPicking(false)
    setSection('all')
  }, [host])
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [section])
  const span = minutes * 60000
  const data = useMemo(() => {
    const points = page.points || []
    return points.filter((item) => item.t >= (points.at(-1)?.t || 0) - span)
  }, [page.points, span])
  const history = { points: data, span }
  const tool = (type: string, name: string, title: string, label?: string) => (
    <Button name={name} title={title} click={() => send(type, { host })} label={label} />
  )
  const pick = () => send('choose', { host })
  if (picking || !online || !current)
    return (
      <main className="monitor chooser">
        <header className="row">
          {online && <Button name="arrow-left" click={() => setPicking(false)} title={tr('Back')} />}
          <strong className="grow">{tr('SSH Servers')}</strong>
          {tool('batch', 'terminal', tr('Batch Command'))}
          {tool('config', 'gear', tr('Open SSH Configuration'))}
          {tool('full', 'open-preview', tr('Open in Editor'))}
        </header>
        <input
          aria-label={tr('Find server')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={tr('Filter by server alias…')}
        />
        <p>{tr('Select a server to connect and start monitoring')}</p>
        {hosts
          .filter((h) => h.host.toLowerCase().includes(filter.toLowerCase()))
          .sort((a, b) => Number(b.host === host) - Number(a.host === host))
          .map((h) => (
            <div className="row server" key={h.host}>
              <button
                className="grow"
                disabled={h.status === 'Connecting'}
                onClick={() => {
                  if (h.host === host) setPicking(false)
                  send('choose', { host: h.host })
                }}
                title={h.message || h.host}
              >
                {icon('server')}
                <span className="grow">{h.host}</span>
                <small className={h.status === 'Connected' ? 'live' : ''}>{tr(h.status)}</small>
              </button>
              {h.status !== 'Not Connected' && (
                <Button
                  name="debug-disconnect"
                  title={tr('Disconnect')}
                  click={() => send('disconnect', { host: h.host })}
                />
              )}
            </div>
          ))}
        {!hosts.length && (
          <button className="primary" onClick={() => send('config')}>
            {tr('Open SSH Configuration')}{' '}
          </button>
        )}
      </main>
    )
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
          {icon('server')}
          <strong className="grow">{host}</strong>
          {icon('chevron-down')}
        </button>
        {tool(
          'pause',
          current.paused ? 'play' : 'debug-pause',
          current.paused ? tr('Resume Refreshing') : tr('Pause Refreshing'),
        )}
        {tool('full', 'open-preview', tr('Open in Editor'))}
        {tool('disconnect', 'debug-disconnect', tr('Disconnect'))}
      </header>
      <div className="row monitorTools">
        {tool('files', 'files', tr('Browse Files'))}
        {tool('terminal', 'terminal', tr('SSH Terminal'))}
        {tool('forward', 'plug', tr('Port Forwarding'))}
        {tool(
          'services',
          'server-process',
          d.systemd === false ? tr('Services unavailable · systemd is not running') : tr('Services'),
        )}
        {tool(
          'cron',
          'calendar',
          d.cron === false ? tr('Scheduled tasks unavailable · crontab is missing') : tr('Scheduled Tasks'),
        )}
        {tool('batch', 'run-all', tr('Batch Command'))}
        <span className="grow" />
        <small className={current.paused ? '' : 'live'}>
          {current.paused ? tr('Paused') : page.interval + ' s'}
        </small>
        <select
          value={minutes}
          aria-label={tr('History range')}
          onChange={(e) => setMinutes(+e.target.value)}
        >
          {[1, 5, 10, 30].map((n) => (
            <option key={n} value={n}>
              {tr('{0} min', n)}
            </option>
          ))}
        </select>
      </div>
      {!!page.warnings?.length && (
        <details className="warning">
          <summary>{tr('Some metrics are unavailable')}</summary>
          {page.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </details>
      )}
      {!p || !model ? (
        <div className="center">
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
              {tr('Processes ·')} {model.processTotalCount ?? model.processes.length}
            </button>
          </nav>
          {section === 'all' && (
            <Overview
              key={host}
              performance={p}
              details={d}
              history={history}
              driverOnly={model.processes.some((entry) => entry.driverOnly)}
              selected={selected}
              setSelected={setSelected}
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
