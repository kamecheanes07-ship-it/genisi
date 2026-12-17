const { app, BrowserWindow, Menu, shell, session } = require('electron');

const APP_URL = 'https://genisi.web.app/';
const APP_ORIGIN = new URL(APP_URL).origin;
const EXTERNAL_SCHEME = /^https:$/i;

function openExternal(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (EXTERNAL_SCHEME.test(url.protocol) && !url.username && !url.password) void shell.openExternal(url.href);
  } catch { /* reject malformed or non-HTTPS destinations */ }
}

function buildMenu(window) {
  return Menu.buildFromTemplate([
    {
      label: 'Genisi AI',
      submenu: [
        { label: 'إعادة تحميل', accelerator: 'Ctrl+R', click: () => window.webContents.reload() },
        { type: 'separator' },
        { role: 'quit', label: 'إغلاق التطبيق' }
      ]
    },
    {
      label: 'التنقل',
      submenu: [
        { label: 'رجوع', accelerator: 'Alt+Left', click: () => { if (window.webContents.canGoBack()) window.webContents.goBack(); } },
        { label: 'تقدّم', accelerator: 'Alt+Right', click: () => { if (window.webContents.canGoForward()) window.webContents.goForward(); } },
        { label: 'إعادة تحميل', accelerator: 'F5', click: () => window.webContents.reload() }
      ]
    },
    {
      label: 'العرض',
      submenu: [
        { role: 'resetZoom', label: 'الحجم الافتراضي' },
        { role: 'zoomIn', label: 'تكبير' },
        { role: 'zoomOut', label: 'تصغير' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'ملء الشاشة' }
      ]
    }
  ]);
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 850,
    minWidth: 800,
    minHeight: 600,
    title: 'Genisi AI',
    backgroundColor: '#0b1020',
    autoHideMenuBar: false,
    webPreferences: {
      partition: 'persist:genisi-ai',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  });

  window.setMenu(buildMenu(window));
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, target) => {
    let destination;
    try { destination = new URL(target); } catch { event.preventDefault(); return; }
    if (destination.origin === APP_ORIGIN) return;
    event.preventDefault();
    openExternal(destination.href);
  });
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.webContents.on('page-title-updated', (event) => {
    event.preventDefault();
    window.setTitle('Genisi AI');
  });

  window.loadURL(APP_URL);
  return window;
}

app.setName('Genisi AI');
if (process.platform === 'win32') app.setAppUserModelId('ai.genisi.desktop');

app.whenReady().then(() => {
  const appSession = session.fromPartition('persist:genisi-ai');
  appSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    let origin = '';
    try { origin = new URL(details.requestingUrl).origin; } catch { /* reject invalid origin */ }
    callback(origin === APP_ORIGIN && permission === 'media');
  });
  appSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    let origin = '';
    try { origin = new URL(requestingOrigin).origin; } catch { /* reject invalid origin */ }
    return origin === APP_ORIGIN && permission === 'media';
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch((error) => {
  console.error('Genisi AI failed to start:', error);
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
