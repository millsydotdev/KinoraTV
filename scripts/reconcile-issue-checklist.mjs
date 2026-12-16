#!/usr/bin/env node

// Reconcile the local historical tracker. This deliberately never queries or changes GitHub.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const start = '<!-- issue-crosswalk:begin -->';
const end = '<!-- issue-crosswalk:end -->';
const workpacks = [
  ['a02', 'Audio and flags', 'Audio intent, graph disposal, honest failure feedback, flag defaults and failed persistence', [[7, 12], [40, 42]]],
  ['a03', 'Sources and cache', 'Keep the last good cache and concurrent edits; validate source and catalogue identity and report unavailable input honestly', [[16, 19], [56, 65]]],
  ['a04', 'Playback, artwork and listings', 'Verify session cleanup, active-item subtitle and artwork ownership, truthful listing timestamps, accessible controls and preserved playback history', [[20, 27], [66, 71]]],
  ['a05', 'Xtream, discovery and recording', 'Verify validated config, latest-wins updates, bounded discovery and honest recording write, finalise and delete outcomes', [[28, 34]]],
  ['a06', 'Profile, library and offline', 'Use disposable profiles; verify persistence and download lifecycle, failure paths, ordering and restart. Native transfer and updater acceptance stay separate', [[35, 39], [48, 55]]],
  ['a07', 'Container, packaging and supply chain', 'Keep local image, hosted and installed results separate. Validate usable artifacts, exact version/checksums and dependency/workflow policy', [[13, 15], [43, 43], [72, 80]]],
  ['a08', 'Input, accessibility and details', 'Verify one action per input, dialog focus, isolated profile/parental state, canonical episode identity and current-item artwork', [[81, 91]]],
  ['a09', 'Voice and synchronisation', 'Verify capture and session ownership, honest failures, exactly-once actions and idempotent intent with disposable local fixtures', [[92, 111]]],
  ['a10', 'Advisories and performance', 'Track source and environment; retain scoped dependency, native sample and budget/soak evidence without implying results on another platform', [[112, 119]]],
  ['a11', 'Native and hosted certification', 'Compare evidence by exact revision, platform and mode. A build artifact or browser run is not native installation, device, or hosted/runtime certification', [[15, 15], [117, 119]]],
];
const inRanges = (number, ranges) => ranges.some(([first, last]) => number >= first && number <= last);
const expectedCount = 114;
const issueRange = Array.from({ length: expectedCount }, (_, index) => index + 6);
const kinRange = Array.from({ length: expectedCount }, (_, index) => `KIN-${String(index + 1).padStart(3, '0')}`);

