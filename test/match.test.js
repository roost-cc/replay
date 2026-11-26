import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickEntry } from '../src/match.js';
import { SessionError } from '../src/session.js';
import { scriptState } from '../src/state.js';
import { tempDir } from './helpers.js';

const say = [{ say: 'x' }];

/** @param {{match: string, times?: number}[]} entries */
function setup(entries) {
  return {
    script: { path: '/s.yaml', script_dir: '/', entries: entries.map((e) => ({ ...e, turns: say })) },
    state: scriptState('/s.yaml', { REPLAY_STATE: tempDir() }),
  };
}

test('entries answer in file order, each once by default, with the named groups', () => {
  const { script, state } = setup([{ match: 'implement (?<id>S-\\d+)' }, { match: 'implement' }]);
  assert.deepEqual(pickEntry(script, 'implement S-1 now', state), { index: 0, use: 0, groups: { id: 'S-1' } });
  assert.deepEqual(pickEntry(script, 'implement S-2 now', state), { index: 1, use: 0, groups: {} });
});

test('an entry with times: 2 answers two prompts', () => {
  const { script, state } = setup([{ match: 'a', times: 2 }, { match: 'a' }]);
  assert.equal(pickEntry(script, 'a', state).index, 0);
  assert.equal(pickEntry(script, 'a', state).index, 0);
  assert.equal(pickEntry(script, 'a', state).index, 1);
});

test('an entry that does not match is skipped and keeps its uses', () => {
  const { script, state } = setup([{ match: '^b' }, { match: 'b' }]);
  assert.equal(pickEntry(script, 'ab', state).index, 1);
  assert.equal(pickEntry(script, 'ba', state).index, 0);
});

test("no unused entry matches: SessionError names the prompt's first line", () => {
  const { script, state } = setup([{ match: 'a' }]);
  pickEntry(script, 'a', state);
  assert.throws(() => pickEntry(script, 'a first\nsecond', state), {
    name: 'Error',
    message: 'no entry matches the prompt: a first',
  });
  assert.throws(() => pickEntry(script, 'zzz', state), SessionError);
});
