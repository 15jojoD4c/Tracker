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
  assert.equal(versions.length, 10);
  for (const match of versions) assert.equal(match[1], version);
});

test('Боковое меню открывает все фильтры, включая «Все» и условную вкладку «Разобрать»', () => {
  const make = () => ({
    dataset: {} as Record<string,string>, children: [] as any[], lastElementChild: null as any,
    setAttribute() {},
    append(child: any) { this.children.push(child); this.lastElementChild = child; },
    classList: { toggle(_key: string, value: boolean) { this.selected = value; }, selected: false }
  });
  const panel = make();
  const clicks: string[] = [];
  const source = read('app_collection.js').match(/function updateSideStatuses\([\s\S]*?\n}/)![0];
  const update = vm.runInNewContext(source + '\nupdateSideStatuses', {
    $: (id:string) => id === 'sideStatuses' ? panel : {style:{display:'block'}},
    window:{scrollTo(){}}, el: make, applyMainTabView: (mode: string) => clicks.push(mode),
    document: {querySelector: (q: string) => ({click: () => clicks.push(q)})}
  });
  update({}, '');
  assert.equal(panel.children.length, 8);
  assert.equal(panel.children.filter(b=>!b.hidden).length, 7);
  const review = panel.children.find(b=>b.dataset.status === '__review__');
  assert.equal(review.hidden, true);
  update({'В планах': 254, 'Все': 797}, 'В планах', 2);
  assert.equal(review.hidden, false);
  assert.equal(panel.children.length, 8);
  for (const b of panel.children) {
    const st = b.dataset.status;
    assert.ok(html.includes('data-st="' + st + '"'));
    const counts:Record<string,string> = {'Все':'797','В планах':'254','__review__':'2'};
    assert.equal(b.lastElementChild.textContent, counts[st] || '0');
    assert.equal(b.classList.selected, st === 'В планах');
    b.onclick();
    assert.deepEqual(clicks.splice(0), ['collection', '#hybStatusTabs [data-st="' + st + '"]']);
  }
});

test('Состояние группы списков совпадает с видимостью и подсказкой для экранного диктора', () => {
  const panel = {hidden:true};
  const tab = {setAttribute(name:string, value:string) { assert.equal(name,'aria-expanded'); expanded=value; }};
  let expanded = '';
  const source = read('app.js').match(/function setSideStatusesOpen\([\s\S]*?\n}/)![0];
  const setOpen = vm.runInNewContext(source + '\nsetSideStatusesOpen', {
    $: (id:string) => id === 'sideStatuses' ? panel : tab
  });
  for (const open of [true,false,true]) {
    setOpen(open);
    assert.equal(expanded,String(open));
    assert.equal(panel.hidden,!open);
  }
});

test('Поиск среди 53 подборок учитывает порог, регистр, пропуски и пустой результат', () => {
  const search = {hidden:false,value:'  КиНо  '};
  const empty = {hidden:true};
  const children = Array.from({length:53},(_,i)=>({dataset:{name:i===52?'импорт из кинопоиска':'список '+i},hidden:false}));
  const nodes:Record<string,object> = {sideFolders:{children},sideFolderSearch:search,sideFolderEmpty:empty,sideFolderCount:{}};
  const source = read('app_modals.js').match(/function filterSideFolders\([\s\S]*?\n}/)![0];
  const filter = vm.runInNewContext(source + '\nfilterSideFolders', {$:(id:string)=>nodes[id]});
  filter();
  assert.deepEqual(children.filter(x=>!x.hidden),[children[52]]);
  assert.ok(empty.hidden);
  search.value = 'нет такой';
  children.length = 9;
  filter();
  assert.equal(search.hidden,false);
  assert.equal(empty.hidden,false);
  children.length = 8;
  filter();
  assert.ok(search.hidden && empty.hidden);
  assert.equal(search.value,'');
  assert.ok(children.every(x=>!x.hidden));
});

