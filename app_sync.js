// Запись и согласование версий коллекции. Запуск приложения находится в app_cloud.js.

// Исходный список именно этой вкладки. Дату общей копии читаем заново
// внутри блокировки, иначе обе вкладки могут проверить её до первой записи.
let tabCollection = null;
let localTabChannel = null;
let localTabRefreshTimer = 0;

function stopTabCollection() {
  clearTimeout(localTabRefreshTimer);
  localTabChannel?.close();
  localTabChannel = null;
  tabCollection = null;
}

function startTabCollection(uid, list, localRead) {
  stopTabCollection();
  // В переполненном localStorage может не быть даже отметки времени.
  // Между вкладками передаём только сигнал. Данные берём из хранилища.
  if (uid === 'local_user' && typeof BroadcastChannel === 'function') {
    try {
      localTabChannel = new BroadcastChannel('kirokucho_local_collection');
      localTabChannel.onmessage = () => scheduleLocalTabRefresh();
    } catch (e) {}
  }
  tabCollection = { uid, rows: collectionById(list, true), stamp: Number(localRead?.updatedAt || 0), pending: 0 };
}

function readLocalCollectionMeta(uid) {
  try {
    return JSON.parse(localStorage.getItem('items_' + uid + '_meta') || 'null');
  } catch (e) { return null; }
}

// Варианты не входят в items, поэтому их нельзя случайно отправить в облако
// или найти через каталог. Пишем до замены списка, в том числе при выходе.
function readSyncReviews(uid) {
  const rows = JSON.parse(localStorage.getItem('syncReviews_' + uid) || '[]');
  if (!Array.isArray(rows)) throw new Error('Не удалось прочитать варианты карточек.');
  return rows;
}

function saveSyncReviews(uid, additions, resolved = null) {
  if (!additions.length && !resolved) return;
  if (user?.uid !== uid || !isCurrentStorageSession()) throw collectionConflict();
  const key = 'syncReviews_' + uid;
  try {
    const saved = new Map(readSyncReviews(uid).map(row => [JSON.stringify(row), row]));
    for (const row of additions) saved.set(JSON.stringify(row), row);
    if (resolved) saved.delete(JSON.stringify(resolved));
    if (saved.size) localStorage.setItem(key, JSON.stringify([...saved.values()]));
    else localStorage.removeItem(key);
  } catch (error) {
    toast('Не удалось сохранить варианты карточек. Скачай копию и освободи место перед повтором.', true);
    throw error;
  }
}

function mergeTabRows(uid, previous, local, stored) {
  const reviews = [];
  const result = KirokuEngine.mergeTabCollection(previous, local, stored, reviews);
  saveSyncReviews(uid, reviews);
  return result;
}

function applyOtherTabCollection(tab, stored, stamp) {
  const merged = mergeTabRows(tab.uid, tab.rows, items, stored);
  items = user.isLocal ? merged : KirokuEngine.filterUnpackedItemsByDeletes(
    merged, pendingTitleDeletes(tab.uid), window._recentlyDeletedIds, tab.uid);
  tab.stamp = stamp;
  tab.rows = collectionById(stored, true);
  if (user.isLocal) window.onLocalTabReconciled?.();
  invalidateDirtyItemsCache();
  setSync();
  refresh();
}

async function readOtherTabCollection(tab, current) {
  const uid = tab.uid;
  const idbMeta = await idbVault.get('items_' + uid + '_meta');
  if (!current()) return;
  const lsMeta = readLocalCollectionMeta(uid);
  const stamp = Math.max(Number(lsMeta?.updatedAt || 0), Number(idbMeta?.updatedAt || 0));
  if (stamp <= tab.stamp) return;
  const details = {};
  const stored = await loadLocalItemsAsync(uid, details);
  if (!current()) return;
  if (details.updatedAt < stamp) throw new Error('Нет подтверждения свежей копии.');
  const meta = stamp === Number(idbMeta?.updatedAt) ? idbMeta : lsMeta;
  if (stamp === details.updatedAt && meta?.count != null && stored.length !== meta.count) {
    throw new Error('Получена неполная копия вкладки.');
  }
  if (details.updatedAt > tab.stamp) applyOtherTabCollection(tab, stored, details.updatedAt);
}

function withCollectionLock(uid, task) {
  return navigator.locks?.request ? navigator.locks.request('saveCollection_' + uid, task) : task();
}

// Пока открыт редактор или предпросмотр импорта, их данные не подменяем.
// Следующая запись всё равно повторно сверится с хранилищем под блокировкой.
function scheduleLocalTabRefresh() {
  const tab = tabCollection;
  if (!user?.isLocal || !tab || tab.uid !== user.uid) return;
  clearTimeout(localTabRefreshTimer);
  localTabRefreshTimer = setTimeout(() => {
    const idle = () => tab === tabCollection && loaded && user?.isLocal && isCurrentStorageSession() &&
      document.visibilityState !== 'hidden' && !hasPendingLocalItemsSave() && !isAccountDeletionInProgress() &&
      !getOpenModalsInStackOrder().length && !importInProgress;
    if (!idle()) return;
    withCollectionLock(tab.uid, () => readOtherTabCollection(tab, idle)).catch(() => {
      if (idle()) toast('Не удалось получить все изменения другой вкладки. Обнови страницу.', true);
    });
  }, 100);
}

function hasQueuedLocalWrite() {
  return Boolean(tabCollection?.pending);
}

// При перезагрузке обработчик выхода иногда не успевает начать транзакцию.
// В памяти вкладки оставляем только показание счётчика и признаки исходной
// записи. Общую коллекцию и облако по-прежнему сохраняем в конце жеста.
const LOCAL_PROGRESS_PREFIX = 'localProgressDraft_';

function localProgressState(it) {
  return JSON.stringify([it.id, it.addedAt, it.bindingUpdatedAt, it.status, Number(it.rewatchCount || 0),
    Number(it.completedAt || 0), Number(it.lastCompletedAt || 0),
    Number(it.watchedEps || 0), Number(it.progressUpdatedAt || 0)]);
}

function startLocalProgressDraft(it) {
  if (!user?.isLocal || !isCurrentStorageSession()) return null;
  const key = LOCAL_PROGRESS_PREFIX + it.id;
  const epoch = readCacheEpoch('local_user');
  const from = localProgressState(it);
  let base;
  // Несколько нажатий подряд могут опередить первую запись. Признаём
  // исходную версию только из той же цепочки незаконченных нажатий.
  try {
    const previous = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (previous?.epoch === epoch && previous.value === it.watchedEps && hasQueuedLocalWrite()) {
      base = previous.base || previous.from;
    }
  } catch (e) {}
  return {
    key,
    save(value) {
      const raw = JSON.stringify({ epoch, from, base, value, at: Date.now() });
      try {
        sessionStorage.setItem(key, raw);
        this.raw = raw;
      } catch (e) {}
    }
  };
}

