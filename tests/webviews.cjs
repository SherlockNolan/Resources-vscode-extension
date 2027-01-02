const { chromium } = require('playwright-core')
const { checkFileNavigation, checkMarquee, checkMarqueeScroll } = require('./file-browser-ui.cjs')
const { hostScrollbars, checkScrollbars } = require('./webview-scrollbars.cjs')
const path = require('node:path')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const target = path.resolve('.test-output')
const hosts = [
  { host: 'demo-1', status: 'Connected', home: '/home/demo', monitoring: true },
  { host: 'demo-2', status: 'Not Connected' },
]
const colors = {
  foreground: '#ccc',
  descriptionForeground: '#aaa',
  'editor-background': '#1f1f1f',
  'panel-border': '#343434',
  'charts-orange': '#d18616',
  'quickInput-background': '#282828',
  'dropdown-background': '#292929',
  'input-background': '#303030',
  'checkbox-background': '#313131',
  'checkbox-foreground': '#ccc',
  'checkbox-border': '#454545',
  'menu-background': '#252525',
  'list-activeSelectionBackground': '#04395e',
  'toolbar-hoverBackground': '#383838',
  'panelTitle-activeBorder': '#0078d4',
  focusBorder: '#007acc',
  'button-background': '#0078d4',
  'button-foreground': '#fff',
  'textLink-foreground': '#4daafc',
  'sideBar-background': '#181818',
  'font-family': 'Segoe UI',
  'inputOption-activeBackground': '#264f78',
}
const styles =
  'body{background:#1f1f1f;font-size:13px;' +
  Object.entries(colors)
    .map(([k, v]) => '--vscode-' + k + ':' + v)
    .join(';') +
  '}'
