import type { FolderRow, Location } from '../types'
import { tr, displayLanguage } from '../i18n'
import { basename, contains, parent, paths } from './storage'
import { canonical, locationId } from './profiles'
import type { DirectoryLease, DirectoryListings } from './directories'

const step = 100
type Branch = { lease: DirectoryLease; limit: number; manual: boolean }
const root = (loc: Location) => ({ host: loc.host, path: paths(loc).parse(loc.path).root })

// One expansion state per Files tab. Directory contents and cursors are shared with
// the listing, address bar and Explorer, including in split editor groups.
export class BrowserTree {
  private branches = new Map<string, Branch>()
  private roots: Location[] = []
  private timer?: NodeJS.Timeout
  private target?: Location
  private page?: string
  private selection?: string
  private reveal = 0
  private follow = false
  private hidden = false
  private compare = new Intl.Collator(displayLanguage(), { numeric: true, sensitivity: 'base' }).compare
  constructor(
    private directories: DirectoryListings,
    private online: (loc: Location) => boolean,
    private send: (rows: FolderRow[], reveal: number) => void,
  ) {}

  show(folder: Location, drives: Location[], follow: boolean, hidden: boolean) {
    // The local home is a shortcut. Drive roots and connected SSH roots form the tree.
    const primary = root(folder)
    const roots = [primary, ...drives.filter((d) => locationId(root(d)) === locationId(d))]
    this.roots = [...new Map(roots.map((r) => [locationId(r), { host: r.host, path: r.path }])).values()]
    for (const { lease } of this.branches.values()) {
      const loc = lease.listing.location
      if (!this.online(loc) || !this.roots.some((r) => contains(r, loc))) this.collapse(loc)
    }
    const changed = this.follow !== follow || this.hidden !== hidden
    this.follow = follow
    this.hidden = hidden
    if (changed) {
      this.target = undefined
      this.clear()
    }
    if (changed || this.page !== locationId(folder)) this.focus(folder)
    this.page = locationId(folder)
    this.schedule()
  }
  focus(folder: Location, force = false) {
    if (!this.roots.some((r) => contains(r, folder)) || !this.online(folder)) return
    if (!force && this.target && locationId(folder) === locationId(this.target)) return
    this.target = canonical(folder)
    const chain: Location[] = []
    let loc = this.target
    for (;;) {
      chain.unshift(loc)
      if (loc.path === root(loc).path) break
      loc = parent(loc)
    }
    // Release old auto-expanded paths without closing branches the user opened.
    // An explicitly visited dot folder stays visible only along the current path.
    for (const { lease, manual } of this.branches.values()) {
      const item = lease.listing.location
      if (!contains(item, this.target) && (!manual || (!this.hidden && basename(item).startsWith('.'))))
        this.collapse(item)
    }
    this.selection = locationId(chain[chain.length - 1])
    if (this.follow || force) {
      for (const item of chain) this.expand(item)
      this.reveal++
    }
    this.schedule()
  }
  action(action: string, folder: Location) {
    const branch = this.branches.get(locationId(folder))
    if (!this.online(folder) || !this.roots.some((r) => contains(r, folder))) return
    if (action === 'locate') this.focus(folder, true)
    if (action === 'toggle') {
      if (branch) this.collapse(folder)
      else {
        this.expand(folder)
        for (const ancestor of this.branches.values())
          if (contains(ancestor.lease.listing.location, folder)) ancestor.manual = true
      }
    }
    if (action === 'more' && branch && !branch.lease.listing.loading) {
      const listing = branch.lease.listing
      if (this.folders(branch).length <= branch.limit) void listing.next()
      branch.limit += step
    }
    if (action === 'collapse') this.clear()
    this.schedule()
  }
  private expand(loc: Location) {
    const key = locationId(loc)
    if (this.branches.has(key)) return
    const lease = this.directories.acquire(loc, () => this.schedule())
    this.branches.set(key, { lease, limit: step, manual: false })
    void lease.listing.ensure()
  }
  private collapse(loc: Location) {
    for (const [id, branch] of this.branches) {
      if (contains(loc, branch.lease.listing.location)) {
        branch.lease.dispose()
        this.branches.delete(id)
      }
    }
  }
  private clear() {
    for (const { lease } of this.branches.values()) lease.dispose()
    this.branches.clear()
  }
  dispose() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.clear()
    this.roots = []
    this.target = undefined
    this.page = undefined
    this.selection = undefined
  }
  private schedule() {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.send(this.rows(), this.reveal)
    }, 16)
  }
  private folders(branch: Branch) {
    return branch.lease.listing.items(this.hidden).filter((e) => e.directory)
  }
  private rows() {
    const rows: FolderRow[] = []
    // Preserve the known path through unread pages and non-listable ancestors.
    const openChildren = new Map<string, Location[]>()
    for (const { lease } of this.branches.values()) {
      const loc = lease.listing.location
      if (root(loc).path === loc.path) continue
      const id = locationId(parent(loc))
      const children = openChildren.get(id) || []
      children.push(loc)
      openChildren.set(id, children)
    }
    const walk = (loc: Location, depth: number) => {
      const key = locationId(loc)
      const branch = this.branches.get(key)
      const label = depth === 0 && loc.host ? loc.host + ' · /' : basename(loc)
      rows.push({ loc, label, depth, expanded: !!branch, selected: key === this.selection })
      if (!branch) return
      const { listing } = branch.lease
      void listing.ensure()
      const children = this.folders(branch).sort((a, b) => this.compare(a.name, b.name))
      const shown = new Map(
        children.slice(0, branch.limit).map((c) => [locationId(c), { host: c.host, path: c.path }]),
      )
      for (const child of openChildren.get(key) || []) shown.set(locationId(child), child)
      for (const item of [...shown.values()].sort((a, b) => this.compare(basename(a), basename(b))))
        walk(item, depth + 1)
      if (listing.loading || listing.more || children.length > branch.limit) {
        const action = listing.loading ? 'loading' : listing.error ? 'retry' : 'more'
        const label =
          action === 'loading'
            ? tr('Reading folder…')
            : action === 'retry'
              ? tr('Retry loading')
              : tr('Load more')
        rows.push({
          loc,
          depth: depth + 1,
          action,
          label,
          detail: listing.error ? String(listing.error) : undefined,
        })
      }
    }
    for (const item of this.roots) walk(item, 0)
    return rows
  }
}
