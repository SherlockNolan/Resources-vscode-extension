import React, { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { icon } from './common'
import './menu.css'

export type MenuTarget = {
  matchWidth?: boolean
  anchor: HTMLElement
  point?: { x: number; y: number }
  keyboard?: boolean
}
export function atPointer(e: React.MouseEvent): MenuTarget {
  e.preventDefault()
  e.stopPropagation()
  return { anchor: e.currentTarget as HTMLElement, point: { x: e.clientX, y: e.clientY } }
}

type Content = { children: React.ReactNode; className?: string }
export function MoreMenu({ title, children, className }: Content & { title: string }) {
  const [target, show] = useState<MenuTarget>()
  return (
    <>
      <button
        type="button"
        className="tool"
        title={title}
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={!!target}
        onClick={(e) => show(target ? undefined : { anchor: e.currentTarget, keyboard: !e.detail })}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            e.stopPropagation()
            show({ anchor: e.currentTarget, keyboard: true })
          }
        }}
      >
        {icon('ellipsis')}
      </button>
      {target && (
        <Menu target={target} className={className} close={() => show(undefined)}>
          {children}
        </Menu>
      )}
    </>
  )
}

export function MenuItem({
  label,
  checked,
  radio,
  disabled,
  shortcut,
  run,
}: {
  label: string
  checked?: boolean
  radio?: boolean
  disabled?: boolean
  shortcut?: string
  run: () => void
}) {
  return (
    <button
      role={checked === undefined ? 'menuitem' : radio ? 'menuitemradio' : 'menuitemcheckbox'}
      aria-checked={checked}
      tabIndex={-1}
      disabled={disabled}
      onClick={run}
    >
      {checked && icon('check')}
      <span>{label}</span>
      {shortcut && <kbd>{shortcut}</kbd>}
    </button>
  )
}

const enabled = 'button:not(:disabled)'
export function Menu({
  target,
  className = '',
  children,
  close,
}: Content & {
  target: MenuTarget
  close: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { anchor, point } = target
  useLayoutEffect(() => {
    const panel = ref.current!
    const place = () => {
      const box = anchor.getBoundingClientRect()
      if (target.matchWidth) panel.style.width = Math.max(box.width, 160) + 'px'
      const { width, height } = panel.getBoundingClientRect()
      const x = point
        ? point.x + width > innerWidth - 4
          ? point.x - width
          : point.x
        : target.matchWidth
          ? box.left
          : box.right - width
      const below = point?.y ?? box.bottom,
        above = point?.y ?? box.top
      const y = below + height > innerHeight - 4 && above > innerHeight - below ? above - height : below
      panel.style.left = Math.max(4, Math.min(x, innerWidth - width - 4)) + 'px'
      panel.style.top = Math.max(4, Math.min(y, innerHeight - height - 4)) + 'px'
    }
    place()
    const resize = new ResizeObserver(place)
    resize.observe(panel)
    const first = target.keyboard ? panel.querySelector<HTMLButtonElement>(enabled) : null
    const checked =
      target.matchWidth && target.keyboard
        ? panel.querySelector<HTMLButtonElement>('button[aria-checked="true"]:not(:disabled)')
        : null
    const focusTarget = checked ?? first ?? panel
    focusTarget.focus({ preventScroll: true })
    const outside = (e: Event) => {
      const node = e.target as Node
      if (!panel.contains(node) && (point || !anchor.contains(node))) close()
    }
    const scroll = (e: Event) => {
      if (e.target instanceof Element && e.target.contains(anchor)) close()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('scroll', scroll, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    return () => {
      resize.disconnect()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
    }
  }, [target])
  const dismiss = () => {
    close()
    anchor.focus({ preventScroll: true })
  }
  return createPortal(
    <div
      className={'resourcesMenu ' + className}
      role="menu"
      aria-label={anchor.getAttribute('aria-label') || anchor.title || undefined}
      ref={ref}
      tabIndex={-1}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onClick={(e) => {
        e.stopPropagation()
        if ((e.target as Element).closest(enabled)) dismiss()
      }}
      onMouseMove={(e) => {
        const item = (e.target as Element).closest<HTMLButtonElement>(enabled) ?? e.currentTarget
        if (document.activeElement !== item) item.focus({ preventScroll: true })
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault()
          dismiss()
          return
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
        e.preventDefault()
        const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>(enabled))
        const i = items.indexOf(document.activeElement as HTMLButtonElement)
        const next =
          e.key === 'Home' ? 0 : e.key === 'End' ? -1 : e.key === 'ArrowDown' ? i + 1 : Math.max(0, i) - 1
        items[(next + items.length) % items.length]?.focus()
      }}
    >
      {children}
    </div>,
    document.body,
  )
}
