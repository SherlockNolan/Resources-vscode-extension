import React, { useEffect, useMemo, useRef, useState } from 'react'
import { tr } from '../../src/i18n'
import type { TreeEntry, FileChange } from '../../src/git/model'
import { Button, icon, send, useMessages } from '../common'
import { request } from './diff'
import { Split, clippedTitle } from './parts'

declare const ResourcesDiff: typeof import('./editor')

// Each inspector belongs to one immutable commit. Only enumerate a directory
// when opened, and keep its entries while siblings are toggled.
type Folder = { entries?: TreeEntry[]; error?: string }
function ancestors(file: string) {
  const paths = ['']
  for (let i = file.indexOf('/'); i >= 0; i = file.indexOf('/', i + 1)) paths.push(file.slice(0, i))
  return paths
}

function Code({ file, text }: { file: string; text: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => ResourcesDiff.snapshot(ref.current!, file, text), [file, text])
  return <div className="gdiffEditor gsnapshotEditor" ref={ref} />
}

function Preview({ hash, file, entry }: { hash: string; file: string; entry?: TreeEntry }) {
  const [result, setResult] = useState<{ text: string; error?: string }>()
  const id = useRef(0)
  useMessages((m) => {
    if (id.current && m.request === id.current) {
      id.current = 0
      setResult(m.type === 'error' ? { text: '', error: m.message } : m)
    }
  }, false)
  const blob = entry?.type === 'blob'
  useEffect(() => {
    if (!blob) return
    id.current = request()
    send('treePreview', { hash, file, request: id.current })
    return () => {
      id.current = 0
    }
  }, [blob, hash, file])
  if (!file) return <div className="resourcesEmptyState">{tr('Select a file to preview')}</div>
  return (
    <>
      <div className="gbar gpreviewTitle">
        {icon(entry?.mode === '120000' ? 'file-symlink-file' : 'file-code')}
        <span className="grow" onMouseEnter={(e) => clippedTitle(e.currentTarget, file)}>
          {file}
        </span>
        <small>
          {icon('lock')} {tr('Read-only')}
        </small>
        {blob && !result?.error && (
          <Button
            name="go-to-file"
            title={tr('Open Historical Version')}
            click={() => send('snapshot', { file, rev: hash })}
          />
        )}
      </div>
      {entry?.type === 'commit' ? (
        <div className="resourcesEmptyState">
          {icon('file-submodule')}
          {tr('Submodule')}
          <code>{entry.oid}</code>
        </div>
      ) : !result || result.error ? (
        <div className="resourcesEmptyState">{result?.error || tr('Loading…')}</div>
      ) : (
        <Code file={file} text={result.text} />
      )}
    </>
  )
}
type Props = {
  hash: string
  repo: string
  right: boolean
  path: string
  choose: (file: string) => void
  actual: FileChange[]
  changes: FileChange[]
  viewChanges: (file: string) => void
}
export function Snapshot({ hash, repo, right, path, choose, actual, changes, viewChanges }: Props) {
  const [open, expand] = useState(() => new Set(ancestors(path)))
  const [folders, update] = useState(new Map<string, Folder>())
  const pending = useRef(new Map<number, string>())
  const selected = useRef<HTMLButtonElement>(null)
  // When changing commits with File Tree active the suggested file may arrive
  // after the root directory, especially over SSH.
  useEffect(() => {
    expand((previous) => new Set([...previous, ...ancestors(path)]))
  }, [path])
  const status = useMemo(() => new Map(actual.map((f) => [f.file, f.kind])), [actual])
  useMessages((m) => {
    const dir = pending.current.get(m.request)
    if (dir === undefined) return
    pending.current.delete(m.request)
    const folder: Folder =
      m.type === 'error'
        ? { error: m.message }
        : {
            entries: (m.entries as TreeEntry[]).sort(
              (a, b) => Number(b.type === 'tree') - Number(a.type === 'tree'),
            ),
          }
    update((existing) => new Map(existing).set(dir, folder))
  }, false)
  useEffect(() => {
    for (const directory of open) {
      if (folders.has(directory) || [...pending.current.values()].includes(directory)) continue
      const id = request()
      pending.current.set(id, directory)
      send('treeEntries', { hash, directory, request: id })
    }
  }, [open, folders, hash])
  const parent = path.slice(0, Math.max(0, path.lastIndexOf('/')))
  const entry = folders.get(parent)?.entries?.find((e) => e.name === path.slice(path.lastIndexOf('/') + 1))
  const reveal = useRef('')
  useEffect(() => {
    if (selected.current && path !== reveal.current) {
      selected.current.scrollIntoView({ block: 'nearest' })
      reveal.current = path
    }
  }, [path, folders])
  function toggle(dir: string) {
    const next = new Set(open)
    if (next.has(dir)) next.delete(dir)
    else next.add(dir)
    expand(next)
  }
  function renderFolder(dir: string, level: number): React.ReactNode {
    const folder = folders.get(dir)
    const indent = { paddingLeft: 8 + level * 14 }
    if (folder?.error)
      return (
        <button
          style={indent}
          onClick={() => {
            const next = new Map(folders)
            next.delete(dir)
            update(next)
          }}
        >
          {tr('Retry')} · {folder.error}
        </button>
      )
    if (!folder?.entries) return <small style={indent}>{tr('Loading…')}</small>
    const entries = folder.entries
    if (!entries.length) return <small style={indent}>{tr('Empty folder')}</small>
    return entries.map((item) => {
      const file = dir ? dir + '/' + item.name : item.name
      const tree = item.type === 'tree',
        opened = open.has(file)
      const kind = status.get(file)
      const glyph = tree
        ? opened
          ? 'folder-opened'
          : 'folder'
        : item.type === 'commit'
          ? 'file-submodule'
          : item.mode === '120000'
            ? 'file-symlink-file'
            : 'file-code'
      return (
        <React.Fragment key={file}>
          <button
            className={'gtreeRow ' + (path === file ? 'gsel' : '')}
            style={indent}
            aria-expanded={tree ? opened : undefined}
            aria-pressed={tree ? undefined : path === file}
            ref={path === file ? selected : undefined}
            onClick={() => (tree ? toggle(file) : choose(file))}
          >
            {tree ? icon(opened ? 'chevron-down' : 'chevron-right') : <span className="gtreeIndent" />}
            {icon(glyph)}
            <span className="grow" onMouseEnter={(e) => clippedTitle(e.currentTarget, item.name)}>
              {item.name}
            </span>
            {kind && <small>{kind}</small>}
          </button>
          {opened && tree && renderFolder(file, level + 1)}
        </React.Fragment>
      )
    })
  }
  return (
    <Split
      vertical={right}
      start={right ? 0.41 : 0.29}
      min={138}
      id={right ? 'snapshotRight' : 'snapshotBottom'}
    >
      <div className="gcol">
        <div className="gbar gfileCap">
          {icon('repo')}
          <span className="grow">{repo}</span>
          <code>{hash.slice(0, 8)}</code>
        </div>
        <div className="gscroll gtree">{renderFolder('', 0)}</div>
      </div>
      <div className="gcol gsnapshot">
        {folders.get(parent)?.error ? (
          <div className="resourcesEmptyState">{folders.get(parent)?.error}</div>
        ) : (
          <Preview key={path} hash={hash} file={path} entry={entry} />
        )}
        <div className="gbar gfoot">
          <span className="grow">
            {tr('Snapshot')} · {hash.slice(0, 8)}
          </span>
          {changes.some((f) => f.file === path) && (
            <button onClick={() => viewChanges(path)}>{tr('View Changes')}</button>
          )}
        </div>
      </div>
    </Split>
  )
}
