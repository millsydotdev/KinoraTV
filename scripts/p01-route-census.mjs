import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const appPath = resolve(root, 'src/App.tsx')
const mapPath = resolve(root, 'docs/design/spatial-glass-programme/SOURCE-ROUTE-MOUNT-MAP.json')
const outputPath = resolve(root, 'docs/release/v0.7.0-p01-current-route-census.json')
const app = readFileSync(appPath, 'utf8')
const packageInfo = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const priorMap = JSON.parse(readFileSync(mapPath, 'utf8'))
const commit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const tree = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim()
const sourceHash = (text) => createHash('sha256').update(text).digest('hex')

const importSources = new Map()
for (const match of app.matchAll(/^import\s+\{([^}]+)\}\s+from\s+['"](\.\/screens\/[^'"]+)['"];?$/gm)) {
  const source = match[2].replace(/^\.\//, 'src/')
  for (const token of match[1].split(',')) {
    const parts = token.trim().split(/\s+as\s+/)
    const local = parts.at(-1)
    if (local) importSources.set(local, `${source}.tsx`)
  }
}
for (const match of app.matchAll(/const\s+(\w+)\s*=\s*lazy\(\(\)\s*=>\s*import\(['"](\.\/screens\/[^'"]+)['"]\)\.then\(\(m\)\s*=>\s*\(\{\s*default:\s*m\.(\w+)/g)) {
  importSources.set(match[1], `${match[2].replace(/^\.\//, 'src/')}.tsx`)
}
const materialLab = app.match(/const\s+MaterialLab\s*=\s*import\.meta\.env\.DEV[\s\S]{0,120}?import\(['"]\.\/screens\/MaterialLab['"]\)\.then\(\(m\)\s*=>\s*\(\{\s*default:\s*m\.(\w+)/)
if (materialLab) importSources.set('MaterialLab', 'src/screens/MaterialLab.tsx')

const routes = []
for (const match of app.matchAll(/<Route\s+path="([^"]+)"\s+element=\{<([A-Z][A-Za-z0-9_]*)\b([^>]*)\/>\}\s*\/>/g)) {
  const before = app.slice(0, match.index)
  const line = app.slice(0, match.index).split('\n').length
  const path = match[1]
  const component = match[2]
  const props = match[3]
  const conditional = app.slice(before.lastIndexOf('\n') + 1, match.index)
  const kind = path === '*' ? 'fallback'
    : path === '/dev/material-lab' || conditional.includes('import.meta.env.DEV') ? 'development'
      : component === 'Navigate' ? 'redirect' : 'production'
  const redirect = props.match(/\bto="([^"]+)"/)?.[1] ?? null
  routes.push({
    path,
    component,
    source: importSources.get(component) ?? (component === 'NotFound' ? 'src/App.tsx' : null),
    kind,
    condition: kind === 'development' ? 'import.meta.env.DEV' : null,
    redirectTo: redirect,
    appLine: line,
  })
}

if (routes.length !== 45 || routes.some((route) => route.source === null && !['Navigate'].includes(route.component))) {
  const unresolved = routes.filter((route) => route.source === null).map((route) => `${route.path}:${route.component}`)
  throw new Error(`Unexpected source route census: ${routes.length} declarations; unresolved: ${unresolved.join(', ') || 'none'}.`)
}

const priorPaths = new Set(priorMap.routes.map((route) => route.path))
const currentPaths = new Set(routes.map((route) => route.path))
const missingFromPriorMap = [...currentPaths].filter((path) => !priorPaths.has(path))
const census = {
  schemaVersion: 1,
  scope: 'Static route declarations from src/App.tsx only; not runtime reachability or a complete P01 inventory.',
  sourceCommit: commit,
  sourceTree: tree,
  applicationVersion: packageInfo.version,
  sourcePath: 'src/App.tsx',
  sourceSha256: sourceHash(app),
  priorMapPath: 'docs/design/spatial-glass-programme/SOURCE-ROUTE-MOUNT-MAP.json',
  priorMapSha256: sourceHash(readFileSync(mapPath)),
  priorMapSourceCommit: priorMap.sourceCommit,
  priorMapBranch: priorMap.branch,
  routeDeclarationCount: routes.length,
  productionScreenRouteCount: routes.filter((route) => route.kind === 'production').length,
  developmentRouteCount: routes.filter((route) => route.kind === 'development').length,
  redirectCount: routes.filter((route) => route.kind === 'redirect').length,
  fallbackCount: routes.filter((route) => route.kind === 'fallback').length,
  missingFromPriorMap,
  routes,
}

const serialized = `${JSON.stringify(census, null, 2)}\n`
if (process.argv.includes('--write')) {
  writeFileSync(outputPath, serialized)
  console.log(`Wrote ${outputPath}`)
} else if (process.argv.includes('--check')) {
  const current = readFileSync(outputPath, 'utf8')
  if (current !== serialized) throw new Error('Current #158 route census is stale; run node scripts/p01-route-census.mjs --write')
  console.log(`Current #158 route census verified: ${routes.length} route declarations.`)
} else {
  process.stdout.write(serialized)
}
