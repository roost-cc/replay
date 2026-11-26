import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { runTurns, SessionError } from '../src/session.js';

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

test('a turn kind that is not built yet fails the session', async () => {
  await assert.rejects(runTurns([{ exit: 3 }], { vars, say: new PassThrough() }), SessionError);
});
