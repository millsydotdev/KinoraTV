// WebKitGTK cannot decode the private URI scheme directly. For a finite,
// newly admitted audio source, hand the exact bounded bytes to its decoder.
// The native stream still owns the URL, network policy and cancellation.
export const MAX_DIRECT_AUDIO_BYTES = 32 * 1024 * 1024
const opaqueRoot = /^kstream:\/\/localhost\/[a-f0-9]{32}$/
const audioTypes = new Set([
  'audio/mp4',
  'audio/mpeg',
  'audio/aac',
  'audio/flac',
  'audio/x-flac',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
])

export class DirectAudioOpenError extends Error {}
const unavailable = () => new DirectAudioOpenError('Could not open this audio source. Check the connection, then try again.')
const tooLarge = () => new DirectAudioOpenError('This audio file is too large for the current player. Try a supported smaller file.')
const unsupported = () => new DirectAudioOpenError('This audio format or source isn’t supported.')

export async function readGuardedDirectAudio(url: string, signal: AbortSignal, request: typeof fetch = fetch): Promise<Blob> {
  const checkAbort = () => { if (signal.aborted) throw unavailable() }
  if (!opaqueRoot.test(url)) throw unavailable()
  checkAbort()
  try {
    const response = await request(url, { cache: 'no-store', redirect: 'error', credentials: 'omit', signal })
    const reject = (error: DirectAudioOpenError): never => {
      void response.body?.cancel().catch(() => {})
      throw error
    }
    if (signal.aborted) reject(unavailable())
    if (response.status === 413) reject(tooLarge())
    if (response.status !== 200 || response.redirected) reject(unavailable())
    const mime = response.headers.get('content-type')?.trim().toLowerCase() ?? ''
    if (!audioTypes.has(mime)) reject(unsupported())
    const lengthHeader = response.headers.get('content-length')
    let length: number | null = null
    if (lengthHeader !== null) {
      if (!/^[1-9][0-9]*$/.test(lengthHeader)) reject(unavailable())
      length = Number(lengthHeader)
      if (!Number.isSafeInteger(length)) reject(unavailable())
      if (length > MAX_DIRECT_AUDIO_BYTES) reject(tooLarge())
    }
    const body = response.body
    if (!body) return reject(unavailable())
    const reader = body.getReader()
    const abortRead = () => void reader.cancel().catch(() => {})
    signal.addEventListener('abort', abortRead, { once: true })
    let complete = false
    let size = 0
    const chunks: BlobPart[] = []
    try {
      while (true) {
        checkAbort()
        const { done, value } = await reader.read()
        checkAbort()
        if (done) break
        if (value.byteLength > MAX_DIRECT_AUDIO_BYTES - size) throw tooLarge()
        size += value.byteLength
        if (length !== null && size > length) throw unavailable()
        chunks.push(new Uint8Array(value))
      }
      if (!size || (length !== null && length !== size)) throw unavailable()
      complete = true
      return new Blob(chunks, { type: mime })
    } finally {
      signal.removeEventListener('abort', abortRead)
      if (!complete) abortRead()
      reader.releaseLock()
    }
  } catch (error) {
    if (error instanceof DirectAudioOpenError) throw error
    throw unavailable()
  }
}
