import React, { useCallback, useEffect, useRef, useState } from 'react'
import { tr } from '../../src/i18n'
import type { FileChange, State } from '../../src/git/model'
import {
  stashKey,
  stashable,
  type StashSelection,
  type StashInventory,
  type StashPick,
} from '../../src/git/stashModel'
import { icon, send, useMessages } from '../common'
import { request } from './diff'
import { CommandButton } from './toolbar'
import './stash.css'

type Draft = { head: string; branch: string; picks: StashPick[] }
type Review = { token: number; inventory?: StashInventory; error?: string }
const blank = { head: '', branch: '', picks: [] }

export function useStash() {
  const [draft, setDraft] = useState<Draft>(blank)
  const [note, setNote] = useState('')
  const [review, setReview] = useState<Review>()
  const [saving, setSaving] = useState(0)
  const [notice, setNotice] = useState('')
  const additions = useRef(new Set<number>())
  const open = () => {
    if (saving) return
    const token = request()
    setReview({ token })
    send('stashInventory', { request: token })
  }
  const add = useCallback(
    (change: FileChange, selection?: StashSelection) => {
      if (saving || !stashable(change)) return
      const token = request()
      additions.current.add(token)
      send('stashAdd', { request: token, change, ...selection })
    },
    [saving],
  )
  useMessages((m) => {
    if (m.type === 'stashForm') open()
    if (m.type === 'offline') {
      setSaving(0)
      if (review) setReview({ ...review, error: tr('Connect to the server first') })
    }
    if ((m.type === 'stashAdd' || m.type === 'error') && additions.current.delete(m.request)) {
      const pick: StashPick | undefined = m.pick
      if (!pick) return
      setDraft((d) => {
        const same = d.head === m.head && d.branch === m.branch
        const picks = same ? d.picks : []
        const key = stashKey(pick.change)
        const previous = picks.find((p) => stashKey(p.change) === key)
        if (previous?.stamp === pick.stamp && !previous.part && pick.part) return d
        const part =
          pick.part && previous?.part?.version === pick.part.version
            ? {
                ...pick.part,
                indices: [...new Set([...previous.part.indices, ...pick.part.indices])],
                preview: [...new Set([...previous.part.preview, ...pick.part.preview])].slice(0, 6),
              }
            : pick.part
        return {
          head: m.head,
          branch: m.branch,
          picks: [...picks.filter((p) => stashKey(p.change) !== key), { ...pick, part }],
        }
      })
      setNotice(tr('Added to Stash list'))
    }
    if (review && m.request === review.token) {
      if (m.type === 'stashInventory') {
        const inventory: StashInventory = m.inventory
        setReview({ token: review.token, inventory })
        setDraft((d) =>
          d.picks.length
            ? d
            : {
                head: inventory.head,
                branch: inventory.branch,
                picks: inventory.candidates.filter(({ change }) => change.kind !== '?'),
              },
        )
      } else if (m.type === 'error') setReview({ ...review, error: m.message })
    }
    if (saving && m.request === saving) {
      if (m.type === 'stashCreate') {
        setDraft(blank)
        setNote('')
        setSaving(0)
        setReview(undefined)
        setNotice(tr('Stash created'))
      } else if (m.type === 'error') {
        setSaving(0)
        if (review) setReview({ ...review, error: m.message })
      }
    }
  }, false)
  const close = () => {
    if (!saving) setReview(undefined)
  }
  const toggle = (candidate: StashPick) => {
    const inventory = review?.inventory
    if (!inventory || saving) return
    const key = stashKey(candidate.change)
    setDraft((d) => {
      const without = d.picks.filter((p) => stashKey(p.change) !== key)
      if (without.length !== d.picks.length) return { ...d, picks: without }
      const same = d.head === inventory.head && d.branch === inventory.branch
      return { head: inventory.head, branch: inventory.branch, picks: [...(same ? d.picks : []), candidate] }
    })
  }
  const submit = () => {
    if (saving || !review?.inventory || !draft.picks.length) return
    const token = request()
    setReview({ ...review, error: undefined })
    setSaving(token)
    send('stashCreate', { request: token, ...draft, note: note.trim() })
  }
  return { draft, review, note, setNote, open, close, add, toggle, submit, saving, notice }
}

export function StashButton({ state, stash }: { state: State; stash: ReturnType<typeof useStash> }) {
  const count = new Set(stash.draft.picks.map((p) => p.change.file)).size
  const clean = !state.files.length && !count
  return (
    <CommandButton
      id="stash"
      label={tr('Stash')}
      text={tr('Stash') + (count ? ' ' + count : '')}
      hint={clean ? tr('No changes to stash') : undefined}
      disabled={clean}
      phase={stash.saving ? 'Running' : undefined}
      onClick={stash.open}
    />
  )
}

