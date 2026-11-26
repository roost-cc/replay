// The state directory (F-147 D4, "State" and "Claiming a use"): the used-up counts of a
// script's entries last across replay runs. It is the one module that owns the directory.

import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * The state root: `REPLAY_STATE` when set, else `$XDG_STATE_HOME/replay`
 * (`~/.local/state/replay` when `XDG_STATE_HOME` is not set).
 *
 * @param {NodeJS.ProcessEnv} env
 * @returns {string}
 */
export function stateRoot(env) {
  if (env.REPLAY_STATE) return env.REPLAY_STATE;
  return join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'replay');
}

/**
 * @typedef {object} ScriptState
 * @property {string} dir the script's own state directory
 * @property {(entry: number, times: number) => number | null} claimUse claim the first free use
 *   of an entry; returns the use's number, or null when the entry is used up
 * @property {() => void} reset remove the script's state directory
 */

/**
 * The state of one script, in a directory named by the SHA-256 of the script's real absolute
 * path.
 *
 * @param {string} scriptPath the script's real absolute path
 * @param {NodeJS.ProcessEnv} env
 * @returns {ScriptState}
 */
export function scriptState(scriptPath, env) {
  const dir = join(stateRoot(env), createHash('sha256').update(scriptPath).digest('hex'));
  const uses = join(dir, 'uses');
  return {
    dir,
    claimUse(entry, times) {
      mkdirSync(uses, { recursive: true });
      for (let n = 0; n < times; n++) {
        // Exclusive create: the run that creates the file has the use, so no lock is needed.
        try {
          closeSync(openSync(join(uses, `${entry}.${n}`), 'wx'));
          return n;
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
      return null;
    },
    reset() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
