const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

const version = '0.6.2';
const dbFile = 'src/data/changelog.json';
const notesFile = 'docs/release/release-notes-v0.6.2.md';
const entry = (id, extra = {}) => ({
  id, category: 'Bug Fixes', title: `Title ${id}`, description: `Fix ${id}.`, ...extra,
});
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kinora-changelog-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const p = (rel) => path.join(root, rel);
  const put = (rel, bytes) => { fs.mkdirSync(path.dirname(p(rel)), { recursive: true }); fs.writeFileSync(p(rel), bytes); };
  const json = (rel, data) => put(rel, JSON.stringify(data, null, 2) + '\n');
  const read = (rel) => fs.readFileSync(p(rel), 'utf8');
  const exists = (rel) => fs.existsSync(p(rel));
  const present = (rel) => assert.equal(exists(rel), true, rel);
  const absent = (rel) => assert.equal(exists(rel), false, rel);
  const db = () => JSON.parse(read(dbFile));
  const ids = () => db().releases[0].entries.map(e => e.id);
  const snapshot = () => [read(dbFile), read('CHANGELOG.md'), read(notesFile), read('package.json')];
  const run = (args = [], preload = false) => spawnSync(process.execPath, [
    ...(preload ? ['--require', p('fault.cjs')] : []),
    p('scripts/generate-changelog.cjs'), ...args,
  ], { cwd: root, encoding: 'utf8', timeout: 10000 });
  const ok = (result) => assert.equal(result.status, 0, result.stderr || result.stdout);
  const failed = (result, regex) => {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, regex);
  };
  const fragment = (name, data) => json(`changelog/fragments/${name}.json`, data);
  const fragmentPath = (name) => `changelog/fragments/${name}.json`;
  const fault = (op, match) => put('fault.cjs', `
const fs = require('node:fs');
const method = ${JSON.stringify(op)};
const original = fs[method];
fs[method] = function(...args) {
  if (String(args[method === 'renameSync' ? 1 : 0]).endsWith(${JSON.stringify(match)})) {
    throw Object.assign(new Error('fixture injected refusal'), { code: 'EIO' });
  }
  return original.apply(this, args);
};
`);
  put('scripts/generate-changelog.cjs', fs.readFileSync(path.join(__dirname, 'generate-changelog.cjs')));
  json('package.json', { version });
  json(dbFile, { schemaVersion: 1, product: 'Kinora', releases: [{
    version, releaseDate: '2026-12-01', title: 'Current', summary: 'Current summary', channel: 'stable', entries: [entry('existing')],
  }, { version: '0.6.1', releaseDate: '2026-11-01', channel: 'stable', title: 'Previous', summary: 'Previous summary', entries: [entry('old')] }] });
  fs.mkdirSync(p('changelog/fragments'), { recursive: true });
  ok(run());
  ok(run(['--check']));
  return { put, json, read, exists, present, absent, db, ids, snapshot, run, ok, failed, fragment, fragmentPath, fault, remove: (rel) => fs.unlinkSync(p(rel)), stat: (rel) => fs.statSync(p(rel)), setTime: (rel, date) => fs.utimesSync(p(rel), date, date) };
}

test('malformed late fragment preserves every early input and all authoritative/derived bytes', t => {
  const f = fixture(t);
  f.fragment('a-valid', entry('new'));
  f.put(f.fragmentPath('z-broken'), '{ no');
  const before = f.snapshot();
  const firstBytes = f.read(f.fragmentPath('a-valid'));
  const secondBytes = f.read(f.fragmentPath('z-broken'));
  f.failed(f.run(['--merge-fragments']), /Could not parse/);
  assert.deepEqual(f.snapshot(), before);
  assert.equal(f.read(f.fragmentPath('a-valid')), firstBytes);
  assert.equal(f.read(f.fragmentPath('z-broken')), secondBytes);
  f.absent('changelog/.generate.lock');
});

