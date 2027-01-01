// Entry point only for the isolated HMR extension host.
import * as v from 'vscode'
import { watchFile, unwatchFile } from 'node:fs'
import { join } from 'node:path'
import { activate as start } from '../../src/extension'

export function activate(context: v.ExtensionContext) {
  const marker = join(context.extensionPath, '.reload')
  let pending = false
  const zh = /^zh(?:$|-(?:CN|SG|Hans)(?:-|$))/i.test(v.env.language)
  const reload = zh ? '重新加载窗口' : 'Reload Window'
  const message = zh
    ? 'Resources 开发版已更新。重新加载调试窗口以应用更改。'
    : 'Resources development files changed. Reload the development window to apply them.'
  const changed = async (current: { mtimeMs: number }, previous: { mtimeMs: number }) => {
    if (pending || !current.mtimeMs || current.mtimeMs === previous.mtimeMs) return
    pending = true
    try {
      if ((await v.window.showInformationMessage(message, reload)) === reload)
        await v.commands.executeCommand('workbench.action.reloadWindow')
    } finally {
      pending = false
    }
  }
  watchFile(marker, { interval: 500, persistent: false }, changed)
  context.subscriptions.push({ dispose: () => unwatchFile(marker, changed) })
  return start(context)
}
