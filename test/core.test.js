'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/core/layout.js');
const T = require('../src/core/label.js');

const cfg = (o) => L.normalizeConfig(o);
const measure = (s, weight) => [...s].length * (weight >= 800 ? 0.5 : 0.45);

test('5x6 é altura x largura e cabem 15 no A4 padrão', () => {
  assert.deepEqual(L.parseSize('5x6'), { heightCm: 5, widthCm: 6 });
  assert.deepEqual(L.parseSize('5,5 × 6 cm'), { heightCm: 5.5, widthCm: 6 });
  assert.equal(L.parseSize('5'), null);
  const g = L.grid(cfg({ heightCm: 5, widthCm: 6 }));
  assert.deepEqual([g.labelW, g.labelH, g.cols, g.rows, g.perPage], [60, 50, 3, 5, 15]);
});

test('valores em reais', () => {
  const ok = { '199,90': 19990, 'R$199,90': 19990, 'R$ 1.299,90': 129990, '199.90': 19990, '1299': 129900,
    '1.299': 129900, '5,5': 550, '0,99': 99, '1,299.90': 129990, '1.234.567,89': 123456789 };
  for (const [t, v] of Object.entries(ok)) assert.equal(L.parsePrice(t), v, t);
  for (const t of ['', 'abc', '-5', '1,2,3', '12.34.56', '1,234', '10,999', '19 reais', '1.23.456', '99999999999']) assert.equal(L.parsePrice(t), null, t);
  assert.equal(L.formatPrice(129990), 'R$ 1.299,90');
  assert.equal(L.formatPrice(5), 'R$ 0,05');
});

test('nenhuma etiqueta sai da margem nem se sobrepõe, em muitos tamanhos', () => {
  let checked = 0;
  for (let hc = 1.5; hc <= 28; hc += 1.3) for (let wc = 2; wc <= 28; wc += 1.7)
    for (const marginMm of [3, 10, 17.5]) for (const gapMm of [0, 2, 5.5]) for (const rotate of [false, true]) {
      const c = cfg({ heightCm: hc, widthCm: wc, marginMm, gapMm, rotate });
      const p = L.plan(c, [{ qty: 1000 }]);
      if (!p.grid.perPage) continue;
      const s = L.pageSlots(p, 0), g = p.grid;
      assert.equal(s.length, g.perPage);
      for (const k of s) {
        assert.ok(k.x >= marginMm - 1e-6 && k.y >= marginMm - 1e-6);
        assert.ok(k.x + g.cellW <= 210 - marginMm + 1e-5 && k.y + g.cellH <= 297 - marginMm + 1e-5);
      }
      if (g.cols > 1) assert.ok(s[1].x - s[0].x >= g.cellW + gapMm - 1e-6);
      if (g.rows > 1) assert.ok(s[g.cols].y - s[0].y >= g.cellH + gapMm - 1e-6);
      checked++;
    }
  assert.ok(checked > 1000);
});

test('divide em folhas mantendo a ordem e a quantidade de cada etiqueta', () => {
  const p = L.plan(cfg({}), [{ qty: 14 }, { qty: 3 }, { qty: 20 }]);
  assert.deepEqual([p.total, p.pages, p.free], [37, 3, 8]);
  const all = [0, 1, 2].flatMap((i) => L.pageSlots(p, i)).map((s) => s.item);
  assert.deepEqual([0, 1, 2].map((i) => all.filter((x) => x === i).length), [14, 3, 20]);
  assert.deepEqual(all, [...all].sort());
  assert.equal(L.plan(cfg({}), [{ qty: 15 }]).pages, 1);
  assert.equal(L.plan(cfg({}), [{ qty: 16 }]).pages, 2);
});

