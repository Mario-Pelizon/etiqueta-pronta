'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helper.test.js');
const L = require('../src/core/layout.js');

const ITEM = { brand: 'Hero Nutrition', name: 'Whey Protein', price: '199,90', qty: 6 };
let ctx, page;
before(async () => { ctx = await H.launch(); page = ctx.page; });
after(async () => { await ctx?.close(); });
beforeEach(async () => { await H.seed(ctx, { config: {}, items: [ITEM] }); ctx.errors.length = 0; });

const text = (s) => page.textContent(s);
const cards = () => page.locator('.item').count();
const settle = () => H.frame(page);
const field = (f) => page.locator(`.item.open [data-field=${f}]`);
const focused = () => page.evaluate(() => document.activeElement.dataset.field || document.activeElement.id);
const typeIn = async (sel, value) => { await page.click(sel); await page.keyboard.type(value); await settle(); };
const uses = () => page.locator('.sheet use').count();

test('primeira abertura mostra o exemplo pronto', async () => {
  assert.match(await text('#sum-main'), /1 folha A4 para 6 etiquetas/);
  assert.equal(await uses(), 6);
  assert.equal(await page.inputValue('#height') + 'x' + await page.inputValue('#width'), '5x6');
});

for (const [typed, h, w] of [['5x6', '5', '6'], ['3 x 5', '3', '5'], ['7X9', '7', '9'], ['5x10', '5', '10'], ['10x15', '10', '15'], ['4x5,5', '4', '5,5'], ['5,5x6', '5,5', '6']]) {
  test(`digitar "${typed}" na Altura`, async () => {
    await typeIn('#height', typed);
    await page.keyboard.press('Tab'); await settle();
    assert.deepEqual([await page.inputValue('#height'), await page.inputValue('#width')], [h, w]);
  });
}
test('colar "10x15" na Altura', async () => {
  await page.fill('#height', '10x15'); await page.press('#height', 'Tab');
  assert.deepEqual([await page.inputValue('#height'), await page.inputValue('#width')], ['10', '15']);
});

test('altura e largura separadas, tamanhos prontos e tamanho que não cabe', async () => {
  await typeIn('#height', '4'); await typeIn('#width', '10'); await page.keyboard.press('Tab'); await settle();
  const g = L.grid(L.normalizeConfig({ heightCm: 4, widthCm: 10 }));
  assert.match(await text('#size-note'), new RegExp(`Cabe[m]? ${g.perPage} por folha`));
  await page.click('#presets button:nth-child(2)'); await settle();
  assert.equal(await page.inputValue('#width'), '5');
  await typeIn('#height', '28'); await typeIn('#width', '28'); await page.keyboard.press('Tab'); await settle();
  assert.match(await text('#size-note'), /Não cabe/);
  assert.ok(await page.isDisabled('#print') && await page.isDisabled('#pdf'));
});

test('entradas ruins de tamanho avisam e voltam a um valor válido', async () => {
  for (const [bad, expected, message] of [['abc', '5', /Use um número entre/], ['0', '1,5', /Use um número entre/], ['999', '27,7', /Com margem de 10 mm, a etiqueta pode ter até 27,7 × 19 cm/], ['', '27,7', /Use um número entre/], ['-3', '27,7', /Use um número entre/]]) {
    await page.fill('#height', bad); await page.press('#height', 'Tab'); await settle();
    assert.equal(await page.inputValue('#height'), expected, `"${bad}"`);
    assert.match(await text('#toast span'), message, `"${bad}"`); assert.ok(await page.isVisible('#toast'));
  }
});

test('quantidade digitando, com botões e com setas', async () => {
  await field('qty').click(); await page.keyboard.type('40'); await settle();
  assert.match(await text('#sum-main'), /para 40 etiquetas/);
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowDown');
  assert.equal(await field('qty').inputValue(), '41');
  await page.click('.item.open [aria-label="Mais uma"]'); await page.click('.item.open [aria-label="Menos uma"]'); await page.click('.item.open [aria-label="Menos uma"]'); await settle();
  assert.match(await text('#sum-main'), /para 40 etiquetas/);
  for (const [bad, good] of [['0', '1'], ['', '1'], ['9999', '2000'], ['abc', '1']]) {
    await field('qty').fill(bad); await field('qty').press('Tab'); await settle();
    assert.equal(await field('qty').inputValue(), good, `"${bad}"`);
  }
});

test('quantidade com vírgula ou sinal não vira outro número', async () => {
  for (const bad of ['2,5', '1.5']) {
    await field('qty').fill(bad); await field('qty').press('Tab');
    assert.ok(Number(await field('qty').inputValue()) <= 3, `"${bad}" virou ${await field('qty').inputValue()}`);
  }
});

