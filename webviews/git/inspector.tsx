import React, { useEffect, useRef, useState } from 'react'
import { tr } from '../../src/i18n'
import type { CommitDetail, FileChange, Ref } from '../../src/git/model'
import { Button, icon, send, useMessages } from '../common'
import { Split, clippedTitle, rememberPosition } from './parts'
import { Diff, FileList, request } from './diff'
import { Snapshot } from './snapshot'
import { MoreMenu } from '../menu'
import './inspector.css'

export type DetailTab = 'Commit' | 'Changes' | 'File Tree'
const tabs: DetailTab[] = ['Commit', 'Changes', 'File Tree']

function Totals({ files }: { files: FileChange[] }) {
  const total = (key: 'plus' | 'minus') => files.reduce((sum, f) => sum + (Number(f[key]) || 0), 0)
  return (
    <span className="gcounts">
      <small className="gadd">+{total('plus')}</small>
      <small className="gdel">−{total('minus')}</small>
    </span>
  )
}

type Props = {
  initialFile?: string
  hash: string
  repo: string
  refs: Ref[]
  compare: string
  setCompare: (hash: string) => void
  right: boolean
  expanded: boolean
  maximize: () => void
  tab: DetailTab
  setTab: (tab: DetailTab) => void
  actions: React.ReactNode
  mode: [boolean, (value: boolean) => void]
}

