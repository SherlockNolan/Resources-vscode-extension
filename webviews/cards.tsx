import { tr } from '../src/i18n'
import React, { useEffect, useRef, useState } from 'react'
import { Button, icon, size, send, useMessages } from './common'
import type { Details, Device, Model, Point } from '../src/types'

const pct = (value?: number | null) => (value == null ? '—' : Math.round(value) + '%')
function tone(value?: number | null) {
  if (value == null) return 'var(--bar)'
  return value >= 90 ? 'var(--danger)' : value >= 70 ? 'var(--warn)' : 'var(--bar)'
}
function batteryTone(percent: number) {
  const level = Math.round(percent)
  if (level <= 30) return 'var(--vscode-charts-red, #e44b4b)'
  return level <= 50 ? 'var(--warn)' : 'var(--second)'
}
export type History = { points: Point[]; span: number }

// Keep missing samples and long pauses as gaps. The horizontal axis is real session time.
function Background({
  history: { points, span },
  series,
  rate = false,
  usage,
}: {
  history: History
  series: string[]
  rate?: boolean
  usage?: number | null
}) {
  const end = points.at(-1)?.t || 0
  const scale = rate ? Math.max(1, ...points.flatMap((p) => series.map((key) => p.values[key] ?? 0))) : 100
  return (
    <svg viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden="true" className="cardGraph">
      {series.map((key, i) => {
        let path = '',
          lastTime = 0,
          lastInterval = 1,
          lastX = ''
        const close = () => {
          if (lastX) path += 'L' + lastX + ' 100Z'
          lastX = ''
        }
        for (const point of points) {
          const value = point.values[key]
          const interval = point.interval ?? 1
          if (value == null || point.t - lastTime > Math.max(20000, 2000 * Math.max(interval, lastInterval)))
            close()
          if (value == null) continue
          const x = (300 - (300 * (end - point.t)) / span).toFixed(2)
          const y = (100 - Math.min(100, Math.max(0, (100 * value) / scale))).toFixed(1)
          if (!lastX) path += 'M' + x + ' 100'
          path += 'L' + x + ' ' + y
          lastX = x
          lastTime = point.t
          lastInterval = interval
        }
        close()
        return <path key={key} d={path} fill={rate ? (i ? 'var(--bar)' : 'var(--warn)') : tone(usage)} />
      })}
    </svg>
  )
}

function Meter({
  label,
  value,
  reserved = 0,
  color,
}: {
  label: string
  value: number | null
  reserved?: number
  color?: string
}) {
  const width = Math.min(100, Math.max(0, value ?? 0))
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuenow={value ?? undefined}
      aria-valuetext={pct(value)}
      aria-valuemin={0}
      aria-valuemax={100}
      className="meter"
    >
      <div
        className="meterFill"
        style={{ width: width + '%', backgroundColor: color ?? tone(value == null ? null : Math.round(value)) }}
      />
      {reserved > 0 && <div className="meterReserved" style={{ width: Math.min(width, reserved) + '%' }} />}
    </div>
  )
}

function GpuBars({ device: g, showProcesses }: { device: Device; showProcesses?: () => void }) {
  return (
    <>
      <div className="row barLabel">
        <span className="grow" title={tr('Utilization')}>
          {tr('Util')}
        </span>
        <strong>{pct(g.util)}</strong>
        {showProcesses && (
          <button
            className="jump"
            title={tr('Filter Processes by GPU')}
            aria-label={tr('View GPU {0} processes', g.idx)}
            onClick={showProcesses}
          >
            {icon('arrow-right')}
            <span>{tr('View Procs')}</span>
          </button>
        )}
      </div>
      <Meter label={tr('Utilization')} value={g.util} />
      <div className="row barLabel">
        <span className="grow">{g.shared ? tr('Shared') : tr('VRAM')}</span>
        <span className="memoryPair" title={g.memPairStr}>
          {g.memPairStr}
        </span>
        <strong>{pct(g.memPct)}</strong>
      </div>
      <Meter label={g.shared ? tr('Shared') : tr('VRAM')} value={g.memPct} />
    </>
  )
}

