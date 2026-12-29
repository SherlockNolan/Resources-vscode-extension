import { tr, displayLanguage } from '../i18n'
import * as v from 'vscode'
import { homedir } from 'node:os'
import type { Action, Entry, Location } from '../types'
import { confirm, Operations } from '../operations'
import { Storage, basename, child, parent, contains, topLevel } from './storage'
import { uri, RemoteFiles } from './provider'
import { Tree } from './tree'
import { FileClipboard } from './clipboard'
import { Transfers } from './transfers'

export class FileActions {
  constructor(
    private fs: Storage,
    private provider: RemoteFiles,
    private transfers: Transfers,
    private tree: Tree,
    private ops: Operations,
    private browse: (folder: Location, search?: boolean) => void,
    private refresh: () => void,
    private clipboard = new FileClipboard(),
  ) {}
  async run(action: Action, folder: Location, items: Location[]): Promise<unknown> {
    const selected = items[0],
      loc = selected || folder
    if (loc.host && action !== 'unpin') this.fs.get(loc.host)
    switch (action) {
      case 'copy':
      case 'cut':
        if (!items.length) return
        await this.clipboard.copy(items, action === 'cut')
        v.window.setStatusBarMessage(
          action === 'cut'
            ? tr('Resources · Cut {0} items', items.length)
            : tr('Resources · Copied {0} items', items.length),
          3000,
        )
        return
      case 'paste': {
        const held = await this.clipboard.paste()
        this.transfers.add(held.items, folder, held.move, held.complete)
        return
      }
      case 'copyPath':
        return v.env.clipboard.writeText(loc.path)
      case 'upload':
      case 'download': {
        const upload = action === 'upload'
        const choice = upload
          ? await v.window.showQuickPick([tr('Upload Files'), tr('Upload Folders')])
          : tr('Download')
        if (!choice) return
        const targets = await v.window.showOpenDialog({
          defaultUri: v.Uri.file(homedir()),
          canSelectFiles: choice === tr('Upload Files'),
          canSelectFolders: choice !== tr('Upload Files'),
          canSelectMany: upload,
          title: upload ? choice : tr('Select a local destination folder'),
          openLabel: upload ? tr('Upload') : tr('Save Here'),
        })
        if (!targets?.length) return
        if (targets.some((t) => t.scheme !== 'file'))
          throw new Error(tr('Choose a local folder or use copy and paste in Files'))
        const local = targets.map((t) => ({ host: '', path: t.fsPath }))
        if (upload) this.transfers.add(local, folder)
        else this.transfers.add(items, local[0])
        return
      }
      case 'properties': {
        const stat = await this.fs.stat(loc)
        const mode = (stat.mode & 0o777).toString(8).padStart(3, '0')
        const change = loc.host && !stat.link ? [tr('Change Permissions')] : []
        const result = await v.window.showInformationMessage(
          basename(loc),
          {
            modal: true,
            detail: [
              loc.host || tr('Local'),
              loc.path,
              stat.size + ' B',
              new Date(stat.mtime).toLocaleString(displayLanguage()),
              loc.host ? tr('Permissions ') + mode : '',
            ].join('\n'),
          },
          ...change,
        )
        if (result === tr('Change Permissions')) {
          const next = await v.window.showInputBox({
            title: tr('Octal Permissions'),
            value: mode,
            validateInput: (s) => (/^[0-7]{3}$/.test(s) ? null : tr('Enter a three-digit octal permission')),
          })
          if (next) await this.fs.chmod(loc, parseInt(next, 8))
        }
        break
      }
      case 'pin':
      case 'unpin':
        await this.tree.pin(loc, action === 'pin')
        break
      case 'terminal':
        return this.ops.terminal(folder)
      case 'reveal':
        return this.browse(parent(loc))
      case 'search':
      case 'explore':
        return this.browse(folder, action === 'search')
      case 'newFolder':
      case 'newFile':
      case 'rename': {
        const rename = action === 'rename'
        const name = await v.window.showInputBox({
          title: rename ? tr('Rename') : action === 'newFile' ? tr('New File') : tr('New Folder'),
          value: rename ? basename(loc) : '',
          prompt: folder.path,
        })
        if (!name) return
        const dest = child(rename ? parent(loc) : folder, name)
        if (rename) {
          if (contains(loc, parent(loc))) throw new Error(tr('Cannot rename the root folder'))
          const edits = new v.WorkspaceEdit()
          edits.renameFile(uri(loc), uri(dest), { overwrite: false })
          if (!(await v.workspace.applyEdit(edits))) throw new Error(tr('Could not rename the item'))
        } else if (action === 'newFolder') await this.fs.mkdir(dest)
        else {
          await this.fs.save(dest, new Uint8Array(), true, false)
          this.provider.notify(dest, v.FileChangeType.Created)
          await this.open(dest)
        }
        break
      }
      case 'delete': {
        const targets = topLevel(items)
        if (!targets.length) return
        if (targets.some((item) => contains(item, parent(item))))
          throw new Error(tr('Cannot delete the root folder'))
        if (
          !(await confirm(
            tr('Delete {0} items?', targets.length),
            tr('Remote files will be deleted permanently. Local files will be moved to the Recycle Bin.\n') +
              targets.map((t) => (t.host || tr('Local')) + ' · ' + t.path).join('\n'),
            tr('Delete'),
          ))
        )
          return
        try {
          for (const target of targets) {
            if (target.host) await this.fs.remove(target)
            else await v.workspace.fs.delete(uri(target), { recursive: true, useTrash: true })
            this.provider.notify(target, v.FileChangeType.Deleted)
          }
        } finally {
          this.refresh()
        }
        return
      }
      case 'open':
        return this.open(loc)
    }
    this.refresh()
  }
  async open(loc: Location): Promise<unknown> {
    const info = await this.fs.stat(loc, true)
    if (info.directory) return this.browse(loc)
    const native = uri(loc).scheme === 'vscode-remote'
    const target = !native && (await this.fs.stat(loc)).link ? await this.fs.real(loc) : loc
    if (info.size > 32 * 1024 * 1024 && loc.host && !native) {
      const choice = await v.window.showQuickPick([tr('Preview Last 256 KiB'), tr('Download to Local')])
      if (choice === tr('Download to Local')) return this.run('download', parent(loc), [loc])
      if (!choice) return
      const content = (await this.fs.read(target, 262144, true)).toString('utf8')
      return v.window.showTextDocument(await v.workspace.openTextDocument({ content }), { preview: true })
    }
    const line = (loc as Entry).line
    const options: v.TextDocumentShowOptions = { preview: false }
    if (line) options.selection = new v.Range(line - 1, 0, line - 1, 0)
    await v.commands.executeCommand('vscode.open', uri(target), options)
    await this.tree.visited(parent(target))
  }
}
