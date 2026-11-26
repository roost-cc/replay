// Replacing a whole file so that a reader never sees half of it: the result (D6) and the session
// records (D8) both use it.

import { renameSync, writeFileSync } from 'node:fs';

/**
 * Write a temporary file beside `file`, then rename it to `file`.
 *
 * @param {string} file
 * @param {string} text
 */
export function replaceFile(file, text) {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, file);
}
