import React, { useState, useRef } from 'react'
import { tr } from '../src/i18n'
import { type Query, emptyQuery, type Scope } from '../src/files/query'
import { Button, Checkbox, icon, useMessages, send } from './common'
import { ScopeSelect } from './resourceControls'
import type { ResourceScope } from '../src/types'
import './search.css'

type Hit = { index: number; label: string; path: string; line?: number; excerpt?: string; directory: boolean }
function ResultGroup({ scope, list, issue }: { scope: Scope; list: Hit[]; issue: string[] }) {
  const [visible, show] = useState(100)
  const [open, expand] = useState(true)
  return (
    <section className="rs-group">
      <button className="rs-head" aria-expanded={open} onClick={() => expand(!open)}>
        {icon(open ? 'chevron-down' : 'chevron-right')}
        {icon(scope.host ? 'remote' : 'device-desktop')}
        <strong>{scope.host || tr('Local')}</strong>
        <span title={scope.path}>{scope.path}</span>
        <small>{list.length}</small>
      </button>
      {!!issue.length && (
        <div className="rs-warning">
          {icon('warning')}
          {tr('Partial results')} · {issue.join(' · ')}
        </div>
      )}
      {open &&
        list.slice(0, visible).map((hit) => {
          const act = (action: string) => send('hit', { index: hit.index, action })
          return (
            <div className="rs-hit" key={hit.index}>
              <button
                title={hit.path}
                onClick={() => act('open')}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && ['c', 'x'].includes(e.key)) {
                    e.preventDefault()
                    act(e.key === 'c' ? 'copy' : 'cut')
                  }
                }}
              >
                {icon(hit.directory ? 'folder' : hit.line ? 'file-code' : 'file')}
                <span>
                  <span>
                    {hit.label}
                    {hit.line ? '  ·  ' + hit.line : ''}
                  </span>{' '}
                  <small>{hit.path.slice(0, -hit.label.length)}</small>
                  {hit.line && <code>{hit.excerpt}</code>}
                </span>
              </button>
              <Button name="copy" title={tr('Copy')} click={() => act('copy')} />
              <Button name="go-to-file" title={tr('Show in Files')} click={() => act('locate')} />
            </div>
          )
        })}
      {open && list.length > visible && (
        <button className="rs-more" onClick={() => show(visible + 200)}>
          {tr('Show More')}
        </button>
      )}
    </section>
  )
}

