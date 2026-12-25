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
const diff = [
  'diff --git a/train.py b/train.py',
  '--- a/train.py',
  '+++ b/train.py',
  '@@ -100,9 +100,10 @@ def train_one_epoch():',
  '     model.train()',
  '     total_loss = 0.0',
  '     for batch in loader:',
  '-        inputs = batch["input"].to(device)',
  '-        outputs = model(inputs)',
  '+        with torch.cuda.amp.autocast():',
  '+            inputs = batch["input"].to(device)',
  '+            outputs = model(inputs)',
  '         loss = criterion(outputs, target)',
  '         optimizer.zero_grad()',
  '         loss.backward()',
  '         optimizer.step()',
].join('\n')
async function main() {
  await fs.mkdir(root, { recursive: true })
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  })
  const errors = []
  try {
    for (const kind of ['git', 'gitActivity', 'gitAccounts']) {
      const page = await browser.newPage({
        viewport: { width: 1290, height: kind === 'gitActivity' ? 480 : 790 },
      })
      page.setDefaultTimeout(5000)
      page.on('pageerror', (e) => errors.push(e.message))
      await page.setContent(
        '<!doctype html><html><style>' +
          style +
          '</style><body data-view="' +
          kind +
          '"><div id="root"></div></body></html>',
      )
      await page.evaluate(
        ({ rows, detail, diff }) => {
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
              if (m.type === 'diff') window.postMessage({ ...m, text: diff }, '*')
            },
          })
        },
        { rows, detail, diff },
      )
      await page.addStyleTag({ path: 'dist/view.css' })
      await page.addScriptTag({ path: 'dist/view.js' })
      const send = (m) => page.evaluate((m) => window.postMessage(m, '*'), m)
      const snap = async (name) => {
        await page.evaluate(() => document.fonts.ready)
        await page.screenshot({ path: root + '/' + name + '.png' })
      }
      await page.waitForFunction(() => window.calls.some((x) => x.type === 'ready'))
      if (kind === 'git') {
        await send({ type: 'state', state })
        await page.locator('.gplus').first().waitFor()
        assert.ok((await page.locator('.gcommitRow').count()) < 60)
        await snap('git-history')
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
        await page.getByText('工作区更改').click()
        await page.locator('.gplus button').first().click()
        await page.getByText('暂存选中行', { exact: true }).click()
        await page.waitForFunction(() =>
          window.calls.some((x) => x.type === 'patch' && x.indices.length === 1),
        )
        await page.locator('textarea').fill('Enable mixed precision')
        await snap('git-worktree')
        await send({ type: 'rebase', steps: [{ oid: sha(0), subject: 'abc', action: 'pick' }], base: sha(1) })
        await page.locator('.gmodal select').selectOption('reword')
        await page.locator('.gmodal input').fill('test reword')
        await page.getByText('开始变基').click()
        await page.waitForFunction(() =>
          window.calls.some((x) => x.id === 'rebaseApply' && x.steps[0].message === 'test reword'),
        )
        await send({ type: 'rebased' })
        await page.setViewportSize({ width: 720, height: 600 })
        await snap('git-small')
        await send({ type: 'offline', loc })
        await page.getByText('连接服务器').waitFor()
        assert.ok(await page.evaluate(() => !window.calls.some((m) => m.type === 'connect')))
      } else if (kind === 'gitActivity') {
        const tasks = ['Fetch origin', 'Pull origin', 'Commit', '刷新仓库', '读取提交历史'].map(
          (label, id) => ({
            ...loc,
            label,
            id,
            status: id === 0 ? '运行中' : id === 1 ? '排队中' : '成功',
            started: now - 103000,
            ended: id >= 2 ? now - 102600 : undefined,
            queued: now - 103000,
            background: id === 0 || id > 2,
            command: 'git fetch --progress origin',
            output: 'Fetching origin',
            last: now - 91000,
            stall: 30,
          }),
        )
        await send({ type: 'activities', tasks })
        await page.locator('.gwarn').waitFor()
        await snap('git-activity')
        await page.getByText('取消任务').click()
        await page.waitForFunction(() => window.calls.some((x) => x.type === 'cancel' && x.id === 0))
        await page.getByText('后台', { exact: false }).first().click()
        assert.equal(await page.locator('.gjob').count(), 3)
      } else {
        await send({
          type: 'accounts',
          data: {
            sources: [
              { type: 'gcm', name: 'Git Credential Manager' },
              { type: 'agent', name: '本机 SSH Agent' },
              { type: 'token', id: 'account-example', name: 'lab' },
            ],
            repos: [{ ...state, key: 'repo' }],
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
        await page.getByText('撤销授权').waitFor()
        await snap('git-accounts')
        await page.getByText('选择账号').click()
        await page.waitForFunction(() =>
          window.calls.some((x) => x.type === 'select' && x.remote === 'origin'),
        )
      }
      console.log(kind + ' OK')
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
