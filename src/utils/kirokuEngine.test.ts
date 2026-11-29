import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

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

test('isManualTitleItem returns true only for manually added titles without external catalog links', () => {
  assert.equal(KirokuEngine.isManualTitleItem({ id: 1, title: 'Мой фильм', category: 'Фильм' }), true);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 2, title: 'Из импорта без ID', extSrc: 'Anixart' }), true);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 3, title: 'AniList anime', aniId: 12345 }), false);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 4, title: 'MAL manga', mal: 54321 }), false);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 5, title: 'TMDB movie', tmdb: 'movie/550' }), false);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 6, title: 'Shikimori', shikiId: 999 }), false);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 7, title: 'MangaDex', mdId: 'abc-123' }), false);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 8, title: 'Catalog preview', src: 'AniList' }), false);
  assert.equal(KirokuEngine.isManualTitleItem({ id: 9, title: 'External URL', url: 'https://anilist.co/anime/1' }), false);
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

test('areSeasonMarkersCompatible strictly separates distinct seasons and empty fmt (TV) vs movie/ova/special while treating ona as TV-compatible', () => {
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

  // Категория «Всё» считает всю коллекцию (включая старые записи с archived:true, т.к. Архив удалён — 8 записей)
  const allRes = KirokuEngine.computeCategoryStatusCounts(sample, {
    cat: 'Всё',
    getMangaSubKind,
    getAnimeSubKind
  });
  assert.equal(allRes.counts['Все'], 8);
  assert.equal(allRes.counts['Смотрю/Читаю'], 2);
  assert.equal(allRes.counts['В планах'], 2);
  assert.equal(allRes.counts['Просмотрено/Прочитано'], 2);
  assert.equal(allRes.counts['Отложено'], 1);
  assert.equal(allRes.counts['Брошено'], 1);
  assert.equal(allRes.counts['Любимое'], 2);
  assert.equal(allRes.reviewCount, 1);

  // Категория «Ранобэ» (0 тайтлов) -> все счётчики должны быть 0!
  const ranobeRes = KirokuEngine.computeCategoryStatusCounts(sample, {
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

  // Категория «Кино и сериалы» + подтип «Фильм» (2 фильма, включая бывший архивный)
  const kinoAll = KirokuEngine.computeCategoryStatusCounts(sample, {
    cat: 'Кино и сериалы',
    videoSubKind: 'Все',
    getMangaSubKind,
    getAnimeSubKind
  });
  assert.equal(kinoAll.counts['Все'], 3);
  assert.equal(kinoAll.counts['Просмотрено/Прочитано'], 1);
  assert.equal(kinoAll.counts['В планах'], 1);
  assert.equal(kinoAll.counts['Брошено'], 1);

  const kinoMoviesOnly = KirokuEngine.computeCategoryStatusCounts(sample, {
    cat: 'Кино и сериалы',
    videoSubKind: 'Фильм',
    getMangaSubKind,
    getAnimeSubKind
  });
  assert.equal(kinoMoviesOnly.counts['Все'], 2);
  assert.equal(kinoMoviesOnly.counts['Просмотрено/Прочитано'], 1);
  assert.equal(kinoMoviesOnly.counts['В планах'], 1);
  assert.equal(kinoMoviesOnly.counts['Брошено'], 0);

  // Подтип Манги: только «Манхва»
  const manhwaOnly = KirokuEngine.computeCategoryStatusCounts(sample, {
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
  const animeMovieOnly = KirokuEngine.computeCategoryStatusCounts(sample, {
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

test('unpackCollectionChunks migrates legacy archived:true items to archived:false and omits archived on pack', () => {
  const legacyChunk = [{
    chunkIdx: 0,
    chunkTotal: 1,
    payloadJson: JSON.stringify([{ id: 501, title: 'Old Archived Anime', archived: true, watchedEps: 7 }])
  }];
  const unpacked = KirokuEngine.unpackCollectionChunks(legacyChunk);
  assert.equal(unpacked.length, 1);
  assert.equal(unpacked[0].archived, false);
  assert.equal(unpacked[0].watchedEps, 7);

  const repacked = KirokuEngine.packCollectionChunks([
    { id: 501, title: 'A', archived: true, watchedEps: 7 },
    { id: 502, title: 'B', watchedEps: 0 }
  ]);
  const reUnpacked = KirokuEngine.unpackCollectionChunks(repacked);
  assert.equal(reUnpacked[0].archived, undefined);
  assert.equal(reUnpacked[0].watchedEps, 7);
  assert.equal(reUnpacked[1].watchedEps, undefined);
});

test('smart episode/chapter progress tracker locks completed titles, allows dropped/paused/watching edits, and excludes movies', () => {
  assert.equal(KirokuEngine.isTrackableProgressItem({ category: 'Аниме', format: 'TV', eps: 12 }), true);
  assert.equal(KirokuEngine.isTrackableProgressItem({ category: 'Сериал', eps: 10 }), true);
  assert.equal(KirokuEngine.isTrackableProgressItem({ category: 'Манга', eps: 150 }), true);
  assert.equal(KirokuEngine.isTrackableProgressItem({ category: 'Ранобэ', eps: 40 }), true);
  assert.equal(KirokuEngine.isTrackableProgressItem({ category: 'Фильм', dur: 120 }), false);
  assert.equal(KirokuEngine.isTrackableProgressItem({ category: 'Аниме', format: 'MOVIE', eps: 1, dur: 110 }), false);

  assert.equal(KirokuEngine.getProgressUnit({ category: 'Манга' }), 'гл.');
  assert.equal(KirokuEngine.getProgressUnit({ category: 'Ранобэ' }), 'гл.');
  assert.equal(KirokuEngine.getProgressUnit({ category: 'Аниме' }), 'эп.');

  // Watching -> step +1 up to total
  const anime: Record<string, any> = { id: 1, category: 'Аниме', format: 'TV', status: 'Смотрю/Читаю', eps: 12, watchedEps: 5, rewatchCount: 1 };
  assert.equal(KirokuEngine.isProgressLocked(anime), false);
  const s1 = KirokuEngine.stepWatchedEps(anime, 1);
  assert.equal(s1.changed, true);
  assert.equal(s1.locked, false);
  assert.equal(anime.watchedEps, 6);

  // Dropped -> keeps 6 and remains editable
  anime.status = 'Брошено';
  KirokuEngine.applyStatusProgressTransition(anime, 'Брошено');
  assert.equal(anime.watchedEps, 6);
  assert.equal(KirokuEngine.isProgressLocked(anime), false);
  KirokuEngine.stepWatchedEps(anime, 1);
  assert.equal(anime.watchedEps, 7);

  // Completed -> auto-fills to 12, preserves rewatchCount, and LOCKS editing
  anime.status = 'Просмотрено/Прочитано';
  KirokuEngine.applyStatusProgressTransition(anime, 'Просмотрено/Прочитано');
  assert.equal(anime.watchedEps, 12);
  assert.equal(anime.rewatchCount, 1);
  assert.equal(KirokuEngine.isProgressLocked(anime), true);

  const lockedStep = KirokuEngine.stepWatchedEps(anime, -1);
  assert.equal(lockedStep.locked, true);
  assert.equal(lockedStep.changed, false);
  assert.equal(anime.watchedEps, 12);

  // Switch back to Отложено -> unlocks editing
  anime.status = 'Отложено';
  assert.equal(KirokuEngine.isProgressLocked(anime), false);
  const unlockedSet = KirokuEngine.setWatchedEps(anime, 8);
  assert.equal(unlockedSet.locked, false);
  assert.equal(unlockedSet.changed, true);
  assert.equal(anime.watchedEps, 8);

  // Reaches total flag when stepping from 11 to 12
  KirokuEngine.setWatchedEps(anime, 11);
  const reachRes = KirokuEngine.stepWatchedEps(anime, 1);
  assert.equal(reachRes.reachedTotal, true);
  assert.equal(anime.watchedEps, 12);
  // Clamping above total does not exceed eps
  const capRes = KirokuEngine.stepWatchedEps(anime, 5);
  assert.equal(capRes.changed, false);
  assert.equal(anime.watchedEps, 12);
});

test('isShikimoriSuspiciousYaoiOnlyGenres and sanitizeSuspiciousShikiTags catch and replace Shikimori GraphQL manga Yaoi bug', () => {
  // Manga with single Yaoi (id=65) -> suspicious (Shikimori GraphQL overwrites Shoujo Ai/Shounen Ai with Yaoi)
  assert.equal(KirokuEngine.isShikimoriSuspiciousYaoiOnlyGenres([{ id: '65', name: 'Yaoi', russian: 'Яой' }], false), true);
  assert.equal(KirokuEngine.isShikimoriSuspiciousYaoiOnlyGenres([{ id: 65, name: 'Yaoi', russian: 'Яой' }], false), true);
  // Anime is NOT affected
  assert.equal(KirokuEngine.isShikimoriSuspiciousYaoiOnlyGenres([{ id: '65', name: 'Yaoi', russian: 'Яой' }], true), false);
  // Multi-genre manga is NOT suspicious
  assert.equal(KirokuEngine.isShikimoriSuspiciousYaoiOnlyGenres([
    { id: '65', name: 'Yaoi', russian: 'Яой' },
    { id: '62', name: 'Romance', russian: 'Романтика' }
  ], false), false);
  // Non-Yaoi single genre is NOT suspicious
  assert.equal(KirokuEngine.isShikimoriSuspiciousYaoiOnlyGenres([{ id: '73', name: 'Shoujo Ai', russian: 'Сёдзе-ай' }], false), false);

  // Sanitize replaces bogus Yaoi with trusted REST/AniList Yuri genres
  assert.deepEqual(
    KirokuEngine.sanitizeSuspiciousShikiTags(['Яой'], ['Сёдзе-ай', 'Романтика', 'Школа', 'романтика']),
    ['Сёдзе-ай', 'Романтика', 'Школа']
  );
  // Empty trusted tags falls back safely without losing existing tags
  assert.deepEqual(KirokuEngine.sanitizeSuspiciousShikiTags(['Яой'], []), ['Яой']);
});

test('TMDB Japanese anime detection and cross-catalog compatibility match Naruto without false-matching live-action', () => {
  assert.equal(KirokuEngine.extractCjkCore('NARUTO -ナルト-'), 'ナルト');
  assert.equal(KirokuEngine.extractCjkCore('ナルト'), 'ナルト');
  assert.equal(KirokuEngine.extractCjkCore('NARUTO -ナルト- 疾風伝'), 'ナルト疾風伝');

  const tmdbNaruto = {
    category: 'Сериал',
    title: 'Наруто',
    orig: 'ナルト',
    tmdbGenreIds: [16, 10759, 10765],
    origLang: 'ja',
    originCountry: ['JP']
  };
  const aniNaruto = {
    category: 'Аниме',
    title: 'Naruto',
    titleOrig: 'NARUTO -ナルト-',
    format: 'TV',
    eps: 220
  };
  const aniNarutoMovie = {
    category: 'Аниме',
    title: 'Naruto Movie',
    format: 'MOVIE',
    eps: 1
  };
  const liveActionSeries = {
    category: 'Сериал',
    title: 'Клан Сопрано',
    orig: 'The Sopranos',
    tmdbGenreIds: [18, 80],
    origLang: 'en',
    originCountry: ['US']
  };
  const jpLiveAction = {
    category: 'Сериал',
    title: 'Alice in Borderland',
    orig: '今際の国のアリス',
    tmdbGenreIds: [18, 9648],
    origLang: 'ja',
    originCountry: ['JP']
  };

  assert.equal(KirokuEngine.isTmdbJapaneseAnime(tmdbNaruto), true);
  assert.equal(KirokuEngine.isTmdbJapaneseAnime(liveActionSeries), false);
  assert.equal(KirokuEngine.isTmdbJapaneseAnime(jpLiveAction), false);

  assert.equal(KirokuEngine.areCategoriesCrossCompatibleForTmdbAnime(aniNaruto, tmdbNaruto), true);
  assert.equal(KirokuEngine.areCategoriesCrossCompatibleForTmdbAnime(tmdbNaruto, aniNaruto), true);
  // TV TMDB anime should not cross-match an anime Movie
  assert.equal(KirokuEngine.areCategoriesCrossCompatibleForTmdbAnime(aniNarutoMovie, tmdbNaruto), false);
  // Live-action Japanese drama should not cross-match Anime
  assert.equal(KirokuEngine.areCategoriesCrossCompatibleForTmdbAnime(aniNaruto, jpLiveAction), false);
});

test('Season + Episode helpers map Sopranos S4 E9 <-> 48/86 watchedEps accurately across season boundaries', () => {
  // The Sopranos real season breakdown: 13 + 13 + 13 + 13 + 13 + 21 = 86
  const sopranosMeta = [
    { n: 1, eps: 13 },
    { n: 2, eps: 13 },
    { n: 3, eps: 13 },
    { n: 4, eps: 13 },
    { n: 5, eps: 13 },
    { n: 6, eps: 21 }
  ];
  assert.equal(KirokuEngine.seasonEpToWatchedEps(4, 9, sopranosMeta), 48);
  assert.deepEqual(KirokuEngine.watchedEpsToSeasonEp(48, sopranosMeta), {
    season: 4,
    ep: 9,
    seasonTotal: 13,
    totalEps: 86,
    watchedEps: 48
  });

  // Boundary transitions: S1 E13 -> 13, S2 E1 -> 14, S6 E21 -> 86
  assert.equal(KirokuEngine.seasonEpToWatchedEps(1, 13, sopranosMeta), 13);
  assert.deepEqual(KirokuEngine.watchedEpsToSeasonEp(13, sopranosMeta), {
    season: 1,
    ep: 13,
    seasonTotal: 13,
    totalEps: 86,
    watchedEps: 13
  });
  assert.deepEqual(KirokuEngine.watchedEpsToSeasonEp(14, sopranosMeta), {
    season: 2,
    ep: 1,
    seasonTotal: 13,
    totalEps: 86,
    watchedEps: 14
  });
  assert.equal(KirokuEngine.seasonEpToWatchedEps(6, 21, sopranosMeta), 86);
  assert.deepEqual(KirokuEngine.watchedEpsToSeasonEp(86, sopranosMeta), {
    season: 6,
    ep: 21,
    seasonTotal: 21,
    totalEps: 86,
    watchedEps: 86
  });

  // 0 watched -> S1 E0
  assert.deepEqual(KirokuEngine.watchedEpsToSeasonEp(0, sopranosMeta), {
    season: 1,
    ep: 0,
    seasonTotal: 13,
    totalEps: 86,
    watchedEps: 0
  });

  // Fallback even-split when only seasonsCount and totalEps are known
  const fallbackMeta = KirokuEngine.normalizeSeasonsMeta(null, 25, 2);
  assert.deepEqual(fallbackMeta, [{ n: 1, eps: 13 }, { n: 2, eps: 12 }]);
});

test('Witch Hat Atelier TV vs ONA and mislabeled 13-ep OVA merge cleanly while genuine 1-2 ep OVAs stay separate', () => {
  // TV (Shikimori) vs ONA (AniList) -> both series formats, compatible for both alts and eps
  assert.equal(KirokuEngine.areFormatsCompatibleForAlts('TV', 'ONA', 13, 13, false), true);
  assert.equal(KirokuEngine.areFormatsCompatibleForAlts('', 'ONA', 13, 13, false), true);
  assert.equal(
    KirokuEngine.areFormatsAndEpisodesCompatible(
      { category: 'Аниме', format: 'TV', eps: 13 },
      { category: 'Аниме', format: 'ONA', eps: 13 }
    ),
    true
  );

  // Mislabeled OVA with 13 eps vs TV with 13 eps -> compatible so duplicates can merge
  assert.equal(KirokuEngine.areFormatsCompatibleForAlts('OVA', 'TV', 13, 13, false), true);
  assert.equal(
    KirokuEngine.areFormatsAndEpisodesCompatible(
      { category: 'Аниме', format: 'OVA', eps: 13 },
      { category: 'Аниме', format: 'TV', eps: 13 }
    ),
    true
  );
  assert.equal(
    KirokuEngine.areFormatsAndEpisodesCompatible(
      { category: 'Аниме', format: 'OVA', eps: 13 },
      { category: 'Аниме', format: '', eps: 13 }
    ),
    true
  );

  // Real 1-2 ep OVA or Movie vs 13-ep TV -> MUST remain strictly incompatible
  assert.equal(KirokuEngine.areFormatsCompatibleForAlts('OVA', 'TV', 1, 13, false), false);
  assert.equal(KirokuEngine.areFormatsCompatibleForAlts('MOVIE', 'TV', 1, 13, false), false);
  assert.equal(
    KirokuEngine.areFormatsAndEpisodesCompatible(
      { category: 'Аниме', format: 'OVA', eps: 2 },
      { category: 'Аниме', format: 'TV', eps: 13 }
    ),
    false
  );
  assert.equal(
    KirokuEngine.areFormatsAndEpisodesCompatible(
      { category: 'Аниме', format: 'MOVIE', eps: 13 },
      { category: 'Аниме', format: 'TV', eps: 13 }
    ),
    false
  );

  // Older TMDB anime saved with Russian countries string ('Япония') is still recognized
  assert.equal(
    KirokuEngine.isTmdbJapaneseAnime({
      category: 'Сериал',
      tags: ['Мультфильм', 'Фэнтези'],
      countries: 'Япония'
    }),
    true
  );
});

test('isCreatorNameMatch, getCreatorRoleTier, pickPrimaryAuthorsFromStaff and filterAndDedupCreatorWorks exclude unrelated minor credits and duplicates', () => {
  // Name matching (exact, reversed order, rejects unrelated person)
  assert.equal(KirokuEngine.isCreatorNameMatch('Masashi Kishimoto', ['Masashi Kishimoto']), true);
  assert.equal(KirokuEngine.isCreatorNameMatch('Kishimoto Masashi', ['Masashi Kishimoto']), true);
  assert.equal(KirokuEngine.isCreatorNameMatch('Масаси Кисимото', ['Masashi Kishimoto', 'Масаси Кисимото']), true);
  assert.equal(KirokuEngine.isCreatorNameMatch('Масаси Кисимото', ['Сэйси Кисимото', 'Seishi Kishimoto']), false);

  // Role tiers: Original Creator > Director; Art Director / Sound Director / Episode Director / Storyboard -> 0
  assert.equal(KirokuEngine.getCreatorRoleTier('Original Creator', true), 3);
  assert.equal(KirokuEngine.getCreatorRoleTier('Автор оригинала', true), 3);
  assert.equal(KirokuEngine.getCreatorRoleTier('Director', true), 2);
  assert.equal(KirokuEngine.getCreatorRoleTier('Режиссёр', true), 2);
  assert.equal(KirokuEngine.getCreatorRoleTier('Art Director', true), 0);
  assert.equal(KirokuEngine.getCreatorRoleTier('Sound Director', true), 0);
  assert.equal(KirokuEngine.getCreatorRoleTier('Episode Director (ep 14)', true), 0);
  assert.equal(KirokuEngine.getCreatorRoleTier('Раскадровка', true), 0);
  assert.equal(KirokuEngine.getCreatorRoleTier('Режиссёр эпизодов', true), 0);
  assert.equal(KirokuEngine.getCreatorRoleTier('Помощник режиссёра', true), 0);

  // pickPrimaryAuthorsFromStaff puts Original Creator first and ignores Art/Sound/Episode Director
  const picked = KirokuEngine.pickPrimaryAuthorsFromStaff([
    { name: 'Shigenori Takada', role: 'Art Director' },
    { name: 'Yasunori Ebina', role: 'Sound Director' },
    { name: 'Hayato Date', role: 'Director' },
    { name: 'Masashi Kishimoto', role: 'Original Creator' },
    { name: 'Someone Else', role: 'Episode Director' }
  ], true, 2);
  assert.deepEqual(picked, ['Masashi Kishimoto', 'Hayato Date']);

  // filterAndDedupCreatorWorks: Hayato Date keeps ONLY Director credits and excludes 49 Storyboard/Episode Director anime
  const dateWorks = KirokuEngine.filterAndDedupCreatorWorks([
    { idKey: 'A:20', role: 'Режиссёр', popularity: 900, item: { title: 'Наруто', category: 'Аниме' } },
    { idKey: 'A:1735', role: 'Режиссёр', popularity: 850, item: { title: 'Наруто: Ураганные хроники', category: 'Аниме' } },
    { idKey: 'A:999', role: 'Раскадровка', popularity: 9999, item: { title: 'Чужое популярное аниме 1', category: 'Аниме' } },
    { idKey: 'A:998', role: 'Режиссёр эпизодов', popularity: 9998, item: { title: 'Чужое популярное аниме 2', category: 'Аниме' } },
    { idKey: 'A:997', role: 'Помощник режиссёра', popularity: 9997, item: { title: 'Чужое популярное аниме 3', category: 'Аниме' } }
  ]);
  assert.deepEqual(
    dateWorks.map((x: { title: string }) => x.title),
    ['Наруто', 'Наруто: Ураганные хроники']
  );

  // filterAndDedupCreatorWorks: deduplicates repeated AniList edges (e.g. Road to Ninja x3)
  const kishiWorks = KirokuEngine.filterAndDedupCreatorWorks([
    { idKey: 'ani:13667', role: 'Original Creator', popularity: 500, item: { title: 'Road to Ninja', category: 'Аниме' } },
    { idKey: 'ani:13667', role: 'Planning', popularity: 500, item: { title: 'Road to Ninja', category: 'Аниме' } },
    { idKey: 'ani:13667', role: 'Character Design', popularity: 500, item: { title: 'Road to Ninja', category: 'Аниме' } },
    { idKey: 'ani:20', role: 'Original Creator', popularity: 1000, item: { title: 'Naruto', category: 'Аниме' } }
  ]);
  assert.deepEqual(
    kishiWorks.map((x: { title: string }) => x.title),
    ['Naruto', 'Road to Ninja']
  );

  // TMDB Director: keeps directed films and excludes acting cameos
  const nolanWorks = KirokuEngine.filterAndDedupCreatorWorks([
    { idKey: 'movie/27205', role: 'Director', popularity: 800, item: { title: 'Начало', category: 'Фильм' } },
    { idKey: 'movie/27205', role: 'Writer', popularity: 800, item: { title: 'Начало', category: 'Фильм' } },
    { idKey: 'movie/157336', role: 'Director', popularity: 900, item: { title: 'Интерстеллар', category: 'Фильм' } },
    { idKey: 'movie/99999', role: 'Cast', popularity: 1200, item: { title: 'Документалка про кино (камео)', category: 'Фильм' } }
  ]);
  assert.deepEqual(
    nolanWorks.map((x: { title: string }) => x.title),
    ['Интерстеллар', 'Начало']
  );
});

test('isTmdbJapaneseAnime detects pure-Kanji anime like 呪術廻戦 when tmdbInfo fails, while rejecting live-action and Chinese animation', () => {
  // 1. Pure-Kanji anime card from TMDB where tmdbInfo failed (no origLang/originCountry, only Мультфильм tag + titleOrig)
  const jjkTmdb = {
    category: 'Сериал',
    title: 'Магическая битва',
    titleOrig: '呪術廻戦',
    tags: ['Мультфильм', 'Боевик и Приключения'],
    year: '2020'
  };
  const jjkAnime = {
    category: 'Аниме',
    title: 'Магическая битва',
    titleOrig: '呪術廻戦',
    format: 'TV',
    eps: 24,
    year: '2020'
  };
  assert.equal(KirokuEngine.isTmdbJapaneseAnime(jjkTmdb), true);
  assert.equal(KirokuEngine.areCategoriesCrossCompatibleForTmdbAnime(jjkAnime, jjkTmdb), true);

  // 2. Live-action series with the exact same Kanji title (NO Мультфильм/Animation tag, no genreId 16) -> MUST NOT merge
  const jjkLiveAction = {
    category: 'Сериал',
    title: 'Магическая битва',
    titleOrig: '呪術廻戦',
    tags: ['Боевик', 'Фэнтези'],
    origLang: 'ja',
    originCountry: ['JP'],
    year: '2020'
  };
  assert.equal(KirokuEngine.isTmdbJapaneseAnime(jjkLiveAction), false);
  assert.equal(KirokuEngine.areCategoriesCrossCompatibleForTmdbAnime(jjkAnime, jjkLiveAction), false);

  // 3. Chinese donghua with Kanji title and explicit zh/CN -> MUST NOT be treated as Japanese anime
  const cnDonghua = {
    category: 'Сериал',
    title: 'Магистр дьявольского культа',
    titleOrig: '魔道祖师',
    tags: ['Мультфильм', 'Фэнтези'],
    origLang: 'zh',
    originCountry: ['CN'],
    year: '2018'
  };
  assert.equal(KirokuEngine.isTmdbJapaneseAnime(cnDonghua), false);
});

test('resolveDisplayFormatLabel shows Манхва, Маньхуа and Комикс instead of generic Манга even when format is MANGA', () => {
  const FORMAT_RU = {
    TV: 'TV-сериал',
    MOVIE: 'Полнометражный фильм',
    MANGA: 'Манга',
    NOVEL: 'Ранобэ / Новелла',
    ONE_SHOT: 'Ваншот'
  };

  assert.equal(
    KirokuEngine.resolveDisplayFormatLabel({ category: 'Манга', format: 'MANGA', subKind: 'Манхва', kind: 'Манхва' }, FORMAT_RU),
    'Манхва'
  );
  assert.equal(
    KirokuEngine.resolveDisplayFormatLabel({ category: 'Манга', format: 'MANGA', subKind: 'Маньхуа', kind: 'Маньхуа' }, FORMAT_RU),
    'Маньхуа'
  );
  assert.equal(
    KirokuEngine.resolveDisplayFormatLabel({ category: 'Манга', format: 'MANGA', subKind: 'Комикс', kind: 'Комикс' }, FORMAT_RU),
    'Комикс'
  );
  assert.equal(
    KirokuEngine.resolveDisplayFormatLabel({ category: 'Манга', format: 'MANGA', subKind: 'Манга', kind: 'Манга' }, FORMAT_RU),
    'Манга'
  );
  assert.equal(
    KirokuEngine.resolveDisplayFormatLabel({ category: 'Манга', format: 'ONE_SHOT', subKind: 'Манга' }, FORMAT_RU),
    'Ваншот'
  );
  assert.equal(
    KirokuEngine.resolveDisplayFormatLabel({ category: 'Ранобэ', format: 'NOVEL', subKind: '' }, FORMAT_RU),
    'Ранобэ / Новелла'
  );
  assert.equal(
    KirokuEngine.resolveDisplayFormatLabel({ category: 'Аниме', format: 'TV' }, FORMAT_RU),
    'TV-сериал'
  );
});

test('resolveAdultFilterFlag and matchesAdultFilter include 18+ by default, hide on no, and isolate on only', () => {
  assert.equal(KirokuEngine.resolveAdultFilterFlag(''), undefined);
  assert.equal(KirokuEngine.resolveAdultFilterFlag('all'), undefined);
  assert.equal(KirokuEngine.resolveAdultFilterFlag('no'), false);
  assert.equal(KirokuEngine.resolveAdultFilterFlag('only'), true);

  const adultYuriManga = { title: '100 дней юри', isAdult: true, rawGenres: ['Romance', 'Hentai'], tags: ['Юри', 'Хентай (18+)'] };
  const normalManga = { title: 'Берсерк', isAdult: false, rawGenres: ['Action'], tags: ['Экшен'] };

  // Default ('') shows both normal and 18+ titles
  assert.equal(KirokuEngine.matchesAdultFilter(adultYuriManga, ''), true);
  assert.equal(KirokuEngine.matchesAdultFilter(normalManga, ''), true);

  // Explicit 'no' (Без 18+) hides 18+ titles
  assert.equal(KirokuEngine.matchesAdultFilter(adultYuriManga, 'no'), false);
  assert.equal(KirokuEngine.matchesAdultFilter(normalManga, 'no'), true);

  // Explicit 'only' (Только 18+) shows only 18+ titles
  assert.equal(KirokuEngine.matchesAdultFilter(adultYuriManga, 'only'), true);
  assert.equal(KirokuEngine.matchesAdultFilter(normalManga, 'only'), false);
});

test('formatOngoingDurationSummary formats aired and planned watch/read times for ongoing anime, series, manga, and ranobe', () => {
  assert.equal(KirokuEngine.formatDurationMinsRu(45), '45 мин');
  assert.equal(KirokuEngine.formatDurationMinsRu(120), '2 ч');
  assert.equal(KirokuEngine.formatDurationMinsRu(288), '4 ч 48 мин');
  assert.equal(KirokuEngine.formatDurationMinsRu(24 * 60 * 3 + 5 * 60), '3 дн 5 ч');

  // 1. Ongoing anime with BOTH aired episodes and known planned total (5 of 12 eps, 24 min/ep)
  const seasonalOngoing = KirokuEngine.formatOngoingDurationSummary(
    { category: 'Аниме', ongoing: true, dur: 24, eps: 12, status: 'Смотрю/Читаю', watchedEps: 3 },
    { status: 'RELEASING', episodes: 12, duration: 24, nextAiringEpisode: { episode: 6 } }
  );
  assert.equal(seasonalOngoing.isOngoing, true);
  assert.equal(seasonalOngoing.airedCount, 5);
  assert.equal(seasonalOngoing.plannedCount, 12);
  assert.equal(seasonalOngoing.airedMinutes, 120);
  assert.equal(seasonalOngoing.plannedMinutes, 288);
  assert.match(seasonalOngoing.episodesLabel, /вышло 5 из 12 эп\./);
  assert.match(seasonalOngoing.durationLabel, /вышло 5 эп\. \(2 ч\)/);
  assert.match(seasonalOngoing.durationLabel, /всего запланировано 12 эп\. \(4 ч 48 мин\)/);
  assert.match(seasonalOngoing.durationLabel, /просмотрено 1 ч 12 мин/);

  // 2. Long ongoing anime with unknown total (e.g. One Piece: 1120 aired, planned=0)
  const longOngoing = KirokuEngine.formatOngoingDurationSummary(
    { category: 'Аниме', ongoing: true, dur: 24, eps: 1120, airedEps: 1120 },
    { status: 'RELEASING', episodes: 0, episodesAired: 1120, duration: 24 }
  );
  assert.equal(longOngoing.airedCount, 1120);
  assert.equal(longOngoing.plannedCount, 0);
  assert.match(longOngoing.episodesLabel, /вышло 1120 эп\./);
  assert.match(longOngoing.durationLabel, /вышло 1120 эп\./);
  assert.doesNotMatch(longOngoing.durationLabel, /запланировано/);

  // 3. Ongoing anime where only planned total is known (0 aired yet, 13 planned)
  const plannedOnly = KirokuEngine.formatOngoingDurationSummary(
    { category: 'Аниме', ongoing: true, dur: 24, eps: 13 },
    { status: 'RELEASING', episodes: 13, duration: 24 }
  );
  assert.equal(plannedOnly.airedCount, 0);
  assert.equal(plannedOnly.plannedCount, 13);
  assert.match(plannedOnly.durationLabel, /всего запланировано 13 эп\. \(5 ч 12 мин\)/);

  // 4. Manga & Ranobe do NOT estimate reading time (keeps chapter/volume counts only)
  const ongoingManga = KirokuEngine.formatOngoingDurationSummary(
    { category: 'Манга', ongoing: true, eps: 85, vols: 9, status: 'Смотрю/Читаю', watchedEps: 20 }
  );
  assert.equal(ongoingManga.isRead, true);
  assert.equal(ongoingManga.airedCount, 85);
  assert.equal(ongoingManga.airedMinutes, 0);
  assert.equal(ongoingManga.durationLabel, '');
  assert.equal(ongoingManga.shortBadge, '');
  assert.equal(ongoingManga.episodesLabel, '85 гл. · 9 т.');

  const ongoingRanobeWithPlan = KirokuEngine.formatOngoingDurationSummary(
    { category: 'Ранобэ', ongoing: true, airedEps: 18, eps: 30, vols: 3 }
  );
  assert.equal(ongoingRanobeWithPlan.airedMinutes, 0);
  assert.equal(ongoingRanobeWithPlan.plannedMinutes, 0);
  assert.equal(ongoingRanobeWithPlan.durationLabel, '');
  assert.equal(ongoingRanobeWithPlan.episodesLabel, 'вышло 18 из 30 гл. · 3 т.');
});

test('extractMissingSequels keeps only unowned sequels, filters out prequels/music/owned, deduplicates, and sorts released before announced', () => {
  const parents = [
    { id: 1, aniId: 20, mal: 20, title: 'Наруто', category: 'Аниме', status: 'Просмотрено/Прочитано' },
    { id: 2, aniId: 16498, mal: 16498, title: 'Атака титанов', category: 'Аниме', status: 'Просмотрено/Прочитано' }
  ];
  const ownedMals = new Set([20, 16498, 25777]); // AoT S2 (25777) already in collection

  const records = [
    // Owned sequel -> must be filtered out
    {
      parentItem: parents[1],
      relationType: 'SEQUEL',
      node: { aniId: 20958, mal: 25777, title: 'Атака титанов 2', category: 'Аниме', format: 'TV', status: 'FINISHED', year: 2017, extRating: '8.4' }
    },
    // Non-sequel (SIDE_STORY) -> must be filtered out
    {
      parentItem: parents[0],
      relationType: 'SIDE_STORY',
      node: { aniId: 9991, mal: 9991, title: 'Naruto OVA', category: 'Аниме', format: 'OVA', status: 'FINISHED', year: 2005 }
    },
    // Music format sequel -> must be filtered out
    {
      parentItem: parents[0],
      relationType: 'SEQUEL',
      node: { aniId: 9992, mal: 9992, title: 'Naruto MV', category: 'Аниме', format: 'MUSIC', status: 'FINISHED', year: 2020 }
    },
    // Announced sequel -> should sort AFTER released/ongoing
    {
      parentItem: parents[0],
      relationType: 'SEQUEL',
      node: { aniId: 173500, mal: 55555, title: 'Боруто: Два синих вихря', category: 'Аниме', format: 'TV', status: 'NOT_YET_RELEASED', year: 2027, extRating: '' }
    },
    // Ongoing sequel -> middle priority
    {
      parentItem: parents[0],
      relationType: 'SEQUEL',
      node: { aniId: 173501, mal: 55556, title: 'Наруто: Новый сезон', category: 'Аниме', format: 'TV', status: 'RELEASING', year: 2026, extRating: '8.1' }
    },
    // Released sequel (duplicate entry from two records) -> first priority, merged once
    {
      parentItem: parents[0],
      relationType: 'SEQUEL',
      node: { aniId: 1735, mal: 1735, title: 'Наруто: Ураганные хроники', category: 'Аниме', format: 'TV', status: 'FINISHED', year: 2007, extRating: '8.3' }
    },
    {
      parentItem: { id: 3, title: 'Наруто (пересмотр)' },
      relationType: 'sequel',
      node: { aniId: 1735, mal: 1735, title: 'Наруто: Ураганные хроники', category: 'Аниме', format: 'TV', status: 'FINISHED', year: 2007, poster: 'https://example.com/shippuden.jpg' }
    }
  ];

  const missing = KirokuEngine.extractMissingSequels(parents, records, (n: any) => ownedMals.has(Number(n.mal)), 2026);
  assert.equal(missing.length, 3);
  assert.equal(missing[0].aniId, 1735);
  assert.equal(missing[0].statusBucket, 'released');
  assert.deepEqual(missing[0].parentTitles, ['Наруто', 'Наруто (пересмотр)']);
  assert.equal(missing[0].poster, 'https://example.com/shippuden.jpg');
  assert.equal(missing[1].aniId, 173501);
  assert.equal(missing[1].statusBucket, 'ongoing');
  assert.equal(missing[2].aniId, 173500);
  assert.equal(missing[2].statusBucket, 'announced');
});

test('serializeTitlePageSnapshot and parseTitlePageSnapshot preserve core fields and reject invalid payloads', () => {
  const raw = KirokuEngine.serializeTitlePageSnapshot({
    id: 'local_42',
    aniId: 21,
    mal: 21,
    title: 'Ван-Пис',
    titleEn: 'One Piece',
    category: 'Аниме',
    format: 'TV',
    year: '1999',
    eps: 1122,
    ongoing: true,
    poster: 'https://example.com/op.jpg',
    banner: 'data:image/png;base64,HUGE_BASE64_SHOULD_BE_SKIPPED',
    tags: ['Приключения', 'Экшен'],
    desc: 'История о пиратах'
  });
  assert.ok(raw.length > 0 && raw.length < 2000);
  const parsed = KirokuEngine.parseTitlePageSnapshot(raw);
  assert.ok(parsed);
  assert.equal(parsed.id, 'local_42');
  assert.equal(parsed.aniId, 21);
  assert.equal(parsed.title, 'Ван-Пис');
  assert.equal(parsed.ongoing, true);
  assert.equal(parsed.poster, 'https://example.com/op.jpg');
  assert.equal(parsed.banner, undefined);
  assert.deepEqual(parsed.tags, ['Приключения', 'Экшен']);

  assert.equal(KirokuEngine.serializeTitlePageSnapshot(null), '');
  assert.equal(KirokuEngine.serializeTitlePageSnapshot({ title: '   ' }), '');
  assert.equal(KirokuEngine.parseTitlePageSnapshot(''), null);
  assert.equal(KirokuEngine.parseTitlePageSnapshot('{broken'), null);
  assert.equal(KirokuEngine.parseTitlePageSnapshot(JSON.stringify({ category: 'Аниме' })), null);
  assert.equal(KirokuEngine.parseTitlePageSnapshot('x'.repeat(20000)), null);
});

test('parseCatalogYearInput and buildFuzzyDateBounds ignore partial digits and produce valid YYYYMMDD bounds', () => {
  assert.equal(KirokuEngine.parseCatalogYearInput(''), 0);
  assert.equal(KirokuEngine.parseCatalogYearInput('2'), 0);
  assert.equal(KirokuEngine.parseCatalogYearInput('200'), 0);
  assert.equal(KirokuEngine.parseCatalogYearInput('1899'), 0);
  assert.equal(KirokuEngine.parseCatalogYearInput('2004'), 2004);

  const openEnd = KirokuEngine.buildFuzzyDateBounds('2004', '');
  assert.deepEqual(openEnd, { yrFrom: 2004, yrTo: 0, sg: 20031231, sl: undefined });

  const openStart = KirokuEngine.buildFuzzyDateBounds('', '2004');
  assert.deepEqual(openStart, { yrFrom: 0, yrTo: 2004, sg: undefined, sl: 20050101 });

  const reversed = KirokuEngine.buildFuzzyDateBounds('2020', '2004');
  assert.deepEqual(reversed, { yrFrom: 2004, yrTo: 2020, sg: 20031231, sl: 20210101 });
});

test('parseDirectIdQuery, collectExternalIdBadges, and itemMatchesIdQuery handle numeric and prefixed IDs cleanly', () => {
  assert.deepEqual(KirokuEngine.parseDirectIdQuery('154587'), { source: 'any', numericId: 154587, raw: '154587' });
  assert.deepEqual(KirokuEngine.parseDirectIdQuery('al:21'), { source: 'anilist', numericId: 21, raw: 'al:21' });
  assert.deepEqual(KirokuEngine.parseDirectIdQuery('mal:21'), { source: 'mal', numericId: 21, raw: 'mal:21' });
  assert.deepEqual(KirokuEngine.parseDirectIdQuery('tmdb:tv/1396'), { source: 'tmdb', tmdbType: 'tv', tmdbPath: 'tv/1396', numericId: 1396, raw: 'tmdb:tv/1396' });
  assert.deepEqual(KirokuEngine.parseDirectIdQuery('tt0903747'), { source: 'imdb', imdbId: 'tt0903747', numericId: 0, raw: 'tt0903747' });
  assert.deepEqual(
    KirokuEngine.parseDirectIdQuery('a96676e5-8ae2-425e-b549-7f15dd34a6d8'),
    { source: 'mangadex', mdId: 'a96676e5-8ae2-425e-b549-7f15dd34a6d8', numericId: 0, raw: 'a96676e5-8ae2-425e-b549-7f15dd34a6d8' }
  );
  assert.equal(KirokuEngine.parseDirectIdQuery('One Piece'), null);
  assert.equal(KirokuEngine.parseDirectIdQuery('100 дней юри'), null);

  const badges = KirokuEngine.collectExternalIdBadges({ aniId: 21, mal: 21, shikiId: 21, tmdb: 'tv/37854' });
  assert.equal(badges.length, 3);
  assert.equal(badges[0].label, 'AniList');
  assert.equal(badges[1].label, 'MAL / Shiki');
  assert.equal(badges[2].label, 'TMDB');

  const sampleItem = { id: 999, aniId: 154587, mal: 52991, tmdb: 'tv/1396', imdbId: 'tt0903747' };
  assert.equal(KirokuEngine.itemMatchesIdQuery(sampleItem, '154587'), true);
  assert.equal(KirokuEngine.itemMatchesIdQuery(sampleItem, 'mal:52991'), true);
  assert.equal(KirokuEngine.itemMatchesIdQuery(sampleItem, 'tmdb:1396'), true);
  assert.equal(KirokuEngine.itemMatchesIdQuery(sampleItem, 'tt0903747'), true);
  assert.equal(KirokuEngine.itemMatchesIdQuery(sampleItem, 'al:999999'), false);
});

test('toggleTagInCommaList adds and removes tags case-insensitively without duplicates', () => {
  const r1 = KirokuEngine.toggleTagInCommaList('Экшен, Драма', 'Фэнтези');
  assert.deepEqual(r1, { value: 'Экшен, Драма, Фэнтези', active: true });
  const r2 = KirokuEngine.toggleTagInCommaList(r1.value, 'драма');
  assert.deepEqual(r2, { value: 'Экшен, Фэнтези', active: false });
  const r3 = KirokuEngine.toggleTagInCommaList('', 'Юри');
  assert.deepEqual(r3, { value: 'Юри', active: true });
});

test('shouldFallbackAfterCloudReadError stops cascading timeout/quota queries while allowing schema fallbacks', () => {
  assert.equal(KirokuEngine.shouldFallbackAfterCloudReadError({ code: 'deadline-exceeded' }), false);
  assert.equal(KirokuEngine.shouldFallbackAfterCloudReadError({ code: 'resource-exhausted' }), false);
  assert.equal(KirokuEngine.shouldFallbackAfterCloudReadError({ code: 'unavailable' }), false);
  assert.equal(KirokuEngine.shouldFallbackAfterCloudReadError(new Error('Превышено время ожидания ответа Firestore')), false);
  assert.equal(KirokuEngine.shouldFallbackAfterCloudReadError({ code: 'permission-denied' }), true);
  assert.equal(KirokuEngine.shouldFallbackAfterCloudReadError({ code: 'failed-precondition' }), true);
  assert.equal(KirokuEngine.shouldFallbackAfterCloudReadError({ code: 'not-found' }), true);
});

test('canCombineChunksAndProfileInSingleBatch combines normal saves into 1 atomic batch and respects Firestore limits', () => {
  const smallChunk = { chunkIdx: 0, chunkTotal: 1, count: 120, payloadJson: JSON.stringify([{ id: 1, title: 'A' }]) };
  assert.equal(KirokuEngine.canCombineChunksAndProfileInSingleBatch([[smallChunk]], 0, 4096), true);
  assert.equal(KirokuEngine.canCombineChunksAndProfileInSingleBatch([], 2, 4096), true);
  assert.equal(KirokuEngine.canCombineChunksAndProfileInSingleBatch([[smallChunk], [smallChunk]], 0, 4096), false);
  assert.equal(KirokuEngine.canCombineChunksAndProfileInSingleBatch([[smallChunk]], 301, 4096), false);
  assert.equal(KirokuEngine.canCombineChunksAndProfileInSingleBatch([[smallChunk]], 0, 7000000), false);
});

test('decodeFirestoreRestDocument decodes nested Firestore REST fields cleanly', () => {
  const decoded = KirokuEngine.decodeFirestoreRestDocument({
    name: 'projects/test/databases/(default)/documents/items/prof_u1',
    fields: {
      name: { stringValue: 'Aki' },
      colStorageV2: { booleanValue: true },
      colChunkCount: { integerValue: '2' },
      rating: { doubleValue: 9.5 },
      emptyVal: { nullValue: null },
      customLists: { arrayValue: { values: [{ stringValue: 'Топ' }, { stringValue: 'Осень' }] } },
      emptyArr: { arrayValue: {} },
      listMeta: {
        mapValue: {
          fields: {
            Топ: { mapValue: { fields: { color: { stringValue: 'green' }, pin: { booleanValue: true } } } }
          }
        }
      },
      emptyMap: { mapValue: {} }
    }
  });
  assert.deepEqual(decoded, {
    name: 'Aki',
    colStorageV2: true,
    colChunkCount: 2,
    rating: 9.5,
    emptyVal: null,
    customLists: ['Топ', 'Осень'],
    emptyArr: [],
    listMeta: { Топ: { color: 'green', pin: true } },
    emptyMap: {}
  });
});

test('isReadCategory and getStatusLabelForCategory consistently use reading labels for manga/ranobe/manhwa and watching labels for video', () => {
  assert.equal(KirokuEngine.isReadCategory('Манга'), true);
  assert.equal(KirokuEngine.isReadCategory('Ранобэ'), true);
  assert.equal(KirokuEngine.isReadCategory('Манхва'), true);
  assert.equal(KirokuEngine.isReadCategory('Маньхуа'), true);
  assert.equal(KirokuEngine.isReadCategory('Комикс'), true);
  assert.equal(KirokuEngine.isReadCategory('Аниме'), false);
  assert.equal(KirokuEngine.isReadCategory('Фильм'), false);

  assert.equal(KirokuEngine.getStatusLabelForCategory('Просмотрено/Прочитано', 'Манга'), 'Прочитано');
  assert.equal(KirokuEngine.getStatusLabelForCategory('Смотрю/Читаю', 'Манга'), 'Читаю');
  assert.equal(KirokuEngine.getStatusLabelForCategory('Пересматриваю', 'Манга'), 'Перечитываю');
  assert.equal(KirokuEngine.getStatusLabelForCategory('Просмотрено/Прочитано', 'Ранобэ'), 'Прочитано');
  assert.equal(KirokuEngine.getStatusLabelForCategory('Просмотрено/Прочитано', 'Манхва'), 'Прочитано');

  assert.equal(KirokuEngine.getStatusLabelForCategory('Просмотрено/Прочитано', 'Аниме'), 'Просмотрено');
  assert.equal(KirokuEngine.getStatusLabelForCategory('Смотрю/Читаю', 'Аниме'), 'Смотрю');
  assert.equal(KirokuEngine.getStatusLabelForCategory('Пересматриваю', 'Сериал'), 'Пересматриваю');

  assert.equal(KirokuEngine.getStatusLabelForCategory('Просмотрено/Прочитано', 'Всё'), 'Просмотрено / Прочитано');
  assert.equal(KirokuEngine.getStatusLabelForCategory('Смотрю/Читаю', ''), 'Смотрю / Читаю');
  assert.equal(KirokuEngine.getStatusLabelForCategory('В планах', 'Манга'), 'В планах');
});

test('normalizeExternalRatingInput validates 0-10 bounds, handles commas, and strips sentinel custom source', () => {
  assert.deepEqual(KirokuEngine.normalizeExternalRatingInput('8,65', 'MangaUpdates'), { valid: true, rating: '8.65', source: 'MangaUpdates' });
  assert.deepEqual(KirokuEngine.normalizeExternalRatingInput('8.50', '  AniList  '), { valid: true, rating: '8.5', source: 'AniList' });
  assert.deepEqual(KirokuEngine.normalizeExternalRatingInput('', '__custom__'), { valid: true, rating: '', source: '' });
  assert.deepEqual(KirokuEngine.normalizeExternalRatingInput('7.9', '__custom__'), { valid: true, rating: '7.9', source: '' });
  assert.equal(KirokuEngine.normalizeExternalRatingInput('10.5', 'AniList').valid, false);
  assert.equal(KirokuEngine.normalizeExternalRatingInput('-1', 'Shikimori').valid, false);
  assert.equal(KirokuEngine.normalizeExternalRatingInput('abc', 'IMDb').valid, false);
});

test('pickFresherLocalItems + hydrateStrippedBase64FromIdb restores uploaded posters when localStorage is newer than IDB, without resurrecting cleared posters', () => {
  const uploadedDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAA==';
  const badgeDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
  const idbItems = [
    { id: 1, title: 'Манга с обложкой', poster: uploadedDataUrl, badgeCharImg: badgeDataUrl, updatedAt: 1000 },
    { id: 2, title: 'Удалили обложку вручную', poster: uploadedDataUrl, updatedAt: 1000 },
    { id: 3, title: 'Старая запись без маркера', poster: uploadedDataUrl, updatedAt: 1000 }
  ];
  const lsItems = [
    { id: 1, title: 'Манга с обложкой (обновлён прогресс)', poster: '', _posterInIdb: 1, badgeCharImg: '', _badgeInIdb: 1, updatedAt: 2000 },
    { id: 2, title: 'Удалили обложку вручную', poster: '', updatedAt: 2000 },
    { id: 3, title: 'Старая запись без маркера', poster: '', updatedAt: 1000 }
  ];

  const picked = KirokuEngine.pickFresherLocalItems({
    idbItems,
    idbUpdatedAt: 1000,
    lsItems,
    lsUpdatedAt: 2000,
    lsMetaCount: 3
  });
  assert.equal(picked.source, 'ls');
  assert.equal(picked.items[0].poster, uploadedDataUrl);
  assert.equal(picked.items[0].badgeCharImg, badgeDataUrl);
  assert.equal('_posterInIdb' in picked.items[0], false);
  assert.equal('_badgeInIdb' in picked.items[0], false);
  assert.equal(picked.items[1].poster, '');
  assert.equal(picked.items[2].poster, uploadedDataUrl);

  const sanitized = KirokuEngine.sanitizeItemForChunk({ id: 1, title: 'Test', _posterInIdb: 1, _badgeInIdb: 1 });
  assert.equal('_posterInIdb' in sanitized, false);
  assert.equal('_badgeInIdb' in sanitized, false);
});

test('preserveLocalUploadedPostersOnCloudMerge keeps local base64 cover when cloud lacks poster at same/older updatedAt, but respects newer remote clear', () => {
  const uploadedDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAA==';
  const localItems = [
    { id: 10, title: 'Локальная обложка', poster: uploadedDataUrl, updatedAt: 5000 },
    { id: 11, title: 'Очищена на другом устройстве', poster: uploadedDataUrl, updatedAt: 5000 },
    { id: 12, title: 'Обложка по ссылке из облака', poster: uploadedDataUrl, updatedAt: 5000 }
  ];
  const cloudItems = [
    { id: 10, title: 'Локальная обложка', poster: '', updatedAt: 5000 },
    { id: 11, title: 'Очищена на другом устройстве', poster: '', updatedAt: 9000 },
    { id: 12, title: 'Обложка по ссылке из облака', poster: 'https://example.com/cover.jpg', updatedAt: 5000 }
  ];

  const merged = KirokuEngine.preserveLocalUploadedPostersOnCloudMerge(cloudItems, localItems);
  assert.equal(merged[0].poster, uploadedDataUrl);
  assert.equal(merged[1].poster, '');
  assert.equal(merged[2].poster, 'https://example.com/cover.jpg');
});

test('Додзинси subKind/format displays as Додзинси, uses reading status labels, and filters cleanly in Манга category', () => {
  const fmtRu = { MANGA: 'Манга', DOUJIN: 'Додзинси', ONE_SHOT: 'Ваншот' };
  assert.equal(KirokuEngine.resolveDisplayFormatLabel({ category: 'Манга', subKind: 'Додзинси', format: 'MANGA' }, fmtRu), 'Додзинси');
  assert.equal(KirokuEngine.resolveDisplayFormatLabel({ category: 'Манга', format: 'DOUJIN' }, fmtRu), 'Додзинси');
  assert.equal(KirokuEngine.isReadCategory('Додзинси'), true);
  assert.equal(KirokuEngine.getStatusLabelForCategory('Просмотрено/Прочитано', 'Додзинси'), 'Прочитано');
  assert.equal(KirokuEngine.getStatusLabelForCategory('Смотрю/Читаю', 'Додзинси'), 'Читаю');

  const itemDj = { category: 'Манга', subKind: 'Додзинси' };
  const itemJp = { category: 'Манга', subKind: 'Манга' };
  const getSub = (x: { subKind?: string }) => x.subKind || 'Манга';
  assert.equal(KirokuEngine.matchesCategoryFilter(itemDj, { cat: 'Манга', kind: 'Додзинси', getMangaSubKind: getSub }), true);
  assert.equal(KirokuEngine.matchesCategoryFilter(itemJp, { cat: 'Манга', kind: 'Додзинси', getMangaSubKind: getSub }), false);
  assert.equal(KirokuEngine.matchesCategoryFilter(itemDj, { cat: 'Манга', kind: 'Все', getMangaSubKind: getSub }), true);
});

test('Protected system manual collection auto-matches manual/unlinked titles, supports renaming, and locks picker mutations', () => {
  const sysKey = KirokuEngine.SYSTEM_MANUAL_LIST_KEY;
  assert.equal(sysKey, '__sys_manual__');
  assert.equal(KirokuEngine.resolveManualListName({}), 'Добавлено вручную');
  assert.equal(KirokuEngine.resolveManualListName({ manualFolderName: '  Мои ручные  ' }), 'Мои ручные');

  const profCustom = { manualFolderName: 'Ручные тайтлы' };
  assert.equal(KirokuEngine.isSystemManualListRef(sysKey, profCustom), true);
  assert.equal(KirokuEngine.isSystemManualListRef('ручные тайтлы', profCustom), true);
  assert.equal(KirokuEngine.isSystemManualListRef('Избранное', profCustom), false);

  // Manual items (new with isManual: true and external rating source, plus legacy unlinked)
  const manualWithExtRating = { id: 1, title: 'Додзинси ручное', isManual: true, extRating: '8.4', extSrc: 'Shikimori' };
  const legacyUnlinked = { id: 2, title: 'Старый ручной тайтл', extSrc: 'AniList' };
  const catalogAni = { id: 3, title: 'Наруто', aniId: 20, lists: ['Ручные тайтлы', 'Избранное'] };
  const catalogShiki = { id: 4, title: 'Берсерк', shikiId: 2, lists: ['Избранное'] };
  const googleBooksItem = { id: 5, title: 'Batman', extSrc: 'Google Books' };

  assert.equal(KirokuEngine.isManualTitleItem(manualWithExtRating), true);
  assert.equal(KirokuEngine.isManualTitleItem(legacyUnlinked), true);
  assert.equal(KirokuEngine.isManualTitleItem(catalogAni), false);
  assert.equal(KirokuEngine.isManualTitleItem(catalogShiki), false);
  assert.equal(KirokuEngine.isManualTitleItem(googleBooksItem), false);

  // System filter matches ONLY manual/unlinked items (even if catalogAni had stale folder name in lists)
  assert.equal(KirokuEngine.itemMatchesListFilter(manualWithExtRating, sysKey, profCustom), true);
  assert.equal(KirokuEngine.itemMatchesListFilter(legacyUnlinked, sysKey, profCustom), true);
  assert.equal(KirokuEngine.itemMatchesListFilter(catalogAni, sysKey, profCustom), false);
  assert.equal(KirokuEngine.itemMatchesListFilter(catalogShiki, sysKey, profCustom), false);

  // Regular user filter still matches item.lists
  assert.equal(KirokuEngine.itemMatchesListFilter(catalogAni, 'избранное', profCustom), true);
  assert.equal(KirokuEngine.itemMatchesListFilter(manualWithExtRating, 'избранное', profCustom), false);

  // Stripping accidental system folder names from user lists
  assert.deepEqual(
    KirokuEngine.stripSystemManualListFromUserLists(['Ручные тайтлы', sysKey, 'Фэнтези', 'Драма'], profCustom),
    ['Фэнтези', 'Драма']
  );

  // Picker lists locked system folder first, blocks duplicate creation, reflects manual vs catalog membership
  const pickerForManual = KirokuEngine.filterAndListCollections(
    ['Фэнтези', 'Ручные тайтлы'],
    ['Фэнтези'],
    '',
    { 'фэнтези': 3 },
    { systemManualName: 'Ручные тайтлы', systemManualCount: 2, isManualItem: true }
  );
  assert.equal(pickerForManual.items.length, 2);
  assert.equal(pickerForManual.items[0].isSystem, true);
  assert.equal(pickerForManual.items[0].locked, true);
  assert.equal(pickerForManual.items[0].inList, true);
  assert.equal(pickerForManual.items[0].count, 2);
  assert.equal(pickerForManual.items[1].name, 'Фэнтези');
  assert.equal(pickerForManual.items[1].locked, false);

  const pickerForCatalog = KirokuEngine.filterAndListCollections(
    ['Фэнтези'],
    [],
    'ручные тайтлы',
    { 'фэнтези': 3 },
    { systemManualName: 'Ручные тайтлы', systemManualCount: 2, isManualItem: false }
  );
  assert.equal(pickerForCatalog.canCreateNew, false);
  assert.equal(pickerForCatalog.items.length, 1);
  assert.equal(pickerForCatalog.items[0].isSystem, true);
  assert.equal(pickerForCatalog.items[0].locked, true);
  assert.equal(pickerForCatalog.items[0].inList, false);
});

test('Clickable metadata transitions resolve catalog sections/tags cleanly, serialize history snapshots, and always clear stale search query', () => {
  // Section mapping
  assert.equal(KirokuEngine.mapItemCategoryToCatalogSection('Манга'), 'Манга');
  assert.equal(KirokuEngine.mapItemCategoryToCatalogSection('Додзинси'), 'Манга');
  assert.equal(KirokuEngine.mapItemCategoryToCatalogSection('Манхва'), 'Манга');
  assert.equal(KirokuEngine.mapItemCategoryToCatalogSection('Ранобэ'), 'Ранобэ');
  assert.equal(KirokuEngine.mapItemCategoryToCatalogSection('Фильм'), 'Кино и сериалы');
  assert.equal(KirokuEngine.mapItemCategoryToCatalogSection('Сериал'), 'Кино и сериалы');
  assert.equal(KirokuEngine.mapItemCategoryToCatalogSection('Аниме'), 'Аниме');

  // Tag resolution for AniList genres/tags and TMDB video genres
  const aniPairs = [
    ['g:Fantasy', 'Фэнтези'],
    ['t:Shounen', 'Сёнэн (для юношей)'],
    ['t:Dark Fantasy', 'Тёмное фэнтези / Дарк']
  ];
  const videoGenres = { '28': 'Боевик', '14': 'Фэнтези', '18': 'Драма', '878': 'Фантастика' };

  assert.equal(KirokuEngine.resolveCatalogTagKey('Фэнтези', false, aniPairs, videoGenres), 'g:Fantasy');
  assert.equal(KirokuEngine.resolveCatalogTagKey('Fantasy', false, aniPairs, videoGenres), 'g:Fantasy');
  assert.equal(KirokuEngine.resolveCatalogTagKey('g:Fantasy', false, aniPairs, videoGenres), 'g:Fantasy');
  assert.equal(KirokuEngine.resolveCatalogTagKey('Сёнэн', false, aniPairs, videoGenres), 't:Shounen');
  assert.equal(KirokuEngine.resolveCatalogTagKey('Дарк', false, aniPairs, videoGenres), 't:Dark Fantasy');
  assert.equal(KirokuEngine.resolveCatalogTagKey('Экшен', true, aniPairs, videoGenres), '28');
  assert.equal(KirokuEngine.resolveCatalogTagKey('Фэнтези', true, aniPairs, videoGenres), '14');
  assert.equal(KirokuEngine.resolveCatalogTagKey('Мой личный тег 123', false, aniPairs, videoGenres), '');

  // Catalog history snapshot preserves search, tags, and creator cleanly
  const catSnap = KirokuEngine.buildCatalogHistorySnapshot({
    g: 'Манга',
    q: '  Берсерк  ',
    tags: [['g:Fantasy', 1], ['g:Horror', -1], ['g:Ignored', 0]],
    creator: { kindType: 'author', nameStr: ' Кэнтаро Миура ', itemCat: 'Манга' },
    mode: 'top',
    ongOnly: true
  });
  assert.equal(catSnap.g, 'Манга');
  assert.equal(catSnap.q, 'Берсерк');
  assert.deepEqual(catSnap.tags, [['g:Fantasy', 1], ['g:Horror', -1]]);
  assert.deepEqual(catSnap.creator, { kindType: 'author', nameStr: 'Кэнтаро Миура', itemCat: 'Манга' });
  assert.equal(catSnap.mode, 'top');
  assert.equal(catSnap.ongOnly, true);

  // Collection history snapshot preserves search & xf metadata filter
  const colSnap = KirokuEngine.buildCollectionHistorySnapshot({
    q: '  Берсерк ',
    xf: { k: 'author', v: 'Кэнтаро Миура' },
    tag: 'Фэнтези',
    list: 'Все'
  });
  assert.equal(colSnap.q, 'Берсерк');
  assert.deepEqual(colSnap.xf, { k: 'author', v: 'Кэнтаро Миура' });
  assert.equal(colSnap.tag, 'Фэнтези');

  // Metadata transition clears stale search query while keeping the old snapshot untouched for Back navigation
  const nextColSnap = KirokuEngine.clearSearchForMetadataTransition(colSnap, {
    xf: { k: 'studio', v: 'OLM' }
  });
  assert.equal(colSnap.q, 'Берсерк');
  assert.equal(nextColSnap.q, '');
  assert.deepEqual(nextColSnap.xf, { k: 'studio', v: 'OLM' });
});

test('normalizeSearchText and tokenizeSearchText unify ё/е, hyphens, and punctuation', () => {
  assert.equal(KirokuEngine.normalizeSearchText('Звёздное дитя'), 'звездное дитя');
  assert.equal(KirokuEngine.normalizeSearchText('Ван-Пис!'), 'ван пис');
  assert.equal(KirokuEngine.normalizeSearchText('[Oshi no Ko] — Vol. 1'), 'oshi no ko vol 1');
  assert.deepEqual(KirokuEngine.tokenizeSearchText('  Синяя   тюрьма:   Блю-Лок '), ['синяя', 'тюрьма', 'блю', 'лок']);
  assert.equal(KirokuEngine.normalizeSearchText(''), '');
  assert.deepEqual(KirokuEngine.tokenizeSearchText('   '), []);
});

test('extractRuCacheMatches reverse-matches RUC Russian manga/anime keys and skips descriptions', () => {
  const ruc = {
    mangas121496: 'Поднятие уровня в одиночку',
    t_mangas_656: 'Бродяга',
    d_mangas_656: 'Описание манги Бродяга про Миямото Мусаси',
    animes16498: 'Атака титанов',
    mangas13: 'Ван-Пис',
    ranobe70261: 'Реинкарнация безработного'
  };

  const mangaHit = KirokuEngine.extractRuCacheMatches('поднятие уровня в одиночку', ruc, 'MANGA');
  assert.equal(mangaHit.length, 1);
  assert.equal(mangaHit[0].malId, 121496);
  assert.equal(mangaHit[0].exact, true);

  // Hyphenated Russian title matches space-separated query
  const onePiece = KirokuEngine.extractRuCacheMatches('Ван Пис', ruc, 'MANGA');
  assert.equal(onePiece.length, 1);
  assert.equal(onePiece[0].malId, 13);

  // Manga lookup ignores anime keys and description keys
  const animeSkipped = KirokuEngine.extractRuCacheMatches('Атака титанов', ruc, 'MANGA');
  assert.equal(animeSkipped.length, 0);
  const descSkipped = KirokuEngine.extractRuCacheMatches('Миямото Мусаси', ruc, 'MANGA');
  assert.equal(descSkipped.length, 0);

  // Anime lookup finds anime key
  const animeHit = KirokuEngine.extractRuCacheMatches('Атака титанов', ruc, 'ANIME');
  assert.equal(animeHit.length, 1);
  assert.equal(animeHit[0].malId, 16498);

  // Novel lookup finds ranobe key
  const novelHit = KirokuEngine.extractRuCacheMatches('Реинкарнация безработного', ruc, 'NOVEL');
  assert.equal(novelHit.length, 1);
  assert.equal(novelHit[0].malId, 70261);
});

test('rankShikimoriRuCandidates ranks main manga above homonyms/spin-offs/novels and detects weak matches', () => {
  // 1. Homonym tiebreak: "Бродяга" -> Vagabond (9.27) must beat Haikaisha (0)
  const vagabondRes = KirokuEngine.rankShikimoriRuCandidates(
    [
      { id: '99999', malId: 99999, name: 'Haikaisha', english: 'Haikaisha', russian: 'Бродяга', kind: 'manga', score: 0 },
      { id: '656', malId: 656, name: 'Vagabond', english: 'Vagabond', russian: 'Бродяга', kind: 'manga', score: 9.27 }
    ],
    'Бродяга',
    { isAnime: false, isNovel: false }
  );
  assert.equal(vagabondRes.hasStrongRuMatch, true);
  assert.equal(vagabondRes.malIds[0], 656);
  assert.equal(vagabondRes.enQueries[0], 'Vagabond');

  // 2. Main manga vs spin-off / one-shot / light_novel filtering
  const spinoffRes = KirokuEngine.rankShikimoriRuCandidates(
    [
      { id: '1', malId: 1, name: 'Oyakusoku no Neverland', english: 'Oyakusoku no Neverland', russian: 'Обещанный Неверленд: Спецвыпуск', kind: 'one_shot', score: 6.69 },
      { id: '2', malId: 2, name: 'Yakusoku no Neverland LN', english: 'The Promised Neverland', russian: 'Обещанный Неверленд', kind: 'light_novel', score: 8.5 },
      { id: '100128', malId: 100128, name: 'Yakusoku no Neverland', english: 'The Promised Neverland', russian: 'Обещанный Неверленд', kind: 'manga', score: 8.14 }
    ],
    'Обещанный Неверленд',
    { isAnime: false, isNovel: false }
  );
  assert.equal(spinoffRes.hasStrongRuMatch, true);
  assert.equal(spinoffRes.malIds.includes(2), false); // light_novel filtered out for Manga search
  assert.equal(spinoffRes.malIds[0], 100128);

  // 3. Weak Shikimori partial matches must set hasStrongRuMatch = false so translation fallback runs
  const tbateRes = KirokuEngine.rankShikimoriRuCandidates(
    [
      { id: '111', malId: 111, name: 'Start Over', english: 'Start Over', russian: 'Начало конца', kind: 'manga', score: 0 }
    ],
    'Начало после конца',
    { isAnime: false, isNovel: false }
  );
  assert.equal(tbateRes.hasStrongRuMatch, false);

  const sweetHomeRes = KirokuEngine.rankShikimoriRuCandidates(
    [
      { id: '222', malId: 222, name: 'Bitter Sweet Home', english: 'Bitter Sweet Home', russian: 'Горько-сладкий дом', kind: 'manga', score: 0 }
    ],
    'Сладкий дом',
    { isAnime: false, isNovel: false }
  );
  assert.equal(sweetHomeRes.hasStrongRuMatch, false);

  const madeInAbyssRes = KirokuEngine.rankShikimoriRuCandidates(
    [
      { id: '333', malId: 333, name: 'Naraku no Futari', english: 'Naraku no Futari', russian: 'Влюблённые в бездне', kind: 'manga', score: 6.8 }
    ],
    'Сделано в Бездне',
    { isAnime: false, isNovel: false }
  );
  assert.equal(madeInAbyssRes.hasStrongRuMatch, false);
});

test('rankCatalogSearchResults promotes exact Russian, translated English, and top MAL matches', () => {
  // Translated English fallback match (webtoon / unofficial Russian title)
  const rankedWebtoon = KirokuEngine.rankCatalogSearchResults(
    [
      { id: '1', mal: 111, title: 'Начало конца', en: 'Start Over', romaji: 'Start Over', ext: '6.0', poster: 'p1' },
      { id: '2', mal: 0, title: 'The Beginning After the End', en: 'The Beginning After the End', romaji: 'The Beginning After the End', ext: '8.7', poster: 'p2' }
    ],
    'Начало после конца',
    {
      malIds: [111],
      hasStrongRuMatch: false,
      translatedEn: 'The Beginning After the End',
      enQueries: ['The Beginning After the End', 'Start Over']
    }
  );
  assert.equal(rankedWebtoon[0].id, '2');

  // Strong Russian + MAL ID match beats spin-off anthology
  const rankedMain = KirokuEngine.rankCatalogSearchResults(
    [
      { id: 's1', mal: 500, title: 'Синяя тюрьма: Антология', en: 'Blue Lock Anthology', romaji: 'Blue Lock Anthology', ext: '7.0', poster: 'p1', format: 'ONE_SHOT' },
      { id: 'm1', mal: 114745, title: 'Синяя тюрьма: Блю Лок', en: 'Blue Lock', romaji: 'Blue Lock', ext: '8.4', poster: 'p2', format: 'MANGA' }
    ],
    'Синяя тюрьма',
    {
      malIds: [114745, 500],
      hasStrongRuMatch: true,
      translatedEn: 'Blue Lock',
      enQueries: ['Blue Lock']
    }
  );
  assert.equal(rankedMain[0].id, 'm1');
});

test('itemMatchesSearchText matches Russian/English titles, ё/е, hyphens, multi-word order, and IDs', () => {
  const onePiece = {
    id: 'local_1',
    title: 'Ван-Пис',
    titleEn: 'One Piece',
    romaji: 'One Piece',
    author: 'Эйитиро Ода',
    mal: 13,
    tags: ['Приключения', 'Сёнэн']
  };
  const oshi = {
    id: 'local_2',
    title: 'Звёздное дитя',
    titleEn: 'Oshi no Ko',
    romaji: '[Oshi no Ko]',
    mal: 126146
  };

  assert.equal(KirokuEngine.itemMatchesSearchText(onePiece, 'ван пис'), true);
  assert.equal(KirokuEngine.itemMatchesSearchText(onePiece, 'One Piece'), true);
  assert.equal(KirokuEngine.itemMatchesSearchText(onePiece, 'ода эйитиро'), true);
  assert.equal(KirokuEngine.itemMatchesSearchText(onePiece, 'mal:13'), true);
  assert.equal(KirokuEngine.itemMatchesSearchText(onePiece, 'Берсерк'), false);

  assert.equal(KirokuEngine.itemMatchesSearchText(oshi, 'звездное дитя'), true);
  assert.equal(KirokuEngine.itemMatchesSearchText(oshi, 'Звёздное дитя'), true);
  assert.equal(KirokuEngine.itemMatchesSearchText(oshi, 'oshi no ko'), true);
});

test('createCatalogCache.allValues returns non-expired cached arrays and omits expired entries', () => {
  const cache = KirokuEngine.createCatalogCache(1000, 10);
  cache.set('p1', [{ id: 'a' }], 100);
  cache.set('p2', [{ id: 'b' }], 500);

  assert.deepEqual(cache.allValues(600), [[{ id: 'a' }], [{ id: 'b' }]]);
  // At t=1200, p1 (set at 100, ttl 1000) is expired, p2 (set at 500) is still valid
  assert.deepEqual(cache.allValues(1200), [[{ id: 'b' }]]);
});

test('AniList tag rank thresholds and filterAniListTags exclude meme-tagged Yuri (Bocchi the Rock) and spoiler tags while keeping genuine Yuri and demographics', () => {
  assert.equal(KirokuEngine.getMinAniListTagRank('Yuri'), 75);
  assert.equal(KirokuEngine.getMinAniListTagRank("Boys' Love"), 75);
  assert.equal(KirokuEngine.getMinAniListTagRank('Shounen'), 60);
  assert.equal(KirokuEngine.getMinAniListTagRank('Seinen'), 60);
  assert.equal(KirokuEngine.getMinAniListTagRank('Isekai'), 65);

  assert.equal(KirokuEngine.mapAniListTagAlias('Yuri'), 'Yuri');
  assert.equal(KirokuEngine.mapAniListTagAlias('Yaoi'), "Boys' Love");
  assert.equal(KirokuEngine.mapAniListTagAlias('Harem'), 'Female Harem');
  assert.equal(KirokuEngine.mapAniListTagAlias('Reverse Harem'), 'Male Harem');
  assert.equal(KirokuEngine.mapAniListTagAlias('Time Travel'), 'Time Manipulation');

  // Query minTagRank: single Yuri -> 75; mixed Yuri + Shounen -> 60 (so API doesn't drop Shounen, client filters Yuri >= 75); empty -> undefined
  assert.equal(KirokuEngine.computeAniListQueryMinTagRank(['Yuri'], undefined), 75);
  assert.equal(KirokuEngine.computeAniListQueryMinTagRank(undefined, ['Yuri']), 75);
  assert.equal(KirokuEngine.computeAniListQueryMinTagRank(['Yuri', 'Shounen'], undefined), 60);
  assert.equal(KirokuEngine.computeAniListQueryMinTagRank(['Isekai'], undefined), 65);
  assert.equal(KirokuEngine.computeAniListQueryMinTagRank([], []), undefined);

  // Bocchi the Rock tags: Yuri rank 61 must be filtered out; CGDCT 86 & Band 94 stay
  const bocchiTags = [
    { name: 'Yuri', rank: 61, isMediaSpoiler: false },
    { name: 'Cute Girls Doing Cute Things', rank: 86, isMediaSpoiler: false },
    { name: 'Band', rank: 94, isMediaSpoiler: false },
    { name: 'Tragedy', rank: 82, isMediaSpoiler: true }
  ];
  const cleanBocchi = KirokuEngine.filterAniListTags(bocchiTags);
  assert.deepEqual(cleanBocchi.map((t: { name: string }) => t.name), ['Band', 'Cute Girls Doing Cute Things']);

  // Bloom Into You tags: Yuri rank 98 stays at #1
  const bloomTags = [
    { name: 'School', rank: 74, isMediaSpoiler: false },
    { name: 'Yuri', rank: 98, isMediaSpoiler: false }
  ];
  const cleanBloom = KirokuEngine.filterAniListTags(bloomTags);
  assert.deepEqual(cleanBloom.map((t: { name: string }) => t.name), ['Yuri', 'School']);

  // Attack on Titan: Shounen rank 63 stays (demographic threshold is 60), Bleach Isekai 50 is excluded
  const mixed = [
    { name: 'Shounen', rank: 63, isMediaSpoiler: false },
    { name: 'Isekai', rank: 50, isMediaSpoiler: false }
  ];
  assert.deepEqual(KirokuEngine.filterAniListTags(mixed).map((t: { name: string }) => t.name), ['Shounen']);
});

test('classifyAniListYuriSubtype and matchesAniListYuriFilter cleanly separate light Shoujo Ai from explicit/ecchi Yuri', () => {
  // 1. Light romance (Bloom Into You): Yuri rank 98, non-adult, no Ecchi/Hentai -> Shoujo Ai
  const bloomIntoYou = {
    isAdult: false,
    genres: ['Drama', 'Romance', 'Slice of Life'],
    tags: [
      { name: 'Yuri', rank: 98, isMediaSpoiler: false },
      { name: 'School', rank: 75, isMediaSpoiler: false }
    ]
  };
  assert.equal(KirokuEngine.classifyAniListYuriSubtype(bloomIntoYou), 'Shoujo Ai');

  // 2. Ecchi Yuri (Gushing Over Magical Girls): Yuri rank 90 + Ecchi genre -> Yuri
  const gushingOver = {
    isAdult: false,
    genres: ['Comedy', 'Ecchi', 'Mahou Shoujo'],
    tags: [
      { name: 'Yuri', rank: 90, isMediaSpoiler: false },
      { name: 'BDSM', rank: 88, isMediaSpoiler: false }
    ]
  };
  assert.equal(KirokuEngine.classifyAniListYuriSubtype(gushingOver), 'Yuri');

  // 3. Adult 18+ Yuri -> Yuri
  const adultYuri = {
    isAdult: true,
    genres: ['Hentai', 'Romance'],
    tags: [{ name: 'Yuri', rank: 95, isMediaSpoiler: false }]
  };
  assert.equal(KirokuEngine.classifyAniListYuriSubtype(adultYuri), 'Yuri');

  // 4. Non-Yuri meme-tagged show (Bocchi the Rock, Yuri rank 61) -> null (neither Shoujo Ai nor Yuri!)
  const bocchi = {
    isAdult: false,
    genres: ['Comedy', 'Music', 'Slice of Life'],
    tags: [
      { name: 'Yuri', rank: 61, isMediaSpoiler: false },
      { name: 'Band', rank: 94, isMediaSpoiler: false }
    ]
  };
  assert.equal(KirokuEngine.classifyAniListYuriSubtype(bocchi), null);

  // Filter mode: wantShoujoAi matches ONLY Bloom Into You; wantExplicitYuri matches ONLY Gushing Over & Adult Yuri
  const shoujoMode = KirokuEngine.getAniListYuriFilterMode(['Shoujo Ai'], []);
  assert.equal(shoujoMode.wantShoujoAi, true);
  assert.equal(shoujoMode.wantExplicitYuri, false);
  assert.equal(KirokuEngine.matchesAniListYuriFilter(bloomIntoYou, shoujoMode), true);
  assert.equal(KirokuEngine.matchesAniListYuriFilter(gushingOver, shoujoMode), false);
  assert.equal(KirokuEngine.matchesAniListYuriFilter(adultYuri, shoujoMode), false);
  assert.equal(KirokuEngine.matchesAniListYuriFilter(bocchi, shoujoMode), false);

  const yuriMode = KirokuEngine.getAniListYuriFilterMode(['Yuri'], []);
  assert.equal(yuriMode.wantShoujoAi, false);
  assert.equal(yuriMode.wantExplicitYuri, true);
  assert.equal(KirokuEngine.matchesAniListYuriFilter(bloomIntoYou, yuriMode), false);
  assert.equal(KirokuEngine.matchesAniListYuriFilter(gushingOver, yuriMode), true);
  assert.equal(KirokuEngine.matchesAniListYuriFilter(adultYuri, yuriMode), true);
  assert.equal(KirokuEngine.matchesAniListYuriFilter(bocchi, yuriMode), false);

  // Exclude only explicit Yuri keeps light Shoujo Ai!
  const exclExplicit = KirokuEngine.getAniListYuriFilterMode([], ['Yuri']);
  assert.equal(KirokuEngine.matchesAniListYuriFilter(bloomIntoYou, exclExplicit), true);
  assert.equal(KirokuEngine.matchesAniListYuriFilter(gushingOver, exclExplicit), false);

  // Shikimori classifier: PG-13 Yuri (Bloom Into You / Citrus) -> Shoujo Ai; r_plus / Ecchi / rx / Hentai -> Yuri
  assert.equal(
    KirokuEngine.classifyShikimoriYuriSubtype({
      rating: 'pg_13',
      genres: [{ name: 'Drama' }, { name: 'Yuri' }, { name: 'School' }]
    }),
    'Shoujo Ai'
  );
  assert.equal(
    KirokuEngine.classifyShikimoriYuriSubtype({
      rating: 'r_plus',
      genres: [{ name: 'Comedy' }, { name: 'Ecchi' }, { name: 'Yuri' }]
    }),
    'Yuri'
  );
  assert.equal(
    KirokuEngine.classifyShikimoriYuriSubtype({
      rating: 'rx',
      genres: [{ name: 'Hentai' }, { name: 'Yuri' }]
    }),
    'Yuri'
  );
});

test('getStatusLabelForCategory and getCollectionStatusLabels distinguish Manga/Ranobe reading vs Watch vs mixed All (both Все and Всё)', () => {
  // Read categories
  for (const cat of ['Манга', 'Ранобэ', 'Манхва', 'Маньхуа', 'Додзинси', 'Комикс']) {
    assert.equal(KirokuEngine.getStatusLabelForCategory('Смотрю/Читаю', cat), 'Читаю');
    assert.equal(KirokuEngine.getStatusLabelForCategory('Просмотрено/Прочитано', cat), 'Прочитано');
    assert.equal(KirokuEngine.getStatusLabelForCategory('Пересматриваю', cat), 'Перечитываю');
  }
  // Watch categories
  for (const cat of ['Аниме', 'Фильм', 'Сериал', 'Мультфильм', 'Кино и сериалы']) {
    assert.equal(KirokuEngine.getStatusLabelForCategory('Смотрю/Читаю', cat), 'Смотрю');
    assert.equal(KirokuEngine.getStatusLabelForCategory('Просмотрено/Прочитано', cat), 'Просмотрено');
    assert.equal(KirokuEngine.getStatusLabelForCategory('Пересматриваю', cat), 'Пересматриваю');
  }
  // Both 'Все' (with е) and 'Всё' (with ё) and empty string return combined labels!
  for (const allCat of ['Все', 'Всё', 'All', '']) {
    assert.equal(KirokuEngine.getStatusLabelForCategory('Смотрю/Читаю', allCat), 'Смотрю / Читаю');
    assert.equal(KirokuEngine.getStatusLabelForCategory('Просмотрено/Прочитано', allCat), 'Просмотрено / Прочитано');
    assert.equal(KirokuEngine.getStatusLabelForCategory('Пересматриваю', allCat), 'Пересматриваю / Перечитываю');
  }

  // getCollectionStatusLabels adapts to actual items when activeCategory is 'Все'/'Всё'
  const onlyManga = [{ category: 'Манга' }, { category: 'Ранобэ' }];
  assert.deepEqual(KirokuEngine.getCollectionStatusLabels(onlyManga, 'Все'), {
    watching: 'Читаю',
    completed: 'Прочитано',
    rewatching: 'Перечитываю'
  });
  const onlyAnime = [{ category: 'Аниме' }, { category: 'Фильм' }];
  assert.deepEqual(KirokuEngine.getCollectionStatusLabels(onlyAnime, 'Всё'), {
    watching: 'Смотрю',
    completed: 'Просмотрено',
    rewatching: 'Пересматриваю'
  });
  const mixedItems = [{ category: 'Аниме' }, { category: 'Манга' }];
  assert.deepEqual(KirokuEngine.getCollectionStatusLabels(mixedItems, 'Все'), {
    watching: 'Смотрю / Читаю',
    completed: 'Просмотрено / Прочитано',
    rewatching: 'Пересматриваю / Перечитываю'
  });
  // Explicit category overrides items list
  assert.deepEqual(KirokuEngine.getCollectionStatusLabels(mixedItems, 'Манга'), {
    watching: 'Читаю',
    completed: 'Прочитано',
    rewatching: 'Перечитываю'
  });
});

test('computeCardProgressAction handles +1, -1, bounds, rapid-tap cooldown, locked items, and reachedTotal', () => {
  const manga = { category: 'Манга', status: 'Смотрю/Читаю', eps: 26, watchedEps: 10 };

  // Normal +1 step
  const stepUp = KirokuEngine.computeCardProgressAction(manga, 1, 5000, 0, 320);
  assert.equal(stepUp.allowed, true);
  assert.equal(stepUp.throttled, false);
  assert.equal(stepUp.prev, 10);
  assert.equal(stepUp.next, 11);
  assert.equal(stepUp.pct, 42);
  assert.equal(stepUp.reachedTotal, false);
  assert.equal(stepUp.canComplete, false);
  // Pure function: must not mutate input item
  assert.equal(manga.watchedEps, 10);

  // Rapid accidental double-tap within 320ms is throttled
  const throttled = KirokuEngine.computeCardProgressAction(manga, 1, 5150, 5000, 320);
  assert.equal(throttled.allowed, false);
  assert.equal(throttled.throttled, true);
  assert.equal(throttled.next, 10);

  // Tap after cooldown (>= 320ms) is allowed
  const afterCooldown = KirokuEngine.computeCardProgressAction(manga, -1, 5350, 5000, 320);
  assert.equal(afterCooldown.allowed, true);
  assert.equal(afterCooldown.throttled, false);
  assert.equal(afterCooldown.next, 9);

  // Lower bound at 0 prevents negative progress
  const zeroItem = { category: 'Аниме', status: 'Смотрю/Читаю', eps: 12, watchedEps: 0 };
  const underflow = KirokuEngine.computeCardProgressAction(zeroItem, -1, 6000, 0, 320);
  assert.equal(underflow.allowed, false);
  assert.equal(underflow.changed, false);
  assert.equal(underflow.next, 0);

  // Reaching final episode sets reachedTotal and canComplete
  const almostDone = { category: 'Аниме', status: 'Смотрю/Читаю', eps: 12, watchedEps: 11 };
  const finishStep = KirokuEngine.computeCardProgressAction(almostDone, 1, 7000, 0, 320);
  assert.equal(finishStep.allowed, true);
  assert.equal(finishStep.next, 12);
  assert.equal(finishStep.pct, 100);
  assert.equal(finishStep.reachedTotal, true);
  assert.equal(finishStep.canComplete, true);

  // Locked (already completed) item rejects steps
  const lockedItem = { category: 'Аниме', status: 'Просмотрено/Прочитано', eps: 12, watchedEps: 12 };
  const lockedRes = KirokuEngine.computeCardProgressAction(lockedItem, -1, 8000, 0, 320);
  assert.equal(lockedRes.allowed, false);
  assert.equal(lockedRes.locked, true);
});

test('completeItemFromProgress transitions to completed and restoreItemProgressSnapshot reverts losslessly', () => {
  const anime: Record<string, any> = {
    id: 42,
    category: 'Аниме',
    status: 'Смотрю/Читаю',
    eps: 12,
    watchedEps: 12
  };
  const ts = 1760000000000;
  const res = KirokuEngine.completeItemFromProgress(anime, ts);
  assert.equal(res.changed, true);
  assert.equal(anime.status, 'Просмотрено/Прочитано');
  assert.equal(anime.completedAt, ts);
  assert.equal(anime.watchedEps, 12);

  // Calling complete again is a safe no-op
  const repeat = KirokuEngine.completeItemFromProgress(anime, ts + 1000);
  assert.equal(repeat.changed, false);

  // Undo restores exact prior state (including removing completedAt when previously unset)
  const restored = KirokuEngine.restoreItemProgressSnapshot(anime, res.snapshot);
  assert.equal(restored, true);
  assert.equal(anime.status, 'Смотрю/Читаю');
  assert.equal(anime.completedAt, undefined);
  assert.equal(anime.watchedEps, 12);
});

test('collectCollectionActiveFilters collects all active filters with category-aware labels, moreCount, and showResetAll threshold', () => {
  // Default empty state
  const empty = KirokuEngine.collectCollectionActiveFilters({
    searchQuery: '   ',
    cat: 'Всё',
    status: 'Все',
    tagValue: 'Все',
    listValue: 'Все'
  });
  assert.equal(empty.totalCount, 0);
  assert.equal(empty.moreCount, 0);
  assert.equal(empty.hasAny, false);
  assert.equal(empty.showResetAll, false);

  // Single filter -> hasAny true, showResetAll false
  const single = KirokuEngine.collectCollectionActiveFilters({
    cat: 'Аниме',
    status: 'Все',
    tagValue: 'Все',
    listValue: 'Все'
  });
  assert.equal(single.totalCount, 1);
  assert.equal(single.hasAny, true);
  assert.equal(single.showResetAll, false);
  assert.equal(single.filters[0].key, 'cat');
  assert.equal(single.filters[0].label, 'Категория: Аниме');

  // Multiple filters with Manga category -> status chip uses reading label («Прочитано»), moreCount counts ongOnly+tag+list
  const multi = KirokuEngine.collectCollectionActiveFilters({
    searchQuery: 'берсерк',
    cat: 'Манга',
    kind: 'Манхва',
    status: 'Просмотрено/Прочитано',
    ongOnly: true,
    tagValue: 'экшен',
    tagLabel: 'Экшен',
    listValue: 'list_1',
    listLabel: '📁 Любимая манга',
    xf: { k: 'author', v: 'Кэнтаро Миура' }
  });
  assert.equal(multi.totalCount, 8);
  assert.equal(multi.moreCount, 3);
  assert.equal(multi.showResetAll, true);
  const byKey = Object.fromEntries(multi.filters.map((f: { key: string; label: string }) => [f.key, f.label]));
  assert.equal(byKey.search, '🔍 «берсерк»');
  assert.equal(byKey.cat, 'Категория: Манга');
  assert.equal(byKey.kind, 'Вид: Манхва');
  assert.equal(byKey.status, 'Прочитано');
  assert.equal(byKey.ongOnly, 'Онгоинг');
  assert.equal(byKey.tag, 'Жанр: Экшен');
  assert.equal(byKey.list, '📁 Любимая манга');
  assert.equal(byKey.xf, 'Автор: Кэнтаро Миура');
});

test('computeCardStaggerDelayMs computes smooth bounded cascade delays and clamps extremes', () => {
  assert.equal(KirokuEngine.computeCardStaggerDelayMs(0), 0);
  assert.equal(KirokuEngine.computeCardStaggerDelayMs(-5), 0);
  assert.equal(KirokuEngine.computeCardStaggerDelayMs(Number.NaN), 0);
  assert.equal(KirokuEngine.computeCardStaggerDelayMs(1), 18);
  assert.equal(KirokuEngine.computeCardStaggerDelayMs(5), 90);
  assert.equal(KirokuEngine.computeCardStaggerDelayMs(12), 216);
  // Caps at maxIndex so card #500 never waits 9 seconds
  assert.equal(KirokuEngine.computeCardStaggerDelayMs(500), 216);
  assert.equal(KirokuEngine.computeCardStaggerDelayMs(10, 20, 6), 120);
});

test('getInitialCloudRetryDelayMs and computeInitialCloudNextDelayMs escalate 3s -> 10s -> 30s -> 60s and respect quota cooldown', () => {
  assert.deepEqual([...KirokuEngine.INITIAL_CLOUD_RETRY_DELAYS_MS], [3000, 10000, 30000, 60000]);
  assert.equal(KirokuEngine.getInitialCloudRetryDelayMs(-1), 3000);
  assert.equal(KirokuEngine.getInitialCloudRetryDelayMs(0), 3000);
  assert.equal(KirokuEngine.getInitialCloudRetryDelayMs(1), 10000);
  assert.equal(KirokuEngine.getInitialCloudRetryDelayMs(2), 30000);
  assert.equal(KirokuEngine.getInitialCloudRetryDelayMs(3), 60000);
  assert.equal(KirokuEngine.getInitialCloudRetryDelayMs(12), 60000);

  // Without quota cooldown -> regular escalating delay
  assert.equal(KirokuEngine.computeInitialCloudNextDelayMs({ attemptIndex: 0, quotaBlockedUntil: 0, nowMs: 10000 }), 3000);
  assert.equal(KirokuEngine.computeInitialCloudNextDelayMs({ attemptIndex: 1, quotaBlockedUntil: 5000, nowMs: 10000 }), 10000);

  // With active quota cooldown -> waits until quotaBlockedUntil + 1s buffer
  assert.equal(
    KirokuEngine.computeInitialCloudNextDelayMs({ attemptIndex: 0, quotaBlockedUntil: 100000, nowMs: 10000 }),
    91000
  );
  // Short remaining quota cooldown still respects base delay
  assert.equal(
    KirokuEngine.computeInitialCloudNextDelayMs({ attemptIndex: 2, quotaBlockedUntil: 15000, nowMs: 10000 }),
    30000
  );
});

test('resolveEmptyCollectionUiState never shows empty state for cloud users until server confirms empty', () => {
  // Before local hydration completes -> loading
  assert.equal(
    KirokuEngine.resolveEmptyCollectionUiState({ isCloudUser: false, loaded: false }),
    'loading'
  );
  // Local mode after load -> empty
  assert.equal(
    KirokuEngine.resolveEmptyCollectionUiState({ isCloudUser: false, loaded: true }),
    'empty'
  );
  // Cloud user waiting for auth resolution -> loading (NOT empty!)
  assert.equal(
    KirokuEngine.resolveEmptyCollectionUiState({
      isCloudUser: true,
      loaded: true,
      authReady: false,
      isInitialCloudLoading: false,
      initialCloudSyncDone: false,
      initialCloudSyncBlocked: false,
      isOnline: true,
      isOfflineFallback: false
    }),
    'loading'
  );
  // Cloud user actively fetching from server -> loading
  assert.equal(
    KirokuEngine.resolveEmptyCollectionUiState({
      isCloudUser: true,
      loaded: true,
      authReady: true,
      isInitialCloudLoading: true,
      initialCloudSyncDone: false,
      initialCloudSyncBlocked: true
    }),
    'loading'
  );
  // Cloud user failed / blocked / unconfirmed -> error_cloud (NOT empty!)
  assert.equal(
    KirokuEngine.resolveEmptyCollectionUiState({
      isCloudUser: true,
      loaded: true,
      authReady: true,
      isInitialCloudLoading: false,
      initialCloudSyncDone: false,
      initialCloudSyncBlocked: true,
      hasCloudError: false,
      isOnline: true
    }),
    'error_cloud'
  );
  // Cloud user in __FIREBASE_OFFLINE_FALLBACK -> error_cloud (even if authReady false)
  assert.equal(
    KirokuEngine.resolveEmptyCollectionUiState({
      isCloudUser: true,
      loaded: true,
      authReady: false,
      isInitialCloudLoading: false,
      initialCloudSyncDone: false,
      isOfflineFallback: true
    }),
    'error_cloud'
  );
  // Cloud user hit quota -> error_quota
  assert.equal(
    KirokuEngine.resolveEmptyCollectionUiState({
      isCloudUser: true,
      loaded: true,
      authReady: true,
      isInitialCloudLoading: false,
      initialCloudSyncDone: false,
      isQuotaBlocked: true
    }),
    'error_quota'
  );
  // Cloud user with server-confirmed empty collection -> empty
  assert.equal(
    KirokuEngine.resolveEmptyCollectionUiState({
      isCloudUser: true,
      loaded: true,
      authReady: true,
      isInitialCloudLoading: false,
      initialCloudSyncDone: true,
      initialCloudSyncBlocked: false,
      hasCloudError: false,
      isOnline: true,
      isOfflineFallback: false
    }),
    'empty'
  );
  // Cloud user marked done earlier but has active cloud error -> error_cloud
  assert.equal(
    KirokuEngine.resolveEmptyCollectionUiState({
      isCloudUser: true,
      loaded: true,
      authReady: true,
      isInitialCloudLoading: false,
      initialCloudSyncDone: true,
      initialCloudSyncBlocked: false,
      hasCloudError: true
    }),
    'error_cloud'
  );
});

test('evaluateFirebaseRecoveryReload blocks auto-reload during modal/input editing and prevents infinite reload loops', () => {
  const now = 1000000;
  // Safe auto-reload with clean history
  const ok = KirokuEngine.evaluateFirebaseRecoveryReload({
    hasOpenModal: false,
    hasFocusedEditable: false,
    reloadTimestamps: [],
    nowMs: now,
    windowMs: 180000,
    maxReloads: 2
  });
  assert.equal(ok.canReload, true);
  assert.equal(ok.limitReached, false);
  assert.deepEqual(ok.prunedTimestamps, [now]);

  // Modal open -> defer auto-reload without counting against limit
  const modalBlocked = KirokuEngine.evaluateFirebaseRecoveryReload({
    hasOpenModal: true,
    hasFocusedEditable: false,
    reloadTimestamps: [now - 20000],
    nowMs: now,
    windowMs: 180000,
    maxReloads: 2
  });
  assert.equal(modalBlocked.canReload, false);
  assert.equal(modalBlocked.deferredReason, 'modal');
  assert.equal(modalBlocked.limitReached, false);
  assert.deepEqual(modalBlocked.prunedTimestamps, [now - 20000]);

  // Input focused -> defer auto-reload
  const inputBlocked = KirokuEngine.evaluateFirebaseRecoveryReload({
    hasOpenModal: false,
    hasFocusedEditable: true,
    reloadTimestamps: [],
    nowMs: now,
    windowMs: 180000,
    maxReloads: 2
  });
  assert.equal(inputBlocked.canReload, false);
  assert.equal(inputBlocked.deferredReason, 'input');
  assert.equal(inputBlocked.limitReached, false);

  // 2 recent reloads within window -> limit reached (stops infinite loop)
  const loopBlocked = KirokuEngine.evaluateFirebaseRecoveryReload({
    hasOpenModal: false,
    hasFocusedEditable: false,
    reloadTimestamps: [now - 60000, now - 15000],
    nowMs: now,
    windowMs: 180000,
    maxReloads: 2
  });
  assert.equal(loopBlocked.canReload, false);
  assert.equal(loopBlocked.limitReached, true);

  // Old timestamps outside window are pruned -> auto-reload allowed again
  const expired = KirokuEngine.evaluateFirebaseRecoveryReload({
    hasOpenModal: false,
    hasFocusedEditable: false,
    reloadTimestamps: [now - 300000, now - 250000],
    nowMs: now,
    windowMs: 180000,
    maxReloads: 2
  });
  assert.equal(expired.canReload, true);
  assert.equal(expired.limitReached, false);
  assert.deepEqual(expired.prunedTimestamps, [now]);

  // Explicit manual retry still reloads
  const manual = KirokuEngine.evaluateFirebaseRecoveryReload({
    hasOpenModal: true,
    hasFocusedEditable: true,
    reloadTimestamps: [now - 60000, now - 15000],
    nowMs: now,
    windowMs: 180000,
    maxReloads: 2,
    manual: true
  });
  assert.equal(manual.canReload, true);
  assert.equal(manual.limitReached, false);
});

test('buildCloudDiagnosticsProfileProbe contains strictly service fields without user profile data', () => {
  const probe = KirokuEngine.buildCloudDiagnosticsProfileProbe('uid_test_123', 1765000000000);
  assert.deepEqual(Object.keys(probe).sort(), ['isProfile', 'kind', 'lastVisit', 'userId']);
  assert.deepEqual(probe, {
    kind: 'profile',
    isProfile: true,
    userId: 'uid_test_123',
    lastVisit: 1765000000000
  });
});

test('buildTmdbTransportCandidates builds RU-accessible mirror routes, respects sticky preference and skips blocked routes', () => {
  const sample = 'https://api.themoviedb.org/3/trending/movie/week?api_key=abc&language=ru-RU&page=1';
  assert.equal(
    KirokuEngine.extractTmdbApiRelativePath(sample),
    '/trending/movie/week?api_key=abc&language=ru-RU&page=1'
  );

  const def = KirokuEngine.buildTmdbTransportCandidates(sample);
  assert.equal(def.length, 5);
  assert.equal(def[0].id, 'direct');
  assert.equal(def[1].id, 'cub_red');
  assert.equal(def[1].url, 'https://apitmdb.cub.red/3/trending/movie/week?api_key=abc&language=ru-RU&page=1');

  const now = 1000000;
  const sticky = KirokuEngine.buildTmdbTransportCandidates(sample, {
    preferredId: 'cub_black',
    blockedUntil: { direct: now + 60000 },
    nowMs: now
  });
  assert.equal(sticky[0].id, 'cub_black');
  assert.equal(sticky.some((c: { id: string }) => c.id === 'direct'), false);
  assert.equal(sticky.length, 4);

  const allBlocked: Record<string, number> = {};
  for (const r of KirokuEngine.TMDB_API_ROUTES) allBlocked[r.id] = now + 60000;
  const retryPool = KirokuEngine.buildTmdbTransportCandidates(sample, {
    blockedUntil: allBlocked,
    nowMs: now
  });
  assert.equal(retryPool.length, 5);
});

test('validateTmdbApiPayload accepts valid TMDB responses and rejects proxy error envelopes', () => {
  assert.deepEqual(KirokuEngine.validateTmdbApiPayload({ page: 1, results: [] }), { ok: true, isInvalidKey: false });
  assert.deepEqual(KirokuEngine.validateTmdbApiPayload({ id: 27205, title: 'Начало' }), { ok: true, isInvalidKey: false });
  assert.deepEqual(KirokuEngine.validateTmdbApiPayload({ movie_results: [], tv_results: [] }), { ok: true, isInvalidKey: false });

  assert.deepEqual(
    KirokuEngine.validateTmdbApiPayload({ success: false, status: 403, error: 'keyless_legacy_url' }),
    { ok: false, isInvalidKey: false }
  );
  assert.deepEqual(
    KirokuEngine.validateTmdbApiPayload({ error: 'A valid API key is required' }),
    { ok: false, isInvalidKey: false }
  );

  assert.deepEqual(
    KirokuEngine.validateTmdbApiPayload({ success: false, status_code: 7, status_message: 'Invalid API key' }),
    { ok: false, isInvalidKey: true }
  );
});

test('buildTmdbPosterMirrorUrls includes wsrv.nl, dedicated TMDB image mirrors, i0.wp.com, and promotes preferred host', () => {
  const raw = 'https://image.tmdb.org/t/p/w342/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg';
  const chain = KirokuEngine.buildTmdbPosterMirrorUrls(raw);
  assert.equal(chain[0], 'https://wsrv.nl/?url=' + encodeURIComponent(raw));
  assert.equal(chain[1], 'https://imagetmdb.com/t/p/w342/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg');
  assert.ok(chain.includes('https://imagetmdb.cub.red/t/p/w342/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg'));
  assert.ok(chain.includes('https://i0.wp.com/image.tmdb.org/t/p/w342/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg'));
  assert.equal(chain[chain.length - 1], raw);

  const promoted = KirokuEngine.buildTmdbPosterMirrorUrls(raw, 'imagetmdb.cub.red');
  assert.equal(promoted[0], 'https://imagetmdb.cub.red/t/p/w342/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg');
  assert.equal(new Set(promoted).size, promoted.length);

  assert.deepEqual(KirokuEngine.buildTmdbPosterMirrorUrls('https://shikimori.one/system/animes/original/1.jpg'), []);
});

test('normalizeTvmazeShowsToCatalogItems and normalizeItunesRuMoviesToCatalogItems produce valid fallback video cards', () => {
  const tvItems = KirokuEngine.normalizeTvmazeShowsToCatalogItems([
    {
      show: {
        id: 169,
        name: 'Breaking Bad',
        status: 'Ended',
        premiered: '2008-01-20',
        rating: { average: 9.2 },
        genres: ['Drama', 'Crime', 'Thriller'],
        externals: { imdb: 'tt0903747' },
        image: { medium: 'https://static.tvmaze.com/m.jpg', original: 'https://static.tvmaze.com/o.jpg' },
        summary: '<p>A chemistry <b>teacher</b> turns to crime.</p>',
        url: 'https://www.tvmaze.com/shows/169/breaking-bad'
      }
    }
  ]);
  assert.equal(tvItems.length, 1);
  assert.equal(tvItems[0].category, 'Сериал');
  assert.equal(tvItems[0].src, 'TVMaze');
  assert.equal(tvItems[0].year, '2008');
  assert.equal(tvItems[0].ext, '9.2');
  assert.deepEqual(tvItems[0].tags, ['Драма', 'Криминал', 'Триллер']);
  assert.equal(tvItems[0].desc, 'A chemistry teacher turns to crime.');

  const movieFeed = {
    feed: {
      entry: [
        {
          'im:name': { label: 'Джентльмены' },
          'im:releaseDate': { label: '2020-02-13T00:00:00-07:00' },
          category: { attributes: { label: 'Триллеры' } },
          'im:image': [{ label: 'https://is1-ssl.mzstatic.com/poster/115x170bb.png' }],
          summary: { label: 'Криминальная комедия Гая Ричи.' },
          link: [{ attributes: { href: 'https://itunes.apple.com/ru/movie/1' } }]
        },
        {
          'im:name': { label: 'Старый фильм' },
          'im:releaseDate': { label: '1995-05-01T00:00:00-07:00' },
          category: { attributes: { label: 'Драмы' } },
          'im:image': [{ label: 'https://is1-ssl.mzstatic.com/old/115x170bb.png' }],
          summary: { label: 'Классика.' }
        }
      ]
    }
  };
  const movies = KirokuEngine.normalizeItunesRuMoviesToCatalogItems(movieFeed, { query: 'джентль', yrFrom: 2019 });
  assert.equal(movies.length, 1);
  assert.equal(movies[0].category, 'Фильм');
  assert.equal(movies[0].src, 'iTunes');
  assert.equal(movies[0].year, '2020');
  assert.equal(movies[0].poster, 'https://is1-ssl.mzstatic.com/poster/400x600bb.jpg');
  assert.deepEqual(movies[0].tags, ['Триллер']);
});

test('decodeFirestoreRestQueryResponse and buildSpeculativeColdStartDocIds decode runQuery rows and plan parallel cold-start fetches', () => {
  const rows = [
    { readTime: '2026-11-28T00:00:00Z' },
    {
      document: {
        name: 'projects/demo/databases/(default)/documents/items/12345',
        fields: {
          title: { stringValue: 'Наруто' },
          userId: { stringValue: 'uid_abc' },
          eps: { integerValue: '220' }
        }
      },
      readTime: '2026-11-28T00:00:00Z'
    },
    {
      document: {
        name: 'projects/demo/databases/(default)/documents/items/prof_uid_abc',
        fields: {
          isProfile: { booleanValue: true },
          name: { stringValue: 'Tester' }
        }
      }
    }
  ];

  const decoded = KirokuEngine.decodeFirestoreRestQueryResponse(rows);
  assert.equal(decoded.length, 2);
  assert.equal(decoded[0].id, '12345');
  assert.equal(decoded[0].exists(), true);
  assert.equal(decoded[0].metadata.fromCache, false);
  assert.deepEqual(decoded[0].data(), { title: 'Наруто', userId: 'uid_abc', eps: 220 });
  assert.equal(decoded[1].id, 'prof_uid_abc');
  assert.equal(decoded[1].data().isProfile, true);
  assert.deepEqual(KirokuEngine.decodeFirestoreRestQueryResponse(null), []);

  assert.deepEqual(KirokuEngine.buildSpeculativeColdStartDocIds('uid_abc'), {
    profileDocId: 'prof_uid_abc',
    chunkDocIds: ['prof_col_uid_abc_0']
  });
  assert.deepEqual(KirokuEngine.buildSpeculativeColdStartDocIds('uid_abc', 2), {
    profileDocId: 'prof_uid_abc',
    chunkDocIds: ['prof_col_uid_abc_0', 'prof_col_uid_abc_1']
  });
  assert.deepEqual(KirokuEngine.buildSpeculativeColdStartDocIds(''), {
    profileDocId: '',
    chunkDocIds: []
  });
});

test('runHedgedCloudRead lets fast REST beat a stalled SDK WebChannel and propagates fatal quota/permission errors immediately', async () => {
  // 1. Stalled SDK (2000ms) vs fast REST (15ms) with hedgeDelayMs: 25 -> REST wins fast (~40ms)
  let sdkResolved = false;
  const startedAt = Date.now();
  const res1 = await KirokuEngine.runHedgedCloudRead(
    () => new Promise(resolve => setTimeout(() => { sdkResolved = true; resolve({ src: 'sdk' }); }, 2000)),
    () => new Promise(resolve => setTimeout(() => resolve({ src: 'rest', ok: true }), 15)),
    { hedgeDelayMs: 25 }
  );
  const elapsed1 = Date.now() - startedAt;
  assert.equal(res1.winner, 'rest');
  assert.deepEqual(res1.result, { src: 'rest', ok: true });
  assert.equal(sdkResolved, false);
  assert.ok(elapsed1 < 500, `Expected hedged REST win <500ms, got ${elapsed1}ms`);

  // 2. Fast SDK (10ms) beats hedgeDelayMs (80ms) -> REST is never even started
  let restCalled = false;
  const res2 = await KirokuEngine.runHedgedCloudRead(
    () => new Promise(resolve => setTimeout(() => resolve({ src: 'sdk', fast: true }), 10)),
    () => { restCalled = true; return Promise.resolve({ src: 'rest' }); },
    { hedgeDelayMs: 80 }
  );
  assert.equal(res2.winner, 'sdk');
  assert.equal(restCalled, false);

  // 3. hedgeDelayMs: 0 races immediately in parallel (cold empty load)
  let restCalledImmediate = false;
  const res3 = await KirokuEngine.runHedgedCloudRead(
    () => new Promise(resolve => setTimeout(() => resolve({ src: 'sdk' }), 500)),
    () => { restCalledImmediate = true; return new Promise(resolve => setTimeout(() => resolve({ src: 'rest' }), 10)); },
    { hedgeDelayMs: 0 }
  );
  assert.equal(res3.winner, 'rest');
  assert.equal(restCalledImmediate, true);

  // 4. REST returns null (e.g. no token), falls through to SDK cleanly
  const res4 = await KirokuEngine.runHedgedCloudRead(
    () => new Promise(resolve => setTimeout(() => resolve({ src: 'sdk-fallback' }), 25)),
    () => Promise.resolve(null),
    { hedgeDelayMs: 0 }
  );
  assert.equal(res4.winner, 'sdk');
  assert.deepEqual(res4.result, { src: 'sdk-fallback' });

  // 5. Fatal quota/permission error propagates immediately without waiting for slow branch
  await assert.rejects(
    KirokuEngine.runHedgedCloudRead(
      () => Promise.reject(Object.assign(new Error('Quota exceeded'), { code: 'resource-exhausted' })),
      () => new Promise(resolve => setTimeout(() => resolve({ src: 'rest' }), 500)),
      { hedgeDelayMs: 0 }
    ),
    (err: { code?: string }) => err && err.code === 'resource-exhausted'
  );
});

test('runPrimaryFirstWaterfall with hedgeDelayMs launches backup when primary stalls, without firing backup when primary is fast', async () => {
  // 1. Primary stalls 450ms, backup returns in 15ms, hedgeDelayMs = 30ms -> backup wins well under 200ms
  const t0 = Date.now();
  let backupStarted = false;
  const resSlow = await KirokuEngine.runPrimaryFirstWaterfall(
    [
      {
        name: 'AniList',
        timeoutMs: 500,
        run: () => new Promise(resolve => setTimeout(() => resolve([{ title: 'Slow A' }, { title: 'Slow B' }]), 450))
      },
      {
        name: 'Shikimori',
        timeoutMs: 500,
        run: () => {
          backupStarted = true;
          return new Promise(resolve => setTimeout(() => resolve([{ title: 'Fast 1' }, { title: 'Fast 2' }]), 15));
        }
      }
    ],
    { minEnough: 2, hedgeDelayMs: 30 }
  );
  const dt = Date.now() - t0;
  assert.equal(backupStarted, true);
  assert.equal(resSlow.items.length, 2);
  assert.equal(resSlow.items[0].title, 'Fast 1');
  assert.ok(dt < 300, `Expected hedged catalog waterfall <300ms, got ${dt}ms`);

  // 2. Fast primary (10ms) completes before hedgeDelayMs (90ms) -> backup is NOT called
  let backupCalledOnFast = false;
  const resFast = await KirokuEngine.runPrimaryFirstWaterfall(
    [
      {
        name: 'AniList',
        timeoutMs: 500,
        run: () => new Promise(resolve => setTimeout(() => resolve([{ title: 'Fast A' }, { title: 'Fast B' }]), 10))
      },
      {
        name: 'Shikimori',
        timeoutMs: 500,
        run: () => {
          backupCalledOnFast = true;
          return Promise.resolve([{ title: 'Backup' }]);
        }
      }
    ],
    { minEnough: 2, hedgeDelayMs: 90 }
  );
  assert.equal(backupCalledOnFast, false);
  assert.equal(resFast.items[0].title, 'Fast A');
  assert.equal(resFast.usedSources.length, 1);
  assert.equal(resFast.usedSources[0], 'AniList');
});

test('getDataModalActionDialogConfig returns clear Russian explanations for every Data & Import action and adapts to local/cloud/empty state', () => {
  const syncCloud = KirokuEngine.getDataModalActionDialogConfig('cloudSync', {
    isLocal: false,
    isOnline: true,
    pendingCount: 3
  });
  assert.equal(syncCloud.canProceed, true);
  assert.equal(syncCloud.okLabel, 'Сверить сейчас');
  assert.match(syncCloud.title, /Сверить коллекцию с облаком/);
  assert.match(syncCloud.message, /Скачает свежие изменения из облака/);
  assert.match(syncCloud.message, /Отправит в облако/);
  assert.match(syncCloud.message, /ждут отправки: 3/);

  const syncLocal = KirokuEngine.getDataModalActionDialogConfig('cloudSync', { isLocal: true });
  assert.equal(syncLocal.canProceed, false);
  assert.equal(syncLocal.okLabel, 'Понятно');
  assert.match(syncLocal.message, /локальный режим/i);

  const exportFull = KirokuEngine.getDataModalActionDialogConfig('exportBackup', { itemCount: 512 });
  assert.equal(exportFull.canProceed, true);
  assert.match(exportFull.message, /512 тайтлов/);

  const exportEmpty = KirokuEngine.getDataModalActionDialogConfig('exportBackup', { itemCount: 0 });
  assert.equal(exportEmpty.canProceed, false);
  assert.equal(exportEmpty.okLabel, 'Понятно');

  for (const key of ['universalImport', 'restoreSafetyBackup', 'cleanupAndEnrich', 'cloudDiag']) {
    const cfg = KirokuEngine.getDataModalActionDialogConfig(key, { itemCount: 42 });
    assert.equal(cfg.canProceed, true, `Expected ${key} to allow proceeding`);
    assert.ok(cfg.title.length > 5);
    assert.ok(cfg.message.length > 40);
    assert.ok(cfg.okLabel.length > 2);
  }
});

test('getProfileCardStyleHint, getProfileBgAllHint, and getThemeDescriptionHint return accurate Russian hints for every state', () => {
  assert.match(KirokuEngine.getProfileCardStyleHint(''), /Скруглённые карточки/);
  assert.match(KirokuEngine.getProfileCardStyleHint('sharp'), /скругления/i);
  assert.match(KirokuEngine.getProfileCardStyleHint('minimal'), /Скрывает теги и заметки/);

  const bgWarn = KirokuEngine.getProfileBgAllHint(true, false);
  assert.equal(bgWarn.warn, true);
  assert.match(bgWarn.text, /не выбраны/i);

  const bgActive = KirokuEngine.getProfileBgAllHint(true, true);
  assert.equal(bgActive.warn, false);
  assert.match(bgActive.text, /растянутся на задний план/i);

  const bgOff = KirokuEngine.getProfileBgAllHint(false, false);
  assert.equal(bgOff.warn, false);
  assert.match(bgOff.text, /Если включить/i);

  assert.match(KirokuEngine.getThemeDescriptionHint(''), /Тёмная тема/);
  assert.match(KirokuEngine.getThemeDescriptionHint('black'), /OLED/);
  assert.match(KirokuEngine.getThemeDescriptionHint('white'), /Светлая тема/);
  assert.match(KirokuEngine.getThemeDescriptionHint('neon'), /фиолетовая/i);
  assert.match(KirokuEngine.getThemeDescriptionHint('mocha'), /кофейная/i);
});

test('formatLastActivityTimestampRu formats empty, just-now, today, yesterday, and older dates cleanly in Russian', () => {
  const now = new Date(2026, 10, 28, 14, 30, 0).getTime(); // 28.11.2026 14:30
  assert.equal(KirokuEngine.formatLastActivityTimestampRu(0, now, 'ещё не скачивался'), 'ещё не скачивался');
  assert.equal(KirokuEngine.formatLastActivityTimestampRu(null, now, 'ещё не выполнялась'), 'ещё не выполнялась');
  assert.equal(KirokuEngine.formatLastActivityTimestampRu(now - 15000, now), 'только что');

  const todayMorning = new Date(2026, 10, 28, 9, 5, 0).getTime();
  assert.equal(KirokuEngine.formatLastActivityTimestampRu(todayMorning, now), 'сегодня в 09:05');

  const yesterdayEve = new Date(2026, 10, 27, 21, 40, 0).getTime();
  assert.equal(KirokuEngine.formatLastActivityTimestampRu(yesterdayEve, now), 'вчера в 21:40');

  const older = new Date(2026, 9, 5, 8, 7, 0).getTime(); // 05.10.2026 08:07
  assert.equal(KirokuEngine.formatLastActivityTimestampRu(older, now), '05.10.2026 в 08:07');
});

test('getCollectionRenderBatchSize and getCardImageLoadingStrategy prioritize above-the-fold posters and keep appended batches lightweight', () => {
  assert.equal(KirokuEngine.getCollectionRenderBatchSize(390), 48);
  assert.equal(KirokuEngine.getCollectionRenderBatchSize(768), 48);
  assert.equal(KirokuEngine.getCollectionRenderBatchSize(1440), 60);

  // Mobile initial render: first 4 eager, first 2 high priority, >= 4 lazy+low, >= 12 no entrance animation
  assert.deepEqual(KirokuEngine.getCardImageLoadingStrategy(0, { isMobile: true }), {
    loading: 'eager', decoding: 'async', fetchPriority: 'high', animateEntrance: true
  });
  assert.deepEqual(KirokuEngine.getCardImageLoadingStrategy(3, { isMobile: true }), {
    loading: 'eager', decoding: 'async', fetchPriority: 'auto', animateEntrance: true
  });
  assert.deepEqual(KirokuEngine.getCardImageLoadingStrategy(4, { isMobile: true }), {
    loading: 'lazy', decoding: 'async', fetchPriority: 'low', animateEntrance: true
  });
  assert.deepEqual(KirokuEngine.getCardImageLoadingStrategy(15, { isMobile: true }), {
    loading: 'lazy', decoding: 'async', fetchPriority: 'low', animateEntrance: false
  });

  // Desktop initial render: first 6 eager
  assert.equal(KirokuEngine.getCardImageLoadingStrategy(5, { isMobile: false }).loading, 'eager');
  assert.equal(KirokuEngine.getCardImageLoadingStrategy(6, { isMobile: false }).loading, 'lazy');

  // Infinite-scroll appended batch: always lazy, low priority, no entrance animation
  assert.deepEqual(KirokuEngine.getCardImageLoadingStrategy(0, { isAppend: true, isMobile: true }), {
    loading: 'lazy', decoding: 'async', fetchPriority: 'low', animateEntrance: false
  });
});

test('A1 clean-login chunk validation detects mixed chunkRev revisions and corrupted payloadJson while preserving legacy compatibility', () => {
  // Consistent multi-chunk set with matching chunkRev passes
  const okRes = KirokuEngine.validateLoadedChunks([
    { chunkIdx: 0, chunkTotal: 2, chunkRev: 1700001000, payloadJson: '[{"id":1}]' },
    { chunkIdx: 1, chunkTotal: 2, chunkRev: 1700001000, payloadJson: '[{"id":2}]' }
  ], 2);
  assert.equal(okRes.valid, true);
  assert.equal(okRes.revMismatch, false);
  assert.deepEqual(okRes.corruptedIndices, []);

  // Legacy chunks without chunkRev still pass
  const legacyOk = KirokuEngine.validateLoadedChunks([
    { chunkIdx: 0, chunkTotal: 2, payloadJson: '[{"id":1}]' },
    { chunkIdx: 1, chunkTotal: 2, payloadJson: '[{"id":2}]' }
  ], 2);
  assert.equal(legacyOk.valid, true);
  assert.equal(legacyOk.revMismatch, false);

  // Mixed chunkRev across chunks (e.g. prefetched chunk 0 from old write + fresh chunk 1 from new write) MUST fail
  const revConflict = KirokuEngine.validateLoadedChunks([
    { chunkIdx: 0, chunkTotal: 2, chunkRev: 1700001000, payloadJson: '[{"id":1}]' },
    { chunkIdx: 1, chunkTotal: 2, chunkRev: 1700002500, payloadJson: '[{"id":2}]' }
  ], 2);
  assert.equal(revConflict.valid, false);
  assert.equal(revConflict.revMismatch, true);

  // Corrupted/truncated JSON payload MUST fail and record corrupted index
  const brokenJson = KirokuEngine.validateLoadedChunks([
    { chunkIdx: 0, chunkTotal: 2, chunkRev: 1700001000, payloadJson: '[{"id":1' },
    { chunkIdx: 1, chunkTotal: 2, chunkRev: 1700001000, payloadJson: '[{"id":2}]' }
  ], 2);
  assert.equal(brokenJson.valid, false);
  assert.deepEqual(brokenJson.corruptedIndices, [0]);
  assert.deepEqual(brokenJson.missingIndices, [0]);
});

test('A1 shouldRetryChunkLoadFromServer retries cleanly on prefetched mismatch, cache reads, or concurrent write revMismatch', () => {
  // Valid fresh server result -> no retry
  assert.deepEqual(
    KirokuEngine.shouldRetryChunkLoadFromServer({ valid: true, anyFromCache: false, usedPrefetched: true, revMismatch: false, isOnline: true, alreadyRetried: false }),
    { shouldRetry: false, delayMs: 0 }
  );
  // Stale prefetched chunk caused mismatch -> immediate fresh retry without prefetch
  assert.deepEqual(
    KirokuEngine.shouldRetryChunkLoadFromServer({ valid: false, anyFromCache: false, usedPrefetched: true, revMismatch: true, isOnline: true, alreadyRetried: false }),
    { shouldRetry: true, delayMs: 0 }
  );
  // Direct server read hit concurrent multi-chunk write -> brief 450ms backoff retry
  assert.deepEqual(
    KirokuEngine.shouldRetryChunkLoadFromServer({ valid: false, anyFromCache: false, usedPrefetched: false, revMismatch: true, isOnline: true, alreadyRetried: false }),
    { shouldRetry: true, delayMs: 450 }
  );
  // Cached partial snapshot -> immediate server retry
  assert.deepEqual(
    KirokuEngine.shouldRetryChunkLoadFromServer({ valid: true, anyFromCache: true, usedPrefetched: false, revMismatch: false, isOnline: true, alreadyRetried: false }),
    { shouldRetry: true, delayMs: 0 }
  );
  // Never retry offline or after alreadyRetried
  assert.equal(
    KirokuEngine.shouldRetryChunkLoadFromServer({ valid: false, anyFromCache: true, isOnline: false, alreadyRetried: false }).shouldRetry,
    false
  );
  assert.equal(
    KirokuEngine.shouldRetryChunkLoadFromServer({ valid: false, anyFromCache: false, isOnline: true, alreadyRetried: true }).shouldRetry,
    false
  );
});

test('A1 shouldReuseActiveCloudSession prevents duplicate onAuthStateChanged from aborting in-flight cold-start login', () => {
  // Same UID still activating before onSnapshot listener attaches -> reuse, do NOT reset session
  assert.equal(
    KirokuEngine.shouldReuseActiveCloudSession({ activeUid: 'u1', activatingUid: 'u1', incomingUid: 'u1', hasListener: false }),
    true
  );
  // Same UID with active listener -> reuse
  assert.equal(
    KirokuEngine.shouldReuseActiveCloudSession({ activeUid: 'u1', activatingUid: '', incomingUid: 'u1', hasListener: true }),
    true
  );
  // Different UID -> must start a fresh session
  assert.equal(
    KirokuEngine.shouldReuseActiveCloudSession({ activeUid: 'u1', activatingUid: 'u1', incomingUid: 'u2', hasListener: false }),
    false
  );
  // Same UID with no listener and not activating (e.g. previous error/detach) -> allow fresh activation
  assert.equal(
    KirokuEngine.shouldReuseActiveCloudSession({ activeUid: 'u1', activatingUid: '', incomingUid: 'u1', hasListener: false }),
    false
  );
});

test('A1 resolveEmptyCollectionUiState stays in calm loading state during clean-login activation instead of flashing cloud error', () => {
  // Fresh browser after cache clear: auth resolved, hydrate finished with 0 local items, session activation still in progress
  assert.equal(
    KirokuEngine.resolveEmptyCollectionUiState({
      isCloudUser: true,
      loaded: true,
      authReady: true,
      isSessionActivating: true,
      isInitialCloudLoading: false,
      initialCloudSyncDone: false,
      initialCloudSyncBlocked: false,
      isQuotaBlocked: false,
      hasCloudError: false,
      isOnline: true,
      isOfflineFallback: false
    }),
    'loading'
  );
  // Once activation finished without sync confirmation and without error -> error_cloud with retry CTA
  assert.equal(
    KirokuEngine.resolveEmptyCollectionUiState({
      isCloudUser: true,
      loaded: true,
      authReady: true,
      isSessionActivating: false,
      isInitialCloudLoading: false,
      initialCloudSyncDone: false,
      initialCloudSyncBlocked: true,
      isQuotaBlocked: false,
      hasCloudError: false,
      isOnline: true,
      isOfflineFallback: false
    }),
    'error_cloud'
  );
});

test('A1 extractProfileDocFromCloudDocs recovers prof_{uid} from fallback userId query while ignoring chunks and ruCache', () => {
  const docs = [
    { id: 'prof_col_u42_0', data: () => ({ isProfile: true, isColChunk: true, userId: 'u42', chunkIdx: 0, payloadJson: '[]' }) },
    { id: 'prof_rucache_u42', data: () => ({ isProfile: true, userId: 'u42', map: {} }) },
    { id: 'u42_101', data: () => ({ kind: 'title', userId: 'u42', title: 'Test Anime' }) },
    { id: 'prof_u42', data: () => ({ isProfile: true, kind: 'profile', userId: 'u42', name: 'Ilmir', theme: 'mocha', customLists: ['Топ'] }) }
  ];
  const recovered = KirokuEngine.extractProfileDocFromCloudDocs(docs, 'u42');
  assert.ok(recovered);
  assert.equal(recovered.name, 'Ilmir');
  assert.equal(recovered.theme, 'mocha');
  assert.deepEqual(recovered.customLists, ['Топ']);

  // Returns null if only chunks & titles exist
  const noProf = KirokuEngine.extractProfileDocFromCloudDocs(docs.slice(0, 3), 'u42');
  assert.equal(noProf, null);
});

test('A2 mergeDirtyItemWithRemote respects newer updatedAt while preserving non-conflicting offline fields and catalog metadata', () => {
  // 1. Local edit is newer -> local explicit edits (including cleared note) win, while missing catalog metadata is backfilled from remote
  const localNewer = {
    id: 10,
    title: 'Frieren',
    ep: 20,
    note: '',
    rating: 9.5,
    updatedAt: 2000,
    dirty: true
  };
  const remoteOlder = {
    id: 10,
    title: 'Frieren',
    ep: 18,
    note: 'Old note to remove',
    rating: 9,
    aniId: 154587,
    poster: 'https://img.example/frieren.jpg',
    genres: ['Фэнтези'],
    updatedAt: 1000
  };
  const r1 = KirokuEngine.mergeDirtyItemWithRemote(localNewer, remoteOlder);
  assert.equal(r1.winner, 'local');
  assert.equal(r1.needsPush, true);
  assert.equal(r1.item.ep, 20);
  assert.equal(r1.item.note, '');
  assert.equal(r1.item.aniId, 154587);
  assert.equal(r1.item.poster, 'https://img.example/frieren.jpg');
  assert.deepEqual(r1.item.genres, ['Фэнтези']);
  assert.equal(r1.item.dirty, true);

  // 2. Remote episode bump is newer, while phone offline added a note, custom list, tags, and rating that remote did not have -> merged & queued for push!
  const phoneOffline = {
    id: 11,
    title: 'Dune',
    ep: 1,
    status: 'Смотрю/Читаю',
    note: 'Отличный саундтрек!',
    rating: 9.2,
    tags: ['Sci-Fi'],
    lists: ['Киберпанк'],
    criteria: { plot: 9 },
    updatedAt: 1500,
    dirty: true
  };
  const pcNewer = {
    id: 11,
    title: 'Dune',
    ep: 2,
    status: 'Посмотрел',
    note: '',
    rating: 0,
    tags: [],
    lists: [],
    updatedAt: 3000
  };
  const r2 = KirokuEngine.mergeDirtyItemWithRemote(phoneOffline, pcNewer);
  assert.equal(r2.winner, 'merged');
  assert.equal(r2.needsPush, true);
  assert.equal(r2.item.ep, 2);
  assert.equal(r2.item.status, 'Посмотрел');
  assert.equal(r2.item.note, 'Отличный саундтрек!');
  assert.equal(r2.item.rating, 9.2);
  assert.deepEqual(r2.item.tags, ['Sci-Fi']);
  assert.deepEqual(r2.item.lists, ['Киберпанк']);
  assert.deepEqual(r2.item.criteria, { plot: 9 });
  assert.equal(r2.item.dirty, true);
  assert.ok(r2.item.updatedAt > 3000);

  // 3. Remote is strictly newer and already has all fields -> remote wins cleanly without unnecessary re-push
  const staleLocal = { id: 12, title: 'Akira', ep: 1, note: 'Old', rating: 8, updatedAt: 1000, dirty: true };
  const freshRemote = { id: 12, title: 'Akira', ep: 1, note: 'Newer PC note', rating: 9.5, updatedAt: 4000 };
  const r3 = KirokuEngine.mergeDirtyItemWithRemote(staleLocal, freshRemote);
  assert.equal(r3.winner, 'remote');
  assert.equal(r3.needsPush, false);
  assert.equal(r3.item.note, 'Newer PC note');
  assert.equal(r3.item.rating, 9.5);
  assert.equal(r3.item.dirty, undefined);
});

test('A2 mergeCloudListWithDirtyLocal preserves offline additions, newer local edits, and complementary merges alongside remote items', () => {
  const remote = [
    { id: 1, title: 'Item 1', ep: 5, note: '', updatedAt: 2000 },
    { id: 2, title: 'Item 2', ep: 10, note: 'PC note', rating: 9, updatedAt: 5000 },
    { id: 3, title: 'Added on PC', ep: 1, updatedAt: 6000 }
  ];
  const local = [
    { id: 1, title: 'Item 1', ep: 4, note: 'Phone note', updatedAt: 1500, dirty: true },
    { id: 2, title: 'Item 2', ep: 8, note: 'Stale phone note', rating: 7, updatedAt: 1000, dirty: true },
    { id: 4, title: 'Added Offline on Phone', ep: 1, updatedAt: 1800, dirty: true }
  ];
  const res = KirokuEngine.mergeCloudListWithDirtyLocal(remote, local);
  assert.equal(res.items.length, 4);
  assert.equal(res.mergedCount, 1);
  assert.equal(res.remoteWinsCount, 1);
  assert.equal(res.addedLocalCount, 1);
  assert.equal(res.dirtyStillPendingCount, 2); // item 1 (merged) + item 4 (added offline)
  const item1 = res.items.find((x: any) => x.id === 1);
  assert.equal(item1.ep, 5);
  assert.equal(item1.note, 'Phone note');
  assert.equal(item1.dirty, true);
  const item2 = res.items.find((x: any) => x.id === 2);
  assert.equal(item2.note, 'PC note');
  assert.equal(item2.dirty, undefined);
  assert.ok(res.items.some((x: any) => x.id === 3));
  assert.ok(res.items.some((x: any) => x.id === 4 && x.dirty === true));
});

test('A2 hasUncommittedCollectionMutations detects mid-flight edits, additions, deletions, and new pendingDeletes', () => {
  const committedIds = new Set(['1', '2']);
  const committedTsMap = new Map([['1', 1000], ['2', 2000]]);

  // Clean commit with no mid-flight changes
  assert.equal(
    KirokuEngine.hasUncommittedCollectionMutations({
      committedIds,
      committedTsMap,
      liveItems: [{ id: 1, updatedAt: 1000 }, { id: 2, updatedAt: 2000 }],
      livePendingDeletes: [],
      committedPendingDeletes: []
    }),
    false
  );
  // Item edited again mid-flight (newer updatedAt + dirty)
  assert.equal(
    KirokuEngine.hasUncommittedCollectionMutations({
      committedIds,
      committedTsMap,
      liveItems: [{ id: 1, updatedAt: 1500, dirty: true }, { id: 2, updatedAt: 2000 }],
      livePendingDeletes: [],
      committedPendingDeletes: []
    }),
    true
  );
  // New item added mid-flight
  assert.equal(
    KirokuEngine.hasUncommittedCollectionMutations({
      committedIds,
      committedTsMap,
      liveItems: [{ id: 1, updatedAt: 1000 }, { id: 2, updatedAt: 2000 }, { id: 3, updatedAt: 2500, dirty: true }],
      livePendingDeletes: [],
      committedPendingDeletes: []
    }),
    true
  );
  // Item deleted mid-flight
  assert.equal(
    KirokuEngine.hasUncommittedCollectionMutations({
      committedIds,
      committedTsMap,
      liveItems: [{ id: 1, updatedAt: 1000 }],
      livePendingDeletes: ['u1_2'],
      committedPendingDeletes: []
    }),
    true
  );
});

test('A2 shouldReconcileBeforeCloudFlush checks remote colRev before flushing after offline or long background sleep', () => {
  // Reconnect with pending offline edits -> must reconcile with server FIRST so another device is not overwritten
  assert.deepEqual(
    KirokuEngine.shouldReconcileBeforeCloudFlush({ hasPendingChanges: true, isOnline: true, isCloudBlocked: false, reason: 'online', hiddenDurationMs: 0 }),
    { action: 'reconcile_then_flush' }
  );
  // Reconnect with no local changes -> check if another device updated colRev while offline
  assert.deepEqual(
    KirokuEngine.shouldReconcileBeforeCloudFlush({ hasPendingChanges: false, isOnline: true, isCloudBlocked: false, reason: 'online', hiddenDurationMs: 0 }),
    { action: 'pull_if_remote_newer' }
  );
  // Quick tab switch (<15s) with pending changes -> flush directly
  assert.deepEqual(
    KirokuEngine.shouldReconcileBeforeCloudFlush({ hasPendingChanges: true, isOnline: true, isCloudBlocked: false, reason: 'visible', hiddenDurationMs: 3000 }),
    { action: 'flush_only' }
  );
  // Long background sleep (>=15s) with pending changes -> reconcile first!
  assert.deepEqual(
    KirokuEngine.shouldReconcileBeforeCloudFlush({ hasPendingChanges: true, isOnline: true, isCloudBlocked: false, reason: 'visible', hiddenDurationMs: 20000 }),
    { action: 'reconcile_then_flush' }
  );
  // Long background sleep (>=30s) with no pending changes -> probe remote colRev
  assert.deepEqual(
    KirokuEngine.shouldReconcileBeforeCloudFlush({ hasPendingChanges: false, isOnline: true, isCloudBlocked: false, reason: 'pageshow', hiddenDurationMs: 45000 }),
    { action: 'pull_if_remote_newer' }
  );
  // Offline -> do nothing
  assert.deepEqual(
    KirokuEngine.shouldReconcileBeforeCloudFlush({ hasPendingChanges: true, isOnline: false, isCloudBlocked: false, reason: 'visible', hiddenDurationMs: 60000 }),
    { action: 'none' }
  );
});

test('A2 computePageExitFlushPlan coordinates synchronous local save and cloud flush across visibilitychange, pagehide, and beforeunload', () => {
  // Pending debounced UI theme edit + pending delete in V2 chunk mode -> flushes local + atomic chunk batch (including prof), warns on beforeunload
  const p1 = KirokuEngine.computePageExitFlushPlan({
    isCloudUser: true,
    isCloudBlocked: false,
    isInitialSyncDone: true,
    isInitialSyncBlocked: false,
    chunkStorageEnabled: true,
    hasPendingLocalItems: true,
    hasPendingLocalProf: true,
    hasChunkTimer: false,
    hasDirtyItems: false,
    hasPendingDeletes: true,
    hasDirtyChunks: true,
    hasDirtyProf: false,
    hasUiSyncTimer: true,
    hasLegacyTimers: false,
    inFlightCloudOps: 0
  });
  assert.equal(p1.flushLocalItems, true);
  assert.equal(p1.flushLocalProf, true);
  assert.equal(p1.markProfDirty, true);
  assert.equal(p1.flushChunksNow, true);
  assert.equal(p1.flushProfCloudNow, false); // folded into chunk flush via extraProfPayload
  assert.equal(p1.shouldWarnBeforeUnload, true);

  // Only debounced theme change (uiSyncTimer) -> flushes profCloud immediately!
  const p2 = KirokuEngine.computePageExitFlushPlan({
    isCloudUser: true,
    isCloudBlocked: false,
    isInitialSyncDone: true,
    isInitialSyncBlocked: false,
    chunkStorageEnabled: true,
    hasPendingLocalItems: false,
    hasPendingLocalProf: false,
    hasChunkTimer: false,
    hasDirtyItems: false,
    hasPendingDeletes: false,
    hasDirtyChunks: false,
    hasDirtyProf: false,
    hasUiSyncTimer: true,
    hasLegacyTimers: false,
    inFlightCloudOps: 0
  });
  assert.equal(p2.flushChunksNow, false);
  assert.equal(p2.flushProfCloudNow, true);
  assert.equal(p2.markProfDirty, true);
  assert.equal(p2.shouldWarnBeforeUnload, true);

  // Offline / blocked cloud -> still flushes localStorage & marks profDirty, does NOT dispatch cloud writes
  const p3 = KirokuEngine.computePageExitFlushPlan({
    isCloudUser: true,
    isCloudBlocked: true,
    isInitialSyncDone: true,
    isInitialSyncBlocked: false,
    chunkStorageEnabled: true,
    hasPendingLocalItems: true,
    hasPendingLocalProf: true,
    hasChunkTimer: true,
    hasDirtyItems: true,
    hasPendingDeletes: false,
    hasDirtyChunks: true,
    hasDirtyProf: false,
    hasUiSyncTimer: true,
    hasLegacyTimers: false,
    inFlightCloudOps: 0
  });
  assert.equal(p3.flushLocalItems, true);
  assert.equal(p3.flushLocalProf, true);
  assert.equal(p3.markProfDirty, true);
  assert.equal(p3.flushChunksNow, false);
  assert.equal(p3.flushProfCloudNow, false);
});

test('A3: extractNormalizedProfileSettings normalizes all cloud profile appearance & layout settings', () => {
  const full = KirokuEngine.extractNormalizedProfileSettings({
    theme: 'MOCHA',
    acc: 3,
    customColor: '#10b981',
    cardStyle: 'sharp',
    cardView: 'list',
    cardSize: 240,
    bgAll: true,
    coverColor: 4
  });
  assert.equal(full.hasTheme, true);
  assert.equal(full.theme, 'mocha');
  assert.equal(full.hasAcc, true);
  assert.equal(full.acc, 3);
  assert.equal(full.customColor, '#10b981');
  assert.equal(full.cardStyle, 'sharp');
  assert.equal(full.hasCardView, true);
  assert.equal(full.cardView, 'list');
  assert.equal(full.hasCardSize, true);
  assert.equal(full.cardSize, 240);
  assert.equal(full.bgAll, true);
  assert.equal(full.coverColor, 4);

  // Invalid / legacy profile falls back safely without inventing cardView/cardSize
  const legacy = KirokuEngine.extractNormalizedProfileSettings({
    theme: 'unknown_theme',
    acc: 99,
    customColor: 'not-a-hex',
    cardStyle: 'weird',
    cardView: 'carousel',
    coverColor: 99
  });
  assert.equal(legacy.hasTheme, true);
  assert.equal(legacy.theme, '');
  assert.equal(legacy.acc, 4);
  assert.equal(legacy.customColor, '');
  assert.equal(legacy.cardStyle, '');
  assert.equal(legacy.hasCardView, false);
  assert.equal(legacy.cardView, null);
  assert.equal(legacy.hasCardSize, false);
  assert.equal(legacy.cardSize, null);
  assert.equal(legacy.bgAll, false);
  assert.equal(legacy.coverColor, 6);
});

test('A3: orderCustomListsForDisplay preserves user customLists order and appends item-only lists sorted', () => {
  const ordered = KirokuEngine.orderCustomListsForDisplay(
    ['Топ года', 'Андерграунд', 'Классика', 'топ года', 'Добавлено вручную'],
    ['Японская волна', 'Андерграунд', 'Артхаус', '__sys_manual__'],
    '__sys_manual__',
    'Добавлено вручную'
  );
  assert.deepEqual(
    ordered.map(([, name]: [string, string]) => name),
    ['Топ года', 'Андерграунд', 'Классика', 'Артхаус', 'Японская волна']
  );
});

test('A3: renameCustomListInOrder renames folder in-place without moving it to the end', () => {
  const renamed = KirokuEngine.renameCustomListInOrder(
    ['Топ года', 'Андерграунд', 'Классика'],
    'Андерграунд',
    'Инди-шедевры'
  );
  assert.deepEqual(renamed, ['Топ года', 'Инди-шедевры', 'Классика']);

  // Deduplicates if renamed into an existing name (case-insensitive)
  const mergedDup = KirokuEngine.renameCustomListInOrder(
    ['Топ года', 'Андерграунд', 'Классика'],
    'Андерграунд',
    'классика'
  );
  assert.deepEqual(mergedDup, ['Топ года', 'классика']);

  // Appends if oldName wasn't in customLists yet (item-only implicit folder)
  const fromImplicit = KirokuEngine.renameCustomListInOrder(
    ['Топ года'],
    'Старая',
    'Новая'
  );
  assert.deepEqual(fromImplicit, ['Топ года', 'Новая']);
});

test('A3: mergeProfileDocsForSync cleanly resets on clean pull and unions customLists/listMeta on dirty local edit', () => {
  // 1) Clean local profile (hasLocalDirtyProf=false): remote wins & resets stale fields, restores missing visuals backup
  const cleanRes = KirokuEngine.mergeProfileDocsForSync(
    {
      name: 'OldUser',
      theme: 'mocha',
      acc: 3,
      cardView: 'list',
      cardSize: 240,
      cardStyle: 'sharp',
      bgAll: true,
      avatar: 'data:image/jpeg;base64,LOCALAV',
      cover: ''
    },
    {
      name: 'NewUser',
      theme: '',
      acc: 0,
      cardView: 'grid',
      cardSize: 190,
      customLists: ['Избранное', 'На вечер'],
      listMeta: { 'Избранное': { cn: 'красный', desc: 'Лучшее' } },
      isProfile: true,
      userId: 'u1'
    },
    { hasLocalDirtyProf: false }
  );
  assert.equal(cleanRes.profile.name, 'NewUser');
  assert.equal(cleanRes.profile.theme, '');
  assert.equal(cleanRes.profile.acc, 0);
  assert.equal(cleanRes.profile.cardView, 'grid');
  assert.equal(cleanRes.profile.cardSize, 190);
  assert.equal(cleanRes.profile.cardStyle, undefined);
  assert.equal(cleanRes.profile.bgAll, false);
  assert.equal(cleanRes.profile.avatar, 'data:image/jpeg;base64,LOCALAV');
  assert.equal(cleanRes.restoredVisuals, true);

  // 2) Dirty local profile (Phone changed theme offline while PC added a new folder + listMeta + colRev)
  const dirtyRes = KirokuEngine.mergeProfileDocsForSync(
    {
      name: 'PhoneName',
      theme: 'neon',
      cardView: 'list',
      cardSize: 150,
      customLists: ['Топ года', 'С телефона'],
      listMeta: { 'С телефона': { cn: 'зелёный', desc: 'Офлайн' } },
      colRev: 10
    },
    {
      name: 'PcName',
      theme: 'black',
      customLists: ['Топ года', 'С компьютера'],
      listMeta: {
        'Топ года': { cn: 'синий', desc: 'ПК' },
        'С компьютера': { cn: 'розовый', desc: 'Добавлено с ПК' }
      },
      manualFolderName: 'Мои ручные',
      manualFolderMeta: { cn: 'оранжевый', desc: 'Ручные' },
      colRev: 15,
      colChunkCount: 2,
      colStorageV2: true
    },
    { hasLocalDirtyProf: true }
  );
  assert.equal(dirtyRes.profile.theme, 'neon');
  assert.equal(dirtyRes.profile.cardView, 'list');
  assert.equal(dirtyRes.profile.cardSize, 150);
  assert.equal(dirtyRes.profile.colRev, 15);
  assert.equal(dirtyRes.profile.colChunkCount, 2);
  assert.deepEqual(dirtyRes.profile.customLists, ['Топ года', 'С телефона', 'С компьютера']);
  assert.equal(dirtyRes.profile.listMeta['С телефона'].cn, 'зелёный');
  assert.equal(dirtyRes.profile.listMeta['С компьютера'].cn, 'розовый');
  assert.equal(dirtyRes.profile.manualFolderName, 'Мои ручные');
  assert.equal(dirtyRes.restoredVisuals, false);
});

test('A3: sanitizeProfilePayloadForFirestoreLimit strips oversized base64 cover first, then avatar if still over limit', () => {
  const bigCover = 'data:image/jpeg;base64,' + 'A'.repeat(650000);
  const bigAvatar = 'data:image/jpeg;base64,' + 'B'.repeat(320000);

  // Combined > 900KB -> strips cover, keeps avatar & all settings
  const res1 = KirokuEngine.sanitizeProfilePayloadForFirestoreLimit({
    name: 'Test',
    theme: 'mocha',
    cardView: 'list',
    cardSize: 240,
    cover: bigCover,
    avatar: bigAvatar
  }, 900000);
  assert.equal(res1.strippedCover, true);
  assert.equal(res1.strippedAvatar, false);
  assert.equal(res1.payload.cover, undefined);
  assert.equal(res1.payload.avatar, bigAvatar);
  assert.equal(res1.payload.theme, 'mocha');
  assert.equal(res1.payload.cardView, 'list');
  assert.ok(res1.byteLength < 900000);

  // Both huge -> strips cover AND avatar so settings still sync
  const hugeAvatar = 'data:image/jpeg;base64,' + 'C'.repeat(920000);
  const res2 = KirokuEngine.sanitizeProfilePayloadForFirestoreLimit({
    name: 'Test',
    theme: 'neon',
    cover: bigCover,
    avatar: hugeAvatar
  }, 900000);
  assert.equal(res2.strippedCover, true);
  assert.equal(res2.strippedAvatar, true);
  assert.equal(res2.payload.cover, undefined);
  assert.equal(res2.payload.avatar, undefined);
  assert.equal(res2.payload.theme, 'neon');
  assert.ok(res2.byteLength < 900000);
});

test('A4: formatPendingQueueBreakdownRu formats mixed pending items, deletes, profile settings, and fallback chunks cleanly', () => {
  assert.equal(
    KirokuEngine.formatPendingQueueBreakdownRu({ dirtyItems: 2, pendingDeletes: 1, dirtyProf: true, dirtyChunks: true }),
    'тайтлов: 2, удалений: 1, настройки профиля'
  );
  assert.equal(
    KirokuEngine.formatPendingQueueBreakdownRu({ dirtyItems: 0, pendingDeletes: 0, dirtyProf: true, dirtyChunks: false }),
    'настройки профиля'
  );
  assert.equal(
    KirokuEngine.formatPendingQueueBreakdownRu({ dirtyItems: 0, pendingDeletes: 0, dirtyProf: false, dirtyChunks: true }),
    'изменения коллекции'
  );
  assert.equal(
    KirokuEngine.formatPendingQueueBreakdownRu({ dirtyItems: 0, pendingDeletes: 0, dirtyProf: false, dirtyChunks: false }),
    ''
  );
});

test('A4: resolveSyncIndicatorState provides clear 1-click flush, offline queue badge, transient retry, and synced last-sync tooltip', () => {
  // 1) Online with unsynced pending edits -> 1-click flush_pending + mobile badge count
  const pendingState = KirokuEngine.resolveSyncIndicatorState({
    isOnline: true,
    pendingTotal: 3,
    pendingBreakdown: 'тайтлов: 2, настройки профиля'
  });
  assert.equal(pendingState.action, 'flush_pending');
  assert.equal(pendingState.label, 'Отправить (3)');
  assert.equal(pendingState.mobileBadgeCount, 3);
  assert.ok(pendingState.cls.includes('has-cnt'));
  assert.ok(pendingState.tooltip.includes('тайтлов: 2, настройки профиля'));

  // 2) Offline with queued edits -> clear offline count + mobile badge + banner action
  const offlinePending = KirokuEngine.resolveSyncIndicatorState({
    isOnline: false,
    pendingTotal: 2,
    pendingBreakdown: 'тайтлов: 1, настройки профиля'
  });
  assert.equal(offlinePending.action, 'show_banner');
  assert.equal(offlinePending.label, 'Нет сети · в очереди 2');
  assert.equal(offlinePending.mobileBadgeCount, 2);
  assert.ok(offlinePending.cls.includes('has-cnt'));

  // 3) Transient timeout error while online -> 1-click force_sync + mobile badge
  const timeoutState = KirokuEngine.resolveSyncIndicatorState({
    isOnline: true,
    cloudAccessError: 'timeout',
    pendingTotal: 1,
    pendingBreakdown: 'тайтлов: 1'
  });
  assert.equal(timeoutState.action, 'force_sync');
  assert.equal(timeoutState.label, 'Отправить (1)');
  assert.equal(timeoutState.mobileBadgeCount, 1);

  // 4) Synced -> includes lastSyncLabel in tooltip and zero mobile badge
  const synced = KirokuEngine.resolveSyncIndicatorState({
    isOnline: true,
    pendingTotal: 0,
    lastSyncLabel: 'сегодня, 14:20'
  });
  assert.equal(synced.action, 'force_sync');
  assert.equal(synced.label, 'Синхронизировано');
  assert.equal(synced.mobileBadgeCount, 0);
  assert.ok(synced.tooltip.includes('сегодня, 14:20'));
});

test('A4: computePendingAutoRetryPlan schedules bounded exponential retries only when online and recoverable', () => {
  const r0 = KirokuEngine.computePendingAutoRetryPlan({
    isCloudUser: true,
    isOnline: true,
    hasPendingChanges: true,
    attemptCount: 0
  });
  assert.equal(r0.shouldSchedule, true);
  assert.equal(r0.delayMs, 5000);
  assert.equal(r0.nextAttempt, 1);

  const r3 = KirokuEngine.computePendingAutoRetryPlan({
    isCloudUser: true,
    isOnline: true,
    hasTransientError: true,
    attemptCount: 3
  });
  assert.equal(r3.shouldSchedule, true);
  assert.equal(r3.delayMs, 60000);
  assert.equal(r3.nextAttempt, 4);

  // Stops after max attempts (bounded)
  const rMax = KirokuEngine.computePendingAutoRetryPlan({
    isCloudUser: true,
    isOnline: true,
    hasPendingChanges: true,
    attemptCount: 4
  });
  assert.equal(rMax.shouldSchedule, false);
  assert.equal(rMax.reason, 'max_attempts_reached');

  // Never schedules while offline or quota-blocked or when nothing is pending
  assert.equal(
    KirokuEngine.computePendingAutoRetryPlan({ isCloudUser: true, isOnline: false, hasPendingChanges: true, attemptCount: 0 }).shouldSchedule,
    false
  );
  assert.equal(
    KirokuEngine.computePendingAutoRetryPlan({ isCloudUser: true, isOnline: true, isQuotaBlocked: true, hasPendingChanges: true, attemptCount: 0 }).shouldSchedule,
    false
  );
  assert.equal(
    KirokuEngine.computePendingAutoRetryPlan({ isCloudUser: true, isOnline: true, hasPendingChanges: false, hasTransientError: false, attemptCount: 0 }).shouldSchedule,
    false
  );
});

test('Step 1: normalizeTmdbSeriesMetadata & reconcileTvSeriesItemMetadata repair Rick & Morty (tv/60625) contradictory metadata', () => {
  const rawRickAndMorty = {
    id: 60625,
    name: 'Рик и Морти',
    original_name: 'Rick and Morty',
    first_air_date: '2013-12-02',
    status: 'Returning Series',
    number_of_seasons: 9,
    number_of_episodes: 81,
    episode_run_time: [22, 23],
    last_episode_to_air: { runtime: 23 },
    genres: [{ id: 16, name: 'Мультфильм' }, { id: 35, name: 'Комедия' }, { id: 10765, name: 'НФ и Фэнтези' }],
    original_language: 'en',
    origin_country: ['US'],
    seasons: [
      { season_number: 0, episode_count: 15 },
      { season_number: 1, episode_count: 11 },
      { season_number: 2, episode_count: 10 },
      { season_number: 3, episode_count: 10 },
      { season_number: 4, episode_count: 10 },
      { season_number: 5, episode_count: 10 },
      { season_number: 6, episode_count: 10 },
      { season_number: 7, episode_count: 10 },
      { season_number: 8, episode_count: 10 }
    ]
  };

  const norm = KirokuEngine.normalizeTmdbSeriesMetadata(rawRickAndMorty, 'tv');
  assert.equal(norm.mediaType, 'tv');
  assert.equal(norm.category, 'Сериал');
  assert.equal(norm.format, 'TV');
  assert.equal(norm.ongoing, true);
  assert.equal(norm.releaseStatus, 'RELEASING');
  assert.equal(norm.seasons, 9);
  assert.equal(norm.eps, 81);
  assert.equal(norm.dur, 23);
  assert.equal(norm.isAnimatedSeries, true);
  assert.equal(norm.isTmdbAnime, false);
  assert.equal(norm.seasonsMeta.length, 8);

  // Corrupted saved item: «Фильм • 2013 • Завершён • 9 сезонов • 1 эп. • 105 мин»
  const brokenItem: Record<string, any> = {
    id: 'rm_1',
    title: 'Рик и Морти',
    tmdb: 'tv/60625',
    category: 'Фильм',
    format: 'MOVIE',
    year: '2013',
    ongoing: false,
    releaseStatus: 'FINISHED',
    seasons: 9,
    eps: 1,
    dur: 105
  };

  const rec = KirokuEngine.reconcileTvSeriesItemMetadata(brokenItem, norm, { mutate: true });
  assert.equal(rec.changed, true);
  assert.equal(brokenItem.category, 'Сериал');
  assert.equal(brokenItem.format, 'TV');
  assert.equal(brokenItem.ongoing, true);
  assert.equal(brokenItem.releaseStatus, 'RELEASING');
  assert.equal(brokenItem.seasons, 9);
  assert.equal(brokenItem.eps, 81);
  assert.equal(brokenItem.dur, 23);
  assert.equal(brokenItem.isAnimatedSeries, true);
  assert.equal(KirokuEngine.isAnimatedTvSeries(brokenItem), true);
  assert.equal(KirokuEngine.resolveDisplayFormatLabel(brokenItem, { TV: 'TV-сериал', MOVIE: 'Фильм' }), 'Мультсериал');

  // Re-running reconcile on already repaired item is an idempotent no-op
  const rec2 = KirokuEngine.reconcileTvSeriesItemMetadata(brokenItem, norm, { mutate: true });
  assert.equal(rec2.changed, false);

  // Japanese anime TV series is NOT misclassified as non-anime Мультсериал
  const jpAnimeTv = { category: 'Аниме', tmdb: 'tv/1429', tmdbGenreIds: [16], origLang: 'ja', originCountry: ['JP'] };
  assert.equal(KirokuEngine.isAnimatedTvSeries(jpAnimeTv), false);
});

test('Step 1: scoreAndClassifyImportCatalogMatch blocks wrong Kinopoisk/import auto-links (Yosuga no Sora, Game of Thrones, Kishibe Rohan)', () => {
  // Case 1: «Связанные» (Yosuga no Sora, 2010 anime) vs Chinese film «Связанные» (2016)
  const yosugaItem = {
    title: 'Связанные',
    titleOrig: 'Yosuga no Sora',
    year: '2010',
    category: 'Фильм',
    eps: 12
  };
  const chinese2016 = {
    title: 'Связанные',
    orig: 'Lian Ai Zhong De Cheng Shi',
    year: '2016',
    category: 'Фильм',
    format: 'MOVIE',
    tmdb: 'movie/99999'
  };
  const yosugaAnime = {
    title: 'Связанные',
    en: 'Yosuga no Sora',
    orig: 'ヨスガノソラ',
    year: '2010',
    category: 'Аниме',
    format: 'TV',
    eps: 12,
    mal: 8861
  };
  // Without Yosuga no Sora present -> MUST NOT auto-link Chinese 2016 film!
  const onlyWrongYosuga = KirokuEngine.scoreAndClassifyImportCatalogMatch(yosugaItem, [chinese2016], { allowCrossFilmToTv: true });
  assert.equal(onlyWrongYosuga.confident, false);
  assert.equal(onlyWrongYosuga.match, null);
  assert.ok(onlyWrongYosuga.candidates[0]._matchReason.includes('другой год'));
  assert.ok(onlyWrongYosuga.candidates[0]._matchReason.includes('другой оригинал'));

  // With both candidates present -> confidently picks Yosuga no Sora (2010)
  const bothYosuga = KirokuEngine.scoreAndClassifyImportCatalogMatch(yosugaItem, [chinese2016, yosugaAnime], { allowCrossFilmToTv: true });
  assert.equal(bothYosuga.confident, true);
  assert.equal(bothYosuga.match.mal, 8861);

  // Case 2: «Игра престолов» (2011, Kinopoisk default category 'Фильм') vs «Дом дракона» (2022) & «Дом» (2015)
  const gotItem = {
    title: 'Игра престолов',
    titleOrig: 'Game of Thrones',
    year: '2011',
    category: 'Фильм'
  };
  const house2015 = { title: 'Дом', orig: 'Home', year: '2015', category: 'Фильм', format: 'MOVIE', tmdb: 'movie/228161' };
  const hotd2022 = { title: 'Дом дракона', orig: 'House of the Dragon', year: '2022', category: 'Сериал', format: 'TV', tmdb: 'tv/94997' };
  const gotTv = { title: 'Игра престолов', orig: 'Game of Thrones', year: '2011', category: 'Сериал', format: 'TV', tmdb: 'tv/1399' };

  const gotWrongOnly = KirokuEngine.scoreAndClassifyImportCatalogMatch(gotItem, [house2015, hotd2022], { allowCrossFilmToTv: true });
  assert.equal(gotWrongOnly.confident, false);
  assert.equal(gotWrongOnly.match, null);

  const gotFull = KirokuEngine.scoreAndClassifyImportCatalogMatch(gotItem, [house2015, hotd2022, gotTv], { allowCrossFilmToTv: true });
  assert.equal(gotFull.confident, true);
  assert.equal(gotFull.match.tmdb, 'tv/1399');

  // Case 3: «Так говорил Рохан Кисибэ» vs «Озорная Такаги» -> NEVER auto-links unrelated poster/title
  const rohanItem = {
    title: 'Так говорил Рохан Кисибэ',
    titleOrig: 'Kishibe Rohan wa Ugokanai',
    year: '2017',
    category: 'Аниме'
  };
  const takagiWrong = {
    title: 'Озорная Такаги',
    en: 'Karakai Jouzu no Takagi-san',
    orig: 'からかい上手の高木さん',
    year: '2018',
    category: 'Аниме',
    mal: 35860
  };
  const rohanRes = KirokuEngine.scoreAndClassifyImportCatalogMatch(rohanItem, [takagiWrong], { allowCrossFilmToTv: false });
  assert.equal(rohanRes.confident, false);
  assert.equal(rohanRes.match, null);

  // Case 4: Ambiguous single-word Russian title without year or original -> routed to user picker (never auto-linked!)
  const ambiguousOneWord = { title: 'Связанные', category: 'Фильм' };
  const singleWordRes = KirokuEngine.scoreAndClassifyImportCatalogMatch(ambiguousOneWord, [chinese2016], { allowCrossFilmToTv: true });
  assert.equal(singleWordRes.confident, false);
  assert.equal(singleWordRes.match, null);
});

test('Step 1: clusterDuplicateItemGroups & planDuplicateMerge merge Monogatari duplicates idempotently without bridging distinct seasons', () => {
  const bake1 = { id: 'm1', title: 'Истории монстров', titleEn: 'Bakemonogatari', year: '2009', category: 'Аниме', format: 'TV', eps: 15, mal: 5081, status: 'Просмотрено/Прочитано', rating: 9, updatedAt: 100 };
  const bake2 = { id: 'm2', title: 'Истории монстров', titleOrig: '化物語', year: '2009', category: 'Аниме', format: 'TV', eps: 15, status: 'В планах', updatedAt: 90 };
  // 3rd duplicate shares CJK orig with bake2 (transitive link)
  const bake3 = { id: 'm3', title: 'Бакемоногатари', titleOrig: '化物語', year: '2009', category: 'Аниме', format: 'TV', eps: 15, status: 'В планах', updatedAt: 80 };
  // Distinct franchise entries MUST NOT be merged into Bakemonogatari!
  const nise = { id: 'm4', title: 'Истории подделок', titleEn: 'Nisemonogatari', year: '2012', category: 'Аниме', format: 'TV', eps: 11, mal: 11597, status: 'Просмотрено/Прочитано', updatedAt: 100 };
  const bakeS2 = { id: 'm5', title: 'Истории монстров 2 сезон', titleEn: 'Monogatari Series: Second Season', year: '2013', category: 'Аниме', format: 'TV', eps: 26, mal: 17074, status: 'Просмотрено/Прочитано', updatedAt: 100 };

  const list = [bake1, bake2, bake3, nise, bakeS2];
  const areSameTest = (a: any, b: any) => {
    if (a.mal && b.mal && a.mal === b.mal) return true;
    if (a.title === b.title) return true;
    if (a.titleOrig && b.titleOrig && a.titleOrig === b.titleOrig) return true;
    return false;
  };
  const scoreFn = (x: any) => (x.mal ? 50 : 0) + (x.rating ? 10 : 0);
  const mergeFn = (w: any, o: any) => ({
    ...w,
    titleOrig: w.titleOrig || o.titleOrig,
    alt: [w.alt, o.title].filter(Boolean).join(', ')
  });

  const groupsPass1 = KirokuEngine.clusterDuplicateItemGroups(list, areSameTest);
  assert.equal(groupsPass1.length, 1);
  assert.equal(groupsPass1[0].length, 3); // bake1 + bake2 + bake3 transitively clustered together, nise & bakeS2 untouched!

  const plan = KirokuEngine.planDuplicateMerge(list, groupsPass1, scoreFn, mergeFn, { uid: 'u1', nowTs: 5000 });
  assert.equal(plan.nextItems.length, 3);
  assert.equal(plan.winners.length, 1);
  assert.equal(plan.winners[0].id, 'm1');
  assert.equal(plan.winners[0].titleOrig, '化物語');
  assert.equal(plan.winners[0].updatedAt, 5000);
  assert.deepEqual(plan.removedRawIds.sort(), ['m2', 'm3']);
  assert.deepEqual(plan.removedDocIds.sort(), ['u1_m2', 'u1_m3']);

  // Second pass on merged collection MUST find 0 duplicate groups (strict idempotence!)
  const groupsPass2 = KirokuEngine.clusterDuplicateItemGroups(plan.nextItems, areSameTest);
  assert.equal(groupsPass2.length, 0);

  // Even when two duplicates share an identical raw id, winner is NEVER dropped
  const sameIdDup1 = { id: 'dup_same', title: 'Истории монстров', category: 'Аниме', rating: 10 };
  const sameIdDup2 = { id: 'dup_same', title: 'Истории монстров', category: 'Аниме', rating: 0 };
  const sameIdGroups = KirokuEngine.clusterDuplicateItemGroups([sameIdDup1, sameIdDup2], areSameTest);
  const sameIdPlan = KirokuEngine.planDuplicateMerge([sameIdDup1, sameIdDup2], sameIdGroups, scoreFn, mergeFn, { uid: 'u1', nowTs: 6000 });
  assert.equal(sameIdPlan.nextItems.length, 1);
  assert.equal(sameIdPlan.nextItems[0].rating, 10);
  assert.equal(sameIdPlan.removedRawIds.length, 0);
});

test('Step 2: parseDurationToMinutes, shouldReplaceItemDurationWithCatalog, and formatOngoingDurationSummary avoid fake 24 min defaults on movies', () => {
  assert.equal(KirokuEngine.parseDurationToMinutes('1 hr 52 min'), 112);
  assert.equal(KirokuEngine.parseDurationToMinutes('2 hr'), 120);
  assert.equal(KirokuEngine.parseDurationToMinutes('24 min per ep'), 24);
  assert.equal(KirokuEngine.parseDurationToMinutes('1 ч 46 мин'), 106);
  assert.equal(KirokuEngine.parseDurationToMinutes('2:49'), 169);
  assert.equal(KirokuEngine.parseDurationToMinutes('Unknown'), 0);
  assert.equal(KirokuEngine.parseDurationToMinutes(''), 0);

  // Stale placeholder 24 min on a linked 2-hour movie MUST be replaced with authoritative DB duration
  const pollutedMovie = { category: 'Фильм', format: 'MOVIE', tmdb: 'movie/157336', dur: 24 };
  assert.equal(KirokuEngine.shouldReplaceItemDurationWithCatalog(pollutedMovie, 169), true);

  const pollutedAnimeMovie = { category: 'Аниме', format: 'MOVIE', mal: 32281, dur: 24 };
  assert.equal(KirokuEngine.shouldReplaceItemDurationWithCatalog(pollutedAnimeMovie, 106), true);

  // Manual-only item with user-entered duration must NOT be overwritten unless forceManual
  const manualMovie = { category: 'Фильм', isManual: true, dur: 95 };
  assert.equal(KirokuEngine.shouldReplaceItemDurationWithCatalog(manualMovie, 120), false);
  assert.equal(KirokuEngine.shouldReplaceItemDurationWithCatalog(manualMovie, 120, { forceManual: true }), true);

  // Unknown duration on finished title must NOT fabricate fake "24 мин" or "1 ч 50 мин"
  const unknownMovie = KirokuEngine.formatOngoingDurationSummary({ category: 'Фильм', format: 'MOVIE', dur: 0 });
  assert.equal(unknownMovie.durationLabel, 'Не указано');
  assert.equal(unknownMovie.episodesLabel, 'Полнометражный фильм');

  const unknownAnime = KirokuEngine.formatOngoingDurationSummary({ category: 'Аниме', format: 'TV', eps: 12, dur: 0 });
  assert.equal(unknownAnime.durationLabel, 'Не указано');
  assert.doesNotMatch(unknownAnime.durationLabel, /24/);

  // Real movie duration from mediaMeta overrides stale item.dur=24 and formats with minutes + hours
  const repairedMovie = KirokuEngine.formatOngoingDurationSummary(
    { category: 'Фильм', format: 'MOVIE', dur: 24 },
    { duration: 169, status: 'FINISHED' }
  );
  assert.equal(repairedMovie.durationLabel, '169 мин (2 ч 49 мин)');
  assert.equal(repairedMovie.episodesLabel, 'Полнометражный фильм');
});

test('Step 2: formatMiniCardMetaLine keeps only year, type, and episode count without episode duration', () => {
  // Completed 148-ep anime shows clean "148 эп." without "24 мин" or redundant "148 / 148 эп."
  const hxhDone = KirokuEngine.formatMiniCardMetaLine(
    { year: '2011', category: 'Аниме', format: 'TV', eps: 148, dur: 24, status: 'Просмотрено/Прочитано', watchedEps: 148 },
    'TV-сериал',
    { includeProgress: true }
  );
  assert.equal(hxhDone, '2011 • TV-сериал • 148 эп.');
  assert.doesNotMatch(hxhDone, /мин/);

  // Actively watching anime still shows progress without duration
  const hxhWatch = KirokuEngine.formatMiniCardMetaLine(
    { year: '2011', category: 'Аниме', format: 'TV', eps: 148, dur: 24, status: 'Смотрю/Читаю', watchedEps: 42 },
    'TV-сериал',
    { includeProgress: true }
  );
  assert.equal(hxhWatch, '2011 • TV-сериал • 42 / 148 эп.');
  assert.doesNotMatch(hxhWatch, /мин/);

  // Feature film never shows "1 эп." or duration in mini-card meta line
  const movieLine = KirokuEngine.formatMiniCardMetaLine(
    { year: '2014', category: 'Фильм', format: 'MOVIE', eps: 1, dur: 169, status: 'В планах' },
    'Полнометражный фильм',
    { includeProgress: true }
  );
  assert.equal(movieLine, '2014 • Полнометражный фильм');
  assert.doesNotMatch(movieLine, /эп\.|мин/);

  // Anime movie also suppresses "1 эп." and duration
  const animeMovieLine = KirokuEngine.formatMiniCardMetaLine(
    { year: '2016', category: 'Аниме', format: 'MOVIE', eps: 1, dur: 106 },
    'Полнометражный фильм'
  );
  assert.equal(animeMovieLine, '2016 • Полнометражный фильм');
});

test('Step 2: resolveTitleRatingDisplay and formatTitleRatingLine completely hide empty personal rating', () => {
  // Unrated title with TMDB community rating -> hides "Моя оценка: не указана" completely
  const unratedWithTmdb = { rating: '', extRating: '8.7', extSrc: 'TMDB' };
  const dispUnrated = KirokuEngine.resolveTitleRatingDisplay(unratedWithTmdb);
  assert.equal(dispUnrated.hasMyRating, false);
  assert.equal(dispUnrated.myRatingLabel, '');
  assert.equal(dispUnrated.hasExtRating, true);
  assert.equal(dispUnrated.extRatingLabel, '★ 8.7 (TMDB)');

  const lineUnrated = KirokuEngine.formatTitleRatingLine(unratedWithTmdb);
  assert.equal(lineUnrated, '★ Рейтинг сообщества: 8.7 (TMDB)');
  assert.doesNotMatch(lineUnrated, /Моя оценка|не указана/i);

  // Unrated title with zero/empty ratings -> empty string so container can be completely hidden
  assert.equal(KirokuEngine.formatTitleRatingLine({ rating: '0', extRating: '' }), '');

  // Rated title with community rating -> shows both cleanly
  const ratedBoth = { rating: '9', extRating: '8.7', extSrc: 'TMDB' };
  const dispRated = KirokuEngine.resolveTitleRatingDisplay(ratedBoth);
  assert.equal(dispRated.hasMyRating, true);
  assert.equal(dispRated.myRatingLabel, '★ 9 / 10');
  assert.equal(KirokuEngine.formatTitleRatingLine(ratedBoth), '★ Моя оценка: 9/10 | Рейтинг сообщества: 8.7 (TMDB)');

  // Rated title without community rating -> shows only personal rating
  assert.equal(KirokuEngine.formatTitleRatingLine({ rating: '10', extRating: '' }), '★ Моя оценка: 10/10');
});

test('Step 3: extractCleanAlternativeTitles filters out Hebrew/Thai/Arabic/Ukrainian and Latin duplicates when main title is Russian', () => {
  // Hunter x Hunter (2011) with polluted alt string and duplicate Romaji vs English
  const hxh = {
    title: 'Охотник × Охотник (2011)',
    titleEn: 'Hunter x Hunter (2011)',
    romaji: 'HUNTER×HUNTER (2011)',
    titleOrig: 'ハンター×ハンター',
    alt: 'האנטר × האנטר, ฮันเตอร์ × ฮันเตอร์, القناص, Мисливець × Мисливець, Hunter × Hunter, HxH 2011'
  };
  const hxhAlts = KirokuEngine.extractCleanAlternativeTitles(hxh);
  assert.deepEqual(hxhAlts, [
    { key: 'en', label: 'Английское', value: 'Hunter x Hunter (2011)' },
    { key: 'orig', label: 'Оригинал', value: 'ハンター×ハンター' }
  ]);

  // Attack on Titan (Russian main) has distinct English, Romaji, and Native Japanese — all 3 kept, foreign junk stripped
  const aot = {
    title: 'Атака титанов',
    titleEn: 'Attack on Titan',
    romaji: 'Shingeki no Kyojin',
    titleOrig: '進撃の巨人',
    alt: 'מתקפת הטיטאנים, ผ่าพิภพไททัน, هجوم العمالقة, Атака титанів, AoT, SnK'
  };
  const aotAlts = KirokuEngine.extractCleanAlternativeTitles(aot);
  assert.deepEqual(aotAlts, [
    { key: 'en', label: 'Английское', value: 'Attack on Titan' },
    { key: 'romaji', label: 'Ромадзи', value: 'Shingeki no Kyojin' },
    { key: 'orig', label: 'Оригинал', value: '進撃の巨人' }
  ]);
});

test('Step 3: extractCleanAlternativeTitles shows Russian (never Ukrainian) when main title is English and omits English duplicate', () => {
  const aotEnMain = {
    title: 'Attack on Titan',
    titleEn: 'Attack on Titan',
    romaji: 'Shingeki no Kyojin',
    titleOrig: '進撃の巨人',
    alt: 'Атака титанів, Мисливець, Атака титанов, מתקפת הטיטאנים, هجوم العمالقة'
  };
  const alts = KirokuEngine.extractCleanAlternativeTitles(aotEnMain);
  assert.deepEqual(alts, [
    { key: 'ru', label: 'Русское', value: 'Атака титанов' },
    { key: 'romaji', label: 'Ромадзи', value: 'Shingeki no Kyojin' },
    { key: 'orig', label: 'Оригинал', value: '進撃の巨人' }
  ]);

  // Also picks Russian from mediaMeta.title.russian when item.alt has no Russian
  const fromMeta = KirokuEngine.extractCleanAlternativeTitles(
    { title: 'Your Name.', titleEn: 'Your Name.', romaji: 'Kimi no Na wa.', titleOrig: '君の名は。' },
    { title: { russian: 'Твоё имя', english: 'Your Name.', romaji: 'Kimi no Na wa.', native: '君の名は。' } }
  );
  assert.deepEqual(fromMeta, [
    { key: 'ru', label: 'Русское', value: 'Твоё имя' },
    { key: 'romaji', label: 'Ромадзи', value: 'Kimi no Na wa.' },
    { key: 'orig', label: 'Оригинал', value: '君の名は。' }
  ]);
});

test('Step 3: extractCleanAlternativeTitles deduplicates Western movies and returns empty list when no alternatives exist', () => {
  const interstellar = {
    title: 'Интерстеллар',
    titleEn: 'Interstellar',
    titleOrig: 'Interstellar',
    romaji: '',
    alt: ''
  };
  assert.deepEqual(KirokuEngine.extractCleanAlternativeTitles(interstellar), [
    { key: 'en', label: 'Английское', value: 'Interstellar' }
  ]);

  // Manual item with only main title -> empty list (no dropdown chevron or empty drawer)
  assert.deepEqual(KirokuEngine.extractCleanAlternativeTitles({ title: 'Мой фильм' }), []);

  // Normalization treats × vs x, macrons, and year suffixes consistently
  assert.equal(
    KirokuEngine.normalizeAltTitleComparisonKey('Hunter × Hunter (2011)', true),
    KirokuEngine.normalizeAltTitleComparisonKey('HUNTER x HUNTER', true)
  );
});

test('Step 4: getItemLastActivityTs and compareCollectionItems sort newly added and recently edited titles to the top while keeping pinned items first', () => {
  const olderPlanned = { id: 1001, title: 'Охотник х Охотник', addedAt: 1700000000000, updatedAt: 1700000000000, rating: '' };
  const newerAdded = { id: 1002, title: 'Магическая битва', addedAt: 1710000000000, updatedAt: 1710000000000, rating: '8' };
  const pinnedItem = { id: 900, title: 'Стальной алхимик', addedAt: 1690000000000, pin: true, rating: '10' };

  // Initially: pinned first, then newerAdded, then olderPlanned
  const initialOrder = [olderPlanned, pinnedItem, newerAdded].sort((a, b) => KirokuEngine.compareCollectionItems(a, b, 'dateDesc'));
  assert.deepEqual(initialOrder.map(x => x.id), [900, 1002, 1001]);

  // After user changes status on olderPlanned -> lastActionAt/updatedAt bumps -> it rises directly above newerAdded (still below pinned!)
  const editedOlder = { ...olderPlanned, status: 'Просмотрено/Прочитано', updatedAt: 1720000000000, lastActionAt: 1720000000000 };
  const afterEditOrder = [editedOlder, pinnedItem, newerAdded].sort((a, b) => KirokuEngine.compareCollectionItems(a, b, 'dateDesc'));
  assert.deepEqual(afterEditOrder.map(x => x.id), [900, 1001, 1002]);

  // Legacy item with only timestamp*1000 id (no addedAt/updatedAt) still produces valid bornTs
  const legacyIdItem = { id: 1715000000000 * 1000 + 42, title: 'Наруто' };
  assert.equal(KirokuEngine.getItemLastActivityTs(legacyIdItem), 1715000000000);

  // dateAsc puts oldest activity first (after pinned)
  const ascOrder = [editedOlder, pinnedItem, newerAdded].sort((a, b) => KirokuEngine.compareCollectionItems(a, b, 'dateAsc'));
  assert.deepEqual(ascOrder.map(x => x.id), [900, 1002, 1001]);

  // ratingDesc breaks equal-rating ties by latest activity
  const r1 = { id: 1, title: 'A', rating: '9', updatedAt: 1000 };
  const r2 = { id: 2, title: 'B', rating: '9', updatedAt: 5000 };
  assert.deepEqual([r1, r2].sort((a, b) => KirokuEngine.compareCollectionItems(a, b, 'ratingDesc')).map(x => x.id), [2, 1]);
});

test('Step 4: toggleFavoriteCharacter and normalizeFavCharacterEntry manage favorite characters with case-insensitive dedup and newest-first order', () => {
  const gon = { name: 'Гон Фрикс', enName: 'Gon Freecss', img: 'https://img/gon.jpg', vaName: 'Мэгуми Хан', role: 'MAIN', sourceTitle: 'Охотник х Охотник' };
  const killua = { name: 'Киллуа Золдик', enName: 'Killua Zoldyck', img: 'https://img/killua.jpg', role: 'supporting' };

  const step1 = KirokuEngine.toggleFavoriteCharacter([], gon);
  assert.equal(step1.added, true);
  assert.equal(step1.list.length, 1);
  assert.equal(step1.list[0].role, 'MAIN');
  assert.equal(step1.list[0].sourceTitle, 'Охотник х Охотник');

  // Adding second character puts newest first and normalizes role
  const step2 = KirokuEngine.toggleFavoriteCharacter(step1.list, killua);
  assert.equal(step2.added, true);
  assert.deepEqual(step2.list.map((c: { enName: string }) => c.enName), ['Killua Zoldyck', 'Gon Freecss']);
  assert.equal(step2.list[0].role, 'SUPPORTING');

  // Case-insensitive toggle removes existing entry cleanly
  const step3 = KirokuEngine.toggleFavoriteCharacter(step2.list, { enName: 'gon freecss', name: 'Gon' });
  assert.equal(step3.added, false);
  assert.deepEqual(step3.list.map((c: { enName: string }) => c.enName), ['Killua Zoldyck']);
});

test('Step 4: computePosterZoomScale and clampPosterPanOffset handle wheel, +/- buttons, double-click toggle, pinch factor, bounds, and pan clamping', () => {
  // Wheel without Ctrl: deltaY < 0 zooms in, deltaY > 0 zooms out
  assert.equal(KirokuEngine.computePosterZoomScale(1, { mode: 'wheel', deltaY: -100 }), 1.2);
  assert.equal(KirokuEngine.computePosterZoomScale(1.2, { mode: 'wheel', deltaY: 100 }), 1);

  // + / - / reset / toggle buttons
  assert.equal(KirokuEngine.computePosterZoomScale(1, 'in'), 1.35);
  assert.equal(KirokuEngine.computePosterZoomScale(1, 'out'), 0.65);
  assert.equal(KirokuEngine.computePosterZoomScale(2.4, 'reset'), 1);
  assert.equal(KirokuEngine.computePosterZoomScale(1, 'toggle'), 2);
  assert.equal(KirokuEngine.computePosterZoomScale(2, 'toggle'), 1);

  // Pinch factor & min/max bounds [0.5, 4]
  assert.equal(KirokuEngine.computePosterZoomScale(1.5, { mode: 'factor', factor: 1.5 }), 2.25);
  assert.equal(KirokuEngine.computePosterZoomScale(3.9, 'in'), 4);
  assert.equal(KirokuEngine.computePosterZoomScale(0.55, 'out'), 0.5);

  // Pan clamping: scale <= 1 always resets to (0, 0); zoomed image clamps to stage bounds
  assert.deepEqual(KirokuEngine.clampPosterPanOffset(120, -80, 1, 1200, 800, 400, 600), { tx: 0, ty: 0 });
  const pan2x = KirokuEngine.clampPosterPanOffset(999, -999, 2, 1200, 800, 400, 600);
  assert.equal(pan2x.tx, 0); // 400*2 = 800 <= 1200 -> horizontally centered
  assert.equal(pan2x.ty, -240); // (600*2 - 800)/2 + 40 = 240
});

test('Step 5: groupItemsByFranchise merges seasons, movies, OVAs and spin-offs while guarding against generic-word false positives', () => {
  const sample = [
    { id: 1, title: 'Наруто', titleEn: 'Naruto', category: 'Аниме', format: 'TV', year: 2002, status: 'Просмотрено/Прочитано', rating: 9, eps: 220, updatedAt: 1000 },
    { id: 2, title: 'Наруто: Ураганные хроники', titleEn: 'Naruto: Shippuden', category: 'Аниме', format: 'TV', year: 2007, status: 'Просмотрено/Прочитано', rating: 10, eps: 500, updatedAt: 2000 },
    { id: 3, title: 'Наруто: Последний фильм', titleEn: 'The Last: Naruto the Movie', category: 'Аниме', format: 'MOVIE', year: 2014, status: 'Смотрю/Читаю', rating: 0, eps: 1, updatedAt: 5000 },
    { id: 4, title: 'Боруто: Новое поколение Наруто', titleEn: 'Boruto: Naruto Next Generations', category: 'Аниме', format: 'TV', year: 2017, status: 'В планах', rating: 0, eps: 293, updatedAt: 3000 },
    { id: 5, title: 'Наруто', titleEn: 'Naruto', category: 'Манга', year: 1999, status: 'Просмотрено/Прочитано', eps: 700, updatedAt: 1500 },
    { id: 6, title: 'Атака титанов', category: 'Аниме', format: 'TV', year: 2013, status: 'Просмотрено/Прочитано', eps: 25, updatedAt: 4000 },
    { id: 7, title: 'Атака титанов: Финал — Заключительные главы', category: 'Аниме', format: 'SPECIAL', year: 2023, status: 'Просмотрено/Прочитано', eps: 2, updatedAt: 4500 },
    { id: 8, title: 'Охотник х Охотник (1999)', category: 'Аниме', format: 'TV', year: 1999, status: 'Просмотрено/Прочитано', eps: 62, updatedAt: 1200 },
    { id: 9, title: 'Охотник х Охотник (2011)', category: 'Аниме', format: 'TV', year: 2011, status: 'Просмотрено/Прочитано', eps: 148, updatedAt: 1300 },
    { id: 10, title: 'Истории монстров', romaji: 'Bakemonogatari', category: 'Аниме', format: 'TV', year: 2009, status: 'Просмотрено/Прочитано', eps: 15, updatedAt: 2100 },
    { id: 11, title: 'Истории ран', romaji: 'Kizumonogatari', category: 'Аниме', format: 'MOVIE', year: 2016, status: 'Просмотрено/Прочитано', eps: 3, updatedAt: 2200 },
    { id: 12, title: 'Киберпанк: Бегущие по краю', category: 'Аниме', format: 'ONA', year: 2022, status: 'Просмотрено/Прочитано', eps: 10, updatedAt: 6000 },
    { id: 13, title: 'Киберпанк: Бегущие по краю 2', category: 'Аниме', format: 'ONA', year: 2025, status: 'В планах', eps: 10, updatedAt: 6100 },
    // Generic single-word prefix false-positive guards: must NEVER merge!
    { id: 14, title: 'Дом у дороги', category: 'Фильм', year: 2024, status: 'Просмотрено/Прочитано', updatedAt: 7000 },
    { id: 15, title: 'Дом: Другое кино', category: 'Фильм', year: 2021, status: 'В планах', updatedAt: 7100 },
    { id: 16, title: 'Мир: Дикого Запада', category: 'Сериал', year: 2016, status: 'Просмотрено/Прочитано', updatedAt: 7200 },
    { id: 17, title: 'Мир: Юрского периода', category: 'Фильм', year: 2015, status: 'Просмотрено/Прочитано', updatedAt: 7300 }
  ];

  const res = KirokuEngine.groupItemsByFranchise(sample);
  assert.equal(res.totalItems, 17);
  // 4 Naruto anime -> 1, 1 Naruto manga -> 1, 2 AoT -> 1, 2 HxH -> 1, 2 Monogatari -> 1, 2 Cyberpunk -> 1, 4 standalone -> 4 => 10 groups
  assert.equal(res.totalFranchises, 10);
  assert.equal(res.multiPartCount, 5);

  const narutoAnime = res.groups.find((g: any) => g.title === 'Наруто' && g.mediaFamily === 'watch');
  assert.ok(narutoAnime);
  assert.equal(narutoAnime.count, 4);
  assert.equal(narutoAnime.isFranchise, true);
  assert.deepEqual(narutoAnime.items.map((x: any) => x.id), [1, 2, 3, 4]);
  assert.equal(narutoAnime.yearMin, 2002);
  assert.equal(narutoAnime.yearMax, 2017);
  assert.equal(narutoAnime.avgMyRating, 9.5);
  assert.equal(narutoAnime.completedCount, 2);
  assert.equal(narutoAnime.watchingCount, 1);
  assert.equal(narutoAnime.plannedCount, 1);
  assert.equal(narutoAnime.lastActionAt, 5000);

  // Naruto manga stayed separated from Naruto anime by mediaFamily
  const narutoManga = res.groups.find((g: any) => g.mediaFamily === 'read');
  assert.ok(narutoManga);
  assert.equal(narutoManga.count, 1);

  // Generic single-word prefix items remained completely separate
  assert.equal(res.groups.find((g: any) => g.items.some((x: any) => x.id === 14)).count, 1);
  assert.equal(res.groups.find((g: any) => g.items.some((x: any) => x.id === 15)).count, 1);
  assert.equal(res.groups.find((g: any) => g.items.some((x: any) => x.id === 16)).count, 1);
  assert.equal(res.groups.find((g: any) => g.items.some((x: any) => x.id === 17)).count, 1);
});

test('Step 5: computeFranchiseStats preserves individual item totals and computes unique franchise counts per status', () => {
  const items = [
    { id: 1, title: 'Наруто', category: 'Аниме', year: 2002, status: 'Просмотрено/Прочитано' },
    { id: 2, title: 'Наруто: Ураганные хроники', category: 'Аниме', year: 2007, status: 'Просмотрено/Прочитано' },
    { id: 3, title: 'Наруто: Фильм 1', category: 'Аниме', year: 2004, status: 'В планах' },
    { id: 4, title: 'Атака титанов', category: 'Аниме', year: 2013, status: 'Просмотрено/Прочитано' },
    { id: 5, title: 'Атака титанов 2', category: 'Аниме', year: 2017, status: 'Смотрю/Читаю' },
    { id: 6, title: 'Интерстеллар', category: 'Фильм', year: 2014, status: 'Просмотрено/Прочитано', fav: true }
  ];

  const stats = KirokuEngine.computeFranchiseStats(items);
  assert.equal(stats.totalItems, 6);
  assert.equal(stats.totalFranchises, 3);
  assert.equal(stats.multiPartFranchises, 2);
  assert.equal(stats.completedItems, 4);
  assert.equal(stats.completedFranchises, 3); // Naruto + AoT + Interstellar
  assert.equal(stats.watchingItems, 1);
  assert.equal(stats.watchingFranchises, 1);
  assert.equal(stats.plannedItems, 1);
  assert.equal(stats.plannedFranchises, 1);
  assert.equal(stats.favItems, 1);
  assert.equal(stats.favFranchises, 1);
});

test('Step 5: resolveGithubRepoUrl auto-derives GitHub repository URL on github.io and falls back cleanly elsewhere', () => {
  assert.equal(
    KirokuEngine.resolveGithubRepoUrl({ hostname: 'ueste.github.io', pathname: '/kirokucho/index.html' }),
    'https://github.com/ueste/kirokucho'
  );
  assert.equal(
    KirokuEngine.resolveGithubRepoUrl({ hostname: 'myuser.github.io', pathname: '/' }),
    'https://github.com/myuser/myuser.github.io'
  );
  assert.equal(
    KirokuEngine.resolveGithubRepoUrl({ hostname: 'localhost', pathname: '/' }),
    'https://github.com/Ueste/Kirokucho'
  );
});

test('Manual Binding: filterAmbiguousCatalogCandidates rejects single-random-word garbage and type mismatches', () => {
  const backroomsItem = {
    id: 'm-br',
    title: 'Закулисье: Реальность',
    year: '2024',
    category: 'Сериал',
    format: 'TV',
    isManual: true
  };
  const garbageSingleWord1 = { title: 'Реальность', orig: 'Reality', year: '2023', category: 'Сериал', format: 'TV', tmdb: 'tv/1001' };
  const garbageSingleWord2 = { title: 'Другая реальность', orig: 'Other Reality', year: '2022', category: 'Сериал', format: 'TV', tmdb: 'tv/1002' };
  const garbageSingleWord3 = { title: 'Закулисье шоу', orig: 'Backstage Show', year: '2024', category: 'Сериал', format: 'TV', tmdb: 'tv/1003' };
  const wrongTypeMovie = { title: 'Закулисье: Реальность', orig: 'Backrooms Reality', year: '2024', category: 'Фильм', format: 'MOVIE', tmdb: 'movie/1004' };
  const wrongTypeManga = { title: 'Закулисье: Реальность', year: '2024', category: 'Манга', mal: 5551 };
  const validMatch = { title: 'Закулисье: Реальность', orig: 'Backrooms: Reality', year: '2024', category: 'Сериал', format: 'TV', tmdb: 'tv/2001' };
  const validMultiWord = { title: 'Закулисье Реальность 1', orig: 'Backrooms Reality', year: '2024', category: 'Сериал', format: 'TV', tmdb: 'tv/2002' };

  const filtered = KirokuEngine.filterAmbiguousCatalogCandidates(
    backroomsItem,
    [garbageSingleWord1, garbageSingleWord2, garbageSingleWord3, wrongTypeMovie, wrongTypeManga, validMatch, validMultiWord],
    { allowCrossFilmToTv: false }
  );

  assert.deepEqual(filtered.map((x: any) => x.tmdb), ['tv/2001', 'tv/2002']);

  // Also ensure anime query rejects live-action movies/series
  const animeItem = { title: 'Клинок рассекающий демонов', category: 'Аниме', year: '2019' };
  const liveActionWrong = { title: 'Клинок демонов', category: 'Фильм', format: 'MOVIE', year: '2019', tmdb: 'movie/9001' };
  const animeRight = { title: 'Клинок, рассекающий демонов', category: 'Аниме', format: 'TV', year: '2019', mal: 38000 };
  const aniFiltered = KirokuEngine.filterAmbiguousCatalogCandidates(animeItem, [liveActionWrong, animeRight], { allowCrossFilmToTv: false });
  assert.deepEqual(aniFiltered.map((x: any) => x.mal), [38000]);
});

test('Manual Binding: planManualItemBindToCatalog Case B upgrades manual card and removes manual folder marker', () => {
  const manualCard = {
    id: 'man-1',
    title: 'Тетрадь смерти',
    category: 'Аниме',
    status: 'Просмотрено/Прочитано',
    rating: 10,
    isManual: true,
    needsReview: true,
    skipAutoMatch: true,
    lists: [KirokuEngine.SYSTEM_MANUAL_LIST_KEY, 'Любимое классическое'],
    updatedAt: 100
  };
  const otherCard = { id: 'ok-1', title: 'Наруто', category: 'Аниме', mal: 20, status: 'Просмотрено/Прочитано' };
  const officialCatalog = {
    title: 'Тетрадь смерти',
    en: 'Death Note',
    orig: 'デスノート',
    category: 'Аниме',
    format: 'TV',
    year: '2006',
    eps: 37,
    dur: 23,
    mal: 1535,
    aniId: 1535,
    poster: 'https://cdn.example/dn.jpg',
    desc: 'История о загадочной тетради.',
    ext: '8.6',
    src: 'Shikimori',
    tags: ['Триллер', 'Детектив']
  };

  const plan = KirokuEngine.planManualItemBindToCatalog([manualCard, otherCard], manualCard, officialCatalog, { nowTs: 5000 });
  assert.equal(plan.action, 'upgrade');
  assert.equal(plan.removedItem, null);
  assert.equal(plan.nextItems.length, 2);
  assert.equal(plan.targetItem.mal, 1535);
  assert.equal(plan.targetItem.poster, 'https://cdn.example/dn.jpg');
  assert.equal(plan.targetItem.eps, 37);
  assert.equal(plan.targetItem.isManual, false);
  assert.equal(plan.targetItem.needsReview, false);
  assert.equal(plan.targetItem.skipAutoMatch, undefined);
  assert.equal(KirokuEngine.isManualTitleItem(plan.targetItem), false);
  assert.deepEqual(plan.targetItem.lists, ['Любимое классическое']);
  assert.equal(plan.targetItem.rating, 10);
});

test('Manual Binding: planManualItemBindToCatalog Case A merges into existing official item and schedules manual duplicate deletion', () => {
  const existingOfficial = {
    id: 'off-naruto',
    _docId: 'uid_off-naruto',
    title: 'Наруто',
    category: 'Аниме',
    mal: 20,
    aniId: 20,
    poster: 'https://cdn.example/naruto.jpg',
    status: 'В планах',
    rating: 0,
    addedAt: 2000,
    lists: ['Сёнен'],
    updatedAt: 2000
  };
  const manualDup = {
    id: 'man-naruto',
    _docId: 'uid_man-naruto',
    title: 'Наруто (ручная запись)',
    category: 'Аниме',
    isManual: true,
    status: 'Просмотрено/Прочитано',
    rating: 9,
    completedAt: 1700000000000,
    addedAt: 1500,
    fav: true,
    myNote: 'Ностальгия',
    lists: [KirokuEngine.SYSTEM_MANUAL_LIST_KEY, 'Классика'],
    updatedAt: 2500
  };
  const officialCatalog = {
    title: 'Наруто',
    en: 'Naruto',
    category: 'Аниме',
    mal: 20,
    aniId: 20,
    eps: 220,
    poster: 'https://cdn.example/naruto.jpg',
    src: 'Shikimori'
  };

  const plan = KirokuEngine.planManualItemBindToCatalog([existingOfficial, manualDup], manualDup, officialCatalog, {
    nowTs: 9000,
    getDocIdFn: (x: any) => x._docId || x.id
  });

  assert.equal(plan.action, 'merge');
  assert.equal(plan.nextItems.length, 1);
  assert.equal(plan.targetItem.id, 'off-naruto');
  assert.equal(plan.targetItem.status, 'Просмотрено/Прочитано');
  assert.equal(plan.targetItem.rating, 9);
  assert.equal(plan.targetItem.completedAt, 1700000000000);
  assert.equal(plan.targetItem.addedAt, 1500);
  assert.equal(plan.targetItem.fav, true);
  assert.equal(plan.targetItem.myNote, 'Ностальгия');
  assert.equal(plan.targetItem.eps, 220);
  assert.equal(plan.targetItem.isManual, false);
  assert.deepEqual(plan.targetItem.lists, ['Сёнен', 'Классика']);
  assert.deepEqual(plan.removedRawIds, ['man-naruto']);
  assert.deepEqual(plan.removedDocIds, ['uid_man-naruto']);
});

test('Manual Binding: markItemSkipAutoMatch persists exclusion from future auto-linking and survives chunk packing', () => {
  const manualCard = { id: 'm-skip', title: 'Неизвестный локальный фильм', category: 'Фильм', isManual: true, needsReview: true, updatedAt: 100 };
  assert.equal(KirokuEngine.isItemEligibleForAutoCatalogLink(manualCard, { manualOnly: true }), true);

  const skipped = KirokuEngine.markItemSkipAutoMatch(manualCard, 5000);
  assert.equal(skipped.skipAutoMatch, true);
  assert.equal(skipped.needsReview, false);
  assert.equal(skipped.updatedAt, 5000);
  assert.equal(KirokuEngine.isItemEligibleForAutoCatalogLink(skipped, { manualOnly: true }), false);
  assert.equal(KirokuEngine.isItemEligibleForAutoCatalogLink(skipped, { manualOnly: false }), false);
  assert.equal(KirokuEngine.isItemEligibleForAutoCatalogLink(skipped, { manualOnly: true, ignoreSkipFlag: true }), true);

  const packed = KirokuEngine.packCollectionChunks([skipped]);
  const unpacked = KirokuEngine.unpackCollectionChunks(packed);
  assert.equal(unpacked[0].skipAutoMatch, true);
});

test('Manual Binding: buildExternalSourceUrlForCandidate synthesizes source links for preview modal', () => {
  assert.equal(
    KirokuEngine.buildExternalSourceUrlForCandidate({ tmdb: 'tv/1399', category: 'Сериал' }),
    'https://www.themoviedb.org/tv/1399'
  );
  assert.equal(
    KirokuEngine.buildExternalSourceUrlForCandidate({ aniId: 1535, category: 'Аниме' }),
    'https://anilist.co/anime/1535'
  );
  assert.equal(
    KirokuEngine.buildExternalSourceUrlForCandidate({ mal: 20, category: 'Аниме' }),
    'https://shikimori.one/animes/20'
  );
  assert.equal(
    KirokuEngine.buildExternalSourceUrlForCandidate({ mal: 2, category: 'Манга' }),
    'https://shikimori.one/mangas/2'
  );
  assert.equal(
    KirokuEngine.buildExternalSourceUrlForCandidate({ mdId: 'abc-123', category: 'Манга' }),
    'https://mangadex.org/title/abc-123'
  );
  assert.equal(
    KirokuEngine.buildExternalSourceUrlForCandidate({ url: 'https://example.com/custom', mal: 1 }),
    'https://example.com/custom'
  );
});

test('Cross-Source Dedup: shared mal_id/shikiId merges Shikimori RU and AniList EN across format differences while isolating anime vs manga IDs', () => {
  const shikiDeathNote = {
    id: 'dn_shiki',
    title: 'Тетрадь смерти: Переписывание',
    titleEn: 'Death Note: Rewrite',
    category: 'Аниме',
    format: 'SPECIAL',
    year: '2007',
    shikiId: 2994,
    mal: 2994,
    extRating: 7.7
  };
  const aniDeathNote = {
    id: 'dn_ani',
    title: 'Death Note: Relight',
    category: 'Аниме',
    format: 'MOVIE',
    year: '2007',
    aniId: 2994,
    mal: 2994,
    extRating: 7.5
  };
  assert.equal(KirokuEngine.haveSharedExternalCatalogId(shikiDeathNote, aniDeathNote), true);
  const res = KirokuEngine.isExactCrossSourceDuplicate(shikiDeathNote, aniDeathNote);
  assert.equal(res.isDuplicate, true);
  assert.equal(res.reason, 'shared_id');

  // Anime MAL #1 (Cowboy Bebop) vs Manga MAL #1 (Monster) must NEVER collide
  const animeMal1 = { id: 'a1', title: 'Ковбой Бибоп', category: 'Аниме', format: 'TV', year: '1998', mal: 1 };
  const mangaMal1 = { id: 'm1', title: 'Монстр', category: 'Манга', format: 'MANGA', year: '1994', mal: 1 };
  assert.equal(KirokuEngine.haveSharedExternalCatalogId(animeMal1, mangaMal1), false);
  assert.equal(KirokuEngine.isExactCrossSourceDuplicate(animeMal1, mangaMal1).isDuplicate, false);
});

test('Cross-Source Dedup: exact original title + year + content type matches without shared ID and rejects year/type mismatches', () => {
  const shikiNozoki = {
    id: 'nz_1',
    title: 'Дыра',
    romaji: 'Nozoki Ana',
    category: 'Аниме',
    format: 'OVA',
    year: '2013',
    eps: 1,
    shikiId: 17157,
    extRating: 6.4
  };
  const aniNozokiNoMal = {
    id: 'nz_2',
    title: 'Nozoki Ana OVA',
    romaji: 'Nozoki Ana',
    category: 'Аниме',
    format: 'OVA',
    year: '2013',
    eps: 1,
    aniId: 17157,
    extRating: 6.0
  };
  const exactRes = KirokuEngine.isExactCrossSourceDuplicate(shikiNozoki, aniNozokiNoMal);
  assert.equal(exactRes.isDuplicate, true);
  assert.equal(exactRes.reason, 'orig_year_type');

  // Different content type (TV vs OVA) or different year must NOT match
  const differentType = { ...aniNozokiNoMal, id: 'nz_tv', format: 'TV', eps: 12 };
  const differentYear = { ...aniNozokiNoMal, id: 'nz_2014', year: '2014' };
  assert.equal(KirokuEngine.isExactCrossSourceDuplicate(shikiNozoki, differentType).isDuplicate, false);
  assert.equal(KirokuEngine.isExactCrossSourceDuplicate(shikiNozoki, differentYear).isDuplicate, false);
});

test('Cross-Source Dedup: clusterDuplicateItemGroups & splitDuplicateGroupsByAutoEligibility separate exact auto-merge groups from fuzzy manual groups', () => {
  const list = [
    { id: '1', title: 'Тетрадь смерти: Переписывание — Фильм 1', category: 'Аниме', format: 'SPECIAL', year: '2007', shikiId: 2994, mal: 2994 },
    { id: '2', title: 'Death Note: Relight', category: 'Аниме', format: 'MOVIE', year: '2007', aniId: 2994, mal: 2994 },
    { id: '3', title: 'Загадочная история', category: 'Фильм', format: 'MOVIE', year: '2020' },
    { id: '4', title: 'Загадочная история', category: 'Фильм', format: 'MOVIE', year: '2021' },
    { id: '5', title: 'Наруто', category: 'Аниме', format: 'TV', year: '2002', mal: 20 },
    { id: '6', title: 'Наруто: Ураганные хроники', category: 'Аниме', format: 'TV', year: '2007', mal: 1735 }
  ];
  // Broad fuzzy matcher that also pairs items 3 & 4 (±1 year)
  const broadSame = (a: any, b: any) => {
    if (KirokuEngine.isExactCrossSourceDuplicate(a, b).isDuplicate) return true;
    return a.title === b.title && Math.abs((Number(a.year) || 0) - (Number(b.year) || 0)) <= 1;
  };
  const groups = KirokuEngine.clusterDuplicateItemGroups(list, broadSame);
  assert.equal(groups.length, 2);

  const { autoGroups, manualGroups } = KirokuEngine.splitDuplicateGroupsByAutoEligibility(groups);
  assert.equal(autoGroups.length, 1);
  assert.deepEqual(autoGroups[0].map((x: any) => x.id).sort(), ['1', '2']);
  assert.equal(manualGroups.length, 1);
  assert.deepEqual(manualGroups[0].map((x: any) => x.id).sort(), ['3', '4']);
});

test('Franchise Dedup: groupItemsByFranchise and deduplicateFranchiseParts collapse duplicate OVA/special parts keeping best poster and rating', () => {
  const items = [
    // Duplicate «Дыра» from two sources (exact scenario from screenshot)
    {
      id: 'hole_1',
      title: 'Дыра',
      romaji: 'Nozoki Ana',
      category: 'Аниме',
      format: 'OVA',
      year: '2013',
      eps: 1,
      status: 'Просмотрено/Прочитано',
      extRating: 6.0,
      extSrc: 'AniList',
      poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/preview/17157.jpg'
    },
    {
      id: 'hole_2',
      title: 'Дыра',
      romaji: 'Nozoki Ana',
      category: 'Аниме',
      format: 'OVA',
      year: '2013',
      eps: 1,
      status: 'Просмотрено/Прочитано',
      extRating: 6.4,
      extSrc: 'Shikimori',
      poster: 'https://shikimori.one/system/animes/original/17157.jpg'
    },
    // Multi-part Death Note franchise with a cross-source duplicate for Relight
    {
      id: 'dn_tv',
      title: 'Тетрадь смерти',
      romaji: 'Death Note',
      category: 'Аниме',
      format: 'TV',
      year: '2006',
      eps: 37,
      mal: 1535,
      status: 'Просмотрено/Прочитано',
      extRating: 8.6
    },
    {
      id: 'dn_sp_shiki',
      title: 'Тетрадь смерти: Переписывание',
      romaji: 'Death Note: Rewrite',
      category: 'Аниме',
      format: 'SPECIAL',
      year: '2007',
      eps: 1,
      shikiId: 2994,
      mal: 2994,
      status: 'Просмотрено/Прочитано',
      extRating: 7.7,
      poster: 'https://shikimori.one/system/animes/original/2994.jpg'
    },
    {
      id: 'dn_sp_ani',
      title: 'Death Note: Relight',
      category: 'Аниме',
      format: 'MOVIE',
      year: '2007',
      eps: 1,
      aniId: 2994,
      mal: 2994,
      status: 'В планах',
      extRating: 7.5,
      poster: ''
    }
  ];

  const grouped = KirokuEngine.groupItemsByFranchise(items);
  const holeGroup = grouped.groups.find((g: any) => g.title === 'Дыра');
  assert.ok(holeGroup);
  assert.equal(holeGroup.count, 1);
  assert.equal(holeGroup.isFranchise, false);
  assert.equal(holeGroup.items[0].extRating, 6.4);
  assert.equal(holeGroup.items[0].poster, 'https://shikimori.one/system/animes/original/17157.jpg');
  assert.equal(holeGroup.items[0]._mergedPartIds.length, 2);

  const dnGroup = grouped.groups.find((g: any) => g.title === 'Тетрадь смерти');
  assert.ok(dnGroup);
  assert.equal(dnGroup.count, 2);
  assert.equal(dnGroup.isFranchise, true);
  assert.equal(dnGroup.completedCount, 2);
  const relightPart = dnGroup.items.find((p: any) => Number(p.mal) === 2994);
  assert.ok(relightPart);
  assert.equal(relightPart.title, 'Тетрадь смерти: Переписывание');
  assert.equal(relightPart.aniId, 2994);
  assert.equal(relightPart.extRating, 7.7);
});

test('Cross-Source Dedup: pickBestPosterForMergedItem & pickBestExtRatingForMergedItem choose highest quality poster and rating', () => {
  const bestP = KirokuEngine.pickBestPosterForMergedItem(
    { poster: 'https://shikimori.one/system/animes/preview/1.jpg' },
    { poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/1.jpg' }
  );
  assert.equal(bestP.poster, 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/1.jpg');
  assert.equal(bestP.posterFallbacks.length, 2);

  const bestR = KirokuEngine.pickBestExtRatingForMergedItem(
    { extRating: 6.0, extSrc: 'AniList' },
    { extRating: 6.4, extSrc: 'Shikimori' }
  );
  assert.equal(bestR.extRating, 6.4);
  assert.equal(bestR.extSrc, 'Shikimori');
});

test('FavChars Source Link: normalizeFavCharacterEntry preserves source title IDs and metadata', () => {
  const res = KirokuEngine.toggleFavoriteCharacter([], {
    name: 'Фрирен',
    enName: 'Frieren',
    img: 'https://example.com/frieren.jpg',
    vaName: 'Ацуми Танэдзаки',
    role: 'MAIN',
    sourceTitle: 'Провожающая в последний путь Фрирен',
    sourceTitleEn: "Frieren: Beyond Journey's End",
    sourceId: 'col_99',
    sourceCat: 'Аниме',
    sourceAniId: 154587,
    sourceMal: 52991,
    sourceYear: '2023',
    sourceFormat: 'TV'
  });
  assert.equal(res.added, true);
  assert.equal(res.list.length, 1);
  assert.equal(res.list[0].sourceId, 'col_99');
  assert.equal(res.list[0].sourceAniId, 154587);
  assert.equal(res.list[0].sourceMal, 52991);
  assert.equal(res.list[0].sourceCat, 'Аниме');
  assert.equal(res.list[0].sourceTitle, 'Провожающая в последний путь Фрирен');
  assert.equal(res.list[0].sourceTitleEn, "Frieren: Beyond Journey's End");
});

test('FavChars Source Link: resolveFavCharacterSourceTarget matches by ID, legacy sourceTitle, or builds catalog fallback', () => {
  const collection = [
    {
      id: 'c1',
      title: 'Провожающая в последний путь Фрирен',
      titleEn: "Frieren: Beyond Journey's End",
      category: 'Аниме',
      aniId: 154587,
      mal: 52991
    },
    {
      id: 'c2',
      title: 'Берсерк',
      titleEn: 'Berserk',
      category: 'Манга',
      mal: 2
    }
  ];

  // 1. Direct match by sourceAniId
  const byId = KirokuEngine.resolveFavCharacterSourceTarget(
    { name: 'Фрирен', sourceAniId: 154587, sourceTitle: 'Фрирен' },
    collection
  );
  assert.ok(byId);
  assert.equal(byId.matchedInCollection, true);
  assert.equal(byId.item.id, 'c1');

  // 2. Legacy entry with only sourceTitle (no IDs) still finds collection item
  const byLegacyTitle = KirokuEngine.resolveFavCharacterSourceTarget(
    { name: 'Гатс', sourceTitle: 'Берсерк' },
    collection
  );
  assert.ok(byLegacyTitle);
  assert.equal(byLegacyTitle.matchedInCollection, true);
  assert.equal(byLegacyTitle.item.id, 'c2');

  // 3. Not in collection -> builds synthetic catalog item for openFullTitlePage
  const fallback = KirokuEngine.resolveFavCharacterSourceTarget(
    { name: 'Лелуш', sourceTitle: 'Код Гиас', sourceCat: 'Аниме', sourceAniId: 1575 },
    collection
  );
  assert.ok(fallback);
  assert.equal(fallback.matchedInCollection, false);
  assert.equal(fallback.item.title, 'Код Гиас');
  assert.equal(fallback.item.aniId, 1575);
  assert.equal(fallback.item.category, 'Аниме');

  // 4. Empty source -> returns null
  const empty = KirokuEngine.resolveFavCharacterSourceTarget({ name: 'Неизвестный' }, collection);
  assert.equal(empty, null);
});

test('Import Match Guard: short Russian title with stopword ("Так говорил" 2017) never auto-links to unrelated anime ("Озорная Такаги")', () => {
  const kpItem = {
    title: 'Так говорил',
    year: '2017',
    category: 'Аниме'
  };
  const candidates = [
    {
      title: 'Озорная Такаги',
      en: 'Teasing Master Takagi-san',
      romaji: 'Karakai Jouzu no Takagi-san',
      year: '2018',
      category: 'Аниме',
      format: 'TV',
      aniId: 99468,
      mal: 35860
    },
    {
      title: 'Так говорил',
      en: 'Some Other Short Title',
      year: '2017',
      category: 'Аниме',
      format: 'TV',
      aniId: 12345
    }
  ];
  // Even an exact Russian match on a 1-meaningful-word stopword title without orig should not auto-link blindly
  const res = KirokuEngine.scoreAndClassifyImportCatalogMatch(
    { title: 'Так говорил', category: 'Фильм' },
    [candidates[0]],
    { allowCrossFilmToTv: true }
  );
  assert.equal(res.confident, false);
  assert.equal(res.match, null);

  const resStopword = KirokuEngine.scoreAndClassifyImportCatalogMatch(
    { title: 'Так говорил', category: 'Аниме' },
    [candidates[1]],
    { allowCrossFilmToTv: false }
  );
  assert.equal(resStopword.confident, false);
});

test('Sorting & Duplicates: compareCollectionItems uses natural numeric order, ignores quotes/ё, and groups duplicates together', () => {
  const list = [
    { id: 1, title: '«Берсерк» 10', year: '2017', category: 'Аниме', rating: '9', updatedAt: 100 },
    { id: 2, title: 'Берсерк 2', year: '2016', category: 'Аниме', rating: '9', updatedAt: 200 },
    { id: 3, title: 'Берсерк 2', year: '2016', category: 'Манга', rating: '9', updatedAt: 50 },
    { id: 4, title: 'Ёж в тумане', year: '1975', category: 'Фильм', rating: '8', updatedAt: 300 },
    { id: 5, title: 'Еж в тумане', year: '1975', category: 'Фильм', rating: '8', updatedAt: 10 }
  ];
  const byTitle = [...list].sort((a, b) => KirokuEngine.compareCollectionItems(a, b, 'titleAsc'));
  assert.equal(byTitle[0].title, 'Берсерк 2');
  assert.equal(byTitle[1].title, 'Берсерк 2');
  assert.equal(byTitle[2].title, '«Берсерк» 10');
  assert.equal(byTitle[3].id, 4);
  assert.equal(byTitle[4].id, 5);
});

test('Duplicate Groups Sorting: clusterDuplicateItemGroups orders larger groups first and then alphabetically', () => {
  const items = [
    { id: 1, title: 'Наруто', category: 'Аниме', mal: 20 },
    { id: 2, title: 'Наруто', category: 'Аниме', mal: 20 },
    { id: 3, title: 'Атака титанов', category: 'Аниме', mal: 16498 },
    { id: 4, title: 'Атака титанов', category: 'Аниме', mal: 16498 },
    { id: 5, title: 'Атака титанов', category: 'Аниме', mal: 16498 }
  ];
  const groups = KirokuEngine.clusterDuplicateItemGroups(items, (a: any, b: any) => a.title === b.title);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].length, 3);
  assert.equal(groups[0][0].title, 'Атака титанов');
  assert.equal(groups[1].length, 2);
  assert.equal(groups[1][0].title, 'Наруто');
});

test('B1 VPN-free: createHostCircuitBreaker opens after threshold failures, backs off, and recovers on success or cooldown expiry', () => {
  const cb = KirokuEngine.createHostCircuitBreaker({
    failureThreshold: 2,
    baseCooldownMs: 60_000,
    maxCooldownMs: 240_000
  });
  const t0 = 1_000_000;
  assert.equal(cb.canTry('wsrv.nl', t0), true);

  const f1 = cb.recordFailure('wsrv.nl', { nowMs: t0 });
  assert.equal(f1.blocked, false);
  assert.equal(cb.canTry('wsrv.nl', t0 + 100), true);

  const f2 = cb.recordFailure('wsrv.nl', { nowMs: t0 + 500 });
  assert.equal(f2.blocked, true);
  assert.equal(cb.canTry('wsrv.nl', t0 + 1000), false);
  assert.equal(cb.canTry('wsrv.nl', t0 + 61_000), true);

  cb.recordSuccess('wsrv.nl');
  assert.equal(cb.getState('wsrv.nl', t0 + 61_000).failures, 0);
});

test('B1 VPN-free: buildProxyFallbackPosterUrl switches TMDB, Shikimori, and MangaDex posters away from wsrv.nl when blocked', () => {
  const tmdbRaw = 'https://image.tmdb.org/t/p/w342/abc.jpg';
  const shikiRaw = 'https://shikimori.one/system/animes/original/1.jpg';
  const mdRaw = 'https://uploads.mangadex.org/covers/id1/file.512.jpg';

  assert.ok(KirokuEngine.buildProxyFallbackPosterUrl(tmdbRaw, { wsrvBlocked: false }).startsWith('https://wsrv.nl/?url='));
  assert.equal(
    KirokuEngine.buildProxyFallbackPosterUrl(tmdbRaw, { wsrvBlocked: true }),
    'https://imagetmdb.com/t/p/w342/abc.jpg'
  );
  assert.equal(
    KirokuEngine.buildProxyFallbackPosterUrl(tmdbRaw, { preferredTmdbHost: 'imagetmdb.cub.red', wsrvBlocked: false }),
    'https://imagetmdb.cub.red/t/p/w342/abc.jpg'
  );
  assert.equal(
    KirokuEngine.buildProxyFallbackPosterUrl(shikiRaw, { wsrvBlocked: true }),
    'https://i0.wp.com/shikimori.one/system/animes/original/1.jpg'
  );
  assert.equal(
    KirokuEngine.buildProxyFallbackPosterUrl(mdRaw, { wsrvBlocked: true }),
    'https://i0.wp.com/uploads.mangadex.org/covers/id1/file.512.jpg'
  );
});

test('B1 VPN-free: createHostCircuitBreaker supports immediate block for blocked proxy pools', () => {
  const cb = KirokuEngine.createHostCircuitBreaker({ failureThreshold: 3, baseCooldownMs: 30_000 });
  const t0 = 5_000_000;
  const res = cb.recordFailure('animethemes_proxies', { nowMs: t0, immediate: true, cooldownMs: 120_000 });
  assert.equal(res.blocked, true);
  assert.equal(cb.canTry('animethemes_proxies', t0 + 60_000), false);
  assert.equal(cb.canTry('animethemes_proxies', t0 + 121_000), true);
});

test('C2 Cache Optimization: pruneRuCacheEntries drops description keys, oversized values, and caps entries & byte budget', () => {
  const raw: Record<string, any> = {
    d123: 'Длинное описание, которое не должно попадать в localStorage',
    '1': 'Короткое название 1',
    '2': 'Очень длинная строка '.repeat(30),
    '3': 'Короткое название 3',
    '4': 'Короткое название 4'
  };
  const pruned = KirokuEngine.pruneRuCacheEntries(raw, { maxEntries: 2, maxBytes: 200, maxValueLen: 150 });
  assert.equal(pruned.d123, undefined);
  assert.equal(pruned['2'], undefined);
  assert.equal(pruned['4'], 'Короткое название 4');
  assert.equal(pruned['3'], 'Короткое название 3');
  assert.equal(pruned['1'], undefined);
});

test('C2 Storage Quota Guard: compactLocalStorageQuotaGuard trims bloated ruCache and drops oversized safety backups', () => {
  const store = new Map<string, string>();
  const bigRu: Record<string, string> = {};
  for (let i = 0; i < 1200; i++) {
    bigRu['k' + i] = 'Аниме длинное название номер ' + i + ' ' + 'x'.repeat(80);
  }
  store.set('ruCache', JSON.stringify(bigRu));
  store.set('safety_uid1', 'x'.repeat(500 * 1024));
  store.set('uncertain_matches_uid1', '[]');

  const fakeStorage = {
    get length() { return store.size; },
    key(idx: number) { return [...store.keys()][idx] || null; },
    getItem(k: string) { return store.has(k) ? store.get(k) ?? null : null; },
    setItem(k: string, v: string) { store.set(k, String(v)); },
    removeItem(k: string) { store.delete(k); }
  };

  const res = KirokuEngine.compactLocalStorageQuotaGuard(fakeStorage);
  assert.equal(res.trimmedRuCache, true);
  assert.ok(res.freedKeys.includes('safety_uid1'));
  assert.ok(res.freedKeys.includes('uncertain_matches_uid1'));
  assert.ok((store.get('ruCache') || '').length <= 102 * 1024);
});

test('D1 Backup Reminder: evaluateBackupReminderState flags missing backup (>=10 items) and stale/grown collections', () => {
  const day = 24 * 60 * 60 * 1000;
  const now = 1_700_000_000_000;

  assert.equal(KirokuEngine.evaluateBackupReminderState({ itemCount: 4, lastBackupTs: 0, nowMs: now }).due, false);
  const noBk = KirokuEngine.evaluateBackupReminderState({ itemCount: 14, lastBackupTs: 0, nowMs: now });
  assert.equal(noBk.due, true);
  assert.equal(noBk.reason, 'no_backup_yet');

  const fresh = KirokuEngine.evaluateBackupReminderState({
    itemCount: 45,
    lastBackupTs: now - 5 * day,
    lastBackupCount: 40,
    nowMs: now
  });
  assert.equal(fresh.due, false);

  const stale = KirokuEngine.evaluateBackupReminderState({
    itemCount: 45,
    lastBackupTs: now - 32 * day,
    lastBackupCount: 40,
    nowMs: now
  });
  assert.equal(stale.due, true);
  assert.equal(stale.reason, 'stale_time');

  const grown = KirokuEngine.evaluateBackupReminderState({
    itemCount: 70,
    lastBackupTs: now - 3 * day,
    lastBackupCount: 40,
    nowMs: now
  });
  assert.equal(grown.due, true);
  assert.equal(grown.reason, 'many_new_items');
  assert.equal(grown.addedSinceBackup, 30);
});

test('D2 Progress Filters: matchesCollectionProgressFilter distinguishes in_progress and unfinished items accurately', () => {
  const watching = { id: 1, status: 'Смотрю/Читаю', eps: 24, watchedEps: 5 };
  const onHoldPartial = { id: 2, status: 'Отложено', eps: 12, watchedEps: 4 };
  const onHoldZero = { id: 3, status: 'Отложено', eps: 12, watchedEps: 0 };
  const completed = { id: 4, status: 'Просмотрено/Прочитано', eps: 12, watchedEps: 12 };
  const droppedPartial = { id: 5, status: 'Брошено', eps: 24, watchedEps: 3 };
  const planned = { id: 6, status: 'В планах', eps: 12, watchedEps: 0 };

  assert.equal(KirokuEngine.matchesCollectionProgressFilter(watching, 'in_progress'), true);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(onHoldPartial, 'in_progress'), true);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(onHoldZero, 'in_progress'), false);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(completed, 'in_progress'), false);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(droppedPartial, 'in_progress'), false);

  assert.equal(KirokuEngine.matchesCollectionProgressFilter(watching, 'unfinished'), true);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(onHoldPartial, 'unfinished'), true);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(onHoldZero, 'unfinished'), true);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(droppedPartial, 'unfinished'), true);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(completed, 'unfinished'), false);
  assert.equal(KirokuEngine.matchesCollectionProgressFilter(planned, 'unfinished'), false);
});

