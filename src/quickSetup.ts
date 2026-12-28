import { validMonitorValue } from './monitorSettings'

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
      return validMonitorValue(key, value)
  }
}
