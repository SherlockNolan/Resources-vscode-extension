import * as v from 'vscode'
import { tr, displayLanguage } from '../i18n'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { TextDecoder } from 'node:util'
import { promises as localFS } from 'node:fs'
import { basename, child, digest, parent, type Storage } from './storage'
import type { Connections } from '../core/connections'
import { settings, safely } from '../core/connections'
import type { Location, TransferInfo } from '../types'
import { authority, scheme, uri, type RemoteFiles } from './provider'
import { onWindows, hostCopy } from './hostOps'
import { type Relay } from './transfers'
import { type Tree, type Item } from './tree'
import { confirm, type Operations } from '../operations'

const mb = (n?: number) =>
  n === undefined
    ? tr('Unknown')
    : (n / 1e6).toLocaleString(displayLanguage(), { maximumFractionDigits: 3 }) + ' MB'
export async function confirmRelay({ sources, destination, bytes, total, count, seconds }: Relay) {
  const speed = seconds > 0 ? bytes / seconds : 0
  const eta =
    total !== undefined && speed ? Math.max(0, Math.ceil((total - bytes) / speed)) + ' s' : tr('Unknown')
  const route =
    sources
      .slice(0, 10)
      .map((s) => s.host + ' · ' + s.path)
      .join('\n') + (sources.length > 10 ? '\n… +' + (sources.length - 10) : '')
  const detail = [
    route,
    '↓ ' + tr('This computer · streamed in memory, no local staging file'),
    '↓ ' + destination.host + ' · ' + destination.path,
    '',
    tr('{0} files · {1} download + {1} upload', total === undefined ? '≥ ' + count : count, mb(total)),
    ...(seconds
      ? [tr('Already relayed {0} in {1} s · {2}/s · ETA {3}', mb(bytes), Math.round(seconds), mb(speed), eta)]
      : []),
  ].join('\n')
  return confirm(
    seconds ? tr('Slow relay paused. Continue?') : tr('Relay between servers through this computer?'),
    detail,
    tr('Continue'),
  )
}
export function showTask(task: TransferInfo, sessions: Connections) {
  const host = task.host,
    perf = sessions.monitor(host)?.model?.performance
  const missing = tr('Unknown')
  return v.window.showInformationMessage(task.name, {
    modal: true,
    detail: [
      task.error || tr(task.status),
      task.phase,
      host || tr('Local'),
      !task.kind ? mb(task.bytes) + ' / ' + mb(task.total) + ' · ' + mb(task.speed) + '/s' : '',
      task.updated
        ? tr('Last progress · {0}', new Date(task.updated).toLocaleTimeString(displayLanguage()))
        : '',
      tr('Latency · {0}', perf?.sshTraffic?.latencyText || missing),
      tr('Load · {0}', perf?.cpu.loadAverage.oneMinute || missing),
      tr('Disk · {0}', perf?.disks.map((d) => d.mount + ' ' + d.pct + '%').join(' · ') || missing),
    ]
      .filter(Boolean)
      .join('\n'),
  })
}

