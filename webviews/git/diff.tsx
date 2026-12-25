import React, { useState, useEffect, useMemo, useRef } from 'react'
import { Split } from './parts'
import { icon, Button, send, useMessages } from '../common'
import { hunks, type FileChange, type State } from '../../src/git/model'
interface Line {
  n: number
  old?: number
  next?: number
  s: string
  kind: string
}
let sequence = 0
export function request() {
  return ++sequence
}
export const act = (id: string, data: object = {}) => send('action', { id, ...data })
function pair(lines: Line[]) {
  const pairs: [Line?, Line?][] = []
  let left: Line[] = [],
    right: Line[] = []
  function flush() {
    for (let i = 0; i < Math.max(left.length, right.length); i++) pairs.push([left[i], right[i]])
    left = []
    right = []
  }
  for (const l of lines) {
    if (l.kind === '-') left.push(l)
    else if (l.kind === '+') right.push(l)
    else {
      flush()
      pairs.push([l, l])
    }
  }
  flush()
  return pairs
}
export function Diff({
  f,
  hash = '',
  base = '',
  revision,
  clear,
}: {
  f?: FileChange
  hash?: string
  base?: string
  revision: number
  clear: () => void
}) {
  const [text, set] = useState(''),
    [selected, select] = useState<number[]>([]),
    [side, toggle] = useState(f?.area !== 'history'),
    [conflict, stages] = useState<string[]>()
  const req = useRef(0),
    prev = useRef(''),
    anchor = useRef<number | undefined>(undefined)
  const file = f?.file,
    history = f?.area === 'history',
    index = f?.area === 'index',
    merge = f?.area === 'conflicts'
  const id = JSON.stringify([file, f?.area, hash, base])
  const canPatch = (f?.kind === 'M' || f?.kind === '?') && !history && !merge
  useMessages((m) => {
    if (m.request !== req.current) return
    if (m.type === 'diff') {
      set(m.text)
      if (prev.current !== m.text) select([])
      prev.current = m.text
    }
    if (m.type === 'conflict') stages(m.texts)
  }, false)
  useEffect(() => {
    set('')
    stages(undefined)
    select([])
    anchor.current = undefined
  }, [id])
  useEffect(() => {
    if (f)
      send(merge ? 'conflict' : 'diff', { request: (req.current = request()), file, change: f, hash, base })
  }, [id, revision])
  const blocks = useMemo(
    () =>
      hunks(text).map((h) => {
        const parts = h.header.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/)
        let a = Number(parts?.[1]),
          b = Number(parts?.[2])
        const rows = h.lines.map((s, i) => ({
          s: s.slice(1),
          n: h.start + i + 1,
          kind: s[0],
          old: ['+', '\\'].includes(s[0]) ? undefined : a++,
          next: ['-', '\\'].includes(s[0]) ? undefined : b++,
        }))
        return { h, rows, pairs: pair(rows), all: rows.filter((x) => '+-'.includes(x.kind)).map((x) => x.n) }
      }),
    [text],
  )
  if (!f) return <div className="center">{icon('diff')} 选择文件查看差异</div>
  const patch = (indices: number[], discard = false) =>
    send('patch', { change: f, indices, id: discard ? 'discard' : index ? 'unstage' : 'stage' })
  const line = (l: Line | undefined, which?: 'old' | 'next') => {
    if (!l) return <div className="gline gblank" />
    const changed = l.kind === '+' || l.kind === '-'
    return (
      <div
        key={l.n}
        className={
          'gline ' +
          (l.kind === '+' ? 'gplus' : l.kind === '-' ? 'gminus' : '') +
          (selected.includes(l.n) ? ' gpick' : '')
        }
      >
        <button
          disabled={!changed || !canPatch}
          title="点击行号选择 · Shift 连选"
          onClick={(e) => {
            if (e.shiftKey && anchor.current !== undefined) {
              const a = anchor.current
              select(
                blocks.flatMap((x) => x.all).filter((i) => i >= Math.min(a, l.n) && i <= Math.max(a, l.n)),
              )
            } else {
              anchor.current = l.n
              select((old) => (old.includes(l.n) ? old.filter((i) => i !== l.n) : [...old, l.n]))
            }
          }}
        >
          {which ? (
            <span>{l[which]}</span>
          ) : (
            <>
              <span>{l.old}</span>
              <span>{l.next}</span>
            </>
          )}
          {l.kind}
        </button>
        <code>{l.s}</code>
      </div>
    )
  }
  return (
    <div className="gcol">
      <div className="gbar gflow">
        {icon('file-code')}
        <b title={file} className="grow">
          {file}
        </b>
        {!merge && (
          <div className="gseg">
            <button className={!side ? 'active' : ''} onClick={() => toggle(false)}>
              行内
            </button>
            <button className={side ? 'active' : ''} onClick={() => toggle(true)}>
              并排
            </button>
          </div>
        )}
        <Button
          name="diff"
          title="打开原生差异编辑器"
          click={() => send('native', { change: f, hash, base })}
        />
        {history && (
          <>
            <Button
              name="file-code"
              title="打开历史版本"
              disabled={f.kind === 'D'}
              click={() => send('snapshot', { rev: hash, file })}
            />
            <Button
              name="discard"
              title="恢复此版本"
              disabled={f.kind === 'D'}
              click={() => act('restore', { file, hash })}
            />
          </>
        )}
        <Button name="history" title="文件历史" click={() => act('history', { file })} />
        <Button name="person" title="Blame" click={() => act('blame', { file, hash })} />
        <Button
          name="edit"
          title="编辑工作区文件"
          disabled={f.kind === 'D'}
          click={() => send('edit', { file })}
        />
        <Button name="close" title="关闭差异" click={clear} />
      </div>
      {merge ? (
        <>
          <div className="gbar gflow">
            <button onClick={() => act('useOurs', { file })}>采用当前</button>
            <button onClick={() => act('useTheirs', { file })}>采用传入</button>
            <button onClick={() => send('edit', { file })}>编辑合并结果</button>
            <button className="primary" onClick={() => act('stage', { files: [f] })}>
              标记已解决
            </button>
          </div>
          <div className="gmerge">
            {['共同祖先 · Base', '当前 · Ours', '传入 · Theirs'].map((name, i) => (
              <div key={i} className="gcol">
                <b>{name}</b>
                <pre>{conflict?.[i] || '（无内容）'}</pre>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          {canPatch && selected.length > 0 && (
            <div className="gbar">
              {selected.length} 行
              <button className="primary" onClick={() => patch(selected)}>
                {index ? '取消暂存选中行' : '暂存选中行'}
              </button>
              {!index && f.kind === 'M' && <button onClick={() => patch(selected, true)}>丢弃选中行</button>}
              <button onClick={() => select([])}>清除</button>
            </div>
          )}
          {side && (
            <div className="gpair gheads">
              <span>{history ? base.slice(0, 8) || '初始版本' : index ? 'HEAD' : '暂存区'}</span>
              <span>{history ? hash.slice(0, 8) : index ? '暂存区' : '工作区'}</span>
            </div>
          )}
          <div className="gscroll gdiff" key={id}>
            {!blocks.length ? (
              <pre className="graw">{text || '没有文本差异'}</pre>
            ) : (
              blocks.map(({ h, rows, pairs, all }) => (
                <div key={h.start}>
                  <div className="ghunk row">
                    <code className="grow">{h.header}</code>
                    {canPatch && (
                      <>
                        <button onClick={() => patch(all)}>{index ? '取消暂存块' : '暂存块'}</button>
                        {!index && f.kind === 'M' && <button onClick={() => patch(all, true)}>丢弃块</button>}
                      </>
                    )}
                  </div>
                  {side ? (
                    <div className="gpair gpairCode">
                      {pairs.map(([a, b], i) => (
                        <React.Fragment key={i}>
                          {line(a, 'old')}
                          {line(b, 'next')}
                        </React.Fragment>
                      ))}
                    </div>
                  ) : (
                    <div className="ginline">{rows.map((x) => line(x))}</div>
                  )}
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  )
}
export function FileList({
  items,
  select,
  chosen,
  group,
}: {
  items: FileChange[]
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
          {!!items.length && (
            <Button
              name={index ? 'remove' : 'add'}
              title={index ? '全部取消暂存' : '全部暂存'}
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
            onClick={() => select(f)}
            onDoubleClick={() => f.kind !== 'D' && send('edit', { file: f.file })}
          >
            {icon('file')}
            <span className="grow">{f.file}</span>
          </button>
          {group ? (
            <>
              <small>{f.kind}</small>
              {area === 'changes' && (
                <Button name="discard" title="丢弃" click={() => act('discard', { files: [f] })} />
              )}
              <Button
                name={index ? 'remove' : 'add'}
                title={index ? '取消暂存' : '暂存'}
                click={() => act(index ? 'unstage' : 'stage', { files: [f] })}
              />
            </>
          ) : (
            <>
              <small className="gadd">{f.plus === '-' ? '二进制' : '+' + (f.plus || 0)}</small>
              <small className="gdel">{f.minus === '-' ? '' : '−' + (f.minus || 0)}</small>
            </>
          )}
        </div>
      ))}
    </>
  )
}
export function Workspace({
  state,
  revision,
  drafted,
}: {
  state: State
  revision: number
  drafted: (s: string) => void
}) {
  const [f, choose] = useState<FileChange | undefined>(state.files[0]),
    [draft, update] = useState(state.draft)
  const chosen =
    state.files.find((x) => x.file === f?.file && x.area === f.area) || (f ? state.files[0] : undefined)
  useMessages((m) => {
    if (m.type === 'draft') update(m.draft)
  }, false)
  const change = (draft: string) => {
    update(draft)
    drafted(draft)
    send('draft', { draft })
  }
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
                group={['合并冲突', '未暂存的更改', '已暂存的更改'][i]}
                chosen={chosen}
                select={choose}
              />
            )
          })}
          {!state.files.length && <div className="center">工作区干净</div>}
        </div>
        <div className="gcol gcommit">
          <textarea
            value={draft}
            placeholder="提交消息 (Ctrl+Enter)"
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.ctrlKey) act('commit')
            }}
          />
          <div className="row">
            <button className="primary grow" onClick={() => act('commit')}>
              {icon('check')}提交已暂存
            </button>
            <button onClick={() => act('amend')}>Amend</button>
          </div>
        </div>
      </Split>
      <Diff f={chosen} revision={revision} clear={() => choose(undefined)} />
    </Split>
  )
}
