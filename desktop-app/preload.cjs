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
  runCommand: (command) => ipcRenderer.invoke('terminal:run', { command })
}));
