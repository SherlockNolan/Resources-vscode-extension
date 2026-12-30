import React, { useState } from 'react'
import { tr } from '../src/i18n'
import type { Reference } from '../src/files/profiles'
import type { Inventory, ManagedProfile, ProfileState } from '../src/files/profileManager'
import type { HostInfo } from '../src/types'
import { icon, Button } from './common'
import { environmentIcon, groups } from './resourceControls'

type Run = (type: string, args?: object) => void
type Props = { inventory: Inventory; p: ManagedProfile; run: Run }
const names = {
  environments: 'Environments',
  tunnels: 'Port Forwards',
  snippets: 'Command Snippets',
  searches: 'Saved Searches',
}
const icons = { tunnels: 'radio-tower', snippets: 'terminal', searches: 'search' }

function EnvironmentRow({
  h,
  p,
  run,
  details,
}: Omit<Props, 'inventory'> & { h: HostInfo; details?: () => void }) {
  const host = h.host
  const explicit = p.environments?.includes(host)
  const linked = p.linked?.includes(host)
  const invoke = (action: string) => run('reference', { section: 'environments', key: host, action })
  const active = h.local || h.status === 'Connected'
  const label = h.name ?? host
  const description = [
    h.workspace
      ? 'VS Code'
      : h.local
        ? tr('Local')
        : h.kind === 'wsl'
          ? 'WSL'
          : h.kind === 'docker'
            ? 'Docker'
            : 'SSH',
    h.missing ? tr('Unavailable') : h.local ? tr('Available') : tr(h.status),
    h.monitoring ? (h.paused ? tr('Paused') : tr('Monitoring')) : '',
    !details && linked && !explicit ? tr('Linked automatically') : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <li className="pmEnvironment">
      <button
        className="pmEnvName"
        title={host || label}
        disabled={h.missing}
        onClick={() => (details ? details() : invoke('files'))}
      >
        {icon(environmentIcon(h))}
        <span className="pmLocation">
          <span>{label}</span>
          <small>{description}</small>
        </span>
      </button>
      <div className="row pmTools">
        {!h.missing && (
          <>
            {active ? (
              <>
                <Button name="folder-opened" title={tr('Browse Files')} click={() => invoke('files')} />
                <Button name="pulse" title={tr('Monitor')} click={() => invoke('monitor')} />
                <Button name="terminal" title={tr('Open Terminal')} click={() => invoke('terminal')} />
              </>
            ) : (
              <Button
                name="plug"
                title={tr('Connect')}
                disabled={h.status === 'Connecting'}
                click={() => invoke('connect')}
              />
            )}
            <Button
              name={h.favorite ? 'star-full' : 'star-empty'}
              title={h.favorite ? tr('Remove from Favorites') : tr('Add to Favorites')}
              click={() => invoke('favorite')}
            />
          </>
        )}
        {explicit ? (
          <Button name="close" title={tr('Remove {0} from profile', label)} click={() => invoke('remove')} />
        ) : (
          !h.missing && (
            <Button
              name={linked ? 'pin' : 'add'}
              title={linked ? tr('Keep in profile independently') : tr('Add to {0}', p.name)}
              click={() => invoke('add')}
            />
          )
        )}
        {details && <Button name="chevron-right" title={tr('View environment')} click={details} />}
      </div>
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
            <li key={key}>
              {icon(icons[section])}
              <span className="pmLocation">
                <span>{item?.name ?? tr('Unavailable')}</span>
                <small>{item?.detail}</small>
              </span>
              {item && <Button name="go-to-file" title={tr('Open')} click={() => action('open', key)} />}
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
            </li>
          )
        })
  return (
    <section aria-label={title}>
      <header className="row">
        <h2 className="pmSectionTitle">
          <button aria-expanded={!collapsed} aria-controls={section} onClick={toggle}>
            {icon('chevron-right')}
            <span>{title}</span>
            <span className="pmCount">{rows.length}</span>
          </button>
        </h2>
        <Button name="add" label={tr('Add')} title={tr('Add to {0}', p.name)} click={() => action('pick')} />
      </header>
      <div className="pmPanel" id={section} inert={collapsed}>
        <div>
          {rows.length ? <ul>{rows}</ul> : <p className="pmBlank">{tr('No items in this profile.')}</p>}
        </div>
      </div>
    </section>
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
      [x.host, x.name, x.kind, x.owner].join(' ').toLowerCase().includes(filter.toLowerCase().trim()),
    ),
  )
  return (
    <div className="pmContent pmInventory">
      <header className="pmHeading">
        {current && <Button name="arrow-left" title={tr('All Resources')} click={() => show(undefined)} />}
        <h1>{current?.name ?? tr('All Resources')}</h1>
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
        <section>
          <ul>
            <EnvironmentRow h={current} p={p} run={run} />
          </ul>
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
                        <li key={x.key}>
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
                  <p className="pmBlank">{tr('No known items. Browse this environment to find more.')}</p>
                )}
              </section>
            )
          })}
        </section>
      ) : (
        <>
          <div className="pmFind row">
            <input
              className="grow"
              placeholder={tr('Filter environments…')}
              aria-label={tr('Find environment')}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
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
