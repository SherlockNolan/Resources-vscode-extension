import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import { chromium } from 'playwright-core'

let browser, scratch, server
try {
  // Exercise both HMR paths without touching application source or the user's open editors.
  scratch = await mkdtemp('tests/preview-')
  const file = scratch + '/Counter.tsx'
  const component = (label) => `import React, {useState} from 'react'
    import './color.css'
    export function Counter(){const [n,set]=useState(0);return <button id="probe" onClick={()=>set(n+1)}>${label}{n}</button>}`
  await writeFile(
    scratch + '/color.css',
    '#probe {position:fixed;top:0;left:0;z-index:1000;color:rgb(1,2,3)}',
  )
  await writeFile(file, component('before'))
  await writeFile(
    scratch + '/mount.tsx',
    `import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {Counter} from './Counter'
    createRoot(document.body.appendChild(document.createElement('div'))).render(<Counter/>)`,
  )
  server = spawn(process.execPath, ['scripts/dev/start.mjs', '--ui', '--no-open'], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, RESOURCES_PREVIEW_TEST: scratch },
  })

  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Vite startup timeout')), 45000)
    server.on('exit', (code) => {
      clearTimeout(timer)
      reject(Error('Server exited ' + code))
    })
    let output = ''
    server.stdout.on('data', (chunk) => {
      console.log(String(chunk).trim())
      output += chunk
      const match = output.match(
        /Resources UI Preview  (http:\/\/127\.0\.0\.1:\d+\/scripts\/dev\/index.html)/,
      )
      if (match) {
        clearTimeout(timer)
        resolve(match[1])
      }
    })
  })
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 850 } })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error(msg.text().slice(0, 230))
  })
  await page.goto(url)
  const frame = page.frameLocator('iframe')
  const check = async (selector) => frame.locator(selector).first().waitFor()
  await check('.gcommitRow')
  await check('.monaco-editor')
  await mkdir('.test-output', { recursive: true })
  await page.screenshot({ path: '.test-output/dev-preview.png' })
  await page.selectOption('#theme', 'dark')
  await check('body.vscode-dark')
  await page.selectOption('#theme', 'hc')
  await check('body.vscode-high-contrast')
  await page.selectOption('#theme', 'light')
  await page.selectOption('#lang', 'zh-cn')
  await check('html[lang="zh-cn"] .gcommitRow')
  await page.selectOption('#size', '480')
  assert.equal((await page.locator('iframe').boundingBox()).width, 480)
  await page.selectOption('#size', '0')
  await page.selectOption('#scene', '1')
  await check('.gtop')
  await page.selectOption('#scene', '2')
  await check('.gnav button.gsel')
  await check('.growLine')
  await page.selectOption('#scene', '3')
  await check('.resourcesEmptyState')
  await page.selectOption('#lang', 'en')
  for (const [view, selector] of [
    ['Files', '.item'],
    ['Monitor', '.gpuCard'],
    ['SSH Tunnels', '.tn-row'],
    ['Git Accounts', '.access-source'],
    ['Git Activity', '.gjob'],
    ['Profiles', '.pm'],
    ['Search', 'form'],
    ['Search Sidebar', 'form'],
    ['Monitor Sidebar', '.server'],
  ]) {
    console.log('Checking', view)
    await page.getByRole('button', { name: view, exact: true }).click()
    await check(selector)
    if (view.startsWith('Search')) {
      if (view === 'Search Sidebar') await page.selectOption('#size', '360')
      const dropdown = frame.locator('.rs-scopeTools .resourceScope')
      await dropdown.click()
      await frame.getByRole('menuitemradio', { name: 'Custom Folders' }).click()
      await frame.locator('.rs-scopeTools').hover()
      await frame.locator('.rs-scopeTools .codicon-add').click()
      await check('.rs-host .codicon-terminal-linux')
      await frame.locator('.rs-replace').click()
      for (const theme of ['hc', 'dark', 'light']) {
        await page.selectOption('#theme', theme)
        await check('body.vscode-' + (theme === 'hc' ? 'high-contrast' : theme))
        await frame.locator('.rs-disclosure').hover()
        await frame.locator('.rs-scopeTools > .tool').hover()
        if (theme === 'light')
          await frame.locator('.rs-search form').screenshot({ path: `.test-output/${view}-hover.png` })
        const layout = await frame.locator('.rs-search').evaluate((el) => {
          const box = (s) => el.querySelector(s).getBoundingClientRect()
          const add = box('.rs-scopeTools .tool')
          const scope = box('.rs-scopeTools .resourceScope')
          const hover = getComputedStyle(el.querySelector('.rs-scopeTools .tool'))
          const row = getComputedStyle(el.querySelector('.rs-scopeTools'))
          return {
            feedback:
              (hover.outlineStyle !== 'none' && hover.outlineColor !== 'rgba(0, 0, 0, 0)') ||
              (hover.backgroundColor !== 'rgba(0, 0, 0, 0)' && hover.backgroundColor !== row.backgroundColor),
            gap: scope.left - add.right,
            vertical: box('.rs-scopeTools').top - box('.rs-dots').bottom,
            overflow: el.querySelector('form').scrollWidth - el.querySelector('form').clientWidth,
          }
        })
        assert.ok(
          layout.feedback && layout.gap >= 0 && layout.gap <= 5 && layout.vertical >= 0 && layout.overflow <= 1,
          JSON.stringify(layout),
        )
      }
      const input = frame.locator('.rs-run input').first()
      await input.fill('model')
      await input.press('Enter')
      await check('.rs-hit code')
      await frame.getByRole('tab', { name: 'Files', exact: true }).click()
      await input.fill('train')
      await input.press('Enter')
      await check('.rs-hit .codicon-file')
      if (view === 'Search Sidebar') await page.selectOption('#size', '0')
    }
    if (view === 'Profiles') {
      await page.selectOption('#scene', '1')
      await check('.pmInventory')
      await page.selectOption('#scene', '2')
      await check('.pm[data-layout=modern]')
    }
    if (view === 'SSH Tunnels') {
      await page.selectOption('#scene', '1')
      await check('.tn-empty')
      await page.selectOption('#scene', '2')
      await check('.tn-row')
    }
    if (view === 'Files') {
      await page.selectOption('#scene', '2')
      await check('.resourcesEmptyState')
    }
  }
  assert.deepEqual(errors, [])

  await page.evaluate(
    async (path) => {
      await import(path)
    },
    '/' + scratch + '/mount.tsx',
  )
  await page.locator('#probe').click()
  await writeFile(scratch + '/color.css', '#probe {color:rgb(4,5,6)}')
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('#probe')).color === 'rgb(4, 5, 6)',
  )
  await writeFile(file, component('after'))
  await page.getByText('after1', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('All previews rendered. CSS and React refresh retained state.')
} finally {
  await browser?.close()
  server?.kill()
  if (scratch) await rm(scratch, { recursive: true, force: true })
}
