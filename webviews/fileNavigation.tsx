import React, { useLayoutEffect, useRef, useState } from 'react'
import { tr } from '../src/i18n'
import { keyOf, type FolderRow, type Location, type QuickAccess } from '../src/types'
import { Button, icon, send } from './common'

const fullName = (loc: Location) => (loc.host ? loc.host + ' · ' : '') + loc.path
const command = (action: string, folder: Location) => send('folderTree', { action, folder })

function Section({
  label,
  open = true,
  children,
}: {
  label: string
  open?: boolean
  children: React.ReactNode
}) {
  const [expanded, setExpanded] = useState(open)
  return (
    <>
      <button className="navGroup" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {icon(expanded ? 'chevron-down' : 'chevron-right')}
        <span>{label}</span>
      </button>
      {expanded && children}
    </>
  )
}

export function FileNavigation({
  folder,
  roots,
  remoteHome,
  quick,
  rows,
  reveal,
  go,
  width,
  resize,
}: {
  folder: Location
  roots: Location[]
  remoteHome?: Location
  quick: QuickAccess
  rows: FolderRow[]
  reveal: number
  go: (dest: Location) => void
  width: number
  resize: (width: number) => void
}) {
  const tree = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(true)
  const current = rows.findIndex((r) => r.selected)
  useLayoutEffect(() => {
    const pane = tree.current
    const node = pane?.children[current] as HTMLElement | undefined
    if (!pane || !node || !reveal) return
    const align = () => {
      const top = node.getBoundingClientRect().top - pane.getBoundingClientRect().top
      if (top < 0 || top + node.offsetHeight > pane.clientHeight)
        pane.scrollTop += top - pane.clientHeight * 0.55
      pane.scrollLeft = Math.max(0, rows[current].depth * 12 + 140 - pane.clientWidth)
    }
    align()
    const observer = new ResizeObserver(align)
    observer.observe(pane)
    return () => observer.disconnect()
  }, [reveal, current, expanded])
  const shortcut = (item: Location, glyph: string) => {
    const name = item.path
      .split(item.host || item.path.startsWith('/') ? '/' : '\\')
      .filter(Boolean)
      .at(-1)
    return (
      <button key={keyOf(item)} className="shortcut" title={fullName(item)} onClick={() => go(item)}>
        {icon(glyph)}
        <span>{glyph === 'home' ? item.path : name || item.path}</span>
        <small>{item.host || tr('Local')}</small>
      </button>
    )
  }
  function move(e: React.KeyboardEvent, row: FolderRow, index: number) {
    const { key } = e
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(key))
      return
    e.preventDefault()
    if (key === 'Enter' || key === ' ') {
      if (row.action) command('more', row.loc)
      else go(row.loc)
      return
    }
    if (!row.action && ((key === 'ArrowRight' && !row.expanded) || (key === 'ArrowLeft' && row.expanded))) {
      command('toggle', row.loc)
      return
    }
    let next = index
    if (key === 'Home') next = 0
    if (key === 'End') next = rows.length - 1
    if (key === 'ArrowUp') next--
    if (key === 'ArrowDown' || (key === 'ArrowRight' && rows[index + 1]?.depth > row.depth)) next++
    if (key === 'ArrowLeft' && row.depth > 0) while (next > 0 && rows[next].depth >= row.depth) next--
    ;(tree.current?.children[next] as HTMLElement | undefined)?.focus()
  }
  return (
    <aside className="fileNav" style={{ width }} aria-label={tr('File navigation')}>
      <div className="quickAccess">
        <div className="navHead">
          <button className="navGroup" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {icon(expanded ? 'chevron-down' : 'chevron-right')}
            <span>{tr('Quick Access')}</span>
          </button>
        </div>
        {expanded && (
          <div className="quickItems">
            {remoteHome && shortcut(remoteHome, 'home')}
            {roots[0] && shortcut(roots[0], 'home')}
            {roots.length > 1 && (
              <div className="quickDrives">
                {roots.slice(1).map((item) => (
                  <button key={keyOf(item)} title={item.path} onClick={() => go(item)}>
                    {icon('device-desktop')}
                    {item.path}
                  </button>
                ))}
              </div>
            )}
            {!!quick.projects.length && (
              <Section label={tr('Workspace') + ' · ' + quick.profile}>
                {quick.projects.map((item) => shortcut(item, 'folder-library'))}
              </Section>
            )}
            {!!quick.favorites.length && (
              <Section label={tr('Favorites')}>
                {quick.favorites.map((item) => shortcut(item, 'star-empty'))}
              </Section>
            )}
            {!!quick.recent.length && (
              <Section label={tr('Recent')} open={false}>
                {quick.recent.map((item) => shortcut(item, 'history'))}
              </Section>
            )}
          </div>
        )}
      </div>
      <div className="navHead">
        <span>{tr('Folders')}</span>
        <Button name="target" title={tr('Locate Current Folder')} click={() => command('locate', folder)} />
        <Button name="collapse-all" title={tr('Collapse All')} click={() => command('collapse', folder)} />
      </div>
      <div ref={tree} role="tree" aria-label={tr('Folders')} className="folderTree">
        {rows.map((row, i) => {
          const { loc, depth, action, selected } = row
          return (
            <div
              key={keyOf(loc) + (action ? 'more' : '')}
              className="navNode"
              role="treeitem"
              aria-level={depth + 1}
              aria-expanded={row.expanded}
              aria-selected={selected}
              aria-disabled={action === 'loading'}
              tabIndex={i === Math.max(current, 0) ? 0 : -1}
              style={{ paddingLeft: 5 + depth * 12 }}
              title={row.detail || fullName(loc)}
              onKeyDown={(e) => move(e, row, i)}
              onClick={() => (action ? command('more', loc) : go(loc))}
            >
              {!action && (
                <button
                  tabIndex={-1}
                  title={tr('Expand or collapse')}
                  className="twist"
                  onClick={(e) => {
                    e.stopPropagation()
                    command('toggle', loc)
                  }}
                >
                  {icon(row.expanded ? 'chevron-down' : 'chevron-right')}
                </button>
              )}
              {action
                ? icon(
                    action === 'loading'
                      ? 'loading codicon-modifier-spin'
                      : action === 'retry'
                        ? 'refresh'
                        : 'ellipsis',
                  )
                : depth === 0 && icon(loc.host ? 'remote' : 'device-desktop')}
              <span>{row.label}</span>
            </div>
          )
        })}
      </div>
      <div
        className="navResize"
        onPointerDown={(event) => {
          const start = event.clientX
          const move = (e: PointerEvent) => resize(Math.min(600, Math.max(155, width + e.clientX - start)))
          window.addEventListener('pointermove', move)
          window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), {
            once: true,
          })
        }}
      />
    </aside>
  )
}
