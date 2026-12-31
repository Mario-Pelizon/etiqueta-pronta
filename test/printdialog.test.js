'use strict';
/* Nada aqui chega a uma impressora: ver installGuard em helper.test.js. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helper.test.js');

let ctx, page;
const [JET, LASER] = H.FAKES.map((f) => f.name);
before(async () => { ctx = await H.launch(); page = ctx.page; });
after(async () => { await ctx?.close(); });
beforeEach(async () => {
  await H.seed(ctx, { config: {}, items: [{ brand: 'Hero', name: 'Whey', price: '199,90', qty: 20 }] });
  await H.setQa(ctx, { calls: [], mode: 'ok', delay: 0, detailsDelay: 0 });
});
const openDialog = async () => { await H.clickPrint(ctx, '#print'); await page.waitForFunction(() => !document.getElementById('printer').disabled && !document.getElementById('print-go').disabled); await page.waitForTimeout(150); };
const calls = async () => (await H.qa(ctx)).calls;
const toast = (t) => page.waitForSelector(`#toast:has-text("${t}")`);
const dialogOpen = () => page.evaluate(() => document.getElementById('print-dialog').open);

test('Imprimir espera a verificação da impressora, no máximo 8 s, sem travar o Cancelar', async () => {
  await H.setQa(ctx, { detailsDelay: 7000 });
  await page.reload(); await page.waitForSelector('#sum-main:not(:empty)');
  await H.clickPrint(ctx, '#print');
  await page.waitForSelector('#printer-note:has-text("Verificando")');
  assert.ok(await page.isDisabled('#print-go'));
  await page.waitForFunction(() => !document.getElementById('print-go').disabled, null, { timeout: 10000 });
  await H.setQa(ctx, { detailsDelay: 12000 });
  await page.reload(); await page.waitForSelector('#sum-main:not(:empty)');
  const t0 = Date.now();
  await H.clickPrint(ctx, '#print');
  await page.click('#print-dialog button[value=cancel]'); assert.equal(await dialogOpen(), false);
  await H.clickPrint(ctx, '#print');
  await page.waitForFunction(() => !document.getElementById('print-go').disabled, null, { timeout: 11000 });
  assert.ok(Date.now() - t0 < 10500, `${Date.now() - t0} ms`);
  assert.equal((await calls()).length, 0);
});

test('texto cortado é avisado na lista e na janela de impressão', async () => {
  await H.seed(ctx, { config: { heightCm: 1.5, widthCm: 2 }, items: [{ name: 'Whey', price: '1', qty: 1 }, { name: 'Supercalifragilístico '.repeat(5), price: '1', qty: 1 }] });
  assert.equal(await page.textContent('.item:nth-child(2) small'), 'Texto cortado: não coube');
  await openDialog();
  assert.match(await page.textContent('#print-cut'), /1 etiqueta tem texto cortado/);
  assert.ok(await page.isVisible('#print-cut'));
  await page.click('#print-dialog button[value=cancel]');
  await H.seed(ctx, { config: {}, items: [{ name: 'Whey', price: '1', qty: 1 }] });
  await openDialog(); assert.equal(await page.isVisible('#print-cut'), false);
});
