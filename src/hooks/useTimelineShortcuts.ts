import { useEffect, useRef } from 'react'

/** Stable global keyboard shortcuts (`Space`, `R`, `H`) via ref (`advanced-event-handler-refs`). */
export function useTimelineShortcuts(handlers: {
  onTogglePlay: () => void
  onReplay: () => void
  onToggleClean: () => void
}): void {
  const ref = useRef(handlers)
  ref.current = handlers

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (
        !target ||
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      ) {
        return
      }
      if (e.code === 'Space') {
        if (target.closest('button, a, [role="switch"], [role="button"]')) return
        e.preventDefault()
        ref.current.onTogglePlay()
      } else if (e.key.toLowerCase() === 'r') {
        ref.current.onReplay()
      } else if (e.key.toLowerCase() === 'h') {
        ref.current.onToggleClean()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
