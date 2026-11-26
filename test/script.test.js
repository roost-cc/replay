import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { assetFile, loadScript, ScriptError, scriptPath } from '../src/script.js';
import { README_ASSETS, README_EXAMPLE, replay, tempDir, writeScript } from './helpers.js';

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

/**
 * The `write.from` values that name no regular file inside the script's directory, each made
 * from the script's directory and a directory outside it that holds `secret.txt`.
 */
const BAD_ASSETS = {
  'a relative path that goes out': (dir, outside) => relative(dir, join(outside, 'secret.txt')),
  'an absolute path inside the script directory': (dir) => {
    writeFileSync(join(dir, 'in.txt'), 'in\n');
    return join(dir, 'in.txt');
  },
  'a symbolic link that points out': (dir, outside) => {
    symlinkSync(join(outside, 'secret.txt'), join(dir, 'link.txt'));
    return 'link.txt';
  },
  'a directory': (dir) => {
    mkdirSync(join(dir, 'folder'));
    return 'folder';
  },
  'a path through a regular file': (dir) => {
    writeFileSync(join(dir, 'file.txt'), 'file\n');
    return 'file.txt/a.txt';
  },
};

for (const [name, make] of Object.entries(BAD_ASSETS)) {
  for (const [where, turn] of [
    ['a top-level turn', (from) => `{ write: { path: b.txt, from: '${from}' } }`],
    [
      'an ask branch',
      (from) => `{ ask: { question: q, choices: { a: [{ write: { path: b.txt, from: '${from}' } }] } } }`,
    ],
  ]) {
    test(`loadScript-rejects-invalid-asset-shapes-before-effects: ${name}, in ${where}`, () => {
      const file = writeScript('');
      const outside = tempDir();
      writeFileSync(join(outside, 'secret.txt'), 'secret\n');
      const from = make(dirname(file), outside);
      writeFileSync(
        file,
        `entries:\n  - match: x\n    turns:\n      - write: { path: a.txt, content: a }\n      - ${turn(from)}\n`,
      );
      assert.throws(
        () => loadScript(file),
        (error) => error instanceof ScriptError && error.message.includes('/write/from:'),
      );
      // The asset is checked again as it is copied, for a `from` that a match variable renders.
      assert.throws(() => assetFile(dirname(file), from), ScriptError);
      const cwd = tempDir();
      const done = replay(['--interactive', '--script', file], { env: { REPLAY_STATE: tempDir() }, input: 'x', cwd });
      assert.equal(done.status, 2, done.stderr);
      assert.deepEqual(readdirSync(cwd), []);
    });
  }
}

for (const [prompt, status, copied] of [
  ['b', 0, 'asset b\n'], // the rendered asset exists
  ['gone', 2, undefined], // the rendered asset does not exist
  ['../out', 2, undefined], // the rendered path leaves the script's directory
]) {
  test(`write-from-renders-a-match-variable: the prompt ${prompt} exits ${status}`, () => {
    const file = writeScript(
      "entries:\n  - match: '^(?<id>.+)$'\n    turns:\n      - write: { path: a.txt, from: '{{id}}.js' }\n      - result: {}\n",
      { 'b.js': 'asset b\n' },
    );
    loadScript(file); // the load does not check a `from` with a match variable
    const cwd = tempDir();
    const done = replay(['--script', file], { env: { REPLAY_STATE: tempDir() }, input: prompt, cwd });
    assert.equal(done.status, status, done.stderr);
    if (copied === undefined) assert.deepEqual(readdirSync(cwd), []);
    else assert.equal(readFileSync(join(cwd, 'a.txt'), 'utf8'), copied);
  });
}

test('scriptPath prefers --script, falls back to REPLAY_SCRIPT, and refuses neither', () => {
  assert.equal(scriptPath('a.yaml', { REPLAY_SCRIPT: 'b.yaml' }), 'a.yaml');
  assert.equal(scriptPath(undefined, { REPLAY_SCRIPT: 'b.yaml' }), 'b.yaml');
  assert.throws(() => scriptPath(undefined, {}), {
    name: 'Error',
    message: 'REPLAY_SCRIPT is not set',
  });
});
