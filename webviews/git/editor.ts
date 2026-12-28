import { editor, languages } from 'monaco-editor/editor/editor.api.js'
import '../../node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.css'
import 'monaco-editor/basic-languages/monaco.contribution.js'
import 'monaco-editor/editor/browser/coreCommands.js'
import 'monaco-editor/editor/contrib/find/browser/findController.js'
import 'monaco-editor/editor/contrib/clipboard/browser/clipboard.js'
import 'monaco-editor/editor/contrib/tokenization/browser/tokenization.js'
import type { LineRange } from '../../src/git/stashModel'

declare const __MONACO_WORKER__: string
const source = URL.createObjectURL(new Blob([__MONACO_WORKER__], { type: 'text/javascript' }))
Object.assign(globalThis, {
  MonacoEnvironment: { getWorker: () => new Worker(source, { name: 'resources-git' }) },
})

// Read the active webview theme again when the user switches VS Code themes.
// The standalone editor expects hex colors, including alpha for diff overlays.
function theme() {
  const body = document.body,
    css = getComputedStyle(body)
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  const colors: Record<string, string> = {}
  for (const id of [
    'editor.background',
    'editor.foreground',
    'editor.selectionBackground',
    'editor.inactiveSelectionBackground',
    'editorLineNumber.foreground',
    'editorLineNumber.activeForeground',
    'editorGutter.background',
    'editorWhitespace.foreground',
    'editorIndentGuide.background1',
    'editorIndentGuide.activeBackground1',
    'editor.findMatchBackground',
    'editor.findMatchHighlightBackground',
    'focusBorder',
    'scrollbarSlider.background',
    'scrollbarSlider.hoverBackground',
    'scrollbarSlider.activeBackground',
    'diffEditor.insertedTextBackground',
    'diffEditor.removedTextBackground',
    'diffEditor.insertedLineBackground',
    'diffEditor.removedLineBackground',
    'diffEditor.diagonalFill',
    'diffEditorGutter.insertedLineBackground',
    'diffEditorGutter.removedLineBackground',
    'diffEditor.unchangedRegionBackground',
    'diffEditor.unchangedRegionForeground',
    'diffEditor.border',
    'diffEditorOverview.insertedForeground',
    'diffEditorOverview.removedForeground',
  ]) {
    const value = css.getPropertyValue('--vscode-' + id.replaceAll('.', '-')).trim()
    if (!value || !CSS.supports('color', value)) continue
    canvas.clearRect(0, 0, 1, 1)
    canvas.fillStyle = value
    canvas.fillRect(0, 0, 1, 1)
    colors[id] =
      '#' + Array.from(canvas.getImageData(0, 0, 1, 1).data, (n) => n.toString(16).padStart(2, '0')).join('')
  }
  const base = body.classList.contains('vscode-high-contrast-light')
    ? 'hc-light'
    : body.classList.contains('vscode-high-contrast')
      ? 'hc-black'
      : body.classList.contains('vscode-light')
        ? 'vs'
        : 'vs-dark'
  editor.defineTheme('resources-git', { base, inherit: true, colors, rules: [] })
  editor.setTheme('resources-git')
  return {
    fontFamily: css.getPropertyValue('--vscode-editor-font-family').trim() || 'Consolas, monospace',
    fontSize: parseFloat(css.getPropertyValue('--vscode-editor-font-size')) || 13,
    fontWeight: css.getPropertyValue('--vscode-editor-font-weight').trim() || 'normal',
  }
}

function language(file: string) {
  const name = file.split('/').at(-1)!.toLowerCase()
  if (/\.(jsonc?|ipynb|code-workspace)$/.test(name)) return 'javascript'
  return (
    languages
      .getLanguages()
      .find(
        (l) =>
          l.filenames?.some((f) => f.toLowerCase() === name) ||
          l.extensions?.some((ext) => name.endsWith(ext)),
      )?.id || 'plaintext'
  )
}

export function snapshot(root: HTMLElement, file: string, content: string) {
  const model = editor.createModel(content, language(file))
  const preview = editor.create(root, {
    ...theme(),
    theme: 'resources-git',
    model,
    automaticLayout: true,
    readOnly: true,
    domReadOnly: true,
    autoDetectHighContrast: false,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    glyphMargin: false,
    links: false,
    stickyScroll: { enabled: false },
    padding: { top: 6, bottom: 6 },
  })
  const observer = new MutationObserver(() => preview.updateOptions(theme()))
  observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-vscode-theme-id'] })
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
  return () => {
    observer.disconnect()
    preview.dispose()
    model.dispose()
  }
}

export function create(root: HTMLElement, side: boolean) {
  const diff = editor.createDiffEditor(root, {
    ...theme(),
    theme: 'resources-git',
    autoDetectHighContrast: false,
    automaticLayout: true,
    readOnly: true,
    originalEditable: false,
    domReadOnly: true,
    renderSideBySide: side,
    useInlineViewWhenSpaceIsLimited: false,
    renderMarginRevertIcon: false,
    renderGutterMenu: false,
    enableSplitViewResizing: true,
    renderOverviewRuler: true,
    ignoreTrimWhitespace: false,
    hideUnchangedRegions: { enabled: true, contextLineCount: 3, minimumLineCount: 5 },
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    glyphMargin: false,
    folding: false,
    renderLineHighlight: 'none',
    links: false,
    fixedOverflowWidgets: true,
    stickyScroll: { enabled: false },
    padding: { top: 6, bottom: 6 },
  })
  const observer = new MutationObserver(() => diff.updateOptions(theme()))
  observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-vscode-theme-id'] })
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
  let current: editor.IDiffEditorModel | undefined
  const clear = () => {
    diff.setModel(null)
    current?.original.dispose()
    current?.modified.dispose()
    current = undefined
  }
  return {
    selectedLines(target: Node) {
      const original = diff.getOriginalEditor()
      const side = original.getDomNode()?.contains(target) ? 'original' : 'modified'
      const pane = side === 'original' ? original : diff.getModifiedEditor()
      const selected = (pane.getSelections() || []).filter((s) => !s.isEmpty())
      const lines: LineRange[] = selected.map((s) => ({
        side,
        start: s.startLineNumber,
        end: s.endLineNumber - Number(s.endColumn === 1 && s.endLineNumber > s.startLineNumber),
      }))
      const model = pane.getModel()
      return { lines, text: selected.map((s) => model?.getValueInRange(s) || '').join('\n') }
    },
    show(file: string, old: string, original: string, modified: string) {
      clear()
      current = {
        original: editor.createModel(original, language(old || file)),
        modified: editor.createModel(modified, language(file)),
      }
      // Leave a digit of space between the two inline line numbers even far down a folded file.
      const lines = Math.max(current.original.getLineCount(), current.modified.getLineCount())
      diff.updateOptions({ lineNumbersMinChars: Math.max(3, String(lines).length + 1) })
      diff.setModel(current)
      void diff.revealFirstDiff()
    },
    layout: (renderSideBySide: boolean) => diff.updateOptions({ renderSideBySide }),
    jump: (to: 'previous' | 'next') => diff.goToDiff(to),
    dispose() {
      observer.disconnect()
      clear()
      diff.dispose()
    },
  }
}
