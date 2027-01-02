const test = require('node:test')
const assert = require('node:assert/strict')
const { SearchFolders, locationId, replaced, emptyQuery } = require('./engine.cjs')

test('workspace and custom search remember even empty selections by profile', async () => {
  let profile = 'Training'
  const state = new Map()
  const a = { host: 'Lab', path: '/srv/project' }
  const b = { host: 'Build', path: '/srv/project' }
  const extra = { host: 'Lab', path: '/srv/project/sub' }
  const workspace = [a, b, a]
  const open = () =>
    new SearchFolders(
      {
        get: (k, v) => state.get(k) ?? v,
        update: (k, v) => state.set(k, structuredClone(v)),
      },
      () => profile,
      () => workspace,
    )
  const list = open()
  assert.deepEqual(list.snapshot().ids, [a, b].map(locationId))
  await list.check([locationId(a), 'other'])
  await list.switchTo('custom')
  assert.deepEqual(list.snapshot().folders, [a])
  await list.add([a, extra, b])
  assert.deepEqual(list.snapshot().ids, [a, extra, b].map(locationId))
  await list.remove(locationId(a))
  await list.check([])
  await list.switchTo('workspace')
  assert.deepEqual(list.snapshot().ids, [locationId(a)])
  await list.switchTo('custom')
  assert.deepEqual(open().snapshot(), { scope: 'custom', ids: [], folders: [extra, b] })
  profile = 'Default'
  assert.deepEqual(list.snapshot().ids, [a, b].map(locationId))
  await list.check([])
  await list.switchTo('custom')
  assert.deepEqual(list.snapshot().folders, [])
  profile = 'Training'
  assert.deepEqual(open().snapshot().folders, [extra, b])
  assert.deepEqual(workspace, [a, b, a])
})

test('replace respects whole words, literal dollars, regex groups, and case', () => {
  const q = { ...emptyQuery, content: true, text: 'train', wholeWord: true }
  assert.deepEqual(
    [...replaced(['train TRAIN Train training', '训练train'], q, 'run', true)],
    ['run RUN Run training', '训练train'],
  )
  assert.equal(replaced(['train train'], q, '$1', false)[0], '$1 $1')
  assert.equal(
    replaced(['key-12 key-34'], { ...q, regex: true, text: 'key-([0-9]+)' }, 'value-$1 $$ $0', false)[0],
    'value-12 $ key-12 value-34 $ key-34',
  )
  assert.throws(() => replaced(['train'], { ...q, regex: true, text: '[' }, '', false))
})

test('workspace add action is visually distinct from creating a directory', () => {
  const commands = require('../package.json').contributes.commands
  for (const id of ['resources.pickProject', 'resources.addProject'])
    assert.equal(commands.find((c) => c.command === id).icon, '$(add)')
  assert.ok(commands.some((c) => c.icon === '$(new-folder)'))
})
