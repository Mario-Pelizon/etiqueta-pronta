(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const STORE = 'etiqueta-pronta';
  const PRESETS = [[5, 6], [3, 5], [4, 10], [3, 10], [7, 10], [10, 15]];
  const EXAMPLE = { brand: 'Hero Nutrition', name: 'Whey Protein', price: '199,90', qty: 6 };
  const plural = (n, one, many) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`;
  const decimal = (n) => String(n).replace('.', ',');

  let config, items, openId, plan, measure, nextId = 1;
  let zoom = 'fit', currentPage = 0, sheetKey = '', undo = null, printers = [], details = null;

  /* ---------- Estado ---------- */
  function load() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORE)); } catch { /* arquivo estragado: começa do zero */ }
    const job = Layout.normalizeJob(saved || { items: [EXAMPLE] });
    config = job.config;
    items = (job.items.length ? job.items : [{ brand: '', name: '', price: '', qty: 1 }]).map(withId);
    openId = items[0].id;
  }
  const withId = (item) => ({ ...item, id: nextId++ });
  let saveTimer;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 250);
  }
  function flush() {
    clearTimeout(saveTimer);
    localStorage.setItem(STORE, JSON.stringify(job()));
  }
  const job = () => ({ config, items: items.map(({ id, ...item }) => item) });

  function missing(item) {
    if (!item.name.trim()) return { field: 'name', text: 'Falta o nome do produto' };
    if (!item.price.trim()) return { field: 'price', text: 'Falta o valor' };
    if (Layout.parsePrice(item.price) === null) return { field: 'price', text: 'Valor inválido. Exemplo: 199,90' };
    return null;
  }

  /* ---------- Lista ---------- */
  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }
  function thumb(id) {
    const box = el('span', { className: 'thumb' });
    box.innerHTML = `<svg viewBox="0 0 ${config.widthCm * 10} ${config.heightCm * 10}" aria-hidden="true"><use href="#I${id}"/></svg>`;
    return box;
  }

  function buildItem(item) {
    const open = item.id === openId;
    const card = el('div', { className: open ? 'item open' : 'item' });
    card.dataset.id = item.id;
    if (!open) {
      const head = el('button', { type: 'button', className: 'item-head' }, thumb(item.id),
        el('span', { className: 'item-text' }, el('strong'), el('small')), el('span', { className: 'item-qty' }));
      head.addEventListener('click', () => openItem(item.id));
      card.append(head);
      return card;
    }
    const field = (label, key, placeholder, max) => {
      const input = el('input', { value: item[key], placeholder, maxLength: max, autocomplete: 'off', spellcheck: false });
      input.dataset.field = key;
      const error = el('p', { className: 'error', id: `error-${key}`, hidden: true });
      input.setAttribute('aria-describedby', error.id);
      input.addEventListener('input', () => { item[key] = input.value; hideToast(); showErrors(card, item, false); update(); });
      input.addEventListener('keydown', nextOnEnter);
      return [el('div', { className: 'field' }, el('label', { className: 'field' }, el('span', { textContent: label }), input), error), input];
    };
    const [brand] = field('Marca (opcional)', 'brand', 'Hero Nutrition', 120);
    const [name] = field('Nome do produto', 'name', 'Whey Protein', 120);
    const [price, priceInput] = field('Valor (R$)', 'price', '199,90', 24);
    priceInput.inputMode = 'decimal';
    priceInput.addEventListener('blur', () => {
      const cents = Layout.parsePrice(item.price);
      if (cents !== null) priceInput.value = item.price = Layout.formatPrice(cents).slice(3);
      update();
      afterClick(() => showErrors(card, item, true));
    });
    const qty = el('div', { className: 'field' }, el('label', { textContent: 'Quantas etiquetas?', htmlFor: 'qty-' + item.id }),
      stepper('qty-' + item.id, item.qty, Layout.LIMITS.qty, (v) => { item.qty = v; hideToast(); update(); }));
    qty.querySelector('input').dataset.field = 'qty';
    const tool = (text, fn) => { const b = el('button', { type: 'button', className: 'btn quiet small', textContent: text }); b.addEventListener('click', fn); return b; };
    card.append(el('div', { className: 'item-body' }, thumb(item.id), brand, name, el('div', { className: 'pair top' }, price, qty),
      el('div', { className: 'item-tools' }, tool('Duplicar', () => duplicate(item)), tool('Remover', () => remove(item)))));
    return card;
  }

  function stepper(id, value, [min, max], onChange) {
    const input = el('input', { id, value, inputMode: 'numeric', maxLength: 6, autocomplete: 'off' });
    const set = (v) => { const n = Math.min(max, Math.max(min, v)); input.value = n; onChange(n); };
    const read = () => Layout.parseQty(input.value);
    input.addEventListener('input', () => { const n = read(); if (n >= min) onChange(Math.min(n, max)); });
    input.addEventListener('blur', () => {
      const typed = read();
      set(typed || min);
      if (typed > max) toast(`O máximo é ${max.toLocaleString('pt-BR')} de cada etiqueta.`, { error: true });
    });
    input.addEventListener('focus', () => input.select());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); set((read() || 0) + (e.key === 'ArrowUp' ? 1 : -1)); }
      else nextOnEnter(e);
    });
    const button = (text, step, label) => {
      const b = el('button', { type: 'button', textContent: text });
      b.setAttribute('aria-label', label);
      b.addEventListener('click', () => set((read() || 0) + step));
      return b;
    };
    return el('span', { className: 'stepper' }, button('−', -1, 'Menos uma'), input, button('+', 1, 'Mais uma'));
  }

  /* O aviso de erro empurra o que está embaixo. Se apareceu no meio de um clique, o clique erraria o alvo: espera soltar. */
  let pressing = false;
  addEventListener('pointerdown', () => { pressing = true; }, true);
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { pressing = false; }, true);
  function afterClick(run) {
    if (!pressing) return run();
    const later = () => setTimeout(run);
    addEventListener('pointerup', later, { once: true });
  }

  function nextOnEnter(e) {
    if (e.key !== 'Enter') return;
    const inputs = [...$('items').querySelectorAll('input')];
    (inputs[inputs.indexOf(e.target) + 1] || $('add')).focus();
    e.preventDefault();
  }

  /* Só reclama de campo vazio depois que a pessoa tenta seguir; valor errado aparece ao sair do campo. */
  function showErrors(card, item, onBlur, all) {
    const problem = missing(item);
    const show = problem && (all || (onBlur && item.price.trim() && problem.text.startsWith('Valor')));
    for (const key of ['name', 'price']) {
      const box = card.querySelector('#error-' + key), input = card.querySelector(`[data-field=${key}]`);
      if (!box) return;
      const bad = Boolean(show) && problem.field === key;
      box.hidden = !bad;
      box.textContent = bad ? problem.text : '';
      input.classList.toggle('bad', bad);
      input.setAttribute('aria-invalid', String(bad));
    }
  }

  function renderList() {
    $('items').replaceChildren(...items.map(buildItem));
    update();
  }
  function refreshHeads() {
    for (const item of items) {
      const card = $('items').querySelector(`[data-id="${item.id}"]`);
      const text = card && card.querySelector('.item-text');
      if (!text) continue;
      const problem = missing(item);
      text.firstChild.textContent = item.name.trim() || 'Etiqueta sem nome';
      const cut = !problem && cutText.has(item.id);
      text.lastChild.textContent = problem ? problem.text : cut ? 'Texto cortado: não coube' : [Layout.formatPrice(Layout.parsePrice(item.price)), item.brand.trim()].filter(Boolean).join(', ');
      text.lastChild.className = problem || cut ? 'todo' : '';
      card.querySelector('.item-qty').textContent = `${item.qty} un.`;
    }
  }

  function focusField(name) {
    const card = $('items').querySelector('.item.open');
    card?.scrollIntoView({ block: 'nearest' });
    card?.querySelector(`[data-field="${name}"]`)?.focus();
  }
  function openItem(id, field) {
    openId = id;
    renderList();
    focusField(field || 'name');
  }
  function insert(item, after) {
    if (items.length >= Layout.LIMITS.items) return toast(`O limite é de ${Layout.LIMITS.items} etiquetas diferentes por vez.`, { error: true });
    hideToast();
    const fresh = withId(item);
    items.splice(after === undefined ? items.length : after + 1, 0, fresh);
    openItem(fresh.id);
  }
  const duplicate = (item) => insert({ ...item }, items.indexOf(item));
  function snapshot(message) {
    const before = { items: items.map((i) => ({ ...i })), openId };
    toast(message, { action: 'Desfazer', run: () => { items = before.items; openId = before.openId; renderList(); focusField('name'); } });
  }
  function remove(item) {
    const at = items.indexOf(item);
    snapshot('Etiqueta removida.');
    items.splice(at, 1);
    if (!items.length) items.push(withId({ brand: '', name: '', price: '', qty: 1 }));
    openItem(items[Math.min(at, items.length - 1)].id);
  }

  /* ---------- Prévia ---------- */
  let queued = false;
  function update() {
    save();
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; draw(); });
  }

  /* Refaz só o desenho que mudou; cada <symbol> aparece em muitas folhas e trocá-lo custa caro. */
  const drawn = new Map();
  function drawLabels() {
    const look = JSON.stringify([config.heightCm, config.widthCm, config.style, config.color]);
    const gone = new Set(drawn.keys());
    for (const item of items) {
      gone.delete(item.id);
      let d = drawn.get(item.id);
      if (!d) {
        d = { node: document.createElementNS('http://www.w3.org/2000/svg', 'g') };
        $('defs').append(d.node);
        drawn.set(item.id, d);
      }
      const key = JSON.stringify([look, item.brand, item.name, item.price]);
      if (d.key !== key) {
        const label = Label.drawLabel(item, config, measure, true);
        d.key = key;
        d.truncated = label.truncated;
        d.node.innerHTML = Label.symbol('I' + item.id, label.svg, config);
      }
      if (d.truncated) cutText.add(item.id);
    }
    for (const id of gone) { drawn.get(id).node.remove(); drawn.delete(id); }
  }

  let cutText = new Set(); // etiquetas em que o texto não coube
  function draw() {
    plan = Layout.plan(config, items);
    cutText = new Set();
    drawLabels();
    const box = `0 0 ${config.widthCm * 10} ${config.heightCm * 10}`;
    for (const svg of $('items').querySelectorAll('.thumb svg')) if (svg.getAttribute('viewBox') !== box) svg.setAttribute('viewBox', box);
    refreshHeads();
    drawSheets();
    drawSummary();
  }

  const watcher = new IntersectionObserver((entries) => {
    for (const e of entries) {
      e.target.near = e.isIntersecting;
      if (e.isIntersecting) paint(e.target); else e.target.svg.replaceChildren();
    }
  }, { root: $('scroller'), rootMargin: '250px' });

  function paint(sheet) {
    const m = config.marginMm;
    const ids = items.map((i) => i.id);
    let content = Label.sheetContent(plan, sheet.page, config, 'N').replace(/href="#N(\d+)"/g, (_, i) => `href="#I${ids[i]}"`);
    if (items.length > 1) {
      const g = plan.grid;
      for (const s of Layout.pageSlots(plan, sheet.page)) if (ids[s.item] === openId) content += `<rect class="picked" x="${s.x - 0.4}" y="${s.y - 0.4}" width="${g.cellW + 0.8}" height="${g.cellH + 0.8}" rx=".8"/>`;
    }
    sheet.svg.innerHTML = `${content}<rect class="guide" x="${m}" y="${m}" width="${210 - 2 * m}" height="${297 - 2 * m}"/>`;
  }

  function drawSheets() {
    const holder = $('sheets');
    const key = JSON.stringify([config, openId, items.map((i) => [i.id, i.qty])]);
    if (key === sheetKey) return; // só o texto mudou: os <use> já mostram o desenho novo
    sheetKey = key;
    holder.querySelector('.empty')?.remove();
    const sheets = holder.children;
    const shown = Math.min(plan.pages, Layout.LIMITS.pages);
    while (sheets.length > shown) { watcher.unobserve(holder.lastChild); holder.lastChild.remove(); }
    while (sheets.length < shown) {
      const sheet = el('div', { className: 'sheet' });
      sheet.page = sheets.length;
      sheet.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      sheet.svg.setAttribute('viewBox', '0 0 210 297');
      sheet.svg.setAttribute('role', 'img');
      sheet.append(sheet.svg, el('span', { className: 'sheet-tag' }));
      holder.append(sheet);
      watcher.observe(sheet);
    }
    for (const sheet of sheets) {
      const name = `Folha ${sheet.page + 1} de ${plan.pages}`;
      sheet.svg.setAttribute('aria-label', name);
      sheet.lastChild.textContent = plan.pages > 1 ? name : '';
      if (sheet.near) paint(sheet);
    }
    if (!plan.pages) holder.append(el('p', { className: 'empty', textContent: 'Essa etiqueta não cabe em uma folha A4. ' + sizeLimit() }));
    applyZoom();
    trackPage();
  }

  const TOP = 84; // espaço da barra de cima, igual ao padding de .sheets
  function fitWidth() {
    const s = $('scroller');
    return Math.max(220, Math.min((s.clientHeight - TOP - (innerWidth <= 1240 ? 156 : 116)) * 210 / 297, s.clientWidth - 56));
  }
  function applyZoom() {
    $('sheets').style.setProperty('--sheet-w', `${Math.floor(zoom === 'fit' ? fitWidth() : zoom)}px`);
  }
  function zoomBy(factor) {
    const width = zoom === 'fit' ? fitWidth() : zoom;
    zoom = Math.min(1500, Math.max(150, width * factor));
    applyZoom();
    goTo(currentPage, 'instant');
  }

  /* Enquanto a rolagem animada não chega, a folha escolhida é a que vale, não a que está passando na tela. */
  let travelling = false, travelTimer;
  const arrive = () => { travelling = false; clearTimeout(travelTimer); };
  function goTo(page, behavior = 'smooth') {
    const sheet = $('sheets').children[page];
    if (!sheet || !plan.pages) return;
    const s = $('scroller');
    const top = Math.max(0, Math.min(sheet.offsetTop - TOP, s.scrollHeight - s.clientHeight));
    travelling = Math.abs(s.scrollTop - top) > 1;
    clearTimeout(travelTimer);
    travelTimer = setTimeout(arrive, 1500);
    s.scrollTo({ top, behavior });
    setPage(page);
  }
  function setPage(page) {
    currentPage = Math.max(0, Math.min(page, plan.pages - 1, Layout.LIMITS.pages - 1));
    $('page-label').textContent = plan.pages ? `Folha ${currentPage + 1} de ${plan.pages}` : 'Nenhuma folha';
    const focused = document.activeElement;
    $('prev').disabled = currentPage <= 0;
    $('next').disabled = currentPage >= Math.min(plan.pages, Layout.LIMITS.pages) - 1;
    if (focused === $('next') && $('next').disabled) $('prev').focus();
    if (focused === $('prev') && $('prev').disabled) $('next').focus();
    if (plan.pages) for (const s of $('sheets').children) s.classList.toggle('current', plan.pages > 1 && s.page === currentPage);
  }
  function trackPage() {
    const s = $('scroller'), middle = s.scrollTop + s.clientHeight * 0.4;
    const sheets = plan.pages ? [...$('sheets').children] : [];
    // Mantém a folha escolhida enquanto ela estiver na linha que cruza o meio da tela.
    const crossing = (x) => x && x.offsetTop - 26 <= middle && x.offsetTop + x.offsetHeight > middle;
    if (crossing(sheets[currentPage])) return setPage(currentPage);
    const found = sheets.findIndex(crossing);
    setPage(found < 0 ? currentPage : found);
  }

  function sizeLimit() {
    const { long, short } = Layout.maxSizeCm(config);
    return `Com margem de ${decimal(config.marginMm)} mm, a etiqueta pode ter até ${decimal(long)} × ${decimal(short)} cm.`;
  }

  function drawSummary() {
    const g = plan.grid, main = $('sum-main'), usable = plan.pages > 0;
    main.textContent = usable ? `${plural(plan.pages, 'folha A4', 'folhas A4')} para ${plural(plan.total, 'etiqueta', 'etiquetas')}` : 'A etiqueta não cabe na folha';
    if (plan.pages > 1) main.append(' ', el('em', { textContent: 'Passou de 1 folha' }));
    const parts = [];
    if (usable) {
      parts.push(`${g.perPage} por folha`);
      parts.push(`usa ${Math.max(1, Math.round(plan.usedShare * 100))}% do papel`);
      if (plan.free) parts.push(plan.free === 1 ? 'sobra 1 espaço' : `sobram ${plan.free} espaços`);
    }
    $('sum-detail').textContent = parts.join(', ');
    const open = current(), name = open.name.trim();
    $('fill').hidden = !plan.free || Boolean(missing(open)) || open.qty + plan.free > Layout.LIMITS.qty[1];
    $('fill').textContent = `Completar com mais ${plan.free}`;
    $('fill').title = `Preenche a última folha com mais ${plan.free} de "${name}"`;
    $('print').disabled = $('pdf').disabled = !usable || plan.tooMany || busy;

    const note = $('size-note');
    note.className = 'note';
    note.replaceChildren();
    if (!usable) { note.className = 'note warn'; note.textContent = `Não cabe na folha A4. ${sizeLimit()}`; }
    else if (plan.tooMany) { note.className = 'note warn'; note.textContent = `São folhas demais para uma vez só. Diminua as quantidades: o limite é ${Layout.LIMITS.pages.toLocaleString('pt-BR')} folhas.`; }
    else if (cutText.has(openId)) { note.className = 'note warn'; note.textContent = 'O texto da etiqueta aberta foi cortado porque não cabe nesse tamanho. Use um texto menor ou uma etiqueta maior.'; }
    else {
      note.append(`${g.perPage === 1 ? 'Cabe' : 'Cabem'} ${g.perPage} por folha${g.forced ? ', girada para caber' : ''}. `);
      if (g.otherPerPage > g.perPage) {
        const b = el('button', { type: 'button', className: 'btn small', textContent: `${config.rotate ? 'Desvirar' : 'Girar'} para caber ${g.otherPerPage}` });
        b.addEventListener('click', () => { config.rotate = !config.rotate; syncConfig(); update(); });
        note.append(b);
      }
    }
    for (const b of $('presets').children) b.setAttribute('aria-pressed', String(b.size[0] === config.heightCm && b.size[1] === config.widthCm));
  }
  const current = () => items.find((i) => i.id === openId) || items[0];

  /* ---------- Ajustes ---------- */
  const NUMBERS = { height: 'heightCm', width: 'widthCm', margin: 'marginMm', gap: 'gapMm' };
  function syncConfig(except) {
    for (const [id, key] of Object.entries(NUMBERS)) if (id !== except) { $(id).value = decimal(config[key]); $(id).classList.remove('bad'); }
    $('cut').checked = config.cutLines;
    $('rotate').checked = config.rotate;
    document.querySelector(`[name=style][value=${config.style}]`).checked = true;
    document.querySelector(`[name=color][value="${config.color}"]`).checked = true;
  }
  function setSize(size, typingIn) { Object.assign(config, Layout.normalizeConfig({ ...config, ...size })); syncConfig(typingIn); update(); }

  function bindSettings() {
    for (const [h, w] of PRESETS) {
      const b = el('button', { type: 'button', textContent: `${h} × ${w}`, title: `${h} cm de altura por ${w} cm de largura` });
      b.size = [h, w];
      b.addEventListener('click', () => setSize({ heightCm: h, widthCm: w }));
      $('presets').append(b);
    }
    const names = ['Verde', 'Preto', 'Azul', 'Vermelho', 'Laranja', 'Roxo'];
    Layout.COLORS.forEach((color, i) => {
      const input = el('input', { type: 'radio', name: 'color', value: color });
      input.setAttribute('aria-label', names[i]);
      const dot = el('span', { title: names[i] });
      dot.style.background = color;
      input.addEventListener('change', () => { config.color = color; update(); });
      $('colors').append(el('label', {}, input, dot));
    });
    for (const [id, key] of Object.entries(NUMBERS)) {
      const input = $(id), [min, max] = Layout.LIMITS[key];
      input.addEventListener('focus', () => input.select());
      input.addEventListener('input', () => {
        const size = (id === 'height' || id === 'width') && Layout.parseSize(input.value);
        // "5x6" no campo de altura: aplica sem mexer no que está sendo digitado, senão "5x10" quebraria no "5x1"
        if (size) { input.classList.remove('bad'); return setSize(size, id); }
        const value = Layout.parseDecimal(input.value), ok = value !== null && value >= min && value <= max;
        input.classList.toggle('bad', input.value.trim() !== '' && !ok);
        if (ok) { config[key] = Layout.normalizeConfig({ [key]: value })[key]; update(); }
      });
      input.addEventListener('change', () => {
        const isSize = key.endsWith('Cm');
        if (isSize && Layout.parseSize(input.value)) return syncConfig(); // "5x6" já foi aplicado
        const value = Layout.parseDecimal(input.value);
        const top = isSize ? Layout.maxSizeCm(config).long : max;
        if (value === null || value < min || value > top) toast(isSize && value > top ? sizeLimit() : `Use um número entre ${decimal(min)} e ${decimal(top)} ${isSize ? 'cm' : 'mm'}.`, { error: true });
        if (value !== null) config[key] = Layout.normalizeConfig({ [key]: Math.min(value, top) })[key];
        syncConfig(); update();
      });
    }
    $('settings').addEventListener('toggle', () => { if ($('settings').open) $('settings').scrollIntoView({ block: 'start' }); });
    $('cut').addEventListener('change', (e) => { config.cutLines = e.target.checked; update(); });
    $('rotate').addEventListener('change', (e) => { config.rotate = e.target.checked; update(); });
    for (const r of document.querySelectorAll('[name=style]')) r.addEventListener('change', () => { config.style = r.value; update(); });
  }

  /* ---------- Avisos ---------- */
  let toastTimer;
  const hideToast = () => { clearTimeout(toastTimer); $('toast').hidden = true; };
  function toast(message, { action, run, error } = {}) {
    const box = $('toast'), [text, button] = box.children;
    // Dentro da janela de impressão o aviso precisa estar nela para aparecer por cima.
    ($('print-dialog').open ? $('print-dialog') : document.body).append(box);
    text.textContent = message;
    box.classList.toggle('error-toast', Boolean(error));
    button.hidden = !action;
    button.textContent = action || '';
    button.onclick = () => { box.hidden = true; run(); };
    box.hidden = false;
    const wait = () => { clearTimeout(toastTimer); toastTimer = setTimeout(hideToast, action ? 15000 : error ? 9000 : 4500); };
    box.onmouseenter = box.onfocusin = () => clearTimeout(toastTimer);
    box.onmouseleave = box.onfocusout = wait;
    wait();
  }

  /* ---------- Imprimir e PDF ---------- */
  let busy = false;
  function readyToPrint() {
    const broken = items.find(missing);
    if (!broken) return true;
    const problem = missing(broken);
    openItem(broken.id, problem.field);
    showErrors($('items').querySelector('.item.open'), broken, false, true);
    toast(`Etiqueta ${items.indexOf(broken) + 1}: ${problem.text.toLowerCase()}.`, { error: true });
    return false;
  }
  async function working(button, label, task) {
    if (busy) return null;
    busy = true;
    const old = [...button.childNodes];
    button.replaceChildren(label);
    for (const id of ['print', 'pdf', 'print-go', 'system-dialog']) $(id).disabled = true;
    try { return await task(); }
    catch { return { ok: false, error: 'Algo deu errado. Tente de novo.' }; }
    finally {
      busy = false;
      button.replaceChildren(...old);
      for (const id of ['print', 'pdf', 'print-go', 'system-dialog']) $(id).disabled = !plan.pages || plan.tooMany;
      if ($('print-dialog').open) drawPrintDialog();
      button.focus();
    }
  }

  async function savePdf() {
    if (!readyToPrint()) return;
    const r = await working($('pdf'), 'Salvando…', () => window.app.savePdf(job()));
    if (r?.ok) toast('PDF salvo.', { action: 'Abrir PDF', run: async () => { const o = await window.app.openLastPdf(); if (!o.ok) toast(o.error, { error: true }); } });
    else if (r && !r.canceled) toast(r.error, { error: true });
  }

  const copies = () => Math.min(99, Math.max(1, parseInt($('copies').value, 10) || 1));
  /* Consulta demorada (alguns segundos): começa ao abrir o app e é refeita a cada impressão. */
  function refreshDetails() {
    const query = window.app.printerDetails().catch(() => null).then((d) => {
      details = d || details || {};
      if ($('print-dialog').open && !busy && printers.length) fillPrinters(printers.find((p) => p.name === $('printer').value));
    });
    const limit = new Promise((done) => setTimeout(done, 8000)).then(() => { details ||= {}; });
    return Promise.race([query, limit]);
  }
  async function openPrint() {
    if (busy || $('print').disabled || !readyToPrint()) return;
    $('printer').replaceChildren(el('option', { textContent: 'Procurando impressoras…' }));
    $('printer').disabled = true;
    $('copies').value = 1;
    printers = []; // nada de lista antiga enquanto procura
    drawPrintDialog();
    $('print-dialog').showModal();
    const checking = refreshDetails();
    const list = await window.app.listPrinters().catch(() => []);
    const wanted = localStorage.getItem(STORE + '-printer');
    printers = Array.isArray(list) ? list : [];
    fillPrinters(printers.find((p) => p.name === wanted) || printers.find((p) => p.isDefault) || printers[0]);
    if (!$('print-go').matches(':focus')) $('printer').focus();
    await checking;
    if ($('print-dialog').open) fillPrinters(printers.find((p) => p.name === $('printer').value));
  }
  function fillPrinters(selected) {
    $('printer').replaceChildren(...printers.map((p) => el('option', {
      value: p.name, textContent: (p.displayName || p.name) + (details?.[p.name]?.offline ? ' (desligada)' : ''), selected: p === selected,
    })));
    $('printer').disabled = !printers.length;
    drawPrintDialog();
  }
  function drawPrintDialog() {
    const note = $('printer-note'), d = details?.[$('printer').value], total = plan.pages * copies();
    const need = d?.margins ? Math.ceil(Math.max(...Object.values(d.margins)) * 2) / 2 : 0;
    note.className = 'note';
    note.replaceChildren();
    if (!printers.length) note.textContent = $('printer').options[0]?.textContent.startsWith('Procurando') ? '' : 'Nenhuma impressora encontrada. Ligue a impressora ao computador ou salve em PDF.';
    else if (!details) note.textContent = 'Verificando se a impressora está ligada…';
    else if (d?.offline) { note.className = 'note warn'; note.textContent = 'Essa impressora parece desligada ou sem conexão. Ligue-a antes de imprimir, senão a impressão fica na fila.'; }
    else if (!d?.margins) note.textContent = 'Não deu para verificar essa impressora. Confira se ela está ligada e com papel.';
    else if (Layout.hitsPrinterMargin(plan.grid, d.margins)) {
      note.className = 'note warn';
      note.append('Essa impressora não alcança a borda da folha, e parte das etiquetas sairia cortada. ');
      const fixable = need > config.marginMm && need <= Layout.LIMITS.marginMm[1] && Layout.grid({ ...config, marginMm: need }).perPage > 0;
      if (!fixable) note.append('Use uma etiqueta menor ou outra impressora.');
      const b = el('button', { type: 'button', className: 'btn small', textContent: `Usar margem de ${decimal(need)} mm` });
      b.addEventListener('click', () => { config.marginMm = need; syncConfig(); save(); draw(); drawPrintDialog(); });
      if (fixable) note.append(b);
    } else note.textContent = 'Impressora pronta. As etiquetas cabem na área que ela imprime.';
    $('print-cut').hidden = !cutText.size;
    $('print-cut').textContent = cutText.size ? `${plural(cutText.size, 'etiqueta tem', 'etiquetas têm')} texto cortado porque não coube. Use um texto menor ou uma etiqueta maior.` : '';
    $('print-total').textContent = `Vai usar ${plural(total, 'folha A4', 'folhas A4')} e imprimir ${plural(plan.total * copies(), 'etiqueta', 'etiquetas')}`;
    $('print-go').textContent = busy ? 'Enviando…' : d?.offline ? 'Imprimir mesmo assim' : 'Imprimir';
    $('print-go').disabled = busy || !details || !printers.length || !plan.pages;
    $('system-dialog').disabled = busy || !plan.pages;
  }
  async function sendPrint() {
    const deviceName = $('printer').value;
    const sheets = plan.pages * copies();
    const r = await working($('print-go'), 'Enviando…', () => window.app.print(job(), { deviceName, copies: copies(), color: $('color-mode').value === 'color' }));
    if (!r) return;
    if (!r.ok) { if (!r.canceled) toast(r.error, { error: true }); return; }
    localStorage.setItem(STORE + '-printer', deviceName);
    $('print-dialog').close();
    toast(`${plural(sheets, 'folha enviada', 'folhas enviadas')} para a impressora.`);
  }
  async function systemPrint() {
    const r = await working($('system-dialog'), 'Abrindo…', () => window.app.printDialog(job()));
    if (r?.ok) { $('print-dialog').close(); toast('Folhas enviadas para a impressora.'); }
    else if (r && !r.canceled) toast(r.error, { error: true });
  }

  /* ---------- Início ---------- */
  function bind() {
    bindSettings();
    $('add').addEventListener('click', () => insert({ brand: '', name: '', price: '', qty: 1 }));
    $('clear').addEventListener('click', () => {
      snapshot('Todas as etiquetas foram removidas.');
      items = [withId({ brand: '', name: '', price: '', qty: 1 })];
      openItem(items[0].id, 'brand');
    });
    $('fill').addEventListener('click', () => {
      const item = current();
      snapshot(`${plural(plan.free, 'etiqueta', 'etiquetas')} a mais de "${item.name.trim().slice(0, 40)}".`);
      item.qty += plan.free;
      renderList();
      $('print').focus();
    });
    $('prev').addEventListener('click', () => goTo(currentPage - 1));
    $('next').addEventListener('click', () => goTo(currentPage + 1));
    $('zoom-in').addEventListener('click', () => zoomBy(1.25));
    $('zoom-out').addEventListener('click', () => zoomBy(0.8));
    $('zoom-fit').addEventListener('click', () => { zoom = 'fit'; applyZoom(); goTo(currentPage, 'instant'); });
    $('scroller').addEventListener('scroll', () => requestAnimationFrame(() => { if (!travelling) trackPage(); }), { passive: true });
    $('scroller').addEventListener('scrollend', arrive);
    $('scroller').addEventListener('pointerdown', arrive);
    $('scroller').addEventListener('wheel', arrive, { passive: true });
    $('scroller').addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.12 : 0.89); } }, { passive: false });
    $('sheets').addEventListener('click', (e) => {
      const use = e.target.closest('[data-item]');
      if (use && items[use.dataset.item]) openItem(items[use.dataset.item].id);
    });
    $('pdf').addEventListener('click', savePdf);
    $('print').addEventListener('click', openPrint);
    $('print-go').addEventListener('click', sendPrint);
    $('system-dialog').addEventListener('click', systemPrint);
    $('printer').addEventListener('change', () => { hideToast(); drawPrintDialog(); });
    $('copies').addEventListener('input', drawPrintDialog);
    $('copies').addEventListener('blur', () => { $('copies').value = copies(); });
    $('copies').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
    for (const b of document.querySelectorAll('[data-step]')) b.addEventListener('click', () => { $('copies').value = Math.min(99, Math.max(1, copies() + Number(b.dataset.step))); drawPrintDialog(); });
    $('print-dialog').addEventListener('close', () => document.body.append($('toast')));
    addEventListener('resize', () => { applyZoom(); if (plan.pages > 1) goTo(currentPage, 'instant'); });
    addEventListener('beforeunload', flush);
    addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'p') { e.preventDefault(); if (!$('print-dialog').open) openPrint(); }
    });
  }

  Label.loadFonts(document).catch((e) => toast(e.message, { error: true })).then(() => {
    measure = Label.createMeasurer(document);
    load();
    bind();
    syncConfig();
    renderList();
    refreshDetails();
  });
})();
