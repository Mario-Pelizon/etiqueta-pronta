'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helper.test.js');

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
const uses = () => page.locator('.sheet use').count();

test('adicionar, duplicar, remover com desfazer e limpar', async () => {
  await page.click('#add'); await settle();
  assert.equal(await cards(), 2); assert.equal(await focused(), 'name');
  await field('name').fill('Creatina'); await field('price').fill('89,9'); await field('price').press('Tab');
  assert.equal(await field('price').inputValue(), '89,90');
  await page.click('.item.open >> text=Duplicar'); await settle();
  assert.equal(await cards(), 3); assert.equal(await field('name').inputValue(), 'Creatina');
  await page.click('.item.open >> text=Remover'); await settle();
  assert.equal(await cards(), 2);
  await page.click('#toast button'); await settle();
  assert.equal(await cards(), 3);
  await page.click('#clear'); await settle();
  assert.equal(await cards(), 1); assert.equal(await field('name').inputValue(), '');
  await page.click('#toast button'); await settle();
  assert.equal(await cards(), 3);
});

test('desfazer uma remoção não apaga o que foi feito depois', async () => {
  await page.click('.item.open >> text=Duplicar');
  await page.click('.item.open >> text=Remover');
  await page.click('#add'); await field('name').fill('NOVA'); await field('price').fill('10');
  // O aviso com Desfazer some na próxima edição; se ainda estiver lá, usá-lo não pode apagar a etiqueta nova.
  if (await page.isVisible('#toast button')) { await page.click('#toast button'); await settle(); }
  const names = await page.evaluate(() => [...document.querySelectorAll('.item')].map((c) => c.querySelector('[data-field=name]')?.value ?? c.querySelector('strong').textContent));
    assert.ok(names.includes('NOVA'));
});

test('texto hostil vira só texto', async () => {
  const evil = '<img src=x onerror="window.__hacked=1">';
  for (const f of ['brand', 'name']) await field(f).fill(evil + '</symbol><script>window.__hacked=1</script>');
  await page.click('#add'); await settle();
  assert.equal(await page.evaluate(() => window.__hacked), undefined);
  assert.equal(await page.locator('#items img, #defs img, #defs script, #sheets img').count(), 0);
  assert.ok((await text('.item-text strong')).startsWith(evil));
  await page.click('.item:first-child'); await field('price').fill('"><img src=x onerror=1>'); await field('price').press('Tab');
  assert.match(await text('#error-price'), /Valor inválido/);
  assert.deepEqual(ctx.errors, []);
});

test('caracteres raros não derrubam a prévia', async () => {
  for (const s of ['\u202Eabc', '👩‍👩‍👧 Pão', 'a\u0000b', '𝔘𝔫𝔦', '\ud83d', '   ', '&amp; "x"', 'مرحبا']) {
    await field('name').fill(s); await settle();
    assert.equal(await uses(), 6, JSON.stringify(s));
  }
  assert.deepEqual(ctx.errors, []);
});

test('estado salvo estragado não impede a abertura', async () => {
  for (const bad of ['{quebrado', '[]', '{"items":[null,5],"config":{"heightCm":"x","color":"url(x)"}}', '{"items":"x"}']) {
    await H.seed(ctx, bad);
    assert.ok(await cards() >= 1, bad);
  }
  assert.deepEqual(ctx.errors, []);
});

/* Limites largos: servem para pegar piora grande mesmo com o computador ocupado. */
for (const [title, config, limit] of [['5x6', {}, 120], ['1,5x2 (a menor)', { heightCm: 1.5, widthCm: 2, gapMm: 0 }, 300]]) test(`8 etiquetas de 2000 em ${title}: digitar continua rápido`, async (t) => {
  await H.seed(ctx, { config, items: Array.from({ length: 8 }, (_, i) => ({ ...ITEM, name: 'Produto ' + i, qty: 2000 })) });
  await page.evaluate(() => {
    window.__lat = [];
    document.addEventListener('input', () => { const t0 = performance.now(); requestAnimationFrame(() => setTimeout(() => window.__lat.push(performance.now() - t0), 0)); }, true);
  });
  const run = async (f, value) => {
    await page.evaluate(() => { window.__lat = []; });
    await field(f).click(); if (f !== 'qty') await page.keyboard.press('End');
    for (const c of value) { await page.keyboard.type(c); await page.waitForTimeout(30); }
    await page.waitForTimeout(100);
    const v = (await page.evaluate(() => window.__lat)).sort((a, b) => a - b);
    return { median: v[v.length >> 1], max: v.at(-1), n: v.length };
  };
  const name = await run('name', ' de chocolate com amendoim');
  const qty = await run('qty', '1999');
  t.diagnostic(`folhas: ${await page.locator('.sheet').count()}; nome ${JSON.stringify(name)}; quantidade ${JSON.stringify(qty)}`);
  assert.ok(name.median < limit, `nome ${JSON.stringify(name)}`);
  assert.ok(qty.median < limit * 1.5, `quantidade ${JSON.stringify(qty)}`);
});

test('marca de exemplo só aparece na etiqueta toda vazia', async () => {
  const ghost = () => page.evaluate(() => [...document.querySelectorAll('#defs symbol')].at(-1).textContent.includes('Marca'));
  await page.click('#add'); await settle(); assert.equal(await ghost(), true);
  await field('name').fill('X'); await settle(); assert.equal(await ghost(), false);
  await field('name').fill(''); await field('price').fill('5'); await settle(); assert.equal(await ghost(), false);
});