test('passou de 1 folha: aviso, número de folhas e navegação', async () => {
  assert.equal(await page.locator('#sum-main em').count(), 0);
  await field('qty').fill('15'); await settle();
  assert.match(await text('#sum-main'), /^1 folha A4 para 15/);
  await field('qty').fill('50'); await settle();
  assert.match(await text('#sum-main'), /4 folhas A4 para 50 etiquetas Passou de 1 folha/);
  assert.match(await text('#sum-detail'), /15 por folha.*sobram 10 espaços/);
  assert.equal(await page.locator('.sheet').count(), 4);
  assert.equal(await text('#page-label'), 'Folha 1 de 4');
  assert.ok(await page.isDisabled('#prev'));
  for (const n of [2, 3, 4]) { await page.click('#next'); await page.waitForTimeout(900); assert.equal(await text('#page-label'), `Folha ${n} de 4`); }
  assert.ok(await page.isDisabled('#next'));
  await page.click('#prev'); await page.waitForTimeout(900); assert.equal(await text('#page-label'), 'Folha 3 de 4');
  assert.equal(await text('#fill'), 'Completar com mais 10');
  await page.click('#fill'); await settle();
  assert.match(await text('#sum-main'), /4 folhas A4 para 60/);
  assert.equal(await page.isVisible('#fill'), false);
  await page.click('#toast button'); await settle();
  assert.match(await text('#sum-main'), /4 folhas A4 para 50/);
});

test('dois cliques rápidos em Próxima avançam duas folhas', async () => {
  await field('qty').fill('70'); await settle();
  await page.click('#next'); await page.waitForTimeout(150); await page.click('#next'); await page.waitForTimeout(1200);
  assert.equal(await text('#page-label'), 'Folha 3 de 5');
});

test('sem nome ou valor não abre a impressão e leva ao campo', async () => {
  await page.click('#add'); await settle();
  await page.click('.item:first-child'); await settle();
  for (const [button, fill, focus] of [['#print', null, 'name'], ['#pdf', null, 'name'], ['#print', 'Creatina', 'price']]) {
    if (fill) await field('name').fill(fill);
    if (button === '#print') await H.clickPrint(ctx, button); else await page.click(button);
    await settle();
    assert.equal(await focused(), focus);
    assert.ok(await page.isVisible(`#error-${focus}`) && await page.isHidden(focus === 'name' ? '#error-price' : '#error-name'));
    assert.match(await text('#toast span'), /^Etiqueta 2: falta o/);
    assert.equal(await page.evaluate(() => document.getElementById('print-dialog').open), false);
  }
  await field('price').fill('12,345'); await H.clickPrint(ctx, '#print');
  assert.match(await text('#error-price'), /Valor inválido/);
  assert.equal(await field('price').getAttribute('aria-invalid'), 'true'); assert.equal(await field('name').getAttribute('aria-invalid'), 'false');
  assert.equal((await H.qa(ctx)).calls.length, 0);
});

test('"Completar" some enquanto a etiqueta aberta está incompleta', async () => {
  assert.ok(await page.isVisible('#fill'));
  await field('price').fill(''); await settle(); assert.equal(await page.isVisible('#fill'), false);
  await field('price').fill('10'); await settle(); assert.ok(await page.isVisible('#fill'));
  await page.click('#add'); await settle(); assert.equal(await page.isVisible('#fill'), false);
});

test('o aviso some na próxima edição', async () => {
  await field('price').fill(''); await H.clickPrint(ctx, '#print');
  assert.ok(await page.isVisible('#toast'));
  await field('price').fill('9'); assert.equal(await page.isVisible('#toast'), false);
});

test('passar de 2000 etiquetas avisa o limite', async () => {
  await field('qty').fill('9999'); await field('qty').press('Tab'); await settle();
  assert.equal(await field('qty').inputValue(), '2000');
  assert.ok(await page.isVisible('#toast'), 'o aviso do limite não aparece');
  assert.match(await text('#toast span'), /máximo é 2\.000/);
});

test('limite de tamanho acompanha a margem', async () => {
  await page.click('#settings summary');
  await page.fill('#margin', '30'); await page.press('#margin', 'Tab');
  await page.fill('#height', '27'); await page.press('#height', 'Tab'); await settle();
  assert.equal(await page.inputValue('#height'), '23,7');
  assert.match(await text('#toast span'), /margem de 30 mm.*23,7 × 15 cm/);
  await page.fill('#width', '20'); await page.press('#width', 'Tab'); await settle();
  assert.match(await text('#size-note'), /Não cabe na folha A4.*23,7 × 15 cm/);
});
