'use strict';

const { app, BrowserWindow, protocol, net, Menu, shell, ipcMain, dialog } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const RENDERER_DIR = path.join(__dirname, '..', 'renderer');
const IS_DEV = process.argv.includes('--dev');

/* ------------------------------------------------------------------ *
 * Serve the renderer over a custom `app://` scheme instead of file://
 *
 * ES modules cannot be loaded from file:// - Chromium blocks them for
 * CORS reasons. A privileged custom scheme gives us a proper origin,
 * so `<script type="module">`, fetch() and relative imports all work,
 * while keeping everything on local disk (no HTTP server, no port).
 * ------------------------------------------------------------------ */
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

function registerAppProtocol() {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '' || pathname === '/') pathname = '/index.html';

    const resolved = path.normalize(path.join(RENDERER_DIR, pathname));

    // Path-traversal guard: never serve anything outside the renderer dir.
    if (!resolved.startsWith(RENDERER_DIR)) {
      return new Response('Forbidden', { status: 403 });
    }

    try {
      return await net.fetch(pathToFileURL(resolved).toString());
    } catch (err) {
      return new Response('Not found', { status: 404 });
    }
  });
}

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1560,
    height: 940,
    minWidth: 1240,
    minHeight: 720,
    show: false,
    backgroundColor: '#f4f6f9',
    title: 'HMS Front Desk',
    autoHideMenuBar: !IS_DEV,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (IS_DEV) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Block in-app navigation to anything that is not our own scheme,
  // and push external links to the system browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('app://')) event.preventDefault();
  });

  mainWindow.loadURL('app://renderer/index.html');
}

function buildMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Print current view',
          accelerator: 'CmdOrCtrl+P',
          click: () => mainWindow && mainWindow.webContents.send('menu:print')
        },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'Go',
      submenu: [
        {
          label: 'Room Grid',
          accelerator: 'CmdOrCtrl+1',
          click: () => mainWindow && mainWindow.webContents.send('menu:navigate', '#/home')
        },
        {
          label: 'Reservations',
          accelerator: 'CmdOrCtrl+2',
          click: () => mainWindow && mainWindow.webContents.send('menu:navigate', '#/reservations')
        },
        {
          label: 'Front Desk',
          accelerator: 'CmdOrCtrl+3',
          click: () => mainWindow && mainWindow.webContents.send('menu:navigate', '#/frontdesk')
        },
        {
          label: 'Billing',
          accelerator: 'CmdOrCtrl+4',
          click: () => mainWindow && mainWindow.webContents.send('menu:navigate', '#/billing')
        },
        {
          label: 'Reports',
          accelerator: 'CmdOrCtrl+5',
          click: () => mainWindow && mainWindow.webContents.send('menu:navigate', '#/reports')
        },
        {
          label: 'Night Audit',
          accelerator: 'CmdOrCtrl+6',
          click: () => mainWindow && mainWindow.webContents.send('menu:navigate', '#/audit')
        },
        { type: 'separator' },
        {
          label: 'Walk-in Check-in',
          accelerator: 'CmdOrCtrl+N',
          click: () => mainWindow && mainWindow.webContents.send('menu:navigate', '#/checkin?mode=walkin')
        },
        { type: 'separator' },
        {
          label: 'Refresh data',
          accelerator: 'F5',
          click: () => mainWindow && mainWindow.webContents.send('menu:refresh')
        }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(IS_DEV ? [{ type: 'separator' }, { role: 'toggleDevTools' }] : [])
      ]
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About',
          click: () =>
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'HMS Front Desk',
              message: 'HMS Front Desk',
              detail:
                `Version ${app.getVersion()}\n` +
                `Electron ${process.versions.electron} · Chromium ${process.versions.chrome}\n\n` +
                'Prototype build running on seeded demo data. No server connection is configured.'
            })
        }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* --------------------------- lifecycle --------------------------- */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    registerAppProtocol();
    buildMenu();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}

/* ----------------------------- IPC ------------------------------- */

ipcMain.handle('app:getInfo', () => ({
  version: app.getVersion(),
  electron: process.versions.electron,
  platform: process.platform
}));

ipcMain.handle('app:print', async () => {
  if (!mainWindow) return { ok: false };
  return new Promise((resolve) => {
    mainWindow.webContents.print({ silent: false, printBackground: true }, (ok, reason) =>
      resolve({ ok, reason })
    );
  });
});
