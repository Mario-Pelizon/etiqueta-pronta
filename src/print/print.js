(async () => {
  'use strict';
  try {
    const { config, items } = Layout.normalizeJob(await window.printHost.getJob());
    const plan = Layout.plan(config, items);
    if (!plan.pages) throw new Error('Não há etiquetas para imprimir.');
    if (plan.tooMany) throw new Error(`São folhas demais para uma vez só. O limite é ${Layout.LIMITS.pages}.`);
    await Label.loadFonts(document);
    const measure = Label.createMeasurer(document);
    const symbols = items.map((item, i) => Label.symbol('L' + i, Label.drawLabel(item, config, measure, false).svg, config));
    const sheets = [];
    for (let p = 0; p < plan.pages; p++) {
      sheets.push(`<svg class="sheet" viewBox="0 0 210 297" xmlns="http://www.w3.org/2000/svg">${Label.sheetContent(plan, p, config, 'L')}</svg>`);
    }
    document.getElementById('sheets').innerHTML = `<svg class="defs">${symbols.join('')}</svg>${sheets.join('')}`;
    await document.fonts.ready;
    window.printHost.ready({ pages: plan.pages });
  } catch (error) {
    window.printHost.failed(error.message);
  }
})();
