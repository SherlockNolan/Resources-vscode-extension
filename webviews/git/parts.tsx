import { tr, displayLanguage } from '../../src/i18n'
import React, { useEffect, useRef, useState } from 'react'
import { send, saved, persist, Button, icon, useMessages } from '../common'
import type { AccountData, Activity } from '../../src/git/model'
import '../git/style.css'
const layout: Record<string, number> = { ...saved.layout }
window.addEventListener('message', (e) => {
  if (e.data?.type === 'layout') Object.assign(layout, e.data.layout, saved.layout)
})
let current = saved.loc
export function remember(loc: any) {
  current = loc
  persist({ loc, layout })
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
  const box = useRef<HTMLDivElement>(null),
    [frac, set] = useState(layout[id] ?? start)
  useMessages((m) => {
    if (m.type === 'layout') set(layout[id] ?? start)
  }, false)
  const apply = (n: number, save = true) => {
    layout[id] = n
    set(n)
    remember(current)
    if (save) send('layout', { id, value: n })
  }
  const resize = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = box.current!.getBoundingClientRect(),
      length = vertical ? rect.height : rect.width
    const raw = vertical ? e.clientY - rect.top : e.clientX - rect.left
    const bound = Math.min(0.35, min / length)
    apply(Math.max(bound, Math.min(1 - bound, raw / length)), false)
  }
  return (
    <div ref={box} className={'gsplit ' + (vertical ? 'gvert' : '')}>
      <div
        className="gpane"
        style={{
          flex: '0 0 ' + frac * 100 + '%',
          minWidth: !vertical && frac > 0 ? 'min(35%, ' + min + 'px)' : undefined,
        }}
      >
        {frac > 0 && children[0]}
      </div>
      <div
        className="gdivider"
        role="separator"
        tabIndex={0}
        aria-orientation={vertical ? 'horizontal' : 'vertical'}
        title={tr('Drag to resize · Double-click to reset')}
        onDoubleClick={() => apply(start)}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onLostPointerCapture={() => send('layout', { id, value: layout[id] })}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e)
        }}
        onKeyDown={(e) => {
          if (e.key.startsWith('Arrow'))
            apply(
              Math.max(
                0.08,
                Math.min(0.92, frac + (['ArrowRight', 'ArrowDown'].includes(e.key) ? 0.04 : -0.04)),
              ),
            )
        }}
      >
        <button title={tr('Toggle First Pane')} onClick={() => apply(frac === 0 ? start : 0)}>
          {icon('chevron-' + (vertical ? (frac ? 'up' : 'down') : frac ? 'left' : 'right'))}
        </button>
        <button title={tr('Toggle Second Pane')} onClick={() => apply(frac === 0.996 ? start : 0.996)}>
          {icon(
            'chevron-' + (vertical ? (frac === 0.996 ? 'up' : 'down') : frac === 0.996 ? 'left' : 'right'),
          )}
        </button>
      </div>
      <div className="gpane" style={{ flex: 1 }}>
        {frac !== 0.996 && children[1]}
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
      set(m.tasks)
      tick(Date.now())
    }
    if (m.type === 'error') error(m.message)
  })
  useEffect(() => {
    const t = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const subset = tasks.filter((x) => !server || host(x) === server),
    inRepo = subset.filter((x) => !repo || JSON.stringify([x.host, x.path]) === repo)
  const filtered = [inRepo, inRepo.filter((x) => !x.background), inRepo.filter((x) => x.background)]
  const rows = filtered[filter],
    t =
      rows.find((x) => x.id === id) ||
      rows.find((x) => x.status === 'Running') ||
      rows.find((x) => !x.ended) ||
      rows[0]
  useEffect(() => {
    if (t) send('activityDetail', { id: t.id })
  }, [t?.id])
  useEffect(() => {
    if (follow.current && pre.current) pre.current.scrollTop = pre.current.scrollHeight
  }, [t?.id, t?.output])
  const duration = (x: Activity) => seconds(Math.max(0, (x.ended || now) - (x.started || x.queued)))
  return (
    <div className="git gcol">
      <ErrorBar error={err} clear={() => error('')} />
      <div className="gbar">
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
          {[...new Map(subset.map((x) => [JSON.stringify([x.host, x.path]), x]))].map(([k, x]) => (
            <option key={k} value={k}>
              {host(x)} · {x.path}
            </option>
          ))}
        </select>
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
                    {name(x)} · {host(x)}　{x.background ? tr('Background') : tr('User')}
                  </small>
                </div>
                <small>{x.status === 'In Queue' ? tr(x.status) : duration(x)}</small>
              </button>
            ))}
            {!rows.length && <div className="center">{tr('No Activities')}</div>}
          </div>
        </div>
        {t ? (
          <div className="gcol gpad">
            <div className="row gflow">
              <span data-state={t.status}>{icon(status(t))}</span>
              <b className="grow">
                {t.label}　<small>{t.background ? tr('Background') : tr('User')}</small>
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
          <div className="center">
            {icon('git-branch')} {tr('No Selected Activity')}
          </div>
        )}
      </Split>
    </div>
  )
}
export function AccountsPage() {
  const [data, set] = useState<AccountData>({ bindings: [], sources: [], repos: [] }),
    [err, error] = useState(''),
    [host, filter] = useState('')
  useMessages((m) => {
    if (m.type === 'accounts') set(m.data)
    if (m.type === 'error') error(m.message)
  })
  const defaults = data.defaults
  const hosts = [
    ...new Set([
      ...Object.keys(defaults?.hosts ?? {}).map((h) => (h === 'local' ? tr('Local') : h)),
      ...[...data.repos, ...data.bindings].map((x) => x.host || tr('Local')),
    ]),
  ]
  const policy = (target: 'global' | 'hosts' | 'repos', key: string, label: string) => {
    if (!defaults) return null
    const value = target === 'global' ? defaults.global : (defaults[target][key] ?? '')
    const tokens = data.sources.filter((t) => t.type === 'token')
    return (
      <select
        value={value}
        aria-label={label}
        title={label}
        onChange={(e) => send('policy', { target, key, value: e.target.value })}
      >
        {target !== 'global' && <option value="">{tr('Inherit')}</option>}
        <option value="auto">{tr('Auto')}</option>
        <option value="local">{tr('Prefer local credentials')}</option>
        <option value="server">{tr('Use Git configuration on the target')}</option>
        {tokens.map((t) => (
          <option key={t.id} value={'token:' + t.id}>
            HTTPS · {t.name} · {t.id?.slice(0, 6)}
          </option>
        ))}
        {value.startsWith('token:') && !tokens.some((t) => 'token:' + t.id === value) && (
          <option value={value} disabled>
            {tr('Token removed')}
          </option>
        )}
      </select>
    )
  }
  return (
    <div className="git gaccounts">
      <div className="gaccountPage">
        <div className="row">
          <h2 className="grow">{tr('Git Accounts and Access')}</h2>
          <Button
            name="settings-gear"
            title={tr('Git Settings')}
            label={tr('Git Settings')}
            click={() => send('settings')}
          />
        </div>
        <ErrorBar error={err} clear={() => error('')} />
        <div className="gwarn">
          {icon('shield')}{' '}
          {tr(
            'Only authorize trusted servers. Remote processes may access HTTPS tokens or use the forwarded SSH agent during the task. Revoke any exposed token at the hosting provider.',
          )}
        </div>
        <h3 className="row">
          <span className="grow">{tr('Local Accounts and Authentication')}</span>
          <button className="primary" onClick={() => send('token')}>
            {tr('Add HTTPS Token')}
          </button>
        </h3>
        {data.sources.map((x) => (
          <div key={x.id || x.type} className="gaccountRow">
            {icon(x.type === 'agent' ? 'key' : 'account')}
            <b className="grow">{x.name}</b>
            <small>
              {
                {
                  token: 'SecretStorage · ' + x.id?.slice(0, 6),
                  gcm: tr('HTTPS · Local credentials'),
                  agent: tr('SSH · Forwarded per task'),
                  server: tr('Use target configuration'),
                }[x.type]
              }
            </small>
            {x.id && (
              <>
                <button onClick={() => send('token', { id: x.id })}>{tr('Update')}</button>
                <button onClick={() => send('remove', { id: x.id })}>{tr('Remove')}</button>
              </>
            )}
          </div>
        ))}
        {defaults && (
          <>
            <h3>{tr('Default authentication')}</h3>
            <div className="gaccountRow">
              <b className="grow">{tr('Global')}</b>
              {policy('global', '', tr('Global'))}
            </div>
            <small>
              {tr(
                'Auto uses the current Remote-SSH environment and prefers local credentials elsewhere. Explicit remote grants take priority.',
              )}
            </small>
            {data.repos.some((r) => r.workspace) && (
              <small>
                {tr(
                  'Remote-SSH must already expose your local agent. Resources cannot turn off forwarding for the VS Code connection.',
                )}
              </small>
            )}
          </>
        )}
        <h3 className="row">
          <span className="grow">{tr('Servers and Repositories')}</span>
          <select aria-label={tr('Server')} value={host} onChange={(e) => filter(e.target.value)}>
            <option value="">{tr('All Servers')}</option>
            {hosts.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          <Button
            name="repo"
            title={tr('Open Repository')}
            label={tr('Open Repository')}
            click={() => send('open')}
          />
        </h3>
        {defaults && (
          <div className="gaccountRow">
            <span className="grow">{host || tr('Select a server to override its default')}</span>
            {host && policy('hosts', host === tr('Local') ? 'local' : host, tr('Server authentication'))}
          </div>
        )}
        {data.repos
          .filter((r) => !host || (r.host || tr('Local')) === host)
          .map((r) => (
            <div key={r.key} className="grepo">
              <div className="row">
                <strong className="grow">
                  {r.host || tr('Local')}　{r.path} {r.workspace && ' · VS Code'}
                </strong>
                {policy('repos', r.key, tr('Repository authentication'))}
                <button onClick={() => send('identity', { key: r.key })}>
                  {icon('edit')} {r.identity || tr('Set Commit Identity')}
                </button>
              </div>
              {r.nativeFetch && <small>{tr('VS Code manages automatic fetch')}</small>}
              {!r.remotes.length && <small>{tr('No remote configured')}</small>}
              {r.remotes.map((remote) => (
                <div key={remote} className="gaccountRow">
                  <span className="grow">
                    {icon('cloud')} {remote}
                    {r.access?.[remote] && (
                      <small>
                        ↓ {r.access[remote].fetch}　↑ {r.access[remote].push}
                      </small>
                    )}
                  </span>
                  <button onClick={() => send('select', { key: r.key, remote })}>
                    {tr('Select Account')}
                  </button>
                  <button onClick={() => send('select', { key: r.key, remote, push: true })}>
                    {tr('Push Access')}
                  </button>
                  <button onClick={() => send('test', { key: r.key, remote })}>
                    {tr('Test Connection')}
                  </button>
                </div>
              ))}
            </div>
          ))}
        <h3>{tr('Saved Permissions')}</h3>
        {data.bindings
          .filter((b) => !host || (b.host || tr('Local')) === host)
          .map((b) => (
            <div key={b.scope} className="gaccountRow">
              <div className="grow" title={b.url}>
                {b.host || tr('Local')} · {b.path}
                <small>
                  {b.push ? '↑' : '↓'} {b.remote}　{b.url} {b.inherited && ' · ' + tr('Inherited')}
                </small>
              </div>
              <b>{b.source.name}</b>
              <button onClick={() => send('revoke', { scope: b.scope })}>{tr('Revoke Access')}</button>
            </div>
          ))}
        {!data.bindings.length && (
          <small>{tr('The first Git network operation will ask for access to each repository.')}</small>
        )}
      </div>
    </div>
  )
}
