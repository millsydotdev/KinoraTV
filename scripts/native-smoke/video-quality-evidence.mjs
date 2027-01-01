export function evaluateVideoQualitySample(sample) {
  if (!sample || typeof sample !== 'object') return { passed: false, reason: 'unavailable' }
  const { total, dropped } = sample
  if (!Number.isFinite(total) || total <= 0
      || !Number.isFinite(dropped) || dropped < 0 || dropped > total) {
    return { passed: false, reason: 'invalid frame counters' }
  }
  return {
    passed: dropped <= Math.max(5, total * 0.1),
    reason: dropped <= Math.max(5, total * 0.1) ? 'measured threshold met' : 'dropped-frame threshold exceeded',
  }
}
