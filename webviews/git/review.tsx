import React, { useEffect, useRef, useState } from 'react'
import type { GitPrompt } from '../../src/git/dialog'
import { tr } from '../../src/i18n'
import { icon, send, useMessages } from '../common'
import { useBackdropDismiss } from './dialog'
import './review.css'

type Review = GitPrompt & { id: string }

export function GitReviews() {
  const [current, set] = useState<Review>()
  useMessages((m) => {
    if (m.type === 'gitDialog') set(m)
    if (m.type === 'gitDialogClose') set((prev) => (prev?.id === m.id ? undefined : prev))
  }, false)
  return current ? <ReviewDialog key={current.id} prompt={current} /> : null
}

function ReviewDialog({ prompt }: { prompt: Review }) {
  const { id, kind, title, detail, buttons } = prompt
  const ref = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const answer = (choice?: number) => {
    if (!ref.current?.open) return
    ref.current.close()
    send('gitDialogReply', { id, choice })
  }
  const dismiss = () => answer()
  const backdrop = useBackdropDismiss(dismiss)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    // Enter should never grant access, retry a push or rewrite history by default.
    cancel.current?.focus({ preventScroll: true })
    return () => dialog.close()
  }, [])
  const [context, ...output] = detail.split('\n\n')
  const list = buttons.length > 1
  return (
    <dialog
      className="greview"
      data-kind={kind}
      ref={ref}
      aria-labelledby="greview-title"
      aria-describedby="greview-detail"
      {...backdrop}
      onCancel={(e) => {
        e.preventDefault()
        dismiss()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        {icon(kind === 'error' ? 'error' : kind === 'access' ? 'shield' : 'git-branch')}
        <h2 id="greview-title">{title}</h2>
        <button className="tool" aria-label={tr('Close')} onClick={dismiss}>
          {icon('close')}
        </button>
      </header>
      <div className="greviewBody">
        <div id="greview-detail">{context}</div>
        {!!output.length && <pre tabIndex={0}>{output.join('\n\n')}</pre>}
        {list && (
          <div className="greviewChoices">
            {buttons.map((text, index) => (
              <button key={index} onClick={() => answer(index)}>
                <span>{text}</span>
                {icon('chevron-right')}
              </button>
            ))}
          </div>
        )}
      </div>
      <footer>
        {!list && (
          <button className="primary" onClick={() => answer(0)}>
            {buttons[0]}
          </button>
        )}
        <button ref={cancel} className="greviewCancel" onClick={dismiss}>
          {tr('Cancel')}
        </button>
      </footer>
    </dialog>
  )
}
