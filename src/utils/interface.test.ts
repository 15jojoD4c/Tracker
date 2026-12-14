import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (file: string) => fs.readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const html = read('index.html');

test('Версия всех стилей и скриптов совпадает с APP_VER', () => {
  const version = html.match(/const APP_VER = "(\d+)"/)?.[1];
  assert.ok(version);
  const versions = [...html.matchAll(/\?v=(\d+)/g)];
  assert.equal(versions.length, 9);
  for (const match of versions) assert.equal(match[1], version);
});

test('Боковое меню обновляет шесть счётчиков и открывает соответствующие фильтры', () => {
  const make = () => ({
    dataset: {} as Record<string,string>, children: [] as any[], lastElementChild: null as any,
    append(child: any) { this.children.push(child); this.lastElementChild = child; },
    classList: { toggle(_key: string, value: boolean) { this.selected = value; }, selected: false }
  });
  const panel = make();
  const clicks: string[] = [];
  const source = read('app_collection.js').match(/function updateSideStatuses\([\s\S]*?\n}/)![0];
  const update = vm.runInNewContext(source + '\nupdateSideStatuses', {
    $: () => panel, el: make, applyMainTabView: (mode: string) => clicks.push(mode),
    document: {querySelector: (q: string) => ({click: () => clicks.push(q)})}
  });
  update({}, '');
  update({'В планах': 254}, 'В планах');
  assert.equal(panel.children.length, 6);
  for (const b of panel.children) {
    const st = b.dataset.status;
    assert.ok(html.includes('data-st="' + st + '"'));
    assert.equal(b.lastElementChild.textContent, st === 'В планах' ? '254' : '0');
    assert.equal(b.classList.selected, st === 'В планах');
    b.onclick();
    assert.deepEqual(clicks.splice(0), ['collection', '#hybStatusTabs [data-st="' + st + '"]']);
  }
});

test('Сводка коллекции доступна и открывается для привязки ручных записей', () => {
  const code = read('app.js').match(/function renderStatusAndCategoryBanner\([\s\S]*?\n}/)![0];
  const details = {hidden:false, open:false};
  const state = {manual:false, items:[] as object[]};
  const node = () => ({style:{}, append(){}, replaceChildren(){}});
  const render = vm.runInNewContext(code + '\nrenderStatusAndCategoryBanner', {
    $: (id:string) => id === 'selectionStats' ? details : id === 'statusSummaryBanner' ? node()
      : {value:id === 'listFilter' && state.manual ? 'manual' : 'Все', selectedOptions:[]},
    getVisibleItems:()=>state.items, SYSTEM_MANUAL_LIST_KEY:'manual', window:{},
    el:node, document:{createTextNode:node}, lastList:[]
  });
  render();
  assert.equal(details.hidden,true);
  state.items.push({});
  render();
  assert.equal(details.hidden,false);
  assert.equal(details.open,false);
  state.manual=true;
  render();
  assert.equal(details.open,true);
});
