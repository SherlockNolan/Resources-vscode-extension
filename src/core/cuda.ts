import { tr } from '../i18n'
import type { Device } from '../types'

export function cudaExportCommand(
  gpus: readonly Pick<Device, 'idx' | 'cudaIndex'>[],
  selection: unknown,
  windows = false,
): string {
  const knownIds = new Map(gpus.map((gpu) => [gpu.idx, windows ? gpu.cudaIndex : gpu.idx]))
  if (
    !Array.isArray(selection) ||
    !selection.length ||
    !selection.every(
      (id) =>
        Number.isSafeInteger(id) &&
        id >= 0 &&
        Number.isSafeInteger(knownIds.get(id)) &&
        knownIds.get(id)! >= 0,
    )
  ) {
    throw new Error(tr('The selected GPUs are no longer available'))
  }

  const ids = [...new Set(selection.map((id) => knownIds.get(id)!))].sort((a, b) => a - b).join(',')
  return windows ? "$env:CUDA_VISIBLE_DEVICES='" + ids + "'" : 'export CUDA_VISIBLE_DEVICES=' + ids
}