type Render = (web: v.Webview, root: v.Uri, kind: string) => void
function logPage(ctx: v.ExtensionContext, sessions: Connections, fs: Storage, loc: Location, render: Render) {
  const page = v.window.createWebviewPanel(
    'personalResources.log',
    tr('Log · {0}', basename(loc)),
    v.ViewColumn.Active,
    { retainContextWhenHidden: true },
  )
  page.iconPath = v.Uri.joinPath(ctx.extensionUri, 'resources', 'files.svg')
  let paused = false,
    closed = false,
    busy = false,
    offset = 0,
    stamp = '',
    first = true,
    decoder = new TextDecoder(),
    timer: NodeJS.Timeout | undefined
  const web = page.webview
  const post = (type: string, text = '') =>
    void web.postMessage({ type, text, limit: settings().get('files.logLines', 5000) })
  const session = loc.host ? sessions.get(loc.host) : undefined
  const stop = () => {
    closed = true
    clearInterval(timer)
    listener.dispose()
  }
  const listener = sessions.onChange(() => {
    if (session && (!session.online || session !== sessions.all.get(loc.host))) {
      stop()
      post('stopped', tr('Disconnected'))
    }
  })
  async function poll() {
    if (busy || paused || closed) return
    busy = true
    try {
      const file = await fs.stat(loc)
      if (file.link || file.directory || (file.mode & 0o170000) !== 0o100000)
        throw Error(tr('Only regular files can be read'))
      const token = !session
        ? String((await localFS.stat(loc.path)).ino)
        : session.windows
          ? await onWindows(
              session,
              '[Console]::Write((Get-Item -LiteralPath $args[0]).CreationTimeUtc.Ticks)',
              [loc.path.slice(1)],
            )
          : (await session.exec('stat', ['-c', '%d:%i', '--', loc.path])).stdout.trim()
      if (closed || paused) return
      if (first || token !== stamp || offset > file.size) {
        if (!first) post('append', '\n── ' + tr('Log rotated or truncated') + ' ──\n')
        offset = Math.max(0, file.size - 262144)
        stamp = token
        first = false
        decoder = new TextDecoder()
      }
      for await (const chunk of fs.chunks(loc, Math.min(file.size - offset, 524288), offset)) {
        if (paused || closed) return
        offset += chunk.length
        post('append', decoder.decode(chunk, { stream: true }))
      }
    } catch (e: any) {
      if (!closed) post('notice', e.message)
    } finally {
      busy = false
    }
  }
  web.onDidReceiveMessage((m) => {
    if (m.type === 'ready') {
      post('source', (loc.host || tr('Local')) + ' · ' + loc.path)
      clearInterval(timer)
      timer = setInterval(poll, 1500)
      void poll()
    }
    if (m.type === 'pause') {
      paused = !!m.paused
      if (!paused) void poll()
    }
  })
  page.onDidDispose(stop)
  render(web, ctx.extensionUri, 'followLog')
}

