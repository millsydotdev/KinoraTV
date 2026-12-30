export function installHevcFrameProbe(video, expectedSource) {
  if (!video || typeof video.requestVideoFrameCallback !== 'function' || typeof video.cancelVideoFrameCallback !== 'function') {
    return { supported: false, expectedSource, observedSource: '', presentedFrames: 0, playheadSeconds: 0, cancel() {} }
  }

  const probe = { supported: true, expectedSource, observedSource: '', presentedFrames: 0, playheadSeconds: 0, cancel: null }
  let callbackId = null
  let stopped = false
  const detach = () => {
    video.removeEventListener?.('loadstart', onSourceChange)
    video.removeEventListener?.('emptied', onSourceChange)
  }
  const stop = () => {
    if (stopped) return
    stopped = true
    if (callbackId !== null) {
      try { video.cancelVideoFrameCallback(callbackId) } catch {}
      callbackId = null
    }
    detach()
  }
  const onSourceChange = () => {
    if (video.currentSrc !== expectedSource) stop()
  }
  const observe = (_now, metadata) => {
    callbackId = null
    if (stopped) return
    if (!video.isConnected || video.currentSrc !== expectedSource) {
      stop()
      return
    }
    if (video.currentTime > 1 && (metadata.presentedFrames ?? 0) > 0) {
      probe.observedSource = video.currentSrc
      probe.presentedFrames = metadata.presentedFrames
      probe.playheadSeconds = video.currentTime
      stop()
      return
    }
    callbackId = video.requestVideoFrameCallback(observe)
  }

  probe.cancel = stop
  video.addEventListener?.('loadstart', onSourceChange)
  video.addEventListener?.('emptied', onSourceChange)
  callbackId = video.requestVideoFrameCallback(observe)
  return probe
}
