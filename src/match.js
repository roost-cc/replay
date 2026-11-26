// Matching a prompt to an entry (F-147 D4): the first entry, in file order, that matches the
// prompt and has a use left.

import { SessionError } from './session.js';

/**
 * Pick the entry that answers a prompt, and claim one of its uses.
 *
 * @param {import('./script.js').Script} script
 * @param {string} prompt
 * @param {import('./state.js').ScriptState} state
 * @returns {{index: number, use: number, groups: Record<string, string | undefined>}} the
 *   entry's index, the number of the use claimed, and the named groups of its `match`
 * @throws {SessionError} when no entry with a use left matches; it names the prompt's first line
 */
export function pickEntry(script, prompt, state) {
  for (const [index, entry] of script.entries.entries()) {
    const found = new RegExp(entry.match).exec(prompt);
    // `times` defaults to 1, as schema/script.schema.json says.
    const use = found === null ? null : state.claimUse(index, entry.times ?? 1);
    if (use !== null) return { index, use, groups: { ...found.groups } };
  }
  throw new SessionError(`no entry matches the prompt: ${prompt.split('\n', 1)[0]}`);
}
