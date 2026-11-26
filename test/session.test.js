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
  await assert.rejects(runTurns([{ exit: 3 }], { vars, say: new PassThrough() }), SessionError);
});
