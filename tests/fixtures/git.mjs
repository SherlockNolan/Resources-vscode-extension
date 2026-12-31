const loc = { host: 'Lab-GPU', path: '/home/lab/training' },
  now = Date.now()
const sha = (i) => (1234567890000 + i * 342543).toString(16).padEnd(40, 'f')
const names = [
  'Enable mixed precision training',
  'Merge branch fix/loader',
  'Cache tokenized batches',
  'Tune batch size',
  'Update README',
  'Add AMP training flag',
  'Merge branch main into feature/amp',
  'Refactor data loader',
  'Improve logging and metrics',
  'Initial commit',
]
const rows = Array.from({ length: 160 }, (_, i) => ({
  oid: sha(i),
  parents: (i === 1 ? [2, 3] : i === 2 ? [4] : i === 3 ? [5] : i === 6 ? [7, 8] : [i + 1]).map(sha),
  time: Date.now() / 1000 - i * 3500,
  author: ['Lin', 'Wang', 'Zhang'][i % 3],
  subject: names[i % 10],
}))
const refs = [
  'main',
  'feature/amp',
  'fix/loader',
  'origin/main',
  'origin/feature/amp',
  'v1.2.0',
  'stash@{0}',
  '/home/lab/training',
].map((name, i) => ({
  name,
  type: ['branch', 'branch', 'branch', 'remote', 'remote', 'tag', 'stash', 'worktree'][i],
  oid: sha([6, 0, 3, 7, 1, 4, 3, 0][i]),
}))
const files = ['train.py', 'data.py', 'config.yaml'].map((file, i) => ({
  file,
  kind: 'M',
  area: i === 2 ? 'index' : 'changes',
  plus: '4',
  minus: '2',
}))
const state = {
  ...loc,
  branch: 'feature/amp',
  head: sha(0),
  refs,
  files,
  identity: 'Lin',
  remotes: ['origin'],
  account: 'lab',
  draft: '',
}
const detail = {
  hash: sha(0),
  base: sha(1),
  body: names[0],
  date: '2026-01-18',
  author: 'Lin',
  parents: [sha(1)],
  files: files.map((f) => ({ ...f, area: 'history' })),
}
export { loc, now, sha, names, rows, refs, files, state, detail }