function GpuCard({
  device: g,
  history,
  selection,
  showProcesses,
}: {
  device: Device
  history: History
  selection?: { checked: boolean; disabled: boolean; toggle: () => void }
  showProcesses: () => void
}) {
  const [info, setInfo] = useState(false)
  const gpuName = g.displayName || g.name
  const detail = [
    g.temp != null ? Math.round(g.temp) + '°C' : '',
    g.rpm != null ? g.rpm + ' RPM' : '',
    g.power ? g.power.draw + ' / ' + g.power.limit + ' W' : '',
  ].filter(Boolean)
  return (
    <article
      className={
        'metricCard gpuCard' +
        (g.isMine ? ' mine' : '') +
        (selection ? ' selectable' : '') +
        (selection?.checked ? ' selectedGpu' : '')
      }
      aria-label={'GPU ' + g.idx}
    >
      <Background history={history} series={['gpu' + g.idx]} usage={g.util} />
      <div className="row cardHead">
        {selection && (
          <span className="gpuCheck" aria-hidden="true">
            {selection.checked && icon('check')}
          </span>
        )}
        <strong>GPU {g.idx}</strong>
        <span className="gpuModel" title={g.name}>
          {gpuName}
        </span>
      </div>
      <GpuBars device={g} showProcesses={selection ? undefined : showProcesses} />
      <div className="row gpuFoot">
        <div className="gpuUsers">
          {g.users.length ? (
            g.users.map((u) => (
              <span
                className="userChip"
                style={{ backgroundColor: 'color-mix(in srgb,' + tone(u.percent) + ' 22%, transparent)' }}
                title={u.name + ' · ' + u.usedStr}
                key={u.name}
              >
                {u.name} ({u.usedStr})
              </span>
            ))
          ) : (
            <span>
              {g.availability === 'idle'
                ? tr('Idle')
                : g.availability === 'busy'
                  ? tr('Busy')
                  : tr('Unknown')}
            </span>
          )}
        </div>
        {!selection && (
          <Button
            name="info"
            title={'GPU ' + g.idx + tr(' details') + (detail.length ? ' · ' + detail.join(' · ') : '')}
            click={() => setInfo(!info)}
            active={info}
          />
        )}
      </div>
      {info && !selection && (
        <div className="gpuInfo">
          <div>{g.name}</div>
          <div>
            {g.isMine && tr('My processes · ')}
            {detail.join('　') || tr('No temperature or power data')}
          </div>
        </div>
      )}
      {selection && (
        <button
          className="gpuSelect"
          type="button"
          aria-label={tr('Select GPU {0}', g.idx)}
          aria-pressed={selection.checked}
          disabled={selection.disabled}
          onClick={selection.toggle}
        />
      )}
    </article>
  )
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="row detailRow">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  )
}

function TrafficCard({
  history,
  title,
  up,
  down,
  latency,
  unavailable = false,
}: {
  history: History
  title: string
  up?: string
  down?: string
  latency?: string
  unavailable?: boolean
}) {
  const ssh = latency !== undefined
  return (
    <article
      className="metricCard traffic"
      title={unavailable ? tr('Install ss on the server to measure SSH traffic and latency.') : undefined}
    >
      <Background history={history} series={ssh ? ['sshUp', 'sshDown'] : ['tx', 'rx']} rate />
      <div className="row cardHead">
        <strong className="grow">{title}</strong>
        {ssh && <strong>{latency}</strong>}
      </div>
      <div className="trafficValues">
        <div>
          <span>{tr('↑ Upload')}</span>
          <strong>{up || '—'}</strong>
        </div>
        <div>
          <span>{tr('↓ Download')}</span>
          <strong>{down || '—'}</strong>
        </div>
      </div>
    </article>
  )
}

