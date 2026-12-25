import { tr } from '../../src/i18n'
import React, { useState } from 'react'
import { Split } from './parts'
import { icon, Button, send, useMessages } from '../common'
import type { FileChange, State } from '../../src/git/model'
let sequence = 0
export function request() {
  return ++sequence
}
export const act = (id: string, data: object = {}) => send('action', { id, ...data })
type Revisions = { hash?: string; base?: string }
export function FileActions({ change: f, hash, base }: Revisions & { change?: FileChange }) {
  if (!f) return null
  const file = f.file,
    index = f.area === 'index',
    conflict = f.area === 'conflicts'
  const patch = (id: string) => send('patch', { change: f, id })
  return (
    <div className="gbar gflow gfileActions">
      <span className="grow" title={file}>
        {file}
      </span>
      {conflict && (
        <>
          <button onClick={() => send('native', { change: f, conflict: 'ours' })}>{tr('Base ↔ Ours')}</button>
          <button onClick={() => send('native', { change: f, conflict: 'theirs' })}>
            {tr('Base ↔ Theirs')}
          </button>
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
            <Button name="discard" title={tr('Discard Hunks or Lines…')} click={() => patch('discard')} />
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
          act('blame', { file: f.kind === 'D' ? f.old || file : file, hash: f.kind === 'D' ? base : hash })
        }
        disabled={f.kind === 'D' && !base}
      />
      <Button
        name="edit"
        title={conflict ? tr('Edit Merge Result') : tr('Edit Working Tree File')}
        disabled={f.kind === 'D'}
        click={() => send('edit', { file })}
      />
    </div>
  )
}
export function FileList({
  items,
  select,
  chosen,
  hash,
  base,
  group,
}: {
  items: FileChange[]
  hash?: string
  base?: string
  select: (f: FileChange) => void
  chosen?: FileChange
  group?: string
}) {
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
          {!!items.length && area !== 'conflicts' && (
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
          title={f.old ? f.old + ' → ' + f.file : f.file}
        >
          <button
            className="grow"
            onClick={(event) => {
              select(f)
              send('native', { change: f, hash, base, pinned: event.detail === 2 })
            }}
          >
            {icon('file')}
            <span className="grow">{f.file}</span>
          </button>
          {group ? (
            <>
              <small>{f.kind}</small>
              {area === 'changes' && (
                <Button name="discard" title={tr('Discard')} click={() => act('discard', { files: [f] })} />
              )}
              {area !== 'conflicts' && (
                <Button
                  name={index ? 'remove' : 'add'}
                  title={index ? tr('Unstage') : tr('Stage')}
                  click={() => act(index ? 'unstage' : 'stage', { files: [f] })}
                />
              )}
            </>
          ) : (
            <>
              <small className="gadd">{f.plus === '-' ? tr('Binary') : '+' + (f.plus || 0)}</small>
              <small className="gdel">{f.minus === '-' ? '' : '−' + (f.minus || 0)}</small>
            </>
          )}
        </div>
      ))}
    </>
  )
}
export function Workspace({ state, drafted }: { state: State; drafted: (s: string) => void }) {
  const [f, choose] = useState<FileChange>(),
    [draft, update] = useState(state.draft)
  const chosen = state.files.find((x) => x.file === f?.file && x.area === f.area)
  useMessages((m) => {
    if (m.type === 'draft') update(m.draft)
  }, false)
  const change = (draft: string) => {
    update(draft)
    drafted(draft)
    send('draft', { draft })
  }
  return (
    <div className="gcol">
      {chosen ? (
        <FileActions change={chosen} />
      ) : (
        <div className="gbar gfileActions">
          {icon('diff')} {tr('Select a file to view its diff')}
        </div>
      )}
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
              />
            )
          })}
          {!state.files.length && <div className="center">{tr('Working tree clean')}</div>}
        </div>
        <div className="gcol gcommit">
          <textarea
            value={draft}
            placeholder={tr('Commit message (Ctrl+Enter)')}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.ctrlKey) act('commit')
            }}
          />
          <div className="row">
            <button className="primary grow" onClick={() => act('commit')}>
              {icon('check')}
              {tr('Commit Staged')}
            </button>
            <button onClick={() => act('amend')}>{tr('Amend')}</button>
          </div>
        </div>
      </Split>
    </div>
  )
}
