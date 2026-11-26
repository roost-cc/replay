// The one JSON Schema check (F-147 "Shared behaviour"): replay's script schema (D3) and a
// caller's result schema (D6) both go through it.

import Ajv from 'ajv';
import Ajv2019 from 'ajv/dist/2019.js';
import Ajv2020 from 'ajv/dist/2020.js';
import DRAFT_06 from 'ajv/dist/refs/json-schema-draft-06.json' with { type: 'json' };
import AjvDraft04 from 'ajv-draft-04';

/**
 * A new ajv for each draft a schema's `$schema` can name; draft-07 is ajv's default. ajv checks
 * draft-06 with its draft-07 code and the draft-06 meta-schema, as ajv's documentation says.
 *
 * @type {[string, (options: object) => Ajv][]}
 */
const AJV_BY_DRAFT = [
  ['/draft/2020-12/', (options) => new Ajv2020(options)],
  ['/draft/2019-09/', (options) => new Ajv2019(options)],
  ['/draft-06/', (options) => new Ajv(options).addMetaSchema(DRAFT_06)],
  ['/draft-04/', (options) => new AjvDraft04(options)],
];

/**
 * Compile a schema with the ajv of the draft that its `$schema` names.
 * `strict: false` because a caller's schema may use keywords ajv's strict mode refuses.
 *
 * @param {object} schema
 * @returns {(data: unknown) => string[]} a check that returns one line per error, empty when
 *   the data is valid
 */
export function compile(schema) {
  const draft = typeof schema.$schema === 'string' ? schema.$schema : '';
  const newAjv = AJV_BY_DRAFT.find(([id]) => draft.includes(id))?.[1] ?? ((options) => new Ajv(options));
  const validate = newAjv({ allErrors: true, strict: false }).compile(schema);
  return (data) => (validate(data) ? [] : validate.errors.map(formatError));
}

/**
 * One ajv error as `<instance path>: <message>`, with the offending key for an unknown key.
 *
 * @param {import('ajv').ErrorObject} error
 */
function formatError(error) {
  const where = error.instancePath || '/';
  const key = error.params?.additionalProperty;
  return key === undefined ? `${where}: ${error.message}` : `${where}: ${error.message} '${key}'`;
}
