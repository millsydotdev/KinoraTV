import { useEffect, useRef, useState } from 'react'
import './lab-stock-new-badge.css'

function currentTurkishMonth() {
  return new Intl.DateTimeFormat('tr-TR', { month: 'long' }).format(new Date())
}

/** A DEV-only content-and-motion comparator for the pinned decorative badge scene. */
export function LabStockNewBadgeFixture() {
  const [month, setMonth] = useState<string | null>(null)
  const marqueeRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    setMonth(currentTurkishMonth())
  }, [])

  useEffect(() => {
    const marquee = marqueeRef.current
    const card = marquee?.closest('.kp-lab-stock-new-card')
    if (!marquee || !card) return

    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const forcedColorPreference = window.matchMedia('(forced-colors: active)')
    let visible = false
    let hovered = false
    let rate = 1
    let offset = 0
    let previousTime = 0
    let frame = 0

    const reduced = () => motionPreference.matches || forcedColorPreference.matches || document.documentElement.dataset.motion === 'reduce'
    const stop = () => {
      if (frame) window.cancelAnimationFrame(frame)
      frame = 0
      previousTime = 0
      marquee.dataset.flowRunning = 'false'
    }
    const animate = (now: number) => {
      frame = 0
      if (!visible || reduced()) {
        marquee.style.transform = ''
        stop()
        return
      }
      const delta = previousTime ? Math.min((now - previousTime) / 1000, .1) : 0
      previousTime = now
      rate += ((hovered ? 3.5 : 1) - rate) * Math.min(1, delta * 1.6)
      offset = (offset + delta * .4 * rate) % 1
      marquee.style.transform = `translateX(${-offset * 25}%)`
      marquee.dataset.flowRunning = 'true'
      frame = window.requestAnimationFrame(animate)
    }
    const start = () => {
      if (!frame && visible && !reduced()) frame = window.requestAnimationFrame(animate)
      else if (reduced()) {
        marquee.style.transform = ''
        stop()
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry) return
      visible = entry.isIntersecting
      marquee.dataset.flowVisible = String(visible)
      if (visible) start()
      else stop()
    })
    const enter = (event: Event) => {
      hovered = (event as PointerEvent).pointerType === 'mouse'
      start()
    }
    const leave = () => { hovered = false }
    const onMotionChange = () => start()
    const rootObserver = new MutationObserver(onMotionChange)

    observer.observe(card)
    card.addEventListener('pointerenter', enter)
    card.addEventListener('pointerleave', leave)
    motionPreference.addEventListener('change', onMotionChange)
    forcedColorPreference.addEventListener('change', onMotionChange)
    rootObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] })

    return () => {
      stop()
      observer.disconnect()
      rootObserver.disconnect()
      card.removeEventListener('pointerenter', enter)
      card.removeEventListener('pointerleave', leave)
      motionPreference.removeEventListener('change', onMotionChange)
      forcedColorPreference.removeEventListener('change', onMotionChange)
    }
  }, [])

  return (
    <article className="kp-lab-stock-new-card" data-sample="stock-glass-badge-new">
      <p className="kp-lab-stock-new-month" data-month-ready={month ? 'true' : 'false'}>
        {month ?? 'Month loading'}
      </p>
      <p className="kp-lab-stock-new-copy">Sliders, switches and checkboxes, now in liquid glass.</p>
      <span className="kp-lab-stock-new-badge" data-stock-badge="new" aria-label="New">
        <span className="kp-lab-stock-new-badge-label sr-only">New</span>
        <span className="kp-lab-stock-new-marquee" ref={marqueeRef} aria-hidden="true">
          {Array.from({ length: 4 }, (_, index) => (
            <span className="kp-lab-stock-new-marquee-item" key={index}>
              <span>New</span><span className="kp-lab-stock-new-separator" />
            </span>
          ))}
        </span>
      </span>
    </article>
  )
}
