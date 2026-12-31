export function monitorSample(hosts) {
  const gpus = [72, 59, 66, 72, 100, 100, 0, 0].map((util, idx) => ({
    idx,
    name: 'NVIDIA GeForce RTX 4090',
    displayName: 'RTX 4090',
    util,
    isMine: idx === 4 || idx === 5,
    memPct: [15, 11, 13, 11, 31, 31, 0, 0][idx],
    memPairStr: [7.4, 5.1, 6.2, 5.2, 15.0, 15.0, 0, 0][idx].toFixed(1) + ' / 48.0G',
    temp: 44,
    power: { draw: '86', limit: '300' },
    users:
      idx < 6
        ? [
            {
              name: idx >= 4 ? 'worker' : 'demo',
              usedStr: [7.4, 5.1, 6.2, 5.2, 15.0, 15.0][idx].toFixed(1) + 'G',
            },
          ]
        : [],
    availability: idx >= 6 ? 'idle' : 'busy',
  }))
  const performance = {
    gpus,
    gpuSummary: { averageUtil: 58.625, memPairStr: '53.9 / 384.0G', memPct: 14 },
    cpu: {
      coreCount: 120,
      usagePercent: 42.1,
      loadAverage: { oneMinute: '2.1', fiveMinutes: '3.5', fifteenMinutes: '1.0' },
    },
    memory: { usagePercent: 30, usedText: '270 GiB', totalText: '900 GiB', availableText: '630 GiB' },
    network: { receiveText: '2 MB/s', transmitText: '5 KB/s' },
    diskIo: { readText: '24 MB/s', writeText: '2 MB/s', totalText: '26 MB/s' },
    sshTraffic: { latencyText: '24 ms', downloadText: '82 K/s', uploadText: '11 K/s' },
    disks: [
      {
        mount: '/',
        usedStr: '85.0G',
        totalStr: '200.0G',
        availableStr: '105.0G',
        pct: 48,
        occupiedPct: 47.5,
        reservedPct: 5,
        reservedStr: '10.0G',
      },
      { mount: '/data', usedStr: '926.0G', totalStr: '1.0T', availableStr: '98.0G', pct: 91 },
      { mount: '/home', usedStr: '90.0G', totalStr: '128.0G', availableStr: '38.0G', pct: 70 },
      { mount: '/projects', usedStr: '10.0G', totalStr: '100.0G', availableStr: '90.0G', pct: 10 },
    ],
  }
  const processes = [
    { pid: 42023, driverOnly: true, gpus: [{ idx: 0, vramStr: '65 GiB' }], user: '—', vram: 66560 },
    {
      pid: 2000,
      processKey: '2000:2300',
      startTicks: '345',
      user: 'demo',
      cpu: 121,
      memStr: '5 GiB',
      name: 'python',
      cmd: 'python run.py',
      vram: 0,
      gpus: [],
    },
  ]
  const points = Array.from({ length: 61 }, (_, i) => ({
    t: 1e8 + i * 1000,
    values: {
      ...Object.fromEntries(
        gpus.map((g, j) => [
          'gpu' + j,
          g.util ? g.util + Math.cos(i * 2 + j) * 6 - (i % (j + 13) === 5 ? 45 : 0) : 0,
        ]),
      ),
      mem: 30 + i / 100,
      sshUp: 7 + Math.cos(i * 3),
      sshDown: 3 + Math.sin(i * 4),
      cpu: 42 + 20 * Math.sin(i / 2),
      read: 7 + 6 * Math.cos(i * 3),
      write: 2,
      rx: 6 + Math.cos(i),
      tx: 4,
    },
  }))
  const sample = {
    tunnels: 2,
    host: hosts[0].host,
    hosts,
    points,
    model: { performance, processes },
    refreshSeconds: 7,
    historyMinutes: 5,
    details: { cpuLimit: 120, cpuUsed: 42, memoryLimit: 900 * 1024 ** 3, memoryUsed: 270 * 1024 ** 3 },
  }
  return sample
}
