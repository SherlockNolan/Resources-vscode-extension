// Run the bundled collector in a Linux Node process without an SSH client.
const assert = require('node:assert/strict')
const { Session, sshExe } = require('../.test-output/engine.cjs')
const { setTimeout: delay } = require('node:timers/promises')
async function run() {
  assert.equal(process.platform, 'linux')
  assert.equal(sshExe, 'ssh')
  const s = new Session('', '', 'local')
  try {
    assert.equal(s.monitoring, false)
    await s.connect()
    assert.equal(s.monitoring, false)
    s.startMonitor(1)
    const start = Date.now()
    while (
      Date.now() - start < 16000 &&
      !(
        s.points.length >= 3 &&
        s.model?.processes.length &&
        s.model?.performance.cpu.coreCount &&
        s.model?.performance.disks.length
      )
    )
      await delay(250)
    const { cpu, memory, disks } = s.model.performance
    console.log({
      samples: s.points.length,
      cores: cpu.coreCount,
      memory: memory.totalText,
      disks: disks.length,
      processes: s.model.processes.length,
      warnings: s.warnings,
    })
    assert.ok(cpu.coreCount > 0)
    assert.ok(memory.totalText)
    assert.ok(
      s.model.processes.some((p) => p.pid === process.pid && p.startTicks && Number.isInteger(p.ppid)),
    )
    assert.ok(disks.length)
    assert.equal(s.details.local, true)
    s.toggle()
    const count = s.points.length
    await delay(1300)
    assert.equal(s.points.length, count)
  } finally {
    s.dispose()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
