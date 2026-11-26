// replay's command line (F-147 D1): parse the arguments, run the command, return the exit code.

import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { capacity } from './capacity.js';
import { pickEntry } from './match.js';
import { loadResultSchema, writeResult } from './result.js';
import { loadScript, ScriptError, scriptPath } from './script.js';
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
    if (error instanceof SessionError) {
      io.stderr.write(`replay: ${error.message}\n`);
      return EXIT.failed;
    }
    throw error;
  }
}

/**
 * A headless session: read the prompt, pick the entry, run its turns, and write the result.
 *
 * @param {import('./script.js').Script} script
 * @param {import('./state.js').ScriptState} state
 * @param {Record<string, string | boolean | undefined>} values
 * @param {Io} io
 * @returns {Promise<number>}
 * @throws {UsageError | SessionError}
 */
async function run(script, state, values, io) {
  for (const option of ['session-id', 'resume', 'interactive']) {
    if (values[option] !== undefined) throw new SessionError(`--${option} is not built yet`);
  }
  // Check the schema file before a use is claimed or a turn runs.
  let check;
  if (values.schema !== undefined) {
    try {
      check = loadResultSchema(values.schema);
    } catch (error) {
      throw new UsageError(`--schema ${values.schema}: ${error.message}`);
    }
  }
  const prompt = await text(io.stdin);
  const { index, groups } = pickEntry(script, prompt, state);
  const vars = { ...groups, script_dir: script.script_dir };
  const { result } = await runTurns(script.entries[index].turns, {
    vars,
    say: io.stderr,
    cwd: process.cwd(),
    env: io.env,
  });
  if (result === undefined) throw new SessionError(`entry ${index} ended with no result`);
  writeResult(result, { check, file: values.result, stdout: io.stdout });
  return EXIT.ok;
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
  return { command, values: parsed.values };
}
