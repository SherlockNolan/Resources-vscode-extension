import React, { useState } from 'react'
import { tr } from '../../src/i18n'
import type { AccountData, AccountDiscovery, Binding, Source } from '../../src/git/model'
import { Button, icon, send, useMessages } from '../common'
import { ErrorBar } from './parts'
import './accounts.css'

type Repo = AccountData['repos'][number]
type Scope = 'global' | 'hosts' | 'repos'
const server = (host: string) => host || 'local'
const displayHost = (key: string) => (key === 'local' ? tr('Local') : key)

function Policy({
  data,
  target,
  id,
  label,
}: {
  data: AccountData
  target: Scope
  id: string
  label: string
}) {
  const { defaults } = data
  if (!defaults) return null
  const value = target === 'global' ? defaults.global : (defaults[target][id] ?? '')
  const tokens = data.sources.filter((t) => t.type === 'token')
  return (
    <select
      className="access-policy"
      value={value}
      aria-label={label}
      onChange={(e) => send('policy', { target, key: id, value: e.target.value })}
    >
      {target !== 'global' && <option value="">{tr('Inherit')}</option>}
      <option value="auto">{tr('Auto')}</option>
      <option value="local">{tr('Prefer local credentials')}</option>
      <option value="server">{tr('Host Git configuration')}</option>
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

function policyHelp(value: string) {
  if (value === 'server') return tr('Use the Git configuration on the computer that holds the repository.')
  if (value === 'local')
    return tr('Prefer compatible accounts in the order above, including in Remote-SSH windows.')
  if (value.startsWith('token:')) return tr('Use the selected token for HTTPS remotes.')
  return tr('Auto uses Git credentials in WSL, containers and the current Remote-SSH workspace. Other targets prefer local credentials.')
}

const accountIcons = { github: 'github', gcm: 'account', agent: 'key', token: 'lock', server: 'server' }

function providerName(source: Source) {
  switch (source.type) {
    case 'github':
      return 'GitHub · VS Code'
    case 'gcm':
      return 'Git Credential Manager'
    case 'token':
      return 'HTTPS · ' + source.id?.slice(0, 6)
    case 'agent':
      return 'SSH'
    case 'server':
      return tr('Host Git configuration')
  }
}

function AccountList({ sources, add }: { sources: Source[]; add: () => void }) {
  const [over, setOver] = useState('')
  const [dragging, setDragging] = useState('')
  const linked = sources.filter((s) => s.type !== 'server' && s.id)
  const sortable = linked.length > 1
  const stop = () => {
    setOver('')
    setDragging('')
  }
  return (
    <section>
      <div className="access-heading">
        <h2>{tr('Accounts')}</h2>
        <button className="primary" onClick={add}>
          {tr('Add Account')}
        </button>
      </div>
      {linked.length ? (
        <>
          <ul className="access-sources">
            {linked.map((s, i) => {
              const move = (to?: string) => {
                if (to && to !== s.id) send('moveAccount', { id: s.id, to })
              }
              return (
                <li
                  key={s.id}
                  className={'access-source linked-source' + (dragging === s.id ? ' dragging' : '')}
                  data-insert={
                    dragging && over === s.id && dragging !== s.id
                      ? i < linked.findIndex((x) => x.id === dragging)
                        ? 'before'
                        : 'after'
                      : undefined
                  }
                  draggable={sortable}
                  onDragStart={(e) => {
                    setDragging(s.id!)
                    e.dataTransfer.setData('application/x-resources-account', s.id!)
                    e.dataTransfer.effectAllowed = 'move'
                  }}
                  onDragOver={(e) => {
                    if (e.dataTransfer.types.includes('application/x-resources-account')) {
                      e.preventDefault()
                      setOver(s.id!)
                    }
                  }}
                  onDragEnd={stop}
                  onDragLeave={(e) => {
                    if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))
                      setOver('')
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    const id = e.dataTransfer.getData('application/x-resources-account')
                    if (linked.some((x) => x.id === id)) send('moveAccount', { id, to: s.id })
                    stop()
                  }}
                >
                  {sortable ? (
                    <span
                      className="account-grip"
                      role="slider"
                      tabIndex={0}
                      aria-label={tr('Priority for {0}', s.name + ' · ' + providerName(s))}
                      aria-orientation="vertical"
                      aria-valuemin={1}
                      aria-valuemax={linked.length}
                      aria-valuenow={linked.length - i}
                      aria-valuetext={tr('Position {0} of {1}', i + 1, linked.length)}
                      onKeyDown={(e) => {
                        const target = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: linked.length - 1 }[
                          e.key
                        ]
                        if (target === undefined) return
                        e.preventDefault()
                        move(linked[target]?.id)
                      }}
                    >
                      {icon('gripper')}
                    </span>
                  ) : (
                    icon(accountIcons[s.type])
                  )}
                  <div className="account-name">
                    {sortable && icon(accountIcons[s.type])}
                    <span>{s.name}</span>
                  </div>
                  <small>{providerName(s)}</small>
                  <div className="access-actions">
                    {s.type === 'token' && (
                      <Button name="edit" title={tr('Update')} click={() => send('token', { id: s.id })} />
                    )}
                    <Button name="trash" title={tr('Remove')} click={() => send('remove', { id: s.id })} />
                  </div>
                </li>
              )
            })}
          </ul>
          {sortable && (
            <small className="account-hint">
              {tr('Drag to reorder. The first compatible account is preferred for new authorizations.')}
            </small>
          )}
        </>
      ) : (
        <div className="access-empty account-empty">
          {icon('account')}
          <div>
            <strong>{tr('No accounts added')}</strong>
            <small>{tr('Add an account to use it with your Git remotes.')}</small>
          </div>
        </div>
      )}
    </section>
  )
}

