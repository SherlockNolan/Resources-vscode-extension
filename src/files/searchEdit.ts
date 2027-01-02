import * as v from 'vscode'
import { tr } from '../i18n'
import type { Entry } from '../types'
import { uri } from './provider'
import { replaced } from './search'
import type { Query } from './query'
import { locationId } from './profiles'

export async function replaceResults(
  hits: Entry[],
  q: Query,
  replacement: string,
  preserve: boolean,
  signal: AbortSignal,
) {
  if (!q.content || !q.text || !hits.length || typeof replacement !== 'string' || replacement.length > 2000)
    return
  const files = new Map<string, Entry[]>()
  for (const hit of hits) {
    const id = locationId(hit)
    if (!files.has(id)) files.set(id, [])
    files.get(id)!.push(hit)
  }
  const edit = new v.WorkspaceEdit()
  const versions = new Map<v.TextDocument, number>()
  const changed = () => Error(tr('Files changed or lines were truncated. Search again before replacing.'))
  let total = 0
  let count = 0,
    example = ''
  for (const rows of files.values()) {
    signal.throwIfAborted()
    const target = uri(rows[0])
    const doc = await v.workspace.openTextDocument(target)
    versions.set(doc, doc.version)
    const lines = rows.map((row) => {
      if (!row.line || row.line > doc.lineCount) throw changed()
      const line = doc.lineAt(row.line - 1)
      if (line.text !== row.excerpt || line.text.length >= 512) throw changed()
      return line
    })
    const next = replaced(
      lines.map((l) => l.text),
      q,
      replacement,
      preserve,
    )
    lines.forEach((line, i) => {
      if (next[i] === line.text) return
      total += next[i].length
      if (total > 8388608) throw Error(tr('Replacement too large'))
      if (!example) example = line.text.slice(0, 150) + '\n→ ' + next[i].slice(0, 150)
      edit.replace(target, line.range, next[i])
      count++
    })
  }
  signal.throwIfAborted()
  if (!count) return v.window.showInformationMessage(tr('No changes to apply.'))
  const ok = tr('Replace All')
  const labels = [...files.values()].map(([f]) => (f.host || tr('Local')) + ' · ' + f.path)
  const answer = await v.window.showWarningMessage(
    tr('Replace matches on {0} lines in {1} files?', count, edit.size),
    {
      modal: true,
      detail: [
        tr('Only returned matches will be edited.'),
        ...labels.slice(0, 6),
        ...(labels.length > 6 ? ['…'] : []),
        '',
        example,
      ].join('\n'),
    },
    ok,
  )
  if (answer !== ok || signal.aborted) return
  for (const [doc, version] of versions) if (doc.isClosed || doc.version !== version) throw changed()
  if (!(await v.workspace.applyEdit(edit))) throw Error(tr('Could not apply replacements.'))
  return true
}
