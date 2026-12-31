/* Cálculo da folha A4: quantas etiquetas cabem, onde ficam e quantas folhas são. Medidas em mm. */
(function (root) {
  'use strict';

  const PAGE = { w: 210, h: 297 };
  const LIMITS = {
    heightCm: [1.5, 28], widthCm: [2, 28], marginMm: [3, 30], gapMm: [0, 20], qty: [1, 2000], items: 200, pages: 1500,
  };
  const COLORS = ['#0b6b3a', '#151515', '#1450a0', '#b3141b', '#a8440a', '#5b2a9d'];
  const DEFAULTS = {
    heightCm: 5, widthCm: 6, marginMm: 10, gapMm: 2, rotate: false,
    cutLines: true, style: 'band', color: COLORS[0],
  };
  const EPS = 1e-6;

  /* "5", "5,5", "5.5 cm" -> número; qualquer outra coisa -> null */
  function parseDecimal(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const m = /^\s*(\d+(?:[.,]\d+)?|[.,]\d+)\s*(?:cm|mm)?\s*$/i.exec(String(value ?? ''));
    return m ? Number(m[1].replace(',', '.')) : null;
  }

  /* "5x6" -> {heightCm:5, widthCm:6} */
  function parseSize(text) {
    const parts = String(text ?? '').split(/\s*(?:x|×|\*|por)\s*/i);
    if (parts.length !== 2) return null;
    const [heightCm, widthCm] = parts.map(parseDecimal);
    return heightCm === null || widthCm === null ? null : { heightCm, widthCm };
  }

  /* Quantidade inteira: "30", "1.000"; "2,5" vira 2. Sem número -> null */
  function parseQty(text) {
    const s = String(text ?? '').trim();
    const n = parseInt(/^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s, 10);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  /* Valor em centavos. Aceita "199,90", "R$ 1.299,90", "199.90", "1299". */
  function parsePrice(text) {
    const s = String(text ?? '').replace(/r\$/i, '').replace(/\s/g, '');
    if (!/^\d[\d.,]*$/.test(s)) return null;
    const last = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
    let int = s, dec = '';
    if (last >= 0) {
      const tail = s.slice(last + 1);
      const sep = s[last];
      const thousands = sep === '.' && tail.length === 3;
      if (!thousands) { int = s.slice(0, last); dec = tail; }
      if (!thousands && int.includes(sep)) return null;
    }
    if (dec.length > 2) return null;
    if (/[.,]/.test(int) && !/^\d{1,3}([.,]\d{3})+$/.test(int)) return null;
    const cents = Number(int.replace(/[.,]/g, '')) * 100 + Number(dec.padEnd(2, '0') || 0);
    return cents <= 999999999 ? cents : null;
  }

  function priceParts(cents) {
    return {
      int: String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+$)/g, '.'),
      dec: String(cents % 100).padStart(2, '0'),
    };
  }

  function formatPrice(cents) {
    const p = priceParts(cents);
    return `R$ ${p.int},${p.dec}`;
  }

  function clampNumber(value, [min, max], fallback) {
    const n = parseDecimal(value);
    return n === null ? fallback : Math.min(max, Math.max(min, Math.round(n * 100) / 100));
  }

  function normalizeConfig(raw) {
    const c = raw && typeof raw === 'object' ? raw : {};
    return {
      heightCm: clampNumber(c.heightCm, LIMITS.heightCm, DEFAULTS.heightCm),
      widthCm: clampNumber(c.widthCm, LIMITS.widthCm, DEFAULTS.widthCm),
      marginMm: clampNumber(c.marginMm, LIMITS.marginMm, DEFAULTS.marginMm),
      gapMm: clampNumber(c.gapMm, LIMITS.gapMm, DEFAULTS.gapMm),
      rotate: c.rotate === true,
      cutLines: c.cutLines !== false,
      style: c.style === 'light' ? 'light' : 'band',
      color: COLORS.includes(c.color) ? c.color : DEFAULTS.color,
    };
  }

  function cleanText(value) {
    return String(value ?? '').replace(/[\u0000-\u001f\u007f\ufffe\uffff]+/g, ' ').slice(0, 120);
  }

  function normalizeItem(raw) {
    const i = raw && typeof raw === 'object' ? raw : {};
    const qty = parseInt(i.qty, 10);
    return {
      brand: cleanText(i.brand),
      name: cleanText(i.name),
      price: cleanText(i.price).slice(0, 24),
      qty: Number.isFinite(qty) ? Math.min(LIMITS.qty[1], Math.max(LIMITS.qty[0], qty)) : 1,
    };
  }

  function normalizeJob(raw) {
    const items = Array.isArray(raw && raw.items) ? raw.items : [];
    return { config: normalizeConfig(raw && raw.config), items: items.slice(0, LIMITS.items).map(normalizeItem) };
  }

  function gridFor(config, rotated) {
    const labelW = config.widthCm * 10, labelH = config.heightCm * 10;
    const cellW = rotated ? labelH : labelW, cellH = rotated ? labelW : labelH;
    const usableW = PAGE.w - 2 * config.marginMm, usableH = PAGE.h - 2 * config.marginMm;
    const count = (space, cell) => Math.max(0, Math.floor((space + config.gapMm + EPS) / (cell + config.gapMm)));
    const cols = count(usableW, cellW), rows = count(usableH, cellH);
    const perPage = cols * rows;
    const blockW = cols * cellW + Math.max(0, cols - 1) * config.gapMm;
    return {
      labelW, labelH, cellW, cellH, cols, rows, perPage, rotated,
      x0: config.marginMm + (usableW - blockW) / 2, y0: config.marginMm,
      stepX: cellW + config.gapMm, stepY: cellH + config.gapMm,
    };
  }

  /* Respeita a escolha de girar; se a etiqueta só couber no outro sentido, usa o outro. */
  function grid(config) {
    const chosen = gridFor(config, config.rotate), other = gridFor(config, !config.rotate);
    const forced = chosen.perPage === 0 && other.perPage > 0;
    const best = forced ? other : chosen;
    return { ...best, forced, otherPerPage: forced ? 0 : other.perPage };
  }

  /* Maior lado e menor lado que ainda cabem dentro da margem, em cm. */
  function maxSizeCm(config) {
    const cm = (mm) => Math.floor((mm - 2 * config.marginMm) * 10 + EPS) / 100;
    return { long: Math.min(LIMITS.heightCm[1], cm(PAGE.h)), short: cm(PAGE.w) };
  }

  function plan(config, items) {
    const g = grid(config);
    const starts = [];
    let total = 0;
    for (const item of items) { starts.push(total); total += item.qty; }
    const pages = g.perPage ? Math.ceil(total / g.perPage) : 0;
    const free = pages ? pages * g.perPage - total : 0;
    return {
      grid: g, starts, total, pages, free, tooMany: pages > LIMITS.pages,
      usedShare: g.perPage && pages
        ? (total * g.labelW * g.labelH) / (pages * PAGE.w * PAGE.h) : 0,
    };
  }

  /* As etiquetas invadem a área em que a impressora não alcança? `margins` em mm, por lado. */
  function hitsPrinterMargin(g, margins) {
    const right = PAGE.w - (g.x0 + g.cols * g.stepX - (g.stepX - g.cellW));
    const bottom = PAGE.h - (g.y0 + g.rows * g.stepY - (g.stepY - g.cellH));
    const space = { left: g.x0, top: g.y0, right, bottom };
    return Object.keys(space).some((side) => margins[side] > space[side] + 0.05);
  }

  /* Posições das etiquetas de uma folha (página começa em 0). */
  function pageSlots(p, page) {
    const { grid: g, starts, total } = p;
    const from = page * g.perPage, to = Math.min(total, from + g.perPage);
    const slots = [];
    let item = 0;
    for (let n = from; n < to; n++) {
      while (item + 1 < starts.length && starts[item + 1] <= n) item++;
      const k = n - from;
      slots.push({ item, x: g.x0 + (k % g.cols) * g.stepX, y: g.y0 + Math.floor(k / g.cols) * g.stepY });
    }
    return slots;
  }

  const api = {
    PAGE, LIMITS, COLORS, DEFAULTS, parseDecimal, parseSize, parseQty, parsePrice, priceParts, formatPrice,
    normalizeConfig, normalizeItem, normalizeJob, grid, maxSizeCm, hitsPrinterMargin, plan, pageSlots,
  };
  root.Layout = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