for (const [name, invalid] of [
  ['missing id', { category: 'Bug Fixes', title: 'bad', description: 'bad' }],
  ['empty array', []],
  ['unknown category', entry('invalid', { category: 'Magic' })],
  ['duplicate title', entry('invalid', { title: 'title existing' })],
  ['nontext details', entry('invalid', { details: 17 })],
  ['nontext screen', entry('invalid', { screen: ['settings'] })],
  ['nontext docLink', entry('invalid', { docLink: {} })],
  ['invalid audience', entry('invalid', { audience: 'everyone' })],
  ['invalid availability', entry('invalid', { availability: 'all' })],
  ['conflict in current release', entry('existing', { description: 'changed' })],
  ['id belongs to older release', entry('old')],
  ['duplicate pending id', [entry('duplicate'), entry('duplicate')]],
]) test(`invalid candidate (${name}) never consumes fragments or writes outputs`, t => {
  const f = fixture(t);
  f.fragment('a-valid', entry('new'));
  f.fragment('z-invalid', invalid);
  const before = f.snapshot();
  const fragments = ['a-valid', 'z-invalid'].map(x => f.read(f.fragmentPath(x)));
  f.failed(f.run(['--merge-fragments']), /CHANGELOG ERROR/);
  assert.deepEqual(f.snapshot(), before);
  assert.deepEqual(['a-valid', 'z-invalid'].map(x => f.read(f.fragmentPath(x))), fragments);
  f.absent('changelog/.generate.lock');
});

test('database rename refusal preserves all prior outputs and pending inputs; retry consumes exactly once', t => {
  const f = fixture(t);
  f.fragment('new', entry('new'));
  const before = f.snapshot();
  f.fault('renameSync', 'changelog.json');
  f.failed(f.run(['--merge-fragments'], true), /fixture injected refusal/);
  assert.deepEqual(f.snapshot(), before);
  f.present(f.fragmentPath('new'));
  f.absent('changelog/.generate.lock');
  f.ok(f.run(['--merge-fragments']));
  assert.deepEqual(f.ids(), ['existing', 'new']);
  f.absent(f.fragmentPath('new'));
  f.ok(f.run(['--check']));
});

test('derived release-note rename refusal retains fragments with recoverable authoritative entry', t => {
  const f = fixture(t);
  f.fragment('new', entry('new'));
  const before = f.snapshot();
  f.fault('renameSync', 'release-notes-v0.6.2.md');
  f.failed(f.run(['--merge-fragments'], true), /fixture injected refusal/);
  assert.deepEqual(f.ids(), ['existing', 'new']);
  assert.equal(f.read(notesFile), before[2]);
  assert.equal(f.read('package.json'), before[3]);
  f.present(f.fragmentPath('new'));
  f.failed(f.run(['--check']), /Pending changelog fragments|out of sync/);
  f.ok(f.run(['--merge-fragments']));
  assert.deepEqual(f.ids(), ['existing', 'new']);
  f.absent(f.fragmentPath('new'));
  f.ok(f.run(['--check']));
  assert.match(f.read(notesFile), /Title new/);
});

test('partial cleanup refusal keeps the refused input, never duplicates already committed entries on retry', t => {
  const f = fixture(t);
  f.fragment('a', entry('a'));
  f.fragment('z', [entry('z'), entry('last')]);
  f.fault('unlinkSync', 'z.json');
  f.failed(f.run(['--merge-fragments'], true), /fixture injected refusal/);
  assert.deepEqual(f.ids(), ['existing', 'a', 'z', 'last']);
  f.absent(f.fragmentPath('a'));
  f.present(f.fragmentPath('z'));
  f.failed(f.run(['--check']), /Pending changelog fragments/);
  const durable = f.snapshot();
  f.ok(f.run(['--merge-fragments']));
  f.absent(f.fragmentPath('z'));
  assert.deepEqual(f.snapshot(), durable);
});

test('read-only --check leaves pending input unchanged and competing writer cannot mutate any output', t => {
  const f = fixture(t);
  f.fragment('new', entry('new'));
  const before = f.snapshot();
  f.put('changelog/.generate.lock', '{"pid":12345}\n');
  f.failed(f.run(['--check', '--merge-fragments']), /Pending changelog fragments/);
  f.failed(f.run(['--merge-fragments']), /writer is active|writer was interrupted/);
  assert.deepEqual(f.snapshot(), before);
  f.present(f.fragmentPath('new'));
  assert.equal(f.read('changelog/.generate.lock'), '{"pid":12345}\n');
});

