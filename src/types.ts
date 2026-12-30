export interface Location {
  host: string
  path: string
}
export interface PathChoice {
  name: string
  path: string
  directory: boolean
}
export interface Entry extends Location {
  name: string
  directory: boolean
  link?: boolean
  size: number
  mtime: number
  mode: number
  line?: number
  excerpt?: string
}
export const local = ''
export const keyOf = (item: Location) => JSON.stringify([item.host, item.path])
export type Action =
  | 'open'
  | 'explore'
  | 'terminal'
  | 'newFile'
  | 'newFolder'
  | 'rename'
  | 'delete'
  | 'copy'
  | 'cut'
  | 'paste'
  | 'pin'
  | 'unpin'
  | 'upload'
  | 'download'
  | 'copyPath'
  | 'properties'
  | 'search'
  | 'reveal'
export type HostStatus = 'Not Connected' | 'Connecting' | 'Connected' | 'Disconnected'
export const resourceScopes = ['workspace', 'all', 'connected', 'favorites'] as const
export type ResourceScope = (typeof resourceScopes)[number]
export type ResourceModule = 'files' | 'monitor' | 'git' | 'search' | 'terminal' | 'tunnels'
export type EnvironmentKind = 'local' | 'ssh' | 'wsl' | 'docker'
export type DiscoveryStatus = 'loading' | 'unavailable' | 'remote'
export type DiscoveryState = Partial<Record<'docker' | 'wsl', DiscoveryStatus>>

export interface HostInfo {
  dev?: boolean
  stopped?: boolean
  kind?: EnvironmentKind
  name?: string
  owner?: string
  favorite?: boolean
  missing?: boolean
  included?: boolean
  outside?: boolean
  workspace?: boolean
  host: string
  platform?: 'windows' | 'linux'
  local?: boolean
  status: HostStatus
  home?: string
  message?: string
  paused?: boolean
  monitoring?: boolean
}
export interface TransferInfo {
  kind?: 'search' | 'index'
  host?: string
  hosts?: string[]
  phase?: string
  updated?: number
  id: number
  name: string
  bytes: number
  total: number
  speed: number
  status: 'Queued' | 'In Progress' | 'Completed' | 'Failed' | 'Canceled'
  error?: string
}
export interface SearchOptions {
  caseSensitive: boolean
  wholeWord: boolean
  regex: boolean
}
export interface FolderRow {
  loc: Location
  label: string
  depth: number
  expanded?: boolean
  selected?: boolean
  action?: 'more' | 'retry' | 'loading'
  detail?: string
}
export interface QuickAccess {
  profile: string
  projects: Location[]
  recent: Location[]
  favorites: Location[]
}
export interface FilePage {
  scope?: ResourceScope
  folder: Location
  items: Entry[]
  roots: Entry[]
  favorites: Location[]
  hosts: HostInfo[]
  hidden: boolean
  query?: string
  directory?: { more: boolean; loading: boolean; error?: string }
  tasks: TransferInfo[]
}
export type Point = { t: number; interval?: number; values: Record<string, number | null> }
export interface Device {
  idx: number
  shared?: boolean
  rpm?: number | null
  cudaIndex?: number | null
  displayName: string
  name: string
  util: number | null
  memPairStr: string
  memPct: number | null
  temp: number | null
  power: { draw: string; limit: string } | null
  users: { name: string; usedStr: string; percent?: number | null }[]
  availability: string
  isMine: boolean
}
export interface ProcessRow {
  pid: number
  ppid?: number
  path?: string
  gpu?: number
  read?: number | null
  write?: number | null
  name?: string
  cmd?: string
  processKey?: string
  startTicks?: string
  driverOnly?: boolean
  user: string
  cpu?: number
  mem?: number
  memStr?: string
  vram: number
  gpus: { idx: number; vramStr: string; engine?: string; util?: number }[]
  session?: { type: string; name: string; id: string }
}
export interface Model {
  performance: {
    cpu: {
      usagePercent: number | null
      available?: boolean
      coreCount: number
      loadAverage: { oneMinute: string; fiveMinutes: string; fifteenMinutes: string }
    }
    memory: { usagePercent: number | null; usedText: string; totalText: string; availableText: string }
    network: {
      receiveText: string
      transmitText: string
      receiveBytesPerSecond: number | null
      transmitBytesPerSecond: number | null
    }
    diskIo: {
      readText: string
      writeText: string
      totalText: string
      readBytesPerSecond: number | null
      writeBytesPerSecond: number | null
    }
    sshTraffic: {
      uploadText?: string
      downloadText?: string
      latencyText?: string
      uploadBytesPerSecond?: number | null
      downloadBytesPerSecond?: number | null
    }
    disks: {
      mount: string
      usedStr: string
      totalStr: string
      availableStr: string
      pct: number
      occupiedPct: number
      reservedPct: number
      reservedStr: string
    }[]
    gpus: Device[]
    gpuSummary: { averageUtil: number | null; memPct: number | null; memPairStr: string }
  }
  processes: ProcessRow[]
  processTotalCount: number
}
export interface Details {
  platform?: 'windows' | 'linux'
  local?: boolean
  windows?: {
    name: string
    threads: number
    mhz: number | null
    temp: number | null
    sensorState: string
    watts: number | null
    fans: { channel: number; rpm: number }[]
    battery?: { percent: number; plugged: boolean }
  }
  cpuLimit?: number
  memoryLimit?: number
  memoryUsed?: number
  cpuUsed?: number
  swap?: string
  cache?: string
  systemd?: boolean
  cron?: boolean
  isolated?: boolean
  ss?: boolean
}
export interface MonitorPage {
  scope?: ResourceScope
  canWSL?: boolean
  discovery?: DiscoveryState
  profile?: string
  tunnels?: number
  host?: string
  hosts: HostInfo[]
  model?: Model
  points?: Point[]
  details?: Details
  warnings?: string[]
  refreshSeconds?: number
  historyMinutes?: number
  helper?: { state: 'required' | 'installing' | 'reload' | 'untrusted' | 'disabled'; error?: string }
}
