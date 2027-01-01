import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  UNBUNDLED_VERSIONED_ASSETS,
  computeAutoAppVersion,
  computeUnbundledAssetsHash,
  extractBaseAppVersion,
  rewriteIndexHtmlAppVersion,
} from './appVersionPlugin.ts';

const require = createRequire(import.meta.url);
const _loadedEngine = require('../../kiroku_engine.js');
const KirokuEngine = (_loadedEngine && typeof _loadedEngine.packCollectionChunks === 'function')
  ? _loadedEngine
  : (globalThis as Record<string, any>).KirokuEngine;

test('packCollectionChunks packs 500 typical items into 1-2 chunks under 680KB each and unpacks losslessly', () => {
  const items = Array.from({ length: 500 }, (_, idx) => ({
    id: 10000 + idx,
    title: `Тайтл номер ${idx + 1}`,
    titleEn: `Title Number ${idx + 1}`,
    category: idx % 3 === 0 ? 'Манга' : idx % 3 === 1 ? 'Аниме' : 'Фильм',
    status: idx % 2 === 0 ? 'Просмотрено/Прочитано' : 'В планах',
    rating: idx % 5 === 0 ? '9' : '',
    tags: ['Экшен', 'Фэнтези', 'Приключения'],
    poster: `https://example.com/posters/${idx}.jpg`,
    description: 'Короткое описание произведения для проверки упаковки в чанки.',
    dirty: true,
    _docId: `uid_${10000 + idx}`,
    userId: 'uid_test',
    kind: 'title',
    _normCache: { primary: ['test'] }
  }));

  const chunks = KirokuEngine.packCollectionChunks(items);
  assert.ok(chunks.length >= 1 && chunks.length <= 2, `Expected 1-2 chunks for 500 items, got ${chunks.length}`);
  for (const ch of chunks) {
    assert.ok(
      KirokuEngine.utf8ByteLength(ch.payloadJson) <= KirokuEngine.DEFAULT_CHUNK_MAX_BYTES,
      'Chunk exceeded safe byte cap'
    );
    assert.equal(ch.chunkTotal, chunks.length);
  }

  const unpacked = KirokuEngine.unpackCollectionChunks(chunks);
  assert.equal(unpacked.length, 500);
  assert.equal(unpacked[0].title, 'Тайтл номер 1');
  assert.equal(unpacked[499].id, 10499);
  assert.equal(unpacked[0].dirty, undefined);
  assert.equal(unpacked[0]._normCache, undefined);
});

test('packCollectionChunks respects custom small byte limit and splits cleanly', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({
    id: i + 1,
    title: 'Длинное название тайтла ' + 'А'.repeat(80) + i,
    status: 'В планах'
  }));
  const chunks = KirokuEngine.packCollectionChunks(items, 800);
  assert.ok(chunks.length > 3);
  for (const ch of chunks) {
    assert.ok(KirokuEngine.utf8ByteLength(ch.payloadJson) <= 800);
  }
  const unpacked = KirokuEngine.unpackCollectionChunks(chunks);
  assert.equal(unpacked.length, 20);
});

test('shouldPullCollectionFromCloud blocks self-echo and pending writes, pulls on empty or newer remote rev', () => {
  assert.equal(
    KirokuEngine.shouldPullCollectionFromCloud({
      hasPendingWrites: true,
      remoteColRev: 200,
      localRev: 100,
      itemsCount: 500
    }),
    false
  );
  assert.equal(
    KirokuEngine.shouldPullCollectionFromCloud({
      remoteWriter: 'tab_A',
      sessionWriter: 'tab_A',
      remoteColRev: 200,
      localRev: 100,
      itemsCount: 500
    }),
    false
  );
  assert.equal(
    KirokuEngine.shouldPullCollectionFromCloud({
      remoteWriter: 'tab_B',
      sessionWriter: 'tab_A',
      remoteColRev: 200,
      localRev: 100,
      itemsCount: 500
    }),
    true
  );
  assert.equal(
    KirokuEngine.shouldPullCollectionFromCloud({
      remoteWriter: 'tab_A',
      sessionWriter: 'tab_A',
      remoteColRev: 100,
      localRev: 100,
      itemsCount: 0,
      remoteColCount: 500
    }),
    true
  );
});

test('runPrimaryFirstWaterfall stops immediately after primary when enough items returned', async () => {
  const called: string[] = [];
  const res = await KirokuEngine.runPrimaryFirstWaterfall(
    [
      {
        name: 'AniList',
        timeoutMs: 1000,
        run: async () => {
          called.push('AniList');
          return Array.from({ length: 15 }, (_, i) => ({ id: i + 1, title: `A${i}` }));
        }
      },
      {
        name: 'Shikimori',
        timeoutMs: 1000,
        run: async () => {
          called.push('Shikimori');
          return [{ id: 99, title: 'Shiki' }];
        }
      },
      {
        name: 'MangaDex',
        timeoutMs: 1000,
        run: async () => {
          called.push('MangaDex');
          return [{ id: 100, title: 'MD' }];
        }
      }
    ],
    { minEnough: 12 }
  );

  assert.deepEqual(called, ['AniList']);
  assert.equal(res.items.length, 15);
  assert.deepEqual(res.usedSources, ['AniList']);
});

test('runPrimaryFirstWaterfall falls back to secondary sources only when primary is sparse or fails', async () => {
  const called: string[] = [];
  const res = await KirokuEngine.runPrimaryFirstWaterfall(
    [
      {
        name: 'AniList',
        timeoutMs: 500,
        run: async () => {
          called.push('AniList');
          return [{ id: 1, title: 'OnlyOne' }];
        }
      },
      {
        name: 'Shikimori',
        timeoutMs: 500,
        run: async () => {
          called.push('Shikimori');
          return Array.from({ length: 14 }, (_, i) => ({ id: 10 + i, title: `S${i}` }));
        }
      },
      {
        name: 'Jikan',
        timeoutMs: 500,
        run: async () => {
          called.push('Jikan');
          return [{ id: 999, title: 'ShouldNotRun' }];
        }
      }
    ],
    { minEnough: 12 }
  );

  assert.deepEqual(called, ['AniList', 'Shikimori']);
  assert.equal(res.items.length, 15);
  assert.deepEqual(res.usedSources, ['AniList', 'Shikimori']);
});

test('runPrimaryFirstWaterfall respects AbortController cancellation', async () => {
  const ctrl = new AbortController();
  const called: string[] = [];
  const res = await KirokuEngine.runPrimaryFirstWaterfall(
    [
      {
        name: 'Primary',
        timeoutMs: 500,
        run: async () => {
          called.push('Primary');
          ctrl.abort();
          return [{ id: 1 }];
        }
      },
      {
        name: 'Secondary',
        timeoutMs: 500,
        run: async () => {
          called.push('Secondary');
          return [{ id: 2 }];
        }
      }
    ],
    { minEnough: 12, signal: ctrl.signal }
  );

  assert.deepEqual(called, ['Primary']);
  assert.equal(res.aborted, true);
});

test('catalog cache stores, clones, expires by TTL, and mobile grid size cycles sm/md/lg', () => {
  const cache = KirokuEngine.createCatalogCache(1000, 2);
  const k1 = KirokuEngine.buildCatalogCacheKey({ g: 'Манга', mode: 'actual', page: 1, tags: ['t:Yuri'] });
  const kFin = KirokuEngine.buildCatalogCacheKey({ g: 'Манга', mode: 'actual', page: 1, finOnly: true, tags: ['t:Yuri'] });
  const kOng = KirokuEngine.buildCatalogCacheKey({ g: 'Манга', mode: 'actual', page: 1, ongOnly: true, tags: ['t:Yuri'] });
  assert.notEqual(k1, kFin);
  assert.notEqual(kFin, kOng);
  cache.set(k1, [{ title: 'Bloom Into You' }], 100);
  const hit = cache.get(k1, 500);
  assert.equal(hit?.length, 1);
  assert.equal(hit?.[0].title, 'Bloom Into You');
  assert.equal(cache.get(k1, 1200), null);

  assert.equal(KirokuEngine.getNextMobileGridSize(190), 150);
  assert.equal(KirokuEngine.getNextMobileGridSize(150), 240);
  assert.equal(KirokuEngine.getNextMobileGridSize(240), 190);
  assert.equal(KirokuEngine.getGridSizeMobileMeta(150).cols, 3);
});

test('Каталог соблюдает включительные границы длины и проверяет страну вместе с длительностью', () => {
  const match = KirokuEngine.matchesCatalogDimensions;
  for (const [group, field, s, m, l] of [
    ['Аниме', 'eps', 13, 26, 50], ['Манга', 'eps', 30, 100, 200],
    ['Кино и сериалы', 'dur', 100, 130, 150]
  ] as const) {
    for (const [key, border] of [['s', s], ['m', m], ['l', l]] as const) {
      assert.equal(match({ [field]: border }, group, key, ''), true);
      assert.equal(match({ [field]: border + (key === 'l' ? -1 : 1) }, group, key, ''), false);
      assert.equal(match({ [field]: 0 }, group, key, ''), false);
    }
  }
  const film = { originCountry: ['RU', 'US'], dur: 100 };
  assert.equal(match(film, 'Фильм', 's', 'RU'), true);
  assert.equal(match(film, 'Фильм', 's', 'JP'), false);
  assert.equal(match({ ...film, dur: 160 }, 'Фильм', 's', 'RU'), false);
  assert.equal(match({}, 'Фильм', '', 'RU'), false);
  assert.equal(match({}, 'Все', '', 'RU'), true);
  const [tv] = KirokuEngine.normalizeTvmazeShowsToCatalogItems([{ name: 'Шоу', averageRuntime: 140 }]);
  assert.equal(match(tv, 'Сериал', 'm', ''), false);
});

test('Поиск сериала сохраняет запрос, уточняет статус, учитывает 18+ и разделяет кэш по рейтингу', async () => {
  const src = fs.readFileSync(new URL('../../app_catalog.js', import.meta.url), 'utf8');
  const values: Record<string, string> = {cgVideoKind:'tv', cgAge:'no', cgLen:'s', cgCountry:'RU'};
  const paths: string[] = [];
  const details: number[] = [];
  const cg = { g:'Кино и сериалы', ongOnly:true, finOnly:false, min:0 };
  const api = vm.runInNewContext([
    src.match(/function isCatalogItemFinished\([\s\S]*?\n}/)![0],
    src.slice(src.indexOf('function getActiveCatalogTagLists('), src.indexOf('let _itunesRuMoviesCache')),
    src.slice(src.indexOf('const tmdbFilterCache'), src.indexOf('function getCatalogItemDedupKeys(')),
    src.match(/async function cgFetch\([\s\S]*?\n}/)![0],
    'cgFetch'
  ].join('\n'), {
    cg, KirokuEngine, window: {KirokuEngine}, cgTagState:new Map(),
    _cgPageCache: KirokuEngine.createCatalogCache(), _tmdbDetailCache: new Map(),
    $: (id:string) => ({value:values[id] || ''}), getCachedCatalogMatchesForRuQuery:()=>[], getActiveTmdbKey:()=>'',
    _tmdbOrVideoFallback:async (path:string) => {
      paths.push(path);
      return [1,2,3,4,5].map(id=>({
        title:'Сериал ' + id, category:'Сериал', tmdb:'tv/' + id, src:'TMDB',
        isAdult:id===3, originCountry:[id===4 ? 'US' : 'RU'], dur:id===5 ? 102 : 0
      }));
    },
    fetchTmdbJson:async (url:string) => {
      const id = Number(url.match(/tv\/(\d+)/)?.[1]);
      details.push(id);
      return {id, status:id===2 ? 'Ended' : 'Returning Series', episode_run_time:[45]};
    }
  });
  const query = 'Искомый сериал';
  const titles = async () => (await api(1, 24, query, 'actual')).map((r:any)=>r.title).join(',');
  assert.equal(await titles(), 'Сериал 1');
  assert.equal(paths[0], '/search/tv?query=' + encodeURIComponent(query) + '&include_adult=false');
  values.cgAge = 'only';
  assert.equal(await titles(), 'Сериал 3');
  values.cgAge = '';
  cg.ongOnly = false;
  cg.finOnly = true;
  assert.equal(await titles(), 'Сериал 2');
  assert.deepEqual(details.sort(), [1,2,3]);
  values.cgLen = values.cgCountry = '';
  cg.finOnly = false;
  paths.length = 0;
  for (const page of [1,2]) {
    for (const min of page === 1 ? [8,0,8] : [0,8,0]) {
      cg.min = min;
      await api(page, 24, '', 'actual');
    }
  }
  assert.deepEqual(paths.map(p=>p.includes('vote_average.gte=8')), [true,false,false,true]);
});

test('isManualTitleItem returns true only for manually added titles without external catalog links', () => {
  assert.equal(KirokuEngine.isManualTitleItem({ id: 1, title: 'Мой фильм', category: 'Фильм', isManual: true }), true);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 2, title: 'Из импорта без ID', extSrc: 'Anixart' }), false);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 3, title: 'AniList anime', aniId: 12345 }), false);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 4, title: 'MAL manga', mal: 54321 }), false);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 5, title: 'TMDB movie', tmdb: 'movie/550' }), false);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 6, title: 'Shikimori', shikiId: 999 }), false);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 7, title: 'MangaDex', mdId: 'abc-123' }), false);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 8, title: 'Catalog preview', src: 'AniList' }), false);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 9, title: 'External URL', url: 'https://anilist.co/anime/1' }), false);
});

test('Системная подборка учитывает источник, а поиск привязки исключает ручные записи, в том числе старые', () => {
  const e = KirokuEngine;
  const rows = [
    { isManual: true }, { cardSource: 'Вручную', extSrc: 'TMDB' },
    { isManual: true, cardSource: 'Вручную', aniId: 55, mal: 77 },
    { cardSource: 'Вручную', mal: 77 }, { cardSource: 'Вручную', isManual: false },
    { cardSource: 'iTunes' }, { src: 'TVMaze' }, { videoKey: 'itunes:1234' }, { videoKey: 'tvmaze:4567' },
    { importBatchId: 'old', importSource: 'Anixart JSON', isManual: true }, { cardSource: 'Kitsu', isManual: true },
    { isManual: false }, {}, { mdId: 'uuid', isManual: true }, { confirmedLinks: [{card:{mal: 10}}], isManual: true }
  ].map((fields, id) => ({ id: id+1, title: 'Одинаковое название', category: 'Манга', status: 'Смотрю/Читаю',
    watchedEps: 11, fav: true, rating: '8', lists: [e.SYSTEM_MANUAL_LIST_KEY], ...fields }));
  const previous = structuredClone(rows);
  for (const list of [rows, e.unpackCollectionChunks(e.packCollectionChunks(rows))]) {
    const ids = (test: (x: any) => boolean) => list.filter(test).map((i: any) => i.id);
    assert.deepEqual(ids(e.isManualTitleItem), [1,2,3]);
    assert.deepEqual(ids(it => e.itemMatchesListFilter(it, e.SYSTEM_MANUAL_LIST_KEY, {manualFolderName: 'Свои'})), [1,2,3]);
    assert.deepEqual(ids(it => e.isItemEligibleForAutoCatalogLink(it, {manualOnly:true})), []);
    assert.deepEqual(ids(it => e.hasManualOrigin(it) && e.isItemEligibleForAutoCatalogLink(it, {ignoreSkipFlag:true})), []);
    assert.ok(e.isItemEligibleForAutoCatalogLink(list[5]));
    assert.ok(list.every((it: any) => it.fav && it.watchedEps === 11 && it.rating === '8' && it.status === 'Смотрю/Читаю'));
  }
  assert.deepEqual(rows, previous);
  const filtered = e.planImportCategory([{category:'Фильм',tmdb:'movie/55'}], 'Манга');
  assert.equal(e.isManualTitleItem(filtered.rows[0]), false);
});

test('resolveBestTitleDescription merges collection, mini-card fallback, and Russian cache cleanly', () => {
  assert.equal(
    KirokuEngine.resolveBestTitleDescription(
      { id: 1, description: '' },
      { desc: 'Описание из мини-карточки каталога' },
      ''
    ),
    'Описание из мини-карточки каталога'
  );
  assert.equal(
    KirokuEngine.resolveBestTitleDescription(
      { id: 1, description: 'English synopsis' },
      { desc: '' },
      'Русский синопсис из кэша'
    ),
    'Русский синопсис из кэша'
  );
  assert.equal(
    KirokuEngine.resolveBestTitleDescription({ id: 1 }, { id: 1 }, ''),
    ''
  );
});

test('filterAndListCollections shows all existing collections, filters live, and detects new names', () => {
  const resAll = KirokuEngine.filterAndListCollections(
    ['Любимое аниме', 'На вечер', 'любимое аниме'],
    ['На вечер'],
    '',
    { 'любимое аниме': 5, 'на вечер': 2 }
  );
  assert.equal(resAll.totalCount, 2);
  assert.equal(resAll.items.length, 2);
  assert.equal(resAll.canCreateNew, false);
  assert.deepEqual(resAll.items.map((x: { name: string }) => x.name), ['Любимое аниме', 'На вечер']);
  assert.equal(resAll.items[1].inList, true);
  assert.equal(resAll.items[0].count, 5);

  const resSearch = KirokuEngine.filterAndListCollections(
    ['Любимое аниме', 'На вечер'],
    ['На вечер'],
    'веч'
  );
  assert.equal(resSearch.items.length, 1);
  assert.equal(resSearch.items[0].name, 'На вечер');
  assert.equal(resSearch.canCreateNew, true);

  const resExact = KirokuEngine.filterAndListCollections(
    ['На вечер'],
    [],
    'на вечер'
  );
  assert.equal(resExact.items.length, 1);
  assert.equal(resExact.canCreateNew, false);
});

test('packCollectionChunks preserves new Отложено status cleanly', () => {
  const chunks = KirokuEngine.packCollectionChunks([
    { id: 777, title: 'Отложенное аниме', status: 'Отложено', category: 'Аниме' }
  ]);
  const unpacked = KirokuEngine.unpackCollectionChunks(chunks);
  assert.equal(unpacked.length, 1);
  assert.equal(unpacked[0].status, 'Отложено');
});

test('canWriteCollectionChunksToCloud blocks overwrite before initial cloud sync or when initial sync is blocked', () => {
  // New device / cleared browser: local user adds 1 item before initial cloud sync finishes -> MUST BLOCK
  assert.deepEqual(
    KirokuEngine.canWriteCollectionChunksToCloud({
      initialCloudSyncDone: false,
      initialCloudSyncBlocked: false,
      localCount: 1,
      knownCloudCount: 500
    }),
    { allowed: false, reason: 'initial_sync_pending' }
  );

  // Unknown cloud count before initial sync -> MUST BLOCK
  assert.deepEqual(
    KirokuEngine.canWriteCollectionChunksToCloud({
      initialCloudSyncDone: false,
      initialCloudSyncBlocked: false,
      localCount: 3,
      knownCloudCount: null
    }),
    { allowed: false, reason: 'initial_sync_pending' }
  );

  // Initial sync failed / blocked -> MUST BLOCK
  assert.deepEqual(
    KirokuEngine.canWriteCollectionChunksToCloud({
      initialCloudSyncDone: true,
      initialCloudSyncBlocked: true,
      localCount: 2,
      knownCloudCount: 500
    }),
    { allowed: false, reason: 'initial_sync_blocked' }
  );

  // Accidental empty overwrite when cloud has items and explicitEmptyAllowed is false -> MUST BLOCK
  assert.deepEqual(
    KirokuEngine.canWriteCollectionChunksToCloud({
      initialCloudSyncDone: true,
      initialCloudSyncBlocked: false,
      localCount: 0,
      knownCloudCount: 120,
      explicitEmptyAllowed: false
    }),
    { allowed: false, reason: 'empty_overwrite_blocked' }
  );

  // Explicit delete to 0 after initial sync -> ALLOWED
  assert.deepEqual(
    KirokuEngine.canWriteCollectionChunksToCloud({
      initialCloudSyncDone: true,
      initialCloudSyncBlocked: false,
      localCount: 0,
      knownCloudCount: 120,
      explicitEmptyAllowed: true
    }),
    { allowed: true, reason: 'ok' }
  );

  // Normal write after initial sync -> ALLOWED
  assert.deepEqual(
    KirokuEngine.canWriteCollectionChunksToCloud({
      initialCloudSyncDone: true,
      initialCloudSyncBlocked: false,
      localCount: 501,
      knownCloudCount: 500
    }),
    { allowed: true, reason: 'ok' }
  );

  // Explicit replaceAll force overwrite -> ALLOWED
  assert.deepEqual(
    KirokuEngine.canWriteCollectionChunksToCloud({
      initialCloudSyncDone: false,
      initialCloudSyncBlocked: true,
      localCount: 10,
      knownCloudCount: 500,
      forceAllowOverwrite: true
    }),
    { allowed: true, reason: 'force_overwrite' }
  );
});

test('splitChunksIntoBatches keeps every Firestore writeBatch within max chunk count and byte cap', () => {
  // 20 chunks of ~650KB each (~13MB total) must be split into batches <= 8 chunks and <= 5.5MB
  const bigPayload = 'x'.repeat(650000);
  const chunks = Array.from({ length: 20 }, (_, idx) => ({
    chunkIdx: idx,
    chunkTotal: 20,
    count: 250,
    payloadJson: bigPayload
  }));

  const batches = KirokuEngine.splitChunksIntoBatches(chunks, 8, 5500000);
  assert.ok(batches.length >= 3, `Expected at least 3 batches, got ${batches.length}`);
  let flattenedCount = 0;
  for (const batch of batches) {
    assert.ok(batch.length <= 8);
    const totalBytes = batch.reduce(
      (sum: number, c: { payloadJson: string }) => sum + KirokuEngine.utf8ByteLength(c.payloadJson) + 512,
      0
    );
    assert.ok(totalBytes <= 5500000, `Batch exceeded 5.5MB cap: ${totalBytes}`);
    flattenedCount += batch.length;
  }
  assert.equal(flattenedCount, 20);
});

test('pickFresherLocalItems chooses fresher timestamp over larger stale IndexedDB array', () => {
  // User deleted 2 items and closed tab before IDB finished writing: LS has 1 item (newer), IDB has 3 items (older)
  const resDeleteRace = KirokuEngine.pickFresherLocalItems({
    idbItems: [{ id: 1 }, { id: 2 }, { id: 3 }],
    idbUpdatedAt: 1000,
    lsItems: [{ id: 1 }],
    lsUpdatedAt: 2000,
    lsMetaCount: 1
  });
  assert.equal(resDeleteRace.source, 'ls');
  assert.equal(resDeleteRace.items.length, 1);

  // User deleted down to 0 items synchronously in LS before IDB finished
  const resDeleteAllRace = KirokuEngine.pickFresherLocalItems({
    idbItems: [{ id: 1 }],
    idbUpdatedAt: 1000,
    lsItems: [],
    lsUpdatedAt: 2500,
    lsMetaCount: 0
  });
  assert.equal(resDeleteAllRace.source, 'ls');
  assert.equal(resDeleteAllRace.items.length, 0);

  // Huge collection where LS quota failed and stayed stale while IDB wrote newer snapshot
  const resIdbFresher = KirokuEngine.pickFresherLocalItems({
    idbItems: [{ id: 1, title: 'Updated' }, { id: 2 }],
    idbUpdatedAt: 3000,
    lsItems: [{ id: 1, title: 'Old' }],
    lsUpdatedAt: 1500,
    lsMetaCount: 1
  });
  assert.equal(resIdbFresher.source, 'idb');
  assert.equal(resIdbFresher.items.length, 2);

  // Same timestamp -> prefer IDB (untruncated copy)
  const resEqualTs = KirokuEngine.pickFresherLocalItems({
    idbItems: [{ id: 1, description: 'Full description' }],
    idbUpdatedAt: 4000,
    lsItems: [{ id: 1, description: 'Truncated' }],
    lsUpdatedAt: 4000,
    lsMetaCount: 1
  });
  assert.equal(resEqualTs.source, 'idb');
  assert.equal(resEqualTs.items[0].description, 'Full description');

  // Corrupted/evicted LS (empty array when meta expected >0) -> fallback to IDB
  const resEvictedLs = KirokuEngine.pickFresherLocalItems({
    idbItems: [{ id: 1 }, { id: 2 }],
    idbUpdatedAt: 1000,
    lsItems: [],
    lsUpdatedAt: 2000,
    lsMetaCount: 2
  });
  assert.equal(resEvictedLs.source, 'idb');
  assert.equal(resEvictedLs.items.length, 2);
});

test('filterUnpackedItemsByDeletes removes offline-deleted and recently-deleted items by id, _docId, or uid_id', () => {
  const unpacked = [
    { id: 101, title: 'Keep Me' },
    { id: 102, title: 'Deleted By Prefixed DocId' },
    { id: 103, title: 'Deleted By Raw Id' },
    { id: 104, _docId: 'legacy_104', title: 'Deleted By Legacy DocId' },
    { id: 105, title: 'Recently Deleted' }
  ];
  const filtered = KirokuEngine.filterUnpackedItemsByDeletes(
    unpacked,
    ['uid1_102', '103', 'legacy_104'],
    new Set(['105']),
    'uid1'
  );
  assert.deepEqual(
    filtered.map((x: { id: number }) => x.id),
    [101]
  );
});

test('splitOperationsIntoBatches splits large flush queues into batches of max 350', () => {
  const ops = Array.from({ length: 800 }, (_, i) => i + 1);
  const batches = KirokuEngine.splitOperationsIntoBatches(ops, 350);
  assert.equal(batches.length, 3);
  assert.equal(batches[0].length, 350);
  assert.equal(batches[1].length, 350);
  assert.equal(batches[2].length, 100);
});

test('shouldClearDirtyAfterCommit clears dirty only if updatedAt was not bumped during in-flight commit', () => {
  assert.equal(KirokuEngine.shouldClearDirtyAfterCommit(1700000001000, 1700000001000), true);
  assert.equal(KirokuEngine.shouldClearDirtyAfterCommit(1700000002500, 1700000001000), false);
  assert.equal(KirokuEngine.shouldClearDirtyAfterCommit(0, 0), true);
});

test('shouldBlockLegacyEmptyInitialSync blocks initial sync completion on empty legacy cache/offline snapshot', () => {
  // New device on legacy schema, 0 items returned from Firestore cache -> MUST BLOCK
  assert.equal(
    KirokuEngine.shouldBlockLegacyEmptyInitialSync({
      colStorageV2: false,
      loadedCount: 0,
      fromCache: true,
      isOnline: true
    }),
    true
  );
  // Offline with 0 items on legacy schema -> MUST BLOCK
  assert.equal(
    KirokuEngine.shouldBlockLegacyEmptyInitialSync({
      colStorageV2: false,
      loadedCount: 0,
      fromCache: false,
      isOnline: false
    }),
    true
  );
  // Online server response with 0 items -> genuinely new empty account, DO NOT BLOCK
  assert.equal(
    KirokuEngine.shouldBlockLegacyEmptyInitialSync({
      colStorageV2: false,
      loadedCount: 0,
      fromCache: false,
      isOnline: true
    }),
    false
  );
  // Legacy schema with >0 loaded items -> DO NOT BLOCK
  assert.equal(
    KirokuEngine.shouldBlockLegacyEmptyInitialSync({
      colStorageV2: false,
      loadedCount: 42,
      fromCache: true,
      isOnline: true
    }),
    false
  );
  // Already migrated V2 chunk storage -> DO NOT BLOCK
  assert.equal(
    KirokuEngine.shouldBlockLegacyEmptyInitialSync({
      colStorageV2: true,
      loadedCount: 0,
      fromCache: true,
      isOnline: true
    }),
    false
  );
});

test('areCategoriesCompatibleForExternalId allows Manga/Ranobe cross-matching while separating Anime from Manga', () => {
  assert.equal(KirokuEngine.areCategoriesCompatibleForExternalId('Манга', 'Ранобэ'), true);
  assert.equal(KirokuEngine.areCategoriesCompatibleForExternalId('Ранобэ', 'Манга'), true);
  assert.equal(KirokuEngine.areCategoriesCompatibleForExternalId('Аниме', 'Манга'), false);
  assert.equal(KirokuEngine.areCategoriesCompatibleForExternalId('Аниме', 'Ранобэ'), false);
  assert.equal(KirokuEngine.areCategoriesCompatibleForExternalId('Мультфильм', 'Фильм'), true);
  assert.equal(KirokuEngine.areCategoriesCompatibleForExternalId('Аниме', 'Аниме'), true);
});

test('areSeasonMarkersCompatible strictly separates distinct seasons and empty fmt (TV) vs non-empty fmt (movie/ova/ona/special)', () => {
  assert.equal(KirokuEngine.areSeasonMarkersCompatible('', ''), true);
  assert.equal(KirokuEngine.areSeasonMarkersCompatible('s2', 's2'), true);
  assert.equal(KirokuEngine.areSeasonMarkersCompatible('', 's2'), false);
  assert.equal(KirokuEngine.areSeasonMarkersCompatible('s2', 's3'), false);
  assert.equal(KirokuEngine.areSeasonMarkersCompatible('', 'ova'), false);
  assert.equal(KirokuEngine.areSeasonMarkersCompatible('', 'фильм'), false);
  assert.equal(KirokuEngine.areSeasonMarkersCompatible('', 'ona'), true);
  assert.equal(KirokuEngine.areSeasonMarkersCompatible('', 'спешл'), false);
  assert.equal(KirokuEngine.areSeasonMarkersCompatible('фильм', 'фильм'), true);
  assert.equal(KirokuEngine.areSeasonMarkersCompatible('ova', 'ova'), true);
  assert.equal(KirokuEngine.areSeasonMarkersCompatible('ova', 'фильм'), false);
  assert.equal(KirokuEngine.areSeasonMarkersCompatible('s2_p2', 's2_p3'), false);
  assert.equal(KirokuEngine.areSeasonMarkersCompatible('s2', 's2_p2'), true);
});

test('inferNormalizedFormat and areFormatsAndEpisodesCompatible prevent TV series from merging with Movies/OVA/Specials', () => {
  assert.equal(KirokuEngine.inferNormalizedFormat({ title: 'Kimetsu no Yaiba Gekijouban: Mugen Ressha-hen' }), 'MOVIE');
  assert.equal(KirokuEngine.inferNormalizedFormat({ title: 'Атака титанов: Полнометражный фильм' }), 'MOVIE');
  assert.equal(KirokuEngine.inferNormalizedFormat({ title: 'Re:Zero Theatrical Edition' }), 'MOVIE');
  assert.equal(KirokuEngine.inferNormalizedFormat({ title: 'Блич: Спецвыпуск' }), 'SPECIAL');
  assert.equal(KirokuEngine.inferNormalizedFormat({ title: 'One Piece TV Special' }), 'SPECIAL');
  assert.equal(KirokuEngine.inferNormalizedFormat({ title: 'Naruto Recap' }), 'SPECIAL');
  assert.equal(KirokuEngine.inferNormalizedFormat({ type: 'OVA' }), 'OVA');
  assert.equal(KirokuEngine.inferNormalizedFormat({ format: 'TV' }), 'TV');

  // MOVIE/OVA/SPECIAL vs TV/TV_SHORT/ONA -> incompatible
  assert.equal(KirokuEngine.areFormatsAndEpisodesCompatible({ category: 'Аниме', format: 'MOVIE' }, { category: 'Аниме', format: 'TV' }), false);
  assert.equal(KirokuEngine.areFormatsAndEpisodesCompatible({ category: 'Аниме', format: 'OVA' }, { category: 'Аниме', format: 'TV' }), false);
  assert.equal(KirokuEngine.areFormatsAndEpisodesCompatible({ category: 'Аниме', format: 'SPECIAL' }, { category: 'Аниме', format: 'ONA' }), false);
  assert.equal(KirokuEngine.areFormatsAndEpisodesCompatible({ category: 'Аниме', title: 'Берсерк Gekijouban' }, { category: 'Аниме', format: 'TV', eps: 25 }), false);
  assert.equal(KirokuEngine.areFormatsAndEpisodesCompatible({ category: 'Аниме', format: 'MOVIE' }, { category: 'Аниме', format: 'OVA' }), false);

  // Critical episode count mismatch: 1-2 eps vs >= 6 eps -> incompatible
  assert.equal(KirokuEngine.areFormatsAndEpisodesCompatible({ category: 'Аниме', eps: 1 }, { category: 'Аниме', eps: 12 }), false);
  assert.equal(KirokuEngine.areFormatsAndEpisodesCompatible({ category: 'Аниме', eps: 2 }, { category: 'Аниме', eps: 24 }), false);
  assert.equal(KirokuEngine.areFormatsAndEpisodesCompatible({ category: 'Аниме', format: 'MOVIE', eps: 1 }, { category: 'Аниме', eps: 12 }), false);

  // Compatible cases
  assert.equal(KirokuEngine.areFormatsAndEpisodesCompatible({ category: 'Аниме', format: 'TV', eps: 12 }, { category: 'Аниме', format: 'TV', eps: 12 }), true);
  assert.equal(KirokuEngine.areFormatsAndEpisodesCompatible({ category: 'Аниме', format: 'MOVIE', eps: 1 }, { category: 'Аниме', format: 'MOVIE', eps: 1 }), true);
  assert.equal(KirokuEngine.areFormatsAndEpisodesCompatible({ category: 'Манга', eps: 1 }, { category: 'Манга', eps: 120 }), true);
});

