import { readFileSync, lstatSync } from 'node:fs'

export const STAGING_FIXTURE_LOG_SENTINEL = 'KINORA_STAGING_FIXTURE_SECRET_051'
const MAX_LOG_BYTES = 1024 * 1024

function decodeLog(input) {
  if (typeof input === 'string') {
    const bytes = Buffer.byteLength(input, 'utf8')
    if (bytes > MAX_LOG_BYTES) throw new Error('native app log exceeds the bounded scan size')
    return { text: input, bytes }
  }
  if (!Buffer.isBuffer(input)) throw new TypeError('native app log must be text or bytes')
  if (input.byteLength > MAX_LOG_BYTES) throw new Error('native app log exceeds the bounded scan size')
  return { text: new TextDecoder('utf-8', { fatal: true }).decode(input), bytes: input.byteLength }
}

export function inspectNativeAppLog(input, markers = [STAGING_FIXTURE_LOG_SENTINEL]) {
  const { text, bytes } = decodeLog(input)
  if (!Array.isArray(markers) || markers.length < 1 || markers.length > 32 ||
      markers.some(marker => typeof marker !== 'string' || marker.length < 1 || marker.length > 512)) {
    throw new TypeError('native app log marker list is invalid')
  }
  const found = markers.some(marker => text.includes(marker))
  const rows = text ? text.split(/\r\n|\n|\r/) : []
  const lineCount = rows.length - (rows.at(-1) === '' ? 1 : 0)
  return { byteCount: bytes, lineCount, markerCount: markers.length, markerFound: found }
}

export function verifyNativeAppLogs(stdout, stderr, markers = [STAGING_FIXTURE_LOG_SENTINEL]) {
  const negativeControl = inspectNativeAppLog(`bounded negative control ${markers[0]}`, markers)
  if (!negativeControl.markerFound) throw new Error('native log redaction scanner negative control failed')
  const streams = [inspectNativeAppLog(stdout, markers), inspectNativeAppLog(stderr, markers)]
  if (streams.some(stream => stream.markerFound)) throw new Error('synthetic fixture marker was present in native app output')
  return { negativeControlDetected: true, streams }
}

function readPrivateLog(file) {
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0) {
    throw new Error('native app log file is not a private regular file')
  }
  return readFileSync(file)
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  try {
    const [stdoutPath, stderrPath] = process.argv.slice(2)
    if (!stdoutPath || !stderrPath || process.argv.length !== 4) throw new Error('two native app log paths are required')
    const result = verifyNativeAppLogs(readPrivateLog(stdoutPath), readPrivateLog(stderrPath))
    process.stdout.write(JSON.stringify({ status: 'PASS', ...result }) + '\n')
  } catch {
    process.stderr.write('FAIL: native app log capture or redaction check failed\n')
    process.exitCode = 1
  }
}
