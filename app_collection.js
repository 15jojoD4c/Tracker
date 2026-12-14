// === ЧАСТЬ 1C: Фильтрация, трекер прогресса и отрисовка коллекции (app_collection.js) ===
// ---------- Отрисовка и утилиты ----------
const names = i => [i.title, i.titleEn, i.romaji, i.titleOrig, i.alt, i.author, i.studio, i.source, i.year, (i.tags || []).join(' ')].join(' ').toLowerCase();
const xmatch = i => xf.k === 'source' ? i.source === xf.v : (i[xf.k] || '').split(',').some(x => x.trim().toLowerCase() === xf.v.toLowerCase());
let lastId = 0;
const newId = () => { const n = Date.now() * 1000 + Math.floor(Math.random() * 1000); return lastId = n > lastId ? n : lastId + 1; };
const KINO = ['Фильм', 'Сериал', 'Мультфильм'];
const sameCat = (a, b) => {
  if (!a || !b) return false;
  if (a === b) return true;
  if ((a === 'Мультфильм' || b === 'Мультфильм') && KINO.includes(a) && KINO.includes(b)) return true;
  return false;
};

// Делегирование нормализации названия и маркера сезона/части в чистое ядро KirokuEngine
const normTitleStr = s => KirokuEngine.normTitleStr(s);
const extractSeasonPartMarker = s => KirokuEngine.extractSeasonPartMarker(s);

const splitAltNames = altStr => String(altStr || '').split(/[,;|\n]+|\s+\/\s+/).map(s => s.trim()).filter(Boolean);

// Кэширование нормализованных названий и маркеров в WeakMap для исключения повторных вызовов normTitleStr
const _itemNormMetaCache = new WeakMap();
function getCachedItemNormMeta(o) {
  if (!o || typeof o !== 'object') return { strictPrimary: [], primary: [], all: [], marker: '' };
  const sig = `${o.title || ''}\x00${o.titleEn || o.en || ''}\x00${o.romaji || ''}\x00${o.titleOrig || o.orig || o.origTitle || ''}\x00${o.alt || ''}\x00${o.format || ''}`;
  let cached = _itemNormMetaCache.get(o);
  if (cached && cached.sig === sig) return cached;

  const rawPrimary = [o.title, o.titleEn || o.en, o.romaji, o.titleOrig || o.orig || o.origTitle].filter(Boolean);
  const altParts = splitAltNames(o.alt);
  const rawAll = [...rawPrimary, ...altParts].filter(Boolean);
  let marker = '';
  for (const t of rawPrimary) {
    const m = extractSeasonPartMarker(t);
    if (m) { marker = m; break; }
  }
  if (!marker) {
    for (const t of altParts) {
      const m = extractSeasonPartMarker(t);
      if (m) { marker = m; break; }
    }
  }
  const qualifyingAlts = altParts.filter(altName => {
    const n = normTitleStr(altName);
    return n && n.length >= 4 && extractSeasonPartMarker(altName) === marker;
  });
  const strictPrimary = [...new Set(rawPrimary.map(normTitleStr).filter(x => x && x.length >= 2))];
  const primary = [...new Set([...rawPrimary, ...qualifyingAlts].map(normTitleStr).filter(x => x && x.length >= 2))];
  const all = [...new Set(rawAll.map(normTitleStr).filter(x => x && x.length >= 2))];
  cached = { sig, strictPrimary, primary, all, marker };
  _itemNormMetaCache.set(o, cached);
  return cached;
}

const getItemMarkers = o => getCachedItemNormMeta(o).marker;
const nset = o => getCachedItemNormMeta(o).all;

const sameCatForId = (a, b) => {
  if (typeof KirokuEngine !== 'undefined' && KirokuEngine.areCategoriesCompatibleForExternalId) {
    return KirokuEngine.areCategoriesCompatibleForExternalId(a, b);
  }
  if (sameCat(a, b)) return true;
  return (a === 'Манга' && b === 'Ранобэ') || (a === 'Ранобэ' && b === 'Манга');
};

const getEffectiveFormatForMatch = o => {
  if (!o) return '';
  const marker = getItemMarkers(o);
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.inferNormalizedFormat === 'function') {
    return KirokuEngine.inferNormalizedFormat({ ...o, marker });
  }
  return String(o.format || '').toUpperCase();
};

const areItemsFormatAndEpsCompatible = (a, b) => {
  if (!a || !b) return false;
  const metaA = getCachedItemNormMeta(a);
  const metaB = getCachedItemNormMeta(b);
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.areFormatsAndEpisodesCompatible === 'function') {
    return KirokuEngine.areFormatsAndEpisodesCompatible({ ...a, marker: metaA.marker }, { ...b, marker: metaB.marker });
  }
  const fa = String(a.format || '').toUpperCase();
  const fb = String(b.format || '').toUpperCase();
  const isSeriesFmt = f => f === 'TV' || f === 'TV_SHORT' || f === 'ONA';
  const isNonTvFmt = f => f === 'MOVIE' || f === 'OVA' || f === 'SPECIAL';
  if ((isNonTvFmt(fa) && isSeriesFmt(fb)) || (isNonTvFmt(fb) && isSeriesFmt(fa))) return false;
  if (isNonTvFmt(fa) && isNonTvFmt(fb) && fa !== fb) return false;
  const isReading = ['Манга', 'Ранобэ'].includes(a.category) || ['Манга', 'Ранобэ'].includes(b.category);
  if (!isReading) {
    const epsA = parseInt(a.eps, 10) || 0;
    const epsB = parseInt(b.eps, 10) || 0;
    if (epsA > 0 && epsB > 0 && ((epsA <= 2 && epsB >= 6) || (epsB <= 2 && epsA >= 6))) return false;
  }
  return true;
};

// Единая функция поиска повторов для ВСЕХ мест
const same = (a, b) => {
  if (!a || !b) return false;
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.haveSharedExternalCatalogId === 'function') {
    if (KirokuEngine.haveSharedExternalCatalogId(a, b)) return true;
  }
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.isExactCrossSourceDuplicate === 'function') {
    if (KirokuEngine.isExactCrossSourceDuplicate(a, b).isDuplicate) return true;
  }
  if (a.tmdb && b.tmdb && String(a.tmdb) === String(b.tmdb)) return true;
  if (a.imdbId && b.imdbId && String(a.imdbId) === String(b.imdbId)) return true;
  const malA = Number(a.mal) || Number(a.shikiId) || 0;
  const malB = Number(b.mal) || Number(b.shikiId) || 0;
  if (sameCatForId(a.category, b.category)) {
    if (Number(a.aniId) > 0 && Number(b.aniId) > 0 && Number(a.aniId) === Number(b.aniId)) return true;
    if (malA > 0 && malB > 0 && malA === malB) return true;
    if (a.mdId && b.mdId && String(a.mdId) === String(b.mdId)) return true;
  }
  const crossTmdbAnime = !sameCat(a.category, b.category)
    && typeof KirokuEngine !== 'undefined'
    && typeof KirokuEngine.areCategoriesCrossCompatibleForTmdbAnime === 'function'
    && KirokuEngine.areCategoriesCrossCompatibleForTmdbAnime(a, b);
  if (!sameCat(a.category, b.category) && !crossTmdbAnime) return false;

  if (Number(a.aniId) > 0 && Number(b.aniId) > 0 && Number(a.aniId) !== Number(b.aniId)) return false;
  if (malA > 0 && malB > 0 && malA !== malB) return false;
  if (a.mdId && b.mdId && String(a.mdId) !== String(b.mdId)) return false;
  if (a.tmdb && b.tmdb && String(a.tmdb) !== String(b.tmdb)) return false;
  if (a.imdbId && b.imdbId && String(a.imdbId) !== String(b.imdbId)) return false;

  if (!areItemsFormatAndEpsCompatible(a, b)) return false;

  const ya = parseInt(a.year) || 0, yb = parseInt(b.year) || 0;
  const maxYearDiff = (a.category === 'Манга' || a.category === 'Ранобэ') ? 2 : 1;
  if (ya && yb && Math.abs(ya - yb) > maxYearDiff) return false;

  const metaA = getCachedItemNormMeta(a);
  const metaB = getCachedItemNormMeta(b);
  if (!metaA.all.length || !metaB.all.length) return false;

  const epsA = parseInt(a.eps, 10) || 0;
  const epsB = parseInt(b.eps, 10) || 0;
  const isReading = ['Манга', 'Ранобэ'].includes(a.category) || ['Манга', 'Ранобэ'].includes(b.category);
  const mislabeledOvaMarkerMatch = !isReading
    && epsA >= 6 && epsB >= 6 && Math.abs(epsA - epsB) <= 2
    && ((metaA.marker === 'ova' && metaB.marker === '') || (metaB.marker === 'ova' && metaA.marker === ''));
  const markerOk = mislabeledOvaMarkerMatch || (
    (typeof KirokuEngine !== 'undefined' && KirokuEngine.areSeasonMarkersCompatible)
      ? KirokuEngine.areSeasonMarkersCompatible(metaA.marker, metaB.marker)
      : (metaA.marker === metaB.marker)
  );
  if (!markerOk) return false;

  // Не используем альтернативные названия (qualifyingAlts), если у кандидатов реально несовместимый формат или число серий
  // (TV / TV_SHORT / ONA считаются совместимыми сериалами, как и пара пустой-формат + сериал, или ошибочно помеченная OVA с >= 6 совпадающими сериями)
  const fa = getEffectiveFormatForMatch(a);
  const fb = getEffectiveFormatForMatch(b);
  const formatMismatchForAlts = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.areFormatsCompatibleForAlts === 'function')
    ? !KirokuEngine.areFormatsCompatibleForAlts(fa, fb, epsA, epsB, isReading)
    : Boolean(fa && fb && fa !== fb);
  const epsMismatchForAlts = Boolean(!isReading && epsA > 0 && epsB > 0 && Math.abs(epsA - epsB) > 2);
  const primaryA = (formatMismatchForAlts || epsMismatchForAlts) ? metaA.strictPrimary : metaA.primary;
  const primaryB = (formatMismatchForAlts || epsMismatchForAlts) ? metaB.strictPrimary : metaB.primary;

  const primaryMatch = primaryA.length && primaryB.length && primaryA.some(n => primaryB.includes(n));
  const yearConfirmed = Boolean(ya && yb && Math.abs(ya - yb) <= maxYearDiff);
  const allMatch = !primaryMatch && !formatMismatchForAlts && !epsMismatchForAlts && yearConfirmed && metaA.all.some(n => metaB.all.includes(n));
  let cjkMatch = false;
  if (!primaryMatch && !allMatch && !formatMismatchForAlts && !epsMismatchForAlts && typeof KirokuEngine !== 'undefined' && KirokuEngine.extractCjkCore) {
    const allowCjk = crossTmdbAnime || ['Аниме', 'Манга', 'Ранобэ'].includes(a.category) || ['Аниме', 'Манга', 'Ранобэ'].includes(b.category);
    if (allowCjk) {
      const cjkA = KirokuEngine.extractCjkCore(a.titleOrig || a.orig || a.title || '');
      const cjkB = KirokuEngine.extractCjkCore(b.titleOrig || b.orig || b.title || '');
      if (cjkA && cjkB && cjkA.length >= 2 && cjkA === cjkB && (!ya || !yb || Math.abs(ya - yb) <= maxYearDiff)) {
        cjkMatch = true;
      }
    }
  }
  if (!primaryMatch && !allMatch && !cjkMatch) return false;

  return true;
};

function createFastDuplicateIndex(pool = []) {
  const byTmdb = new Map(), byImdb = new Map(), byAni = new Map(), byMal = new Map(), byMd = new Map(), byTitle = new Map(), byCjk = new Map();
  const getCjkKey = it => {
    if (typeof KirokuEngine === 'undefined' || typeof KirokuEngine.extractCjkCore !== 'function') return '';
    const k = KirokuEngine.extractCjkCore(it.titleOrig || it.orig || it.origTitle || it.title || '');
    return k && k.length >= 2 ? k : '';
  };
  const getIdSet = it => (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.extractItemExternalIdSet === 'function')
    ? KirokuEngine.extractItemExternalIdSet(it)
    : {
        ns: ['Манга', 'Ранобэ'].includes(it.category) ? 'reading' : 'watch',
        tmdb: it.tmdb ? String(it.tmdb).toLowerCase() : '',
        imdb: it.imdbId ? String(it.imdbId).toLowerCase() : '',
        ani: Number(it.aniId) || 0,
        mals: new Set([Number(it.mal) || 0, Number(it.shikiId) || 0].filter(n => n > 0)),
        md: it.mdId ? String(it.mdId) : ''
      };
  const add = it => {
    if (!it) return;
    const ids = getIdSet(it);
    if (ids.tmdb) byTmdb.set(ids.tmdb, it);
    if (ids.imdb) byImdb.set(ids.imdb, it);
    if (ids.ani > 0) byAni.set(`${ids.ns}:${ids.ani}`, it);
    ids.mals.forEach(m => byMal.set(`${ids.ns}:${m}`, it));
    if (ids.md) byMd.set(`${ids.ns}:${ids.md}`, it);
    const meta = getCachedItemNormMeta(it);
    const allNames = [...new Set([...(meta.primary || []), ...(meta.all || [])])];
    for (const nt of allNames) {
      let arr = byTitle.get(nt);
      if (!arr) { arr = []; byTitle.set(nt, arr); }
      arr.push(it);
    }
    const cjk = getCjkKey(it);
    if (cjk) {
      let arr = byCjk.get(cjk);
      if (!arr) { arr = []; byCjk.set(cjk, arr); }
      arr.push(it);
    }
  };
  pool.forEach(add);
  return {
    add,
    find(cand) {
      if (!cand) return null;
      const ids = getIdSet(cand);
      if (ids.tmdb && byTmdb.has(ids.tmdb)) return byTmdb.get(ids.tmdb);
      if (ids.imdb && byImdb.has(ids.imdb)) return byImdb.get(ids.imdb);
      if (ids.ani > 0 && byAni.has(`${ids.ns}:${ids.ani}`)) return byAni.get(`${ids.ns}:${ids.ani}`);
      for (const m of ids.mals) {
        const k = `${ids.ns}:${m}`;
        if (byMal.has(k)) return byMal.get(k);
      }
      if (ids.md && byMd.has(`${ids.ns}:${ids.md}`)) return byMd.get(`${ids.ns}:${ids.md}`);
      const checked = new Set();
      const metaCand = getCachedItemNormMeta(cand);
      const candNames = [...new Set([...(metaCand.primary || []), ...(metaCand.all || [])])];
      for (const nt of candNames) {
        const bucket = byTitle.get(nt);
        if (!bucket) continue;
        for (const ex of bucket) {
          if (ex === cand || checked.has(ex)) continue;
          checked.add(ex);
          if (same(ex, cand)) return ex;
        }
      }
      const cjk = getCjkKey(cand);
      if (cjk && byCjk.has(cjk)) {
        for (const ex of byCjk.get(cjk)) {
          if (ex === cand || checked.has(ex)) continue;
          checked.add(ex);
          if (same(ex, cand)) return ex;
        }
      }
      return null;
    }
  };
}

