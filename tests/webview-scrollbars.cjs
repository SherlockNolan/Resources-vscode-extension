const assert = require('node:assert/strict')

// Model the host layer that VS Code prepends to the webview. In Chromium a
// non-auto value on a pane bypasses the host's themed scrollbar pseudo-elements.
exports.hostScrollbars = async (page, kind) => {
  if (kind !== 'files' && kind !== 'git') {
    // Keep the Playwright headless default in unrelated layout tests.
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setScrollbarsHidden', { hidden: true })
    return
  }
  await page.addStyleTag({
    content: `@layer vscode-default {
      html { scrollbar-color: #80808080 white; }
      ::-webkit-scrollbar { width: 10px; height: 10px; }
      ::-webkit-scrollbar-thumb { background: var(--vscode-scrollbarSlider-background, #80808080); }
    }`,
  })
}

exports.checkScrollbars = async (page, selector, target) => {
  const panes = await page.locator(selector).evaluateAll((elements) =>
    elements.map((el) => {
      const css = getComputedStyle(el)
      return [el.className, css.scrollbarColor, css.scrollbarWidth, el.offsetWidth - el.clientWidth]
    }),
  )
  assert.ok(
    panes.some((pane) => pane[3] === 10),
    'Expected a visible 10px webview scrollbar',
  )
  for (const [name, color, width] of panes) {
    assert.equal(color, 'auto', name)
    assert.equal(width, 'auto', name)
  }
  const pane = page.locator(target)
  const thumb = () => pane.evaluate((el) => getComputedStyle(el).getPropertyValue('--resources-thumb'))
  const hidden = 'rgba(0, 0, 0, 0)'
  const width = await pane.evaluate((el) => el.clientWidth)
  await pane.hover()
  const visible = await thumb()
  assert.ok(visible && visible !== hidden, 'Hover reveals the thumb')
  await page.mouse.move(1, 1)
  // Sample the transition directly so a slow CI frame cannot skip the midpoint.
  const midway = await pane.evaluate((el) => {
    const fade = el.getAnimations().find((a) => a.transitionProperty === '--resources-thumb')
    if (!fade) return null
    const { delay, duration } = fade.effect.getTiming()
    fade.currentTime = delay + duration / 2
    const color = getComputedStyle(el).getPropertyValue('--resources-thumb')
    fade.finish()
    return color
  })
  assert.ok(midway && midway !== hidden && midway !== visible, 'Pointer exit fades the thumb')
  assert.equal(await thumb(), hidden)
  assert.equal(await pane.evaluate((el) => el.clientWidth), width, 'Fading does not resize the pane')
  await page.evaluate(() => document.body.classList.add('vscode-reduce-motion'))
  await pane.hover()
  assert.equal(await thumb(), visible)
  await page.mouse.move(1, 1)
  assert.equal(await thumb(), hidden, 'Reduced motion hides immediately')
  await pane.dispatchEvent('scroll', { bubbles: false })
  assert.equal(await thumb(), visible, 'Scrolling without hovering reveals the thumb')
  const others = await page
    .locator(selector)
    .evaluateAll(
      (elements, target) =>
        elements
          .filter((el) => !el.matches(target))
          .map((el) => getComputedStyle(el).getPropertyValue('--resources-thumb')),
      target,
    )
  assert.ok(
    others.every((color) => color === hidden),
    'Other panes stay hidden',
  )
  await pane.dispatchEvent('scrollend', { bubbles: false })
  assert.equal(await thumb(), hidden)
  await page.evaluate(() => document.body.classList.remove('vscode-reduce-motion'))
}
