'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createPrintService, UserError, isPage } = require('./print-service');
const { printerDetails, defaultPrinter } = require('./printers');

const INDEX = path.join(__dirname, '..', 'renderer', 'index.html');
const PRINT_PAGE = path.join(__dirname, '..', 'print', 'print.html');
const TITLE_BAR_HEIGHT = 44;
const MAX_COPIES = 99;
const BACKGROUND = '#000000';
const TITLE_BAR = { color: '#00000000', symbolColor: '#d9f5e5', height: TITLE_BAR_HEIGHT };

let mainWindow = null;
let printService = null;
let lastPdf = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1040,
    minHeight: 680,
    show: false,
    title: 'Etiqueta Pronta',
    backgroundColor: BACKGROUND,
    titleBarStyle: 'hidden',
    titleBarOverlay: TITLE_BAR,
    // No app empacotado o ícone já vem do próprio .exe.
    ...(app.isPackaged ? {} : { icon: path.join(app.getAppPath(), 'build', 'icon.ico') }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());

  // Fechar no meio de um trabalho cortaria a impressão: espera terminar e então fecha.
  mainWindow.on('close', (event) => {
    if (!printService.busy) return;
    event.preventDefault();
    const timer = setInterval(() => {
      if (printService.busy) return;
      clearInterval(timer);
      if (mainWindow) mainWindow.close();
    }, 200);
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    app.quit();
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || !mainWindow) return;
    dialog.showMessageBoxSync(mainWindow, {
      type: 'warning',
      title: 'Etiqueta Pronta',
      message: 'A tela do app parou de responder.',
      detail: 'Clique em Reabrir para carregar a tela de novo.',
      buttons: ['Reabrir'],
      noLink: true,
    });
    mainWindow.reload();
  });

  mainWindow.loadFile(INDEX).catch((error) => {
    dialog.showErrorBox('Etiqueta Pronta', `Não foi possível abrir a tela do app. Instale o programa de novo.\n\n${error.message}`);
    app.exit(1);
  });
}

// Sem menu na barra, o botão direito nos campos ainda oferece copiar e colar.
function showEditMenu(contents, params) {
  if (!params.isEditable && !params.selectionText) return;
  const can = params.editFlags;
  const items = params.isEditable
    ? [
        { label: 'Desfazer', role: 'undo', enabled: can.canUndo },
        { type: 'separator' },
        { label: 'Recortar', role: 'cut', enabled: can.canCut },
        { label: 'Copiar', role: 'copy', enabled: can.canCopy },
        { label: 'Colar', role: 'paste', enabled: can.canPaste },
        { type: 'separator' },
        { label: 'Selecionar tudo', role: 'selectAll', enabled: can.canSelectAll },
      ]
    : [{ label: 'Copiar', role: 'copy', enabled: can.canCopy }];
  Menu.buildFromTemplate(items).popup({ window: BrowserWindow.fromWebContents(contents) ?? undefined });
}

// O app é offline e nunca sai das próprias páginas.
function lockDown() {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-frame-navigate', (event) => event.preventDefault());
    contents.on('will-redirect', (event) => event.preventDefault());
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.on('context-menu', (_e, params) => showEditMenu(contents, params));
  });
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_details, callback) => callback({ cancel: true })
  );
}

// Registra um canal que só a janela principal pode chamar; erro vira {ok:false, error}.
function handle(channel, fn, fallback) {
  ipcMain.handle(channel, async (event, ...args) => {
    const allowed =
      mainWindow !== null &&
      event.sender === mainWindow.webContents &&
      event.senderFrame === event.sender.mainFrame &&
      isPage(event.senderFrame.url, INDEX);
    if (!allowed) throw new Error('Origem não autorizada');
    try {
      return await fn(...args);
    } catch (error) {
      if (!(error instanceof UserError)) console.error(channel, error);
      if (fallback !== undefined) return fallback;
      return {
        ok: false,
        error: error instanceof UserError ? error.message : 'Algo deu errado. Tente de novo; se continuar, feche e abra o app.',
      };
    }
  });
}

