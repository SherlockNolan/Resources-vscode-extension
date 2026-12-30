import type { ResourceCatalog } from './core/resources'
import { workspace } from './remote/client'
import { tr } from './i18n'
import * as v from 'vscode'
import path from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { powershell, windowsPath } from './core/platform'
import { Session, sshExe, message, configPath } from './core/ssh'
import { Connections, safely } from './core/connections'
import type { Location, ProcessRow } from './types'
import { escapeForSingleQuotes } from './files/searchCommandBuilder'

function quote(value: string) {
  return "'" + escapeForSingleQuotes(value) + "'"
}
export async function confirm(title: string, detail: string, accept = tr('Confirm')) {
  return (await v.window.showWarningMessage(title, { modal: true, detail }, accept)) === accept
}
export class Operations {
  private output = v.window.createOutputChannel(tr('Resources · Commands'))
  constructor(
    private connections: Connections,
    private ctx: v.ExtensionContext,
    private resources?: ResourceCatalog,
  ) {
    ctx.subscriptions.push(this.output)
  }
  terminal(loc: Location, login = false, attach?: { type: string; id: string }) {
    if (workspace?.host === loc.host) {
      const terminal = v.window.createTerminal({
        name: 'VS Code · ' + loc.host,
        cwd: workspace.uri(loc.path),
      })
      terminal.show()
      if (attach)
        terminal.sendText(
          attach.type === 'tmux'
            ? 'tmux attach-session -t ' + quote('=' + attach.id)
            : 'screen -x ' + quote(attach.id),
        )
      return
    }
    const session = loc.host && !login ? this.connections.get(loc.host) : undefined
    if (login && !this.connections.aliases.includes(loc.host)) throw new Error(tr('Invalid host alias'))
    const sshConfig = this.connections.config
    let exe = sshExe
    let args = login
      ? [...(sshConfig ? ['-F', configPath(sshConfig)] : []), '--', loc.host]
      : session?.args('-tt', '-o', 'BatchMode=yes', '-o', 'ClearAllForwardings=yes') || []
    if (session) {
      const start = attach
        ? (attach.type === 'tmux'
            ? 'tmux attach-session -t ' + quote('=' + attach.id)
            : 'screen -x ' + quote(attach.id)) + '; '
        : ''
      const cwd = loc.path || session.home
      if (session.runtime) {
        const cmd = session.runtime.launch(
          ['sh', '-c', 'cd ' + quote(cwd) + ' || exit 1; ' + start + 'exec "${SHELL:-/bin/sh}" -l'],
          true,
        )
        args = cmd.args
        exe = cmd.exe
      } else if (session.windows) {
        args.push(
          powershell(
            "Set-Location -LiteralPath '" + windowsPath(cwd).replaceAll("'", "''") + "' -ErrorAction Stop",
          ).replace('-EncodedCommand', '-NoExit -EncodedCommand'),
        )
      } else args.push('cd ' + quote(cwd) + ' || exit 1; ' + start + 'exec "$SHELL" -l')
    }
    const title = session?.runtime ? loc.host : 'SSH · ' + loc.host
    if (process.platform !== 'win32') {
      const term = v.window.createTerminal(
        loc.host
          ? { name: title, shellPath: exe, shellArgs: args, cwd: homedir() }
          : {
              name: tr('Local · ') + path.basename(loc.path),
              cwd: loc.path,
              ...(attach
                ? attach.type === 'tmux'
                  ? { shellPath: 'tmux', shellArgs: ['attach-session', '-t', '=' + attach.id] }
                  : { shellPath: 'screen', shellArgs: ['-x', attach.id] }
                : {}),
            },
      )
      session?.children.add(term)
      const closed = v.window.onDidCloseTerminal((t) => {
        if (t === term) {
          session?.children.delete(t)
          closed.dispose()
        }
      })
      term.show()
      return
    }
    const pty: typeof import('node-pty') = require('./pty/lib/index.js')
    const write = new v.EventEmitter<string>(),
      exit = new v.EventEmitter<number>()
    let shell: import('node-pty').IPty | undefined
    const terminal = v.window.createTerminal({
      name: loc.host ? title : tr('Local · ') + path.basename(loc.path),
      iconPath: new v.ThemeIcon('terminal'),
      pty: {
        onDidWrite: write.event,
        onDidClose: exit.event,
        open: (size: v.TerminalDimensions | undefined) => {
          try {
            shell = pty.spawn(loc.host ? exe : 'powershell.exe', args, {
              name: 'xterm-256color',
              cwd: loc.host ? homedir() : loc.path,
              cols: size?.columns || 100,
              rows: size?.rows || 26,
              useConpty: true,
            })
            shell.onData((data) => write.fire(data))
            shell.onExit((e) => {
              shell = undefined
              exit.fire(e.exitCode)
              session?.children.delete(terminal)
            })
          } catch (e) {
            write.fire(message(e) + '\r\n')
            exit.fire(1)
          }
        },
        close: () => {
          shell?.kill()
          session?.children.delete(terminal)
          write.dispose()
          exit.dispose()
        },
        handleInput: (s: string) => shell?.write(s),
        setDimensions: (d: v.TerminalDimensions) => shell?.resize(d.columns, d.rows),
      },
    })
    session?.children.add(terminal)
    terminal.show()
  }
  async batch(preset?: { command: string; cwd: string }) {
    const visible = this.resources?.visible('terminal')
    const options = this.connections
      .online()
      .filter((s) => !s.windows && (!visible || visible(s.host)))
      .map((s) => s.host)
    if (!options.length) throw new Error(tr('No connected servers'))
    const selected = await v.window.showQuickPick(options, {
      canPickMany: true,
      title: tr('Select the servers to run the command on'),
    })
    if (!selected?.length) return
    const command = await v.window.showInputBox({
      title: tr('Run a Shell Command on Multiple Servers'),
      value: preset?.command,
      ignoreFocusOut: true,
    })
    if (!command?.trim()) return
    const cwd = await v.window.showInputBox({
      title: tr('Working directory · leave empty for each login folder'),
      value: preset?.cwd,
      ignoreFocusOut: true,
      validateInput: (s) => (s && !s.startsWith('/') ? tr('Enter a valid absolute path') : undefined),
    })
    if (cwd === undefined) return
    const payload = cwd ? 'cd ' + quote(cwd) + ' && (\n' + command + '\n)' : command
    if (
      !(await confirm(
        tr('Run on {0} servers?', selected.length),
        selected.map((h) => h + ' · ' + (cwd || this.connections.get(h).home)).join('\n') + '\n\n' + payload,
        tr('Run'),
      ))
    )
      return
    this.output.show(true)
    await v.window.withProgress(
      { location: v.ProgressLocation.Notification, cancellable: true, title: tr('Batch Command') },
      async (_, token) => {
        const stop = new AbortController()
        token.onCancellationRequested(() => stop.abort())
        await Promise.all(
          selected.map(async (host) => {
            try {
              const { stdout, stderr } = await this.connections
                .get(host)
                .exec('sh', ['-c', payload], { signal: stop.signal, timeoutMilliseconds: 300000 })
              this.output.appendLine('[' + host + '] exit 0\n' + stdout + stderr)
            } catch (e: any) {
              this.output.appendLine(
                '[' +
                  host +
                  '] ' +
                  (e.exitCode ?? tr('Failed')) +
                  '\n' +
                  (e.stdout || '') +
                  (e.stderr || message(e)),
              )
            }
          }),
        )
      },
    )
  }
  async services(session: Session) {
    await session.detectCapabilities()
    if (!session.details.systemd)
      throw new Error(session.host + tr(' does not run systemd. Use the SSH terminal instead'))
    const { stdout } = await session.exec('systemctl', [
      'list-units',
      '--type=service',
      '--all',
      '--no-pager',
      '--no-legend',
      '--plain',
    ])
    const choice = await v.window.showQuickPick(
      stdout
        .trim()
        .split('\n')
        .map((line) => {
          const [label, ...rest] = line.trim().split(/\s+/)
          return { label, description: rest.join(' ') }
        }),
      { title: session.host + ' · systemd' },
    )
    if (!choice) return
    const service = choice.label
    if (!/^[\w@.:-]+\.service$/.test(service)) throw new Error(tr('Unrecognized service name'))
    const action = await v.window.showQuickPick(['status', 'start', 'stop', 'restart'], { title: service })
    if (
      !action ||
      (action !== 'status' &&
        !(await confirm(tr('Run this service action?'), session.host + ' · ' + action + ' ' + service)))
    )
      return
    try {
      const result = await session.exec('systemctl', [
        '--no-pager',
        '--no-ask-password',
        action,
        '--',
        service,
      ])
      this.output.appendLine(
        session.host + ' · ' + action + ' ' + service + '\n' + (result.stdout || tr('Done')),
      )
    } catch (e: any) {
      this.output.appendLine((e.stdout || '') + message(e))
    }
    this.output.show()
  }
  async cron(session: Session) {
    await session.detectCapabilities()
    if (!session.details.cron) throw new Error(session.host + tr(' does not have crontab installed'))
    const read = () =>
      session
        .exec('crontab', ['-l'])
        .then((o) => o.stdout)
        .catch((e) => {
          if (e.exitCode === 1 && /no crontab for/i.test(e.stderr)) return ''
          throw e
        })
    const original = await read()
    const doc = await v.workspace.openTextDocument({ language: 'plaintext', content: original })
    await v.window.showTextDocument(doc)
    const control = v.window.createStatusBarItem(v.StatusBarAlignment.Left, 100)
    const command = 'personalResources.applyCron.' + randomUUID()
    const sub = v.commands.registerCommand(command, () =>
      safely(
        (async () => {
          if (doc.isClosed || v.window.activeTextEditor?.document !== doc) return
          const value = doc.getText().replaceAll('\r\n', '\n').replace(/\n?$/, '\n')
          if (value.includes('\0')) throw new Error(tr('Invalid content'))
          if ((await read()) !== original) throw new Error(tr('The crontab changed. Reopen it before saving'))
          const baseline = await v.workspace.openTextDocument({ content: original, language: 'plaintext' })
          await v.commands.executeCommand(
            'vscode.diff',
            baseline.uri,
            doc.uri,
            session.host + tr(' · Crontab Changes'),
          )
          if (
            !(await confirm(
              tr('Save the crontab on {0}?', session.host),
              value.trim()
                ? value.slice(0, 1200)
                : tr('All scheduled tasks for the current user will be removed'),
              tr('Save'),
            ))
          )
            return
          if (
            doc.getText().replaceAll('\r\n', '\n').replace(/\n?$/, '\n') !== value ||
            (await read()) !== original
          )
            throw new Error(tr('The content changed. Review it again'))
          await session.exec('crontab', ['-'], { input: value })
          cleanup()
          void v.window.showInformationMessage(tr('Crontab updated'))
        })(),
      ),
    )
    control.command = command
    control.text = tr('$(calendar) Save the crontab on {0}', session.host)
    control.show()
    const changed = v.window.onDidChangeActiveTextEditor((editor) =>
      editor?.document === doc ? control.show() : control.hide(),
    )
    const closed = v.workspace.onDidCloseTextDocument((d) => {
      if (d === doc) cleanup()
    })
    const cleanup = () => {
      control.dispose()
      sub.dispose()
      closed.dispose()
      changed.dispose()
    }
    this.ctx.subscriptions.push(control, sub, changed, closed)
  }
  async stop(session: Session, row: ProcessRow) {
    if (row.driverOnly || row.pid <= 1 || !row.startTicks || !row.processKey || !Number.isInteger(row.pid))
      throw new Error(tr('Could not verify the process identity'))
    const pid = String(row.pid)
    if (session.windows) {
      if (
        await confirm(
          tr('End this Windows process?'),
          (session.host || tr('Local')) + ' · PID ' + pid + '\n' + (row.cmd || row.name || ''),
          tr('End Process'),
        )
      )
        await session.stopWindows(row)
      return
    }
    const before = await session.exec('ps', ['-p', pid, '-o', 'lstart='])
    if (pid + ':' + Date.parse(before.stdout.trim() + ' UTC') !== row.processKey)
      throw new Error(tr('The process changed'))
    if (
      !(await confirm(
        tr('Send SIGTERM to this process?'),
        (session.host || tr('Local')) + ' · PID ' + pid + '\n' + row.cmd,
        tr('End Process'),
      ))
    )
      return
    const checkedSignal = [
      'pid=$1; started=$2; ticks=$3',
      'test "$(ps -p "$pid" -o lstart=)" = "$started" || exit 1',
      'IFS= read -r stat < "/proc/$pid/stat" || exit 1',
      'set -- ${stat##*) }',
      'shift 19 || exit 1',
      'test "$1" = "$ticks" && kill -TERM "$pid"',
    ].join('\n')
    await session.exec('sh', ['-c', checkedSignal, 'resources', pid, before.stdout.trimEnd(), row.startTicks])
  }
}
