import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { loadResultSchema, writeResult } from '../src/result.js';
import { SessionError } from '../src/session.js';
import { tempDir } from './helpers.js';

/** A result schema in draft 2020-12, as bl's schemas are. */
function schemaFile() {
  const file = join(tempDir(), 'result.schema.json');
  writeFileSync(
    file,
    JSON.stringify({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      required: ['outcome'],
      properties: { outcome: { enum: ['success', 'failure'] } },
    }),
  );
  return file;
}

/** @param {PassThrough} stream */
function written(stream) {
  return stream.read()?.toString() ?? '';
}

test('a valid result is written to the --result file, with no temporary file left', () => {
  const dir = tempDir();
  const file = join(dir, 'result.json');
  const stdout = new PassThrough();
  writeResult({ outcome: 'success' }, { check: loadResultSchema(schemaFile()), file, stdout });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { outcome: 'success' });
  assert.deepEqual(readdirSync(dir), ['result.json']);
  assert.equal(written(stdout), '');
});

test('a valid result goes to stdout when there is no --result file', () => {
  const stdout = new PassThrough();
  writeResult({ outcome: 'success' }, { check: loadResultSchema(schemaFile()), stdout });
  assert.equal(written(stdout), '{"outcome":"success"}\n');
});

test('with no schema, any result is written', () => {
  const stdout = new PassThrough();
  writeResult({ anything: 1 }, { stdout });
  assert.equal(written(stdout), '{"anything":1}\n');
});

test('a result that fails the schema is not written, and the error names its path', () => {
  const file = join(tempDir(), 'result.json');
  const stdout = new PassThrough();
  assert.throws(
    () => writeResult({ outcome: 'maybe' }, { check: loadResultSchema(schemaFile()), file, stdout }),
    (error) =>
      error instanceof SessionError && error.message.includes('/outcome: must be equal to one of the allowed values'),
  );
  assert.equal(existsSync(file), false);
  assert.equal(written(stdout), '');
});
