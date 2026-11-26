// Replacing a whole file so that a reader never sees half of it: the result (D6) and the session
// records (D8) both use it.

import { renameSync, rmSync, writeFileSync } from 'node:fs';

/**
 * Write a temporary file beside `file`, then rename it to `file`. If the write or the rename
 * fails, remove the temporary file and throw the failure.
 *
 * @param {string} file
 * @param {string} text
 */
export function replaceFile(file, text) {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, text);
    renameSync(temporary, file);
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
