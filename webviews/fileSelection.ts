import {
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'

// Only a slice of the listing is mounted. Measure one cell and work in scroll-content
// coordinates so offscreen rows remain selected as the virtual window moves.
export function useFileSelectionBox(
  listing: HTMLDivElement | null,
  keys: string[],
  grid: boolean,
  columns: number,
  rowHeight: number,
  firstRow: number,
  selection: Set<string>,
  select: (next: Set<string>) => void,
  anchor: RefObject<string | undefined>,
) {
  const box = useRef<HTMLDivElement>(null)
  const stop = useRef<() => void>(undefined)
  const dragged = useRef(false)
  const [dragging, setDragging] = useState(false)
  useLayoutEffect(() => () => stop.current?.(), [listing, keys, columns, grid])

  function start(event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0 || !event.isPrimary || event.pointerType === 'touch') return
    dragged.current = false
    const list = event.currentTarget
    const first = list.querySelector<HTMLElement>('.item')
    const rect = box.current
    if (!first || !rect || (event.target as Element).closest('.head, button, input, [draggable=true]')) return
    const { clientX: x, clientY: y, pointerId, shiftKey } = event
    const toggle = event.ctrlKey || event.metaKey
    const bounds = list.getBoundingClientRect()
    const width = list.clientWidth,
      height = list.clientHeight
    if (x >= bounds.left + width || y >= bounds.top + height) return // scrollbars
    const cell = first.getBoundingClientRect()
    const left = cell.left - bounds.left + list.scrollLeft
    const top = cell.top - bounds.top + list.scrollTop - firstRow * rowHeight
    const step = grid ? cell.width + parseFloat(getComputedStyle(first.parentElement!).columnGap) : 1
    const originX = x - bounds.left + list.scrollLeft
    const originY = y - bounds.top + list.scrollTop
    const header = grid ? 0 : top
    let px = x,
      py = y,
      frame = 0,
      lastRange = '',
      lastKey: string | undefined
    const listeners = new AbortController()
    const options = { signal: listeners.signal, capture: true }
    const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

    function draw() {
      const endX = list.scrollLeft + clamp(px - bounds.left, 0, width)
      const endY = list.scrollTop + clamp(py - bounds.top, header, height)
      const x1 = Math.min(endX, originX),
        x2 = Math.max(endX, originX)
      const y1 = Math.min(endY, originY),
        y2 = Math.max(endY, originY)
      Object.assign(rect!.style, {
        left: x1 + 'px',
        top: y1 + 'px',
        width: x2 - x1 + 'px',
        height: y2 - y1 + 'px',
      })
      // Exclude the gaps between tiles. Details rows span the whole listing.
      const row = Math.max(0, Math.floor((y1 - top - cell.height) / rowHeight) + 1)
      const endRow = Math.min(Math.ceil(keys.length / columns), Math.ceil((y2 - top) / rowHeight))
      const col = grid ? Math.max(0, Math.floor((x1 - left - cell.width) / step) + 1) : 0
      const endCol = grid ? Math.min(columns, Math.ceil((x2 - left) / step)) : 1
      const range = [row, endRow, col, endCol].join('/')
      if (range === lastRange) return
      lastRange = range
      const next = new Set(toggle || shiftKey ? selection : [])
      lastKey = undefined
      for (let r = row; r < endRow; r++) {
        for (let i = r * columns + col; i < Math.min(keys.length, r * columns + endCol); i++) {
          const key = keys[i]
          if (toggle && selection.has(key)) next.delete(key)
          else {
            next.add(key)
            if (!lastKey || endY >= originY) lastKey = key
          }
        }
      }
      select(next)
    }
    function update() {
      frame = 0
      const offset = py - bounds.top
      const dy = offset < header + 20 ? offset - header - 20 : Math.max(0, offset - height + 20)
      const previous = list.scrollTop
      if (dy) list.scrollTop += clamp(dy, -22, 22)
      draw()
      if (previous !== list.scrollTop) frame = requestAnimationFrame(update)
    }
    const finish = () => {
      stop.current = undefined
      listeners.abort()
      cancelAnimationFrame(frame)
      rect.hidden = true
      if (list.hasPointerCapture(pointerId)) list.releasePointerCapture(pointerId)
      setDragging(false)
    }
    const cancel = () => {
      if (dragged.current) select(selection)
      finish()
    }
    stop.current = finish
    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerId !== pointerId) return
        px = e.clientX
        py = e.clientY
        if (!dragged.current) {
          if (Math.hypot(px - x, py - y) < 4) return
          dragged.current = true
          list.setPointerCapture(pointerId)
          list.focus({ preventScroll: true })
          rect.hidden = false
          setDragging(true)
        }
        if (!frame) frame = requestAnimationFrame(update)
      },
      options,
    )
    window.addEventListener(
      'pointerup',
      (e) => {
        if (e.pointerId !== pointerId) return
        if (dragged.current) {
          px = e.clientX
          py = e.clientY
          draw()
          if (!shiftKey) anchor.current = lastKey
        }
        finish()
      },
      options,
    )
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape' || !dragged.current) return
        e.preventDefault()
        e.stopImmediatePropagation()
        cancel()
      },
      options,
    )
    window.addEventListener('blur', cancel, { signal: listeners.signal })
    window.addEventListener(
      'pointercancel',
      (e) => {
        if (e.pointerId === pointerId) cancel()
      },
      options,
    )
    list.addEventListener('lostpointercapture', cancel, { signal: listeners.signal })
    list.addEventListener(
      'scroll',
      () => {
        if (dragged.current && !frame) frame = requestAnimationFrame(update)
      },
      options,
    )
  }
  return {
    box,
    dragging,
    onPointerDown: start,
    onClickCapture: (e: React.MouseEvent) => {
      // Chromium sends a click after releasing pointer capture.
      if (dragged.current && e.detail) e.stopPropagation()
    },
  }
}
