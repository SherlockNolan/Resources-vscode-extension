import { promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import type { Location } from '../types'
import { locationId } from './profiles'

export type Budget = { memory: number; disk: number; days: number; limit: number }
export type IndexData = { root: Location; time: number; files: string[]; omitted: string[]; partial: boolean }
type Slot = { data: IndexData; cost: number }
const factor = 1024 * 1024
export const estimate = (s: string) => 2 * s.length + 48
export const indexId = (root: Location, identity: string) =>
  createHash('sha256')
    .update(JSON.stringify([identity, locationId(root)]))
    .digest('hex')
export class PathCache {
  private memory = new Map<string, Slot>()
  private used = 0
  private epoch = 0
  private writes = Promise.resolve()
  constructor(
    private dir: string,
    private budget: () => Budget,
  ) {}
  private paths(id: string) {
    return path.join(this.dir, id + '.paths')
  }
  private trim() {
    const max = this.budget().memory * factor
    for (const [key, item] of this.memory) {
      if (this.used <= max) break
      this.memory.delete(key)
      this.used -= item.cost
    }
  }
  private remember(id: string, data: IndexData, cost: number) {
    const old = this.memory.get(id)
    if (old) {
      this.used -= old.cost
      this.memory.delete(id)
    }
    if (cost <= this.budget().memory * factor) {
      this.memory.set(id, { data, cost })
      this.used += cost
      this.trim()
    }
  }
  get generation() {
    return this.epoch
  }
  async read(id: string, root: Location, persist: boolean) {
    const epoch = this.epoch
    const slot = this.memory.get(id)
    if (slot && !this.expired(slot.data.time)) {
      this.remember(id, slot.data, slot.cost)
      if (persist && this.budget().disk > 0)
        void fs.utimes(this.paths(id), new Date(), new Date()).catch(() => {})
      return slot.data
    }
    if (!persist || this.budget().disk <= 0) return
    const file = this.paths(id)
    try {
      const st = await fs.stat(file)
      if (
        st.size > Math.min(32, this.budget().memory, this.budget().disk) * factor ||
        this.expired(st.mtimeMs)
      )
        return
      const data = JSON.parse(await fs.readFile(file, 'utf8')) as IndexData
      if (
        epoch !== this.epoch ||
        locationId(root) !== locationId(data.root) ||
        !Array.isArray(data.files) ||
        data.files.some(
          (x) =>
            typeof x !== 'string' || !x || /^([\\/]|[a-z]:)/i.test(x) || /(^|[\\/])\.\.([\\/]|$)/.test(x),
        )
      )
        return
      this.remember(
        id,
        data,
        data.files.reduce((n, x) => n + estimate(x), 512),
      )
      await fs.utimes(file, new Date(), new Date()).catch(() => {})
      return data
    } catch {
      return
    }
  }
  async put(id: string, data: IndexData, cost: number, persist: boolean, epoch: number) {
    if (epoch !== this.epoch) return
    this.remember(id, data, cost)
    if (!persist || !this.budget().disk) return
    const work = this.writes.then(async () => {
      if (epoch !== this.epoch) return
      const text = JSON.stringify(data)
      if (Buffer.byteLength(text) > this.budget().disk * factor) {
        await fs.unlink(this.paths(id)).catch(() => {})
        return
      }
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 })
      const tmp = path.join(this.dir, randomUUID() + '.writing')
      try {
        await fs.writeFile(tmp, text, { flag: 'wx', mode: 0o600 })
        if (epoch === this.epoch) await fs.rename(tmp, this.paths(id))
      } finally {
        await fs.unlink(tmp).catch(() => {})
      }
      await this.prune()
    })
    this.writes = work.catch(() => {})
    return work
  }
  private expired(time: number) {
    return Date.now() - time > this.budget().days * 86400000
  }
  async info() {
    const rows = new Map<string, { id: string; root: Location; disk: number; memory: number; time: number }>()
    for (const [id, s] of this.memory)
      rows.set(id, { id, root: s.data.root, memory: s.cost, disk: 0, time: s.data.time })
    for (const name of await fs.readdir(this.dir).catch(() => [])) {
      if (!/^[a-f0-9]{64}\.paths$/.test(name)) continue
      const id = name.slice(0, -6)
      try {
        const file = this.paths(id),
          st = await fs.stat(file)
        let root = rows.get(id)?.root
        if (!root) {
          const handle = await fs.open(file, 'r')
          try {
            const buf = Buffer.alloc(16384)
            const { bytesRead } = await handle.read(buf)
            const meta = buf.subarray(0, bytesRead).toString().split(',"time":')[0]
            root = JSON.parse(meta + '}').root as Location
          } finally {
            await handle.close()
          }
        }
        rows.set(id, { id, root, disk: st.size, memory: rows.get(id)?.memory ?? 0, time: st.mtimeMs })
      } catch {
        await fs.unlink(this.paths(id)).catch(() => {})
      }
    }
    return [...rows.values()]
  }
  async prune() {
    this.trim()
    let total = 0
    for (const item of (await this.info()).sort((a, b) => b.time - a.time)) {
      if (this.expired(item.time) || total + item.disk > this.budget().disk * factor)
        await fs.unlink(this.paths(item.id)).catch(() => {})
      else total += item.disk
    }
  }
  async clear(ids?: string[]) {
    ++this.epoch
    await this.writes
    for (const row of await this.info())
      if (!ids || ids.includes(row.id)) {
        this.used -= row.memory
        this.memory.delete(row.id)
        await fs.unlink(this.paths(row.id)).catch(() => {})
      }
  }
}
