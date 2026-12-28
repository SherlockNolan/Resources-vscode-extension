import React, { useEffect, useRef, useState } from 'react'
import type { State } from '../../src/git/model'
import {
  primaryPush,
  tracking,
  type PushAction,
  type Publication,
  type PushDestination,
} from '../../src/git/pushModel'
import { tr } from '../../src/i18n'
import { icon, send, useMessages } from '../common'
import { Menu, MenuItem, type MenuTarget } from '../menu'
import { request } from './diff'
import { useBackdropDismiss } from './dialog'
import { CommandButton, useToolbarCommand } from './toolbar'

type Choice = { id: string; label: string }
type DestinationAction = 'pushTo' | 'publishBranch'

function PublishDialog({
  state,
  draft,
  close,
  submit,
}: {
  state: State
  draft?: Publication
  close: (draft: Publication) => void
  submit: (form: Publication) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const [users, setUsers] = useState<Choice[]>([])
  const [user, choose] = useState(draft?.account ?? '')
  const [owner, setOwner] = useState(draft?.owner ?? '')
  const [privateRepo, setPrivate] = useState(draft?.private ?? true)
  const [snapshot] = useState({ head: state.head, local: state.branch })
  const changed = snapshot.head !== state.head || snapshot.local !== state.branch
  const [token] = useState(() => request())
  useMessages((m) => {
    if (m.type === 'publishAccounts' && m.request === token) {
      setUsers(m.accounts)
      choose(
        draft
          ? ((m.accounts as Choice[]).find((item) => item.id === draft.account)?.id ?? '')
          : (m.accounts[0]?.id ?? ''),
      )
    }
  }, false)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    send('publishAccounts', { request: token })
    return () => dialog.close()
  }, [token])
  const username = users.find((x) => x.id === user)?.label
  const values = () => {
    const data = new FormData(form.current!)
    const text = (name: string) => String(data.get(name) || '').trim()
    return {
      ...snapshot,
      account: user,
      owner: owner.trim(),
      name: text('name'),
      branch: text('branch'),
      remote: text('remote'),
      description: text('description'),
      private: privateRepo,
      track: data.has('track'),
    }
  }
  const dismiss = () => close(values())
  const backdrop = useBackdropDismiss(dismiss)
  return (
    <dialog
      className="gpublish"
      ref={ref}
      aria-labelledby="publish-title"
      {...backdrop}
      onCancel={(e) => {
        e.preventDefault()
        dismiss()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form
        ref={form}
        onSubmit={(event) => {
          event.preventDefault()
          if (!changed && state.head) submit(values())
        }}
      >
        <header className="row">
          {icon('github')}
          <h2 id="publish-title" className="grow">
            {tr('Publish to GitHub')}
          </h2>
          <button type="button" className="tool" aria-label={tr('Cancel')} onClick={dismiss}>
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
            {(!users.length || !user) && <option value="">{tr('Sign in with GitHub')}</option>}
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
              defaultValue={
                draft?.name ??
                state.path
                  .split(/[\\/]/)
                  .pop()
                  ?.replace(/[^a-z0-9._-]+/gi, '-')
              }
            />
          </label>
        </div>
        <label>
          {tr('Description (optional)')}
          <input name="description" maxLength={350} defaultValue={draft?.description} />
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
              defaultValue={draft?.remote ?? (state.remotes.includes('origin') ? 'github' : 'origin')}
            />
          </label>
          <label>
            {tr('Remote branch')}
            <input required name="branch" defaultValue={draft?.branch ?? snapshot.local} />
          </label>
        </div>
        <label className="row">
          <input type="checkbox" name="track" defaultChecked={draft?.track ?? true} />
          {tr('Set as upstream')}
        </label>
        {changed && <div role="alert">{tr('Branch or commit changed. Select the operation again.')}</div>}
        <footer className="row">
          <span className="grow">
            {icon('git-branch')}
            {snapshot.local}
          </span>
          <button type="button" onClick={dismiss}>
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

function DestinationDialog({
  state,
  mode,
  draft,
  close,
  submit,
}: {
  state: State
  mode: DestinationAction
  draft?: PushDestination
  close: (draft: PushDestination) => void
  submit: (destination: PushDestination) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const upstream = tracking(state)
  const saved = draft && state.remotes.includes(draft.remote) ? draft : undefined
  const defaultBranch = (remote: string) => (upstream?.remote === remote ? upstream.branch : state.branch)
  const [query, setQuery] = useState(() => ({
    remote: saved?.remote ?? upstream?.remote ?? state.remotes[0] ?? '',
    token: request(),
  }))
  const [branch, setBranch] = useState(() => saved?.branch ?? defaultBranch(query.remote))
  const [source, selectSource] = useState(saved?.source ?? '')
  const [lookup, setLookup] = useState<{ token: number; url?: string; accounts?: Choice[]; error?: string }>()
  const [snapshot] = useState({ local: state.branch, head: state.head })
  const current = lookup?.token === query.token ? lookup : undefined
  const changed =
    state.branch !== snapshot.local || state.head !== snapshot.head || !state.remotes.includes(query.remote)
  const values = () => ({
    ...snapshot,
    remote: query.remote,
    url: current?.url ?? (saved?.remote === query.remote ? saved.url : ''),
    branch,
    source,
  })
  const dismiss = () => close(values())
  const backdrop = useBackdropDismiss(dismiss)
  const title = tr(mode === 'publishBranch' ? 'Publish Branch' : 'Push to…')
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  useEffect(() => {
    if (query.remote) send('pushSources', { remote: query.remote, request: query.token })
  }, [query])
  useMessages((message) => {
    if (message.request !== query.token) return
    if (message.type === 'pushSources') {
      const accounts: Choice[] = message.accounts
      setLookup({ token: query.token, url: message.url, accounts })
      selectSource((id) =>
        message.url === saved?.url && accounts.some((account) => account.id === id) ? id : '',
      )
    } else if (message.type === 'error') {
      setLookup({ token: query.token, error: message.message })
    }
  }, false)

  const ready = !changed && !!current?.url && !!branch.trim()
  return (
    <dialog
      className="gpublish"
      ref={ref}
      aria-labelledby="push-destination-title"
      {...backdrop}
      onCancel={(event) => {
        event.preventDefault()
        dismiss()
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (ready) submit({ ...values(), branch: branch.trim() })
        }}
      >
        <header className="row">
          {icon('cloud-upload')}
          <h2 id="push-destination-title" className="grow">
            {title}
          </h2>
          <button type="button" className="tool" aria-label={tr('Cancel')} onClick={dismiss}>
            {icon('close')}
          </button>
        </header>
        <div className="gpublishLocation">
          {state.host || tr('Local')} · {state.path}
        </div>
        <div className="gpublishPair">
          <label>
            {tr('Remote name')}
            <select
              value={query.remote}
              onChange={(event) => {
                const remote = event.currentTarget.value
                setQuery({ remote, token: request() })
                setBranch(defaultBranch(remote))
                selectSource('')
              }}
            >
              {state.remotes.map((remote) => (
                <option key={remote}>{remote}</option>
              ))}
            </select>
          </label>
          <label>
            {tr('Remote branch')}
            <input
              autoFocus
              required
              value={branch}
              onChange={(event) => setBranch(event.currentTarget.value)}
            />
          </label>
        </div>
        {current?.url && <div className="gpublishTarget">{current.url}</div>}
        <label>
          {tr('Push Access')}
          <select
            value={source}
            onChange={(event) => selectSource(event.currentTarget.value)}
            disabled={!current?.accounts?.length}
          >
            <option value="">{tr('Use current authorization')}</option>
            {current?.accounts?.map((account) => (
              <option key={account.id} value={account.id}>
                {account.label}
              </option>
            ))}
          </select>
        </label>
        {current?.error && <div role="alert">{current.error}</div>}
        {changed && <div role="alert">{tr('Branch or commit changed. Select the operation again.')}</div>}
        <footer className="row">
          <span className="grow">{mode === 'publishBranch' && tr('Set as upstream')}</span>
          <button type="button" onClick={dismiss}>
            {tr('Cancel')}
          </button>
          <button type="submit" className="primary" disabled={!ready}>
            {tr('Push')}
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
  const [form, display] = useState<'publishGithub' | DestinationAction>()
  const [publication, savePublication] = useState<Publication>()
  const [destinations, saveDestinations] = useState<Partial<Record<DestinationAction, PushDestination>>>({})
  const { pending, start: run, stop, failed, fail } = useToolbarCommand<PushAction>()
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
    fetchUpstream: 'Fetching…',
    sync: 'Syncing…',
    syncFork: 'Syncing…',
    pushAccount: 'Authorizing…',
    pullRequest: 'Creating Pull Request…',
  }
  const otherTask = pending && status[pending.id]
  const stopLabel = tr(otherTask ? 'Cancel' : 'Stop Push')
  const label =
    pending?.phase === 'Stopping…' ? tr('Stopping…') : pending ? tr(otherTask || 'Stop Push') : normal
  const noHead = !state.head || state.branch === '(detached)'
  const noRemote = !state.remotes.length
  const close = () => {
    display(undefined)
    clearPublish()
  }
  const start = (id: PushAction) => {
    if (pending) return
    if (id === 'publishGithub' || id === 'pushTo' || id === 'publishBranch') {
      display(id)
      return
    }
    run(id)
  }
  const item = (id: PushAction, label: string, disabled = false) => (
    <MenuItem label={tr(label)} disabled={disabled} run={() => start(id)} />
  )
  const title = !pending && noHead ? tr('Create or switch to a branch with a commit first.') : normal
  return (
    <>
      <div className="gpush" role="group" aria-label={tr('Push')}>
        <CommandButton
          id="push"
          phase={pending?.phase}
          hint={state.upstream || undefined}
          label={title}
          text={label + (!pending && primary === 'push' && ahead > 0 ? ' ' + ahead : '')}
          stopLabel={stopLabel}
          disabled={!pending && noHead}
          symbol={failed ? 'warning' : primary === 'push' ? undefined : 'cloud-upload'}
          onClick={pending ? stop : () => start(primary)}
        />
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
      {(form === 'publishGithub' || openPublish) && !pending && (
        <PublishDialog
          state={state}
          draft={publication?.local === state.branch ? publication : undefined}
          close={(draft) => {
            savePublication(draft)
            close()
          }}
          submit={(publication) => {
            savePublication(publication)
            close()
            run('publishGithub', { form: publication })
          }}
        />
      )}
      {!openPublish && !pending && (form === 'pushTo' || form === 'publishBranch') && (
        <DestinationDialog
          state={state}
          mode={form}
          draft={destinations[form]?.local === state.branch ? destinations[form] : undefined}
          close={(draft) => {
            saveDestinations({ ...destinations, [form]: draft })
            close()
          }}
          submit={(destination) => {
            saveDestinations({ ...destinations, [form]: destination })
            close()
            run(form, { destination })
          }}
        />
      )}
    </>
  )
}
