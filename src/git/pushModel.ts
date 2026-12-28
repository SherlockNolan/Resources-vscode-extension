import type { AfterCommit, State } from './model'

export type Publication = {
  account: string
  owner: string
  name: string
  description: string
  private: boolean
  branch: string
  remote: string
  track: boolean
  head: string
  local: string
}

export type PushDestination = {
  remote: string
  url: string
  branch: string
  source: string
  head: string
  local: string
}

export const pushActions = [
  'push',
  'pushTo',
  'publishBranch',
  'publishGithub',
  'pushAccount',
  'force',
  'fork',
  'syncFork',
  'fetchUpstream',
  'pullRequest',
  'sync',
] as const
export type PushAction = (typeof pushActions)[number]
export function isPushAction(id: string): id is PushAction {
  return pushActions.some((name) => name === id)
}
export function primaryPush(s: State) {
  if (!s.remotes.length) return 'publishGithub'
  if (!s.upstream) return 'publishBranch'
  return 'push'
}
export function tracking(s: State) {
  const remote = [...s.remotes]
    .sort((a, b) => b.length - a.length)
    .find((r) => s.upstream.startsWith(r + '/'))
  return remote ? { remote, branch: s.upstream.slice(remote.length + 1) } : undefined
}
export function canPostCommit(s: State, after: AfterCommit) {
  return !s.operation && s.branch !== '(detached)' && !!s.branch &&
    (after === 'push' ? s.remotes.length > 0 : !!tracking(s))
}
