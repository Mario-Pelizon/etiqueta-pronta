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
const openWith = async (name) => { await openDialog(); await page.selectOption('#printer', name); }; // a última usada fica lembrada entre testes
const calls = async () => (await H.qa(ctx)).calls;
const toast = (t) => page.waitForSelector(`#toast:has-text("${t}")`);
const dialogOpen = () => page.evaluate(() => document.getElementById('print-dialog').open);

test('imprimir direto manda impressora, cópias, cor, A4, sem margens e escala 100', async () => {
  await openDialog();
  assert.deepEqual(await page.$$eval('#printer option', (o) => o.map((x) => x.value)), [JET, LASER]);
  await page.selectOption('#printer', LASER);
  await page.fill('#copies', '3'); await page.selectOption('#color-mode', 'gray');
  assert.match(await page.textContent('#print-total'), /6 folhas A4 e imprimir 60 etiquetas/);
  await H.clickPrint(ctx, '#print-go');
  await toast('6 folhas enviadas para a impressora.');
  assert.equal(await dialogOpen(), false);
  const list = await calls();
  assert.equal(list.length, 1);
  const { options: o, sheets, labels, url } = list[0];
  assert.match(url, /print\.html$/);
  assert.deepEqual([sheets, labels], [2, 20]);
  assert.equal(o.silent, true); assert.equal(o.deviceName, LASER); assert.equal(o.copies, 3); assert.equal(o.color, false);
  assert.ok(o.pageSize === 'A4' || (o.pageSize.width === 210000 && o.pageSize.height === 297000));
  assert.equal(o.landscape ?? false, false);
  assert.equal(o.margins.marginType, 'none');
  assert.equal(o.scaleFactor ?? 100, 100); assert.equal(o.pagesPerSheet ?? 1, 1);
  assert.equal(o.printBackground, true);
  assert.equal(await H.windows(ctx), 1, 'janela de impressão ficou aberta');
});

test('colorido, 1 cópia e a impressora usada fica lembrada', async () => {
  await page.reload(); await page.waitForSelector('#sum-main:not(:empty)'); // volta a gravar de verdade
  await openDialog();
  await page.selectOption('#printer', LASER);
  await H.clickPrint(ctx, '#print-go');
  await toast('enviadas para a impressora.');
  const [{ options }] = await calls();
  assert.equal(options.color, true); assert.equal(options.copies, 1);
  await openDialog();
  assert.equal(await page.inputValue('#printer'), LASER);
});

test('falha avisa, mantém a janela e deixa tentar de novo', async () => {
  await H.setQa(ctx, { mode: 'fail' });
  await openDialog(); await H.clickPrint(ctx, '#print-go');
  await toast('A impressora não aceitou o trabalho');
  assert.ok(await page.isVisible('#toast'));
  assert.ok(await dialogOpen() && await page.isEnabled('#print-go'));
  assert.equal(await H.windows(ctx), 1);
  await H.setQa(ctx, { mode: 'ok' });
  await H.clickPrint(ctx, '#print-go'); await toast('2 folhas enviadas');
  assert.equal((await calls()).length, 2);
});

test('janela do Windows: envia, cancela sem erro e avisa falha', async () => {
  await openDialog();
  await H.setQa(ctx, { mode: 'cancel' });
  await page.evaluate(() => { document.getElementById('toast').hidden = true; });
  await H.clickPrint(ctx, '#system-dialog');
  await page.waitForFunction(() => !document.getElementById('system-dialog').disabled);
  assert.equal(await page.isVisible('#toast'), false); assert.ok(await dialogOpen());
  assert.equal((await page.textContent('#system-dialog')).trim(), 'Mais opções do Windows');
  await H.setQa(ctx, { mode: 'fail' });
  await H.clickPrint(ctx, '#system-dialog'); await toast('O Windows não conseguiu imprimir');
  await H.setQa(ctx, { mode: 'ok' });
  await H.clickPrint(ctx, '#system-dialog'); await toast('Folhas enviadas para a impressora.');
  const list = await calls();
  assert.equal(list.length, 3);
  for (const { options: o } of list) { assert.equal(o.silent, false); assert.equal(o.pageSize, 'A4'); assert.equal(o.margins.marginType, 'none'); assert.equal(o.scaleFactor, 100); }
  assert.equal(await H.windows(ctx), 1);
  assert.equal(await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isEnabled()), true);
});

