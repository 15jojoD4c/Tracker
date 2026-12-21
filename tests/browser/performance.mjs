import assert from 'node:assert/strict';
import { launch, openTracker } from './page.mjs';

const browser = await launch();
try {
  const { page, errors } = await openTracker(await browser.newContext(), { width: 1366 });
  const result = await page.evaluate(async () => {
    items = Array.from({length:3000}, (_, n) => fix({
      id: n + 1, title: 'История ' + (n + 1), titleEn: 'Story ' + (n + 1), year: 2000 + n%25,
      category: 'Сериал', status: n%2 ? 'В планах' : 'Смотрю/Читаю', eps: 24,
      watchedEps: n%2 ? 0 : 4, tags: ['Драма'], updatedAt: 1600000000000 + n
    }));
    const measure = fn => {
      const t = performance.now();
      fn();
      return Math.round(performance.now()-t);
    };
    const times = { initial: measure(() => refresh()), empty:[], filter:[], clear:[], deep:[], retained:[], save:[] };
    for (let n=0; n<3; n++) {
      $('searchInput').value = 'нет такого названия' + n;
      times.empty.push(measure(() => render()));
      if (lastList.length) throw Error('Запрос должен вернуть пустой список');
      $('searchInput').value = '';
      $('statusFilter').value = 'В планах';
      times.filter.push(measure(() => render()));
      if (lastList.length !== 1500) throw Error('Ошибка фильтра');
      $('statusFilter').value = 'Все';
      times.clear.push(measure(() => render()));
    }
    times.typing = measure(() => {
      for (const q of ['ист', 'история 29', 'история 2999']) {
        $('searchInput').value = q;
        render();
      }
    });
    if (lastList.length !== 1 || lastList[0].id !== 2999) throw Error('Ошибка поиска');
    $('searchInput').value = '';
    render();
    for (let i=0; i<8; i++) render(true);
    const card = grid.children[320];
    card.focus();
    const scroll = window.scrollY;
    for (let i=0; i<3; i++) {
      const prior = new Set(grid.children);
      items[2700].watchedEps++;
      times.deep.push(measure(() => refresh({itemId:items[2700].id})));
      times.retained.push([...grid.children].filter(x=>prior.has(x)).length);
    }
    times.focus = document.activeElement === card;
    times.scrollDelta = window.scrollY - scroll;
    times.count = grid.children.length;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    for (let i=0; i<3; i++) {
      items[1].rating = i + 1;
      const t = performance.now();
      const saved = await flushLocalItemsNow();
      if (!saved) throw Error('Не удалось записать коллекцию');
      times.save.push(Math.round(performance.now()-t));
    }
    const restored = await loadLocalItemsAsync('local_user', {});
    if (restored.length !== 3000 || Number(restored.find(it=>it.id===2).rating)!==3) throw Error('Ошибка чтения');
    const moving = grid.children[200];
    moving.focus({preventScroll:true});
    moving._item.pin = true;
    refresh({itemId:moving._item.id});
    times.reordered = grid.firstElementChild === moving && document.activeElement === moving;
    return times;
  });
  console.log(JSON.stringify(result));
  assert.deepEqual(errors, []);
  assert.equal(result.count, 540);
  assert.equal(result.focus, true);
  assert.deepEqual(result.retained,[540,540,540]);
  assert.equal(result.reordered, true);
  assert.ok(Math.abs(result.scrollDelta) < 2);
} finally { await browser.close(); }
