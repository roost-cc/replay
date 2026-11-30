import assert from 'node:assert/strict';
import { chmodSync, existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { scriptState } from '../src/state.js';
import { assertFsMessage, replay, tempDir, writeScript } from './helpers.js';

const TWO = `entries:
  - match: 'implement (?<id>S-\\d+)'
    turns:
      - say: 'first {{id}} & co'
      - result: { entry: first, id: '{{id}}', dir: '{{script_dir}}' }
  - match: 'implement (?<id>S-\\d+)'
    turns: [{ result: { entry: second, id: '{{id}}' } }]
`;

/** A script and a fresh state directory, and a run of replay with both. */
function scenario(text) {
  const script = writeScript(text);
  const env = { REPLAY_SCRIPT: script, REPLAY_STATE: tempDir() };
  return { script, env, run: (input, args = []) => replay(args, { env, input }) };
}

test('two prompts that match one pattern get the first and the second entry', () => {
  const { script, run } = scenario(TWO);
  const first = run('implement S-7\nmore text');
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(JSON.parse(first.stdout), {
    entry: 'first',
    id: 'S-7',
    dir: dirname(realpathSync(script)),
  });
  assert.equal(first.stderr, 'first S-7 & co\n');
  assert.deepEqual(JSON.parse(run('implement S-8').stdout), { entry: 'second', id: 'S-8' });
});

test('a prompt that no unused entry matches exits 1 and names its first line', () => {
  const { run } = scenario(TWO);
  run('implement S-1');
  run('implement S-2');
  const third = run('implement S-3\nsecond line');
  assert.equal(third.status, 1);
  assert.equal(third.stdout, '');
  assert.equal(third.stderr, 'replay: no entry matches the prompt: implement S-3\n');
  assert.equal(run('something else').status, 1);
});

test('an entry with times: 2 answers both prompts', () => {
  const { run } = scenario("entries:\n  - match: a\n    times: 2\n    turns: [{ result: { n: '1' } }]\n");
  assert.equal(run('a').status, 0);
  assert.equal(run('a').status, 0);
  assert.equal(run('a').status, 1);
});

test('replay reset removes the state, and the first entry answers again', () => {
  const { env, run } = scenario(TWO);
  run('implement S-1');
  run('implement S-2');
  const reset = replay(['reset'], { env });
  assert.equal(reset.status, 0, reset.stderr);
  assert.equal(JSON.parse(run('implement S-3').stdout).entry, 'first');
});

test('REPLAY_STATE moves the state directory, and XDG_STATE_HOME is the fallback', () => {
  const script = writeScript(TWO);
  const xdg = tempDir();
  const answer = (env) =>
    JSON.parse(replay([], { env: { REPLAY_SCRIPT: script, ...env }, input: 'implement S-1' }).stdout);
  assert.equal(answer({ XDG_STATE_HOME: xdg }).entry, 'first');
  assert.equal(answer({ XDG_STATE_HOME: xdg }).entry, 'second');
  // A new REPLAY_STATE is a fresh state directory, beside the XDG one.
  assert.equal(answer({ XDG_STATE_HOME: xdg, REPLAY_STATE: tempDir() }).entry, 'first');
});

test('--result writes the result to a file, and --schema checks it', () => {
  const { run } = scenario(TWO);
  const dir = tempDir();
  const schema = join(dir, 'result.schema.json');
  writeFileSync(
    schema,
    JSON.stringify({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      required: ['entry'],
      properties: { entry: { const: 'first' } },
    }),
  );
  const file = join(dir, 'result.json');
  const ok = run('implement S-1', ['--schema', schema, '--result', file]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, '');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).entry, 'first');

  const failing = run('implement S-2', ['--schema', schema]);
  assert.equal(failing.status, 1);
  assert.equal(failing.stdout, '');
  assert.match(failing.stderr, /the result fails its schema:\n {2}\/entry: must be equal to constant/);
});

/**
 * The `--result` and `reset` steps whose file system call fails: the arguments of the run, how
 * the state directory is made not writable before it, and the code that the failure names.
 */
const CLI_FS_FAILURES = {
  '--result into a directory that does not exist': [['--result', '/nonexistent/x.json'], () => {}, 'ENOENT'],
  '--result onto a directory': [['--result', tempDir()], () => {}, 'EISDIR'],
  'reset of a state directory that cannot be removed': [
    ['reset'],
    (env) => chmodSync(env.REPLAY_STATE, 0o500),
    'EACCES',
  ],
};

for (const [name, [args, prepare, code]] of Object.entries(CLI_FS_FAILURES)) {
  test(`fs-failure-is-a-replay-message: ${name}`, () => {
    const { env, run } = scenario('entries:\n  - match: a\n    times: 2\n    turns: [{ result: {} }]\n');
    assert.equal(run('a').status, 0); // the state directory exists
    prepare(env);
    assertFsMessage(run('a', args), code);
  });
}

