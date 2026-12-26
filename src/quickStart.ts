import * as v from 'vscode'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { report, settings } from './core/connections'
import { tr } from './i18n'

const keys = [
  'files.integrateInExplorer',
  'files.autoReveal',
  'sshConfig',
  'interval',
  'backgroundInterval',
  'remote.autoMonitor',
  'git.autoFetch',
  'git.authorization',
]

export function registerQuickStart(
  ctx: v.ExtensionContext,
  create: (kind: string, title: string) => v.WebviewPanel,
  render: (web: v.Webview, root: v.Uri, kind: string) => void,
) {
  let current: v.WebviewPanel | undefined
  function open() {
    if (current) return current.reveal()
    const panel = create('quickStart', tr('Resources Quick Start'))
    current = panel
    const refresh = () => {
      const config = settings()
      const values = Object.fromEntries(
        keys.map((key) => {
          const value = config.get(key)
          return [key, key === 'sshConfig' ? !!value : value]
        }),
      )
      void panel.webview.postMessage({ type: 'settings', values })
    }
    const changes = v.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('personalResources')) refresh()
    })
    panel.onDidDispose(() => {
      changes.dispose()
      current = undefined
    })
    panel.webview.onDidReceiveMessage(async (message) => {
      try {
        switch (message?.type) {
          case 'ready':
            return refresh()
          case 'close':
            return panel.dispose()
          case 'setting':
            if (keys.includes(message.key))
              await v.commands.executeCommand(
                'workbench.action.openSettings',
                '@id:personalResources.' + message.key,
              )
            return
          case 'files':
            await v.commands.executeCommand(
              settings().get('files.integrateInExplorer')
                ? 'personalResources.explorerFiles.focus'
                : 'personalResources.files.focus',
            )
            return
          case 'monitor':
            await v.commands.executeCommand('personalResources.monitor.focus')
            return
          case 'git':
            await v.commands.executeCommand('workbench.view.scm')
            return
          case 'tunnels':
            await v.commands.executeCommand('personalResources.forward')
            return
          case 'guide':
            await v.commands.executeCommand(
              'markdown.showPreview',
              v.Uri.joinPath(ctx.extensionUri, 'docs', 'README.md'),
            )
            return
          case 'settings':
            await v.commands.executeCommand('workbench.action.openSettings', '@ext:personal.resources')
        }
      } catch (error) {
        report(error)
      }
    })
    render(panel.webview, ctx.extensionUri, 'quickStart')
  }

  // Only the foreground window should claim the tour, even on multi-window restore.
  let disposed = false
  const firstRun = async () => {
    const dir = ctx.globalStorageUri.fsPath
    await mkdir(dir, { recursive: true })
    try {
      await writeFile(join(dir, 'quick-start.seen'), '', { flag: 'wx' })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return
      throw err
    }
    if (!disposed) open()
  }
  ctx.subscriptions.push(v.commands.registerCommand('personalResources.quickStart', open), {
    dispose() {
      disposed = true
      current?.dispose()
    },
  })
  const show = () => void firstRun().catch((err) => console.warn('Resources Quick Start', err))
  if (v.window.state.focused) show()
  else {
    const focus = v.window.onDidChangeWindowState((state) => {
      if (!state.focused) return
      focus.dispose()
      show()
    })
    ctx.subscriptions.push(focus)
  }
}
