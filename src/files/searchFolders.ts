import type { Memento } from 'vscode'
import type { Location } from '../types'
import { canonical, locationId } from './profiles'

export type FolderScope = 'workspace' | 'custom'
interface Selection {
  scope: FolderScope
  workspace?: string[]
  custom?: Location[]
  checked?: string[]
}

export function distinctFolders(folders: Location[]) {
  return [...new Map(folders.map((f) => [locationId(f), canonical(f)])).values()]
}

// The search list never changes the profile's roots or the Go to File catalog.
export class SearchFolders {
  constructor(
    private state: Memento,
    private profile: () => string,
    private workspace: () => Location[],
  ) {}
  private key() {
    return 'resources.search.folders.' + this.profile()
  }
  private get value() {
    return this.state.get<Selection>(this.key(), { scope: 'workspace' })
  }
  snapshot() {
    const s = this.value
    const custom = s.scope === 'custom'
    const folders = distinctFolders(custom ? (s.custom ?? []) : this.workspace())
    const selected = custom ? s.checked : s.workspace
    const ids = folders.map(locationId).filter((id) => !selected || selected.includes(id))
    return { scope: s.scope, folders, ids }
  }
  async switchTo(scope: FolderScope, initial?: Location[]) {
    const s = { ...this.value }
    if (scope === 'custom' && !s.custom) {
      const { folders, ids } = this.snapshot()
      s.custom = distinctFolders(initial ?? folders.filter((f) => ids.includes(locationId(f))))
      s.checked = s.custom.map(locationId)
    }
    await this.state.update(this.key(), { ...s, scope })
  }
  async check(ids: string[]) {
    const { scope, folders } = this.snapshot()
    const allowed = new Set(ids)
    await this.state.update(this.key(), {
      ...this.value,
      [scope === 'custom' ? 'checked' : 'workspace']: folders.map(locationId).filter((id) => allowed.has(id)),
    })
  }
  async add(items: Location[]) {
    const { folders, ids, scope } = this.snapshot()
    if (scope !== 'custom' || !items.length) return
    const custom = distinctFolders([...folders, ...items])
    await this.state.update(this.key(), {
      scope,
      workspace: this.value.workspace,
      custom,
      checked: [...new Set([...ids, ...items.map(locationId)])],
    })
  }
  async remove(id: string) {
    const { folders, ids, scope } = this.snapshot()
    if (scope !== 'custom') return
    await this.state.update(this.key(), {
      ...this.value,
      custom: folders.filter((f) => locationId(f) !== id),
      checked: ids.filter((key) => key !== id),
    })
  }
}
