import React, { useEffect, useRef } from 'react'
import { setDisplayLanguage } from '../src/i18n'

setDisplayLanguage(document.documentElement.lang)
declare function acquireVsCodeApi(): {
  postMessage: (m: unknown) => void
  getState: () => any
  setState: (s: unknown) => void
}
const vscode = acquireVsCodeApi()
export const saved = vscode.getState() || {}
export const persist = (state: unknown) => vscode.setState(state)
export const send = (type: string, payload: object = {}) => vscode.postMessage({ type, ...payload })
export function useMessages(listen: (m: any) => void, ready = true) {
  const callback = useRef(listen)
  callback.current = listen
  useEffect(() => {
    const onMessage = (e: MessageEvent) => callback.current(e.data)
    window.addEventListener('message', onMessage)
    if (ready) send('ready')
    return () => window.removeEventListener('message', onMessage)
  }, [ready])
}
export const icon = (name: string) => <i className={'codicon codicon-' + name} aria-hidden="true" />
export const searchToggles = [
  ['caseSensitive', 'case-sensitive', 'Match Case', 'c'],
  ['wholeWord', 'whole-word', 'Match Whole Word', 'w'],
  ['regex', 'regex', 'Use Regular Expression', 'r'],
] as const
export function CheckboxMark({ mixed = false, checked = true }: { mixed?: boolean; checked?: boolean }) {
  return (
    <span className="checkboxMark" aria-hidden="true">
      {mixed ? icon('remove') : checked && icon('check')}
    </span>
  )
}
export function Checkbox({
  mixed = false,
  ...props
}: Omit<React.ComponentPropsWithoutRef<'input'>, 'type'> & { mixed?: boolean }) {
  return (
    <span className="checkboxControl">
      <input
        {...props}
        type="checkbox"
        ref={(input) => {
          if (input) input.indeterminate = mixed
        }}
      />
      <CheckboxMark mixed={mixed} />
    </span>
  )
}
export function Button({
  name,
  title,
  click,
  disabled = false,
  active = false,
  label,
}: {
  name: string
  title: string
  click: () => void
  disabled?: boolean
  active?: boolean
  label?: string
}) {
  return (
    <button
      type="button"
      aria-label={title}
      title={title}
      onMouseEnter={
        label === title
          ? (e) => {
              // Compact toolbars hide labels and still need an icon tooltip.
              const text = e.currentTarget.querySelector('span')
              e.currentTarget.title = text?.offsetWidth && text.scrollWidth <= text.clientWidth ? '' : title
            }
          : undefined
      }
      className={'tool ' + (active ? 'active' : '')}
      onClick={click}
      disabled={disabled}
    >
      {icon(name)}
      {label && <span>{label}</span>}
    </button>
  )
}
export function size(n?: number) {
  if (n == null || !Number.isFinite(n)) return '—'
  const i = Math.max(0, Math.min(4, Math.floor(Math.log2(n || 1) / 10)))
  return (n / 1024 ** i).toFixed(i ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][i]
}
