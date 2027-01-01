import React, { useEffect, useState } from 'react'
import { tr } from '../src/i18n'
import { localAddress, validPort, type Server, type Tunnel } from '../src/tunnels/types'
import { icon, send, useMessages } from './common'

export type Editor = { host: string; original?: Tunnel; inGroup?: boolean }

let seq = 0
export function TunnelForm({
  editor,
  servers,
  close,
  saved,
}: {
  editor: Editor
  servers: Server[]
  close: () => void
  saved: (host: string, id: string) => void
}) {
  const old = editor.original
  const [host, pick] = useState(editor.host)
  const [remote, setRemote] = useState(String(old?.remote || ''))
  const [local, setLocal] = useState(String(old?.local || ''))
  const [target, setTarget] = useState(old?.target || '127.0.0.1')
  const [name, setName] = useState(old?.name || '')
  const [advanced, expand] = useState(!!old && old.target !== '127.0.0.1')
  const [suggestion, suggest] = useState<number>()
  const [error, fail] = useState('')
  const [pending, setPending] = useState(0)
  const request = React.useRef(0)
  const server = servers.find((s) => s.host === host)
  const restart = !!old && ['Running', 'Starting', 'Reconnecting'].includes(old.phase)
  const preferred = Number(local || remote)
  const valid = validPort(Number(remote)) && validPort(preferred) && !!target.trim()
  const conflict = !!suggestion && suggestion !== preferred
  useEffect(() => {
    suggest(undefined)
    const id = (request.current = ++seq)
    if (valid) {
      const timer = setTimeout(() => send('preview', { id: old?.id, port: preferred, request: id }), 180)
      return () => clearTimeout(timer)
    }
  }, [preferred, valid, old?.id])
  useMessages((m) => {
    if (m.type === 'preview' && request.current === m.request) suggest(m.port)
    if (m.type === 'saved' && m.request === pending) saved(host, m.id)
    if (m.type === 'error' && (m.request === pending || m.request === request.current)) {
      fail(m.message)
      setPending(0)
    }
  }, false)
  const needConnection = !old && !server?.online
  return (
    <form
      className="tn-form"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !pending) close()
      }}
      onSubmit={(e) => {
        e.preventDefault()
        if (!valid || needConnection || pending || (local && conflict)) return
        const request = ++seq
        fail('')
        setPending(request)
        send('save', {
          id: old?.id,
          request,
          start: !old || restart,
          draft: { host, remote: Number(remote), local: Number(local), target: target.trim(), name },
        })
      }}
    >
      <div className="tn-fields">
        {!editor.inGroup && (
          <label className="tn-server">
            {tr('Server')}
            <select value={host} disabled={!!old || !!pending} onChange={(e) => pick(e.target.value)}>
              {servers
                .filter((s) => s.configured || s.host === host)
                .map((s) => (
                  <option key={s.host} value={s.host}>
                    {s.host}
                    {s.online ? '' : ' · ' + tr('Offline')}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label>
          {tr('Remote Port')}
          <input
            type="number"
            min="1"
            max="65535"
            placeholder="8888"
            autoFocus
            required
            value={remote}
            onChange={(e) => setRemote(e.target.value)}
          />
        </label>
        <label>
          {tr('Local Port')}
          <input
            type="number"
            min="1"
            max="65535"
            placeholder={tr('Auto')}
            value={local}
            onChange={(e) => setLocal(e.target.value)}
          />
        </label>
        <label className="tn-name">
          {tr('Name')}
          <input
            placeholder={tr('Optional')}
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {advanced && (
          <label className="tn-name">
            {tr('Remote Host')}
            <input
              required
              value={target}
              placeholder="127.0.0.1"
              onChange={(e) => setTarget(e.target.value)}
            />
          </label>
        )}
        <button
          type="button"
          aria-expanded={advanced}
          title={tr('Advanced')}
          aria-label={tr('Advanced')}
          className={'tool' + (advanced ? ' active' : '')}
          onClick={() => expand(!advanced)}
        >
          {icon('settings-gear')}
        </button>
        <div className="tn-submit">
          <button type="button" disabled={!!pending} onClick={close}>
            {tr('Cancel')}
          </button>
          {needConnection ? (
            <button
              className="primary"
              type="button"
              disabled={!server?.configured || server.connecting}
              onClick={() => send('connect', { host })}
            >
              {server?.connecting ? tr('Connecting') : tr('Connect')}
            </button>
          ) : (
            <button className="primary" type="submit" disabled={!valid || !!pending || (!!local && conflict)}>
              {old
                ? restart && server?.online
                  ? tr('Save and Restart')
                  : tr('Save Rule')
                : tr('Forward Port')}
            </button>
          )}
        </div>
      </div>
      {(suggestion || error || needConnection) && (
        <div className="tn-hint" aria-live="polite">
          {error ? (
            <span className="tn-error">{error}</span>
          ) : needConnection ? (
            tr('Connect to this server to start forwarding.')
          ) : conflict && local ? (
            <>
              <span className="tn-error">{tr('Port {0} is unavailable', preferred)}</span>
              <button type="button" className="tn-link" onClick={() => setLocal(String(suggestion))}>
                {tr('Use {0}', suggestion!)}
              </button>
            </>
          ) : suggestion ? (
            <>
              {conflict && <span>{tr('Port {0} is unavailable', preferred)} · </span>}
              {localAddress(suggestion)} {icon('arrow-small-right')} {target}:{remote}
            </>
          ) : null}
        </div>
      )}
    </form>
  )
}