function forgetLocalProgress(draft) {
  if (!draft) return;
  // Пока завершалась запись, могло начаться следующее удержание.
  try {
    if (sessionStorage.getItem(draft.key) === draft.raw) sessionStorage.removeItem(draft.key);
  } catch (e) {}
}

function localProgressKeys() {
  try { return Object.keys(sessionStorage).filter(key => key.startsWith(LOCAL_PROGRESS_PREFIX)); }
  catch (e) { return []; }
}

function clearLocalProgressDrafts() {
  for (const key of localProgressKeys()) sessionStorage.removeItem(key);
}

function restoreLocalProgress(list) {
  const applied = [];
  for (const key of localProgressKeys()) {
    let raw, draft;
    try { raw = sessionStorage.getItem(key); draft = JSON.parse(raw); } catch (e) {}
    const row = list.find(it => LOCAL_PROGRESS_PREFIX + it.id === key);
    const state = row && localProgressState(row);
    if (row && draft?.epoch === readCacheEpoch('local_user') &&
        (state === draft.from || state === draft.base) && Number.isSafeInteger(draft.value) &&
        Number.isSafeInteger(draft.at) && !KirokuEngine.isProgressLocked(row) &&
        KirokuEngine.setWatchedEps(row, draft.value).changed) {
      row.progressUpdatedAt = draft.at;
      row.updatedAt = Math.max(Number(row.updatedAt || 0), draft.at);
      row.lastActionAt = Math.max(Number(row.lastActionAt || 0), draft.at);
      applied.push({ key, raw });
    } else {
      // Уже сохранено, удалено или изменено в другой вкладке.
      forgetLocalProgress({ key, raw });
    }
  }
  return applied;
}

// Навигация может прервать ожидание блокировки. Сразу ставим в IndexedDB
// отдельную запись только с правками этой вкладки, не заменяя общий список.
function stageLocalExit(tab) {
  // Пустая замена требует отдельного подтверждения в writeLocalCollection.
  if (!items.length) return;
  const prior = new Map(tab.rows);
  const rows = [];
  for (const it of items) {
    const id = String(it.id);
    if (prior.has(id) && KirokuEngine.tabSnapshotMatches(it, prior.get(id))) prior.delete(id);
    else rows.push(it);
  }
  if (!rows.length && !prior.size) return;
  const key = 'localExit_' + SESSION_WRITER_ID;
  idbVault.set(key, { epoch: readCacheEpoch(tab.uid), prior: [...prior], rows });
  tab.exit = { key };
}

async function restoreLocalExits(session, details) {
  const uid = 'local_user';
  const current = () => session === _cloudSessionToken && user?.isLocal && isCurrentStorageSession();
  return withCollectionLock(uid, async () => {
    let list = await loadLocalItemsAsync(uid, details);
    const keys = await idbVault.localExitKeys() || [];
    if (!current()) return list;
    const pending = await Promise.all(keys.map(key => idbVault.get(key)));
    if (!current()) return list;
    const consumed = [];
    for (const [i, change] of pending.entries()) {
      if (!change || change.epoch !== readCacheEpoch(uid) ||
          !Array.isArray(change.prior) || !Array.isArray(change.rows)) continue;
      list = mergeTabRows(uid, new Map(change.prior), change.rows, list);
      consumed.push(keys[i]);
    }
    const progress = restoreLocalProgress(list);
    if (consumed.length || progress.length) {
      items = list;
      if (await writeLocalCollection(false, false, details.updatedAt)) {
        if (current()) {
          details.updatedAt = _lastLocalItemsWrite;
          progress.forEach(forgetLocalProgress);
          if (consumed.length) await idbVault.del(consumed);
        }
      } else if (current()) {
        toast('Восстановлены правки вкладки. Не удалось сохранить список. Скачай копию.', true);
      }
    }
    return list;
  });
}

// В локальном режиме даже при выходе сверяем обе копии под блокировкой.
// При нехватке места метка в localStorage может отставать от IndexedDB.
function coordinateLocalSave(write, closing) {
  const tab = tabCollection;
  if (!tab || tab.uid !== user?.uid) return write();
  const uid = tab.uid;
  const current = () => tab === tabCollection && uid === user?.uid && loaded &&
    isCurrentStorageSession() && !isAccountDeletionInProgress();
  const persist = () => {
    if (!current()) return false;
    if (!user.isLocal) saveEditedFields(uid, items);
    const previous = tab.rows, oldStamp = tab.stamp;
    const task = write(tab.stamp);
    const stamp = _lastLocalItemsWrite;
    tab.rows = collectionById(items, true, previous);
    tab.stamp = stamp;
    return Promise.resolve(task).then(ok => {
      if (!ok && current() && tab.stamp === stamp) {
        tab.rows = previous;
        tab.stamp = oldStamp;
      }
      if (ok && current() && localTabChannel) {
        try { localTabChannel.postMessage(stamp); } catch (e) {}
      }
      return Boolean(ok);
    });
  };
  if (closing && user.isLocal && current()) stageLocalExit(tab);
  if (closing && !user.isLocal) {
    const meta = readLocalCollectionMeta(uid);
    if (meta?.updatedAt === tab.stamp || (!meta && !tab.stamp)) return persist();
    const stored = loadLocalItems(uid);
    if (meta?.updatedAt > tab.stamp && stored.length === meta.count && meta.full && current()) {
      applyOtherTabCollection(tab, stored, meta.updatedAt);
      return persist();
    }
  }
  const save = async () => {
    if (!current()) return false;
    await readOtherTabCollection(tab, current);
    const exit = tab.exit;
    const saved = await persist();
    if (saved && exit && tab.exit === exit && current()) {
      tab.exit = null;
      await idbVault.del(exit.key);
    }
    return saved;
  };
  tab.pending++;
  const task = withCollectionLock(uid, save);
  return task.catch(() => {
    if (current()) {
      _localItemsDirty = true;
      toast('Не удалось сверить изменения вкладок. Скачай копию до закрытия страницы.', true);
    }
    return false;
  }).finally(() => { tab.pending--; });
}

// Последняя фактически прочитанная коллекция. Уведомление только о профиле
// не подтверждает, что эта вкладка уже получила соответствующий список.
let collectionBasis = null;

function collectionById(list, forTab = false, previous = null) {
  return new Map(list.map(it => {
    const old = previous?.get(String(it.id));
    if (old && KirokuEngine.tabSnapshotMatches(it, old)) return [String(it.id), old];
    const row = KirokuEngine.snapshotItemFields(it);
    if (forTab && it._noteVariants?.length) row._noteVariants = [...it._noteVariants];
    return [String(it.id), row];
  }));
}

