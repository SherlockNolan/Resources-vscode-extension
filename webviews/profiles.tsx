import React, { useEffect, useRef, useState } from 'react'
import type { ProfileSection as Section } from '../src/files/profiles'
import type { ProfileState, ManagedProfile } from '../src/files/profileManager'
import { tr } from '../src/i18n'
import { Button, Checkbox, icon, send, useMessages, persist, saved } from './common'
import { References, InventoryPage, ResourceSection } from './managedResources'
import { MenuItem, MoreMenu } from './menu'
import { environmentIcon } from './resourceControls'
import './profiles.css'

type Run = (type: string, args?: object) => void
function Locations({
  profile,
  inventory,
  section,
  run,
  collapsed,
  toggle,
}: {
  profile: ManagedProfile
  inventory: ProfileState['inventory']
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
  const hosts = new Map(inventory?.environments.map((e) => [e.host, e]))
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
    <ResourceSection
      section={section}
      title={title}
      count={items.length}
      collapsed={collapsed}
      toggle={toggle}
      tools={
        <Button
          name="add"
          title={roots ? tr('Add Folder…') : tr('Add Repository…')}
          click={() => run(roots ? 'addFolders' : 'addRepositories')}
        />
      }
    >
      {!items.length && (
        <p className="pmBlank">
          {roots
            ? tr('Add folders from any environment.')
            : tr('Add a repository or open it while this profile is active.')}
        </p>
      )}
      {[...groups].map(([host, rows]) => (
        <React.Fragment key={host}>
          {grouped && <h3>{hosts.get(host)?.name ?? (host || tr('Local'))}</h3>}
          <ul>
            {rows.map(({ key, name, path, host }, i) => {
              const env = hosts.get(host)
              const label = env?.name ?? (host || tr('Local'))
              const move = (from: string, to: string) => run('move', { section, key: from, target: to })
              const canDrop = drag && drag !== key && rows.some((row) => row.key === drag)
              return (
                <li
                  key={key}
                  draggable={rows.length > 1}
                  tabIndex={0}
                  className={'pmProject' + (target === key ? ' pmDrop' : '')}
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
                  <span
                    className="pmGrip"
                    title={rows.length > 1 ? tr('Drag to reorder or press Alt+Up/Down') : undefined}
                  >
                    {rows.length > 1 && icon('gripper')}
                  </span>
                  {icon(roots ? 'folder' : 'repo')}
                  <button
                    className="pmLocation"
                    onClick={() => run('location', { section, key, action: 'open' })}
                  >
                    <span>{name}</span>
                    <small>{path}</small>
                  </button>
                  {!grouped && (
                    <span className="pmHost" title={label}>
                      {icon(env ? environmentIcon(env) : host ? 'remote' : 'device-desktop')}
                      <span>{label}</span>
                    </span>
                  )}
                  <div className="pmReveal">
                    <Button
                      name="close"
                      title={tr('Remove {0} from profile', name)}
                      click={() => run('remove', { section, key })}
                    />
                  </div>
                </li>
              )
            })}
          </ul>
        </React.Fragment>
      ))}
    </ResourceSection>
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
    <section className="pmPreferences">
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
      <h2>{tr('Git Repositories')}</h2>
      {check('discover', 'Auto Discover Repositories')}
      <p>
        {tr(
          'Scan profile folders using Git settings. Saved repositories are listed separately. Only connected servers are scanned.',
        )}
      </p>
    </section>
  )
}
const views = ['resources', 'shortcuts', 'preferences'] as const
type View = (typeof views)[number]