test('Привязка ручных записей доступна при свёрнутой статистике выборки', () => {
  const code = read('app.js').match(/function renderStatusAndCategoryBanner\([\s\S]*?\n}/)![0];
  const details = {hidden:false, open:false};
  const state = {manual:false, items:[] as object[]};
  const node = () => ({style:{}, append(){}, replaceChildren(){}});
  const action = {children:[] as object[], replaceChildren(){this.children=[];}, append(b:object){this.children.push(b);}};
  const render = vm.runInNewContext(code + '\nrenderStatusAndCategoryBanner', {
    $: (id:string) => id === 'selectionStats' ? details : id === 'statusSummaryBanner' ? node()
      : id === 'manualBindAction' ? action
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
  assert.equal(details.open,false);
  assert.equal(action.children.length,1);
  details.open=true;
  state.manual=false;
  render();
  assert.equal(action.children.length,0);
  assert.equal(details.open,true);
});

test('Клик и Enter открывают тайтл, а кнопка статуса действует отдельно', () => {
  const calls: string[] = [];
  const nodes = new Map<string, any>();
  const el = (_tag: string, cls: string) => {
    const node: any = {
      style: { setProperty() {} }, classList: { add() {} }, children: [],
      append() {}, addEventListener() {}, click() { node.onclick(); }
    };
    nodes.set(cls, node);
    return node;
  };
  const title = { title: 'История', tags: [] };
  const code = read('app_catalog.js').match(/function cgCard\([\s\S]*?\n}/)![0];
  const render = vm.runInNewContext(code + '\ncgCard', {
    el, cgGrid: el('div', 'grid'), ruCardSession: null, $: () => null,
    applyPosterImg() {}, displayFormatLabel() { return ''; },
    openFullTitlePage(item: unknown) { assert.equal(item, title); calls.push('page'); },
    openQuickAddStatusMenu(_btn: unknown, item: unknown) { assert.equal(item, title); calls.push('menu'); }
  });
  render(title);
  const card = nodes.get('card'), button = nodes.get('qa');
  card.click();
  card.onkeydown({ key: 'Enter', target: card });
  card.onkeydown({ key: 'Enter', target: button });
  button.onclick({ stopPropagation() { calls.push('stop'); } });
  assert.deepEqual(calls, ['page', 'page', 'stop', 'menu']);
});

test('Стрелки рекомендаций учитывают зазор и неполную карточку на краю', () => {
  const code = read('app_catalog.js').match(/function moveCatalogSlide\([\s\S]*?\n}/)![0];
  const move = vm.runInNewContext(code + '\nmoveCatalogSlide');
  for (const width of [336,366,744,1024]) {
    const track = { clientWidth:width, scrollWidth:1190, scrollLeft:0,
      children:Array.from({length:5}, (_,i) => ({offsetLeft:20+i*240})),
      scrollTo({left}: {left:number}) { this.scrollLeft=left; } };
    const end = track.scrollWidth - width;
    move(track,-1);
    assert.equal(track.scrollLeft,end);
    move(track,-1);
    assert.equal(track.scrollLeft,Math.floor(end/240)*240);
    move(track,1);
    assert.equal(track.scrollLeft,end);
    move(track,1);
    assert.equal(track.scrollLeft,0);
    move(track,1);
    assert.equal(track.scrollLeft,Math.min(end,240));
  }
  move({clientWidth:1024,scrollWidth:1024,children:[{},{}]},1);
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
  assert.deepEqual(prof,{...previous,theme:'',acc:0,cardView:'grid',customColor:'',cardSize:190,cardStyle:''});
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

test('Без общего футера доступны оба входа в «О сайте», контакты, GitHub и «Наверх»', () => {
  assert.doesNotMatch(html, /site-footer|footerAboutBtn|footerGithubLink/);
  for (const id of ['sideAbout', 'aboutSiteBtn', 'scrollTopBtn']) {
    assert.match(html, new RegExp('<button[^>]+id="' + id + '"'));
  }
  const about = html.slice(html.indexOf('id="aboutSiteModal"'), html.indexOf('id="doneAboutSiteBtn"'));
  assert.match(about, /href="https:\/\/github.com\/Ueste\/Kirokucho"/);
  assert.match(about, /href="https:\/\/t.me\/Ueste"/);
});

test('Все сценарии тайтла обходятся без двух старых окон', () => {
  const sources = [html, ...['app_core.js', 'app_catalog.js', 'app_modals.js', 'app_collection.js', 'app.js', 'style.css', 'mobile.css'].map(read)];
  for (const source of sources) {
    assert.doesNotMatch(source, /\b(openDetail|showPreview|rndModal|detailModal|rndPoster|detailPoster)\b/);
  }
  assert.match(read('app_collection.js'), /openFullTitlePage\(card\._item \|\| i\)/);
  assert.match(read('app_catalog.js'), /openFullTitlePage\(pick, false, \{ random: true \}\)/);
});

test('Возврат в коллекцию восстанавливает фильтры и вторую порцию до прокрутки', () => {
  const code = read('app.js').match(/function restoreCollectionHistorySnapshot\([\s\S]*?\n}/)![0];
  const fields: Record<string, any> = {
    searchInput: {}, statusFilter: { options: [{value: 'Отложено'}] }
  };
  const ctx = vm.createContext({
    currentRenderLimit: 48, $: (id: string) => fields[id],
    render(append: boolean, keep: boolean) { assert.equal(append, false); assert.equal(keep, true); }
  });
  vm.runInContext(code, ctx);
  ctx.restoreCollectionHistorySnapshot({q:'История', status:'Отложено'}, 96);
  assert.equal(fields.searchInput.value, 'История');
  assert.equal(fields.statusFilter.value, 'Отложено');
  assert.equal(ctx.currentRenderLimit, 96);
});

test('Три размера доступны в каталоге и коллекции, скрыты в профиле и тайтле', () => {
  const nodes = {gridSizes:{hidden:true}, sectionName:{textContent:''}};
  const code = read('app.js').match(/function updateSectionHeader\([\s\S]*?\n}/)![0];
  const update = vm.runInNewContext(code + '\nupdateSectionHeader', { $:(id:keyof typeof nodes)=>nodes[id] });
  for (const [mode,name] of Object.entries({catalog:'Каталог',profile:'Профиль',collection:'Коллекция',title:'Тайтл'})) {
    update(mode);
    assert.equal(nodes.sectionName.textContent,name);
    assert.equal(nodes.gridSizes.hidden,['profile','title'].includes(mode));
  }
  const select = html.match(/<select id="gridSizes"[^>]*>([\s\S]*?)<\/select>/)![1];
  assert.deepEqual([...select.matchAll(/value="(\d+)"[^>]*>([^<]+)/g)].map(m=>m.slice(1)),
    [['150','Мелкие'],['190','Средние'],['240','Крупные']]);
});

test('Сохранение профиля не перезаписывает настройки повторов и паузу облака', () => {
  assert.doesNotMatch(html, /pfCloudRetryBox|openCloudRetrySettingsBtn|pfRetryDelays|pfQuota/);
  const code = read('app_modals.js').match(/\$\('pfSave'\)\.onclick = [\s\S]*?\n};/)![0];
  const retry = {quotaCooldownMinutes:42, updatedAt:123};
  const prof = {name:'Лена', cloudRetrySettings:retry};
  const save = {onclick:()=>{}};
  const noop = () => {};
  const ctx = {
    prof, pf:{}, cloudQuotaBlockedUntil:Date.now()+60000,
    $:(id:string)=>id==='pfSave' ? save : {value:id==='pfName'?'Мира':''},
    profCloud:noop,profPaint:noop,refresh:noop,hideModalElement:noop,toast:noop
  };
  const pause = ctx.cloudQuotaBlockedUntil;
  vm.runInNewContext(code,ctx);
  save.onclick();
  assert.equal(prof.name,'Мира');
  assert.equal(prof.cloudRetrySettings,retry);
  assert.equal(ctx.cloudQuotaBlockedUntil,pause);
});

test('Шторка закрывается только при свайпе вниз с начала списка', () => {
  const code = read('app_catalog.js').match(/function bindSheetDismiss\([\s\S]*?\n}/)![0];
  const bind = vm.runInNewContext(code+'\nbindSheetDismiss',{window:{innerWidth:390}});
  const handlers:Record<string,Function>={};
  let closed=0;
  const sheet={addEventListener:(type:string,fn:Function)=>{handlers[type]=fn;}};
  bind(sheet,()=>closed++);
  function drag(x:number,y:number,scrollTop=0,field=false,cancel=false) {
    handlers.touchstart({target:{scrollTop,parentElement:sheet,closest:()=>field},touches:[{clientX:0,clientY:0}]});
    const touches=[{clientX:x,clientY:y}];
    handlers.touchmove({touches});
    if (cancel) handlers.touchcancel();
    handlers.touchend({changedTouches:touches});
  }
  drag(0,120,10);
  drag(0,120,0,true);
  drag(110,90);
  drag(0,-120);
  drag(0,20);
  drag(0,120,0,false,true);
  assert.equal(closed,0);
  drag(8,110);
  assert.equal(closed,1);
});

test('Размер сразу сохраняется при выборе, восстановление из профиля не отправляет его повторно', () => {
  const grid = {value:'', onchange:(_:unknown)=>{}};
  const calls:string[] = [];
  const code = read('app_collection.js').split('const setSize = ')[1];
  const ctx = {
    $:()=>grid, prof:{}, document:{documentElement:{style:{setProperty(){}},dataset:{}}},
    localStorage:{getItem:()=> '190', setItem(){}},
    profSaveLocal:(immediate:boolean)=>calls.push('local:'+immediate),
    uiSync:()=>calls.push('sync'), toast:()=>{}
  };
  const setSize = vm.runInNewContext('const setSize = '+code+'\nsetSize',ctx);
  assert.equal(grid.value,'190');
  setSize(150,false,false);
  assert.equal(grid.value,'150');
  assert.deepEqual(calls,[]);
  grid.onchange({target:{value:'240'}});
  assert.equal(grid.value,'240');
  assert.deepEqual(ctx.prof,{cardSize:240});
  assert.deepEqual(calls,['local:true','sync']);
});

test('Описание остаётся над вкладками, старый выбор «О тайтле» открывает персонажей', () => {
  const source = read('app.js');
  const code = source.slice(source.indexOf('const mobTabDefs ='), source.indexOf('  page.append(backWrap, wrap)'));
  function node() {
    return {dataset:{} as Record<string,string>, hidden:false, classList:{toggle(){}}, setAttribute(){}, onclick(){}};
  }
  for (const mobTab of ['about','chars','media','franchise']) {
    const buttons:ReturnType<typeof node>[] = [];
    const order:unknown[] = [];
    const descSec=node(), mobTabsBar={append:(b:ReturnType<typeof node>)=>buttons.push(b)};
    const panels=[node(),node(),node()];
    vm.runInNewContext(code, {
      el:node, restoreUi:{mobTab}, hero:node(), descSec, mobTabsBar,
      charsPanel:panels[0], franchisePanel:panels[1], mediaPanel:panels[2],
      wrap:{dataset:{},append:(...args:unknown[])=>order.push(...args)}
    });
    assert.equal(order[1],descSec);
    assert.equal(order[2],mobTabsBar);
    assert.deepEqual(buttons.map(b=>b.dataset.tab),['chars','franchise','media']);
    assert.equal(buttons[panels.findIndex(p=>!p.hidden)].dataset.tab,mobTab==='about'?'chars':mobTab);
    buttons.forEach((b,i)=>{
      b.onclick();
      assert.equal(descSec.hidden,false);
      assert.deepEqual(panels.map(p=>p.hidden),panels.map((_,j)=>j!==i));
    });
  }
});

test('Кнопка чтения появляется только после пяти строк и позволяет свернуть текст', () => {
  const source=read('app.js');
  const code=source.slice(source.indexOf('let descUserExpanded ='),source.indexOf('  const overview =',source.indexOf('let descUserExpanded =')));
  const button={hidden:false,onclick(){},setAttribute(){}};
  const descBody={scrollHeight:120},descSec={dataset:{expanded:''}};
  const sync=vm.runInNewContext(code+'\nsyncDescCollapsible',{
    el:()=>button, descBody, descSec, restoreUi:null, getComputedStyle:()=>({lineHeight:'24px'})
  });
  sync();
  assert.equal(button.hidden,true);
  descBody.scrollHeight=144;
  sync();
  assert.equal(button.hidden,false);
  button.onclick();
  assert.equal(descSec.dataset.expanded,'1');
  button.onclick();
  assert.equal(descSec.dataset.expanded,'0');
});

test('Стиль и цвет доступны в оформлении, сохранение профиля их не меняет', () => {
  const theme = html.slice(html.indexOf('id="themeModal"'),html.indexOf('id="doneThemeModalBtn"'));
  for (const id of ['pfCardStyle','pfCustomColor','pfColReset']) {
    assert.ok(theme.includes('id="'+id+'"'));
    assert.equal(html.split('id="'+id+'"').length,2);
  }
  const save = read('app_modals.js').match(/\$\('pfSave'\).onclick = [\s\S]*?\n};/)![0];
  assert.doesNotMatch(save,/cardStyle|customColor|pfCardStyle|pfCustomColor/);
});

// Настоящие обработчики импорта в изолированном контексте. Подменяем только DOM и хранилище.
async function importHarness() {
  const {createRequire} = await import('node:module');
  const KirokuEngine = createRequire(import.meta.url)('../../kiroku_engine.js');
  const fields: Record<string, any> = {};
  const elements: any[] = [];
  function el(tag: string, cls = '', textContent = '') {
    const node: any = {
      tag, cls, textContent, style: {}, children: [], classList: { toggle() {}, add() {} },
      setAttribute() {}, add() {}, append(...args: any[]) { this.children.push(...args); },
      replaceChildren() { this.children = []; }
    };
    elements.push(node);
    return node;
  }
  const get = (id: string) => fields[id] ||= el('div');
  const data = new Map<string, string>();
  const db = new Map<string, any>();
  const messages: string[] = [];
  const s = vm.createContext({
    KirokuEngine, document: { documentElement: { dataset: {} } }, user: { uid: 'local_user', isLocal: true },
    navigator: { onLine: false }, loaded: true, items: [], prof: {}, _cloudSessionToken: 1, _recentlyDeletedIds: new Set(),
    getUidStorageKey: (key:string) => key + '_local_user',
    idbVault: { get: async (key: string) => structuredClone(db.get(key)), set: async (k: string, v: any) => db.set(k, structuredClone(v)) },
    localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) },
    el, $: get, Option: class {}, toast: (msg: string) => messages.push(msg),
    triggerJsonDownload() {}, refreshDataModalTimestamps() {}, setDataSyncStatusBox() {},
    saveLocalItems() {}, flushLocalItemsNow() {}, refresh() {}, hideModalElement() {},
    profPaint() {}, profCloud() {}, profSaveLocal() {}, hasRu: (v:string) => /[А-я]/.test(v),
    isValidPosterUrl: (s: string) => !!s, removeEventListener() {},
    addEventListener(name: string, handler: (event: any) => void) {
      if (name === 'storage') s.onStorage = handler;
    },
  });
  s.window = s;
  s.dlgOpen = async (build: () => void, _label: string, _danger: boolean, getValue: () => boolean) => {
    elements.length = 0;
    build();
    s.onPreview?.();
    return getValue();
  };
  const load = (file: string, start: string, end: string) => {
    const src = read(file);
    const from = src.indexOf(start), to = src.indexOf(end, from);
    assert.ok(from >= 0 && to > from);
    vm.runInContext(src.slice(from, to), s);
  };
  load('app_core.js', 'const CATS =', 'const FORMAT_RU');
  load('app_collection.js', 'let lastId =', 'function getVisibleItems()');
  load('app.js', 'function getBackupScopeUid()', 'function triggerJsonDownload');
  load('app.js', 'function currentBackupParams()', 'async function maybeRunWeeklyAutoBackup');
  load('app.js', 'window.exportData = () =>', 'async function previewShikimoriJson');
  load('app.js', 'function mergeTwoDuplicateItems', 'function detectCollectionDuplicateGroups');
  load('app.js', 'function hasExternalCatalogId(', 'function getLinkAttemptsMap');
  function check(id: string) {
    const input = elements.find(node => node.id === id);
    input.checked = true;
    input.onchange();
  }
  const replace = () => elements.find(node => node.className === 'import-mode-switch').children[1].onclick();
  return {s, get, data, db, messages, check, replace};
}

