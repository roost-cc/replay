import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeResult } from '../src/result.js';
import { scriptState } from '../src/state.js';
import { tempDir } from './helpers.js';

const STATE = new URL('../src/state.js', import.meta.url).href;
const RESULT = new URL('../src/result.js', import.meta.url).href;

/**
 * The two callers of replaceFile(): the result file and a session record. `target` is the file
 * that a caller replaces under the directory `dir`, and `code` is a module that replaces it with
 * the text `text`.
 */
const CALLERS = {
  result: {
    target: (dir) => join(dir, 'out.json'),
    code: `const { writeResult } = await import(${JSON.stringify(RESULT)});
      writeResult({ text }, { file: dir + '/out.json', stdout: process.stdout });`,
    write: (dir, text) => writeResult({ text }, { file: join(dir, 'out.json'), stdout: process.stdout }),
  },
  'session record': {
    target: (dir) => join(scriptState('/script.yaml', { REPLAY_STATE: dir }).dir, 'sessions', 's1.json'),
    code: `const { scriptState } = await import(${JSON.stringify(STATE)});
      scriptState('/script.yaml', { REPLAY_STATE: dir }).writeSession('s1', { text });`,
    write: (dir, text) => scriptState('/script.yaml', { REPLAY_STATE: dir }).writeSession('s1', { text }),
  },
};

/** Every file under `dir`, at any depth. */
function files(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
}

/**
 * Runs the module `code` in a node child that may write 1 KiB of a file (`ulimit -f 1`); the next
 * write fails with EFBIG. The child writes no V8 coverage: the file-size limit would cut its
 * coverage file and fail a coverage run. The shell line unsets NODE_V8_COVERAGE, because spawn
 * puts the variable back into an env that lacks it.
 */
function runCutOff(code) {
  const shell = `unset NODE_V8_COVERAGE; trap '' XFSZ; ulimit -f 1; exec "$0" --input-type=module -e "$1"`;
  return spawnSync('sh', ['-c', shell, process.execPath, code], { encoding: 'utf8' });
}

test('concurrent_session_id_cannot_replace_live_record: createSession refuses an id that has a record', () => {
  const dir = tempDir();
  const state = scriptState('/script.yaml', { REPLAY_STATE: dir });
  const record = (entry) => ({ entry, vars: {}, done: [], answers: {} });
  assert.equal(state.createSession('s1', record(0)), true);
  assert.equal(state.createSession('s1', record(1)), false);
  assert.deepEqual(state.readSession('s1'), record(0));
  assert.deepEqual(files(dir), ['s1.json']);
});

test('createFile removes its temporary file when the write is cut off part way', () => {
  const dir = tempDir();
  const code = `const { createFile } = await import(${JSON.stringify(new URL('../src/files.js', import.meta.url).href)});
    try { createFile(${JSON.stringify(join(dir, 'a.json'))}, 'x'.repeat(1 << 20)); } catch (error) { console.log(error.code); }`;
  const done = runCutOff(code);
  assert.equal(done.stdout.trim(), 'EFBIG', done.stderr);
  assert.deepEqual(files(dir), []);
});

for (const [name, caller] of Object.entries(CALLERS)) {
  test(`replace_file_cleans_temp_on_write_and_rename_failure: ${name}, rename onto a directory`, () => {
    const dir = tempDir();
    mkdirSync(join(caller.target(dir), 'inside'), { recursive: true });
    assert.throws(() => caller.write(dir, 'x'), { code: 'EISDIR' });
    assert.deepEqual(files(dir), []);
  });

  test(`replace_file_cleans_temp_on_write_and_rename_failure: ${name}, a write cut off part way`, () => {
    const dir = tempDir();
    const code = `const dir = ${JSON.stringify(dir)}; const text = 'x'.repeat(1 << 20);
      try { ${caller.code} } catch (error) { console.log(error.code); }`;
    const done = runCutOff(code);
    assert.equal(done.stdout.trim(), 'EFBIG', done.stderr);
    assert.deepEqual(files(dir), []);
  });
}