test('abrupt exit after authoritative commit leaves recoverable input and explicit stale lock', t => {
  const f = fixture(t);
  f.fragment('new', entry('new'));
  const before = f.snapshot();
  f.put('fault.cjs', `
const fs = require('node:fs');
const original = fs.renameSync;
fs.renameSync = function(...args) {
  original.apply(this, args);
  if (String(args[1]).endsWith('changelog.json')) process.exit(87);
};
`);
  const interrupted = f.run(['--merge-fragments'], true);
  assert.equal(interrupted.status, 87);
  assert.deepEqual(f.ids(), ['existing', 'new']);
  assert.equal(f.read('CHANGELOG.md'), before[1]);
  assert.equal(f.read(notesFile), before[2]);
  f.present(f.fragmentPath('new'));
  f.present('changelog/.generate.lock');
  f.failed(f.run(['--merge-fragments']), /writer is active|writer was interrupted/);
  // The fixture child is known dead because spawnSync returned; this is the
  // documented operator-only stale lock removal, never an actual repo lock.
  f.remove('changelog/.generate.lock');
  f.ok(f.run(['--merge-fragments']));
  assert.deepEqual(f.ids(), ['existing', 'new']);
  f.absent(f.fragmentPath('new'));
  f.ok(f.run(['--check']));
});

test('edited pending fragment after outputs committed is retained for explicit conflict review', t => {
  const f = fixture(t);
  f.fragment('new', entry('new'));
  f.put('fault.cjs', `
const fs = require('node:fs');
const path = require('node:path');
const original = fs.renameSync;
fs.renameSync = function(...args) {
  original.apply(this, args);
  if (String(args[1]).endsWith('release-notes-v0.6.2.md')) {
    fs.writeFileSync(path.join(process.cwd(), 'changelog', 'fragments', 'new.json'),
      JSON.stringify({ id: 'new', category: 'Bug Fixes', title: 'Edited', description: 'New edit.' }));
  }
};
`);
  f.failed(f.run(['--merge-fragments'], true), /changed during generation/);
  f.present(f.fragmentPath('new'));
  assert.match(f.read(f.fragmentPath('new')), /Edited/);
  assert.deepEqual(f.ids(), ['existing', 'new']);
  f.failed(f.run(['--merge-fragments']), /conflicts with the release database/);
  f.present(f.fragmentPath('new'));
  f.failed(f.run(['--check']), /conflicts with the release database/);
});

test('true no-op generation and validation keep output byte and timestamp identity', t => {
  const f = fixture(t);
  const outputs = [dbFile, 'CHANGELOG.md', notesFile, 'package.json'];
  for (const output of outputs) f.setTime(output, new Date('2020-01-01T00:00:00Z'));
  const times = outputs.map(x => f.stat(x).mtimeMs);
  const before = f.snapshot();
  f.ok(f.run());
  f.ok(f.run(['--merge-fragments']));
  f.ok(f.run(['--check']));
  assert.deepEqual(f.snapshot(), before);
  assert.deepEqual(outputs.map(x => f.stat(x).mtimeMs), times);
});

test('current release missing is refused without fragments, created only with valid explicit merge', t => {
  const f = fixture(t);
  const old = f.db();
  old.releases.shift();
  f.json(dbFile, old);
  const before = f.snapshot();
  f.failed(f.run(), /missing from src.data.changelog.json/);
  f.failed(f.run(['--check']), /missing from src.data.changelog.json/);
  assert.deepEqual(f.snapshot(), before);
  f.fragment('new', entry('new'));
  f.ok(f.run(['--merge-fragments']));
  assert.equal(f.db().releases[0].version, version);
  assert.deepEqual(f.ids(), ['new']);
  assert.equal(f.db().releases[1].version, '0.6.1');
  f.ok(f.run(['--check']));
});

test('invalid older database entry keeps all pending files and prior bytes intact', t => {
  const f = fixture(t);
  const old = f.db();
  old.releases[1].entries[0].category = 'Not a category';
  f.json(dbFile, old);
  f.fragment('new', entry('new'));
  const before = f.snapshot();
  f.failed(f.run(['--merge-fragments']), /unknown category/);
  assert.deepEqual(f.snapshot(), before);
  f.present(f.fragmentPath('new'));
  old.releases[1].entries[0].category = 'Bug Fixes';
  old.releases[1].releaseDate = '2026-02-30';
  f.json(dbFile, old);
  const dateBefore = f.snapshot();
  f.failed(f.run(['--merge-fragments']), /invalid ISO date/);
  assert.deepEqual(f.snapshot(), dateBefore);
  old.releases[1].releaseDate = '2026-02-28';
  old.releases[1].channel = 'unknown';
  f.json(dbFile, old);
  const channelBefore = f.snapshot();
  f.failed(f.run(['--merge-fragments']), /invalid channel/);
  assert.deepEqual(f.snapshot(), channelBefore);
  f.present(f.fragmentPath('new'));
});

