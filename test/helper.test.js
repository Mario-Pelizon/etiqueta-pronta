'use strict';
/* Apoio dos testes de ponta a ponta: abre o app com perfil novo e TRAVA a impressão antes de qualquer clique.
   Rodado sozinho, este arquivo prova que a trava funciona. Os outros o carregam com require. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { _electron } = require('playwright-core');

const ROOT = path.join(__dirname, '..');
const QA_DIR = process.env.ETIQUETA_QA_DIR || path.join(os.tmpdir(), 'etiqueta-pronta-qa');
const FAKES = [
  { name: 'QA Falsa Jato', displayName: 'QA Falsa Jato' },
  { name: 'QA Falsa Laser', displayName: 'QA Falsa Laser' },
];

/* Dentro do processo principal: troca print/_print/getPrintersAsync por dublês em todo webContents
   (protótipo e cada instância). Impressoras são inventadas, então nem um vazamento acharia fila real. */
function installGuard({ app, webContents, BrowserWindow, ipcMain, shell }, fakes) {
  if (globalThis.__qa) return;
  const qa = globalThis.__qa = {
    calls: [], opened: [], mode: 'ok', delay: 0, detailsDelay: 0,
    details: { [fakes[0].name]: { offline: false, margins: { top: 3, right: 3.2, bottom: 12.7, left: 3.2 } }, [fakes[1].name]: { offline: true, margins: null } },
  };
  function fakePrint(options, callback) {
    const wc = this;
    if (options && options.__probe) { qa.probe = (qa.probe || 0) + 1; return; }
    const call = { options: JSON.parse(JSON.stringify(options || {})), url: wc.getURL(), windows: BrowserWindow.getAllWindows().length };
    qa.calls.push(call);
    const finish = () => {
      if (qa.mode === 'ok') callback?.(true, '');
      else callback?.(false, qa.mode === 'cancel' ? 'Print job canceled' : 'Invalid printer settings');
    };
    wc.executeJavaScript('({sheets: document.querySelectorAll("svg.sheet").length, labels: document.querySelectorAll("svg.sheet use").length})')
      .then((r) => { Object.assign(call, r); }, () => {}).finally(() => setTimeout(finish, qa.delay));
  }
  fakePrint.__qaFake = true;
  const fakeList = async () => fakes.map((f) => ({ ...f, description: '', options: {} }));
  const lock = (target) => {
    for (const [key, value] of [['print', fakePrint], ['_print', fakePrint], ['getPrintersAsync', fakeList]]) {
      Object.defineProperty(target, key, { value, writable: false, configurable: false, enumerable: false });
    }
  };
  for (const wc of webContents.getAllWebContents()) lock(wc);
  app.on('web-contents-created', (_e, wc) => lock(wc));
  const probe = new BrowserWindow({ show: false });
  qa.proto = Object.getPrototypeOf(probe.webContents);
  try { lock(qa.proto); } catch { /* protótipo congelado: as instâncias já estão travadas */ }
  probe.webContents.print({ __probe: true });
  probe.destroy();
  shell.openPath = async (file) => { qa.opened.push(file); return ''; };
  ipcMain.removeHandler('app:printerDetails');
  ipcMain.handle('app:printerDetails', async () => { await new Promise((r) => setTimeout(r, qa.detailsDelay)); return qa.details; });
}

/* Só devolve true se uma janela NOVA e todas as existentes caem no dublê. */
function checkGuard({ webContents, BrowserWindow }) {
  const qa = globalThis.__qa;
  if (!qa) return false;
  const before = qa.probe || 0;
  const probe = new BrowserWindow({ show: false });
  const all = webContents.getAllWebContents();
  const fake = all.length > 0 && all.every((wc) => wc.print?.__qaFake === true && wc._print?.__qaFake === true);
  if (fake) probe.webContents.print({ __probe: true });
  probe.destroy();
  return fake && qa.probe === before + 1;
}

async function launch({ dir, state } = {}) {
  fs.mkdirSync(QA_DIR, { recursive: true });
  const userData = dir || fs.mkdtempSync(path.join(QA_DIR, 'perfil-'));
  const exe = process.env.ETIQUETA_EXE;
  const flags = ['--user-data-dir=' + userData, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];
  const app = await _electron.launch({
    executablePath: exe || path.join(ROOT, 'node_modules/electron/dist/electron.exe'),
    args: exe ? flags : [ROOT, ...flags],
    timeout: 30000,
  });
  try {
    await app.evaluate(({ app: a }) => a.whenReady());
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await page.waitForSelector('#sum-main:not(:empty)');
    await app.evaluate(installGuard, FAKES);
    assert.equal(await app.evaluate(checkGuard), true, 'trava de impressão não instalada');
    page.setDefaultTimeout(8000);
    const ctx = { app, page, errors, userData, close: async (keep) => { await app.close(); if (!keep) fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } };
    if (state) await seed(ctx, state);
    return ctx;
  } catch (e) { await app.close(); throw e; }
}

/* Troca o estado salvo e recarrega (o app grava ao sair, por isso a gravação é bloqueada antes). */
async function seed({ app, page }, state) {
  await page.evaluate((s) => {
    localStorage.setItem('etiqueta-pronta', typeof s === 'string' ? s : JSON.stringify(s));
    Storage.prototype.setItem = () => {};
  }, state);
  await page.reload();
  await page.waitForSelector('#sum-main:not(:empty)');
  assert.equal(await app.evaluate(checkGuard), true, 'trava de impressão perdida ao recarregar');
}

/* Único caminho permitido para clicar em algo que imprime. */
async function clickPrint({ app, page }, selector) {
  assert.equal(await app.evaluate(checkGuard), true, 'SEM TRAVA: não clico em imprimir');
  await page.click(selector);
}

const qa = (ctx) => ctx.app.evaluate(() => { const { proto, ...rest } = globalThis.__qa; return JSON.parse(JSON.stringify(rest)); });
const setQa = (ctx, patch) => ctx.app.evaluate((_e, p) => { Object.assign(globalThis.__qa, p); }, patch);
const windows = (ctx) => ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
const frame = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

module.exports = { ROOT, QA_DIR, FAKES, launch, seed, clickPrint, checkGuard, qa, setQa, windows, frame };

if (require.main === module) {
  const test = require('node:test');
  test('a trava pega toda janela nova e a lista só tem impressoras inventadas', async () => {
    const ctx = await launch();
    try {
      const r = await ctx.app.evaluate(async ({ BrowserWindow }) => {
        const w = new BrowserWindow({ show: false });
        const out = { print: w.webContents.print.__qaFake, raw: w.webContents._print.__qaFake, list: (await w.webContents.getPrintersAsync()).map((p) => p.name) };
        w.destroy();
        return out;
      });
      assert.deepEqual(r, { print: true, raw: true, list: FAKES.map((f) => f.name) });
      assert.equal((await qa(ctx)).calls.length, 0);
    } finally { await ctx.close(); }
  });
}
