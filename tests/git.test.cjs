const { test } = require('node:test')
const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const fs = require('node:fs/promises')
const { execFileSync, spawn } = require('node:child_process')
const path = require('node:path')
const { generateKeyPairSync } = require('node:crypto')
const { Server } = require('ssh2')
const { once } = require('node:events')
const { setTimeout: wait } = require('node:timers/promises')
const target = path.resolve('.test-output')
buildSync({
  stdin: {
    contents:
      "export * from './src/git/runner';export * from './src/git/model';export * from './src/git/repository';" +
      "export * from './src/git/navigation';export * from './webviews/git/refs';export * from './src/git/worktrees';" +
      "export * from './src/git/stash';export * from './src/git/refFilter'",
    resolveDir: process.cwd(),
  },
  platform: 'node',
  bundle: true,
  outfile: target + '/git.cjs',
})
const { Repository, Runner, clean, checkedURL, launch, parseStatus, graph, hunks, patchChoices } = require(
  target + '/git.cjs',
)
const { navigationLayout, navigationRefs, repoKey } = require(target + '/git.cjs')
const { createStash, inspectStash, stashDiff, stashLineIndices, stashPart } = require(target + '/git.cjs')
const {
  inspectWorktree,
  checkMerged,
  worktreeOverview,
  mergeWorktree,
  removeWorktree,
  historyRows,
  historyFocus,
  parseWorktrees,
} = require(target + '/git.cjs')

test('Git navigation validates saved layout and keys each server and Windows checkout separately', () => {
  const defaults = navigationLayout()
  assert.deepEqual(defaults.columns, { worktree: false, author: true, date: true, commit: true })
  assert.deepEqual(defaults.closed, ['log', 'module'])
  const saved = navigationLayout({
    columns: { worktree: true, date: false, commit: 0, extra: true },
    order: ['tag', 'tag', 'invalid'],
    hidden: ['branch', 'bad'],
    closed: [],
    flat: true,
    folders: ['branch/feat', 'invalid', 4],
    weights: { tag: 1.25, branch: NaN, unknown: 3 },
    sort: 'invalid',
  })
  assert.deepEqual(saved.order, ['tag', ...defaults.order.filter((x) => x !== 'tag')])
  assert.deepEqual(saved.hidden, ['branch'])
  assert.deepEqual(saved.closed, [])
  assert.deepEqual(saved.folders, ['branch/feat'])
  assert.deepEqual(saved.weights, { tag: 1.25 })
  assert.equal(saved.sort, 'default')
  assert.deepEqual(saved.columns, { worktree: true, author: true, date: false, commit: true })
  assert.deepEqual(navigationLayout(saved), saved)
  assert.notEqual(repoKey({ host: 'A', path: '/work' }), repoKey({ host: 'B', path: '/work' }))
  assert.equal(repoKey({ host: '', path: 'D:/Code/Lab' }), repoKey({ host: '', path: 'd:\\code\\lab' }))
})

test('Git navigation groups refs without changing action targets or chronological lists', () => {
  const oid = '123abcd'.padEnd(40, '0')
  const ref = (type, name, note) => ({ type, name, oid, note })
  const local = ref('branch', 'feat/ui/nav', 'team/origin/feat/ui/nav')
  const state = {
    host: '',
    path: 'D:\\lab',
    branch: 'main',
    files: [],
    remotes: ['team', 'team/origin'],
    refs: [
      local,
      ref('branch', 'fix/nav'),
      ref('remote', 'team/origin/main'),
      ref('tag', 'v0.2'),
      ref('tag', 'v0.12'),
      ref('worktree', 'D:/aaa', 'feat/ui/nav'),
      ref('worktree', 'd:/Lab', 'main'),
      ref('worktree', 'D:/zzz', 'detached'),
      ref('stash', 'stash@{0}', 'latest'),
      ref('stash', 'stash@{1}', 'previous'),
    ],
  }
  const tree = navigationRefs(state, {}, false, 'default')
  assert.equal(tree.worktree.entries[0].current, true)
  assert.equal(tree.worktree.entries[0].label, 'Lab')
  assert.equal(tree.worktree.entries[2].detail, '123abcd')
  assert.equal(tree.remote.folders.get('team').count, 0)
  assert.equal(tree.remote.folders.get('team/origin').entries[0].label, 'main')
  const leaf = tree.branch.folders.get('feat').folders.get('ui').entries[0]
  assert.equal(leaf.label, 'nav')
  assert.equal(leaf.ref, local)
  assert.equal(leaf.detail, 'team/origin/feat/ui/nav · aaa')
  assert.equal(tree.tag.entries[0].label, 'v0.12')
  const flat = navigationRefs(state, {}, true, 'desc')
  assert.deepEqual(
    flat.branch.entries.map((x) => x.label),
    ['fix/nav', 'feat/ui/nav'],
  )
  assert.equal(flat.stash.entries[0].detail, 'latest')
})

