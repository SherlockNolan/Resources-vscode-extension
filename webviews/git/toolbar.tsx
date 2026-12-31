import React, { useState } from 'react'
import { tr } from '../../src/i18n'
import type { CommandProgress } from '../../src/git/model'
import { icon, send, useMessages } from '../common'
import { act, request } from './diff'
import './toolbar.css'

const labels = { fetch: 'Fetch', pull: 'Pull', push: 'Push', stash: 'Stash', refresh: 'Refresh' }
type Action = keyof typeof labels
type Phase = Exclude<CommandProgress, 'Finished'> | 'Preparing…' | 'Stopping…'

// Start column, landing column and tilt in the 16px icon.
const stashPapers = [
  [4, 7, -28],
  [12, 9, 25],
  [6, 8, -12],
  [13, 9, 33],
  [3.5, 6.5, -35],
  [10, 8, 15],
]

type SymbolOverride = 'cloud-upload' | 'warning'

function ActionIcon({ id }: { id: Action | SymbolOverride }) {
  if (id === 'warning') return icon(id)
  if (id === 'fetch' || id === 'cloud-upload')
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
        <path d="M6 12.5H4.25a2.75 2.75 0 0 1 0-5.5h.25a3.5 3.5 0 0 1 6.83-1" stroke="currentColor" />
        <circle cx="11.5" cy="11.5" r="4.5" fill="currentColor" />
        {/* Mirror only the arrow and its motion about the badge center (y = 11.5). */}
        <g className="gcloudWindow" transform={id === 'cloud-upload' ? 'translate(0 23) scale(1 -1)' : undefined}>
          <path className="gcloudArrow" d="M11.5 9v4.5m-2-2 2 2 2-2M11.5 0v4.5m-2-2 2 2 2-2" />
        </g>
      </svg>
    )
  if (id === 'stash')
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" overflow="visible">
        <g className="gstashPapers" strokeWidth=".75" strokeLinejoin="round" strokeLinecap="round">
          {stashPapers.map(([start, end, angle], i) => (
            <g
              key={i}
              style={
                {
                  '--index': i,
                  '--from': `${start}px`,
                  '--to': `${end}px`,
                  '--tilt': `${angle}deg`,
                } as React.CSSProperties
              }
            >
              <path d="M-2.55-3.15H.7L2.55-1.3v4.45h-5.1Z" />
              <path d="M.7-3.1v1.8h1.8M-1.3.05h2.55M-1.3 1.42H.5" strokeWidth=".55" />
            </g>
          ))}
        </g>
        <path
          className="gstashBox"
          d="M2.75 5.5v6.25A1.75 1.75 0 0 0 4.5 13.5h7a1.75 1.75 0 0 0 1.75-1.75V5.5ZM6.5 8.5h3"
        />
        <g className="gcommandLid">
          <rect className="gstashCap" x="1.5" y="2.5" width="13" height="3" rx="1" />
        </g>
      </svg>
    )
  return icon(id === 'refresh' ? 'refresh' : id === 'pull' ? 'arrow-down' : 'arrow-up')
}

export function useToolbarCommand<T extends string>() {
  const [pending, setPending] = useState<{ token: number; phase: Phase; id: T }>()
  const [failed, fail] = useState(false)
  useMessages((m) => {
    if (m.type !== 'commandProgress' && m.type !== 'error') return
    if (pending && pending.token === m.request && (m.type === 'error' || m.phase === 'Finished'))
      fail(m.type === 'error' || !!m.failed)
    setPending((prev) => {
      if (!prev || prev.token !== m.request) return prev
      if (m.type === 'error' || m.phase === 'Finished') return undefined
      if (prev.phase === 'Stopping…') return prev
      return prev.phase === m.phase ? prev : { ...prev, phase: m.phase }
    })
  }, false)
  const stop = () => {
    if (!pending || pending.phase === 'Stopping…') return
    setPending({ ...pending, phase: 'Stopping…' })
    send('cancelPush', { request: pending.token })
  }
  const start = (id: T, args = {}) => {
    if (pending) return
    const token = request()
    fail(false)
    setPending({ id, token, phase: 'Preparing…' })
    if (id === 'refresh') send('refresh', { request: token })
    else act(id, { ...args, request: token })
  }
  return { pending, start, stop, failed, fail }
}

export function ToolbarAction({ id }: { id: Exclude<Action, 'push' | 'stash'> }) {
  const { pending, start } = useToolbarCommand<typeof id>()
  return <CommandButton id={id} phase={pending?.phase} onClick={() => start(id)} />
}

export function CommandButton({
  id,
  phase,
  label = tr(labels[id]),
  text = label,
  symbol,
  disabled,
  hint,
  onClick,
  stopLabel,
}: {
  id: Action
  phase?: Phase
  label?: string
  text?: string
  symbol?: SymbolOverride
  disabled?: boolean
  hint?: string
  onClick: () => void
  stopLabel?: string
}) {
  const [preview, setPreview] = useState(false)
  const pending = !!phase
  const canStop = pending && !!stopLabel && phase !== 'Stopping…'
  const action = canStop ? stopLabel : label
  const description = phase && tr(phase)
  return (
    <button
      type="button"
      className="tool gcommand"
      data-command={id}
      data-progress={phase}
      data-preview={(!pending && preview) || undefined}
      disabled={disabled}
      aria-label={action}
      aria-description={description || hint}
      aria-busy={!!pending}
      aria-disabled={pending && !canStop ? true : undefined}
      title={description ? action + ' · ' + description : disabled && hint ? hint : label}
      onPointerEnter={(e) => {
        if (pending) return
        if (!disabled && id !== 'refresh' && e.pointerType !== 'touch') setPreview(true)
        const caption = e.currentTarget.querySelector('span')
        e.currentTarget.title =
          caption?.offsetWidth && caption.scrollWidth <= caption.clientWidth ? '' : label
      }}
      onPointerLeave={() => setPreview(false)}
      onClick={() => {
        setPreview(false)
        if (!pending || canStop) onClick()
      }}
    >
      <i className="gcommandIcon" aria-hidden="true">
        <ActionIcon id={symbol ?? id} />
      </i>
      {id !== 'refresh' && <span>{text}</span>}
    </button>
  )
}
