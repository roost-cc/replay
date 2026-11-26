// Creating or replacing a whole file so that a reader never sees half of it: the result (D6)
// and the session records (D8) use it. Keeping a path inside a directory: the `write` effect's
// path and its asset (D5) both use it.

import { linkSync, lstatSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

/**
 * The absolute path of `path` under the directory `root`, or null when the path leaves `root`.
 * A path leaves `root` when it is absolute, when its text goes out (`../x`), or when a symbolic
 * link on the way points out: the check follows the deepest part of the path that exists.
 *
 * @param {string} root
 * @param {string} path
 * @returns {string | null}
 */
export function inside(root, path) {
  if (isAbsolute(path)) return null;
  const target = resolve(root, path);
  if (!below(root, target)) return null;
  let existing = target;
  while (!exists(existing)) existing = dirname(existing);
  let real;
  try {
    real = realpathSync(existing);
  } catch {
    return null; // a symbolic link to nothing
  }
  const realRoot = realpathSync(root);
  return real === realRoot || below(realRoot, real) ? target : null;
}

/**
 * Whether something is at `path`, a symbolic link to nothing included. A path through a regular
 * file (`file/x`) has nothing there.
 *
 * @param {string} path
 */
function exists(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
}

/**
 * Whether `path` is below the directory `root`, by their text.
 *
 * @param {string} root
 * @param {string} path
 */
function below(root, path) {
  const rel = relative(root, path);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * Write a temporary file beside `file`, then rename it to `file`.
 *
 * @param {string} file
 * @param {string} text
 */
export function replaceFile(file, text) {
  viaTemporary(file, text, renameSync);
}

/**
 * Create `file` whole, only when no file is there: write a temporary file beside it, then link
 * it to `file`. The link fails when `file` exists, so of two callers only one creates it.
 *
 * @param {string} file
 * @param {string} text
 * @throws {Error} with the code `EEXIST` when `file` exists
 */
export function createFile(file, text) {
  viaTemporary(file, text, (temporary) => {
    linkSync(temporary, file);
    removeQuietly(temporary);
  });
}

/**
 * Write `text` to a temporary file beside `file`, and let `place` put it at `file`. If the write
 * or `place` fails, remove the temporary file and throw the failure.
 *
 * @param {string} file
 * @param {string} text
 * @param {(temporary: string, file: string) => void} place
 */
function viaTemporary(file, text, place) {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, text);
    place(temporary, file);
  } catch (error) {
    removeQuietly(temporary);
    throw error;
  }
}

/**
 * Remove a file and ignore a failure, so that the caller's own failure is the one it throws.
 *
 * @param {string} file
 */
function removeQuietly(file) {
  try {
    rmSync(file, { force: true });
  } catch {
    // The caller throws the failure that matters.
  }
}
