import { tr } from '../src/i18n'
import React, { useLayoutEffect, useRef, useState } from 'react'
import type { Location, PathChoice } from '../src/types'
import { icon, send, useMessages } from './common'

interface Result {
  choices: PathChoice[]
  prefix: string
  total: number
  partial?: boolean
  error?: string
}
let sequence = 0

export function AddressInput({ folder, close }: { folder: Location; close: () => void }) {
  const sep = folder.host || folder.path.startsWith('/') ? '/' : '\\'
  const initial = folder.path.endsWith(sep) ? folder.path : folder.path + sep
  const [text, setText] = useState(initial)
  const [result, setResult] = useState<Result>()
  const [index, setIndex] = useState(-1)
  const input = useRef<HTMLInputElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const request = useRef(0)
  const pendingTab = useRef(false)
  const [dismissed, setDismissed] = useState(false)
  const choices = result?.choices || []
  const active = index >= 0 ? index : result?.prefix && choices.length ? 0 : -1

  function change(value: string) {
    request.current = 0
    pendingTab.current = false
    setDismissed(false)
    setIndex(-1)
    setResult(undefined)
    setText(value)
  }
  function complete(item: PathChoice) {
    const value = item.path + (item.directory ? sep : '')
    if (value !== text) change(value)
    requestAnimationFrame(() => input.current?.setSelectionRange(value.length, value.length))
  }
  function open(value: string) {
    setDismissed(true)
    send('addressOpen', { text: value })
  }
  useMessages((m) => {
    if (m.type !== 'choices' || m.request !== request.current) return
    setResult(m)
    if (pendingTab.current && m.choices.length) complete(m.choices[0])
    pendingTab.current = false
  }, false)

  useLayoutEffect(() => () => send('closeSuggestions'), [])
  useLayoutEffect(() => {
    const id = ++sequence
    request.current = id
    const timer = setTimeout(() => send('suggest', { request: id, text }), 75)
    return () => {
      clearTimeout(timer)
      request.current = 0
    }
  }, [text])
  useLayoutEffect(() => {
    if (active >= 0) menu.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active, result])

  const keys = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.key === 'Process') return
    switch (event.key) {
      case 'Escape':
        close()
        break
      case 'Tab':
        if (event.shiftKey) return
        if (!result) pendingTab.current = true
        else if (choices.length) complete(choices[Math.max(0, active)])
        break
      case 'ArrowDown':
      case 'ArrowUp':
        setDismissed(false)
        if (choices.length) {
          const direction = event.key === 'ArrowDown' ? 1 : -1
          setIndex(
            active < 0
              ? direction > 0
                ? 0
                : choices.length - 1
              : (active + direction + choices.length) % choices.length,
          )
        }
        break
      case 'Enter':
        open(!dismissed && active >= 0 && (!result?.partial || index >= 0) ? choices[active].path : text)
        break
      default:
        if (event.ctrlKey && event.key.toLowerCase() === 'l') input.current?.select()
        else return
    }
    event.preventDefault()
    event.stopPropagation()
  }
  return (
    <>
      <input
        autoFocus
        ref={input}
        aria-label={tr('Path')}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={!dismissed}
        aria-controls="path-choices"
        aria-activedescendant={active >= 0 ? 'path-' + active : undefined}
        value={text}
        spellCheck={false}
        autoComplete="off"
        onFocus={(e) => e.target.select()}
        onBlur={close}
        onKeyDown={keys}
        onChange={(e) => change(e.currentTarget.value)}
      />
      {!dismissed && (
        <div className="suggestions" onMouseDown={(e) => e.preventDefault()}>
          <div role="listbox" aria-label={tr('Path suggestions')} id="path-choices" ref={menu}>
            {choices.map((item, i) => (
              <div
                role="option"
                id={'path-' + i}
                key={item.path}
                title={item.path}
                aria-selected={active === i}
                onMouseMove={() => setIndex(i)}
                onClick={() => open(item.path)}
              >
                {icon(item.directory ? 'folder' : 'file')}
                <span className="grow">
                  {item.name}
                  {item.directory ? sep : ''}
                </span>
                {i === active && <small>{tr('Tab to complete')}</small>}
              </div>
            ))}
          </div>
          {!choices.length && (
            <div className="suggestionHint" role="status">
              {!result
                ? tr('Reading folder…')
                : result.error ||
                  tr(result.partial ? 'No matches in loaded entries' : 'No matching files or folders')}
            </div>
          )}
          {result && result.total > choices.length && (
            <div className="suggestionHint">
              {tr('Showing the first {0} items. Keep typing to narrow the results', choices.length)}
            </div>
          )}
          {result?.partial && <div className="suggestionHint">{tr('Suggestions use loaded entries')}</div>}
        </div>
      )}
    </>
  )
}
