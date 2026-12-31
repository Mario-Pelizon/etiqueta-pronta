'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('printHost', {
  getJob: () => ipcRenderer.invoke('print:getJob'),
  ready: (info) => ipcRenderer.send('print:ready', { pages: Number(info?.pages) || 0 }),
  failed: (message) => ipcRenderer.send('print:failed', String(message ?? '')),
});
