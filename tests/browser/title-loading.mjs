import assert from 'node:assert/strict';
import { launch, openTracker } from './page.mjs';

async function checkPosters(page, width) {
  // У второго тайтла медленно приходит большая обложка, у третьего она недоступна.
  // Все изображения и ответы создаются в тесте, без обращения к внешним источникам.
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  await page.route('https://image.test/**', async route => {
    const url = route.request().url();
    if (url.endsWith('w780/2.png')) await wait;
    if (url.endsWith('w780/3.png')) return route.abort();
    const id = Number(url.at(-5));
    await route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="' +
      id*100 + '" height="300"><rect width="100%" height="100%" fill="red"/></svg>'});
  });
  const click = selector => width === 390 ? page.tap(selector) : page.click(selector);
  const open = async id => {
    await page.evaluate(id => openFullTitlePage({id,title:'Книга '+id,category:'Манга',isManual:true,
      poster:'https://image.test/w342/'+id+'.png'}),id);
    await page.waitForFunction(id => document.querySelector('.tp-poster').naturalWidth === id*100,id);
    await click('.tp-poster');
    await page.locator('#posterLightboxModal.open').waitFor();
    assert.equal(await page.textContent('#posterLightboxTitle'), 'Книга ' + id);
  };
  const shown = id => page.waitForFunction(id => $('posterLightboxImg').naturalWidth === id*100 &&
    $('posterLightboxImg').currentSrc.endsWith('/'+id+'.png'),id);
  await open(1);
  await shown(1);
  await click('#posterLightboxCloseBtn');
  const pending = page.waitForRequest('https://image.test/w780/2.png');
  const received = page.waitForResponse('https://image.test/w780/2.png');
  await open(2);
  await pending;
  try {
    assert.ok(!await page.locator('#posterLightboxImg').evaluate(img=>img.currentSrc.endsWith('/1.png')),
      'При ожидании большой обложки остался предыдущий постер');
    await shown(2);
    await click('#posterLightboxCloseBtn');
    await open(3);
    await shown(3);
  } finally { release(); }
  await (await received).finished();
  await page.evaluate(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.match(await page.locator('#posterLightboxImg').evaluate(img=>img.currentSrc),/\/3\.png$/);
  await click('#posterLightboxCloseBtn');
  assert.equal(await page.locator('#posterLightboxImg').getAttribute('src'),null);
  assert.equal(await page.locator('#posterLightboxOrigLink').getAttribute('href'),null);

  // Первый постер стал доступен только после закрытия. Ошибка второго
  // не должна заставлять окно повторно загружать первый.
  let firstAvailable = false;
  const attempts = [];
  await page.route('https://test.invalid/**', route => {
    const url = route.request().url();
    attempts.push(url);
    if (firstAvailable && url.endsWith('first.jpg')) {
      return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="300"/>'});
    }
    return route.abort();
  });
  for (const name of ['first', 'second']) {
    await page.evaluate(name => openPosterLightbox('https://test.invalid/'+name+'.jpg', name),name);
    await page.waitForFunction(() => $('posterLightboxImg').complete && $('posterLightboxImg').naturalWidth > 0);
    assert.ok(await page.evaluate(() => $('posterLightboxImg').getAttribute('src') === FALL), 'Вместо заглушки открылся чужой постер');
    await click('#posterLightboxCloseBtn');
    firstAvailable = true;
  }
  assert.deepEqual(attempts,['https://test.invalid/first.jpg','https://test.invalid/second.jpg']);
  console.log('Смена тайтла при задержке и ошибке загрузки большого постера',width);
}

