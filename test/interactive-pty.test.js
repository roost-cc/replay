// Interactive sessions under a pseudo-terminal (F-147 D7): replay reads the prompt from stdin and
// talks on /dev/tty, and the test types the answers into the terminal.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import pty from 'node-pty';
import { tempDir, writeScript } from './helpers.js';

const BIN = new URL('../bin/replay.js', import.meta.url).pathname;

const SCRIPT = `entries:
  - match: 'refine (?<id>F-\\d+)'
    turns:
      - say: 'Refining {{id}}.'
      - run: [sh, -c, 'echo effect >> effects.log']
      - ask:
          question: 'Approve the cut of {{id}}?'
          choices:
            yes: [{ result: { outcome: success, id: '{{id}}' } }]
            change:
              - say: 'Changing it.'
              - run: [sh, -c, 'echo change >> effects.log']
              - exit: 3
              - say: 'Changed.'
      - say: 'After the ask.'
      - result: { outcome: changed }
`;

/**
 * Start replay in a pseudo-terminal, with the prompt on stdin from a file.
 *
 * @param {string[]} args
 * @param {{script: string, state: string, cwd: string, prompt: string}} scenario
 */
function start(args, { script, state, cwd, prompt }) {
  const promptFile = join(state, 'prompt.txt');
  writeFileSync(promptFile, prompt);
  const term = pty.spawn('sh', ['-c', 'exec "$0" "$@" < "$PROMPT"', process.execPath, BIN, ...args], {
    cwd,
    env: { PATH: process.env.PATH, REPLAY_SCRIPT: script, REPLAY_STATE: state, PROMPT: promptFile },
    cols: 200,
  });
  let output = '';
  /** @type {() => void} checks the text that waitFor waits for, after each piece of output */
  let check = () => {};
  term.onData((data) => {
    output += data;
    check();
  });
  const exited = new Promise((resolve) => term.onExit(({ exitCode }) => resolve(exitCode)));
  return {
    /** @param {string} text resolves once the output holds the text */
    waitFor: (text) =>
      new Promise((resolve) => {
        check = () => output.includes(text) && resolve();
        check();
      }),
    /** @param {string} line */
    type: (line) => term.write(`${line}\r`),
    exited,
    output: () => output,
  };
}

function scenario() {
  return { script: writeScript(SCRIPT), state: tempDir(), cwd: tempDir(), prompt: 'refine F-9\nmore' };
}

test('replay --interactive says, asks, asks again after a wrong answer, and takes the branch', async () => {
  const s = scenario();
  const result = join(s.state, 'result.json');
  const session = start(['--interactive', '--result', result], s);
  await session.waitFor('Approve the cut of F-9? [yes/change] ');
  assert.match(session.output(), /Refining F-9\./);
  session.type('maybe');
  await session.waitFor('Answer one of: yes, change ');
  session.type('yes');
  assert.equal(await session.exited, 0, session.output());
  assert.deepEqual(JSON.parse(readFileSync(result, 'utf8')), { outcome: 'success', id: 'F-9' });
});

test('an exit inside a branch resumes with --resume --interactive in the branch, without asking again', async () => {
  const s = scenario();
  const result = join(s.state, 'result.json');
  const first = start(['--interactive', '--session-id', 's1', '--result', result], s);
  await first.waitFor('[yes/change] ');
  first.type('change');
  assert.equal(await first.exited, 3, first.output());
  assert.match(first.output(), /Changing it\./);

  const resumed = start(['--interactive', '--resume', 's1', '--result', result], s);
  assert.equal(await resumed.exited, 0, resumed.output());
  assert.doesNotMatch(resumed.output(), /Approve the cut/);
  assert.match(resumed.output(), /^Changed\.\r\nAfter the ask\.\r\n$/);
  assert.deepEqual(JSON.parse(readFileSync(result, 'utf8')), { outcome: 'changed' });
  // No effect ran twice.
  assert.equal(readFileSync(join(s.cwd, 'effects.log'), 'utf8'), 'effect\nchange\n');
});
