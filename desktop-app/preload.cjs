const { contextBridge, ipcRenderer } = require('electron');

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
  refineMediaPrompt: (payload) => ipcRenderer.invoke('media:refine-prompt', payload),
  generateImage: (payload) => ipcRenderer.invoke('media:image-generate', payload),
  submitVideo: (payload) => ipcRenderer.invoke('media:video-submit', payload),
  getVideoStatus: (payload) => ipcRenderer.invoke('media:video-status', payload),
  getVideoFile: (payload) => ipcRenderer.invoke('media:video-file', payload),
  runCommand: (command) => ipcRenderer.invoke('terminal:run', { command })
}));
