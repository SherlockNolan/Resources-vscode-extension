const assert = require('node:assert/strict')
const { test } = require('node:test')
const { cudaExportCommand } = require('./engine.cjs')

test('CUDA export uses only the selected GPU IDs, regardless of occupancy', () => {
  const gpus = [
    { idx: 4, availability: 'busy' },
    { idx: 2, availability: 'unknown' },
    { idx: 1, availability: 'idle' },
    { idx: 0, availability: 'idle' },
  ]
  assert.equal(cudaExportCommand(gpus, [4, 2, 1]), 'export CUDA_VISIBLE_DEVICES=1,2,4')
  assert.equal(cudaExportCommand(gpus, [4, 4]), 'export CUDA_VISIBLE_DEVICES=4')
  assert.throws(() => cudaExportCommand(gpus, []))
  assert.throws(() => cudaExportCommand(gpus, [4, 9]))
  assert.throws(() => cudaExportCommand(gpus, ['4']))
})
