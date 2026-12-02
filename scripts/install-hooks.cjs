const { execFileSync } = require('node:child_process')
const { existsSync } = require('node:fs')
const { join } = require('node:path')

const repoRoot = join(__dirname, '..')
if (!existsSync(join(repoRoot, '.git'))) {
  console.log('Not a git repository; skipping hook installation.')
  process.exit(0)
}

execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: repoRoot, stdio: 'ignore' })
console.log('Kinora Git hooks installed (core.hooksPath=.githooks).')
