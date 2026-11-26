// Headless sessions that carry out real effects in a temporary git repo (F-147 D5).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { replay, tempDir, writeScript } from './helpers.js';

const FIXTURES = new URL('fixtures/effects/', import.meta.url).pathname;
const SCRIPT = join(FIXTURES, 'script.yaml');

/** A new git repo with one commit of greeting.txt, and a run of replay in it. */
function repo() {
  const dir = tempDir();
  const home = tempDir();
  const git = (...args) =>
    execFileSync('git', args, { cwd: dir, env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.name', 'replay test');
  git('config', 'user.email', 'replay@example.com');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'greeting.txt'), 'hello\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  const env = { REPLAY_SCRIPT: SCRIPT, REPLAY_STATE: tempDir(), HOME: home };
  return { dir, git, run: (input, args = []) => replay(args, { env, input, cwd: dir }) };
}

test('a session writes a file from content and one from an asset, commits them, and passes --schema', () => {
  const { dir, git, run } = repo();
  const schema = join(tempDir(), 'result.schema.json');
  writeFileSync(
    schema,
    JSON.stringify({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      required: ['outcome', 'id'],
      properties: { outcome: { const: 'success' }, id: { pattern: '^S-\\d+$' } },
    }),
  );
  const done = run('implement S-7', ['--schema', schema]);
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(JSON.parse(done.stdout), { outcome: 'success', id: 'S-7' });
  assert.equal(git('log', '-1', '--format=%s'), 'feat: a (S-7)\n');
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(readFileSync(join(dir, 'src/deep/a.js'), 'utf8'), "export const a = 'S-7';\n");
  // The asset's bytes are copied unchanged: its Mustache tags are not rendered.
  assert.deepEqual(readFileSync(join(dir, 'src/b.txt')), readFileSync(join(FIXTURES, 'b.txt')));
});

test('run uses no shell: $HOME reaches the command as literal text', () => {
  const { dir, run } = repo();
  assert.equal(run('home').status, 0);
  assert.equal(readFileSync(join(dir, 'arg.txt'), 'utf8'), '$HOME');
});

test('[sh, -c, …] runs a pipe', () => {
  const { dir, run } = repo();
  assert.equal(run('pipe').status, 0);
  assert.equal(readFileSync(join(dir, 'sorted.txt'), 'utf8'), 'a\nb\n');
});

test("a patch tool applies an asset's patch and leaves no file in the worktree", () => {
  const { dir, git, run } = repo();
  const done = run('patch');
  assert.equal(done.status, 0, done.stderr);
  assert.equal(readFileSync(join(dir, 'greeting.txt'), 'utf8'), 'hello, world\n');
  assert.equal(git('status', '--porcelain'), '');
});

/** Run a one-entry script, whose prompt is `go`, in a new working directory. */
function once(turns) {
  const script = writeScript(`entries:\n  - match: go\n    turns: ${JSON.stringify(turns)}\n`);
  const cwd = tempDir();
  return { cwd, ...replay(['--script', script], { env: { REPLAY_STATE: tempDir() }, input: 'go', cwd }) };
}

test('a write path that leaves the working directory exits 2', () => {
  const done = once([{ write: { path: '../out.txt', content: 'x' } }, { result: {} }]);
  assert.equal(done.status, 2);
  assert.match(done.stderr, /write: \.\.\/out\.txt: the path leaves the working directory/);
});

test('a run that ends with a code other than expect exits 1 and prints the command and its stderr', () => {
  const failed = once([{ run: ['sh', '-c', 'echo broken >&2; exit 1'] }, { result: {} }]);
  assert.equal(failed.status, 1);
  assert.equal(failed.stdout, '');
  assert.equal(failed.stderr, 'replay: run: ["sh","-c","echo broken >&2; exit 1"] exited 1, expected 0\nbroken\n');
  const expected = once([{ run: ['sh', '-c', 'exit 1'], expect: 1 }, { result: { ok: true } }]);
  assert.equal(expected.status, 0, expected.stderr);
  assert.deepEqual(JSON.parse(expected.stdout), { ok: true });
});
