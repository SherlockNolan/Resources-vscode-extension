import React, { useEffect, useRef, useState } from 'react'
import type { State } from '../../src/git/model'
import { primaryPush, type PushAction, type Publication } from '../../src/git/pushModel'
import { tr } from '../../src/i18n'
import { icon, send, useMessages } from '../common'
import { Menu, MenuItem, type MenuTarget } from '../menu'
import { act, request } from './diff'

function PublishDialog({
  state,
  close,
  submit,
}: {
  state: State
  close: () => void
  submit: (form: Publication) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [users, setUsers] = useState<{ id: string; label: string }[]>([])
  const [user, choose] = useState('')
  const [owner, setOwner] = useState('')
  const [privateRepo, setPrivate] = useState(true)
  const [snapshot] = useState({ head: state.head, local: state.branch })
  const changed = snapshot.head !== state.head || snapshot.local !== state.branch
  const [token] = useState(() => request())
  useMessages((m) => {
    if (m.type === 'publishAccounts' && m.request === token) {
      setUsers(m.accounts)
      choose(m.accounts[0]?.id || '')
    }
  }, false)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    send('publishAccounts', { request: token })
    return () => dialog.close()
  }, [token])
  const username = users.find((x) => x.id === user)?.label
  const submitForm = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (changed || !state.head) return
    const data = new FormData(e.currentTarget)
    const text = (name: string) => String(data.get(name) || '').trim()
    submit({
      ...snapshot,
      account: user,
      owner: owner.trim(),
      name: text('name'),
      branch: text('branch'),
      remote: text('remote'),
      description: text('description'),
      private: privateRepo,
      track: data.has('track'),
    })
  }
  return (
    <dialog
      className="gpublish"
      ref={ref}
      aria-labelledby="publish-title"
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form onSubmit={submitForm}>
        <header className="row">
          {icon('github')}
          <h2 id="publish-title" className="grow">
            {tr('Publish to GitHub')}
          </h2>
          <button type="button" className="tool" aria-label={tr('Cancel')} onClick={close}>
            {icon('close')}
          </button>
        </header>
        <div className="gpublishLocation">
          {state.host || tr('Local')} · {state.path}
        </div>
        <label>
          {tr('GitHub Account')}
          <select
            value={user}
            onChange={(e) => {
              choose(e.target.value)
              setOwner('')
            }}
          >
            {users.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
            {!users.length && <option value="">{tr('Sign in with GitHub')}</option>}
          </select>
        </label>
        <div className="gpublishPair">
          <label>
            {tr('Owner')}
            <input
              value={owner}
              placeholder={username || tr('Personal account')}
              onChange={(e) => setOwner(e.target.value)}
              maxLength={39}
              aria-description={tr('Leave empty for your account, or enter an organization.')}
            />
          </label>
          <label>
            {tr('Repository name')}
            <input
              name="name"
              autoFocus
              required
              maxLength={100}
              pattern="[A-Za-z0-9._\-]+"
              defaultValue={state.path
                .split(/[\\/]/)
                .pop()
                ?.replace(/[^a-z0-9._-]+/gi, '-')}
            />
          </label>
        </div>
        <label>
          {tr('Description (optional)')}
          <input name="description" maxLength={350} />
        </label>
        <label>
          {tr('Visibility')}
          <select
            value={privateRepo ? 'private' : 'public'}
            onChange={(e) => setPrivate(e.target.value === 'private')}
          >
            <option value="private">{tr('Private')}</option>
            <option value="public">{tr('Public')}</option>
          </select>
        </label>
        {!privateRepo && <div role="alert">{tr('Anyone can see the pushed history.')}</div>}
        <div className="gpublishPair">
          <label>
            {tr('Remote name')}
            <input
              required
              name="remote"
              defaultValue={state.remotes.includes('origin') ? 'github' : 'origin'}
            />
          </label>
          <label>
            {tr('Remote branch')}
            <input required name="branch" defaultValue={snapshot.local} />
          </label>
        </div>
        <label className="row">
          <input type="checkbox" name="track" defaultChecked />
          {tr('Set as upstream')}
        </label>
        {changed && <div role="alert">{tr('Branch or commit changed. Select the operation again.')}</div>}
        <footer className="row">
          <span className="grow">
            {icon('git-branch')}
            {snapshot.local}
          </span>
          <button type="button" onClick={close}>
            {tr('Cancel')}
          </button>
          <button type="submit" disabled={changed} className="primary">
            {tr('Review and Publish…')}
          </button>
        </footer>
      </form>
    </dialog>
  )
}

