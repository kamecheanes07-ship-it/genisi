const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { isInside, normalizeProviderBaseUrl, completionEndpoint } = require('../safety.cjs');

test('workspace boundary accepts root and its descendants only', () => {
  const root = path.resolve('/workspace/project');
  assert.equal(isInside(root, root), true);
  assert.equal(isInside(root, path.join(root, 'src', 'app.ts')), true);
  assert.equal(isInside(root, path.resolve(root, '..', 'secret.txt')), false);
});

test('provider URLs only allow http and https without embedded credentials', () => {
  assert.equal(normalizeProviderBaseUrl(' http://127.0.0.1:11434/v1/// '), 'http://127.0.0.1:11434/v1');
  assert.throws(() => normalizeProviderBaseUrl('file:///tmp/key'), /HTTP أو HTTPS/);
  assert.throws(() => normalizeProviderBaseUrl('https://user:pass@example.com/v1'), /بيانات دخول/);
  assert.throws(() => normalizeProviderBaseUrl('https://api.example/v1?key=bad'), /معاملات الاستعلام/);
  assert.throws(() => normalizeProviderBaseUrl('http://192.168.1.5:8000/v1'), /HTTPS/);
  assert.equal(normalizeProviderBaseUrl('http://[::1]:1234/v1'), 'http://[::1]:1234/v1');
});

test('completion endpoint does not duplicate a user-supplied suffix', () => {
  assert.equal(completionEndpoint('https://api.openai.com/v1'), 'https://api.openai.com/v1/chat/completions');
  assert.equal(completionEndpoint('http://localhost:1234/v1/chat/completions'), 'http://localhost:1234/v1/chat/completions');
});
