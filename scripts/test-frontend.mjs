// Shared application suite entry point for npm, CI, release and pre-push.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { plan, verifyReport } from './frontend-test-plan.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const vitest = path.join(root, 'node_modules/vitest/vitest.mjs')
const env = { ...process.env, CI: 'true' }
const run = (args, options = {}) =>
  spawnSync(process.execPath, args, { cwd: root, env, ...options })
const git = (args) => {
  const result = spawnSync('git', args, { cwd: root, maxBuffer: 48 * 1024 * 1024 })
  if (result.status !== 0 || result.error) throw new Error('Cannot bind test receipt to Git source')
  return result.stdout
}
const destination = path.join(root, 'test-results')
fs.mkdirSync(destination, { recursive: true })
const output = fs.mkdtempSync(path.join(destination, 'frontend-'))
console.log('Exact frontend test receipts:', output)

const discovery = run([vitest, 'list', '--filesOnly', '--json'], {
  encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
})
fs.writeFileSync(path.join(output, 'discovery.json'), discovery.stdout ?? '')
fs.writeFileSync(path.join(output, 'discovery.stderr.log'), discovery.stderr ?? '')
if (discovery.status !== 0) throw new Error('Vitest file discovery failed; see receipt')
const testPlan = plan(root, JSON.parse(discovery.stdout), Number(process.env.KINORA_FRONTEND_WORKERS ?? 2))
const record = {
  revision: git(['rev-parse', 'HEAD']).toString().trim(),
  trackedDiffSha256: createHash('sha256').update(git(['diff', '--binary', 'HEAD'])).digest('hex'),
  startedAt: new Date().toISOString(), ...testPlan, results: [],
}
const summary = path.join(output, 'summary.json')
const save = () => fs.writeFileSync(summary, JSON.stringify(record, null, 2) + '\n')
save()

const harness = run(['--test', 'scripts/frontend-test-plan.node-test.mjs'], { stdio: 'inherit' })
record.orchestration = { exit: harness.status, signal: harness.signal, accepted: harness.status === 0 }
let accepted = record.orchestration.accepted
save()
for (const group of testPlan.groups) {
  const receipt = path.join(output, group.name + '.json')
  console.log(`Running ${group.name}: ${group.files.length} files with ${group.workers} worker(s)`)
  const execution = run([vitest, 'run', '--maxWorkers=' + group.workers,
    '--reporter=default', '--reporter=json', '--outputFile.json=' + receipt,
    ...group.files.map((file) => path.resolve(root, file))],
  { stdio: 'inherit' })
  const outcome = { group: group.name, exit: execution.status, signal: execution.signal, accepted: false }
  if (execution.error) outcome.error = execution.error.message
  try {
    const verified = verifyReport(root, group.files, JSON.parse(fs.readFileSync(receipt, 'utf8')))
    Object.assign(outcome, verified, { accepted: execution.status === 0 && verified.accepted })
  } catch (error) {
    outcome.evidenceError = error.message
  }
  record.results.push(outcome)
  accepted &&= outcome.accepted
  save()
}
// Preserve all pre-existing Node suites, even if a Vitest partition failed.
const material = run(['--test', '--test-concurrency=1', 'scripts/material-role-register.node-test.mjs', 'scripts/generate-changelog.node-test.cjs', 'scripts/draft-changelog.node-test.cjs', 'scripts/android-update-verifier.node-test.cjs', 'scripts/operator-preflight.node-test.mjs', 'scripts/native-smoke/control-readiness.test.mjs'], { stdio: 'inherit' })
record.priorNodeSuites = { exit: material.status, signal: material.signal, accepted: material.status === 0 }
record.accepted = accepted && record.priorNodeSuites.accepted
record.completedAt = new Date().toISOString()
save()
if (!record.accepted) {
  console.error('Full frontend suite failed or is unverified:', summary)
  process.exitCode = 1
} else {
  console.log('Full frontend suite accepted; exact inventory and assertions:', summary)
}