function AddAccount({ sources, back }: { sources: Source[]; back: () => void }) {
  const [result, set] = useState<AccountDiscovery>()
  const [busy, working] = useState(false)
  const sequence = React.useRef(0)
  const refresh = () => {
    set(undefined)
    send('discoverAccounts', { request: ++sequence.current })
  }
  useMessages((m) => {
    if (m.type === 'accountDiscovery' && m.request === sequence.current) set(m.discovery)
    if (m.type === 'accountDone') working(false)
    if (m.type === 'accountAdded') back()
  }, false)
  React.useEffect(() => {
    refresh()
  }, [])
  const add = (provider: string, account?: string) => {
    working(true)
    send('addAccount', { provider, account })
  }
  function method(
    type: Source['type'],
    title: string,
    description: string,
    label: string,
    action: () => void,
    added = false,
  ) {
    return (
      <li className="access-source" key={type}>
        {icon(accountIcons[type])}
        <strong>{title}</strong>
        <small>{description}</small>
        <div className="access-actions">
          {added ? (
            <span className="account-added">
              {icon('check')}
              {tr('Added')}
            </span>
          ) : (
            <button className="access-secondary" disabled={busy} onClick={action}>
              {label}
            </button>
          )}
        </div>
      </li>
    )
  }
  const unavailable = tr('Unavailable')
  return (
    <section className="account-add">
      <div className="access-heading">
        <div className="access-actions">
          <Button name="arrow-left" title={tr('Back to accounts')} click={back} disabled={busy} />
          <h2>{tr('Add Account')}</h2>
        </div>
        <Button name="refresh" title={tr('Refresh')} click={refresh} disabled={!result || busy} />
      </div>
      <small className="account-hint">
        {tr('Only local account names and the number of loaded SSH keys are checked.')}
      </small>
      {!result ? (
        <div role="status" className="account-check">
          {tr('Checking local accounts…')}
        </div>
      ) : (
        <ul className="access-sources">
          {result.github?.length
            ? result.github.map((a) => (
                <React.Fragment key={'github:' + a.id}>
                  {method(
                    'github',
                    'GitHub · VS Code',
                    a.label,
                    tr('Add'),
                    () => add('github', a.id),
                    sources.some((s) => s.type === 'github' && s.accountId === a.id),
                  )}
                </React.Fragment>
              ))
            : method(
                'github',
                'GitHub · VS Code',
                result.github === null ? unavailable : tr('Not signed in'),
                tr('Sign in'),
                () => add('github'),
              )}
          {result.gcm?.length
            ? result.gcm.map((name) => (
                <React.Fragment key={'gcm:' + name}>
                  {method(
                    'gcm',
                    'Git Credential Manager',
                    'GitHub · ' + name,
                    tr('Add'),
                    () => add('gcm', name),
                    sources.some((s) => s.type === 'gcm' && s.name === name),
                  )}
                </React.Fragment>
              ))
            : method(
                'gcm',
                'Git Credential Manager',
                result.gcm === null ? unavailable : tr('No GitHub accounts found'),
                tr('Set up'),
                () => send('setupAccount', { provider: 'gcm' }),
              )}
          {method(
            'agent',
            tr('Local SSH Agent'),
            result.agent === null
              ? unavailable
              : result.agent
                ? tr('Loaded keys: {0}', result.agent)
                : tr('No SSH keys loaded'),
            result.agent ? tr('Add') : tr('Set up'),
            () => (result.agent ? add('agent') : send('setupAccount', { provider: 'agent' })),
            !!result.agent && sources.some((s) => s.type === 'agent'),
          )}
          {method('token', tr('HTTPS Token'), tr('Saved in VS Code SecretStorage'), tr('Add'), () =>
            add('token'),
          )}
        </ul>
      )}
      <div className="access-note">
        {icon('info')}
        {tr('After setup, refresh Add Account in Resources.')}
      </div>
    </section>
  )
}

