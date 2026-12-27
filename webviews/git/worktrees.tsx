import React, { useEffect, useMemo, useRef, useState } from 'react'
import { tr } from '../../src/i18n'
import type { FileChange, State, Worktree, WorktreeOverview } from '../../src/git/model'
import { Button, icon, send, useMessages } from '../common'
import { act, Diff, FileList, request } from './diff'
import { Split } from './parts'
import { merged, treeLabel } from './refs'

export function useWorktrees(state: State | undefined, active: boolean) {
  const [overview, set] = useState<WorktreeOverview>()
  const pending = useRef(0)
  // A routine status poll must not launch a full scan of every checkout.
  const signature = useMemo(
    () => state && JSON.stringify(state.refs.filter((x) => x.type === 'branch' || x.type === 'worktree')),
    [state?.refs],
  )
  function load() {
    pending.current = request()
    send('worktrees', { request: pending.current })
  }
  useEffect(() => set(undefined), [signature])
  useMessages((m) => {
    if (m.type === 'refreshWorktrees' && signature) load()
    if (pending.current && m.request === pending.current) {
      if (m.type === 'worktrees') set(m.overview)
      if (m.type === 'error') set({ base: '', trees: [], unmerged: [] })
      pending.current = 0
    }
  }, false)
  useEffect(() => {
    if (signature && active) load()
    return () => {
      if (pending.current) send('stopWorktrees', { request: pending.current })
      pending.current = 0
    }
  }, [signature, active])
  // The active repository already supplies live status. Avoid a linked-tree
  // scan when only the current checkout's index or working files change.
  return useMemo(() => {
    if (!state || !overview) return overview
    const dirty = new Set(state.files.map((f) => f.file)).size
    const conflicts = state.files.filter((f) => f.area === 'conflicts').length
    return {
      ...overview,
      trees: overview.trees.map((t) =>
        !t.current || (t.dirty === dirty && t.conflicts === conflicts)
          ? t
          : { ...t, dirty, conflicts, added: undefined, deleted: undefined },
      ),
    }
  }, [overview, state?.files])
}

export function treeStatus(t: Worktree, base: string) {
  if (t.missing) return tr('Missing')
  if (t.unavailable) return tr('Unavailable')
  return [
    t.locked && tr('Locked'),
    t.conflicts ? tr('{0} conflicts', t.conflicts) : '',
    t.dirty ? tr('{0} changed', t.dirty) : tr('Clean'),
    merged(t, base) && tr('Merged into {0}', base),
    t.ahead !== undefined &&
      (t.detached || t.note !== base) &&
      tr('↑{0} ↓{1} vs {2}', t.ahead, t.behind ?? 0, base),
  ]
    .filter(Boolean)
    .join(' · ')
}

export function WorktreeChanges({
  tree,
  currentFiles,
  right,
  mode,
  expanded,
  maximize,
}: {
  tree: Worktree
  currentFiles?: FileChange[]
  right: boolean
  mode: [boolean, (side: boolean) => void]
  expanded: boolean
  maximize: () => void
}) {
  const [files, set] = useState<FileChange[]>()
  const [selected, choose] = useState<FileChange>()
  const [error, fail] = useState('')
  const pending = useRef(0)
  const worktree = { path: tree.name, head: tree.oid }
  const target = { ref: tree.name, hash: tree.oid }
  const show = (items: FileChange[]) => {
    set(items)
    choose((f) => items.find((x) => x.file === f?.file && x.area === f?.area) || items[0])
  }
  useMessages((m) => {
    if (!pending.current || m.request !== pending.current) return
    pending.current = 0
    if (m.type === 'error') return fail(m.message)
    show(m.files)
  }, false)
  useEffect(() => {
    fail('')
    if (currentFiles) return show(currentFiles)
    pending.current = request()
    send('worktreeFiles', { ...worktree, request: pending.current })
    return () => {
      pending.current = 0
    }
  }, [tree, currentFiles])
  return (
    <div className="gcol gtreePreview">
      <div className="gbar">
        {icon('worktree')}
        <strong className="grow" title={tree.name}>
          {treeLabel(tree)} · {tree.name}
        </strong>
        {icon('lock')}
        <small>{tr('Read-only')}</small>
        <Button name="refresh" title={tr('Refresh Worktrees')} click={() => send('refresh')} />
        <Button name="terminal" title={tr('Open Terminal')} click={() => act('treeTerminal', target)} />
        <Button name="go-to-file" title={tr('Open Worktree')} click={() => act('tree', target)} />
        <Button
          name={expanded ? 'screen-normal' : 'screen-full'}
          title={expanded ? tr('Restore Layout') : tr('Maximize Details')}
          click={maximize}
        />
      </div>
      {error || !files?.length ? (
        <div className="resourcesEmptyState">
          {error || (files ? tr('Working tree clean') : tr('Loading…'))}
        </div>
      ) : (
        <Split id={right ? 'worktreeRight' : 'worktreeFiles'} vertical={right} start={right ? 0.34 : 0.28}>
          <div className="gscroll">
            {['conflicts', 'changes', 'index'].map((area, i) => {
              const items = files.filter((x) => x.area === area)
              return (
                items.length > 0 && (
                  <FileList
                    key={area}
                    items={items}
                    readOnly
                    group={[tr('Merge Conflicts'), tr('Unstaged Changes'), tr('Staged Changes')][i]}
                    chosen={selected}
                    select={choose}
                  />
                )
              )
            })}
          </div>
          <Diff
            mode={mode}
            change={selected}
            files={files}
            worktree={worktree}
            clear={() => choose(undefined)}
          />
        </Split>
      )}
    </div>
  )
}