test('gira sozinha só quando não cabe de outro jeito; avisa quando não cabe', () => {
  const g = L.grid(cfg({ heightCm: 10, widthCm: 25 }));
  assert.ok(g.forced && g.rotated && g.perPage > 0);
  assert.equal(L.grid(cfg({ heightCm: 28, widthCm: 28 })).perPage, 0);
  assert.equal(L.plan(cfg({ heightCm: 28, widthCm: 28 }), [{ qty: 5 }]).pages, 0);
});

test('dados estragados viram valores seguros', () => {
  const j = L.normalizeJob({ config: { heightCm: 'x', marginMm: -4, gapMm: 1e9, color: 'url(x)', style: 7 }, items: [null, { qty: 'abc' }, { qty: 1e9, name: 'a\u0000b' }] });
  assert.equal(j.config.heightCm, 5); assert.equal(j.config.marginMm, 3); assert.equal(j.config.gapMm, 20);
  assert.equal(j.config.color, L.DEFAULTS.color);
  assert.deepEqual(j.items.map((i) => i.qty), [1, 1, 2000]);
  assert.equal(j.items[2].name, 'a b');
  assert.deepEqual(L.normalizeJob(null).items, []);
});

test('o texto sempre cabe na caixa', () => {
  const texts = ['Whey', 'Whey Protein Isolado Sabor Chocolate Belga 900g', 'Supercalifragilisticexpialidocious', 'a '.repeat(60), 'Ç'.repeat(120)];
  for (const t of texts) for (const w of [15, 40, 100]) for (const h of [3, 10, 40]) {
    const f = T.fitText(t, w, h, { weight: 600, maxLines: 4, maxSize: h / T.CAP }, measure);
    assert.ok(f.lines.length <= 4);
    assert.ok(f.size * (T.CAP + (f.lines.length - 1) * T.LINE) <= h + 1e-3, `altura ${t} ${w}x${h}`);
    for (const l of f.lines) assert.ok(measure(l, 600) * f.size <= w + 1e-3, `largura ${t} ${w}x${h}`);
    if (!f.truncated) assert.equal(f.lines.join('').replace(/\s/g, ''), t.replace(/\s/g, ''));
  }
});

test('texto do usuário não vira marcação', () => {
  const { svg } = T.drawLabel(L.normalizeItem({ name: '<script>&"', brand: 'A&B', price: '1' }), cfg({}), measure, false);
  assert.ok(!svg.includes('<script') && svg.includes('&#60;'));
});

test('campo vazio só mostra exemplo na prévia, nunca na impressão', () => {
  const vazio = L.normalizeItem({});
  assert.match(T.drawLabel(vazio, cfg({}), measure, true).svg, /Nome do/);
  assert.doesNotMatch(T.drawLabel(vazio, cfg({}), measure, false).svg, /<text/);
});

test('avisa da margem da impressora só quando uma etiqueta seria cortada', () => {
  const hp = { top: 3, right: 3, bottom: 12.7, left: 3 };
  const hits = (o) => L.hitsPrinterMargin(L.grid(cfg(o)), hp);
  assert.equal(hits({ heightCm: 5, widthCm: 6 }), false);      // sobra espaço no pé da folha
  assert.equal(hits({ heightCm: 27.7, widthCm: 19 }), true);   // vai até a margem de 10 mm
  assert.equal(hits({ heightCm: 27, widthCm: 18, marginMm: 13 }), false);
});

test('tamanho máximo informado cabe na folha', () => {
  for (const marginMm of [3, 10, 13, 30]) {
    const { long, short } = L.maxSizeCm(cfg({ marginMm }));
    assert.equal(L.grid(cfg({ marginMm, heightCm: long, widthCm: short })).perPage, 1);
  }
});

test('quantidade inteira, sem juntar casas decimais', () => {
  const ok = { '30': 30, ' 7 ': 7, '1.000': 1000, '2,5': 2, '1.5': 1, '': null, 'abc': null, '-3': null };
  for (const [text, v] of Object.entries(ok)) assert.equal(L.parseQty(text), v, text);
});
