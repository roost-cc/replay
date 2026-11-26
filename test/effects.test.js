import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { run, write } from '../src/effects.js';
import { ScriptError } from '../src/script.js';
import { runTurns, SessionError } from '../src/session.js';
import { assertFsMessage, replay, tempDir, writeScript } from './helpers.js';

/** A context with a new working directory and a script directory that holds one asset. */
function context() {
  const scriptDir = tempDir();
  writeFileSync(join(scriptDir, 'asset.bin'), Buffer.from([0, 255, 10, 123, 123]));
  return { vars: { script_dir: scriptDir }, cwd: tempDir(), env: { PATH: process.env.PATH } };
}

test('write creates parent directories and replaces a whole file', () => {
  const ctx = context();
  write({ path: 'a/b/c.txt', content: 'one\ntwo\n' }, ctx);
  write({ path: 'a/b/c.txt', content: 'three\n' }, ctx);
  assert.equal(readFileSync(join(ctx.cwd, 'a/b/c.txt'), 'utf8'), 'three\n');
});

test('write.from copies an asset byte for byte', () => {
  const ctx = context();
  write({ path: 'x/copy.bin', from: 'asset.bin' }, ctx);
  assert.deepEqual(readFileSync(join(ctx.cwd, 'x/copy.bin')), Buffer.from([0, 255, 10, 123, 123]));
});

test('a write path that leaves the working directory is a script error', () => {
  const ctx = context();
  for (const path of ['../out.txt', 'a/../../out.txt', '/tmp/out.txt', '.']) {
    assert.throws(() => write({ path, content: 'x' }, ctx), ScriptError, path);
  }
  assert.equal(existsSync(join(ctx.cwd, '..', 'out.txt')), false);
});

/**
 * The write paths that leave the working directory, each with what it needs there. `outside` is
 * a directory outside it.
 */
const ESCAPES = {
  'an absolute path inside the working directory': (cwd) => join(cwd, 'a.txt'),
  'a symbolic link as the parent': (cwd, outside) => {
    symlinkSync(outside, join(cwd, 'link'));
    return 'link/a.txt';
  },
  'a symbolic link above a parent that does not exist': (cwd, outside) => {
    symlinkSync(outside, join(cwd, 'link'));
    return 'link/new/a.txt';
  },
  'a symbolic link as the target': (cwd, outside) => {
    writeFileSync(join(outside, 'a.txt'), 'kept\n');
    symlinkSync(join(outside, 'a.txt'), join(cwd, 'a.txt'));
    return 'a.txt';
  },
  'a symbolic link to nothing as the target': (cwd, outside) => {
    symlinkSync(join(outside, 'a.txt'), join(cwd, 'a.txt'));
    return 'a.txt';
  },
};

for (const [name, escape] of Object.entries(ESCAPES)) {
  for (const value of [{ content: 'x' }, { from: 'asset.bin' }]) {
    test(`write-rejects-absolute-and-symlink-escape: ${name}, ${Object.keys(value)[0]}`, () => {
      const ctx = context();
      const outside = tempDir();
      const path = escape(ctx.cwd, outside);
      const before = readdirSync(outside, { recursive: true });
      assert.throws(() => write({ path, ...value }, ctx), ScriptError);
      assert.deepEqual(readdirSync(outside, { recursive: true }), before);
      if (before.length > 0) assert.equal(readFileSync(join(outside, 'a.txt'), 'utf8'), 'kept\n');
    });
  }
}

test('write-rejects-absolute-and-symlink-escape: a path rendered from a match variable', async () => {
  const base = context();
  const ctx = { ...base, vars: { ...base.vars, name: '../out' }, say: process.stderr };
  await assert.rejects(runTurns([{ write: { path: '{{name}}/a.txt', content: 'x' } }], ctx), ScriptError);
  assert.equal(existsSync(join(ctx.cwd, '..', 'out')), false);
});

/**
 * The `write` turns whose file system step fails, each with what it needs in the working
 * directory or the script's directory, and the code that the failure names.
 */
const FS_FAILURES = {
  'a path through a symbolic link loop': ['{ path: loop/x, content: a }', (cwd) => loopIn(cwd), 'ELOOP'],
  'a NUL byte in the path': ['{ path: "a\\0b", content: a }', () => {}, 'null bytes'],
  'a name too long': [`{ path: ${'a'.repeat(300)}, content: a }`, () => {}, 'ENAMETOOLONG'],
  'a path through a regular file': ['{ path: f/x, content: a }', (cwd) => writeFileSync(join(cwd, 'f'), ''), 'EEXIST'],
  'a target that is a directory': ['{ path: d, content: a }', (cwd) => mkdirSync(join(cwd, 'd')), 'EISDIR'],
  'an asset copied onto a directory': ['{ path: d, from: b.js }', (cwd) => mkdirSync(join(cwd, 'd')), 'EISDIR'],
  'an asset whose rendered path goes through a symbolic link loop': [
    "{ path: a.txt, from: '{{id}}/x' }",
    (_cwd, scriptDir) => loopIn(scriptDir),
    'ELOOP',
  ],
};

/** @param {string} dir make `dir/loop` a symbolic link to itself */
function loopIn(dir) {
  symlinkSync(join(dir, 'loop'), join(dir, 'loop'));
}

for (const [name, [turn, prepare, code]] of Object.entries(FS_FAILURES)) {
  test(`fs-failure-is-a-replay-message: write, ${name}`, () => {
    const file = writeScript(`entries:\n  - match: '(?<id>.+)'\n    turns: [{ write: ${turn} }, { result: {} }]\n`, {
      'b.js': 'b\n',
    });
    const cwd = tempDir();
    prepare(cwd, dirname(file));
    assertFsMessage(replay(['--script', file], { env: { REPLAY_STATE: tempDir() }, input: 'loop', cwd }), code);
  });
}

test('write follows a symbolic link that stays inside the working directory', () => {
  const ctx = context();
  mkdirSync(join(ctx.cwd, 'real'));
  symlinkSync(join(ctx.cwd, 'real'), join(ctx.cwd, 'link'));
  write({ path: 'link/a.txt', content: 'x' }, ctx);
  assert.equal(readFileSync(join(ctx.cwd, 'real', 'a.txt'), 'utf8'), 'x');
});

test('run accepts the expected exit code', () => {
  const ctx = context();
  run(['sh', '-c', 'exit 0'], 0, ctx);
  run(['sh', '-c', 'exit 1'], 1, ctx);
});

test('run fails with the command and the last 20 lines of its stderr', () => {
  const ctx = context();
  const script = 'for i in $(seq 1 25); do echo "line $i" >&2; done; exit 4';
  assert.throws(
    () => run(['sh', '-c', script], 0, ctx),
    (error) => {
      assert.ok(error instanceof SessionError);
      const lines = error.message.split('\n');
      assert.equal(lines[0], `run: ${JSON.stringify(['sh', '-c', script])} exited 4, expected 0`);
      assert.deepEqual(
        lines.slice(1),
        Array.from({ length: 20 }, (_, i) => `line ${i + 6}`),
      );
      return true;
    },
  );
});

test('run fails when the command does not exist', () => {
  assert.throws(() => run(['replay-no-such-command'], 0, context()), SessionError);
});

test('run uses the working directory and the environment of the context', () => {
  const ctx = { ...context(), env: { PATH: process.env.PATH, WHO: 'replay' } };
  run(['sh', '-c', 'printf %s "$WHO" > who.txt'], 0, ctx);
  assert.equal(readFileSync(join(ctx.cwd, 'who.txt'), 'utf8'), 'replay');
});
