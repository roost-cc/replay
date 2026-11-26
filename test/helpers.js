// Shared test helpers: scripts in temporary directories, the README's example script, and a
// run of the replay program.

import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Check that a run of replay failed with one `replay: <message>` line that holds `code`, and
 * no stack trace (fs-failure-is-a-replay-message).
 *
 * @param {{status: number | null, stderr: string}} done
 * @param {string} code for example `ELOOP`
 */
export function assertFsMessage(done, code) {
  assert.equal(done.status, 1, done.stderr);
  assert.match(done.stderr, /^replay: [^\n]*\n$/, done.stderr);
  assert.ok(done.stderr.includes(code), done.stderr);
}

/**
 * Write a script, and any assets beside it, to a new temporary directory.
 *
 * @param {string} text the script's YAML
 * @param {Record<string, string>} [assets] file name → content, beside the script
 * @returns {string} the script's path
 */
export function writeScript(text, assets = {}) {
  const dir = tempDir();
  for (const [name, content] of Object.entries(assets)) writeFileSync(join(dir, name), content);
  const path = join(dir, 'script.yaml');
  writeFileSync(path, text);
  return path;
}

/** The first `yaml` block of README.md: the script format's example (F-147 D3). */
export const README_EXAMPLE = /```yaml\n([\s\S]*?)```/.exec(
  readFileSync(new URL('../README.md', import.meta.url), 'utf8'),
)[1];

/** The assets that README_EXAMPLE names. */
export const README_ASSETS = { 'b.js': 'export const b = 2;\n' };

const BIN = new URL('../bin/replay.js', import.meta.url).pathname;

/**
 * Run bin/replay.js as a child process, as a caller does.
 *
 * @param {string[]} args
 * @param {{env?: NodeJS.ProcessEnv, input?: string, cwd?: string}} [options] `env` replaces the
 *   whole environment except PATH; `cwd` is the working directory
 * @returns {{status: number | null, stdout: string, stderr: string}}
 */
export function replay(args, { env = {}, input = '', cwd } = {}) {
  return spawnSync(process.execPath, [BIN, ...args], { env: childEnv(env), input, cwd, encoding: 'utf8' });
}

/**
 * Run bin/replay.js as a child process and do not wait for it, so that tests can start several
 * runs at once. It takes the same options as replay().
 *
 * @param {string[]} args
 * @param {{env?: NodeJS.ProcessEnv, input?: string}} [options]
 * @returns {Promise<{status: number | null, stdout: string, stderr: string}>}
 */
export function replayAsync(args, { env = {}, input = '' } = {}) {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [BIN, ...args], { env: childEnv(env) }, (error, stdout, stderr) =>
      resolve({ status: error ? error.code : 0, stdout, stderr }),
    );
    child.stdin.end(input);
  });
}

/**
 * Start bin/replay.js as a child process and return it, so that a test can kill it. Its stdout
 * and stderr are not kept.
 *
 * @param {string[]} args
 * @param {{env?: NodeJS.ProcessEnv, input?: string, cwd?: string}} [options] as for replay()
 * @returns {import('node:child_process').ChildProcess}
 */
export function startReplay(args, { env = {}, input = '', cwd } = {}) {
  const child = spawn(process.execPath, [BIN, ...args], {
    env: childEnv(env),
    cwd,
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  child.stdin.end(input);
  return child;
}

/** @param {NodeJS.ProcessEnv} env */
function childEnv(env) {
  return { PATH: process.env.PATH, ...env };
}

/**
 * A new, empty temporary directory, for `REPLAY_STATE` or a working directory.
 *
 * @returns {string}
 */
export function tempDir() {
  return mkdtempSync(join(tmpdir(), 'replay-test-'));
}