const english = process.argv.includes('--english')
const label = (en, zh) => (english ? en : zh)
async function test() {
  await fs.mkdir(target, { recursive: true })
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'],
  })
  const errors = []
  try {
    for (const kind of [
      'searchPage',
      'searchSidebar',
      'followLog',
      'profiles',
      'quickStart',
      'files',
      'monitor',
    ]) {
      const page = await browser.newPage({ viewport: { width: kind === 'files' ? 1040 : 1120, height: 690 } })
      page.on('pageerror', (error) => errors.push(error.message))
      await page.setContent(
        '<html lang="' +
          (english ? 'en' : 'zh-CN') +
          '"><head><style>' +
          styles +
          '</style></head><body data-view="' +
          kind +
          '"><div id="root"></div></body></html>',
      )
      await page.evaluate(() => {
        window.calls = []
        window.acquireVsCodeApi = () => ({
          getState: () => ({}),
          setState: () => {},
          postMessage: (m) => window.calls.push(m),
        })
      })
      await hostScrollbars(page, kind)
      await page.addStyleTag({ path: 'dist/view.css' })
      await page.addScriptTag({ path: 'dist/view.js' })
      await page.waitForFunction(() => window.calls.some((m) => m.type === 'ready'))
      const send = (m) => page.evaluate((m) => window.postMessage(m, '*'), m)
      const snap = async (name) => {
        await page.evaluate(() => document.fonts.ready)
        await page.screenshot({ path: path.join(target, name + (english ? '-en' : '') + '.png') })
      }
      if (kind === 'followLog') {
        await send({ type: 'source', text: 'train.log' })
        await send({ type: 'append', text: 'one\ntwo\nthree', limit: 2 })
        await page.getByText('two', { exact: false }).waitFor()
        assert.equal(await page.locator('pre').innerText(), 'two\nthree')
        await page.locator('.codicon-debug-pause').click()
        await page.waitForFunction(() => window.calls.some((e) => e.type === 'pause' && e.paused))
        await page.locator('.codicon-clear-all').click()
        assert.equal(await page.locator('pre').innerText(), '')
        await page.close()
        continue
      }
      if (kind === 'searchPage' || kind === 'searchSidebar') {
        const side = kind === 'searchSidebar'
        if (side) await page.setViewportSize({ width: 310, height: 650 })
        await send({
          type: 'scopes',
          scope: 'workspace',
          profile: 'Research',
          roots: [
            { host: '', path: 'D:/Projects', id: 'local', online: true },
            { host: 'gpu-01', path: '/data/training', id: 'remote', online: true },
            { host: 'gpu-02', path: '/srv', id: 'offline', online: false },
          ],
        })
        const scope = page.locator('.rs-scopeTools .resourceScope')
        await scope.waitFor()
        assert.equal(await scope.evaluate((el) => getComputedStyle(el).borderLeftWidth), '0px')
        const tabs = page.getByRole('tab')
        assert.equal(await tabs.first().getAttribute('aria-selected'), 'true')
        const tabWidths = () => tabs.evaluateAll((items) => items.map((el) => el.offsetWidth))
        const widths = await tabWidths()
        await tabs.last().click()
        assert.deepEqual(await tabWidths(), widths)
        await tabs.last().evaluate((el) => {
          const style = getComputedStyle(el)
          const line = getComputedStyle(el, '::after')
          if (
            style.borderLeftWidth !== '0px' ||
            style.outlineStyle !== 'none' ||
            style.backgroundColor !== 'rgba(0, 0, 0, 0)' ||
            line.borderBottomWidth !== '1px' ||
            line.borderBottomColor !== 'rgb(0, 120, 212)'
          ) throw Error('The selected search tab should only have a theme underline')
        })
        assert.equal(await page.locator('.rs-replace').count(), 0)
        await tabs.last().press('ArrowLeft')
        assert.equal(await tabs.first().getAttribute('aria-selected'), 'true')
        assert.ok(await tabs.first().evaluate((el) => el.matches(':focus-visible')))
        await page.locator('.rs-replace').click()
        assert.equal(await page.locator('#rs-replacement .codicon-replace-all').count(), 1)
        await page.locator('.rs-dots').click()
        await page.locator('#rs-patterns .codicon-edit-code').click()
        await page.locator('#rs-patterns .codicon-book').click()
        assert.equal(await page.locator('#rs-patterns .active .codicon-edit-code').count(), 0)
        await page.locator('#rs-patterns .codicon-book').click()
        assert.equal(await page.locator('#rs-patterns .active .codicon-exclude').count(), 1)
        await page.locator('.rs-dots').click()
        await scope.click()
        await page.locator('.resourceDropdownMenu [role=menuitemradio]').last().click()
        assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), { type: 'scope', scope: 'custom' })
        const roots = [
          { host: '', path: 'D:/Projects', id: 'local', online: true },
          { host: 'gpu-01', path: '/data/training', id: 'remote', online: true },
          { host: 'gpu-02', path: '/srv', id: 'offline', online: false },
        ]
        await send({ type: 'scopes', scope: 'custom', roots, ids: roots.map((r) => r.id) })
        await page.locator('.rs-disclosure').hover()
        const add = page.locator('.rs-scopeTools > .tool')
        const getButtonStyle = () => add.evaluate((el) => getComputedStyle(el).backgroundColor)
        assert.equal(await getButtonStyle(), 'rgba(0, 0, 0, 0)')
        const position = await scope.boundingBox()
        await add.hover()
        assert.equal(await getButtonStyle(), 'rgb(56, 56, 56)')
        assert.deepEqual(await scope.boundingBox(), position)
        await add.click()
        assert.equal(await page.evaluate(() => window.calls.at(-1).type), 'addFolders')
        await page.locator('.rs-folder').last().hover()
        await page.locator('.rs-folder .codicon-close').last().click()
        assert.equal(await page.evaluate(() => window.calls.at(-1).id), 'offline')
        await page.locator('.rs-host label').last().click()
        assert.deepEqual(await page.evaluate(() => window.calls.at(-1).ids), ['local', 'remote'])
        const input = page.locator('.rs-run input').first()
        await input.press('Alt+r')
        await input.fill('[')
        assert.equal(await input.getAttribute('aria-invalid'), 'true')
        await input.press('Alt+r')
        assert.equal(await input.getAttribute('aria-invalid'), 'false')
        await input.fill('learning')
        await page.locator('.rs-run .codicon-case-sensitive').click()
        await page.locator('header [aria-haspopup=menu]').click()
        await page.locator('.resourcesMenu [role=menuitem]').first().click()
        const savedQuery = await page.evaluate(() => window.calls.at(-1))
        assert.equal(savedQuery.type, 'saveSearch')
        assert.ok(savedQuery.q.caseSensitive)
        assert.deepEqual(savedQuery.ids, ['local', 'remote'])
        assert.equal(await page.evaluate(() => window.calls.some((m) => m.type === 'run')), false)
        await input.press('Enter')
        const sent = await page.evaluate(() => window.calls.find((m) => m.type === 'run'))
        assert.deepEqual(sent.ids, ['local', 'remote'])
        assert.ok(sent.q.content && sent.q.caseSensitive)
        await send({ type: 'begin' })
        await send({
          type: 'rows',
          id: 'remote',
          rows: [
            {
              index: 0,
              label: 'learning.py',
              path: 'src/learning.py',
              line: 18,
              excerpt: 'def trainer(config):',
            },
          ],
        })
        await send({ type: 'partial', id: 'local', reason: 'datasets' })
        await page.locator('.rs-hit code').waitFor()
        await page.locator('.rs-warning').waitFor()
        await snap(kind)
        await page.locator('.rs-hit>button').first().click()
        await page.locator('header .codicon-debug-stop').click()
        assert.ok(
          await page.evaluate(
            () =>
              window.calls.some((x) => x.type === 'hit' && x.index === 0) &&
              window.calls.some((x) => x.type === 'cancel'),
          ),
        )
        await send({ type: 'finished' })
        await page.locator('#rs-replacement input').fill('test')
        await page.locator('#rs-replacement .codicon-replace-all').click()
        assert.equal(await page.evaluate(() => window.calls.at(-1).type), 'replace')
        if (!side) {
          await page.locator('article .codicon-open-preview').click()
          await page.locator('.rs-reader').waitFor()
          await send({ type: 'preview', index: 0, start: 17, lines: ['def trainer(config):'] })
          await page.locator('.rs-reader .selected').waitFor()
        }
        if (side) {
          await page.locator('.codicon-open-preview').click()
          assert.equal(
            await page.evaluate(() => window.calls.find((m) => m.type === 'openPage').q.text),
            'learning',
          )
        }
        assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth))
        await page.close()
        continue
      }
      if (kind === 'profiles') {
        const loc = (host, path, name) => ({ host, path, name, key: host + path })
        const roots = [
          loc('GPU-01', '/home/maya/training', 'training'),
          loc('GPU-02', '/data/benchmarks', 'benchmarks'),
          loc('', 'D:/Projects/analysis', 'analysis'),
        ]
        const base = {
          id: 'default',
          name: label('Default', '默认'),
          roots: [],
          repositories: [],
          order: 'manual',
          field: 'name',
          prefix: false,
          grouped: false,
          descending: false,
        }
        const training = {
          ...base,
          id: 'train',
          name: 'Training',
          roots,
          repositories: [roots[0], loc('', 'D:/Projects/evaluation', 'evaluation')],
        }
        const state = {
          type: 'profiles',
          last: 'default',
          opened: 'default',
          profiles: [base, training, { ...base, name: 'Resources', id: 'dev' }],
        }
        const reset = async (overrides = {}) => {
          await send({ ...state, ...overrides })
          await page.locator('main[aria-busy=false]').waitFor()
        }
        const latest = () => page.evaluate(() => window.calls.at(-1))
        await reset()
        await page.getByRole('button', { name: 'Training' }).click()
        await page.locator('h1').getByText('Training').waitFor()
        assert.equal((await latest()).type, 'ready')
        await snap('profiles')
        const folders = page.locator('[aria-controls="roots"]')
        const repos = page.locator('[aria-controls="repositories"]')
        const waitFolded = (id) =>
          page.waitForFunction((id) => {
            const panel = document.getElementById(id)
            return panel.inert && panel.offsetHeight === 0
          }, id)
        assert.equal(await folders.getAttribute('aria-expanded'), 'true')
        await folders.click()
        await waitFolded('roots')
        assert.deepEqual(await latest(), { type: 'collapse', id: 'train', section: 'roots', collapsed: true })
        assert.equal(await folders.locator('.pmCount').innerText(), '3')
        assert.ok(await page.locator('#repositories li').first().isVisible())
        await page.keyboard.press('Tab')
        assert.ok(
          await page
            .locator('section header .tool')
            .first()
            .evaluate((n) => n === document.activeElement),
        )
        await page.keyboard.press('Tab')
        assert.ok(await repos.evaluate((n) => n === document.activeElement))
        await repos.press('Space')
        await waitFolded('repositories')
        await snap('profiles-collapsed')
        await page.getByRole('button', { name: 'Resources', exact: true }).click()
        assert.equal(await folders.getAttribute('aria-expanded'), 'true')
        await page.getByRole('button', { name: 'Training', exact: true }).click()
        assert.equal(await folders.getAttribute('aria-expanded'), 'false')
        assert.equal(await repos.getAttribute('aria-expanded'), 'false')
        await repos.hover()
        await page.locator('section header .tool').nth(1).click()
        assert.deepEqual(await latest(), { type: 'addRepositories', id: 'train' })
        await reset()
        await repos.press('Enter')
        assert.equal(await folders.getAttribute('aria-expanded'), 'false')
        await folders.click()
        assert.equal(await folders.getAttribute('aria-expanded'), 'true')
        await page.locator('#roots li').first().waitFor()
        const resources = page.locator('#pm-resources')
        const shortcuts = page.locator('#pm-shortcuts')
        const preferences = page.locator('#pm-preferences')
        await resources.press('End')
        await page.locator('.pmPreferences').waitFor()
        assert.equal(await preferences.getAttribute('aria-selected'), 'true')
        assert.ok(await folders.isHidden())
        await snap('profiles-preferences')
        const discover = page.getByRole('checkbox').last()
        const mark = page.locator('.pm .checkboxMark').last()
        assert.ok(await discover.isChecked())
        assert.equal(await page.locator('.pm .checkboxMark .codicon-check:visible').count(), 1)
        const appearance = () =>
          mark.evaluate((el) => {
            const s = getComputedStyle(el)
            return [el.offsetWidth, el.offsetHeight, s.backgroundColor, s.color, s.borderTopColor]
          })
        assert.deepEqual(await appearance(), [
          18,
          18,
          'rgb(49, 49, 49)',
          'rgb(204, 204, 204)',
          'rgb(69, 69, 69)',
        ])
        for (const [bg, fg, edge] of [
          ['white', '#333', '#bbb'],
          ['black', 'white', 'yellow'],
        ]) {
          const theme = await page.addStyleTag({
            content: `.pm{--vscode-checkbox-background:${bg};--vscode-checkbox-foreground:${fg};--vscode-checkbox-border:${edge}}`,
          })
          assert.deepEqual(
            (await appearance()).slice(2),
            bg === 'white'
              ? ['rgb(255, 255, 255)', 'rgb(51, 51, 51)', 'rgb(187, 187, 187)']
              : ['rgb(0, 0, 0)', 'rgb(255, 255, 255)', 'rgb(255, 255, 0)'],
          )
          await theme.evaluate((el) => el.remove())
        }
        await discover.press('Space')
        assert.deepEqual(await latest(), { type: 'preference', id: 'train', field: 'discover', value: false })
        assert.equal(await mark.evaluate((el) => getComputedStyle(el).outlineStyle), 'solid')
        await reset({ profiles: [{ ...training, discover: false }] })
        assert.ok(await mark.locator('i').isHidden())
        await page.locator('.pm label.row').last().click()
        assert.deepEqual(await latest(), { type: 'preference', id: 'train', field: 'discover', value: true })
        await reset()
        await preferences.press('Home')
        const rows = page.locator('#roots li')
        await rows.first().press('Alt+ArrowDown')
        assert.deepEqual(await latest(), {
          type: 'move',
          section: 'roots',
          id: 'train',
          key: roots[0].key,
          target: roots[1].key,
        })
        await reset()
        await rows.last().dragTo(rows.first())
        assert.equal((await latest()).key, roots[2].key)
        await reset()
        await page.locator('#repositories li .codicon-close').first().click()
        assert.deepEqual(await latest(), {
          type: 'remove',
          id: 'train',
          section: 'repositories',
          key: roots[0].key,
        })
        await reset()
        await preferences.click()
        await page.locator('.pmSettings select').first().selectOption('frequent')
        assert.deepEqual(await latest(), {
          type: 'preference',
          id: 'train',
          field: 'order',
          value: 'frequent',
        })
        await reset()
        await resources.click()
        const profileMenu = page.locator('.pmHeading [aria-haspopup=menu]')
        await profileMenu.press('ArrowDown')
        await page.getByRole('menuitem', { name: label('Duplicate Profile', '复制组合') }).click()
        assert.deepEqual(await latest(), { type: 'copy', id: 'train' })
        await reset()
        await page.locator('.pmHeading .primary').click()
        assert.deepEqual(await latest(), { type: 'select', id: 'train' })
        await reset({ opened: 'train' })
        await page.locator('.pmActive').waitFor()
        for (const width of [690, 510, 320]) {
          await page.setViewportSize({ width, height: 680 })
          assert.ok(
            await page.evaluate(() =>
              ['body', '.pmBody', '.pmContent'].every((s) => {
                const n = document.querySelector(s)
                return n.scrollWidth <= n.clientWidth
              }),
            ),
            String(width),
          )
        }
        await snap('profiles-narrow')
        await reset({ profiles: [base] })
        await profileMenu.click()
        assert.ok(
          await page.getByRole('menuitem', { name: label('Delete Profile', '删除组合') }).isDisabled(),
        )
        await page.keyboard.press('Escape')
        const catalog = {
          profiles: [
            base,
            {
              ...training,
              environments: ['WSL:Ubuntu'],
              linked: ['GPU-01', 'GPU-02', ''],
              searches: ['test'],
            },
          ],
          selection: 'train',
          inventory: {
            canWSL: true,
            roots,
            repositories: training.repositories,
            environments: [
              { host: '', local: true, name: label('Local', '本机'), status: 'Connected' },
              { host: 'GPU-01', kind: 'ssh', name: 'GPU-01', status: 'Connected', monitoring: true },
              { host: 'GPU-02', kind: 'ssh', name: 'GPU-02', status: 'Not Connected' },
              { host: 'WSL:Ubuntu', kind: 'wsl', name: 'Ubuntu', status: 'Not Connected' },
              {
                host: 'Docker:1',
                kind: 'docker',
                name: 'runner · GPU-01 · 56ab543',
                status: 'Not Connected',
              },
            ],
            tunnels: [],
            snippets: [],
            searches: [{ key: 'test', name: 'Benchmarks', detail: 'bench*' }],
          },
        }
        await page.setViewportSize({ width: 1110, height: 780 })
        await reset(catalog)
        await page.locator('#environments .pmEnvName').first().waitFor()
        assert.equal(await page.locator('#environments li').count(), 4)
        await page.mouse.move(0, 0)
        await snap('manager-profile')
        const aligned = () =>
          page.evaluate(() => {
            const left = (selector) =>
              [...document.querySelectorAll(selector)].map((el) => el.getBoundingClientRect().left)
            const aligned = (selector) => Math.max(...left(selector)) - Math.min(...left(selector)) <= 1
            return (
              aligned('#environments .pmState, #roots .pmHost, #repositories .pmHost') &&
              aligned('#environments .pmName, #roots .pmLocation, #repositories .pmLocation')
            )
          })
        assert.ok(await aligned(), 'environment names, paths and status columns line up')
        const checkManagerWidth = async (width) => {
          await page.setViewportSize({ width, height: 740 })
          assert.equal(await page.locator('.pm nav :is(.codicon-account, .codicon-settings-gear)').count(), 2)
          const clipped = await page.evaluate(() =>
            [
              ...document.querySelectorAll(
                'body,.pmBody,.pmContent,.pmTop,.pmHeading,.pmTabs,.pmEnvironment,.pmEnvName,.pmProject,.pmAsset,.pmNavTitle,.pmFind,.pmFilter,.pmSectionTitle',
              ),
            ]
              .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 1)
              .map((n) => [n.className, n.scrollWidth, n.clientWidth]),
          )
          assert.deepEqual(
            clipped,
            [],
            'no horizontal overflow at ' + width + 'px: ' + JSON.stringify(clipped),
          )
        }
        const theme = await page.addStyleTag({
          content: `
          body{
          --vscode-foreground:#3b3b3b;--vscode-descriptionForeground:#616161;
          --vscode-editor-background:#fff;--vscode-sideBar-background:#f8f8f8;
          --vscode-panel-border:#e5e5e5;--vscode-button-background:#005fb8;
          --vscode-input-background:#fff;--vscode-input-border:#cecece;
          --vscode-toolbar-hoverBackground:#cccccc;
          --vscode-textLink-foreground:#005fb8;--vscode-charts-green:#388a34;
          --vscode-list-activeSelectionBackground:#e8ebf6;--vscode-list-hoverBackground:#f2f2f2;
          --vscode-badge-background:#e8e8e8;--vscode-dropdown-background:#fff;
          --vscode-dropdown-border:#cecece;--vscode-focusBorder:#005fb8;
          }
        `,
        })
        const navStyle = () =>
          page.locator('.pmList button[aria-pressed=true]').evaluate((el) => ({
            radius: parseFloat(getComputedStyle(el).borderTopLeftRadius),
            height: el.offsetHeight,
            left: el.getBoundingClientRect().left,
            label: getComputedStyle(document.querySelector('.pmNavTitle h2 button')).textTransform,
          }))
        assert.deepEqual(await navStyle(), { radius: 0, height: 34, left: 0, label: 'uppercase' })
        const profileSpacing = () =>
          page.locator('.pmList').evaluate((list) => {
            const [first, second] = [...list.children].map((row) => row.getBoundingClientRect())
            const icon = list.querySelector('.codicon-folder-library').getBoundingClientRect()
            const label = list.querySelector('.grow').getBoundingClientRect()
            const check = list.querySelector('.pmCurrent').getBoundingClientRect()
            return [
              second.top - first.top,
              icon.left,
              label.left - icon.right,
              list.closest('nav').clientWidth - check.right,
            ].map(Math.round)
          })
        assert.deepEqual(await profileSpacing(), [34, 20, 9, 20])
        assert.ok(
          await page.locator('.pm nav').evaluate((el) => el.offsetWidth >= 245 && el.offsetWidth <= 255),
        )
        await snap('manager-profile-light')
        const toolVisibility = (selector) =>
          page.locator(selector).evaluate((el) => getComputedStyle(el.closest('button')).opacity)
        assert.equal(await toolVisibility('.pmNavTitle .codicon-add'), '0')
        const rowHover = async (row, child) => {
          await row.hover()
          await row.locator(child).first().hover()
          assert.deepEqual(
            await row.evaluate((el) => [
              getComputedStyle(el).backgroundColor,
              ...new Set(
                [...el.querySelectorAll('button')].map((btn) => getComputedStyle(btn).backgroundColor),
              ),
            ]),
            ['rgb(242, 242, 242)', 'rgba(0, 0, 0, 0)'],
          )
        }
        await rowHover(page.locator('.pmNavTitle'), '.codicon-add')
        assert.equal(await toolVisibility('.pmNavTitle .codicon-add'), '1')
        assert.equal(await toolVisibility('section:has(#roots) header .codicon-add'), '0')
        await rowHover(page.locator('section:has(#roots) header'), '.codicon-add')
        await rowHover(page.locator('#roots li').first(), '.tool')
        await rowHover(page.locator('section:has(#roots) header'), '.pmSectionTitle button')
        assert.equal(await toolVisibility('section:has(#roots) header .codicon-add'), '1')
        const divider = page.locator('.pmDivider')
        const width = async () => Math.round((await page.locator('.pm nav').boundingBox()).width)
        const initial = await width()
        const grip = await divider.boundingBox()
        await page.mouse.move(grip.x + 3, grip.y + 100)
        await page.mouse.down()
        await page.mouse.move(grip.x + 83, grip.y + 100, { steps: 4 })
        assert.equal(await width(), initial + 80)
        await page.mouse.up()
        assert.equal(await width(), initial + 80)
        await divider.press('ArrowLeft')
        assert.equal(await width(), initial + 72)
        await divider.dblclick()
        assert.equal(await width(), initial)
        await page.locator('.pmNavFooter .codicon-account').click()
        assert.deepEqual(await latest(), { type: 'accounts', id: 'train' })
        await reset(catalog)
        await page.locator('.pmNavFooter .codicon-settings-gear').click()
        assert.deepEqual(await latest(), { type: 'settings', id: 'train' })
        await reset(catalog)
        const profilesToggle = page.locator('[aria-controls="pmProfiles"]')
        await profilesToggle.press('Space')
        assert.ok(await page.locator('.pmList').isHidden())
        assert.ok(await page.locator('.pmCatalog button').isVisible())
        await profilesToggle.press('Enter')
        assert.ok(await page.locator('.pmList').isVisible())
        const setAppearance = async (layout, uppercase = layout === 'classic') => {
          await reset({
            ...catalog,
            appearance: { modern: layout !== 'classic', compact: layout === 'compact', uppercase },
          })
          await page.locator('.pm[data-layout=' + layout + '][data-uppercase=' + uppercase + ']').waitFor()
        }
        await setAppearance('modern')
        assert.deepEqual(await navStyle(), { radius: 6, height: 34, left: 10, label: 'none' })
        assert.deepEqual(await profileSpacing(), [34, 20, 9, 20])
        assert.ok(await aligned())
        await snap('manager-profile-modern-light')
        await setAppearance('compact', true)
        assert.deepEqual(await navStyle(), { radius: 4, height: 23, left: 4, label: 'uppercase' })
        await setAppearance('classic')
        await page.locator('.pmCatalog button').click()
        await page.locator('.pmInventory').waitFor()
        await page.mouse.move(0, 0)
        await snap('manager-inventory-light')
        const sshHeader = page.locator('section:has(#group-ssh) header')
        assert.equal(await page.locator('.pmInventory h1').innerText(), label('All Environments', '所有环境'))
        assert.equal(await toolVisibility('.pmInventory .codicon-gear'), '0')
        await sshHeader.hover()
        assert.equal(await toolVisibility('.pmInventory .codicon-gear'), '1')
        assert.equal(
          await sshHeader.locator('.codicon-add').evaluate((el) => getComputedStyle(el).color),
          'rgb(59, 59, 59)',
        )
        await rowHover(sshHeader, '.codicon-add')
        await rowHover(sshHeader, '.codicon-gear')
        await snap('manager-ssh-hover-light')
        await sshHeader.locator('.codicon-gear').click()
        assert.deepEqual(await latest(), { type: 'sshConfig', id: 'train' })
        await reset(catalog)
        await sshHeader.hover()
        await sshHeader.locator('.codicon-add').click()
        assert.deepEqual(await latest(), { type: 'addSshHost', id: 'train' })
        await reset(catalog)
        await page.mouse.move(0, 0)
        assert.equal(await toolVisibility('.pmInventory .codicon-gear'), '0')
        await setAppearance('modern')
        await snap('manager-inventory-modern-light')
        await setAppearance('classic')
        await page.locator('.pmList button').filter({ hasText: 'Training' }).click()
        await page.locator('#environments').waitFor()
        await theme.evaluate((el) => el.remove())
        await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
        await page.locator('#environments .pmEnvName').first().focus()
        assert.ok(await aligned())
        assert.equal(
          await page.locator('#environments').evaluate((el) => getComputedStyle(el).transitionDuration),
          '0s',
        )
        assert.equal(await resources.evaluate((el) => getComputedStyle(el).textDecorationLine), 'underline')
        await snap('manager-profile-hc')
        await page.emulateMedia({ forcedColors: 'none', reducedMotion: 'no-preference' })
        await resources.press('ArrowRight')
        assert.equal(await shortcuts.getAttribute('aria-selected'), 'true')
        await page.locator('#searches li').waitFor()
        assert.ok(await folders.isHidden())
        await snap('manager-shortcuts')
        await page.locator('#searches button.pmLocation').click()
        assert.deepEqual(await latest(), {
          type: 'reference',
          id: 'train',
          section: 'searches',
          key: 'test',
          action: 'open',
        })
        await reset(catalog)
        await shortcuts.press('ArrowLeft')
        assert.equal(await resources.getAttribute('aria-selected'), 'true')
        const gpu = page.locator('#environments li').nth(1)
        await gpu.locator('.pmEnvName').focus()
        await page.waitForFunction(
          () => getComputedStyle(document.querySelectorAll('#environments .pmInline')[1]).opacity === '1',
        )
        await gpu.hover()
        await page.waitForFunction(
          () => getComputedStyle(document.querySelectorAll('#environments .pmInline')[1]).opacity === '1',
        )
        await snap('manager-profile-hover')
        assert.ok(await aligned(), 'revealing tools does not shift text')
        await gpu.locator('.pmMore button').click()
        await page
          .getByRole('menuitem', { name: label('Keep in profile independently', '作为独立环境保留在组合中') })
          .click()
        assert.deepEqual(await latest(), {
          type: 'reference',
          id: 'train',
          section: 'environments',
          key: 'GPU-01',
          action: 'add',
        })
        await reset(catalog)
        const beforeBrowse = await latest()
        const longName = 'gpu-linux-dev-monorepo-very-long-environment-name-'.repeat(3)
        const long = {
          ...catalog,
          profiles: [
            base,
            { ...catalog.profiles[1], name: longName, roots: [loc('GPU-01', '/data/' + longName, longName)] },
          ],
          inventory: {
            ...catalog.inventory,
            environments: catalog.inventory.environments.map((h) => ({ ...h, name: longName })),
          },
        }
        await reset(long)
        await page.locator('h1').getByText(longName).waitFor()
        for (const width of [1280, 960, 800, 726, 725, 660, 520, 380, 320]) await checkManagerWidth(width)
        await page.locator('.pmNavTitle select').selectOption('')
        await page.locator('.pmInventory').waitFor()
        await checkManagerWidth(320)
        await page.locator('.pmNavTitle select').selectOption('train')
        await page.locator('#environments').waitFor()
        await page.setViewportSize({ width: 1110, height: 780 })
        await reset(catalog)
        await page.locator('h1').getByText('Training').waitFor()
        await page.locator('.pmCatalog button').first().click()
        await page.locator('.pmInventory').waitFor()
        assert.equal(await page.locator('.pmInventory .pmEnvName').count(), 5)
        assert.equal(await page.locator('.pmInventory .codicon-repo').count(), 0)
        await snap('manager-inventory')
        const group = (key) => page.locator('[aria-controls="group-' + key + '"]')
        assert.equal(await page.locator('.pmInventory .pmTop select,.pmFind .tool').count(), 0)
        assert.equal(await page.locator('.pmInventory header .codicon-add').count(), 3)
        await group('local').click()
        await waitFolded('group-local')
        await group('local').press('Enter')
        await group('ssh').press('Space')
        await waitFolded('group-ssh')
        await page.locator('.pmFind input').fill('ssh')
        assert.equal(await page.locator('.pmEnvName').count(), 2)
        assert.equal(await group('ssh').getAttribute('aria-expanded'), 'true')
        await page.locator('.pmFind input').press('Escape')
        await waitFolded('group-ssh')
        assert.equal(await group('local').getAttribute('aria-expanded'), 'true')
        await group('ssh').click()
        await page.locator('.pmFind input').fill('____unknown')
        await page.locator('.pmInventory .pmBlank').waitFor()
        await page.locator('.pmFind input').press('Escape')
        assert.equal(await page.locator('.pmInventory .pmEnvName').count(), 5)
        await page.locator('.pmFind input').fill('gpu-01')
        assert.equal(await page.locator('.pmEnvName').count(), 2)
        await page.locator('.pmEnvName').filter({ hasText: 'GPU-01' }).first().click()
        await page.locator('.pmInventory .codicon-repo').waitFor()
        assert.ok(!(await page.locator('.pmInventory').innerText()).includes('benchmarks'))
        assert.deepEqual(await latest(), beforeBrowse)
        await page.locator('[aria-controls="detail-roots"]').press('Enter')
        await waitFolded('detail-roots')
        await page.locator('[aria-controls="detail-roots"]').click()
        await page.locator('.pmInventory header .codicon-search').click()
        assert.deepEqual(await latest(), {
          type: 'reference',
          id: 'train',
          section: 'environments',
          key: 'GPU-01',
          action: 'scan',
        })
        await reset(catalog)
        await page.locator('#detail-roots li').first().hover()
        await page.locator('#detail-roots .codicon-add').click()
        assert.deepEqual(await latest(), { type: 'addToProfile', section: 'roots', key: roots[0].key })
        await reset(catalog)
        await page.locator('.pmSummary').hover()
        await page.locator('.pmInventory .pmSummary .codicon-add').click()
        assert.deepEqual(await latest(), { type: 'addToProfile', section: 'environments', key: 'GPU-01' })
        await reset(catalog)
        await page.locator('.pmInventory .pmSummary .codicon-star-empty').click()
        assert.deepEqual(await latest(), {
          type: 'reference',
          id: 'train',
          section: 'environments',
          key: 'GPU-01',
          action: 'favorite',
        })
        await reset(catalog)
        await checkManagerWidth(320)
        await page.setViewportSize({ width: 360, height: 650 })
        await snap('manager-detail-narrow')
        await page.locator('.pmSummary .pmMore button').press('ArrowDown')
        await page.getByRole('menuitem', { name: label('Add to Favorites', '添加到收藏') }).click()
        assert.equal((await latest()).action, 'favorite')
        await reset(catalog)
        assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth))
        await page.locator('.pmTitle .codicon-arrow-left').click()
        assert.equal(await page.locator('.pmFind input').inputValue(), 'gpu-01')
        await page.locator('.pmFind input').press('Escape')
        const known = catalog.inventory.environments.slice(0, 3)
        const empty = { ...catalog, inventory: { ...catalog.inventory, environments: known } }
        await reset(empty)
        await page.locator('#group-docker .pmBlank').waitFor()
        assert.equal(await page.locator('.pmDivider').isVisible(), false)
        await reset({ ...empty, inventory: { ...empty.inventory, discovery: { docker: 'unavailable' } } })
        assert.equal(await group('docker').locator('.pmCount').count(), 0)
        await group('docker').hover()
        await page.locator('section:has(#group-docker) header .codicon-refresh').click()
        assert.deepEqual(await latest(), { type: 'refreshEnvironments', kind: 'docker', id: 'train' })
        await reset(empty)
        await checkManagerWidth(320)
        await group('wsl').hover()
        await page.locator('section:has(#group-wsl) header .codicon-add').click()
        assert.deepEqual(await latest(), { type: 'discover', kind: 'wsl', id: 'train' })
        await reset({ ...empty, inventory: { ...empty.inventory, canWSL: false } })
        await group('wsl').waitFor({ state: 'detached' })
        await group('docker').hover()
        await page.locator('section:has(#group-docker) header .codicon-add').click()
        assert.deepEqual(await latest(), { type: 'discover', kind: 'docker', id: 'train' })
      } else if (kind === 'quickStart') {
        const button = (name) => page.getByRole('button', { name, exact: true })
        const next = button(label('Next', '下一步'))
        const active = page.locator('.qsPage:not([inert])')
        const settle = () =>
          page.locator('.qs').evaluate(async (root) => {
            await Promise.all(root.getAnimations({ subtree: true }).map((a) => a.finished))
          })
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        const defaults = {
          'files.integrateInExplorer': true,
          interval: 4,
          backgroundInterval: 7,
          'git.autoFetch': 'periodic',
        }
        const title = label('One window. All your machines.', '一个窗口，管理多台机器')
        const nav = page.locator('nav button')
        const select = (key) => active.locator('select[name="' + key + '"]')
        const example = active.locator('.qsExample')
        await send({ type: 'settings', values: defaults })
        assert.equal(await nav.count(), 7)
        assert.equal(await active.locator('h1').innerText(), title)
        await snap('quick-start')
        const [outgoing, incoming, progress] = await next.evaluate(async (button) => {
          const current = () => document.querySelector('.qsPage:not([inert])')
          const before = current()
          button.click()
          await Promise.resolve()
          const midpoint = (element, property) => {
            const transition = element.getAnimations().find((a) => a.transitionProperty === property)
            transition.pause()
            transition.currentTime = transition.effect.getTiming().duration / 2
            const value = getComputedStyle(element)[property]
            transition.finish()
            return value
          }
          return [
            Number(midpoint(before, 'opacity')),
            Number(midpoint(current(), 'opacity')),
            new DOMMatrix(midpoint(document.querySelector('.qsProgress div'), 'transform')).a,
          ]
        })
        assert.ok(outgoing > 0 && outgoing < 1 && incoming > 0 && incoming < 1)
        assert.ok(progress > 1 / 7 && progress < 2 / 7)
        await button(label('Back', '返回')).click()
        // Back becomes disabled on the first step and can lose focus to the document.
        assert.equal(await active.locator('h1').innerText(), title)
        await next.press('ArrowRight')
        await button(label('Pause demo', '暂停演示')).click()
        const frame = await example.getAttribute('data-frame')
        await page.waitForTimeout(1300)
        assert.equal(await example.getAttribute('data-frame'), frame)
        await button(label('Resume demo', '继续演示')).click()
        await page.waitForFunction(
          (f) => document.querySelector('.qsPage:not([inert]) .qsExample').dataset.frame !== f,
          frame,
        )
        await button(label('Replay demo', '重新播放')).click()
        assert.equal(await example.getAttribute('data-frame'), '0')
        await select('files.integrateInExplorer').selectOption('false')
        await next.click()
        await next.click()
        assert.equal(await select('interval').inputValue(), '4')
        await select('interval').selectOption('2')
        await select('interval').press('ArrowLeft')
        assert.equal(await active.locator('select').count(), 1)
        await select('interval').selectOption('2')
        await settle()
        await snap('quick-monitor')
        await next.click()
        await select('git.autoFetch').selectOption('manual')
        await next.click()
        await next.click()
        assert.equal(await active.locator('select').count(), 4)
        assert.equal(await select('files.integrateInExplorer').inputValue(), 'false')
        assert.equal(await select('interval').inputValue(), '2')
        assert.equal(await select('backgroundInterval').inputValue(), '7')
        assert.equal(await select('git.autoFetch').inputValue(), 'manual')
        await select('interval').selectOption('4')
        await select('backgroundInterval').selectOption('10')
        await settle()
        await snap('quick-setup')
        await nav.nth(3).click()
        assert.equal(await select('interval').inputValue(), '4')
        await nav.last().click()
        assert.deepEqual(await page.evaluate(() => window.calls), [{ type: 'ready' }])
        const apply = button(label('Apply and Finish', '应用并完成'))
        await apply.click()
        assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), {
          type: 'apply',
          choices: { 'files.integrateInExplorer': false, backgroundInterval: 10, 'git.autoFetch': 'manual' },
        })
        await send({
          type: 'applyFailed',
          failed: ['git.autoFetch'],
          values: { ...defaults, 'files.integrateInExplorer': false, backgroundInterval: 10 },
        })
        await active.getByRole('alert').waitFor()
        await apply.click()
        assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), {
          type: 'apply',
          choices: { 'git.autoFetch': 'manual' },
        })
        await send({ type: 'applyFailed', failed: ['git.autoFetch'], values: defaults })
        await select('git.autoFetch').selectOption('open')
        await page.setViewportSize({ width: 340, height: 610 })
        for (const step of await nav.all()) {
          await step.click()
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 340)
        }
        await settle()
        assert.equal(
          await page
            .locator('.qsProgress div')
            .evaluate((bar) => new DOMMatrix(getComputedStyle(bar).transform).a),
          1,
        )
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await nav.nth(3).click()
        await active.getByText('python train.py').waitFor()
        assert.equal(await example.locator('button').count(), 0)
        assert.equal(
          await page.locator('.qs').evaluate((root) => root.getAnimations({ subtree: true }).length),
          0,
        )
        await nav.first().click()
        assert.equal(await active.locator('h1').innerText(), title)
        await button(label('Skip', '跳过')).click()
        assert.deepEqual(await page.evaluate(() => window.calls.map((m) => m.type)), [
          'ready',
          'apply',
          'apply',
          'close',
        ])
      } else if (kind === 'files') {
        const folder = { host: hosts[0].host, path: '/home/demo/projects' }
        const items = [
          'assets',
          'checkpoints',
          'data',
          'logs',
          'models',
          'notebooks',
          'scripts',
          'config.yaml',
          'metrics.json',
          'README.md',
          'train.py',
        ].map((name, i) => ({
          ...folder,
          path: folder.path + '/' + name,
          directory: i < 7,
          name,
          mtime: 1766661230000,
          size: 23610,
        }))
        const body = {
          folder,
          items,
          hosts,
          hidden: false,
          roots: [
            { host: '', path: 'C:\\Users\\demo' },
            { host: '', path: 'D:\\' },
          ],
          favorites: [folder],
          tasks: [],
        }
        await send({ type: 'files', page: body, reason: 'initial' })
        await page.locator('.item').first().waitFor()
        const nav = page.locator('.fileNav')
        const tree = nav.getByRole('tree')
        const favorite = { host: 'demo-2', path: '/data/saved' }
        const recent = { host: 'demo-1', path: '/tmp/recent' }
        const project = { host: 'demo-1', path: '/home/demo/training' }
        await send({
          type: 'quickAccess',
          quick: { profile: 'Training', projects: [project], favorites: [favorite], recent: [recent] },
        })
        await send({
          type: 'folderRows',
          reveal: 1,
          rows: [
            { loc: { host: 'demo-1', path: '/' }, depth: 0, expanded: true, label: 'demo-1 · /' },
            { loc: { host: 'demo-1', path: '/home' }, depth: 1, expanded: true, label: 'home' },
            { loc: { host: 'demo-1', path: '/home/demo' }, depth: 2, expanded: true, label: 'demo' },
            { loc: folder, depth: 3, expanded: true, label: 'projects', selected: true },
            {
              loc: { host: 'demo-1', path: folder.path + '/archive' },
              depth: 4,
              expanded: false,
              label: 'archive',
            },
          ],
        })
        const selected = tree.locator('[aria-selected=true]')
        await selected.waitFor()
        assert.equal((await selected.boundingBox()).height, 23)
        assert.equal((await nav.locator('.shortcut').first().boundingBox()).height, 23)
        assert.equal((await page.locator('.head.fileRow').boundingBox()).height, 31)
        assert.equal(await selected.getAttribute('aria-level'), '4')
        await checkFileNavigation(page, label)
        await checkMarquee(page, label)
        await selected.locator('.twist').click()
        assert.ok(
          await page.evaluate(() =>
            window.calls.some((m) => m.type === 'folderTree' && m.action === 'toggle'),
          ),
        )
        await nav.locator('.folderHeading').hover()
        await nav.getByTitle(label('Locate Current Folder', '定位当前目录')).click()
        assert.ok(
          await page.evaluate(() =>
            window.calls.some((m) => m.type === 'folderTree' && m.action === 'locate'),
          ),
        )
        const recentGroup = nav.getByRole('button', { name: label('Recent', '最近访问'), exact: true })
        await recentGroup.click()
        for (const loc of [project, favorite, recent]) {
          await nav.getByTitle(loc.host + ' · ' + loc.path).click()
          assert.ok(
            await page.evaluate(
              (loc) =>
                window.calls.some(
                  (m) => m.type === 'go' && m.folder.host === loc.host && m.folder.path === loc.path,
                ),
              loc,
            ),
          )
        }
        await recentGroup.click()
        await tree.getByText('archive').click()
        assert.ok(
          await page.evaluate(() =>
            window.calls.some((m) => m.type === 'go' && m.folder.path.endsWith('/archive')),
          ),
        )
        const toggleNav = page.getByTitle(label('Toggle File Navigation', '切换文件导航栏'))
        await toggleNav.click()
        assert.equal(await nav.count(), 0)
        const location = page.getByRole('combobox', { name: label('Location', '位置'), exact: true })
        await location.selectOption({ label: 'D:\\' })
        await page.waitForFunction(() =>
          window.calls.some((m) => m.type === 'go' && m.folder.host === '' && m.folder.path === 'D:\\'),
        )
        await send({ type: 'fileRoots', roots: [{ host: '', path: 'F:\\' }] })
        await location.locator('option', { hasText: 'F:\\' }).waitFor({ state: 'attached' })
        assert.equal(await location.locator('option', { hasText: 'D:\\' }).count(), 0)
        await send({ type: 'fileRoots', roots: body.roots })
        await toggleNav.click()
        await selected.waitFor()
        const root = page.getByRole('button', { name: '/', exact: true })
        const rootLayout = await root.evaluate((button) => {
          const slash = button.firstElementChild
          const adjacent = button.parentElement.querySelectorAll('button')[1]
          return {
            rootTop: button.getBoundingClientRect().top,
            adjacentTop: adjacent.getBoundingClientRect().top,
            slashOffset: new DOMMatrixReadOnly(getComputedStyle(slash).transform).m42,
          }
        })
        assert.equal(rootLayout.rootTop, rootLayout.adjacentTop)
        assert.ok(rootLayout.slashOffset < 0)
        await root.click()
        await page.waitForFunction(
          (host) =>
            window.calls.some((m) => m.type === 'go' && m.folder.host === host && m.folder.path === '/'),
          folder.host,
        )
        await page
          .getByRole('button', {
            name: label('Add Current Folder to Resources Workspace', '将当前文件夹添加到 Resources 工作区'),
          })
          .click()
        assert.ok(await page.evaluate(() => window.calls.some((m) => m.type === 'addProject')))
        await page.getByText('config.yaml', { exact: true }).click()
        await page.keyboard.press('Control+c')
        await page.keyboard.press('Control+v')
        await page.waitForFunction(() => window.calls.some((m) => m.action === 'paste'))
        assert.equal(
          await page.evaluate(() => window.calls.find((m) => m.action === 'copy').items[0].name),
          'config.yaml',
        )
        await snap('files')
        await page.getByText('config.yaml', { exact: true }).click({ button: 'right' })
        const fileMenu = page.getByRole('menu')
        assert.ok(await fileMenu.getByText('Ctrl+C', { exact: true }).isVisible())
        await page.keyboard.press('End')
        assert.equal(await fileMenu.locator('button:focus kbd').innerText(), 'Delete')
        await page.keyboard.press('Escape')
        await fileMenu.waitFor({ state: 'hidden' })
        assert.ok(await page.locator('.item.selected').getByText('config.yaml', { exact: true }).isVisible())
        const big = Array.from({ length: 10000 }, (_, i) => {
          const name = 'dataset-' + String(i).padStart(5, '0')
          return { ...items[7], name, path: folder.path + '/' + name }
        })
        const more = page.getByRole('button', { name: label('Load more', '加载更多'), exact: true })
        const cancel = page.getByRole('button', { name: label('Cancel loading', '取消加载'), exact: true })
        await send({ type: 'directoryPage', items: big, directory: { more: true, loading: false } })
        await more.waitFor()
        await checkScrollbars(page, '.quickItems, .folderTree, .listing', '.listing')
        const listing = page.locator('.listing')
        await checkMarqueeScroll(page)
        assert.equal(await listing.evaluate((el) => el.scrollWidth - el.clientWidth), 0)
        await page.setViewportSize({ width: 620, height: 690 })
        assert.ok(await listing.evaluate((el) => el.scrollWidth > el.clientWidth))
        await page.setViewportSize({ width: 1040, height: 690 })
        await more.click()
        await page.waitForFunction(() => window.calls.some((m) => m.type === 'loadMore'))
        await send({ type: 'directoryPage', items: big, directory: { more: true, loading: true } })
        await cancel.click()
        await page.waitForFunction(() => window.calls.some((m) => m.type === 'abort'))
        await send({ type: 'directoryPage', items: big, directory: { more: true, loading: false } })
        await page.getByRole('button', { name: label('Icon View', '图标视图') }).click()
        await page.locator('.tile').first().waitFor()
        assert.ok((await page.locator('.tile').count()) < 1000)
        await page.locator('.listing').evaluate((el) => (el.scrollTop = el.scrollHeight))
        await page.getByText('dataset-09999', { exact: true }).waitFor()
        await page.getByRole('button', { name: label('Details View', '详细信息') }).click()
        await send({ type: 'files', page: body, reason: 'refresh' })
        await more.waitFor({ state: 'hidden' })
        // A theme with an explicit input border must still draw just one search field.
        const query = page.locator('.query')
        const search = query.locator('input')
        await query.evaluate((el) => el.style.setProperty('--vscode-input-border', '#cecece'))
        assert.equal(await query.evaluate((el) => getComputedStyle(el).borderLeftWidth), '1px')
        assert.equal(await search.evaluate((el) => getComputedStyle(el).borderLeftWidth), '0px')
        await page.keyboard.press('Control+f')
        assert.ok(await search.evaluate((el) => el === document.activeElement))
        assert.equal(await query.evaluate((el) => getComputedStyle(el).outlineWidth), '1px')
        assert.equal(await search.evaluate((el) => getComputedStyle(el).outlineStyle), 'none')
        await search.fill('train')
        await search.press('Enter')
        const content = page.getByTitle(label('Search by Content', '按内容搜索'))
        const submit = page.getByTitle(label('Start Search', '开始搜索'))
        assert.equal(await query.getByRole('button').count(), 3)
        for (const name of [
          label('Match Case', '区分大小写'),
          label('Match Whole Word', '全字匹配'),
          label('Use Regular Expression', '使用正则表达式'),
        ]) {
          const option = query.getByRole('button', { name })
          await option.click()
          assert.equal(await option.getAttribute('aria-pressed'), 'true')
          assert.ok(await search.evaluate((el) => el === document.activeElement))
        }
        await search.fill('[')
        await search.press('Enter')
        await page.getByRole('alert').waitFor()
        assert.ok(await submit.isDisabled())
        await search.fill('train[0-9]+')
        await submit.click()
        await content.click()
        await submit.click()
        const enabled = { caseSensitive: true, wholeWord: true, regex: true }
        assert.deepEqual(await page.evaluate(() => window.calls.filter((m) => m.type === 'search')), [
          {
            type: 'search',
            text: 'train',
            content: false,
            caseSensitive: false,
            wholeWord: false,
            regex: false,
          },
          { type: 'search', text: 'train[0-9]+', content: false, ...enabled },
          { type: 'search', text: 'train[0-9]+', content: true, ...enabled },
        ])
        await send({ type: 'files', page: { ...body, query: 'train[0-9]+' }, reason: 'search' })
        const exit = page.getByTitle(label('Exit Search', '退出搜索'))
        await exit.waitFor()
        for (const shortcut of ['Alt+c', 'Alt+w', 'Alt+r']) await search.press(shortcut)
        assert.equal(await query.locator('[aria-pressed=true]').count(), 0)
        assert.equal(await page.evaluate(() => window.calls.filter((m) => m.type === 'search').length), 6)
        await exit.click()
        await send({ type: 'files', page: body, reason: 'push' })
        await submit.waitFor()
        await content.click()
        await send({ type: 'focusSearch', content: true })
        await page.locator('.fileSearch > button[aria-pressed=true]').waitFor()
        assert.ok(await search.evaluate((el) => el === document.activeElement))
        await content.click()
        await query.evaluate((el) => el.style.removeProperty('--vscode-input-border'))
        await page.getByText('models', { exact: true }).dblclick()
        await page.waitForFunction(() =>
          window.calls.some((m) => m.type === 'go' && m.folder.path.endsWith('/models')),
        )
        await send({ type: 'files', page: { ...body, folder: items[4], items: [] }, reason: 'push' })
        await page.getByText(label('This folder is empty', '此目录为空')).waitFor()
        await page.keyboard.press('Alt+ArrowLeft')
        await page.waitForFunction(() => window.calls.some((m) => m.type === 'go' && m.reason === 'back'))
        await send({ type: 'files', page: body, reason: 'back' })
        await page.getByText('models', { exact: true }).waitFor()
        await page.keyboard.press('Control+l')
        const input = page.getByRole('combobox', { name: label('Path', '路径') })
        await input.waitFor()
        const nextRequest = async (text) => {
          await page.waitForFunction(
            (text) => window.calls.some((m) => m.type === 'suggest' && m.text === text),
            text,
          )
          return page.evaluate(
            (text) => window.calls.findLast((m) => m.type === 'suggest' && m.text === text).request,
            text,
          )
        }
        const initial = await nextRequest(folder.path + '/')
        await send({ type: 'choices', request: initial, prefix: '', choices: items, total: items.length })
        const options = page.locator('.suggestions [role=option]')
        await options.first().waitFor()
        assert.equal(await options.count(), items.length)
        await page.keyboard.press('ArrowDown')
        await snap('choices')
        await input.fill(folder.path + '/m')
        const changed = await nextRequest(folder.path + '/m')
        await send({
          type: 'choices',
          request: changed,
          prefix: 'm',
          choices: [items[4], items[8]],
          total: 2,
        })
        await send({ type: 'choices', request: initial, prefix: '', choices: items, total: items.length })
        await page.locator('.suggestions [aria-selected=true]').first().waitFor()
        assert.equal(await options.count(), 2)
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Tab')
        assert.equal(await input.inputValue(), folder.path + '/metrics.json')
        await page.keyboard.press('Enter')
        await page.waitForFunction(() =>
          window.calls.some((m) => m.type === 'addressOpen' && m.text.endsWith('/metrics.json')),
        )
        await send({ type: 'addressDone' })
        await input.waitFor({ state: 'detached' })
        await page.keyboard.press('Control+l')
        await input.fill(folder.path + '/mod')
        await page.keyboard.press('Tab')
        const delayed = await nextRequest(folder.path + '/mod')
        await send({ type: 'choices', request: delayed, choices: [items[4]], total: 1, prefix: 'mod' })
        await nextRequest(folder.path + '/models/')
        assert.equal(await input.inputValue(), folder.path + '/models/')
        await page.keyboard.press('Enter')
        await page.waitForFunction(() =>
          window.calls.some((m) => m.type === 'addressOpen' && m.text.endsWith('/models/')),
        )
        await page.keyboard.press('Escape')
        await input.waitFor({ state: 'detached' })
        const windowsFolder = { host: '', path: 'D:\\Code\\Games' }
        await send({ type: 'files', reason: 'push', page: { ...body, folder: windowsFolder } })
        const address = page.locator('.address')
        await address.getByRole('button', { name: 'Games', exact: true }).waitFor()
        const breadcrumbInset = await address.evaluate((field) => {
          const bounds = field.getBoundingClientRect()
          const middle = bounds.top + bounds.height / 2
          for (const child of field.children) {
            const row = child.getBoundingClientRect()
            if (Math.abs(row.top + row.height / 2 - middle) > 0.5)
              throw new Error('Breadcrumb and separator are not vertically aligned')
          }
          const label = document.createRange()
          label.selectNodeContents(field.querySelector('button'))
          return label.getBoundingClientRect().left - bounds.left
        })
        await address.evaluate((field) => field.style.setProperty('--vscode-input-border', '#6c6c6c'))
        await page.getByTitle(label('Edit Path (Ctrl+L)', '编辑路径 (Ctrl+L)')).click()
        await input.waitFor()
        const checkPathJoin = () =>
          address.evaluate((field, breadcrumbInset) => {
            const check = (offset, message) => {
              if (Math.abs(offset) > 0.5) throw new Error(message + ': ' + offset)
            }
            const bounds = field.getBoundingClientRect()
            const menu = field.querySelector('.suggestions').getBoundingClientRect()
            const input = field.querySelector('input')
            const edit = input.getBoundingClientRect()
            const style = getComputedStyle(input)
            check(menu.top - bounds.bottom, 'Gap between address and suggestions')
            check(menu.left - bounds.left, 'Suggestions left edge')
            check(menu.right - bounds.right, 'Suggestions right edge')
            check(
              edit.left - bounds.left + parseFloat(style.paddingLeft) - breadcrumbInset,
              'Path text inset',
            )
            check(
              edit.top + edit.height / 2 - bounds.top - bounds.height / 2,
              'Path input vertical alignment',
            )
            if (style.borderLeftWidth !== '0px' || style.outlineStyle !== 'none')
              throw new Error('Path input has a second border or focus outline')
          }, breadcrumbInset)
        await checkPathJoin()
        const wide = page.viewportSize()
        await page.setViewportSize({ ...wide, width: 480 })
        await checkPathJoin()
        await page.setViewportSize(wide)
        await input.fill('D:\\Co')
        const windows = await nextRequest('D:\\Co')
        await send({
          type: 'choices',
          request: windows,
          choices: [{ path: 'D:\\Code', name: 'Code', directory: true }],
          prefix: 'Co',
          total: 1,
        })
        await page.keyboard.press('Tab')
        await nextRequest('D:\\Code\\')
        assert.equal(await input.inputValue(), 'D:\\Code\\')
        const share = { host: '', path: '\\\\nas\\share\\' }
        const subfolder = { ...share, path: share.path + 'folder' }
        await send({ type: 'files', reason: 'push', page: { ...body, folder: subfolder } })
        const shareCrumb = page.locator('.address').getByRole('button', { name: share.path, exact: true })
        await shareCrumb.click()
        await page.waitForFunction(
          (share) =>
            window.calls.some(
              (m) => m.type === 'go' && m.folder.host === share.host && m.folder.path === share.path,
            ),
          share,
        )
        await send({ type: 'files', reason: 'push', page: { ...body, folder: share } })
        const up = page.getByTitle(label('Up One Level (Alt+↑)', '上一级 (Alt+↑)'))
        await page.waitForFunction(() => document.querySelector('.nav button:nth-child(3)').disabled)
        assert.ok(await up.isDisabled())
        assert.equal(await page.evaluate(() => window.calls.filter((m) => m.type === 'connect').length), 0)
      } else {
        await send({
          type: 'monitor',
          page: {
            host: '',
            scope: 'all',
            canWSL: true,
            hosts: [
              ...hosts,
              { host: 'WSL:Ubuntu', name: 'Ubuntu', kind: 'wsl', status: 'Not Connected' },
              { host: 'Docker:1', name: 'runner · demo-1 · 56ab543', kind: 'docker', status: 'Connected' },
            ],
          },
        })
        await page.setViewportSize({ width: 365, height: 610 })
        const scopeMenu = page.locator('.resourceScope')
        const last = () => page.evaluate(() => window.calls.at(-1))
        const wsl = page.locator('[aria-controls=env-wsl]')
        await wsl.waitFor()
        assert.equal(await page.locator('.chooser header .tool').count(), 3)
        assert.equal(await page.locator('.envFilter .tool,.envDiscover').count(), 0)
        assert.equal(await scopeMenu.evaluate((el) => el.offsetHeight), 26)
        const add = page.locator('h4:has([aria-controls=env-wsl]) .tool:has(.codicon-add)')
        await page.mouse.move(0, 0)
        assert.equal(await add.evaluate((el) => getComputedStyle(el).opacity), '0')
        await wsl.click()
        assert.ok(await page.locator('#env-wsl').isHidden())
        const filter = page.locator('.chooser input')
        await filter.fill('Ubuntu')
        assert.equal(await page.locator('.envGroup').count(), 1)
        assert.ok(await page.locator('#env-wsl').isVisible())
        await filter.press('Escape')
        assert.ok(await page.locator('#env-wsl').isHidden())
        await wsl.click()
        await add.hover()
        assert.equal(await add.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
        await add.click()
        assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), { type: 'discover', kind: 'wsl' })
        assert.equal(await page.locator('.envGroup').count(), 3)
        await snap('manager-monitor')
        await scopeMenu.press('ArrowDown')
        const menu = page.locator('.resourceDropdownMenu')
        await menu.waitFor()
        assert.equal(await menu.locator('[aria-checked=true] .codicon-check').count(), 1)
        assert.equal(
          Math.round((await menu.boundingBox()).width),
          Math.round((await scopeMenu.boundingBox()).width),
        )
        await snap('monitor-scope-menu')
        await page.keyboard.press('Escape')
        assert.ok(await scopeMenu.evaluate((el) => document.activeElement === el))
        await scopeMenu.click()
        await menu.getByRole('menuitem', { name: label('Manage Environments…', '管理环境…') }).click()
        assert.deepEqual(await last(), { type: 'manager' })
        await scopeMenu.press('Enter')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
        assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), {
          type: 'scope',
          scope: 'connected',
        })
        await send({
          type: 'monitor',
          page: {
            host: '',
            scope: 'workspace',
            canWSL: true,
            hosts: [
              { host: '', local: true, platform: 'windows', status: 'Not Connected' },
              { host: 'unrelated', outside: true, status: 'Not Connected' },
            ],
          },
        })
        await page.locator('#env-local').waitFor()
        assert.equal(await page.locator('.envGroup').count(), 1)
        await snap('monitor-scope-workspace')
        const lightScope = await page.addStyleTag({
          content: `body {
            background: #f8f8f8; --vscode-foreground: #3b3b3b; --vscode-descriptionForeground: #616161;
            --vscode-dropdown-background: white; --vscode-dropdown-border: #cecece; --vscode-dropdown-foreground: #3b3b3b;
            --vscode-input-background: white; --vscode-input-border: #cecece; --vscode-input-foreground: #3b3b3b;
            --vscode-menu-background: white; --vscode-menu-foreground: #3b3b3b;
            --vscode-list-activeSelectionBackground: #005fb8; --vscode-focusBorder: #005fb8;
            --vscode-list-hoverBackground: #efefef; --vscode-panel-border: #ddd;
          }`,
        })
        await scopeMenu.press('Space')
        await menu.waitFor()
        assert.equal(await scopeMenu.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)')
        await snap('monitor-scope-light')
        await page.keyboard.press('Escape')
        await lightScope.evaluate((el) => el.remove())
        await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
        await scopeMenu.press('ArrowDown')
        await menu.waitFor()
        assert.equal(await menu.locator('[aria-checked=true]:focus').count(), 1)
        await page.keyboard.press('Escape')
        await page.emulateMedia({ forcedColors: 'none', reducedMotion: 'no-preference' })
        await send({
          type: 'monitor',
          page: {
            host: '',
            scope: 'all',
            canWSL: true,
            discovery: { docker: 'unavailable' },
            hosts: [{ host: 'docker', kind: 'docker', stopped: true, status: 'Not Connected' }],
          },
        })
        await page.locator('#env-docker [role=status]').waitFor()
        assert.ok(await page.locator('#env-docker button.grow').isDisabled())
        await page.locator('[aria-controls=env-docker]').hover()
        await page.locator('h4:has([aria-controls=env-docker]) .codicon-refresh').click()
        assert.deepEqual(await last(), { type: 'refreshEnvironments', kind: 'docker' })
        await page.setViewportSize({ width: 1120, height: 690 })
        await send({ type: 'monitor', page: { host: '', hosts } })
        await page.getByText('demo-1', { exact: true }).click()
        assert.equal(await page.evaluate(() => window.calls.find((m) => m.type === 'choose').host), 'demo-1')
        const sample = require('./fixtures/monitor.mjs').monitorSample(hosts)
        const {
          points,
          model: { performance, processes },
        } = sample
        const { gpus } = performance
        const workspace = { ...hosts[0], workspace: true, monitoring: false }
        const setup = (helper) =>
          send({ type: 'monitor', page: { host: workspace.host, hosts: [workspace], interval: 1, helper } })
        const install = page.getByRole('button', { name: label('Install Remote Helper', '安装远程辅助扩展') })
        const installing = page.getByRole('button', {
          name: label('Installing Remote Helper…', '正在安装远程辅助扩展…'),
        })
        const start = page.getByRole('button', { name: label('Start Monitoring demo-1', '开始监控 demo-1') })
        await setup({ state: 'disabled' })
        await page.getByRole('button', { name: label('Remote helper settings', '远程 Helper 设置') }).click()
        assert.equal(await install.count(), 0)
        assert.ok(await page.evaluate(() => window.calls.some((m) => m.type === 'helperSettings')))
        await setup({ state: 'required' })
        await install.waitFor()
        assert.equal(await start.count(), 0)
        assert.equal(await page.evaluate(() => window.calls.some((m) => m.type === 'installHelper')), false)
        await page.setViewportSize({ width: 414, height: 250 })
        await snap('monitor-helper')
        await install.click()
        assert.equal(
          await page.evaluate(() => window.calls.find((m) => m.type === 'installHelper').host),
          'demo-1',
        )
        await setup({ state: 'installing' })
        await installing.waitFor()
        assert.ok(await installing.isDisabled())
        await setup({ state: 'required', error: 'Fixture install error' })
        await page.getByRole('alert').filter({ hasText: 'Fixture install error' }).waitFor()
        assert.ok(await install.isEnabled())
        await setup({ state: 'reload' })
        await page.getByRole('button', { name: label('Reload Window', '重新加载窗口') }).click()
        assert.equal(
          await page.evaluate(() => window.calls.find((m) => m.type === 'reloadWindow').host),
          'demo-1',
        )
        await setup({ state: 'untrusted' })
        await page.getByText(label('Trust this workspace first', '请先信任工作区')).waitFor()
        assert.equal(await install.count(), 0)
        await setup()
        await start.waitFor()
        const frame = () => send({ type: 'monitor', page: sample })
        await frame()
        const tunnels = page.getByTitle(label('SSH Tunnels', 'SSH 隧道'))
        await tunnels.click()
        assert.equal(await tunnels.innerText(), '2')
        assert.equal(await page.evaluate(() => window.calls.find((m) => m.type === 'forward').host), 'demo-1')
        await page.getByText(label('Storage', '存储空间'), { exact: true }).waitFor()
        const tabs = page.locator('.monitor .sections')
        const tabBackground = () => tabs.evaluate((tab) => getComputedStyle(tab).backgroundColor)
        assert.equal(await tabBackground(), 'rgb(31, 31, 31)')
        await page.evaluate(() => {
          document.body.dataset.view = 'monitorSidebar'
          document.body.style.setProperty('--vscode-sideBar-background', '#f5f5f5')
          document.body.style.setProperty('--vscode-editor-background', '#ffffff')
        })
        assert.equal(await tabBackground(), 'rgb(245, 245, 245)')
        await page.evaluate(() => {
          document.body.style.removeProperty('--vscode-sideBar-background')
          document.body.style.removeProperty('--vscode-editor-background')
        })
        assert.equal(await tabBackground(), 'rgb(24, 24, 24)')
        await page.evaluate(() => (document.body.dataset.view = 'monitor'))
        const refresh = page.getByRole('combobox', { name: label('Refresh Interval', '刷新间隔') })
        assert.equal(await refresh.inputValue(), '7')
        await refresh.selectOption('30')
        await page.waitForFunction(() =>
          window.calls.some((m) => m.type === 'refreshInterval' && m.seconds === 30),
        )
        await send({ type: 'monitor', page: { ...sample, refreshSeconds: 30 } })
        await page.waitForFunction(() => document.querySelector('.monitorTools select').value === '30')
        await page.getByRole('button', { name: label('Monitor Settings', '监控设置'), exact: true }).click()
        await page.waitForFunction(() => window.calls.some((m) => m.type === 'monitorSettings'))
        const trend = page.locator('.cpuCard .cardGraph path').first()
        assert.match(await trend.getAttribute('d'), /^M240\.00 /)
        const slowPoints = [points[0], points[30], points[60]].map((point) => ({ ...point, interval: 30 }))
        await send({ type: 'monitor', page: { ...sample, points: slowPoints, historyMinutes: 1 } })
        await trend.and(page.locator('[d^="M0.00 "]')).waitFor()
        assert.equal((await trend.getAttribute('d')).match(/M/g).length, 1)
        await send({ type: 'monitor', page: sample })
        assert.equal(await page.locator('.sections button').count(), 2)
        assert.equal(await page.locator('.sections button').filter({ hasText: 'GPU' }).count(), 0)
        assert.equal(await page.locator('.proc').count(), 0)
        assert.equal(await page.locator('.volume').count(), 3)
        await page.getByText(label('Available 105.0G', '可用 105.0G'), { exact: true }).waitFor()
        assert.equal(await page.locator('.overview .gpuCard').count(), 8)
        const gpuGroup = page.getByRole('region', { name: label('GPUs', '显卡'), exact: true })
        assert.equal(await gpuGroup.locator('.gpuCard').count(), 8)
        assert.equal(
          await gpuGroup
            .getByRole('button', { name: label('Copy Env Var', '复制环境变量'), exact: true })
            .count(),
          1,
        )
        assert.equal(await page.locator('.gpuCard .meter').count(), 16)
        assert.equal(await page.locator('.traffic').count(), 2)
        assert.equal(await page.locator('.gpuCard.mine').count(), 2)
        assert.equal(await page.locator('.traffic .cardGraph path[d^=M]').count(), 4)
        await page.setViewportSize({ width: 1100, height: 920 })
        await snap('monitor')
        const checkGrid = async (width) => {
          await page.setViewportSize({ width, height: 1180 })
          const info = await page.evaluate(() => {
            const positions = [
              '.cpuCard',
              '.ramCard',
              '.storage',
              '.traffic',
              '.traffic + .traffic',
              '.gpuSummary',
              '.gpuCard',
              '.gpuCard + .gpuCard',
            ].map((s) => document.querySelector(s).getBoundingClientRect().toJSON())
            const overflow = Array.from(
              document.querySelectorAll(
                '.metricCard,.detailRow,.trafficValues>div,.barLabel,.gpuTotals,.cardHead',
              ),
            )
              .filter((e) => e.scrollWidth > e.clientWidth + 1)
              .map((e) => e.className)
            return { positions, overflow, scrollWidth: document.documentElement.scrollWidth }
          })
          assert.ok(info.scrollWidth <= width)
          assert.deepEqual(info.overflow, [], 'overflow at width ' + width + ' ' + info.overflow)
          const [cpu, ram, disk, net, ssh, summary, gpu, next] = info.positions
          if (width >= 296) {
            assert.ok(cpu.y === ram.y && ram.x > cpu.x)
            assert.ok(disk.width > cpu.width * 2 && disk.y >= cpu.bottom)
            assert.ok(net.y === ssh.y && net.y >= disk.bottom && ssh.x > net.x)
            assert.ok(summary.y >= net.bottom && gpu.y >= summary.bottom && next.y === gpu.y)
            const columns = await page
              .locator('.gpus')
              .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
            assert.equal(columns, width >= 900 ? 4 : 2)
          }
        }
        for (const w of [246, 296, 302, 320, 350, 368, 425, 720, 741, 1100, 372]) await checkGrid(w)
        await snap('sidebar')
        await gpuGroup.screenshot({ path: path.join(target, english ? 'gpu-group-en.png' : 'gpu-group.png') })
        await page.getByText(label('Show all 4 mount points', '显示全部 4 个挂载点')).click()
        assert.equal(await page.locator('.volume').count(), 4)
        await page.getByText(label('Show Less', '收起'), { exact: true }).click()
        await page
          .getByTitle(label('Disk I/O · Read 24 MB/s · Write 2 MB/s', '磁盘 I/O · 读 24 MB/s　写 2 MB/s'))
          .click()
        await page
          .getByText(label('Read 24 MB/s · Write 2 MB/s', '读 24 MB/s　写 2 MB/s'), { exact: true })
          .waitFor()
        await page.locator('.storage .tool').click()
        const fill = page.locator('.gpuCard .meterFill').first()
        assert.equal(await fill.evaluate((el) => getComputedStyle(el).transitionDuration), '0.5s, 0.5s')
        gpus[0].util = 94
        performance.cpu.usagePercent = 84
        performance.memory.usagePercent = 95
        await frame()
        await page.waitForFunction(() => document.querySelector('.gpuCard .meterFill').style.width === '94%')
        await page.waitForFunction(
          () => {
            const el = document.querySelector('.gpuCard .meterFill')
            const ratio = el.offsetWidth / el.parentElement.offsetWidth
            return ratio > 0.73 && ratio < 0.93
          },
          null,
          { timeout: 3000 },
        )
        await fill.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
        assert.equal(await fill.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(212, 64, 0)')
        assert.equal(
          await page.locator('.cpuCard .meterFill').evaluate((el) => getComputedStyle(el).backgroundColor),
          'rgb(212, 160, 23)',
        )
        await page.emulateMedia({ reducedMotion: 'reduce' })
        assert.equal(await fill.evaluate((el) => getComputedStyle(el).transitionDuration), '0s')
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await page.getByText('demo (7.4G)').waitFor()
        await page.locator('.gpuFoot button').first().click()
        await page.getByText('44°C　86 / 300 W').waitFor()
        const openPicker = page.getByRole('button', {
          name: label('Copy Env Var', '复制环境变量'),
          exact: true,
        })
        const copy = page.getByTitle(
          label('Copy CUDA_VISIBLE_DEVICES for selected GPUs', '复制所选 GPU 的 CUDA_VISIBLE_DEVICES'),
        )
        const cancelPicker = page.getByRole('button', {
          name: label('Cancel GPU selection (Esc)', '取消选卡 (Esc)'),
        })
        const gpuPick = (idx) =>
          page.getByRole('button', { name: label('Select GPU ', '选择 GPU ') + idx, exact: true })
        assert.equal(await page.locator('.gpuCard .checkboxMark, .gpuSelect').count(), 0)
        await openPicker.click()
        assert.equal(await page.locator('.gpuCard .checkboxMark, .gpuSelect').count(), 16)
        assert.ok(await copy.isDisabled())
        await page.getByRole('article', { name: 'GPU 0', exact: true }).click()
        assert.equal(await gpuPick(0).getAttribute('aria-pressed'), 'true')
        assert.equal(await page.locator('.gpuCard .checkboxMark .codicon-check').count(), 1)
        await gpuPick(6).press('Space')
        gpus[6].availability = 'unknown'
        await frame()
        await page
          .getByRole('article', { name: 'GPU 6', exact: true })
          .getByText(label('Unknown', '状态未知'), { exact: true })
          .waitFor()
        assert.equal(await gpuPick(6).getAttribute('aria-pressed'), 'true')
        for (const width of [246, 296, 372]) await checkGrid(width)
        await snap('gpu-picker')
        const requestCopy = async () => {
          await copy.click()
          await page.waitForFunction(() => window.calls.at(-1)?.type === 'cuda')
          return page.evaluate(() => window.calls.pop())
        }
        const firstRequest = await requestCopy()
        assert.deepEqual(firstRequest.ids, [0, 6])
        await send({ type: 'cudaCopyResult', request: firstRequest.request, ok: false })
        assert.equal(await gpuPick(0).getAttribute('aria-pressed'), 'true')
        const secondRequest = await requestCopy()
        assert.deepEqual(secondRequest.ids, [0, 6])
        await send({ type: 'cudaCopyResult', request: secondRequest.request, ok: true })
        await openPicker.waitFor()
        assert.equal(await page.locator('.gpuCard .checkboxMark, .gpuSelect').count(), 0)

        await openPicker.click()
        assert.ok(await copy.isDisabled())
        await gpuPick(0).click()
        await gpuPick(0).click()
        assert.ok(await copy.isDisabled())
        await page.keyboard.press('Escape')
        await openPicker.waitFor()
        await openPicker.click()
        await cancelPicker.click()
        await openPicker.waitFor()
        await page.getByTitle(label('Filter Processes by GPU', '按 GPU 筛选进程')).first().click()
        await page.getByText(label('Host process', '宿主机进程'), { exact: true }).waitFor()
        assert.equal(await page.locator('.proc').count(), 1)
        assert.equal(await page.getByTitle(label('End Process…', '结束进程…')).count(), 0)
        await page.getByRole('button', { name: english ? /^Processes ·/ : /^进程 ·/ }).click()
        assert.equal(await page.getByTitle(label('End Process…', '结束进程…')).count(), 1)
        await page.getByText(label('Overview', '总览'), { exact: true }).click()
        assert.equal(await page.locator('.gpuCard').count(), 8)
        assert.equal(await page.locator('.gpuSelect').count(), 0)
        performance.cpu.loadAverage.fifteenMinutes = '245.6'
        performance.network.transmitText = '1023.9 M/s'
        performance.network.receiveText = '1023.9 M/s'
        performance.sshTraffic.latencyText = '384.8 ms'
        await frame()
        await page.getByText(label('245.6 / 120 cores', '245.6 / 120 核')).waitFor()
        for (const w of [296, 350, 372]) await checkGrid(w)
        performance.gpus = []
        await frame()
        await page.locator('.gpuSummary').waitFor({ state: 'detached' })
        assert.equal(await page.locator('.cpuCard,.ramCard,.storage,.traffic').count(), 5)
        await page.getByTitle(label('Switch Server', '切换服务器')).click()
        await page.getByText('demo-2', { exact: true }).waitFor()
        const local = { local: true, host: '', platform: 'windows', status: 'Not Connected' }
        await send({ type: 'monitor', page: { hosts: [local, ...hosts] } })
        const localButton = page.getByTitle(label('Local', '本机') + ' · Windows')
        await localButton.waitFor()
        assert.equal(
          await page.evaluate(() => window.calls.filter((m) => m.type === 'choose' && m.host === '').length),
          0,
        )
        await localButton.click()
        await page.waitForFunction(() => window.calls.some((m) => m.type === 'choose' && m.host === ''))
        const localPage = {
          host: '',
          hosts: [{ ...local, status: 'Connected', monitoring: true }, ...hosts],
          refreshSeconds: 1,
          points,
          model: {
            performance: {
              ...performance,
              gpus: [
                { ...gpus[0], shared: true, cudaIndex: null, displayName: 'Iris Xe', users: [] },
                { ...gpus[1], cudaIndex: 0, displayName: 'RTX 3060' },
              ],
            },
            processes: [
              processes[1],
              { ...processes[1], pid: 2001, processKey: '2001:2400', startTicks: '355', ppid: 2000 },
            ],
          },
          details: {
            local: true,
            platform: 'windows',
            windows: {
              name: 'Test CPU',
              threads: 20,
              mhz: 2900,
              temp: 56,
              sensorState: 'ready',
              watts: 12,
              fans: [{ channel: 1, rpm: 2400 }],
              battery: { percent: 82, plugged: true },
            },
          },
        }
        await send({ type: 'monitor', page: localPage })
        await page.getByText('56 °C', { exact: true }).waitFor()
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const battery = page.getByRole('meter', { name: label('Battery', '电池') })
        for (const [percent, expected] of [
          [100, 'rgb(115, 201, 145)'],
          [51, 'rgb(115, 201, 145)'],
          [50, 'rgb(212, 160, 23)'],
          [31, 'rgb(212, 160, 23)'],
          [30, 'rgb(228, 75, 75)'],
          [10, 'rgb(228, 75, 75)'],
          [82, 'rgb(115, 201, 145)'],
        ]) {
          localPage.details.windows.battery = { percent, plugged: percent !== 10 }
          await send({ type: 'monitor', page: localPage })
          const bar = battery.and(page.locator(`[aria-valuenow="${percent}"]`)).locator('.meterFill')
          assert.equal(await bar.evaluate((el) => getComputedStyle(el).backgroundColor), expected)
          assert.equal(await bar.evaluate((el) => el.style.width), percent + '%')
        }
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await openPicker.click()
        assert.equal(await gpuPick(0).count(), 0)
        await gpuPick(1).click()
        const windowsRequest = await requestCopy()
        assert.deepEqual(windowsRequest.ids, [1])
        await send({ type: 'cudaCopyResult', request: windowsRequest.request, ok: true })
        await openPicker.waitFor()
        assert.equal(await page.locator('.monitorTools .codicon-plug').count(), 0)
        await page.getByTitle(label('Windows hardware sensors', 'Windows 硬件传感器')).click()
        await page.getByText('2400 RPM', { exact: true }).waitFor()
        await snap('monitor-windows')
        await page.getByRole('button', { name: english ? /^Processes ·/ : /^进程 ·/ }).click()
        await page.getByText(label('Apps', '应用'), { exact: true }).click()
        assert.equal(await page.locator('.proc').count(), 1)
        await page.getByText(label('Tree', '进程树'), { exact: true }).click()
        assert.equal(await page.locator('.proc').count(), 2)
        await page.getByTitle(label('Expand or collapse', '展开或折叠')).click()
        assert.equal(await page.locator('.proc').count(), 1)
        await page.getByTitle(label('Stop Monitoring', '停止监控')).click()
        await page.waitForFunction(() => window.calls.some((m) => m.type === 'disconnect' && m.host === ''))
      }
      await page.close()
    }
    assert.deepEqual(errors, [])
    console.log(
      (english ? 'English' : 'Simplified Chinese') +
        ' Profiles/Quick Start/Files/Monitor navigation and actions passed',
    )
  } finally {
    await browser.close()
  }
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
