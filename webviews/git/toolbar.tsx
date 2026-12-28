import React, { useState } from 'react'
import { tr } from '../../src/i18n'
import type { CommandProgress } from '../../src/git/model'
import { icon, send, useMessages } from '../common'
import { act, request } from './diff'
import './toolbar.css'

const labels = { fetch: 'Fetch', pull: 'Pull', push: 'Push', stash: 'Stash', refresh: 'Refresh' }
type Action = keyof typeof labels
type Phase = Exclude<CommandProgress, 'Finished'> | 'Preparing…' | 'Stopping…'

function ActionIcon({ id }: { id: Action }) {
  if (id === 'fetch')
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none">
        <path d="M6 12.5H4.25a2.75 2.75 0 0 1 0-5.5h.25a3.5 3.5 0 0 1 6.83-1" stroke="currentColor" />
        <circle cx="11.5" cy="11.5" r="4.5" fill="currentColor" />
        <path className="gcommandMotion gfetchArrow" d="M11.5 9v4.5m-2-2 2 2 2-2" />
      </svg>
    )
  if (id === 'stash')
    return (
      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor">
        <path d="M2.75 5.5v6.25A1.75 1.75 0 0 0 4.5 13.5h7a1.75 1.75 0 0 0 1.75-1.75V5.5M6.5 8.5h3" />
        <rect className="gcommandLid" x="1.5" y="2.5" width="13" height="3" rx="1" />
      </svg>
    )
  return icon(id === 'refresh' ? 'refresh' : id === 'pull' ? 'arrow-down' : 'arrow-up')
}

export function ToolbarAction({ id }: { id: Action }) {
  const [pending, setPending] = useState<{ token: number; phase: Phase }>()
  const [preview, setPreview] = useState(false)
  const label = tr(labels[id])
  const phase = pending?.phase
  const canStop = id === 'push' && !!pending && phase !== 'Stopping…'
  const action = canStop ? tr('Stop Push') : label
  const description = phase && tr(phase)
  useMessages((m) => {
    if (m.type !== 'commandProgress' && m.type !== 'error') return
    setPending((prev) => {
      if (!prev || prev.token !== m.request) return prev
      if (m.type === 'error' || m.phase === 'Finished') return undefined
      if (prev.phase === 'Stopping…') return prev
      return prev.phase === m.phase ? prev : { ...prev, phase: m.phase }
    })
  }, false)
  const start = () => {
    if (pending) {
      if (canStop) {
        setPending({ ...pending, phase: 'Stopping…' })
        send('cancelPush', { request: pending.token })
      }
      return
    }
    const token = request()
    setPreview(false)
    setPending({ token, phase: 'Preparing…' })
    if (id === 'refresh') send('refresh', { request: token })
    else act(id, { request: token })
  }
  return (
    <button
      type="button"
      className="tool gcommand"
      data-command={id}
      data-progress={phase}
      data-preview={preview || undefined}
      aria-label={action}
      aria-description={description}
      aria-busy={!!pending}
      aria-disabled={pending && !canStop ? true : undefined}
      title={description ? action + ' · ' + description : label}
      onPointerEnter={(e) => {
        if (!pending && id !== 'refresh' && e.pointerType !== 'touch') setPreview(true)
        const text = e.currentTarget.querySelector('span')
        if (!pending)
          e.currentTarget.title = text?.offsetWidth && text.scrollWidth <= text.clientWidth ? '' : label
      }}
      onPointerLeave={() => setPreview(false)}
      onClick={start}
    >
      <i className="gcommandIcon" aria-hidden="true">
        {!phase || phase === 'Running' || id === 'refresh' ? (
          <ActionIcon id={id} />
        ) : (
          icon(
            phase === 'Stopping…' ? 'stop-circle' : phase === 'Waiting for authorization' ? 'key' : 'watch',
          )
        )}
      </i>
      {id !== 'refresh' && <span>{label}</span>}
    </button>
  )
}
