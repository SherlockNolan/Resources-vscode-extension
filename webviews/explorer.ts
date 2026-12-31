import { ObjectTree, type TreeElement } from 'monaco-editor/base/browser/ui/tree/objectTree.js'
import '@vscode/codicons/dist/codicon.css'
import './explorer.css'
import { setDisplayLanguage, tr } from '../src/i18n'
import { displayName, parseName, type NameAction } from '../src/files/inlineName'
import { fileIcon, setIcons } from './explorerIcons'
import { inlineEdit } from './vendor/vscode/inlineEdit'

declare function acquireVsCodeApi(): { postMessage(m: unknown): void }
const vscode = acquireVsCodeApi()
const send = (type: string, args: object = {}) => vscode.postMessage({ type, ...args })
setDisplayLanguage(document.documentElement.lang)
interface Row {
  id: number
  label: string
  description?: string
  icon?: string
  tip?: string
  color?: string
  expanded?: boolean
  kind: string
  uri?: string
  context: string
  resourcesCanRename?: boolean
  resourcesHasAlias?: boolean
  children?: Row[]
}
interface Edit {
  id: number
  token: number
  alias?: boolean
  action: NameAction
  name: string
  directory: boolean
  windows: boolean
}
const root = document.getElementById('root')!
const rows = new Map<number, Row>()
const parents = new Map<number, number>()
let decorations = new Map<string, { badge?: string; tint?: string }>()
let workspace = true,
  multiAlt = false,
  double = false,
  updating = false
let edit: Edit | undefined
const temporary = -1
const entry = () => (edit?.action === 'rename' ? edit.id : temporary)
const ctrl = (e: MouseEvent | KeyboardEvent) => e.ctrlKey || e.metaKey
const multi = (e: MouseEvent) => (multiAlt ? e.altKey : ctrl(e))
const side = (e: MouseEvent) => (multiAlt ? ctrl(e) : e.altKey)
const color = (name: string) => 'var(--vscode-' + name.replaceAll('.', '-') + ')'
const rowElement = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLElement>('.monaco-list-row') : null
const rowId = (e: Event) => Number(rowElement(e.target)?.dataset.id)

function action(container: HTMLElement, id: number, command: string, label: string, icon: string) {
  const button = document.createElement('button')
  button.className = 'action codicon codicon-' + icon
  button.title = label
  button.setAttribute('aria-label', label)
  button.onmousedown = (e) => {
    e.preventDefault()
    e.stopPropagation()
  }
  button.onclick = (e) => {
    e.stopPropagation()
    send('command', { id, command })
  }
  container.append(button)
}

function renderRow({ element: id }: TreeElement<number>, _index: number, cell: HTMLElement) {
  const row = rows.get(id)!
  const line = rowElement(cell)!
  line.dataset.id = String(id)
  line.dataset.vscodeContext = JSON.stringify({
    webviewSection: row.context,
    resourcesRow: id,
    resourcesCanRename: row.resourcesCanRename,
    resourcesHasAlias: row.resourcesHasAlias,
    preventDefaultContextMenuItems: true,
  })
  cell.draggable = !!row.uri
  cell.replaceChildren()
  cell.title = row.tip ?? row.label
  const editing = !!edit && entry() === id
  const file = row.kind === 'file'
  const status = row.uri ? decorations.get(row.uri) : undefined
  if (row.icon && !file) {
    const icon = document.createElement('span')
    icon.className = 'codicon codicon-' + row.icon.replace('~spin', ' codicon-modifier-spin')
    if (row.color) icon.style.color = color(row.color)
    cell.append(icon)
  } else if (row.uri || editing) {
    const icon = fileIcon(row.label, !file, !!row.expanded, row.kind === 'project')
    if (icon) cell.append(icon)
  }
  const label = document.createElement('span')
  label.className = editing ? 'fieldAnchor' : 'label'
  cell.append(label)
  if (editing) return
  label.textContent = row.label
  if (status?.tint) label.style.color = color(status.tint)
  if (row.description) {
    const detail = document.createElement('span')
    detail.className = 'description'
    detail.textContent = row.description
    label.append(detail)
  }
  if (status?.badge) {
    const badge = document.createElement('span')
    badge.textContent = status.badge
    if (status.tint) badge.style.color = color(status.tint)
    badge.className = 'badge'
    cell.append(badge)
  }
  if (row.kind === 'pin') action(cell, id, 'unpin', tr('Remove from Favorites'), 'star-full')
  if (row.kind === 'host' || row.kind === 'connected') {
    action(cell, id, 'explore', tr('Open in Files'), 'files')
    if (row.kind === 'connected') action(cell, id, 'disconnect', tr('Disconnect'), 'debug-disconnect')
    else action(cell, id, 'connect', tr('Connect'), 'plug')
  }
}

