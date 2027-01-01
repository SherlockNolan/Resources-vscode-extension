const { chromium } = require('playwright-core')
const { hostScrollbars, checkScrollbars } = require('./webview-scrollbars.cjs')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const root = path.resolve('.test-output')
const { loc, now, sha, names, rows, refs, files, state, detail } = require('./fixtures/git.mjs')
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
async function checkFoldedDiff(viewer) {
  const modified = viewer.locator('.editor.modified')
  const bars = modified.locator('.diff-hidden-lines .center')
  const first = bars.filter({ hasText: '299' })
  await first.waitFor()
  await bars.nth(1).waitFor()
  const change = await modified.locator('.view-line').filter({ hasText: 'autocast' }).boundingBox()
  const above = await first.boundingBox()
  const below = await bars.nth(1).boundingBox()
  assert.ok(above.height <= 32 && below.height <= 32, 'Collapsed regions fit on a single row')
  assert.ok(
    above.y + above.height <= change.y && change.y + change.height <= below.y,
    'Both fold controls leave the changed code visible',
  )
  return first
}
async function checkSelection(page, language) {
  // In Light Modern the active list colour itself can be neutral.
  const theme = await page.addStyleTag({
    content:
      'body.vscode-light{--vscode-inputOption-activeBackground:#c6d8f2;--vscode-inputOption-activeBorder:#315ea6;--vscode-textLink-foreground:#005fb8}' +
      'body{--vscode-list-activeSelectionBackground:#e8e8e8;--vscode-list-activeSelectionForeground:black;--vscode-list-hoverBackground:#f2f2f2;--vscode-scmGraph-historyItemRefColor:#4661cc;--vscode-button-background:#005fb8;--vscode-button-foreground:white}' +
      'body.vscode-dark{--vscode-editor-background:#1e1e1e;--vscode-foreground:#ccc;--vscode-scmGraph-historyItemRefColor:#3794ff}',
  })
  const setTheme = (name) =>
    page.evaluate((name) => {
      document.body.className = name
    }, name)
  const original = await page.evaluate(() => document.body.className)
  await setTheme('vscode-light')
  const all = page.locator('.gnav > button')
  const branch = page.locator('[data-section="branch"] [data-ref="feature/amp"]')
  const rows = page.locator('.gcommitRow')
  const color = (el) => el.evaluate((n) => getComputedStyle(n).backgroundColor)
  const selected = rows.nth(1)
  // Resolve color-mix() to actual sRGB pixels regardless of CSS serialization.
  const background = () =>
    selected.evaluate((el) => {
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.fillStyle = getComputedStyle(el).backgroundColor
      ctx.fillRect(0, 0, 1, 1)
      return [...ctx.getImageData(0, 0, 1, 1).data]
    })
  const textColor = (el) => el.evaluate((n) => getComputedStyle(n).color)
  const checkTint = async () => {
    assert.equal(await selected.getAttribute('aria-pressed'), 'true')
    assert.deepEqual(await background(), [231, 235, 247, 255])
    assert.equal(await textColor(selected), await textColor(rows.first()))
  }
  const native = 'rgb(232, 232, 232)'
  assert.equal(await color(all), native)
  await branch.hover()
  assert.equal(await color(branch), 'rgb(242, 242, 242)')
  const previousRow = await selected.elementHandle()
  await branch.click()
  // Filtering replaces the history rows asynchronously, even for the same commit IDs.
  await page.waitForFunction((row) => !row.isConnected, previousRow)
  assert.equal(await color(branch), native)
  const badge = selected.locator('.gsubject em').first()
  const badgeColor = await textColor(badge)
  await selected.click()
  await checkTint()
  await rows.first().hover()
  assert.equal(await color(rows.first()), 'rgb(242, 242, 242)')
  await page.locator('.gsearch input').focus()
  await checkTint()
  assert.equal(await textColor(badge), badgeColor)
  assert.equal(await color(branch), native)
  assert.equal(await color(page.locator('.growLine.gsel').first()), native)
  assert.equal(await page.locator('.gcommitRow.gsel').count(), 1)
  await page.locator('.gtimeline').screenshot({ path: root + '/git-focus-' + language + '.png' })
  await page.locator('.ginspector .monaco-diff-editor').waitFor()
  await page.locator('.ginspector').screenshot({ path: root + '/git-merge-light-' + language + '.png' })
  await setTheme('vscode-dark')
  assert.deepEqual(await background(), [36, 56, 80, 255])
  assert.equal(await textColor(selected), await textColor(rows.first()))
  await setTheme('vscode-high-contrast-light')
  assert.equal(await color(selected), native)
  await setTheme(original)
  await all.click()
  assert.equal(await color(all), native)
  await rows.first().waitFor()
  await theme.evaluate((el) => el.remove())
}