test('computeCategoryStatusCounts filters status tab counts strictly by selected category and subkind', () => {
  const sample = [
    { id: 1, title: 'Anime 1', category: 'Аниме', status: 'Смотрю/Читаю', fav: true, format: 'TV' },
    { id: 2, title: 'Anime 2', category: 'Аниме', status: 'Пересматриваю', format: 'MOVIE' },
    { id: 3, title: 'Anime 3', category: 'Аниме', status: 'В планах', needsReview: true, format: 'TV' },
    { id: 4, title: 'Manga 1', category: 'Манга', status: 'Просмотрено/Прочитано', country: 'JP' },
    { id: 5, title: 'Manhwa 1', category: 'Манга', status: 'Отложено', country: 'KR', fav: true },
    { id: 6, title: 'Movie 1', category: 'Фильм', status: 'Просмотрено/Прочитано' },
    { id: 7, title: 'Series 1', category: 'Сериал', status: 'Брошено' },
    { id: 8, title: 'Archived Movie', category: 'Фильм', status: 'В планах', archived: true }
  ];
  const getMangaSubKind = (it: { country?: string }) => (it.country === 'KR' ? 'Манхва' : 'Манга');
  const getAnimeSubKind = (it: { format?: string }) => (it.format === 'MOVIE' ? 'Фильм' : 'Сериал');

  const visibleSample = sample.filter(i => !i.archived);

  // Категория «Всё» считает всю неархивную коллекцию (7 записей)
  const allRes = KirokuEngine.computeCategoryStatusCounts(visibleSample, {
    cat: 'Всё',
    getMangaSubKind,
    getAnimeSubKind
  });
  assert.equal(allRes.counts['Все'], 7);
  assert.equal(allRes.counts['Смотрю/Читаю'], 2);
  assert.equal(allRes.counts['В планах'], 1);
  assert.equal(allRes.counts['Просмотрено/Прочитано'], 2);
  assert.equal(allRes.counts['Отложено'], 1);
  assert.equal(allRes.counts['Брошено'], 1);
  assert.equal(allRes.counts['Любимое'], 2);
  assert.equal(allRes.reviewCount, 1);

  // Категория «Ранобэ» (0 тайтлов) -> все счётчики должны быть 0!
  const ranobeRes = KirokuEngine.computeCategoryStatusCounts(visibleSample, {
    cat: 'Ранобэ',
    getMangaSubKind,
    getAnimeSubKind
  });
  assert.deepEqual(ranobeRes.counts, {
    'Все': 0,
    'Смотрю/Читаю': 0,
    'В планах': 0,
    'Просмотрено/Прочитано': 0,
    'Отложено': 0,
    'Брошено': 0,
    'Любимое': 0
  });
  assert.equal(ranobeRes.reviewCount, 0);

  // Категория «Кино и сериалы» + подтип «Фильм» (1 неархивный фильм)
  const kinoAll = KirokuEngine.computeCategoryStatusCounts(visibleSample, {
    cat: 'Кино и сериалы',
    videoSubKind: 'Все',
    getMangaSubKind,
    getAnimeSubKind
  });
  assert.equal(kinoAll.counts['Все'], 2);
  assert.equal(kinoAll.counts['Просмотрено/Прочитано'], 1);
  assert.equal(kinoAll.counts['Брошено'], 1);

  const kinoMoviesOnly = KirokuEngine.computeCategoryStatusCounts(visibleSample, {
    cat: 'Кино и сериалы',
    videoSubKind: 'Фильм',
    getMangaSubKind,
    getAnimeSubKind
  });
  assert.equal(kinoMoviesOnly.counts['Все'], 1);
  assert.equal(kinoMoviesOnly.counts['Просмотрено/Прочитано'], 1);
  assert.equal(kinoMoviesOnly.counts['Брошено'], 0);

  // Подтип Манги: только «Манхва»
  const manhwaOnly = KirokuEngine.computeCategoryStatusCounts(visibleSample, {
    cat: 'Манга',
    kind: 'Манхва',
    getMangaSubKind,
    getAnimeSubKind
  });
  assert.equal(manhwaOnly.counts['Все'], 1);
  assert.equal(manhwaOnly.counts['Отложено'], 1);
  assert.equal(manhwaOnly.counts['Любимое'], 1);
  assert.equal(manhwaOnly.counts['Просмотрено/Прочитано'], 0);

  // Подтип Аниме: только «Фильм»
  const animeMovieOnly = KirokuEngine.computeCategoryStatusCounts(visibleSample, {
    cat: 'Аниме',
    animeSubKind: 'Фильм',
    getMangaSubKind,
    getAnimeSubKind
  });
  assert.equal(animeMovieOnly.counts['Все'], 1);
  assert.equal(animeMovieOnly.counts['Смотрю/Читаю'], 1);
  assert.equal(animeMovieOnly.reviewCount, 0);
});

test('validateLoadedChunks detects incomplete or missing cloud chunks so partial reads never truncate collection', () => {
  const fullChunks = [
    { chunkIdx: 0, chunkTotal: 3, payloadJson: '[{"id":1}]' },
    { chunkIdx: 1, chunkTotal: 3, payloadJson: '[{"id":2}]' },
    { chunkIdx: 2, chunkTotal: 3, payloadJson: '[{"id":3}]' }
  ];
  assert.deepEqual(KirokuEngine.validateLoadedChunks(fullChunks, 3), {
    valid: true,
    missingIndices: [],
    corruptedIndices: [],
    revMismatch: false,
    expectedCount: 3,
    loadedCount: 3
  });

  // Missing chunk #1 -> invalid
  const missingMiddle = [fullChunks[0], fullChunks[2]];
  const resMissing = KirokuEngine.validateLoadedChunks(missingMiddle, 3);
  assert.equal(resMissing.valid, false);
  assert.deepEqual(resMissing.missingIndices, [1]);

  // Expected 0 chunks -> valid empty
  assert.equal(KirokuEngine.validateLoadedChunks([], 0).valid, true);

  // Declared chunkTotal higher than expectedCount -> still detects missing tail chunk
  const resMismatchTotal = KirokuEngine.validateLoadedChunks([fullChunks[0], fullChunks[1]], 2);
  assert.equal(resMismatchTotal.valid, false);
  assert.deepEqual(resMismatchTotal.missingIndices, [2]);

  // Corrupted chunk without payloadJson/items -> invalid
  const corrupted = [
    { chunkIdx: 0, chunkTotal: 2, payloadJson: '[{"id":1}]' },
    { chunkIdx: 1, chunkTotal: 2 }
  ];
  assert.equal(KirokuEngine.validateLoadedChunks(corrupted, 2).valid, false);
});

test('getGridSizeMobileMeta provides readable PC-style labels without breaking grid columns', () => {
  const sm = KirokuEngine.getGridSizeMobileMeta(150);
  const md = KirokuEngine.getGridSizeMobileMeta(190);
  const lg = KirokuEngine.getGridSizeMobileMeta(240);
  assert.equal(sm.cols, 3);
  assert.equal(sm.label, 'Мелкие');
  assert.equal(md.cols, 2);
  assert.equal(md.label, 'Средние');
  assert.equal(lg.cols, 1);
  assert.equal(lg.label, 'Крупные');
});

test('resolveSwipeNextMainTab switches between catalog, collection, and profile only on clear horizontal swipes', () => {
  assert.deepEqual(KirokuEngine.resolveSwipeNextMainTab('catalog', -90, 10, 220), {
    shouldSwitch: true,
    nextTab: 'collection',
    direction: 1
  });
  assert.deepEqual(KirokuEngine.resolveSwipeNextMainTab('collection', -90, 12, 240), {
    shouldSwitch: true,
    nextTab: 'profile',
    direction: 1
  });
  assert.deepEqual(KirokuEngine.resolveSwipeNextMainTab('profile', 90, 15, 240), {
    shouldSwitch: true,
    nextTab: 'collection',
    direction: -1
  });
  // Cannot swipe past edges
  assert.equal(KirokuEngine.resolveSwipeNextMainTab('catalog', 120, 5, 200).shouldSwitch, false);
  assert.equal(KirokuEngine.resolveSwipeNextMainTab('profile', -120, 5, 200).shouldSwitch, false);
  // Reject vertical scroll, diagonal gesture, short tap, or slow drag
  assert.equal(KirokuEngine.resolveSwipeNextMainTab('catalog', -80, 75, 200).shouldSwitch, false);
  assert.equal(KirokuEngine.resolveSwipeNextMainTab('catalog', -35, 2, 150).shouldSwitch, false);
  assert.equal(KirokuEngine.resolveSwipeNextMainTab('catalog', -100, 5, 900).shouldSwitch, false);
});

test('areCatalogHistorySnapshotsEquivalent detects matching filters regardless of tag order', () => {
  const a = {
    g: 'Аниме',
    q: 'Берсерк',
    tags: [['g:Action', 1], ['g:Drama', 1]],
    mode: 'top',
    ongOnly: false
  };
  const b = {
    g: 'Аниме',
    q: 'Берсерк',
    tags: [['g:Drama', 1], ['g:Action', 1]],
    mode: 'top',
    ongOnly: false
  };
  const c = { ...b, mode: 'actual' };
  assert.equal(KirokuEngine.areCatalogHistorySnapshotsEquivalent(a, b), true);
  assert.equal(KirokuEngine.areCatalogHistorySnapshotsEquivalent(a, c), false);
});

test('parseCharacterExtendedInfo lifts metadata facts and masks AniList/Shikimori spoilers safely', () => {
  const parsed = KirokuEngine.parseCharacterExtendedInfo({
    gender: 'Male',
    bloodType: 'O',
    dateOfBirth: { year: 2000, month: 7, day: 7 },
    description: 'Height: 160 cm\nAge: 14\n<b>Киллуа</b> — наследник семьи ~!Золдик и близкий друг Гона!~.\n[spoiler=Арка муравьёв]Он удалил иглу Иллуми.[/spoiler]'
  });
  assert.equal(parsed.birthday, '7 июля 2000');
  assert.equal(parsed.height, '160 см');
  assert.equal(parsed.age, '14');
  assert.equal(parsed.gender, 'Мужской');
  assert.equal(parsed.bloodType, 'O');
  assert.equal(parsed.hasSpoilers, true);
  assert.equal(parsed.segments.some((s: { isSpoiler: boolean }) => s.isSpoiler), true);
  assert.equal(parsed.plainTextNoSpoiler.includes('Золдик'), false);
  assert.equal(parsed.plainTextNoSpoiler.includes('иглу'), false);
  assert.equal(parsed.plainTextNoSpoiler.includes('<b>'), false);
});

test('resolveFranchiseScopeInfo classifies дилогия, трилогия, франшиза and honors explicit overrides', () => {
  assert.deepEqual(KirokuEngine.resolveFranchiseScopeInfo(2), { kind: 'duology', label: 'Дилогия', count: 2 });
  assert.deepEqual(KirokuEngine.resolveFranchiseScopeInfo(3), { kind: 'trilogy', label: 'Трилогия', count: 3 });
  assert.deepEqual(KirokuEngine.resolveFranchiseScopeInfo(6), { kind: 'franchise', label: 'Франшиза', count: 6 });
  assert.deepEqual(KirokuEngine.resolveFranchiseScopeInfo(6, 'trilogy'), { kind: 'trilogy', label: 'Трилогия', count: 6 });
  assert.deepEqual(KirokuEngine.resolveFranchiseScopeInfo(3, 'franchise'), { kind: 'franchise', label: 'Франшиза', count: 3 });
});

test('sanitizeProfilePayloadForFirestoreLimit strips oversized base64 cover and avatar when exceeding limit', () => {
  const bigDataUrl = 'data:image/png;base64,' + 'A'.repeat(20000);
  const payload = {
    name: 'Tester',
    cover: bigDataUrl,
    avatar: bigDataUrl
  };
  const safe = KirokuEngine.sanitizeProfilePayloadForFirestoreLimit(payload, 12000);
  assert.equal(safe.strippedCover, true);
  assert.equal(safe.strippedAvatar, true);
  assert.equal(safe.payload.cover, undefined);
  assert.equal(safe.payload.avatar, undefined);
  assert.equal(safe.payload.name, 'Tester');
});

test('groupItemsByFranchise isolates unrelated Судьба/Fate titles, separates anime from read/screen, and groups Fate entries via franchiseKey/relatedIds', () => {
  const dataset = [
    { id: 1, title: 'Судьба', titleEn: 'Sudba', year: '1977', category: 'Фильм', tmdb: 'movie/90001' },
    { id: 2, title: 'Судьба: Сага Винкс', titleEn: 'Fate: The Winx Saga', year: '2021', category: 'Сериал', tmdb: 'tv/90002' },
    { id: 3, title: 'Судьба', titleEn: 'Unmei', year: '2020', category: 'Аниме', shikiId: 49684, mal: 49684 },
    { id: 4, title: 'Судьба: Аркадия', titleEn: 'Unmei no Arcadia', year: '2022', category: 'Аниме', franchiseKey: 'shiki:unmei_arcadia', shikiId: 54360, mal: 54360 },
    { id: 5, title: 'Судьба: Ночь схватки', titleEn: 'Fate/stay night', year: '2006', category: 'Аниме', franchiseKey: 'shiki:fate', shikiId: 356, mal: 356 },
    { id: 6, title: 'Судьба/Начало', titleEn: 'Fate/Zero', year: '2011', category: 'Аниме', franchiseKey: 'shiki:fate', shikiId: 10087, mal: 10087 },
    { id: 7, title: 'Сегодняшнее меню для семьи Эмии', titleEn: 'Emiya-san Chi no Kyou no Gohan', year: '2018', category: 'Аниме', relatedIds: ['mal:10087'], shikiId: 37033, mal: 37033 },
    { id: 8, title: 'Судьба/Странная подделка', titleEn: 'Fate/strange Fake', year: '2023', category: 'Манга', franchiseKey: 'shiki:fate', shikiId: 9008, mal: 9008 }
  ];

  const res = KirokuEngine.groupItemsByFranchise(dataset);
  const fateAnimeGroup = res.groups.find((g: { items: Array<{ id: number }> }) => g.items.some(it => it.id === 5));
  assert.ok(fateAnimeGroup, 'Expected Fate anime group');
  assert.deepEqual(
    fateAnimeGroup.items.map((x: { id: number }) => x.id).sort((a: number, b: number) => a - b),
    [5, 6, 7]
  );

  // 1977 movie, Winx Saga, Unmei, Unmei Arcadia, and Fate manga must stay separate singletons
  for (const isolatedId of [1, 2, 3, 4, 8]) {
    const grp = res.groups.find((g: { items: Array<{ id: number }> }) => g.items.some(it => it.id === isolatedId));
    assert.ok(grp, `Expected group for item ${isolatedId}`);
    assert.equal(grp.items.length, 1, `Item ${isolatedId} should not merge into another franchise`);
  }
});

test('Франшиза завершается только после всех частей из коллекции, одиночный фильм не считается', () => {
  const done = 'Просмотрено/Прочитано';
  const parts = [
    { id: 1, title: 'Океан', tmdb: 'movie/11', tmdbCollectionId: '23', category: 'Фильм', status: done },
    { id: 2, title: 'Лагуна', tmdb: 'movie/22', tmdbCollectionId: '23', category: 'Фильм', status: 'В планах' },
    { id: 3, title: 'Пальма', tmdb: 'movie/33', category: 'Фильм', status: done }
  ];
  const mixed = KirokuEngine.computeFranchiseStats(parts);
  assert.equal(mixed.totalFranchises, 1);
  assert.equal(mixed.completedFranchises, 0);
  assert.equal(mixed.plannedFranchises, 1);
  assert.equal(mixed.completedItems, 2);
  assert.equal(KirokuEngine.computeFranchiseStats(parts.slice(0, 1)).totalFranchises, 0);
  parts[1].status = 'Пересматриваю';
  const completed = KirokuEngine.computeFranchiseStats(parts);
  assert.equal(completed.completedItems, 3);
  assert.equal(completed.completedFranchises, 1);
  assert.equal(completed.watchingFranchises, 1);
  assert.equal(completed.plannedFranchises, 0);
  assert.equal(KirokuEngine.groupItemsByFranchise(parts).groups[0].completedCount, 2);
});

test('Время просмотра включает текущие серии, а длительность списка учитывает каждую работу один раз', () => {
  const series = { category: 'Сериал', eps: 12, dur: 40, status: 'Смотрю/Читаю', watchedEps: 3 };
  const film = { category: 'Фильм', status: 'В планах', dur: 100 };
  const stats = KirokuEngine.computeMediaStats([series, film]);
  assert.equal(stats.watchedMinutes, 120);
  assert.equal(stats.episodes, 3);
  assert.equal(stats.lengthMinutes, 580);
  assert.equal(stats.missingWatchTime, 0);
  const rewatch = { ...series, status: 'Пересматриваю', rewatchCount: 1 };
  const active = KirokuEngine.computeMediaStats([rewatch]);
  assert.equal(active.episodes, 27);
  assert.equal(active.watchedMinutes, 27 * 40);
  assert.equal(active.rewatchMinutes, 15 * 40);
  assert.equal(active.lengthMinutes, 480);
  const done = 'Просмотрено/Прочитано';
  const finished = KirokuEngine.computeMediaStats([
    { ...rewatch, status: done, watchedEps: 12 },
    { ...film, category: 'Аниме', format: 'MOVIE', status: done }
  ]);
  assert.equal(finished.episodes, 24);
  assert.equal(finished.watchedMinutes, 24 * 40 + 100);
  assert.equal(finished.rewatchMinutes, 480);
});

test('Статистика не придумывает серии и минуты при неполных данных, книги не добавляют видео', () => {
  const done = 'Просмотрено/Прочитано';
  const stats = KirokuEngine.computeMediaStats([
    { category: 'Сериал', status: done },
    { category: 'Сериал', status: 'Отложено', dur: 30, watchedEps: 3 },
    { category: 'Аниме', status: 'Смотрю/Читаю', eps: 10, watchedEps: 5 },
    { category: 'Фильм', status: 'В планах' },
    { category: 'Ранобэ', status: 'Смотрю/Читаю', watchedEps: 4, dur: 99, eps: 30, vols: 3 },
    { category: 'Манга', status: done, watchedEps: 10, eps: 10, vols: 2, dur: 5 }
  ]);
  assert.equal(stats.episodes, 8);
  assert.equal(stats.chapters, 14);
  assert.equal(stats.volumes, 2);
  assert.equal(stats.watchedMinutes, 90);
  assert.equal(stats.lengthMinutes, 0);
  assert.equal(stats.missingLength, 4);
  assert.equal(stats.missingWatchTime, 2);
});

test('computeCategoryStatusCounts counts only favorited titles in Любимое across categories', () => {
  const sampleItems = [
    { id: 1, title: 'Властелин колец: Братство Кольца', category: 'Фильм', status: 'Просмотрено/Прочитано', fav: true },
    { id: 2, title: 'Стальной алхимик', category: 'Аниме', status: 'Просмотрено/Прочитано', fav: true },
    { id: 3, title: 'Хоббит: Нежданное путешествие', category: 'Фильм', status: 'В планах', fav: false }
  ];
  const countsAll = KirokuEngine.computeCategoryStatusCounts(sampleItems, { cat: 'Всё' });
  assert.equal(countsAll.counts['Любимое'], 2);
  assert.equal(countsAll.favTitlesCount, 2);
  assert.equal(countsAll.counts['Все'], 3);

  const countsAnime = KirokuEngine.computeCategoryStatusCounts(sampleItems, { cat: 'Аниме' });
  assert.equal(countsAnime.counts['Любимое'], 1);
  assert.equal(countsAnime.counts['Все'], 1);
});

test('compareCollectionItems keeps most recently updated/actioned titles at top while honoring pins', () => {
  const older = { id: 1, title: 'Старый тайтл', addedAt: 1000, updatedAt: 1000, lastActionAt: 1000 };
  const editedLater = { id: 2, title: 'Обновлённый тайтл', addedAt: 500, updatedAt: 5000, lastActionAt: 5000 };
  const pinned = { id: 3, title: 'Закреплённый', addedAt: 100, updatedAt: 100, lastActionAt: 100, pin: true };
  const sorted = [older, editedLater, pinned].sort((a, b) => KirokuEngine.compareCollectionItems(a, b, 'dateDesc'));
  assert.deepEqual(sorted.map(x => x.id), [3, 2, 1]);
});

test('Алфавит и обе оценки меняют направление, сохраняя закрепления и пустые оценки в конце группы', () => {
  const rows = [
    {id:1, title:'Яблоко', rating:8, extRating:6.5},
    {id:2, title:'Абрикос', rating:4, extRating:9},
    {id:3, title:'Вишня', rating:0, extRating:''},
    {id:4, title:'Банан', pin:true}
  ];
  for (const [mode, ids] of Object.entries({
    titleAsc:[4,2,3,1], titleDesc:[4,1,3,2],
    ratingAsc:[4,2,1,3], ratingDesc:[4,1,2,3],
    extAsc:[4,1,2,3], extDesc:[4,2,1,3]
  })) {
    assert.equal(KirokuEngine.buildCollectionHistorySnapshot({sort:mode}).sort, mode);
    assert.deepEqual([...rows].sort((a,b)=>KirokuEngine.compareCollectionItems(a,b,mode)).map(i=>i.id),ids);
  }
});

test('Даты коллекции не зависят от правок. Записи без известной даты остаются в конце', () => {
  const rows = [
    {id:1, title:'Море', addedAt:1600000000000, completedAt:1650000000000},
    {id:2, title:'Лес', addedAt:1610000000000, completedAt:1640000000000},
    {id:3, title:'Горы', updatedAt:1750000000000},
    {id:1620000000000001, title:'Город', lastActionAt:1760000000000}
  ];
  const order = (mode:string) => [...rows].sort((a,b) => KirokuEngine.compareCollectionItems(a,b,mode)).map(i=>i.id);
  const old = JSON.stringify(rows);
  assert.deepEqual(order('addedDesc'), [rows[3].id,2,1,3]);
  assert.deepEqual(order('addedAsc'), [1,2,rows[3].id,3]);
  assert.deepEqual(order('completedDesc').slice(0,2), [1,2]);
  assert.deepEqual(order('completedAsc').slice(0,2), [2,1]);
  assert.equal(order('dateDesc')[0], rows[3].id);
  assert.equal(JSON.stringify(rows), old);
});

test('Дата повтора не затирает первое завершение, отмена восстанавливает прежний порядок франшиз', () => {
  const part = { id:1, title:'Гроза', category:'Сериал', franchiseKey:'storm', year:2020,
    eps:12, watchedEps:11, status:'Пересматриваю', completedAt:1600000000000, addedAt:1590000000000 };
  const sibling = { ...part, id:2, title:'Молния', year:2022, completedAt:1620000000000, addedAt:1610000000000 };
  const group = () => KirokuEngine.groupItemsByFranchise([part,sibling]).groups[0];
  const before = { ...part };
  const change = KirokuEngine.completeItemFromProgress(part,1700000000000);
  assert.equal(part.completedAt,before.completedAt);
  assert.equal(group().completedAt,1700000000000);
  assert.equal(group().addedAt,1610000000000);
  KirokuEngine.restoreItemProgressSnapshot(part,change.snapshot);
  assert.deepEqual(part,before);
  assert.equal(group().completedAt,1620000000000);
});

test('deduplicateFranchiseParts merges Shikimori and AniList duplicates sharing mal id cleanly', () => {
  const parts = [
    { id: 101, title: 'Тетрадь смерти: Переписывание', year: '2007', category: 'Аниме', mal: 2994, shikiId: '2994', status: 'Просмотрено/Прочитано', rating: '9', poster: 'https://shiki.example/1.jpg' },
    { id: 102, title: 'Death Note: Relight', year: '2007', category: 'Аниме', mal: 2994, aniId: 2994, status: 'В планах', extRating: '7.8', poster: 'https://ani.example/1.jpg' }
  ];
  const deduped = KirokuEngine.deduplicateFranchiseParts(parts);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].mal, 2994);
});

test('pruneRuCacheEntries excludes only d_ description keys while preserving other d-prefixed keys', () => {
  const pruned = KirokuEngine.pruneRuCacheEntries({
    d_550: 'Длинное описание фильма',
    death_note: 'Тетрадь смерти',
    demon_slayer: 'Клинок, рассекающий демонов',
    naruto: 'Наруто'
  });
  assert.equal(pruned.d_550, undefined);
  assert.equal(pruned.death_note, 'Тетрадь смерти');
  assert.equal(pruned.demon_slayer, 'Клинок, рассекающий демонов');
  assert.equal(pruned.naruto, 'Наруто');
});

test('serializeTitlePageSnapshot preserves both string and numeric TMDB IDs across reload', () => {
  const movieSnap = JSON.parse(KirokuEngine.serializeTitlePageSnapshot({
    title: 'Бойцовский клуб',
    category: 'Фильм',
    tmdb: 'movie/550'
  }));
  assert.equal(movieSnap.tmdb, 'movie/550');

  const tvSnap = JSON.parse(KirokuEngine.serializeTitlePageSnapshot({
    title: 'Игра престолов',
    category: 'Сериал',
    tmdb: 'tv/1399'
  }));
  assert.equal(tvSnap.tmdb, 'tv/1399');

  const numSnap = JSON.parse(KirokuEngine.serializeTitlePageSnapshot({
    title: 'Начало',
    category: 'Фильм',
    tmdb: 27205
  }));
  assert.equal(numSnap.tmdb, 27205);
});

test('normTitleStr and extractSeasonPartMarker normalize titles and separate seasons, parts, and movies', () => {
  assert.equal(KirokuEngine.normTitleStr('«Ёжик в тумане» (1975)'), 'ежик в тумане');
  assert.equal(KirokuEngine.normTitleStr('Атака титанов (ТВ-1)'), 'атака титанов');
  assert.equal(KirokuEngine.extractSeasonPartMarker('Атака титанов 2 сезон'), 's2');
  assert.equal(KirokuEngine.extractSeasonPartMarker('Атака титанов 3 сезон — Часть 2'), 's3_p2');
  assert.equal(KirokuEngine.extractSeasonPartMarker('Магическая битва: Фильм 0'), 'фильм0');
  assert.equal(KirokuEngine.extractSeasonPartMarker('Наруто OVA 3'), 's3_ova3');
  assert.equal(KirokuEngine.extractSeasonPartMarker('Охотник х Охотник'), '');
});

test('mergeDirtyItemWithRemote and mergeCloudListWithDirtyLocal preserve newer edits and non-empty offline fields', () => {
  const localNewer = { id: 1, title: 'Берсерк', status: 'Просмотрено/Прочитано', updatedAt: 5000, dirty: true };
  const remoteOlder = { id: 1, title: 'Берсерк', status: 'Смотрю/Читаю', poster: 'https://img.example/berserk.jpg', mal: 33, updatedAt: 2000 };
  const r1 = KirokuEngine.mergeDirtyItemWithRemote(localNewer, remoteOlder);
  assert.equal(r1.winner, 'local');
  assert.equal(r1.needsPush, true);
  assert.equal(r1.item.status, 'Просмотрено/Прочитано');
  assert.equal(r1.item.poster, 'https://img.example/berserk.jpg');
  assert.equal(r1.item.mal, 33);

  const localOfflineNote = { id: 2, title: 'Наруто', status: 'В планах', note: 'Смотреть в оригинале', myNote: 'Личная заметка', rating: 9, lists: ['Любимые сёнэны'], updatedAt: 1000, dirty: true };
  const remoteNewer = { id: 2, title: 'Наруто', status: 'Смотрю/Читаю', updatedAt: 4000 };
  const r2 = KirokuEngine.mergeDirtyItemWithRemote(localOfflineNote, remoteNewer);
  assert.equal(r2.winner, 'merged');
  assert.equal(r2.needsPush, true);
  assert.equal(r2.item.status, 'Смотрю/Читаю');
  assert.equal(r2.item.note, 'Смотреть в оригинале');
  assert.equal(r2.item.myNote, 'Личная заметка');
  assert.equal(r2.item.rating, 9);
  assert.deepEqual(r2.item.lists, ['Любимые сёнэны']);

  const mergedList = KirokuEngine.mergeCloudListWithDirtyLocal(
    [remoteOlder, remoteNewer],
    [localNewer, localOfflineNote, { id: 3, title: 'Новый локальный', dirty: true, updatedAt: 6000 }]
  );
  assert.equal(mergedList.items.length, 3);
  assert.equal(mergedList.localWinsCount, 1);
  assert.equal(mergedList.mergedCount, 1);
  assert.equal(mergedList.addedLocalCount, 1);
  assert.equal(mergedList.dirtyStillPendingCount, 3);
});

test('mergeProfileDocsForSync merges dirty local profile with remote sync meta and custom list order', () => {
  const localProf = { name: 'LocalName', customLists: ['Избранное', 'Комедии'], listMeta: { 'Комедии': { color: '#ff0000' } } };
  const remoteProf = { name: 'RemoteName', colChunkCount: 3, colRev: 42, customLists: ['Драмы', 'Избранное'], listMeta: { 'Драмы': { color: '#00ff00' } }, avatar: 'https://img/av.jpg' };

  const dirtyRes = KirokuEngine.mergeProfileDocsForSync(localProf, remoteProf, { hasLocalDirtyProf: true });
  assert.equal(dirtyRes.profile.name, 'LocalName');
  assert.equal(dirtyRes.profile.colChunkCount, 3);
  assert.equal(dirtyRes.profile.colRev, 42);
  assert.equal(dirtyRes.profile.avatar, 'https://img/av.jpg');
  assert.deepEqual(dirtyRes.profile.customLists, ['Избранное', 'Комедии', 'Драмы']);

  const cleanRes = KirokuEngine.mergeProfileDocsForSync({ avatar: 'data:image/png;base64,abc' }, { name: 'CloudUser', colRev: 50 }, { hasLocalDirtyProf: false });
  assert.equal(cleanRes.profile.name, 'CloudUser');
  assert.equal(cleanRes.profile.avatar, 'data:image/png;base64,abc');
  assert.equal(cleanRes.restoredVisuals, true);
});

test('resolveSyncIndicatorState and computePendingAutoRetryPlan cover offline, pending queue, quota, and retry caps', () => {
  const pendingState = KirokuEngine.resolveSyncIndicatorState({ pendingTotal: 4, pendingBreakdown: 'тайтлов: 3, удалений: 1' });
  assert.equal(pendingState.action, 'flush_pending');
  assert.equal(pendingState.mobileBadgeCount, 4);

  const offlineState = KirokuEngine.resolveSyncIndicatorState({ isOnline: false, pendingTotal: 2 });
  assert.equal(offlineState.action, 'show_banner');
  assert.equal(offlineState.mobileBadgeCount, 2);

  const syncedState = KirokuEngine.resolveSyncIndicatorState({ pendingTotal: 0, lastSyncLabel: '12:00' });
  assert.equal(syncedState.action, 'force_sync');
  assert.ok(syncedState.tooltip.includes('12:00'));

  const retry0 = KirokuEngine.computePendingAutoRetryPlan({ isCloudUser: true, hasPendingChanges: true, attemptCount: 0 });
  assert.equal(retry0.shouldSchedule, true);
  assert.equal(retry0.delayMs, 5000);
  assert.equal(retry0.nextAttempt, 1);

  const retryBlocked = KirokuEngine.computePendingAutoRetryPlan({ isCloudUser: true, hasPendingChanges: true, isQuotaBlocked: true, attemptCount: 0 });
  assert.equal(retryBlocked.shouldSchedule, false);
  assert.equal(retryBlocked.reason, 'quota_blocked');

  const retryMax = KirokuEngine.computePendingAutoRetryPlan({ isCloudUser: true, hasPendingChanges: true, attemptCount: 10 });
  assert.equal(retryMax.shouldSchedule, false);
  assert.equal(retryMax.reason, 'max_attempts_reached');
});

test('collectReplacedItemDeleteIds captures removed IDs and uid-prefixed doc IDs on replaceAll import', () => {
  const prev = [
    { id: 10, _docId: 'u1_10' },
    { id: 20, _docId: 'custom_20' },
    { id: 30 }
  ];
  const next = [{ id: 10 }, { id: 99 }];
  const delIds = KirokuEngine.collectReplacedItemDeleteIds(prev, next, 'u1');
  assert.equal(delIds.includes('10'), false);
  assert.equal(delIds.includes('u1_10'), false);
  assert.equal(delIds.includes('20'), true);
  assert.equal(delIds.includes('custom_20'), true);
  assert.equal(delIds.includes('u1_20'), true);
  assert.equal(delIds.includes('30'), true);
  assert.equal(delIds.includes('u1_30'), true);
});

