'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('app', {
  listPrinters: call('app:listPrinters'),
  printerDetails: call('app:printerDetails'),
  print: call('app:print'),
  printDialog: call('app:printDialog'),
  savePdf: call('app:savePdf'),
  openLastPdf: call('app:openLastPdf'),
});