async function checkDisclosure(button, nested) {
  for (const opening of [false, true]) {
    const frame = await button.evaluate(async (trigger, nested) => {
      const area = trigger.closest('section')
      const body = () =>
        nested
          ? trigger.nextElementSibling?.matches('.gfolderContent')
            ? trigger.nextElementSibling
            : null
          : area.querySelector('.gsectionContent')
      const height = () => (nested ? body() : area)?.getBoundingClientRect().height ?? 0
      const before = height()
      trigger.click()
      await new Promise(requestAnimationFrame)
      const content = body()
      const animations = area.closest('.gsections').getAnimations({ subtree: true })
      for (const a of animations) {
        a.pause()
        a.currentTime = Number(a.effect.getTiming().duration) / 2
      }
      const opacity = Number(getComputedStyle(content).opacity)
      const rotation = getComputedStyle(trigger.querySelector('.codicon-chevron-down')).transform
      const inert = content.inert
      const mid = height()
      for (const a of animations) a.finish()
      await new Promise(requestAnimationFrame)
      return { before, mid, end: height(), inert, opacity, rotation }
    }, nested)
    assert.equal(frame.inert, !opening)
    assert.ok(frame.opacity > 0 && frame.opacity < 1, JSON.stringify(frame))
    assert.ok(
      frame.mid > Math.min(frame.before, frame.end) && frame.mid < Math.max(frame.before, frame.end),
      JSON.stringify(frame),
    )
    assert.notEqual(frame.rotation, 'none')
    assert.equal(await button.getAttribute('aria-expanded'), String(opening))
  }
}
async function checkBranchFilters(page, send, ui) {
  const row = (name) => page.locator(`.gnav [data-ref="${name}"]`)
  const chips = page.locator('.gfilterChip')
  const expectTips = async (...ids) => {
    await page.waitForFunction((tips) => {
      const latest = window.calls.filter((m) => m.type === 'history').at(-1)
      return latest?.skip === 0 && JSON.stringify(latest.filter) === JSON.stringify(tips)
    }, ids.map(sha))
    assert.equal(await page.locator('.gref[aria-pressed=true]').count(), await chips.count())
  }
  const ctrl = { modifiers: ['Control'] }
  const shift = { modifiers: ['Shift'] }
  const amp = row('feature/amp')
  const main = row('main')
  const remote = row('origin/main')
  await amp.click()
  await main.click(ctrl)
  await expectTips(0, 6)
  await main.click(ctrl)
  await expectTips(0)
  await main.click(shift)
  await expectTips(0, 3, 6)
  await remote.click(ctrl)
  await expectTips(0, 3, 6, 7)
  const search = page.locator('.gsearch input')
  await search.fill('author:Lin')
  await search.press('Enter')
  await page.waitForFunction(() => window.calls.some((m) => m.type === 'history' && m.query === 'author:Lin'))
  await expectTips(0, 3, 6, 7)
  await main.click(shift)
  await expectTips(6, 1, 7)
  await amp.click({ modifiers: ['Control', 'Shift'] })
  await expectTips(6, 1, 7, 0, 3)
  await chips.filter({ hasText: 'origin/main' }).click()
  await expectTips(6, 1, 0, 3)
  assert.equal(await search.inputValue(), 'author:Lin')
  await page
    .locator('.gfilterItems')
    .screenshot({ path: root + '/git-filters-' + (await page.locator('html').getAttribute('lang')) + '.png' })
  await page.getByRole('button', { name: ui('Clear All', '全部清除'), exact: true }).click()
  await expectTips()
  const folder = page.locator('[data-section=branch] .gfolder').nth(1)
  await folder.click()
  await amp.click()
  await main.click(shift)
  await expectTips(0, 6)
  await folder.click()
  await remote.click(ctrl)
  await expectTips(0, 6, 7)
  const updated = refs.map((x) => (x.name === 'origin/main' ? { ...x, oid: sha(6) } : x))
  await send({ type: 'state', state: { ...state, refs: updated } })
  await expectTips(0, 6)
  assert.equal(await chips.count(), 3)
  await send({ type: 'state', state: { ...state, refs: updated.filter((x) => x.name !== 'main') } })
  await page.waitForFunction(() => document.querySelectorAll('.gfilterChip').length === 2)
  await expectTips(0, 6)
  await search.fill(sha(3).slice(0, 8))
  await search.press('Enter')
  await expectTips()
  assert.equal(await chips.count(), 0)
  await amp.click()
  await expectTips(0)
  assert.equal(await search.inputValue(), '')
  await page.locator('.gnav > button').click()
  await expectTips()
  await send({ type: 'state', state })
}
async function checkNavigation(page, send, ui) {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const nav = page.locator('.gnav')
  const section = (k) => nav.locator('[data-section="' + k + '"]')
  const headers = () =>
    nav.locator('[data-section]').evaluateAll((els) => els.map((el) => el.dataset.section))
  const expected = ['worktree', 'branch', 'remote', 'stash', 'tag', 'log', 'module']
  assert.deepEqual(await headers(), expected)
  assert.ok((await nav.boundingBox()).width >= 280)
  assert.equal(
    await nav
      .locator('.gref')
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize),
    '14px',
  )
  assert.equal(
    await section('branch')
      .locator('.grefGroup')
      .evaluate((el) => getComputedStyle(el).fontWeight),
    '600',
  )
  const heights = await nav
    .locator('.gpin,.grefGroup,.gref,.gfolder')
    .evaluateAll((els) => els.map((el) => el.offsetHeight))
  assert.ok(heights.length > 12 && heights.every((h) => h === 23))
  assert.equal(await section('worktree').locator('.gref[aria-current=true] .gname').innerText(), 'training')
  assert.equal(await section('remote').locator('.gfolder small').innerText(), '2')
  assert.equal(await section('remote').locator('.codicon-folder').count(), 0)
  assert.equal(await section('remote').locator('.codicon-cloud').count(), 1)
  assert.equal(await section('branch').locator('.codicon-folder').count(), 0)
  assert.equal(await section('branch').locator('.gfolder .codicon-chevron-down').count(), 2)
  assert.equal(await section('branch').locator('.gref .codicon-git-branch').count(), 3)
  assert.equal(await section('tag').locator('.gref small').innerText(), sha(4).slice(0, 7))
  assert.equal(await page.evaluate(() => window.calls.filter((m) => m.type === 'extra').length), 0)
  const branches = section('branch')
  const group = branches.locator('.grefGroup')
  const toggle = group.locator('button.grow')
  const add = group.locator('.tool').first()
  const opacity = () => add.evaluate((el) => getComputedStyle(el).opacity)
  assert.equal(await opacity(), '0')
  const original = await toggle.boundingBox()
  await group.hover()
  assert.equal(await opacity(), '1')
  assert.deepEqual(await toggle.boundingBox(), original)
  await page.mouse.move(0, 0)
  assert.equal(await opacity(), '0')
  await toggle.focus()
  assert.equal(await opacity(), '1')
  await page.keyboard.press('Tab')
  assert.ok(await add.evaluate((el) => el === document.activeElement))
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.calls.some((m) => m.type === 'action' && m.id === 'create'))
  await checkDisclosure(toggle, false)
  const amp = branches.locator('[data-ref="feature/amp"]')
  assert.equal(await amp.locator('.gname').innerText(), 'amp')
  const folder = branches.locator('.gfolder').first()
  await checkDisclosure(folder, true)
  // Reopening during the fade must not let a stale close remove the children.
  await folder.evaluate(async (button) => {
    button.click()
    await new Promise(requestAnimationFrame)
    button.click()
    await new Promise(requestAnimationFrame)
    await Promise.allSettled(
      button
        .closest('section')
        .getAnimations({ subtree: true })
        .map((a) => a.finished),
    )
  })
  assert.equal(await folder.getAttribute('aria-expanded'), 'true')
  assert.ok(await amp.isVisible())
  assert.ok(await amp.evaluate((el) => !el.closest('[inert]')))
  await checkDisclosure(section('remote').locator('.gfolder').first(), true)
  for (const preference of ['reduce', 'vscode']) {
    await page.emulateMedia({ reducedMotion: preference === 'reduce' ? 'reduce' : 'no-preference' })
    await page.evaluate(
      (on) => document.body.classList.toggle('vscode-reduce-motion', on),
      preference === 'vscode',
    )
    await folder.click()
    assert.equal(await amp.count(), 0)
    await folder.click()
    await toggle.click()
    assert.equal(await branches.locator('.gsectionBody').count(), 0)
    await toggle.click()
    assert.equal(await branches.evaluate((n) => n.getAnimations({ subtree: true }).length), 0)
  }
  await page.evaluate(() => document.body.classList.remove('vscode-reduce-motion'))
  await checkBranchFilters(page, send, ui)
  await amp.click({ button: 'right' })
  await page.locator('.gmenu').getByText(ui('Rename', '重命名'), { exact: true }).click()
  await page.waitForFunction(() => window.calls.some((m) => m.id === 'rename' && m.ref === 'feature/amp'))
  await branches.locator('[data-ref="fix/loader"]').dblclick()
  await page.waitForFunction(() => window.calls.some((m) => m.id === 'switch' && m.ref === 'fix/loader'))
  await nav.locator(':scope > button').click()
  const first = section('worktree')
  const top = await nav.locator('.gpin').boundingBox()
  const initial = await first.boundingBox()
  const handle = branches.locator('.gsectionDivider')
  const p = await handle.boundingBox()
  await page.mouse.move(p.x + 70, p.y + 2)
  await page.mouse.down()
  await page.mouse.move(p.x + 70, p.y + 34, { steps: 4 })
  await page.mouse.up()
  const bigger = await first.boundingBox()
  assert.ok(Math.abs(bigger.height - initial.height - 32) < 1, JSON.stringify({ bigger, initial }))
  await handle.press('ArrowUp')
  assert.ok((await first.boundingBox()).height < bigger.height)
  await toggle.dragTo(first.locator('.grefGroup button.grow'))
  assert.deepEqual(await headers(), ['branch', 'worktree', ...expected.slice(2)])
  const menu = page.locator('.gnavMenu')
  const options = nav.locator('.gpin .tool')
  const pick = async (name) => {
    await options.click()
    await menu.getByText(name, { exact: true }).click()
  }
  await group.hover()
  await group.locator('.tool').last().click()
  await menu.getByText(ui('Hide Section', '隐藏分区')).click()
  assert.equal(await branches.count(), 0)
  await pick(ui('Branches', '分支'))
  await pick(ui('Flat Branch List', '平铺分支'))
  assert.equal(await amp.locator('.gname').innerText(), 'feature/amp')
  await pick(ui('Name Descending', '名称降序'))
  assert.equal(await branches.locator('.gref .gname').first().innerText(), 'main')
  const layout = await page.evaluate(
    () => window.calls.filter((m) => m.type === 'gitNavigation').at(-1).layout,
  )
  assert.ok(layout.weights.branch > 0 && layout.flat)
  await pick(ui('Reset Navigation Layout', '重置导航布局'))
  assert.deepEqual(await headers(), expected)
  assert.equal(await amp.locator('.gname').innerText(), 'amp')
  await send({ type: 'gitNavigation', layout })
  await branches.getByText('feature/amp', { exact: true }).waitFor()
  assert.equal((await headers())[0], 'branch')
  await pick(ui('Reset Navigation Layout', '重置导航布局'))
  const log = section('log')
  await log.locator('button.grow').click()
  await page.waitForFunction(() => window.calls.some((m) => m.type === 'extra' && m.group === 'log'))
  const extra = await page.evaluate(() => window.calls.find((m) => m.type === 'extra'))
  await send({ ...extra, rows: [{ name: 'HEAD@{0}', type: 'log', note: 'checkout', oid: sha(6) }] })
  await log.getByText('checkout').waitFor()
  await log.locator('button.grow').click()
  const many = Array.from({ length: 36 }, (_, i) => ({
    name: '/home/lab/worktree-' + i,
    oid: sha(i),
    type: 'worktree',
    note: 'fix/' + i,
  }))
  await send({
    type: 'state',
    state: { ...state, refs: [...refs.filter((x) => x.type !== 'stash'), ...many] },
  })
  await first.locator('[data-ref="/home/lab/worktree-2"]').waitFor()
  await nav.evaluate((el) => Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished)))
  assert.equal(await first.locator('.codicon-folder').count(), 0)
  const worktreeIcons = first.locator('.codicon-worktree')
  assert.equal(await worktreeIcons.count(), many.length + 1)
  assert.equal(await first.locator('.gref[aria-current] .codicon-check').count(), 1)
  assert.ok(
    await worktreeIcons
      .first()
      .evaluate((el) => getComputedStyle(el, '::before').content !== 'none' && el.offsetWidth > 0),
  )
  const worktreeName = first.locator('[data-ref="/home/lab/worktree-2"] .gname')
  assert.equal(
    (await worktreeName.boundingBox()).x,
    (await first.locator('[aria-current] .gname').boundingBox()).x,
  )
  assert.ok(await worktreeName.evaluate((el) => el.scrollWidth <= el.clientWidth))
  assert.equal(await section('stash').locator('.gsectionEmpty').innerText(), ui('No stashes.', '暂无储藏。'))
  assert.equal((await section('stash').boundingBox()).height, 47)
  await first.locator('.gsectionBody').evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  assert.ok(await first.locator('.gsectionBody').evaluate((el) => el.scrollTop > 0))
  assert.deepEqual(await nav.locator('.gpin').boundingBox(), top)
  assert.equal(await branches.locator('.gsectionBody').evaluate((el) => el.scrollTop), 0)
  await send({ type: 'state', state })
  await first.locator('[data-ref="/home/lab/worktree-2"]').waitFor({ state: 'detached' })
  await page.locator('.gdiffEditor .monaco-diff-editor').waitFor()
  await page.locator('.gsearch input').focus()
}
async function checkMenus(page, ui, snap) {
  const trigger = page.locator('.gtop > [aria-haspopup="menu"]')
  const menu = page.getByRole('menu')
  const style = await page.addStyleTag({
    content:
      'body{--vscode-menu-background:#fff;--vscode-menu-selectionBackground:#0060c0;--vscode-menu-selectionForeground:#fff;--vscode-menu-border:#ccc;--vscode-menu-separatorBackground:#ddd}',
  })
  await trigger.click()
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true')
  const anchor = await trigger.boundingBox()
  const box = await menu.boundingBox()
  assert.equal(box.x + box.width, anchor.x + anchor.width)
  assert.equal(box.y, anchor.y + anchor.height)
  assert.equal(await menu.locator('.codicon').count(), 1)
  const checked = menu.getByRole('menuitemradio', { checked: true })
  assert.equal(await checked.innerText(), ui('Commit Details at Bottom', '在底部显示提交详情'))
  assert.equal((await checked.boundingBox()).height, 24)
  assert.ok(
    (await checked.locator('.codicon-check').boundingBox()).x <
      (await checked.locator('span').boundingBox()).x,
  )
  assert.ok((await menu.getByRole('separator').boundingBox()).width >= box.width - 2)
  assert.equal(await menu.evaluate((el) => getComputedStyle(el).borderRadius), '8px')
  await snap('git-menu')
  await checked.hover()
  assert.equal(await checked.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(0, 96, 192)')
  await page.keyboard.press('Escape')
  assert.ok(await trigger.evaluate((el) => document.activeElement === el))
  await trigger.press('ArrowDown')
  assert.ok(await checked.evaluate((el) => document.activeElement === el))
  await page.keyboard.press('ArrowUp')
  assert.ok(await menu.getByRole('menuitem').evaluate((el) => document.activeElement === el))
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowDown')
  assert.ok(
    await menu.getByRole('menuitemradio', { checked: false }).evaluate((el) => document.activeElement === el),
  )
  await trigger.click()
  await menu.waitFor({ state: 'hidden' })
  const actions = page.locator('.gdetailBar [aria-haspopup="menu"]')
  await actions.click()
  assert.ok(await menu.getByText(ui('Copy Commit ID', '复制提交 ID')).isVisible())
  await page.locator('.gsearch input').click()
  await menu.waitFor({ state: 'hidden' })
  for (const ref of ['feature/amp', 'origin/main']) {
    await page.locator('.gnav [data-ref="' + ref + '"]').click({ button: 'right' })
    await menu.getByRole('menuitem', { name: ui('Copy Branch Name', '复制分支名称'), exact: true }).click()
    assert.deepEqual(await page.evaluate(() => window.calls.filter((m) => m.type === 'copyRefName').at(-1)), {
      type: 'copyRefName',
      text: ref,
    })
  }
  await style.evaluate((el) => el.remove())
}
async function checkToolbarMotion(page, ui, send) {
  const button = (id) => page.locator('.gtop [data-command="' + id + '"]')
  // Exercise Push's arrow rather than the Publish Branch cloud.
  await send({ type: 'state', state: { ...state, upstream: 'origin/feature/amp' } })
  await button('push').locator('.codicon-arrow-up').waitFor()
  const lidAngle = (el) =>
    el.locator('.gcommandLid').evaluate((lid) => {
      for (const motion of lid.getAnimations({ subtree: true })) motion.finish()
      const matrix = new DOMMatrix(getComputedStyle(lid).transform)
      return Math.round((Math.atan2(matrix.b, matrix.a) * 180) / Math.PI)
    })
  const colors = (el) =>
    el.evaluate((node) => {
      const style = getComputedStyle(node)
      return [style.color, style.backgroundColor]
    })
  const animations = (el) =>
    el.evaluate((node) =>
      node.getAnimations({ subtree: true }).map((a) => ({
        name: a.animationName,
        duration: a.effect.getTiming().duration,
        loops: a.effect.getTiming().iterations,
      })),
    )
  const click = async (id) => {
    await button(id).click()
    if (id === 'stash') {
      const review = page.locator('dialog.gstashReview')
      await review.getByRole('button', { name: ui('Create Stash', '创建 Stash'), exact: true }).click()
    }
    await page.locator('.gtop [data-command="' + id + '"][aria-busy="true"]').waitFor()
    return page.evaluate((id) => {
      const call = window.calls.filter((m) => {
        if (id === 'refresh') return m.type === 'refresh'
        if (id === 'stash') return m.type === 'stashCreate'
        return m.id === id
      }).at(-1)
      return call.request
    }, id)
  }
  for (const id of ['fetch', 'pull', 'push', 'stash', 'refresh']) {
    const el = button(id)
    const glyph = el.locator('.gcommandIcon')
    const originalIcon = await glyph.innerHTML()
    await page.mouse.move(0, 0)
    const idleColors = await colors(el)
    await el.hover()
    if (id === 'refresh') assert.deepEqual(await animations(el), [])
    else if (id === 'stash') {
      assert.equal(await lidAngle(el), -13, 'Hover lifts only one end of the lid')
      await page.mouse.move(0, 0)
      assert.equal(await lidAngle(el), 0, 'The lid closes on pointer exit')
    } else {
      const name = id === 'fetch' ? 'git-command-preview' : 'git-arrow-flow'
      const duration = id === 'fetch' ? 240 : 400
      assert.deepEqual(await animations(el), [{ name, duration, loops: 1 }], id + ' previews once on hover')
    }
    const request = await click(id)
    await page.mouse.move(0, 0)
    assert.ok(Number.isSafeInteger(request))
    if (id !== 'stash') assert.deepEqual(await animations(el), [], id + ' ends the hover preview on click')
    assert.equal(await glyph.innerHTML(), originalIcon, id + ' keeps its icon while preparing')
    assert.deepEqual(await colors(el), idleColors, id + ' keeps its colors while preparing')
    const progress = (phase, token = request) => send({ type: 'commandProgress', request: token, phase })
    if (id !== 'refresh' && id !== 'stash') {
      await progress('In Queue')
      await page.locator('[data-command="' + id + '"][data-progress="In Queue"]').waitFor()
      assert.equal(await el.getAttribute('aria-description'), ui('In Queue', '排队中'))
      assert.equal(await glyph.innerHTML(), originalIcon, id + ' keeps its icon while queued')
      assert.deepEqual(await colors(el), idleColors, id + ' keeps its colors while queued')
      await progress('Waiting for authorization')
      await page.locator('[data-command="' + id + '"][data-progress="Waiting for authorization"]').waitFor()
      assert.equal(await el.getAttribute('aria-description'), ui('Waiting for authorization', '等待授权'))
      assert.equal(
        await glyph.innerHTML(),
        originalIcon,
        id + ' keeps its icon while waiting for authorization',
      )
      assert.deepEqual(await colors(el), idleColors, id + ' keeps its colors during authorization')
      assert.deepEqual(await animations(el), [])
    }
    if (id !== 'stash') {
      await progress('Running', -1)
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
      assert.deepEqual(await animations(el), [], 'Unrelated requests leave this button still')
      await progress('Running')
    }
    await page.locator('[data-command="' + id + '"][data-progress="Running"]').waitFor()
    assert.equal(await glyph.innerHTML(), originalIcon, id + ' keeps its icon while running')
    assert.deepEqual(await colors(el), idleColors, id + ' keeps its colors while running')
    if (id === 'stash') {
      assert.deepEqual(
        await glyph.locator('rect.gstashCap').evaluate((cap) =>
          [cap.width.baseVal.value, cap.height.baseVal.value, cap.rx.baseVal.value],
        ),
        [13, 3, 1],
        'Stash keeps its original closed rounded lid',
      )
      const stash = await glyph.evaluate((node) => {
        const lid = node.querySelector('.gstashCap')
        const box = node.querySelector('.gstashBox').getBoundingClientRect()
        const pages = [...node.querySelectorAll('.gstashPapers > g')]
        const motions = node.getAnimations({ subtree: true })
        motions.forEach((motion) => motion.pause())
        const at = (time) => {
          motions.forEach((motion) => { motion.currentTime = time })
          const rect = lid.getBoundingClientRect()
          const matrix = new DOMMatrix(getComputedStyle(lid).transform)
          return {
            inverted: matrix.a < -0.99 && matrix.d < -0.99,
            above: rect.bottom < box.top,
            underneath: Math.abs(rect.top - box.bottom) < 0.1,
            visible: pages.filter((sheet) => Number(getComputedStyle(sheet).opacity) > 0).length,
            firstY: pages[0].getBoundingClientRect().top,
          }
        }
        return { flipped: at(360), tray: at(540), falling: at(800), landing: at(970), next: at(2020) }
      })
      assert.ok(stash.flipped.inverted && stash.flipped.above, 'The lid flips before descending')
      assert.ok(stash.tray.inverted && stash.tray.underneath, 'The inverted lid supports the box')
      assert.equal(stash.tray.visible, 0, 'Paper waits for the lid')
      assert.ok(stash.landing.firstY > stash.falling.firstY, 'Paper falls into the box')
      assert.ok(stash.landing.visible >= 2 && stash.next.visible >= 2, 'Documents keep arriving')
    } else if (id === 'refresh') {
      assert.deepEqual(await animations(el), [{ name: 'git-refresh-spin', duration: 900, loops: Infinity }])
    } else {
      assert.deepEqual(await animations(el), [{ name: 'git-arrow-flow', duration: 460, loops: Infinity }], id)
      const steps = await glyph.evaluate((node) => {
        const [motion] = node.getAnimations({ subtree: true })
        motion.pause()
        return [0, 1, 2, 3, 4].map((quarter) => {
          motion.currentTime = (motion.effect.getTiming().duration * quarter) / 4
          return new DOMMatrix(getComputedStyle(motion.effect.target).transform).f
        })
      })
      const travel = id === 'push' ? -16 : id === 'pull' ? 16 : 9
      assert.deepEqual(steps, [0, travel / 4, travel / 2, 3 * travel / 4, 0], id + ' flows at constant speed')
    }
    assert.equal(await page.locator('.gtop [aria-busy="true"]').count(), 1)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.deepEqual(await animations(el), [])
    assert.equal(await el.getAttribute('aria-description'), ui('Running', '运行中'))
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.evaluate(() => document.body.classList.add('vscode-reduce-motion'))
    assert.deepEqual(await animations(el), [])
    await page.evaluate(() => document.body.classList.remove('vscode-reduce-motion'))
    if (id === 'push') {
      assert.equal(await el.getAttribute('aria-label'), ui('Stop Push', '停止推送'))
      await el.click()
      await page.locator('[data-command="push"][data-progress="Stopping…"]').waitFor()
      assert.equal(await glyph.innerHTML(), originalIcon, 'Push keeps its icon while stopping')
      assert.equal(await el.getAttribute('aria-disabled'), 'true')
      assert.deepEqual(await animations(el), [])
      assert.deepEqual(
        await page.evaluate(() => window.calls.filter((m) => m.type === 'cancelPush').at(-1)),
        { type: 'cancelPush', request },
      )
      assert.equal(await page.evaluate(() => window.calls.filter((m) => m.id === 'push').length), 1)
      await progress('Running')
      assert.equal(await el.getAttribute('data-progress'), 'Stopping…')
    }
    if (id === 'stash') await send({ type: 'stashCreate', request, revision: sha(2) })
    else await progress('Finished')
    await page.locator('[data-command="' + id + '"][aria-busy="false"]').waitFor()
    if (id === 'stash') assert.equal(await lidAngle(el), 0, 'Stash closes when finished')
    assert.deepEqual(await animations(el), [], id)
    assert.equal(await glyph.innerHTML(), originalIcon, id + ' restores the idle icon')
  }
  await send({ type: 'state', state })
  const publish = button('push')
  await publish.locator('.gcloudArrow').waitFor()
  await publish.hover()
  assert.deepEqual(await animations(publish), [{ name: 'git-command-preview', duration: 240, loops: 1 }])
  await page.mouse.move(0, 0)
}
async function checkCommitButton(page, ui, send, snap) {
  const controls = page.locator('.gcommitActions')
  const main = controls.getByRole('button', { name: ui('Commit', '提交'), exact: true })
  const options = controls.getByRole('button', { name: ui('Commit Options', '提交选项') })
  const input = page.locator('.gcommit textarea')
  const actions = () => page.evaluate(() =>
    window.calls.filter((m) => m.type === 'action' && ['commit', 'amend'].includes(m.id)),
  )
  const menu = page.getByRole('menu', { name: ui('Commit Options', '提交选项') })
  const finish = async (id, after) => {
    const call = (await actions()).at(-1)
    assert.equal(call.id, id)
    assert.equal(call.after, after)
    await page.locator('.gcommitActions[aria-busy=true]').waitFor()
    await send({ type: 'commandProgress', phase: 'Finished', request: call.request })
    await page.locator('.gcommitActions[aria-busy=false]').waitFor()
  }
  await send({ type: 'state', state: { ...state, files: [] } })
  await page.locator('.gcommitActions > button:disabled').first().waitFor()
  assert.ok(await main.isDisabled())
  const before = (await actions()).length
  await input.press('Control+Enter')
  assert.equal((await actions()).length, before)
  await snap('git-commit-disabled')
  await options.press('ArrowDown')
  await menu.getByRole('menuitem', { name: ui('Commit (Amend)', '提交（修改上次提交）') }).click()
  await finish('amend')

  await send({ type: 'state', state: { ...state, upstream: 'origin/feature/amp' } })
  await page.locator('.gcommitActions > button:first-child:enabled').waitFor()
  await input.press('Control+Enter')
  await finish('commit')
  await options.click()
  await snap('git-commit-options')
  await menu.getByRole('menuitem', { name: ui('Commit & Push', '提交并推送') }).click()
  await finish('commit', 'push')
  await options.click()
  await menu.getByRole('menuitem', { name: ui('Commit & Sync', '提交并同步') }).click()
  await finish('commit', 'sync')

  const onlyUntracked = [{ file: 'new.txt', area: 'changes', kind: '?' }]
  await send({
    type: 'state',
    state: { ...state, files: onlyUntracked, smartCommit: { enabled: true, suggest: true, trackedOnly: true } },
  })
  await page.locator('.gcommitActions > button:first-child:disabled').waitFor()
  await send({
    type: 'state',
    state: { ...state, files: onlyUntracked, smartCommit: { enabled: true, suggest: true, trackedOnly: false } },
  })
  await page.locator('.gcommitActions > button:first-child:enabled').waitFor()
  await send({
    type: 'state',
    state: { ...state, files: [...state.files, { file: 'conflict.txt', area: 'conflicts', kind: 'UU' }] },
  })
  await page.locator('.gcommitActions > button:first-child:disabled').waitFor()
  assert.ok(await options.isDisabled())
  await send({ type: 'state', state })
}
async function checkStashReview(page, ui, send, snap) {
  const button = page.locator('.gtop [data-command="stash"]')
  const review = page.locator('dialog.gstashReview')
  const file = (name) => page.locator('.growLine').getByRole('button', { name, exact: true })
  const checkbox = (name) => review.getByRole('checkbox', { name, exact: true })
  const staged = checkbox(ui('Staged Changes', '已暂存的更改'))
  const unstaged = checkbox(ui('Unstaged Changes', '未暂存的更改'))
  const untracked = checkbox(ui('Untracked Files', '未跟踪文件'))
  const isMixed = (box) => box.evaluate((input) => input.indeterminate)
  const appearance = (name) => checkbox(name).evaluate((input) => {
    const row = input.closest('.gstashFileRow')
    const mark = input.nextElementSibling
    const style = getComputedStyle(mark)
    return {
      mixed: input.indeterminate,
      icon: getComputedStyle(mark.firstElementChild).visibility === 'visible' ? mark.firstElementChild.classList[1] : undefined,
      size: mark.getBoundingClientRect().width,
      fill: style.backgroundColor,
      highlight: getComputedStyle(row).backgroundColor,
      outline: style.outlineStyle,
    }
  })
  const count = () => page.evaluate(() => window.calls.filter((m) => m.type === 'stashCreate').length)
  const before = await count()
  await button.click()
  await checkbox('train.py').waitFor()
  assert.ok(await checkbox('train.py').isChecked())
  assert.ok(await checkbox('config.yaml').isChecked())
  assert.equal(await checkbox('untracked.txt').isChecked(), false)
  assert.equal(await count(), before)
  await checkbox('untracked.txt').press('Space')
  assert.ok(await checkbox('untracked.txt').isChecked())
  assert.equal((await appearance('untracked.txt')).outline, 'solid')
  await checkbox('untracked.txt').press('Space')
  assert.equal(await checkbox('untracked.txt').isChecked(), false)
  assert.ok(await staged.isChecked())
  assert.ok(await unstaged.isChecked())
  assert.equal(await untracked.isChecked(), false)
  await untracked.press('Space')
  assert.ok(await checkbox('untracked.txt').isChecked())
  await untracked.press('Space')
  assert.equal(await checkbox('untracked.txt').isChecked(), false)
  await unstaged.click()
  assert.equal(await checkbox('train.py').isChecked(), false)
  assert.equal(await checkbox('data.py').isChecked(), false)
  assert.ok(await checkbox('config.yaml').isChecked())
  await staged.click()
  assert.equal(await checkbox('config.yaml').isChecked(), false)
  const createStash = review.getByRole('button', { name: ui('Create Stash', '创建 Stash'), exact: true })
  assert.ok(await createStash.isDisabled())
  await page.mouse.click(4, 4)
  await review.waitFor({ state: 'detached' })
  await button.click()
  await unstaged.waitFor()
  assert.ok(await createStash.isDisabled())
  await unstaged.press('Space')
  assert.equal(await staged.isChecked(), false)
  assert.equal(await untracked.isChecked(), false)
  assert.ok(await checkbox('train.py').isChecked())
  assert.ok(await checkbox('data.py').isChecked())
  await checkbox('data.py').uncheck()
  assert.ok(await isMixed(unstaged))
  await unstaged.press('Space')
  assert.equal(await isMixed(unstaged), false)
  assert.ok(await checkbox('data.py').isChecked())
  // Leave train.py selected to verify that selecting lines narrows its scope.
  await checkbox('data.py').uncheck()
  await review.getByRole('button', { name: ui('Cancel', '取消'), exact: true }).click()
  await file('config.yaml').click({ button: 'right' })
  await page.getByRole('menuitem', { name: ui('Add to Stash List', '加入 Stash 清单') }).click()
  await file('train.py').click()
  const workingLine = page.locator('.gdiffEditor .editor.modified .view-line').filter({ hasText: 'autocast' }).first()
  await workingLine.click()
  await page.keyboard.press('Control+a')
  await workingLine.click({ button: 'right' })
  const stashLines = page.getByRole('menuitem', { name: ui('Add Lines to Stash List', '将选中行加入 Stash 清单') })
  await stashLines.focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.calls.some((m) => m.type === 'stashAdd' && m.lines?.length))
  await button.getByText(ui('Stash 2', '储藏 2'), { exact: true }).waitFor()
  assert.equal(await count(), before)
  await button.click()
  await review.getByText(ui('2 selected lines', '已选 2 行'), { exact: true }).waitFor()
  assert.ok(await checkbox('train.py').isChecked())
  assert.ok(await checkbox('config.yaml').isChecked())
  assert.equal(await checkbox('data.py').isChecked(), false)
  await checkbox('data.py').check()
  assert.ok(await isMixed(unstaged), 'A group stays mixed while a file selects only some lines')
  await checkbox('data.py').uncheck()
  const partial = await appearance('train.py')
  const full = await appearance('config.yaml')
  const unchecked = await appearance('data.py')
  assert.equal(partial.mixed, true)
  assert.equal(partial.icon, 'codicon-remove')
  assert.equal(full.mixed, false)
  assert.equal(full.icon, 'codicon-check')
  assert.equal(unchecked.icon, undefined)
  assert.equal(unchecked.size, 18)
  assert.equal(partial.fill, unchecked.fill)
  assert.equal(full.fill, unchecked.fill)
  assert.equal(partial.highlight, full.highlight)
  assert.notEqual(partial.highlight, unchecked.highlight)
  const total = review.locator('.gstashTotal')
  assert.deepEqual(await total.locator('span').allTextContents(), [
    ui('2 files selected', '已选 2 个文件'),
    ui('2 selected lines in 1 file', '1 个文件中已选 2 行'),
  ])
  const lines = review.getByRole('button', { name: ui('2 selected lines', '已选 2 行') })
  await lines.click()
  assert.equal(await lines.getAttribute('aria-expanded'), 'true')
  const patch = review.locator('.gstashPatch')
  await patch.waitFor()
  assert.deepEqual(await patch.locator('code').allTextContents(), ['before', 'after '.repeat(26).trim()])
  assert.deepEqual(await patch.locator('.gstashPatchLine > span:first-child > [aria-hidden]').allTextContents(), ['16', '17'])
  assert.ok(await patch.evaluate((el) => el.scrollWidth <= el.clientWidth))
  assert.equal((await appearance('train.py')).mixed, true)
  await review.getByLabel(ui('Stash Message (optional)', 'Stash 说明（可选）')).fill('working experiment')
  await snap('git-stash-review')
  await lines.click()
  await patch.waitFor({ state: 'hidden' })
  await page.mouse.click(4, 4)
  await review.waitFor({ state: 'detached' })
  assert.equal(await count(), before)
  await button.click()
  assert.equal(await review.getByLabel(ui('Stash Message (optional)', 'Stash 说明（可选）')).inputValue(), 'working experiment')
  await createStash.click()
  const create = await page.evaluate(() => window.calls.filter((m) => m.type === 'stashCreate').at(-1))
  await page.mouse.click(4, 4)
  assert.ok(await review.isVisible())
  assert.ok(await unstaged.isDisabled())
  assert.equal(create.note, 'working experiment')
  assert.deepEqual(create.picks.map((p) => [p.change.file, p.change.area, !!p.part]), [
    ['config.yaml', 'index', false], ['train.py', 'changes', true],
  ])
  await send({ type: 'stashCreate', request: create.request, revision: sha(3) })
  await review.waitFor({ state: 'hidden' })
  await send({ type: 'state', state: { ...state, files: [] } })
  await page.waitForFunction(() => document.querySelector('[data-command=stash]').disabled)
  await send({ type: 'state', state })
  await page.waitForFunction(() => !document.querySelector('[data-command=stash]').disabled)
}
async function checkInspector(page, ui, snap) {
  const tab = (i) => page.locator('.gdetailTabs button').nth(i).click()
  const row = (n) => page.locator('.gcommitRow').nth(n)
  const more = page.locator('.gtop').getByTitle(ui('More Git Actions', '更多 Git 操作'))
  const header = page.locator('.gdetailBar')
  const base = header.getByRole('button', { name: ui('Set Comparison Base', '设为比较基准') })
  const pinned = header.locator('.gbaseActive')
  assert.equal(await page.locator('.gtop .codicon-git-compare').count(), 0)
  assert.ok(await base.evaluate((button) => button.nextElementSibling.matches('.gdetailId')))
  const tree = (name) => page.locator('.gtreeRow').filter({ hasText: name })
  const calls = (type) => page.evaluate((type) => window.calls.filter((m) => m.type === type), type)
  const position = async (i) => {
    await more.click()
    if (i === 1) await snap('git-layout')
    await page.locator('.gposition button').nth(i).click()
    await page.locator('[data-split="' + (i ? 'timelineRight' : 'timeline') + '"]').waitFor()
  }
  await tab(0)
  assert.equal(await page.locator('.gsummary h2').innerText(), names[0])
  assert.equal((await calls('treeEntries')).length, 0)
  await row(1).click()
  await page.locator('.gsummary h2').filter({ hasText: names[1] }).waitFor()
  await snap('git-summary')
  await tab(1)
  const parent = page.locator('.gdiffFoot').getByRole('combobox', { name: ui('Parent commit', '父提交') })
  const changed = page.locator('[data-split="changedFiles"]')
  await changed.locator('.monaco-diff-editor').waitFor()
  const checkFileHeader = async () => {
    const cap = changed.locator('.gfileCap')
    const list = changed.locator('.gfileViewport > .gscroll')
    assert.equal(await list.count(), 1)
    const top = (await list.boundingBox()).y
    const actions = await changed.locator('.gfileActions').boundingBox()
    assert.ok(Math.abs(top - actions.y - actions.height) < 1, JSON.stringify({ top, actions }))
    const files = await cap.boundingBox()
    assert.equal(files.y, actions.y)
    assert.ok(Math.abs(actions.x - files.x - files.width - 1) < 0.1, 'File and diff headers meet the sash')
    assert.equal(await list.evaluate((el) => getComputedStyle(el, '::-webkit-scrollbar').width), '6px')
    return top
  }
  const firstTop = await checkFileHeader()
  // Force a classic gutter even for a short diff. Sample the actual pixels on both sides.
  const gutter = await page.addStyleTag({
    content: `
    .gfileViewport .gscroll { overflow-y: scroll }
    .gfileViewport .gscroll::-webkit-scrollbar-thumb { background: transparent !important }
    .gfileViewport { --gitactive: #295c92; --hover: #334455 }
  `,
  })
  const viewport = changed.locator('.gfileViewport')
  const selectedFile = viewport.locator('.growLine.gsel').first()
  const hoveredFile = viewport.locator('.growLine:not(.gsel)').first()
  await hoveredFile.hover()
  const edge = await viewport.boundingBox()
  const image = await viewport.screenshot()
  for (const [line, expected] of [
    [selectedFile, [41, 92, 146]],
    [hoveredFile, [51, 68, 85]],
  ]) {
    const box = await line.boundingBox()
    assert.ok(edge.width - box.width >= 5)
    const pixel = await page.evaluate(
      async ([png, y]) => {
        const img = new Image()
        img.src = 'data:image/png;base64,' + png
        await img.decode()
        const ctx = document.createElement('canvas').getContext('2d')
        ctx.drawImage(img, img.width - 2, y, 1, 1, 0, 0, 1, 1)
        return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3)
      },
      [image.toString('base64'), Math.round(box.y - edge.y + box.height / 2)],
    )
    assert.deepEqual(pixel, expected, 'Change highlight reaches the sash')
  }
  await gutter.evaluate((el) => el.remove())
  assert.equal(await parent.inputValue(), sha(2))
  assert.equal(await parent.locator('option').count(), 2)
  assert.equal(await changed.locator('.gmergeParent code').innerText(), sha(2).slice(0, 8))
  await snap('git-merge-parent')
  await parent.focus()
  await parent.selectOption(sha(3))
  await page.waitForFunction((hash) => window.calls.some((m) => m.type === 'diff' && m.base === hash), sha(3))
  assert.equal(await parent.inputValue(), sha(3))
  assert.ok(await parent.evaluate((el) => el === document.activeElement))
  assert.equal(await changed.locator('.growLine').count(), 2)
  assert.equal(await checkFileHeader(), firstTop)
  await parent.selectOption(sha(2))
  await changed.locator('.growLine').nth(2).waitFor()
  assert.equal((await calls('diff')).at(-1).base, sha(2))
  assert.equal(await checkFileHeader(), firstTop)
  await base.click()
  await page.locator('.gchooseTarget').waitFor()
  assert.deepEqual(await header.locator('code').allTextContents(), [sha(1).slice(0, 8)])
  await row(6).click()
  await changed.locator('.gdiffFoot').waitFor()
  assert.equal(await parent.count(), 0)
  assert.equal((await calls('comparisonFiles')).at(-1).base, sha(1))
  await row(3).click()
  await page.waitForFunction(
    ([base, target]) =>
      window.calls.some((m) => m.type === 'comparisonFiles' && m.base === base && m.hash === target),
    [sha(1), sha(3)],
  )
  assert.equal(await page.locator('.gpick .gbaseMark').innerText(), ui('BASE', '基准'))
  assert.equal(await pinned.locator('code').innerText(), sha(1).slice(0, 8))
  assert.equal(await header.locator('.gdetailId').innerText(), '→ ' + sha(3).slice(0, 8))
  await page.locator('.gfoot button').waitFor()
  assert.equal(await parent.count(), 0)
  await page.locator('.ginspector .monaco-diff-editor').waitFor()
  await snap('git-compare')
  for (const width of [1061, 901, 710, 660, 561, 480, 390, 1290]) {
    await page.setViewportSize({ width, height: 790 })
    assert.ok(await pinned.locator('.codicon-close').isVisible())
    for (const sel of ['.gtop', '.gdetailBar']) {
      const overflow = await page.locator(sel).evaluate((el) => el.scrollWidth - el.clientWidth)
      assert.ok(overflow <= 1, sel + ' overflow at ' + width + 'px: ' + overflow)
    }
  }
  await tab(0)
  assert.equal(await page.locator('.gsummary h2').innerText(), names[3])
  assert.equal(await page.locator('.gsummary .growLine').count(), 3)
  await tab(1)
  assert.equal(await page.locator('.ginspector .growLine').count(), 2)
  await page.locator('.gfoot button').click()
  await page.locator('.gsnapshotEditor .view-lines').first().waitFor()
  assert.equal((await calls('treePreview')).at(-1).hash, sha(3))
  assert.equal((await calls('treePreview')).at(-1).file, 'data.py')
  assert.equal((await calls('treeEntries')).length, 1)
  await tree('src').click()
  await tree('hidden.py').click()
  assert.equal((await calls('treeEntries')).at(-1).directory, 'src')
  await page.locator('.gpreviewTitle').getByText('src/hidden.py').waitFor()
  await tree('binary.bin').click()
  await page.locator('.gsnapshot .resourcesEmptyState').getByText('Binary').waitFor()
  await tree('module').click()
  await page.locator('.gsnapshot .codicon-file-submodule').waitFor()
  assert.ok(!(await calls('treePreview')).some((m) => m.file === 'module'))
  await tree('README.md').click()
  await page.waitForFunction(() =>
    window.calls.some((m) => m.type === 'treePreview' && m.file === 'README.md'),
  )
  const late = (await calls('treePreview')).at(-1)
  await tree('hidden.py').click()
  await page.locator('.gsnapshotEditor .view-lines').first().waitFor()
  await page.evaluate((m) => window.postMessage({ ...m, text: 'stale' }, '*'), late)
  await position(1)
  await page.locator('.gcompact').waitFor()
  assert.equal((await row(0).boundingBox()).height, 44)
  await page
    .locator('.gsnapshotEditor .view-lines')
    .getByText(/hidden\.py/)
    .first()
    .waitFor()
  assert.equal(await page.locator('.gtree .gsel').innerText(), 'hidden.py')
  assert.ok(await pinned.isVisible())
  assert.equal(await header.locator('.gdetailId span').count(), 0)
  await snap('git-tree-right')
  await page.locator('.gdetailBar .codicon-screen-full').click()
  await page.locator('.gtimeline').waitFor({ state: 'hidden' })
  await page.locator('.gdetailBar .codicon-screen-normal').click()
  await page.locator('.gtimeline').waitFor()
  await tree('data.py').click()
  await page.locator('.gfoot button').click()
  await page.locator('[data-split="changedRight"] .monaco-diff-editor').waitFor()
  await checkSnap(page, 'timelineRight')
  await page.setViewportSize({ width: 730, height: 790 })
  await page.locator('[data-split="timeline"]').waitFor()
  await page.setViewportSize({ width: 1290, height: 790 })
  await page.locator('[data-split="timelineRight"]').waitFor()
  await pinned.click()
  await base.click()
  await page.locator('.gchooseTarget').waitFor()
  await pinned.click()
  await base.waitFor()
  await row(1).click()
  await parent.waitFor()
  assert.equal(await parent.inputValue(), sha(2))
  assert.ok(await page.locator('[data-split="changedRight"] .gfileViewport > .gscroll').isVisible())
  assert.ok(
    await parent.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === el
    }),
  )
  await row(0).click()
  await page.locator('.gdiffFoot').waitFor()
  assert.equal(await parent.count(), 0)
  await position(0)
  await row(0).click()
  await page.locator('.ginspector .monaco-diff-editor').waitFor()
}
async function checkWorktrees(page, ui, send, snap) {
  const current = {
    ...refs.at(-1),
    current: true,
    primary: true,
    note: state.branch,
    dirty: 0,
    ahead: 2,
    behind: 1,
  }
  const other = {
    type: 'worktree',
    name: '/home/lab/loader',
    note: 'fix/loader',
    oid: sha(3),
    dirty: 2,
    conflicts: 0,
    ahead: 1,
    behind: 2,
    added: 9,
    deleted: 3,
  }
  const clean = {
    type: 'worktree',
    name: '/home/lab/ready',
    note: 'ready',
    oid: sha(6),
    dirty: 0,
    ahead: 0,
    behind: 0,
  }
  const overview = { trees: [current, other, clean], base: 'main', unmerged: [state.branch, other.note] }
  const latest = (type) => page.evaluate((type) => window.calls.filter((m) => m.type === type).at(-1), type)
  await page.evaluate((data) => {
    window.overview = data
  }, overview)
  await send({
    type: 'state',
    state: {
      ...state,
      files: [],
      refs: [...refs.slice(0, -1), { type: 'branch', name: 'ready', oid: sha(6) }, ...overview.trees],
    },
  })
  const row = page.locator('.gpendingRow')
  await row.waitFor()
  assert.equal(await page.locator('.ggraph [stroke-dasharray]').count(), 1)
  assert.equal(await page.locator('.gsubject em.branch .codicon-worktree').count(), 0)
  assert.equal(await page.locator('.gsubject em.branch .codicon-git-branch').count(), 4)
  assert.equal(await row.locator('.ghistoryDirectory').innerText(), 'loader')
  const offsets = await page.locator('.gcommitRow').evaluateAll((rows) => {
    const center = (el) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2
    return rows.flatMap((row) =>
      Array.from(
        row.querySelectorAll('.gmessage em, .ghistoryDirectory, .gworkingTitle > span:last-child, .gcounts, .gsummaryText'),
        (el) => [el.textContent, Math.abs(center(el) - center(row))],
      ),
    )
  })
  assert.ok(offsets.every(([, offset]) => offset <= 0.5), JSON.stringify(offsets))
  const linked = page.locator('[data-ref="/home/lab/loader"]')
  assert.match(await linked.innerText(), /↑1 ↓2/)
  const loader = page.locator('[data-ref="fix/loader"]')
  const main = page.locator('[data-ref="main"]')
  const beforeHover = await latest('history')
  await linked.hover()
  await page.locator('.gpendingRow.ghistoryFocus').waitFor()
  assert.ok((await linked.getAttribute('title')).includes(other.name))
  assert.equal(await page.locator('.branch.gmutedHistory').count(), 0)
  assert.equal(await page.locator('em.grefFocus').innerText(), other.note)
  assert.ok(await page.locator('.ggraph > .gmutedHistory').count())
  await loader.hover()
  await page.locator('.branch.gmutedHistory').first().waitFor()
  assert.ok((await loader.getAttribute('title')).includes(other.name))
  assert.ok((await page.locator('em.grefFocus').getAttribute('title')).includes(other.name))
  await page.locator('.growHead').hover()
  assert.equal(await page.locator('.gmutedHistory').count(), 0)
  assert.deepEqual(await latest('history'), beforeHover)
  const tips = async (...ids) => {
    await page.waitForFunction(
      (expected) =>
        JSON.stringify(window.calls.filter((x) => x.type === 'history').at(-1).filter) ===
        JSON.stringify(expected),
      ids.map(sha),
    )
    assert.equal(
      await page.locator('.gref[aria-pressed=true]').count(),
      await page.locator('.gfilterChip').count(),
    )
  }
  const ctrl = { modifiers: ['Control'] }
  const shift = { modifiers: ['Shift'] }
  await linked.click()
  await tips(3)
  assert.equal(await page.locator('.gfilterChip').getAttribute('title'), other.name)
  await linked.click()
  await tips()
  await linked.click()
  await tips(3)
  const sharedRequest = await latest('history')
  assert.equal(await page.locator('.gfilterChip .codicon-worktree').count(), 1)
  await loader.click(ctrl)
  await page.waitForFunction(() => document.querySelectorAll('.gfilterChip').length === 2)
  await tips(3)
  await linked.click()
  await row.waitFor({ state: 'detached' })
  await tips(3)
  assert.equal(await loader.getAttribute('aria-pressed'), 'true')
  assert.ok((await page.locator('.gfilterChip').getAttribute('title')).includes(other.name))
  assert.deepEqual(await latest('history'), sharedRequest)
  await page.locator('[data-ref="/home/lab/training"]').click(ctrl)
  await page.locator('[data-ref="/home/lab/ready"]').click(shift)
  await tips(3, 0, 6)
  await row.waitFor()
  assert.equal(await page.locator('.gfilterChip').count(), 4)
  await main.click(ctrl)
  await page.locator('[data-ref="origin/main"]').click(ctrl)
  await tips(3, 0, 6, 7)
  assert.equal(await page.locator('.gfilterChip').count(), 6)
  assert.equal(await page.evaluate(() => window.calls.some((x) => x.id === 'tree')), false)
  await page.locator('.gfilterItems').click({ button: 'right' })
  await page.getByRole('menuitemcheckbox', { name: ui('Worktree', '工作树'), exact: true }).click()
  const shared = page.locator('.gcommitRow').filter({ hasText: 'Merge branch main into feature/amp' }).first()
  await shared.locator('.gpairStack').first().waitFor()
  assert.equal((await latest('gitNavigation')).layout.columns.worktree, true)
  assert.equal(await shared.locator('em.branch').count(), 2)
  const branchBadge = shared.locator('em.branch').last()
  const branchName = (await branchBadge.innerText()).trim()
  await branchBadge.click({ button: 'right' })
  await page.getByRole('menuitem', { name: ui('Checkout ', '检出 ') + branchName, exact: true }).click()
  assert.equal((await latest('action')).id, 'switch')
  assert.equal((await latest('action')).ref, branchName)
  await shared.click({ button: 'right' })
  await page.getByRole('menuitem', { name: ui('Checkout Commit (Detached HEAD)', '检出提交（分离 HEAD）') }).click()
  assert.equal((await latest('action')).id, 'checkoutCommit')
  assert.equal((await latest('action')).hash, clean.oid)
  assert.equal(await shared.locator('.ghistoryDirectory').innerText(), 'ready')
  const alignment = await shared.evaluate((el) => {
    const center = (item) => item.getBoundingClientRect().top + item.getBoundingClientRect().height / 2
    const point =
      document.querySelectorAll('.ggraph g[transform]')[
        [...document.querySelectorAll('.gcommitRow')].indexOf(el)
      ]
    return [
      el.clientHeight,
      Math.abs(center(el.querySelectorAll('em.branch')[1]) - center(el.querySelector('.ghistoryDirectory'))),
      Math.abs(center(el) - center(point)),
    ]
  })
  assert.equal(alignment[0], 48)
  assert.ok(alignment[1] < 3 && alignment[2] <= 1, JSON.stringify(alignment))
  await snap('git-combined-filters')
  await send({ type: 'commitDetailsPosition', position: 'right' })
  await page.locator('.gstackedHistory').waitFor()
  await page.waitForFunction(() => document.querySelector('.gstackedHistory .gpairStack'))
  assert.equal(await shared.evaluate((el) => el.clientHeight), 69)
  assert.ok(
    await shared.evaluate((el) => {
      const label = el.querySelector('.ghistoryDirectory').getBoundingClientRect()
      const message = el.querySelector('.gmessage').getBoundingClientRect()
      return message.top >= label.bottom && message.bottom <= el.getBoundingClientRect().bottom
    }),
  )
  await snap('git-worktree-columns-right')
  await send({ type: 'commitDetailsPosition', position: 'bottom' })
  await page.locator('.gstackedHistory').waitFor({ state: 'detached' })
  await page.locator('.growHead').click({ button: 'right' })
  await page.getByRole('menuitem', { name: ui('Reset Columns', '重置列') }).click()
  await page.locator('.gpairStack').first().waitFor({ state: 'detached' })
  await main.focus()
  await page.keyboard.press('Escape')
  await tips()
  await row.waitFor()
  await row.click({ modifiers: ['Control'] })
  const preview = page.locator('.gtreePreview')
  await preview.locator('.monaco-diff-editor').waitFor()
  assert.deepEqual((await latest('diff')).worktree, { path: other.name, head: other.oid })
  assert.equal(
    await preview
      .locator('.codicon-add,.codicon-discard,.codicon-edit,.codicon-diff-added,.codicon-remove')
      .count(),
    0,
  )
  await preview.getByRole('button', { name: 'config.yaml' }).click()
  await page.waitForFunction(
    () => window.calls.filter((m) => m.type === 'diff').at(-1).change.area === 'index',
  )
  await preview.getByRole('button', { name: ui('Side by Side', '并排') }).click()
  await preview.locator('.monaco-diff-editor.side-by-side').waitFor()
  await snap('git-linked-worktrees')
  await preview.locator('.codicon-terminal').click()
  assert.equal((await latest('action')).id, 'treeTerminal')
  assert.equal((await latest('action')).ref, other.name)
  await send({ type: 'commitDetailsPosition', position: 'right' })
  await page.locator('[data-split="worktreeRight"]').waitFor()
  await linked.click({ button: 'right' })
  await page.getByRole('menuitem', { name: ui('Open Worktree', '打开工作树') }).waitFor()
  await page.getByRole('menuitem', { name: ui('Merge into Current Branch', '合并到当前分支') }).waitFor()
  const clipped = await page.locator('.resourcesMenu > button > span').evaluateAll((labels) => {
    if (!labels.length) throw Error('Worktree menu is missing')
    return labels.filter((label) => {
      const range = document.createRange()
      range.selectNodeContents(label)
      const text = range.getBoundingClientRect()
      const box = label.getBoundingClientRect()
      return text.top < box.top || text.bottom > box.bottom
    }).map((label) => label.textContent)
  })
  assert.deepEqual(clipped, [], 'Worktree menu must leave room for ascenders and descenders')
  assert.equal(
    await page.getByRole('menuitem', { name: ui('Clean Up Merged Worktree', '清理已合并的工作树') }).count(),
    0,
  )
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'detached' })
  for (const [label, text] of [
    [ui('Copy Worktree Name', '复制工作树名称'), 'loader'],
    [ui('Copy Branch Name', '复制分支名称'), other.note],
  ]) {
    await linked.click({ button: 'right' })
    await page.getByRole('menuitem', { name: label, exact: true }).click()
    assert.deepEqual(await latest('copyRefName'), { type: 'copyRefName', text })
  }
  const ready = page.locator('[data-ref="/home/lab/ready"]')
  await ready.scrollIntoViewIfNeeded()
  await ready.click({ button: 'right' })
  await page.getByRole('menuitem', { name: ui('Clean Up Merged Worktree', '清理已合并的工作树') }).waitFor()
  await page.keyboard.press('Escape')
  await send({ type: 'commitDetailsPosition', position: 'bottom' })
  await page.locator('.gtreeBase').click()
  assert.ok(await latest('pickWorktreeBase'))
  await page.getByText(ui('Worktree Branches', '工作树分支'), { exact: true }).click()
  await page.waitForFunction(
    () => window.calls.filter((m) => m.type === 'history').at(-1).filter.length === 3,
  )
  assert.deepEqual((await latest('history')).filter, [sha(0), sha(3), sha(6)])
  await page.locator('.gtreeFilters').getByText(ui('Unmerged Branches', '未合并分支')).click()
  await page.waitForFunction(
    () => window.calls.filter((m) => m.type === 'history').at(-1).filter.length === 2,
  )
  assert.deepEqual((await latest('history')).filter, [sha(0), sha(3)])
  // Wait for the filtered history to render before testing the empty refresh.
  await page.locator('.gcommitRow').first().waitFor()
  const before = await latest('history')
  await page.evaluate(() => {
    window.overview.unmerged = []
  })
  await send({ type: 'refreshWorktrees' })
  await page.locator('.gtimeline .resourcesEmptyState').getByText(ui('No matching commits', '暂无匹配提交')).waitFor()
  assert.deepEqual(await latest('history'), before)
  assert.equal(await page.locator('.gcommitRow').count(), 0)
  await page.locator('.gnav > button').click()
  await row.waitFor()
  await page.locator('.gtimeline > .gscroll').evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await page.waitForFunction(() => window.calls.filter((m) => m.type === 'history').at(-1).skip === 160)
  assert.ok(await page.evaluate(() => window.calls.every((m) => !m.hash?.startsWith('worktree:'))))
  await page.evaluate(() => {
    delete window.overview
  })
  await send({ type: 'state', state })
  await page.locator('.ginspector .monaco-diff-editor').waitFor()
}
async function checkReviews(page, send, ui, snap, kind) {
  const initial = page.viewportSize()
  const prompt = {
    type: 'gitDialog',
    id: 'approval',
    kind: 'confirm',
    title: ui('Publish to GitHub', '发布到 GitHub'),
    detail:
      'Lab-GPU · /home/lab/training\nmaya → maya/training · ' +
      ui('Private', '私有') +
      '\nfeature/amp → origin/feature/amp\n' +
      ui('Set as upstream', '设为上游'),
    buttons: [ui('Create and Push', '创建并推送')],
  }
  const box = page.locator('dialog.greview[open]')
  const last = () => page.evaluate(() => window.calls.filter((m) => m.type === 'gitDialogReply').at(-1))
  await send(prompt)
  await box.waitFor()
  assert.ok(await box.locator('.greviewCancel').evaluate((el) => el === document.activeElement))
  await page.keyboard.press('Escape')
  await box.waitFor({ state: 'detached' })
  assert.equal((await last()).id, prompt.id)
  assert.equal((await last()).choice, undefined)
  if (kind !== 'git') return
  await send({ ...prompt, id: 'publish' })
  await box.waitFor()
  await snap('git-review-publish')
  await box.locator('.primary').click()
  assert.deepEqual(await last(), { type: 'gitDialogReply', id: 'publish', choice: 0 })
  const retry = {
    ...prompt,
    id: 'retry',
    kind: 'error',
    title: ui('Authentication failed.', '身份验证失败。'),
    detail:
      "https://github.com/lab/training.git\nfeature/amp → origin/feature/amp\n\nfatal: Authentication failed for 'https://github.com/lab/training.git/'",
    buttons: [
      ui('Sign in Again', '重新登录'),
      ui('Switch Account', '切换账号'),
      ui('Show Details', '查看详情'),
    ],
  }
  await send(retry)
  const output = box.locator('pre')
  await output.waitFor()
  await send({ type: 'gitDialogClose', id: 'publish' })
  assert.equal(await output.evaluate((el) => getComputedStyle(el).fontSize), '13px')
  assert.match(await output.evaluate((el) => getComputedStyle(el).fontFamily), /^Consolas\b/)
  await output.evaluate((el) => el.style.setProperty('--vscode-editor-font-family', '"Fira Code"'))
  assert.equal(await output.evaluate((el) => getComputedStyle(el).fontFamily), '"Fira Code"')
  await snap('git-review-retry')
  await box.locator('.greviewChoices button').nth(1).click()
  assert.deepEqual(await last(), { type: 'gitDialogReply', id: 'retry', choice: 1 })
  await page.setViewportSize({ width: 320, height: 210 })
  await send({
    ...prompt,
    id: 'access',
    kind: 'access',
    detail: '<b>lab</b>\n' + '/long'.repeat(60),
    buttons: [
      ui('Only this time', '仅本次使用'),
      ui('Allow and Remember', '授权并记住'),
      ui('Ask every time', '每次询问'),
    ],
  })
  await box.waitFor()
  assert.equal(await box.locator('b').count(), 0)
  assert.ok(await box.evaluate((el) => el.scrollWidth <= el.clientWidth && el.offsetHeight <= innerHeight))
  await send({ type: 'gitDialogClose', id: 'access' })
  await box.waitFor({ state: 'detached' })
  assert.equal((await last()).id, 'retry')
  await page.setViewportSize(initial)
  const dark = await page.addStyleTag({ content: style })
  await send({
    ...prompt,
    id: 'grant',
    kind: 'access',
    title: ui('Allow push access?', '允许推送吗？'),
    detail: 'Lab-GPU · /home/lab/training\norigin · https://github.com/lab/training.git',
    buttons: [
      ui('Only this time', '仅本次使用'),
      ui('Allow and Remember', '授权并记住'),
      ui('Ask every time', '每次询问'),
    ],
  })
  await box.waitFor()
  await snap('git-review-access')
  await page.mouse.click(2, 2)
  await box.waitFor({ state: 'detached' })
  assert.equal((await last()).id, 'grant')
  assert.equal((await last()).choice, undefined)
  await dark.evaluate((el) => el.remove())
}

