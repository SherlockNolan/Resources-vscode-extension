const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const root = path.resolve('.test-output')
const loc = { host: 'Lab-GPU', path: '/home/lab/training' },
  now = Date.now()
const colors = {
  foreground: '#ccc',
  'editor-background': '#1f1f1f',
  'sideBar-background': '#181818',
  'input-background': '#303030',
  'button-background': '#0078d4',
  'button-foreground': 'white',
  'dropdown-background': '#292929',
  'panel-border': '#393939',
  'list-activeSelectionBackground': '#094771',
  focusBorder: '#0078d4',
  'inputOption-activeBackground': '#094771',
}
const style =
  'body{background:#1f1f1f;' +
  Object.entries(colors)
    .map(([k, v]) => '--vscode-' + k + ':' + v)
    .join(';') +
  '}'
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
async function main() {
  await fs.mkdir(root, { recursive: true })
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  })
  const errors = []
  try {
    for (const language of ['en', 'zh-cn']) {
      const zh = language === 'zh-cn'
      const ui = (en, cn) => (zh ? cn : en)
      for (const kind of ['git', 'gitActivity', 'gitAccounts']) {
        const page = await browser.newPage({
          // Browser locale deliberately differs from VS Code's display language.
          locale: zh ? 'en-US' : 'zh-CN',
          viewport: { width: 1290, height: kind === 'gitActivity' ? 480 : 790 },
        })
        page.setDefaultTimeout(5000)
        page.on('pageerror', (e) => errors.push(e.message))
        await page.setContent(
          '<!doctype html><html lang="' +
            language +
            '"><style>' +
            style +
            '</style><body data-view="' +
            kind +
            '"><div id="root"></div></body></html>',
        )
        await page.evaluate(
          ({ rows, detail }) => {
            window.calls = []
            window.acquireVsCodeApi = () => ({
              getState: () => ({}),
              setState: (x) => {
                window.saved = x
              },
              postMessage: (m) => {
                window.calls.push(m)
                if (m.type === 'history') window.postMessage({ ...m, rows }, '*')
                if (m.type === 'detail') window.postMessage({ ...m, detail }, '*')
                if (m.type === 'diff') {
                  const original =
                    'def train(model, data):\n    model.train()\n    outputs = model(data)\n    return outputs\n'
                  const modified = original.replace(
                    '    outputs',
                    '    with torch.autocast("cuda"):\n        outputs',
                  )
                  window.postMessage({ ...m, original, modified, label: m.change.file }, '*')
                }
              },
            })
          },
          { rows, detail },
        )
        await page.addStyleTag({ path: 'dist/view.css' })
        if (kind === 'git') {
          await page.addStyleTag({ path: 'dist/git-editor.css' })
          await page.addScriptTag({ path: 'dist/git-editor.js' })
        }
        await page.addScriptTag({ path: 'dist/view.js' })
        const send = (m) => page.evaluate((m) => window.postMessage(m, '*'), m)
        const snap = async (name) => {
          await page.evaluate(() => document.fonts.ready)
          if (!zh) assert.doesNotMatch(await page.locator('body').innerText(), /[\u4e00-\u9fff]/)
          await page.screenshot({ path: root + '/' + name + '-' + language + '.png' })
        }
        await page.waitForFunction(() => window.calls.some((x) => x.type === 'ready'))
        if (kind === 'git') {
          await send({ type: 'state', state })
          const file = (name) => page.locator('.growLine').getByRole('button', { name, exact: true })
          await file('train.py').waitFor()
          const requests = () =>
            page.evaluate(() => window.calls.filter((x) => ['native', 'diff'].includes(x.type)))
          const viewer = page.locator('.gdiffEditor .monaco-diff-editor')
          await viewer.locator('.view-lines').first().waitFor()
          await viewer.locator('.char-insert, .line-insert').first().waitFor()
          assert.equal((await requests()).at(-1).hash, detail.hash)
          const a = await file('train.py').boundingBox(),
            b = await viewer.boundingBox()
          assert.ok(b.x > a.x + a.width && b.y > 300 && b.height > 130)
          await page.getByRole('button', { name: ui('Side by Side', '并排'), exact: true }).click()
          await page.waitForFunction(
            () => document.querySelector('.gdiffEditor .editor.original').offsetWidth > 100,
          )
          await file('data.py').dblclick()
          assert.equal((await requests()).at(-1).change.file, 'data.py')
          assert.equal((await requests()).at(-1).base, detail.base)
          await viewer.locator('.view-lines').first().waitFor()
          assert.equal(await viewer.count(), 1)
          await snap('git-embedded-split')
          await page.getByRole('button', { name: ui('Inline', '行内'), exact: true }).click()
          await viewer.locator('.line-insert,.char-insert').first().waitFor()
          await send({ type: 'state', state })
          assert.equal(
            (await requests()).some((x) => x.type === 'native'),
            false,
          )
          assert.equal(await page.locator('.gline, .ghunk').count(), 0)
          assert.ok((await page.locator('.gcommitRow').count()) < 60)
          const tracks = await page.evaluate(() => {
            const graph = document.querySelector('.ggraph')
            const nodes = [...graph.querySelectorAll('g[transform]')]
            const refs = [...document.querySelectorAll('.gcommitRow .gsubject')]
            return {
              pointer: getComputedStyle(graph).pointerEvents,
              head: getComputedStyle(nodes[0]).fill,
              side: getComputedStyle(nodes[3]).fill,
              branch: getComputedStyle(refs[3].querySelector('.branch')).borderColor,
              main: getComputedStyle(refs[0].querySelector('.branch')).borderColor,
              headHeight: refs[0].querySelector('.gheadRef').offsetHeight,
              firstEdge: Math.min(...[...graph.querySelectorAll('path')].map((p) => p.getPointAtLength(0).y)),
            }
          })
          assert.equal(tracks.pointer, 'none')
          assert.equal(tracks.firstEdge, 13)
          assert.ok(tracks.headHeight < 27)
          assert.notEqual(tracks.head, tracks.side)
          assert.notEqual(tracks.branch, tracks.main)
          // Check actual computed colours, including the selected row's text overrides.
          const counts = await page.locator('.growLine .gadd, .growLine .gdel').evaluateAll((els) =>
            els.map((el) => ({
              selected: el.parentElement.classList.contains('gsel'),
              added: el.classList.contains('gadd'),
              rgb: getComputedStyle(el).color.match(/\d+/g).map(Number),
            })),
          )
          assert.ok(counts.some((c) => c.selected) && counts.some((c) => !c.selected))
          for (const {
            added,
            rgb: [red, green, blue],
          } of counts)
            assert.ok(added ? green > Math.max(red, blue) : red > Math.max(green, blue))
          await page.getByRole('button', { name: ui('Fetch', '提取'), exact: true }).waitFor()
          const terminal = page
            .locator('.gtop')
            .getByRole('button', { name: ui('Open Terminal', '打开终端'), exact: true })
          await terminal.click()
          assert.deepEqual(await page.evaluate(() => window.calls.filter((m) => m.type === 'action')), [
            { type: 'action', id: 'terminal' },
          ])
          const stamp = new Date(rows[0].time * 1000)
          assert.ok(
            (await page.locator('.gcommitRow').first().innerText()).includes(
              stamp.toLocaleDateString(language),
            ),
          )
          await snap('git-history')
          await page.setViewportSize({ width: 610, height: 790 })
          assert.ok((await page.locator('.gtop').boundingBox()).height < 50)
          await snap('git-beside')
          await page.setViewportSize({ width: 1290, height: 790 })
          const split = await page.locator('.gdivider').first().boundingBox()
          await page.mouse.move(split.x + 2, split.y + 42)
          await page.mouse.down()
          await page.mouse.move(split.x + 55, split.y + 40)
          await page.mouse.up()
          assert.ok(await page.evaluate(() => window.saved.layout.navigation > 0.2))
          await page
            .locator('.gcommitRow')
            .nth(1)
            .click({ modifiers: ['Control'] })
          await page.waitForFunction(() => window.calls.some((x) => x.type === 'detail' && x.base))
          await page.getByText(ui('Working Tree Changes', '工作区更改')).click()
          await file('config.yaml').click()
          assert.equal((await requests()).at(-1).change.area, 'index')
          await page.getByTitle(ui('Unstage Hunks or Lines…', '按块或行取消暂存…')).click()
          await file('train.py').click()
          assert.equal((await requests()).at(-1).change.area, 'changes')
          const count = (await requests()).length
          await send({ type: 'saved', file: 'train.py' })
          await page.waitForFunction(
            (before) => window.calls.filter((m) => m.type === 'diff').length > before,
            count,
          )
          await viewer.locator('.view-lines').first().waitFor()
          await page.getByTitle(ui('Stage Hunks or Lines…', '按块或行暂存…')).click()
          assert.deepEqual(
            await page.evaluate(() => window.calls.filter((x) => x.type === 'patch').map((x) => x.id)),
            ['unstage', 'stage'],
          )
          assert.equal(
            (await requests()).some((x) => x.type === 'native'),
            false,
          )
          await page.locator('.gcommit textarea').fill('Enable mixed precision')
          await snap('git-worktree')
          await send({
            type: 'rebase',
            steps: [{ oid: sha(0), subject: 'abc', action: 'pick' }],
            base: sha(1),
          })
          await page.locator('.gmodal select').selectOption('reword')
          await page.locator('.gmodal input').fill('test reword')
          await page.getByText(ui('Start Rebase', '开始变基')).click()
          await page.waitForFunction(() =>
            window.calls.some((x) => x.id === 'rebaseApply' && x.steps[0].message === 'test reword'),
          )
          await send({ type: 'rebased' })
          await page.setViewportSize({ width: 720, height: 600 })
          await snap('git-small')
          assert.ok(await terminal.isVisible())
          await send({ type: 'offline', loc })
          await page.getByText(ui('Connect to Server', '连接服务器')).waitFor()
          assert.equal(await terminal.count(), 0)
          assert.ok(await page.evaluate(() => !window.calls.some((m) => m.type === 'connect')))
        } else if (kind === 'gitActivity') {
          const tasks = [
            'Fetch origin',
            'Pull origin',
            'Commit',
            ui('Refresh Repository', '刷新仓库'),
            ui('Read Commit History', '读取提交历史'),
          ].map((label, id) => ({
            ...loc,
            label,
            id,
            status: id === 0 ? 'Running' : id === 1 ? 'In Queue' : 'Succeeded',
            started: now - 103000,
            ended: id >= 2 ? now - 102600 : undefined,
            queued: now - 103000,
            background: id === 0 || id > 2,
            command: 'git fetch --progress origin',
            output: 'Fetching origin',
            last: now - 91000,
            stall: 30,
          }))
          await send({ type: 'activities', tasks })
          await page.locator('.gwarn').waitFor()
          const metadata = await page.locator('.gmeta').innerText()
          assert.ok(metadata.includes(ui('Running', '运行中')))
          assert.ok(
            metadata.includes(
              new Date(tasks[0].started).toLocaleTimeString(language).replaceAll('\u202f', ' '),
            ),
          )
          await snap('git-activity')
          await page.getByText(ui('Cancel Task', '取消任务')).click()
          await page.waitForFunction(() => window.calls.some((x) => x.type === 'cancel' && x.id === 0))
          await page.getByText(ui('Background', '后台'), { exact: false }).first().click()
          assert.equal(await page.locator('.gjob').count(), 3)
        } else {
          await send({
            type: 'accounts',
            data: {
              sources: [
                { type: 'gcm', name: 'Git Credential Manager' },
                { type: 'agent', name: ui('Local SSH Agent', '本机 SSH Agent') },
                { type: 'token', id: 'account-example', name: 'lab' },
              ],
              defaults: { global: 'auto', hosts: { 'Lab-GPU': 'server' }, repos: { repo: '' } },
              repos: [
                {
                  ...state,
                  key: 'repo',
                  workspace: true,
                  nativeFetch: true,
                  access: { origin: { fetch: 'lab', push: 'server' } },
                },
              ],
              bindings: [
                {
                  ...loc,
                  url: 'https://example.invalid/lab/training.git',
                  source: { name: 'lab' },
                  remote: 'origin',
                  scope: 'demo',
                },
              ],
            },
          })
          await page.getByText(ui('Revoke Access', '撤销授权')).waitFor()
          await snap('git-accounts')
          await page.locator('select:has(option[value="auto"])').first().selectOption('local')
          await page.waitForFunction(() =>
            window.calls.some((x) => x.type === 'policy' && x.target === 'global' && x.value === 'local'),
          )
          await page.locator('select:has(option[value="Lab-GPU"])').first().selectOption('Lab-GPU')
          await page.locator('select:has(option[value="auto"])').last().selectOption('token:account-example')
          await page.waitForFunction(() =>
            window.calls.some(
              (x) =>
                x.type === 'policy' &&
                x.target === 'repos' &&
                x.key === 'repo' &&
                x.value === 'token:account-example',
            ),
          )
          await page.getByText(ui('Push Access', '推送授权')).click()
          await page.waitForFunction(() => window.calls.some((x) => x.type === 'select' && x.push === true))
          await page.getByText(ui('Select Account', '选择账号')).click()
          await page.waitForFunction(() =>
            window.calls.some((x) => x.type === 'select' && x.remote === 'origin'),
          )
        }
        console.log(kind + ' ' + language + ' OK')
        await page.close()
      }
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
