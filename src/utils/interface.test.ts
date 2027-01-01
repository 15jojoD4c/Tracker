import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (file: string) => fs.readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const html = read('index.html');

test('Версия всех стилей и скриптов совпадает с APP_VER', () => {
  const version = html.match(/const APP_VER = "(\d+)"/)?.[1];
  assert.ok(version);
  for (const file of ['README.md', 'docs/project_spec.md']) {
    assert.ok(read(file).split('\n').slice(0,10).join('\n').includes('`'+version+'`'), file);
  }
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

test('Прогресс одинаково фильтрует сетку, счётчики, обновление карточки и выбор всех частей', async () => {
  const {createRequire} = await import('node:module');
  const engine = createRequire(import.meta.url)('../../kiroku_engine.js');
  const source = read('app_collection.js'), catalog = read('app_catalog.js');
  const fields: Record<string, any> = {
    searchInput: {value:''}, statusFilter:{value:'Все'}, tagFilter:{value:'Все'}, listFilter:{value:'Все'},
    sortSelect:{value:'titleAsc'}, collectionTotal:{}, countInfo:{}, selAllBtn:{}, selN:{}
  };
  const make = (id:number, status:string, watchedEps = 0, category = 'Сериал') => ({
    id, title:'Сезон ' + id, category, eps:12, watchedEps, status, franchiseKey:'saga',
    year:2000+id, fav:id === 1, needsReview:id === 5
  });
  const items = [make(1,'Смотрю/Читаю',3), make(2,'Пересматриваю'), make(3,'Брошено',1),
    make(4,'В планах'), make(5,'Просмотрено/Прочитано',12), make(6,'Отложено',2,'Манга')];
  let counts:Record<string,number> = {}, review = 0, categories:number[] = [];
  const groupSizes:number[] = [];
  const ctx = vm.createContext({
    genreModes:new Map(), syncCollectionSort(){}, readCollectionSort:()=>fields.sortSelect.value, items, loaded:true, _cloudSessionToken:1, view:'grid', cat:'Кино и сериалы', kind:'Все', progFilter:'in_progress',
    KINO:['Сериал','Фильм'], animeSubKind:'Все', videoSubKind:'Сериал', getMangaSubKind(){}, getAnimeSubKind(){},
    ongOnly:false, finOnly:false, xf:null, prof:{}, colGroupFranchises:true, selMode:true, selSet:new Set([5]),
    KirokuEngine:{...engine, groupItemsByFranchise(list:object[], opts:object) {
      groupSizes.push(list.length);
      return engine.groupItemsByFranchise(list, opts);
    }},
    $: (id:string) => fields[id], document:{querySelectorAll:()=>[]},
    grid:{children:[],replaceChildren(){}, append(){}}, el:()=>({append(){}}),
    updateSideStatuses(c:Record<string,number>, _:string, r:number){ counts=c; review=r; },
    catCounts(list:{id:number}[]){ categories=Array.from(list,i=>i.id); },
    getActiveRenderPageSize:()=>48, appendCollectionPage(){}, syncColFranchiseBtnUI(){}, renderChips(){},
    setTimeout(){}, pluralRu(){}, renderStatusAndCategoryBanner(){}
  });
  for (const name of ['getVisibleItems','matchesSelectedCategory','matchesReleaseFilter','readCollectionFilters',
      'selectCollectionItems','itemMatchesCurrentCollectionFilter','syncHybridStatusTabsUI','syncProgFilterBtns']) {
    vm.runInContext(source.match(new RegExp('function ' + name + '\\([\\s\\S]*?\\n}'))![0], ctx);
  }
  vm.runInContext(source.slice(source.indexOf('const collectionGroupingCache ='), source.indexOf('function appendCollectionPage(')), ctx);
  vm.runInContext(catalog.slice(catalog.indexOf('function selHas('), catalog.indexOf('function selToggle('))
    +catalog.slice(catalog.indexOf("if ($('selAllBtn')) {"),catalog.indexOf("if ($('selClearBtn')) {")),ctx);
  const ids = () => Array.from(ctx.lastList, (i:any)=>i.id);
  ctx.render();
  assert.deepEqual(ids(),[1,2]);
  assert.deepEqual(categories,[1,2,6]);
  assert.equal(counts['Смотрю/Читаю'],2);
  assert.equal(counts['Любимое'],1);
  assert.equal(counts['В планах'],0);
  assert.equal(review,1);
  assert.equal(ctx.collectionPage.renderEntries.length,1);
  assert.deepEqual([...ctx.collectionPage.renderEntries[0].partIds],[1,2]);
  ctx.selPaint();
  assert.equal(fields.selN.textContent, 'Выбрано: 1 · Скрыто фильтрами: 1');
  fields.selAllBtn.onclick();
  assert.deepEqual([...ctx.selSet],[1,2]);
  assert.equal(fields.selN.textContent, 'Выбрано: 2');
  ctx.progFilter = 'unfinished';
  ctx.render();
  assert.deepEqual(ids(),[1,2,3]);
  fields.statusFilter.value = 'Брошено';
  ctx.render();
  assert.deepEqual(ids(),[3]);
  assert.equal(ctx.hiddenSelectionCount(), 2);
  assert.equal(counts['Все'],3);
  assert.deepEqual(categories,[3]);
  items[2].watchedEps = 0;
  assert.equal(ctx.itemMatchesCurrentCollectionFilter(items[2]),false);
  ctx.render();
  assert.deepEqual(ids(),[]);
  fields.statusFilter.value = 'Все';
  ctx.colGroupFranchises = false;
  ctx.progFilter = 'all';
  ctx.render();
  ctx.render();
  fields.searchInput.value = 'нет совпадений';
  ctx.render();
  assert.deepEqual(ids(),[]);
  assert.deepEqual(groupSizes,[2,3,1,5]);
});

test('Прямая привязка карточки к другой франшизе сбрасывает сохранённую группировку', () => {
  const source = read('app_collection.js');
  const items = [{id:1, franchiseKey:'saga'}, {id:2, franchiseKey:'saga'}];
  const ctx = vm.createContext({
    items, colGroupFranchises:true, refreshOpenFranchiseModal() {},
    KirokuEngine:{ groupItemsByFranchise(list:typeof items) {
      return {groups:[...new Set(list.map(item => item.franchiseKey))]};
    }},
    render() { ctx.groups = ctx.getCollectionGrouping(items,items,true).groups; }
  });
  vm.runInContext(source.slice(source.indexOf('function updateSingleItemCardInDOM('), source.indexOf('function render(appendMore =')),ctx);
  ctx.render();
  assert.deepEqual(ctx.groups,['saga']);
  items[1].franchiseKey = 'other';
  ctx.updateSingleItemCardInDOM(2);
  assert.deepEqual(ctx.groups,['saga','other']);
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

test('Ручная подборка не предлагает поиск привязки при свёрнутой и раскрытой статистике', () => {
  assert.doesNotMatch(html, /manualBindAction|autoBindManualItemsBtn/);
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
  assert.equal(action.children.length,0);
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

test('Случайный подбор сохраняет ограничения, исключает повторы и сообщает фактическое число вариантов', async () => {
  const src = read('app_catalog.js');
  const controls = new Map<string, any>();
  const control = (key:string) => {
    if (!controls.has(key)) controls.set(key, { value:'actual', style:{}, classList:{remove(){}} });
    return controls.get(key);
  };
  const chosen: string[] = [], notices: string[] = [];
  const rows = [
    {title:'Низкая оценка', ext:'3'}, {title:'Уже в коллекции', ext:'9'},
    {title:'Не тот жанр', ext:'9'}, {title:'Уже показан', ext:'9'}
  ];
  const history = new Set(['Уже показан']);
  const noop = () => {};
  const context = vm.createContext({
    $: control, user:{}, _cloudSessionToken:1, isCurrentStorageSession:()=>true, _cgAbortCtrl:null,
    cg:{q:'Запрос', t:0}, cgFetch:async()=>rows, readRandomHistory:()=>history,
    has:(r:any)=>r.title === 'Уже в коллекции', cgKey:(r:any)=>r.title, cgPass:(r:any)=>Number(r.ext)>=8,
    verifyCatalogItemMatchesFilters:(r:any)=>r.title !== 'Не тот жанр', getCatalogLookupIndex:noop,
    openFullTitlePage:(r:any)=>chosen.push(r.title), toast:(s:string)=>notices.push(s),
    localStorage:{setItem:noop}, getUidStorageKey:()=>'', cgSeenKeys:new Map(), resetRuCards:noop,
    registerCatalogDedupKeys:noop, getCatalogItemDedupKeys:noop, renderCatalogHeroSlider:noop, ruCards:noop,
    renderCatalogCreatorMatches:noop, renderCatalogCharacterMatches:noop, renderCatalogDidYouMean:noop,
    rerenderCatalogGridFromSeen:noop
  });
  vm.runInContext(src.slice(src.indexOf('async function pickRandomCatalogItems('), src.indexOf("$('cgThree').onclick")), context);
  await context.cgRandom();
  assert.deepEqual(chosen, []);
  assert.match(notices[0], /измени фильтры/);
  rows.push({title:'Подходит', ext:'8'});
  await context.cgThree();
  assert.equal(notices.at(-1), '1 случайный вариант');
  assert.equal(context.cgSeenItems.length, 1);
  assert.equal(context.cgSeenItems[0].title, 'Подходит');
  rows.push({title:'Другой', ext:'9'});
  await context.cgRandom();
  assert.deepEqual(chosen, ['Другой']);
  assert.equal(control('cgRand').disabled, false);
});

test('Все сценарии тайтла обходятся без двух старых окон', () => {
  const sources = [html, ...['app_core.js', 'app_catalog.js', 'app_modals.js', 'app_collection.js', 'app.js', 'style.css', 'mobile.css'].map(read)];
  for (const source of sources) {
    assert.doesNotMatch(source, /\b(openDetail|showPreview|rndModal|detailModal|rndPoster|detailPoster)\b/);
  }
  assert.match(read('app_collection.js'), /openFullTitlePage\(card\._item \|\| i\)/);
  assert.match(read('app_catalog.js'), /openFullTitlePage\(pick, false, \{ random: true \}\)/);
});

test('Возврат в коллекцию восстанавливает фильтры и вторую порцию до прокрутки', async () => {
  const {createRequire} = await import('node:module');
  const KirokuEngine = createRequire(import.meta.url)('../../kiroku_engine.js');
  const app = read('app.js');
  const code = app.slice(app.indexOf('function captureCollectionHistorySnapshot('),app.indexOf('function syncCurrentHistoryStateSnapshot('));
  const fields: Record<string, any> = {
    searchInput: {}, sortSelect: {value:'yearAsc'}, statusFilter: { options: [{value: 'Отложено'}] }
  };
  const ctx = vm.createContext({
    genreModes:new Map(), setCollectionGenres(){},
    readCollectionSort:()=>fields.sortSelect.value,
    syncCollectionSort(value:string) { if (value) fields.sortSelect.value=value; },
    KirokuEngine, currentRenderLimit: 48, $: (id: string) => fields[id],
    view:'list', colGroupFranchises:true,
    xf:null, progFilter:'unfinished', animeSubKind:'Фильм', videoSubKind:'Все',
    render(append: boolean, keep: boolean) { assert.equal(append, false); assert.equal(keep, true); }
  });
  vm.runInContext(code, ctx);
  const snap = ctx.captureCollectionHistorySnapshot();
  fields.sortSelect.value = 'dateDesc';
  ctx.colGroupFranchises = false;
  ctx.view = 'grid';
  ctx.progFilter = 'all';
  ctx.animeSubKind = 'Все';
  ctx.restoreCollectionHistorySnapshot({...snap, q:'История', status:'Отложено'}, 96);
  assert.equal(ctx.progFilter,'unfinished');
  assert.equal(ctx.animeSubKind,'Фильм');
  assert.equal(fields.searchInput.value, 'История');
  assert.equal(fields.statusFilter.value, 'Отложено');
  assert.equal(ctx.currentRenderLimit, 96);
  assert.deepEqual([fields.sortSelect.value,ctx.colGroupFranchises,ctx.view],['yearAsc',true,'list']);
  ctx.restoreCollectionHistorySnapshot({videoSubKind:'Сериал'},96);
  assert.equal(ctx.progFilter,'all');
  assert.equal(ctx.animeSubKind,'Все');
  assert.equal(ctx.videoSubKind,'Сериал');
  assert.deepEqual([fields.sortSelect.value,ctx.colGroupFranchises,ctx.view],['yearAsc',true,'list']);
  ctx.restoreCollectionHistorySnapshot({sort:'wrong',groupFranchises:'false',view:'wrong'},96);
  assert.deepEqual([fields.sortSelect.value,ctx.colGroupFranchises,ctx.view],['yearAsc',true,'list']);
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
      tag, cls, textContent, style: {}, children: [], classList: { toggle() {}, add() {}, remove() {} },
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
  load('app.js', 'function splitCsvRow(', 'function runParserSelfTests(');
  load('app.js', 'function mergeTwoDuplicateItems', 'function detectCollectionDuplicateGroups');
  load('app.js', 'function hasExternalCatalogId(', 'function getLinkAttemptsMap');
  function check(id: string) {
    const input = elements.find(node => node.id === id);
    input.checked = true;
    input.onchange();
  }
  const replace = () => elements.find(node => node.className === 'import-mode-switch').children[1].onclick();
  const control = (id: string) => [...elements].reverse().find(node => node.id === id);
  const select = (id: string, value: string) => {
    const node = control(id);
    assert.ok(node, id);
    node.value = value;
    node.onchange();
  };
  return {s, get, data, db, messages, check, replace, select, control, load};
}

test('Табличный импорт различает повтор, первый просмотр, чтение и планы', async () => {
  const {s} = await importHarness();
  const values = [
    ['rewatching', 'Пересматриваю'], ['re_reading', 'Пересматриваю'],
    ['ПЕРЕЧИТЫВАЮ', 'Пересматриваю'], ['повторный просмотр', 'Пересматриваю'],
    ['Смотрю / Читаю', 'Смотрю/Читаю'], ['watching', 'Смотрю/Читаю'],
    ['plan-to-read', 'В планах'], ['on_hold', 'Отложено'],
    ['1', 'Смотрю/Читаю'], ['2', 'В планах'], ['3', 'Просмотрено/Прочитано'],
    ['4', 'Отложено'], ['5', 'Брошено']
  ];
  const rows = s.parseKinopoiskContent(['Название;Статус;Просмотрено;Всего серий;Избранное',
    ...values.map(([value], i) => 'Тест ' + i + ';' + value + ';3;12;Не добавлено')].join('\n'));
  assert.equal(rows.length, values.length);
  values.forEach(([value, expected], index) => {
    const row = rows[index];
    assert.equal(row.status, expected, value);
    assert.equal(row.needsReview, false, value);
    assert.equal(row.fav, false, value);
    assert.equal(row.watchedEps, expected === 'Просмотрено/Прочитано' ? 12 : 3, value);
  });
});

test('Нераспознанный статус требует проверки даже при наличии оценки и IMDb ID', async () => {
  const {s} = await importHarness();
  for (const status of ['Не в избранном', 'не любимое', 'не просмотрено', 'not watching', 'смотрю и бросил', 'unplanned', 0]) {
    const row = s.buildKinopoiskCandidateFromRecord({
      title: 'Тест', status, rating: 9, imdbId: 'tt1234567', date: '20.08.2022', eps: 12, watchedEps: 3
    });
    assert.equal(row.needsReview, true, String(status));
    assert.equal(row.fav, false, String(status));
    assert.equal(row.status, 'В планах');
    assert.equal(row.watchedEps, 3);
    assert.equal(row.completedAt, 0);
    assert.equal(row.rating, '9');
  }
  const favorite = s.buildKinopoiskCandidateFromRecord({ title: 'Тест', status: 'Любимое' });
  assert.equal(favorite.fav, true);
  assert.equal(favorite.status, 'В планах');
  assert.equal(favorite.needsReview, true);
});

test('CSV проверяет исходные числа до округления, ограничения прогресса и назначения статуса', async () => {
  const {s} = await importHarness();
  const [invalid, conflict, valid] = s.parseKinopoiskContent([
    'Название;Моя оценка;Просмотрено;Всего серий;Томов;Пересмотров;Длительность;Рейтинг',
    'Ошибки;17;-2;12,5;2,1;-1;-5 мин;11',
    'Нужно уточнить;8;13;12;;;;',
    'Норма;8,5;3 из 12;;4;2;25 мин;7,42'
  ].join('\n'));
  assert.equal(invalid._invalidNumbers, true);
  assert.equal(invalid.needsReview, true);
  assert.equal(invalid.status, 'В планах');
  assert.equal(invalid.rating, '');
  assert.equal(invalid.extRating, '');
  for (const key of ['watchedEps', 'eps', 'vols', 'rewatchCount', 'dur']) assert.equal(invalid[key], 0, key);
  assert.equal(conflict.needsReview, true);
  assert.equal(conflict.eps, 0);
  assert.equal(conflict.watchedEps, 13);
  assert.equal(valid.needsReview, false);
  assert.deepEqual([valid.rating, valid.extRating, valid.eps, valid.vols, valid.rewatchCount, valid.dur],
    ['8.5', '7.42', 12, 4, 2, 25]);
  const [unrated] = s.parseKinopoiskContent('Название;Оценка;Статус;Просмотрено\nТест;—;Смотрю;3/12');
  assert.deepEqual([unrated.rating, unrated.watchedEps, unrated.eps, unrated.needsReview], ['', 3, 12, false]);
});

test('Загрузка файла Anixart переводит баллы один раз, сохраняет тома, повторы и неизвестный статус 0', async () => {
  const {s, messages} = await importHarness();
  const app = read('app.js');
  vm.runInContext(app.slice(app.indexOf('window.handleUniversalFileImport = async'), app.indexOf('function itemCompletenessScore(')), s);
  let rows: any[] = [];
  s.FileReader = class {
    result = '';
    onload = () => {};
    readAsText(file: {text: string}) { this.result = file.text; this.onload(); }
  };
  s.sha256Hex = async () => 'fp';
  s.previewAndExecuteImport = (input: any[]) => { rows = input; };
  const load = (name: string, text: string) => s.handleUniversalFileImport({target: {files: [{name, text}]}});
  await load('Anixart.csv', 'Название;Статус;Оценка;Просмотрено\nТест;Смотрю;1;2/10');
  assert.deepEqual(messages, []);
  assert.deepEqual([rows[0].rating, rows[0].eps, rows[0].watchedEps], ['2', 10, 2]);
  await load('Anixart.json', JSON.stringify([{title_ru: 'Тест JSON', my_vote: 2, profile_list_status: 0, rewatches: 3, volumes: 7}]));
  assert.deepEqual(messages, []);
  const [json] = rows;
  assert.deepEqual([json.title, json.rating, json.rewatchCount, json.vols, json.needsReview, json.status],
    ['Тест JSON', '4', 3, 7, true, 'В планах']);
});

test('Строки Anixart без заголовка сохраняют первую запись, повтор и отдельное избранное', async () => {
  const {s} = await importHarness();
  const rows = s.parseKinopoiskContent('1 / Один / One / — / Rewatching / В избранном / 9\n' +
    '2 / Два / Two / — / Не знаю / Не в избранном / 7');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].status, 'Пересматриваю');
  assert.equal(rows[0].fav, true);
  assert.equal(rows[0].rating, '9');
  assert.equal(rows[1].fav, false);
  assert.equal(rows[1].needsReview, true);
  assert.equal(rows[1].status, 'В планах');
});

test('Список оценок без статуса сохраняет завершение, дата правки не подменяет дату просмотра', async () => {
  const {s} = await importHarness();
  const [rated] = s.parseKinopoiskContent('Название\tМоя оценка\tДата\nТест\t8\t15.11.2023');
  assert.equal(rated.status, 'Просмотрено/Прочитано');
  assert.equal(rated.needsReview, false);
  assert.equal(new Date(rated.completedAt).getFullYear(), 2023);
  const [noDate] = s.parseKinopoiskContent('Название;Моя оценка;updated_at\nТест;8;2023-10-11');
  assert.equal(noDate.completedAt, 0);
});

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
  for (const bad of [null, {}, {title: ' '}, {...film, deleted:true}, {...film, title:'Повтор номера'},
    {...film, id:111, fav:'нет'}, {...film, id:112, mal:-4}, {...film, id:113, lists:'Ошибка'}]) {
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
  const badgeCharImg = 'data:image/png;base64,' + 'YWJj'.repeat(100);
  const items = [{...film, badgeCharImg, badgeCharName:'Анна', tmdbCollectionId:'123'}, {...film, id:15, title:'Другое название', tmdb:'movie/15', tmdbCollectionId:'123'}];
  const payload = s.KirokuEngine.buildFullBackupPayload({ items, profile:{name:'Новый', showMyNotes:false} });
  s.onPreview = () => { replace(); check('importRestoreProfile'); };
  await s.previewJsonBackup(payload, '');
  assert.equal(s.items.length, 2);
  assert.equal(s.KirokuEngine.computeFranchiseStats(s.items).totalFranchises, 1);
  const restored = s.items.find((row: any) => row.title === film.title);
  assert.equal(restored.badgeCharImg, badgeCharImg);
  assert.equal(restored.badgeCharName, 'Анна');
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

test('Некорректные числа в копии не допускают замены, добавление сохраняет личный прогресс', async () => {
  const {s, get, replace} = await importHarness();
  s.items = [film];
  const raw = { version: 4, items: [{ ...series, watchedEps: 17, rating: 12, dur: -3, rewatchCount: -1, vols: 1.5, extRating: '8,75' }] };
  s.onPreview = replace;
  await s.previewJsonBackup(raw, '');
  assert.equal(get('dlgOk').disabled, true);
  assert.equal(s.items.length, 1);
  s.onPreview = null;
  await s.previewJsonBackup(raw, '');
  const row = s.items.find((i: any) => i.id === series.id);
  assert.equal(row.needsReview, true);
  assert.equal(row.watchedEps, 17);
  assert.equal(row.eps, 0);
  assert.equal(row.rating, '');
  assert.equal(row.extRating, '8.75');
  assert.equal(row.dur + row.vols + row.rewatchCount, 0);
  assert.equal('_invalidNumbers' in row, false);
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
    _addModalSessionState: {}, _cloudSessionToken: 1,
    criteriaActiveInForm: false, num: Number,
    DF: ['inputTitle'], $: (id: string) => id === 'inputTitle' ? input : { value: '', style: {} },
    posterValue: '', syncExtSrcSelectFromValue() {}, afHint() {}, starPaint() {}, catFields() {}, pvDraw() {}, toast() {}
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

async function editorHarness() {
  const {s, get, data, messages} = await importHarness();
  const ui = read('app_modals.js');
  const noop = () => {};
  let saves = 0;
  Object.assign(s, {
    setTimeout: noop, setPoster: noop, posterValue: '', getUserListsForItem: () => [],
    getMangaSubKind: () => '', syncExtSrcSelectFromValue: noop, setAddFormManualMode: noop,
    afHint: noop, starPaint: noop, catFields: noop, pvDraw: noop, criteriaActiveInForm: false,
    parseTags: (text: string) => text.split(',').filter(Boolean),
    stripSystemManualFromLists: (values: string[]) => values, isManualItemEditable: s.KirokuEngine.isManualTitleItem,
    isCurrentStorageSession: () => true, isAccountDeletionInProgress: () => false,
    num: Number, closeAll: noop, cloudSave: () => { saves++; },
  });
  s.setPoster = (value: string) => { s.posterValue = value || ''; };
  get('addSysTagsBtn').classList.remove = noop;
  for (const [, id] of html.matchAll(/type="number" id="(input\w+)"/g)) {
    const node = get(id);
    node.focus = () => { s.focused = id; };
    node.scrollIntoView = noop;
    node.after = (hint: any) => { node.error = hint.textContent; get(hint.id).remove = () => { delete node.error; }; };
    node.getAttribute = (key: string) => node[key];
    node.setAttribute = (key: string, value: string) => { node[key] = value; };
    node.removeAttribute = (key: string) => { delete node[key]; };
  }
  vm.runInContext(ui.slice(ui.indexOf('const LBL ='), ui.indexOf('Object.entries(LBL)')) +
    ui.slice(ui.indexOf('let _addModalSessionState ='), ui.indexOf("$('addModal').addEventListener('input', draftSave)")) +
    ui.slice(ui.indexOf('let saving = false'), ui.indexOf('const toList =')), s);
  return {s, get, messages, data, countSaves: () => saves};
}

test('Открытая форма меняет только отредактированные поля и не возвращает удалённый тайтл', async () => {
  const {s, get, messages, countSaves} = await editorHarness();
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
  assert.equal(countSaves(), 1);
  assert.match(messages.at(-1) || '', /удалена/);
});

test('Редактор проверяет числа до округления, показывает ошибку у поля и не сохраняет неверные данные', async () => {
  const {s, get, countSaves} = await editorHarness();
  s.items = [{ ...series, tmdb: '', isManual: true }];
  for (const [id, value] of [
    ['inputYear', '1899'], ['inputYear', '2000.5'], ['inputRating', '0'], ['inputRating', '17'],
    ['inputRating', '7.56'], ['inputExtRating', '9.999'], ['inputEps', '-3'], ['inputWatchedEps', '1.5'],
    ['inputWatchedEps', '11'], ['inputVols', '2.1'], ['inputDur', '-5'], ['inputDur', ''],
    ['inputRewatchCount', '-1'], ['inputRewatchCount', '101']
  ]) {
    s.openAdd(s.items[0]);
    s.focused = '';
    const input = get(id);
    input.value = value;
    input.validity = { badInput: !value };
    await get('saveItemBtn').onclick();
    assert.equal(s.focused, id, id + ' ' + value);
    assert.equal(input['aria-invalid'], 'true');
    assert.ok(input.error);
    assert.equal(countSaves(), 0);
    input.validity = {};
  }
  get('inputRewatchCount').value = '100';
  get('inputRating').value = '9.9';
  get('inputExtRating').value = '8.99';
  await get('saveItemBtn').onclick();
  assert.equal(get('inputRewatchCount').error, undefined);
  assert.equal(countSaves(), 1);
  assert.equal(s.items[0].rewatchCount, 100);
  assert.equal(s.items[0].rating, '9.9');
  assert.equal(s.items[0].extRating, '8.99');
  const validate = s.KirokuEngine.validateEditorNumbers;
  assert.deepEqual(validate({rating: '1,5', eps: 0, watchedEps: 25, dur: null, year: ''}), {});
  assert.deepEqual(Object.keys(validate({rating: [7], extRating: true, eps: '1e100', vols: 'NaN', dur: Infinity})),
    ['rating', 'extRating', 'eps', 'vols', 'dur']);
});

test('Число томов можно очистить, обнулить или заменить. Чужая правка не теряется', async () => {
  const {s, get} = await editorHarness();
  const manga = { id: 22, title: 'Манга', category: 'Манга', isManual: true, vols: 6, status: 'В планах' };
  for (const value of ['', '0', '3', '6']) {
    s.items = [{ ...manga }];
    s.openAdd(s.items[0]);
    if (value === '6') s.items[0].vols = 12;
    get('inputVols').value = value;
    await get('saveItemBtn').onclick();
    assert.equal(s.items[0].vols, value === '6' ? 12 : Number(value));
  }
});

test('Черновик хранит галочки и ссылку, исключает файл и остаётся при правке другой записи', async () => {
  const {s, get, data, messages} = await editorHarness();
  s.openAdd(null);
  get('inputTitle').value = 'Новая манга';
  get('inputCategory').value = 'Манга';
  get('inputKind').value = 'Манхва';
  get('inputFavHeart').checked = true;
  get('inputOngoing').checked = true;
  s.posterValue = get('inputPoster').value = 'data:image/png;base64,private';
  s.draftSave();
  const draft = data.get('draft_local_user')!;
  assert.ok(draft && !draft.includes('private'));
  s.items = [{ ...series }];
  s.openAdd(s.items[0]);
  await get('saveItemBtn').onclick();
  assert.equal(data.get('draft_local_user'), draft);
  s.openAdd(null);
  s.draftRestore();
  assert.equal(get('inputFavHeart').checked, true);
  assert.equal(get('inputOngoing').checked, true);
  assert.equal(get('inputKind').value, 'Манхва');
  assert.equal(s.posterValue, '');
  assert.match(messages.at(-1)!, /постер заново/);
  s.posterValue = 'https://example.org/poster.jpg';
  get('inputOngoing').checked = false;
  s.draftSave();
  s.openAdd(null);
  s.draftRestore();
  assert.equal(s.posterValue, 'https://example.org/poster.jpg');
  assert.equal(get('inputOngoing').checked, false);
});

test('После очистки тома не возвращаются из каталога, облачной упаковки и резервной копии', async () => {
  const {s, get} = await editorHarness();
  const app = read('app.js');
  s.cleanYoutubeId = () => '';
  vm.runInContext(app.slice(app.indexOf('function applyCatalogMatchToItem('), app.indexOf('function dedupImportCandidatesList(')), s);
  const manga = { id: 22, title: 'Манга', category: 'Манга', isManual: true, cardSource: 'Вручную', mal: 222, status: 'В планах' };
  const match = { ...manga, vols: 6 };
  const legacy = { ...manga, vols: 0 };
  s.applyCatalogMatchToItem(legacy, match);
  assert.equal(legacy.vols, 0);
  const external = {...legacy, isManual:false, cardSource:'Jikan'};
  s.applyCatalogMatchToItem(external, {...match, isManual:false, cardSource:'Jikan'});
  assert.equal(external.vols,6);
  legacy.vols = 6;
  s.items = [legacy];
  s.openAdd(legacy);
  get('inputVols').value = '';
  await get('saveItemBtn').onclick();
  const packed = s.KirokuEngine.sanitizeItemForChunk(s.items[0]);
  assert.equal(packed.vols, undefined);
  assert.equal(packed.volsCleared, true);
  const backup = s.KirokuEngine.buildFullBackupPayload({ items: [packed] });
  s.items = [];
  await s.previewJsonBackup(backup, '');
  const restored = s.items[0];
  assert.equal(restored.volsCleared, true);
  s.applyCatalogMatchToItem(restored, match);
  assert.equal(restored.vols, 0);
  const label = () => s.KirokuEngine.formatOngoingDurationSummary(s.items[0], { volumes: 6 }).episodesLabel;
  assert.match(label(), /\? т\./);
  s.openAdd(restored);
  get('inputVols').value = '3';
  await get('saveItemBtn').onclick();
  assert.equal(s.items[0].volsCleared, undefined);
  assert.match(label(), /3 т\./);
});

test('Сердечко и отмена не меняют прогресс, новый комикс сохраняет выпуски и тома', async () => {
  const {s} = await importHarness();
  const catalog = read('app_catalog.js');
  const first = { ...series, kind: 'title', watchedEps: 3, needsReview: true, fav: false };
  Object.assign(s, {
    items: [first], adding: new Set(), getCatalogLookupIndex: () => ({}), has: () => false,
    findInCollectionWithIndex: (input: any) => s.items.find((row: any) => row.title === input.title),
    getStatusLabelForCategory: (status: string) => status, cloudSave() {},
    toast(_message: string, _err: boolean, action: any) { s.undo = action?.fn; }
  });
  vm.runInContext(catalog.slice(catalog.indexOf('async function quickAdd('), catalog.indexOf('let _qaMenuHideTimer')), s);
  await s.quickAdd({ ...series, eps: 20 }, 'Любимое');
  assert.equal(first.status, series.status);
  assert.equal(first.watchedEps, 3);
  assert.equal(first.eps, 10);
  assert.equal(first.needsReview, true);
  assert.equal(first.fav, true);
  s.items[0] = { ...first, watchedEps: 4 };
  s.undo();
  assert.equal(s.items[0].fav, false);
  assert.equal(s.items[0].watchedEps, 4);
  const added = await s.quickAdd({ title: 'Хранители', category: 'Манга', subKind: 'Комикс', src: 'Комиксы', eps: 12, vols: 1 }, 'Любимое');
  assert.equal(added.status, 'В планах');
  assert.equal(added.fav, true);
  assert.equal(added.completedAt, 0);
  assert.equal(added.watchedEps, 0);
  assert.equal(added.eps, 12);
  assert.equal(added.vols, 1);
  await s.quickAdd(added, 'Любимое');
  assert.equal(added.fav, false);
  s._cloudSessionToken++;
  s.undo();
  assert.equal(added.fav, false);
});

test('«Разобрать» требует явного выбора, учитывает отмену и не ставит дату старым записям', async () => {
  const {s, get} = await importHarness();
  const ui = read('app.js');
  const first = { ...series, needsReview: true };
  const second = { ...film, needsReview: true };
  const selection = new Set([99]);
  Object.assign(s, {
    items: [first, second], reviewSelSet: selection, safePosterUrl: () => '', catLabel: () => '',
    batchSaveItems: async () => ({ localSaved: true, synced: true }), uiConfirm: async () => false,
    startCatalogLinkingForList() { assert.fail('Связывание без выбора'); }
  });
  vm.runInContext(ui.slice(ui.indexOf('function renderReviewItemsTab('), ui.indexOf('function renderStatusAndCategoryBanner(')), s);
  s.renderReviewItemsTab();
  const [, bar, , list] = get('reviewItemsBox').children;
  const [all, none, status, link, approve, remove] = bar.children;
  assert.equal(selection.size, 0);
  assert.ok([none, status, link, approve, remove].every(node => node.disabled));
  await link.onclick();
  await approve.onclick();
  assert.ok(first.needsReview && second.needsReview);
  all.onclick();
  await approve.onclick();
  assert.ok(first.needsReview && second.needsReview);
  none.onclick();
  const box = list.children[0].children[0];
  box.checked = true;
  box.onchange();
  status.value = 'Просмотрено/Прочитано';
  await status.onchange();
  assert.equal(first.needsReview, false);
  assert.equal(first.watchedEps, first.eps);
  assert.ok(!s.items[0].completedAt);
  assert.equal(second.needsReview, true);
});

test('График завершений не подменяет неизвестную дату временем добавления или изменения', async () => {
  const {s} = await importHarness();
  const catalog = read('app_catalog.js');
  vm.runInContext(catalog.slice(catalog.indexOf('function isCompletedItem('), catalog.indexOf('function buildProgressChartNode(')), s);
  const now = new Date(2026, 4, 1, 21).getTime();
  const record = { ...film, status: 'Просмотрено/Прочитано', updatedAt: now, addedAt: now };
  const chart = s.computeProgressChartData([record, { ...record, completedAt: now }], now);
  assert.equal(chart.totalDone, 2);
  assert.equal(chart.months.at(-1).added, 2);
  assert.equal(chart.months.at(-1).completed, 1);
});

test('В новинки комиксов попадают только два последних календарных года, страницы не превращаются в выпуски', async () => {
  const {s} = await importHarness();
  const catalog = read('app_catalog.js');
  const year = new Date().getFullYear();
  Object.assign(s, {
    CURATED_COMICS_DB: [{ title: 'Старый', year: String(year - 3) }],
    interleaveAndDedupCatalogLists: (lists: any[][]) => lists.flat(),
    verifyCatalogItemMatchesFilters: () => true,
    ruJson: async (url: string) => {
      s.url = url;
      return { items: [year - 1, year - 2, year, year + 1, ''].map(publishedDate => ({
        volumeInfo: { title: 'Книга ' + publishedDate, publishedDate, pageCount: 280, imageLinks: {thumbnail: 'https://example.org/a.jpg'} }
      })) };
    }
  });
  vm.runInContext(catalog.slice(catalog.indexOf('async function fetchCatalogComics('), catalog.indexOf('function mapTmdbSingle(')), s);
  const result = await s.fetchCatalogComics(1, '', 'new');
  assert.deepEqual(Array.from(result, (x: any) => Number(x.year)), [year, year - 1]);
  assert.ok(result.every((item: any) => !item.eps && !item.vols));
  assert.match(s.url, /orderBy=newest/);
});

test('Давний импорт не получает дату правки или выдуманные итоги при повторе', async () => {
  const {s} = await importHarness();
  const ui = read('app.js');
  const results: any[] = [];
  s.previewAndExecuteImport = (rows: any[]) => results.push(...rows);
  vm.runInContext(ui.slice(ui.indexOf('async function previewShikimoriJson('), ui.indexOf('function parseKinopoiskDate(')), s);
  await s.previewShikimoriJson([
    { target_id: 1, mal_id: 101, title: 'Проверка', status: 'completed', episodes: 12, updated_at: '2021-08-03' },
    { target_id: 2, title: 'Повтор', status: 'rewatching', episodes: 3, completed_at: '2024-02-29' }
  ], '');
  assert.equal(results[0].completedAt, 0);
  assert.equal(results[0].shikiId, 1);
  assert.equal(results[0].mal, 101);
  assert.equal(results[0].watchedEps, 12);
  assert.equal(results[1].eps, 0);
  assert.equal(results[1].watchedEps, 3);
  assert.equal(s.KirokuEngine.formatCollectionDateInput(results[1].completedAt), '2024-02-29');
  const manga: Record<string, string> = {
    manga_title: 'Книга', manga_mangadb_id: '13', my_status: 'Completed', my_rereading: '1',
    manga_volumes: '0', my_read_volumes: '4', manga_chapters: '25', my_read_chapters: '3', my_finish_date: '2023-02-29'
  };
  s.DOMParser = class {
    parseFromString() {
      const row = { querySelector: (key: string) => ({textContent: manga[key]}) };
      return {querySelector: () => null, querySelectorAll: (key: string) => key === 'manga' ? [row] : []};
    }
  };
  await s.previewMalXml('', '');
  assert.equal(results[2].status, 'Пересматриваю');
  assert.equal(results[2].watchedEps, 3);
  assert.equal(results[2].vols, 4);
  assert.equal(results[2].completedAt, 0);
});

test('Оценка без года не меняет ни одну «Дюну» до выбора версии и разрешения обновления', async () => {
  for (const years of [[1984, 2021], [2021, 1984]]) {
    const {s, get, check, select, control} = await importHarness();
    s.items = years.map(year => ({ ...film, id: year, title: 'Дюна', year, tmdb: 'movie/' + year }));
    const rows = s.parseKinopoiskContent('Название;Моя оценка\nДюна;7');
    const run = () => s.previewAndExecuteImport(rows, 'Кинопоиск', 'fp');
    await run();
    assert.ok(control('importMatch0'));
    assert.equal(get('dlgOk').disabled, true);
    assert.ok(s.items.every((it: any) => !it.rating));
    s.onPreview = () => {
      select('importMatch0', 'item:2021');
      assert.equal(get('dlgOk').disabled, true);
      check('importUpdateMatches');
    };
    await run();
    assert.equal(s.items.find((it: any) => it.year === 2021).rating, '7');
    assert.equal(s.items.find((it: any) => it.year === 1984).status, 'В планах');
    assert.equal(s.items.length, 2);
    assert.equal(rows[0].year, '');
  }
});

test('Выбор категории, заголовков и шкалы обратим, повторный импорт не удваивает баллы', async () => {
  const {s, get, select, check, control} = await importHarness();
  const text = 'Годзилла;Godzilla;2014;4\nТвоё имя / Your Name;Kimi;2016;2';
  const table = {text};
  s.setTimeout = () => {};
  s.onPreview = () => {
    assert.equal(control('importHasHeader').checked, false);
    check('importHasHeader');
    assert.match(get('dlgText').textContent, /Всего записей — 1/);
    const header = control('importHasHeader');
    header.checked = false;
    header.onchange();
    select('importCategory', 'Манга');
    select('importCategory', '');
    for (const scale of ['5','10','5']) select('importRatingScale', scale);
  };
  const run = () => s.previewAndExecuteImport(s.parseKinopoiskContent(text, table), 'Таблица', 'fp', false, null, {table});
  await run();
  assert.deepEqual(Array.from(s.items, (x: any) => [x.title, x.category, x.rating, x.year]), [
    ['Годзилла', 'Фильм', '8', '2014'], ['Твоё имя / Your Name', 'Фильм', '4', '2016']
  ]);
  s.onPreview = null;
  await run();
  assert.equal(get('dlgOk').disabled, true);
  assert.match(get('dlgText').textContent, /уже загружался/);
  assert.equal(s.items.length, 2);
});

test('Тип каждой строки и оценки одинаковы в CSV и TSV при смене имени файла', async () => {
  const {s, load} = await importHarness();
  load('app.js', 'window.handleUniversalFileImport = async', 'function itemCompletenessScore(');
  s.sha256Hex = async () => 'fp';
  s.FileReader = class {
    result = '';
    onload = () => {};
    readAsText(file: {text: string}) { this.result = file.text; this.onload(); }
  };
  const readRows = async (name: string, text: string) => {
    let output: any[] = [];
    s.previewAndExecuteImport = (rows: any[]) => { output = rows; };
    await s.handleUniversalFileImport({target: {files: [{name, text}]}});
    return Array.from(output, (x: any) => [x.title, x.category, x.rating]);
  };
  for (const name of ['copy.csv', 'anixart.csv', 'anime.tsv']) {
    const sample = 'Название;Тип;Статус;Избранное;Оценка\nОдин;Фильм;В планах;Да;2\nДва;Сериал;Смотрю;;1\nТри;Аниме;Просмотрено;;4';
    const rows = await readRows(name, name.endsWith('tsv') ? sample.replaceAll(';', '\t') : sample);
    assert.deepEqual(rows, [['Один','Фильм','2'], ['Два','Сериал','1'], ['Три','Аниме','4']]);
  }
});

test('Повреждённые JSON и XML останавливаются до предпросмотра, без перехода к простому списку', async () => {
  const {s, messages, load} = await importHarness();
  s.items = [film];
  load('app.js', 'window.handleUniversalFileImport = async', 'function itemCompletenessScore(');
  load('app.js', 'async function previewShikimoriJson(', 'function splitCsvRow(');
  s.FileReader = class {
    result = '';
    onload = () => {};
    readAsText(file: {text: string}) { this.result = file.text; this.onload(); }
  };
  s.DOMParser = class { parseFromString() { return {querySelector: () => ({})}; } };
  s.sha256Hex = async () => 'fp';
  s.previewAndExecuteImport = () => assert.fail('Не должно быть предпросмотра');
  for (const [name,text] of [['copy.json','{\n"items":[\n{"title":"Test"}'], ['mal.xml','<myanimelist>']]) {
    await s.handleUniversalFileImport({target: {files: [{name, text}]}});
    assert.match(messages.at(-1)!, /повреждён/);
    assert.deepEqual(s.items, [film]);
  }
});

test('В одном файле отличающиеся оценки сохраняются отдельно до выбора, одинаковые строки объединяются', async () => {
  const {s, select, get} = await importHarness();
  const rows = [
    { ...film, rating: '6', myNote: 'Слева', lists: ['А'] },
    { ...film, rating: '8', myNote: 'Справа', lists: ['Б'] },
    { ...film, rating: '8', myNote: 'Справа', lists: ['Б'] }
  ];
  s.onPreview = () => {
    assert.match(get('dlgText').textContent, /Добавится — 2/);
    select('importValues1', 'incoming');
    assert.match(get('dlgText').textContent, /Добавится — 1/);
  };
  await s.previewAndExecuteImport(rows, 'Таблица');
  assert.equal(s.items.length, 1);
  assert.equal(s.items[0].rating, '8');
  assert.equal(s.items[0].myNote, 'Слева\nСправа');
  assert.deepEqual([...s.items[0].lists], ['А','Б']);
  assert.equal(rows[0].myNote, 'Слева');
});

test('Shikimori запрашивает только отсутствующие номера, учитывает повторы, посторонние и пустые карточки', async () => {
  const {s, load, get} = await importHarness();
  load('app.js', 'async function readShikimoriList(', '// ---------- Навигация и поддержка кнопки');
  const pages = Array.from({length:50}, (_,i) => ({target_id:i + 1, status:'watching', episodes:3, score:7}));
  let fallback = '';
  s.shiki = async (url: string) => {
    if (url.includes('/users/')) return {id: 20};
    if (url.includes('user_rates')) return url.includes('Anime') && url.endsWith('page=1') ? pages : [];
    fallback = url;
    return [{id:2, name:'Вторая'}, {id:3, name:'Третья'}];
  };
  s.shikiGraphQL = async () => ({animes:[{id:'1', malId:'222', name:'Первая'}, {id:2}, {id:999, name:'Мимо'}]});
  const result = await s.readShikimoriList(20, 'Anime', () => true);
  assert.equal(result.rates.length, 50);
  assert.equal(result.details.size, 3);
  assert.equal(result.details.get(1).malId, '222');
  assert.equal(fallback, '/api/animes?ids=' + pages.slice(1).map(x => x.target_id).join(',') + '&limit=49');
  assert.match(result.warnings[0], /47/);
  const dlg = s.dlgOpen;
  s.dlgOpen = async () => {
    s.dlgOpen = dlg;
    return {p:'shiki', n:'Тест'};
  };
  await get('shikiImportBtn').onclick();
  assert.match(get('dlgText').textContent, /Получено — 50. Распознано — 3. Не загружено — 47/);
  assert.equal(s.items[0].rating, '7');
  assert.equal(s.items[0].watchedEps, 3);
});

test('Shikimori читает одиннадцатую страницу, останавливается при повторе или ошибке и предупреждает', async () => {
  const {s, load} = await importHarness();
  load('app.js', 'async function readShikimoriList(', "if ($('shikiImportBtn'))");
  const rate = (target_id: number) => ({ target_id });
  s.shiki = async (url: string) => {
    const page = Number(url.split('page=')[1]);
    return page <= 10 ? Array.from({length:1000}, (_,i) => rate((page-1)*1000+i+1)) : page === 11 ? [rate(10001)] : [];
  };
  s.shikiGraphQL = async (_q: string, {ids}: {ids:string}) => ({mangas:ids.split(',').map(id => ({id, name:'Том ' + id}))});
  const readList = () => s.readShikimoriList(1, 'Manga', () => true);
  const result = await readList();
  assert.equal(result.details.size, 10001);
  assert.equal(result.warnings.length, 0);
  s.shiki = async () => [rate(2)];
  assert.match((await readList()).warnings[0], /нет новых номеров/);
  s.shiki = async () => { throw new Error('offline'); };
  assert.match((await readList()).warnings[0], /не получена страница/);
});

test('AniList сохраняет дату и прогресс повтора, запоздалый ответ обоих сервисов не открывает чужой импорт', async () => {
  const {s, load, get} = await importHarness();
  load('app.js', 'async function readShikimoriList(', '// ---------- Навигация и поддержка кнопки');
  let platform = 'anilist';
  s.dlgOpen = async () => ({p:platform, n:'Тест'});
  const calls: any[] = [];
  s.previewAndExecuteImport = (...args: any[]) => calls.push(args);
  const entry = { media:{ id:10, episodes:12, title:{romaji:'Тест'} }, progress:2, score:8, repeat:3,
    notes:'Личная заметка', status:'REPEATING', completedAt:{year:2024,month:3,day:1} };
  s.fetchAniListGraphQL = async (_q:string, {t}:any) => ({data:{MediaListCollection:{lists:[{entries:t === 'ANIME' ? [entry, {}] : []}]}}});
  await get('shikiImportBtn').onclick();
  assert.equal(calls.length, 1);
  const [rows,,,,,info] = calls[0];
  assert.equal(rows.length, 1);
  assert.equal(info.total, 2);
  assert.match(info.incomplete, /название/);
  assert.deepEqual([rows[0].rewatchCount, rows[0].watchedEps, rows[0].myNote], [3,2,'Личная заметка']);
  assert.equal(s.KirokuEngine.formatCollectionDateInput(rows[0].completedAt), '2024-03-01');
  s.fetchAniListGraphQL = s.shiki = async () => { s._cloudSessionToken++; return {id:1}; };
  await get('shikiImportBtn').onclick();
  platform = 'shiki';
  await get('shikiImportBtn').onclick();
  assert.equal(calls.length, 1);
});

async function linkHarness() {
  const harness = await importHarness();
  const {s, load, messages} = harness;
  Object.assign(s, {
    fix:vm.runInContext('fix',s), _cloudSaveTimers:new Map(), uncertainMatchesQueue:[], structuredClone, cleanYoutubeId:() => '',
    updateSingleItemCardInDOM() {}, getCloudDocId:(it:any) => 'local_user_' + it.id,
    batchSaveItems:async () => ({synced:true,localSaved:true}),
    toast:(msg:string, _bad:boolean, action:any) => {
      messages.push(msg);
      if (action?.label.includes('Отменить')) s.undo = action.fn;
    }
  });
  load('app.js', 'function itemCompletenessScore(', 'function mergeTwoDuplicateItems(');
  load('app.js', 'function detectCollectionDuplicateGroups(', 'function hasExternalCatalogId(');
  load('app.js', 'function getLinkAttemptsMap(', 'function dedupImportCandidatesList(');
  load('app.js', 'function updateCatalogLinkProgressUI(', "if ($('cleanupAndEnrichBtn'))");
  return harness;
}

test('Снимок перед объединением и отмена касаются только выбранных записей и того же профиля', async () => {
  for (const change of ['соседняя запись', 'объединённая запись', 'профиль']) {
    const {s, db} = await linkHarness();
    const a = s.fix({...film, id:1, rating:'5', myNote:'А'});
    const b = s.fix({...film, id:2, rating:'9', myNote:'Б'});
    const other = s.fix({...film, id:3, title:'Ещё один фильм'});
    s.items = [a,b,other];
    const result = await s.commitDuplicateGroupsMerge([[a,b]], {preferred:new Set([b])});
    assert.equal(result.ok, true);
    assert.ok(db.get('weeklyAutoBackups_local_user')?.length);
    assert.ok(s._recentlyDeletedIds.has('1'));
    const winner = s.items.find((x:any) => x.id === 2);
    assert.equal(winner.myNote, 'Б\nА');
    assert.equal(winner.rating, '9');
    other.myNote = 'Свежая правка';
    if (change === 'профиль') s._cloudSessionToken++;
    if (change === 'объединённая запись') winner.myNote = 'Новая заметка';
    await s.undo();
    assert.equal(other.myNote, 'Свежая правка');
    assert.equal(s.items.length, change === 'соседняя запись' ? 3 : 2);
    if (change === 'соседняя запись') {
      assert.equal(s.items.find((it:any) => it.id === 1).myNote, 'А');
      assert.equal(s.items.find((it:any) => it.id === 2).myNote, 'Б');
      assert.ok(!s._recentlyDeletedIds.has('1'));
    } else assert.ok(s.items.includes(winner));
  }
});

test('Поиск в фоне не удаляет повторы и не меняет записи после сбоя, редактирования или смены профиля', async () => {
  for (const mode of ['нет сети','смена профиля','правка','дубль','одна запись','нет номера']) {
    const {s, messages} = await linkHarness();
    const item = s.fix({id:1, title:'Проверка', category:'Аниме', eps:12, watchedEps:3, status:'Пересматриваю',
      rating:'9', rewatchCount:2, needsReview:true, myNote:'А', lists:['Б']});
    s.items = [item];
    const match = {aniId:mode === 'нет номера' ? 0 : 33, title:'Проверка', category:'Аниме', format:'TV', eps:12};
    if (mode === 'дубль') s.items.push(s.fix({...match, id:2}));
    s.findCatalogMatchForItem = async () => {
      if (mode === 'нет сети') throw Error('offline');
      if (mode === 'смена профиля') {
        s._cloudSessionToken++;
        s.items = [{...item, title:'Другой профиль'}];
      }
      if (mode === 'правка') item.myNote = 'Правка';
      return {confident:true, match, candidates:[match]};
    };
    await s.startCatalogLinkingForList([item], true);
    const it = s.items[0];
    assert.equal(it.aniId || 0, mode === 'одна запись' ? 33 : 0, mode + ' ' + messages.join());
    assert.equal(it.needsReview, true);
    assert.equal(it.myNote, mode === 'правка' ? 'Правка':'А');
    assert.equal(it.watchedEps, 3);
    assert.equal(it.rewatchCount, 2);
    assert.equal(it.rating, '9');
    assert.deepEqual([...it.lists], ['Б']);
    if (mode === 'нет сети' || mode === 'нет номера') assert.match(messages.at(-1)!, /Привязано — 0/);
    if (mode === 'нет сети' || mode === 'смена профиля') assert.equal(s.getItemLastLinkAttempt(item), 0);
    if (mode === 'смена профиля') assert.equal(it.title, 'Другой профиль');
    if (mode === 'дубль') {
      assert.equal(s.items.length, 2);
      assert.equal(s.uncertainMatchesQueue.length, 1);
    }
  }
});

test('Две версии в файле и одна запись без года не связываются по порядку строк', async () => {
  const {s, get, control} = await importHarness();
  const unknown = {title:'Дюна', category:'Фильм', status:'В планах'};
  const dated = [1984,2021].map(year => ({...unknown, year:String(year), tmdb:'movie/' + year}));
  for (const versions of [dated,[...dated].reverse()]) {
    s.items = [{...unknown, id:1}];
    await s.previewAndExecuteImport(versions, 'Таблица');
    assert.ok(control('importMatch0') && control('importMatch1'));
    assert.equal(get('dlgOk').disabled, true);
    assert.deepEqual(s.items, [{...unknown, id:1}]);
    s.items = [];
    await s.previewAndExecuteImport([{...unknown, rating:'7'}, ...versions], 'Таблица');
    assert.ok(control('importMatch0'));
    assert.equal(s.items.length, 2);
    assert.ok(s.items.every((it:any) => !it.rating));
  }
});

test('Для неоднозначного JSON можно выбрать формат до предпросмотра, отмена сохраняет коллекцию', async () => {
  const {s,load,control} = await importHarness();
  load('app.js', 'window.handleUniversalFileImport = async', 'function itemCompletenessScore(');
  s.items = [film];
  s.sha256Hex = async () => 'fp';
  s.FileReader = class {
    result = JSON.stringify([{title:'Проверка',category:'Фильм',id:10,status:'В планах'}]);
    onload = () => {};
    readAsText() { this.onload(); }
  };
  const previews: string[] = [];
  s.previewAndExecuteImport = (_rows:any[],source:string) => previews.push(source);
  const run = () => s.handleUniversalFileImport({target:{files:[{name:'list.json'}]}});
  for (const format of ['','table','backup']) {
    s.onPreview = () => { control('importJsonFormat').value = format; };
    await run();
  }
  assert.deepEqual(previews, ['JSON файл', 'JSON-бэкап']);
  assert.deepEqual(s.items, [film]);
});

test('Поиск и отказ от привязки оставляют неизвестный статус на разбор и не скрывают спецвыпуск', async () => {
  const {s, load} = await linkHarness();
  load('app.js', 'function dedupImportCandidatesList(', 'async function findCatalogMatchForItem(');
  const title = {aniId:12, title:'Пример', category:'Аниме', format:'TV'};
  const special = {...title, format:'SPECIAL'};
  const candidates = s.dedupImportCandidatesList([[title],[special,{...title}]]);
  assert.deepEqual([...candidates], [title, special]);
  const item = {id:123, title:'Пример', needsReview:true, skipAutoMatch:false};
  s.items = [item];
  await s.markItemAsSkippedForAutoMatch(item);
  assert.equal(item.needsReview, true);
  assert.equal(item.skipAutoMatch, true);
});

test('Пакетная привязка учитывает разные номера Shikimori и MAL и не берёт последний из двух вариантов', async () => {
  const {s} = await linkHarness();
  const item = {id:34, title:'Два варианта', category:'Аниме', mal:200, shikiId:9,
    status:'Смотрю/Читаю', watchedEps:3, poster:'обложка'};
  s.items = [item];
  s.isAniListBlockedNow = () => false;
  s._anilistRaw = async () => [11,12].map(aniId => ({...item,aniId}));
  let requested = '';
  s.shikiGraphQL = async (_query: string, vars: any) => {
    requested = vars.ids;
    return {animes:[{id:200,malId:200,description:'Чужое'}, {id:9,malId:200,description:'Своё'}]};
  };
  s.mapShikimoriGraphQLNode = (node:any) => ({category:'Аниме',mal:node.malId,shikiId:node.id,desc:node.description});
  await s.startCatalogLinkingForList([item],true);
  assert.equal(requested, '9');
  assert.equal(s.items[0].description, 'Своё');
  assert.equal(s.items[0].aniId, undefined);
  assert.equal(s.items[0].watchedEps, 3);
});

test('Избранное из старой копии и браузера сохраняет прежний статус и прогресс', async () => {
  const {s} = await importHarness();
  const old = { ...series, status:'Любимое', prevSt:'Смотрю/Читаю', watchedEps:3 };
  const local = vm.runInContext('fix',s)({...old});
  await s.previewJsonBackup({version:1,items:[old]},'');
  assert.equal(s.items.length,1);
  for (const item of [local, s.items[0]]) {
    assert.equal(item.fav,true);
    assert.equal(item.status,'Смотрю/Читаю');
    assert.equal(item.watchedEps,3);
  }
});

test('Изменение личной оценки не даёт подменить название и метаданные каталога', async () => {
  const {s,get} = await editorHarness();
  const item = {...series, format:'TV', trailerId:'abc12345', isAdult:true};
  s.items = [item];
  s.openAdd(item);
  get('inputTitle').value = 'Новое название';
  get('inputRating').value = '8';
  get('inputEps').value = '1';
  await get('saveItemBtn').onclick();
  const edited = s.items[0];
  assert.deepEqual([edited.title,edited.rating,edited.eps],[series.title,'8',series.eps]);
  assert.deepEqual([edited.tmdb,edited.format,edited.trailerId,edited.isAdult,edited.isManual],
    [series.tmdb,'TV','abc12345',true,false]);
});

test('Неизвестный прежний статус избранного не завершает сериал автоматически', async () => {
  const {s} = await importHarness();
  const old = { ...series, status:'Любимое', prevSt:'Неизвестно', watchedEps:3 };
  const local = vm.runInContext('fix',s)({...old});
  await s.previewJsonBackup({version:1,items:[old]},'');
  for (const item of [local, s.items[0]]) {
    assert.equal(item.fav,true);
    assert.equal(item.status,'В планах');
    assert.equal(item.needsReview,true);
    assert.equal(item.watchedEps,3);
  }
});

test('Смена категории при импорте требует подтверждения разрыва связи и обратима', async () => {
  const {s, get, check, select, control} = await importHarness();
  const original = {...series, format:'TV', myNote:'Моя запись', rating:'7', lists:['Советы']};
  const source = {version:4, items:[original]};
  s.onPreview = () => {
    select('importCategory', 'Манга');
    assert.equal(get('dlgOk').disabled, true);
  };
  await s.previewJsonBackup(source, '');
  assert.equal(s.items.length, 0);
  s.onPreview = () => {
    select('importCategory', 'Манга');
    check('importDetachCatalog');
    assert.equal(get('dlgOk').disabled, false);
    select('importCategory', '');
    assert.equal(control('importDetachCatalog').checked, false);
    assert.equal(get('dlgOk').disabled, false);
  };
  await s.previewJsonBackup(source, '');
  assert.equal(s.items[0].tmdb, 'tv/11');
  assert.equal(s.items[0].category, 'Сериал');
  s.onPreview = () => {
    select('importCategory', 'Манга');
    check('importDetachCatalog');
  };
  await s.previewJsonBackup(source, '');
  assert.equal(s.items.length, 2);
  assert.equal(s.items[0].tmdb, 'tv/11');
  const added = vm.runInContext('fix', s)({...s.items[1]});
  assert.equal(added.category, 'Манга');
  assert.equal(added.subKind, 'Манга');
  assert.ok(!added.tmdb && !added.format);
  assert.equal(added.myNote, original.myNote);
  assert.equal(added.rating, '7');
  assert.equal(added.watchedEps, 1);
  assert.deepEqual([...added.lists], original.lists);
  assert.equal(original.tmdb, 'tv/11');
});

test('Черновик возвращает четыре оценки, их подписи и обычный режим после отключения', async () => {
  const {s, get, data} = await editorHarness();
  s.openAdd(null);
  get('inputTitle').value = 'История';
  s.criteriaActiveInForm = true;
  const ids = ['critStory','critArt','critChars','critMusic'];
  const values = [4,6,8,10];
  ids.forEach((id,i) => { get(id).value = String(values[i]); });
  get('inputRating').value = '7';
  s.draftSave();
  s.openAdd(null);
  s.draftRestore();
  assert.ok(s.criteriaActiveInForm);
  assert.equal(get('criteriaSlidersGrid').style.display, 'grid');
  assert.deepEqual(ids.map(id => +get(id).value), values);
  assert.deepEqual(ids.map(id => +get(id + 'Val').textContent), values);
  assert.equal(+get('inputRating').value, 7);
  s.criteriaActiveInForm = false;
  s.draftSave();
  s.openAdd(null);
  s.draftRestore();
  assert.equal(s.criteriaActiveInForm, false);
  assert.equal(+get('inputRating').value, 7);
  data.set('draft_local_user', JSON.stringify({inputTitle:'Старый', inputRating:'5', criteria:{story:20}}));
  s.openAdd(null);
  s.draftRestore();
  assert.equal(s.criteriaActiveInForm, false);
  assert.equal(+get('inputRating').value, 5);
});

test('«Разобрать» учитывает повтор один раз и соблюдает выбор даты при массовом завершении', async () => {
  for (const action of ['finishToday','Просмотрено/Прочитано']) {
    const {s, get, load} = await importHarness();
    const repeat = {...series, status:'Пересматриваю', needsReview:true, eps:12, watchedEps:11,
      dur:40, rewatchCount:0, completedAt:1e12};
    const book = {id:34, title:'Манга', category:'Манга', needsReview:true, status:'Пересматриваю',
      eps:10, watchedEps:9, rewatchCount:1, completedAt:0};
    const done = {...film, needsReview:true, status:'Просмотрено/Прочитано', rewatchCount:2};
    Object.assign(s, {
      items:[repeat, book, done], reviewSelSet:new Set(), safePosterUrl:() => '', catLabel:() => '',
      batchSaveItems:async () => ({localSaved:true, synced:true}), uiConfirm:async () => true
    });
    load('app.js', 'function renderReviewItemsTab(', 'function renderStatusAndCategoryBanner(');
    const stats = () => s.KirokuEngine.computeMediaStats([repeat,book]);
    assert.equal(stats().watchedMinutes, 920);
    s.renderReviewItemsTab();
    const [all,,status] = get('reviewItemsBox').children[1].children;
    all.onclick();
    status.value = action;
    const before = Date.now();
    await status.onchange();
    assert.equal(repeat.rewatchCount, 1);
    assert.equal(book.rewatchCount, 2);
    assert.equal(done.rewatchCount, 2);
    assert.equal(stats().watchedMinutes, 960);
    assert.equal(stats().chapters, 30);
    if (action === 'finishToday') {
      assert.ok(repeat.completedAt >= before);
      assert.equal(book.completedAt, repeat.completedAt);
    } else {
      assert.equal(repeat.completedAt, 1e12);
      assert.equal(book.completedAt, 0);
    }
  }
});

test('Введённый вручную счётчик повторов при завершении не увеличивается ещё раз', async () => {
  const {s, get} = await editorHarness();
  s.items = [{...series, status:'Пересматриваю', rewatchCount:1}];
  s.openAdd(s.items[0]);
  get('inputStatus').value = 'Просмотрено/Прочитано';
  get('inputRewatchCount').value = '4';
  await get('saveItemBtn').onclick();
  assert.equal(s.items[0].rewatchCount, 4);
  assert.equal(s.items[0].watchedEps, series.eps);
});

test('Изменение данных после открытия спорной пары отменяет объединение и сохраняет обе записи', async () => {
  const {s} = await linkHarness();
  const a = s.fix({...film,id:1,category:'Аниме',cardSource:'AniList',rating:'8'});
  const b = s.fix({...film,id:2,cardSource:'iTunes',videoKey:'itunes:12345',fav:true});
  s.items = [a,b];
  const snapshot = s.preparePreOperationJsonSnapshot('dedup');
  a.rating = '9';
  const result = await s.commitDuplicateGroupsMerge([[a,b]], {
    snapshot, preferred:new Set([a]), linkedIds:new Set(['1','2'])
  });
  assert.equal(result.ok,false);
  assert.deepEqual([s.items.length,a.rating,b.fav,!!a.confirmedLinks,s._recentlyDeletedIds.size],[2,'9',true,false,0]);
});

test('Ручная манга сохраняет правки, историю и избранное при восстановлении из JSON. Устаревшей формой нельзя переписать привязку', async () => {
  const {s, get, countSaves} = await editorHarness();
  const book = { id: 41, title:'Моя манга', category:'Манга', status:'Смотрю/Читаю', fav:true,
    addedAt:1600000000000, watchedEps:11, eps:20, rewatchCount:2, rating:'8', lists:['Читаю'], myNote:'Заметка', isManual:true };
  s.items = [book];
  s.openAdd(book);
  get('inputTitle').value = 'Исправленное название';
  get('inputAuthor').value = 'Автор';
  get('inputDescription').value = 'Своё описание';
  await get('saveItemBtn').onclick();
  const saved = s.items[0];
  for (const key of Object.keys(book).filter(k => k !== 'title')) assert.deepEqual(saved[key], (book as any)[key], key);
  assert.deepEqual([saved.title,saved.author,saved.description,saved.cardSource], ['Исправленное название','Автор','Своё описание','Вручную']);
  const backup = s.KirokuEngine.buildFullBackupPayload({ items: [saved] });
  s.items = [];
  await s.previewJsonBackup(backup, '');
  const restored = s.items[0];
  assert.ok(s.KirokuEngine.isManualTitleItem(restored));
  assert.deepEqual([restored.watchedEps,restored.status,restored.fav,restored.rating],[11,book.status,true,'8']);
  s.openAdd(restored);
  get('inputTitle').value = 'Устаревшая правка';
  s.items[0] = {...restored, isManual:false, mal:123};
  await get('saveItemBtn').onclick();
  assert.equal(countSaves(),1);
  assert.equal(s.items[0].title,saved.title);
  assert.equal(s.items[0].mal,123);
});

test('Ручные карточки исключены из общего поиска, очереди, прямой и фоновой привязки', async () => {
  const {s,db} = await linkHarness();
  const item = s.fix({id:42, title:'Летняя история', category:'Манга', isManual:true, cardSource:'Вручную', mal:999, aniId:888,
    watchedEps:3, eps:15, status:'Смотрю/Читаю', fav:true, year:2022});
  const match = {title:item.title, mal:501, category:'Манга', src:'Jikan', year:2022, eps:15};
  const linked = {...item, id:43, isManual:false};
  const imported = {id:44, title:'Другая книга', category:'Манга', importSource:'Anixart JSON'};
  s.items = [item,linked,imported];
  const before = JSON.stringify(s.items);
  const searched: number[] = [];
  s.findCatalogMatchForItem = async (probe:any) => {
    searched.push(probe.id);
    return {confident:false, candidates:[]};
  };
  db.set(s.getUidStorageKey('uncertainMatchesCache'), [{itemId:item.id,candidates:[match]}]);
  await s.restoreUncertainMatchesFromStorage();
  await s.startCatalogLinkingForList(s.items,true,{ignoreSkipFlag:true});
  assert.deepEqual(searched,[44]);
  assert.equal(s.uncertainMatchesQueue.length,0);
  for (const it of [item,linked]) {
    s.applyCatalogMatchToItem(it,match,true,true);
    for (const automatic of [true,false]) {
      assert.equal((await s.applyManualItemCatalogBind(it,match,{automatic})).action,'noop');
    }
  }
  assert.equal(JSON.stringify(s.items),before);
});

test('Бэкап сохраняет ручную карточку и возможность возврата привязанной записи', async () => {
  const {s} = await importHarness();
  const e = s.KirokuEngine;
  const book = {id:41, title:'Моя книга', category:'Манга', status:'Пересматриваю',
    watchedEps:5,eps:31, fav:true, rating:'8', rewatchCount:2, bindingUpdatedAt:1700000000000,
    progressUpdatedAt:1710000000000,completedAt:1600000000000,lastCompletedAt:1660000000000};
  const manual = e.makeManualTitle({...book});
  const linked = {...book,id:42,title:'Мой сериал',category:'Сериал',tmdb:'tv/22',isManual:false,
    cardSource:'Вручную',countries:'Япония',cast:'Актёр'};
  const catalog = {...linked,id:43,title:'Другой сериал',tmdb:'tv/23',cardSource:'TMDB'};
  await s.previewJsonBackup(e.buildFullBackupPayload({items:[manual,linked,catalog]}),'');
  const [a,b,c] = s.items;
  assert.ok(e.isManualTitleItem(a) && a.manualOnly);
  assert.ok(!e.isManualTitleItem(b) && e.hasManualOrigin(b));
  assert.ok(!e.hasManualOrigin(c) && c.tmdb === 'tv/23');
  for (const it of [a,b]) {
    for (const key of ['watchedEps','eps','rating','fav','completedAt','lastCompletedAt','rewatchCount',
      'bindingUpdatedAt','progressUpdatedAt']) assert.equal(it[key],(book as any)[key],key);
  }
  const returned = e.makeManualTitle({...b});
  assert.deepEqual([returned.countries,returned.cast,returned.tmdb],['Япония','Актёр',undefined]);
});

test('JSON сохраняет возможность вернуть старую ручную мангу с ID и без первоначального источника', async () => {
  const {s} = await importHarness();
  const old = {id:51,title:'Тихий берег',category:'Манга',status:'Смотрю/Читаю',isManual:true,
    cardSource:'Неизвестен',aniId:77,mal:88,watchedEps:7,eps:19,rating:'9',fav:true};
  await s.previewJsonBackup({version:4,items:[old]},'');
  const [item] = s.items;
  assert.equal(s.KirokuEngine.hasManualOrigin(item),true);
  assert.equal(s.KirokuEngine.isManualTitleItem(item),false);
  assert.deepEqual([item.aniId,item.mal,item.watchedEps,item.rating,item.fav],[77,88,7,'9',true]);
});

test('Для возврата требуется ручное происхождение. Одинаковое название, дата перепривязки и отсутствие ID не подходят', async () => {
  const {s} = await linkHarness();
  const e = s.KirokuEngine;
  const bound = {id:5, title:'Летняя история', category:'Манга', isManual:false, cardSource:'Вручную',
    bindingUpdatedAt:50, mal:66, mdId:'id', aniId:123, poster:'моя обложка', posterFallbacks:['чужая'],
    eps:40, watchedEps:21, status:'Пересматриваю', addedAt:10, completedAt:20, lastCompletedAt:25,
    rewatchCount:2, rating:'8', fav:true, myNote:'Дочитать', lists:['Манга']};
  assert.ok(e.hasManualOrigin(bound) && !e.isManualTitleItem(bound));
  for (const cardSource of ['AniList','TMDB','Кинопоиск','Неизвестен','']) {
    assert.equal(e.hasManualOrigin({...bound,cardSource}),false);
  }
  assert.equal(e.hasManualOrigin({title:bound.title, bindingUpdatedAt:50}),false);
  const result = e.makeManualTitle({...bound});
  for (const field of ['mal','aniId','mdId','posterFallbacks']) assert.ok(!(field in result));
  for (const field of ['id','poster','eps','watchedEps','status','addedAt','completedAt','lastCompletedAt','rewatchCount','rating','fav','myNote','lists']) {
    assert.deepEqual(result[field],(bound as any)[field],field);
  }
  assert.ok(e.isManualTitleItem(result) && result.manualOnly);
});
