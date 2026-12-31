import type * as v from 'vscode'

export type NativeSelection = {
  rootUri: v.Uri
  ui?: { selected: boolean; onDidChange: v.Event<void> }
}

// Subscribe only to changes. Enumerating a workspace at startup must not open an editor.
export function watchGitSelection<T extends NativeSelection>(
  api: {
    repositories: readonly T[]
    onDidOpenRepository: v.Event<T>
    onDidCloseRepository: v.Event<T>
  },
  select: (uri: v.Uri) => void,
) {
  const listeners = new Map<string, v.Disposable>()
  const remove = ({ rootUri }: T) => {
    const key = rootUri.toString()
    listeners.get(key)?.dispose()
    listeners.delete(key)
  }
  const watch = (repo: T) => {
    const { rootUri, ui } = repo
    if (!ui || rootUri.scheme !== 'file') return
    remove(repo)
    listeners.set(
      rootUri.toString(),
      ui.onDidChange(() => {
        if (ui.selected) select(rootUri)
      }),
    )
  }
  api.repositories.forEach(watch)
  const open = api.onDidOpenRepository(watch)
  const close = api.onDidCloseRepository(remove)
  return {
    dispose() {
      open.dispose()
      close.dispose()
      for (const listener of listeners.values()) listener.dispose()
      listeners.clear()
    },
  }
}
