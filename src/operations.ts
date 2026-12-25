import { tr } from './i18n'
import * as v from 'vscode'
import path from 'node:path'
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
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
  private forwards = new Map<string, v.Disposable>()
  private output = v.window.createOutputChannel(tr('Resources · Commands'))
  constructor(
    private connections: Connections,
    private ctx: v.ExtensionContext,
  ) {
    ctx.subscriptions.push(this.output)
  }
  terminal(loc: Location, login = false, attach?: { type: string; id: string }) {
    const session = loc.host && !login ? this.connections.get(loc.host) : undefined
    if (login && !this.connections.aliases.includes(loc.host)) throw new Error(tr('Invalid host alias'))
    const sshConfig = this.connections.config
    const args = login
      ? [...(sshConfig ? ['-F', configPath(sshConfig)] : []), '--', loc.host]
      : session?.args('-tt', '-o', 'BatchMode=yes', '-o', 'ClearAllForwardings=yes') || []
    if (session) {
      const start = attach
        ? (attach.type === 'tmux'
            ? 'tmux attach-session -t ' + quote('=' + attach.id)
            : 'screen -x ' + quote(attach.id)) + '; '
        : ''
      args.push('cd ' + quote(loc.path || session.home) + ' || exit 1; ' + start + 'exec "$SHELL" -l')
    }
    if (process.platform !== 'win32') {
      const term = v.window.createTerminal(
        loc.host
          ? { name: 'SSH · ' + loc.host, shellPath: sshExe, shellArgs: args, cwd: homedir() }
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
      name: loc.host ? 'SSH · ' + loc.host : tr('Local · ') + path.basename(loc.path),
      iconPath: new v.ThemeIcon('terminal'),
      pty: {
        onDidWrite: write.event,
        onDidClose: exit.event,
        open: (size: v.TerminalDimensions | undefined) => {
          try {
            shell = pty.spawn(loc.host ? sshExe : 'powershell.exe', args, {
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
  async batch() {
    const options = this.connections.online().map((s) => s.host)
    if (!options.length) throw new Error(tr('No connected servers'))
    const selected = await v.window.showQuickPick(options, {
      canPickMany: true,
      title: tr('Select the servers to run the command on'),
    })
    if (!selected?.length) return
    const command = await v.window.showInputBox({
      title: tr('Run a Shell Command on Multiple Servers'),
      ignoreFocusOut: true,
    })
    if (
      !command?.trim() ||
      !(await confirm(
        tr('Run on {0} servers?', selected.length),
        selected.join(', ') + '\n\n' + command,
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
                .exec('sh', ['-c', command], { signal: stop.signal, timeoutMilliseconds: 300000 })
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
  async forward(session: Session) {
    const key = 'routes.' + session.host
    const rules = this.ctx.globalState.get<string[]>(key, [])
    const pick = await v.window.showQuickPick(
      [
        { label: tr('$(add) Add Local Port Forward'), value: '' },
        ...rules.map((value) => ({
          label: value,
          description: this.forwards.has(session.host + '/' + value) ? tr('Running') : tr('Stopped'),
          value,
        })),
      ],
      { title: session.host + tr(' · Port Forwarding') },
    )
    if (!pick) return
    let rule = pick.value
    if (!rule) {
      const value = await v.window.showInputBox({
        title: tr('Local port:remote host:remote port'),
        value: '8888:127.0.0.1:8888',
        validateInput: (s) => {
          const parts = s.split(':')
          return /^\d{1,5}:[\w.-]+:\d{1,5}$/.test(s) &&
            [parts[0], parts[2]].every((n) => Number(n) > 0 && Number(n) <= 65535)
            ? null
            : tr('Check the host and port numbers')
        },
      })
      if (!value) return
      rule = value
      if (!rules.includes(rule)) await this.ctx.globalState.update(key, [...rules, rule])
    }
    const id = session.host + '/' + rule
    const old = this.forwards.get(id)
    const action = pick.value
      ? await v.window.showQuickPick([old ? tr('Stop') : tr('Start'), tr('Delete Rule')], { title: rule })
      : tr('Start')
    if (!action) return
    if (action !== tr('Start')) {
      old?.dispose()
      if (action === tr('Delete Rule'))
        await this.ctx.globalState.update(
          key,
          rules.filter((r) => r !== rule),
        )
      return
    }
    if (old || !session.online) return
    const proc = spawn(
      sshExe,
      session.args('-NT', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-L', '127.0.0.1:' + rule),
      { windowsHide: true },
    )
    let diagnostic = ''
    proc.stderr.on('data', (data) => {
      diagnostic = (diagnostic + data).slice(-1200)
    })
    const handle = new v.Disposable(() => {
      proc.kill()
      session.children.delete(handle)
      this.forwards.delete(id)
    })
    this.forwards.set(id, handle)
    session.children.add(handle)
    proc.on('error', (error) => {
      handle.dispose()
      void v.window.showErrorMessage(message(error))
    })
    proc.once('close', (code) => {
      if (this.forwards.get(id) !== handle) return
      handle.dispose()
      if (code !== 0) void v.window.showErrorMessage(tr('Port forward exited · ') + (diagnostic || rule))
    })
    void v.window.showInformationMessage(tr('Forwarding 127.0.0.1:') + rule)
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
