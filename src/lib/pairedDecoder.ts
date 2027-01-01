/** A single admitted VOD decoder. This object never crosses the transport boundary. */
export interface PairedDecoder {
  video: HTMLVideoElement
  source: string
  current(): boolean
  play(): void
  pause(): void
  seek(seconds: number): void
}

interface Position { positionMs: number; playing: boolean }
const MAX_MS = 604800000

/** The same device-local URL on two players can name unrelated origins. */
export function sharedPlaybackEndpoint(source: string): URL | null {
  let url: URL
  try { url = new URL(source) } catch { return null }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
  const host = url.hostname.toLowerCase().replace(/\.+$/, '')
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host === '0.0.0.0' ||
      host.startsWith('127.') || host === '[::]' || host === '[::1]' ||
      /^\[::(?:ffff:)?(?:7f[\da-f]{2}:|0\])/.test(host)) return null
  return url
}

/** Fail closed for different stream variants or editions. Never send raw refs or URLs. */
export async function editionDigest(ref: string, source: string, duration: number, serverEdition?: string): Promise<string | null> {
  const ms = Math.round(duration * 1000)
  if (!ref || !source || !Number.isSafeInteger(ms) || ms <= 0 || ms > MAX_MS || !globalThis.crypto?.subtle) return null
  let identity: string[]
  if (source.startsWith('mediaserver://')) {
    if (!serverEdition || !/^(movie|episode):ms:/.test(ref)) return null
    identity = ['server', serverEdition]
  } else if (source.startsWith('client-sync-media://')) {
    const id = source.slice('client-sync-media://'.length)
    if (!id || ref !== 'movie:xt:kinora-server:' + id) return null
    identity = ['paired-movie', id]
  } else {
    const url = sharedPlaybackEndpoint(source)
    if (!url) return null
    identity = ['web', ref, url.href]
  }
  const bytes = new TextEncoder().encode(JSON.stringify(['kinora-vod-v2', ...identity, ms]))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

function attached(owner: PairedDecoder): boolean {
  const v = owner.video
  return owner.current() && v.isConnected && !!owner.source && v.currentSrc === owner.source &&
    !v.error && !v.ended && v.playbackRate === 1 && Number.isFinite(v.duration) &&
    v.duration > 0 && v.duration * 1000 <= MAX_MS && v.seekable.length > 0
}

export function readPairedPosition(owner: PairedDecoder): Position | null {
  const v = owner.video
  if (!attached(owner) || v.seeking || v.readyState < (v.paused ? 2 : 3) ||
      !Number.isFinite(v.currentTime) || v.currentTime < 0 || v.currentTime >= v.duration) return null
  return { positionMs: Math.round(v.currentTime * 1000), playing: !v.paused }
}

/** Never infer completion from a transport receipt, elapsed timer or currentTime setter. */
export function applyPairedPosition(owner: PairedDecoder, target: Position, signal: AbortSignal): Promise<boolean> {
  const v = owner.video
  const seconds = target.positionMs / 1000
  if (signal.aborted || !Number.isSafeInteger(target.positionMs) || target.positionMs < 0 ||
      typeof target.playing !== 'boolean' || !readPairedPosition(owner) || seconds >= v.duration) return Promise.resolve(false)
  let reachable = false
  for (let i = 0; i < v.seekable.length; i++) {
    if (seconds >= v.seekable.start(i) && seconds < v.seekable.end(i)) reachable = true
  }
  if (!reachable) return Promise.resolve(false)

  return new Promise<boolean>((resolve) => {
    const started = performance.now()
    let phase: 'start' | 'pause' | 'seek' | 'advance' = 'start'
    let firstPosition = v.currentTime
    let settled = false
    const events = ['pause', 'seeked', 'timeupdate', 'error', 'ended', 'emptied', 'ratechange']
    const abort = () => finish(false)
    const timeout = window.setTimeout(abort, 6500)
    function finish(ok: boolean) {
      if (settled) return
      settled = true
      window.clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      for (const event of events) v.removeEventListener(event, check)
      resolve(ok)
    }
    function check(event?: Event) {
      try {
        if (settled) return
        if (signal.aborted || !attached(owner) || ['ended','error','emptied'].includes(event?.type ?? '')) return finish(false)
        if (phase === 'start' && !target.playing && !v.paused) {
          phase = 'pause'
          owner.pause()
          return
        }
        if (phase === 'pause' && (event?.type !== 'pause' || !v.paused)) return
        if ((phase === 'start' || phase === 'pause') && Math.abs(v.currentTime - seconds) > 0.2) {
          phase = 'seek'
          owner.seek(seconds)
          return
        }
        if (phase === 'seek' && (event?.type !== 'seeked' || v.seeking)) return
        if (target.playing && phase !== 'advance') {
          firstPosition = v.currentTime
          phase = 'advance'
          if (v.paused) owner.play()
          return
        }
        if (phase === 'advance' && (event?.type !== 'timeupdate' || v.currentTime <= firstPosition)) return
        const observed = readPairedPosition(owner)
        if (!observed || observed.playing !== target.playing) return
        const projected = target.positionMs + (target.playing ? performance.now() - started : 0)
        finish(Math.abs(observed.positionMs - projected) <= (target.playing ? 500 : 250))
      } catch {
        finish(false)
      }
    }
    signal.addEventListener('abort', abort, {once:true})
    for (const event of events) v.addEventListener(event, check)
    check()
  })
}