function Repository({ repo, data }: { repo: Repo; data: AccountData }) {
  const { host, path, key, identity, remotes, access } = repo
  const name = path.split(/[\\/]/).filter(Boolean).at(-1) || path
  return (
    <article className="access-repo">
      <div className="access-heading">
        <div className="access-location">
          <div>
            {icon('repo')} <strong>{name}</strong>{' '}
            <small>
              {host || tr('Local')}
              {repo.workspace && ' · VS Code'}
            </small>
          </div>
          <small>{path}</small>
        </div>
        <Policy data={data} target="repos" id={key} label={tr('Repository authentication') + ' · ' + path} />
      </div>
      <div className="access-identity">
        <button onClick={() => send('identity', { key })} title={tr('Commit Identity')}>
          {icon('edit')}
          {identity || tr('Set Commit Identity')}
        </button>
        {repo.nativeFetch && <small>{tr('VS Code manages automatic fetch')}</small>}
      </div>
      {!remotes.length && <small>{tr('No remote configured')}</small>}
      {remotes.map((remote) => {
        const accounts = access?.[remote]
        return (
          <div key={remote} className="access-remote">
            <div>
              {icon('cloud')} {remote}
            </div>
            <div>
              <button onClick={() => send('select', { key, remote })}>
                {icon('arrow-down')}
                {tr('Select Account')}
              </button>
              {accounts && <small>{accounts.fetch}</small>}
            </div>
            <div>
              <button onClick={() => send('select', { key, remote, push: true })}>
                {icon('arrow-up')}
                {tr('Push Access')}
              </button>
              {accounts && <small>{accounts.push}</small>}
            </div>
            <button className="access-secondary" onClick={() => send('test', { key, remote })}>
              {tr('Test Connection')}
            </button>
          </div>
        )
      })}
    </article>
  )
}

function Permission({ binding: b }: { binding: Binding }) {
  return (
    <div className="access-grant">
      <div className="access-location">
        <div>
          {icon(b.push ? 'arrow-up' : 'arrow-down')}
          <strong>{b.push ? tr('Push Access') : tr('Read Access')}</strong>
          <span>{b.remote}</span>
          <small>{b.host || tr('Local')}</small>
        </div>
        <small>{b.path}</small>
        <small>{b.url}</small>
      </div>
      <div>
        {b.source.type === 'server' ? tr('Host Git configuration') : b.source.name}
        {b.source.id && <small>{providerName(b.source)}</small>}
        {b.inherited && <small>{tr('Inherited')}</small>}
      </div>
      <button className="access-secondary" onClick={() => send('revoke', { scope: b.scope })}>
        {tr('Revoke Access')}
      </button>
    </div>
  )
}

