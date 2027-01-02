const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const target = path.resolve('.test-output')
const { servers, tunnels } = require('./fixtures/tunnels.mjs')
async function test() {
  await fs.mkdir(target, { recursive: true })
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  })
  const errors = []
  try {
    for (const zh of [false, true]) {
      const lang = zh ? 'zh-cn' : 'en'
      const label = (en, cn) => (zh ? cn : en)
      const page = await browser.newPage({
        locale: zh ? 'en-US' : 'zh-CN',
        viewport: { width: 992, height: 376 },
      })
      page.setDefaultTimeout(3500)
      page.on('pageerror', (err) => errors.push(err.message))
      await page.setContent(
        '<html lang="' + lang + '"><body data-view="tunnels"><div id="root"></div></body></html>',
      )
      await page.evaluate((zh) => {
        const theme = {
          foreground: ['#ccc', '#333'],
          descriptionForeground: ['#a1a1a1', '#646464'],
          'editor-background': ['#1f1f1f', '#fff'],
          'panel-background': ['#181818', '#fff'],
          'panel-border': ['#353535', '#ddd'],
          'input-background': ['#303030', '#f1f1f1'],
          'dropdown-background': ['#313131', '#f3f3f3'],
          focusBorder: ['#007acc', '#007acc'],
          'menu-background': ['#252525', '#fafafa'],
          'textLink-foreground': ['#4daafc', '#006ab1'],
          'button-background': ['#0078d4', '#0078d4'],
          'button-hoverBackground': ['#026ec1', '#026ec1'],
          'button-foreground': ['#fff', '#fff'],
          'list-activeSelectionBackground': ['#094771', '#0078d4'],
          'charts-green': ['#71c891', '#27833d'],
          errorForeground: ['#f48771', '#b01020'],
        }
        for (const [key, pair] of Object.entries(theme))
          document.body.style.setProperty('--vscode-' + key, pair[Number(zh)])
        document.body.style.background = 'var(--vscode-panel-background)'
        window.calls = []
        window.acquireVsCodeApi = () => ({
          getState: () => ({}),
          setState: (v) => (window.state = v),
          postMessage: (m) => {
            window.calls.push(m)
            if (m.type === 'preview') window.postMessage({ ...m, port: m.port === 8888 ? 8890 : m.port }, '*')
          },
        })
      }, zh)
      await page.addStyleTag({ path: 'dist/view.css' })
      await page.addScriptTag({ path: 'dist/view.js' })
      const send = (m) => page.evaluate((m) => window.postMessage(m, '*'), m)
      const snapshot = (focus) => send({ type: 'tunnels', data: { servers, tunnels, scope: 'all' }, focus })
      const get = (en, cn) => page.getByText(label(en, cn), { exact: true })
      const last = async (type) => page.evaluate((t) => window.calls.filter((m) => m.type === t).at(-1), type)
      const snap = (name) =>
        page.screenshot({ path: path.join(target, 'tunnels-' + name + '-' + lang + '.png') })
      await page.waitForFunction(() => window.calls.some((m) => m.type === 'ready'))
      await send({
        type: 'tunnels',
        data: { servers: servers.map((s) => ({ ...s, online: false })), tunnels: [] },
      })
      const forward = page.locator('.tn-empty .primary')
      await forward.waitFor()
      const addLabel = label('Add Port', '添加端口')
      assert.equal(await forward.innerText(), addLabel)
      assert.equal(await forward.locator('.codicon').count(), 0)
      assert.ok((await forward.boundingBox()).height <= 27)
      await snap('empty')
      await forward.click()
      await page.locator('.tn-form').waitFor()
      await get('Cancel', '取消').click()
      const loneServer = servers[0]
      await send({ type: 'tunnels', data: { servers: [loneServer], tunnels: [], scope: 'all' } })
      const emptyGroup = page.locator('.tn-group').filter({ hasText: loneServer.host })
      const addPort = (group) =>
        group.locator('.tn-add-row').getByRole('button', { name: addLabel, exact: true })
      const emptyAdd = addPort(emptyGroup)
      const fold = emptyGroup.locator('.tn-fold')
      const buttonColors = () =>
        emptyAdd.evaluate((el) => {
          const style = getComputedStyle(el)
          return [style.backgroundColor, style.color, style.borderTopColor]
        })
      await emptyAdd.waitFor()
      assert.equal(await emptyAdd.locator('.codicon').count(), 0)
      assert.equal(await emptyGroup.locator('.tn-heading .codicon-add').count(), 0)
      assert.deepEqual((await buttonColors()).slice(0, 2), ['rgb(0, 120, 212)', 'rgb(255, 255, 255)'])
      await emptyAdd.hover()
      assert.equal((await buttonColors())[0], 'rgb(2, 110, 193)')
      await fold.click()
      await emptyAdd.waitFor({ state: 'hidden' })
      await fold.click()
      await emptyAdd.waitFor()
      await page.setViewportSize({ width: 340, height: 265 })
      const inset = await page.locator('.tn-columns > div').first().evaluate((el) =>
        el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft),
      )
      const bounds = await emptyAdd.boundingBox()
      assert.ok(bounds && Math.abs(bounds.x - inset) < 1 && bounds.x + bounds.width <= 340)
      await snap('add-port')
      const theme = await page.evaluate(() => {
        const original = document.body.style.cssText
        document.body.classList.add('vscode-high-contrast')
        document.body.style.setProperty('--vscode-button-background', '#000')
        document.body.style.setProperty('--vscode-contrastBorder', '#fff')
        document.body.style.setProperty('--vscode-focusBorder', '#ff0')
        return original
      })
      await fold.focus()
      await page.keyboard.press('Tab')
      assert.ok(await emptyAdd.evaluate((el) => el.matches(':focus-visible')))
      assert.deepEqual(await buttonColors(), ['rgb(0, 0, 0)', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)'])
      assert.equal(await emptyAdd.evaluate((el) => getComputedStyle(el).outlineColor), 'rgb(255, 255, 0)')
      await snap('add-port-high-contrast')
      await page.keyboard.press('Enter')
      const emptyForm = emptyGroup.locator('.tn-form')
      await emptyForm.waitFor()
      assert.equal(await emptyAdd.count(), 0)
      assert.equal(await emptyForm.locator('select').count(), 0)
      assert.ok(
        await emptyForm.getByLabel(label('Remote Port', '远程端口')).evaluate((el) => el === document.activeElement),
      )
      assert.ok((await emptyForm.boundingBox()).width <= 340)
      const cancel = await emptyForm.getByRole('button', { name: label('Cancel', '取消') }).boundingBox()
      const submit = await emptyForm.getByRole('button', { name: label('Forward Port', '开始转发') }).boundingBox()
      assert.equal(cancel.y, submit.y)
      await snap('inline-narrow-high-contrast')
      assert.equal(await last('save'), undefined)
      await page.keyboard.press('Escape')
      await emptyAdd.waitFor()
      await page.waitForFunction(() => document.activeElement?.matches('.tn-add-row button'))
      await page.evaluate((style) => {
        document.body.classList.remove('vscode-high-contrast')
        document.body.style.cssText = style
      }, theme)
      await page.setViewportSize({ width: 992, height: 376 })
      await snapshot()
      const rows = page.locator('.tn-row')
      await rows.last().waitFor()
      assert.equal(await rows.count(), 5)
      const populated = page.locator('.tn-group').filter({ has: page.getByText(servers[1].host, { exact: true }) })
      assert.equal(await populated.locator('.tn-row + .tn-add-row').count(), 1)
      await addPort(populated).click()
      const inline = populated.locator('.tn-row + div > .tn-form')
      await inline.waitFor()
      assert.equal(await addPort(populated).count(), 0)
      await get('Cancel', '取消').click()
      assert.equal(await last('connect'), undefined)
      assert.equal(await last('start'), undefined)
      await snap('list')
      await page.locator('.tn-header .resourceScope').click()
      await page.locator('.resourceDropdownMenu [role=menuitemradio]').first().click()
      assert.deepEqual(await last('scope'),{type:'scope',scope:'workspace'})
      assert.equal(await last('start'),undefined)
      assert.equal(await last('connect'),undefined)
      await rows.first().getByText('127.0.0.1:8888').click()
      assert.equal((await last('open')).id, '0')
      await rows.nth(2).getByTitle(label('Copy Address', '复制地址')).click()
      assert.equal((await last('copy')).id, '2')
      await rows.first().getByTitle(label('Stop', '停止')).click()
      assert.equal((await last('stop')).id, '0')
      await rows.nth(3).getByTitle('Address already in use').click()
      await page.getByRole('alert').waitFor()
      await page.keyboard.press('Escape')
      await rows.nth(2).click({ button: 'right' })
      await get('Restart', '重启').click()
      assert.equal((await last('restart')).id, '2')
      const actions = (row) => row.getByTitle(label('Tunnel Actions', '隧道操作'))
      const menu = page.getByRole('menu')
      await actions(rows.last()).click()
      const box = await menu.boundingBox()
      assert.ok(box.y >= 0 && box.y + box.height <= (await actions(rows.last()).boundingBox()).y)
      await page.keyboard.press('ArrowDown')
      assert.ok(await menu.locator('button:focus').getByText(label('Edit Rule', '编辑规则')).isVisible())
      assert.equal(await menu.locator('button:focus kbd').innerText(), 'Enter')
      await page.keyboard.press('Escape')
      assert.ok(await actions(rows.last()).evaluate((el) => document.activeElement === el))
      await actions(rows.first()).click()
      await snap('menu')
      await get('Edit Rule', '编辑规则').click()
      assert.equal(await page.locator('.tn-server select').inputValue(), servers[0].host)
      await get('Cancel', '取消').click()
      await rows.nth(1).locator('.tn-ruleName').dblclick()
      const input = page.locator('.tn-ruleName input')
      await input.fill('Training')
      await input.press('Enter')
      assert.equal((await last('rename')).name, 'Training')
      const divider = await page.locator('.tn-resize').first().boundingBox()
      await page.mouse.move(divider.x + 3, divider.y + 4)
      await page.mouse.down()
      await page.mouse.move(divider.x + 38, divider.y + 4)
      await page.mouse.up()
      await page.waitForFunction(() => window.state.widths[0] > 165)
      await page.locator('.tn-search input').fill('6006')
      assert.equal(await rows.count(), 1)
      await snapshot({ host: servers[1].host, add: true })
      const form = populated.locator('.tn-row + div > .tn-form')
      await form.waitFor()
      assert.equal(await rows.count(), 2)
      const remote = form.getByLabel(label('Remote Port', '远程端口'))
      const local = form.getByLabel(label('Local Port', '本地端口'))
      for (const field of [remote, local])
        assert.equal(await field.evaluate((el) => getComputedStyle(el).appearance), 'textfield')
      await remote.fill('65536')
      assert.ok(await get('Forward Port', '开始转发').isDisabled())
      await remote.fill('8887')
      await remote.press('ArrowUp')
      assert.equal(await remote.inputValue(), '8888')
      await form.getByText('127.0.0.1:8890', { exact: false }).waitFor()
      await snap('form')
      await local.fill('8888')
      assert.ok(await get('Forward Port', '开始转发').isDisabled())
      await get('Use 8890', '使用 8890').click()
      assert.equal(await local.inputValue(), '8890')
      await local.fill('')
      await remote.press('Enter')
      const call = await last('save')
      assert.deepEqual(call.draft, {
        host: servers[1].host,
        remote: 8888,
        local: 0,
        target: '127.0.0.1',
        name: '',
      })
      assert.equal(call.start, true)
      const added = { ...call.draft, id: 'new', port: 8890, phase: 'Running' }
      await send({ type: 'tunnels', data: { servers, tunnels: [...tunnels, added], scope: 'all' } })
      await send({ type: 'saved', request: call.request, id: added.id })
      await form.waitFor({ state: 'hidden' })
      const newRow = populated.locator('.tn-row[data-tunnel=new]')
      await newRow.waitFor()
      assert.equal(await populated.locator('.tn-row').last().getAttribute('data-tunnel'), added.id)
      assert.equal(await populated.locator('.tn-row[data-tunnel=new] + .tn-add-row button').innerText(), addLabel)
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-tunnel') === 'new')
      await snap('port-added')
      await page.locator('.tn-header').getByRole('button', { name: addLabel }).click()
      const toolbarForm = page.locator('.tn-table + .tn-form')
      await toolbarForm.waitFor()
      assert.equal(await toolbarForm.getByLabel(label('Server', '服务器')).inputValue(), servers[1].host)
      await toolbarForm.getByLabel(label('Server', '服务器')).selectOption(servers[0].host)
      await get('Cancel', '取消').click()
      await snapshot({ host: servers[2].host, add: true })
      const offlineForm = page.locator('.tn-group .tn-form')
      await offlineForm.waitFor()
      assert.equal(await last('connect'), undefined)
      await offlineForm.getByRole('button', { name: label('Connect', '连接') }).click()
      assert.equal((await last('connect')).host, servers[2].host)
      await snapshot({ host: '' })
      await page.setViewportSize({ width: 520, height: 265 })
      await snap('narrow')
      await page.close()
      console.log('SSH Tunnels UI ' + lang + ' OK')
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