// Сохраняем короткие контрольные суммы только для списков из нескольких
// частей. Держать в памяти ещё и полный JSON коллекции не требуется.
async function collectionChunkHashes(chunks) {
  if (chunks.length < 2 || chunks.length >= 450 || !globalThis.crypto?.subtle) return null;
  try {
    const encoder = new TextEncoder();
    const hashes = [];
    for (const ch of chunks) {
      if (typeof ch.payloadJson !== 'string' || ch.chunkTotal !== chunks.length) return null;
      const hash = await crypto.subtle.digest('SHA-256', encoder.encode(ch.payloadJson));
      hashes[ch.chunkIdx] = Array.from(new Uint8Array(hash)).join('.');
    }
    return hashes;
  } catch (e) {
    // Старый браузер или недоступный Web Crypto. Отправим полные части.
    return null;
  }
}

function rememberCollectionBasis(uid, list, profile, hashes) {
  collectionBasis = { uid, version: KirokuEngine.collectionVersion(profile), rows: collectionById(list), hashes };
}

function restoreEditedFields(uid, list) {
  const rows = new Map();
  for (const it of list) {
    if (it.dirty && !it._syncBase) continue;
    const base = KirokuEngine.snapshotItemFields(it);
    if (it.dirty) Object.assign(base, it._syncBase);
    rows.set(String(it.id), base);
  }
  collectionBasis = { uid, rows, version: null };
}

function saveEditedFields(uid, list) {
  if (collectionBasis?.uid !== uid) return;
  for (const it of list) {
    if (!it.dirty) {
      delete it._syncBase;
      continue;
    }
    const before = collectionBasis.rows.get(String(it.id));
    if (before) it._syncBase = KirokuEngine.itemSyncBasePatch(it, before);
  }
}

function mergeWithCloudRows(uid, cloud, local, version, hashes) {
  const previous = collectionBasis?.uid === uid ? collectionBasis.rows : new Map();
  const remote = KirokuEngine.filterUnpackedItemsByDeletes(cloud, pendingTitleDeletes(uid), window._recentlyDeletedIds, uid);
  // Отсутствие ID доказывает удаление только в полной версии коллекции.
  const verified = version.colStorageV2 && version.colCount === cloud.length &&
    (cloud.length > 0 || version.colClearedRev >= version.colRev && version.colClearedRev > 0);
  const merged = KirokuEngine.mergeCloudListWithDirtyLocal(remote, local, previous, verified);
  if (verified && remote.length < cloud.length) {
    // Обратный порядок отправки. Пока это устройство было без сети,
    // второе успело изменить запись, которую здесь уже удалили.
    const kept = new Set(remote);
    for (const it of cloud) {
      if (kept.has(it)) continue;
      const base = previous.get(String(it.id));
      if (base ? KirokuEngine.changedItemFields(it, base).length : changedSincePendingDelete(uid, it)) {
        merged.reviews.push({ reason: 'deleted', item: KirokuEngine.snapshotItemFields(it) });
      }
    }
  }
  saveSyncReviews(uid, merged.reviews);
  rememberCollectionBasis(uid, cloud, version, hashes);
  return merged;
}

function unconfirmedSnapshot(snap) {
  return snap?.metadata?.fromCache !== false || snap.metadata.hasPendingWrites;
}

function collectionConflict() {
  return Object.assign(new Error('Версия коллекции изменилась. Нужна повторная сверка.'), { code: 'collection-conflict' });
}

function requireCollectionProfile(snap, uid) {
  if (unconfirmedSnapshot(snap)) throw Object.assign(new Error('Нужен ответ сервера.'), { code: 'unavailable' });
  if (!snap.exists()) return null;
  const data = snap.data();
  if (!data || (Object.hasOwn(data, 'userId') && data.userId !== uid)) {
    throw Object.assign(new Error('Не удалось проверить владельца коллекции.'), { code: 'permission-denied' });
  }
  return data;
}

// Даже два устройства с одинаковым временем должны писать в разные черновики.
// Формат r<цифры>_ совместим со старыми версиями клиента и правилами Firebase.
function newChunkPrefix(uid, revision) {
  const nonce = new Uint32Array(2);
  if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(nonce);
  else for (let i = 0; i < nonce.length; i++) nonce[i] = Math.random() * 4294967296;
  return 'prof_col_' + uid + '_r' + revision +
    Array.from(nonce, n => String(n).padStart(10, '0')).join('') + '_';
}

// Проверка до записи и при переключении версии. Добавление без замены работает и без сети.
async function prepareCloudImportReplace(uid, target, opts) {
  const session = _cloudSessionToken;
  const revision = Number(opts.expectedRevision ?? getCloudSyncMeta(uid).colRev);
  const count = Number(opts.expectedCount ?? items.length);
  const canContinue = () => user?.uid === uid && auth?.currentUser?.uid === uid && !user.isLocal &&
    session === _cloudSessionToken && loaded && !isAccountDeletionInProgress() &&
    isInitialCloudSyncDone(uid) && !isInitialCloudSyncBlocked(uid) && !isCloudWriteBlocked() &&
    !getUnsyncedPendingCounts().total && items.length === count && Number(prof.colRev) === revision &&
    Number(getCloudSyncMeta(uid).colRev) === revision && (!opts.sameCollection || opts.sameCollection());
  if (!target.length || !canContinue() || typeof runTransaction !== 'function') throw KirokuEngine.cloudImportConflict();
  const owned = await withCloudTimeout(getDocsFromServer(query(collection(db, 'items'), where('userId', '==', uid))));
  if (!canContinue() || unconfirmedSnapshot(owned) || owned.docs.some(unconfirmedSnapshot)) throw KirokuEngine.cloudImportConflict();
  const plan = KirokuEngine.planCloudImportReplace({
    uid, revision, count, profile: prof, items, isTitleDoc, documents: owned.docs.map(d => ({ id: d.id, data: d.data() }))
  });
  const switchProfile = update => runTransaction(db, async tx => {
    const ref = doc(db, 'items', 'prof_' + uid);
    const snap = await tx.get(ref);
    if (!canContinue() || unconfirmedSnapshot(snap) || !plan.matchesProfile(snap.data())) throw KirokuEngine.cloudImportConflict();
    tx.set(ref, update, { merge: true });
  });
  const attempt = SESSION_WRITER_ID + '_' + Date.now();
  return { canContinue, obsoleteIds: plan.obsoleteIds, switchProfile, attempt };
}

function captureChunkWriter(uid, opts) {
  const current = captureCloudOwner(uid);
  return () => {
    if (current()) return true;
    if (opts.transactionalChunkReplace && opts.throwOnError) throw KirokuEngine.cloudImportConflict();
    return false;
  };
}

async function saveCollectionChunksToCloud(uid, listToPack, opts = {}) {
  const useLive = listToPack === items && !opts.transactionalChunkReplace;
  const current = captureChunkWriter(uid, opts);
  const prevCommit = _chunkCommitInFlight || Promise.resolve();
  const curCommit = prevCommit.catch(() => {}).then(() => current() && _saveCollectionChunksToCloudImpl(uid, useLive ? items : listToPack, opts));
  _chunkCommitInFlight = curCommit;
  try {
    return await curCommit;
  } finally {
    if (_chunkCommitInFlight === curCommit) _chunkCommitInFlight = null;
  }
}

