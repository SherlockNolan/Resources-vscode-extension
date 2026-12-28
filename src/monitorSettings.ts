export const monitorSettings = {
  interval: { default: 1, max: 60 },
  backgroundInterval: { default: 5, max: 120 },
  'monitor.historyMinutes': { default: 5, max: 120 },
} as const

export type MonitorSetting = keyof typeof monitorSettings

export function validMonitorValue(key: MonitorSetting, value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= monitorSettings[key].max
  )
}
