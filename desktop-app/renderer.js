const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const hasBridge = Boolean(window.genisi);
const state = {
  workspace: null, files: [], activeFile: '', originalText: '', dirty: false, provider: null,
  attachedPath: '', tasks: [], activeTask: '', busy: false, toastTimer: null
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}
function showToast(message, error = false) {
  const toast = $('#toast'); toast.textContent = message; toast.classList.toggle('error', error); toast.classList.remove('hidden');
  clearTimeout(state.toastTimer); state.toastTimer = setTimeout(() => toast.classList.add('hidden'), 2600);
}
function setWorkspace(workspace) {
  state.workspace = workspace;
  $('#workspace-name').textContent = workspace?.name || 'افتح مجلداً محلياً';
  $('#workspace-path').textContent = workspace?.path || 'كل الملفات تبقى على جهازك';
  $('#top-project').textContent = workspace?.name || 'بدون مشروع';
  $('#status-project').textContent = workspace?.name || 'لا يوجد مشروع';
  $('#context-project').textContent = workspace?.name || 'محادثة مستقلة';
  $('#assistant-context').querySelector('small').textContent = workspace ? 'لا توجد ملفات مرفقة تلقائياً' : 'لم يتم إرفاق ملفات بالسياق';
  if (workspace) refreshTree();
  else { state.files = []; renderTree(); }
}
async function openWorkspace() {
  if (!hasBridge) return showToast('اختيار المجلد المحلي متاح داخل تطبيق Windows.', true);
  if (state.dirty && !confirm('هناك تغييرات غير محفوظة. هل تريد متابعة اختيار مجلد آخر؟')) return;
  try {
    const result = await window.genisi.openWorkspace();
    if (result) {
      if (state.workspace?.path !== result.path) {
        state.activeFile = ''; state.attachedPath = ''; state.dirty = false; state.originalText = '';
        $('#editor-content .welcome').classList.remove('hidden'); $('#code-editor-wrap').classList.add('hidden');
        $('#tab-name').textContent = 'ابدأ من هنا'; $('#dirty-dot').classList.remove('visible');
        $('#attach-file').innerHTML = '<span>＋</span> إرفاق الملف المفتوح'; $('#context-count').textContent = '0 ملف';
      }
      setWorkspace(result); showToast(`تم فتح ${result.name} محلياً`);
    }
  }
  catch (error) { showToast(error.message || 'تعذر فتح المجلد', true); }
}
async function refreshTree() {
  if (!hasBridge || !state.workspace) return;
  try { state.files = await window.genisi.getFileTree(); renderTree(); }
  catch (error) { showToast(error.message, true); }
}
function flatten(nodes, out = []) { for (const n of nodes) { out.push(n); if (n.children) flatten(n.children, out); } return out; }
function renderTree(filter = $('#file-filter').value.toLowerCase().trim()) {
  const root = $('#tree-root');
  if (!state.workspace) {
    root.innerHTML = '<div class="empty-files"><span>⌂</span><b>افتح مشروعاً للبدء</b><small>استعرض ملفاتك دون رفعها إلى السحابة</small><button class="subtle-button" id="open-workspace-empty">اختيار مجلد</button></div>';
    $('#open-workspace-empty')?.addEventListener('click', openWorkspace); return;
  }
  const nodes = flatten(state.files);
  if (filter) {
    const filtered = nodes.filter((node) => node.type === 'file' && `${node.name} ${node.path}`.toLowerCase().includes(filter)).slice(0, 250);
    root.innerHTML = filtered.length ? filtered.map((node) => `<button class="tree-entry ${node.path === state.activeFile ? 'selected' : ''}" data-file="${escapeHtml(node.path)}"><span class="tree-arrow"></span><span class="tree-icon">◇</span><span>${escapeHtml(node.path)}</span></button>`).join('') : '<div class="empty-files"><b>لا توجد ملفات مطابقة</b></div>';
  } else {
    root.innerHTML = renderTreeNodes(state.files);
  }
  $$('.tree-entry[data-file]', root).forEach((button) => button.addEventListener('click', () => openFile(button.dataset.file)));
}
function renderTreeNodes(nodes) {
  return nodes.map((node) => {
    if (node.type === 'directory') return `<div class="tree-node"><button class="tree-entry dir-entry"><span class="tree-arrow">⌄</span><span class="tree-icon folder">▰</span><span>${escapeHtml(node.name)}</span></button><div class="tree-children">${renderTreeNodes(node.children || [])}</div></div>`;
    return `<button class="tree-entry ${node.path === state.activeFile ? 'selected' : ''}" data-file="${escapeHtml(node.path)}"><span class="tree-arrow"></span><span class="tree-icon">${fileGlyph(node.name)}</span><span>${escapeHtml(node.name)}</span></button>`;
  }).join('');
}
function fileGlyph(name) {
  const ext = name.split('.').pop().toLowerCase();
  if (['js','jsx','ts','tsx'].includes(ext)) return '◈';
  if (['py'].includes(ext)) return '⌘';
  if (['html','css'].includes(ext)) return '◇';
  if (['json','yml','yaml','toml'].includes(ext)) return '≡';
  return '·';
}
async function openFile(filePath) {
  if (!hasBridge) return showToast('فتح الملفات المحلية يحتاج تطبيق Genisi Ai Desktop.', true);
  if (state.dirty && !confirm('هناك تغييرات غير محفوظة. هل تفتح الملف الآخر دون حفظها؟')) return;
  try {
    const text = await window.genisi.readFile(filePath);
    state.activeFile = filePath; state.originalText = text; state.dirty = false;
    $('#editor-content .welcome').classList.add('hidden'); $('#code-editor-wrap').classList.remove('hidden');
    $('#code-editor').value = text; $('#tab-name').textContent = filePath.split('/').pop();
    $('#active-file-label').textContent = filePath; $('#tab-glyph').textContent = fileGlyph(filePath);
    $('#dirty-dot').classList.remove('visible'); $('#save-status').textContent = 'حُفظ';
    $('#context-count').textContent = state.attachedPath === filePath ? '1 ملف' : '0 ملف';
    renderTree(); updateCursor(); $('#code-editor').focus();
  } catch (error) { showToast(error.message || 'تعذر قراءة الملف', true); }
}
async function saveActiveFile() {
  if (!state.activeFile || !state.dirty) return;
  if (!hasBridge) return showToast('الحفظ متاح في تطبيق Windows فقط.', true);
  $('#save-status').textContent = 'جارٍ التأكيد…';
  try {
    const saved = await window.genisi.writeFile({ relativePath: state.activeFile, content: $('#code-editor').value });
    if (saved) { state.originalText = $('#code-editor').value; state.dirty = false; $('#dirty-dot').classList.remove('visible'); $('#save-status').textContent = 'حُفظ'; showToast('حُفظ الملف بعد تأكيدك'); }
    else $('#save-status').textContent = 'لم يُحفظ';
  } catch (error) { $('#save-status').textContent = 'تعذّر الحفظ'; showToast(error.message, true); }
}
function updateCursor() {
  const editor = $('#code-editor'); if (!editor) return;
  const before = editor.value.slice(0, editor.selectionStart).split('\n');
  $('#cursor-status').textContent = `سطر ${before.length}، عمود ${before.at(-1).length + 1}`;
}
function loadTasks() {
  try { state.tasks = JSON.parse(localStorage.getItem('genisi-dev-tasks') || '[]'); } catch { state.tasks = []; }
  if (!state.tasks.length) createTask(false);
  state.activeTask = state.tasks[0].id; renderTasks(); renderMessages();
}
function saveTasks() {
  try { localStorage.setItem('genisi-dev-tasks', JSON.stringify(state.tasks.slice(0, 40))); } catch { /* private mode */ }
}
function activeTask() { return state.tasks.find((task) => task.id === state.activeTask); }
function createTask(show = true) {
  const task = { id: `${Date.now()}-${Math.random().toString(36).slice(2,7)}`, title: 'مهمة جديدة', messages: [], updated: Date.now() };
  state.tasks.unshift(task); state.activeTask = task.id; saveTasks(); renderTasks(); renderMessages();
  if (show) { $('#chat-input').focus(); showToast('بدأت محادثة محلية جديدة'); }
}
function renderTasks() {
  $('#task-list').innerHTML = state.tasks.slice(0, 18).map((task) => `<button class="task-row ${task.id === state.activeTask ? 'active' : ''}" data-task="${escapeHtml(task.id)}"><span class="task-icon">✳</span><span>${escapeHtml(task.title)}</span><span class="task-time">${task.messages.length ? 'اليوم' : ''}</span></button>`).join('');
  $$('.task-row').forEach((button) => button.addEventListener('click', () => { state.activeTask = button.dataset.task; renderTasks(); renderMessages(); }));
}
function renderMessages() {
  const messages = activeTask()?.messages || [];
  $('#chat-empty').classList.toggle('hidden', messages.length > 0);
  const box = $('#chat-messages');
  box.innerHTML = messages.map((message, index) => `<article class="chat-message ${message.role === 'user' ? 'user' : 'assistant'} ${message.error ? 'error' : ''}"><div class="message-label">${message.role === 'user' ? '<span class="avatar mini-avatar">G</span> أنت' : '<span class="mini-logo">✳</span> Genisi'}${message.loading ? '<span class="pulse-dot"></span>' : ''}</div><div class="message-bubble">${escapeHtml(message.content)}${message.loading ? ' <span class="pulse-dot"></span>' : ''}</div>${message.role === 'assistant' && !message.loading && !message.error ? `<div class="message-actions"><button class="message-action" data-copy="${index}">نسخ الرد</button></div>` : ''}</article>`).join('');
  $$('[data-copy]').forEach((button) => button.addEventListener('click', async () => {
    const text = messages[Number(button.dataset.copy)]?.content || '';
    try { await navigator.clipboard.writeText(text); showToast('تم نسخ الرد'); } catch { showToast('تعذر النسخ', true); }
  }));
  $('#chat-scroll').scrollTop = $('#chat-scroll').scrollHeight;
}
function promptTitle(text) { return text.trim().replace(/\s+/g,' ').slice(0,32) || 'مهمة جديدة'; }
async function sendMessage(text) {
  const message = String(text || $('#chat-input').value).trim();
  if (!message || state.busy) return;
  const task = activeTask();
  task.messages.push({ role: 'user', content: message });
  if (task.title === 'مهمة جديدة') task.title = promptTitle(message);
  task.updated = Date.now();
  $('#chat-input').value = ''; resizeInput(); saveTasks(); renderTasks();
  if (!hasBridge) {
    task.messages.push({ role: 'assistant', error: true, content: 'هذه معاينة واجهة فقط. افتح تطبيق Windows واتصل بمزود محلي (Ollama/LM Studio) أو مزود متوافق لتجربة المحادثة الحقيقية.' });
    renderMessages(); return;
  }
  if (!state.provider?.model) {
    task.messages.push({ role: 'assistant', error: true, content: 'اضبط عنوان المزود ومعرّف النموذج أولاً من الإعدادات.' }); renderMessages(); return;
  }
  state.busy = true;
  task.messages.push({ role: 'assistant', loading: true, content: 'أفكر في طلبك…' }); renderMessages(); $('#send-message').disabled = true;
  const conversation = task.messages.filter((item) => !item.loading && !item.error).slice(-24).map((item) => ({ role: item.role, content: item.content }));
  if (state.attachedPath && state.activeFile === state.attachedPath) {
    const fileText = $('#code-editor').value.slice(0, 18000);
    const lastUser = conversation.at(-1);
    if (lastUser?.role === 'user') lastUser.content += `\n\n[محتوى الملف الذي اخترت إرفاقه: ${state.attachedPath}]\n\n${fileText}`;
  }
  conversation.unshift({ role: 'system', content: 'أنت مساعد برمجة داخل Genisi Ai Desktop. لا تملك أدوات لقراءة الملفات أو تعديلها أو تشغيل أوامر. لا تدّعِ أنك نفذت أفعالاً. اقترح التغييرات والشرح فقط، وذكّر المستخدم بمراجعة الكود قبل تطبيقه. احترم لغة المستخدم.' });
  try {
    const answer = await window.genisi.chat({ messages: conversation });
    task.messages.pop(); task.messages.push({ role: 'assistant', content: answer }); task.updated = Date.now();
  } catch (error) {
    task.messages.pop(); task.messages.push({ role: 'assistant', error: true, content: error.message || 'تعذر الاتصال بالنموذج. تحقق من المزود والشبكة.' });
  } finally { state.busy = false; $('#send-message').disabled = false; saveTasks(); renderMessages(); renderTasks(); }
}
function resizeInput() { const input = $('#chat-input'); input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 130)}px`; }
async function loadProvider() {
  if (!hasBridge) { state.provider = { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5-coder:7b', hasApiKey: false, secureStorageAvailable: false }; return; }
  try { state.provider = await window.genisi.getProvider(); setProviderLabel(); } catch { /* show defaults */ }
}
function setProviderLabel() {
  const provider = state.provider?.provider || 'ollama';
  const short = provider === 'ollama' ? 'Ollama · محلي' : provider === 'openai-api' ? `OpenAI · ${state.provider?.model || 'API'}` : provider === 'chatgpt-plan' ? `ChatGPT · ${state.provider?.model || 'الخطة'}` : `${provider} · ${state.provider?.model || 'نموذج'}`;
  $('#model-label').textContent = short; $('#model-label').title = state.provider?.baseUrl || '';
  const badge = $('#mode-badge');
  const local = provider === 'ollama' || ['localhost', '127.0.0.1', '::1'].includes((() => { try { return new URL(state.provider?.baseUrl).hostname; } catch { return ''; } })());
  badge.innerHTML = local ? '<i></i> محلي' : provider === 'chatgpt-plan' ? '<i></i> خطة ChatGPT' : '<i></i> مزود خارجي';
  badge.classList.toggle('remote', !local);
}
function openSettings() {
  $('#settings-error').textContent = '';
  $('#provider-name').value = state.provider?.provider === 'chatgpt-plan' ? state.provider?.lastProvider || 'ollama' : state.provider?.provider || 'ollama';
  $('#provider-url').value = state.provider?.baseUrl || 'http://127.0.0.1:11434/v1';
  $('#provider-model').value = state.provider?.localModel || state.provider?.model || 'qwen2.5-coder:7b';
  $('#provider-key').value = '';
  const providerTab = state.provider?.provider === 'openai-api' ? 'openai-api' : state.provider?.provider === 'ollama' ? 'ollama' : 'openai-compatible';
  $$('.provider-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.provider === providerTab));
  $('#settings-modal').classList.remove('hidden');
  renderChatGPTAccount();
}
async function renderChatGPTAccount() {
  const account = state.provider?.chatgpt;
  const controls = $('#chatgpt-controls');
  const button = $('#connect-chatgpt');
  if (!account?.connected) {
    controls.classList.add('hidden'); button.textContent = 'ربط الحساب';
    $('#chatgpt-status').textContent = 'تسجيل رسمي عبر المتصفح؛ اختر بنفسك إن كنت تسمح باستخدام خطة ChatGPT.';
    return;
  }
  controls.classList.remove('hidden'); button.textContent = 'إعادة ربط الحساب';
  $('#chatgpt-status').textContent = 'مربوط محلياً — رموز الدخول محفوظة بتشفير نظام التشغيل.';
  $('#chatgpt-email').textContent = account.email || 'حساب ChatGPT متصل';
  $('#chatgpt-model-list').innerHTML = '<option value="">تحميل النماذج من حسابك…</option>';
  if (!hasBridge) return;
  try {
    const models = await window.genisi.getChatGPTModels();
    const selector = $('#chatgpt-model-list');
    selector.innerHTML = models.length ? models.map((model) => `<option value="${escapeHtml(model.id)}">${escapeHtml(model.name)}</option>`).join('') : '<option value="">لا توجد نماذج متاحة</option>';
    if (models.some((model) => model.id === state.provider?.model)) selector.value = state.provider.model;
  } catch (error) {
    $('#chatgpt-model-list').innerHTML = '<option value="">تعذر تحميل النماذج</option>';
    $('#settings-error').textContent = error.message || 'تعذر قراءة قائمة النماذج.';
  }
}
async function connectChatGPT() {
  if (!hasBridge) return $('#settings-error').textContent = 'تسجيل ChatGPT متاح داخل تطبيق Windows فقط.';
  const button = $('#connect-chatgpt'); button.disabled = true; button.textContent = 'افتح المتصفح…';
  $('#settings-error').textContent = 'سيفتح متصفح النظام لتسجيل الدخول والموافقة. لا تدخل كلمة مرورك داخل Genisi.';
  try {
    await window.genisi.connectChatGPT();
    await loadProvider();
    $('#settings-error').textContent = '';
    await renderChatGPTAccount();
    showToast('تم ربط ChatGPT على هذا الجهاز');
  } catch (error) { $('#settings-error').textContent = error.message || 'تعذر ربط الحساب.'; }
  finally { button.disabled = false; button.textContent = state.provider?.chatgpt?.connected ? 'إعادة ربط الحساب' : 'ربط الحساب'; }
}
async function disconnectChatGPT() {
  if (!hasBridge || !confirm('هل تريد فصل حساب ChatGPT وحذف رموزه المحفوظة من هذا الجهاز؟')) return;
  try {
    const result = await window.genisi.disconnectChatGPT(); await loadProvider(); await renderChatGPTAccount(); setProviderLabel();
    showToast(result.revoked ? 'فُصل الحساب وأُلغي الرمز' : 'حُذفت الرموز محلياً؛ تحقق من جلسات ChatGPT إذا كان الجهاز غير متصل');
  } catch (error) { $('#settings-error').textContent = error.message || 'تعذر فصل الحساب.'; }
}
async function useChatGPTPlan() {
  if (!state.provider?.chatgpt?.connected) return;
  const model = $('#chatgpt-model-list').value;
  if (!model) return $('#settings-error').textContent = 'اختر نموذجاً متاحاً أولاً.';
  try {
    state.provider = await window.genisi.useChatGPTPlan(model);
    await loadProvider(); setProviderLabel(); closeSettings(); showToast('ستستخدم الطلبات القادمة خطة ChatGPT المرتبطة');
  } catch (error) { $('#settings-error').textContent = error.message || 'تعذر تفعيل المزود.'; }
}
async function saveProvider() {
  if (!hasBridge) return $('#settings-error').textContent = 'حفظ إعدادات المزود متاح في تطبيق Windows.';
  const settings = { provider: $('#provider-name').value, baseUrl: $('#provider-url').value, model: $('#provider-model').value, apiKey: $('#provider-key').value, clearApiKey: false };
  try {
    state.provider = await window.genisi.saveProvider(settings);
    await loadProvider();
    $('#settings-modal').classList.add('hidden'); setProviderLabel(); showToast('حُفظ إعداد المزود محلياً');
  } catch (error) { $('#settings-error').textContent = error.message || 'تعذر حفظ الإعدادات.'; }
}
function closeSettings() { $('#settings-modal').classList.add('hidden'); }
function setProviderPreset(provider) {
  $('#provider-name').value = provider;
  if (provider === 'ollama') { $('#provider-url').value = 'http://127.0.0.1:11434/v1'; $('#provider-model').value = 'qwen2.5-coder:7b'; }
  else if (provider === 'openai-api') { $('#provider-url').value = 'https://api.openai.com/v1'; $('#provider-model').value = 'gpt-4.1-mini'; }
  else { $('#provider-url').value = 'http://127.0.0.1:1234/v1'; $('#provider-model').value = 'local-model'; }
  $$('.provider-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.provider === provider));
}
function toggleTerminal() { $('#terminal-panel').classList.toggle('hidden'); $('#terminal-command').focus(); }
async function runTerminal(event) {
  event.preventDefault(); const input = $('#terminal-command'); const command = input.value.trim(); if (!command) return;
  input.value = ''; const output = $('#terminal-output'); output.textContent = `› ${command}\nجارٍ انتظار الموافقة…`;
  if (!hasBridge) { output.textContent = 'الطرفية الحقيقية متاحة داخل تطبيق Windows فقط.'; return; }
  try {
    const result = await window.genisi.runCommand(command);
    if (result.canceled) output.textContent = 'أُلغِي تنفيذ الأمر.';
    else output.textContent = `› ${command}\n${result.output}`;
  } catch (error) { output.textContent = `تعذر التشغيل: ${error.message}`; }
}
async function searchInProject() {
  const query = prompt('ابحث داخل ملفات المشروع النصية:'); if (!query?.trim()) return;
  if (!hasBridge) return showToast('بحث المحتوى متاح داخل تطبيق Windows فقط.', true);
  try {
    const results = await window.genisi.searchWorkspace(query);
    const output = results.length ? results.map((item) => `${item.path}:${item.line}  ${item.preview}`).join('\n') : 'لا توجد نتائج.';
    $('#terminal-panel').classList.remove('hidden'); $('#terminal-output').textContent = `نتائج البحث عن: ${query}\n\n${output}`;
  } catch (error) { showToast(error.message, true); }
}

$('#open-workspace').addEventListener('click', openWorkspace);
$('#welcome-open').addEventListener('click', openWorkspace);
$('#open-workspace-empty')?.addEventListener('click', openWorkspace);
$('#refresh-tree').addEventListener('click', refreshTree);
$('#file-filter').addEventListener('input', () => renderTree());
$('#code-editor').addEventListener('input', () => { state.dirty = $('#code-editor').value !== state.originalText; $('#dirty-dot').classList.toggle('visible', state.dirty); $('#save-status').textContent = state.dirty ? 'تغييرات غير محفوظة' : 'حُفظ'; updateCursor(); });
$('#code-editor').addEventListener('click', updateCursor);
$('#save-file').addEventListener('click', saveActiveFile);
$('#welcome-settings').addEventListener('click', openSettings);
$('#settings-open').addEventListener('click', openSettings);
$('#model-open').addEventListener('click', openSettings);
$('#account-open').addEventListener('click', openSettings);
$('#account-card').addEventListener('click', openSettings);
$('#save-provider').addEventListener('click', saveProvider);
$$('[data-model-url]').forEach((button) => button.addEventListener('click', async () => {
  if (!hasBridge) return showToast('فتح صفحات النماذج متاح داخل تطبيق Windows.', true);
  button.disabled = true;
  try { await window.genisi.openModelPage(button.dataset.modelUrl); }
  catch (error) { showToast(error.message || 'تعذر فتح صفحة النموذج.', true); }
  finally { button.disabled = false; }
}));
$('#clear-api-key').addEventListener('click', async () => {
  if (!hasBridge) return $('#settings-error').textContent = 'مسح المفتاح متاح في تطبيق Windows.';
  try { state.provider = await window.genisi.saveProvider({ provider: $('#provider-name').value, baseUrl: $('#provider-url').value, model: $('#provider-model').value, apiKey: '', clearApiKey: true }); await loadProvider(); $('#settings-error').textContent = 'تم مسح مفتاح API المحفوظ من هذا الجهاز.'; }
  catch (error) { $('#settings-error').textContent = error.message || 'تعذر مسح المفتاح.'; }
});
$('#connect-chatgpt').addEventListener('click', connectChatGPT);
$('#disconnect-chatgpt').addEventListener('click', disconnectChatGPT);
$('#use-chatgpt-plan').addEventListener('click', useChatGPTPlan);
$$('[data-close-modal]').forEach((button) => button.addEventListener('click', closeSettings));
$('#settings-modal').addEventListener('click', (event) => { if (event.target === $('#settings-modal')) closeSettings(); });
$$('.provider-tab').forEach((tab) => tab.addEventListener('click', () => setProviderPreset(tab.dataset.provider)));
$('#provider-name').addEventListener('change', () => {
  const type = $('#provider-name').value;
  if (type === 'ollama') setProviderPreset('ollama');
  else if (type === 'openai-api') setProviderPreset('openai-api');
  else if (type === 'lmstudio') { $('#provider-url').value = 'http://127.0.0.1:1234/v1'; $('#provider-model').value = 'local-model'; }
});
$('#new-task').addEventListener('click', () => createTask());
$('#clear-history').addEventListener('click', () => { if (confirm('حذف سجل المهام المحفوظ محلياً؟')) { state.tasks = []; createTask(false); showToast('تم مسح السجل المحلي'); } });
$('#send-message').addEventListener('click', () => sendMessage());
$('#chat-input').addEventListener('input', resizeInput);
$('#chat-input').addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendMessage(); } });
$$('.suggestion').forEach((button) => button.addEventListener('click', () => { $('#chat-input').value = button.dataset.prompt; resizeInput(); $('#chat-input').focus(); }));
$('#attach-file').addEventListener('click', () => {
  if (!state.activeFile) return showToast('افتح ملفاً أولاً لإرفاقه');
  state.attachedPath = state.attachedPath === state.activeFile ? '' : state.activeFile;
  $('#attach-file').innerHTML = state.attachedPath ? '✓ ' + escapeHtml(state.attachedPath.split('/').pop()) : '<span>＋</span> إرفاق الملف المفتوح';
  $('#context-count').textContent = state.attachedPath ? '1 ملف' : '0 ملف';
  $('#assistant-context').querySelector('small').textContent = state.attachedPath ? `مرفق عند الإرسال: ${state.attachedPath}` : 'لا توجد ملفات مرفقة تلقائياً';
});
$('#open-terminal').addEventListener('click', toggleTerminal);
$('#close-terminal').addEventListener('click', () => $('#terminal-panel').classList.add('hidden'));
$('#terminal-form').addEventListener('submit', runTerminal);
$('#search-files').addEventListener('click', searchInProject);
$('#rail-search').addEventListener('click', searchInProject);
$('#command-open').addEventListener('click', () => openSettings());
$('#assistant-history').addEventListener('click', () => showToast('اختر مهمة من القائمة الجانبية'));
$('#assistant-more').addEventListener('click', () => showToast('إعدادات المساعد المحلية من زر النموذج'));
$('#context-toggle').addEventListener('click', () => state.activeFile ? $('#attach-file').click() : showToast('افتح ملفاً من المستكشف أولاً'));
$('#sidebar-collapse').addEventListener('click', () => document.body.classList.toggle('sidebar-collapsed'));
$('#workspace-menu').addEventListener('click', openWorkspace);
$('#split-view').addEventListener('click', () => showToast('تقسيم المحرر سيضاف في إصدار لاحق'));
$('#more-editor').addEventListener('click', () => showToast('راجع وضع المعاينة في README'));
$('#mode-button').addEventListener('click', () => showToast('وضع السؤال فقط حالياً؛ لا توجد أداة تنفذ أوامر تلقائياً'));
$('#chat-options').addEventListener('click', () => openSettings());
window.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); saveActiveFile(); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); $('#chat-input').focus(); }
  if (event.key === 'Escape') closeSettings();
});

(async function init() {
  loadTasks(); await loadProvider(); setProviderLabel();
  if (hasBridge) { try { setWorkspace(await window.genisi.getWorkspace()); } catch { /* first run */ } }
})();
