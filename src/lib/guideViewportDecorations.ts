/** Imperative timeline decoration only. A row/viewport commit always reconciles
 * new DOM; a pure vertical scroll with identical horizontal geometry does not
 * need to repeatedly measure the sticky header or rewrite programme labels.
 */
export function createGuideViewportDecorations() {
  let last: { owner: HTMLElement; left: number; width: number } | null = null
  let shifted = new Map<HTMLElement, number>()

  const resetShift = (label: HTMLElement) => {
    if (label.style.transform) label.style.transform = ''
    if (label.style.getPropertyValue('--prog-label-shift')) label.style.removeProperty('--prog-label-shift')
  }
  const clear = () => {
    for (const label of shifted.keys()) resetShift(label)
    shifted = new Map()
    last = null
  }

  const sync = (owner: HTMLElement, leftPx: number, width: number,
    updateOverview: (left: number) => void, committed = false, current = () => true): boolean => {
    if (!current()) return false
    if (!committed && last?.owner === owner && last.left === leftPx && last.width === width) return false
    if (last && last.owner !== owner) clear()

    // All geometry reads precede all writes. Interleaving visibility/
    // transform writes with the next getBoundingClientRect can force repeated
    // layout work in WebKit even when not a single label changes.
    const tickVisibility: Array<{ tick: HTMLElement; visibility: string }> = []
    let nowPlacement: { anchor: HTMLElement; label: HTMLElement; visible: boolean; transform: string; stem: string } | null = null
    const corner = owner.querySelector<HTMLElement>('.guide-corner')
    if (corner) {
      const left = corner.getBoundingClientRect().right
      const right = owner.getBoundingClientRect().left + owner.clientLeft + owner.clientWidth
      for (const tick of owner.querySelectorAll<HTMLElement>('.tick-label')) {
        const bounds = tick.getBoundingClientRect()
        tickVisibility.push({ tick, visibility: bounds.left >= left && bounds.right <= right ? '' : 'hidden' })
      }
      const anchor = owner.querySelector<HTMLElement>('.guide-now-indicator')
      const label = anchor?.querySelector<HTMLElement>('.guide-now-label')
      if (anchor && label) {
        const anchorX = anchor.getBoundingClientRect().left
        const labelWidth = label.getBoundingClientRect().width
        const visible = labelWidth > 0 && right - left >= labelWidth && anchorX >= left && anchorX <= right
        const labelLeft = Math.max(left, Math.min(right - labelWidth, anchorX - labelWidth / 2))
        nowPlacement = { anchor, label, visible, transform: `translateX(${labelLeft - anchorX}px)`, stem: `${anchorX - labelLeft}px` }
      }
    }

    const nextShifted = new Map<HTMLElement, number>()
    for (const cell of owner.querySelectorAll<HTMLElement>('.prog[data-p-left]')) {
      const pLeft = Number(cell.dataset.pLeft)
      const pWidth = Number(cell.dataset.pWidth)
      if (pLeft < leftPx && pLeft + pWidth > leftPx + 36) {
        const label = cell.querySelector<HTMLElement>('.prog-label')
        const dx = Math.min(Math.round(leftPx - pLeft), Math.max(0, pWidth - 76))
        if (label && dx > 0) nextShifted.set(label, dx)
      }
    }

    // The overview reads scrollWidth/clientWidth before updating its own
    // visual state. Nothing above has changed layout yet.
    if (!current()) return false
    updateOverview(leftPx)
    if (!current()) return false
    for (const { tick, visibility } of tickVisibility) {
      if (tick.style.visibility !== visibility) tick.style.visibility = visibility
    }
    if (nowPlacement) {
      const { anchor, label, visible, transform, stem } = nowPlacement
      const visibility = visible ? '' : 'hidden'
      if (anchor.style.visibility !== visibility) anchor.style.visibility = visibility
      if (visible) {
        if (label.style.transform !== transform) label.style.transform = transform
        if (anchor.style.getPropertyValue('--now-stem-x') !== stem) anchor.style.setProperty('--now-stem-x', stem)
      }
    }
    for (const [label, dx] of nextShifted) {
      const transform = `translateX(${dx}px)`
      const shift = `${dx}px`
      if (label.style.transform !== transform) label.style.transform = transform
      if (label.style.getPropertyValue('--prog-label-shift') !== shift) label.style.setProperty('--prog-label-shift', shift)
    }
    for (const label of shifted.keys()) if (!nextShifted.has(label)) resetShift(label)
    shifted = nextShifted
    last = { owner, left: leftPx, width }
    return true
  }
  return { sync, clear }
}

/** Bounded exact-timestamp cache for static programme/tick labels only. The
 * caller owns the format/fold closure; arbitrary moving overview times are
 * deliberately not passed through this cache.
 */
export function createGuideClockCache(format: (instant: number) => string, limit = 512) {
  const cache = new Map<number, string>()
  const cap = Math.max(1, Math.min(512, Math.floor(limit) || 1))
  return (instant: number): string => {
    const cached = cache.get(instant)
    if (cached !== undefined) return cached
    const label = format(instant)
    if (cache.size >= cap) cache.delete(cache.keys().next().value!)
    cache.set(instant, label)
    return label
  }
}

