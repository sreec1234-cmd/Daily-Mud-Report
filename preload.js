'use strict';
const { contextBridge, ipcRenderer } = require('electron');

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
});
