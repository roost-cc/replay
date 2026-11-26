import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { runTurns, SessionError } from '../src/session.js';
import { tempDir } from './helpers.js';

const vars = { who: 'a & b', script_dir: '/scripts' };

test('runTurns prints each say, rendered, and stops at the result', async () => {
  const say = new PassThrough();
  const outcome = await runTurns([{ say: 'hi {{who}}' }, { result: { from: '{{script_dir}}' } }, { say: 'never' }], {
    vars,
    say,
  });
  assert.deepEqual(outcome, { result: { from: '/scripts' } });
  assert.equal(say.read().toString(), 'hi a & b\n');
});

test('runTurns returns no result when the turns run out', async () => {
  assert.deepEqual(await runTurns([{ say: 'x' }], { vars, say: new PassThrough() }), {});
});

test('runTurns renders write and run, and run checks expect', async () => {
  const ctx = {
    vars: { ...vars, who: 'S-7' },
    say: new PassThrough(),
    cwd: tempDir(),
    env: { PATH: process.env.PATH },
  };
  const outcome = await runTurns(
    [
      { write: { path: '{{who}}/a.txt', content: 'id {{who}}\n' } },
      { run: ['sh', '-c', 'test "$(cat S-7/a.txt)" = "id S-7" && exit 3', '{{who}}'], expect: 3 },
      { result: {} },
    ],
    ctx,
  );
  assert.deepEqual(outcome, { result: {} });
  await assert.rejects(runTurns([{ run: ['sh', '-c', 'exit 3'] }], ctx), SessionError);
});

test('a turn kind that is not built yet fails the session', async () => {
  await assert.rejects(
    runTurns([{ ask: { question: 'q', choices: { a: [{ say: 'x' }] } } }], { vars, say: new PassThrough() }),
    SessionError,
  );
});

test('an exit turn ends the session with its code, and a resume goes on after it', async () => {
  const turns = [{ say: 'one' }, { exit: 3 }, { say: 'two' }, { result: { id: '{{who}}' } }];
  const record = { entry: 0, vars: {}, done: [], answers: {} };
  /** @type {object[]} */
  const saved = [];
  const ctx = { vars, record, save: (r) => saved.push(structuredClone(r)) };

  const first = new PassThrough();
  assert.deepEqual(await runTurns(turns, { ...ctx, say: first }), { exit: 3 });
  assert.equal(first.read().toString(), 'one\n');
  // The runner saves the record after each turn, and records the exit turn as finished.
  assert.deepEqual(
    saved.map((r) => r.done),
    [['0'], ['0', '1']],
  );

  const resumed = new PassThrough();
  assert.deepEqual(await runTurns(turns, { ...ctx, say: resumed }), { result: { id: 'a & b' } });
  assert.equal(resumed.read().toString(), 'two\n');
  assert.deepEqual(saved.at(-1), { ...record, done: ['0', '1', '2', '3'], result: { id: 'a & b' } });
});

test('a turn that fails is not recorded as finished', async () => {
  const record = { entry: 0, vars: {}, done: [], answers: {} };
  const ctx = { vars, say: new PassThrough(), cwd: tempDir(), env: { PATH: process.env.PATH }, record, save: () => {} };
  await assert.rejects(runTurns([{ say: 'x' }, { run: ['sh', '-c', 'exit 1'] }], ctx), SessionError);
  assert.deepEqual(record.done, ['0']);
});