function generateCrosswalk(source) {
  const target = source.match(/labeled `target:(v\d+\.\d+\.\d+)` \(#6-#119\)/)?.[1];
  if (target !== 'v0.6.2') throw new Error('Release target and scope are absent or changed.');
  const sourceLines = source.split('\n').filter((line) => line.startsWith('| [#'));
  const issues = new Map();
  const seenKin = new Set();
  for (const line of sourceLines) {
    const issue = line.match(/^\| \[#(\d+)\]\(https:\/\/github\.com\/millsydotdev\/KinoraTV\/issues\/(\d+)\) \| /);
    if (!issue || issue[1] !== issue[2]) throw new Error('Untrusted or mismatched issue reference.');
    const number = Number(issue[1]);
    if (number === 4) continue; // Separate stale ticket. A PR is not a tracker row.
    const record = line.match(/ \| (v\d+\.\d+\.\d+) \((KIN-\d{3})\) [^|]+ \| (.+) \|$/);
    if (!record || !issueRange.includes(number) || issues.has(number) || seenKin.has(record[2])) {
      throw new Error(`Out-of-scope, incomplete or duplicate historical record #${number}.`);
    }
    const [, version, kin] = record;
    if (version !== 'v0.6.1') throw new Error(`Historical headline target changed for #${number}.`);
    seenKin.add(kin);
    issues.set(number, { kin, version });
  }
  if (issues.size !== expectedCount || !issueRange.every((number) => issues.has(number)) || !kinRange.every((kin) => seenKin.has(kin))) {
    throw new Error('Expected exactly 114 distinct in-scope issue numbers and exact KIN identifiers.');
  }

  const identity = issueRange.map((number) => `${number}:${issues.get(number).kin}`).join('\n');
  const digest = createHash('sha256').update(identity).digest('hex');
  if (digest !== 'f72346dcfb7a12064e070211bf504ffa9ef10a5899736934ad56d07a2f1752ba') throw new Error('Historical issue/KIN pairing changed, even though the IDs are still unique.');

  const rows = issueRange.map((number) => {
    const { kin, version } = issues.get(number);
    const restricted = number >= 44 && number <= 47;
    const references = workpacks.filter(([, , , ranges]) => inRanges(number, ranges));
    const acceptance = restricted
      ? 'Restricted tracking reference only'
      : number === 6
        ? '[Defensive parser regression](#defensive-parser-regression)'
        : references.map(([id]) => `[${id.toUpperCase()}](#tracker-${id})`).join(', ');
    if (!acceptance) throw new Error(`No acceptance link for #${number}.`);
    const evidence = restricted ? 'Restricted tracking reference only' : `[Tracker row #${number}](#issues-and-recorded-evidence)`;
    return `| #${number} | ${kin} | ${version} → ${target} | Not in snapshot | ${acceptance} | ${evidence} |`;
  });
  return [
    start,
    '## Original #042 / A01: issue acceptance crosswalk',
    '',
    'Historical tracking only. The original audit grouped #6–#119 under the new release target; the old title version and exact KIN identities come from the tracker above. This crosswalk is not an issue-state update, a fresh test run, or owner acceptance. The tracker does not contain original severity values, and release priority, scanner classifications and current remote issue state are not substitutes. Issues #44–47 remain generic references here; the crosswalk copies neither their titles nor their recorded mechanics.',
    '',
    '| Issue | KIN ID | Historical title → release target | Original severity | Acceptance workpack | Existing tracker evidence |',
    '|---:|---|---|---|---|---|',
    ...rows,
    '',
    '### Acceptance references',
    '',
    'Workpack IDs refer to the GitHub access confirmation section of the original-chats backlog. These are check requirements, not statuses. #43 is linked to the immutable-workflow acceptance in A07; packaging and reference native runs are also cross-linked to A11 without merging their obligations.',
    '',
    '<a id="defensive-parser-regression"></a>',
    '',
    '#### #6 / KIN-001: defensive parser regression',
    '',
    'Preserve the historical tracker’s focused local parser regression evidence. Do not infer live-service, hosted, or current-release acceptance and do not reproduce any vulnerability.',
    '',
    ...workpacks.flatMap(([id, name, acceptance]) => [
      `<a id="tracker-${id}"></a>`,
      '',
      `#### ${id.toUpperCase()} / ${name}`,
      '',
      `${acceptance.endsWith('.') ? acceptance : acceptance + '.'}`,
      '',
    ]),
    '#### Separate visual overlap, not duplicate findings',
    '',
    '- #24 / KIN-027, #90 / KIN-085 and #91 / KIN-086: see [artwork identity and coverage](v0.6.2-artwork-identity.md) (original rows 259, 265 and 266) for separate app-wide acceptance; these tracker rows address roles, media identity and bounded enrichment.',
    '- #83 / KIN-078: see [original row 155](v0.6.2-275-row-disposition.md) for broader Episode Details interaction. The historical focused regression does not certify that design or runtime gate.',
    '',
    'Maintenance: run `node scripts/reconcile-issue-checklist.mjs --check`; use `--write` only to regenerate the derived section from the same historical table. Never add a current severity or closure claim without separate, attributable read-only evidence.',
    end,
  ].join('\n');
}

const action = process.argv[2] ?? '--check';
if (!['--check', '--write'].includes(action)) throw new Error('Expected --check or --write.');
const path = process.argv[3] ?? fileURLToPath(new URL('../docs/release/v0.6.2-issue-checklist.md', import.meta.url));
const original = readFileSync(path, 'utf8');
const block = /\n*<!-- issue-crosswalk:begin -->[\s\S]*?<!-- issue-crosswalk:end -->\n*$/;
const source = original.replace(block, '').trimEnd();
if (source.includes(start) || source.includes(end)) throw new Error('Malformed or misplaced crosswalk markers.');
const cleanedSource = source.includes('\n## Issues and recorded evidence\n') ? source : source.replace('\n| Issue | Title | Status and fix / test evidence |', '\n## Issues and recorded evidence\n\n| Issue | Title | Status and fix / test evidence |');
if (!cleanedSource.includes('\n## Issues and recorded evidence\n')) throw new Error('Expected historical issue evidence section.');
const expected = `${cleanedSource}\n\n${generateCrosswalk(cleanedSource)}\n`;
if (action === '--write') writeFileSync(path, expected, 'utf8');
else if (original !== expected) throw new Error('The issue crosswalk is out of date. Run with --write and review the changes.');
console.log('114 exact issue/KIN mappings and historical target, provenance, and acceptance links checked. Severity and current status are not inferred.');