const findDuplicateMatch = (candidate, pool = items, prebuiltIndex = null) => {
  if (!candidate) return null;
  if (prebuiltIndex) return prebuiltIndex.find(candidate);
  return (pool || []).find(existing => {
    if (!existing || existing === candidate) return false;
    if (existing.id && candidate.id && existing.id === candidate.id && pool === items) return false;
    return same(existing, candidate);
  }) || null;
};

function getVisibleItems() {
  return items;
}

let activeToastTimer = 0;
function toast(msg, bad, act) {
  const box = $('toasts'); if (!box) return;
  clearTimeout(activeToastTimer); box.replaceChildren();
  const t = el('div', 'toast' + ((bad ?? /не удалось|ошибк|обязательно|должен|нужен|неверн/i.test(msg)) ? ' bad' : ''), msg);
  if (act) { const b = el('button', null, act.label); b.onclick = () => { clearTimeout(activeToastTimer); act.fn(); t.remove(); }; t.append(b); }
  box.append(t); activeToastTimer = setTimeout(() => t.remove(), act ? 8000 : 2800);
}

function catCounts() {
  const vis = getVisibleItems();
  document.querySelectorAll('#catFilters .fb').forEach(b => {
    if (!b.dataset.l) b.dataset.l = b.textContent;
    const cName = b.dataset.c;
    const n = cName === 'Всё' ? vis.length : cName === 'Кино и сериалы' ? vis.filter(i => KINO.includes(i.category)).length : vis.filter(i => i.category === cName).length;
    b.textContent = b.dataset.l + (n ? ` (${n})` : '');
  });
  const activeColBtn = document.querySelector(`#catFilters .fb[data-c="${cat}"]`);
  if ($('colCatDropdownBtn')) {
    const baseLbl = activeColBtn?.dataset.l || (cat === 'Всё' ? 'Все типы' : cat === 'Кино и сериалы' ? 'Фильмы и сериалы' : cat);
    $('colCatDropdownBtn').textContent = `Категория: ${baseLbl} ▾`;
  }
}

function refreshTags() {
  const sel = $('tagFilter'), old = sel.value, map = new Map();
  getVisibleItems().forEach(i => (i.tags || []).forEach(t => { if (!map.has(t.toLowerCase())) map.set(t.toLowerCase(), t); }));
  sel.replaceChildren(new Option('Жанры: Все', 'Все'));
  [...map].sort((a, b) => a[1].localeCompare(b[1], 'ru')).forEach(([k, v]) => sel.add(new Option(v, k)));
  sel.value = map.has(old) ? old : 'Все';
}

function refreshLists(preferredVal = null) {
  const sel = $('listFilter'); if (!sel) return;
  const old = preferredVal != null ? String(preferredVal) : sel.value;
  const sysName = getManualFolderName();
  const itemLists = getVisibleItems().flatMap(i => i.lists || []);
  const orderedEntries = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.orderCustomListsForDisplay === 'function')
    ? KirokuEngine.orderCustomListsForDisplay(prof.customLists || [], itemLists, SYSTEM_MANUAL_LIST_KEY, sysName)
    : (() => {
        const map = new Map();
        const sysLow = sysName.toLowerCase();
        const addOpt = t => {
          const clean = String(t || '').trim();
          if (!clean) return;
          const k = clean.toLowerCase();
          if (k === SYSTEM_MANUAL_LIST_KEY || k === sysLow) return;
          if (!map.has(k)) map.set(k, clean);
        };
        (prof.customLists || []).forEach(addOpt);
        itemLists.forEach(addOpt);
        return [...map.entries()];
      })();
  const keySet = new Set(orderedEntries.map(([k]) => k));
  sel.replaceChildren(new Option('📁 Все подборки', 'Все'));
  sel.add(new Option('🔒 ' + sysName, SYSTEM_MANUAL_LIST_KEY));
  orderedEntries.forEach(([k, v]) => sel.add(new Option('📁 ' + v, k)));
  sel.value = (old === SYSTEM_MANUAL_LIST_KEY || keySet.has(old)) ? old : 'Все'; sel.style.display = '';
  syncListFilterActionButtons();
  if (typeof renderMyListsFolderBlock === 'function') renderMyListsFolderBlock();
}

let animeSubKind = 'Все', videoSubKind = 'Все';

function getAnimeSubKind(item) {
  if (item.format === 'MOVIE') return 'Фильм';
  if (item.format && item.format !== 'MOVIE') return 'Сериал';
  return (num(item.eps) === 1 && num(item.dur) >= 50) ? 'Фильм' : 'Сериал';
}

function matchesSelectedCategory(i) {
  if (!i) return false;
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.matchesCategoryFilter === 'function') {
    return KirokuEngine.matchesCategoryFilter(i, {
      cat,
      kind,
      animeSubKind,
      videoSubKind,
      kinoCategories: KINO,
      getMangaSubKind,
      getAnimeSubKind
    });
  }
  const catMatch = cat === 'Всё'
    ? true
    : cat === 'Кино и сериалы'
      ? (KINO.includes(i.category) && (videoSubKind === 'Все' || i.category === videoSubKind))
      : i.category === cat;
  const kindMatch = (cat !== 'Манга' || kind === 'Все' || getMangaSubKind(i) === kind)
    && (cat !== 'Аниме' || animeSubKind === 'Все' || getAnimeSubKind(i) === animeSubKind);
  return catMatch && kindMatch;
}

// Панель повторно использует кнопки и счётчики текущего фильтра коллекции.
function updateSideStatuses(counts, activeStatus, reviewCount = 0) {
  const panel = $('sideStatuses');
  if (!panel.children.length) {
    for (const status of ['Все', 'Смотрю/Читаю', 'Просмотрено/Прочитано', 'В планах', 'Отложено', 'Любимое', 'Брошено', '__review__']) {
      const label = status === '__review__' ? 'Разобрать' : status === 'Просмотрено/Прочитано' ? 'Завершено' : status.replace('/', ' / ');
      const shortcut = el('button', 'side-link', label);
      shortcut.type = 'button';
      shortcut.dataset.status = status;
      shortcut.append(el('span'));
      shortcut.onclick = () => {
        if ($('titlePageView').style.display === 'block') applyMainTabView('collection');
        document.querySelector('#hybStatusTabs [data-st="' + status + '"]').click();
        window.scrollTo({ top: 0 });
      };
      panel.append(shortcut);
    }
  }
  for (const button of panel.children) {
    const status = button.dataset.status;
    const isReview = status === '__review__';
    button.hidden = isReview && !reviewCount;
    button.lastElementChild.textContent = String(isReview ? reviewCount : counts[status] || 0);
    button.setAttribute('aria-pressed', String(status === activeStatus));
    button.classList.toggle('selected', status === activeStatus);
  }
}

function syncHybridStatusTabsUI() {
  const vis = getVisibleItems();
  const curSt = $('statusFilter').value;

  const computed = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.computeCategoryStatusCounts === 'function')
    ? KirokuEngine.computeCategoryStatusCounts(vis, {
        cat,
        kind,
        animeSubKind,
        videoSubKind,
        kinoCategories: KINO,
        getMangaSubKind,
        getAnimeSubKind
      })
    : (() => {
        const catVis = vis.filter(matchesSelectedCategory);
        return {
          counts: {
            'Все': catVis.length,
            'Смотрю/Читаю': catVis.filter(i => i.status === 'Смотрю/Читаю' || i.status === 'Пересматриваю').length,
            'В планах': catVis.filter(i => i.status === 'В планах').length,
            'Просмотрено/Прочитано': catVis.filter(i => i.status === 'Просмотрено/Прочитано').length,
            'Отложено': catVis.filter(i => i.status === 'Отложено').length,
            'Брошено': catVis.filter(i => i.status === 'Брошено').length,
            'Любимое': catVis.filter(i => i.fav).length
          },
          reviewCount: catVis.filter(i => i.needsReview).length
        };
      })();

  $('collectionTotal').textContent = String(vis.length);
  const counts = computed.counts;
  const reviewCount = computed.reviewCount;

  const revBtn = $('reviewTabBtn');
  if (revBtn) {
    revBtn.style.display = reviewCount > 0 ? '' : 'none';
    revBtn.textContent = `📥 Разобрать (${reviewCount})`;
  }

  const colLabels = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.getCollectionStatusLabels === 'function')
    ? KirokuEngine.getCollectionStatusLabels(vis, cat)
    : {
        watching: getStatusLabelForCategory('Смотрю/Читаю', cat),
        completed: getStatusLabelForCategory('Просмотрено/Прочитано', cat)
      };
  const labels = {
    'Все': 'Все',
    'Смотрю/Читаю': colLabels.watching,
    'В планах': 'В планах',
    'Просмотрено/Прочитано': colLabels.completed,
    'Отложено': 'Отложено',
    'Брошено': 'Брошено',
    'Любимое': 'Любимое'
  };
  const revOpen = $('reviewItemsBox')?.style.display !== 'none';
  const favCharsOpen = $('favCharsViewBox')?.style.display !== 'none';
  const specialOpen = revOpen || favCharsOpen;
  updateSideStatuses(counts, revOpen ? '__review__' : favCharsOpen ? 'Любимое' : curSt, reviewCount);
  const inFavSection = !revOpen && (curSt === 'Любимое' || favCharsOpen);
  const favCharsCount = Array.isArray(prof.favChars) ? prof.favChars.length : 0;
  const favTitlesCount = counts['Любимое'] || 0;
  document.querySelectorAll('#hybStatusTabs .hyb-st-tab').forEach(btn => {
    const st = btn.dataset.st;
    if (st === '__review__') return;
    btn.textContent = `${labels[st] || st} (${counts[st] || 0})`;
    if (st === 'Любимое') {
      btn.classList.toggle('on', inFavSection);
    } else {
      btn.classList.toggle('on', curSt === st && !specialOpen);
    }
  });
  const favSecBar = $('favSectionTabs');
  if (favSecBar) {
    favSecBar.style.display = inFavSection ? 'flex' : 'none';
  }
  const favTitlesBtn = $('favTitlesTabBtn');
  if (favTitlesBtn) {
    favTitlesBtn.textContent = `❤ Любимые тайтлы (${favTitlesCount})`;
    favTitlesBtn.classList.toggle('on', inFavSection && !favCharsOpen);
    favTitlesBtn.setAttribute('aria-selected', inFavSection && !favCharsOpen ? 'true' : 'false');
  }
  const favCharsBtn = $('favCharsTabBtn');
  if (favCharsBtn) {
    favCharsBtn.textContent = `🌟 Любимые персонажи (${favCharsCount})`;
    favCharsBtn.classList.toggle('on', inFavSection && favCharsOpen);
    favCharsBtn.setAttribute('aria-selected', inFavSection && favCharsOpen ? 'true' : 'false');
  }
  document.querySelectorAll('#hybListCardsRow .hyb-lcard').forEach(card => {
    card.classList.toggle('active', card.dataset.st === curSt && !specialOpen);
  });
  if (typeof syncBulkStatusSelects === 'function') syncBulkStatusSelects(cat);
}

// --- Умный трекер серий / глав (хелперы UI) ---
function isItemProgressTrackable(item) {
  if (!item) return false;
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.isTrackableProgressItem === 'function') {
    return KirokuEngine.isTrackableProgressItem(item);
  }
  if (item.category === 'Фильм') return false;
  if (item.category === 'Аниме' && (String(item.format || '').toUpperCase() === 'MOVIE' || (num(item.eps) === 1 && num(item.dur) >= 50))) return false;
  return ['Аниме', 'Сериал', 'Манга', 'Ранобэ'].includes(item.category);
}

function getItemProgressUnit(item) {
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.getProgressUnit === 'function') {
    return KirokuEngine.getProgressUnit(item);
  }
  return (item && (item.category === 'Манга' || item.category === 'Ранобэ')) ? 'гл.' : 'эп.';
}

function isItemProgressLocked(item) {
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.isProgressLocked === 'function') {
    return KirokuEngine.isProgressLocked(item);
  }
  return Boolean(item && item.status === 'Просмотрено/Прочитано');
}

function syncItemProgressOnStatusChange(item, newStatus) {
  if (!item) return;
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.applyStatusProgressTransition === 'function') {
    KirokuEngine.applyStatusProgressTransition(item, newStatus);
  } else if (newStatus === 'Просмотрено/Прочитано' && num(item.eps) > 0) {
    item.watchedEps = Math.round(num(item.eps));
  }
}

