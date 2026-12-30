import { tr, displayLanguage } from '../src/i18n'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { groups, scopeLabel } from './resourceControls'
import { resourceScopes, type ResourceScope } from '../src/types'
import { AddressInput } from './address'
import { useFileSelectionBox } from './fileSelection'
import { defaultNavWidth, FileNavigation, type NavLayout } from './fileNavigation'
import { atPointer, Menu, MenuItem, type MenuTarget } from './menu'
import { Button, icon, persist, saved, send, size, useMessages } from './common'
import {
  keyOf,
  type Location,
  type Entry,
  type Action,
  type FilePage,
  type FolderRow,
  type QuickAccess,
  type HostInfo,
  type SearchOptions,
} from '../src/types'

const buttons: Partial<Record<Action, [string, string]>> = {
  newFile: ['new-file', 'New File'],
  newFolder: ['new-folder', 'New Folder'],
  cut: ['scissors', 'Cut'],
  copy: ['copy', 'Copy'],
  paste: ['clippy', 'Paste'],
  upload: ['cloud-upload', 'Upload'],
  download: ['cloud-download', 'Download to Local'],
  rename: ['edit', 'Rename'],
  delete: ['trash', 'Delete'],
  copyPath: ['link', 'Copy Path'],
  pin: ['star-empty', 'Add Favorite'],
  unpin: ['star-full', 'Remove Favorite'],
  explore: ['multiple-windows', 'Open in New Tab'],
  terminal: ['terminal', 'Open Terminal Here'],
  properties: ['info', 'Properties and Permissions'],
  open: ['go-to-file', 'Open'],
}
const selectionKey = (item: Entry) => keyOf(item) + (item.line ? '#' + item.line : '')
const fileActions: Action[][] = [
  ['open', 'explore'],
  ['newFile', 'newFolder'],
  ['copy', 'cut', 'paste', 'rename', 'copyPath'],
  ['upload', 'download'],
  ['pin', 'terminal', 'properties'],
  ['delete'],
]
const shortcuts: Partial<Record<Action, string>> = {
  open: 'Enter',
  explore: 'Ctrl+Enter',
  newFolder: 'Ctrl+Shift+N',
  copy: 'Ctrl+C',
  cut: 'Ctrl+X',
  paste: 'Ctrl+V',
  rename: 'F2',
  delete: 'Delete',
}
const iconName = (item: Entry) =>
  item.link
    ? 'file-symlink-file'
    : item.directory
      ? 'folder'
      : /\.(png|gif|jpg|svg|webp|jpeg)$/i.test(item.name)
        ? 'file-media'
        : /\.(py|rs|tsx?|jsx?|css|html|cpp|java|sh)$/i.test(item.name)
          ? 'file-code'
          : /\.(json|jsonc|yaml|toml)$/i.test(item.name)
            ? 'json'
            : /\.(zip|7z|tar|gz|xz)$/i.test(item.name)
              ? 'file-zip'
              : 'file'
const kind = (item: Entry) =>
  item.link
    ? tr('Link')
    : item.directory
      ? tr('Folder')
      : item.name.includes('.')
        ? item.name.split('.').pop()?.toUpperCase() || tr('File')
        : tr('File')
