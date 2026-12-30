import * as v from 'vscode'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { tr } from '../i18n'
import { configPath } from '../core/ssh'

export async function sshConfiguration(config: string, add: boolean) {
  const command = add ? 'opensshremotes.addNewSshHost' : 'opensshremotes.openConfigFile'
  if ((await v.commands.getCommands(true)).includes(command)) {
    await v.commands.executeCommand(command)
    return
  }

  // Remote-SSH is optional. Offer the same destinations without writing a file on selection.
  const system =
    process.platform === 'win32'
      ? path.join(process.env.ProgramData || 'C:\\ProgramData', 'ssh', 'ssh_config')
      : '/etc/ssh/ssh_config'
  const paths = new Set([configPath(config), configPath(''), system])
  const pick = await v.window.showQuickPick(
    [
      ...Array.from(paths, (label) => ({ label, action: 'file' })),
      {
        label: tr('Settings'),
        description: tr('Specify a custom SSH configuration file'),
        action: 'settings',
      },
      { label: tr('Help'), description: tr('About SSH configuration files'), action: 'help' },
    ],
    { placeHolder: tr('Select SSH configuration file to update') },
  )
  if (!pick) return
  if (pick.action === 'settings') {
    await v.commands.executeCommand('workbench.action.openSettings', 'personalResources.sshConfig')
    return
  }
  if (pick.action === 'help') {
    await v.env.openExternal(
      v.Uri.parse('https://code.visualstudio.com/docs/remote/ssh#_remember-hosts-and-advanced-settings'),
    )
    return
  }
  const file = v.Uri.file(pick.label)
  const editor = await v.window.showTextDocument(
    await v.workspace.openTextDocument(existsSync(file.fsPath) ? file : file.with({ scheme: 'untitled' })),
  )
  if (add) {
    const doc = editor.document
    const end = doc.lineAt(doc.lineCount - 1).range.end
    const snippet = new v.SnippetString(doc.getText() ? '\n\n' : '')
    snippet
      .appendText('Host ')
      .appendPlaceholder('alias')
      .appendText('\n    HostName ')
      .appendPlaceholder('hostname')
      .appendText('\n    User ')
      .appendPlaceholder('user')
      .appendText('\n')
    await editor.insertSnippet(snippet, end)
  }
}