function ProfileTabs({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  const labels = { resources: tr('Resources'), shortcuts: tr('Shortcuts'), preferences: tr('Preferences') }
  return (
    <div role="tablist" aria-label={tr('Profile')} className="pmTabs">
      {views.map((key, i) => (
        <button
          key={key}
          id={'pm-' + key}
          role="tab"
          aria-controls={'pm-pane-' + key}
          aria-selected={view === key}
          tabIndex={view === key ? 0 : -1}
          onClick={() => onChange(key)}
          onKeyDown={(e) => {
            const next =
              e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? views.length - 1
                  : e.key === 'ArrowRight'
                    ? (i + 1) % views.length
                    : e.key === 'ArrowLeft'
                      ? (i + views.length - 1) % views.length
                      : -1
            if (next < 0) return
            e.preventDefault()
            onChange(views[next])
            document.getElementById('pm-' + views[next])?.focus()
          }}
        >
          {labels[key]}
        </button>
      ))}
    </div>
  )
}

function SidebarDivider({ resize }: { resize: (width?: number) => void }) {
  const grip = useRef<HTMLDivElement>(null)
  const offset = useRef(0)
  const maxWidth = () => Math.min(560, Math.floor(window.innerWidth * 0.48))
  const clamp = (width: number) => Math.round(Math.max(180, Math.min(maxWidth(), width)))
  useEffect(() => {
    const el = grip.current!
    const nav = el.previousElementSibling!
    const sync = () => {
      el.setAttribute('aria-valuenow', String(Math.round(nav.getBoundingClientRect().width)))
      el.setAttribute('aria-valuemax', String(maxWidth()))
    }
    const observer = new ResizeObserver(sync)
    observer.observe(nav)
    window.addEventListener('resize', sync)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', sync)
    }
  }, [])
  return (
    <div
      className="pmDivider"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={tr('Workspace Profiles')}
      aria-valuemin={180}
      ref={grip}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        const el = e.currentTarget
        offset.current = e.clientX - el.previousElementSibling!.getBoundingClientRect().width
        el.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const el = e.currentTarget
        // Resize the grid directly, without rendering the full environment list on every pixel.
        if (el.hasPointerCapture(e.pointerId))
          el.parentElement!.style.setProperty('--pm-custom-width', clamp(e.clientX - offset.current) + 'px')
      }}
      onLostPointerCapture={(e) => {
        const width = parseInt(e.currentTarget.parentElement!.style.getPropertyValue('--pm-custom-width'))
        if (Number.isFinite(width)) resize(width)
      }}
      onDoubleClick={() => resize()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') resize()
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          const width = e.currentTarget.previousElementSibling!.getBoundingClientRect().width
          resize(clamp(width + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 32 : 8)))
        } else return
        e.preventDefault()
      }}
    />
  )
}

