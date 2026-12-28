import * as v from 'vscode'
import { Minimatch } from 'minimatch'
import type { Location } from '../types'
import { uri } from './provider'
import { child, paths } from './storage'

type FileExcludes = Record<string, boolean | { when: string }>

export function explorerExclusions(folder: Location, root: Location) {
  const resource = uri(folder)
  const nativeRoot = v.workspace.getWorkspaceFolder(resource)?.uri
  const p = paths(folder)
  const relative = p
    .relative(nativeRoot ? (folder.host ? nativeRoot.path : nativeRoot.fsPath) : root.path, folder.path)
    .split(p.sep)
    .join('/')
  const ignoreCase = !folder.host && process.platform !== 'linux'
  const expression = v.workspace.getConfiguration('files', resource).get<FileExcludes>('exclude', {})
  const rules = Object.entries(expression).flatMap(([pattern, value]) => {
    if (value !== true && !(value && typeof value === 'object' && typeof value.when === 'string')) return []
    return [
      {
        matcher: new Minimatch(pattern, {
          dot: true,
          nocase: ignoreCase,
          nonegate: true,
          nocomment: true,
          noext: true,
          platform: 'linux',
        }),
        when: typeof value === 'object' ? value.when : undefined,
      },
    ]
  })
  const nameKey = (name: string) => (ignoreCase ? name.toLowerCase() : name)
  // A "when" condition excludes the entry only if its named sibling exists.
  const match = (name: string): boolean | string[] => {
    const path = relative ? relative + '/' + name : name
    const siblings: string[] = []
    for (const { matcher, when } of rules) {
      if (!matcher.match(path)) continue
      if (!when) return true
      const base = name.slice(0, name.length - p.extname(name).length)
      const sibling = when.replace('$(basename)', base)
      try {
        child(folder, sibling)
        siblings.push(sibling)
      } catch {
        // Invalid sibling names cannot satisfy a condition.
      }
    }
    return siblings.length ? siblings : false
  }
  return { match, nameKey }
}
