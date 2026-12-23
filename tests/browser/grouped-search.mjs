import assert from 'node:assert/strict';
import { launch, openTracker } from './page.mjs';

const staticStyles = {content:'*, *::before, *::after {transition:none!important;animation:none!important}'};

async function checkSearch(browser) {
  const context = await browser.newContext();
  const { page, errors } = await openTracker(context);
  await page.addStyleTag(staticStyles);
  const result = await page.evaluate(async () => {
    Object.assign(cg, { g:'Аниме', q:'Проверка', groupFranchises:true });
    const hit = id => ({
      id, mal:id, title:'Проверка ' + String.fromCharCode(1040 + id) + ' света', category:'Аниме', format:'TV', year:2000 + id,
      tags:[], genres:[], eps:12, src:'Shikimori'
    });
    const fast = Array.from({length:10}, (_, i) => hit(i + 1));
    fast.slice(3).forEach(it => { it.franchiseKey = 'other-' + it.id; });
    fast[0].franchiseKey = 'series';
    fast[1].franchiseKey = 'series';
    let release;
    const slow = new Promise(resolve => { release = resolve; });
    searchCatalogCreators = searchCatalogCharacters = async () => [];
    resolveRuSearchPlan = async () => ({bestEnQuery:'Check', malIds:[], enQueries:[]});
    _shikiDirectOnly = async () => fast;
    _anilistDirectOnly = () => slow;
    _jikanCatalogRaw = _kitsuCatalogRaw = async () => [];
    const load = cgLoad(true);
    applyMainTabView('catalog');
    await new Promise(resolve => requestAnimationFrame(resolve));
    const first = cgGrid.firstElementChild;
    const stable = cgGrid.lastElementChild;
    stable.focus();
    // После объединения двух карточек может исчезнуть целая строка над текущей.
    const top = stable.getBoundingClientRect().top;
    const before = [cgSeenItems.length, cgGrid.children.length, first._franchiseGroup?.count];
    release([{...hit(3), src:'AniList', franchiseKey:'series'}, hit(11), {...hit(12), category:'Манга'}]);
    await load;
    const after = [cgSeenItems.length, cgGrid.children.length, cgGrid.firstElementChild._franchiseGroup?.count];
    const retained = cgGrid.children[7] === stable && document.activeElement === stable &&
      Math.abs(stable.getBoundingClientRect().top - top) < 2;
    applyMainTabView('collection');

    // Ответ отменённого поиска не должен пополнить новую выдачу.
    cg.q = 'Старый запрос';
    _anilistDirectOnly = () => new Promise(resolve => { release = resolve; });
    const stale = cgLoad(true);
    await new Promise(resolve => requestAnimationFrame(resolve));
    cg.q = 'Новый запрос';
    _shikiDirectOnly = async () => fast.map(it => hit(it.id + 30));
    _anilistDirectOnly = async () => [];
    await cgLoad(true);
    release([hit(99)]);
    await stale;
    return { before, after, retained, ids:cgSeenItems.map(it => it.mal) };
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(result.before, [10, 9, 2]);
  assert.deepEqual(result.after, [11, 9, 3]);
  assert.ok(result.retained);
  assert.deepEqual(result.ids, Array.from({length:10}, (_, i) => i + 31));
  await context.close();
}

async function checkCollection(browser, grouped, finish) {
  const context = await browser.newContext();
  const { page, errors } = await openTracker(context, {width:1366});
  await page.addStyleTag(staticStyles);
  await page.evaluate(({grouped, finish}) => {
    items = Array.from({length:1000}, (_, n) => fix({
      id:n + 1, title:'Проверка ' + (n + 1), franchiseKey:'work-' + (n >= 998 ? 998 : n),
      updatedAt:1700000000000 + n, category:'Сериал', status:'Смотрю/Читаю',
      year:2000 + n % 20, eps:12, watchedEps:finish ? 12 : 3
    }));
    $('sortSelect').value = 'dateDesc';
    colGroupFranchises = grouped;
    refresh();
    for (let i=0; i<8; i++) render(true);
    const card = grid.children[320];
    window.original = { cards:new Set(grid.children), card };
    card.querySelector(finish ? '.card-ep-finish-btn' : '.card-ep-plus-btn').focus();
  }, {grouped, finish});
  const position = await page.evaluate(async () => {
    // Браузер уточняет высоту карточек в видимой области после прокрутки.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return scrollY;
  });
  await page.keyboard.press('Enter');
  const result = await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const { card, cards } = window.original;
    return {
      kept:[...grid.children].filter(node => cards.has(node)).length,
      scroll:scrollY, count:grid.children.length, active:document.activeElement.closest('.card') === card,
      onCard:document.activeElement === card, plus:document.activeElement.matches('.card-ep-plus-btn'),
      status:card._item.status, watched:card._item.watchedEps,
      groups:grid.querySelectorAll('.is-franchise').length
    };
  });
  assert.deepEqual(errors, []);
  assert.equal(result.count, 540);
  assert.equal(result.kept, 540);
  assert.equal(result.groups, Number(grouped));
  assert.equal(result.active, true);
  assert.equal(result.onCard, finish);
  assert.equal(result.plus, !finish);
  assert.equal(result.status, finish ? 'Просмотрено/Прочитано' : 'Смотрю/Читаю');
  assert.equal(result.watched, finish ? 12 : 4);
  assert.ok(position > 10000 && Math.abs(position - result.scroll) < 200, JSON.stringify({position, result}));
  await context.close();
}

async function checkContrast(browser, fallback = false) {
  const context = await browser.newContext({hasTouch:true});
  const { page, errors } = await openTracker(context);
  await page.addStyleTag(staticStyles);
  if (fallback) {
    // Даже в новом браузере проверяем CSS с неизвестной цветовой функцией.
    await page.evaluate(async () => {
      const link = document.querySelector('link[href*="style.css"]');
      const style = document.createElement('style');
      const css = await (await fetch(link.href)).text();
      style.textContent = css.replaceAll('contrast-color(', 'unsupported-contrast-color(');
      link.replaceWith(style);
    });
  }
  await page.addScriptTag({path:'node_modules/axe-core/axe.min.js'});
  await page.locator('#colFranchiseBtn').click();
  for (const theme of ['white', '']) {
    const contrast = await page.evaluate(async theme => {
      setTheme(theme, true);
      const button = $('colFranchiseBtn');
      const report = await axe.run(button, {runOnly:['color-contrast']});
      return [button.getAttribute('aria-pressed'), report.passes.length, report.violations.length];
    }, theme);
    assert.deepEqual(contrast, ['true', 1, 0]);
  }
  assert.deepEqual(errors, []);
  await context.close();
}

const browser = await launch();
try {
  await checkSearch(browser);
  for (const grouped of [false, true]) {
    for (const finish of [false, true]) await checkCollection(browser, grouped, finish);
  }
  await checkContrast(browser);
  await checkContrast(browser, true);
  console.log('Поиск по франшизам, прогресс на 321-й карточке и контраст проверены.');
} finally { await browser.close(); }
