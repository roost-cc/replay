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
 * Run replay. With `setsid`, replay runs in a session of its own, which has no terminal.
 *
 * @param {string[]} args
 * @param {{ env: NodeJS.ProcessEnv, input: string, setsid?: boolean }} options
 */
function start(args, { env, input, setsid }) {
  return setsid
    ? spawnSync('setsid', ['-w', process.execPath, BIN, ...args], { env, input, encoding: 'utf8' })
    : replay(args, { env, input });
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
  { name: 'a turn that fails', input: 'fail', args: ['--session-id', 's1'], status: 1, spent: 1 },
  { name: 'a session that ends with its result', input: 'go', args: [], status: 0, spent: 1 },
];

for (const { name, input, args, setsid, prepare, status, spent } of STARTS_CASES) {
  test(`failed_start_does_not_consume_use: ${name}`, () => {
    const script = writeScript(STARTS);
    const env = { PATH: process.env.PATH, REPLAY_SCRIPT: script, REPLAY_STATE: tempDir() };
    const state = scriptState(realpathSync(script), env);
    prepare?.(state);
    const done = start(args, { env, input, setsid });
    if (status === undefined) assert.notEqual(done.status, 0);
    else assert.equal(done.status, status, done.stderr);
    const uses = join(state.dir, 'uses');
    assert.equal(existsSync(uses) ? readdirSync(uses).length : 0, spent, done.stderr);
  });
}

const FINISHED = `entries:
  - match: ask
    turns: [{ ask: { question: q, choices: { a: [{ result: { ok: true } }] } } }]
  - match: 'go (?<n>\\d)'
    times: 2
    turns: [{ result: { n: '{{n}}' } }]
`;

/**
 * Each way a --resume of a finished session can end. The session `s1` is a real `go 1` session,
 * so it holds use `1.0`, and the `go` entry has its next use free. A failed start keeps the old
 * record and the one use; only the resume that answers replaces the record and spends `1.1`.
 */
const FINISHED_CASES = [
  { name: 'a new prompt that is a headless ask', input: 'ask', args: [], status: 2 },
  { name: 'no terminal for --interactive', input: 'go 2', args: ['--interactive'], setsid: true, status: 1 },
  {
    name: 'a record that cannot be replaced',
    input: 'go 2',
    args: [],
    prepare: (state) => chmodSync(join(state.dir, 'sessions'), 0o500),
    status: 1,
  },
  { name: 'a new prompt that no entry matches', input: 'nothing', args: [], status: 1 },
  {
    name: 'a new prompt that an entry answers',
    input: 'go 2',
    args: [],
    status: 0,
    uses: ['1.0', '1.1'],
    record: { entry: 1, vars: { n: '2' }, done: ['0'], answers: {}, result: { n: '2' } },
  },
];

for (const { name, input, args, setsid, prepare, status, uses, record } of FINISHED_CASES) {
  test(`finished_resume_failed_start_preserves_record_and_use: ${name}`, () => {
    const script = writeScript(FINISHED);
    const env = { PATH: process.env.PATH, REPLAY_SCRIPT: script, REPLAY_STATE: tempDir() };
    const state = scriptState(realpathSync(script), env);
    const first = replay(['--session-id', 's1'], { env, input: 'go 1' });
    assert.equal(first.status, 0, first.stderr);
    const before = state.readSession('s1');
    prepare?.(state);
    const resume = [...args, '--resume', 's1'];
    const done = start(resume, { env, input, setsid });
    assert.equal(done.status, status, done.stderr);
    assert.deepEqual(readdirSync(join(state.dir, 'uses')).sort(), uses ?? ['1.0'], done.stderr);
    assert.deepEqual(state.readSession('s1'), record ?? before);
  });
}
