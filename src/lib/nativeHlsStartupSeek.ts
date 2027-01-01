// The vendor has already sought over the initial gap. Never issue an app
// seek, move the clock, or credit playback here.
export const NATIVE_HLS_STARTUP_SEEK_GRACE_MS = 2_000
const CONTIGUOUS_BUFFER_SECONDS = 2
const NEAR_BUFFER_START_SECONDS = 0.05
// A reattachment at the same WebKit range edge can repeat the stalled seek.
const STARTUP_RESTART_INTERIOR_SECONDS = 0.25

// Explicit app seek intent, independent of optional diagnostic tracing. A
// same-clock user seek must also retire startup recovery eligibility.
const seekIntents = new WeakMap<HTMLMediaElement, object>()
export function nativeStartupSeekIntentToken(media: HTMLMediaElement) {
  return seekIntents.get(media)
}
export function markNativeStartupSeekIntent(media: HTMLMediaElement) {
  seekIntents.set(media, {})
}

type StartupMedia = Pick<HTMLVideoElement, 'currentSrc' | 'currentTime' | 'readyState' |
  'paused' | 'seeking' | 'ended' | 'error' | 'videoWidth' | 'buffered' | 'seekable'>
type StartupSnapshot = { source: string; time: number; contiguousAhead: number; bufferStart: number; bufferEnd: number }
type StartupSeek = { source: string; time: number; contiguousAhead: number; restartPosition: number }

function snapshot(media: StartupMedia): StartupSnapshot | null {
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
        return { source, time, contiguousAhead: end - time, bufferStart: start, bufferEnd: end }
      }
    }
  } catch { /* raced or unavailable decoder ranges are not admission */ }
  return null
}

function interiorRestartPosition(media: StartupMedia, current: StartupSnapshot): number | null {
  if (current.contiguousAhead <= CONTIGUOUS_BUFFER_SECONDS) return null
  const target = current.bufferStart + STARTUP_RESTART_INTERIOR_SECONDS
  if (!Number.isFinite(target) || target <= current.time ||
      target - current.time > STARTUP_RESTART_INTERIOR_SECONDS + 1e-9 ||
      target >= current.bufferEnd || current.bufferEnd - target < 1) return null
  try {
    const seekable = media.seekable
    if (!Number.isSafeInteger(seekable.length) || seekable.length <= 0 || seekable.length > 64) return null
    for (let i = 0; i < seekable.length; i++) {
      const start = seekable.start(i), end = seekable.end(i)
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return null
      if (start <= current.time && target < end && end - target >= 1) return target
    }
  } catch { /* a raced seekable range is not admission */ }
  return null
}

// Re-read both real ranges and current media identity immediately before
// committing to the one recovery. Nothing writes the element's media clock.
export function nativeHlsStartupRestartCurrent(media: StartupMedia, receipt: StartupSeek): boolean {
  const current = snapshot(media)
  return !!current && current.source === receipt.source && current.time === receipt.time &&
    interiorRestartPosition(media, current) === receipt.restartPosition &&
    media.currentSrc === receipt.source && media.currentTime === receipt.time
}

type NativeStartupEngine = {
  readonly media: HTMLMediaElement | null
  readonly loadingEnabled: boolean
  detachMedia(): void
  attachMedia(media: HTMLMediaElement): void
  startLoad(position: number): void
}

// hls.js 1.7.5 recoverMediaError() restarts at the old media.currentTime.
// Mirror that one vendor reattachment, but startLoad at the already-proven
// interior position instead of repeating the failed range edge. Vendor
// buffering/decoding still owns the seek and no clock event credits playback.
export function restartNativeHlsAtBufferedInterior(
  engine: NativeStartupEngine, media: HTMLVideoElement, receipt: StartupSeek, owns: () => boolean,
): boolean {
  if (!owns() || engine.media !== media || !engine.loadingEnabled ||
      !nativeHlsStartupRestartCurrent(media, receipt) || !owns()) return false
  engine.detachMedia()
  if (!owns()) return false
  engine.attachMedia(media)
  if (!owns() || engine.media !== media) return false
  engine.startLoad(receipt.restartPosition)
  return true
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
  let graceTarget: number | null = null
  let retired = false, used = false
  const cancelGrace = () => {
    if (timer !== null) window.clearTimeout(timer)
    timer = null
    graceTarget = null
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
  const same = (current: StartupSnapshot) =>
    !!pending && current.source === pending.source && current.time === pending.time
  const consider = () => {
    if (!pending) return
    const current = read()
    if (!current || !same(current)) { cancel(); return }
    // Keep the exact gap identity, but insufficient observed continuous
    // buffer breaks the grace even if it grows again before the old deadline.
    const target = interiorRestartPosition(media, current)
    if (target === null) { cancelGrace(); return }
    if (timer !== null && graceTarget === target) return
    cancelGrace()
    graceTarget = target
    timer = window.setTimeout(() => {
      timer = null
      graceTarget = null
      const stalled = read()
      if (!stalled || !same(stalled)) { cancel(); return }
      // A shrinking or shifted buffered/seekable range no longer proves
      // the exact interior target. Only another buffer event may admit it.
      if (interiorRestartPosition(media, stalled) !== target || !owns()) return
      cancel()
      used = true
      recover({source: stalled.source, time: stalled.time, contiguousAhead: stalled.contiguousAhead, restartPosition: target})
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
