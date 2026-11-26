// Sessions and resume (F-147 D8): a session stopped by an `exit` turn or by a kill continues on
// `--resume` and carries out no finished effect a second time.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { replay, replayAsync, startReplay, tempDir, writeScript } from './helpers.js';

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
  // The record is the winner's: a resume writes the winner's result.
  const resumed = replay(['--resume', 's1'], { env });
  assert.equal(resumed.stdout, won[0].stdout);
});

test('concurrent_session_id_cannot_replace_live_record: the id of a finished session', () => {
  const { run } = scenario(BY_NAME);
  assert.equal(run('go alice', ['--session-id', 's1']).status, 0);
  const again = run('go bob', ['--session-id', 's1']);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /a session with the id s1 exists/);
  assert.deepEqual(JSON.parse(run('', ['--resume', 's1']).stdout), { who: 'alice' });
});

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
