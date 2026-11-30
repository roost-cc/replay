// replay's command line (F-147 D1): parse the arguments, run the command, return the exit code.

import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { capacity } from './capacity.js';
import { openTerminal } from './interactive.js';
import { pickEntry } from './match.js';
import { loadResultSchema, writeResult } from './result.js';
import { checkHeadless, loadScript, ScriptError, scriptPath, turnsByPath } from './script.js';
import { runTurns, SessionError } from './session.js';
import { scriptState } from './state.js';

export const USAGE = `usage:
  replay [--script <file>] [--session-id <id> | --resume <id>]
         [--interactive] [--schema <file>] [--result <file>]   < prompt
  replay capacity [--script <file>]
  replay reset [--script <file>]`;

/** Exit codes (D1). */
export const EXIT = { ok: 0, failed: 1, usage: 2 };

const SCRIPT_OPTION = { script: { type: 'string' } };

/** The options of each command; `run` is the session, the command with no name. */
const OPTIONS = {
  run: {
    ...SCRIPT_OPTION,
    'session-id': { type: 'string' },
    resume: { type: 'string' },
    interactive: { type: 'boolean' },
    schema: { type: 'string' },
    result: { type: 'string' },
  },
  capacity: SCRIPT_OPTION,
  reset: SCRIPT_OPTION,
};

/** A session id: a letter or digit, then letters, digits, '.', '_' and '-' (a UUID fits). */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** A bad command line: exit 2 with the usage. */
class UsageError extends Error {}

/**
 * @typedef {object} Io
 * @property {NodeJS.ProcessEnv} env
 * @property {NodeJS.ReadableStream} stdin the prompt
 * @property {NodeJS.WritableStream} stdout
 * @property {NodeJS.WritableStream} stderr
 */

/**
 * Run one replay command.
 *
 * @param {string[]} args the arguments after the program name
 * @param {Io} io
 * @returns {Promise<number>} the exit code
 */
export async function main(args, io) {
  try {
    const { command, values } = parse(args);
    if (command === 'capacity') {
      io.stdout.write(`${JSON.stringify(capacity(values.script, io.env))}\n`);
      return EXIT.ok;
    }
    const script = loadScript(scriptPath(values.script, io.env));
    const state = scriptState(script.path, io.env);
    if (command === 'reset') {
      state.reset();
      return EXIT.ok;
    }
    return await run(script, state, values, io);
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr.write(`replay: ${error.message}\n${USAGE}\n`);
      return EXIT.usage;
    }
    if (error instanceof ScriptError) {
      io.stderr.write(`replay: ${error.message}\n`);
      return EXIT.usage;
    }
    if (error instanceof SessionError || isFsError(error)) {
      io.stderr.write(`replay: ${error.message}\n`);
      return EXIT.failed;
    }
    throw error;
  }
}

/**
 * Whether an error comes from a file system call that failed (`ELOOP`, `EACCES`, `ENOENT`, ...)
 * or from a path that Node refused (a NUL byte), so that replay prints it in one line.
 *
 * @param {any} error
 */
function isFsError(error) {
  return typeof error?.syscall === 'string' || error?.code === 'ERR_INVALID_ARG_VALUE';
}

/**
 * A session: read the prompt, pick the entry, run its turns, and write the result. With
 * `--interactive`, `say` and `ask` use the terminal; without it, an entry that holds an `ask`
 * exits 2 before its first turn (D7). With `--session-id`, record the session after each turn.
 * With `--resume`, continue a recorded session with no result after its last finished turn, in
 * place of matching the prompt; a recorded session that has its result answers the prompt with
 * the entry that matches it, under the same id (D8, rules 4 and 5).
 *
 * @param {import('./script.js').Script} script
 * @param {import('./state.js').ScriptState} state
 * @param {Record<string, string | boolean | undefined>} values
 * @param {Io} io
 * @returns {Promise<number>}
 * @throws {UsageError | SessionError}
 */
