/*---------------------------------------------------------------------------------------------
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Licensed under the MIT License. See licenses/VSCode-MIT.txt.
 * Adapted from microsoft/vscode 661626d0e72f97806550790a98fb87116c9db825
 * src/vs/workbench/contrib/files/browser/views/explorerViewer.ts (renderInputBox)
 * src/vs/workbench/browser/parts/views/inlineEditInputBox.ts
 * Resources supplies a DOM input, synchronous validation and an asynchronous host commit.
 *--------------------------------------------------------------------------------------------*/
export function inlineEdit(
  input: HTMLInputElement,
  value: string,
  directory: boolean,
  validate: () => boolean,
  finish: (accept: boolean) => void,
) {
  const lastDot = value.lastIndexOf('.')
  input.value = value
  input.focus({ preventScroll: true })
  input.setSelectionRange(0, lastDot > 0 && !directory ? lastDot : value.length)
  let state: 'prefix' | 'all' | 'suffix' = 'prefix'
  input.onkeydown = (event) => {
    if (event.isComposing || event.keyCode === 229 || input.readOnly) return
    if (!['Enter', 'Escape', 'F2'].includes(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Enter') {
      if (validate()) finish(true)
    } else if (event.key === 'Escape') finish(false)
    else {
      const dot = input.value.lastIndexOf('.')
      if (directory || dot === -1) return
      if (state === 'prefix') {
        state = 'all'
        input.select()
      } else if (state === 'all') {
        state = 'suffix'
        input.setSelectionRange(dot + 1, input.value.length)
      } else {
        state = 'prefix'
        input.setSelectionRange(0, dot)
      }
    }
  }
  input.oninput = (event) => {
    if (!(event as InputEvent).isComposing) validate()
  }
  input.onblur = () =>
    setTimeout(() => {
      if (
        !input.isConnected ||
        input.readOnly ||
        document.activeElement === input ||
        document.body.classList.contains('vscode-context-menu-visible')
      )
        return
      finish(validate())
    })
}
