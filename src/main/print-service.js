'use strict';
// Um trabalho = uma janela oculta que desenha as folhas, sempre destruída no fim.
const { BrowserWindow, ipcMain } = require('electron');
const { fileURLToPath } = require('node:url');
const path = require('node:path');

const READY_TIMEOUT_MS = 30000;

// Erro cuja mensagem já está pronta para o usuário.
class UserError extends Error {}

function isPage(url, file) {
  try {
    return path.normalize(fileURLToPath(url)).toLowerCase() === path.normalize(file).toLowerCase();
  } catch {
    return false;
  }
}

function createPrintService({ page, preload, timeoutMs = READY_TIMEOUT_MS }) {
  let current = null; // { contents, job, settle }

  const fromPrintPage = (event) =>
    current !== null &&
    event.sender === current.contents &&
    event.senderFrame === event.sender.mainFrame &&
    isPage(event.senderFrame.url, page);

  ipcMain.handle('print:getJob', (event) => {
    if (!fromPrintPage(event)) throw new Error('Origem não autorizada');
    return current.job;
  });
  ipcMain.on('print:ready', (event, info) => {
    if (fromPrintPage(event)) current.resolve(info);
  });
  ipcMain.on('print:failed', (event, message) => {
    if (!fromPrintPage(event)) return;
    console.error('Página de impressão:', message);
    current.reject(new UserError(message || 'Não foi possível montar as folhas. Confira as etiquetas e tente de novo.'));
  });

  // Abre a página, espera ready() e entrega o webContents para use().
  async function run(job, parent, use) {
    if (!job || typeof job !== 'object' || !job.config || !Array.isArray(job.items) || job.items.length === 0) {
      throw new UserError('Não há etiquetas para imprimir. Adicione pelo menos uma.');
    }
    if (current) {
      throw new UserError('Já existe uma impressão em andamento. Espere ela terminar e tente de novo.');
    }

    const win = new BrowserWindow({
      show: false,
      parent, // mantém o diálogo de impressão do Windows na frente do app
      width: 794,
      height: 1123,
      skipTaskbar: true,
      webPreferences: {
        preload,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        spellcheck: false,
      },
    });
    const { promise: ready, resolve, reject } = Promise.withResolvers();
    ready.catch(() => {}); // a falha pode chegar antes do await
    current = { contents: win.webContents, job, resolve, reject };
    const crashed = () => reject(new UserError('A montagem das folhas foi interrompida. Tente de novo.'));
    win.webContents.once('render-process-gone', crashed);
    win.once('closed', crashed);
    const timer = setTimeout(
      () => reject(new UserError('As folhas demoraram demais para ficar prontas. Tente de novo com menos etiquetas.')),
      timeoutMs
    );

    try {
      win.loadFile(page).catch((error) => {
        console.error('Falha ao abrir a página de impressão:', error.message);
        reject(new UserError('Não foi possível preparar a impressão. Feche o app, abra de novo e tente outra vez.'));
      });
      await ready;
      clearTimeout(timer);
      return await use(win.webContents);
    } finally {
      clearTimeout(timer);
      current = null;
      if (!win.isDestroyed()) win.destroy();
    }
  }

  function send(contents, options) {
    return new Promise((resolve) => {
      contents.print(
        {
          pageSize: 'A4',
          landscape: false,
          margins: { marginType: 'none' },
          scaleFactor: 100,
          pagesPerSheet: 1,
          duplexMode: 'simplex', // frente e verso estragaria folhas adesivas
          printBackground: true,
          ...options,
        },
        (success, reason) => resolve({ success, reason })
      );
    });
  }

  return {
    get busy() { return current !== null; },

    print(job, { deviceName, copies, color }, parent) {
      return run(job, parent, async (contents) => {
        const { success, reason } = await send(contents, { silent: true, deviceName, copies, color, collate: true });
        if (success) return { ok: true };
        console.error('Impressão recusada:', reason);
        throw new UserError('A impressora não aceitou o trabalho. Veja se ela está ligada, com papel, e tente de novo.');
      });
    },

    printDialog(job, parent) {
      return run(job, parent, async (contents) => {
        const { success, reason } = await send(contents, { silent: false });
        if (success) return { ok: true };
        if (/cancell?ed/i.test(reason)) return { ok: false, canceled: true };
        console.error('Impressão recusada:', reason);
        throw new UserError('O Windows não conseguiu imprimir. Confira a impressora e tente de novo, ou salve em PDF.');
      });
    },

    pdf(job, parent) {
      return run(job, parent, (contents) =>
        contents.printToPDF({
          pageSize: 'A4',
          landscape: false,
          margins: { top: 0, right: 0, bottom: 0, left: 0 },
          printBackground: true,
          preferCSSPageSize: true,
          displayHeaderFooter: false,
          scale: 1,
        })
      );
    },
  };
}

module.exports = { createPrintService, UserError, isPage };
