// The vendor has already sought over the initial gap. Never issue an app
// seek, move the clock, or credit playback here.
export const NATIVE_HLS_STARTUP_SEEK_GRACE_MS = 2_000
const CONTIGUOUS_BUFFER_SECONDS = 2
const NEAR_BUFFER_START_SECONDS = 0.05

type StartupMedia = Pick<HTMLVideoElement, 'currentSrc' | 'currentTime' | 'readyState' |
  'paused' | 'seeking' | 'ended' | 'error' | 'videoWidth' | 'buffered'>
type StartupSeek = { source: string; time: number; contiguousAhead: number }

function snapshot(media: StartupMedia): StartupSeek | null {
  try {
    const source = media.currentSrc, time = media.currentTime
    if (!source.startsWith('blob:') || !Number.isFinite(time) || time < 0 ||
        media.readyState !== 1 || !media.seeking || media.paused || media.ended ||
        media.error || !(media.videoWidth > 0)) return null
    const ranges = media.buffered
    if (!Number.isSafeInteger(ranges.length) || ranges.length <= 0 || ranges.length > 64) return null
    for (let index = 0; index < ranges.length; index++) {
      const start = ranges.start(index), end = ranges.end(index)
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return null
      if (time >= start && time < end && time - start <= NEAR_BUFFER_START_SECONDS) {
        if (media.currentSrc !== source || media.currentTime !== time || !media.seeking ||
            media.readyState !== 1 || media.paused || media.ended || media.error) return null
        return { source, time, contiguousAhead: end - time }
      }
    }
  } catch { /* raced or unavailable decoder ranges are not admission */ }
  return null
}

/** One bounded vendor recovery for a current, nonfatal startup gap seek
 * that is still pending inside a real continuous buffer after a grace.
 * A qualified gap event is required; buffering alone does not admit a retry.
 * The timer neither changes a media clock nor renews an existing watchdog. */
export function createNativeHlsStartupSeekRecovery(
  media: StartupMedia,
  owns: () => boolean,
  recover: (receipt: StartupSeek) => void,
) {
  let pending: Pick<StartupSeek, 'source' | 'time'> | null = null
  let timer: number | null = null
  let retired = false, used = false
  const cancelGrace = () => {
    if (timer !== null) window.clearTimeout(timer)
    timer = null
  }
  const cancel = () => {
    cancelGrace()
    pending = null
  }
  const read = () => {
    if (retired || used || !owns()) return null
    const current = snapshot(media)
    return current && owns() ? current : null
  }
  const same = (current: StartupSeek) =>
    !!pending && current.source === pending.source && current.time === pending.time
  const consider = () => {
    if (!pending) return
    const current = read()
    if (!current || !same(current)) { cancel(); return }
    // Keep the exact gap identity, but insufficient observed continuous
    // buffer breaks the grace even if it grows again before the old deadline.
    if (current.contiguousAhead <= CONTIGUOUS_BUFFER_SECONDS) { cancelGrace(); return }
    if (timer !== null) return
    timer = window.setTimeout(() => {
      timer = null
      const stalled = read()
      if (!stalled || !same(stalled)) { cancel(); return }
      // A shrinking buffer no longer proves the stuck-in-buffer condition.
      // Only another buffer event could admit a later grace.
      if (stalled.contiguousAhead <= CONTIGUOUS_BUFFER_SECONDS) return
      cancel()
      used = true
      recover(stalled)
    }, NATIVE_HLS_STARTUP_SEEK_GRACE_MS)
  }
  return {
    gap() {
      const current = read()
      if (!current) { cancel(); return }
      if (!same(current)) {
        cancel()
        pending = { source: current.source, time: current.time }
      }
      consider()
    },
    buffered: consider,
    cancel,
    retire() { retired = true; cancel() },
  }
}
