import React, { useState } from 'react'
import { tr } from '../src/i18n'
import type { Reference } from '../src/files/profiles'
import type { Inventory, ManagedProfile, ProfileState } from '../src/files/profileManager'
import type { HostInfo } from '../src/types'
import { icon, Button } from './common'
import { MenuItem, MoreMenu } from './menu'
import { environmentIcon, groups } from './resourceControls'

type Run = (type: string, args?: object) => void
type Props = { inventory: Inventory; p: ManagedProfile; run: Run }
const names = {
  environments: 'Environments',
  tunnels: 'Port Forwards',
  snippets: 'Command Snippets',
  searches: 'Saved Searches',
}
const emptyHints = {
  environments: 'Add an environment or link one by adding a folder or repository.',
  tunnels: 'Add a saved port forward for this profile.',
  snippets: 'Add commands you use often in this profile.',
  searches: 'Add a saved search to reuse its filters and folders.',
}
const icons = { tunnels: 'radio-tower', snippets: 'terminal', searches: 'search' }

export function ResourceSection({
  section,
  title,
  count,
  collapsed,
  toggle,
  action,
  add,
  children,
}: {
  section: string
  title: string
  count: number
  collapsed: boolean
  toggle: () => void
  action: string
  add: () => void
  children: React.ReactNode
}) {
  return (
    <section aria-label={title}>
      <header>
        <h2 className="pmSectionTitle">
          <button aria-expanded={!collapsed} aria-controls={section} onClick={toggle}>
            {icon('chevron-right')}
            <span>{title}</span>
            <span className="pmCount">{count}</span>
          </button>
        </h2>
        <Button name="add" label={tr('Add')} title={action} click={add} />
      </header>
      <div className="pmPanel" id={section} inert={collapsed}>
        <div>{children}</div>
      </div>
    </section>
  )
}

function EnvironmentRow({
  h,
  p,
  run,
  details,
  summary,
}: Omit<Props, 'inventory'> & { h: HostInfo; details?: () => void; summary?: boolean }) {
  const host = h.host
  const explicit = p.environments?.includes(host)
  const linked = p.linked?.includes(host) && !explicit
  const invoke = (action: string) => run('reference', { section: 'environments', key: host, action })
  const active = !h.missing && (h.local || h.status === 'Connected')
  const label = h.name ?? (host || tr('Local'))
  const kind = h.workspace
    ? 'VS Code'
    : h.local
      ? tr('Local')
      : h.kind === 'wsl'
        ? 'WSL'
        : h.kind === 'docker'
          ? 'Docker'
          : 'SSH'
  const status = h.missing ? tr('Unavailable') : h.local ? tr('Available') : tr(h.status)
  const linking = linked ? tr('Keep in profile independently') : tr('Add to {0}', p.name)
  const favorite = h.favorite ? tr('Remove from Favorites') : tr('Add to Favorites')
  const extras = [
    ...(h.missing
      ? []
      : [{ name: h.favorite ? 'star-full' : 'star-empty', title: favorite, action: 'favorite' }]),
    ...(explicit
      ? [{ name: 'close', title: tr('Remove {0} from profile', label), action: 'remove' }]
      : h.missing
        ? []
        : [{ name: linked ? 'pin' : 'add', title: linking, action: 'add' }]),
  ]
  const actions = h.missing
    ? []
    : active
      ? [
          { name: 'folder-opened', title: tr('Browse Files'), action: 'files' },
          { name: 'pulse', title: tr('Monitor'), action: 'monitor' },
          { name: 'terminal', title: tr('Open Terminal'), action: 'terminal' },
        ]
      : [{ name: 'plug', title: tr('Connect'), action: 'connect' }]
  const connecting = h.status === 'Connecting'
  const tools = [...actions, ...extras]
  const state = (
    <span className="pmStatus">
      <span className={'pmState' + (active ? ' online' : connecting ? ' connecting' : '')}>{status}</span>
      {h.monitoring && (
        <span className="pmSignal" title={h.paused ? tr('Paused') : tr('Monitoring')}>
          {icon(h.paused ? 'debug-pause' : 'pulse')}
          <span>{h.paused ? tr('Paused') : tr('Monitoring')}</span>
        </span>
      )}
    </span>
  )
  const meta = (
    <>
      {(summary || (!h.local && (!details || h.favorite || h.outside))) && (
        <span className="pmKind">{kind}</span>
      )}
      {linked && (
        <span className="pmMarker" title={tr('Linked automatically')} aria-label={tr('Linked automatically')}>
          {icon('link')}
        </span>
      )}
      {h.favorite && (
        <span className="pmMarker" title={tr('Favorites')} aria-label={tr('Favorites')}>
          {icon('star-full')}
        </span>
      )}
    </>
  )
  return (
    <li className={'pmEnvironment' + (summary ? ' pmSummary' : '')}>
      {summary ? (
        <div className="pmSummaryInfo">
          {icon(environmentIcon(h))}
          {meta}
          {state}
        </div>
      ) : (
        <button
          className="pmEnvName"
          title={host || label}
          disabled={h.missing}
          onClick={() => (details ? details() : invoke('files'))}
        >
          {icon(environmentIcon(h))}
          <span className="pmIdentity">
            <span className="pmName">{label}</span>
            {meta}
          </span>
          {state}
        </button>
      )}
      {tools.length > 0 && (
        <div className="pmTools">
          <div className="pmInline">
            {(summary ? tools : actions).map(({ name, title, action }) => (
              <Button
                key={action}
                name={name}
                title={title}
                disabled={connecting && action === 'connect'}
                click={() => invoke(action)}
              />
            ))}
          </div>
          <div className="pmMore">
            <MoreMenu title={tr('Actions for {0}', label)}>
              {tools.map(({ title, action }, i) => (
                <React.Fragment key={action}>
                  {!!i && i === actions.length && <hr />}
                  <MenuItem
                    label={title}
                    disabled={connecting && action === 'connect'}
                    run={() => invoke(action)}
                  />
                </React.Fragment>
              ))}
            </MoreMenu>
          </div>
        </div>
      )}
      {details && <Button name="chevron-right" title={tr('View environment')} click={details} />}
    </li>
  )
}

