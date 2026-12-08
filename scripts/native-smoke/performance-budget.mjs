export function evaluateScrollBudget(measurement, budget) {
  const limit = budget?.maxP95Ms
  if (!Number.isFinite(limit) || limit <= 0) throw new Error('scroll.maxP95Ms must be a positive number')
  if (!Number.isFinite(measurement?.p95)) return ['scroll p95 measurement is missing']
  return measurement.p95 > limit ? [`scroll p95 ${measurement.p95} ms exceeds ${limit} ms`] : []
}

export function evaluateScrollBudgets(measurements, budget) {
  return Object.entries(measurements).flatMap(([axis, measurement]) =>
    evaluateScrollBudget(measurement, budget).map((failure) => `${axis} ${failure}`),
  )
}

export function evaluateMemoryBudget(measurements, budget) {
  if (!budget || typeof budget !== 'object' || Array.isArray(budget) || !Object.keys(budget).length) {
    throw new Error('memory budget must define at least one process')
  }
  const failures = []
  for (const [process, limits] of Object.entries(budget)) {
    if (!limits || typeof limits !== 'object' || Array.isArray(limits) || !Object.keys(limits).length ||
        Object.keys(limits).some((key) => !['maxPeakMiB', 'maxGrowthMiB'].includes(key))) {
      throw new Error(`memory.${process} must define maxPeakMiB or maxGrowthMiB`)
    }
    const metric = measurements?.[process]
    if (!metric) {
      failures.push(`${process} memory measurement is missing`)
      continue
    }
    for (const [key, bytes] of [['maxPeakMiB', metric.peakBytes], ['maxGrowthMiB', metric.growthBytes]]) {
      if (limits[key] === undefined) continue
      const limit = limits[key]
      if (!Number.isFinite(limit) || limit < 0) throw new Error(`memory.${process}.${key} must be a non-negative number`)
      if (!Number.isFinite(bytes)) {
        failures.push(`${process} ${key === 'maxPeakMiB' ? 'peak' : 'growth'} measurement is missing`)
        continue
      }
      const measured = bytes / 1048576
      if (measured > limit) failures.push(`${process} ${key === 'maxPeakMiB' ? 'peak' : 'growth'} ${measured.toFixed(1)} MiB exceeds ${limit} MiB`)
    }
  }
  return failures
}

export function summarizeProcessSamples(samples) {
  const names = [...new Set(samples.flatMap(({ processes }) => processes.map(({ process }) => process)))]
  return Object.fromEntries(names.map((name) => {
    const rows = samples.map(({ processes }) => processes.filter((item) => item.process === name))
    const totals = rows.map((items) => items.reduce((sum, item) => sum + item.rssBytes, 0))
    const count = (items, key) => {
      const values = items.map((row) => row.reduce((sum, item) => sum + (Number.isFinite(item[key]) ? item[key] : 0), 0))
      return values.some((value) => value > 0) ? values : null
    }
    const fdCounts = count(rows, 'fdCount')
    const threadCounts = count(rows, 'threadCount')
    return [name, {
      baselineBytes: totals[0],
      peakBytes: Math.max(...totals),
      finalBytes: totals.at(-1),
      growthBytes: totals.at(-1) - totals[0],
      peakFileDescriptors: fdCounts ? Math.max(...fdCounts) : null,
      finalFileDescriptors: fdCounts?.at(-1) ?? null,
      peakThreads: threadCounts ? Math.max(...threadCounts) : null,
      finalThreads: threadCounts?.at(-1) ?? null,
    }]
  }))
}

export function summarizeCombinedRss(samples) {
  const totals = samples.map(({ processes }) => processes.reduce((sum, process) => sum + process.rssBytes, 0))
  return { baselineBytes: totals[0], peakBytes: Math.max(...totals), finalBytes: totals.at(-1), growthBytes: totals.at(-1) - totals[0] }
}

export function evaluateMemorySamples(samples, budget) {
  return evaluateMemoryBudget(summarizeProcessSamples(samples), budget)
}

export function readPerformanceBudget(file) {
  const budget = JSON.parse(file)
  if (!budget || typeof budget !== 'object' || Array.isArray(budget)) throw new Error('performance budget must be a JSON object')
  if (!Object.keys(budget).length || Object.keys(budget).some((key) => !['scroll', 'memory'].includes(key))) {
    throw new Error('performance budget must define scroll and/or memory limits')
  }
  if ('scroll' in budget && (!budget.scroll || typeof budget.scroll !== 'object' || Array.isArray(budget.scroll))) {
    throw new Error('scroll budget must be a JSON object')
  }
  if ('memory' in budget && (!budget.memory || typeof budget.memory !== 'object' || Array.isArray(budget.memory))) {
    throw new Error('memory budget must be a JSON object')
  }
  return budget
}
