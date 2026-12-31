import * as v from 'vscode'
import { randomBytes } from 'node:crypto'
import { displayLanguage } from './i18n'

export function render(web: v.Webview, root: v.Uri, kind: string, assets?: v.Uri) {
  const folder = v.Uri.joinPath(root, 'dist')
  web.options = { enableScripts: true, localResourceRoots: assets ? [folder, assets] : [folder] }
  const src = (file: string) => web.asWebviewUri(v.Uri.joinPath(folder, file))
  const bundle = kind === 'explorerTree' ? 'explorer' : 'view'
  const nonce = randomBytes(18).toString('hex')
  const editor =
    kind === 'git'
      ? `<link rel="stylesheet" href="${src('git-editor.css')}"><script nonce="${nonce}" src="${src('git-editor.js')}"></script>`
      : ''
  web.html =
    '<!doctype html><html lang="' +
    displayLanguage() +
    '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src ' +
    web.cspSource +
    ' &apos;unsafe-inline&apos;; font-src ' +
    web.cspSource +
    ' data:; img-src data: ' +
    (bundle === 'explorer' ? web.cspSource : '') +
    '; ' +
    (kind === 'git' ? 'worker-src blob:; ' : '') +
    'script-src &apos;nonce-' +
    nonce +
    '&apos;"><link rel="stylesheet" href="' +
    src(bundle + '.css') +
    '"></head><body data-view="' +
    kind +
    '"><div id="root"></div>' +
    editor +
    '<script nonce="' +
    nonce +
    '" src="' +
    src(bundle + '.js') +
    '"></script></body></html>'
}
