#!/usr/bin/env node
/**
 * Kinora Automated Changelog Generator & Validator
 *
 * Reads the authoritative structured release database (src/data/changelog.json),
 * optionally merges pending fragments from changelog/fragments/*.json,
 * validates schema, categories, uniqueness, SemVer, ISO dates, and zero em-dash policy,
 * and deterministically renders CHANGELOG.md and docs/release/release-notes-v<version>.md.
 *
 * Usage:
 *   node scripts/generate-changelog.cjs                 # Validate + regenerate CHANGELOG.md & release notes
 *   node scripts/generate-changelog.cjs --check         # Validate only (fails if CHANGELOG.md is out of sync)
 *   node scripts/generate-changelog.cjs --merge-fragments  # Absorb changelog/fragments/*.json into current version
 */

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { isDeepStrictEqual } = require('util');

const rootDir = path.resolve(__dirname, '..');
const pkgPath = path.join(rootDir, 'package.json');
const changelogDataPath = path.join(rootDir, 'src', 'data', 'changelog.json');
const changelogMdPath = path.join(rootDir, 'CHANGELOG.md');
const fragmentsDir = path.join(rootDir, 'changelog', 'fragments');
const releaseDocsDir = path.join(rootDir, 'docs', 'release');
const lockPath = path.join(rootDir, 'changelog', '.generate.lock');

const ALLOWED_CATEGORIES = [
  'New Features',
  'UI Upgrades',
  'Design Improvements',
  'Playback Improvements',
  'Live TV and EPG',
  'Movies and Series',
  'Audio and Podcasts',
  'Books and Reading',
  'AI and Automation',
  'Server and Devices',
  'Mobile Remote',
  'Synchronisation',
  'Artwork and Discovery',
  'Source Integrations',
  'Security and Privacy',
  'Performance Improvements',
  'Reliability Improvements',
  'Bug Fixes',
  'Developer and Infrastructure Improvements',
];

const SEMVER_REGEX = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?![\s\S])/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const EM_DASH = '\u2014';

function fail(message) {
  throw new Error(message);
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    fail(`Could not parse JSON file ${filePath}: ${err.message}`);
  }
}

function assertNoEmDash(text, context) {
  if (typeof text === 'string' && text.includes(EM_DASH)) {
    fail(`Em-dash character found in ${context}. Use hyphens (-), colons (:), or parentheses () instead.`);
  }
}