export function registerFileTools(
  ctx: v.ExtensionContext,
  sessions: Connections,
  fs: Storage,
  tree: Tree,
  ops: Operations,
  provider: RemoteFiles,
  render: Render,
  register: (name: string, handler: (...args: any[]) => unknown) => unknown,
) {
  const backupRoot = (file: Location) => child(parent(file), '.resources-backups')
  const prefix = (file: Location) => digest(Buffer.from(basename(file))).slice(0, 32) + '-'
  async function versions(file: Location) {
    const root = backupRoot(file),
      dir = await fs.existing(root)
    if (!dir) return []
    if (dir.link || !dir.directory) throw Error(tr('Invalid backup directory'))
    return (await fs.list(root))
      .filter(
        (row) =>
          !row.link &&
          !row.directory &&
          row.name.startsWith(prefix(file)) &&
          /^\d{13}-[0-9a-f-]{36}$/.test(row.name.slice(33)),
      )
      .sort((a, b) => b.name.localeCompare(a.name))
  }
  fs.beforeOverwrite = async (file, signal) => {
    const cfg = v.workspace.getConfiguration('personalResources.files', uri(file))
    const overrides = cfg.get<Record<string, number>>('backupCountByServer', {})
    const limit = Object.hasOwn(overrides, file.host)
      ? overrides[file.host]
      : cfg.get<number>('backupCount', 0)
    if (!Number.isInteger(limit) || limit < 1 || file.path.split('/').includes('.resources-backups')) return
    const root = backupRoot(file)
    if (!(await fs.existing(root))) {
      await fs.mkdir(root)
      if (!fs.get(file.host).windows) await fs.chmod(root, 0o700)
    }
    await versions(file)
    const target = child(root, prefix(file) + Date.now() + '-' + randomUUID())
    await hostCopy(fs, file, target, undefined, false, signal ?? new AbortController().signal)
    for (const row of (await versions(file)).slice(limit)) await fs.removeOne(row)
  }
  const tools = async (action: string, loc: Location) => {
    if (action === 'followLog') return logPage(ctx, sessions, fs, loc, render)
    if (!loc.host) throw Error(tr('Select a remote file'))
    if (action === 'compareLocal') {
      const selected = await v.window.showOpenDialog({
        canSelectMany: false,
        canSelectFiles: true,
        canSelectFolders: false,
        defaultUri: v.Uri.file(homedir()),
      })
      if (selected?.[0])
        await v.commands.executeCommand(
          'vscode.diff',
          selected[0],
          uri(loc),
          basename(loc) + ' · ' + loc.host,
        )
    } else if (action === 'fileBackups') {
      const list = await versions(loc)
      if (!list.length) {
        void v.window.showInformationMessage(
          tr('No backups. Set Resources › Files: Backup Count to enable them.'),
        )
        return
      }
      const choice = await v.window.showQuickPick(
        list.map((file) => ({
          label: new Date(+file.name.slice(33, 46)).toLocaleString(displayLanguage()),
          description: mb(file.size),
          file,
        })),
        { title: tr('Compare a Backup') },
      )
      if (!choice) return
      const original = await fs.stat(loc)
      if (original.link || original.directory) throw Error(tr('Select a regular file to edit'))
      // Only an explicit restore rewrites the live file.
      await v.commands.executeCommand(
        'vscode.diff',
        uri(choice.file),
        uri(loc),
        choice.label + ' ↔ ' + basename(loc),
      )
      const restore = tr('Restore Backup')
      const pick = await v.window.showWarningMessage(
        tr('Review this version before restoring {0}', loc.path),
        restore,
      )
      if (pick !== restore || !(await confirm(restore, loc.host + ' · ' + loc.path + '\n' + choice.label)))
        return
      if (v.workspace.textDocuments.some((d) => d.uri.toString() === uri(loc).toString() && d.isDirty))
        throw Error(tr('Save or discard the open edits before restoring'))
      const now = await fs.stat(choice.file)
      if (now.link || now.mtime !== choice.file.mtime || now.size !== choice.file.size)
        throw Error(tr('The file changed'))
      await hostCopy(fs, choice.file, loc, original, false, new AbortController().signal)
      provider.notify(loc)
    }
  }
  for (const action of ['compareLocal', 'fileBackups', 'followLog'])
    register(action, (arg?: Item | v.Uri) => {
      const doc = arg instanceof v.Uri ? arg : v.window.activeTextEditor?.document.uri
      const loc = arg && 'loc' in arg && arg.loc ? arg.loc : doc && provider.locate(doc)
      if (!loc) throw Error(tr('Select a file'))
      return tools(action, loc)
    })
  async function review(doc: v.TextDocument) {
    if (doc.uri.scheme !== scheme || !doc.isDirty) return
    const loc = provider.locate(doc.uri)
    const bytes = await fs.read(loc)
    if (doc.isClosed || !doc.isDirty || !provider.diverged(doc.uri, bytes)) return
    const snapshot = await v.workspace.openTextDocument({
      content: bytes.toString('utf8'),
      language: doc.languageId,
    })
    await v.commands.executeCommand(
      'vscode.diff',
      snapshot.uri,
      doc.uri,
      tr('Remote ↔ Unsaved edits · {0}', basename(loc)),
      { preview: false },
    )
    const accept = tr('Use Reviewed Version as Save Base')
    const pick = await v.window.showWarningMessage(
      tr(
        'Review both versions. Keep your edits and allow the next explicit save against this remote version?',
      ),
      accept,
    )
    if (pick === accept && !doc.isClosed && doc.isDirty) provider.reviewed(doc.uri, bytes)
  }
  const online = new Set(sessions.online().map((s) => s.host))
  ctx.subscriptions.push(
    sessions.onChange((host) => {
      if (!host) return
      if (!sessions.all.get(host)?.online) {
        online.delete(host)
        return
      }
      if (online.has(host)) return
      online.add(host)
      for (const d of v.workspace.textDocuments)
        if (d.isDirty && d.uri.authority === authority(host)) safely(review(d))
    }),
  )
  register('reviewRemote', async (resource?: v.Uri) => {
    const doc =
      resource instanceof v.Uri
        ? v.workspace.textDocuments.find((d) => d.uri.toString() === resource.toString())
        : v.window.activeTextEditor?.document
    if (!doc || doc.uri.scheme !== scheme) return
    const host = sessions.aliases.find((h) => authority(h) === doc.uri.authority)
    if (!host) throw Error(tr('Select a remote file'))
    if (!sessions.all.get(host)?.online) {
      await sessions.connect(host)
      return
    }
    await review(doc)
  })
  async function snippets(runNew = false, profileId = tree.profiles.active.id, selectedId?: string) {
    const profile = tree.profiles.all.find((p) => p.id === profileId)
    if (!profile) return
    const rows = tree.resources.library('snippets').filter((s) => profile.snippets?.includes(s.id))
    const choice =
      selectedId !== undefined
        ? { key: selectedId }
        : await v.window.showQuickPick(
            [
              ...(runNew ? [{ label: tr('New Batch Command'), key: 'batch' }] : []),
              { label: tr('New Snippet…'), key: '' },
              ...rows.map((s) => ({ label: s.name, description: s.cwd, key: s.id })),
            ],
            { title: tr('Command Snippets') + ' · ' + tree.profiles.title(profile) },
          )
    if (!choice) return
    if (choice.key === 'batch' && runNew) return ops.batch()
    const old = rows.find((x) => x.id === choice.key)
    if (choice.key && !old) return
    if (old) {
      const what = await v.window.showQuickPick(
        [...(profileId === tree.profiles.active.id ? [tr('Run')] : []), tr('Edit'), tr('Delete')],
        { title: old.name },
      )
      if (!what) return
      if (what === tr('Run')) return ops.batch(old)
      if (what === tr('Delete')) {
        if (await confirm(tr('Delete from all profiles?'), old.name))
          await tree.resources.delete('snippets', old.id)
        return
      }
    }
    const name = await v.window.showInputBox({ title: tr('Snippet name'), value: old?.name })
    if (!name?.trim()) return
    const command = await v.window.showInputBox({
      title: tr('Command · stored locally, omit secrets'),
      value: old?.command,
      ignoreFocusOut: true,
    })
    if (!command?.trim()) return
    const cwd = await v.window.showInputBox({
      title: tr('Working directory · leave empty for each login folder'),
      value: old?.cwd,
    })
    if (cwd === undefined) return
    await tree.resources.save('snippets', profile.id, { name, command, cwd }, old?.id)
  }
  register('manageSnippet', (id: string, key: string) => snippets(false, id, key))
  register('snippets', () => snippets())
  register('batch', () => snippets(true))
  register('envView', async (item?: Item) => {
    const host =
      item?.host ||
      (await v.window.showQuickPick(
        sessions.online().map((s) => s.host),
        { title: tr('Connected Servers') },
      ))
    if (!host) return
    const s = sessions.get(host),
      time = new Date().toLocaleTimeString(displayLanguage())
    const text = s.windows
      ? await onWindows(
          s,
          'Get-ChildItem Env: | ForEach-Object { [Console]::Write($_.Name+"="+$_.Value+[char]0) }',
          [],
        )
      : (await s.exec('sh', ['-c', 'env -0'])).stdout
    const values = new Map(
      text
        .split('\0')
        .filter((x) => x.includes('='))
        .map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)]),
    )
    const picker = v.window.createQuickPick()
    picker.title = tr('Shell environment · {0} · {1}', host, time)
    picker.items = [...values.keys()].sort().map((label) => ({
      label,
      description:
        /^(?:PATH|HOME|SHELL|LANG|CUDA_VISIBLE_DEVICES|CUDA_HOME|CONDA_PREFIX|CONDA_DEFAULT_ENV|USER|PWD|VIRTUAL_ENV|TERM|HOSTNAME|USERNAME)$/i.test(
          label,
        )
          ? values.get(label)
          : '••••••',
    }))
    const connection = sessions.onChange(() => {
      if (!s.online || s !== sessions.all.get(host)) picker.hide()
    })
    picker.onDidHide(() => {
      values.clear()
      connection.dispose()
      picker.dispose()
    })
    picker.onDidAccept(() => {
      const row = picker.selectedItems[0]
      if (row && values.has(row.label))
        void v.window.showInformationMessage(row.label, { modal: true, detail: values.get(row.label) })
    })
    picker.show()
  })
  return tools
}