test('scoreAndClassifyImportCatalogMatch accepts exact matches and blocks mismatched year or unrelated short titles', () => {
  const exactRes = KirokuEngine.scoreAndClassifyImportCatalogMatch(
    { title: 'Тетрадь смерти', titleOrig: 'Death Note', year: '2006', category: 'Аниме', format: 'TV' },
    [
      { title: 'Тетрадь смерти', en: 'Death Note', year: '2006', category: 'Аниме', format: 'TV', mal: 1535 },
      { title: 'Тетрадь смерти: Переписывание', en: 'Death Note: Relight', year: '2007', category: 'Аниме', format: 'SPECIAL', mal: 2994 }
    ]
  );
  assert.equal(exactRes.confident, true);
  assert.equal(exactRes.match.mal, 1535);

  const wrongRes = KirokuEngine.scoreAndClassifyImportCatalogMatch(
    { title: 'Так говорил', year: '2020', category: 'Аниме' },
    [{ title: 'Озорная Такаги', en: 'Karakai Jouzu no Takagi-san', year: '2018', category: 'Аниме', mal: 35860 }]
  );
  assert.equal(wrongRes.confident, false);
});

test('stripEditionSuffixesForSearch and extractNumberedMovieQueryInfo clean edition tags and detect franchise movie numbers', () => {
  assert.equal(KirokuEngine.stripEditionSuffixesForSearch('Властелин колец: Братство кольца (Расширенная версия)'), 'Властелин колец: Братство кольца');
  assert.equal(KirokuEngine.stripEditionSuffixesForSearch('Blade Runner - Director\'s Cut 4K'), 'Blade Runner');

  const movieInfo = KirokuEngine.extractNumberedMovieQueryInfo({ title: 'Наруто 6', year: '2009', category: 'Аниме', format: 'MOVIE' });
  assert.ok(movieInfo);
  assert.equal(movieInfo.baseTitle, 'Наруто');
  assert.equal(movieInfo.movieNum, 6);
  assert.equal(movieInfo.year, 2009);

  assert.equal(KirokuEngine.extractNumberedMovieQueryInfo({ title: 'Наруто 2 сезон', year: '2007', category: 'Аниме', format: 'TV' }), null);
});

test('Для импортированных записей без связи с каталогом сохраняются объединение и привязка', () => {
  const sysManual = KirokuEngine.SYSTEM_MANUAL_LIST_KEY;
  const official = { id: 1, title: 'Бойцовский клуб', category: 'Фильм', tmdb: 'movie/550', status: 'В планах', poster: 'https://img/fc.jpg', lists: ['Классика'] };
  const imported = { id: 2, _docId: 'u1_2', title: 'Бойцовский клуб', category: 'Фильм', importSource: 'Кинопоиск', status: 'Просмотрено/Прочитано', rating: 10, completedAt: '2025-05-01', lists: [sysManual] };
  const catalogMatch = { title: 'Бойцовский клуб', category: 'Фильм', tmdb: 'movie/550', poster: 'https://img/fc.jpg', year: '1999' };

  const mergePlan = KirokuEngine.planManualItemBindToCatalog([official, imported], imported, catalogMatch, { nowTs: 9999 });
  assert.equal(mergePlan.action, 'merge');
  assert.equal(mergePlan.nextItems.length, 1);
  assert.equal(mergePlan.targetItem.status, 'Просмотрено/Прочитано');
  assert.equal(mergePlan.targetItem.rating, 10);
  assert.equal(mergePlan.targetItem.isManual, false);
  assert.deepEqual(mergePlan.removedRawIds, ['2']);

  const unique = { id: 5, title: 'Начало', category: 'Фильм', importSource: 'Кинопоиск', status: 'Смотрю/Читаю', lists: [sysManual, 'Фантастика'] };
  const upgradePlan = KirokuEngine.planManualItemBindToCatalog([unique], unique, { title: 'Начало', category: 'Фильм', tmdb: 'movie/27205', poster: 'https://img/inc.jpg', year: '2010' }, { nowTs: 9999 });
  assert.equal(upgradePlan.action, 'upgrade');
  assert.equal(upgradePlan.nextItems.length, 1);
  assert.equal(upgradePlan.targetItem.tmdb, 'movie/27205');
  assert.equal(upgradePlan.targetItem.isManual, false);
  assert.equal(upgradePlan.targetItem.lists.includes(sysManual), false);
  assert.equal(upgradePlan.targetItem.lists.includes('Фантастика'), true);
});

test('Старая ручная отметка с номерами от просмотра допускает возврат и исключает повторный автопоиск', () => {
  const e = KirokuEngine;
  const old = {id:51,title:'Тихий берег',category:'Манга',watchedEps:5,eps:55,status:'Смотрю/Читаю',
    isManual:true,aniId:88,mal:77,extSrc:'AniList'};
  const [cloud] = e.unpackCollectionChunks(e.packCollectionChunks([old]));
  for (const item of [old,cloud,{...old,cardSource:'Неизвестен',importSource:'JSON-бэкап'}]) {
    assert.equal(e.isManualTitleItem(item),false);
    assert.equal(e.hasManualOrigin(item),true);
    assert.equal(e.isItemEligibleForAutoCatalogLink(item,{ignoreSkipFlag:true}),false);
    assert.equal(e.reviewCollectionOrigins([item])[0].group,'linked');
  }
  for (const item of [{...old,isManual:false},{...old,cardSource:'AniList'},
    {...old,src:'MangaDex'},{...old,importSource:'Anixart JSON'}]) {
    assert.equal(e.hasManualOrigin(item),false);
  }
});

test('Проверка источников использует номер записи, дату и тип из прежней копии и не меняет коллекцию', () => {
  const item = {id:81,title:'Новая манга',category:'Манга',addedAt:1600000000000,mdId:'wrong',cardSource:'MangaDex'};
  const old = {id:81,title:'Старая манга',category:'Манга',addedAt:item.addedAt,isManual:true};
  const rows = [item,{...item,id:82,title:old.title},{...old,id:83},{...old,id:84,deleted:true},
    {id:85,title:'Без отметки',category:'Манга',extSrc:'AniList',mal_id:67},
    {id:86,title:'Запасной каталог',category:'Сериал',src:'TVMaze'},
    {id:87,title:'Из файла',category:'Фильм',importSource:'JSON-бэкап',cardSource:'MAL XML'},
    {...item,id:88,isManual:true},{...old,id:89,importSource:'Shikimori JSON'},
    {id:90,title:'Без номера',category:'Ранобэ',cardSource:'Неизвестен'}];
  const before = structuredClone(rows);
  const matches = KirokuEngine.reviewCollectionOrigins(rows,[[old]]);
  assert.deepEqual(matches.map((r:any)=>r.group),
    ['linked','catalog','manual','unknown','catalog','import','conflict','import','unknown']);
  assert.equal(matches[0].previousTitle,old.title);
  assert.deepEqual(matches[3].ids,['MAL / Shiki 67']);
  assert.deepEqual(matches[4].ids,[]);
  assert.deepEqual(rows,before);
  for (const wrong of [{...old,addedAt:0},{...old,addedAt:old.addedAt+1},{...old,category:'Аниме'},
    {...old,id:100},{...old,deleted:true},{...old,isManual:false}]) {
    assert.equal(KirokuEngine.reviewCollectionOrigins([item],[[wrong]])[0].group,'catalog');
  }
});

test('Даже при полном совпадении привязка не меняет и не удаляет созданный вручную тайтл', () => {
  const e = KirokuEngine;
  const catalog = {id:2,title:'Бумажный город',category:'Манга',year:2022,mal:42,src:'Jikan',eps:100};
  const original = {id:1,title:catalog.title,category:catalog.category,year:catalog.year,isManual:true,
    cardSource:'Вручную',watchedEps:5,eps:15,rating:'8',fav:true,description:'Мои сведения'};
  for (const item of [original, {...original,mal:42}, {...original,isManual:false,mal:42}]) {
    const rows = [item,catalog];
    const before = structuredClone(rows);
    assert.equal(e.scoreAndClassifyImportCatalogMatch(item,[catalog]).match,null);
    assert.deepEqual(e.filterAmbiguousCatalogCandidates(item,[catalog]),[]);
    assert.equal(e.isItemEligibleForAutoCatalogLink(item,{ignoreSkipFlag:true}),false);
    for (const list of [[item],rows]) {
      const plan = e.planManualItemBindToCatalog(list,item,catalog,{targetId:'2'});
      assert.equal(plan.action,'noop');
      assert.deepEqual(plan.nextItems,list);
      assert.deepEqual(plan.removedDocIds,[]);
      assert.deepEqual(plan.removedRawIds,[]);
    }
    const merge = e.planDuplicateMerge(rows,[rows],()=>1,e.linkSavedPair);
    assert.deepEqual(merge.nextItems,before);
    assert.deepEqual(merge.removedItems,[]);
    assert.deepEqual(rows,before);
  }
});

test('Каталог, франшизы и избранные персонажи не подменяют ручную карточку с таким же названием', () => {
  const e = KirokuEngine;
  const s = browserSection('app_collection.js', 'const KINO =', 'function getVisibleItems()', { KirokuEngine });
  const code = fs.readFileSync(new URL('../../app_catalog.js', import.meta.url), 'utf8');
  vm.runInContext(code.slice(code.indexOf('function buildCollectionLookupIndex('), code.indexOf('async function quickAdd(')), s);
  const title = 'Бумажный город';
  for (const category of ['Манга','Фильм','Аниме']) {
    const common = {category,title,year:2022,eps:12};
    const manual = {...common,id:1,isManual:true,cardSource:'Вручную',...(category==='Фильм' ? {} : {aniId:7,mal:42})};
    const catalog = {...common,id:2,...(category==='Фильм' ? {tmdb:'movie/1'} : {aniId:7,mal:42})};
    const own = s.buildCollectionLookupIndex([manual]);
    const both = s.buildCollectionLookupIndex([catalog,manual]);
    assert.equal(s.findInCollectionWithIndex({...catalog,id:1,kind:'title'},own),null);
    assert.equal(s.findInCollectionWithIndex({...catalog,id:undefined},both),catalog);
    const snap = e.parseTitlePageSnapshot(e.serializeTitlePageSnapshot(manual));
    assert.equal(s.findInCollectionWithIndex(snap,both),manual);
    assert.equal(s.findInCollectionWithIndex(snap,s.buildCollectionLookupIndex([catalog])),null);
    // В истории браузера ещё привязанный тайтл, но на другом устройстве его уже вернули.
    const old = e.parseTitlePageSnapshot(e.serializeTitlePageSnapshot({
      ...catalog, id:manual.id, cardSource:'Вручную', isManual:false
    }));
    assert.equal(s.findInCollectionWithIndex(old,both),manual);
    // При утраченной отметке перед возвратом нужны номер, дата и тип именно этой записи.
    const restored = e.makeManualTitle({...manual,addedAt:1666000000000});
    const index = s.buildCollectionLookupIndex([restored,catalog]);
    const saved = e.parseTitlePageSnapshot(e.serializeTitlePageSnapshot({
      ...catalog,kind:'title',id:manual.id,addedAt:restored.addedAt
    }));
    assert.equal(s.findInCollectionWithIndex(saved,index),restored);
    assert.notEqual(s.findInCollectionWithIndex({...saved,collectionAddedAt:7},index),restored);
    assert.notEqual(s.findInCollectionWithIndex({...saved,category:'Сериал'},index),restored);
    assert.notEqual(s.findInCollectionWithIndex({...saved,_candidatePreview:true},index),restored);
    assert.equal(s.findInCollectionWithIndex(old,s.buildCollectionLookupIndex([catalog])),null);
    assert.equal(own.duplicates.find({...manual}),manual);
    assert.equal(own.duplicates.possible(catalog).length,0);
    assert.equal(e.haveSharedExternalCatalogId(manual,catalog),false);
    assert.equal(e.shouldReplaceItemDurationWithCatalog(manual,45,{forceManual:true}),false);
    assert.equal(e.buildExternalSourceUrlForCandidate(manual),'');
    assert.equal(e.clusterDuplicateItemGroups([catalog,manual],()=>true).length,0);
    assert.equal(e.deduplicateFranchiseParts([catalog,manual]).length,2);
    assert.equal(e.groupItemsByFranchise([catalog,manual]).groups.length,2);
    const source = {sourceCat:category,sourceTitle:title,sourceMal:42};
    assert.equal(e.resolveFavCharacterSourceTarget(source,[manual]).matchedInCollection,false);
  }
});

test('isExactCrossSourceDuplicate, clusterDuplicateItemGroups, and splitDuplicateGroupsByAutoEligibility separate exact duplicates from conflicting or fuzzy items', () => {
  const a = { id: 1, title: 'Тетрадь смерти', titleOrig: 'Death Note', year: '2006', category: 'Аниме', format: 'TV', shikiId: '1535', mal: 1535 };
  const b = { id: 2, title: 'Death Note', titleEn: 'Death Note', year: '2006', category: 'Аниме', format: 'TV', aniId: 1535, mal: 1535 };
  const c = { id: 3, title: 'Attack on Titan', titleOrig: 'Shingeki no Kyojin', year: '2013', category: 'Аниме', format: 'TV', eps: 25 };
  const d = { id: 4, title: 'Атака титанов', titleOrig: 'Shingeki no Kyojin', year: '2013', category: 'Аниме', format: 'TV', eps: 25 };
  const season2 = { id: 5, title: 'Атака титанов 2 сезон', titleOrig: 'Shingeki no Kyojin Season 2', year: '2017', category: 'Аниме', format: 'TV', eps: 12 };

  assert.equal(KirokuEngine.isExactCrossSourceDuplicate(a, b).reason, 'shared_id');
  assert.equal(KirokuEngine.isExactCrossSourceDuplicate(c, d).reason, 'orig_year_type');
  assert.equal(KirokuEngine.isExactCrossSourceDuplicate(c, season2).isDuplicate, false);

  const groups = KirokuEngine.clusterDuplicateItemGroups([a, b, c, d, season2], () => false);
  assert.equal(groups.length, 2);

  const split = KirokuEngine.splitDuplicateGroupsByAutoEligibility([
    ...groups,
    [{ id: 10, title: 'Фильм А', tmdb: 'movie/1' }, { id: 11, title: 'Фильм А', tmdb: 'movie/2' }]
  ]);
  assert.equal(split.autoGroups.length, 2);
  assert.equal(split.manualGroups.length, 1);
});

test('pickHigherPriorityMergedStatus keeps completed and active progress statuses over dropped or planned', () => {
  assert.equal(KirokuEngine.pickHigherPriorityMergedStatus('Отложено', 'Просмотрено/Прочитано'), 'Просмотрено/Прочитано');
  assert.equal(KirokuEngine.pickHigherPriorityMergedStatus('Просмотрено/Прочитано', 'Брошено'), 'Просмотрено/Прочитано');
  assert.equal(KirokuEngine.pickHigherPriorityMergedStatus('В планах', 'Смотрю/Читаю'), 'Смотрю/Читаю');
  assert.equal(KirokuEngine.pickHigherPriorityMergedStatus('Брошено', 'Отложено'), 'Отложено');
});

test('createHostCircuitBreaker and buildProxyFallbackPosterUrl switch blocked hosts cleanly without VPN', () => {
  const cb = KirokuEngine.createHostCircuitBreaker({ baseCooldownMs: 10000, failureThreshold: 2 });
  assert.equal(cb.canTry('wsrv.nl', 1000), true);
  cb.recordFailure('wsrv.nl', { nowMs: 1000 });
  assert.equal(cb.canTry('wsrv.nl', 1001), true);
  cb.recordFailure('wsrv.nl', { nowMs: 1002 });
  assert.equal(cb.canTry('wsrv.nl', 5000), false);
  assert.equal(cb.canTry('wsrv.nl', 15000), true);
  cb.recordSuccess('wsrv.nl');
  assert.equal(cb.getState('wsrv.nl', 15000).failures, 0);

  const tmdbUrl = 'https://image.tmdb.org/t/p/w500/abc.jpg';
  assert.ok(KirokuEngine.buildProxyFallbackPosterUrl(tmdbUrl, { wsrvBlocked: false }).startsWith('https://wsrv.nl/?url='));
  assert.equal(KirokuEngine.buildProxyFallbackPosterUrl(tmdbUrl, { wsrvBlocked: true }), 'https://imagetmdb.com/t/p/w500/abc.jpg');

  const shikiUrl = 'https://shikimori.one/system/animes/original/1.jpg';
  assert.equal(KirokuEngine.buildProxyFallbackPosterUrl(shikiUrl, { wsrvBlocked: true }), 'https://i0.wp.com/shikimori.one/system/animes/original/1.jpg');
});

test('evaluateBackupReminderState triggers only when backup is missing, stale, or behind by many items', () => {
  const now = 100 * 24 * 60 * 60 * 1000;
  assert.equal(KirokuEngine.evaluateBackupReminderState({ itemCount: 4, lastBackupTs: 0, nowMs: now }).due, false);
  assert.equal(KirokuEngine.evaluateBackupReminderState({ itemCount: 12, lastBackupTs: 0, nowMs: now }).reason, 'no_backup_yet');
  assert.equal(KirokuEngine.evaluateBackupReminderState({ itemCount: 50, lastBackupTs: now - 5 * 86400000, lastBackupCount: 45, nowMs: now }).due, false);
  assert.equal(KirokuEngine.evaluateBackupReminderState({ itemCount: 50, lastBackupTs: now - 35 * 86400000, lastBackupCount: 50, nowMs: now }).reason, 'stale_time');
  assert.equal(KirokuEngine.evaluateBackupReminderState({ itemCount: 80, lastBackupTs: now - 2 * 86400000, lastBackupCount: 50, nowMs: now }).reason, 'many_new_items');
});

test('matchesCollectionProgressFilter separates in_progress and unfinished items accurately', () => {
  const watching = { status: 'Смотрю/Читаю', watchedEps: 4, eps: 12 };
  const pausedPartial = { status: 'Отложено', watchedEps: 5, eps: 24 };
  const pausedZero = { status: 'Отложено', watchedEps: 0, eps: 24 };
  const completed = { status: 'Просмотрено/Прочитано', watchedEps: 12, eps: 12 };
  const droppedPartial = { status: 'Брошено', watchedEps: 3, eps: 12 };

  assert.equal(KirokuEngine.matchesCollectionProgressFilter(watching, 'in_progress'), true);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(pausedPartial, 'in_progress'), true);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(pausedZero, 'in_progress'), false);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(droppedPartial, 'in_progress'), false);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(completed, 'in_progress'), false);

  assert.equal(KirokuEngine.matchesCollectionProgressFilter(watching, 'unfinished'), true);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(pausedZero, 'unfinished'), true);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(droppedPartial, 'unfinished'), true);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(completed, 'unfinished'), false);
});

test('planPostWriteDeleteDocIds excludes written docs and protected prof_ prefixes while deduplicating old IDs', () => {
  const outChunk = KirokuEngine.planPostWriteDeleteDocIds({
    candidateDocIds: ['u1_10', '10', 'prof_u1', 'prof_col_u1_0', 'u1_10', 'u1_20', ''],
    excludePrefixes: ['prof_']
  });
  assert.deepEqual(outChunk, ['u1_10', '10', 'u1_20']);

  const outLegacy = KirokuEngine.planPostWriteDeleteDocIds({
    candidateDocIds: ['u1_10', '10', 'u1_20', 'prof_col_u1_0'],
    writtenDocIds: new Set(['u1_10'])
  });
  assert.deepEqual(outLegacy, ['10', 'u1_20', 'prof_col_u1_0']);
});

test('filterPendingDeletesAgainstActiveItems prevents active re-imported IDs from being suppressed on sync', () => {
  const active = [{ id: 10, _docId: 'u1_10' }, { id: 'custom_1' }];
  const filtered = KirokuEngine.filterPendingDeletesAgainstActiveItems(
    ['10', 'u1_10', 'u1_99', '99', 'custom_1', 'u1_custom_1', 'legacy_doc'],
    active,
    'u1'
  );
  assert.deepEqual(filtered, ['u1_99', '99', 'legacy_doc']);
});

test('executeReplaceAllWriteBeforeDelete runs cleanup strictly after successful write and never deletes on write failure or defer', async () => {
  const events: string[] = [];
  const resOk = await KirokuEngine.executeReplaceAllWriteBeforeDelete({
    writePhase: async () => { events.push('write'); return true; },
    cleanupPhase: async () => { events.push('cleanup'); }
  });
  assert.deepEqual(events, ['write', 'cleanup']);
  assert.equal(resOk.written, true);
  assert.equal(resOk.cleaned, true);

  let cleanupCalledOnFail = false;
  await assert.rejects(
    () => KirokuEngine.executeReplaceAllWriteBeforeDelete({
      writePhase: async () => { throw new Error('quota'); },
      cleanupPhase: async () => { cleanupCalledOnFail = true; }
    }),
    /quota/
  );
  assert.equal(cleanupCalledOnFail, false);

  let cleanupCalledOnDefer = false;
  const resDeferred = await KirokuEngine.executeReplaceAllWriteBeforeDelete({
    writePhase: async () => false,
    cleanupPhase: async () => { cleanupCalledOnDefer = true; }
  });
  assert.equal(cleanupCalledOnDefer, false);
  assert.equal(resDeferred.written, false);
  assert.equal(resDeferred.cleaned, false);

  let reportedErr: Error | null = null;
  const resPartialClean = await KirokuEngine.executeReplaceAllWriteBeforeDelete({
    writePhase: async () => true,
    cleanupPhase: async () => { throw new Error('cleanup_timeout'); },
    onCleanupError: (err: Error) => { reportedErr = err; }
  });
  assert.equal(resPartialClean.written, true);
  assert.equal(resPartialClean.cleaned, false);
  assert.equal(reportedErr && (reportedErr as Error).message, 'cleanup_timeout');
});

test('Удаление затрагивает только подтверждённые сервером документы, профиль удаляется последним', () => {
  const localItems = [{ id: 200, _docId: 'legacy_200' }, { id: 8, _docId: 'u42_8' }];
  const ids = KirokuEngine.collectWipeTargetDocIds({
    uid: 'u42', chunkCount: 9, localItems,
    queriedDocIds: ['prof_u42', 'u42_100', 'prof_col_u42_11', 'u42_100']
  });
  assert.deepEqual([...ids], ['u42_100', 'prof_col_u42_11', 'prof_u42']);
  const candidates = KirokuEngine.collectLegacyWipeCandidates('u42', { colChunkCount: 9 }, localItems);
  assert.ok(candidates.includes('prof_rucache_u42'));
  assert.ok(candidates.includes('prof_col_u42_8'));
  assert.ok(candidates.includes('u42_8'));
  assert.equal(candidates.includes('legacy_200'), false);
  assert.equal(candidates.includes('u42_200'), false);
  for (const id of ['other_123', 'u42_', 'u42_99_extra', 'prof_col_u42x_1', 'prof_col_u42_other_2']) {
    assert.equal(KirokuEngine.isLegacyOwnerDocId('u42', id), false);
  }
  assert.throws(() => KirokuEngine.collectLegacyWipeCandidates('u42', { colChunkCount: 501 }, []));
  assert.throws(() => KirokuEngine.collectLegacyWipeCandidates('u42', { colChunkCount: 1, colChunkPrefix: 'prof_col_other_' }, []));
});

test('До подтверждения списка документов и доступа к файлам удаление не начинается', async () => {
  for (const answer of [null, {}, { docIds: [] }, { fromCache: false, docIds: null },
    { fromCache: false, hasPendingWrites: true, docIds: ['u42_1'] },
    { fromCache: false, docIds: ['prof_other'] }, { fromCache: false, docIds: ['u42/123'] }]) {
    const calls: string[] = [];
    await assert.rejects(() => KirokuEngine.executeStrictCloudWipe({
      uid: 'u42', queryOwnServerDocs: async () => answer,
      beforeDelete: async () => calls.push('list'),
      deleteDocIdsInBatches: async () => calls.push('delete')
    }));
    assert.deepEqual(calls, []);
  }
  let deleted = false;
  await assert.rejects(() => KirokuEngine.executeStrictCloudWipe({
    uid: 'u42', queryOwnServerDocs: async () => ({ fromCache: false, docIds: ['u42_1'] }),
    beforeDelete: async () => { throw new Error('storage-denied'); },
    deleteDocIdsInBatches: async () => { deleted = true; }
  }), /storage-denied/);
  assert.equal(deleted, false);
});

test('Хранилище проверяет каждую страницу, в том числе после десятой', async () => {
  const name = 'users/u42/posters/image.png';
  const pages = await KirokuEngine.readAllStoragePaths('u42', 'bucket', async (token: string) => {
    const n = Number(token);
    return { items: [{ name }, { name: name + n }], nextPageToken: n < 11 ? String(n + 1) : '' };
  });
  assert.equal(pages.length, 13);
  assert.equal(pages.at(-1), name + '11');
  for (const bad of [null, { error: {} }, { items: null }, { items: [{ name, bucket: 'other' }] },
    { items: [{ name: 'users/u421/image.png' }] }, { items: [{ name: 'users/u42/../image' }] },
    { prefixes: ['users/u42/posters/'] }, { nextPageToken: 'next' }, { nextPageToken: 0 }]) {
    await assert.rejects(() => KirokuEngine.readAllStoragePaths('u42', 'bucket', async (token: string) =>
      token ? bad : { items: [{ name }], nextPageToken: 'next' }));
  }
  await assert.rejects(() => KirokuEngine.readAllStoragePaths('u42', 'bucket', async (token: string) => {
    if (token) throw new Error('lost-page');
    return { items: [{ name }], nextPageToken: 'next' };
  }), /lost-page/);
});

test('Удаление файлов останавливается после ошибки и всегда требует проверку остатка', async () => {
  for (const fail of ['reject', 'false', 'remaining', 'success']) {
    let calls = 0, reads = 0;
    const run = () => KirokuEngine.clearStorageAndVerify({
      list: async () => ++reads === 1 ? Array.from({ length: 10 }, (_, n) => n) : (fail === 'remaining' ? [10] : []),
      remove: async (n: number) => {
        calls++;
        if (n === 2 && fail === 'reject') throw new Error('network');
        return !(n === 3 && fail === 'false');
      }
    });
    if (fail === 'success') assert.equal(await run(), 10);
    else await assert.rejects(run, (error: { code?: string }) => error.code === 'storage-incomplete');
    assert.equal(calls, ['reject', 'false'].includes(fail) ? 6 : 10);
    assert.equal(reads, calls === 6 ? 1 : 2);
  }
});

test('Внешним зеркалам передаются только открытые обложки каталогов', () => {
  for (const url of [
    'https://firebasestorage.googleapis.com/v0/b/demo/o/users%2Fu42%2Fimg?alt=media&token=private',
    'https://private.example/poster.jpg', 'https://cdn.myanimelist.net/image?signature=private',
    'https://image.tmdb.org/t/p/w500/test.jpg?token=private', 'https://example.net/image.tmdb.org/t/p/test.jpg',
    'https://user:pass@shikimori.one/test.png', 'https://shikimori.one.example.org/test.png'
  ]) {
    assert.equal(KirokuEngine.isPublicCatalogPoster(url), false);
    assert.equal(KirokuEngine.buildProxyFallbackPosterUrl(url), url);
    assert.equal(KirokuEngine.buildTmdbPosterMirrorUrls(url).length, 0);
  }
  assert.ok(KirokuEngine.isPublicCatalogPoster('https://shikimori.one/system/animes/1.jpg?12345'));
  assert.ok(KirokuEngine.buildTmdbPosterMirrorUrls('https://image.tmdb.org/t/p/w500/open.jpg').length > 1);
});

test('executeStrictCloudWipe aborts on server query failure or cached snapshot without deleting', async () => {
  let deleteCalled = false;
  await assert.rejects(
    () => KirokuEngine.executeStrictCloudWipe({
      uid: 'u42',
      queryOwnServerDocs: async () => { throw new Error('network_down'); },
      deleteDocIdsInBatches: async () => { deleteCalled = true; }
    }),
    /network_down/
  );
  assert.equal(deleteCalled, false);

  await assert.rejects(
    () => KirokuEngine.executeStrictCloudWipe({
      uid: 'u42',
      queryOwnServerDocs: async () => ({ fromCache: true, docIds: [] }),
      deleteDocIdsInBatches: async () => { deleteCalled = true; }
    }),
    (err: { code?: string }) => err.code === 'unavailable'
  );
  assert.equal(deleteCalled, false);
});

test('executeStrictCloudWipe re-verifies server state, cleans stragglers, and rejects incomplete wipes', async () => {
  const deletedBatches: string[][] = [];
  let pass = 0;
  const res = await KirokuEngine.executeStrictCloudWipe({
    uid: 'u42',
    chunkCount: 2,
    localItems: [],
    queryOwnServerDocs: async () => {
      pass++;
      if (pass === 1) return { fromCache: false, docIds: ['u42_1', 'prof_col_u42_7'] };
      if (pass === 2) return { fromCache: false, docIds: ['u42_straggler'] };
      return { fromCache: false, docIds: [] };
    },
    deleteDocIdsInBatches: async (ids: string[]) => {
      deletedBatches.push(ids);
    }
  });
  assert.equal(res.verifiedEmpty, true);
  assert.equal(deletedBatches.length, 2);
  assert.deepEqual(deletedBatches[1], ['u42_straggler']);

  await assert.rejects(
    () => KirokuEngine.executeStrictCloudWipe({
      uid: 'u42',
      queryOwnServerDocs: async () => ({ fromCache: false, docIds: ['u42_stuck'] }),
      deleteDocIdsInBatches: async () => {}
    }),
    (err: { code?: string }) => err.code === 'incomplete-wipe'
  );
});

test('evaluateServerRevBeforeChunkWrite triggers sync_before_write when server colRev is newer from another writer', () => {
  const conflict = KirokuEngine.evaluateServerRevBeforeChunkWrite({
    serverExists: true,
    serverFromCache: false,
    remoteColRev: 2000,
    remoteWriter: 'other_tab',
    localKnownRev: 1000,
    sessionWriter: 'this_tab'
  });
  assert.equal(conflict.action, 'sync_before_write');

  const noWriterConflict = KirokuEngine.evaluateServerRevBeforeChunkWrite({
    serverExists: true,
    serverFromCache: false,
    remoteColRev: 2000,
    remoteWriter: '',
    localKnownRev: 1000,
    sessionWriter: 'this_tab'
  });
  assert.equal(noWriterConflict.action, 'sync_before_write');
});

test('evaluateServerRevBeforeChunkWrite proceeds on same writer, equal rev, new profile, or skip and aborts on cached snapshot', () => {
  assert.equal(
    KirokuEngine.evaluateServerRevBeforeChunkWrite({
      serverExists: true,
      serverFromCache: false,
      remoteColRev: 2000,
      remoteWriter: 'this_tab',
      localKnownRev: 1000,
      sessionWriter: 'this_tab'
    }).action,
    'proceed'
  );
  assert.equal(
    KirokuEngine.evaluateServerRevBeforeChunkWrite({
      serverExists: true,
      serverFromCache: false,
      remoteColRev: 1000,
      remoteWriter: 'other_tab',
      localKnownRev: 1000,
      sessionWriter: 'this_tab'
    }).action,
    'proceed'
  );
  assert.equal(
    KirokuEngine.evaluateServerRevBeforeChunkWrite({
      serverExists: false,
      serverFromCache: false
    }).action,
    'proceed'
  );
  assert.equal(
    KirokuEngine.evaluateServerRevBeforeChunkWrite({
      serverExists: true,
      serverFromCache: true,
      remoteColRev: 5000,
      remoteWriter: 'other_tab',
      localKnownRev: 1000,
      sessionWriter: 'this_tab'
    }).action,
    'abort_unverified'
  );
  assert.equal(
    KirokuEngine.evaluateServerRevBeforeChunkWrite({
      skipServerRevCheck: true,
      serverExists: true,
      serverFromCache: true
    }).action,
    'proceed'
  );
});

test('buildTmdbTransportCandidates sends personal api_key only to direct TMDB and never to third-party mirrors', () => {
  const candidates = KirokuEngine.buildTmdbTransportCandidates(
    'https://api.themoviedb.org/3/trending/movie/week?api_key=MY_SECRET_KEY&language=ru-RU',
    {
      preferredId: 'cub_red',
      mirrorApiKey: 'PUBLIC_MIRROR_KEY',
      directApiKey: 'MY_SECRET_KEY',
      personalKeyUsed: true
    }
  );
  assert.ok(candidates.length >= 5);
  const direct = candidates.find((c: { id: string }) => c.id === 'direct');
  assert.ok(direct);
  assert.equal(direct.usesPersonalKey, true);
  assert.ok(direct.url.includes('https://api.themoviedb.org/3/trending/movie/week'));
  assert.ok(direct.url.includes('api_key=MY_SECRET_KEY'));

  const mirrors = candidates.filter((c: { kind: string }) => c.kind === 'mirror');
  assert.ok(mirrors.length >= 4);
  for (const m of mirrors) {
    assert.equal(m.usesPersonalKey, false);
    assert.equal(m.url.includes('MY_SECRET_KEY'), false);
    assert.ok(m.url.includes('api_key=PUBLIC_MIRROR_KEY'));
  }

  // Fail-closed: if personalKeyUsed is true without mirrorApiKey, omit all mirrors
  const failClosed = KirokuEngine.buildTmdbTransportCandidates(
    'https://api.themoviedb.org/3/movie/550?api_key=MY_SECRET_KEY&language=ru-RU',
    { personalKeyUsed: true }
  );
  assert.equal(failClosed.length, 1);
  assert.equal(failClosed[0].id, 'direct');
});

