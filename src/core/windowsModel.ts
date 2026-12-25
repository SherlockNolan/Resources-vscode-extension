import { tr } from '../i18n'
import type { Details, Model, Device, ProcessRow } from '../types'

const mib = 1024 ** 2
function bytes(value: number | null): string {
  if (value == null) return '—'
  const i = Math.max(0, Math.min(4, Math.floor(Math.log2(Math.max(1, value)) / 10)))
  return (value / 1024 ** i).toFixed(i ? 1 : 0) + [' B', ' K', ' M', ' G', ' T'][i]
}
const rate = (n: number | null) => (n == null ? '—' : bytes(n) + '/s')
const percent = (n: number, total: number) => (total > 0 ? Math.round((1000 * n) / total) / 10 : null)

type GpuUsage = {
  idx: number
  dedicated: number | null
  shared: number | null
  engine?: string
  util?: number
}
type Process = Pick<
  ProcessRow,
  'pid' | 'name' | 'cmd' | 'path' | 'user' | 'ppid' | 'gpu' | 'cpu' | 'read' | 'write'
> & {
  birth: number
  self: boolean
  mem: number
  gpus: GpuUsage[]
}
type Card = {
  name: string
  temp: number | null
  rpm: number | null
  watts: number | null
  limit: number | null
  util: number
  cudaIndex: number | null
  integrated: boolean
  total: number
  dedicated: number
  shared: number
  sharedTotal: number
}
export type WindowsSnapshot = Omit<NonNullable<Details['windows']>, 'fans'> & {
  version: number
  cpu: number
  cores: number
  used: number
  free: number
  total: number
  cached: number
  rx: number
  tx: number
  fans: NonNullable<Details['windows']>['fans'] | null
  read: number | null
  write: number | null
  disks: { mount: string; total: number; free: number }[]
  gpus: Card[]
  processes: Process[]
}
export function windowsModel(frame: WindowsSnapshot, details: Details): Model {
  if (
    frame?.version !== 1 ||
    !Array.isArray(frame.processes) ||
    !Array.isArray(frame.gpus) ||
    !Array.isArray(frame.disks)
  )
    throw Error(tr('Invalid Windows monitor snapshot'))
  const {
    name,
    threads,
    mhz,
    temp,
    sensorState,
    watts,
    fans,
    battery,
    used,
    free,
    total,
    rx,
    tx,
    read,
    write,
  } = frame
  details.windows = { name, threads, mhz, temp, sensorState, watts, fans: fans ?? [], battery }
  details.cache = bytes(frame.cached)
  const byCard = frame.gpus.map(() => new Map<string, number>())
  const processes = frame.processes.map((row): ProcessRow => {
    const { pid, ppid, birth, self, user, name, path, cmd, cpu, mem, gpu, read, write } = row
    const verified = Number.isSafeInteger(birth) && birth > 0 && pid > 4 && !self
    const gpus = row.gpus.map(({ idx, dedicated, shared, engine, util }) => {
      const card = frame.gpus[idx]
      const owners = byCard[idx],
        label = name || String(pid)
      const amount = card.integrated ? shared : dedicated
      owners.set(label, (owners.get(label) ?? 0) + (amount ?? 0))
      const text = [
        dedicated ? bytes(dedicated) : '',
        shared ? bytes(shared) + ' ' + tr('Shared') : '',
      ].filter(Boolean)
      return { idx, engine, util, vramStr: text.join(' + ') || bytes(amount) }
    })
    return {
      pid,
      ppid,
      user,
      name,
      path,
      cmd,
      cpu,
      mem,
      memStr: bytes(mem),
      gpu,
      read,
      write,
      gpus,
      vram: row.gpus.reduce((n, g) => n + (g.dedicated ?? 0), 0) / mib,
      processKey: pid + ':' + birth,
      startTicks: verified ? String(birth) : undefined,
    }
  })
  const gpus = frame.gpus.map((card, idx): Device => {
    const { name, util, temp, rpm, watts, limit, integrated } = card
    const used = integrated ? card.shared : card.dedicated,
      total = integrated ? card.sharedTotal : card.total
    const users = [...byCard[idx]]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name, amount]) => ({ name, usedStr: bytes(amount), percent: percent(amount, total) }))
    return {
      idx,
      name,
      displayName: name.replace(/^(NVIDIA (GeForce )?|Intel\(R\) )/i, ''),
      util,
      temp,
      rpm,
      shared: integrated,
      cudaIndex: card.cudaIndex ?? null,
      memPairStr: bytes(used) + ' / ' + bytes(total),
      memPct: percent(used, total),
      users,
      isMine: false,
      availability: users.length || util > 0 ? 'busy' : used > 0 ? 'unknown' : 'idle',
      power: watts == null ? null : { draw: watts.toFixed(1), limit: limit?.toFixed(0) ?? '—' },
    }
  })
  const discrete = frame.gpus.filter((g) => !g.integrated)
  const vram = discrete.reduce((n, g) => n + g.dedicated, 0),
    capacity = discrete.reduce((n, g) => n + g.total, 0)
  return {
    processes,
    processTotalCount: processes.length,
    performance: {
      cpu: {
        usagePercent: Math.round(frame.cpu * 10) / 10,
        coreCount: frame.cores,
        loadAverage: { oneMinute: '', fiveMinutes: '', fifteenMinutes: '' },
      },
      memory: {
        usagePercent: percent(used, total),
        usedText: bytes(used),
        totalText: bytes(total),
        availableText: bytes(free),
      },
      network: {
        receiveText: rate(rx),
        transmitText: rate(tx),
        receiveBytesPerSecond: rx,
        transmitBytesPerSecond: tx,
      },
      diskIo: {
        readText: rate(read),
        writeText: rate(write),
        totalText: read == null && write == null ? '—' : rate((read ?? 0) + (write ?? 0)),
        readBytesPerSecond: read,
        writeBytesPerSecond: write,
      },
      disks: frame.disks.map(({ mount, total, free }) => {
        const pct = percent(total - free, total) ?? 0
        return {
          mount,
          usedStr: bytes(total - free),
          totalStr: bytes(total),
          availableStr: bytes(free),
          pct,
          occupiedPct: pct,
          reservedPct: 0,
          reservedStr: bytes(0),
        }
      }),
      sshTraffic: {},
      gpus,
      gpuSummary: {
        averageUtil: gpus.length ? frame.gpus.reduce((n, g) => n + g.util, 0) / gpus.length : null,
        memPct: percent(vram, capacity),
        memPairStr: capacity ? bytes(vram) + ' / ' + bytes(capacity) : '—',
      },
    },
  }
}
