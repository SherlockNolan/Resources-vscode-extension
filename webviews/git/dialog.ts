import { useRef, type MouseEvent, type PointerEvent } from 'react'

function outside(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false
  const { left, top, right, bottom } = event.currentTarget.getBoundingClientRect()
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom
}

export function useBackdropDismiss(dismiss: () => void) {
  const pressedOutside = useRef(false)
  return {
    onPointerDown(event: PointerEvent<HTMLDialogElement>) {
      pressedOutside.current = event.button === 0 && outside(event)
    },
    onClick(event: MouseEvent<HTMLDialogElement>) {
      const dismissClick = pressedOutside.current && outside(event)
      pressedOutside.current = false
      if (dismissClick) dismiss()
    },
  }
}