test('buildTmdbTransportCandidates strips api_key on optional custom server proxy origin and rejects insecure http proxy', () => {
  assert.equal(KirokuEngine.normalizeCustomTmdbProxyOrigin('http://evil.example.com/3'), '');
  assert.equal(
    KirokuEngine.normalizeCustomTmdbProxyOrigin('https://tmdb-proxy.example.workers.dev/3/'),
    'https://tmdb-proxy.example.workers.dev/3'
  );
  const candidates = KirokuEngine.buildTmdbTransportCandidates(
    'https://api.themoviedb.org/3/movie/550?api_key=MY_SECRET_KEY&language=ru-RU',
    {
      mirrorApiKey: 'PUBLIC_MIRROR_KEY',
      directApiKey: 'MY_SECRET_KEY',
      personalKeyUsed: true,
      proxyOrigin: 'https://tmdb-proxy.example.workers.dev/3/'
    }
  );
  const proxy = candidates.find((c: { id: string }) => c.id === 'proxy');
  assert.ok(proxy);
  assert.equal(proxy.kind, 'proxy');
  assert.equal(proxy.usesPersonalKey, false);
  assert.equal(proxy.url, 'https://tmdb-proxy.example.workers.dev/3/movie/550?language=ru-RU');
});

test('evaluateTmdbInvalidKeyOutcome never deletes stored personal key and isolates mirror 401 failures', () => {
  const personalErr = KirokuEngine.evaluateTmdbInvalidKeyOutcome({
    isInvalidKey: true,
    routeKind: 'direct',
    usesPersonalKey: true,
    hasOtherCandidates: true,
    alreadyRetriedDefaultKey: false
  });
  assert.equal(personalErr.shouldDeleteStoredPersonalKey, false);
  assert.equal(personalErr.shouldWarnPersonalKey, true);
  assert.equal(personalErr.shouldAbortOtherCandidates, false);
  assert.equal(personalErr.shouldRetryWithDefaultKey, true);

  const mirrorErr = KirokuEngine.evaluateTmdbInvalidKeyOutcome({
    isInvalidKey: true,
    routeKind: 'mirror',
    usesPersonalKey: false,
    hasOtherCandidates: true,
    alreadyRetriedDefaultKey: false
  });
  assert.equal(mirrorErr.shouldDeleteStoredPersonalKey, false);
  assert.equal(mirrorErr.shouldWarnPersonalKey, false);
  assert.equal(mirrorErr.shouldAbortOtherCandidates, false);
  assert.equal(mirrorErr.markRouteFailed, true);
});

test('evaluateFirebaseAppCheckBootstrap enables only valid configured siteKeys and skips offline/placeholders', () => {
  assert.equal(KirokuEngine.evaluateFirebaseAppCheckBootstrap({ siteKey: '' }).enabled, false);
  assert.equal(KirokuEngine.evaluateFirebaseAppCheckBootstrap({ siteKey: 'YOUR_RECAPTCHA_SITE_KEY' }).enabled, false);
  assert.equal(
    KirokuEngine.evaluateFirebaseAppCheckBootstrap({ siteKey: '6LcXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX', offlineFallback: true }).enabled,
    false
  );
  const v3 = KirokuEngine.evaluateFirebaseAppCheckBootstrap({
    siteKey: '6Lc1234567890abcdefghijklmnopqr',
    mode: 'recaptcha-v3'
  });
  assert.equal(v3.enabled, true);
  assert.equal(v3.providerMode, 'recaptcha-v3');
  assert.equal(v3.isTokenAutoRefreshEnabled, true);

  const ent = KirokuEngine.evaluateFirebaseAppCheckBootstrap({
    siteKey: '6Lc1234567890abcdefghijklmnopqr',
    mode: 'recaptcha-enterprise',
    isTokenAutoRefreshEnabled: false
  });
  assert.equal(ent.enabled, true);
  assert.equal(ent.providerMode, 'recaptcha-enterprise');
  assert.equal(ent.isTokenAutoRefreshEnabled, false);
});

test('firestore.rules enforces strict owner isolation for prof_*, prof_col_*, titles, lists, deletes and blocks social writes', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const rulesText = fs.readFileSync(path.join(repoRoot, 'firestore.rules'), 'utf8');
  assert.ok(rulesText.includes("rules_version = '2';"));
  assert.ok(/match \/\{document=\*\*\}[\s\S]*allow read, write: if false;/.test(rulesText));
  assert.ok(rulesText.includes("match /items/{docId}"));
  assert.ok(rulesText.includes("isProfileDocId(docId)"));
  assert.ok(rulesText.includes("isChunkDocId(docId)"));
  assert.ok(/allow list:[\s\S]*existing\(\)\.userId == request\.auth\.uid/.test(rulesText));
  assert.ok(/isReservedGlobalPrefix\(docId\)[\s\S]*wall_\|rec_\|rep_\|ban_\|bans_\|fr_\|dm_/.test(rulesText));
  assert.ok(rulesText.includes("data.kind == 'title'"));
  assert.ok(rulesText.includes("data.kind == 'profile'"));
  assert.ok(/allow delete:[\s\S]*resource != null && ownsExistingDoc\(docId\)/.test(rulesText));
  assert.ok(/function ownsExistingDoc[\s\S]*existing\(\)\.userId == request\.auth\.uid/.test(rulesText));
  assert.equal(rulesText.includes('.startsWith('), false);
});

test('firebaseConfig is defined once in index.html and referenced without duplication across core modules', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const indexHtml = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  const appCore = fs.readFileSync(path.join(repoRoot, 'app_core.js'), 'utf8');
  assert.ok(indexHtml.includes('window.__FIREBASE_CONFIG__'));
  assert.ok(appCore.includes('window.__FIREBASE_CONFIG__'));
  for (const file of ['app_core.js', 'app_sync.js', 'app_cloud.js', 'app_collection.js', 'app_modals.js']) {
    const content = fs.readFileSync(path.join(repoRoot, file), 'utf8');
    assert.equal(/apiKey\s*:\s*["']AIza/.test(content), false, `${file} must not duplicate apiKey`);
  }
});

test('evaluateChunkPermissionDeniedAction refreshes token first and never disables V2 chunk storage or clears colChunksDirty_ when colStorageV2 is active', () => {
  const firstHit = KirokuEngine.evaluateChunkPermissionDeniedAction({
    errorCode: 'permission-denied',
    colStorageV2Active: true,
    alreadyRetriedWithFreshToken: false
  });
  assert.equal(firstHit.isPermissionDenied, true);
  assert.equal(firstHit.shouldRefreshTokenRetry, true);
  assert.equal(firstHit.shouldDisableChunkStorage, false);
  assert.equal(firstHit.shouldClearChunksDirtyFlag, false);

  const afterRetryV2 = KirokuEngine.evaluateChunkPermissionDeniedAction({
    errorCode: 'firestore/permission-denied',
    colStorageV2Active: true,
    alreadyRetriedWithFreshToken: true
  });
  assert.equal(afterRetryV2.shouldRefreshTokenRetry, false);
  assert.equal(afterRetryV2.shouldDisableChunkStorage, false);
  assert.equal(afterRetryV2.shouldClearChunksDirtyFlag, false);
  assert.equal(afterRetryV2.shouldFallbackToLegacy, false);
});

test('evaluateChunkPermissionDeniedAction falls back to legacy only after token refresh fails and colStorageV2 was not active', () => {
  const afterRetryLegacy = KirokuEngine.evaluateChunkPermissionDeniedAction({
    errorCode: 'permission-denied',
    colStorageV2Active: false,
    alreadyRetriedWithFreshToken: true
  });
  assert.equal(afterRetryLegacy.shouldDisableChunkStorage, true);
  assert.equal(afterRetryLegacy.shouldClearChunksDirtyFlag, true);
  assert.equal(afterRetryLegacy.shouldFallbackToLegacy, true);

  const nonPerm = KirokuEngine.evaluateChunkPermissionDeniedAction({
    errorCode: 'unavailable',
    colStorageV2Active: false,
    alreadyRetriedWithFreshToken: false
  });
  assert.equal(nonPerm.isPermissionDenied, false);
  assert.equal(nonPerm.shouldRefreshTokenRetry, false);
  assert.equal(nonPerm.shouldDisableChunkStorage, false);
});

test('computeCollectionWriteRevState sets colClearedRev on explicit empty clear and keeps it below colRev for non-empty writes', () => {
  const cleared = KirokuEngine.computeCollectionWriteRevState({
    nowMs: 5000,
    currentColRev: 4000,
    currentClearedRev: 0,
    itemCount: 0,
    explicitEmptyAllowed: true
  });
  assert.equal(cleared.colRev, 5000);
  assert.equal(cleared.colClearedRev, 5000);
  assert.equal(cleared.isAuthoritativeClear, true);

  const nonEmptyAfterClear = KirokuEngine.computeCollectionWriteRevState({
    nowMs: 5000,
    currentColRev: 5000,
    currentClearedRev: 5000,
    itemCount: 2,
    explicitEmptyAllowed: false
  });
  assert.equal(nonEmptyAfterClear.colRev, 5001);
  assert.equal(nonEmptyAfterClear.colClearedRev, 5000);
  assert.equal(nonEmptyAfterClear.isAuthoritativeClear, false);
});

test('evaluateEmptyCloudReconciliation clears local items on confirmed colClearedRev and protects local list when clear marker is missing or cached', () => {
  const remoteCleared = KirokuEngine.evaluateEmptyCloudReconciliation({
    prevCount: 12,
    ownListCount: 0,
    explicitEmptyLocal: false,
    profFromServer: true,
    snapFromCache: false,
    remoteColCount: 0,
    remoteColRev: 9000,
    remoteClearedRev: 9000,
    localAckClearedRev: 0
  });
  assert.equal(remoteCleared.action, 'apply_remote_clear');
  assert.equal(remoteCleared.forceResetLocal, true);
  assert.equal(remoteCleared.shouldClearDirtyChunksFlag, true);
  assert.equal(remoteCleared.ackClearedRev, 9000);
  assert.equal(remoteCleared.updateSyncMetaColRev, true);

  const cachedOnly = KirokuEngine.evaluateEmptyCloudReconciliation({
    prevCount: 12,
    ownListCount: 0,
    explicitEmptyLocal: false,
    profFromServer: false,
    snapFromCache: true,
    remoteColCount: 0,
    remoteColRev: 9000,
    remoteClearedRev: 9000,
    localAckClearedRev: 0
  });
  assert.equal(cachedOnly.action, 'keep_local_protect');
  assert.equal(cachedOnly.forceResetLocal, false);
  assert.equal(cachedOnly.updateSyncMetaColRev, false);

  const missingMarker = KirokuEngine.evaluateEmptyCloudReconciliation({
    prevCount: 5,
    ownListCount: 0,
    explicitEmptyLocal: false,
    profFromServer: true,
    snapFromCache: false,
    remoteColCount: 0,
    remoteColRev: 9000,
    remoteClearedRev: 0,
    localAckClearedRev: 0
  });
  assert.equal(missingMarker.action, 'keep_local_protect');
  assert.equal(missingMarker.updateSyncMetaColRev, false);

  const freshDeviceAfterClear = KirokuEngine.evaluateEmptyCloudReconciliation({
    prevCount: 0,
    ownListCount: 0,
    explicitEmptyLocal: false,
    profFromServer: true,
    snapFromCache: false,
    remoteColCount: 0,
    remoteColRev: 9000,
    remoteClearedRev: 9000,
    localAckClearedRev: 9000
  });
  assert.equal(freshDeviceAfterClear.action, 'apply_remote_clear');
  assert.equal(freshDeviceAfterClear.forceResetLocal, true);
});

test('shouldPullCollectionFromCloud and evaluateServerRevBeforeChunkWrite detect unacknowledged colClearedRev from another device', () => {
  const shouldPull = KirokuEngine.shouldPullCollectionFromCloud({
    hasPendingWrites: false,
    remoteWriter: 'device_a',
    sessionWriter: 'device_b',
    remoteColRev: 1000,
    localRev: 1000,
    itemsCount: 8,
    remoteColCount: 0,
    remoteClearedRev: 1000,
    localAckClearedRev: 0,
    lastFullSyncAt: Date.now(),
    initialProfileHandled: true
  });
  assert.equal(shouldPull, true);

  const writeDecision = KirokuEngine.evaluateServerRevBeforeChunkWrite({
    serverExists: true,
    serverFromCache: false,
    remoteColRev: 1000,
    remoteClearedRev: 1000,
    remoteColCount: 0,
    remoteWriter: 'device_a',
    localKnownRev: 1000,
    localAckClearedRev: 0,
    sessionWriter: 'device_b'
  });
  assert.equal(writeDecision.action, 'sync_before_write');
  assert.equal(writeDecision.reason, 'remote_cleared_unacked');
});

test('mergeProfileDocsForSync preserves remote colClearedRev even when local profile has dirty styling edits', () => {
  const res = KirokuEngine.mergeProfileDocsForSync(
    { name: 'Edited Local', colRev: 500, colClearedRev: 0, colCount: 4 },
    { name: 'Server Name', colRev: 1000, colClearedRev: 1000, colCount: 0, colChunkCount: 0, colStorageV2: true },
    { hasLocalDirtyProf: true }
  );
  assert.equal(res.profile.name, 'Edited Local');
  assert.equal(res.profile.colRev, 1000);
  assert.equal(res.profile.colClearedRev, 1000);
  assert.equal(res.profile.colCount, 0);
});

test('evaluateLogoutPreFlightPlan classifies cloud pending, cloud clean, local mode, and missing user accurately', () => {
  const pendingOnline = KirokuEngine.evaluateLogoutPreFlightPlan({
    hasUser: true,
    isLocalUser: false,
    pendingTotal: 3,
    dirtyItems: 2,
    pendingDeletes: 1,
    isOnline: true,
    isCloudBlocked: false,
    itemCount: 15
  });
  assert.equal(pendingOnline.mode, 'cloud_pending');
  assert.equal(pendingOnline.hasPendingQueue, true);
  assert.equal(pendingOnline.canAttemptFlush, true);
  assert.equal(pendingOnline.canDownloadBackup, true);
  assert.equal(pendingOnline.warnBeforeWipeUnsynced, true);

  const pendingOffline = KirokuEngine.evaluateLogoutPreFlightPlan({
    hasUser: true,
    isLocalUser: false,
    pendingTotal: 2,
    isOnline: false,
    itemCount: 0
  });
  assert.equal(pendingOffline.mode, 'cloud_pending');
  assert.equal(pendingOffline.canAttemptFlush, false);
  assert.equal(pendingOffline.canDownloadBackup, false);

  const cleanCloud = KirokuEngine.evaluateLogoutPreFlightPlan({
    hasUser: true,
    isLocalUser: false,
    pendingTotal: 0,
    itemCount: 10
  });
  assert.equal(cleanCloud.mode, 'cloud_clean');
  assert.equal(cleanCloud.hasPendingQueue, false);
  assert.equal(cleanCloud.warnBeforeWipeUnsynced, false);

  const localUser = KirokuEngine.evaluateLogoutPreFlightPlan({
    hasUser: true,
    isLocalUser: true,
    pendingTotal: 4,
    itemCount: 4
  });
  assert.equal(localUser.mode, 'local_confirm');
  assert.equal(localUser.canAttemptFlush, false);
  assert.equal(localUser.canDownloadBackup, true);

  assert.equal(KirokuEngine.evaluateLogoutPreFlightPlan({ hasUser: false }).mode, 'none');
});

test('collectUserLocalCacheKeysToPurge includes uid-scoped keys, lastCloudSync, and legacy local keys for local_user', () => {
  const cloudKeys = KirokuEngine.collectUserLocalCacheKeysToPurge('u_123');
  assert.equal(cloudKeys.localStorageKeys.includes('items_u_123'), true);
  assert.equal(cloudKeys.localStorageKeys.includes('prof_u_123'), true);
  assert.equal(cloudKeys.localStorageKeys.includes('lastCloudSync_u_123'), true);
  assert.equal(cloudKeys.localStorageKeys.includes('cloudSyncMeta_u_123'), true);
  assert.equal(cloudKeys.localStorageKeys.includes('localItems'), false);
  for (const key of ['draft', 'rndSeen', 'hiddenNowWatchingId']) {
    assert.ok(cloudKeys.localStorageKeys.includes(key + '_u_123'));
    assert.equal(cloudKeys.localStorageKeys.includes(key + '_other'), false);
  }
  assert.equal(cloudKeys.idbKeys.includes('lastImportMeta_u_123'), true);

  const localKeys = KirokuEngine.collectUserLocalCacheKeysToPurge('local_user');
  assert.equal(localKeys.localStorageKeys.includes('items_local_user'), true);
  assert.equal(localKeys.localStorageKeys.includes('localItems'), true);
  assert.equal(localKeys.idbKeys.includes('localItems'), true);
});

test('prepareEmailPasswordCredentials trims email while preserving exact leading and trailing spaces in password', () => {
  const withEdgeSpaces = KirokuEngine.prepareEmailPasswordCredentials({
    email: '  user@example.com  ',
    password: '  pass word  ',
    minLength: 6
  });
  assert.equal(withEdgeSpaces.email, 'user@example.com');
  assert.equal(withEdgeSpaces.password, '  pass word  ');
  assert.equal(withEdgeSpaces.emailOk, true);
  assert.equal(withEdgeSpaces.passwordNonEmpty, true);
  assert.equal(withEdgeSpaces.passwordMeetsMinLength, true);
  assert.equal(withEdgeSpaces.valid, true);

  const sixSpaces = KirokuEngine.prepareEmailPasswordCredentials({
    email: 'user@example.com',
    password: '      ',
    minLength: 6
  });
  assert.equal(sixSpaces.password, '      ');
  assert.equal(sixSpaces.valid, true);

  const tooShort = KirokuEngine.prepareEmailPasswordCredentials({
    email: 'user@example.com',
    password: ' a b ',
    minLength: 6
  });
  assert.equal(tooShort.password, ' a b ');
  assert.equal(tooShort.passwordMeetsMinLength, false);
  assert.equal(tooShort.valid, false);
});

test('password inputs across all client scripts never strip whitespace with .trim()', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  for (const file of ['app_core.js', 'app_sync.js', 'app_cloud.js', 'app_collection.js', 'app_modals.js', 'app.js']) {
    const source = fs.readFileSync(path.join(repoRoot, file), 'utf8');
    assert.equal(/\$\(['"]passAuthInput['"]\)\s*\??\.value[^;\n]*\.trim\s*\(/.test(source), false, `${file} trimmed passAuthInput`);
    assert.equal(/passInp\s*\??\.value[^;\n]*\.trim\s*\(/.test(source), false, `${file} trimmed passInp`);
    assert.equal(/passInputEl\s*\??\.value[^;\n]*\.trim\s*\(/.test(source), false, `${file} trimmed passInputEl`);
  }
});

test('planSequelsCheckBatch paginates large movie collections across batches without silent truncation', () => {
  const targetParents = [
    { id: 1, category: 'Аниме', aniId: 101 },
    { id: 2, category: 'Манга', mal: 202 },
    ...Array.from({ length: 40 }, (_, idx) => ({
      id: 100 + idx,
      category: 'Фильм',
      tmdb: String(5000 + idx)
    }))
  ];

  const batch1 = KirokuEngine.planSequelsCheckBatch({ targetParents, movieOffset: 0, includeAniGroups: true });
  assert.equal(batch1.totalCheckable, 42);
  assert.equal(batch1.aniAnimeParents.length, 1);
  assert.equal(batch1.aniMangaParents.length, 1);
  assert.equal(batch1.movieBatch.length, 18);
  assert.equal(batch1.nextMovieOffset, 18);
  assert.equal(batch1.remainingMovies, 22);
  assert.equal(batch1.nextLoadMoreCount, 18);
  assert.equal(batch1.hasMore, true);

  const batch2 = KirokuEngine.planSequelsCheckBatch({ targetParents, movieOffset: batch1.nextMovieOffset, includeAniGroups: false });
  assert.equal(batch2.aniAnimeParents.length, 0);
  assert.equal(batch2.aniMangaParents.length, 0);
  assert.equal(batch2.movieBatch.length, 18);
  assert.equal(batch2.movieBatch[0].tmdb, '5018');
  assert.equal(batch2.nextMovieOffset, 36);
  assert.equal(batch2.remainingMovies, 4);
  assert.equal(batch2.nextLoadMoreCount, 4);
  assert.equal(batch2.hasMore, true);

  const batch3 = KirokuEngine.planSequelsCheckBatch({ targetParents, movieOffset: batch2.nextMovieOffset, includeAniGroups: false });
  assert.equal(batch3.movieBatch.length, 4);
  assert.equal(batch3.movieBatch[3].tmdb, '5039');
  assert.equal(batch3.nextMovieOffset, 40);
  assert.equal(batch3.remainingMovies, 0);
  assert.equal(batch3.hasMore, false);
});

test('formatSequelsScanSummary formats exact X of N summary and Load More button label', () => {
  const partial = KirokuEngine.formatSequelsScanSummary({
    checkedCount: 20,
    totalCheckable: 42,
    foundCount: 3,
    remainingCount: 22
  });
  assert.equal(partial.hasMore, true);
  assert.ok(partial.summaryText.includes('Проверено 20 из 42 тайтлов'));
  assert.ok(partial.summaryText.includes('осталось проверить ещё 22 фильма'));
  assert.ok(partial.summaryText.includes('Найдено пропущенных продолжений: 3'));
  assert.equal(partial.loadMoreLabel, 'Проверить ещё (18 из 22)');

  const done = KirokuEngine.formatSequelsScanSummary({
    checkedCount: 42,
    totalCheckable: 42,
    foundCount: 0,
    remainingCount: 0
  });
  assert.equal(done.hasMore, false);
  assert.equal(done.loadMoreLabel, '');
  assert.ok(done.summaryText.includes('Проверено 42 из 42 тайтлов'));
  assert.ok(done.summaryText.includes('Пропущенных продолжений не обнаружено'));
});

test('auto-app-ver plugin computes deterministic content hashes and rewrites ?v= and APP_VER cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiroku-ver-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'style.css'), 'body{color:#fff}');
    fs.writeFileSync(path.join(tmpDir, 'mobile.css'), '@media{}');
    fs.writeFileSync(path.join(tmpDir, 'kiroku_engine.js'), 'window.KirokuEngine={};');
    fs.writeFileSync(path.join(tmpDir, 'app_core.js'), 'console.log(1);');
    fs.writeFileSync(path.join(tmpDir, 'app_sync.js'), 'console.log(7);');
    fs.writeFileSync(path.join(tmpDir, 'app_cloud.js'), 'console.log(2);');
    fs.writeFileSync(path.join(tmpDir, 'app_collection.js'), 'console.log(3);');
    fs.writeFileSync(path.join(tmpDir, 'app_modals.js'), 'console.log(4);');
    fs.writeFileSync(path.join(tmpDir, 'app_catalog.js'), 'console.log(5);');
    fs.writeFileSync(path.join(tmpDir, 'app.js'), 'console.log(6);');

    const sampleHtml = [
      '<link rel="icon" href="./favicon.ico">',
      '<link rel="preload" href="./kiroku_engine.js?v=20261287" as="script">',
      '<link rel="stylesheet" href="./style.css">',
      '<link rel="stylesheet" href="./mobile.css?v=old">',
      '<script>const APP_VER = "20261287-deadbeef";</script>',
    ].join('\n');

    assert.equal(extractBaseAppVersion(sampleHtml), '20261287');
    const ver1 = computeAutoAppVersion(tmpDir, sampleHtml);
    const hash1 = computeUnbundledAssetsHash(tmpDir);
    assert.equal(ver1, `20261287-${hash1}`);

    // Changing any unbundled JS/CSS file must produce a different hash automatically
    fs.writeFileSync(path.join(tmpDir, 'app.js'), 'console.log(99);');
    const ver2 = computeAutoAppVersion(tmpDir, sampleHtml);
    assert.notEqual(ver2, ver1);

    const rewritten = rewriteIndexHtmlAppVersion(sampleHtml, ver2);
    assert.ok(rewritten.includes(`<link rel="icon" href="./favicon.ico">`));
    assert.ok(rewritten.includes(`href="./kiroku_engine.js?v=${ver2}"`));
    assert.ok(rewritten.includes(`href="./style.css?v=${ver2}"`));
    assert.ok(rewritten.includes(`href="./mobile.css?v=${ver2}"`));
    assert.ok(rewritten.includes(`const APP_VER = "${ver2}"`));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('split core modules stay modular, syntactically valid, registered in asset list, and loaded in strict order', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const indexHtml = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');

  const expectedCoreSplits: Array<[string, RegExp]> = [
    ['app_core.js', /const\s+saveLocalItems\s*=/],
    ['app_sync.js', /function runSerializedChunkWrite/],
    ['app_cloud.js', /window\.startApp\s*=\s*function\s+startApp\s*\(/],
    ['app_collection.js', /function\s+createCollectionCardNode\s*\(/],
    ['app_modals.js', /function\s+openAdd\s*\(/],
  ];

  for (const [file, requiredSymbolRe] of expectedCoreSplits) {
    const src = fs.readFileSync(path.join(repoRoot, file), 'utf8');
    const lineCount = src.split(/\r?\n/).length;
    assert.ok(lineCount > 500 && lineCount < 4000, `${file} should be cleanly modular (${lineCount} lines)`);
    assert.doesNotThrow(() => new Function(src), `${file} must parse as valid JS`);
    assert.ok(requiredSymbolRe.test(src), `${file} must contain its cohesive module boundary symbols`);
    assert.ok((UNBUNDLED_VERSIONED_ASSETS as readonly string[]).includes(file), `${file} missing from UNBUNDLED_VERSIONED_ASSETS`);
    assert.ok(indexHtml.includes(`href="./${file}?v=`), `${file} missing preload link in index.html`);
  }

  const orderedScripts = ['app_core.js', 'app_sync.js', 'app_cloud.js', 'app_collection.js', 'app_modals.js', 'app_catalog.js', 'app.js'];
  const preloads = indexHtml.match(/<link\b[^>]*\bas="script"[^>]*>/g) || [];
  for (const file of ['kiroku_engine.js', ...orderedScripts]) {
    const links = preloads.filter(link => link.includes(`href="./${file}?v=`));
    assert.equal(links.length, 1, file);
    // В противном случае Vite предварительно загрузит вторую копию из assets.
    assert.match(links[0], /\bvite-ignore\b/, file);
  }
  let prevIdx = -1;
  for (const script of orderedScripts) {
    const marker = `loadScriptOrdered("./${script}?v=" + APP_VER)`;
    const idx = indexHtml.indexOf(marker);
    assert.ok(idx > prevIdx, `${script} must be loaded strictly in dependency order after previous module`);
    prevIdx = idx;
  }
});

test('normalizeLocalSaveOptions resolves explicit options cleanly without globals', () => {
  assert.deepEqual(KirokuEngine.normalizeLocalSaveOptions(false), { forceEmpty: false, allowSafetyShrink: false });
  assert.deepEqual(KirokuEngine.normalizeLocalSaveOptions(true), { forceEmpty: true, allowSafetyShrink: true });
  assert.deepEqual(
    KirokuEngine.normalizeLocalSaveOptions({ forceEmpty: false, allowSafetyShrink: true }),
    { forceEmpty: false, allowSafetyShrink: true }
  );
  assert.deepEqual(
    KirokuEngine.normalizeLocalSaveOptions({ forceEmpty: true, allowSafetyShrink: false }),
    { forceEmpty: true, allowSafetyShrink: true }
  );

});

test('client modules contain zero legacy window-global mutable sync/delete/modal flags (B3)', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const forbiddenGlobals = [
    'window._explicitEmptyAllowed',
    'window._userInitiatedDelete',
    'window._accountDeletionInProgress',
    'window._editReturnTarget',
    'window._openTitlePageReturnTarget',
    'window._editingRecBy',
    'window._afPickedMeta',
    'window._migrationRetriedOnEmpty',
  ];
  for (const file of ['app_core.js', 'app_sync.js', 'app_cloud.js', 'app_collection.js', 'app_modals.js', 'app_catalog.js', 'app.js']) {
    const src = fs.readFileSync(path.join(repoRoot, file), 'utf8');
    for (const flag of forbiddenGlobals) {
      assert.equal(src.includes(flag), false, `${file} must not reference legacy global flag ${flag}`);
    }
  }
});

test('package.json, vite/ts configs, README.md, and .env.example stay clean of unused template dependencies and stale setup instructions (B4)', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

  assert.equal(pkg.name, 'kirokucho');
  for (const scriptName of ['dev', 'build', 'preview', 'clean', 'lint', 'test']) {
    assert.ok(typeof pkg.scripts?.[scriptName] === 'string' && pkg.scripts[scriptName].length > 0, `Missing script: ${scriptName}`);
  }
  assert.equal(String(pkg.scripts.clean).includes('server.js'), false);

  const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  for (const requiredPkg of ['vite', 'typescript', 'tsx', '@types/node']) {
    assert.ok(allDeps[requiredPkg], `Required build/test tool missing: ${requiredPkg}`);
  }
  const unusedTemplatePkgs = [
    'react',
    'react-dom',
    'express',
    'dotenv',
    '@google/genai',
    'motion',
    'lucide-react',
    '@vitejs/plugin-react',
    '@tailwindcss/vite',
    'tailwindcss',
    'autoprefixer',
    'esbuild',
    '@types/react',
    '@types/react-dom',
    '@types/express',
  ];
  for (const unused of unusedTemplatePkgs) {
    assert.equal(Object.prototype.hasOwnProperty.call(allDeps, unused), false, `Unused package must not remain in package.json: ${unused}`);
  }

  const viteCfg = fs.readFileSync(path.join(repoRoot, 'vite.config.ts'), 'utf8');
  assert.equal(viteCfg.includes('@vitejs/plugin-react'), false);
  assert.equal(viteCfg.includes('@tailwindcss/vite'), false);
  assert.ok(viteCfg.includes('createAutoAppVersionPlugin'));
  assert.ok(viteCfg.includes('copy-unbundled-src-assets'));

  const tsCfg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'tsconfig.json'), 'utf8'));
  assert.equal(tsCfg.compilerOptions?.jsx, undefined);

  const envExample = fs.readFileSync(path.join(repoRoot, '.env.example'), 'utf8');
  assert.equal(/^FIREBASE_API_KEY=/m.test(envExample), false);
  assert.ok(envExample.includes('DISABLE_HMR'));

  const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
  assert.equal(readme.includes('GHBanner'), false);
  assert.equal(readme.includes('ai.studio/apps'), false);
  assert.equal(/Set the `GEMINI_API_KEY`/i.test(readme), false);
  assert.ok(readme.includes('docs/project_spec.md'));
});

test('kiroku_engine.js and app_core.js enable @ts-check cleanly with tsconfig allowJs and ambient globals (B5)', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const tsCfg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'tsconfig.json'), 'utf8'));
  assert.equal(tsCfg.compilerOptions?.allowJs, true);
  assert.ok(Array.isArray(tsCfg.compilerOptions?.types) && tsCfg.compilerOptions.types.includes('node'));

  for (const file of ['kiroku_engine.js', 'app_core.js']) {
    const src = fs.readFileSync(path.join(repoRoot, file), 'utf8');
    assert.ok(/^\/\/\s*@ts-check\b/m.test(src.slice(0, 200)), `${file} must keep // @ts-check enabled`);
  }

  const globalsDts = fs.readFileSync(path.join(repoRoot, 'src', 'types', 'kiroku-globals.d.ts'), 'utf8');
  assert.ok(globalsDts.includes('declare const KirokuEngine'));
  assert.ok(globalsDts.includes('interface Window'));
});

test('buildFullBackupPayload builds clean version-4 JSON backup without mutating source items (B7)', () => {
  const srcItem = {
    id: 501,
    title: 'Ковбой Бибоп',
    category: 'Аниме',
    status: 'Просмотрено/Прочитано',
    watchedEps: 26,
    userId: 'uid_secret',
    _docId: 'uid_secret_501',
    dirty: true,
    badgeCharImg: 'https://img/spike.jpg',
    badgeCharName: 'Spike',
  };
  const payload = KirokuEngine.buildFullBackupPayload({
    items: [srcItem, { id: 502, title: 'Deleted', deleted: true }],
    profile: { name: 'Tester', acc: 3, theme: 'mocha', customLists: ['Избранное'] },
    view: 'list',
    cw: 240,
    nowIso: '2026-12-04T12:00:00.000Z',
  });

  assert.equal(payload.version, 4);
  assert.equal(payload.exportedAt, '2026-12-04T12:00:00.000Z');
  assert.equal(payload.profile.name, 'Tester');
  assert.equal(payload.profile.theme, 'mocha');
  assert.equal(payload.items.length, 1);
  assert.equal(payload.items[0].title, 'Ковбой Бибоп');
  assert.equal('userId' in payload.items[0], false);
  assert.equal('_docId' in payload.items[0], false);
  assert.equal('dirty' in payload.items[0], false);
  assert.equal('badgeCharImg' in payload.items[0], false);
  assert.equal(srcItem.dirty, true);
});

