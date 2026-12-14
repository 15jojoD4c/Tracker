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