const series = { id: 11, title: 'Сериал', tmdb: 'tv/11', category: 'Сериал', status: 'Смотрю/Читаю', watchedEps: 1, eps: 10 };
const film = { id: 12, title: 'Кино', tmdb: 'movie/12', category: 'Фильм', status: 'В планах' };

test('Отмена загрузки и чужая дата не считаются проверенной копией', async () => {
  const {s, data} = await importHarness();
  s.items = [series];
  data.set('lastBackup', String(Date.now()));
  data.set('lastBackupCount', '55');
  let file = '';
  s.triggerJsonDownload = (json:string) => { file = json; };
  s.exportData();
  assert.ok(file);
  assert.equal(s.getManualBackupMeta().ts, 0);
  const verify = (content:string) => s.verifyBackupFile({target:{files:[{ text: async () => content }]}});
  await verify(file.replace('Сериал', 'Другой сериал'));
  assert.equal(s.getManualBackupMeta().ts, 0);
  await verify(file);
  assert.equal(s.getManualBackupMeta().ts, Date.parse(JSON.parse(file).exportedAt));
  assert.equal(s.getManualBackupMeta('other').ts, 0);
  assert.equal(data.get('lastBackupCount'), '55');
});

test('Пустой и частично прочитанный JSON никогда не заменяют коллекцию', async () => {
  const {s, get, db, replace} = await importHarness();
  s.items = [series];
  await s.previewAndExecuteImport([], 'JSON-бэкап', '', true);
  s.onPreview = replace;
  for (const bad of [null, {}, {title: ' '}, {...film, deleted:true}, {...film, title:'Повтор номера'}]) {
    await s.previewJsonBackup({version:4, items:[film, bad]}, '');
    assert.equal(get('dlgOk').disabled, true);
    assert.match(get('dlgText').textContent, /Не прочитано — 1/);
  }
  assert.equal(s.items[0].id, 11);
  assert.equal(db.size, 0);
});

