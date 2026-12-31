import '@vscode/codicons/dist/codicon.css'

const views = {
  git: ['Git', 'git-branch', 'Large repository', 'Empty repository', 'Merge conflict', 'Offline'],
  files: ['Files', 'files', 'Project', 'Empty folder', 'Offline'],
  monitor: ['Monitor', 'pulse', 'GPU server', 'Offline'],
  tunnels: ['SSH Tunnels', 'radio-tower', 'Mixed status', 'Offline', 'Connection failed'],
  gitAccounts: ['Git Accounts', 'account', 'Configured', 'Empty'],
  gitActivity: ['Git Activity', 'history', 'Active tasks', 'Empty'],
  profiles: ['Profiles', 'library', 'Workspace', 'All environments', 'Modern UI'],
  searchPage: ['Search', 'search', 'Workspace'],
  searchSidebar: ['Search Sidebar', 'list-tree', 'Workspace'],
  monitorSidebar: ['Monitor Sidebar', 'dashboard', 'Environments'],
}
const select = (id) => document.getElementById(id)
const frame = document.querySelector('iframe')
const params = new URLSearchParams(location.search)
const controls = ['theme', 'lang', 'size']
for (const id of controls) {
  const field = select(id)
  if ([...field.options].some((option) => option.value === params.get(id))) field.value = params.get(id)
  field.onchange = () => render(id === 'lang')
}
let view = Object.hasOwn(views, params.get('view')) ? params.get('view') : 'git'
const buttons = new Map()
for (const [id, [name, icon]] of Object.entries(views)) {
  const button = document.createElement('button')
  button.innerHTML = `<i class="codicon codicon-${icon}"></i><span>${name}</span>`
  button.title = name
  button.setAttribute('aria-label', name)
  button.onclick = () => {
    view = id
    choose(0)
  }
  document.querySelector('nav').append(button)
  buttons.set(id, button)
}
function choose(scene) {
  for (const [key, button] of buttons) button.setAttribute('aria-pressed', String(key === view))
  const scenes = views[view].slice(2)
  select('scene').replaceChildren(...scenes.map((s, i) => new Option(s, String(i))))
  select('scene').selectedIndex = scenes[scene] ? scene : 0
  render(true)
}
function render(reload) {
  const options = new URLSearchParams({ view, scene: select('scene').value })
  for (const id of controls) options.set(id, select(id).value)
  history.replaceState(null, '', '?' + options)
  document.body.dataset.theme = options.get('theme')
  frame.style.width = Number(options.get('size')) ? options.get('size') + 'px' : '100%'
  if (reload) {
    select('message').value = ''
    frame.src = './surface.html?' + options
  } else frame.contentWindow.postMessage({ theme: options.get('theme') }, location.origin)
}
window.addEventListener('message', (event) => {
  if (event.origin === location.origin && event.source === frame.contentWindow && event.data?.action)
    select('message').value = event.data.action
})
new ResizeObserver(() => {
  select('dimensions').value = frame.clientWidth + ' × ' + frame.clientHeight
}).observe(frame)
select('scene').onchange = select('reset').onclick = () => render(true)
choose(Number(params.get('scene')))