const tree = new ObjectTree<number>(
  'Resources',
  root,
  { getHeight: () => 22, getTemplateId: () => 'file' },
  [
    {
      templateId: 'file',
      renderTemplate: (element) => element,
      renderElement: renderRow,
      disposeTemplate: (element) => element.replaceChildren(),
    },
  ],
  {
    identityProvider: { getId: String },
    keyboardNavigationLabelProvider: { getKeyboardNavigationLabel: (id) => rows.get(id)?.label ?? '' },
    accessibilityProvider: {
      getWidgetAriaLabel: () => (workspace ? tr('Resources Workspace') : tr('Resources Locations')),
      getAriaLabel: (id) => rows.get(id)?.label ?? '',
    },
    multipleSelectionSupport: true,
    multipleSelectionController: {
      isSelectionSingleChangeEvent: (e) => multi(e.browserEvent),
      isSelectionRangeChangeEvent: (e) => e.browserEvent.shiftKey,
    },
    expandOnDoubleClick: false,
    hideTwistiesOfChildlessElements: false,
  },
)
tree.style({
  listBackground: color('sideBar.background'),
  listHoverBackground: color('list.hoverBackground'),
  listHoverForeground: color('list.hoverForeground'),
  listActiveSelectionBackground: color('list.activeSelectionBackground'),
  listActiveSelectionForeground: color('list.activeSelectionForeground'),
  listInactiveSelectionBackground: color('list.inactiveSelectionBackground'),
  listInactiveSelectionForeground: color('list.inactiveSelectionForeground'),
  listFocusOutline: color('focusBorder'),
  treeIndentGuidesStroke: color('tree.indentGuidesStroke'),
  treeInactiveIndentGuidesStroke: color('tree.inactiveIndentGuidesStroke'),
})
tree.onDidChangeSelection(({ elements }) => {
  if (!updating) send('select', { ids: elements })
})
tree.onDidChangeFocus(({ elements, browserEvent }) => {
  if (!updating && browserEvent instanceof KeyboardEvent && !ctrl(browserEvent) && !browserEvent.shiftKey)
    tree.setSelection(elements)
})
tree.onDidChangeCollapseState(({ node }) => {
  if (!updating && node.element) send('expand', { id: node.element, expanded: !node.collapsed })
})
tree.onPointer(({ element: id, browserEvent: e }) => {
  if (
    !id ||
    (rows.get(id)?.expanded !== undefined && rows.get(id)?.kind !== 'host') ||
    e.button === 2 ||
    multi(e) ||
    e.shiftKey ||
    e.detail > 1 ||
    (double && !side(e))
  )
    return
  send('open', { id, preview: !side(e) && e.button === 0, side: side(e) })
})
tree.onMouseDblClick(({ element: id, browserEvent: e }) => {
  if (id && !e.shiftKey && !multi(e) && !(e.target as Element).closest('button,.monaco-tl-twistie'))
    send('open', { id, side: side(e) })
})
root.addEventListener(
  'contextmenu',
  (e) => {
    const id = rowId(e)
    if (id && id !== temporary && !tree.getSelection().includes(id)) tree.setSelection([id])
  },
  true,
)
root.addEventListener(
  'keydown',
  (e) => {
    const id = tree.getFocus()[0]
    if (!id || e.target instanceof HTMLButtonElement || e.isComposing) return
    // Webview focus can stay inside the frame after opening an editor in preview.
    // Consume file shortcuts here before VS Code forwards them to that editor.
    const key = e.key.toLowerCase()
    const command =
      key === 'f2'
        ? 'rename'
        : key === 'f5'
          ? 'refresh'
          : key === 'delete' || (e.metaKey && key === 'backspace')
            ? 'delete'
            : key === 'f' && e.shiftKey && e.altKey
              ? 'findInFolder'
              : key === 'c' && e.altKey && e.shiftKey && ctrl(e)
                ? 'copyRelativePath'
                : key === 'c' && e.altKey && (e.shiftKey || ctrl(e))
                  ? 'copyPath'
                  : ctrl(e) && !e.shiftKey && !e.altKey
                    ? ({ c: 'copy', x: 'cut', v: 'paste' } as Record<string, string>)[key]
                    : undefined
    if (command) {
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) send('command', { id, command })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      const row = rows.get(id)
      if (row?.expanded !== undefined && row.kind !== 'host') tree.toggleCollapsed(id)
      else send('open', { id, side: ctrl(e) })
    } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault()
      e.stopPropagation()
      const line = root.querySelector<HTMLElement>('[data-id="' + id + '"]')
      if (!line) return
      const box = line.getBoundingClientRect()
      line.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, clientX: box.left + 36, clientY: box.bottom }),
      )
    }
  },
  true,
)

