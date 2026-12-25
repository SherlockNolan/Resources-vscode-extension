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
      <div className="gpane" style={{ flex: '0 0 ' + frac * 100 + '%' }}>
        {frac > 0 && children[0]}
      </div>
      <div
        className="gdivider"
        role="separator"
        tabIndex={0}
        aria-orientation={vertical ? 'horizontal' : 'vertical'}
        title="拖动调整大小 · 双击恢复布局"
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
        <button title="折叠或展开前一栏" onClick={() => apply(frac === 0 ? start : 0)}>
          {icon('chevron-' + (vertical ? (frac ? 'up' : 'down') : frac ? 'left' : 'right'))}
        </button>
        <button title="折叠或展开后一栏" onClick={() => apply(frac === 0.996 ? start : 0.996)}>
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
      <Button name="close" title="关闭" click={clear} />
    </div>
  ) : null
}
const host = (x: Activity) => x.host || '本机'
const name = (x: Activity) => x.path.split(/[\\/]/).pop() || x.path
const seconds = (ms: number) =>
  ms < 1000
    ? ms + ' ms'
    : ms < 60000
      ? (ms / 1000).toFixed(1) + ' s'
      : Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')
const status = (x: Activity) =>
  ({
    排队中: 'clock',
    成功: 'pass',
    运行中: 'loading codicon-modifier-spin',
    等待授权: 'key',
    已取消: 'circle-slash',
    失败: 'error',
    结果未知: 'question',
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
      rows.find((x) => x.status === '运行中') ||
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
        <strong>Git 活动</strong>
        <span className="gbadge">{tasks.filter((x) => !x.ended).length}</span>
        <select
          aria-label="服务器"
          value={server}
          onChange={(e) => {
            chooseHost(e.target.value)
            chooseRepo('')
          }}
        >
          <option value="">全部服务器</option>
          {[...new Set(tasks.map(host))].map((h) => (
            <option key={h}>{h}</option>
          ))}
        </select>
        <select aria-label="仓库" value={repo} onChange={(e) => chooseRepo(e.target.value)}>
          <option value="">全部仓库</option>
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
            {['全部', '用户', '后台'].map((s, i) => (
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
                    {name(x)} · {host(x)}　{x.background ? '后台' : '用户'}
                  </small>
                </div>
                <small>{x.status === '排队中' ? x.status : duration(x)}</small>
              </button>
            ))}
            {!rows.length && <div className="center">暂无活动</div>}
          </div>
        </div>
        {t ? (
          <div className="gcol gpad">
            <div className="row gflow">
              <span data-state={t.status}>{icon(status(t))}</span>
              <b className="grow">
                {t.label}　<small>{t.background ? '后台' : '用户'}</small>
              </b>
              <Button
                name="copy"
                title="复制命令"
                label="复制命令"
                click={() => send('copy', { id: t.id })}
              />
              <Button name="terminal" title="打开对应终端" click={() => send('terminal', { id: t.id })} />
              {!t.ended ? (
                <button className="primary" onClick={() => send('cancel', { id: t.id })}>
                  取消任务
                </button>
              ) : (
                t.retry &&
                t.status !== '成功' && (
                  <Button
                    name="refresh"
                    title="重试"
                    label="重试"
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
              {t.status}　{new Date(t.started || t.queued).toLocaleTimeString()}　{duration(t)}　
              {t.code != null ? '退出码 ' + t.code : ''}
            </div>
            {t.status === '运行中' && now - t.last >= t.stall * 1000 && (
              <div className="gwarn">
                {icon('warning')} 已连续 {Math.floor((now - t.last) / 1000)}{' '}
                秒无新输出，请检查网络、代理或认证
              </div>
            )}
            {t.status === '结果未知' && (
              <div className="gwarn">请检查仓库和远端状态后再操作。此次写入不会自动重放。</div>
            )}
            <strong>命令</strong>
            <code className="gcmd">{t.command}</code>
            <strong>{t.ended ? '执行结果' : '实时输出'}</strong>
            <pre
              ref={pre}
              onScroll={(e) => {
                const a = e.currentTarget
                follow.current = a.scrollHeight - a.scrollTop - a.clientHeight < 25
              }}
              className="goutput"
            >
              {(t.output || '').replace(/\r(?!\n)/g, '\n') || (t.ended ? t.status : '等待输出…')}
            </pre>
          </div>
        ) : (
          <div className="center">{icon('git-branch')} 尚未选择活动</div>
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
  const hosts = [...new Set([...data.repos, ...data.bindings].map((x) => x.host || '本机'))]
  return (
    <div className="git gaccounts">
      <div className="gaccountPage">
        <div className="row">
          <h2 className="grow">Git 账号与授权</h2>
          <Button name="settings-gear" title="Git 设置" label="Git 设置" click={() => send('settings')} />
        </div>
        <ErrorBar error={err} clear={() => error('')} />
        <div className="gwarn">
          {icon('shield')} 仅向可信服务器授权。远端进程在任务期间可能访问 HTTPS 令牌或借助转发的 SSH
          代理签名。撤销绑定后，已泄露的令牌仍需在托管平台撤销。
        </div>
        <h3 className="row">
          <span className="grow">本机账号与认证方式</span>
          <button className="primary" onClick={() => send('token')}>
            添加 HTTPS 令牌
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
                  gcm: 'HTTPS · 本机凭据',
                  agent: 'SSH · 仅单次任务转发',
                  server: '沿用执行端配置',
                }[x.type]
              }
            </small>
            {x.id && (
              <>
                <button onClick={() => send('token', { id: x.id })}>更新</button>
                <button onClick={() => send('remove', { id: x.id })}>移除</button>
              </>
            )}
          </div>
        ))}
        <h3 className="row">
          <span className="grow">服务器与仓库</span>
          <select aria-label="服务器" value={host} onChange={(e) => filter(e.target.value)}>
            <option value="">全部服务器</option>
            {hosts.map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
          <Button name="repo" title="打开仓库" label="打开仓库" click={() => send('open')} />
        </h3>
        {data.repos
          .filter((r) => !host || (r.host || '本机') === host)
          .map((r) => (
            <div key={r.key} className="grepo">
              <div className="row">
                <strong className="grow">
                  {r.host || '本机'}　{r.path}
                </strong>
                <button onClick={() => send('identity', { key: r.key })}>
                  {icon('edit')} {r.identity || '设置提交身份'}
                </button>
              </div>
              {!r.remotes.length && <small>尚未配置 Remote</small>}
              {r.remotes.map((remote) => (
                <div key={remote} className="gaccountRow">
                  <span className="grow">
                    {icon('cloud')} {remote}
                  </span>
                  <button onClick={() => send('select', { key: r.key, remote })}>选择账号</button>
                  <button onClick={() => send('select', { key: r.key, remote, push: true })}>推送授权</button>
                  <button onClick={() => send('test', { key: r.key, remote })}>测试访问</button>
                </div>
              ))}
            </div>
          ))}
        <h3>已记住的授权</h3>
        {data.bindings
          .filter((b) => !host || (b.host || '本机') === host)
          .map((b) => (
            <div key={b.scope} className="gaccountRow">
              <div className="grow" title={b.url}>
                {b.host || '本机'} · {b.path}
                <small>
                  {b.remote}　{b.url}
                </small>
              </div>
              <b>{b.source.name}</b>
              <button onClick={() => send('revoke', { scope: b.scope })}>撤销授权</button>
            </div>
          ))}
        {!data.bindings.length && <small>首次使用 Git 网络操作时，将按仓库确认授权。</small>}
      </div>
    </div>
  )
}
