// Use claims are exclusive (F-147 D4, "Claiming a use"): runs that start at the same moment
// never get the same use of an entry.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayAsync, tempDir, writeScript } from './helpers.js';

const RUNS = 10;
const TIMES = 5;
const ROUNDS = 20;

test(`${RUNS} runs at once against times: ${TIMES} get exactly ${TIMES} results`, async () => {
  const script = writeScript(`entries:\n  - match: go\n    times: ${TIMES}\n    turns: [{ result: { ok: true } }]\n`);
  for (let round = 0; round < ROUNDS; round++) {
    const env = { REPLAY_SCRIPT: script, REPLAY_STATE: tempDir() };
    const runs = await Promise.all(Array.from({ length: RUNS }, () => replayAsync([], { env, input: 'go' })));
    const codes = runs.map((run) => run.status).sort();
    assert.deepEqual(codes, [...Array(TIMES).fill(0), ...Array(RUNS - TIMES).fill(1)], `round ${round}`);
    assert.equal(runs.filter((run) => run.stdout === '{"ok":true}\n').length, TIMES, `round ${round}`);
  }
});
