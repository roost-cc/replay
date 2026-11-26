// The one turn runner (F-147 "Shared behaviour"): headless and interactive sessions, and a
// resume, all run an entry's turns here. Each turn kind is one row of the dispatch table.

import * as effects from './effects.js';
import { render } from './render.js';

/** A failed session: the command line exits 1 for it (D1). */
export class SessionError extends Error {}

/**
 * @typedef {object} Context
 * @property {Record<string, unknown>} vars the named groups of the entry's `match`, and `script_dir`
 * @property {NodeJS.WritableStream} say where `say` prints: stderr when headless, the terminal
 *   when interactive
 * @property {(question: string, choices: string[]) => Promise<string>} [ask] ask on the terminal
 *   until the answer is a choice; interactive sessions only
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
 * rendered, the whole turn (for `run`'s `expect`) and the turn's path (for `ask`). It returns
 * an Outcome to end the session, or nothing to go on.
 *
 * @type {Record<string, (value: any, ctx: Context, turn: any, path: string) => Outcome | void | Promise<Outcome | void>>}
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
  async ask({ question, choices }, ctx, _turn, path) {
    // A resume takes the answer that the record holds, and does not ask again (D8).
    let answer = ctx.record?.answers[path];
    if (answer === undefined) {
      answer = await ctx.ask(question, Object.keys(choices));
      if (ctx.record !== undefined) {
        ctx.record.answers[path] = answer;
        ctx.save(ctx.record);
      }
    }
    const outcome = await runTurns(choices[answer], ctx, `${path}/${answer}`);
    // A branch that ends with no result or exit goes on with the turns after the ask (D7).
    return outcome.result !== undefined || outcome.exit !== undefined ? outcome : undefined;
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
    const outcome = await TURNS[kind](rendered(kind, turn[kind], ctx.vars), ctx, turn, path);
    // An ask whose branch stopped at an exit is not finished: a resume goes on in the branch.
    if (!(kind === 'ask' && outcome?.exit !== undefined)) finish(ctx, path, outcome);
    if (outcome) return outcome;
  }
  return {};
}

/**
 * A turn's value, rendered. Of an `ask`, only the question: its branch's turns are rendered when
 * they run, so that no string is rendered twice, and its answers are keys, not text.
 *
 * @param {string} kind
 * @param {any} value
 * @param {Record<string, unknown>} vars
 * @returns {any}
 */
function rendered(kind, value, vars) {
  if (kind === 'ask') return { question: render(value.question, vars), choices: value.choices };
  return render(value, vars);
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