test('evaluateWeeklyAutoBackupPlan enforces cloud-sync readiness, 7-day cadence, and opt-in auto-download (B7)', () => {
  const dayMs = 24 * 60 * 60 * 1000;
  const now = 200 * dayMs;

  // Never snapshot before collection is loaded or cloud initial sync completes
  assert.equal(
    KirokuEngine.evaluateWeeklyAutoBackupPlan({ isLoaded: false, itemCount: 20, nowMs: now }).shouldSaveAutoSnapshot,
    false
  );
  assert.equal(
    KirokuEngine.evaluateWeeklyAutoBackupPlan({
      isLoaded: true,
      itemCount: 20,
      isCloudSession: true,
      initialSyncDone: false,
      nowMs: now,
    }).reason,
    'cloud_sync_pending'
  );

  // Ready and never backed up -> triggers snapshot immediately; auto-download only if enabled
  const firstPlan = KirokuEngine.evaluateWeeklyAutoBackupPlan({
    isLoaded: true,
    itemCount: 20,
    isCloudSession: true,
    initialSyncDone: true,
    lastAutoSnapshotTs: 0,
    lastManualBackupTs: 0,
    autoDownloadEnabled: false,
    nowMs: now,
  });
  assert.equal(firstPlan.shouldSaveAutoSnapshot, true);
  assert.equal(firstPlan.shouldAutoDownloadFile, false);

  // Manual backup 2 days ago keeps weekly auto-snapshot fresh
  const afterManual = KirokuEngine.evaluateWeeklyAutoBackupPlan({
    isLoaded: true,
    itemCount: 20,
    lastAutoSnapshotTs: 0,
    lastManualBackupTs: now - 2 * dayMs,
    autoDownloadEnabled: true,
    nowMs: now,
  });
  assert.equal(afterManual.shouldSaveAutoSnapshot, false);
  assert.equal(afterManual.shouldAutoDownloadFile, false);

  // 8 days elapsed -> triggers both weekly snapshot and opt-in auto-download
  const weeklyDue = KirokuEngine.evaluateWeeklyAutoBackupPlan({
    isLoaded: true,
    itemCount: 20,
    lastAutoSnapshotTs: now - 8 * dayMs,
    lastManualBackupTs: now - 10 * dayMs,
    autoDownloadEnabled: true,
    lastAutoDownloadTs: now - 8 * dayMs,
    nowMs: now,
  });
  assert.equal(weeklyDue.shouldSaveAutoSnapshot, true);
  assert.equal(weeklyDue.shouldAutoDownloadFile, true);
});

test('appendWeeklyAutoBackupSnapshot keeps max 3 newest snapshots and deduplicates rapid repeats, and snooze escalates at 30 days (B7)', () => {
  const dayMs = 24 * 60 * 60 * 1000;
  const now = 500 * dayMs;

  let ring: any[] = [];
  ring = KirokuEngine.appendWeeklyAutoBackupSnapshot(ring, { id: 'w1', ts: now - 21 * dayMs, count: 10, json: '{"a":1}' }, 3);
  ring = KirokuEngine.appendWeeklyAutoBackupSnapshot(ring, { id: 'w2', ts: now - 14 * dayMs, count: 15, json: '{"a":2}' }, 3);
  ring = KirokuEngine.appendWeeklyAutoBackupSnapshot(ring, { id: 'w3', ts: now - 7 * dayMs, count: 20, json: '{"a":3}' }, 3);
  ring = KirokuEngine.appendWeeklyAutoBackupSnapshot(ring, { id: 'w4', ts: now, count: 25, json: '{"a":4}' }, 3);
  assert.deepEqual(ring.map(s => s.id), ['w4', 'w3', 'w2']);

  // Duplicate within 60s replaces instead of bloating
  ring = KirokuEngine.appendWeeklyAutoBackupSnapshot(ring, { id: 'w4_dup', ts: now + 10000, count: 26, json: '{"a":5}' }, 3);
  assert.deepEqual(ring.map(s => s.id), ['w4_dup', 'w3', 'w2']);

  // Snooze hides for 7 days, wakes up early if +25 items added or if 30-day stale threshold is reached
  const until = KirokuEngine.computeBackupReminderSnoozeUntil(now, 7);
  assert.equal(
    KirokuEngine.isBackupReminderBannerDismissed({
      snoozedUntil: until,
      snoozedReason: 'many_new_items',
      snoozedAtItemCount: 50,
      currentReason: 'many_new_items',
      currentItemCount: 55,
      nowMs: now + 2 * dayMs,
    }),
    true
  );
  assert.equal(
    KirokuEngine.isBackupReminderBannerDismissed({
      snoozedUntil: until,
      snoozedReason: 'many_new_items',
      snoozedAtItemCount: 50,
      currentReason: 'stale_time',
      currentItemCount: 55,
      nowMs: now + 2 * dayMs,
    }),
    false
  );
  assert.equal(
    KirokuEngine.isBackupReminderBannerDismissed({
      snoozedUntil: until,
      snoozedReason: 'no_backup_yet',
      snoozedAtItemCount: 15,
      currentReason: 'no_backup_yet',
      currentItemCount: 40,
      nowMs: now + 2 * dayMs,
    }),
    false
  );

  // Purge plan cleans weekly auto-backup keys on wipe
  const purge = KirokuEngine.collectUserLocalCacheKeysToPurge('u_b7');
  assert.ok(purge.localStorageKeys.includes('weeklyAutoBackupMeta_u_b7'));
  assert.ok(purge.localStorageKeys.includes('lastBackup_u_b7'));
  assert.ok(purge.idbKeys.includes('weeklyAutoBackups_u_b7'));
});

test('buildPreOpSnapshotDescriptor prepares downloadable JSON snapshots for import_replace, dedup, and account_delete (B8)', () => {
  const fixedNow = Date.UTC(2026, 11, 4, 14, 0, 0);
  const sampleItems = [
    {
      id: 11,
      title: 'Стальной алхимик',
      category: 'Аниме',
      status: 'Просмотрено/Прочитано',
      userId: 'uid_abc',
      _docId: 'uid_abc_11',
      dirty: true,
    },
    { id: 12, title: 'Deleted entry', deleted: true },
  ];
  const sampleProfile = { name: 'Ed', customLists: ['Шедевры'] };

  const replaceSnap = KirokuEngine.buildPreOpSnapshotDescriptor({
    operationKey: 'import_replace',
    items: sampleItems,
    profile: sampleProfile,
    nowMs: fixedNow,
  });
  assert.equal(replaceSnap.available, true);
  assert.equal(replaceSnap.fileName, 'Kirokucho_PreImportReplace_2026-12-04.json');
  assert.equal(replaceSnap.itemCount, 1);
  assert.ok(replaceSnap.byteLength > 100);
  assert.ok(replaceSnap.sizeLabel.includes('Б') || replaceSnap.sizeLabel.includes('КБ'));
  const parsed = JSON.parse(replaceSnap.json);
  assert.equal(parsed.version, 4);
  assert.equal(parsed.items.length, 1);
  assert.equal('dirty' in parsed.items[0], false);
  assert.equal('_docId' in parsed.items[0], false);

  const dedupSnap = KirokuEngine.buildPreOpSnapshotDescriptor({
    operationKey: 'dedup',
    items: sampleItems,
    profile: sampleProfile,
    nowMs: fixedNow,
  });
  assert.equal(dedupSnap.fileName, 'Kirokucho_PreDedup_2026-12-04.json');

  const deleteSnapEmptyItemsWithProfile = KirokuEngine.buildPreOpSnapshotDescriptor({
    operationKey: 'account_delete',
    items: [],
    profile: { name: 'Ed', customLists: ['Избранное'] },
    nowMs: fixedNow,
  });
  assert.equal(deleteSnapEmptyItemsWithProfile.available, true);
  assert.equal(deleteSnapEmptyItemsWithProfile.fileName, 'Kirokucho_PreAccountDelete_2026-12-04.json');
});

test('computeImportDiffSummary isolates merge duplicates cleanly and supports replaceAll without mutating live items (B8)', () => {
  const liveItem: Record<string, any> = { id: 1, title: 'Евангелион', aniId: 30, tags: ['Меха'], lists: [] };
  const rawCandidates = [
    { title: 'Евангелион', aniId: 30, myNote: 'Классика' },
    { title: 'Триган', aniId: 6, status: 'В планах', needsReview: false },
  ];

  const findDup = (cand: any, pool: any[]) => pool.find(p => p.aniId === cand.aniId) || null;
  const mergeTwo = (base: any, inc: any) => ({ ...base, myNote: inc.myNote || base.myNote });

  const mergeDiff = KirokuEngine.computeImportDiffSummary({
    rawCandidates,
    currentItems: [liveItem],
    replaceAll: false,
    findDuplicateMatchFn: findDup,
    mergeTwoDuplicateItemsFn: mergeTwo,
  });
  assert.equal(mergeDiff.toAdd.length, 1);
  assert.equal(mergeDiff.toAdd[0].title, 'Триган');
  assert.equal(mergeDiff.duplicates.length, 1);
  assert.equal(mergeDiff.enrichedExisting.length, 1);
  assert.equal(liveItem.myNote, undefined);

  const replaceDiff = KirokuEngine.computeImportDiffSummary({
    rawCandidates,
    currentItems: [liveItem],
    replaceAll: true,
    findDuplicateMatchFn: findDup,
    mergeTwoDuplicateItemsFn: mergeTwo,
  });
  assert.equal(replaceDiff.toAdd.length, 2);
  assert.equal(replaceDiff.duplicates.length, 0);
});

test('versioned chunk prefix and doc ID helpers preserve legacy fallback and validate UID prefixes (B9)', () => {
  const revPrefix = KirokuEngine.buildChunkPrefixForRev('u_abc', 1733322000123);
  assert.equal(revPrefix, 'prof_col_u_abc_r1733322000123_');
  assert.equal(KirokuEngine.buildChunkPrefixForRev('u_abc', 0), 'prof_col_u_abc_');

  // Legacy absence/blank falls back to prof_col_{uid}_
  assert.equal(KirokuEngine.normalizeChunkPrefixForUid('u_abc', ''), 'prof_col_u_abc_');
  // Rejects foreign UID prefix injection
  assert.equal(KirokuEngine.normalizeChunkPrefixForUid('u_abc', 'prof_col_other_r100_'), 'prof_col_u_abc_');
  // Accepts valid revisioned prefix for owner UID
  assert.equal(KirokuEngine.normalizeChunkPrefixForUid('u_abc', revPrefix), revPrefix);

  assert.deepEqual(
    KirokuEngine.resolveActiveChunkDocIds({ uid: 'u_abc', chunkCount: 2, colChunkPrefix: '' }),
    ['prof_col_u_abc_0', 'prof_col_u_abc_1']
  );
  assert.deepEqual(
    KirokuEngine.resolveActiveChunkDocIds({ uid: 'u_abc', chunkCount: 2, colChunkPrefix: revPrefix }),
    ['prof_col_u_abc_r1733322000123_0', 'prof_col_u_abc_r1733322000123_1']
  );

  // Must match firestore.rules isChunkDocId regex
  const ruleRegex = /^prof_col_[a-zA-Z0-9_.:\-]+_[0-9]+$/;
  assert.equal(ruleRegex.test(`${revPrefix}0`), true);
  assert.equal(ruleRegex.test('prof_col_u_abc_0'), true);
});

test('selectActiveDiscoveredChunks isolates active pointer revision from stale or aborted orphan chunks (B9)', () => {
  const uid = 'u9';
  const oldRevChunks = [
    { id: 'prof_col_u9_0', data: { chunkIdx: 0, chunkTotal: 2, chunkRev: 1000, payloadJson: JSON.stringify([{ id: 1 }]) } },
    { id: 'prof_col_u9_1', data: { chunkIdx: 1, chunkTotal: 2, chunkRev: 1000, payloadJson: JSON.stringify([{ id: 2 }]) } },
  ];
  const newRevChunks = [
    { id: 'prof_col_u9_r2000_0', data: { chunkIdx: 0, chunkTotal: 1, chunkRev: 2000, payloadJson: JSON.stringify([{ id: 99 }]) } },
  ];
  const mixedEntries = [...oldRevChunks, ...newRevChunks];

  // When prof points to r2000, only r2000 is selected even if old unversioned chunks still exist
  const selectedNew = KirokuEngine.selectActiveDiscoveredChunks(
    mixedEntries,
    { colStorageV2: true, colChunkPrefix: 'prof_col_u9_r2000_', colChunkRev: 2000, colChunkCount: 1 },
    uid
  );
  assert.equal(selectedNew.length, 1);
  assert.equal(selectedNew[0].chunkRev, 2000);

  // When prof is still unversioned (e.g. Phase 1 aborted leaving orphan r2000), legacy chunks stay authoritative
  const selectedLegacy = KirokuEngine.selectActiveDiscoveredChunks(
    mixedEntries,
    { colStorageV2: true, colChunkPrefix: '', colChunkRev: 1000, colChunkCount: 2 },
    uid
  );
  assert.equal(selectedLegacy.length, 2);
  assert.equal(selectedLegacy.every((d: any) => d.chunkRev === 1000), true);

  // When prof metadata is missing, highest complete group wins and ignores incomplete orphan chunk
  const incompleteOrphan = [
    ...oldRevChunks,
    { id: 'prof_col_u9_r3000_0', data: { chunkIdx: 0, chunkTotal: 2, chunkRev: 3000, payloadJson: JSON.stringify([{ id: 500 }]) } },
  ];
  const selectedBest = KirokuEngine.selectActiveDiscoveredChunks(incompleteOrphan, null, uid);
  assert.equal(selectedBest.length, 2);
  assert.equal(selectedBest[0].chunkRev, 1000);
});

test('collectSupersededChunkDocIds, collectWipeTargetDocIds, and mergeProfileDocsForSync handle colChunkPrefix safely (B9)', () => {
  const superseded = KirokuEngine.collectSupersededChunkDocIds({
    uid: 'u7',
    activePrefix: 'prof_col_u7_r5000_',
    newChunkCount: 2,
    prevPrefix: 'prof_col_u7_r4000_',
    prevChunkCount: 3,
    discoveredChunkDocIds: ['prof_col_u7_0', 'prof_col_u7_r4000_0', 'prof_col_u7_r5000_0', 'prof_u7']
  });
  assert.equal(superseded.includes('prof_col_u7_r5000_0'), false);
  assert.equal(superseded.includes('prof_col_u7_r5000_1'), false);
  assert.equal(superseded.includes('prof_u7'), false);
  assert.equal(superseded.includes('prof_col_u7_0'), true);
  assert.equal(superseded.includes('prof_col_u7_r4000_0'), true);
  assert.equal(superseded.includes('prof_col_u7_r4000_2'), true);

  const wipeIds = KirokuEngine.collectWipeTargetDocIds({
    uid: 'u7',
    chunkCount: 2,
    chunkPrefix: 'prof_col_u7_r5000_',
    queriedDocIds: [],
    localItems: []
  });
  assert.deepEqual([...wipeIds], []);
  const candidates = KirokuEngine.collectLegacyWipeCandidates('u7', {
    colChunkCount: 2, colChunkPrefix: 'prof_col_u7_r5000_'
  }, []);
  assert.ok(candidates.includes('prof_col_u7_r5000_0'));
  assert.ok(candidates.includes('prof_col_u7_0'));

  const merged = KirokuEngine.mergeProfileDocsForSync(
    { name: 'LocalDirty', colChunkPrefix: 'prof_col_u7_r4000_' },
    { colStorageV2: true, colChunkPrefix: 'prof_col_u7_r5000_', colChunkCount: 2, colRev: 5000 },
    { hasLocalDirtyProf: true }
  );
  assert.equal(merged.profile.name, 'LocalDirty');
  assert.equal(merged.profile.colChunkPrefix, 'prof_col_u7_r5000_');
  assert.equal(merged.profile.colRev, 5000);
});

test('isRasterBase64DataUrl, parseBase64ImageDataUrl, and computeMediaFingerprintHex validate raster images while skipping SVGs and URLs (B10)', () => {
  const sampleJpg = 'data:image/jpeg;base64,' + Buffer.from('ABCD'.repeat(50)).toString('base64');
  const sampleWebp = 'data:image/webp;base64,' + Buffer.from('WXYZ'.repeat(50)).toString('base64');
  const svgFall = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"></svg>';

  assert.equal(KirokuEngine.isRasterBase64DataUrl(sampleJpg), true);
  assert.equal(KirokuEngine.isRasterBase64DataUrl(sampleWebp), true);
  assert.equal(KirokuEngine.isRasterBase64DataUrl(svgFall, 10), false);
  assert.equal(KirokuEngine.isRasterBase64DataUrl('https://firebasestorage.googleapis.com/v0/b/b/o/p?alt=media'), false);
  assert.equal(KirokuEngine.isRasterBase64DataUrl('data:image/jpeg;base64,abc', 256), false);

  const parsed = KirokuEngine.parseBase64ImageDataUrl(sampleJpg);
  assert.ok(parsed);
  assert.equal(parsed.mimeType, 'image/jpeg');
  assert.equal(parsed.ext, 'jpg');
  assert.equal(parsed.estimatedBytes, 200);

  const parsedWebp = KirokuEngine.parseBase64ImageDataUrl(sampleWebp);
  assert.equal(parsedWebp?.mimeType, 'image/webp');
  assert.equal(parsedWebp?.ext, 'webp');

  const fp1 = KirokuEngine.computeMediaFingerprintHex(sampleJpg);
  const fp2 = KirokuEngine.computeMediaFingerprintHex(sampleJpg);
  const fp3 = KirokuEngine.computeMediaFingerprintHex(sampleWebp);
  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fp3);
});

test('buildFirebaseStorageMediaPath, buildFirebaseStorageDownloadUrl, and extractFirebaseStorageObjectPath isolate paths per uid and round-trip cleanly (B10)', () => {
  const bucket = 'mymediatracker-6e179.firebasestorage.app';
  const coverPath = KirokuEngine.buildFirebaseStorageMediaPath({
    uid: 'user_123',
    kind: 'profile_cover',
    ext: 'jpg',
    fingerprint: 'abcd1234',
  });
  const posterPath = KirokuEngine.buildFirebaseStorageMediaPath({
    uid: 'user_123',
    kind: 'poster',
    itemId: '991/bad',
    ext: 'webp',
    fingerprint: 'ef5678',
  });
  assert.equal(coverPath, 'users/user_123/profile/cover_abcd1234.jpg');
  assert.equal(posterPath, 'users/user_123/posters/991_bad_ef5678.webp');

  const url = KirokuEngine.buildFirebaseStorageDownloadUrl(bucket, posterPath, 'tok-uuid-1');
  assert.equal(
    url,
    'https://firebasestorage.googleapis.com/v0/b/mymediatracker-6e179.firebasestorage.app/o/users%2Fuser_123%2Fposters%2F991_bad_ef5678.webp?alt=media&token=tok-uuid-1'
  );

  const extracted = KirokuEngine.extractFirebaseStorageObjectPath(url, bucket);
  assert.deepEqual(extracted, { bucket, path: posterPath });
  assert.equal(KirokuEngine.extractFirebaseStorageObjectPath(url, 'other-bucket.appspot.com'), null);
  assert.deepEqual(
    KirokuEngine.extractFirebaseStorageObjectPath(`gs://${bucket}/${coverPath}`, bucket),
    { bucket, path: coverPath }
  );
});

test('collectOwnedFirebaseStoragePaths, collectSupersededStorageUrls, and storage.rules isolate ownership and block invalid uploads (B10)', () => {
  const bucket = 'mymediatracker-6e179.firebasestorage.app';
  const cover1 = KirokuEngine.buildFirebaseStorageDownloadUrl(bucket, 'users/u1/profile/cover_old.jpg', 't1');
  const cover2 = KirokuEngine.buildFirebaseStorageDownloadUrl(bucket, 'users/u1/profile/cover_new.jpg', 't2');
  const avatar1 = KirokuEngine.buildFirebaseStorageDownloadUrl(bucket, 'users/u1/profile/avatar_a1.jpg', 't3');
  const poster1 = KirokuEngine.buildFirebaseStorageDownloadUrl(bucket, 'users/u1/posters/10_p1.jpg', 't4');
  const foreignPoster = KirokuEngine.buildFirebaseStorageDownloadUrl(bucket, 'users/other_uid/posters/99_p9.jpg', 't5');

  const owned = KirokuEngine.collectOwnedFirebaseStoragePaths(
    [{ id: 10, poster: poster1, posterFallbacks: [foreignPoster] }],
    { cover: cover2, avatar: avatar1 },
    'u1',
    bucket
  );
  assert.deepEqual(owned.sort(), [
    'users/u1/posters/10_p1.jpg',
    'users/u1/profile/avatar_a1.jpg',
    'users/u1/profile/cover_new.jpg',
  ]);

  const superseded = KirokuEngine.collectSupersededStorageUrls(
    [cover1, avatar1, foreignPoster],
    [cover2, avatar1],
    'u1',
    bucket
  );
  assert.deepEqual(superseded, [cover1]);

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const storageRules = fs.readFileSync(path.join(rootDir, 'storage.rules'), 'utf8');
  assert.match(storageRules, /match \/users\/\{userId\}\/\{allPaths=\*\*\}/);
  assert.match(storageRules, /request\.auth\.uid == userId/);
  assert.match(storageRules, /request\.resource\.size <= 2 \* 1024 \* 1024/);
  assert.match(storageRules, /contentType\.matches\('image\/\(jpeg\|jpg\|png\|webp\|gif\|avif\|bmp\)'\)/);
});

test('countDirtyItemsPure and buildSyncIndicatorRenderSignature handle edge cases and badge clamping (B11)', () => {
  assert.equal(KirokuEngine.countDirtyItemsPure(null as any), 0);
  assert.equal(KirokuEngine.countDirtyItemsPure([]), 0);
  assert.equal(
    KirokuEngine.countDirtyItemsPure([
      { id: 1, dirty: true },
      { id: 2, dirty: false },
      null,
      { id: 3, dirty: 1 },
      { id: 4 },
    ]),
    2
  );

  const s1 = KirokuEngine.buildSyncIndicatorRenderSignature({
    cls: 'sync warn clickable has-cnt',
    icon: '⏳',
    label: 'Отправить (3)',
    mobileBadgeCount: 3,
    tooltip: 'Подсказка',
    action: 'flush_pending',
  });
  const s2 = KirokuEngine.buildSyncIndicatorRenderSignature({
    cls: 'sync warn clickable has-cnt',
    icon: '⏳',
    label: 'Отправить (3)',
    mobileBadgeCount: 3,
    tooltip: 'Подсказка',
    action: 'flush_pending',
  });
  assert.equal(s1, s2);

  const s120 = KirokuEngine.buildSyncIndicatorRenderSignature({
    cls: 'sync warn clickable has-cnt',
    icon: '⏳',
    label: 'Отправить (120)',
    mobileBadgeCount: 120,
    tooltip: 'Подсказка',
    action: 'flush_pending',
  });
  const s999 = KirokuEngine.buildSyncIndicatorRenderSignature({
    cls: 'sync warn clickable has-cnt',
    icon: '⏳',
    label: 'Отправить (120)',
    mobileBadgeCount: 999,
    tooltip: 'Подсказка',
    action: 'flush_pending',
  });
  assert.equal(s120, s999);
  assert.ok(s120.includes('\x1f99+\x1f'));
  assert.notEqual(s1, s120);
});

test('resolveCloudStatusBannerState produces deterministic render signatures across all cloud/local/dismissed states (B11)', () => {
  const noUser = KirokuEngine.resolveCloudStatusBannerState({ hasUser: false });
  assert.equal(noUser.visible, false);
  assert.equal(noUser.renderSig, 'hidden');

  const localState = KirokuEngine.resolveCloudStatusBannerState({
    hasUser: true,
    isLocal: true,
    itemsCount: 12,
    canFlush: true,
    canBackup: true,
  });
  assert.equal(localState.visible, true);
  assert.equal(localState.mode, 'is-local');
  assert.equal(localState.dismissKey, 'local');
  assert.equal(localState.showBackup, true);
  assert.equal(localState.showDismiss, true);
  assert.equal(localState.showFlush, false);

  const dismissedLocal = KirokuEngine.resolveCloudStatusBannerState({
    hasUser: true,
    isLocal: true,
    itemsCount: 12,
    dismissedKey: 'local',
    canFlush: true,
    canBackup: true,
  });
  assert.equal(dismissedLocal.visible, false);
  assert.equal(dismissedLocal.renderSig, 'hidden');

  const loadingState = KirokuEngine.resolveCloudStatusBannerState({
    hasUser: true,
    isAuthOrInitialLoading: true,
    itemsCount: 5,
    canFlush: true,
    canBackup: true,
  });
  assert.equal(loadingState.visible, true);
  assert.equal(loadingState.dismissKey, 'initial_loading');
  assert.equal(loadingState.showBackup, false);
  assert.equal(loadingState.showDismiss, false);

  const quotaState = KirokuEngine.resolveCloudStatusBannerState({
    hasUser: true,
    isQuotaBlocked: true,
    cloudAccessError: 'resource-exhausted',
    cloudQuotaBlockedUntil: 1200000,
    itemsCount: 40,
    pendingTotal: 2,
    pendingBreakdown: '2 тайтла',
    canFlush: true,
    canBackup: true,
  });
  assert.equal(quotaState.visible, true);
  assert.equal(quotaState.mode, 'is-quota');
  assert.equal(quotaState.showRetry, true);
  assert.equal(quotaState.showBackup, true);
  assert.match(quotaState.desc, /40 тайтлов/);
  assert.match(quotaState.desc, /2 \(2 тайтла\)/);

  const offlineState = KirokuEngine.resolveCloudStatusBannerState({
    hasUser: true,
    isOnline: false,
    itemsCount: 0,
    pendingTotal: 1,
    canFlush: false,
    canBackup: true,
  });
  assert.equal(offlineState.visible, true);
  assert.equal(offlineState.mode, 'is-offline');
  assert.equal(offlineState.showRetry, false);
  assert.equal(offlineState.showBackup, false);
  assert.equal(offlineState.showDismiss, false);

  const pendingState = KirokuEngine.resolveCloudStatusBannerState({
    hasUser: true,
    isOnline: true,
    itemsCount: 10,
    pendingTotal: 3,
    pendingBreakdown: '3 тайтла',
    canFlush: true,
    canBackup: true,
  });
  assert.equal(pendingState.visible, true);
  assert.equal(pendingState.mode, 'is-pending');
  assert.equal(pendingState.showFlush, true);
  assert.equal(pendingState.showDismiss, true);

  const cleanOnline = KirokuEngine.resolveCloudStatusBannerState({
    hasUser: true,
    isOnline: true,
    itemsCount: 10,
    pendingTotal: 0,
    canFlush: true,
    canBackup: true,
  });
  assert.equal(cleanOnline.visible, false);
  assert.equal(cleanOnline.renderSig, 'hidden');
});

test('B12: resolveMassReplaceAvailability explains offline/quota/auth blocks and gates Скачать копию availability', () => {
  const nowMs = 1_700_000_000_000;

  const localAllowed = KirokuEngine.resolveMassReplaceAvailability({
    isCloudUser: false,
    isOnline: false,
    isQuotaBlocked: true,
    itemsCount: 5,
    nowMs,
  });
  assert.equal(localAllowed.available, true);
  assert.equal(localAllowed.reasonCode, 'ok');
  assert.equal(localAllowed.canDownloadCopy, true);
  assert.equal(localAllowed.downloadLabel, '⬇ Скачать копию');

  const cloudAllowed = KirokuEngine.resolveMassReplaceAvailability({
    isCloudUser: true,
    hasAuthUser: true,
    isOnline: true,
    isOfflineFallback: false,
    isQuotaBlocked: false,
    itemsCount: 12,
    nowMs,
  });
  assert.equal(cloudAllowed.available, true);
  assert.equal(cloudAllowed.reasonCode, 'ok');
  assert.equal(cloudAllowed.title, '');

  const quotaBlocked = KirokuEngine.resolveMassReplaceAvailability({
    isCloudUser: true,
    hasAuthUser: true,
    isOnline: true,
    isQuotaBlocked: true,
    quotaBlockedUntil: nowMs + 10 * 60_000,
    cloudAccessError: 'resource-exhausted',
    itemsCount: 25,
    nowMs,
  });
  assert.equal(quotaBlocked.available, false);
  assert.equal(quotaBlocked.reasonCode, 'quota');
  assert.match(quotaBlocked.title, /исчерпан лимит Firebase/i);
  assert.match(quotaBlocked.message, /пауза повтора ~10 мин\./);
  assert.match(quotaBlocked.toastMessage, /~10 мин\./);
  assert.equal(quotaBlocked.canDownloadCopy, true);

  const quotaFallbackHint = KirokuEngine.resolveMassReplaceAvailability({
    isCloudUser: true,
    hasAuthUser: true,
    isOnline: true,
    cloudAccessError: 'resource-exhausted',
    itemsCount: 3,
    nowMs,
  });
  assert.equal(quotaFallbackHint.available, false);
  assert.equal(quotaFallbackHint.reasonCode, 'quota');
  assert.match(quotaFallbackHint.message, /10:00–11:00 МСК/);

  const offlineBlocked = KirokuEngine.resolveMassReplaceAvailability({
    isCloudUser: true,
    hasAuthUser: true,
    isOnline: false,
    isOfflineFallback: false,
    itemsCount: 8,
    nowMs,
  });
  assert.equal(offlineBlocked.available, false);
  assert.equal(offlineBlocked.reasonCode, 'offline');
  assert.match(offlineBlocked.title, /нет подключения к интернету/);
  assert.match(offlineBlocked.toastMessage, /нет подключения к интернету/);
  assert.equal(offlineBlocked.canDownloadCopy, true);

  const fallbackBlocked = KirokuEngine.resolveMassReplaceAvailability({
    isCloudUser: true,
    hasAuthUser: true,
    isOnline: true,
    isOfflineFallback: true,
    itemsCount: 4,
    nowMs,
  });
  assert.equal(fallbackBlocked.available, false);
  assert.equal(fallbackBlocked.reasonCode, 'offline_fallback');
  assert.match(fallbackBlocked.title, /нет связи с сервером Firebase/);
  assert.equal(fallbackBlocked.canDownloadCopy, true);

  const noAuthBlocked = KirokuEngine.resolveMassReplaceAvailability({
    isCloudUser: true,
    hasAuthUser: false,
    isOnline: true,
    isOfflineFallback: false,
    itemsCount: 0,
    nowMs,
  });
  assert.equal(noAuthBlocked.available, false);
  assert.equal(noAuthBlocked.reasonCode, 'no_auth');
  assert.match(noAuthBlocked.title, /облачная сессия ещё не активна/);
  assert.equal(noAuthBlocked.canDownloadCopy, false);
});

test('B13: parseRememberedTmdbMirrorEntry & serializeRememberedTmdbMirrorEntry validate TTL and allowed routes', () => {
  const nowMs = 1_700_000_000_000;
  const serialized = KirokuEngine.serializeRememberedTmdbMirrorEntry(
    { id: 'cub_red', kind: 'mirror', latencyMs: 118.4, updatedAt: nowMs - 1000 },
    nowMs
  );
  const parsed = KirokuEngine.parseRememberedTmdbMirrorEntry(serialized, ['direct', 'cub_red', 'cub_black'], { nowMs });
  assert.ok(parsed);
  assert.equal(parsed.id, 'cub_red');
  assert.equal(parsed.latencyMs, 118);

  // Expired (> 7 days) returns null
  const expired = KirokuEngine.parseRememberedTmdbMirrorEntry(
    serialized,
    ['direct', 'cub_red'],
    { nowMs: nowMs + KirokuEngine.TMDB_MIRROR_PERSIST_TTL_MS + 10_000 }
  );
  assert.equal(expired, null);

  // Disallowed ID returns null
  assert.equal(
    KirokuEngine.parseRememberedTmdbMirrorEntry(serialized, ['direct', 'cub_black'], { nowMs }),
    null
  );

  // Legacy plain string support
  const legacyImg = KirokuEngine.parseRememberedTmdbMirrorEntry('IMAGETMDB.CUB.RED', KirokuEngine.TMDB_IMAGE_MIRROR_HOSTS, { nowMs });
  assert.ok(legacyImg);
  assert.equal(legacyImg.id, 'imagetmdb.cub.red');
});

