const crypto = require('node:crypto');

const base64url = (input) => Buffer.from(input).toString('base64url');
function randomToken(bytes = 32) { return base64url(crypto.randomBytes(bytes)); }
function createPkce() {
  const verifier = randomToken(48);
  return { verifier, challenge: base64url(crypto.createHash('sha256').update(verifier).digest()) };
}
function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function verifyOidcToken(token, { jwks, clientId, nonce, issuer = 'https://auth.openai.com', now = Date.now() }) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('رمز الهوية ليس JWT صالحاً.');
  let header; let claims;
  try { header = JSON.parse(Buffer.from(parts[0], 'base64url').toString()); claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString()); }
  catch { throw new Error('تعذر قراءة رمز الهوية.'); }
  if (!['RS256', 'ES256'].includes(header.alg)) throw new Error('خوارزمية توقيع رمز الهوية غير مدعومة.');
  const jwk = (jwks?.keys || []).find((key) => key.kid === header.kid && (!key.alg || key.alg === header.alg));
  if (!jwk) throw new Error('مفتاح توقيع OpenAI غير موجود.');
  let publicKey;
  try { publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' }); }
  catch { throw new Error('مفتاح توقيع OpenAI غير صالح.'); }
  const signature = Buffer.from(parts[2], 'base64url');
  const options = header.alg === 'ES256' ? { key: publicKey, dsaEncoding: 'ieee-p1363' } : publicKey;
  const validSignature = crypto.verify(header.alg === 'RS256' ? 'RSA-SHA256' : 'sha256', Buffer.from(`${parts[0]}.${parts[1]}`), options, signature);
  if (!validSignature) throw new Error('توقيع رمز الهوية غير صحيح.');
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== issuer || !audiences.includes(clientId)) throw new Error('جهة إصدار أو جمهور رمز الهوية غير مطابق.');
  if (audiences.length > 1 && claims.azp !== clientId) throw new Error('المستفيد المصرح به غير مطابق.');
  if (!Number.isFinite(claims.exp) || claims.exp <= Math.floor(now / 1000)) throw new Error('انتهت صلاحية رمز الهوية.');
  if (claims.nbf && claims.nbf > Math.floor(now / 1000) + 60) throw new Error('رمز الهوية لم يصبح صالحاً بعد.');
  if (!safeEqual(claims.nonce, nonce)) throw new Error('قيمة nonce لا تطابق طلب تسجيل الدخول.');
  if (typeof claims.sub !== 'string' || claims.sub.length < 1) throw new Error('هوية الحساب لا تحتوي معرّفاً ثابتاً.');
  return claims;
}
module.exports = { randomToken, createPkce, safeEqual, verifyOidcToken };
