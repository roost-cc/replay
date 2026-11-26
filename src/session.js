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
 */

/**
 * @typedef {object} Outcome what a turn that ends the session returns
 * @property {object} [result] the result of a `result` turn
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
  result(result) {
    return { result };
  },
};

/**
 * Run turns in order until one ends the session.
 *
 * @param {object[]} turns
 * @param {Context} ctx
 * @returns {Promise<Outcome>} the outcome of the turn that ended the session, or `{}` when the
 *   turns ran out
 * @throws {SessionError}
 */
export async function runTurns(turns, ctx) {
  for (const turn of turns) {
    const kind = Object.keys(turn).find((key) => key !== 'expect');
    const handler = TURNS[kind];
    if (handler === undefined) throw new SessionError(`'${kind}' turns are not built yet`);
    const outcome = await handler(render(turn[kind], ctx.vars), ctx, turn);
    if (outcome) return outcome;
  }
  return {};
}