test('До подтверждения обновления совпадений старый прогресс остаётся неизменным', async () => {
  const {s, get, check, db} = await importHarness();
  s.items = [series];
  const raw = { version: 4, items: [{ ...series, status: 'Просмотрено/Прочитано', watchedEps: 10 }] };
  await s.previewJsonBackup(raw, '');
  assert.equal(s.items[0].watchedEps, 1);
  assert.equal(get('dlgOk').disabled, true);
  s.onPreview = () => check('importUpdateMatches');
  await s.previewJsonBackup(raw, '');
  assert.equal(s.items[0].watchedEps, 10);
  assert.equal(JSON.parse(db.get('weeklyAutoBackups_local_user')[0].json).items[0].watchedEps, 1);
});

test('Сбой записи, подмена снимка или правка в ходе операции останавливают замену', async () => {
  for (const reason of ['write', 'corrupt', 'editing', 'logout']) {
    const {s, db, replace} = await importHarness();
    s.items = [{ ...series }];
    s.onPreview = replace;
    s.idbVault.set = async (key: string, value: any[]) => {
      if (reason === 'write') return;
      if (reason === 'corrupt') value[0].json = '{}';
      if (reason === 'editing') s.items[0].watchedEps = 3;
      if (reason === 'logout') {
        s._cloudSessionToken++;
        s.user = { uid: 'other', isLocal: true };
        s.items = [{...series, id: 33}];
      }
      db.set(key, value);
    };
    await s.previewJsonBackup({ version:4, items:[film] }, '');
    assert.equal(s.items[0].id, reason === 'logout' ? 33 : 11);
    assert.equal(s.items[0].watchedEps, reason === 'editing' ? 3 : 1);
    assert.equal(s.items.length, 1);
  }
});