// Проверка владельца и указателя проходит в той же транзакции, что и запись.
// Повтор транзакции средствами SDK снова проверяет её исходную версию.
async function commitCloudVersion(uid, expected, update, changes, current) {
  const ref = doc(db, 'items', 'prof_' + uid);
  await runTransaction(db, async tx => {
    const remote = requireCollectionProfile(await tx.get(ref), uid);
    if (!current() || isCloudWriteBlocked()) throw collectionConflict();
    if (!KirokuEngine.sameCollectionVersion(remote, expected)) throw collectionConflict();
    for (const { id, data, revisionOnly } of changes) {
      const part = doc(db, 'items', id);
      if (revisionOnly) tx.update(part, data);
      else tx.set(part, data);
    }
    tx.set(ref, update, { merge: true });
  }, { maxAttempts: 3 });
}

function canRetryDeleteRead(error, current) {
  return ['unavailable', 'deadline-exceeded'].includes(error?.code) && current() && !isCloudWriteBlocked();
}

async function readOwnerDocsForDeletion(uid, current) {
  if (!current() || isCloudWriteBlocked()) throw collectionConflict();
  const owned = query(collection(db, 'items'), where('userId', '==', uid));
  let result;
  try {
    result = await withCloudTimeout(getDocsFromServer(owned), 8000);
  } catch (error) {
    if (!canRetryDeleteRead(error, current)) throw error;
    result = await readDocsViaRestQuery(uid, CLOUD_REST_TIMEOUT_MS, '', { forDeletion: true });
    if (!result) throw error;
  }
  if (!current() || isCloudWriteBlocked() || unconfirmedSnapshot(result)) throw collectionConflict();
  const byId = new Map();
  for (const snap of result.docs) {
    const data = snap.data();
    if (unconfirmedSnapshot(snap) || data?.userId !== uid || byId.has(snap.id)) throw collectionConflict();
    byId.set(snap.id, data);
  }
  return byId;
}

// Правила с resource.data.userId запрещают даже get несуществующего документа.
// Для уже опубликованного списка сверяем профиль и все его активные части
// из одной серверной выборки владельца. Отказ сам по себе ничего не подтверждает.
function verifiedCleanupRows(uid, owned, published) {
  const profile = owned.get('prof_' + uid);
  if (!profile?.colStorageV2 || !KirokuEngine.sameCollectionVersion(profile, published)) throw collectionConflict();
  const version = KirokuEngine.collectionVersion(profile);
  const { colChunkCount: count, colChunkPrefix } = version;
  if (!Number.isInteger(count) || count < 0 || count > 500 || version.colCount == null ||
      (!count && !version.colClearedRev)) throw collectionConflict();
  const ids = KirokuEngine.resolveActiveChunkDocIds({ uid, chunkCount: count, colChunkPrefix });
  const chunks = ids.map((id, idx) => {
    const data = owned.get(id);
    if (!data?.isColChunk || data.chunkIdx !== idx || data.chunkTotal !== count) throw collectionConflict();
    return data;
  });
  if (!KirokuEngine.validateLoadedChunks(chunks, count).valid) throw collectionConflict();
  return unpackVerifiedCollection(chunks, version);
}

// При недоступности канала SDK проверяем документ отдельным запросом с
// авторизацией текущего пользователя. Обычный HTTP 404 (например, от прокси)
// не доказывает отсутствие документа. Нужен ответ Firestore с точным путём.
async function isQueuedTitleAbsent(id, current) {
  try {
    const snap = await withCloudTimeout(getDocFromServer(doc(db, 'items', id)), 8000);
    if (unconfirmedSnapshot(snap) || snap.id !== id) throw collectionConflict();
    return !snap.exists();
  } catch (error) {
    if (!canRetryDeleteRead(error, current)) throw error;
    const root = 'projects/' + firebaseConfig.projectId + '/databases/(default)/documents';
    const name = root + '/items/' + id;
    const response = await _firestoreRestFetch('https://firestore.googleapis.com/v1/' + root + ':batchGet',
      'POST', JSON.stringify({ documents: [name] }), CLOUD_REST_TIMEOUT_MS, '', { 'Content-Type': 'application/json' });
    if (!current() || isCloudWriteBlocked()) throw collectionConflict();
    if (response?.status === 403) throw Object.assign(new Error('Нет доступа к записи.'), { code: 'permission-denied' });
    if (response?.status === 429) throw Object.assign(new Error('Исчерпана квота Firestore.'), { code: 'resource-exhausted' });
    const data = response?.data;
    if (!response?.ok || !Array.isArray(data) || data.length !== 1 || !data[0]?.readTime || data[0].error) throw error;
    if (data[0].missing === name && !data[0].found) return true;
    if (data[0].found?.name === name && !data[0].missing) return false;
    throw error;
  }
}

