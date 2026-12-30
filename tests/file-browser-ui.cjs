const assert = require('node:assert/strict')

const drag = async (page, x, y, toX, toY, hold = false) => {
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(toX, toY, { steps: 6 })
  if (!hold) await page.mouse.up()
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1.1, a + ' should match ' + b)

exports.checkFileNavigation = async (page, label) => {
  const nav = page.locator('.fileNav')
  const quick = nav.locator('.quickAccess')
  const header = quick.locator('.navHead .navGroup')
  const folders = nav.locator('.folderHeading .navGroup')
  const workspace = nav.getByRole('button', {
    name: label('Workspace · Training', '工作区 · Training'),
    exact: true,
  })
  const project = quick.locator('.quickChildren .shortcut').first()
  const tools = nav.locator('.folderHeading > .tool')
  const checkTools = async (visible) => {
    const state = await tools.evaluateAll((els) => els.map((el) => +getComputedStyle(el).opacity))
    assert.deepEqual(state, visible ? [1, 1] : [0, 0])
  }
  await page.mouse.move(1, 1)
  await checkTools(false)
  const heading = await folders.boundingBox()
  await folders.hover()
  await checkTools(true)
  assert.deepEqual(await folders.boundingBox(), heading)
  await page.mouse.move(1, 1)
  await checkTools(false)
  await folders.press('Tab')
  assert.ok(await tools.first().evaluate((el) => el === document.activeElement))
  await checkTools(true)
  await tools.last().press('Tab')
  await checkTools(false)

  const indent = async (el) => (await el.locator('.codicon').first().boundingBox()).x
  near(await indent(header), await indent(folders))
  assert.ok((await indent(workspace)) >= (await indent(header)) + 12)
  assert.ok((await indent(project)) >= (await indent(workspace)) + 12)
  await workspace.click()
  assert.equal(await workspace.getAttribute('aria-expanded'), 'false')
  await header.click()
  assert.equal(await workspace.count(), 0)
  assert.ok(await nav.getByRole('tree').isVisible())
  await header.click()
  assert.equal(await workspace.getAttribute('aria-expanded'), 'false')
  await workspace.click()
  await folders.click()
  assert.equal(await nav.getByRole('tree').count(), 0)
  assert.ok(await project.isVisible())
  await folders.click()

  const divider = nav.getByRole('separator').and(page.locator('[aria-orientation=horizontal]'))
  const edge = nav.getByRole('separator').and(page.locator('[aria-orientation=vertical]'))
  const origin = await nav.boundingBox()
  const initial = (await quick.boundingBox()).height
  const x = origin.x + origin.width,
    y = origin.y + initial
  await drag(page, x / 2, y, x / 2, y + 48)
  near((await quick.boundingBox()).height, initial + 48)
  await drag(page, x, y + 134, x + 32, y + 134)
  near((await nav.boundingBox()).width, origin.width + 32)
  const checkJunction = async () => {
    for (const handle of [divider, edge]) {
      const color = await handle.evaluate((el) => getComputedStyle(el, '::before').backgroundColor)
      assert.notEqual(color, 'rgba(0, 0, 0, 0)')
    }
    await checkTools(false)
  }
  await page.mouse.move(x + 32, y + 48)
  const cursor = await page.evaluate(
    ([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).cursor,
    [x + 32, y + 48],
  )
  assert.equal(cursor, 'move')
  await checkJunction()
  await drag(page, x + 32, y + 48, x + 48, y + 30, true)
  await checkJunction()
  await page.mouse.up()
  near((await nav.boundingBox()).width, origin.width + 48)
  near((await quick.boundingBox()).height, initial + 30)
  const toggle = page.getByTitle(label('Toggle File Navigation', '切换文件导航栏'))
  await toggle.click()
  near((await page.locator('footer').boundingBox()).x, origin.x)
  await toggle.click()
  near((await quick.boundingBox()).height, initial + 30)
  near((await nav.boundingBox()).width, origin.width + 48)
  await divider.press('ArrowUp')
  near((await quick.boundingBox()).height, initial + 22)
  await divider.dblclick()
  await edge.dblclick()
  near((await quick.boundingBox()).height, initial)
  near((await nav.boundingBox()).width, origin.width)
  // Force both scrollbars to reserve space and check the full painted width.
  const small = await page.addStyleTag({ content: '.fileNav {height: 185px}' })
  const tree = nav.getByRole('tree')
  const selected = tree.locator('[aria-selected=true]')
  const checkRow = async (row, focused = false) => {
    const style = await row.evaluate((el) => {
      const pane = el.closest('.quickItems, .folderTree')
      const fill = getComputedStyle(el, '::after')
      return {
        scrollbar: pane.offsetWidth - pane.clientWidth,
        width: parseFloat(fill.width),
        height: parseFloat(fill.height),
        bg: fill.backgroundColor,
        outline: fill.outlineStyle,
      }
    })
    assert.equal(style.scrollbar, 10)
    near(style.width, origin.width - 1)
    near(style.height, 23)
    if (focused) assert.equal(style.outline, 'solid')
    else assert.notEqual(style.bg, 'rgba(0, 0, 0, 0)')
  }
  await project.hover()
  await checkRow(project)
  await selected.press('ArrowUp')
  await checkRow(tree.locator(':focus'), true)
  await checkRow(selected)
  await small.evaluate((el) => el.remove())

  const preview = page.getByTitle(label('Preview', '预览'), { exact: true })
  for (const shown of [false, true]) {
    assert.equal(await page.locator('.preview').isVisible(), shown)
    const listing = await page.locator('.listing').boundingBox()
    const footer = await page.locator('footer').boundingBox()
    near(footer.x, x)
    near(footer.width, listing.width)
    near(footer.y + footer.height, origin.y + origin.height)
    await preview.click()
  }
}

exports.checkMarquee = async (page, label) => {
  const list = page.locator('.listing')
  const selected = () =>
    list
      .locator('.item.selected')
      .evaluateAll((rows) => rows.map((el) => el.querySelector('.itemName').textContent))
  const bounds = await list.boundingBox()
  const last = await list.locator('.item').last().boundingBox()
  const box = list.locator('.selectionBox')
  const x = bounds.x + 155,
    y = last.y + last.height + 36
  await drag(page, x + 130, y, x, last.y - 36, true)
  await box.waitFor()
  await page.waitForFunction(
    () => document.querySelector('.selectionBox').getBoundingClientRect().width >= 129,
  )
  await page.mouse.up()
  await box.waitFor({ state: 'hidden' })
  assert.deepEqual(await selected(), ['metrics.json', 'README.md', 'train.py'])
  await page.keyboard.down('Control')
  await drag(page, x, y, x + 50, last.y + 4)
  await page.keyboard.up('Control')
  assert.deepEqual(await selected(), ['metrics.json', 'README.md'])
  await page.keyboard.down('Shift')
  await drag(page, x, y, x + 50, last.y + 4)
  await page.keyboard.up('Shift')
  assert.deepEqual(await selected(), ['metrics.json', 'README.md', 'train.py'])
  await drag(page, x, y, x - 30, last.y - 80, true)
  await box.waitFor()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.deepEqual(await selected(), ['metrics.json', 'README.md', 'train.py'])
  await page.mouse.click(x, y)
  assert.deepEqual(await selected(), [])
  await page.getByRole('button', { name: label('Icon View', '图标视图') }).click()
  const a = await list.locator('.tile').nth(1).boundingBox()
  const b = await list.locator('.tile').nth(2).boundingBox()
  await drag(page, a.x - 2, a.y - 2, b.x + 4, b.y + 8)
  assert.deepEqual(await selected(), ['checkpoints', 'data'])
  await page.getByRole('button', { name: label('Details View', '详细信息') }).click()
  await page.keyboard.press('Escape')
}

exports.checkMarqueeScroll = async (page) => {
  const listing = page.locator('.listing')
  const { x, y, height } = await listing.boundingBox()
  await drag(page, x + 180, y + 47, x + 320, y + height - 2, true)
  await page.waitForFunction(() => document.querySelector('.listing').scrollTop > 650)
  await page.mouse.up()
  await page.keyboard.press('Control+c')
  await page.waitForFunction(() => window.calls.some((m) => m.action === 'copy' && m.items.length > 30))
  const rows = await page.evaluate(() => window.calls.filter((m) => m.action === 'copy').at(-1).items)
  assert.equal(rows[0].name, 'dataset-00000')
  assert.equal(rows.at(-1).name, 'dataset-' + String(rows.length - 1).padStart(5, '0'))
  await page.keyboard.press('Escape')
  await listing.evaluate((el) => (el.scrollTop = 0))
}
