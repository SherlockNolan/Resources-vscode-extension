import type { Ref, State } from '../../src/git/model'
import type { NavigationLayout, Section } from '../../src/git/navigation'
import { displayLanguage, tr } from '../../src/i18n'

interface Entry {
  label: string
  glyph: string
  detail?: string
  current?: boolean
  ref: Ref
}

export interface Folder {
  id: string
  label: string
  glyph?: 'cloud' | 'folder'
  count: number
  folders: Map<string, Folder>
  entries: Entry[]
}

function folder(id: string, label: string, glyph?: Folder['glyph']): Folder {
  return { id, label, glyph, count: 0, folders: new Map(), entries: [] }
}

function child(root: Folder, name: string, glyph?: Folder['glyph']) {
  let f = root.folders.get(name)
  if (!f) {
    f = folder(root.id + '/' + name, name, glyph)
    root.folders.set(name, f)
  }
  return f
}

const base = (name: string) => name.split(/[\\/]/).pop() || name
const glyphs = {
  branch: 'git-branch',
  remote: 'git-branch',
  stash: 'archive',
  worktree: 'worktree',
  tag: 'tag',
  module: 'package',
  log: 'history',
}

// Only the presentation is split. History, checkout and context commands keep the original ref.
export function navigationRefs(
  state: State,
  extra: Partial<Record<Section, Ref[]>>,
  flat: boolean,
  sort: NavigationLayout['sort'],
) {
  const roots: Record<Section, Folder> = {
    branch: folder('branch', ''),
    remote: folder('remote', ''),
    tag: folder('tag', ''),
    stash: folder('stash', ''),
    worktree: folder('worktree', ''),
    log: folder('log', ''),
    module: folder('module', ''),
  }
  const pathKey = (path: string) =>
    !state.host && /^[a-z]:|^\\\\/i.test(path) ? path.replaceAll('\\', '/').toLowerCase() : path
  const currentPath = pathKey(state.path)
  const trees = new Map(
    state.refs
      .filter((x) => x.type === 'worktree' && x.note && x.note !== 'detached')
      .map((x) => [x.note, base(x.name)]),
  )
  const remotes = [...state.remotes].sort((a, b) => b.length - a.length)
  for (const name of remotes) child(roots.remote, name, 'cloud')
  const collator = new Intl.Collator(displayLanguage(), { numeric: true })
  const compare = (a: string, b: string) => (sort === 'desc' ? -1 : 1) * collator.compare(a, b)
  for (const ref of [...state.refs, ...(extra.log || []), ...(extra.module || [])]) {
    const { type, name, note, oid } = ref
    let group = roots[type]
    let label = name,
      detail = oid.slice(0, 7),
      current = false
    if (type === 'remote') {
      const remote = remotes.find((r) => name.startsWith(r + '/')) || name.split('/')[0]
      group = child(group, remote, 'cloud')
      label = name.slice(remote.length + 1) || name
      group.count++
    }
    if (!flat && (type === 'branch' || type === 'remote')) {
      const parts = label.split('/')
      label = parts.pop()!
      for (const part of parts) group = child(group, part, type === 'branch' ? 'folder' : undefined)
    }
    if (type === 'branch') {
      current = state.branch === name
      detail = [note || tr('local only'), current ? state.ahead : trees.get(name)].filter(Boolean).join(' · ')
    } else if (type === 'worktree') {
      label = base(name)
      current = pathKey(name) === currentPath
      const branch = note && note !== 'detached' ? note : detail
      detail = current
        ? [state.branch || branch, state.files.length ? '*' : '', state.ahead].filter(Boolean).join(' ')
        : branch
    } else if (type === 'stash' || type === 'log') detail = note || detail
    group.entries.push({ label, glyph: glyphs[type], detail, current, ref })
  }
  function order(group: Folder) {
    group.folders = new Map([...group.folders].sort(([a], [b]) => compare(a, b)))
    for (const f of group.folders.values()) order(f)
    group.entries.sort(
      (a, b) =>
        Number(b.current && b.ref.type === 'worktree') - Number(a.current && a.ref.type === 'worktree') ||
        (a.ref.type === 'tag' && sort === 'default' ? compare(b.label, a.label) : compare(a.label, b.label)),
    )
  }
  // Git already returns stashes and reflog entries in reverse chronological order.
  for (const root of [roots.worktree, roots.branch, roots.remote, roots.tag, roots.module]) order(root)
  return roots
}