function validDate(date) {
  if (typeof date !== 'string' || !DATE_REGEX.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function validateDatabase(db, authVersion) {
  if (!db || db.schemaVersion !== 1 || typeof db.product !== 'string' || !db.product.trim() || !Array.isArray(db.releases) || db.releases.length === 0) {
    fail('src/data/changelog.json must contain schemaVersion 1 and a non-empty releases array.');
  }

  const seenVersions = new Set();
  const seenGlobalIds = new Set();

  for (const rel of db.releases) {
    if (!rel || typeof rel !== 'object' || Array.isArray(rel)) fail('Invalid release object.');
    if (typeof rel.version !== 'string' || !SEMVER_REGEX.test(rel.version)) {
      fail(`Invalid SemVer release version: "${rel.version}"`);
    }
    if (seenVersions.has(rel.version)) {
      fail(`Duplicate release version "${rel.version}" in src/data/changelog.json.`);
    }
    seenVersions.add(rel.version);

    if (!validDate(rel.releaseDate)) {
      fail(`Release ${rel.version} has invalid ISO date "${rel.releaseDate}" (expected YYYY-MM-DD).`);
    }
    if (!['stable', 'prerelease', 'development'].includes(rel.channel)) fail(`Release ${rel.version} has invalid channel.`);
    if (typeof rel.title !== 'string' || !rel.title.trim()) {
      fail(`Release ${rel.version} is missing a title.`);
    }
    if (typeof rel.summary !== 'string' || !rel.summary.trim()) {
      fail(`Release ${rel.version} is missing a summary.`);
    }

    assertNoEmDash(rel.title, `release ${rel.version} title`);
    assertNoEmDash(rel.summary, `release ${rel.version} summary`);

    if (!Array.isArray(rel.entries) || rel.entries.length === 0) {
      fail(`Release ${rel.version} must contain at least one changelog entry.`);
    }

    const seenTitles = new Set();
    for (const entry of rel.entries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(`Release ${rel.version} has an invalid entry object.`);
      if (!entry.id || typeof entry.id !== 'string' || !entry.id.trim()) {
        fail(`Release ${rel.version} has an entry with a missing id.`);
      }
      if (seenGlobalIds.has(entry.id)) {
        fail(`Duplicate entry id "${entry.id}" found in changelog database.`);
      }
      seenGlobalIds.add(entry.id);

      if (!ALLOWED_CATEGORIES.includes(entry.category)) {
        fail(`Release ${rel.version} entry "${entry.id}" has unknown category "${entry.category}".`);
      }
      if (typeof entry.title !== 'string' || !entry.title.trim()) {
        fail(`Release ${rel.version} entry "${entry.id}" is missing a title.`);
      }
      if (typeof entry.description !== 'string' || !entry.description.trim()) {
        fail(`Release ${rel.version} entry "${entry.id}" is missing a description.`);
      }

      const normTitle = entry.title.trim().toLowerCase();
      if (seenTitles.has(normTitle)) {
        fail(`Duplicate entry title "${entry.title}" in release ${rel.version}.`);
      }
      seenTitles.add(normTitle);

      assertNoEmDash(entry.title, `entry ${entry.id} title`);
      assertNoEmDash(entry.description, `entry ${entry.id} description`);
      for (const field of ['details', 'screen', 'docLink']) {
        if (entry[field] !== undefined && typeof entry[field] !== 'string') fail(`Entry ${entry.id} ${field} must be text.`);
      }
      if (entry.audience !== undefined && !['user', 'developer'].includes(entry.audience)) fail(`Entry ${entry.id} has invalid audience.`);
      if (entry.availability !== undefined && entry.availability !== 'native-app') fail(`Entry ${entry.id} has invalid availability.`);
      if (entry.details) assertNoEmDash(entry.details, `entry ${entry.id} details`);
    }
  }

  if (authVersion !== null && !seenVersions.has(authVersion)) {
    fail(`Current package.json version "${authVersion}" is missing from src/data/changelog.json.`);
  }
}

// Plan entirely in memory. Equal entries in the current release are only
// resumable cleanup receipts; a conflicting ID (including an older release)
// is never silently consumed. No fragment or output has been changed yet.
function planFragments(db, authVersion) {
  const files = fs.existsSync(fragmentsDir)
    ? fs.readdirSync(fragmentsDir, { withFileTypes: true })
      .filter((entry) => entry.name.endsWith('.json')).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    : [];
  if (files.length === 0) return { merged: 0, fragments: [] };

  let target = db.releases.find((r) => r.version === authVersion);
  if (!target) {
    target = {
      version: authVersion,
      releaseDate: new Date().toISOString().slice(0, 10),
      channel: 'development',
      title: `Kinora v${authVersion} (Unreleased)`,
      summary: `Reviewed changes for development target ${authVersion}. Publication and release verification are separate.`,
      entries: [],
    };
    db.releases.unshift(target);
  }

  let merged = 0;
  const existing = new Map(db.releases.flatMap((r) => r.entries.map((e) => [e.id, { version: r.version, entry: e }])));
  const pendingIds = new Set();
  const fragments = [];

  for (const file of files) {
    if (!file.isFile()) fail(`Fragment ${file.name} must be a regular file.`);
    const full = path.join(fragmentsDir, file.name);
    const bytes = fs.readFileSync(full);
    let fragment;
    try {
      fragment = JSON.parse(bytes.toString('utf8'));
    } catch (err) {
      fail(`Could not parse fragment ${file.name}: ${err.message}`);
    }
    // Version-bound envelopes are preferred for new reviewed handoffs.
    // Existing single-entry and array fragments remain recoverable.
    let items;
    if (fragment && typeof fragment === 'object' && !Array.isArray(fragment) && ('version' in fragment || 'entries' in fragment)) {
      if (fragment.version !== authVersion || !Array.isArray(fragment.entries)) {
        fail(`Fragment ${file.name} targets a different version or has invalid entries.`);
      }
      items = fragment.entries;
    } else {
      items = Array.isArray(fragment) ? fragment : [fragment];
    }
    if (items.length === 0) fail(`Fragment ${file.name} is empty.`);
    for (const item of items) {
      if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string' || !item.id.trim()) {
        fail(`Fragment ${file.name} contains an entry with missing id or invalid shape.`);
      }
      if (pendingIds.has(item.id)) fail(`Duplicate pending fragment entry id "${item.id}".`);
      pendingIds.add(item.id);
      const prior = existing.get(item.id);
      if (prior) {
        if (prior.version !== authVersion || !isDeepStrictEqual(prior.entry, item)) {
          fail(`Fragment entry "${item.id}" conflicts with the release database.`);
        }
        continue;
      }
      target.entries.push(item);
      merged += 1;
    }
    fragments.push({ full, bytes });
  }
  return { merged, fragments };
}

function syncDirectory(dir) {
  // Windows does not expose portable directory fsync through Node. File
  // contents are flushed everywhere; POSIX additionally flushes dir entries.
  if (process.platform === 'win32') return;
  const fd = fs.openSync(dir, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function stageFile(staged, target, content) {
  const dir = path.dirname(target);
  // A genuine no-op keeps both bytes and modification timestamps unchanged.
  if (fs.existsSync(target) && fs.readFileSync(target).equals(Buffer.from(content))) return;
  const temp = path.join(dir, `.${path.basename(target)}.${randomUUID()}.changelog-tmp`);
  const mode = fs.existsSync(target) ? fs.statSync(target).mode & 0o777 : 0o666;
  const fd = fs.openSync(temp, 'wx', mode);
  staged.push({ target, temp, committed: false });
  try {
    fs.writeFileSync(fd, content);
    if (fs.existsSync(target)) fs.fchmodSync(fd, mode);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function assertUnchangedFragments(fragments) {
  for (const { full, bytes } of fragments) {
    if (!fs.lstatSync(full).isFile() || !fs.readFileSync(full).equals(bytes)) {
      fail(`Pending fragment ${path.basename(full)} changed during generation; it was not consumed.`);
    }
  }
}

// Authoritative DB commits first by same-filesystem rename. Derived documents
// can be rebuilt from it. Retain original fragments until every output has
// committed; interruption after DB commit is replayable by exact-entry match.
function commitCandidate(db, merged, fragments, generatedMd, releaseNotesPath, generatedNotes) {
  const staged = [];
  try {
    fs.mkdirSync(releaseDocsDir, { recursive: true });
    if (merged > 0) stageFile(staged, changelogDataPath, JSON.stringify(db, null, 2) + '\n');
    stageFile(staged, changelogMdPath, generatedMd);
    stageFile(staged, releaseNotesPath, generatedNotes);
    assertUnchangedFragments(fragments);
    for (const file of staged) {
      fs.renameSync(file.temp, file.target);
      file.committed = true;
      syncDirectory(path.dirname(file.target));
    }
    for (const fragment of fragments) {
      assertUnchangedFragments([fragment]);
      fs.unlinkSync(fragment.full);
      syncDirectory(fragmentsDir);
    }
  } finally {
    for (const file of staged) {
      if (!file.committed && fs.existsSync(file.temp)) fs.unlinkSync(file.temp);
    }
  }
}

function withWriterLock(run) {
  let fd;
  try {
    fd = fs.openSync(lockPath, 'wx', 0o600);
  } catch (err) {
    if (err.code === 'EEXIST') fail('Another changelog writer is active, or a prior writer was interrupted. See changelog/README.md before clearing the lock.');
    throw err;
  }
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }) + '\n');
    fs.fsyncSync(fd);
    run();
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lockPath);
  }
}

