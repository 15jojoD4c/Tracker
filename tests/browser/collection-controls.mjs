import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, openTracker } from './page.mjs';

const ready = page => page.waitForFunction(() => window.startApp && loaded && user?.isLocal);
async function reload(page) {
  await page.reload();
  await ready(page);
}
async function checkCollection(browser) {
  const context = await browser.newContext();
  const {page,errors} = await openTracker(context, {width:1366});
  await page.evaluate(async () => {
    items = ['Луна','Море','Река','Степь','Город'].map((title,i) => fix({
      id:i+1, title, category:'Сериал', status:i === 4 ? 'Смотрю/Читаю' : 'Просмотрено/Прочитано',
      rating:[8,4,0,9,6][i], extRating:[4,8,0,6,9][i],
      eps:40, watchedEps:3, addedAt:1600000000000 + i, updatedAt:1700000000000 + i,
      completedAt:[1620000000000,1630000000000,1620000000000,0,0][i],
      tags:[['Драма','Спорт'], ['Спорт'], ['Драма','Спорт','Боевик'], ['Драма'], ['Драма','Спорт','Ужасы']][i]
    }));
    refresh();
    await flushLocalItemsNow();
  });
  const sort = page.locator('#sortSelect');
  const direction = name => page.getByRole('radio',{name, exact:true});
  const currentSort = () => page.evaluate(() => readCollectionSort());
  const more = () => page.click('#colMoreBtn');
  const status = name => page.click('#sideStatuses [data-status="' + name + '"]');
  const ids = () => page.evaluate(() => [...grid.children].map(c=>+c.dataset.id));
  const dates = () => page.evaluate(() => items.map(i=>[i.id,i.addedAt,i.completedAt]));
  const before = await dates();
  await more();
  assert.deepEqual(await sort.locator('option:enabled').allTextContents(),
    ['Последнее действие','Дата добавления','Алфавит','Моя оценка','Внешняя оценка','Год выхода']);
  assert.ok(await sort.locator('[value=completed]').isDisabled());
  for (const [criterion, descending, ascending] of [
    ['rating',[4,1,5,2,3],[2,5,1,4,3]],
    ['ext',[5,2,4,1,3],[1,4,2,5,3]]
  ]) {
    await sort.selectOption(criterion);
    assert.deepEqual(await ids(),descending);
    await direction('По убыванию').press('ArrowRight');
    assert.ok(await direction('По возрастанию').isChecked());
    assert.deepEqual(await ids(),ascending);
  }
  await sort.selectOption('title');
  assert.ok(await direction('А–Я').isChecked());
  assert.deepEqual(await ids(),[5,1,2,3,4]);
  await direction('Я–А').check();
  assert.deepEqual(await ids(),[4,3,2,1,5]);
  await reload(page);
  assert.equal(await currentSort(),'titleDesc');
  assert.deepEqual(await ids(),[4,3,2,1,5]);
  await more();
  await sort.selectOption('added');
  assert.ok(await direction('Сначала новые').isChecked());
  await direction('Сначала старые').check();
  assert.deepEqual(await ids(),[1,2,3,4,5]);
  await more();
  await status('Просмотрено/Прочитано');
  await more();
  await sort.selectOption('completed');
  assert.deepEqual(await ids(),[2,1,3,4]);
  await direction('Сначала старые').check();
  assert.deepEqual(await ids(),[1,3,2,4]);
  await direction('Сначала новые').check();
  await more();
  assert.deepEqual(await ids(),[2,1,3,4]);
  await page.click('#selBtn');
  await page.click('.card[data-id="3"]');
  await page.click('.card[data-id="4"]');
  await page.click('#selList');
  await page.fill('#dlgBody input','На выходные');
  await page.click('#dlgOk');
  await page.waitForFunction(()=>items.filter(i=>i.lists?.includes('На выходные')).length===2 && !hasPendingLocalItemsSave());
  assert.deepEqual(await ids(),[2,1,3,4]);
  assert.deepEqual(await dates(),before);
  await reload(page);
  assert.equal(await currentSort(),'addedAsc');
  await status('Просмотрено/Прочитано');
  assert.equal(await currentSort(),'completedDesc');
  assert.deepEqual(await ids(),[2,1,3,4]);
  await page.click('#accBtn');
  await page.click('#logoutBtn');
  await page.getByRole('button',{name:'Выйти к экрану входа'}).click();
  await page.click('#localModeBtn');
  await ready(page);
  await status('Все');
  assert.equal(await currentSort(),'addedAsc');
  await status('Просмотрено/Прочитано');
  assert.equal(await currentSort(),'completedDesc');
  await status('Все');
  console.log('Даты, массовое добавление, перезагрузка и повторный вход');

  await more();
  await page.click('#collectionGenres summary');
  const genre = name => page.locator('#tagFilter [data-genre="'+name+'"]');
  await genre('драма').click();
  await genre('спорт').click();
  assert.deepEqual(await ids(),[1,3,5]);
  for (const name of ['боевик','ужасы']) {
    await genre(name).click();
    await genre(name).click();
    assert.equal(await genre(name).getAttribute('data-mode'),'-1');
  }
  assert.deepEqual(await ids(),[1]);
  await genre('ужасы').click();
  assert.deepEqual(await ids(),[1,5]);
  await more();
  await page.locator('#itemsGrid .card').first().press('Enter');
  await page.locator('#titlePageView').waitFor();
  await page.goBack();
  await page.locator('#titlePageView').waitFor({state:'hidden'});
  assert.deepEqual(await ids(),[1,5]);
  await page.locator('#chips [data-filter-key=tag]').filter({hasText:'Боевик'}).click();
  assert.deepEqual(await ids(),[1,3,5]);
  await page.click('#chips .col-chip-reset-all');
  assert.deepEqual(await ids(),[1,2,3,4,5]);
  console.log('Совместная фильтрация, возврат из карточки, снятие одного жанра и сброс');

  await page.locator('.card[data-id="1"]').press('Enter');
  await page.locator('#titlePageView').waitFor();
  assert.equal(await page.locator('#titlePageView button').filter({hasText:'Удалить из коллекции'}).count(),0);
  for (const answer of ['dlgCancel','dlgOk']) {
    await page.locator('#titlePageView .qa-trigger').scrollIntoViewIfNeeded();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.click('#titlePageView .qa-trigger');
    await page.locator('#qaFloatMenu button').filter({hasText:'Удалить из коллекции'}).click();
    await page.click('#'+answer);
    assert.equal(await page.evaluate(()=>items.some(it=>it.id===1)),answer==='dlgCancel');
  }
  await reload(page);
  assert.equal(await page.evaluate(()=>items.some(it=>it.id===1)),false);
  assert.deepEqual(errors,[]);
  console.log('Удаление из меню статуса с отменой и подтверждением');
  await context.close();
}