function formatCardEpsMeta(item) {
  if (!item) return '';
  const fmtUpper = String(item.format || '').trim().toUpperCase();
  if (item.category === 'Фильм' || fmtUpper === 'MOVIE' || String(item.tmdb || '').startsWith('movie/')) return '';
  const unit = getItemProgressUnit(item);
  const total = Math.max(0, Math.floor(num(item.eps)));
  const watched = Math.max(0, Math.floor(num(item.watchedEps)));
  const trackable = isItemProgressTrackable(item);
  const activeStatus = item.status === 'Смотрю/Читаю' || item.status === 'Пересматриваю';
  const hasPartialProgress = watched > 0 && (total === 0 || watched < total) && item.status !== 'Просмотрено/Прочитано';
  if (trackable && (activeStatus || hasPartialProgress)) {
    if (total > 0) return `${Math.min(watched, total)} / ${total} ${unit}`;
    if (watched > 0) return `${watched} ${unit}`;
  }
  return total ? `${total} ${unit}` : '';
}

const _cardProgressLastTapMs = new Map();
const _cardProgressBumpIds = new Set();

function triggerCardProgressBump(itemId) {
  const key = String(itemId);
  _cardProgressBumpIds.add(key);
  setTimeout(() => _cardProgressBumpIds.delete(key), 420);
}

function buildCardProgressUI(pc, info, i) {
  const trackable = isItemProgressTrackable(i);
  const total = Math.max(0, Math.floor(num(i.eps)));
  const watched = Math.max(0, Math.floor(num(i.watchedEps)));
  const isActiveWatch = i.status === 'Смотрю/Читаю' || i.status === 'Пересматриваю';

  // Тонкая полоска прогресса 3px по низу постера
  let progTrack = pc.querySelector('.pc-prog-track');
  const showBar = trackable && total > 0 && (isActiveWatch || watched > 0);
  if (showBar) {
    if (!progTrack) {
      progTrack = el('div', 'pc-prog-track');
      progTrack.append(el('div', 'pc-prog-fill'));
      pc.append(progTrack);
    }
    const pct = Math.min(100, Math.max(0, Math.round((Math.min(watched, total) / total) * 100)));
    progTrack.firstChild.style.width = pct + '%';
    progTrack.firstChild.classList.toggle('is-complete', pct >= 100);
  } else if (progTrack) {
    progTrack.remove();
  }

  // Компактный степпер быстрого прогресса [ − | 10/26 гл. | +1 ] или [ − | ✓ Завершить ] в нижней зоне .ci
  let epRow = info.querySelector('.card-ep-row');
  if (trackable && isActiveWatch) {
    const unit = getItemProgressUnit(i);
    const doneAll = total > 0 && watched >= total;
    const itemIdKey = String(i.id);
    const shortTitle = String(i.title || '').length > 28
      ? String(i.title || '').slice(0, 27).trimEnd() + '…'
      : String(i.title || '');
    const doneStatusLabel = getStatusLabelForCategory('Просмотрено/Прочитано', i.category);

    if (!epRow) {
      epRow = el('div', 'card-ep-row');
      info.append(epRow);
    }
    epRow.replaceChildren();

    const stepper = el('div', 'card-ep-stepper' + (doneAll ? ' is-done' : ''));
    stepper.onclick = e => e.stopPropagation();

    const runCompleteItem = () => {
      const target = items.find(x => String(x.id) === itemIdKey) || i;
      const nowMs = Date.now();
      const res = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.completeItemFromProgress === 'function')
        ? KirokuEngine.completeItemFromProgress(target, nowMs)
        : (() => {
            const snap = {
              prevStatus: target.status || 'Смотрю/Читаю',
              prevCompletedAt: target.completedAt || null,
              prevWatchedEps: Math.max(0, Math.floor(num(target.watchedEps)))
            };
            if (target.status === 'Просмотрено/Прочитано') return { changed: false, snapshot: snap };
            target.status = 'Просмотрено/Прочитано';
            if (!target.completedAt) target.completedAt = nowMs;
            const tot = Math.max(0, Math.floor(num(target.eps)));
            if (tot > 0) target.watchedEps = tot;
            return { changed: true, snapshot: snap };
          })();
      if (!res.changed) return;
      target.updatedAt = nowMs;
      target.lastActionAt = nowMs;
      cloudSave(target);
      refresh();
      const targetDoneLbl = getStatusLabelForCategory('Просмотрено/Прочитано', target.category);
      toast(`«${shortTitle}» → «${targetDoneLbl}»`, false, {
        label: 'Отменить',
        fn: () => {
          const cur = items.find(x => String(x.id) === itemIdKey) || target;
          if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.restoreItemProgressSnapshot === 'function') {
            KirokuEngine.restoreItemProgressSnapshot(cur, res.snapshot);
          } else if (res.snapshot) {
            cur.status = res.snapshot.prevStatus;
            if (res.snapshot.prevCompletedAt) cur.completedAt = res.snapshot.prevCompletedAt;
            else delete cur.completedAt;
            cur.watchedEps = res.snapshot.prevWatchedEps;
          }
          cur.updatedAt = Date.now();
          cloudSave(cur);
          refresh();
        }
      });
    };

    const runStep = delta => {
      const target = items.find(x => String(x.id) === itemIdKey) || i;
      const nowMs = Date.now();
      const lastTap = _cardProgressLastTapMs.get(itemIdKey) || 0;
      const act = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.computeCardProgressAction === 'function')
        ? KirokuEngine.computeCardProgressAction(target, delta, nowMs, lastTap, 320)
        : (() => {
            if (nowMs - lastTap < 320) return { allowed: false, throttled: true, changed: false };
            const tot = Math.max(0, Math.floor(num(target.eps)));
            const prev = Math.max(0, Math.floor(num(target.watchedEps)));
            const next = tot > 0 ? Math.min(tot, Math.max(0, prev + delta)) : Math.max(0, prev + delta);
            return {
              allowed: next !== prev,
              throttled: false,
              changed: next !== prev,
              prev,
              next,
              total: tot,
              reachedTotal: tot > 0 && next >= tot && prev < tot
            };
          })();
      if (act.throttled || !act.allowed) return;
      _cardProgressLastTapMs.set(itemIdKey, nowMs);
      target.watchedEps = act.next;
      target.updatedAt = nowMs;
      target.lastActionAt = nowMs;
      triggerCardProgressBump(target.id);
      cloudSave(target);
      refresh({ itemId: target.id });

      const prevVal = act.prev;
      const countText = act.total > 0 ? `${act.next}/${act.total} ${unit}` : `${act.next} ${unit}`;
      if (act.reachedTotal) {
        toast(`«${shortTitle}»: все ${act.total} ${unit} отмечены!`, false, {
          label: `В «${doneStatusLabel}»`,
          fn: runCompleteItem
        });
      } else {
        toast(`«${shortTitle}»: ${countText}`, false, {
          label: 'Отменить',
          fn: () => {
            const cur = items.find(x => String(x.id) === itemIdKey) || target;
            if (isItemProgressLocked(cur)) return;
            cur.watchedEps = prevVal;
            cur.updatedAt = Date.now();
            _cardProgressLastTapMs.delete(itemIdKey);
            triggerCardProgressBump(cur.id);
            cloudSave(cur);
            refresh({ itemId: cur.id });
          }
        });
      }
    };

    const minusBtn = el('button', 'card-ep-minus-btn', '−');
    minusBtn.type = 'button';
    minusBtn.disabled = watched <= 0;
    minusBtn.title = `Уменьшить на 1 ${unit}`;
    minusBtn.setAttribute('aria-label', `Уменьшить на 1 ${unit}: ${i.title || ''}`);
    minusBtn.onclick = e => {
      e.stopPropagation();
      runStep(-1);
    };

    const countEl = el('span', 'card-ep-count' + (_cardProgressBumpIds.has(itemIdKey) ? ' is-bump' : ''));
    const numSpan = el('span', 'card-ep-num', total > 0 ? `${Math.min(watched, total)}/${total}` : String(watched));
    const unitSpan = el('span', 'card-ep-unit', ' ' + unit);
    countEl.append(numSpan, unitSpan);
    countEl.title = total > 0 ? `${Math.min(watched, total)} из ${total} ${unit}` : `${watched} ${unit}`;

    stepper.append(minusBtn, countEl);

    if (doneAll) {
      const finBtn = el('button', 'card-ep-finish-btn', '✓ Завершить');
      finBtn.type = 'button';
      finBtn.title = `Перевести в «${doneStatusLabel}»`;
      finBtn.setAttribute('aria-label', `Перевести «${i.title || ''}» в «${doneStatusLabel}»`);
      finBtn.onclick = e => {
        e.stopPropagation();
        runCompleteItem();
      };
      stepper.append(finBtn);
    } else {
      const plusBtn = el('button', 'card-ep-plus-btn', '+1');
      plusBtn.type = 'button';
      plusBtn.title = `Отметить +1 ${unit}`;
      plusBtn.setAttribute('aria-label', `Отметить +1 ${unit}: ${i.title || ''}`);
      plusBtn.onclick = e => {
        e.stopPropagation();
        runStep(1);
      };
      stepper.append(plusBtn);
    }

    epRow.append(stepper);
  } else if (epRow) {
    epRow.remove();
  }
}

function renderEpisodeProgressControl(containerEl, item, onAfterChange = null) {
  if (!containerEl) return;
  if (!item || !isItemProgressTrackable(item)) {
    containerEl.style.display = 'none';
    containerEl.replaceChildren();
    return;
  }
  const unit = getItemProgressUnit(item);
  const isRead = isReadCategory(item.category);
  const seasonsList = (!isRead && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeSeasonsMeta === 'function')
    ? KirokuEngine.normalizeSeasonsMeta(item.seasonsMeta, Math.max(0, Math.floor(num(item.eps))), Math.max(0, Math.floor(num(item.seasons))))
    : [];
  const hasMultiSeasons = seasonsList.length > 1;
  const seasonsSum = hasMultiSeasons ? seasonsList.reduce((s, x) => s + x.eps, 0) : 0;
  const total = Math.max(0, Math.floor(num(item.eps))) || seasonsSum;
  const locked = isItemProgressLocked(item);
  if (locked && total > 0 && num(item.watchedEps) < total) {
    item.watchedEps = total;
  }
  const curVal = Math.max(0, Math.floor(num(item.watchedEps)));
  const seasonPos = (hasMultiSeasons && typeof KirokuEngine !== 'undefined' && KirokuEngine.watchedEpsToSeasonEp)
    ? KirokuEngine.watchedEpsToSeasonEp(curVal, seasonsList)
    : null;

  containerEl.style.display = 'flex';
  containerEl.classList.toggle('is-locked', locked);
  containerEl.replaceChildren();

  const titleWrap = el('div', 'ep-tracker-title');
  titleWrap.append(el('span', null, isRead ? 'Прогресс чтения' : 'Прогресс просмотра'));
  if (locked) {
    titleWrap.append(el('small', 'ep-lock-note', '🔒 Завершено — смените статус, чтобы менять'));
  } else if (hasMultiSeasons && seasonPos) {
    const pct = total > 0 ? Math.min(100, Math.round((Math.min(curVal, total) / total) * 100)) : 0;
    titleWrap.append(el('small', null, `Сезон ${seasonPos.season}, серия ${seasonPos.ep} · всего ${Math.min(curVal, total)} / ${total} ${unit} (${pct}%)`));
  } else if (total > 0) {
    const pct = Math.min(100, Math.round((Math.min(curVal, total) / total) * 100));
    titleWrap.append(el('small', null, `Прогресс: ${pct}% · нажмите на число для ввода`));
  } else {
    titleWrap.append(el('small', null, 'Нажмите на число, чтобы ввести вручную'));
  }

  const ctrl = el('div', 'ep-tracker-ctrl');
  const commitChange = nextVal => {
    const target = items.find(x => String(x.id) === String(item.id)) || item;
    const res = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.setWatchedEps === 'function')
      ? KirokuEngine.setWatchedEps(target, nextVal)
      : (() => {
          if (isItemProgressLocked(target)) return { changed: false, locked: true, value: num(target.watchedEps), reachedTotal: false };
          const tot = Math.max(0, Math.floor(num(target.eps)));
          const prev = Math.max(0, Math.floor(num(target.watchedEps)));
          const clean = Math.max(0, Math.floor(Number(nextVal) || 0));
          const nxt = tot > 0 ? Math.min(tot, clean) : Math.min(99999, clean);
          target.watchedEps = nxt;
          return { changed: nxt !== prev, locked: false, value: nxt, reachedTotal: tot > 0 && nxt >= tot && prev < tot };
        })();
    if (res.locked) {
      toast(`В статусе «${getStatusLabelForCategory(target.status, target.category)}» прогресс зафиксирован. Смените статус для редактирования.`);
      return;
    }
    if (res.changed) {
      const nowTs = Date.now();
      target.updatedAt = nowTs;
      target.lastActionAt = nowTs;
      cloudSave(target);
      refresh({ itemId: target.id });
      if (res.reachedTotal) {
        toast(`Все ${total} ${unit} отмечены!`);
      }
    }
    renderEpisodeProgressControl(containerEl, target, onAfterChange);
    if (typeof onAfterChange === 'function') onAfterChange(target);
  };

  if (hasMultiSeasons && seasonPos) {
    const sSel = el('select', 'ep-season-sel');
    sSel.setAttribute('aria-label', 'Выбор сезона');
    sSel.title = locked ? 'Смените статус для редактирования' : 'Выберите сезон';
    sSel.disabled = locked;
    seasonsList.forEach(s => {
      const opt = new Option(`С${s.n}`, String(s.n));
      opt.title = `Сезон ${s.n} (${s.eps} эп.)`;
      sSel.append(opt);
    });
    sSel.value = String(seasonPos.season);
    sSel.onclick = e => e.stopPropagation();
    sSel.onchange = e => {
      e.stopPropagation();
      if (locked) return;
      const pickedS = Math.floor(Number(sSel.value) || seasonsList[0].n);
      const sObj = seasonsList.find(x => x.n === pickedS) || seasonsList[0];
      const epInTarget = Math.min(Math.max(1, seasonPos.ep || 1), sObj.eps);
      const nextWatched = KirokuEngine.seasonEpToWatchedEps(pickedS, epInTarget, seasonsList);
      commitChange(nextWatched);
    };
    ctrl.append(sSel);
  }

  const minusBtn = el('button', 'ep-step-btn', '−');
  minusBtn.type = 'button';
  minusBtn.disabled = locked || curVal <= 0;
  minusBtn.title = locked ? 'Смените статус для редактирования' : `Уменьшить на 1 ${unit}`;
  minusBtn.onclick = e => {
    e.stopPropagation();
    commitChange(curVal - 1);
  };

  const valLabel = (hasMultiSeasons && seasonPos)
    ? `${seasonPos.ep} / ${seasonPos.seasonTotal} ${unit}`
    : (total > 0 ? `${Math.min(curVal, total)} / ${total} ${unit}` : `${curVal} ${unit}`);
  const valBtn = el('button', 'ep-val-btn', valLabel);
  valBtn.type = 'button';
  valBtn.disabled = locked;
  valBtn.title = locked
    ? 'Прогресс зафиксирован для завершённого тайтла'
    : (hasMultiSeasons && seasonPos
        ? `Сезон ${seasonPos.season}: нажмите, чтобы ввести номер серии (1–${seasonPos.seasonTotal})`
        : 'Нажмите, чтобы ввести номер вручную');
  valBtn.onclick = e => {
    e.stopPropagation();
    if (locked) return;
    const inp = el('input', 'ep-inline-input');
    inp.type = 'number';
    inp.min = '0';
    if (hasMultiSeasons && seasonPos) {
      inp.max = String(seasonPos.seasonTotal);
      inp.value = String(seasonPos.ep);
      inp.setAttribute('aria-label', `Серия в сезоне ${seasonPos.season}`);
    } else {
      if (total > 0) inp.max = String(total);
      inp.value = String(curVal);
      inp.setAttribute('aria-label', isRead ? 'Прочитано глав' : 'Просмотрено серий');
    }
    let finished = false;
    const done = save => {
      if (finished) return;
      finished = true;
      if (save) {
        if (hasMultiSeasons && seasonPos && typeof KirokuEngine !== 'undefined' && KirokuEngine.seasonEpToWatchedEps) {
          const epVal = Math.max(0, Math.min(seasonPos.seasonTotal, Math.floor(Number(inp.value) || 0)));
          commitChange(KirokuEngine.seasonEpToWatchedEps(seasonPos.season, epVal, seasonsList));
        } else {
          commitChange(inp.value);
        }
      } else {
        renderEpisodeProgressControl(containerEl, item, onAfterChange);
      }
    };
    inp.onkeydown = ev => {
      if (ev.key === 'Enter') { ev.preventDefault(); done(true); }
      else if (ev.key === 'Escape') { ev.preventDefault(); done(false); }
    };
    inp.onblur = () => done(true);
    valBtn.replaceWith(inp);
    inp.focus();
    inp.select();
  };

  const plusBtn = el('button', 'ep-step-btn', containerEl.classList.contains('tp-ep-tracker-wrap') ? '+1' : '+');
  plusBtn.type = 'button';
  plusBtn.disabled = locked || (total > 0 && curVal >= total);
  plusBtn.title = locked ? 'Смените статус для редактирования' : `Прибавить +1 ${unit}`;
  plusBtn.onclick = e => {
    e.stopPropagation();
    commitChange(curVal + 1);
  };

  ctrl.append(minusBtn, valBtn, plusBtn);
  if (total && containerEl.classList.contains('tp-ep-tracker-wrap')) {
    const progress = el('progress');
    progress.max = total;
    progress.value = Math.min(curVal, total);
    progress.setAttribute('aria-label', isRead ? 'Прочитано' : 'Просмотрено');
    titleWrap.append(progress);
  }
  containerEl.append(titleWrap, ctrl);
}

