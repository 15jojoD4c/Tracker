import assert from 'node:assert/strict';
import { launch, openTracker } from './page.mjs';

const browser = await launch();
try {
  for (const action of ['quick', 'closing', 'deferred']) {
    const context = await browser.newContext();
    const a = await openTracker(context);
    assert.ok(await a.page.evaluate(async () => {
      items = [fix({id:1, title:'Фильм', category:'Фильм', status:'В планах'})];
      return flushLocalItemsNow();
    }));
    const b = await openTracker(context);
    await b.page.evaluate(() => openAdd(null));
    assert.ok(await a.page.evaluate(async () => {
      // Создаём настоящую нехватку места в отдельном профиле Chromium.
      for (const size of [500000, 100000, 10000, 1000]) {
        for (let i = 0; i < 30; i++) {
          try { localStorage.setItem('test_' + size + '_' + i, 'a'.repeat(size)); }
          catch (e) { if (e.name !== 'QuotaExceededError') throw e; break; }
        }
      }
      items.push(fix({id:2, title:'Второй', category:'Фильм', status:'В планах', description:'а'.repeat(14000)}));
      return flushLocalItemsNow();
    }));
    await b.page.evaluate(async action => {
      const newer = await idbVault.get('items_local_user_meta');
      if (newer.updatedAt <= tabCollection.stamp || readLocalCollectionMeta(user.uid).updatedAt !== tabCollection.stamp) {
        throw Error('Для проверки нужна свежая версия только в IndexedDB');
      }
      closeAll();
      if (action === 'quick') {
        await quickAdd({title:'Книга', category:'Манга', src:'Комиксы', subKind:'Комикс', desc:'б'.repeat(14000)});
      } else {
        items.push(fix({id:3, title:'Книга', category:'Манга', status:'В планах'}));
        if (action === 'deferred') return saveLocalItems();
        if (!await flushLocalItemsNow(false, true)) throw Error('Сохранение не подтверждено');
      }
    }, action);
    await b.page.reload();
    const fresh = await openTracker(context);
    assert.deepEqual(await fresh.page.evaluate(() => items.map(it => it.title).sort()), ['Второй','Книга','Фильм']);
    assert.deepEqual(await fresh.page.evaluate(() => idbVault.localExitKeys()), []);
    assert.deepEqual([...a.errors,...b.errors,...fresh.errors], []);
    await context.close();
  }
  console.log('Две вкладки, заполненный localStorage и немедленная перезагрузка');

  {
    const profile = await browser.newContext();
    const first = await openTracker(profile);
    assert.ok(await first.page.evaluate(async () => {
      items = [1,2,3,4,5,6].map(id => fix({id, title:'Манга ' + id, category:'Манга',
        status:'Смотрю/Читаю', watchedEps:7, eps:40, rating:'6', fav:true, addedAt:1600000000000}));
      return flushLocalItemsNow();
    }));
    const second = await openTracker(profile);
    await first.page.evaluate(() => {
      for (const it of items) startLocalProgressDraft(it).save(10);
      // Позднее подтверждение старой записи не должно убрать новый черновик.
      const old = startLocalProgressDraft(items[0]);
      old.save(11);
      startLocalProgressDraft(items[0]).save(12);
      forgetLocalProgress(old);
    });
    assert.ok(await second.page.evaluate(async () => {
      const row = id => items.find(it => it.id === id);
      row(1).rating = '9';
      row(1).myNote = 'Свежая заметка';
      KirokuEngine.setWatchedEps(row(2), 15);
      row(3).bindingUpdatedAt = Date.now();
      row(4).status = 'Отложено';
      row(5).progressUpdatedAt = Date.now();
      items = items.filter(it => it.id !== 6);
      return flushLocalItemsNow();
    }));
    await first.page.reload();
    await first.page.waitForFunction(()=>window.startApp && loaded && user?.isLocal);
    assert.deepEqual(await first.page.evaluate(() => {
      const it = items.find(it => it.id === 1);
      return [items.map(i=>[i.id,i.watchedEps]).sort(), it.rating, it.myNote, it.fav, localProgressKeys()];
    }), [[[1,12],[2,15],[3,7],[4,7],[5,7]], '9', 'Свежая заметка', true, []]);
    // После очистки локальной коллекции в другой вкладке совпадения ID недостаточно.
    await first.page.evaluate(()=>startLocalProgressDraft(items.find(i=>i.id===1)).save(22));
    await second.page.evaluate(()=>localStorage.setItem('cacheEpoch_local_user','new'));
    await first.page.reload();
    await first.page.waitForFunction(()=>window.startApp && loaded && user?.isLocal);
    assert.deepEqual(await first.page.evaluate(()=>[items.find(i=>i.id===1).watchedEps,localProgressKeys()]),[12,[]]);
    assert.deepEqual([...first.errors,...second.errors], []);
    await profile.close();
    console.log('После перезагрузки учтены правки, привязка и удаление из другой вкладки');
  }

  const context = await browser.newContext();
  const a = await openTracker(context);
  const b = await openTracker(context);
  const key = 'pendingCloudDeletes_test-uid';
  for (const tab of [a, b]) await tab.page.evaluate(key => {
    const write = Storage.prototype.setItem;
    window.restoreQueueWrites = () => { Storage.prototype.setItem = write; };
    Storage.prototype.setItem = function(k, v) {
      if (k === key || k === key + '_meta') throw new DOMException('Нет места','QuotaExceededError');
      return write.call(this, k, v);
    };
    getPendingDeletes('test-uid');
    rememberCollectionBasis('test-uid', [{id:1,rating:'5'},{id:2,rating:'6'},{id:3,rating:'7'}], {});
  }, key);
  for (const [tab, id] of [[a,1],[b,2]]) {
    await tab.page.evaluate(id => addPendingDeletes(['test-uid_' + id], 'test-uid'), id);
    await tab.page.waitForFunction(async ({key,id}) =>
      (await idbVault.get(key))?.includes('test-uid_' + id), {key,id});
  }
  assert.deepEqual(await b.page.evaluate(key => idbVault.get(key), key), ['test-uid_1','test-uid_2']);
  // Вкладка A не видела второе удаление. Подтверждение первого не должно
  // очистить всю очередь. Новое действие B не должно вернуть первый номер.
  await a.page.evaluate(() => removePendingDeletes(['test-uid_1'], 'test-uid'));
  await a.page.waitForFunction(async key =>
    JSON.stringify(await idbVault.get(key)) === '["test-uid_2"]', key);
  await b.page.evaluate(() => {
    // Место освободилось. Устаревший быстрый кэш не должен вернуть подтверждённое удаление.
    window.restoreQueueWrites();
    addPendingDeletes(['test-uid_3'], 'test-uid', true);
  });
  await b.page.waitForFunction(async key => (await idbVault.get(key))?.includes('test-uid_3'), key);
  await a.page.close();
  await b.page.close();
  const fresh = await openTracker(context);
  const restored = await fresh.page.evaluate(async () => {
    const previous = user;
    try {
      user = {uid:'test-uid'};
      await hydratePendingDeletesFromIdb('test-uid');
      const changed = id => Boolean(changedSincePendingDelete('test-uid',{id,rating:'9'}));
      return {all:getPendingDeletes('test-uid'), titles:pendingTitleDeletes('test-uid'),
        changed:[1,2,3].filter(changed)};
    } finally { user = previous; }
  });
  assert.deepEqual(restored.all.sort(), ['test-uid_2','test-uid_3']);
  assert.deepEqual(restored.titles, ['test-uid_2']);
  assert.deepEqual(restored.changed, [2]);
  assert.deepEqual([...a.errors,...b.errors,...fresh.errors], []);
  console.log('Две вкладки сохраняют очередь удалений и учитывают подтверждения');

  const result = await fresh.page.evaluate(() => {
    const character = id => ({ name:'Anna', enName:'Anna', aniCharId:id, sourceTitle:'История ' + id });
    const toggle = id => {
      openCharacterPopup(character(id));
      const button = $('favCharToggleBtn');
      const label = button.textContent;
      button.click();
      closeAll(true);
      return label;
    };
    toggle(1);
    const secondLabel = toggle(2);
    const ids = () => prof.favChars.map(ch => ch.aniCharId);
    const both = ids();
    toggle(1);
    return { secondLabel, both, after:ids() };
  });
  assert.match(result.secondLabel, /Добавить/);
  assert.deepEqual(result.both, [2,1]);
  assert.deepEqual(result.after, [2]);
  assert.deepEqual(fresh.errors, []);
  console.log('Одинаковые имена в избранном не мешают добавлению и удалению');
} finally { await browser.close(); }
