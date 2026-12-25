import { tr } from '../i18n'
import type { Device } from '../types'

export function cudaExportCommand(gpus: readonly Pick<Device, 'idx'>[], selection: unknown): string {
  const knownIds = new Set(gpus.map((gpu) => gpu.idx))
  if (
    !Array.isArray(selection) ||
    !selection.length ||
    !selection.every((id) => Number.isSafeInteger(id) && id >= 0 && knownIds.has(id))
  ) {
    throw new Error(tr('The selected GPUs are no longer available'))
  }

  const ids = [...new Set<number>(selection)].sort((a, b) => a - b)
  return 'export CUDA_VISIBLE_DEVICES=' + ids.join(',')
}