function crumbs(folder: Location) {
  const sep = folder.host || folder.path.startsWith('/') ? '/' : '\\'
  const parts = folder.path.split(sep).filter(Boolean)
  const unc = sep === '\\' && folder.path.startsWith('\\\\')
  const base =
    sep === '/' ? '/' : unc ? '\\\\' + parts.splice(0, 2).join('\\') + '\\' : (parts.shift() || '') + '\\'
  const list = [{ label: base, path: base }]
  for (const part of parts) {
    const prev = list[list.length - 1].path
    list.push({ label: part, path: prev + (prev.endsWith(sep) ? '' : sep) + part })
  }
  return list
}
type Sort = 'name' | 'size' | 'mtime' | 'type'
const searchToggles = [
  ['caseSensitive', 'case-sensitive', 'Match Case', 'c'],
  ['wholeWord', 'whole-word', 'Match Whole Word', 'w'],
  ['regex', 'regex', 'Use Regular Expression', 'r'],
] as const
function invalidPattern(text: string, regex: boolean) {
  if (!regex) return false
  try {
    new RegExp(text, 'u')
    return false
  } catch {
    return true
  }
}
const headings: Record<Sort, string> = { name: 'Name', mtime: 'Date Modified', type: 'Type', size: 'Size' }
export function Browser() {
  const [page, setPage] = useState<FilePage>()
  const [localRoots, setLocalRoots] = useState<Location[]>([])
  const [quick, setQuick] = useState<QuickAccess>()
  const [navigation, setNavigation] = useState<{ rows: FolderRow[]; reveal: number }>({ rows: [], reveal: 0 })
  const [navLayout, setNavLayout] = useState<NavLayout>(
    () =>
      saved.navLayout ?? {
        width: saved.navWidth || defaultNavWidth,
        collapsed: ['recent'],
      },
  )
  const [navHidden, setNavHidden] = useState(false)
  const [scope, setScope] = useState<ResourceScope>()
  const [hosts, setHosts] = useState<HostInfo[]>([])
  const [offline, setOffline] = useState<Location>()
  const [history, setHistory] = useState<Location[]>(saved.history || [])
  const [index, setIndex] = useState<number>(saved.index ?? -1)
  const [sorting, setSort] = useState<Sort>(saved.sort || 'name')
  const [ascending, setAscending] = useState<boolean>(saved.asc ?? true)
  const [selection, setSelection] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<MenuTarget>()
  const [grid, setGrid] = useState(!!saved.grid)
  const [showPreview, setShowPreview] = useState(!!saved.preview)
  const [preview, setPreview] = useState<{ key: string; text: string; img?: string }>()
  const [tasks, setTasks] = useState(false)
  const [editing, setEditing] = useState(false)
  const [filter, setFilter] = useState(false)
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState<SearchOptions & { content: boolean }>({
    content: false,
    caseSensitive: false,
    wholeWord: false,
    regex: false,
  })
  const invalid = useMemo(() => invalidPattern(query, options.regex), [query, options.regex])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [scroll, setScroll] = useState(0)
  const [listing, setListing] = useState<HTMLDivElement | null>(null)
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight })
  const [widths, setWidths] = useState<number[]>(saved.widths || [0, 157, 98, 96])
  const search = useRef<HTMLInputElement>(null),
    list = useRef<HTMLDivElement>(null)
  const anchor = useRef<string>(undefined),
    focusSearch = useRef(false)
  const bindListing = useCallback((el: HTMLDivElement | null) => {
    list.current = el
    setListing(el)
  }, [])
  useEffect(() => {
    if (!listing) return
    const measure = () => setViewport({ width: listing.clientWidth, height: listing.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(listing)
    return () => observer.disconnect()
  }, [listing])
  const gridColumns = grid ? Math.max(1, Math.floor((viewport.width - 13) / 108)) : 1
  const rowHeight = grid ? 91 : 29
  const folder = offline || page?.folder
  const online = !folder?.host || hosts.some((h) => h.host === folder.host && h.status === 'Connected')
  const items = useMemo(() => {
    const field = (i: Entry) => (sorting === 'type' ? kind(i) : i[sorting])
    const { compare } = new Intl.Collator(displayLanguage(), { numeric: true })
    return (page?.items || [])
      .filter((i) => !filter || i.name.toLowerCase().includes(query.toLowerCase()))
      .sort((a, b) => {
        const x = field(a),
          y = field(b)
        return (
          Number(b.directory) - Number(a.directory) ||
          (ascending ? 1 : -1) *
            (typeof x === 'number' && typeof y === 'number' ? x - y : compare(String(x), String(y)))
        )
      })
  }, [page?.items, sorting, ascending, filter, query])
  const itemKeys = useMemo(() => items.map(selectionKey), [items])
  const rows = Math.ceil(items.length / gridColumns)
  const fromRow = Math.max(0, Math.min(rows - 1, Math.floor(scroll / rowHeight)) - 15)
  const marquee = useFileSelectionBox(
    listing,
    itemKeys,
    grid,
    gridColumns,
    rowHeight,
    fromRow,
    selection,
    setSelection,
    anchor,
  )
  const chosen = useMemo(
    () => (selection.size ? items.filter((_, i) => selection.has(itemKeys[i])) : []),
    [selection, items, itemKeys],
  )
  const first = chosen[0]
  const pathList = folder ? crumbs(folder) : []
  const activeTasks = page?.tasks.filter((t) => t.status === 'Queued' || t.status === 'In Progress') || []
  useMessages((m) => {
    switch (m.type) {
      case 'quickAccess':
        setQuick(m.quick)
        break
      case 'folderRows':
        setNavigation({ rows: m.rows, reveal: m.reveal })
        break
      case 'addressDone':
        setEditing(false)
        break
      case 'busy':
        setBusy(true)
        setError('')
        break
      case 'error':
        setBusy(false)
        setError(m.message)
        break
      case 'hosts':
        setHosts(m.hosts)
        setScope(m.scope)
        break
      case 'fileRoots':
        setLocalRoots(m.roots)
        break
      case 'offline':
        setOffline(m.folder)
        setBusy(false)
        setHosts(m.hosts)
        setScope(m.scope)
        break
      case 'searchProgress':
        setPage((prev) => prev && { ...prev, query: m.text, items: m.items, directory: undefined })
        setSelection(new Set())
        break
      case 'directoryPage':
        setPage((prev) => prev && { ...prev, items: m.items, directory: m.directory })
        setBusy(m.directory.loading)
        setError(m.directory.error || '')
        break
      case 'tasks':
        setPage((prev) => prev && { ...prev, tasks: m.tasks })
        break
      case 'preview':
        setPreview(m)
        break
      case 'focusSearch':
        if (m.content) setOptions((prev) => ({ ...prev, content: true }))
        focusSearch.current = !search.current
        search.current?.focus()
        break
      case 'files': {
        const next = m.page as FilePage
        setOffline(undefined)
        setHosts(next.hosts)
        setScope(next.scope)
        setPage(next)
        setLocalRoots(next.roots)
        setBusy(next.directory?.loading ?? false)
        setError(next.directory?.error || '')
        setEditing(false)
        if (m.reason === 'refresh') break
        setFilter(false)
        setQuery(next.query || '')
        setSelection(new Set())
        anchor.current = undefined
        setScroll(0)
        list.current?.scrollTo(0, 0)
        if (m.reason === 'back') {
          setIndex(index - 1)
          break
        }
        if (m.reason === 'forward') {
          setIndex(index + 1)
          break
        }
        if (!history[index] || keyOf(history[index]) !== keyOf(next.folder)) {
          setHistory([...history.slice(0, index + 1), next.folder])
          setIndex(index + 1)
        }
        break
      }
    }
  })
  useEffect(() => {
    if (folder)
      persist({
        folder,
        history,
        index,
        grid,
        preview: showPreview,
        sort: sorting,
        asc: ascending,
        widths,
        navLayout,
      })
  }, [folder, index, history, grid, showPreview, sorting, ascending, widths, navLayout])
  useEffect(() => {
    if (page && focusSearch.current) {
      search.current?.focus()
      focusSearch.current = false
    }
  }, [page])
  useEffect(() => {
    if (showPreview && !marquee.dragging && first && !first.directory)
      send('preview', { item: first, key: keyOf(first) })
  }, [showPreview, first, marquee.dragging])
  const go = (dest?: Location, reason = 'push') => {
    if (dest) send('go', { folder: dest, reason })
  }
  const submitSearch = (next = options) => {
    if (!invalidPattern(query, next.regex)) {
      setFilter(false)
      send('search', { text: query, ...next })
    }
  }
  const toggleSearch = (option: keyof typeof options) => {
    const next = { ...options, [option]: !options[option] }
    setOptions(next)
    search.current?.focus()
    if (page?.query && query) submitSearch(next)
  }
  const up = () => {
    const prev = pathList.at(-2)
    if (folder && prev) go({ ...folder, path: prev.path })
  }
  const open = (item: Entry) =>
    item.directory ? go(item) : send('action', { action: 'open', items: [item] })
  const run = (action: Action, context = false) => {
    setMenu(undefined)
    if (action === 'open' && first) return open(first)
    const useSub =
      first?.directory &&
      (['explore', 'pin', 'unpin'].includes(action) ||
        (context && ['paste', 'terminal', 'newFile', 'newFolder', 'upload'].includes(action)))
    const target = useSub ? first : folder
    send('action', { action, items: ['pin', 'unpin'].includes(action) ? [target] : chosen, folder: target })
  }
  const all = () => setSelection(new Set(itemKeys))
  const choose = (idx: number, ctrl: boolean, shift: boolean) => {
    const key = itemKeys[idx]
    const next = new Set(ctrl ? selection : [])
    const origin = shift && anchor.current ? itemKeys.indexOf(anchor.current) : -1
    if (origin >= 0)
      for (let i = Math.min(origin, idx); i <= Math.max(origin, idx); i++) next.add(itemKeys[i])
    else {
      if (next.has(key)) next.delete(key)
      else next.add(key)
      anchor.current = key
    }
    setSelection(next)
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (marquee.dragging || !page || offline || !online) return
      if ((e.target as HTMLElement).matches('input,select,textarea')) return
      const k = e.key.toLowerCase()
      if ((e.target as HTMLElement).closest('.fileNav') && !e.altKey && !['l', 'f', 'f5'].includes(k)) return
      if (e.altKey && k === 'arrowleft') go(history[index - 1], 'back')
      else if (e.altKey && k === 'arrowright') go(history[index + 1], 'forward')
      else if (e.altKey && k === 'arrowup') up()
      else if (e.ctrlKey && k === 'l') setEditing(true)
      else if (e.ctrlKey && k === 'f') search.current?.focus()
      else if (e.ctrlKey && k === 'a') all()
      else if (e.ctrlKey && e.shiftKey && k === 'n') run('newFolder')
      else if (e.ctrlKey && k === 'v') run('paste')
      else if (e.ctrlKey && k === 'c' && first) run('copy')
      else if (e.ctrlKey && k === 'x' && first) run('cut')
      else if (k === 'delete' && first) run('delete')
      else if (k === 'f2' && first) run('rename')
      else if (k === 'f5') go(folder, 'refresh')
      else if (k === 'enter' && e.ctrlKey) run('explore')
      else if (k === 'enter' && first) open(first)
      else if (k === 'escape') {
        setMenu(undefined)
        setSelection(new Set())
      } else if ((k === 'arrowup' || k === 'arrowdown') && items.length) {
        const next = Math.min(
          items.length - 1,
          Math.max(0, first ? items.indexOf(first) + (k === 'arrowup' ? -1 : 1) : 0),
        )
        choose(next, false, e.shiftKey)
        const box = list.current
        const top = Math.floor(next / gridColumns) * rowHeight
        if (box && (top < box.scrollTop || top + rowHeight > box.scrollTop + box.clientHeight))
          box.scrollTop = Math.max(0, top - box.clientHeight / 2)
      } else return
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const visible = (action: Action) =>
    !(['upload', 'download'].includes(action) && !folder?.host) &&
    (!['cut', 'copy', 'rename', 'copyPath', 'delete', 'download', 'open'].includes(action) || !!first)
  const tool = (action: Action) => {
    const [name, message] = buttons[action]!
    const title = tr(message)
    return (
      <Button
        key={action}
        name={name}
        title={title}
        click={() => run(action)}
        disabled={!visible(action) || !online}
        label={['upload', 'download'].includes(action) ? title : undefined}
      />
    )
  }
  const localDrives = localRoots.filter((root) => !root.host && /^[a-z]:[\\/]$/i.test(root.path))
  const driveValue = (loc: Location) => 'drive:' + loc.path
  const hostMenu = (
    <select
      className="host"
      title={folder && [folder.host || tr('Local'), folder.path].join(' · ')}
      aria-label={tr('Location')}
      value={'host:' + (folder?.host || '')}
      onChange={(e) => {
        const value = e.target.value
        if (value.startsWith('scope:')) return send('scope', { scope: value.slice(6) })
        if (value === 'manager' || value === 'discover') return send(value)
        const drive = localDrives.find((loc) => driveValue(loc) === value)
        if (drive) {
          go(drive)
          return
        }
        const selected = hosts.find((h) => 'host:' + h.host === value)
        if (!selected) {
          send('switchHost', { host: '' })
          return
        }
        if (selected.status === 'Connected') send('switchHost', { host: selected.host })
        else send('connect', { host: selected.host })
      }}
    >
      <option value="host:">{tr('Local')}</option>
      {localDrives.length > 0 && (
        <optgroup label={tr('Local Drives')}>
          {localDrives.map((drive) => (
            <option key={drive.path} value={driveValue(drive)}>
              {drive.path}
            </option>
          ))}
        </optgroup>
      )}
      {groups(hosts).map((g) => (
        <optgroup key={g.kind} label={g.title}>
          {g.rows.map((h) => (
            <option key={h.host} disabled={h.stopped} value={'host:' + h.host}>
              {h.name || h.host}
              {h.workspace ? ' · VS Code' : ''}
              {h.stopped ? ' · ' + tr('Stopped') : h.status === 'Connected' ? '' : tr(' · Connect')}
            </option>
          ))}
        </optgroup>
      ))}
      {scope && (
        <optgroup label={tr('Resource Scope')}>
          {resourceScopes.map((s) => (
            <option key={s} value={'scope:' + s}>
              {s === scope ? '✓ ' : ''}
              {scopeLabel(s)}
            </option>
          ))}
          <option value="discover">{tr('Connect to Environment…')}</option>
          <option value="manager">{tr('Resources Manager')}</option>
        </optgroup>
      )}
    </select>
  )
  if (!page || !folder || offline)
    return (
      <div className="resourcesEmptyState">
        {hostMenu}
        {error || (busy && tr('Reading folder…'))}
        {busy && !offline && <button onClick={() => send('abort')}>{tr('Cancel loading')}</button>}
        {offline && (
          <button className="primary" onClick={() => send('connect', { host: offline.host })}>
            {tr('Connect')} {offline.host}
          </button>
        )}
        <button onClick={() => send('home')}>{tr('Back to Local')}</button>
      </div>
    )
  const cols = {
    gridTemplateColumns: widths.map((w, i) => (i === 0 && !w ? 'minmax(190px,1fr)' : w + 'px')).join(' '),
  }
  const toRow = Math.min(rows, fromRow + Math.ceil(viewport.height / rowHeight) + 36)
  const from = fromRow * gridColumns
  const to = toRow * gridColumns
  const rowSpace = { paddingTop: fromRow * rowHeight, paddingBottom: (rows - toRow) * rowHeight }
  const access = quick ?? { profile: '', projects: [], favorites: page.favorites, recent: [] }
  const togglePin = access.favorites.some((p) => keyOf(p) === keyOf(folder)) ? 'unpin' : 'pin'
  const remoteHome = hosts.find((h) => h.host === folder.host)?.home
  return (
    <main className="browser">
      <header className="row nav">
        <Button
          name="arrow-left"
          title={tr('Back (Alt+←)')}
          disabled={index < 1}
          click={() => go(history[index - 1], 'back')}
        />
        <Button
          name="arrow-right"
          title={tr('Forward (Alt+→)')}
          disabled={index >= history.length - 1}
          click={() => go(history[index + 1], 'forward')}
        />
        <Button
          name="arrow-up"
          title={tr('Up One Level (Alt+↑)')}
          disabled={pathList.length < 2}
          click={up}
        />
        <Button
          name={busy ? 'close' : 'refresh'}
          title={busy ? tr('Cancel') : tr('Refresh (F5)')}
          click={() => (busy ? send('abort') : go(folder, 'refresh'))}
        />
        {hostMenu}
        <section
          className={editing ? 'address row editing' : 'address row'}
          onDoubleClick={() => setEditing(true)}
          onClick={(e) => {
            if (e.currentTarget === e.target) setEditing(true)
          }}
        >
          {editing ? (
            <AddressInput key={keyOf(folder)} folder={folder} close={() => setEditing(false)} />
          ) : (
            pathList.map((part) => (
              <React.Fragment key={part.path}>
                <button onClick={() => go({ ...folder, path: part.path })}>
                  {part.path === '/' ? <span className="rootSlash">{part.label}</span> : part.label}
                </button>
                {icon('chevron-right')}
              </React.Fragment>
            ))
          )}
        </section>
        <Button name="edit" title={tr('Edit Path (Ctrl+L)')} click={() => setEditing(true)} />
        <div className="fileSearch row" role="search">
          {!page.query && (
            <Button
              name="filter"
              active={filter}
              title={tr('Filter Loaded Items · Enter to Search Subfolders')}
              click={() => {
                setFilter(!filter)
                search.current?.focus()
              }}
            />
          )}
          <button
            className={options.content ? 'tool active' : 'tool'}
            aria-pressed={options.content}
            title={tr('Search by Content')}
            aria-label={tr('Search by Content')}
            onClick={() => toggleSearch('content')}
          >
            {icon('file-text')}
          </button>
          <div className="query row">
            <input
              aria-label={tr('Search')}
              aria-invalid={invalid}
              aria-describedby={invalid ? 'search-error' : undefined}
              ref={search}
              value={query}
              placeholder={
                filter
                  ? tr('Filter loaded names…')
                  : options.content
                    ? tr('Search contents…')
                    : tr('Search file names…')
              }
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Enter') submitSearch()
                if (e.key === 'Escape') go(folder)
                if (e.altKey && !e.ctrlKey && !e.metaKey) {
                  const toggle = searchToggles.find(([, , , key]) => key === e.key.toLowerCase())
                  if (toggle) {
                    e.preventDefault()
                    toggleSearch(toggle[0])
                  }
                }
              }}
            />
            {searchToggles.map(([key, glyph, label, shortcut]) => (
              <button
                key={key}
                className={options[key] ? 'tool active' : 'tool'}
                aria-pressed={options[key]}
                aria-label={tr(label)}
                title={tr(label) + ' (Alt+' + shortcut.toUpperCase() + ')'}
                onClick={() => toggleSearch(key)}
              >
                {icon(glyph)}
              </button>
            ))}
            {invalid && (
              <div id="search-error" role="alert">
                {tr('Invalid regular expression')}
              </div>
            )}
          </div>
          {page.query ? (
            <Button name="close" title={tr('Exit Search')} click={() => go(folder)} />
          ) : (
            <Button
              name="search"
              title={tr('Start Search')}
              disabled={invalid}
              click={() => submitSearch()}
            />
          )}
        </div>
      </header>
      <section className="row toolbar">
        <Button
          name="layout-sidebar-left"
          title={tr('Toggle File Navigation')}
          active={!navHidden}
          click={() => {
            setNavHidden(!navHidden)
            send('navigation', { hidden: !navHidden })
          }}
        />
        {tool('explore')}
        <Button
          name="search-editor"
          title={tr('Advanced Search Here')}
          click={() => send('advancedSearch', { ...options, text: query })}
        />
        {tool('newFile')}
        {tool('newFolder')}
        <b />
        {tool('cut')}
        {tool('copy')}
        {tool('paste')}
        {tool('rename')}
        {tool('delete')}
        <b />
        {folder.host && tool('upload')}
        {folder.host && tool('download')}
        {tool('terminal')}
        <Button name="repo" title={tr('Open in Resources Git')} click={() => send('git')} />
        <Button
          name="pulse"
          title={folder.host ? tr('Monitor This Server') : tr('Local Monitor')}
          click={() => send('monitor')}
        />
        <span className="grow" />
        <Button
          name="folder-library"
          title={tr('Add Current Folder to Resources Workspace')}
          click={() => send('addProject')}
        />
        <Button
          name={togglePin === 'pin' ? 'star-empty' : 'star-full'}
          title={tr('Toggle Favorite for Current Folder')}
          click={() => send('action', { action: togglePin, folder, items: [folder] })}
        />
        <Button
          name="eye"
          title={tr('Show Hidden Files')}
          active={page.hidden}
          click={() => send('hidden')}
        />
        <Button
          name={grid ? 'list-flat' : 'layout'}
          title={grid ? tr('Details View') : tr('Icon View')}
          click={() => {
            setGrid(!grid)
            setScroll(0)
            list.current?.scrollTo(0, 0)
          }}
        />
        <Button
          name="open-preview"
          title={tr('Preview')}
          active={showPreview}
          click={() => setShowPreview(!showPreview)}
        />
        <Button
          name="cloud"
          title={tr('Transfers')}
          label={activeTasks.length ? String(activeTasks.length) : ''}
          active={tasks}
          click={() => setTasks(!tasks)}
        />
      </section>
      {busy && <div className="progress" />}
      {error && <div className="warning">{error}</div>}
      {!online && (
        <button className="primary" onClick={() => send('connect', { host: folder.host })}>
          {tr('Reconnect')} {folder.host}
        </button>
      )}
      <div className="split">
        {!navHidden && (
          <FileNavigation
            folder={folder}
            roots={localRoots}
            remoteHome={remoteHome ? { host: folder.host, path: remoteHome } : undefined}
            quick={access}
            {...navigation}
            go={go}
            layout={navLayout}
            save={setNavLayout}
          />
        )}
        <div className="filePane">
          <section
            className="listing"
            role="listbox"
            tabIndex={-1}
            aria-multiselectable="true"
            ref={bindListing}
            onPointerDown={marquee.onPointerDown}
            onClickCapture={marquee.onClickCapture}
            onDoubleClickCapture={marquee.onClickCapture}
            onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
            onClick={(e) => {
              if (!(e.target as HTMLElement).closest('.item, .head')) setSelection(new Set())
            }}
            onContextMenu={(e) => {
              if (!(e.target as HTMLElement).closest('.item')) setSelection(new Set())
              setMenu(atPointer(e))
            }}
          >
            {!grid && (
              <div className="head fileRow" style={cols}>
                {(Object.keys(headings) as Sort[]).map((f, i) => (
                  <button
                    key={f}
                    onClick={() => {
                      setSort(f)
                      setAscending(f !== sorting || !ascending)
                      list.current?.scrollTo(0, 0)
                    }}
                  >
                    {tr(headings[f])}
                    {sorting === f && icon(ascending ? 'chevron-up' : 'chevron-down')}
                    <i
                      className="grip"
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => {
                        const start = e.clientX,
                          w = e.currentTarget.parentElement!.offsetWidth
                        const move = (event: PointerEvent) =>
                          setWidths(
                            widths.map((n, j) => (j === i ? Math.max(60, w + event.clientX - start) : n)),
                          )
                        window.addEventListener('pointermove', move)
                        window.addEventListener(
                          'pointerup',
                          () => window.removeEventListener('pointermove', move),
                          { once: true },
                        )
                      }}
                    />
                  </button>
                ))}
              </div>
            )}
            <div
              className={grid ? 'grid' : 'rows'}
              style={
                grid
                  ? {
                      gridTemplateColumns: 'repeat(' + gridColumns + ', minmax(0, 1fr))',
                      gridAutoRows: rowHeight - 5,
                      paddingTop: rowSpace.paddingTop + 9,
                      paddingBottom: rowSpace.paddingBottom + 9,
                    }
                  : rowSpace
              }
            >
              {items.slice(from, to).map((item, i) => {
                const idx = i + from,
                  key = itemKeys[idx]
                return (
                  <div
                    role="option"
                    aria-selected={selection.has(key)}
                    key={key + ':' + idx}
                    className={
                      'item ' + (grid ? 'tile' : 'fileRow') + (selection.has(key) ? ' selected' : '')
                    }
                    style={grid ? {} : cols}
                    title={item.path}
                    onClick={(e) => choose(idx, e.ctrlKey || e.metaKey, e.shiftKey)}
                    onDoubleClick={() => open(item)}
                    onContextMenu={() => {
                      if (!selection.has(key)) choose(idx, false, false)
                    }}
                  >
                    <span className={'itemName ' + (item.directory ? 'directory' : '')}>
                      {icon(iconName(item))}
                      <span>
                        {page.query ? item.path : item.name}
                        {item.line ? ' · ' + item.line + '  ' + item.excerpt : ''}
                      </span>
                    </span>
                    {!grid && (
                      <>
                        <span>
                          {item.mtime
                            ? new Date(item.mtime).toLocaleString(displayLanguage(), { hour12: false })
                            : '—'}
                        </span>
                        <span>{kind(item)}</span>
                        <span>{item.directory ? '' : size(item.size)}</span>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
            <div className="selectionBox" ref={marquee.box} hidden aria-hidden="true" />
            {!items.length && !busy && !error && (
              <div className="resourcesEmptyState">
                {tr(
                  page.query
                    ? 'No results'
                    : page.directory?.more
                      ? 'No visible items loaded'
                      : 'This folder is empty',
                )}
              </div>
            )}
          </section>
          {tasks && (
            <div className="tasks">
              {!page.tasks.length && tr('No transfers')}
              {page.tasks.map((t) => (
                <div key={t.id} className="row">
                  <span className="grow" title={t.error || t.name}>
                    {t.name}
                  </span>
                  {tr(t.status)} · {size(t.bytes)} / {size(t.total)} · {size(t.speed)}/s
                  {t.status !== 'Completed' && (
                    <Button
                      name={t.error ? 'refresh' : 'close'}
                      title={t.error ? tr('Retry') : tr('Cancel')}
                      click={() => send(t.error ? 'retry' : 'cancel', { id: t.id })}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
          <footer>
            {page.query ? tr('Search results · Up to 300 matches · ') : ''}
            {page.directory?.more ? tr('{0} items loaded', items.length) : tr('{0} items', items.length)}
            {chosen.length > 0 &&
              ' · ' +
                tr('Selected {0} items · ', chosen.length) +
                size(chosen.reduce((n, i) => n + (i.directory ? 0 : i.size), 0))}
            <span className="grow" />
            {page.directory?.more && (
              <button
                disabled={!online || (busy && !page.directory.loading)}
                onClick={() => send(page.directory?.loading ? 'abort' : 'loadMore')}
              >
                {tr(
                  page.directory.loading
                    ? 'Cancel loading'
                    : page.directory.error
                      ? 'Retry loading'
                      : 'Load more',
                )}
              </button>
            )}
            {activeTasks.length > 0 && activeTasks[0].name}
          </footer>
        </div>
        {showPreview && (
          <section className="preview">
            {!first ? (
              tr('Select a file to preview')
            ) : (
              <>
                <strong>{first.name}</strong>
                <p>{first.directory ? tr('Folder') : size(first.size)}</p>
                {!first.directory &&
                  preview?.key === keyOf(first) &&
                  (preview.img ? <img src={preview.img} /> : <pre>{preview.text}</pre>)}
              </>
            )}
          </section>
        )}
      </div>
      {menu && (
        <Menu target={menu} close={() => setMenu(undefined)}>
          {fileActions
            .map((group) => group.filter(visible))
            .filter((group) => group.length)
            .map((group, i) => (
              <React.Fragment key={group[0]}>
                {i > 0 && <hr />}
                {group.includes('delete') && first && !first.directory && (
                  <>
                    <MenuItem
                      label={tr('Follow Log')}
                      run={() => send('fileTool', { action: 'followLog', item: first })}
                    />
                    {first.host && (
                      <>
                        <MenuItem
                          label={tr('Compare with Local File…')}
                          run={() => send('fileTool', { action: 'compareLocal', item: first })}
                        />
                        <MenuItem
                          label={tr('Compare and Restore Backups…')}
                          run={() => send('fileTool', { action: 'fileBackups', item: first })}
                        />
                      </>
                    )}
                    <hr />
                  </>
                )}
                {group.map((action) => (
                  <MenuItem
                    key={action}
                    label={tr(buttons[action]![1])}
                    shortcut={shortcuts[action]}
                    run={() => run(action, true)}
                  />
                ))}
              </React.Fragment>
            ))}
        </Menu>
      )}
    </main>
  )
}