export type GuideFrameMode = 'scroll' | 'commit' | 'jump' | 'invalidate' | 'observe'
export type GuideActualFrame = { left: number; top: number; width: number; height: number }
export type GuideFrameReceipt = { owner: HTMLElement; apply: (receipt: GuideFrameReceipt, mode: GuideFrameMode) => void }

/** One live committed geometry occurrence, not merely an element identity.
 * Cancelled callbacks may still arrive: exact ticket/receipt checks make
 * them inert even when the same element survives another zoom/day commit.
 */
export function createGuideFrameOwner(
  request: (callback: FrameRequestCallback) => number,
  cancel: (id: number) => void,
) {
  let current: GuideFrameReceipt | null = null
  let pending: { receipt: GuideFrameReceipt; id: number | null; mode: GuideFrameMode } | null = null
  const isCurrent = (receipt: GuideFrameReceipt) => current === receipt && receipt.owner.isConnected
  const forOwner = (owner: HTMLElement | null) => current?.owner === owner && owner?.isConnected ? current : null

  const retirePending = () => {
    const previous = pending
    pending = null
    if (previous?.id !== null && previous?.id !== undefined) cancel(previous.id)
  }
  const enqueue = (receipt: GuideFrameReceipt, mode: GuideFrameMode = 'scroll') => {
    if (!isCurrent(receipt)) return false
    if (pending?.receipt === receipt) {
      if (mode === 'invalidate') pending.mode = mode
      return false
    }
    const ticket = { receipt, id: null as number | null, mode }
    pending = ticket
    ticket.id = request(() => {
      if (pending !== ticket || !isCurrent(receipt)) return
      pending = null
      receipt.apply(receipt, ticket.mode)
    })
    return true
  }
  const commit = (owner: HTMLElement | null, apply: GuideFrameReceipt['apply']) => {
    if (current && current.owner === owner && current.apply === apply) return current
    const carry = pending && pending.receipt.owner === owner ? pending.mode : null
    retirePending()
    current = owner && owner.isConnected ? { owner, apply } : null
    if (current && carry) enqueue(current, carry)
    return current
  }
  const read = (receipt: GuideFrameReceipt): GuideActualFrame | null => {
    if (!isCurrent(receipt)) return null
    const { owner } = receipt
    const frame = { left: owner.scrollLeft, top: owner.scrollTop, width: owner.clientWidth || 1200, height: owner.clientHeight || 0 }
    return isCurrent(receipt) ? frame : null
  }
  const scroll = (receipt: GuideFrameReceipt, options: ScrollToOptions, mode: GuideFrameMode) => {
    if (!isCurrent(receipt)) return false
    receipt.owner.scrollTo(options)
    // A requested target is not a painted position, including smooth scroll.
    if (!isCurrent(receipt)) return false
    receipt.apply(receipt, mode)
    return true
  }
  const clear = () => { retirePending(); current = null }
  return { commit, forOwner, isCurrent, read, enqueue, scroll, clear }
}

/** Observe only independent header geometry (not shifted programme labels),
 * reusing observed elements between commits. Resize/font notifications are
 * coalesced by the caller's exact frame owner.
 */
export function createGuideDecorationInvalidator(
  makeObserver: (callback: ResizeObserverCallback) => ResizeObserver,
  fonts: FontFaceSet | undefined,
  invalidate: (owner: HTMLElement) => void,
) {
  type Occurrence = { owner: HTMLElement; observed: Set<Element>; observer: ResizeObserver; onFont: () => void }
  let occurrence: Occurrence | null = null
  const clear = () => {
    const previous = occurrence
    occurrence = null
    if (!previous) return
    previous.observer.disconnect()
    fonts?.removeEventListener('loadingdone', previous.onFont)
    fonts?.removeEventListener('loadingerror', previous.onFont)
  }
  const commit = (owner: HTMLElement | null) => {
    if (!owner || !owner.isConnected) { clear(); return }
    if (occurrence?.owner !== owner) {
      clear()
      const observed = new Set<Element>()
      let record: Occurrence | null = null
      const notify = () => {
        if (record && occurrence === record && owner.isConnected) invalidate(owner)
      }
      const observer = makeObserver((entries) => {
        if (record && occurrence === record && entries.some(entry => observed.has(entry.target))) notify()
      })
      record = { owner, observed, observer, onFont: notify }
      occurrence = record
      fonts?.addEventListener('loadingdone', notify)
      fonts?.addEventListener('loadingerror', notify)
      void fonts?.ready.then(notify, () => undefined)
    }
    const record = occurrence!
    const next = new Set<Element>([owner, ...owner.querySelectorAll('.guide-corner, .tick-label, .guide-now-label')])
    for (const element of record.observed) if (!next.has(element)) {
      record.observed.delete(element)
      record.observer.unobserve(element)
    }
    for (const element of next) if (!record.observed.has(element)) {
      record.observed.add(element)
      record.observer.observe(element)
    }
  }
  return { commit, clear }
}