test('B13: createTmdbMirrorHealthMonitor & formatTmdbMirrorDiagnosticsSummaryRu track working mirror, failover, and unofficial status', () => {
  const nowMs = 1_700_000_000_000;
  const mon = KirokuEngine.createTmdbMirrorHealthMonitor({
    routes: [
      { id: 'direct', origin: 'https://api.themoviedb.org/3', kind: 'direct', official: true },
      { id: 'cub_red', origin: 'https://apitmdb.cub.red/3', kind: 'mirror', official: false },
      { id: 'cub_black', origin: 'https://apitmdb.cub.black/3', kind: 'mirror', official: false }
    ],
    cooldownMs: 120_000
  });

  // Direct fails, unofficial mirrors respond at different latencies
  mon.recordFailure('direct', 'таймаут', nowMs);
  mon.recordSuccess('cub_black', 260, nowMs + 10, { promotePreferred: false });
  mon.recordSuccess('cub_red', 95, nowMs + 20, { promotePreferred: false });

  const bestId = mon.chooseBestWorkingId(nowMs + 25);
  assert.equal(bestId, 'cub_red');
  mon.setPreferredId(bestId, { latencyMs: 95, updatedAt: nowMs + 25 });

  const summary = mon.getSummary(nowMs + 30);
  assert.equal(summary.preferredId, 'cub_red');
  assert.equal(summary.hasWorkingOfficial, false);
  assert.equal(summary.activeFallbackOnly, true);
  assert.equal(summary.onlineCount, 2);
  assert.equal(summary.blockedCount, 1);

  const imgMon = KirokuEngine.createTmdbMirrorHealthMonitor({
    routes: ['wsrv.nl', 'imagetmdb.com'].map(id => ({ id })),
  });
  imgMon.recordSuccess('imagetmdb.com', 82, nowMs + 40, { promotePreferred: true });
  const diag = KirokuEngine.formatTmdbMirrorDiagnosticsSummaryRu(summary, imgMon.getSummary(nowMs + 40));
  assert.equal(diag.ok, true);
  assert.equal(diag.warnOnlyUnofficial, true);
  assert.equal(diag.statusBadge, '⚠ Неофиц. зеркало');
  assert.match(diag.shortDetail, /apitmdb\.cub\.red/);
  assert.match(diag.shortDetail, /imagetmdb\.com/);
  assert.match(diag.noteText, /неофициальное зеркало/);

  // Preferred mirror fails -> automatically demotes to next working mirror
  mon.recordFailure('cub_red', 'HTTP 502', nowMs + 100);
  const afterFailSummary = mon.getSummary(nowMs + 105);
  assert.equal(afterFailSummary.preferredId, 'cub_black');

  // Official direct recovers -> official route wins
  mon.recordSuccess('direct', 140, nowMs + 200);
  assert.equal(mon.chooseBestWorkingId(nowMs + 205), 'direct');
  mon.setPreferredId('direct');
  const officialDiag = KirokuEngine.formatTmdbMirrorDiagnosticsSummaryRu(
    mon.getSummary(nowMs + 210),
    imgMon.getSummary(nowMs + 210)
  );
  assert.equal(officialDiag.warnOnlyUnofficial, false);
  assert.equal(officialDiag.statusBadge, '✓ ОК');
});

test('B14: normalizeCloudRetrySettings & computeNextFirestoreQuotaResetMs parse custom delays/cooldown and compute reset hour', () => {
  // Defaults preserve original 3, 10, 30, 60s & 15 min + waitUntilResetHour=true
  const defaults = KirokuEngine.normalizeCloudRetrySettings();
  assert.deepEqual(defaults.initialRetryDelaysMs, [3000, 10000, 30000, 60000]);
  assert.equal(defaults.retryDelaysSecText, '3, 10, 30, 60');
  assert.equal(defaults.quotaCooldownMinutes, 15);
  assert.equal(defaults.quotaCooldownMs, 15 * 60 * 1000);
  assert.equal(defaults.waitUntilResetHour, true);
  assert.equal(defaults.resetHourMode, 'pacific');
  assert.equal(defaults.resetHourMsk, 11);

  // Custom text delays + clamping + custom cooldown + fixed MSK reset hour
  const custom = KirokuEngine.normalizeCloudRetrySettings({
    retryDelaysSecText: '5, 20; 90 99999 -4',
    quotaCooldownMinutes: 45,
    waitUntilResetHour: false,
    resetHourMode: 'msk',
    resetHourMsk: 10,
    updatedAt: 123456
  });
  assert.deepEqual(custom.initialRetryDelaysMs, [5000, 20000, 90000, 3600000]);
  assert.equal(custom.retryDelaysSecText, '5, 20, 90, 3600');
  assert.equal(custom.quotaCooldownMinutes, 45);
  assert.equal(custom.quotaCooldownMs, 45 * 60 * 1000);
  assert.equal(custom.waitUntilResetHour, false);
  assert.equal(custom.resetHourMode, 'msk');
  assert.equal(custom.resetHourMsk, 10);

  // Pacific winter PST (Dec 6 2026 12:00 UTC = 15:00 MSK = 04:00 PST) -> next reset 08:02 UTC (11:02 MSK)
  const winterNow = Date.UTC(2026, 11, 6, 12, 0, 0);
  const winterReset = KirokuEngine.computeNextFirestoreQuotaResetMs({
    nowMs: winterNow,
    resetHourMode: 'pacific'
  });
  assert.equal(winterReset.resetAtMs, Date.UTC(2026, 11, 7, 8, 2, 0));
  assert.equal(winterReset.labelMsk, '11:02 МСК');

  // Pacific summer PDT (Jul 10 2026 12:00 UTC = 15:00 MSK = 05:00 PDT) -> next reset 07:02 UTC (10:02 MSK)
  const summerNow = Date.UTC(2026, 6, 10, 12, 0, 0);
  const summerReset = KirokuEngine.computeNextFirestoreQuotaResetMs({
    nowMs: summerNow,
    resetHourMode: 'pacific'
  });
  assert.equal(summerReset.resetAtMs, Date.UTC(2026, 6, 11, 7, 2, 0));
  assert.equal(summerReset.labelMsk, '10:02 МСК');

  // Explicit MSK reset hour: 09:00 MSK (06:00 UTC) when now is 07:30 UTC (10:30 MSK) -> tomorrow 06:02 UTC (09:02 MSK)
  const mskReset = KirokuEngine.computeNextFirestoreQuotaResetMs({
    nowMs: Date.UTC(2026, 6, 10, 7, 30, 0),
    resetHourMode: 'msk',
    resetHourMsk: 9
  });
  assert.equal(mskReset.resetAtMs, Date.UTC(2026, 6, 11, 6, 2, 0));
  assert.equal(mskReset.labelMsk, '09:02 МСК');
});

test('B14: resolveQuotaBlockedUntilMs pauses until known reset hour when enabled and honors custom cooldown when disabled', () => {
  const nowMs = Date.UTC(2026, 11, 6, 12, 0, 0);
  const resetPlan = KirokuEngine.resolveQuotaBlockedUntilMs({
    nowMs,
    settings: {
      quotaCooldownMinutes: 15,
      waitUntilResetHour: true,
      resetHourMode: 'pacific'
    }
  });
  assert.equal(resetPlan.mode, 'until_reset');
  assert.equal(resetPlan.blockedUntilMs, Date.UTC(2026, 11, 7, 8, 2, 0));
  assert.equal(resetPlan.labelMsk, '11:02 МСК');

  const cooldownPlan = KirokuEngine.resolveQuotaBlockedUntilMs({
    nowMs,
    settings: {
      quotaCooldownMinutes: 25,
      waitUntilResetHour: false
    }
  });
  assert.equal(cooldownPlan.mode, 'cooldown');
  assert.equal(cooldownPlan.blockedUntilMs, nowMs + 25 * 60 * 1000);

  // Banner & mass replace show exact wait-until-reset clock time without short retry spam
  const banner = KirokuEngine.resolveCloudStatusBannerState({
    hasUser: true,
    isQuotaBlocked: true,
    cloudAccessError: 'resource-exhausted',
    cloudQuotaBlockedUntil: resetPlan.blockedUntilMs,
    itemsCount: 18,
    nowMs
  });
  assert.match(banner.desc, /автоповтор отключён до сброса квоты/);
  assert.match(banner.desc, /11:02 МСК/);

  const replaceState = KirokuEngine.resolveMassReplaceAvailability({
    isCloudUser: true,
    hasAuthUser: true,
    isOnline: true,
    isQuotaBlocked: true,
    quotaBlockedUntil: resetPlan.blockedUntilMs,
    itemsCount: 10,
    nowMs
  });
  assert.equal(replaceState.available, false);
  assert.match(replaceState.message, /11:02 МСК/);

  // computeInitialCloudNextDelayMs waits cleanly past reset without overflowing 32-bit timer cap
  const nextDelay = KirokuEngine.computeInitialCloudNextDelayMs({
    attemptIndex: 0,
    quotaBlockedUntil: resetPlan.blockedUntilMs,
    nowMs,
    delays: [5000, 15000]
  });
  assert.equal(nextDelay, (resetPlan.blockedUntilMs - nowMs) + 1000);
});

test('transliterateRuToLatVariants & buildFuzzySearchProbeTerms handle Featherine phonetic spellings and Russian typos', () => {
  const latFull = KirokuEngine.transliterateRuToLatVariants('Фезарин Августус Аврора');
  assert.ok(latFull.some(v => v.includes('featherine') && v.includes('aurora')));

  const exactFez = KirokuEngine.buildFuzzySearchProbeTerms('Фезарин Августус Аврора', { maxProbes: 5 });
  assert.ok(exactFez.exactVariants.includes('фезерин'));
  assert.ok(exactFez.exactVariants.some(v => v.includes('featherine')));

  const fizarin = KirokuEngine.buildFuzzySearchProbeTerms('физарин', { maxProbes: 5 });
  assert.ok(fizarin.exactVariants.includes('фезарин'));
  assert.ok(fizarin.exactVariants.includes('featherine'));
  assert.ok(fizarin.exactVariants.includes('фезерин'));

  const dizarin = KirokuEngine.buildFuzzySearchProbeTerms('дизарин', { maxProbes: 5 });
  assert.ok(dizarin.fuzzyProbes.includes('зерин'));
  assert.ok(dizarin.fuzzyProbes.includes('езерин'));
  assert.ok(dizarin.latProbes.includes('therin'));

  const naruta = KirokuEngine.buildFuzzySearchProbeTerms('нарута', { maxProbes: 5 });
  assert.ok(naruta.fuzzyProbes.includes('нарут'));
});

test('computePhoneticEditSimilarity & scoreFuzzyQueryMatch prefer Фезерина Август Аврора over Зарина for дизарин', () => {
  const featherineScore = KirokuEngine.scoreFuzzyQueryMatch('дизарин', [
    'Фезерина Август Аврора',
    'Featherine Augustus Aurora'
  ]);
  const zarinaScore = KirokuEngine.scoreFuzzyQueryMatch('дизарин', ['Зарина', 'Zarina']);

  assert.equal(featherineScore.isFuzzy, true);
  assert.ok(featherineScore.score >= 0.72, `expected >= 0.72, got ${featherineScore.score}`);
  assert.ok(
    featherineScore.score > zarinaScore.score + 0.08,
    `expected Featherine (${featherineScore.score}) to outrank Zarina (${zarinaScore.score})`
  );

  const fizarinMatch = KirokuEngine.scoreFuzzyQueryMatch('физарин', [
    'Фезерина Август Аврора',
    'Featherine Augustus Aurora'
  ]);
  assert.ok(fizarinMatch.score >= 0.85, `expected >= 0.85, got ${fizarinMatch.score}`);

  const narutoMatch = KirokuEngine.scoreFuzzyQueryMatch('нарута', ['Наруто', 'Naruto']);
  assert.ok(narutoMatch.score >= 0.85);
});

test('rankCatalogCharacterMatches deduplicates AniList + Shikimori records and preserves Russian name and source work', () => {
  const shikiHit = {
    name: 'Фезерина Август Аврора',
    enName: 'Featherine Augustus Aurora',
    role: 'MAIN',
    img: 'https://shikimori.io/uploads/poster/characters/36061/main.webp',
    shikiCharId: 36061,
    malCharId: 36061,
    aniCharId: 0,
    favourites: 0
  };
  const aniHit = {
    name: 'Featherine Augustus Aurora',
    enName: 'Featherine Augustus Aurora',
    role: 'MAIN',
    img: 'https://s4.anilist.co/file/anilistcdn/character/large/n36061.png',
    aniCharId: 36061,
    shikiCharId: 0,
    malCharId: 0,
    favourites: 218,
    sourceTitle: 'Когда плачут чайки: Крах',
    sourceTitleEn: 'Umineko no Naku Koro ni Chiru',
    sourceCat: 'Манга',
    sourceMal: '79993'
  };
  const unrelated = {
    name: 'Зарина',
    enName: 'Zarina',
    role: 'SUP',
    aniCharId: 999999,
    favourites: 1
  };
  const kazarina = {
    name: 'Казарина',
    enName: 'Kazarina',
    role: 'SUP',
    shikiCharId: 50001,
    favourites: 0
  };
  const katherine = {
    name: 'Evangeline Athanasia Katherine McDowell',
    enName: 'Evangeline Athanasia Katherine McDowell',
    role: 'MAIN',
    aniCharId: 11264,
    favourites: 1800,
    sourceTitle: 'UQ Holder!'
  };

  const ranked = KirokuEngine.rankCatalogCharacterMatches([katherine, kazarina, aniHit, shikiHit, unrelated], 'дизарин', {
    minScore: 0.62,
    limit: 10
  });
  assert.ok(ranked.length >= 2);
  assert.equal(ranked[0].aniCharId, 36061);
  assert.equal(ranked[0].shikiCharId, 36061);
  assert.equal(ranked[0].name, 'Фезерина Август Аврора');
  assert.equal(ranked[0].sourceTitle, 'Когда плачут чайки: Крах');
  assert.equal(ranked[0].matchedViaFuzzy, true);
});

test('buildDidYouMeanSuggestions hides when direct hit exists and returns fuzzy suggestions on typos', () => {
  const direct = KirokuEngine.buildDidYouMeanSuggestions({
    query: 'Наруто',
    titles: [{ title: 'Наруто', en: 'Naruto', category: 'Аниме' }],
    characters: []
  });
  assert.deepEqual(direct, []);

  const charTypo = KirokuEngine.buildDidYouMeanSuggestions({
    query: 'дизарин',
    characters: [
      {
        name: 'Фезерина Август Аврора',
        enName: 'Featherine Augustus Aurora',
        sourceTitle: 'Когда плачут чайки: Крах'
      }
    ],
    titles: []
  });
  assert.equal(charTypo.length, 1);
  assert.equal(charTypo[0].kind, 'character');
  assert.equal(charTypo[0].label, 'Фезерина Август Аврора');

  const titleTypo = KirokuEngine.buildDidYouMeanSuggestions({
    query: 'нарута',
    characters: [],
    titles: [
      { title: 'Нарутару', en: 'Narutaru', category: 'Аниме' },
      { title: 'Наруто', en: 'Naruto', category: 'Аниме' }
    ]
  });
  assert.ok(titleTypo.length >= 1);
  assert.equal(titleTypo[0].kind, 'title');
  assert.equal(titleTypo[0].label, 'Наруто');
});

test('mergeCatalogCharacterLists rescues manga characters omitted by AniList pagination/idMal mismatch (Umineko Chiru 79993)', () => {
  const aniItems = Array.from({ length: 25 }, (_, i) => ({
    name: `Ani Char ${i + 1}`,
    enName: `Ani Char ${i + 1}`,
    role: i < 2 ? 'MAIN' : 'SUP',
    img: `https://example.com/a${i}.jpg`,
    vaName: '',
    vaImg: '',
    isLiveActor: false,
    aniCharId: 1000 + i,
    shikiCharId: 0
  }));
  const shikiRoles = [
    {
      rolesEn: ['Supporting'],
      character: {
        id: '36061',
        name: 'Featherine Augustus Aurora',
        russian: 'Фезерина Август Аврора',
        poster: {
          originalUrl: 'https://shikimori.io/uploads/poster/characters/36061/orig.jpg',
          mainUrl: 'https://shikimori.io/uploads/poster/characters/36061/main.webp'
        }
      }
    },
    ...Array.from({ length: 12 }, (_, idx) => ({
      rolesEn: ['Supporting'],
      character: {
        id: String(2000 + idx),
        name: `Shiki Extra ${idx + 1}`,
        russian: `Сики Персонаж ${idx + 1}`,
        poster: { mainUrl: `https://shikimori.io/p/${idx}.webp` }
      }
    }))
  ];

  const merged = KirokuEngine.mergeCatalogCharacterLists(aniItems, shikiRoles, { maxItems: 80 });
  assert.equal(merged.length, 38);
  const featherine = merged.find(c => c.shikiCharId === 36061);
  assert.ok(featherine, 'Featherine from Shikimori characterRoles must be included beyond AniList 25 cap');
  assert.equal(featherine.name, 'Фезерина Август Аврора');
  assert.equal(featherine.enName, 'Featherine Augustus Aurora');
  assert.equal(featherine.img, 'https://shikimori.io/uploads/poster/characters/36061/orig.jpg');
});

test('classifyFranchiseRelationMediaBucket distinguishes anime, manga/ranobe, and live-action/TMDB', () => {
  assert.equal(KirokuEngine.classifyFranchiseRelationMediaBucket({ node: { type: 'ANIME', format: 'TV' } }), 'anime');
  assert.equal(KirokuEngine.classifyFranchiseRelationMediaBucket({ node: { type: 'ANIME', format: 'MOVIE' } }), 'anime');
  assert.equal(KirokuEngine.classifyFranchiseRelationMediaBucket({ node: { type: 'MANGA', format: 'MANGA' } }), 'manga');
  assert.equal(KirokuEngine.classifyFranchiseRelationMediaBucket({ node: { type: 'MANGA', format: 'NOVEL' } }), 'manga');
  assert.equal(KirokuEngine.classifyFranchiseRelationMediaBucket({ category: 'Аниме' }), 'anime');
  assert.equal(KirokuEngine.classifyFranchiseRelationMediaBucket({ category: 'Манга' }), 'manga');
  assert.equal(KirokuEngine.classifyFranchiseRelationMediaBucket({ category: 'Ранобэ' }), 'manga');
  assert.equal(KirokuEngine.classifyFranchiseRelationMediaBucket({ category: 'Фильм', isTmdbAnime: true }), 'other');
  assert.equal(KirokuEngine.classifyFranchiseRelationMediaBucket({ node: { type: 'TMDB_SEASON', seasonNumber: 2 } }), 'other');
  assert.equal(KirokuEngine.classifyFranchiseRelationMediaBucket({ node: { type: 'TMDB_MOVIE', format: 'MOVIE' } }), 'other');
});

test('partitionFranchiseRelations separates anime and manga into independent sorted lists with independent step numbering', () => {
  const mixedEdges = [
    { relationType: 'ADAPTATION', node: { id: 101, type: 'MANGA', format: 'MANGA', title: { romaji: 'Original Manga' }, startDate: { year: 2009 } } },
    { relationType: 'SEQUEL', node: { id: 202, type: 'ANIME', format: 'TV', title: { romaji: 'Season 2' }, startDate: { year: 2017 } } },
    { relationType: 'PREQUEL', node: { id: 201, type: 'ANIME', format: 'TV', title: { romaji: 'Season 1' }, startDate: { year: 2013 } } },
    { relationType: 'SPIN_OFF', node: { id: 102, type: 'MANGA', format: 'NOVEL', title: { romaji: 'Spin-off LN' }, startDate: { year: 2014 } } },
    { relationType: 'SIDE_STORY', node: { id: 203, type: 'ANIME', format: 'OVA', title: { romaji: 'Special OVA' }, startDate: { year: 2013 } } }
  ];

  const animePagePart = KirokuEngine.partitionFranchiseRelations(mixedEdges, { currentCategory: 'Аниме' });
  assert.equal(animePagePart.hasSplit, true);
  assert.equal(animePagePart.defaultTab, 'anime');
  assert.equal(animePagePart.animeCount, 3);
  assert.equal(animePagePart.mangaCount, 2);
  assert.equal(animePagePart.mangaTabLabel, 'Манга и ранобэ');
  assert.deepEqual(
    animePagePart.anime.map(x => [x.stepNumber, x.edge.node.id]),
    [[1, 201], [2, 203], [3, 202]]
  );
  assert.deepEqual(
    animePagePart.manga.map(x => [x.stepNumber, x.edge.node.id]),
    [[1, 101], [2, 102]]
  );
  assert.deepEqual(
    animePagePart.tabs.map(t => [t.key, t.count]),
    [['anime', 3], ['manga', 2], ['all', 5]]
  );

  const mangaPagePart = KirokuEngine.partitionFranchiseRelations(mixedEdges, { currentCategory: 'Манга' });
  assert.equal(mangaPagePart.defaultTab, 'manga');

  const animeOnlyPart = KirokuEngine.partitionFranchiseRelations(mixedEdges.filter(e => e.node.type === 'ANIME'), { currentCategory: 'Аниме' });
  assert.equal(animeOnlyPart.hasSplit, false);
  assert.equal(animeOnlyPart.tabs.length, 0);
  assert.equal(animeOnlyPart.animeCount, 3);
  assert.equal(animeOnlyPart.defaultTab, 'anime');

  const tmdbSeasonPart = KirokuEngine.partitionFranchiseRelations([
    { relationType: 'TV_SEASON', node: { type: 'TMDB_SEASON', seasonNumber: 2 } },
    { relationType: 'TV_SEASON', node: { type: 'TMDB_SEASON', seasonNumber: 1 } }
  ], { isTvSeasons: true });
  assert.equal(tmdbSeasonPart.hasSplit, false);
  assert.deepEqual(tmdbSeasonPart.other.map(x => x.stepNumber), [1, 2]);
});

test('partitionFranchisePartsForModal separates mixed anime/manga parts cleanly and preserves single-medium kickers', () => {
  const animeOnly = KirokuEngine.partitionFranchisePartsForModal([
    { id: 1, title: 'Part 1', category: 'Аниме' },
    { id: 2, title: 'Part 2', category: 'Аниме' }
  ]);
  assert.equal(animeOnly.hasSplit, false);
  assert.equal(animeOnly.modalKicker, '🎬 Аниме-франшиза');

  const mangaOnly = KirokuEngine.partitionFranchisePartsForModal([
    { id: 1, title: 'Manga 1', category: 'Манга' },
    { id: 2, title: 'Manga 2', category: 'Манга' }
  ]);
  assert.equal(mangaOnly.hasSplit, false);
  assert.equal(mangaOnly.modalKicker, '📖 Манга-франшиза');

  const mixed = KirokuEngine.partitionFranchisePartsForModal([
    { id: 1, title: 'Anime 1', category: 'Аниме' },
    { id: 2, title: 'Manga 1', category: 'Манга' },
    { id: 3, title: 'Anime 2', category: 'Аниме' }
  ]);
  assert.equal(mixed.hasSplit, true);
  assert.equal(mixed.modalKicker, '📚 Франшиза');
  assert.equal(mixed.animeEntries.length, 2);
  assert.equal(mixed.mangaEntries.length, 1);
  assert.deepEqual(mixed.animeEntries.map(x => x.stepNumber), [1, 2]);
  assert.deepEqual(mixed.mangaEntries.map(x => x.stepNumber), [1]);
  assert.deepEqual(mixed.tabs.map(t => t.key), ['anime', 'manga', 'all']);
});

test('extractShikimoriFranchiseTargets picks anime and manga slugs while excluding character/other crossovers and extracts fallback MAL IDs', () => {
  const reZeroNode = {
    kind: 'tv',
    franchise: 're_zero',
    related: [
      { relationKind: 'character', anime: { franchise: 'isekai_quartet' } },
      { relationKind: 'other', manga: { franchise: 'some_crossover' } },
      { relationKind: 'adaptation', manga: { franchise: 're_zero_kara_hajimeru_isekai_seikatsu' } }
    ]
  };
  const rzTargets = KirokuEngine.extractShikimoriFranchiseTargets(reZeroNode, []);
  assert.deepEqual(rzTargets.slugs, ['re_zero', 're_zero_kara_hajimeru_isekai_seikatsu']);
  assert.equal(rzTargets.slugs.includes('isekai_quartet'), false);
  assert.equal(rzTargets.slugs.includes('some_crossover'), false);
  assert.equal(rzTargets.animeSlug, 're_zero');
  assert.equal(rzTargets.mangaSlug, 're_zero_kara_hajimeru_isekai_seikatsu');

  // When AniList entry has idMal: null (e.g. SBR 4th-6th STAGE), shNode is null and fallback MAL IDs come from direct edges
  const sbrSeedEdges = [
    { relationType: 'CHARACTER', node: { id: 999, idMal: 99999, type: 'ANIME' } },
    { relationType: 'PREQUEL', node: { id: 210482, idMal: 61469, type: 'ANIME' } },
    { relationType: 'ADAPTATION', node: { id: 31706, idMal: 1706, type: 'MANGA' } }
  ];
  const sbrTargets = KirokuEngine.extractShikimoriFranchiseTargets(null, sbrSeedEdges);
  assert.deepEqual(sbrTargets.slugs, []);
  assert.equal(sbrTargets.fallbackAnimeMalId, 61469);
  assert.equal(sbrTargets.fallbackMangaMalId, 1706);
});

test('mergeFranchiseRelationEdges merges full universe parts without collapsing distinct AniList stages sharing idMal or duplicating self', () => {
  const primaryEdges = [
    {
      relationType: 'ADAPTATION',
      node: { id: 31706, idMal: 1706, type: 'MANGA', format: 'MANGA', title: { romaji: 'Steel Ball Run', english: 'JoJo Part 7: Steel Ball Run' }, startDate: { year: 2004 }, averageScore: 92, coverImage: { large: 'https://ani/sbr-manga.jpg' } }
    },
    {
      relationType: 'PREQUEL',
      node: { id: 190327, idMal: 61469, type: 'ANIME', format: 'ONA', title: { romaji: 'Steel Ball Run - 1st STAGE', english: 'STEEL BALL RUN 1st STAGE' }, startDate: { year: 2026 }, averageScore: 87, coverImage: { large: 'https://ani/1st.jpg' } }
    },
    {
      relationType: 'SEQUEL',
      node: { id: 220622, idMal: 0, type: 'ANIME', format: 'ONA', title: { romaji: 'Steel Ball Run - 4th-6th STAGE', english: 'STEEL BALL RUN 4th - 6th STAGE' }, startDate: { year: 2027 }, coverImage: { large: 'https://ani/4th.jpg' } }
    }
  ];
  const universeEdges = [
    // Self entry on Shikimori (same idMal 61469, ani id 0) must be excluded, while 1st STAGE (190327) stays
    {
      relationType: 'FRANCHISE_PART',
      node: { id: 0, idMal: 61469, type: 'ANIME', format: 'ONA', title: { russian: 'Невероятные приключения ДжоДжо: Стальной шар', english: 'Невероятные приключения ДжоДжо: Стальной шар', romaji: 'Steel Ball Run' }, startDate: { year: 2026 } }
    },
    // Same SBR Manga from Shikimori should merge into ADAPTATION edge (keep ADAPTATION, upgrade Russian title)
    {
      relationType: 'FRANCHISE_PART',
      node: { id: 0, idMal: 1706, type: 'MANGA', format: 'MANGA', title: { russian: 'ДжоДжо: Гонка «Стальной шар»', english: 'ДжоДжо: Гонка «Стальной шар»', romaji: 'Steel Ball Run' }, startDate: { year: 2004 }, coverImage: { large: 'https://shiki/sbr.jpg' } }
    },
    // Earlier & later JoJo parts from universe expansion
    {
      relationType: 'FRANCHISE_PART',
      node: { id: 0, idMal: 14719, type: 'ANIME', format: 'TV', title: { russian: 'Невероятные приключения ДжоДжо (2012)', english: 'Невероятные приключения ДжоДжо (2012)', romaji: 'JoJo (2012)' }, startDate: { year: 2012 }, averageScore: 79 }
    },
    {
      relationType: 'FRANCHISE_PART',
      node: { id: 0, idMal: 1517, type: 'MANGA', format: 'MANGA', title: { russian: 'Призрачная кровь', english: 'Призрачная кровь', romaji: 'Phantom Blood' }, startDate: { year: 1986 }, averageScore: 76 }
    },
    {
      relationType: 'FRANCHISE_PART',
      node: { id: 0, idMal: 139629, type: 'MANGA', format: 'MANGA', title: { russian: 'ДжоДжоЗемли', english: 'ДжоДжоЗемли', romaji: 'The JOJOLands' }, startDate: { year: 2023 }, averageScore: 84 }
    }
  ];

  const merged = KirokuEngine.mergeFranchiseRelationEdges(primaryEdges, universeEdges, {
    currentAniId: 210482,
    currentMalId: 61469,
    currentType: 'ANIME',
    currentTitles: ['Steel Ball Run - 2nd & 3rd STAGE', 'STEEL BALL RUN 2nd - 3rd STAGE']
  });

  // 1st STAGE (190327), 4th-6th STAGE (220622), JoJo 2012 (14719), SBR Manga (1706), Phantom Blood (1517), The JOJOLands (139629) => 6 entries
  assert.equal(merged.length, 6);
  assert.ok(merged.some(e => e.node.id === 190327));
  assert.ok(merged.some(e => e.node.id === 220622));
  assert.ok(merged.some(e => e.node.idMal === 14719));
  assert.ok(merged.some(e => e.node.idMal === 1517));
  assert.ok(merged.some(e => e.node.idMal === 139629));

  const sbrManga = merged.find(e => e.node.idMal === 1706);
  assert.equal(sbrManga?.relationType, 'ADAPTATION');
  assert.equal(sbrManga?.node.title.russian, 'ДжоДжо: Гонка «Стальной шар»');
  assert.equal(sbrManga?.node.id, 31706);
});

test('mapShikimoriRestRelatedToEdges and mapShikimoriRestFranchiseToEdges normalize REST fallback payloads cleanly', () => {
  const restRelated = [
    {
      relation: 'Adaptation',
      anime: null,
      manga: {
        id: 13,
        name: 'One Piece',
        russian: 'Ван-Пис',
        kind: 'manga',
        score: '9.2',
        aired_on: '1997-07-22',
        image: { original: '/system/mangas/original/13.jpg' }
      }
    },
    {
      relation: 'Side Story',
      anime: {
        id: 459,
        name: 'One Piece Movie 01',
        russian: 'Ван-Пис: Фильм 1',
        kind: 'movie',
        score: '7.1',
        aired_on: '2000-03-04',
        image: { original: '/system/animes/original/459.jpg' }
      },
      manga: null
    },
    {
      relation: 'Other',
      anime: { id: 999, name: 'Promo PV', kind: 'pv' },
      manga: null
    }
  ];
  const relEdges = KirokuEngine.mapShikimoriRestRelatedToEdges(restRelated);
  assert.equal(relEdges.length, 2);
  assert.equal(relEdges[0].relationType, 'ADAPTATION');
  assert.equal(relEdges[0].node.type, 'MANGA');
  assert.equal(relEdges[0].node.idMal, 13);
  assert.equal(relEdges[0].node.title.russian, 'Ван-Пис');
  assert.equal(relEdges[0].node.coverImage.large, 'https://shikimori.io/system/mangas/original/13.jpg');
  assert.equal(relEdges[0].node.startDate.year, 1997);
  assert.equal(relEdges[1].relationType, 'SIDE_STORY');
  assert.equal(relEdges[1].node.format, 'MOVIE');

  const frPayload = {
    current_id: 21,
    nodes: [
      { id: 21, name: 'Ван-Пис', url: '//shikimori.io/animes/z21-one-piece', year: 1999, kind: 'TV Сериал', image_url: '/system/animes/preview/21.jpg' },
      { id: 459, name: 'Ван-Пис: Фильм 1', url: '//shikimori.io/animes/459-movie', year: 2000, kind: 'Фильм', image_url: 'https://shikimori.io/assets/globals/missing_x96.jpg' },
      { id: 13, name: 'One Piece', url: '//shikimori.io/mangas/z13-one-piece', year: 1997, kind: 'Манга', image_url: '/system/mangas/preview/13.jpg' }
    ],
    links: [
      { source_id: 21, target_id: 459, relation: 'side_story' }
    ]
  };
  const frEdges = KirokuEngine.mapShikimoriRestFranchiseToEdges(frPayload, { currentMalId: 21 });
  assert.equal(frEdges.length, 3);
  assert.equal(frEdges[1].relationType, 'SIDE_STORY');
  assert.equal(frEdges[1].node.format, 'MOVIE');
  assert.equal(frEdges[1].node.coverImage.large, '');
  assert.equal(frEdges[2].node.type, 'MANGA');
  assert.equal(frEdges[2].node.title.romaji, 'One Piece');
});

