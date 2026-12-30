import * as v from 'vscode'

export type HelperMode = 'auto' | 'always' | 'never'

// Read once per new connection. Changing the preference must not tear down live transfers or Git jobs.
export function helperMode(): HelperMode {
  const value = v.workspace.getConfiguration('personalResources').get<string>('remote.helperMode', 'auto')
  return value === 'never' || value === 'always' ? value : 'auto'
}
