// Sessions and resume (F-147 D8): a session stopped by an `exit` turn or by a kill continues on
// `--resume` and carries out no finished effect a second time.

import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { scriptState } from '../src/state.js';
import { assertFsMessage, replay, replayAsync, startReplay, tempDir, writeScript } from './helpers.js';

/** A script, a fresh state directory and a working directory, and a run of replay in them. */
function scenario(text) {
  const env = { REPLAY_SCRIPT: writeScript(text), REPLAY_STATE: tempDir() };
  const cwd = tempDir();
  return { env, cwd, run: (input, args) => replay(args, { env, input, cwd }) };
}

const EXIT = `entries:
  - match: 'implement (?<id>S-\\d+)'
    turns:
      - write: { path: a.txt, content: "a {{id}}\\n" }
      - run: [sh, -c, 'echo before >> log.txt']
      - exit: 3
      - run: [sh, -c, 'echo after >> log.txt']
      - result: { id: '{{id}}' }
  - match: 'implement (?<id>S-\\d+)'
    turns: [{ result: { entry: second, id: '{{id}}' } }]
`;

test('a session stopped by exit: 3 resumes from the next turn and repeats no effect', () => {
  const { cwd, run } = scenario(EXIT);
  const read = (file) => readFileSync(join(cwd, file), 'utf8');

  const stopped = run('implement S-7', ['--session-id', 's1']);
  assert.equal(stopped.status, 3, stopped.stderr);
  assert.equal(stopped.stdout, '');
  assert.equal(read('a.txt'), 'a S-7\n');
  assert.equal(read('log.txt'), 'before\n');

  // A change to a.txt stays: the write does not run again.
  writeFileSync(join(cwd, 'a.txt'), 'changed\n');
  // The prompt on stdin matches no entry; a resume does not read it.
  const resumed = run('a prompt that no entry matches', ['--resume', 's1']);
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.deepEqual(JSON.parse(resumed.stdout), { id: 'S-7' });
  assert.equal(read('a.txt'), 'changed\n');
  assert.equal(read('log.txt'), 'before\nafter\n');

  // The resume claimed no use: the next prompt gets the second entry.
  assert.deepEqual(JSON.parse(run('implement S-8', []).stdout), { entry: 'second', id: 'S-8' });
});

const BY_NAME = `entries:
  - match: 'go (?<who>\\w+)'
    times: 3
    turns: [{ result: { who: '{{who}}' } }]
`;

test('concurrent_session_id_cannot_replace_live_record: two starts at once', async () => {
  const { env } = scenario(BY_NAME);
  const runs = await Promise.all(
    ['alice', 'bob'].map((who) => replayAsync(['--session-id', 's1'], { env, input: `go ${who}` })),
  );
  const won = runs.filter((done) => done.status === 0);
  assert.equal(won.length, 1, runs.map((done) => done.stderr).join('\n'));
  assert.match(runs.find((done) => done.status !== 0).stderr, /a session with the id s1 exists/);
  // The record is the winner's.
  const { result } = scriptState(realpathSync(env.REPLAY_SCRIPT), env).readSession('s1');
  assert.deepEqual(result, JSON.parse(won[0].stdout));
});

test('concurrent_session_id_cannot_replace_live_record: the id of a finished session', () => {
  const { env, run } = scenario(BY_NAME);
  assert.equal(run('go alice', ['--session-id', 's1']).status, 0);
  const again = run('go bob', ['--session-id', 's1']);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /a session with the id s1 exists/);
  const { result } = scriptState(realpathSync(env.REPLAY_SCRIPT), env).readSession('s1');
  assert.deepEqual(result, { who: 'alice' });
});

/**
 * The state steps whose file system call fails, each with how it makes a directory of the state
 * not writable: `env` is the run's environment, and `dir` the script's state directory.
 */
const STATE_FAILURES = {
  'the state root, as the uses directory is made': (env) => chmodSync(env.REPLAY_STATE, 0o500),
  'the uses directory, as a use is claimed': (_env, dir) => notWritable(dir, 'uses'),
  'the sessions directory, as the first record is created': (_env, dir) => notWritable(dir, 'sessions'),
  // The entry's first turn makes it not writable, so the record after that turn fails.
  'the sessions directory, as the record after a turn is written': () => {},
};

/**
 * Make the directory `dir/name`, which replay cannot write in.
 *
 * @param {string} dir
 * @param {string} name
 */
function notWritable(dir, name) {
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(dir, name), { mode: 0o500 });
}

