// Audio transport for already-guarded native DASH sessions and same-origin loopback preview media.
// The native manifest rewriter, not this module, owns upstream URL and segment validation.

const DASH_AUDIO_START_TIMEOUT_MS = 30_000

export function isDashAudioManifest(url: string): boolean {
  return /\.mpd$/i.test(url.split(/[?#]/, 1)[0] ?? '')
}

export function isLocalDashPreview(url: string, pageUrl = typeof window === 'undefined' ? '' : window.location.href): boolean {
  try {
    const page = new URL(pageUrl)
    const manifest = new URL(url, page)
    return ['http:', 'https:'].includes(page.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(page.hostname) &&
      manifest.origin === page.origin
  } catch {
    return false
  }
}

type DashAudioError = { error?: { code?: number; data?: { response?: { status?: number }; status?: number } } }

function dashAudioError(event: DashAudioError): string {
  const status = event.error?.data?.response?.status ?? event.error?.data?.status
  if (status === 401 || status === 403) return 'The MPEG-DASH audio source or one of its segments refused access.'
  if (status === 404 || status === 410) return 'The MPEG-DASH audio or one of its segments is unavailable.'
  if (status === 422 || event.error?.code === 24) return 'The MPEG-DASH audio uses features Kinora cannot play, such as DRM.'
  if (status === 504) return 'The MPEG-DASH audio source did not respond in time.'
  const code = event.error?.code
  if (code === 23) return 'This device does not support MPEG-DASH audio playback.'
  if (code === 20 || code === 31 || code === 32) return 'This device could not decode the MPEG-DASH audio codec.'
  if (code === 10 || code === 11 || code === 25 || code === 26 || code === 27 || code === 28) {
    return 'Kinora could not load the MPEG-DASH audio manifest or its segments.'
  }
  return 'Kinora could not play this MPEG-DASH audio.'
}

/** Resolves only once the DASH engine has initialized an audio stream. Aborting always detaches it. */
export async function attachDashAudio(
  element: HTMLAudioElement,
  url: string,
  signal: AbortSignal,
  onFatal: (message: string) => void,
): Promise<boolean> {
  const report = (message: string) => { if (!signal.aborted) onFatal(message) }
  if (signal.aborted) return false
  const hasMse = typeof MediaSource !== 'undefined' || (typeof window !== 'undefined' && 'ManagedMediaSource' in window)
  if (!hasMse) {
    report('This device does not support MPEG-DASH audio playback.')
    return false
  }

  try {
    const module = await import('dashjs')
    if (signal.aborted) return false
    const mediaPlayer = module.MediaPlayer ?? (module as unknown as { default?: { MediaPlayer?: typeof module.MediaPlayer } }).default?.MediaPlayer
    if (!mediaPlayer) {
      report('The MPEG-DASH audio player could not start.')
      return false
    }
    const player = mediaPlayer().create()
    const events = mediaPlayer.events
    return await new Promise<boolean>((resolve) => {
      let active = true
      const timeout = globalThis.setTimeout(() => fail('The MPEG-DASH audio did not become ready in time.'), DASH_AUDIO_START_TIMEOUT_MS)
      const dispose = () => {
        if (!active) return
        active = false
        globalThis.clearTimeout(timeout)
        signal.removeEventListener('abort', dispose)
        element.removeEventListener('error', onMediaError)
        try { player.destroy() } catch {}
        resolve(false)
      }
      const fail = (message: string) => {
        if (!active) return
        dispose()
        report(message)
      }
      const onMediaError = () => fail('This device could not decode the MPEG-DASH audio.')

      signal.addEventListener('abort', dispose, { once: true })
      element.addEventListener('error', onMediaError)
      try {
        player.updateSettings({
          debug: { logLevel: 0 },
          streaming: { utcSynchronization: { enabled: false }, text: { defaultEnabled: false } },
        })
        player.registerCustomCapabilitiesFilter((representation) => !representation.mimeType?.startsWith('video/'))
        player.on(events.ERROR, (event) => fail(dashAudioError((event ?? {}) as DashAudioError)))
        player.on(events.STREAM_INITIALIZED, () => {
          if (!active) return
          if (!player.getTracksFor('audio')?.length) {
            fail('No playable audio track was found in this MPEG-DASH stream.')
            return
          }
          globalThis.clearTimeout(timeout)
          resolve(true)
        })
        // AudioPlayerBar owns play/pause intent throughout setup; do not auto-play in the engine.
        player.initialize(element, url, false)
      } catch {
        fail('The MPEG-DASH audio player could not start.')
      }
    })
  } catch {
    report('The MPEG-DASH audio player could not start.')
    return false
  }
}