async function listPrinters() {
  const printers = await mainWindow.webContents.getPrintersAsync();
  const preferred = await defaultPrinter(printers.map((p) => p.name));
  return printers.map(({ name, displayName }) => ({
    name,
    displayName: displayName || name,
    isDefault: name === preferred,
  }));
}

async function print(job, options) {
  const { deviceName, copies = 1, color = true } = options ?? {};
  // Sem esta checagem o Electron usaria a impressora padrão em silêncio.
  if (typeof deviceName !== 'string' || deviceName === '') throw new UserError('Escolha uma impressora antes de imprimir.');
  if (!Number.isInteger(copies) || copies < 1 || copies > MAX_COPIES) {
    throw new UserError(`O número de cópias deve ser de 1 a ${MAX_COPIES}.`);
  }
  const printers = await mainWindow.webContents.getPrintersAsync();
  if (!printers.some((p) => p.name === deviceName)) {
    throw new UserError(`A impressora "${deviceName}" não foi encontrada. Atualize a lista e escolha outra.`);
  }
  return printService.print(job, { deviceName, copies, color: color !== false }, mainWindow);
}

async function printDialog(job) {
  const owner = mainWindow;
  // Enquanto o diálogo do Windows está aberto, a janela do app não responde, como em qualquer programa.
  owner.setEnabled(false);
  try {
    return await printService.printDialog(job, owner);
  } finally {
    if (!owner.isDestroyed()) {
      owner.setEnabled(true);
      owner.focus();
    }
  }
}

function defaultPdfPath() {
  const now = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const name = `Etiquetas ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.pdf`;
  try {
    return path.join(app.getPath('documents'), name);
  } catch {
    return name;
  }
}

function pdfWriteError(error, file) {
  switch (error.code) {
    case 'EBUSY':
    case 'EPERM':
    case 'EACCES':
      return fs.existsSync(file)
        ? 'Este PDF está aberto em outro programa ou protegido. Feche o arquivo e tente de novo, ou salve com outro nome.'
        : 'O Windows não deixou salvar nesta pasta. Escolha outra, como Documentos.';
    case 'ENOSPC':
      return 'O disco está cheio. Libere espaço ou salve em outro lugar.';
    case 'ENOENT':
      return 'A pasta escolhida não existe mais. Escolha outra.';
    default:
      return 'Não foi possível salvar o PDF. Tente salvar em outra pasta.';
  }
}

async function savePdf(job) {
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Salvar etiquetas em PDF',
    defaultPath: defaultPdfPath(),
    buttonLabel: 'Salvar',
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  const data = await printService.pdf(job, mainWindow);
  try {
    await fs.promises.writeFile(filePath, data);
  } catch (error) {
    console.error('Falha ao gravar o PDF:', error.message);
    throw new UserError(pdfWriteError(error, filePath));
  }
  lastPdf = filePath;
  return { ok: true, path: filePath };
}

async function openLastPdf() {
  if (!lastPdf) throw new UserError('Nenhum PDF foi salvo ainda.');
  if (!fs.existsSync(lastPdf)) throw new UserError('O PDF não está mais na pasta onde foi salvo. Salve de novo.');
  const problem = await shell.openPath(lastPdf);
  if (problem) throw new UserError('O Windows não encontrou um programa para abrir o PDF. Abra o arquivo pela pasta onde foi salvo.');
  return { ok: true };
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.enableSandbox();
  app.setAppUserModelId('br.etiquetapronta.app');
  Menu.setApplicationMenu(null);

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    lockDown();
    printService = createPrintService({ page: PRINT_PAGE, preload: path.join(__dirname, 'preload-print.js') });
    handle('app:listPrinters', listPrinters, []);
    handle('app:printerDetails', printerDetails, {});
    handle('app:print', print);
    handle('app:printDialog', printDialog);
    handle('app:savePdf', savePdf);
    handle('app:openLastPdf', openLastPdf);
    createWindow();
  });
}
