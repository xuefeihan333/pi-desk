import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLanguage, tokenizeCode } from './code-highlight.mjs';

test('normalizeLanguage maps common aliases and strips language- prefix', () => {
  assert.equal(normalizeLanguage('language-JS'), 'javascript');
  assert.equal(normalizeLanguage('mjs'), 'javascript');
  assert.equal(normalizeLanguage('ts'), 'typescript');
  assert.equal(normalizeLanguage('py'), 'python');
  assert.equal(normalizeLanguage('pwsh'), 'powershell');
  assert.equal(normalizeLanguage('yml'), 'yaml');
  assert.equal(normalizeLanguage(''), '');
});

test('tokenizeCode returns empty array for empty input and caps huge code blocks', () => {
  assert.deepEqual(tokenizeCode(''), []);
  const huge = 'const x = 1;\n'.repeat(3000);
  assert.ok(huge.length > 30000);
  assert.deepEqual(tokenizeCode(huge, 'js'), [{ type: 'plain', value: huge }]);
});

test('tokenizeCode classifies keywords, strings, comments, numbers, types, and functions', () => {
  const tokens = tokenizeCode('const n = 42; // note\nfoo(Bar)', 'js');
  assert.ok(tokens.some((t) => t.type === 'keyword' && t.value === 'const'));
  assert.ok(tokens.some((t) => t.type === 'number' && t.value === '42'));
  assert.ok(tokens.some((t) => t.type === 'comment' && t.value === '// note'));
  assert.ok(tokens.some((t) => t.type === 'fn' && t.value === 'foo'));
  assert.ok(tokens.some((t) => t.type === 'type' && t.value === 'Bar'));
});

test('tokenizeCode distinguishes JSON keys from string values', () => {
  const tokens = tokenizeCode('{"name": "pi-desk"}', 'json');
  assert.ok(tokens.some((t) => t.type === 'prop' && t.value === '"name"'));
  assert.ok(tokens.some((t) => t.type === 'string' && t.value === '"pi-desk"'));
});

test('tokenizeCode handles shell #, SQL --, and HTML <!-- --> comments', () => {
  assert.ok(tokenizeCode('# hi\necho 1', 'bash').some((t) => t.type === 'comment' && t.value === '# hi'));
  assert.ok(tokenizeCode('-- note\nSELECT 1', 'sql').some((t) => t.type === 'comment' && t.value === '-- note'));
  assert.ok(tokenizeCode('<!-- c --><div>', 'html').some((t) => t.type === 'comment' && t.value === '<!-- c -->'));
});
