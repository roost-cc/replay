// The one JSON Schema check (F-147 "Shared behaviour"): replay's script schema (D3) and a
// caller's result schema (D6) both go through it.

import Ajv from 'ajv';
import Ajv2019 from 'ajv/dist/2019.js';
import Ajv2020 from 'ajv/dist/2020.js';
import DRAFT_06 from 'ajv/dist/refs/json-schema-draft-06.json' with { type: 'json' };
import AjvDraft04 from 'ajv-draft-04';

/**
 * For each draft a schema's `$schema` can name: the id that its ajv knows, and a new ajv. ajv
 * checks draft-06 with its draft-07 code and the draft-06 meta-schema, as ajv's documentation
 * says.
 *
 * @type {Record<string, [string, (options: object) => Ajv]>}
 */
const AJV_BY_DRAFT = {
  'draft/2020-12': ['https://json-schema.org/draft/2020-12/schema', (options) => new Ajv2020(options)],
  'draft/2019-09': ['https://json-schema.org/draft/2019-09/schema', (options) => new Ajv2019(options)],
  'draft-07': ['http://json-schema.org/draft-07/schema#', (options) => new Ajv(options)],
  'draft-06': ['http://json-schema.org/draft-06/schema#', (options) => new Ajv(options).addMetaSchema(DRAFT_06)],
  'draft-04': ['http://json-schema.org/draft-04/schema#', (options) => new AjvDraft04(options)],
};

/** A draft's `$schema` id, with `http` or `https` and with or without the final `#`. */
const DRAFT_ID = /^https?:\/\/json-schema\.org\/(draft\/20\d\d-\d\d|draft-0\d)\/schema#?$/;

/**
 * Compile a schema with the ajv of the draft that its `$schema` names, or of draft-07 when it has
 * no `$schema`. `strict: false` because a caller's schema may use keywords ajv's strict mode
 * refuses.
 *
 * @param {object} schema
 * @returns {(data: unknown) => string[]} a check that returns one line per error, empty when
 *   the data is valid
 * @throws {Error} when `$schema` names no draft of AJV_BY_DRAFT
 */
export function compile(schema) {
  const draft = schema.$schema === undefined ? 'draft-07' : DRAFT_ID.exec(schema.$schema)?.[1];
  if (!Object.hasOwn(AJV_BY_DRAFT, draft ?? '')) {
    throw new Error(`$schema ${JSON.stringify(schema.$schema)} names no draft that replay knows`);
  }
  const [id, newAjv] = AJV_BY_DRAFT[draft];
  // A schema with no `$schema` (also `true` or `false`) is compiled as it is.
  const validate = newAjv({ allErrors: true, strict: false }).compile(
    schema.$schema === undefined ? schema : { ...schema, $schema: id },
  );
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
