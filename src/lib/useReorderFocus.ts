import { useLayoutEffect, useRef } from 'react'

/** Keeps the moved row in the keyboard workflow after React updates a keyed list. */
export function useReorderFocus() {
  const list = useRef<HTMLUListElement>(null)
  const pendingFocus = useRef<{ index: number; direction: 'up' | 'down' } | null>(null)

  useLayoutEffect(() => {
    const target = pendingFocus.current
    if (!target) return
    pendingFocus.current = null
    const row = list.current?.children[target.index]
    const control = row?.querySelector<HTMLButtonElement>(`[data-move-direction="${target.direction}"]:not(:disabled)`)
      ?? row?.querySelector<HTMLButtonElement>('[data-move-direction]:not(:disabled)')
    control?.focus()
  })

  const rememberFocus = (index: number, direction: 'up' | 'down') => {
    pendingFocus.current = { index, direction }
  }

  return { list, rememberFocus }
}
