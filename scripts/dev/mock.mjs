import { loc, rows, state, detail } from '../../tests/fixtures/git.mjs'
import { servers, tunnels } from '../../tests/fixtures/tunnels.mjs'
import { monitorSample } from '../../tests/fixtures/monitor.mjs'

const hosts = [
  { host: loc.host, home: '/home/lab', monitoring: true, status: 'Connected' },
  { host: 'Build-02', status: 'Not Connected' },
]
const entries = ['assets', 'data', 'notebooks', 'src', 'config.yaml', 'README.md', 'train.py', 'data.py']
const roots = [loc, { host: 'Build-02', path: '/srv/metrics' }, { host: '', path: 'D:/Projects/api' }].map(
  (r) => ({
    ...r,
    name: r.path.split('/').pop(),
    key: r.host + r.path,
  }),
)
const accounts = {
  sources: [
    { type: 'github', name: 'Maya', id: 'github-maya', accountId: '110' },
    { type: 'gcm', id: 'lab', name: 'Lab' },
  ],
  defaults: { global: 'auto', hosts: { local: '' }, repos: {} },
  repos: [
    {
      ...state,
      key: 'repo',
      workspace: true,
      nativeFetch: true,
      access: { origin: { fetch: 'Lab', push: 'Maya' } },
    },
  ],
  bindings: [],
}
const original = 'def train(model, data):\n    model.train()\n    outputs = model(data)\n    return outputs\n'
const modified = original.replace('    outputs', '    with torch.autocast("cuda"):\n        outputs')
function git(scene, m, send) {
  const reply = (payload) => send({ ...m, ...payload })
  if (m.type === 'ready') {
    if (scene === 3) return send({ type: 'offline', loc })
    const conflict = { file: 'train.py', area: 'conflicts', kind: 'UU' }
    const repo =
      scene === 1
        ? { ...state, head: '', refs: [], files: [], branch: 'main' }
        : scene === 2
          ? { ...state, operation: 'merge', files: [conflict, ...state.files.slice(1)] }
          : state
    send({ type: 'location', loc })
    send({ type: 'state', state: repo })
    if (scene === 2) {
      const observer = new MutationObserver(() => {
        const changes = document.querySelector('.gnav button')
        if (changes) {
          observer.disconnect()
          changes.click()
        }
      })
      observer.observe(document.getElementById('root'), { childList: true, subtree: true })
    }
  } else if (m.type === 'worktrees') {
    const current = {
      ...state.refs.at(-1),
      current: true,
      primary: true,
      note: state.branch,
      dirty: 3,
      conflicts: scene === 2 ? 1 : 0,
    }
    reply({ overview: { trees: scene === 1 ? [] : [current], base: 'main', unmerged: [state.branch] } })
  } else if (m.type === 'worktreeFiles') reply({ files: state.files })
  else if (m.type === 'history') {
    const term = (m.query ?? '').toLowerCase()
    reply({
      rows:
        scene === 1 || m.skip
          ? []
          : rows.filter((r) => (r.subject + ' ' + r.author + ' ' + r.oid).toLowerCase().includes(term)),
    })
  } else if (m.type === 'detail') {
    const row = rows.find((r) => r.oid === m.hash) ?? rows[0]
    reply({
      detail: {
        ...detail,
        hash: row.oid,
        body: row.subject,
        author: row.author,
        parents: row.parents,
        base: row.parents[0],
      },
    })
  } else if (m.type === 'diff') reply({ original, modified, label: m.change.file })
  else if (m.type === 'treeEntries')
    reply({
      entries: detail.files.map(({ file }) => ({ name: file, type: 'blob', mode: '100644', oid: m.hash })),
    })
  else if (m.type === 'treePreview') reply({ text: modified })
  else if (m.type === 'comparisonFiles') reply({ files: detail.files.slice(1) })
  else if (m.type === 'commitDetailsPosition') reply({})
  else if (!['layout', 'gitNavigation', 'draft', 'stopWorktrees'].includes(m.type)) return false
  return true
}

