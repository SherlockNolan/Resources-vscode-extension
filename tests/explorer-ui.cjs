const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')

async function check(browser, theme, zh, width) {
  const page = await browser.newPage({ viewport: { width, height: 360 } })
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.stack)
  })
  page.setDefaultTimeout(3500)
  const light = theme === 'light'
  const bg = light ? '#f8f8f8' : '#181818',
    fg = light ? '#3b3b3b' : '#ccc'
  await page.setContent(`<html lang="${zh ? 'zh-cn' : 'en'}"><head>
    <style>body {--vscode-foreground:${fg};--vscode-sideBar-background:${bg};
    --vscode-font-family:"Segoe UI";--vscode-font-size:13px;
    --vscode-list-hoverBackground:${light ? '#eee' : '#2a2d2e'};
    --vscode-list-activeSelectionBackground:${light ? '#e4e6f1' : '#04395e'};
    --vscode-list-activeSelectionForeground:${fg};
    --vscode-input-background:${light ? 'white' : '#313131'};--vscode-focusBorder:#287bc4;
    --vscode-inputValidation-errorBackground:${light ? '#fbeaea' : '#5a1d1d'};
    --vscode-inputValidation-errorBorder:#be1100;--vscode-gitDecoration-modifiedResourceForeground:#c49758;
    --vscode-tree-inactiveIndentGuidesStroke:#7776;--vscode-tree-indentGuidesStroke:#888;
    ${theme === 'high-contrast' ? '--vscode-contrastActiveBorder:#f38518' : ''}
    }</style></head><body class="vscode-${theme}"><div id="root"></div></body></html>`)
  await page.evaluate(() => {
    window.calls = []
    window.acquireVsCodeApi = () => ({ postMessage: (m) => window.calls.push(m) })
  })
  await page.addStyleTag({ path: 'dist/explorer.css' })
  await page.addScriptTag({ path: 'dist/explorer.js' })
  const send = (m) => page.evaluate((m) => window.postMessage(m, '*'), m)
  const count = (type) => page.evaluate((t) => window.calls.filter((c) => c.type === t).length, type)
  const last = (type) => page.evaluate((t) => window.calls.filter((c) => c.type === t).at(-1), type)
  await send({ type: 'options', workspace: true, indent: 8, guides: 'onHover', modern: zh })
  const files = [
    {
      id: 3,
      kind: 'file',
      context: 'fileRemote',
      label: 'notes.zh.md',
      uri: 'resources-ssh://lab/src/notes.zh.md',
      icon: 'file',
    },
    {
      id: 4,
      kind: 'file',
      context: 'fileRemote',
      label: 'main.ts',
      uri: 'resources-ssh://lab/src/main.ts',
      icon: 'file',
    },
  ]
  const rows = [
    {
      id: 1,
      label: 'LumiRime',
      kind: 'project',
      context: 'projectRemote',
      resourcesCanRename: true,
      resourcesHasAlias: true,
      description: 'lab',
      expanded: true,
      uri: 'resources-ssh://lab/',
      children: [
        {
          id: 2,
          kind: 'folder',
          context: 'folderRemote',
          label: 'src',
          uri: 'resources-ssh://lab/src',
          expanded: true,
          children: files,
        },
        {
          id: 5,
          kind: 'folder',
          context: 'folderRemote',
          label: 'docs',
          uri: 'resources-ssh://lab/docs',
          expanded: false,
        },
      ],
    },
  ]
  const data = (edit, selected = [2]) => send({ type: 'rows', rows, selected, edit })
  const row = (id) => page.locator('[data-id="' + id + '"]')
  const input = page.locator('input')
  const shot = (name) => page.screenshot({ path: '.test-output/sidebar-' + theme + '-' + name + '.png' })
  await send({
    type: 'decorations',
    decorations: [[files[0].uri, { badge: 'M', tint: 'gitDecoration.modifiedResourceForeground' }]],
  })
  await data(undefined, [])
  await row(3).waitFor()
  const list = page.locator('.monaco-list')
  await page.keyboard.press('Tab')
  await list.focus()
  const outline = (el) => el.evaluate((e) => getComputedStyle(e).outlineStyle)
  assert.ok(await list.evaluate((e) => e.matches(':focus') && e.classList.contains('selection-none')))
  assert.equal(await outline(list), 'none')
  await page.keyboard.press('ArrowDown')
  assert.equal(await outline(page.locator('.monaco-list-row.focused')), 'solid')
  await data()
  assert.equal(await row(3).locator('.badge').innerText(), 'M')
  await page.evaluate(() => document.fonts.ready)
  await send({ type: 'reveal', id: 4 })
  await page.locator('[data-id="4"].selected').waitFor()
  assert.equal(await count('open'), 0)
  await row(3).click()
  assert.deepEqual(await last('open'), { type: 'open', id: 3, preview: true, side: false })
  await page.keyboard.press('F2')
  assert.equal((await last('command')).command, 'rename')
  await page.keyboard.press('Control+c')
  assert.equal((await last('command')).command, 'copy')
  await row(3).dblclick()
  assert.equal((await last('open')).preview, undefined)
  const opens = await count('open')
  await row(4).click({ modifiers: ['Control'] })
  assert.equal(await count('open'), opens)
  assert.deepEqual((await last('select')).ids.sort(), [3, 4])
  await row(2).click({ button: 'right' })
  const ctx = JSON.parse(await row(2).getAttribute('data-vscode-context'))
  assert.equal(ctx.webviewSection, 'folderRemote')
  assert.equal(ctx.resourcesRow, 2)
  const draft = { id: 2, action: 'newFolder', directory: true, name: '', token: 1, windows: false }
  await data(draft)
  await input.waitFor()
  assert.ok(await input.evaluate((i) => document.activeElement === i))
  const before = await row(2).boundingBox(),
    field = await input.boundingBox()
  assert.equal(field.y, before.y + before.height)
  assert.ok(field.x > before.x + 30 && field.x + field.width <= width)
  await input.fill('项目')
  await data(draft)
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)))
  assert.equal(await input.inputValue(), '项目')
  assert.ok(await input.evaluate((i) => document.activeElement === i))
  await shot('create')
  await input.evaluate((el) =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })),
  )
  assert.equal(await count('finish'), 0)
  await input.fill('main.ts')
  await input.press('Enter')
  assert.equal(await count('finish'), 0)
  assert.equal(await input.getAttribute('aria-invalid'), 'true')
  assert.match(await page.locator('[role="alert"]').textContent(), zh ? /已存在/ : /already exists/)
  await shot('duplicate')
  await input.fill('../outside')
  await input.press('Enter')
  assert.equal(await count('finish'), 0)
  await input.press('Escape')
  assert.equal((await last('finish')).name, undefined)
  await data()
  await input.waitFor({ state: 'detached' })
  const rename = { id: 3, action: 'rename', directory: false, name: 'notes.zh.md', token: 2, windows: false }
  await data(rename, [3])
  await input.waitFor()
  const selection = () => input.evaluate((i) => i.value.slice(i.selectionStart, i.selectionEnd))
  assert.equal(await selection(), 'notes.zh')
  for (const expected of ['notes.zh.md', 'md', 'notes.zh']) {
    await input.press('F2')
    assert.equal(await selection(), expected)
  }
  await input.fill('rename.md')
  await input.press('Enter')
  await input.press('Enter')
  assert.equal(await count('finish'), 2)
  assert.equal((await last('finish')).name, 'rename.md')
  await send({ type: 'invalid', token: 2, message: 'test error' })
  await page.getByText('test error').waitFor()
  await input.fill('another.md')
  await input.blur()
  await page.waitForFunction(() => window.calls.some((c) => c.name === 'another.md'))
  await data()
  await input.waitFor({ state: 'detached' })
  const projectContext = JSON.parse(await row(1).getAttribute('data-vscode-context'))
  assert.equal(projectContext.resourcesCanRename, true)
  assert.equal(projectContext.resourcesHasAlias, true)
  await data({ ...rename, id: 1, name: 'LumiRime.v2', directory: true, token: 10 }, [1])
  await input.waitFor()
  assert.equal(await input.evaluate((i) => i.value.slice(i.selectionStart, i.selectionEnd)), 'LumiRime.v2')
  await input.fill('bad/name')
  await input.press('Enter')
  assert.equal(await input.getAttribute('aria-invalid'), 'true')
  await input.press('Escape')
  await data()
  await input.waitFor({ state: 'detached' })
  await data({ ...rename, id: 1, name: 'LumiRime', alias: true, directory: true, token: 11 }, [1])
  await input.fill('Lab / Training')
  await input.press('Enter')
  assert.equal((await last('finish')).name, 'Lab / Training')
  await data()
  await input.waitFor({ state: 'detached' })
  await row(5).click()
  assert.equal((await last('expand')).expanded, true)
  await data({ ...draft, action: 'newFile', directory: false, token: 3 })
  await input.fill('lib/test.ts')
  await input.press('Enter')
  assert.equal((await last('finish')).name, 'lib/test.ts')
  await data()
  await input.waitFor({ state: 'detached' })
  await page.locator('.monaco-list').focus()
  await page.keyboard.press('ArrowDown')
  assert.equal(await outline(page.locator('.monaco-list-row.focused')), 'solid')
  await shot('tree')
  assert.deepEqual(errors, [])
  await page.close()
}
async function run() {
  await fs.mkdir('.test-output', { recursive: true })
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  })
  try {
    for (const setup of [
      ['dark', false, 260],
      ['light', true, 208],
      ['high-contrast', false, 172],
    ]) {
      await check(browser, ...setup)
      console.log('Explorer sidebar passed', setup)
    }
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
