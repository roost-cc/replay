// The one JSON Schema check (F-147 "Shared behaviour"): replay's script schema (D3) and a
// caller's result schema (D6) both go through it.

import Ajv from 'ajv';
import Ajv2019 from 'ajv/dist/2019.js';
import Ajv2020 from 'ajv/dist/2020.js';

/** The ajv class for each draft a schema's `$schema` can name; draft-07 is ajv's default. */
const AJV_BY_DRAFT = [
  ['/draft/2020-12/', Ajv2020],
  ['/draft/2019-09/', Ajv2019],
];

/**
 * Compile a schema with the ajv class of the draft that its `$schema` names.
 * `strict: false` because a caller's schema may use keywords ajv's strict mode refuses.
 *
 * @param {object} schema
 * @returns {(data: unknown) => string[]} a check that returns one line per error, empty when
 *   the data is valid
 */
export function compile(schema) {
  const draft = typeof schema.$schema === 'string' ? schema.$schema : '';
  const AjvClass = AJV_BY_DRAFT.find(([id]) => draft.includes(id))?.[1] ?? Ajv;
  const validate = new AjvClass({ allErrors: true, strict: false }).compile(schema);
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
