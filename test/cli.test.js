import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replay, writeScript } from './helpers.js';

const BAD = 'entries:\n  - match: x\n    turns: [{ say: a, exit: 0 }]\n';

test('a script that fails its schema exits 2 and prints the error path', () => {
  const run = replay(['--script', writeScript(BAD)]);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /\/entries\/0\/turns\/0: must match exactly one schema/);
});

test('REPLAY_SCRIPT names the script when --script is not given', () => {
  const run = replay([], { env: { REPLAY_SCRIPT: writeScript(BAD) } });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /\/entries\/0\/turns\/0:/);
});

test('a write.from asset that does not exist exits 2 and names the path', () => {
  const run = replay([
    '--script',
    writeScript('entries:\n  - match: x\n    turns: [{ write: { path: p, from: gone.txt } }]\n'),
  ]);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /asset not found: \S*\/gone\.txt/);
});

test('no script exits 2 and names REPLAY_SCRIPT', () => {
  const run = replay([]);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /REPLAY_SCRIPT is not set/);
});

test('a bad command line exits 2 with the usage', () => {
  for (const args of [
    ['--nope'],
    ['stray'],
    ['run'],
    ['capacity', '--interactive'],
    ['--session-id', 'a', '--resume', 'b'],
  ]) {
    const run = replay(args);
    assert.equal(run.status, 2, args.join(' '));
    assert.match(run.stderr, /usage:/, args.join(' '));
  }
});
