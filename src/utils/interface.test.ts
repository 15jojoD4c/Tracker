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

test('Стрелки каталога перелистывают по ширине экрана с переходом через край', () => {
  const code = read('app_catalog.js').match(/function moveCatalogSlide\([\s\S]*?\n}/)![0];
  const move = vm.runInNewContext(code + '\nmoveCatalogSlide');
  for (const width of [336,366,744,1024]) {
    const track = { clientWidth:width, children:[1,2,3], scrollLeft:0,
      scrollTo({left}: {left:number}) { this.scrollLeft=left; } };
    move(track,-1);
    assert.equal(track.scrollLeft,2*width);
    move(track,1);
    assert.equal(track.scrollLeft,0);
    move(track,1);
    assert.equal(track.scrollLeft,width);
  }
  assert.equal(html.split('id="cgMode"')[1].split('</select>')[0].match(/<option /g)?.length,12);
});

test('На странице тайтла остаётся полное время без пометки о просмотренном', async () => {
  const {createRequire} = await import('node:module');
  const engine = createRequire(import.meta.url)('../../kiroku_engine.js');
  const code = read('app.js').match(/const formatFullPageDuration = [\s\S]*?\n  };/)![0];
  const format = vm.runInNewContext(code + '\nformatFullPageDuration', {
    KirokuEngine:engine, metaFetchFinished:true, latestMediaMeta:null, num:(x:number)=>Number(x)||0
  });
  const item = {category:'Аниме',eps:170,dur:24,watchedEps:15,status:'Смотрю/Читаю'};
  assert.equal(format(item),'24 мин · 68 ч всего');
  assert.match(engine.formatOngoingDurationSummary(item).durationLabel,/просмотрено/);
  assert.doesNotMatch(format({...item,ongoing:true}),/просмотрено/);
  assert.equal(format({...item,eps:2}),'24 мин · 48 мин всего');
  assert.equal(item.watchedEps,15);
});

test('Стрелки профиля листают каждую ленту с учётом текущей ширины', () => {
  const code = read('app_catalog.js').match(/function addProfileStripControls\([\s\S]*?\n}/)![0];
  const add = vm.runInNewContext(code + '\naddProfileStripControls', {
    el: () => ({ setAttribute() {} })
  });
  const arrows: {onclick:()=>void}[] = [];
  const steps:number[] = [];
  const track = { clientWidth:360, scrollBy:({left}:{left:number}) => steps.push(left) };
  add({append:(button:typeof arrows[number])=>arrows.push(button)},track);
  arrows[1].onclick();
  track.clientWidth=1000;
  arrows[0].onclick();
  assert.deepEqual(steps,[306,-850]);
});

test('Сброс оформления требует подтверждения и сохраняет остальные настройки и черновики', async () => {
  const code = read('app.js').match(/\$\('accReset'\).onclick = async \(\) => \{[\s\S]*?\n};/)![0];
  const button = {} as {onclick:()=>Promise<void>};
  const previous = {name:'Тест',theme:'white',acc:3,cardView:'list',customColor:'#fff123',cardSize:240,
    customLists:['На выходные'],cover:'cover',cardStyle:'sharp'};
  const prof = {...previous};
  let confirm = false;
  const calls:string[] = [];
  vm.runInNewContext(code, {
    $:()=>button,prof,uiConfirm:async()=>confirm,toast:()=>{},
    profPaint:()=>calls.push('paint'),profSaveLocal:()=>calls.push('save'),uiSync:()=>calls.push('sync'),
    localStorage:{removeItem:()=>calls.push('remove')}
  });
  await button.onclick();
  assert.deepEqual(prof,previous);
  assert.deepEqual(calls,[]);
  confirm=true;
  await button.onclick();
  assert.deepEqual(prof,{...previous,theme:'',acc:0,cardView:'grid',customColor:'',cardSize:190});
  assert.deepEqual(calls,['paint','save','sync']);
});

test('Каждый акцент восстанавливается после обычного чтения настроек профиля', async () => {
  const {createRequire} = await import('node:module');
  const engine = createRequire(import.meta.url)('../../kiroku_engine.js');
  const source = read('app_modals.js');
  const colors = vm.runInNewContext(source.match(/const ACC = .*?;/)![0]+' ACC');
  const prof = {acc:0,customColor:''};
  const code = source.match(/function setAcc\([\s\S]*?\n}/)![0];
  const choose = vm.runInNewContext(code+'\nsetAcc',{
    ACC:colors,prof,localStorage:{setItem(){}},profSaveLocal(){},applyAccent(){},uiSync(){}
  });
  for (const k of [...colors.keys(),0]) {
    choose(k);
    const restored = engine.extractNormalizedProfileSettings({...prof});
    assert.equal(restored.customColor || colors[restored.acc][0], colors[k][0]);
  }
});
