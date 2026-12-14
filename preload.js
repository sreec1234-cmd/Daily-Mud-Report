'use strict';
const { contextBridge, ipcRenderer, webFrame } = require('electron');

async function unwrap(promise) {
  const res = await promise;
  if (res && res.ok === false && res.error) throw new Error(res.error);
  return res ? res.data : undefined;
}

contextBridge.exposeInMainWorld('api', {
  db: (method, ...args) => unwrap(ipcRenderer.invoke('db', method, args)),
  info: () => ipcRenderer.invoke('app:info'),
  backup: () => unwrap(ipcRenderer.invoke('app:backup')),
  showDb: () => ipcRenderer.invoke('app:showDb'),
  quit: () => ipcRenderer.invoke('app:quit'),
  // Spell check on / off (toolbar of the remarks, right-click menu).
  spell: {
    set: (on, at) => ipcRenderer.invoke('app:spell', !!on, at || null),
    onToggle: (fn) => { ipcRenderer.on('app:spell-toggle', () => fn()); },
  },
  // Zoom of the window (Tutorial notes bar, View menu).
  zoom: { get: () => webFrame.getZoomFactor(), set: (f) => webFrame.setZoomFactor(Number(f) || 1) },
});