test('avisos de impressora desligada e de margem física', async () => {
  const note = () => page.textContent('#printer-note');
  const items = [{ name: 'Whey', price: '1', qty: 20 }];
  await openWith(JET); // 5x6: sobram 29 mm embaixo, a borda de 12,7 mm não atrapalha
  assert.match(await note(), /Impressora pronta/); assert.equal(await page.textContent('#print-go'), 'Imprimir');
  assert.match(await page.textContent('#printer option:nth-child(2)'), /desligada/);
  await page.selectOption('#printer', LASER);
  assert.match(await note(), /parece desligada/); assert.equal(await page.textContent('#print-go'), 'Imprimir mesmo assim');
  await H.seed(ctx, { config: { heightCm: 4.6, widthCm: 6, gapMm: 0 }, items }); // sobram só 11 mm embaixo
  await openWith(JET);
  assert.match(await note(), /não alcança a borda.*Usar margem de 13 mm/);
  await page.click('#printer-note button');
  assert.equal(await page.inputValue('#margin'), '13');
  assert.match(await note(), /Impressora pronta/);
  assert.ok(await page.isEnabled('#print-go'));
});

test('a margem sugerida pela impressora não pode deixar a etiqueta sem caber', async () => {
  await H.seed(ctx, { config: { heightCm: 27.7, widthCm: 19 }, items: [{ name: 'Whey', price: '1', qty: 2 }] });
  await openWith(JET);
  if (await page.locator('#printer-note button').count()) await page.click('#printer-note button');
  assert.ok(await page.isEnabled('#print-go'), `${await page.textContent('#printer-note')} | ${await page.textContent('#print-total')}`);
});

test('clique duplo e Enter não mandam duas vezes; cópias inválidas são corrigidas', async () => {
  await H.setQa(ctx, { delay: 700 });
  await openDialog();
  await page.fill('#copies', '0'); await page.press('#copies', 'Tab');
  assert.equal(await page.inputValue('#copies'), '1');
  await page.focus('#copies'); await page.keyboard.press('Enter'); await page.waitForTimeout(200);
  assert.equal((await calls()).length, 0, 'Enter nas cópias imprimiu');
  assert.equal(await ctx.app.evaluate(H.checkGuard), true);
  await page.dblclick('#print-go');
  await toast('enviadas');
  await page.waitForTimeout(900);
  assert.equal((await calls()).length, 1);
});

test('pedidos ruins direto na ponte são recusados sem imprimir', async () => {
  assert.equal(await ctx.app.evaluate(H.checkGuard), true);
  const job = { config: {}, items: [{ name: 'a', price: '1', qty: 1 }] };
  for (const [j, o] of [[job, { deviceName: 'Não existe', copies: 1 }], [job, { deviceName: '', copies: 1 }], [job, undefined], [job, { deviceName: JET, copies: 0 }], [job, { deviceName: JET, copies: 1e6 }], [{ config: {}, items: [] }, { deviceName: JET, copies: 1 }], [null, { deviceName: JET, copies: 1 }]]) {
    const r = await page.evaluate(([a, b]) => window.app.print(a, b), [j, o]);
    assert.equal(r.ok, false, JSON.stringify([j, o])); assert.ok(r.error.length > 10);
  }
  assert.equal((await calls()).length, 0);
  assert.equal(await H.windows(ctx), 1);
});

test('fechar o app durante o envio espera o trabalho e então fecha', async () => {
  await H.setQa(ctx, { delay: 1500 });
  await openDialog(); await H.clickPrint(ctx, '#print-go');
  await page.waitForTimeout(700);
  assert.equal((await calls()).length, 1);
  const closed = ctx.app.waitForEvent('close', { timeout: 10000 });
  await ctx.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((w) => w.isVisible()).close(); });
  await page.waitForTimeout(300);
  assert.ok(await H.windows(ctx) >= 1, 'fechou no meio do envio');
  await closed;
  ctx = await H.launch(); page = ctx.page;
});

test('a consulta real de impressoras só lê e responde no formato combinado', async () => {
  // Sem clicar em nada: chama só a função do app que descobre offline e margens.
  const r = await ctx.app.evaluate(async ({ app }) => {
    return process.mainModule.require(app.getAppPath() + '/src/main/printers.js').printerDetails();
  }).catch((e) => ({ error: e.message }));
  if (r.error) return assert.fail(r.error);
  for (const d of Object.values(r)) { assert.equal(typeof d.offline, 'boolean'); if (d.margins) for (const v of Object.values(d.margins)) assert.ok(v >= 0 && v < 60); }
});
