import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { scriptState, stateRoot } from '../src/state.js';
import { tempDir } from './helpers.js';

test('stateRoot is REPLAY_STATE, else XDG_STATE_HOME/replay, else ~/.local/state/replay', () => {
  assert.equal(stateRoot({ REPLAY_STATE: '/s', XDG_STATE_HOME: '/x' }), '/s');
  assert.equal(stateRoot({ XDG_STATE_HOME: '/x' }), '/x/replay');
  assert.equal(stateRoot({}), join(homedir(), '.local', 'state', 'replay'));
});

test("a script's state directory is named by the SHA-256 of its path", () => {
  const root = tempDir();
  const state = scriptState('/a/script.yaml', { REPLAY_STATE: root });
  assert.equal(state.dir, join(root, createHash('sha256').update('/a/script.yaml').digest('hex')));
  assert.notEqual(scriptState('/b/script.yaml', { REPLAY_STATE: root }).dir, state.dir);
});

test('claimUse claims each use once, then reports the entry used up', () => {
  const state = scriptState('/a/script.yaml', { REPLAY_STATE: tempDir() });
  assert.equal(state.claimUse(0, 2), 0);
  assert.equal(state.claimUse(0, 2), 1);
  assert.equal(state.claimUse(0, 2), null);
  assert.equal(state.claimUse(1, 1), 0);
});

test('claimUse skips a use whose file is already there', () => {
  const state = scriptState('/a/script.yaml', { REPLAY_STATE: tempDir() });
  mkdirSync(join(state.dir, 'uses'), { recursive: true });
  writeFileSync(join(state.dir, 'uses', '3.0'), '');
  assert.equal(state.claimUse(3, 2), 1);
});

test('writeSession replaces the record whole, readSession reads it back, and a missing id is none', () => {
  const state = scriptState('/a/script.yaml', { REPLAY_STATE: tempDir() });
  assert.equal(state.readSession('s1'), null);
  const record = { entry: 1, vars: { id: 'S-7' }, done: ['0'], answers: {} };
  state.writeSession('s1', record);
  assert.deepEqual(state.readSession('s1'), record);
  state.writeSession('s1', { ...record, done: ['0', '1'], result: { ok: true } });
  assert.deepEqual(state.readSession('s1'), { ...record, done: ['0', '1'], result: { ok: true } });
  assert.deepEqual(readdirSync(join(state.dir, 'sessions')), ['s1.json']); // no temporary file left
  assert.equal(state.readSession('s2'), null);
});

test('reset removes the state directory, and the uses are free again', () => {
  const state = scriptState('/a/script.yaml', { REPLAY_STATE: tempDir() });
  state.claimUse(0, 1);
  state.reset();
  assert.equal(existsSync(state.dir), false);
  assert.equal(state.claimUse(0, 1), 0);
  state.reset();
  state.reset(); // a reset with no state directory is not an error
});