export function SearchPage({ sidebar }: { sidebar: boolean }) {
  const [q, change] = useState<Query>({ ...emptyQuery, content: sidebar, ignore: sidebar })
  const [roots, setRoots] = useState<Scope[]>([])
  const [scope, setScope] = useState<ResourceScope>()
  const [profile, title] = useState('')
  const [ids, choose] = useState<string[]>([])
  const [running, busy] = useState(false)
  const [finished, end] = useState(false)
  const [advanced, expand] = useState(!sidebar)
  const [results, update] = useState<Record<string, Hit[]>>({})
  const [issues, warn] = useState<Record<string, string[]>>({})
  const [canceled, stop] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const count = Object.values(results).reduce((n, h) => n + h.length, 0)
  const set = (patch: Partial<Query>) => change({ ...q, ...patch })
  const reset = () => {
    end(false)
    stop(false)
    update({})
    warn({})
  }
  useMessages((m) => {
    if (m.type === 'scopes') {
      setRoots(m.roots)
      title(m.profile)
      setScope(m.scope)
      choose(m.initial?.ids ?? m.roots.map((x: Scope) => x.id))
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
  })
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
  const enabled = ids.length > 0 && (!q.content || !!q.text)
  const toggle = (group: Scope[]) => {
    const on = group.every((r) => ids.includes(r.id))
    choose(
      on
        ? ids.filter((id) => !group.some((r) => r.id === id))
        : [...new Set([...ids, ...group.map((r) => r.id)])],
    )
  }
  const matches = roots.filter((r) => results[r.id] || issues[r.id])
  return (
    <main className={'rs-search ' + (sidebar ? 'rs-side' : 'rs-full')}>
      <form
        ref={form}
        onSubmit={(e) => {
          e.preventDefault()
          if (enabled) send('run', { q, ids })
        }}
      >
        <header>
          {!sidebar && (
            <>
              <button type="button" aria-pressed={!q.content} onClick={() => set({ content: false })}>
                {tr('Files')}
              </button>
              <button
                type="button"
                aria-pressed={q.content}
                onClick={() => set({ content: true, kind: 'any' })}
              >
                {tr('Contents')}
              </button>
            </>
          )}
          <span />
          <Button name="go-to-file" title={tr('Go to File')} click={() => send('quickFile')} />
          <Button name="database" title={tr('Manage Search Cache')} click={() => send('cache')} />
          {sidebar && (
            <Button
              name="open-preview"
              title={tr('Open Full Search')}
              click={() => send('openPage', { q, ids })}
            />
          )}
        </header>
        <div className="rs-run">
          <div className="query row">
            <input
              autoFocus
              ref={input}
              value={q.content ? q.text : q.name}
              aria-label={tr('Search')}
              placeholder={q.content ? tr('Search contents…') : tr('Search file names…')}
              onChange={(e) => set(q.content ? { text: e.target.value } : { name: e.target.value })}
            />
            {(
              [
                ['caseSensitive', 'case-sensitive', tr('Match Case')],
                ['wholeWord', 'whole-word', tr('Match Whole Word')],
                ['regex', 'regex', tr('Use Regular Expression')],
              ] as const
            ).map(([key, glyph, label]) => (
              <Button
                key={key}
                name={glyph}
                title={label}
                active={q[key]}
                click={() => {
                  set({ [key]: !q[key] })
                  input.current?.focus()
                }}
              />
            ))}
          </div>
          {running ? (
            <Button name="debug-stop" title={tr('Cancel')} click={() => send('cancel')} />
          ) : (
            <button className="rs-submit" disabled={!enabled} aria-label={tr('Search')} type="submit">
              {icon('search')}
            </button>
          )}
          <Button name="filter" title={tr('Filters')} active={advanced} click={() => expand(!advanced)} />
        </div>
        {advanced && (
          <>
            <div className="rs-filter">
              {q.content && field('name', tr('File Name'))}
              {field('include', tr('Files to Include'), 'text', 'src/**, tests/**')}
              {field('exclude', tr('Files to Exclude'), 'text', '**/dist/**')}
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
              {!sidebar && (
                <>
                  {field('minimum', tr('Min KB'), 'number')}
                  {field('maximum', tr('Max KB'), 'number')}
                  {field('after', tr('Modified From'), 'date')}
                  {field('before', tr('Modified Through'), 'date')}
                </>
              )}
            </div>
            <div className="rs-checks">
              <label>
                <Checkbox checked={q.hidden} onChange={(e) => set({ hidden: e.target.checked })} />
                {tr('Hidden Files')}
              </label>
              <label>
                <Checkbox checked={q.ignore} onChange={(e) => set({ ignore: e.target.checked })} />
                {tr('Use Ignore Files')}
              </label>
            </div>
          </>
        )}
        {scope && (
          <div className="row rs-scopeTools">
            <ScopeSelect scope={scope} />
            <Button
              name="save"
              title={tr('Save Search')}
              disabled={!ids.length}
              click={() => send('saveSearch', { q, ids })}
            />
            <Button name="book" title={tr('Saved Searches')} click={() => send('savedSearches')} />
          </div>
        )}
        <details open={!sidebar} className="rs-scopes">
          <summary>
            {tr('Locations')} · {ids.length} / {roots.length} · {profile}
          </summary>
          {[...new Set(roots.map((x) => x.host))].map((host) => {
            const group = roots.filter((r) => r.host === host)
            const n = group.filter((r) => ids.includes(r.id)).length
            return (
              <div key={host}>
                <label>
                  <Checkbox
                    checked={n === group.length}
                    mixed={n > 0 && n < group.length}
                    onChange={() => toggle(group)}
                  />
                  {icon(host ? 'remote' : 'device-desktop')}
                  <strong>{host || tr('Local')}</strong>
                  {!group[0].online && <small>{tr('Disconnected')}</small>}
                </label>
                {group.map((root) => (
                  <label key={root.id} title={root.path}>
                    <Checkbox checked={ids.includes(root.id)} onChange={() => toggle([root])} />
                    <span>{root.path}</span>
                  </label>
                ))}
              </div>
            )
          })}
        </details>
      </form>
      <article>
        {running || finished ? (
          <div role="status">
            {running ? icon('loading codicon-modifier-spin') : icon('list-flat')} {tr('{0} results', count)}
            {canceled && ' · ' + tr('Canceled')}
          </div>
        ) : (
          <div className="rs-empty">
            {icon('search')}
            <span>
              {!roots.length
                ? tr('Add a folder to a workspace to search.')
                : q.content
                  ? tr('Search text across selected folders')
                  : tr('Find files across selected folders')}
            </span>
          </div>
        )}
        {matches.map((r) => (
          <ResultGroup key={r.id} scope={r} list={results[r.id] ?? []} issue={issues[r.id] ?? []} />
        ))}
      </article>
    </main>
  )
}
