// Keep this helper self-contained: smoke.mjs serializes its function source into
// the app's page so raw DOM strings never cross the WebDriver boundary.
export function serialize091PreWakeReceipt(input) {
  const SAFE_PHASES = new Set(['idle', 'connecting', 'opening', 'buffering', 'ready', 'failed'])
  const SAFE_MEDIA_EVENTS = new Set([
    'abort', 'canplay', 'canplaythrough', 'durationchange', 'emptied', 'ended', 'error', 'loadeddata',
    'loadedmetadata', 'loadstart', 'pause', 'play', 'playing', 'progress', 'ratechange', 'seeked',
    'seeking', 'stalled', 'suspend', 'timeupdate', 'volumechange', 'waiting',
  ])
  const SAFE_TAGS = new Set(['A', 'BODY', 'BUTTON', 'CANVAS', 'DIV', 'HTML', 'INPUT', 'LABEL', 'SELECT', 'TEXTAREA', 'VIDEO'])
  const SAFE_FAILURE_STAGES = new Set([
    'not-checked', 'progress-admission-identity', 'active-stream-missing', 'stream-ref-changed',
    'stream-url-changed', 'stream-kind-changed', 'source-admission-rejected',
    'stalker-publication-rejected', 'profile-owner-changed', 'profile-epoch-changed', 'none',
  ])
  const admissionFlags = [
    'progressAdmissionCurrent', 'streamPresent', 'streamRefMatches', 'streamUrlMatches', 'liveKindMatches',
    'sourceAdmissionResult', 'stalkerPublicationCurrent', 'profileOwnerCurrent', 'profileEpochCurrent',
    'activeStreamIdentityCurrent', 'decoderRefPresent', 'decoderConnected',
  ]
  const sourceOwnerFlags = [
    'generationCurrent', 'ownerPresent', 'capturedOwnerCurrent', 'channelIndexCurrent', 'playlistSnapshotCurrent',
    'profileSnapshotCurrent', 'playlistAuthorityCurrent', 'profileWriteAllowed', 'targetMatchesChannel',
    'resolvedChannelMatches', 'admittedPlaylistOccurrenceMatches', 'liveIndexOccurrenceMatches',
    'sourceRowSnapshotUnique', 'currentSourceRowUnique', 'sourceRowSameIdentity', 'channelCollectionSameIdentity',
    'capturedChannelOccurrenceUnique', 'currentChannelOccurrenceUnique', 'sourceSnapshotCurrent',
    'sourceRowStateOnlyShape', 'sourceRowLineageCurrent',
    'channelSnapshotCurrent', 'pairingAuthorityCurrent', 'pairingRevisionAbsent', 'retained',
  ]
  const SAFE_SOURCE_MUTATIONS = new Set([
    'same-array', 'unrelated-row-change', 'selected-row-state-only', 'selected-row-removed', 'selected-row-replaced', 'unknown',
  ])
  const bool = value => value === true
  const number = value => Number.isFinite(value) ? value : null
  const count = value => Number.isInteger(value) && value >= 0 ? value : 0
  const phase = SAFE_PHASES.has(input.recoveryPhase) ? input.recoveryPhase : input.recoveryPhase == null ? null : 'other'
  const active = input.active && typeof input.active === 'object' ? {
    tag: SAFE_TAGS.has(input.active.tag) ? input.active.tag : 'OTHER',
    hasId: bool(input.active.hasId),
    focusable: bool(input.active.focusable),
    inPlayer: bool(input.active.inPlayer),
    isBody: bool(input.active.isBody),
    isDocumentElement: bool(input.active.isDocumentElement),
  } : null
  const video = input.video && typeof input.video === 'object' ? {
    hasSource: bool(input.video.hasSource),
    ready: number(input.video.ready),
    network: number(input.video.network),
    paused: typeof input.video.paused === 'boolean' ? input.video.paused : null,
    seeking: typeof input.video.seeking === 'boolean' ? input.video.seeking : null,
    time: number(input.video.time),
    width: number(input.video.width),
    height: number(input.video.height),
    error: number(input.video.error),
  } : null
  const bottom = input.bottom && typeof input.bottom === 'object' ? {
    display: input.bottom.display === 'none' ? 'none' : 'shown',
    visibility: input.bottom.visibility === 'hidden' ? 'hidden' : 'visible',
    opacity: number(input.bottom.opacity),
    pointerEvents: input.bottom.pointerEvents === 'none' ? 'none' : 'enabled',
  } : null
  const events = Array.isArray(input.events) ? input.events.slice(-32).map(event => ({
    type: SAFE_MEDIA_EVENTS.has(event?.type) ? event.type : 'other',
    hasSource: bool(event?.hasSource),
    sameNightVideo: bool(event?.sameNightVideo),
    sameNightSource: bool(event?.sameNightSource),
    time: number(event?.time),
    ready: number(event?.ready),
    network: number(event?.network),
    paused: typeof event?.paused === 'boolean' ? event.paused : null,
    seeking: typeof event?.seeking === 'boolean' ? event.seeking : null,
    width: number(event?.width),
    height: number(event?.height),
    error: number(event?.error),
    at: number(event?.at),
  })) : []
  const projectFlags = (value, keys) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    return Object.fromEntries(keys.map(key => [key, typeof value[key] === 'boolean' ? value[key] : null]))
  }
  const admissionRetirements = Array.isArray(input.admissionRetirements)
    ? input.admissionRetirements.slice(0, 8).map((receipt, index) => ({
      order: index + 1,
      event: receipt?.event === 'live-admission-retired' ? 'live-admission-retired' : 'other',
      monotonicMs: number(receipt?.monotonicMs),
      nightMode: bool(receipt?.nightMode),
      failedAt: SAFE_FAILURE_STAGES.has(receipt?.admission?.failedAt) ? receipt.admission.failedAt : 'other',
      admission: projectFlags(receipt?.admission, admissionFlags),
      sourceOwner: (() => {
        const projected = projectFlags(receipt?.sourceOwner, sourceOwnerFlags)
        return projected ? {
          ...projected,
          sourceMutationKind: SAFE_SOURCE_MUTATIONS.has(receipt.sourceOwner.sourceMutationKind)
            ? receipt.sourceOwner.sourceMutationKind : 'unknown',
        } : null
      })(),
      decoder: receipt?.decoder && typeof receipt.decoder === 'object' ? {
        connected: bool(receipt.decoder.connected),
        readyState: number(receipt.decoder.readyState),
        networkState: number(receipt.decoder.networkState),
        paused: typeof receipt.decoder.paused === 'boolean' ? receipt.decoder.paused : null,
        seeking: typeof receipt.decoder.seeking === 'boolean' ? receipt.decoder.seeking : null,
        hasCurrentSource: bool(receipt.decoder.hasCurrentSource),
        currentTime: number(receipt.decoder.currentTime),
        width: number(receipt.decoder.width),
        height: number(receipt.decoder.height),
        errorCode: number(receipt.decoder.errorCode),
      } : null,
    })) : []
  return {
    routeMatches: bool(input.routeMatches),
    playerCount: count(input.playerCount),
    videoCount: count(input.videoCount),
    sameNightPlayer: bool(input.sameNightPlayer),
    sameNightVideo: bool(input.sameNightVideo),
    sameNightSource: bool(input.sameNightSource),
    hasSource: bool(input.hasSource),
    video,
    controlsHidden: bool(input.controlsHidden),
    bottom,
    recoveryPhase: phase,
    recoveryStagePresent: bool(input.recoveryStagePresent),
    fallbackNoticePresent: bool(input.fallbackNoticePresent),
    liveStatusPresent: bool(input.liveStatusPresent),
    retryButtonPresent: bool(input.retryButtonPresent),
    retryButtonEnabled: bool(input.retryButtonEnabled),
    admissionRetirementCount: Math.min(8, admissionRetirements.length),
    admissionRetirements,
    active,
    drawerCount: count(input.drawerCount),
    menuCount: count(input.menuCount),
    preOwnerPresent: bool(input.preOwnerPresent),
    hiddenClass: bool(input.hiddenClass),
    samePlayer: bool(input.samePlayer),
    sameVideo: bool(input.sameVideo),
    opacity: number(input.opacity),
    visibility: input.visibility === 'hidden' ? 'hidden' : input.visibility == null ? null : 'visible',
    pointerEvents: input.pointerEvents === 'none' ? 'none' : input.pointerEvents == null ? null : 'enabled',
    events,
    mediaEventMark: count(input.mediaEventMark),
  }
}