export function StashReview({ state, stash }: { state: State; stash: ReturnType<typeof useStash> }) {
  const ref = useRef<HTMLDialogElement>(null)
  const { draft, review, saving } = stash
  const active = !!review
  useEffect(() => {
    if (!active) return
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [active])
  if (!review) return null
  const inventory = review.inventory
  const candidates = new Map((inventory?.candidates ?? []).map((p) => [stashKey(p.change), p]))
  const selected = new Map(draft.picks.map((p) => [stashKey(p.change), p]))
  const changedBranch =
    !!draft.picks.length &&
    (draft.head !== inventory?.head ||
      draft.branch !== inventory?.branch ||
      draft.head !== state.head ||
      draft.branch !== state.branch)
  const obsolete = (key: string) =>
    selected.has(key) && (changedBranch || selected.get(key)?.stamp !== candidates.get(key)?.stamp)
  const stale = [...selected.keys()].some(obsolete)
  const entries = new Map([...candidates, ...selected])
  const groups = [
    { title: 'Staged Changes', filter: (f: FileChange) => f.area === 'index' },
    { title: 'Unstaged Changes', filter: (f: FileChange) => f.area === 'changes' && f.kind !== '?' },
    { title: 'Untracked Files', filter: (f: FileChange) => f.kind === '?' },
  ]
  const count = new Set(draft.picks.map((p) => p.change.file)).size
  return (
    <dialog
      className="gpublish gstashReview"
      ref={ref}
      aria-labelledby="stash-title"
      onCancel={(e) => {
        e.preventDefault()
        stash.close()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!inventory || inventory.blocked || stale || !count || saving) return
          stash.submit()
        }}
      >
        <header className="row">
          {icon('archive')}
          <h2 id="stash-title" className="grow">
            {tr('Create Stash')}
          </h2>
          <button
            type="button"
            className="tool"
            aria-label={tr('Refresh Stash List')}
            disabled={!!saving}
            onClick={stash.open}
          >
            {icon('refresh')}
          </button>
        </header>
        <div className="gpublishLocation">
          {state.host || tr('Local')} · {state.path}
        </div>
        <label>
          {tr('Stash Message (optional)')}
          <input
            autoFocus
            value={stash.note}
            onChange={(e) => stash.setNote(e.currentTarget.value)}
            maxLength={300}
            disabled={!!saving}
          />
        </label>
        {review.error && <div role="alert">{review.error}</div>}
        {inventory?.blocked && <div role="alert">{inventory.blocked}</div>}
        {inventory && stale && (
          <div role="alert">
            {tr('Deselect changed entries and select them again to use their current changes.')}
          </div>
        )}
        <div className="gscroll gstashChoices" aria-busy={!inventory && !review.error}>
          {!inventory && !review.error && <p>{tr('Loading…')}</p>}
          {inventory && !entries.size && <p>{tr('No changes to stash')}</p>}
          {inventory &&
            groups.map(({ title, filter }) => {
              const rows = [...entries].filter(([, p]) => filter(p.change))
              if (!rows.length) return null
              return (
                <section key={title} aria-label={tr(title)}>
                  <h3>{tr(title)}</h3>
                  {rows.map(([key, p]) => {
                    const candidate = candidates.get(key)
                    const part = selected.get(key)?.part
                    return (
                      <div className="gstashEntry" key={key}>
                        <label className="row">
                          <input
                            type="checkbox"
                            checked={selected.has(key)}
                            disabled={!!saving}
                            onChange={() => stash.toggle(candidate ?? p)}
                          />
                          <span className="grow" title={p.change.file}>
                            {p.change.file}
                          </span>
                          {obsolete(key) && <small>{tr('Changed')}</small>}
                        </label>
                        {part && (
                          <details>
                            <summary>{tr('{0} selected lines', part.indices.length)}</summary>
                            <pre>{part.preview.join('\n')}</pre>
                            {part.indices.length > part.preview.length && (
                              <small>{tr('Showing the first {0} lines', part.preview.length)}</small>
                            )}
                          </details>
                        )}
                      </div>
                    )
                  })}
                </section>
              )
            })}
        </div>
        <footer>
          <small className="grow">{tr('{0} selected files', count)}</small>
          <button type="button" onClick={stash.close} disabled={!!saving}>
            {tr('Cancel')}
          </button>
          <button
            className="primary"
            type="submit"
            disabled={!inventory || !!inventory.blocked || stale || !count || !!saving}
          >
            {tr(saving ? 'Creating Stash…' : 'Create Stash')}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