test('Восстановление JSON версии 4 и откат из браузера сохраняют прогресс, связи и личные сведения', async () => {
  const {s, check, db, replace} = await importHarness();
  const old = [{...series, myNote:'Посмотреть', lists:['Советы']}];
  s.items = old;
  s.prof = {name:'Текущий', showMyNotes:true};
  const items = [{...film, tmdbCollectionId:'123'}, {...film, id:15, title:'Другое название', tmdb:'movie/15', tmdbCollectionId:'123'}];
  const payload = s.KirokuEngine.buildFullBackupPayload({ items, profile:{name:'Новый', showMyNotes:false} });
  s.onPreview = () => { replace(); check('importRestoreProfile'); };
  await s.previewJsonBackup(payload, '');
  assert.equal(s.items.length, 2);
  assert.equal(s.KirokuEngine.computeFranchiseStats(s.items).totalFranchises, 1);
  assert.equal(s.prof.name, 'Новый');
  assert.equal(s.prof.showMyNotes, false);
  const oldJson = db.get('weeklyAutoBackups_local_user')[0].json;
  s._recentlyDeletedIds = new Set(['11', 'local_user_11', '22']);
  await s.previewJsonBackup(JSON.parse(oldJson), '');
  assert.equal(s.items[0].myNote, 'Посмотреть');
  assert.equal(s.items[0].watchedEps, 1);
  assert.deepEqual([...s.items[0].lists], ['Советы']);
  assert.equal(s.prof.name, 'Текущий');
  assert.equal(s.prof.showMyNotes, true);
  assert.deepEqual([...s._recentlyDeletedIds], ['22']);
});

