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

exports.checkScrollbars = async (page, selector) => {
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
}