function StorageCard({ performance: p, history }: { performance: Model['performance']; history: History }) {
  const [expanded, setExpanded] = useState(false)
  const [showIo, setShowIo] = useState(false)
  const disks = [...p.disks].sort(
    (a, b) =>
      Number(b.mount === '/') - Number(a.mount === '/') || b.pct - a.pct || a.mount.localeCompare(b.mount),
  )
  const io = tr('Read {0} · Write {1}', p.diskIo.readText, p.diskIo.writeText)
  return (
    <article className="metricCard storage">
      <Background history={history} series={['read', 'write']} rate />
      <div className="row cardHead">
        <strong className="grow">{tr('Storage')}</strong>
        <strong title={tr('Combined disk read and write rate')}>{p.diskIo.totalText || '—'}</strong>
        <Button name="info" title={tr('Disk I/O · ') + io} click={() => setShowIo(!showIo)} active={showIo} />
      </div>
      {showIo && <div className="extraInfo">{io}</div>}
      {!disks.length && <p>{tr('Mount capacity is unavailable')}</p>}
      {disks.slice(0, expanded ? disks.length : 3).map((disk) => (
        <div className="volume" key={disk.mount}>
          <div className="row barLabel">
            <strong className="grow" title={disk.mount}>
              {disk.mount}
            </strong>
            <span className="diskFree">
              {tr('Available')} {disk.availableStr}
            </span>
            <span title={tr('Used / Total')}>
              {disk.usedStr} / {disk.totalStr}
            </span>
            <strong title={tr('Includes space reserved by the system')}>{pct(disk.pct)}</strong>
          </div>
          <div title={tr('Available ') + disk.availableStr + tr(' · Reserved ') + (disk.reservedStr || '—')}>
            <Meter label={disk.mount} value={disk.occupiedPct ?? disk.pct} reserved={disk.reservedPct} />
          </div>
        </div>
      ))}
      {disks.length > 3 && (
        <button className="more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {icon(expanded ? 'chevron-up' : 'chevron-down')}
          {expanded ? tr('Show Less') : tr('Show all {0} mount points', disks.length)}
        </button>
      )}
    </article>
  )
}

let cudaCopySequence = 0