// Ленивая пагинация для мгновенной работы при 500–1000+ тайтлах
function getActiveRenderPageSize() {
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.getCollectionRenderBatchSize === 'function') {
    return KirokuEngine.getCollectionRenderBatchSize(window.innerWidth);
  }
  return window.innerWidth <= 768 ? 48 : 60;
}
let currentRenderLimit = getActiveRenderPageSize();

function createCollectionCardNode(i, renderMeta = null) {
  const stLabel = getStatusLabelForCategory(i.status, i.category);
  const card = el('div', 'card'), pc = el('div', 'pc'), img = el('img'), stEl = el('div', 'status', stLabel);
  card.dataset.id = String(i.id);
  card._item = i;
  stEl.dataset.s = i.status;
  const imgStrategy = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.getCardImageLoadingStrategy === 'function')
    ? KirokuEngine.getCardImageLoadingStrategy(renderMeta?.index || 0, {
        isAppend: Boolean(renderMeta?.isAppend),
        isMobile: Boolean(renderMeta?.isMobile)
      })
    : { loading: 'lazy', decoding: 'async', fetchPriority: 'auto', animateEntrance: !renderMeta?.isAppend };
  img.loading = imgStrategy.loading;
  img.decoding = imgStrategy.decoding;
  if ('fetchPriority' in img) img.fetchPriority = imgStrategy.fetchPriority;
  if (!imgStrategy.animateEntrance) card.classList.add('card-no-anim');
  applyPosterImg(img, i.poster, i);
  const ov = el('div', 'ov'); ov.append(el('p', null, i.description || 'Описание отсутствует.'));
  pc.append(img, ov, stEl);
  const rightBadges = el('div', 'pc-badges-right');
  if (i.ongoing) rightBadges.append(el('div', 'ong', 'ОНГОИНГ'));
  else if (i.upcoming) rightBadges.append(el('div', 'anon-badge', 'АНОНС'));
  if (i.fav) { const hb = el('div', 'fav-heart-badge', '❤'); hb.title = 'В любимом'; rightBadges.append(hb); }
  if (i.pin) { const pb = el('div', 'pin-badge', '📌'); pb.title = 'Закреплено'; rightBadges.append(pb); }
  if (rightBadges.children.length) pc.append(rightBadges);
  const ratingInfo = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveTitleRatingDisplay === 'function')
    ? KirokuEngine.resolveTitleRatingDisplay(i)
    : { hasMyRating: num(i.rating) > 0, myRating: num(i.rating) > 0 ? String(i.rating) : '', hasExtRating: num(i.extRating) > 0, extRating: num(i.extRating) > 0 ? String(i.extRating) : '', extSrc: i.extSrc || '' };
  if (ratingInfo.hasMyRating) {
    const mineBadge = el('div', 'mine', '★ ' + ratingInfo.myRating);
    mineBadge.title = `Моя оценка: ${ratingInfo.myRating}/10`;
    pc.append(mineBadge);
  }

  const info = el('div', 'ci'), row = el('div', 'cm');
  const fmtStr = displayFormatLabel(i);
  const metaLine = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatMiniCardMetaLine === 'function')
    ? KirokuEngine.formatMiniCardMetaLine(i, fmtStr, { includeProgress: true })
    : [i.year, fmtStr, formatCardEpsMeta(i)].filter(Boolean).join(' • ');
  const scoreVal = ratingInfo.hasMyRating
    ? `★ ${ratingInfo.myRating}`
    : (ratingInfo.hasExtRating ? `★ ${ratingInfo.extRating}` : '');
  const scoreEl = el('span', 'star', scoreVal);
  if (scoreVal) {
    scoreEl.title = ratingInfo.hasMyRating
      ? `Моя оценка: ${ratingInfo.myRating}/10`
      : (ratingInfo.extSrc ? `Рейтинг сообщества: ${ratingInfo.extSrc}` : 'Рейтинг сообщества');
  } else {
    scoreEl.style.display = 'none';
  }
  row.append(
    el('span', null, metaLine),
    scoreEl
  );
  const descSnip = el('div', 'list-desc-snip', i.description || 'Описание отсутствует.');
  const bd = el('div', 'bd2'), st2 = el('div', 'status', stLabel); st2.dataset.s = i.status; bd.append(st2);
  if (i.fav) bd.append(el('span', 'chip', '❤ Любимое'));
  if (num(i.rewatchCount) > 0) bd.append(el('span', 'chip', `🔁 ×${i.rewatchCount}`));
  if (i.importSource) bd.append(el('span', 'imp-badge', `Импорт: ${i.importSource}`));
  if (i.needsReview) bd.append(el('span', 'review-badge', '📥 На разбор'));
  if (i.ongoing) bd.append(el('div', 'ong', 'ОНГОИНГ'));

  // Кнопка «⋮» для быстрой смены статуса в компактном списке на телефоне и ПК
  const dotsBtn = el('button', 'card-dots-btn', '⋮');
  dotsBtn.type = 'button';
  dotsBtn.title = 'Сменить статус или добавить в Любимое';
  dotsBtn.onclick = e => {
    e.stopPropagation();
    openQuickAddStatusMenu(dotsBtn, card._item || i, null);
  };

  const addedStr = formatAddedDateRu(i);
  const metaTagsLine = [(i.tags || []).slice(0, 3).join(', '), addedStr ? 'Добавлено: ' + addedStr : ''].filter(Boolean).join(' · ');
  info.append(Object.assign(el('h3', 'title', i.title), {title: i.title}), row, descSnip, el('div', 'tg', metaTagsLine), bd);
  buildCardProgressUI(pc, info, i);
  card.append(pc, info, dotsBtn);
  card.tabIndex = 0;
  card.onclick = () => {
    if ($('qaFloatMenu')?.classList.contains('open')) { closeQuickAddStatusMenu(); return; }
    openDetail((card._item || i).id);
  };
  card.onkeydown = e => { if (e.key === 'Enter') openDetail((card._item || i).id); };
  return card;
}

// Точечное обновление существующей карточки в DOM без пересоздания узла и картинки (устраняет «дрожание» сетки)
function patchCollectionCardNode(card, i) {
  if (!card || !i) return;
  card._item = i;
  const stLabel = getStatusLabelForCategory(i.status, i.category);
  const pc = card.querySelector('.pc');
  const info = card.querySelector('.ci');
  if (pc) {
    const img = pc.querySelector('img');
    const nextPoster = i.poster || '';
    if (img && img.dataset.rawPoster !== nextPoster) {
      applyPosterImg(img, i.poster, i);
    }
    const ovP = pc.querySelector('.ov p');
    if (ovP) ovP.textContent = i.description || 'Описание отсутствует.';
    const stEl = pc.querySelector(':scope > .status');
    if (stEl) {
      stEl.textContent = stLabel;
      stEl.dataset.s = i.status;
    }
    let rightBadges = pc.querySelector('.pc-badges-right');
    if (i.ongoing || i.upcoming || i.fav || i.pin) {
      if (!rightBadges) {
        rightBadges = el('div', 'pc-badges-right');
        pc.append(rightBadges);
      }
      rightBadges.replaceChildren();
      if (i.ongoing) rightBadges.append(el('div', 'ong', 'ОНГОИНГ'));
      else if (i.upcoming) rightBadges.append(el('div', 'anon-badge', 'АНОНС'));
      if (i.fav) { const hb = el('div', 'fav-heart-badge', '❤'); hb.title = 'В любимом'; rightBadges.append(hb); }
      if (i.pin) { const pb = el('div', 'pin-badge', '📌'); pb.title = 'Закреплено'; rightBadges.append(pb); }
    } else if (rightBadges) {
      rightBadges.remove();
    }
    const ratingInfo = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveTitleRatingDisplay === 'function')
      ? KirokuEngine.resolveTitleRatingDisplay(i)
      : { hasMyRating: num(i.rating) > 0, myRating: num(i.rating) > 0 ? String(i.rating) : '', hasExtRating: num(i.extRating) > 0, extRating: num(i.extRating) > 0 ? String(i.extRating) : '', extSrc: i.extSrc || '' };
    let mineEl = pc.querySelector('.mine');
    if (ratingInfo.hasMyRating) {
      if (!mineEl) { mineEl = el('div', 'mine'); pc.append(mineEl); }
      mineEl.textContent = '★ ' + ratingInfo.myRating;
      mineEl.title = `Моя оценка: ${ratingInfo.myRating}/10`;
    } else if (mineEl) {
      mineEl.remove();
    }
  }
  const titleEl = card.querySelector('.title');
  if (titleEl) { titleEl.textContent = i.title; titleEl.title = i.title; }
  const cm = card.querySelector('.cm');
  if (cm) {
    const ratingInfo = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveTitleRatingDisplay === 'function')
      ? KirokuEngine.resolveTitleRatingDisplay(i)
      : { hasMyRating: num(i.rating) > 0, myRating: num(i.rating) > 0 ? String(i.rating) : '', hasExtRating: num(i.extRating) > 0, extRating: num(i.extRating) > 0 ? String(i.extRating) : '', extSrc: i.extSrc || '' };
    const fmtStr = displayFormatLabel(i);
    const metaLine = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatMiniCardMetaLine === 'function')
      ? KirokuEngine.formatMiniCardMetaLine(i, fmtStr, { includeProgress: true })
      : [i.year, fmtStr, formatCardEpsMeta(i)].filter(Boolean).join(' • ');
    const scoreVal = ratingInfo.hasMyRating
      ? `★ ${ratingInfo.myRating}`
      : (ratingInfo.hasExtRating ? `★ ${ratingInfo.extRating}` : '');
    if (cm.children[0]) cm.children[0].textContent = metaLine;
    if (cm.children[1]) {
      cm.children[1].textContent = scoreVal;
      cm.children[1].style.display = scoreVal ? '' : 'none';
      cm.children[1].title = scoreVal
        ? (ratingInfo.hasMyRating ? `Моя оценка: ${ratingInfo.myRating}/10` : (ratingInfo.extSrc ? `Рейтинг сообщества: ${ratingInfo.extSrc}` : 'Рейтинг сообщества'))
        : '';
    }
  }
  const descSnip = card.querySelector('.list-desc-snip');
  if (descSnip) descSnip.textContent = i.description || 'Описание отсутствует.';
  const tgEl = card.querySelector('.tg');
  if (tgEl) {
    const addedStr = formatAddedDateRu(i);
    tgEl.textContent = [(i.tags || []).slice(0, 3).join(', '), addedStr ? 'Добавлено: ' + addedStr : ''].filter(Boolean).join(' · ');
  }
  const bd = card.querySelector('.bd2');
  if (bd) {
    bd.replaceChildren();
    const st2 = el('div', 'status', stLabel); st2.dataset.s = i.status; bd.append(st2);
    if (i.fav) bd.append(el('span', 'chip', '❤ Любимое'));
    if (num(i.rewatchCount) > 0) bd.append(el('span', 'chip', `🔁 ×${i.rewatchCount}`));
    if (i.importSource) bd.append(el('span', 'imp-badge', `Импорт: ${i.importSource}`));
    if (i.needsReview) bd.append(el('span', 'review-badge', '📥 На разбор'));
    if (i.ongoing) bd.append(el('div', 'ong', 'ОНГОИНГ'));
  }
  if (pc && info) buildCardProgressUI(pc, info, i);
  card.classList.toggle('sel', Boolean(selMode && (typeof selHas === 'function' ? selHas(i.id) : selSet.has(i.id))));
}

