const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');

const promotion = readFileSync('.github/workflows/promote.yml', 'utf8');
const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
const visual = 'Application visual acceptance (real Chromium)';
const start = promotion.indexOf('          REQUIRED_CHECKS=(');
const end = promotion.indexOf('\n      - name: Setup Node.js 22', start);
assert.ok(start >= 0 && end > start, 'promotion check block exists');
const check = promotion.slice(start, end);
const list = check.match(/REQUIRED_CHECKS=\(([\s\S]*?)\n\s*\)/);
assert.ok(list, 'required check list exists');
const names = [...list[1].matchAll(/"([^"]+)"/g)].map(match => match[1]);
const jobs = [...new Set([...names, visual])].map(name => ({
  name, status: 'completed', conclusion: 'success',
}));

function verify(input) {
  return spawnSync('bash', ['-c', 'set -euo pipefail\n' + check], {
    encoding: 'utf8',
    env: { ...process.env, CHECK_JSON: JSON.stringify(input) },
  });
}

test('promotion explicitly requires the actual visual acceptance job', () => {
  assert.ok(ci.includes('name: ' + visual), 'CI defines the visual job');
  assert.ok(names.includes(visual), 'promotion requires the visual job');
});

test('complete successful jobs and the optional skipped builder are accepted', () => {
  const result = verify([...jobs, {
    name: 'Clean frontend-builder and resolved SBOM',
    status: 'completed', conclusion: 'skipped',
  }]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
});

test('missing, duplicate, skipped and failed visual jobs are rejected', () => {
  const withoutVisual = jobs.filter(job => job.name !== visual);
  for (const input of [
    withoutVisual,
    [...jobs, { name: visual, status: 'completed', conclusion: 'success' }],
    [...withoutVisual, { name: visual, status: 'completed', conclusion: 'skipped' }],
    [...withoutVisual, { name: visual, status: 'completed', conclusion: 'failure' }],
  ]) {
    assert.notEqual(verify(input).status, 0);
  }
});

test('other failed or incomplete jobs still reject promotion', () => {
  for (const extra of [
    { name: 'Other job', status: 'completed', conclusion: 'failure' },
    { name: 'Other job', status: 'in_progress', conclusion: null },
  ]) {
    assert.notEqual(verify([...jobs, extra]).status, 0);
  }
});

test('workflow changes select the promotion contract in local precommit', async () => {
  const { planOperatorPreflight } = await import('./operator-preflight.mjs');
  for (const file of ['.github/workflows/promote.yml', '.github/workflows/ci.yml']) {
    const plan = planOperatorPreflight([{ status: 'M', file }]);
    assert.ok(plan.nodeTests.includes('scripts/promote-required-checks.node-test.cjs'));
  }
});