// В обоих форматах хранения в очереди может оказаться вычисленный ID
// тайтла, у которого никогда не было отдельного документа в Firestore.
async function removeVerifiedDocuments(uid, ids, current, opts = {}) {
  const chunked = !opts.legacyTitles;
  const remaining = new Set(ids);
  // Для старых ID без префикса прямой запрос отсутствующего документа
  // запрещён. Один раз сверяем очередь с документами текущего владельца.
  const legacy = ids.filter(id => !KirokuEngine.isLegacyOwnerDocId(uid, id));
  let owned = legacy.length ? await readOwnerDocsForDeletion(uid, current) : null;
  let verifiedRows;
  const absent = new Set(legacy.filter(id => !owned.has(id)));
  while (remaining.size) {
    if (!current() || isCloudWriteBlocked()) throw collectionConflict();
    const group = [...remaining].slice(0, 6);
    if (group.some(id => !/^[a-zA-Z0-9_.:\-]{1,200}$/.test(id) ||
        (id.startsWith('prof_') && (!chunked || !KirokuEngine.parseChunkDocIdMeta(id, uid).isChunkDoc)))) {
      throw collectionConflict();
    }

    // Правила запрещают delete отсутствующего документа. Проверяем такие
    // ID на сервере до транзакции. Отказ в чтении не означает отсутствие.
    const denied = new Map();
    await Promise.all(group.map(async id => {
      if (id.startsWith('prof_') || !KirokuEngine.isLegacyOwnerDocId(uid, id)) return;
      try {
        if (await isQueuedTitleAbsent(id, current)) absent.add(id);
      } catch (error) {
        if (error?.code !== 'permission-denied' || !chunked || !opts.acknowledge || !opts.published?.colChunkRev) throw error;
        denied.set(id, error);
      }
    }));
    if (denied.size) {
      owned ??= await readOwnerDocsForDeletion(uid, current);
      verifiedRows ??= verifiedCleanupRows(uid, owned, opts.published);
      const safe = KirokuEngine.filterPendingDeletesAgainstActiveItems([...denied.keys()], verifiedRows, uid);
      if (safe.length !== denied.size) throw collectionConflict();
      for (const [id, error] of denied) {
        if (owned.has(id)) throw error;
        absent.add(id);
      }
    }
    if (!current() || isCloudWriteBlocked()) throw collectionConflict();
    const candidates = group.filter(id => !absent.has(id));
    // В старом формате проверяем даже пустую группу. Другое устройство
    // могло уже перенести тайтлы в части коллекции.
    if (candidates.length || !chunked) await runTransaction(db, async tx => {
      const header = requireCollectionProfile(await tx.get(doc(db, 'items', 'prof_' + uid)), uid);
      if (!current() || Boolean(header?.colStorageV2) !== chunked) throw collectionConflict();
      const active = new Set(KirokuEngine.resolveActiveChunkDocIds({
        uid, chunkCount: header?.colChunkCount, colChunkPrefix: header?.colChunkPrefix
      }));
      const targets = candidates.filter(id => !active.has(id));
      const refs = targets.map(id => doc(db, 'items', id));
      const snaps = await Promise.all(refs.map(ref => tx.get(ref)));
      if (!current() || isCloudWriteBlocked()) throw collectionConflict();
      // Повторно проверяем локальный список после ожидания сервера.
      const removable = chunked ? null : new Set(KirokuEngine.filterPendingDeletesAgainstActiveItems(targets, items, uid));
      snaps.forEach((snap, i) => {
        if (unconfirmedSnapshot(snap)) throw collectionConflict();
        if (!snap.exists()) return;
        const data = snap.data();
        if (Object.hasOwn(data, 'userId') ? data.userId !== uid : !KirokuEngine.isLegacyOwnerDocId(uid, snap.id)) {
          throw collectionConflict();
        }
        if (opts.attempt && data.importAttempt !== opts.attempt) return;
        if (!snap.id.startsWith('prof_')) {
          if (!isTitleDoc(data)) throw collectionConflict();
          if (chunked && !KirokuEngine.sameCollectionVersion(header, opts.published)) throw collectionConflict();
          if (removable && !removable.has(snap.id)) return;
        }
        tx.delete(refs[i]);
      });
    }, { maxAttempts: 2 });
    if (!current()) throw collectionConflict();
    if (opts.acknowledge) removePendingDeletes(group, uid, { cleanupOnly: chunked });
    group.forEach(id => remaining.delete(id));
  }
}

async function refreshBeforeRetry(uid, current) {
  if (!current() || isCloudWriteBlocked()) throw collectionConflict();
  const header = requireCollectionProfile(await withCloudTimeout(getDocFromServer(doc(db, 'items', 'prof_' + uid))), uid);
  if (!current() || !header?.colStorageV2) throw collectionConflict();
  const version = KirokuEngine.collectionVersion(header);
  if (!version.colChunkCount && (version.colCount !== 0 || !version.colClearedRev)) throw collectionConflict();
  const details = {};
  const rows = await loadCollectionChunksFromCloud(uid, version.colChunkCount, true, {
    chunkPrefix: version.colChunkPrefix, version, details
  });
  if (!current() || !rows || Number(collectionBasis?.version?.colRev || 0) > version.colRev) throw collectionConflict();
  const merged = mergeWithCloudRows(uid, rows, items, version, details.hashes);
  items = KirokuEngine.preserveLocalUploadedPostersOnCloudMerge(merged.items.map(fix), items);
  applyServerProfileDocToLocal(uid, header, false);
  setCloudSyncMeta({
    colRev: version.colRev, colCount: version.colCount,
    ackClearedRev: Math.max(version.colClearedRev, Number(getCloudSyncMeta(uid).ackClearedRev || 0))
  }, uid);
  flushLocalItemsNow(!items.length && (version.colCount === 0 || isExplicitEmptyDeletePending(uid)));
  refresh();
}

// Не заменяем рабочую ссылку пустой строкой, если файл не поместился в
// Firestore, а Storage отказал. Такие изображения остаются в очереди.
function collectionForUpload(list, base) {
  const waiting = new Set();
  const rows = list.map(it => {
    const images = KirokuEngine.pendingImageFields(it);
    if (!images.length && !it._noteVariants?.length) return it;
    const id = String(it.id);
    waiting.add(id);
    const was = base.get(id);
    const copy = { ...it };
    for (const field of images) copy[field] = was?.[field] || '';
    if (images.includes('poster') && Array.isArray(copy.posterFallbacks)) {
      copy.posterFallbacks = copy.posterFallbacks.filter(url => url !== it.poster);
    }
    if (it._noteVariants?.length) copy.myNote = was?.myNote || '';
    return copy;
  });
  return { rows, waiting };
}

async function buildCollectionWrite(uid, expected, snapshot, replacement, extra, explicitEmptyAllowed) {
  const { rows, waiting } = collectionForUpload(snapshot, collectionBasis?.rows || new Map());
  if (waiting.size && replacement) throw KirokuEngine.cloudImportConflict();
  // Если остались только варианты заметок или недоступные файлы, повторное
  // сохранение тех же данных тратит квоту и будит остальные устройства.
  if (waiting.size && expected.colStorageV2 && !extra && !getPendingDeletes(uid).length &&
      rows.length === collectionBasis.rows.size && rows.every(it => {
        const base = collectionBasis.rows.get(String(it.id));
        return base && !KirokuEngine.changedItemFields(it, base).length;
      })) return { waiting, unchanged: true };
  const chunks = KirokuEngine.packCollectionChunks(rows);
  if (chunks.length > 500 || chunks.some(ch => KirokuEngine.utf8ByteLength(ch.payloadJson) > 950000) ||
      chunks.reduce((n, ch) => n + ch.count, 0) !== rows.length) {
    throw Object.assign(new Error('Не удалось упаковать коллекцию без потери данных.'), { code: 'invalid-argument' });
  }
  const { colRev, colClearedRev } = KirokuEngine.computeCollectionWriteRevState({
    nowMs: Date.now(), currentColRev: expected.colRev, currentClearedRev: expected.colClearedRev,
    localAckClearedRev: getCloudSyncMeta(uid).ackClearedRev, itemCount: rows.length,
    explicitEmptyAllowed, knownCloudCount: expected.colCount
  });
  const updates = {
    ...KirokuEngine.profileWithoutCollectionFields(extra),
    kind: 'profile', isProfile: true, userId: uid, colStorageV2: true,
    colChunkCount: chunks.length, colChunkRev: colRev, colChunkWriter: SESSION_WRITER_ID,
    colRev, colCount: rows.length, ...(colClearedRev > 0 ? { colClearedRev } : {}), schemaMigratedV4: true
  };
  const before = collectionBasis?.hashes;
  const hashes = await collectionChunkHashes(chunks);
  const partial = !replacement && expected.colStorageV2 && expected.colChunkRev > 0 &&
    expected.colChunkCount === chunks.length && before && hashes;
  // У старых клиентов все части должны иметь один chunkRev. Для неизменных
  // частей обновляем только этот номер в общей транзакции. Новый черновик
  // всегда содержит полные данные, так как его документы ещё не существуют.
  const compact = partial ? chunks.map(ch => before[ch.chunkIdx] === hashes[ch.chunkIdx]
    ? { chunkIdx: ch.chunkIdx, revisionOnly: true } : ch) : chunks;
  const staged = Boolean(replacement) || compact.filter(ch => !ch.revisionOnly).length > 8 ||
    !KirokuEngine.canCombineChunksAndProfileInSingleBatch(
      [compact], 0, KirokuEngine.utf8ByteLength(JSON.stringify(updates)) + 512);
  const batches = staged ? KirokuEngine.splitChunksIntoBatches(chunks, 8, 5500000) : [compact];
  const prefix = staged ? newChunkPrefix(uid, colRev) : expected.colChunkPrefix;
  updates.colChunkPrefix = chunks.length ? prefix : '';
  const active = new Set();
  const attempt = replacement?.attempt || (SESSION_WRITER_ID + '_' + colRev);
  const changes = batches.map(batch => batch.map(ch => {
    const id = KirokuEngine.buildChunkDocId(uid, ch.chunkIdx, prefix);
    active.add(id);
    if (ch.revisionOnly) return { id, data: { chunkRev: colRev }, revisionOnly: true };
    const data = {
      kind: 'profile', isProfile: true, isColChunk: true, userId: uid,
      ...(staged ? { importAttempt: attempt } : {}), chunkRev: colRev, ...ch
    };
    return { id, data };
  }));
  const obsolete = replacement?.obsoleteIds || KirokuEngine.resolveActiveChunkDocIds({
    uid, chunkCount: expected.colChunkCount, colChunkPrefix: expected.colChunkPrefix
  }).filter(id => !active.has(id));
  return { staged, updates, changes, rows, hashes, active, obsolete, attempt, waiting };
}