function getItemReleaseState(item, meta = null) {
  if (!item && !meta) return 'finished';
  const rawSt = String(meta?.status || item?.releaseStatus || '').trim().toUpperCase();
  if (Boolean(item?.ongoing) || Boolean(meta?.isOngoingTmdb) || rawSt === 'RELEASING' || rawSt === 'ONGOING' || rawSt === 'AIRING' || rawSt === 'PUBLISHING') {
    return 'ongoing';
  }
  const curYear = new Date().getFullYear();
  const yr = Number(item?.year || meta?.startDate?.year || 0);
  if (Boolean(item?.upcoming) || rawSt === 'NOT_YET_RELEASED' || rawSt === 'ANONS' || rawSt === 'UPCOMING' || (yr > curYear && rawSt !== 'FINISHED' && rawSt !== 'RELEASED')) {
    return 'upcoming';
  }
  return 'finished';
}

function matchesReleaseFilter(i) {
  if (ongOnly) return getItemReleaseState(i) === 'ongoing';
  if (finOnly) return getItemReleaseState(i) === 'finished';
  return true;
}

function itemMatchesCurrentCollectionFilter(i) {
  if (!i) return false;
  const q = $('searchInput').value.toLowerCase().trim(), st = $('statusFilter').value, tg = $('tagFilter').value, lf = $('listFilter').value;
  const stMatch = st === 'Все' ? true
    : st === 'Любимое' ? !!i.fav
    : st === 'Смотрю/Читаю' ? (i.status === 'Смотрю/Читаю' || i.status === 'Пересматриваю')
    : i.status === st;
  const qMatch = !q
    || (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.itemMatchesSearchText === 'function'
      ? KirokuEngine.itemMatchesSearchText(i, q)
      : (names(i).includes(q) || (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.itemMatchesIdQuery === 'function' && KirokuEngine.itemMatchesIdQuery(i, q))));
  const progMatch = (progFilter === 'all')
    || (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.matchesCollectionProgressFilter === 'function'
      ? KirokuEngine.matchesCollectionProgressFilter(i, progFilter)
      : true);
  return qMatch && matchesSelectedCategory(i) && matchesReleaseFilter(i) && progMatch && (!xf || xmatch(i)) &&
    stMatch &&
    (tg === 'Все' || (i.tags || []).some(t => t.toLowerCase() === tg)) &&
    itemMatchesCollectionListFilter(i, lf);
}

let colGroupFranchises = (() => {
  try { return localStorage.getItem('colGroupFranchises') === '1'; } catch (e) { return false; }
})();
let collectionPage = null;
let _activeFranchiseModalState = null;

function syncColFranchiseBtnUI() {
  const btn = $('colFranchiseBtn');
  if (!btn) return;
  btn.classList.toggle('on', Boolean(colGroupFranchises));
  btn.setAttribute('aria-pressed', colGroupFranchises ? 'true' : 'false');
}

function setColGroupFranchises(enabled, shouldRender = true) {
  colGroupFranchises = Boolean(enabled);
  try { localStorage.setItem('colGroupFranchises', colGroupFranchises ? '1' : '0'); } catch (e) {}
  syncColFranchiseBtnUI();
  if (shouldRender) render(false);
}
window.setColGroupFranchises = setColGroupFranchises;

if ($('colFranchiseBtn')) {
  syncColFranchiseBtnUI();
  $('colFranchiseBtn').onclick = () => {
    setColGroupFranchises(!colGroupFranchises, true);
  };
}

function formatFranchisePartsCountRu(n) {
  const v = Math.max(0, Number(n) || 0);
  return `${v} ${pluralRu(v, 'часть', 'части', 'частей')}`;
}

function formatFranchiseStatusSummary(group) {
  if (!group) return '';
  const sc = group.statusCounts || {};
  const bits = [];
  if (sc.completed > 0) bits.push(`${sc.completed} просм.`);
  if (sc.watching > 0) bits.push(`${sc.watching} смотрю`);
  if (sc.planned > 0) bits.push(`${sc.planned} в планах`);
  if (sc.onHold > 0) bits.push(`${sc.onHold} отлож.`);
  if (sc.dropped > 0) bits.push(`${sc.dropped} брош.`);
  return bits.join(' · ');
}

function createFranchiseCollectionCardNode(group, renderMeta = null) {
  const rep = group.representative || group.items[0];
  const card = el('div', 'card is-franchise');
  card.dataset.franchiseKey = String(group.key || '');
  card._franchiseGroup = group;

  const pc = el('div', 'pc');
  const img = el('img');
  const imgStrategy = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.getCardImageLoadingStrategy === 'function')
    ? KirokuEngine.getCardImageLoadingStrategy(renderMeta?.index || 0, {
        isAppend: Boolean(renderMeta?.isAppend),
        isMobile: Boolean(renderMeta?.isMobile)
      })
    : { loading: 'lazy', decoding: 'async', fetchPriority: 'auto', animateEntrance: !renderMeta?.isAppend };
  img.loading = imgStrategy.loading;
  img.decoding = imgStrategy.decoding;
  if ('fetchPriority' in img) img.fetchPriority = imgStrategy.fetchPriority;
  if (!imgStrategy.animateEntrance) card.classList.add('card-no-anim');
  applyPosterImg(img, group.poster || rep?.poster, rep);

  const ov = el('div', 'ov');
  const partsPreview = group.items.slice(0, 4).map(p => p.title).join(' · ') + (group.count > 4 ? ` и ещё ${group.count - 4}` : '');
  ov.append(el('p', null, partsPreview || rep?.description || 'Нажмите, чтобы открыть все части франшизы.'));

  const frIcon = group.mediaFamily === 'read' ? '📖' : '🎬';
  const countBadge = el('div', 'fr-count-badge', `${frIcon} ${formatFranchisePartsCountRu(group.count)}`);
  countBadge.title = `Во франшизе ${formatFranchisePartsCountRu(group.count)}`;

  const domStatus = group.dominantStatus || rep?.status || 'В планах';
  const stShort = group.completedCount === group.count
    ? `${getStatusLabelForCategory('Просмотрено/Прочитано', group.category)} (${group.count}/${group.count})`
    : (group.completedCount > 0
        ? `${group.completedCount}/${group.count} просм.`
        : getStatusLabelForCategory(domStatus, group.category));
  const stEl = el('div', 'status', stShort);
  stEl.dataset.s = domStatus;

  pc.append(img, ov, countBadge, stEl);

  const rightBadges = el('div', 'pc-badges-right');
  if (group.ongoing) rightBadges.append(el('div', 'ong', 'ОНГОИНГ'));
  else if (group.upcoming) rightBadges.append(el('div', 'anon-badge', 'АНОНС'));
  if (group.favCount > 0) {
    const hb = el('div', 'fav-heart-badge', '❤');
    hb.title = `В любимом: ${group.favCount}`;
    rightBadges.append(hb);
  }
  if (group.pin) {
    const pb = el('div', 'pin-badge', '📌');
    pb.title = 'Закреплено';
    rightBadges.append(pb);
  }
  if (rightBadges.children.length) pc.append(rightBadges);

  const info = el('div', 'ci');
  const row = el('div', 'cm');
  const yearSpan = group.yearMin && group.yearMax && group.yearMin !== group.yearMax
    ? `${group.yearMin}–${group.yearMax}`
    : (group.yearMin ? String(group.yearMin) : '');
  const metaParts = [yearSpan, group.category || '', formatFranchisePartsCountRu(group.count)].filter(Boolean).join(' • ');
  const scoreVal = group.avgMyRating > 0
    ? `★ ${group.avgMyRating}`
    : (group.maxExtRating > 0 ? `★ ${group.maxExtRating}` : '');
  const scoreEl = el('span', 'star', scoreVal);
  if (scoreVal) {
    scoreEl.title = group.avgMyRating > 0
      ? `Средняя моя оценка по франшизе: ${group.avgMyRating}/10`
      : (group.extSrc ? `Рейтинг сообщества: ${group.extSrc}` : 'Рейтинг сообщества');
  } else {
    scoreEl.style.display = 'none';
  }
  row.append(el('span', null, metaParts), scoreEl);

  const summaryTxt = formatFranchiseStatusSummary(group);
  const subMeta = el('div', 'fr-sub-meta', summaryTxt || (group.tags || []).slice(0, 3).join(', '));
  const descSnip = el('div', 'list-desc-snip', partsPreview);
  const bd = el('div', 'bd2');
  const st2 = el('div', 'status', stShort);
  st2.dataset.s = domStatus;
  bd.append(st2, el('span', 'chip', `${frIcon} ${formatFranchisePartsCountRu(group.count)}`));
  if (group.favCount > 0) bd.append(el('span', 'chip', `❤ ${group.favCount}`));

  info.append(
    Object.assign(el('h3', 'title', group.title), { title: `${group.title} (${formatFranchisePartsCountRu(group.count)})` }),
    row,
    subMeta,
    descSnip,
    el('div', 'tg', (group.tags || []).slice(0, 3).join(', ')),
    bd
  );
  card.append(pc, info);
  card.tabIndex = 0;
  card.onclick = () => {
    if ($('qaFloatMenu')?.classList.contains('open')) { closeQuickAddStatusMenu(); return; }
    openFranchiseModal(group, 'collection');
  };
  card.onkeydown = e => {
    if (e.key === 'Enter') openFranchiseModal(group, 'collection');
  };
  return card;
}

