// Related selection comes from the same installed Vitest source filter as its
// related command. Each selected timing-sensitive file receives a fresh runner.
import path from 'node:path'
import { normalizeFile, plan, verifyReport } from './frontend-test-plan.mjs'

export function runRelatedGate(root, sources, ops) {
  if (!Array.isArray(sources) || sources.length === 0 ||
      new Set(sources).size !== sources.length ||
      sources.some(file => !/^src\/[^\r\n]+\.tsx?$/.test(file) || normalizeFile(root, file) !== file)) {
    throw new Error('Expected distinct staged TypeScript inputs')
  }
  ops.assertSource(sources)
  const listing = ops.discover(sources)
  if (!Array.isArray(listing) || !listing.length) throw new Error('No verified related files; run the full frontend gate')
  const selection = plan(root, listing, 1)
  ops.assertSource(sources, selection.files)
  const outcomes = []
  for (const group of selection.groups) {
    ops.assertSource(sources, selection.files)
    const result = ops.execute(group)
    let outcome
    try {
      const verified = verifyReport(root, group.files, result.report)
      outcome = { group: group.name, ...verified, accepted: result.status === 0 && !result.signal && !result.error && verified.accepted }
    } catch (error) {
      outcome = { group: group.name, accepted: false, evidenceError: error.message }
    }
    outcomes.push(outcome)
    ops.assertSource(sources, selection.files)
    ops.record({ ...selection, outcomes, accepted: false })
  }
  const accepted = outcomes.every(result => result.accepted)
  ops.record({ ...selection, outcomes, accepted })
  return accepted
}
