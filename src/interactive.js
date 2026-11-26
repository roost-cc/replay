// Interactive sessions (F-147 D7): the terminal that `say` and `ask` use. The prompt arrives on
// stdin, so replay reads stdin to its end and then talks on /dev/tty.

import { openSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { ReadStream, WriteStream } from 'node:tty';
import { SessionError } from './session.js';

/**
 * @typedef {object} Terminal
 * @property {NodeJS.WritableStream} say where `say` prints
 * @property {(question: string, choices: string[]) => Promise<string>} ask ask a question until
 *   the answer is one of the choices, and return it
 * @property {() => void} close
 */

/**
 * Open the process's controlling terminal, /dev/tty.
 *
 * @returns {Terminal}
 * @throws {SessionError} when the process has no terminal
 */
export function openTerminal() {
  let input;
  let output;
  try {
    input = new ReadStream(openSync('/dev/tty', 'r'));
    output = new WriteStream(openSync('/dev/tty', 'w'));
  } catch (error) {
    throw new SessionError(`--interactive needs a terminal: ${error.message}`);
  }
  return terminal(input, output);
}

/**
 * A terminal on two streams. Unit tests pass their own.
 *
 * @param {NodeJS.ReadableStream} input the answers, one per line
 * @param {NodeJS.WritableStream} output the messages and questions
 * @returns {Terminal}
 */
export function terminal(input, output) {
  const reader = createInterface({ input, terminal: false });
  const lines = reader[Symbol.asyncIterator]();
  return {
    say: output,
    async ask(question, choices) {
      output.write(`${question} [${choices.join('/')}] `);
      for (;;) {
        const { value, done } = await lines.next();
        if (done) throw new SessionError(`the terminal closed before an answer to: ${question}`);
        const answer = value.trim();
        if (choices.includes(answer)) return answer;
        output.write(`Answer one of: ${choices.join(', ')} `);
      }
    },
    close() {
      reader.close();
      /** @type {any} */ (input).destroy?.();
      /** @type {any} */ (output).end?.();
    },
  };
}