function renderFranchiseModalContent(group, mode = 'collection') {
  const titleEl = $('franchiseModalTitle');
  const sumEl = $('franchiseModalSummary');
  const tabsEl = $('franchiseModalTabs');
  const listEl = $('franchiseModalList');
  const badgeEl = $('franchiseModalBadge');
  const kickerEl = $('franchiseModalKicker');
  if (!titleEl || !sumEl || !listEl || !group) return;

  const rawGroupItems = Array.isArray(group.items) ? group.items : (Array.isArray(group.parts) ? group.parts : []);
  const dedupParts = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.deduplicateFranchiseParts === 'function')
    ? KirokuEngine.deduplicateFranchiseParts(rawGroupItems)
    : rawGroupItems;

  const partPlan = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.partitionFranchisePartsForModal === 'function')
    ? KirokuEngine.partitionFranchisePartsForModal(dedupParts, {
        preferredTab: _activeFranchiseModalState?.activeTab || ''
      })
    : null;

  const partCountForBadge = Math.max(dedupParts.length, Number(group.partCount || group.count) || 0);
  const scopeInfo = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveFranchiseScopeInfo === 'function')
    ? KirokuEngine.resolveFranchiseScopeInfo({ ...group, partCount: partCountForBadge, parts: dedupParts })
    : { kind: partCountForBadge === 3 ? 'trilogy' : 'franchise', label: partCountForBadge === 3 ? 'Трилогия' : 'Франшиза', count: partCountForBadge };

  if (kickerEl) {
    kickerEl.textContent = partPlan ? partPlan.modalKicker : '📚 Франшиза';
  }
  if (badgeEl) {
    badgeEl.textContent = scopeInfo.label;
    badgeEl.style.display = 'inline-flex';
  }

  titleEl.textContent = group.title || 'Франшиза';

  sumEl.replaceChildren();
  const addChip = txt => sumEl.append(el('span', 'fr-sum-chip', txt));
  addChip(`${scopeInfo.label} · ${formatFranchisePartsCountRu(partCountForBadge)}`);
  if (group.category && !(partPlan && partPlan.hasSplit)) addChip(group.category);
  const yrMin = Number(group.yearMin) || 0;
  const yrMax = Number(group.yearMax) || 0;
  if (yrMin && yrMax && yrMin !== yrMax) {
    addChip(`📅 ${yrMin}–${yrMax}`);
  } else if (yrMin) {
    addChip(`📅 ${yrMin}`);
  }
  if (mode === 'collection') {
    let cCompleted = 0, cWatching = 0, cPlanned = 0, myRSum = 0, myRCnt = 0;
    dedupParts.forEach(p => {
      if (p.status === 'Просмотрено/Прочитано') cCompleted++;
      else if (p.status === 'Смотрю/Читаю' || p.status === 'Пересматриваю') cWatching++;
      else if (p.status === 'В планах') cPlanned++;
      const mr = num(p.rating);
      if (mr > 0) { myRSum += mr; myRCnt++; }
    });
    const avgMy = myRCnt > 0 ? Math.round((myRSum / myRCnt) * 10) / 10 : 0;
    if (cCompleted > 0) addChip(`✓ Просмотрено: ${cCompleted}`);
    if (cWatching > 0) addChip(`▶ В процессе: ${cWatching}`);
    if (cPlanned > 0) addChip(`📌 В планах: ${cPlanned}`);
    if (avgMy > 0) addChip(`★ Моя ср.: ${avgMy}`);
  } else {
    const idx = typeof getCatalogLookupIndex === 'function' ? getCatalogLookupIndex(true) : null;
    const inColCount = idx && typeof findInCollectionWithIndex === 'function'
      ? dedupParts.filter(p => Boolean(findInCollectionWithIndex(p, idx))).length
      : 0;
    if (inColCount > 0) addChip(`✓ В коллекции: ${inColCount} из ${dedupParts.length}`);
    const maxExt = dedupParts.reduce((mx, p) => Math.max(mx, num(p.extRating || p.ext)), 0);
    if (maxExt > 0) addChip(`★ До ${maxExt}`);
  }

  listEl.replaceChildren();
  if (tabsEl) {
    tabsEl.replaceChildren();
    tabsEl.style.display = 'none';
  }
  const catIdx = mode === 'catalog' && typeof getCatalogLookupIndex === 'function' ? getCatalogLookupIndex(true) : null;

  if (!dedupParts.length) {
    const emptyMsg = el('div', 'fav-chars-empty');
    emptyMsg.append(
      el('div', 'fav-chars-empty-ic', '📚'),
      el('p', null, 'Части этой франшизы не найдены.')
    );
    listEl.append(emptyMsg);
    return;
  }

  const liveById = mode === 'collection'
    ? new Map(getVisibleItems().map(item => [String(item.id), item]))
    : null;
  const createFranchisePartRowNode = (rawPart, displayNum) => {
    const liveMatch = liveById?.get(String(rawPart.id));
    // Если часть была склеена из дублей разных баз внутри окна франшизы, сохраняем её лучший постер и рейтинг поверх живой записи
    const livePart = (mode === 'collection' && liveMatch)
      ? (Array.isArray(rawPart._mergedPartIds) && rawPart._mergedPartIds.length > 1
          ? {
              ...liveMatch,
              poster: rawPart.poster || liveMatch.poster,
              posterFallbacks: rawPart.posterFallbacks || liveMatch.posterFallbacks,
              extRating: Math.max(num(liveMatch.extRating), num(rawPart.extRating)) || liveMatch.extRating || rawPart.extRating,
              extSrc: num(rawPart.extRating) > num(liveMatch.extRating) ? (rawPart.extSrc || liveMatch.extSrc) : (liveMatch.extSrc || rawPart.extSrc)
            }
          : liveMatch)
      : rawPart;
    const colMatch = mode === 'catalog' && catIdx && typeof findInCollectionWithIndex === 'function'
      ? findInCollectionWithIndex(livePart, catIdx)
      : null;

    const row = el('div', 'fr-part-row');
    row.tabIndex = 0;
    const pImg = el('img', 'fr-part-poster');
    pImg.loading = 'lazy';
    applyPosterImg(pImg, livePart.poster, livePart);

    const body = el('div', 'fr-part-body');
    const titleNode = el('div', 'fr-part-title', `${displayNum}. ${livePart.title}`);
    const fmtStr = typeof displayFormatLabel === 'function' ? displayFormatLabel(livePart) : (livePart.format || livePart.category || '');
    const metaLine = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatMiniCardMetaLine === 'function')
      ? KirokuEngine.formatMiniCardMetaLine(livePart, fmtStr, { includeProgress: mode === 'collection' })
      : [livePart.year, fmtStr].filter(Boolean).join(' • ');
    const metaRow = el('div', 'fr-part-meta');
    if (metaLine) metaRow.append(el('span', null, metaLine));

    const rInfo = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveTitleRatingDisplay === 'function')
      ? KirokuEngine.resolveTitleRatingDisplay(livePart)
      : { hasMyRating: num(livePart.rating) > 0, myRating: String(livePart.rating || ''), hasExtRating: num(livePart.extRating || livePart.ext) > 0, extRating: String(livePart.extRating || livePart.ext || '') };
    if (mode === 'collection' && rInfo.hasMyRating) {
      metaRow.append(el('span', 'star', `★ ${rInfo.myRating} (моя)`));
    } else if (rInfo.hasExtRating) {
      metaRow.append(el('span', 'star', `★ ${rInfo.extRating}`));
    }
    body.append(titleNode, metaRow);

    const right = el('div', 'fr-part-right');
    if (mode === 'collection') {
      const stBadge = el('span', 'status', getStatusLabelForCategory(livePart.status, livePart.category) + (livePart.fav ? ' ❤' : ''));
      stBadge.dataset.s = livePart.status;
      const actBtn = el('button', 'fr-part-act-btn qa-trigger', '⋮');
      actBtn.type = 'button';
      actBtn.title = 'Сменить статус';
      actBtn.onclick = e => {
        e.stopPropagation();
        if (typeof openQuickAddStatusMenu === 'function') openQuickAddStatusMenu(actBtn, livePart, null);
      };
      right.append(stBadge, actBtn);
    } else {
      if (colMatch) {
        const stBadge = el('span', 'status', getStatusLabelForCategory(colMatch.status, colMatch.category) + (colMatch.fav ? ' ❤' : ''));
        stBadge.dataset.s = colMatch.status;
        right.append(stBadge);
      }
      const qaBtn = el('button', 'fr-part-act-btn qa-trigger', colMatch ? '⋮' : '＋ Добавить');
      qaBtn.type = 'button';
      qaBtn.title = colMatch ? 'Сменить статус в коллекции' : 'Добавить эту часть в коллекцию';
      qaBtn.onclick = e => {
        e.stopPropagation();
        if (typeof openQuickAddStatusMenu === 'function') openQuickAddStatusMenu(qaBtn, livePart, null);
      };
      right.append(qaBtn);
    }

    row.append(pImg, body, right);
    row.onclick = () => {
      if ($('qaFloatMenu')?.classList.contains('open')) { closeQuickAddStatusMenu(); return; }
      if (mode === 'collection') {
        openDetail(livePart.id);
      } else if (colMatch) {
        openDetail(colMatch.id);
      } else if ((livePart.tmdb || livePart.aniId || livePart.mal) && typeof showPreview === 'function') {
        showPreview(livePart, false);
      } else if (typeof openFullTitlePage === 'function') {
        hideModalElement('franchiseModal', false);
        openFullTitlePage(livePart);
      }
    };
    row.onkeydown = e => {
      if (e.key === 'Enter') row.click();
    };
    return row;
  };

  if (partPlan && partPlan.hasSplit && tabsEl) {
    const tabBtnsMap = {};
    const renderModalTab = tabKey => {
      if (_activeFranchiseModalState) _activeFranchiseModalState.activeTab = tabKey;
      Object.entries(tabBtnsMap).forEach(([k, btnEl]) => {
        const on = k === tabKey;
        btnEl.classList.toggle('on', on);
        btnEl.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      listEl.replaceChildren();
      if (tabKey === 'anime') {
        partPlan.animeEntries.forEach((e, idx) => listEl.append(createFranchisePartRowNode(e.item, e.stepNumber || (idx + 1))));
      } else if (tabKey === 'manga') {
        partPlan.mangaEntries.forEach((e, idx) => listEl.append(createFranchisePartRowNode(e.item, e.stepNumber || (idx + 1))));
      } else if (tabKey === 'screen') {
        partPlan.screenEntries.forEach((e, idx) => listEl.append(createFranchisePartRowNode(e.item, e.stepNumber || (idx + 1))));
      } else {
        const appendSubsec = (titleText, entries) => {
          if (!entries.length) return;
          const hdr = el('div', 'fr-modal-subhdr');
          hdr.append(document.createTextNode(titleText + ' '), el('span', 'tp-fr-subcnt', `(${entries.length})`));
          listEl.append(hdr);
          entries.forEach((e, idx) => listEl.append(createFranchisePartRowNode(e.item, e.stepNumber || (idx + 1))));
        };
        appendSubsec(partPlan.animeSectionTitle, partPlan.animeEntries);
        appendSubsec(partPlan.mangaSectionTitle, partPlan.mangaEntries);
        appendSubsec(partPlan.screenSectionTitle, partPlan.screenEntries);
      }
    };

    partPlan.tabs.forEach(tDef => {
      const isSel = tDef.key === partPlan.defaultTab;
      const b = el('button', 'tp-fr-tab' + (isSel ? ' on' : ''));
      b.type = 'button';
      b.dataset.tab = tDef.key;
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', isSel ? 'true' : 'false');
      const lbl = tDef.icon ? `${tDef.icon} ${tDef.label}` : tDef.label;
      b.append(document.createTextNode(lbl), el('span', 'tp-fr-tab-cnt', String(tDef.count)));
      b.onclick = () => renderModalTab(tDef.key);
      tabBtnsMap[tDef.key] = b;
      tabsEl.append(b);
    });
    tabsEl.style.display = 'inline-flex';
    renderModalTab(partPlan.defaultTab);
  } else {
    dedupParts.forEach((rawPart, partIdx) => {
      listEl.append(createFranchisePartRowNode(rawPart, partIdx + 1));
    });
  }
}

function openFranchiseModal(group, mode = 'collection') {
  if (!group) return;
  const listArr = Array.isArray(group.items) ? group.items : (Array.isArray(group.parts) ? group.parts : []);
  if (!listArr.length) return;
  const trackedIds = [];
  listArr.forEach(x => {
    if (x && x.id != null) trackedIds.push(String(x.id));
    if (Array.isArray(x?._mergedPartIds)) {
      x._mergedPartIds.forEach(mid => trackedIds.push(String(mid)));
    }
  });
  _activeFranchiseModalState = {
    mode,
    key: group.key || '',
    title: group.title,
    group,
    itemIds: [...new Set(trackedIds)]
  };
  renderFranchiseModalContent(group, mode);
  if ($('franchiseModal')) $('franchiseModal').style.display = 'flex';
}
window.openFranchiseModal = openFranchiseModal;

function refreshOpenFranchiseModal() {
  const modal = $('franchiseModal');
  if (!modal || modal.style.display === 'none' || !_activeFranchiseModalState) return;
  const st = _activeFranchiseModalState;
  if (st.mode === 'collection') {
    const liveVis = getVisibleItems();
    const idSet = new Set(st.itemIds);
    const liveParts = liveVis.filter(x => idSet.has(String(x.id)));
    if (!liveParts.length) {
      hideModalElement(modal, false);
      return;
    }
    const regrouped = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.groupItemsByFranchise === 'function')
      ? KirokuEngine.groupItemsByFranchise(liveParts, { separateByMediaFamily: false })
      : null;
    const nextGroup = regrouped && regrouped.groups.length === 1
      ? regrouped.groups[0]
      : { ...st.group, items: liveParts, count: liveParts.length };
    st.group = nextGroup;
    renderFranchiseModalContent(nextGroup, 'collection');
  } else {
    renderFranchiseModalContent(st.group, 'catalog');
  }
}
window.refreshOpenFranchiseModal = refreshOpenFranchiseModal;

function updateSingleItemCardInDOM(itemId) {
  if (colGroupFranchises) {
    render(false, true);
    refreshOpenFranchiseModal();
    return true;
  }
  const it = getVisibleItems().find(x => String(x.id) === String(itemId));
  const existingNode = grid.querySelector(`.card[data-id="${CSS.escape(String(itemId))}"]`);
  const matches = it ? itemMatchesCurrentCollectionFilter(it) : false;
  if (existingNode && matches) {
    patchCollectionCardNode(existingNode, it);
    const lIdx = lastList.findIndex(x => String(x.id) === String(itemId));
    if (lIdx > -1) lastList[lIdx] = it;
    refreshOpenFranchiseModal();
    return true;
  }
  if (!matches && (existingNode || lastList.some(x => String(x.id) === String(itemId)))) {
    render(false, true);
    refreshOpenFranchiseModal();
    return true;
  }
  if (!existingNode && matches) {
    render(false, true);
    refreshOpenFranchiseModal();
    return true;
  }
  return false;
}

