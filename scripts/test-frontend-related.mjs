// Invoked by the ordinary pre-commit hook; no change to full/hosted gate.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runRelatedGate } from './related-frontend-gate.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const vitest = path.join(root, 'node_modules/vitest/vitest.mjs')
const self = fileURLToPath(import.meta.url)
const sources = process.argv.slice(2)
const run = (args, options = {}) => spawnSync(process.execPath, args, {
  cwd: root, env: process.env, ...options,
})

// A bounded discovery subprocess; use Vitest's public Node API instead of
// treating source paths as list filters (which would select no dependent tests).
if (sources[0] === '--discover') {
  const output = sources[1]
  const inputs = sources.slice(2)
  const { parseCLI, createVitest } = await import('vitest/node')
  const parsed = parseCLI(['vitest', 'related', '--run', ...inputs, '--maxWorkers=1', '--passWithNoTests', '--reporter=dot'])
  if (parsed.filter.length || JSON.stringify(parsed.options.related) !== JSON.stringify(inputs)) {
    throw new Error('Installed Vitest did not admit exact related inputs')
  }
  process.env.TEST = 'true'
  process.env.VITEST = 'true'
  process.env.NODE_ENV ??= 'test'
  const context = await createVitest({ ...parsed.options, watch: false, run: true })
  try {
    const specs = await context.getRelevantTestSpecifications(parsed.filter)
    fs.writeFileSync(output, JSON.stringify(specs.map(spec => ({ file: spec.moduleId })), null, 2) + '\n', { flag: 'wx' })
  } finally {
    await context.close()
  }
} else {
  const git = args => {
    const result = spawnSync('git', args, { cwd: root, maxBuffer: 48 * 1024 * 1024 })
    if (result.status !== 0 || result.error || result.signal) throw new Error('Cannot bind related test gate to Git source')
    return result.stdout
  }
  const tracked = () => new Set(git(['ls-files', '-z']).toString().split('\0').filter(Boolean))
  const digest = () => createHash('sha256').update(git(['diff', '--cached', '--binary', 'HEAD'])).digest('hex')
  const revision = git(['rev-parse', 'HEAD']).toString().trim()
  const sourceDigest = digest()
  const staged = new Set(git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).toString().split('\0').filter(Boolean).filter(file => /^src\/[^\r\n]+\.tsx?$/.test(file)))
  const assertSource = (inputs, tests = []) => {
    if (git(['rev-parse', 'HEAD']).toString().trim() !== revision || digest() !== sourceDigest ||
      git(['diff', '--name-only', '-z']).length || git(['ls-files', '--others', '--exclude-standard', '-z']).length ||
      git(['ls-files', '-v', '-z']).toString().split('\0').some(entry => /^[a-zS] /.test(entry))) {
      throw new Error('Related gate needs unchanged staged source and no untracked/hidden tracked changes')
    }
    if (inputs.length !== staged.size || inputs.some(file => !staged.has(file))) throw new Error('Related gate inputs differ from staged TS inventory')
    const known = tracked()
    for (const file of [...inputs, ...tests]) {
      const location = path.resolve(root, file)
      if (!known.has(file) || fs.realpathSync(location) !== location || !fs.lstatSync(location).isFile()) {
        throw new Error('Related gate selected a noncanonical or untracked source')
      }
    }
  }
  assertSource(sources)
  const destination = path.join(root, 'test-results')
  fs.mkdirSync(destination, { recursive: true })
  const output = fs.mkdtempSync(path.join(destination, 'related-'))
  console.log('Exact related test receipts:', output)
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8'))
  const discover = inputs => {
    const listing = path.join(output, 'discovery.json')
    const result = run([self, '--discover', listing, ...inputs], { stdio: 'inherit' })
    if (result.status !== 0 || result.error || result.signal) throw new Error('Vitest related discovery failed')
    return read(listing)
  }
  const execute = group => {
    const receipt = path.join(output, group.name + '.json')
    const result = run([vitest, 'run', '--maxWorkers=1', '--reporter=dot', '--reporter=json', '--outputFile.json=' + receipt,
      ...group.files.map(file => path.resolve(root, file))], { stdio: 'inherit' })
    let report
    try { report = read(receipt) } catch { /* missing/invalid receipt fails verification */ }
    return { ...result, report }
  }
  const record = result => fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify({
    revision, sourceDigest, sources, ...result,
  }, null, 2) + '\n')
  if (!runRelatedGate(root, sources, { assertSource, discover, execute, record })) process.exitCode = 1
}