// Preserve the input and IME session across virtual row recycling, directory
// refreshes and Git decorations. Only the anchor belongs to the virtual list.
const field = document.createElement('div')
field.className = 'inlineField'
const input = document.createElement('input'),
  error = document.createElement('div')
input.spellcheck = false
input.autocomplete = 'off'
input.setAttribute('aria-label', tr('Type a name. Enter to confirm, Escape to cancel.'))
error.id = 'nameError'
error.setAttribute('role', 'alert')
input.setAttribute('aria-describedby', error.id)
field.append(input, error)
function position() {
  if (!edit) return
  const anchor = root.querySelector<HTMLElement>('.fieldAnchor')
  field.hidden = !anchor
  if (!anchor) return
  const box = anchor.getBoundingClientRect()
  field.style.left = box.left + 'px'
  field.style.top = box.top + 'px'
  error.classList.toggle(
    'above',
    box.bottom + error.offsetHeight > innerHeight && box.top > error.offsetHeight,
  )
}
function invalid(message: string) {
  error.textContent = message
  input.setAttribute('aria-invalid', String(!!message))
  position()
  return !message
}
function validate() {
  if (!edit) return false
  try {
    if (edit.alias) {
      displayName(input.value)
      return invalid('')
    }
    const { parts, directory } = parseName(edit.action, input.value, edit.windows)
    const parent = edit.action === 'rename' ? parents.get(edit.id) : edit.id
    const key = (name: string) => (edit!.windows ? name.toLowerCase() : name)
    const existing = rows
      .get(parent!)
      ?.children?.find((row) => row.id !== edit!.id && key(row.label) === key(parts[0]))
    if (
      !(edit.action === 'rename' && rows.get(edit.id)?.kind === 'project') &&
      existing &&
      (parts.length === 1 || existing.kind === 'file')
    )
      return invalid(tr('An item named “{0}” already exists.', parts[0]))
    const anchor = root.querySelector('.fieldAnchor')
    if (anchor) {
      anchor.parentElement?.querySelector('.fileIcon')?.remove()
      const icon = fileIcon(parts.at(-1)!, edit.directory || directory, false)
      if (icon) anchor.before(icon)
    }
    return invalid('')
  } catch (e) {
    return invalid((e as Error).message)
  }
}
function startEditing(edit: Edit) {
  tree.reveal(entry())
  document.body.append(field)
  input.readOnly = false
  invalid('')
  inlineEdit(input, edit.name, edit.directory, validate, (accept) => {
    input.readOnly = true
    send('finish', { token: edit.token, name: accept ? input.value : undefined })
  })
}
tree.onDidScroll(position)
new ResizeObserver(() => {
  tree.layout(root.clientHeight, root.clientWidth)
  position()
}).observe(root)

