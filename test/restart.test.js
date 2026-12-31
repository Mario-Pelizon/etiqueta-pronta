'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const H = require('./helper.test.js');

test('etiquetas e ajustes continuam depois de fechar e abrir', async () => {
  let ctx = await H.launch();
  const dir = ctx.userData;
  try {
    let { page } = ctx;
    await page.fill('#height', '4'); await page.fill('#width', '7,5');
    await page.click('#add');
    await page.fill('.item.open [data-field=name]', 'Pão de Açúcar'); await page.fill('.item.open [data-field=price]', '1.299,9'); await page.fill('.item.open [data-field=qty]', '33');
    await page.click('#settings summary');
    await page.click('.segmented label:nth-child(2)'); await page.click('#colors label:nth-child(3)');
    await page.fill('#margin', '12');
    await ctx.close(true); // fecha logo em seguida: nada pode se perder
    ctx = await H.launch({ dir });
    page = ctx.page;
    await H.frame(page);
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'dark');
    const v = async (s) => page.inputValue(s);
    assert.deepEqual([await v('#height'), await v('#width'), await v('#margin')], ['4', '7,5', '12']);
    assert.ok(await page.isChecked('[name=style][value=light]') && await page.isChecked('#colors label:nth-child(3) input'));
    assert.equal(await page.locator('.item').count(), 2);
    assert.match(await page.textContent('#sum-main'), /para 39 etiquetas/);
    await page.click('.item:nth-child(2)');
    assert.equal(await v('.item.open [data-field=name]'), 'Pão de Açúcar');
    assert.equal(await v('.item.open [data-field=price]'), '1.299,90');
    assert.deepEqual(ctx.errors, []);
  } finally { await ctx.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
