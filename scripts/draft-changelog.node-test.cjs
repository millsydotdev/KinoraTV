const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { test } = require('node:test');

function fixture(t) {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'kinora-draft-test-'));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const root = path.join(workspace, 'repo');
  const home = path.join(workspace, 'home');
  const template = path.join(workspace, 'empty-template');
  const globalConfig = path.join(workspace, 'empty.global.gitconfig');
  const systemConfig = path.join(workspace, 'empty.system.gitconfig');
  for (const dir of [root, home, template]) fs.mkdirSync(dir);
  fs.writeFileSync(globalConfig, '');
  fs.writeFileSync(systemConfig, '');

  // Never inherit the calling checkout's Git routing, storage, identity,
  // config injection or worktree/index/namespace. Match case-insensitively
  // because Windows environment names are case-insensitive. Then add back
  // only explicit fixture-owned configuration and disable global/system
  // configuration and prompting. Every Git and nested Node child uses this
  // environment; cwd alone is NOT repository isolation.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key) && !/^(HOME|USERPROFILE|XDG_CONFIG_HOME)$/i.test(key)));
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: home,
    GIT_CONFIG_GLOBAL: globalConfig,
    GIT_CONFIG_SYSTEM: systemConfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
  });
  const p = rel => path.join(root, rel);
  const put = (rel, data) => { fs.mkdirSync(path.dirname(p(rel)), { recursive: true }); fs.writeFileSync(p(rel), data); };
  const git = (...args) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (message = 'Authored fixture commit') => { git('add', '-A'); git('-c', 'user.name=Fixture Author', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', message); };
  const run = (...args) => spawnSync(process.execPath, [p('scripts/draft-changelog.cjs'), ...args], { cwd: root, env, encoding: 'utf8', timeout: 10000 });
  const version = v => put('package.json', JSON.stringify({ version: v }));
  git('init', '-b', 'fixture', `--template=${template}`);
  const hooks = path.join(workspace, 'disabled-hooks');
  fs.mkdirSync(hooks);
  git('config', '--local', 'core.hooksPath', hooks);
  // This fixture owns every mutation. Disable auto-maintenance before the
  // first commit so no detached maintenance can race our byte snapshots.
  git('config', '--local', 'maintenance.auto', 'false');
  git('config', '--local', 'gc.auto', '0');
  version('0.6.0');
  put('src/data/changelog.json', '{}');
  put('scripts/draft-changelog.cjs', fs.readFileSync(path.join(__dirname, 'draft-changelog.cjs')));
  commit();
  git('tag', 'v0.6.0');
  version('0.6.1');
  commit();
  git('tag', 'v0.6.1');
  version('0.6.3');
  put('src/private-path-fixture.ts', 'authored content');
  put('docs/fixture.md', 'authored doc');
  commit('Unreviewed subject fixture not a feature');
  const runPath = (script, args = [], overrides = {}) => spawnSync(process.execPath, [script, ...args], {
    cwd: root, env: { ...env, ...overrides }, encoding: 'utf8', timeout: 10000,
  });
  return { root, p, put, git, commit, run, version, runPath };
}

test('default selects highest older ancestral stable tag, classified counts only, leaves checkout untouched', t => {
  const f = fixture(t);
  assert.equal(fs.realpathSync(f.git('rev-parse', '--show-toplevel')), fs.realpathSync(f.root));
  assert.equal(fs.realpathSync(f.git('rev-parse', '--absolute-git-dir')), fs.realpathSync(f.p('.git')));
  assert.equal(f.git('log', '-1', '--format=%an <%ae>'), 'Fixture Author <fixture@example.invalid>');
  assert.equal(f.git('log', '-1', '--format=%cn <%ce>'), 'Fixture Author <fixture@example.invalid>');
  assert.equal(f.git('log', '-1', '--format=%s'), 'Unreviewed subject fixture not a feature');
  assert.equal(JSON.parse(f.git('show', 'v0.6.1:package.json')).version, '0.6.1');
  f.version('99.0.0'); // working copy is not the source of committed version
  const before = f.git('status', '--porcelain');
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Not release notes/);
  assert.match(result.stdout, /Committed package version: 0\.6\.3/);
  assert.match(result.stdout, /Strict ancestral baseline: v0\.6\.1/);
  assert.match(result.stdout, /Application frontend: 1/);
  assert.match(result.stdout, /Dependency manifests: 1/);
  assert.match(result.stdout, /Documentation and structured release records: 1/);
  assert.doesNotMatch(result.stdout, /private-path-fixture|Unreviewed subject fixture|authored content/);
  assert.equal(f.git('status', '--porcelain'), before);
});

