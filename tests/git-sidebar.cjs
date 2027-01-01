const fs = require('node:fs/promises')
const path = require('node:path')
const { chromium } = require('playwright-core')

// Connect only to the workbench started by the isolated host test.
exports.withSidebar = async (action) => {
  const file = path.join(process.env.RESOURCES_TEST_PROFILE, 'DevToolsActivePort')
  const port = (await fs.readFile(file, 'utf8')).split(/\r?\n/)[0]
  const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port)
  try {
    const page = browser
      .contexts()[0]
      .pages()
      .find((p) => p.url().includes('workbench.html'))
    await action(page.locator('[id="workbench.parts.sidebar"]'))
  } finally {
    await browser.close()
  }
}
