'use strict';
/* Clicar em cada ajuste, com a janela em vários tamanhos, não pode deslocar nem cortar o painel. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch } = require('./helper.test.js');

const CONTROLS = ['[name=style][value=light]', '[name=style][value=band]', ...require('../src/core/layout.js').COLORS.map((c) => `[name=color][value="${c}"]`), '#cut', '#rotate'];

test('os ajustes não quebram a tela ao clicar ou usar o teclado', async () => {
  const ctx = await launch();
  const { app, page } = ctx;
  try {
    await page.click('#add');
    await page.click('#settings summary');
    const shifted = () => page.evaluate(() => [...document.querySelectorAll('html, body, main, .panel, .stage, .titlebar')]
      .filter((e) => e.scrollTop || e.scrollLeft).map((e) => `${e.className || e.tagName} ${e.scrollTop}`));
    const problems = [];
    for (const [w, h] of [[1360, 860], [1040, 680], [1360, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [a, b]) => BrowserWindow.getAllWindows()[0].setSize(a, b), [w, h]);
      for (const sel of CONTROLS) {
        const label = page.locator('label', { has: page.locator(sel) });
        await label.click();
        problems.push(...(await shifted()).map((s) => `${w}x${h} clique ${sel}: ${s}`));
        await page.locator(sel).focus();
        await page.keyboard.press('Tab');
        problems.push(...(await shifted()).map((s) => `${w}x${h} teclado ${sel}: ${s}`));
        const box = await label.boundingBox(), panel = await page.locator('.panel').boundingBox();
        assert.ok(box && panel.height > 300);
      }
      for (const id of ['#margin', '#gap', '#height', '#width']) {
        await page.click(id);
        problems.push(...(await shifted()).map((s) => `${w}x${h} ${id}: ${s}`));
      }
    }
    assert.deepEqual(problems, []);
  } finally { await ctx.close(); }
});

test('valor inválido não faz perder o próximo clique', async () => {
  const ctx = await launch(), { page } = ctx;
  try {
    await page.fill('.item.open [data-field=price]', 'abc');
    const box = await page.locator('#add').boundingBox();
    await page.mouse.move(box.x + 40, box.y + 20);
    await page.mouse.down(); await page.waitForTimeout(120); await page.mouse.up();
    assert.equal(await page.locator('.item').count(), 2);
    await page.click('.item:not(.open) .item-head');
    await page.focus('.item.open [data-field=price]'); await page.keyboard.press('Tab');
    assert.ok(await page.locator('#error-price').isVisible());
  } finally { await ctx.close(); }
});

test('setas rápidas e mudança de tamanho mantêm a folha certa', async () => {
  const ctx = await launch(), { app, page } = ctx;
  const label = () => page.textContent('#page-label');
  const visible = () => page.evaluate(() => { const s = document.querySelector('.sheet.current').getBoundingClientRect(); return s.top < innerHeight * 0.5 && s.bottom > innerHeight * 0.4; });
  try {
    await page.fill('.item.open [data-field=qty]', '160');
    await page.waitForFunction(() => document.querySelector('#page-label').textContent === 'Folha 1 de 11');
    for (const pause of [30, 120]) {
      for (let i = 0; i < 5; i++) { await page.click('#next'); await page.waitForTimeout(pause); }
      await page.waitForTimeout(900);
      assert.equal(await label(), 'Folha 6 de 11', `pausa ${pause}`);
      assert.ok(await visible());
      for (let i = 0; i < 5; i++) { await page.click('#prev'); await page.waitForTimeout(pause); }
      await page.waitForTimeout(900);
      assert.equal(await label(), 'Folha 1 de 11');
    }
    for (let i = 0; i < 5; i++) await page.click('#next');
    await page.waitForTimeout(900);
    for (const [w, h] of [[1040, 680], [1360, 860]]) {
      await app.evaluate(({ BrowserWindow }, [a, b]) => BrowserWindow.getAllWindows()[0].setSize(a, b), [w, h]);
      await page.waitForTimeout(500);
      assert.equal(await label(), 'Folha 6 de 11', `${w}x${h}`);
      assert.ok(await visible(), `${w}x${h}`);
    }
  } finally { await ctx.close(); }
});