test('staging open refusal and staged-file flush failure happen before authoritative commit', t => {
  const f = fixture(t);
  f.fragment('new', entry('new'));
  const before = f.snapshot();
  f.put('fault.cjs', `
const fs = require('node:fs');
const original = fs.openSync;
fs.openSync = function(...args) {
  if (String(args[0]).includes('.release-notes-v0.6.2.md.') && args[1] === 'wx') throw new Error('fixture staging refusal');
  return original.apply(this, args);
};
`);
  f.failed(f.run(['--merge-fragments'], true), /fixture staging refusal/);
  assert.deepEqual(f.snapshot(), before);
  f.present(f.fragmentPath('new'));
  f.put('fault.cjs', `
const fs = require('node:fs');
const original = fs.fsyncSync;
let count = 0;
fs.fsyncSync = function(...args) {
  if (++count === 2) throw new Error('fixture staged fsync refusal');
  return original.apply(this, args);
};
`);
  f.failed(f.run(['--merge-fragments'], true), /fixture staged fsync refusal/);
  assert.deepEqual(f.snapshot(), before);
  f.present(f.fragmentPath('new'));
  f.ok(f.run(['--merge-fragments']));
  f.ok(f.run(['--check']));
});

test('malformed current or historic SemVer fails before any fragment or output mutation', t => {
  const f = fixture(t);
  f.fragment('new', entry('new'));
  for (const version of ['0.6.2-01', '0.6.2-rc..1', '0.6.2+build..1', '0.6.2\n']) {
    f.json('package.json', { version });
    const before = f.snapshot();
    f.failed(f.run(['--merge-fragments']), /Invalid package.json version/);
    assert.deepEqual(f.snapshot(), before);
    f.present(f.fragmentPath('new'));
  }
  f.json('package.json', { version });
  const old = f.db();
  old.releases[1].version = '0.6.1-01';
  f.json(dbFile, old);
  const before = f.snapshot();
  f.failed(f.run(['--merge-fragments']), /Invalid SemVer release version/);
  assert.deepEqual(f.snapshot(), before);
  f.present(f.fragmentPath('new'));
});

test('version-bound reviewed fragments merge into the current development snapshot only', t => {
  const f = fixture(t);
  const old = f.db();
  old.releases.shift();
  f.json(dbFile, old);
  f.fragment('new', {version: '0.6.1', entries: [entry('new')]});
  const before = f.snapshot();
  f.failed(f.run(['--merge-fragments']), /different version/);
  assert.deepEqual(f.snapshot(), before);
  f.present(f.fragmentPath('new'));
  f.fragment('new', {version, entries: [entry('new', {audience: 'developer', details: 'Engineering specifics.'})]});
  f.ok(f.run(['--merge-fragments']));
  assert.equal(f.db().releases[0].channel, 'development');
  assert.match(f.read(notesFile), /Unreleased development snapshot/);
  assert.match(f.read(notesFile), /Engineering specifics/);
  f.ok(f.run(['--check']));
});

test('updater notes preserve all reviewed user changes and reject drafts or absent history', () => {
  const { renderUpdaterReleaseNotes } = require('./updater-release-notes.cjs');
  const entries = Array.from({length: 11}, (_, i) => entry(`user-${i}`, {details: `Details ${i}`}));
  entries.push(entry('technical', {audience: 'developer', details: 'Internal engineering note'}));
  const rel = {version, channel: 'stable', title: 'Verified title', summary: 'Verified summary', entries};
  const db = {schemaVersion: 1, releases: [rel]};
  const notes = renderUpdaterReleaseNotes(db, version);
  assert.match(notes, /Title user-10/);
  assert.match(notes, /Details 10/);
  assert.doesNotMatch(notes, /Internal engineering note/);
  assert.throws(() => renderUpdaterReleaseNotes(db, '2.0.0'), /exact reviewed/);
  rel.channel = 'development';
  assert.throws(() => renderUpdaterReleaseNotes(db, version), /exact reviewed/);
});
