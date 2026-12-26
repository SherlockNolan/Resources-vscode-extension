export const setupKeys = [
  'files.integrateInExplorer',
  'interval',
  'backgroundInterval',
  'git.autoFetch',
] as const
export type SetupKey = (typeof setupKeys)[number]
export type SetupValues = Partial<Record<SetupKey, string | number | boolean>>

export function validChoice(key: SetupKey, value: unknown) {
  switch (key) {
    case 'files.integrateInExplorer':
      return typeof value === 'boolean'
    case 'git.autoFetch':
      return value === 'manual' || value === 'periodic' || value === 'open'
    case 'interval':
    case 'backgroundInterval':
      return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= (key === 'interval' ? 60 : 120)
      )
  }
}
