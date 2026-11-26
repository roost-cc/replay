import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import YAML from 'yaml';
import { compile } from '../src/schema.js';
import { README_EXAMPLE, replay, tempDir, writeScript } from './helpers.js';

const checkScript = compile(JSON.parse(readFileSync(new URL('../schema/script.schema.json', import.meta.url), 'utf8')));

/** A script with one entry whose only turn is `turn`. */
const withTurn = (turn) => ({ entries: [{ match: 'x', turns: [turn] }] });

test('the script schema accepts the README example', () => {
  assert.deepEqual(checkScript(YAML.parse(README_EXAMPLE)), []);
});

test('the script schema accepts each kind of turn on its own', () => {
  for (const turn of [
    { say: 'hi' },
    { write: { path: 'a', content: '' } },
    { write: { path: 'a', from: 'b' } },
    { run: ['true'] },
    { run: ['true'], expect: 1 },
    { ask: { question: 'q', choices: { a: [{ say: 'x' }] } } },
    { exit: 3 },
    { result: { outcome: 'success' } },
  ]) {
    assert.deepEqual(checkScript(withTurn(turn)), [], JSON.stringify(turn));
  }
});

test('the script schema rejects a turn with two keys', () => {
  const errors = checkScript(withTurn({ say: 'hi', exit: 0 }));
  assert.ok(
    errors.some((e) => e.startsWith('/entries/0/turns/0: must match exactly one schema')),
    errors.join('\n'),
  );
});

test('the script schema rejects a turn with no key', () => {
  assert.notDeepEqual(checkScript(withTurn({})), []);
});

test('the script schema rejects expect without run', () => {
  assert.notDeepEqual(checkScript(withTurn({ say: 'hi', expect: 0 })), []);
});

test('the script schema rejects content with from', () => {
  const errors = checkScript(withTurn({ write: { path: 'a', content: '', from: 'b' } }));
  assert.ok(
    errors.some((e) => e.startsWith('/entries/0/turns/0/write: must match exactly one schema')),
    errors.join('\n'),
  );
});

test('the script schema rejects unknown keys at every level', () => {
  const cases = [
    [{ entries: [], extra: 1 }, "/: must NOT have additional properties 'extra'"],
    [
      { entries: [{ match: 'x', turns: [{ say: 'a' }], extra: 1 }] },
      "/entries/0: must NOT have additional properties 'extra'",
    ],
    [withTurn({ say: 'a', extra: 1 }), "/entries/0/turns/0: must NOT have additional properties 'extra'"],
    [
      withTurn({ write: { path: 'a', content: '', mode: 1 } }),
      "/entries/0/turns/0/write: must NOT have additional properties 'mode'",
    ],
    [
      { capacity: { available: true, extra: 1 }, entries: [] },
      "/capacity: must NOT have additional properties 'extra'",
    ],
  ];
  for (const [script, error] of cases) assert.ok(checkScript(script).includes(error), error);
});

test('the script schema rejects a missing match, an empty run and an ask with no choices', () => {
  assert.notDeepEqual(checkScript({ entries: [{ turns: [{ say: 'a' }] }] }), []);
  assert.notDeepEqual(checkScript(withTurn({ run: [] })), []);
  assert.notDeepEqual(checkScript(withTurn({ ask: { question: 'q', choices: {} } })), []);
});

test('compile uses the draft that $schema names', () => {
  // prefixItems is a 2020-12 keyword; draft-07 ignores it.
  const schema = { type: 'array', prefixItems: [{ type: 'string' }] };
  const draft2020 = compile({ $schema: 'https://json-schema.org/draft/2020-12/schema', ...schema });
  const draft07 = compile({ $schema: 'http://json-schema.org/draft-07/schema#', ...schema });
  assert.deepEqual(draft2020([1]), ['/0: must be string']);
  assert.deepEqual(draft07([1]), []);
});

test('result-schema-declared-draft-id-variants: a boolean schema keeps its meaning', () => {
  assert.deepEqual(compile(true)({ n: 1 }), []);
  assert.deepEqual(compile(false)({ n: 1 }), ['/: boolean schema is false']);
});

/**
 * Each draft that `$schema` can name, with a property `n` that uses a keyword of that draft, so
 * that another draft's ajv would refuse the schema or check `n` another way. With `n: 5` the
 * result fails, and with `n: 4` it passes.
 */
const DRAFTS = {
  'draft-04': ['http://json-schema.org/draft-04/schema#', { maximum: 5, exclusiveMaximum: true }],
  'draft-06': ['http://json-schema.org/draft-06/schema#', { exclusiveMaximum: 5 }],
  'draft-07': ['http://json-schema.org/draft-07/schema#', { if: { const: 5 }, then: false }],
  '2019-09': ['https://json-schema.org/draft/2019-09/schema', { not: { const: 5 }, $anchor: 'n' }],
  '2020-12': ['https://json-schema.org/draft/2020-12/schema', { not: { const: 5 }, $dynamicAnchor: 'n' }],
  'no $schema': [undefined, { if: { const: 5 }, then: false }],
};

/**
 * Run replay on a result `{ n: <value> }` with `schema` as its `--schema` file.
 *
 * @param {object} schema
 * @param {number} value
 */
function replayWithSchema(schema, value) {
  const dir = tempDir();
  writeFileSync(join(dir, 'result.schema.json'), JSON.stringify(schema));
  const script = writeScript(`entries:\n  - match: x\n    turns: [{ result: { n: ${value} } }]\n`);
  return replay(['--script', script, '--schema', join(dir, 'result.schema.json')], {
    env: { REPLAY_STATE: tempDir() },
    input: 'x',
  });
}

for (const [name, [$schema, n]] of Object.entries(DRAFTS)) {
  test(`result-schema-uses-declared-draft-04-and-06: ${name}`, () => {
    const schema = { $schema, type: 'object', properties: { n: { type: 'number', ...n } } };
    for (const [value, status] of [
      [4, 0],
      [5, 1],
    ]) {
      const done = replayWithSchema(schema, value);
      assert.equal(done.status, status, `n: ${value}\n${done.stderr}`);
    }
  });
}

for (const [name, [$schema, n]] of Object.entries(DRAFTS)) {
  if ($schema === undefined) continue;
  const path = $schema.replace(/^https?:\/\/json-schema\.org\//, '').replace(/#$/, '');
  for (const variant of ['http', 'https'].flatMap((scheme) => [
    `${scheme}://json-schema.org/${path}`,
    `${scheme}://json-schema.org/${path}#`,
  ])) {
    test(`result-schema-declared-draft-id-variants: ${name} ${variant}`, () => {
      const schema = { $schema: variant, type: 'object', properties: { n: { type: 'number', ...n } } };
      assert.equal(replayWithSchema(schema, 4).status, 0);
      assert.equal(replayWithSchema(schema, 5).status, 1);
    });
  }
}

for (const $schema of [
  'http://json-schema.org/draft-03/schema#',
  'http://example.com/my-schema',
  'https://json-schema.org/draft-07/schema/extra',
  7,
]) {
  test(`result-schema-declared-draft-id-variants: another id exits 2: ${$schema}`, () => {
    const done = replayWithSchema({ $schema, type: 'object' }, 4);
    assert.equal(done.status, 2, done.stderr);
    assert.match(done.stderr, /names no draft that replay knows/);
    assert.doesNotMatch(done.stderr, /\n\s+at /);
  });
}
