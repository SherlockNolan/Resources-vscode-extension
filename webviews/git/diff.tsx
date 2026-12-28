import { tr } from '../../src/i18n'
import React, { useState, useRef, useEffect } from 'react'
import { Split, clippedTitle } from './parts'
import { icon, Button, send, useMessages } from '../common'
import { commitScope, type AfterCommit, type FileChange, type State } from '../../src/git/model'
import { canPostCommit } from '../../src/git/pushModel'
import { stashable, type StashSelection } from '../../src/git/stashModel'
import { atPointer, Menu, MenuItem, type MenuTarget } from '../menu'
let sequence = 0
export function request() {
  return ++sequence
}
export const act = (id: string, data: object = {}) => send('action', { id, ...data })
type Revisions = { hash?: string; base?: string }
declare const ResourcesDiff: typeof import('./editor')
type DiffContent = { original: string; modified: string; label: string; error?: string; stashVersion?: string }
type AddStash = (change: FileChange, selection?: StashSelection) => void
type Conflict = 'ours' | 'theirs'
export function Diff({
  change: f,
  hash,
  base,
  clear,
  files,
  mode,
  worktree,
  onStash,
}: Revisions & {
  worktree?: { path: string; head: string }
  change?: FileChange
  clear: () => void
  files?: FileChange[]
  mode?: [boolean, (value: boolean) => void]
  onStash?: AddStash
}) {
  const localMode = useState(!hash)
  const [side, setSide] = mode ?? localMode
  const [choice, setChoice] = useState<{ file: string; value: Conflict }>()
  const [result, setResult] = useState<{ key: string; data: DiffContent }>()
  const root = useRef<HTMLDivElement>(null)
  const viewer = useRef<ReturnType<typeof ResourcesDiff.create> | undefined>(undefined)
  const pending = useRef(0)
  const [saved, refresh] = useState(0)
  type EditorSelection = ReturnType<ReturnType<typeof ResourcesDiff.create>['selectedLines']>
  const captured = useRef<EditorSelection | undefined>(undefined)
  const [lineMenu, setLineMenu] = useState<{ target: MenuTarget; selection: EditorSelection }>()
  const conflictSide = f && f.area === 'conflicts' && choice?.file === f.file ? choice.value : undefined
  const key = JSON.stringify([f?.file, f?.area, f?.kind, f?.old, hash, base, conflictSide, worktree])
  const data = result?.key === key ? result.data : undefined
  useMessages((m) => {
    if (m.type === 'saved' && f?.area === 'changes' && f.file === m.file) refresh((n) => n + 1)
    if (m.request !== pending.current || !pending.current) return
    if (m.type === 'diff' || m.type === 'error') {
      pending.current = 0
      setResult({ key, data: m.type === 'diff' ? m : { ...m, error: m.message } })
    }
  }, false)
  useEffect(() => {
    if (!f) return setResult(undefined)
    setResult((previous) => (previous?.key === key ? previous : undefined))
    const id = request()
    pending.current = id
    send('diff', { request: id, change: f, hash, base, conflict: conflictSide, worktree })
    return () => {
      pending.current = 0
    }
  }, [key, files, saved])
  const visible = !!f && !!data && !data.error && data.original !== data.modified
  useEffect(() => {
    if (!visible || !root.current) return
    const current = ResourcesDiff.create(root.current, side)
    viewer.current = current
    return () => {
      current.dispose()
      viewer.current = undefined
    }
  }, [visible])
  useEffect(() => {
    if (visible && data && f) viewer.current?.show(f.file, f.old || f.file, data.original, data.modified)
  }, [visible, data?.original, data?.modified, f?.file])
  useEffect(() => {
    viewer.current?.layout(side)
  }, [side])
  useEffect(() => setLineMenu(undefined), [key, data?.stashVersion])
  if (!f)
    return (
      <div className="resourcesEmptyState">
        {icon('diff')}
        {tr('Select a file to view its diff')}
      </div>
    )
  const compare = (value: Conflict) => setChoice(conflictSide === value ? undefined : { file: f.file, value })
  const file = f.file,
    index = f.area === 'index',
    conflict = f.area === 'conflicts'
  const patch = (id: string) => send('patch', { change: f, id })
  return (
    <div className="gcol gcomparison">
      <div className="gbar gflow gfileActions">
        {icon('file-code')}
        <strong
          className="grow"
          onMouseEnter={(e) =>
            clippedTitle(
              e.currentTarget,
              file,
              data?.label && data.label !== file ? file + ' · ' + data.label : undefined,
            )
          }
        >
          {file}
        </strong>
        <div className="gmode">
          <button aria-pressed={!side} onClick={() => setSide(false)}>
            {tr('Inline')}
          </button>
          <button aria-pressed={side} onClick={() => setSide(true)}>
            {tr('Side by Side')}
          </button>
        </div>
        <Button
          name="arrow-up"
          title={tr('Previous Change')}
          disabled={!visible}
          click={() => viewer.current?.jump('previous')}
        />
        <Button
          name="arrow-down"
          title={tr('Next Change')}
          disabled={!visible}
          click={() => viewer.current?.jump('next')}
        />
        {onStash && stashable(f) && f.kind === 'M' && (
          <Button
            name="archive"
            title={tr('Add Hunks or Lines to Stash List…')}
            disabled={!visible}
            click={() => onStash(f, { pick: true })}
          />
        )}
        {conflict && (
          <>
            <button aria-pressed={conflictSide === 'ours'} onClick={() => compare('ours')}>
              {tr('Base ↔ Ours')}
            </button>
            <button aria-pressed={conflictSide === 'theirs'} onClick={() => compare('theirs')}>
              {tr('Base ↔ Theirs')}
            </button>
          </>
        )}
        {!worktree && (
          <>
            {conflict && (
              <>
                <button onClick={() => act('useOurs', { file })}>{tr('Accept Current')}</button>
                <button onClick={() => act('useTheirs', { file })}>{tr('Accept Incoming')}</button>
                <button className="primary" onClick={() => act('stage', { files: [f] })}>
                  {tr('Mark Resolved')}
                </button>
              </>
            )}
            {(index || f.area === 'changes') && (f.kind === 'M' || f.kind === '?') && (
              <>
                <Button
                  name={index ? 'diff-removed' : 'diff-added'}
                  title={index ? tr('Unstage Hunks or Lines…') : tr('Stage Hunks or Lines…')}
                  click={() => patch(index ? 'unstage' : 'stage')}
                />
                {!index && f.kind === 'M' && (
                  <Button
                    name="discard"
                    title={tr('Discard Hunks or Lines…')}
                    click={() => patch('discard')}
                  />
                )}
              </>
            )}
            {f.area === 'history' && (
              <>
                <Button
                  name="file-code"
                  title={tr('Open Historical Version')}
                  disabled={f.kind === 'D'}
                  click={() => send('snapshot', { rev: hash, file })}
                />
                <Button
                  name="discard"
                  title={tr('Restore This Version')}
                  disabled={f.kind === 'D'}
                  click={() => act('restore', { file, hash })}
                />
              </>
            )}
            <Button name="history" title={tr('File History')} click={() => act('history', { file })} />
            <Button
              name="person"
              title={tr('Blame')}
              click={() =>
                act('blame', {
                  file: f.kind === 'D' ? f.old || file : file,
                  hash: f.kind === 'D' ? base : hash,
                })
              }
              disabled={f.kind === 'D' && !base}
            />
            <Button
              name="edit"
              title={conflict ? tr('Edit Merge Result') : tr('Edit Working Tree File')}
              disabled={f.kind === 'D'}
              click={() => send('edit', { file })}
            />
          </>
        )}
        <Button name="close" title={tr('Close Diff')} click={clear} />
      </div>
      {visible ? (
        <div
          ref={root}
          className="gdiffEditor"
          onPointerDownCapture={(e) => {
            // Capture before Monaco places its caret under the right-click.
            captured.current = e.button === 2 && onStash ? viewer.current?.selectedLines(e.target as Node) : undefined
          }}
          onContextMenuCapture={(e) => {
            if (!onStash || !data?.stashVersion) return
            const selection = captured.current ?? viewer.current?.selectedLines(e.target as Node)
            captured.current = undefined
            if (selection?.lines.length) setLineMenu({ target: atPointer(e), selection })
          }}
          onKeyDownCapture={(e) => {
            if (!onStash || !data?.stashVersion || !(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return
            const selection = viewer.current?.selectedLines(e.target as Node)
            if (!selection?.lines.length) return
            e.preventDefault()
            e.stopPropagation()
            setLineMenu({ target: { anchor: e.target as HTMLElement, keyboard: true }, selection })
          }}
        />
      ) : (
        <div className="resourcesEmptyState gdiffEmpty">
          {data?.error || (data ? tr('No text changes') : tr('Loading…'))}
        </div>
      )}
      {lineMenu && onStash && data?.stashVersion && (
        <Menu target={lineMenu.target} close={() => setLineMenu(undefined)}>
          <MenuItem label={tr('Add Lines to Stash List')} run={() =>
            onStash(f, { lines: lineMenu.selection.lines, version: data.stashVersion! })
          } />
          <MenuItem label={tr('Copy')} run={() => send('copyDiffSelection', { text: lineMenu.selection.text })} />
        </Menu>
      )}
    </div>
  )
}
export function FileList({
  items,
  select,
  chosen,
  group,
  readOnly,
  onStash,
}: {
  readOnly?: boolean
  items: FileChange[]
  select: (f: FileChange) => void
  chosen?: FileChange
  group?: string
  onStash?: AddStash
}) {
  const [stashMenu, setStashMenu] = useState<{ item: FileChange; target: MenuTarget }>()
  const area = items[0]?.area,
    index = area === 'index'
  return (
    <>
      {group && (
        <div className="gbar">
          {icon('chevron-down')}
          <b className="grow">
            {group}　{items.length}
          </b>
          {!readOnly && !!items.length && area !== 'conflicts' && (
            <Button
              name={index ? 'remove' : 'add'}
              title={index ? tr('Unstage All Changes') : tr('Stage All Changes')}
              click={() => act(index ? 'unstage' : 'stage', { files: items })}
            />
          )}
        </div>
      )}
      {items.map((f) => (
        <div
          key={f.file}
          className={'growLine ' + (f.file === chosen?.file && f.area === chosen?.area ? 'gsel' : '')}
        >
          <button
            className="grow"
            aria-label={f.file}
            onClick={() => select(f)}
            onContextMenu={onStash && stashable(f) ? (e) => setStashMenu({ item: f, target: atPointer(e) }) : undefined}
            onKeyDown={onStash && stashable(f) ? (e) => {
              if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
              e.preventDefault()
              setStashMenu({ item: f, target: { anchor: e.currentTarget, keyboard: true } })
            } : undefined}
          >
            {icon(group ? 'file' : 'file-code')}
            <span
              className="grow"
              onMouseEnter={(e) =>
                clippedTitle(e.currentTarget, f.file, f.old ? f.old + ' → ' + f.file : undefined)
              }
            >
              {group ? f.file : f.file.split('/').pop()}
              {!group && f.file.includes('/') && (
                <small className="gpath"> {f.file.slice(0, f.file.lastIndexOf('/'))}</small>
              )}
            </span>
          </button>
          {group ? (
            <>
              <small>{f.kind}</small>
              {!readOnly && area === 'changes' && (
                <Button name="discard" title={tr('Discard')} click={() => act('discard', { files: [f] })} />
              )}
              {!readOnly && area !== 'conflicts' && (
                <Button
                  name={index ? 'remove' : 'add'}
                  title={index ? tr('Unstage') : tr('Stage')}
                  click={() => act(index ? 'unstage' : 'stage', { files: [f] })}
                />
              )}
            </>
          ) : f.plus === '-' ? (
            <small>{tr('Binary')}</small>
          ) : (
            <>
              <small className="gadd">{'+' + (f.plus || 0)}</small>
              <small className="gdel">{f.minus === '-' ? '' : '−' + (f.minus || 0)}</small>
            </>
          )}
        </div>
      ))}
      {stashMenu && onStash && (
        <Menu target={stashMenu.target} close={() => setStashMenu(undefined)}>
          <MenuItem label={tr('Add to Stash List')} run={() => onStash(stashMenu.item)} />
        </Menu>
      )}
    </>
  )
}
export function Workspace({
  state, drafted, onStash,
}: { state: State; drafted: (s: string) => void; onStash?: AddStash }) {
  const [f, choose] = useState<FileChange | undefined>(state.files[0]),
    [draft, update] = useState(state.draft)
  const [pending, setPending] = useState<number>()
  const [commitMenu, showCommitMenu] = useState<MenuTarget>()
  const canCommit = !!commitScope(state)
  const canAmend = !!commitScope(state, true)
  const busy = pending !== undefined
  const chosen =
    state.files.find((x) => x.file === f?.file && x.area === f.area) || (f ? state.files[0] : undefined)
  useMessages((m) => {
    if (m.type === 'draft') update(m.draft)
    if (m.type === 'error' || (m.type === 'commandProgress' && m.phase === 'Finished'))
      setPending((request) => (request === m.request ? undefined : request))
  }, false)
  const change = (draft: string) => {
    update(draft)
    drafted(draft)
    send('draft', { draft })
  }
  const commit = (amend = false, after?: AfterCommit) => {
    if (busy || !(amend ? canAmend : canCommit) || (after && !canPostCommit(state, after))) return
    const token = request()
    setPending(token)
    act(amend ? 'amend' : 'commit', { request: token, ...(after ? { after } : {}) })
  }
  const options = tr('Commit Options')
  return (
    <Split id="working" start={0.25} min={180}>
      <Split id="form" start={0.69} vertical>
        <div className="gscroll">
          {['conflicts', 'changes', 'index'].map((x, i) => {
            const list = state.files.filter((f) => f.area === x)
            return i === 0 && !list.length ? null : (
              <FileList
                key={x}
                items={list}
                group={[tr('Merge Conflicts'), tr('Unstaged Changes'), tr('Staged Changes')][i]}
                chosen={chosen}
                select={choose}
                onStash={onStash}
              />
            )
          })}
          {!state.files.length && <div className="resourcesEmptyState">{tr('Working tree clean')}</div>}
        </div>
        <div className="gcol gcommit">
          <textarea
            value={draft}
            placeholder={tr('Commit message (Ctrl+Enter)')}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                e.preventDefault()
                e.stopPropagation()
                if (!e.repeat) commit()
              }
            }}
          />
          <div className="gcommitActions" aria-busy={busy} data-unavailable={!canCommit || busy}>
            <button type="button" className="primary grow" disabled={!canCommit || busy} onClick={() => commit()}>
              {icon(busy ? 'sync codicon-modifier-spin' : 'check')}
              {tr('Commit')}
            </button>
            <button
              type="button"
              className="primary gcommitOptions"
              aria-label={options}
              aria-haspopup="menu"
              aria-expanded={!!commitMenu}
              title={options}
              disabled={busy || (!canCommit && !canAmend)}
              onClick={(e) =>
                showCommitMenu(commitMenu ? undefined : { anchor: e.currentTarget, keyboard: !e.detail })
              }
              onKeyDown={(e) => {
                if (e.key !== 'ArrowDown') return
                e.preventDefault()
                e.stopPropagation()
                showCommitMenu({ anchor: e.currentTarget, keyboard: true })
              }}
            >
              {icon('chevron-down')}
            </button>
            {commitMenu && (
              <Menu target={commitMenu} close={() => showCommitMenu(undefined)} className="gmenu">
                <MenuItem label={tr('Commit')} disabled={!canCommit || busy} run={() => commit()} />
                <MenuItem label={tr('Commit (Amend)')} disabled={!canAmend || busy} run={() => commit(true)} />
                <hr />
                <MenuItem
                  label={tr('Commit & Push')}
                  disabled={!canCommit || busy || !canPostCommit(state, 'push')}
                  run={() => commit(false, 'push')}
                />
                <MenuItem
                  label={tr('Commit & Sync')}
                  disabled={!canCommit || busy || !canPostCommit(state, 'sync')}
                  run={() => commit(false, 'sync')}
                />
              </Menu>
            )}
          </div>
        </div>
      </Split>
      <Diff change={chosen} files={state.files} clear={() => choose(undefined)} onStash={onStash} />
    </Split>
  )
}
