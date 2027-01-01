// @ts-check
// === Kiroku Pure Logic Engine (chunked cloud packing, primary-first catalog waterfall, cache, grid sizes) ===
(function initKirokuEngine(root) {
  'use strict';

  const DEFAULT_CHUNK_MAX_BYTES = 680000; // Безопасный запас ниже лимита 1 МБ на документ Firestore
  const DEFAULT_CATALOG_CACHE_TTL_MS = 10 * 60 * 1000;
  const DEFAULT_CATALOG_CACHE_MAX = 60;

  function utf8ByteLength(str) {
    const s = String(str || '');
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(s).length;
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.byteLength(s, 'utf8');
    }
    return s.length * 2;
  }

  function sanitizeItemForChunk(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const out = {};
    const skipKeys = new Set([
      '_normCache',
      '_knownStatusFromImport',
      'lastLinkAttempt',
      'dirty',
      'userId',
      '_docId',
      'kind',
      'archived',
      '_syncBase', '_noteVariants',
      '_posterInIdb',
      '_badgeInIdb'
    ]);
    for (const [k, v] of Object.entries(raw)) {
      if (skipKeys.has(k) || v === undefined) continue;
      if (v === '' || v === null) continue;
      if (Array.isArray(v) && v.length === 0) continue;
      if (v === false && (k === 'fav' || k === 'pin' || k === 'ongoing' || k === 'needsReview' || k === 'isAdult' || k === 'skipAutoMatch')) continue;
      if (v === 0 && (k === 'rewatchCount' || k === 'watchedEps' || k === 'completedAt' || k === 'lastCompletedAt' || k === 'aniId' || k === 'mal' || k === 'eps' || k === 'vols' || k === 'dur')) continue;
      out[k] = v;
    }
    for (const k of pendingImageFields(out)) delete out[k];
    if (out.id === undefined || out.id === null) return null;
    return out;
  }

  function packCollectionChunks(itemsList, maxBytes = DEFAULT_CHUNK_MAX_BYTES) {
    const cleanItems = (Array.isArray(itemsList) ? itemsList : [])
      .map(sanitizeItemForChunk)
      .filter(Boolean);
    if (!cleanItems.length) return [];

    const chunks = [];
    let currentBatch = [];
    let currentBytes = 2; // "[]"

    for (const item of cleanItems) {
      const itemJson = JSON.stringify(item);
      const itemBytes = utf8ByteLength(itemJson) + (currentBatch.length ? 1 : 0);
      if (currentBatch.length > 0 && currentBytes + itemBytes > maxBytes) {
        chunks.push({
          chunkIdx: chunks.length,
          count: currentBatch.length,
          payloadJson: JSON.stringify(currentBatch)
        });
        currentBatch = [item];
        currentBytes = 2 + utf8ByteLength(itemJson);
      } else {
        currentBatch.push(item);
        currentBytes += itemBytes;
      }
    }
    if (currentBatch.length > 0) {
      chunks.push({
        chunkIdx: chunks.length,
        count: currentBatch.length,
        payloadJson: JSON.stringify(currentBatch)
      });
    }
    const total = chunks.length;
    return chunks.map(c => ({ ...c, chunkTotal: total }));
  }

  function unpackCollectionChunks(chunkDocs) {
    const byId = new Map();
    const sorted = (Array.isArray(chunkDocs) ? chunkDocs : [])
      .filter(Boolean)
      .sort((a, b) => (Number(a.chunkIdx) || 0) - (Number(b.chunkIdx) || 0));

    for (const ch of sorted) {
      let arr = /** @type {any[] | null} */ (null);
      if (typeof ch.payloadJson === 'string') {
        try {
          arr = JSON.parse(ch.payloadJson);
        } catch (e) {
          arr = null;
        }
      } else if (Array.isArray(ch.items)) {
        arr = ch.items;
      }
      if (!Array.isArray(arr)) continue;
      for (const it of arr) {
        if (!it || it.id === undefined || it.id === null) continue;
        if (it.archived) it.archived = false;
        byId.set(String(it.id), it);
      }
    }
    return [...byId.values()];
  }

  function shouldPullCollectionFromCloud(opts) {
    const {
      hasPendingWrites = false,
      remoteWriter = '',
      sessionWriter = '',
      remoteColRev = 0,
      localRev = 0,
      itemsCount = 0,
      remoteColCount = null,
      remoteClearedRev = 0,
      localAckClearedRev = 0,
      lastFullSyncAt = 0,
      initialProfileHandled = false,
      now = Date.now(),
      reconcileMs = 7 * 24 * 3600 * 1000
    } = opts || {};

    // Никогда не запускаем перечитку из-за собственного локального эха записи
    if (hasPendingWrites) return false;
    if (remoteWriter && sessionWriter && remoteWriter === sessionWriter && itemsCount > 0) {
      return false;
    }

    const revChanged = Boolean(remoteColRev && Number(remoteColRev) > Number(localRev || 0));
    const clearedOnOtherDevice = Boolean(
      remoteClearedRev
      && Number(remoteClearedRev) > Number(localAckClearedRev || 0)
      && (remoteColCount === null || Number(remoteColCount) === 0)
      && itemsCount > 0
    );
    const emptyNeedPull = itemsCount === 0 && (remoteColCount === null || Number(remoteColCount) > 0 || !lastFullSyncAt);

    if (emptyNeedPull) return true;
    if (clearedOnOtherDevice) return true;
    if (revChanged) return true;
    if (!initialProfileHandled) {
      const cacheStale = !lastFullSyncAt || (now - Number(lastFullSyncAt)) > reconcileMs;
      return cacheStale;
    }
    return false;
  }

  function raceWithTimeout(promise, timeoutMs, fallbackVal = []) {
    if (!timeoutMs || timeoutMs <= 0) return Promise.resolve(promise).catch(() => fallbackVal);
    return new Promise(resolve => {
      let settled = false;
      const t = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(fallbackVal);
        }
      }, timeoutMs);
      Promise.resolve(promise)
        .then(v => {
          if (!settled) {
            settled = true;
            clearTimeout(t);
            resolve(Array.isArray(v) ? v : fallbackVal);
          }
        })
        .catch(() => {
          if (!settled) {
            settled = true;
            clearTimeout(t);
            resolve(fallbackVal);
          }
        });
    });
  }

  // Водопад «сначала главный источник; дополнительные только если данных не хватило»
  // При передаче hedgeDelayMs > 0 запускает резервный 2-й источник параллельно, если 1-й не ответил за hedgeDelayMs
  async function runPrimaryFirstWaterfall(sources, opts = {}) {
    const {
      minEnough = 12,
      filterFn = null,
      dedupFn = null,
      signal = null,
      hedgeDelayMs = 0,
      parallelFallbacks = false
    } = opts;

    const list = (Array.isArray(sources) ? sources : []).filter(Boolean);
    const applyFilter = arr => (typeof filterFn === 'function' ? arr.filter(filterFn) : arr);
    const applyDedup = arrays => {
      if (typeof dedupFn === 'function') return dedupFn(arrays);
      return arrays.flat();
    };

    let merged = [];
    const usedSources = [];
    let startIndex = 0;

    if (hedgeDelayMs > 0 && list.length >= 2) {
      if (signal && signal.aborted) {
        return { items: merged, usedSources, aborted: true };
      }
      const runSafe = async src => {
        try {
          const raw = await raceWithTimeout(src.run(signal), src.timeoutMs || 3200, []);
          return { name: src.name || 'source', items: applyFilter(Array.isArray(raw) ? raw : []) };
        } catch (e) {
          return { name: src.name || 'source', items: [] };
        }
      };

      const pairResult = await new Promise(resolve => {
        let settled = false;
        let secondStarted = false;
        let hedgeTimer = /** @type {ReturnType<typeof setTimeout> | number} */ (0);
        let p0Done = false;
        let p1Done = false;
        let r0 = /** @type {{ name: string; items: any[] } | null} */ (null);
        let r1 = /** @type {{ name: string; items: any[] } | null} */ (null);

        const finish = (parts, consumedCount) => {
          if (settled) return;
          settled = true;
          clearTimeout(hedgeTimer);
          resolve({ parts, consumedCount });
        };

        const checkBothDone = () => {
          if (settled) return;
          if (p0Done && (!secondStarted || p1Done)) {
            const parts = [];
            if (r0 && r0.items.length) parts.push(r0);
            if (r1 && r1.items.length) parts.push(r1);
            finish(parts, secondStarted ? 2 : 1);
          }
        };

        const startSecond = () => {
          if (settled || secondStarted) return;
          if (signal && signal.aborted) {
            finish([], 2);
            return;
          }
          secondStarted = true;
          clearTimeout(hedgeTimer);
          runSafe(list[1]).then(res => {
            r1 = res;
            p1Done = true;
            if (!settled && res.items.length >= minEnough) {
              const parts = (r0 && r0.items.length) ? [r0, res] : [res];
              finish(parts, 2);
              return;
            }
            checkBothDone();
          });
        };

        hedgeTimer = setTimeout(startSecond, hedgeDelayMs);
        runSafe(list[0]).then(res => {
          r0 = res;
          p0Done = true;
          if (!settled && res.items.length >= minEnough) {
            finish([res], secondStarted ? 2 : 1);
            return;
          }
          if (!secondStarted) {
            startSecond();
            return;
          }
          checkBothDone();
        });
      });

      if (signal && signal.aborted) {
        return { items: merged, usedSources, aborted: true };
      }
      for (const part of pairResult.parts) {
        usedSources.push(part.name);
        merged = merged.length ? applyDedup([merged, part.items]) : applyDedup([part.items]);
      }
      startIndex = pairResult.consumedCount;
      if (merged.length >= minEnough) {
        return { items: merged, usedSources, aborted: Boolean(signal && signal.aborted) };
      }
    }

    if (parallelFallbacks && startIndex < list.length - 1) {
      if (signal && signal.aborted) {
        return { items: merged, usedSources, aborted: true };
      }
      const restSources = list.slice(startIndex);
      const restResults = await Promise.all(restSources.map(async src => {
        if (signal && signal.aborted) return { name: src.name || 'source', items: [] };
        let raw = [];
        try {
          raw = await raceWithTimeout(src.run(signal), src.timeoutMs || 3000, []);
        } catch (e) {
          raw = [];
        }
        return { name: src.name || 'source', items: applyFilter(Array.isArray(raw) ? raw : []) };
      }));
      if (signal && signal.aborted) {
        return { items: merged, usedSources, aborted: true };
      }
      for (const part of restResults) {
        if (part.items.length > 0) {
          usedSources.push(part.name);
          merged = merged.length ? applyDedup([merged, part.items]) : applyDedup([part.items]);
        }
      }
      return { items: merged, usedSources, aborted: Boolean(signal && signal.aborted) };
    }

    for (let i = startIndex; i < list.length; i++) {
      const src = list[i];
      if (signal && signal.aborted) {
        return { items: merged, usedSources, aborted: true };
      }
      let raw = [];
      try {
        raw = await raceWithTimeout(src.run(signal), src.timeoutMs || 3200, []);
      } catch (e) {
        raw = [];
      }
      if (signal && signal.aborted) {
        return { items: merged, usedSources, aborted: true };
      }
      const filtered = applyFilter(Array.isArray(raw) ? raw : []);
      if (filtered.length > 0) {
        usedSources.push(src.name || 'source');
        merged = merged.length ? applyDedup([merged, filtered]) : applyDedup([filtered]);
      }
      if (merged.length >= minEnough) {
        break;
      }
    }

    return { items: merged, usedSources, aborted: Boolean(signal && signal.aborted) };
  }

  function buildCatalogCacheKey(params) {
    const p = params || {};
    const sortedTags = Array.isArray(p.tags) ? [...p.tags].sort() : [];
    return JSON.stringify([
      p.g || '',
      p.sub || '',
      p.mode || '',
      String(p.q || '').trim().toLowerCase(),
      Number(p.page) || 1,
      p.age || '',
      p.len || '',
      p.country || '',
      Number(p.min) || 0,
      Number(p.yrFrom) || 0,
      Number(p.yrTo) || 0,
      Boolean(p.ongOnly),
      Boolean(p.finOnly),
      sortedTags
    ]);
  }

  function createCatalogCache(ttlMs = DEFAULT_CATALOG_CACHE_TTL_MS, maxEntries = DEFAULT_CATALOG_CACHE_MAX) {
    const store = new Map();
    return {
      get(key, now = Date.now()) {
        const hit = store.get(key);
        if (!hit) return null;
        if (now - hit.t > ttlMs) {
          store.delete(key);
          return null;
        }
        // Обновляем LRU порядок
        store.delete(key);
        store.set(key, hit);
        return hit.v.map(r => ({ ...r }));
      },
      set(key, val, now = Date.now()) {
        if (!Array.isArray(val) || !val.length) return;
        if (store.has(key)) store.delete(key);
        store.set(key, { t: now, v: val.map(r => ({ ...r })) });
        while (store.size > maxEntries) {
          store.delete(store.keys().next().value);
        }
      },
      clear() {
        store.clear();
      },
      size() {
        return store.size;
      },
      allValues(now = Date.now()) {
        const out = [];
        for (const [k, hit] of store.entries()) {
          if (now - hit.t > ttlMs) {
            store.delete(k);
            continue;
          }
          if (Array.isArray(hit.v)) out.push(hit.v);
        }
        return out;
      }
    };
  }

  function normalizeGridSize(val) {
    const n = Number(val);
    if (n <= 150) return 150;
    if (n >= 240) return 240;
    return 190;
  }

  function getGridSizeKey(val) {
    const n = normalizeGridSize(val);
    return n <= 150 ? 'sm' : n >= 240 ? 'lg' : 'md';
  }

  function getNextMobileGridSize(currentVal) {
    const cur = normalizeGridSize(currentVal);
    if (cur === 190) return 150; // 2 колонки -> 3 колонки
    if (cur === 150) return 240; // 3 колонки -> 1 колонка
    return 190;                  // 1 колонка -> 2 колонки
  }

  function getGridSizeMobileMeta(val) {
    const n = normalizeGridSize(val);
    if (n === 150) {
      return {
        key: 'sm',
        cols: 3,
        label: 'Мелкие',
        pcLabel: 'Мелкие карточки',
        colsLabel: '3 в ряд',
        shortLabel: '⊞ Мелкие ▾',
        fullLabel: 'Мелкие (3 в ряд)'
      };
    }
    if (n === 240) {
      return {
        key: 'lg',
        cols: 1,
        label: 'Крупные',
        pcLabel: 'Крупные карточки',
        colsLabel: '1 в ряд',
        shortLabel: '⊞ Крупные ▾',
        fullLabel: 'Крупные (1 в ряд)'
      };
    }
    return {
      key: 'md',
      cols: 2,
      label: 'Средние',
      pcLabel: 'Средние карточки',
      colsLabel: '2 в ряд',
      shortLabel: '⊞ Средние ▾',
      fullLabel: 'Средние (2 в ряд)'
    };
  }

  const SYSTEM_MANUAL_LIST_KEY = '__sys_manual__';
  const DEFAULT_MANUAL_LIST_NAME = 'Добавлено вручную';
  const backupSources = new Set(['JSON-бэкап', 'Страховочная копия браузера']);

  // Отсутствие номера не говорит о способе добавления. У резервных баз
  // бывают карточки без ID, а extSrc обозначает лишь источник оценки.
  function isManualTitleItem(item) {
    if (!item || item.isManual === false) return false;
    const source = String(item.cardSource || '').trim().toLowerCase();
    const src = String(item.src || '').trim().toLowerCase();
    const manualSource = source === 'вручную' || (!source && src === 'вручную');
    if (!manualSource && item.isManual !== true) return false;
    if (source && !manualSource && source !== 'неизвестен') return false;
    if (src && src !== 'вручную') return false;
    if (item.importSource && !backupSources.has(item.importSource)) return false;
    if (item.videoKey || item.confirmedLinks?.length || item.mdId || item.imdbId || item.tmdb ||
        Number(item.shikiId || item.shiki_id) > 0 || Number(item.kitsuId) > 0) return false;
    if (/(anilist\.co|shikimori\.(io|one)|myanimelist\.net|themoviedb\.org|mangadex\.org|kitsu\.io)/i.test(item.url || '')) return false;
    // Старый просмотр мог записать номера AniList и MAL при поиске по названию.
    // Явная привязка всегда снимала isManual. Восстанавливаем принадлежность
    // при наличии обеих ручных меток, не переписывая сохранённую карточку.
    if (Number(item.aniId || item.anilistId) > 0 || Number(item.mal || item.malId || item.mal_id || item.idMal) > 0) {
      return manualSource && item.isManual === true && ['Аниме', 'Манга', 'Ранобэ'].includes(item.category);
    }
    return true;
  }

  // До появления cardSource при просмотре могли записаться чужие ID поверх
  // isManual. Восстановление предлагаем, но без согласия не меняем подборку.
  function recordedCardSource(item) {
    return [item.cardSource, item.src].map(v => String(v || '').trim())
      .find(v => v && v.toLowerCase() !== 'неизвестен' && !backupSources.has(v)) || '';
  }

  function hasManualOrigin(item) {
    if (!item || (item.importSource && !backupSources.has(item.importSource))) return false;
    if (isManualTitleItem(item)) return true;
    const source = recordedCardSource(item);
    return source.toLowerCase() === 'вручную' || (!source && item.isManual === true);
  }

  // Сопоставляем только одну и ту же запись, а не тёзок или совпадение ID базы.
  // Снимки — подсказка для владельца. Сведения из них в коллекцию не копируем.
  function reviewCollectionOrigins(list, snapshots = []) {
    const earlier = new Map();
    const key = it => it?.id && Number(it.addedAt) > 0 && it.category
      ? JSON.stringify([String(it.id), Number(it.addedAt), it.category]) : '';
    for (const snapshot of snapshots) {
      if (!Array.isArray(snapshot)) continue;
      for (const old of snapshot) {
        const k = key(old);
        if (k && !old.deleted && old.title && hasManualOrigin(old) && !earlier.has(k)) {
          earlier.set(k, String(old.title));
        }
      }
    }
    return list.filter(it => it && !it.deleted).map(item => {
      const manual = isManualTitleItem(item);
      const source = recordedCardSource(item);
      // При повторном импорте бэкапа importSource обозначает уже сам бэкап.
      const imported = (item.importSource && !backupSources.has(item.importSource)) ||
        ['Anixart JSON','Shikimori JSON','MAL XML','JSON файл'].includes(source) || source.startsWith('Таблица / Список (');
      const previousTitle = earlier.get(key(item)) || '';
      const group = manual ? 'manual' : imported ? 'import' :
        hasManualOrigin(item) || previousTitle ? 'linked' :
        item.isManual === true ? 'conflict' : source ? 'catalog' : 'unknown';
      const ids = collectExternalIdBadges({
        aniId:item.aniId || item.anilistId, mal:item.mal || item.malId || item.mal_id || item.idMal,
        shikiId:item.shikiId || item.shiki_id, mdId:item.mdId || item.mangadexId,
        tmdb:item.tmdb || item.tmdbId, imdbId:item.imdbId || item.imdb_id
      }).map(b => b.label + ' ' + (b.fullValue || b.value));
      if (Number(item.kitsuId) > 0) ids.push('Kitsu ' + item.kitsuId);
      if (item.videoKey) ids.push(String(item.videoKey));
      return { item, group, source: source || (imported ? item.importSource : ''), ids, previousTitle };
    });
  }

  // Оставляем текущие значения полей редактора. Номера старого предпросмотра
  // храним отдельно, чтобы они не участвовали в поиске и загрузке метаданных.
  function makeManualTitle(item) {
    if (item.description == null && item.desc) item.description = item.desc;
    if (item.titleEn == null && item.en) item.titleEn = item.en;
    if (item.titleOrig == null && item.orig) item.titleOrig = item.orig;
    if (item.extRating == null && item.ext) item.extRating = item.ext;
    if (isManualTitleItem(item) && !item.manualOnly) {
      for (const key of ['aniId', 'anilistId', 'mal', 'malId', 'mal_id', 'idMal']) {
        if (Number(item[key]) > 0) item.unconfirmedCatalogIds = { ...item.unconfirmedCatalogIds, [key]:item[key] };
      }
    }
    for (const key of [
      'aniId', 'anilistId', 'mal', 'malId', 'mal_id', 'idMal', 'shikiId', 'shiki_id', 'kitsuId', 'mdId', 'mangadexId',
      'tmdb', 'tmdbId', 'tmdbMediaType', 'imdbId', 'imdb_id', 'videoKey', 'url', 'confirmedLinks', 'trailerId',
      'franchiseKey', 'relatedIds', 'tmdbCollectionId', 'tmdbGenreIds', 'origLang', 'originCountry',
      'isTmdbAnime', 'isAnimatedSeries', 'seasons', 'seasonsMeta', 'seasonNumber', 'airedEps',
      'upcoming', 'releaseStatus', 'lastLinkAttempt', 'posterFallbacks', '_posterInIdb', 'banner',
      'desc', 'en', 'orig', 'titleRu', 'ext', 'ratingSource', '_normCache'
    ]) delete item[key];
    item.isManual = true;
    item.manualOnly = true;
    item.cardSource = item.src = 'Вручную';
    item.skipAutoMatch = true;
    return item;
  }

  function resolveManualListName(profObj) {
    const raw = profObj && typeof profObj === 'object' ? profObj.manualFolderName : '';
    const clean = String(raw || '').trim();
    return clean || DEFAULT_MANUAL_LIST_NAME;
  }

  function isSystemManualListRef(val, profObj) {
    const clean = String(val || '').trim();
    if (!clean) return false;
    const low = clean.toLowerCase();
    if (low === SYSTEM_MANUAL_LIST_KEY) return true;
    return low === resolveManualListName(profObj).toLowerCase();
  }

  function stripSystemManualListFromUserLists(lists, profObj) {
    if (!Array.isArray(lists)) return [];
    const sysLow = resolveManualListName(profObj).toLowerCase();
    return lists.filter(v => {
      const low = String(v || '').trim().toLowerCase();
      return Boolean(low && low !== SYSTEM_MANUAL_LIST_KEY && low !== sysLow);
    });
  }

  function itemMatchesListFilter(item, filterVal, profObj) {
    const lf = String(filterVal || 'Все').trim();
    if (!lf || lf === 'Все' || lf.toLowerCase() === 'все') return true;
    const low = lf.toLowerCase();
    if (low === SYSTEM_MANUAL_LIST_KEY) {
      return isManualTitleItem(item);
    }
    return Array.isArray(item && item.lists)
      && item.lists.some(t => String(t || '').trim().toLowerCase() === low);
  }

  function resolveBestTitleDescription(activeItem, fallbackItem, cachedRuDesc) {
    const candidates = [
      activeItem && activeItem.description,
      activeItem && activeItem.desc,
      fallbackItem && fallbackItem.description,
      fallbackItem && fallbackItem.desc,
      cachedRuDesc
    ];
    const cleaned = candidates
      .map(v => String(v || '').trim())
      .filter(Boolean);
    if (!cleaned.length) return '';
    // Предпочитаем русское описание, если среди кандидатов есть кириллица
    const ruHit = cleaned.find(txt => /[а-яё]/i.test(txt));
    return ruHit || cleaned[0];
  }

  function filterAndListCollections(allFolders, itemLists, query, countsMap, opts) {
    const cfg = opts && typeof opts === 'object' ? opts : null;
    const sysName = cfg && cfg.systemManualName ? String(cfg.systemManualName).trim() : '';
    const sysLow = sysName ? sysName.toLowerCase() : '';
    const sysCount = cfg ? Math.max(0, Number(cfg.systemManualCount) || 0) : 0;
    const isManualItem = Boolean(cfg && cfg.isManualItem);

    const seen = new Map();
    const addFolder = raw => {
      const name = String(raw || '').trim();
      if (!name) return;
      const key = name.toLowerCase();
      if (key === SYSTEM_MANUAL_LIST_KEY || (sysLow && key === sysLow)) return;
      if (!seen.has(key)) seen.set(key, name);
    };
    (Array.isArray(allFolders) ? allFolders : []).forEach(addFolder);
    (Array.isArray(itemLists) ? itemLists : []).forEach(addFolder);

    const itemSet = new Set(
      (Array.isArray(itemLists) ? itemLists : [])
        .map(v => String(v || '').trim().toLowerCase())
        .filter(k => k && k !== SYSTEM_MANUAL_LIST_KEY && (!sysLow || k !== sysLow))
    );

    const sorted = [...seen.values()].sort((a, b) => a.localeCompare(b, 'ru'));
    const qRaw = String(query || '').trim();
    const qLower = qRaw.toLowerCase();

    const filtered = [];
    if (sysName && (!qLower || sysLow.includes(qLower))) {
      filtered.push({
        name: sysName,
        key: SYSTEM_MANUAL_LIST_KEY,
        inList: isManualItem,
        count: sysCount,
        isSystem: true,
        locked: true
      });
    }

    sorted
      .filter(name => !qLower || name.toLowerCase().includes(qLower))
      .forEach(name => {
        const key = name.toLowerCase();
        const count = countsMap && typeof countsMap === 'object'
          ? (Number(countsMap[key]) || 0)
          : 0;
        filtered.push({
          name,
          key,
          inList: itemSet.has(key),
          count,
          isSystem: false,
          locked: false
        });
      });

    const exactExists = Boolean(qLower && (seen.has(qLower) || (sysLow && qLower === sysLow) || qLower === SYSTEM_MANUAL_LIST_KEY));
    return {
      totalCount: sorted.length + (sysName ? 1 : 0),
      items: filtered,
      query: qRaw,
      canCreateNew: Boolean(qRaw && !exactExists)
    };
  }

  // Защита облачных чанков от перезаписи до завершения первичной синхронизации или при ошибке/блокировке загрузки
  function canWriteCollectionChunksToCloud(opts) {
    const {
      initialCloudSyncDone = false,
      initialCloudSyncBlocked = false,
      localCount = 0,
      knownCloudCount = null,
      explicitEmptyAllowed = false,
      forceAllowOverwrite = false
    } = opts || {};

    if (forceAllowOverwrite) {
      return { allowed: true, reason: 'force_overwrite' };
    }
    if (!initialCloudSyncDone) {
      return { allowed: false, reason: 'initial_sync_pending' };
    }
    if (initialCloudSyncBlocked) {
      return { allowed: false, reason: 'initial_sync_blocked' };
    }
    const cnt = Math.max(0, Number(localCount) || 0);
    const cloudCnt = knownCloudCount === null || knownCloudCount === undefined ? null : Number(knownCloudCount);
    if (cnt === 0 && !explicitEmptyAllowed && (cloudCnt === null || cloudCnt > 0)) {
      return { allowed: false, reason: 'empty_overwrite_blocked' };
    }
    return { allowed: true, reason: 'ok' };
  }

  function evaluateServerRevBeforeChunkWrite(opts) {
    const {
      skipServerRevCheck = false,
      forceAllowOverwrite = false,
      serverExists = false,
      serverFromCache = false,
      remoteColRev = 0,
      remoteClearedRev = 0,
      remoteColCount = null,
      remoteWriter = '',
      localKnownRev = 0,
      localAckClearedRev = 0,
      sessionWriter = ''
    } = opts || {};
    if (skipServerRevCheck || forceAllowOverwrite) {
      return { action: 'proceed', reason: 'skipped' };
    }
    if (serverFromCache) {
      return { action: 'abort_unverified', reason: 'cached_profile_snapshot' };
    }
    if (!serverExists) {
      return { action: 'proceed', reason: 'no_remote_profile' };
    }
    const rRev = Number(remoteColRev || 0);
    const lRev = Number(localKnownRev || 0);
    const rCleared = Number(remoteClearedRev || 0);
    const lAckCleared = Number(localAckClearedRev || 0);
    const rWriter = String(remoteWriter || '').trim();
    const sWriter = String(sessionWriter || '').trim();
    const otherWriter = !sWriter || rWriter !== sWriter;
    const clearedUnacked = Boolean(
      rCleared > 0
      && rCleared > lAckCleared
      && (remoteColCount === null || Number(remoteColCount) === 0)
      && otherWriter
    );
    if (clearedUnacked || (rRev > lRev && otherWriter)) {
      return {
        action: 'sync_before_write',
        reason: clearedUnacked ? 'remote_cleared_unacked' : 'remote_newer_from_other_writer',
        remoteColRev: rRev,
        localKnownRev: lRev,
        remoteClearedRev: rCleared
      };
    }
    return { action: 'proceed', reason: 'up_to_date' };
  }

  function computeCollectionWriteRevState(opts) {
    const {
      nowMs = Date.now(),
      currentColRev = 0,
      currentClearedRev = 0,
      localAckClearedRev = 0,
      itemCount = 0,
      explicitEmptyAllowed = false,
      forceAllowOverwrite = false,
      knownCloudCount = null
    } = opts || {};
    const revVal = Math.max(
      1,
      Number(nowMs) || 0,
      (Number(currentColRev) || 0) + 1,
      (Number(currentClearedRev) || 0) + 1
    );
    const prevCleared = Math.max(0, Number(currentClearedRev) || 0, Number(localAckClearedRev) || 0);
    const cnt = Math.max(0, Number(itemCount) || 0);
    if (cnt === 0) {
      // Повторная очистка старых документов не отменяет уже подтверждённое
      // удаление последней записи. Его должна увидеть и другая вкладка.
      const keepClear = knownCloudCount === 0 && currentClearedRev > 0 && currentClearedRev >= currentColRev;
      const explicitClear = Boolean(explicitEmptyAllowed || forceAllowOverwrite || keepClear);
      const colClearedRev = explicitClear
        ? revVal
        : (knownCloudCount === 0 ? (prevCleared > 0 ? prevCleared : revVal) : prevCleared);
      return {
        colRev: revVal,
        colClearedRev,
        isAuthoritativeClear: Boolean(colClearedRev > 0)
      };
    }
    return {
      colRev: revVal,
      colClearedRev: prevCleared,
      isAuthoritativeClear: false
    };
  }

  function evaluateEmptyCloudReconciliation(opts) {
    const {
      prevCount = 0,
      ownListCount = 0,
      explicitEmptyLocal = false,
      profFromServer = false,
      snapFromCache = false,
      remoteColCount = null,
      remoteColRev = 0,
      remoteClearedRev = 0,
      localAckClearedRev = 0
    } = opts || {};
    const prev = Math.max(0, Number(prevCount) || 0);
    const own = Math.max(0, Number(ownListCount) || 0);
    const rColRev = Math.max(0, Number(remoteColRev) || 0);
    const rClearedRev = Math.max(0, Number(remoteClearedRev) || 0);
    const lAckCleared = Math.max(0, Number(localAckClearedRev) || 0);

    if (own > 0) {
      return {
        action: 'apply_non_empty',
        reason: 'non_empty_cloud_or_dirty',
        forceResetLocal: false,
        shouldClearDirtyChunksFlag: false,
        ackClearedRev: rClearedRev > lAckCleared ? rClearedRev : 0,
        updateSyncMetaColRev: true
      };
    }

    if (explicitEmptyLocal) {
      return {
        action: 'apply_empty',
        reason: 'explicit_empty_local',
        forceResetLocal: true,
        shouldClearDirtyChunksFlag: false,
        ackClearedRev: Math.max(rClearedRev, lAckCleared),
        updateSyncMetaColRev: true
      };
    }

    const rColCnt = remoteColCount === null || remoteColCount === undefined ? null : Number(remoteColCount);
    const hasConfirmedClearMarker = Boolean(
      profFromServer
      && !snapFromCache
      && rColCnt === 0
      && rClearedRev > 0
      && rClearedRev >= rColRev
    );

    // Соседняя вкладка может первой подтвердить очистку в общем кэше.
    if (hasConfirmedClearMarker && rClearedRev >= lAckCleared) {
      return {
        action: 'apply_remote_clear',
        reason: rClearedRev === lAckCleared ? 'already_acked_remote_clear' : 'remote_cleared_marker',
        forceResetLocal: true,
        shouldClearDirtyChunksFlag: true,
        ackClearedRev: rClearedRev,
        updateSyncMetaColRev: true
      };
    }

    if (prev === 0) {
      if (hasConfirmedClearMarker) {
        return {
          action: 'apply_remote_clear',
          reason: 'already_acked_remote_clear',
          forceResetLocal: true,
          shouldClearDirtyChunksFlag: true,
          ackClearedRev: rClearedRev,
          updateSyncMetaColRev: true
        };
      }
      return {
        action: 'restore_safety_or_empty',
        reason: 'no_clear_marker_prev_empty',
        forceResetLocal: false,
        shouldClearDirtyChunksFlag: false,
        ackClearedRev: 0,
        updateSyncMetaColRev: true
      };
    }

    return {
      action: 'keep_local_protect',
      reason: 'empty_without_clear_marker',
      forceResetLocal: false,
      shouldClearDirtyChunksFlag: false,
      ackClearedRev: 0,
      updateSyncMetaColRev: false
    };
  }

  function evaluateChunkPermissionDeniedAction(opts) {
    const {
      errorCode = '',
      errorMessage = '',
      colStorageV2Active = false,
      alreadyRetriedWithFreshToken = false
    } = opts || {};
    const combined = (String(errorCode || '') + ' ' + String(errorMessage || '')).toLowerCase();
    const isPermissionDenied =
      combined.includes('permission-denied')
      || combined.includes('permission_denied')
      || combined.includes('insufficient permissions');
    if (!isPermissionDenied) {
      return {
        isPermissionDenied: false,
        shouldRefreshTokenRetry: false,
        shouldDisableChunkStorage: false,
        shouldClearChunksDirtyFlag: false,
        shouldFallbackToLegacy: false
      };
    }
    if (!alreadyRetriedWithFreshToken) {
      return {
        isPermissionDenied: true,
        shouldRefreshTokenRetry: true,
        shouldDisableChunkStorage: false,
        shouldClearChunksDirtyFlag: false,
        shouldFallbackToLegacy: false
      };
    }
    const v2Active = Boolean(colStorageV2Active);
    return {
      isPermissionDenied: true,
      shouldRefreshTokenRetry: false,
      shouldDisableChunkStorage: !v2Active,
      shouldClearChunksDirtyFlag: !v2Active,
      shouldFallbackToLegacy: !v2Active
    };
  }

  // Разбиение чанков на несколько writeBatch-пакетов с безопасным запасом ниже 10 МиБ лимита Firestore
  function splitChunksIntoBatches(chunks, maxChunksPerBatch = 8, maxBytesPerBatch = 5500000) {
    const list = Array.isArray(chunks) ? chunks.filter(Boolean) : [];
    if (!list.length) return [];
    const maxCnt = Math.max(1, Number(maxChunksPerBatch) || 8);
    const maxBytes = Math.max(1000, Number(maxBytesPerBatch) || 5500000);

    const batches = [];
    let current = [];
    let currentBytes = 0;

    for (const ch of list) {
      const chBytes = utf8ByteLength(ch.payloadJson || '') + 512;
      if (current.length > 0 && (current.length >= maxCnt || currentBytes + chBytes > maxBytes)) {
        batches.push(current);
        current = [ch];
        currentBytes = chBytes;
      } else {
        current.push(ch);
        currentBytes += chBytes;
      }
    }
    if (current.length > 0) {
      batches.push(current);
    }
    return batches;
  }

  // Разбиение произвольного списка операций на безопасные пакеты (<= 350 операций на writeBatch)
  function splitOperationsIntoBatches(ops, maxOpsPerBatch = 350) {
    const list = Array.isArray(ops) ? ops : [];
    if (!list.length) return [];
    const size = Math.max(1, Number(maxOpsPerBatch) || 350);
    const out = [];
    for (let i = 0; i < list.length; i += size) {
      out.push(list.slice(i, i + size));
    }
    return out;
  }

  // Восстановление вырезанных ради экономии localStorage base64-постеров и мини-значков из IndexedDB
  function hydrateStrippedBase64FromIdb(primaryItems, idbItems) {
    const src = Array.isArray(primaryItems) ? primaryItems : [];
    const idbById = new Map();
    if (Array.isArray(idbItems)) {
      for (const it of idbItems) {
        if (it && it.id !== undefined && it.id !== null) {
          idbById.set(String(it.id), it);
        }
      }
    }
    return src.map(item => {
      if (!item || typeof item !== 'object') return item;
      const needsCleanFlag = Object.prototype.hasOwnProperty.call(item, '_posterInIdb')
        || Object.prototype.hasOwnProperty.call(item, '_badgeInIdb');
      const idbMatch = (item.id !== undefined && item.id !== null) ? idbById.get(String(item.id)) : null;
      const itemTs = Number(item.updatedAt || 0);
      const idbTs = idbMatch ? Number(idbMatch.updatedAt || 0) : 0;

      const canRestorePoster = !item.poster
        && idbMatch
        && typeof idbMatch.poster === 'string'
        && idbMatch.poster.startsWith('data:')
        && (Boolean(item._posterInIdb) || (itemTs <= idbTs && !isManualTitleItem(item)));

      const canRestoreBadge = !item.badgeCharImg
        && idbMatch
        && typeof idbMatch.badgeCharImg === 'string'
        && idbMatch.badgeCharImg.startsWith('data:')
        && (Boolean(item._badgeInIdb) || itemTs <= idbTs);

      if (!needsCleanFlag && !canRestorePoster && !canRestoreBadge) return item;
      const copy = { ...item };
      delete copy._posterInIdb;
      delete copy._badgeInIdb;
      if (canRestorePoster) copy.poster = idbMatch.poster;
      if (canRestoreBadge) copy.badgeCharImg = idbMatch.badgeCharImg;
      return copy;
    });
  }

  // Защита загруженных с устройства base64-постеров при слиянии с облаком (не затирает свежий локальный постер пустым значением)
  function preserveLocalUploadedPostersOnCloudMerge(cloudItems, localItems) {
    const cloud = Array.isArray(cloudItems) ? cloudItems : [];
    if (!Array.isArray(localItems) || !localItems.length) return cloud;
    const localById = new Map();
    for (const it of localItems) {
      if (it && it.id !== undefined && it.id !== null) {
        localById.set(String(it.id), it);
      }
    }
    return cloud.map(cItem => {
      if (!cItem || typeof cItem !== 'object' || cItem.id === undefined || cItem.id === null) return cItem;
      const lItem = localById.get(String(cItem.id));
      if (!lItem) return cItem;
      const localTs = Number(lItem.updatedAt || 0);
      const cloudTs = Number(cItem.updatedAt || 0);
      if (localTs < cloudTs) return cItem;

      // Несохранённое изображение уже учитывается при сверке dirty. Пустое
      // поле ручной записи может быть явной очисткой обложки на другом устройстве.
      const restorePoster = !cItem.poster && typeof lItem.poster === 'string' &&
        lItem.poster.startsWith('data:image/') && !isManualTitleItem(cItem);
      const restoreBadge = !cItem.badgeCharImg && typeof lItem.badgeCharImg === 'string' && lItem.badgeCharImg.startsWith('data:image/');
      if (!restorePoster && !restoreBadge) return cItem;
      const merged = { ...cItem };
      if (restorePoster) merged.poster = lItem.poster;
      if (restoreBadge) merged.badgeCharImg = lItem.badgeCharImg;
      return merged;
    });
  }

  // Выбор самой свежей локальной копии (IndexedDB vs localStorage) по timestamp обновления, а не по длине массива
  function pickFresherLocalItems(opts) {
    const {
      idbItems = null,
      idbUpdatedAt = 0,
      lsItems = null,
      lsUpdatedAt = 0,
      lsPaired = false,
      lsMetaCount = null
    } = opts || {};

    const hasIdb = Array.isArray(idbItems);
    const hasLs = Array.isArray(lsItems);

    if (!hasIdb && !hasLs) return { items: [], source: 'empty', updatedAt: 0 };
    if (hasIdb && !hasLs) return { items: idbItems, source: 'idb', updatedAt: Number(idbUpdatedAt) || 0 };
    if (!hasIdb && hasLs) return { items: hydrateStrippedBase64FromIdb(lsItems, []), source: 'ls', updatedAt: Number(lsUpdatedAt) || 0 };

    const idbTs = Math.max(0, Number(idbUpdatedAt) || 0);
    const lsTs = Math.max(0, Number(lsUpdatedAt) || 0);
    const expectedLsCnt = (lsMetaCount === null || lsMetaCount === undefined) ? null : Number(lsMetaCount);

    // Если данные localStorage повреждены/очищены, а метаданные ожидали >0 записей — доверяем IndexedDB
    if (lsItems.length === 0 && expectedLsCnt !== null && expectedLsCnt > 0 && idbItems.length > 0) {
      return { items: idbItems, source: 'idb', updatedAt: idbTs };
    }

    if (lsTs > idbTs) {
      // При первом апгрейде со старой версии (idbTs === 0) для огромной коллекции >1500 записей
      // с одинаковой длиной предпочитаем полную копию из IndexedDB (в LS описания обрезаются)
      if (!lsPaired && idbTs === 0 && idbItems.length > 1500 && idbItems.length === lsItems.length) {
        return { items: idbItems, source: 'idb', updatedAt: lsTs };
      }
      return { items: hydrateStrippedBase64FromIdb(lsItems, idbItems), source: 'ls', updatedAt: lsTs };
    }

    if (idbTs > lsTs) {
      return { items: idbItems, source: 'idb', updatedAt: idbTs };
    }

    // Одинаковые timestamps (или оба 0 — миграция со старых данных без метаданных)
    if (idbTs > 0) {
      return { items: idbItems, source: 'idb', updatedAt: idbTs };
    }
    if (idbItems.length >= lsItems.length) {
      return { items: idbItems, source: 'idb', updatedAt: 0 };
    }
    return { items: hydrateStrippedBase64FromIdb(lsItems, idbItems), source: 'ls', updatedAt: 0 };
  }

  // Фильтрация распакованных из облачных чанков тайтлов по pendingDeletes и recentlyDeletedIds
  function filterUnpackedItemsByDeletes(itemsList, pendingDeleteIds, recentlyDeletedIds, uid) {
    const list = Array.isArray(itemsList) ? itemsList : [];
    const pendingSet = new Set(Array.isArray(pendingDeleteIds) ? pendingDeleteIds.map(String) : [...(pendingDeleteIds || [])].map(String));
    const recentSet = new Set(Array.isArray(recentlyDeletedIds) ? recentlyDeletedIds.map(String) : [...(recentlyDeletedIds || [])].map(String));
    if (!pendingSet.size && !recentSet.size) return list.slice();

    const prefix = uid ? String(uid) + '_' : '';
    return list.filter(it => {
      if (!it || it.id === undefined || it.id === null) return false;
      const idStr = String(it.id);
      const docIdStr = it._docId ? String(it._docId) : '';
      const prefixedId = prefix ? prefix + idStr : '';
      if (pendingSet.has(idStr) || (docIdStr && pendingSet.has(docIdStr)) || (prefixedId && pendingSet.has(prefixedId))) {
        return false;
      }
      if (recentSet.has(idStr) || (docIdStr && recentSet.has(docIdStr)) || (prefixedId && recentSet.has(prefixedId))) {
        return false;
      }
      return true;
    });
  }

  // Очищаем item.dirty только если тайтл не был изменён пользователем пока запрос шёл в Firestore
  function shouldClearDirtyAfterCommit(currentUpdatedAt, committedUpdatedAt) {
    const cur = Number(currentUpdatedAt || 0);
    const committed = Number(committedUpdatedAt || 0);
    return cur === committed;
  }

  // Защита legacy-коллекции на новом устройстве: если профиль не на V2-чанках, локально/серверно 0 записей,
  // но ответ пришёл из офлайн-кэша или нет сети — блокируем запись, чтобы 1 новый тайтл не перезатёр старую коллекцию
  function shouldBlockLegacyEmptyInitialSync(opts) {
    const {
      colStorageV2 = false,
      loadedCount = 0,
      fromCache = false,
      isOnline = true
    } = opts || {};
    if (colStorageV2) return false;
    if (Number(loadedCount || 0) > 0) return false;
    return Boolean(fromCache || !isOnline);
  }

  // Совместимость категорий при совпадении внешнего ID (aniId/mal/shikiId/mdId): допускаем пару Манга <-> Ранобэ
  function areCategoriesCompatibleForExternalId(catA, catB) {
    if (!catA || !catB) return false;
    if (catA === catB) return true;
    const kino = ['Фильм', 'Сериал', 'Мультфильм'];
    if ((catA === 'Мультфильм' || catB === 'Мультфильм') && kino.includes(catA) && kino.includes(catB)) {
      return true;
    }
    const readPair = ['Манга', 'Ранобэ'];
    if (readPair.includes(catA) && readPair.includes(catB)) {
      return true;
    }
    return false;
  }

  function _parseSeasonMarker(marker) {
    const parts = String(marker || '').split('_').filter(Boolean);
    let season = '';
    let part = '';
    let fmt = '';
    for (const tok of parts) {
      if (/^s\d+$/.test(tok)) season = tok;
      else if (/^p\d+$/.test(tok)) part = tok;
      else fmt = fmt ? (fmt + '_' + tok) : tok;
    }
    return { season, part, fmt };
  }

  // Проверка совместимости маркеров сезона/части/формата:
  // строго различаем разные сезоны (s2 != '' и s2 != s3) и запрещаем смешивать ТВ-сериал с фильмом/ova/спешлом
  // (маркер ona совместим с пустым ТВ-маркером, так как AniList и Shikimori часто по-разному помечают веб-сериалы)
  function areSeasonMarkersCompatible(markerA, markerB) {
    const mA = String(markerA || '');
    const mB = String(markerB || '');
    if (mA === mB) return true;
    const a = _parseSeasonMarker(mA);
    const b = _parseSeasonMarker(mB);
    if (a.season !== b.season) return false;
    const normFmt = f => (f === 'ona' ? '' : f);
    if (normFmt(a.fmt) !== normFmt(b.fmt)) return false;
    if (a.part && b.part && a.part !== b.part) return false;
    return true;
  }

  // Нормализация формата (TV, TV_SHORT, MOVIE, OVA, ONA, SPECIAL) из явных полей format/type и маркеров названия
  function inferNormalizedFormat(itemOrFields) {
    if (!itemOrFields || typeof itemOrFields !== 'object') return '';
    const explicitRaw = String(itemOrFields.format || itemOrFields.type || '').trim().toUpperCase();
    const mapExplicit = s => {
      if (!s) return '';
      if (s === 'MOVIE' || s === 'FILM' || /(?:^|[^A-ZА-Я0-9])(MOVIE|FILM|THEATRICAL|GEKIJOUBAN|ФИЛЬМ|ПОЛНОМЕТРАЖ[А-Я]*)(?=$|[^A-ZА-Я0-9])/i.test(s)) return 'MOVIE';
      if (s === 'OVA' || s === 'OAD' || /(?:^|[^A-ZА-Я0-9])(OVA|OAD)(?=$|[^A-ZА-Я0-9])/i.test(s)) return 'OVA';
      if (s === 'SPECIAL' || s === 'TV_SPECIAL' || /(?:^|[^A-ZА-Я0-9])(TV\s*SPECIAL|SPECIAL|RECAP|СПЕШЛ|СПЕЦВЫПУСК[А-Я]*|РЕКАП)(?=$|[^A-ZА-Я0-9])/i.test(s)) return 'SPECIAL';
      if (s === 'ONA' || /(?:^|[^A-ZА-Я0-9])ONA(?=$|[^A-ZА-Я0-9])/i.test(s)) return 'ONA';
      if (s === 'TV_SHORT') return 'TV_SHORT';
      if (s === 'TV' || s === 'SERIES' || /(?:^|[^A-ZА-Я0-9])(TV|TV[\s_-]*SERIES|ТВ|ТВ[\s_-]*СЕРИАЛ|СЕРИАЛ)(?=$|[^A-ZА-Я0-9])/i.test(s)) return 'TV';
      return '';
    };
    const fromExplicit = mapExplicit(explicitRaw);
    if (fromExplicit) return fromExplicit;

    // Если явного format/type нет — пробуем извлечь из маркера или основных названий
    const titleBag = [
      itemOrFields.marker,
      itemOrFields.title,
      itemOrFields.titleRu,
      itemOrFields.titleEn,
      itemOrFields.en,
      itemOrFields.romaji,
      itemOrFields.titleOrig,
      itemOrFields.orig
    ].filter(Boolean).join(' ').toLowerCase().replace(/ё/g, 'е');

    if (!titleBag) return '';
    if (/(?:^|[^a-zа-я0-9])(gekijouban|theatrical|полнометраж[а-я]*|movie|фильм)(?:\s*\d{1,2})?(?=$|[^a-zа-я0-9])/i.test(titleBag)) return 'MOVIE';
    if (/(?:^|[^a-zа-я0-9])(tv\s*special|спецвыпуск[а-я]*|recap|рекап|special|спешл)(?:\s*\d{1,2})?(?=$|[^a-zа-я0-9])/i.test(titleBag)) return 'SPECIAL';
    if (/(?:^|[^a-zа-я0-9])(ova|oad)(?:\s*\d{1,2})?(?=$|[^a-zа-я0-9])/i.test(titleBag)) return 'OVA';
    if (/(?:^|[^a-zа-я0-9])ona(?:\s*\d{1,2})?(?=$|[^a-zа-я0-9])/i.test(titleBag)) return 'ONA';
    return '';
  }

  // Проверка, можно ли считать форматы совместимыми для склейки дублей (в т.ч. TV vs ONA и ошибочно помеченная OVA с >= 6 сериями)
  function areFormatsCompatibleForAlts(fa, fb, epsA = 0, epsB = 0, isReading = false) {
    const a = String(fa || '').toUpperCase();
    const b = String(fb || '').toUpperCase();
    if (!a || !b) return true;
    if (a === b) return true;
    const isSeriesFmt = f => f === 'TV' || f === 'TV_SHORT' || f === 'ONA';
    if (isSeriesFmt(a) && isSeriesFmt(b)) return true;
    if (!isReading) {
      const eA = parseInt(String(epsA ?? ''), 10) || 0;
      const eB = parseInt(String(epsB ?? ''), 10) || 0;
      const ovaVsSeries = (a === 'OVA' && isSeriesFmt(b)) || (b === 'OVA' && isSeriesFmt(a));
      if (ovaVsSeries && eA >= 6 && eB >= 6 && Math.abs(eA - eB) <= 2) return true;
    }
    return false;
  }

  // Проверка совместимости формата (TV/TV_SHORT/ONA против MOVIE/OVA/SPECIAL) и числа серий eps
  function areFormatsAndEpisodesCompatible(a, b) {
    if (!a || !b) return false;
    const catA = String(a.category || '');
    const catB = String(b.category || '');
    const isReading = ['Манга', 'Ранобэ'].includes(catA) || ['Манга', 'Ранобэ'].includes(catB);

    const fa = inferNormalizedFormat(a);
    const fb = inferNormalizedFormat(b);
    const isSeriesFmt = f => f === 'TV' || f === 'TV_SHORT' || f === 'ONA';
    const isNonTvFmt = f => f === 'MOVIE' || f === 'OVA' || f === 'SPECIAL';
    const epsA = parseInt(a.eps, 10) || 0;
    const epsB = parseInt(b.eps, 10) || 0;
    const mislabeledMultiEpOva = !isReading
      && ((fa === 'OVA' && isSeriesFmt(fb)) || (fb === 'OVA' && isSeriesFmt(fa)))
      && epsA >= 6 && epsB >= 6 && Math.abs(epsA - epsB) <= 2;

    if (fa && fb) {
      if (!mislabeledMultiEpOva && ((isNonTvFmt(fa) && isSeriesFmt(fb)) || (isNonTvFmt(fb) && isSeriesFmt(fa)))) return false;
      if (isNonTvFmt(fa) && isNonTvFmt(fb) && fa !== fb) return false;
    }

    if (!isReading) {
      if (epsA > 0 && epsB > 0) {
        if ((epsA <= 2 && epsB >= 6) || (epsB <= 2 && epsA >= 6)) return false;
      }
      // Если у одной стороны формат — фильм/OVA/спешл, а у другой формат не указан, но серий >= 6 (явно сериал) — запрещаем склейку
      // Исключение: если у самой OVA тоже >= 6 совпадающих серий (ошибочно помеченный сериал)
      const ovaWithSameMultiEps = ((fa === 'OVA' && !fb) || (fb === 'OVA' && !fa))
        && epsA >= 6 && epsB >= 6 && Math.abs(epsA - epsB) <= 2;
      if (!ovaWithSameMultiEps && ((isNonTvFmt(fa) && !fb && epsB >= 6) || (isNonTvFmt(fb) && !fa && epsA >= 6))) {
        return false;
      }
    }
    return true;
  }

  // Единая фильтрация тайтла по выбранной категории и подкатегориям («Моя коллекция» и счётчики статусов)
  function matchesCategoryFilter(item, opts) {
    if (!item || typeof item !== 'object') return false;
    const {
      cat = 'Всё',
      kind = 'Все',
      animeSubKind = 'Все',
      videoSubKind = 'Все',
      kinoCategories = ['Фильм', 'Сериал', 'Мультфильм'],
      getMangaSubKind = null,
      getAnimeSubKind = null
    } = opts || {};

    const catMatch = cat === 'Всё'
      ? true
      : cat === 'Кино и сериалы'
        ? (kinoCategories.includes(item.category) && (videoSubKind === 'Все' || item.category === videoSubKind))
        : item.category === cat;

    if (!catMatch) return false;

    if (cat === 'Манга' && kind !== 'Все') {
      const mKind = typeof getMangaSubKind === 'function' ? getMangaSubKind(item) : (item.mangaSubKind || 'Манга');
      if (mKind !== kind) return false;
    }
    if (cat === 'Аниме' && animeSubKind !== 'Все') {
      const aKind = typeof getAnimeSubKind === 'function' ? getAnimeSubKind(item) : (item.animeSubKind || 'Сериал');
      if (aKind !== animeSubKind) return false;
    }
    return true;
  }

  // Подсчёт статусных вкладок («Все», «Смотрю/Читаю», «В планах», «Просмотрено/Прочитано», «Отложено», «Брошено», «Любимое», «Разобрать»)
  // строго в рамках выбранной категории/подкатегории
  function computeCategoryStatusCounts(itemsList, opts) {
    const list = (Array.isArray(itemsList) ? itemsList : [])
      .filter(i => i && matchesCategoryFilter(i, opts));

    const counts = {
      'Все': list.length,
      'Смотрю/Читаю': 0,
      'В планах': 0,
      'Просмотрено/Прочитано': 0,
      'Отложено': 0,
      'Брошено': 0,
      'Любимое': 0
    };
    let reviewCount = 0;
    let favTitlesCount = 0;

    for (const i of list) {
      if (i.status === 'Смотрю/Читаю' || i.status === 'Пересматриваю') counts['Смотрю/Читаю']++;
      else if (i.status === 'В планах') counts['В планах']++;
      else if (i.status === 'Просмотрено/Прочитано') counts['Просмотрено/Прочитано']++;
      else if (i.status === 'Отложено') counts['Отложено']++;
      else if (i.status === 'Брошено') counts['Брошено']++;
      if (i.fav) {
        counts['Любимое']++;
        favTitlesCount++;
      }
      if (i.needsReview) reviewCount++;
    }

    return {
      counts,
      reviewCount,
      total: list.length,
      favTitlesCount
    };
  }

  // Проверка целостности загруженных облачных чанков (не допускаем тихую потерю части коллекции при неполном чтении, битом JSON или смешении ревизий)
  function validateLoadedChunks(chunkDocs, expectedCount) {
    const expected = Math.max(0, Number(expectedCount || 0));
    const list = (Array.isArray(chunkDocs) ? chunkDocs : []).filter(Boolean);
    if (expected === 0) {
      return {
        valid: true,
        missingIndices: [],
        corruptedIndices: [],
        revMismatch: false,
        expectedCount: 0,
        loadedCount: list.length
      };
    }
    const present = new Set();
    const corruptedIndices = [];
    const distinctRevs = new Set();
    let inferredTotal = expected;
    for (const ch of list) {
      const idx = Number(ch.chunkIdx);
      const chTotal = Number(ch.chunkTotal || 0);
      if (chTotal > inferredTotal) inferredTotal = chTotal;
      if (!Number.isInteger(idx) || idx < 0) continue;

      let payloadOk = false;
      if (typeof ch.payloadJson === 'string') {
        try {
          const parsed = JSON.parse(ch.payloadJson);
          payloadOk = Array.isArray(parsed);
        } catch (e) {
          payloadOk = false;
        }
      } else if (Array.isArray(ch.items)) {
        payloadOk = true;
      }

      if (payloadOk) {
        present.add(idx);
        const rev = Number(ch.chunkRev || 0);
        if (Number.isFinite(rev) && rev > 0) distinctRevs.add(rev);
      } else {
        corruptedIndices.push(idx);
      }
    }
    const missingIndices = [];
    for (let idx = 0; idx < inferredTotal; idx++) {
      if (!present.has(idx)) missingIndices.push(idx);
    }
    const revMismatch = inferredTotal > 1 && distinctRevs.size > 1;
    return {
      valid: missingIndices.length === 0 && corruptedIndices.length === 0 && !revMismatch && present.size >= inferredTotal,
      missingIndices,
      corruptedIndices,
      revMismatch,
      expectedCount: inferredTotal,
      loadedCount: present.size
    };
  }

  function cloudImportConflict() {
    return Object.assign(new Error('Состояние коллекции изменилось. Нужна повторная сверка.'), { code: 'import-conflict' });
  }

  // Поля версии фиксируются при проверке, чтобы повторное чтение в транзакции
  // не сравнивало сервер с уже изменившимся локальным профилем.
  function planCloudImportReplace({ uid, revision, count, profile, items, documents, isTitleDoc }) {
    const prefix = normalizeChunkPrefixForUid(uid, profile.colChunkPrefix);
    const chunkCount = Number(profile.colChunkCount);
    const chunkRev = Number(profile.colChunkRev || revision);
    const clearedRev = Number(profile.colClearedRev || 0);
    const writer = String(profile.colChunkWriter || '');
    const matchesProfile = remote => Boolean(
      remote && remote.userId === uid && Number(remote.colRev) === revision &&
      Number(remote.colCount) === count && Number(remote.colChunkCount) === chunkCount &&
      Number(remote.colChunkRev || remote.colRev) === chunkRev && String(remote.colChunkWriter || '') === writer &&
      Number(remote.colClearedRev || 0) === clearedRev && normalizeChunkPrefixForUid(uid, remote.colChunkPrefix) === prefix
    );
    const byId = new Map(documents.map(d => [d.id, d.data]));
    if (!Number.isSafeInteger(revision) || !Number.isInteger(chunkCount) || chunkCount < 1 || chunkCount > 500 ||
        !count || count !== items.length || !matchesProfile(byId.get('prof_' + uid))) throw cloudImportConflict();

    const chunks = [];
    const obsoleteIds = [];
    for (let i = 0; i < chunkCount; i++) {
      const id = prefix + i;
      const data = byId.get(id);
      if (!data?.isColChunk || data.userId !== uid || data.chunkIdx !== i ||
          data.chunkTotal !== chunkCount || Number(data.chunkRev) !== chunkRev) throw cloudImportConflict();
      chunks.push(data);
      obsoleteIds.push(id);
    }
    if (!validateLoadedChunks(chunks, chunkCount).valid) throw cloudImportConflict();
    const remoteItems = unpackCollectionChunks(chunks);
    const localById = new Map(items.map(it => [String(it.id), it]));
    if (remoteItems.length !== count || remoteItems.some(it => {
      const local = localById.get(String(it.id));
      return !local || Number(local.updatedAt || 0) !== Number(it.updatedAt || 0);
    })) throw cloudImportConflict();

    // Только реальные документы владельца. ID записей и документов могут отличаться.
    for (const { id, data } of documents) {
      if (!id.startsWith('prof_') && data?.userId === uid && isTitleDoc(data) && data.title) {
        if (Number(data.updatedAt || 0) > revision) throw cloudImportConflict();
        obsoleteIds.push(id);
      }
    }
    return { matchesProfile, obsoleteIds };
  }

  function buildChunkPrefixForRev(uid, rev) {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return '';
    const revNum = Math.floor(Number(rev) || 0);
    if (!Number.isFinite(revNum) || revNum <= 0) {
      return `prof_col_${cleanUid}_`;
    }
    return `prof_col_${cleanUid}_r${revNum}_`;
  }

  function normalizeChunkPrefixForUid(uid, rawPrefix = '') {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return '';
    const defPrefix = `prof_col_${cleanUid}_`;
    const pref = String(rawPrefix || '').trim();
    if (!pref) return defPrefix;
    if (pref === defPrefix) return defPrefix;
    if (pref.startsWith(defPrefix) && /^prof_col_[a-zA-Z0-9_.:\-]+_$/.test(pref) && pref.length <= 185) {
      return pref;
    }
    return defPrefix;
  }

  function buildChunkDocId(uid, chunkIdx, chunkPrefix = '') {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return '';
    const idx = Math.max(0, Math.floor(Number(chunkIdx) || 0));
    const prefix = normalizeChunkPrefixForUid(cleanUid, chunkPrefix);
    return `${prefix}${idx}`;
  }

  function resolveActiveChunkDocIds(opts) {
    const {
      uid = '',
      chunkCount = 0,
      colChunkPrefix = ''
    } = opts || {};
    const cleanUid = String(uid || '').trim();
    const cnt = Math.max(0, Math.floor(Number(chunkCount) || 0));
    if (!cleanUid || cnt === 0) return [];
    const prefix = normalizeChunkPrefixForUid(cleanUid, colChunkPrefix);
    const out = [];
    for (let i = 0; i < cnt; i++) {
      out.push(`${prefix}${i}`);
    }
    return out;
  }

  function parseChunkDocIdMeta(docId, uid) {
    const cleanUid = String(uid || '').trim();
    const id = String(docId || '').trim();
    const defPrefix = cleanUid ? `prof_col_${cleanUid}_` : '';
    if (!cleanUid || !id || !id.startsWith(defPrefix)) {
      return { isChunkDoc: false, isVersioned: false, prefix: '', rev: 0, chunkIdx: -1 };
    }
    const suffix = id.slice(defPrefix.length);
    const verMatch = /^r(\d+)_(\d+)$/.exec(suffix);
    if (verMatch) {
      return {
        isChunkDoc: true,
        isVersioned: true,
        prefix: `${defPrefix}r${verMatch[1]}_`,
        // Новые префиксы содержат 13 цифр времени и 20 цифр случайного
        // суффикса. В сравнении времени не участвует случайная часть.
        rev: Number(verMatch[1].length === 33 ? verMatch[1].slice(0, 13) : verMatch[1]) || 0,
        chunkIdx: Number(verMatch[2])
      };
    }
    const legMatch = /^(\d+)$/.exec(suffix);
    if (legMatch) {
      return {
        isChunkDoc: true,
        isVersioned: false,
        prefix: defPrefix,
        rev: 0,
        chunkIdx: Number(legMatch[1])
      };
    }
    return { isChunkDoc: false, isVersioned: false, prefix: '', rev: 0, chunkIdx: -1 };
  }

  function selectActiveDiscoveredChunks(chunkEntries, profData, uid) {
    const cleanUid = String(uid || '').trim();
    /** @type {Array<{ id: string, raw: Record<string, any>, meta: ReturnType<typeof parseChunkDocIdMeta> }>} */
    const entries = [];
    for (const entry of (Array.isArray(chunkEntries) ? chunkEntries : [])) {
      if (!entry) continue;
      const id = String(entry.id || '');
      const raw = typeof entry.data === 'function' ? entry.data() : (entry.data || entry);
      if (!raw || typeof raw !== 'object') continue;
      const meta = parseChunkDocIdMeta(id, cleanUid);
      // Полностью записанный черновик ещё не стал активной коллекцией.
      // Его нельзя подхватывать при поиске старых документов без указателя.
      if (raw.importAttempt && (!meta.isVersioned || meta.prefix !== profData?.colChunkPrefix)) continue;
      entries.push({ id, raw, meta });
    }
    if (!entries.length) return [];
    if (profData?.colStorageV2 && profData.colChunkCount === 0 && profData.colClearedRev > 0) return [];

    const hasExplicitPrefix = Boolean(profData && String(profData.colChunkPrefix || '').trim());
    const expectedPrefix = hasExplicitPrefix
      ? normalizeChunkPrefixForUid(cleanUid, profData.colChunkPrefix)
      : '';
    const defPrefix = cleanUid ? `prof_col_${cleanUid}_` : '';

    if (expectedPrefix && expectedPrefix !== defPrefix) {
      const byPrefix = entries.filter(e => e.meta.prefix === expectedPrefix);
      if (byPrefix.length) return byPrefix.map(e => e.raw);
      const targetRev = Number(profData?.colChunkRev || 0);
      if (targetRev > 0) {
        const byRev = entries.filter(e => Number(e.raw.chunkRev || 0) === targetRev);
        if (byRev.length) return byRev.map(e => e.raw);
      }
      return [];
    }

    // Если профиль не указывает версионный префикс, отсекаем недозаписанные или чужие _r<rev>_* чанки,
    // если присутствуют неверсионные чанки под ожидаемую ревизию, либо выбираем самую свежую ПОЛНУЮ группу.
    if (profData && profData.colStorageV2 && !hasExplicitPrefix && entries.some(e => e.meta.prefix === defPrefix)) {
      const legacyGroup = entries.filter(e => e.meta.prefix === defPrefix || (!e.meta.isChunkDoc && !e.meta.isVersioned));
      const legacyDocs = legacyGroup.map(e => e.raw);
      const expectedCnt = Math.max(Number(profData.colChunkCount || 0), ...legacyDocs.map(c => Number(c?.chunkTotal || 0)), 1);
      if (validateLoadedChunks(legacyDocs, expectedCnt).valid) {
        return legacyDocs;
      }
    }

    const groups = new Map();
    for (const e of entries) {
      const groupKey = e.meta.prefix || `rev_${Number(e.raw.chunkRev || 0)}`;
      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey).push(e);
    }
    if (groups.size === 1) {
      return entries.map(e => e.raw);
    }

    const targetRev = Number(profData?.colChunkRev || 0);
    const rankedGroups = [...groups.values()].map(list => {
      const docs = list.map(e => e.raw);
      const maxDocRev = Math.max(0, ...list.map(e => Math.max(Number(e.raw.chunkRev || 0), e.meta.rev || 0)));
      const exp = Math.max(...docs.map(c => Number(c?.chunkTotal || 0)), docs.length, 1);
      const check = validateLoadedChunks(docs, exp);
      const matchesTargetRev = targetRev > 0 && docs.some(c => Number(c?.chunkRev || 0) === targetRev);
      return { docs, maxDocRev, valid: check.valid, matchesTargetRev };
    });

    rankedGroups.sort((a, b) => {
      if (a.matchesTargetRev !== b.matchesTargetRev) return a.matchesTargetRev ? -1 : 1;
      if (a.valid !== b.valid) return a.valid ? -1 : 1;
      return b.maxDocRev - a.maxDocRev;
    });
    return rankedGroups[0] ? rankedGroups[0].docs : [];
  }

  function collectSupersededChunkDocIds(opts) {
    const {
      uid = '',
      activePrefix = '',
      newChunkCount = 0,
      prevPrefix = '',
      prevChunkCount = 0,
      discoveredChunkDocIds = []
    } = opts || {};
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return [];

    const activeIds = new Set(resolveActiveChunkDocIds({
      uid: cleanUid,
      chunkCount: newChunkCount,
      colChunkPrefix: activePrefix
    }));
    const protectedDocIds = new Set([`prof_${cleanUid}`, `prof_rucache_${cleanUid}`]);
    const candidates = new Set();

    const prevNorm = normalizeChunkPrefixForUid(cleanUid, prevPrefix);
    const defPrefix = `prof_col_${cleanUid}_`;
    const activeNorm = Number(newChunkCount || 0) > 0
      ? normalizeChunkPrefixForUid(cleanUid, activePrefix)
      : '';
    const prevCnt = Math.max(0, Math.floor(Number(prevChunkCount) || 0));

    for (let i = 0; i < prevCnt; i++) {
      candidates.add(`${prevNorm}${i}`);
      if (activeNorm && activeNorm !== defPrefix && activeNorm !== prevNorm) {
        candidates.add(`${defPrefix}${i}`);
      }
    }
    if (!newChunkCount && prevNorm !== defPrefix) {
      for (let i = 0; i < Math.max(prevCnt, 1); i++) {
        candidates.add(`${defPrefix}${i}`);
      }
    }
    for (const rawId of (Array.isArray(discoveredChunkDocIds) ? discoveredChunkDocIds : [])) {
      const id = rawId != null ? String(rawId).trim() : '';
      if (!id || !id.startsWith(defPrefix)) continue;
      candidates.add(id);
    }

    const out = [];
    for (const id of candidates) {
      if (!id || activeIds.has(id) || protectedDocIds.has(id)) continue;
      out.push(id);
    }
    return out;
  }

  // --- B10: Хранение пользовательских base64-обложек, аватаров и постеров в Firebase Storage ---
  const STORAGE_RASTER_DATA_URL_RE = /^data:image\/(jpeg|jpg|png|webp|gif|avif|bmp);base64,([A-Za-z0-9+/=\s]+)$/i;

  // Встроенное изображение такого размера требует отдельной загрузки в Storage.
  function pendingImageFields(it) {
    return ['poster', 'banner', 'badgeCharImg'].filter(k =>
      typeof it?.[k] === 'string' && it[k].length > 120000 && it[k].startsWith('data:'));
  }

  function isRasterBase64DataUrl(val, minLength = 256) {
    if (typeof val !== 'string') return false;
    const trimmed = val.trim();
    if (trimmed.length < Math.max(0, Number(minLength) || 0)) return false;
    if (/^data:image\/svg\+xml/i.test(trimmed)) return false;
    return STORAGE_RASTER_DATA_URL_RE.test(trimmed);
  }

  function parseBase64ImageDataUrl(dataUrl) {
    if (typeof dataUrl !== 'string') return null;
    const trimmed = dataUrl.trim();
    const m = trimmed.match(STORAGE_RASTER_DATA_URL_RE);
    if (!m) return null;
    const rawSubType = String(m[1] || 'jpeg').toLowerCase();
    const ext = rawSubType === 'jpeg' ? 'jpg' : rawSubType;
    const mimeType = `image/${rawSubType === 'jpg' ? 'jpeg' : rawSubType}`;
    const base64Body = String(m[2] || '').replace(/\s+/g, '');
    if (!base64Body) return null;
    const pad = base64Body.endsWith('==') ? 2 : (base64Body.endsWith('=') ? 1 : 0);
    const estimatedBytes = Math.max(0, Math.floor((base64Body.length * 3) / 4) - pad);
    return { mimeType, ext, base64Body, estimatedBytes };
  }

  function computeMediaFingerprintHex(rawStr) {
    return fingerprintHex(rawStr, true);
  }

  function fingerprintHex(rawStr, sampleLarge = false) {
    const s = String(rawStr || '');
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b1;
    const step = sampleLarge && s.length > 65536 ? Math.max(1, Math.floor(s.length / 8192)) : 1;
    for (let i = 0; i < s.length; i += step) {
      const ch = s.charCodeAt(i);
      h1 ^= ch;
      h1 = Math.imul(h1, 16777619);
      h2 = Math.imul(h2 ^ (ch + i), 2246822507);
    }
    h1 ^= s.length;
    h2 ^= s.length;
    return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0') + '_' + s.length.toString(36);
  }

  function buildFirebaseStorageMediaPath(opts) {
    const {
      uid = '',
      kind = 'poster',
      itemId = '',
      ext = 'jpg',
      fingerprint = ''
    } = opts || {};
    const cleanUid = String(uid || '').replace(/[^a-zA-Z0-9_.:-]/g, '');
    if (!cleanUid) return '';
    const cleanExt = String(ext || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const cleanFp = String(fingerprint || '').replace(/[^a-zA-Z0-9_-]/g, '') || 'img';
    const cleanKind = String(kind || 'poster').toLowerCase();
    if (cleanKind === 'profile_cover') {
      return `users/${cleanUid}/profile/cover_${cleanFp}.${cleanExt}`;
    }
    if (cleanKind === 'profile_avatar') {
      return `users/${cleanUid}/profile/avatar_${cleanFp}.${cleanExt}`;
    }
    const folder = cleanKind === 'banner'
      ? 'banners'
      : (cleanKind === 'badge' ? 'badges' : 'posters');
    const safeItemId = String(itemId || 'item').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'item';
    return `users/${cleanUid}/${folder}/${safeItemId}_${cleanFp}.${cleanExt}`;
  }

  function buildFirebaseStorageDownloadUrl(bucket, objectPath, downloadToken = '') {
    const cleanBucket = String(bucket || '').trim();
    const cleanPath = String(objectPath || '').replace(/^\/+/, '');
    if (!cleanBucket || !cleanPath) return '';
    const base = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(cleanBucket)}/o/${encodeURIComponent(cleanPath)}?alt=media`;
    const cleanToken = String(downloadToken || '').trim();
    return cleanToken ? `${base}&token=${encodeURIComponent(cleanToken)}` : base;
  }

  function extractFirebaseStorageObjectPath(rawUrl, expectedBucket = '') {
    if (typeof rawUrl !== 'string') return null;
    const s = rawUrl.trim();
    if (!s) return null;
    if (s.startsWith('gs://')) {
      const mGs = s.match(/^gs:\/\/([^/]+)\/(.+)$/i);
      if (!mGs) return null;
      const bucket = String(mGs[1] || '').trim();
      const path = String(mGs[2] || '').replace(/^\/+/, '');
      if (!bucket || !path) return null;
      if (expectedBucket && bucket !== expectedBucket) return null;
      return { bucket, path };
    }
    const mHttp = s.match(/^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/([^/]+)\/o\/([^?#]+)/i);
    if (!mHttp) return null;
    try {
      const bucket = decodeURIComponent(mHttp[1] || '').trim();
      const path = decodeURIComponent(mHttp[2] || '').replace(/^\/+/, '');
      if (!bucket || !path) return null;
      if (expectedBucket && bucket !== expectedBucket) return null;
      return { bucket, path };
    } catch (e) {
      return null;
    }
  }

  function collectOwnedFirebaseStoragePaths(itemsList, profObj, uid, expectedBucket = '') {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return [];
    const ownerPrefix = `users/${cleanUid}/`;
    const paths = new Set();
    const addIfOwned = url => {
      const info = extractFirebaseStorageObjectPath(url, expectedBucket);
      if (info && info.path.startsWith(ownerPrefix)) {
        paths.add(info.path);
      }
    };
    if (profObj && typeof profObj === 'object') {
      addIfOwned(profObj.avatar);
      addIfOwned(profObj.cover);
      if (profObj.nowWatching && typeof profObj.nowWatching === 'object') {
        addIfOwned(profObj.nowWatching.poster);
      }
    }
    for (const it of (Array.isArray(itemsList) ? itemsList : [])) {
      if (!it || typeof it !== 'object') continue;
      addIfOwned(it.poster);
      addIfOwned(it.banner);
      addIfOwned(it.badgeCharImg);
      if (Array.isArray(it.posterFallbacks)) {
        it.posterFallbacks.forEach(addIfOwned);
      }
    }
    return [...paths];
  }

  function collectSupersededStorageUrls(prevUrls, activeUrls, uid, expectedBucket = '') {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return [];
    const ownerPrefix = `users/${cleanUid}/`;
    const activePaths = new Set();
    for (const u of (Array.isArray(activeUrls) ? activeUrls : [])) {
      const info = extractFirebaseStorageObjectPath(u, expectedBucket);
      if (info && info.path.startsWith(ownerPrefix)) activePaths.add(info.path);
    }
    const superseded = [];
    const seenPaths = new Set();
    for (const u of (Array.isArray(prevUrls) ? prevUrls : [])) {
      const info = extractFirebaseStorageObjectPath(u, expectedBucket);
      if (!info || !info.path.startsWith(ownerPrefix)) continue;
      if (activePaths.has(info.path) || seenPaths.has(info.path)) continue;
      seenPaths.add(info.path);
      superseded.push(u);
    }
    return superseded;
  }

  function decodeBase64BodyToUint8Array(base64Body) {
    const clean = String(base64Body || '').replace(/\s+/g, '');
    if (typeof atob === 'function') {
      const bin = atob(clean);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) & 0xff;
      return bytes;
    }
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(clean, 'base64'));
    throw new Error('Base64 decoder unavailable');
  }

  function extractStorageDownloadUrlFromMeta(meta, fallbackBucket, fallbackPath) {
    const rawTokens = String(meta?.downloadTokens || meta?.metadata?.firebaseStorageDownloadTokens || '').trim();
    const firstToken = rawTokens ? rawTokens.split(',')[0].trim() : '';
    return buildFirebaseStorageDownloadUrl(meta?.bucket || fallbackBucket, meta?.name || fallbackPath, firstToken);
  }

  function collectBase64MediaUploadTasks(itemsList, minLength = 256) {
    const tasks = [];
    for (const it of (Array.isArray(itemsList) ? itemsList : [])) {
      if (!it || typeof it !== 'object' || it.id == null) continue;
      if (isRasterBase64DataUrl(it.poster, minLength)) tasks.push({ item: it, field: 'poster', kind: 'poster', raw: it.poster });
      if (isRasterBase64DataUrl(it.banner, minLength)) tasks.push({ item: it, field: 'banner', kind: 'banner', raw: it.banner });
      if (isRasterBase64DataUrl(it.badgeCharImg, minLength)) tasks.push({ item: it, field: 'badgeCharImg', kind: 'badge', raw: it.badgeCharImg });
    }
    return tasks;
  }

  /**
   * @param {any} task
   * @param {string} uploadedUrl
   * @param {Map<string, any> | null} [liveById]
   * @param {number} [minLength]
   */
  function applyUploadedMediaUrlToItems(task, uploadedUrl, liveById = null, minLength = 256) {
    if (!task || !task.item || !uploadedUrl) return;
    const { item, field, raw } = task;
    const cleanFallbacks = target => {
      if (field === 'poster' && Array.isArray(target.posterFallbacks)) {
        target.posterFallbacks = target.posterFallbacks.filter(u => !isRasterBase64DataUrl(u, minLength));
      }
    };
    if (item[field] === raw) {
      item[field] = uploadedUrl;
      cleanFallbacks(item);
    }
    const liveIt = liveById && typeof liveById.get === 'function' ? liveById.get(String(item.id)) : null;
    if (liveIt && liveIt !== item && liveIt[field] === raw) {
      liveIt[field] = uploadedUrl;
      cleanFallbacks(liveIt);
    }
  }

  function collectItemsWithRasterBase64Media(itemsList, minLength = 256) {
    return (Array.isArray(itemsList) ? itemsList : []).filter(it => it && (
      isRasterBase64DataUrl(it.poster, minLength)
      || isRasterBase64DataUrl(it.banner, minLength)
      || isRasterBase64DataUrl(it.badgeCharImg, minLength)
    ));
  }

  function shouldRetryChunkLoadFromServer(opts) {
    const {
      valid = false,
      anyFromCache = false,
      usedPrefetched = false,
      revMismatch = false,
      isOnline = true,
      alreadyRetried = false
    } = opts || {};
    if (!isOnline || alreadyRetried) return { shouldRetry: false, delayMs: 0 };
    if (valid && !anyFromCache) return { shouldRetry: false, delayMs: 0 };
    if (usedPrefetched || anyFromCache) {
      return { shouldRetry: true, delayMs: 0 };
    }
    if (revMismatch) {
      return { shouldRetry: true, delayMs: 450 };
    }
    if (!valid) {
      return { shouldRetry: true, delayMs: 250 };
    }
    return { shouldRetry: false, delayMs: 0 };
  }

  function shouldReuseActiveCloudSession(opts) {
    const {
      activeUid = '',
      activatingUid = '',
      incomingUid = '',
      hasListener = false
    } = opts || {};
    const inc = String(incomingUid || '').trim();
    if (!inc) return false;
    const act = String(activeUid || '').trim();
    const inFlight = String(activatingUid || '').trim();
    if (act !== inc) return false;
    return Boolean(hasListener || inFlight === inc);
  }

  function extractProfileDocFromCloudDocs(docsList, uid) {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid || !Array.isArray(docsList) || !docsList.length) return null;
    const targetId = 'prof_' + cleanUid;
    let fallbackProfileDoc = null;
    for (const d of docsList) {
      if (!d) continue;
      const id = String(d.id || '');
      const raw = typeof d.data === 'function' ? d.data() : d;
      if (!raw || typeof raw !== 'object') continue;
      if (raw.isColChunk || id.startsWith(`prof_col_${cleanUid}_`) || id === 'prof_rucache_' + cleanUid) continue;
      if (id === targetId) return raw;
      if (!fallbackProfileDoc && (raw.isProfile || raw.kind === 'profile') && (!raw.userId || String(raw.userId) === cleanUid)) {
        fallbackProfileDoc = raw;
      }
    }
    return fallbackProfileDoc;
  }

  // --- Умный трекер прогресса серий / глав ---
  function isTrackableProgressItem(item) {
    if (!item || typeof item !== 'object') return false;
    const catName = String(item.category || '').trim();
    if (catName === 'Фильм') return false;
    if (catName === 'Манга' || catName === 'Ранобэ' || catName === 'Сериал') return true;
    if (catName === 'Аниме') {
      const fmt = String(item.format || '').trim().toUpperCase();
      if (fmt === 'MOVIE') return false;
      const epsVal = Number(item.eps) || 0;
      const durVal = Number(item.dur) || 0;
      if (epsVal === 1 && durVal >= 50 && fmt !== 'TV' && !item.ongoing) return false;
      return true;
    }
    return false;
  }

  function getProgressUnit(item) {
    if (item?.subKind === 'Комикс') return 'вып.';
    const catName = String(item?.category || '').trim();
    return (catName === 'Манга' || catName === 'Ранобэ') ? 'гл.' : 'эп.';
  }

  function isProgressLocked(item) {
    if (!item || typeof item !== 'object') return false;
    return item.status === 'Просмотрено/Прочитано';
  }

  function clampWatchedEps(val, totalEps) {
    const clean = Math.max(0, Math.floor(Number(val) || 0));
    const maxTotal = Math.max(0, Math.floor(Number(totalEps) || 0));
    if (maxTotal > 0) return Math.min(clean, maxTotal);
    return Math.min(clean, 99999);
  }

  function normalizeItemProgress(item) {
    return applyStatusProgressTransition(item, item?.status);
  }

  // Дату без времени храним в местном полдне. Не достраиваем месяц или день
  // и не разрешаем Date переносить несуществующие дни на следующий месяц.
  function parseCollectionDate(value) {
    const s = String(value ?? '').trim();
    if (/^\d{10,13}$/.test(s)) {
      const ms = Number(value) * (s.length === 10 ? 1000 : 1);
      return ms > 0 && Number.isFinite(new Date(ms).getTime()) ? ms : 0;
    }
    const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})([T ]\d{2}:\d{2}.*)?$/);
    const ru = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/);
    if (!iso && !ru) return 0;
    const year = Number(iso ? iso[1] : ru?.[3]);
    const month = Number(iso ? iso[2] : ru?.[2]);
    const day = Number(iso ? iso[3] : ru?.[1]);
    const date = new Date(year, month - 1, day, 12);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return 0;
    const ts = iso?.[4] ? Date.parse(s) : date.getTime();
    return ts > 0 ? ts : 0;
  }

  function formatCollectionDateInput(value) {
    const ms = parseCollectionDate(value);
    if (!ms) return '';
    const date = new Date(ms);
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  }

  // В старых копиях сердечко заменяло статус. Читаем одинаково из браузера и JSON.
  function readLegacyFavoriteStatus(item, statuses) {
    if (!item.prevSt || item.prevSt === 'Любимое') return 'Просмотрено/Прочитано';
    return statuses.includes(item.prevSt) ? item.prevSt : '';
  }

  // Применяется по явному действию пользователя. Загрузка коллекции не меняет историю.
  function applyCollectionStatus(item, newStatus, {
    previousStatus = item?.status, nowMs = Date.now(), dateUnknown = false,
    progressEdited = false, repeatsEdited = false
  } = {}) {
    if (!item || typeof item !== 'object') return;
    const done = 'Просмотрено/Прочитано';
    const repeat = 'Пересматриваю';
    const oldProgress = Number(item.watchedEps) || 0;
    if (newStatus === done && previousStatus !== done) {
      if (!dateUnknown && !item.completedAt) item.completedAt = nowMs;
      else if (!dateUnknown && previousStatus === repeat) {
        // У пересмотра свой момент завершения. Дата первого просмотра остаётся в истории.
        item.lastCompletedAt = nowMs;
      }
      if (previousStatus === repeat && !repeatsEdited) {
        const count = Math.max(0, Math.floor(Number(item.rewatchCount) || 0));
        if (count < 100) item.rewatchCount = count + 1;
      }
    } else if (newStatus === repeat && previousStatus === done && !progressEdited && isTrackableProgressItem(item)) {
      item.watchedEps = 0;
    } else if (newStatus !== done && newStatus !== repeat && (previousStatus !== newStatus || newStatus === 'В планах')) {
      item.completedAt = 0;
      delete item.lastCompletedAt;
    }
    item.status = newStatus;
    applyStatusProgressTransition(item, newStatus);
    if (oldProgress !== item.watchedEps || progressEdited) item.progressUpdatedAt = nowMs;
  }

  function applyStatusProgressTransition(item, newStatus) {
    if (!item || typeof item !== 'object') return 0;
    const total = Math.max(0, Math.floor(Number(item.eps) || 0));
    let next = clampWatchedEps(item.watchedEps, total);
    if (newStatus === 'Просмотрено/Прочитано' && total > 0) {
      next = total;
    }
    item.watchedEps = next;
    return next;
  }

  function setWatchedEps(item, nextValue) {
    if (!item || typeof item !== 'object') return { changed: false, locked: false, value: 0, reachedTotal: false };
    if (isProgressLocked(item)) {
      const cur = normalizeItemProgress(item);
      return { changed: false, locked: true, value: cur, reachedTotal: false };
    }
    const total = Math.max(0, Math.floor(Number(item.eps) || 0));
    const prev = clampWatchedEps(item.watchedEps, total);
    const next = clampWatchedEps(nextValue, total);
    item.watchedEps = next;
    if (next !== prev) item.progressUpdatedAt = Date.now();
    return {
      changed: next !== prev,
      locked: false,
      value: next,
      reachedTotal: total > 0 && next >= total && prev < total
    };
  }

  function stepWatchedEps(item, delta) {
    if (!item || typeof item !== 'object') return { changed: false, locked: false, value: 0, reachedTotal: false };
    const prev = Math.max(0, Math.floor(Number(item.watchedEps) || 0));
    return setWatchedEps(item, prev + (Number(delta) || 0));
  }

  // Безопасный расчёт быстрого шага прогресса прямо с карточки (защита от случайного двойного тапа и выход за границы)
  function computeCardProgressAction(item, delta, nowMs = Date.now(), lastTapMs = 0, cooldownMs = 320) {
    const step = Math.trunc(Number(delta) || 0);
    if (!item || typeof item !== 'object' || step === 0) {
      return {
        allowed: false,
        throttled: false,
        locked: false,
        changed: false,
        prev: 0,
        next: 0,
        total: 0,
        pct: 0,
        reachedTotal: false,
        canComplete: false
      };
    }
    const locked = isProgressLocked(item);
    const total = Math.max(0, Math.floor(Number(item.eps) || 0));
    const prev = clampWatchedEps(item.watchedEps, total);
    const pctPrev = total > 0 ? Math.min(100, Math.max(0, Math.round((Math.min(prev, total) / total) * 100))) : 0;

    if (locked) {
      return {
        allowed: false,
        throttled: false,
        locked: true,
        changed: false,
        prev,
        next: prev,
        total,
        pct: pctPrev,
        reachedTotal: false,
        canComplete: false
      };
    }

    const cd = Math.max(0, Number(cooldownMs) || 0);
    const now = Number(nowMs) || 0;
    const prevTap = Number(lastTapMs) || 0;
    if (cd > 0 && prevTap > 0 && now >= prevTap && (now - prevTap) < cd) {
      return {
        allowed: false,
        throttled: true,
        locked: false,
        changed: false,
        prev,
        next: prev,
        total,
        pct: pctPrev,
        reachedTotal: false,
        canComplete: total > 0 && prev >= total
      };
    }

    const next = clampWatchedEps(prev + step, total);
    const changed = next !== prev;
    const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((Math.min(next, total) / total) * 100))) : 0;
    const reachedTotal = total > 0 && next >= total && prev < total;
    const canComplete = total > 0 && next >= total;

    return {
      allowed: changed,
      throttled: false,
      locked: false,
      changed,
      prev,
      next,
      total,
      pct,
      reachedTotal,
      canComplete
    };
  }

  // Перевод тайтла в «Просмотрено/Прочитано» с сохранением снимка для мгновенной отмены (Undo)
  function completeItemFromProgress(item, nowMs = Date.now()) {
    if (!item || typeof item !== 'object') {
      return { changed: false, snapshot: null };
    }
    const prevStatus = item.status || 'В планах';
    const prevRewatchCount = item.rewatchCount;
    const prevCompletedAt = item.completedAt || null;
    const prevWatchedEps = Math.max(0, Math.floor(Number(item.watchedEps) || 0));
    const snapshot = { prevStatus, prevCompletedAt, prevWatchedEps, prevRewatchCount, prevLastCompletedAt: item.lastCompletedAt };
    snapshot.prevProgressUpdatedAt = item.progressUpdatedAt;
    if (prevStatus === 'Просмотрено/Прочитано') return { changed: false, snapshot };
    applyCollectionStatus(item, 'Просмотрено/Прочитано', { nowMs: Number(nowMs) || Date.now() });
    return { changed: true, snapshot };
  }

  function restoreItemProgressSnapshot(item, snapshot) {
    if (!item || typeof item !== 'object' || !snapshot || typeof snapshot !== 'object') return false;
    if (typeof snapshot.prevStatus === 'string') item.status = snapshot.prevStatus;
    if ('prevRewatchCount' in snapshot) {
      if (snapshot.prevRewatchCount == null) delete item.rewatchCount;
      else item.rewatchCount = snapshot.prevRewatchCount;
    }
    if ('prevLastCompletedAt' in snapshot) {
      if (snapshot.prevLastCompletedAt) item.lastCompletedAt = snapshot.prevLastCompletedAt;
      else delete item.lastCompletedAt;
    }
    if ('prevCompletedAt' in snapshot) {
      if (snapshot.prevCompletedAt) item.completedAt = snapshot.prevCompletedAt;
      else delete item.completedAt;
    }
    if (typeof snapshot.prevWatchedEps === 'number') {
      item.watchedEps = Math.max(0, Math.floor(snapshot.prevWatchedEps));
      if (snapshot.prevProgressUpdatedAt) item.progressUpdatedAt = snapshot.prevProgressUpdatedAt;
      else delete item.progressUpdatedAt;
    }
    return true;
  }

  // Сбор активных фильтров «Моей коллекции» для чипов, счётчика на «Дополнительно» и быстрого сброса (Идея №4)
  function collectCollectionActiveFilters(state) {
    const s = state && typeof state === 'object' ? state : {};
    const filters = [];
    const q = String(s.searchQuery || '').trim();
    const cat = String(s.cat || 'Всё').trim() || 'Всё';
    const kind = String(s.kind || 'Все').trim() || 'Все';
    const animeSubKind = String(s.animeSubKind || 'Все').trim() || 'Все';
    const videoSubKind = String(s.videoSubKind || 'Все').trim() || 'Все';
    const status = String(s.status || 'Все').trim() || 'Все';
    const tagValue = String(s.tagValue || 'Все').trim() || 'Все';
    const tagLabel = String(s.tagLabel || tagValue).trim();
    const listValue = String(s.listValue || 'Все').trim() || 'Все';
    const listLabel = String(s.listLabel || listValue).trim();
    const ongOnly = Boolean(s.ongOnly);
    const finOnly = Boolean(s.finOnly);
    const progFilter = String(s.progFilter || 'all').trim();
    const xf = s.xf && typeof s.xf === 'object' && s.xf.v ? s.xf : null;

    if (q) filters.push({ key: 'search', label: `🔍 «${q}»` });
    if (cat !== 'Всё' && cat !== 'Все') {
      const catDisplay = cat === 'Кино и сериалы' ? 'Фильмы и сериалы' : cat;
      filters.push({ key: 'cat', label: `Категория: ${catDisplay}` });
    }
    if (cat === 'Манга' && kind !== 'Все') {
      filters.push({ key: 'kind', label: `Вид: ${kind}` });
    }
    if (cat === 'Аниме' && animeSubKind !== 'Все') {
      filters.push({ key: 'animeSubKind', label: `Вид: ${animeSubKind === 'Сериал' ? 'Аниме-сериалы' : animeSubKind === 'Фильм' ? 'Аниме-фильмы' : animeSubKind}` });
    }
    if (cat === 'Кино и сериалы' && videoSubKind !== 'Все') {
      filters.push({ key: 'videoSubKind', label: `Вид: ${videoSubKind === 'Фильм' ? 'Фильмы' : videoSubKind === 'Сериал' ? 'Сериалы' : videoSubKind}` });
    }
    if (status !== 'Все') {
      const stLabel = getStatusLabelForCategory(status, cat);
      filters.push({ key: 'status', label: stLabel });
    }
    if (ongOnly) filters.push({ key: 'ongOnly', label: 'Онгоинг' });
    if (finOnly) filters.push({ key: 'finOnly', label: 'Завершено' });
    if (progFilter === 'in_progress') filters.push({ key: 'progFilter', label: '▶ В процессе' });
    else if (progFilter === 'unfinished') filters.push({ key: 'progFilter', label: '⏳ Недосмотрено' });
    for (const genre of s.genres || []) {
      filters.push({ key: 'tag', genre: genre.key, label: (genre.mode === 1 ? '✓ ' : '− ') + genre.name });
    }
    if (tagValue !== 'Все') {
      filters.push({ key: 'tag', label: `Жанр: ${tagLabel}` });
    }
    if (listValue !== 'Все') {
      filters.push({ key: 'list', label: listLabel });
    }
    if (xf) {
      const prefix = { author: 'Автор', studio: 'Студия', source: 'Источник' }[xf.k] || 'Фильтр';
      filters.push({ key: 'xf', label: `${prefix}: ${xf.v}` });
    }

    let moreCount = 0;
    if (ongOnly || finOnly) moreCount++;
    if (tagValue !== 'Все') moreCount++;
    moreCount += s.genres?.length || 0;
    if (listValue !== 'Все') moreCount++;

    return {
      filters,
      moreCount,
      totalCount: filters.length,
      hasAny: filters.length > 0,
      showResetAll: filters.length >= 2
    };
  }

  // Ограниченная ступенчатая задержка появления карточек (плавная волна без тормозов на больших списках)
  function computeCardStaggerDelayMs(index, stepMs = 18, maxIndex = 12) {
    const rawIdx = Math.floor(Number(index));
    if (!Number.isFinite(rawIdx) || rawIdx <= 0) return 0;
    const step = Math.max(0, Number(stepMs) || 0);
    const cap = Math.max(0, Math.floor(Number(maxIndex) || 0));
    return Math.min(rawIdx, cap) * step;
  }


  // --- Защита от серверного бага Shikimori GraphQL (манга с Сёдзё-ай/Юри приходит с единственным жанром Yaoi id=65) ---
  function isShikimoriSuspiciousYaoiOnlyGenres(genres, isAnime = false) {
    if (isAnime || !Array.isArray(genres) || genres.length !== 1) return false;
    const g = genres[0];
    if (!g || typeof g !== 'object') return false;
    const idStr = String(g.id ?? '').trim();
    const nameLower = String(g.name || '').trim().toLowerCase();
    const ruLower = String(g.russian || '').trim().toLowerCase();
    return idStr === '65' || nameLower === 'yaoi' || ruLower === 'яой';
  }

  function sanitizeSuspiciousShikiTags(existingTags, trustedTags) {
    const trusted = (Array.isArray(trustedTags) ? trustedTags : [])
      .map(s => String(s || '').trim())
      .filter(Boolean);
    if (!trusted.length) return Array.isArray(existingTags) ? existingTags.slice() : [];
    const seen = new Set();
    const out = [];
    for (const t of trusted) {
      const k = t.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(t);
      }
    }
    return out;
  }

  // --- Кросс-матчинг японского аниме из TMDB (Фильмы/Сериалы) с категорией «Аниме» для исключения дубликатов ---
  function extractCjkCore(str) {
    if (!str) return '';
    const matches = String(str).match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g);
    return matches ? matches.join('') : '';
  }

  function isTmdbJapaneseAnime(item) {
    if (!item || typeof item !== 'object') return false;
    if (item.isTmdbAnime === true) return true;
    const cat = String(item.category || '');
    if (cat !== 'Фильм' && cat !== 'Сериал' && cat !== 'Мультфильм') return false;
    const genreIds = Array.isArray(item.tmdbGenreIds) ? item.tmdbGenreIds.map(Number) : [];
    const tagsLower = (Array.isArray(item.tags) ? item.tags : []).map(t => String(t || '').toLowerCase());
    const hasAnim = genreIds.includes(16) || tagsLower.includes('мультфильм') || tagsLower.includes('animation') || tagsLower.includes('аниме');
    if (!hasAnim) return false;
    const lang = String(item.origLang || item.originalLanguage || '').toLowerCase().trim();
    const countries = Array.isArray(item.originCountry) ? item.originCountry.map(c => String(c || '').toUpperCase()).filter(Boolean) : [];
    const countriesStr = String(item.countries || '');
    if (lang === 'ja' || countries.includes('JP') || /япони|japan/i.test(countriesStr)) return true;
    // Если язык или страна явно указаны и это НЕ Япония (например, Китай/Корея/США) — не путаем с японским аниме
    if (lang && lang !== 'ja') return false;
    if (countries.length > 0 && !countries.includes('JP')) return false;
    if (countriesStr && /китай|china|коре|korea|сша|usa|росси|франц|великобрит/i.test(countriesStr)) return false;
    const origTitle = String(item.orig || item.titleOrig || '');
    // Хирагана/катакана — гарантированно японский; чистые иероглифы (напр. 呪術廻戦, 銀魂) при наличии жанра «Мультфильм» и без чужой страны — тоже аниме
    if (/[\u3040-\u30ff]/.test(origTitle)) return true;
    if (!/[\uac00-\ud7af]/.test(origTitle) && /[\u4e00-\u9fff]{2,}/.test(origTitle)) return true;
    return false;
  }

  function areCategoriesCrossCompatibleForTmdbAnime(a, b) {
    if (!a || !b) return false;
    const catA = String(a.category || '');
    const catB = String(b.category || '');
    const pairCheck = (animeItem, kinoItem) => {
      if (String(animeItem.category || '') !== 'Аниме') return false;
      const kCat = String(kinoItem.category || '');
      if (kCat !== 'Фильм' && kCat !== 'Сериал' && kCat !== 'Мультфильм') return false;
      if (!isTmdbJapaneseAnime(kinoItem)) return false;
      const aFmt = inferNormalizedFormat(animeItem);
      const isAnimeMovie = aFmt === 'MOVIE';
      if (kCat === 'Фильм' && aFmt && !isAnimeMovie && (Number(animeItem.eps) || 0) > 2) return false;
      if (kCat === 'Сериал' && isAnimeMovie) return false;
      return true;
    };
    return pairCheck(a, b) || pairCheck(b, a);
  }

  // --- Компактный трекер сезонов и серий (статистика хранит и считает только суммарные watchedEps) ---
  function normalizeSeasonsMeta(seasonsMeta, totalEps = 0, seasonsCount = 0) {
    if (Array.isArray(seasonsMeta) && seasonsMeta.length) {
      const byNum = new Map();
      for (const s of seasonsMeta) {
        if (!s || typeof s !== 'object') continue;
        const n = Math.floor(Number(s.n ?? s.season_number ?? s.season) || 0);
        const eps = Math.floor(Number(s.eps ?? s.episode_count ?? s.episodes) || 0);
        if (n > 0 && eps > 0) {
          byNum.set(n, { n, eps });
        }
      }
      const list = [...byNum.values()].sort((a, b) => a.n - b.n);
      if (list.length) return list;
    }
    const sc = Math.floor(Number(seasonsCount) || 0);
    const tot = Math.floor(Number(totalEps) || 0);
    if (sc > 1 && tot >= sc) {
      const base = Math.floor(tot / sc);
      let rem = tot - base * sc;
      const out = [];
      for (let idx = 1; idx <= sc; idx++) {
        const extra = rem > 0 ? 1 : 0;
        if (rem > 0) rem--;
        out.push({ n: idx, eps: base + extra });
      }
      return out;
    }
    return [];
  }

  function watchedEpsToSeasonEp(watchedEps, seasonsMeta) {
    const list = normalizeSeasonsMeta(seasonsMeta);
    const total = list.reduce((sum, s) => sum + s.eps, 0);
    const w = Math.max(0, Math.floor(Number(watchedEps) || 0));
    if (!list.length) {
      return { season: 1, ep: w, seasonTotal: 0, totalEps: 0, watchedEps: w };
    }
    if (w <= 0) {
      return { season: list[0].n, ep: 0, seasonTotal: list[0].eps, totalEps: total, watchedEps: 0 };
    }
    const clamped = Math.min(w, total);
    let acc = 0;
    for (const s of list) {
      if (clamped <= acc + s.eps) {
        return {
          season: s.n,
          ep: clamped - acc,
          seasonTotal: s.eps,
          totalEps: total,
          watchedEps: clamped
        };
      }
      acc += s.eps;
    }
    const last = list[list.length - 1];
    return { season: last.n, ep: last.eps, seasonTotal: last.eps, totalEps: total, watchedEps: total };
  }

  function seasonEpToWatchedEps(seasonNum, epInSeason, seasonsMeta) {
    const list = normalizeSeasonsMeta(seasonsMeta);
    if (!list.length) return Math.max(0, Math.floor(Number(epInSeason) || 0));
    const targetN = Math.floor(Number(seasonNum) || list[0].n);
    let offset = 0;
    let targetSeason = list[0];
    for (const s of list) {
      if (s.n === targetN) {
        targetSeason = s;
        break;
      }
      if (s.n < targetN) offset += s.eps;
    }
    const cleanEp = Math.max(0, Math.min(targetSeason.eps, Math.floor(Number(epInSeason) || 0)));
    return offset + cleanEp;
  }

  // --- Точная фильтрация авторов/режиссёров и их работ (исключаем второстепенные титры и неверные совпадения) ---
  function _normPersonNameTokens(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[.,/\\()[\]"'`«»\-–—:]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .filter(Boolean);
  }

  function isCreatorNameMatch(queryName, candidateNames) {
    const qToks = _normPersonNameTokens(queryName);
    if (!qToks.length) return false;
    const qFlat = qToks.join(' ');
    const qSorted = [...qToks].sort().join(' ');
    const cands = (Array.isArray(candidateNames) ? candidateNames : [candidateNames]).filter(Boolean);
    for (const cand of cands) {
      const cToks = _normPersonNameTokens(cand);
      if (!cToks.length) continue;
      const cFlat = cToks.join(' ');
      if (cFlat === qFlat) return true;
      if (cToks.length === qToks.length && [...cToks].sort().join(' ') === qSorted) return true;
      if (qToks.length >= 2 && cToks.length >= 2) {
        const shorter = qToks.length <= cToks.length ? qToks : cToks;
        const longerSet = new Set(qToks.length <= cToks.length ? cToks : qToks);
        if (shorter.every(t => longerSet.has(t))) return true;
      }
    }
    return false;
  }

  // Уровень значимости роли создателя:
  // 3 — автор оригинала / сюжет (высший приоритет), 2 — главный режиссёр / художник манги / сценарист,
  // 1 — прочая неуточнённая роль, 0 — техническая/эпизодическая роль (раскадровка, реж. эпизодов, звукорежиссёр, озвучка и т.д.)
  function getCreatorRoleTier(roleStr, isAnime = false) {
    const raw = String(roleStr || '').trim();
    if (!raw) return 1;
    // Убираем пояснения в скобках вроде "(eps 1-12)" или "(chs 52-81)" для проверки основной роли
    const r = raw.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().replace(/ё/g, 'е');
    if (!r) return 1;

    // 1. Сначала проверяем явные авторские/создательские роли (высший приоритет — Tier 3)
    if (/(?:^|[^a-zа-я])(original creator|original story|original work|original concept|original manga|original novel|story\s*&\s*art|story and art|author|creator|автор оригинала|сюжет и иллюстрац[а-я]*|автор идеи|автор манги|автор ранобэ|создатель)(?=$|[^a-zа-я])/i.test(r)) {
      return 3;
    }
    if (r === 'story' || r === 'сюжет' || r === 'автор' || r === 'mangaka' || r === 'мангака') {
      return 3;
    }

    // 2. Явно отсекаем технические, эпизодические и актёрские/озвучивающие роли (Tier 0)
    if (/(?:episode director|assistant director|art director|sound director|audio director|animation director|chief animation director|cg director|3d director|cgi director|photography director|director of photography|unit director|action director|mechanical director|color director|casting director|voice director|music director|technical director|storyboard|key animation|in-between|2nd key|character design|prop design|mecha design|color design|background art|theme song|insert song|opening|ending|special thanks|guest|planning|producer|executive producer|voice|actor|actress|cast|seiyuu|music|composer|editing|editor|раскадровк|режиссер эпизод|помощник режиссер|ассистент режиссер|звукорежиссер|художник-постановщик|режиссер анимац|главный режиссер анимац|оператор|дизайн персонаж|ключевая анимац|промежуточная анимац|продюсер|композитор|музык|монтаж|исполнен|песн|озвуч|сэйю|актер|актрис|благодарност|планирован|супервайзер|supervisor)/i.test(r)) {
      return 0;
    }

    // 3. Главный режиссёр, художник манги, сценарист, шоураннер (Tier 2)
    if (/(?:^|[^a-zа-я])(chief director|series director|supervising director|general director|director|showrunner|series composition|screenplay|writer|art|illustration|illustrator|режиссер|главный режиссер|постановщик|шоураннер|компоновка серий|сценарий|сценарист|рисовка|иллюстрац[а-я]*|художник)(?=$|[^a-zа-я])/i.test(r)) {
      // В аниме слово "art" без "story & art" чаще относится к фоновой графике, а не автору
      if (isAnime && /^(art|художник|рисовка|иллюстрац[а-я]*)$/i.test(r)) return 0;
      return 2;
    }

    return 1;
  }

  function pickPrimaryAuthorsFromStaff(staffList, isAnime = false, maxCount = 2) {
    const list = Array.isArray(staffList) ? staffList : [];
    const byName = new Map();
    for (let idx = 0; idx < list.length; idx++) {
      const entry = list[idx];
      if (!entry) continue;
      const name = String(entry.name || '').trim();
      if (!name) continue;
      const tier = getCreatorRoleTier(entry.role, isAnime);
      const prev = byName.get(name);
      if (!prev || tier > prev.tier) {
        byName.set(name, { name, tier, idx: prev ? prev.idx : idx });
      }
    }
    const all = [...byName.values()];
    if (!all.length) return [];
    const primary = all.filter(x => x.tier >= 2);
    const pool = primary.length ? primary : all.filter(x => x.tier >= 1);
    const finalPool = pool.length ? pool : all;
    finalPool.sort((a, b) => (b.tier - a.tier) || (a.idx - b.idx));
    return finalPool.slice(0, Math.max(1, Number(maxCount) || 2)).map(x => x.name);
  }

  function filterAndDedupCreatorWorks(entries, opts = {}) {
    const list = Array.isArray(entries) ? entries : [];
    const limit = Math.max(1, Number(opts.limit) || 24);
    const byKey = new Map();

    for (let idx = 0; idx < list.length; idx++) {
      const e = list[idx];
      if (!e || !e.item) continue;
      const idKey = String(e.idKey || idx);
      const isAnimeItem = typeof e.isAnime === 'boolean' ? e.isAnime : (e.item.category === 'Аниме');
      const tier = typeof e.tier === 'number' ? e.tier : getCreatorRoleTier(e.role, isAnimeItem);
      const pop = Number(e.popularity) || Number(e.score) || 0;
      const prev = byKey.get(idKey);
      if (!prev) {
        byKey.set(idKey, { idKey, item: e.item, tier, pop, idx });
      } else {
        if (tier > prev.tier) prev.tier = tier;
        if (pop > prev.pop) prev.pop = pop;
      }
    }

    const deduped = [...byKey.values()];
    if (!deduped.length) return [];

    // Предпочитаем только работы, где человек — реальный автор/режиссёр/сценарист (tier >= 2).
    // Если таких работ нет вообще (например, кликнули по актёру/композитору), мягко показываем остальные.
    const primary = deduped.filter(x => x.tier >= 2);
    const pool = primary.length ? primary : deduped;
    pool.sort((a, b) => (b.tier - a.tier) || (b.pop - a.pop) || (a.idx - b.idx));
    return pool.slice(0, limit).map(x => x.item);
  }

  const MANGA_SUBKIND_SET = new Set(['Манга', 'Манхва', 'Маньхуа', 'Комикс', 'Додзинси']);

  // Корректная подпись формата/типа для карточек каталога, коллекции и страницы тайтла:
  // Манхва, Маньхуа, Комикс и Додзинси имеют приоритет над общим FORMAT_RU['MANGA'] («Манга»).
  function resolveDisplayFormatLabel(item, formatRuMap = null) {
    if (!item || typeof item !== 'object') return '';
    const sub = (item.subKind && MANGA_SUBKIND_SET.has(item.subKind))
      ? item.subKind
      : ((item.kind && MANGA_SUBKIND_SET.has(item.kind)) ? item.kind : '');
    if (item.category === 'Манга' && sub && sub !== 'Манга') {
      return sub;
    }
    if (isAnimatedTvSeries(item)) {
      return 'Мультсериал';
    }
    const fmt = String(item.format || '').trim();
    if (fmt === 'DOUJIN') return 'Додзинси';
    if (fmt && formatRuMap && formatRuMap[fmt]) {
      return formatRuMap[fmt];
    }
    if (item.category === 'Манга') return sub || 'Манга';
    return item.category || '';
  }

  // Режим возрастного фильтра: '' (по умолчанию) = показывать всё (вкл. 18+), 'no' = без 18+, 'only' = только 18+.
  function resolveAdultFilterFlag(ageMode) {
    const v = String(ageMode || '').trim().toLowerCase();
    if (v === 'only') return true;
    if (v === 'no') return false;
    return undefined;
  }

  function matchesAdultFilter(item, ageMode) {
    const v = String(ageMode || '').trim().toLowerCase();
    if (!v || v === 'all') return true;
    if (!item || typeof item !== 'object') return false;
    const rawGenres = Array.isArray(item.rawGenres) ? item.rawGenres : [];
    const tags = Array.isArray(item.tags) ? item.tags : [];
    const isAdultOrHentai = Boolean(
      item.isAdult ||
      rawGenres.includes('Hentai') ||
      tags.some(t => /хентай|hentai/i.test(String(t || '')))
    );
    if (v === 'no') return !isAdultOrHentai;
    if (v === 'only') return isAdultOrHentai;
    return true;
  }

  // Границы включительные. Для сериала сравнивается длительность одной серии.
  function matchesCatalogDimensions(item, group, length, country) {
    const video = ['Кино и сериалы', 'Фильм', 'Сериал'].includes(group);
    if (video && country) {
      const codes = Array.isArray(item.originCountry) ? item.originCountry : [item.originCountry];
      const known = codes.filter(Boolean).map(code => String(code).toUpperCase());
      if (known.length ? !known.includes(country) : item.tmdbFilteredCountry !== country) return false;
    }
    if (!length) return true;
    const bounds = video ? [100, 130, 150]
      : group === 'Аниме' ? [13, 26, 50]
      : group === 'Манга' ? [30, 100, 200] : null;
    if (!bounds) return true;
    const value = Number(video ? item.dur : item.eps);
    if (!Number.isFinite(value) || value <= 0) return video && item.tmdbFilteredLength === length;
    if (length === 's') return value <= bounds[0];
    if (length === 'm') return value <= bounds[1];
    if (length === 'l') return value >= bounds[2];
    return true;
  }

  // При пересмотре первый проход уже завершён, а watchedEps относится к текущему.
  function hasCompletedItem(item) {
    return item?.status === 'Просмотрено/Прочитано' || item?.status === 'Пересматриваю';
  }

  function computeMediaStats(itemsList) {
    const stats = {
      completedItems: 0, episodes: 0, chapters: 0, volumes: 0,
      totalChapters: 0, totalVolumes: 0,
      watchedMinutes: 0, rewatchMinutes: 0, rewatches: 0, lengthMinutes: 0,
      missingWatchTime: 0, missingLength: 0
    };
    const count = v => Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0;
    for (const item of itemsList) {
      if (!item) continue;
      const read = item.category === 'Манга' || item.category === 'Ранобэ';
      if (!read && !['Аниме', 'Сериал', 'Фильм', 'Мультфильм'].includes(item.category)) continue;
      const done = hasCompletedItem(item);
      if (done) stats.completedItems++;
      const repeats = count(item.rewatchCount);
      const passes = (done ? 1 : 0) + repeats;
      const movie = !read && !isTrackableProgressItem(item);
      const total = movie ? 1 : count(item.eps);
      const progress = movie ? 0 : clampWatchedEps(count(item.watchedEps), total);
      // Если итог известен, последняя серия завершённого тайтла уже вошла в полный проход.
      const current = item.status === 'Просмотрено/Прочитано' && total ? 0 : progress;
      const watched = passes * total + current;
      if (read) {
        stats.totalChapters += total;
        stats.totalVolumes += count(item.vols);
        stats.chapters += watched;
        stats.volumes += passes * count(item.vols);
        continue;
      }

      const minutes = count(item.dur);
      if (!movie) stats.episodes += watched;
      stats.rewatches += repeats;
      stats.watchedMinutes += watched * minutes;
      stats.rewatchMinutes += (repeats * total + (item.status === 'Пересматриваю' ? current : 0)) * minutes;
      stats.lengthMinutes += total * minutes;
      if (!total || !minutes) stats.missingLength++;
      if ((passes && !total) || (watched && !minutes)) stats.missingWatchTime++;
    }
    return stats;
  }

  // --- Расчёт времени просмотра/чтения (включая онгоинги: на момент последней вышедшей серии/главы + запланированный итог) ---
  function formatDurationMinsRu(totalMins) {
    const mins = Math.max(0, Math.round(Number(totalMins) || 0));
    if (mins <= 0) return '0 мин';
    if (mins < 60) return `${mins} мин`;
    const totalHours = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (totalHours < 48) {
      return remMins > 0 ? `${totalHours} ч ${remMins} мин` : `${totalHours} ч`;
    }
    const days = Math.floor(totalHours / 24);
    const remHours = totalHours % 24;
    return remHours > 0 ? `${days} дн ${remHours} ч` : `${days} дн`;
  }

  function formatOngoingDurationSummary(item, mediaMeta = null, includeWatched = true) {
    const it = item || {};
    const meta = /** @type {any} */ (mediaMeta || {});
    const cat = String(it.category || '');
    const fmt = String(it.format || meta.format || '').toUpperCase();
    const isRead = cat === 'Манга' || cat === 'Ранобэ' || fmt === 'MANGA' || fmt === 'NOVEL' || fmt === 'ONE_SHOT';
    const relStr = String(meta.status || it.releaseStatus || '').toLowerCase();
    const isOngoing = Boolean(
      it.ongoing ||
      relStr === 'releasing' ||
      relStr === 'ongoing' ||
      relStr === 'returning series' ||
      relStr === 'in production'
    );
    const watched = Math.max(0, Math.floor(Number(it.watchedEps) || 0));
    const showWatchedProgress = includeWatched && watched > 0 && it.status && it.status !== 'Просмотрено/Прочитано' && cat !== 'Фильм' && fmt !== 'MOVIE';

    if (isRead) {
      const airedCh = Math.max(0, Math.floor(Number(meta.releasedChapters || meta.chaptersAired || it.airedEps) || 0));
      const rawTotalCh = Math.max(0, Math.floor(Number(meta.chapters || it.eps) || 0));
      const vols = it.volsCleared ? 0 : Math.max(0, Math.floor(Number(it.vols || meta.volumes) || 0));
      const plannedCh = rawTotalCh > 0 ? rawTotalCh : 0;

      let airedCount = airedCh;
      let knownPlanned = 0;
      if (isOngoing) {
        if (airedCh > 0 && plannedCh > airedCh) {
          knownPlanned = plannedCh;
        } else if (airedCh === 0 && plannedCh > 0) {
          airedCount = plannedCh;
        }
      } else {
        airedCount = plannedCh || airedCh;
        knownPlanned = plannedCh;
      }

      const episodesLabel = isOngoing && airedCh > 0 && knownPlanned > airedCh
        ? `вышло ${airedCh} из ${knownPlanned} гл. · ${vols || '?'} т.`
        : `${airedCount || plannedCh || '?'} гл. · ${vols || '?'} т.`;

      return {
        isOngoing,
        isRead: true,
        airedCount,
        plannedCount: knownPlanned,
        airedMinutes: 0,
        plannedMinutes: 0,
        perUnitMin: 0,
        episodesLabel,
        durationLabel: '',
        shortBadge: ''
      };
    }

    // Фильмы / Сериалы / Аниме
    const metaDurVal = Math.max(0, Math.round(Number(meta.duration || meta.dur) || 0));
    const itemDurVal = Math.max(0, Math.round(Number(it.dur) || 0));
    const rawDur = metaDurVal > 0 ? metaDurVal : itemDurVal;
    const isMovieItem = cat === 'Фильм' || fmt === 'MOVIE' || String(it.tmdb || '').startsWith('movie/');
    const perUnitMin = rawDur;
    const nextEpNum = Number(meta.nextAiringEpisode?.episode) || 0;
    const airedFromMeta = Math.max(0, Math.floor(Number(meta.episodesAired) || (nextEpNum > 1 ? nextEpNum - 1 : 0)));
    const airedCount = airedFromMeta || Math.max(0, Math.floor(Number(it.airedEps) || 0));
    const metaTotalEps = Math.max(0, Math.floor(Number(meta.episodes) || 0));
    const itemTotalEps = Math.max(0, Math.floor(Number(it.eps) || 0));
    const seasons = Math.max(0, Math.floor(Number(meta.seasons || it.seasons) || 0));

    // Если Shikimori/TMDB прислал только вышедшие серии без общего плана (meta.episodes === 0), не принимаем airedCount за финал
    let plannedCount = metaTotalEps > 0
      ? metaTotalEps
      : (airedCount > 0 && itemTotalEps === airedCount && isOngoing ? 0 : itemTotalEps);
    if (plannedCount > 0 && airedCount > plannedCount) {
      plannedCount = 0;
    }

    if (!isOngoing) {
      const totalEps = isMovieItem ? 1 : (plannedCount || airedCount);
      const totalMins = isMovieItem
        ? perUnitMin
        : (totalEps > 0 ? totalEps * perUnitMin : perUnitMin);
      let base = 'Не указано';
      if (rawDur > 0) {
        if (!isMovieItem && totalEps > 1) {
          base = `${rawDur} мин. (${formatDurationMinsRu(totalMins)} всего)`;
        } else if (rawDur >= 60) {
          base = `${rawDur} мин (${formatDurationMinsRu(rawDur)})`;
        } else {
          base = `${rawDur} мин`;
        }
      }
      const durationLabel = (showWatchedProgress && perUnitMin > 0)
        ? `${base} · просмотрено ${formatDurationMinsRu(watched * perUnitMin)}`
        : base;
      let episodesLabel = 'Не указано';
      if (isMovieItem) episodesLabel = 'Полнометражный фильм';
      else if (totalEps > 0 && seasons > 1) episodesLabel = `${totalEps} эп. (${seasons} сез.)`;
      else if (totalEps > 0) episodesLabel = `${totalEps} эп.`;
      else if (seasons > 1) episodesLabel = `${seasons} сез.`;
      return {
        isOngoing: false,
        isRead: false,
        airedCount: totalEps,
        plannedCount: totalEps,
        airedMinutes: totalMins,
        plannedMinutes: totalMins,
        perUnitMin,
        episodesLabel,
        durationLabel,
        shortBadge: ''
      };
    }

    // Онгоинг (Аниме / Сериал)
    const effectiveAired = airedCount > 0 ? airedCount : (cat === 'Сериал' && plannedCount > 0 ? plannedCount : 0);
    const hasDistinctPlanned = plannedCount > 0 && (effectiveAired === 0 || plannedCount > effectiveAired);
    const airedMinutes = effectiveAired > 0 && perUnitMin > 0 ? effectiveAired * perUnitMin : 0;
    const plannedMinutes = plannedCount > 0 && perUnitMin > 0 ? plannedCount * perUnitMin : 0;

    let episodesLabel = 'Онгоинг';
    if (effectiveAired > 0 && hasDistinctPlanned) {
      episodesLabel = `вышло ${effectiveAired} из ${plannedCount} эп.${seasons > 1 ? ` (${seasons} сез.)` : ''}`;
    } else if (effectiveAired > 0) {
      episodesLabel = `вышло ${effectiveAired} эп.${seasons > 1 ? ` (${seasons} сез.)` : ''} (онгоинг)`;
    } else if (plannedCount > 0) {
      episodesLabel = `запланировано ${plannedCount} эп.${seasons > 1 ? ` (${seasons} сез.)` : ''} (онгоинг)`;
    } else if (seasons > 1) {
      episodesLabel = `${seasons} сез. (онгоинг)`;
    }

    const parts = [];
    if (rawDur > 0) parts.push(`${rawDur} мин./эп.`);
    let shortBadge = '';
    if (effectiveAired > 0 && hasDistinctPlanned) {
      const airedTimeTxt = airedMinutes > 0 ? ` (${formatDurationMinsRu(airedMinutes)})` : '';
      const plannedTimeTxt = plannedMinutes > 0 ? ` (${formatDurationMinsRu(plannedMinutes)})` : '';
      parts.push(`вышло ${effectiveAired} эп.${airedTimeTxt}`);
      parts.push(`всего запланировано ${plannedCount} эп.${plannedTimeTxt}`);
      shortBadge = airedMinutes > 0 && plannedMinutes > 0
        ? `вышло ${effectiveAired}/${plannedCount} эп. (${formatDurationMinsRu(airedMinutes)} из ${formatDurationMinsRu(plannedMinutes)})`
        : `вышло ${effectiveAired}/${plannedCount} эп.`;
    } else if (effectiveAired > 0) {
      const airedTimeTxt = airedMinutes > 0 ? ` (${formatDurationMinsRu(airedMinutes)})` : '';
      parts.push(`вышло ${effectiveAired} эп.${airedTimeTxt}`);
      shortBadge = `вышло ${effectiveAired} эп.${airedTimeTxt}`;
    } else if (plannedCount > 0) {
      const plannedTimeTxt = plannedMinutes > 0 ? ` (${formatDurationMinsRu(plannedMinutes)})` : '';
      parts.push(`всего запланировано ${plannedCount} эп.${plannedTimeTxt}`);
      shortBadge = `план ${plannedCount} эп.${plannedTimeTxt}`;
    } else {
      parts.push('онгоинг (серии уточняются)');
    }

    if (showWatchedProgress && perUnitMin > 0) {
      parts.push(`просмотрено ${formatDurationMinsRu(watched * perUnitMin)}`);
    }

    return {
      isOngoing: true,
      isRead: false,
      airedCount: effectiveAired,
      plannedCount: hasDistinctPlanned ? plannedCount : 0,
      airedMinutes,
      plannedMinutes,
      perUnitMin,
      episodesLabel,
      durationLabel: parts.join(' · '),
      shortBadge
    };
  }

  // --- Отбор недостающих сиквелов/продолжений по дереву франшизы ---
  function extractMissingSequels(parentItems, relationRecords, isInCollectionFn = null, currentYear = new Date().getFullYear()) {
    const parents = Array.isArray(parentItems) ? parentItems : [];
    const records = Array.isArray(relationRecords) ? relationRecords : [];
    /** @type {(item: any) => boolean} */
    const checkOwned = typeof isInCollectionFn === 'function' ? isInCollectionFn : (() => false);

    const normSimple = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-z0-9а-я]+/g, '');
    const parentAniIds = new Set();
    const parentMalIds = new Set();
    const parentTmdbIds = new Set();
    const animeParents = new Set();
    const parentTitles = new Set();
    for (const p of parents) {
      if (!p) continue;
      if (Number(p.aniId) > 0) parentAniIds.add(Number(p.aniId));
      if (Number(p.mal) > 0) parentMalIds.add(Number(p.mal));
      if (Number(p.shikiId) > 0) parentMalIds.add(Number(p.shikiId));
      if (p.tmdb) parentTmdbIds.add(String(p.tmdb));
      if (isAnimeRecord(p)) {
        const ids = extractItemExternalIdSet(p);
        if (ids.ani) animeParents.add('ani:' + ids.ani);
        ids.mals.forEach(id => animeParents.add('mal:' + id));
      }
      [p.title, p.titleEn, p.en, p.titleOrig, p.orig].forEach(t => {
        const nt = normSimple(t);
        if (nt.length >= 3) parentTitles.add(nt);
      });
    }

    const EXCLUDED_FORMATS = new Set(['MUSIC', 'PV', 'CM']);
    const isSequelType = rel => {
      const r = String(rel || '').trim().toLowerCase();
      return r === 'sequel' || r === 'продолжение' || r === 'tmdb_collection_sequel';
    };

    const byKey = new Map();
    for (const rec of records) {
      if (!rec || !rec.node) continue;
      if (!isSequelType(rec.relationType)) continue;
      const n = rec.node;
      const fmt = String(n.format || '').toUpperCase();
      if (EXCLUDED_FORMATS.has(fmt)) continue;

      const aniId = Number(n.aniId) || 0;
      const mal = Number(n.mal || n.shikiId) || 0;
      const tmdb = n.tmdb ? String(n.tmdb) : '';
      const cat = String(n.category || 'Аниме');
      const titleMain = String(n.title || n.titleEn || n.en || n.titleOrig || '').trim();
      const nt = normSimple(titleMain);
      if (!titleMain) continue;

      // Пропускаем, если совпадает с исходным тайтлом или уже есть в коллекции
      const anime = isAnimeRecord(n);
      if (aniId > 0 && (anime ? animeParents.has('ani:' + aniId) : parentAniIds.has(aniId))) continue;
      if (mal > 0 && (anime ? animeParents.has('mal:' + mal) : parentMalIds.has(mal))) continue;
      if (tmdb && parentTmdbIds.has(tmdb)) continue;
      if (checkOwned(n)) continue;

      const dedupKey = aniId > 0
        ? (anime ? 'anime:' : 'ani:') + aniId
        : mal > 0
          ? `mal:${cat}:${mal}`
          : tmdb
            ? `tmdb:${cat}:${tmdb}`
            : anime ? 'candidate:' + byKey.size : `t:${cat}:${nt}`;

      const rawSt = String(n.status || n.releaseStatus || '').toUpperCase();
      const yr = Number(n.year) || 0;
      let statusBucket = 'released';
      if (rawSt === 'RELEASING' || rawSt === 'ONGOING' || rawSt === 'RETURNING SERIES') {
        statusBucket = 'ongoing';
      } else if (rawSt === 'NOT_YET_RELEASED' || rawSt === 'ANONS' || rawSt === 'PLANNED' || rawSt === 'IN PRODUCTION' || (!rawSt && yr > currentYear)) {
        statusBucket = 'announced';
      }

      const parentTitle = String(rec.parentItem?.title || '').trim();
      const existing = byKey.get(dedupKey);
      if (existing) {
        if (parentTitle && !existing.parentTitles.includes(parentTitle)) {
          existing.parentTitles.push(parentTitle);
        }
        if (!existing.poster && n.poster) existing.poster = n.poster;
        if (!existing.extRating && (n.extRating || n.ext)) existing.extRating = String(n.extRating || n.ext);
        continue;
      }

      byKey.set(dedupKey, {
        ...n,
        aniId,
        mal,
        tmdb,
        category: cat,
        title: titleMain,
        year: yr ? String(yr) : '',
        statusBucket,
        parentTitles: parentTitle ? [parentTitle] : []
      });
    }

    const bucketOrder = { released: 0, ongoing: 1, announced: 2 };
    return [...byKey.values()].sort((a, b) => {
      const bo = (bucketOrder[a.statusBucket] ?? 3) - (bucketOrder[b.statusBucket] ?? 3);
      if (bo !== 0) return bo;
      const yrDiff = (Number(b.year) || 0) - (Number(a.year) || 0);
      if (yrDiff !== 0) return yrDiff;
      return (Number(b.extRating || b.ext) || 0) - (Number(a.extRating || a.ext) || 0);
    });
  }

  const SEQUELS_MOVIE_BATCH_SIZE = 18;

  function _pluralRuWord(n, one, two, many) {
    const abs = Math.abs(Math.floor(Number(n) || 0)) % 100;
    const mod10 = abs % 10;
    if (abs > 10 && abs < 20) return many;
    if (mod10 === 1) return one;
    if (mod10 >= 2 && mod10 <= 4) return two;
    return many;
  }

  // Постраничное планирование проверки сиквелов/продолжений: фильмы TMDB проверяются батчами без тихого отсечения
  function planSequelsCheckBatch(opts) {
    const {
      targetParents = [],
      movieOffset = 0,
      movieBatchSize = SEQUELS_MOVIE_BATCH_SIZE,
      includeAniGroups = true
    } = opts || {};
    const list = Array.isArray(targetParents) ? targetParents.filter(Boolean) : [];
    const aniAnimeParents = list.filter(i => i.category === 'Аниме' && (Number(i.aniId) > 0 || Number(i.mal) > 0 || Number(i.shikiId) > 0));
    const aniMangaParents = list.filter(i => (i.category === 'Манга' || i.category === 'Ранобэ') && (Number(i.aniId) > 0 || Number(i.mal) > 0 || Number(i.shikiId) > 0));
    const allMovieParents = list.filter(i => i.category === 'Фильм' && Boolean(i.tmdb));

    const batchSize = Math.max(1, Math.floor(Number(movieBatchSize) || SEQUELS_MOVIE_BATCH_SIZE));
    const safeOffset = Math.max(0, Math.min(allMovieParents.length, Math.floor(Number(movieOffset) || 0)));
    const movieBatch = allMovieParents.slice(safeOffset, safeOffset + batchSize);
    const nextMovieOffset = safeOffset + movieBatch.length;
    const remainingMovies = Math.max(0, allMovieParents.length - nextMovieOffset);
    const totalCheckable = aniAnimeParents.length + aniMangaParents.length + allMovieParents.length;

    return {
      aniAnimeParents: includeAniGroups ? aniAnimeParents : [],
      aniMangaParents: includeAniGroups ? aniMangaParents : [],
      aniAnimeTotalCount: aniAnimeParents.length,
      aniMangaTotalCount: aniMangaParents.length,
      allMovieParentsCount: allMovieParents.length,
      movieBatch,
      movieOffset: safeOffset,
      nextMovieOffset,
      remainingMovies,
      nextLoadMoreCount: Math.min(batchSize, remainingMovies),
      totalCheckable,
      hasMore: remainingMovies > 0
    };
  }

  // Формирование прозрачной сводки «Проверено X из N» и подписи кнопки «Проверить ещё»
  function formatSequelsScanSummary(opts) {
    const {
      checkedCount = 0,
      totalCheckable = 0,
      foundCount = 0,
      remainingCount = 0,
      batchSize = SEQUELS_MOVIE_BATCH_SIZE,
      aborted = false
    } = opts || {};
    const total = Math.max(0, Math.floor(Number(totalCheckable) || 0));
    const checked = Math.max(0, Math.min(total, Math.floor(Number(checkedCount) || 0)));
    const found = Math.max(0, Math.floor(Number(foundCount) || 0));
    const remaining = Math.max(0, Math.floor(Number(remainingCount) || 0));
    const step = Math.max(1, Math.floor(Number(batchSize) || SEQUELS_MOVIE_BATCH_SIZE));
    const nextCount = Math.min(step, remaining);

    const totalWord = _pluralRuWord(total, 'тайтла', 'тайтлов', 'тайтлов');
    const remFilmWord = _pluralRuWord(remaining, 'фильм', 'фильма', 'фильмов');
    const abortedNote = aborted ? ' (проверка остановлена досрочно)' : '';
    const progressPart = `Проверено ${checked} из ${total} ${totalWord}`;
    const remainingPart = remaining > 0 ? ` — осталось проверить ещё ${remaining} ${remFilmWord}` : '';
    const resultPart = found > 0
      ? `Найдено пропущенных продолжений: ${found}.`
      : (remaining > 0 ? 'Пропущенных продолжений пока не обнаружено.' : 'Пропущенных продолжений не обнаружено.');

    return {
      checkedCount: checked,
      totalCheckable: total,
      remainingCount: remaining,
      hasMore: remaining > 0,
      nextBatchCount: nextCount,
      summaryText: `${progressPart}${remainingPart}${abortedNote}. ${resultPart}`,
      loadMoreLabel: remaining > 0 ? `Проверить ещё (${nextCount} из ${remaining})` : ''
    };
  }

  // Компактная сериализация открытой полной страницы тайтла для восстановления после обновления страницы (F5) через sessionStorage
  function serializeTitlePageSnapshot(item) {
    if (!item || typeof item !== 'object') return '';
    const title = String(item.title || '').trim();
    if (!title) return '';
    const pickStr = (v, maxLen = 400) => {
      const s = typeof v === 'string' ? v.trim() : (typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
      return s ? (s.length > maxLen ? s.slice(0, maxLen) : s) : '';
    };
    const pickNum = v => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : 0;
    };
    const snap = {
      v: 1,
      title: pickStr(title, 260),
      category: pickStr(item.category, 40)
    };
    if (item.id != null && String(item.id).trim()) snap.id = String(item.id).trim().slice(0, 80);
    // Локальный номер сам по себе может совпасть с номером в каталоге.
    if (snap.id && item.kind === 'title' && !item._candidatePreview && pickNum(item.addedAt)) {
      snap.collectionAddedAt = pickNum(item.addedAt);
    }
    const ani = pickNum(item.aniId || item.anilistId);
    const mal = pickNum(item.mal || item.malId || item.mal_id || item.idMal);
    const shiki = pickNum(item.shikiId || item.shiki_id);
    if (ani) snap.aniId = ani;
    if (mal) snap.mal = mal;
    if (shiki) snap.shikiId = shiki;
    if (isAnimeRecord(item)) {
      if (item.isTmdbAnime) snap.isTmdbAnime = true;
      if (pickNum(item.kitsuId)) snap.kitsuId = pickNum(item.kitsuId);
      if (item.imdbId) snap.imdbId = pickStr(item.imdbId, 20);
      if (item.alt) snap.alt = pickStr(item.alt, 600);
    }
    const tmdbVal = typeof item.tmdb === 'number' ? pickNum(item.tmdb) : pickStr(item.tmdb, 40);
    if (tmdbVal) snap.tmdb = tmdbVal;
    if (pickStr(item.mdId, 80)) snap.mdId = pickStr(item.mdId, 80);
    const en = pickStr(item.titleEn || item.en, 260);
    if (en) { snap.titleEn = en; snap.en = en; }
    const romaji = pickStr(item.romaji, 260);
    if (romaji) snap.romaji = romaji;
    const orig = pickStr(item.titleOrig || item.orig, 260);
    if (orig) { snap.titleOrig = orig; snap.orig = orig; }
    const fmt = pickStr(item.format, 40);
    if (fmt) snap.format = fmt;
    const subKind = pickStr(item.subKind || item.kind, 40);
    if (subKind) snap.subKind = subKind;
    const yr = pickStr(item.year, 20);
    if (yr) snap.year = yr;
    if (pickNum(item.eps)) snap.eps = pickNum(item.eps);
    if (pickNum(item.airedEps)) snap.airedEps = pickNum(item.airedEps);
    if (pickNum(item.vols)) snap.vols = pickNum(item.vols);
    if (pickNum(item.dur)) snap.dur = pickNum(item.dur);
    if (pickNum(item.seasons)) snap.seasons = pickNum(item.seasons);
    const poster = pickStr(item.poster, 600);
    if (poster && !poster.startsWith('data:')) snap.poster = poster;
    const banner = pickStr(item.banner, 600);
    if (banner && !banner.startsWith('data:')) snap.banner = banner;
    const ext = pickStr(item.extRating || item.ext, 20);
    if (ext) { snap.extRating = ext; snap.ext = ext; }
    if (item.ongoing) snap.ongoing = true;
    if (item.upcoming) snap.upcoming = true;
    const relSt = pickStr(item.releaseStatus, 40);
    if (relSt) snap.releaseStatus = relSt;
    const url = pickStr(item.url, 400);
    if (url) snap.url = url;
    const src = pickStr(item.src, 40);
    snap.cardSource = cardSourceLabel(item);
    if (item._candidatePreview) snap._candidatePreview = true;
    if (typeof item.isManual === 'boolean') snap.isManual = item.isManual;
    if (item.extSrc) snap.extSrc = pickStr(item.extSrc, 40);
    if (item.videoKey) snap.videoKey = pickStr(item.videoKey, 60);
    if (item.imdbId) snap.imdbId = pickStr(item.imdbId, 20);
    if (pickNum(item.seasonNumber)) snap.seasonNumber = pickNum(item.seasonNumber);
    if (src) snap.src = src;
    if (Array.isArray(item.tags) && item.tags.length) {
      snap.tags = item.tags.map(t => pickStr(t, 40)).filter(Boolean).slice(0, 12);
    }
    const desc = pickStr(item.description || item.desc, 1200);
    if (desc) { snap.description = desc; snap.desc = desc; }
    const author = pickStr(item.author, 160);
    if (author) snap.author = author;
    const studio = pickStr(item.studio, 160);
    if (studio) snap.studio = studio;
    if (item.isAdult) snap.isAdult = true;
    try {
      return JSON.stringify(snap);
    } catch (e) {
      return '';
    }
  }

  function parseTitlePageSnapshot(raw) {
    if (!raw || typeof raw !== 'string' || raw.length > 16000) return null;
    try {
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
      const title = typeof obj.title === 'string' ? obj.title.trim() : '';
      if (!title) return null;
      return obj;
    } catch (e) {
      return null;
    }
  }

  function parseCatalogYearInput(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!/^\d{4}$/.test(s)) return 0;
    const n = parseInt(s, 10);
    return (n >= 1900 && n <= 2100) ? n : 0;
  }

  function buildFuzzyDateBounds(yrFromRaw, yrToRaw) {
    let yrFrom = parseCatalogYearInput(yrFromRaw);
    let yrTo = parseCatalogYearInput(yrToRaw);
    if (yrFrom && yrTo && yrFrom > yrTo) {
      const tmp = yrFrom;
      yrFrom = yrTo;
      yrTo = tmp;
    }
    return {
      yrFrom,
      yrTo,
      sg: yrFrom ? ((yrFrom - 1) * 10000 + 1231) : undefined,
      sl: yrTo ? ((yrTo + 1) * 10000 + 101) : undefined
    };
  }

  function parseDirectIdQuery(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s || s.length > 80) return null;
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (uuidRe.test(s)) {
      return { source: 'mangadex', mdId: s.toLowerCase(), numericId: 0, raw: s };
    }
    const mdPref = s.match(/^(?:md|mangadex)\s*[:#/-]\s*([0-9a-f-]{36})$/i);
    if (mdPref && uuidRe.test(mdPref[1])) {
      return { source: 'mangadex', mdId: mdPref[1].toLowerCase(), numericId: 0, raw: s };
    }
    const imdbMatch = s.match(/^(?:imdb\s*[:#/-]\s*)?(tt\d{6,10})$/i);
    if (imdbMatch) {
      return { source: 'imdb', imdbId: imdbMatch[1].toLowerCase(), numericId: 0, raw: s };
    }
    const tmdbPathMatch = s.match(/^(?:tmdb\s*[:#/-]\s*)?(movie|tv)\/(\d{1,9})$/i);
    if (tmdbPathMatch) {
      const mediaType = tmdbPathMatch[1].toLowerCase();
      const numId = parseInt(tmdbPathMatch[2], 10);
      return { source: 'tmdb', tmdbType: mediaType, tmdbPath: `${mediaType}/${numId}`, numericId: numId, raw: s };
    }
    const prefNum = s.match(/^(al|anilist|mal|shiki|shikimori|tmdb|id|#)\s*[:#/-]?\s*(\d{1,9})$/i);
    if (prefNum) {
      const p = prefNum[1].toLowerCase();
      const numId = parseInt(prefNum[2], 10);
      if (!numId || numId <= 0) return null;
      const srcMap = {
        al: 'anilist',
        anilist: 'anilist',
        mal: 'mal',
        shiki: 'shiki',
        shikimori: 'shiki',
        tmdb: 'tmdb',
        id: 'any',
        '#': 'any'
      };
      return { source: srcMap[p] || 'any', numericId: numId, raw: s };
    }
    if (/^\d{1,9}$/.test(s)) {
      const numId = parseInt(s, 10);
      if (numId > 0) return { source: 'any', numericId: numId, raw: s };
    }
    return null;
  }

  function collectExternalIdBadges(item) {
    if (!item || typeof item !== 'object') return [];
    const badges = [];
    const aniId = Number(item.aniId) || 0;
    const mal = Number(item.mal) || 0;
    const shikiId = Number(item.shikiId) || 0;
    const tmdb = String(item.tmdb || '').trim();
    const imdbId = String(item.imdbId || '').trim();
    const mdId = String(item.mdId || '').trim();
    if (aniId > 0) badges.push({ key: 'aniId', label: 'AniList', value: String(aniId), query: `al:${aniId}` });
    if (mal > 0) badges.push({ key: 'mal', label: 'MAL / Shiki', value: String(mal), query: `mal:${mal}` });
    else if (shikiId > 0) badges.push({ key: 'shikiId', label: 'Shikimori', value: String(shikiId), query: `shiki:${shikiId}` });
    if (shikiId > 0 && mal > 0 && shikiId !== mal) {
      badges.push({ key: 'shikiId', label: 'Shikimori', value: String(shikiId), query: `shiki:${shikiId}` });
    }
    if (tmdb) badges.push({ key: 'tmdb', label: 'TMDB', value: tmdb, query: `tmdb:${tmdb}` });
    if (imdbId) badges.push({ key: 'imdbId', label: 'IMDb', value: imdbId, query: imdbId });
    if (mdId) badges.push({ key: 'mdId', label: 'MangaDex', value: mdId.slice(0, 8) + '…', fullValue: mdId, query: `md:${mdId}` });
    return badges;
  }

  function itemMatchesIdQuery(item, rawQuery) {
    if (!item || typeof item !== 'object') return false;
    return matchesParsedId(item, parseDirectIdQuery(rawQuery));
  }

  function matchesParsedId(item, parsed) {
    if (!parsed) return false;
    if (parsed.source === 'mangadex') {
      return String(item.mdId || '').toLowerCase() === parsed.mdId;
    }
    if (parsed.source === 'imdb') {
      return String(item.imdbId || '').toLowerCase() === parsed.imdbId;
    }
    if (parsed.source === 'tmdb') {
      const t = String(item.tmdb || '').toLowerCase();
      if (parsed.tmdbPath) return t === parsed.tmdbPath;
      return t === `movie/${parsed.numericId}` || t === `tv/${parsed.numericId}` || t === String(parsed.numericId);
    }
    if (parsed.source === 'anilist') {
      return Number(item.aniId) === parsed.numericId;
    }
    if (parsed.source === 'mal' || parsed.source === 'shiki') {
      return Number(item.mal) === parsed.numericId || Number(item.shikiId) === parsed.numericId;
    }
    // source === 'any'
    const n = parsed.numericId;
    const t = String(item.tmdb || '').toLowerCase();
    return Number(item.aniId) === n
      || Number(item.mal) === n
      || Number(item.shikiId) === n
      || String(item.id || '') === String(n)
      || t === `movie/${n}`
      || t === `tv/${n}`
      || t === String(n);
  }

  function toggleTagInCommaList(csvStr, tagName) {
    const cleanTag = String(tagName || '').trim();
    const list = String(csvStr || '')
      .split(',')
      .map(x => x.trim())
      .filter(Boolean);
    if (!cleanTag) return { value: list.join(', '), active: false };
    const low = cleanTag.toLowerCase();
    const exists = list.some(x => x.toLowerCase() === low);
    let next;
    if (exists) {
      next = list.filter(x => x.toLowerCase() !== low);
    } else {
      next = [...list, cleanTag];
    }
    return { value: next.join(', '), active: !exists };
  }

  function shouldFallbackAfterCloudReadError(err) {
    if (!err) return true;
    const code = String(err.code || '').toLowerCase();
    const msg = String(err.message || err || '').toLowerCase();
    if (
      code.includes('deadline-exceeded')
      || code.includes('resource-exhausted')
      || code.includes('unavailable')
      || code.includes('cancelled')
      || /quota exceeded|daily usage limit|превышено время ожидания|offline/i.test(msg)
    ) {
      return false;
    }
    return true;
  }

  function canCombineChunksAndProfileInSingleBatch(chunkBatches, excessCount, profMetaBytes = 0) {
    const batches = Array.isArray(chunkBatches) ? chunkBatches : [];
    if (batches.length > 1) return false;
    const excess = Math.max(0, Number(excessCount || 0));
    if (excess > 300) return false;
    const firstBatch = batches[0] || [];
    if (firstBatch.length + excess + 1 > 450) return false;
    let chunksBytes = 0;
    for (const ch of firstBatch) {
      chunksBytes += utf8ByteLength(ch && ch.payloadJson ? ch.payloadJson : '') + 512;
    }
    const totalBytes = chunksBytes + Math.max(0, Number(profMetaBytes || 0));
    return totalBytes < 6500000;
  }

  function decodeFirestoreRestValue(v) {
    if (!v || typeof v !== 'object') return undefined;
    if ('nullValue' in v) return null;
    if ('booleanValue' in v) return Boolean(v.booleanValue);
    if ('integerValue' in v) {
      const n = Number(v.integerValue);
      return Number.isFinite(n) ? n : String(v.integerValue);
    }
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('stringValue' in v) return String(v.stringValue);
    if ('timestampValue' in v) {
      const ms = Date.parse(String(v.timestampValue));
      return Number.isFinite(ms) ? ms : String(v.timestampValue);
    }
    if ('arrayValue' in v) {
      const vals = v.arrayValue && Array.isArray(v.arrayValue.values) ? v.arrayValue.values : [];
      return vals.map(decodeFirestoreRestValue);
    }
    if ('mapValue' in v) {
      const out = {};
      const fields = (v.mapValue && v.mapValue.fields && typeof v.mapValue.fields === 'object') ? v.mapValue.fields : {};
      for (const [k, fv] of Object.entries(fields)) {
        out[k] = decodeFirestoreRestValue(fv);
      }
      return out;
    }
    return undefined;
  }

  function decodeFirestoreRestDocument(rawDoc) {
    if (!rawDoc || typeof rawDoc !== 'object' || !rawDoc.fields || typeof rawDoc.fields !== 'object') {
      return {};
    }
    const out = {};
    for (const [k, fv] of Object.entries(rawDoc.fields)) {
      const decoded = decodeFirestoreRestValue(fv);
      if (decoded !== undefined) out[k] = decoded;
    }
    return out;
  }

  const READ_CATEGORIES_SET = new Set(['манга', 'ранобэ', 'манхва', 'маньхуа', 'комикс', 'комиксы', 'додзинси', 'doujinshi', 'doujin', 'новелла', 'ваншот']);

  function normTitleStr(s) {
    if (!s) return '';
    return String(s)
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[\(\[](?:(?:мини-)?сериал|тв-?1|tv-?1|1\s*сезон|season\s*1|тв|tv|\d{4})[\)\]]/gi, ' ')
      .replace(/[«»"'„“”‘’`´:;.,!?~—–\-_/\\|()[\]{}]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractSeasonPartMarker(s) {
    const raw = String(s || '').toLowerCase().replace(/ё/g, 'е');
    let season = '', part = '', fmt = '';
    const mS = raw.match(/(?:^|[^a-zа-я0-9])(?:сезон|season|s|тв|tv)\s*[-:]?\s*(\d{1,2})(?=$|[^a-zа-я0-9])/i)
      || raw.match(/(?:^|[^a-zа-я0-9])(\d{1,2})\s*(?:сезон|season|nd\s+season|rd\s+season|th\s+season)(?=$|[^a-zа-я0-9])/i);
    if (mS && Number(mS[1]) > 1) season = 's' + Number(mS[1]);
    const mP = raw.match(/(?:^|[^a-zа-я0-9])(?:часть|part|cour)\s*[-:]?\s*(\d{1,2})(?=$|[^a-zа-я0-9])/i)
      || raw.match(/(?:^|[^a-zа-я0-9])(\d{1,2})\s*(?:часть|part)(?=$|[^a-zа-я0-9])/i);
    if (mP && Number(mP[1]) > 1) part = 'p' + Number(mP[1]);
    const mFmt = raw.match(/(?:^|[^a-zа-я0-9])(gekijouban|theatrical|полнометраж[а-я]*|фильм|movie|tv\s*special|спецвыпуск[а-я]*|recap|рекап|спешл|special|ova|oad|ona)(?:\s*(\d{1,2}))?(?=$|[^a-zа-я0-9])/i);
    if (mFmt) {
      const tok = mFmt[1].replace(/\s+/g, ' ').trim();
      let normFmt = tok;
      if (/^(?:gekijouban|theatrical|полнометраж|movie|фильм)/.test(tok)) normFmt = 'фильм';
      else if (/^(?:tv special|спецвыпуск|recap|рекап|special|спешл)/.test(tok)) normFmt = 'спешл';
      else if (/^(?:ova|oad)$/.test(tok)) normFmt = 'ova';
      else if (tok === 'ona') normFmt = 'ona';
      fmt = normFmt + (mFmt[2] || '');
    }
    const mTrail = raw.match(/(?:\s|:)(ii|iii|iv|v|2|3|4|5)\s*$/i);
    const romanMap = { ii: '2', iii: '3', iv: '4', v: '5' };
    const trail = mTrail ? (romanMap[mTrail[1].toLowerCase()] || mTrail[1]) : '';
    return [season || (trail ? 's' + trail : ''), part, fmt].filter(Boolean).join('_');
  }

  function isReadCategory(category) {
    const key = String(category || '').trim().toLowerCase();
    return Boolean(key && READ_CATEGORIES_SET.has(key));
  }

  function getStatusLabelForCategory(status, category) {
    if (!status) return '';
    const catNorm = String(category || '').trim().toLowerCase();
    const isAll = !catNorm || catNorm === 'всё' || catNorm === 'все' || catNorm === 'all';
    if (status === 'Смотрю/Читаю') {
      if (isReadCategory(category)) return 'Читаю';
      if (isAll) return 'Смотрю / Читаю';
      return 'Смотрю';
    }
    if (status === 'Просмотрено/Прочитано') {
      if (isReadCategory(category)) return 'Прочитано';
      if (isAll) return 'Просмотрено / Прочитано';
      return 'Просмотрено';
    }
    if (status === 'Пересматриваю') {
      if (isReadCategory(category)) return 'Перечитываю';
      if (isAll) return 'Пересматриваю / Перечитываю';
      return 'Пересматриваю';
    }
    return status;
  }

  function getCollectionStatusLabels(itemsList, activeCategory) {
    const catNorm = String(activeCategory || '').trim().toLowerCase();
    const isAll = !catNorm || catNorm === 'всё' || catNorm === 'все' || catNorm === 'all';
    if (!isAll) {
      return {
        watching: getStatusLabelForCategory('Смотрю/Читаю', activeCategory),
        completed: getStatusLabelForCategory('Просмотрено/Прочитано', activeCategory),
        rewatching: getStatusLabelForCategory('Пересматриваю', activeCategory)
      };
    }
    const list = Array.isArray(itemsList) ? itemsList.filter(Boolean) : [];
    if (list.length) {
      let hasRead = false;
      let hasWatch = false;
      for (let i = 0; i < list.length; i++) {
        if (isReadCategory(list[i].category)) hasRead = true;
        else hasWatch = true;
        if (hasRead && hasWatch) break;
      }
      if (hasRead && !hasWatch) {
        return { watching: 'Читаю', completed: 'Прочитано', rewatching: 'Перечитываю' };
      }
      if (hasWatch && !hasRead) {
        return { watching: 'Смотрю', completed: 'Просмотрено', rewatching: 'Пересматриваю' };
      }
    }
    return {
      watching: 'Смотрю / Читаю',
      completed: 'Просмотрено / Прочитано',
      rewatching: 'Пересматриваю / Перечитываю'
    };
  }

  // Проверяем исходный ввод до округления, подстановки нуля и ограничения прогресса.
  function validateEditorNumbers(values) {
    const errors = {};
    function check(key, min, max, digits, message) {
      const raw = values[key];
      if (raw == null) return 0;
      const str = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim().replace(',', '.') : '?';
      if (!str) return 0;
      const n = Number(str);
      const fraction = (str.split('.')[1] || '').replace(/0+$/, '');
      if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(str) || n < min || n > max || fraction.length > digits) {
        errors[key] = message;
        return 0;
      }
      return n;
    }
    check('year', 1900, 2100, 0, 'Укажите целый год от 1900 до 2100.');
    check('rating', 1, 10, 1, 'Оценка от 1 до 10, до одной цифры после запятой.');
    check('extRating', 0, 10, 2, 'Рейтинг от 0 до 10, до двух цифр после запятой.');
    const whole = 'Укажите целое число от 0.';
    const total = check('eps', 0, Number.MAX_SAFE_INTEGER, 0, whole);
    const progress = check('watchedEps', 0, Number.MAX_SAFE_INTEGER, 0, whole);
    if (total && progress > total) errors.watchedEps = 'Прогресс выше общего количества. Проверьте оба поля.';
    check('vols', 0, Number.MAX_SAFE_INTEGER, 0, whole);
    check('dur', 0, Number.MAX_SAFE_INTEGER, 0, whole);
    check('rewatchCount', 0, 100, 0, 'Укажите целое число от 0 до 100.');
    return errors;
  }

  function normalizeExternalRatingInput(rawRating, rawSource) {
    const srcRaw = String(rawSource || '').trim();
    const cleanSrc = srcRaw === '__custom__' ? '' : srcRaw;
    const str = String(rawRating == null ? '' : rawRating).trim().replace(',', '.');
    if (!str) {
      return { valid: true, rating: '', source: cleanSrc };
    }
    const n = Number(str);
    if (!Number.isFinite(n) || n < 0 || n > 10) {
      return { valid: false, rating: '', source: cleanSrc };
    }
    const rounded = Math.round(n * 100) / 100;
    const formatted = rounded === 0 ? '' : String(rounded);
    return { valid: true, rating: formatted, source: cleanSrc };
  }

  function mapItemCategoryToCatalogSection(category) {
    const raw = String(category || '').trim();
    const low = raw.toLowerCase();
    if (low === 'аниме') return 'Аниме';
    if (low === 'ранобэ' || low === 'новелла') return 'Ранобэ';
    if (low === 'манга' || low === 'манхва' || low === 'маньхуа' || low === 'додзинси' || low === 'комикс') return 'Манга';
    if (low === 'фильм' || low === 'сериал' || low === 'кино и сериалы' || low === 'фильмы и сериалы') return 'Кино и сериалы';
    return 'Аниме';
  }

  function normalizeTagLookupStr(raw) {
    return String(raw || '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
      .toLowerCase();
  }

  function resolveCatalogTagKey(rawLabel, isVideo, aniTagPairs, videoGenresMap) {
    const clean = String(rawLabel || '').trim();
    if (!clean) return '';
    const normTarget = normalizeTagLookupStr(clean);
    const lowRaw = clean.toLowerCase();
    if (!normTarget) return '';

    if (isVideo) {
      const entries = videoGenresMap && typeof videoGenresMap === 'object'
        ? Object.entries(videoGenresMap)
        : [];
      for (const [id, label] of entries) {
        if (String(id) === clean) return String(id);
        const lLow = String(label || '').trim().toLowerCase();
        if (lLow === lowRaw || normalizeTagLookupStr(label) === normTarget) return String(id);
      }
      // Распространённые синонимы жанров кино/сериалов
      const videoAlias = {
        'экшен': '28',
        'экшн': '28',
        'action': '28',
        'приключение': '12',
        'adventure': '12',
        'анимация': '16',
        'комедия': '35',
        'comedy': '35',
        'криминал': '80',
        'crime': '80',
        'драма': '18',
        'drama': '18',
        'фэнтези': '14',
        'fantasy': '14',
        'ужасы': '27',
        'хоррор': '27',
        'horror': '27',
        'детектив': '9648',
        'мистика': '9648',
        'mystery': '9648',
        'романтика': '10749',
        'мелодрама': '10749',
        'romance': '10749',
        'фантастика': '878',
        'научная фантастика': '878',
        'sci fi': '878',
        'триллер': '53',
        'thriller': '53'
      };
      if (videoAlias[normTarget]) return videoAlias[normTarget];
      return '';
    }

    const pairs = Array.isArray(aniTagPairs) ? aniTagPairs : [];
    // 1) Точное совпадение ключа (g:Fantasy / t:Dark Fantasy) или подписи
    for (const pair of pairs) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const [key, label] = pair;
      const keyStr = String(key || '').trim();
      const labelStr = String(label || '').trim();
      const bareEng = keyStr.replace(/^[gt]:/i, '').trim().toLowerCase();
      if (keyStr.toLowerCase() === lowRaw || bareEng === lowRaw || labelStr.toLowerCase() === lowRaw) {
        return keyStr;
      }
      if (normalizeTagLookupStr(labelStr) === normTarget || normalizeTagLookupStr(bareEng) === normTarget) {
        return keyStr;
      }
    }
    // 2) Частичное совпадение для составных подписей (например "Сёнэн" vs "Сёнэн (для юношей)")
    for (const pair of pairs) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const [key, label] = pair;
      const parts = String(label || '').split(/[/,·]/).map(normalizeTagLookupStr).filter(Boolean);
      if (parts.includes(normTarget)) return String(key);
    }
    return '';
  }

  function buildCatalogHistorySnapshot(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const tags = Array.isArray(src.tags)
      ? src.tags
          .filter(p => Array.isArray(p) && p.length >= 2 && String(p[0] || '').trim() && Number(p[1]) !== 0)
          .map(p => [String(p[0]).trim(), Number(p[1]) > 0 ? 1 : -1])
      : [];
    const creator = src.creator && typeof src.creator === 'object' && String(src.creator.nameStr || '').trim()
      ? {
          kindType: String(src.creator.kindType || 'author'),
          nameStr: String(src.creator.nameStr).trim(),
          itemCat: String(src.creator.itemCat || '')
        }
      : null;
    return {
      g: String(src.g || 'Аниме'),
      q: String(src.q || '').trim(),
      tags,
      creator,
      mode: String(src.mode || 'actual'),
      kind: String(src.kind || ''),
      animeKind: String(src.animeKind || ''),
      videoKind: String(src.videoKind || 'all'),
      year: String(src.year || ''),
      year2: String(src.year2 || ''),
      len: String(src.len || ''),
      country: String(src.country || ''),
      age: String(src.age || ''),
      min: Number(src.min) || 0,
      ongOnly: Boolean(src.ongOnly),
      finOnly: Boolean(src.finOnly),
      hide: Boolean(src.hide)
    };
  }

  const collectionSorts = ['date', 'added', 'completed', 'title', 'rating', 'ext', 'year'].flatMap(key => [key + 'Asc', key + 'Desc']);

  function buildCollectionHistorySnapshot(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const xf = src.xf && typeof src.xf === 'object' && String(src.xf.k || '').trim() && String(src.xf.v || '').trim()
      ? { k: String(src.xf.k).trim(), v: String(src.xf.v).trim() }
      : null;
    return {
      q: String(src.q || '').trim(),
      xf,
      tag: String(src.tag || 'Все'),
      genres: Array.isArray(src.genres) ? src.genres.filter(pair =>
        Array.isArray(pair) && typeof pair[0] === 'string' && (pair[1] === 1 || pair[1] === -1)) : [],
      list: String(src.list || 'Все'),
      status: String(src.status || 'Все'),
      cat: String(src.cat || 'Всё'),
      kind: String(src.kind || 'Все'),
      animeSubKind: String(src.animeSubKind || 'Все'),
      videoSubKind: String(src.videoSubKind || 'Все'),
      // Старая история не содержала эти настройки. При возврате оставляем текущий выбор.
      sort: collectionSorts.includes(src.sort) ? src.sort : null,
      groupFranchises: typeof src.groupFranchises === 'boolean' ? src.groupFranchises : null,
      view: ['grid', 'list'].includes(src.view) ? src.view : null,
      progFilter: ['in_progress', 'unfinished'].includes(src.progFilter) ? src.progFilter : 'all',
      ongOnly: Boolean(src.ongOnly),
      finOnly: Boolean(src.finOnly)
    };
  }

  function clearSearchForMetadataTransition(snapshot, patch) {
    const base = snapshot && typeof snapshot === 'object' ? { ...snapshot } : {};
    return {
      ...base,
      ...(patch && typeof patch === 'object' ? patch : {}),
      q: ''
    };
  }

  function normalizeSearchText(str) {
    if (str == null) return '';
    return String(str)
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[^a-zа-я0-9\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]+/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function tokenizeSearchText(str) {
    const n = normalizeSearchText(str);
    return n ? n.split(' ').filter(Boolean) : [];
  }

  const SPINOFF_MARKER_RE = /(?:^|\s)(антологи[яи]|гайдэн|дополнительн\w*|бонус\w*|спецвыпуск\w*|эпизод\s+с|история\s+[а-яё]+|ёнкома|4\s*koma|anthology|gaiden|side\s*story|bonus|special|one\s*shot|ваншот|альтернатив\w*|иная\s+|another\s+|spin\s*off)(?=$|\s)/i;

  function scoreTitleAgainstQuery(rawTitle, normQ, qTokens) {
    const nt = normalizeSearchText(rawTitle);
    if (!nt || !normQ) return { score: 0, exact: false, prefix: false, allWords: false };
    if (nt === normQ) return { score: 1000, exact: true, prefix: true, allWords: true };
    if (nt.startsWith(normQ + ' ')) {
      const extraPenalty = Math.min(180, (nt.length - normQ.length) * 3);
      return { score: 820 - extraPenalty, exact: false, prefix: true, allWords: true };
    }
    if (nt.startsWith(normQ)) {
      const extraPenalty = Math.min(160, (nt.length - normQ.length) * 3);
      return { score: 740 - extraPenalty, exact: false, prefix: true, allWords: qTokens.length <= 1 };
    }
    const tTokens = nt.split(' ').filter(Boolean);
    const tSet = new Set(tTokens);
    const allWholeWords = qTokens.length > 0 && qTokens.every(tok => tSet.has(tok));
    if (allWholeWords) {
      const extraTokens = Math.max(0, tTokens.length - qTokens.length);
      const containsPhrase = nt.includes(normQ);
      return {
        score: (containsPhrase ? 620 : 540) - Math.min(160, extraTokens * 32),
        exact: false,
        prefix: false,
        allWords: true
      };
    }
    if (nt.includes(normQ)) {
      const ratio = normQ.length / Math.max(1, nt.length);
      return {
        score: Math.round(320 + ratio * 160),
        exact: false,
        prefix: false,
        allWords: false
      };
    }
    if (qTokens.length >= 2) {
      let matched = 0;
      for (const tok of qTokens) {
        if (tok.length <= 1) continue;
        if (tSet.has(tok) || (tok.length >= 4 && tTokens.some(w => w.startsWith(tok)))) matched++;
      }
      const significant = qTokens.filter(t => t.length > 1).length || qTokens.length;
      if (matched > 0 && matched >= Math.ceil(significant * 0.6)) {
        return {
          score: Math.round(140 + (matched / significant) * 180),
          exact: false,
          prefix: false,
          allWords: matched === significant
        };
      }
    }
    return { score: 0, exact: false, prefix: false, allWords: false };
  }

  function extractRuCacheMatches(query, rucMap, type) {
    const normQ = normalizeSearchText(query);
    if (!normQ || normQ.length < 2 || !rucMap || typeof rucMap !== 'object') return [];
    const qTokens = tokenizeSearchText(normQ);
    const isAnime = type === 'ANIME' || type === 'Аниме';
    const isNovel = type === 'NOVEL' || type === 'Ранобэ';
    const allowedPrefixes = isAnime
      ? ['animes', 't_animes_']
      : isNovel
        ? ['ranobe', 't_ranobe_', 'mangas', 't_mangas_']
        : ['mangas', 't_mangas_'];

    const byMal = new Map();
    for (const [k, v] of Object.entries(rucMap)) {
      if (typeof v !== 'string' || !v.trim()) continue;
      if (k.startsWith('d_')) continue;
      let malId = 0;
      for (const pref of allowedPrefixes) {
        if (k.startsWith(pref)) {
          const rest = k.slice(pref.length);
          if (/^\d+$/.test(rest)) {
            malId = Number(rest);
            break;
          }
        }
      }
      if (!malId) continue;
      const m = scoreTitleAgainstQuery(v, normQ, qTokens);
      if (m.score < 320) continue;
      const prev = byMal.get(malId);
      if (!prev || m.score > prev.score) {
        byMal.set(malId, { malId, ruTitle: v.trim(), score: m.score, exact: m.exact, prefix: m.prefix });
      }
    }
    return [...byMal.values()]
      .sort((a, b) => b.score - a.score || a.malId - b.malId)
      .slice(0, 12);
  }

  function rankShikimoriRuCandidates(candidates, query, opts) {
    const list = Array.isArray(candidates) ? candidates : [];
    const o = opts && typeof opts === 'object' ? opts : {};
    const normQ = normalizeSearchText(query);
    const qTokens = tokenizeSearchText(normQ);
    const qHasSpinoff = SPINOFF_MARKER_RE.test(normQ);
    const isAnime = Boolean(o.isAnime);
    const isNovel = Boolean(o.isNovel);

    const scored = list.map((cand, idx) => {
      if (!cand || typeof cand !== 'object') return null;
      const kind = String(cand.kind || '').toLowerCase();
      const candIsNovel = kind === 'light_novel' || kind === 'novel';
      if (!isAnime) {
        if (isNovel && kind && !candIsNovel) return null;
        if (!isNovel && candIsNovel) return null;
      }

      const ruMatch = scoreTitleAgainstQuery(cand.russian || '', normQ, qTokens);
      const enMatch = scoreTitleAgainstQuery(cand.english || '', normQ, qTokens);
      const romajiMatch = scoreTitleAgainstQuery(cand.name || '', normQ, qTokens);
      let synBest = { score: 0, exact: false, prefix: false, allWords: false };
      if (Array.isArray(cand.synonyms)) {
        for (const syn of cand.synonyms) {
          const sm = scoreTitleAgainstQuery(syn, normQ, qTokens);
          if (sm.score > synBest.score) synBest = sm;
        }
      }

      const bestTitleScore = Math.max(
        ruMatch.score,
        Math.round(synBest.score * 0.9),
        Math.round(enMatch.score * 0.85),
        Math.round(romajiMatch.score * 0.85)
      );
      const numScore = Number(cand.score) || 0;
      const ratingBonus = numScore > 0 ? numScore * 18 : 0;
      let total = bestTitleScore + ratingBonus;

      if (!isAnime && kind === 'one_shot' && !qHasSpinoff) total -= 48;
      if (o.country === 'KR' && kind === 'manhwa') total += 35;
      else if (o.country === 'CN' && kind === 'manhua') total += 35;
      else if (o.doujin && kind === 'doujin') total += 35;

      const combinedTitleNorm = normalizeSearchText([cand.russian, cand.english, cand.name].filter(Boolean).join(' '));
      if (!qHasSpinoff && SPINOFF_MARKER_RE.test(combinedTitleNorm)) {
        total -= 42;
      }
      // Бонус для высокого рейтинга, если Shikimori сам выдал запись в топе по скрытому русскому синониму (напр. «Звёздное дитя» -> «Ребёнок идола»)
      if (bestTitleScore === 0 && idx < 3 && numScore >= 7.0) {
        total += 160 - idx * 30;
      }

      const isStrongMatch = Boolean(
        (ruMatch.exact && (numScore >= 5.5 || ruMatch.score >= 1000)) ||
        (ruMatch.prefix && numScore >= 5.5) ||
        (synBest.exact && numScore >= 6.0)
      );

      return {
        cand,
        malId: Number(cand.malId || cand.id) || 0,
        enQuery: String(cand.english || cand.name || '').trim(),
        romajiQuery: String(cand.name || '').trim(),
        ruTitle: String(cand.russian || '').trim(),
        totalScore: total,
        bestTitleScore,
        numScore,
        isStrongMatch,
        idx
      };
    }).filter(row => row !== null);

    scored.sort((a, b) => b.totalScore - a.totalScore || b.numScore - a.numScore || a.idx - b.idx);

    const malIds = [];
    const seenMal = new Set();
    const enQueries = [];
    const seenEn = new Set();
    for (const row of scored) {
      if (row.malId > 0 && !seenMal.has(row.malId)) {
        seenMal.add(row.malId);
        malIds.push(row.malId);
      }
      for (const qCandidate of [row.romajiQuery, row.enQuery]) {
        const clean = String(qCandidate || '').trim();
        const key = normalizeSearchText(clean);
        if (clean && key && !seenEn.has(key)) {
          seenEn.add(key);
          enQueries.push(clean);
        }
      }
    }

    const hasStrongRuMatch = scored.some(r => r.isStrongMatch);
    return {
      ranked: scored.map(r => r.cand),
      malIds: malIds.slice(0, 12),
      enQueries: enQueries.slice(0, 5),
      hasStrongRuMatch
    };
  }

  function rankCatalogSearchResults(itemsList, rawQuery, resolvedMeta) {
    const list = Array.isArray(itemsList) ? itemsList : [];
    const normQ = normalizeSearchText(rawQuery);
    if (!normQ || list.length <= 1) return list.slice();

    const qTokens = tokenizeSearchText(normQ);
    const qHasSpinoff = SPINOFF_MARKER_RE.test(normQ);
    const meta = resolvedMeta && typeof resolvedMeta === 'object' ? resolvedMeta : {};
    const malRankMap = new Map();
    (Array.isArray(meta.malIds) ? meta.malIds : []).forEach((id, i) => {
      const n = Number(id) || 0;
      if (n > 0 && !malRankMap.has(n)) malRankMap.set(n, i);
    });
    const translatedNorm = normalizeSearchText(meta.translatedEn || '');
    const translatedTokens = tokenizeSearchText(translatedNorm);
    const enAltNorms = (Array.isArray(meta.enQueries) ? meta.enQueries : [])
      .map(s => normalizeSearchText(s))
      .filter(Boolean);

    const scored = list.map((item, idx) => {
      if (!item || typeof item !== 'object') return { item, score: -1e9, idx };
      const titleM = scoreTitleAgainstQuery(item.title || '', normQ, qTokens);
      const enM = scoreTitleAgainstQuery(item.en || '', normQ, qTokens);
      const romM = scoreTitleAgainstQuery(item.romaji || '', normQ, qTokens);
      const origM = scoreTitleAgainstQuery(item.orig || '', normQ, qTokens);
      let altBest = 0;
      if (item.alt) {
        String(item.alt).split(',').forEach(part => {
          const pm = scoreTitleAgainstQuery(part, normQ, qTokens);
          if (pm.score > altBest) altBest = pm.score;
        });
      }

      let directScore = Math.max(
        titleM.score,
        enM.score,
        romM.score,
        Math.round(origM.score * 0.9),
        Math.round(altBest * 0.85)
      );

      // Совпадение по переведённому на английский запросу (для вебтунов / неофициальных русских названий)
      let transScore = 0;
      if (translatedNorm && translatedNorm !== normQ) {
        const t1 = scoreTitleAgainstQuery(item.en || '', translatedNorm, translatedTokens);
        const t2 = scoreTitleAgainstQuery(item.romaji || '', translatedNorm, translatedTokens);
        const t3 = scoreTitleAgainstQuery(item.title || '', translatedNorm, translatedTokens);
        let tAlt = 0;
        if (item.alt) {
          String(item.alt).split(',').forEach(part => {
            const pm = scoreTitleAgainstQuery(part, translatedNorm, translatedTokens);
            if (pm.score > tAlt) tAlt = pm.score;
          });
        }
        transScore = Math.round(Math.max(t1.score, t2.score, t3.score, tAlt * 0.9) * 0.94);
      }

      let enHintScore = 0;
      if (meta.hasStrongRuMatch && enAltNorms.length) {
        const topHint = enAltNorms[0];
        const topHintTokens = tokenizeSearchText(topHint);
        const h1 = scoreTitleAgainstQuery(item.en || '', topHint, topHintTokens);
        const h2 = scoreTitleAgainstQuery(item.romaji || '', topHint, topHintTokens);
        enHintScore = Math.round(Math.max(h1.score, h2.score) * 0.82);
      }

      let malBonus = 0;
      const itemMal = Number(item.mal) || 0;
      if (itemMal > 0 && malRankMap.has(itemMal)) {
        const pos = malRankMap.get(itemMal);
        const baseMal = meta.hasStrongRuMatch ? 780 : 420;
        malBonus = Math.max(120, baseMal - pos * 55);
      }

      // Совпадение по автору / студии
      let creditScore = 0;
      if (directScore === 0 && transScore === 0) {
        const authNorm = normalizeSearchText(item.author || '');
        const studNorm = normalizeSearchText(item.studio || '');
        if ((authNorm && authNorm.includes(normQ)) || (studNorm && studNorm.includes(normQ))) {
          creditScore = 260;
        }
      }

      const extRating = parseFloat(item.ext) || 0;
      const qualityBonus = extRating > 0 ? extRating * 16 : 0;
      const posterBonus = item.poster ? 18 : 0;
      const hasRuBonus = /[а-яё]/i.test(String(item.title || '')) ? 8 : 0;

      let penalty = 0;
      if (String(item.format || '').toUpperCase() === 'ONE_SHOT' && !qHasSpinoff) penalty += 40;
      const titleBag = normalizeSearchText([item.title, item.en, item.romaji].filter(Boolean).join(' '));
      if (!qHasSpinoff && SPINOFF_MARKER_RE.test(titleBag)) penalty += 38;

      const baseMatch = Math.max(directScore, transScore, enHintScore, malBonus, creditScore);
      const total = baseMatch + (malBonus > 0 && directScore > 0 ? 110 : 0) + qualityBonus + posterBonus + hasRuBonus - penalty;
      return { item, score: total, idx };
    });

    scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
    return scored.map(x => x.item);
  }

  const searchTextCache = new WeakMap();
  function createCollectionSearch(rawQuery) {
    const raw = String(rawQuery || '').trim();
    const rawLow = raw.toLowerCase();
    const id = parseDirectIdQuery(raw);
    const q = normalizeSearchText(raw);
    const tokens = q.split(' ');
    return item => {
      if (!raw) return true;
      if (!item || typeof item !== 'object') return false;
      if (id && matchesParsedId(item, id)) return true;
      const rawHay = [
        item.title,
        item.titleEn,
        item.romaji,
        item.titleOrig,
        item.alt,
        item.author,
        item.studio,
        item.source,
        item.year,
        Array.isArray(item.tags) ? item.tags.join(' ') : ''
      ].filter(Boolean).join(' ').toLowerCase();
      if (rawHay.includes(rawLow)) return true;
      if (!q) return false;
      // Названия и теги могут меняться на месте, поэтому сверяем исходный текст.
      let cached = searchTextCache.get(item);
      if (cached?.raw !== rawHay) {
        cached = { raw: rawHay, normalized: normalizeSearchText(rawHay) };
        searchTextCache.set(item, cached);
      }
      return cached.normalized.includes(q) ||
        (tokens.length > 1 && tokens.every(token => cached.normalized.includes(token)));
    };
  }

  function itemMatchesSearchText(item, rawQuery) {
    return createCollectionSearch(rawQuery)(item);
  }

  const STRICT_ANILIST_TAG_KEYS = new Set([
    'yuri', "girls' love", 'girls love', 'shoujo ai',
    "boys' love", 'boys love', 'yaoi', 'shounen ai'
  ]);
  const DEMOGRAPHIC_ANILIST_TAG_KEYS = new Set([
    'shounen', 'seinen', 'shoujo', 'josei', 'kids'
  ]);

  function getMinAniListTagRank(tagName) {
    const key = String(tagName || '').trim().toLowerCase();
    if (!key) return 65;
    if (STRICT_ANILIST_TAG_KEYS.has(key)) return 75;
    if (DEMOGRAPHIC_ANILIST_TAG_KEYS.has(key)) return 60;
    return 65;
  }

  function mapAniListTagAlias(tagName) {
    const raw = String(tagName || '').trim();
    const low = raw.toLowerCase();
    if (low === 'yuri' || low === "girls' love" || low === 'girls love' || low === 'shoujo ai') return 'Yuri';
    if (low === 'yaoi' || low === "boys' love" || low === 'boys love' || low === 'shounen ai') return "Boys' Love";
    if (low === 'harem') return 'Female Harem';
    if (low === 'reverse harem') return 'Male Harem';
    if (low === 'time travel') return 'Time Manipulation';
    return raw;
  }

  function computeAniListQueryMinTagRank(includeTags, excludeTags) {
    const all = [
      ...(Array.isArray(includeTags) ? includeTags : []),
      ...(Array.isArray(excludeTags) ? excludeTags : [])
    ].filter(Boolean);
    if (!all.length) return undefined;
    let minRank = 100;
    for (const tag of all) {
      const r = getMinAniListTagRank(tag);
      if (r < minRank) minRank = r;
    }
    return minRank;
  }

  function filterAniListTags(tagsArray, limit) {
    if (!Array.isArray(tagsArray) || !tagsArray.length) return [];
    const filtered = tagsArray
      .filter(t => t && typeof t === 'object' && t.name && !t.isMediaSpoiler && (Number(t.rank) || 0) >= getMinAniListTagRank(t.name))
      .sort((a, b) => (Number(b.rank) || 0) - (Number(a.rank) || 0));
    const maxN = Number(limit);
    return maxN > 0 ? filtered.slice(0, maxN) : filtered;
  }

  const EXPLICIT_YURI_TAG_KEYS = new Set([
    'erotica', 'nudity', 'bondage', 'bdsm', 'femdom', 'scissoring', 'tribadism',
    'cunnilingus', 'masturbation', 'exhibitionism', 'voyeur', 'netorare',
    'human pet', 'prostitution', 'rape', 'ahegao', 'public sex', 'defloration'
  ]);

  function isShoujoAiKey(tagName) {
    const low = String(tagName || '').trim().toLowerCase();
    return low === 'shoujo ai' || low === "girls' love" || low === 'girls love' || low === 'сёдзё-ай' || low === 'сёдзе-ай';
  }

  function isExplicitYuriKey(tagName) {
    const low = String(tagName || '').trim().toLowerCase();
    return low === 'yuri' || low === 'юри';
  }

  // Разделение тайтлов с женской романтикой AniList на лёгкий «Сёдзё-ай» ('Shoujo Ai') и откровенный/этти/18+ «Юри» ('Yuri')
  function classifyAniListYuriSubtype(mediaNode) {
    if (!mediaNode || typeof mediaNode !== 'object') return null;
    const genres = Array.isArray(mediaNode.genres)
      ? mediaNode.genres.map(g => String(g || '').trim().toLowerCase())
      : [];
    const rawTags = Array.isArray(mediaNode.tags) ? mediaNode.tags : [];
    const cleanTags = filterAniListTags(rawTags);
    const hasYuriTag = cleanTags.some(t => {
      const low = String(t.name || '').trim().toLowerCase();
      return low === 'yuri' || low === "girls' love" || low === 'girls love' || low === 'shoujo ai';
    });
    const hasGirlsLoveGenre = genres.includes("girls' love") || genres.includes('girls love') || genres.includes('yuri') || genres.includes('shoujo ai');
    if (!hasYuriTag && !hasGirlsLoveGenre) return null;

    if (Boolean(mediaNode.isAdult) || genres.includes('hentai') || genres.includes('ecchi')) {
      return 'Yuri';
    }
    const hasExplicitTag = rawTags.some(t => {
      if (!t || typeof t !== 'object' || t.isMediaSpoiler) return false;
      const low = String(t.name || '').trim().toLowerCase();
      const rank = Number(t.rank) || 0;
      return EXPLICIT_YURI_TAG_KEYS.has(low) && rank >= 60;
    });
    return hasExplicitTag ? 'Yuri' : 'Shoujo Ai';
  }

  // На Shikimori жанр «Yuri» (id 34/75) часто навешивается и на лёгкий сёдзё-ай (PG-13 вроде Bloom Into You / Citrus / YuruYuri).
  // Отделяем откровенное/этти/18+ Юри (rx / r_plus / Hentai / Ecchi / Erotica) от лёгкого Сёдзё-ай.
  function classifyShikimoriYuriSubtype(shikiNode) {
    if (!shikiNode || typeof shikiNode !== 'object') return null;
    const rawGenres = Array.isArray(shikiNode.genres)
      ? shikiNode.genres.map(g => String((g && g.name) || g || '').trim().toLowerCase())
      : (Array.isArray(shikiNode.rawGenres) ? shikiNode.rawGenres.map(g => String(g || '').trim().toLowerCase()) : []);
    const hasGirlsLove = rawGenres.some(g => g === 'yuri' || g === "girls' love" || g === 'girls love' || g === 'shoujo ai');
    if (!hasGirlsLove) return null;
    const rating = String(shikiNode.rating || '').trim().toLowerCase();
    const isExplicit = rating === 'rx' || rating === 'r_plus'
      || rawGenres.includes('hentai')
      || rawGenres.includes('ecchi')
      || rawGenres.includes('erotica');
    return isExplicit ? 'Yuri' : 'Shoujo Ai';
  }

  function getAniListYuriFilterMode(includeTags, excludeTags) {
    const inc = Array.isArray(includeTags) ? includeTags : [];
    const exc = Array.isArray(excludeTags) ? excludeTags : [];
    return {
      wantShoujoAi: inc.some(isShoujoAiKey),
      wantExplicitYuri: inc.some(isExplicitYuriKey),
      excludeShoujoAi: exc.some(isShoujoAiKey),
      excludeExplicitYuri: exc.some(isExplicitYuriKey)
    };
  }

  function matchesAniListYuriFilter(mediaNode, filterMode) {
    if (!filterMode || typeof filterMode !== 'object') return true;
    const { wantShoujoAi, wantExplicitYuri, excludeShoujoAi, excludeExplicitYuri } = filterMode;
    if (!wantShoujoAi && !wantExplicitYuri && !excludeShoujoAi && !excludeExplicitYuri) return true;
    const subtype = classifyAniListYuriSubtype(mediaNode);
    if (wantShoujoAi && !wantExplicitYuri && subtype !== 'Shoujo Ai') return false;
    if (wantExplicitYuri && !wantShoujoAi && subtype !== 'Yuri') return false;
    if (wantShoujoAi && wantExplicitYuri && !subtype) return false;
    if (excludeShoujoAi && subtype === 'Shoujo Ai') return false;
    if (excludeExplicitYuri && subtype === 'Yuri') return false;
    return true;
  }

  // --- Автоповтор первичной облачной синхронизации, состояния пустого экрана и безопасное восстановление Firebase SDK ---
  const INITIAL_CLOUD_RETRY_DELAYS_MS = Object.freeze([3000, 10000, 30000, 60000]);
  const DEFAULT_CLOUD_QUOTA_COOLDOWN_MIN = 15;
  const DEFAULT_CLOUD_QUOTA_COOLDOWN_MS = DEFAULT_CLOUD_QUOTA_COOLDOWN_MIN * 60 * 1000;
  const DEFAULT_CLOUD_QUOTA_RESET_HOUR_MSK = 11;
  const CLOUD_RETRY_SETTINGS_STORAGE_KEY = 'kiroku_cloud_retry_settings_v1';
  const MAX_SAFE_SET_TIMEOUT_MS = 2147000000;

  /**
   * @param {any} rawInput
   * @param {readonly number[]} [fallbackDelays]
   * @returns {number[]}
   */
  function normalizeCloudRetryDelaysMs(rawInput, fallbackDelays = INITIAL_CLOUD_RETRY_DELAYS_MS) {
    const fb = (Array.isArray(fallbackDelays) && fallbackDelays.length)
      ? fallbackDelays.map(n => Math.min(3600000, Math.max(500, Math.round(Number(n) || 3000))))
      : [...INITIAL_CLOUD_RETRY_DELAYS_MS];

    if (Array.isArray(rawInput)) {
      const cleaned = rawInput
        .map(v => Math.round(Number(v)))
        .filter(n => Number.isFinite(n) && n >= 500)
        .map(n => Math.min(3600000, n))
        .slice(0, 10);
      return cleaned.length ? cleaned : fb;
    }

    const txt = String(rawInput == null ? '' : rawInput).trim();
    if (!txt) return fb;
    const tokens = txt.split(/[\s,;]+/).filter(Boolean);
    const out = [];
    for (let i = 0; i < tokens.length && out.length < 10; i++) {
      if (/^-/.test(tokens[i])) continue;
      const normalizedTok = tokens[i].replace(',', '.').replace(/[^\d.]/g, '');
      if (!normalizedTok) continue;
      const sec = Number(normalizedTok);
      if (!Number.isFinite(sec) || sec <= 0) continue;
      const clampedSec = Math.min(3600, Math.max(1, Math.round(sec * 10) / 10));
      out.push(Math.round(clampedSec * 1000));
    }
    return out.length ? out : fb;
  }

  /**
   * @param {any} delaysMs
   * @returns {string}
   */
  function formatRetryDelaysSecondsText(delaysMs = INITIAL_CLOUD_RETRY_DELAYS_MS) {
    const arr = normalizeCloudRetryDelaysMs(delaysMs, INITIAL_CLOUD_RETRY_DELAYS_MS);
    return arr.map(ms => {
      const sec = ms / 1000;
      return Number.isInteger(sec) ? String(sec) : String(Math.round(sec * 10) / 10);
    }).join(', ');
  }

  /**
   * @param {any} raw
   */
  function normalizeCloudRetrySettings(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const initialRetryDelaysMs = normalizeCloudRetryDelaysMs(
      src.initialRetryDelaysMs != null ? src.initialRetryDelaysMs : src.retryDelaysSecText,
      INITIAL_CLOUD_RETRY_DELAYS_MS
    );

    let minVal = DEFAULT_CLOUD_QUOTA_COOLDOWN_MIN;
    if (src.quotaCooldownMinutes != null && Number.isFinite(Number(src.quotaCooldownMinutes))) {
      minVal = Math.round(Number(src.quotaCooldownMinutes));
    } else if (src.quotaCooldownMs != null && Number.isFinite(Number(src.quotaCooldownMs)) && Number(src.quotaCooldownMs) > 0) {
      minVal = Math.round(Number(src.quotaCooldownMs) / 60000);
    }
    const quotaCooldownMinutes = Math.min(1440, Math.max(1, minVal || DEFAULT_CLOUD_QUOTA_COOLDOWN_MIN));
    const quotaCooldownMs = quotaCooldownMinutes * 60 * 1000;

    const waitUntilResetHour = src.waitUntilResetHour !== undefined
      ? Boolean(src.waitUntilResetHour)
      : true;

    const rawMode = String(src.resetHourMode || '').trim().toLowerCase();
    const resetHourMode = rawMode === 'msk' ? 'msk' : 'pacific';

    const rawHour = Number(src.resetHourMsk);
    const resetHourMsk = Number.isFinite(rawHour)
      ? Math.min(23, Math.max(0, Math.floor(rawHour)))
      : DEFAULT_CLOUD_QUOTA_RESET_HOUR_MSK;

    const updatedAt = Math.max(0, Number(src.updatedAt) || 0);

    return {
      initialRetryDelaysMs,
      retryDelaysSecText: formatRetryDelaysSecondsText(initialRetryDelaysMs),
      quotaCooldownMinutes,
      quotaCooldownMs,
      waitUntilResetHour,
      resetHourMode,
      resetHourMsk,
      updatedAt
    };
  }

  /**
   * @param {number} tsMs
   * @returns {string}
   */
  function formatUtcPlus3ClockLabel(tsMs) {
    const n = Number(tsMs);
    if (!Number.isFinite(n) || n <= 0) return '';
    const d = new Date(n + 3 * 3600 * 1000);
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    return `${hh}:${mm} МСК`;
  }

  /**
   * @param {{
   *   nowMs?: number;
   *   resetHourMode?: string;
   *   resetHourMsk?: number;
   *   safetyBufferMs?: number;
   * }} [opts]
   */
  function computeNextFirestoreQuotaResetMs(opts = {}) {
    const nowMs = (opts && Number(opts.nowMs) > 0) ? Number(opts.nowMs) : Date.now();
    const mode = String(opts?.resetHourMode || 'pacific').toLowerCase() === 'msk' ? 'msk' : 'pacific';
    const rawHour = Number(opts?.resetHourMsk);
    const resetHourMsk = Number.isFinite(rawHour)
      ? Math.min(23, Math.max(0, Math.floor(rawHour)))
      : DEFAULT_CLOUD_QUOTA_RESET_HOUR_MSK;
    const rawBuf = opts?.safetyBufferMs != null ? Number(opts.safetyBufferMs) : 120000;
    const safetyBufferMs = Number.isFinite(rawBuf) ? Math.min(1800000, Math.max(0, rawBuf)) : 120000;

    let resetAtMs = 0;
    if (mode === 'pacific') {
      try {
        const dtf = new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/Los_Angeles',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        });
        const getParts = ts => {
          const parts = dtf.formatToParts(new Date(ts));
          /** @type {Record<string, string>} */
          const map = {};
          for (let i = 0; i < parts.length; i++) {
            map[parts[i].type] = parts[i].value;
          }
          return {
            year: Number(map.year || 0),
            month: Number(map.month || 0),
            day: Number(map.day || 0),
            hour: Number(map.hour === '24' ? 0 : (map.hour || 0)),
            minute: Number(map.minute || 0)
          };
        };
        const ptNow = getParts(nowMs);
        if (ptNow.year > 0 && ptNow.month > 0 && ptNow.day > 0) {
          for (let dayOffset = 0; dayOffset <= 2; dayOffset++) {
            const cand07 = Date.UTC(ptNow.year, ptNow.month - 1, ptNow.day + dayOffset, 7, 0, 0);
            const cand08 = Date.UTC(ptNow.year, ptNow.month - 1, ptNow.day + dayOffset, 8, 0, 0);
            const p7 = getParts(cand07);
            const p8 = getParts(cand08);
            const midnightUtc = (p7.hour === 0 && p7.minute === 0)
              ? cand07
              : ((p8.hour === 0 && p8.minute === 0) ? cand08 : cand08);
            const target = midnightUtc + safetyBufferMs;
            if (target > nowMs) {
              resetAtMs = target;
              break;
            }
          }
        }
      } catch (e) {}
    }

    if (!resetAtMs || resetAtMs <= nowMs) {
      const targetHourMsk = mode === 'pacific' ? DEFAULT_CLOUD_QUOTA_RESET_HOUR_MSK : resetHourMsk;
      const nowMsk = new Date(nowMs + 3 * 3600 * 1000);
      let candMs = Date.UTC(nowMsk.getUTCFullYear(), nowMsk.getUTCMonth(), nowMsk.getUTCDate(), targetHourMsk, 0, 0)
        - 3 * 3600 * 1000
        + safetyBufferMs;
      if (candMs <= nowMs) {
        candMs += 24 * 3600 * 1000;
      }
      resetAtMs = candMs;
    }

    return {
      resetAtMs,
      resetHourMode: mode,
      resetHourMsk,
      labelMsk: formatUtcPlus3ClockLabel(resetAtMs)
    };
  }

  /**
   * @param {{
   *   nowMs?: number;
   *   settings?: any;
   *   fallbackCooldownMs?: number;
   * }} [opts]
   */
  function resolveQuotaBlockedUntilMs(opts = {}) {
    const nowMs = (opts && Number(opts.nowMs) > 0) ? Number(opts.nowMs) : Date.now();
    const fbMsRaw = Number(opts?.fallbackCooldownMs);
    const hasFb = Number.isFinite(fbMsRaw) && fbMsRaw > 0;
    const norm = normalizeCloudRetrySettings(
      opts?.settings
        ? opts.settings
        : (hasFb ? { quotaCooldownMs: fbMsRaw } : undefined)
    );
    const cooldownMs = opts?.settings
      ? norm.quotaCooldownMs
      : (hasFb ? fbMsRaw : norm.quotaCooldownMs);

    if (norm.waitUntilResetHour) {
      const resetInfo = computeNextFirestoreQuotaResetMs({
        nowMs,
        resetHourMode: norm.resetHourMode,
        resetHourMsk: norm.resetHourMsk
      });
      return {
        blockedUntilMs: resetInfo.resetAtMs,
        mode: 'until_reset',
        resetAtMs: resetInfo.resetAtMs,
        labelMsk: resetInfo.labelMsk,
        cooldownMs
      };
    }

    const blockedUntilMs = nowMs + cooldownMs;
    return {
      blockedUntilMs,
      mode: 'cooldown',
      resetAtMs: blockedUntilMs,
      labelMsk: formatUtcPlus3ClockLabel(blockedUntilMs),
      cooldownMs
    };
  }

  /**
   * @param {((key: string) => any) | null} [readStorageFn]
   * @param {any} [defaults]
   */
  function resolveActiveCloudRetryConfig(readStorageFn = null, defaults = null) {
    /** @type {any} */
    let parsed = null;
    try {
      const str = typeof readStorageFn === 'function' ? readStorageFn(CLOUD_RETRY_SETTINGS_STORAGE_KEY) : null;
      if (str && typeof str === 'string') parsed = JSON.parse(str);
      else if (str && typeof str === 'object') parsed = str;
    } catch (e) {}
    const base = defaults && typeof defaults === 'object' ? defaults : {};
    return normalizeCloudRetrySettings(parsed && typeof parsed === 'object' ? { ...base, ...parsed } : base);
  }

  function getInitialCloudRetryDelayMs(attemptIndex, delays = INITIAL_CLOUD_RETRY_DELAYS_MS) {
    const list = (Array.isArray(delays) && delays.length) ? delays : INITIAL_CLOUD_RETRY_DELAYS_MS;
    const raw = Math.floor(Number(attemptIndex));
    const idx = !Number.isFinite(raw) || raw < 0 ? 0 : Math.min(raw, list.length - 1);
    const val = Number(list[idx]);
    return Number.isFinite(val) && val > 0 ? val : 60000;
  }

  function computeInitialCloudNextDelayMs(opts) {
    const {
      attemptIndex = 0,
      quotaBlockedUntil = 0,
      nowMs = Date.now(),
      delays = INITIAL_CLOUD_RETRY_DELAYS_MS
    } = opts || {};
    const baseDelay = getInitialCloudRetryDelayMs(attemptIndex, delays);
    const until = Number(quotaBlockedUntil || 0);
    const now = Number(nowMs || 0);
    if (Number.isFinite(until) && until > now) {
      return Math.min(MAX_SAFE_SET_TIMEOUT_MS, Math.max(baseDelay, (until - now) + 1000));
    }
    return Math.min(MAX_SAFE_SET_TIMEOUT_MS, baseDelay);
  }

  function resolveEmptyCollectionUiState(opts) {
    const {
      isCloudUser = false,
      loaded = false,
      authReady = false,
      isSessionActivating = false,
      isInitialCloudLoading = false,
      initialCloudSyncDone = false,
      initialCloudSyncBlocked = false,
      isQuotaBlocked = false,
      hasCloudError = false,
      isOnline = true,
      isOfflineFallback = false
    } = opts || {};
    if (!loaded) return 'loading';
    if (!isCloudUser) return 'empty';
    if (isInitialCloudLoading) return 'loading';
    if (isQuotaBlocked) return 'error_quota';
    if (isOfflineFallback || isOnline === false) return 'error_cloud';
    if ((!authReady || isSessionActivating) && !hasCloudError && !initialCloudSyncBlocked) return 'loading';
    if (initialCloudSyncDone && !initialCloudSyncBlocked && !hasCloudError) return 'empty';
    return 'error_cloud';
  }

  function evaluateFirebaseRecoveryReload(opts) {
    const {
      hasOpenModal = false,
      hasFocusedEditable = false,
      reloadTimestamps = [],
      nowMs = Date.now(),
      windowMs = 180000,
      maxReloads = 2,
      manual = false
    } = opts || {};
    const now = Number(nowMs) || Date.now();
    const win = Math.max(1000, Number(windowMs) || 180000);
    const cap = Math.max(1, Math.floor(Number(maxReloads) || 2));
    const prunedTimestamps = (Array.isArray(reloadTimestamps) ? reloadTimestamps : [])
      .map(Number)
      .filter(ts => Number.isFinite(ts) && ts > 0 && ts <= now + 60000 && (now - ts) < win);

    if (manual) {
      return {
        canReload: true,
        deferredReason: '',
        limitReached: false,
        prunedTimestamps: [...prunedTimestamps, now]
      };
    }
    if (prunedTimestamps.length >= cap) {
      return {
        canReload: false,
        deferredReason: '',
        limitReached: true,
        prunedTimestamps
      };
    }
    if (hasOpenModal) {
      return {
        canReload: false,
        deferredReason: 'modal',
        limitReached: false,
        prunedTimestamps
      };
    }
    if (hasFocusedEditable) {
      return {
        canReload: false,
        deferredReason: 'input',
        limitReached: false,
        prunedTimestamps
      };
    }
    return {
      canReload: true,
      deferredReason: '',
      limitReached: false,
      prunedTimestamps: [...prunedTimestamps, now]
    };
  }

  function buildCloudDiagnosticsProfileProbe(uid, nowMs = Date.now()) {
    return {
      kind: 'profile',
      isProfile: true,
      userId: String(uid || ''),
      lastVisit: Number(nowMs) || Date.now()
    };
  }

  function evaluateFirebaseAppCheckBootstrap(opts = {}) {
    if (opts.offlineFallback) {
      return {
        enabled: false,
        reason: 'offline_fallback',
        siteKey: '',
        providerMode: '',
        isTokenAutoRefreshEnabled: false
      };
    }
    const rawKey = String(opts.siteKey || '').trim();
    if (!rawKey || /^(YOUR_|REPLACE_|TEST_|PLACEHOLDER|TODO|CHANGEME)/i.test(rawKey) || rawKey.length < 20 || /\s/.test(rawKey)) {
      return {
        enabled: false,
        reason: 'missing_or_placeholder_site_key',
        siteKey: '',
        providerMode: '',
        isTokenAutoRefreshEnabled: false
      };
    }
    const rawMode = String(opts.mode || '').trim().toLowerCase();
    const providerMode = rawMode === 'recaptcha-enterprise' ? 'recaptcha-enterprise' : 'recaptcha-v3';
    return {
      enabled: true,
      reason: 'configured',
      siteKey: rawKey,
      providerMode,
      isTokenAutoRefreshEnabled: opts.isTokenAutoRefreshEnabled !== false
    };
  }

  // Маршруты API TMDB: прямой домен + проверенные зеркала (работают в РФ без VPN и с CORS)
  const TMDB_API_ROUTES = [
    { id: 'direct', origin: 'https://api.themoviedb.org/3', kind: 'direct' },
    { id: 'cub_red', origin: 'https://apitmdb.cub.red/3', kind: 'mirror' },
    { id: 'cub_black', origin: 'https://apitmdb.cub.black/3', kind: 'mirror' },
    { id: 'cub_notrip', origin: 'https://apitmdb.cubnotrip.top/3', kind: 'mirror' },
    { id: 'tmdb_alt', origin: 'https://api.tmdb.org/3', kind: 'mirror' }
  ];

  // Проверенные зеркала постеров TMDB (обходят блокировку image.tmdb.org без VPN)
  const TMDB_IMAGE_MIRROR_HOSTS = [
    'imagetmdb.com',
    'imagetmdb.cub.red',
    'nl.imagetmdb.com',
    'imagetmdb.cub.black',
    'imagetmdb.cubnotrip.top'
  ];

  function extractTmdbApiRelativePath(targetUrl) {
    const raw = String(targetUrl || '').trim();
    if (!raw) return '';
    if (raw.startsWith('/')) return raw;
    const m = raw.match(/^https?:\/\/(?:api\.themoviedb\.org|api\.tmdb\.org|apitmdb\.[a-z0-9.-]+)\/3(\/[^\s]*)$/i);
    return m ? m[1] : '';
  }

  function extractTmdbApiKeyFromUrl(targetUrl) {
    const raw = String(targetUrl || '').trim();
    if (!raw) return '';
    const m = raw.match(/[?&]api_key=([^&#]*)/i);
    if (!m) return '';
    try {
      return decodeURIComponent(m[1] || '').trim();
    } catch (e) {
      return String(m[1] || '').trim();
    }
  }

  function replaceTmdbApiKeyInPath(relPath, apiKey = '', stripKey = false) {
    let raw = String(relPath || '').trim();
    if (!raw) return '';
    if (stripKey) {
      raw = raw.replace(/([?&])api_key=[^&#]*(&?)/gi, (full, sep, trailingAmp) => {
        if (sep === '?') return trailingAmp ? '?' : '';
        return trailingAmp ? '&' : '';
      });
      raw = raw.replace(/[?&]+$/, '');
      return raw;
    }
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) return raw;
    const encoded = encodeURIComponent(cleanKey);
    if (/[?&]api_key=/i.test(raw)) {
      return raw.replace(/([?&]api_key=)[^&#]*/gi, `$1${encoded}`);
    }
    return raw + (raw.includes('?') ? '&' : '?') + 'api_key=' + encoded;
  }

  function normalizeCustomTmdbProxyOrigin(rawUrl) {
    const raw = String(rawUrl || '').trim().replace(/\/+$/, '');
    if (!raw) return '';
    const m = raw.match(/^(https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^\s?#]*)?|http:\/\/localhost(?::\d+)?(?:\/[^\s?#]*)?|http:\/\/127\.0\.0\.1(?::\d+)?(?:\/[^\s?#]*)?)$/i);
    return m ? m[1].replace(/\/+$/, '') : '';
  }

  function buildTmdbTransportCandidates(targetUrl, opts = {}) {
    const relPath = extractTmdbApiRelativePath(targetUrl);
    const mirrorApiKey = String(opts.mirrorApiKey || '').trim();
    const directApiKey = String(opts.directApiKey || '').trim();
    const urlApiKey = extractTmdbApiKeyFromUrl(targetUrl);
    const effectiveDirectKey = directApiKey || urlApiKey;
    const hasPersonalKey = typeof opts.personalKeyUsed === 'boolean'
      ? opts.personalKeyUsed
      : Boolean(effectiveDirectKey && mirrorApiKey && effectiveDirectKey !== mirrorApiKey);
    const proxyOrigin = normalizeCustomTmdbProxyOrigin(opts.proxyOrigin);

    if (!relPath) {
      const clean = String(targetUrl || '').trim();
      if (!clean) return [];
      const isDirectDomain = /^https?:\/\/api\.themoviedb\.org\/3(\/|$)/i.test(clean);
      const finalUrl = (!isDirectDomain && mirrorApiKey)
        ? replaceTmdbApiKeyInPath(clean, mirrorApiKey, false)
        : (isDirectDomain && directApiKey ? replaceTmdbApiKeyInPath(clean, directApiKey, false) : clean);
      if (!isDirectDomain && hasPersonalKey && !mirrorApiKey) return [];
      return [{
        id: isDirectDomain ? 'direct' : 'custom',
        url: finalUrl,
        kind: isDirectDomain ? 'direct' : 'mirror',
        usesPersonalKey: Boolean(isDirectDomain && hasPersonalKey && (!mirrorApiKey || effectiveDirectKey !== mirrorApiKey))
      }];
    }

    const preferredId = String(opts.preferredId || '').trim();
    const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
    const blocked = opts.blockedUntil || {};
    const isBlocked = id => {
      if (blocked instanceof Map) return (Number(blocked.get(id)) || 0) > nowMs;
      if (blocked instanceof Set) return blocked.has(id);
      return (Number(blocked[id]) || 0) > nowMs;
    };

    const routes = [];
    if (proxyOrigin) {
      routes.push({ id: 'proxy', origin: proxyOrigin, kind: 'proxy' });
    }
    TMDB_API_ROUTES.forEach(r => routes.push(r));

    const all = [];
    for (const r of routes) {
      if (r.kind === 'proxy') {
        const strippedPath = replaceTmdbApiKeyInPath(relPath, '', true);
        all.push({
          id: r.id,
          url: r.origin + strippedPath,
          kind: 'proxy',
          usesPersonalKey: false
        });
      } else if (r.kind === 'direct') {
        const directPath = directApiKey
          ? replaceTmdbApiKeyInPath(relPath, directApiKey, false)
          : relPath;
        all.push({
          id: r.id,
          url: r.origin + directPath,
          kind: 'direct',
          usesPersonalKey: Boolean(hasPersonalKey && effectiveDirectKey && (!mirrorApiKey || effectiveDirectKey !== mirrorApiKey))
        });
      } else {
        if (hasPersonalKey && !mirrorApiKey) {
          continue;
        }
        const mirrorPath = mirrorApiKey
          ? replaceTmdbApiKeyInPath(relPath, mirrorApiKey, false)
          : relPath;
        all.push({
          id: r.id,
          url: r.origin + mirrorPath,
          kind: r.kind,
          usesPersonalKey: false
        });
      }
    }

    const available = all.filter(c => !isBlocked(c.id));
    const pool = available.length ? available : all;

    if (preferredId) {
      const prefIdx = pool.findIndex(c => c.id === preferredId);
      if (prefIdx > 0) {
        const [picked] = pool.splice(prefIdx, 1);
        pool.unshift(picked);
      }
    }
    return pool;
  }

  function evaluateTmdbInvalidKeyOutcome(opts = {}) {
    const isInvalidKey = Boolean(opts.isInvalidKey);
    const usesPersonalKey = Boolean(opts.usesPersonalKey);
    const hasOtherCandidates = Boolean(opts.hasOtherCandidates);
    const alreadyRetriedDefaultKey = Boolean(opts.alreadyRetriedDefaultKey);
    const routeKind = String(opts.routeKind || 'direct');

    if (!isInvalidKey) {
      return {
        shouldDeleteStoredPersonalKey: false,
        shouldWarnPersonalKey: false,
        shouldWarnDefaultKey: false,
        shouldAbortOtherCandidates: false,
        shouldRetryWithDefaultKey: false,
        markRouteFailed: true
      };
    }

    if (usesPersonalKey) {
      return {
        shouldDeleteStoredPersonalKey: false,
        shouldWarnPersonalKey: true,
        shouldWarnDefaultKey: false,
        shouldAbortOtherCandidates: false,
        shouldRetryWithDefaultKey: !alreadyRetriedDefaultKey,
        markRouteFailed: false
      };
    }

    return {
      shouldDeleteStoredPersonalKey: false,
      shouldWarnPersonalKey: false,
      shouldWarnDefaultKey: !hasOtherCandidates && routeKind !== 'proxy',
      shouldAbortOtherCandidates: false,
      shouldRetryWithDefaultKey: false,
      markRouteFailed: true
    };
  }

  function validateTmdbApiPayload(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, isInvalidKey: false };
    }
    if (Number(data.status_code) === 7) {
      return { ok: false, isInvalidKey: true };
    }
    if (data.success === false) {
      return { ok: false, isInvalidKey: false };
    }
    const hasKnownShape = Array.isArray(data.results)
      || typeof data.id === 'number'
      || Array.isArray(data.parts)
      || Array.isArray(data.cast)
      || Array.isArray(data.crew)
      || Array.isArray(data.movie_results)
      || Array.isArray(data.tv_results)
      || Array.isArray(data.genres);
    return { ok: hasKnownShape, isInvalidKey: false };
  }

  function extractTmdbImagePath(rawUrl) {
    const s = String(rawUrl || '').trim();
    if (!s) return '';
    const m = s.match(/^https?:\/\/(?:image\.tmdb\.org|(?:[a-z0-9-]+\.)?imagetmdb(?:\.[a-z0-9-]+)+)(\/t\/p\/[^\s]+)$/i);
    return m ? m[1] : '';
  }

  function buildTmdbPosterMirrorUrls(rawUrl, preferredHost = '') {
    const s = String(rawUrl || '').trim();
    if (!isPublicCatalogPoster(s)) return [];
    const imgPath = extractTmdbImagePath(s);
    if (!imgPath) return [];
    const canonical = 'https://image.tmdb.org' + imgPath;
    const out = [];
    const push = u => {
      if (u && !out.includes(u)) out.push(u);
    };
    const pref = String(preferredHost || '').trim().toLowerCase();
    if (pref && TMDB_IMAGE_MIRROR_HOSTS.includes(pref)) {
      push(`https://${pref}${imgPath}`);
    }
    push('https://wsrv.nl/?url=' + encodeURIComponent(canonical));
    for (const host of TMDB_IMAGE_MIRROR_HOSTS) {
      push(`https://${host}${imgPath}`);
    }
    push('https://i0.wp.com/image.tmdb.org' + imgPath);
    push(canonical);
    return out;
  }

  const TMDB_MIRROR_PERSIST_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const TMDB_MIRROR_FAIL_COOLDOWN_MS = 2 * 60 * 1000;

  function describeTmdbMirrorInfo(routeId, proxyOrigin = '') {
    const id = String(routeId || '').trim();
    const proxy = normalizeCustomTmdbProxyOrigin(proxyOrigin);
    if (id === 'proxy') {
      return {
        id: 'proxy',
        kind: 'proxy',
        official: true,
        label: proxy ? `Свой прокси (${proxy.replace(/^https?:\/\//i, '').replace(/\/3$/, '')})` : 'Свой прокси TMDB',
        host: proxy.replace(/^https?:\/\//i, '').replace(/\/.*$/, '')
      };
    }
    if (id === 'direct') {
      return {
        id: 'direct',
        kind: 'direct',
        official: true,
        label: 'api.themoviedb.org (офиц.)',
        host: 'api.themoviedb.org'
      };
    }
    const foundApi = TMDB_API_ROUTES.find(r => r.id === id);
    if (foundApi) {
      const host = String(foundApi.origin || '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
      return {
        id: foundApi.id,
        kind: foundApi.kind || 'mirror',
        official: false,
        label: host + ' (зеркало)',
        host
      };
    }
    if (id === 'wsrv.nl') {
      return {
        id: 'wsrv.nl',
        kind: 'proxy',
        official: false,
        label: 'wsrv.nl (прокси постеров)',
        host: 'wsrv.nl'
      };
    }
    const low = id.toLowerCase();
    return {
      id,
      kind: 'mirror',
      official: false,
      label: TMDB_IMAGE_MIRROR_HOSTS.includes(low) ? `${low} (постеры)` : id,
      host: low
    };
  }

  function parseRememberedTmdbMirrorEntry(rawVal, allowedIds = null, opts = {}) {
    if (rawVal == null) return null;
    const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
    const ttlMs = Number.isFinite(Number(opts.ttlMs)) ? Math.max(1000, Number(opts.ttlMs)) : TMDB_MIRROR_PERSIST_TTL_MS;

    /** @type {any} */
    let parsed = null;
    if (typeof rawVal === 'object' && !Array.isArray(rawVal)) {
      parsed = rawVal;
    } else {
      const rawStr = String(rawVal || '').trim();
      if (!rawStr) return null;
      if (rawStr.startsWith('{')) {
        try {
          parsed = JSON.parse(rawStr);
        } catch (e) {
          return null;
        }
      } else {
        parsed = { id: rawStr, kind: '', latencyMs: 0, updatedAt: 0 };
      }
    }
    if (!parsed || typeof parsed !== 'object') return null;
    const id = String(parsed.id || '').trim();
    if (!id) return null;

    if (allowedIds) {
      const allowedList = Array.isArray(allowedIds) ? allowedIds : [...allowedIds];
      const matches = allowedList.some(x => String(x || '').trim().toLowerCase() === id.toLowerCase());
      if (!matches) return null;
    }

    const updatedAt = Math.max(0, Number(parsed.updatedAt) || 0);
    if (updatedAt > 0 && (nowMs - updatedAt) > ttlMs) {
      return null;
    }
    const latencyMs = Math.max(0, Math.round(Number(parsed.latencyMs) || 0));
    const meta = describeTmdbMirrorInfo(id);
    return {
      id: TMDB_IMAGE_MIRROR_HOSTS.includes(id.toLowerCase()) ? id.toLowerCase() : id,
      kind: String(parsed.kind || meta.kind || 'mirror'),
      latencyMs,
      updatedAt,
      label: String(parsed.label || meta.label || id)
    };
  }

  function serializeRememberedTmdbMirrorEntry(entry, nowMs = Date.now()) {
    if (!entry) return '';
    const id = typeof entry === 'string' ? entry.trim() : String(entry.id || '').trim();
    if (!id) return '';
    const meta = describeTmdbMirrorInfo(id);
    return JSON.stringify({
      id,
      kind: String((typeof entry === 'object' ? entry.kind : '') || meta.kind || 'mirror'),
      latencyMs: typeof entry === 'object' ? Math.max(0, Math.round(Number(entry.latencyMs) || 0)) : 0,
      updatedAt: (typeof entry === 'object' && Number(entry.updatedAt) > 0) ? Number(entry.updatedAt) : nowMs
    });
  }

  function createTmdbMirrorHealthMonitor(opts = {}) {
    const defaultCooldownMs = Math.max(5000, Number(opts.cooldownMs) || TMDB_MIRROR_FAIL_COOLDOWN_MS);
    const routeOrder = [];
    const routeStates = new Map();
    let preferredId = String(opts.preferredId || '').trim();
    let lastCheckedAt = 0;

    const ensureRoute = r => {
      const id = String(r?.id || r || '').trim();
      if (!id) return null;
      const meta = describeTmdbMirrorInfo(id, r?.origin || '');
      const existing = routeStates.get(id);
      if (existing) {
        if (r?.kind) existing.kind = String(r.kind);
        if (r?.origin) existing.origin = String(r.origin);
        if (r?.label) existing.label = String(r.label);
        if (typeof r?.official === 'boolean') existing.official = r.official;
        return existing;
      }
      const created = {
        id,
        kind: String(r?.kind || meta.kind || 'mirror'),
        origin: String(r?.origin || ''),
        label: String(r?.label || meta.label || id),
        official: typeof r?.official === 'boolean' ? r.official : Boolean(meta.official),
        status: 'unknown',
        latencyMs: 0,
        lastOkAt: 0,
        lastFailAt: 0,
        lastCheckedAt: 0,
        blockedUntil: 0,
        okCount: 0,
        failCount: 0,
        lastError: ''
      };
      routeStates.set(id, created);
      routeOrder.push(id);
      return created;
    };

    const setRoutes = routesList => {
      const nextIds = [];
      (Array.isArray(routesList) ? routesList : []).forEach(r => {
        const rec = ensureRoute(r);
        if (rec && !nextIds.includes(rec.id)) nextIds.push(rec.id);
      });
      if (nextIds.length) {
        routeOrder.length = 0;
        nextIds.forEach(id => routeOrder.push(id));
      }
    };

    setRoutes(opts.routes || TMDB_API_ROUTES);
    if (preferredId && !routeStates.has(preferredId)) {
      preferredId = '';
    }

    const isRouteBlockedAt = (rec, nowMs) => Boolean(rec && rec.blockedUntil > nowMs);

    const chooseBestWorkingId = (nowMs = Date.now()) => {
      const okActive = [];
      for (const id of routeOrder) {
        const rec = routeStates.get(id);
        if (!rec || rec.status !== 'ok' || isRouteBlockedAt(rec, nowMs)) continue;
        okActive.push(rec);
      }
      if (!okActive.length) {
        return preferredId && routeStates.has(preferredId) && !isRouteBlockedAt(routeStates.get(preferredId), nowMs)
          ? preferredId
          : '';
      }
      const proxyOk = okActive.find(r => r.id === 'proxy');
      if (proxyOk) return proxyOk.id;
      const directOk = okActive.find(r => r.id === 'direct');
      if (directOk && (directOk.latencyMs <= 0 || directOk.latencyMs <= 2500)) {
        return directOk.id;
      }
      okActive.sort((a, b) => {
        if (a.official !== b.official) return a.official ? -1 : 1;
        const la = a.latencyMs > 0 ? a.latencyMs : Number.MAX_SAFE_INTEGER;
        const lb = b.latencyMs > 0 ? b.latencyMs : Number.MAX_SAFE_INTEGER;
        if (la !== lb) return la - lb;
        if (a.id === preferredId && b.id !== preferredId) return -1;
        if (b.id === preferredId && a.id !== preferredId) return 1;
        return 0;
      });
      return okActive[0].id;
    };

    const recordSuccess = (id, latencyMs = 0, nowMs = Date.now(), recOpts = {}) => {
      const cleanId = String(id || '').trim();
      if (!cleanId) return null;
      const rec = ensureRoute({ id: cleanId });
      if (!rec) return null;
      const ts = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
      const lat = Math.max(1, Math.round(Number(latencyMs) || 0));
      rec.status = 'ok';
      rec.latencyMs = lat;
      rec.lastOkAt = ts;
      rec.lastCheckedAt = ts;
      rec.blockedUntil = 0;
      rec.lastError = '';
      rec.okCount += 1;
      lastCheckedAt = Math.max(lastCheckedAt, ts);
      if (recOpts.promotePreferred !== false) {
        preferredId = cleanId;
      }
      return rec;
    };

    const recordFailure = (id, errorMsg = '', nowMs = Date.now(), customCooldownMs) => {
      const cleanId = String(id || '').trim();
      if (!cleanId) return null;
      const rec = ensureRoute({ id: cleanId });
      if (!rec) return null;
      const ts = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
      const cooldown = Number.isFinite(Number(customCooldownMs))
        ? Math.max(0, Number(customCooldownMs))
        : defaultCooldownMs;
      rec.status = cooldown > 0 ? 'blocked' : 'degraded';
      rec.lastFailAt = ts;
      rec.lastCheckedAt = ts;
      rec.blockedUntil = cooldown > 0 ? ts + cooldown : 0;
      rec.failCount += 1;
      rec.lastError = String(errorMsg || 'недоступно').trim().slice(0, 120);
      lastCheckedAt = Math.max(lastCheckedAt, ts);
      if (preferredId === cleanId) {
        preferredId = '';
        const alt = chooseBestWorkingId(ts);
        if (alt) preferredId = alt;
      }
      return rec;
    };

    const setPreferredId = (id, meta = {}) => {
      const cleanId = String(id || '').trim();
      if (!cleanId) {
        preferredId = '';
        return;
      }
      const rec = ensureRoute({ id: cleanId });
      if (!rec) return;
      if (Number(meta.latencyMs) > 0 && rec.latencyMs <= 0) {
        rec.latencyMs = Math.round(Number(meta.latencyMs));
      }
      if (Number(meta.updatedAt) > 0 && rec.lastOkAt <= 0) {
        rec.lastOkAt = Number(meta.updatedAt);
      }
      preferredId = cleanId;
    };

    const getSummary = (nowMs = Date.now()) => {
      const ts = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
      const routes = [];
      let onlineCount = 0;
      let degradedCount = 0;
      let blockedCount = 0;
      let unknownCount = 0;
      let hasWorkingOfficial = false;

      for (const id of routeOrder) {
        const rec = routeStates.get(id);
        if (!rec) continue;
        let effStatus = rec.status;
        if (rec.status === 'blocked' && rec.blockedUntil <= ts) {
          effStatus = 'degraded';
        }
        if (effStatus === 'ok') {
          onlineCount += 1;
          if (rec.official) hasWorkingOfficial = true;
        } else if (effStatus === 'blocked') {
          blockedCount += 1;
        } else if (effStatus === 'degraded') {
          degradedCount += 1;
        } else {
          unknownCount += 1;
        }
        routes.push({
          ...rec,
          effectiveStatus: effStatus,
          isPreferred: id === preferredId,
          cooldownRemainingSec: rec.blockedUntil > ts ? Math.ceil((rec.blockedUntil - ts) / 1000) : 0
        });
      }

      const prefRec = preferredId ? routeStates.get(preferredId) : null;
      const prefSummary = prefRec ? routes.find(r => r.id === prefRec.id) : null;
      const activeFallbackOnly = onlineCount > 0 && !hasWorkingOfficial;

      return {
        preferredId,
        preferredLabel: prefSummary ? prefSummary.label : '',
        preferredKind: prefSummary ? prefSummary.kind : '',
        preferredOfficial: prefSummary ? Boolean(prefSummary.official) : false,
        preferredLatencyMs: prefSummary ? Number(prefSummary.latencyMs || 0) : 0,
        hasWorkingOfficial,
        activeFallbackOnly,
        onlineCount,
        degradedCount,
        blockedCount,
        unknownCount,
        totalCount: routes.length,
        lastCheckedAt,
        routes
      };
    };

    return {
      setRoutes,
      setPreferredId,
      chooseBestWorkingId,
      recordSuccess,
      recordFailure,
      getSummary
    };
  }

  function formatTmdbMirrorDiagnosticsSummaryRu(apiSummary, imgSummary) {
    const api = apiSummary || { onlineCount: 0, totalCount: 0, preferredId: '', preferredLabel: '', hasWorkingOfficial: false, activeFallbackOnly: false };
    const img = imgSummary || { onlineCount: 0, totalCount: 0, preferredId: '', preferredLabel: '' };
    const apiOk = Number(api.onlineCount || 0) > 0;
    const imgOk = Number(img.onlineCount || 0) > 0;
    const warnOnlyUnofficial = apiOk && Boolean(api.activeFallbackOnly);

    const apiText = apiOk
      ? `${api.preferredLabel || api.preferredId || 'зеркало'}${api.preferredLatencyMs > 0 ? ` (${api.preferredLatencyMs} мс)` : ''}`
      : (api.preferredId ? `запомнено: ${api.preferredLabel || api.preferredId} (сейчас не отвечает)` : 'нет доступных зеркал');

    const imgText = imgOk
      ? `${img.preferredLabel || img.preferredId || 'зеркало'}${img.preferredLatencyMs > 0 ? ` (${img.preferredLatencyMs} мс)` : ''}`
      : (img.preferredId ? `запомнено: ${img.preferredLabel || img.preferredId}` : 'нет ответа от CDN');

    let statusBadge = '✓ ОК';
    if (!apiOk) statusBadge = '✕ Недоступно';
    else if (warnOnlyUnofficial) statusBadge = '⚠ Неофиц. зеркало';

    const noteText = !apiOk
      ? 'Ни один маршрут TMDB сейчас не ответил — фильмы и сериалы будут опираться на резерв (TVMaze / iTunes).'
      : warnOnlyUnofficial
        ? 'Официальный api.themoviedb.org не отвечает — каталог работает через запомненное неофициальное зеркало сообщества.'
        : 'Официальный маршрут или собственный прокси TMDB работает стабильно.';

    return {
      ok: apiOk,
      imgOk,
      warnOnlyUnofficial,
      statusBadge,
      shortDetail: `API: ${apiText} · Постеры: ${imgText}`,
      noteText
    };
  }

  const TVMAZE_GENRE_TO_RU = {
    Action: 'Боевик',
    Adventure: 'Приключения',
    Anime: 'Мультфильм',
    Comedy: 'Комедия',
    Crime: 'Криминал',
    Drama: 'Драма',
    Espionage: 'Боевик',
    Family: 'Семейный',
    Fantasy: 'Фэнтези',
    History: 'История',
    Horror: 'Ужасы',
    Legal: 'Драма',
    Medical: 'Драма',
    Music: 'Музыка',
    Mystery: 'Детектив',
    Romance: 'Мелодрама',
    'Science-Fiction': 'Фантастика',
    Supernatural: 'Фэнтези',
    Thriller: 'Триллер',
    War: 'Военный',
    Western: 'Вестерн'
  };

  function stripSimpleHtml(html) {
    return String(html || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeTvmazeShowsToCatalogItems(rawList, limit = 20) {
    if (!Array.isArray(rawList)) return [];
    const out = [];
    const seen = new Set();
    for (const entry of rawList) {
      const sh = entry && entry.show ? entry.show : entry;
      if (!sh || !sh.name) continue;
      const key = String(sh.id || sh.name);
      if (seen.has(key)) continue;
      seen.add(key);
      const poster = sh.image?.medium || sh.image?.original || '';
      const posterHi = sh.image?.original || '';
      const year = sh.premiered ? String(sh.premiered).slice(0, 4) : '';
      const rating = sh.rating && typeof sh.rating.average === 'number' && sh.rating.average > 0
        ? sh.rating.average.toFixed(1)
        : '';
      const tags = [...new Set((sh.genres || []).map(g => TVMAZE_GENRE_TO_RU[g] || '').filter(Boolean))];
      out.push({
        title: String(sh.name),
        en: String(sh.name),
        orig: String(sh.name),
        alt: '',
        isAdult: false,
        poster,
        posterFallbacks: [poster, posterHi].filter(Boolean),
        banner: posterHi,
        ongoing: sh.status === 'Running' || sh.status === 'In Development',
        upcoming: sh.status === 'In Development' || sh.status === 'To Be Determined',
        releaseStatus: sh.status || '',
        dur: Number(sh.runtime) || Number(sh.averageRuntime) || 0,
        year,
        ext: rating,
        tags,
        imdbId: sh.externals?.imdb || '',
        src: 'TVMaze',
        videoKey: Number(sh.id) > 0 ? 'tvmaze:' + Number(sh.id) : '',
        url: sh.url || '',
        desc: stripSimpleHtml(sh.summary || ''),
        category: 'Сериал'
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  const ITUNES_GENRE_TO_RU = {
    'Боевики и приключения': ['Боевик', 'Приключения'],
    'Комедии': ['Комедия'],
    'Драмы': ['Драма'],
    'Триллеры': ['Триллер'],
    'Ужасы': ['Ужасы'],
    'Фантастика и фэнтези': ['Фантастика', 'Фэнтези'],
    'Мелодрамы': ['Мелодрама'],
    'Для всей семьи и детей': ['Семейный'],
    'Мультфильмы': ['Мультфильм'],
    'Документальные': ['Документальный'],
    'Детективы': ['Детектив'],
    'Криминал': ['Криминал']
  };

  function normalizeItunesRuMoviesToCatalogItems(rawFeed, filterOpts = {}) {
    const entries = rawFeed && rawFeed.feed && Array.isArray(rawFeed.feed.entry)
      ? rawFeed.feed.entry
      : [];
    const qLow = String(filterOpts.query || '').trim().toLowerCase();
    const yrFrom = Number(filterOpts.yrFrom) || 0;
    const yrTo = Number(filterOpts.yrTo) || 0;
    const limit = Number(filterOpts.limit) || 20;
    const out = [];
    for (const e of entries) {
      const title = String(e?.['im:name']?.label || '').trim();
      if (!title) continue;
      const summary = String(e?.summary?.label || '').trim();
      const relRaw = String(e?.['im:releaseDate']?.label || '');
      const year = relRaw ? relRaw.slice(0, 4) : '';
      const yrNum = parseInt(year, 10) || 0;
      if (yrFrom && yrNum && yrNum < yrFrom) continue;
      if (yrTo && yrNum && yrNum > yrTo) continue;
      if (qLow && !title.toLowerCase().includes(qLow) && !summary.toLowerCase().includes(qLow)) continue;
      const imgs = Array.isArray(e?.['im:image']) ? e['im:image'] : [];
      const rawImg = imgs.length ? String(imgs[imgs.length - 1]?.label || '') : '';
      const hiImg = rawImg ? rawImg.replace(/\/\d+x\d+bb\.[a-z]+$/i, '/400x600bb.jpg') : '';
      const rawGenre = String(e?.category?.attributes?.label || '').trim();
      const mappedTags = ITUNES_GENRE_TO_RU[rawGenre] || (rawGenre ? [rawGenre] : []);
      const linkObj = Array.isArray(e?.link) ? e.link.find(l => l?.attributes?.href) : e?.link;
      const url = String(linkObj?.attributes?.href || '');
      const itunesId = Number(e.id?.attributes?.['im:id'] || url.match(/\/id(\d+)/)?.[1]) || 0;
      out.push({
        title,
        en: '',
        orig: title,
        alt: '',
        isAdult: false,
        poster: hiImg || rawImg,
        posterFallbacks: [hiImg, rawImg].filter(Boolean),
        banner: hiImg || rawImg,
        ongoing: false,
        upcoming: false,
        releaseStatus: 'Released',
        year,
        ext: '',
        tags: mappedTags,
        src: 'iTunes',
        videoKey: itunesId ? 'itunes:' + itunesId : '',
        url,
        desc: summary,
        category: 'Фильм'
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  function decodeFirestoreRestQueryResponse(rows) {
    if (!Array.isArray(rows)) return [];
    const docs = [];
    for (const row of rows) {
      const rawDoc = row && row.document;
      if (!rawDoc || typeof rawDoc !== 'object' || !rawDoc.name) continue;
      const parts = String(rawDoc.name).split('/');
      const id = parts[parts.length - 1] || '';
      if (!id) continue;
      const decoded = decodeFirestoreRestDocument(rawDoc);
      docs.push({
        id,
        exists: () => true,
        data: () => decoded,
        metadata: { fromCache: false }
      });
    }
    return docs;
  }

  function buildSpeculativeColdStartDocIds(uid, maxSpeculativeChunks = 1, chunkPrefix = '') {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return { profileDocId: '', chunkDocIds: [] };
    const cnt = Math.max(0, Math.min(4, Number(maxSpeculativeChunks) || 0));
    const resolvedPrefix = normalizeChunkPrefixForUid(cleanUid, chunkPrefix);
    const chunkDocIds = [];
    for (let i = 0; i < cnt; i++) {
      chunkDocIds.push(`${resolvedPrefix}${i}`);
    }
    return {
      profileDocId: `prof_${cleanUid}`,
      chunkDocIds
    };
  }

  function isFatalCloudReadError(err) {
    const code = String(err?.code || '').toLowerCase();
    return code.includes('resource-exhausted') || code.includes('permission-denied');
  }

  // Быстрая гонка чтения Firestore SDK vs REST: не ждёт 20 секунд при подвисании WebChannel
  function runHedgedCloudRead(sdkFn, restFn, opts = {}) {
    const hedgeDelayMs = Math.max(0, Number(opts.hedgeDelayMs ?? 750));
    const canRest = typeof restFn === 'function';
    const isValidSnap = typeof opts.isValidResult === 'function'
      ? opts.isValidResult
      : (val => Boolean(val));

    if (!canRest) {
      return Promise.resolve().then(() => sdkFn()).then(result => ({ result, winner: 'sdk' }));
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let restStarted = false;
      let hedgeTimer = /** @type {ReturnType<typeof setTimeout> | number} */ (0);
      let pending = 1;
      let lastErr = null;

      const finishOk = (result, winner) => {
        if (settled) return;
        settled = true;
        clearTimeout(hedgeTimer);
        resolve({ result, winner });
      };

      const finishErr = err => {
        if (settled) return;
        settled = true;
        clearTimeout(hedgeTimer);
        reject(err || new Error('Firestore read failed'));
      };

      const onBranchFail = err => {
        if (settled) return;
        if (isFatalCloudReadError(err)) {
          finishErr(err);
          return;
        }
        if (err) lastErr = err;
        pending--;
        if (!restStarted) {
          startRest();
          return;
        }
        if (pending <= 0) {
          finishErr(lastErr);
        }
      };

      const startRest = () => {
        if (settled || restStarted) return;
        restStarted = true;
        clearTimeout(hedgeTimer);
        pending++;
        Promise.resolve().then(() => restFn()).then(
          val => {
            if (isValidSnap(val)) {
              finishOk(val, 'rest');
            } else {
              onBranchFail(null);
            }
          },
          err => onBranchFail(err)
        );
      };

      if (hedgeDelayMs === 0) {
        startRest();
      } else {
        hedgeTimer = setTimeout(startRest, hedgeDelayMs);
      }

      Promise.resolve().then(() => sdkFn()).then(
        val => {
          if (isValidSnap(val)) {
            finishOk(val, 'sdk');
          } else {
            onBranchFail(null);
          }
        },
        err => onBranchFail(err)
      );
    });
  }

  function formatRussianTitleCount(n) {
    const num = Math.max(0, Math.floor(Number(n) || 0));
    const mod100 = num % 100;
    const mod10 = num % 10;
    if (mod100 >= 11 && mod100 <= 14) return `${num} тайтлов`;
    if (mod10 === 1) return `${num} тайтл`;
    if (mod10 >= 2 && mod10 <= 4) return `${num} тайтла`;
    return `${num} тайтлов`;
  }

  function getDataModalActionDialogConfig(actionKey, ctx = {}) {
    const itemCount = Math.max(0, Math.floor(Number(ctx.itemCount) || 0));
    const pendingCount = Math.max(0, Math.floor(Number(ctx.pendingCount) || 0));
    const isLocal = Boolean(ctx.isLocal);
    const isOnline = ctx.isOnline !== false;

    switch (actionKey) {
      case 'universalImport':
        return {
          title: '📂 Загрузить файл в коллекцию',
          message:
            'Откроется выбор файла на твоём устройстве (Anixart, CSV/таблица, JSON, XML, Кинопоиск).\n\n' +
            'Что делает эта кнопка: сначала откроется окно предпросмотра с проверкой повторов и выбором категорий. ' +
            'Текущие записи сами по себе не удалятся — при загрузке полного бэкапа (.json) ты сам выберешь, добавить его к коллекции или заменить её.',
          okLabel: 'Выбрать файл',
          danger: false,
          canProceed: true
        };
      case 'exportBackup':
        return {
          title: '⬇ Скачать резервную копию (.json)',
          message: itemCount > 0
            ? `В JSON войдут коллекция (${formatRussianTitleCount(itemCount)}), подборки, заметки и настройки профиля. Сетевые картинки сохранятся ссылками.\n\n` +
              'Файл не зашифрован. Храни его в защищённом месте. После загрузки нажми «Проверить файл».'
            : 'Твоя коллекция сейчас пуста — в файле пока нечего сохранять.',
          okLabel: itemCount > 0 ? 'Скачать файл' : 'Понятно',
          danger: false,
          canProceed: itemCount > 0
        };
      case 'restoreSafetyBackup':
        return {
          title: '🛟 Восстановить из страховочной копии',
          message:
            'Загрузит автоматически сохранённую резервную копию из локальной памяти этого браузера в окно предпросмотра.\n\n' +
            'Что делает эта кнопка: добавит только недостающие тайтлы, а все твои текущие записи останутся на месте.',
          okLabel: 'Продолжить',
          danger: false,
          canProceed: true
        };
      case 'cleanupAndEnrich':
        return {
          title: '🧹 Навести порядок в коллекции',
          message:
            'Запустит проверку в два шага:\n' +
            '1. Найдёт возможные дубликаты и покажет их на экране — без твоего подтверждения ничего не удалится.\n' +
            '2. В фоне догрузит недостающие обложки, описания и связи с каталогом для записей, у которых их нет.',
          okLabel: 'Продолжить',
          danger: false,
          canProceed: true
        };
      case 'cloudSync': {
        if (isLocal) {
          return {
            title: '⇄ Сверка с облаком недоступна',
            message:
              'Сейчас включён локальный режим без аккаунта — коллекция хранится только в памяти этого браузера.\n\n' +
              'Чтобы сохранять и сверять коллекцию между телефоном и компьютером, войди в аккаунт Google или по почте.',
            okLabel: 'Понятно',
            danger: false,
            canProceed: false
          };
        }
        const pendingNote = pendingCount > 0
          ? ` (сейчас ждут отправки: ${pendingCount})`
          : '';
        const offlineNote = !isOnline
          ? '\n\n⚠ Сейчас нет подключения к интернету — при запуске мы просто проверим сеть и сохраним локальные правки.'
          : '';
        return {
          title: '⇄ Сверить коллекцию с облаком',
          message:
            'Выполнит безопасную двустороннюю сверку между этим устройством и облаком:\n' +
            '1. Скачает свежие изменения из облака (например, добавленные на другом устройстве) и объединит с твоей коллекцией.\n' +
            `2. Отправит в облако несохранённые правки с этого устройства${pendingNote}.\n\n` +
            'Никакие тайтлы при этом не удалятся и не перезапишутся пустым списком.' +
            offlineNote,
          okLabel: 'Сверить сейчас',
          danger: false,
          canProceed: true
        };
      }
      case 'cloudDiag':
        return {
          title: '🩺 Проверка облака и зеркал TMDB',
          message:
            'Проверит связь с базой данных Firebase и каталогом фильмов:\n' +
            '• чтение твоих документов из облака и проверку профиля;\n' +
            '• запись и мгновенное удаление одного временного тестового документа;\n' +
            '• самопроверку парсеров импорта и мониторинг доступности зеркал TMDB (API и постеры) с запоминанием рабочего зеркала.\n\n' +
            'Твоя коллекция и настройки профиля при этом не изменятся.',
          okLabel: 'Запустить проверку',
          danger: false,
          canProceed: true
        };
      default:
        return {
          title: 'Подтверждение действия',
          message: 'Продолжить выполнение выбранного действия?',
          okLabel: 'Продолжить',
          danger: false,
          canProceed: true
        };
    }
  }

  function getProfileCardStyleHint(cardStyle) {
    const key = String(cardStyle || '').trim();
    if (key === 'sharp') {
      return 'Убирает скругления у карточек и постеров — более строгая сетка.';
    }
    if (key === 'minimal') {
      return 'Скрывает теги и заметки на карточках — остаются только постер, название и прогресс.';
    }
    return 'Скруглённые карточки со всеми тегами, жанрами и твоими заметками.';
  }

  function getProfileBgAllHint(bgAll, hasCoverOrGradient) {
    const enabled = Boolean(bgAll);
    const hasBg = Boolean(hasCoverOrGradient);
    if (enabled && !hasBg) {
      return {
        text: 'Обложка или градиент пока не выбраны — выбери их выше, иначе фон сайта останется стандартным.',
        warn: true
      };
    }
    if (enabled && hasBg) {
      return {
        text: 'Выбранная обложка или градиент растянутся на задний план всех страниц с мягким затемнением.',
        warn: false
      };
    }
    return {
      text: 'Если включить, выбранная выше обложка или градиент станут мягко затемнённым фоном на всех страницах.',
      warn: false
    };
  }

  function getThemeDescriptionHint(themeKey) {
    const key = String(themeKey || '').trim();
    switch (key) {
      case 'black':
        return 'Глубокий чёрный фон для OLED-экранов и максимального контраста. Сохраняется в аккаунте.';
      case 'white':
        return 'Светлая тема для дневного чтения и яркого освещения. Сохраняется в аккаунте.';
      case 'neon':
        return 'Тёмно-фиолетовая палитра с яркими акцентами. Сохраняется в аккаунте.';
      case 'mocha':
        return 'Тёплая кофейная тёмная тема с мягким контрастом для глаз. Сохраняется в аккаунте.';
      default:
        return 'Тёмная тема с мягкой глубиной и полупрозрачными панелями. Сохраняется в аккаунте.';
    }
  }

  function formatLastActivityTimestampRu(tsMs, nowMs = Date.now(), emptyFallback = 'ещё не выполнялась') {
    const ts = Number(tsMs || 0);
    if (!Number.isFinite(ts) || ts <= 0) return String(emptyFallback || 'ещё не было');
    const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    const diff = now - ts;
    if (diff >= 0 && diff < 60000) return 'только что';

    const d = new Date(ts);
    const n = new Date(now);
    const pad2 = x => String(x).padStart(2, '0');
    const timePart = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

    const startOfDay = dt => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
    const dayDiff = Math.round((startOfDay(n) - startOfDay(d)) / 86400000);
    if (dayDiff === 0) return `сегодня в ${timePart}`;
    if (dayDiff === 1) return `вчера в ${timePart}`;
    return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} в ${timePart}`;
  }

  function getCollectionRenderBatchSize(viewportWidth = 1280) {
    const w = Number(viewportWidth);
    if (Number.isFinite(w) && w > 0 && w <= 768) return 48;
    return 60;
  }

  function getCardImageLoadingStrategy(cardIndex = 0, opts = {}) {
    const idx = Math.max(0, Math.floor(Number(cardIndex) || 0));
    const isAppend = Boolean(opts && opts.isAppend);
    const isMobile = Boolean(opts && opts.isMobile);
    const eagerCount = Number.isFinite(Number(opts && opts.eagerCount))
      ? Math.max(0, Math.floor(Number(opts.eagerCount)))
      : (isMobile ? 4 : 6);
    if (isAppend) {
      return {
        loading: 'lazy',
        decoding: 'async',
        fetchPriority: 'low',
        animateEntrance: false
      };
    }
    const isEager = idx < eagerCount;
    return {
      loading: isEager ? 'eager' : 'lazy',
      decoding: 'async',
      fetchPriority: idx < 2 ? 'high' : (isEager ? 'auto' : 'low'),
      animateEntrance: idx < 12
    };
  }

  // Служебные поля коллекции меняются только вместе с её содержимым.
  const COLLECTION_META = ['colStorageV2', 'colChunkPrefix', 'colChunkCount', 'colChunkRev',
    'colChunkWriter', 'colRev', 'colCount', 'colClearedRev', 'schemaMigratedV4'];

  function profileWithoutCollectionFields(profile) {
    const out = { ...profile };
    for (const key of COLLECTION_META) delete out[key];
    return out;
  }

  function collectionVersion(profile) {
    const p = profile || {};
    return {
      colStorageV2: Boolean(p.colStorageV2),
      colChunkPrefix: String(p.colChunkPrefix || ''),
      colChunkCount: Number(p.colChunkCount || 0),
      colChunkRev: Number(p.colChunkRev || 0),
      colChunkWriter: String(p.colChunkWriter || ''),
      colRev: Number(p.colRev || 0),
      colCount: p.colCount == null ? null : Number(p.colCount),
      colClearedRev: Number(p.colClearedRev || 0)
    };
  }

  function sameCollectionVersion(a, b) {
    const left = collectionVersion(a);
    const right = collectionVersion(b);
    return Object.keys(left).every(key => left[key] === right[key]);
  }

  const IGNORED_SYNC_FIELDS = new Set(['dirty', '_docId', '_syncBase', '_noteVariants', '_normCache',
    '_knownStatusFromImport', 'lastLinkAttempt', 'userId', 'updatedAt', 'kind', 'archived',
    '_posterInIdb', '_badgeInIdb', '__proto__', 'prototype', 'constructor']);

  function sameField(a, b) {
    if (a === b) return true;
    if (a == null || b == null) {
      // При упаковке пустые поля, нулевой прогресс и снятые флажки пропускаются.
      const other = a ?? b;
      return other == null || other === '' || other === 0 || other === false ||
        (Array.isArray(other) && other.length === 0);
    }
    return typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b);
  }

  function changedItemFields(item, base) {
    const keys = new Set([...Object.keys(item || {}), ...Object.keys(base || {})]);
    return [...keys].filter(k => !IGNORED_SYNC_FIELDS.has(k) && !sameField(item?.[k], base?.[k]));
  }

  // В очереди удаления нужен только признак изменения, без копии текста и постеров.
  // Учитываем все символы, пропускаем те же пустые и служебные поля, что при сверке.
  function itemSyncFingerprint(item) {
    const keys = changedItemFields(item, {}).sort();
    return fingerprintHex(JSON.stringify(keys.map(key => [key, item[key]])));
  }

  // Снимки вкладок отделены от живых записей. Сверяем также удалённые поля,
  // списки и версии заметок, даже если время правки осталось прежним.
  function tabSnapshotMatches(item, previous) {
    let count = 0;
    for (const key of Object.keys(item)) {
      if (key === '_noteVariants' ? !item[key]?.length : (key !== 'updatedAt' && IGNORED_SYNC_FIELDS.has(key))) continue;
      count++;
      const a = item[key], b = previous[key];
      if (a === b && (a !== undefined || Object.hasOwn(previous, key))) continue;
      if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i])) continue;
      return false;
    }
    return count === Object.keys(previous).length;
  }

  // Копируем вложенные списки и оценки. Редактор может изменить их на месте.
  function snapshotItemFields(item) {
    const out = {};
    for (const [k, v] of Object.entries(item)) {
      if (IGNORED_SYNC_FIELDS.has(k) && k !== 'updatedAt') continue;
      out[k] = v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
    }
    return out;
  }

  // Для продолжения после закрытия браузера достаточно старых значений изменённых полей.
  function itemSyncBasePatch(item, base) {
    if (!base) return null;
    const patch = {};
    for (const k of changedItemFields(item, base)) {
      const was = base[k];
      // При очистке ручной обложки null неотличим от «фото и не было».
      // До отправки держим прежнее фото вместо удалённого, не дублируя его.
      const clearedCover = k === 'poster' && !item.poster && isManualTitleItem(item);
      patch[k] = !clearedCover && typeof was === 'string' && was.startsWith('data:image/') ? null : (was ?? null);
    }
    return patch;
  }

  // Сопоставление привязок требует общего номера базы. Совпадения названия
  // недостаточно, даже когда изначально обе правки относились к одному ID.
  function differentBindings(base, local, remote) {
    const rebound = it => it.isManual === false && (
      isManualTitleItem(base) || it.bindingUpdatedAt && it.bindingUpdatedAt !== base?.bindingUpdatedAt
    );
    if (!rebound(local) || !rebound(remote)) return false;
    return !haveSharedExternalCatalogId(local, remote) || catalogIdentityConflict(local, remote);
  }

  function reviewCopy(reason, item) {
    const copy = snapshotItemFields(item);
    if (item._noteVariants?.length) copy._noteVariants = [...item._noteVariants];
    return { reason, item: copy };
  }

  // Не переносим текст или старые номера из редактора ручной записи на
  // уже выбранное произведение. Личные поля сверяются обычным способом.
  const manualCardFields = new Set(['title', 'titleEn', 'titleOrig', 'romaji', 'alt', 'year', 'description',
    'author', 'studio', 'source', 'poster', 'category', 'subKind', 'eps', 'vols', 'volsCleared', 'dur',
    'ongoing', 'format', 'endDate', 'endYear', 'cast', 'countries',
    'extRating', 'extSrc', 'aniId', 'anilistId', 'mal', 'malId', 'mal_id', 'idMal', 'unconfirmedCatalogIds']);

  // Копия до возврата могла получить новые данные из каталога, которых не было
  // в общем снимке. Из неё допускаем только личные правки, независимо от того,
  // кто отправил первым. Две ручные версии сверяем обычным способом по полям.
  const personalSyncFields = new Set(['status', 'watchedEps', 'progressUpdatedAt', 'rewatchCount',
    'addedAt', 'completedAt', 'lastCompletedAt', 'lastActionAt', 'rating', 'criteria', 'fav', 'pin',
    'note', 'myNote', 'lists']);

  function manualVersionForSync(local, remote) {
    // В редакторе mergeItemVersions получает только поля формы без id.
    if (local.id == null || String(local.id) !== String(remote.id)) return null;
    // Старый просмотр мог сохранить номера и метаданные даже без явной привязки.
    const fromCatalog = it => !isManualTitleItem(it) || Number(it.aniId || it.anilistId) > 0 ||
      Number(it.mal || it.malId || it.mal_id || it.idMal) > 0;
    if (local.manualOnly === true && !fromCatalog(local) && fromCatalog(remote)) return local;
    if (remote.manualOnly === true && !fromCatalog(remote) && fromCatalog(local)) return remote;
    return null;
  }

  // На одном устройстве исправили общее число глав, а на другом уже прочли
  // больше. Иначе при следующей загрузке normalizeItemProgress обрежет прогресс.
  function protectManualProgress(item, local, remote) {
    if (!(item.eps > 0 && Number(item.watchedEps) > Number(item.eps)) || !isManualTitleItem(item)) return;
    const source = Number(local.eps) === Number(item.eps) ? local : remote;
    const review = reviewCopy('total', source);
    item.eps = 0;
    return review;
  }

  function keepManualMetadata(result, manual) {
    for (const key of changedItemFields(result, manual)) {
      if (personalSyncFields.has(key)) continue;
      if (Object.hasOwn(manual, key)) result[key] = manual[key];
      else delete result[key];
    }
  }

  // Пока возвращали карточку, старый клиент мог успеть объединить её со второй.
  // Сохраняем вторую запись для сравнения, не восстанавливая связь или дубль.
  function reviewNewManualLinks(base, local, remote, reviews) {
    if (!local.confirmedLinks?.length && !remote.confirmedLinks?.length) return;
    const manual = manualVersionForSync(local, remote);
    if (!manual) return;
    const other = manual === local ? remote : local;
    for (const link of other.confirmedLinks || []) {
      if (link.saved?.id == null || base?.confirmedLinks?.some(prev => String(prev.saved?.id) === String(link.saved.id))) continue;
      reviews.push(reviewCopy('deleted', link.saved));
    }
  }

  function manualEditDuringBinding(base, local, remote) {
    if (!isManualTitleItem(base)) return null;
    const draft = isManualTitleItem(local) ? local : isManualTitleItem(remote) ? remote : null;
    if (!draft) return null;
    const bound = draft === local ? remote : local;
    if (bound.isManual !== false) return null;
    const fields = changedItemFields(draft, base).filter(k => manualCardFields.has(k) &&
      !(k === 'subKind' && !base.subKind && draft.subKind === 'Манга' && base.category === 'Манга'));
    return fields.length ? { draft, bound, fields } : null;
  }

  function mergeItemVersions(base, local, remote) {
    if (differentBindings(base, local, remote)) {
      return { item: { ...remote }, changed: false, review: reviewCopy('binding', local) };
    }
    const result = { ...remote };
    const manual = manualVersionForSync(local, remote);
    const edit = manual ? null : manualEditDuringBinding(base, local, remote);
    const localWinsTie = Number(local.updatedAt || 0) >= Number(remote.updatedAt || 0);
    // Время оценки не датирует прогресс. Для старых клиентов без метки
    // оставляем оба значения до выбора пользователя.
    const progressTime = it => it.progressUpdatedAt !== base.progressUpdatedAt ? Number(it.progressUpdatedAt) || 0 : 0;
    const progressChanged = it => !sameField(it.watchedEps, base.watchedEps);
    const bothProgress = base.id != null && progressChanged(local) && progressChanged(remote);
    const leftTime = progressTime(local), rightTime = progressTime(remote);
    const comparable = leftTime > 0 && rightTime > 0 && leftTime !== rightTime;
    // Завершение и начало нового прохода определяют смысл счётчика, даже
    // если в старой карточке ещё нет общего количества серий или даты правки.
    const status = local.status !== base.status && (remote.status === base.status || localWinsTie)
      ? local.status : remote.status;
    const changedPass = bothProgress && local.status !== remote.status &&
      (status === 'Пересматриваю' || status === 'Просмотрено/Прочитано');
    const useLocalProgress = changedPass ? status === local.status : comparable && leftTime > rightTime;
    // После выбора текста в соседней вкладке не возвращаем старые варианты
    // при следующей отметке прогресса. Новые правки по-прежнему сравниваем.
    const resolved = base._noteVariants?.length && (!local._noteVariants?.length || !remote._noteVariants?.length);
    const variants = new Set(resolved ? [] : [
      ...(Array.isArray(local._noteVariants) ? local._noteVariants : []),
      ...(Array.isArray(remote._noteVariants) ? remote._noteVariants : [])
    ].filter(v => typeof v === 'string'));
    if (resolved) delete result._noteVariants;
    for (const key of changedItemFields(local, base)) {
      const left = local[key], right = remote[key], was = base[key];
      if (sameField(left, right)) continue;
      if (bothProgress && (key === 'watchedEps' || key === 'progressUpdatedAt')) {
        if (!useLocalProgress) continue;
      } else if (!sameField(right, was)) {
        if (key === 'myNote') {
          variants.add(String(right ?? ''));
        } else if (key === 'confirmedLinks') {
          // Связи добавляются и снимаются независимо. Отмена на одном устройстве
          // не должна пропасть при добавлении другой связи на втором.
          const index = links => new Map((links || []).map(link => [
            link.saved ? 'saved:' + link.saved.id : JSON.stringify(link.card), link
          ]));
          const previous = index(was), localLinks = index(left), remoteLinks = index(right);
          const links = new Map([...remoteLinks, ...localLinks]);
          for (const id of previous.keys()) {
            if (!remoteLinks.has(id) || !localLinks.has(id)) links.delete(id);
          }
          if (links.size) result[key] = [...links.values()];
          else delete result[key];
          continue;
        } else if (key === 'lists' || key === 'tags') {
          // Упаковка пропускает пустой массив. Удаление прежних значений
          // совместимо с добавлением новых на другом устройстве.
          const previous = new Set(Array.isArray(was) ? was : []);
          const localSet = new Set(Array.isArray(left) ? left : []);
          const remoteSet = new Set(Array.isArray(right) ? right : []);
          result[key] = [...new Set([...remoteSet, ...localSet])].filter(v => !previous.has(v) || (localSet.has(v) && remoteSet.has(v)));
          continue;
        } else if (key === 'criteria' && left && right && typeof left === 'object' && typeof right === 'object') {
          const criteria = { ...right };
          for (const field of changedItemFields(left, was || {})) {
            if (!sameField(right[field], was?.[field]) && !localWinsTie) continue;
            if (Object.hasOwn(left, field)) criteria[field] = left[field];
            else delete criteria[field];
          }
          result[key] = criteria;
          continue;
        } else if (!localWinsTie) continue;
      }
      if (Object.hasOwn(local, key)) result[key] = left;
      else delete result[key];
    }
    if (variants.size) {
      if (!resolved && local._noteVariants?.length) {
        variants.add(String(result.myNote ?? ''));
        result.myNote = local.myNote || '';
      }
      variants.delete(String(result.myNote ?? ''));
      if (variants.size) result._noteVariants = [...variants];
      else delete result._noteVariants;
    }
    if (edit) {
      for (const key of edit.fields) {
        if (Object.hasOwn(edit.bound, key)) result[key] = edit.bound[key];
        else delete result[key];
      }
    }
    if (manual) keepManualMetadata(result, manual);
    const totalReview = local.id != null && protectManualProgress(result, local, remote);
    const changed = changedItemFields(result, remote).length > 0;
    if (changed) result.updatedAt = Math.max(Number(remote.updatedAt || 0) + 1, Number(local.updatedAt || 0));
    const tiedProgress = bothProgress && !changedPass && !comparable &&
      !sameField(local.watchedEps, remote.watchedEps);
    const review = edit ? reviewCopy('manual', edit.draft) : tiedProgress ? reviewCopy('progress', local) : totalReview || undefined;
    return { item: result, changed, review };
  }

  // Согласование двух вкладок. Если исходная строка исчезла только с одной
  // стороны, неизменённая копия из другой вкладки не возвращает её назад.
  function mergeTabCollection(baseById, localList, storedList, reviews = []) {
    const byId = new Map(storedList.map(item => [String(item.id), item]));
    const out = [];
    for (const local of localList) {
      const key = String(local.id);
      const base = baseById.get(key);
      const stored = byId.get(key);
      byId.delete(key);
      if (!stored) {
        if (!base) out.push(local);
        else if (changedItemFields(local, base).length) reviews.push(reviewCopy('deleted', local));
        continue;
      }
      reviewNewManualLinks(base, local, stored, reviews);
      if (!base) {
        const newer = local.dirty || Number(local.updatedAt) >= Number(stored.updatedAt) ? local : stored;
        const manual = manualVersionForSync(local, stored);
        const item = manual ? { ...newer } : newer;
        if (manual) keepManualMetadata(item, manual);
        const review = manual && protectManualProgress(item, local, stored);
        if (review) reviews.push(review);
        out.push(item);
        continue;
      }
      const merged = mergeItemVersions(base, local, stored);
      if (merged.review) reviews.push(merged.review);
      const item = merged.item;
      if (local.dirty && (merged.changed || item._noteVariants?.length)) {
        item.dirty = true;
        if (local._syncBase) item._syncBase = { ...stored._syncBase, ...local._syncBase };
      } else if (!local.dirty && !item._noteVariants?.length && !changedItemFields(stored, base).length) {
        delete item.dirty;
        delete item._syncBase;
      }
      out.push(item);
    }
    for (const [id, stored] of byId) {
      const base = baseById.get(id);
      if (!base) out.push(stored);
      else if (changedItemFields(stored, base).length) reviews.push(reviewCopy('deleted', stored));
    }
    return out;
  }

  function mergeDirtyItemWithRemote(localItem, remoteItem, base = null) {
    if (!localItem && !remoteItem) return { item: null, winner: 'remote', needsPush: false };
    if (!remoteItem) {
      return { item: { ...localItem, dirty: true }, winner: 'local', needsPush: true };
    }
    if (!localItem) {
      const cleanRemote = { ...remoteItem };
      delete cleanRemote.dirty;
      return { item: cleanRemote, winner: 'remote', needsPush: false };
    }

    if (base || localItem._noteVariants?.length) {
      const { item, changed, review } = mergeItemVersions(base || remoteItem, localItem, remoteItem);
      if (changed || item._noteVariants?.length) {
        item.dirty = true;
        item._syncBase = itemSyncBasePatch(item, remoteItem);
        return { item, winner: 'merged', needsPush: true, review };
      }
      delete item.dirty;
      delete item._syncBase;
      return { item, winner: 'remote', needsPush: false, review };
    }

    // У старой очереди иногда нет исходного снимка. Не достраиваем поля
    // одной явно выбранной привязки номерами другого произведения.
    if (differentBindings(null, localItem, remoteItem)) {
      return { item: { ...remoteItem }, winner: 'remote', needsPush: false, review: reviewCopy('binding', localItem) };
    }
    const localTs = Number(localItem.updatedAt || 0);
    const remoteTs = Number(remoteItem.updatedAt || 0);
    const metaScalarKeys = [
      'poster', 'aniId', 'mal', 'shikiId', 'tmdb', 'imdbId', 'mdId',
      'orig', 'ru', 'en', 'year', 'total', 'totalVol', 'desc', 'description',
      'studio', 'author', 'country', 'format', 'runtime', 'episodeDuration'
    ];
    const metaArrayKeys = ['posterFallbacks', 'genres', 'seasons'];
    const isEmptyVal = v => v === undefined || v === null || (typeof v === 'string' && !v.trim()) || v === 0;

    const manual = manualVersionForSync(localItem, remoteItem);
    const fillRemoteMetadata = !manual && !isManualTitleItem(remoteItem);
    const backfillCatalogMeta = (target, donor) => {
      if (manual) return keepManualMetadata(target, manual);
      if (isManualTitleItem(target)) return;
      for (const k of metaScalarKeys) {
        if (isEmptyVal(target[k]) && !isEmptyVal(donor[k])) {
          target[k] = donor[k];
        }
      }
      for (const k of metaArrayKeys) {
        if ((!Array.isArray(target[k]) || target[k].length === 0) && Array.isArray(donor[k]) && donor[k].length > 0) {
          target[k] = donor[k].slice();
        }
      }
    };

    if (localTs >= remoteTs) {
      const merged = { ...localItem, dirty: true };
      backfillCatalogMeta(merged, remoteItem);
      const review = protectManualProgress(merged, localItem, remoteItem);
      return { item: merged, winner: 'local', needsPush: true, ...(review && { review }) };
    }

    // Удалённая версия новее по updatedAt: берём её базой, но не теряем дополняющие офлайн-поля (заметку, теги, подборки, оценку, критерии, обложку), если в облачной версии они пустые
    const merged = { ...remoteItem };
    delete merged.dirty;
    let contributed = false;

    const localPoster = String(localItem.poster || '').trim();
    const remotePoster = String(merged.poster || '').trim();
    if (fillRemoteMetadata && !remotePoster && localPoster) {
      merged.poster = localItem.poster;
      contributed = true;
    }
    backfillCatalogMeta(merged, localItem);

    if (!String(merged.note || '').trim() && String(localItem.note || '').trim()) {
      merged.note = localItem.note;
      contributed = true;
    }
    if (!String(merged.myNote || '').trim() && String(localItem.myNote || '').trim()) {
      merged.myNote = localItem.myNote;
      contributed = true;
    }
    if (!(Number(merged.rating) > 0) && Number(localItem.rating) > 0) {
      merged.rating = localItem.rating;
      contributed = true;
    }
    if (fillRemoteMetadata && (!Array.isArray(merged.tags) || merged.tags.length === 0) && Array.isArray(localItem.tags) && localItem.tags.length > 0) {
      merged.tags = localItem.tags.slice();
      contributed = true;
    }
    if ((!Array.isArray(merged.lists) || merged.lists.length === 0) && Array.isArray(localItem.lists) && localItem.lists.length > 0) {
      merged.lists = localItem.lists.slice();
      contributed = true;
    }
    const remoteHasCriteria = merged.criteria && typeof merged.criteria === 'object' && Object.keys(merged.criteria).length > 0;
    const localHasCriteria = localItem.criteria && typeof localItem.criteria === 'object' && Object.keys(localItem.criteria).length > 0;
    if (!remoteHasCriteria && localHasCriteria) {
      merged.criteria = { ...localItem.criteria };
      contributed = true;
    }

    const review = protectManualProgress(merged, localItem, remoteItem);
    if (review || contributed || (manual && changedItemFields(merged, remoteItem).length)) {
      merged.dirty = true;
      merged.updatedAt = Math.max(remoteTs + 1, localTs);
      return { item: merged, winner: 'merged', needsPush: true, ...(review && { review }) };
    }
    return { item: merged, winner: 'remote', needsPush: false };
  }

  function mergeCloudListWithDirtyLocal(remoteList, localList, baseById = new Map(), verified = true) {
    const out = (Array.isArray(remoteList) ? remoteList : []).map(it => (it && typeof it === 'object' ? { ...it } : it));
    const idxById = new Map();
    out.forEach((it, idx) => {
      if (it && it.id !== undefined && it.id !== null) idxById.set(String(it.id), idx);
    });
    const dirtyLocals = (Array.isArray(localList) ? localList : []).filter(x => x?.dirty || x?._noteVariants?.length);
    let dirtyStillPendingCount = 0;
    let localWinsCount = 0;
    let mergedCount = 0;
    let remoteWinsCount = 0;
    let addedLocalCount = 0;
    const reviews = [];
    const missing = [];

    for (const dIt of dirtyLocals) {
      if (dIt.id === undefined || dIt.id === null) continue;
      const key = String(dIt.id);
      if (idxById.has(key)) {
        const idx = idxById.get(key);
        reviewNewManualLinks(baseById.get(key), dIt, out[idx], reviews);
        const res = mergeDirtyItemWithRemote(dIt, out[idx], baseById.get(key));
        if (res.review) reviews.push(res.review);
        if (res.item) out[idx] = res.item;
        if (res.winner === 'local') localWinsCount++;
        else if (res.winner === 'merged') mergedCount++;
        else remoteWinsCount++;
        if (res.needsPush) dirtyStillPendingCount++;
      } else missing.push(dIt);
    }

    // Учитываем и явную отмену связи в этой же пачке, независимо от порядка.
    const linked = new Set();
    if (missing.length) {
      for (const owner of out) {
        for (const link of owner?.confirmedLinks || []) {
          if (link.saved?.id != null) linked.add(String(link.saved.id));
        }
      }
    }
    for (const dIt of missing) {
      const key = String(dIt.id);
      if (linked.has(key) || (verified && baseById.has(key))) {
        // Исходная запись исчезла из подтверждённого списка. Офлайн-правка
        // не является ни новым добавлением, ни командой отмены объединения.
        reviews.push(reviewCopy('deleted', dIt));
      } else if (!idxById.has(key)) {
        idxById.set(key, out.length);
        out.push({ ...dIt, dirty: true });
        addedLocalCount++;
        dirtyStillPendingCount++;
      }
    }

    return {
      items: out,
      reviews,
      dirtyStillPendingCount,
      localWinsCount,
      mergedCount,
      remoteWinsCount,
      addedLocalCount
    };
  }

  function hasUncommittedCollectionMutations(opts) {
    const {
      committedIds = [],
      committedTsMap = null,
      liveItems = [],
      livePendingDeletes = [],
      committedPendingDeletes = []
    } = opts || {};

    const committedIdSet = committedIds instanceof Set
      ? committedIds
      : new Set((Array.isArray(committedIds) ? committedIds : []).map(String));
    const committedDelSet = committedPendingDeletes instanceof Set
      ? committedPendingDeletes
      : new Set((Array.isArray(committedPendingDeletes) ? committedPendingDeletes : []).map(String));
    const liveList = Array.isArray(liveItems) ? liveItems : [];
    const liveIdSet = new Set();

    for (const it of liveList) {
      if (!it || it.id === undefined || it.id === null) continue;
      const idStr = String(it.id);
      liveIdSet.add(idStr);
      if (!committedIdSet.has(idStr)) return true;
      if (it.dirty) {
        const committedTs = committedTsMap instanceof Map
          ? committedTsMap.get(idStr)
          : (committedTsMap && typeof committedTsMap === 'object' ? committedTsMap[idStr] : undefined);
        if (!shouldClearDirtyAfterCommit(it.updatedAt, committedTs)) return true;
      }
    }
    for (const cid of committedIdSet) {
      if (!liveIdSet.has(cid)) return true;
    }
    for (const delId of (Array.isArray(livePendingDeletes) ? livePendingDeletes : [])) {
      if (delId != null && !committedDelSet.has(String(delId))) return true;
    }
    return false;
  }

  function shouldReconcileBeforeCloudFlush(opts) {
    const {
      hasPendingChanges = false,
      isOnline = true,
      isCloudBlocked = false,
      reason = 'online',
      hiddenDurationMs = 0
    } = opts || {};

    if (!isOnline || isCloudBlocked) {
      return { action: 'none' };
    }
    if (reason === 'online') {
      return { action: hasPendingChanges ? 'reconcile_then_flush' : 'pull_if_remote_newer' };
    }
    if (reason === 'visible' || reason === 'pageshow') {
      const dur = Math.max(0, Number(hiddenDurationMs || 0));
      if (hasPendingChanges) {
        return { action: dur >= 15000 ? 'reconcile_then_flush' : 'flush_only' };
      }
      if (dur >= 30000) {
        return { action: 'pull_if_remote_newer' };
      }
      return { action: 'none' };
    }
    return { action: hasPendingChanges ? 'flush_only' : 'none' };
  }

  function computePageExitFlushPlan(opts) {
    const {
      isCloudUser = false,
      isCloudBlocked = false,
      isInitialSyncDone = false,
      isInitialSyncBlocked = false,
      chunkStorageEnabled = true,
      hasPendingLocalItems = false,
      hasPendingLocalProf = false,
      hasChunkTimer = false,
      hasDirtyItems = false,
      hasPendingDeletes = false,
      hasDirtyChunks = false,
      hasDirtyProf = false,
      hasUiSyncTimer = false,
      hasLegacyTimers = false,
      inFlightCloudOps = 0
    } = opts || {};

    const canCloudWrite = Boolean(isCloudUser && !isCloudBlocked && isInitialSyncDone && !isInitialSyncBlocked);
    const hasCollectionPending = Boolean(hasChunkTimer || hasDirtyItems || hasPendingDeletes || hasDirtyChunks);
    const hasProfPending = Boolean(hasDirtyProf || hasUiSyncTimer);
    const flushChunksNow = Boolean(canCloudWrite && chunkStorageEnabled && hasCollectionPending);
    const flushLegacyNow = Boolean(canCloudWrite && !chunkStorageEnabled && (hasLegacyTimers || hasDirtyItems || hasPendingDeletes));
    const flushProfCloudNow = Boolean(canCloudWrite && hasProfPending && !flushChunksNow);

    return {
      flushLocalItems: Boolean(hasPendingLocalItems || hasDirtyItems),
      flushLocalProf: Boolean(hasPendingLocalProf || hasUiSyncTimer),
      markProfDirty: Boolean(isCloudUser && hasUiSyncTimer),
      flushChunksNow,
      flushLegacyNow,
      flushProfCloudNow,
      shouldWarnBeforeUnload: Boolean(
        isCloudUser && (Number(inFlightCloudOps || 0) > 0 || hasCollectionPending || hasProfPending || hasLegacyTimers)
      )
    };
  }

  function evaluateLogoutPreFlightPlan(opts) {
    const {
      hasUser = true,
      isLocalUser = false,
      pendingTotal = 0,
      dirtyItems = 0,
      pendingDeletes = 0,
      dirtyProf = false,
      dirtyChunks = false,
      hasPendingTimers = false,
      isOnline = true,
      isCloudBlocked = false,
      itemCount = 0
    } = opts || {};

    if (!hasUser) {
      return {
        mode: 'none',
        needsPrompt: false,
        hasPendingQueue: false,
        canAttemptFlush: false,
        canDownloadBackup: false,
        shouldFlushLocalBeforeKeepLogout: false,
        warnBeforeWipeUnsynced: false
      };
    }

    const total = Math.max(0, Number(pendingTotal) || 0)
      || (Math.max(0, Number(dirtyItems) || 0) + Math.max(0, Number(pendingDeletes) || 0) + (dirtyProf ? 1 : 0) + (dirtyChunks ? 1 : 0));
    const itemsCnt = Math.max(0, Number(itemCount) || 0);

    if (isLocalUser) {
      return {
        mode: 'local_confirm',
        needsPrompt: true,
        hasPendingQueue: false,
        canAttemptFlush: false,
        canDownloadBackup: itemsCnt > 0,
        shouldFlushLocalBeforeKeepLogout: Boolean(hasPendingTimers || itemsCnt > 0),
        warnBeforeWipeUnsynced: false
      };
    }

    const hasPendingQueue = total > 0;
    return {
      mode: hasPendingQueue ? 'cloud_pending' : 'cloud_clean',
      needsPrompt: true,
      hasPendingQueue,
      canAttemptFlush: Boolean(hasPendingQueue && isOnline && !isCloudBlocked),
      canDownloadBackup: itemsCnt > 0,
      shouldFlushLocalBeforeKeepLogout: Boolean(hasPendingTimers || hasPendingQueue || itemsCnt > 0),
      warnBeforeWipeUnsynced: hasPendingQueue
    };
  }

  function collectUserLocalCacheKeysToPurge(uid) {
    const effUid = String(uid || '').trim();
    if (!effUid) return { localStorageKeys: [], idbKeys: [] };
    const localStorageKeys = [
      'items_' + effUid,
      'items_' + effUid + '_meta',
      'prof_' + effUid,
      'profDirty_' + effUid,
      'colChunksDirty_' + effUid,
      'explicitEmptyDelete_' + effUid,
      'pendingCloudDeletes_' + effUid,
      'pendingCloudDeletes_' + effUid + '_meta',
      'syncReviews_' + effUid,
      'cloudSyncMeta_' + effUid,
      'cloudQuotaUntil_' + effUid,
      'lastCloudSync_' + effUid,
      'safetyBackup_' + effUid,
      'lastImportMeta_' + effUid,
      'linkAttemptsMap_' + effUid,
      'uncertainMatchesCache_' + effUid,
      'catalogLinkPending_' + effUid,
      'cloudHadSynced_' + effUid,
      'localMigrateDeclined_' + effUid,
      'localMigrateDone_' + effUid,
      'schemaMigratedV3_' + effUid,
      'schemaMigratedV4_' + effUid,
      'lastBackup_' + effUid,
      'lastBackupCount_' + effUid,
      'draft_' + effUid,
      'rndSeen_' + effUid,
      'hiddenNowWatchingId_' + effUid,
      'verifiedBackup_' + effUid,
      'weeklyAutoBackupMeta_' + effUid,
      'weeklyAutoDownloadOpt_' + effUid,
      'backupReminderSnooze_' + effUid
    ];
    const idbKeys = [
      'items_' + effUid,
      'items_' + effUid + '_meta',
      'prof_' + effUid,
      'explicitEmptyDelete_' + effUid,
      'pendingCloudDeletes_' + effUid,
      'pendingCloudDeletes_' + effUid + '_meta',
      'cloudSyncMeta_' + effUid,
      'safetyBackup_' + effUid,
      'lastImportMeta_' + effUid,
      'uncertainMatchesCache_' + effUid,
      'weeklyAutoBackups_' + effUid
    ];
    if (effUid === 'local_user') {
      localStorageKeys.push('localItems', 'localItems_meta', 'offlineItemsCache', 'prof');
      idbKeys.push('localItems', 'localItems_meta', 'prof');
    }
    return { localStorageKeys, idbKeys };
  }

  // --- A3: Надёжная синхронизация профиля, подборок и пользовательских настроек ---
  const VALID_PROFILE_THEMES = new Set(['', 'black', 'white', 'neon', 'mocha']);
  const VALID_CARD_STYLES = new Set(['', 'sharp', 'minimal']);
  const VALID_CARD_VIEWS = new Set(['grid', 'list']);

  function extractNormalizedProfileSettings(profObj) {
    const p = (profObj && typeof profObj === 'object') ? profObj : {};

    const hasTheme = p.theme !== undefined && p.theme !== null;
    const rawTheme = hasTheme ? String(p.theme).trim().toLowerCase() : '';
    const theme = VALID_PROFILE_THEMES.has(rawTheme) ? rawTheme : '';

    const hasAcc = p.acc !== undefined && p.acc !== null && p.acc !== '';
    const parsedAcc = Number(p.acc);
    const acc = (hasAcc && Number.isFinite(parsedAcc))
      ? Math.max(0, Math.min(4, Math.trunc(parsedAcc)))
      : 0;

    const rawColor = typeof p.customColor === 'string' ? p.customColor.trim() : '';
    const customColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : '';

    const rawCardStyle = typeof p.cardStyle === 'string' ? p.cardStyle.trim().toLowerCase() : '';
    const cardStyle = VALID_CARD_STYLES.has(rawCardStyle) ? rawCardStyle : '';

    const rawView = typeof p.cardView === 'string' ? p.cardView.trim().toLowerCase() : '';
    const hasCardView = VALID_CARD_VIEWS.has(rawView);
    const cardView = hasCardView ? rawView : null;

    const hasCardSize = p.cardSize !== undefined && p.cardSize !== null && p.cardSize !== '' && Number.isFinite(Number(p.cardSize));
    const cardSize = hasCardSize ? normalizeGridSize(Number(p.cardSize)) : null;

    const parsedCoverColor = Number(p.coverColor);
    const coverColor = Number.isFinite(parsedCoverColor)
      ? Math.max(0, Math.min(6, Math.trunc(parsedCoverColor)))
      : 0;

    return {
      hasTheme,
      theme,
      hasAcc,
      acc,
      customColor,
      cardStyle,
      hasCardView,
      cardView,
      hasCardSize,
      cardSize,
      bgAll: Boolean(p.bgAll),
      coverColor
    };
  }

  function orderCustomListsForDisplay(customLists, itemListNames, systemManualKey = SYSTEM_MANUAL_LIST_KEY, systemManualName = DEFAULT_MANUAL_LIST_NAME) {
    const sysKeyLow = String(systemManualKey || SYSTEM_MANUAL_LIST_KEY).trim().toLowerCase();
    const sysNameLow = String(systemManualName || DEFAULT_MANUAL_LIST_NAME).trim().toLowerCase();
    const ordered = [];
    const seen = new Set();

    const tryPush = (raw, target) => {
      const clean = String(raw || '').trim();
      if (!clean) return;
      const low = clean.toLowerCase();
      if (low === sysKeyLow || (sysNameLow && low === sysNameLow)) return;
      if (seen.has(low)) return;
      seen.add(low);
      target.push([low, clean]);
    };

    // 1. Сначала строго в пользовательском порядке из prof.customLists
    (Array.isArray(customLists) ? customLists : []).forEach(name => tryPush(name, ordered));

    // 2. Затем любые неявные подборки, встречающиеся только в тайтлах (в алфавитном порядке)
    const extra = [];
    (Array.isArray(itemListNames) ? itemListNames : []).forEach(name => tryPush(name, extra));
    extra.sort((a, b) => a[1].localeCompare(b[1], 'ru'));

    return ordered.concat(extra);
  }

  function renameCustomListInOrder(customLists, oldName, newName) {
    const cleanOld = String(oldName || '').trim();
    const cleanNew = String(newName || '').trim();
    const list = Array.isArray(customLists) ? customLists : [];
    if (!cleanNew) return list.slice();
    const oldLow = cleanOld.toLowerCase();
    const newLow = cleanNew.toLowerCase();

    const out = [];
    const seen = new Set();
    let replaced = false;

    for (const raw of list) {
      const clean = String(raw || '').trim();
      if (!clean) continue;
      const low = clean.toLowerCase();
      if (low === oldLow) {
        if (!seen.has(newLow)) {
          out.push(cleanNew);
          seen.add(newLow);
        }
        replaced = true;
      } else if (low === newLow) {
        if (!seen.has(newLow)) {
          out.push(cleanNew);
          seen.add(newLow);
        }
        replaced = true;
      } else if (!seen.has(low)) {
        out.push(clean);
        seen.add(low);
      }
    }

    if (!replaced && !seen.has(newLow)) {
      out.push(cleanNew);
    }
    return out;
  }

  function _mergeListMetaMaps(remoteMeta, localMeta) {
    const out = {};
    const keyByLower = new Map();
    const applyMap = src => {
      if (!src || typeof src !== 'object') return;
      for (const [k, v] of Object.entries(src)) {
        const cleanK = String(k || '').trim();
        if (!cleanK || !v || typeof v !== 'object') continue;
        const low = cleanK.toLowerCase();
        const prevKey = keyByLower.get(low);
        if (prevKey && prevKey !== cleanK) {
          delete out[prevKey];
        }
        keyByLower.set(low, cleanK);
        out[cleanK] = { ...(out[cleanK] || {}), ...v };
      }
    };
    applyMap(remoteMeta);
    applyMap(localMeta);
    return out;
  }

  function _mergeCustomListsPreservingOrder(primaryLists, secondaryLists) {
    const out = [];
    const seen = new Set();
    const pushArr = arr => {
      if (!Array.isArray(arr)) return;
      for (const raw of arr) {
        const clean = String(raw || '').trim();
        if (!clean) continue;
        const low = clean.toLowerCase();
        if (seen.has(low)) continue;
        seen.add(low);
        out.push(clean);
      }
    };
    pushArr(primaryLists);
    pushArr(secondaryLists);
    return out;
  }

  function mergeProfileDocsForSync(localProf, remoteProf, opts = {}) {
    const { hasLocalDirtyProf = false } = opts || {};
    const loc = (localProf && typeof localProf === 'object') ? { ...localProf } : {};
    const remRaw = (remoteProf && typeof remoteProf === 'object') ? remoteProf : {};
    const {
      isProfile: _ip,
      kind: _k,
      userId: _u,
      _docId: _d,
      statsSummary: _ss,
      friends: _fr,
      ...rem
    } = remRaw;

    const SYNC_META_KEYS = COLLECTION_META;

    if (hasLocalDirtyProf) {
      const merged = { ...loc };
      SYNC_META_KEYS.forEach(k => {
        if (rem[k] !== undefined) merged[k] = rem[k];
      });
      if (Array.isArray(rem.customLists) && rem.customLists.length) {
        merged.customLists = _mergeCustomListsPreservingOrder(loc.customLists, rem.customLists);
      }
      if (rem.listMeta && typeof rem.listMeta === 'object') {
        merged.listMeta = _mergeListMetaMaps(rem.listMeta, loc.listMeta);
      }
      if (!merged.manualFolderName && rem.manualFolderName) {
        merged.manualFolderName = rem.manualFolderName;
      }
      if (!merged.manualFolderMeta && rem.manualFolderMeta && typeof rem.manualFolderMeta === 'object') {
        merged.manualFolderMeta = { ...rem.manualFolderMeta };
      }
      if (!merged.avatar && rem.avatar) merged.avatar = rem.avatar;
      if (!merged.cover && !merged.coverColor && rem.cover) merged.cover = rem.cover;
      if (!merged.cover && !merged.coverColor && rem.coverColor) merged.coverColor = rem.coverColor;
      return { profile: merged, restoredVisuals: false };
    }

    // Чистый локальный профиль: серверная копия авторитетна, локальные устаревшие поля сбрасываем
    const baseDefault = {
      name: '',
      bio: '',
      mood: '',
      realName: '',
      bday: '',
      avatar: '',
      cover: '',
      coverColor: 0,
      bgAll: false
    };
    const merged = { ...baseDefault, ...rem };
    let restoredVisuals = false;
    if (!merged.avatar && loc.avatar) {
      merged.avatar = loc.avatar;
      restoredVisuals = true;
    }
    if (!merged.cover && loc.cover && !merged.coverColor) {
      merged.cover = loc.cover;
      restoredVisuals = true;
    }
    if (!merged.cover && !merged.coverColor && loc.coverColor) {
      merged.coverColor = loc.coverColor;
      restoredVisuals = true;
    }
    return { profile: merged, restoredVisuals };
  }

  function sanitizeProfilePayloadForFirestoreLimit(profPayload, maxBytes = 900000) {
    const limit = Math.max(10000, Number(maxBytes) || 900000);
    const out = (profPayload && typeof profPayload === 'object') ? { ...profPayload } : {};
    let strippedCover = false;
    let strippedAvatar = false;

    const measure = obj => utf8ByteLength(JSON.stringify(obj));

    if (typeof out.cover === 'string' && out.cover.startsWith('data:') && (out.cover.length > 750000 || measure(out) > limit)) {
      delete out.cover;
      strippedCover = true;
    }
    if (measure(out) > limit && typeof out.avatar === 'string' && out.avatar.startsWith('data:')) {
      delete out.avatar;
      strippedAvatar = true;
    }

    return {
      payload: out,
      strippedCover,
      strippedAvatar,
      byteLength: measure(out)
    };
  }

  // --- A4: Понятная индикация состояния синхронизации и авто-восстановление после сбоя ---
  const PENDING_AUTO_RETRY_DELAYS_MS = [5000, 15000, 30000, 60000];

  function formatPendingQueueBreakdownRu(counts) {
    const c = (counts && typeof counts === 'object') ? counts : {};
    const parts = [];
    const dirtyItems = Math.max(0, Number(c.dirtyItems) || 0);
    const pendingDeletes = Math.max(0, Number(c.pendingDeletes) || 0);
    const dirtyProf = Boolean(c.dirtyProf);
    const dirtyChunks = Boolean(c.dirtyChunks);

    if (dirtyItems > 0) parts.push(`тайтлов: ${dirtyItems}`);
    if (c.noteConflicts > 0) parts.push(`заметок для сверки: ${c.noteConflicts}`);
    if (c.pendingImages > 0) parts.push(`изображений: ${c.pendingImages}`);
    if (pendingDeletes > 0) parts.push(`удалений: ${pendingDeletes}`);
    if (dirtyProf) parts.push('настройки профиля');
    if (!parts.length && dirtyChunks) parts.push('изменения коллекции');
    return parts.join(', ');
  }

  function resolveSyncIndicatorState(opts) {
    const {
      isLocal = false,
      isManualSyncActive = false,
      isInitialLoading = false,
      isOfflineFallback = false,
      isOnline = true,
      cloudAccessError = '',
      isQuotaBlocked = false,
      isSaving = false,
      pendingTotal = 0,
      pendingBreakdown = '',
      syncBad = false,
      lastSyncLabel = ''
    } = opts || {};

    const pTotal = Math.max(0, Number(pendingTotal) || 0);
    const detailSuffix = pendingBreakdown ? ` (${pendingBreakdown})` : '';
    const lastSyncSuffix = lastSyncLabel ? ` · Последняя сверка: ${lastSyncLabel}` : '';

    if (isLocal) {
      return {
        cls: 'sync warn clickable',
        icon: '💻',
        label: 'Локально (только браузер)',
        mobileBadgeCount: 0,
        tooltip: 'Данные хранятся только в этом браузере. Нажми для подробностей',
        action: 'show_banner'
      };
    }
    if (isManualSyncActive) {
      return {
        cls: 'sync sav sync-spinning',
        icon: '⟳',
        label: 'Сверяем с облаком...',
        mobileBadgeCount: 0,
        tooltip: 'Идёт двусторонняя сверка с облаком',
        action: 'noop'
      };
    }
    if (isInitialLoading) {
      return {
        cls: 'sync sav sync-spinning',
        icon: '⟳',
        label: 'Загрузка из облака...',
        mobileBadgeCount: 0,
        tooltip: 'Идёт первичная загрузка коллекции из Firestore',
        action: 'noop'
      };
    }
    if (isOfflineFallback) {
      return {
        cls: 'sync err clickable' + (pTotal > 0 ? ' has-cnt' : ''),
        icon: '⚠',
        label: pTotal > 0 ? `Офлайн · в очереди ${pTotal}` : 'Офлайн (только локально)',
        mobileBadgeCount: pTotal,
        tooltip: pTotal > 0
          ? `Firebase SDK недоступен. Не отправлено: ${pTotal}${detailSuffix}. Отправится автоматически при восстановлении связи`
          : 'Firebase SDK недоступен, включено локальное сохранение',
        action: 'show_banner'
      };
    }
    if (!isOnline) {
      return {
        cls: 'sync err clickable' + (pTotal > 0 ? ' has-cnt' : ''),
        icon: '📡',
        label: pTotal > 0 ? `Нет сети · в очереди ${pTotal}` : 'Нет сети (локально)',
        mobileBadgeCount: pTotal,
        tooltip: pTotal > 0
          ? `Нет подключения к интернету. В очереди: ${pTotal}${detailSuffix}. Отправится автоматически при появлении сети`
          : 'Нет подключения к интернету. Изменения сохраняются в браузер',
        action: 'show_banner'
      };
    }
    if (cloudAccessError === 'resource-exhausted' || isQuotaBlocked) {
      return {
        cls: 'sync warn clickable' + (pTotal > 0 ? ' has-cnt' : ''),
        icon: '⏳',
        label: pTotal > 0 ? `Лимит · в очереди ${pTotal}` : 'Лимит Firebase (локально)',
        mobileBadgeCount: pTotal,
        tooltip: pTotal > 0
          ? `Дневной лимит запросов Spark исчерпан. В очереди: ${pTotal}${detailSuffix}`
          : 'Дневной лимит запросов Spark исчерпан. Изменения сохраняются локально',
        action: 'show_banner'
      };
    }
    if (isSaving) {
      return {
        cls: 'sync sav sync-spinning',
        icon: '⟳',
        label: 'Сохранение...',
        mobileBadgeCount: 0,
        tooltip: 'Идёт запись изменений в облако Firestore',
        action: 'noop'
      };
    }
    if (cloudAccessError === 'timeout' || cloudAccessError === 'unavailable') {
      return {
        cls: 'sync warn clickable' + (pTotal > 0 ? ' has-cnt' : ''),
        icon: '↻',
        label: pTotal > 0 ? `Отправить (${pTotal})` : 'Повторить синхронизацию',
        mobileBadgeCount: pTotal,
        tooltip: pTotal > 0
          ? `Временный сбой связи с облаком. Не отправлено: ${pTotal}${detailSuffix}. Нажми, чтобы отправить сейчас (автоповтор активен)`
          : 'Ответ Firestore задержался. Нажми, чтобы повторить синхронизацию',
        action: 'force_sync'
      };
    }
    if (cloudAccessError) {
      return {
        cls: 'sync err clickable' + (pTotal > 0 ? ' has-cnt' : ''),
        icon: '⚠',
        label: pTotal > 0 ? `Ошибка · в очереди ${pTotal}` : ('Облако: ' + cloudAccessError),
        mobileBadgeCount: pTotal,
        tooltip: `Проблема доступа к облаку (${cloudAccessError}). Нажми для повтора и подробностей`,
        action: 'show_banner'
      };
    }
    if (pTotal > 0) {
      return {
        cls: 'sync warn clickable has-cnt',
        icon: '⏳',
        label: `Отправить (${pTotal})`,
        mobileBadgeCount: pTotal,
        tooltip: `Не отправлено в облако: ${pTotal}${detailSuffix}. Нажми, чтобы отправить сейчас в 1 клик`,
        action: 'flush_pending'
      };
    }
    if (syncBad) {
      return {
        cls: 'sync err clickable',
        icon: '↻',
        label: 'Повторить сохранение',
        mobileBadgeCount: 0,
        tooltip: 'Последнее сохранение не подтверждено. Нажми, чтобы повторить синхронизацию',
        action: 'force_sync'
      };
    }
    return {
      cls: 'sync clickable',
      icon: '☁',
      label: 'Синхронизировано',
      mobileBadgeCount: 0,
      tooltip: `Все изменения в облаке${lastSyncSuffix}. Нажми, чтобы сверить коллекцию с облаком`,
      action: 'force_sync'
    };
  }

  function computePendingAutoRetryPlan(opts) {
    const {
      isCloudUser = false,
      isOnline = true,
      isOfflineFallback = false,
      isQuotaBlocked = false,
      isInitialSyncPending = false,
      hasPendingChanges = false,
      hasTransientError = false,
      attemptCount = 0,
      delaysMs = PENDING_AUTO_RETRY_DELAYS_MS
    } = opts || {};

    if (!isCloudUser) return { shouldSchedule: false, delayMs: 0, nextAttempt: 0, reason: 'not_cloud_user' };
    if (!isOnline || isOfflineFallback) return { shouldSchedule: false, delayMs: 0, nextAttempt: 0, reason: 'offline' };
    if (isQuotaBlocked) return { shouldSchedule: false, delayMs: 0, nextAttempt: 0, reason: 'quota_blocked' };
    if (isInitialSyncPending) return { shouldSchedule: false, delayMs: 0, nextAttempt: 0, reason: 'initial_sync_pending' };
    if (!hasPendingChanges && !hasTransientError) return { shouldSchedule: false, delayMs: 0, nextAttempt: 0, reason: 'nothing_pending' };

    const list = (Array.isArray(delaysMs) && delaysMs.length) ? delaysMs : PENDING_AUTO_RETRY_DELAYS_MS;
    const idx = Math.max(0, Math.trunc(Number(attemptCount) || 0));
    if (idx >= list.length) {
      return { shouldSchedule: false, delayMs: 0, nextAttempt: idx, reason: 'max_attempts_reached' };
    }
    return {
      shouldSchedule: true,
      delayMs: Math.max(500, Number(list[idx]) || 5000),
      nextAttempt: idx + 1,
      reason: 'retry_scheduled'
    };
  }

  // --- B11: Оптимизация перерисовки индикатора/баннера и кэширование подсчёта dirty-элементов ---
  function countDirtyItemsPure(list) {
    if (!Array.isArray(list) || list.length === 0) return 0;
    let cnt = 0;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (it && it.dirty) cnt++;
    }
    return cnt;
  }

  function buildSyncIndicatorRenderSignature(uiState) {
    const s = (uiState && typeof uiState === 'object') ? uiState : {};
    const badge = Math.max(0, Number(s.mobileBadgeCount) || 0);
    const badgeStr = badge > 99 ? '99+' : (badge > 0 ? String(badge) : '');
    return [
      String(s.cls || ''),
      String(s.icon || ''),
      String(s.label || ''),
      badgeStr,
      String(s.tooltip || ''),
      String(s.action || '')
    ].join('\x1f');
  }

  function resolveCloudStatusBannerState(opts) {
    const {
      hasUser = false,
      isLocal = false,
      isAuthOrInitialLoading = false,
      cloudAccessError = '',
      isQuotaBlocked = false,
      cloudQuotaBlockedUntil = 0,
      isOfflineFallback = false,
      isOnline = true,
      itemsCount = 0,
      pendingTotal = 0,
      pendingBreakdown = '',
      noteConflicts = 0,
      pendingImages = 0,
      dismissedKey = '',
      canFlush = false,
      canBackup = false,
      nowMs = Date.now()
    } = opts || {};

    if (!hasUser) {
      return {
        visible: false,
        mode: '',
        dismissKey: '',
        title: '',
        desc: '',
        showFlush: false,
        showRetry: false,
        showBackup: false,
        showDismiss: false,
        renderSig: 'hidden'
      };
    }

    const totalPending = Math.max(0, Number(pendingTotal) || 0);
    const count = Math.max(0, Number(itemsCount) || 0);
    const pendingDetailTxt = pendingBreakdown ? ` (${pendingBreakdown})` : '';
    let mode = '';
    let title = '';
    let desc = '';
    let dismissKey = '';
    let showRetry = false;
    let showFlush = false;
    let showBackup = count > 0;
    let showDismiss = false;

    if (isLocal) {
      mode = 'is-local';
      dismissKey = 'local';
      title = '💻 Локальный режим (без облачной синхронизации)';
      desc = 'Коллекция хранится только в памяти этого браузера (IndexedDB и localStorage). При очистке данных сайта без бэкапа записи пропадут.';
      showDismiss = true;
    } else if (isAuthOrInitialLoading) {
      mode = 'is-local';
      dismissKey = 'initial_loading';
      title = '☁ Загружаем коллекцию из облака...';
      desc = 'Подключаемся к серверу Firebase и подгружаем твои тайтлы и подборки. После очистки кэша это может занять несколько секунд.';
      showRetry = false;
      showFlush = false;
      showBackup = false;
      showDismiss = false;
    } else if (cloudAccessError === 'resource-exhausted' || isQuotaBlocked) {
      mode = 'is-quota';
      const quotaUntil = Number(cloudQuotaBlockedUntil) || 0;
      const nowVal = Number(nowMs) > 0 ? Number(nowMs) : Date.now();
      dismissKey = 'quota_' + Math.floor(quotaUntil / 60000);
      title = '⏳ Исчерпан дневной лимит облака Firebase (Spark)';
      let quotaWaitDetail = 'до суточного сброса (обычно ~10:00–11:00 МСК)';
      if (quotaUntil > nowVal) {
        const remainingMin = Math.max(1, Math.ceil((quotaUntil - nowVal) / 60000));
        const clockLbl = formatUtcPlus3ClockLabel(quotaUntil);
        if (remainingMin >= 60) {
          const hrs = Math.floor(remainingMin / 60);
          const mins = remainingMin % 60;
          const durTxt = mins > 0 ? `~${hrs} ч ${mins} мин` : `~${hrs} ч`;
          quotaWaitDetail = `— автоповтор отключён до сброса квоты (~${clockLbl}, ${durTxt})`;
        } else {
          quotaWaitDetail = `— автоповтор приостановлен на ~${remainingMin} мин. (до ~${clockLbl})`;
        }
      }
      desc = `Бесплатный дневной лимит Firestore (50 000 чтений / 20 000 записей) временно исчерпан ${quotaWaitDetail}.`
        + (count
          ? ` Показана локальная копия (${count} тайтлов). Все новые изменения сохраняются в этом браузере.`
          : ' Твои облачные данные не удалены — они станут доступны после сброса квоты.');
      if (totalPending > 0) desc += ` В очереди на отправку в облако: ${totalPending}${pendingDetailTxt}.`;
      showRetry = true;
      showDismiss = true;
    } else if (isOfflineFallback || !isOnline || cloudAccessError === 'unavailable') {
      mode = 'is-offline';
      dismissKey = 'offline';
      title = '📡 Нет связи с сервером Firebase (офлайн-режим)';
      desc = 'Приложение работает с локальным кэшем браузера. Новые изменения записываются локально'
        + (totalPending > 0 ? ` (ожидают синхронизации: ${totalPending}${pendingDetailTxt})` : '')
        + ' и будут отправлены в облако автоматически при восстановлении связи.';
      showRetry = true;
      showDismiss = count > 0;
    } else if (cloudAccessError === 'timeout') {
      mode = 'is-error';
      dismissKey = 'timeout';
      title = '⏱ Сервер Firebase отвечает слишком долго';
      desc = 'Запрос к облаку превысил время ожидания, но интернет активен. Локальные изменения сохранены в браузере'
        + (totalPending > 0 ? ` (в очереди: ${totalPending}${pendingDetailTxt})` : '')
        + ' — автоматический повтор уже запущен, либо нажми «Повторить» сейчас.';
      showRetry = true;
      showDismiss = true;
    } else if (cloudAccessError) {
      mode = 'is-error';
      dismissKey = 'err_' + cloudAccessError;
      title = `⚠ Облачная синхронизация ограничена (${cloudAccessError})`;
      desc = 'Показана локальная копия коллекции из памяти браузера. Новые изменения сохраняются локально'
        + (totalPending > 0 ? ` (в очереди: ${totalPending}${pendingDetailTxt})` : '') + '.';
      showRetry = true;
      showDismiss = count > 0;
    } else if (totalPending > 0) {
      mode = 'is-pending';
      dismissKey = 'pending';
      title = `⏳ Не отправлено в облако: ${totalPending}${pendingDetailTxt}`;
      desc = 'Локальные правки сохранены в браузере и готовы к отправке в Firestore в 1 клик.';
      showFlush = true;
      showDismiss = true;
    }

    const reviewNotes = noteConflicts > 0 && !isAuthOrInitialLoading;
    const reviewImages = pendingImages > 0 && !isAuthOrInitialLoading && !isLocal;
    if (reviewNotes || reviewImages) {
      if (mode === 'is-pending' || mode === 'is-local' || !mode) {
        mode = 'is-pending';
        title = reviewNotes ? (noteConflicts === 1 ? 'У заметки есть разные версии' : 'У заметок есть разные версии')
          : (pendingImages === 1 ? 'Изображение ещё не отправлено' : 'Изображения ещё не отправлены');
        desc = '';
        showFlush = !isLocal && (reviewImages || totalPending > noteConflicts);
      }
      if (reviewNotes) {
        if (noteConflicts > 1) desc += ` Проверь ${noteConflicts} ${_pluralRuWord(noteConflicts, 'заметку', 'заметки', 'заметок')}.`;
        desc += ' Выбери один вариант или сохрани все тексты.';
      }
      if (reviewImages) {
        const word = _pluralRuWord(pendingImages, 'изображение', 'изображения', 'изображений');
        desc += ` Пока только на этом устройстве — ${pendingImages} ${word}. Повтори отправку или скачай копию до выхода.`;
      }
      desc = desc.trim();
      showDismiss = false;
      dismissKey = 'sync_review';
    }

    if (!mode || (showDismiss && dismissedKey && dismissedKey === dismissKey)) {
      return {
        visible: false,
        mode: '',
        dismissKey: '',
        title: '',
        desc: '',
        showFlush: false,
        showRetry: false,
        showBackup: false,
        showDismiss: false,
        renderSig: 'hidden'
      };
    }

    const effFlush = Boolean(showFlush && canFlush);
    const effRetry = Boolean(showRetry && canFlush);
    const effBackup = Boolean(showBackup && canBackup);
    const renderSig = [
      mode,
      dismissKey,
      title,
      desc,
      effFlush ? '1' : '0',
      effRetry ? '1' : '0',
      effBackup ? '1' : '0',
      showDismiss ? '1' : '0'
    ].join('\x1f');

    return {
      visible: true,
      mode,
      dismissKey,
      title,
      desc,
      showNoteReview: reviewNotes,
      showFlush: effFlush,
      showRetry: effRetry,
      showBackup: effBackup,
      showDismiss,
      renderSig
    };
  }

  // --- Шаг 1: Метаданные сериалов TMDB, строгий матчинг импорта и идемпотентное слияние дублей ---

  function isAnimatedTvSeries(item) {
    if (!item || typeof item !== 'object') return false;
    const cat = String(item.category || '');
    const tmdbStr = String(item.tmdb || '');
    const isTv = cat === 'Сериал' || tmdbStr.startsWith('tv/');
    if (!isTv || cat === 'Аниме' || item.isTmdbAnime) return false;
    if (item.isAnimatedSeries) return true;
    const gIds = Array.isArray(item.tmdbGenreIds) ? item.tmdbGenreIds.map(Number) : [];
    if (gIds.includes(16)) {
      const lang = String(item.origLang || '').toLowerCase();
      const countries = Array.isArray(item.originCountry) ? item.originCountry.map(c => String(c).toUpperCase()) : [];
      if (lang === 'ja' || countries.includes('JP')) return false;
      return true;
    }
    const tags = Array.isArray(item.tags) ? item.tags : [];
    return tags.some(t => /^(?:мультфильм|мультсериал|анимация|animation)$/i.test(String(t || '').trim()));
  }

  function _pickTmdbEpisodeRuntime(rawDoc) {
    if (!rawDoc || typeof rawDoc !== 'object') return 0;
    const runTimes = Array.isArray(rawDoc.episode_run_time)
      ? rawDoc.episode_run_time.map(v => Math.round(Number(v) || 0)).filter(v => v > 0 && v <= 180)
      : [];
    if (runTimes.length) {
      const sorted = [...runTimes].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    }
    const lastEpRun = Math.round(Number(rawDoc.last_episode_to_air?.runtime) || 0);
    if (lastEpRun > 0 && lastEpRun <= 180) return lastEpRun;
    const nextEpRun = Math.round(Number(rawDoc.next_episode_to_air?.runtime) || 0);
    if (nextEpRun > 0 && nextEpRun <= 180) return nextEpRun;
    return 0;
  }

  function normalizeTmdbSeriesMetadata(rawDoc, explicitMediaType = '') {
    const d = rawDoc && typeof rawDoc === 'object' ? rawDoc : {};
    const inferredType = String(explicitMediaType || '').toLowerCase()
      || (Array.isArray(d.seasons) || d.number_of_seasons != null || d.number_of_episodes != null || d.first_air_date ? 'tv' : 'movie');
    const isTv = inferredType === 'tv';

    const validSeasons = isTv && Array.isArray(d.seasons)
      ? d.seasons
          .filter(s => Number(s?.season_number) > 0 && Number(s?.episode_count) > 0)
          .sort((a, b) => Number(a.season_number) - Number(b.season_number))
      : [];
    const seasonsMeta = validSeasons.map(s => ({ n: Number(s.season_number), eps: Number(s.episode_count) }));
    const sumSeasonsEps = seasonsMeta.reduce((sum, x) => sum + (Number(x.eps) || 0), 0);

    const seasons = isTv ? (Math.max(Number(d.number_of_seasons) || 0, seasonsMeta.length)) : 0;
    const eps = isTv
      ? (Number(d.number_of_episodes) > 0 ? Number(d.number_of_episodes) : sumSeasonsEps)
      : 0;
    const dur = isTv
      ? _pickTmdbEpisodeRuntime(d)
      : Math.max(0, Math.round(Number(d.runtime) || 0));

    const rawStatus = String(d.status || '').trim();
    const ongoing = isTv && (rawStatus === 'Returning Series' || rawStatus === 'In Production');
    const upcoming = rawStatus === 'Planned' || rawStatus === 'Post Production' || rawStatus === 'Rumored';
    const releaseStatus = ongoing
      ? 'RELEASING'
      : upcoming
        ? 'NOT_YET_RELEASED'
        : (rawStatus ? 'FINISHED' : '');

    const genreIds = Array.isArray(d.genres)
      ? d.genres.map(g => Number(g?.id)).filter(Boolean)
      : (Array.isArray(d.genre_ids) ? d.genre_ids.map(Number).filter(Boolean) : []);
    const originCountry = Array.isArray(d.origin_country) ? d.origin_country : [];
    const origLang = String(d.original_language || '');
    const isTmdbAnime = genreIds.includes(16) && (origLang === 'ja' || originCountry.includes('JP'));
    const isAnimatedSeries = isTv && genreIds.includes(16) && !isTmdbAnime;
    const relDate = String(d.first_air_date || d.release_date || '');
    const endDate = String(d.last_air_date || '');

    return {
      mediaType: isTv ? 'tv' : 'movie',
      category: isTv ? 'Сериал' : 'Фильм',
      format: isTv ? 'TV' : 'MOVIE',
      year: relDate.slice(0, 4),
      seasons,
      seasonsMeta: seasonsMeta.length ? seasonsMeta : undefined,
      eps,
      dur,
      ongoing,
      upcoming,
      releaseStatus,
      endDate,
      endYear: endDate ? endDate.slice(0, 4) : '',
      tmdbGenreIds: genreIds.length ? genreIds : undefined,
      origLang,
      originCountry: originCountry.length ? originCountry : undefined,
      isTmdbAnime,
      isAnimatedSeries
    };
  }

  function reconcileTvSeriesItemMetadata(item, tmdbMeta, opts = {}) {
    if (!item || typeof item !== 'object' || !tmdbMeta || typeof tmdbMeta !== 'object') {
      return { changed: false, patch: {} };
    }
    const tmdbStr = String(item.tmdb || tmdbMeta.tmdb || '');
    const isTv = tmdbMeta.mediaType === 'tv' || tmdbStr.startsWith('tv/') || tmdbMeta.category === 'Сериал';
    if (!isTv) return { changed: false, patch: {} };

    const patch = {};
    const curCat = String(item.category || '');
    if (curCat !== 'Аниме' && curCat !== 'Сериал') {
      patch.category = 'Сериал';
    }
    const curFmt = String(item.format || '').toUpperCase();
    if (curCat !== 'Аниме' && (!curFmt || curFmt === 'MOVIE' || curFmt === 'FILM')) {
      patch.format = 'TV';
    }

    const metaSeasons = Math.max(0, Math.floor(Number(tmdbMeta.seasons) || 0));
    const curSeasons = Math.max(0, Math.floor(Number(item.seasons) || 0));
    if (metaSeasons > 0 && metaSeasons !== curSeasons) {
      patch.seasons = metaSeasons;
    }

    if (Array.isArray(tmdbMeta.seasonsMeta) && tmdbMeta.seasonsMeta.length) {
      const curSmJson = JSON.stringify(item.seasonsMeta || []);
      const nextSmJson = JSON.stringify(tmdbMeta.seasonsMeta);
      if (curSmJson !== nextSmJson) {
        patch.seasonsMeta = tmdbMeta.seasonsMeta.map(s => ({ n: Number(s.n), eps: Number(s.eps) }));
      }
    }

    const metaEps = Math.max(0, Math.floor(Number(tmdbMeta.eps || tmdbMeta.episodes) || 0));
    const curEps = Math.max(0, Math.floor(Number(item.eps) || 0));
    // Исправляем ошибочные 0 или 1 эп. у многосерийных сериалов (и обновляем число серий при выходе новых)
    if (metaEps > 0 && (curEps <= 1 || metaEps > curEps || (metaSeasons > 1 && curEps < metaSeasons))) {
      patch.eps = metaEps;
    }

    const metaDur = Math.max(0, Math.round(Number(tmdbMeta.dur || tmdbMeta.duration) || 0));
    const curDur = Math.max(0, Math.round(Number(item.dur) || 0));
    const looksLikeBogusMovieRuntime = curDur === 105 || (curDur >= 85 && metaDur > 0 && metaDur <= 65);
    if (metaDur > 0 && (!curDur || looksLikeBogusMovieRuntime)) {
      patch.dur = metaDur;
    }

    if (typeof tmdbMeta.ongoing === 'boolean' && Boolean(item.ongoing) !== tmdbMeta.ongoing) {
      patch.ongoing = tmdbMeta.ongoing;
    }
    if (typeof tmdbMeta.upcoming === 'boolean' && Boolean(item.upcoming) !== tmdbMeta.upcoming) {
      patch.upcoming = tmdbMeta.upcoming;
    }
    const nextRelSt = String(tmdbMeta.releaseStatus || (tmdbMeta.status === 'RELEASING' ? 'RELEASING' : tmdbMeta.status === 'NOT_YET_RELEASED' ? 'NOT_YET_RELEASED' : tmdbMeta.status === 'FINISHED' ? 'FINISHED' : ''));
    if (nextRelSt && String(item.releaseStatus || '') !== nextRelSt) {
      patch.releaseStatus = nextRelSt;
    }

    if (tmdbMeta.isAnimatedSeries && !item.isAnimatedSeries) {
      patch.isAnimatedSeries = true;
    }
    if (Array.isArray(tmdbMeta.tmdbGenreIds) && tmdbMeta.tmdbGenreIds.length && (!Array.isArray(item.tmdbGenreIds) || !item.tmdbGenreIds.length)) {
      patch.tmdbGenreIds = [...tmdbMeta.tmdbGenreIds];
    }
    if (tmdbMeta.origLang && !item.origLang) patch.origLang = tmdbMeta.origLang;
    if (Array.isArray(tmdbMeta.originCountry) && tmdbMeta.originCountry.length && (!Array.isArray(item.originCountry) || !item.originCountry.length)) {
      patch.originCountry = [...tmdbMeta.originCountry];
    }
    if (tmdbMeta.endDate && !item.endDate && !tmdbMeta.ongoing) patch.endDate = tmdbMeta.endDate;
    if (tmdbMeta.endYear && !item.endYear && !tmdbMeta.ongoing) patch.endYear = tmdbMeta.endYear;

    const changed = Object.keys(patch).length > 0;
    if (changed && opts.mutate) {
      Object.assign(item, patch);
    }
    return { changed, patch };
  }

  function stripEditionSuffixesForSearch(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    // Убираем суффиксы изданий/версий и качества (включая составные вроде "Director's Cut 4K" или "Расширенная версия 4K")
    for (let pass = 0; pass < 3; pass++) {
      const prev = s;
      s = s.replace(/(?:[\s.,:;—–\-]+|\s*\(\s*)(?:4k|uhd|3d|hd|hdr|remaster)(?:\s*\))?\s*$/i, '');
      s = s.replace(/(?:[\s.,:;—–\-]+|\s*\(\s*)(?:расширенная|режисс[её]рская|полная|театральная|специальная|обновл[её]нная|альтернативная|нецензурная)\s+(?:версия|редакция|издание)(?:\s*\))?\s*$/i, '');
      s = s.replace(/(?:[\s.,:;—–\-]+|\s*\(\s*)(?:extended|director'?s|theatrical|special|ultimate|collector'?s|unrated|uncut|remastered|imax|final)(?:\s+(?:edition|cut|version|release))?(?:\s*\))?\s*$/i, '');
      s = s.replace(/[\s.,:;—–\-]+$/, '').trim();
      if (s === prev) break;
    }
    return s;
  }

  function extractNumberedMovieQueryInfo(item) {
    if (!item || typeof item !== 'object') return null;
    const year = parseInt(item.year, 10) || 0;
    if (year < 1920 || year > 2100) return null;
    const fmt = inferNormalizedFormat(item);
    const cat = String(item.category || '');
    const isMovieLike = fmt === 'MOVIE' || cat === 'Фильм' || /полнометраж|фильм|movie/i.test(String(item.format || '') + ' ' + String(item.title || ''));
    if (!isMovieLike) return null;
    const cleaned = stripEditionSuffixesForSearch(item.title || '');
    const m = cleaned.match(/^(.{3,}?)\s+(?:фильм\s+|movie\s+|#)?(\d{1,2})\s*$/i);
    if (!m) return null;
    const baseTitle = m[1].replace(/[\s.,:;—–\-]+$/, '').trim();
    const movieNum = parseInt(m[2], 10);
    if (!baseTitle || baseTitle.length < 3 || !Number.isFinite(movieNum) || movieNum < 1 || movieNum > 35) return null;
    const baseNorm = _normImportTitle(baseTitle);
    if (!baseNorm || baseNorm.length < 3) return null;
    return { baseTitle, baseNorm, movieNum, year };
  }

  function _normImportTitle(s) {
    if (!s) return '';
    return stripEditionSuffixesForSearch(s)
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[\(\[](?:(?:мини-)?сериал|тв-?1|tv-?1|1\s*сезон|season\s*1|тв|tv|\d{4})[\)\]]/gi, ' ')
      .replace(/[«»"'„“”‘’`´:;.,!?~—–\-_/\\|()[\]{}]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function _extractImportMarker(s) {
    const raw = String(s || '').toLowerCase().replace(/ё/g, 'е');
    let season = '', part = '', fmt = '';
    const mS = raw.match(/(?:^|[^a-zа-я0-9])(?:сезон|season|s|тв|tv)\s*[-:]?\s*(\d{1,2})(?=$|[^a-zа-я0-9])/i)
      || raw.match(/(?:^|[^a-zа-я0-9])(\d{1,2})\s*(?:сезон|season|nd\s+season|rd\s+season|th\s+season)(?=$|[^a-zа-я0-9])/i);
    if (mS && Number(mS[1]) > 1) season = 's' + Number(mS[1]);
    const mP = raw.match(/(?:^|[^a-zа-я0-9])(?:часть|part|cour)\s*[-:]?\s*(\d{1,2})(?=$|[^a-zа-я0-9])/i)
      || raw.match(/(?:^|[^a-zа-я0-9])(\d{1,2})\s*(?:часть|part)(?=$|[^a-zа-я0-9])/i);
    if (mP && Number(mP[1]) > 1) part = 'p' + Number(mP[1]);
    const mFmt = raw.match(/(?:^|[^a-zа-я0-9])(gekijouban|theatrical|полнометраж[а-я]*|фильм|movie|tv\s*special|спецвыпуск[а-я]*|recap|рекап|спешл|special|ova|oad|ona)(?:\s*(\d{1,2}))?(?=$|[^a-zа-я0-9])/i);
    if (mFmt) {
      const tok = mFmt[1].replace(/\s+/g, ' ').trim();
      let normFmt = tok;
      if (/^(?:gekijouban|theatrical|полнометраж|movie|фильм)/.test(tok)) normFmt = 'фильм';
      else if (/^(?:tv special|спецвыпуск|recap|рекап|special|спешл)/.test(tok)) normFmt = 'спешл';
      else if (/^(?:ova|oad)$/.test(tok)) normFmt = 'ova';
      else if (tok === 'ona') normFmt = 'ona';
      fmt = normFmt + (mFmt[2] || '');
    }
    const mTrail = raw.match(/(?:\s|:)(ii|iii|iv|v|2|3|4|5)\s*$/i);
    const romanMap = { ii: '2', iii: '3', iv: '4', v: '5' };
    const trail = mTrail ? (romanMap[mTrail[1].toLowerCase()] || mTrail[1]) : '';
    return [season || (trail ? 's' + trail : ''), part, fmt].filter(Boolean).join('_');
  }

  function _tokenizeTitleForMatch(normStr) {
    const stop = new Set(['the', 'a', 'an', 'of', 'in', 'to', 'and', 'no', 'wa', 'ga', 'wo', 'de', 'ni', 'и', 'в', 'во', 'на', 'с', 'со', 'о', 'об', 'к', 'из', 'от', 'по', 'для', 'не']);
    const raw = String(normStr || '').split(' ').filter(w => w.length >= 2);
    const filtered = raw.filter(w => !stop.has(w));
    return filtered.length ? filtered : raw;
  }

  function _tokenOverlapScore(normA, normB) {
    if (!normA || !normB) return 0;
    if (normA === normB) return 1;
    const wa = _tokenizeTitleForMatch(normA);
    const wb = _tokenizeTitleForMatch(normB);
    if (!wa.length || !wb.length) return 0;
    const setB = new Set(wb);
    const common = wa.filter(w => setB.has(w)).length;
    if (!common) return 0;
    // Защита от ложного совпадения короткого 1-словного названия ("дом") с длинным ("дом дракона")
    const dice = (2 * common) / (wa.length + wb.length);
    const maxCov = common / Math.max(wa.length, wb.length);
    return Math.min(dice, maxCov * 1.15);
  }

  function _extractLatinOrOrigNames(obj) {
    if (!obj || typeof obj !== 'object') return [];
    const raw = [obj.titleOrig, obj.orig, obj.titleEn, obj.en, obj.romaji].filter(Boolean);
    const out = [];
    for (const r of raw) {
      const s = String(r || '').trim();
      if (!s) continue;
      // Латинские / японские / оригинальные названия (отделяем от чисто русских)
      if (/[a-z]/i.test(s) || extractCjkCore(s).length >= 2) {
        const n = _normImportTitle(s);
        if (n && n.length >= 2 && !out.includes(n)) out.push(n);
      }
    }
    return out;
  }

  function _extractPrimaryRuOrAllNames(obj) {
    if (!obj || typeof obj !== 'object') return [];
    const raw = [obj.title, obj.titleRu, obj.titleEn, obj.en, obj.romaji, obj.titleOrig, obj.orig].filter(Boolean);
    const out = [];
    for (const r of raw) {
      const n = _normImportTitle(r);
      if (n && n.length >= 2 && !out.includes(n)) out.push(n);
    }
    return out;
  }

  function _extractAltNames(obj) {
    if (!obj || typeof obj !== 'object') return [];
    const raw = String(obj.alt || '').split(/[,;|\n]+|\s+\/\s+/).map(s => _normImportTitle(s)).filter(n => n && n.length >= 3);
    return [...new Set(raw)];
  }

  // Строгая оценка и классификация кандидатов при импорте и связывании с каталогом:
  // учитывает оригинальное название, год, тип/формат, маркер сезона и блокирует ложные авто-привязки
  // («Связанные» 2010 vs 2016, «Игра престолов» vs «Дом дракона» / «Дом» 2015, «Рохан Кисибэ» vs «Озорная Такаги»).
  function scoreAndClassifyImportCatalogMatch(item, candidates, opts = {}) {
    const it = item || {};
    const list = !hasManualOrigin(it) && Array.isArray(candidates)
      ? candidates.filter(c => c && !hasManualOrigin(c)) : [];
    if (!list.length) {
      return { confident: false, match: null, candidates: [], reason: 'no_candidates' };
    }

    const allowCrossFilmToTv = opts.allowCrossFilmToTv !== false;
    const itemCat = String(it.category || '');
    const isReading = itemCat === 'Манга' || itemCat === 'Ранобэ';
    const yearDiffLimit = isReading ? 2 : 1;
    const itemYear = parseInt(it.year, 10) || 0;
    const itemFmt = inferNormalizedFormat(it);
    const itemMarker = _extractImportMarker(it.title || it.titleEn || it.romaji || it.titleOrig || '');
    const itemTitleRuNorm = _normImportTitle(it.title || '');
    const itemPrimaryNames = _extractPrimaryRuOrAllNames(it);
    const itemOrigNames = _extractLatinOrOrigNames(it);
    const itemCjk = extractCjkCore(it.titleOrig || it.orig || it.title || '');
    const IMPORT_TITLE_STOPWORDS = new Set([
      'и', 'в', 'во', 'на', 'не', 'но', 'а', 'о', 'об', 'от', 'до', 'из', 'за', 'по', 'со', 'с', 'к', 'у', 'же', 'ли',
      'так', 'как', 'что', 'это', 'для', 'про', 'над', 'под', 'при', 'без', 'или', 'его', 'её', 'ее', 'она', 'они', 'мой', 'моя', 'моё', 'мое', 'наш', 'ваш',
      'the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'for', 'and', 'or', 'no', 'wa', 'ga', 'ni', 'wo', 'de'
    ]);
    const itemWords = itemTitleRuNorm ? itemTitleRuNorm.split(' ').filter(Boolean) : [];
    const itemWordCount = itemWords.length;
    const meaningfulWordCount = itemWords.filter(w => w.length >= 3 && !IMPORT_TITLE_STOPWORDS.has(w)).length;
    const isAmbiguousSingleWordRu = (itemWordCount <= 1 || meaningfulWordCount <= 1) && /[а-яё]/i.test(String(it.title || ''));
    const numberedMovieInfo = extractNumberedMovieQueryInfo(it);

    const scored = list.map(cand => {
      const cCat = String(cand.category || '');
      const cYear = parseInt(cand.year, 10) || 0;
      const hasBothYears = Boolean(itemYear > 0 && cYear > 0);
      const yearDiff = hasBothYears ? Math.abs(itemYear - cYear) : -1;
      const yearExact = hasBothYears && yearDiff === 0;
      const yearCompatible = !hasBothYears || yearDiff <= yearDiffLimit;
      const yearMismatch = hasBothYears && yearDiff > yearDiffLimit;

      const candPrimaryNames = _extractPrimaryRuOrAllNames(cand);
      const candAllNames = [...new Set([...candPrimaryNames, ..._extractAltNames(cand)])];
      const candOrigNames = _extractLatinOrOrigNames(cand);
      const candCjk = extractCjkCore(cand.titleOrig || cand.orig || cand.title || '');
      const candMarker = _extractImportMarker(cand.title || cand.en || cand.romaji || cand.orig || '');

      const markerOk = areSeasonMarkersCompatible(itemMarker, candMarker);
      const fmtCompatible = areFormatsAndEpisodesCompatible(
        { ...it, marker: itemMarker },
        { ...cand, marker: candMarker }
      );

      // 1. Проверка оригинального / английского / CJK названия
      let origExact = false;
      let bestOrigOverlap = 0;
      if (itemOrigNames.length && candOrigNames.length) {
        for (const a of itemOrigNames) {
          for (const b of candOrigNames) {
            if (a === b) { origExact = true; bestOrigOverlap = 1; }
            else {
              const ov = _tokenOverlapScore(a, b);
              if (ov > bestOrigOverlap) bestOrigOverlap = ov;
            }
          }
        }
      }
      const cjkExact = Boolean(itemCjk && candCjk && itemCjk.length >= 2 && itemCjk === candCjk);
      if (cjkExact) {
        origExact = true;
        bestOrigOverlap = 1;
      }
      // Противоречие оригинальных названий: у обоих есть непустой оригинал, но они вообще не пересекаются
      const origContradiction = Boolean(
        itemOrigNames.length > 0
        && candOrigNames.length > 0
        && !origExact
        && bestOrigOverlap < 0.35
      );

      // 2. Проверка русского / основного названия
      let primaryExact = false;
      let altExact = false;
      let bestTitleOverlap = 0;
      for (const a of itemPrimaryNames) {
        for (const b of candPrimaryNames) {
          if (a === b) { primaryExact = true; bestTitleOverlap = 1; }
          else {
            const ov = _tokenOverlapScore(a, b);
            if (ov > bestTitleOverlap) bestTitleOverlap = ov;
          }
        }
      }
      if (!primaryExact) {
        for (const a of itemPrimaryNames) {
          if (candAllNames.includes(a)) {
            altExact = true;
            if (bestTitleOverlap < 0.9) bestTitleOverlap = 0.9;
            break;
          }
        }
      }

      // 3. Проверка категории (допускаем аккуратный апгрейд дефолтного 'Фильм' из Кинопоиска -> 'Сериал', если формат не залочен на MOVIE)
      const exactCatMatch = !itemCat || !cCat || itemCat === cCat
        || ((itemCat === 'Мультфильм' || cCat === 'Мультфильм') && ['Фильм', 'Сериал', 'Мультфильм'].includes(itemCat) && ['Фильм', 'Сериал', 'Мультфильм'].includes(cCat));
      const crossFilmToTvAllowed = Boolean(
        !exactCatMatch
        && allowCrossFilmToTv
        && itemCat === 'Фильм'
        && cCat === 'Сериал'
        && itemFmt !== 'MOVIE'
        && !itemMarker.includes('фильм')
      );
      const crossFilmToAnimeAllowed = Boolean(
        !exactCatMatch
        && allowCrossFilmToTv
        && (itemCat === 'Фильм' || itemCat === 'Сериал')
        && cCat === 'Аниме'
        && Boolean(origExact || (primaryExact && yearExact && !isAmbiguousSingleWordRu))
      );
      const categoryCompatible = exactCatMatch || crossFilmToTvAllowed || crossFilmToAnimeAllowed;

      // 4. Подсчёт итогового балла кандидата для ранжирования
      let score = 0;
      if (origExact) score += 65;
      else if (bestOrigOverlap >= 0.75) score += 42;
      if (primaryExact) score += 45;
      else if (altExact) score += 30;
      else if (bestTitleOverlap >= 0.8) score += Math.round(bestTitleOverlap * 32);
      else if (bestTitleOverlap >= 0.5) score += Math.round(bestTitleOverlap * 16);
      else score -= 35;

      if (yearExact) score += 26;
      else if (hasBothYears && yearCompatible) score += 14;
      else if (yearMismatch) score -= 85;

      if (exactCatMatch) score += 16;
      else if (crossFilmToTvAllowed || crossFilmToAnimeAllowed) score += 4;
      else score -= 60;

      if (!fmtCompatible) score -= 70;
      if (!markerOk) score -= 60;
      if (origContradiction) score -= 95;

      // 5. Решение об автоматической (уверенной) привязке
      let canAutoLink = Boolean(
        categoryCompatible
        && fmtCompatible
        && markerOk
        && yearCompatible
        && !origContradiction
        && !catalogIdentityConflict(it, cand)
      );

      if (canAutoLink) {
        if (origExact && (primaryExact || altExact || bestTitleOverlap >= 0.5 || yearCompatible)) {
          // Точное совпадение оригинального названия + совместимый год/формат/категория
          canAutoLink = true;
        } else if (primaryExact) {
          // Однословное русское название без оригинала и без подтверждения годом слишком рискованно («Связанные», «Дом»)
          if (isAmbiguousSingleWordRu && !origExact && !hasBothYears) {
            canAutoLink = false;
          } else if ((crossFilmToTvAllowed || crossFilmToAnimeAllowed) && !origExact && !hasBothYears) {
            canAutoLink = false;
          } else {
            canAutoLink = true;
          }
        } else if (altExact && hasBothYears && yearCompatible && !isAmbiguousSingleWordRu) {
          canAutoLink = true;
        } else if (hasBothYears && yearExact && bestTitleOverlap >= 0.85 && !isAmbiguousSingleWordRu) {
          canAutoLink = true;
        } else {
          canAutoLink = false;
        }
      }

      const candFmtNorm = inferNormalizedFormat(cand);
      const isNumberedMovieYearHit = Boolean(
        numberedMovieInfo
        && yearExact
        && !origContradiction
        && categoryCompatible
        && !catalogIdentityConflict(it, cand)
        && (candFmtNorm === 'MOVIE' || cCat === 'Фильм')
        && candPrimaryNames.some(cn => {
          if (!cn) return false;
          const baseTokens = numberedMovieInfo.baseNorm.split(' ').filter(w => w.length >= 3);
          return baseTokens.length > 0 && baseTokens.every(bt => cn.includes(bt));
        })
      );
      if (isNumberedMovieYearHit) {
        score += 48;
      }

      const reasonParts = [];
      if (origExact) reasonParts.push('оригинал');
      else if (primaryExact) reasonParts.push('точное название');
      else if (isNumberedMovieYearHit) reasonParts.push('франшиза + фильм + год');
      if (yearExact) reasonParts.push('год');
      if (origContradiction) reasonParts.push('другой оригинал');
      if (yearMismatch) reasonParts.push('другой год');
      if (!fmtCompatible) reasonParts.push('другой формат');
      if (!categoryCompatible) reasonParts.push('другой тип');

      return {
        cand,
        score,
        canAutoLink,
        exactCatMatch,
        origExact,
        primaryExact,
        yearExact,
        yearMismatch,
        origContradiction,
        isNumberedMovieYearHit,
        reason: reasonParts.join(', ')
      };
    });

    scored.sort((a, b) => {
      if (a.canAutoLink !== b.canAutoLink) return a.canAutoLink ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      if (a.exactCatMatch !== b.exactCatMatch) return a.exactCatMatch ? -1 : 1;
      return 0;
    });

    const rankedCandidates = scored.map(s => ({
      ...s.cand,
      _matchScore: s.score,
      _matchReason: s.reason
    }));

    const top = scored[0];
    const second = scored[1];
    // Защита от двусмысленности: если два разных кандидата оба проходят auto-link и имеют почти одинаковый балл,
    // причём нет точного совпадения по оригиналу или точному году у лидера — отдаём пользователю на выбор!
    const ambiguousTitle = top && !top.yearExact && !haveSharedExternalCatalogId(it, top.cand) &&
      scored.slice(1).some(other => other.canAutoLink && !haveSharedExternalCatalogId(top.cand, other.cand) &&
        ((top.primaryExact && other.primaryExact) || (top.origExact && other.origExact)));
    const ambiguousTie = ambiguousTitle || Boolean(
      top && top.canAutoLink
      && second && second.canAutoLink
      && Math.abs(top.score - second.score) <= 10
      && !(top.origExact && !second.origExact)
      && !(top.yearExact && !second.yearExact)
    );

    const filteredCandidates = filterAmbiguousCatalogCandidates(it, rankedCandidates, {
      allowCrossFilmToTv,
      maxResults: opts.maxFilteredResults || 8
    });

    if (top && top.canAutoLink && !ambiguousTie) {
      return {
        confident: true,
        match: top.cand,
        candidates: rankedCandidates,
        filteredCandidates,
        reason: top.reason || 'exact_match'
      };
    }

    // Уникальное совпадение для нумерованных фильмов франшизы по точному году + формату MOVIE (напр. «Наруто 6» 2009 -> единственный фильм Наруто 2009 года)
    if (numberedMovieInfo && !ambiguousTie) {
      const uniqueMovieHits = scored.filter(s => s.isNumberedMovieYearHit);
      if (uniqueMovieHits.length === 1) {
        return {
          confident: true,
          match: uniqueMovieHits[0].cand,
          candidates: rankedCandidates,
          filteredCandidates,
          reason: uniqueMovieHits[0].reason || 'franchise_movie_year'
        };
      }
    }

    return {
      confident: false,
      match: null,
      candidates: rankedCandidates,
      filteredCandidates,
      reason: ambiguousTie ? 'ambiguous_tie' : (top?.reason || 'low_confidence')
    };
  }

  function hasExternalCatalogIdPure(item) {
    if (!item || typeof item !== 'object' || isManualTitleItem(item)) return false;
    return Boolean(
      Number(item.aniId) > 0
      || Number(item.mal) > 0
      || Number(item.shikiId) > 0
      || (isAnimeRecord(item) && Number(item.kitsuId) > 0)
      || Boolean(item.mdId && String(item.mdId).trim())
      || Boolean(item.tmdb && String(item.tmdb).includes('/'))
      || Boolean(item.imdbId && String(item.imdbId).trim())
    );
  }

  function isItemEligibleForAutoCatalogLink(item, opts = {}) {
    if (!item || typeof item !== 'object' || opts.manualOnly || hasManualOrigin(item)) return false;
    if (item.skipAutoMatch === true && !opts.ignoreSkipFlag) return false;
    const isBrokenTv = Boolean(
      String(item.tmdb || '').startsWith('tv/')
      && ((item.category !== 'Сериал' && item.category !== 'Аниме') || Number(item.eps || 0) <= 1 || Number(item.dur || 0) === 105 || !item.releaseStatus)
    );
    if (isBrokenTv) return true;
    const hasId = hasExternalCatalogIdPure(item);
    const hasPoster = Boolean(item.poster && /^https?:\/\//i.test(String(item.poster).trim()));
    const hasVolume = Boolean(Number(item.eps || 0) > 0 || Number(item.dur || 0) > 0);
    if (!hasId || !hasPoster || !hasVolume) return true;
    if (opts.requireRichMeta && (!item.description || !Array.isArray(item.tags) || !item.tags.length)) return true;
    return false;
  }

  function markItemSkipAutoMatch(item, nowTs = Date.now(), opts = {}) {
    if (!item || typeof item !== 'object') return item;
    const ts = Math.max(Number(item.updatedAt || 0) + 1, Number(nowTs) || Date.now());
    const target = opts.mutate ? item : { ...item };
    // Отказ от поиска не подтверждает неизвестный статус из файла.
    target.skipAutoMatch = true;
    target.updatedAt = ts;
    return target;
  }

  function buildExternalSourceUrlForCandidate(cand) {
    if (!cand || typeof cand !== 'object' || isManualTitleItem(cand)) return '';
    const existing = String(cand.url || '').trim();
    if (/^https?:\/\//i.test(existing)) return existing;
    const cat = String(cand.category || '');
    const isReading = cat === 'Манга' || cat === 'Ранобэ';
    if (cand.tmdb && /^(movie|tv)\/\d+$/i.test(String(cand.tmdb).trim())) {
      return 'https://www.themoviedb.org/' + String(cand.tmdb).trim().toLowerCase();
    }
    if (Number(cand.aniId) > 0) {
      return `https://anilist.co/${isReading ? 'manga' : 'anime'}/${Number(cand.aniId)}`;
    }
    if (Number(cand.mal) > 0) {
      const shikiKind = cat === 'Ранобэ' ? 'ranobe' : (isReading ? 'mangas' : 'animes');
      return `https://shikimori.one/${shikiKind}/${Number(cand.mal)}`;
    }
    if (Number(cand.shikiId) > 0) {
      const shikiKind = cat === 'Ранобэ' ? 'ranobe' : (isReading ? 'mangas' : 'animes');
      return `https://shikimori.one/${shikiKind}/${Number(cand.shikiId)}`;
    }
    if (cand.mdId && String(cand.mdId).trim()) {
      return 'https://mangadex.org/title/' + encodeURIComponent(String(cand.mdId).trim());
    }
    if (cand.imdbId && /^tt\d+$/i.test(String(cand.imdbId).trim())) {
      return 'https://www.imdb.com/title/' + String(cand.imdbId).trim() + '/';
    }
    return '';
  }

  function _areCategoriesStrictlyCompatibleForSuggestion(item, cand, allowCrossFilmToTv = false) {
    const itemCat = String(item?.category || '').trim();
    const candCat = String(cand?.category || '').trim();
    if (!itemCat || !candCat) return true;
    const itemReading = itemCat === 'Манга' || itemCat === 'Ранобэ';
    const candReading = candCat === 'Манга' || candCat === 'Ранобэ';
    if (itemReading !== candReading) return false;
    if (itemReading && candReading) {
      return itemCat === candCat;
    }
    if (itemCat === candCat) return true;
    const itemFmt = inferNormalizedFormat(item);
    const candFmt = inferNormalizedFormat(cand);
    // Аниме не должно получать обычные не-аниме фильмы/сериалы (только японскую анимацию из TMDB)
    if (itemCat === 'Аниме') {
      return Boolean(cand.isTmdbAnime || isTmdbJapaneseAnime(cand));
    }
    if (candCat === 'Аниме') {
      return Boolean(allowCrossFilmToTv && (itemCat === 'Фильм' || itemCat === 'Сериал'));
    }
    // Мультфильм совместим с кино/сериалами в рамках своего формата (фильм vs сериал)
    if (itemCat === 'Мультфильм' || candCat === 'Мультфильм') {
      if (itemFmt === 'MOVIE' && candFmt === 'TV') return false;
      if (itemFmt === 'TV' && candFmt === 'MOVIE') return false;
      return true;
    }
    // Сериал не должен предлагать полнометражный фильм
    if (itemCat === 'Сериал' && candCat === 'Фильм') return false;
    // Фильм может предлагать Сериал ТОЛЬКО если allowCrossFilmToTv=true и формат не зафиксирован как MOVIE
    if (itemCat === 'Фильм' && candCat === 'Сериал') {
      if (!allowCrossFilmToTv) return false;
      if (itemFmt === 'MOVIE' || String(item?.tmdb || '').startsWith('movie/')) return false;
      const m = _extractImportMarker(item?.title || item?.titleEn || '');
      if (m.includes('фильм')) return false;
      return true;
    }
    return false;
  }

  function _tokenizeStrictSuggestionWords(normStr) {
    const extraStop = new Set([
      'the', 'a', 'an', 'of', 'in', 'to', 'and', 'or', 'for', 'on', 'at', 'by', 'from', 'with',
      'no', 'wa', 'ga', 'wo', 'de', 'ni', 'to', 'mo', 'ka',
      'и', 'в', 'во', 'на', 'с', 'со', 'о', 'об', 'к', 'из', 'от', 'по', 'для', 'не', 'ни',
      'за', 'до', 'при', 'под', 'над', 'про', 'как', 'это', 'все', 'всё', 'часть', 'сезон', 'фильм', 'сериал', 'movie', 'series', 'season', 'part'
    ]);
    const raw = String(normStr || '').split(' ').filter(w => w.length >= 2);
    const filtered = raw.filter(w => !extraStop.has(w));
    return filtered.length ? filtered : raw;
  }

  // Строгая фильтрация мусорных кандидатов для окна «Подтверждение спорных совпадений»:
  // отсекает чужие типы (фильм вместо сериала, манга вместо аниме), конфликтующие оригиналы,
  // и случайные совпадения всего по 1 слову из многословного названия (напр. «Закулисье: Реальность» vs «Реальность»).
  function filterAmbiguousCatalogCandidates(item, candidates, opts = {}) {
    const it = item || {};
    const list = !hasManualOrigin(it) && Array.isArray(candidates)
      ? candidates.filter(c => c && !hasManualOrigin(c)) : [];
    if (!list.length) return [];

    const allowCrossFilmToTv = Boolean(opts.allowCrossFilmToTv);
    const maxResults = Math.max(1, Number(opts.maxResults || 8));
    const itemYear = parseInt(it.year, 10) || 0;
    const itemPrimaryNames = _extractPrimaryRuOrAllNames(it);
    const itemOrigNames = _extractLatinOrOrigNames(it);
    const itemCjk = extractCjkCore(it.titleOrig || it.orig || it.title || '');
    const itemFmt = inferNormalizedFormat(it);

    const passed = [];
    for (const cand of list) {
      // 1. Строгая проверка совместимости типа/категории
      if (!_areCategoriesStrictlyCompatibleForSuggestion(it, cand, allowCrossFilmToTv)) {
        continue;
      }

      // Проверка явного конфликта формата (если оба известны и несовместимы: MOVIE vs TV)
      const candFmt = inferNormalizedFormat(cand);
      if (itemFmt === 'MOVIE' && candFmt === 'TV' && !allowCrossFilmToTv) continue;
      if (itemFmt === 'TV' && candFmt === 'MOVIE') continue;

      const candPrimaryNames = _extractPrimaryRuOrAllNames(cand);
      const candAllNames = [...new Set([...candPrimaryNames, ..._extractAltNames(cand)])];
      const candOrigNames = _extractLatinOrOrigNames(cand);
      const candCjk = extractCjkCore(cand.titleOrig || cand.orig || cand.title || '');

      let origExact = false;
      let bestOrigOverlap = 0;
      if (itemOrigNames.length && candOrigNames.length) {
        for (const a of itemOrigNames) {
          for (const b of candOrigNames) {
            if (a === b) { origExact = true; bestOrigOverlap = 1; }
            else {
              const ov = _tokenOverlapScore(a, b);
              if (ov > bestOrigOverlap) bestOrigOverlap = ov;
            }
          }
        }
      }
      const cjkExact = Boolean(itemCjk && candCjk && itemCjk.length >= 2 && itemCjk === candCjk);
      if (cjkExact) {
        origExact = true;
        bestOrigOverlap = 1;
      }

      // 2. Отсекаем явное противоречие оригинальных названий
      const origContradiction = Boolean(
        itemOrigNames.length > 0
        && candOrigNames.length > 0
        && !origExact
        && bestOrigOverlap < 0.45
      );
      if (origContradiction) continue;

      // 3. Проверка критического расхождения по году (если оба года указаны и нет точного совпадения оригинала)
      const cYear = parseInt(cand.year, 10) || 0;
      if (itemYear > 0 && cYear > 0 && !origExact && Math.abs(itemYear - cYear) > 5) {
        continue;
      }

      // 4. Проверка текстового совпадения и отсечение мусора по 1 случайному слову
      let exactNameHit = origExact || cjkExact;
      if (!exactNameHit) {
        for (const a of itemPrimaryNames) {
          if (candAllNames.includes(a)) {
            exactNameHit = true;
            break;
          }
        }
      }

      let textPassed = exactNameHit;
      if (!textPassed) {
        for (const qName of itemPrimaryNames) {
          const qTokens = _tokenizeStrictSuggestionWords(qName);
          if (!qTokens.length) continue;
          const qSet = new Set(qTokens);
          for (const cName of candAllNames) {
            const cTokens = _tokenizeStrictSuggestionWords(cName);
            if (!cTokens.length) continue;
            const cSet = new Set(cTokens);
            let common = 0;
            for (const tok of qSet) {
              if (cSet.has(tok)) common++;
            }
            if (!common) continue;
            const dice = (2 * common) / (qSet.size + cSet.size);
            const qCov = common / qSet.size;
            if (qSet.size >= 2) {
              // Для многословных названий (≥ 2 значимых слов) ЗАПРЕЩАЕМ совпадение только по 1 слову!
              if (common >= 2 && (dice >= 0.5 || qCov >= 0.6)) {
                textPassed = true;
                break;
              }
            } else {
              // Для однословных названий требуем либо точное 1-словное совпадение, либо короткое родственное название (≤ 2 слов)
              const onlyTok = qTokens[0] || '';
              if (cSet.size === 1) {
                textPassed = true;
                break;
              }
              if (cSet.size <= 2 && onlyTok.length >= 4 && (cTokens[0] === onlyTok || dice >= 0.65)) {
                textPassed = true;
                break;
              }
            }
          }
          if (textPassed) break;
        }
      }

      if (!textPassed) continue;
      passed.push(cand);
      if (passed.length >= maxResults) break;
    }

    return passed;
  }

  // Общий ID надёжнее названия. Без него не смешиваем даже соседние годы выхода.
  function selectDuplicateCandidates(item, matches) {
    const compatible = matches.filter(x => !catalogIdentityConflict(item, x));
    const exact = compatible.filter(x => haveSharedExternalCatalogId(item, x));
    if (exact.length) return exact;
    const confirmed = compatible.filter(x => matchesConfirmedLink(x,item) || matchesConfirmedLink(item,x));
    if (confirmed.length) return confirmed;
    const year = Number(item.year);
    if (!year) return compatible;
    const dated = compatible.filter(x => Number(x.year) === year);
    return dated.length ? dated : compatible.filter(x => !Number(x.year));
  }

  function duplicatePersonalConflicts(a, b) {
    const conflicts = [];
    if (Number(a.rating) && Number(b.rating) && Number(a.rating) !== Number(b.rating)) conflicts.push('оценка');
    if (a.completedAt && b.completedAt && a.completedAt !== b.completedAt) conflicts.push('дата');
    if (Object.keys(a.criteria || {}).some(k => b.criteria?.[k] != null && a.criteria[k] !== b.criteria[k])) conflicts.push('критерии');
    return conflicts;
  }

  function mergeDuplicatePersonalFields(base, incoming, preferIncoming = false) {
    const out = { ...base };
    const [first, second] = preferIncoming ? [incoming, base] : [base, incoming];
    // Объединение не является просмотром. Не выводим даты из updatedAt или ID.
    if (isAnimeRecord(base) || isAnimeRecord(incoming) || isBackupVideo(base) || isBackupVideo(incoming)) {
      const added = [base.addedAt, incoming.addedAt].map(Number).filter(t => t > 0);
      if (added.length) out.addedAt = Math.min(...added);
      for (const field of ['lastActionAt', 'lastCompletedAt']) {
        const latest = Math.max(Number(base[field]) || 0, Number(incoming[field]) || 0);
        if (latest) out[field] = latest;
      }
    }
    if (Number(first.rating) || Number(second.rating)) out.rating = Number(first.rating) ? first.rating : second.rating;
    if (first.criteria || second.criteria) out.criteria = { ...second.criteria, ...first.criteria };
    if (first.completedAt || second.completedAt) out.completedAt = first.completedAt || second.completedAt;
    out.fav = Boolean(base.fav || incoming.fav);
    out.pin = Boolean(base.pin || incoming.pin);
    out.rewatchCount = Math.max(Number(base.rewatchCount) || 0, Number(incoming.rewatchCount) || 0);
    // Завершение прошлого прохода не означает, что повтор дошёл до последней серии.
    const repeats = [base, incoming].filter(x => x.status === 'Пересматриваю');
    out.status = repeats.length ? 'Пересматриваю' : pickHigherPriorityMergedStatus(base.status, incoming.status);
    const progress = repeats.length ? repeats : [base, incoming];
    out.watchedEps = Math.max(...progress.map(x => Number(x.watchedEps) || 0));
    if (base.volsCleared || incoming.volsCleared) {
      out.volsCleared = true;
      out.vols = 0;
    }
    const note = String(incoming.myNote || '');
    const current = String(base.myNote || '');
    if (note && !('\n' + current + '\n').includes('\n' + note + '\n')) {
      out.myNote = current ? current + '\n' + note : note;
    }
    const variants = [...new Set([...(base._noteVariants || []), ...(incoming._noteVariants || [])])];
    if (variants.length) out._noteVariants = variants;
    out.lists = [...new Set([...(base.lists || []), ...(incoming.lists || [])])];
    out.tags = [...new Set([...(base.tags || []), ...(incoming.tags || [])])];
    return out;
  }

  function _defaultApplyCatalogMetaToClone(baseItem, catalogMatch, forceManual = true) {
    const out = { ...baseItem };
    if (!catalogMatch || typeof catalogMatch !== 'object') return out;
    if (catalogMatch.aniId) out.aniId = Number(catalogMatch.aniId);
    if (catalogMatch.mal) out.mal = Number(catalogMatch.mal);
    if (catalogMatch.shikiId) out.shikiId = Number(catalogMatch.shikiId);
    if (catalogMatch.mdId) out.mdId = String(catalogMatch.mdId);
    if (catalogMatch.tmdb) out.tmdb = String(catalogMatch.tmdb);
    if (catalogMatch.imdbId) out.imdbId = String(catalogMatch.imdbId);
    if (catalogMatch.category && (forceManual || !out.category)) out.category = catalogMatch.category;
    if (catalogMatch.format && (forceManual || !out.format)) out.format = catalogMatch.format;
    if (catalogMatch.title && (forceManual || !out.title)) out.title = catalogMatch.title;
    if (catalogMatch.en && (forceManual || !out.titleEn)) out.titleEn = catalogMatch.en;
    if (catalogMatch.romaji && (forceManual || !out.romaji)) out.romaji = catalogMatch.romaji;
    if (catalogMatch.orig && (forceManual || !out.titleOrig)) out.titleOrig = catalogMatch.orig;
    if (catalogMatch.alt && (forceManual || !out.alt)) out.alt = catalogMatch.alt;
    if (catalogMatch.year && (forceManual || !out.year)) out.year = String(catalogMatch.year);
    if (catalogMatch.poster && (forceManual || !out.poster)) out.poster = catalogMatch.poster;
    if (Array.isArray(catalogMatch.posterFallbacks) && catalogMatch.posterFallbacks.length) {
      out.posterFallbacks = [...new Set([out.poster, ...catalogMatch.posterFallbacks].filter(Boolean))].slice(0, 6);
    }
    if ((catalogMatch.desc || catalogMatch.description) && (forceManual || !out.description)) {
      out.description = catalogMatch.desc || catalogMatch.description;
    }
    if (Number(catalogMatch.eps) > 0 && (forceManual || !Number(out.eps))) out.eps = Number(catalogMatch.eps);
    if (!out.volsCleared && Number(catalogMatch.vols) > 0 && (forceManual || !Number(out.vols))) out.vols = Number(catalogMatch.vols);
    if (Number(catalogMatch.dur) > 0 && (forceManual || !Number(out.dur))) out.dur = Number(catalogMatch.dur);
    if (Number(catalogMatch.seasons) > 0 && (forceManual || !Number(out.seasons))) out.seasons = Number(catalogMatch.seasons);
    if (catalogMatch.ext && (forceManual || !out.extRating)) {
      out.extRating = String(catalogMatch.ext);
      out.extSrc = catalogMatch.extSrc || catalogMatch.src || out.extSrc || '';
    }
    if (Array.isArray(catalogMatch.tags) && catalogMatch.tags.length && (forceManual || !Array.isArray(out.tags) || !out.tags.length)) {
      out.tags = [...catalogMatch.tags];
    }
    if (catalogMatch.author && (forceManual || !out.author)) out.author = catalogMatch.author;
    if (catalogMatch.studio && (forceManual || !out.studio)) out.studio = catalogMatch.studio;
    if (catalogMatch.source && (forceManual || !out.source)) out.source = catalogMatch.source;
    if (catalogMatch.url && (forceManual || !out.url)) out.url = catalogMatch.url;
    if (catalogMatch.src && !out.src) out.src = catalogMatch.src;
    return out;
  }

  // Ручной выбор совпадения доступен для импорта и исправления каталожных
  // карточек. Созданные пользователем записи не участвуют даже при явном выборе.
  function planManualItemBindToCatalog(itemsList, manualItem, catalogMatch, opts = {}) {
    const list = Array.isArray(itemsList) ? itemsList : [];
    if (!manualItem || !catalogMatch || hasManualOrigin(manualItem) || hasManualOrigin(catalogMatch)) {
      return {
        action: 'noop',
        targetItem: manualItem || null,
        removedItem: null,
        nextItems: list.slice(),
        removedDocIds: [],
        removedRawIds: []
      };
    }

    const nowTs = Number(opts.nowTs) || Date.now();
    const profObj = opts.profObj || null;
    const getDocIdFn = typeof opts.getDocIdFn === 'function' ? opts.getDocIdFn : null;
    const sameFn = typeof opts.sameFn === 'function' ? opts.sameFn : null;
    const applyMatchFn = typeof opts.applyMatchFn === 'function' ? opts.applyMatchFn : null;
    const mergeFn = typeof opts.mergeFn === 'function' ? opts.mergeFn : null;

    const previewUpgraded = { ...manualItem, tags: [...(manualItem.tags || [])] };
    if (applyMatchFn) {
      applyMatchFn(previewUpgraded, catalogMatch, true, true);
    } else {
      Object.assign(previewUpgraded, _defaultApplyCatalogMetaToClone(previewUpgraded, catalogMatch, true));
    }

    const isSameRecordRef = x => x === manualItem || (manualItem.id != null && x && String(x.id) === String(manualItem.id));

    // Ищем, есть ли уже официальная запись в коллекции, совпадающая с выбранным тайтлом из базы
    const existingCandidates = selectDuplicateCandidates(previewUpgraded, list.filter(x =>
      x && !isSameRecordRef(x) && !hasManualOrigin(x) && (haveSharedExternalCatalogId(x, previewUpgraded) ||
        (sameFn && sameFn(x, previewUpgraded)))));
    const existingOfficial = existingCandidates.length === 1 ? existingCandidates[0]
      : existingCandidates.find(x => String(x.id) === opts.targetId);
    if (existingCandidates.length && !existingOfficial) {
      return { action: 'choose', candidates: existingCandidates, nextItems: list.slice(),
        targetItem: null, removedItem: null, removedDocIds: [], removedRawIds: [] };
    }

    if (existingOfficial) {
      // При перепривязке прежние внешние ID не должны попасть в выбранную карточку.
      let merged = mergeFn
        ? mergeFn(existingOfficial, previewUpgraded, opts.preferIncoming)
        : mergeDuplicatePersonalFields(existingOfficial, previewUpgraded, opts.preferIncoming);
      if (Number(manualItem.addedAt || 0) > 0 && (!Number(merged.addedAt || 0) || Number(manualItem.addedAt) < Number(merged.addedAt))) {
        merged.addedAt = manualItem.addedAt;
      }
      if (merged.status === 'В планах' && manualItem.status && manualItem.status !== 'В планах') {
        merged.status = manualItem.status;
      }
      // Дополняем официальные поля из выбранного каталога (без перезаписи существующих)
      if (applyMatchFn) {
        applyMatchFn(merged, catalogMatch, true, false);
      } else {
        merged = _defaultApplyCatalogMetaToClone(merged, catalogMatch, false);
      }
      merged.isManual = false;
      merged.needsReview = Boolean(existingOfficial.needsReview || manualItem.needsReview);
      delete merged.skipAutoMatch;
      merged.lists = [...new Set(stripSystemManualListFromUserLists(merged.lists || [], profObj))];
      merged.updatedAt = Math.max(Number(merged.updatedAt || 0) + 1, nowTs);
      merged.lastActionAt = Math.max(Number(merged.lastActionAt || 0), nowTs);

      const removedDocIdsSet = new Set();
      const removedRawIdsSet = new Set();
      const targetDocId = getDocIdFn ? String(getDocIdFn(merged) || '') : String(merged._docId || '');
      if (manualItem.id != null && String(manualItem.id) !== String(merged.id)) {
        removedRawIdsSet.add(String(manualItem.id));
      }
      if (getDocIdFn) {
        const mDocId = String(getDocIdFn(manualItem) || '');
        if (mDocId && mDocId !== targetDocId) removedDocIdsSet.add(mDocId);
      }
      if (manualItem._docId && String(manualItem._docId) !== targetDocId) {
        removedDocIdsSet.add(String(manualItem._docId));
      }

      const nextItems = [];
      for (const x of list) {
        if (isSameRecordRef(x)) continue;
        if (x === existingOfficial || (existingOfficial.id != null && x && String(x.id) === String(existingOfficial.id))) {
          nextItems.push(merged);
        } else {
          nextItems.push(x);
        }
      }

      return {
        action: 'merge',
        targetItem: merged,
        removedItem: manualItem,
        nextItems,
        removedDocIds: [...removedDocIdsSet],
        removedRawIds: [...removedRawIdsSet]
      };
    }

    // В коллекции нет выбранного тайтла. Дополняем исходную запись.
    previewUpgraded.isManual = false;
    previewUpgraded.needsReview = Boolean(manualItem.needsReview);
    delete previewUpgraded.skipAutoMatch;
    previewUpgraded.lists = [...new Set(stripSystemManualListFromUserLists(previewUpgraded.lists || [], profObj))];
    previewUpgraded.updatedAt = Math.max(Number(previewUpgraded.updatedAt || 0) + 1, nowTs);
    previewUpgraded.lastActionAt = Math.max(Number(previewUpgraded.lastActionAt || 0), nowTs);

    const nextItems = list.map(x => (isSameRecordRef(x) ? previewUpgraded : x));
    return {
      action: 'upgrade',
      targetItem: previewUpgraded,
      removedItem: null,
      nextItems,
      removedDocIds: [],
      removedRawIds: []
    };
  }

  function getItemMediaNamespace(item) {
    if (!item || typeof item !== 'object') return 'watch';
    const cat = String(item.category || '').trim();
    const fmt = String(item.format || '').trim().toUpperCase();
    const sk = String(item.subKind || item.kind || '').trim();
    if (
      cat === 'Манга' || cat === 'Ранобэ' ||
      cat === 'Манхва' || cat === 'Маньхуа' || cat === 'Додзинси' ||
      sk === 'Манхва' || sk === 'Маньхуа' || sk === 'Додзинси' || sk === 'Комикс' ||
      fmt === 'MANGA' || fmt === 'NOVEL' || fmt === 'ONE_SHOT' || fmt === 'DOUJIN' || fmt === 'LIGHT_NOVEL'
    ) {
      return 'reading';
    }
    return 'watch';
  }

  function _normalizeTmdbIdValue(item) {
    if (!item || typeof item !== 'object') return '';
    const raw = String(item.tmdb || '').trim().toLowerCase();
    if (raw) {
      if (raw.includes('/')) return raw.replace(/^\/+/, '');
      const mt = String(item.tmdbMediaType || '').trim().toLowerCase();
      if (mt === 'movie' || mt === 'tv') return `${mt}/${raw}`;
      const cat = String(item.category || '').trim();
      if (cat === 'Сериал') return `tv/${raw}`;
      if (cat === 'Фильм') return `movie/${raw}`;
      return raw;
    }
    const tid = Number(item.tmdbId) || 0;
    if (tid > 0) {
      const mt = String(item.tmdbMediaType || '').trim().toLowerCase();
      if (mt === 'movie' || mt === 'tv') return `${mt}/${tid}`;
      const cat = String(item.category || '').trim();
      return (cat === 'Сериал' ? 'tv/' : 'movie/') + tid;
    }
    return '';
  }

  function extractItemExternalIdSet(item) {
    const mals = new Set();
    // В старых ручных карточках после предпросмотра оставались номера чужой базы.
    if (isManualTitleItem(item)) {
      return { ns:getItemMediaNamespace(item), tmdb:'', imdb:'', ani:0, mals, md:'', kitsu:0 };
    }
    if (item && typeof item === 'object') {
      [item.mal, item.malId, item.mal_id, item.idMal, item.shikiId, item.shiki_id].forEach(v => {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0) mals.add(Math.floor(n));
      });
    }
    const aniRaw = Number(item?.aniId || item?.anilistId || 0);
    const ani = (Number.isFinite(aniRaw) && aniRaw > 0) ? Math.floor(aniRaw) : 0;
    const tmdb = _normalizeTmdbIdValue(item);
    const imdbRaw = String(item?.imdbId || item?.imdb_id || '').trim().toLowerCase();
    const imdb = /^tt\d{4,}$/.test(imdbRaw) ? imdbRaw : '';
    const md = String(item?.mdId || item?.mangadexId || '').trim();
    const ns = getItemMediaNamespace(item);
    const kitsu = ns === 'watch' && Number(item?.kitsuId) > 0 ? Number(item.kitsuId) : 0;
    return { ns, tmdb, imdb, ani, mals, md, kitsu };
  }

  function _setsIntersect(setA, setB) {
    if (!setA || !setB || !setA.size || !setB.size) return false;
    for (const v of setA) {
      if (setB.has(v)) return true;
    }
    return false;
  }

  function haveSharedExternalCatalogId(a, b) {
    if (!a || !b) return false;
    const idA = extractItemExternalIdSet(a);
    const idB = extractItemExternalIdSet(b);
    if (a.videoKey && a.videoKey === b.videoKey && idA.ns === idB.ns) return true;
    if (idA.tmdb && idB.tmdb && idA.tmdb === idB.tmdb) return true;
    if (idA.imdb && idB.imdb && idA.imdb === idB.imdb) return true;
    if (idA.ns === idB.ns) {
      if (idA.kitsu && idA.kitsu === idB.kitsu) return true;
      if (_setsIntersect(idA.mals, idB.mals)) return true;
      if (idA.ani > 0 && idB.ani > 0 && idA.ani === idB.ani) return true;
      if (idA.md && idB.md && idA.md === idB.md) return true;
    }
    return false;
  }

  // У сериала и дополнительных выпусков может совпасть один из ID после
  // обогащения из разных баз. Явный формат важнее такого совпадения.
  function catalogIdentityConflict(a, b) {
    if (_itemsHaveConflictingExternalIds(a, b)) return true;
    if (a.videoKey && b.videoKey && a.videoKey !== b.videoKey) return true;
    if (isAnimeRecord(a) || isAnimeRecord(b) || a.videoKey || b.videoKey) {
      const type = normalizeContentTypeBucket(a), other = normalizeContentTypeBucket(b);
      if (type && other && type !== other) return true;
      if (Number(a.seasonNumber) && Number(b.seasonNumber) && Number(a.seasonNumber) !== Number(b.seasonNumber)) return true;
      if (Number(a.year) && Number(b.year) && Number(a.year) !== Number(b.year)) return true;
      if (type === 'SERIES' && (Number(a.seasons) > 1) !== (Number(b.seasons) > 1) &&
          !(a.tmdb && a.tmdb === b.tmdb) && (a.category === 'Аниме' || b.category === 'Аниме')) return true;
    }
    const marker = x => [x.title, x.titleEn || x.en, x.romaji, x.titleOrig || x.orig]
      .map(extractSeasonPartMarker).find(Boolean) || '';
    const ma = marker(a), mb = marker(b);
    if (ma !== mb && (/(?:^|_)[sp]\d+/.test(ma + '_' + mb) ||
        /спешл|ova/.test(ma + mb) && (!a.format || !b.format))) return true;
    if (!a.format || !b.format) return false;
    const fa = normalizeContentTypeBucket(a);
    const fb = normalizeContentTypeBucket(b);
    const extra = f => f === 'SPECIAL' || f === 'MOVIE' || f === 'OVA';
    return (fa === 'SERIES' && extra(fb)) || (fb === 'SERIES' && extra(fa));
  }

  function _itemsHaveConflictingExternalIds(a, b) {
    if (!a || !b) return false;
    // Разделяем обычные и ручные записи, сохраняя сопоставление двух ручных
    // копий при повторном импорте собственной резервной копии.
    if (isManualTitleItem(a) !== isManualTitleItem(b)) return true;
    const idA = extractItemExternalIdSet(a);
    const idB = extractItemExternalIdSet(b);
    if (idA.ns !== idB.ns && (isAnimeRecord(a) || isAnimeRecord(b))) return true;
    if (idA.kitsu && idB.kitsu && idA.kitsu !== idB.kitsu) return true;
    if (idA.tmdb && idB.tmdb && idA.tmdb !== idB.tmdb) return true;
    if (idA.imdb && idB.imdb && idA.imdb !== idB.imdb) return true;
    if (idA.ns === idB.ns) {
      // Для старых записей допустим общий номер MAL/Shikimori. Если
      // известны оба номера, каждый должен совпадать в своей базе.
      const malA = Number(a.mal || a.malId || a.mal_id || a.idMal);
      const malB = Number(b.mal || b.malId || b.mal_id || b.idMal);
      const shikiA = Number(a.shikiId || a.shiki_id), shikiB = Number(b.shikiId || b.shiki_id);
      if (malA > 0 && malB > 0 && malA !== malB) return true;
      if (shikiA > 0 && shikiB > 0 && shikiA !== shikiB) return true;
      if (idA.ani > 0 && idB.ani > 0 && idA.ani !== idB.ani) return true;
      if (idA.mals.size > 0 && idB.mals.size > 0 && !_setsIntersect(idA.mals, idB.mals)) return true;
      if (idA.md && idB.md && idA.md !== idB.md) return true;
    }
    return false;
  }

  function normalizeContentTypeBucket(item) {
    if (!item || typeof item !== 'object') return '';
    const ns = getItemMediaNamespace(item);
    const rawFmt = String(item.format || '').trim().toUpperCase();
    const cat = String(item.category || '').trim();
    if (ns === 'reading') {
      if (rawFmt === 'ONE_SHOT') return 'ONE_SHOT';
      if (cat === 'Ранобэ' || rawFmt === 'NOVEL' || rawFmt === 'LIGHT_NOVEL') return 'NOVEL';
      return 'MANGA';
    }
    if (rawFmt === 'OVA' || rawFmt === 'OAD') return 'OVA';
    if (rawFmt === 'SPECIAL' || rawFmt === 'TV_SPECIAL') return 'SPECIAL';
    if (rawFmt === 'MOVIE' || rawFmt === 'FILM') return 'MOVIE';
    if (rawFmt === 'MUSIC') return 'MUSIC';
    if (rawFmt === 'TV' || rawFmt === 'TV_SHORT' || rawFmt === 'ONA') return 'SERIES';
    const inferred = String(inferNormalizedFormat(item) || '').toUpperCase();
    if (inferred === 'OVA' || inferred === 'OAD') return 'OVA';
    if (inferred === 'SPECIAL') return 'SPECIAL';
    if (inferred === 'MOVIE') return 'MOVIE';
    if (inferred === 'TV' || inferred === 'TV_SHORT' || inferred === 'ONA') return 'SERIES';
    if (cat === 'Фильм') return 'MOVIE';
    if (cat === 'Сериал') return 'SERIES';
    if (cat === 'Мультфильм') {
      return (Number(item.eps) > 1 || Number(item.seasons) > 0 || String(item.tmdb || '').startsWith('tv/')) ? 'SERIES' : 'MOVIE';
    }
    if (cat === 'Аниме' && Number(item.eps) >= 2) return 'SERIES';
    if (cat === 'Аниме' && (String(item.tmdb || '').startsWith('movie/') ||
        (Number(item.eps) === 1 && Number(item.dur) >= 60))) return 'MOVIE';
    return '';
  }

  function _normExactDupTitle(str, stripBucketSuffix = '') {
    let s = String(str || '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[\(\[](?:(?:мини-)?сериал|тв-?1|tv-?1|1\s*сезон|season\s*1|тв|tv|\d{4})[\)\]]/gi, ' ')
      .replace(/[«»"'„“”‘’`´:;.,!?~—–\-_/\\|()[\]{}]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (stripBucketSuffix === 'OVA') {
      s = s.replace(/\s+(?:ova|oad)$/i, '').trim();
    } else if (stripBucketSuffix === 'MOVIE') {
      s = s.replace(/\s+(?:movie|film|фильм|полнометражный\s+фильм|the\s+movie)$/i, '').trim();
    } else if (stripBucketSuffix === 'SPECIAL') {
      s = s.replace(/\s+(?:special|спешл|спецвыпуск)$/i, '').trim();
    }
    return s;
  }

  function _collectCanonicalTitleVariants(item, bucket = '') {
    const out = new Set();
    if (!item || typeof item !== 'object') return out;
    const raw = [
      item.titleOrig,
      item.orig,
      item.origTitle,
      item.romaji,
      item.titleEn,
      item.en,
      item.title
    ];
    for (const r of raw) {
      if (!r) continue;
      const base = _normExactDupTitle(r, '');
      if (base && base.length >= 2) out.add(base);
      if (bucket) {
        const stripped = _normExactDupTitle(r, bucket);
        if (stripped && stripped.length >= 2) out.add(stripped);
      }
      const cjk = extractCjkCore(r);
      if (cjk && cjk.length >= 2) out.add('cjk:' + cjk);
    }
    return out;
  }

  function _areDupMarkersCompatibleForBucket(a, b, bucket) {
    const pickMarker = it => {
      const fields = [it.title, it.titleEn || it.en, it.romaji, it.titleOrig || it.orig || it.origTitle];
      for (const f of fields) {
        const m = _extractImportMarker(f || '');
        if (m) return m;
      }
      return '';
    };
    const mA = pickMarker(a);
    const mB = pickMarker(b);
    if (areSeasonMarkersCompatible(mA, mB)) return true;
    // Если тип контента у обоих явно OVA/MOVIE/SPECIAL, допускаем отличие лишь в наличии слова «OVA»/«Фильм»/«Спешл» в заголовке одного из них
    const stripFmtOnly = m => {
      if (bucket === 'OVA' && m === 'ova') return '';
      if (bucket === 'MOVIE' && m === 'фильм') return '';
      if (bucket === 'SPECIAL' && m === 'спешл') return '';
      return m;
    };
    return areSeasonMarkersCompatible(stripFmtOnly(mA), stripFmtOnly(mB));
  }

  // Источник первой карточки не меняется при обогащении и выборе рейтинга.
  function cardSourceLabel(item) {
    if (isManualTitleItem(item)) return 'Вручную';
    const name = item?.cardSource || item?.src || item?.importSource;
    if (typeof name === 'string' && name.trim()) return name.trim().slice(0, 80);
    return item?.isManual ? 'Вручную' : 'Неизвестен';
  }

  function isAnimeRecord(item) {
    return item?.category === 'Аниме' || item?.isTmdbAnime === true;
  }

  // У карточки и сохранённой записи разные имена полей. Используем целые
  // названия, включая цифры и латиницу в японском оригинале (например, 86).
  function animeIdentityNames(item, bucket = normalizeContentTypeBucket(item)) {
    const normalize = value => {
      let name = normTitleStr(String(value || '').normalize('NFKC'));
      if (bucket === 'MOVIE') {
        name = name.replace(/^(?:映画|劇場版)\s*[「『]?|^(?:gekijouban|gekijōban)\s+/u, '')
          .replace(/[」』]$/u, '').replace(/\s+(?:(?:the )?movie|фильм)$/u, '').trim();
      }
      return name;
    };
    const names = values => new Set(values.flat().map(normalize).filter(n => n.length >= 2));
    const originals = names([item.titleOrig, item.orig, item.origTitle]);
    const primary = names([item.title, item.titleRu, item.titleEn, item.en, item.romaji, ...originals]);
    const aliases = names(String(item.alt || '').split(/[,;|\n]+|\s+\/\s+/));
    return { originals, primary, aliases };
  }

  function animeNamesMatch(a, b, bucket) {
    const x = animeIdentityNames(a, bucket), y = animeIdentityNames(b, bucket);
    const native = set => [...set].filter(n => extractCjkCore(n));
    const ax = native(x.originals), by = native(y.originals);
    const sameNative = ax.some(n => y.originals.has(n));
    if (ax.length && by.length && !sameNative) return false;
    // Игровая экранизация может иметь тот же перевод и год премьеры.
    for (const it of [a, b]) {
      if (it.category === 'Аниме') continue;
      if (it.tmdbGenreIds?.length && !it.tmdbGenreIds.map(Number).includes(16)) return false;
      if (isTmdbJapaneseAnime(it)) continue;
      // У старых карточек TMDB могут отсутствовать страна и жанры.
      if (it.tmdbGenreIds?.length || (it.origLang && it.origLang !== 'ja')) return false;
      if (!sameNative && [...x.primary].filter(n => y.primary.has(n)).length < 2) return false;
    }
    if (bucket === 'MOVIE' && Number(a.dur) && Number(b.dur) && Math.abs(a.dur - b.dur) > 10) return false;
    if (!sameNative && a.romaji && b.romaji && normTitleStr(a.romaji) !== normTitleStr(b.romaji) &&
        !_setsIntersect(x.originals, y.originals)) return false;
    if (bucket === 'SERIES' && Number(a.eps) && Number(b.eps) && Number(a.eps) !== Number(b.eps)) return false;
    if (_setsIntersect(x.primary, y.primary)) {
      // Для карточек разных баз один перевод без оригинала и без
      // сопоставимого хронометража или числа серий требует подтверждения.
      const cross = a.category !== b.category || cardSourceLabel(a) !== cardSourceLabel(b) ||
        (hasExternalCatalogIdPure(a) && hasExternalCatalogIdPure(b));
      const supported = sameNative || _setsIntersect(x.originals,y.originals) ||
        [...x.primary].filter(name => y.primary.has(name)).length > 1 ||
        (bucket === 'MOVIE' && Number(a.dur) > 0 && Number(b.dur) > 0) ||
        (bucket === 'SERIES' && Number(a.eps) > 0 && Number(b.eps) > 0);
      return !cross || supported;
    }
    // Один общий синоним двух разных произведений не связывает их.
    const aliasHit = (left, right) => [...left.aliases].some(n => n.length >= 4 && right.primary.has(n));
    return aliasHit(x,y) || aliasHit(y,x);
  }

  // На резервных карточках перевод и год часто единственные известные сведения.
  function isBackupVideo(item) {
    // У TVMaze с проверенной привязкой к TMDB уже есть исходное название и тип.
    if (item?.tmdb && item.imdbId && item.isTmdbAnime) return false;
    return !!item?.videoKey || ['iTunes', 'TVMaze'].includes(item?.cardSource || item?.src || item?.extSrc);
  }

  function possibleVideoPair(a, b) {
    if (!a || !b || a === b || hasManualOrigin(a) || hasManualOrigin(b) ||
        !(isAnimeRecord(a) || isAnimeRecord(b) || isBackupVideo(a) || isBackupVideo(b))) return false;
    const type = normalizeContentTypeBucket(a);
    if (!['MOVIE','SERIES'].includes(type) || type !== normalizeContentTypeBucket(b) ||
        !(Number(a.year) >= 1900) || Number(a.year) !== Number(b.year) || catalogIdentityConflict(a,b) ||
        haveSharedExternalCatalogId(a,b) || !_areDupMarkersCompatibleForBucket(a,b,type)) return false;
    if ([a,b].some(it => it.tmdbGenreIds?.length && !it.tmdbGenreIds.map(Number).includes(16)) &&
        (isAnimeRecord(a) || isAnimeRecord(b))) return false;
    if (type === 'SERIES' && Number(a.eps) && Number(b.eps) && Number(a.eps) !== Number(b.eps)) return false;
    if (type === 'MOVIE' && Number(a.dur) && Number(b.dur) && Math.abs(a.dur - b.dur) > 10) return false;
    const x = animeIdentityNames(a), y = animeIdentityNames(b);
    if (!_setsIntersect(x.primary,y.primary)) return false;
    if ([...x.originals].some(extractCjkCore) && [...y.originals].some(extractCjkCore) &&
        !_setsIntersect(x.originals,y.originals)) return false;
    return !isExactCrossSourceDuplicate(a,b).isDuplicate;
  }

  // Привязка принадлежит одной записи. Номера второй базы не копируем
  // в основную карточку, чтобы отвязка действительно отменяла совпадение.
  function linkIdentity(item) {
    const card = {cardSource:cardSourceLabel(item)};
    for (const k of ['title','category','format','year','eps','seasons','seasonNumber','dur','aniId','mal','shikiId',
        'kitsuId','tmdb','imdbId','videoKey','isTmdbAnime','romaji','titleOrig','titleEn']) {
      if (item[k]) card[k] = item[k];
    }
    if (item.orig) card.titleOrig = item.orig;
    if (item.en) card.titleEn = item.en;
    return card;
  }

  // Для двух сохранённых записей держим обратимую разницу личных полей.
  // Обложки, номера и источник основной карточки остаются её собственными.
  const linkFields = ['fav','pin','status','watchedEps','eps','rewatchCount','rating','criteria',
    'completedAt','lastCompletedAt','addedAt','lastActionAt','myNote','_noteVariants','tags','lists'];

  function linkSavedPair(primary, other) {
    if (hasManualOrigin(primary) || hasManualOrigin(other)) return primary;
    const merged = mergeDuplicatePersonalFields(primary, other);
    if (merged.eps && merged.watchedEps > merged.eps) merged.eps = other.eps || 0;
    normalizeItemProgress(merged);
    const changes = {};
    for (const k of linkFields) {
      if (!sameField(primary[k],merged[k])) changes[k] = {before:primary[k] ?? null, after:merged[k] ?? null};
    }
    const saved = snapshotItemFields(other);
    if (other._noteVariants?.length) saved._noteVariants = other._noteVariants;
    const link = {card:linkIdentity(other), saved, changes:JSON.parse(JSON.stringify(changes))};
    merged.confirmedLinks = [...(primary.confirmedLinks || []), link];
    return merged;
  }

  function separateVideoLink(item, link) {
    const primary = {...item, confirmedLinks:item.confirmedLinks.filter(l => l !== link)};
    if (!primary.confirmedLinks.length) delete primary.confirmedLinks;
    if (!link.saved) return [primary];
    for (const k of linkFields) {
      const change = link.changes?.[k];
      // Более поздняя правка пользователя важнее снимка.
      if (!change || !sameField(primary[k],change.after)) continue;
      if (change.before == null) delete primary[k];
      else primary[k] = change.before;
    }
    return [primary, {...link.saved, kind:'title'}];
  }

  function readVideoLinks(item) {
    const result = {};
    if (/^(?:itunes|tvmaze):[1-9]\d*$/.test(item.videoKey)) result.videoKey = item.videoKey;
    if (!Array.isArray(item.confirmedLinks)) return result;
    const links = [];
    for (const entry of item.confirmedLinks) {
      if (!entry?.card?.title || typeof entry.card.title !== 'string') continue;
      const link = {card:linkIdentity(entry.card)};
      if (entry.saved) {
        const saved = snapshotItemFields(entry.saved);
        if (!Number.isSafeInteger(Number(saved.id)) || Number(saved.id) <= 0 ||
            typeof saved.title !== 'string' || saved.confirmedLinks) continue;
        link.saved = saved;
        link.changes = entry.changes;
      }
      links.push(link);
    }
    if (links.length) result.confirmedLinks = links;
    return result;
  }

  function matchesConfirmedLink(owner, item) {
    if (!Array.isArray(owner?.confirmedLinks) || !owner.confirmedLinks.length || !item || catalogIdentityConflict(owner,item)) return false;
    return owner.confirmedLinks.some(({card}) => {
      if (!card || catalogIdentityConflict(card,item)) return false;
      if (haveSharedExternalCatalogId(card,item)) return true;
      // В старых выгрузках iTunes может отсутствовать номер.
      return !card.videoKey && !hasExternalCatalogIdPure(card) && cardSourceLabel(item) === card.cardSource &&
        card.title === item.title && Number(card.year) === Number(item.year) && card.category === item.category &&
        normalizeContentTypeBucket(card) === normalizeContentTypeBucket(item);
    });
  }

  // Точное определение кросс-базового дубликата (Shikimori / AniList / MAL / TMDB):
  // 1) Общий внешний ID (mal_id/shikiId, aniId, tmdb, imdbId, mdId в одном пространстве имён), ИЛИ
  // 2) Полное совпадение оригинального/канонического названия, года выхода и типа контента (фильм/сериал/OVA/спешл/манга/ранобэ).
  function isExactCrossSourceDuplicate(a, b) {
    if (!a || !b || a === b) return { isDuplicate: false, reason: '' };
    if (catalogIdentityConflict(a, b)) return { isDuplicate: false, reason: '' };
    if (haveSharedExternalCatalogId(a, b)) return { isDuplicate: true, reason: 'shared_id' };
    if (matchesConfirmedLink(a,b) || matchesConfirmedLink(b,a)) return { isDuplicate:true, reason:'confirmed' };
    if (isBackupVideo(a) || isBackupVideo(b)) return { isDuplicate:false, reason:'' };

    const nsA = getItemMediaNamespace(a);
    const nsB = getItemMediaNamespace(b);
    if (nsA !== nsB) return { isDuplicate: false, reason: '' };

    const ya = parseInt(a.year, 10) || 0;
    const yb = parseInt(b.year, 10) || 0;
    if (ya < 1900 || yb < 1900 || ya !== yb) return { isDuplicate: false, reason: '' };

    const typeA = normalizeContentTypeBucket(a);
    const typeB = normalizeContentTypeBucket(b);
    if (!typeA || !typeB || typeA !== typeB) return { isDuplicate: false, reason: '' };

    if (nsA === 'watch') {
      const epsA = parseInt(a.eps, 10) || 0;
      const epsB = parseInt(b.eps, 10) || 0;
      if (epsA > 0 && epsB > 0 && ((epsA <= 2 && epsB >= 6) || (epsB <= 2 && epsA >= 6))) {
        return { isDuplicate: false, reason: '' };
      }
    }

    if (!_areDupMarkersCompatibleForBucket(a, b, typeA)) {
      return { isDuplicate: false, reason: '' };
    }

    if (isAnimeRecord(a) || isAnimeRecord(b)) {
      return animeNamesMatch(a, b, typeA)
        ? { isDuplicate: true, reason: 'orig_year_type' }
        : { isDuplicate: false, reason: '' };
    }

    const titlesA = _collectCanonicalTitleVariants(a, typeA);
    const titlesB = _collectCanonicalTitleVariants(b, typeB);
    if (_setsIntersect(titlesA, titlesB)) {
      return { isDuplicate: true, reason: 'orig_year_type' };
    }
    return { isDuplicate: false, reason: '' };
  }

  function _scorePosterCandidate(url) {
    const u = String(url || '').trim();
    if (!u) return 0;
    if (/(?:missing|no[_-]?poster|placeholder|default\.png|blank\.)/i.test(u)) return 0;
    if (/^data:image\//i.test(u)) return 25;
    if (!/^https?:\/\//i.test(u)) return 0;
    let s = 100;
    if (/\/(?:extraLarge|large|original|w500|w780|w600|main_2x)\b/i.test(u)) s += 15;
    if (/\/(?:preview|x48|x96|w92|w154|w185|thumb)\b/i.test(u)) s -= 15;
    if (/anilist\.co|tmdb\.org|cub\.|shikimori|shiki|myanimelist|mangadex/i.test(u)) s += 5;
    return s;
  }

  function pickBestPosterForMergedItem(a, b) {
    const pool = [];
    const seen = new Set();
    const push = u => {
      const s = String(u || '').trim();
      if (!s || seen.has(s) || _scorePosterCandidate(s) <= 0) return;
      seen.add(s);
      pool.push(s);
    };
    push(a?.poster);
    (Array.isArray(a?.posterFallbacks) ? a.posterFallbacks : []).forEach(push);
    push(b?.poster);
    (Array.isArray(b?.posterFallbacks) ? b.posterFallbacks : []).forEach(push);
    if (!pool.length) {
      return { poster: String(a?.poster || b?.poster || '').trim(), posterFallbacks: [] };
    }
    const ranked = pool
      .map((u, idx) => ({ u, idx, score: _scorePosterCandidate(u) }))
      .sort((x, y) => (y.score - x.score) || (x.idx - y.idx));
    return {
      poster: ranked[0].u,
      posterFallbacks: ranked.map(x => x.u).slice(0, 6)
    };
  }

  function pickBestExtRatingForMergedItem(a, b) {
    const parseR = it => {
      const v = Number(String(it?.extRating ?? it?.ext ?? '').replace(',', '.'));
      return (Number.isFinite(v) && v > 0 && v <= 10) ? Math.round(v * 100) / 100 : 0;
    };
    const rA = parseR(a);
    const rB = parseR(b);
    if (rB > rA) {
      return {
        extRating: b?.extRating ?? b?.ext ?? rB,
        ext: b?.ext ?? b?.extRating ?? rB,
        extSrc: String(b?.extSrc || b?.src || a?.extSrc || a?.src || '')
      };
    }
    if (rA > 0) {
      return {
        extRating: a?.extRating ?? a?.ext ?? rA,
        ext: a?.ext ?? a?.extRating ?? rA,
        extSrc: String(a?.extSrc || a?.src || b?.extSrc || b?.src || '')
      };
    }
    return {
      extRating: a?.extRating || b?.extRating || '',
      ext: a?.ext || b?.ext || '',
      extSrc: String(a?.extSrc || a?.src || b?.extSrc || b?.src || '')
    };
  }

  // Транзитивное объединение дубликатов в связные группы (BFS) с защитой от склейки разных сезонов/ID
  function clusterDuplicateItemGroups(itemsList, areSameFn, /** @type {((idx: number, item: any) => number[] | null) | null} */ getPeerIndicesFn = null) {
    const list = Array.isArray(itemsList) ? itemsList : [];
    const n = list.length;
    if (n < 2 || typeof areSameFn !== 'function') return [];

    const visited = new Uint8Array(n);
    const groups = [];

    for (let i = 0; i < n; i++) {
      if (visited[i] || !list[i]) continue;
      visited[i] = 1;
      const groupIndices = [i];
      const queue = [i];

      while (queue.length) {
        const curIdx = queue.shift();
        if (curIdx === undefined) continue;
        const curItem = list[curIdx];
        const peerIndices = typeof getPeerIndicesFn === 'function'
          ? getPeerIndicesFn(curIdx, curItem)
          : null;

        const checkCandidate = j => {
          if (j === curIdx || j < 0 || j >= n || visited[j]) return;
          const cand = list[j];
          if (!cand) return;
          const exactCur = isExactCrossSourceDuplicate(curItem, cand);
          if (!exactCur.isDuplicate && !areSameFn(curItem, cand)) return;
          // Проверяем совместимость со ВСЕМИ уже вошедшими в группу элементами (защита от транзитивного моста между разными сезонами)
          for (const gIdx of groupIndices) {
            const member = list[gIdx];
            if (!selectDuplicateCandidates(member, [cand]).length) return;
            // Общий внешний ID (mal_id / shikiId / aniId / tmdb / imdbId / mdId) или точное совпадение (оригинал + год + тип)
            // считаются авторитетным совпадением и не должны отбрасываться из-за различий SPECIAL vs MOVIE между базами
            const exactMem = isExactCrossSourceDuplicate(member, cand);
            if (exactMem.isDuplicate) continue;
            if (isAnimeRecord(member) || isAnimeRecord(cand)) return;
            if (!areFormatsAndEpisodesCompatible(member, cand)) return;
            const mA = _extractImportMarker(member.title || member.titleEn || member.romaji || '');
            const mB = _extractImportMarker(cand.title || cand.titleEn || cand.romaji || '');
            if (!areSeasonMarkersCompatible(mA, mB)) return;
          }
          visited[j] = 1;
          groupIndices.push(j);
          queue.push(j);
        };

        if (peerIndices) {
          for (const j of peerIndices) checkCandidate(j);
        } else {
          for (let j = 0; j < n; j++) checkCandidate(j);
        }
      }

      if (groupIndices.length > 1) {
        groups.push(groupIndices.map(idx => list[idx]));
      }
    }

    groups.sort((ga, gb) => {
      if (gb.length !== ga.length) return gb.length - ga.length;
      const ta = String(ga[0]?.title || '').replace(/^["«»„“'()\[\]\s]+/, '').replace(/ё/gi, 'е');
      const tb = String(gb[0]?.title || '').replace(/^["«»„“'()\[\]\s]+/, '').replace(/ё/gi, 'е');
      return ta.localeCompare(tb, 'ru', { numeric: true, sensitivity: 'base' });
    });

    return groups;
  }

  // Делит найденные группы дубликатов на:
  // - autoGroups: точные дубликаты без конфликтов, заранее отмеченные в диалоге
  // - manualGroups: нечёткие / спорные совпадения — требуют подтверждения пользователем
  function splitDuplicateGroupsByAutoEligibility(groups) {
    const autoGroups = [];
    const manualGroups = [];
    for (const grp of (Array.isArray(groups) ? groups : [])) {
      if (!Array.isArray(grp) || grp.length < 2) continue;
      // Проверяем, что группа связна по точным кросс-базовым правилам и не имеет конфликтов ID
      let hasConflict = false;
      for (let i = 0; i < grp.length && !hasConflict; i++) {
        for (let j = i + 1; j < grp.length; j++) {
          if (catalogIdentityConflict(grp[i], grp[j]) || duplicatePersonalConflicts(grp[i], grp[j]).length ||
              grp[i].needsReview || grp[j].needsReview || grp[i]._noteVariants?.length || grp[j]._noteVariants?.length) {
            hasConflict = true;
            break;
          }
        }
      }
      if (hasConflict) {
        manualGroups.push(grp);
        continue;
      }
      const seen = new Uint8Array(grp.length);
      seen[0] = 1;
      const q = [0];
      let reached = 1;
      while (q.length) {
        const u = q.shift();
        if (u === undefined) continue;
        for (let v = 0; v < grp.length; v++) {
          if (seen[v]) continue;
          if (isExactCrossSourceDuplicate(grp[u], grp[v]).isDuplicate) {
            seen[v] = 1;
            reached++;
            q.push(v);
          }
        }
      }
      if (reached === grp.length) autoGroups.push(grp);
      else manualGroups.push(grp);
    }
    return { autoGroups, manualGroups };
  }

  // Дедупликация одинаковых частей внутри одной франшизы (сохраняет лучший постер, рейтинг и пользовательский прогресс)
  function deduplicateFranchiseParts(partsList) {
    const list = (Array.isArray(partsList) ? partsList : []).filter(x => x && typeof x === 'object');
    if (list.length < 2) return list.slice();

    const statusPriority = st => {
      if (st === 'Просмотрено/Прочитано') return 5;
      if (st === 'Пересматриваю') return 4;
      if (st === 'Смотрю/Читаю') return 3;
      if (st === 'Отложено') return 2;
      if (st === 'Брошено') return 1;
      return 0;
    };
    const hasRuStr = s => /[а-яё]/i.test(String(s || ''));
    const partQualityScore = it => {
      let s = 0;
      const ids = extractItemExternalIdSet(it);
      if (ids.ani || ids.mals.size || ids.tmdb || ids.imdb || ids.md) s += 40;
      s += statusPriority(it.status) * 6;
      if (Number(it.rating) > 0) s += 20;
      if (hasRuStr(it.title)) s += 8;
      s += Math.round(_scorePosterCandidate(it.poster) / 10);
      const er = Number(String(it.extRating ?? it.ext ?? '').replace(',', '.')) || 0;
      if (er > 0) s += Math.min(10, er);
      if (it.description || it.desc) s += 4;
      return s;
    };

    const areFranchisePartsDuplicate = (a, b) => {
      if (_itemsHaveConflictingExternalIds(a, b)) return false;
      if (isExactCrossSourceDuplicate(a, b).isDuplicate) return true;
      if (isAnimeRecord(a) || isAnimeRecord(b)) return false;
      // Дополнительно внутри одной франшизы: одинаковые название + год + тип (даже если один из элементов без внешнего ID)
      const nsA = getItemMediaNamespace(a);
      const nsB = getItemMediaNamespace(b);
      if (nsA !== nsB) return false;
      const ya = parseInt(a.year, 10) || 0;
      const yb = parseInt(b.year, 10) || 0;
      if (ya > 0 && yb > 0 && ya !== yb) return false;
      if (ya <= 0 && yb <= 0) return false;
      const typeA = normalizeContentTypeBucket(a);
      const typeB = normalizeContentTypeBucket(b);
      if (typeA && typeB && typeA !== typeB) return false;
      if (!typeA && !typeB) return false;
      if (!_areDupMarkersCompatibleForBucket(a, b, typeA || typeB)) return false;
      const epsA = parseInt(a.eps, 10) || 0;
      const epsB = parseInt(b.eps, 10) || 0;
      if (nsA === 'watch' && epsA > 0 && epsB > 0 && ((epsA <= 2 && epsB >= 6) || (epsB <= 2 && epsA >= 6))) return false;
      const tA = _collectCanonicalTitleVariants(a, typeA || typeB);
      const tB = _collectCanonicalTitleVariants(b, typeA || typeB);
      return _setsIntersect(tA, tB);
    };

    const clusters = [];
    const visited = new Uint8Array(list.length);
    for (let i = 0; i < list.length; i++) {
      if (visited[i]) continue;
      visited[i] = 1;
      const grp = [list[i]];
      for (let j = i + 1; j < list.length; j++) {
        if (visited[j]) continue;
        const anime = isAnimeRecord(list[j]) || grp.some(isAnimeRecord);
        if (anime ? grp.every(member => areFranchisePartsDuplicate(member, list[j]))
          : grp.some(member => areFranchisePartsDuplicate(member, list[j])) && !grp.some(member => _itemsHaveConflictingExternalIds(member, list[j]))) {
          visited[j] = 1;
          grp.push(list[j]);
        }
      }
      clusters.push(grp);
    }

    return clusters.map(grp => {
      if (grp.length === 1) return grp[0];
      const ranked = grp.slice().sort((x, y) => partQualityScore(y) - partQualityScore(x));
      let merged = { ...ranked[0] };
      const mergedIds = [];
      const pushId = x => {
        if (x && x.id != null && !mergedIds.includes(String(x.id))) mergedIds.push(String(x.id));
      };
      pushId(merged);

      for (let k = 1; k < ranked.length; k++) {
        const other = ranked[k];
        pushId(other);

        // Лучший постер и запасные постеры
        const bestPoster = pickBestPosterForMergedItem(merged, other);
        if (bestPoster.poster) merged.poster = bestPoster.poster;
        if (bestPoster.posterFallbacks.length) merged.posterFallbacks = bestPoster.posterFallbacks;

        // Лучший внешний рейтинг
        const bestRating = pickBestExtRatingForMergedItem(merged, other);
        if (bestRating.extRating) merged.extRating = bestRating.extRating;
        if (bestRating.ext) merged.ext = bestRating.ext;
        if (bestRating.extSrc) merged.extSrc = bestRating.extSrc;

        // Пользовательский статус, оценка и прогресс
        if (statusPriority(other.status) > statusPriority(merged.status)) merged.status = other.status;
        const mrA = Number(merged.rating) || 0;
        const mrB = Number(other.rating) || 0;
        if (mrB > mrA) merged.rating = other.rating;
        merged.fav = Boolean(merged.fav || other.fav);
        merged.pin = Boolean(merged.pin || other.pin);
        merged.watchedEps = Math.max(Number(merged.watchedEps) || 0, Number(other.watchedEps) || 0);
        merged.eps = Math.max(Number(merged.eps) || 0, Number(other.eps) || 0);
        if (!merged.dur && other.dur) merged.dur = other.dur;
        if (!merged.year && other.year) merged.year = other.year;
        if (!merged.format && other.format) merged.format = other.format;

        // Внешние ID со всех баз
        if (!Number(merged.aniId) && Number(other.aniId) > 0) merged.aniId = Number(other.aniId);
        if (!Number(merged.mal) && Number(other.mal) > 0) merged.mal = Number(other.mal);
        if (!Number(merged.shikiId) && Number(other.shikiId) > 0) merged.shikiId = Number(other.shikiId);
        if (!merged.mal && merged.shikiId) merged.mal = merged.shikiId;
        if (!merged.kitsuId && other.kitsuId) merged.kitsuId = other.kitsuId;
        if (!merged.tmdb && other.tmdb) merged.tmdb = other.tmdb;
        if (!merged.imdbId && other.imdbId) merged.imdbId = other.imdbId;
        if (!merged.mdId && other.mdId) merged.mdId = other.mdId;

        // Русское название в приоритете с сохранением оригинала
        if (hasRuStr(other.title) && !hasRuStr(merged.title)) {
          if (!merged.titleEn && merged.title) merged.titleEn = merged.title;
          merged.title = other.title;
        }
        ['titleEn', 'en', 'romaji', 'titleOrig', 'orig', 'description', 'desc', 'studio', 'author', 'trailerId'].forEach(f => {
          if (!merged[f] && other[f]) merged[f] = other[f];
        });
        if (Array.isArray(other.tags) && other.tags.length) {
          merged.tags = [...new Set([...(Array.isArray(merged.tags) ? merged.tags : []), ...other.tags])];
        }
      }
      if (mergedIds.length > 1) merged._mergedPartIds = mergedIds;
      return merged;
    });
  }

  // Идемпотентный планировщик слияния дубликатов: удаляет дубликаты по ссылке на объект (не теряя победителя даже при совпадении id)
  // и формирует полный список docId + rawId для надёжной очистки облака и локального кэша.
  function planDuplicateMerge(itemsList, groups, scoreFn, mergeFn, opts = {}) {
    const list = Array.isArray(itemsList) ? itemsList : [];
    const grpList = Array.isArray(groups) ? groups : [];
    const uid = String(opts.uid || '');
    const nowTs = Number(opts.nowTs) || Date.now();
    const getDocId = typeof opts.getDocIdFn === 'function'
      ? opts.getDocIdFn
      : (it => (it && it._docId) ? String(it._docId) : (uid ? `${uid}_${it.id}` : String(it.id)));

    const removedRefSet = new Set();
    const winnerByRef = new Map();
    const winners = [];
    const removedItems = [];
    const removedDocIdsSet = new Set();
    const removedRawIdsSet = new Set();

    grpList.forEach(grp => {
      if (!Array.isArray(grp) || grp.length < 2) return;
      if (grp.some(hasManualOrigin)) return;
      const sorted = [...grp].sort((x, y) => (Number(scoreFn(y)) || 0) - (Number(scoreFn(x)) || 0));
      const baseRef = sorted[0];
      let winner = { ...baseRef };
      for (let k = 1; k < sorted.length; k++) {
        const dupRef = sorted[k];
        winner = mergeFn(winner, dupRef);
        removedRefSet.add(dupRef);
        removedItems.push(dupRef);
        if (dupRef && dupRef.id != null) {
          const rawId = String(dupRef.id);
          // Никогда не помечаем ID победителя как удалённый, если у дубля случайно совпал тот же id
          if (String(winner.id) !== rawId) {
            removedRawIdsSet.add(rawId);
            if (uid) removedDocIdsSet.add(`${uid}_${rawId}`);
          }
        }
        const pId = getDocId(dupRef);
        const wDocId = getDocId(winner);
        if (pId && pId !== wDocId) removedDocIdsSet.add(String(pId));
        if (dupRef?._docId && String(dupRef._docId) !== wDocId) removedDocIdsSet.add(String(dupRef._docId));
      }
      winner.updatedAt = Math.max(Number(winner.updatedAt || 0) + 1, nowTs);
      winnerByRef.set(baseRef, winner);
      winners.push(winner);
    });

    const nextItems = [];
    for (const it of list) {
      if (removedRefSet.has(it)) continue;
      nextItems.push(winnerByRef.get(it) || it);
    }

    return {
      nextItems,
      winners,
      removedItems,
      removedDocIds: [...removedDocIdsSet],
      removedRawIds: [...removedRawIdsSet]
    };
  }

  // --- Шаг 2: Парсинг длительности, чистая мета-строка мини-карточек и скрытие пустой «Моей оценки» ---
  function parseDurationToMinutes(raw) {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
    }
    const s = String(raw || '').trim().toLowerCase();
    if (!s || /^(?:unknown|n\/a|none|не\s*указан[оа]?|-|—)$/i.test(s)) return 0;

    // Формат «1:52» или «01:52:00» (часы:минуты)
    const colonMatch = s.match(/^(\d{1,2})\s*:\s*(\d{2})(?:\s*:\s*\d{2})?$/);
    if (colonMatch) {
      const h = Number(colonMatch[1]) || 0;
      const m = Number(colonMatch[2]) || 0;
      return h * 60 + m;
    }

    // Формат «1 hr 52 min», «2 hr», «1 ч 45 мин», «2 часа 10 мин.»
    const hrMatch = s.match(/(\d+(?:[.,]\d+)?)\s*(?:hr|hrs|hour|hours|h|ч|час|часа|часов)(?=$|[^a-zа-яё])/i);
    const minMatch = s.match(/(\d+(?:[.,]\d+)?)\s*(?:min|mins|minute|minutes|m|мин|минут|минуты|минута)(?=$|[^a-zа-яё])/i);
    if (hrMatch || minMatch) {
      const hrs = hrMatch ? parseFloat(hrMatch[1].replace(',', '.')) || 0 : 0;
      const mins = minMatch ? parseFloat(minMatch[1].replace(',', '.')) || 0 : 0;
      const total = Math.round(hrs * 60 + mins);
      return total > 0 ? total : 0;
    }

    // Чистое число (минуты)
    const numMatch = s.match(/^(\d+(?:[.,]\d+)?)$/);
    if (numMatch) {
      const v = Math.round(parseFloat(numMatch[1].replace(',', '.')) || 0);
      return v > 0 ? v : 0;
    }
    return 0;
  }

  function shouldReplaceItemDurationWithCatalog(item, catalogDur, opts = {}) {
    const dbDur = Math.max(0, Math.round(Number(catalogDur) || 0));
    if (!item || typeof item !== 'object' || dbDur <= 0 || hasManualOrigin(item)) return false;
    if (opts.forceManual) return true;
    const curDur = Math.max(0, Math.round(Number(item.dur) || 0));
    if (curDur === dbDur) return false;
    if (curDur <= 0) return true;
    const hasCatalogLink = Boolean(
      item.tmdb || item.aniId || item.mal || item.shikiId || item.imdbId
    );
    if (item.isManual && !hasCatalogLink) return false;
    // Заменяем устаревшую заглушку 24 мин / 105 мин / 110 мин или некорректную длительность у привязанных тайтлов
    if (curDur === 24 || curDur === 105 || curDur === 110) return true;
    const fmt = String(item.format || '').trim().toUpperCase();
    const isMovie = item.category === 'Фильм' || fmt === 'MOVIE' || String(item.tmdb || '').startsWith('movie/');
    if (isMovie && hasCatalogLink) return true;
    if (hasCatalogLink && Math.abs(curDur - dbDur) >= 5) return true;
    return false;
  }

  function formatMiniCardMetaLine(item, fmtLabel = '', opts = {}) {
    if (!item || typeof item !== 'object') return '';
    const yearStr = String(item.year || '').trim();
    const fmtStr = String(fmtLabel || '').trim();
    const cat = String(item.category || '').trim();
    const fmtUpper = String(item.format || '').trim().toUpperCase();
    const isMovie = cat === 'Фильм' || fmtUpper === 'MOVIE' || String(item.tmdb || '').startsWith('movie/');
    const isRead = isReadCategory(cat);
    const unit = isRead ? 'гл.' : 'эп.';
    const total = Math.max(0, Math.floor(Number(item.eps) || 0));
    const watched = Math.max(0, Math.floor(Number(item.watchedEps) || 0));

    let epsStr = '';
    if (!isMovie) {
      const showProgress = Boolean(opts.includeProgress)
        && isTrackableProgressItem(item)
        && (
          item.status === 'Смотрю/Читаю'
          || item.status === 'Пересматриваю'
          || (watched > 0 && (total === 0 || watched < total) && item.status !== 'Просмотрено/Прочитано')
        );
      if (showProgress) {
        if (total > 0) epsStr = `${Math.min(watched, total)} / ${total} ${unit}`;
        else if (watched > 0) epsStr = `${watched} ${unit}`;
      } else if (total > 0) {
        epsStr = `${total} ${unit}`;
      }
    }

    return [yearStr, fmtStr, epsStr].filter(Boolean).join(' • ');
  }

  function resolveTitleRatingDisplay(item) {
    const it = item && typeof item === 'object' ? item : {};
    const myNum = parseFloat(String(it.rating || '').replace(',', '.')) || 0;
    const hasMyRating = myNum > 0;
    const myRating = hasMyRating ? String(it.rating).trim() : '';

    const rawExt = it.extRating != null && String(it.extRating).trim() !== ''
      ? String(it.extRating).trim()
      : (it.ext != null ? String(it.ext).trim() : '');
    const extNum = parseFloat(rawExt.replace(',', '.')) || 0;
    const hasExtRating = extNum > 0;
    const extRating = hasExtRating ? rawExt : '';
    const extSrc = String(it.extSrc || it.src || '').trim();

    return {
      hasMyRating,
      myRating,
      myRatingLabel: hasMyRating ? `★ ${myRating} / 10` : '',
      hasExtRating,
      extRating,
      extSrc,
      extRatingLabel: hasExtRating ? `★ ${extRating}${extSrc ? ` (${extSrc})` : ''}` : ''
    };
  }

  function formatTitleRatingLine(item) {
    const info = resolveTitleRatingDisplay(item);
    const parts = [];
    if (info.hasMyRating) {
      parts.push(`★ Моя оценка: ${info.myRating}/10`);
    }
    if (info.hasExtRating) {
      const prefix = info.hasMyRating ? '' : '★ ';
      parts.push(`${prefix}Рейтинг сообщества: ${info.extRating}${info.extSrc ? ` (${info.extSrc})` : ''}`);
    }
    let text = parts.join(' | ');
    const c = item && typeof item === 'object' ? item.criteria : null;
    if (info.hasMyRating && c && typeof c === 'object') {
      text += ` · [Сюжет: ${c.story} | Рисовка: ${c.art} | Герои: ${c.chars} | Музыка: ${c.music}]`;
    }
    return text;
  }

  // --- Шаг 3: Фильтрация и очистка альтернативных названий (без лишних языков и дублей латиницей) ---
  const ALT_FORBIDDEN_SCRIPT_RE = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0E00-\u0E7F\u0900-\u0DFF\u0370-\u03FF\u0530-\u058F\u10A0-\u10FF\u1EA0-\u1EFF\u0110\u0111]/;
  const ALT_NON_RU_CYRILLIC_RE = /[іїєґўђјљњћџѕ]/i;
  const ALT_UKRAINIAN_WORD_RE = /(?:^|[^а-яёіїєґ])(мисливець|мисливці|хлопець|хлопці|дівчина|дівчата|кохання|подорож|подорожі|пригоди|таємниця|володар|серце|лицар|лицарі|переродження|повернення|полювання|помста|оповідь|наречена|життєпис|підземелля|світанок)(?=$|[^а-яёіїєґ])/i;
  const ALT_NON_EN_LATIN_DIACRITIC_RE = /[ąćęłńśźżčďěňřšťůžğışİçăşț]/i;
  const ALT_CYRILLIC_RE = /[а-яё]/i;
  const ALT_LATIN_RE = /[a-z]/i;
  const ALT_NATIVE_CJK_RE = /[\u3040-\u30FF\u4E00-\u9FFF\u3400-\u4DBF\uAC00-\uD7AF]/;

  function _pickFirstNonEmptyTitleStr(val) {
    if (Array.isArray(val)) {
      for (const el of val) {
        const s = String(el || '').trim();
        if (s) return s;
      }
      return '';
    }
    return String(val || '').trim();
  }

  function _isCleanRussianAltTitle(str) {
    const s = String(str || '').trim();
    if (!s) return false;
    if (!ALT_CYRILLIC_RE.test(s)) return false;
    if (ALT_FORBIDDEN_SCRIPT_RE.test(s)) return false;
    if (ALT_NON_RU_CYRILLIC_RE.test(s)) return false;
    if (ALT_UKRAINIAN_WORD_RE.test(s)) return false;
    return true;
  }

  function _isCleanLatinAltTitle(str) {
    const s = String(str || '').trim();
    if (!s) return false;
    if (!ALT_LATIN_RE.test(s)) return false;
    if (ALT_CYRILLIC_RE.test(s)) return false;
    if (ALT_NATIVE_CJK_RE.test(s)) return false;
    if (ALT_FORBIDDEN_SCRIPT_RE.test(s)) return false;
    if (ALT_NON_EN_LATIN_DIACRITIC_RE.test(s)) return false;
    return true;
  }

  function _isCleanNativeOriginalTitle(str) {
    const s = String(str || '').trim();
    if (!s) return false;
    if (!ALT_NATIVE_CJK_RE.test(s)) return false;
    if (ALT_FORBIDDEN_SCRIPT_RE.test(s)) return false;
    if (ALT_CYRILLIC_RE.test(s)) return false;
    return true;
  }

  function normalizeAltTitleComparisonKey(str, stripYear = false) {
    let s = String(str || '').normalize('NFKC').toLowerCase();
    s = s.replace(/ё/g, 'е').replace(/[×✕✖*]/g, 'x');
    s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (stripYear) {
      s = s.replace(/\(\s*(?:19|20)\d{2}\s*\)/g, ' ').replace(/\b(?:19|20)\d{2}\b/g, ' ');
    }
    return s.replace(/[^\p{L}\p{N}]+/gu, '');
  }

  function extractCleanAlternativeTitles(item, mediaMeta = null) {
    const it = item && typeof item === 'object' ? item : {};
    const meta = /** @type {any} */ (mediaMeta && typeof mediaMeta === 'object' ? mediaMeta : null);
    const metaTitle = meta && meta.title && typeof meta.title === 'object' ? meta.title : null;

    const mainTitle = _pickFirstNonEmptyTitleStr(it.title);
    const mainIsRussian = _isCleanRussianAltTitle(mainTitle);
    const mainIsLatin = _isCleanLatinAltTitle(mainTitle);

    const seenExact = new Set();
    const seenBase = new Set();
    const registerIfUnique = candidate => {
      const val = String(candidate || '').trim();
      if (!val) return false;
      const exact = normalizeAltTitleComparisonKey(val, false);
      const base = normalizeAltTitleComparisonKey(val, true);
      if (!exact) return false;
      if (seenExact.has(exact)) return false;
      if (base && base.length >= 4 && seenBase.has(base)) return false;
      seenExact.add(exact);
      if (base && base.length >= 4) seenBase.add(base);
      return true;
    };

    if (mainTitle) registerIfUnique(mainTitle);

    const rawAltParts = String(it.alt || '')
      .split(/\s*(?:,|;|\||\n)\s*|\s+\/\s+/)
      .map(s => s.trim())
      .filter(Boolean);
    const metaSynonyms = Array.isArray(meta?.synonyms)
      ? meta.synonyms.map(s => String(s || '').trim()).filter(Boolean)
      : [];
    const altPool = [...metaSynonyms, ...rawAltParts];

    const rawRu = _pickFirstNonEmptyTitleStr(metaTitle?.russian)
      || _pickFirstNonEmptyTitleStr(meta?.russian)
      || _pickFirstNonEmptyTitleStr(it.titleRu);
    const rawEn = _pickFirstNonEmptyTitleStr(it.titleEn)
      || _pickFirstNonEmptyTitleStr(it.en)
      || _pickFirstNonEmptyTitleStr(metaTitle?.english);
    const rawRomaji = _pickFirstNonEmptyTitleStr(it.romaji)
      || _pickFirstNonEmptyTitleStr(metaTitle?.romaji);
    const rawOrig = _pickFirstNonEmptyTitleStr(metaTitle?.native)
      || _pickFirstNonEmptyTitleStr(it.titleOrig)
      || _pickFirstNonEmptyTitleStr(it.orig);

    const out = [];

    // 1. Русское название — только если в основном заголовке НЕ русское
    if (!mainIsRussian) {
      let ruCand = _isCleanRussianAltTitle(rawRu) ? rawRu : '';
      if (!ruCand) {
        ruCand = altPool.find(c => _isCleanRussianAltTitle(c)) || '';
      }
      if (ruCand && registerIfUnique(ruCand)) {
        out.push({ key: 'ru', label: 'Русское', value: ruCand });
      }
    }

    // 2. Английское название — если в основном заголовке русское (или иероглифы/ромадзи, отличные от английского)
    const mainMatchesRomaji = Boolean(
      mainIsLatin && rawRomaji && normalizeAltTitleComparisonKey(mainTitle, true) === normalizeAltTitleComparisonKey(rawRomaji, true)
    );
    const allowEnSlot = mainIsRussian || !mainIsLatin || mainMatchesRomaji;
    if (allowEnSlot) {
      let enCand = _isCleanLatinAltTitle(rawEn) ? rawEn : '';
      if (!enCand && _isCleanLatinAltTitle(rawOrig) && !_isCleanLatinAltTitle(rawRomaji)) {
        enCand = rawOrig;
      }
      if (enCand && registerIfUnique(enCand)) {
        out.push({ key: 'en', label: 'Английское', value: enCand });
      }
    }

    // 3. Ромадзи — японское название латиницей (без дублирования основного или английского)
    if (_isCleanLatinAltTitle(rawRomaji) && registerIfUnique(rawRomaji)) {
      out.push({ key: 'romaji', label: 'Ромадзи', value: rawRomaji });
    }

    // 4. Оригинальное название — японское иероглифами/каной (или оригинальное название на родном языке без мусорных языков и дублей)
    let origCand = _isCleanNativeOriginalTitle(rawOrig) ? rawOrig : '';
    if (!origCand) {
      origCand = altPool.find(c => _isCleanNativeOriginalTitle(c)) || '';
    }
    if (!origCand && mainIsRussian && rawOrig && !ALT_FORBIDDEN_SCRIPT_RE.test(rawOrig) && !ALT_CYRILLIC_RE.test(rawOrig) && ALT_LATIN_RE.test(rawOrig)) {
      origCand = rawOrig;
    }
    if (origCand && registerIfUnique(origCand)) {
      out.push({ key: 'orig', label: 'Оригинал', value: origCand });
    }

    return out;
  }

  // --- Шаг 4: Сортировка коллекции по дате последнего действия, любимые персонажи и зум постера ---
  // Только явные даты и старый формат номера, в котором записан момент добавления.
  function collectionDateTs(item, added) {
    const raw = added ? item.addedAt : (item.lastCompletedAt || item.completedAt);
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0) return value;
    const parsed = raw && parseCollectionDate(raw);
    if (parsed) return parsed;
    if (!added) return 0;
    const id = Number(item.id);
    return id > 1e14 ? Math.floor(id / 1000) : (id > 1e11 && id < 1e13 ? id : 0);
  }

  function getItemLastActivityTs(item) {
    if (!item || typeof item !== 'object') return 0;
    const toTs = v => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : 0;
    };
    const rawId = toTs(item.id);
    const bornTs = rawId > 1e14 ? Math.floor(rawId / 1000) : (rawId > 1e11 && rawId < 1e13 ? rawId : 0);
    return Math.max(
      toTs(item.lastActionAt),
      toTs(item.updatedAt),
      toTs(item.addedAt),
      bornTs
    );
  }

  function _normalizeTitleForSort(raw) {
    return String(raw || '')
      .trim()
      .replace(/^["«»„“'()\[\]\s]+/, '')
      .replace(/ё/gi, 'е')
      .replace(/\s+/g, ' ');
  }

  function compareCollectionItems(a, b, sortMode = 'dateDesc') {
    const pinDiff = (b && b.pin ? 1 : 0) - (a && a.pin ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;

    const mode = String(sortMode || 'dateDesc');
    const idA = Number(a?.id) || 0;
    const idB = Number(b?.id) || 0;
    const tsA = getItemLastActivityTs(a);
    const tsB = getItemLastActivityTs(b);
    const numVal = v => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };
    const cmpTitle = () => _normalizeTitleForSort(a?.title).localeCompare(
      _normalizeTitleForSort(b?.title),
      'ru',
      { numeric: true, sensitivity: 'base' }
    );

    if (['addedDesc', 'addedAsc', 'completedDesc', 'completedAsc'].includes(mode)) {
      const added = mode.startsWith('added');
      const left = collectionDateTs(a, added), right = collectionDateTs(b, added);
      // Неизвестные даты всегда внизу. Правки подборок не влияют даже на равные даты.
      if (!left && right) return 1;
      if (left && !right) return -1;
      if (left !== right) return mode.endsWith('Asc') ? left - right : right - left;
      return cmpTitle() || idA - idB;
    }
    if (mode === 'dateAsc') {
      if (tsA !== tsB) return tsA - tsB;
      const tDiff = cmpTitle();
      if (tDiff !== 0) return tDiff;
      return idA - idB;
    }
    if (mode === 'titleAsc' || mode === 'titleDesc') {
      const tDiff = cmpTitle();
      if (tDiff !== 0) return mode === 'titleAsc' ? tDiff : -tDiff;
      const yDiff = (numVal(a?.year) || 9999) - (numVal(b?.year) || 9999);
      if (yDiff !== 0) return yDiff;
      const catDiff = String(a?.category || '').localeCompare(String(b?.category || ''), 'ru');
      if (catDiff !== 0) return catDiff;
      return idA - idB;
    }
    if (['ratingDesc', 'ratingAsc', 'extDesc', 'extAsc'].includes(mode)) {
      const field = mode.startsWith('ext') ? 'extRating' : 'rating';
      const left = numVal(a?.[field]), right = numVal(b?.[field]);
      // Пустая оценка остаётся в конце при любом направлении.
      if (!left && right) return 1;
      if (left && !right) return -1;
      if (left !== right) return mode.endsWith('Asc') ? left - right : right - left;
    } else if (mode === 'yearDesc') {
      const diff = numVal(b?.year) - numVal(a?.year);
      if (diff !== 0) return diff;
    } else if (mode === 'yearAsc') {
      const diff = (numVal(a?.year) || 9999) - (numVal(b?.year) || 9999);
      if (diff !== 0) return diff;
    }

    if (tsB !== tsA) return tsB - tsA;
    const tDiff = cmpTitle();
    if (tDiff !== 0) return tDiff;
    return idB - idA;
  }

  const characterIds = ['aniCharId', 'shikiCharId', 'malCharId', 'tmdbPersonId'];

  function getFavCharacterKey(ch) {
    if (!ch || typeof ch !== 'object') return '';
    for (const field of characterIds) {
      const id = Number(ch[field]);
      if (Number.isSafeInteger(id) && id > 0) return field + ':' + id;
    }
    // Для старых записей без номера персонажа учитываем произведение.
    const name = String(ch.enName || ch.name || '').trim().toLowerCase();
    if (!name) return '';
    const source = ['sourceAniId', 'sourceShikiId', 'sourceMal', 'sourceTmdb', 'sourceMdId', 'sourceId']
      .find(field => ch[field] && String(ch[field]).trim() !== '0');
    const work = source ? [source, String(ch[source]).trim()] :
      [String(ch.sourceTitleEn || ch.sourceTitle || '').trim().toLowerCase(), String(ch.sourceYear || '')];
    return JSON.stringify([name, ...work]);
  }

  function normalizeFavCharacterEntry(ch) {
    if (!ch || typeof ch !== 'object') return null;
    const name = String(ch.name || ch.enName || '').trim();
    const enName = String(ch.enName || ch.name || '').trim();
    if (!name && !enName) return null;
    const entry = {
      name: name || enName,
      enName: enName || name,
      img: String(ch.img || '').trim(),
      vaName: String(ch.vaName || '').trim(),
      vaEn: String(ch.vaEn || '').trim(),
      vaImg: String(ch.vaImg || '').trim(),
      role: String(ch.role || 'MAIN').trim().toUpperCase() === 'SUPPORTING' ? 'SUPPORTING' : 'MAIN'
    };
    for (const field of characterIds) {
      const id = Number(ch[field]);
      if (Number.isSafeInteger(id) && id > 0) entry[field] = id;
    }
    if (ch.isLiveActor) entry.isLiveActor = true;
    const srcTitle = String(ch.sourceTitle || '').trim();
    if (srcTitle) entry.sourceTitle = srcTitle;
    const srcTitleEn = String(ch.sourceTitleEn || '').trim();
    if (srcTitleEn) entry.sourceTitleEn = srcTitleEn;
    const srcId = ch.sourceId != null ? String(ch.sourceId).trim() : '';
    if (srcId) entry.sourceId = srcId;
    const srcCat = String(ch.sourceCat || '').trim();
    if (srcCat) entry.sourceCat = srcCat;
    const srcAniId = Number(ch.sourceAniId);
    if (Number.isFinite(srcAniId) && srcAniId > 0) entry.sourceAniId = srcAniId;
    const srcMal = Number(ch.sourceMal);
    if (Number.isFinite(srcMal) && srcMal > 0) entry.sourceMal = srcMal;
    const srcShikiId = ch.sourceShikiId != null ? String(ch.sourceShikiId).trim() : '';
    if (srcShikiId) entry.sourceShikiId = srcShikiId;
    const srcTmdb = String(ch.sourceTmdb || '').trim();
    if (srcTmdb) entry.sourceTmdb = srcTmdb;
    const srcMdId = String(ch.sourceMdId || '').trim();
    if (srcMdId) entry.sourceMdId = srcMdId;
    const srcPoster = String(ch.sourcePoster || '').trim();
    if (srcPoster) entry.sourcePoster = srcPoster;
    const srcYear = String(ch.sourceYear || '').trim();
    if (srcYear) entry.sourceYear = srcYear;
    const srcFormat = String(ch.sourceFormat || '').trim();
    if (srcFormat) entry.sourceFormat = srcFormat;
    const addedAt = Number(ch.addedAt);
    entry.addedAt = Number.isFinite(addedAt) && addedAt > 0 ? addedAt : Date.now();
    return entry;
  }

  function resolveFavCharacterSourceTarget(favChar, collectionItems) {
    if (!favChar || typeof favChar !== 'object') return null;
    const list = Array.isArray(collectionItems) ? collectionItems.filter(it => it && !isManualTitleItem(it)) : [];
    const srcId = favChar.sourceId != null ? String(favChar.sourceId).trim() : '';
    const srcAniId = Number(favChar.sourceAniId) > 0 ? Number(favChar.sourceAniId) : 0;
    const srcMal = Number(favChar.sourceMal) > 0 ? Number(favChar.sourceMal) : 0;
    const srcShikiId = favChar.sourceShikiId != null ? String(favChar.sourceShikiId).trim() : '';
    const srcTmdb = String(favChar.sourceTmdb || '').trim();
    const srcMdId = String(favChar.sourceMdId || '').trim();
    const srcCat = String(favChar.sourceCat || '').trim();
    const srcTitle = String(favChar.sourceTitle || '').trim();
    const srcTitleEn = String(favChar.sourceTitleEn || '').trim();

    const norm = v => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const source = {title:srcTitle, titleEn:srcTitleEn, category:srcCat, format:favChar.sourceFormat,
      year:favChar.sourceYear, aniId:srcAniId, mal:srcMal, shikiId:srcShikiId, tmdb:srcTmdb, mdId:srcMdId};
    const srcTitleNorm = norm(srcTitle);
    const srcTitleEnNorm = norm(srcTitleEn);

    // 1. Exact ID match in user's collection
    let matched = null;
    if (srcId) {
      matched = list.find(it => it.id != null && String(it.id).trim() === srcId) || null;
    }
    if (srcCat === 'Аниме') {
      if (matched && catalogIdentityConflict(source, matched)) matched = null;
      const hits = matched ? [matched] : selectDuplicateCandidates(source,
        list.filter(it => isExactCrossSourceDuplicate(source, it).isDuplicate));
      if (hits.length === 1) return { matchedInCollection:true, item:hits[0] };
      // При неоднозначности открываем исходную карточку без чужого статуса.
      return { matchedInCollection:false, item:{ ...source, title:srcTitle || srcTitleEn, poster:favChar.sourcePoster } };
    }
    if (!matched && srcAniId) {
      matched = list.find(it => Number(it.aniId) === srcAniId && (!srcCat || it.category === srcCat))
        || list.find(it => Number(it.aniId) === srcAniId) || null;
    }
    if (!matched && srcMal) {
      matched = list.find(it => Number(it.mal) === srcMal && (!srcCat || it.category === srcCat))
        || list.find(it => Number(it.mal) === srcMal) || null;
    }
    if (!matched && srcShikiId) {
      matched = list.find(it => it.shikiId != null && String(it.shikiId).trim() === srcShikiId) || null;
    }
    if (!matched && srcTmdb) {
      matched = list.find(it => String(it.tmdb || '').trim() === srcTmdb) || null;
    }
    if (!matched && srcMdId) {
      matched = list.find(it => String(it.mdId || '').trim() === srcMdId) || null;
    }

    // 2. Title match in user's collection (supports legacy favChars that only stored sourceTitle)
    if (!matched && (srcTitleNorm || srcTitleEnNorm)) {
      const candidates = list.filter(it => {
        const names = [it.title, it.titleEn, it.titleRomaji, it.titleOrig].map(norm).filter(Boolean);
        return (srcTitleNorm && names.includes(srcTitleNorm)) || (srcTitleEnNorm && names.includes(srcTitleEnNorm));
      });
      if (candidates.length) {
        matched = (srcCat ? candidates.find(it => it.category === srcCat) : null) || candidates[0];
      }
    }

    if (matched) {
      return { matchedInCollection: true, item: matched };
    }

    // 3. Fallback synthetic catalog item so openFullTitlePage can still open it directly
    if (!srcTitle && !srcTitleEn && !srcAniId && !srcMal && !srcTmdb && !srcMdId) {
      return null;
    }
    const synthetic = {
      title: srcTitle || srcTitleEn || 'Без названия',
      titleEn: srcTitleEn || '',
      category: srcCat || 'Аниме'
    };
    if (srcAniId) synthetic.aniId = srcAniId;
    if (srcMal) synthetic.mal = srcMal;
    if (srcShikiId) synthetic.shikiId = srcShikiId;
    if (srcTmdb) synthetic.tmdb = srcTmdb;
    if (srcMdId) synthetic.mdId = srcMdId;
    if (favChar.sourcePoster) synthetic.poster = String(favChar.sourcePoster).trim();
    if (favChar.sourceYear) synthetic.year = String(favChar.sourceYear).trim();
    if (favChar.sourceFormat) synthetic.format = String(favChar.sourceFormat).trim();
    return { matchedInCollection: false, item: synthetic };
  }

  function toggleFavoriteCharacter(list, ch) {
    const arr = Array.isArray(list) ? list.filter(Boolean) : [];
    const key = getFavCharacterKey(ch);
    if (!key) return { list: arr.slice(), added: false, entry: null };
    const exists = arr.some(f => getFavCharacterKey(f) === key);
    if (exists) {
      return {
        list: arr.filter(f => getFavCharacterKey(f) !== key),
        added: false,
        entry: null
      };
    }
    const entry = normalizeFavCharacterEntry(ch);
    if (!entry) return { list: arr.slice(), added: false, entry: null };
    return {
      list: [entry, ...arr],
      added: true,
      entry
    };
  }

  function resolveFranchiseScopeInfo(countOrEntry, explicitScope = '') {
    let rawCount = 0;
    let custom = String(explicitScope || '').trim().toLowerCase();
    if (typeof countOrEntry === 'number') {
      rawCount = Math.max(0, Math.trunc(countOrEntry));
    } else if (Array.isArray(countOrEntry)) {
      rawCount = countOrEntry.length;
    } else if (countOrEntry && typeof countOrEntry === 'object') {
      if (!custom) {
        custom = String(countOrEntry.customScope || countOrEntry.scopeKind || countOrEntry.scopeLabel || '').trim().toLowerCase();
      }
      if (Array.isArray(countOrEntry.parts)) {
        rawCount = Math.max(countOrEntry.parts.length, Number(countOrEntry.partCount) || 0);
      } else if (Array.isArray(countOrEntry.items)) {
        rawCount = Math.max(countOrEntry.items.length, Number(countOrEntry.count) || 0);
      } else {
        rawCount = Math.max(0, Number(countOrEntry.partCount || countOrEntry.count) || 0);
      }
    }

    if (custom === 'trilogy' || custom === 'трилогия') {
      return { kind: 'trilogy', label: 'Трилогия', count: rawCount };
    }
    if (custom === 'duology' || custom === 'дилогия') {
      return { kind: 'duology', label: 'Дилогия', count: rawCount };
    }
    if (custom === 'franchise' || custom === 'франшиза') {
      return { kind: 'franchise', label: 'Франшиза', count: rawCount };
    }

    if (rawCount === 3) return { kind: 'trilogy', label: 'Трилогия', count: 3 };
    if (rawCount === 2) return { kind: 'duology', label: 'Дилогия', count: 2 };
    return { kind: 'franchise', label: 'Франшиза', count: rawCount };
  }

  function computePosterZoomScale(currentScale, actionOrDelta, opts = {}) {
    const min = Number.isFinite(Number(opts.min)) ? Number(opts.min) : 0.5;
    const max = Number.isFinite(Number(opts.max)) ? Number(opts.max) : 4;
    const wheelStep = Number.isFinite(Number(opts.wheelStep)) ? Number(opts.wheelStep) : 0.2;
    const buttonStep = Number.isFinite(Number(opts.buttonStep)) ? Number(opts.buttonStep) : 0.35;
    const cur = Number.isFinite(Number(currentScale)) && Number(currentScale) > 0 ? Number(currentScale) : 1;

    let next = cur;
    if (actionOrDelta === 'reset') {
      next = 1;
    } else if (actionOrDelta === 'in') {
      next = cur + buttonStep;
    } else if (actionOrDelta === 'out') {
      next = cur - buttonStep;
    } else if (actionOrDelta === 'toggle') {
      next = cur > 1.05 ? 1 : 2;
    } else if (typeof actionOrDelta === 'number') {
      if (actionOrDelta < 0) next = cur + wheelStep;
      else if (actionOrDelta > 0) next = cur - wheelStep;
    } else if (actionOrDelta && typeof actionOrDelta === 'object') {
      if (actionOrDelta.mode === 'factor') {
        const factor = Number(actionOrDelta.factor);
        if (Number.isFinite(factor) && factor > 0) next = cur * factor;
      } else {
        const dy = Number(actionOrDelta.deltaY) || 0;
        if (dy < 0) next = cur + wheelStep;
        else if (dy > 0) next = cur - wheelStep;
      }
    }

    const clamped = Math.max(min, Math.min(max, next));
    return Math.round(clamped * 100) / 100;
  }

  function clampPosterPanOffset(tx, ty, scale, stageW, stageH, imgW, imgH) {
    const s = Number(scale) || 1;
    if (s <= 1.001) return { tx: 0, ty: 0 };
    const sw = Math.max(0, Number(stageW) || 0);
    const sh = Math.max(0, Number(stageH) || 0);
    const iw = Math.max(0, Number(imgW) || 0);
    const ih = Math.max(0, Number(imgH) || 0);
    const margin = 40;
    const maxX = iw > 0 && sw > 0 ? Math.max(0, (iw * s - sw) / 2 + (iw * s > sw ? margin : 0)) : 0;
    const maxY = ih > 0 && sh > 0 ? Math.max(0, (ih * s - sh) / 2 + (ih * s > sh ? margin : 0)) : 0;
    const clamp = (v, lim) => {
      const n = Number(v);
      if (!Number.isFinite(n) || lim <= 0) return 0;
      return Math.round(Math.max(-lim, Math.min(lim, n)));
    };
    return {
      tx: clamp(tx, maxX),
      ty: clamp(ty, maxY)
    };
  }

  // --- Шаг 5: Группировка по франшизам и ссылка на GitHub ---

  const FRANCHISE_GENERIC_PREFIXES = new Set([
    'дом', 'мир', 'миры', 'жизнь', 'история', 'истории', 'тайна', 'тайны', 'любовь', 'город',
    'время', 'ночь', 'день', 'путь', 'легенда', 'легенды', 'хроники', 'приключения',
    'новый', 'новая', 'новое', 'последний', 'последняя', 'великий', 'великая',
    'король', 'королева', 'принц', 'принцесса', 'герой', 'герои', 'девушка', 'девочка',
    'мальчик', 'человек', 'люди', 'война', 'игра', 'игры', 'книга', 'тень', 'свет',
    'огонь', 'вода', 'небо', 'земля', 'сердце', 'душа', 'кровь', 'смерть', 'страх',
    'судьба', 'судьбы', 'аркадия', 'начало', 'конец', 'сон', 'сны', 'мечта', 'мечты',
    'выбор', 'голос', 'зов', 'цена', 'вера', 'надежда', 'месть', 'правда', 'ложь',
    'проклятие', 'дар', 'память', 'зеркало', 'дорога', 'остров', 'замок', 'башня',
    'лес', 'море', 'звезда', 'звезды', 'солнце', 'луна', 'ветер', 'буря', 'гроза',
    'зима', 'лето', 'весна', 'осень', 'рай', 'ад', 'ангел', 'ангелы', 'демон', 'демоны',
    'бог', 'боги', 'дракон', 'драконы', 'волк', 'волки', 'рыцарь', 'магия', 'волшебник',
    'призрак', 'призраки', 'охотник', 'охотники', 'хранитель', 'хранители', 'бесконечность',
    'забвение', 'возрождение', 'перерождение', 'параллельные',
    'the', 'my', 'new', 'last', 'final', 'dark', 'black', 'white', 'red', 'blue',
    'love', 'life', 'world', 'story', 'stories', 'secret', 'secrets', 'legend', 'legends',
    'chronicles', 'adventures', 'city', 'time', 'night', 'day', 'way', 'king', 'queen',
    'house', 'home', 'hero', 'heroes', 'man', 'men', 'woman', 'girl', 'boy', 'war',
    'game', 'games', 'book', 'shadow', 'light', 'fire', 'sky', 'heart', 'soul', 'blood',
    'dead', 'death', 'project', 'super', 'ultra', 'mega', 'star', 'stars',
    'fate', 'destiny', 'arcadia', 'bound', 'unbound', 'unmei', 'sadame'
  ]);

  // Высокоточная таблица канонических франшиз для сериалов/аниме/кино с нетривиальными сиквелами
  const FRANCHISE_CANONICAL_RULES = [
    { key: 'naruto', ru: 'Наруто', en: 'Naruto', rx: /^(?:наруто|боруто|naruto|boruto)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'monogatari', ru: 'Истории (Monogatari)', en: 'Monogatari Series', rx: /^(?:истории\s+(?:монстров|подделок|кошки|ран|финала|цветов|одержимости|коёми|коеми)|bakemonogatari|nisemonogatari|nekomonogatari|monogatari\s+series|hanamonogatari|tsukimonogatari|owarimonogatari|koyomimonogatari|kizumonogatari|zoku\s+owarimonogatari|off\s*&\s*monster\s*season)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'aot', ru: 'Атака титанов', en: 'Attack on Titan', rx: /^(?:атака\s+титанов|вторжение\s+гигантов|attack\s+on\s+titan|shingeki\s+no\s+kyojin)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'hxh', ru: 'Охотник х Охотник', en: 'Hunter x Hunter', rx: /^(?:охотник\s*[xх×]\s*охотник|hunter\s*[xх×]\s*hunter)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'fate', ru: 'Судьба (Fate)', en: 'Fate Series', rx: /^(?:fate\s*\/|fate\s*[:–—\-]\s*(?:stay\s+night|zero|grand\s+order|apocrypha|extra|kaleid|prototype|strange\s+fake|hollow|heavens?\s*feel|unlimited\s+blade|last\s+encore|labyrinth|redline|samurai|requiem|type)|судьба\s*[/\\:–—\-]\s*(?:ночь|начало|великий|великое|апокриф|линия|девочка|странная|экстра|дополнение|прототип|остаток|красная|пожалуйста|кафе)|lord\s+el-melloi\s+ii|carnival\s+phantasm|карнавальный\s+фантазм|emiya-san\s+chi|сегодняшнее\s+меню\s+для)/i },
    { key: 'jojo', ru: 'Невероятные приключения ДжоДжо', en: "JoJo's Bizarre Adventure", rx: /^(?:невероятные\s+приключения\s+джоджо|так\s+говорил\s+(?:рохан|кисибэ)|jojo'?s\s+bizarre\s+adventure|jojo\s+no\s+kimyou\s+na\s+bouken|kishibe\s+rohan|thus\s+spoke\s+kishibe\s+rohan)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'dragon_ball', ru: 'Драконий жемчуг', en: 'Dragon Ball', rx: /^(?:драконий\s+жемчуг|драгонболл|dragon\s*ball)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'one_piece', ru: 'Ван-Пис', en: 'One Piece', rx: /^(?:ван[\s\-]пис|one\s+piece)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'bleach', ru: 'Блич', en: 'Bleach', rx: /^(?:блич|bleach)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'gintama', ru: 'Гинтама', en: 'Gintama', rx: /^(?:гинтама|gintama)(?:$|[\s:：—–\-.,!?°'])/i },
    { key: 'sao', ru: 'Мастера меча онлайн', en: 'Sword Art Online', rx: /^(?:мастера\s+меча\s+онлайн|sword\s+art\s+online)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'evangelion', ru: 'Евангелион', en: 'Evangelion', rx: /^(?:евангелион|neon\s+genesis\s+evangelion|evangelion|rebuild\s+of\s+evangelion|the\s+end\s+of\s+evangelion)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'code_geass', ru: 'Код Гиас', en: 'Code Geass', rx: /^(?:код\s+гиасс?|code\s+geass)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'steins_gate', ru: 'Врата Штейна', en: 'Steins;Gate', rx: /^(?:врата[\s;]+штейна|steins[\s;]*gate)(?:$|[\s:：—–\-.,!?])/i },
    { key: 're_zero', ru: 'Re:Zero', en: 'Re:Zero', rx: /^(?:re\s*[:\s\-]\s*zero|ре\s*[:\s\-]\s*зеро|жизнь\s+в\s+альтернативном\s+мире\s+с\s+нуля)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'konosuba', ru: 'Этот замечательный мир!', en: 'KonoSuba', rx: /^(?:этот\s+замечательный\s+мир|богиня\s+благословляет\s+этот\s+прекрасный\s+мир|konosuba|kono\s+subarashii\s+sekai)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'jjk', ru: 'Магическая битва', en: 'Jujutsu Kaisen', rx: /^(?:магическая\s+битва|jujutsu\s+kaisen)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'demon_slayer', ru: 'Клинок, рассекающий демонов', en: 'Demon Slayer', rx: /^(?:клинок[,\s]+рассекающий\s+демонов|demon\s+slayer|kimetsu\s+no\s+yaiba)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'mha', ru: 'Моя геройская академия', en: 'My Hero Academia', rx: /^(?:моя\s+геройская\s+академия|my\s+hero\s+academia|boku\s+no\s+hero\s+academia)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'fma', ru: 'Стальной алхимик', en: 'Fullmetal Alchemist', rx: /^(?:стальной\s+алхимик|fullmetal\s+alchemist|hagane\s+no\s+renkinjutsushi)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'mob_psycho', ru: 'Моб Психо 100', en: 'Mob Psycho 100', rx: /^(?:моб\s+психо\s+100|mob\s+psycho\s+100)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'kaguya', ru: 'Госпожа Кагуя', en: 'Kaguya-sama: Love is War', rx: /^(?:госпожа\s+кагуя|kaguya[\s\-]sama)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'spy_family', ru: 'Семья шпиона', en: 'Spy x Family', rx: /^(?:семья\s+шпиона|spy\s*[xх×]\s*family)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'chainsaw_man', ru: 'Человек-бензопила', en: 'Chainsaw Man', rx: /^(?:человек[\s\-]бензопила|chainsaw\s+man)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'tokyo_ghoul', ru: 'Токийский гуль', en: 'Tokyo Ghoul', rx: /^(?:токийский\s+гуль|tokyo\s+ghoul)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'haikyuu', ru: 'Волейбол!!', en: 'Haikyu!!', rx: /^(?:волейбол|haikyuu?)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'bungou', ru: 'Проза бродячих псов', en: 'Bungo Stray Dogs', rx: /^(?:проза\s+бродячих\s+псов|великий\s+из\s+бродячих\s+псов|bungou?\s+stray\s+dogs)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'overlord', ru: 'Повелитель', en: 'Overlord', rx: /^(?:повелитель|overlord)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'mushoku', ru: 'Реинкарнация безработного', en: 'Mushoku Tensei', rx: /^(?:реинкарнация\s+безработного|mushoku\s+tensei)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'tensura', ru: 'О моём перерождении в слизь', en: 'That Time I Got Reincarnated as a Slime', rx: /^(?:о\s+мо[её]м\s+перерождении\s+в\s+слизь|tensei\s+shitara\s+slime\s+datta\s+ken|that\s+time\s+i\s+got\s+reincarnated\s+as\s+a\s+slime)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'harry_potter', ru: 'Гарри Поттер', en: 'Harry Potter', rx: /^(?:гарри\s+поттер|фантастические\s+твари|harry\s+potter|fantastic\s+beasts)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'lotr', ru: 'Властелин колец', en: 'The Lord of the Rings', rx: /^(?:властелин\s+колец|хоббит|the\s+lord\s+of\s+the\s+rings|lord\s+of\s+the\s+rings|the\s+hobbit)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'star_wars', ru: 'Звёздные войны', en: 'Star Wars', rx: /^(?:зв[её]здные\s+войны|star\s+wars)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'matrix', ru: 'Матрица', en: 'The Matrix', rx: /^(?:матрица|the\s+matrix|matrix)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'john_wick', ru: 'Джон Уик', en: 'John Wick', rx: /^(?:джон\s+уик|john\s+wick)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'got', ru: 'Игра престолов', en: 'Game of Thrones', rx: /^(?:игра\s+престолов|дом\s+дракона|рыцарь\s+семи\s+королевств|game\s+of\s+thrones|house\s+of\s+the\s+dragon|a\s+knight\s+of\s+the\s+seven\s+kingdoms)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'breaking_bad', ru: 'Во все тяжкие', en: 'Breaking Bad', rx: /^(?:во\s+все\s+тяжкие|лучше\s+звоните\s+солу|эль\s+камино|breaking\s+bad|better\s+call\s+saul|el\s+camino)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'rick_and_morty', ru: 'Рик и Морти', en: 'Rick and Morty', rx: /^(?:рик\s+и\s+морти|rick\s+and\s+morty)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'witcher', ru: 'Ведьмак', en: 'The Witcher', rx: /^(?:ведьмак|the\s+witcher)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'dune', ru: 'Дюна', en: 'Dune', rx: /^(?:дюна|dune)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'shrek', ru: 'Шрек', en: 'Shrek', rx: /^(?:шр[еэ]к|shrek)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'toy_story', ru: 'История игрушек', en: 'Toy Story', rx: /^(?:история\s+игрушек|toy\s+story)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'httyd', ru: 'Как приручить дракона', en: 'How to Train Your Dragon', rx: /^(?:как\s+приручить\s+дракона|how\s+to\s+train\s+your\s+dragon)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'kung_fu_panda', ru: 'Кунг-фу панда', en: 'Kung Fu Panda', rx: /^(?:кунг[\s\-]фу\s+панда|kung\s+fu\s+panda)(?:$|[\s:：—–\-.,!?])/i },
    { key: 'spider_man', ru: 'Человек-паук', en: 'Spider-Man', rx: /^(?:человек[\s\-]паук|spider[\s\-]man)(?:$|[\s:：—–\-.,!?])/i }
  ];

  function _cleanFranchiseTitleBase(rawStr) {
    let s = String(rawStr || '').trim();
    if (!s) return '';
    // Убираем год/формат в скобках в конце: (2011), (ТВ), [ТВ-1], (OVA), (Фильм), (Movie)
    for (let pass = 0; pass < 3; pass++) {
      const prev = s;
      s = s
        .replace(/\s*[\(\[]\s*(?:19|20)\d{2}\s*[\)\]]\s*$/i, '')
        .replace(/\s*[\(\[]\s*(?:тв|tv|ova|oad|ona|special|спешл|спецвыпуск|фильм|movie|film|uncensored|bd|рекап|recap|часть\s*\d+|part\s*\d+|сезон\s*\d+|season\s*\d+|тв[\-\s]*\d+|tv[\-\s]*\d+)\s*[\)\]]\s*$/i, '')
        .trim();
      if (s === prev) break;
    }
    // Убираем хвостовые маркеры сезонов/частей/фильмов/спешлов
    for (let pass = 0; pass < 4; pass++) {
      const prev = s;
      s = s
        .replace(/(?:[\s:：—–\-]+)(?:the\s+)?(?:final\s+season|final\s+chapters?|season\s*\d+|s\d{1,2}|\d+(?:st|nd|rd|th)\s+season|part\s*\d+|cour\s*\d+|the\s+movie(?:\s*\d+)?|movie(?:\s*\d+)?|film(?:\s*\d+)?|ova(?:\s*\d+)?|oad(?:\s*\d+)?|ona(?:\s*\d+)?|tv\s*special|specials?(?:\s*\d+)?|recap|tv[\-\s]*\d+)$/i, '')
        .replace(/(?:[\s:：—–\-]+)(?:финальный\s+сезон|финал|заключительные\s+главы|сезон\s*\d+|\d+[\-\s]*(?:й|ой|ий)?\s*сезон|часть\s*\d+|\d+[\-\s]*(?:я|ая)?\s*часть|тв[\-\s]*\d+|полнометражный\s+фильм(?:\s*\d+)?|фильм(?:\s*\d+)?|спецвыпуск(?:\s*\d+)?|спешл(?:\s*\d+)?|рекап|ова(?:\s*\d+)?)$/i, '')
        .trim();
      // Убираем хвостовые римские цифры II..VIII или одиночный номер сиквела 2..9 (если перед ним непустая база >= 4 символов)
      const romanMatch = s.match(/^(.{4,}?)(?:[\s:：—–\-]+)(?:II|III|IV|V|VI|VII|VIII)$/);
      if (romanMatch) {
        s = romanMatch[1].trim();
      } else {
        const numMatch = s.match(/^(.{4,}?)(?:[\s:：—–\-]+)([2-9]|1[0-2])$/);
        if (numMatch && !/(?:психо|psycho|район|district|метро|metro|агент|agent|номер|number|отряд|squad|станция|station|зона|zone|квартал|улица|street|комната|room)\s*$/i.test(numMatch[1])) {
          s = numMatch[1].trim();
        }
      }
      s = s.replace(/[\s:：—–\-]+$/, '').trim();
      if (s === prev) break;
    }
    return s;
  }

  function _normFranchiseKey(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[’'`"«»]/g, '')
      .replace(/[^a-zа-я0-9\u3040-\u30ff\u4e00-\u9faf]+/gi, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function _extractSafeFranchisePrefix(rawClean) {
    const s = String(rawClean || '').trim();
    if (!s) return '';
    // Делитель подзаголовка: двоеточие или тире с пробелами
    const splitMatch = s.match(/^(.+?)\s*(?:[:：]|[\s]+(?:—|–|-)[\s]+)\s*(.+)$/);
    if (!splitMatch) return '';
    const left = _cleanFranchiseTitleBase(splitMatch[1]);
    const normLeft = _normFranchiseKey(left);
    if (!normLeft || normLeft.length < 5) return '';
    const words = normLeft.split(' ').filter(Boolean);
    if (!words.length) return '';
    if (words.length === 1 && FRANCHISE_GENERIC_PREFIXES.has(words[0])) return '';
    return left;
  }

  function extractFranchiseRootInfo(item) {
    if (!item || typeof item !== 'object') {
      return {
        mediaFamily: 'watch',
        explicitKey: '',
        canonicalKey: '',
        canonicalLabelRu: '',
        canonicalLabelEn: '',
        baseKeys: [],
        prefixKeys: [],
        displayRoot: ''
      };
    }
    const cat = String(item.category || '').trim();
    const mediaFamily = (cat === 'Манга' || cat === 'Ранобэ')
      ? 'read'
      : (cat === 'Аниме' || item.isTmdbAnime === true ? 'anime' : 'screen');
    const explicitKey = item.franchiseKey
      ? 'fk:' + String(item.franchiseKey).trim().toLowerCase()
      : (item.tmdbCollectionId ? 'tmdbc:' + String(item.tmdbCollectionId).trim() : '');

    const rawTitles = [
      item.title,
      item.titleRu,
      item.titleEn,
      item.en,
      item.romaji,
      item.titleOrig,
      item.orig
    ].map(x => String(x || '').trim()).filter(Boolean);

    let canonicalKey = '';
    let canonicalLabelRu = '';
    let canonicalLabelEn = '';
    for (const t of rawTitles) {
      for (const rule of FRANCHISE_CANONICAL_RULES) {
        if (rule.rx.test(t)) {
          canonicalKey = 'canon:' + rule.key;
          canonicalLabelRu = rule.ru;
          canonicalLabelEn = rule.en;
          break;
        }
      }
      if (canonicalKey) break;
    }

    const baseKeySet = new Set();
    const prefixKeySet = new Set();
    let displayRoot = '';

    for (let idx = 0; idx < rawTitles.length; idx++) {
      const cleaned = _cleanFranchiseTitleBase(rawTitles[idx]);
      if (idx === 0 && cleaned) displayRoot = cleaned;
      const bKey = _normFranchiseKey(cleaned);
      if (bKey && bKey.length >= 2) {
        const bWords = bKey.split(' ').filter(Boolean);
        // Одиночные общие существительные («Судьба», «Мир», «Жизнь», «Fate», «Destiny») не должны связывать разные тайтлы по тексту
        if (!(bWords.length === 1 && FRANCHISE_GENERIC_PREFIXES.has(bWords[0]))) {
          baseKeySet.add(bKey);
        }
      }
      const pref = _extractSafeFranchisePrefix(cleaned);
      if (pref) {
        const pKey = _normFranchiseKey(pref);
        if (pKey && pKey.length >= 5) {
          prefixKeySet.add(pKey);
        }
      }
    }

    if (!displayRoot) {
      displayRoot = String(item.title || item.titleEn || item.romaji || 'Без названия').trim();
    }

    return {
      mediaFamily,
      explicitKey,
      canonicalKey,
      canonicalLabelRu,
      canonicalLabelEn,
      baseKeys: [...baseKeySet],
      prefixKeys: [...prefixKeySet],
      displayRoot
    };
  }

  function _getFranchisePartFormatRank(item) {
    const fmt = inferNormalizedFormat(item);
    const cat = String(item?.category || '').trim();
    if (cat === 'Сериал' || fmt === 'TV' || fmt === 'TV_SHORT') return 0;
    if (cat === 'Фильм' || cat === 'Мультфильм') return 1;
    if (fmt === 'ONA') return 2;
    if (fmt === 'MOVIE') return 3;
    if (fmt === 'OVA') return 4;
    if (fmt === 'SPECIAL') return 5;
    return 2;
  }

  function _collectItemExternalIdsForFranchise(item) {
    const out = [];
    if (!item || typeof item !== 'object') return out;
    if (item.aniId) out.push('ani:' + String(item.aniId));
    const malNum = Number(item.mal || item.malId) || 0;
    if (malNum > 0) out.push('mal:' + String(malNum));
    if (item.shikiId) out.push('shiki:' + String(item.shikiId));
    if (item.tmdb) out.push('tmdb:' + String(item.tmdb));
    if (item.tmdbId) out.push('tmdb:' + String(item.tmdbType || '') + ':' + String(item.tmdbId));
    if (item.kpId) out.push('kp:' + String(item.kpId));
    return out;
  }

  function _pickFranchiseGroupDisplayTitle(parts, infos) {
    if (!parts.length) return '';
    if (parts.length === 1) return String(parts[0].title || '').trim();
    const hasRu = parts.some(p => /[а-яё]/i.test(String(p.title || '')));
    for (const inf of infos) {
      if (inf.canonicalKey) {
        return hasRu ? (inf.canonicalLabelRu || inf.canonicalLabelEn) : (inf.canonicalLabelEn || inf.canonicalLabelRu);
      }
    }
    // Если части объединены через общий подзаголовочный префикс на языке основного заголовка — берём этот короткий префикс
    const primaryCleanTitles = parts.map(p => _cleanFranchiseTitleBase(p.title || ''));
    const primaryPrefixes = primaryCleanTitles.map(t => _extractSafeFranchisePrefix(t)).filter(Boolean);
    if (primaryPrefixes.length) {
      const prefCounts = new Map();
      primaryPrefixes.forEach(pr => {
        const k = _normFranchiseKey(pr);
        if (!k) return;
        const cur = prefCounts.get(k);
        if (!cur) prefCounts.set(k, { label: pr, count: 1 });
        else cur.count++;
      });
      // Если хотя бы у одной части базовое название совпадает с этим префиксом, или >= 2 частей имеют этот префикс
      let best = /** @type {{ label: string; count: number } | null} */ (null);
      prefCounts.forEach((v, k) => {
        const exactBaseHit = primaryCleanTitles.some(t => _normFranchiseKey(t) === k);
        if (exactBaseHit || v.count >= 2) {
          if (!best || v.count > best.count || (v.count === best.count && v.label.length < best.label.length)) {
            best = v;
          }
        }
      });
      if (best && best.label) return best.label;
    }
    // Иначе берём самое короткое непустое очищенное название среди основных частей
    const sortedCandidates = primaryCleanTitles.filter(Boolean).sort((a, b) => a.length - b.length);
    return sortedCandidates[0] || String(parts[0].title || '').trim();
  }

  // Прогресс и оценки не влияют на разбор названий. Связи по ID проверяем заново.
  const franchiseInfoCache = new WeakMap();
  function cachedFranchiseInfo(item) {
    const fields = [item.category, item.isTmdbAnime, item.franchiseKey, item.tmdbCollectionId,
      item.title, item.titleRu, item.titleEn, item.en, item.romaji, item.titleOrig, item.orig];
    const hit = franchiseInfoCache.get(item);
    if (hit && fields.every((v, n) => v === hit.fields[n])) return hit.info;
    const info = extractFranchiseRootInfo(item);
    franchiseInfoCache.set(item, { fields, info });
    return info;
  }

  function groupItemsByFranchise(itemsList, /** @type {any} */ opts = null) {
    const list = (Array.isArray(itemsList) ? itemsList : []).filter(x => x && typeof x === 'object');
    const n = list.length;
    if (!n) {
      return { groups: [], totalItems: 0, totalFranchises: 0, multiPartCount: 0 };
    }
    const separateByMediaFamily = opts?.separateByMediaFamily !== false;
    const infos = list.map(cachedFranchiseInfo);

    // Union-Find для транзитивного объединения всех связанных частей с защитой от конфликта явных разных franchiseKey
    const parent = Array.from({ length: n }, (_, i) => i);
    const compExplicit = infos.map(inf => inf.explicitKey ? new Set([inf.explicitKey]) : new Set());
    const compCanon = infos.map(inf => inf.canonicalKey ? new Set([inf.canonicalKey]) : new Set());
    const find = x => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const canUnionSets = (ra, rb, forceDirect = false) => {
      if (ra === rb) return false;
      if (forceDirect) return true;
      const ea = compExplicit[ra];
      const eb = compExplicit[rb];
      if (ea.size > 0 && eb.size > 0) {
        let sharesExplicit = false;
        ea.forEach(k => { if (eb.has(k)) sharesExplicit = true; });
        if (!sharesExplicit) {
          let sharesCanon = false;
          compCanon[ra].forEach(c => { if (compCanon[rb].has(c)) sharesCanon = true; });
          if (!sharesCanon) return false;
        }
      }
      return true;
    };
    const union = (a, b, forceDirect = false) => {
      const ra = find(a);
      const rb = find(b);
      if (!canUnionSets(ra, rb, forceDirect)) return false;
      parent[rb] = ra;
      compExplicit[rb].forEach(k => compExplicit[ra].add(k));
      compCanon[rb].forEach(k => compCanon[ra].add(k));
      return true;
    };

    const keyOwner = new Map();
    const bindKey = (fam, key, idx, allowForce = false) => {
      if (!key) return;
      // Ручные части можно группировать между собой, но одноимённая
      // франшиза из каталога не должна менять их обложку или состав.
      const fullKey = (isManualTitleItem(list[idx]) ? 'manual|' : '') +
        (separateByMediaFamily ? (fam + '|') : 'all|') + key;
      if (keyOwner.has(fullKey)) union(keyOwner.get(fullKey), idx, allowForce);
      else keyOwner.set(fullKey, idx);
    };

    // Индекс внешних ID для явных связей relations / relatedIds
    const extIdToIdx = new Map();
    for (let i = 0; i < n; i++) {
      if (isManualTitleItem(list[i])) continue;
      const fam = infos[i].mediaFamily;
      _collectItemExternalIdsForFranchise(list[i]).forEach(eid => {
        const k = (separateByMediaFamily ? (fam + '|') : 'all|') + eid;
        if (!extIdToIdx.has(k)) extIdToIdx.set(k, i);
      });
    }

    for (let i = 0; i < n; i++) {
      const inf = infos[i];
      const fam = inf.mediaFamily;
      if (inf.explicitKey) bindKey(fam, inf.explicitKey, i, true);
      if (inf.canonicalKey) bindKey(fam, inf.canonicalKey, i, true);
      if (isManualTitleItem(list[i])) continue;
      const relIds = Array.isArray(list[i].relatedIds) ? list[i].relatedIds : [];
      for (const rid of relIds) {
        const k = (separateByMediaFamily ? (fam + '|') : 'all|') + String(rid);
        if (extIdToIdx.has(k)) union(extIdToIdx.get(k), i, true);
      }
    }

    for (let i = 0; i < n; i++) {
      const inf = infos[i];
      const fam = inf.mediaFamily;
      for (const bk of inf.baseKeys) {
        bindKey(fam, 'b:' + bk, i, false);
      }
      for (const pk of inf.prefixKeys) {
        bindKey(fam, 'b:' + pk, i, false);
        bindKey(fam, 'p:' + pk, i, false);
      }
    }

    const buckets = new Map();
    for (let i = 0; i < n; i++) {
      const r = find(i);
      if (!buckets.has(r)) buckets.set(r, []);
      buckets.get(r).push(i);
    }

    const groups = [];
    let multiPartCount = 0;

    buckets.forEach(indices => {
      if (opts?.countOnly && indices.length < 2) return;
      const rawParts = indices.map(i => list[i]);
      const dedupedParts = opts?.deduplicateParts === false
        ? rawParts
        : deduplicateFranchiseParts(rawParts);
      if (opts?.countOnly) {
        if (dedupedParts.length > 1) multiPartCount++;
        return;
      }
      const partInfos = dedupedParts.map(cachedFranchiseInfo);
      // Сортируем части внутри франшизы хронологически: по году, затем основной сериал/фильм раньше OVA/спешлов
      const parts = dedupedParts.slice().sort((a, b) => {
        const ya = Number(a.year) || 9999;
        const yb = Number(b.year) || 9999;
        if (ya !== yb) return ya - yb;
        const fa = _getFranchisePartFormatRank(a);
        const fb = _getFranchisePartFormatRank(b);
        if (fa !== fb) return fa - fb;
        return String(a.title || '').localeCompare(String(b.title || ''), 'ru');
      });

      const isFranchise = parts.length > 1;
      if (isFranchise) multiPartCount++;

      const rep = parts.find(p => p.poster && String(p.poster).trim()) || parts[0];
      const title = _pickFranchiseGroupDisplayTitle(parts, partInfos);

      const years = parts.map(p => Number(p.year) || 0).filter(y => y >= 1900 && y <= 2100);
      const yearMin = years.length ? Math.min(...years) : 0;
      const yearMax = years.length ? Math.max(...years) : 0;

      const statusCounts = {
        completed: 0,
        watching: 0,
        planned: 0,
        onHold: 0,
        dropped: 0
      };
      let favCount = 0;
      let totalEps = 0;
      let watchedEps = 0;
      let myRatingSum = 0;
      let myRatingCnt = 0;
      let maxExtRating = 0;
      let extSrc = '';
      let lastActionAt = 0, addedAt = 0, completedAt = 0;
      for (const part of rawParts) {
        addedAt = Math.max(addedAt, collectionDateTs(part, true));
        completedAt = Math.max(completedAt, collectionDateTs(part, false));
      }
      let pin = false;
      let ongoing = false;
      let upcoming = false;
      const tagSet = new Set();

      for (const p of parts) {
        if (hasCompletedItem(p)) statusCounts.completed++;
        if (p.status === 'Смотрю/Читаю' || p.status === 'Пересматриваю') statusCounts.watching++;
        else if (p.status === 'В планах') statusCounts.planned++;
        else if (p.status === 'Отложено') statusCounts.onHold++;
        else if (p.status === 'Брошено') statusCounts.dropped++;
        if (p.fav) favCount++;
        totalEps += Math.max(0, Number(p.eps) || 0);
        watchedEps += Math.max(0, Number(p.watchedEps) || 0);
        const mr = Number(p.rating) || 0;
        if (mr > 0) { myRatingSum += mr; myRatingCnt++; }
        const er = Number(p.extRating || p.ext) || 0;
        if (er > maxExtRating) {
          maxExtRating = er;
          extSrc = String(p.extSrc || p.src || '');
        }
        const actTs = getItemLastActivityTs(p);
        if (actTs > lastActionAt) lastActionAt = actTs;
        if (p.pin) pin = true;
        if (p.ongoing) ongoing = true;
        if (p.upcoming) upcoming = true;
        if (Array.isArray(p.tags)) {
          p.tags.slice(0, 4).forEach(tg => { if (tg) tagSet.add(tg); });
        }
      }

      const avgMyRating = myRatingCnt > 0 ? Math.round((myRatingSum / myRatingCnt) * 10) / 10 : 0;
      const dominantStatus = statusCounts.completed === parts.length ? 'Просмотрено/Прочитано'
        : statusCounts.watching ? 'Смотрю/Читаю'
        : statusCounts.planned ? 'В планах'
        : statusCounts.onHold ? 'Отложено'
        : statusCounts.dropped ? 'Брошено' : String(parts[0].status || '');

      const groupKey = 'fr_' + _normFranchiseKey(title) + '_' + (partInfos[0]?.mediaFamily || 'anime') + '_' + String(rep.id || rep.aniId || rep.tmdbId || rep.shikiId || indices[0]);
      const tmdbColId = String(parts.find(p => p.tmdbCollectionId)?.tmdbCollectionId || '').trim();
      const firstFrKey = String(parts.find(p => p.franchiseKey)?.franchiseKey || '').trim();
      const allFrKeys = [...new Set(parts.map(p => String(p.franchiseKey || '').trim()).filter(Boolean))];

      groups.push({
        key: groupKey,
        title,
        items: parts,
        // Массовое действие должно охватывать исходные записи в выборке, включая объединённые дубли.
        partIds: opts?.includePartIds ? rawParts.map(p => p.id) : undefined,
        count: parts.length,
        isFranchise,
        poster: rep.poster || '',
        representative: rep,
        category: rep.category || '',
        mediaFamily: partInfos[0]?.mediaFamily || 'anime',
        tmdbCollectionId: tmdbColId,
        franchiseKey: firstFrKey,
        franchiseKeys: allFrKeys,
        year: yearMin || Number(rep.year) || 0,
        yearMin,
        yearMax,
        statusCounts,
        dominantStatus,
        completedCount: statusCounts.completed,
        watchingCount: statusCounts.watching,
        plannedCount: statusCounts.planned,
        favCount,
        totalEps,
        watchedEps,
        rating: avgMyRating,
        avgMyRating,
        extRating: maxExtRating,
        maxExtRating,
        extSrc,
        lastActionAt, addedAt, completedAt,
        pin,
        ongoing,
        upcoming: !ongoing && upcoming,
        tags: [...tagSet].slice(0, 4),
        id: Number(rep.id) || 0
      });
    });

    return {
      groups,
      totalItems: n,
      totalFranchises: buckets.size,
      multiPartCount
    };
  }

  function computeFranchiseStats(itemsList, opts = null) {
    const list = (Array.isArray(itemsList) ? itemsList : []).filter(x => x && typeof x === 'object');
    // Сначала группируем всю коллекцию. Фильтрация по статусу до группировки
    // скрыла бы незавершённые части и разорвала связи между частями.
    const groups = groupItemsByFranchise(list, opts).groups.filter(g => g.isFranchise);
    return {
      totalItems: list.length,
      totalFranchises: groups.length,
      multiPartFranchises: groups.length,
      completedItems: list.filter(hasCompletedItem).length,
      completedFranchises: groups.filter(g => g.completedCount === g.count).length,
      watchingItems: list.filter(i => i.status === 'Смотрю/Читаю' || i.status === 'Пересматриваю').length,
      watchingFranchises: groups.filter(g => g.watchingCount > 0).length,
      plannedItems: list.filter(i => i.status === 'В планах').length,
      plannedFranchises: groups.filter(g => g.plannedCount > 0).length,
      favItems: list.filter(i => i.fav).length,
      favFranchises: groups.filter(g => g.favCount > 0).length
    };
  }

  const FRANCHISE_REL_ORDER_WEIGHT = {
    PREQUEL: 1,
    PARENT: 2,
    SEQUEL: 3,
    SIDE_STORY: 4,
    SPIN_OFF: 5,
    ADAPTATION: 6,
    SUMMARY: 7,
    ALTERNATIVE: 8,
    FRANCHISE_PART: 9
  };

  function classifyFranchiseRelationMediaBucket(entry) {
    if (!entry || typeof entry !== 'object') return 'other';
    const node = entry.node && typeof entry.node === 'object' ? entry.node : entry;
    const rawType = String(node.type || entry.type || node.mediaType || entry.mediaType || '').trim().toUpperCase();
    const rawCat = String(entry.category || node.category || '').trim();
    const rawFmt = String(node.format || entry.format || '').trim().toUpperCase();

    if (rawType === 'TMDB_SEASON' || rawType === 'TMDB_MOVIE') return 'other';
    if (rawCat === 'Фильм' || rawCat === 'Сериал' || rawCat === 'Мультфильм') return 'other';
    if (rawType === 'ANIME' || rawCat === 'Аниме' || node.isTmdbAnime === true || entry.isTmdbAnime === true) {
      return 'anime';
    }
    if (
      rawType === 'MANGA'
      || rawCat === 'Манга'
      || rawCat === 'Ранобэ'
      || rawFmt === 'NOVEL'
      || rawFmt === 'MANGA'
      || rawFmt === 'ONE_SHOT'
    ) {
      return 'manga';
    }
    return 'other';
  }

  function _getFranchiseRelFormatRank(entry, bucket) {
    const node = entry?.node && typeof entry.node === 'object' ? entry.node : entry;
    const fmt = String(node?.format || entry?.format || '').trim().toUpperCase();
    if (bucket === 'manga') {
      if (fmt === 'NOVEL' || entry?.category === 'Ранобэ') return 0;
      if (fmt === 'MANGA' || entry?.category === 'Манга') return 1;
      if (fmt === 'ONE_SHOT') return 2;
      return 1;
    }
    if (bucket === 'anime') {
      if (fmt === 'TV') return 0;
      if (fmt === 'TV_SHORT') return 1;
      if (fmt === 'MOVIE') return 2;
      if (fmt === 'ONA') return 3;
      if (fmt === 'OVA') return 4;
      if (fmt === 'SPECIAL') return 5;
      if (fmt === 'MUSIC') return 6;
      return 3;
    }
    return _getFranchisePartFormatRank(node || entry);
  }

  function _compareFranchiseRelEdges(a, b, bucket, isTvSeasons) {
    const na = a?.node && typeof a.node === 'object' ? a.node : (a || {});
    const nb = b?.node && typeof b.node === 'object' ? b.node : (b || {});
    if (isTvSeasons) {
      return (Number(na.seasonNumber) || 0) - (Number(nb.seasonNumber) || 0);
    }
    const ya = Number(na.startDate?.year ?? na.year) || 9999;
    const yb = Number(nb.startDate?.year ?? nb.year) || 9999;
    if (ya !== yb) return ya - yb;
    const ra = String(a?.relationType || '').trim().toUpperCase();
    const rb = String(b?.relationType || '').trim().toUpperCase();
    const wa = FRANCHISE_REL_ORDER_WEIGHT[ra] || 9;
    const wb = FRANCHISE_REL_ORDER_WEIGHT[rb] || 9;
    if (wa !== wb) return wa - wb;
    const fa = _getFranchiseRelFormatRank(a, bucket);
    const fb = _getFranchiseRelFormatRank(b, bucket);
    if (fa !== fb) return fa - fb;
    const ta = String(na.title?.russian || na.title?.english || na.title?.romaji || na.title || '');
    const tb = String(nb.title?.russian || nb.title?.english || nb.title?.romaji || nb.title || '');
    return ta.localeCompare(tb, 'ru');
  }

  function _detectMangaBucketLabels(entries) {
    let hasNovel = false;
    let hasNonNovel = false;
    for (const item of entries) {
      const node = item?.node && typeof item.node === 'object' ? item.node : item;
      const fmt = String(node?.format || item?.format || '').trim().toUpperCase();
      const cat = String(item?.category || node?.category || '').trim();
      if (fmt === 'NOVEL' || cat === 'Ранобэ') hasNovel = true;
      else hasNonNovel = true;
    }
    const tabLabel = (hasNovel && hasNonNovel)
      ? 'Манга и ранобэ'
      : (hasNovel ? 'Ранобэ' : 'Манга');
    const sectionTitle = (hasNovel && hasNonNovel)
      ? '📖 Манга и ранобэ — первоисточник и адаптации'
      : (hasNovel ? '📖 Ранобэ — первоисточник и тома' : '📖 Манга — первоисточник и адаптации');
    return { hasNovel, hasNonNovel, tabLabel, sectionTitle };
  }

  function partitionFranchiseRelations(edges, opts = {}) {
    const rawList = (Array.isArray(edges) ? edges : []).filter(e => e && typeof e === 'object');
    const isTvSeasons = Boolean(opts?.isTvSeasons);
    const animeRaw = [];
    const mangaRaw = [];
    const otherRaw = [];

    if (isTvSeasons) {
      rawList.forEach(e => otherRaw.push(e));
    } else {
      rawList.forEach(e => {
        const b = classifyFranchiseRelationMediaBucket(e);
        if (b === 'anime') animeRaw.push(e);
        else if (b === 'manga') mangaRaw.push(e);
        else otherRaw.push(e);
      });
    }

    const anime = animeRaw
      .slice()
      .sort((a, b) => _compareFranchiseRelEdges(a, b, 'anime', false))
      .map((edge, idx) => ({ edge, stepNumber: idx + 1, bucket: 'anime' }));
    const manga = mangaRaw
      .slice()
      .sort((a, b) => _compareFranchiseRelEdges(a, b, 'manga', false))
      .map((edge, idx) => ({ edge, stepNumber: idx + 1, bucket: 'manga' }));
    const other = otherRaw
      .slice()
      .sort((a, b) => _compareFranchiseRelEdges(a, b, 'other', isTvSeasons))
      .map((edge, idx) => {
        const node = edge?.node && typeof edge.node === 'object' ? edge.node : edge;
        const stepNumber = (isTvSeasons && Number(node?.seasonNumber) > 0)
          ? Number(node.seasonNumber)
          : (idx + 1);
        return { edge, stepNumber, bucket: 'other' };
      });

    const animeTabLabel = 'Аниме';
    const animeSectionTitle = '🎬 Аниме — порядок просмотра';
    const mangaLabels = _detectMangaBucketLabels(mangaRaw);
    const hasSplit = anime.length > 0 && manga.length > 0;

    const currentType = String(opts?.currentType || '').trim().toUpperCase();
    const currentIsRead = Boolean(opts?.currentIsRead)
      || isReadCategory(opts?.currentCategory)
      || currentType === 'MANGA';

    let defaultTab = 'all';
    if (hasSplit) {
      const pref = String(opts?.preferredTab || '').trim().toLowerCase();
      if (pref === 'anime' || pref === 'manga' || pref === 'all') {
        defaultTab = pref;
      } else {
        defaultTab = currentIsRead ? 'manga' : 'anime';
      }
    } else if (anime.length > 0 && !other.length) {
      defaultTab = 'anime';
    } else if (manga.length > 0 && !other.length) {
      defaultTab = 'manga';
    }

    const totalCount = anime.length + manga.length + other.length;
    const tabs = hasSplit
      ? [
          { key: 'anime', label: animeTabLabel, icon: '🎬', count: anime.length },
          { key: 'manga', label: mangaLabels.tabLabel, icon: '📖', count: manga.length },
          { key: 'all', label: 'Все', icon: '', count: totalCount }
        ]
      : [];

    return {
      hasSplit,
      isTvSeasons,
      anime,
      manga,
      other,
      animeCount: anime.length,
      mangaCount: manga.length,
      otherCount: other.length,
      totalCount,
      animeTabLabel,
      animeSectionTitle,
      mangaTabLabel: mangaLabels.tabLabel,
      mangaSectionTitle: mangaLabels.sectionTitle,
      hasNovel: mangaLabels.hasNovel,
      hasNonNovelManga: mangaLabels.hasNonNovel,
      defaultTab,
      tabs
    };
  }

  function partitionFranchisePartsForModal(parts, opts = {}) {
    const rawParts = (Array.isArray(parts) ? parts : []).filter(p => p && typeof p === 'object');
    const animeParts = [];
    const mangaParts = [];
    const screenParts = [];

    for (const part of rawParts) {
      const b = classifyFranchiseRelationMediaBucket(part);
      if (b === 'anime') animeParts.push(part);
      else if (b === 'manga') mangaParts.push(part);
      else screenParts.push(part);
    }

    const animeEntries = animeParts.map((item, idx) => ({ item, stepNumber: idx + 1, bucket: 'anime' }));
    const mangaEntries = mangaParts.map((item, idx) => ({ item, stepNumber: idx + 1, bucket: 'manga' }));
    const screenEntries = screenParts.map((item, idx) => ({ item, stepNumber: idx + 1, bucket: 'other' }));

    const mangaLabels = _detectMangaBucketLabels(mangaParts);
    const hasAnimeAndManga = animeEntries.length > 0 && mangaEntries.length > 0;
    const hasMixedWithScreen = screenEntries.length > 0 && (animeEntries.length > 0 || mangaEntries.length > 0);
    const hasSplit = hasAnimeAndManga || hasMixedWithScreen;

    let modalKicker = '📚 Франшиза';
    if (animeEntries.length > 0 && !mangaEntries.length && !screenEntries.length) {
      modalKicker = '🎬 Аниме-франшиза';
    } else if (mangaEntries.length > 0 && !animeEntries.length && !screenEntries.length) {
      modalKicker = (mangaLabels.hasNovel && !mangaLabels.hasNonNovel)
        ? '📖 Ранобэ-франшиза'
        : (mangaLabels.hasNovel ? '📖 Манга и ранобэ' : '📖 Манга-франшиза');
    } else if (screenEntries.length > 0 && !animeEntries.length && !mangaEntries.length) {
      const allSeries = screenParts.every(p => String(p?.category || '').trim() === 'Сериал');
      modalKicker = allSeries ? '📺 Сериальная франшиза' : '🎬 Кинофраншиза';
    }

    const totalCount = animeEntries.length + mangaEntries.length + screenEntries.length;
    const pref = String(opts?.preferredTab || '').trim().toLowerCase();
    const isReadCurrent = Boolean(opts?.currentIsRead) || isReadCategory(opts?.currentCategory);
    let defaultTab = 'all';
    if (hasSplit) {
      if ((pref === 'anime' && animeEntries.length)
        || (pref === 'manga' && mangaEntries.length)
        || (pref === 'screen' && screenEntries.length)
        || pref === 'all') {
        defaultTab = pref;
      } else if (isReadCurrent && mangaEntries.length) {
        defaultTab = 'manga';
      } else if (animeEntries.length) {
        defaultTab = 'anime';
      } else if (mangaEntries.length) {
        defaultTab = 'manga';
      }
    }

    const tabs = [];
    if (hasSplit) {
      if (animeEntries.length) tabs.push({ key: 'anime', label: 'Аниме', icon: '🎬', count: animeEntries.length });
      if (mangaEntries.length) tabs.push({ key: 'manga', label: mangaLabels.tabLabel, icon: '📖', count: mangaEntries.length });
      if (screenEntries.length) tabs.push({ key: 'screen', label: 'Кино и сериалы', icon: '🎞', count: screenEntries.length });
      tabs.push({ key: 'all', label: 'Все', icon: '', count: totalCount });
    }

    return {
      hasSplit,
      animeEntries,
      mangaEntries,
      screenEntries,
      animeSectionTitle: '🎬 Аниме',
      mangaSectionTitle: (mangaLabels.hasNovel && mangaLabels.hasNonNovel)
        ? '📖 Манга и ранобэ'
        : (mangaLabels.hasNovel ? '📖 Ранобэ' : '📖 Манга'),
      screenSectionTitle: '🎞 Фильмы и сериалы',
      mangaTabLabel: mangaLabels.tabLabel,
      modalKicker,
      defaultTab,
      tabs,
      totalCount
    };
  }

  function extractShikimoriFranchiseTargets(shNode, seedEdges = []) {
    const cleanSlug = v => String(v || '').trim().toLowerCase();
    const isCrossoverRel = rawKind => {
      const rk = String(rawKind || '').trim().toLowerCase();
      return rk === 'character' || rk === 'other';
    };

    let animeSlug = '';
    let mangaSlug = '';
    const primarySlug = cleanSlug(shNode?.franchise);
    if (primarySlug) {
      const hasChapters = Number(shNode?.chapters) > 0 || Number(shNode?.volumes) > 0;
      const isMangaKind = ['manga', 'manhwa', 'manhua', 'one_shot', 'doujin', 'novel', 'light_novel'].includes(String(shNode?.kind || '').toLowerCase());
      if (hasChapters || isMangaKind) mangaSlug = primarySlug;
      else animeSlug = primarySlug;
    }

    const relList = Array.isArray(shNode?.related) ? shNode.related : [];
    for (const rel of relList) {
      if (!rel || isCrossoverRel(rel.relationKind)) continue;
      if (rel.anime?.franchise && !animeSlug) {
        animeSlug = cleanSlug(rel.anime.franchise);
      }
      if (rel.manga?.franchise && !mangaSlug) {
        mangaSlug = cleanSlug(rel.manga.franchise);
      }
    }

    const edges = Array.isArray(seedEdges) ? seedEdges : [];
    const sortedSeed = edges.filter(e => e && e.node && String(e.relationType || '').toUpperCase() !== 'CHARACTER');
    let fallbackAnimeMalId = 0;
    let fallbackMangaMalId = 0;
    const edgeScorePref = rt => {
      const r = String(rt || '').toUpperCase();
      if (r === 'ADAPTATION' || r === 'SOURCE' || r === 'PARENT') return 0;
      if (r === 'PREQUEL' || r === 'SEQUEL') return 1;
      if (r === 'ALTERNATIVE' || r === 'SIDE_STORY' || r === 'SPIN_OFF') return 2;
      return 3;
    };
    const prioritized = sortedSeed.slice().sort((a, b) => edgeScorePref(a.relationType) - edgeScorePref(b.relationType));
    for (const edge of prioritized) {
      const node = edge.node;
      const malNum = Number(node?.idMal) || 0;
      if (!malNum) continue;
      const t = String(node?.type || '').toUpperCase();
      if (t === 'ANIME' && !fallbackAnimeMalId) fallbackAnimeMalId = malNum;
      else if (t === 'MANGA' && !fallbackMangaMalId) fallbackMangaMalId = malNum;
    }

    const slugSet = new Set();
    if (primarySlug) slugSet.add(primarySlug);
    if (animeSlug) slugSet.add(animeSlug);
    if (mangaSlug) slugSet.add(mangaSlug);

    return {
      slugs: [...slugSet].slice(0, 2),
      primarySlug,
      animeSlug,
      mangaSlug,
      fallbackAnimeMalId,
      fallbackMangaMalId
    };
  }

  const FRANCHISE_REL_PRIORITY = {
    PREQUEL: 100,
    SEQUEL: 95,
    PARENT: 90,
    ADAPTATION: 88,
    SOURCE: 86,
    SIDE_STORY: 70,
    SPIN_OFF: 65,
    ALTERNATIVE: 60,
    SUMMARY: 50,
    COMPILATION: 45,
    CONTAINS: 40,
    CHARACTER: 20,
    OTHER: 10,
    FRANCHISE_PART: 5
  };

  function mergeFranchiseRelationEdges(primaryEdges, universeEdges, opts = {}) {
    const combined = [
      ...(Array.isArray(primaryEdges) ? primaryEdges : []),
      ...(Array.isArray(universeEdges) ? universeEdges : [])
    ];
    const currentAniId = Number(opts?.currentAniId) || 0;
    const currentMalId = Number(opts?.currentMalId) || 0;
    const currentType = String(opts?.currentType || '').trim().toUpperCase();
    const currentTitleSet = new Set(
      (Array.isArray(opts?.currentTitles) ? opts.currentTitles : [])
        .map(t => normTitleStr(t))
        .filter(Boolean)
    );

    const hasCyrillic = s => /[а-яё]/i.test(String(s || ''));
    const isSelfNode = node => {
      if (!node || typeof node !== 'object') return false;
      const nid = Number(node.id) || 0;
      const nMal = Number(node.idMal) || 0;
      const nType = String(node.type || '').toUpperCase();
      if (currentAniId > 0 && nid > 0 && nid === currentAniId && (!currentType || !nType || currentType === nType)) return true;
      if (currentMalId > 0 && nMal > 0 && nMal === currentMalId && (!currentType || !nType || currentType === nType)) {
        // Если на AniList франшиза разбита на несколько стадий с общим MAL ID (например SBR 1st/2nd STAGE),
        // не удаляем соседнюю стадию с другим AniList ID. Удаляем только запись без AniList ID (из Shikimori) или с совпадающим названием.
        if (currentAniId > 0 && nid > 0 && nid !== currentAniId) {
          const candidates = [node.title?.russian, node.title?.english, node.title?.romaji, node.title?.native]
            .map(t => normTitleStr(t))
            .filter(Boolean);
          return candidates.some(c => currentTitleSet.has(c));
        }
        return true;
      }
      return false;
    };

    const animeCard = node => ({
      category: 'Аниме', aniId: node.id, mal: node.idMal, kitsuId: node.kitsuId,
      year: node.startDate?.year, format: node.format, title: node.title?.russian,
      en: node.title?.english, romaji: node.title?.romaji, orig: node.title?.native
    });
    const edgeTitleKey = node => {
      const t = node?.title?.romaji || node?.title?.english || node?.title?.russian || node?.title?.native || '';
      const norm = normTitleStr(t);
      const yr = Number(node?.startDate?.year) || 0;
      const fmt = String(node?.format || node?.type || '').toUpperCase();
      return (norm && yr) ? `${norm}|${yr}|${fmt}` : '';
    };
    const edgeScore = node => (Number(node?.averageScore) || 0)
      + (node?.coverImage?.large ? 100 : 0)
      + (hasCyrillic(node?.title?.russian || node?.title?.english || '') ? 25 : 0)
      + (Number(node?.id) > 0 ? 15 : 0);

    const relPrio = rt => FRANCHISE_REL_PRIORITY[String(rt || '').trim().toUpperCase()] || 10;

    const out = [];
    const seenKeys = new Map();

    for (const edge of combined) {
      const node = edge?.node;
      if (!node || typeof node !== 'object') continue;
      if (node.type === 'TMDB_SEASON') {
        out.push(edge);
        continue;
      }
      if (isSelfNode(node)) continue;

      const tmdbKey = node.tmdb ? ('tmdb:' + String(node.tmdb).toLowerCase()) : '';
      const aniKey = (Number(node.id) > 0 && node.type !== 'TMDB_MOVIE') ? ('ani:' + String(node.type || 'ANIME') + ':' + Number(node.id)) : '';
      const malKey = Number(node.idMal) > 0 ? ('mal:' + String(node.type || 'ANIME') + ':' + Number(node.idMal)) : '';
      const tkKey = edgeTitleKey(node) ? ('tk:' + edgeTitleKey(node)) : '';

      const keys = [tmdbKey, aniKey, malKey, tkKey].filter(Boolean);
      let existingIdx = -1;

      for (const k of [tmdbKey, aniKey, tkKey]) {
        if (k && seenKeys.has(k)) {
          existingIdx = seenKeys.get(k);
          break;
        }
      }
      if (existingIdx < 0 && malKey && seenKeys.has(malKey)) {
        const candIdx = seenKeys.get(malKey);
        const prevNode = out[candIdx]?.node;
        const prevAni = Number(prevNode?.id) || 0;
        const curAni = Number(node.id) || 0;
        if (!(prevAni > 0 && curAni > 0 && prevAni !== curAni)) {
          existingIdx = candIdx;
        }
      }

      if (node.type === 'ANIME') {
        const card = animeCard(node);
        if (card.kitsuId) keys.push('kitsu:ANIME:' + card.kitsuId);
        if (card.year) {
          for (const name of animeIdentityNames(card).primary) keys.push('anime:' + card.year + ':' + name);
        }
        // Поиск по всем названиям не должен склеивать разные ID или части.
        const candidates = new Set(keys.map(k => seenKeys.get(k)).filter(i => i != null));
        const hits = [...candidates].filter(i => out[i].node.type === 'ANIME' &&
          isExactCrossSourceDuplicate(card, animeCard(out[i].node)).isDuplicate);
        const byId = hits.filter(i => haveSharedExternalCatalogId(card, animeCard(out[i].node)));
        const matches = byId.length ? byId : hits;
        existingIdx = matches.length === 1 ? matches[0] : -1;
      }
      if (existingIdx >= 0) {
        const prev = out[existingIdx];
        const prevNode = prev.node || {};
        const preferNew = edgeScore(node) > edgeScore(prevNode);
        const bestRelType = relPrio(prev.relationType) >= relPrio(edge.relationType)
          ? prev.relationType
          : edge.relationType;
        const mergedTitle = {
          ...(prevNode.title || {}),
          ...(node.title || {}),
          ...(node.type === 'ANIME' ? { native: node.title?.native || prevNode.title?.native || '' } : {}),
          russian: node.title?.russian || prevNode.title?.russian || '',
          english: (hasCyrillic(prevNode.title?.english) ? prevNode.title.english : '')
            || (hasCyrillic(node.title?.english) ? node.title.english : '')
            || (preferNew ? (node.title?.english || prevNode.title?.english) : (prevNode.title?.english || node.title?.english))
            || '',
          romaji: node.title?.romaji || prevNode.title?.romaji || ''
        };
        if (mergedTitle.russian && !hasCyrillic(mergedTitle.english)) {
          mergedTitle.english = mergedTitle.russian;
        }
        out[existingIdx] = {
          ...(preferNew ? edge : prev),
          relationType: bestRelType,
          node: {
            ...(preferNew ? prevNode : node),
            ...(preferNew ? node : prevNode),
            id: Number(prevNode.id) || Number(node.id) || 0,
            idMal: Number(prevNode.idMal) || Number(node.idMal) || 0,
            title: mergedTitle,
            coverImage: preferNew
              ? (node.coverImage?.large ? node.coverImage : prevNode.coverImage)
              : (prevNode.coverImage?.large ? prevNode.coverImage : node.coverImage),
            averageScore: Math.max(Number(prevNode.averageScore) || 0, Number(node.averageScore) || 0) || node.averageScore || prevNode.averageScore
          }
        };
        keys.forEach(k => {
          if (k === malKey && seenKeys.has(malKey)) return;
          seenKeys.set(k, existingIdx);
        });
      } else {
        const idx = out.length;
        out.push(edge);
        keys.forEach(k => {
          if (k === malKey && seenKeys.has(malKey)) return;
          seenKeys.set(k, idx);
        });
      }
    }
    return out;
  }

  function _mapShikiKindToFormat(kind, isRelAnime) {
    const lk = String(kind || '').trim().toLowerCase();
    if (lk === 'movie' || lk === 'фильм') return 'MOVIE';
    if (lk === 'tv' || lk === 'tv сериал' || lk === 'tv-сериал' || lk === 'сериал') return 'TV';
    if (lk === 'ova') return 'OVA';
    if (lk === 'ona') return 'ONA';
    if (lk === 'special' || lk === 'tv_special' || lk === 'спецвыпуск' || lk === 'спешл') return 'SPECIAL';
    if (lk === 'light_novel' || lk === 'novel' || lk === 'ранобэ') return 'NOVEL';
    if (lk === 'one_shot' || lk === 'ваншот') return 'ONE_SHOT';
    return isRelAnime ? 'TV' : 'MANGA';
  }

  function _normalizeShikiRestImgUrl(rawUrl, fallbackHost = 'https://shikimori.io') {
    const s = String(rawUrl || '').trim();
    if (!s || /missing_/i.test(s) || /\/assets\/globals\//i.test(s)) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.startsWith('//')) return 'https:' + s;
    return s.startsWith('/') ? (fallbackHost + s) : (fallbackHost + '/' + s);
  }

  function mapShikimoriRestRelatedToEdges(relatedList, opts = {}) {
    if (!Array.isArray(relatedList)) return [];
    const REL_MAP = {
      prequel: 'PREQUEL',
      sequel: 'SEQUEL',
      'side story': 'SIDE_STORY',
      side_story: 'SIDE_STORY',
      adaptation: 'ADAPTATION',
      'alternative version': 'ALTERNATIVE',
      'alternative setting': 'ALTERNATIVE',
      alternative: 'ALTERNATIVE',
      summary: 'SUMMARY',
      'parent story': 'PARENT',
      parent_story: 'PARENT',
      'spin-off': 'SPIN_OFF',
      spin_off: 'SPIN_OFF',
      character: 'CHARACTER',
      other: 'OTHER'
    };
    const isPromoKind = k => ['pv', 'cm', 'music'].includes(String(k || '').trim().toLowerCase());
    const out = [];
    for (const rel of relatedList) {
      if (!rel || typeof rel !== 'object') continue;
      const isRelAnime = Boolean(rel.anime);
      const obj = rel.anime || rel.manga;
      if (!obj || isPromoKind(obj.kind)) continue;
      const malId = Number(obj.malId || obj.myanimelist_id || obj.id) || 0;
      const rus = String(obj.russian || '').trim();
      const rom = String(obj.name || '').trim();
      if (!malId && !rus && !rom) continue;
      const rawDate = String(obj.aired_on || obj.released_on || '').trim();
      const yr = /^\d{4}/.test(rawDate) ? Number(rawDate.slice(0, 4)) : (Number(obj.airedOn?.year) || 0);
      const rawImg = obj.image?.original || obj.image?.preview || obj.poster?.mainUrl || '';
      const posterUrl = _normalizeShikiRestImgUrl(rawImg, opts.host || 'https://shikimori.io');
      const rk = REL_MAP[String(rel.relation || rel.relationKind || '').trim().toLowerCase()] || 'OTHER';
      out.push({
        relationType: rk,
        node: {
          id: 0,
          idMal: malId,
          title: {
            russian: rus,
            english: rus || rom,
            romaji: rom
          },
          format: _mapShikiKindToFormat(obj.kind, isRelAnime),
          type: isRelAnime ? 'ANIME' : 'MANGA',
          coverImage: { large: posterUrl },
          startDate: yr > 0 ? { year: yr } : null,
          averageScore: obj.score ? Math.round(Number(obj.score) * 10) : 0
        }
      });
    }
    return out;
  }

  function mapShikimoriRestFranchiseToEdges(franchiseData, opts = {}) {
    const nodes = Array.isArray(franchiseData?.nodes) ? franchiseData.nodes : [];
    if (!nodes.length) return [];
    const currentId = Number(opts.currentMalId || franchiseData?.current_id || 0);
    const defaultType = String(opts.defaultType || 'ANIME').trim().toUpperCase() === 'MANGA' ? 'MANGA' : 'ANIME';
    const isPromoKind = k => ['pv', 'cm', 'music'].includes(String(k || '').trim().toLowerCase());
    const relByTargetId = new Map();
    const REL_MAP = {
      prequel: 'PREQUEL',
      sequel: 'SEQUEL',
      side_story: 'SIDE_STORY',
      adaptation: 'ADAPTATION',
      alternative_version: 'ALTERNATIVE',
      alternative_setting: 'ALTERNATIVE',
      summary: 'SUMMARY',
      parent_story: 'PARENT',
      spin_off: 'SPIN_OFF',
      character: 'CHARACTER',
      other: 'OTHER'
    };
    for (const link of (Array.isArray(franchiseData?.links) ? franchiseData.links : [])) {
      if (!link || !currentId) continue;
      if (Number(link.source_id) === currentId && Number(link.target_id) > 0) {
        const mapped = REL_MAP[String(link.relation || '').trim().toLowerCase()];
        if (mapped) relByTargetId.set(Number(link.target_id), mapped);
      }
    }

    const out = [];
    for (const node of nodes) {
      if (!node || typeof node !== 'object' || isPromoKind(node.kind)) continue;
      const nid = Number(node.id) || 0;
      const urlStr = String(node.url || '').toLowerCase();
      const isMangaUrl = /\/mangas\/|\/ranobe\//.test(urlStr);
      const isAnimeUrl = /\/animes\//.test(urlStr);
      const isRelAnime = isAnimeUrl ? true : (isMangaUrl ? false : defaultType === 'ANIME');
      const rawTitle = String(node.name || '').trim();
      if (!rawTitle && !nid) continue;
      const hasCyr = /[а-яё]/i.test(rawTitle);
      const yr = Number(node.year) || 0;
      const posterUrl = _normalizeShikiRestImgUrl(node.image_url, opts.host || 'https://shikimori.io');
      out.push({
        relationType: relByTargetId.get(nid) || 'FRANCHISE_PART',
        node: {
          id: 0,
          idMal: nid,
          title: {
            russian: hasCyr ? rawTitle : '',
            english: rawTitle,
            romaji: hasCyr ? '' : rawTitle
          },
          format: _mapShikiKindToFormat(node.kind, isRelAnime),
          type: isRelAnime ? 'ANIME' : 'MANGA',
          coverImage: { large: posterUrl },
          startDate: yr > 0 ? { year: yr } : null,
          averageScore: 0
        }
      });
    }
    return out;
  }

  function mapJikanRelationsToEdges(jikanData) {
    const groups = Array.isArray(jikanData)
      ? jikanData
      : (Array.isArray(jikanData?.data) ? jikanData.data : []);
    if (!groups.length) return [];
    const REL_MAP = {
      prequel: 'PREQUEL',
      sequel: 'SEQUEL',
      'side story': 'SIDE_STORY',
      adaptation: 'ADAPTATION',
      'alternative version': 'ALTERNATIVE',
      'alternative setting': 'ALTERNATIVE',
      summary: 'SUMMARY',
      'parent story': 'PARENT',
      'spin-off': 'SPIN_OFF',
      character: 'CHARACTER',
      other: 'OTHER'
    };
    const out = [];
    for (const grp of groups) {
      if (!grp || typeof grp !== 'object') continue;
      const rk = REL_MAP[String(grp.relation || '').trim().toLowerCase()] || 'OTHER';
      for (const entry of (Array.isArray(grp.entry) ? grp.entry : [])) {
        if (!entry || !entry.name) continue;
        const isAnime = String(entry.type || '').trim().toLowerCase() !== 'manga';
        out.push({
          relationType: rk,
          node: {
            id: 0,
            idMal: Number(entry.mal_id) || 0,
            title: {
              russian: '',
              english: String(entry.name).trim(),
              romaji: String(entry.name).trim()
            },
            format: isAnime ? 'TV' : 'MANGA',
            type: isAnime ? 'ANIME' : 'MANGA',
            coverImage: { large: '' },
            startDate: null,
            averageScore: 0
          }
        });
      }
    }
    return out;
  }

  /**
   * @param {any[]} rolesList
   * @param {Map<string, any>|null} [jikanMap]
   * @param {Record<string, any>} [opts]
   */
  function mapShikimoriRestRolesToCharItems(rolesList, jikanMap, opts = {}) {
    if (!Array.isArray(rolesList)) return [];
    const normFn = typeof opts.normFn === 'function' ? opts.normFn : (s => String(s || '').toLowerCase().replace(/[^a-z0-9а-яё]+/g, ''));
    const validPosterFn = typeof opts.validPosterFn === 'function' ? opts.validPosterFn : (u => Boolean(u));
    const maxItems = Number(opts.maxItems) > 0 ? Number(opts.maxItems) : 80;
    const jMap = jikanMap instanceof Map ? jikanMap : null;
    const charEntries = [];
    for (const r of rolesList) {
      if (!r || !r.character) continue;
      const ch = r.character;
      const en = String(ch.name || '').trim();
      const ru = String(ch.russian || '').trim();
      if (!en && !ru) continue;
      const roleTokens = [...(Array.isArray(r.roles) ? r.roles : []), ...(Array.isArray(r.roles_russian) ? r.roles_russian : [])];
      const isMain = roleTokens.some(tok => /main|главн/i.test(String(tok || '')));
      const jHit = jMap ? jMap.get(normFn(en || ru)) : null;
      const rawImg = ch.image?.original || ch.image?.preview || '';
      const shImg = _normalizeShikiRestImgUrl(rawImg, opts.host || 'https://shikimori.io');
      charEntries.push({
        name: ru || en,
        enName: en || ru,
        role: isMain ? 'MAIN' : 'SUP',
        img: (shImg && validPosterFn(shImg)) ? shImg : (jHit?.img || ''),
        vaName: jHit?.vaName || '',
        vaImg: jHit?.vaImg || '',
        isLiveActor: false,
        shikiCharId: Number(ch.id) || 0,
        malCharId: Number(jHit?.malCharId) || 0,
        _favs: Number(jHit?.favorites) || 0
      });
    }
    charEntries.sort((a, b) => {
      const am = a.role === 'MAIN' ? 0 : 1;
      const bm = b.role === 'MAIN' ? 0 : 1;
      if (am !== bm) return am - bm;
      return b._favs - a._favs;
    });
    return charEntries.slice(0, maxItems).map(({ _favs, ...rest }) => rest);
  }

  /**
   * @param {Record<string, any>|null} kitsuRelJson
   * @param {Record<string, any>} [opts]
   */
  function mapKitsuRelationshipsToEdges(kitsuRelJson, opts = {}) {
    const dataArr = Array.isArray(kitsuRelJson?.data) ? kitsuRelJson.data : [];
    const incArr = Array.isArray(kitsuRelJson?.included) ? kitsuRelJson.included : [];
    if (!dataArr.length || !incArr.length) return [];

    const incByKey = new Map();
    for (const item of incArr) {
      if (!item || !item.id || !item.type) continue;
      incByKey.set(`${String(item.type).toLowerCase()}:${String(item.id)}`, item);
    }

    const REL_MAP = {
      prequel: 'PREQUEL',
      sequel: 'SEQUEL',
      side_story: 'SIDE_STORY',
      adaptation: 'ADAPTATION',
      alternative_setting: 'ALTERNATIVE',
      alternative_version: 'ALTERNATIVE',
      summary: 'SUMMARY',
      parent_story: 'PARENT',
      full_story: 'PARENT',
      spinoff: 'SPIN_OFF',
      spin_off: 'SPIN_OFF',
      character: 'CHARACTER',
      other: 'OTHER'
    };

    const out = [];
    for (const rel of dataArr) {
      const dst = rel?.relationships?.destination?.data;
      if (!dst?.id || !dst?.type) continue;
      const dstType = String(dst.type).toLowerCase();
      if (dstType !== 'anime' && dstType !== 'manga') continue;
      const media = incByKey.get(`${dstType}:${String(dst.id)}`);
      const attr = media?.attributes;
      if (!attr) continue;
      const subtypeLow = String(attr.subtype || '').trim().toLowerCase();
      if (subtypeLow === 'music') continue;

      const isRelAnime = dstType === 'anime';
      const titleEn = String(attr.titles?.en || attr.canonicalTitle || attr.titles?.en_jp || '').trim();
      const titleRom = String(attr.titles?.en_jp || attr.canonicalTitle || titleEn || '').trim();
      if (!titleEn && !titleRom) continue;

      const rawDate = String(attr.startDate || '').trim();
      const yr = /^\d{4}/.test(rawDate) ? Number(rawDate.slice(0, 4)) : 0;
      const poster = String(attr.posterImage?.medium || attr.posterImage?.large || attr.posterImage?.original || attr.posterImage?.small || '').trim();
      const avg = Number(attr.averageRating);
      const rk = opts.relationOverride || REL_MAP[String(rel?.attributes?.role || '').trim().toLowerCase()] || 'OTHER';

      out.push({
        relationType: rk,
        kitsuId: Number(dst.id) || 0,
        node: {
          id: 0,
          idMal: 0,
          kitsuId: Number(dst.id) || 0,
          title: {
            russian: '',
            ...(isRelAnime ? { native: attr.titles?.ja_jp || '' } : {}),
            english: titleEn || titleRom,
            romaji: titleRom || titleEn
          },
          format: _mapShikiKindToFormat(subtypeLow, isRelAnime),
          type: isRelAnime ? 'ANIME' : 'MANGA',
          coverImage: { large: poster },
          startDate: yr > 0 ? { year: yr } : null,
          averageScore: Number.isFinite(avg) && avg > 0 ? Math.round(avg) : 0
        }
      });
    }
    return out;
  }

  /**
   * @param {Record<string, any>|null} kitsuCharsJson
   * @param {Map<string, any>|null} [jikanMap]
   * @param {Record<string, any>} [opts]
   */
  function mapKitsuCharactersToCharItems(kitsuCharsJson, jikanMap, opts = {}) {
    const dataArr = Array.isArray(kitsuCharsJson?.data) ? kitsuCharsJson.data : [];
    const incArr = Array.isArray(kitsuCharsJson?.included) ? kitsuCharsJson.included : [];
    if (!dataArr.length || !incArr.length) return [];

    const normFn = typeof opts.normFn === 'function' ? opts.normFn : (s => String(s || '').toLowerCase().replace(/[^a-z0-9а-яё]+/g, ''));
    const validPosterFn = typeof opts.validPosterFn === 'function' ? opts.validPosterFn : (u => Boolean(u));
    const maxItems = Number(opts.maxItems) > 0 ? Number(opts.maxItems) : 80;
    const jMap = jikanMap instanceof Map ? jikanMap : null;

    const charById = new Map();
    for (const ch of incArr) {
      if (ch && ch.id && String(ch.type || '').toLowerCase() === 'characters') {
        charById.set(String(ch.id), ch);
      }
    }

    const out = [];
    const seen = new Set();
    for (const mc of dataArr) {
      const cid = mc?.relationships?.character?.data?.id;
      if (!cid || seen.has(String(cid))) continue;
      const chObj = charById.get(String(cid));
      const attr = chObj?.attributes;
      if (!attr) continue;
      const en = String(attr.canonicalName || attr.name || attr.names?.en || '').trim();
      if (!en) continue;
      seen.add(String(cid));

      const isMain = String(mc?.attributes?.role || '').trim().toLowerCase() === 'main';
      const jHit = jMap ? jMap.get(normFn(en)) : null;
      const kImg = String(attr.image?.original || attr.image?.large || attr.image?.medium || '').trim();
      out.push({
        name: en,
        enName: en,
        role: isMain ? 'MAIN' : 'SUP',
        img: (kImg && validPosterFn(kImg)) ? kImg : (jHit?.img || ''),
        vaName: jHit?.vaName || '',
        vaImg: jHit?.vaImg || '',
        isLiveActor: false,
        kitsuCharId: Number(cid) || 0,
        malCharId: Number(jHit?.malCharId) || 0,
        _favs: Number(jHit?.favorites) || 0
      });
    }

    out.sort((a, b) => {
      const am = a.role === 'MAIN' ? 0 : 1;
      const bm = b.role === 'MAIN' ? 0 : 1;
      if (am !== bm) return am - bm;
      return b._favs - a._favs;
    });
    return out.slice(0, maxItems).map(({ _favs, ...rest }) => rest);
  }

  /**
   * @param {Record<string, any>|null} kitsuItem
   * @param {string} [type]
   * @param {Record<string, any>} [opts]
   */
  function mapKitsuCatalogNodeToCard(kitsuItem, type = 'ANIME', opts = {}) {
    if (!kitsuItem || typeof kitsuItem !== 'object') return null;
    const attr = kitsuItem.attributes || {};
    const rawType = String(kitsuItem.type || '').toLowerCase();
    const isAnime = rawType ? (rawType === 'anime') : (type === 'ANIME' || type === 'Аниме');
    const isNovelHint = Boolean(opts.isNovelHint || opts.format === 'NOVEL');
    const subtypeLow = String(attr.subtype || '').trim().toLowerCase();
    const isNovel = !isAnime && (isNovelHint || subtypeLow === 'novel');
    const catName = isAnime ? 'Аниме' : (isNovel ? 'Ранобэ' : 'Манга');
    const subK = catName === 'Манга'
      ? (subtypeLow === 'doujin' ? 'Додзинси'
        : subtypeLow === 'manhwa' ? 'Манхва'
          : subtypeLow === 'manhua' ? 'Маньхуа'
            : subtypeLow === 'oel' ? 'Комикс'
              : 'Манга')
      : '';
    const fmt = isAnime
      ? (subtypeLow === 'movie' ? 'MOVIE' : subtypeLow === 'ova' ? 'OVA' : subtypeLow === 'ona' ? 'ONA' : subtypeLow === 'special' ? 'SPECIAL' : subtypeLow === 'music' ? 'MUSIC' : 'TV')
      : (catName === 'Ранобэ' ? 'NOVEL' : subtypeLow === 'doujin' ? 'DOUJIN' : subtypeLow === 'oneshot' ? 'ONE_SHOT' : 'MANGA');

    const titles = attr.titles || {};
    const enTitle = String(titles.en || attr.canonicalTitle || titles.en_jp || '').trim();
    const romajiTitle = String(titles.en_jp || attr.canonicalTitle || enTitle || '').trim();
    const origTitle = String(titles.ja_jp || '').trim();
    const mainTitle = enTitle || romajiTitle || origTitle || 'Без названия';
    const altNames = [...new Set([romajiTitle, ...(Array.isArray(attr.abbreviatedTitles) ? attr.abbreviatedTitles : [])].filter(s => s && s !== mainTitle && s !== enTitle))];

    const validPosterFn = typeof opts.validPosterFn === 'function'
      ? opts.validPosterFn
      : (u => typeof u === 'string' && /^https?:\/\//i.test(u));
    const pObj = attr.posterImage || {};
    const posterFallbacks = [pObj.large, pObj.medium, pObj.original, pObj.small].filter(validPosterFn);
    const posterUrl = posterFallbacks[0] || '';

    const rawStart = String(attr.startDate || '').trim();
    const rawEnd = String(attr.endDate || '').trim();
    const yr = /^\d{4}/.test(rawStart) ? rawStart.slice(0, 4) : '';
    const endYr = /^\d{4}/.test(rawEnd) ? rawEnd.slice(0, 4) : '';
    const avgNum = Number(attr.averageRating);
    const stLow = String(attr.status || '').trim().toLowerCase();
    const rawGenres = Array.isArray(opts.genres) ? opts.genres.filter(Boolean) : [];
    const translateGenre = typeof opts.genreTranslator === 'function' ? opts.genreTranslator : (g => g);
    const ruTags = [...new Set(rawGenres.map(translateGenre).filter(Boolean))];
    const kitsuIdNum = Number(kitsuItem.id) || 0;
    const slug = String(attr.slug || kitsuItem.id || '').trim();
    const desc = String(attr.synopsis || attr.description || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim();

    return {
      aniId: 0,
      mal: 0,
      kitsuId: kitsuIdNum,
      isAdult: Boolean(attr.nsfw) || String(attr.ageRating || '').toUpperCase() === 'R18',
      format: fmt,
      banner: String(attr.coverImage?.large || attr.coverImage?.original || '').trim(),
      upcoming: stLow === 'upcoming' || stLow === 'tba',
      trailerId: attr.youtubeVideoId ? String(attr.youtubeVideoId).trim() : '',
      rawGenres,
      rawTags: rawGenres,
      vols: !isAnime ? (Number(attr.volumeCount) || 0) : 0,
      eps: isAnime ? (Number(attr.episodeCount) || 0) : (Number(attr.chapterCount) || 0),
      dur: isAnime ? (Number(attr.episodeLength) || 0) : 0,
      title: mainTitle,
      en: enTitle,
      romaji: romajiTitle,
      orig: origTitle,
      alt: altNames.slice(0, 5).join(', '),
      author: '',
      studio: '',
      source: '',
      ongoing: stLow === 'current',
      releaseStatus: stLow || '',
      src: 'Kitsu',
      url: slug ? `https://kitsu.io/${isAnime ? 'anime' : 'manga'}/${slug}` : 'https://kitsu.io',
      poster: posterUrl,
      posterFallbacks: [...new Set(posterFallbacks)],
      year: yr,
      endYear: endYr,
      endDate: rawEnd || endYr,
      ext: Number.isFinite(avgNum) && avgNum > 0 ? (avgNum / 10).toFixed(1) : '',
      tags: ruTags,
      desc,
      category: catName,
      kind: subK || catName,
      subKind: subK
    };
  }

  function resolveGithubRepoUrl(locationLike, fallbackUrl = 'https://github.com/15jojoD4c/Tracker') {
    const cleanFallback = String(fallbackUrl || 'https://github.com/15jojoD4c/Tracker').trim().replace(/\/+$/, '');
    try {
      const host = String(locationLike?.hostname || '').trim().toLowerCase();
      const pathname = String(locationLike?.pathname || '').trim();
      const ghPagesMatch = host.match(/^([a-z0-9-]+)\.github\.io$/i);
      if (ghPagesMatch) {
        const owner = ghPagesMatch[1];
        const segs = pathname.split('/').filter(Boolean);
        const repo = segs.length > 0 && !/\.[a-z0-9]{2,5}$/i.test(segs[0]) ? segs[0] : `${owner}.github.io`;
        return `https://github.com/${owner}/${repo}`;
      }
    } catch (e) {}
    return cleanFallback;
  }


  // --- B1: Отказоустойчивость сетевых запросов и постеров без VPN ---
  function createHostCircuitBreaker(opts = {}) {
    const baseCooldownMs = Math.max(5000, Number(opts.baseCooldownMs) || 60 * 1000);
    const maxCooldownMs = Math.max(baseCooldownMs, Number(opts.maxCooldownMs) || 5 * 60 * 1000);
    const failureThreshold = Math.max(1, Number(opts.failureThreshold) || 2);
    const state = new Map();

    const normHost = h => String(h || '').trim().toLowerCase();

    return {
      canTry(host, nowMs = Date.now()) {
        const key = normHost(host);
        if (!key) return true;
        const rec = state.get(key);
        if (!rec) return true;
        return nowMs >= (rec.blockedUntil || 0);
      },
      recordFailure(host, failOpts = {}) {
        const key = normHost(host);
        if (!key) return { blocked: false, blockedUntil: 0, failures: 0 };
        const nowMs = Number(failOpts.nowMs) || Date.now();
        const immediate = Boolean(failOpts.immediate);
        const rec = state.get(key) || { failures: 0, blockedUntil: 0 };
        rec.failures += 1;
        if (immediate || rec.failures >= failureThreshold) {
          const exp = Math.max(0, rec.failures - failureThreshold);
          const customMs = Number(failOpts.cooldownMs);
          const cooldown = Number.isFinite(customMs) && customMs > 0
            ? customMs
            : Math.min(maxCooldownMs, baseCooldownMs * Math.pow(2, Math.min(exp, 4)));
          rec.blockedUntil = nowMs + cooldown;
        }
        state.set(key, rec);
        return {
          blocked: nowMs < (rec.blockedUntil || 0),
          blockedUntil: rec.blockedUntil || 0,
          failures: rec.failures
        };
      },
      recordSuccess(host) {
        const key = normHost(host);
        if (!key) return;
        state.delete(key);
      },
      getState(host, nowMs = Date.now()) {
        const key = normHost(host);
        const rec = state.get(key);
        if (!rec) return { blocked: false, failures: 0, remainingMs: 0 };
        const remainingMs = Math.max(0, (rec.blockedUntil || 0) - nowMs);
        return { blocked: remainingMs > 0, failures: rec.failures, remainingMs };
      },
      reset(host = '') {
        if (host) state.delete(normHost(host));
        else state.clear();
      }
    };
  }

  // На зеркала можно передавать только открытые картинки каталогов.
  // Например, ссылка Firebase с токеном даёт доступ к личному файлу.
  function isPublicCatalogPoster(rawUrl) {
    const raw = String(rawUrl || '').trim();
    if (!/^(https?:)?\/\//i.test(raw)) return false;
    try {
      const url = new URL(raw, 'https://image.tmdb.org/');
      if (url.username || url.password || url.port || url.hash || (url.search && !/^\?[0-9]+$/.test(url.search))) return false;
      const host = url.hostname;
      if (host === 'image.tmdb.org' || TMDB_IMAGE_MIRROR_HOSTS.includes(host)) return url.pathname.startsWith('/t/p/');
      return /^(?:(?:desu\.)?shikimori\.(?:one|io|me|org)|uploads\.mangadex\.org|cdn\.myanimelist\.net|s[0-9]*\.anilist\.co|media\.kitsu\.(?:io|app)|static\.tvmaze\.com|[a-z0-9-]+\.mzstatic\.com)$/.test(host);
    } catch (e) { return false; }
  }

  function buildProxyFallbackPosterUrl(rawUrl, opts = {}) {
    const s = String(rawUrl || '').trim();
    if (!s || s.startsWith('data:image/')) return s;
    const url = s.startsWith('//') ? ('https:' + s) : s;
    if (!/^https?:\/\//i.test(url)) return '';
    if (!isPublicCatalogPoster(url)) return url;
    const wsrvBlocked = Boolean(opts.wsrvBlocked);
    const preferredTmdbHost = String(opts.preferredTmdbHost || '').trim().toLowerCase();

    if (/^https?:\/\/image\.tmdb\.org\/t\/p\//i.test(url)) {
      if (preferredTmdbHost) {
        return url.replace(/^https?:\/\/image\.tmdb\.org/i, 'https://' + preferredTmdbHost);
      }
      if (wsrvBlocked) {
        return url.replace(/^https?:\/\/image\.tmdb\.org/i, 'https://imagetmdb.com');
      }
      return 'https://wsrv.nl/?url=' + encodeURIComponent(url);
    }

    if (/^https?:\/\/((?:desu\.)?shikimori\.(?:one|io|me|org)|uploads\.mangadex\.org)\//i.test(url)) {
      if (wsrvBlocked) {
        return 'https://i0.wp.com/' + url.replace(/^https?:\/\//i, '');
      }
      return 'https://wsrv.nl/?url=' + encodeURIComponent(url);
    }

    return url;
  }


  // --- C2: Оптимизация памяти, IndexedDB и защита localStorage от переполнения ---
  function pruneRuCacheEntries(rawObj, opts = {}) {
    if (!rawObj || typeof rawObj !== 'object') return {};
    const maxEntries = Math.max(1, Number(opts.maxEntries) || 300);
    const maxBytes = Math.max(64, Number(opts.maxBytes) || 100 * 1024);
    const maxValueLen = Math.max(80, Number(opts.maxValueLen) || 300);

    const rawEntries = Object.entries(rawObj);
    const valid = [];
    for (let i = 0; i < rawEntries.length; i++) {
      const [k, v] = rawEntries[i];
      if (!k || k.startsWith('d_') || typeof v !== 'string') continue;
      const trimmed = v.trim();
      if (!trimmed || trimmed.length > maxValueLen) continue;
      valid.push([k, trimmed]);
    }

    // Берём самые свежие записи с конца, укладываясь в лимит maxEntries и maxBytes
    const picked = valid.slice(-maxEntries);
    const result = {};
    let approxBytes = 2;
    for (let i = picked.length - 1; i >= 0; i--) {
      const [k, v] = picked[i];
      const entryBytes = utf8ByteLength(JSON.stringify(k)) + utf8ByteLength(JSON.stringify(v)) + 2;
      if (approxBytes + entryBytes > maxBytes) break;
      approxBytes += entryBytes;
      result[k] = v;
    }
    return result;
  }

  function compactLocalStorageQuotaGuard(storage, opts = {}) {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      return { freedKeys: [], trimmedRuCache: false };
    }
    const freedKeys = [];
    let trimmedRuCache = false;
    const maxSafetyBytes = Math.max(100 * 1024, Number(opts.maxSafetyBytes) || 450 * 1024);

    try {
      const ruRaw = storage.getItem('ruCache');
      if (ruRaw && ruRaw.length > 105 * 1024) {
        const parsed = JSON.parse(ruRaw);
        const pruned = pruneRuCacheEntries(parsed, { maxEntries: 300, maxBytes: 100 * 1024 });
        storage.setItem('ruCache', JSON.stringify(pruned));
        trimmedRuCache = true;
      }
    } catch (e) {
      try { storage.removeItem('ruCache'); freedKeys.push('ruCache'); } catch (e2) {}
    }

    try {
      const keys = [];
      for (let i = 0; i < (storage.length || 0); i++) {
        const k = storage.key(i);
        if (k) keys.push(k);
      }
      for (const k of keys) {
        if (k.startsWith('safety_') || k === 'localSafetyBackup') {
          const val = storage.getItem(k);
          if (val && val.length > maxSafetyBytes) {
            storage.removeItem(k);
            freedKeys.push(k);
          }
        } else if (k.startsWith('uncertain_matches_')) {
          const val = storage.getItem(k);
          if (val === '[]' || val === '{}') {
            storage.removeItem(k);
            freedKeys.push(k);
          }
        }
      }
    } catch (e) {}

    return { freedKeys, trimmedRuCache };
  }


  // --- D1 + B7: Еженедельный авто-бэкап (.json) и напоминание старше 30 дней ---
  const WEEKLY_AUTO_BACKUP_DAYS = 7;
  const BACKUP_REMINDER_STALE_DAYS = 30;
  const WEEKLY_AUTO_BACKUP_MAX_SNAPSHOTS = 3;

  function evaluateBackupReminderState(params = {}) {
    const itemCount = Math.max(0, Number(params.itemCount) || 0);
    const lastBackupTs = Number(params.lastBackupTs) || 0;
    const lastAutoSnapshotTs = Number(params.lastAutoSnapshotTs) || 0;
    const rawLastCount = params.lastBackupCount;
    const lastBackupCount = (rawLastCount !== null && rawLastCount !== undefined && rawLastCount !== '' && Number.isFinite(Number(rawLastCount)))
      ? Math.max(0, Number(rawLastCount))
      : -1;
    const nowMs = Number(params.nowMs) || Date.now();
    const minItemsForFirstReminder = Math.max(1, Number(params.minItemsForFirstReminder) || 10);
    const staleDaysThreshold = Math.max(1, Number(params.staleDaysThreshold) || BACKUP_REMINDER_STALE_DAYS);
    const newItemsThreshold = Math.max(1, Number(params.newItemsThreshold) || 25);
    const daysSinceAutoSnapshot = lastAutoSnapshotTs > 0
      ? Math.max(0, Math.floor((nowMs - lastAutoSnapshotTs) / (24 * 60 * 60 * 1000)))
      : -1;
    const hasFreshAutoSnapshot = lastAutoSnapshotTs > 0 && daysSinceAutoSnapshot <= WEEKLY_AUTO_BACKUP_DAYS;

    if (itemCount < 5) {
      return {
        due: false,
        level: 'none',
        reason: 'too_few_items',
        addedSinceBackup: 0,
        daysSinceBackup: 0,
        hasFreshAutoSnapshot,
        daysSinceAutoSnapshot,
        message: ''
      };
    }

    if (lastBackupTs <= 0) {
      if (itemCount >= minItemsForFirstReminder) {
        return {
          due: true,
          level: 'warn',
          reason: 'no_backup_yet',
          addedSinceBackup: itemCount,
          daysSinceBackup: 0,
          hasFreshAutoSnapshot,
          daysSinceAutoSnapshot,
          message: `В коллекции ${itemCount} записей. Скачай JSON и выбери «Проверить файл», чтобы подтвердить копию.`
        };
      }
      return {
        due: false,
        level: 'none',
        reason: 'below_first_threshold',
        addedSinceBackup: itemCount,
        daysSinceBackup: 0,
        hasFreshAutoSnapshot,
        daysSinceAutoSnapshot,
        message: ''
      };
    }

    const daysSinceBackup = Math.max(0, Math.floor((nowMs - lastBackupTs) / (24 * 60 * 60 * 1000)));
    const addedSinceBackup = lastBackupCount >= 0 ? Math.max(0, itemCount - lastBackupCount) : 0;

    if (daysSinceBackup >= staleDaysThreshold) {
      return {
        due: true,
        level: 'warn',
        reason: 'stale_time',
        addedSinceBackup,
        daysSinceBackup,
        hasFreshAutoSnapshot,
        daysSinceAutoSnapshot,
        message: `Последней проверенной копии ${daysSinceBackup} дн.${addedSinceBackup > 0 ? ` (+${addedSinceBackup} новых записей)` : ''}. Рекомендуем сохранить свежую копию.`
      };
    }

    if (addedSinceBackup >= newItemsThreshold) {
      return {
        due: true,
        level: 'info',
        reason: 'many_new_items',
        addedSinceBackup,
        daysSinceBackup,
        hasFreshAutoSnapshot,
        daysSinceAutoSnapshot,
        message: `После последней проверенной копии добавлено +${addedSinceBackup} записей — стоит обновить .json копию.`
      };
    }

    return {
      due: false,
      level: 'none',
      reason: 'fresh',
      addedSinceBackup,
      daysSinceBackup,
      hasFreshAutoSnapshot,
      daysSinceAutoSnapshot,
      message: ''
    };
  }

  function backupImage(value) {
    if (typeof value !== 'string') return '';
    const s = value.trim();
    if (isRasterBase64DataUrl(s, 1)) return s;
    if (!/^https?:\/\/[^\s"'<>\\]+$/i.test(s)) return '';
    try {
      const url = new URL(s);
      return url.hostname && !url.username && !url.password ? s : '';
    } catch (e) { return ''; }
  }

  // Поля идентификации, права доступа и служебное состояние облака из файла не читаются.
  function buildBackupProfilePatch(current, incoming, restorePersonal = false, itemIds = new Map()) {
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return {};
    const patch = {};
    const isRecord = val => val && typeof val === 'object' && !Array.isArray(val);
    const listNames = new Map();
    const meta = {};
    const safeListName = val => typeof val === 'string' && !['__proto__', 'prototype', 'constructor'].includes(val.trim());
    const listMeta = val => ({
      desc: typeof val.desc === 'string' ? val.desc : '',
      cn: typeof val.cn === 'string' ? val.cn : ''
    });
    for (const p of [current, incoming]) {
      if (!Array.isArray(p?.customLists)) continue;
      for (const name of p.customLists) {
        if (!safeListName(name) || !name.trim()) continue;
        const key = name.trim().toLowerCase();
        if (!listNames.has(key)) listNames.set(key, name.trim());
      }
    }
    if (listNames.size && Array.isArray(incoming.customLists)) patch.customLists = [...listNames.values()];
    if (isRecord(incoming.listMeta)) {
      for (const [k, value] of Object.entries(incoming.listMeta)) {
        if (safeListName(k) && isRecord(value)) meta[listNames.get(k.trim().toLowerCase()) || k] = listMeta(value);
      }
      if (Object.keys(meta).length) patch.listMeta = { ...meta, ...(current?.listMeta || {}) };
    }
    if (!restorePersonal) return patch;
    for (const key of ['name', 'bio', 'realName', 'mood', 'bday', 'manualFolderName']) {
      if (typeof incoming[key] === 'string') patch[key] = incoming[key];
    }
    if (isRecord(incoming.manualFolderMeta)) patch.manualFolderMeta = listMeta(incoming.manualFolderMeta);
    if (incoming.manualFolderMeta === null) patch.manualFolderMeta = null;
    for (const key of ['avatar', 'cover']) {
      const image = backupImage(incoming[key]);
      if (image || incoming[key] === '') patch[key] = image;
    }
    const normalized = extractNormalizedProfileSettings(incoming);
    for (const key of ['theme', 'acc', 'cardView', 'cardSize', 'cardStyle', 'customColor', 'coverColor']) {
      if (incoming[key] != null && normalized[key] != null) patch[key] = normalized[key];
    }
    for (const key of ['bgAll', 'showMyNotes']) {
      if (typeof incoming[key] === 'boolean') patch[key] = incoming[key];
    }
    if (isRecord(incoming.cloudRetrySettings)) patch.cloudRetrySettings = normalizeCloudRetrySettings(incoming.cloudRetrySettings);
    if (Array.isArray(incoming.equippedMedals)) {
      patch.equippedMedals = incoming.equippedMedals.filter(x => typeof x === 'string' || typeof x === 'number');
    }
    if (Array.isArray(incoming.favChars)) {
      patch.favChars = incoming.favChars.map(normalizeFavCharacterEntry).filter(Boolean).map(ch => {
        if (ch.sourceId) ch.sourceId = String(itemIds.get(ch.sourceId) || '');
        for (const key of ['img', 'vaImg', 'sourcePoster']) {
          if (ch[key]) ch[key] = backupImage(ch[key]);
        }
        return ch;
      });
    }
    return patch;
  }

  /** Опознаём формат по специфичным полям до проверки общей категории. */
  function inspectImportJson(data) {
    const rows = Array.isArray(data) ? data : [data?.items, data?.bookmarks, data?.releases, data?.movies, data?.data].find(Array.isArray);
    if (!rows) throw new Error('В JSON не найден список записей.');
    const has = keys => rows.some(x => x && typeof x === 'object' && keys.some(k => Object.hasOwn(x, k)));
    const fromBackup = Array.isArray(data.items) && (data.version != null || data.profile != null);
    let kind = 'table';
    if (has(['target_title', 'target_id'])) kind = 'shikimori';
    else if (has(['title_ru', 'title_original', 'profile_list_status', 'episodes_released', 'watched_episodes'])) kind = 'anixart';
    else if (fromBackup || rows.some(x => typeof x?.title === 'string' &&
      (x.extSrc != null || x.titleEn != null || x.myNote != null ||
       (['Фильм', 'Кино', 'Аниме', 'Сериал', 'Манга', 'Ранобэ', 'Манхва', 'Маньхуа', 'Мультфильм', 'Додзинси'].includes(x.category) &&
        (x.status != null || x.id != null))))) kind = 'backup';
    if (kind === 'backup' && data.version != null &&
        (!Number.isInteger(Number(data.version)) || Number(data.version) < 1 || Number(data.version) > 4)) {
      throw new Error('Неизвестная версия резервной копии. Поддерживаются версии с 1 по 4.');
    }
    const ambiguous = kind === 'backup' && !fromBackup &&
      !has(['extSrc', 'titleEn', 'myNote', 'addedAt', 'volsCleared', 'needsReview', 'rewatchCount', 'watchedEps', 'lists']);
    return { kind, rows, ambiguous };
  }

  /**
   * @param {{
   *   items?: any[];
   *   profile?: Record<string, any>;
   *   view?: string;
   *   acc?: number;
   *   cw?: number;
   *   theme?: string;
   *   nowIso?: string;
   * }} [params]
   */
  function buildFullBackupPayload(params = {}) {
    const srcItems = Array.isArray(params.items) ? params.items : [];
    const p = (params.profile && typeof params.profile === 'object') ? params.profile : {};
    const exportedAt = typeof params.nowIso === 'string' && params.nowIso ? params.nowIso : new Date().toISOString();
    const cleanedItems = srcItems
      .filter(it => it && typeof it === 'object' && !it.deleted)
      .map(it => {
        const {
          userId: _uid,
          _docId: _did,
          _knownStatusFromImport: _ksi,
          lastLinkAttempt: _lla,
          badgeCharImg: _bci,
          badgeCharName: _bcn,
          dirty: _dirty,
          _syncBase: _base,
          _noteVariants: alternatives,
          ...rest
        } = it;
        // Загруженный вручную файл до отправки в Storage может быть единственной копией.
        if (isRasterBase64DataUrl(_bci, 1)) {
          rest.badgeCharImg = _bci;
          if (_bcn) rest.badgeCharName = _bcn;
        }
        if (Array.isArray(alternatives) && alternatives.length) {
          rest.myNote = [...new Set([it.myNote || '', ...alternatives])].filter(Boolean).join('\n\n');
        }
        return rest;
      });
    return {
      version: 4,
      exportedAt,
      profile: {
        name: p.name || '',
        bio: p.bio || '',
        mood: p.mood || '',
        realName: p.realName || '',
        bday: p.bday || '',
        avatar: backupImage(p.avatar),
        cover: backupImage(p.cover),
        ...(Array.isArray(p.equippedMedals) ? { equippedMedals: [...p.equippedMedals] } : {}),
        theme: p.theme != null ? p.theme : (params.theme || ''),
        acc: p.acc != null ? Number(p.acc) : Number(params.acc || 0),
        cardStyle: p.cardStyle || '',
        customColor: p.customColor || '',
        cardView: p.cardView || params.view || 'grid',
        cardSize: p.cardSize != null ? Number(p.cardSize) : Number(params.cw || 190),
        coverColor: Number(p.coverColor) || 0,
        bgAll: Boolean(p.bgAll),
        showMyNotes: Boolean(p.showMyNotes),
        customLists: Array.isArray(p.customLists) ? [...p.customLists] : [],
        listMeta: (p.listMeta && typeof p.listMeta === 'object') ? { ...p.listMeta } : {},
        manualFolderName: p.manualFolderName || '',
        manualFolderMeta: (p.manualFolderMeta && typeof p.manualFolderMeta === 'object') ? { ...p.manualFolderMeta } : null,
        favChars: Array.isArray(p.favChars) ? p.favChars.map(c => (c && typeof c === 'object' ? { ...c } : c)) : [],
        ...(p.cloudRetrySettings && typeof p.cloudRetrySettings === 'object' ? { cloudRetrySettings: normalizeCloudRetrySettings(p.cloudRetrySettings) } : {})
      },
      items: cleanedItems
    };
  }

  /**
   * @param {{
   *   isLoaded?: boolean;
   *   itemCount?: number;
   *   isCloudSession?: boolean;
   *   initialSyncDone?: boolean;
   *   lastAutoSnapshotTs?: number;
   *   lastManualBackupTs?: number;
   *   autoDownloadEnabled?: boolean;
   *   lastAutoDownloadTs?: number;
   *   intervalDays?: number;
   *   nowMs?: number;
   * }} [params]
   */
  function evaluateWeeklyAutoBackupPlan(params = {}) {
    const isLoaded = Boolean(params.isLoaded);
    const itemCount = Math.max(0, Number(params.itemCount) || 0);
    const isCloudSession = Boolean(params.isCloudSession);
    const initialSyncDone = Boolean(params.initialSyncDone);
    const lastAutoSnapshotTs = Math.max(0, Number(params.lastAutoSnapshotTs) || 0);
    const lastManualBackupTs = Math.max(0, Number(params.lastManualBackupTs) || 0);
    const autoDownloadEnabled = Boolean(params.autoDownloadEnabled);
    const lastAutoDownloadTs = Math.max(0, Number(params.lastAutoDownloadTs) || 0);
    const intervalDays = Math.max(1, Number(params.intervalDays) || WEEKLY_AUTO_BACKUP_DAYS);
    const nowMs = Number(params.nowMs) || Date.now();
    const intervalMs = intervalDays * 24 * 60 * 60 * 1000;

    if (!isLoaded || itemCount <= 0) {
      return {
        shouldSaveAutoSnapshot: false,
        shouldAutoDownloadFile: false,
        reason: 'not_ready_or_empty',
        nextAutoBackupAt: 0
      };
    }
    if (isCloudSession && !initialSyncDone) {
      return {
        shouldSaveAutoSnapshot: false,
        shouldAutoDownloadFile: false,
        reason: 'cloud_sync_pending',
        nextAutoBackupAt: 0
      };
    }

    const latestSnapshotCycleTs = Math.max(lastAutoSnapshotTs, lastManualBackupTs);
    const shouldSaveAutoSnapshot = latestSnapshotCycleTs <= 0 || (nowMs - latestSnapshotCycleTs) >= intervalMs;

    const latestDownloadCycleTs = Math.max(lastManualBackupTs, lastAutoDownloadTs);
    const shouldAutoDownloadFile = Boolean(
      autoDownloadEnabled && (latestDownloadCycleTs <= 0 || (nowMs - latestDownloadCycleTs) >= intervalMs)
    );

    const nextAutoBackupAt = latestSnapshotCycleTs > 0 ? latestSnapshotCycleTs + intervalMs : nowMs;
    return {
      shouldSaveAutoSnapshot,
      shouldAutoDownloadFile,
      reason: shouldSaveAutoSnapshot ? 'interval_due' : (shouldAutoDownloadFile ? 'download_interval_due' : 'fresh'),
      nextAutoBackupAt
    };
  }

  // Повторная попытка после сетевого сбоя не должна вытеснять историю одинаковыми снимками.
  function samePreOpSnapshot(a, b) {
    if (!String(a?.id).startsWith('preop_') || !String(b?.id).startsWith('preop_') ||
        a.count !== b.count || a.json?.length !== b.json?.length) return false;
    try {
      const first = JSON.parse(a.json);
      const second = JSON.parse(b.json);
      if (first.version !== 4 || second.version !== 4 || !first.exportedAt || !second.exportedAt) return false;
      first.exportedAt = second.exportedAt;
      return JSON.stringify(first) === JSON.stringify(second);
    } catch (e) { return false; }
  }

  /**
   * @param {any[]} existingList
   * @param {{ id?: string; ts?: number; count?: number; sizeBytes?: number; json?: string }} newEntry
   * @param {number} [maxCount]
   * @param {boolean} [preserveRecent] не склеивать разные снимки за одну минуту
   */
  function appendWeeklyAutoBackupSnapshot(existingList, newEntry, maxCount = WEEKLY_AUTO_BACKUP_MAX_SNAPSHOTS, preserveRecent = false) {
    const cap = Math.max(1, Math.min(10, Number(maxCount) || WEEKLY_AUTO_BACKUP_MAX_SNAPSHOTS));
    const list = Array.isArray(existingList)
      ? existingList.filter(e => e && typeof e === 'object' && Number(e.ts || 0) > 0 && typeof e.json === 'string' && e.json.length > 0)
      : [];
    if (!newEntry || typeof newEntry !== 'object' || typeof newEntry.json !== 'string' || !newEntry.json.length) {
      return list.sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0)).slice(0, cap);
    }
    const entryTs = Number(newEntry.ts) || Date.now();
    const entryId = String(newEntry.id || ('wb_' + entryTs));
    const entryCount = Math.max(0, Number(newEntry.count) || 0);
    const entryBytes = Math.max(0, Number(newEntry.sizeBytes) || newEntry.json.length);
    const normalizedNew = {
      id: entryId,
      ts: entryTs,
      count: entryCount,
      sizeBytes: entryBytes,
      json: newEntry.json
    };
    const filtered = list.filter(e => {
      if (String(e.id || '') === entryId) return false;
      if (preserveRecent && samePreOpSnapshot(e, normalizedNew)) return false;
      // Склеиваем дубликаты, снятые в пределах 60 секунд
      if (!preserveRecent && Math.abs(Number(e.ts || 0) - entryTs) < 60 * 1000) return false;
      return true;
    });
    filtered.push(normalizedNew);
    filtered.sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0));
    return filtered.slice(0, cap);
  }

  /**
   * @param {number} [nowMs]
   * @param {number} [snoozeDays]
   */
  function computeBackupReminderSnoozeUntil(nowMs = Date.now(), snoozeDays = 7) {
    const days = Math.max(1, Number(snoozeDays) || 7);
    const base = Number(nowMs) || Date.now();
    return base + days * 24 * 60 * 60 * 1000;
  }

  /**
   * @param {{
   *   snoozedUntil?: number;
   *   snoozedReason?: string;
   *   snoozedAtItemCount?: number;
   *   currentReason?: string;
   *   currentItemCount?: number;
   *   nowMs?: number;
   * }} [params]
   */
  function isBackupReminderBannerDismissed(params = {}) {
    const snoozedUntil = Number(params.snoozedUntil) || 0;
    const nowMs = Number(params.nowMs) || Date.now();
    if (!snoozedUntil || nowMs >= snoozedUntil) return false;
    const snoozedReason = String(params.snoozedReason || '');
    const currentReason = String(params.currentReason || '');
    // Если ситуация обострилась до 30+ дней без бэкапа, показываем напоминание снова
    if (currentReason === 'stale_time' && snoozedReason && snoozedReason !== 'stale_time') return false;
    const snoozedAtCount = Math.max(0, Number(params.snoozedAtItemCount) || 0);
    const curCount = Math.max(0, Number(params.currentItemCount) || 0);
    if (snoozedAtCount > 0 && curCount - snoozedAtCount >= 25) return false;
    return true;
  }

  /**
   * B8: Читаемый размер JSON-снимка в байтах/КБ/МБ
   * @param {number} bytes
   */
  function formatSnapshotByteSizeRu(bytes) {
    const n = Math.max(0, Math.round(Number(bytes) || 0));
    if (n < 1024) return `${n} Б`;
    if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} КБ`;
    return `${(n / (1024 * 1024)).toFixed(1)} МБ`;
  }

  /**
   * B8: Сборка скачиваемого JSON-снимка перед массовыми операциями
   * (замена импортом, удаление дублей, удаление аккаунта)
   * @param {{
   *   operationKey?: string;
   *   items?: any[];
   *   profile?: Record<string, any>;
   *   view?: string;
   *   acc?: number;
   *   cw?: number;
   *   theme?: string;
   *   nowMs?: number;
   * }} [params]
   */
  function buildPreOpSnapshotDescriptor(params = {}) {
    const opKey = String(params.operationKey || 'generic').trim() || 'generic';
    const ts = Number(params.nowMs) > 0 ? Number(params.nowMs) : Date.now();
    const iso = new Date(ts).toISOString();
    const dateStr = iso.slice(0, 10);
    const payload = buildFullBackupPayload({
      items: params.items,
      profile: params.profile,
      view: params.view,
      acc: params.acc,
      cw: params.cw,
      theme: params.theme,
      nowIso: iso
    });
    const json = JSON.stringify(payload, null, 2);
    const byteLength = utf8ByteLength(json);
    const itemCount = payload.items.length;
    const hasProfileExtras = Boolean(
      (Array.isArray(payload.profile.customLists) && payload.profile.customLists.length > 0) ||
      (Array.isArray(payload.profile.favChars) && payload.profile.favChars.length > 0) ||
      String(payload.profile.name || '').trim()
    );

    let filePrefix = 'Kirokucho_PreOpSnapshot';
    let title = 'Страховочный снимок перед операцией (.json)';
    let reason = 'Перед изменением данных можно сохранить полную копию текущей коллекции.';
    let keepBrowserCopyHint = 'Копия также сохранится в страховочный кэш браузера.';

    if (opKey === 'import_replace') {
      filePrefix = 'Kirokucho_PreImportReplace';
      title = 'Страховочный снимок перед заменой коллекции (.json)';
      reason = 'В коллекции останутся тайтлы из файла. Подборки будут объединены.';
      keepBrowserCopyHint = 'Перед заменой сайт запишет и проверит снимок в этом браузере. Если проверка не пройдёт, замена отменится.';
    } else if (opKey === 'dedup') {
      filePrefix = 'Kirokucho_PreDedup';
      title = 'Страховочный снимок перед удалением дублей (.json)';
      reason = 'Объединение групп удалит лишние карточки — снимок поможет легко вернуть исходное состояние.';
      keepBrowserCopyHint = 'Перед объединением снимок также сохранится в страховочный кэш браузера.';
    } else if (opKey === 'account_delete') {
      filePrefix = 'Kirokucho_PreAccountDelete';
      title = 'Копия перед удалением';
      reason = 'Скачай JSON сейчас и проверь файл в загрузках.';
      keepBrowserCopyHint = 'В копию попадут данные, доступные в этом браузере.';
    }

    const available = opKey === 'account_delete'
      ? (itemCount > 0 || hasProfileExtras)
      : itemCount > 0;

    return {
      operationKey: opKey,
      available,
      fileName: `${filePrefix}_${dateStr}.json`,
      json,
      byteLength,
      sizeLabel: formatSnapshotByteSizeRu(byteLength),
      itemCount,
      createdAt: ts,
      title,
      reason,
      keepBrowserCopyHint
    };
  }

  // Подготовка идёт до поиска дублей. Исходные строки остаются доступными
  // при возврате к «Как в источнике», включая все номера каталогов.
  function planImportCategory(rows, category) {
    if (!category) return { rows, conflicts: 0 };
    const reading = cat => cat === 'Манга' || cat === 'Ранобэ';
    let conflicts = 0;
    const planned = rows.map(row => {
      if (row.category === category) return row;
      const item = { ...row, category, subKind: category === 'Манга' ? 'Манга' : '' };
      const toBooks = reading(category);
      const changeMedium = reading(row.category) !== toBooks;
      const tmdb = String(row.tmdb || '');
      const screenConflict = category !== 'Аниме' && (
        (tmdb.startsWith('tv/') && category !== 'Сериал') ||
        (tmdb.startsWith('movie/') && category !== 'Фильм') ||
        (toBooks && (tmdb || row.imdbId || row.tmdbCollectionId))
      );
      // MAL и Shikimori используют отдельные номера для аниме и манги.
      const animeConflict = changeMedium && (row.mal || row.shikiId || row.aniId || row.kitsuId);
      const mangaConflict = row.mdId && !toBooks;
      if (changeMedium || screenConflict) item.format = '';
      if (!screenConflict && !animeConflict && !mangaConflict) return item;
      if (screenConflict) {
        for (const key of ['tmdb', 'imdbId', 'tmdbCollectionId', 'tmdbGenreIds', 'isTmdbAnime',
          'isAnimatedSeries', 'seasons', 'seasonsMeta', 'trailerId']) delete item[key];
      }
      if (animeConflict) {
        for (const key of ['mal', 'shikiId', 'aniId', 'kitsuId']) delete item[key];
      }
      if (mangaConflict) delete item.mdId;
      // Удаление несовместимого номера при импорте не меняет происхождение карточки.
      item.needsReview = true;
      conflicts++;
      return item;
    });
    return { rows: planned, conflicts };
  }

  /**
   * B8: Чистый расчёт разницы импорта (добавление vs полная замена)
   * @param {{
   *   rawCandidates?: any[];
   *   currentItems?: any[];
   *   replaceAll?: boolean;
   *   preserveEntries?: boolean;
   *   copyConflicts?: boolean;
   *   createFastDuplicateIndexFn?: (pool: any[]) => any;
   *   findDuplicateMatchFn?: (cand: any, pool: any[], index: any) => any;
   *   mergeTwoDuplicateItemsFn?: (base: any, incoming: any, preferIncoming?: boolean) => any;
   *   choices?: Map<number, string>;
   *   preferences?: Map<number, string>;
   * }} [params]
   */
  function computeImportDiffSummary(params = {}) {
    const rawCandidates = Array.isArray(params.rawCandidates) ? params.rawCandidates : [];
    const currentItems = Array.isArray(params.currentItems) ? params.currentItems : [];
    const replaceAll = Boolean(params.replaceAll);
    const createIdx = typeof params.createFastDuplicateIndexFn === 'function'
      ? params.createFastDuplicateIndexFn
      : (() => ({ add() {} }));
    const findMatch = typeof params.findDuplicateMatchFn === 'function'
      ? params.findDuplicateMatchFn
      : (() => null);
    const mergeTwo = typeof params.mergeTwoDuplicateItemsFn === 'function'
      ? params.mergeTwoDuplicateItemsFn
      : ((base, inc) => ({ ...base, ...inc }));

    const basePool = replaceAll
      ? []
      : currentItems.map(x => ({
          ...x,
          tags: [...(Array.isArray(x.tags) ? x.tags : [])],
          lists: [...(Array.isArray(x.lists) ? x.lists : [])]
        }));
    const colDupIndex = createIdx(basePool);
    const batchDupIndex = createIdx([]);
    const toAdd = [];
    const duplicates = [];
    const decisions = [];
    const originals = new Map(basePool.map((x, i) => [x, currentItems[i]]));
    const rows = new Map();
    const used = new Set();
    const lookup = (cand, pool, index) => {
      if (index.findAll) return index.findAll(cand);
      const hit = findMatch(cand, pool, index);
      return hit ? [hit] : [];
    };
    // Сначала учитываем записи с ID и годом, чтобы строка без года не стала
    // первой встреченной версией фильма только из-за порядка строк файла.
    const inputs = rawCandidates.map((input, index) => ({ input, index }));
    // Обратный случай — одна запись без года в коллекции и несколько
    // одноимённых изданий в файле. Первая строка не должна занять её сама.
    const uncertain = new Set();
    if (colDupIndex.findAll && inputs.length > 1 && basePool.some(it => !it.year)) {
      const dated = rawCandidates.filter(it => it?.year && it.title);
      if (dated.length > 1) {
        const datedIndex = createIdx(dated);
        for (const it of basePool) {
          if (it.year) continue;
          const versions = datedIndex.findAll(it);
          if (new Set(versions.map(x => Number(x.year))).size > 1) uncertain.add(it);
        }
      }
    }
    const rank = x => (hasExternalCatalogIdPure(x) ? 2 : 0) + (x?.year ? 1 : 0);
    if (!params.preserveEntries) inputs.sort((a, b) => rank(b.input) - rank(a.input));
    for (const { input, index } of inputs) {
      if (!input || typeof input.title !== 'string' || !input.title.trim()) continue;
      const cand = { ...input, tags: Array.isArray(input.tags) ? [...input.tags] : [], lists: Array.isArray(input.lists) ? [...input.lists] : [] };
      const matches = selectDuplicateCandidates(cand, [
        ...lookup(cand, basePool, colDupIndex),
        ...(params.preserveEntries ? [] : lookup(cand, toAdd, batchDupIndex))
      ]);
      const key = x => originals.has(x) ? 'item:' + x.id : 'row:' + rows.get(x);
      const choice = params.choices?.get(index) ?? (params.copyConflicts ? 'add' : '');
      let existing = matches[0];
      const multipleYears = uncertain.has(existing) && !existing.year && !haveSharedExternalCatalogId(cand, existing);
      if (matches.length > 1 || multipleYears || (params.preserveEntries && used.has(existing))) {
        decisions.push({ index, cand, options: matches.map(it => ({ key: key(it), it })), choice });
        existing = matches.find(it => key(it) === choice);
        if (!existing && choice !== 'add') continue;
      }
      if (existing) {
        const batch = !originals.has(existing);
        const conflicts = duplicatePersonalConflicts(existing, cand);
        const preference = params.preferences?.get(index) || ((batch || params.copyConflicts) && conflicts.length ? 'add' : 'keep');
        if (conflicts.length) decisions.push({ index, cand, conflicts, before: { ...existing }, batch, preference });
        if (!conflicts.length || preference !== 'add') {
          const invalid = existing._invalidNumbers || cand._invalidNumbers;
          const merged = mergeTwo(existing, cand, preference === 'incoming');
          Object.assign(existing, merged);
          if (batch) {
            if (invalid) existing._invalidNumbers = true;
            batchDupIndex.add(existing);
          } else {
            used.add(existing);
            colDupIndex.add(existing);
          }
          duplicates.push({ cand, existing, batch });
          continue;
        }
      }
      rows.set(cand, index);
      toAdd.push(cand);
      batchDupIndex.add(cand);
    }
    toAdd.sort((a, b) => rows.get(a) - rows.get(b));
    const enrichedExisting = [...used].filter(it => changedItemFields(it, originals.get(it)).length);
    const skippedMatches = rawCandidates.length - toAdd.length - duplicates.length;
    const reviewList = toAdd.filter(x => Boolean(x.needsReview));
    return {
      replaceAll,
      toAdd,
      duplicates,
      enrichedExisting,
      decisions,
      skippedMatches,
      reviewList
    };
  }

  /**
   * B12: Оценка доступности массовой замены коллекции и формирование причины + кнопки «Скачать копию»
   * @param {{
   *   isCloudUser?: boolean;
   *   hasAuthUser?: boolean;
   *   initialSyncDone?: boolean;
   *   initialSyncBlocked?: boolean;
   *   unconfirmedChanges?: boolean;
   *   storageUnavailable?: boolean;
   *   isOnline?: boolean;
   *   isOfflineFallback?: boolean;
   *   isQuotaBlocked?: boolean;
   *   quotaBlockedUntil?: number;
   *   cloudAccessError?: string;
   *   itemsCount?: number;
   *   nowMs?: number;
   * }} [params]
   */
  function resolveMassReplaceAvailability(params = {}) {
    const isCloudUser = Boolean(params.isCloudUser);
    const hasAuthUser = Boolean(params.hasAuthUser);
    const isOnline = params.isOnline !== false;
    const isOfflineFallback = Boolean(params.isOfflineFallback);
    const nowMs = Number(params.nowMs) > 0 ? Number(params.nowMs) : Date.now();
    const quotaUntil = Number(params.quotaBlockedUntil) || 0;
    const isQuotaBlocked = Boolean(params.isQuotaBlocked || (quotaUntil > nowMs));
    const cloudAccessError = String(params.cloudAccessError || '').trim();
    const itemsCount = Math.max(0, Math.floor(Number(params.itemsCount) || 0));
    const canDownloadCopy = itemsCount > 0;

    if (!isCloudUser) {
      return {
        available: true,
        reasonCode: 'ok',
        shortReason: '',
        title: '',
        message: '',
        toastMessage: '',
        canDownloadCopy,
        downloadLabel: '⬇ Скачать копию'
      };
    }

    let reasonCode = 'ok';
    let shortReason = '';
    let message = '';
    let toastMessage = '';

    if (isQuotaBlocked || cloudAccessError === 'resource-exhausted') {
      reasonCode = 'quota';
      const remainingMin = quotaUntil > nowMs ? Math.max(1, Math.ceil((quotaUntil - nowMs) / 60000)) : 0;
      let cooldownHint = 'сброс квоты ожидается ~10:00–11:00 МСК';
      if (remainingMin >= 60) {
        const hrs = Math.floor(remainingMin / 60);
        const mins = remainingMin % 60;
        const clockLbl = formatUtcPlus3ClockLabel(quotaUntil);
        cooldownHint = `автоповтор отключён до сброса квоты (~${clockLbl}, ~${hrs} ч${mins > 0 ? ' ' + mins + ' мин' : ''})`;
      } else if (remainingMin > 0) {
        cooldownHint = `пауза повтора ~${remainingMin} мин.`;
      }
      shortReason = 'исчерпан лимит Firebase (квота)';
      message =
        `Бесплатный дневной лимит облака Firebase временно исчерпан (${cooldownHint}). ` +
        'Чтобы не потерять данные, полная замена коллекции откроется после сброса квоты. ' +
        'Сейчас ты можешь скачать копию текущей коллекции (.json) или переключиться на добавление недостающих тайтлов.';
      toastMessage = `Массовая замена недоступна: исчерпан лимит Firebase (${cooldownHint}).`;
    } else if (!isOnline) {
      reasonCode = 'offline';
      shortReason = 'нет подключения к интернету';
      message =
        'Для замены коллекции в облаке нужен интернет. ' +
        'Сейчас ты можешь скачать копию текущей коллекции на устройство или добавить недостающие тайтлы локально.';
      toastMessage = 'Массовая замена недоступна: нет подключения к интернету.';
    } else if (isOfflineFallback) {
      reasonCode = 'offline_fallback';
      shortReason = 'нет связи с сервером Firebase';
      message =
        'Сервер Firebase сейчас не отвечает (включён резервный офлайн-режим). ' +
        'Полная замена временно заблокирована для защиты облачной коллекции — скачай копию на устройство или добавь недостающие записи.';
      toastMessage = 'Массовая замена недоступна: нет связи с сервером Firebase.';
    } else if (!hasAuthUser) {
      reasonCode = 'no_auth';
      shortReason = 'облачная сессия ещё не активна';
      message =
        'Авторизация в Firebase ещё подтверждается или требует повторного входа. ' +
        'Подожди пару секунд и повтори попытку либо скачай копию коллекции на устройство.';
      toastMessage = 'Массовая замена недоступна: облачная сессия ещё не подтверждена.';
    }

    if (reasonCode === 'ok' && (params.initialSyncDone === false || params.initialSyncBlocked || params.unconfirmedChanges)) {
      reasonCode = 'sync_pending';
      shortReason = 'нужна сверка с облаком';
      message = 'Сначала нажми «Сверить с облаком» и дождись окончания синхронизации. Затем открой файл заново. Добавление доступно и без сети.';
      toastMessage = 'Замена отменена. Сначала заверши сверку с облаком.';
    }

    if (reasonCode === 'ok' && params.storageUnavailable) {
      reasonCode = 'storage_unavailable';
      shortReason = 'не подтверждена полная версия коллекции';
      message = 'Для безопасной замены нужна полная копия с версией облака. Сверь коллекцию и проверь доступ к облаку. Добавление записей доступно.';
      toastMessage = 'Не удалось подтвердить версию коллекции. Доступно только добавление.';
    }
    const available = reasonCode === 'ok';
    return {
      available,
      reasonCode,
      shortReason,
      title: available ? '' : `⛔ Массовая замена недоступна: ${shortReason}`,
      message,
      toastMessage,
      canDownloadCopy,
      downloadLabel: '⬇ Скачать копию'
    };
  }


  // --- D2: Фильтры прогресса «В процессе» / «Недосмотрено» ---
  function matchesCollectionProgressFilter(item, mode) {
    const m = String(mode || '').trim();
    if (!m || m === 'all') return true;
    if (!item || typeof item !== 'object') return false;
    const st = String(item.status || '').trim();
    const watched = Math.max(0, Math.floor(Number(item.watchedEps) || 0));
    const total = Math.max(0, Math.floor(Number(item.eps) || 0));
    const isCompleted = st === 'Просмотрено/Прочитано';
    const isActiveWatch = st === 'Смотрю/Читаю' || st === 'Пересматриваю';

    if (m === 'in_progress') {
      if (isActiveWatch) return true;
      if (!isCompleted && st !== 'Брошено' && watched > 0 && (total === 0 || watched < total)) return true;
      return false;
    }

    if (m === 'unfinished') {
      if (isCompleted) return false;
      if (isActiveWatch) return true;
      if (watched > 0 && (total === 0 || watched < total)) return true;
      if (st === 'Отложено' && total > 0 && watched < total) return true;
      return false;
    }

    return true;
  }


  function collectReplacedItemDeleteIds(prevItems, nextItems, uid) {
    const prev = Array.isArray(prevItems) ? prevItems.filter(Boolean) : [];
    const next = Array.isArray(nextItems) ? nextItems.filter(Boolean) : [];
    const nextIdSet = new Set(next.map(it => it.id != null ? String(it.id) : '').filter(Boolean));
    const uidPrefix = uid ? (String(uid) + '_') : '';
    const delIds = new Set();
    for (const old of prev) {
      const oldIdStr = old.id != null ? String(old.id) : '';
      if (oldIdStr && nextIdSet.has(oldIdStr)) continue;
      if (old._docId) delIds.add(String(old._docId));
      if (oldIdStr) {
        delIds.add(oldIdStr);
        if (uidPrefix) delIds.add(uidPrefix + oldIdStr);
      }
    }
    return [...delIds];
  }

  function planPostWriteDeleteDocIds(opts) {
    const {
      candidateDocIds = [],
      writtenDocIds = [],
      excludePrefixes = []
    } = opts || {};
    const writtenSet = new Set(Array.isArray(writtenDocIds) ? writtenDocIds.map(String) : [...(writtenDocIds || [])].map(String));
    const prefixes = Array.isArray(excludePrefixes) ? excludePrefixes.filter(Boolean).map(String) : [];
    const seen = new Set();
    const out = [];
    for (const rawId of (Array.isArray(candidateDocIds) ? candidateDocIds : [])) {
      const id = rawId != null ? String(rawId) : '';
      if (!id || seen.has(id)) continue;
      if (writtenSet.has(id)) continue;
      if (prefixes.some(p => id.startsWith(p))) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  function filterPendingDeletesAgainstActiveItems(deleteDocIds, activeItems, uid) {
    const itemsList = Array.isArray(activeItems) ? activeItems.filter(Boolean) : [];
    const uidPrefix = uid ? (String(uid) + '_') : '';
    const activeTokens = new Set();
    for (const it of itemsList) {
      if (it.id != null) {
        const idStr = String(it.id);
        activeTokens.add(idStr);
        if (uidPrefix) activeTokens.add(uidPrefix + idStr);
      }
      if (it._docId) activeTokens.add(String(it._docId));
    }
    const seen = new Set();
    const out = [];
    for (const rawId of (Array.isArray(deleteDocIds) ? deleteDocIds : [])) {
      const id = rawId != null ? String(rawId) : '';
      if (!id || seen.has(id) || activeTokens.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  function normalizeLocalSaveOptions(/** @type {any} */ optsOrForceEmpty = false) {
    if (optsOrForceEmpty && typeof optsOrForceEmpty === 'object') {
      const forceEmpty = Boolean(optsOrForceEmpty.forceEmpty);
      const allowSafetyShrink = Boolean(optsOrForceEmpty.allowSafetyShrink || forceEmpty);
      return { forceEmpty, allowSafetyShrink };
    }
    const forceEmpty = Boolean(optsOrForceEmpty);
    return { forceEmpty, allowSafetyShrink: forceEmpty };
  }

  async function executeReplaceAllWriteBeforeDelete(opts) {
    const {
      writePhase,
      cleanupPhase,
      onCleanupError
    } = opts || {};
    if (typeof writePhase !== 'function') {
      throw new Error('executeReplaceAllWriteBeforeDelete requires writePhase');
    }
    const writeResult = await writePhase();
    if (writeResult === false) {
      return { written: false, cleaned: false, writeResult };
    }
    if (typeof cleanupPhase !== 'function') {
      return { written: true, cleaned: true, writeResult };
    }
    try {
      await cleanupPhase(writeResult);
      return { written: true, cleaned: true, writeResult };
    } catch (cleanupErr) {
      if (typeof onCleanupError === 'function') {
        await onCleanupError(cleanupErr, writeResult);
      }
      return { written: true, cleaned: false, cleanupError: cleanupErr, writeResult };
    }
  }

  function wipeError(code, message) {
    return Object.assign(new Error(message), { code });
  }

  // Кандидаты для чтения старого формата. Одного имени недостаточно для удаления.
  function isLegacyOwnerDocId(uid, id) {
    if (!uid || typeof id !== 'string') return false;
    const prefix = 'prof_col_' + uid + '_';
    return id === 'prof_' + uid || id === 'prof_rucache_' + uid ||
      (id.startsWith(prefix) && /^(r[0-9]+_)?[0-9]+$/.test(id.slice(prefix.length))) ||
      (id.startsWith(uid + '_') && /^[0-9]+$/.test(id.slice(uid.length + 1)));
  }

  function collectLegacyWipeCandidates(uid, profile, localItems) {
    const ids = new Set(['prof_' + uid, 'prof_rucache_' + uid]);
    if (profile) {
      const count = Number(profile.colChunkCount || 0);
      if (!Number.isInteger(count) || count < 0 || count > 500) throw wipeError('incomplete-wipe', 'Неизвестный формат коллекции.');
      for (let i = 0; i < count; i++) {
        const id = (profile.colChunkPrefix || 'prof_col_' + uid + '_') + i;
        if (!isLegacyOwnerDocId(uid, id)) throw wipeError('incomplete-wipe', 'Нельзя проверить владельца части коллекции.');
        ids.add(id);
        ids.add('prof_col_' + uid + '_' + i);
      }
    }
    for (const it of localItems || []) {
      if (isLegacyOwnerDocId(uid, it?._docId)) ids.add(it._docId);
    }
    return [...ids];
  }

  function collectWipeTargetDocIds({ uid, queriedDocIds }) {
    if (!uid || !Array.isArray(queriedDocIds) ||
        queriedDocIds.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9_.:\-]{1,200}$/.test(id) ||
          (id.startsWith('prof_') && !isLegacyOwnerDocId(uid, id)))) {
      throw wipeError('incomplete-wipe', 'Нельзя проверить список документов.');
    }
    // Профиль содержит ссылки на старые части. Оставляем его до последнего пакета.
    const ids = new Set(queriedDocIds);
    const profileId = 'prof_' + uid;
    if (ids.delete(profileId)) ids.add(profileId);
    return [...ids];
  }

  async function executeStrictCloudWipe({ uid, queryOwnServerDocs, deleteDocIdsInBatches, beforeDelete }) {
    if (!uid || typeof queryOwnServerDocs !== 'function' || typeof deleteDocIdsInBatches !== 'function') {
      throw wipeError('unavailable', 'Не удалось подготовить проверку облака.');
    }
    const readVerified = async () => {
      const res = await queryOwnServerDocs();
      if (res?.fromCache !== false || res.hasPendingWrites || !Array.isArray(res.docIds)) {
        throw wipeError('unavailable', 'Нет подтверждённого ответа сервера.');
      }
      return collectWipeTargetDocIds({ uid, queriedDocIds: res.docIds });
    };
    let ids = await readVerified();
    if (beforeDelete) await beforeDelete();
    let deletedCount = 0;
    for (let pass = 0; pass < 2; pass++) {
      if (ids.length) {
        await deleteDocIdsInBatches(ids);
        deletedCount += ids.length;
      }
      ids = await readVerified();
      if (!ids.length) return { deletedCount, verifiedEmpty: true };
    }
    throw wipeError('incomplete-wipe', 'Не удалось подтвердить очистку всех документов.');
  }

  // На каждой странице проверяем весь ответ. Сбой на последней странице
  // не должен превращаться в разрешение стереть первую.
  async function readAllStoragePaths(uid, bucket, fetchPage) {
    if (!uid || !bucket) throw wipeError('storage-unavailable', 'Хранилище не настроено.');
    const paths = new Set();
    const seen = new Set();
    let token = '';
    do {
      seen.add(token);
      const data = await fetchPage(token);
      if (!data || typeof data !== 'object' || Array.isArray(data) || data.error ||
          (data.items !== undefined && !Array.isArray(data.items)) ||
          (data.prefixes !== undefined && (!Array.isArray(data.prefixes) || data.prefixes.length)) ||
          (data.nextPageToken !== undefined && typeof data.nextPageToken !== 'string')) {
        throw wipeError('storage-unavailable', 'Не удалось прочитать список файлов.');
      }
      for (const entry of data.items || []) {
        const name = entry?.name;
        if (typeof name !== 'string' || !name.startsWith('users/' + uid + '/') ||
            (entry.bucket && entry.bucket !== bucket) || name.split('/').some(s => !s || s === '.' || s === '..')) {
          throw wipeError('storage-unavailable', 'Не удалось проверить владельца файла.');
        }
        paths.add(name);
      }
      token = data.nextPageToken || '';
      if (token && seen.has(token)) throw wipeError('storage-unavailable', 'Неполный список файлов.');
    } while (token);
    return [...paths];
  }

  async function clearStorageAndVerify({ list, remove }) {
    const paths = await list();
    let deleted = 0;
    // Если один запрос не прошёл, дожидаемся уже начатых, новых не запускаем.
    for (let i = 0; i < paths.length; i += 6) {
      const group = await Promise.allSettled(paths.slice(i, i + 6).map(path => remove(path)));
      deleted += group.filter(r => r.status === 'fulfilled' && r.value === true).length;
      if (deleted !== i + group.length) {
        throw wipeError('storage-incomplete', 'Не удалось удалить все изображения.');
      }
    }
    if ((await list()).length) throw wipeError('storage-incomplete', 'В хранилище ещё есть файлы.');
    return deleted;
  }

  function pickHigherPriorityMergedStatus(statusA, statusB) {
    const rank = st => {
      const s = String(st || '').trim();
      if (s === 'Просмотрено/Прочитано') return 6;
      if (s === 'Пересматриваю') return 5;
      if (s === 'Смотрю/Читаю') return 4;
      if (s === 'Отложено') return 3;
      if (s === 'Брошено') return 2;
      if (s === 'В планах') return 1;
      return 0;
    };
    const a = String(statusA || '').trim();
    const b = String(statusB || '').trim();
    if (!a) return b;
    if (!b) return a;
    return rank(b) > rank(a) ? b : a;
  }

  const MAIN_TABS_SWIPE_ORDER = ['catalog', 'collection', 'profile'];

  function resolveSwipeNextMainTab(currentTab, dx, dy, dt, opts = {}) {
    const cur = MAIN_TABS_SWIPE_ORDER.includes(currentTab) ? currentTab : 'catalog';
    const minDx = Number(opts.minDx) > 0 ? Number(opts.minDx) : 64;
    const maxDy = Number(opts.maxDy) > 0 ? Number(opts.maxDy) : 95;
    const maxDt = Number(opts.maxDt) > 0 ? Number(opts.maxDt) : 650;
    const minRatio = Number(opts.minRatio) > 0 ? Number(opts.minRatio) : 1.45;

    if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
      return { shouldSwitch: false, nextTab: cur, direction: 0 };
    }
    if (Number.isFinite(dt) && dt > maxDt) {
      return { shouldSwitch: false, nextTab: cur, direction: 0 };
    }
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    if (absX < minDx || absY > maxDy || absX < absY * minRatio) {
      return { shouldSwitch: false, nextTab: cur, direction: 0 };
    }

    const curIdx = MAIN_TABS_SWIPE_ORDER.indexOf(cur);
    const step = dx < 0 ? 1 : -1;
    const nextIdx = curIdx + step;
    if (nextIdx < 0 || nextIdx >= MAIN_TABS_SWIPE_ORDER.length) {
      return { shouldSwitch: false, nextTab: cur, direction: 0 };
    }
    return {
      shouldSwitch: true,
      nextTab: MAIN_TABS_SWIPE_ORDER[nextIdx],
      direction: step
    };
  }

  function areCatalogHistorySnapshotsEquivalent(snapA, snapB) {
    if (!snapA || !snapB || typeof snapA !== 'object' || typeof snapB !== 'object') return false;
    const a = /** @type {Record<string, any>} */ (buildCatalogHistorySnapshot(snapA));
    const b = /** @type {Record<string, any>} */ (buildCatalogHistorySnapshot(snapB));
    const scalarKeys = ['g', 'q', 'mode', 'kind', 'animeKind', 'videoKind', 'year', 'year2', 'len', 'country', 'age', 'min', 'ongOnly', 'finOnly', 'hide'];
    for (const k of scalarKeys) {
      if (a[k] !== b[k]) return false;
    }
    const creatorA = a.creator ? `${a.creator.kindType}|${a.creator.nameStr}|${a.creator.itemCat}` : '';
    const creatorB = b.creator ? `${b.creator.kindType}|${b.creator.nameStr}|${b.creator.itemCat}` : '';
    if (creatorA !== creatorB) return false;
    const tagsA = Array.isArray(a.tags) ? [...a.tags].map(t => `${t[0]}:${t[1]}`).sort() : [];
    const tagsB = Array.isArray(b.tags) ? [...b.tags].map(t => `${t[0]}:${t[1]}`).sort() : [];
    if (tagsA.length !== tagsB.length) return false;
    for (let i = 0; i < tagsA.length; i++) {
      if (tagsA[i] !== tagsB[i]) return false;
    }
    return true;
  }

  const RU_GEN_MONTHS = [
    '', 'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
  ];

  function formatCharacterBirthdayRu(dobOrStr) {
    if (!dobOrStr) return '';
    if (typeof dobOrStr === 'object') {
      const y = Number(dobOrStr.year) || 0;
      const m = Number(dobOrStr.month) || 0;
      const d = Number(dobOrStr.day) || 0;
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return y > 0 ? `${d} ${RU_GEN_MONTHS[m]} ${y}` : `${d} ${RU_GEN_MONTHS[m]}`;
      }
      if (y > 0) return String(y);
      return '';
    }
    const s = String(dobOrStr || '').trim();
    if (!s) return '';
    const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) {
      const m = Number(iso[2]);
      const d = Number(iso[3]);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return `${d} ${RU_GEN_MONTHS[m]} ${iso[1]}`;
      }
    }
    return s;
  }

  function translateCharacterGenderRu(rawGender) {
    const g = String(rawGender || '').trim();
    if (!g) return '';
    const low = g.toLowerCase();
    if (low === 'male' || low === 'man') return 'Мужской';
    if (low === 'female' || low === 'woman') return 'Женский';
    if (low === 'non-binary' || low === 'nonbinary') return 'Небинарный';
    return g;
  }

  function decodeHtmlEntitiesBasic(str) {
    return String(str || '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'");
  }

  function splitCharacterSpoilerSegments(rawText) {
    const src = String(rawText || '');
    if (!src.trim()) return [];
    // Поддерживаем AniList (~!...!~) и Shikimori/BBCode ([spoiler]...[/spoiler], [spoiler=...]...[/spoiler])
    const tokenRe = /~!([\s\S]*?)!~|\[spoiler(?:=[^\]]*)?\]([\s\S]*?)\[\/spoiler\]/gi;
    const out = [];
    let lastIdx = 0;
    let m;
    while ((m = tokenRe.exec(src)) !== null) {
      if (m.index > lastIdx) {
        const before = src.slice(lastIdx, m.index).trim();
        if (before) out.push({ text: before, isSpoiler: false });
      }
      const inner = String(m[1] != null ? m[1] : (m[2] != null ? m[2] : '')).trim();
      if (inner) out.push({ text: inner, isSpoiler: true });
      lastIdx = m.index + m[0].length;
    }
    if (lastIdx < src.length) {
      const tail = src.slice(lastIdx).trim();
      if (tail) out.push({ text: tail, isSpoiler: false });
    }
    return out;
  }

  function parseCharacterExtendedInfo(raw = {}) {
    const r = /** @type {any} */ (raw && typeof raw === 'object' ? raw : {});
    let desc = String(r.description || r.bio || r.about || '').trim();

    // Преобразуем BBCode/HTML-ссылки [character=123]Имя[/character] -> Имя и <br> -> \n
    desc = desc
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
      .replace(/<\/?(?:p|div|b|strong|i|em|u|span|h[1-6])[^>]*>/gi, '')
      .replace(/\[character=\d+\]([\s\S]*?)\[\/character\]/gi, '$1')
      .replace(/\[(?:url|b|i|u|s|quote)(?:=[^\]]*)?\]([\s\S]*?)\[\/(?:url|b|i|u|s|quote)\]/gi, '$1')
      .replace(/\[(?:b|i|u|s)\]/gi, '')
      .replace(/\[\/(?:b|i|u|s)\]/gi, '');
    desc = decodeHtmlEntitiesBasic(desc);
    // Убираем markdown жирный/курсив/ссылки вида __текст__ или **текст** или [текст](url)
    desc = desc
      .replace(/\[([^\]]+)\]\((?:https?:\/\/[^)]+)\)/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1');

    let age = String(r.age || '').trim();
    let height = String(r.height || '').trim();
    let bloodType = String(r.bloodType || '').trim();
    let birthday = formatCharacterBirthdayRu(r.dateOfBirth || r.birthday || r.birthdayStr);
    const gender = translateCharacterGenderRu(r.gender);
    const placeOfBirth = String(r.placeOfBirth || '').trim();

    // Поднимаем структурированные строки из начала биографии (формат AniList/MAL/Shikimori) в аккуратные мета-бейджи
    const lines = desc.split(/\r?\n/);
    const keptLines = [];
    for (const line of lines) {
      const cleanLine = line.trim();
      const mBirth = cleanLine.match(/^(?:Birthdate|Birthday|Date of Birth|День рождения|Дата рождения)\s*:\s*(.+)$/i);
      if (mBirth) {
        if (!birthday) birthday = formatCharacterBirthdayRu(mBirth[1].trim());
        continue;
      }
      const mAge = cleanLine.match(/^(?:Age|Возраст)\s*:\s*(.+)$/i);
      if (mAge) {
        if (!age) age = mAge[1].trim();
        continue;
      }
      const mHeight = cleanLine.match(/^(?:Height|Рост)\s*:\s*(.+)$/i);
      if (mHeight) {
        if (!height) height = mHeight[1].trim().replace(/\bcm\b/i, 'см');
        continue;
      }
      const mBlood = cleanLine.match(/^(?:Blood\s*Type|Группа крови)\s*:\s*(.+)$/i);
      if (mBlood) {
        if (!bloodType) bloodType = mBlood[1].trim();
        continue;
      }
      keptLines.push(line);
    }

    desc = keptLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (height && /\bcm\b/i.test(height)) height = height.replace(/\bcm\b/i, 'см');

    const segments = splitCharacterSpoilerSegments(desc);
    const hasSpoilers = segments.some(s => s.isSpoiler);
    const plainTextNoSpoiler = segments.filter(s => !s.isSpoiler).map(s => s.text).join('\n\n').trim();

    const facts = [];
    if (birthday) facts.push({ key: 'birthday', label: 'День рождения', value: birthday });
    if (age) facts.push({ key: 'age', label: 'Возраст', value: age });
    if (height) facts.push({ key: 'height', label: 'Рост', value: height });
    if (gender) facts.push({ key: 'gender', label: 'Пол', value: gender });
    if (bloodType) facts.push({ key: 'bloodType', label: 'Группа крови', value: bloodType });
    if (placeOfBirth) facts.push({ key: 'placeOfBirth', label: 'Место рождения', value: placeOfBirth });

    return {
      facts,
      birthday,
      age,
      height,
      gender,
      bloodType,
      placeOfBirth,
      segments,
      hasSpoilers,
      plainTextNoSpoiler,
      hasDescription: segments.length > 0
    };
  }

  // Подготовка учётных данных email/пароль: очищаем пробелы только у email, пароль передаём без .trim()
  function prepareEmailPasswordCredentials(opts) {
    const {
      email = '',
      password = '',
      minLength = 6,
      requireEmail = true
    } = opts || {};
    const cleanEmail = String(email ?? '').trim();
    const rawPassword = typeof password === 'string' ? password : String(password ?? '');
    const minLen = Math.max(0, Math.floor(Number(minLength) || 0));
    const emailOk = !requireEmail || (Boolean(cleanEmail) && cleanEmail.includes('@'));
    const passwordNonEmpty = rawPassword.length > 0;
    const passwordMeetsMinLength = rawPassword.length >= minLen;
    return {
      email: cleanEmail,
      password: rawPassword,
      emailOk,
      passwordNonEmpty,
      passwordMeetsMinLength,
      valid: emailOk && passwordNonEmpty && passwordMeetsMinLength
    };
  }

  // --- Поиск персонажей в общем каталоге, нечёткий подбор при опечатках и объединение списков персонажей ---
  /** @type {Record<string, string>} */
  const _CYR_TO_LAT_MAP = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
    и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
    с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch',
    ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya'
  };

  /**
   * Базовая и фонетическая латинизация кириллического запроса (поддерживает англизированные имена вроде Featherine, Augustus, Aurora).
   * @param {string} rawText
   * @returns {string[]}
   */
  function transliterateRuToLatVariants(rawText) {
    const clean = normalizeSearchText(rawText);
    if (!clean || !/[а-я]/i.test(clean)) return [];

    const toBasicLat = str => {
      let out = '';
      for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        out += _CYR_TO_LAT_MAP[ch] !== undefined ? _CYR_TO_LAT_MAP[ch] : ch;
      }
      return out.replace(/\s+/g, ' ').trim();
    };

    const words = clean.split(' ').filter(Boolean);
    const phoneticWordVariants = w => {
      const variants = [];
      const seenW = new Set();
      const pushW = s => {
        const val = String(s || '').replace(/[^a-z0-9]/g, '').trim();
        if (val && !seenW.has(val)) {
          seenW.add(val);
          variants.push(val);
        }
      };

      const basic = toBasicLat(w);
      pushW(basic);

      // Фонетические переходы кириллицы -> английские / катакана-заимствования (ав->au, дж->j, ф->ph, з->th, -е/-а)
      let phon = w
        .replace(/дж/g, 'j')
        .replace(/ав(?=г|р|т|с|д|к|л|м|н|п)/g, 'au')
        .replace(/эу/g, 'eu')
        .replace(/кс/g, 'x');
      phon = toBasicLat(phon);
      pushW(phon);

      // Замена з -> th (частая катакана-транскрипция английского th: Фезарин -> Featherine, Артур, Элизабет)
      if (/з/.test(w)) {
        const thBase = toBasicLat(
          w.replace(/дж/g, 'j').replace(/([еиэ])з([аеио])/g, '$1th$2').replace(/з/g, 'th')
        );
        pushW(thBase);
        pushW(thBase.replace(/([bcdfghjklmnpqrstvwxyz])th/g, '$1eath'));
        if (/th[aei]rin$/.test(thBase)) {
          pushW(thBase.replace(/th[aei]rin$/, 'therine'));
        }
        if (/f[ei]th/.test(thBase)) {
          pushW(thBase.replace(/^f[ei]th/, 'feath').replace(/[aei]rin$/, 'erine'));
        }
        // Универсальный фонетический паттерн f(e|i)z(a|e|i)rin -> featherine
        pushW(
          toBasicLat(w)
            .replace(/^f[ei]z[aei]r[ei]n[ae]?$/g, 'featherine')
            .replace(/z/g, 'th')
        );
      }

      if (/^ph/.test(basic) || /f/.test(basic)) {
        pushW(basic.replace(/f/g, 'ph'));
      }
      if (/e$/.test(basic) === false && w.length >= 5) {
        pushW(basic + 'e');
        if (phon !== basic) pushW(phon + 'e');
      }
      return variants.slice(0, 6);
    };

    const wordLists = words.map(phoneticWordVariants);
    const results = [];
    const seenRes = new Set();
    const pushRes = s => {
      const val = String(s || '').replace(/\s+/g, ' ').trim();
      if (val && !seenRes.has(val)) {
        seenRes.add(val);
        results.push(val);
      }
    };

    // Полные фразы (сначала точные фонетические/базовые формы без искусственного +e на каждом слове)
    const bestPhoneticWord = list => list.find(x => /^feather/.test(x)) || list[1] || list[0] || '';
    pushRes(wordLists.map(bestPhoneticWord).join(' '));
    pushRes(wordLists.map(list => list[0] || '').join(' '));
    // Самое характерное длинное/первое слово на латинице (чтобы находить длинные составные имена)
    if (wordLists.length > 1) {
      const firstTop = wordLists[0];
      pushRes(bestPhoneticWord(firstTop));
      firstTop.slice(0, 3).forEach(v => { if (v.length >= 4) pushRes(v); });
      const longestIdx = words.reduce((best, cur, idx) => (cur.length > words[best].length ? idx : best), 0);
      (wordLists[longestIdx] || []).slice(0, 2).forEach(v => { if (v.length >= 4) pushRes(v); });
    } else if (wordLists[0]) {
      wordLists[0].forEach(pushRes);
    }

    return results.slice(0, 6);
  }

  /**
   * Генерирует компактный набор поисковых зондов для точного и опечаточного поиска (без спама API).
   * @param {string} rawQuery
   * @param {{ maxProbes?: number }} [opts]
   */
  function buildFuzzySearchProbeTerms(rawQuery, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const maxProbes = Math.max(2, Math.min(8, Number(o.maxProbes) || 5));
    const norm = normalizeSearchText(rawQuery);
    if (!norm || norm.length < 3) {
      return { exactVariants: [], fuzzyProbes: [], latProbes: [] };
    }

    const words = norm.split(' ').filter(Boolean);
    const hasCyr = /[а-я]/i.test(norm);
    const cyrVariants = [];
    const seenExact = new Set([norm]);
    const pushCyr = s => {
      const val = normalizeSearchText(s);
      if (val && val.length >= 3 && !seenExact.has(val)) {
        seenExact.add(val);
        cyrVariants.push(val);
      }
    };

    const makeWordVowelVariants = w => {
      const out = [];
      if (w.length < 5) return out;
      // Безударные замены гласных только в начале/середине корня (первые 4 символа), не трогая окончание (-рин, -лис и т.д.)
      const head = w.slice(0, 4);
      const rest = w.slice(4);
      const hIE = head.replace(/([бвгджзклмнпрстфхцчшщ])и/i, '$1е') + rest;
      if (hIE !== w) out.push(hIE);
      const hAE = head.replace(/([бвгджзклмнпрстфхцчшщ][еиа])([бвгджзклмнпрстфхцчшщ])а/i, '$1$2е') + rest;
      if (hAE !== w && hAE !== hIE) out.push(hAE);
      const hBoth = hIE.slice(0, 4).replace(/([бвгджзклмнпрстфхцчшщ][еиа])([бвгджзклмнпрстфхцчшщ])а/i, '$1$2е') + hIE.slice(4);
      if (hBoth !== w && hBoth !== hIE && hBoth !== hAE) out.push(hBoth);
      return out;
    };

    if (hasCyr) {
      if (words.length >= 2) {
        if (words[0].length >= 5) {
          makeWordVowelVariants(words[0]).forEach(pushCyr);
          pushCyr(words[0]);
        }
        const sortedWords = [...words].filter(w => w.length >= 4).sort((a, b) => b.length - a.length);
        sortedWords.slice(0, 2).forEach(pushCyr);
      } else {
        makeWordVowelVariants(words[0]).forEach(pushCyr);
      }
    }

    const latVariants = hasCyr ? transliterateRuToLatVariants(norm) : [];
    // Интерливим кириллические и латинские варианты, чтобы в лимит попадали оба алфавита
    const exactVariants = [];
    const maxExactLen = Math.max(cyrVariants.length, latVariants.length);
    for (let i = 0; i < maxExactLen && exactVariants.length < maxProbes; i++) {
      if (i < cyrVariants.length) {
        exactVariants.push(cyrVariants[i]);
      }
      if (exactVariants.length >= maxProbes) break;
      if (i < latVariants.length && !seenExact.has(latVariants[i])) {
        seenExact.add(latVariants[i]);
        exactVariants.push(latVariants[i]);
      }
    }

    // Опечаточные зонды (используются только как фоллбэк, если точный поиск ничего не дал)
    const fuzzyProbes = [];
    const seenFuzzy = new Set([norm, ...exactVariants]);
    const pushFuzzy = s => {
      const val = String(s || '').toLowerCase().trim();
      if (val.length >= 4 && !seenFuzzy.has(val) && fuzzyProbes.length < maxProbes) {
        seenFuzzy.add(val);
        fuzzyProbes.push(val);
      }
    };

    const mainWords = [...words].filter(w => w.length >= 4).sort((a, b) => b.length - a.length);
    const primaryWord = mainWords[0] || words[0] || norm;

    if (primaryWord.length >= 5) {
      // 1. Срез первых 2 букв с безударной заменой гласной (дизарин -> зерин / зарин) — самый точный хвост при ошибке в начале слова
      if (primaryWord.length >= 6) {
        const tail2 = primaryWord.slice(2);
        const tail2Alt = tail2.replace(/^([бвгджзклмнпрстфхцчшщ])а/, '$1е').replace(/^([бвгджзклмнпрстфхцчшщ])о/, '$1а');
        if (tail2Alt !== tail2 && tail2Alt.length >= 4) pushFuzzy(tail2Alt);
        if (tail2.length >= 4) pushFuzzy(tail2);
      }

      // 2. Срез первой буквы + замена безударной гласной в хвосте (дизарин -> езарин / езерин, даруто -> аруто)
      const tail1 = primaryWord.slice(1);
      const tail1Start = tail1.replace(/^и/, 'е').replace(/^а/, 'о');
      const tail1Mid = tail1Start.replace(/^([ео][бвгджзклмнпрстфхцчшщ])[ао]/, '$1е');
      if (tail1Mid !== tail1 && tail1Mid.length >= 4) pushFuzzy(tail1Mid);
      if (tail1Start !== tail1 && tail1Start.length >= 4) pushFuzzy(tail1Start);
      if (tail1.length >= 4) pushFuzzy(tail1);

      // 3. Префиксный стем (нарута -> нарут, аврораа -> аврор)
      const stemLen = Math.max(4, Math.min(primaryWord.length - 1, primaryWord.length >= 7 ? primaryWord.length - 2 : primaryWord.length - 1));
      pushFuzzy(primaryWord.slice(0, stemLen));
    } else if (primaryWord.length === 4) {
      pushFuzzy(primaryWord.slice(0, 3));
      pushFuzzy(primaryWord.slice(1));
    }

    const latProbes = [];
    const seenLat = new Set([...latVariants]);
    const pushLat = s => {
      const val = String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').trim();
      if (val.length >= 4 && !seenLat.has(val) && latProbes.length < 4) {
        seenLat.add(val);
        latProbes.push(val);
      }
    };
    const latSeed = latVariants.find(v => !/e$/.test(v) || v.length <= 6) || latVariants[0] || (!hasCyr ? primaryWord : '');
    if (latSeed && latSeed.length >= 5) {
      // Фонетический хвост на латинице (dizarin -> therin / zarin, naruta -> narut)
      const thTail = latSeed.slice(1).replace(/^i/, 'e').replace(/z/g, 'th');
      if (thTail.length >= 5) {
        const tailBase = thTail.slice(1);
        pushLat(tailBase.replace(/^th[ai]rin/, 'therin'));
        pushLat(tailBase);
      }
      if (latSeed.length >= 6) pushLat(latSeed.slice(2).replace(/z/g, 'th'));
      pushLat(latSeed.slice(0, latSeed.length - 1));
    }

    return {
      exactVariants: exactVariants.slice(0, maxProbes),
      fuzzyProbes,
      latProbes
    };
  }

  const _PHONETIC_SOFT_PAIRS = new Set([
    'и|э', 'э|и', 'е|э', 'э|е',
    'i|e', 'e|i', 'i|y', 'y|i', 'e|y', 'y|e'
  ]);
  const _PHONETIC_NEAR_VOWEL_PAIRS = new Set([
    'и|е', 'е|и'
  ]);
  const _PHONETIC_MED_PAIRS = new Set([
    'а|о', 'о|а', 'а|е', 'е|а',
    'a|o', 'o|a', 'a|e', 'e|a'
  ]);
  const _PHONETIC_WIDE_VOWEL_PAIRS = new Set([
    'о|у', 'у|о', 'ю|у', 'у|ю', 'я|а', 'а|я',
    'o|u', 'u|o'
  ]);
  const _PHONETIC_CONS_PAIRS = new Set([
    'б|п', 'п|б', 'в|ф', 'ф|в', 'г|к', 'к|г', 'д|т', 'т|д', 'з|с', 'с|з', 'ж|ш', 'ш|ж',
    'b|p', 'p|b', 'v|f', 'f|v', 'g|k', 'k|g', 'd|t', 't|d', 'z|s', 's|z', 'c|k', 'k|c'
  ]);
  const _TRAILING_VOWELS_RE = /[аяоеиуюэыaeiouy]$/;

  /**
   * Взвешенное фонетико-опечаточное сходство двух слов/строк в диапазоне 0..1.
   * Учитывает безударные русские гласные, парные согласные, транспозиции и повышенный штраф за потерю первой буквы.
   * @param {string} rawA
   * @param {string} rawB
   * @returns {number}
   */
  function computePhoneticEditSimilarity(rawA, rawB) {
    const a = normalizeSearchText(rawA).replace(/\s+/g, '');
    const b = normalizeSearchText(rawB).replace(/\s+/g, '');
    if (!a || !b) return 0;
    if (a === b) return 1;

    const m = a.length;
    const n = b.length;
    if (Math.abs(m - n) > Math.max(4, Math.ceil(Math.max(m, n) * 0.55))) return 0;

    /** @type {number[][]} */
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 1; i <= m; i++) {
      const delCost = (i === 1) ? 1.25 : (i === m && _TRAILING_VOWELS_RE.test(a[i - 1])) ? 0.25 : 0.95;
      dp[i][0] = dp[i - 1][0] + delCost;
    }
    for (let j = 1; j <= n; j++) {
      const insCost = (j === 1) ? 1.25 : (j === n && _TRAILING_VOWELS_RE.test(b[j - 1])) ? 0.25 : 0.95;
      dp[0][j] = dp[0][j - 1] + insCost;
    }

    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const ca = a[i - 1];
        const cb = b[j - 1];
        let subCost = 0;
        if (ca !== cb) {
          const pair = `${ca}|${cb}`;
          if (_PHONETIC_NEAR_VOWEL_PAIRS.has(pair)) subCost = 0.18;
          else if (_PHONETIC_SOFT_PAIRS.has(pair)) subCost = 0.22;
          else if (_PHONETIC_MED_PAIRS.has(pair)) subCost = 0.28;
          else if (_PHONETIC_WIDE_VOWEL_PAIRS.has(pair)) subCost = 0.38;
          else if (_PHONETIC_CONS_PAIRS.has(pair)) subCost = 0.48;
          else if (pair === 'а|и' || pair === 'и|а') subCost = 0.56;
          else subCost = 0.78;
        }
        const delCost = (i === 1 && j <= 1) ? 1.25 : (i === m && _TRAILING_VOWELS_RE.test(ca)) ? 0.25 : 0.95;
        const insCost = (j === 1 && i <= 1) ? 1.25 : (j === n && _TRAILING_VOWELS_RE.test(cb)) ? 0.25 : 0.95;

        let best = Math.min(
          dp[i - 1][j] + delCost,
          dp[i][j - 1] + insCost,
          dp[i - 1][j - 1] + subCost
        );
        if (i > 1 && j > 1 && ca === b[j - 2] && a[i - 2] === cb) {
          best = Math.min(best, dp[i - 2][j - 2] + 0.55);
        }
        dp[i][j] = best;
      }
    }

    const maxLen = Math.max(m, n);
    return Math.max(0, Math.min(1, 1 - dp[m][n] / maxLen));
  }

  /**
   * Вычисляет сходство запроса с массивом имён/названий (включая кросс-скриптовые пары RU <-> EN/Romaji).
   * @param {string} rawQuery
   * @param {string | string[]} rawCandidates
   */
  function scoreFuzzyQueryMatch(rawQuery, rawCandidates) {
    const normQ = normalizeSearchText(rawQuery);
    const list = Array.isArray(rawCandidates) ? rawCandidates : [rawCandidates];
    if (!normQ) return { score: 0, matchedName: '', isExact: false, isPrefix: false, isFuzzy: false };

    const qTokens = normQ.split(' ').filter(Boolean);
    const qLatVars = /[а-я]/i.test(normQ) ? transliterateRuToLatVariants(normQ) : [];
    const qPhoneticBase = qLatVars.map(v => v.replace(/th/g, 'z'));

    let bestScore = 0;
    let bestName = '';
    let bestExact = false;
    let bestPrefix = false;

    for (const rawC of list) {
      const cleanC = String(rawC || '').trim();
      const nc = normalizeSearchText(cleanC);
      if (!nc) continue;

      let curScore = 0;
      let curExact = false;
      let curPrefix = false;

      if (nc === normQ) {
        curScore = 1;
        curExact = true;
        curPrefix = true;
      } else if (nc.startsWith(normQ + ' ') || nc.startsWith(normQ)) {
        const firstTok = (nc.split(' ')[0] || '');
        const lenGap = Math.max(0, firstTok.length - normQ.length);
        if (nc.startsWith(normQ + ' ') || lenGap <= 1) {
          curScore = nc.startsWith(normQ + ' ') ? 0.95 : 0.91;
          curPrefix = true;
        } else {
          // Например, «нарута» как часть более длинного слова «нарутаро» / «нарутару» — не считаем точным префиксом
          curScore = 0.85;
          curPrefix = false;
        }
      } else {
        const cTokens = nc.split(' ').filter(Boolean);
        // Точное совпадение одного из слов при однословном запросе
        if (qTokens.length === 1 && cTokens.some(t => t === normQ)) {
          curScore = 0.93;
          curPrefix = true;
        } else if (qTokens.length === 1 && cTokens.some(t => t.startsWith(normQ) && normQ.length >= 3 && (t.length - normQ.length) <= 2)) {
          curScore = 0.87;
          curPrefix = true;
        } else if (nc.includes(normQ) && normQ.length >= 4) {
          curScore = 0.84;
        } else {
          // Фонетико-опечаточное выравнивание по словам и всей фразе
          const phraseSim = computePhoneticEditSimilarity(normQ, nc);
          let tokenAlignSim = 0;
          if (qTokens.length === 1) {
            let bestTokIdx = 0;
            for (let ti = 0; ti < cTokens.length; ti++) {
              const ct = cTokens[ti];
              if (ct.length < 3) continue;
              const ws = computePhoneticEditSimilarity(qTokens[0], ct);
              const posWeight = ti === 0 ? 1 : (ti === 1 ? 0.93 : 0.88);
              const weighted = ws * posWeight;
              if (weighted > tokenAlignSim) {
                tokenAlignSim = weighted;
                bestTokIdx = ti;
              }
            }
            if (cTokens.length > 1 && bestTokIdx === 0) {
              tokenAlignSim = tokenAlignSim * 0.99;
            }
          } else {
            let sum = 0;
            let matchedCnt = 0;
            for (const qt of qTokens) {
              let bestT = 0;
              for (const ct of cTokens) {
                const ws = computePhoneticEditSimilarity(qt, ct);
                if (ws > bestT) bestT = ws;
              }
              sum += bestT;
              if (bestT >= 0.7) matchedCnt++;
            }
            const avg = sum / Math.max(1, qTokens.length);
            tokenAlignSim = matchedCnt === qTokens.length ? Math.max(phraseSim, avg) : avg * 0.94;
          }
          curScore = Math.max(phraseSim, tokenAlignSim);
        }

        // Кросс-скриптовое сравнение (русский запрос против английского имени и наоборот)
        const cIsLat = !/[а-я]/i.test(nc) && /[a-z]/i.test(nc);
        const cIsCyr = /[а-я]/i.test(nc);
        if (cIsLat && qLatVars.length) {
          for (const lv of qLatVars) {
            const firstLatTok = (nc.split(' ')[0] || '');
            const latLenGap = Math.max(0, firstLatTok.length - lv.length);
            if (nc === lv) curScore = Math.max(curScore, 0.96);
            else if (nc.startsWith(lv + ' ') || (nc.startsWith(lv) && latLenGap <= 1)) curScore = Math.max(curScore, 0.91);
            else if (nc.startsWith(lv)) curScore = Math.max(curScore, 0.85);
            else {
              const cTokens = nc.split(' ').filter(Boolean);
              const lTokens = lv.split(' ').filter(Boolean);
              if (lTokens.length === 1) {
                for (let ti = 0; ti < cTokens.length; ti++) {
                  const ct = cTokens[ti];
                  const posWeight = ti === 0 ? 1 : (ti === 1 ? 0.92 : 0.87);
                  if (ct === lTokens[0]) {
                    curScore = Math.max(curScore, 0.95 * posWeight);
                  } else {
                    curScore = Math.max(curScore, computePhoneticEditSimilarity(lTokens[0], ct) * 0.89 * posWeight);
                    curScore = Math.max(curScore, computePhoneticEditSimilarity(lTokens[0].replace(/th/g, 'z'), ct.replace(/th/g, 'z')) * 0.87 * posWeight);
                  }
                }
              } else {
                curScore = Math.max(curScore, computePhoneticEditSimilarity(lv, nc) * 0.95);
              }
            }
          }
          for (const pv of qPhoneticBase) {
            const cSkel = nc.replace(/th/g, 'z');
            curScore = Math.max(curScore, computePhoneticEditSimilarity(pv, cSkel) * 0.88);
          }
        } else if (cIsCyr && !/[а-я]/i.test(normQ) && /[a-z]/i.test(normQ)) {
          const cLatVars = transliterateRuToLatVariants(nc);
          for (const cl of cLatVars) {
            curScore = Math.max(curScore, computePhoneticEditSimilarity(normQ, cl) * 0.94);
          }
        }
      }

      if (curScore > bestScore || (Math.abs(curScore - bestScore) < 1e-6 && curExact && !bestExact)) {
        bestScore = curScore;
        bestName = cleanC;
        bestExact = curExact;
        bestPrefix = curPrefix;
      }
    }

    return {
      score: Math.round(bestScore * 1000) / 1000,
      matchedName: bestName,
      isExact: bestExact,
      isPrefix: bestPrefix,
      isFuzzy: bestScore > 0 && !bestExact && !bestPrefix
    };
  }

  /**
   * Дедуплицирует и ранжирует найденных персонажей из Shikimori / AniList / локальной коллекции.
   * @param {any[]} candidates
   * @param {string} rawQuery
   * @param {{ minScore?: number, limit?: number }} [opts]
   */
  function rankCatalogCharacterMatches(candidates, rawQuery, opts) {
    const list = Array.isArray(candidates) ? candidates : [];
    const o = opts && typeof opts === 'object' ? opts : {};
    const minScore = Number.isFinite(o.minScore) ? Number(o.minScore) : 0.62;
    const limit = Math.max(1, Math.min(30, Number(o.limit) || 12));

    /** @type {Map<string, any>} */
    const byKey = new Map();
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const ruName = String(raw.name || '').trim();
      const enName = String(raw.enName || raw.name || '').trim();
      if (!ruName && !enName) continue;

      const synonyms = Array.isArray(raw.synonyms) ? raw.synonyms : [];
      const searchNames = [ruName, enName, ...synonyms].filter(Boolean);
      const match = scoreFuzzyQueryMatch(rawQuery, searchNames);
      if (match.score < minScore) continue;

      const aniId = Number(raw.aniCharId) || 0;
      const shikiId = Number(raw.shikiCharId) || 0;
      const malId = Number(raw.malCharId) || 0;
      const dedupKey = aniId > 0
        ? `ani:${aniId}`
        : shikiId > 0
          ? `shiki:${shikiId}`
          : malId > 0
            ? `mal:${malId}`
            : `name:${normalizeSearchText(enName || ruName)}`;

      const favNum = Number(raw.favourites) || 0;
      const rawPopBonus = favNum > 0 ? Math.min(0.08, Math.log10(favNum + 1) * 0.022) : 0;
      const popBonus = rawPopBonus * (match.score >= 0.86 ? 1 : 0.35);
      const sourceBonus = raw.sourceTitle ? 0.018 : 0;
      const totalScore = match.score + popBonus + sourceBonus + (raw.img ? 0.015 : 0);

      const entry = {
        ...raw,
        name: ruName || enName,
        enName: enName || ruName,
        role: raw.role || 'MAIN',
        aniCharId: aniId,
        shikiCharId: shikiId,
        malCharId: malId,
        favourites: favNum,
        matchScore: match.score,
        matchedName: match.matchedName,
        matchedViaFuzzy: Boolean(match.isFuzzy),
        _rankScore: totalScore
      };

      const prev = byKey.get(dedupKey);
      if (!prev) {
        // Также проверяем совпадение по нормализованному английскому имени для объединения AniList + Shikimori
        const enNormKey = normalizeSearchText(entry.enName);
        let mergedToSameName = false;
        if (enNormKey) {
          for (const [pk, pv] of byKey.entries()) {
            if (normalizeSearchText(pv.enName) === enNormKey) {
              const hasRuNew = /[а-яё]/i.test(entry.name) && !/[а-яё]/i.test(pv.name);
              byKey.set(pk, {
                ...pv,
                ...entry,
                name: hasRuNew ? entry.name : (/[а-яё]/i.test(pv.name) ? pv.name : entry.name),
                enName: pv.enName || entry.enName,
                img: pv.img || entry.img,
                aniCharId: pv.aniCharId || entry.aniCharId,
                shikiCharId: pv.shikiCharId || entry.shikiCharId,
                malCharId: pv.malCharId || entry.malCharId,
                favourites: Math.max(pv.favourites || 0, entry.favourites || 0),
                sourceTitle: pv.sourceTitle || entry.sourceTitle || '',
                sourceTitleEn: pv.sourceTitleEn || entry.sourceTitleEn || '',
                sourceCat: pv.sourceCat || entry.sourceCat || '',
                sourceAniId: pv.sourceAniId || entry.sourceAniId || '',
                sourceMal: pv.sourceMal || entry.sourceMal || '',
                sourcePoster: pv.sourcePoster || entry.sourcePoster || '',
                sourceYear: pv.sourceYear || entry.sourceYear || '',
                sourceFormat: pv.sourceFormat || entry.sourceFormat || '',
                gender: pv.gender || entry.gender || '',
                age: pv.age || entry.age || '',
                bloodType: pv.bloodType || entry.bloodType || '',
                dateOfBirth: pv.dateOfBirth || entry.dateOfBirth || null,
                _rankScore: Math.max(pv._rankScore, entry._rankScore)
              });
              mergedToSameName = true;
              break;
            }
          }
        }
        if (!mergedToSameName) byKey.set(dedupKey, entry);
      } else if (entry._rankScore > prev._rankScore) {
        byKey.set(dedupKey, {
          ...prev,
          ...entry,
          name: /[а-яё]/i.test(prev.name) ? prev.name : entry.name,
          img: entry.img || prev.img,
          sourceTitle: entry.sourceTitle || prev.sourceTitle || '',
          aniCharId: entry.aniCharId || prev.aniCharId,
          shikiCharId: entry.shikiCharId || prev.shikiCharId,
          malCharId: entry.malCharId || prev.malCharId
        });
      }
    }

    return [...byKey.values()]
      .sort((a, b) => b._rankScore - a._rankScore || (b.favourites || 0) - (a.favourites || 0))
      .slice(0, limit)
      .map(({ _rankScore, ...clean }) => clean);
  }

  /**
   * Формирует подсказки «Возможно, вы имели в виду: ...» при опечатках и неточных запросах.
   * @param {{ query: string, characters?: any[], titles?: any[], localPool?: any[], maxSuggestions?: number }} opts
   */
  function buildDidYouMeanSuggestions(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const rawQuery = String(o.query || '').trim();
    const normQ = normalizeSearchText(rawQuery);
    if (!normQ || normQ.length < 3) return [];

    const maxSuggestions = Math.max(1, Math.min(6, Number(o.maxSuggestions) || 4));
    const characters = Array.isArray(o.characters) ? o.characters : [];
    const titles = Array.isArray(o.titles) ? o.titles : [];
    const localPool = Array.isArray(o.localPool) ? o.localPool : [];

    const qWords = normQ.split(' ').filter(Boolean);
    const isExactOrWordMatch = candNames => {
      const m = scoreFuzzyQueryMatch(rawQuery, candNames);
      if (m.isExact) return true;
      for (const rawC of candNames) {
        const nc = normalizeSearchText(rawC);
        if (!nc) continue;
        if (nc === normQ || nc.startsWith(normQ + ' ') || nc.startsWith(normQ + ':')) return true;
        if (qWords.length === 1 && normQ.length >= 4) {
          const toks = nc.split(' ').filter(Boolean);
          if (toks.includes(normQ)) return true;
        }
      }
      return false;
    };

    // Если среди тайтлов или персонажей уже есть точное совпадение — подсказка об опечатке не нужна
    const hasDirectTitleHit = titles.slice(0, 8).some(t => isExactOrWordMatch([t?.title, t?.en, t?.romaji, t?.titleEn].filter(Boolean)));
    const hasDirectCharHit = characters.slice(0, 4).some(c => isExactOrWordMatch([c?.name, c?.enName].filter(Boolean)));
    if (hasDirectTitleHit || hasDirectCharHit) return [];

    /** @type {any[]} */
    const suggestions = [];
    const seen = new Set([normQ]);

    for (const c of characters) {
      if (!c) continue;
      const m = scoreFuzzyQueryMatch(rawQuery, [c.name, c.enName].filter(Boolean));
      if (m.score < 0.62) continue;
      const label = String(c.name || c.enName || '').trim();
      const key = normalizeSearchText(label);
      if (!label || !key || seen.has(key)) continue;
      seen.add(key);
      suggestions.push({
        kind: 'character',
        label,
        query: label,
        sub: c.sourceTitle ? `Персонаж · ${c.sourceTitle}` : 'Персонаж',
        score: m.score + 0.02 + (c.sourceTitle ? 0.02 : 0),
        charObj: c
      });
    }

    for (const t of [...titles, ...localPool]) {
      if (!t || !t.title) continue;
      const m = scoreFuzzyQueryMatch(rawQuery, [t.title, t.en, t.titleEn, t.romaji].filter(Boolean));
      if (m.score < 0.66) continue;
      const label = String(t.title || t.en || t.romaji || '').trim();
      const key = normalizeSearchText(label);
      if (!label || !key || seen.has(key)) continue;
      seen.add(key);
      suggestions.push({
        kind: 'title',
        label,
        query: label,
        sub: t.category || 'Тайтл',
        score: m.score,
        titleObj: t
      });
    }

    return suggestions
      .sort((a, b) => b.score - a.score)
      .slice(0, maxSuggestions);
  }

  /**
   * Объединяет списки персонажей из AniList (primaryItems) и Shikimori (extraRoles),
   * не отбрасывая героев, которых нет в 1-й странице AniList (например, при неточном idMal-маппинге).
   * @param {any[]} primaryItems
   * @param {any[]} extraRoles
   * @param {{ maxItems?: number, normFn?: (s: string) => string, validPosterFn?: (u: string) => boolean, pickPosterFn?: (p: any) => string }} [opts]
   */
  function mergeCatalogCharacterLists(primaryItems, extraRoles, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const maxItems = Math.max(10, Math.min(120, Number(o.maxItems) || 80));
    const normKeyFn = typeof o.normFn === 'function'
      ? o.normFn
      : s => normalizeSearchText(s).replace(/\s+/g, '');
    const isPosterOk = typeof o.validPosterFn === 'function'
      ? o.validPosterFn
      : u => typeof u === 'string' && /^https?:\/\//i.test(u);
    const pickPoster = typeof o.pickPosterFn === 'function'
      ? o.pickPosterFn
      : p => [p?.originalUrl, p?.mainUrl].find(isPosterOk) || '';

    const out = [];
    /** @type {Map<string, number>} */
    const byName = new Map();
    /** @type {Map<number, number>} */
    const byShikiId = new Map();

    const registerItem = item => {
      const idx = out.length;
      out.push(item);
      const nk = normKeyFn(item.enName || item.name || '');
      if (nk && !byName.has(nk)) byName.set(nk, idx);
      const rk = normKeyFn(item.name || '');
      if (rk && !byName.has(rk)) byName.set(rk, idx);
      const sid = Number(item.shikiCharId) || 0;
      if (sid > 0 && !byShikiId.has(sid)) byShikiId.set(sid, idx);
    };

    (Array.isArray(primaryItems) ? primaryItems : []).forEach(it => {
      if (!it || (!it.name && !it.enName)) return;
      registerItem({ ...it });
    });

    (Array.isArray(extraRoles) ? extraRoles : []).forEach(cr => {
      const ch = cr?.character || cr;
      if (!ch) return;
      const en = String(ch.name || ch.enName || '').trim();
      const ru = String(ch.russian || '').trim();
      if (!en && !ru) return;
      const sid = Number(ch.id || ch.shikiCharId) || 0;
      const nkEn = normKeyFn(en);
      const nkRu = normKeyFn(ru);
      const hitIdx = (sid > 0 && byShikiId.has(sid))
        ? byShikiId.get(sid)
        : (nkEn && byName.has(nkEn))
          ? byName.get(nkEn)
          : (nkRu && byName.has(nkRu))
            ? byName.get(nkRu)
            : undefined;

      const shPoster = pickPoster(ch.poster || {});
      const isMain = Array.isArray(cr?.rolesEn)
        ? cr.rolesEn.some(r => /main/i.test(String(r || '')))
        : cr?.role === 'MAIN';

      if (hitIdx !== undefined) {
        const cur = out[hitIdx];
        if (ru && !/[а-яё]/i.test(cur.name || '')) cur.name = ru;
        if (sid > 0 && !cur.shikiCharId) {
          cur.shikiCharId = sid;
          byShikiId.set(sid, hitIdx);
        }
        if (!cur.img && isPosterOk(shPoster)) cur.img = shPoster;
      } else {
        registerItem({
          name: ru || en,
          enName: en || ru,
          role: isMain ? 'MAIN' : 'SUP',
          img: isPosterOk(shPoster) ? shPoster : '',
          vaName: '',
          vaImg: '',
          isLiveActor: false,
          aniCharId: 0,
          shikiCharId: sid
        });
      }
    });

    out.sort((a, b) => {
      const am = a.role === 'MAIN' ? 0 : 1;
      const bm = b.role === 'MAIN' ? 0 : 1;
      if (am !== bm) return am - bm;
      const fa = Number(a.favourites) || 0;
      const fb = Number(b.favourites) || 0;
      if (fa !== fb) return fb - fa;
      return 0;
    });

    return out.slice(0, maxItems);
  }

  const api = {
    DEFAULT_CHUNK_MAX_BYTES,
    utf8ByteLength,
    sanitizeItemForChunk,
    packCollectionChunks,
    unpackCollectionChunks,
    shouldPullCollectionFromCloud,
    runPrimaryFirstWaterfall,
    buildCatalogCacheKey,
    createCatalogCache,
    normalizeGridSize,
    getGridSizeKey,
    getNextMobileGridSize,
    getGridSizeMobileMeta,
    SYSTEM_MANUAL_LIST_KEY,
    DEFAULT_MANUAL_LIST_NAME,
    isManualTitleItem,
    hasManualOrigin,
    reviewCollectionOrigins,
    makeManualTitle,
    resolveManualListName,
    isSystemManualListRef,
    stripSystemManualListFromUserLists,
    itemMatchesListFilter,
    resolveBestTitleDescription,
    filterAndListCollections,
    canWriteCollectionChunksToCloud,
    evaluateServerRevBeforeChunkWrite,
    computeCollectionWriteRevState,
    evaluateEmptyCloudReconciliation,
    evaluateChunkPermissionDeniedAction,
    splitChunksIntoBatches,
    splitOperationsIntoBatches,
    pickFresherLocalItems,
    filterUnpackedItemsByDeletes,
    shouldClearDirtyAfterCommit,
    shouldBlockLegacyEmptyInitialSync,
    areCategoriesCompatibleForExternalId,
    areSeasonMarkersCompatible,
    inferNormalizedFormat,
    areFormatsCompatibleForAlts,
    areFormatsAndEpisodesCompatible,
    matchesCategoryFilter,
    computeCategoryStatusCounts,
    validateLoadedChunks,
    planCloudImportReplace,
    cloudImportConflict,
    buildChunkPrefixForRev,
    normalizeChunkPrefixForUid,
    buildChunkDocId,
    resolveActiveChunkDocIds,
    parseChunkDocIdMeta,
    selectActiveDiscoveredChunks,
    collectSupersededChunkDocIds,
    isTrackableProgressItem,
    getProgressUnit,
    isProgressLocked,
    clampWatchedEps,
    normalizeItemProgress,
    parseCollectionDate,
    formatCollectionDateInput,
    readLegacyFavoriteStatus,
    applyCollectionStatus,
    applyStatusProgressTransition,
    setWatchedEps,
    stepWatchedEps,
    computeCardProgressAction,
    completeItemFromProgress,
    restoreItemProgressSnapshot,
    collectCollectionActiveFilters,
    computeCardStaggerDelayMs,
    isShikimoriSuspiciousYaoiOnlyGenres,
    sanitizeSuspiciousShikiTags,
    extractCjkCore,
    isTmdbJapaneseAnime,
    areCategoriesCrossCompatibleForTmdbAnime,
    normalizeSeasonsMeta,
    watchedEpsToSeasonEp,
    seasonEpToWatchedEps,
    isCreatorNameMatch,
    getCreatorRoleTier,
    pickPrimaryAuthorsFromStaff,
    filterAndDedupCreatorWorks,
    resolveDisplayFormatLabel,
    resolveAdultFilterFlag,
    matchesAdultFilter,
    matchesCatalogDimensions,
    hasCompletedItem,
    computeMediaStats,
    formatDurationMinsRu,
    formatOngoingDurationSummary,
    extractMissingSequels,
    SEQUELS_MOVIE_BATCH_SIZE,
    planSequelsCheckBatch,
    formatSequelsScanSummary,
    serializeTitlePageSnapshot,
    parseTitlePageSnapshot,
    parseCatalogYearInput,
    buildFuzzyDateBounds,
    parseDirectIdQuery,
    collectExternalIdBadges,
    itemMatchesIdQuery,
    toggleTagInCommaList,
    shouldFallbackAfterCloudReadError,
    canCombineChunksAndProfileInSingleBatch,
    decodeFirestoreRestValue,
    decodeFirestoreRestDocument,
    isReadCategory,
    getStatusLabelForCategory,
    getCollectionStatusLabels,
    validateEditorNumbers,
    normalizeExternalRatingInput,
    hydrateStrippedBase64FromIdb,
    preserveLocalUploadedPostersOnCloudMerge,
    mapItemCategoryToCatalogSection,
    resolveCatalogTagKey,
    buildCatalogHistorySnapshot,
    buildCollectionHistorySnapshot,
    clearSearchForMetadataTransition,
    normalizeSearchText,
    tokenizeSearchText,
    extractRuCacheMatches,
    rankShikimoriRuCandidates,
    rankCatalogSearchResults,
    itemMatchesSearchText,
    createCollectionSearch,
    getMinAniListTagRank,
    mapAniListTagAlias,
    computeAniListQueryMinTagRank,
    filterAniListTags,
    classifyAniListYuriSubtype,
    classifyShikimoriYuriSubtype,
    getAniListYuriFilterMode,
    matchesAniListYuriFilter,
    INITIAL_CLOUD_RETRY_DELAYS_MS,
    DEFAULT_CLOUD_QUOTA_COOLDOWN_MIN,
    DEFAULT_CLOUD_QUOTA_COOLDOWN_MS,
    DEFAULT_CLOUD_QUOTA_RESET_HOUR_MSK,
    CLOUD_RETRY_SETTINGS_STORAGE_KEY,
    normalizeCloudRetryDelaysMs,
    formatRetryDelaysSecondsText,
    normalizeCloudRetrySettings,
    formatUtcPlus3ClockLabel,
    computeNextFirestoreQuotaResetMs,
    resolveQuotaBlockedUntilMs,
    resolveActiveCloudRetryConfig,
    getInitialCloudRetryDelayMs,
    computeInitialCloudNextDelayMs,
    resolveEmptyCollectionUiState,
    evaluateFirebaseRecoveryReload,
    buildCloudDiagnosticsProfileProbe,
    evaluateFirebaseAppCheckBootstrap,
    TMDB_API_ROUTES,
    TMDB_IMAGE_MIRROR_HOSTS,
    extractTmdbApiRelativePath,
    extractTmdbApiKeyFromUrl,
    replaceTmdbApiKeyInPath,
    normalizeCustomTmdbProxyOrigin,
    buildTmdbTransportCandidates,
    evaluateTmdbInvalidKeyOutcome,
    validateTmdbApiPayload,
    extractTmdbImagePath,
    buildTmdbPosterMirrorUrls,
    normalizeTvmazeShowsToCatalogItems,
    normalizeItunesRuMoviesToCatalogItems,
    decodeFirestoreRestQueryResponse,
    buildSpeculativeColdStartDocIds,
    runHedgedCloudRead,
    getDataModalActionDialogConfig,
    getProfileCardStyleHint,
    getProfileBgAllHint,
    getThemeDescriptionHint,
    formatLastActivityTimestampRu,
    getCollectionRenderBatchSize,
    getCardImageLoadingStrategy,
    shouldRetryChunkLoadFromServer,
    shouldReuseActiveCloudSession,
    extractProfileDocFromCloudDocs,
    collectionVersion,
    sameCollectionVersion,
    profileWithoutCollectionFields,
    snapshotItemFields,
    tabSnapshotMatches,
    changedItemFields,
    itemSyncFingerprint,
    itemSyncBasePatch,
    mergeItemVersions,
    mergeTabCollection,
    mergeDirtyItemWithRemote,
    mergeCloudListWithDirtyLocal,
    hasUncommittedCollectionMutations,
    shouldReconcileBeforeCloudFlush,
    computePageExitFlushPlan,
    evaluateLogoutPreFlightPlan,
    collectUserLocalCacheKeysToPurge,
    prepareEmailPasswordCredentials,
    extractNormalizedProfileSettings,
    orderCustomListsForDisplay,
    renameCustomListInOrder,
    mergeProfileDocsForSync,
    sanitizeProfilePayloadForFirestoreLimit,
    PENDING_AUTO_RETRY_DELAYS_MS,
    formatPendingQueueBreakdownRu,
    resolveSyncIndicatorState,
    computePendingAutoRetryPlan,
    isAnimatedTvSeries,
    normalizeTmdbSeriesMetadata,
    reconcileTvSeriesItemMetadata,
    scoreAndClassifyImportCatalogMatch,
    clusterDuplicateItemGroups,
    planDuplicateMerge,
    parseDurationToMinutes,
    shouldReplaceItemDurationWithCatalog,
    formatMiniCardMetaLine,
    resolveTitleRatingDisplay,
    formatTitleRatingLine,
    normalizeAltTitleComparisonKey,
    extractCleanAlternativeTitles,
    getItemLastActivityTs,
    compareCollectionItems,
    getFavCharacterKey,
    normalizeFavCharacterEntry,
    toggleFavoriteCharacter,
    resolveFavCharacterSourceTarget,
    resolveFranchiseScopeInfo,
    createHostCircuitBreaker,
    isPublicCatalogPoster,
    buildProxyFallbackPosterUrl,
    pruneRuCacheEntries,
    compactLocalStorageQuotaGuard,
    evaluateBackupReminderState,
    buildFullBackupPayload,
    inspectImportJson,
    buildBackupProfilePatch,
    evaluateWeeklyAutoBackupPlan,
    appendWeeklyAutoBackupSnapshot,
    computeBackupReminderSnoozeUntil,
    isBackupReminderBannerDismissed,
    formatSnapshotByteSizeRu,
    buildPreOpSnapshotDescriptor,
    selectDuplicateCandidates,
    duplicatePersonalConflicts,
    mergeDuplicatePersonalFields,
    planImportCategory,
    computeImportDiffSummary,
    matchesCollectionProgressFilter,
    collectReplacedItemDeleteIds,
    planPostWriteDeleteDocIds,
    filterPendingDeletesAgainstActiveItems,
    executeReplaceAllWriteBeforeDelete,
    isLegacyOwnerDocId,
    collectLegacyWipeCandidates,
    collectWipeTargetDocIds,
    executeStrictCloudWipe,
    readAllStoragePaths,
    clearStorageAndVerify,
    pickHigherPriorityMergedStatus,
    stripEditionSuffixesForSearch,
    extractNumberedMovieQueryInfo,
    computePosterZoomScale,
    clampPosterPanOffset,
    extractFranchiseRootInfo,
    groupItemsByFranchise,
    computeFranchiseStats,
    classifyFranchiseRelationMediaBucket,
    partitionFranchiseRelations,
    partitionFranchisePartsForModal,
    extractShikimoriFranchiseTargets,
    mergeFranchiseRelationEdges,
    mapShikimoriRestRelatedToEdges,
    mapShikimoriRestFranchiseToEdges,
    mapJikanRelationsToEdges,
    mapShikimoriRestRolesToCharItems,
    mapKitsuRelationshipsToEdges,
    mapKitsuCharactersToCharItems,
    mapKitsuCatalogNodeToCard,
    resolveGithubRepoUrl,
    hasExternalCatalogIdPure,
    isItemEligibleForAutoCatalogLink,
    markItemSkipAutoMatch,
    buildExternalSourceUrlForCandidate,
    filterAmbiguousCatalogCandidates,
    planManualItemBindToCatalog,
    getItemMediaNamespace,
    isAnimeRecord,
    cardSourceLabel,
    isBackupVideo,
    possibleVideoPair,
    linkIdentity,
    matchesConfirmedLink,
    readVideoLinks,
    linkSavedPair,
    separateVideoLink,
    animeIdentityNames,
    extractItemExternalIdSet,
    haveSharedExternalCatalogId,
    catalogIdentityConflict,
    normalizeContentTypeBucket,
    isExactCrossSourceDuplicate,
    pickBestPosterForMergedItem,
    pickBestExtRatingForMergedItem,
    splitDuplicateGroupsByAutoEligibility,
    deduplicateFranchiseParts,
    resolveSwipeNextMainTab,
    areCatalogHistorySnapshotsEquivalent,
    parseCharacterExtendedInfo,
    splitCharacterSpoilerSegments,
    formatCharacterBirthdayRu,
    normTitleStr,
    extractSeasonPartMarker,
    normalizeLocalSaveOptions,
    isRasterBase64DataUrl,
    pendingImageFields,
    parseBase64ImageDataUrl,
    computeMediaFingerprintHex,
    buildFirebaseStorageMediaPath,
    buildFirebaseStorageDownloadUrl,
    extractFirebaseStorageObjectPath,
    collectOwnedFirebaseStoragePaths,
    collectSupersededStorageUrls,
    decodeBase64BodyToUint8Array,
    extractStorageDownloadUrlFromMeta,
    collectBase64MediaUploadTasks,
    applyUploadedMediaUrlToItems,
    collectItemsWithRasterBase64Media,
    countDirtyItemsPure,
    buildSyncIndicatorRenderSignature,
    resolveCloudStatusBannerState,
    resolveMassReplaceAvailability,
    TMDB_MIRROR_PERSIST_TTL_MS,
    TMDB_MIRROR_FAIL_COOLDOWN_MS,
    describeTmdbMirrorInfo,
    parseRememberedTmdbMirrorEntry,
    serializeRememberedTmdbMirrorEntry,
    createTmdbMirrorHealthMonitor,
    formatTmdbMirrorDiagnosticsSummaryRu,
    transliterateRuToLatVariants,
    buildFuzzySearchProbeTerms,
    computePhoneticEditSimilarity,
    scoreFuzzyQueryMatch,
    rankCatalogCharacterMatches,
    buildDidYouMeanSuggestions,
    mergeCatalogCharacterLists
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    /** @type {any} */ (root).KirokuEngine = api;
  }

})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
