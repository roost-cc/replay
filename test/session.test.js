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

/**
 * A context whose `ask` gives the answers in order and notes each question it was asked.
 *
 * @param {string[]} answers
 * @param {object} [more] more of the context
 */
function asking(answers, more = {}) {
  /** @type {string[]} */
  const asked = [];
  const say = new PassThrough();
  let text = '';
  say.on('data', (chunk) => (text += chunk));
  const ctx = {
    vars,
    say,
    ask: async (question, choices) => {
      asked.push(`${question} [${choices.join('/')}]`);
      return answers.shift();
    },
    ...more,
  };
  return { ctx, asked, said: () => text };
}

test('an ask runs the branch of the answer, renders its question, and stops at its result', async () => {
  const { ctx, asked, said } = asking(['yes']);
  const turns = [
    {
      ask: { question: 'Go {{who}}?', choices: { yes: [{ say: 'y {{who}}' }, { result: { a: '{{who}}' } }], no: [] } },
    },
    { say: 'never' },
  ];
  assert.deepEqual(await runTurns(turns, ctx), { result: { a: 'a & b' } });
  assert.deepEqual(asked, ['Go a & b? [yes/no]']);
  assert.equal(said(), 'y a & b\n');
});

test('a branch with no result goes on after the ask, and a nested ask works', async () => {
  const { ctx, asked, said } = asking(['change', 'b']);
  const turns = [
    {
      ask: {
        question: 'q1',
        choices: {
          yes: [{ result: { a: 1 } }],
          change: [{ say: 'changing' }, { ask: { question: 'q2', choices: { a: [{ say: 'a' }], b: [{ say: 'b' }] } } }],
        },
      },
    },
    { say: 'after' },
    { result: { done: true } },
  ];
  assert.deepEqual(await runTurns(turns, ctx), { result: { done: true } });
  assert.deepEqual(asked, ['q1 [yes/change]', 'q2 [a/b]']);
  assert.equal(said(), 'changing\nb\nafter\n');
});

test('an exit inside a branch resumes in the branch, with the recorded answer', async () => {
  const turns = [
    { say: 'one' },
    { ask: { question: 'q', choices: { go: [{ say: 'in' }, { exit: 3 }, { say: 'rest' }], stop: [] } } },
    { result: { ok: true } },
  ];
  const record = { entry: 0, vars: {}, done: [], answers: {} };
  const first = asking(['go'], { record, save: () => {} });
  assert.deepEqual(await runTurns(turns, first.ctx), { exit: 3 });
  assert.equal(first.said(), 'one\nin\n');
  assert.deepEqual(record.answers, { 1: 'go' });
  // The ask is not finished: its branch stopped at the exit.
  assert.deepEqual(record.done, ['0', '1/go/0', '1/go/1']);

  const second = asking([], { record, save: () => {} });
  assert.deepEqual(await runTurns(turns, second.ctx), { result: { ok: true } });
  assert.deepEqual(second.asked, []);
  assert.equal(second.said(), 'rest\n');
  assert.deepEqual(record.done, ['0', '1/go/0', '1/go/1', '1/go/2', '1', '2']);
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
