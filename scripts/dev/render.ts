// This module replaces src/webview.ts only in the isolated development host.
import * as v from 'vscode'
import { displayLanguage } from '../../src/i18n'

declare const DEV_ORIGIN: string

export function render(web: v.Webview, _root: v.Uri, kind: string, assets?: v.Uri) {
  web.options = { enableScripts: true, localResourceRoots: assets ? [assets] : [] }
  const entry = kind === 'explorerTree' ? 'webviews/explorer.ts' : 'scripts/dev/host.mjs'
  const ws = DEV_ORIGIN.replace('http:', 'ws:')
  const editor =
    kind === 'git'
      ? `<link rel="stylesheet" href="${DEV_ORIGIN}/git-editor.css"><script src="${DEV_ORIGIN}/git-editor.js"></script>`
      : ''
  web.html = `<!doctype html><html lang="${displayLanguage()}"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${DEV_ORIGIN}; style-src ${DEV_ORIGIN} 'unsafe-inline'; connect-src ${DEV_ORIGIN} ${ws}; font-src ${DEV_ORIGIN} ${web.cspSource} data:; img-src data: ${DEV_ORIGIN} ${web.cspSource}; worker-src blob:">
    ${editor}</head><body data-view="${kind}"><div id="root"></div>
    <script type="module" src="${DEV_ORIGIN}/@vite/client"></script>
    <script type="module" src="${DEV_ORIGIN}/${entry}"></script>
  </body></html>`
}
