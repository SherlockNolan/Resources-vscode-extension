import React, { useState } from 'react'
import { tr } from '../../src/i18n'
import type { AccountData, Binding, Source } from '../../src/git/model'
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
    return tr('Use local Git Credential Manager for HTTPS and the local SSH agent for SSH.')
  if (value.startsWith('token:')) return tr('Use the selected token for HTTPS remotes.')
  return tr('Auto uses Git on the current Remote-SSH server and local credentials elsewhere.')
}

function SourceRow({ source, workspace }: { source: Source; workspace: boolean }) {
  const { type, id, name } = source
  const [symbol, description] = {
    gcm: ['account', tr('HTTPS credentials on this computer')],
    agent: [
      'key',
      workspace ? tr('Uses existing Remote-SSH agent forwarding') : tr('SSH agent forwarded per task'),
    ],
    server: ['server', tr('Credentials configured on the repository host')],
    token: ['lock', 'HTTPS · SecretStorage · ' + id?.slice(0, 6)],
  }[type]
  return (
    <li className="access-source">
      {icon(symbol)}
      <span>{type === 'server' ? tr('Host Git configuration') : name}</span>
      <small>{description}</small>
      {id && (
        <div className="access-actions">
          <button onClick={() => send('token', { id })}>{tr('Update')}</button>
          <button onClick={() => send('remove', { id })}>{tr('Remove')}</button>
        </div>
      )}
    </li>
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
          <div className="access-heading">
            <h2>{tr('Credential sources')}</h2>
            <button className="primary" onClick={() => send('token')}>
              {icon('add')}
              {tr('Add HTTPS Token')}
            </button>
          </div>
          <ul className="access-sources">
            {sources.map((s) => (
              <SourceRow key={s.id || s.type} source={s} workspace={workspace} />
            ))}
          </ul>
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
      </div>
    </main>
  )
}