test('Старые JSON и пересечение номеров не повреждают профиль и привязку персонажа', async () => {
  const {s, check} = await importHarness();
  s.items = [series];
  s.prof = {name:'Текущий'};
  await s.previewJsonBackup({ version:1, items:[{...film, category:'Кино'}], profile:{name:'Другое имя'} }, '');
  assert.equal(s.items[1].category, 'Фильм');
  assert.equal(s.prof.name, 'Текущий');
  s.onPreview = () => check('importRestoreProfile');
  await s.previewJsonBackup({
    version:3, items:[{...film, id:series.id, title:'Новый фильм', tmdb:'movie/50', franchiseKey:'мой', relatedIds:['ani:1']}],
    profile:{name:'Новый', favChars:[{name:'Персонаж', sourceId:String(series.id)}]}
  }, '');
  assert.equal(s.items.length, 3);
  assert.notEqual(s.items[2].id, series.id);
  assert.equal(s.prof.favChars[0].sourceId, String(s.items[2].id));
  assert.equal(s.items[2].franchiseKey, 'мой');
  assert.equal(s.items[2].relatedIds[0], 'ani:1');
});

test('JSON только с профилем нельзя использовать для очистки списка', async () => {
  const {s, check, get, db} = await importHarness();
  const raw = { version: 4, profile: {name: 'Из снимка'}, items: [] };
  s.prof = {name:'Текущий'};
  s.items = [series];
  await s.previewJsonBackup(raw, '');
  assert.equal(s.prof.name, 'Текущий');
  assert.equal(get('dlgOk').disabled, true);
  s.onPreview = () => check('importRestoreProfile');
  await s.previewJsonBackup(raw, '');
  assert.equal(s.prof.name, 'Из снимка');
  assert.equal(s.items[0].id, 11);
  assert.equal(JSON.parse(db.get('weeklyAutoBackups_local_user')[0].json).profile.name, 'Текущий');
});

test('Незнакомый статус и ошибочный прогресс разрешают только добавление на разбор', async () => {
  const {s, get, replace} = await importHarness();
  s.items = [series];
  s.onPreview = replace;
  for (const fields of [{status:'Новый статус'}, {category:'Драма'}, {watchedEps:'ошибка'}]) {
    await s.previewJsonBackup({ version:4, items:[{...film, ...fields}] }, '');
    assert.equal(get('dlgOk').disabled, true);
    assert.equal(s.items.length, 1);
    assert.equal(s.items[0].id, 11);
  }
  s.onPreview = null;
  await s.previewJsonBackup({version:4, items:[{...film,status:'Неизвестно'}]}, '');
  assert.equal(s.items[1].needsReview, true);
});

test('Копию одного профиля можно проверить, но для новой коллекции нужна отдельная копия', async () => {
  const {s} = await importHarness();
  s.prof = {name:'Имя без коллекции'};
  let file = '';
  s.triggerJsonDownload = (json:string) => { file = json; };
  s.exportData();
  await s.verifyBackupFile({target:{files:[{ text: async () => file }]}});
  assert.equal(s.getManualBackupMeta().countRaw, '0');
  s.items = [series];
  assert.equal(s.getManualBackupMeta().ts, 0);
});

// Моделируем транзакции хранилища. Запрос может не пройти как на записи списка,
// так и на записи даты. Обработчики сохранения и повторной загрузки берём с сайта.
async function storageHarness() {
  const harness = await importHarness();
  const {s, db} = harness;
  const fail = { idbKey: '', ls: false };
  const transaction = () => {
    const changes = new Map<string, unknown>();
    let aborted = false;
    const tx: any = {
      abort() { aborted = true; },
      objectStore: () => ({
        get: (key:string) => ({result: structuredClone(db.get(key))}),
        put(value:unknown, key:string) {
          if (key === fail.idbKey) throw new Error('QuotaExceededError');
          changes.set(key, structuredClone(value));
        }
      })
    };
    queueMicrotask(() => {
      if (aborted) return tx.onabort?.();
      changes.forEach((value,k) => db.set(k, value));
      tx.oncomplete();
    });
    return tx;
  };
  s.indexedDB = {open: () => {
    const req: any = { result:{transaction} };
    queueMicrotask(() => req.onsuccess());
    return req;
  }};
  const set = s.localStorage.setItem;
  s.localStorage.setItem = (key:string, value:string) => {
    if (fail.ls) throw new Error('QuotaExceededError');
    set(key, value);
  };
  s.clearTimeout = clearTimeout;
  const core = read('app_core.js');
  const storage = vm.runInContext(core.slice(core.indexOf('const isBase64DataUrl ='), core.indexOf('let _profLocalTimer =')) +
    '\n({flush:flushLocalItemsNow, read:loadLocalItemsAsync, pending:hasPendingLocalItemsSave})', s);
  s.items = [{...series}];
  assert.equal(await storage.flush(), true);
  return {...harness, storage, fail};
}

test('Список и дата записываются вместе. Отказ одного хранилища не возвращает старую коллекцию', async () => {
  for (const idbKey of ['items_local_user', 'items_local_user_meta', '']) {
    const {s, fail, db, storage} = await storageHarness();
    const oldDate = db.get('items_local_user_meta').updatedAt;
    fail.idbKey = idbKey;
    fail.ls = !idbKey;
    s.items = [{...film}];
    assert.equal(await storage.flush(), true);
    assert.equal(storage.pending(), false);
    assert.equal((await storage.read())[0].id, film.id);
    if (idbKey) {
      assert.equal(db.get('items_local_user')[0].id, series.id);
      assert.equal(db.get('items_local_user_meta').updatedAt, oldDate);
    }
  }
});

