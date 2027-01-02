import React, { useState, useRef, useEffect } from 'react'
import { tr } from '../src/i18n'
import { type Query, emptyQuery, type Scope } from '../src/files/query'
import type { FolderScope } from '../src/files/searchFolders'
import { Button, Checkbox, icon, useMessages, searchToggles, send, size } from './common'
import { ScopeSelect } from './resourceControls'
import { MenuItem, MoreMenu } from './menu'
import './search.css'

type Hit = {
  index: number
  label: string
  path: string
  line?: number
  excerpt?: string
  directory: boolean
  size?: number
}
type Preview = { index: number; start: number; lines: string[] }
const arrow = (open: boolean) => icon(open ? 'chevron-down' : 'chevron-right')
const base = (r: Scope) => r.label || r.path.split(/[\\/]/).pop() || r.path
const hostIcon = (r: Scope) =>
  icon(
    !r.host
      ? 'device-desktop'
      : r.kind === 'wsl'
        ? 'terminal-linux'
        : r.kind === 'docker'
          ? 'server-environment'
          : 'remote',
  )
function SearchFolders({
  scope,
  ids,
  roots,
  choose,
}: {
  scope: FolderScope
  ids: string[]
  roots: Scope[]
  choose: (ids: string[]) => void
}) {
  const [open, expand] = useState(true)
  const [closed, collapse] = useState<string[]>([])
  const toggle = (group: Scope[]) => {
    const keys = group.map((r) => r.id)
    choose(
      keys.every((k) => ids.includes(k))
        ? ids.filter((k) => !keys.includes(k))
        : [...new Set([...ids, ...keys])],
    )
  }
  const add = () => {
    expand(true)
    collapse([])
    send('addFolders')
  }
  return (
    <section className="rs-scopes">
      <div className="rs-scopeTools">
        <button
          type="button"
          className="rs-disclosure"
          aria-expanded={open}
          aria-controls="rs-locations"
          onClick={() => expand(!open)}
        >
          {arrow(open)}
          {tr('Search In')}{' '}
          <small>
            {ids.length}/{roots.length}
          </small>
        </button>
        {scope === 'custom' && <Button name="add" title={tr('Add Folders to Search…')} click={add} />}
        <ScopeSelect scope={scope} search />
      </div>
      <div id="rs-locations" hidden={!open}>
        {!roots.length && scope === 'custom' && (
          <button type="button" className="rs-link" onClick={add}>
            {tr('Add Folders to Search…')}
          </button>
        )}
        {[...new Set(roots.map((r) => r.host))].map((host, i) => {
          const group = roots.filter((r) => r.host === host)
          const n = group.filter((r) => ids.includes(r.id)).length
          const shown = !closed.includes(host)
          const name = host || tr('Local')
          return (
            <div key={host}>
              <div className="rs-host">
                <button
                  type="button"
                  aria-label={name}
                  aria-controls={'rs-host-' + i}
                  aria-expanded={shown}
                  onClick={() => collapse(shown ? [...closed, host] : closed.filter((h) => h !== host))}
                >
                  {arrow(shown)}
                </button>
                <label>
                  <Checkbox
                    checked={n === group.length}
                    mixed={n > 0 && n < group.length}
                    onChange={() => toggle(group)}
                  />
                  {hostIcon(group[0])}
                  <span className="grow">{name}</span>
                  {!group[0].online && <small>{tr('Disconnected')}</small>}
                  <small>
                    {n}/{group.length}
                  </small>
                </label>
              </div>
              <div id={'rs-host-' + i} hidden={!shown}>
                {group.map((root) => {
                  const label = base(root)
                  return (
                    <div className="rs-folder" key={root.id}>
                      <label title={root.path}>
                        <Checkbox checked={ids.includes(root.id)} onChange={() => toggle([root])} />
                        {icon('folder')}
                        <span className="grow">{label}</span>
                        {group.some((o) => o !== root && base(o) === label) && (
                          <small>{root.path.slice(0, -label.length)}</small>
                        )}
                      </label>
                      {scope === 'custom' && (
                        <Button
                          name="close"
                          title={tr('Remove {0} from Search', label)}
                          click={() => send('removeFolder', { id: root.id })}
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
function Highlight({ text, q }: { text: string; q: Query }) {
  const word = q.content ? q.text : q.name
  if (!word || q.regex) return <>{text}</>
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(
    '(' +
      (q.wholeWord ? '(?<![\\p{L}\\p{M}\\p{N}_])' + escaped + '(?![\\p{L}\\p{M}\\p{N}_])' : escaped) +
      ')',
    q.caseSensitive ? 'gu' : 'giu',
  )
  return <>{text.split(pattern).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}</>
}
function ResultGroup({
  scope,
  list,
  issue,
  q,
  select,
  active,
}: {
  scope: Scope
  list: Hit[]
  issue: string[]
  q: Query
  select: (h: Hit) => void
  active?: number
}) {
  const [visible, show] = useState(100)
  const [open, expand] = useState(true)
  const [closed, collapse] = useState<string[]>([])
  const groups = new Map<string, Hit[]>()
  for (const h of list.slice(0, visible)) {
    const rows = groups.get(h.path) ?? []
    rows.push(h)
    groups.set(h.path, rows)
  }
  return (
    <section className="rs-group">
      <button className="rs-head" aria-expanded={open} onClick={() => expand(!open)}>
        {arrow(open)}
        {hostIcon(scope)}
        <strong>{scope.host || tr('Local')}</strong>
        <span className="grow" title={scope.path}>
          {base(scope)}
        </span>
        <small>{list.length}</small>
      </button>
      {!!issue.length && (
        <div className="rs-warning">
          {icon('warning')}
          {issue.join(' · ')}
        </div>
      )}
      {open &&
        [...groups].map(([path, rows]) => {
          const first = rows[0],
            expanded = !closed.includes(path)
          return (
            <React.Fragment key={path}>
              {q.content && (
                <button
                  className="rs-file"
                  title={path}
                  aria-expanded={expanded}
                  onClick={() => collapse(expanded ? [...closed, path] : closed.filter((p) => p !== path))}
                >
                  {arrow(expanded)}
                  {icon('file-code')}
                  <span>{first.label}</span>
                  <small className="grow">{path.slice(0, -first.label.length)}</small>
                  <small>{rows.length}</small>
                </button>
              )}
              {expanded &&
                rows.map((hit) => {
                  const act = (action: string) => send('hit', { index: hit.index, action })
                  return (
                    <div key={hit.index} className={'rs-hit' + (active === hit.index ? ' selected' : '')}>
                      <button
                        title={hit.path}
                        onClick={() => select(hit)}
                        onDoubleClick={() => act('open')}
                        onKeyDown={(e) => {
                          if ((e.ctrlKey || e.metaKey) && ['c', 'x'].includes(e.key)) {
                            e.preventDefault()
                            act(e.key === 'c' ? 'copy' : 'cut')
                          }
                        }}
                      >
                        {hit.line ? (
                          <>
                            <small>{hit.line}</small>
                            <code className="grow">
                              <Highlight text={hit.excerpt ?? ''} q={q} />
                            </code>
                          </>
                        ) : (
                          <>
                            {icon(hit.directory ? 'folder' : 'file')}
                            <span>
                              <Highlight text={hit.label} q={q} />
                            </span>
                            <small className="grow">{hit.path.slice(0, -hit.label.length)}</small>
                            {!!hit.size && <small>{size(hit.size)}</small>}
                          </>
                        )}
                      </button>
                      <Button name="copy" title={tr('Copy')} click={() => act('copy')} />
                      <Button name="go-to-file" title={tr('Show in Files')} click={() => act('locate')} />
                    </div>
                  )
                })}
            </React.Fragment>
          )
        })}
      {open && list.length > visible && (
        <button className="rs-link" onClick={() => show(visible + 200)}>
          {tr('Show More')}
        </button>
      )}
    </section>
  )
}
export function SearchPage({ sidebar }: { sidebar: boolean }) {
  const [q, change] = useState<Query>({ ...emptyQuery, content: true })
  const [roots, setRoots] = useState<Scope[]>([])
  const [scope, setScope] = useState<FolderScope>('workspace')
  const [ids, choose] = useState<string[]>([])
  const [running, busy] = useState(false)
  const [finished, end] = useState(false)
  const [advanced, expand] = useState(false)
  const [extra, more] = useState(false)
  const [replace, toggleReplace] = useState(false)
  const [replacement, replaceWith] = useState('')
  const [preserve, keepCase] = useState(false)
  const [results, update] = useState<Record<string, Hit[]>>({})
  const [issues, warn] = useState<Record<string, string[]>>({})
  const [canceled, stop] = useState(false)
  const [preview, showPreview] = useState(false)
  const [current, select] = useState<Hit>()
  const [snippet, show] = useState<Preview>()
  const input = useRef<HTMLInputElement>(null)
  const count = Object.values(results).reduce((n, h) => n + h.length, 0)
  const text = q.content ? q.text : q.name
  const showReplace = q.content && replace
  const showReader = !sidebar && q.content && preview
  const first = Object.values(results).find((list) => list.length)?.[0]
  const active = showReader ? (current ?? first) : undefined
  useEffect(() => {
    if (active) send('preview', { index: active.index })
  }, [active])
  const reset = () => {
    end(false)
    stop(false)
    update({})
    warn({})
    select(undefined)
    show(undefined)
  }
  const set = (patch: Partial<Query>) => {
    if (running) send('cancel')
    reset()
    change({ ...q, ...patch })
  }
  useMessages((m) => {
    if (m.type === 'scopes') {
      setRoots(m.roots)
      setScope(m.scope === 'custom' ? 'custom' : 'workspace')
      choose(m.initial?.ids ?? m.ids ?? m.roots.map((x: Scope) => x.id))
      if (m.initial) change(m.initial.q)
      reset()
      busy(false)
    }
    if (m.type === 'begin') {
      reset()
      busy(true)
    }
    if (m.type === 'rows') update((prev) => ({ ...prev, [m.id]: [...(prev[m.id] ?? []), ...m.rows] }))
    if (m.type === 'partial')
      warn((prev) => ({ ...prev, [m.id]: [...new Set([...(prev[m.id] ?? []), m.reason])] }))
    if (m.type === 'finished') {
      busy(false)
      end(true)
      stop(!!m.canceled)
    }
    if (m.type === 'preview' && m.index === active?.index) show(m)
  })
  let invalid = false
  if (q.regex)
    try {
      new RegExp(text, 'u')
      new RegExp(q.name, 'u')
    } catch {
      invalid = true
    }
  const enabled = !!ids.length && (!q.content || !!q.text) && !invalid
  const run = () => {
    if (enabled) send('run', { q, ids })
  }
  const field = (key: keyof Query, label: string, type = 'text', placeholder?: string) => (
    <label>
      {label}
      <input
        type={type}
        min={type === 'number' ? 0 : undefined}
        step={type === 'number' ? 'any' : undefined}
        value={String(q[key])}
        placeholder={placeholder}
        onChange={(e) => set({ [key]: e.target.value })}
      />
    </label>
  )
  const patterns = (key: 'include' | 'exclude', label: string, actions: React.ReactNode) => (
    <div>
      <label htmlFor={'rs-' + key}>{label}</label>
      <div className="query row">
        <input
          id={'rs-' + key}
          placeholder={key === 'include' ? '*.ts, src/**' : undefined}
          value={q[key]}
          onChange={(e) => set({ [key]: e.target.value })}
        />
        {actions}
      </div>
    </div>
  )
  const matches = roots.filter((r) => results[r.id]?.length || issues[r.id])
  return (
    <main className={'rs-search ' + (sidebar ? 'rs-side' : 'rs-full')}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          run()
        }}
      >
        <header>
          <div role="tablist" aria-label={tr('Search Mode')}>
            {[true, false].map((content) => (
              <button
                key={String(content)}
                id={content ? 'rs-contents' : 'rs-files'}
                type="button"
                role="tab"
                aria-selected={content === q.content}
                aria-controls="rs-query"
                tabIndex={content === q.content ? 0 : -1}
                onKeyDown={(e) => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
                  e.preventDefault()
                  const next = e.key === 'Home' || (e.key !== 'End' && !content)
                  document.getElementById(next ? 'rs-contents' : 'rs-files')?.focus()
                  if (next !== content) set({ content: next, kind: 'any' })
                }}
                onClick={() => {
                  if (content !== q.content) set({ content, kind: 'any' })
                }}
              >
                {content ? tr('Contents') : tr('Files')}
              </button>
            ))}
          </div>
          <span className="grow" />
          {running ? (
            <Button name="debug-stop" title={tr('Cancel')} click={() => send('cancel')} />
          ) : (
            <button
              className="tool rs-submit"
              type="submit"
              disabled={!enabled}
              title={tr('Search')}
              aria-label={tr('Search')}
            >
              {icon('search')}
            </button>
          )}
          {sidebar && (
            <Button
              name="open-preview"
              title={tr('Open Search in Editor')}
              click={() => send('openPage', { q, ids })}
            />
          )}
          <MoreMenu title={tr('More Actions')}>
            <MenuItem
              label={tr('Save Search')}
              disabled={!ids.length}
              run={() => send('saveSearch', { q, ids })}
            />
            <MenuItem label={tr('Saved Searches')} run={() => send('savedSearches')} />
            <hr />
            <MenuItem label={tr('Go to File')} run={() => send('quickFile')} />
            <MenuItem label={tr('Manage Search Cache…')} run={() => send('cache')} />
            <MenuItem label={tr('Manage Environments…')} run={() => send('manager')} />
          </MoreMenu>
        </header>
        <div
          className="rs-controls"
          role="tabpanel"
          id="rs-query"
          aria-labelledby={q.content ? 'rs-contents' : 'rs-files'}
        >
          <div className="rs-run">
            {q.content && (
              <button
                className="rs-replace"
                type="button"
                aria-label={tr('Toggle Replace')}
                title={tr('Toggle Replace')}
                aria-expanded={showReplace}
                aria-controls="rs-replacement"
                onClick={() => toggleReplace(!replace)}
              >
                {arrow(showReplace)}
              </button>
            )}
            <div className="query row">
              <input
                autoFocus
                ref={input}
                aria-label={tr('Search')}
                aria-invalid={invalid}
                value={text}
                placeholder={q.content ? tr('Search') : tr('Search file names…')}
                onChange={(e) => set(q.content ? { text: e.target.value } : { name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || !e.altKey || e.ctrlKey || e.metaKey) return
                  const option = searchToggles.find(([, , , key]) => key === e.key.toLowerCase())
                  if (!option) return
                  e.preventDefault()
                  set({ [option[0]]: !q[option[0]] })
                }}
              />
              {searchToggles.map(([key, glyph, label, shortcut]) => (
                <button
                  key={key}
                  type="button"
                  className={q[key] ? 'tool active' : 'tool'}
                  aria-pressed={q[key]}
                  aria-label={tr(label)}
                  title={tr(label) + ' (Alt+' + shortcut.toUpperCase() + ')'}
                  onClick={() => {
                    set({ [key]: !q[key] })
                    input.current?.focus()
                  }}
                >
                  {icon(glyph)}
                </button>
              ))}
            </div>
            {invalid && (
              <div role="alert" className="rs-error">
                {tr('Invalid regular expression')}
              </div>
            )}
            {showReplace && (
              <div id="rs-replacement" className="row">
                <div className="query row">
                  <input
                    value={replacement}
                    aria-label={tr('Replace')}
                    placeholder={tr('Replace')}
                    onChange={(e) => replaceWith(e.target.value)}
                  />
                  <Button
                    name="preserve-case"
                    title={tr('Preserve Case')}
                    active={preserve}
                    click={() => keepCase(!preserve)}
                  />
                </div>
                <Button
                  name="replace-all"
                  title={tr('Replace All')}
                  disabled={!finished || !count || canceled || !enabled}
                  click={() => send('replace', { replacement, preserve })}
                />
              </div>
            )}
          </div>
          <button
            type="button"
            className={
              'rs-dots' +
              (!advanced &&
              (q.include ||
                q.exclude ||
                !q.ignore ||
                q.changedOnly ||
                q.openOnly ||
                q.hidden ||
                q.extension ||
                q.minimum ||
                q.maximum ||
                q.after ||
                q.before ||
                q.kind !== 'any' ||
                (q.content && q.name))
                ? ' active'
                : '')
            }
            title={tr('Filters')}
            aria-label={tr('Filters')}
            aria-expanded={advanced}
            aria-controls="rs-patterns"
            onClick={() => expand(!advanced)}
          >
            {icon('ellipsis')}
          </button>
          {advanced && (
            <div id="rs-patterns">
              {patterns(
                'include',
                tr('Files to Include'),
                <>
                  <Button
                    name="edit-code"
                    title={tr('Search only in Changed Files')}
                    active={q.changedOnly}
                    click={() => set({ changedOnly: !q.changedOnly, openOnly: false })}
                  />
                  <Button
                    name="book"
                    title={tr('Search only in Open Editors')}
                    active={q.openOnly}
                    click={() => set({ openOnly: !q.openOnly, changedOnly: false })}
                  />
                </>,
              )}
              {patterns(
                'exclude',
                tr('Files to Exclude'),
                <Button
                  name="exclude"
                  title={tr('Use Exclude Settings and Ignore Files')}
                  active={q.ignore}
                  click={() => set({ ignore: !q.ignore })}
                />,
              )}
              <button
                className="rs-advanced"
                type="button"
                aria-expanded={extra}
                onClick={() => more(!extra)}
              >
                {arrow(extra)}
                {tr('More Filters')}
              </button>
              {extra && (
                <div className="rs-filter">
                  {q.content && field('name', tr('File Name'))}
                  {field('extension', tr('Extensions'), 'text', 'ts, js, py')}
                  {!q.content && (
                    <label>
                      {tr('Type')}
                      <select value={q.kind} onChange={(e) => set({ kind: e.target.value as Query['kind'] })}>
                        <option value="any">{tr('All')}</option>
                        <option value="file">{tr('Files')}</option>
                        <option value="folder">{tr('Folders')}</option>
                      </select>
                    </label>
                  )}
                  {field('minimum', tr('Min KB'), 'number')}
                  {field('maximum', tr('Max KB'), 'number')}
                  {field('after', tr('Modified From'), 'date')}
                  {field('before', tr('Modified Through'), 'date')}
                  <label className="rs-hidden">
                    <Checkbox checked={q.hidden} onChange={(e) => set({ hidden: e.target.checked })} />
                    {tr('Hidden Files')}
                  </label>
                </div>
              )}
            </div>
          )}
        </div>
        <SearchFolders
          scope={scope}
          roots={roots}
          ids={ids}
          choose={(ids) => {
            choose(ids)
            send('checkFolders', { ids })
          }}
        />
      </form>
      <article>
        <div role="status">
          {running && icon('loading codicon-modifier-spin')}
          {running || finished ? (count === 1 ? tr('1 result') : tr('{0} results', count)) : tr('Results')}
          {canceled && ' · ' + tr('Canceled')}
          <span className="grow" />
          {!sidebar && q.content && (
            <Button
              name="open-preview"
              title={tr('Toggle Preview')}
              active={preview}
              click={() => showPreview(!preview)}
            />
          )}
        </div>
        {!running && !matches.length && (
          <div className="rs-empty">
            {!roots.length && scope === 'workspace'
              ? tr('Add a folder to a workspace to search.')
              : !ids.length
                ? tr('Select a folder to search.')
                : finished
                  ? tr('No results')
                  : tr('Press Enter to search.')}
          </div>
        )}
        {matches.map((r) => (
          <ResultGroup
            key={r.id}
            scope={r}
            list={results[r.id] ?? []}
            issue={issues[r.id] ?? []}
            q={q}
            active={active?.index}
            select={(h) => (showReader ? select(h) : send('hit', { index: h.index, action: 'open' }))}
          />
        ))}
      </article>
      {active && (
        <aside className="rs-reader">
          <div className="row">
            {icon('file-code')}
            <span className="grow" title={active.path}>
              {active.path}
            </span>
            <small>{tr('Read-only')}</small>
            <Button
              name="go-to-file"
              title={tr('Open File')}
              click={() => send('hit', { index: active.index, action: 'open' })}
            />
            <Button name="close" title={tr('Close')} click={() => showPreview(false)} />
          </div>
          <div className="rs-code">
            {snippet?.index === active.index
              ? snippet.lines.map((line, i) => (
                  <div key={i} className={snippet.start + i + 1 === active.line ? 'selected' : ''}>
                    <small>{snippet.start + i + 1}</small>
                    <Highlight text={line} q={q} />
                  </div>
                ))
              : icon('loading codicon-modifier-spin')}
          </div>
        </aside>
      )}
    </main>
  )
}
