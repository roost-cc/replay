// The one turn runner (F-147 "Shared behaviour"): headless and interactive sessions, and a
// resume, all run an entry's turns here. Each turn kind is one row of the dispatch table.

import * as effects from './effects.js';
import { render } from './render.js';

/** A failed session: the command line exits 1 for it (D1). */
export class SessionError extends Error {}

/**
 * @typedef {object} Context
 * @property {Record<string, unknown>} vars the named groups of the entry's `match`, and `script_dir`
 * @property {NodeJS.WritableStream} say where `say` prints: stderr when headless
 * @property {string} cwd the working directory that the effects use
 * @property {NodeJS.ProcessEnv} env the environment that `run` passes to its command
 * @property {import('./state.js').SessionRecord} [record] the session's record (D8), when the
 *   session has an id: the runner skips its finished turns and adds each turn it finishes
 * @property {(record: import('./state.js').SessionRecord) => void} [save] replace the stored
 *   record whole; the runner calls it after each turn
 */

/**
 * @typedef {object} Outcome what a turn that ends the session returns
 * @property {object} [result] the result of a `result` turn
 * @property {number} [exit] the code of an `exit` turn
 */

/**
 * The turn kinds, by the key that names them. A handler gets the turn's value, already
 * rendered, and the whole turn (for `run`'s `expect`). It returns an Outcome to end the
 * session, or nothing to go on.
 *
 * @type {Record<string, (value: any, ctx: Context, turn: any) => Outcome | void | Promise<Outcome | void>>}
 */
const TURNS = {
  say(text, ctx) {
    ctx.say.write(`${text}\n`);
  },
  write(value, ctx) {
    effects.write(value, ctx);
  },
  run(argv, ctx, turn) {
    effects.run(argv, turn.expect ?? 0, ctx);
  },
  exit(code) {
    return { exit: code };
  },
  result(result) {
    return { result };
  },
};

/**
 * Run turns in order until one ends the session. With a session record, skip each turn that it
 * names as finished, and record each turn as finished once it completes, so that a resume
 * carries out no effect twice and a turn that was cut off runs again.
 *
 * @param {object[]} turns
 * @param {Context} ctx
 * @param {string} [at] the path of the turns' `ask` branch (`<ask path>/<answer>`), or '' for
 *   the entry's own turns (D8, point 2)
 * @returns {Promise<Outcome>} the outcome of the turn that ended the session, or `{}` when the
 *   turns ran out
 * @throws {SessionError}
 */
export async function runTurns(turns, ctx, at = '') {
  for (const [index, turn] of turns.entries()) {
    const path = at === '' ? `${index}` : `${at}/${index}`;
    if (ctx.record?.done.includes(path)) continue;
    const kind = Object.keys(turn).find((key) => key !== 'expect');
    const handler = TURNS[kind];
    if (handler === undefined) throw new SessionError(`'${kind}' turns are not built yet`);
    const outcome = await handler(render(turn[kind], ctx.vars), ctx, turn);
    finish(ctx, path, outcome);
    if (outcome) return outcome;
  }
  return {};
}

/**
 * Record a turn as finished, with the result it gave, when the session has a record.
 *
 * @param {Context} ctx
 * @param {string} path
 * @param {Outcome | void} outcome
 */
function finish(ctx, path, outcome) {
  if (ctx.record === undefined) return;
  ctx.record.done.push(path);
  if (outcome?.result !== undefined) ctx.record.result = outcome.result;
  ctx.save(ctx.record);
}
