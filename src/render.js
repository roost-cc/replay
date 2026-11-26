// The one renderer (F-147 D3, "Rendering"): every string of a turn goes through Mustache, with
// HTML escaping off.

import Mustache from 'mustache';

/** Mustache's config: values go in as they are, with no HTML escaping. */
const CONFIG = { escape: String };

/**
 * Render every string in a value: a string, or each string inside an array or an object, at any
 * depth. Object keys and values that are not strings stay as they are.
 *
 * @template T
 * @param {T} value
 * @param {Record<string, unknown>} vars the named groups of the entry's `match`, and `script_dir`
 * @returns {T}
 */
export function render(value, vars) {
  if (typeof value === 'string') return /** @type {T} */ (Mustache.render(value, vars, {}, CONFIG));
  if (Array.isArray(value)) return /** @type {T} */ (value.map((item) => render(item, vars)));
  if (value !== null && typeof value === 'object') {
    return /** @type {T} */ (Object.fromEntries(Object.entries(value).map(([k, v]) => [k, render(v, vars)])));
  }
  return value;
}
