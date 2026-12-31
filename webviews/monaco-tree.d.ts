// Monaco ships the VS Code base tree implementation without its internal .d.ts.
// Limit this adapter to the small subset the Explorer uses.
declare module 'monaco-editor/base/browser/ui/tree/objectTree.js' {
  interface TreeElement<T> {
    element: T
    collapsible: boolean
    collapsed: boolean
    children?: TreeElement<T>[]
  }
  export class ObjectTree<T> {
    constructor(
      user: string,
      root: HTMLElement,
      delegate: { getHeight(): number; getTemplateId(): string },
      renderers: {
        templateId: string
        renderTemplate(container: HTMLElement): HTMLElement
        renderElement(node: TreeElement<T>, index: number, container: HTMLElement): void
        disposeTemplate(container: HTMLElement): void
      }[],
      options: {
        identityProvider: { getId(item: T): string }
        keyboardNavigationLabelProvider: { getKeyboardNavigationLabel(item: T): string }
        accessibilityProvider: { getAriaLabel(item: T): string; getWidgetAriaLabel(): string }
        multipleSelectionController: {
          isSelectionSingleChangeEvent(e: { browserEvent: MouseEvent }): boolean
          isSelectionRangeChangeEvent(e: { browserEvent: MouseEvent }): boolean
        }
        multipleSelectionSupport: boolean
        expandOnDoubleClick: boolean
        hideTwistiesOfChildlessElements: boolean
      },
    )
    onDidChangeSelection(handler: (event: { elements: T[] }) => void): void
    onDidChangeFocus(handler: (event: { elements: T[]; browserEvent?: Event }) => void): void
    onDidChangeCollapseState(handler: (event: { node: TreeElement<T> }) => void): void
    onDidScroll(handler: () => void): void
    onPointer(handler: (event: { element: T; browserEvent: MouseEvent }) => void): void
    onMouseDblClick(handler: (event: { element: T; browserEvent: MouseEvent }) => void): void
    style(styles: Record<string, string>): void
    updateOptions(options: Record<string, unknown>): void
    setChildren(parent: T | null, items: TreeElement<T>[]): void
    rerender(): void
    layout(height: number, width: number): void
    getFocus(): T[]
    getSelection(): T[]
    setFocus(ids: T[]): void
    setSelection(ids: T[]): void
    domFocus(): void
    toggleCollapsed(id: T): void
    reveal(id: T): void
    hasElement(id: T): boolean
  }
}