async function checkProgress(browser, touch) {
  const context = await browser.newContext({hasTouch:touch});
  const {page,errors} = await openTracker(context,{width:touch ? 390 : 1366});
  // Считаем вызовы на входе в штатную очередь. Запись в локальную базу остаётся настоящей.
  const source = readFileSync('app_cloud.js','utf8');
  const signature = 'const cloudSave = (it, { flushLocal = false } = {}) => {';
  await page.route('**/app_cloud.js*', route => route.fulfill({ contentType:'text/javascript',
    body:source.replace(signature,signature + ' (window.saves ||= []).push(it.watchedEps);') }));
  await reload(page);
  await page.evaluate(async touch=>{
    items = [fix({id:9, title:'Маяк', category:touch ? 'Манга':'Сериал', status:'Пересматриваю',
      watchedEps:5, eps:30, addedAt:1600000000000, completedAt:1650000000000})];
    refresh();
    await flushLocalItemsNow();
  },touch);
  if (touch) {
    await page.setViewportSize({width:360,height:844});
    await page.tap('#colMoreBtn');
    await page.tap('#collectionGenres summary');
    assert.ok(await page.locator('#colMorePop').evaluate(el=>el.scrollWidth <= el.clientWidth));
    await page.keyboard.press('Escape');
    await page.setViewportSize({width:390,height:844});
  }
  const cdp = touch && await context.newCDPSession(page);
  const point = async locator => {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    return { x:box.x+box.width/2, y:box.y+box.height/2 };
  };
  const down = async locator => {
    const pos = await point(locator);
    if (touch) await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[pos]});
    else { await page.mouse.move(pos.x,pos.y); await page.mouse.down(); }
  };
  const up = async (cancel=false) => {
    if (touch) await cdp.send('Input.dispatchTouchEvent',{ type:cancel?'touchCancel':'touchEnd',touchPoints:[] });
    else {
      if (cancel) await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
      await page.mouse.up();
    }
  };
  const value = () => page.evaluate(()=>items[0].watchedEps);
  const saves = () => page.evaluate(()=>window.saves || []);
  const plus = page.locator('.card-ep-plus-btn');
  if (touch) {
    // Уведомление после первого касания может перекрыть кнопку у нижнего края.
    await plus.evaluate(el => el.scrollIntoView({block:'center', behavior:'instant'}));
    await plus.tap();
  } else await plus.click();
  assert.equal(await value(),6);
  assert.deepEqual(await saves(),[6]);
  await down(plus);
  await page.waitForFunction(()=>parseInt(document.querySelector('.card-ep-num').textContent)>=10);
  assert.deepEqual(await saves(),[6]);
  await up();
  const end = await value();
  assert.ok(end>=10);
  await page.waitForTimeout(300);
  assert.deepEqual(await saves(),[6,end]);
  assert.equal(await value(),end);
  await page.waitForFunction(()=>!hasPendingLocalItemsSave());
  assert.deepEqual(await page.evaluate(()=>localProgressKeys()),[]);
  assert.equal(await page.locator('#titlePageView').isVisible(),false);
  await reload(page);
  assert.equal(await value(),end);
  await page.locator('#itemsGrid .card').first().press('Enter');
  const buttons = page.locator('#titlePageView .ep-step-btn');
  const number = page.locator('#titlePageView .ep-val-btn');
  await number.waitFor();
  await down(buttons.first());
  await page.waitForFunction(end=>parseInt(document.querySelector('#titlePageView .ep-val-btn').textContent)<=end-3,end);
  await up(true);
  const cancelled = await value();
  assert.ok(cancelled<=end-3);
  await page.waitForTimeout(350);
  assert.equal(await value(),cancelled);
  assert.deepEqual(await saves(),[cancelled]);
  await number.click();
  const input = page.locator('.ep-inline-input');
  // Соседняя вкладка или облачная сверка заменяет список целиком.
  const receive = n => page.evaluate(n => {
    items = [{...items[0],watchedEps:n}];
    refresh();
  },n);
  await receive(15);
  await input.press('Tab');
  assert.equal(await value(),15);
  assert.deepEqual(await saves(),[cancelled]);
  await receive(16);
  assert.match(await number.textContent(),/^16 /);
  await number.click();
  assert.equal(await input.inputValue(),'16');
  await input.fill('9');
  await receive(20);
  await input.press('Enter');
  await page.locator('#dlgCancel').click();
  assert.equal(await value(),20);
  assert.deepEqual(await saves(),[cancelled]);
  await number.click();
  await input.fill('28');
  await input.press('Enter');
  await down(buttons.last());
  await page.waitForFunction(()=>document.querySelector('#titlePageView .ep-val-btn').textContent.startsWith('30 '));
  await up();
  assert.ok(await buttons.last().isDisabled());
  assert.deepEqual(await saves(),[cancelled,28,30]);
  await reload(page);
  assert.deepEqual(await page.evaluate(()=>[items[0].addedAt,items[0].completedAt,items[0].watchedEps]),
    [1600000000000,1650000000000,30]);
  if (!touch) {
    // Обновление вкладки во время удержания прерывает жест до pointerup.
    await buttons.first().waitFor();
    await down(buttons.first());
    await page.waitForFunction(()=>parseInt(document.querySelector('#titlePageView .ep-val-btn').textContent)<=27);
    await reload(page);
    await page.mouse.up();
    assert.ok(await value() <= 27);
  }

  // Вторая вкладка держит блокировку дольше, чем живёт страница.
  // Резервная запись IndexedDB при выходе также не успевает завершиться.
  const other = await openTracker(context);
  await other.page.evaluate(()=>new Promise(ready=>{
    navigator.locks.request('saveCollection_local_user',()=>new Promise(release=>{
      window.unlock = release;
      ready(true);
    }));
  }));
  await page.evaluate(()=>{
    const set = idbVault.set;
    idbVault.set = (key,...args)=>key.startsWith('localExit_') ? Promise.resolve(false) : set(key,...args);
  });
  // Короткое нажатие ещё в очереди, когда начинается следующее удержание.
  await buttons.first().evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  const before = await value();
  if (touch) await buttons.first().tap();
  else await buttons.first().click();
  const start = await value();
  assert.equal(start,before-1);
  await down(buttons.first());
  await page.waitForFunction(start=>parseInt(document.querySelector('#titlePageView .ep-val-btn').textContent)<=start-3,start);
  await page.reload({waitUntil:'domcontentloaded'});
  await other.page.evaluate(()=>window.unlock());
  await ready(page);
  await up();
  const restored = await value();
  assert.ok(restored <= start-3);
  assert.deepEqual(await page.evaluate(()=>localProgressKeys()),[]);
  await reload(page);
  assert.deepEqual(await page.evaluate(()=>[items[0].addedAt,items[0].completedAt,items[0].watchedEps]),
    [1600000000000,1650000000000,restored]);
  assert.deepEqual(other.errors,[]);
  assert.deepEqual(errors,[]);
  console.log(touch ? 'Сенсорный экран и главы' : 'Мышь и серии', '— повтор, отмена, ручной ввод и сохранение');
  await context.close();
}

const browser = await launch();
try {
  await checkProgress(browser,false);
  await checkProgress(browser,true);
  await checkCollection(browser);
} finally { await browser.close(); }