async function publishCollection(uid, expected, plan, replacement, current) {
  let switching = false;
  const { staged, updates, changes, active, attempt } = plan;
  // Не завершаем переключение по клиентскому таймеру. Поздний ответ мог
  // означать успешную запись, поэтому после ошибки проверяем реальный указатель.
  pend++;
  setSync();
  const slow = setTimeout(() => {
    if (current()) toast('Уточняю результат записи в облако. Не закрывай вкладку.');
  }, 12000);
  try {
    if (staged) {
      for (const group of changes) {
        if (!current() || isCloudWriteBlocked()) throw collectionConflict();
        const batch = writeBatch(db);
        for (const { id, data } of group) batch.set(doc(db, 'items', id), data);
        await track(batch.commit());
      }
    }
    if (!current() || isCloudWriteBlocked()) throw collectionConflict();
    switching = true;
    if (replacement) await replacement.switchProfile(updates);
    else await commitCloudVersion(uid, expected, updates, staged ? [] : (changes[0] || []), current);
  } catch (error) {
    if (!current()) throw error;
    if (switching && isNetworkError(error)) {
      try {
        const response = await withCloudTimeout(getDocFromServer(doc(db, 'items', 'prof_' + uid)));
        const profile = requireCollectionProfile(response, uid);
        if (current() && KirokuEngine.sameCollectionVersion(profile, updates)) return;
        // Пока указатель старый, задержанная транзакция всё ещё может пройти.
        // Не удаляем нужные ей части даже при успешном чтении этого указателя.
        if (staged && KirokuEngine.sameCollectionVersion(profile, expected)) throw error;
      } catch (readError) {
        // Без подтверждения не трогаем подготовленные части. Повтор начнётся со сверки.
        if (current()) toast('Ответ облака не получен. Перед повтором сверь коллекцию с облаком.', true);
        throw error;
      }
    }
    if (staged && current()) {
      await removeVerifiedDocuments(uid, [...active], current, { attempt }).catch(() => {});
    }
    throw error;
  } finally {
    clearTimeout(slow);
    pend = Math.max(0, pend - 1);
    setSync();
  }
}

async function finishCollectionWrite(uid, plan, snapshot, pending, extra, current, replacement) {
  const { updates, rows, waiting } = plan;
  const committed = new Map(snapshot.map(it => [String(it.id), it]));
  const version = KirokuEngine.collectionVersion(updates);
  Object.assign(prof, version, { schemaMigratedV4: true });
  rememberCollectionBasis(uid, rows, version, plan.hashes);
  setCloudSyncMeta({
    colRev: version.colRev, colCount: rows.length, colClearedRev: version.colClearedRev,
    ackClearedRev: Math.max(Number(getCloudSyncMeta(uid).ackClearedRev || 0), version.colClearedRev),
    lastFullSyncAt: Date.now(), schemaMigratedV4: true
  }, uid);
  if (!items.length && !rows.length || rows.length && items.length) setExplicitEmptyDeletePending(uid, false);
  if (extra && JSON.stringify(extra) === JSON.stringify(buildCleanProfPayloadForCloud(uid, false))) {
    try { localStorage.removeItem('profDirty_' + uid); } catch (e) {}
    _lastSavedProfJson = JSON.stringify({ ...extra, lastVisit: 0, colRev: 0, colCount: 0, colClearedRev: 0 });
  }
  let changedAgain = false;
  if (!replacement) {
    for (const it of items) {
      const key = String(it.id);
      const saved = committed.get(key);
      if (!saved || !KirokuEngine.shouldClearDirtyAfterCommit(it.updatedAt, saved.updatedAt) ||
          KirokuEngine.changedItemFields(it, saved).length) {
        it.dirty = true;
        changedAgain = true;
      } else if (waiting.has(key)) {
        it.dirty = true;
      } else {
        delete it.dirty;
        delete it._syncBase;
      }
    }
    saveEditedFields(uid, items);
    invalidateDirtyItemsCache();
    flushLocalItemsNow(!items.length && !rows.length);
  }
  profSaveLocal(true);
  return finishCollectionCleanup(uid, plan, pending, current, replacement, changedAgain);
}

