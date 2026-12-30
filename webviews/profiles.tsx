import React, { useState } from 'react'
import type { ProfileSection as Section } from '../src/files/profiles'
import type { ProfileState, ManagedProfile } from '../src/files/profileManager'
import { tr } from '../src/i18n'
import { Button, Checkbox, icon, send, useMessages, persist, saved } from './common'
import { References, InventoryPage } from './managedResources'
import './profiles.css'

type Run = (type: string, args?: object) => void
function Locations({
  profile,
  section,
  run,
  collapsed,
  toggle,
}: {
  profile: ManagedProfile
  section: 'roots' | 'repositories'
  run: Run
  collapsed: boolean
  toggle: () => void
}) {
  const roots = section === 'roots'
  const items = profile[section]
  const [drag, dragging] = useState<string>()
  const [target, over] = useState<string>()
  const title = roots ? tr('Folders') : tr('Saved Git Repositories')
  const grouped = roots && profile.grouped
  const groups = new Map<string, typeof items>()
  for (const entry of items) {
    const group = grouped ? entry.host : ''
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)!.push(entry)
  }
  const end = () => {
    dragging(undefined)
    over(undefined)
  }
  return (
    <section aria-label={title}>
      <header className="row">
        <h2 className="pmSectionTitle">
          <button aria-expanded={!collapsed} aria-controls={section} onClick={toggle}>
            {icon('chevron-right')}
            <span>{title}</span>
            <span className="pmCount">{items.length}</span>
          </button>
        </h2>
        <Button
          name="add"
          title={roots ? tr('Add Folder…') : tr('Add Repository…')}
          label={tr('Add')}
          click={() => run(roots ? 'addFolders' : 'addRepositories')}
        />
      </header>
      <div id={section} className="pmPanel" inert={collapsed}>
        <div>
          {!items.length && (
            <p className="pmBlank">
              {roots
                ? tr('Add local or SSH folders to this profile.')
                : tr('Add a repository or open it while this profile is active.')}
            </p>
          )}
          {[...groups].map(([host, rows]) => (
            <React.Fragment key={host}>
              {grouped && <h3>{host || tr('Local')}</h3>}
              <ul>
                {rows.map(({ key, name, path, host }, i) => {
                  const move = (from: string, to: string) => run('move', { section, key: from, target: to })
                  const canDrop = drag && drag !== key && rows.some((row) => row.key === drag)
                  return (
                    <li
                      key={key}
                      draggable={rows.length > 1}
                      tabIndex={0}
                      className={target === key ? 'pmDrop' : ''}
                      title={path}
                      onDragStart={(e) => {
                        dragging(key)
                        e.dataTransfer.setData('text/plain', path)
                        e.dataTransfer.effectAllowed = 'move'
                      }}
                      onDragOver={(e) => {
                        if (canDrop) {
                          e.preventDefault()
                          over(key)
                        }
                      }}
                      onDragEnd={end}
                      onDrop={(e) => {
                        e.preventDefault()
                        if (canDrop) move(drag, key)
                        end()
                      }}
                      onKeyDown={(e) => {
                        if (!e.altKey || !['ArrowDown', 'ArrowUp'].includes(e.key)) return
                        e.preventDefault()
                        const next = rows[i + (e.key === 'ArrowUp' ? -1 : 1)]
                        if (next) move(key, next.key)
                      }}
                    >
                      <span className="pmGrip" title={tr('Drag to reorder or press Alt+Up/Down')}>
                        {rows.length > 1 && icon('gripper')}
                      </span>
                      {icon(roots ? 'folder' : 'repo')}
                      <div className="pmLocation">
                        <div>{name}</div>
                        <small>{path}</small>
                      </div>
                      {!grouped && (
                        <span className="pmHost" title={host || tr('Local')}>
                          {icon(host ? 'remote' : 'device-desktop')}
                          <span>{host || tr('Local')}</span>
                        </span>
                      )}
                      <Button
                        name="go-to-file"
                        title={tr('Open')}
                        click={() => run('location', { section, key, action: 'open' })}
                      />
                      <Button
                        name="close"
                        title={tr('Remove {0} from profile', name)}
                        click={() => run('remove', { section, key })}
                      />
                    </li>
                  )
                })}
              </ul>
            </React.Fragment>
          ))}
        </div>
      </div>
    </section>
  )
}
function Preferences({ profile: p, run }: { profile: ManagedProfile; run: Run }) {
  const option = (field: string, value: string | boolean) => run('preference', { field, value })
  const check = (field: 'grouped' | 'prefix' | 'discover' | 'descending', label: string) => (
    <label className="row">
      <Checkbox checked={p[field] ?? true} onChange={(e) => option(field, e.target.checked)} />
      {tr(label)}
    </label>
  )
  const select = (field: 'order' | 'field', label: string, options: Record<string, string>) => (
    <label className="pmSelect">
      {tr(label)}
      <select value={p[field]} onChange={(e) => option(field, e.target.value)}>
        {Object.entries(options).map(([value, name]) => (
          <option key={value} value={value}>
            {tr(name)}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <section>
      <header>
        <h2>{tr('Preferences')}</h2>
      </header>
      <div className="pmSettings">
        <div>
          {select('order', 'Project Order', {
            manual: 'Manual Order',
            name: 'Name',
            recent: 'Recently Visited',
            frequent: 'Most Visited',
          })}
          {check('grouped', 'Group by Server')}
          {!p.grouped && check('prefix', 'Show Server as Prefix')}
        </div>
        <div>
          {select('field', 'Folder Contents', {
            name: 'Name',
            mtime: 'Date Modified',
            type: 'Type',
            size: 'Size',
          })}
          {check('descending', 'Descending')}
        </div>
      </div>
      {check('discover', 'Auto Discover Repositories')}
      <p>
        {tr(
          'Scan profile folders using Git settings. Saved repositories are listed separately. Only connected servers are scanned.',
        )}
      </p>
    </section>
  )
}
export function ProfileManager() {
  const [data, setData] = useState<ProfileState>()
  const [selected, select] = useState<string | undefined>(saved.profile)
  const [inventory, setInventory] = useState(false)
  const [busy, setBusy] = useState(false)
  const [folds, setFolds] = useState<Record<string, Section[]>>({})
  const choose = (id: string) => {
    select(id)
    persist({ profile: id })
  }
  useMessages((m) => {
    if (m.type !== 'profiles') return
    setBusy(false)
    setData(m)
    if (m.selection) choose(m.selection)
    else if (!m.profiles.some((p: ManagedProfile) => p.id === selected)) choose(m.opened || m.last)
  })
  const p = data?.profiles.find((x) => x.id === selected) ?? data?.profiles[0]
  if (!data || !p) return null
  const run: Run = (type, args = {}) => {
    if (!busy) {
      setBusy(true)
      send(type, { id: p.id, ...args })
    }
  }
  const active = p.id === data.opened
  const folded = folds[p.id] ?? p.collapsed ?? []
  const locations = (section: Section) => {
    const collapsed = folded.includes(section)
    const toggle = () => {
      const next = collapsed ? folded.filter((s) => s !== section) : [...folded, section]
      setFolds({ ...folds, [p.id]: next })
      send('collapse', { id: p.id, section, collapsed: !collapsed })
    }
    if (section !== 'roots' && section !== 'repositories') {
      return (
        data.inventory && (
          <References
            p={p}
            inventory={data.inventory}
            section={section}
            run={run}
            collapsed={collapsed}
            toggle={toggle}
          />
        )
      )
    }
    return <Locations profile={p} section={section} run={run} collapsed={collapsed} toggle={toggle} />
  }
  return (
    <main className="pm" aria-busy={busy}>
      <nav aria-label={tr('Workspace Profiles')}>
        <h2>{tr('Workspace Profiles')}</h2>
        <button
          className="primary"
          disabled={busy}
          onClick={() => {
            setInventory(false)
            run('new')
          }}
        >
          {tr('New Profile')}
        </button>
        <div className="pmList">
          {data.profiles.map((item) => (
            <button
              key={item.id}
              aria-pressed={!inventory && item.id === p.id}
              onClick={() => {
                setInventory(false)
                choose(item.id)
              }}
              title={item.name}
            >
              {icon('folder-library')}
              <span className="grow">{item.name}</span>
              {data.opened === item.id && (
                <span aria-label={tr('Active')} title={tr('Active')}>
                  {icon('check')}
                </span>
              )}
            </button>
          ))}
        </div>
        {data.inventory && (
          <div className="pmList pmCatalog">
            <button aria-pressed={inventory} onClick={() => setInventory(true)}>
              {icon('server-environment')}
              <span>{tr('All Resources')}</span>
            </button>
            <button onClick={() => run('accounts')}>
              {icon('account')}
              <span>{tr('Accounts and Access')}</span>
            </button>
            <button onClick={() => run('settings')}>
              {icon('settings-gear')}
              <span>{tr('Settings')}</span>
            </button>
          </div>
        )}
      </nav>
      <div className="pmBody" key={inventory ? 'catalog' : p.id}>
        {inventory && data.inventory ? (
          <InventoryPage
            p={p}
            run={run}
            inventory={data.inventory}
            profiles={data.profiles}
            select={choose}
          />
        ) : (
          <div className="pmContent">
            <header className="pmHeading">
              <h1 title={p.name}>{p.name}</h1>
              <Button name="edit" title={tr('Rename Workspace Profile')} click={() => run('rename')} />
              <Button name="copy" title={tr('Duplicate Profile')} click={() => run('copy')} />
              <Button
                name="trash"
                title={tr('Delete Profile')}
                disabled={data.profiles.length <= 1}
                click={() => run('delete')}
              />
              {active ? (
                <span className="pmActive">
                  {icon('check')}
                  {tr('Active')}
                </span>
              ) : (
                <button className="primary" disabled={busy} onClick={() => run('select')}>
                  {tr('Switch to Profile')}
                </button>
              )}
            </header>
            {locations('environments')}
            {locations('roots')}
            {locations('repositories')}
            {locations('tunnels')}
            {locations('snippets')}
            {locations('searches')}
            <Preferences profile={p} run={run} />
          </div>
        )}
      </div>
    </main>
  )
}
