'use strict';
/* O texto desenhado de verdade (tinta, não a conta do núcleo) cabe na etiqueta e não se sobrepõe. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helper.test.js');
const L = require('../src/core/layout.js');

let ctx, page;
before(async () => { ctx = await H.launch(); page = ctx.page; });
after(async () => { await ctx?.close(); });

const SIZES = [[1.5, 2], [1.5, 5], [1.5, 28], [2, 2], [2, 4], [2.5, 6], [3, 5], [3, 10], [4, 10], [5, 6], [5, 11], [5, 11.1], [6, 3], [7, 10], [10, 2], [10, 15], [15, 10], [19, 28], [28, 2], [28, 5], [28, 19], [28, 28]];
const NAMES = {
  curto: 'Whey', normal: 'Whey Protein', longo: 'Barra de Proteína Crocante sabor Amendoim com Cobertura de Chocolate Belga, caixa com 12 unidades de 45 g cada',
  palavrona: 'Supercalifragilisticexpialidocious'.repeat(3), acentos: 'ÁÊÕ ÇÃÔ Àgjpqy ÍÚÜ açúcar', acentosUmaLinha: 'ÂÇÃgj', maiusculas: 'WWWWW MMMMM QQQQQ ÇÇÇÇÇ', limite: 'Ç'.repeat(120),
};
const PRICES = ['0,01', '199,90', '9999999,99'];
const BRANDS = ['', 'Hero Nutrition', 'Çãgjq ÂÉ', 'Companhia Brasileira de Suplementos Alimentares e Nutrição Esportiva Ltda'];

/* Dentro da página: desenha 1 mm = 1 unidade e mede a tinta de cada <text>. */
function measureAll({ sizes, names, prices, brands, styles }) {
  const measure = Label.createMeasurer(document);
  const ctx2d = document.createElement('canvas').getContext('2d');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('font-family', `'${Label.FONT}'`);
  svg.setAttribute('text-rendering', 'geometricPrecision');
  document.body.append(svg);
  const bad = {}, stats = { labels: 0, texts: 0, truncated: 0, widest: 0, minPt: 99 };
  const report = (kind, amount, info) => {
    const b = bad[kind] ||= { count: 0, worst: 0, example: null };
    b.count++;
    if (sizes.length < 9) (b.list ||= []).push(info + ' ' + amount.toFixed(2));
    if (amount > b.worst) { b.worst = Math.round(amount * 1000) / 1000; b.example = info; }
  };
  for (const [h, w] of sizes) for (const style of styles) for (const [kind, name] of Object.entries(names)) for (const price of prices) for (const brand of brands) {
    const config = Layout.normalizeConfig({ heightCm: h, widthCm: w, style });
    const drawn = Label.drawLabel(Layout.normalizeItem({ name, price, brand }), config, measure, false);
    if (Label.drawLabel(Layout.normalizeItem({ name, price, brand }), config, measure, true).svg !== drawn.svg) report('prévia diferente do impresso', 1, `${h}x${w} ${style} ${kind}`);
    svg.innerHTML = drawn.svg;
    stats.labels++;
    if (drawn.truncated) stats.truncated++;
    const W = w * 10, HH = h * 10, info = `${h}x${w} ${style} nome=${kind} valor=${price} marca="${brand}"`;
    const texts = [...svg.querySelectorAll('text')];
    const boxes = texts.map((t, i) => {
      const size = Number(t.getAttribute('font-size')), weight = t.getAttribute('font-weight');
      const len = t.getComputedTextLength(), start = t.textContent ? t.getStartPositionOfChar(0) : { x: 0, y: 0 };
      ctx2d.font = `${weight} 200px "${Label.FONT}"`;
      const m = ctx2d.measureText(t.textContent), k = size / 200;
      stats.texts++;
      if (weight === '600') stats.minPt = Math.min(stats.minPt, size / 0.3528);
      if (Math.abs(len - m.width * k) > 0.02 * len + 0.05) report('largura medida difere da desenhada', Math.abs(len - m.width * k), info + ' ' + t.textContent.slice(0, 20));
      return {
        part: weight === '600' ? 'nome' : i >= texts.length - 3 ? 'valor' : 'marca', text: t.textContent, size,
        l: start.x, r: start.x + len, t: start.y - m.actualBoundingBoxAscent * k, b: start.y + m.actualBoundingBoxDescent * k,
      };
    });
    const parts = {};
    for (const x of boxes) {
      const out = Math.max(-x.l, x.r - W, -x.t, x.b - HH);
      if (out > 0.05) report(`${x.part} sai da etiqueta`, out, info);
      const p = parts[x.part] ||= { ...x };
      p.l = Math.min(p.l, x.l); p.r = Math.max(p.r, x.r); p.t = Math.min(p.t, x.t); p.b = Math.max(p.b, x.b);
    }
    for (const [a, b] of [['marca', 'nome'], ['nome', 'valor'], ['marca', 'valor']]) {
      if (!parts[a] || !parts[b]) continue;
      const x = Math.min(parts[a].r, parts[b].r) - Math.max(parts[a].l, parts[b].l), y = Math.min(parts[a].b, parts[b].b) - Math.max(parts[a].t, parts[b].t);
      if (x > 0.05 && y > 0.05) report(`${a} encosta em ${b}`, Math.min(x, y), info);
    }
    // Faixa ou linha colorida (2º retângulo): o nome e o valor não podem subir nela; a marca fica dentro da faixa.
    const rect = svg.querySelectorAll('rect')[1];
    if (rect) {
      const top = Number(rect.getAttribute('y') || 0), end = top + Number(rect.getAttribute('height'));
      for (const p of ['nome', 'valor']) if (parts[p] && end - parts[p].t > 0.05) report(`${p} sobe na faixa`, end - parts[p].t, info);
      if (parts.marca) { const lim = style === 'band' ? end : top; if (parts.marca.b - lim > 0.05) report('marca passa da faixa', parts.marca.b - lim, info); }
    }
    if (!drawn.truncated) {
      const got = boxes.filter((x) => x.part === 'nome').map((x) => x.text).join('').replace(/\s/g, '');
      if (got !== name.trim().replace(/\s/g, '')) report('nome incompleto sem aviso', 1, info);
    }
  }
  svg.remove();
  return { bad, stats };
}