test('При нехватке места импорт предлагает скачать JSON, сохраняет снимок и допускает повторную запись', async () => {
  const {s, fail, storage, replace, db, messages} = await storageHarness();
  fail.idbKey = 'items_local_user';
  fail.ls = true;
  s.onPreview = replace;
  await s.previewJsonBackup({ version:4, items:[film] }, '');
  assert.equal(storage.pending(), true);
  assert.match(messages.at(-1)!, /До закрытия вкладки скачай JSON/);
  assert.equal(JSON.parse(db.get('weeklyAutoBackups_local_user')[0].json).items[0].id, series.id);
  assert.equal(s.items[0].id, film.id);
  fail.ls = false;
  fail.idbKey = '';
  assert.equal(await storage.flush(), true);
  assert.equal(storage.pending(), false);
  assert.equal((await storage.read())[0].id, film.id);
});

test('Изменения соседней вкладки до открытия файла и во время подтверждения останавливают импорт', async () => {
  for (const before of [true, false]) {
    const {s, db, messages, replace} = await importHarness();
    s.items = [series];
    const change = () => s.onStorage({key:'items_local_user'});
    if (before) change();
    s.onPreview = () => { replace(); if (!before) change(); };
    await s.previewJsonBackup({ version:4, items:[film] }, '');
    assert.equal(s.items[0].id, series.id);
    assert.equal(db.size, 0);
    assert.match(messages.at(-1)!, /обнови страницу/i);
    s._cloudSessionToken++;
    s.onStorage({key:'items_other'});
    s.onPreview = replace;
    await s.previewJsonBackup({ version:4, items:[film] }, '');
    assert.equal(s.items[0].id, film.id);
  }
});

test('При недоступном Firebase вход и сброс пароля не имитируют успешный ответ', async () => {
  const ui = read('app_modals.js');
  const handlers = ui.slice(ui.indexOf('function canUseAccountService()'), ui.indexOf('function renderAuthProvidersInProfileModal()'));
  for (const online of [true, false]) {
    const fields: Record<string, any> = { emailAuthInput: { value: 'demo@example.invalid' }, passAuthInput: { value: 'password' } };
    const get = (id: string) => fields[id] ||= {};
    const messages: string[] = [];
    let requests = 0;
    const call = () => { requests++; };
    vm.runInNewContext(handlers, {
      $: get, navigator: { onLine: online }, window: { __FIREBASE_OFFLINE_FALLBACK: online },
      toast: (message: string) => messages.push(message), auth: {}, sendPasswordResetEmail: call,
      createUserWithEmailAndPassword: call, signInWithEmailAndPassword: call, signInWithPopup: call
    });
    for (const button of ['loginBtn', 'emailLoginBtn', 'emailRegBtn', 'emailResetBtn']) await get(button).onclick();
    assert.equal(requests, 0);
    assert.equal(messages.length, 4);
    assert.ok(messages.every(msg => msg.includes('недоступна')));
  }
});

test('До входа скрыты и коллекция, и нижнее меню. После выхода оба снова скрыты', () => {
  const fields: Record<string, any> = {};
  const get = (id: string) => fields[id] ||= { style: {} };
  const code = read('app_cloud.js').match(/function showSessionScreen\([\s\S]*?\n}/)![0];
  const show = vm.runInNewContext(code + '\nshowSessionScreen', { $: get });
  assert.match(html, /<nav[^>]+id="botnav"[^>]+hidden/);
  for (const active of [false, true, false]) {
    show(active);
    assert.equal(fields.botnav.hidden, !active);
    assert.equal(fields.appScreen.style.display, active ? 'block' : 'none');
    assert.equal(fields.authScreen.style.display, active ? 'none' : 'flex');
  }
});

test('Другая вкладка не может возобновить синхронизацию во время удаления даже из открытого подтверждения', async () => {
  const source = read('app.js');
  const actions = source.slice(source.indexOf('async function withAccountRemovalLock('),
    source.indexOf('async function confirmAccountIdentity('));
  const fields: Record<string, any> = {};
  const get = (id: string) => fields[id] ||= {};
  let busy = true, stage = 'files', resumed = 0, visible = false;
  let release!: () => void;
  const locks = {
    async request(name: string, opts: any, callback: (lock: object | null) => any) {
      assert.equal(name, 'deleteAccount_owner');
      if (opts.ifAvailable) return callback(busy ? null : {});
      assert.equal(opts.mode, 'shared');
      if (busy) await new Promise<void>(resolve => { release = resolve; });
      return callback({});
    }
  };
  const recover = vm.runInNewContext(actions + '\nshowRemovalRecovery', {
    $: get, user: { uid: 'owner' }, items: [{}], _cloudSessionToken: 1, removalBusy: false,
    isAccountDeletionInProgress: () => true, navigator: { locks }, toast() {},
    getAccountDeletionStage: () => stage,
    setAccountDeletionStage: (_uid: string, value: string) => { stage = value; },
    resumeCloudSyncAfterAbortedAccountDeletion: () => { resumed++; },
    showRemovalNotice: (_title: string, _summary: string, show = false) => { visible = show; },
    removalNotice: { close() { visible = false; } },
    uiConfirm: async () => { busy = true; return true; }
  });
  const waiting = recover('owner');
  assert.equal(visible, false);
  busy = false;
  release();
  await waiting;
  assert.equal(visible, true);
  const firstRelease = release;
  const confirmation = get('removalKeep').onclick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(visible, false);
  assert.equal(stage, 'files');
  assert.equal(resumed, 0);
  assert.notEqual(release, firstRelease);
  busy = false;
  release();
  await confirmation;
  assert.equal(visible, true);
});

