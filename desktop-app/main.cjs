const { app, BrowserWindow, dialog, ipcMain, safeStorage, shell, protocol } = require('electron');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const fs = require('node:fs/promises');
const path = require('node:path');
const { exec } = require('node:child_process');
const { promisify } = require('node:util');
const execAsync = promisify(exec);
const { isInside, normalizeProviderBaseUrl, completionEndpoint, isAllowedModelPage } = require('./safety.cjs');
const { randomToken, createPkce, safeEqual, verifyOidcToken } = require('./auth.cjs');
const http = require('node:http');
const { randomUUID } = require('node:crypto');

const APP_ORIGIN = 'app://genisi';
let mainWindow;
let workspaceRoot = '';
let configFile = '';
let prefs = { provider: 'ollama', lastProvider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5-coder:7b', chatgptModel: '', encryptedKey: '', encryptedKeyBaseUrl: '', chatgptEncrypted: '', chatgptHostId: '' };

async function safeWorkspacePath(inputPath, mustExist = false) {
  if (!workspaceRoot || typeof inputPath !== 'string' || !inputPath.trim()) throw new Error('افتح مجلداً أولاً.');
  const candidate = path.resolve(workspaceRoot, inputPath);
  if (!isInside(workspaceRoot, candidate)) throw new Error('المسار خارج مجلد المشروع.');
  let resolved;
  if (mustExist) {
    resolved = await fs.realpath(candidate);
  } else {
    const parent = await fs.realpath(path.dirname(candidate));
    resolved = path.join(parent, path.basename(candidate));
  }
  if (!isInside(workspaceRoot, resolved)) throw new Error('المسار يشير خارج مجلد المشروع.');
  return resolved;
}

function secureStorageAvailable() {
  if (!safeStorage.isEncryptionAvailable()) return false;
  if (process.platform === 'linux' && typeof safeStorage.getSelectedStorageBackend === 'function') {
    try { if (safeStorage.getSelectedStorageBackend() === 'basic_text') return false; } catch { return false; }
  }
  return true;
}
function getApiKey() {
  if (!prefs.encryptedKey || prefs.encryptedKeyBaseUrl !== prefs.baseUrl || !secureStorageAvailable()) return '';
  try { return safeStorage.decryptString(Buffer.from(prefs.encryptedKey, 'base64')); } catch { return ''; }
}

async function loadPrefs() {
  try {
    configFile = path.join(app.getPath('userData'), 'desktop-settings.json');
    const loaded = JSON.parse(await fs.readFile(configFile, 'utf8'));
    prefs = { ...prefs, ...loaded };
    workspaceRoot = typeof prefs.workspaceRoot === 'string' ? prefs.workspaceRoot : '';
  } catch { /* first launch */ }
}

async function savePrefs() {
  if (!configFile) configFile = path.join(app.getPath('userData'), 'desktop-settings.json');
  await fs.mkdir(path.dirname(configFile), { recursive: true });
  await fs.writeFile(configFile, JSON.stringify(prefs, null, 2), { mode: 0o600 });
}

function readChatGPTAccount() {
  if (!prefs.chatgptEncrypted || !secureStorageAvailable()) return null;
  try { return JSON.parse(safeStorage.decryptString(Buffer.from(prefs.chatgptEncrypted, 'base64'))); } catch { return null; }
}
function providerState() {
  const account = readChatGPTAccount();
  return {
    provider: prefs.provider, lastProvider: prefs.lastProvider || 'ollama',
    baseUrl: prefs.baseUrl, model: prefs.provider === 'chatgpt-plan' ? prefs.chatgptModel : prefs.model,
    localModel: prefs.model, hasApiKey: Boolean(prefs.encryptedKey && prefs.encryptedKeyBaseUrl === prefs.baseUrl),
    secureStorageAvailable: secureStorageAvailable(),
    chatgpt: account ? { connected: true, email: account.email, scopes: account.scopes } : { connected: false }
  };
}
async function saveChatGPTAccount(account) {
  if (!secureStorageAvailable()) throw new Error('التخزين الآمن غير متاح. لم يتم حفظ رموز ChatGPT.');
  prefs.chatgptEncrypted = safeStorage.encryptString(JSON.stringify(account)).toString('base64');
  await savePrefs();
}
async function openIdConfiguration() {
  const response = await fetch('https://auth.openai.com/.well-known/openid-configuration', { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('تعذر تحميل إعدادات تسجيل الدخول الرسمية من OpenAI.');
  const metadata = await response.json();
  if (metadata.issuer !== 'https://auth.openai.com') throw new Error('مصدر OpenID غير مطابق.');
  for (const endpoint of [metadata.token_endpoint, metadata.jwks_uri, metadata.revocation_endpoint]) {
    if (endpoint) { const url = new URL(endpoint); if (url.protocol !== 'https:' || url.hostname !== 'auth.openai.com') throw new Error('نقطة OpenID غير موثوقة.'); }
  }
  return metadata;
}
async function beginChatGPTSignIn() {
  if (!secureStorageAvailable()) throw new Error('يتطلب ربط ChatGPT مخزن أسرار آمن من نظام التشغيل.');
  const metadata = await openIdConfiguration();
  const existingAccount = readChatGPTAccount();
  if (!prefs.chatgptHostId) { prefs.chatgptHostId = `urn:uuid:${randomUUID()}`; await savePrefs(); }
  const state = randomToken(); const nonce = randomToken(); const { verifier, challenge } = createPkce();
  const listener = await new Promise((resolve, reject) => {
    const server = http.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
  const redirectUri = `http://127.0.0.1:${listener.port}/auth/callback`;
  const callbackResult = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { server.close(); reject(new Error('انتهت مهلة تسجيل الدخول. حاول مرة أخرى.')); }, 5 * 60 * 1000);
    const server = listener.server;
    server.removeAllListeners('request');
    server.on('request', (request, response) => {
      const url = new URL(request.url, redirectUri);
      if (request.method !== 'GET' || url.pathname !== '/auth/callback') { response.writeHead(404).end('Not found'); return; }
      if (!safeEqual(url.searchParams.get('state'), state)) { response.writeHead(400).end('Invalid sign-in state.'); clearTimeout(timeout); server.close(); reject(new Error('تعذر التحقق من state.')); return; }
      if (url.searchParams.get('error')) { response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<meta charset="utf-8"><p>أُلغي تسجيل الدخول. عد إلى Genisi Ai.</p>'); clearTimeout(timeout); server.close(); reject(new Error('أُلغي تسجيل الدخول أو لم تتم الموافقة.')); return; }
      const code = url.searchParams.get('code'); const returnedClientId = url.searchParams.get('client_id');
      if (!code || (existingAccount ? (returnedClientId && returnedClientId !== existingAccount.clientId) : !returnedClientId)) { response.writeHead(400).end('Missing or mismatched registration.'); clearTimeout(timeout); server.close(); reject(new Error('لم يرجع OpenAI رمز التفويض أو معرّف التسجيل المطابق.')); return; }
      const clientId = returnedClientId || existingAccount.clientId;
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end('<!doctype html><meta charset="utf-8"><title>Genisi Ai</title><body style="font:16px sans-serif;background:#10131a;color:#eee;padding:3rem;text-align:center"><h2>اكتمل تسجيل الدخول بأمان</h2><p>يمكنك العودة إلى Genisi Ai Desktop.</p></body>');
      clearTimeout(timeout); server.close(); resolve({ code, clientId });
    });
    server.on('error', (error) => { clearTimeout(timeout); reject(error); });
  });
  const authUrl = new URL('https://auth.openai.com/api/accounts/authorize');
  const params = {
    client_id: existingAccount?.clientId || 'dynamic_agent_client', ext_agent_host_id: prefs.chatgptHostId,
    response_type: 'code', redirect_uri: redirectUri,
    scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
    resource: 'https://api.openai.com/v1', state, nonce, code_challenge_method: 'S256', code_challenge: challenge
  };
  if (existingAccount) {
    if (existingAccount.idToken) params.id_token_hint = existingAccount.idToken;
    if (existingAccount.email) params.login_hint = existingAccount.email;
  } else {
    params.agent_name_hint = 'Genisi Ai Desktop';
  }
  for (const [key, value] of Object.entries(params)) authUrl.searchParams.set(key, value);
  try { await shell.openExternal(authUrl.toString()); } catch (error) { listener.server.close(); throw error; }
  const { code, clientId } = await callbackResult;
  if (!clientId || clientId === 'dynamic_agent_client' || !/^[A-Za-z0-9._~-]{8,200}$/.test(clientId)) throw new Error('لم يرجع التسجيل معرّف تطبيق OpenAI صالحاً.');
  const tokenResponse = await fetch('https://auth.openai.com/api/accounts/oauth/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: redirectUri, resource: 'https://api.openai.com/v1' })
  });
  const tokenText = await tokenResponse.text(); let tokenData;
  try { tokenData = JSON.parse(tokenText); } catch { throw new Error('رد token endpoint غير صالح.'); }
  if (!tokenResponse.ok) throw new Error(`فشل استبدال التفويض (${tokenResponse.status}). أعد المحاولة.`);
  if (!tokenData.id_token || !tokenData.access_token || !tokenData.refresh_token) throw new Error('لم يرجع OpenAI رموز جلسة كاملة. لم يتم حفظ الحساب.');
  const scopes = String(tokenData.scope || '').split(/\s+/).filter(Boolean);
  if (!scopes.includes('chatgpt.tokens.use.direct') || !scopes.includes('resource.invoke')) throw new Error('لم تُمنح صلاحية استخدام خطة ChatGPT. لم تُحفظ الرموز.');
  const jwksResponse = await fetch(metadata.jwks_uri, { signal: AbortSignal.timeout(15000) });
  if (!jwksResponse.ok) throw new Error('تعذر تحميل مفاتيح التحقق من OpenAI.');
  const jwks = await jwksResponse.json();
  const claims = verifyOidcToken(tokenData.id_token, { jwks, clientId, nonce });
  const account = {
    clientId, hostId: prefs.chatgptHostId, subject: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : '',
    idToken: tokenData.id_token, accessToken: tokenData.access_token, refreshToken: tokenData.refresh_token,
    expiresAt: Date.now() + Number(tokenData.expires_in || 3600) * 1000, scopes
  };
  await saveChatGPTAccount(account);
  return { connected: true, email: account.email, scopes: account.scopes };
}

async function refreshChatGPTToken(account) {
  if (account.expiresAt > Date.now() + 90_000) return account;
  if (!account.refreshToken) throw new Error('انتهت صلاحية جلسة ChatGPT. أعد تسجيل الدخول.');
  const response = await fetch('https://auth.openai.com/api/accounts/oauth/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: account.clientId, refresh_token: account.refreshToken, resource: 'https://api.openai.com/v1' })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error('انتهت جلسة ChatGPT. أعد تسجيل الدخول من الإعدادات.');
  account.accessToken = data.access_token; account.refreshToken = data.refresh_token || account.refreshToken;
  account.idToken = data.id_token || account.idToken; account.expiresAt = Date.now() + Number(data.expires_in || 3600) * 1000;
  account.scopes = String(data.scope || account.scopes.join(' ')).split(/\s+/).filter(Boolean);
  await saveChatGPTAccount(account);
  return account;
}

async function chatWithChatGPTPlan(messages) {
  let account = readChatGPTAccount();
  if (!account || !account.scopes?.includes('chatgpt.tokens.use.direct')) throw new Error('اربط حساب ChatGPT وامنح إذن استخدام الخطة أولاً.');
  account = await refreshChatGPTToken(account);
  const system = messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n\n');
  const input = messages.filter((message) => message.role !== 'system').map(({ role, content }) => ({ role, content }));
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST', headers: { authorization: `Bearer ${account.accessToken}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(120000),
    body: JSON.stringify({ model: prefs.chatgptModel, instructions: system, input, store: false, stream: true })
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`تعذر إكمال طلب ChatGPT (${response.status}): ${detail}`);
  }
  if (!response.body) throw new Error('استجابة البث غير متاحة في هذا النظام.');
  const reader = response.body.getReader(); const decoder = new TextDecoder();
  let buffer = ''; let text = ''; let completed = false;
  const consume = (eventBlock) => {
    const data = eventBlock.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
    if (!data || data === '[DONE]') return;
    let event; try { event = JSON.parse(data); } catch { return; }
    if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') text += event.delta;
    if (event.type === 'response.completed') completed = true;
    if (event.type === 'response.failed' || event.type === 'error') throw new Error(event.response?.error?.message || event.error?.message || 'فشل طلب Responses API.');
  };
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const blocks = buffer.split(/\r?\n\r?\n/); buffer = blocks.pop() || '';
    for (const block of blocks) consume(block);
    if (done) break;
  }
  if (buffer.trim()) consume(buffer);
  if (!completed) throw new Error('انتهى البث دون حدث اكتمال؛ لم يتم حفظ الاستجابة.');
  return text;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1500, height: 960, minWidth: 1000, minHeight: 680,
    backgroundColor: '#1e1e1e', title: 'Genisi Ai',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${APP_ORIGIN}/`)) event.preventDefault();
  });
  mainWindow.webContents.on('did-finish-load', async () => {
    try {
      const integration = await fs.readFile(path.join(__dirname, 'integration.js'), 'utf8');
      await mainWindow.webContents.executeJavaScript(integration);
    } catch (error) { console.error('Genisi UI integration failed:', error); }
  });
  mainWindow.loadURL(`${APP_ORIGIN}/design.html`);
}

app.whenReady().then(async () => {
  await loadPrefs();
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    const requested = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const file = path.resolve(__dirname, `.${requested}`);
    if (!isInside(__dirname, file)) return new Response('Not found', { status: 404 });
    return netFetchFile(file);
  });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch((error) => { dialog.showErrorBox('Genisi Ai', error.message); app.quit(); });

async function netFetchFile(file) {
  try {
    const data = await fs.readFile(file);
    const ext = path.extname(file).toLowerCase();
    const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
    return new Response(data, { headers: { 'content-type': types[ext] || 'application/octet-stream' } });
  } catch { return new Response('Not found', { status: 404 }); }
}

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

function register(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame?.url?.startsWith(APP_ORIGIN) !== true) {
      throw new Error('طلب غير مصرح به.');
    }
    return handler(...args);
  });
}

register('workspace:open', async () => {
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] });
  if (result.canceled || !result.filePaths[0]) return null;
  workspaceRoot = await fs.realpath(result.filePaths[0]);
  prefs.workspaceRoot = workspaceRoot;
  await savePrefs();
  return { path: workspaceRoot, name: path.basename(workspaceRoot) };
});

register('workspace:current', () => workspaceRoot ? ({ path: workspaceRoot, name: path.basename(workspaceRoot) }) : null);

register('workspace:choose-file', async () => {
  if (!workspaceRoot) throw new Error('افتح مجلداً أولاً.');
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'اختر ملفاً من مساحة العمل', defaultPath: workspaceRoot, properties: ['openFile']
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const selected = await fs.realpath(result.filePaths[0]);
  if (!isInside(workspaceRoot, selected)) throw new Error('اختر ملفاً داخل مجلد المشروع المفتوح فقط.');
  const stat = await fs.stat(selected);
  if (!stat.isFile() || stat.size > 1_500_000) throw new Error('الملف غير نصي أو أكبر من 1.5 ميغابايت.');
  return path.relative(workspaceRoot, selected).split(path.sep).join('/');
});

register('workspace:tree', async () => {
  if (!workspaceRoot) return [];
  const excluded = new Set(['.git', 'node_modules', '.next', 'dist', 'build', '.venv', 'venv', 'target', 'coverage']);
  let count = 0;
  async function walk(absDir, relDir = '', depth = 0) {
    if (depth > 5 || count > 700) return [];
    let entries;
    try { entries = await fs.readdir(absDir, { withFileTypes: true }); } catch { return []; }
    const result = [];
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;
      if (excluded.has(entry.name) || entry.isSymbolicLink()) continue;
      const relPath = path.posix.join(relDir.split(path.sep).join('/'), entry.name);
      count++;
      if (entry.isDirectory()) result.push({ name: entry.name, path: relPath, type: 'directory', children: await walk(path.join(absDir, entry.name), relPath, depth + 1) });
      else result.push({ name: entry.name, path: relPath, type: 'file' });
      if (count > 700) break;
    }
    return result;
  }
  return walk(workspaceRoot);
});

register('workspace:read', async (relativePath) => {
  const file = await safeWorkspacePath(relativePath, true);
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > 1_500_000) throw new Error('الملف غير نصي أو أكبر من 1.5 ميغابايت.');
  return fs.readFile(file, 'utf8');
});

register('workspace:write', async ({ relativePath, content }) => {
  if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > 1_500_000) throw new Error('محتوى الملف كبير جداً.');
  const file = await safeWorkspacePath(relativePath, true);
  const result = await dialog.showMessageBox(mainWindow, {
    type: 'warning', buttons: ['حفظ التغييرات', 'إلغاء'], defaultId: 1, cancelId: 1,
    title: 'تأكيد تعديل ملف', message: `هل تريد حفظ التعديلات في ${relativePath}؟`,
    detail: 'سيتم تعديل الملف داخل مجلد المشروع المحلي فقط.'
  });
  if (result.response !== 0) return false;
  await fs.writeFile(file, content, 'utf8');
  return true;
});

register('workspace:search', async ({ query }) => {
  const needle = String(query || '').trim().slice(0, 120).toLowerCase();
  if (!needle) return [];
  // Search remains bounded by the currently opened workspace and skips binary/large files.
  const matches = [];
  const walk = async (nodes) => {
    for (const node of nodes) {
      if (node.type === 'directory') await walk(node.children || []);
      else if (matches.length < 50 && /\.(js|jsx|ts|tsx|py|html|css|json|md|yml|yaml|java|kt|go|rs|txt|toml|sh)$/i.test(node.name)) {
        try {
          const file = await safeWorkspacePath(node.path, true);
          const stat = await fs.stat(file);
          if (!stat.isFile() || stat.size > 512_000) continue;
          const text = await fs.readFile(file, 'utf8');
          const line = text.split(/\r?\n/).findIndex((v) => v.toLowerCase().includes(needle));
          if (line >= 0) matches.push({ path: node.path, line: line + 1, preview: text.split(/\r?\n/)[line].trim().slice(0, 150) });
        } catch { /* unreadable file */ }
      }
    }
  };
  const nodes = await (async () => {
    if (!workspaceRoot) return [];
    const excluded = new Set(['.git', 'node_modules', '.next', 'dist', 'build', '.venv', 'venv', 'target', 'coverage']);
    let count = 0;
    async function list(dir, rel = '', depth = 0) {
      if (depth > 5 || count > 700) return [];
      const out = [];
      for (const ent of (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a,b)=>Number(b.isDirectory())-Number(a.isDirectory())||a.name.localeCompare(b.name))) {
        if (ent.name.startsWith('.') || excluded.has(ent.name) || ent.isSymbolicLink()) continue;
        const p = path.posix.join(rel.split(path.sep).join('/'), ent.name); count++;
        out.push(ent.isDirectory() ? { type: 'directory', children: await list(path.join(dir, ent.name), p, depth + 1) } : { type: 'file', name: ent.name, path: p });
        if (count > 700) break;
      }
      return out;
    }
    return list(workspaceRoot);
  })();
  await walk(nodes);
  return matches;
});

register('models:open-page', async (rawUrl) => {
  if (!isAllowedModelPage(rawUrl)) throw new Error('يُسمح بفتح صفحات Hugging Face المدرجة فقط.');
  await shell.openExternal(rawUrl);
  return true;
});

register('provider:get', () => providerState());
register('chatgpt:connect', () => beginChatGPTSignIn());
register('chatgpt:use-plan', async (model) => {
  const account = readChatGPTAccount();
  if (!account || !account.scopes?.includes('chatgpt.tokens.use.direct')) throw new Error('يجب ربط حساب ChatGPT والموافقة على استخدام الخطة أولاً.');
  const selected = String(model || '').trim();
  if (!/^[A-Za-z0-9._/-]{1,180}$/.test(selected)) throw new Error('معرّف نموذج ChatGPT غير صالح.');
  prefs.chatgptModel = selected; prefs.provider = 'chatgpt-plan'; await savePrefs();
  return providerState();
});
register('chatgpt:models', async () => {
  let account = readChatGPTAccount();
  if (!account) throw new Error('سجّل الدخول إلى ChatGPT أولاً.');
  account = await refreshChatGPTToken(account);
  const response = await fetch('https://api.openai.com/v1/models', { headers: { authorization: `Bearer ${account.accessToken}` }, signal: AbortSignal.timeout(20000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`تعذر تحميل نماذج حساب ChatGPT (${response.status}).`);
  const models = Array.isArray(body.models) ? body.models.filter((model) => model.visibility === 'list' && model.slug).map((model) => ({ id: model.slug, name: model.display_name || model.slug })) : [];
  return models;
});
register('chatgpt:disconnect', async () => {
  const account = readChatGPTAccount(); let revoked = false;
  if (account?.refreshToken) {
    try {
      const metadata = await openIdConfiguration();
      const response = await fetch(metadata.revocation_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(12000), body: new URLSearchParams({ token: account.refreshToken, token_type_hint: 'refresh_token', client_id: account.clientId }) });
      revoked = response.ok;
    } catch { revoked = false; }
  }
  prefs.chatgptEncrypted = '';
  if (prefs.provider === 'chatgpt-plan') prefs.provider = prefs.lastProvider || 'ollama';
  await savePrefs();
  return { disconnected: true, revoked };
});

register('provider:save', async ({ provider, baseUrl, model, apiKey, clearApiKey }) => {
  const cleanUrl = normalizeProviderBaseUrl(baseUrl);
  const key = String(apiKey ?? '');
  if (key && !secureStorageAvailable()) throw new Error('التخزين الآمن غير متاح على هذا النظام؛ لم يتم حفظ المفتاح.');
  const providerId = String(provider || 'openai-compatible').slice(0, 40);
  if (!['ollama', 'lmstudio', 'openai-compatible', 'openai-api'].includes(providerId)) throw new Error('نوع المزود غير مدعوم.');
  prefs.provider = providerId; prefs.lastProvider = providerId;
  if (clearApiKey === true) { prefs.encryptedKey = ''; prefs.encryptedKeyBaseUrl = ''; }
  if (key) {
    prefs.encryptedKey = safeStorage.encryptString(key).toString('base64');
    prefs.encryptedKeyBaseUrl = cleanUrl;
  } else if (prefs.encryptedKeyBaseUrl && prefs.encryptedKeyBaseUrl !== cleanUrl) {
    prefs.encryptedKey = ''; prefs.encryptedKeyBaseUrl = '';
  }
  prefs.baseUrl = cleanUrl;
  prefs.model = String(model || '').slice(0, 120);
  await savePrefs();
  return providerState();
});

register('provider:chat', async ({ messages }) => {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 40) throw new Error('سجل المحادثة غير صالح.');
  const safeMessages = messages.map((message) => {
    if (!message || !['system', 'user', 'assistant'].includes(message.role) || typeof message.content !== 'string') throw new Error('تنسيق الرسائل غير صالح.');
    return { role: message.role, content: message.content.slice(0, 16000) };
  });
  if (prefs.provider === 'chatgpt-plan') return chatWithChatGPTPlan(safeMessages);
  if (!prefs.baseUrl || !prefs.model) throw new Error('اضبط مزود النموذج أولاً من الإعدادات.');
  const endpoint = completionEndpoint(prefs.baseUrl);
  const headers = { 'content-type': 'application/json' };
  const key = getApiKey();
  if (key) headers.authorization = `Bearer ${key}`;
  const response = await fetch(endpoint, {
    method: 'POST', headers, signal: AbortSignal.timeout(120000),
    body: JSON.stringify({ model: prefs.model, messages: safeMessages, stream: false })
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`المزود أعاد ${response.status}: ${body.slice(0, 500)}`);
  let parsed;
  try { parsed = JSON.parse(body); } catch { throw new Error('رد المزود ليس JSON صالحاً.'); }
  const content = parsed?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('لم يرجع المزود نص إجابة متوافقاً.');
  return content;
});

register('terminal:run', async ({ command }) => {
  const cmd = String(command || '').trim().slice(0, 2000);
  if (!cmd || !workspaceRoot) throw new Error('افتح مشروعاً واكتب أمراً أولاً.');
  const confirm = await dialog.showMessageBox(mainWindow, {
    type: 'warning', buttons: ['تنفيذ مرة واحدة', 'إلغاء'], defaultId: 1, cancelId: 1,
    title: 'تأكيد أمر محلي', message: 'هل تسمح بتنفيذ هذا الأمر على جهازك؟', detail: `المجلد: ${workspaceRoot}\n\n${cmd}\n\nأي أمر تكتبه هنا يعمل بصلاحيات المستخدم الحالي.`
  });
  if (confirm.response !== 0) return { canceled: true, output: '' };
  try {
    const { stdout, stderr } = await execAsync(cmd, { cwd: workspaceRoot, timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true });
    return { canceled: false, output: [stdout, stderr].filter(Boolean).join('\n').slice(0, 12000) || '(اكتمل الأمر من دون مخرجات)' };
  } catch (error) {
    return { canceled: false, output: `${error.stdout || ''}${error.stderr || ''}\n${error.killed ? 'تجاوز الأمر حد 30 ثانية.' : error.message}`.slice(0, 12000) };
  }
});