export function ProfileManager() {
  const body = useRef<HTMLDivElement>(null)
  const [data, setData] = useState<ProfileState>()
  const [selected, choose] = useState<string | undefined>(saved.profile)
  const [inventory, setInventory] = useState(false)
  const [view, setView] = useState<View>('resources')
  const [busy, setBusy] = useState(false)
  const [sidebarWidth, resize] = useState<number | undefined>(saved.sidebarWidth)
  const [folds, setFolds] = useState<Record<string, Section[]>>({})
  const [closed, setClosed] = useState<string[]>(saved.catalogClosed ?? [])
  const listClosed = closed.includes('profiles')
  const toggleCatalog = (key: string) =>
    setClosed((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  useEffect(() => {
    persist({ profile: selected, catalogClosed: closed, sidebarWidth })
  }, [selected, closed, sidebarWidth])
  useMessages((m) => {
    if (m.type === 'showEnvironments') return setInventory(true)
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
      send(type, type === 'addToProfile' ? args : { id: p.id, ...args })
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
    return (
      <Locations
        profile={p}
        inventory={data.inventory}
        section={section}
        run={run}
        collapsed={collapsed}
        toggle={toggle}
      />
    )
  }
  const switchPage = (id: string) => {
    setInventory(!id)
    if (id) choose(id)
  }
  const addProfile = () => {
    setInventory(false)
    if (listClosed) toggleCatalog('profiles')
    setView('resources')
    run('new')
  }
  return (
    <main
      className="pm"
      style={sidebarWidth ? ({ '--pm-custom-width': sidebarWidth + 'px' } as React.CSSProperties) : undefined}
      aria-busy={busy}
      data-layout={data.appearance?.modern ? (data.appearance.compact ? 'compact' : 'modern') : 'classic'}
      data-uppercase={data.appearance?.uppercase ?? true}
    >
      <nav aria-label={tr('Workspace Profiles')}>
        {data.inventory && (
          <div className="pmCatalog">
            <button aria-pressed={inventory} onClick={() => switchPage('')}>
              {icon('server-environment')}
              <span className="grow">{tr('All Environments')}</span>
            </button>
          </div>
        )}
        <div className="pmNavTitle">
          <h2 className="pmSectionTitle">
            <button
              aria-expanded={!listClosed}
              aria-controls="pmProfiles"
              onClick={() => toggleCatalog('profiles')}
            >
              {icon('chevron-right')}
              <span>{tr('Workspace Profiles')}</span>
            </button>
          </h2>
          <select
            aria-label={tr('Workspace Profiles')}
            value={inventory ? '' : p.id}
            onChange={(e) => switchPage(e.target.value)}
          >
            {data.inventory && <option value="">{tr('All Environments')}</option>}
            <optgroup label={tr('Workspace Profiles')}>
              {data.profiles.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                  {item.id === data.opened ? ' ✓' : ''}
                </option>
              ))}
            </optgroup>
          </select>
          <Button name="add" title={tr('New Profile')} disabled={busy} click={addProfile} />
        </div>
        <div className="pmList" id="pmProfiles" hidden={listClosed}>
          {data.profiles.map((item) => (
            <button
              key={item.id}
              aria-pressed={!inventory && item.id === p.id}
              onClick={() => switchPage(item.id)}
              title={item.name}
            >
              {icon('folder-library')}
              <span className="grow">{item.name}</span>
              {data.opened === item.id && (
                <span className="pmCurrent" aria-label={tr('Active')} title={tr('Active')}>
                  {icon('check')}
                </span>
              )}
            </button>
          ))}
        </div>
        {data.inventory && (
          <div className="pmNavFooter">
            <Button
              name="account"
              label={tr('Git Accounts')}
              title={tr('Git Accounts')}
              click={() => run('accounts')}
            />
            <Button
              name="settings-gear"
              label={tr('Settings')}
              title={tr('Settings')}
              click={() => run('settings')}
            />
          </div>
        )}
      </nav>
      <SidebarDivider resize={resize} />
      <div ref={body} className="pmBody" key={inventory ? 'catalog' : p.id}>
        {inventory && data.inventory ? (
          <InventoryPage run={run} inventory={data.inventory} closed={closed} toggle={toggleCatalog} />
        ) : (
          <div className="pmContent">
            <div className="pmTop">
              <header className="pmHeading">
                <h1 title={p.name}>{p.name}</h1>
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
                <MoreMenu title={tr('Profile Actions')}>
                  <MenuItem label={tr('Rename Workspace Profile')} run={() => run('rename')} />
                  <MenuItem label={tr('Duplicate Profile')} run={() => run('copy')} />
                  <hr />
                  <MenuItem
                    label={tr('Delete Profile')}
                    disabled={data.profiles.length <= 1}
                    run={() => run('delete')}
                  />
                </MoreMenu>
              </header>
              <ProfileTabs
                view={view}
                onChange={(next) => {
                  setView(next)
                  body.current?.scrollTo({ top: 0 })
                }}
              />
            </div>
            {views.map((key) => (
              <div
                key={key}
                hidden={key !== view}
                role="tabpanel"
                id={'pm-pane-' + key}
                aria-labelledby={'pm-' + key}
              >
                {key === 'resources' ? (
                  <>
                    {locations('environments')}
                    {locations('roots')}
                    {locations('repositories')}
                  </>
                ) : key === 'shortcuts' ? (
                  <>
                    {locations('tunnels')}
                    {locations('snippets')}
                    {locations('searches')}
                  </>
                ) : (
                  <Preferences profile={p} run={run} />
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </main>
  )
}
