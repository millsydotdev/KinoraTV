#!/usr/bin/env node
// Read-only engineering evidence. This draft is not a feature list, release
// note, or source of truth for the structured in-app changelog.
const { execFileSync, spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { devNull } = require('node:os');

const root = path.resolve(__dirname, '..');
// Cwd is not sufficient when Git inherits alternate checkout or object/index
// routing. Discover only this script's own repository/worktree and keep this
// read-only inventory local. No environment-provided Git config, prompt or
// transport is needed to read committed history.
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
Object.assign(gitEnv, {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_SYSTEM: devNull,
  GIT_CONFIG_GLOBAL: devNull,
  GIT_TERMINAL_PROMPT: '0',
  GIT_NO_LAZY_FETCH: '1',
  GIT_ALLOW_PROTOCOL: '',
  GIT_PROTOCOL_FROM_USER: '0',
  GIT_OPTIONAL_LOCKS: '0',
});
const stable = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?![\s\S])/;
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?![\s\S])/;
class DraftValidationError extends Error {}
const groups = [
  ['Desktop and native application', /^(src-tauri\/|packaging\/)/],
  ['Remote and other applications', /^apps\//],
  ['Documentation and structured release records', /^(docs\/|changelog\/|src\/data\/changelog\.json$|README\.md$|CHANGELOG\.md$|LICENSE$)/],
  ['Application frontend', /^(src\/|public\/|index\.html$)/],
  ['Dependency manifests', /^(package(?:-lock)?\.json$|Cargo\.(?:toml|lock)$)/],
  ['Build and verification infrastructure', /^(scripts\/|\.github\/|Dockerfile(?:\.|$)|docker-compose|compose\.)/],
];
function git(args, maxBuffer = 16 * 1024 * 1024) {
  return execFileSync('git', ['--no-replace-objects', '--no-pager', ...args], { cwd: root, env: gitEnv, encoding: 'utf8', maxBuffer, stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
}
function committedVersion(commit) {
  // Only resolved commit IDs are used, never an arbitrary ref or shell.
  if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(commit)) throw new DraftValidationError('Could not resolve an exact commit.');
  let packageData;
  try {
    packageData = JSON.parse(git(['show', `${commit}:package.json`], 1024 * 1024));
  } catch {
    throw new DraftValidationError('Committed package.json could not be read or parsed within the size limit.');
  }
  const version = packageData?.version;
  if (typeof version !== 'string' || !semver.test(version)) throw new DraftValidationError('Committed package.json version is invalid.');
  return version;
}
function ancestor(commit, head) {
  const result = spawnSync('git', ['--no-replace-objects', '--no-pager', 'merge-base', '--is-ancestor', commit, head], { cwd: root, env: gitEnv, stdio: 'ignore' });
  if (result.status !== 0 && result.status !== 1) throw new DraftValidationError('Could not verify baseline ancestry.');
  return result.status === 0;
}
function compare(a, b) {
  for (let i = 0; i < 3; i++) {
    const left = BigInt(a[i]), right = BigInt(b[i]);
    if (left !== right) return left < right ? -1 : 1;
  }
  return 0;
}
function verifyOwnWorktree() {
  // Require actual metadata at this root: a normal .git directory or an
  // ordinary linked worktree's .git file. Never silently walk up into an
  // unrelated parent checkout or accept environment-injected metadata.
  let marker;
  try { marker = fs.lstatSync(path.join(root, '.git')); }
  catch { throw new DraftValidationError('This script root has no Git worktree metadata.'); }
  if (!marker.isDirectory() && !marker.isFile()) throw new DraftValidationError('This script root has invalid Git worktree metadata.');
  const discovered = git(['rev-parse', '--show-toplevel']);
  if (git(['rev-parse', '--is-inside-work-tree']) !== 'true' || fs.realpathSync(discovered) !== fs.realpathSync(root)) {
    throw new DraftValidationError('Git worktree does not match this script root.');
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args.length !== 0 && !(args.length === 2 && args[0] === '--base' && stable.test(args[1]))) {
    throw new DraftValidationError('Usage: node scripts/draft-changelog.cjs [--base vX.Y.Z]');
  }
  verifyOwnWorktree();
  if (git(['rev-parse', '--is-shallow-repository']) !== 'false') throw new DraftValidationError('Full Git history is required for an ancestral source-delta draft.');
  const head = git(['rev-parse', 'HEAD^{commit}']);
  const version = committedVersion(head);
  const current = version.match(semver);
  const tags = git(['tag', '--list', 'v*']).split('\n').filter(tag => stable.test(tag));
  const older = tags.filter(tag => compare(tag.match(stable).slice(1, 4), current.slice(1, 4)) < 0)
    .sort((a, b) => compare(b.match(stable).slice(1, 4), a.match(stable).slice(1, 4)));
  function resolve(tag) {
    return git(['rev-parse', '--verify', `refs/tags/${tag}^{commit}`]);
  }
  let base;
  let baseCommit;
  if (args.length) {
    base = args[1];
    if (!older.includes(base)) throw new DraftValidationError('Requested stable baseline must exist and be older than the committed version.');
    baseCommit = resolve(base);
    if (baseCommit === head || !ancestor(baseCommit, head)) throw new DraftValidationError('Requested baseline must be a strict ancestor of HEAD.');
  } else {
    for (const tag of older) {
      const commit = resolve(tag);
      if (commit !== head && ancestor(commit, head)) {
        base = tag;
        baseCommit = commit;
        break;
      }
    }
    if (!base) throw new DraftValidationError('No older stable ancestral release tag found; source delta was not invented.');
  }
  // A plausible tag name is not enough: the tagged strict ancestor must
  // actually contain the exact named stable package version. Do not silently
  // fall back to an older tag if the selected baseline fails this identity gate.
  if (committedVersion(baseCommit) !== base.slice(1)) {
    throw new DraftValidationError('Selected baseline tag does not match its committed package.json version.');
  }
  // Only filename classifications/counts leave this script. No raw paths,
  // commit subjects, file content, environment variables or diff hunks.
  const diff = git(['diff', '--name-only', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', baseCommit, head, '--']);
  const counts = new Map(groups.map(([name]) => [name, 0]));
  counts.set('Other repository files', 0);
  for (const name of diff.split('\0').filter(Boolean)) {
    const group = groups.find(([, pattern]) => pattern.test(name))?.[0] || 'Other repository files';
    counts.set(group, counts.get(group) + 1);
  }
  const lines = [
    '# Kinora engineering source-delta draft',
    '',
    '**Not release notes.** Git path counts do not establish completed or verified features.',
    'Review actual evidence and author structured changelog fragments before publishing.',
    '',
    `Committed package version: ${version}`,
    `HEAD commit: ${head}`,
    `Strict ancestral baseline: ${base} (${baseCommit})`,
    '',
    'Counts include added, modified and removed paths; renames count as removal plus addition.',
    '',
    ...[...counts].map(([name, count]) => `- ${name}: ${count}`),
    '',
  ];
  process.stdout.write(lines.join('\n'));
}
try {
  main();
} catch (error) {
  // execFile errors can contain source-controlled output. Never echo the raw
  // child command/stderr; report fixed validation messages or generic failure.
  console.error(`[CHANGELOG DRAFT ERROR] ${error instanceof DraftValidationError ? error.message : 'Git evidence could not be read.'}`);
  process.exitCode = 1;
}
