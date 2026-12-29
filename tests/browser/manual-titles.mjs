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
      findCatalogMatchForItem = async () => ({confident:true, match, candidates:[match]});
      CharacterSeiyuuManager.render = async () => ({items:[], mediaMeta:{id:666,idMal:555,description:match.desc,volumes:4}});
      ruFull = async () => {};
    });
    await fakeCatalog();
    await press('#itemsGrid [data-id="' + original.id + '"] h3');
    for (const selector of ['.cand-preview-poster-btn','.cand-preview-title-btn','.cand-preview-eye-btn']) {
      await press('#tpBindToBaseBtn');
      await press(selector);
      await page.waitForFunction(() => history.state.titleKey === 'preview:666');
      assert.equal(await page.locator('.tp-act-row .qa-trigger').count(),0);
      assert.match(await page.locator('.tp-desc-body').innerText(),/Описание варианта/);
      if (mobile) await page.locator('#titlePageView').getByRole('button',{name:'← Назад',exact:true}).tap();
      else await page.goBack();
      await page.locator('#tpEditManual').waitFor();
      assert.deepEqual(await details(),original);
    }
    const choose = async () => {
      await press('#tpBindToBaseBtn');
      await press('.cand-row-actions button:last-child');
      await page.getByRole('button',{name:'Подтвердить привязку'}).waitFor();
    };
    await choose();
    await press('#dlgCancel');
    assert.deepEqual(await details(),original);
    await reload();
    await fakeCatalog();
    assert.deepEqual(await details(),original);
    console.log('Просмотр всех вариантов, возврат, отмена привязки и перезагрузка',width);

    await press('#tpEditManual');
    await page.fill('#inputTitle','Летняя история · моё издание');
    await page.fill('#inputDescription','Собственное описание');
    await page.fill('#inputAuthor','Автор');
    await page.fill('#inputVols','4');
    await press('#saveItemBtn');
    await page.locator('#addModal').waitFor({state:'hidden'});
    await reload();
    await fakeCatalog();
    const saved = await details();
    assert.deepEqual([saved.title,saved.description,saved.author,saved.vols],['Летняя история · моё издание','Собственное описание','Автор',4]);
    for (const key of ['id','status','fav','watchedEps','rating','addedAt']) assert.equal(saved[key],original[key],key);
    await choose();
    await press('#dlgOk');
    await page.waitForFunction(id => items.some(i=>i.id === id && !i.isManual && i.aniId === 666), original.id);
    await page.locator('#tpEditManual').waitFor({state:'detached'});
    await press('#tpEditRating');
    for (const id of ['inputTitle','inputCategory','inputPoster','inputAuthor','inputDescription','inputYear']) {
      assert.equal(await page.isVisible('#'+id),false,id);
    }
    await page.fill('#inputRating','8');
    await press('#saveItemBtn');
    await page.locator('#addModal').waitFor({state:'hidden'});
    await reload();
    assert.deepEqual(await manualList(),['Бумажный город']);
    const linked = await page.evaluate(id=>items.find(i=>i.id===id),original.id);
    assert.deepEqual([linked.status,linked.watchedEps,linked.fav,linked.rating,linked.mal],[status,3,true,'8',555]);
    await page.evaluate(() => openFullTitlePage(items.find(i=>i.title === 'Запасной каталог')));
    assert.equal(await page.locator('#tpEditManual').count(),0);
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
    assert.deepEqual(await manualList(),['Бумажный город']);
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
    assert.deepEqual(errors,[]);
    console.log('Редактирование, подтверждённая привязка и личная оценка без правки каталога',width);
    await context.close();
  }
} finally { await browser.close(); }
