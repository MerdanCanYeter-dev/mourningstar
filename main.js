const { app, BrowserWindow, ipcMain, Menu } = require('electron');
const path = require('node:path');

const SAFE_PERMISSIONS = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write']);
const isWebUrl = (url) => /^https?:\/\//i.test(url);

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    show: false,
    backgroundColor: '#09090B',
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true
    }
  });

  win.once('ready-to-show', () => win.show());
  win.on('maximize', () => win.webContents.send('window:maximized', true));
  win.on('unmaximize', () => win.webContents.send('window:maximized', false));
  win.on('closed', () => { win = null; });

  // The shell never navigates away from its own page.
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // Web pages get no preload, no Node access and a sandbox.
  win.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    if (params.src !== 'about:blank' && !isWebUrl(params.src)) event.preventDefault();
  });

  win.loadFile(path.join(__dirname, 'index.html')).catch(() => win?.show());
}

// Only the shell window may drive the window controls.
const fromShell = (event) => win !== null && event.sender === win.webContents;

ipcMain.on('window:minimize', (event) => {
  if (fromShell(event)) win.minimize();
});

ipcMain.on('window:toggle-maximize', (event) => {
  if (!fromShell(event)) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});

ipcMain.on('window:close', (event) => {
  if (fromShell(event)) win.close();
});

ipcMain.handle('window:is-maximized', (event) => fromShell(event) && win.isMaximized());

app.on('session-created', (session) => {
  session.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(SAFE_PERMISSIONS.has(permission));
  });
  session.setPermissionCheckHandler((_contents, permission) => SAFE_PERMISSIONS.has(permission));
});

const isPaletteKey = (input) =>
  input.type === 'keyDown' && (input.control || input.meta) &&
  !input.alt && !input.shift && input.key.toLowerCase() === 'k';

// Links that ask for a new window open as a new tab instead.
app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() !== 'webview') return;
  contents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) win?.webContents.send('tabs:open', url);
    return { action: 'deny' };
  });
  // Keys pressed inside a web page never reach the shell, so forward Ctrl/Cmd+K.
  contents.on('before-input-event', (event, input) => {
    if (!win || !isPaletteKey(input)) return;
    event.preventDefault();
    win.webContents.focus();
    win.webContents.send('palette:toggle');
  });
});

// A second copy would overwrite the saved tabs, so focus the first one instead.
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) app.quit();

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(() => {
  if (!isFirstInstance) return;
  Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
