import React, { useLayoutEffect, useRef, useState } from 'react'
import { tr } from '../src/i18n'
import { keyOf, type FolderRow, type Location, type QuickAccess } from '../src/types'
import { Button, icon, send } from './common'

const fullName = (loc: Location) => (loc.host ? loc.host + ' · ' : '') + loc.path
const command = (action: string, folder: Location) => send('folderTree', { action, folder })

type Section = 'quick' | 'workspace' | 'favorites' | 'recent' | 'folders'
export type NavLayout = {
  width: number
  collapsed: Section[]
  quickHeight?: number
}
export const defaultNavWidth = 226

type Drag = { x: number; y: number; width?: number; height?: number }
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))

export function FileNavigation({
  folder,
  roots,
  remoteHome,
  quick,
  rows,
  reveal,
  go,
  layout,
  save,
}: {
  folder: Location
  roots: Location[]
  remoteHome?: Location
  quick: QuickAccess
  rows: FolderRow[]
  reveal: number
  go: (dest: Location) => void
  layout: NavLayout
  save: (layout: NavLayout) => void
}) {
  const tree = useRef<HTMLDivElement>(null)
  const nav = useRef<HTMLElement>(null)
  const drag = useRef<Drag>(undefined)
  const [draft, setDraft] = useState<NavLayout>()
  const { width, quickHeight, collapsed } = draft ?? layout
  const quickOpen = !collapsed.includes('quick')
  const quickPane = useRef<HTMLDivElement>(null)
  const expanded = !collapsed.includes('folders')
  const toggle = (id: Section) =>
    save({
      ...layout,
      collapsed: collapsed.includes(id) ? collapsed.filter((item) => item !== id) : [...collapsed, id],
    })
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

  function heading(id: Section, title: string) {
    const open = !collapsed.includes(id)
    return (
      <button className="navGroup" aria-expanded={open} onClick={() => toggle(id)}>
        {icon(open ? 'chevron-down' : 'chevron-right')}
        <span>{title}</span>
      </button>
    )
  }
  function group(id: Section, title: string, items: Location[], glyph: string) {
    if (!items.length) return null
    return (
      <div className="quickGroup">
        {heading(id, title)}
        {!collapsed.includes(id) && (
          <div className="quickChildren">{items.map((item) => shortcut(item, glyph))}</div>
        )}
      </div>
    )
  }

  function resized(d: Omit<Drag, 'x' | 'y'>, dx: number, dy: number): NavLayout {
    const next = { ...layout }
    if (d.width !== undefined && dx) {
      const limit = Math.min(600, Math.floor(nav.current!.parentElement!.clientWidth * 0.48))
      next.width = clamp(d.width + dx, Math.min(155, limit), limit)
    }
    if (d.height !== undefined && dy) {
      const min = parseFloat(getComputedStyle(quickPane.current!).minHeight)
      next.quickHeight = clamp(d.height + dy, min, nav.current!.clientHeight - min)
    }
    return next
  }
  function cancel() {
    drag.current = undefined
    setDraft(undefined)
  }
  function handle(between: boolean) {
    const measure = (corner = false) => ({
      width: !between || corner ? nav.current!.offsetWidth : undefined,
      height: between ? quickPane.current!.offsetHeight : undefined,
    })
    const reset = () =>
      save(between ? { ...layout, quickHeight: undefined } : { ...layout, width: defaultNavWidth })
    return (
      <div
        className={between ? 'navDivider' : 'navResize'}
        role="separator"
        aria-orientation={between ? 'horizontal' : 'vertical'}
        aria-label={
          between ? tr('Resize {0} and {1}', tr('Quick Access'), tr('Folders')) : tr('Resize file navigation')
        }
        tabIndex={0}
        onDoubleClick={reset}
        onKeyDown={(e) => {
          if (e.key === 'Escape') return cancel()
          if (e.key === 'Enter') return reset()
          const step = e.shiftKey ? 32 : 8
          const [less, more] = between ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight']
          const diff = e.key === less ? -step : e.key === more ? step : 0
          if (!diff) return
          e.preventDefault()
          save(resized(measure(), diff, diff))
        }}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return
          // Keep the junction hovered during the drag, even at a size limit.
          const target = e.target as HTMLElement
          target.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY, ...measure(target.classList.contains('navJunction')) }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (d && e.isPrimary && (e.target as HTMLElement).hasPointerCapture(e.pointerId))
            setDraft(resized(d, e.clientX - d.x, e.clientY - d.y))
        }}
        onPointerUp={(e) => {
          const d = drag.current
          if (!d || !e.isPrimary) return
          save(resized(d, e.clientX - d.x, e.clientY - d.y))
          cancel()
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
      >
        {between && <span className="navJunction" aria-hidden="true" />}
      </div>
    )
  }

  return (
    <aside ref={nav} className="fileNav" style={{ width }} aria-label={tr('File navigation')}>
      <div
        ref={quickPane}
        className={'quickAccess' + (quickOpen ? ' expanded' : '') + (expanded ? '' : ' fill')}
        style={quickOpen && expanded && quickHeight ? { height: quickHeight, maxHeight: 'none' } : undefined}
      >
        <div className="navHead">{heading('quick', tr('Quick Access'))}</div>
        {quickOpen && (
          <div className="navViewport">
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

              {group('workspace', tr('Workspace') + ' · ' + quick.profile, quick.projects, 'folder-library')}
              {group('favorites', tr('Favorites'), quick.favorites, 'star-empty')}
              {group('recent', tr('Recent'), quick.recent, 'history')}
            </div>
          </div>
        )}
      </div>
      <div className="navHead folderHeading">
        {quickOpen && expanded && handle(true)}
        {heading('folders', tr('Folders'))}
        <Button
          name="target"
          title={tr('Locate Current Folder')}
          click={() => {
            if (!expanded) toggle('folders')
            command('locate', folder)
          }}
        />
        <Button name="collapse-all" title={tr('Collapse All')} click={() => command('collapse', folder)} />
      </div>
      {expanded && (
        <div className="navViewport">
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
        </div>
      )}
      {handle(false)}
    </aside>
  )
}
