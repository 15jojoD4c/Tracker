import assert from 'node:assert/strict';
import { launch, openTracker } from './page.mjs';

const browser = await launch();
try {
  const { page, errors } = await openTracker(await browser.newContext(), {width:390});
  const reload = async () => {
    await page.reload();
    await page.waitForFunction(() => window.startApp && loaded && user?.isLocal);
  };
  const draft = async () => {
    await page.click('#openModalBtn');
    await page.locator('#inputTitle').waitFor();
  };
  await draft();
  await page.fill('#inputTitle', 'Проверка оценок');
  await page.click('#criteriaToggleBtn');
  for (let i = 0; i < 4; i++) await page.locator('#critStory').press('ArrowLeft');
  assert.equal(await page.inputValue('#inputRating'), '7');
  await reload();
  await draft();
  assert.ok(await page.isVisible('#criteriaSlidersGrid'));
  assert.deepEqual(await page.locator('#criteriaSlidersGrid input').evaluateAll(nodes =>
    nodes.map(n => +n.value)), [4,8,8,8]);
  assert.equal(await page.inputValue('#inputRating'), '7');
  await page.click('#criteriaToggleBtn');
  await reload();
  await draft();
  assert.ok(!await page.isVisible('#criteriaSlidersGrid'));
  assert.equal(await page.inputValue('#inputRating'), '7');
  await page.keyboard.press('Escape');
  console.log('Четыре оценки в черновике и возврат к обычной оценке после перезагрузки');

  const source = {version:4, items:[{
    id:111, title:'Новая история', category:'Сериал', tmdb:'tv/123',
    status:'В планах', myNote:'Пример', rating:'7'
  }]};
  await page.locator('#universalImportFile').setInputFiles({
    name:'Tracker.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(source))
  });
  const choose = page.locator('#importCategory');
  const confirm = page.locator('#importDetachCatalog');
  const ok = page.locator('#dlgOk');
  await choose.selectOption('Манга');
  assert.ok(await ok.isDisabled());
  assert.match(await page.locator('.import-preview-list').innerText(), /Манга/);
  const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme);
  for (const width of [360,390,768,1366]) {
    await page.setViewportSize({width,height:844});
    for (const theme of ['', 'white']) {
      const fits = await page.evaluate(theme => {
        document.documentElement.dataset.theme = theme;
        const dialog = $('dlgModal').querySelector('.mc');
        return dialog.scrollWidth <= dialog.clientWidth && dialog.offsetWidth <= innerWidth;
      }, theme);
      assert.ok(fits, width + ' ' + theme);
    }
  }
  // Перед применением восстанавливаем настройки исходного снимка.
  await page.evaluate(theme => { document.documentElement.dataset.theme = theme || ''; }, themeBefore);
  await page.setViewportSize({width:390,height:844});
  await confirm.check();
  await choose.selectOption('');
  assert.ok(!await confirm.isVisible());
  assert.match(await page.locator('.import-preview-list').innerText(), /Сериал/);
  await choose.selectOption('Манга');
  assert.ok(!await confirm.isChecked() && await ok.isDisabled());
  await confirm.check();
  await ok.click();
  await page.waitForFunction(() => !importInProgress && items.length === 1);
  await reload();
  assert.deepEqual(await page.evaluate(() => {
    const it = items[0];
    return [it.category, it.subKind, !!it.tmdb, it.myNote, +it.rating, it.needsReview];
  }), ['Манга','Манга',false,'Пример',7,true]);
  console.log('Подтверждение несовместимой привязки и совпадение категории после загрузки');

  for (const action of ['review', 'quick', 'editor']) {
    await page.evaluate(() => {
      items = [fix({id:88, title:'Сериал', category:'Сериал', status:'Пересматриваю',
        eps:12, dur:40, watchedEps:11, rewatchCount:0, needsReview:true, completedAt:1e12})];
      refresh();
    });
    if (action === 'editor') {
      await page.evaluate(() => openAdd(items[0]));
      await page.selectOption('#inputStatus', 'Просмотрено/Прочитано');
      await page.click('#saveItemBtn');
      await page.locator('#addModal').waitFor({state:'hidden'});
    } else {
      await page.evaluate(async action => {
        if (action === 'quick') {
          await quickAdd(items[0], 'Просмотрено/Прочитано');
        } else {
          reviewSelSet.add(items[0].id);
          renderReviewItemsTab();
          const choice = document.querySelector('#reviewItemsBox .review-actions select');
          choice.value = 'finishToday';
          await choice.onchange();
        }
      }, action);
    }
    await page.waitForFunction(() => !hasPendingLocalItemsSave());
    await reload();
    assert.deepEqual(await page.evaluate(() => [items[0].watchedEps, items[0].rewatchCount,
      KirokuEngine.computeMediaStats(items).watchedMinutes]), [12,1,960], action);
  }
  assert.deepEqual(errors, []);
  console.log('Завершение пересмотра в разборе, через быструю кнопку и редактор');
} finally { await browser.close(); }