test('mapJikanRelationsToEdges and mapShikimoriRestRolesToCharItems handle Jikan & Shikimori REST character fallbacks', () => {
  const jEdges = KirokuEngine.mapJikanRelationsToEdges({
    data: [
      { relation: 'Sequel', entry: [{ mal_id: 200, type: 'anime', name: 'Season 2' }] },
      { relation: 'Adaptation', entry: [{ mal_id: 13, type: 'manga', name: 'Original Manga' }] }
    ]
  });
  assert.equal(jEdges.length, 2);
  assert.equal(jEdges[0].relationType, 'SEQUEL');
  assert.equal(jEdges[0].node.type, 'ANIME');
  assert.equal(jEdges[1].relationType, 'ADAPTATION');
  assert.equal(jEdges[1].node.type, 'MANGA');

  const jMap = new Map([
    ['monkeydluffy', { img: 'https://jikan/luffy.jpg', vaName: 'Mayumi Tanaka', vaImg: 'https://jikan/va.jpg', malCharId: 40, favorites: 150000 }]
  ]);
  const chars = KirokuEngine.mapShikimoriRestRolesToCharItems([
    { roles: ['Supporting'], character: { id: 2, name: 'Shanks', russian: 'Шанкс', image: { original: '/system/characters/2.jpg' } } },
    { roles: ['Main'], character: { id: 1, name: 'Monkey D. Luffy', russian: 'Манки Д. Луффи', image: { original: '/assets/globals/missing_original.jpg' } } }
  ], jMap);
  assert.equal(chars.length, 2);
  assert.equal(chars[0].name, 'Манки Д. Луффи');
  assert.equal(chars[0].role, 'MAIN');
  assert.equal(chars[0].vaName, 'Mayumi Tanaka');
  assert.equal(chars[0].img, 'https://jikan/luffy.jpg');
  assert.equal(chars[1].img, 'https://shikimori.io/system/characters/2.jpg');
});

test('mapKitsuRelationshipsToEdges and mapKitsuCharactersToCharItems normalize Kitsu JSON:API payloads cleanly', () => {
  const kRelEdges = KirokuEngine.mapKitsuRelationshipsToEdges({
    data: [
      { id: '1', attributes: { role: 'sequel' }, relationships: { destination: { data: { id: '1555', type: 'anime' } } } },
      { id: '2', attributes: { role: 'adaptation' }, relationships: { destination: { data: { id: '35', type: 'manga' } } } },
      { id: '3', attributes: { role: 'spinoff' }, relationships: { destination: { data: { id: '405', type: 'anime' } } } }
    ],
    included: [
      { id: '1555', type: 'anime', attributes: { canonicalTitle: 'Naruto: Shippuuden', subtype: 'TV', startDate: '2007-02-15', averageRating: '82.5', posterImage: { medium: 'https://kitsu/1555.jpg' } } },
      { id: '35', type: 'manga', attributes: { canonicalTitle: 'Naruto', subtype: 'manga', startDate: '1999-09-21', averageRating: '80.1', posterImage: { medium: 'https://kitsu/35.jpg' } } },
      { id: '405', type: 'anime', attributes: { canonicalTitle: 'Naruto Movie 1', subtype: 'movie', startDate: '2004-08-21', averageRating: '71.4' } }
    ]
  });
  assert.equal(kRelEdges.length, 3);
  assert.equal(kRelEdges[0].relationType, 'SEQUEL');
  assert.equal(kRelEdges[0].node.type, 'ANIME');
  assert.equal(kRelEdges[0].node.format, 'TV');
  assert.equal(kRelEdges[0].node.startDate.year, 2007);
  assert.equal(kRelEdges[0].node.averageScore, 83);
  assert.equal(kRelEdges[1].relationType, 'ADAPTATION');
  assert.equal(kRelEdges[1].node.type, 'MANGA');
  assert.equal(kRelEdges[2].relationType, 'SPIN_OFF');
  assert.equal(kRelEdges[2].node.format, 'MOVIE');

  const kChars = KirokuEngine.mapKitsuCharactersToCharItems({
    data: [
      { attributes: { role: 'supporting' }, relationships: { character: { data: { id: '219', type: 'characters' } } } },
      { attributes: { role: 'main' }, relationships: { character: { data: { id: '17', type: 'characters' } } } }
    ],
    included: [
      { id: '219', type: 'characters', attributes: { canonicalName: 'Kakashi Hatake', image: { original: 'https://kitsu/kakashi.jpg' } } },
      { id: '17', type: 'characters', attributes: { canonicalName: 'Naruto Uzumaki', image: { original: 'https://kitsu/naruto.jpg' } } }
    ]
  });
  assert.equal(kChars.length, 2);
  assert.equal(kChars[0].name, 'Naruto Uzumaki');
  assert.equal(kChars[0].role, 'MAIN');
  assert.equal(kChars[1].role, 'SUP');
});

test('mapKitsuCatalogNodeToCard normalizes Kitsu anime, manga, manhwa, and novel catalog nodes', () => {
  const animeCard = KirokuEngine.mapKitsuCatalogNodeToCard({
    id: '11',
    type: 'anime',
    attributes: {
      slug: 'naruto',
      canonicalTitle: 'Naruto',
      titles: { en: 'Naruto', en_jp: 'Naruto', ja_jp: 'ナルト' },
      subtype: 'TV',
      status: 'finished',
      episodeCount: 220,
      episodeLength: 23,
      averageRating: '79.5',
      startDate: '2002-10-03',
      endDate: '2007-02-08',
      posterImage: { large: 'https://media.kitsu.io/anime/poster_images/11/large.jpg' },
      youtubeVideoId: 'abc123'
    }
  }, 'ANIME', { genres: ['Action', 'Adventure'] });
  assert.ok(animeCard);
  assert.equal(animeCard.category, 'Аниме');
  assert.equal(animeCard.format, 'TV');
  assert.equal(animeCard.eps, 220);
  assert.equal(animeCard.dur, 23);
  assert.equal(animeCard.ext, '8.0');
  assert.equal(animeCard.src, 'Kitsu');
  assert.equal(animeCard.kitsuId, 11);
  assert.equal(KirokuEngine.isManualTitleItem(animeCard), false);

  const novelCard = KirokuEngine.mapKitsuCatalogNodeToCard({
    id: '2500',
    type: 'manga',
    attributes: {
      canonicalTitle: 'Overlord',
      subtype: 'novel',
      status: 'current',
      volumeCount: 16,
      chapterCount: 120,
      averageRating: '85.2'
    }
  }, 'MANGA');
  assert.ok(novelCard);
  assert.equal(novelCard.category, 'Ранобэ');
  assert.equal(novelCard.format, 'NOVEL');
  assert.equal(novelCard.ongoing, true);

  const manhwaCard = KirokuEngine.mapKitsuCatalogNodeToCard({
    id: '9001',
    type: 'manga',
    attributes: {
      canonicalTitle: 'Solo Leveling',
      subtype: 'manhwa',
      ageRating: 'R18'
    }
  }, 'MANGA');
  assert.ok(manhwaCard);
  assert.equal(manhwaCard.category, 'Манга');
  assert.equal(manhwaCard.subKind, 'Манхва');
  assert.equal(manhwaCard.isAdult, true);
});

test('runPrimaryFirstWaterfall runs fallback sources concurrently when parallelFallbacks is true', async () => {
  const started: string[] = [];
  let startedAtFirstFinish: string[] | undefined;
  const fallback = (name: string, id: number, title: string) => ({
    name, timeoutMs: 500,
    run: async () => {
      started.push(name);
      // Give concurrent siblings a chance to start before the first result.
      await Promise.resolve();
      startedAtFirstFinish ??= started.filter(s => s.startsWith('Fallback'));
      return [{ id, title }];
    }
  });
  const res = await KirokuEngine.runPrimaryFirstWaterfall(
    [
      { name: 'Primary', timeoutMs: 200, run: async () => { started.push('Primary'); throw new Error('down'); } },
      { name: 'Secondary', timeoutMs: 200, run: async () => { started.push('Secondary'); return []; } },
      fallback('FallbackA', 1, 'FA'),
      fallback('FallbackB', 2, 'FB'),
      fallback('FallbackC', 3, 'FC')
    ],
    { minEnough: 12, hedgeDelayMs: 20, parallelFallbacks: true }
  );
  assert.equal(res.items.length, 3);
  assert.deepEqual(res.usedSources, ['FallbackA', 'FallbackB', 'FallbackC']);
  assert.equal(started.includes('FallbackA') && started.includes('FallbackB') && started.includes('FallbackC'), true);
  assert.deepEqual(startedAtFirstFinish, ['FallbackA', 'FallbackB', 'FallbackC']);
});




function browserSection(file: string, start: string, end: string, globals: Record<string, any>) {
  const code = fs.readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
  const from = code.indexOf(start), to = code.indexOf(end, from);
  assert.ok(from >= 0 && to > from);
  const scope = vm.createContext({ AbortController, setTimeout, clearTimeout, ...globals });
  vm.runInContext(code.slice(from, to), scope);
  return scope;
}

test('ruCards batches visible titles, joins active requests and ignores cancelled results', async () => {
  const cards = [1, 2, 1, 3].map(mal => ({
    _r: { mal, category: 'Аниме', title: 'Title' } as any, querySelector: () => null
  }));
  let notify: any, flush: any, finish: any, signal: any;
  let reconciled = 0;
  const calls: number[][] = [];
  const s = browserSection('app_modals.js', 'const getRuCacheKey =', 'const spl =', {
    SHK: { 'Аниме': 'animes' }, RUC: {}, hasRu: (t: string) => /[а-я]/i.test(t),
    document: { querySelectorAll: () => [] }, saveRuCacheLocal() {},
    reconcileSeenAnime() { reconciled++; },
    cgGrid: { children: cards, contains: (c: any) => cards.includes(c) },
    IntersectionObserver: class {
      constructor(fn: any) { notify = (...targets: any[]) => fn(targets.map(target => ({ target, isIntersecting: true }))); }
      observe() {} disconnect() {}
    },
    setTimeout(fn: any) { flush = fn; return 1; }, clearTimeout() {},
    ruTitles(_: string, ids: number[], sig: AbortSignal) {
      calls.push([...ids]);
      signal = sig;
      return new Promise(r => { finish = r; });
    }
  });
  s.ruCards();
  assert.equal(calls.length, 0);
  notify(cards[0], cards[1]);
  const first = flush();
  notify(cards[2]);
  await flush();
  assert.deepEqual(calls, [[1, 2]]);
  finish({ 1: 'Название' });
  await first;
  assert.equal(cards[2]._r.title, 'Название');
  assert.equal(reconciled, 1);
  assert.ok(!cards[1]._r.ruTitle);
  notify(cards[1]);
  const retry = flush();
  assert.deepEqual(calls[1], [2]);
  s.resetRuCards();
  assert.equal(signal.aborted, true);
  finish({ 2: 'Старый поиск' });
  await retry;
  assert.equal(reconciled, 1);
  assert.equal(cards[1]._r.title, 'Title');
  cards[0]._r.desc = 'Text';
  s.ruTranslate = async () => { throw Error('offline'); };
  await s.ensureCardRuDescription(cards[0]);
  s.ruTranslate = async () => 'Текст';
  await s.ensureCardRuDescription(cards[0]);
  assert.equal(cards[0]._r.desc, 'Текст');
});

test('public proxies isolate failures, prefer recent valid replies and cancel losers', async () => {
  const cb = KirokuEngine.createHostCircuitBreaker();
  const calls: string[] = [];
  let cancelled = false;
  const s = browserSection('app_modals.js', 'const publicProxyRoutes', '// Троттлинг-очередь для Shikimori', {
    _hostCircuitBreaker: cb,
    ruJson: async (url: string) => {
      calls.push(new URL(url).hostname);
      return url.includes('corsproxy.io') ? { error: true } : [1];
    }
  });
  const fetchList = () => s.fetchPublicJson('shiki', 'https://shikimori.one/api/animes', 3000, Array.isArray);
  assert.deepEqual(await fetchList(), [1]);
  assert.equal(cb.canTry('corsproxy.io'), false);
  assert.equal(cb.canTry('api.allorigins.win'), true);
  cb.reset();
  calls.length = 0;
  await fetchList();
  assert.deepEqual(calls, ['api.allorigins.win']);
  s.ruJson = async (url: string, _: number, signal: AbortSignal) => {
    if (url.includes('allorigins')) return { anime: [] };
    return new Promise((_, reject) => signal.addEventListener('abort', () => {
      cancelled = true;
      reject(Error('cancelled'));
    }));
  };
  await s.fetchPublicJson('themes', 'https://api.animethemes.moe/anime', 4500, (v: any) => Array.isArray(v.anime));
  assert.equal(cancelled, true);
  assert.equal(cb.canTry('api.codetabs.com'), true);
});

test('collection append reuses sorted rows and keeps the offset across a viewport change', () => {
  const rendered: number[] = [];
  const page = { renderEntries: Array.from({ length: 155 }, (_, i) => i), suffix: '' };
  const button = { style: {}, textContent: '' };
  const s = browserSection('app_collection.js', 'function createCollectionEntry(', "if ($('colLoadMoreBtn'))", {
    currentRenderLimit: 48, getActiveRenderPageSize: () => 60, window: { innerWidth: 1366 },
    $: () => button, document: { createDocumentFragment: () => ({ append() {} }) },
    createCollectionCardNode: (id: number) => rendered.push(id), grid: { append() {} }
  });
  s.appendCollectionPage(page, true);
  assert.deepEqual(rendered, page.renderEntries.slice(48, 108));
  s.appendCollectionPage(page, true);
  assert.deepEqual(rendered, page.renderEntries.slice(48));
  assert.equal((button.style as any).display, 'none');
});

for (const fault of ['QuotaExceededError', 'write error', 'unconfirmed write', 'read error', 'success']) {
  test('weekly snapshot keeps the previous copy and verifies metadata: ' + fault, async () => {
    const before = { id: 'old', ts: 1000, count: 1, json: '[1]' };
    const entry = { id: 'new', ts: 2000, count: 2, sizeBytes: 5, json: '[1,2]' };
    let history = [before];
    let meta: any = { lastAutoBackupTs: before.ts, latestSnapshotId: before.id };
    let writes = 0, warnings = 0, reads = 0;
    const s = browserSection('app.js', 'async function saveVerifiedAutoSnapshot', 'async function persistPreOpSnapshot', {
      KirokuEngine, getBackupScopeUid: () => 'local_user',
      getWeeklyAutoBackupMeta: () => meta,
      setWeeklyAutoBackupMeta(next: any) { meta = next; },
      toast() { warnings++; },
      idbVault: {
        async get() {
          reads++;
          return fault === 'read error' ? null : structuredClone(history);
        },
        async set(_: string, value: any) {
          writes++;
          if (fault === 'QuotaExceededError') throw new DOMException('Full', fault);
          if (fault === 'write error') throw Error('Aborted transaction');
          if (fault === 'success') history = value;
          // idbVault can also handle the exception internally and return normally.
        }
      }
    });
    const ok = fault === 'success';
    assert.equal(await s.saveVerifiedAutoSnapshot('local_user', entry), ok);
    assert.equal(writes, fault === 'read error' ? 0 : 1);
    assert.equal(warnings, ok ? 0 : 1);
    assert.equal(meta.lastAutoBackupTs, ok ? entry.ts : before.ts);
    assert.equal(meta.latestSnapshotId, ok ? entry.id : before.id);
    assert.deepEqual(history.at(-1), before);
    if (ok) assert.equal(reads, 2);
    else assert.deepEqual(history, [before]);
  });
}

test('failed automatic snapshots still allow one file download without marking the backup as saved', async () => {
  let downloads = 0, updates = 0;
  const s = browserSection('app.js', 'async function maybeRunWeeklyAutoBackup()', 'window.maybeRunWeeklyAutoBackup =', {
    KirokuEngine, _weeklyBackupInFlight: null, _fallbackDownloadTimes: new Map(),
    items: [{ id: 1, title: 'Тест' }], user: { isLocal: true }, loaded: true,
    prof: {}, localStorage: { getItem: () => null }, document: { documentElement: { dataset: {} } },
    getBackupScopeUid: () => 'local_user', getManualBackupMeta: () => ({}), getWeeklyAutoBackupMeta: () => ({}),
    isWeeklyAutoDownloadEnabled: () => true, saveVerifiedAutoSnapshot: async () => false,
    setWeeklyAutoBackupMeta() { updates++; }, setManualBackupMeta() { updates++; },
    refreshDataModalTimestamps() {}, triggerJsonDownload() { downloads++; }
  });
  assert.equal(await s.maybeRunWeeklyAutoBackup(), false);
  assert.equal(await s.maybeRunWeeklyAutoBackup(), false);
  assert.equal(downloads, 1);
  assert.equal(updates, 0);
});

test('Скажи, что любишь меня — сериал и отдельные выпуски не делят статус и прогресс даже при коллизии ID', () => {
  const scope = browserSection('app_collection.js', 'const KINO =', 'function getVisibleItems()', { KirokuEngine });
  const findMatch = vm.runInContext('findDuplicateMatch', scope);
  const catalog = fs.readFileSync(new URL('../../app_catalog.js', import.meta.url), 'utf8');
  vm.runInContext(catalog.slice(catalog.indexOf('function buildCollectionLookupIndex('), catalog.indexOf('async function quickAdd(')), scope);
  const tv = { id: 1, title: 'Скажи, что любишь меня', en: 'Say I Love You', romaji: 'Sukitte Ii na yo.',
    category: 'Аниме', format: 'TV', year: 2012, eps: 13, mal: 14289, aniId: 111, status: 'Смотрю/Читаю', watchedEps: 4 };
  for (const format of ['SPECIAL', 'OVA', 'MOVIE']) {
    const extra = { ...tv, id: 2, title: 'Скажи, что любишь меня: Мэй и Машумайреш',
      romaji: 'Sukitte Ii na yo.: Mei to Mashumairesh!!', format, eps: format === 'MOVIE' ? 1 : 10,
      mal: 222, status: 'В планах', watchedEps: 0 };
    const card = { ...extra, id: undefined };
    assert.equal(findMatch(card, [tv]), null);
    assert.equal(scope.createFastDuplicateIndex([tv]).find(card), null);
    assert.equal(scope.findInCollectionWithIndex(card, scope.buildCollectionLookupIndex([tv])), null);
    assert.equal(scope.findInCollectionWithIndex({ ...card, id: tv.id }, scope.buildCollectionLookupIndex([tv])), null);
    assert.equal(KirokuEngine.isExactCrossSourceDuplicate(tv, { ...card, mal: tv.mal }).isDuplicate, false);
    assert.equal(KirokuEngine.clusterDuplicateItemGroups([tv, extra], () => false).length, 0);
    for (const pool of [[tv, extra], [extra, tv]]) {
      const index = scope.buildCollectionLookupIndex(pool);
      assert.equal(scope.findInCollectionWithIndex({ ...tv, id: undefined }, index), tv);
      assert.equal(scope.findInCollectionWithIndex(card, index), extra);
      assert.equal(scope.createFastDuplicateIndex(pool).find(card), extra);
    }
  }
  assert.equal(findMatch({ ...tv, id: undefined, mal: 999 }, [tv]), null);
  assert.equal(findMatch({ category: 'Аниме', shikiId: tv.mal, format: 'TV' }, [tv]), tv);
});

test('JSON определяется по полям формата, поле category само по себе не даёт права на замену', () => {
  const inspect = KirokuEngine.inspectImportJson;
  assert.equal(inspect([{ category: { name: 'Аниме' }, title_ru: 'Тайтл', watched_episodes: 2 }]).kind, 'anixart');
  assert.equal(inspect({ bookmarks: [{ title: 'Закладки', profile_list_status: 'Смотрю' }] }).kind, 'anixart');
  assert.equal(inspect([{ category: 'Аниме', target_id: 1, target_title: 'Сериал' }]).kind, 'shikimori');
  assert.equal(inspect([{ category: 'Драма', title: 'Кино' }]).kind, 'table');
  assert.equal(inspect([{ id: 11, category: 'Кино', title: 'Кино' }]).kind, 'backup');
  for (const version of [1, 2, 3, 4]) assert.equal(inspect({ version, items: [] }).kind, 'backup');
  assert.throws(() => inspect({ version: 5, items: [] }), /версия/);
  assert.throws(() => inspect({ invalid: true }), /список/);
});

test('Профиль переносится по согласию, без полей аккаунта и со ссылками на новые номера карточек', () => {
  const profile = {
    name: 'Анна', bday: '2000-12-31', realName: 'Имя', bio: 'Книги', theme: 'white', cardView: 'list',
    cardSize: 240, customColor: '#112233', avatar: 'data:image/png;base64,QQ==', cover: 'https://example.org/a.jpg',
    customLists: ['КИНО', 'Книги'], listMeta: { КИНО: { desc: 'Другое' }, Книги: { desc: 'Романы', cn: 'a' } },
    favChars: [{ name: 'Персонаж', sourceId: '23' }], showMyNotes: false, bgAll: false, role: 'admin', userId: 'uid'
  };
  const payload = KirokuEngine.buildFullBackupPayload({ items: [], profile });
  assert.equal(payload.profile.avatar, profile.avatar);
  assert.equal(payload.profile.cover, profile.cover);
  assert.ok(!('role' in payload.profile) && !('userId' in payload.profile));
  const current = { name: 'Иван', customLists: ['Кино'], listMeta: { Кино: { desc: 'Оставить' } }, bgAll: true };
  const merge = KirokuEngine.buildBackupProfilePatch(current, payload.profile);
  assert.deepEqual(merge, { customLists: ['Кино', 'Книги'], listMeta: { ...current.listMeta, Книги: profile.listMeta.Книги } });
  const restore = KirokuEngine.buildBackupProfilePatch(current,
    { ...payload.profile, role: 'admin', colRev: 123, userId: 'uid', email: 'private' }, true, new Map([['23', '78']]));
  assert.equal(restore.favChars[0].sourceId, '78');
  for (const key of ['role', 'colRev', 'userId', 'email']) assert.equal(key in restore, false);
  for (const key of ['avatar', 'cover', 'name', 'bday', 'realName', 'bio', 'theme', 'cardView', 'cardSize', 'customColor', 'showMyNotes', 'bgAll']) {
    assert.equal(restore[key], payload.profile[key]);
  }
  const invalid = KirokuEngine.buildBackupProfilePatch(current, { avatar: 'data:text/plain,foo', cover: 'file:///a' }, true);
  assert.equal('avatar' in invalid || 'cover' in invalid, false);
  assert.equal(current.name, 'Иван');
});

test('Облачная замена требует завершённой сверки без локальной очереди, локальная работает без сети', () => {
  const check = KirokuEngine.resolveMassReplaceAvailability;
  const online = { isCloudUser: true, isOnline: true, hasAuthUser: true, itemsCount: 2 };
  for (const condition of [{ initialSyncDone: false }, { initialSyncBlocked: true }, { unconfirmedChanges: true }, { storageUnavailable: true }]) {
    const status = check({ ...online, ...condition });
    assert.equal(status.available, false);
    assert.equal(status.canDownloadCopy, true);
    assert.match(status.message, /свер/i);
  }
  assert.equal(check({ isCloudUser: false, initialSyncDone: false, isOnline: false }).available, true);
});

test('Совпадения в источнике не портят повторный предпросмотр, JSON восстанавливает разные одноимённые записи', () => {
  const rawCandidates = [{ id: 1, title: 'Кино', myNote: 'Часть 1' }, { id: 2, title: 'Кино', myNote: 'Часть 2' }];
  const opts = { rawCandidates, findDuplicateMatchFn: (_x: any, pool: any[]) => pool[0] };
  const table = KirokuEngine.computeImportDiffSummary(opts);
  assert.equal(table.toAdd.length, 1);
  assert.equal(rawCandidates[0].myNote, 'Часть 1');
  const restore = KirokuEngine.computeImportDiffSummary({ ...opts, replaceAll: true, preserveEntries: true });
  assert.deepEqual(restore.toAdd.map((x: any) => x.id), [1, 2]);
  assert.equal(restore.duplicates.length, 0);
});

test('Три разных снимка остаются доступны даже если выполнены за одну минуту', () => {
  let list: any[] = [];
  for (let i = 1; i <= 4; i++) {
    list = KirokuEngine.appendWeeklyAutoBackupSnapshot(list, { id: 'a' + i, ts: i, json: String(i) }, 3, true);
  }
  assert.deepEqual(list.map(x => x.id), ['a4', 'a3', 'a2']);
  assert.ok(KirokuEngine.collectUserLocalCacheKeysToPurge('abc').localStorageKeys.includes('verifiedBackup_abc'));
});

test('Повторная попытка замены не вытесняет три разные версии одинаковыми снимками', () => {
  let list: any[] = [];
  for (const [index, title] of ['Один', 'Второй', 'Третья', 'Третья', 'Третья'].entries()) {
    const ts = 1000 + index;
    const desc = KirokuEngine.buildPreOpSnapshotDescriptor({items:[{id:1,title}], nowMs:ts, operationKey:'import_replace'});
    list = KirokuEngine.appendWeeklyAutoBackupSnapshot(list, {id:'preop_' + index, count:1, ts, json:desc.json}, 3, true);
  }
  assert.deepEqual(list.map(x => JSON.parse(x.json).items[0].title), ['Третья','Второй','Один']);
  assert.equal(list[0].id, 'preop_4');
});

test('Изменения разных полей объединяются в обоих направлениях, в том числе очистка старой заметки', () => {
  const base = { id: 8, myNote: 'Старая', watchedEps: 4, fav: true, rating: '7',
    lists: ['Общая', 'Убрать'], criteria: { art: 5, music: 4 }, updatedAt: 100 };
  const computer = { ...base, myNote: '', fav: false, lists: ['Общая', 'Компьютер'],
    criteria: { art: 9, music: 4 }, updatedAt: 200 };
  const phone = { ...base, watchedEps: 8, rating: '9', lists: ['Общая', 'Убрать', 'Телефон'],
    criteria: { art: 5, music: 8 }, updatedAt: 300 };
  for (const [left, right] of [[computer, phone], [phone, computer]]) {
    const {item, needsPush} = KirokuEngine.mergeDirtyItemWithRemote({ ...left, dirty: true }, right, base);
    assert.equal(needsPush, true);
    assert.equal(item.myNote, '');
    assert.equal(item.watchedEps, 8);
    assert.equal(item.rating, '9');
    assert.equal(item.fav, false);
    assert.deepEqual(item.criteria, {art: 9, music: 8});
    assert.deepEqual(new Set(item.lists), new Set(['Общая', 'Компьютер', 'Телефон']));
    assert.equal(item._noteVariants, undefined);
  }
  assert.equal(base.myNote, 'Старая');
});

test('Конфликт заметок сохраняет второй текст локально, резервная копия содержит оба варианта без служебных полей', () => {
  const base = { id: 42, myNote: 'До правок', updatedAt: 1 };
  const local = { ...base, myNote: 'Моя заметка', dirty: true, updatedAt: 2 };
  const remote = { ...base, myNote: 'Вторая версия', updatedAt: 3 };
  const {item} = KirokuEngine.mergeDirtyItemWithRemote(local, remote, base);
  assert.equal(item.myNote, local.myNote);
  assert.deepEqual(item._noteVariants, [remote.myNote]);
  const next = KirokuEngine.mergeDirtyItemWithRemote(item, remote, remote).item;
  assert.deepEqual(next._noteVariants, [remote.myNote]);
  const backup = KirokuEngine.buildFullBackupPayload({ items: [next] });
  assert.equal(backup.items[0].myNote, 'Моя заметка\n\nВторая версия');
  for (const payload of [JSON.stringify(backup), KirokuEngine.packCollectionChunks([item])[0].payloadJson]) {
    assert.doesNotMatch(payload, /_syncBase|_noteVariants|До правок/);
  }
});

test('Согласование вкладок сохраняет оба добавления и удаление, не восстанавливает старый прогресс', () => {
  const first = { id: 1, title: 'Книга', watchedEps: 1, myNote: 'До правок', updatedAt: 1 };
  const second = { id: 2, title: 'Удалена' };
  const base = new Map<string,any>([['1', first], ['2', second]]);
  const a = [{ ...first, watchedEps: 7, updatedAt: 2 }, { id: 3, title: 'Третья' }];
  const b = [{ ...first, myNote: 'Новый текст', updatedAt: 3 }, second, { id: 4, title: 'Четвёртая' }];
  for (const [local, stored] of [[a, b], [b, a]]) {
    const result = KirokuEngine.mergeTabCollection(base, local, stored);
    assert.deepEqual(result.map((i:any) => i.id).sort(), [1,3,4]);
    assert.equal(result[0].myNote, 'Новый текст');
    assert.equal(result[0].watchedEps, 7);
  }
});

test('Обычное сохранение профиля исключает версию коллекции и не меняет исходный объект', () => {
  const profile = { name: 'Пользователь', theme: 'dark', colStorageV2: true, colChunkPrefix: 'prof_col_u_r1_',
    colChunkCount: 2, colChunkRev: 3, colChunkWriter: 'previous', colCount: 12, colRev: 4, colClearedRev: 1, schemaMigratedV4: true };
  assert.deepEqual(KirokuEngine.profileWithoutCollectionFields(profile), { name: profile.name, theme: profile.theme });
  assert.equal(KirokuEngine.sameCollectionVersion(profile, { ...profile, name: 'Новое' }), true);
  for (const key of Object.keys(KirokuEngine.collectionVersion(profile))) {
    assert.equal(KirokuEngine.sameCollectionVersion(profile, { ...profile, [key]: null }), false, key);
  }
});

test('Неподтверждённый черновик нельзя выбрать по времени или количеству частей', () => {
  const prefix = 'prof_col_u_r179751255619012345678901234567890_';
  const draft = { id: prefix + '0', data: { chunkIdx: 0, chunkTotal: 1, chunkRev: 1797512556190,
    importAttempt: 'id', payloadJson: '[{"id":42}]' } };
  const lookup = (profile: any) => KirokuEngine.selectActiveDiscoveredChunks([draft], profile, 'u');
  assert.equal(lookup(null).length, 0);
  assert.equal(lookup({ colChunkPrefix: 'prof_col_u_r222_', colChunkRev: 1797512556190 }).length, 0);
  assert.equal(lookup({ colStorageV2: true, colChunkCount: 0, colClearedRev: 2000 }).length, 0);
  assert.equal(lookup({ colChunkPrefix: prefix }).length, 1);
  assert.equal(KirokuEngine.parseChunkDocIdMeta(draft.id, 'u').rev, 1797512556190);
});

test('Выбранная в соседней вкладке версия заметки сохраняется при дальнейших правках', () => {
  const old = { id: 1, myNote: 'Слева', _noteVariants: ['Справа'], watchedEps: 3 };
  const baseline = new Map([['1', old]]);
  for (const chosen of ['Слева', 'Справа', 'Слева\n\nСправа', '']) {
    const resolved = { id: 1, myNote: chosen, watchedEps: 3 };
    const progress = { ...old, watchedEps: 6 };
    for (const [first, second] of [[resolved, progress], [progress, resolved]]) {
      const [it] = KirokuEngine.mergeTabCollection(baseline, [first], [second]);
      assert.equal(it.watchedEps, 6);
      assert.equal(it.myNote, chosen);
      assert.equal(it._noteVariants, undefined);
    }
  }
});

test('Очередь объясняет, когда нужно выбрать заметку или повторить загрузку изображений', () => {
  const cfg = { hasUser: true, itemsCount: 2, pendingTotal: 1, canFlush: true, canBackup: true,
    dismissedKey: 'pending', noteConflicts: 1 };
  const state = KirokuEngine.resolveCloudStatusBannerState;
  assert.equal(state(cfg).showNoteReview, true);
  assert.equal(state(cfg).showFlush, false);
  assert.equal(state({ ...cfg, isLocal: true, pendingTotal: 0, dismissedKey: 'local' }).showNoteReview, true);
  assert.equal(state({ ...cfg, hasUser: false }).visible, false);
  assert.equal(state({ ...cfg, isAuthOrInitialLoading: true }).showNoteReview, false);
  const mixed = state({ ...cfg, pendingImages: 3 });
  assert.equal(mixed.showFlush, true);
  assert.equal(mixed.showNoteReview, true);
  assert.match(mixed.desc, /3 изображения/);
});

test('Пустой список после упаковки не отменяет добавление новой подборки или тега', () => {
  for (const key of ['lists', 'tags']) {
    const base = {id: 1, [key]: ['А']};
    const clear = {id: 1, [key]: [], updatedAt: 3};
    for (const updatedAt of [2, 4]) {
      const add = {id: 1, [key]: ['А', 'Б'], updatedAt};
      for (const [left, right] of [[add, clear], [clear, add]]) {
        const [remote] = KirokuEngine.unpackCollectionChunks(KirokuEngine.packCollectionChunks([right]));
        const { item } = KirokuEngine.mergeDirtyItemWithRemote({ ...left, dirty: true }, remote, base);
        assert.deepEqual(item[key], ['Б']);
      }
    }
  }
});

test('До выбора заметки сохраняются все версии, включая новый текст с третьего устройства', () => {
  const local = { id: 1, myNote: 'А', _noteVariants: ['Б'], dirty: true, _syncBase: { myNote: 'Б' } };
  const clean = { id: 1, myNote: 'А' };
  const base = new Map([['1', clean]]);
  const [stored] = KirokuEngine.mergeTabCollection(base, [clean], [local]);
  assert.equal(stored.dirty, true);
  assert.deepEqual(stored._syncBase, local._syncBase);
  for (const dirty of [true, false]) {
    const {items} = KirokuEngine.mergeCloudListWithDirtyLocal([{id: 1, myNote: 'В'}], [{...stored, dirty}], base);
    assert.deepEqual([items[0].myNote, ...items[0]._noteVariants], ['А','Б','В']);
    assert.equal(items[0].dirty, true);
  }
});

