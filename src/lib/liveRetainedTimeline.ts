/** Read the current media element's retained positions; never make an envelope across holes seekable. */
export function liveRetainedTimeline(ranges: Pick<TimeRanges, 'length' | 'start' | 'end'>, limitSec: number) {
  if (!Number.isFinite(limitSec) || limitSec <= 0 || !ranges.length) return null
  try {
    const edge = ranges.end(ranges.length - 1)
    if (!Number.isFinite(edge)) return null
    const retained: { start: number; end: number }[] = []
    for (let i = 0; i < ranges.length; i++) {
      const start = Math.max(ranges.start(i) + 0.5, edge - limitSec)
      const end = ranges.end(i) - 0.25
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) retained.push({ start, end })
    }
    const first = retained[0]
    const last = retained[retained.length - 1]
    if (!first || !last) return null
    const start = first.start
    const end = last.end
    return end - start > 1 ? { start, end, edge, retained } : null
  } catch {
    return null
  }
}

export function retainedTimelineHas(window: NonNullable<ReturnType<typeof liveRetainedTimeline>>, seconds: number) {
  return Number.isFinite(seconds) && window.retained.some(range => seconds >= range.start && seconds <= range.end)
}

export function stepLiveRetainedTimeline(window: NonNullable<ReturnType<typeof liveRetainedTimeline>>, current: number, direction: -1 | 1) {
  if (!Number.isFinite(current)) return null
  const target = current + direction
  if (direction === 1) {
    const next = window.retained.find(range => range.end >= target)
    return next ? Math.max(next.start, target) : window.end
  }
  let previous: (typeof window.retained)[number] | undefined
  for (const range of window.retained) { if (range.start <= target) previous = range }
  return previous ? Math.min(previous.end, target) : window.start
}
