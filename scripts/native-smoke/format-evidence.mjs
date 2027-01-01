const refusalEvidence = /unsupported|not supported|decoder|decode|codec|format|cannot|could not|unable/i

export function evaluateHevcFixture({
  mimeSupported,
  sourceChanged,
  routeMatches,
  fixtureRequested,
  fixtureMediaFetched,
  playheadSeconds,
  paused,
  readyState,
  width,
  height,
  decodedFrameDelta,
  presentedCurrentSource,
  recoveryPhase,
  diagnosis,
}) {
  const decoded = Number.isFinite(playheadSeconds)
    && playheadSeconds > 1
    && paused === false
    && sourceChanged === true
    && routeMatches === true
    && fixtureRequested === true
    && fixtureMediaFetched === true
    && Number.isFinite(readyState)
    && readyState >= 2
    && Number.isFinite(width)
    && width > 0
    && Number.isFinite(height)
    && height > 0
    && Number.isFinite(decodedFrameDelta)
    && decodedFrameDelta > 0
    && presentedCurrentSource === true
  if (decoded) return { passed: true, outcome: 'decoded frames observed' }

  const explicitlyUnsupported = sourceChanged === true
    && routeMatches === true
    && fixtureRequested === true
    && mimeSupported === false
    && recoveryPhase === 'unsupported'
    && refusalEvidence.test(diagnosis ?? '')
  return explicitlyUnsupported
    ? { passed: true, outcome: 'unsupported with explicit recovery diagnosis' }
    : { passed: false, outcome: 'no decoded frames or explicit unsupported diagnosis' }
}
