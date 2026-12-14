'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, screen } = require('electron');
const path = require('path');
const { MudDatabase } = require('./src/db');
const Spell = require('./src/spell');

let db;
let win;

// The database lives in Documents\MudReport so it is easy to find and back up.
function dbPath() {
  return process.env.MUDREPORT_DB || path.join(app.getPath('documents'), 'MudReport', 'mudreport.db');
}

// Every database method the window may call, with the permission it needs (public, read, edit, approve, admin).
const { PERMS } = require('./src/stage1');

function registerIpc() {
  ipcMain.handle('db', async (_e, method, args) => {
    const perm = Object.prototype.hasOwnProperty.call(PERMS, method) ? PERMS[method] : null;
    if (!perm || method.startsWith('_') || typeof db[method] !== 'function') return { ok: false, error: `Unknown action: ${method}` };
    try {
      if (perm !== 'public' && !db._can(perm)) {
        return { ok: false, error: db._user() ? 'You do not have permission for this action.' : 'Please sign in first.' };
      }
      return { ok: true, data: await db[method](...(args || [])) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('app:info', () => ({ dbPath: dbPath(), version: app.getVersion() }));

  ipcMain.handle('app:backup', async () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Back up database',
      defaultPath: path.join(app.getPath('documents'), `mudreport-backup-${stamp}.db`),
      filters: [{ name: 'Database', extensions: ['db'] }],
    });
    if (canceled || !filePath) return { ok: false };
    db.backup(filePath);
    return { ok: true, data: filePath };
  });

  ipcMain.handle('app:showDb', () => shell.showItemInFolder(dbPath()));
  // Close button at the top of the window: the window asks about unsaved changes first.
  ipcMain.handle('app:quit', () => { setImmediate(() => app.quit()); return true; });
}

// The window always fits the screen it opens on (its title bar, with the Windows close button, stays on screen): on a
// laptop or with display scaling a fixed 1400 × 900 window was taller than the screen and its title bar was off the top.
function fitBounds() {
  const wa = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1400, wa.width); const height = Math.min(900, wa.height);
  return { x: wa.x + Math.round((wa.width - width) / 2), y: wa.y + Math.round((wa.height - height) / 2), width, height, small: wa.width < 1400 || wa.height < 900, wa };
}
function keepOnScreen() {
  if (!win || win.isDestroyed() || win.isMaximized() || win.isFullScreen()) return;
  const wa = screen.getDisplayMatching(win.getBounds()).workArea;
  const b = win.getBounds();
  const width = Math.min(b.width, wa.width); const height = Math.min(b.height, wa.height);
  const x = Math.min(Math.max(b.x, wa.x), wa.x + wa.width - width); const y = Math.min(Math.max(b.y, wa.y), wa.y + wa.height - height);
  if (x !== b.x || y !== b.y || width !== b.width || height !== b.height) win.setBounds({ x, y, width, height });
}

function createWindow() {
  const fit = fitBounds();
  win = new BrowserWindow({
    x: fit.x,
    y: fit.y,
    width: fit.width,
    height: fit.height,
    minWidth: Math.min(1000, fit.wa.width),
    minHeight: Math.min(650, fit.wa.height),
    show: false,
    title: 'Daily Mud Report',
    backgroundColor: '#f4f6f8',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  Spell.install({ win, ipcMain, Menu, dialog });
  win.once('ready-to-show', () => { if (fit.small) win.maximize(); win.show(); });
  // Full screen (F11) hides the title bar: Esc leaves it. Moved or resized off the screen: brought back.
  win.webContents.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && input.key === 'Escape' && win.isFullScreen()) win.setFullScreen(false); });
  win.on('moved', keepOnScreen);
  screen.on('display-metrics-changed', keepOnScreen);
  screen.on('display-removed', keepOnScreen);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(async () => {
  try {
    db = await MudDatabase.open(dbPath());
  } catch (err) {
    dialog.showErrorBox('Database error', `Could not open ${dbPath()}\n\n${err.message}`);
    app.quit();
    return;
  }
  // Started with the "Reset password" shortcut: allow one administrator password reset from the sign-in screen.
  if (process.argv.includes('--reset-password')) db._recovery = true;
  registerIpc();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'quit' }] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { role: 'togglefullscreen' }] },
  ]));
  createWindow();
});

app.on('window-all-closed', () => {
  if (db) db.close();
  app.quit();
});