async function folder(t) {
  const root = await fs.mkdtemp(target + '/git-')
  t.after(async () => {
    if (path.dirname(root) === target && path.basename(root).startsWith('git-'))
      await fs.rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  return root
}
async function fixture(t) {
  const root = await folder(t)
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim()
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'dev@example.invalid')
  git('config', 'user.name', 'Dev')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'core.autocrlf', 'false')
  const file = "测试 ' file.jsx"
  const write = (s) => fs.writeFile(path.join(root, file), s)
  const runner = new Runner(() => {
    throw Error('no SSH')
  })
  t.after(() => runner.dispose())
  const repo = await Repository.open(runner, { host: '', path: root })
  return { repo, root, file, runner, write, git }
}
test('Git exclusion settings and runtime agree on exact names and prefix patterns', () => {
  const { refPatterns, defaultExcludedRefs, excluded } = require(target + '/git.cjs')
  const setting = require('../package.json').contributes.configuration.properties['resources.git.excludedRefs']
  assert.deepEqual(setting.default, defaultExcludedRefs)
  const pattern = new RegExp(setting.items.pattern)
  const valid = ['refs/orca/checkpoints/*', 'refs/heads/tmp-*', 'refs/tags/v1.0']
  const invalid = ['--all', 'main', 'refs/heads/*/tmp', 'refs/heads/foo?', 'refs/heads/[abc]', 'refs/heads/a b']
  assert.ok(valid.every((s) => pattern.test(s)))
  assert.ok(invalid.every((s) => !pattern.test(s)))
  assert.deepEqual(refPatterns([...valid, ...invalid, null, valid[0]]), valid)
  assert.deepEqual(refPatterns([]), [])
  assert.equal(excluded('refs/orca/checkpoints/session/turn'), true)
  assert.equal(excluded('refs/heads/orca/checkpoints/session/turn'), false)
  assert.equal(excluded('refs/tags/v1.01', valid), false)
})
test('exclude checkpoint refs before graph pagination and search, keeping shared history', async (t) => {
  const { repo, git } = await fixture(t)
  git('commit', '--allow-empty', '-qm', 'base')
  const tree = git('rev-parse', 'HEAD^{tree}')
  const checkpoint = git('commit-tree', tree, '-p', 'HEAD', '-m', 'snapshot')
  const ref = 'refs/orca/checkpoints/session/turn-1'
  git('update-ref', '--create-reflog', '-m', 'snapshot', ref, checkpoint)
  git('commit', '--allow-empty', '-qm', 'orca checkpoint ref=normal commit')
  await repo.refresh()
  const log = (skip = 0, query = '', limit = 160) => repo.history(skip, '', query, '', limit)
  assert.deepEqual((await log()).map((c) => c.subject), ['orca checkpoint ref=normal commit', 'base'])
  assert.equal((await log(1, '', 1))[0].subject, 'base')
  assert.deepEqual(await log(0, 'snapshot'), [])
  assert.ok(!(await repo.extra('log')).some((c) => c.oid === checkpoint))
  repo.state.excludedRefs = []
  assert.equal((await log(0, 'snapshot'))[0].oid, checkpoint)
  git('branch', 'tmp/keep', checkpoint)
  repo.state.excludedRefs = ['refs/orca/checkpoints/*']
  assert.equal((await log(0, 'snapshot'))[0].oid, checkpoint)
  repo.state.excludedRefs.push('refs/heads/tmp/keep')
  await repo.refresh()
  assert.deepEqual(await log(0, 'snapshot'), [])
  assert.ok(!repo.state.refs.some((r) => r.name === 'tmp/keep'))
  assert.equal(git('rev-parse', ref), checkpoint)
})
test('selective stash saves only picked layers and lines and validates stale files', async (t) => {
  const { repo, runner, root, file, git, write } = await fixture(t)
  const storage = {
    async existing({ path }) {
      try {
        const st = await fs.lstat(path)
        return {
          size: st.size, mtime: st.mtimeMs, mode: st.mode,
          directory: st.isDirectory(), link: st.isSymbolicLink(),
        }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    },
    remove: ({ path }) => fs.unlink(path),
  }
  const original = Array.from({ length: 36 }, (_, i) => 'original line ' + i)
  const text = (lines) => lines.join('\n') + '\n'
  const other = 'keep.txt'
  await write(text(original))
  await fs.writeFile(path.join(root, other), 'original\n')
  await fs.writeFile(path.join(root, '.gitignore'), '*.ignored\n')
  git('add', '.')
  git('commit', '-qm', 'initial')
  const staged = [...original]
  staged[3] = 'selected staged'
  await write(text(staged))
  git('add', '--', file)
  const working = [...staged]
  working[15] = 'selected unstaged'
  working[27] = 'keep unstaged'
  await write(text(working))
  await fs.writeFile(path.join(root, other), 'keep working change\n')
  await fs.writeFile(path.join(root, 'select me.txt'), 'untracked selected\n')
  await fs.writeFile(path.join(root, 'leave.txt'), 'untracked retained\n')
  await fs.writeFile(path.join(root, 'keep.ignored'), 'ignored\n')
  const inventory = await inspectStash(repo, storage)
  const find = (name, area) => inventory.candidates.find((p) => p.change.file === name && p.change.area === area)
  const selected = find(file, 'changes')
  const patch = await stashDiff(repo, selected.change)
  const lines = stashLineIndices(patch, [
    { side: 'original', start: 16, end: 16 },
    { side: 'modified', start: 16, end: 16 },
  ])
  const untracked = find('select me.txt', 'changes')
  const part = stashPart(patch, lines)
  assert.deepEqual(
    part.preview.map(({ line, side, text }) => [line, side, text]),
    [[16, 'original', 'original line 15'], [16, 'modified', 'selected unstaged']],
  )
  const picks = [find(file, 'index'), { ...selected, part }, untracked]
  const stash = await createStash(repo, storage, inventory, picks, 'Mixed selection', () => {})
  assert.equal(git('rev-parse', 'stash@{0}'), stash)
  assert.match(git('stash', 'list'), /Mixed selection/)
  assert.equal(git('show', 'stash@{0}^2:' + file), text(staged).trim())
  assert.equal(git('show', 'stash@{0}^3:select me.txt'), 'untracked selected')
  const stashed = [...staged]
  stashed[15] = working[15]
  assert.equal(git('show', 'stash@{0}:' + file), text(stashed).trim())
  const remaining = [...original]
  remaining[27] = working[27]
  assert.equal(await fs.readFile(path.join(root, file), 'utf8'), text(remaining))
  assert.equal(git('diff', '--cached', '--name-only'), '')
  assert.equal(await fs.readFile(path.join(root, other), 'utf8'), 'keep working change\n')
  await assert.rejects(fs.stat(path.join(root, 'select me.txt')), { code: 'ENOENT' })
  assert.equal(await fs.readFile(path.join(root, 'leave.txt'), 'utf8'), 'untracked retained\n')
  assert.equal(await fs.readFile(path.join(root, 'keep.ignored'), 'utf8'), 'ignored\n')
  const clean = path.join(root, '.git', 'apply-test')
  git('worktree', 'add', '-q', '--detach', clean, 'HEAD')
  git('-C', clean, 'stash', 'apply', '--index', stash)
  assert.equal(await fs.readFile(path.join(clean, file), 'utf8'), text(stashed))
  assert.equal(git('-C', clean, 'show', ':' + file), text(staged).trim())
  assert.equal(await fs.readFile(path.join(clean, 'select me.txt'), 'utf8'), 'untracked selected\n')
  git('worktree', 'remove', '--force', clean)
  const before = await inspectStash(repo, storage)
  const old = before.candidates.find((p) => p.change.file === other)
  await fs.writeFile(path.join(root, other), 'changed after opening the review\n')
  await assert.rejects(createStash(repo, storage, before, [old], '', () => {}), /selection changed/)
  assert.equal(git('rev-parse', 'stash@{0}'), stash)
  assert.ok(!runner.history.some((a) => a.label === 'Prepare Stash' && a.retry))
  const overlappingStage = [...remaining]
  overlappingStage[15] = 'staged replacement'
  await write(text(overlappingStage))
  git('add', '--', file)
  const overlappingWork = [...overlappingStage]
  overlappingWork[15] = 'unstaged replacement'
  await write(text(overlappingWork))
  const overlapping = await inspectStash(repo, storage)
  const workingOnly = overlapping.candidates.find((p) => p.change.file === file && p.change.area === 'changes')
  await assert.rejects(
    createStash(repo, storage, overlapping, [workingOnly], '', () => {}),
    /depend on unselected changes/,
  )
  assert.equal(await fs.readFile(path.join(root, file), 'utf8'), text(overlappingWork))
  assert.equal(git('show', ':' + file), text(overlappingStage).trim())
  assert.equal(git('rev-parse', 'stash@{0}'), stash)
})
test('graph keeps independent tips separate until the common parent and colours tracks, not slots', () => {
  const rows = [
    { oid: 'd0eceae', parents: ['aa882fe'] },
    { oid: '412667f', parents: ['aa882fe'] },
    { oid: 'aa882fe', parents: ['648dc34', '4a70743'] },
    { oid: '4a70743', parents: ['9b810c5'] },
    { oid: '9b810c5', parents: ['c356fad'] },
    { oid: '648dc34', parents: ['455652f'] },
    { oid: '455652f', parents: ['5ba3d8b', 'c356fad'] },
    { oid: 'c356fad', parents: ['base'] },
    { oid: '5ba3d8b', parents: ['base'] },
    { oid: 'base', parents: [] },
  ]
  const layout = graph(rows, 'd0eceae')
  const [head, tip, fork, branch] = layout
  assert.deepEqual(head.edges, [])
  assert.equal(tip.index, 1)
  assert.deepEqual(tip.edges, [{ from: 0, to: 0, color: head.color, source: rows[0].oid }])
  assert.deepEqual(fork.edges, [
    { from: 0, to: 0, color: head.color, source: rows[0].oid },
    { from: 1, to: 0, color: tip.color, source: rows[1].oid },
  ])
  assert.equal(branch.index, tip.index)
  assert.notEqual(branch.color, tip.color)
  for (const i of [0, 2, 5, 6, 8, 9]) {
    assert.equal(layout[i].index, 0)
    assert.equal(layout[i].color, head.color)
  }
  for (const i of [3, 4, 5, 6, 7, 8, 9]) {
    for (const edge of layout[i].edges) {
      assert.equal(edge.color, edge.from || edge.to ? branch.color : head.color)
    }
  }
  // Loading a subsequent page cannot change a track already on the screen.
  assert.deepEqual(graph(rows.slice(0, 6), 'd0eceae', true), layout.slice(0, 6))
})
test('graph reserves the HEAD track and skips absent parents in filtered history', () => {
  const rows = [
    { oid: 'other', parents: ['base'] },
    { oid: 'head', parents: ['base'] },
    { oid: 'base', parents: [] },
  ]
  const [other, head, base] = graph(rows, 'head')
  assert.equal(other.index, 1)
  assert.equal(head.index, 0)
  assert.equal(base.index, 0)
  assert.equal(base.color, head.color)
  assert.deepEqual(head.edges, [{ from: 1, to: 1, color: other.color, source: 'other' }])
  const filtered = graph(rows.slice(0, 2))
  assert.ok(filtered.every((r) => r.edges.length === 0 && r.width === 1))
})
test('native multi-select retains old/new line numbers and patch indices across hunks', () => {
  const text = [
    '@@ -1,2 +1,3 @@',
    ' same',
    '-before',
    '+after',
    '+new',
    '@@ -15 +16 @@',
    '-old',
    '+last',
    '\\ No newline at end of file',
  ].join('\n')
  const rows = patchChoices(text)
  assert.deepEqual(
    rows.map((x) => x.indices),
    [[2, 3, 4], [2], [3], [4], [6, 7], [6], [7]],
  )
  assert.deepEqual(
    rows.slice(-2).map((x) => x.label),
    ['$(remove) 15', '$(add) 16'],
  )
  assert.deepEqual(patchChoices('Binary files differ'), [])
})
test('empty, binary and renamed files, commits, branches and staged/unstaged partial changes', async (t) => {
  const { repo, git, root, file, write } = await fixture(t)
  await repo.refresh()
  assert.equal(repo.state.branch, 'main')
  assert.equal(repo.state.head, '')
  assert.deepEqual(await repo.history(0, '', '', ''), [])
  await write('one\ntwo\nthree\nfour\n')
  await repo.refresh(false)
  const added = await repo.diff(repo.state.files[0])
  assert.match(added, /\+one/)
  await repo.patch(repo.state.files[0], added, [added.split('\n').indexOf('+one')], 'stage')
  assert.equal(git('show', ':' + file), 'one')
  git('add', '.')
  git('commit', '-qm', 'start')
  const first = git('rev-parse', 'HEAD')
  await write('A\ntwo\nthree\nB\n')
  await repo.refresh()
  assert.equal(repo.state.head, first)
  const f = repo.state.files[0]
  assert.equal(f.file, file)
  const text = await repo.diff(f),
    changes = text.split('\n')
  const selected = patchChoices(text)
    .slice(1, 3)
    .flatMap((x) => x.indices)
  assert.deepEqual(selected, [changes.indexOf('-one'), changes.indexOf('+A')])
  await repo.patch(f, text, selected, 'stage')
  assert.equal(git('show', ':' + file), 'A\ntwo\nthree\nfour')
  await assert.rejects(repo.patch(f, text, [5], 'stage'), /file changed/i)
  await repo.refresh(false)
  const staged = repo.state.files.find((x) => x.area === 'index')
  const patch = await repo.diff(staged),
    rows = patch.split('\n')
  await repo.patch(staged, patch, [rows.indexOf('+A'), rows.indexOf('-one')], 'unstage')
  assert.equal(git('show', ':' + file), 'one\ntwo\nthree\nfour')
  await repo.patch(f, text, [changes.indexOf('-four'), changes.indexOf('+B')], 'discard')
  assert.equal(await fs.readFile(path.join(root, file), 'utf8'), 'A\ntwo\nthree\nfour\n')
  git('add', '.')
  git('commit', '-qm', 'edit')
  git('mv', file, 'new file')
  await fs.writeFile(path.join(root, 'binary'), Buffer.from([0, 5, 1]))
  git('add', '.')
  git('commit', '-qm', 'move')
  const list = await repo.history(0, '', '', '')
  assert.equal(list.length, 3)
  assert.equal((await repo.history(1, '', '', '', 1))[0].subject, 'edit')
  assert.equal((await repo.history(0, '', 'start', ''))[0].oid, first)
  const detail = await repo.detail(list[0].oid)
  assert.equal(detail.files.find((x) => x.kind === 'R').old, file)
  assert.equal(detail.files.find((x) => x.file === 'binary').plus, '-')
  assert.equal((await repo.detail(first)).files[0].plus, '4')
  assert.match(await repo.blob(first, file), /one/)
  assert.match(await repo.diff(detail.files[1], detail.hash, detail.base), /rename/)
  await assert.rejects(repo.blob(detail.hash, 'binary'), /binary/i)
})
test('read-only snapshots enumerate one directory at a time and compare arbitrary revisions', async (t) => {
  const { repo, git, root } = await fixture(t)
  const dir = 'nested [one] 文件'
  const sub = dir + '/part'
  const file = sub + '/space name.ts'
  await fs.mkdir(path.join(root, sub), { recursive: true })
  await fs.writeFile(path.join(root, file), 'snapshot\n')
  git('add', '.')
  git('commit', '-qm', 'nested')
  const first = git('rev-parse', 'HEAD')
  await fs.writeFile(path.join(root, file), 'changed\n')
  git('add', '.')
  git('commit', '-qm', 'change')
  git('rm', '-q', file)
  git('commit', '-qm', 'delete')
  const last = git('rev-parse', 'HEAD')
  const entries = await repo.tree(first)
  assert.deepEqual(
    entries.map((e) => [e.type, e.name]),
    [['tree', dir]],
  )
  assert.equal((await repo.tree(first, dir))[0].name, 'part')
  const blob = (await repo.tree(first, sub))[0]
  assert.equal(blob.type, 'blob')
  assert.equal(blob.oid, git('rev-parse', first + ':' + file))
  assert.equal(await repo.blob(first, file), 'snapshot\n')
  assert.deepEqual(await repo.tree(last), [])
  assert.equal((await repo.changedFiles(last, first))[0].kind, 'D')
  assert.equal((await repo.changedFiles(first, last))[0].kind, 'A')
  await assert.rejects(repo.tree('--all'), /Invalid/)
  await assert.rejects(repo.tree(first, '../outside'), /Invalid/)
  assert.equal(git('rev-parse', 'HEAD'), last)
  assert.equal(git('status', '--porcelain'), '')
})
test('branch filters page one union, excluding unrelated heads and duplicate ancestors', async (t) => {
  const { repo, git } = await fixture(t)
  const commit = (message) => {
    git('commit', '--allow-empty', '-qm', message)
    return git('rev-parse', 'HEAD')
  }
  const base = commit('base')
  git('switch', '-qc', 'feature')
  const feature = commit('selected feature')
  git('switch', '-q', 'main')
  const main = commit('selected main')
  commit('unrelated')
  const tips = [main, feature, main]
  const history = (skip = 0, text = '') => repo.history(skip, tips, text, '', 2)
  const rows = [...(await history()), ...(await history(2))]
  assert.equal(rows.length, 3)
  assert.deepEqual(new Set(rows.map((r) => r.oid)), new Set([main, feature, base]))
  assert.equal(rows[2].oid, base)
  assert.equal((await history(0, 'selected')).length, 2)
  assert.deepEqual(await history(0, 'unrelated'), [])
  assert.equal((await repo.history(0, [feature, feature], '', ''))[0].oid, feature)
  await assert.rejects(repo.history(0, [main, '--all'], '', ''))
})
test('worktree graph distinguishes shared tips, missing paths and unborn HEAD', () => {
  const tip = '9'.repeat(40)
  const records = [
    ['worktree /bare', 'bare'],
    ['worktree /alpha', 'HEAD ' + tip, 'branch refs/heads/alpha'],
    ['worktree /beta', 'HEAD ' + tip, 'branch refs/heads/beta', 'locked reason'],
    ['worktree /missing', 'HEAD ' + tip, 'branch refs/heads/gone', 'prunable moved'],
    ['worktree /empty', 'HEAD ' + '0'.repeat(40), 'branch refs/heads/new'],
  ]
  const trees = parseWorktrees(records.map((lines) => lines.join('\0') + '\0\0').join(''))
  assert.equal(trees.length, 4)
  assert.equal(trees[0].primary, false)
  assert.equal(trees[1].locked, true)
  assert.equal(trees[2].missing, true)
  for (const tree of trees) tree.dirty = 1
  const commits = [
    { oid: tip, parents: ['base'] },
    { oid: 'base', parents: [] },
  ]
  const rows = historyRows(commits, trees, [])
  assert.deepEqual(
    rows.map((x) => x.tree?.note || x.oid),
    ['new', 'alpha', 'beta', tip, 'base'],
  )
  assert.deepEqual(rows[0].parents, [])
  const lanes = graph(rows, tip)
  assert.equal(lanes[3].edges.filter((e) => e.dashed).length, 2)
  assert.equal(
    lanes[4].edges.some((e) => e.dashed),
    false,
  )
  const alpha = { type: 'branch', name: 'alpha', oid: tip }
  assert.deepEqual(historyRows(commits, trees, [alpha]), commits)
  assert.equal(historyRows(commits, trees, [alpha], 'trees')[0].tree.name, '/alpha')
  const mixed = historyRows(commits, trees, [alpha, trees[1]])
  assert.deepEqual(
    mixed.map((r) => r.oid),
    ['worktree:/beta', tip, 'base'],
  )
  assert.deepEqual(
    historyRows([], trees, [trees[3]]).map((r) => r.oid),
    ['worktree:/empty'],
  )
  assert.deepEqual(historyFocus(rows, trees[1]).active, new Set(['worktree:/beta', tip, 'base']))
  assert.deepEqual(historyFocus(rows, alpha).active, new Set([tip, 'base']))
  assert.equal(historyRows(commits, trees, [{ type: 'tag', name: 'v1' }]).length, 2)
})

test('hover follows both parents of a merge and leaves unrelated tips alone', () => {
  const rows = [
    { oid: 'merge', parents: ['a', 'b'] },
    { oid: 'other', parents: ['a'] },
    { oid: 'a', parents: ['base'] },
    { oid: 'b', parents: ['base'] },
    { oid: 'base', parents: [] },
  ]
  const ref = { type: 'remote', name: 'origin/main', oid: 'merge' }
  assert.deepEqual(historyFocus(rows, ref).active, new Set(['merge', 'a', 'b', 'base']))
  assert.equal(historyFocus(rows.slice(1), ref), undefined)
})

test('Git before 2.36 can refresh and inspect linked worktrees', async (t) => {
  const { repo, runner, git } = await fixture(t)
  git('commit', '--allow-empty', '-qm', 'base')
  const dir = path.join(await folder(t), '中文 worktree')
  git('worktree', 'add', '-qb', 'side', '--', dir, 'HEAD')
  git('worktree', 'lock', '--reason', 'keep this checkout', dir)

  const run = runner.text.bind(runner)
  let versionChecks = 0
  runner.text = async (loc, args, options) => {
    if (args[0] === 'version' || args[0] === '--version') {
      versionChecks++
      return 'git version 2.35.3.windows.1\n'
    }
    if (args[0] !== 'worktree' || args[1] !== 'list') return run(loc, args, options)
    if (args.includes('-z')) throw Error("error: unknown switch `z'")
    return (await run(loc, args, options)).replace(/\r?\n/g, '\r\n')
  }

  await repo.refresh()
  const refs = repo.state.refs.filter((ref) => ref.type === 'worktree')
  assert.equal(refs.length, 2)
  assert.equal(refs[0].current, true)
  const linked = refs[1]
  assert.equal(linked.name, dir.replaceAll('\\', '/'))
  assert.equal(linked.note, 'side')
  const { trees } = await worktreeOverview(repo, 'main')
  assert.equal(trees[1].dirty, 0)
  assert.equal((await inspectWorktree(repo, linked.name, linked.oid)).tree.locked, true)
  await assert.rejects(inspectWorktree(repo, linked.name, linked.oid, true), /locked worktree/)
  assert.equal(versionChecks, 1)
})

test('worktree merge and cleanup revalidate before writing and keep the merged branch', async (t) => {
  const { repo, git, write, file } = await fixture(t)
  await write('base\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  const dir = path.join(await folder(t), 'side')
  git('worktree', 'add', '-qb', 'side', '--', dir, 'HEAD')
  await fs.writeFile(path.join(dir, file), 'feature\n')
  git('-C', dir, 'commit', '-qam', 'feature')
  await repo.refresh()
  const { name, oid } = repo.state.refs.find((x) => x.type === 'worktree' && x.note === 'side')
  const reviews = []
  const review = { confirm: async (title, detail) => reviews.push(detail), noDirty: () => {} }
  const remove = (options = review) => removeWorktree(repo, name, oid, 'main', options)
  await assert.rejects(remove(), /not merged/)
  assert.equal(reviews.length, 0)
  await mergeWorktree(repo, name, oid, review)
  assert.match(reviews[0], /git merge --no-edit/)
  assert.equal(git('rev-parse', 'main'), oid)
  await repo.refresh()
  const newFile = path.join(dir, 'unsaved')
  await assert.rejects(
    remove({ ...review, confirm: async () => fs.writeFile(newFile, 'keep') }),
    /contains changes/,
  )
  assert.equal(await fs.readFile(newFile, 'utf8'), 'keep')
  await fs.unlink(newFile)
  await remove()
  assert.match(reviews.at(-1), /git worktree remove -- /)
  assert.equal(git('rev-parse', 'side'), oid)
  await assert.rejects(fs.stat(dir), { code: 'ENOENT' })
})

test('worktree overview measures branch distance, isolates diffs and guards cleanup', async (t) => {
  const { repo, git, root, file, write } = await fixture(t)
  await write('original\n')
  git('add', '.')
  git('commit', '-qm', 'original')
  const dir = path.join(await folder(t), 'linked space')
  git('worktree', 'add', '-qb', 'feat/test', '--', dir, 'HEAD')
  await repo.refresh()
  const first = await worktreeOverview(repo, '')
  const wt = first.trees[1]
  assert.equal(first.base, 'main')
  assert.equal(first.trees[0].current, true)
  assert.equal(wt.dirty, 0)
  assert.equal(wt.ahead, 0)
  assert.equal(wt.note, 'feat/test')
  assert.deepEqual(first.unmerged, [])
  await checkMerged(repo, wt, 'main')
  await inspectWorktree(repo, wt.name, wt.oid, true)
  await assert.rejects(inspectWorktree(repo, root.replaceAll('\\', '/'), undefined, true))
  await assert.rejects(inspectWorktree(repo, dir + '/unregistered'))
  git('worktree', 'lock', dir)
  await assert.rejects(inspectWorktree(repo, wt.name, wt.oid, true))
  git('worktree', 'unlock', dir)
  const targetFile = path.join(dir, file)
  await fs.writeFile(targetFile, 'branch\n')
  git('-C', dir, 'commit', '-qam', 'add to feature')
  await write('main\n')
  git('commit', '-qam', 'add to main')
  await fs.writeFile(targetFile, 'staged\n')
  git('-C', dir, 'add', '.')
  await fs.writeFile(targetFile, 'unstaged\nextra\n')
  await fs.writeFile(path.join(dir, 'new'), 'untracked')
  await repo.refresh()
  const next = await worktreeOverview(repo, 'missing')
  const other = next.trees[1]
  assert.deepEqual(next.unmerged, ['feat/test'])
  assert.deepEqual([other.ahead, other.behind, other.dirty, other.added, other.deleted], [1, 1, 2, 2, 1])
  assert.equal(next.trees[0].dirty, 0)
  await assert.rejects(checkMerged(repo, other, 'main'))
  await assert.rejects(inspectWorktree(repo, wt.name, wt.oid))
  await assert.rejects(inspectWorktree(repo, other.name, other.oid, true))
  const view = (await inspectWorktree(repo, other.name, other.oid)).other
  assert.equal(view.group, repo.group)
  assert.equal(view.state.files.length, 3)
  assert.equal(await view.blob(':', file), 'staged\n')
  assert.equal(await repo.blob(':', file), 'main\n')
  assert.deepEqual((await worktreeOverview(repo, 'feat/test')).unmerged, ['main'])
  git('-C', dir, 'stash', 'push', '-u')
  assert.throws(() => git('-C', dir, 'merge', '--no-edit', 'main'))
  assert.equal((await worktreeOverview(repo, 'main')).trees[1].conflicts, 1)
  git('-C', dir, 'merge', '--abort')
  git('-C', dir, 'switch', '--detach')
  const detached = (await worktreeOverview(repo, 'main')).trees[1]
  assert.equal(detached.detached, true)
  assert.equal(detached.dirty, 0)
  await assert.rejects(checkMerged(repo, detached, 'main'))
  await fs.appendFile(path.join(root, '.git/info/exclude'), '\nignored\n')
  await fs.writeFile(path.join(dir, 'ignored'), 'keep')
  await assert.rejects(inspectWorktree(repo, wt.name, detached.oid, true), /ignored/)
})

test('conflict stages, merge graph, linked worktree, stash, reword, squash, reset', async (t) => {
  const { repo, git, file, write, root, runner } = await fixture(t)
  const commit = async (value) => {
    await write(value + '\n')
    git('add', '.')
    git('commit', '-qm', value)
  }
  await commit('base')
  git('switch', '-qc', 'side')
  await commit('other')
  git('switch', '-q', 'main')
  await commit('ours')
  await assert.rejects(repo.run(['merge', 'side'], { write: true }))
  await repo.refresh()
  assert.equal(repo.state.files[0].area, 'conflicts')
  for (const [side, left, right] of [
    [undefined, ':2', ':3'],
    ['ours', ':1', ':2'],
    ['theirs', ':1', ':3'],
  ]) {
    const revisions = await repo.comparison(repo.state.files[0], '', '', side)
    assert.deepEqual([revisions.from, revisions.to], [left, right])
  }
  for (const [i, expected] of ['base', 'ours', 'other'].entries())
    assert.equal((await repo.blob(':' + (i + 1), file)).trim(), expected)
  await commit('resolve')
  const base = git('rev-parse', 'HEAD')
  assert.equal((await repo.detail(base)).parents.length, 2)
  assert.ok(graph(await repo.history(0, '', '', '')).some((x) => x.width > 1))
  await commit('first')
  await commit('second')
  await commit('third')
  await repo.refresh()
  const steps = await repo.rebasePlan(base)
  steps[0].action = 'reword'
  steps[0].message = "hello 'safe'"
  steps[2].action = 'squash'
  await repo.rebase(base, steps)
  assert.equal(git('rev-list', '--count', base + '..HEAD'), '2')
  assert.equal(git('log', '-1', '--format=%s', 'HEAD~1'), "hello 'safe'")
  await write('dirty')
  git('stash', '-q')
  const dir = path.join(root, 'linked')
  git('worktree', 'add', '-q', dir, 'side')
  const linked = await Repository.open(runner, { host: '', path: dir })
  assert.equal(linked.group, repo.group)
  await repo.refresh()
  assert.equal(repo.state.refs.filter((x) => x.type === 'worktree').length, 2)
  assert.equal(repo.state.refs.filter((x) => x.type === 'stash').length, 1)
  await repo.run(['reset', '--hard', base], { write: true })
  assert.equal(git('rev-parse', 'HEAD'), base)
})
test('credentials scoped to URL, hidden in activity, no leakage to SSH command args', async (t) => {
  const { runner, repo } = await fixture(t)
  const token = 'fake-token-a-123',
    url = 'https://git.example.invalid/team/project'
  const login = async () => ({ user: 'demo', token, url })
  const args = ['credential', 'fill']
  const out = await repo.run(args, { input: 'url=' + url + '\n\n', login, quiet: true, write: true })
  assert.ok(out.includes('password=' + token))
  assert.ok(!JSON.stringify(runner.history).includes(token))
  const wrong = await repo
    .run(args, { input: 'url=' + url + '2\n\n', login, quiet: true, write: true })
    .catch(() => null)
  assert.ok(!wrong?.includes(token))
  const loc = { host: 'demo', path: '/tmp/test' },
    remote = { exe: 'ssh', args: (...a) => a }
  assert.ok(
    !launch(loc, args, {}, await login(), remote)
      .args.join()
      .includes(token),
  )
  assert.ok(launch(loc, args, {}, await login(), remote).args.includes('-a'))
  assert.ok(launch(loc, args, {}, { agent: true }, remote).args.includes('-A'))
  assert.throws(() => checkedURL('https://name:password@host.invalid/team'))
  assert.ok(!clean('https://test:abc@host.invalid\nAuthorization: Bearer abc').includes('abc'))
})
test('Git activity expiration protects newest completions and uses the end time', (t) => {
  const runner = new Runner(() => assert.fail('no SSH'))
  t.after(() => runner.dispose())
  const now = Date.now()
  runner.setActivityRetention(1, 10)
  runner.history = [
    { id: 4, status: 'Running' },
    { id: 3, ended: now - 600000, status: 'Failed' },
    { id: 2, ended: now - 599999, status: 'Canceled' },
    { id: 1, ended: now, status: 'Succeeded' },
  ]
  const ids = () => runner.history.map((x) => x.id)
  runner.pruneActivities(now)
  assert.deepEqual(ids(), [4, 2, 1])
  runner.pruneActivities(now + 1)
  assert.deepEqual(ids(), [4, 1])
  runner.pruneActivities(now + 700000)
  assert.deepEqual(ids(), [4, 1])
  runner.setActivityRetention(0, 0)
  assert.deepEqual(ids(), [4])
  runner.setActivityRetention(100, 10)
  runner.history.push(...Array.from({ length: 351 }, (_, i) => ({ id: i + 5, ended: now - i })))
  runner.pruneActivities(now)
  assert.equal(runner.history.length, 351)
  assert.equal(runner.history.at(-1).id, 354)
})
test('Git activity clear only removes finished rows and releases retry actions', async (t) => {
  const runner = new Runner(() => assert.fail('no SSH'))
  t.after(() => runner.dispose())
  const loc = { host: '', path: process.cwd() }
  let retries = 0
  const failed = runner.run(loc, ['status'], {
    login: async () => {
      throw Error('test failure')
    },
    retry: async () => ++retries,
  })
  await assert.rejects(failed, /test failure/)
  const auth = runner.run(loc, ['status'], { login: () => new Promise(() => {}) })
  const queued = runner.run(loc, ['status'])
  const [pending, waiting, done] = runner.history
  assert.equal(await runner.retry(done.id), 1)
  runner.clearActivities(new Set([pending.id, waiting.id, done.id]))
  assert.deepEqual(
    runner.history.map((x) => x.status),
    ['In Queue', 'Waiting for authorization'],
  )
  assert.equal(runner.retry(done.id), undefined)
  runner.cancel(pending.id)
  await assert.rejects(queued, /Canceled/)
  runner.setActivityRetention(0, 0)
  assert.deepEqual(runner.history, [waiting])
  runner.cancel(waiting.id)
  await assert.rejects(auth, /Canceled/)
  await wait(0)
  assert.deepEqual(runner.history, [])
})
test('queue ordering, coalescing, cancellation and result status', async (t) => {
  const { repo, runner } = await fixture(t)
  let release
  const progress = []
  const canceled = []
  const block = repo.run(['status'], {
    login: () => new Promise((ok) => (release = ok)),
    progress: (phase) => progress.push(phase),
  })
  const low = repo.run(['branch'], { background: true })
  const same = repo.run(['branch'], { background: true })
  const high = repo.run(['remote'])
  const cancelQueued = new AbortController()
  const queued = repo.run(['tag'], {
    signal: cancelQueued.signal,
    progress: (phase) => canceled.push(phase),
  })
  assert.deepEqual(progress, ['In Queue', 'Waiting for authorization'])
  assert.deepEqual(canceled, ['In Queue'])
  cancelQueued.abort()
  await assert.rejects(queued, /Canceled/)
  release({})
  await Promise.all([block, low, same, high])
  assert.deepEqual(progress, ['In Queue', 'Waiting for authorization', 'Running', 'Finished'])
  assert.deepEqual(canceled, ['In Queue', 'Finished'])
  assert.equal(runner.history.filter((x) => x.command === 'git branch').length, 1)
  assert.ok(runner.history[1].started <= runner.history[2].started)
  const cancelRunning = new AbortController()
  const slow = repo.run(['-c', 'alias.pause=!sleep 15', 'pause'], { signal: cancelRunning.signal })
  await wait(220)
  cancelRunning.abort()
  await assert.rejects(slow, /Task stopped/)
  assert.equal(runner.history[0].status, 'Canceled')
})
test(
  'OpenSSH loopback, two independent servers, binary channel and cancellation',
  { timeout: 45000 },
  async (t) => {
    const { root, git, file, write } = await fixture(t)
    await write('remote\n')
    git('add', '.')
    git('commit', '-qm', 'init')
    const known = path.join(root, 'known_hosts')
    const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      type: 'pkcs1',
      format: 'pem',
    })
    const servers = [],
      clients = new Set(),
      commands = []
    const shell = 'C:/Program Files/Git/bin/bash.exe'
    for (const label of ['lab', 'build']) {
      const server = new Server({ hostKeys: [key] }, (client) => {
        clients.add(client)
        client
          .on('error', () => {})
          .on('authentication', (ctx) => ctx.accept())
          .on('ready', () => {
            client.on('session', (accept) =>
              accept().on('exec', (open, reject, info) => {
                commands.push([label, info.command])
                const channel = open()
                const child = spawn(shell, ['-c', info.command], {
                  cwd: root,
                  windowsHide: true,
                  env: { ...process.env, PATH: 'C:\\Program Files\\Git\\usr\\bin;' + process.env.PATH },
                })
                child.stdout.pipe(channel, { end: false })
                child.stderr.pipe(channel.stderr, { end: false })
                channel.on('error', () => {}).pipe(child.stdin)
                child.stdin.on('error', () => {})
                child.on('close', (code) => {
                  if (!channel.destroyed) {
                    channel.exit(code ?? 1)
                    channel.end()
                  }
                })
              }),
            )
          })
      })
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      servers.push(server)
    }
    const runner = new Runner((host) => ({
      exe: 'ssh.exe',
      args: (...opts) => [
        ...opts,
        '-F',
        'NUL',
        '-o',
        'StrictHostKeyChecking=accept-new',
        '-o',
        'UserKnownHostsFile=' + known,
        '-o',
        'LogLevel=ERROR',
        '-p',
        String(servers[host === 'lab' ? 0 : 1].address().port),
        '127.0.0.1',
      ],
    }))
    t.after(() => {
      runner.dispose()
      for (const c of clients) c.end()
      for (const s of servers) s.close()
    })
    const loc = (host) => ({
      host,
      path: root.replaceAll('\\', '/').replace(/^([A-Z]):/, (_, x) => '/' + x.toLowerCase()),
    })
    const run = (h, argv, o) => runner.run(loc(h), argv, o)
    const all = await Promise.all(['lab', 'build'].map((h) => run(h, ['show', 'HEAD:' + file])))
    assert.equal(all[0].toString(), 'remote\n')
    assert.equal(all[1].toString(), 'remote\n')
    assert.deepEqual([...new Set(commands.map((x) => x[0]))].sort(), ['build', 'lab'])
    const revision = git('rev-parse', 'HEAD')
    const linkedPath = path.join(await folder(t), 'linked checkout')
    git('worktree', 'add', '-qb', 'feature', '--', linkedPath, 'HEAD')
    await fs.writeFile(path.join(linkedPath, file), 'linked stage\n')
    git('-C', linkedPath, 'add', '.')
    const before = commands.length
    const lab = await Repository.open(runner, loc('lab'))
    const { other } = await inspectWorktree(lab, linkedPath.replaceAll('\\', '/'), revision)
    assert.equal(other.loc.host, 'lab')
    assert.equal(other.state.files[0].area, 'index')
    assert.equal(await other.blob(':', file), 'linked stage\n')
    assert.deepEqual([...new Set(commands.slice(before).map(([host]) => host))], ['lab'])
    await Promise.all(
      ['lab', 'build'].map(async (h) => {
        const repo = new Repository(loc(h), loc(h), loc(h), runner)
        const entries = await repo.tree(revision)
        assert.equal(entries[0].name, file)
        assert.equal(await repo.blob(revision, entries[0].name), 'remote\n')
      }),
    )
    const blob = Buffer.from('zero\0binary\n')
    const hash = await run('lab', ['hash-object', '-w', '--stdin'], { input: blob.toString() })
    assert.deepEqual(await run('lab', ['cat-file', 'blob', hash.toString().trim()]), blob)
    const token = 'test-remote-temporary-credential',
      url = 'https://example.invalid/project.git'
    const login = async () => ({ url, user: 'tester', token })
    const credential = await run('build', ['credential', 'fill'], {
      input: 'url=' + url + '\n\n',
      login,
      quiet: true,
      write: true,
    })
    assert.ok(credential.toString().includes('password=' + token))
    assert.ok(!JSON.stringify(commands).includes(token))
    assert.ok(!JSON.stringify(runner.history).includes(token))
    const after = await run('build', ['-c', 'alias.checkenv=!test -z "$RES_SECRET"', 'checkenv'])
    assert.equal(after.length, 0)
    const stuck = run('lab', ['-c', 'alias.pause=!echo waiting >&2; sleep 15', 'pause'])
    const task = runner.history[0]
    for (let i = 0; i < 60 && !task.output.includes('waiting'); i++) await wait(100)
    assert.match(task.output, /waiting/)
    runner.cancel(task.id)
    await assert.rejects(stuck, /Task stopped/)
    assert.equal(task.status, 'Canceled')
  },
)

test('large histories page without gaps, repeated filters and no implicit SSH', async (t) => {
  const { repo, root, runner } = await fixture(t)
  const total = 1250
  const input = Array.from(
    { length: total },
    (_, i) =>
      'commit refs/heads/main\ncommitter Test <test@example.invalid> ' +
      (1700000000 + i) +
      ' +0000\ndata ' +
      Buffer.byteLength('entry ' + i) +
      '\nentry ' +
      i +
      '\n\n',
  ).join('')
  execFileSync('git', ['fast-import', '--quiet'], { cwd: root, input: input + 'done\n', windowsHide: true })
  await repo.refresh()
  const list = []
  for (let skip = 0; skip < total; skip += 160) list.push(...(await repo.history(skip, '', '', '')))
  assert.equal(list.length, total)
  assert.equal(new Set(list.map((x) => x.oid)).size, total)
  assert.equal(list[0].subject, 'entry 1249')
  assert.equal(list.at(-1).subject, 'entry 0')
  assert.equal((await repo.history(0, '', 'entry 1032', '')).length, 1)
  assert.equal((await repo.history(0, '', 'author:Test', '')).length, 160)
  assert.ok(runner.history.every((x) => !x.host))
})
