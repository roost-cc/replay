// The state directory (F-147 D4, "State" and "Claiming a use"; D8): the used-up counts of a
// script's entries and the session records last across replay runs. It is the one module that
// owns the directory.

import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createFile, replaceFile } from './files.js';
import { compile } from './schema.js';
import { SessionError } from './session.js';

/** The shape of a SessionRecord, checked when replay reads a record. */
const checkRecord = compile({
  type: 'object',
  required: ['entry', 'vars', 'done', 'answers'],
  additionalProperties: false,
  properties: {
    entry: { type: 'integer', minimum: 0 },
    vars: { type: 'object', additionalProperties: { type: 'string' } },
    done: { type: 'array', items: { type: 'string' } },
    answers: { type: 'object', additionalProperties: { type: 'string' } },
    result: { type: 'object' },
  },
});

/**
 * The state root: `REPLAY_STATE` when set, else `$XDG_STATE_HOME/replay`
 * (`~/.local/state/replay` when `XDG_STATE_HOME` is not set).
 *
 * @param {NodeJS.ProcessEnv} env
 * @returns {string}
 */
export function stateRoot(env) {
  if (env.REPLAY_STATE) return env.REPLAY_STATE;
  return join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'replay');
}

/**
 * @typedef {object} SessionRecord a session, recorded under `--session-id` (D8)
 * @property {number} entry the index of the entry that the session answers
 * @property {Record<string, string | undefined>} vars the named groups of the entry's `match`
 * @property {string[]} done the paths of the finished turns, for example `2` or `4/change/0`
 * @property {Record<string, string>} answers the answer chosen at each `ask`, by the ask's path
 * @property {object} [result] the result, once the session has one
 */

/**
 * @typedef {object} ScriptState
 * @property {string} dir the script's own state directory
 * @property {(entry: number, times: number) => number | null} claimUse claim the first free use
 *   of an entry; returns the use's number, or null when the entry is used up
 * @property {(entry: number, use: number) => void} releaseUse give back a claimed use, for a
 *   session that could not start
 * @property {() => void} reset remove the script's state directory
 * @property {(id: string) => SessionRecord | null} readSession the session's record, or null
 *   when there is none; it throws a SessionError when the record cannot be read or has not the
 *   shape of a SessionRecord
 * @property {(id: string, record: SessionRecord) => boolean} createSession create the session's
 *   first record; returns false, and writes nothing, when the id already has a record
 * @property {(id: string, record: SessionRecord) => void} writeSession replace the session's
 *   record whole
 */

/**
 * The state of one script, in a directory named by the SHA-256 of the script's real absolute
 * path.
 *
 * @param {string} scriptPath the script's real absolute path
 * @param {NodeJS.ProcessEnv} env
 * @returns {ScriptState}
 */
export function scriptState(scriptPath, env) {
  const dir = join(stateRoot(env), createHash('sha256').update(scriptPath).digest('hex'));
  const uses = join(dir, 'uses');
  const sessions = join(dir, 'sessions');
  return {
    dir,
    claimUse(entry, times) {
      mkdirSync(uses, { recursive: true });
      for (let n = 0; n < times; n++) {
        // Exclusive create: the run that creates the file has the use, so no lock is needed.
        try {
          closeSync(openSync(join(uses, `${entry}.${n}`), 'wx'));
          return n;
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
      return null;
    },
    releaseUse(entry, use) {
      rmSync(join(uses, `${entry}.${use}`), { force: true });
    },
    reset() {
      rmSync(dir, { recursive: true, force: true });
    },
    readSession(id) {
      let text;
      try {
        text = readFileSync(join(sessions, `${id}.json`), 'utf8');
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw new SessionError(`session ${id}: cannot read its record: ${error.message}`);
      }
      let record;
      try {
        record = JSON.parse(text);
      } catch (error) {
        throw new SessionError(`session ${id}: bad record: ${error.message}`);
      }
      const errors = checkRecord(record);
      if (errors.length > 0) throw new SessionError(`session ${id}: bad record:\n  ${errors.join('\n  ')}`);
      return record;
    },
    createSession(id, record) {
      mkdirSync(sessions, { recursive: true });
      try {
        createFile(join(sessions, `${id}.json`), `${JSON.stringify(record)}\n`);
        return true;
      } catch (error) {
        if (error.code === 'EEXIST') return false;
        throw error;
      }
    },
    writeSession(id, record) {
      mkdirSync(sessions, { recursive: true });
      replaceFile(join(sessions, `${id}.json`), `${JSON.stringify(record)}\n`);
    },
  };
}
