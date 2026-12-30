import React, { useState } from 'react'
import { icon } from './common'
import { Menu, MenuItem, type MenuTarget } from './menu'

type Option<T extends string> = { value: T; label: string; disabled?: boolean }

export function Dropdown<T extends string>({
  label,
  options,
  value,
  change,
  className = '',
  children,
}: {
  label: string
  options: readonly Option<T>[]
  value: T
  change: (value: T) => void
  className?: string
  children?: React.ReactNode
}) {
  const [target, show] = useState<MenuTarget>()
  const open = (anchor: HTMLElement, keyboard: boolean) => show({ anchor, keyboard, matchWidth: true })
  const text = options.find((item) => item.value === value)?.label ?? label
  return (
    <>
      <button
        type="button"
        className={'resourceDropdown ' + className}
        aria-label={label + ' · ' + text}
        aria-haspopup="menu"
        aria-expanded={!!target}
        onClick={(e) => (target ? show(undefined) : open(e.currentTarget, !e.detail))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            open(e.currentTarget, true)
          }
        }}
      >
        <span>{text}</span>
        {icon('chevron-down')}
      </button>
      {target && (
        <Menu className="resourceDropdownMenu" target={target} close={() => show(undefined)}>
          {options.map((item) => (
            <MenuItem
              key={item.value}
              radio
              label={item.label}
              checked={item.value === value}
              disabled={item.disabled}
              run={() => change(item.value)}
            />
          ))}
          {children && (
            <>
              <hr />
              {children}
            </>
          )}
        </Menu>
      )}
    </>
  )
}