function render(appendMore = false, keepDepth = false) {
  if (appendMore === true && collectionPage) {
    appendCollectionPage(collectionPage, true);
    return;
  }
  const pageSize = getActiveRenderPageSize();
  currentRenderLimit = keepDepth ? Math.max(pageSize, currentRenderLimit) : pageSize;
  collectionPage = null;
  grid.replaceChildren();
  grid.className = 'grid' + (view === 'list' ? ' list' : '');
  if (typeof syncColSearchClearBtn === 'function') syncColSearchClearBtn();
  if ($('viewBtn')) {
    $('viewBtn').textContent = view === 'list' ? 'Вид: Список' : 'Вид: Сетка';
  }
  const _moreFilterCount = (ongOnly || finOnly ? 1 : 0) + (progFilter !== 'all' ? 1 : 0) + ($('tagFilter')?.value && $('tagFilter').value !== 'Все' ? 1 : 0) + ($('listFilter')?.value && $('listFilter').value !== 'Все' ? 1 : 0);
  if ($('colMoreBtn')) {
    $('colMoreBtn').classList.toggle('has-filter', _moreFilterCount > 0);
    $('colMoreBtn').textContent = _moreFilterCount > 0 ? `Ещё (${_moreFilterCount}) ▾` : 'Ещё ▾';
  }
  if ($('colMoreResetBtn')) {
    $('colMoreResetBtn').style.display = _moreFilterCount > 0 ? '' : 'none';
  }
  const visItems = getVisibleItems();
  syncHybridStatusTabsUI();

  const moreBtn = $('colLoadMoreBtn');
  if (moreBtn) moreBtn.style.display = 'none';

  if (!loaded) {
    if ($('countInfo')) $('countInfo').textContent = '';
    return grid.append(el('div', 'msg', 'Загружаем...'));
  }

  const q = $('searchInput').value.toLowerCase().trim(), st = $('statusFilter').value, tg = $('tagFilter').value, so = $('sortSelect').value, lf = $('listFilter').value;

  if (!visItems.length) {
    lastList = [];
    if ($('countInfo')) $('countInfo').textContent = '';
    renderChips();
    renderStatusAndCategoryBanner();
    const isCloudUser = Boolean(user && !user.isLocal);
    const isQuota = Boolean(isCloudUser && (cloudAccessError === 'resource-exhausted' || isCloudQuotaBlocked()));
    const emptyUiState = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveEmptyCollectionUiState === 'function')
      ? KirokuEngine.resolveEmptyCollectionUiState({
          isCloudUser,
          loaded,
          authReady: _authStateResolved,
          isSessionActivating: Boolean(isCloudUser && _activatingCloudSessionUid === user.uid),
          isInitialCloudLoading,
          initialCloudSyncDone: isCloudUser ? isInitialCloudSyncDone(user.uid) : true,
          initialCloudSyncBlocked: isCloudUser ? isInitialCloudSyncBlocked(user.uid) : false,
          isQuotaBlocked: isQuota,
          hasCloudError: Boolean(cloudAccessError),
          isOnline: navigator.onLine,
          isOfflineFallback: Boolean(window.__FIREBASE_OFFLINE_FALLBACK)
        })
      : (isCloudUser
          ? (isInitialCloudLoading
              ? 'loading'
              : (isQuota
                  ? 'error_quota'
                  : (isInitialCloudSyncDone(user.uid) && !isInitialCloudSyncBlocked(user.uid) && !cloudAccessError ? 'empty' : 'error_cloud')))
          : 'empty');

    if (emptyUiState === 'loading') {
      const loadingNotice = el('div', 'cloud-empty-notice');
      loadingNotice.style.borderColor = 'rgba(56,189,248,.38)';
      loadingNotice.style.background = 'rgba(56,189,248,.09)';
      loadingNotice.append(
        el('h3', null, '☁ Загружаем коллекцию из облака...'),
        el('p', null, 'Подключаемся к серверу Firebase и загружаем твои тайтлы и подборки. После очистки кэша это может занять несколько секунд.')
      );
      return grid.append(loadingNotice);
    }
    if (emptyUiState === 'error_quota' || emptyUiState === 'error_cloud') {
      const notice = el('div', 'cloud-empty-notice ' + (emptyUiState === 'error_quota' ? 'is-quota' : 'is-offline'));
      notice.append(
        el('h3', null, emptyUiState === 'error_quota' ? '⏳ Не удалось загрузить коллекцию — исчерпан дневной лимит Firebase' : '📡 Не удалось загрузить коллекцию из облака'),
        el('p', null, emptyUiState === 'error_quota'
          ? 'В этом браузере пока нет локальной копии (например, после очистки куки/данных сайта), а бесплатный дневной лимит Firestore (50 000 чтений) временно исчерпан. Твои тайтлы в облаке НЕ удалены — они появятся после суточного сброса лимита (обычно ~10:00–11:00 МСК).'
          : 'Сервер Firebase сейчас недоступен или нет подключения к сети. Твои данные в облаке не затронуты — загрузка повторится автоматически или можно нажать «Повторить» прямо сейчас.')
      );
      const actRow = el('div', 'row');
      actRow.style.justifyContent = 'center';
      actRow.style.marginTop = '4px';
      const retryBtn = el('button', 'btn', '↻ Повторить');
      retryBtn.type = 'button';
      retryBtn.onclick = () => window.forceCloudSyncNow && window.forceCloudSyncNow(true);
      const impBtn = el('button', 'btn btn-s', '📂 Загрузить бэкап (.json)');
      impBtn.type = 'button';
      impBtn.onclick = () => $('universalImportBtn')?.click();
      const addBtn = el('button', 'btn btn-s', '＋ Добавить локально');
      addBtn.type = 'button';
      addBtn.onclick = () => { openAdd(null); draftRestore(); };
      actRow.append(retryBtn, impBtn, addBtn);
      notice.append(actRow);
      return grid.append(notice);
    }
    const m = el('div', 'msg', 'Коллекция пока пуста. Добавь первый тайтл — вручную или из каталога.');
    const r = el('div', 'row'), a = el('button', 'btn', '＋ Добавить тайтл'), c = el('button', 'btn btn-s', '🔍 Открыть каталог');
    r.style.justifyContent = 'center'; r.style.marginTop = '14px';
    a.onclick = () => { openAdd(null); draftRestore(); };
    c.onclick = () => document.querySelector('.tab[data-v="catalog"]').click();
    r.append(a, c); m.append(r);
    return grid.append(m);
  }
  const list = visItems.filter(i => {
    const stMatch = st === 'Все' ? true
      : st === 'Любимое' ? !!i.fav
      : st === 'Смотрю/Читаю' ? (i.status === 'Смотрю/Читаю' || i.status === 'Пересматриваю')
      : i.status === st;
    const qMatch = !q
      || (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.itemMatchesSearchText === 'function'
        ? KirokuEngine.itemMatchesSearchText(i, q)
        : (names(i).includes(q) || (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.itemMatchesIdQuery === 'function' && KirokuEngine.itemMatchesIdQuery(i, q))));
    return qMatch && matchesSelectedCategory(i) && matchesReleaseFilter(i) && (!xf || xmatch(i)) &&
      stMatch &&
      (tg === 'Все' || (i.tags || []).some(t => t.toLowerCase() === tg)) &&
      itemMatchesCollectionListFilter(i, lf);
  }).sort((a, b) => {
    if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.compareCollectionItems === 'function') {
      return KirokuEngine.compareCollectionItems(a, b, so);
    }
    const pinDiff = (b.pin ? 1 : 0) - (a.pin ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    const actTs = x => Math.max(Number(x.lastActionAt) || 0, Number(x.updatedAt) || 0, Number(x.addedAt) || 0, born(x));
    if (so === 'dateAsc') return (actTs(a) - actTs(b)) || (a.id - b.id);
    if (so === 'titleAsc') return a.title.localeCompare(b.title, 'ru');
    if (so === 'ratingDesc') return (num(b.rating) - num(a.rating)) || (actTs(b) - actTs(a));
    if (so === 'extDesc') return (num(b.extRating) - num(a.extRating)) || (actTs(b) - actTs(a));
    if (so === 'yearDesc') return (num(b.year) - num(a.year)) || (actTs(b) - actTs(a));
    if (so === 'yearAsc') return ((num(a.year) || 9999) - (num(b.year) || 9999)) || (actTs(b) - actTs(a));
    return (actTs(b) - actTs(a)) || (b.id - a.id);
  });
  lastList = list;
  syncColFranchiseBtnUI();
  renderChips();
  setTimeout(selPaint, 0);

  const canGroupFranchises = Boolean(
    colGroupFranchises
    && typeof KirokuEngine !== 'undefined'
    && typeof KirokuEngine.groupItemsByFranchise === 'function'
  );
  let renderEntries = list;
  let selectionFranchises;
  let suffix;
  if (canGroupFranchises) {
    const grouped = KirokuEngine.groupItemsByFranchise(list);
    const sortedGroups = grouped.groups.slice().sort((a, b) => {
      if (typeof KirokuEngine.compareCollectionItems === 'function') {
        return KirokuEngine.compareCollectionItems(a, b, so);
      }
      return (Number(b.lastActionAt) || 0) - (Number(a.lastActionAt) || 0);
    });
    selectionFranchises = grouped.totalFranchises;
    renderEntries = sortedGroups;
    const frWord = pluralRu(sortedGroups.length, 'франшиза', 'франшизы', 'франшиз');
    const titWord = pluralRu(list.length, 'тайтл', 'тайтла', 'тайтлов');
    suffix = ` ${frWord} (${list.length} ${titWord}${list.length !== visItems.length ? `, всего: ${visItems.length}` : ''})`;
  } else {
    const visFrCount = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.groupItemsByFranchise === 'function' && visItems.length > 0)
      ? KirokuEngine.groupItemsByFranchise(visItems).totalFranchises
      : 0;
    const frHint = visFrCount > 0 && visFrCount < visItems.length ? `, франшиз: ${visFrCount}` : '';
    if (list.length === visItems.length) selectionFranchises = visFrCount;
    suffix = ` (всего: ${visItems.length}${frHint})`;
  }

  const xb = $('xfBtn');
  if (xb) {
    // xf теперь отображается в общей полосе чипов #chips вместе с быстрым сбросом всех фильтров
    xb.style.display = 'none';
  }
  renderStatusAndCategoryBanner(selectionFranchises);
  if (!renderEntries.length) {
    $('countInfo').textContent = `Показано: 0 из 0${suffix}`;
    const emptyBox = el('div', 'msg col-empty-filtered');
    emptyBox.append(el('div', null, 'Ничего не найдено по выбранным фильтрам.'));
    const hasActiveFilters = Boolean(
      q || st !== 'Все' || cat !== 'Всё' || kind !== 'Все' || animeSubKind !== 'Все' || videoSubKind !== 'Все'
      || ongOnly || finOnly || progFilter !== 'all' || tg !== 'Все' || lf !== 'Все' || xf
    );
    if (hasActiveFilters) {
      const rBtn = el('button', 'btn btn-s col-empty-reset-btn', '✕ Сбросить все фильтры');
      rBtn.type = 'button';
      rBtn.onclick = () => resetAllCollectionFilters(false);
      emptyBox.append(rBtn);
    }
    return grid.append(emptyBox);
  }

  collectionPage = { renderEntries, canGroupFranchises, suffix };
  appendCollectionPage(collectionPage, false);
}

// При догрузке используем уже отсортированную выборку. Полный render сбрасывает её.
function appendCollectionPage(page, isAppend) {
  const { renderEntries, canGroupFranchises, suffix } = page;
  const moreBtn = $('colLoadMoreBtn');
  const pageSize = getActiveRenderPageSize();
  const startIdx = isAppend ? currentRenderLimit : 0;
  if (isAppend) currentRenderLimit += pageSize;
  const slice = renderEntries.slice(startIdx, currentRenderLimit);
  $('countInfo').textContent = `Показано: ${startIdx + slice.length} из ${renderEntries.length}${suffix}`;
  const isMobileVp = window.innerWidth <= 768;
  const frag = document.createDocumentFragment();
  slice.forEach((entry, idx) => {
    const node = (canGroupFranchises && entry && entry.isFranchise)
      ? createFranchiseCollectionCardNode(entry, { index: idx, isAppend, isMobile: isMobileVp })
      : createCollectionCardNode(canGroupFranchises ? entry.items[0] : entry, { index: idx, isAppend, isMobile: isMobileVp });
    if (!isAppend && idx < 12) node.style.setProperty('--card-i', String(idx));
    frag.append(node);
  });
  grid.append(frag);

  if (moreBtn) {
    if (renderEntries.length > currentRenderLimit) {
      moreBtn.style.display = 'inline-flex';
      moreBtn.textContent = `Показать ещё (${Math.min(pageSize, renderEntries.length - currentRenderLimit)} из ${renderEntries.length - currentRenderLimit} оставшихся)`;
    } else {
      moreBtn.style.display = 'none';
    }
  }
}

if ($('colLoadMoreBtn')) {
  const loadNext = () => {
    if (collectionPage && collectionPage.renderEntries.length > currentRenderLimit) render(true);
  };
  $('colLoadMoreBtn').onclick = loadNext;
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => {
      if (entries[0]?.isIntersecting) loadNext();
    }, { rootMargin: '600px 0px' });
    io.observe($('colLoadMoreBtn'));
  }
}

let _searchDebounceTimer = 0;
$('searchInput').addEventListener('input', () => {
  clearTimeout(_searchDebounceTimer);
  _searchDebounceTimer = setTimeout(() => render(false), 180);
});
['statusFilter', 'tagFilter', 'sortSelect', 'listFilter'].forEach(id => $(id).addEventListener('change', () => {
  if (id === 'listFilter') {
    syncListFilterActionButtons();
    if (typeof renderMyListsFolderBlock === 'function') renderMyListsFolderBlock();
  }
  render(false);
}));

// Переключение табов статусов в коллекции (включая подвкладки внутри «Любимое» и «📥 Разобрать»)
document.querySelectorAll('#hybStatusTabs .hyb-st-tab').forEach(btn => {
  btn.onclick = () => {
    if (document.body.dataset.pview !== 'collection' && typeof applyMainTabView === 'function') {
      applyMainTabView('collection');
    }
    const st = btn.dataset.st;
    if (st === '__review__') {
      if ($('favCharsViewBox')) $('favCharsViewBox').style.display = 'none';
      if ($('favSectionTabs')) $('favSectionTabs').style.display = 'none';
      document.querySelectorAll('#hybStatusTabs .hyb-st-tab').forEach(b => b.classList.toggle('on', b === btn));
      if ($('reviewItemsBox')) {
        $('reviewItemsBox').style.display = 'block';
        renderReviewItemsTab();
      }
      $('profColWrap').style.display = 'none';
      syncHybridStatusTabsUI();
      return;
    }
    if ($('reviewItemsBox')) $('reviewItemsBox').style.display = 'none';
    if ($('favCharsViewBox')) $('favCharsViewBox').style.display = 'none';
    $('profColWrap').style.display = '';
    $('statusFilter').value = st;
    render(false);
  };
});