async function checkPush(page, send, ui, snap) {
  const main = page.locator('.gpush button').first()
  await send({ type: 'state', state: { ...state, remotes: ['origin', 'fork'], upstream: 'origin/main', ahead: '+3 -1' } })
  await page.getByText(ui('Push 3', '推送 3'), { exact: true }).waitFor()
  await page.getByRole('button', { name: ui('Push Options', '推送选项') }).press('ArrowDown')
  const menu = page.getByRole('menu')
  await menu.getByText(ui('Push to Fork…', '推送到 Fork…')).waitFor()
  await snap('git-push-menu')
  const openDestination = async () => {
    if (!await menu.isVisible()) await page.getByRole('button', { name: ui('Push Options', '推送选项') }).click()
    await menu.getByText(ui('Push to…', '推送到…'), { exact: true }).click()
  }
  const dialog = page.getByRole('dialog')
  const remote = dialog.getByLabel(ui('Remote name', 'Remote 名称'))
  const branch = dialog.getByLabel(ui('Remote branch', '远端分支'))
  const access = dialog.getByLabel(ui('Push Access', '推送授权'))
  const pushes = () => page.evaluate(() => window.calls.filter((m) => m.id === 'pushTo').length)
  const before = await pushes()
  await openDestination()
  await remote.selectOption('fork')
  await branch.fill('review/changes')
  await dialog.getByText('https://github.com/lab/fork.git', { exact: true }).waitFor()
  await access.selectOption('source-b')
  await page.mouse.click(4, 4)
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await pushes(), before)
  await openDestination()
  await dialog.getByText('https://github.com/lab/fork.git', { exact: true }).waitFor()
  assert.equal(await remote.inputValue(), 'fork')
  assert.equal(await branch.inputValue(), 'review/changes')
  assert.equal(await access.inputValue(), 'source-b')
  await dialog.getByRole('button', { name: ui('Push', '推送'), exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await page.locator('.gpush [data-progress="Preparing…"]').waitFor()
  const last = await page.evaluate(() => window.calls.filter((m) => m.type === 'action').at(-1))
  assert.equal(last.id, 'pushTo')
  assert.deepEqual(last.destination, {
    remote: 'fork',
    url: 'https://github.com/lab/fork.git',
    branch: 'review/changes',
    source: 'source-b',
    head: state.head,
    local: state.branch,
  })
  await main.getByText(ui('Stop Push', '停止推送'), { exact: true }).waitFor()
  await main.click()
  assert.deepEqual(
    await page.evaluate(() => window.calls.filter((m) => m.type === 'cancelPush').at(-1)),
    { type: 'cancelPush', request: last.request },
  )
  assert.equal(await pushes(), before + 1)
  await send({ type: 'commandProgress', phase: 'Finished', request: last.request, failed: true })
  await main.locator('.codicon-warning').waitFor()
  await send({ type: 'state', state: { ...state, upstream: '' } })
  await main.getByText(ui('Publish Branch', '发布分支')).waitFor()
  await send({
    type: 'state',
    state: { ...state, remotes: [], upstream: '', refs: state.refs.filter((x) => x.type !== 'remote') },
  })
  await main.getByText(ui('Publish to GitHub', '发布到 GitHub')).waitFor()
  await main.click()
  await dialog.waitFor()
  assert.equal(await dialog.locator('select').last().inputValue(), 'private')
  assert.equal(await dialog.locator('[name=branch]').inputValue(), state.branch)
  const track = dialog.locator('[name=track]')
  assert.ok(await track.isChecked())
  const tick = dialog.locator('.checkboxMark .codicon-check')
  assert.ok(await tick.isVisible())
  await track.press('Space')
  assert.ok(await tick.isHidden())
  await track.press('Space')
  assert.ok(await tick.isVisible())
  await dialog.locator('[name=name]').fill('resources-demo')
  const token = await page.evaluate(
    () => window.calls.filter((m) => m.type === 'publishAccounts').at(-1).request,
  )
  await send({ type: 'publishAccounts', request: token, accounts: [{ id: '14', label: 'maya' }] })
  await dialog.locator('select').first().selectOption('14')
  await dialog.locator('[name=remote]').fill('my-github')
  await page.mouse.click(4, 4)
  await dialog.waitFor({ state: 'detached' })
  await main.click()
  await dialog.waitFor()
  assert.equal(await dialog.locator('[name=name]').inputValue(), 'resources-demo')
  assert.equal(await dialog.locator('[name=remote]').inputValue(), 'my-github')
  const next = await page.evaluate(() => window.calls.filter((m) => m.type === 'publishAccounts').at(-1).request)
  await send({ type: 'publishAccounts', request: next, accounts: [{ id: '15', label: 'amy' }, { id: '14', label: 'maya' }] })
  await dialog.getByRole('option', { name: 'amy' }).waitFor({ state: 'attached' })
  assert.equal(await dialog.locator('select').first().inputValue(), '14')
  await snap('git-publish')
  await page.setViewportSize({ width: 320, height: 520 })
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await dialog.locator('select').last().selectOption('public')
  await dialog.getByRole('alert').waitFor()
  await dialog.locator('[type=submit]').click()
  await dialog.waitFor({ state: 'detached' })
  const call = await page.evaluate(() => window.calls.filter((m) => m.type === 'action').at(-1))
  assert.equal(call.id, 'publishGithub')
  assert.equal(call.form.account, '14')
  assert.equal(call.form.private, false)
  assert.equal(call.form.track, true)
  await send({ type: 'commandProgress', phase: 'Running', request: call.request })
  await page.locator('.gpush [data-progress="Running"]').waitFor()
  const cloud = await main.locator('svg').evaluate((svg) => {
    const [motion] = svg.getAnimations({ subtree: true })
    motion.pause()
    const sample = (ms) => {
      motion.currentTime = ms
      return ['path', 'circle', '.gcloudArrow'].map((s) => svg.querySelector(s).getBoundingClientRect().top)
    }
    return { duration: motion.effect.getTiming().duration, start: sample(0), mid: sample(230) }
  })
  assert.equal(cloud.duration, 460)
  assert.deepEqual(cloud.start.slice(0, 2), cloud.mid.slice(0, 2), 'Cloud and badge stay still')
  assert.equal(cloud.start[2] - cloud.mid[2], 4.5, 'Only the upload arrow moves upward')
  await send({ type: 'commandProgress', phase: 'Finished', request: call.request })
  await page.setViewportSize({ width: 1290, height: 790 })
  await send({ type: 'state', state })
}
async function checkRefOverflow(page, send, snap) {
  const extras = Array.from({ length: 10 }, (_, index) => ({
    name: 'integration/remote-git-workspace-' + index,
    type: index % 2 ? 'tag' : 'branch',
    oid: sha(0),
  }))
  const short = { name: 'v2', type: 'tag', oid: sha(0) }
  await send({ type: 'state', state: { ...state, refs: [...extras, short, ...refs] } })
  const row = page.locator('.gcommitRow').filter({ hasText: names[0] }).first()
  const subject = row.locator('.gsummaryText')
  const more = row.locator('.ghistoryBadgeCount:not([data-hidden])')
  await more.waitFor()
  const hidden = row.locator('.ghistoryBadge[data-hidden]')
  const hiddenNames = (await hidden.allTextContents()).map((name) => name.trim())
  assert.equal(await more.textContent(), '+' + hiddenNames.length)
  assert.ok(await more.evaluate((element) => element.clientWidth >= element.scrollWidth))
  assert.ok(hiddenNames.length > 2)
  await more.hover()
  assert.deepEqual((await more.getAttribute('title')).split('\n'), hiddenNames)
  assert.equal(await subject.textContent(), names[0])
  const shown = row.locator('.ghistoryBadge:not([data-hidden])')
  const expected = ['HEAD', state.branch, short.name]
  const visibleNames = async () => (await shown.allTextContents()).map((s) => s.trim())
  assert.deepEqual(await visibleNames(), expected)
  assert.ok(await row.locator('.gmessage').evaluate((line) => {
    const strip = line.querySelector('.ghistoryBadges')
    return strip.getBoundingClientRect().width <= line.clientWidth / 2
  }))
  // Extend the title without refreshing the refs to exercise resize handling.
  const longTitle = await page.addStyleTag({
    content: '.gsummaryText .ghistoryText::after { content: "' + names[0].repeat(6) + '" }',
  })
  await page.waitForFunction(() => {
    const text = document.querySelector('.gsummaryText .ghistoryText')
    return text.scrollWidth > text.clientWidth
  })
  await snap('git-ref-overflow')
  assert.deepEqual(await visibleNames(), expected)
  await longTitle.evaluate((style) => style.remove())
  await page.setViewportSize({ width: 780, height: 790 })
  await page.waitForFunction(
    (previous) => {
      const head = document.querySelector('.gcommitRow')
      return head?.querySelectorAll('.ghistoryBadge[data-hidden]').length > previous
    },
    hiddenNames.length,
  )
  assert.ok(await more.evaluate((element) => element.clientWidth >= element.scrollWidth))
  await page.setViewportSize({ width: 1290, height: 790 })
  await send({ type: 'commitDetailsPosition', position: 'right' })
  const compact = row.locator('.ghistoryMeta')
  await compact.waitFor()
  assert.equal(await compact.evaluate((element) => getComputedStyle(element).display), 'flex')
  await compact.locator('.ghistoryBadgeCount:not([data-hidden])').waitFor()
  await send({ type: 'commitDetailsPosition', position: 'bottom' })
  await subject.waitFor()
  await send({ type: 'state', state })
  await more.waitFor({ state: 'detached' })
}

async function checkHistoryLayout(page, width) {
  await page.setViewportSize({ width, height: 790 })
  const layout = await page.evaluate(() => {
    const bar = document.querySelector('.gtop')
    const head = document.querySelector('.growHead')
    const row = document.querySelector('.gcommitRow')
    const rect = (el) => el.getBoundingClientRect()
    const columns = (el) => [...el.children].filter((c) => c.offsetWidth).map((c) => rect(c).left)
    return {
      height: bar.offsetHeight,
      navigation: document.querySelector('.gnav').offsetWidth,
      names: [...bar.querySelectorAll('button > .grow')].map((el) => el.offsetWidth),
      buttons: [...bar.querySelectorAll(':scope > button, .gpush > button')]
        .map(rect)
        .map((r) => [r.left, r.right, r.top, r.height]),
      labels: [...bar.querySelectorAll('.tool span')].filter((el) => el.offsetWidth).length,
      search: rect(bar.querySelector('.gsearch input')).toJSON(),
      head: columns(head),
      row: columns(row),
      heights: [head.offsetHeight, row.offsetHeight],
      colors: [bar, head, document.body].map((el) => getComputedStyle(el).backgroundColor),
    }
  })
  const narrow = width <= 560
  assert.equal(layout.buttons.length, 13)
  assert.ok(
    layout.names.length === 2 && layout.names.every((n) => n >= 26),
    'Labels at ' + width + ' ' + layout.names,
  )
  assert.ok(layout.buttons[0][1] <= layout.buttons[1][0])
  assert.ok(layout.buttons[0][1] - layout.buttons[0][0] <= 132)
  assert.ok(layout.navigation >= Math.min(210, Math.floor(width * 0.35)))
  for (const [left, right, top, h] of layout.buttons) {
    assert.ok(
      left >= 10 && right <= width - 10 && top < 10 && h >= 25 && h <= 27,
      'Toolbar at ' + width + ' ' + JSON.stringify([left, right, top, h]),
    )
  }
  assert.equal(layout.labels, width > 900 ? 6 : 1)
  assert.equal(layout.height, narrow ? 73 : 42)
  assert.equal(layout.search.y > 30, narrow)
  assert.ok(layout.search.width >= 90)
  assert.deepEqual(layout.heights, [31, 27])
  assert.deepEqual(layout.head, layout.row)
  assert.equal(new Set(layout.colors).size, 1)
}
async function checkSnap(page, id) {
  const area = page.locator('[data-split="' + id + '"]')
  const handle = area.locator(':scope > .gdivider')
  const stacked = (await handle.getAttribute('aria-orientation')) === 'horizontal'
  const axis = stacked ? 'y' : 'x'
  const box = await area.boundingBox()
  const before = (await handle.boundingBox())[axis]
  const dragTo = async (target) => {
    const h = await handle.boundingBox()
    const x = h.x + h.width / 2,
      y = h.y + h.height / 2
    await page.mouse.move(x, y)
    assert.equal(await handle.getAttribute('title'), null)
    assert.equal(await handle.locator('button').count(), 0)
    await page.mouse.down()
    await page.mouse.move(stacked ? x : target, stacked ? target : y, { steps: 4 })
    await page.mouse.up()
  }
  for (const side of [0, 1]) {
    const edge = box[axis] + side * (stacked ? box.height : box.width)
    const direction = side ? -1 : 1
    await dragTo(edge + 4 * direction)
    const pane = area.locator(':scope > .gpane').nth(side)
    await pane.waitFor({ state: 'hidden' })
    const saved = await page.evaluate((id) => window.saved.layout[id + 'Open'], id)
    assert.ok(saved > 0 && saved < 1)
    assert.deepEqual(await page.evaluate(() => window.calls.filter((m) => m.type === 'layout').at(-1)), {
      type: 'layout',
      id,
      value: side,
      restore: saved,
    })
    await dragTo(edge + 19 * direction)
    await pane.waitFor({ state: 'visible' })
    assert.equal(await page.evaluate((id) => window.saved.layout[id], id), saved)
    assert.ok(Math.abs((await handle.boundingBox())[axis] - before) < 1)
  }
  await handle.press('Home')
  await area.locator(':scope > .gpane').first().waitFor({ state: 'hidden' })
  await handle.dblclick()
  assert.ok(Math.abs((await handle.boundingBox())[axis] - before) < 1)
}
async function main() {
  await fs.mkdir(root, { recursive: true })
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'],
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
          ({ rows, detail, state }) => {
            window.calls = []
            window.acquireVsCodeApi = () => ({
              getState: () => ({
                loc: { host: state.host, path: state.path },
                position: { hash: rows[2].oid, file: 'data.py', tab: 'Changes', scroll: 46 },
              }),
              setState: (x) => {
                window.saved = x
              },
              postMessage: (m) => {
                window.calls.push(m)
                if (m.type === 'history') window.postMessage({ ...m, rows: m.skip ? [] : rows }, '*')
                if (m.type === 'worktrees' && window.overview)
                  window.postMessage({ ...m, overview: window.overview }, '*')
                if (m.type === 'worktreeFiles')
                  window.postMessage(
                    {
                      ...m,
                      files: [
                        { file: 'train.py', kind: 'M', area: 'changes' },
                        { file: 'config.yaml', kind: 'M', area: 'index' },
                      ],
                    },
                    '*',
                  )
                if (m.type === 'detail') {
                  const row = rows.find((r) => r.oid === m.hash)
                  window.postMessage(
                    {
                      ...m,
                      detail: {
                        ...detail,
                        hash: m.hash,
                        body: row.subject,
                        parents: row.parents,
                        base: row.parents[0],
                      },
                    },
                    '*',
                  )
                }
                if (m.type === 'commitDetailsPosition') window.postMessage(m, '*')
                if (m.type === 'comparisonFiles')
                  window.postMessage({ ...m, files: detail.files.slice(1) }, '*')
                if (m.type === 'treeEntries') {
                  const blob = (name) => ({ name, type: 'blob', mode: '100644', oid: m.hash })
                  const entries = m.directory
                    ? [blob('hidden.py')]
                    : [
                        { name: 'src', type: 'tree', mode: '040000', oid: m.hash },
                        ...detail.files.map((f) => blob(f.file)),
                        blob('README.md'),
                        blob('binary.bin'),
                        { name: 'module', type: 'commit', mode: '160000', oid: m.hash },
                      ]
                  window.postMessage({ ...m, entries }, '*')
                }
                if (m.type === 'treePreview') {
                  if (m.file === 'README.md') return
                  window.postMessage(
                    {
                      ...m,
                      text: 'print("' + m.file + '")',
                      error: m.file === 'binary.bin' ? 'Binary' : undefined,
                    },
                    '*',
                  )
                }
                if (m.type === 'stashInventory') {
                  const changes = [...state.files, { file: 'untracked.txt', area: 'changes', kind: '?' }]
                  const candidates = changes.map((change) => ({ change, stamp: change.file }))
                  window.postMessage({ ...m, inventory: { head: state.head, branch: state.branch, candidates } }, '*')
                }
                if (m.type === 'pushSources') {
                  window.postMessage({
                    ...m,
                    url: 'https://github.com/lab/' + m.remote + '.git',
                    accounts: [
                      { id: 'source-a', label: 'Account A' },
                      { id: 'source-b', label: 'Account B' },
                    ],
                  }, '*')
                }
                if (m.type === 'stashAdd') {
                  const pick = { change: m.change, stamp: m.change.file }
                  if (m.pick || m.lines) pick.part = {
                    version: 'fixture-diff',
                    indices: [8, 9],
                    preview: [
                      { index: 8, line: 16, side: 'original', text: 'before' },
                      { index: 9, line: 17, side: 'modified', text: 'after '.repeat(26).trim() },
                    ],
                  }
                  window.postMessage({ ...m, head: state.head, branch: state.branch, pick }, '*')
                }
                if (m.type === 'diff') {
                  const large = m.change.file === 'data.py'
                  const original =
                    (large ? '# before\n'.repeat(300) : '') +
                    'def train(model, data):\n    model.train()\n    outputs = model(data)\n    return outputs\n' +
                    (large ? '# after\n'.repeat(420) : '')
                  const modified = original.replace(
                    '    outputs',
                    '    with torch.autocast("cuda"):\n        outputs',
                  )
                  window.postMessage({ ...m, original, modified, label: m.change.file, stashVersion: 'fixture-diff' }, '*')
                }
              },
            })
          },
          { rows, detail, state },
        )
        await hostScrollbars(page, kind)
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
          await send({ type: 'chooseProfile', loc: { host: '', path: 'D:/training' } })
          await page
            .getByRole('button', { name: ui('Switch Workspace Profile…', '切换工作区组合…') })
            .click()
          await page.getByRole('button', { name: ui('Open Repository', '打开仓库'), exact: true }).click()
          assert.deepEqual(await page.evaluate(() => window.calls.slice(-2).map((x) => x.type)), [
            'chooseProfile',
            'openRepository',
          ])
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
          await checkFoldedDiff(viewer)
          await snap('git-embedded-split')
          await page.getByRole('button', { name: ui('Inline', '行内'), exact: true }).click()
          await page.locator('.gdiffEditor .monaco-diff-editor:not(.side-by-side)').waitFor()
          await viewer.locator('.line-insert,.char-insert').first().waitFor()
          const firstFold = await checkFoldedDiff(viewer)
          await firstFold.locator('.default-control').click()
          await firstFold.waitFor({ state: 'detached' })
          assert.equal(await viewer.locator('.editor.modified .diff-hidden-lines').count(), 1)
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
              headFont: getComputedStyle(refs[0].querySelector('.gheadRef')).font,
              branchFont: getComputedStyle(refs[0].querySelector('.branch')).font,
              firstEdge: Math.min(...[...graph.querySelectorAll('path')].map((p) => p.getPointAtLength(0).y)),
            }
          })
          assert.equal(tracks.pointer, 'none')
          assert.equal(tracks.firstEdge, 13)
          assert.ok(tracks.headHeight < 27)
          assert.equal(tracks.headFont, tracks.branchFont)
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
          const fetch = page.getByRole('button', { name: ui('Fetch', '提取'), exact: true })
          const project = page.locator('.gtop > .gproject:first-child')
          assert.ok(await project.locator('.codicon-repo:first-child').isVisible())
          assert.equal(await project.locator('.codicon-chevron-down').count(), 0)
          assert.ok(await page.locator('.gbranch .codicon-chevron-down').isVisible())
          const background = (button) => button.evaluate((el) => getComputedStyle(el).backgroundColor)
          await page.mouse.move(0, 0)
          assert.equal(await background(project), 'rgba(0, 0, 0, 0)')
          assert.equal(await project.evaluate((el) => getComputedStyle(el).borderColor), 'rgba(0, 0, 0, 0)')
          await project.hover()
          const highlight = await background(project)
          await fetch.hover()
          assert.equal(highlight, await background(fetch))
          assert.notEqual(highlight, await background(project))
          assert.equal(await project.innerText(), 'training')
          assert.equal(await project.getAttribute('aria-label'), ui('Switch Repository', '切换仓库'))
          assert.ok((await project.getAttribute('title')).endsWith('Lab-GPU · /home/lab/training'))
          const pin = page.locator('.gproject + .tool')
          assert.equal(await page.locator('.gproject + .tool + .gbranch').count(), 1)
          assert.ok(await pin.locator('.codicon-pin').isVisible())
          assert.equal(await pin.getAttribute('aria-label'), ui('Pin Repository', '固定当前仓库'))
          const queryBeforePin = page.locator('.gtop .gsearch input')
          await queryBeforePin.fill('test before unpin')
          await pin.click()
          assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), { type: 'togglePin' })
          await page.evaluate(() => window.postMessage({ type: 'pinState', pinned: true }, '*'))
          await pin.locator('.codicon-pinned').waitFor()
          assert.equal(await pin.getAttribute('aria-label'), ui('Follow Repository Selection', '跟随侧栏仓库选择'))
          await pin.click()
          assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), { type: 'togglePin' })
          await page.evaluate(() => window.postMessage({ type: 'pinState', pinned: false }, '*'))
          await pin.locator('.codicon-pin').waitFor()
          assert.equal(await queryBeforePin.inputValue(), 'test before unpin')
          await queryBeforePin.fill('')
          await project.click()
          assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), { type: 'switchRepository' })
          await fetch.hover()
          assert.equal(await fetch.evaluate((el) => el.title), '')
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
          await checkRefOverflow(page, send, snap)
          await checkScrollbars(page, '.gscroll, .growHead', '.gtimeline > .gscroll')
          await checkNavigation(page, send, ui)
          const light = await page.addStyleTag({
            content:
              'body{background:white;--vscode-editor-background:white;--vscode-sideBar-background:#f8f8f8;--vscode-foreground:#333;--vscode-panel-border:#ddd;--vscode-input-background:white;--vscode-input-border:#ccc;--vscode-dropdown-background:white}',
          })
          await checkHistoryLayout(page, 1290)
          const reviewTheme = await page.addStyleTag({
            content: 'body{--vscode-errorForeground:#c42b1c;--vscode-widget-shadow:#0003}',
          })
          await checkReviews(page, send, ui, snap, kind)
          await reviewTheme.evaluate((el) => el.remove())
          await checkPush(page, send, ui, snap)
          await checkMenus(page, ui, snap)
          await checkSelection(page, language)
          assert.equal(
            await page.locator('.gnav').evaluate((el) => getComputedStyle(el).backgroundColor),
            'rgb(248, 248, 248)',
          )
          await light.evaluate((el) => el.remove())
          const contrast = await page.addStyleTag({
            content: 'body{--vscode-font-size:15px;--vscode-contrastBorder:#fff}',
          })
          await checkHistoryLayout(page, 810)
          assert.equal(
            await page.locator('.growHead').evaluate((el) => getComputedStyle(el).borderBottomColor),
            'rgb(255, 255, 255)',
          )
          assert.equal(await page.locator('.gnav').evaluate((el) => getComputedStyle(el).fontSize), '15px')
          await contrast.evaluate((el) => el.remove())
          const longBranch = 'feature/a-long-branch-name-in-a-split-editor'
          await send({
            type: 'state',
            state: {
              ...state,
              path: '/home/lab/training-with-a-very-long-name',
              branch: longBranch,
              ahead: '+1 -0',
            },
          })
          await page.locator('.gbranch').getByText(longBranch).waitFor()
          for (const width of [1290, 901, 810, 730, 561, 480, 441, 390, 320, 610])
            await checkHistoryLayout(page, width)
          await page.mouse.move(0, 0)
          await fetch.hover()
          assert.equal(await fetch.evaluate((el) => el.title), ui('Fetch', '提取'))
          assert.ok((await page.locator('.gtop').boundingBox()).height < 50)
          await snap('git-beside')
          await send({ type: 'state', state })
          await page.setViewportSize({ width: 1290, height: 790 })
          const split = await page.locator('.gdivider').first().boundingBox()
          assert.equal(split.width, 1, 'The navigation sash leaves only the divider line')
          // The pointer can still grab the sash from either adjacent pane.
          await page.mouse.move(split.x + 2, split.y + 42)
          await page.mouse.down()
          await page.mouse.move(split.x + 55, split.y + 40)
          await page.mouse.up()
          assert.ok(await page.evaluate(() => window.saved.layout.navigation > 0.25))
          await checkSnap(page, 'navigation')
          await checkSnap(page, 'timeline')
          await viewer.waitFor()
          const firstCommit = page.locator('.gcommitRow').first()
          assert.equal(await firstCommit.getAttribute('title'), null)
          assert.equal(await firstCommit.locator('code').getAttribute('title'), rows[0].oid)
          const branch = page.locator('[data-section="branch"] .gref').first()
          await branch.hover()
          assert.ok(
            (await branch.getAttribute('title')).includes(
              ui('Not checked out in any worktree', '未在任何工作树中检出'),
            ),
          )
          await page
            .locator('.gcommitRow')
            .nth(1)
            .click({ modifiers: ['Control'] })
          await page.locator('.gbaseActive').waitFor()
          assert.equal(await page.locator('.gbaseActive code').innerText(), sha(1).slice(0, 8))
          await page.locator('.gbaseActive').click()
          await checkInspector(page, ui, snap)
          await checkWorktrees(page, ui, send, snap)
          await checkToolbarMotion(page, ui, send)
          await page.getByText(ui('Working Tree Changes', '工作区更改')).click()
          await checkCommitButton(page, ui, send, snap)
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
          await checkStashReview(page, ui, send, snap)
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
          await page.locator('.gsearch input').fill('old-repo-only')
          const next = { host: '', path: 'D:\\Code\\Inkfront' }
          await send({ type: 'repositoryChanged', loc: next })
          await page.waitForFunction(() => window.calls.filter((m) => m.type === 'ready').length === 2)
          await send({ type: 'state', state: { ...state, ...next, branch: 'main' } })
          await project.getByText('Inkfront').waitFor()
          assert.equal(await page.locator('.gsearch input').inputValue(), '')
          assert.equal(await page.locator('.gbranch .grow').innerText(), 'main')
          assert.equal(await page.locator('.gcommit textarea').count(), 0)
          assert.deepEqual(await page.evaluate(() => window.saved.loc), next)
          await send({ type: 'offline', loc })
          await page.getByText(ui('Connect to Server', '连接服务器')).waitFor()
          await page.getByText(ui('Switch Repository', '切换仓库')).click()
          assert.ok(
            await page.evaluate(() => window.calls.filter((m) => m.type === 'switchRepository').length === 2),
          )
          assert.equal(await terminal.count(), 0)
          assert.ok(await page.evaluate(() => !window.calls.some((m) => m.type === 'connect')))
          await send({ type: 'unavailable', loc, message: 'Missing checkout' })
          await page.getByText('Missing checkout').waitFor()
          await page.getByRole('button', { name: ui('Close', '关闭'), exact: true }).click()
          assert.equal(await page.evaluate(() => window.calls.at(-1).type), 'closeTab')
          await send({ type: 'repositoryChanged', loc })
          await page.waitForFunction(() => window.calls.filter((m) => m.type === 'ready').length === 3)
          await send({ type: 'restoreNavigation', loc })
          await send({ type: 'state', state })
          await page.waitForFunction(
            (hash) =>
              window.calls.some((m) => m.type === 'diff' && m.hash === hash && m.change.file === 'data.py') &&
              window.saved.position?.hash === hash &&
              window.saved.position.file === 'data.py',
            rows[2].oid,
          )
          await page.locator('.gdetailTabs button').first().click()
          await page.waitForFunction(() => window.saved.position?.tab === 'Commit')
        } else if (kind === 'gitActivity') {
          const clear = page.getByRole('button', {
            name: ui('Clear completed activities in this view', '清除当前筛选下已结束的活动'),
          })
          await clear.waitFor()
          assert.ok(await clear.isDisabled())
          const empty = page.locator('.gactivityEmpty').last()
          const centered = async () => {
            const pane = await empty.boundingBox()
            const glyph = await empty.locator('.codicon').boundingBox()
            const label = await empty.locator('span').boundingBox()
            assert.ok(Math.abs(glyph.x + glyph.width / 2 - (pane.x + pane.width / 2)) < 1)
            assert.ok(Math.abs((glyph.y + label.y + label.height) / 2 - (pane.y + pane.height / 2)) < 1)
            assert.ok(
              Math.abs(pane.height - (await page.locator('[data-split="activity"]').boundingBox()).height) <
                1,
            )
          }
          await centered()
          await snap('git-activity-empty')
          await page.setViewportSize({ width: 550, height: 220 })
          await centered()
          await page.setViewportSize({ width: 1290, height: 480 })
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
            background: id === 0 || id === 3,
            source: id === 4 ? 'browse' : id === 0 || id === 3 ? 'background' : 'user',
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
          const tabs = page.locator('.gtabs button')
          assert.equal(await tabs.count(), 3)
          await tabs.nth(1).click()
          assert.deepEqual(await page.locator('.gjob b').allTextContents(), ['Pull origin', 'Commit'])
          await tabs.nth(2).click()
          assert.equal(await page.locator('.gjob').count(), 3)
          await page
            .locator('.gjob')
            .filter({ hasText: ui('Read Commit History', '读取提交历史') })
            .getByText(ui('View Read', '浏览读取'))
            .waitFor()
          // Old installations used a fraction just under 1 to hide the second pane.
          await send({ type: 'layout', layout: { activity: 0.996, activityOpen: 0.41 } })
          const divider = page.locator('[data-split="activity"] > .gdivider')
          await page.locator('.gmeta').waitFor({ state: 'hidden' })
          await divider.press('Enter')
          await page.locator('.gmeta').waitFor()
          assert.equal(await divider.getAttribute('aria-valuenow'), '41')
          const other = { ...tasks[3], id: 5, host: 'other' }
          await send({ type: 'activities', tasks: [...tasks, other] })
          const selectors = page.locator('.gactivityBar select')
          await selectors.first().selectOption('other')
          await selectors.last().selectOption({ index: 1 })
          await clear.click()
          const cleared = () =>
            page.evaluate(() => window.calls.filter((x) => x.type === 'clearActivities').at(-1).ids)
          assert.deepEqual(await cleared(), [5])
          await send({ type: 'activities', tasks })
          await page.locator('.gwarn').waitFor()
          assert.equal(await selectors.first().inputValue(), '')
          assert.equal(await selectors.last().inputValue(), '')
          await clear.click()
          assert.deepEqual(await cleared(), [3, 4])
          await send({ type: 'activities', tasks: tasks.slice(0, 3) })
          await page.locator('.gjob').nth(1).waitFor({ state: 'detached' })
          assert.ok(await clear.isDisabled())
          await send({ type: 'activities', tasks: [] })
          await empty.waitFor()
          await centered()
        } else {
          const data = {
            sources: [
              { type: 'github', name: 'maya', id: 'github-maya', accountId: '110' },
              { type: 'gcm', name: 'lab', id: 'gcm-lab' },
              { type: 'token', id: 'account-example', name: 'lab' },
            ],
            defaults: { global: 'auto', hosts: { local: '', 'Lab-GPU': 'server' }, repos: { repo: '' } },
            repos: [
              {
                ...state,
                key: 'repo',
                workspace: true,
                nativeFetch: true,
                access: { origin: { fetch: 'lab', push: 'Git Credential Manager' } },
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
          }
          const show = (payload) => send({ type: 'accounts', data: payload })
          const tabs = page.getByRole('tab')
          const server = page.getByRole('combobox', { name: ui('Server', '服务器'), exact: true })
          const fits = async (width) => {
            await page.setViewportSize({ width, height: 728 })
            const overflow = await page
              .locator('.gaccounts')
              .evaluate((el) =>
                [
                  el,
                  ...el.querySelectorAll(
                    'button, .access-location, .access-source, .access-remote, .access-grant',
                  ),
                ]
                  .filter((x) => x.scrollWidth > x.clientWidth + 1)
                  .map((x) => x.className || x.textContent),
              )
            assert.deepEqual(overflow, [], 'horizontal overflow at ' + width + 'px ' + overflow)
          }
          await page.addStyleTag({
            content:
              'body{--vscode-font-family:"Segoe UI","Microsoft YaHei",sans-serif;--vscode-font-size:13px}',
          })
          await show({ ...data, sources: [], repos: [], bindings: [] })
          await page.getByText(ui('No open repositories', '尚未打开仓库')).waitFor()
          assert.equal(await page.locator('.access-source').count(), 0)
          assert.equal(
            await page.evaluate(() => window.calls.some((m) => m.type === 'discoverAccounts')),
            false,
          )
          await fits(956)
          const light = await page.addStyleTag({
            content:
              'body{--vscode-foreground:#3b3b3b;--vscode-editor-background:white;background:white;--vscode-panel-border:#ddd;--vscode-dropdown-background:white;--vscode-dropdown-foreground:#3b3b3b;--vscode-sideBar-background:#eee;--vscode-editorWarning-foreground:#be8900;--vscode-button-background:#005fb8;--vscode-textLink-foreground:#005fb8}',
          })
          await snap('git-accounts-empty')
          const addAccount = page.getByRole('button', { name: ui('Add Account', '添加账号'), exact: true })
          assert.equal(await addAccount.locator('.codicon-add').count(), 0)
          await addAccount.click()
          await page.waitForFunction(() => window.calls.some((m) => m.type === 'discoverAccounts'))
          await send({
            type: 'accountDiscovery',
            request: 1,
            discovery: {
              github: [{ id: '110', label: 'maya' }],
              gcm: ['lab'],
              agent: 0,
            },
          })
          await page.getByText(ui('No SSH keys loaded', '未加载 SSH 密钥')).waitFor()
          assert.equal(await page.locator('.access-source').count(), 4)
          await snap('git-accounts-add')
          for (const width of [600, 416, 320, 956]) await fits(width)
          await page.locator('.access-source').first().getByRole('button').click()
          await page.waitForFunction(() =>
            window.calls.some(
              (m) => m.type === 'addAccount' && m.provider === 'github' && m.account === '110',
            ),
          )
          await send({ type: 'accountAdded' })
          await light.evaluate((el) => el.remove())
          await show(data)
          await page.getByText(ui('Push Access', '推送授权')).waitFor()
          const typography = await page.locator('.access-page').evaluate((el) => {
            const font = (x) => getComputedStyle(x).fontSize
            return {
              body: font(el),
              title: font(el.querySelector('h1')),
              section: font(el.querySelector('h2')),
              note: font(el.querySelector('small')),
              controls: [...new Set([...el.querySelectorAll('button,select')].map(font))],
            }
          })
          assert.deepEqual(typography.controls, [typography.body])
          assert.ok(
            parseFloat(typography.title) > parseFloat(typography.section) &&
              parseFloat(typography.body) > parseFloat(typography.note),
          )
          await snap('git-accounts')
          assert.equal(await page.locator('.linked-source').count(), 3)
          assert.equal(await page.locator('.linked-source :is(.codicon-arrow-up,.codicon-arrow-down)').count(), 0)
          await page.getByRole('slider').first().press('ArrowDown')
          await page.waitForFunction(() =>
            window.calls.some(
              (m) => m.type === 'moveAccount' && m.id === 'github-maya' && m.to === 'gcm-lab',
            ),
          )
          await page.locator('.linked-source').last().dragTo(page.locator('.linked-source').first())
          await page.waitForFunction(() =>
            window.calls.some(
              (m) => m.type === 'moveAccount' && m.id === 'account-example' && m.to === 'github-maya',
            ),
          )
          await page.locator('select:has(option[value="auto"])').first().selectOption('local')
          await page.waitForFunction(() =>
            window.calls.some((x) => x.type === 'policy' && x.target === 'global' && x.value === 'local'),
          )
          await server.selectOption('Lab-GPU')
          await page.locator('.access-host select').selectOption('auto')
          await page.waitForFunction(() =>
            window.calls.some(
              (x) => x.type === 'policy' && x.target === 'hosts' && x.key === 'Lab-GPU' && x.value === 'auto',
            ),
          )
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
            window.calls.some((x) => x.type === 'select' && x.remote === 'origin' && !x.push),
          )
          await tabs.first().press('ArrowRight')
          const revoke = page.getByText(ui('Revoke Access', '撤销授权'))
          await revoke.waitFor()
          assert.equal(await server.inputValue(), 'Lab-GPU')
          await snap('git-permissions')
          await revoke.click()
          await page.waitForFunction(() =>
            window.calls.some((x) => x.type === 'revoke' && x.scope === 'demo'),
          )
          await server.selectOption('local')
          await page.getByText(ui('No saved permissions', '暂无已保存的授权')).waitFor()
          await tabs.last().press('Home')
          await page.getByText(ui('No open repositories', '尚未打开仓库')).waitFor()
          await server.selectOption('')
          const long = 'worktree-'.repeat(12)
          await show({
            ...data,
            repos: [{ ...data.repos[0], path: '/root/' + long, identity: long + '@example.invalid' }],
            bindings: [{ ...data.bindings[0], url: 'https://example.invalid/' + long }],
          })
          await page.getByText('/root/' + long, { exact: true }).waitFor()
          await page.addStyleTag({
            content:
              'body{--vscode-font-size:15px;--vscode-contrastBorder:#fff;--vscode-contrastActiveBorder:#f38518}',
          })
          for (const width of [960, 740, 600, 416, 320]) await fits(width)
          await tabs.last().click()
          await revoke.waitFor()
          await fits(320)
        }
        if (kind !== 'git') await checkReviews(page, send, ui, snap, kind)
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
