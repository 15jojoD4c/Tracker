import assert from 'node:assert/strict';
import {launch, openTracker} from './page.mjs';

const browser = await launch();
try {
  for (const width of [1366,390]) {
    const context = await browser.newContext({hasTouch:width === 390});
    const {page,errors} = await openTracker(context,{width});
    const reload = async () => {
      await page.reload();
      await page.waitForFunction(()=>window.startApp && loaded && user?.isLocal);
    };
    const source = page.locator('[data-spec="cardSource"]');
    const unlink = async () => {
      await source.locator('button').click();
      await page.locator('#dlgOk').click();
      await page.waitForFunction(()=>!items.some(it=>it.confirmedLinks?.length));
      await source.locator('button').waitFor({state:'detached'});
      // В проверку повторов заходим из коллекции, без фоновой загрузки тайтла.
      await page.evaluate(()=>clearOpenTitlePageSession());
      await reload();
    };
    const chains = await page.evaluate(() => {
      const [show] = KirokuEngine.normalizeTvmazeShowsToCatalogItems([{id:709,name:'Example series',
        premiered:'2019-01-01',externals:{imdb:'tt112345678'}}]);
      const tv = mapTmdbSingle({id:501,name:'История',original_name:'テスト',genre_ids:[16],
        original_language:'ja',first_air_date:'2019-01-01',imdb_id:'tt112345678'},'tv');
      const anime = {category:'Аниме',year:2019,title:'Example series',format:'TV',aniId:951,eps:12,orig:'テスト',src:'AniList'};
      return [[show,tv,anime],[tv,show,anime],[show,anime,tv],[anime,tv,show],[anime,show,tv],[tv,anime,show]].map(list=>{
        const result = interleaveAndDedupCatalogLists(list.map(card=>[{...card}]));
        return [result.length,result[0].src===list[0].src,result[0].videoKey,result[0].aniId,result[0].tmdb];
      });
    });
    for (const chain of chains) assert.deepEqual(chain,[1,true,'tvmaze:709',951,'tv/501']);
    const card = await page.evaluate(async () => {
      const anime = mapAniListMediaNode({id:20954,idMal:28851,title:{english:'A Silent Voice',native:'聲の形'},
        startDate:{year:2016},format:'MOVIE',duration:130,averageScore:82,episodes:1});
      const movie = mapTmdbSingle({id:378064,title:'Форма голоса',original_title:'映画 聲の形',
        genre_ids:[16],original_language:'ja',release_date:'2016-09-17',vote_count:100,vote_average:8.7},'movie');
      const [combined] = interleaveAndDedupCatalogLists([[anime],[movie]]);
      combined.ruDone=1;
      combined.desc='Описание';
      _tmdbDetailCache.set(movie.tmdb,{dur:130,isTmdbAnime:true,format:'MOVIE'});
      await quickAdd(combined,'Просмотрено');
      return KirokuEngine.normalizeItunesRuMoviesToCatalogItems({feed:{entry:[{
        'im:name':{label:'Форма голоса'},'im:releaseDate':{label:'2016-09-17'},id:{attributes:{'im:id':'12345'}}
      }]}})[0];
    });
    await reload();
    const add = async () => {
      await page.evaluate(card=>{window.addingCard = quickAdd(card,'Любимое');},card);
      await page.locator('#videoLinkChoice').waitFor();
      assert.ok(await page.locator('#dlgOk').isDisabled());
    };
    await add();
    await page.locator('#dlgCancel').click();
    assert.deepEqual(await page.evaluate(()=>[items.length,!!items[0].fav,!!items[0].confirmedLinks]),[1,false,false]);
    await add();
    await page.locator('#videoLinkChoice').selectOption('0');
    await page.locator('#dlgOk').click();
    await page.evaluate(()=>window.addingCard);
    await reload();
    const linked = await page.evaluate(card=>{
      const hit = findInCollectionWithIndex({...card,title:'A Silent Voice'},getCatalogLookupIndex(true));
      const first = {title:'A Silent Voice',category:'Аниме',year:2016,mal:28851,format:'MOVIE'};
      const unique = filterLinkedCatalogCards([first,card]).length;
      void openFullTitlePage(card);
      return [items.length,hit?.fav,hit?.status,hit?.cardSource,hit?.extSrc,unique];
    },card);
    assert.deepEqual(linked,[1,true,'Просмотрено/Прочитано','AniList','TMDB',1]);
    assert.equal(await source.locator('b').textContent(),'AniList');
    assert.match(await page.locator('[data-spec="extRating"] b').textContent(),/8\.7.*TMDB/);
    await unlink();
    assert.deepEqual(await page.evaluate(card=>[items.length,items[0].fav,has(card)],card),[1,true,false]);
    await add();
    await page.locator('#videoLinkChoice').selectOption('separate');
    await page.locator('#dlgOk').click();
    await page.evaluate(()=>window.addingCard);
    const before = await page.evaluate(async ()=>{
      items[0].rating='9'; items[0].myNote='Оригинал'; items[0].fav=false;
      items[1].rating='7'; items[1].myNote='Перевод';
      await flushLocalItemsNow();
      await autoMergeExactDuplicatesInCollection();
      return items.map(x=>[x.id,x.rating,x.myNote,x.fav,x.status,x.completedAt]);
    });
    assert.equal(before.length,2);
    await page.evaluate(()=>{window.merging = findAndMergeDuplicatesModal();});
    const pair = page.locator('#dedupWinner0');
    await pair.waitFor();
    assert.equal(await pair.inputValue(),'');
    assert.match(await page.locator('#dlgBody').textContent(), /Возможная пара/);
    await pair.selectOption('0');
    await page.locator('#dlgOk').click();
    assert.ok(await page.evaluate(()=>window.merging));
    await reload();
    const after = await page.evaluate(async ()=>{
      items[0].rating='10';
      await batchSaveItems([items[0]]);
      void openFullTitlePage(items[0]);
      return [items.length,items[0].fav,items[0].status,items[0].myNote,items[0].id];
    });
    assert.deepEqual(after.slice(0,3),[1,true,'Просмотрено/Прочитано']);
    assert.ok(after[3].includes('Оригинал') && after[3].includes('Перевод'));
    await unlink();
    before.find(row=>row[0]===after[4])[1]='10';
    const restored = await page.evaluate(()=>items.map(x=>[x.id,x.rating,x.myNote,x.fav,x.status,x.completedAt]));
    assert.deepEqual(restored.sort(),before.sort());
    assert.deepEqual(errors,[]);
    console.log('Подтверждение, отдельная запись, источники, перезагрузка и отмена —',width);
    await context.close();
  }
} finally { await browser.close(); }