for (const [name, prepare] of Object.entries(STATE_FAILURES)) {
  test(`fs-failure-is-a-replay-message: state, ${name}`, () => {
    const env = { REPLAY_SCRIPT: writeScript(''), REPLAY_STATE: tempDir() };
    const { dir } = scriptState(realpathSync(env.REPLAY_SCRIPT), env);
    writeFileSync(
      env.REPLAY_SCRIPT,
      `entries:\n  - match: x\n    turns: [{ run: [chmod, '500', '${join(dir, 'sessions')}'] }, { result: {} }]\n`,
    );
    prepare(env, dir);
    assertFsMessage(replay(['--session-id', 's1'], { env, input: 'x', cwd: tempDir() }), 'EACCES');
  });
}

test('a turn that was running when replay was killed runs again on --resume', async () => {
  // The command logs each start and its pid. It waits until the test creates `go`.
  const { env, cwd, run } = scenario(`entries:
  - match: go
    turns:
      - run: [sh, -c, 'echo started >> log.txt']
      - run: [sh, -c, 'echo $$ > pid; echo waiting >> log.txt; test -e go || exec sleep 30']
      - result: { ok: true }
`);
  const child = startReplay(['--session-id', 'k1'], { env, input: 'go', cwd });
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve(signal)));
  const log = join(cwd, 'log.txt');
  while (!(existsSync(log) && readFileSync(log, 'utf8').includes('waiting'))) await sleep(20);
  child.kill('SIGKILL');
  assert.equal(await exited, 'SIGKILL');
  // The kill leaves the command's own process running: end it, and let the next run through.
  process.kill(Number(readFileSync(join(cwd, 'pid'), 'utf8')), 'SIGKILL');
  writeFileSync(join(cwd, 'go'), '');

  const resumed = run('', ['--resume', 'k1']);
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.deepEqual(JSON.parse(resumed.stdout), { ok: true });
  assert.equal(readFileSync(log, 'utf8'), 'started\nwaiting\nwaiting\n');
});

const RECORDED = `entries:
  - match: go
    turns:
      - write: { path: a.txt, content: a }
      - ask: { question: q, choices: { yes: [{ say: s }] } }
      - result: { ok: true }
`;

/** A record that fits RECORDED, with `change` laid over it. */
const record = (change) => JSON.stringify({ entry: 0, vars: {}, done: ['0'], answers: {}, ...change });

/**
 * The records that `--resume` must refuse, as the text of the record file, or null for a record
 * file that cannot be read. Each exits 1 with a message and no stack trace, and runs no turn.
 */
const MALFORMED = {
  'invalid JSON': '{',
  'not an object': '[]',
  'an entry out of range': record({ entry: 1 }),
  'an entry that is not a whole number': record({ entry: '0' }),
  'a negative entry': record({ entry: -1 }),
  'no done': record({ done: undefined }),
  'no answers': record({ answers: undefined }),
  'no vars': record({ vars: undefined }),
  'a done that is not a list': record({ done: '0' }),
  'a var that is not a string': record({ vars: { id: 7 } }),
  'a result that is not an object': record({ result: 'ok' }),
  'an unknown field': record({ extra: 1 }),
  'a finished turn that the entry has not': record({ done: ['9'] }),
  'a finished turn in a branch that the ask has not': record({ done: ['1/no/0'] }),
  'an answer that is not a choice': record({ answers: { 1: 'no' } }),
  'an answer at a turn that is not an ask': record({ answers: { 0: 'yes' } }),
  'an answer that is not a string': record({ answers: { 1: true } }),
  'a record that cannot be read': null,
};

/** The sessions directory of a scenario's script, created. */
function sessionsDir(env) {
  const sessions = join(scriptState(realpathSync(env.REPLAY_SCRIPT), env).dir, 'sessions');
  mkdirSync(sessions, { recursive: true });
  return sessions;
}

for (const [name, text] of Object.entries(MALFORMED)) {
  test(`read_session_rejects_malformed_record: ${name}`, () => {
    const { env, cwd, run } = scenario(RECORDED);
    const sessions = sessionsDir(env);
    // A directory in place of the record file makes the read fail with EISDIR.
    if (text === null) mkdirSync(join(sessions, 's1.json'));
    else writeFileSync(join(sessions, 's1.json'), text);
    const done = run('', ['--resume', 's1', '--interactive']);
    assert.equal(done.status, 1, done.stderr);
    assert.match(done.stderr, /^replay: session s1: (bad record|cannot read its record)/);
    assert.doesNotMatch(done.stderr, /\n\s+at /);
    assert.deepEqual(readdirSync(cwd), []);
  });
}

test('read_session_rejects_malformed_record: a record that fits the script resumes', () => {
  const { env, cwd, run } = scenario(
    RECORDED.replace('ask: { question: q, choices: { yes: [{ say: s }] } }', 'say: s'),
  );
  writeFileSync(join(sessionsDir(env), 's1.json'), record({ vars: { id: 'S-1' } }));
  const done = run('', ['--resume', 's1']);
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(readdirSync(cwd), []);
});
