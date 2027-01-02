import { tr } from '../i18n'

export const defaultExcludedRefs = ['refs/orca/checkpoints/*']

// Use the same subset of Git's --exclude syntax for history, navigation and push.
// A terminal '*' also matches nested names (e.g. checkpoint session/turn).
export function refPatterns(value: unknown): string[] {
  if (!Array.isArray(value)) return defaultExcludedRefs
  return [...new Set(value.filter((s): s is string =>
    typeof s === 'string' && /^refs\/[^*?[\]\\\s\x00-\x1f:~^]+\*?$/.test(s),
  ))]
}

export function excluded(ref: string, patterns = defaultExcludedRefs) {
  return patterns.some((pattern) =>
    pattern.endsWith('*') ? ref.startsWith(pattern.slice(0, -1)) : ref === pattern,
  )
}

export function checkPushRef(ref: string, patterns?: string[]) {
  if (excluded(ref, patterns))
    throw Error(tr('Push blocked. {0} is excluded by resources.git.excludedRefs.', ref))
}
