const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { randomToken, createPkce, safeEqual, verifyOidcToken } = require('../auth.cjs');

test('PKCE uses a URL-safe verifier and S256 challenge', () => {
  const { verifier, challenge } = createPkce();
  assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
  assert.match(challenge, /^[A-Za-z0-9_-]+$/);
  assert.equal(challenge, crypto.createHash('sha256').update(verifier).digest('base64url'));
  assert.equal(randomToken(12).length, 16);
});

test('OIDC validation checks signature, issuer, audience, expiry, nonce and subject', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' });
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'unit-test' })).toString('base64url');
  const claims = Buffer.from(JSON.stringify({ iss: 'https://auth.openai.com', aud: 'oaiapp_test', exp: 2000000000, nonce: 'nonce-test', sub: 'account-42', email: 'test@example.com' })).toString('base64url');
  const body = `${header}.${claims}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url');
  const token = `${body}.${signature}`;
  const opts = { jwks: { keys: [{ ...jwk, kid: 'unit-test', alg: 'RS256' }] }, clientId: 'oaiapp_test', nonce: 'nonce-test', now: 1900000000000 };
  assert.equal(verifyOidcToken(token, opts).sub, 'account-42');
  assert.throws(() => verifyOidcToken(token, { ...opts, nonce: 'wrong' }), /nonce/);
  assert.throws(() => verifyOidcToken(token, { ...opts, clientId: 'another-app' }), /جمهور/);
  const altered = `${header}.${Buffer.from(JSON.stringify({ iss: 'https://auth.openai.com', aud: 'oaiapp_test', exp: 2000000000, nonce: 'nonce-test', sub: 'fake' })).toString('base64url')}.${signature}`;
  assert.throws(() => verifyOidcToken(altered, opts), /توقيع/);
  assert.equal(safeEqual('a', 'a'), true);
  assert.equal(safeEqual('a', 'b'), false);
});
