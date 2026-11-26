// Loading a script (F-147 D2, D3): find it, read its YAML, check it against
// schema/script.schema.json, and check its turns' templates and `write.from` assets.

import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import YAML from 'yaml';
import { inside } from './files.js';
import { render } from './render.js';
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
 *   that is not a regular expression, has a string that is not a Mustache template, or names a
 *   `write.from` asset that is not a regular file inside the script's directory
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
    checkTurns(entry.turns, `/entries/${i}/turns`, script_dir, file);
  });
  return { ...data, path, script_dir };
}

/**
 * Every turn in the turns and, at any depth, in the branches of their `ask` turns.
 *
 * @param {object[]} turns
 * @param {string} at the turns' path in the script
 * @param {string} [inRecord] the turns' path in a session record (D8): '' for an entry's turns,
 *   `<ask path>/<answer>` for an ask's branch
 * @returns {Generator<[any, string, string]>} each turn, its path in the script, and its path
 *   in a session record
 */
function* allTurns(turns, at, inRecord = '') {
  for (const [j, turn] of turns.entries()) {
    const path = inRecord === '' ? `${j}` : `${inRecord}/${j}`;
    yield [turn, `${at}/${j}`, path];
    for (const [answer, branch] of Object.entries(turn.ask?.choices ?? {})) {
      yield* allTurns(branch, `${at}/${j}/ask/choices/${answer}`, `${path}/${answer}`);
    }
  }
}

/**
 * The turns of an entry, at any depth, by their path in a session record (D8), for example `2`
 * or `4/change/0`.
 *
 * @param {Script} script
 * @param {number} index the entry's index
 * @returns {Map<string, any>}
 */
export function turnsByPath(script, index) {
  return new Map([...allTurns(script.entries[index].turns, '')].map(([turn, , path]) => [path, turn]));
}

/**
 * Check that Mustache can parse every string of the turns (D3), and that every `write.from`
 * asset is a regular file inside the script's directory (D5), so that neither fails a session
 * after its first effect.
 *
 * @param {object[]} turns
 * @param {string} at the turns' path in the script, for the error
 * @param {string} scriptDir
 * @param {string} file the script, for the error
 */
function checkTurns(turns, at, scriptDir, file) {
  for (const [turn, path] of allTurns(turns, at)) {
    try {
      // An ask's branch turns come next from allTurns, so only its question is checked here.
      render(turn.ask === undefined ? turn : turn.ask.question, {});
    } catch (error) {
      throw new ScriptError(`${file}: ${path}: ${error.message}`);
    }
    // A `from` with a match variable names its asset only once it is rendered, as it is copied.
    if (turn.write?.from === undefined || turn.write.from.includes('{{')) continue;
    try {
      assetFile(scriptDir, turn.write.from);
    } catch (error) {
      throw new ScriptError(`${file}: ${path}/write/from: ${error.message}`);
    }
  }
}

/**
 * The absolute path of a `write.from` asset (D5): a regular file inside the script's directory.
 * The script's load checks every asset with no match variable, and the `write` effect checks the
 * rendered asset as it copies.
 *
 * @param {string} scriptDir
 * @param {string} from the asset's path, relative to the script's directory
 * @returns {string}
 * @throws {ScriptError} when the path leaves the script's directory, or names no regular file
 */
export function assetFile(scriptDir, from) {
  const asset = inside(scriptDir, from);
  if (asset === null) throw new ScriptError(`asset ${from}: the path leaves the script's directory`);
  try {
    if (statSync(asset).isFile()) return asset;
  } catch {
    // Nothing there, or a path through a regular file (`file/x`).
  }
  throw new ScriptError(`asset not found: ${asset}: no regular file there`);
}

/**
 * Refuse an entry that holds an `ask`, at any depth, for a headless session (D7): a headless
 * session has no terminal to ask on.
 *
 * @param {Script} script
 * @param {number} index the entry's index
 * @throws {ScriptError}
 */
export function checkHeadless(script, index) {
  const at = `/entries/${index}/turns`;
  for (const [turn, path] of allTurns(script.entries[index].turns, at)) {
    if (turn.ask !== undefined) {
      throw new ScriptError(`${script.path}: ${path}/ask: an ask needs an interactive session (--interactive)`);
    }
  }
}