export function Overview({
  performance: p,
  details: d,
  history,
  driverOnly,
  showProcesses,
}: {
  performance: Model['performance']
  details: Details
  history: History
  driverOnly: boolean
  showProcesses: (idx: number) => void
}) {
  const [cpuInfo, setCpuInfo] = useState(false)
  const [ramInfo, setRamInfo] = useState(false)
  const win = d.windows
  const sensorText =
    win?.sensorState === 'disabled'
      ? tr('Off')
      : win?.sensorState === 'unsupported'
        ? tr('Unsupported')
        : win?.sensorState === 'pending'
          ? '…'
          : tr('Unavailable')
  const [selection, setSelection] = useState<number[] | null>(null)
  const [copyRequest, setCopyRequest] = useState<number | null>(null)
  const cudaButton = useRef<HTMLButtonElement>(null)
  const gpuList = useRef<HTMLDivElement>(null)
  const selecting = selection !== null
  const copying = copyRequest !== null
  const idle = p.gpus.filter((gpu) => gpu.availability === 'idle').length
  const eligible = p.gpus.filter((gpu) => gpu.cudaIndex !== null)
  const ids = eligible.filter((gpu) => selection?.includes(gpu.idx)).map((gpu) => gpu.idx)

  function closePicker() {
    setSelection(null)
    requestAnimationFrame(() => cudaButton.current?.focus({ preventScroll: true }))
  }

  function cudaAction() {
    if (!selecting) {
      setSelection([])
      requestAnimationFrame(() => gpuList.current?.querySelector<HTMLButtonElement>('.gpuSelect')?.focus())
    } else if (ids.length && !copying) {
      const request = ++cudaCopySequence
      setCopyRequest(request)
      send('cuda', { ids, request })
    }
  }

  useMessages((msg) => {
    if (msg.type !== 'cudaCopyResult' || copyRequest === null || msg.request !== copyRequest) return
    setCopyRequest(null)
    if (msg.ok) closePicker()
    else requestAnimationFrame(() => cudaButton.current?.focus({ preventScroll: true }))
  }, false)

  useEffect(() => {
    if (!selecting || copying) return
    const cancelOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      closePicker()
    }
    window.addEventListener('keydown', cancelOnEscape)
    return () => window.removeEventListener('keydown', cancelOnEscape)
  }, [selecting, copying])

  const unknown = p.gpus.some((g) => g.availability === 'unknown')
  const load = p.cpu.loadAverage
  const loadText = (value: string) =>
    p.cpu.available === false ? '—' : value + ' / ' + p.cpu.coreCount + tr(' cores')
  return (
    <section className="overview">
      <article className="metricCard cpuCard">
        <Background history={history} series={['cpu']} usage={p.cpu.usagePercent} />
        <div className="row cardHead">
          <strong className="grow">CPU</strong>
          <strong>{pct(p.cpu.usagePercent)}</strong>
          {win && (
            <Button
              name="info"
              title={tr('Windows hardware sensors')}
              click={() => setCpuInfo(!cpuInfo)}
              active={cpuInfo}
            />
          )}
          {d.cpuLimit != null && (
            <Button name="info" title={tr('CPU Quota')} click={() => setCpuInfo(!cpuInfo)} active={cpuInfo} />
          )}
        </div>
        <Meter label="CPU" value={p.cpu.usagePercent} />
        {win ? (
          <div title={win.name}>
            <DetailRow label={tr('Cores')} value={p.cpu.coreCount + 'C / ' + win.threads + 'T'} />
            <DetailRow
              label={tr('Speed')}
              value={win.mhz == null ? '—' : (win.mhz / 1000).toFixed(2) + ' GHz'}
            />
            <DetailRow
              label={tr('Temp')}
              value={win.temp == null ? sensorText : Math.round(win.temp) + ' °C'}
            />
            {cpuInfo && (
              <div className="extraInfo">
                <div>{win.name}</div>
                <DetailRow
                  label={tr('Power')}
                  value={win.watts == null ? '—' : win.watts.toFixed(1) + ' W'}
                />
                {win.fans.map((f) => (
                  <DetailRow
                    key={f.channel}
                    label={tr('Fan {0}', f.channel)}
                    value={Math.round(f.rpm) + ' RPM'}
                  />
                ))}
                {!win.fans.length && <DetailRow label={tr('Fans')} value={sensorText} />}
                {win.sensorState === 'disabled' && (
                  <p>
                    {tr(
                      'Enable Kernel Sensors in Argus settings on this computer for temperature and supported fans.',
                    )}
                  </p>
                )}
                {!['ready', 'pending', 'disabled'].includes(win.sensorState) && (
                  <p>{tr('Check the Argus service, driver and sensor support on this computer.')}</p>
                )}
              </div>
            )}
          </div>
        ) : (
          <div title={tr('Load average / CPU cores')}>
            <DetailRow label={tr('1 min')} value={loadText(load.oneMinute)} />
            <DetailRow label={tr('5 min')} value={loadText(load.fiveMinutes)} />
            <DetailRow label={tr('15 min')} value={loadText(load.fifteenMinutes)} />
          </div>
        )}
        {cpuInfo && d.cpuLimit != null && (
          <div className="extraInfo">
            {tr('Quota')} {d.cpuLimit} {tr('cores ·')} {pct(d.cpuUsed)}
          </div>
        )}
      </article>
      <article className="metricCard ramCard">
        <Background history={history} series={['mem']} usage={p.memory.usagePercent} />
        <div className="row cardHead">
          <strong className="grow">{tr('Memory')}</strong>
          <strong>{pct(p.memory.usagePercent)}</strong>
          {(d.cache || d.swap || d.memoryLimit != null) && (
            <Button
              name="info"
              title={tr('Cache, Swap, and Memory Quota')}
              click={() => setRamInfo(!ramInfo)}
              active={ramInfo}
            />
          )}
        </div>
        <Meter label={tr('Memory')} value={p.memory.usagePercent} />
        <DetailRow label={tr('Used')} value={p.memory.usedText} />
        <DetailRow label={tr('Available')} value={p.memory.availableText} />
        <DetailRow label={tr('Total')} value={p.memory.totalText} />
        {ramInfo && (
          <div className="extraInfo">
            {d.cache && (
              <div>
                {tr('Cache')} {d.cache}
              </div>
            )}
            {d.swap && (
              <div>
                {tr('Swap')} {d.swap}
              </div>
            )}
            {d.memoryLimit != null && (
              <div>
                {tr('Quota')} {size(d.memoryUsed)} / {size(d.memoryLimit)}
              </div>
            )}
          </div>
        )}
      </article>
      <StorageCard performance={p} history={history} />
      <TrafficCard
        history={history}
        title={d.local ? tr('Network') : tr('Server Network')}
        up={p.network.transmitText}
        down={p.network.receiveText}
      />
      {win?.battery ? (
        <article className="metricCard">
          <div className="row cardHead">
            <strong className="grow">{tr('Battery')}</strong>
            <strong>{pct(win.battery.percent)}</strong>
          </div>
          <Meter label={tr('Battery')} value={win.battery.percent} color={batteryTone(win.battery.percent)} />
          <small>{win.battery.plugged ? tr('Plugged in') : tr('On battery')}</small>
        </article>
      ) : win || d.local ? (
        <article className="metricCard">
          <Background history={history} series={['read', 'write']} rate />
          <div className="row cardHead">
            <strong>{tr('Disk I/O')}</strong>
          </div>
          <DetailRow label={tr('Read')} value={p.diskIo.readText} />
          <DetailRow label={tr('Write')} value={p.diskIo.writeText} />
        </article>
      ) : (
        <TrafficCard
          history={history}
          title={tr('Local SSH')}
          up={p.sshTraffic.uploadText}
          down={p.sshTraffic.downloadText}
          latency={p.sshTraffic.latencyText || '—'}
          unavailable={d.ss === false}
        />
      )}
      {!!p.gpus.length && (
        <section className="metricCard gpuGroup" aria-label={tr('GPUs')}>
          <div className="gpuSummary">
            <div className="row cardHead">
              <strong>GPU</strong>
              <span className="grow">
                {selecting
                  ? tr('Click cards to select')
                  : unknown
                    ? tr('Idle count unknown')
                    : tr('Idle ') + idle + ' / ' + p.gpus.length}
              </span>
              {(selecting || eligible.length > 0) && (
                <div className="row cudaActions">
                  <button
                    type="button"
                    className={'cudaAction' + (selecting ? ' primary' : '')}
                    ref={cudaButton}
                    title={tr(
                      selecting
                        ? 'Copy CUDA_VISIBLE_DEVICES for selected GPUs'
                        : 'Select GPUs to copy CUDA_VISIBLE_DEVICES',
                    )}
                    disabled={selecting && (!ids.length || copying)}
                    onClick={cudaAction}
                  >
                    {icon('copy')}
                    {selecting ? tr('Copy ({0})', ids.length) : tr('Copy Env Var')}
                  </button>
                  {selecting && (
                    <Button
                      name="close"
                      title={tr('Cancel GPU selection (Esc)')}
                      disabled={copying}
                      click={closePicker}
                    />
                  )}
                </div>
              )}
            </div>
            <div className="row gpuTotals">
              <span>
                {tr('Avg. utilization')} <strong>{pct(p.gpuSummary.averageUtil)}</strong>
              </span>
              <span>
                {tr('VRAM')} <strong>{p.gpuSummary.memPairStr}</strong>
              </span>
            </div>
          </div>
          <div className="gpus" ref={gpuList}>
            {p.gpus.map((g) => (
              <GpuCard
                key={g.idx}
                device={g}
                history={history}
                selection={
                  selecting && g.cudaIndex !== null
                    ? {
                        checked: ids.includes(g.idx),
                        disabled: copying,
                        toggle: () =>
                          setSelection((current) => {
                            if (!current) return current
                            return current.includes(g.idx)
                              ? current.filter((id) => id !== g.idx)
                              : [...current, g.idx]
                          }),
                      }
                    : undefined
                }
                showProcesses={() => showProcesses(g.idx)}
              />
            ))}
          </div>
          {driverOnly && (
            <p className="driverNote">
              {tr('Only VRAM usage is shown for host PIDs that cannot be verified in this environment.')}
            </p>
          )}
        </section>
      )}
    </section>
  )
}