test('a --schema file that cannot be read exits 2 before any turn runs', () => {
  const { run } = scenario(TWO);
  const bad = run('implement S-1', ['--schema', '/nonexistent/schema.json']);
  assert.equal(bad.status, 2);
  assert.equal(bad.stderr.includes('first S-1'), false);
  assert.equal(JSON.parse(run('implement S-1').stdout).entry, 'first');
});

test('an entry with no result turn exits 1', () => {
  const { run } = scenario('entries:\n  - match: a\n    turns: [{ say: hello }]\n');
  const none = run('a');
  assert.equal(none.status, 1);
  assert.equal(none.stdout, '');
  assert.equal(none.stderr, 'hello\nreplay: entry 0 ended with no result\n');
});

test('a headless run of an entry that holds an ask, also inside a branch, exits 2 before its first turn', () => {
  for (const ask of [
    '{ ask: { question: q, choices: { a: [{ result: {} }] } } }',
    '{ ask: { question: q, choices: { a: [{ ask: { question: r, choices: { b: [{ result: {} }] } } }] } } }',
  ]) {
    const headless = scenario(`entries:\n  - match: a\n    turns: [{ say: hello }, ${ask}]\n`).run('a');
    assert.equal(headless.status, 2);
    assert.equal(headless.stdout, '');
    assert.equal(headless.stderr.includes('hello'), false);
    assert.match(headless.stderr, /\/entries\/0\/turns\/1\/ask: an ask needs an interactive session/);
  }
});

test('--resume of a finished session answers the new prompt from the next entry that matches', () => {
  const { script, env, run } = scenario(TWO);
  const first = run('implement S-7', ['--session-id', 's1']);
  assert.equal(first.status, 0, first.stderr);
  const again = run('implement S-8', ['--resume', 's1']);
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(JSON.parse(again.stdout), { entry: 'second', id: 'S-8' });
  assert.equal(again.stderr, ''); // the first entry's say turn did not run again
  // The record now names the second entry and has its result, so a later resume answers a new prompt.
  const record = scriptState(realpathSync(script), env).readSession('s1');
  assert.deepEqual(record, {
    entry: 1,
    vars: { id: 'S-8' },
    done: ['0'],
    answers: {},
    result: { entry: 'second', id: 'S-8' },
  });
});

test('a --resume of the new entry that a finished session answered with goes on after its exit', () => {
  const { run } = scenario(
    "entries:\n  - match: one\n    turns: [{ result: { n: 1 } }]\n  - match: two\n    turns: [{ say: 'before' }, { exit: 3 }, { say: 'after' }, { result: { n: 2 } }]\n",
  );
  assert.equal(run('one', ['--session-id', 's1']).status, 0);
  const stopped = run('two', ['--resume', 's1']);
  assert.equal(stopped.status, 3, stopped.stderr);
  assert.equal(stopped.stderr, 'before\n');
  // The new record has no result, so this resume follows rule 4: stdin is ignored.
  const resumed = run('ignored', ['--resume', 's1']);
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.equal(resumed.stderr, 'after\n');
  assert.deepEqual(JSON.parse(resumed.stdout), { n: 2 });
});

test('--resume of a finished session with a prompt that no entry matches exits 1 and keeps the record', () => {
  const { script, env, run } = scenario(TWO);
  assert.equal(run('implement S-7', ['--session-id', 's1']).status, 0);
  const state = scriptState(realpathSync(script), env);
  const before = state.readSession('s1');
  const none = run('something else', ['--resume', 's1']);
  assert.equal(none.status, 1);
  assert.equal(none.stdout, '');
  assert.equal(none.stderr, 'replay: no entry matches the prompt: something else\n');
  assert.deepEqual(state.readSession('s1'), before);
  assert.deepEqual(readdirSync(join(state.dir, 'uses')), ['0.0']); // the first session's use only
});

test('--resume of an unknown id exits 1', () => {
  const { run } = scenario(TWO);
  const unknown = run('implement S-7', ['--resume', 'nope']);
  assert.equal(unknown.status, 1);
  assert.equal(unknown.stderr, 'replay: no session with the id nope\n');
  assert.equal(JSON.parse(run('implement S-7').stdout).entry, 'first'); // it claimed no use
});

test('without --session-id, replay writes no session record', () => {
  const { script, env, run } = scenario(TWO);
  assert.equal(run('implement S-7').status, 0);
  const { dir } = scriptState(realpathSync(script), env);
  assert.equal(existsSync(join(dir, 'uses')), true);
  assert.equal(existsSync(join(dir, 'sessions')), false);
});

test('a session id that is not a plain file name exits 2', () => {
  const { run } = scenario(TWO);
  for (const id of ['../x', 'a/b', '.hidden', '']) {
    const bad = run('implement S-7', ['--session-id', id]);
    assert.equal(bad.status, 2, id);
    assert.match(bad.stderr, /bad session id/, id);
  }
});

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