if ($('favTitlesTabBtn')) {
  $('favTitlesTabBtn').onclick = () => {
    if (document.body.dataset.pview !== 'collection' && typeof applyMainTabView === 'function') {
      applyMainTabView('collection');
    }
    if ($('reviewItemsBox')) $('reviewItemsBox').style.display = 'none';
    if ($('favCharsViewBox')) $('favCharsViewBox').style.display = 'none';
    $('profColWrap').style.display = '';
    $('statusFilter').value = 'Любимое';
    render(false);
  };
}

if ($('favCharsTabBtn')) {
  $('favCharsTabBtn').onclick = () => {
    if (typeof openFavCharsTab === 'function') {
      openFavCharsTab();
      return;
    }
    if (document.body.dataset.pview !== 'collection' && typeof applyMainTabView === 'function') {
      applyMainTabView('collection');
    }
    if ($('reviewItemsBox')) $('reviewItemsBox').style.display = 'none';
    $('profColWrap').style.display = 'none';
    $('statusFilter').value = 'Любимое';
    if ($('favCharsViewBox')) {
      $('favCharsViewBox').style.display = 'block';
      if (typeof renderFavCharsTab === 'function') renderFavCharsTab();
    }
    syncHybridStatusTabsUI();
  };
}

if ($('colCatDropdownBtn')) {
  $('colCatDropdownBtn').onclick = e => {
    e.stopPropagation();
    const wrap = $('colCatDropdownWrap');
    if (!wrap) return;
    if (wrap.dataset.pinned === '1') {
      delete wrap.dataset.pinned;
      wrap.classList.remove('open', 'hover-hold');
    } else {
      wrap.dataset.pinned = '1';
      wrap.classList.add('open');
    }
  };
}
document.querySelectorAll('#catFilters .fb').forEach(b => {
  b.onclick = () => {
    const wrap = $('colCatDropdownWrap');
    if (wrap) { delete wrap.dataset.pinned; wrap.classList.remove('open', 'hover-hold'); }
    document.querySelectorAll('#catFilters .fb').forEach(x => x.classList.remove('on')); b.classList.add('on');
    cat = b.dataset.c; kind = 'Все'; animeSubKind = 'Все'; videoSubKind = 'Все';
    $('kindFilters').style.display = cat === 'Манга' ? 'inline-flex' : 'none';
    if ($('animeKindFilters')) $('animeKindFilters').style.display = cat === 'Аниме' ? 'inline-flex' : 'none';
    if ($('videoKindFilters')) $('videoKindFilters').style.display = cat === 'Кино и сериалы' ? 'inline-flex' : 'none';
    document.querySelectorAll('#kindFilters .kb').forEach(x => x.classList.toggle('on', x.dataset.k === 'Все'));
    document.querySelectorAll('#animeKindFilters .kb').forEach(x => x.classList.toggle('on', x.dataset.ak === 'Все'));
    document.querySelectorAll('#videoKindFilters .kb').forEach(x => x.classList.toggle('on', x.dataset.vk === 'Все'));
    if ($('colKindDropdownBtn')) $('colKindDropdownBtn').textContent = 'Вид: Все виды ▾';
    if ($('colAnimeKindDropdownBtn')) $('colAnimeKindDropdownBtn').textContent = 'Вид: Все аниме ▾';
    if ($('colVideoKindDropdownBtn')) $('colVideoKindDropdownBtn').textContent = 'Вид: Все ▾';
    catCounts();
    render();
  };
});
document.querySelectorAll('#kindFilters .kb').forEach(b => b.onclick = () => {
  kind = b.dataset.k;
  document.querySelectorAll('#kindFilters .kb').forEach(x => x.classList.toggle('on', x === b));
  if ($('colKindDropdownBtn')) $('colKindDropdownBtn').textContent = `Вид: ${b.textContent.replace(/^Вид:\s*/i, '')} ▾`;
  const w = $('kindFilters'); if (w) { delete w.dataset.pinned; w.classList.remove('open', 'hover-hold'); }
  render();
});
document.querySelectorAll('#animeKindFilters .kb').forEach(b => b.onclick = () => {
  animeSubKind = b.dataset.ak;
  document.querySelectorAll('#animeKindFilters .kb').forEach(x => x.classList.toggle('on', x === b));
  if ($('colAnimeKindDropdownBtn')) $('colAnimeKindDropdownBtn').textContent = `Вид: ${b.textContent.replace(/^Вид:\s*/i, '')} ▾`;
  const w = $('animeKindFilters'); if (w) { delete w.dataset.pinned; w.classList.remove('open', 'hover-hold'); }
  render();
});
document.querySelectorAll('#videoKindFilters .kb').forEach(b => b.onclick = () => {
  videoSubKind = b.dataset.vk;
  document.querySelectorAll('#videoKindFilters .kb').forEach(x => x.classList.toggle('on', x === b));
  if ($('colVideoKindDropdownBtn')) $('colVideoKindDropdownBtn').textContent = `Вид: ${b.textContent.replace(/^Вид:\s*/i, '')} ▾`;
  const w = $('videoKindFilters'); if (w) { delete w.dataset.pinned; w.classList.remove('open', 'hover-hold'); }
  render();
});

$('viewBtn').onclick = () => {
  $('colMorePop').classList.remove('open');
  $('colMoreBtn').focus();
  view = view === 'grid' ? 'list' : 'grid';
  try { localStorage.setItem('view', view); } catch (e) {}
  prof.cardView = view;
  profSaveLocal();
  uiSync();
  render();
};
if ($('ongBtn')) {
  $('ongBtn').onclick = () => {
    ongOnly = !ongOnly;
    if (ongOnly) finOnly = false;
    $('ongBtn').classList.toggle('on', ongOnly);
    if ($('finBtn')) $('finBtn').classList.toggle('on', finOnly);
    render();
  };
}
if ($('finBtn')) {
  $('finBtn').onclick = () => {
    finOnly = !finOnly;
    if (finOnly) ongOnly = false;
    $('finBtn').classList.toggle('on', finOnly);
    if ($('ongBtn')) $('ongBtn').classList.toggle('on', ongOnly);
    render();
  };
}
function syncProgFilterBtns() {
  if ($('progInProgressBtn')) $('progInProgressBtn').classList.toggle('on', progFilter === 'in_progress');
  if ($('progUnfinishedBtn')) $('progUnfinishedBtn').classList.toggle('on', progFilter === 'unfinished');
}
if ($('progInProgressBtn')) {
  $('progInProgressBtn').onclick = () => {
    progFilter = progFilter === 'in_progress' ? 'all' : 'in_progress';
    syncProgFilterBtns();
    render();
  };
}
if ($('progUnfinishedBtn')) {
  $('progUnfinishedBtn').onclick = () => {
    progFilter = progFilter === 'unfinished' ? 'all' : 'unfinished';
    syncProgFilterBtns();
    render();
  };
}

function resetCollectionCategoryToAll(shouldRender = true) {
  cat = 'Всё';
  kind = 'Все';
  animeSubKind = 'Все';
  videoSubKind = 'Все';
  document.querySelectorAll('#catFilters .fb').forEach(x => x.classList.toggle('on', x.dataset.c === 'Всё'));
  if ($('kindFilters')) $('kindFilters').style.display = 'none';
  if ($('animeKindFilters')) $('animeKindFilters').style.display = 'none';
  if ($('videoKindFilters')) $('videoKindFilters').style.display = 'none';
  document.querySelectorAll('#kindFilters .kb').forEach(x => x.classList.toggle('on', x.dataset.k === 'Все'));
  document.querySelectorAll('#animeKindFilters .kb').forEach(x => x.classList.toggle('on', x.dataset.ak === 'Все'));
  document.querySelectorAll('#videoKindFilters .kb').forEach(x => x.classList.toggle('on', x.dataset.vk === 'Все'));
  if ($('colKindDropdownBtn')) $('colKindDropdownBtn').textContent = 'Вид: Все виды ▾';
  if ($('colAnimeKindDropdownBtn')) $('colAnimeKindDropdownBtn').textContent = 'Вид: Все аниме ▾';
  if ($('colVideoKindDropdownBtn')) $('colVideoKindDropdownBtn').textContent = 'Вид: Все ▾';
  catCounts();
  if (shouldRender) render(false);
}

function resetAllCollectionFilters(silent = false) {
  if ($('searchInput')) $('searchInput').value = '';
  if ($('statusFilter')) $('statusFilter').value = 'Все';
  if ($('tagFilter')) $('tagFilter').value = 'Все';
  if ($('listFilter')) $('listFilter').value = 'Все';
  ongOnly = false;
  finOnly = false;
  progFilter = 'all';
  xf = null;
  $('ongBtn')?.classList.remove('on');
  $('finBtn')?.classList.remove('on');
  $('progInProgressBtn')?.classList.remove('on');
  $('progUnfinishedBtn')?.classList.remove('on');
  $('colMorePop')?.classList.remove('open');
  resetCollectionCategoryToAll(false);
  if (typeof syncListFilterActionButtons === 'function') syncListFilterActionButtons();
  if (typeof renderMyListsFolderBlock === 'function') renderMyListsFolderBlock();
  render(false);
  if (!silent) toast('Фильтры сброшены');
}

function syncColSearchClearBtn() {
  const clr = $('colSearchClear');
  if (clr) clr.style.display = ($('searchInput')?.value || '').trim() ? 'grid' : 'none';
}
if ($('searchInput')) {
  $('searchInput').addEventListener('input', syncColSearchClearBtn);
  $('searchInput').addEventListener('keydown', e => {
    if (e.key === 'Escape' && $('searchInput').value) {
      e.preventDefault();
      e.stopPropagation();
      $('searchInput').value = '';
      syncColSearchClearBtn();
      render(false);
    }
  });
}
if ($('colSearchClear')) {
  $('colSearchClear').onclick = () => {
    if ($('searchInput')) {
      $('searchInput').value = '';
      $('searchInput').focus();
    }
    syncColSearchClearBtn();
    render(false);
  };
}
if ($('colMoreResetBtn')) {
  $('colMoreResetBtn').onclick = () => {
    resetAllCollectionFilters(false);
  };
}
$('xfBtn').onclick = () => { xf = null; render(); };
const closeHdrMobSizeMenu = () => {
  const wrap = $('hdrMobSizeWrap');
  const btn = $('hdrMobSizeBtn');
  if (wrap) wrap.classList.remove('open');
  if (btn) btn.setAttribute('aria-expanded', 'false');
};
const setSize = (v, showHint = false, persistToCloud = false) => {
  const numV = typeof KirokuEngine !== 'undefined' ? KirokuEngine.normalizeGridSize(v) : (Number(v) || 190);
  const sizeKey = numV <= 150 ? 'sm' : numV >= 240 ? 'lg' : 'md';
  document.documentElement.style.setProperty('--cw', numV + 'px');
  document.documentElement.dataset.gridSize = sizeKey;
  if ($('sizeSel') && $('sizeSel').value !== String(numV)) $('sizeSel').value = String(numV);
  const meta = typeof KirokuEngine !== 'undefined'
    ? KirokuEngine.getGridSizeMobileMeta(numV)
    : {
        shortLabel: sizeKey === 'sm' ? '⊞ Мелкие ▾' : sizeKey === 'lg' ? '⊞ Крупные ▾' : '⊞ Средние ▾',
        fullLabel: sizeKey === 'sm' ? 'Мелкие (3 в ряд)' : sizeKey === 'lg' ? 'Крупные (1 в ряд)' : 'Средние (2 в ряд)'
      };
  const hdrBtn = $('hdrMobSizeBtn');
  if (hdrBtn) {
    hdrBtn.textContent = meta.shortLabel;
    hdrBtn.title = 'Размер карточек: ' + meta.fullLabel;
    hdrBtn.setAttribute('aria-label', 'Размер карточек: ' + meta.fullLabel);
  }
  document.querySelectorAll('#hdrMobSizePop button[data-size]').forEach(opt => {
    const active = Number(opt.dataset.size) === numV;
    opt.classList.toggle('on', active);
    opt.setAttribute('aria-checked', active ? 'true' : 'false');
  });
  try { localStorage.setItem('cw', String(numV)); } catch (e) {}
  if (persistToCloud) {
    prof.cardSize = numV;
    profSaveLocal();
    uiSync();
  }
  if (showHint) toast('Карточки: ' + meta.fullLabel);
};
$('sizeSel').value = localStorage.getItem('cw') || '190';
setSize($('sizeSel').value || '190', false, false);
$('sizeSel').onchange = e => setSize(e.target.value, false, true);
if ($('hdrMobSizeBtn')) {
  $('hdrMobSizeBtn').onclick = e => {
    e.stopPropagation();
    const wrap = $('hdrMobSizeWrap');
    if (!wrap) return;
    const willOpen = !wrap.classList.contains('open');
    wrap.classList.toggle('open', willOpen);
    $('hdrMobSizeBtn').setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  };
}
document.querySelectorAll('#hdrMobSizePop button[data-size]').forEach(opt => {
  opt.onclick = e => {
    e.stopPropagation();
    setSize(opt.dataset.size || 190, true, true);
    closeHdrMobSizeMenu();
  };
});
document.addEventListener('click', e => {
  const wrap = $('hdrMobSizeWrap');
  if (wrap && wrap.classList.contains('open') && !wrap.contains(e.target)) {
    closeHdrMobSizeMenu();
  }
});