const browser = await launch();
try {
  for (const width of [1366, 390]) {
    const context = await browser.newContext({hasTouch:width < 600, isMobile:width < 600});
    const {page, errors} = await openTracker(context, {width});
    // Управляем порядком ответов без зависимости от скорости машины и внешних API.
    const result = await page.evaluate(async () => {
      const tick = () => new Promise(resolve => setTimeout(resolve, 0));
      const item = fix({id:42, title:'Горизонт', titleEn:'Horizon', category:'Аниме', src:'AniList',
        aniId:2345, eps:24, format:'TV', year:2022, description:'История горной экспедиции и её участников.'});
      const edge = id => ({role:'MAIN', node:{id,name:{full:'Hero '+id}}, voiceActors:[{name:{full:'Voice '+id}}]});
      let releasePage, releaseFranchise, universe = 0, pages = 0, themes = 0;
      const secondPage = new Promise(resolve => { releasePage = resolve; });
      const franchise = new Promise(resolve => { releaseFranchise = resolve; });
      fetchAniListGraphQL = async query => {
        pages++;
        if (query.includes('page:2')) return secondPage;
        return {data:{Media:{id:2345, idMal:1234, title:{romaji:'Horizon'}, duration:23,
          trailer:{site:'youtube', id:'example0001'}, studios:{nodes:[{name:'Studio'}]},
          characters:{pageInfo:{hasNextPage:true}, edges:Array.from({length:8},(_,i)=>edge(i+1))}}}};
      };
      shikiGraphQL = async (q,v) => {
        if (v.f) { universe++; return franchise; }
        return {animes:[{id:1234, kind:'tv', franchise:'horizon',
          characterRoles:[{character:{id:13,name:'Chris',russian:'Крис'},rolesEn:['Supporting']}]}]};
      };
      _jikanJson = async () => ({data:[]});
      shiki = async () => [];
      const originalFetch = window.fetch;
      window.fetch = async (url, opts) => {
        if (!String(url).startsWith('https://api.animethemes.moe/')) return originalFetch(url,opts);
        themes++;
        return new Response(JSON.stringify({anime:[{animethemes:[{slug:'OP',song:{title:'Тест'}}]}]}));
      };
      const pending = openFullTitlePage(item);
      await tick();
      const early = [pages, universe, themes, CharacterSeiyuuManager.cache.size];
      releasePage({data:{Media:{characters:{edges:[edge(9)]}}}});
      await tick();
      const track = document.querySelector('.jutsu-chars-sec .jutsu-track');
      document.querySelector('.jutsu-toggle-btn')?.click();
      const cast = [track?.querySelectorAll('.j-char-name').length, track?.querySelectorAll('.j-va-name').length,
        CharacterSeiyuuManager.cache.size];
      releaseFranchise({animes:[{id:1235,malId:1235,name:'Horizon II',kind:'tv',airedOn:{year:2023}}]});
      await pending;
      const kept = track?.isConnected && track.classList.contains('expanded-grid');
      const final = [document.querySelectorAll('.tp-rel-card:not(.tp-sk-rel)').length,
        document.querySelectorAll('.yt-facade').length, document.querySelectorAll('.tp-media-panel .pb h4').length, themes];
      const cached = await CharacterSeiyuuManager.fetchChars(item);
      const other = { ...item, mal:4321 };
      CharacterSeiyuuManager.clearCacheForItem(other);
      const retained = CharacterSeiyuuManager.cache.size;
      CharacterSeiyuuManager.clearCacheForItem(item);
      return {early, cast, kept, final, cache:[pages, universe, cached.items.length, cached.studio],
        invalidation:[retained,CharacterSeiyuuManager.cache.size]};
    });
    assert.deepEqual(result.early,[2,1,1,0]);
    assert.deepEqual(result.cast,[10,9,0]);
    assert.equal(result.kept,true);
    assert.deepEqual(result.final,[1,1,2,1]);
    assert.deepEqual(result.cache,[2,1,10,'Studio']);
    assert.deepEqual(result.invalidation,[1,0]);
    for (const tab of ['chars','franchise','media']) {
      await page.locator('#title-tab-'+tab).click();
      assert.ok(await page.locator('#title-panel-'+tab).isVisible());
    }

    const fallback = await page.evaluate(async () => {
      const offline = async () => { throw Error('offline'); };
      fetchAniListGraphQL = shikiGraphQL = offline;
      const item = {title:'Тест',category:'Аниме',mal:555};
      let release, roles = 0, mappings = 0, kitsuChars = 0;
      const cast = new Promise(resolve => { release = resolve; });
      _jikanJson = async url => url.endsWith('/characters') ? cast : {data:[]};
      shiki = async path => {
        if (path.endsWith('/roles')) {
          roles++;
          return [{character:{id:2,name:'Alice',russian:'Алиса'},roles:['Main']},
            {person:{name:'Director'},roles:['Director']}];
        }
        if (path.endsWith('/franchise')) return {nodes:[]};
        return path.endsWith('/related') ? [] : {id:555,name:'Test',duration:23};
      };
      CharacterSeiyuuManager._kitsuJson = async url => {
        if (url.includes('mappings')) { mappings++; return {included:[{id:'98',type:'anime'}]}; }
        if (url.includes('/characters?')) {
          kitsuChars++;
          return {data:[{relationships:{character:{data:{id:'3'}}}}],
            included:[{type:'characters',id:'3',attributes:{canonicalName:'Sam'}}]};
        }
        return {data:[]};
      };
      const pending = CharacterSeiyuuManager.fetchChars(item);
      await new Promise(resolve => setTimeout(resolve,0));
      const early = [roles,mappings,kitsuChars];
      release({data:[{character:{name:'Alice'},voice_actors:[{language:'Japanese',person:{name:'Voice'}}]}]});
      const data = await pending;
      const merged = [roles,kitsuChars,data.items[0]?.name,data.items[0]?.vaName,data.author];
      shiki = _jikanJson = offline;
      const retry = await CharacterSeiyuuManager.fetchChars(item,{forceRetry:true});
      return {early,merged,retry:[kitsuChars,retry.items[0]?.name]};
    });
    assert.deepEqual(fallback.early,[1,1,0]);
    assert.deepEqual(fallback.merged,[1,0,'Алиса','Voice','Director']);
    assert.deepEqual(fallback.retry,[1,'Sam']);
    await checkPosters(page,width);
    assert.deepEqual(errors,[]);
    console.log('Роли, сэйю, франшиза, медиа, кэш и резервные источники — ширина',width);
    await context.close();
  }
} finally { await browser.close(); }
