import type { FileChange } from './model'

export type StashCandidate = { change: FileChange; stamp: string }
export type StashLine = { index: number; line: number; side: LineRange['side']; text: string }
export type StashPick = StashCandidate & {
  part?: { version: string; indices: number[]; preview: StashLine[] }
}
export type StashInventory = { head: string; branch: string; candidates: StashCandidate[]; blocked?: string }
export type LineRange = { side: 'original' | 'modified'; start: number; end: number }
export type StashSelection = { lines: LineRange[]; version: string } | { pick: true }

export function stashKey(f: FileChange) {
  return JSON.stringify([f.area, f.file])
}

export function stashable(f: FileChange) {
  return f.area === 'index' || f.area === 'changes'
}
