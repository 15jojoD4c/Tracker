import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { launch, openTracker } from './page.mjs';

assert.equal(existsSync('dist/assets/aistudio'), false);
const browser = await launch();
try {
  const { page, errors } = await openTracker(await browser.newContext(), { local: false });
  const nav = page.locator('#botnav');
  for (const [width, height] of [[390,844],[844,390],[390,400]]) {
    await page.setViewportSize({width,height});
    assert.equal(await nav.isVisible(), false);
  }
  await page.setViewportSize({width:390,height:844});
  await page.locator('#localModeBtn').click();
  await page.waitForFunction(()=>loaded && user?.isLocal);
  await nav.waitFor();
  await page.locator('#accBtn').click();
  await page.locator('#accAboutBtn').click();
  for (const width of [360,390,768,1366]) {
    await page.setViewportSize({width,height:844});
    for (const theme of ['', 'white']) {
      const links = await page.evaluate(theme => {
        document.documentElement.dataset.theme = theme;
        const box = $('aboutSiteModal').querySelector('.mc');
        return [box.scrollWidth <= box.clientWidth, $('aboutGithubLink').href,
          $('aboutGithubOpenBtn').href, $('aboutOriginalLink').href];
      }, theme);
      const tracker = 'https://github.com/15jojoD4c/Tracker';
      assert.deepEqual(links,[true,tracker,tracker,'https://github.com/Ueste/Kirokucho']);
    }
  }
  await page.locator('#closeAboutSiteBtn').click();
  console.log('Вход, поворот экрана, навигация и ссылки на оба проекта');

  const year = await page.evaluate(()=>new Date().getFullYear());
  await page.route('https://www.googleapis.com/books/**',route=>route.fulfill({
    json: {items:[year-2,year-1,year,year+1].map(publishedDate=>({
      volumeInfo: {title:'Тест '+publishedDate, publishedDate, pageCount:280, imageLinks:{thumbnail:'https://test.invalid/a'}}
    }))}
  }));
  const comics = await page.evaluate(async year => {
    const group = cg.g;
    try {
      cg.g = 'Манга';
      const result = await fetchCatalogComics(2,'','new');
      return result.map(item=>[year-Number(item.year),item.eps,item.vols]);
    } finally { cg.g = group; }
  }, year);
  assert.deepEqual(comics,[[0,0,0],[1,0,0]]);
  console.log('Новые комиксы за два календарных года без выдуманного числа выпусков');

  for (let attempt=0; attempt<7; attempt++) {
    await page.evaluate(() => window.scrollTo(0,0));
    await page.evaluate(() => {
      items = Array.from({length:180},(_,i)=>fix({
        id:i+1, title:'История '+i, franchiseKey:'work-'+i, year:2000+i%20,
        category:'Сериал', status:'Смотрю/Читаю', eps:10, watchedEps:3
      }));
      applyMainTabView('collection');
      $('sortSelect').value = 'yearAsc';
      view = 'list';
      colGroupFranchises = true;
      progFilter = 'in_progress';
      render();
      render(true);
    });
    const card = page.locator('#itemsGrid .card').nth(78);
    await card.focus();
    await page.waitForFunction(()=>window.scrollY>100);
    // Чередуем быстрый переход и открытие уже отрисованной строки.
    const before = await card.evaluate(async (node, settled) => {
      if (settled) {
        for (let i=0; i<4; i++) await new Promise(resolve => requestAnimationFrame(resolve));
      }
      return { id:node.dataset.id, top:node.getBoundingClientRect().top };
    }, attempt % 2 === 1);
    await card.press('Enter');
    await page.locator('#titlePageView').waitFor();
    await page.evaluate(() => {
      applyMainTabView('profile');
      $('sortSelect').value = 'dateDesc';
      view = 'grid';
      colGroupFranchises = false;
      progFilter = 'all';
    });
    await page.goBack();
    await page.locator('#titlePageView').waitFor();
    if (attempt === 0) await page.evaluate(() => {
      // После возврата браузер уточняет высоту строки выше экрана.
      window.addEventListener('popstate', async () => {
        for (let i=0; i<3; i++) await new Promise(resolve => requestAnimationFrame(resolve));
        const row = grid.children[60];
        row.style.height = (parseFloat(getComputedStyle(row).height) + 5) + 'px';
      }, {once:true});
    });
    await page.goBack();
    await page.waitForFunction(()=>history.state?.collectionSnap && !$('titlePageView').offsetHeight);
    await page.waitForFunction(()=>history.state.uiState.scrollY>100 && Math.abs(scrollY-history.state.uiState.scrollY)<3);
    // Проверяем результат и после уточнения размеров отложенных карточек.
    const after = await card.evaluate(async node => {
      for (let i=0; i<6; i++) await new Promise(resolve => requestAnimationFrame(resolve));
      const rect = node.getBoundingClientRect();
      return { id:node.dataset.id, top:rect.top, visible:rect.top >= 0 && rect.bottom <= innerHeight,
        delta:scrollY-history.state.uiState.scrollY, anchor:getComputedStyle(grid).overflowAnchor };
    });
    assert.equal(after.id, before.id);
    assert.ok(after.visible);
    assert.equal(after.anchor, 'auto');
    assert.ok(Math.abs(after.delta) < 3, JSON.stringify(after));
    if (attempt % 2 === 1) assert.ok(Math.abs(after.top-before.top) < 3, JSON.stringify({before,after}));
    assert.deepEqual(await page.evaluate(()=>[$('sortSelect').value, view, colGroupFranchises,
      $('colFranchiseBtn').getAttribute('aria-pressed'), progFilter, grid.children.length]),
      ['yearAsc','list',true,'true','in_progress',120]);
  }
  // После прокрутки колесом отложенное восстановление не тянет список обратно.
  assert.equal(await page.evaluate(async () => {
    const top = scrollY;
    const pending = restoreCollectionScroll(top, history.state.histId);
    await new Promise(resolve => requestAnimationFrame(resolve));
    window.dispatchEvent(new WheelEvent('wheel', {deltaY:80}));
    window.scrollBy(0, 80);
    await pending;
    return scrollY - top;
  }), 80);
  console.log('Коллекция, карточка, профиль и два возврата к прежней позиции и фильтрам');

  const cache = await page.evaluate(async () => {
    const cache = new Map();
    let calls = 0;
    const fetchUrl = async () => 'https://test.invalid/' + ++calls;
    const load = id => cachedPoster(cache, id, fetchUrl);
    const first = await Promise.all([load(0),load(0)]);
    for (let id=1; id<256; id++) await load(id);
    await load(0);
    await load(256);
    const kept = cache.has(0) && !cache.has(1);
    cache.get(0).expires = Date.now()-1;
    const fresh = await load(0);
    await cachedPoster(cache,'error',async()=>{ throw Error('offline'); });
    return [first[0]===first[1],kept,first[0]!==fresh,cache.has('error'),cache.size];
  });
  assert.deepEqual(cache.slice(0,4),[true,true,true,false]);
  assert.ok(cache[4]<=256);

  // Управляем только локальной задержкой. Ни один запрос к картинке не уходит в сеть.
  await page.route('https://image.test/**',()=>{});
  await page.evaluate(()=>{
    const img = document.createElement('img');
    img.id = 'delayedPoster';
    img.loading = 'lazy';
    img.style.cssText = 'display:block;width:120px;height:180px;margin-top:10000px';
    document.body.append(img);
    applyPosterImg(img,'https://image.test/slow.jpg',{posterFallbacks:['https://image.test/second.jpg']});
    _armPosterStallWatchdog(img,img.dataset.posterReqTok,img.dataset.rawPoster,null,250);
  });
  await page.waitForTimeout(400);
  assert.ok(await page.evaluate(()=>!$('delayedPoster')._posterStallTimer && posterWatches.has($('delayedPoster'))));
  await page.locator('#delayedPoster').scrollIntoViewIfNeeded();
  await page.waitForFunction(()=>$('delayedPoster').src === 'https://image.test/second.jpg' && $('delayedPoster')._posterStallTimer);
  const removed = await page.evaluate(async()=>{
    const img = $('delayedPoster');
    img.remove();
    await Promise.resolve();
    return !posterWatches.has(img) && !img._posterStallTimer;
  });
  assert.ok(removed);
  assert.deepEqual(errors,[]);
  console.log('Ограничение памяти, повторная загрузка и снятие таймера постера');
} finally { await browser.close(); }