async function run(script, state, values, io) {
  // Check the schema file before a use is claimed or a turn runs.
  let check;
  if (values.schema !== undefined) {
    try {
      check = loadResultSchema(values.schema);
    } catch (error) {
      throw new UsageError(`--schema ${values.schema}: ${error.message}`);
    }
  }
  const id = values.resume ?? values['session-id'];
  /** @param {import('./state.js').SessionRecord} changed */
  const save = (changed) => {
    // Without --session-id the record lives only in memory, and the session cannot be resumed.
    if (id !== undefined) state.writeSession(id, changed);
  };
  let record = values.resume === undefined ? undefined : resumed(script, state, values.resume);
  // A new session, and a resume of a session that has its result, answer the prompt (rule 5).
  const answering = record === undefined || record.result !== undefined;
  let release = () => {};
  if (answering) {
    let use;
    ({ record, use } = await started(script, state, io));
    release = () => state.releaseUse(record.entry, use);
  }
  // Check that the session can start before its first turn. A session that answers a prompt and
  // cannot start gives its use back, so a use is spent only by a session that ran a turn (D4).
  let terminal;
  try {
    if (!values.interactive) checkHeadless(script, record.entry);
    // Interactive: stdin is read (or, on a resume of a session with no result, ignored), so talk
    // on the terminal (D7).
    terminal = values.interactive ? openTerminal() : { say: io.stderr, close() {} };
    // Before the first turn, so that a session cut off in it can be resumed. The create fails
    // when the id has a record, so that no session replaces another's record. A resume that
    // answers a new prompt replaces its own finished record.
    if (values.resume === undefined) {
      if (id !== undefined && !state.createSession(id, record)) {
        throw new SessionError(`a session with the id ${id} exists`);
      }
    } else if (answering) {
      save(record);
    }
  } catch (error) {
    terminal?.close();
    try {
      release();
    } catch {
      // The failure that stopped the start is the one to report.
    }
    throw error;
  }
  let exit;
  try {
    ({ exit } = await runTurns(script.entries[record.entry].turns, {
      vars: { ...record.vars, script_dir: script.script_dir },
      say: terminal.say,
      ask: terminal.ask,
      cwd: process.cwd(),
      env: io.env,
      record,
      save,
    }));
  } finally {
    terminal.close();
  }
  if (exit !== undefined) return exit;
  if (record.result === undefined) throw new SessionError(`entry ${record.entry} ended with no result`);
  writeResult(record.result, { check, file: values.result, stdout: io.stdout });
  return EXIT.ok;
}

/**
 * A new session: read the prompt and pick the entry that answers it.
 *
 * @param {import('./script.js').Script} script
 * @param {import('./state.js').ScriptState} state
 * @param {Io} io
 * @returns {Promise<{record: import('./state.js').SessionRecord, use: number}>} the session's
 *   record, and the number of the use that it claimed
 * @throws {SessionError} when no entry matches
 */
async function started(script, state, io) {
  const { index, use, groups } = pickEntry(script, await text(io.stdin), state);
  return { record: { entry: index, vars: groups, done: [], answers: {} }, use };
}

/**
 * A resumed session: its record. This function does not read the prompt on stdin.
 *
 * @param {import('./script.js').Script} script
 * @param {import('./state.js').ScriptState} state
 * @param {string} id
 * @returns {import('./state.js').SessionRecord}
 * @throws {SessionError} when no session has that id, or its record does not fit the script
 */
function resumed(script, state, id) {
  const record = state.readSession(id);
  if (record === null) throw new SessionError(`no session with the id ${id}`);
  const problem = misfit(script, record);
  if (problem !== undefined) throw new SessionError(`session ${id}: bad record: ${problem}`);
  return record;
}

/**
 * How a session record does not fit the script: an entry that the script does not have, a
 * finished turn that the entry does not have, or an answer that is not a choice of its `ask`.
 *
 * @param {import('./script.js').Script} script
 * @param {import('./state.js').SessionRecord} record
 * @returns {string | undefined} the first misfit, or undefined when the record fits
 */
function misfit(script, record) {
  if (record.entry >= script.entries.length) return `the script has no entry ${record.entry}`;
  const turns = turnsByPath(script, record.entry);
  const path = record.done.find((done) => !turns.has(done));
  if (path !== undefined) return `entry ${record.entry} has no turn ${path}`;
  for (const [at, answer] of Object.entries(record.answers)) {
    if (!Object.hasOwn(turns.get(at)?.ask?.choices ?? {}, answer)) {
      return `the answer ${JSON.stringify(answer)} at ${at} is not a choice of an ask`;
    }
  }
  return undefined;
}

/**
 * @param {string[]} args
 * @returns {{command: keyof typeof OPTIONS, values: Record<string, string | boolean | undefined>}}
 * @throws {UsageError}
 */
function parse(args) {
  const command = Object.hasOwn(OPTIONS, args[0] ?? '') && args[0] !== 'run' ? args[0] : 'run';
  const rest = command === 'run' ? args : args.slice(1);
  let parsed;
  try {
    parsed = parseArgs({ args: rest, options: OPTIONS[command], strict: true });
  } catch (error) {
    throw new UsageError(error.message);
  }
  if (parsed.values['session-id'] !== undefined && parsed.values.resume !== undefined) {
    throw new UsageError('--session-id and --resume are exclusive');
  }
  // The id names the file sessions/<id>.json, so it must not leave that directory.
  const id = parsed.values['session-id'] ?? parsed.values.resume;
  if (id !== undefined && !SESSION_ID.test(String(id))) {
    throw new UsageError(`bad session id ${JSON.stringify(id)}: use letters, digits, '.', '_' and '-'`);
  }
  return { command, values: parsed.values };
}
