import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replay, writeScript } from './helpers.js';

const VALID = 'entries:\n  - match: x\n    turns: [{ result: {} }]\n';

/** Run `replay capacity`, check that it exits 0, and return the object it printed. */
function capacity(args, env) {
  const run = replay(['capacity', ...args], { env });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

test('no script: not available, and the message names REPLAY_SCRIPT', () => {
  const report = capacity([], {});
  assert.equal(report.available, false);
  assert.equal(report.resets_at, null);
  assert.match(report.message, /REPLAY_SCRIPT/);
});

test('a valid script: available', () => {
  assert.deepEqual(capacity([], { REPLAY_SCRIPT: writeScript(VALID) }), {
    available: true,
    resets_at: null,
    message: null,
  });
});

test('a bad script: not available, and the message names the cause', () => {
  const missing = capacity(['--script', '/nonexistent/script.yaml'], {});
  assert.equal(missing.available, false);
  assert.match(missing.message, /script not found/);

  const bad = capacity(['--script', writeScript('entries: 1\n')], {});
  assert.equal(bad.available, false);
  assert.match(bad.message, /\/entries: must be array/);
});

test("the script's own capacity", () => {
  const file = writeScript(
    'capacity: { available: false, resets_at: "2026-12-01T10:00:00Z", message: limit }\n' + VALID,
  );
  assert.deepEqual(capacity(['--script', file], {}), {
    available: false,
    resets_at: '2026-12-01T10:00:00Z',
    message: 'limit',
  });
  assert.deepEqual(capacity(['--script', writeScript('capacity: { available: false }\n' + VALID)], {}), {
    available: false,
    resets_at: null,
    message: null,
  });
});
