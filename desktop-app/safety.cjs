const path = require('node:path');

function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function normalizeProviderBaseUrl(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch { throw new Error('اكتب رابطاً صحيحاً للمزود.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('يسمح فقط برابط HTTP أو HTTPS من دون بيانات دخول مضمنة.');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '::1'].includes(host)) throw new Error('استخدم HTTPS للمزودات البعيدة؛ HTTP مسموح لخدمات هذا الجهاز فقط.');
  if (url.search || url.hash) throw new Error('احذف معاملات الاستعلام أو الجزء الملحق من عنوان المزود.');
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/$/, '');
}

function completionEndpoint(baseUrl) {
  const normalized = normalizeProviderBaseUrl(baseUrl);
  return normalized.endsWith('/chat/completions') ? normalized : `${normalized}/chat/completions`;
}

module.exports = { isInside, normalizeProviderBaseUrl, completionEndpoint };
