// replay's command line (F-147 D1): parse the arguments, run the command, return the exit code.

import { parseArgs } from 'node:util';
import { capacity } from './capacity.js';
import { loadScript, ScriptError, scriptPath } from './script.js';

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
    loadScript(scriptPath(values.script, io.env));
    io.stderr.write(`replay: '${command}' is not built yet\n`);
    return EXIT.failed;
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr.write(`replay: ${error.message}\n${USAGE}\n`);
      return EXIT.usage;
    }
    if (error instanceof ScriptError) {
      io.stderr.write(`replay: ${error.message}\n`);
      return EXIT.usage;
    }
    throw error;
  }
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
