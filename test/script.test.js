import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { loadScript, ScriptError, scriptPath } from '../src/script.js';
import { README_ASSETS, README_EXAMPLE, writeScript } from './helpers.js';

test('loadScript loads the README example with its real path and script_dir', () => {
  const file = writeScript(README_EXAMPLE, README_ASSETS);
  const script = loadScript(file);
  assert.equal(script.path, realpathSync(file));
  assert.equal(script.script_dir, dirname(realpathSync(file)));
  assert.equal(script.entries.length, 1);
  assert.equal(script.capacity.available, false);
});

test('loadScript refuses a missing file', () => {
  assert.throws(() => loadScript('/nonexistent/script.yaml'), {
    name: 'Error',
    message: '/nonexistent/script.yaml: script not found',
  });
});

test('loadScript refuses YAML that does not parse', () => {
  assert.throws(() => loadScript(writeScript('entries: [')), ScriptError);
});

test('loadScript refuses a script that fails its schema, with the error path', () => {
  assert.throws(
    () => loadScript(writeScript('entries:\n  - match: x\n    turns: [{ say: a, exit: 0 }]\n')),
    (error) =>
      error instanceof ScriptError && error.message.includes('/entries/0/turns/0: must match exactly one schema'),
  );
});

test('loadScript refuses a match that is not a regular expression', () => {
  assert.throws(
    () => loadScript(writeScript("entries:\n  - match: '('\n    turns: [{ say: a }]\n")),
    (error) => error instanceof ScriptError && error.message.includes('/entries/0/match:'),
  );
});

test('loadScript refuses a string that Mustache cannot parse, also in an ask question and branch', () => {
  for (const [turns, path] of [
    ["[{ write: { path: a, content: x } }, { say: 'hi {{id' }]", '/entries/0/turns/1:'],
    ["[{ ask: { question: '{{q', choices: { a: [{ say: s }] } } }]", '/entries/0/turns/0:'],
    ["[{ ask: { question: q, choices: { a: [{ run: [echo, '{{#x}}'] }] } } }]", '/entries/0/turns/0/ask/choices/a/0:'],
  ]) {
    assert.throws(
      () => loadScript(writeScript(`entries:\n  - match: x\n    turns: ${turns}\n`)),
      (error) => error instanceof ScriptError && error.message.includes(path),
      turns,
    );
  }
});

test('loadScript refuses a write.from asset that does not exist, also inside an ask branch', () => {
  const missing = writeScript(
    'entries:\n  - match: x\n    turns:\n' +
      '      - ask: { question: q, choices: { a: [{ write: { path: p, from: gone.txt } }] } }\n',
  );
  assert.throws(
    () => loadScript(missing),
    (error) =>
      error instanceof ScriptError &&
      error.message.includes('/entries/0/turns/0/ask/choices/a/0/write/from') &&
      error.message.includes(join(dirname(realpathSync(missing)), 'gone.txt')),
  );
});

test('scriptPath prefers --script, falls back to REPLAY_SCRIPT, and refuses neither', () => {
  assert.equal(scriptPath('a.yaml', { REPLAY_SCRIPT: 'b.yaml' }), 'a.yaml');
  assert.equal(scriptPath(undefined, { REPLAY_SCRIPT: 'b.yaml' }), 'b.yaml');
  assert.throws(() => scriptPath(undefined, {}), {
    name: 'Error',
    message: 'REPLAY_SCRIPT is not set',
  });
});
