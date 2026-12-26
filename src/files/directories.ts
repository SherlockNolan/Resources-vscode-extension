import type { Entry, Location } from '../types'
import { canonical, locationId } from './profiles'
import type { Storage } from './storage'

export const directoryPageSize = 10000
export const directoryPageSetting = 'personalResources.files.directoryPageSize'

interface Scan {
  abort: AbortController
  batches: AsyncGenerator<Entry[]>
  batch: Entry[]
  index: number
}

export class DirectoryListing {
  private entries = new Map<string, Entry>()
  private completed = false
  private started = false
  private scan?: Scan
  private pending?: Promise<void>
  private closing = Promise.resolve()
  error?: unknown
  readonly listeners = new Set<() => void>()

  constructor(
    readonly location: Location,
    private storage: Pick<Storage, 'directory'>,
    private pageSize: () => number,
  ) {}

  get loading() {
    return !!this.pending
  }
  get more() {
    return !this.completed
  }
  items(hidden: boolean) {
    return [...this.entries.values()].filter((item) => hidden || !item.name.startsWith('.'))
  }
  private changed() {
    for (const listener of this.listeners) listener()
  }
  ensure() {
    return this.started ? this.pending : this.next()
  }
  next() {
    if (this.pending || this.completed) return this.pending
    this.started = true
    this.error = undefined
    const size = this.pageSize()
    const limit = !Number.isSafeInteger(size) || size < 0 ? directoryPageSize : size
    const target = limit ? this.entries.size + limit : Infinity
    if (!this.scan) {
      const abort = new AbortController()
      this.scan = { abort, batches: this.storage.directory(this.location, abort.signal), batch: [], index: 0 }
    }
    const scan = this.scan
    const signal = scan.abort.signal
    let onAbort: () => void
    const canceled = new Promise<void>((resolve) => {
      onAbort = () => resolve()
      signal.addEventListener('abort', onAbort, { once: true })
    })
    const operation = Promise.race([this.fill(scan, target), canceled]).finally(() => {
      signal.removeEventListener('abort', onAbort)
      if (this.pending !== operation) return
      this.pending = undefined
      this.changed()
    })
    this.pending = operation
    this.changed()
    return operation
  }
  private async fill(scan: Scan, target: number) {
    const { signal } = scan.abort
    await this.closing
    try {
      while (!signal.aborted) {
        const item = scan.batch[scan.index]
        if (item) {
          // Keep the lookahead in the cursor. It distinguishes an exact full page from more results.
          if (!this.entries.has(item.name) && this.entries.size === target) return
          this.entries.set(item.name, item)
          scan.index++
          continue
        }
        const batch = await scan.batches.next()
        if (signal.aborted) return
        if (batch.done) {
          this.completed = true
          this.scan = undefined
          return
        }
        scan.batch = batch.value
        scan.index = 0
      }
    } catch (error) {
      if (signal.aborted) return
      this.scan = undefined
      this.error = error
    }
  }
  private stop() {
    const scan = this.scan
    this.scan = undefined
    this.pending = undefined
    if (scan) {
      scan.abort.abort()
      // Let an outstanding READDIR finish, then release its handle before reopening this path.
      this.closing = this.closing
        .then(() => scan.batches.return(undefined))
        .then(
          () => {},
          () => {},
        )
    }
    return this.closing
  }
  cancel() {
    this.stop()
    this.changed()
  }
  reset() {
    const closed = this.stop()
    this.entries.clear()
    this.started = this.completed = false
    this.error = undefined
    this.changed()
    return closed
  }
}

export interface DirectoryLease {
  listing: DirectoryListing
  dispose(): void
}

export class DirectoryListings {
  private listings = new Map<string, DirectoryListing>()
  constructor(
    private storage: Pick<Storage, 'directory'>,
    private pageSize: () => number = () => directoryPageSize,
  ) {}

  acquire(loc: Location, onChange?: () => void): DirectoryLease {
    const key = locationId(loc)
    const listing =
      this.listings.get(key) ?? new DirectoryListing(canonical(loc), this.storage, this.pageSize)
    this.listings.set(key, listing)
    const listener = () => onChange?.()
    listing.listeners.add(listener)
    return {
      listing,
      dispose: () => {
        if (!listing.listeners.delete(listener) || listing.listeners.size) return
        void listing.reset().then(() => {
          if (!listing.listeners.size && this.listings.get(key) === listing) this.listings.delete(key)
        })
      },
    }
  }
  invalidate(loc?: Location) {
    if (loc) this.listings.get(locationId(loc))?.reset()
    else for (const listing of this.listings.values()) listing.reset()
  }
  dispose() {
    for (const listing of this.listings.values()) {
      listing.listeners.clear()
      listing.reset()
    }
    this.listings.clear()
  }
}