test('explicit older ancestral baseline is accepted; divergent older tag is rejected and default skips it', t => {
  const f = fixture(t);
  const head = f.git('rev-parse', 'HEAD');
  f.git('checkout', '-b', 'divergent', 'v0.6.1');
  f.version('0.6.2');
  f.commit();
  f.git('tag', 'v0.6.2');
  f.git('checkout', 'fixture');
  assert.equal(f.git('rev-parse', 'HEAD'), head);
  const accepted = f.run('--base', 'v0.6.0');
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.match(accepted.stdout, /Strict ancestral baseline: v0\.6\.0/);
  const refused = f.run('--base', 'v0.6.2');
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /strict ancestor/);
  assert.equal(refused.stdout, '');
  const fallback = f.run();
  assert.equal(fallback.status, 0, fallback.stderr);
  assert.match(fallback.stdout, /Strict ancestral baseline: v0\.6\.1/);
});

test('refuses same-commit, missing, not older or malformed baseline and missing ancestral history', t => {
  const f = fixture(t);
  f.git('tag', '-f', 'v0.6.2');
  for (const base of ['v0.6.2', 'v0.5.0', 'v0.6.3', '--option']) {
    const result = f.run('--base', base);
    assert.notEqual(result.status, 0, base);
    assert.equal(result.stdout, '');
  }
  f.git('tag', '-d', 'v0.6.0', 'v0.6.1', 'v0.6.2');
  const missing = f.run();
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /No older stable ancestral release tag/);
});

test('shallow history fails closed, even with explicit plausible tag', t => {
  const f = fixture(t);
  const head = f.git('rev-parse', 'HEAD');
  // This is the exact Git shallow-boundary format in the authored repo,
  // deliberately withholding older history from ancestry traversal.
  f.put('.git/shallow', head + '\n');
  assert.equal(f.git('rev-parse', '--is-shallow-repository'), 'true');
  const result = f.run('--base', 'v0.6.1');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Full Git history/);
  assert.equal(result.stdout, '');
});

test('older strict ancestral tag whose committed package version differs fails both default and explicit selection', t => {
  const f = fixture(t);
  f.git('tag', 'v0.6.2', 'v0.6.1');
  assert.equal(f.git('rev-parse', 'v0.6.2'), f.git('rev-parse', 'v0.6.1'));
  for (const args of [[], ['--base', 'v0.6.2']]) {
    const result = f.run(...args);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /baseline tag does not match its committed package.json version/);
  }
  const verified = f.run('--base', 'v0.6.1');
  assert.equal(verified.status, 0, verified.stderr);
});

test('strict ancestral tag lacking readable committed package data does not produce a draft', t => {
  const f = fixture(t);
  fs.unlinkSync(f.p('package.json'));
  f.commit();
  f.git('tag', 'v0.6.2');
  f.version('0.6.3');
  f.commit();
  const refused = f.run('--base', 'v0.6.2');
  assert.notEqual(refused.status, 0);
  assert.equal(refused.stdout, '');
  assert.match(refused.stderr, /Committed package.json could not be read or parsed/);
});

test('strict current SemVer rejects malformed prerelease/build identifiers and accepts valid prerelease with build metadata', t => {
  const f = fixture(t);
  for (const version of ['0.6.3-01', '0.6.3-rc..1', '0.6.3+build..1', '0.6.3\n']) {
    f.version(version);
    f.commit();
    const result = f.run();
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Committed package.json version is invalid/);
  }
  f.version('0.6.3-rc.1+001');
  f.commit();
  const accepted = f.run('--base', 'v0.6.1');
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.match(accepted.stdout, /Committed package version: 0\.6\.3-rc\.1\+001/);
});

function metadataDigest(root) {
  const hash = createHash('sha256');
  function visit(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, item.name);
      hash.update(path.relative(root, full));
      if (item.isDirectory()) visit(full);
      else if (item.isFile()) hash.update(fs.readFileSync(full));
      else if (item.isSymbolicLink()) hash.update(fs.readlinkSync(full));
    }
  }
  visit(root);
  return hash.digest('hex');
}

function metadataSnapshot(root) {
  const entries = {};
  function visit(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true }).sort((a,b)=>a.name.localeCompare(b.name))) {
      const full=path.join(dir,item.name), rel=path.relative(root,full);
      entries[rel] = item.isDirectory() ? 'dir' : item.isFile() ? createHash('sha256').update(fs.readFileSync(full)).digest('hex') : item.isSymbolicLink() ? 'link:'+fs.readlinkSync(full) : 'other';
      if(item.isDirectory()) visit(full);
    }
  }
  visit(root);
  return entries;
}
function compareMetadata(root,before,label) {
  const after=metadataSnapshot(root);
  const changes=[...new Set([...Object.keys(before),...Object.keys(after)])].sort().filter(key=>before[key]!==after[key]).map(key=>[key,before[key],after[key]]);
  assert.deepEqual(changes,[],label);
}