export function PushButton({
  state,
  openPublish,
  clearPublish,
}: {
  state: State
  openPublish: boolean
  clearPublish: () => void
}) {
  const [popup, show] = useState<MenuTarget>()
  const [form, display] = useState(false)
  const [pending, setPending] = useState<{ token: number; id: PushAction; stopping?: boolean }>()
  const [failed, fail] = useState(false)
  useEffect(() => fail(false), [state.branch, state.upstream, state.remotes.join('\n')])
  const primary = primaryPush(state)
  const ahead = Number(/^\+(\d+)/.exec(state.ahead || '')?.[1] || 0)
  const normal =
    primary === 'publishGithub'
      ? tr('Publish to GitHub')
      : primary === 'publishBranch'
        ? tr('Publish Branch')
        : tr('Push')
  const status: Partial<Record<PushAction, string>> = {
    publishGithub: 'Publishing…',
    fetchUpstream: 'Fetching…',
    sync: 'Syncing…',
    syncFork: 'Syncing…',
    pushAccount: 'Authorizing…',
    pullRequest: 'Creating Pull Request…',
  }
  const label = pending?.stopping ? tr('Stopping…') : pending ? tr(status[pending.id] ?? 'Pushing…') : normal
  const noHead = !state.head || state.branch === '(detached)'
  const noRemote = !state.remotes.length
  useMessages((m) => {
    if ((m.type === 'pushDone' || m.type === 'error') && pending && pending.token === m.request) {
      setPending(undefined)
      fail(m.type === 'error' || !!m.failed)
    }
  }, false)
  const close = () => {
    display(false)
    clearPublish()
  }
  const start = (id: PushAction, form?: Publication) => {
    if (pending) return
    if (id === 'publishGithub' && !form) {
      display(true)
      return
    }
    const token = request()
    setPending({ token, id })
    fail(false)
    act(id, { request: token, form })
  }
  const item = (id: PushAction, label: string, disabled = false) => (
    <MenuItem label={tr(label)} disabled={disabled} run={() => start(id)} />
  )
  const title = pending
    ? tr(status[pending.id] ? 'Cancel' : 'Stop Push')
    : noHead
      ? tr('Create or switch to a branch with a commit first.')
      : normal
  return (
    <>
      <div className="gpush" role="group" aria-label={tr('Push')}>
        <button
          className="tool gcommand"
          data-command="push"
          type="button"
          aria-busy={!!pending}
          aria-description={pending ? label : state.upstream || undefined}
          title={title}
          aria-label={title}
          disabled={!pending && noHead}
          aria-disabled={pending?.stopping}
          onClick={() => {
            if (!pending) start(primary === 'publishGithub' ? primary : 'push')
            else if (!pending.stopping) {
              setPending({ ...pending, stopping: true })
              send('cancelPush', { request: pending.token })
            }
          }}
        >
          {icon(
            pending
              ? pending.stopping
                ? 'stop-circle'
                : 'loading codicon-modifier-spin'
              : failed
                ? 'warning'
                : primary === 'push'
                  ? 'arrow-up'
                  : 'cloud-upload',
          )}
          <span>
            {label}
            {!pending && primary === 'push' && ahead > 0 ? ' ' + ahead : ''}
          </span>
        </button>
        <button
          className="tool"
          type="button"
          disabled={!!pending}
          aria-label={tr('Push Options')}
          title={tr('Push Options')}
          aria-haspopup="menu"
          aria-expanded={!!popup}
          onClick={(e) => show(popup ? undefined : { anchor: e.currentTarget, keyboard: !e.detail })}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              show({ anchor: e.currentTarget, keyboard: true })
            }
          }}
        >
          {icon('chevron-down')}
        </button>
      </div>
      {popup && (
        <Menu target={popup} close={() => show(undefined)} className="gmenu">
          {item('push', 'Push', noHead || noRemote)}
          {item('pushTo', 'Push to…', noHead || noRemote)}
          {item('publishBranch', 'Publish Branch…', noHead || noRemote)}
          {item('publishGithub', 'Publish to GitHub…', noHead)}
          {item('sync', 'Sync Changes…', noHead || !state.upstream)}
          <hr />
          {item('fork', 'Push to Fork…', noHead || noRemote)}
          {item('fetchUpstream', 'Fetch Upstream', noRemote)}
          {item('syncFork', 'Sync Fork…', noRemote)}
          {item('pullRequest', 'Create Pull Request…', noHead || noRemote)}
          <hr />
          {item('force', 'Force Push with Lease', !state.upstream || noHead)}
          {item('pushAccount', 'Push Account…', noRemote)}
        </Menu>
      )}
      {(form || openPublish) && !pending && (
        <PublishDialog
          state={state}
          close={close}
          submit={(form) => {
            close()
            start('publishGithub', form)
          }}
        />
      )}
    </>
  )
}
