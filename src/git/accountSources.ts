import * as v from 'vscode'
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { tr } from '../i18n'
import type { Source, AccountDiscovery } from './model'
import { checkedURL } from './runner'

export function compatible(source: Source, url: string) {
  const protocol = checkedURL(url)
  if (source.type === 'server') return true
  if (source.type === 'agent') return protocol === 'ssh'
  if (protocol !== 'https') return false
  // Named GCM accounts come from the github.com provider. Legacy GCM grants are URL-specific.
  if (source.type === 'github' || (source.type === 'gcm' && source.id))
    return new URL(url).origin === 'https://github.com'
  return true
}

export function sourceLabel(s: Source) {
  if (s.type === 'github') return 'GitHub · VS Code'
  if (s.type === 'gcm') return 'Git Credential Manager'
  if (s.type === 'token') return 'HTTPS · ' + s.id?.slice(0, 6)
  if (s.type === 'agent') return 'SSH'
  return tr('Host Git configuration')
}

export function sourceName(s: Source) {
  return s.id && s.type !== 'agent' ? s.name + ' · ' + sourceLabel(s) : s.name
}

// Detection is local, opt-in, bounded and never runs "credential get".
function probe(command: string, args: string[]) {
  return new Promise<string | null>((resolve) => {
    const child = execFile(
      command,
      args,
      {
        cwd: homedir(),
        timeout: 6000,
        windowsHide: true,
        maxBuffer: 128 * 1024,
        env: { ...process.env, GCM_INTERACTIVE: 'never', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
      },
      (err, stdout) => {
        if (command === 'ssh-add' && err?.code === 1 && /no identities/i.test(stdout)) return resolve('')
        resolve(err ? null : stdout.trim())
      },
    )
    child.stdin?.end()
  })
}

export async function discoverAccounts(): Promise<AccountDiscovery> {
  const [github, accounts, agent] = await Promise.all([
    Promise.resolve(v.authentication.getAccounts('github')).then(
      (list) => list.map(({ id, label }) => ({ id, label })),
      () => null,
    ),
    probe('git', ['credential-manager', 'github', 'list', '--no-ui']),
    probe('ssh-add', ['-l']),
  ])
  return {
    github,
    gcm:
      accounts === null
        ? null
        : [
            ...new Set(
              accounts
                .split(/\r?\n/)
                .map((n) => n.trim())
                .filter((n) => /^[\w-]+$/.test(n)),
            ),
          ],
    agent: agent === null ? null : agent.split(/\r?\n/).filter((l) => /^\d+\s/.test(l)).length,
  }
}

export async function githubSession(accountId?: string, background = false) {
  const account = accountId
    ? (await v.authentication.getAccounts('github')).find((a) => a.id === accountId)
    : undefined
  if (accountId && !account) throw Error(tr('The GitHub account is signed out. Sign in again in VS Code.'))
  const session = await v.authentication.getSession(
    'github',
    ['repo'],
    background ? { account, silent: true } : { account, createIfNone: true },
  )
  if (!session || (account && account.id !== session.account.id))
    throw Error(tr('The selected GitHub account is unavailable.'))
  return session
}

export function setupLocal(type: 'gcm' | 'agent') {
  const terminal = v.window.createTerminal({
    name: type === 'gcm' ? 'Git Credential Manager' : 'SSH Agent',
    cwd: v.Uri.file(homedir()),
    shellPath: type === 'gcm' ? 'git' : 'ssh-add',
    shellArgs: type === 'gcm' ? ['credential-manager', 'github', 'login'] : [],
    message: tr('After setup, refresh Add Account in Resources.'),
  })
  terminal.show()
}