async function finishCollectionCleanup(uid, plan, pending, current, replacement = null, changedAgain = false) {
  const { updates, rows, waiting, obsolete } = plan;
  // Смена версии подтверждает удаление из списка, но старые одиночные
  // документы и предыдущие части могут по-прежнему существовать.
  const stillPending = new Set(getPendingDeletes(uid));
  const taken = pending.filter(id => stillPending.has(id));
  const allowedPending = new Set(KirokuEngine.filterPendingDeletesAgainstActiveItems(taken, rows, uid));
  const cleanup = [...new Set([...obsolete, ...allowedPending])];
  const ignored = taken.filter(id => !allowedPending.has(id));
  if (ignored.length) removePendingDeletes(ignored, uid);
  if (cleanup.length) {
    if (!plan.cleanupOnly) {
      const remember = replacement ? KirokuEngine.filterPendingDeletesAgainstActiveItems(cleanup, rows, uid) : cleanup;
      if (remember.length) addPendingDeletes(remember, uid, true);
    }
    try {
      await removeVerifiedDocuments(uid, cleanup, current, { published: updates, acknowledge: true });
    } catch (e) {
      if (!current()) return false;
      handleCloudError(e, true);
    }
  }
  if (!current()) return false;
  const pendingNow = getPendingDeletes(uid);
  const dirty = changedAgain || waiting.size > 0 || pendingNow.length > 0 ||
    (!replacement && (items.length !== rows.length || items.some(it => it.dirty)));
  try {
    if (dirty) localStorage.setItem('colChunksDirty_' + uid, '1');
    else localStorage.removeItem('colChunksDirty_' + uid);
  } catch (e) {}
  if (!dirty) {
    recordLastCloudSyncTimestamp(uid);
    resetPendingQueueAutoRetry();
  } else if (!isCloudWriteBlocked()) {
    if (changedAgain && !waiting.size) scheduleChunkCloudSync(false);
    else if (pendingNow.length || waiting.size) schedulePendingQueueAutoRetry(uid);
  }
  setSync();
  // После подтверждённой полной замены её результат уже действителен,
  // даже если фоновая очистка старых частей потребует повтора.
  return Boolean(replacement) || !dirty;
}

// Повторяем только очистку, если список уже подтверждён сервером. Любая
// новая команда удаления, смена состава или правка требует обычной записи.
function canRetryCleanupOnly(uid, expected, snapshot) {
  if (!expected.colStorageV2 || !KirokuEngine.sameCollectionVersion(prof, expected) ||
      pendingTitleDeletes(uid).length || items.some(it => it.dirty) ||
      snapshot.length !== expected.colCount || snapshot.length !== collectionBasis.rows.size) return false;
  const ids = collectionBasis.rows.keys();
  return snapshot.every(it => {
    const id = String(it.id);
    if (ids.next().value !== id || it._noteVariants?.length || KirokuEngine.pendingImageFields(it).length) return false;
    const base = collectionBasis.rows.get(id);
    return it.updatedAt === base.updatedAt && !KirokuEngine.changedItemFields(it, base).length;
  });
}

async function _saveCollectionChunksToCloudImpl(uid, listToPack, opts = {}) {
  invalidateDirtyItemsCache();
  const current = captureChunkWriter(uid, opts);
  if (!current() || !isChunkStorageEnabled()) return false;
  const replacement = opts.transactionalChunkReplace ? await prepareCloudImportReplace(uid, listToPack, opts) : null;
  let source = listToPack;
  let tokenRefreshed = false;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (!current()) return false;
    const expected = collectionBasis?.uid === uid ? collectionBasis.version : null;
    const explicitEmptyAllowed = Boolean(isExplicitEmptyDeletePending(uid) || opts.explicitEmptyAllowed);
    const guard = KirokuEngine.canWriteCollectionChunksToCloud({
      initialCloudSyncDone: isInitialCloudSyncDone(uid),
      initialCloudSyncBlocked: isInitialCloudSyncBlocked(uid),
      localCount: source.length,
      knownCloudCount: expected?.colCount ?? prof.colCount ?? getCloudSyncMeta(uid).colCount,
      explicitEmptyAllowed
    });
    if (!guard.allowed || isCloudWriteBlocked() || !expected) {
      if (replacement) throw KirokuEngine.cloudImportConflict();
      try { localStorage.setItem('colChunksDirty_' + uid, '1'); } catch (e) {}
      setSync();
      if (opts.throwOnError) throw Object.assign(new Error('Запись отложена до сверки с облаком.'), { code: 'initial-sync-pending' });
      return false;
    }
    try {
      const pending = getPendingDeletes(uid);
      // Вложенные оценки и подборки пользователь может менять, пока
      // запрос выполняется. Их значения на момент отправки фиксируем отдельно.
      const snapshot = source.map(it => ({
        ...KirokuEngine.snapshotItemFields(it),
        _docId: it._docId,
        _noteVariants: it._noteVariants?.slice()
      }));
      await offloadCollectionBase64MediaToStorage(uid, snapshot, { liveItems: replacement ? source : items });
      if (!current()) return false;
      if (replacement && !replacement.canContinue()) throw KirokuEngine.cloudImportConflict();
      if (!replacement && (expected !== collectionBasis?.version || isCloudWriteBlocked())) throw collectionConflict();
      let extra = opts.extraProfPayload || null;
      if (!extra && !replacement) {
        try {
          if (localStorage.getItem('profDirty_' + uid) === '1') extra = buildCleanProfPayloadForCloud(uid, false);
        } catch (e) {}
      }
      if (!replacement && !extra && pending.length && source === items && canRetryCleanupOnly(uid, expected, snapshot)) {
        return await finishCollectionCleanup(uid, {
          cleanupOnly: true, updates: expected, rows: snapshot, waiting: new Set(), obsolete: []
        }, pending, current);
      }
      const plan = await buildCollectionWrite(uid, expected, snapshot, replacement, extra, explicitEmptyAllowed);
      if (!current()) return false;
      if (!replacement && expected !== collectionBasis?.version) throw collectionConflict();
      if (plan.unchanged) {
        for (const it of items) {
          if (plan.waiting.has(String(it.id))) it.dirty = true;
        }
        invalidateDirtyItemsCache();
        await flushLocalItemsNow();
        if (current()) {
          setSync();
          if (getUnsyncedPendingCounts().pendingImages) schedulePendingQueueAutoRetry(uid);
        }
        return false;
      }
      await publishCollection(uid, expected, plan, replacement, current);
      if (!current()) return false;
      return await finishCollectionWrite(uid, plan, snapshot, pending, extra, current, replacement);
    } catch (err) {
      if (replacement) throw err;
      if (!current()) return false;
      const conflict = err?.code === 'collection-conflict' || err?.code === 'aborted';
      if (conflict && attempt < 3 && !isCloudWriteBlocked()) {
        try {
          await refreshBeforeRetry(uid, current);
          source = items;
          continue;
        } catch (readError) {
          if (!current()) return false;
          err = readError;
        }
      }
      const perm = KirokuEngine.evaluateChunkPermissionDeniedAction({
        errorCode: err?.code, errorMessage: err?.message,
        colStorageV2Active: Boolean(expected.colStorageV2 || prof.colStorageV2 || prof.colChunkCount),
        alreadyRetriedWithFreshToken: tokenRefreshed
      });
      if (perm.shouldRefreshTokenRetry && !tokenRefreshed && auth.currentUser?.getIdToken) {
        try {
          await withCloudTimeout(auth.currentUser.getIdToken(true), 6000);
          tokenRefreshed = true;
          continue;
        } catch (refreshError) {
          if (!current()) return false;
        }
      }
      if (perm.shouldDisableChunkStorage) {
        _chunkStorageDenied = true;
        if (perm.shouldClearChunksDirtyFlag) {
          try { localStorage.removeItem('colChunksDirty_' + uid); } catch (e) {}
        }
        setSync();
        return false;
      }
      try { localStorage.setItem('colChunksDirty_' + uid, '1'); } catch (e) {}
      if (!opts.silent) handleCloudError(err, true);
      if (navigator.onLine && !isCloudQuotaBlocked()) schedulePendingQueueAutoRetry(uid);
      setSync();
      if (opts.throwOnError) throw err;
      return false;
    }
  }
  return false;
}