export function Inspector({
  initialFile,
  hash,
  repo,
  refs,
  compare,
  setCompare,
  right,
  expanded,
  maximize,
  tab,
  setTab,
  actions,
  mode,
}: Props) {
  const [detail, show] = useState<CommitDetail>()
  const [failed, fail] = useState('')
  const [parent, setParent] = useState('')
  const [range, update] = useState<{ base: string; files: FileChange[]; error?: string }>()
  const [picked, choose] = useState<string | undefined>(initialFile)
  const [treePath, select] = useState<string | undefined>(tab === 'File Tree' ? initialFile : undefined)
  const info = useRef(0),
    comparison = useRef(0)
  const base = compare || parent || detail?.base || ''
  const same = hash === base
  const custom = !!detail && !!base && base !== detail.base && !same
  useEffect(() => {
    if (compare) setParent('')
  }, [compare])
  useMessages((m) => {
    if (info.current && m.request === info.current) {
      info.current = 0
      if (m.type === 'detail') show(m.detail)
      else if (m.type === 'error') fail(m.message)
    }
    if (comparison.current && m.request === comparison.current) {
      comparison.current = 0
      update({ base: m.base ?? base, files: m.files || [], error: m.message })
    }
  }, false)
  useEffect(() => {
    info.current = request()
    send('detail', { hash, request: info.current })
    return () => {
      info.current = 0
    }
  }, [hash])
  useEffect(() => {
    if (!custom) return
    comparison.current = request()
    send('comparisonFiles', { hash, base, request: comparison.current })
    return () => {
      comparison.current = 0
    }
  }, [base, custom, hash])
  const files = same ? [] : custom ? (range?.base === base ? range.files : undefined) : detail?.files
  const file = picked === '' ? undefined : files?.find((f) => f.file === picked) || files?.[0]
  const path = treePath ?? detail?.files.find((f) => f.kind !== 'D')?.file ?? ''
  useEffect(() => {
    if (detail && !compare) rememberPosition({ hash, tab, file: tab === 'File Tree' ? path : file?.file })
  }, [detail, compare, hash, tab, path, file?.file])
  const viewChanges = (file: string) => {
    choose(file)
    select(undefined)
    setTab('Changes')
  }
  const viewTree = (file: string) => {
    select(file)
    setTab('File Tree')
  }
  const activeRange = tab === 'Changes' && !same && !!compare
  const clearComparison = () => setCompare('')
  const clearLabel = tr('Clear Comparison · {0}', compare.slice(0, 8))
  const loading = <div className="resourcesEmptyState">{failed || tr('Loading…')}</div>
  const canPickParent = detail && detail.parents.length > 1 && !compare
  return (
    <section className="gcol ginspector">
      <div className="gbar gdetailBar">
        <div className="gdetailTabs" role="group" aria-label={tr('Commit Details')}>
          {tabs.map((t) => (
            <button
              key={t}
              aria-pressed={t === tab}
              onClick={() => {
                if (t === 'File Tree' && tab === 'Changes' && file && file.kind !== 'D') viewTree(file.file)
                else setTab(t)
              }}
            >
              {tr(t)}
              {t === 'Changes' && files && <span className="gbadge">{files.length}</span>}
            </button>
          ))}
        </div>
        <span className="grow" />
        {compare ? (
          <button
            className="tool gbaseActive"
            title={clearLabel}
            aria-label={clearLabel}
            onClick={clearComparison}
          >
            {icon('git-compare')}
            <span>{tr('Base')}</span>
            {!same && <code>{compare.slice(0, 8)}</code>}
            {icon('close')}
          </button>
        ) : (
          <Button
            name="git-compare"
            title={tr('Set Comparison Base')}
            label={tr('Set Comparison Base')}
            click={() => setCompare(hash)}
          />
        )}
        <span className="gdetailId">
          <code>
            {activeRange && <span>→ </span>}
            {hash.slice(0, 8)}
          </code>
        </span>
        <MoreMenu title={tr('Commit Actions')}>{actions}</MoreMenu>
        <Button
          name={expanded ? 'screen-normal' : 'screen-full'}
          title={expanded ? tr('Restore Layout') : tr('Maximize Details')}
          click={maximize}
        />
      </div>
      {tab === 'Commit' ? (
        detail ? (
          <div className="gscroll gsummary">
            <div>
              <h2>{detail.body.split('\n')[0]}</h2>
              <p>{detail.body.split('\n').slice(1).join('\n').trim()}</p>
              <dl>
                <dt>{tr('Author')}</dt>
                <dd>{detail.author}</dd>
                <dt>{tr('Date')}</dt>
                <dd>{detail.date}</dd>
                <dt>{tr('Commit ID')}</dt>
                <dd>
                  <code>{hash}</code>
                  <Button name="copy" title={tr('Copy Commit ID')} click={() => send('copyHash', { hash })} />
                </dd>
                {detail.parents.map((id, i) => (
                  <React.Fragment key={id}>
                    <dt>{tr('Parent {0}', i + 1)}</dt>
                    <dd>
                      <code>{id}</code>
                      <Button
                        name="copy"
                        title={tr('Copy Commit ID')}
                        click={() => send('copyHash', { hash: id })}
                      />
                    </dd>
                  </React.Fragment>
                ))}
                {!!refs.length && (
                  <>
                    <dt>{tr('Refs')}</dt>
                    <dd>{refs.map((x) => x.name).join(' · ')}</dd>
                  </>
                )}
              </dl>
            </div>
            <div>
              <div className="gbar gfileCap">
                <span className="grow">{tr('Changed Files ({0})', detail.files.length)}</span>
                <Totals files={detail.files} />
              </div>
              <FileList
                items={detail.files}
                select={(f) => {
                  if ((custom || same) && !files?.some((item) => item.file === f.file)) {
                    if (f.kind === 'D') send('snapshot', { rev: detail.base, file: f.old || f.file })
                    else viewTree(f.file)
                  } else viewChanges(f.file)
                }}
              />
            </div>
          </div>
        ) : (
          loading
        )
      ) : tab === 'File Tree' ? (
        <Snapshot
          hash={hash}
          repo={repo}
          right={right}
          path={path}
          choose={select}
          actual={detail?.files || []}
          changes={files || []}
          viewChanges={viewChanges}
        />
      ) : same ? (
        <div className="resourcesEmptyState gchooseTarget">
          {icon('git-compare')}
          {tr('Select another commit to compare with {0}', hash.slice(0, 8))}
          <button onClick={clearComparison}>{tr('Clear Comparison Base')}</button>
        </div>
      ) : !files && !canPickParent ? (
        loading
      ) : (
        <Split
          id={right ? 'changedRight' : 'changedFiles'}
          start={right ? 0.38 : 0.29}
          min={135}
          vertical={right}
        >
          <div className="gcol">
            <div className="gbar gfileCap">
              <span className="grow">{tr('Changed Files')}</span>
              {files && <Totals files={files} />}
            </div>
            <div className="gfileViewport">
              <div className="gscroll">
                <FileList
                  items={files ?? []}
                  select={(f) => {
                    choose(f.file)
                    select(undefined)
                  }}
                  chosen={file}
                />
                {files?.length === 0 && (
                  <div className="gnoChanges">{(custom && range?.error) || tr('No changes')}</div>
                )}
              </div>
            </div>
          </div>
          <div className="gcol">
            <div className="gcol gviewer">
              {files ? (
                <Diff change={file} hash={hash} base={base} mode={mode} clear={() => choose('')} />
              ) : (
                loading
              )}
            </div>
            <div className="gbar gfoot gdiffFoot">
              {canPickParent && (
                <label className="gmergeParent">
                  <code aria-hidden="true">{base.slice(0, 8)}</code>
                  {icon('chevron-down')}
                  <select
                    value={base}
                    aria-label={tr('Parent commit')}
                    onChange={(e) => setParent(e.target.value)}
                  >
                    {detail.parents.map((p, i) => (
                      <option key={p} value={p}>
                        {tr('Parent {0}', i + 1)} · {p.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <code
                className="grow"
                onMouseEnter={(e) => clippedTitle(e.currentTarget, e.currentTarget.textContent || '')}
              >
                {!canPickParent && (base ? base.slice(0, 8) : tr('Initial Version'))}
                {' → '}
                {hash.slice(0, 8)}
              </code>
              {file && file.kind !== 'D' && (
                <button aria-label={tr('View in File Tree')} onClick={() => viewTree(file.file)}>
                  {icon('list-tree')}
                  <span>{tr('View in File Tree')}</span>
                </button>
              )}
            </div>
          </div>
        </Split>
      )}
    </section>
  )
}