export function References({
  section,
  inventory,
  p,
  run,
  collapsed,
  toggle,
}: Props & { section: Reference; collapsed: boolean; toggle: () => void }) {
  const title = tr(names[section])
  const action = (action: string, key?: string) => run('reference', { section, action, key })
  const rows =
    section === 'environments'
      ? [...new Set([...(p.environments ?? []), ...(p.linked ?? [])])].map((host) => {
          const h: HostInfo = inventory.environments.find((e) => e.host === host) ?? {
            host,
            status: 'Disconnected',
            missing: true,
          }
          return <EnvironmentRow h={h} key={host} p={p} run={run} />
        })
      : (p[section] ?? []).map((key) => {
          const item = inventory[section].find((x) => x.key === key)
          return (
            <li key={key} className="pmAsset">
              {icon(icons[section])}
              <button className="pmLocation" disabled={!item} onClick={() => action('open', key)}>
                <span>{item?.name ?? tr('Unavailable')}</span>
                <small>{item?.detail}</small>
              </button>
              <div className="pmReveal">
                {section === 'searches' && item && (
                  <Button
                    name="trash"
                    title={tr('Delete from all profiles?')}
                    click={() => action('delete', key)}
                  />
                )}
                <Button
                  name="close"
                  title={tr('Remove {0} from profile', item?.name ?? '')}
                  click={() => action('remove', key)}
                />
              </div>
            </li>
          )
        })
  return (
    <ResourceSection
      section={section}
      title={title}
      count={rows.length}
      collapsed={collapsed}
      toggle={toggle}
      action={tr('Add to {0}', p.name)}
      add={() => action('pick')}
    >
      {rows.length ? <ul>{rows}</ul> : <p className="pmBlank">{tr(emptyHints[section])}</p>}
    </ResourceSection>
  )
}