function groupByCategory(entries) {
  const groups = new Map();
  for (const cat of ALLOWED_CATEGORIES) {
    const matching = entries.filter((e) => e.category === cat);
    if (matching.length > 0) {
      groups.set(cat, matching);
    }
  }
  return groups;
}

function renderReleaseSection(rel) {
  const lines = [];
  lines.push(`## [${rel.version}] - ${rel.channel === 'development' ? `Unreleased (snapshot ${rel.releaseDate})` : rel.releaseDate} (${rel.title})`);
  lines.push('');
  lines.push(rel.summary);
  lines.push('');

  const grouped = groupByCategory(rel.entries);
  for (const [category, items] of grouped.entries()) {
    lines.push(`### ${category}`);
    for (const item of items) {
      lines.push(`- **${item.title}:** ${item.description}`);
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

function renderChangelogMarkdown(db) {
  const header = [
    '# Changelog',
    '',
    'All notable changes to Kinora are maintained in `src/data/changelog.json` and rendered into this file.',
    '',
    'The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)',
    'and adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).',
    '',
  ].join('\n');

  const sections = db.releases.map((rel) => renderReleaseSection(rel));
  return `${header}\n${sections.join('\n\n---\n\n')}\n`;
}

function renderReleaseNotes(rel) {
  const userEntries = rel.entries.filter((e) => e.audience !== 'developer');
  const devEntries = rel.entries.filter((e) => e.audience === 'developer');

  const lines = [
    `# Kinora v${rel.version}: ${rel.title}`,
    '',
    `**${rel.channel === 'development' ? 'Unreleased development snapshot' : 'Release Date'}:** ${rel.releaseDate}<br>`,
    `**Channel:** ${rel.channel || 'stable'}`,
    '',
    rel.summary,
    '',
  ];

  const groupedUser = groupByCategory(userEntries);
  for (const [category, items] of groupedUser.entries()) {
    lines.push(`## ${category}`);
    lines.push('');
    for (const item of items) {
      lines.push(`- **${item.title}:** ${item.description}`);
      if (item.details) {
        lines.push(`  ${item.details}`);
      }
    }
    lines.push('');
  }

  if (devEntries.length > 0) {
    lines.push('## Engineering and Infrastructure Notes');
    lines.push('');
    for (const item of devEntries) {
      lines.push(`- **${item.title}:** ${item.description}`);
      if (item.details) lines.push(`  ${item.details}`);
    }
    lines.push('');
  }

  return lines.join('\n').trimEnd() + '\n';
}

function generate(checkOnly, shouldMerge) {
  const pkg = readJson(pkgPath);
  const authVersion = pkg.version;
  if (typeof authVersion !== 'string' || !SEMVER_REGEX.test(authVersion)) fail('Invalid package.json version.');
  const db = readJson(changelogDataPath);

  // Validate the existing history before attempting to absorb new entries; the
  // current release may be absent only when a merge creates that release.
  validateDatabase(db, shouldMerge && !checkOnly ? null : authVersion);
  const { merged, fragments } = shouldMerge && !checkOnly
    ? planFragments(db, authVersion)
    : { merged: 0, fragments: [] };

  validateDatabase(db, authVersion);

  const generatedMd = renderChangelogMarkdown(db);
  const currentRel = db.releases.find((r) => r.version === authVersion);
  const generatedNotes = renderReleaseNotes(currentRel);
  const releaseNotesPath = path.join(releaseDocsDir, `release-notes-v${authVersion}.md`);

  if (checkOnly) {
    // Release validation does not silently treat queued notes as integrated.
    // Validate the pending candidate for precise diagnostics, but require
    // an explicit merge/commit before reporting the release history in sync.
    if (fs.existsSync(fragmentsDir) && fs.readdirSync(fragmentsDir).some((file) => file.endsWith('.json'))) {
      const pendingDb = structuredClone(db);
      const pending = planFragments(pendingDb, authVersion);
      validateDatabase(pendingDb, authVersion);
      if (pending.fragments.length > 0) {
        fail('Pending changelog fragments must be merged before validation. Run "node scripts/generate-changelog.cjs --merge-fragments".');
      }
    }
    const existingMd = fs.existsSync(changelogMdPath)
      ? fs.readFileSync(changelogMdPath, 'utf8').replace(/\r\n/g, '\n')
      : '';
    if (existingMd !== generatedMd) {
      fail('CHANGELOG.md is out of sync with src/data/changelog.json. Run "npm run changelog:generate".');
    }
    const existingNotes = fs.existsSync(releaseNotesPath)
      ? fs.readFileSync(releaseNotesPath, 'utf8').replace(/\r\n/g, '\n')
      : '';
    if (existingNotes !== generatedNotes) {
      fail(`docs/release/release-notes-v${authVersion}.md is out of sync with src/data/changelog.json. Run "npm run changelog:generate".`);
    }
    console.log(`\x1b[32m[CHANGELOG OK]\x1b[0m Validated ${db.releases.length} releases; CHANGELOG.md and v${authVersion} release notes are in sync.`);
    return;
  }

  commitCandidate(db, merged, fragments, generatedMd, releaseNotesPath, generatedNotes);
  if (fragments.length > 0) {
    console.log(`[CHANGELOG] Merged ${merged} new entry/entries into v${authVersion}; consumed ${fragments.length} validated fragment file(s).`);
  }
  console.log(`\x1b[32m[CHANGELOG GENERATED]\x1b[0m Updated CHANGELOG.md and docs/release/release-notes-v${authVersion}.md (${db.releases.length} releases).`);
}

try {
  const args = new Set(process.argv.slice(2));
  if (args.has('--check')) {
    generate(true, false);
  } else {
    withWriterLock(() => generate(false, args.has('--merge-fragments')));
  }
} catch (err) {
  console.error(`\x1b[31m[CHANGELOG ERROR]\x1b[0m ${err.message}`);
  process.exitCode = 1;
}