function unpackVerifiedCollection(docs, version) {
  const count = version?.colCount;
  if (version?.colChunkRev && docs.some(d => Number(d.chunkRev) !== version.colChunkRev)) throw collectionConflict();
  if (version?.colChunkCount && docs.length !== version.colChunkCount) throw collectionConflict();
  if (docs.some(ch => ch.importAttempt && !version?.colChunkPrefix)) throw collectionConflict();
  const unpacked = KirokuEngine.unpackCollectionChunks(docs);
  if (count != null && count !== unpacked.length) throw collectionConflict();
  return unpacked.map(fix);
}

async function loadCollectionChunksFromCloud(uid, chunkCount, forceServer = false, opts = {}) {
  const cnt = Math.max(0, Number(chunkCount || 0));
  if (!uid || cnt === 0) return [];
  if (!Number.isInteger(cnt) || cnt > 500) throw collectionConflict();
  const prefetched = opts.prefetchedChunks instanceof Map ? opts.prefetchedChunks : null;
  const readOpts = { fastRest: Boolean(opts.fastRest), token: opts.token || '' };
  const rawPrefix = opts.chunkPrefix !== undefined ? opts.chunkPrefix : (prof?.colChunkPrefix || '');
  const chunkPrefix = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeChunkPrefixForUid === 'function')
    ? KirokuEngine.normalizeChunkPrefixForUid(uid, rawPrefix)
    : `prof_col_${uid}_`;
  const fetchAll = async (useServer, allowPrefetched) => {
    let usedPrefetched = false;
    const snaps = await Promise.all(
      Array.from({ length: cnt }, (_, idx) => {
        const docId = `${chunkPrefix}${idx}`;
        if (allowPrefetched && prefetched && prefetched.has(docId)) {
          const cachedSnap = prefetched.get(docId);
          if (cachedSnap && cachedSnap.exists() && (!useServer || !cachedSnap.metadata?.fromCache)) {
            usedPrefetched = true;
            return Promise.resolve(cachedSnap);
          }
        }
        return readDocResilient(doc(db, 'items', docId), useServer, CLOUD_READ_SDK_TIMEOUT_MS, readOpts);
      })
    );
    const docs = snaps.filter(s => s && s.exists()).map(s => s.data());
    const anyFromCache = snaps.some(unconfirmedSnapshot);
    const wrongVersion = Boolean(opts.version?.colChunkRev && docs.some(d => Number(d.chunkRev) !== opts.version.colChunkRev));
    const check = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.validateLoadedChunks === 'function')
      ? KirokuEngine.validateLoadedChunks(docs, cnt)
      : { valid: docs.length === cnt, missingIndices: [], revMismatch: false };
    return { docs, anyFromCache, usedPrefetched, valid: check.valid && !wrongVersion, revMismatch: Boolean(check.revMismatch || wrongVersion) };
  };

  let res = await fetchAll(Boolean(forceServer), true);
  const retryPlan = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.shouldRetryChunkLoadFromServer === 'function')
    ? KirokuEngine.shouldRetryChunkLoadFromServer({
        valid: res.valid,
        anyFromCache: res.anyFromCache,
        usedPrefetched: res.usedPrefetched,
        revMismatch: res.revMismatch,
        isOnline: navigator.onLine,
        alreadyRetried: false
      })
    : { shouldRetry: (!res.valid || res.anyFromCache) && navigator.onLine, delayMs: res.revMismatch ? 450 : 0 };

  if (retryPlan.shouldRetry) {
    if (retryPlan.delayMs > 0) {
      await new Promise(r => setTimeout(r, retryPlan.delayMs));
    }
    // Если кэш/предзагрузка/гонка записи вернули неполный или рассогласованный набор чанков — дочитываем строго с сервера
    res = await fetchAll(true, false);
  }
  if (!res.valid || res.anyFromCache || !res.docs.length) return null;
  const items = unpackVerifiedCollection(res.docs, opts.version);
  if (opts.details) opts.details.hashes = await collectionChunkHashes(res.docs);
  return items;
}

let _chunkSyncTimerResolve = null;
function runSerializedChunkWrite(uid, listSnapshot, opts = {}) {
  if (_chunkSyncTimer) {
    clearTimeout(_chunkSyncTimer);
    _chunkSyncTimer = 0;
  }
  if (_chunkSyncTimerResolve) {
    const prevResolve = _chunkSyncTimerResolve;
    _chunkSyncTimerResolve = null;
    try { prevResolve(false); } catch (e) {}
  }
  const current = captureChunkWriter(uid, opts);
  const useLive = listSnapshot === items && !opts.transactionalChunkReplace;
  const prev = _chunkSyncInFlight || Promise.resolve();
  const cur = prev.catch(() => {}).then(() => current() && saveCollectionChunksToCloud(uid, useLive ? items : listSnapshot, opts));
  _chunkSyncInFlight = cur;
  return cur.finally(() => {
    if (_chunkSyncInFlight === cur) _chunkSyncInFlight = null;
  });
}

function scheduleChunkCloudSync(immediate = false) {
  if (isAccountDeletionInProgress()) return Promise.resolve(false);
  if (!user || user.isLocal || !isChunkStorageEnabled()) return Promise.resolve(false);
  const uid = user.uid;
  const hasRealChanges = immediate || items.some(x => x && x.dirty) || getPendingDeletes(uid).length > 0;
  if (hasRealChanges) {
    try { localStorage.setItem('colChunksDirty_' + uid, '1'); } catch (e) {}
  }

  // Пока первичная синхронизация облака не завершена (или заблокирована), НЕ перезаписываем colRev/colCount и ждём слияния с облаком!
  if (!isInitialCloudSyncDone(uid) || isInitialCloudSyncBlocked(uid)) {
    setSync();
    return Promise.resolve(false);
  }

  if (isCloudWriteBlocked()) {
    setSync();
    return Promise.resolve(false);
  }
  if (_chunkSyncTimer) {
    clearTimeout(_chunkSyncTimer);
    _chunkSyncTimer = 0;
  }
  if (_chunkSyncTimerResolve) {
    const prevResolve = _chunkSyncTimerResolve;
    _chunkSyncTimerResolve = null;
    try { prevResolve(false); } catch (e) {}
  }
  const runNow = () => runSerializedChunkWrite(uid, items, { silent: false });
  if (immediate) return runNow();
  return new Promise(resolve => {
    _chunkSyncTimerResolve = resolve;
    _chunkSyncTimer = setTimeout(() => {
      _chunkSyncTimer = 0;
      _chunkSyncTimerResolve = null;
      runNow().then(resolve);
    }, 1800);
  });
}