export function InventoryPage({
  inventory,
  p,
  run,
  profiles,
  select,
}: Props & { profiles: ProfileState['profiles']; select: (id: string) => void }) {
  const [filter, setFilter] = useState('')
  const [selected, show] = useState<string>()
  const current = inventory.environments.find((x) => x.host === selected)
  const visible = groups(
    inventory.environments.filter((x) =>
      [x.host, x.name, x.kind ?? (x.local ? 'local' : 'ssh'), x.owner]
        .join(' ')
        .toLowerCase()
        .includes(filter.toLowerCase().trim()),
    ),
  )
  return (
    <div className="pmContent pmInventory">
      <div className="pmTop">
        <header className="pmHeading">
          <div className="pmTitle">
            {current && (
              <Button name="arrow-left" title={tr('All Resources')} click={() => show(undefined)} />
            )}
            <h1 title={current?.name ?? current?.host}>
              {current?.name ?? current?.host ?? tr('All Resources')}
            </h1>
          </div>
          <div className="pmTarget">
            <label htmlFor="pmTarget">{tr('Profile')}</label>
            <select id="pmTarget" value={p.id} onChange={(e) => select(e.target.value)}>
              {profiles.map((x) => (
                <option value={x.id} key={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </div>
        </header>
        {current ? (
          <ul className="pmDetail">
            <EnvironmentRow h={current} p={p} run={run} summary />
          </ul>
        ) : (
          <div className="pmFind">
            <div className="pmFilter">
              {icon('search')}
              <input
                placeholder={tr('Filter environments…')}
                aria-label={tr('Find environment')}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setFilter('')
                }}
              />
              {!!filter && <Button name="close" title={tr('Clear')} click={() => setFilter('')} />}
            </div>
            {inventory.canWSL && (
              <Button
                name="terminal-linux"
                title={tr('Select a WSL distribution')}
                label="WSL"
                click={() => run('discover', { kind: 'wsl' })}
              />
            )}
            <Button
              name="server-environment"
              title={tr('Select a running container')}
              label="Docker"
              click={() => run('discover', { kind: 'docker' })}
            />
          </div>
        )}
      </div>
      {current ? (
        <>
          {(['roots', 'repositories', 'tunnels'] as const).map((section) => {
            const rows = inventory[section].filter((x) => x.host === current.host)
            const title =
              section === 'roots'
                ? tr('Known Folders')
                : section === 'repositories'
                  ? tr('Known Repositories')
                  : tr('Port Forwards')
            return (
              <section key={section}>
                <header>
                  <h2>{title}</h2>
                  <span className="pmCount">{rows.length}</span>
                  {section === 'repositories' && (current.local || current.status === 'Connected') && (
                    <Button
                      name="search"
                      title={tr('Scan a Folder for Repositories…')}
                      label={tr('Scan Folder…')}
                      click={() =>
                        run('reference', { section: 'environments', action: 'scan', key: current.host })
                      }
                    />
                  )}
                </header>
                {rows.length ? (
                  <ul>
                    {rows.map((x) => {
                      const member =
                        section === 'tunnels'
                          ? p.tunnels?.includes(x.key)
                          : p[section].some((entry) => entry.key === x.key)
                      const invoke = (action: string) =>
                        run(section === 'tunnels' ? 'reference' : 'location', { section, key: x.key, action })
                      return (
                        <li key={x.key} className="pmAsset">
                          {icon(
                            section === 'roots'
                              ? 'folder'
                              : section === 'repositories'
                                ? 'repo'
                                : 'radio-tower',
                          )}
                          <span className="pmLocation">
                            <span>{x.name}</span>
                            <small>{'path' in x ? x.path : x.detail}</small>
                          </span>
                          {section !== 'tunnels' && (
                            <Button name="go-to-file" title={tr('Open')} click={() => invoke('open')} />
                          )}
                          <Button
                            name={member ? 'check' : 'add'}
                            disabled={member}
                            title={member ? tr('Already in profile') : tr('Add to {0}', p.name)}
                            click={() => invoke('add')}
                          />
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <p className="pmBlank">
                    {section === 'tunnels'
                      ? tr('No saved port forwards for this environment.')
                      : tr('No known items. Browse this environment to find more.')}
                  </p>
                )}
              </section>
            )
          })}
        </>
      ) : (
        <>
          {visible.map((group) => (
            <section key={group.kind}>
              <header>
                <h2>{group.title}</h2>
                <span className="pmCount">{group.rows.length}</span>
              </header>
              <ul>
                {group.rows.map((h) => (
                  <EnvironmentRow key={h.host} h={h} p={p} run={run} details={() => show(h.host)} />
                ))}
              </ul>
            </section>
          ))}
          {!visible.length && <p className="pmBlank">{tr('No matching environments.')}</p>}
        </>
      )}
    </div>
  )
}
