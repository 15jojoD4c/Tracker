import assert from 'node:assert/strict';
import {launch, openTracker} from './page.mjs';

const browser = await launch();
try {
  for (const width of [1366, 390]) {
    const mobile = width === 390;
    const context = await browser.newContext({hasTouch:mobile, isMobile:mobile});
    const {page, errors} = await openTracker(context, {width});
    const press = selector => mobile ? page.tap(selector) : page.click(selector);
    const reload = async () => {
      await page.reload();
      await page.waitForFunction(() => window.startApp && loaded && user?.isLocal);
    };
    const manualList = () => page.evaluate(() => {
      openCollectionMetadataFilter({list:SYSTEM_MANUAL_LIST_KEY});
      return [...grid.children].map(c => c._item.title).sort();
    });
    const details = () => page.evaluate(() => items.find(i=>i.isManual && i.id !== 21));
    const status = 'Смотрю/Читаю';
    await page.evaluate(async () => {
      // Старая запись после ошибочного просмотра, импорт и каталог без обычных ID.
      items = [
        {id:21, title:'Бумажный город', category:'Манга', isManual:true, cardSource:'Вручную', aniId:45, mal:55},
        {id:22, title:'Старый фильм', category:'Фильм', videoKey:'itunes:411'},
        {id:23, title:'Из файла', category:'Манга', importSource:'Anixart JSON'}
      ].map(i => fix({...i, status:'Смотрю/Читаю', fav:true, eps:20, watchedEps:5}));
      await quickAdd({title:'Запасной каталог', category:'Сериал', src:'TVMaze',eps:12},'В планах');
      await flushLocalItemsNow();
    });
    await press('#openModalBtn');
    await page.selectOption('#inputCategory','Манга');
    await page.fill('#inputTitle','Летняя история');
    await page.fill('#inputYear','2022');
    await page.selectOption('#inputStatus', status);
    await page.fill('#inputEps','15');
    await page.fill('#inputWatchedEps','3');
    await page.fill('#inputRating','9');
    await page.check('#inputFavHeart');
    await press('#saveItemBtn');
    await page.locator('#addModal').waitFor({state:'hidden'});
    await reload();
    assert.deepEqual(await manualList(),['Бумажный город','Летняя история']);
    const original = await details();
    assert.ok(original.fav && original.watchedEps === 3 && original.cardSource === 'Вручную');
    assert.ok(await page.evaluate(() => items.filter(i => i.id <= 23).every(i => i.fav && i.watchedEps === 5 && i.status === 'Смотрю/Читаю')));
    console.log('Ручное добавление, старые записи и резервный каталог после перезагрузки', width);

    const fakeCatalog = () => page.evaluate(() => {
      const match = {title:'Летняя история', category:'Манга', src:'AniList', year:2022, eps:15,
        aniId:666, mal:555, desc:'Описание варианта', poster:''};
      window.lookups = [];
      findCatalogMatchForItem = async it => {
        window.lookups.push(it.title);
        return {confident:true, match, candidates:[match]};
      };
      CharacterSeiyuuManager.render = async (node, it) => {
        window.lookups.push(it.title);
        return {items:[], mediaMeta:{id:666,idMal:555,description:match.desc,volumes:4}};
      };
      ruFull = async () => {};
    });
    await fakeCatalog();
    assert.equal(await page.locator('#autoBindManualItemsBtn,#manualBannerAutoBindBtn').count(),0);
    await press('#itemsGrid [data-id="' + original.id + '"] h3');
    await page.locator('#tpEditManual').waitFor();
    assert.equal(await page.locator('#tpBindToBaseBtn,#tpRestoreManual').count(),0);
    await page.evaluate(async () => {
      const manual = items.filter(KirokuEngine.isManualTitleItem);
      await startCatalogLinkingForList(manual,true,{ignoreSkipFlag:true});
      await openSingleItemMatchPickerModal(manual[0]);
    });
    assert.deepEqual(await page.evaluate(()=>window.lookups),[]);
    assert.deepEqual(await details(),original);

    await press('#tpEditManual');
    await page.fill('#inputTitle','Летняя история · моё издание');
    await page.fill('#inputDescription','Собственное описание');
    await page.fill('#inputAuthor','Автор');
    await page.fill('#inputVols','4');
    await page.fill('#inputEps','31');
    await page.fill('#inputPoster','https://example.invalid/my-cover.jpg');
    await press('#manualExtraFields summary');
    await page.selectOption('#inputFormat','MANGA');
    await page.fill('#inputReleaseEnd','2025');
    await press('#saveItemBtn');
    await page.locator('#addModal').waitFor({state:'hidden'});
    await reload();
    await page.locator('#tpEditManual').waitFor();
    const saved = await details();
    assert.deepEqual([saved.title,saved.description,saved.author,saved.vols,saved.eps,saved.poster,saved.format,saved.endYear],
      ['Летняя история · моё издание','Собственное описание','Автор',4,31,'https://example.invalid/my-cover.jpg','MANGA','2025']);
    for (const key of ['id','status','fav','watchedEps','rating','addedAt']) assert.equal(saved[key],original[key],key);
    await press('#tpEditManual');
    await press('#clearPoster');
    await page.fill('#inputDescription','');
    await press('#saveItemBtn');
    await page.locator('#addModal').waitFor({state:'hidden'});
    await reload();
    assert.ok(!(await details()).poster && !(await details()).description);
    console.log('Ручные поля, очистка обложки и отсутствие автопоиска',width);

    // У старой привязанной записи остался первоначальный источник. Возвращаем
    // только её, сохраняя номер, даты, личные данные и соседнюю запись.
    const linked = await page.evaluate(async () => {
      const it = fix({id:28, _docId:'local_user_28', title:'Тихий берег', category:'Манга',
        isManual:false, cardSource:'Вручную', aniId:701, mal:702, bindingUpdatedAt:1700000000000,
        year:'2022', eps:35, watchedEps:13, status:'Пересматриваю', fav:true, rating:'8',
        criteria:{art:9}, myNote:'Прочитать дальше', lists:['На лето'], rewatchCount:2,
        addedAt:1600000000000, completedAt:1650000000000, lastCompletedAt:1660000000000});
      items.push(it);
      refresh();
      await flushLocalItemsNow();
      return it;
    });
    const readLinked = () => page.evaluate(()=>items.find(it=>it.id===28));
    const count = await page.evaluate(()=>items.length);
    await fakeCatalog();
    await page.evaluate(()=>openFullTitlePage(items.find(it=>it.id===28)));
    assert.equal(await page.locator('#tpBindToBaseBtn,#tpEditManual').count(),0);
    await press('#tpRestoreManual');
    await press('#dlgCancel');
    assert.deepEqual(await readLinked(),linked);
    await press('#tpRestoreManual');
    await press('#dlgOk');
    await page.locator('#tpEditManual').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.lookups),[]);
    await reload();
    await page.locator('#tpEditManual').waitFor();
    assert.equal(await page.locator('#tpBindToBaseBtn,#tpRestoreManual').count(),0);
    const returned = await readLinked();
    for (const field of ['id','_docId','title','eps','watchedEps','rating','criteria','fav','status','myNote',
      'lists','rewatchCount','addedAt','completedAt','lastCompletedAt']) {
      assert.deepEqual(returned[field],linked[field],field);
    }
    assert.ok(!returned.mal && !returned.aniId && returned.isManual && returned.manualOnly);
    assert.equal(await page.evaluate(()=>items.length),count);
    const expected = ['Бумажный город',saved.title,returned.title];
    assert.deepEqual(await manualList(),expected);
    console.log('Отмена и возврат старой ручной записи без удаления и потери истории',width);

    // Привязка для импорта по-прежнему работает, в том числе просмотр кандидата.
    await fakeCatalog();
    await page.evaluate(()=>openFullTitlePage(items.find(i=>i.id===23)));
    await press('#tpBindToBaseBtn');
    await press('.cand-preview-poster-btn');
    await page.waitForFunction(()=>history.state.titleKey==='preview:666');
    assert.equal(await page.locator('.tp-act-row .qa-trigger').count(),0);
    if (mobile) await page.locator('#titlePageView').getByRole('button',{name:'← Назад',exact:true}).tap();
    else await page.goBack();
    await press('#tpBindToBaseBtn');
    await press('.cand-row-actions button:last-child');
    await page.waitForFunction(()=>items.some(i=>i.id===23 && !i.isManual && i.aniId===666));
    assert.equal(await page.locator('#tpEditManual,#tpRestoreManual').count(),0);
    await press('#tpEditRating');
    for (const id of ['inputTitle','inputCategory','inputPoster','inputAuthor','inputDescription','inputYear']) {
      assert.equal(await page.isVisible('#'+id),false,id);
    }
    await page.fill('#inputRating','8');
    await press('#saveItemBtn');
    await page.locator('#addModal').waitFor({state:'hidden'});
    await reload();
    assert.deepEqual(await manualList(),expected);
    const imported = await page.evaluate(()=>items.find(i=>i.id===23));
    assert.deepEqual([imported.status,imported.watchedEps,imported.fav,imported.rating,imported.mal],[status,5,true,'8',555]);
    await page.evaluate(() => openFullTitlePage(items.find(i=>i.title === 'Запасной каталог')));
    assert.equal(await page.locator('#tpEditManual,#tpRestoreManual').count(),0);
    await page.locator('#tpEditRating').waitFor();
    await manualList();
    await press('#itemsGrid [data-id="21"] h3');
    assert.equal(await page.locator('#titlePageView .tp-id-chip').count(),0);
    await press('#tpEditManual');
    assert.equal(await page.inputValue('#inputTitle'),'Бумажный город');
    await page.selectOption('#inputCategory','Фильм');
    await press('#saveItemBtn');
    await page.locator('#addModal').waitFor({state:'hidden'});
    await reload();
    await page.locator('#tpEditManual').waitFor();
    assert.equal(await page.locator('#titlePageView .tp-id-chip').count(),0);
    assert.deepEqual(await manualList(),expected);
    const film = await page.evaluate(() => items.find(i=>i.id===21));
    assert.deepEqual([film.category,film.watchedEps,film.fav,film.unconfirmedCatalogIds],
      ['Фильм',5,true,{aniId:45,mal:55}]);

    // Удаление в соседней вкладке не восстанавливает запись молча. При
    // повторном входе доступны отмена выбора и явное восстановление.
    await page.evaluate(() => {
      const base = {id:24,title:'Осень',category:'Манга',status:'Смотрю/Читаю',rating:'6',watchedEps:7};
      const result = mergeTabRows(user.uid, new Map([['24',base]]),[{...base,rating:'9'}],[]);
      if (result.length) throw Error('Запись вернулась без согласия');
      setSync();
    });
    await press('#reviewSyncVersions');
    assert.ok(await page.isDisabled('#dlgOk'));
    await press('#dlgCancel');
    await reload();
    await press('#reviewSyncVersions');
    await page.selectOption('#dlgBody select','restore');
    await press('#dlgOk');
    await page.locator('#reviewSyncVersions').waitFor({state:'detached'});
    await reload();
    assert.deepEqual(await page.evaluate(()=>items.filter(i=>i.id===24).map(i=>[i.title,i.watchedEps,i.rating])),
      [['Осень',7,'9']]);
    // В старой версии браузер мог сохранить карточку до перезагрузки,
    // но оставить в списке сравнения уже применённую команду.
    await page.evaluate(() => {
      const item = items.find(it => it.id === 24);
      saveSyncReviews(user.uid,[{reason:'deleted',item:{...item,rating:'6'}}]);
      setSync();
    });
    await press('#reviewSyncVersions');
    assert.ok((await page.innerText('#dlgText')).includes('уже вернулась'));
    assert.deepEqual(await page.locator('#dlgBody option').evaluateAll(opts => opts.map(opt=>opt.value)),['','dismiss']);
    await page.selectOption('#dlgBody select','dismiss');
    await press('#dlgOk');
    await page.locator('#reviewSyncVersions').waitFor({state:'detached'});
    await reload();
    assert.deepEqual(await page.evaluate(()=>items.filter(i=>i.title==='Осень').map(i=>[i.id,i.rating])),[[24,'9']]);
    // В ранних версиях у манги могли остаться только ID от просмотра, а у
    // переименованной записи ручная отметка могла уцелеть лишь в копии.
    const records = () => page.evaluate(()=>items.filter(i=>[71,72,73,74].includes(i.id)).sort((a,b)=>a.id-b.id));
    await page.evaluate(async () => {
      const base = {category:'Манга',status:'Смотрю/Читаю',eps:31,watchedEps:8,rating:'9',fav:true,
        addedAt:1666000000000,completedAt:1677000000000,rewatchCount:2};
      items.push(...[
        {id:71,title:'Город на закате',aniId:901,mal:902,isManual:true},
        {id:72,title:'Путешествие',aniId:903,extSrc:'AniList'},
        {id:73,title:'Путешествие',aniId:904,cardSource:'AniList'},
        {id:74,title:'После дождя',cardSource:'MangaDex',mdId:'wrong'}
      ].map(it=>fix({...base,...it})));
      const old = {...base,id:74,title:'Старая рукопись',isManual:true};
      await idbVault.set('weeklyAutoBackups_'+user.uid,[{id:'prev',ts:Date.now(),count:1,
        json:JSON.stringify({version:4,items:[old]})}]);
      refresh();
      await flushLocalItemsNow();
    });
    await fakeCatalog();
    await page.evaluate(()=>openFullTitlePage(items.find(i=>i.id===71)));
    await page.locator('#tpRestoreManual').waitFor();
    await manualList();
    const before = await records();
    await press('#accBtn');
    await press('#accDataBtn');
    await press('#reviewOriginsBtn');
    const list = page.locator('#originResults');
    await list.waitFor();
    assert.ok(await list.evaluate(e=>e.scrollWidth<=e.clientWidth));
    const search = page.locator('#dlgBody input[type=search]');
    await page.selectOption('#dlgBody select[aria-label="Тип тайтла"]','Манга');
    await search.fill('Старая рукопись');
    assert.match(await list.innerText(),/После дождя/);
    await search.fill('Путешествие');
    assert.equal(await list.locator('b').count(),2);
    assert.equal(await list.locator('button').count(),1);
    // Читаем загруженный файл только для сравнения. Старые названия и
    // прогресс из него не должны перезаписать текущую коллекцию.
    const old = {id:72,category:'Манга',title:'Прежнее название',isManual:true,watchedEps:1,addedAt:1666000000000};
    await page.setInputFiles('#dlgBody input[type=file]',{name:'old.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({version:4,items:[old]}))});
    await list.getByText(/Прежнее название/).waitFor();
    await page.selectOption('#dlgBody select[aria-label="Источник карточки"]','linked');
    assert.equal(await list.locator('b').count(),1);
    await press('#originResults button');
    await press('#dlgCancel');
    await list.waitFor();
    assert.deepEqual(await records(),before);
    assert.deepEqual(await page.evaluate(()=>window.lookups),[]);
    await press('#originResults button');
    await press('#dlgOk');
    await page.locator('#tpEditManual').waitFor();
    await reload();
    await page.locator('#tpEditManual').waitFor();
    const after = await records();
    assert.equal(after.length,before.length);
    assert.ok(after[1].manualOnly && after[1].isManual && !after[1].aniId);
    for (const key of ['id','title','eps','watchedEps','rating','fav','status','addedAt','completedAt','rewatchCount']) {
      assert.equal(after[1][key],before[1][key],key);
    }
    for (const n of [0,2,3]) assert.deepEqual(after[n],before[n]);
    assert.ok((await manualList()).includes('Путешествие'));
    console.log('Поиск прежних ручных карточек, сверка с бэкапом и возврат только по подтверждению',width);
    assert.deepEqual(errors,[]);
    console.log('Редактирование, подтверждённая привязка и личная оценка без правки каталога',width);
    await context.close();
  }
} finally { await browser.close(); }
