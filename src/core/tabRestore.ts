import * as v from 'vscode'

export const tabSettings = () => v.workspace.getConfiguration('resources.tabs')

// Unresolved webviews may stay in the background without ever calling their
// serializer. Only close editor types owned by Resources in the startup snapshot.
const panels = new Set(
  ['browser', 'metrics', 'profileManager', 'git', 'gitAccounts'].map((id) => 'resources.' + id),
)

export function closeRestoredTabs(skipGit: (tab: v.Tab, restore: boolean) => boolean) {
  const restore = tabSettings().get('restoreOnStartup', true)
  const tabs = v.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter((tab) => {
      if (tab.input instanceof v.TabInputWebview)
        return !restore && panels.has(tab.input.viewType.replace(/^mainThreadWebview-/, ''))
      return skipGit(tab, restore)
    })
  if (tabs.length)
    void v.window.tabGroups
      .close(tabs, true)
      .then(undefined, (error) => console.warn('Restoring Resources tabs', error))
}

// The workbench owns tab order, editor groups and focus. Only initialize a restored
// panel when requested, without revealing it or creating another editor.
export function restorePanel(panel: v.WebviewPanel, bind: () => void) {
  const settings = tabSettings()
  if (!settings.get('restoreOnStartup', true)) {
    panel.dispose()
    return
  }
  if (panel.visible || !settings.get('lazyLoadBackgroundTabs', true)) return bind()
  const listener = panel.onDidChangeViewState(() => {
    if (!panel.visible) return
    listener.dispose()
    bind()
  })
  panel.onDidDispose(() => listener.dispose())
}
