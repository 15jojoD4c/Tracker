import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launch, openTracker } from './page.mjs';

const browser = await launch();
try {
  for (const root of ['.', 'dist']) {
    for (const prefix of ['/', '/Tracker/']) {
      const context = await browser.newContext();
      const { page, requests, errors } = await openTracker(context, { root, prefix });
      const scripts = await page.evaluate(() => [...document.scripts].filter(s => s.src && !s.type)
        .map(s => new URL(s.src).pathname));
      assert.equal(new Set(scripts).size, 8);
      for (const file of scripts) {
        assert.ok(file.startsWith(prefix));
        assert.deepEqual(requests.filter(path=>path.endsWith('/'+file.split('/').at(-1))), [file]);
      }
      assert.equal(requests.filter(path=>/\/(?:kiroku_engine|app(?:_\w+)?)(?:-[\w-]+)?\.js$/.test(path)).length, 8);
      assert.deepEqual(errors, []);
      await context.close();
    }
  }
  console.log('Загрузка восьми скриптов из корня и подпапки, исходники и сборка');

  const context = await browser.newContext({hasTouch:true});
  const { page, errors } = await openTracker(context);
  const key = value => page.keyboard.press(value);
  const active = () => page.evaluate(() => document.activeElement.id);
  const click = selector => page.locator(selector).click();
  for (const width of [320,360,460,461,768,769,1366]) {
    await page.setViewportSize({width,height:844});
    for (const [value,size] of [['150','sm'],['240','lg'],['190','md']]) {
      await page.selectOption('#gridSizes',value);
      const state = await page.evaluate(() => {
        const select = $('gridSizes'), add = $('openModalBtn');
        const box = select.getBoundingClientRect(), plus = add.getBoundingClientRect();
        const label = add.querySelector('.add-btn-lbl').getBoundingClientRect();
        return {
          size:document.documentElement.dataset.gridSize,
          aligned:box.height === plus.height && box.top === plus.top,
          fits:box.right < plus.left && plus.right < $('accBtn').getBoundingClientRect().left &&
            $('accBtn').getBoundingClientRect().right <= innerWidth,
          text:label.width > 0 && label.top >= plus.top && label.bottom <= plus.bottom
        };
      });
      assert.deepEqual(state,{size,aligned:true,fits:true,text:width>460},width+' '+value);
    }
  }
  await page.setViewportSize({width:390,height:844});
  console.log('Размер карточек и кнопка добавления на узких и широких экранах');
  await click('#openModalBtn');
  await page.locator('#saveItemBtn').focus();
  await key('Tab');
  assert.equal(await active(),'inputCategory');
  await key('Shift+Tab');
  assert.equal(await active(),'saveItemBtn');
  await page.evaluate(() => { void uiConfirm('Тестовое подтверждение', 'Да'); });
  await page.locator('#dlgModal').waitFor();
  assert.ok(await page.evaluate(() => $('addModal').inert && $('appScreen').inert));
  await page.locator('#dlgOk').focus();
  await key('Tab');
  assert.equal(await active(),'dlgCancel');
  await key('Escape');
  assert.equal(await active(),'saveItemBtn');
  assert.ok(await page.evaluate(() => !$('addModal').inert && $('appScreen').inert));
  await key('Escape');
  assert.equal(await active(),'openModalBtn');
  console.log('Клавиатура и возврат фокуса через два окна');

  await click('#openModalBtn');
  await page.addScriptTag({path:'node_modules/axe-core/axe.min.js'});
  // Дожидаемся окончания смены цветов, иначе axe измеряет промежуточный кадр.
  const changeTheme = theme => page.evaluate(async value => {
    document.documentElement.dataset.theme = value;
    await Promise.allSettled(document.getAnimations()
      .filter(anim=>anim instanceof CSSTransition).map(anim=>anim.finished));
  }, theme);
  for (const width of [360,390,768,1366]) {
    await page.setViewportSize({width,height:844});
    for (const theme of ['', 'white']) {
      await changeTheme(theme);
      const sizes = await page.locator('.stars button').evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect().toJSON()));
      const fields = await page.locator('#inputRating, #inputExtRating').evaluateAll(nodes=>nodes.map(el=>el.offsetWidth));
      assert.ok(fields.length===2 && fields.every(w=>w>=240), JSON.stringify(fields));
      assert.equal(sizes.length,10);
      assert.equal(sizes[0].top, sizes[9].top);
      for (const [i,box] of sizes.entries()) {
        assert.ok(box.width>=24 && box.height>=24 && box.left>=0 && box.right<=width, JSON.stringify(box));
        const prev = sizes[i-1];
        if (prev) assert.ok(box.top>=prev.bottom || box.left>=prev.right);
      }
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
        $('addModal').querySelector('.mc').scrollWidth <= $('addModal').querySelector('.mc').clientWidth));
      const violations = await page.evaluate(async () => (await axe.run($('addModal'), {
        runOnly:['select-name','color-contrast','target-size','aria-dialog-name','label']
      })).violations.map(v=>[v.id,v.nodes.map(n=>[n.target,n.failureSummary])]));
      assert.deepEqual(violations,[],width+' '+theme+' '+JSON.stringify(violations));
    }
  }
  await page.setViewportSize({width:390,height:844});
  for (let i=1;i<=10;i++) {
    await page.getByRole('button',{name:'Оценка '+i+' из 10',exact:true}).click();
    assert.equal(await page.inputValue('#inputRating'),String(i));
  }
  console.log('Обе темы, 360/390/768/1366, десять оценок и проверки axe');
  await page.selectOption('#inputCategory','Сериал');
  await page.fill('#inputEps','12');
  await page.fill('#inputTitle','Тестовая история');
  await page.check('#inputFavHeart');
  await click('#saveItemBtn');
  await page.waitForFunction(()=>items.length===1 && !hasPendingLocalItemsSave());
  const checkItem = async p => {
    await p.waitForFunction(()=>loaded && items.length===1);
    assert.deepEqual(await p.evaluate(()=>[items[0].title,!!items[0].fav,items[0].status,+items[0].rating]),
      ['Тестовая история',true,'В планах',10]);
  };
  await checkItem(page);
  await page.fill('#searchInput','несуществующее слово');
  await page.locator('#itemsGrid .col-empty-filtered').waitFor();
  await page.fill('#searchInput','история');
  await page.locator('#itemsGrid .card').waitFor();
  assert.equal(await page.locator('#itemsGrid img').first().getAttribute('alt'),'');
  assert.equal(await page.getByRole('button',{name:/Мои подборки/}).count(),1);
  const second = await openTracker(context);
  await checkItem(second.page);
  const download = page.waitForEvent('download');
  await click('#accBtn');
  await click('#accDataBtn');
  await click('#quickSnapshotBtn');
  const data = await readFile(await (await download).path());
  const backup = JSON.parse(data);
  assert.equal(backup.version,4);
  assert.equal(backup.items.length,1);
  await click('#closeDataModalBtn');
  const importJson = buffer => page.locator('#importFile').setInputFiles({name:'Tracker.json',mimeType:'application/json',buffer});
  await importJson(Buffer.from(JSON.stringify({version:4,items:[]})));
  await page.locator('#toasts').getByText(/Нет подходящих записей/).waitFor();
  await page.waitForFunction(()=>!importInProgress);
  assert.equal(await page.locator('#dlgModal').isVisible(),false);
  await checkItem(page);
  // Активный редактор откладывает получение обновления из другой вкладки.
  await page.bringToFront();
  await second.page.evaluate(async () => {
    items[0].rating = 5;
    items[0].updatedAt = Date.now();
    await flushLocalItemsNow();
  });
  await page.waitForFunction(()=>Number(items[0]?.rating)===5);
  await second.page.close();
  await importJson(data);
  await page.getByRole('button',{name:/Заменить всю коллекцию/}).click();
  await click('#dlgOk');
  await page.waitForFunction(()=>!importInProgress && +items[0]?.rating===10);
  await page.reload();
  await page.waitForFunction(()=>window.startApp);
  await checkItem(page);
  console.log('Сердечко и фильтры, пустой файл, две вкладки, экспорт и восстановление');
  await page.locator('#itemsGrid .card').first().press('Enter');
  const poster = page.locator('#titlePageView .tp-poster');
  await poster.waitFor();
  assert.equal(await poster.getAttribute('role'),'button');
  await page.addScriptTag({path:'node_modules/axe-core/axe.min.js'});
  await page.locator('#titlePageView .ep-tracker-title small').waitFor();
  for (const theme of ['', 'white']) {
    await changeTheme(theme);
    const contrast = await page.evaluate(async () => (await axe.run(
      document.querySelector('#titlePageView .ep-tracker-title'), {runOnly:['color-contrast']}
    )).violations.map(v=>v.nodes.map(n=>n.failureSummary)));
    assert.deepEqual(contrast,[]);
  }
  await poster.press('Enter');
  await page.locator('#posterLightboxModal.open').waitFor();
  await key('Escape');
  assert.equal(await poster.evaluate(el=>document.activeElement===el),true);
  await page.reload();
  await page.waitForFunction(()=>window.startApp);
  await checkItem(page);
  await click('#accBtn');
  await click('#logoutBtn');
  await page.getByRole('button',{name:'Выйти к экрану входа'}).click();
  await page.locator('#localModeBtn').waitFor();
  assert.equal(await page.locator('#botnav').isVisible(),false);
  await click('#localModeBtn');
  await checkItem(page);
  console.log('Просмотр постера с клавиатуры, выход и повторный вход');

  await page.evaluate(()=>document.querySelector('#mainTabs [data-v=catalog]').click());
  await page.setViewportSize({width:390,height:400});
  await click('#cgFltBtn');
  await page.locator('#cgFilterSheetHdr').waitFor();
  const gestures = await page.evaluate(()=>{
    const results=[];
    const body=$('cgFilterSheetBody');
    for (const [dx,dy,type,scroll] of [[170,99,'touchend',0],[0,99,'touchcancel',0],[0,100,'touchend',70],[2,99,'touchend',0]]) {
      setCgFiltersOpen(true);
      body.scrollTop=scroll;
      const target=scroll ? body : $('cgFilterSheetHdr');
      if (scroll && !body.scrollTop) throw Error('Нет прокрутки фильтров');
      for (const name of ['touchstart','touchmove',type]) {
        const t=new Touch({identifier:1,target,clientX:name==='touchstart'?0:dx,clientY:name==='touchstart'?0:dy});
        target.dispatchEvent(new TouchEvent(name,{touches:name===type?[]:[t],changedTouches:[t],bubbles:true,cancelable:true}));
      }
      results.push([$('cgFilters').classList.contains('fopen'),$('cgFilterSheet').style.transform]);
    }
    return results;
  });
  assert.deepEqual(gestures,[[true,''],[true,''],[true,''],[false,'']]);
  assert.deepEqual([...errors,...second.errors],[]);
  console.log('Жесты фильтров, отмена касания и прокрутка');
} finally { await browser.close(); }