test('Завершение, повторное чтение и отмена согласуют прогресс, дату и число повторов', () => {
  const done = 'Просмотрено/Прочитано';
  const item = { category: 'Манга', eps: 12, watchedEps: 3, status: 'Смотрю/Читаю', completedAt: 0, rewatchCount: 0 };
  const time = new Date(2024, 6, 14, 17).getTime();
  KirokuEngine.applyCollectionStatus(item, 'Отложено');
  assert.equal(item.watchedEps, 3);
  KirokuEngine.applyCollectionStatus(item, done, { nowMs: time });
  assert.equal(item.completedAt, time);
  assert.equal(item.watchedEps, 12);
  KirokuEngine.applyCollectionStatus(item, 'Пересматриваю');
  assert.equal(item.watchedEps, 0);
  assert.equal(item.completedAt, time);
  item.watchedEps = 8;
  const before = { ...item };
  const result = KirokuEngine.completeItemFromProgress(item);
  assert.equal(item.rewatchCount, 1);
  assert.equal(item.watchedEps, 12);
  assert.equal(KirokuEngine.computeMediaStats([item]).chapters, 24);
  KirokuEngine.applyCollectionStatus(item, done);
  assert.equal(item.rewatchCount, 1);
  KirokuEngine.restoreItemProgressSnapshot(item, result.snapshot);
  assert.deepEqual(item, before);
  KirokuEngine.applyCollectionStatus(item, 'В планах');
  assert.equal(item.completedAt, 0);
  KirokuEngine.applyCollectionStatus(item, done, { dateUnknown: true });
  assert.equal(item.watchedEps, 12);
  KirokuEngine.applyCollectionStatus(item, done);
  assert.equal(item.completedAt, 0);
  item.watchedEps = 2;
  KirokuEngine.applyCollectionStatus(item, 'Пересматриваю', { progressEdited: true });
  assert.equal(item.watchedEps, 2);
});

test('Даты из файлов сохраняют местный день, неполные и невозможные даты остаются пустыми', () => {
  const parse = KirokuEngine.parseCollectionDate;
  const format = KirokuEngine.formatCollectionDateInput;
  for (const date of ['29.02.2024', '2024-02-29', '2024-2-29', '29/02/2024 11:17']) {
    assert.equal(parse(date), new Date(2024, 1, 29, 12).getTime());
    assert.equal(format(parse(date)), '2024-02-29');
  }
  for (const date of ['31.02.2024', '2023-02-29', '2023-02-29T12:00:00Z', '2023-00-15', '2023-04', 2024, null, '', 0, Infinity]) {
    assert.equal(parse(date), 0);
    assert.equal(format(date), '');
  }
  const instant = '2024-02-29T23:57:10+03:00';
  assert.equal(parse(instant), Date.parse(instant));
  assert.equal(parse(Date.parse(instant) / 1000), Date.parse(instant));
  assert.equal(format(new Date(2024, 11, 31, 23, 55).getTime()), '2024-12-31');
});

test('Учитываем разные сезоны и спецвыпуски даже при общем номере, для ремейков сверяем год', () => {
  const tv = {title:'Пример', category:'Аниме', format:'TV', aniId:15, year:'2022'};
  for (const fields of [
    {title:'Пример 2 сезон'}, {title:'Пример', titleEn:'Example Season 2'},
    {title:'Пример. Часть 2'}, {format:'SPECIAL'}, {format:'OVA'}, {aniId:16}
  ]) {
    const other = {...tv, ...fields};
    assert.deepEqual(KirokuEngine.selectDuplicateCandidates(tv, [other]), []);
    assert.deepEqual(KirokuEngine.selectDuplicateCandidates(other, [tv]), []);
  }
  const old = {...tv, year:'2021', aniId:12};
  const query = {...tv, aniId:0};
  assert.deepEqual(KirokuEngine.selectDuplicateCandidates(query, [old]), []);
  assert.deepEqual(KirokuEngine.selectDuplicateCandidates({...query, year:''}, [old, tv]), [old, tv]);
  assert.deepEqual(KirokuEngine.selectDuplicateCandidates(tv, [query, tv]), [tv]);
});

test('Привязка импорта при нескольких совпадениях требует выбора конкретной карточки', () => {
  const imported = {id:1, title:'Черновик', importSource:'Anixart JSON', rating:'8', needsReview:true};
  const match = {title:'Сериал', category:'Аниме', aniId:4};
  const a = {...match, id:2}, b = {...match, id:3, rating:'6'};
  const list = [a,b,imported];
  const bind = (targetId?: string) => KirokuEngine.planManualItemBindToCatalog(list, imported, match, {targetId, preferIncoming:true});
  assert.equal(bind().action, 'choose');
  assert.equal(bind('9').action, 'choose');
  const result = bind('3');
  assert.equal(result.action, 'merge');
  assert.equal(result.targetItem.id, 3);
  assert.equal(result.targetItem.rating, '8');
  assert.equal(result.targetItem.needsReview, true);
  assert.deepEqual(result.removedRawIds.map(Number), [1]);
  assert.equal(b.rating, '6');
});

test('При конфликте выбираем оценку, дату и критерии, сохраняя прогресс повтора и ручную очистку томов', () => {
  const first = {id:1, mal:1, category:'Манга', status:'Просмотрено/Прочитано', watchedEps:120, rating:'8', completedAt:100,
    criteria:{story:7, art:5}, myNote:'Вариант А', lists:['А'], fav:true, volsCleared:true};
  const next = {...first, id:2, status:'Пересматриваю', watchedEps:3, rewatchCount:2, volsCleared:false, vols:12,
    rating:'6', completedAt:200, criteria:{story:6}, myNote:'Вариант', lists:['Б'], fav:false};
  assert.equal(KirokuEngine.splitDuplicateGroupsByAutoEligibility([[first,next]]).autoGroups.length, 0);
  assert.deepEqual(KirokuEngine.duplicatePersonalConflicts(first,next), ['оценка','дата','критерии']);
  for (const incoming of [false,true]) {
    const result = KirokuEngine.mergeDuplicatePersonalFields(first,next,incoming);
    assert.equal(result.rating, incoming ? '6':'8');
    assert.equal(result.completedAt, incoming ? 200:100);
    assert.deepEqual(result.criteria, {story:incoming ? 6:7, art:5});
    assert.equal(result.myNote, 'Вариант А\nВариант');
    assert.equal(result.fav, true);
    assert.equal(result.vols, 0);
    assert.equal(result.volsCleared, true);
    assert.equal(result.watchedEps, 3);
    assert.equal(result.rewatchCount, 2);
    assert.equal(result.status, 'Пересматриваю');
    assert.deepEqual(result.lists, ['А','Б']);
  }
});

test('Фоновый поиск различает ремейки с разной полнотой описания и проверяет номера каждой базы', () => {
  const it = {title:'Знакомое название', titleOrig:'Original Title', category:'Фильм'};
  const a = {...it, year:'1984', tmdb:'movie/1'};
  const b = {title:it.title, category:it.category, year:'2021', tmdb:'movie/2'};
  for (const results of [[a,b],[b,a]]) {
    assert.equal(KirokuEngine.scoreAndClassifyImportCatalogMatch(it, results).confident, false);
    assert.equal(KirokuEngine.scoreAndClassifyImportCatalogMatch({...it, year:'2021'}, results).match.tmdb, 'movie/2');
  }
  assert.equal(KirokuEngine.catalogIdentityConflict({mal:222,shikiId:1},{mal:1}), true);
  assert.equal(KirokuEngine.catalogIdentityConflict({mal:222,shikiId:1},{mal:222}), false);
});

test('Резервная выдача iTunes и TVMaze не теряет хвост и не перескакивает через границу страниц', async () => {
  const shows = Array.from({length: 63}, (_, i) => ({id:i+1, name:'Сериал ' + i}));
  const entry = shows.slice(0, 50).map((_, i) => ({'im:name': {label:'Фильм ' + i}}));
  const scope = browserSection('app_catalog.js', 'let _itunesRuMoviesCache', 'const tmdbFilterCache', {
    KirokuEngine,
    ruJson: async (url: string) => {
      if (url.includes('itunes')) return {feed:{entry}};
      if (url.includes('/search/')) return shows;
      const n = Number(new URL(url).searchParams.get('page'));
      return shows.slice(n*31, n*31+31);
    }
  });
  for (const [kind, query, count] of [['movie','',50],['tv','Сериал',63],['tv','',63]] as const) {
    const titles: string[] = [];
    const status = {more:true};
    for (let page=1; page<=5 && status.more; page++) {
      const rows = await scope._fetchVideoEmergencyFallback(kind, page, query, 0, 0, null, status);
      titles.push(...rows.map((r:any) => r.title));
    }
    assert.equal(titles.length, count);
    assert.equal(new Set(titles).size, count);
    assert.equal(status.more, false);
  }
});

function catalogQueueScope() {
  return browserSection('app_modals.js', 'function waitForCatalogRequest(', 'const _shikiGqlBlockedHosts', {
    SHD: ['shikimori.io','shikimori.one']
  });
}

test('Смена поиска сразу убирает ожидающее задание и не запускает его после завершения первого', async () => {
  const queue = catalogQueueScope().createCatalogQueue(1, 0);
  let release!: () => void;
  const first = queue(() => new Promise<void>(resolve => { release = resolve; }));
  const ctrl = new AbortController();
  let called = false;
  const stale = queue(() => { called = true; }, {signal:ctrl.signal, priority:'high'});
  ctrl.abort();
  await assert.rejects(stale, {name:'AbortError'});
  release();
  await first;
  assert.equal(await queue(() => 123), 123);
  assert.equal(called, false);
});

test('При отказе прямых адресов Shikimori имя и номер пользователя не уходят через прокси', async () => {
  const s = catalogQueueScope();
  const hosts: string[] = [];
  let proxies = 0;
  s.ruJson = async (url:string) => { hosts.push(new URL(url).hostname); throw new Error('offline'); };
  s.fetchPublicJson = async () => { proxies++; return []; };
  for (const url of ['/api/users/test?is_nickname=1','/api/v2/user_rates?user_id=12']) {
    await assert.rejects(s.shiki(url), /прямого соединения/);
  }
  assert.equal(proxies, 0);
  assert.deepEqual(hosts, ['shikimori.io','shikimori.one','shikimori.io','shikimori.one']);
  await s.shiki('/api/animes/12');
  assert.equal(proxies, 1);
});

test('AniList прерывает зависшее тело ответа и не повторяет 429 за пределами бюджета', async () => {
  const helpers = catalogQueueScope();
  let count = 0;
  let signal!: AbortSignal;
  const s = browserSection('app_catalog.js','let _anilistDirectBlockedUntil', 'const SHIKI_ANIME_GENRE_IDS', {
    window:{}, createCatalogQueue:helpers.createCatalogQueue, waitForCatalogRequest:helpers.waitForCatalogRequest,
    fetch: async (_url:string, opts:any) => {
      count++;
      signal = opts.signal;
      return count === 1 ? {ok:true, json:()=>new Promise(()=>{})} : {ok:false, status:429};
    }
  });
  await assert.rejects(s.fetchAniListGraphQL('query', {}, 40), {name:'AbortError'});
  assert.equal(signal.aborted, true);
  s.resetAniListBlockCooldown();
  await assert.rejects(s.fetchAniListGraphQL('query', {}, 40), {status:429});
  assert.equal(count, 2);
});

test('TMDB ограничивает число одновременных запросов, доходит до последнего зеркала и отменяет остальные', async () => {
  const urls: URL[] = [];
  const signals: AbortSignal[] = [];
  let max = 0;
  const s = browserSection('app_catalog.js','async function fetchTmdbJson(', 'async function _tmdbRaw(', {
    KirokuEngine, waitForCatalogRequest:catalogQueueScope().waitForCatalogRequest,
    _tmdbStickyRoute:'', _tmdbRouteBlockedUntil:{}, _tmdbRouteConfirmed:false,
    getPersonalTmdbKey:()=>'personal', DEFAULT_TMDB_KEY:'common', getConfiguredTmdbProxyOrigin:()=>'',
    _markTmdbRouteFailed:()=>{}, _saveStickyTmdbRoute:()=>{},
    fetch: async (url:string, {signal}:{signal:AbortSignal}) => {
      urls.push(new URL(url));
      signals.push(signal);
      max = Math.max(max, signals.filter(s=>!s.aborted).length);
      if (urls.length===1) return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
      if (urls.length<5) {
        signals.pop();
        throw new Error('offline');
      }
      return {ok:true,status:200,json:async()=>({results:[1]})};
    }
  });
  const result = await s.fetchTmdbJson('https://api.themoviedb.org/3/movie/1?api_key=personal');
  assert.equal(result.results[0],1);
  assert.equal(max,2);
  assert.equal(signals[0].aborted,true);
  assert.equal(urls.length,5);
  for (const u of urls) assert.equal(u.searchParams.get('api_key'), u.hostname==='api.themoviedb.org'?'personal':'common');
});

test('Firestore и Storage передают App Check, обновляют токены один раз и прерывают чтение после таймаута', async () => {
  const src = fs.readFileSync(new URL('../../app_cloud.js',import.meta.url),'utf8');
  const scope = browserSection('app_cloud.js','const withCloudTimeout =','let _firestoreResetInFlight', {
    navigator:{onLine:true}, _cloudSessionToken:1,
    auth:{currentUser:{getIdToken:async (refresh:boolean)=>refresh?'new':'old'}},
    window:{__appCheckReady:Promise.resolve(), __getAppCheckToken:async (refresh:boolean)=>({token:refresh?'B':'A'})}
  });
  vm.runInContext(src.slice(src.indexOf('async function firebaseRestRequest('),src.indexOf('async function readDocViaRestFallback(')),scope);
  for (const storage of [false,true]) {
    const sent:string[] = [];
    const run = (ms:number) => scope.firebaseRestRequest('test','GET',undefined,ms,null,storage);
    scope.fetch = async (_url:string,{headers}:any) => {
      sent.push(headers.Authorization+'/'+headers['X-Firebase-AppCheck']);
      return sent.length===1 ? {status:401} : {status:200,ok:true,json:async()=>[7]};
    };
    assert.equal((await run(500)).data[0],7);
    const prefix = storage?'Firebase ':'Bearer ';
    assert.deepEqual(sent,[prefix+'old/A',prefix+'new/B']);
    let signal!: AbortSignal;
    scope.fetch = async (_url:string,opts:any) => {
      signal = opts.signal;
      return {ok:true,status:200,json:()=>new Promise(()=>{})};
    };
    await assert.rejects(run(40),{code:'deadline-exceeded'});
    assert.equal(signal.aborted,true);
    let count = 0;
    scope.fetch = async () => { count++; scope._cloudSessionToken++; return {status:401}; };
    assert.equal(await run(500),null);
    assert.equal(count,1);
  }
});

test('Поиск учитывает изменения названия, тегов и внешнего номера на месте', () => {
  const item = { title: 'Ёлка', tags: ['Драма'], year: 2021, mal: 57 };
  const search = KirokuEngine.createCollectionSearch('драма елка 2021');
  const byId = KirokuEngine.createCollectionSearch('mal:57');
  assert.equal(search(item), true);
  assert.equal(byId(item), true);
  item.tags[0] = 'Комедия';
  item.mal = 58;
  assert.equal(search(item), false);
  assert.equal(byId(item), false);
  item.tags[0] = 'Драма';
  item.title = 'Другая история';
  assert.equal(search(item), false);
  assert.equal(KirokuEngine.createCollectionSearch('')(item), true);
});

test('Быстрый подсчёт франшиз совпадает с полной группировкой после правок', () => {
  const items = ['Луна', 'Ветер', 'Город'].map((title, i) => ({
    id: i + 1, title, category: 'Сериал', franchiseKey: i < 2 ? 'moon' : '', watchedEps: 0
  }));
  function compare() {
    const fast = KirokuEngine.groupItemsByFranchise(items, { countOnly: true });
    const full = KirokuEngine.groupItemsByFranchise(structuredClone(items));
    assert.deepEqual(fast.groups, []);
    assert.equal(fast.totalFranchises, full.groups.length);
    assert.equal(fast.multiPartCount, full.multiPartCount);
  }
  compare();
  items[0].watchedEps = 3;
  items[1].franchiseKey = '';
  compare();
  items[2].title = 'Ветер 2';
  compare();
});

test('Повторное использование снимка вкладки учитывает удалённые поля, списки и версии заметок', () => {
  const item = { id: 1, tags: ['Драма'], updatedAt: 12, dirty: true, _noteVariants: ['Текст'] };
  const old = { ...KirokuEngine.snapshotItemFields(item), _noteVariants: [...item._noteVariants] };
  const same = (row: object) => KirokuEngine.tabSnapshotMatches(row, old);
  assert.equal(same({ ...item, dirty: false }), true);
  assert.equal(same({ ...item, updatedAt: 13 }), false);
  assert.equal(same({ ...item, _noteVariants: [] }), false);
  assert.equal(same({ id: 1, updatedAt: 12, _noteVariants: ['Текст'] }), false);
  item.tags[0] = 'Комедия';
  assert.equal(same(item), false);
  assert.deepEqual(old.tags, ['Драма']);
});

test('Ссылка на текущую версию работает на GitHub Pages, локально и на собственном домене', () => {
  const url = KirokuEngine.resolveGithubRepoUrl;
  for (const hostname of ['localhost','test.invalid']) {
    assert.equal(url({hostname,pathname:'/'}),'https://github.com/15jojoD4c/Tracker');
  }
  assert.equal(url({hostname:'15jojod4c.github.io',pathname:'/Tracker/'}),'https://github.com/15jojod4c/Tracker');
  assert.equal(url({hostname:'example.github.io',pathname:'/other/'}),'https://github.com/example/other');
});

test('Тёзки из разных каталогов и произведений сохраняются и удаляются отдельно', () => {
  const { toggleFavoriteCharacter: toggle, buildBackupProfilePatch } = KirokuEngine;
  const chars = [
    { name:'Anna', aniCharId:1 }, { name:'Anna', aniCharId:2 },
    { name:'Anna', malCharId:1 }, { name:'Anna', shikiCharId:1 },
    { name:'Anna', tmdbPersonId:1 }, { name:'Anna', sourceTitle:'А' },
    { name:'Anna', sourceTitle:'Б' }, { name:'Anna' }
  ];
  let list: any[] = [];
  for (const ch of chars) list = toggle(list, ch).list;
  assert.equal(list.length, chars.length);
  const restored = buildBackupProfilePatch({}, {favChars:list}, true).favChars;
  const result = toggle(restored, {name:'Анна', aniCharId:2});
  assert.equal(result.added, false);
  assert.equal(result.list.length, chars.length - 1);
  assert.ok(result.list.some((x:any) => x.aniCharId === 1));
  assert.ok(!result.list.some((x:any) => x.aniCharId === 2));
});

test('Смешанный импорт сохраняет совместимые привязки и не меняет исходные строки', () => {
  const rows = [
    {category:'Сериал', tmdb:'tv/123', seasons:2, seasonsMeta:[{season:1}], imdbId:'tt123', rating:9},
    {category:'Аниме', aniId:15, mal:125, shikiId:125, watchedEps:5},
    {category:'Манга', subKind:'Манхва', mal:125, mdId:'book', volsCleared:true},
    {category:'Фильм', tmdb:'movie/5', tmdbCollectionId:'10', myNote:'Пример'}
  ];
  const original = structuredClone(rows);
  const books = KirokuEngine.planImportCategory(rows, 'Манга');
  assert.equal(books.conflicts, 3);
  assert.deepEqual(books.rows[2], original[2]);
  assert.ok(!books.rows[0].tmdb && !books.rows[0].seasonsMeta && !books.rows[0].imdbId);
  assert.equal(books.rows[0].rating, 9);
  assert.equal(books.rows[1].watchedEps, 5);
  assert.ok(!books.rows[1].mal && !books.rows[1].aniId && !books.rows[1].shikiId);
  assert.ok(!books.rows[3].tmdbCollectionId && books.rows[3].needsReview);
  assert.equal(books.rows[3].myNote, 'Пример');
  const anime = KirokuEngine.planImportCategory(rows, 'Аниме');
  assert.equal(anime.conflicts, 1);
  assert.equal(anime.rows[0].tmdb, 'tv/123');
  assert.equal(anime.rows[3].tmdb, 'movie/5');
  assert.ok(!anime.rows[2].mdId && !anime.rows[2].mal && anime.rows[2].volsCleared);
  assert.deepEqual(KirokuEngine.planImportCategory(rows, '').rows, original);
});

test('Аниме из разных каталогов — поиск, индекс, франшиза и восстановление карточки согласованы', () => {
  const s = browserSection('app_collection.js', 'const KINO =', 'function getVisibleItems()', { KirokuEngine });
  const catalog = fs.readFileSync(new URL('../../app_catalog.js', import.meta.url), 'utf8');
  vm.runInContext(catalog.slice(catalog.indexOf('function buildCollectionLookupIndex('), catalog.indexOf('async function quickAdd(')), s);
  const find = vm.runInContext('findDuplicateMatch', s);
  const pairs = [
    [{category:'Аниме', title:'A Silent Voice', romaji:'Koe no Katachi', titleOrig:'聲の形', mal:28851, year:2016, format:'MOVIE'},
      {category:'Фильм', title:'Форма голоса', orig:'映画 聲の形', year:'2016', format:'MOVIE', isTmdbAnime:true, tmdb:'movie/378064'}],
    [{category:'Аниме', title:'Твоё имя', titleOrig:'君の名は。', year:'2016', format:'MOVIE'},
      {category:'Фильм', title:'Your Name', orig:'君の名は。', year:2016, isTmdbAnime:true}],
    [{category:'Аниме', title:'Мой сосед Тоторо', year:1988, format:'MOVIE', alt:'My Neighbor Totoro, Tonari no Totoro'},
      {category:'Аниме', title:'Tonari no Totoro', year:1988, format:'MOVIE', kitsuId:12}],
    [{category:'Аниме', title:'Старое название', kitsuId:103}, {category:'Аниме', title:'В переводе', kitsuId:103}],
    [{category:'Аниме', title:'Стальной алхимик', format:'TV', mal:5114},
      {category:'Аниме', title:'Fullmetal Alchemist: Brotherhood', format:'TV', idMal:5114}]
  ];
  for (const pair of pairs) for (const [left,right] of [pair, [...pair].reverse()]) {
    const saved = {...left, id:42};
    const idx = s.buildCollectionLookupIndex([saved]);
    assert.equal(find(right,[saved]),saved);
    assert.equal(s.findInCollectionWithIndex(right,idx),saved);
    assert.equal(KirokuEngine.deduplicateFranchiseParts([saved,right]).length,1);
    const restored = KirokuEngine.parseTitlePageSnapshot(KirokuEngine.serializeTitlePageSnapshot(right));
    assert.equal(s.findInCollectionWithIndex(restored,idx),saved);
  }
});

test('Одного названия, короткого псевдонима или общего номера в разных базах недостаточно для объединения аниме', () => {
  const s = browserSection('app_collection.js', 'const KINO =', 'function getVisibleItems()', { KirokuEngine });
  const a = {category:'Аниме', title:'Форма голоса', titleOrig:'聲の形', romaji:'Koe no Katachi',
    year:2016, format:'MOVIE', mal:28851, aniId:20954, kitsuId:201, dur:130, alt:'Слово, ABC'};
  const base = {title:a.title, category:a.category, format:a.format, year:a.year};
  for (const b of [
    {title:a.title, category:a.category}, {...base, year:2017}, {...base, format:'TV', mal:a.mal},
    {...base, category:'Манга', format:'MANGA', mal:a.mal}, {...base,category:'Фильм',tmdb:'movie/888',isTmdbAnime:false},
    {...base, title:'Форма голоса 2'}, {...base, orig:'別の映画'}, {...base, romaji:'Another work'},
    {...base, mal:123, aniId:a.aniId}, {...base, aniId:a.mal}, {...base, kitsuId:202}, {...base, dur:40},
    {...base, title:'ABC'}, {...base, title:'Другой фильм', alt:'Слово'}, {...base, format:'OVA'}
  ]) {
    assert.equal(KirokuEngine.isExactCrossSourceDuplicate(a,b).isDuplicate,false,JSON.stringify(b));
    assert.equal(s.createFastDuplicateIndex([a]).find(b),null,JSON.stringify(b));
    assert.equal(KirokuEngine.deduplicateFranchiseParts([a,b]).length,2,JSON.stringify(b));
  }
  const link = {...base, alt:'Чужая история'};
  const other = {...base, title:'Чужая история',mal:123};
  assert.ok(KirokuEngine.clusterDuplicateItemGroups([a,link,other],()=>false).every(group=>group.length < 3));
  const edge = (id:number, mal:number) => ({node:{type:'ANIME', id, idMal:mal, title:{romaji:a.romaji},format:a.format,startDate:{year:a.year}}});
  assert.equal(KirokuEngine.mergeFranchiseRelationEdges([edge(1,10)],[edge(2,20)]).length,2);
});

test('Продолжения и переход из избранных персонажей различают аниме и мангу с одинаковым номером', () => {
  const film = {id: 20, title:'Форма голоса', category:'Аниме', mal:28851, aniId:20954, year:2016, format:'MOVIE'};
  const manga = {...film, id:21, category:'Манга', format:'MANGA'};
  const source = {sourceCat:'Аниме', sourceTitle:'A Silent Voice', sourceMal:film.mal};
  const resolve = KirokuEngine.resolveFavCharacterSourceTarget;
  assert.equal(resolve(source, [manga,film]).item, film);
  assert.equal(resolve(source, [manga]).matchedInCollection, false);
  assert.equal(resolve({sourceCat:'Аниме',sourceTitle:film.title}, [film]).matchedInCollection, false);
  const rec = (node:any) => ({relationType:'SEQUEL',node});
  const noId = {category:'Аниме',title:'Новая история',format:'TV'};
  const missing = KirokuEngine.extractMissingSequels([manga],[rec(film),rec({...noId,year:2022}),rec({...noId,year:2025})]);
  assert.deepEqual(missing.map((it:any)=>it.year),['2025','2022','2016']);
  const edge = (title:any) => ({node:{type:'ANIME',format:'MOVIE',title,startDate:{year:2016}}});
  const edges = KirokuEngine.mergeFranchiseRelationEdges(
    [edge({english:'A Silent Voice', native:'聲の形'})], [edge({russian:'Форма голоса', native:'映画 聲の形'})]);
  assert.equal(edges.length,1);
});

test('TVMaze и iTunes не склеиваются с сезоном, ремейком или одноимённым фильмом по одному переводу', () => {
  const e = KirokuEngine;
  const [backup] = e.normalizeTvmazeShowsToCatalogItems([{id:709,name:'Example',premiered:'2019-01-01',externals:{imdb:'tt112345678'}}]);
  const tv = {title:'Пример',category:'Сериал',tmdb:'tv/501',format:'TV',year:2019,isTmdbAnime:true,
    imdbId:'tt112345678',orig:'テスト',seasons:3};
  const season = {title:'Example',category:'Аниме',year:2019,aniId:951,format:'TV',eps:12,orig:'テスト'};
  assert.equal(backup.videoKey,'tvmaze:709');
  assert.equal(e.isExactCrossSourceDuplicate(backup,tv).isDuplicate,true);
  assert.equal(e.possibleVideoPair(backup,season),true);
  assert.equal(e.isExactCrossSourceDuplicate(season,tv).isDuplicate,false);
  assert.equal(e.possibleVideoPair(season,tv),false);
  assert.equal(e.isExactCrossSourceDuplicate(season,{...tv,seasons:1}).isDuplicate,true);
  for (const other of [{...season,year:2022},{...season,title:'Example Season 2'},
    {...season,format:'MOVIE'},{...season,format:'OVA'},{...season,category:'Манга',format:'MANGA'}]) {
    assert.equal(e.isExactCrossSourceDuplicate(season,other).isDuplicate,false);
    assert.equal(e.possibleVideoPair(season,other),false);
  }
  const owner = {...season,confirmedLinks:[{card:e.linkIdentity(backup)}]};
  assert.equal(e.matchesConfirmedLink(owner,{...backup,title:'Перевод'}),true);
  assert.equal(e.matchesConfirmedLink(owner,{...backup,videoKey:'tvmaze:799'}),false);
  assert.equal(e.matchesConfirmedLink(owner,{...backup,year:2025}),false);
  const old = {title:'Форма голоса',category:'Аниме',year:2016,format:'MOVIE',mal:28851,cardSource:'Jikan'};
  const anime = {...old,cardSource:'Kitsu',mal:0,kitsuId:22};
  assert.equal(e.isExactCrossSourceDuplicate(old,anime).isDuplicate,false);
  assert.equal(e.possibleVideoPair(old,anime),true);
  const live = {...anime,category:'Фильм',tmdbGenreIds:[18],tags:['Мультфильм'],origLang:'ja'};
  assert.equal(e.isExactCrossSourceDuplicate(old,live).isDuplicate,false);
  assert.equal(e.possibleVideoPair(old,live),false);
});

test('Источник карточки не выводится из рейтинга и переживает восстановление страницы и JSON', () => {
  const e = KirokuEngine;
  const film = {title:'Фильм',category:'Фильм',year:2020,src:'TMDB',extSrc:'AniList',ext:'8.2',tmdb:'movie/22'};
  const restored = e.parseTitlePageSnapshot(e.serializeTitlePageSnapshot(film));
  assert.equal(e.cardSourceLabel(restored),'TMDB');
  assert.match(e.resolveTitleRatingDisplay(restored).extRatingLabel,/AniList/);
  assert.equal(e.cardSourceLabel({extSrc:'AniList',tmdb:'movie/22'}),'Неизвестен');
  assert.equal(e.cardSourceLabel({isManual:true,extSrc:'TMDB'}),'Вручную');
  const second = {title:'Фильм',category:'Фильм',year:2020,cardSource:'iTunes',videoKey:'itunes:20',
    id:28,rating:'7',myNote:'Проверка',fav:true,_docId:'old_28'};
  const linked = e.linkSavedPair({...film,id:12,rating:'9'},second);
  const json = e.readVideoLinks(JSON.parse(JSON.stringify(linked)));
  assert.equal(e.matchesConfirmedLink(json,second),true);
  const [first,other] = e.separateVideoLink({...linked,...json},json.confirmedLinks[0]);
  assert.ok(!first.fav && !first.confirmedLinks && !other._docId);
  assert.deepEqual([other.myNote,other.rating,other.fav],['Проверка','7',true]);
});

test('Привязка во время правки ручной карточки сохраняет оба текста и независимо объединяет личные поля', () => {
  const base = {id:1, category:'Манга', title:'Рукопись', cardSource:'Вручную', isManual:true, watchedEps:7, eps:40};
  const draft = {...base, title:'Мой текст', description:'Моё описание', watchedEps:9, updatedAt:300};
  const bound = {...base, title:'Каталог', description:'Официальное', aniId:15, isManual:false, updatedAt:200};
  for (const [local,remote] of [[draft,bound],[bound,draft]]) {
    const {item,review} = KirokuEngine.mergeItemVersions(base,local,remote);
    assert.deepEqual([item.title,item.description,item.aniId,item.watchedEps,item.isManual],['Каталог','Официальное',15,9,false]);
    assert.deepEqual([review.reason,review.item.title,review.item.description],['manual','Мой текст','Моё описание']);
  }
  assert.equal(KirokuEngine.mergeItemVersions(base,{...base,watchedEps:9},bound).review,undefined);
});

test('Несовместимые перепривязки и одинаковое время прогресса сохраняют отдельный вариант', () => {
  const book = {id:1,title:'Книга',category:'Манга',isManual:false,aniId:10,watchedEps:7};
  const a = {...book,aniId:20,bindingUpdatedAt:100};
  const b = {...book,aniId:30,bindingUpdatedAt:200};
  const versions:any[] = [];
  const [stored] = KirokuEngine.mergeTabCollection(new Map([['1',book]]),[a],[b],versions);
  assert.equal(stored.aniId,30);
  assert.equal(versions[0].item.aniId,20);
  assert.equal(KirokuEngine.mergeItemVersions(book,a,{...a,mal:40}).review,undefined);
  const tie = KirokuEngine.mergeItemVersions(book,{...book,watchedEps:4,progressUpdatedAt:3},
    {...book,watchedEps:9,progressUpdatedAt:3});
  assert.equal(tie.item.watchedEps,9);
  assert.equal(tie.review.item.watchedEps,4);
  const repeat = {...book,watchedEps:0,progressUpdatedAt:500,status:'Пересматриваю',completedAt:100};
  const updated = KirokuEngine.mergeItemVersions(book,{...book,watchedEps:12,progressUpdatedAt:400,updatedAt:600,rating:'9'},repeat);
  assert.deepEqual([updated.item.status,updated.item.watchedEps,updated.item.rating],['Пересматриваю',0,'9']);
});
