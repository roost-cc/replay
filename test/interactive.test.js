import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { terminal } from '../src/interactive.js';
import { SessionError } from '../src/session.js';

test('ask prints the question and its choices, and asks again until the answer is a choice', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  let printed = '';
  output.on('data', (chunk) => (printed += chunk));
  const term = terminal(input, output);
  input.write('maybe\n  no \n');
  assert.equal(await term.ask('Go?', ['yes', 'no']), 'no');
  assert.equal(printed, 'Go? [yes/no] Answer one of: yes, no ');
  // say prints to the same output.
  assert.equal(term.say, output);
  term.close();
});

test('ask reads one answer per question', async () => {
  const input = new PassThrough();
  const term = terminal(input, new PassThrough());
  input.write('a\nb\n');
  assert.equal(await term.ask('q1', ['a', 'b']), 'a');
  assert.equal(await term.ask('q2', ['a', 'b']), 'b');
  term.close();
});

test('ask fails the session when the terminal closes before an answer', async () => {
  const input = new PassThrough();
  const term = terminal(input, new PassThrough());
  input.end('nope\n');
  await assert.rejects(term.ask('q', ['a']), SessionError);
});
