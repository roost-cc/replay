// Loading a script (F-147 D2, D3): find it, read its YAML, check it against
// schema/script.schema.json, and check that every `write.from` asset exists.

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import YAML from 'yaml';
import { compile } from './schema.js';

/** A bad script, or no script: the command line exits 2 for it (D1). */
export class ScriptError extends Error {}

const checkScript = compile(JSON.parse(readFileSync(new URL('../schema/script.schema.json', import.meta.url), 'utf8')));

/**
 * The script file to use: `--script` when given, else `REPLAY_SCRIPT` (D2).
 *
 * @param {string | undefined} option the `--script` value
 * @param {NodeJS.ProcessEnv} env
 * @returns {string}
 * @throws {ScriptError} when neither names a script
 */
export function scriptPath(option, env) {
  const file = option ?? env.REPLAY_SCRIPT;
  if (!file) throw new ScriptError('REPLAY_SCRIPT is not set');
  return file;
}

/**
 * @typedef {object} Script
 * @property {string} path the script's real absolute path
 * @property {string} script_dir the absolute directory of the script
 * @property {{available: boolean, resets_at?: string | null, message?: string | null}} [capacity]
 * @property {{match: string, times?: number, turns: object[]}[]} entries
 */

/**
 * Read and check a script.
 *
 * @param {string} file
 * @returns {Script}
 * @throws {ScriptError} when the file is missing, is not YAML, fails the schema, has a `match`
 *   that is not a regular expression, or names a `write.from` asset that does not exist
 */
export function loadScript(file) {
  let path;
  try {
    path = realpathSync(file);
  } catch {
    throw new ScriptError(`${file}: script not found`);
  }
  let data;
  try {
    data = YAML.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new ScriptError(`${file}: ${error.message}`);
  }
  const errors = checkScript(data);
  if (errors.length > 0) {
    throw new ScriptError(`${file}: the script fails its schema:\n  ${errors.join('\n  ')}`);
  }
  const script_dir = dirname(path);
  data.entries.forEach((entry, i) => {
    try {
      new RegExp(entry.match);
    } catch (error) {
      throw new ScriptError(`${file}: /entries/${i}/match: ${error.message}`);
    }
    checkAssets(entry.turns, `/entries/${i}/turns`, script_dir, file);
  });
  return { ...data, path, script_dir };
}

/**
 * Check that every `write.from` asset in the turns, and in the branches of their `ask` turns,
 * exists beside the script (D5).
 *
 * @param {object[]} turns
 * @param {string} at the turns' path in the script, for the error
 * @param {string} scriptDir
 * @param {string} file the script, for the error
 */
function checkAssets(turns, at, scriptDir, file) {
  turns.forEach((turn, j) => {
    if (turn.write?.from !== undefined && !existsSync(resolve(scriptDir, turn.write.from))) {
      throw new ScriptError(`${file}: ${at}/${j}/write/from: asset not found: ${resolve(scriptDir, turn.write.from)}`);
    }
    for (const [answer, branch] of Object.entries(turn.ask?.choices ?? {})) {
      checkAssets(branch, `${at}/${j}/ask/choices/${answer}`, scriptDir, file);
    }
  });
}