const welcome = document.createElement('section')
welcome.textContent = tr('Add folders to this workspace profile.')
for (const [type, label] of [
  ['add', tr('Add Folder')],
  ['profiles', tr('Switch Profile')],
]) {
  const button = document.createElement('button')
  button.textContent = label
  button.onclick = () => send(type)
  welcome.append(button)
}
function elements(items: Row[], parent = 0): TreeElement<number>[] {
  return items.map((row) => {
    rows.set(row.id, row)
    parents.set(row.id, parent)
    const children = elements(row.children ?? [], row.id)
    if (edit?.id === row.id && edit.action !== 'rename') {
      const draft: Row = {
        id: temporary,
        kind: edit.directory ? 'folder' : 'file',
        label: '',
        context: 'draft',
      }
      children.unshift(...elements([draft], row.id))
    }
    return { element: row.id, collapsible: row.expanded !== undefined, collapsed: !row.expanded, children }
  })
}
window.addEventListener('message', ({ data: m }) => {
  if (m.type === 'options') {
    workspace = m.workspace
    multiAlt = m.multiAlt
    double = m.double
    document.body.classList.toggle('modern', m.modern)
    tree.updateOptions({
      indent: m.indent,
      renderIndentGuides: m.guides,
      expandOnlyOnTwistieClick: !!m.twistie,
      expandOnDoubleClick: !!m.twistie,
    })
  } else if (m.type === 'reveal') {
    if (edit || !tree.hasElement(m.id)) return
    updating = true
    try {
      tree.setSelection([m.id])
      tree.setFocus([m.id])
      tree.reveal(m.id)
    } finally {
      updating = false
    }
  } else if (m.type === 'decorations') {
    decorations = new Map(m.decorations)
    tree.rerender()
    position()
  } else if (m.type === 'icons') {
    setIcons(m.theme)
    tree.rerender()
    position()
  } else if (m.type === 'invalid' && m.token === edit?.token) {
    input.readOnly = false
    invalid(m.message)
    input.focus()
  } else if (m.type === 'rows') {
    const previous = edit
    const restore = previous && !m.edit && document.activeElement === input
    edit = m.edit
    if (!edit) field.remove()
    if (workspace && !m.rows.length) document.body.append(welcome)
    else welcome.remove()
    updating = true
    try {
      rows.clear()
      parents.clear()
      tree.setChildren(null, elements(m.rows))
      const ids = m.selected.filter((id: number) => tree.hasElement(id))
      tree.setSelection(ids)
      if (m.reveal || !tree.getFocus().length) tree.setFocus(ids)
      if (m.reveal && tree.hasElement(m.reveal)) tree.reveal(m.reveal)
    } finally {
      updating = false
    }
    if (edit && previous?.token !== edit.token) startEditing(edit)
    else if (restore) tree.domFocus()
    position()
  }
})
const dragType = 'application/vnd.resources.explorer'
root.addEventListener(
  'dragstart',
  (event) => {
    const id = rowId(event)
    if (!event.dataTransfer || !rows.get(id)?.uri) return
    const source = crypto.randomUUID()
    event.dataTransfer.setData(dragType, source)
    const ids = tree.getSelection().includes(id) ? tree.getSelection() : [id]
    event.dataTransfer.setData(
      'text/uri-list',
      ids
        .map((id) => rows.get(id)?.uri)
        .filter(Boolean)
        .join('\r\n'),
    )
    send('drag', { id, source })
  },
  true,
)
root.addEventListener('dragover', (event) => {
  if (event.dataTransfer?.types.some((t) => t === dragType || t === 'text/uri-list')) {
    event.preventDefault()
    rowElement(event.target)?.classList.add('drop')
  }
})
root.addEventListener('dragleave', (e) => rowElement(e.target)?.classList.remove('drop'))
root.addEventListener('drop', (e) => {
  e.preventDefault()
  rowElement(e.target)?.classList.remove('drop')
  send('drop', {
    id: rowId(e),
    source: e.dataTransfer?.getData(dragType),
    uris: e.dataTransfer?.getData('text/uri-list'),
  })
})
send('ready')