export function AccountsPage() {
  const [data, set] = useState<AccountData>({ sources: [], repos: [], bindings: [] })
  const [err, error] = useState('')
  const [filter, selectHost] = useState('')
  const [permissions, showPermissions] = useState(false)
  const [adding, setAdding] = useState(false)
  useMessages((m) => {
    if (m.type === 'accounts') set(m.data)
    if (m.type === 'error') error(m.message)
  })
  const { defaults, sources } = data
  const hosts = new Set([
    ...Object.keys(defaults?.hosts ?? {}),
    ...[...data.repos, ...data.bindings].map((x) => server(x.host)),
  ])
  const host = hosts.has(filter) ? filter : ''
  const match = (x: { host: string }) => !host || server(x.host) === host
  const repos = data.repos.filter(match),
    grants = data.bindings.filter(match)
  const workspace = data.repos.some((r) => r.workspace)
  const open = (
    <button className="access-secondary" onClick={() => send('open')}>
      {icon('folder-opened')}
      {tr('Open Repository')}
    </button>
  )
  return (
    <main className="git gaccounts">
      <div className="access-page">
        <header className="access-heading">
          <h1>{tr('Git Accounts and Access')}</h1>
          <Button
            name="settings-gear"
            title={tr('Git Settings')}
            label={tr('Git Settings')}
            click={() => send('settings')}
          />
        </header>
        <ErrorBar error={err} clear={() => error('')} />
        {adding ? (
          <AddAccount
            sources={sources}
            back={() => {
              error('')
              setAdding(false)
            }}
          />
        ) : (
          <>
            <AccountList
              sources={sources}
              add={() => {
                error('')
                setAdding(true)
              }}
            />
            {defaults && (
              <section className="access-heading access-default">
                <div>
                  <h2>{tr('Default authentication')}</h2>
                  <small>
                    {policyHelp(defaults.global)} {tr('Explicit remote grants take priority.')}
                  </small>
                </div>
                <Policy data={data} target="global" id="" label={tr('Default authentication')} />
              </section>
            )}
            <section>
              <div className="access-note">
                {icon('shield')}
                <div>
                  {tr(
                    'Only authorize trusted servers. Remote processes can use your token or forwarded SSH agent. Revoke exposed tokens with your Git provider.',
                  )}
                  {workspace && (
                    <div>
                      {tr(
                        'Remote-SSH must already expose your local agent. Resources cannot turn off forwarding for the VS Code connection.',
                      )}
                    </div>
                  )}
                </div>
              </div>
            </section>
            <section>
              <div className="access-toolbar">
                <div
                  role="tablist"
                  aria-label={tr('Accounts and Access')}
                  onKeyDown={(e) => {
                    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
                    e.preventDefault()
                    const next = e.key === 'Home' ? false : e.key === 'End' ? true : !permissions
                    showPermissions(next)
                    e.currentTarget.querySelectorAll('button')[Number(next)].focus()
                  }}
                >
                  {[tr('Repositories'), tr('Saved Permissions')].map((title, index) => {
                    const active = index === Number(permissions)
                    return (
                      <button
                        key={title}
                        role="tab"
                        id={'access-tab-' + index}
                        aria-controls="access-panel"
                        tabIndex={active ? 0 : -1}
                        aria-selected={active}
                        onClick={() => showPermissions(index === 1)}
                      >
                        {title}
                        <span>{index ? grants.length : repos.length}</span>
                      </button>
                    )
                  })}
                </div>
                <div className="access-actions">
                  {!permissions && repos.length > 0 && open}
                  <select aria-label={tr('Server')} value={host} onChange={(e) => selectHost(e.target.value)}>
                    <option value="">{tr('All Servers')}</option>
                    {[...hosts].map((h) => (
                      <option key={h} value={h}>
                        {displayHost(h)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div role="tabpanel" id="access-panel" aria-labelledby={'access-tab-' + Number(permissions)}>
                {host && defaults && (
                  <div className="access-heading access-host">
                    <div>
                      {icon('server')}
                      <strong>{displayHost(host)}</strong> <small>{tr('Server authentication')}</small>
                    </div>
                    <Policy data={data} target="hosts" id={host} label={tr('Server authentication')} />
                  </div>
                )}
                {permissions ? (
                  grants.length ? (
                    grants.map((b) => <Permission key={b.scope} binding={b} />)
                  ) : (
                    <div className="access-empty">
                      {icon('shield')}
                      <div>
                        <strong>{tr('No saved permissions')}</strong>
                        <small>
                          {tr('The first Git network operation will ask for access to each repository.')}
                        </small>
                      </div>
                    </div>
                  )
                ) : repos.length ? (
                  repos.map((repo) => <Repository key={repo.key} repo={repo} data={data} />)
                ) : (
                  <div className="access-empty">
                    {icon('repo')}
                    <div>
                      <strong>{tr('No open repositories')}</strong>
                      <small>{tr('Open a repository to choose accounts for fetch and push.')}</small>
                    </div>
                    {open}
                  </div>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  )
}