test('Черновик и открытый тайтл не переходят в другой профиль или за пределы очистки', () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key)
  };
  const input = { value: 'Моя книга' };
  const s = vm.createContext({
    user: { uid: 'a' }, loaded: true, sessionStorage: storage, localStorage: storage,
    getUidStorageKey: (name: string) => name + '_' + s.user.uid,
    KirokuEngine: { serializeTitlePageSnapshot: JSON.stringify, parseTitlePageSnapshot: JSON.parse },
    DF: ['inputTitle'], $: (id: string) => id === 'inputTitle' ? input : { value: '' },
    posterValue: '', syncExtSrcSelectFromValue() {}, starPaint() {}, catFields() {}, pvDraw() {}, toast() {}
  });
  const core = read('app_core.js'), ui = read('app.js'), modals = read('app_modals.js');
  vm.runInContext(core.slice(core.indexOf('let browserSession ='), core.indexOf('const idbVault =')), s);
  vm.runInContext(ui.slice(ui.indexOf('const OPEN_TITLE_SESSION_KEY'), ui.indexOf('async function openFullTitlePage(')), s);
  vm.runInContext(modals.slice(modals.indexOf('function draftClear()'), modals.indexOf("$('addModal').addEventListener('input', draftSave)")), s);
  s.beginStorageSession('a');
  s.draftSave();
  s.saveOpenTitlePageSession({ title: input.value });
  data.set('draft', JSON.stringify({ inputTitle: 'Старый общий черновик' }));
  s.user = { uid: 'b' };
  s.beginStorageSession('b');
  input.value = '';
  s.draftRestore();
  assert.equal(input.value, '');
  assert.equal(s.readOpenTitlePageSession(), null);
  s.user = { uid: 'a' };
  s.beginStorageSession('a');
  s.draftRestore();
  assert.equal(input.value, 'Моя книга');
  assert.equal(s.readOpenTitlePageSession().title, 'Моя книга');
  data.delete('draft_a');
  data.set('cacheEpoch_a', 'cleared');
  s.draftSave();
  assert.equal(data.has('draft_a'), false);
  assert.equal(s.readOpenTitlePageSession(), null);
});

test('Открытая форма меняет только отредактированные поля и не возвращает удалённый тайтл', async () => {
  const {s, get, messages} = await importHarness();
  const ui = read('app_modals.js');
  const noop = () => {};
  let saves = 0;
  Object.assign(s, {
    setTimeout: noop, setPoster: noop, posterValue: '', getUserListsForItem: () => [],
    getMangaSubKind: () => '', syncExtSrcSelectFromValue: noop, setAddFormManualMode: noop,
    afHint: noop, starPaint: noop, catFields: noop, pvDraw: noop, criteriaActiveInForm: false,
    parseTags: (text: string) => text.split(',').filter(Boolean),
    stripSystemManualFromLists: (values: string[]) => values, isManualItemEditable: () => false,
    isCurrentStorageSession: () => true, isAccountDeletionInProgress: () => false,
    syncItemProgressOnStatusChange: s.KirokuEngine.applyStatusProgressTransition,
    num: Number, closeAll: noop, draftClear: noop, cloudSave: () => { saves++; },
  });
  get('addSysTagsBtn').classList.remove = noop;
  vm.runInContext(ui.slice(ui.indexOf('let exTok ='), ui.indexOf('const DF =')) +
    ui.slice(ui.indexOf('let saving = false'), ui.indexOf('const toList =')), s);
  const initial = { ...series, rating: '7', fav: false, myNote: 'Текст', lists: [] };
  s.items = [initial];
  s.openAdd(initial);
  s.items[0] = { ...initial, watchedEps: 8, fav: true, myNote: 'С телефона', lists: ['Новое'] };
  get('inputRating').value = '9';
  await get('saveItemBtn').onclick();
  const saved = s.items[0];
  assert.equal(saved.rating, '9');
  assert.equal(saved.watchedEps, 8);
  assert.equal(saved.fav, true);
  assert.equal(saved.myNote, 'С телефона');
  assert.deepEqual([...saved.lists], ['Новое']);
  assert.equal(saved.tmdb, series.tmdb);
  s.openAdd(saved);
  s.items = [];
  get('inputRating').value = '5';
  await get('saveItemBtn').onclick();
  assert.equal(s.items.length, 0);
  assert.equal(saves, 1);
  assert.match(messages.at(-1) || '', /удалена/);
});
