const { contextBridge, ipcRenderer } = require('electron');
const { randomUUID } = require('node:crypto');

let activeStreamId = '';
function streamChat(payload, onUpdate) {
  const requestId = randomUUID(); activeStreamId = requestId;
  const listener = (_event, update) => { if (update?.requestId === requestId && typeof onUpdate === 'function') onUpdate(update.text || ''); };
  ipcRenderer.on('provider:stream-update', listener);
  return ipcRenderer.invoke('provider:chat-stream', { ...payload, requestId }).finally(() => {
    ipcRenderer.removeListener('provider:stream-update', listener);
    if (activeStreamId === requestId) activeStreamId = '';
  });
}
function cancelChatStream() { return activeStreamId ? ipcRenderer.invoke('provider:chat-cancel', activeStreamId) : Promise.resolve(false); }

contextBridge.exposeInMainWorld('genisi', Object.freeze({
  openWorkspace: () => ipcRenderer.invoke('workspace:open'),
  chooseWorkspaceFile: () => ipcRenderer.invoke('workspace:choose-file'),
  getWorkspace: () => ipcRenderer.invoke('workspace:current'),
  getFileTree: () => ipcRenderer.invoke('workspace:tree'),
  readFile: (relativePath) => ipcRenderer.invoke('workspace:read', relativePath),
  writeFile: (payload) => ipcRenderer.invoke('workspace:write', payload),
  searchWorkspace: (query) => ipcRenderer.invoke('workspace:search', { query }),
  getProvider: () => ipcRenderer.invoke('provider:get'),
  connectChatGPT: () => ipcRenderer.invoke('chatgpt:connect'),
  useChatGPTPlan: (model) => ipcRenderer.invoke('chatgpt:use-plan', model),
  getChatGPTModels: () => ipcRenderer.invoke('chatgpt:models'),
  disconnectChatGPT: () => ipcRenderer.invoke('chatgpt:disconnect'),
  saveProvider: (settings) => ipcRenderer.invoke('provider:save', settings),
  openModelPage: (url) => ipcRenderer.invoke('models:open-page', url),
  chat: (payload) => ipcRenderer.invoke('provider:chat', payload),
  chatStream: (payload, onUpdate) => streamChat(payload, onUpdate),
  cancelChatStream: () => cancelChatStream(),
  runAgentTool: (payload) => ipcRenderer.invoke('agent:tool', payload),
  refineMediaPrompt: (payload) => ipcRenderer.invoke('media:refine-prompt', payload),
  generateImage: (payload) => ipcRenderer.invoke('media:image-generate', payload),
  submitVideo: (payload) => ipcRenderer.invoke('media:video-submit', payload),
  getVideoStatus: (payload) => ipcRenderer.invoke('media:video-status', payload),
  getVideoFile: (payload) => ipcRenderer.invoke('media:video-file', payload),
  runCommand: (command) => ipcRenderer.invoke('terminal:run', { command })
}));
