const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const root = path.resolve(__dirname, '..')
const artifactPath = path.join(root, 'docs/release/v0.7.0-p01-current-route-census.json')
const census = JSON.parse(fs.readFileSync(artifactPath, 'utf8'))
const app = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8')
const digest = (value) => createHash('sha256').update(value).digest('hex')

test('current route census is reproducible on the exact captured source', () => {
  const check = spawnSync(process.execPath, ['scripts/p01-route-census.mjs', '--check'], { cwd: root, encoding: 'utf8' })
  assert.equal(check.status, 0, check.stderr)
  assert.match(check.stdout, /45 route declarations/)
  assert.equal(census.sourceCommit, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim())
  assert.equal(census.sourceTree, execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: root, encoding: 'utf8' }).trim())
  assert.equal(census.sourceSha256, digest(app))
})

test('all App route declarations are listed with honest declaration kinds', () => {
  const declarations = [...app.matchAll(/<Route\s+path="([^"]+)"/g)].map((match) => match[1])
  assert.equal(declarations.length, 45)
  assert.deepEqual(census.routes.map((route) => route.path), declarations)
  assert.equal(census.productionScreenRouteCount, 42)
  assert.equal(census.developmentRouteCount, 1)
  assert.equal(census.redirectCount, 1)
  assert.equal(census.fallbackCount, 1)
  assert.deepEqual(census.missingFromPriorMap, ['/live/whats-on', '/live/now-next'])
  assert.deepEqual(census.routes.filter((route) => route.path.startsWith('/live/')).map((route) => [route.path, route.component, route.source]), [
    ['/live/whats-on', 'WhatsOn', 'src/screens/WhatsOn.tsx'],
    ['/live/now-next', 'WhatsOn', 'src/screens/WhatsOn.tsx'],
  ])
})

test('route source mappings resolve tracked files while preserving the redirect and fallback boundaries', () => {
  for (const route of census.routes) {
    if (route.source) assert.equal(fs.existsSync(path.join(root, route.source)), true, `${route.path} source missing`)
  }
  assert.deepEqual(census.routes.filter((route) => route.kind === 'redirect').map((route) => [route.path, route.redirectTo]), [['/guide', '/live']])
  assert.equal(census.routes.find((route) => route.kind === 'fallback').source, 'src/App.tsx')
  assert.equal(census.scope.includes('not runtime reachability'), true)
})
