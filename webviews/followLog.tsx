import React, { useRef, useState, useLayoutEffect } from 'react'
import { tr } from '../src/i18n'
import { Button, send, useMessages } from './common'
export function FollowLog() {
  const [text, setText] = useState(''),
    [label, source] = useState(''),
    [notice, warn] = useState('')
  const [paused, pause] = useState(false),
    [stopped, stop] = useState(false)
  const box = useRef<HTMLPreElement>(null),
    following = useRef(true)
  useMessages((m) => {
    if (m.type === 'source') source(m.text)
    if (m.type === 'notice' || m.type === 'stopped') warn(m.text)
    if (m.type === 'stopped') stop(true)
    if (m.type === 'append') {
      warn('')
      setText((prev) => (prev + m.text).slice(-2097152).split('\n').slice(-m.limit).join('\n'))
    }
  })
  function bottom() {
    following.current = true
    if (box.current) box.current.scrollTop = box.current.scrollHeight
  }
  useLayoutEffect(() => {
    if (following.current) bottom()
  }, [text])
  return (
    <main style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <div className="row toolbar">
        <span style={{ flex: 1, textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
          {label}
        </span>
        <Button
          name={paused ? 'play' : 'debug-pause'}
          title={paused ? tr('Continue') : tr('Pause')}
          disabled={stopped}
          click={() => {
            pause(!paused)
            send('pause', { paused: !paused })
          }}
        />
        <Button name="clear-all" title={tr('Clear')} click={() => setText('')} />
        <Button name="arrow-down" title={tr('Jump to Bottom')} click={bottom} />
      </div>
      {notice && <div className="rs-warning">{notice}</div>}
      <pre
        ref={box}
        style={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          fontFamily: 'var(--vscode-editor-font-family)',
          fontSize: 'var(--vscode-editor-font-size)',
          padding: '0 12px',
          userSelect: 'text',
        }}
        onScroll={(e) => {
          const b = e.currentTarget
          following.current = b.scrollHeight - b.scrollTop - b.clientHeight < 12
        }}
      >
        {text}
      </pre>
    </main>
  )
}
