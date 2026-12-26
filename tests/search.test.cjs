const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { promisify } = require('node:util')
const exec = promisify(require('node:child_process').execFile)
const { Storage } = require('./engine.cjs')

const shell =
  process.platform === 'win32' ? path.join(process.env.ProgramFiles, 'Git/usr/bin/sh.exe') : '/bin/sh'
const defaults = { caseSensitive: false, regex: false, wholeWord: false }
const all = { caseSensitive: true, regex: true, wholeWord: true }
const rx = { regex: true }
const word = { wholeWord: true }
const exact = { caseSensitive: true }
async function fixture(t) {
  const dir = await fs.mkdtemp(path.resolve('.test-output', "search with ' quote-"))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  await fs.mkdir(path.join(dir, 'train42'))
  for (const [name, data] of Object.entries({
    'Train.py': 'prefix\nTrain 42\nnext line',
    'train.py.bak': 'TRAIN_data',
    'pretrain.txt': 'preTrain 42',
    'train42/notes.md': 'training',
    'train42/file.txt': 'train 42',
    "model's [9].txt": "it's [9]",
    '中文词.txt': '中文词',
    '中文.txt': '中文',
  }))
    await fs.writeFile(path.join(dir, name), data)
  return dir
}
function searches(storage, root) {
  return async (query, content = false, options = {}) => {
    const result = await storage.search(root, query, content, new AbortController().signal, {
      ...defaults,
      ...options,
    })
    return result.map((e) => e.name + (e.line ? '#' + e.line : '')).sort()
  }
}
async function check(search) {
  assert.deepEqual(await search('Train', false, exact), ['Train.py'])
  assert.deepEqual(await search('train', false, word), ['Train.py', 'train.py.bak'])
  assert.deepEqual(await search(String.raw`^train\d+$`, false, rx), ['train42'])
  assert.deepEqual(await search(String.raw`^Train\.py$`, false, all), ['Train.py'])
  assert.deepEqual(await search("model's [9]"), ["model's [9].txt"])
  assert.deepEqual(await search('中文', false, word), ['中文.txt'])
  assert.deepEqual(await search('Train', true, exact), ['Train.py#2', 'pretrain.txt#1'])
  assert.deepEqual(await search('train', true, word), ['Train.py#2', 'file.txt#1'])
  assert.deepEqual(await search(String.raw`^train \d+$`, true, rx), ['Train.py#2', 'file.txt#1'])
  assert.deepEqual(await search('Train [0-9]+', true, all), ['Train.py#2'])
  assert.deepEqual(await search("it's [9]", true), ["model's [9].txt#1"])
  await assert.rejects(search('[', true, rx), /Invalid regular expression/)
}
test('file and line matching supports literal, case, whole words and combined regex options', async (t) => {
  const dir = await fixture(t)
  const storage = new Storage(() => assert.fail('unexpected SSH'))
  const search = searches(storage, { host: '', path: dir })
  await check(search)
  await fs.writeFile(path.join(dir, 'long.txt'), 'a'.repeat(80) + '!')
  await assert.rejects(search('^(a+)+$', true, rx), /too long/)
})
test('run SSH name and content commands in a local shell with real find and grep', async (t) => {
  if (!require('node:fs').existsSync(shell)) return t.skip('POSIX shell unavailable')
  const dir = await fixture(t)
  const run = (args) =>
    exec(shell, args, {
      cwd: dir,
      windowsHide: true,
      timeout: 8000,
      env: { ...process.env, PATH: path.dirname(shell) + path.delimiter + process.env.PATH, LC_ALL: 'C' },
    })
  const root = { host: 'fixture', path: (await run(['-c', 'pwd'])).stdout.trim() }
  const storage = new Storage(() => ({
    exec: (command, args) => {
      assert.equal(command, 'sh')
      return run(args)
    },
  }))
  storage.existing = async (loc) => storage.place(loc)
  const search = searches(storage, root)
  await check(search)
  await fs.writeFile(path.join(dir, 'multi.txt'), 'Model 1\nModel 2')
  assert.deepEqual(await search('^Model [0-9]$', true, all), ['multi.txt#1', 'multi.txt#2'])
})