for (const style of ['band', 'light']) {
  test(`texto cabe e não se sobrepõe em todos os tamanhos (${style})`, async (t) => {
    const r = await page.evaluate(measureAll, { sizes: SIZES, names: NAMES, prices: PRICES, brands: BRANDS, styles: [style] });
    t.diagnostic(JSON.stringify(r.stats));
    assert.equal(r.stats.labels, SIZES.length * Object.keys(NAMES).length * PRICES.length * BRANDS.length);
    assert.deepEqual(r.bad, {}, JSON.stringify(r.bad, null, 1));
  });
}

test('a fonte usada na tela é a Barlow Condensed, inclusive dentro de <use>', async () => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const nodes = [];
  (function walk(node, inUse) {
    const here = inUse || node.localName === 'use';
    if (inUse && node.localName === 'text') nodes.push(node.nodeId);
    for (const c of [...(node.children || []), ...(node.shadowRoots || [])]) walk(c, here);
  })(root, false);
  assert.ok(nodes.length > 0, 'nenhum <text> dentro de <use>');
  for (const nodeId of nodes.slice(0, 12)) {
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    assert.ok(fonts.length && fonts.every((f) => f.familyName.startsWith('Barlow Condensed') && f.isCustomFont), JSON.stringify(fonts));
  }
  await cdp.detach();
});

test('etiquetas na folha da prévia ficam onde o núcleo manda, normais e giradas', async () => {
  for (const c of [{ heightCm: 5, widthCm: 6 }, { heightCm: 5, widthCm: 6, rotate: true }, { heightCm: 3, widthCm: 10, rotate: true, gapMm: 0, marginMm: 5 }, { heightCm: 10, widthCm: 25 }, { heightCm: 1.5, widthCm: 2, gapMm: 0, marginMm: 3 }]) {
    await H.seed(ctx, { config: c, items: [{ name: 'Ação', price: '1', brand: 'B', qty: 7 }, { name: 'Dois', price: '2', brand: '', qty: 500 }] });
    await H.frame(page);
    const job = L.normalizeJob({ config: c, items: [{ qty: 7 }, { qty: 500 }] }), plan = L.plan(job.config, job.items);
    const got = await page.evaluate(() => {
      const svg = document.querySelector('.sheet svg'), s = svg.getBoundingClientRect(), k = 210 / s.width;
      return [...svg.querySelectorAll('use')].map((u) => { const m = u.getScreenCTM(), n = (a) => Number(u.getAttribute(a) || 0);
        const a = new DOMPoint(n('x'), n('y')).matrixTransform(m), b = new DOMPoint(n('x') + n('width'), n('y') + n('height')).matrixTransform(m); // o retângulo do <use>, sem o texto recortado
        return { item: Number(u.dataset.item), x: (Math.min(a.x, b.x) - s.left) * k, y: (Math.min(a.y, b.y) - s.top) * k, w: Math.abs(a.x - b.x) * k, h: Math.abs(a.y - b.y) * k }; });
    });
    const want = L.pageSlots(plan, 0), g = plan.grid;
    assert.equal(got.length, want.length);
    want.forEach((s, i) => {
      const e = got[i], off = Math.max(Math.abs(e.x - s.x), Math.abs(e.y - s.y), Math.abs(e.w - g.cellW), Math.abs(e.h - g.cellH));
      assert.ok(e.item === s.item && off < 0.2, `${JSON.stringify(c)} #${i}: ${JSON.stringify(e)} != ${JSON.stringify(s)}`);
    });
  }
  assert.deepEqual(ctx.errors, []);
});
