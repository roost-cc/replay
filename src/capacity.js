// `replay capacity` (F-147 D9): whether the scripted agent can take a session now.

import { loadScript, ScriptError, scriptPath } from './script.js';

/**
 * @typedef {object} Capacity
 * @property {boolean} available
 * @property {string | null} resets_at
 * @property {string | null} message
 */

/**
 * The capacity of the script that `--script` or `REPLAY_SCRIPT` names. No valid script means no
 * capacity, and `message` names the cause; a valid script reports its own `capacity` when it
 * has one.
 *
 * @param {string | undefined} option the `--script` value
 * @param {NodeJS.ProcessEnv} env
 * @returns {Capacity}
 */
export function capacity(option, env) {
  let script;
  try {
    script = loadScript(scriptPath(option, env));
  } catch (error) {
    if (!(error instanceof ScriptError)) throw error;
    return { available: false, resets_at: null, message: error.message };
  }
  const own = script.capacity ?? { available: true };
  return {
    available: own.available,
    resets_at: own.resets_at ?? null,
    message: own.message ?? null,
  };
}
