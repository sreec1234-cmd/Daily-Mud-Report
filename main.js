'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const { MudDatabase } = require('./src/db');

let db;
let win;

// The database lives in Documents\MudReport so it is easy to find and back up.
function dbPath() {
  return process.env.MUDREPORT_DB || path.join(app.getPath('documents'), 'MudReport', 'mudreport.db');
}

// Only these database methods can be called from the window.
const API = [
  'getSettings', 'saveSettings',
  'listRigs',
  'listProducts', 'saveProduct', 'deleteProduct',
  'listWells', 'getWell', 'saveWell', 'deleteWell',
  'listReports', 'newReportTemplate', 'getReport', 'saveReport', 'deleteReport',
  'inventory', 'wellCostToDate', 'dashboard', 'recentReports',
];

function registerIpc() {
  ipcMain.handle('db', async (_e, method, args) => {
    if (!API.includes(method)) return { ok: false, error: `Unknown action: ${method}` };
    try {
      return { ok: true, data: db[method](...(args || [])) };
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
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 650,
    title: 'Daily Mud Report',
    backgroundColor: '#f4f6f8',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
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
