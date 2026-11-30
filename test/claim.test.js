// Use claims are exclusive (F-147 D4, "Claiming a use"): runs that start at the same moment
// never get the same use of an entry.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { scriptState } from '../src/state.js';
import { replay, replayAsync, tempDir, writeScript } from './helpers.js';

const RUNS = 10;
const TIMES = 5;
const ROUNDS = 20;

test(`${RUNS} runs at once against times: ${TIMES} get exactly ${TIMES} results`, async () => {
  const script = writeScript(`entries:\n  - match: go\n    times: ${TIMES}\n    turns: [{ result: { ok: true } }]\n`);
  for (let round = 0; round < ROUNDS; round++) {
    const env = { REPLAY_SCRIPT: script, REPLAY_STATE: tempDir() };
    const runs = await Promise.all(Array.from({ length: RUNS }, () => replayAsync([], { env, input: 'go' })));
    const codes = runs.map((run) => run.status).sort();
    assert.deepEqual(codes, [...Array(TIMES).fill(0), ...Array(RUNS - TIMES).fill(1)], `round ${round}`);
    assert.equal(runs.filter((run) => run.stdout === '{"ok":true}\n').length, TIMES, `round ${round}`);
  }
});

const STARTS = `entries:
  - match: ask
    turns: [{ ask: { question: q, choices: { a: [{ result: { ok: true } }] } } }]
  - match: go
    turns: [{ result: { ok: true } }]
  - match: fail
    turns: [{ run: [sh, -c, 'exit 1'] }]
`;

const BIN = new URL('../bin/replay.js', import.meta.url).pathname;

/**
 * Record a finished session `s1` of the `go` entry, as `replay --session-id s1` leaves it.
 *
 * @param {import('../src/state.js').ScriptState} state
 */
function finished(state) {
  state.createSession('s1', { entry: 1, vars: {}, done: ['0'], answers: {}, result: { ok: true } });
}

/**
 * Each way a session can end, with its prompt, its arguments, what the test prepares in the
 * script's state, its exit code, and how many uses it spends. Only a session that ran a turn
 * spends its use.
 */
const STARTS_CASES = [
  { name: 'a headless ask', input: 'ask', args: [], status: 2, spent: 0 },
  { name: 'no terminal for --interactive', input: 'go', args: ['--interactive'], setsid: true, status: 1, spent: 0 },
  {
    name: 'a first record that cannot be written',
    input: 'go',
    args: ['--session-id', 's1'],
    prepare: (state) => {
      mkdirSync(state.dir, { recursive: true });
      writeFileSync(join(state.dir, 'sessions'), 'not a directory');
    },
    spent: 0,
  },
  {
    name: 'an id that has a record',
    input: 'go',
    args: ['--session-id', 's1'],
    prepare: (state) => state.createSession('s1', { entry: 1, vars: {}, done: [], answers: {} }),
    status: 1,
    spent: 0,
  },
  {
    name: 'a --schema file that does not exist',
    input: 'go',
    args: ['--schema', '/nonexistent.json'],
    status: 2,
    spent: 0,
  },
  { name: 'a --resume of an unknown id', input: 'go', args: ['--resume', 'nope'], status: 1, spent: 0 },
  { name: 'no entry matches', input: 'nothing', args: [], status: 1, spent: 0 },
  {
    name: 'a --resume of a finished session whose new prompt is a headless ask',
    input: 'ask',
    args: ['--resume', 's1'],
    prepare: finished,
    status: 2,
    spent: 0,
  },
  {
    name: 'a --resume of a finished session whose record cannot be replaced',
    input: 'go',
    args: ['--resume', 's1'],
    prepare: (state) => {
      finished(state);
      chmodSync(join(state.dir, 'sessions'), 0o500);
    },
    status: 1,
    spent: 0,
  },
  {
    name: 'a --resume of a finished session that answers',
    input: 'go',
    args: ['--resume', 's1'],
    prepare: finished,
    status: 0,
    spent: 1,
  },
  { name: 'a turn that fails', input: 'fail', args: ['--session-id', 's1'], status: 1, spent: 1 },
  { name: 'a session that ends with its result', input: 'go', args: [], status: 0, spent: 1 },
];

for (const { name, input, args, setsid, prepare, status, spent } of STARTS_CASES) {
  test(`failed_start_does_not_consume_use: ${name}`, () => {
    const script = writeScript(STARTS);
    const env = { PATH: process.env.PATH, REPLAY_SCRIPT: script, REPLAY_STATE: tempDir() };
    const state = scriptState(realpathSync(script), env);
    prepare?.(state);
    // setsid starts replay in a session of its own, which has no terminal.
    const done = setsid
      ? spawnSync('setsid', ['-w', process.execPath, BIN, ...args], { env, input, encoding: 'utf8' })
      : replay(args, { env, input });
    if (status === undefined) assert.notEqual(done.status, 0);
    else assert.equal(done.status, status, done.stderr);
    const uses = join(state.dir, 'uses');
    assert.equal(existsSync(uses) ? readdirSync(uses).length : 0, spent, done.stderr);
  });
}