function poisonedGitEnv(parent) {
  const parentGit = parent.p('.git');
  return {
    GIT_DIR: parentGit,
    GIT_WORK_TREE: parent.root,
    GIT_COMMON_DIR: parentGit,
    GIT_INDEX_FILE: parent.p('.git/index'),
    GIT_OBJECT_DIRECTORY: parent.p('.git/objects'),
    GIT_ALTERNATE_OBJECT_DIRECTORIES: parent.p('.git/objects'),
    GIT_NAMESPACE: 'poisoned-fixture-namespace',
    GIT_CONFIG_GLOBAL: parent.p('.git/config'),
    GIT_CONFIG_SYSTEM: parent.p('.git/config'),
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'user.name',
    GIT_CONFIG_VALUE_0: 'Injected Identity',
    GIT_AUTHOR_NAME: 'Injected Identity',
    GIT_AUTHOR_EMAIL: 'injected@example.invalid',
    GIT_COMMITTER_NAME: 'Injected Identity',
    GIT_COMMITTER_EMAIL: 'injected@example.invalid',
    GIT_CONFIG_PARAMETERS: "'user.email'='injected@example.invalid'",
  };
}

test('nested actual fixture ignores poisoned parent Git environment and leaves parent repository metadata and worktree untouched', t => {
  // This parent is a disposable, independently initialized fixture, not the
  // real caller's checkout. The child receives deliberately hostile routing
  // and config values; its own fixture must override them before *any* Git.
  const parent = fixture(t);
  const parentGit = parent.p('.git');
  const beforeMetadata = metadataDigest(parentGit);
  const beforeFiles = metadataSnapshot(parentGit);
  const beforePackage = fs.readFileSync(parent.p('package.json'));
  const beforeHead = parent.git('rev-parse', 'HEAD');
  const poison = poisonedGitEnv(parent);
  // The selected existing test executes actual child init/config/add/commit,
  // resolves its own fixture HEAD and tags, checks exact draft counts and
  // confirms its dirty working-copy version does not change committed version.
  const child = spawnSync(process.execPath, [
    '--test', '--test-reporter=tap', '--test-name-pattern=^default selects highest older ancestral stable tag',
    __filename,
  ], {
    cwd: parent.root,
    // This is an independent nested test runner, not a child test worker.
    // Inherited NODE_TEST_CONTEXT can switch Node into its parent runner
    // serialization protocol and suppress the explicit TAP reporter.
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|NODE_TEST_)/i.test(key))), ...poison },
    encoding: 'utf8',
    timeout: 30000,
  });
  compareMetadata(parentGit, beforeFiles, 'nested fixture parent file changes');
  assert.equal(metadataDigest(parentGit), beforeMetadata, 'parent Git metadata (including refs/config/index/objects/logs) was modified');
  assert.deepEqual(fs.readFileSync(parent.p('package.json')), beforePackage);
  assert.equal(parent.git('rev-parse', 'HEAD'), beforeHead);
  assert.equal(child.status, 0, child.stderr || child.stdout);
  assert.match(child.stdout, /ok \d+ - default selects highest older ancestral stable tag/);
  assert.match(child.stdout, /# pass 1(?:\r?\n|$)/);
});

test('production draft binds this script repository even under wrong-parent Git routing and config', t => {
  const parent = fixture(t);
  const target = fixture(t);
  target.version('0.6.4');
  target.commit('Target version receipt');
  const parentGit = parent.p('.git');
  const before = metadataDigest(parentGit);
  const beforeFiles = metadataSnapshot(parentGit);
  const parentHead = parent.git('rev-parse', 'HEAD');
  const targetHead = target.git('rev-parse', 'HEAD');
  assert.notEqual(targetHead, parentHead);
  const result = target.runPath(target.p('scripts/draft-changelog.cjs'), [], poisonedGitEnv(parent));
  compareMetadata(parentGit, beforeFiles, 'wrong-parent draft file changes');
  assert.equal(metadataDigest(parentGit), before, 'production draft changed unrelated parent metadata');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Committed package version: 0\.6\.4/);
  assert.ok(result.stdout.includes(`HEAD commit: ${targetHead}`));
  assert.ok(!result.stdout.includes(`HEAD commit: ${parentHead}`));
});

test('production draft with no own metadata rejects parent checkout discovery, even under injected routing', t => {
  const parent = fixture(t);
  const nested = parent.p('not-a-repository/scripts/draft-changelog.cjs');
  parent.put('not-a-repository/scripts/draft-changelog.cjs', fs.readFileSync(parent.p('scripts/draft-changelog.cjs')));
  const before = metadataDigest(parent.p('.git'));
  const snapshot = metadataSnapshot(parent.p('.git'));
  for (const overrides of [{}, poisonedGitEnv(parent)]) {
    const result = parent.runPath(nested, [], overrides);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /no Git worktree metadata/);
    compareMetadata(parent.p('.git'),snapshot,Object.keys(overrides).length?'poisoned':'clean');
  }
  assert.equal(metadataDigest(parent.p('.git')), before);
});

test('production draft works in ordinary linked worktree with its own .git file', t => {
  const f = fixture(t);
  const linked = path.join(path.dirname(f.root), 'linked');
  f.git('worktree', 'add', '--detach', linked, 'HEAD');
  assert.equal(fs.lstatSync(path.join(linked, '.git')).isFile(), true);
  const result = f.runPath(path.join(linked, 'scripts/draft-changelog.cjs'));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Committed package version: 0\.6\.3/);
  assert.ok(result.stdout.includes(`HEAD commit: ${f.git('rev-parse', 'HEAD')}`));
});
