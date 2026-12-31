/* Desenho da etiqueta e da folha em SVG (1 unidade = 1 mm). Prévia, PDF e impressão usam isto. */
(function (root) {
  'use strict';

  const L = root.Layout || require('./layout.js');
  const FONT = 'Barlow Condensed';
  const CAP = 0.7;          // altura de maiúsculas e algarismos, em relação ao corpo
  const LINE = 1.02;        // entrelinha
  const DESCENT = 0.21;     // perna de letras como g, p, ç
  const ACCENT = 0.22;      // acento sobre maiúscula: Á, Ã, Ê
  const MIN_SIZE = 1.9;     // cerca de 5,4 pt: abaixo disso não se lê
  const GHOST = { brand: 'Marca', name: 'Nome do produto', cents: 0 };

  const esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const n = (v) => String(Math.round(v * 1000) / 1000);

  /* Quebra em linhas de largura até `max` (medida com corpo 1). Palavra enorme é partida. */
  function wrap(text, max, measure) {
    const lines = [];
    let line = '', broken = false;
    for (let word of text.trim().split(/\s+/)) {
      const joined = line ? `${line} ${word}` : word;
      if (measure(joined) <= max) { line = joined; continue; }
      if (line) { lines.push(line); line = ''; }
      while (measure(word) > max && [...word].length > 1) {
        broken = true;
        const chars = [...word];
        let k = chars.length - 1;
        while (k > 1 && measure(chars.slice(0, k).join('')) > max) k--;
        lines.push(chars.slice(0, k).join(''));
        word = chars.slice(k).join('');
      }
      line = word;
    }
    if (line) lines.push(line);
    return { lines, broken };
  }

  /* Maior corpo em que o texto cabe na caixa, sem partir palavras se der. */
  function fitText(text, w, h, { weight, maxLines, maxSize, extra = 0 }, measureFont) {
    const measure = (s) => measureFont(s, weight);
    const blockH = (lines, size) => size * (CAP + extra + (lines - 1) * LINE);
    const attempt = (size, allowBreak) => {
      const r = wrap(text, w / size, measure);
      const ok = r.lines.length <= maxLines && blockH(r.lines.length, size) <= h + 1e-6 && (allowBreak || !r.broken);
      return ok ? r.lines : null;
    };
    for (const allowBreak of [false, true]) {
      const min = Math.min(MIN_SIZE, maxSize);
      let lo = min, hi = maxSize, lines = attempt(lo, allowBreak);
      if (!lines) continue;
      for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) / 2, got = attempt(mid, allowBreak);
        if (got) { lo = mid; lines = got; } else hi = mid;
      }
      return { size: lo, lines: balance(text, lines, w / lo, measure), truncated: false };
    }
    // Não cabe nem no menor corpo legível: corta com reticências e avisa.
    const size = Math.min(MIN_SIZE, maxSize, h / (CAP + extra));
    const fitLines = Math.max(1, Math.min(maxLines, Math.floor((h / size - CAP - extra) / LINE + 1e-6) + 1));
    const lines = wrap(text, w / size, measure).lines.slice(0, fitLines);
    let last = [...lines[fitLines - 1] || ''];
    while (last.length && measure(last.join('') + '…') > w / size) last.pop();
    lines[fitLines - 1] = last.join('').trimEnd() + '…';
    return { size, lines, truncated: true };
  }

  /* Mesma quantidade de linhas, mas com larguras parecidas (evita palavra solta no fim). */
  function balance(text, lines, max, measure) {
    if (lines.length < 2) return lines;
    let lo = max / 2, hi = max, best = lines;
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2, r = wrap(text, mid, measure);
      if (r.lines.length === lines.length && !r.broken) { best = r.lines; hi = mid; } else lo = mid;
    }
    return best;
  }

  function textTag(x, y, size, weight, fill, content, anchor = 'middle', extra = '') {
    return `<text x="${n(x)}" y="${n(y)}" font-size="${n(size)}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${extra}>${esc(content)}</text>`;
  }

  /* Bloco de texto centralizado na vertical dentro da caixa. */
  function block(fit, box, weight, fill, anchor, extra, above = 0, below = 0) {
    const height = fit.size * (CAP + above + below + (fit.lines.length - 1) * LINE);
    const x = anchor === 'start' ? box.x : box.x + box.w / 2;
    const top = box.y + (box.h - height) / 2;
    return fit.lines
      .map((line, i) => textTag(x, top + fit.size * (above + CAP + i * LINE), fit.size, weight, fill, line, anchor, extra))
      .join('');
  }

  function priceBlock(cents, box, fill, align, measureFont, extra) {
    const { int, dec } = L.priceParts(cents);
    const SMALL = 0.4, CENTS = 0.52, GAP = 0.07;
    const wCur = measureFont('R$', 700) * SMALL, wInt = measureFont(int, 800), wDec = measureFont(',' + dec, 800) * CENTS;
    const total = wCur + GAP + wInt + wDec;
    const size = Math.min(box.h / CAP, box.w / total);
    const x = align === 'end' ? box.x + box.w - total * size : box.x + (box.w - total * size) / 2;
    const base = box.y + (box.h + size * CAP) / 2, top = base - size * CAP;
    return textTag(x, top + size * SMALL * CAP, size * SMALL, 700, fill, 'R$', 'start', extra)
      + textTag(x + (wCur + GAP) * size, base, size, 800, fill, int, 'start', extra)
      + textTag(x + (wCur + GAP + wInt) * size, top + size * CENTS * CAP, size * CENTS, 800, fill, ',' + dec, 'start', extra);
  }

  /* Conteúdo SVG de uma etiqueta w x h. `ghost` mostra textos de exemplo no que falta preencher. */
  function drawLabel(item, config, measureFont, ghost) {
    const w = config.widthCm * 10, h = config.heightCm * 10, color = config.color, ink = '#111111';
    const pad = Math.min(5, Math.max(1.2, Math.min(w, h) * 0.07));
    const inner = w - 2 * pad;
    const brand = item.brand.trim(), name = item.name.trim(), cents = L.parsePrice(item.price);
    const out = [`<rect width="${n(w)}" height="${n(h)}" fill="#ffffff"/>`];
    const faded = ' opacity="0.32"';
    let truncated = false, top = pad;

    // A faixa de exemplo só aparece na etiqueta toda vazia: marca é opcional e a prévia tem de ser igual ao papel.
    const brandText = brand || (ghost && !name && cents === null ? GHOST.brand : '');
    if (brandText) {
      const bandH = Math.min(24, Math.max(4, h * 0.2));
      const band = config.style === 'band';
      if (band) out.push(`<rect width="${n(w)}" height="${n(bandH)}" fill="${color}"/>`);
      else out.push(`<rect x="${n(pad)}" y="${n(bandH)}" width="${n(inner)}" height="${n(Math.max(0.25, h * 0.008))}" fill="${color}"/>`);
      const box = { x: pad, y: band ? 0 : pad * 0.4, w: inner, h: bandH - (band ? 0 : pad * 0.4) };
      const fit = fitText(brandText, inner, box.h * 0.62, { weight: 700, maxLines: 1, maxSize: box.h * 0.72 }, measureFont);
      truncated = truncated || fit.truncated;
      out.push(block(fit, box, 700, band ? '#ffffff' : color, 'middle', brand ? '' : ' opacity="0.6"'));
      top = bandH + pad * 0.9;
    } else if (config.style === 'band') {
      const strip = Math.max(1, h * 0.04);
      out.push(`<rect width="${n(w)}" height="${n(strip)}" fill="${color}"/>`);
      top = strip + pad * 0.9;
    }

    const nameText = name || (ghost ? GHOST.name : '');
    const priceCents = cents ?? (ghost ? GHOST.cents : null);
    const nameExtra = name ? '' : faded, priceExtra = cents === null ? faded : '';
    const bottom = h - pad, space = bottom - top;
    const wide = w / h >= 2.2;
    let nameBox, priceBox;
    if (wide) {
      const split = inner * 0.52;
      nameBox = { x: pad, y: top, w: split - pad, h: space };
      priceBox = { x: pad + split, y: top + space * 0.06, w: inner - split, h: space * 0.88 };
    } else {
      const gap = pad * 0.9, nameH = (space - gap) * 0.47;
      nameBox = { x: pad, y: top, w: inner, h: nameH };
      const priceH = space - gap - nameH;
      priceBox = { x: pad, y: top + nameH + gap + priceH * 0.04, w: inner, h: priceH * 0.96 }; // o $ passa um pouco do topo
    }
    if (nameText) {
      const above = /[À-ÖØ-Þ]/.test(nameText.normalize('NFC')) ? ACCENT : 0;
      const fit = fitText(nameText, nameBox.w, nameBox.h, { weight: 600, maxLines: wide ? 3 : 4, extra: above + DESCENT, maxSize: Math.min(h * 0.24, nameBox.h / (CAP + above + DESCENT)) }, measureFont);
      truncated = truncated || fit.truncated;
      out.push(block(fit, nameBox, 600, ink, wide ? 'start' : 'middle', nameExtra, above, DESCENT));
    }
    if (priceCents !== null) out.push(priceBlock(priceCents, priceBox, ink, wide ? 'end' : 'middle', measureFont, priceExtra));
    return { svg: out.join(''), truncated };
  }

  /* Uma definição por etiqueta diferente; as folhas só a repetem com <use>.
     A fonte vai no próprio símbolo: regras CSS da página não alcançam o conteúdo de <use>. */
  function symbol(id, content, config) {
    const w = n(config.widthCm * 10), h = n(config.heightCm * 10);
    return `<symbol id="${id}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="'${FONT}'" text-rendering="geometricPrecision">${content}</symbol>`;
  }

  function sheetContent(plan, page, config, prefix) {
    const g = plan.grid, w = n(g.labelW), h = n(g.labelH);
    let labels = '', cuts = '';
    for (const s of L.pageSlots(plan, page)) {
      labels += g.rotated
        ? `<use href="#${prefix}${s.item}" width="${w}" height="${h}" data-item="${s.item}" transform="translate(${n(s.x)} ${n(s.y + g.cellH)}) rotate(-90)"/>`
        : `<use href="#${prefix}${s.item}" width="${w}" height="${h}" data-item="${s.item}" x="${n(s.x)}" y="${n(s.y)}"/>`;
      if (config.cutLines) cuts += `M${n(s.x + 0.075)} ${n(s.y + 0.075)}h${n(g.cellW - 0.15)}v${n(g.cellH - 0.15)}h${n(0.15 - g.cellW)}z`;
    }
    return labels + (cuts ? `<path d="${cuts}" fill="none" stroke="#9a9a9a" stroke-width="0.15"/>` : '');
  }

  /* Mede texto com a fonte real. Resultado para corpo 1; aumenta linearmente. */
  function createMeasurer(doc) {
    const ctx = doc.createElement('canvas').getContext('2d');
    ctx.textRendering = 'geometricPrecision';
    const cache = new Map();
    return (text, weight) => {
      const key = weight + text;
      let v = cache.get(key);
      if (v === undefined) {
        if (cache.size > 20000) cache.clear();
        ctx.font = `${weight} 200px "${FONT}"`;
        v = ctx.measureText(text).width / 200;
        cache.set(key, v);
      }
      return v;
    };
  }

  function loadFonts(doc) {
    return Promise.all([600, 700, 800].map((w) => doc.fonts.load(`${w} 20px "${FONT}"`, 'R$ç')))
      .then((sets) => { if (sets.some((s) => !s.length)) throw new Error('As fontes das etiquetas não carregaram.'); });
  }

  const api = { FONT, CAP, LINE, fitText, wrap, drawLabel, symbol, sheetContent, createMeasurer, loadFonts };
  root.Label = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
