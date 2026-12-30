export interface Rule {
  id: string
  host: string
  target: string
  remote: number
  local: number // Zero selects the first available local port, preferring the remote port.
  name: string
}
export type Draft = Omit<Rule, 'id'>
export type Phase = 'Stopped' | 'Starting' | 'Running' | 'Reconnecting' | 'Failed'
export interface Tunnel extends Rule {
  phase: Phase
  port?: number
  error?: string
}
export type Server = { host: string; online: boolean; connecting: boolean; configured: boolean }
export type Snapshot = { scope?: import('../types').ResourceScope; servers: Server[]; tunnels: Tunnel[] }
export const localAddress = (port: number) => '127.0.0.1:' + port
export const targetAddress = (r: Draft) =>
  (r.target.includes(':') ? '[' + r.target + ']' : r.target) + ':' + r.remote
export function validPort(port: number) {
  return Number.isInteger(port) && port > 0 && port <= 65535
}
