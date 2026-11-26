// The result (F-147 D6): check it against the caller's `--schema`, then write it as JSON to
// `--result <file>` or to stdout.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { compile } from './schema.js';
import { SessionError } from './session.js';

/**
 * Read and compile the `--schema` file.
 *
 * @param {string} file
 * @returns {(data: unknown) => string[]} the check of src/schema.js
 * @throws {Error} when the file cannot be read, is not JSON, or is not a schema
 */
export function loadResultSchema(file) {
  return compile(JSON.parse(readFileSync(file, 'utf8')));
}

/**
 * Check a result and write it. A result that fails the schema is not written.
 *
 * @param {object} result
 * @param {{check?: (data: unknown) => string[], file?: string, stdout: NodeJS.WritableStream}} to
 *   the schema check (none when there is no `--schema`), the `--result` file, and stdout
 * @throws {SessionError} with ajv's error paths when the result fails the schema
 */
export function writeResult(result, { check, file, stdout }) {
  const errors = check?.(result) ?? [];
  if (errors.length > 0) {
    throw new SessionError(`the result fails its schema:\n  ${errors.join('\n  ')}`);
  }
  const json = `${JSON.stringify(result)}\n`;
  if (file === undefined) {
    stdout.write(json);
    return;
  }
  // Write a temporary file beside the result, then rename it, so a reader never sees half of it.
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, json);
  renameSync(temporary, file);
}
