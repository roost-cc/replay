import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from '../src/render.js';

test('render renders every string of a nested result, and nothing else', () => {
  const vars = { id: 'S-1', script_dir: '/scripts' };
  assert.deepEqual(
    render({ id: '{{id}}', n: 3, ok: true, none: null, list: ['{{script_dir}}/a', 2], deep: { x: 'at {{id}}' } }, vars),
    { id: 'S-1', n: 3, ok: true, none: null, list: ['/scripts/a', 2], deep: { x: 'at S-1' } },
  );
});

test('render does not escape HTML', () => {
  assert.equal(render('{{t}} & <{{t}}>', { t: 'a & b' }), 'a & b & <a & b>');
});

test('render renders an unknown or unmatched variable as the empty string', () => {
  assert.equal(render('[{{gone}}]', { gone: undefined }), '[]');
});
