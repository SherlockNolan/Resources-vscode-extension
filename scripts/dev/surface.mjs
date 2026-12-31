import { handle } from './mock.mjs'

const options = new URLSearchParams(location.search)
const view = options.get('view')
const scene = Number(options.get('scene'))
document.documentElement.lang = options.get('lang')
document.body.dataset.view = view
function theme(id) {
  document.body.dataset.theme = id
  document.body.className = id === 'hc' ? 'vscode-high-contrast' : 'vscode-' + id
  document.body.dataset.vscodeThemeId = {
    hc: 'Default High Contrast',
    light: 'Default Light Modern',
    dark: 'Default Dark Modern',
  }[id]
}
theme(options.get('theme'))
window.addEventListener('message', (event) => {
  if (event.source === parent && event.origin === location.origin && event.data?.theme)
    theme(event.data.theme)
})

// Mock the same boundary as VS Code. No subprocess, network or credential bridge exists here.
let state
window.acquireVsCodeApi = () => ({
  getState: () => state,
  setState: (value) => {
    state = value
  },
  postMessage: (message) => {
    const reply = (payload) => window.postMessage(payload, location.origin)
    if (!handle(view, scene, message, reply))
      parent.postMessage(
        { action: 'Simulated · ' + (message.action || message.id || message.type) },
        location.origin,
      )
  },
})

if (view === 'git') {
  const css = document.createElement('link')
  css.rel = 'stylesheet'
  css.href = '/git-editor.css'
  const js = document.createElement('script')
  js.src = '/git-editor.js'
  await new Promise((resolve, reject) => {
    js.onload = resolve
    js.onerror = reject
    document.head.append(css, js)
  })
}
await import('../../webviews/main.tsx')