let folder = loc
function files(scene, m, send) {
  if (scene === 2) return send({ type: 'offline', folder, hosts, scope: 'all' })
  if (m.type === 'go') folder = m.folder
  if (!['ready', 'go', 'search'].includes(m.type)) return false
  const query = m.text || ''
  const items = entries
    .map((name, i) => ({
      host: folder.host,
      path: folder.path.replace(/\/$/, '') + '/' + name,
      name,
      directory: i < 4,
      mtime: Date.now() - (i + 1) * 5700000,
      size: 23610 * (i + 1),
    }))
    .filter((item) => item.name.toLowerCase().includes(query.toLowerCase()))
  const page = {
    folder,
    items: scene === 1 ? [] : items,
    hosts,
    roots: [roots[2]],
    hidden: false,
    tasks: [],
    favorites: [loc],
    query,
  }
  send({ type: 'files', page, reason: m.reason || (query ? 'search' : 'initial') })
  send({ type: 'quickAccess', quick: { profile: 'Training', projects: roots, favorites: [loc], recent: [] } })
  const parts = folder.path.split('/')
  send({
    type: 'folderRows',
    reveal: 1,
    rows: parts.map((part, depth) => ({
      loc: { host: folder.host, path: parts.slice(0, depth + 1).join('/') || '/' },
      label: part || folder.host + ' · /',
      expanded: true,
      depth,
      selected: depth === parts.length - 1,
    })),
  })
  return true
}
const environments = [
  { host: '', local: true, name: 'Local', status: 'Connected' },
  ...hosts.map((h) => ({ ...h, name: h.host, kind: 'ssh' })),
  { host: 'WSL:Ubuntu', name: 'Ubuntu', kind: 'wsl', status: 'Not Connected' },
  { host: 'Docker:runner', name: 'runner', kind: 'docker', status: 'Not Connected' },
]
const base = {
  id: 'default',
  name: 'Default',
  roots: [],
  repositories: [],
  order: 'manual',
  field: 'name',
  prefix: false,
  grouped: false,
  descending: false,
}
let opened = 'training'
function profiles(scene, m, send) {
  if (m.type === 'select') opened = m.id
  send({
    type: 'profiles',
    opened,
    last: opened,
    appearance: { modern: scene === 2 },
    profiles: [
      base,
      {
        ...base,
        id: 'training',
        name: 'Training',
        roots,
        repositories: [roots[0]],
        linked: roots.map((r) => r.host),
      },
    ],
    inventory: {
      roots,
      repositories: [roots[0]],
      environments,
      canWSL: true,
      tunnels: [],
      snippets: [],
      searches: [],
    },
  })
  if (scene === 1 && m.type === 'ready') send({ type: 'showEnvironments' })
  return ['ready', 'select', 'collapse'].includes(m.type)
}
const tasks = ['Fetch origin', 'Pull origin', 'Commit'].map((label, id) => ({
  ...loc,
  label,
  id,
  status: ['Running', 'In Queue', 'Succeeded'][id],
  started: Date.now() - 103000,
  ended: id === 2 ? Date.now() - 102600 : undefined,
  queued: Date.now() - 103000,
  background: id === 0,
  source: id === 0 ? 'background' : 'user',
  command: ['git fetch --progress origin', 'git pull', 'git commit'][id],
  output: id === 0 ? 'Fetching origin' : '',
  last: Date.now() - 91000,
  stall: 30,
}))
// The preview uses sample folders only. It cannot open the native folder picker.
const workspace = roots.map((r) => ({ ...r, id: r.key, online: r.host !== 'Build-02' }))
const scopes = { workspace: { roots: workspace, ids: workspace.map((r) => r.id) } }
let scope = 'workspace'
function search(m, send) {
  const current = scopes[scope]
  if (m.type === 'scope') {
    scope = m.scope
    scopes[scope] ??= {
      roots: current.roots.filter((r) => current.ids.includes(r.id)),
      ids: [...current.ids],
    }
  } else if (m.type === 'checkFolders') current.ids = m.ids
  else if (m.type === 'addFolders' && scope === 'custom') {
    const sample = { host: 'Ubuntu', kind: 'wsl', path: '/home/demo/code', id: 'wsl-code', online: true }
    if (!current.roots.some((r) => r.id === sample.id)) current.roots.push(sample)
    if (!current.ids.includes(sample.id)) current.ids.push(sample.id)
  } else if (m.type === 'removeFolder' && scope === 'custom') {
    current.roots = current.roots.filter((r) => r.id !== m.id)
    current.ids = current.ids.filter((id) => id !== m.id)
  } else if (m.type === 'preview') {
    send({ type: 'preview', index: m.index, start: 0, lines: modified.split('\n') })
    return true
  } else if (m.type === 'run') {
    send({ type: 'begin' })
    let index = 0
    const includes = (s, term) =>
      m.q.caseSensitive ? s.includes(term) : s.toLowerCase().includes(term.toLowerCase())
    for (const id of m.ids) {
      if (!current.roots.find((r) => r.id === id)?.online) {
        send({ type: 'partial', id, reason: 'Disconnected' })
        continue
      }
      const rows = entries
        .filter((name) => includes(name, m.q.name))
        .flatMap((label) => {
          const file = { label, path: 'src/' + label, directory: !label.includes('.') }
          if (!m.q.content) return [{ ...file, index: index++ }]
          if (!label.endsWith('.py')) return []
          return modified
            .split('\n')
            .flatMap((excerpt, i) =>
              includes(excerpt, m.q.text) ? [{ ...file, excerpt, line: i + 1, index: index++ }] : [],
            )
        })
      send({ type: 'rows', id, rows })
    }
    send({ type: 'finished' })
    return true
  } else if (m.type !== 'ready') return false
  send({ type: 'scopes', scope, ...scopes[scope] })
  return true
}
export function handle(view, scene, m, send) {
  if (view === 'git') return git(scene, m, send)
  if (view === 'files') return files(scene, m, send)
  if (view === 'profiles') return profiles(scene, m, send)
  if (view.startsWith('search')) return search(m, send)
  if (m.type === 'activityDetail') return true
  if (m.type !== 'ready') return false
  if (view === 'monitor' || view === 'monitorSidebar') {
    const offline = hosts.map((h) => ({ ...h, monitoring: false, status: 'Not Connected' }))
    const page =
      scene === 1 ? { hosts: offline, host: loc.host } : view === 'monitor' ? monitorSample(hosts) : { hosts }
    send({ type: 'monitor', page })
  } else if (view === 'tunnels') {
    send({
      type: 'tunnels',
      data:
        scene === 1
          ? { servers: servers.map((s) => ({ ...s, online: false })), tunnels: [] }
          : { servers, tunnels: scene === 2 ? tunnels.filter((t) => t.phase === 'Failed') : tunnels },
    })
  } else if (view === 'gitAccounts')
    send({ type: 'accounts', data: scene ? { ...accounts, sources: [], repos: [] } : accounts })
  else if (view === 'gitActivity') send({ type: 'activities', tasks: scene ? [] : tasks })
  return true
}
