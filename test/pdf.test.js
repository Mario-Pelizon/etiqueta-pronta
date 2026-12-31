'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const H = require('./helper.test.js');
const L = require('../src/core/layout.js');

const MM = 25.4 / 72, TOL = 0.2;
let ctx, page, pdfjs, n = 0;
before(async () => {
  pdfjs = await import(pathToFileURL(path.join(H.ROOT, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href);
  ctx = await H.launch(); page = ctx.page;
});
after(async () => { await ctx?.close(); });

const stubSave = (result) => ctx.app.evaluate(({ dialog }, r) => { dialog.showSaveDialog = async (_w, options) => { globalThis.__qa.saveOptions = options; return r; }; }, result);
const out = () => path.join(ctx.userData, `saida-${++n}.pdf`);
const item = (o) => ({ brand: 'Hero Nutrition', name: 'Whey Protein', price: '199,90', qty: 6, ...o });

const mul = (m, t) => [m[0] * t[0] + m[2] * t[1], m[1] * t[0] + m[3] * t[1], m[0] * t[2] + m[2] * t[3], m[1] * t[2] + m[3] * t[3], m[0] * t[4] + m[2] * t[5] + m[4], m[1] * t[4] + m[3] * t[5] + m[5]];
const box = (m, [x0, y0, x1, y1]) => {
  const xs = [], ys = [];
  for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) { xs.push(m[0] * x + m[2] * y + m[4]); ys.push(m[1] * x + m[3] * y + m[5]); }
  return { l: Math.min(...xs), r: Math.max(...xs), b: Math.min(...ys), t: Math.max(...ys) };
};

/* Lê uma página do PDF: caixas pintadas (mm, origem no alto à esquerda) e textos. */
async function readPage(doc, number) {
  const p = await doc.getPage(number), O = pdfjs.OPS, height = p.view[3];
  const mm = (b) => ({ x: b.l * MM, y: (height - b.t) * MM, w: (b.r - b.l) * MM, h: (b.t - b.b) * MM });
  const { fnArray, argsArray } = await p.getOperatorList();
  let m = [1, 0, 0, 1, 0, 0], fill = null, stroke = null;
  const stack = [], painted = [];
  fnArray.forEach((fn, i) => {
    const a = argsArray[i];
    if (fn === O.save) stack.push([m, fill, stroke]);
    else if (fn === O.restore) [m, fill, stroke] = stack.pop();
    else if (fn === O.transform) m = mul(m, [...a]);
    else if (fn === O.setFillRGBColor) fill = a[0];
    else if (fn === O.setStrokeRGBColor) stroke = a[0];
    else if (fn === O.paintFormXObjectBegin && a[0]) { stack.push([m, fill, stroke]); m = mul(m, [...a[0]]); }
    else if (fn === O.paintFormXObjectEnd) { if (stack.length) [m, fill, stroke] = stack.pop(); }
    else if (fn === O.constructPath && a[0] !== O.endPath && a[2]) {
      const isStroke = a[0] === O.stroke || a[0] === O.closeStroke;
      painted.push({ ...mm(box(m, [...a[2]])), color: isStroke ? stroke : fill, isStroke });
    }
  });
  const texts = (await p.getTextContent()).items.filter((t) => t.str.trim()).map((t) => ({ str: t.str, ...mm(box(t.transform, [0, -0.2, t.width / Math.hypot(t.transform[0], t.transform[1]), 0.7])) }));
  return { size: [(p.view[2] - p.view[0]) * MM, (p.view[3] - p.view[1]) * MM], painted, texts };
}
async function open(file) {
  const raw = fs.readFileSync(file);
  return { raw: raw.toString('latin1'), doc: await pdfjs.getDocument({ data: new Uint8Array(raw), verbosity: 0 }).promise };
}
async function make(job) {
  const file = out();
  await stubSave({ canceled: false, filePath: file });
  const r = await page.evaluate((j) => window.app.savePdf(j), job);
  assert.deepEqual(r, { ok: true, path: file });
  return open(file);
}

const CASES = {
  'padrão 5x6': { config: {}, items: [item({ qty: 20 }), item({ name: 'Pão de Açúcar', qty: 12 })] },
  'girada': { config: { rotate: true, style: 'light' }, items: [item({ qty: 30 })] },
  'girada à força 10x25': { config: { heightCm: 10, widthCm: 25 }, items: [item({ qty: 3 })] },
  'mínima, margem 3, sem espaço': { config: { heightCm: 1.5, widthCm: 2, marginMm: 3, gapMm: 0 }, items: [item({ qty: 200 })] },
  'margem 17,5, espaço 5,5, sem linhas': { config: { heightCm: 4.3, widthCm: 7.7, marginMm: 17.5, gapMm: 5.5, cutLines: false, color: '#b3141b' }, items: [item({ qty: 11 })] },
  'folha quase inteira': { config: { heightCm: 27.7, widthCm: 19 }, items: [item({ qty: 2 })] },
};
for (const [title, job] of Object.entries(CASES)) {
  test(`PDF ${title}: folhas, A4, margem, posições e fonte`, async () => {
    const { raw, doc } = await make(job);
    const { config, items } = L.normalizeJob(job), plan = L.plan(config, items), g = plan.grid;
    assert.equal(doc.numPages, plan.pages);
    for (let i = 0; i < plan.pages; i++) {
      const p = await readPage(doc, i + 1);
      assert.ok(Math.abs(p.size[0] - 210) < 0.3 && Math.abs(p.size[1] - 297) < 0.3, `página ${p.size}`);
      const inside = (b, what) => {
        const m = config.marginMm - TOL;
        assert.ok(b.x >= m && b.y >= m && b.x + b.w <= 210 - m && b.y + b.h <= 297 - m, `${what} fora da margem na folha ${i + 1}: ${JSON.stringify(b)}`);
      };
      const ink = p.painted.filter((b) => b.isStroke || !/^#fff(fff)?$/i.test(b.color));
      ink.forEach((b) => inside(b, 'traço/cor')); p.texts.forEach((t) => inside(t, `texto "${t.str}"`));
      const labels = p.painted.filter((b) => !b.isStroke && /^#ffffff$/i.test(b.color) && Math.abs(b.w - g.cellW) < TOL && Math.abs(b.h - g.cellH) < TOL);
      const want = L.pageSlots(plan, i);
      assert.equal(labels.length, want.length, `etiquetas na folha ${i + 1}`);
      want.forEach((s, k) => assert.ok(Math.abs(labels[k].x - s.x) < TOL && Math.abs(labels[k].y - s.y) < TOL, `folha ${i + 1} etiqueta ${k}: ${JSON.stringify(labels[k])} != ${JSON.stringify(s)}`));
      assert.equal(ink.some((b) => b.isStroke), config.cutLines);
      assert.equal(p.texts.filter((t) => t.str === 'R$').length, want.length);
      want.forEach((s) => {
        const mine = p.texts.filter((t) => t.x + t.w / 2 > s.x && t.x + t.w / 2 < s.x + g.cellW && t.y + t.h / 2 > s.y && t.y + t.h / 2 < s.y + g.cellH).map((t) => t.str).join('').replace(/\s/g, '');
        const it = items[s.item], { int, dec } = L.priceParts(L.parsePrice(it.price));
        for (const part of [it.brand, it.name, 'R$', int, dec]) assert.ok(mine.includes(part.replace(/\s/g, '')), `falta "${part}" em "${mine}"`);
      });
    }
    const names = [...raw.matchAll(/\/FontName\s*\/([^\s/]+)/g)].map((x) => x[1]);
    assert.ok(names.length > 0 && names.every((x) => /^[A-Z]{6}\+BarlowCondensed-/.test(x)), names.join());
    assert.ok((raw.match(/\/FontFile2/g) || []).length >= names.length, 'fonte não embutida');
  });
}

test('mesmo PDF pela tela: aviso, abrir e nome sugerido', async () => {
  const file = out();
  await stubSave({ canceled: false, filePath: file });
  await page.click('#pdf');
  await page.waitForSelector('#toast:has-text("PDF salvo.")');
  assert.equal((await open(file)).doc.numPages, 1);
  await page.click('#toast button');
  await page.waitForTimeout(300);
  const q = await H.qa(ctx);
  assert.deepEqual(q.opened.map((f) => path.normalize(f)), [path.normalize(file)]);
  assert.match(q.saveOptions.defaultPath, /Etiquetas \d{4}-\d\d-\d\d\.pdf$/);
  assert.equal(await H.windows(ctx), 1);
});

test('cancelar o PDF não mostra erro; falha ao gravar explica o que fazer', async () => {
  await page.evaluate(() => { document.getElementById('toast').hidden = true; });
  await stubSave({ canceled: true, filePath: '' });
  await page.click('#pdf'); await page.waitForTimeout(400);
  assert.equal(await page.isVisible('#toast'), false);
  assert.equal(await page.textContent('#pdf'), 'Salvar PDF');
  await stubSave({ canceled: false, filePath: path.join(ctx.userData, 'nao', 'existe.pdf') });
  await page.click('#pdf');
  await page.waitForSelector('#toast.error-toast:has-text("não existe mais")');
  assert.ok(await page.isEnabled('#pdf') && await page.isEnabled('#print'));
  const empty = await page.evaluate(() => window.app.savePdf({ config: {}, items: [] }));
  assert.equal(empty.ok, false); assert.match(empty.error, /Adicione pelo menos uma/);
  const noFit = await page.evaluate(() => window.app.savePdf({ config: { heightCm: 28, widthCm: 28 }, items: [{ name: 'a', price: '1', qty: 1 }] }));
  assert.equal(noFit.ok, false);
  assert.equal(await H.windows(ctx), 1);
});

test('2000 etiquetas geram 134 folhas', async (t) => {
  const t0 = Date.now();
  const { doc } = await make({ config: {}, items: [item({ qty: 2000 })] });
  t.diagnostic(`${Date.now() - t0} ms`);
  assert.equal(doc.numPages, 134);
});