test('Active Filter Chips: collectCollectionActiveFilters includes progFilter (in_progress / unfinished)', () => {
  const resInProg = KirokuEngine.collectCollectionActiveFilters({ progFilter: 'in_progress' });
  assert.equal(resInProg.totalCount, 1);
  assert.equal(resInProg.filters[0].key, 'progFilter');
  assert.equal(resInProg.filters[0].label, '▶ В процессе');

  const resUnfin = KirokuEngine.collectCollectionActiveFilters({ progFilter: 'unfinished', ongOnly: true });
  assert.equal(resUnfin.totalCount, 2);
  assert.equal(resUnfin.showResetAll, true);
  assert.ok(resUnfin.filters.some((f: any) => f.key === 'progFilter' && f.label === '⏳ Недосмотрено'));
});

test('Deferred replaceAll import: collectReplacedItemDeleteIds queues removed old items and keeps retained IDs', () => {
  const prev = [
    { id: 101, _docId: 'uid1_101', title: 'Старый тайтл 1' },
    { id: 102, title: 'Сохранённый в бэкапе' },
    { id: 103, title: 'Старый тайтл 2' }
  ];
  const next = [
    { id: 102, title: 'Сохранённый в бэкапе' },
    { id: 200, title: 'Новый тайтл' }
  ];
  const delIds = KirokuEngine.collectReplacedItemDeleteIds(prev, next, 'uid1');
  assert.ok(delIds.includes('uid1_101'));
  assert.ok(delIds.includes('101'));
  assert.ok(delIds.includes('uid1_103'));
  assert.ok(delIds.includes('103'));
  assert.ok(!delIds.includes('102'));
  assert.ok(!delIds.includes('uid1_102'));
});

test('Duplicate Merge Status: pickHigherPriorityMergedStatus preserves completed/active progress over lower-priority statuses', () => {
  assert.equal(KirokuEngine.pickHigherPriorityMergedStatus('Отложено', 'Просмотрено/Прочитано'), 'Просмотрено/Прочитано');
  assert.equal(KirokuEngine.pickHigherPriorityMergedStatus('Брошено', 'Просмотрено/Прочитано'), 'Просмотрено/Прочитано');
  assert.equal(KirokuEngine.pickHigherPriorityMergedStatus('Смотрю/Читаю', 'Просмотрено/Прочитано'), 'Просмотрено/Прочитано');
  assert.equal(KirokuEngine.pickHigherPriorityMergedStatus('Отложено', 'Смотрю/Читаю'), 'Смотрю/Читаю');
  assert.equal(KirokuEngine.pickHigherPriorityMergedStatus('В планах', 'Брошено'), 'Брошено');
  assert.equal(KirokuEngine.pickHigherPriorityMergedStatus('Просмотрено/Прочитано', 'В планах'), 'Просмотрено/Прочитано');
});

