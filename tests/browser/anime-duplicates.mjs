import assert from 'node:assert/strict';
import {launch, openTracker} from './page.mjs';

const browser = await launch();
try {
  for (const width of [1366,390]) {
    const context = await browser.newContext({hasTouch:width === 390});
    const {page,errors} = await openTracker(context,{width});
    const cards = await page.evaluate(() => {
      const anime = mapAniListMediaNode({id:20954, idMal:28851, title:{english:'A Silent Voice',
        romaji:'Koe no Katachi',native:'聲の形'}, format:'MOVIE', episodes:1, duration:130, startDate:{year:2016}});
      const movie = mapTmdbSingle({id:378064, title:'Форма голоса', original_title:'映画 聲の形',
        original_language:'ja', genre_ids:[16], release_date:'2016-09-17'}, 'movie');
      const shiki = mapShikimoriGraphQLNode({id:28851,malId:28851, name:'Koe no Katachi', english:'A Silent Voice',
        russian:'Форма голоса', japanese:'聲の形', kind:'movie', airedOn:{year:2016}}, 'ANIME');
      const mal = mapJikanNode({mal_id:28851,title:'Koe no Katachi',type:'Movie',year:2016});
      return [{...anime,ruDone:1,desc:'Описание'}, movie, shiki, mal];
    });
    const first = await page.evaluate(async cards => {
      const [anime,movie] = cards;
      _tmdbDetailCache.set(movie.tmdb,{dur:130,isTmdbAnime:true,format:'MOVIE',category:'Фильм'});
      const counts = [cards,[...cards].reverse(),[movie,anime]].map(list =>
        interleaveAndDedupCatalogLists(list.map(it=>[{...it}])).length);
      // Третий источник добавляет японское название по общему MAL ID.
      const partial = {...anime,orig:'',alt:''};
      counts.push(interleaveAndDedupCatalogLists([[{...partial},{...movie},{...cards[2]}]]).length);
      cgSeenItems = [partial,{...movie}];
      cgGrid.replaceChildren();
      cgSeenItems.forEach(cgCard);
      enrichCatalogCardInPlace(partial,cards[2]);
      reconcileSeenAnime();
      counts.push(cgSeenItems.length,cgGrid.children.length);
      const [a,b] = innerWidth === 390 ? [movie,anime] : [anime,movie];
      const saved = await quickAdd(a,'Просмотрено');
      const dates = [saved.completedAt,saved.addedAt];
      await quickAdd(b,'Любимое');
      const linked = [saved.mal, saved.tmdb, saved.status];
      await quickAdd(b,'Просмотрено');
      cgGrid.replaceChildren();
      cards.forEach(cgCard);
      cgMarks();
      return {counts, linked, size:items.length, dates, after:[items[0].completedAt,items[0].addedAt],
        marks:[...cgGrid.querySelectorAll('.qa')].map(btn=>btn.dataset.s), ids:[items[0].mal,items[0].tmdb]};
    },cards);
    assert.deepEqual(first.counts,[1,1,1,1,1,1]);
    assert.deepEqual(first.marks,Array(4).fill('Любимое'));
    assert.equal(first.size,1);
    assert.deepEqual(first.linked,[28851,'movie/378064','Просмотрено/Прочитано']);
    assert.deepEqual(first.ids,[28851,'movie/378064']);
    assert.deepEqual(first.after,first.dates);
    const reload = async () => {
      await page.reload();
      await page.waitForFunction(()=>window.startApp && loaded && user?.isLocal);
    };
    await reload();
    await page.evaluate(card => { void openFullTitlePage(card); },cards[2]);
    const status = page.locator('#titlePageView .qa-trigger');
    await status.waitFor();
    assert.match(await status.textContent(), /Просмотрено.*❤/);
    await reload();
    assert.equal(await page.evaluate(()=>items.length),1);

    // У старых дублей разные локальные номера. Оценку и дату выбирает пользователь.
    const before = await page.evaluate(async ([a,b]) => {
      clearOpenTitlePageSession();
      const common = {year:2016, format:'MOVIE', status:'Просмотрено/Прочитано', eps:1, watchedEps:1};
      items = [
        fix({...common, id:11, title:a.title, titleOrig:a.orig, mal:a.mal, category:a.category,
          addedAt:1500000000000,completedAt:1600000000000,rating:'9',criteria:{story:9},myNote:'А'}),
        fix({...common, id:12, title:b.title, titleOrig:b.orig, tmdb:b.tmdb, category:b.category, isTmdbAnime:true,
          addedAt:1550000000000,completedAt:1610000000000,lastCompletedAt:1700000000000,rewatchCount:2,
          fav:true,lists:['Кино'],rating:'7',criteria:{art:8},myNote:'Б'})
      ];
      refresh();
      await flushLocalItemsNow();
      await quickAdd({...a,tmdb:b.tmdb},'В планах');
      const count = items.length;
      await autoMergeExactDuplicatesInCollection();
      return [count,items.length,items[0].status,items[1].status];
    },cards);
    assert.deepEqual(before,[2,2,'Просмотрено/Прочитано','Просмотрено/Прочитано']);
    await reload();
    await page.evaluate(()=>{window.merging = findAndMergeDuplicatesModal();});
    const select = page.locator('#dedupWinner0');
    await select.waitFor();
    assert.equal(await select.inputValue(),'');
    assert.ok(await page.locator('#dlgOk').isDisabled());
    await select.selectOption({label: await select.locator('option').filter({hasText:'A Silent Voice'}).textContent()});
    await page.locator('#dlgOk').click();
    assert.ok(await page.evaluate(()=>window.merging));
    await reload();
    const saved = await page.evaluate(async cards=>{
      const copies = await idbVault.get('weeklyAutoBackups_local_user');
      const snap = copies.find(c=>c.id.startsWith('preop_dedup_'));
      const idx = getCatalogLookupIndex(true);
      return {old:JSON.parse(snap.json).items.map(it=>it.rating),count:items.length, links:cards.map(c=>findInCollectionWithIndex(c,idx)?.id),
        merged:items[0], remaining:detectCollectionDuplicateGroups().length};
    },cards);
    assert.deepEqual(saved.old,['9','7']);
    assert.deepEqual(saved.links,[11,11,11,11]);
    assert.equal(saved.count,1);
    assert.equal(saved.remaining,0);
    const it = saved.merged;
    assert.deepEqual([it.fav,it.status,it.rating,it.criteria,it.watchedEps,it.rewatchCount,it.lists,it.myNote,
      it.addedAt,it.completedAt,it.lastCompletedAt],[true,'Просмотрено/Прочитано','9',{art:8,story:9},1,2,['Кино'],'А\nБ',
      1500000000000,1600000000000,1700000000000]);
    assert.deepEqual(errors,[]);
    console.log('Аниме из четырёх источников, статус, избранное, снимок, объединение и перезагрузка —',width);
    await context.close();
  }
} finally { await browser.close(); }
