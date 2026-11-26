// The effects (F-147 D5): `write` creates or replaces a file in the working directory, and `run`
// runs a command with no shell.

import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { ScriptError } from './script.js';
import { SessionError } from './session.js';

/** How many lines of a failed command's stderr replay prints. */
const STDERR_LINES = 20;

/** @typedef {import('./session.js').Context} Context */

/**
 * Create or replace a whole file, from `content` or from an asset, and create its parent
 * directories. An asset is copied byte for byte from the script's directory.
 *
 * @param {{path: string, content?: string, from?: string}} write
 * @param {Context} ctx
 * @throws {ScriptError} when the path leaves the working directory
 */
export function write({ path, content, from }, ctx) {
  const target = resolve(ctx.cwd, path);
  const inside = relative(ctx.cwd, target);
  if (inside === '' || inside === '..' || inside.startsWith('../') || isAbsolute(inside)) {
    throw new ScriptError(`write: ${path}: the path leaves the working directory`);
  }
  mkdirSync(dirname(target), { recursive: true });
  if (from === undefined) writeFileSync(target, content);
  else copyFileSync(resolve(String(ctx.vars.script_dir), from), target);
}

/**
 * Run a command with no shell, and check its exit code.
 *
 * @param {string[]} argv
 * @param {number} expect the exit code the command must end with
 * @param {Context} ctx
 * @throws {SessionError} when the command cannot start or ends with another code
 */
export function run(argv, expect, ctx) {
  const [command, ...args] = argv;
  const done = spawnSync(command, args, {
    cwd: ctx.cwd,
    env: ctx.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    maxBuffer: Infinity,
  });
  if (done.status === expect) return;
  const how = done.error
    ? done.error.message
    : done.status === null
      ? `killed by ${done.signal}`
      : `exited ${done.status}, expected ${expect}`;
  const tail = (done.stderr ?? '').trimEnd().split('\n').slice(-STDERR_LINES).join('\n');
  throw new SessionError(`run: ${JSON.stringify(argv)} ${how}${tail ? `\n${tail}` : ''}`);
}
