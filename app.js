// === ЧАСТЬ 3: Импорт/бэкапы, связывание с каталогом, Канбан, Персонажи, Полная страница, Битва тайтлов и Навигация (app.js) ===
// ---------- Управление данными (💾), Пакетные операции, Поиск и объединение повторов (🧹), Связь с каталогом (🔗), Разобрать (📥) и Импорт (Бэкап, Кинопоиск, MAL/Shikimori/AniList) ----------

function getDataActionDialogCfg(actionKey) {
  const pending = (typeof getUnsyncedPendingCounts === 'function') ? getUnsyncedPendingCounts() : { total: 0 };
  const ctx = {
    itemCount: Array.isArray(items) ? items.length : 0,
    pendingCount: Number(pending?.total || 0),
    isLocal: Boolean(!user || user.isLocal),
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  };
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.getDataModalActionDialogConfig === 'function') {
    return KirokuEngine.getDataModalActionDialogConfig(actionKey, ctx);
  }
  return { title: 'Подтверждение', message: 'Продолжить выполнение действия?', okLabel: 'Продолжить', danger: false, canProceed: true };
}

function setDataSyncStatusBox(kind, text, spinning = false) {
  const box = $('cloudSyncStatusBox');
  if (!box) return;
  if (!text) {
    box.style.display = 'none';
    box.className = 'data-sync-status';
    box.replaceChildren();
    return;
  }
  box.style.display = 'block';
  box.className = 'data-sync-status' + (kind ? ' ' + kind : '');
  if (spinning) {
    box.replaceChildren(el('span', 'btn-spin-ic', '⟳'), document.createTextNode(text));
  } else {
    box.textContent = text;
  }
}

const AUTO_BACKUP_DEFAULT_SNOOZE_DAYS = 7;
let _weeklyBackupTimer = 0;
let _weeklyBackupInFlight = null;
// При отказе IndexedDB не запускаем скачивание после каждой правки.
const _fallbackDownloadTimes = new Map();

function getBackupScopeUid() {
  return (typeof user !== 'undefined' && user && user.uid) ? String(user.uid) : 'local_user';
}

// Старые даты отмечали только нажатие кнопки и могли быть общими для нескольких профилей.
function getManualBackupMeta(uid = getBackupScopeUid()) {
  try {
    const meta = JSON.parse(localStorage.getItem('verifiedBackup_' + uid) || 'null');
    if (meta?.ts > 0 && meta.ts <= Date.now() && Number.isInteger(meta.count) &&
        (meta.count > 0 || (meta.count === 0 && !items.length))) {
      return { ts: meta.ts, countRaw: String(meta.count) };
    }
  } catch (e) {}
  return { ts: 0, countRaw: null };
}

function setManualBackupMeta(ts, count, uid = getBackupScopeUid()) {
  try {
    localStorage.setItem('verifiedBackup_' + uid, JSON.stringify({ ts, count }));
    localStorage.removeItem('backupReminderSnooze_' + uid);
    return true;
  } catch (e) { return false; }
}

function getWeeklyAutoBackupMeta(forUid = '') {
  const uid = forUid || getBackupScopeUid();
  try {
    const raw = JSON.parse(localStorage.getItem('weeklyAutoBackupMeta_' + uid) || 'null');
    return (raw && typeof raw === 'object') ? raw : {};
  } catch (e) {
    return {};
  }
}

function setWeeklyAutoBackupMeta(meta, forUid = '') {
  const uid = forUid || getBackupScopeUid();
  try {
    localStorage.setItem('weeklyAutoBackupMeta_' + uid, JSON.stringify(meta || {}));
  } catch (e) {}
}

function isWeeklyAutoDownloadEnabled(forUid = '') {
  const uid = forUid || getBackupScopeUid();
  try {
    return localStorage.getItem('weeklyAutoDownloadOpt_' + uid) === '1';
  } catch (e) {
    return false;
  }
}

function setWeeklyAutoDownloadEnabled(enabled, forUid = '') {
  const uid = forUid || getBackupScopeUid();
  try {
    if (enabled) localStorage.setItem('weeklyAutoDownloadOpt_' + uid, '1');
    else localStorage.removeItem('weeklyAutoDownloadOpt_' + uid);
  } catch (e) {}
}

function getBackupReminderSnoozeMeta(forUid = '') {
  const uid = forUid || getBackupScopeUid();
  try {
    const raw = JSON.parse(localStorage.getItem('backupReminderSnooze_' + uid) || 'null');
    return (raw && typeof raw === 'object') ? raw : {};
  } catch (e) {
    return {};
  }
}

function setBackupReminderSnoozeMeta(meta, forUid = '') {
  const uid = forUid || getBackupScopeUid();
  try {
    if (!meta) localStorage.removeItem('backupReminderSnooze_' + uid);
    else localStorage.setItem('backupReminderSnooze_' + uid, JSON.stringify(meta));
  } catch (e) {}
}

function triggerJsonDownload(jsonStr, fileName) {
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const a = document.createElement('a');
  const u = URL.createObjectURL(blob);
  a.href = u;
  a.download = fileName;
  a.click();
  setTimeout(() => { try { URL.revokeObjectURL(u); } catch (e) {} }, 1500);
}

function renderInlineBackupReminderBanner(remState, uid, activeItemsCount) {
  const banner = $('backupReminderBanner');
  if (!banner) return;
  if (!loaded || activeItemsCount <= 0 || !remState || !remState.due || !remState.message) {
    banner.style.display = 'none';
    banner.replaceChildren();
    return;
  }
  const snooze = getBackupReminderSnoozeMeta(uid);
  const dismissed = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.isBackupReminderBannerDismissed === 'function')
    ? KirokuEngine.isBackupReminderBannerDismissed({
        snoozedUntil: snooze.until,
        snoozedReason: snooze.reason,
        snoozedAtItemCount: snooze.itemCount,
        currentReason: remState.reason,
        currentItemCount: activeItemsCount,
        nowMs: Date.now()
      })
    : Boolean(snooze.until && Date.now() < Number(snooze.until));
  if (dismissed) {
    banner.style.display = 'none';
    banner.replaceChildren();
    return;
  }

  banner.className = 'backup-reminder-banner' + (remState.level === 'info' ? ' is-info' : '');
  banner.style.display = 'flex';

  const body = el('div', 'backup-reminder-body');
  const titleText = remState.reason === 'stale_time'
    ? `💾 Напоминание о бэкапе: ${remState.daysSinceBackup} дн. без проверенной копии`
    : (remState.reason === 'no_backup_yet'
        ? '💾 Скачай и проверь копию коллекции'
        : `💾 Коллекция выросла (+${remState.addedSinceBackup}) с прошлого бэкапа`);
  const descText = remState.message
    + (remState.hasFreshAutoSnapshot ? ' Еженедельный авто-снимок в браузере актуален, но файл .json надёжнее сохранить на устройство.' : '');
  body.append(el('div', 'backup-reminder-title', titleText), el('div', 'backup-reminder-desc', descText));

  const actions = el('div', 'backup-reminder-actions');
  const dlBtn = el('button', 'btn', '⬇ Скачать .json');
  dlBtn.type = 'button';
  dlBtn.onclick = () => {
    if (typeof window.exportData === 'function') window.exportData();
  };
  const laterBtn = el('button', 'btn btn-s', 'Напомнить позже');
  laterBtn.type = 'button';
  laterBtn.onclick = () => {
    const until = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.computeBackupReminderSnoozeUntil === 'function')
      ? KirokuEngine.computeBackupReminderSnoozeUntil(Date.now(), AUTO_BACKUP_DEFAULT_SNOOZE_DAYS)
      : Date.now() + AUTO_BACKUP_DEFAULT_SNOOZE_DAYS * 86400000;
    setBackupReminderSnoozeMeta({
      until,
      reason: remState.reason,
      itemCount: activeItemsCount
    }, uid);
    banner.style.display = 'none';
    banner.replaceChildren();
  };
  actions.append(dlBtn, laterBtn);
  banner.replaceChildren(body, actions);
}

function refreshDataModalTimestamps() {
  const uid = getBackupScopeUid();
  const fmt = (ts, fallback) => {
    if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatLastActivityTimestampRu === 'function') {
      return KirokuEngine.formatLastActivityTimestampRu(ts, Date.now(), fallback);
    }
    return ts ? new Date(ts).toLocaleString('ru-RU') : fallback;
  };
  const manualMeta = getManualBackupMeta(uid);
  const autoMeta = getWeeklyAutoBackupMeta(uid);
  const lastAutoTs = Number(autoMeta.lastAutoBackupTs || 0) || 0;
  const lastAutoCount = Number(autoMeta.lastAutoBackupCount || 0) || 0;
  const activeCount = Array.isArray(items) ? items.filter(x => x && !x.deleted).length : 0;

  const backupEl = $('dataLastBackupMeta');
  if (backupEl) {
    backupEl.textContent = manualMeta.ts
      ? 'Проверен файл от ' + fmt(manualMeta.ts, '') + (manualMeta.countRaw === '0' ? ' (только профиль)' : ' (' + manualMeta.countRaw + ' шт.)')
      : 'Файл ещё не проверялся';
  }
  const autoBackupEl = $('dataLastAutoBackupMeta');
  if (autoBackupEl) {
    autoBackupEl.textContent = lastAutoTs > 0
      ? `Снимок в браузере: ${fmt(lastAutoTs, '')}${lastAutoCount > 0 ? ` (${lastAutoCount} шт.)` : ''}`
      : 'Снимок в браузере: создастся автоматически при активной коллекции';
  }
  const historyEl = $('snapshotHistory');
  if (historyEl && historyEl.dataset.uid !== uid) historyEl.hidden = true;
  const autoDlChk = $('autoWeeklyDownloadChk');
  if (autoDlChk) {
    autoDlChk.checked = isWeeklyAutoDownloadEnabled(uid);
  }

  const remState = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.evaluateBackupReminderState === 'function')
    ? KirokuEngine.evaluateBackupReminderState({
        itemCount: activeCount,
        lastBackupTs: manualMeta.ts,
        lastBackupCount: manualMeta.countRaw,
        lastAutoSnapshotTs: lastAutoTs
      })
    : { due: false, level: 'none', reason: 'fresh', addedSinceBackup: 0, daysSinceBackup: 0, hasFreshAutoSnapshot: false, message: '' };
  const remBox = $('dataBackupReminderBanner');
  if (remBox) {
    remBox.style.display = remState.due && remState.message ? 'block' : 'none';
    remBox.textContent = remState.message || '';
    remBox.classList.toggle('is-info', remState.level === 'info');
  }
  [$('accDataBtn'), $('profDataModalBtn')].forEach(btn => {
    if (btn) btn.classList.toggle('has-backup-dot', Boolean(remState.due));
  });
  renderInlineBackupReminderBanner(remState, uid, activeCount);

  const syncEl = $('dataLastCloudSyncMeta');
  if (syncEl) {
    if (!user || user.isLocal) {
      syncEl.textContent = 'Последняя сверка: локальный режим (облако не подключено)';
    } else {
      const syncTs = typeof window.getLastCloudSyncTimestamp === 'function' ? window.getLastCloudSyncTimestamp(user.uid) : 0;
      syncEl.textContent = 'Последняя сверка: ' + fmt(syncTs, 'ещё не выполнялась');
    }
  }
}
window.refreshDataModalTimestamps = refreshDataModalTimestamps;

function renderSnapshotHistory(uid, list) {
  const box = $('snapshotHistory');
  const select = $('snapshotSelect');
  if (!box || !select || uid !== getBackupScopeUid()) return;
  const entries = Array.isArray(list) ? list.filter(x => typeof x?.id === 'string' && x.ts && x.json) : [];
  const selected = box.dataset.uid === uid ? select.value : '';
  box.dataset.uid = uid;
  box.hidden = !entries.length;
  select.replaceChildren();
  for (const [index, entry] of entries.entries()) {
    const date = new Date(entry.ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const kind = String(entry.id).split('_')[1];
    const label = entry.id.startsWith('preop_')
      ? ({ replace: 'До замены', merge: 'До обновления', dedup: 'До объединения' }[kind] || 'До изменений')
      : 'Автокопия';
    select.add(new Option(`${index + 1}. ${label} · ${date}`, entry.id));
  }
  if (entries.some(x => x.id === selected)) select.value = selected;
  // Обработчик хранит только подписи, без копий JSON в памяти страницы.
  const captions = new Map(entries.map(x => [x.id, new Date(x.ts).toLocaleString('ru-RU') + ' · ' + x.count + ' шт.']));
  select.onchange = () => { $('snapshotCaption').textContent = captions.get(select.value) || ''; };
  select.onchange();
  $('dataLastAutoBackupMeta').textContent = entries.length
    ? 'Последние снимки в этом браузере (до трёх)'
    : list === null ? 'Не удалось прочитать снимки в этом браузере.' : 'Снимков в этом браузере пока нет.';
}

async function openSavedSnapshot(preview = false) {
  const uid = getBackupScopeUid();
  const id = $('snapshotSelect').value;
  if (!id || $('snapshotHistory').dataset.uid !== uid) return;
  try {
    const list = await idbVault.get('weeklyAutoBackups_' + uid);
    if (uid !== getBackupScopeUid()) return;
    const entry = Array.isArray(list) && list.find(x => x?.id === id);
    if (!entry?.json) {
      renderSnapshotHistory(uid, list);
      return toast('Выбранный снимок недоступен. Проверь список копий.', true);
    }
    const raw = JSON.parse(entry.json);
    if (!Array.isArray(raw?.items) || raw.items.length !== entry.count) {
      return toast('Снимок повреждён. Выбери другую копию.', true);
    }
    if (preview) return await previewJsonBackup(raw, id);
    const dt = new Date(entry.ts).toISOString().slice(0, 10);
    triggerJsonDownload(entry.json, `Kirokucho_AutoBackup_${dt}.json`);
    toast('Загрузка снимка начата. Проверь файл в загрузках.');
  } catch (e) {
    toast('Не удалось открыть выбранный снимок. Попробуй другую копию.', true);
  }
}

function currentBackupParams() {
  return {
    items, profile: prof,
    view: typeof view !== 'undefined' ? view : 'grid',
    acc: typeof accIdx === 'function' ? accIdx() : 0,
    cw: Number(localStorage.getItem('cw') || 190),
    theme: document.documentElement.dataset.theme || ''
  };
}

function preparePreOperationJsonSnapshot(operationKey = 'generic') {
  const nowMs = Date.now();
  const desc = KirokuEngine.buildPreOpSnapshotDescriptor({ ...currentBackupParams(), operationKey, nowMs });
  if (operationKey === 'account_delete' && hasLocalProfileData(prof)) desc.available = true;
  return { ...desc, uid: getBackupScopeUid(), session: _cloudSessionToken, tabVersion: otherTabDataVersion, downloadStarted: false };
}

function downloadPreOpJsonSnapshot(snapshotState) {
  if (!snapshotState?.json || snapshotState.uid !== getBackupScopeUid()) return false;
  try {
    triggerJsonDownload(snapshotState.json, snapshotState.fileName);
    snapshotState.downloadStarted = true;
    toast('Загрузка снимка начата. Проверь файл в загрузках.');
    return true;
  } catch (e) {
    toast('Не удалось начать загрузку снимка.', true);
    return false;
  }
}

// idbVault сам обрабатывает ошибки. Проверяем запись чтением до обновления даты.
async function saveVerifiedAutoSnapshot(uid, entry, locked = false) {
  const key = 'weeklyAutoBackups_' + uid;
  try {
    if (!locked && typeof navigator !== 'undefined' && navigator.locks?.request) {
      return await navigator.locks.request(key, () => saveVerifiedAutoSnapshot(uid, entry, true));
    }
    const previous = await idbVault.get(key);
    // undefined — первая запись, null — не удалось прочитать хранилище.
    if (previous !== undefined && !Array.isArray(previous)) throw new Error('Backup history unavailable');
    const next = KirokuEngine.appendWeeklyAutoBackupSnapshot(previous, entry, 3, true);
    if (next[0]?.id !== entry.id) throw new Error('A newer backup exists');
    await idbVault.set(key, next);
    const saved = await idbVault.get(key);
    if (!Array.isArray(saved) || saved[0]?.id !== entry.id || saved[0]?.json !== entry.json) {
      throw new Error('Backup not confirmed');
    }
    setWeeklyAutoBackupMeta({
      ...getWeeklyAutoBackupMeta(uid),
      lastAutoBackupTs: entry.ts,
      lastAutoBackupCount: entry.count,
      latestSnapshotId: entry.id,
      latestSizeBytes: entry.sizeBytes,
      history: saved.map(({ id, ts, count, sizeBytes }) => ({ id, ts, count, sizeBytes }))
    }, uid);
    if (typeof renderSnapshotHistory === 'function') renderSnapshotHistory(uid, saved);
    return true;
  } catch (error) {
    console.warn('Не удалось подтвердить запись снимка', error);
    if (uid === getBackupScopeUid()) {
      toast('Не удалось подтвердить сохранение копии в браузере. Скачайте JSON вручную и проверьте свободное место.', true);
    }
    return false;
  }
}

async function persistPreOpSnapshotToSafetyCache(snapshotState) {
  const uid = getBackupScopeUid();
  if (!isCurrentBackupSnapshot(snapshotState)) return false;
  if (!snapshotState.itemCount && snapshotState.operationKey !== 'import_merge') return false;
  const snapshot = JSON.parse(snapshotState.json);
  if (snapshot.items.some(x => typeof x.title !== 'string' || !x.title.trim())) return false;
  // Рабочий safetyBackup перезаписывается при сохранении коллекции.
  // Для отката нужна независимо хранящаяся и проверенная версия.
  const confirmed = await saveVerifiedAutoSnapshot(uid, {
    id: 'preop_' + (snapshotState.operationKey === 'dedup' ? 'dedup' : snapshotState.operationKey === 'import_replace' ? 'replace' : 'merge') + '_' + snapshotState.createdAt,
    ts: Date.now(),
    count: snapshotState.itemCount,
    sizeBytes: snapshotState.byteLength,
    json: snapshotState.json
  });
  if (!confirmed || !isCurrentBackupSnapshot(snapshotState)) return false;
  refreshDataModalTimestamps();
  return true;
}

function createPreOpSnapshotOfferElement(snapshotState) {
  if (!snapshotState || !snapshotState.available) return null;
  const isDangerOp = snapshotState.operationKey === 'account_delete' || snapshotState.operationKey === 'import_replace';
  const box = el('div', 'preop-snapshot-box' + (isDangerOp ? ' is-danger' : '') + (snapshotState.downloadStarted ? ' is-downloaded' : ''));
  const head = el('div', 'preop-snapshot-head');
  const titleEl = el('div', 'preop-snapshot-title', `💾 ${snapshotState.title}`);
  const statusEl = el('span', 'preop-snapshot-status', snapshotState.downloadStarted ? 'Загрузка начата' : 'Готов к скачиванию');
  head.append(titleEl, statusEl);

  const metaLine = el(
    'div',
    'preop-snapshot-meta',
    `${snapshotState.fileName} · ${snapshotState.itemCount} шт. · ${snapshotState.sizeLabel}`
  );
  const descLine = el(
    'div',
    'preop-snapshot-desc',
    [snapshotState.reason, snapshotState.keepBrowserCopyHint].filter(Boolean).join(' ')
  );

  const dlBtn = el(
    'button',
    'btn btn-s preop-snapshot-dl-btn',
    snapshotState.downloadStarted ? 'Скачать снимок ещё раз' : '⬇ Скачать JSON-снимок (.json)'
  );
  dlBtn.type = 'button';
  dlBtn.onclick = () => {
    if (downloadPreOpJsonSnapshot(snapshotState)) {
      box.classList.add('is-downloaded');
      statusEl.textContent = 'Загрузка начата';
      dlBtn.textContent = 'Скачать снимок ещё раз';
    }
  };

  box.append(head, metaLine, descLine, dlBtn);
  return box;
}

function getMassReplaceAvailability() {
  const isCloudUser = Boolean(user && !user.isLocal);
  const hasAuthUser = Boolean(isCloudUser && typeof auth !== 'undefined' && auth?.currentUser?.uid === user.uid);
  const isQuotaBlocked = Boolean(typeof isCloudQuotaBlocked === 'function' && isCloudQuotaBlocked());
  const quotaBlockedUntilVal = typeof cloudQuotaBlockedUntil !== 'undefined' ? Number(cloudQuotaBlockedUntil || 0) : 0;
  const errStr = typeof cloudAccessError !== 'undefined' ? String(cloudAccessError || '') : '';
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveMassReplaceAvailability === 'function') {
    return KirokuEngine.resolveMassReplaceAvailability({
      isCloudUser,
      hasAuthUser,
      initialSyncDone: !isCloudUser || isInitialCloudSyncDone(user.uid),
      initialSyncBlocked: isCloudUser && isInitialCloudSyncBlocked(user.uid),
      unconfirmedChanges: isCloudUser && getUnsyncedPendingCounts().total > 0,
      storageUnavailable: isCloudUser && (!isChunkStorageEnabled() || !prof.colChunkCount || getCloudSyncMeta(user.uid).colRev == null),
      isOnline: navigator.onLine,
      isOfflineFallback: Boolean(window.__FIREBASE_OFFLINE_FALLBACK),
      isQuotaBlocked,
      quotaBlockedUntil: quotaBlockedUntilVal,
      cloudAccessError: errStr,
      itemsCount: Array.isArray(items) ? items.length : 0,
      nowMs: Date.now()
    });
  }
  const blocked = isCloudUser && (!hasAuthUser || (typeof isCloudWriteBlocked === 'function' && isCloudWriteBlocked()));
  return {
    available: !blocked,
    reasonCode: blocked ? (!navigator.onLine ? 'offline' : (isQuotaBlocked ? 'quota' : 'offline_fallback')) : 'ok',
    shortReason: blocked ? (!navigator.onLine ? 'нет подключения к интернету' : (isQuotaBlocked ? 'исчерпан лимит Firebase (квота)' : 'нет связи с сервером Firebase')) : '',
    title: blocked ? '⛔ Массовая замена недоступна' : '',
    message: blocked ? 'Полная замена коллекции доступна только при активном подключении к облаку. Скачай копию текущей коллекции на устройство.' : '',
    toastMessage: blocked ? 'Массовая замена недоступна: нет сети или исчерпан лимит Firebase.' : '',
    canDownloadCopy: Array.isArray(items) && items.length > 0,
    downloadLabel: '⬇ Скачать копию'
  };
}
window.getMassReplaceAvailability = getMassReplaceAvailability;

function triggerMassReplaceCopyDownload(snapshotState = null) {
  if (snapshotState && snapshotState.json) {
    return downloadPreOpJsonSnapshot(snapshotState);
  }
  if (Array.isArray(items) && items.length && typeof window.exportData === 'function') {
    window.exportData();
    return true;
  }
  return false;
}

function createMassReplaceBlockedNoticeElement(status, snapshotState = null, onSwitchToAdd = null) {
  if (!status || status.available) return null;
  const isDownloaded = Boolean(snapshotState && snapshotState.downloadStarted);
  const box = el('div', 'mass-replace-blocked-box' + (isDownloaded ? ' is-downloaded' : ''));
  box.setAttribute('role', 'alert');

  const head = el('div', 'mass-replace-blocked-head');
  const titleEl = el('div', 'mass-replace-blocked-title', status.title || '⛔ Массовая замена недоступна');
  head.append(titleEl);

  const descEl = el('div', 'mass-replace-blocked-desc', status.message || '');
  box.append(head, descEl);

  const actions = el('div', 'mass-replace-blocked-actions');
  if (status.canDownloadCopy) {
    const dlBtn = el(
      'button',
      'btn mass-replace-copy-btn',
      isDownloaded ? 'Скачать копию ещё раз' : (status.downloadLabel || '⬇ Скачать копию')
    );
    dlBtn.type = 'button';
    dlBtn.onclick = () => {
      if (triggerMassReplaceCopyDownload(snapshotState)) {
        box.classList.add('is-downloaded');
        dlBtn.textContent = 'Скачать копию ещё раз';
      }
    };
    actions.append(dlBtn);
  }
  if (typeof onSwitchToAdd === 'function') {
    const switchBtn = el('button', 'btn btn-s', '➕ Добавить недостающие');
    switchBtn.type = 'button';
    switchBtn.onclick = () => onSwitchToAdd();
    actions.append(switchBtn);
  }
  if (actions.children.length) box.append(actions);
  return box;
}

async function maybeRunWeeklyAutoBackup() {
  if (_weeklyBackupInFlight) return _weeklyBackupInFlight;
  const runPromise = (async () => {
    const uid = getBackupScopeUid();
    const isCloud = Boolean(user && !user.isLocal);
    const activeItems = Array.isArray(items) ? items.filter(x => x && !x.deleted) : [];
    const manualMeta = getManualBackupMeta(uid);
    const autoMeta = getWeeklyAutoBackupMeta(uid);
    const initialDone = !isCloud || (typeof isInitialCloudSyncDone === 'function' ? isInitialCloudSyncDone(uid) : true);
    const plan = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.evaluateWeeklyAutoBackupPlan === 'function')
      ? KirokuEngine.evaluateWeeklyAutoBackupPlan({
          isLoaded: Boolean(loaded),
          itemCount: activeItems.length,
          isCloudSession: isCloud,
          initialSyncDone: initialDone,
          lastAutoSnapshotTs: Number(autoMeta.lastAutoBackupTs || 0),
          lastManualBackupTs: manualMeta.ts,
          autoDownloadEnabled: isWeeklyAutoDownloadEnabled(uid),
          lastAutoDownloadTs: Math.max(Number(autoMeta.lastAutoDownloadTs || 0), _fallbackDownloadTimes.get(uid) || 0),
          nowMs: Date.now()
        })
      : { shouldSaveAutoSnapshot: false, shouldAutoDownloadFile: false };

    if (!plan.shouldSaveAutoSnapshot && !plan.shouldAutoDownloadFile) {
      refreshDataModalTimestamps();
      return false;
    }

    const nowMs = Date.now();
    const payload = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.buildFullBackupPayload === 'function')
      ? KirokuEngine.buildFullBackupPayload({
          items: activeItems,
          profile: prof,
          view: typeof view !== 'undefined' ? view : 'grid',
          acc: typeof accIdx === 'function' ? accIdx() : 0,
          cw: Number(localStorage.getItem('cw') || 190),
          theme: document.documentElement.dataset.theme || '',
          nowIso: new Date(nowMs).toISOString()
        })
      : null;
    if (!payload || !payload.items.length) return false;
    const jsonStr = JSON.stringify(payload);
    const confirmed = !plan.shouldSaveAutoSnapshot || await saveVerifiedAutoSnapshot(uid, {
      id: 'wb_' + nowMs,
      ts: nowMs,
      count: payload.items.length,
      sizeBytes: jsonStr.length,
      json: jsonStr
    });
    if (uid !== getBackupScopeUid()) return false;
    if (plan.shouldAutoDownloadFile) {
      try {
        const prettyJson = JSON.stringify(payload, null, 2);
        triggerJsonDownload(prettyJson, `Kirokucho_FullBackup_${new Date(nowMs).toISOString().slice(0, 10)}.json`);
        if (!confirmed) _fallbackDownloadTimes.set(uid, nowMs);
        else {
          _fallbackDownloadTimes.delete(uid);
          setWeeklyAutoBackupMeta({ ...getWeeklyAutoBackupMeta(uid), lastAutoDownloadTs: nowMs }, uid);
          toast('Запущена загрузка еженедельной копии (.json)');
        }
      } catch (e) {}
    }

    refreshDataModalTimestamps();
    return confirmed;
  })();
  _weeklyBackupInFlight = runPromise;
  try {
    return await runPromise;
  } finally {
    if (_weeklyBackupInFlight === runPromise) _weeklyBackupInFlight = null;
  }
}
window.maybeRunWeeklyAutoBackup = maybeRunWeeklyAutoBackup;

function scheduleWeeklyBackupCheck(delayMs = 900) {
  clearTimeout(_weeklyBackupTimer);
  _weeklyBackupTimer = setTimeout(() => {
    _weeklyBackupTimer = 0;
    refreshDataModalTimestamps();
    maybeRunWeeklyAutoBackup().catch(() => {});
  }, Math.max(0, Number(delayMs) || 0));
}
window.scheduleWeeklyBackupCheck = scheduleWeeklyBackupCheck;

function openDataManagementModal() {
  $('accMenu')?.classList.remove('open');
  $('hybMorePop')?.classList.remove('open');
  refreshDataModalTimestamps();
  $('dataModal').style.display = 'flex';
  $('migrateLocalBtn').hidden = !user || user.isLocal;
  const uid = getBackupScopeUid();
  $('snapshotSelect').replaceChildren();
  $('snapshotHistory').hidden = true;
  idbVault.get('weeklyAutoBackups_' + uid).then(list => renderSnapshotHistory(uid, list));
}
if ($('accDataBtn')) $('accDataBtn').onclick = openDataManagementModal;
if ($('reviewOriginsBtn')) $('reviewOriginsBtn').onclick = openOriginReview;
if ($('profDataModalBtn')) $('profDataModalBtn').onclick = openDataManagementModal;
if ($('migrateLocalBtn')) $('migrateLocalBtn').onclick = () => checkMigrateLocalItemsToCloud(true);
if ($('closeDataModalBtn')) $('closeDataModalBtn').onclick = () => hideModalElement('dataModal');
if ($('exportDataBtn')) {
  $('exportDataBtn').onclick = () => {
    const cfg = getDataActionDialogCfg('exportBackup');
    uiActionConfirm(cfg, () => {
      if (typeof window.exportData === 'function') window.exportData();
    });
  };
}
if ($('quickSnapshotBtn')) {
  $('quickSnapshotBtn').onclick = () => {
    if (typeof window.exportData === 'function') window.exportData();
  };
}
if ($('downloadWeeklyAutoBackupBtn')) {
  $('downloadWeeklyAutoBackupBtn').onclick = () => openSavedSnapshot();
  $('previewSnapshotBtn').onclick = () => openSavedSnapshot(true);
  $('verifyBackupBtn').onclick = () => $('verifyBackupFile').click();
  $('verifyBackupFile').onchange = verifyBackupFile;
}
if ($('autoWeeklyDownloadChk')) {
  $('autoWeeklyDownloadChk').onchange = ev => {
    const enabled = Boolean(ev?.target?.checked);
    setWeeklyAutoDownloadEnabled(enabled);
    if (enabled) {
      toast('Авто-скачивание .json бэкапа раз в 7 дней включено ✓');
      maybeRunWeeklyAutoBackup().catch(() => {});
    } else {
      toast('Авто-скачивание отключено; еженедельный авто-снимок в браузере продолжит работать.');
    }
  };
}

$('accReset').onclick = async () => {
  if (!(await uiConfirm('Сбросить оформление (цвет, тема, размер и стиль карточек, вид)? Коллекция не пострадает.', 'Сбросить'))) return;
  Object.assign(prof, { acc: 0, customColor: '', theme: '', cardSize: 190, cardStyle: '', cardView: 'grid' });
  profPaint();
  profSaveLocal();
  uiSync();
  toast('Оформление сброшено');
};

// Пакетное сохранение и удаление в Firestore с локальным страховочным сохранением ДО облака и очередью dirty/pendingDeletes
async function batchSaveItems(listToSave, opts = {}) {
  if (!listToSave?.length) return { synced: true, localSaved: true };
  const requireCloud = Boolean(opts.requireCloud);
  const uid = user?.uid;
  const local = !uid || user.isLocal;
  const current = local ? () => user?.uid === uid : captureCloudOwner(uid);
  const now = Date.now();
  for (const it of listToSave) {
    it.updatedAt = now;
    if (local) delete it.dirty;
    else it.dirty = true;
    fix(it);
  }
  if (!local && isChunkStorageEnabled()) {
    try { localStorage.setItem('colChunksDirty_' + uid, '1'); } catch (e) {}
  }
  // Перед сетевым запросом фиксируем очередь, в том числе правки соседней вкладки.
  const localSaved = Boolean(await flushLocalItemsNow(opts.allowSafetyShrink ? { allowSafetyShrink: true } : false));
  const deferred = () => {
    if (current()) setSync();
    if (requireCloud) throw Object.assign(new Error('Облако не подтвердило перенос.'), { code: 'sync-pending' });
    return { synced: false, localSaved };
  };
  if (!current() || (local && requireCloud)) return deferred();
  if (localSaved) opts.onLocalSaved?.();
  if (local) {
    setSync();
    return { synced: true, localSaved };
  }
  if (isCloudWriteBlocked()) return deferred();
  try {
    if (isChunkStorageEnabled()) {
      // Все вызывающие операции сначала применяют правки к items. Не подмешиваем
      // старые объекты после сверки с другой вкладкой или другим устройством.
      const ok = await runSerializedChunkWrite(uid, items, { throwOnError: requireCloud });
      if (!current()) return deferred();
      if (ok) return { synced: true, localSaved };
      if (isChunkStorageEnabled()) return deferred();
    }
    const ids = new Set(listToSave.map(it => String(it.id)));
    const live = items.filter(it => ids.has(String(it.id)) && it.dirty);
    if (live.some(it => it._noteVariants?.length)) return deferred();
    for (let i = 0; i < live.length; i += 350) {
      if (!current() || isCloudWriteBlocked()) return deferred();
      const chunk = live.slice(i, i + 350);
      const committed = chunk.map(it => it.updatedAt);
      const b = writeBatch(db);
      chunk.forEach(it => {
        const { docId, payload } = prepareTitleForCloud(it, uid);
        b.set(doc(db, 'items', docId), payload);
      });
      await track(b.commit());
      if (!current()) return deferred();
      chunk.forEach((it, j) => {
        if (!it._noteVariants?.length && KirokuEngine.shouldClearDirtyAfterCommit(it.updatedAt, committed[j])) {
          delete it.dirty;
          delete it._syncBase;
        }
      });
    }
    scheduleColRevBump();
    flushLocalItemsNow(false);
    setSync();
    if (items.some(it => ids.has(String(it.id)) && it.dirty)) return deferred();
    return { synced: true, localSaved };
  } catch (err) {
    if (current() && err?.code !== 'sync-pending') {
      flushLocalItemsNow(false);
      handleCloudError(err, true);
    }
    throw err;
  }
}

async function batchDeleteItemsWithUndo(listToDelete, toastMsg = 'Удалено') {
  if (!listToDelete || !listToDelete.length) return;
  const uid = user?.uid;
  const session = _cloudSessionToken;
  const current = () => user?.uid === uid && session === _cloudSessionToken && !isAccountDeletionInProgress();
  const backupCopies = listToDelete.map(x => ({ ...x }));
  const delIdStrs = new Set(listToDelete.map(x => String(x.id)));
  window._recentlyDeletedIds = window._recentlyDeletedIds || new Set();

  // 1. Отменяем любые отложенные сохранения в облако для удаляемых карточек и помечаем их удалёнными
  const docIdsToRemove = new Set();
  backupCopies.forEach(it => {
    const primaryDocId = uid + '_' + it.id;
    const actualDocId = getCloudDocId(it);
    docIdsToRemove.add(primaryDocId);
    docIdsToRemove.add(actualDocId);
    window._recentlyDeletedIds.add(String(it.id));
    window._recentlyDeletedIds.add(actualDocId);
    window._recentlyDeletedIds.add(primaryDocId);
    [actualDocId, primaryDocId].forEach(dId => {
      if (_cloudSaveTimers.has(dId)) {
        clearTimeout(_cloudSaveTimers.get(dId).timer);
        _cloudSaveTimers.get(dId).resolve();
        _cloudSaveTimers.delete(dId);
      }
    });
  });

  // 2. Сразу обновляем локальный список, кэш и DOM ДО сетевого ожидания; разрешаем обновление safetyBackup при штатном удалении!
  const remainingAfterDelete = items.filter(i => !delIdStrs.has(String(i.id)));
  const isNowEmpty = remainingAfterDelete.length === 0;
  items = remainingAfterDelete;
  if (isNowEmpty && user && !user.isLocal && typeof setExplicitEmptyDeletePending === 'function') {
    setExplicitEmptyDeletePending(user.uid, true);
  }
  flushLocalItemsNow({ forceEmpty: isNowEmpty, allowSafetyShrink: true });
  profCloud(true);
  if (delIdStrs.size <= 15 && items.length > 0) {
    refresh({ removedIds: [...delIdStrs] });
  } else {
    refresh();
  }

  // Сначала запоминаем намерение удалить. Подтверждение очистки выдаёт
  // сама операция записи, независимо от оставшихся заметок и изображений.
  if (user && !user.isLocal) {
    const allDelIds = [...docIdsToRemove].filter(Boolean);
    addPendingDeletes(allDelIds, uid);
    if (isChunkStorageEnabled()) {
      try { localStorage.setItem('colChunksDirty_' + uid, '1'); } catch (e) {}
    }
    if (!isCloudWriteBlocked()) {
      try {
        if (isChunkStorageEnabled()) {
          await runSerializedChunkWrite(uid, items, { silent: true, explicitEmptyAllowed: isNowEmpty });
        } else {
          await flushPendingCloudChanges();
        }
      } catch (err) {
        if (current()) handleCloudError(err, true);
      }
    }
    if (!current()) return;
    setSync();
  }

  toast(toastMsg, false, {
    label: '↩ Отменить удаление',
    fn: async () => {
      try {
        if (!current()) return;
        const undoIds = [];
        const restored = [];
        backupCopies.forEach(it => {
          const pId = getCloudDocId(it);
          const aId = it._docId ? String(it._docId) : pId;
          undoIds.push(aId, pId, uid + '_' + it.id);
          window._recentlyDeletedIds.delete(String(it.id));
          window._recentlyDeletedIds.delete(pId);
          if (it._docId) window._recentlyDeletedIds.delete(String(it._docId));
          if (!items.some(x => String(x.id) === String(it.id))) {
            items.push(fix(it));
            restored.push(it);
          }
        });
        if (user && !user.isLocal) {
          if (typeof removePendingDeletes === 'function') removePendingDeletes(undoIds, user.uid);
          if (typeof setExplicitEmptyDeletePending === 'function') setExplicitEmptyDeletePending(user.uid, false);
        }
        saveLocalItems();
        refresh();
        await batchSaveItems(restored);
        if (!current()) return;
        profCloud(true);
        toast(`Восстановлено записей: ${restored.length}`);
      } catch (err) {
        toast('Восстановлено локально (облако недоступно: ' + (err.code || err.message) + ')', true);
      }
    }
  });
}

// Браузер сообщает о начале загрузки, но не о сохранении файла на диске.
window.exportData = () => {
  const payload = KirokuEngine.buildFullBackupPayload(currentBackupParams());
  if (!payload.items.length && !hasLocalProfileData(prof)) return toast('Коллекция и профиль пусты, нечего скачивать.');
  try {
    triggerJsonDownload(JSON.stringify(payload, null, 2), `Kirokucho_FullBackup_${payload.exportedAt.slice(0, 10)}.json`);
    toast('Загрузка начата. Проверь скачанный JSON в разделе «Данные и импорт».', false,
      { label: 'Проверить файл', fn: () => $('verifyBackupFile').click() });
  } catch (e) {
    toast('Не удалось начать загрузку. Проверь настройки браузера.', true);
  }
};

async function verifyBackupFile(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  const uid = getBackupScopeUid();
  try {
    const data = JSON.parse(await file.text());
    if (!loaded || uid !== getBackupScopeUid()) return;
    const ts = Date.parse(data?.exportedAt);
    const current = KirokuEngine.buildFullBackupPayload({ ...currentBackupParams(), nowIso: data?.exportedAt });
    if (!(ts > 0 && ts <= Date.now()) || (!current.items.length && !hasLocalProfileData(prof)) ||
        JSON.stringify(data) !== JSON.stringify(current)) {
      return toast('Файл отличается от текущей копии. Возможно, данные уже изменились. Скачай свежий JSON и проверь его.', true);
    }
    if (!setManualBackupMeta(ts, current.items.length, uid)) {
      return toast('Файл совпадает. Браузер не смог запомнить дату проверки.', true);
    }
    refreshDataModalTimestamps();
    toast('Файл проверен. Коллекция и данные профиля совпадают.');
  } catch (error) {
    toast('Файл не читается. Выбери целую резервную копию JSON.', true);
  }
}

function getSavedImportMeta() {
  try { return JSON.parse(localStorage.getItem(getUidStorageKey('lastImportMeta')) || 'null'); } catch (e) { return null; }
}
function setSavedImportMeta(meta) {
  try {
    if (!meta) localStorage.removeItem(getUidStorageKey('lastImportMeta'));
    else localStorage.setItem(getUidStorageKey('lastImportMeta'), JSON.stringify(meta));
  } catch (e) {}
}

function hasLocalProfileData(profile) {
  return Boolean(profile.name || profile.bio || profile.avatar || profile.cover || profile.realName || profile.bday ||
    profile.customLists?.length || profile.favChars?.length || profile.bgAll || profile.showMyNotes ||
    profile.theme || profile.coverColor || profile.cardStyle || profile.customColor || profile.manualFolderName ||
    profile.acc || profile.cardSize || profile.cardView || profile.mood || profile.cloudRetrySettings);
}

function isCurrentBackupSnapshot(snapshot) {
  if (!loaded || !snapshot || snapshot.uid !== getBackupScopeUid() || snapshot.session !== _cloudSessionToken ||
      snapshot.tabVersion !== otherTabDataVersion || staleLocalSession === _cloudSessionToken) return false;
  const nowIso = new Date(snapshot.createdAt).toISOString();
  const current = KirokuEngine.buildFullBackupPayload({ ...currentBackupParams(), nowIso });
  return JSON.stringify(current, null, 2) === snapshot.json;
}

function clearRestoredItemDeletes(restored, uid) {
  if (!restored.length || uid !== getBackupScopeUid()) return;
  const ids = new Set();
  for (const it of restored) {
    ids.add(String(it.id));
    ids.add(uid + '_' + it.id);
    if (it._docId) ids.add(String(it._docId));
  }
  for (const id of ids) window._recentlyDeletedIds?.delete(id);
  if (!user.isLocal) {
    const pending = getPendingDeletes(uid).filter(id => ids.has(id));
    if (pending.length) removePendingDeletes(pending, uid);
    setExplicitEmptyDeletePending(uid, false);
  }
}

function importRecordLabel(it) {
  const id = it.tmdb || (it.mal && 'MAL ' + it.mal) || (it.aniId && 'AniList ' + it.aniId) || it.imdbId || it.mdId;
  return [it.title, it.year || 'год неизвестен', catLabel(it), it.format, id, !id && it.id && '№' + it.id].filter(Boolean).join(' · ');
}

function personalValuesLabel(it) {
  return [it.status, it.rating && '★ ' + it.rating, it.watchedEps && 'прогресс ' + it.watchedEps,
    it.rewatchCount && 'повторов ' + it.rewatchCount, KirokuEngine.formatCollectionDateInput(it.completedAt),
    ...Object.entries(it.criteria || {}).map(([name, value]) =>
      ({ story: 'сюжет', art: 'рисовка', music: 'музыка', chars: 'персонажи' }[name] || name) + ' ' + value)].filter(Boolean).join(' · ');
}

let savingReview = null;

async function reviewSyncVersions() {
  if (!loaded || !user || isAccountDeletionInProgress()) return;
  const { uid } = user;
  const session = _cloudSessionToken;
  const current = () => user?.uid === uid && session === _cloudSessionToken &&
    isCurrentStorageSession() && !isAccountDeletionInProgress();
  const review = readSyncReviews(uid)[0];
  if (!review || savingReview?.session === session) return setSync();
  const { item, reason } = review;
  const find = () => items.find(it => String(it.id) === String(item.id));
  const linked = () => items.find(it => it.confirmedLinks?.some(link => String(link.saved?.id) === String(item.id)));
  const original = find();
  const owner = linked();
  const target = original || owner;
  const returned = reason === 'deleted' && Boolean(original);
  const canRestore = !returned && !owner && !item.confirmedLinks?.length && !(original && reason === 'total');
  const sameTitle = returned && KirokuEngine.haveSharedExternalCatalogId(original, item)
    && !KirokuEngine.catalogIdentityConflict(original, item);
  const prior = JSON.stringify(target);
  const choice = el('select');
  choice.setAttribute('aria-label', 'Что сделать с сохранённой версией');
  choice.add(new Option('Выбери действие', ''));
  choice.add(new Option('Оставить всё как есть и убрать эту версию', 'dismiss'));
  if (reason === 'progress' && original && !isItemProgressLocked(original)) {
    choice.add(new Option('Применить только прогресс', 'progress'));
  } else if ((owner && !original) || sameTitle) {
    if (item.rating && item.rating !== target.rating) choice.add(new Option('Перенести оценку на основную карточку', 'rating'));
  } else if (canRestore) {
    choice.add(new Option(original ? 'Добавить как отдельный тайтл' : 'Восстановить в коллекции', 'restore'));
  }
  const action = await dlgOpen(() => {
    $('dlgTitle').textContent = 'Сравнить версии';
    $('dlgText').textContent = owner ? 'Запись объединили с другой. Чтобы вернуть её, отмени связь на основной карточке.'
      : !original ? 'Запись удалили, пока на другом устройстве меняли её данные.'
      : returned ? 'Запись уже вернулась в коллекцию. Сравни её с сохранённой версией.'
      : reason === 'progress' ? 'На двух устройствах указали разный прогресс.'
      : reason === 'total' ? 'На другом устройстве отмечено больше, чем указано всего (' +
        item.eps + ' ' + KirokuEngine.getProgressUnit(item) + '). Прогресс сохранён. Проверь общее количество в редакторе карточки.'
      : reason === 'manual' ? 'Во время редактирования карточку привязали к каталогу. Ручная версия осталась отдельно.'
      : 'Привязки различаются. Сведения о произведениях сохранены раздельно.';
    const box = el('div', 'import-preview-list');
    const show = (title, it) => {
      const row = el('div', 'import-decision');
      row.append(el('b', null, title), el('span', null, importRecordLabel(it)),
        el('span', null, personalValuesLabel(it) + (it.fav ? ' · В избранном' : '')));
      if (reason === 'manual' && it.description) row.append(el('span', null, it.description));
      if (it.myNote) row.append(el('span', null, it.myNote));
      box.append(row);
    };
    if (target) show('В коллекции', target);
    show('Сохранено в этом браузере', item);
    const download = el('button', 'btn btn-s', 'Скачать сохранённую версию');
    download.type = 'button';
    download.onclick = () => {
      if (current()) triggerJsonDownload(JSON.stringify(KirokuEngine.buildFullBackupPayload({ items: [item] }).items, null, 2), 'Tracker-version.json');
    };
    const controls = el('div', 'import-decision');
    controls.style.marginTop = '10px';
    controls.append(choice, download);
    $('dlgBody').replaceChildren(box, controls);
    $('dlgOk').disabled = true;
    choice.onchange = () => { $('dlgOk').disabled = !choice.value; };
  }, 'Подтвердить', false, () => choice.value);
  if (!action || !current()) return;
  if (savingReview?.session === session || !Array.from(choice.children).some(option => option.value === action) ||
      find() !== original || linked() !== owner || prior !== JSON.stringify(target) ||
      JSON.stringify(readSyncReviews(uid)[0]) !== JSON.stringify(review)) {
    setSync();
    return toast('Данные изменились. Сравни версии ещё раз.', true);
  }
  if (action !== 'dismiss') {
    let updated = target;
    if (action === 'restore') {
      updated = fix({ ...item, id: original ? newId() : item.id });
      clearRestoredItemDeletes([updated], uid);
      items.push(updated);
    } else if (action === 'rating') {
      target.rating = item.rating;
    } else if (action === 'progress') {
      KirokuEngine.setWatchedEps(original, item.watchedEps);
    }
    // Решение и ожидающая отправки запись уже переживут перезагрузку после
    // локального сохранения. Не предлагаем применить решение ещё раз, пока ждём сеть.
    const expected = KirokuEngine.snapshotItemFields(updated);
    const pending = { session };
    savingReview = pending;
    const resolve = () => {
      if (!current() || savingReview !== pending) return;
      const live = items.find(it => String(it.id) === String(expected.id));
      if (!live || KirokuEngine.changedItemFields(live, expected).length) return;
      // Ошибка очистки списка не должна прерывать отправку уже сохранённой записи.
      try { saveSyncReviews(uid, [], review); } catch (e) { return; }
      savingReview = null;
      setSync();
    };
    try {
      const saved = await batchSaveItems([updated], { onLocalSaved: resolve });
      if (!current()) return;
      if (saved.synced && !user.isLocal) resolve();
      refresh();
      if (savingReview === pending) toast('Версия осталась в списке для сравнения.', true);
    } finally {
      if (savingReview === pending) savingReview = null;
    }
    return;
  }
  saveSyncReviews(uid, [], review);
  setSync();
}

function describeImportUpdate(before, after) {
  if (!before) return 'Дополнить данные';
  const changes = [];
  if (before.status !== after.status) changes.push(before.status + ' → ' + after.status);
  if (Number(before.watchedEps || 0) !== Number(after.watchedEps || 0)) changes.push('прогресс ' + (before.watchedEps || 0) + ' → ' + after.watchedEps);
  if (before.rating !== after.rating && after.rating) changes.push('оценка ' + after.rating);
  if (before.completedAt !== after.completedAt && after.completedAt) changes.push('дата ' + KirokuEngine.formatCollectionDateInput(after.completedAt));
  if (before.rewatchCount !== after.rewatchCount && after.rewatchCount) changes.push('повторов ' + after.rewatchCount);
  if (JSON.stringify(before.criteria || {}) !== JSON.stringify(after.criteria || {})) changes.push('оценки по критериям');
  if (before.myNote !== after.myNote) changes.push('заметка');
  if (!!before.fav !== !!after.fav) changes.push('избранное');
  if (JSON.stringify(before.lists || []) !== JSON.stringify(after.lists || [])) changes.push('подборки');
  return changes.join(', ') || 'Дополнительные данные карточки';
}

let importInProgress = false;
let otherTabDataVersion = 0;
let staleLocalSession = -1;
let staleProfileSession = -1;
window.onLocalTabReconciled = () => {
  otherTabDataVersion++;
  if (staleProfileSession !== _cloudSessionToken) staleLocalSession = -1;
};
const staleTabMessage = 'В другой вкладке изменились данные. Сохрани незаписанные правки и обнови страницу.';
window.addEventListener('storage', event => {
  const uid = getBackupScopeUid();
  if (!event.key || ['items_' + uid, 'items_' + uid + '_meta', 'prof_' + uid].includes(event.key)) {
    otherTabDataVersion++;
    if (loaded && user?.isLocal) {
      // Пока свежая копия не получена целиком, не разрешаем заменять её
      // из устаревшего предпросмотра. Профиль сверяется отдельно.
      if (event.key !== 'items_' + uid + '_meta') staleLocalSession = _cloudSessionToken;
      if (!event.key || event.key === 'prof_' + uid) staleProfileSession = _cloudSessionToken;
      if (event.key === 'items_' + uid + '_meta') window.scheduleLocalTabRefresh?.();
    }
  }
});

// Проверяем исходные значения до fix(), пока видны дроби, отрицательные
// числа и противоречия между прогрессом пользователя и данными источника.
function prepareImportItem(candidate) {
  const x = { ...candidate };
  if (x.rating === 0 || x.rating === '0') x.rating = '';
  if (x.year === 0 || x.year === '0') x.year = '';
  const errors = KirokuEngine.validateEditorNumbers(x);
  if (errors.watchedEps && !errors.eps && !KirokuEngine.validateEditorNumbers({ watchedEps: x.watchedEps }).watchedEps) {
    // При расхождении оставляем реальный прогресс, общее число нужно уточнить.
    delete errors.watchedEps;
    errors.eps = 'Проверь общее количество.';
  }
  for (const key of ['year', 'rating', 'extRating']) {
    if (errors[key]) x[key] = '';
    else if (x[key] != null) x[key] = String(x[key]).trim().replace(',', '.');
  }
  for (const key of ['eps', 'watchedEps', 'vols', 'dur', 'rewatchCount']) {
    if (errors[key]) x[key] = 0;
    else if (x[key] != null) x[key] = Number(String(x[key]).replace(',', '.'));
  }
  if (Object.keys(errors).length || x._invalidNumbers) {
    x._invalidNumbers = true;
    x.needsReview = true;
  }
  return fix(x);
}

async function previewAndExecuteImport(rawCandidates, sourceName, fileFingerprint = '', replaceAll = false, profBackup = null, info = {}) {
  if (importInProgress) return toast('Дождись завершения предыдущего импорта.', true);
  if (!loaded || !user) return toast('Дождись загрузки коллекции.', true);
  const uid = getBackupScopeUid();
  const session = _cloudSessionToken;
  if (staleLocalSession === session) return toast(staleTabMessage, true);
  const sameSession = () => loaded && uid === getBackupScopeUid() && session === _cloudSessionToken;
  const table = info.table;
  let total, valid, invalidNumbers, unsafeFields, skipped;
  function setSource(rows) {
    total = Math.max(Number(table?.total ?? info.total) || 0, rows?.length || 0);
    valid = Array.isArray(rows) ? rows.filter(x => x && !x.deleted && typeof x.title === 'string' && x.title.trim()) : [];
    invalidNumbers = valid.filter(x => x._invalidNumbers).length;
    unsafeFields = info.invalidFields > 0 || invalidNumbers > 0 || Boolean(info.incomplete);
    skipped = total - valid.length;
  }
  setSource(rawCandidates);
  const profileOnly = !total && info.backup && profBackup && !replaceAll &&
    Object.keys(KirokuEngine.buildBackupProfilePatch(prof, profBackup, true)).length > 0;
  if (!valid.length && !profileOnly && !table?.hasHeader && !info.online) {
    return toast('Нет подходящих записей. Проверь файл. Коллекция не изменена.', true);
  }
  const isBackup = Boolean(info.cache || info.backup || profBackup || replaceAll || sourceName === 'JSON-бэкап');
  const sameFileWarn = fileFingerprint && getSavedImportMeta()?.fingerprint === fileFingerprint
    ? 'Этот файл уже загружался. Проверь совпадения.\n' : '';
  const preReplaceSnapshot = preparePreOperationJsonSnapshot('import_replace');
  const expectedRevision = user.isLocal ? null : getCloudSyncMeta(uid).colRev;
  const originalById = new Map(items.map(it => [String(it.id), it]));
  let overrideCategory = '';
  let updateMatches = false;
  let restoreProfile = false;
  let effectiveReplaceAll = Boolean(replaceAll);
  const choices = new Map(), preferences = new Map();
  let categoryPlan = KirokuEngine.planImportCategory(valid, overrideCategory);
  const runDiffForMode = isReplace => KirokuEngine.computeImportDiffSummary({
    choices, preferences,
    rawCandidates: categoryPlan.rows,
    currentItems: items,
    replaceAll: isReplace,
    preserveEntries: isBackup,
    createFastDuplicateIndexFn: createFastDuplicateIndex,
    findDuplicateMatchFn: findDuplicateMatch,
    mergeTwoDuplicateItemsFn: mergeTwoDuplicateItems
  });
  let diff;
  const canToggleReplaceMode = Boolean(items.length && isBackup && !info.cache && !profileOnly);
  let onNetChangeHandler = null;
  const confirmed = await dlgOpen(() => {
    const body = $('dlgBody');
    body.replaceChildren();

    const modeWrap = el('div');
    const massReplaceBlockSlot = el('div');
    const snapshotSlot = el('div');
    const catRow = el('div', 'row');
    catRow.style.cssText = 'justify-content:space-between;background:var(--inp);padding:8px 10px;border-radius:var(--radius-sm);border:1px solid var(--bd);font-size:13px';
    const catLbl = el('span', null, 'Категория записей:');
    const catSel = el('select');
    catSel.style.cssText = 'padding:5px 10px;font-size:13px';
    catSel.setAttribute('aria-label', 'Категория записей');
    [
      ['', 'Как в источнике'],
      ['Аниме', 'Все записи → Аниме'],
      ['Фильм', 'Все записи → Фильмы'],
      ['Сериал', 'Все записи → Сериалы'],
      ['Манга', 'Все записи → Манга'],
      ['Ранобэ', 'Все записи → Ранобэ']
    ].forEach(([val, txt]) => catSel.add(new Option(txt, val)));
    const detachRow = el('label', 'data-auto-backup-opt');
    const detachCheck = el('input');
    detachCheck.type = 'checkbox';
    detachCheck.id = 'importDetachCatalog';
    const detachText = el('span');
    detachRow.append(detachCheck, detachText);
    detachCheck.onchange = () => paintImportPreviewState();
    const resetDecisions = () => {
      categoryPlan = KirokuEngine.planImportCategory(valid, overrideCategory);
      detachCheck.checked = false;
      choices.clear();
      preferences.clear();
      updateCheck.checked = updateMatches = false;
      paintImportPreviewState();
    };
    catSel.id = 'importCategory';
    catSel.value = overrideCategory;
    catSel.onchange = () => {
      overrideCategory = catSel.value;
      resetDecisions();
    };
    catRow.append(catLbl, catSel);

    const updateRow = el('label', 'data-auto-backup-opt');
    const updateCheck = el('input');
    updateCheck.type = 'checkbox';
    updateCheck.id = 'importUpdateMatches';
    const updateText = el('span');
    updateRow.append(updateCheck, updateText);
    updateCheck.onchange = () => {
      updateMatches = updateCheck.checked;
      paintImportPreviewState();
    };

    const profileRow = el('label', 'data-auto-backup-opt');
    const profileCheck = el('input');
    profileCheck.type = 'checkbox';
    profileCheck.id = 'importRestoreProfile';
    profileRow.append(profileCheck, el('span', null,
      'Восстановить профиль и оформление из файла. Имя, описание, дата рождения, картинки, избранные персонажи и настройки будут заменены.'));
    profileCheck.onchange = () => {
      restoreProfile = profileCheck.checked;
      paintImportPreviewState();
    };

    const options = el('div', 'import-options');
    if (table) {
      const reload = () => {
        setSource(table.jsonCandidates ? applyTableScale(table.jsonCandidates, table, true) : parseKinopoiskContent(table.text, table));
        resetDecisions();
      };
      if (table.hasHeader != null) {
        const label = el('label', 'data-auto-backup-opt');
        const header = el('input');
        header.id = 'importHasHeader';
        header.type = 'checkbox';
        header.checked = table.hasHeader;
        header.onchange = () => { table.header = header.checked; reload(); };
        label.append(header, el('span', null, 'Первая строка содержит заголовки'));
        options.append(label);
      }
      const label = el('label', 'row');
      const scale = el('select');
      scale.id = 'importRatingScale';
      scale.add(new Option('Из 10', '10'));
      scale.add(new Option('Из 5 → из 10', '5'));
      scale.value = String(table.scale);
      scale.onchange = () => { table.scale = Number(scale.value); reload(); };
      label.append(el('span', null, 'Мои оценки'), scale);
      options.append(label);
    }
    const listWrap = el('div', 'import-preview-list');
    listWrap.tabIndex = 0;
    let syncModeBtnsFn = null;
    let showNew = 60, showMatches = 25;
    const paintImportPreviewState = () => {
      diff = runDiffForMode(effectiveReplaceAll);
      const massStatus = effectiveReplaceAll ? getMassReplaceAvailability() : { available: true };
      const massBlocked = effectiveReplaceAll && !massStatus.available;
      const unsafe = effectiveReplaceAll && (skipped > 0 || unsafeFields || !diff.toAdd.length || diff.toAdd.length !== total);
      const changeCount = !effectiveReplaceAll && updateMatches ? diff.enrichedExisting.length : 0;
      const repeats = diff.duplicates.filter(d => d.batch).length;
      const noChanges = !diff.toAdd.length && !changeCount && !restoreProfile;
      updateRow.style.display = !effectiveReplaceAll && diff.enrichedExisting.length ? 'flex' : 'none';
      updateText.textContent = 'Обновить совпадения (' + diff.enrichedExisting.length + '). Могут измениться статус, прогресс, заметки и оценки.';
      const lines = [
        effectiveReplaceAll ? `⚠ Сейчас в коллекции ${items.length}. После замены останется ${diff.toAdd.length}.` : sameFileWarn,
        profileOnly ? 'В файле есть только профиль. Текущие записи сохранятся.' :
          info.online ? 'Получено — ' + total + '. Распознано — ' + valid.length + '. Не загружено — ' + skipped + '.' : 'Всего записей — ' + total,
        info.incomplete || '',
        diff.skippedMatches ? 'Без выбора будут пропущены спорные записи — ' + diff.skippedMatches + '.' : '',
        diff.decisions.some(d => d.options) ? 'Выбери совпадение ниже. Для изменения коллекции включи «Обновить совпадения».' : '',
        info.invalidFields ? 'В некоторых записях есть ошибки в полях. Проверь их перед добавлением.' : '',
        invalidNumbers ? `Некорректные числа в записях (${invalidNumbers}) пропущены. Проверь эти записи в разделе «Разобрать».` : '',
        skipped && !info.online ? `Не прочитано — ${skipped}. ${(info.rejected || []).slice(0, 3).join(', ')}` : '',
        unsafe ? 'Замена заблокирована. Можно только добавить прочитанные записи.' : '',
        !effectiveReplaceAll && !profileOnly ? `Добавится — ${diff.toAdd.length}. Обновится — ${changeCount}. Совпадений — ${diff.duplicates.length - repeats}.` : '',
        repeats ? 'Повторов в файле — ' + repeats + '.' : '',
        diff.reviewList.length ? 'На разбор — ' + diff.reviewList.length : '',
        profBackup?.customLists?.length && !noChanges ? 'Подборки из файла дополнят текущие.' : ''
      ];
      $('dlgTitle').textContent = effectiveReplaceAll ? '⚠ Замена коллекции' : 'Импорт · ' + sourceName;
      $('dlgText').textContent = lines.filter(Boolean).join('\n');
      const okBtn = $('dlgOk');
      const conflicts = categoryPlan.conflicts;
      detachRow.style.display = conflicts ? 'flex' : 'none';
      detachText.textContent = conflicts
        ? 'Импортировать без несовместимых привязок к каталогу (записей — ' + conflicts +
          '). Данные этих привязок, включая сведения о сезонах, не перенесутся. Чтобы их сохранить, выбери «Как в источнике».'
        : '';
      okBtn.disabled = massBlocked || unsafe || noChanges || Boolean(conflicts && !detachCheck.checked);
      okBtn.title = massBlocked ? massStatus.shortReason : '';
      okBtn.textContent = effectiveReplaceAll
        ? (okBtn.disabled ? 'Замена недоступна' : `Заменить ${items.length} на ${diff.toAdd.length}`)
        : (noChanges ? 'Нет изменений' : !diff.toAdd.length && !changeCount ? 'Восстановить профиль' : `Применить (${diff.toAdd.length + changeCount})`);
      okBtn.className = 'btn' + (effectiveReplaceAll ? ' btn-d' : '');

      massReplaceBlockSlot.replaceChildren();
      snapshotSlot.replaceChildren();
      if (massBlocked) {
        const blockedEl = createMassReplaceBlockedNoticeElement(
          massStatus,
          preReplaceSnapshot,
          canToggleReplaceMode ? () => {
            effectiveReplaceAll = false;
            if (syncModeBtnsFn) syncModeBtnsFn();
            paintImportPreviewState();
          } : null
        );
        if (blockedEl) massReplaceBlockSlot.append(blockedEl);
      } else if (effectiveReplaceAll && preReplaceSnapshot && preReplaceSnapshot.available) {
        const offerEl = createPreOpSnapshotOfferElement(preReplaceSnapshot);
        if (offerEl) snapshotSlot.append(offerEl);
      }

      const scroll = listWrap.scrollTop;
      listWrap.replaceChildren();
      for (const decision of diff.decisions) {
        const { index, cand, options, conflicts, before, batch, preference, choice } = decision;
        const row = el('div', 'import-decision');
        const select = el('select');
        select.id = (options ? 'importMatch' : 'importValues') + index;
        const label = el('label', null, '№' + (index + 1) + ' · ' + importRecordLabel(cand) + ' · ' +
          (options ? 'Выбери совпадение' : 'Различаются значения (' + conflicts.join(', ') + ')'));
        label.htmlFor = select.id;
        row.append(label);
        if (options) {
          row.append(el('div', 'meta', personalValuesLabel(cand)));
          select.add(new Option('Пропустить эту запись', ''));
          for (const option of options) {
            select.add(new Option((option.key.startsWith('row:') ? 'Из файла · ' : '') + importRecordLabel(option.it), option.key));
          }
        } else {
          row.append(el('div', 'meta', (batch ? 'Первая запись · ' : 'В коллекции · ') + personalValuesLabel(before)),
            el('div', 'meta', 'Из файла · ' + personalValuesLabel(cand)));
          select.add(new Option(batch ? 'Оставить значения первой записи' : 'Оставить свои значения', 'keep'));
          select.add(new Option('Взять значения из этой строки', 'incoming'));
        }
        select.add(new Option('Добавить отдельно', 'add'));
        select.value = options ? choice || '' : preference;
        select.onchange = () => {
          if (options) {
            choices.set(index, select.value);
            preferences.delete(index);
          } else preferences.set(index, select.value);
          paintImportPreviewState();
          $(select.id)?.focus?.({ preventScroll: true });
        };
        row.append(select);
        listWrap.append(row);
      }
      if (!diff.toAdd.length && !diff.duplicates.length && !diff.decisions.length) {
        listWrap.append(el('div', 'meta', 'В файле не найдено подходящих записей.'));
      } else {
        const more = (label, expand) => {
          const btn = el('button', 'btn btn-s', label);
          btn.type = 'button';
          btn.onclick = () => { expand(); paintImportPreviewState(); };
          listWrap.append(btn);
        };
        diff.toAdd.slice(0, showNew).forEach(x => {
          const r = el('div', 'row'); r.style.justifyContent = 'space-between';
          r.append(
            el('b', null, `＋ ${x.title} (${x.year || '—'}, ${catLabel(x)})` + (x.rating ? " · ★ " + x.rating : "")),
            el('span', x.needsReview ? 'review-badge' : 'chip', x.needsReview ? `📥 На разбор (${x.status})` : x.status)
          );
          listWrap.append(r);
        });
        if (diff.toAdd.length > showNew) more('Ещё новые записи · осталось ' + (diff.toAdd.length - showNew), () => { showNew += 100; });
        const changing = new Set(diff.enrichedExisting);
        diff.duplicates.slice(0, showMatches).forEach(({ existing, batch }) => {
          const r = el('div', 'import-preview-entry');
          const possible = changing.has(existing);
          const label = possible ? (updateMatches ? 'Изменится' : 'Без изменений') :
            (batch ? 'Повтор в файле' : 'Без изменений');
          r.append(el('b', null, `${label} · ${importRecordLabel(existing)}`));
          if (possible) r.append(el('div', 'meta', (updateMatches ? '' : 'При обновлении — ') +
            describeImportUpdate(originalById.get(String(existing.id)), existing)));
          listWrap.append(r);
        });
        if (diff.duplicates.length > showMatches) more('Показать ещё совпадения · осталось ' + (diff.duplicates.length - showMatches), () => { showMatches += 100; });
      }
      listWrap.scrollTop = scroll;
    };

    if (canToggleReplaceMode) {
      modeWrap.className = 'import-mode-switch';
      const optAdd = el('button', 'btn btn-s', '➕ Добавить недостающие');
      const optReplace = el('button', 'btn btn-s', '⚠ Заменить всю коллекцию');
      optAdd.type = 'button';
      optReplace.type = 'button';
      syncModeBtnsFn = () => {
        optAdd.setAttribute('aria-pressed', String(!effectiveReplaceAll));
        optReplace.setAttribute('aria-pressed', String(effectiveReplaceAll));
        optAdd.classList.toggle('on', !effectiveReplaceAll);
        optReplace.classList.toggle('on', effectiveReplaceAll);
      };
      optAdd.onclick = () => {
        if (!effectiveReplaceAll) return;
        effectiveReplaceAll = false;
        syncModeBtnsFn();
        paintImportPreviewState();
      };
      optReplace.onclick = () => {
        if (effectiveReplaceAll) return;
        effectiveReplaceAll = true;
        syncModeBtnsFn();
        paintImportPreviewState();
      };
      syncModeBtnsFn();
      modeWrap.append(optAdd, optReplace);
      body.append(modeWrap);
    }

    body.append(massReplaceBlockSlot, snapshotSlot, updateRow);
    if (profBackup) body.append(profileRow);
    if (!profileOnly) body.append(catRow, detachRow, options, listWrap);
    paintImportPreviewState();
    onNetChangeHandler = () => paintImportPreviewState();
    window.addEventListener('online', onNetChangeHandler);
    window.addEventListener('offline', onNetChangeHandler);
  }, 'Применить', effectiveReplaceAll, () => !$('dlgOk').disabled).finally(() => {
    if (onNetChangeHandler) {
      window.removeEventListener('online', onNetChangeHandler);
      window.removeEventListener('offline', onNetChangeHandler);
      onNetChangeHandler = null;
    }
  });

  if (!confirmed) return;
  replaceAll = effectiveReplaceAll;
  const { toAdd, reviewList } = diff;
  const updates = !replaceAll && updateMatches ? diff.enrichedExisting : [];
  if (replaceAll && (skipped || unsafeFields || !toAdd.length || toAdd.length !== total)) {
    return toast('Замена отменена. Для неё нужно прочитать файл целиком.', true);
  }
  if (!toAdd.length && !updates.length && !restoreProfile) return;
  const sameCollection = () => sameSession() && isCurrentBackupSnapshot(preReplaceSnapshot);
  const staleMessage = 'Коллекция или профиль изменились. Обнови страницу и открой файл заново.';
  if (!sameCollection()) return toast(staleMessage, true);
  if (importInProgress) return toast('Уже выполняется импорт.', true);
  importInProgress = true;
  try {
    const batchId = 'imp_' + Date.now();
    const usedIds = new Set(replaceAll ? [] : originalById.keys());
    const itemIds = new Map();
    for (const { cand, existing } of diff.duplicates) {
      if (cand.id && existing.id) itemIds.set(String(cand.id), String(existing.id));
    }
    const manualReview = new Set();
    const finalAdd = toAdd.map(x => {
      let id = Number(x.id);
      if (!Number.isSafeInteger(id) || id <= 0) id = 0;
      while (!id || usedIds.has(String(id))) id = newId();
      usedIds.add(String(id));
      if (x.id) itemIds.set(String(x.id), String(id));
      const cleaned = fix({
        ...x, id, _docId: uid + '_' + id,
        importBatchId: batchId, importSource: sourceName, cardSource: x.cardSource || x.src || sourceName
      });
      if (x.needsReview || x._knownStatusFromImport === false || x._invalidNumbers) manualReview.add(id);
      delete cleaned._invalidNumbers;
      delete cleaned._knownStatusFromImport;
      return cleaned;
    });
    const profilePatch = KirokuEngine.buildBackupProfilePatch(prof, profBackup, restoreProfile, itemIds);
    const changeProfile = Object.keys(profilePatch).length > 0;
    if (replaceAll) {
      const status = getMassReplaceAvailability();
      if (!status.available) return toast(status.toastMessage, true);
      if (!finalAdd.length || finalAdd.length !== total || usedIds.size !== total) {
        return toast('Не все записи удалось подготовить. Замена отменена.', true);
      }
    }

    if (replaceAll || updates.length || (restoreProfile && (preReplaceSnapshot.itemCount || hasLocalProfileData(prof)))) {
      setDataSyncStatusBox('info', 'Сохраняю и проверяю снимок перед изменениями…', true);
      if (!replaceAll) preReplaceSnapshot.operationKey = 'import_merge';
      const saved = await persistPreOpSnapshotToSafetyCache(preReplaceSnapshot);
      if (!sameSession()) return;
      if (!saved) {
        if (!sameCollection()) return toast(staleMessage, true);
        return toast('Импорт остановлен. Не удалось проверить страховочный снимок. Освободи место в браузере.', true,
          { label: 'Скачать JSON', fn: () => downloadPreOpJsonSnapshot(preReplaceSnapshot) });
      }
      if (!sameCollection()) return toast(staleMessage, true);
    }

    let deferred = false;
    if (replaceAll && !user.isLocal) {
      const status = getMassReplaceAvailability();
      if (!status.available) return toast(status.toastMessage, true);
      setDataSyncStatusBox('info', 'Проверяю версию коллекции в облаке и сохраняю замену…', true);
      try {
        const saved = await runSerializedChunkWrite(uid, finalAdd, {
          expectedRevision, expectedCount: preReplaceSnapshot.itemCount, sameCollection,
          throwOnError: true, transactionalChunkReplace: true
        });
        if (!saved) throw KirokuEngine.cloudImportConflict();
      } catch (error) {
        if (!sameSession()) return;
        let message = 'Облако не подтвердило замену. Сверь коллекцию перед повторной попыткой.';
        if (error?.code === 'import-conflict') {
          message = 'Облако и снимок расходятся. Нажми «Сверить с облаком» и открой файл заново.';
        } else if (error?.code === 'permission-denied') {
          message = 'Облако отказало в доступе. Замена остановлена. Сохрани снимок и сообщи владельцу сайта.';
        }
        return toast(message, true, { label: 'Скачать снимок', fn: () => downloadPreOpJsonSnapshot(preReplaceSnapshot) });
      }
      if (!sameSession()) return;
      if (!sameCollection()) return toast('Во время записи данные изменились. Сверь коллекцию с облаком. Предыдущий снимок сохранён.', true);
    }

    // Не сбрасываем несвязанные отложенные удаления и не трогаем чужие профили.
    clearRestoredItemDeletes(finalAdd, uid);
    if (replaceAll) {
      items = finalAdd;
    } else {
      const changed = new Map(updates.map(x => [String(x.id), x]));
      items = items.map(it => changed.get(String(it.id)) || it).concat(finalAdd);
    }
    let profileWrite = true;
    let localSaved = true;
    if (changeProfile) {
      Object.assign(prof, profilePatch);
      profPaint();
      profCloud();
      profileWrite = profSaveLocal(true);
    }
    if (finalAdd.length || updates.length) {
      if (replaceAll || user.isLocal) {
        localSaved = await flushLocalItemsNow({ allowSafetyShrink: replaceAll });
      } else {
        // Добавление остаётся доступным без сети. Сначала сохраняем локальные изменения.
        try {
          const result = await batchSaveItems([...finalAdd, ...updates]);
          deferred = !result.synced;
          localSaved = result.localSaved;
        } catch (error) {
          deferred = true;
          if (sameSession()) localSaved = await flushLocalItemsNow();
        }
      }
    }
    const profileSaved = await profileWrite;
    if (!sameSession()) return;
    refresh();
    hideModalElement('dataModal');
    if (localSaved === false || profileSaved === false) {
      const notice = replaceAll && !user.isLocal ? 'Замена в облаке подтверждена. ' : '';
      return toast(notice + 'Не удалось сохранить все данные в браузере. До закрытия вкладки скачай JSON и освободи место.', true,
        { label: 'Скачать JSON', fn: () => { if (sameSession()) window.exportData(); } });
    }
    if (finalAdd.length || updates.length) {
      setSavedImportMeta({ batchId, source: sourceName, count: finalAdd.length, fingerprint: fileFingerprint, ts: Date.now() });
    }
    const message = [
      replaceAll ? `Коллекция заменена. Тайтлов — ${finalAdd.length}.` : profileOnly ? '' : `Добавлено — ${finalAdd.length}. Обновлено — ${updates.length}.`,
      restoreProfile && changeProfile ? 'Профиль восстановлен.' : '',
      reviewList.length ? 'На разбор — ' + reviewList.length + '.' : '',
      diff.skippedMatches ? 'Пропущено спорных записей — ' + diff.skippedMatches + '.' : '',
      deferred ? 'Данные сохранены локально. Нужна синхронизация.' : ''
    ];
    toast(message.filter(Boolean).join(' '));

    if (!isBackup) {
      const unlinkedNew = finalAdd.filter(i => !manualReview.has(i.id) && !KirokuEngine.hasManualOrigin(i) && !hasExternalCatalogId(i));
      if (unlinkedNew.length) setTimeout(() => {
        if (sameSession()) startCatalogLinkingForList(unlinkedNew, false);
      }, 900);
    }
  } finally {
    importInProgress = false;
    if (sameSession()) setDataSyncStatusBox('', '');
  }
}
window.previewAndExecuteImport = previewAndExecuteImport;

// Только явно перечисленные поля можно перенести из файла в рабочую коллекцию.
async function previewJsonBackup(raw, fp) {
  const { rows } = KirokuEngine.inspectImportJson(raw);
  const profBackup = raw.profile && typeof raw.profile === 'object' && !Array.isArray(raw.profile) ? raw.profile : null;
  const rejected = [];
  const seenIds = new Set();
  let invalidFields = 0;
  const candidates = rows.map((x, index) => {
    const id = Number(x?.id);
    const duplicateId = id > 0 && seenIds.has(id);
    if (!x || x.deleted || typeof x.title !== 'string' || !x.title.trim() || duplicateId ||
        (x.category != null && typeof x.category !== 'string')) {
      rejected.push('#' + (index + 1) + (duplicateId ? ' — одинаковый номер' : ' — неверная запись'));
      return null;
    }
    if (id > 0) seenIds.add(id);
    const wasFavStatus = x.status === 'Любимое';
    const knownStatus = wasFavStatus
      ? KirokuEngine.readLegacyFavoriteStatus(x, STATS)
      : (STATS.includes(x.status) ? x.status : '');
    const unknownCategory = !CATS.includes(x.category) && !['Кино', 'Манхва', 'Маньхуа', 'Додзинси'].includes(x.category);
    const resolvedStatus = knownStatus || 'В планах';
    const isDone = KirokuEngine.hasCompletedItem({ status: resolvedStatus });
    const compTs = isDone ? KirokuEngine.parseCollectionDate(x.completedAt) : 0;
    const badDate = isDone && x.completedAt && x.completedAt !== '0' && !compTs;
    const badId = ['id', 'mal', 'aniId', 'shikiId', 'kitsuId'].some(key => {
      const value = x[key];
      return value != null && value !== '' && (!['number', 'string'].includes(typeof value) ||
        !Number.isSafeInteger(Number(value)) || Number(value) < 0);
    });
    const badCriteria = x.criteria != null && (typeof x.criteria !== 'object' || Array.isArray(x.criteria) ||
      Object.values(x.criteria).some(n => !Number.isInteger(Number(n)) || Number(n) < 1 || Number(n) > 10));
    const badText = ['titleEn', 'titleOrig', 'myNote', 'poster', 'romaji', 'alt'].some(k => x[k] != null && typeof x[k] !== 'string');
    const badLists = ['tags', 'lists'].some(k => x[k] != null && (!Array.isArray(x[k]) || x[k].some(v => typeof v !== 'string')));
    const badFlags = ['fav', 'pin', 'needsReview', 'skipAutoMatch', 'isManual', 'volsCleared']
      .some(key => x[key] != null && ![true, false, 0, 1].includes(x[key]));
    if (badText || badLists || badFlags || badId) {
      rejected.push('#' + (index + 1) + ' — проверь номер, текст, списки и отметки');
      return null;
    }
    const needsCheck = unknownCategory || !knownStatus || badDate || badCriteria;
    if (needsCheck) invalidFields++;
    const catVal = x.category === 'Кино' ? 'Фильм' : x.category === 'Мультфильм' ? 'Мультфильм' : (x.category === 'Манхва' || x.category === 'Маньхуа' || x.category === 'Додзинси') ? 'Манга' : CATS.includes(x.category) ? x.category : 'Фильм';
    const subK = x.category === 'Манхва' ? 'Манхва' : x.category === 'Маньхуа' ? 'Маньхуа' : x.category === 'Додзинси' ? 'Додзинси' : (x.subKind || (MANGA_SUBKINDS.includes(x.kind) ? x.kind : (catVal === 'Манга' ? 'Манга' : '')));
    const manual = KirokuEngine.isManualTitleItem({ ...x, isManual: x.isManual == null ? undefined : !!x.isManual });
    const manualOrigin = manual || KirokuEngine.hasManualOrigin(x);
    const row = prepareImportItem({
      id: Number.isSafeInteger(Number(x.id)) && Number(x.id) > 0 ? Number(x.id) : 0,
      title: String(x.title || '').trim(),
      category: catVal,
      subKind: subK,
      status: resolvedStatus,
      needsReview: Boolean(x.needsReview || needsCheck),
      fav: !!(x.fav || wasFavStatus),
      isAdult: Boolean(x.isAdult),
      completedAt: compTs,
      lastCompletedAt: isDone && compTs ? KirokuEngine.parseCollectionDate(x.lastCompletedAt) : 0,
      rewatchCount: x.rewatchCount ?? 0,
      poster: x.poster || '',
      posterFallbacks: Array.isArray(x.posterFallbacks) ? x.posterFallbacks.filter(Boolean).slice(0, 6) : [],
      banner: x.banner || '',
      ...(KirokuEngine.isRasterBase64DataUrl(x.badgeCharImg, 1) ? {
        badgeCharImg: x.badgeCharImg,
        badgeCharName: typeof x.badgeCharName === 'string' ? x.badgeCharName : ''
      } : {}),
      year: x.year || '', endYear: x.endYear || '', endDate: x.endDate || '',
      rating: x.rating || '',
      extRating: x.extRating || '', extSrc: x.extSrc || '', description: x.description || '',
      cardSource: manualOrigin ? 'Вручную' : KirokuEngine.cardSourceLabel(x),
      ...KirokuEngine.readVideoLinks(x),
      titleEn: x.titleEn || '', romaji: x.romaji || '', titleOrig: x.titleOrig || '',
      alt: x.alt || '', author: x.author || '', studio: x.studio || '', cast: x.cast || '', source: x.source || '',
      trailerId: x.trailerId || '',
      ongoing: !!x.ongoing, upcoming: !!x.upcoming, releaseStatus: x.releaseStatus || '',
      tags: Array.isArray(x.tags) ? x.tags.filter(t => typeof t === 'string') : [], lists: Array.isArray(x.lists) ? x.lists.filter(t => typeof t === 'string') : [], recBy: x.recBy || '',
      pin: !!x.pin, archived: false, skipAutoMatch: !!x.skipAutoMatch, isManual: manual,
      ...(manualOrigin && typeof x.countries === 'string' ? { countries: x.countries } : {}),
      ...(manualOrigin && Number.isSafeInteger(x.bindingUpdatedAt) && x.bindingUpdatedAt > 0 ? { bindingUpdatedAt: x.bindingUpdatedAt } : {}),
      ...(manualOrigin && Number.isSafeInteger(x.progressUpdatedAt) && x.progressUpdatedAt > 0 ? { progressUpdatedAt: x.progressUpdatedAt } : {}),
      eps: x.eps ?? 0, watchedEps: x.watchedEps ?? 0, vols: x.vols ?? 0,
      ...(x.volsCleared && !Number(x.vols) ? { volsCleared: true } : {}),
      format: x.format || '', aniId: +x.aniId || 0, mal: +x.mal || 0, shikiId: +x.shikiId || 0,
      ...(x.kitsuId && KirokuEngine.isAnimeRecord(x) ? { kitsuId: +x.kitsuId } : {}),
      franchiseKey: typeof x.franchiseKey === 'string' ? x.franchiseKey : '',
      tmdbCollectionId: typeof x.tmdbCollectionId === 'string' || typeof x.tmdbCollectionId === 'number' ? String(x.tmdbCollectionId) : '',
      relatedIds: Array.isArray(x.relatedIds) ? x.relatedIds.filter(v => typeof v === 'string' || typeof v === 'number') : undefined,
      mdId: x.mdId || '', tmdb: x.tmdb || '', imdbId: x.imdbId || '',
      dur: x.dur ?? 0, seasons: +x.seasons || 0,
      seasonsMeta: Array.isArray(x.seasonsMeta) ? x.seasonsMeta : undefined,
      tmdbGenreIds: Array.isArray(x.tmdbGenreIds) ? x.tmdbGenreIds : undefined,
      origLang: x.origLang || '',
      originCountry: Array.isArray(x.originCountry) ? x.originCountry : undefined,
      isTmdbAnime: !!x.isTmdbAnime, isAnimatedSeries: !!x.isAnimatedSeries,
      addedAt: Number(x.addedAt) || 0, updatedAt: Number(x.updatedAt) || 0, lastActionAt: Number(x.lastActionAt) || 0,
      myNote: x.myNote || '', criteria: badCriteria ? null : x.criteria || null
    });
    return manual ? KirokuEngine.makeManualTitle(row) : row;
  }).filter(Boolean);

  await previewAndExecuteImport(candidates, 'JSON-бэкап', fp, false, profBackup, { total: rows.length, rejected, invalidFields, backup: true });
}

// Старые кнопки и обработчики используют тот же разбор, что и универсальный импорт.
window.importData = e => window.handleUniversalFileImport(e, 'json');
window.importMalXml = e => window.handleUniversalFileImport(e, 'mal');

async function previewShikimoriJson(jsonArr, fp) {
  const ST_SH = { completed: 'Просмотрено/Прочитано', watching: 'Смотрю/Читаю', planned: 'В планах', dropped: 'Брошено', on_hold: 'Отложено', rewatching: 'Пересматриваю' };
  const candidates = (Array.isArray(jsonArr) ? jsonArr : []).map(entry => {
    const name = entry?.target_title || entry?.title;
    const title = typeof name === 'string' ? name.trim() : '';
    if (!title) return null;
    const catType = entry.target_type === 'Manga' ? 'Манга' : 'Аниме';
    const shikiId = Number(entry.target_id) || 0;
    const malId = Number(entry.mal_id || entry.malId) || shikiId;
    const knownSt = ST_SH[entry.status] || '';
    const status = knownSt || 'В планах';
    const isDone = status === 'Просмотрено/Прочитано' || status === 'Пересматриваю';
    const compTs = isDone ? KirokuEngine.parseCollectionDate(entry.completed_at || entry.finished_at) : 0;
    const progress = catType === 'Манга' ? entry.chapters ?? entry.episodes : entry.episodes ?? entry.chapters;
    return prepareImportItem({
      mal: malId, shikiId, title, titleEn: title, category: catType, subKind: catType === 'Манга' ? 'Манга' : '',
      status,
      needsReview: Boolean(!knownSt || !malId), _knownStatusFromImport: Boolean(knownSt),
      rating: entry.score ? String(entry.score) : '',
      eps: status === 'Просмотрено/Прочитано' ? progress || 0 : 0,
      watchedEps: progress || 0,
      vols: entry.volumes || 0,
      rewatchCount: entry.rewatches || 0,
      completedAt: compTs || 0,
      myNote: String(entry.text || '').trim(),
      tags: []
    });
  }).filter(Boolean);
  await previewAndExecuteImport(candidates, 'Shikimori JSON', fp, false, null, { total: jsonArr.length });
}

async function previewMalXml(txt, fp) {
  const xml = new DOMParser().parseFromString(txt, 'text/xml');
  if (xml.querySelector('parsererror')) throw new Error('Файл XML повреждён или загружен не полностью.');
  const animeNodes = [...xml.querySelectorAll('anime')];
  const mangaNodes = [...xml.querySelectorAll('manga')];
  const ST_MAL = { 'Completed': 'Просмотрено/Прочитано', 'Watching': 'Смотрю/Читаю', 'Reading': 'Смотрю/Читаю', 'Plan to Watch': 'В планах', 'Plan to Read': 'В планах', 'Dropped': 'Брошено', 'On-Hold': 'Отложено' };
  const gTxt = (node, tag) => node.querySelector(tag)?.textContent?.trim() || '';
  const candidates = [];

  animeNodes.forEach(n => {
    const title = gTxt(n, 'series_title');
    if (!title) return;
    const mal = Number(gTxt(n, 'series_animedb_id')) || 0;
    const knownSt = gTxt(n, 'my_rewatching') === '1' ? 'Пересматриваю' : ST_MAL[gTxt(n, 'my_status')] || '';
    const st = knownSt || 'В планах';
    const isDone = st === 'Просмотрено/Прочитано' || st === 'Пересматриваю';
    const compTs = isDone ? KirokuEngine.parseCollectionDate(gTxt(n, 'my_finish_date')) : 0;
    candidates.push(prepareImportItem({
      mal, title, titleEn: title, category: 'Аниме', status: st,
      needsReview: Boolean(!knownSt || !mal), _knownStatusFromImport: Boolean(knownSt),
      rating: gTxt(n, 'my_score'),
      eps: gTxt(n, 'series_episodes') || 0,
      watchedEps: gTxt(n, 'my_watched_episodes') || 0,
      dur: 0, rewatchCount: gTxt(n, 'my_times_watched') || 0,
      completedAt: compTs,
      myNote: gTxt(n, 'my_comments'),
      tags: []
    }));
  });

  mangaNodes.forEach(n => {
    const title = gTxt(n, 'manga_title');
    if (!title) return;
    const mal = Number(gTxt(n, 'manga_mangadb_id')) || 0;
    const knownSt = gTxt(n, 'my_rereading') === '1' ? 'Пересматриваю' : ST_MAL[gTxt(n, 'my_status')] || '';
    const volumes = gTxt(n, 'manga_volumes');
    const st = knownSt || 'В планах';
    const isDone = st === 'Просмотрено/Прочитано' || st === 'Пересматриваю';
    const compTs = isDone ? KirokuEngine.parseCollectionDate(gTxt(n, 'my_finish_date')) : 0;
    candidates.push(prepareImportItem({
      mal, title, titleEn: title, category: 'Манга', subKind: 'Манга', status: st,
      needsReview: Boolean(!knownSt || !mal), _knownStatusFromImport: Boolean(knownSt),
      rating: gTxt(n, 'my_score'),
      eps: gTxt(n, 'manga_chapters') || 0,
      watchedEps: gTxt(n, 'my_read_chapters') || 0,
      vols: volumes && volumes !== '0' ? volumes : gTxt(n, 'my_read_volumes') || 0,
      rewatchCount: gTxt(n, 'my_times_read') || 0,
      completedAt: compTs,
      myNote: gTxt(n, 'my_comments'),
      tags: []
    }));
  });

  await previewAndExecuteImport(candidates, 'MAL XML', fp, false, null, { total: animeNodes.length + mangaNodes.length });
}

// ИМПОРТ ФАЙЛОВ КИНОПОИСКА (ИСПРАВЛЕНЫ ВСЕ РЕГУЛЯРКИ БЕЗ ДВОЙНЫХ СЛЭШЕЙ + САМОПРОВЕРКА ПАРСЕРОВ — Этап 1 п.1)
function splitCsvRow(line, sep) {
  const out = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === sep && !inQ) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseKinopoiskDate(str) {
  return KirokuEngine.parseCollectionDate(str);
}

// Оценки не зависят от имени файла. При смене шкалы берём исходные числа.
function applyTableScale(rows, options, anixart = false) {
  options.scale ??= anixart && !rows.some(x => Number(x.rating) > 5) ? 5 : 10;
  if (options.scale !== 5) return rows;
  return rows.map(x => {
    if (!x.rating) return x;
    if (Number(x.rating) > 5) return { ...x, rating: '', needsReview: true, _invalidNumbers: true };
    return prepareImportItem({ ...x, rating: String(+(Number(x.rating) * 2).toFixed(2)) });
  });
}

function normalizeTableToken(value) {
  return String(value ?? '').trim().toLowerCase().replace(/ё/g, 'е')
    .replace(/([a-z])-(?=[a-z])/g, '$1 ').replace(/[\s_]+/g, ' ').replace(/\s*\/\s*/g, '/');
}

// Целое значение ячейки. Например, rewatching и «не смотрю» не означают watching.
function tableImportStatus(token) {
  if (/^(пересматриваю|перечитываю|пересматриваю\/перечитываю|повторный просмотр|повторное чтение|смотрю повторно|читаю повторно|re ?watch(ing)?|re ?read(ing)?|repeat(ing)?)$/.test(token)) return 'Пересматриваю';
  if (/^(1|смотрю|читаю|смотрю\/читаю|в процессе|watching|reading|current|in progress)$/.test(token)) return 'Смотрю/Читаю';
  if (/^(2|в планах|планы|планирую|запланировано|буду смотреть|буду читать|хочу посмотреть|хочу прочитать|watchlist|plan|planned|planning|plan to watch|plan to read)$/.test(token)) return 'В планах';
  if (/^(3|просмотрено|прочитано|просмотрено\/прочитано|завершено|оценено|watched|read|completed|finished)$/.test(token)) return 'Просмотрено/Прочитано';
  if (/^(4|отложено|на паузе|пауза|hold|on hold|paused)$/.test(token)) return 'Отложено';
  if (/^(5|брошено|dropped)$/.test(token)) return 'Брошено';
  return '';
}

const tableFavoriteToken = /^(★|❤️?|добавлено|добавлено в избранное|в избранном|избранное|любимое|fav|favou?rites?)$/;
const tableNegativeFavoriteToken = /^(не в избранном|не добавлено|не добавлено в избранное|не избранное|не любимое|not (a )?favou?rite)$/;
const tableDateHeader = /^(?:дата(?: (?:завершения|просмотра|прочтения|оценки))?|date|(?:voted|rated|completed|finished|watched)[_ ]?(?:at|date)|date[_ ]?(?:voted|rated|completed|finished|watched))(?:\s*\(.*\))?$/i;
const tableStatusHeader = /статус|список|закладк|папка|status|(?:^|[\s_])list(?:$|[\s_])|bookmark|folder/i;
const tableFavoriteHeader = /избранн|любим|favou?rite|is_fav|^fav$/i;

function tableNumberText(value) {
  const text = String(value ?? '').trim().replace('−', '-').replace(',', '.');
  return /^(?:[-–—?]|n\/a|unknown|none|null|нет|не указано?|без оценки|не оценено)$/i.test(text) ? '' : text;
}

function tableRating(value, external = false) {
  const text = tableNumberText(value);
  if (!text || /^0+(?:\.0+)?$/.test(text)) return '';
  if (!/^\d+(?:\.\d+)?$/.test(text)) return text;
  const num = Number(text);
  // Внешние базы могут отдавать средний балл с тремя и более знаками.
  if (external && num <= 10) return String(+num.toFixed(2));
  return text;
}

function tableDuration(value) {
  const text = tableNumberText(value);
  if (!text) return 0;
  // Не округляем дробные минуты и не теряем знак у «-5 мин» до проверки.
  if (/^[\d.]+$|-\s*\d|\.\d*[1-9]\d*\s*(?:мин|m)|:\s*[6-9]\d/i.test(text)) return text;
  const minutes = KirokuEngine.parseDurationToMinutes(text);
  return minutes || (/^0+(:00){1,2}$/.test(text) ? 0 : text);
}

function buildKinopoiskCandidateFromRecord(rec, defaultCat = 'Фильм') {
  let titleRu = String(rec.titleRu || rec.ru || rec.nameRu || rec.title || '').trim();
  let titleOrig = String(rec.titleOrig || rec.orig || rec.nameEn || rec.originalTitle || '').trim();
  let year = String(rec.year || '').trim();
  const yrInTitle = titleRu.match(/\((?:[^)]*?(\b(?:19|20)\d{2}\b)[^)]*)\)$/);
  const typeAndCatStr = String(rec.type || '') + ' ' + String(rec.category || '') + ' ' + String(rec.genre || '');
  const isRanobeHint = /ранобэ|light novel|новелл/i.test(typeAndCatStr);
  const isMangaHint = /манга|манхва|маньхуа|manga|manhwa|manhua|комикс/i.test(typeAndCatStr);
  const isAnimeHint = defaultCat === 'Аниме' || /(?:аниме|anime|anixart|shikimori|озвучка|серий|эпизод|\b(?:mal|ova|ona)\b|тв-\d)/i.test(typeAndCatStr + ' ' + String(rec.status || ''));
  const isSeriesHint = /сериал|мини-сериал|season|сезон/i.test(titleRu + ' ' + typeAndCatStr);
  const rawTitleRuBeforeStrip = titleRu;
  const inferredFormat = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.inferNormalizedFormat === 'function')
    ? KirokuEngine.inferNormalizedFormat({
        format: rec.format || '',
        type: rec.type || '',
        titleRu: rawTitleRuBeforeStrip,
        titleOrig
      })
    : (() => {
        const bag = [rec.format, rec.type, rawTitleRuBeforeStrip, titleOrig].filter(Boolean).join(' ').toLowerCase().replace(/ё/g, 'е');
        if (/(?:^|[^a-zа-я0-9])(gekijouban|theatrical|полнометраж[а-я]*|фильм|movie)(?=$|[^a-zа-я0-9])/i.test(bag)) return 'MOVIE';
        if (/(?:^|[^a-zа-я0-9])(ova|oad)(?=$|[^a-zа-я0-9])/i.test(bag)) return 'OVA';
        if (/(?:^|[^a-zа-я0-9])(tv\s*special|спецвыпуск[а-я]*|recap|рекап|спешл|special)(?=$|[^a-zа-я0-9])/i.test(bag)) return 'SPECIAL';
        if (/(?:^|[^a-zа-я0-9])ona(?=$|[^a-zа-я0-9])/i.test(bag)) return 'ONA';
        if (/(?:^|[^a-zа-я0-9])(tv|тв|сериал|series)(?=$|[^a-zа-я0-9])/i.test(bag)) return 'TV';
        return '';
      })();

  if (yrInTitle && !year) year = yrInTitle[1];
  // Убираем в конце только чистый год (2014) или общую пометку (сериал)/(фильм) без номера сезона/части, чтобы НЕ терять (ТВ-2), (Фильм 1), (OVA) и т.д.
  titleRu = titleRu.replace(/\s*\((?:(?:мини-)?сериал|фильм|\d{4})\)\s*$/i, '').trim();
  if (!titleRu && titleOrig) titleRu = titleOrig;
  if (!titleRu) return null;

  const myRating = tableRating(rec.rating ?? rec.myRating ?? rec.vote);
  const extRating = tableRating(rec.kpRating ?? rec.imdbRating ?? rec.extRating, true);
  const imdbMatch = String(rec.imdb || rec.imdbId || rec.url || '').match(/tt\d{5,10}/i);
  const imdbId = imdbMatch ? imdbMatch[0].toLowerCase() : '';
  const dateTs = parseKinopoiskDate(rec.date || rec.completedAt || '');

  const rawSt = normalizeTableToken(rec.status ?? rec.folder ?? rec.list);
  const rawFav = normalizeTableToken(rec.fav ?? rec.favorite ?? rec.isFavorite);
  const isFav = rawFav
    ? tableFavoriteToken.test(rawFav) || /^(да|yes|true|1|\+)$/.test(rawFav)
    : tableFavoriteToken.test(rawSt);

  // В старых выгрузках оценок Кинопоиска столбца статуса нет. Явный незнакомый
  // статус требует проверки даже при наличии оценки или IMDb ID.
  const ratedOnly = !rawSt && myRating && !KirokuEngine.validateEditorNumbers({ rating: myRating }).rating;
  const parsedStatus = tableImportStatus(rawSt) || (ratedOnly ? 'Просмотрено/Прочитано' : '');
  const status = parsedStatus || 'В планах';
  const isDone = status === 'Просмотрено/Прочитано' || status === 'Пересматриваю';

  const explicit = normalizeTableToken(rec.type || rec.category);
  const knownType = /^(кино|фильм|film|movie|feature film|мультфильм)$/.test(explicit) ? 'Фильм'
    : /^(сериал|мини[- ]сериал|мультсериал|tv|tv series|series|show|tv show|mini series)$/.test(explicit) ? 'Сериал'
    : /^(аниме|anime|ova|ona|anime movie|аниме фильм)$/.test(explicit) ? 'Аниме' : '';
  const cat = knownType || (isRanobeHint ? 'Ранобэ' : isMangaHint ? 'Манга' : isAnimeHint ? 'Аниме' : isSeriesHint ? 'Сериал' : defaultCat);
  const countText = value => tableNumberText(value).replace(/\s*(?:эп\.?|серий|серии|глав|главы|episodes|chapters)$/i, '');
  const rawEpsStr = countText(rec.eps ?? rec.episodes);
  const rawWatchedStr = countText(rec.watchedEpisodes ?? rec.watchedEps);
  const fracMatch = (rawWatchedStr || rawEpsStr).match(/^([+-]?[\d.]+)\s*(?:\/|из)\s*([+-]?[\d.]+|\?)$/i);
  const altClean = String(rec.alt || rec.altTitles || '').trim();
  return prepareImportItem({
    title: titleRu,
    titleEn: titleOrig,
    titleOrig,
    alt: altClean,
    year: tableNumberText(year).replace(/^(\d{4})(?:\s*[–—-]\s*\d{0,4}|-\d{2}-\d{2})$/, '$1'),
    category: cat,
    format: inferredFormat,
    status,
    fav: isFav,
    needsReview: !parsedStatus,
    _knownStatusFromImport: Boolean(parsedStatus),
    rating: myRating,
    extRating,
    extSrc: extRating ? (cat === 'Аниме' ? 'Anixart' : 'Кинопоиск') : '',
    imdbId,
    eps: fracMatch ? tableNumberText(fracMatch[2]) : rawEpsStr,
    watchedEps: fracMatch ? fracMatch[1] : rawWatchedStr,
    rewatchCount: tableNumberText(rec.rewatchCount),
    vols: tableNumberText(rec.vols),
    completedAt: isDone && dateTs > 0 ? dateTs : 0,
    dur: tableDuration(rec.dur ?? rec.runtime),
    myNote: String(rec.comment || rec.note || '').trim(),
    tags: rec.genre ? parseTags(String(rec.genre)) : []
  });
}

function parseKinopoiskContent(text, options = {}) {
  const trimmed = (text || '').trim();
  if (!trimmed) return [];

  // 1. JSON формат
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const j = JSON.parse(trimmed);
      const arr = Array.isArray(j) ? j : (j.items || j.movies || j.data || []);
      return arr.map(x => buildKinopoiskCandidateFromRecord({
        titleRu: x.nameRu || x.titleRu || x.russian || x.title || x.name,
        titleOrig: x.nameEn || x.nameOriginal || x.titleOrig || x.originalTitle || '',
        year: x.year || x.releaseYear || '',
        rating: x.userRate || x.myRating || x.rating || x.vote || '',
        kpRating: x.ratingKinopoisk || x.kpRating || x.extRating || '',
        imdbId: x.imdbId || x.imdb_id || '',
        type: x.type || x.category || '',
        date: x.date || x.votedAt || x.completedAt || '',
        dur: x.filmLength || x.dur || '',
        genre: Array.isArray(x.genres) ? x.genres.map(g => g.genre || g).join(', ') : (x.genre || ''),
        status: x.status ?? x.list ?? x.folder,
        eps: x.episodes_total ?? x.episodes ?? x.eps,
        watchedEpisodes: x.watched_episodes ?? x.watchedEps,
        rewatchCount: x.rewatchCount ?? x.rewatches,
        vols: x.vols ?? x.volumes,
        fav: x.fav ?? x.favorite ?? x.is_favorite
      })).filter(Boolean);
    } catch (e) { throw new Error('Не удалось прочитать список JSON.'); }
  }

  // 2. HTML / XLS-таблица экспорта Кинопоиска
  if (/<table|<tr|<td/i.test(trimmed)) {
    const docDom = new DOMParser().parseFromString(trimmed, 'text/html');
    const rows = [...docDom.querySelectorAll('tr')];
    if (rows.length > 1) {
      const headers = [...rows[0].querySelectorAll('th,td')].map(c => c.textContent.trim().toLowerCase());
      const findCol = re => headers.findIndex(h => re.test(h));
      const cRu = findCol(/русскоязычн|название|фильм|title|name/i);
      const cOrig = findCol(/оригинальн|original|eng/i);
      const cYear = findCol(/год|year/i);
      const cRate = findCol(/моя оценка|оценка|rating|vote|балл/i);
      const cDate = findCol(tableDateHeader);
      const cType = findCol(/^(тип|категория|type|category)$/i);
      const cStatus = findCol(tableStatusHeader);
      const cFav = findCol(tableFavoriteHeader);
      const cImdb = findCol(/imdb/i);
      const cKpRate = findCol(/кинопоиск|kp|рейтинг/i);
      const cGenre = findCol(/жанр|genre/i);
      const cDur = findCol(/мин|длительн|runtime|хронометраж/i);

      const out = [];
      for (let rIdx = 1; rIdx < rows.length; rIdx++) {
        const cells = [...rows[rIdx].querySelectorAll('td')].map(c => c.textContent.trim());
        if (cells.length < 2) continue;
        const rec = {
          titleRu: cRu >= 0 ? cells[cRu] : cells[1] || cells[0],
          titleOrig: cOrig >= 0 ? cells[cOrig] : '',
          type: cType >= 0 ? cells[cType] : '',
          status: cStatus >= 0 ? cells[cStatus] : '',
          fav: cFav >= 0 ? cells[cFav] : '',
          year: cYear >= 0 ? cells[cYear] : '',
          rating: cRate >= 0 ? cells[cRate] : '',
          date: cDate >= 0 ? cells[cDate] : '',
          imdbId: cImdb >= 0 ? cells[cImdb] : rows[rIdx].innerHTML,
          kpRating: (cKpRate >= 0 && cKpRate !== cRate) ? cells[cKpRate] : '',
          genre: cGenre >= 0 ? cells[cGenre] : '',
          dur: cDur >= 0 ? cells[cDur] : ''
        };
        const cand = buildKinopoiskCandidateFromRecord(rec);
        if (cand) out.push(cand);
      }
      options.total = rows.length - 1;
      return out;
    }
    return [];
  }

  // 3. CSV / TSV или построчный список с поддержкой многострочных кавычек внутри ячеек CSV
  const splitCsvLogicalLines = raw => {
    const out = [];
    let cur = '', inQ = false;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '"') {
        cur += ch;
        if (inQ && raw[i + 1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if ((ch === '\n' || ch === '\r') && !inQ) {
        if (ch === '\r' && raw[i + 1] === '\n') i++;
        if (cur.trim()) out.push(cur.trim());
        cur = '';
      } else if ((ch === '\n' || ch === '\r') && inQ) {
        if (ch === '\r' && raw[i + 1] === '\n') i++;
        cur += ' ';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };
  const lines = splitCsvLogicalLines(trimmed);
  if (!lines.length) return [];
  const first = lines[0];

  // ИСПРАВЛЕНИЕ БАГА №4: Распознавание формата .txt из Anixart, где поля разделены через « / » (напр. 1 / "История финала 2" / ... / Смотрю)
  const splitAnixartSlashRow = line => {
    const out = [];
    let cur = '', inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if (ch === '/' && !inQ && (i > 0 && /\s/.test(line[i - 1])) && (i + 1 < line.length && /\s/.test(line[i + 1]))) {
        out.push(cur.trim().replace(/^"|"$/g, '').trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim().replace(/^"|"$/g, '').trim());
    return out;
  };

  // Не перенаправляем файл в ветку isAnixartSlashTxt, если первая строка явно является CSV/TSV-заголовком (чтобы « / » внутри колонки альтернативных названий не ломал разбор CSV)
  const firstCsvSep = first.includes(';') ? ';' : first.includes('\t') ? '\t' : first.includes(',') ? ',' : '';
  const headerCell = /^(?:название(?: (?:релиза|аниме|фильма))?|(?:русское|русскоязычное|оригинальное|английское) название|оригинал|альтернативные названия|title(?:_ru|_en|_orig)?|name(?:_ru|_en)?|original title|аниме|фильм|релиз|тайтл|год(?: выхода)?|year|(?:моя )?оценка|рейтинг|rating|score|vote|баллы?|статус|status|список|закладки|избранное|favorite|imdb(?: id)?|тип|категория|формат|type|category|format|дата|date|просмотрено(?: серий)?|серий|watched|episodes|заметка|note|жанр)$/i;
  const hasHeaderCells = cells => cells.filter(h => headerCell.test(h.trim())).length >= 2;
  const isExplicitCsvTsvHeader = firstCsvSep && hasHeaderCells(splitCsvRow(first, firstCsvSep));

  const isAnixartSlashTxt = !isExplicitCsvTsvHeader && lines.slice(0, 10).some(line => {
    const fields = splitAnixartSlashRow(line);
    return fields.length >= 4 && (/^\d+$/.test(fields[0]) || fields.some(field =>
      /название|^title$|^статус$|^status$/i.test(field) ||
      (!/^\d+$/.test(field) && tableImportStatus(normalizeTableToken(field)))));
  });
  if (isAnixartSlashTxt) {
    const firstCols = splitAnixartSlashRow(first).map(h => h.replace(/^[\uFEFF"'\s]+|["'\s]+$/g, '').toLowerCase());
    const hasTxtHeader = options.header ?? hasHeaderCells(firstCols);
    options.hasHeader = hasTxtHeader;
    options.total = lines.length - Number(hasTxtHeader);
    const findTxtCol = (re, ex = null) => firstCols.findIndex(h => re.test(h) && (!ex || !ex.test(h)));
    const tRu = findTxtCol(/русскоязычн|русское|^название$|^наименование$|название релиз|title_ru|^title$/i, /оригин|альтерн/i);
    const tOrig = findTxtCol(/оригинал|original|romaji|title_orig/i, /альтерн/i);
    const tAlt = findTxtCol(/альтернативн|другие назван|синоним|alt/i);
    const tStatus = findTxtCol(tableStatusHeader);
    const tFav = findTxtCol(tableFavoriteHeader);
    const tRate = findTxtCol(/оценка|балл|рейтинг|score|rating|vote/i);

    const outTxt = [];
    for (let i = hasTxtHeader ? 1 : 0; i < lines.length; i++) {
      const rawCols = splitAnixartSlashRow(lines[i]);
      if (rawCols.length < 2) continue;
      if (hasTxtHeader) {
        const cand = buildKinopoiskCandidateFromRecord({
          titleRu: tRu >= 0 ? rawCols[tRu] : (rawCols[1] || rawCols[0]),
          titleOrig: tOrig >= 0 ? rawCols[tOrig] : '',
          alt: tAlt >= 0 ? rawCols[tAlt] : '',
          status: tStatus >= 0 ? rawCols[tStatus] : '',
          fav: tFav >= 0 ? rawCols[tFav] : '',
          rating: tRate >= 0 ? rawCols[tRate] : ''
        }, 'Аниме');
        if (cand) outTxt.push(cand);
      } else {
        // Формат без заголовка: 1 / "Русское название" / "Оригинальное" / "Альтернативные" / Смотрю / В избранном / 10
        const cols = /^\d+$/.test(rawCols[0]) ? rawCols.slice(1) : rawCols;
        if (!cols.length) continue;
        const isRateToken = s => /^(?:[1-9]|10)(?:[.,]\d)?$/.test(String(s || '').trim()) || /^оценка\s*[:\-]?\s*\d/i.test(String(s || '').trim());

        let titleRu = cols[0] || '';
        let titleOrig = '', alt = '', status = '', fav = '', rating = '';
        for (let k = 1; k < cols.length; k++) {
          const val = String(cols[k] || '').trim();
          if (!val || val === '-' || val === '—') continue;
          const token = normalizeTableToken(val);
          // Отдельное число на конце строки без заголовка обычно означает оценку.
          if (!status && tableImportStatus(token) && (!/^\d+$/.test(token) || (k === 3 && k < cols.length - 1))) { status = val; continue; }
          if (!fav && (tableFavoriteToken.test(token) || tableNegativeFavoriteToken.test(token))) { fav = val; continue; }
          if (!rating && isRateToken(val)) { rating = val.replace(/[^0-9.,]/g, ''); continue; }
          if (!titleOrig && k === 1) titleOrig = val;
          else if (!alt && k === 2) alt = val;
          else if (!status && k === 3) status = val;
        }
        const cand = buildKinopoiskCandidateFromRecord({ titleRu, titleOrig, alt, status, fav, rating }, 'Аниме');
        if (cand) outTxt.push(cand);
      }
    }
    return applyTableScale(outTxt, options, true);
  }

  const sep = first.includes(';') ? ';' : first.includes('\t') ? '\t' : first.includes(',') ? ',' : '';

  if (sep && (lines.length > 1 || sep !== ',' || splitCsvRow(first, sep).length >= 3 || isExplicitCsvTsvHeader)) {
    const hdr = splitCsvRow(first, sep).map(h => h.replace(/^[\uFEFF"'\s]+|["'\s]+$/g, '').toLowerCase());
    const hasHeader = options.header ?? isExplicitCsvTsvHeader;
    options.hasHeader = hasHeader;
    options.total = lines.length - Number(hasHeader);
    const findCol = (re, excludeRe = null) => hdr.findIndex(h => re.test(h) && (!excludeRe || !excludeRe.test(h)));
    // Ищем русское/основное название, исключая колонки «оригинальное/альтернативное/английское название»
    let cRu = findCol(/русскоязычн|русское|^название$|^наименование$|название релиз|название аниме|фильм|^ru$|title_ru|name_ru|^title$|^name$|^аниме$|^тайтл$|^релиз$/i, /оригин|альтерн|англ|orig|romaji|en_/i);
    if (cRu < 0) cRu = findCol(/название|title|name/i, /оригин|альтерн|англ|orig|romaji/i);
    // ИСПРАВЛЕНИЕ БАГА №3: Разделяем колонку «Оригинальное название» (cOrig) и «Альтернативные названия» (cAlt)!
    const cOrig = findCol(/оригинал|английск|original|romaji|eng|title_en|title_orig|name_orig/i, /альтернативн|alt/i);
    const cAlt = findCol(/альтернативн|другие назван|синоним|alt|synonyms/i);
    const cYear = findCol(/^год|год выход|year|released|aired/i);
    const cRate = findCol(/моя оценка|^оценка$|оценка пользовател|my_rating|user_rate|user_rating|^rating$|^score$|^vote$|балл/i);
    const cDate = findCol(tableDateHeader);
    const cImdb = findCol(/imdb/i);
    const cType = findCol(/^тип$|^вид$|категор|формат|type|kind|category|media_type/i);
    const cStatus = findCol(tableStatusHeader);
    const cFav = findCol(tableFavoriteHeader);
    const cWatched = findCol(/просмотрено|прочитано|watched|progress/i, /date|_at|rewatch/i);
    const cEps = findCol(/всего серий|всего глав|серий|серии|эпизод|глав|episodes|eps|chapters/i, /просмотрено|прочитано|watched|минут|длительн|duration/i);
    const cDur = findCol(/минут|длительн|runtime|хронометраж|duration|^dur$/i);
    const cVols = findCol(/^(?:всего )?том(?:а|ов)?$|^vol(?:s|umes)$/i);
    const cRepeats = findCol(/пересмотр|перечитыван|^повторы$|^rewatch(?:es|_?count)$/i);
    const cKpRate = findCol(/кинопоиск|^рейтинг$|^(?:ext|kp)_?rating$/i);
    const cNote = findCol(/заметк|комментар|отзыв|note|comment/i);
    const cGenre = findCol(/жанр|тег|genre|tag/i);

    const animeColumns = hasHeader && cType < 0 && cImdb < 0 && (cWatched >= 0 || cEps >= 0 || cAlt >= 0);
    const defaultCsvCat = animeColumns ? 'Аниме' : 'Фильм';

    const out = [];
    for (let i = hasHeader ? 1 : 0; i < lines.length; i++) {
      const cols = splitCsvRow(lines[i], sep);
      if (!cols.length || cols.every(c => !c)) continue;
      const shortRow = /^\d{4}$/.test(cols[1]) || (cols.length === 2 && /^\d+(?:[.,]\d+)?$/.test(cols[1]));
      const rec = hasHeader ? {
        titleRu: (cRu >= 0 && cols[cRu]) ? cols[cRu] : (cOrig >= 0 && cols[cOrig] ? cols[cOrig] : cRu < 0 ? cols[0] : ''),
        titleOrig: (cOrig >= 0 && cOrig !== cRu) ? (cols[cOrig] || '') : '',
        alt: (cAlt >= 0 && cAlt !== cRu && cAlt !== cOrig) ? (cols[cAlt] || '') : '',
        year: cYear >= 0 ? (cols[cYear] || '') : '',
        rating: cRate >= 0 ? (cols[cRate] || '') : '',
        date: cDate >= 0 ? (cols[cDate] || '') : '',
        imdbId: cImdb >= 0 ? (cols[cImdb] || '') : lines[i],
        type: cType >= 0 ? (cols[cType] || '') : '',
        status: cStatus >= 0 ? (cols[cStatus] || '') : '',
        fav: cFav >= 0 ? (cols[cFav] || '') : '',
        eps: cEps >= 0 ? (cols[cEps] || '') : '',
        watchedEpisodes: cWatched >= 0 ? (cols[cWatched] || '') : '',
        dur: cDur >= 0 ? cols[cDur] : '',
        rewatchCount: cRepeats >= 0 ? cols[cRepeats] : '',
        vols: cVols >= 0 ? cols[cVols] : '',
        kpRating: cKpRate >= 0 && cKpRate !== cRate ? cols[cKpRate] : '',
        note: cNote >= 0 ? (cols[cNote] || '') : '',
        genre: cGenre >= 0 ? (cols[cGenre] || '') : ''
      } : {
        titleRu: cols[0] || '',
        titleOrig: shortRow ? '' : cols[1] || '',
        year: shortRow ? (/^\d{4}$/.test(cols[1]) ? cols[1] : '') : cols[2] || '',
        rating: shortRow ? cols[2] || (cols[1]?.length !== 4 ? cols[1] : '') : cols[3] || '',
        date: cols[shortRow ? 3 : 4] || '',
        imdbId: lines[i]
      };
      const cand = buildKinopoiskCandidateFromRecord(rec, defaultCsvCat);
      if (cand) out.push(cand);
    }
    return applyTableScale(out, options, animeColumns && cStatus >= 0);
  }

  // 4. Простой текстовый список (по одной записи на строке: «Название (2014) - 9»)
  return lines.map(line => {
    const m = line.match(/^(.*?)\s*(?:\((\d{4})\))?\s*(?:[-—:]\s*(\d{1,2}(?:[.,]\d)?))?$/);
    if (!m) return null;
    return buildKinopoiskCandidateFromRecord({ titleRu: m[1], year: m[2] || '', rating: m[3] || '' });
  }).filter(Boolean);
}

// Внутренняя самопроверка парсеров на примерах (CSV, TSV, HTML-таблица, JSON, текстовый список, дата, imdb-id — Этап 1 п.1)
function runParserSelfTests() {
  const results = [];
  const check = (name, ok, detail = '') => results.push({ name, ok: Boolean(ok), detail });

  // 1. Дата ДД.ММ.ГГГГ
  const ts = parseKinopoiskDate('15.11.2023');
  check('Дата ДД.ММ.ГГГГ', ts > 0 && new Date(ts).getFullYear() === 2023, `ts=${ts}`);

  // 2. CSV + год в скобках + imdb-id
  const csvSample = 'Название;Оригинал;Год;Моя оценка;Дата;IMDb\nИнтерстеллар (2014);Interstellar;2014;10;15.11.2023;tt0816692\nДжентльмены (фильм);The Gentlemen;2019;9;10.02.2022;tt8367814';
  const csvRes = parseKinopoiskContent(csvSample);
  check('CSV + очистка скобок + IMDb-id', csvRes.length === 2 && csvRes[0].title === 'Интерстеллар' && csvRes[0].year === '2014' && csvRes[0].imdbId === 'tt0816692' && csvRes[0].completedAt > 0, `len=${csvRes.length}`);

  // 3. TSV с табуляцией + «(сериал)»
  const tsvSample = 'Название\tОригинал\tГод\tМоя оценка\tДата\tIMDb\nВо все тяжкие (сериал)\tBreaking Bad\t2008\t9.5\t01.05.2022\ttt0903747';
  const tsvRes = parseKinopoiskContent(tsvSample);
  check('TSV (табуляция) + (сериал)', tsvRes.length === 1 && tsvRes[0].title === 'Во все тяжкие' && tsvRes[0].category === 'Сериал' && tsvRes[0].imdbId === 'tt0903747', `title=${tsvRes[0]?.title}`);

  // 4. HTML-таблица (.xls выгрузка Кинопоиска)
  const htmlSample = '<table><tr><th>Русскоязычное название</th><th>Оригинальное название</th><th>Год</th><th>Моя оценка</th><th>Дата</th><th>IMDb</th></tr><tr><td>Начало (2010)</td><td>Inception</td><td>2010</td><td>9</td><td>20.08.2021</td><td>https://www.imdb.com/title/tt1375666/</td></tr></table>';
  const htmlRes = parseKinopoiskContent(htmlSample);
  check('HTML-таблица Кинопоиска', htmlRes.length === 1 && htmlRes[0].title === 'Начало' && htmlRes[0].imdbId === 'tt1375666' && htmlRes[0].completedAt > 0, `imdb=${htmlRes[0]?.imdbId}`);

  // 5. JSON выгрузка
  const jsonSample = JSON.stringify([{ nameRu: 'Матрица (1999)', nameEn: 'The Matrix', userRate: 10, date: '12.04.2020', imdbId: 'tt0133093' }]);
  const jsonRes = parseKinopoiskContent(jsonSample);
  check('JSON выгрузка', jsonRes.length === 1 && jsonRes[0].title === 'Матрица' && jsonRes[0].year === '1999' && jsonRes[0].imdbId === 'tt0133093', `year=${jsonRes[0]?.year}`);

  // 6. Простой текстовый список «Название (2014) - 9»
  const txtSample = 'Дюна (2021) - 8.5\nБегущий по лезвию 2049 (2017) - 9';
  const txtRes = parseKinopoiskContent(txtSample);
  check('Текстовый список «Название (2014) - 9»', txtRes.length === 2 && txtRes[0].title === 'Дюна' && txtRes[0].year === '2021' && txtRes[0].rating === '8.5', `len=${txtRes.length}`);

  window._parserSelfTestResults = results;
  const failed = results.filter(r => !r.ok);
  if (failed.length) {
    console.error('Parser self-test failed:', failed);
  }
  return results;
}
try { runParserSelfTests(); } catch (e) {}


if ($('universalImportBtn')) {
  $('universalImportBtn').onclick = () => {
    const cfg = getDataActionDialogCfg('universalImport');
    uiActionConfirm(cfg, () => {
      if ($('universalImportFile')) {
        $('universalImportFile').value = '';
        $('universalImportFile').click();
      }
    });
  };
}

window.handleUniversalFileImport = async (e, expected = '') => {
  const f = e.target.files?.[0];
  if (!f) return;
  const fName = (f.name || '').toLowerCase();
  const uid = getBackupScopeUid();
  const session = _cloudSessionToken;
  e.target.value = '';

  const readWithEncoding = enc => new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = rej;
    fr.readAsText(f, enc);
  });

  try {
    let txt = await readWithEncoding('UTF-8');
    if ((txt.match(/\uFFFD/g) || []).length > 3) txt = await readWithEncoding('windows-1251');
    const trimmed = txt.trim();
    if (!trimmed) return toast('Выбранный файл пуст.', true);
    const fp = await sha256Hex(trimmed);
    if (uid !== getBackupScopeUid() || session !== _cloudSessionToken || !loaded) {
      return toast('Профиль изменился. Открой файл заново.', true);
    }

    if (fName.endsWith('.xml') || /^<(\?xml|myanimelist|anime\b|manga\b)/i.test(trimmed)) {
      return await previewMalXml(trimmed, fp);
    }
    if (expected || fName.endsWith('.json') || f.type === 'application/json' || /^[{[]/.test(trimmed)) {
      let parsed;
      try { parsed = JSON.parse(trimmed); }
      catch (err) { throw new Error('JSON повреждён или загружен не полностью. Проверь файл и повтори попытку.'); }
      const { kind, rows: arr, ambiguous } = KirokuEngine.inspectImportJson(parsed);
      let asBackup = kind === 'backup' || (expected === 'json' && kind === 'table');
      if (ambiguous && !expected) {
        let format;
        const choice = await dlgOpen(() => {
          $('dlgTitle').textContent = 'Как прочитать JSON?';
          $('dlgText').textContent = 'В файле есть поля старой копии Tracker, но нет версии. Выбери источник и проверь записи в предпросмотре.';
          format = el('select');
          format.id = 'importJsonFormat';
          format.className = 'import-source';
          format.setAttribute('aria-label', 'Источник JSON');
          format.add(new Option('Список с другого сайта', 'table'));
          format.add(new Option('Моя копия Tracker', 'backup'));
          $('dlgBody').replaceChildren(format);
        }, 'Посмотреть записи', false, () => format.value);
        if (!choice || uid !== getBackupScopeUid() || session !== _cloudSessionToken || !loaded) return;
        asBackup = choice === 'backup';
      }
      if (kind === 'shikimori') return await previewShikimoriJson(arr, fp);
      if (asBackup) return await previewJsonBackup(parsed, fp);
      const isAnixJson = kind === 'anixart';
      const jsonCandidates = arr.map(x => x && buildKinopoiskCandidateFromRecord({
        titleRu: x.title_ru || x.nameRu || x.titleRu || x.russian || x.title || x.name || '',
        titleOrig: x.title_original || x.nameEn || x.nameOriginal || x.titleOrig || x.originalTitle || '',
        year: x.year || x.releaseYear || '',
        rating: x.my_vote ?? x.vote ?? x.userRate ?? x.myRating ?? x.rating ?? x.score ?? '',
        kpRating: x.grade || x.ratingKinopoisk || x.kpRating || x.extRating || '',
        imdbId: x.imdbId || x.imdb_id || '',
        type: x.type || x.category?.name || x.category || '',
        status: x.profile_list_status ?? x.status_name ?? x.list ?? x.bookmark ?? x.status ?? '',
        fav: x.is_favorite ?? x.favorite ?? x.fav ?? '',
        eps: x.episodes_total || x.episodes_released || x.episodes || x.eps || '',
        watchedEpisodes: x.watched_episodes ?? x.watchedEps ?? '',
        rewatchCount: x.rewatchCount ?? x.rewatches,
        vols: x.vols ?? x.volumes,
        date: x.date || x.votedAt || x.completedAt || '',
        dur: x.duration || x.filmLength || x.dur || '',
        genre: Array.isArray(x.genres) ? x.genres.map(g => g?.genre || g?.name || g).join(', ') : (x.genres || x.genre || ''),
        note: x.note || x.comment || x.myNote || ''
      }, isAnixJson ? 'Аниме' : 'Фильм')).filter(Boolean);
      const table = { total: arr.length, jsonCandidates };
      const rows = isAnixJson ? applyTableScale(jsonCandidates, table, true) : jsonCandidates;
      return await previewAndExecuteImport(rows, isAnixJson ? 'Anixart JSON' : 'JSON файл', fp, false, null, { total: arr.length, table: isAnixJson ? table : null });
    }

    const table = { text: trimmed };
    const candidates = parseKinopoiskContent(trimmed, table);
    if (candidates.length || table.hasHeader) {
      await previewAndExecuteImport(candidates, 'Таблица / Список (' + f.name + ')', fp, false, null,
        { total: table.total, table: table.scale ? table : null });
    } else {
      toast('Не удалось распознать записи в файле. Проверь, что это CSV, JSON, XML или текстовый список.', true);
    }
  } catch (err) {
    toast('Ошибка чтения файла. ' + (err?.message || 'Проверь, доступен ли файл.'), true);
  }
};

// ---------- КНОПКА «🧹 Найти и объединить повторы» (авто-склейка точных кросс-базовых дублей + откат при ошибке облака) ----------
function itemCompletenessScore(it) {
  let s = 0;
  if (it.aniId || it.mal || it.shikiId || it.tmdb || it.imdbId || it.mdId) s += 50;
  if (num(it.rating) > 0) s += 30;
  if (it.status && it.status !== 'В планах') s += 20;
  if (it.completedAt) s += 15;
  if (it.myNote) s += 15;
  if (it.poster && !it.poster.startsWith('data:')) s += 10;
  if (it.description) s += 8;
  if ((it.tags || []).length) s += 5;
  if ((it.lists || []).length) s += 5;
  if (num(it.eps) > 0 || num(it.dur) > 0) s += 5;
  if (hasRu(it.title)) s += 4;
  if (num(it.extRating) > 0) s += Math.min(5, num(it.extRating) / 2);
  return s;
}

function mergeTwoDuplicateItems(best, other, preferIncoming = false) {
  // В старых коллекциях один и тот же номер мог храниться в двух документах.
  // Префикс документа не определяет, какая из копий содержит ручные данные.
  if (best.id != null && String(best.id) === String(other.id)) {
    const manual = [best, other].filter(KirokuEngine.isManualTitleItem)
      .sort((a,b) => Number(!!b.manualOnly) - Number(!!a.manualOnly) || (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    if (manual) {
      const personal = KirokuEngine.mergeDuplicatePersonalFields(manual, manual === best ? other : best);
      for (const key of ['vols', 'volsCleared', 'tags']) {
        if (Object.hasOwn(manual, key)) personal[key] = manual[key];
        else delete personal[key];
      }
      if (personal.eps > 0 && Number(personal.watchedEps) > Number(personal.eps)) personal.eps = 0;
      return personal;
    }
  }
  const merged = KirokuEngine.mergeDuplicatePersonalFields(best, other, preferIncoming);
  if (Array.isArray(other.seasonsMeta) && other.seasonsMeta.length && (!Array.isArray(merged.seasonsMeta) || other.seasonsMeta.length > merged.seasonsMeta.length)) {
    merged.seasonsMeta = other.seasonsMeta;
  }
  if (num(other.seasons) > num(merged.seasons)) merged.seasons = num(other.seasons);

  // Сохраняем лучший постер и полный список запасных постеров со всех баз
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.pickBestPosterForMergedItem === 'function') {
    const bp = KirokuEngine.pickBestPosterForMergedItem(merged, other);
    if (bp.poster) merged.poster = bp.poster;
    if (bp.posterFallbacks.length) merged.posterFallbacks = bp.posterFallbacks;
  } else {
    const allFallbacks = [];
    const pushFb = u => {
      if (isValidPosterUrl(u) && !allFallbacks.includes(String(u).trim())) allFallbacks.push(String(u).trim());
    };
    pushFb(merged.poster);
    (merged.posterFallbacks || []).forEach(pushFb);
    pushFb(other.poster);
    (other.posterFallbacks || []).forEach(pushFb);
    if (allFallbacks.length) {
      if (!isValidPosterUrl(merged.poster)) merged.poster = allFallbacks[0];
      merged.posterFallbacks = allFallbacks.slice(0, 6);
    }
  }

  // Сохраняем лучший внешний рейтинг (и соответствующий источник)
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.pickBestExtRatingForMergedItem === 'function') {
    const br = KirokuEngine.pickBestExtRatingForMergedItem(merged, other);
    if (br.extRating) merged.extRating = br.extRating;
    if (br.extSrc) merged.extSrc = br.extSrc;
  }

  // Внешние идентификаторы (Shikimori / AniList / MAL / TMDB / IMDb / MangaDex) склеиваем всегда,
  // даже если базы расходятся в метке формата (например, SPECIAL на Shikimori vs MOVIE на AniList)
  ['aniId', 'mal', 'shikiId', 'kitsuId', 'mdId', 'tmdb', 'imdbId'].forEach(k => {
    if (!merged[k] && other[k]) merged[k] = other[k];
  });
  if (other.isTmdbAnime) merged.isTmdbAnime = true;
  if (other.videoKey && !merged.videoKey) merged.videoKey = other.videoKey;
  if (other.confirmedLinks?.length) merged.confirmedLinks = [...(merged.confirmedLinks || []), ...other.confirmedLinks];
  if (!Number(merged.mal) && Number(merged.shikiId) > 0) merged.mal = Number(merged.shikiId);

  const mergedHasId = hasExternalCatalogId(merged);
  const otherHasId = hasExternalCatalogId(other);
  const exactCrossDup = typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.isExactCrossSourceDuplicate === 'function'
    ? KirokuEngine.isExactCrossSourceDuplicate(best, other).isDuplicate
    : false;
  const formatsCompatible = exactCrossDup || (typeof areItemsFormatAndEpsCompatible === 'function'
    ? areItemsFormatAndEpsCompatible(merged, other)
    : true);
  const mergedProtectedMeta = mergedHasId && num(merged.eps) > 0;

  if (formatsCompatible) {
    // Если merged не имел ID, а other имеет привязанный ID каталога и у merged заголовок от фильма/спешла конфликтует с форматом other (например, TV-сериал) — синхронизируем title/titleEn из other
    if (!mergedHasId && otherHasId) {
      const mFmtFromTitle = (typeof KirokuEngine !== 'undefined' && KirokuEngine.inferNormalizedFormat)
        ? KirokuEngine.inferNormalizedFormat({ title: merged.title, titleEn: merged.titleEn })
        : '';
      const otherFmt = typeof getEffectiveFormatForMatch === 'function'
        ? getEffectiveFormatForMatch(other)
        : String(other.format || '').toUpperCase();
      const titleConflictsWithOther = Boolean(mFmtFromTitle && otherFmt && mFmtFromTitle !== otherFmt);
      if (titleConflictsWithOther) {
        if (other.title) merged.title = other.title;
        if (other.titleEn) merged.titleEn = other.titleEn;
      }
    }

    const keysToFill = ['aniId', 'mal', 'shikiId', 'mdId', 'tmdb', 'imdbId', 'poster', 'titleEn', 'romaji', 'titleOrig', 'alt', 'year', 'extRating', 'extSrc', 'description', 'author', 'studio', 'cast', 'source', 'eps', 'vols', 'dur', 'format', 'subKind', 'recBy', 'trailerId'];
    keysToFill.forEach(k => {
      if (k === 'vols' && merged.volsCleared) return;
      if (mergedProtectedMeta && !otherHasId && (k === 'titleEn' || k === 'titleOrig' || k === 'format' || k === 'eps')) return;
      if (!merged[k] && other[k]) merged[k] = other[k];
    });
    if (other.title && hasRu(other.title) && !hasRu(merged.title)) {
      if (!merged.titleEn && merged.title) merged.titleEn = merged.title;
      merged.title = other.title;
    }

    // При объединении дублей многосерийного сериала (TV vs ONA / ошибочная OVA с >= 6 сериями) предпочитаем TV (или ONA вместо OVA)
    const fmtRank = f => {
      const u = String(f || '').toUpperCase();
      if (u === 'TV') return 3;
      if (u === 'TV_SHORT') return 2;
      if (u === 'ONA') return 1;
      return 0;
    };
    const mEps = Math.max(num(merged.eps), num(other.eps));
    if (mEps >= 6 && fmtRank(other.format) > fmtRank(merged.format)) {
      merged.format = other.format;
    }
  }
  // Если после объединения у записи есть внешний ID, снимаем метку «Добавлено вручную»
  if (hasExternalCatalogId(merged)) {
    merged.isManual = false;
    if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.stripSystemManualListFromUserLists === 'function') {
      merged.lists = KirokuEngine.stripSystemManualListFromUserLists(merged.lists || []);
    } else if (Array.isArray(merged.lists)) {
      merged.lists = merged.lists.filter(l => l !== SYSTEM_MANUAL_LIST_KEY && l !== 'Добавлено вручную');
    }
    delete merged.skipAutoMatch;
  }
  if (merged.eps && merged.watchedEps > merged.eps) {
    merged.eps = Number(other.eps) >= merged.watchedEps ? other.eps : 0;
  }
  merged.needsReview = Boolean(best.needsReview || other.needsReview);
  delete merged._invalidNumbers;
  delete merged._knownStatusFromImport;
  return fix(merged);
}

function detectCollectionDuplicateGroups() {
  const indexBuckets = new Map();
  const pushIdx = (key, idx) => {
    if (!key) return;
    let b = indexBuckets.get(key);
    if (!b) { b = []; indexBuckets.set(key, b); }
    b.push(idx);
  };
  const getCjkBucketKey = it => {
    if (typeof KirokuEngine === 'undefined' || typeof KirokuEngine.extractCjkCore !== 'function') return '';
    const c = KirokuEngine.extractCjkCore(it.titleOrig || it.orig || it.origTitle || it.title || '');
    return c && c.length >= 2 ? ('cjk:' + c) : '';
  };
  const collectKeysForItem = it => {
    const keys = [];
    if (!it || KirokuEngine.hasManualOrigin(it)) return keys;
    if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.extractItemExternalIdSet === 'function') {
      const ids = KirokuEngine.extractItemExternalIdSet(it);
      if (ids.tmdb) keys.push('tmdb:' + ids.tmdb);
      if (ids.imdb) keys.push('imdb:' + ids.imdb);
      if (ids.ani > 0) keys.push(`ani:${ids.ns}:${ids.ani}`);
      ids.mals.forEach(m => keys.push(`mal:${ids.ns}:${m}`));
      if (ids.md) keys.push(`md:${ids.ns}:${ids.md}`);
      if (ids.kitsu) keys.push('kitsu:' + ids.kitsu);
      if (it.videoKey) keys.push(it.videoKey);
      const yr = parseInt(it.year, 10) || 0;
      const bucket = typeof KirokuEngine.normalizeContentTypeBucket === 'function' ? KirokuEngine.normalizeContentTypeBucket(it) : '';
      if (yr >= 1900 && bucket && !KirokuEngine.isAnimeRecord(it)) keys.push(`yt:${ids.ns}:${yr}:${bucket}`);
    } else {
      if (it.tmdb) keys.push('tmdb:' + it.tmdb);
      if (it.imdbId) keys.push('imdb:' + it.imdbId);
      if (Number(it.aniId) > 0) keys.push('ani:' + it.aniId);
      const malKey = Number(it.mal) || Number(it.shikiId) || 0;
      if (malKey > 0) keys.push('mal:' + malKey);
      if (Number(it.shikiId) > 0 && Number(it.shikiId) !== malKey) keys.push('mal:' + it.shikiId);
      if (it.mdId) keys.push('md:' + it.mdId);
    }
    const meta = getCachedItemNormMeta(it);
    meta.indexed.forEach(nt => keys.push('t:' + nt));
    const cjkK = getCjkBucketKey(it);
    if (cjkK) keys.push(cjkK);
    return keys;
  };
  const itemKeysCache = items.map((it, idx) => {
    const ks = collectKeysForItem(it);
    ks.forEach(k => pushIdx(k, idx));
    return ks;
  });

  const getPeerIndices = idx => {
    const out = new Set();
    const ks = itemKeysCache[idx] || [];
    for (const k of ks) {
      const bucket = indexBuckets.get(k);
      if (bucket) {
        for (const peerIdx of bucket) out.add(peerIdx);
      }
    }
    return out;
  };

  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.clusterDuplicateItemGroups === 'function') {
    return KirokuEngine.clusterDuplicateItemGroups(items, same, getPeerIndices);
  }
  const visitedIdx = new Set();
  const groups = [];
  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    if (!a || visitedIdx.has(i)) continue;
    const grp = [a];
    visitedIdx.add(i);
    for (const j of getPeerIndices(i)) {
      if (visitedIdx.has(j) || !items[j]) continue;
      if (same(a, items[j])) {
        grp.push(items[j]);
        visitedIdx.add(j);
      }
    }
    if (grp.length > 1) groups.push(grp);
  }
  return groups;
}

// Один путь сохранения для явного объединения и привязки к существующей записи.
async function saveMergedRecords(plan) {
  const { nextItems, winners, removedRawIds, removedDocIds } = plan;
  const uid = user.uid;
  const session = _cloudSessionToken;
  const current = () => user?.uid === uid && session === _cloudSessionToken;
  const removed = new Set(removedRawIds.map(String));
  const docIds = new Set([...removedDocIds, ...[...removed].map(id => uid + '_' + id)]);
  for (const id of removed) window._recentlyDeletedIds.add(id);
  for (const id of docIds) {
    window._recentlyDeletedIds.add(id);
    const pending = _cloudSaveTimers.get(id);
    if (pending) {
      clearTimeout(pending.timer);
      pending.resolve();
      _cloudSaveTimers.delete(id);
    }
  }
  if (!user.isLocal) addPendingDeletes([...docIds], uid);
  for (let i = uncertainMatchesQueue.length - 1; i >= 0; i--) {
    if (removed.has(String(uncertainMatchesQueue[i].item.id))) uncertainMatchesQueue.splice(i, 1);
  }
  saveUncertainMatchesCache();
  items = nextItems;
  let result;
  try {
    result = await batchSaveItems(winners, { allowSafetyShrink: true });
    if (current() && !user.isLocal && !isChunkStorageEnabled() && result.synced) await flushPendingCloudChanges();
  } catch (error) {
    if (current()) result = { synced: false, localSaved: await flushLocalItemsNow({ allowSafetyShrink: true }) };
  }
  if (!current()) return null;
  if (!user.isLocal && getPendingDeletes(uid).length) schedulePendingQueueAutoRetry(uid);
  refresh();
  return result;
}

async function commitDuplicateGroupsMerge(groups, opts = {}) {
  const stopped = { mergedGroups: 0, deletedCount: 0, ok: false };
  if (!groups.length || !loaded || !user) return stopped;
  const snapshot = opts.snapshot || preparePreOperationJsonSnapshot('dedup');
  if (!await persistPreOpSnapshotToSafetyCache(snapshot) || !isCurrentBackupSnapshot(snapshot)) {
    if (snapshot.session === _cloudSessionToken) toast('Объединение отменено. Данные изменились или не удалось проверить снимок.', true);
    return stopped;
  }
  const live = new Set(items);
  if (groups.some(group => group.some(it => !live.has(it) || KirokuEngine.hasManualOrigin(it)))) return stopped;
  if (opts.exportBackup && !snapshot.downloadStarted) downloadPreOpJsonSnapshot(snapshot);
  const score = it => opts.preferred?.has(it) ? Infinity : itemCompletenessScore(it);
  const merge = (a,b) => opts.linkedIds?.has(String(b.id))
    ? KirokuEngine.linkSavedPair(a,b) : mergeTwoDuplicateItems(a,b);
  const plan = KirokuEngine.planDuplicateMerge(items, groups, score, merge, {
    uid: user.uid, getDocIdFn: getCloudDocId
  });
  const changed = new Set([...plan.removedItems, ...plan.winners].map(it => String(it.id)));
  const before = items.filter(it => changed.has(String(it.id))).map(it => structuredClone(it));
  const expected = new Map(plan.winners.map(it => [String(it.id), KirokuEngine.snapshotItemFields(it)]));
  const result = await saveMergedRecords(plan);
  if (!result) return stopped;
  const summary = { mergedGroups: groups.length, deletedCount: plan.removedItems.length, ok: true };
  if (!result.localSaved) toast('Не удалось записать изменения в браузере. До закрытия вкладки скачай JSON.', true);
  else if (!opts.suppressToast) {
    const message = 'Объединено групп — ' + groups.length + '. Убрано повторов — ' + plan.removedItems.length + '.' +
      (result.synced ? '' : ' Ожидается синхронизация.');
    toast(message, false, {
      label: '↩ Отменить объединение',
      fn: async () => {
        if (snapshot.session !== _cloudSessionToken || snapshot.uid !== getBackupScopeUid()) return;
        // Не откатываем другие карточки и более свежие правки поверх объединения.
        const affected = items.filter(it => changed.has(String(it.id)));
        if (affected.length !== expected.size || affected.some(it => !expected.has(String(it.id)) ||
            KirokuEngine.changedItemFields(it, expected.get(String(it.id))).length)) {
          return toast('Карточки изменились. Для сравнения открой снимок «До объединения».', true);
        }
        clearRestoredItemDeletes(before, snapshot.uid);
        items = items.filter(it => !changed.has(String(it.id))).concat(before);
        refresh();
        try {
          const saved = await batchSaveItems(before);
          if (snapshot.session !== _cloudSessionToken) return;
          toast(!saved.localSaved ? 'Скачай JSON до закрытия вкладки.' :
            saved.synced ? 'Объединение отменено.' : 'Записи возвращены. Ожидается синхронизация.', !saved.localSaved);
        } catch (e) {
          if (snapshot.session === _cloudSessionToken) toast('Записи возвращены. Проверь синхронизацию.', true);
        }
      }
    });
  }
  return summary;
}

async function autoMergeExactDuplicatesInCollection(opts = {}) {
  const groups = detectCollectionDuplicateGroups();
  if (!groups.length) return { mergedGroups: 0, deletedCount: 0, ok: true };
  const split = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.splitDuplicateGroupsByAutoEligibility === 'function')
    ? KirokuEngine.splitDuplicateGroupsByAutoEligibility(groups)
    : { autoGroups: [], manualGroups: groups };
  if (!split.autoGroups.length) return { mergedGroups: 0, deletedCount: 0, ok: true };
  return await commitDuplicateGroupsMerge(split.autoGroups, {
    exportBackup: false,
    autoMode: true,
    suppressToast: Boolean(opts.suppressToast)
  });
}
window.autoMergeExactDuplicatesInCollection = autoMergeExactDuplicatesInCollection;

async function undoVideoLink(item, link) {
  const session = _cloudSessionToken;
  const snapshot = preparePreOperationJsonSnapshot('dedup');
  const message = 'Отменить связь с «' + link.card.title + '»? ' +
    (link.saved ? 'Вторая запись вернётся в коллекцию. Последующие правки основной сохранятся.' : 'Основная запись останется в коллекции.');
  if (!await uiConfirm(message, 'Отменить связь') || session !== _cloudSessionToken) return;
  if (!items.includes(item) || !item.confirmedLinks?.includes(link) ||
      !await persistPreOpSnapshotToSafetyCache(snapshot) || !isCurrentBackupSnapshot(snapshot)) {
    toast('Проверь коллекцию. Связь не изменена.', true);
    return;
  }
  const restored = KirokuEngine.separateVideoLink(item,link);
  const [primary, second] = restored;
  if (second && items.some(it => String(it.id) === String(second.id))) {
    toast('Номер второй записи уже занят. Проверь коллекцию.',true);
    return;
  }
  clearRestoredItemDeletes(restored, snapshot.uid);
  items = items.map(it => it === item ? primary : it);
  if (second) items.push(second);
  const result = await batchSaveItems(restored);
  if (session !== _cloudSessionToken) return;
  refresh();
  toast(!result.localSaved && !result.synced ? 'Не удалось сохранить изменения. Скачай JSON.' : 'Связь отменена.');
  return primary;
}

async function findAndMergeDuplicatesModal() {
  if (staleLocalSession === _cloudSessionToken) return toast(staleTabMessage, true);
  hideModalElement('dataModal');

  const groups = detectCollectionDuplicateGroups();
  // Слабые совпадения доступны только в ручном диалоге. Одну запись
  // нельзя одновременно включить в несколько операций.
  const taken = new Set(groups.flat());
  const possible = new Set();
  const index = createFastDuplicateIndex();
  for (const item of items) {
    if (KirokuEngine.hasManualOrigin(item) || taken.has(item) || item.confirmedLinks?.length || item._noteVariants?.length) continue;
    for (const other of index.possible(item)) {
      const pair = [other,item];
      possible.add(pair);
      groups.push(pair);
    }
    index.add(item);
  }
  if (!groups.length) {
    return toast('Повторов не найдено — все записи в твоей коллекции уникальны! ✨');
  }

  const split = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.splitDuplicateGroupsByAutoEligibility === 'function')
    ? KirokuEngine.splitDuplicateGroupsByAutoEligibility(groups)
    : { autoGroups: [], manualGroups: groups };
  const autoRefSet = new Set(split.autoGroups || []);
  const preDedupSnapshot = preparePreOperationJsonSnapshot('dedup');

  const totalExtra = groups.reduce((s, g) => s + g.length - 1, 0);
  const selected = new Map();
  const confirmed = await dlgOpen(() => {
    $('dlgTitle').textContent = `🧹 Найдено групп дублей: ${groups.length} (лишних записей: ${totalExtra})`;
    if (possible.size) $('dlgTitle').textContent = 'Проверка повторов и возможных пар';
    $('dlgText').textContent = 'Для каждой группы выбери основную запись или пропусти группу. Её оценка, дата и оценки по критериям имеют приоритет. Заметки и подборки объединятся. Сохраним больший прогресс, а при повторе — прогресс повтора.';
    const body = $('dlgBody'); body.replaceChildren();
    const offerEl = createPreOpSnapshotOfferElement(preDedupSnapshot);
    if (offerEl) body.append(offerEl);
    const wrap = el('div', 'import-preview-list');
    const sync = () => {
      const count = [...selected.keys()].reduce((sum, group) => sum + group.length - 1, 0);
      const chosen = [...selected.keys()].flat();
      const overlap = new Set(chosen).size !== chosen.length;
      $('dlgOk').disabled = !count || overlap;
      $('dlgOk').textContent = overlap ? 'Выбери одну пару для каждой записи' :
        count ? 'Объединить · убрать ' + count : 'Выбери записи';
    };
    groups.forEach((group, index) => {
      const sorted = [...group].sort((a, b) => itemCompletenessScore(b) - itemCompletenessScore(a));
      const row = el('div', 'import-decision');
      const select = el('select');
      select.id = 'dedupWinner' + index;
      const label = el('label', null, 'Основная запись · ' + sorted[0].title);
      label.htmlFor = select.id;
      if (possible.has(group)) {
        row.append(el('b', null, 'Возможная пара · свяжи только если это одно произведение'));
        row.append(el('div', 'meta', 'Вторую запись можно вернуть на странице тайтла.'));
      }
      row.append(label);
      select.add(new Option('Пропустить группу', ''));
      sorted.forEach((it, i) => {
        if (possible.has(group)) row.append(el('div','meta', KirokuEngine.cardSourceLabel(it)));
        row.append(el('div', 'meta', (i + 1) + '. ' + importRecordLabel(it) + ' · ' + personalValuesLabel(it)));
        select.add(new Option((i + 1) + '. ' + it.title + ' · ' + personalValuesLabel(it), String(i)));
      });
      select.value = !possible.has(group) && autoRefSet.has(group) ? '0' : '';
      select.onchange = () => {
        if (select.value === '') selected.delete(group);
        else selected.set(group, sorted[Number(select.value)]);
        sync();
      };
      select.onchange();
      row.append(select);
      wrap.append(row);
    });
    body.append(wrap);
  }, 'Объединить', false, () => selected.size > 0);
  if (!confirmed) return false;
  const result = await commitDuplicateGroupsMerge([...selected.keys()], {
    snapshot: preDedupSnapshot, preferred: new Set(selected.values()), exportBackup: true,
    linkedIds:new Set([...selected.keys()].filter(pair => possible.has(pair)).flat().map(it => String(it.id)))
  });
  return result.ok;
}
window.findAndMergeDuplicatesModal = findAndMergeDuplicatesModal;

// ---------- КНОПКА «🔗 Связать коллекцию с каталогом» (Исправлен Этап 1 п.11) ----------
function hasExternalCatalogId(it) {
  if (KirokuEngine.isManualTitleItem(it)) return false;
  return Boolean(Number(it.aniId) > 0 || Number(it.mal) > 0 || Number(it.shikiId) > 0 || (KirokuEngine.isAnimeRecord(it) && Number(it.kitsuId) > 0) || Boolean(it.mdId) || (it.tmdb && String(it.tmdb).includes('/')));
}

// Хранение попыток связывания и очереди спорных совпадений в localStorage (чтобы не засорять документы в базе и восстанавливать очередь после перезагрузки — Этап 1 п.11)
function getLinkAttemptsMap() {
  try { return JSON.parse(localStorage.getItem(getUidStorageKey('linkAttemptsMap')) || '{}'); } catch (e) { return {}; }
}
function recordItemLinkAttempt(itemId) {
  try {
    const m = getLinkAttemptsMap();
    m[String(itemId)] = Date.now();
    localStorage.setItem(getUidStorageKey('linkAttemptsMap'), JSON.stringify(m));
  } catch (e) {}
}
function getItemLastLinkAttempt(it) {
  const m = getLinkAttemptsMap();
  return Number(m[String(it.id)] || it.lastLinkAttempt || 0);
}

let catalogLinkJob = null;

function captureCatalogSession() {
  const uid = user?.uid, token = _cloudSessionToken;
  return () => loaded && user?.uid === uid && token === _cloudSessionToken && staleLocalSession !== token;
}

function saveUncertainMatchesCache() {
  const serialized = uncertainMatchesQueue.slice(0, 150).map(u => ({ itemId: u.item.id, candidates: u.candidates }));
  const key = getUidStorageKey('uncertainMatchesCache');
  idbVault.set(key, serialized);
  try {
    localStorage.setItem(key, JSON.stringify(serialized));
  } catch (e) {}
}

async function restoreUncertainMatchesFromStorage() {
  if (!items.length) return;
  const current = captureCatalogSession();
  try {
    const key = getUidStorageKey('uncertainMatchesCache');
    let raw = await idbVault.get(key);
    if (!current()) return;
    if (!Array.isArray(raw) || !raw.length) {
      raw = JSON.parse(localStorage.getItem(key) || '[]');
    }
    if (Array.isArray(raw) && raw.length) {
      const existingIds = new Set(uncertainMatchesQueue.map(u => String(u.item.id)));
      let pruned = false;
      raw.forEach(entry => {
        if (existingIds.has(String(entry.itemId))) return;
        const it = items.find(x => String(x.id) === String(entry.itemId) && !KirokuEngine.hasManualOrigin(x) && !hasExternalCatalogId(x) && !x.skipAutoMatch);
        if (!it || !Array.isArray(entry.candidates) || !entry.candidates.length) {
          pruned = true;
          return;
        }
        const allowCross = !['Аниме', 'Манга', 'Ранобэ'].includes(String(it.category || ''));
        const cleanCands = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.filterAmbiguousCatalogCandidates === 'function')
          ? KirokuEngine.filterAmbiguousCatalogCandidates(it, entry.candidates, { allowCrossFilmToTv: allowCross, maxResults: 5 })
          : entry.candidates;
        if (cleanCands.length) {
          uncertainMatchesQueue.push({ item: it, candidates: cleanCands });
          existingIds.add(String(it.id));
        } else {
          pruned = true;
        }
      });
      if (pruned) saveUncertainMatchesCache();
    }
    if (uncertainMatchesQueue.length) {
      updateCatalogLinkProgressUI(`📋 Спорные совпадения для проверки: ${uncertainMatchesQueue.length} шт.`, false);
    }
  } catch (e) {}
}

// Этап 1 п.11 + Шаг 1: аккуратная привязка с защитой от перезаписи чужого контента и авто-починкой сериалов TMDB
function applyCatalogMatchToItem(it, match, allowFillMissingIds = true, forceManual = false) {
  if (!it || !match || KirokuEngine.hasManualOrigin(it)) return;
  if (!forceManual && (KirokuEngine.catalogIdentityConflict(it, match) ||
      KirokuEngine.matchesConfirmedLink(it, match) || KirokuEngine.possibleVideoPair(it,match))) return;
  const oldProgress = it.watchedEps;
  const oldTotal = it.eps;
  const itHasId = hasExternalCatalogId(it);
  const matchHasId = hasExternalCatalogId(match);
  const sameExternalId = Boolean(
    (Number(it.aniId) > 0 && Number(match.aniId) > 0 && Number(it.aniId) === Number(match.aniId))
    || (Number(it.mal) > 0 && Number(match.mal) > 0 && Number(it.mal) === Number(match.mal))
    || (Number(it.shikiId) > 0 && Number(match.shikiId) > 0 && Number(it.shikiId) === Number(match.shikiId))
    || (Number(it.kitsuId) > 0 && Number(it.kitsuId) === Number(match.kitsuId))
    || (it.mdId && match.mdId && String(it.mdId) === String(match.mdId))
    || (it.tmdb && match.tmdb && String(it.tmdb) === String(match.tmdb))
    || (it.imdbId && match.imdbId && String(it.imdbId) === String(match.imdbId))
  );
  const isTvMatch = Boolean(String(match.tmdb || '').startsWith('tv/') || match.category === 'Сериал');
  const isDefaultFilmToTvUpgrade = Boolean(it.category === 'Фильм' && isTvMatch && String(it.format || '').toUpperCase() !== 'MOVIE');
  const isDefaultKinoToAnimeUpgrade = Boolean((it.category === 'Фильм' || it.category === 'Сериал') && match.category === 'Аниме' && !itHasId);
  const formatsCompatible = (typeof areItemsFormatAndEpsCompatible === 'function'
    ? areItemsFormatAndEpsCompatible(it, match)
    : true) || isDefaultFilmToTvUpgrade || isDefaultKinoToAnimeUpgrade;

  // Защита: если привязка не по точному совпадающему ID и не ручной выбор, а форматы/серии несовместимы — не привязываем!
  if (!forceManual && !sameExternalId && !formatsCompatible) return;

  const isRebindToDifferentEntity = Boolean(forceManual && itHasId &&
    (!sameExternalId || KirokuEngine.catalogIdentityConflict(it, match)));
  if (isRebindToDifferentEntity) {
    // Полная очистка старых ошибочных ID и метаданных каталога при перепривязке (личные поля status/fav/rating/myNote/lists/progress и загруженная вручную обложка сохраняются)
    delete it.aniId;
    delete it.mal;
    delete it.shikiId;
    delete it.kitsuId;
    delete it.videoKey;
    delete it.mdId;
    delete it.tmdb;
    delete it.imdbId;
    if (!(typeof isBase64DataUrl === 'function' && isBase64DataUrl(it.poster))) {
      delete it.poster;
    }
    delete it.posterFallbacks;
    delete it.banner;
    delete it.description;
    delete it.tags;
    delete it.eps;
    delete it.dur;
    delete it.vols;
    delete it.seasons;
    delete it.seasonsMeta;
    delete it.author;
    delete it.studio;
    delete it.cast;
    delete it.source;
    delete it.trailerId;
    delete it.format;
    delete it.subKind;
    delete it.isAdult;
    delete it.ongoing;
    delete it.upcoming;
    delete it.releaseStatus;
    delete it.year;
    delete it.endYear;
    delete it.endDate;
    delete it.extRating;
    delete it.extSrc;
    delete it.titleEn;
    delete it.romaji;
    delete it.titleOrig;
    delete it.alt;
    delete it.tmdbGenreIds;
    delete it.origLang;
    delete it.originCountry;
    delete it.isTmdbAnime;
    delete it.isAnimatedSeries;
    delete it._normCache;
  }

  if (allowFillMissingIds) {
    if (forceManual) {
      if (match.aniId) it.aniId = Number(match.aniId);
      if (match.mal) it.mal = Number(match.mal);
      if (match.shikiId) it.shikiId = Number(match.shikiId);
      if (match.kitsuId) it.kitsuId = Number(match.kitsuId);
      if (match.mdId) it.mdId = String(match.mdId);
      if (match.tmdb) it.tmdb = String(match.tmdb);
      if (match.imdbId) it.imdbId = String(match.imdbId);
      if (match.category === 'Аниме' && !match.tmdb && it.tmdb) delete it.tmdb;
      if ((match.category === 'Фильм' || match.category === 'Сериал') && match.tmdb && !match.mal && !match.aniId) {
        delete it.aniId;
        delete it.mal;
        delete it.shikiId;
        if (!match.kitsuId) delete it.kitsuId;
      }
    } else {
      if (match.aniId && !Number(it.aniId)) it.aniId = Number(match.aniId);
      if (match.mal && !Number(it.mal)) it.mal = Number(match.mal);
      if (match.shikiId && !Number(it.shikiId)) it.shikiId = Number(match.shikiId);
      if (match.kitsuId && !it.kitsuId) it.kitsuId = Number(match.kitsuId);
      if (match.mdId && !it.mdId) it.mdId = String(match.mdId);
      if (match.tmdb && !it.tmdb) it.tmdb = String(match.tmdb);
      if (match.imdbId && !it.imdbId) it.imdbId = String(match.imdbId);
    }
  }

  // Корректируем категорию при точном совпадении или ручном выборе (например, дефолтный «Фильм» из Кинопоиска -> «Сериал» или «Аниме»)
  if (match.category) {
    if (forceManual) {
      it.category = match.category;
    } else if (isDefaultFilmToTvUpgrade) {
      it.category = 'Сериал';
    } else if (isDefaultKinoToAnimeUpgrade) {
      it.category = 'Аниме';
    }
  }
  if (match.format && (!it.format || forceManual || isDefaultFilmToTvUpgrade)) it.format = match.format;
  if (match.isAdult) it.isAdult = true;
  if (match.subKind && it.category === 'Манга' && (!it.subKind || it.subKind === 'Манга' || forceManual)) it.subKind = match.subKind;

  const fbPosters = [];
  const pushP = u => {
    if (isValidPosterUrl(u) && !fbPosters.includes(String(u).trim())) fbPosters.push(String(u).trim());
  };
  if (forceManual && isValidPosterUrl(match.poster)) {
    pushP(match.poster);
    (match.posterFallbacks || []).forEach(pushP);
    pushP(it.poster);
    (it.posterFallbacks || []).forEach(pushP);
    it.poster = fbPosters[0];
    it.posterFallbacks = fbPosters.slice(0, 6);
  } else {
    pushP(it.poster);
    (it.posterFallbacks || []).forEach(pushP);
    pushP(match.poster);
    (match.posterFallbacks || []).forEach(pushP);
    if (fbPosters.length) {
      if (!isValidPosterUrl(it.poster)) it.poster = fbPosters[0];
      it.posterFallbacks = fbPosters.slice(0, 6);
    }
  }

  const cleanedTrailer = cleanYoutubeId(match.trailerId);
  if (cleanedTrailer && (!cleanYoutubeId(it.trailerId) || forceManual)) it.trailerId = cleanedTrailer;

  const itProtected = !forceManual && itHasId && num(it.eps) > 0 && (!matchHasId || !sameExternalId);
  const titleFmtHint = (typeof KirokuEngine !== 'undefined' && KirokuEngine.inferNormalizedFormat)
    ? KirokuEngine.inferNormalizedFormat({ title: it.title, titleEn: it.titleEn })
    : '';
  const matchFmt = typeof getEffectiveFormatForMatch === 'function'
    ? getEffectiveFormatForMatch(match)
    : String(match.format || '').toUpperCase();
  const staleTitleFormatConflict = Boolean(
    (sameExternalId || forceManual)
    && matchHasId
    && ((titleFmtHint && matchFmt && titleFmtHint !== matchFmt) || (forceManual && !formatsCompatible))
  );

  if (!itProtected) {
    if (forceManual) {
      if (match.title) it.title = match.title;
      if (match.en) it.titleEn = match.en;
      if (match.romaji) it.romaji = match.romaji;
      if (match.orig) it.titleOrig = match.orig;
      if (match.year) it.year = String(match.year);
    } else if (staleTitleFormatConflict) {
      if (match.title && (hasRu(match.title) || !hasRu(it.title))) it.title = match.title;
      if (match.en) it.titleEn = match.en;
    } else {
      if (match.title && hasRu(match.title) && !hasRu(it.title)) {
        if (!it.titleEn) it.titleEn = it.title;
        it.title = match.title;
      }
      if (match.en && !it.titleEn) it.titleEn = match.en;
    }
  }
  if (match.romaji && !it.romaji) it.romaji = match.romaji;
  if (match.orig && !it.titleOrig) it.titleOrig = match.orig;
  if (match.alt && !it.alt) it.alt = match.alt;
  if (match.year && !it.year) it.year = String(match.year);
  if (match.endYear && !it.endYear) it.endYear = String(match.endYear);
  if (match.endDate && !it.endDate) it.endDate = String(match.endDate);
  if (match.ext && (!it.extRating || forceManual)) { it.extRating = String(match.ext); it.extSrc = match.extSrc || match.src || ''; }
  if (match.desc && (!it.description || forceManual || (hasRu(match.desc) && !hasRu(it.description)))) it.description = match.desc;
  if (match.author && (!it.author || forceManual)) it.author = match.author;
  if (match.studio && (!it.studio || forceManual)) it.studio = match.studio;
  if (match.cast && (!it.cast || forceManual)) it.cast = match.cast;
  if (match.source && (!it.source || forceManual)) it.source = match.source;

  // Авто-починка метаданных сериалов (TMDB tv/*): тип, статус онгоинга, сезоны, серии и длительность одной серии
  if (isTvMatch && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.reconcileTvSeriesItemMetadata === 'function') {
    KirokuEngine.reconcileTvSeriesItemMetadata(it, match, { mutate: true });
  } else {
    if (match.eps && (!num(it.eps) || forceManual)) it.eps = match.eps;
    if (!it.volsCleared && match.vols && (!num(it.vols) || forceManual)) it.vols = match.vols;
    if (match.dur && ((typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.shouldReplaceItemDurationWithCatalog === 'function')
      ? KirokuEngine.shouldReplaceItemDurationWithCatalog(it, match.dur, { forceManual })
      : (!num(it.dur) || forceManual))) {
      it.dur = match.dur;
    }
    if (typeof match.ongoing === 'boolean' && (forceManual || match.ongoing)) it.ongoing = match.ongoing;
    if (typeof match.upcoming === 'boolean' && (forceManual || match.upcoming)) it.upcoming = match.upcoming;
    if (match.releaseStatus && (!it.releaseStatus || forceManual)) it.releaseStatus = match.releaseStatus;
    if (match.seasons && (!num(it.seasons) || forceManual)) it.seasons = match.seasons;
    if (Array.isArray(match.seasonsMeta) && match.seasonsMeta.length) it.seasonsMeta = match.seasonsMeta;
  }
  if (Array.isArray(match.tmdbGenreIds) && match.tmdbGenreIds.length) it.tmdbGenreIds = [...match.tmdbGenreIds];
  if (match.origLang) it.origLang = match.origLang;
  if (Array.isArray(match.originCountry) && match.originCountry.length) it.originCountry = [...match.originCountry];
  if (match.videoKey && !it.videoKey) it.videoKey = match.videoKey;
  if (match.isTmdbAnime) it.isTmdbAnime = true;
  if (match.isAnimatedSeries) it.isAnimatedSeries = true;

  if (Array.isArray(match.tags) && match.tags.length) {
    if (!it.tags || !it.tags.length || isRebindToDifferentEntity) {
      it.tags = [...match.tags];
    } else {
      const seenTags = new Set(it.tags.map(t => String(t).toLowerCase()));
      for (const tg of match.tags) {
        if (it.tags.length >= 12) break;
        const low = String(tg || '').toLowerCase();
        if (tg && !seenTags.has(low)) { seenTags.add(low); it.tags.push(tg); }
      }
    }
  }
  // Привязка не подтверждает неизвестный статус и не уменьшает личный прогресс.
  if (oldProgress && it.eps && Number(it.eps) < Number(oldProgress)) {
    it.eps = Number(oldTotal) >= Number(oldProgress) ? oldTotal : 0;
  }
  it.watchedEps = oldProgress;
  delete it._knownStatusFromImport;
  delete it.lastLinkAttempt;
  fix(it);
}

function dedupImportCandidatesList(lists) {
  const seen = new Map();
  const out = [];
  for (const list of (lists || [])) {
    if (!Array.isArray(list)) continue;
    for (const c of list) {
      if (!c) continue;
      const key = c.tmdb
        ? ('tmdb:' + c.tmdb)
        : Number(c.aniId) > 0
          ? ('ani:' + c.aniId)
          : Number(c.mal) > 0
            ? ('mal:' + c.mal)
            : Number(c.shikiId) > 0
              ? ('shiki:' + c.shikiId)
              : c.mdId
                ? ('md:' + c.mdId)
                : (`t:${normTitleStr(c.title || c.en || c.orig)}|${c.year || ''}|${c.category || ''}`);
      // Разные сезоны и спецвыпуски иногда имеют общий номер в одной базе.
      const previous = seen.get(key) || [];
      if (previous.some(x => !KirokuEngine.catalogIdentityConflict(x, c))) continue;
      previous.push(c);
      seen.set(key, previous);
      out.push(c);
    }
  }
  return out;
}

// Этап 1 п.11 + Шаг 1: строгий поиск с учётом оригинального названия, года, формата/типа и классификацией спорных позиций
async function findCatalogMatchForItem(it) {
  if (KirokuEngine.hasManualOrigin(it)) return { confident:false, match:null, candidates:[] };
  const isAni = ['Аниме', 'Манга', 'Ранобэ'].includes(it.category);
  const cleanSearchQuery = s => String(s || '')
    .replace(/\[(?:тв|tv|ova|ona|фильм|movie)[^\]]*\]/gi, ' ')
    .replace(/\((?:тв-?1|tv-?1|тв|tv|сериал|мини-сериал|\d{4})\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const isRateLimitErr = e => Boolean(e && (e.isRateLimit || e.status === 429 || /\b429\b/.test(e.message || '')));

  if (isAni) {
    const mType = it.category === 'Аниме' ? 'ANIME' : 'MANGA';
    // 1. Если уже есть aniId — запрашиваем строго по id (если AniList доступен)
    if (Number(it.aniId) > 0 && !isAniListBlockedNow()) {
      const byAni = await _anilistRaw(null, mType, { id: Number(it.aniId), per: 1 }).catch(() => []);
      const exact = byAni.filter(x => Number(x.aniId) === Number(it.aniId) && !KirokuEngine.catalogIdentityConflict(it, x));
      if (exact.length === 1) {
        try { await ruFull(exact[0]); } catch (e) {}
        return { confident: true, match: exact[0], candidates: byAni };
      }
    }
    // 2. Если уже есть idMal — запрашиваем по idMal (автофоллбэк в Shikimori GraphQL / Jikan при блоке AniList)
    if (Number(it.mal) > 0) {
      const byMal = await _anilistRaw(null, mType, { idMal: Number(it.mal), per: 3, format: it.category === 'Ранобэ' ? 'NOVEL' : undefined }).catch(() => []);
      const exact = byMal.filter(x => Number(x.mal) === Number(it.mal) && !KirokuEngine.catalogIdentityConflict(it, x));
      if (exact.length === 1) {
        try { await ruFull(exact[0]); } catch (e) {}
        return { confident: true, match: exact[0], candidates: byMal };
      }
    }
    // 2.5 Если уже есть mdId (MangaDex) — догружаем детали напрямую
    if (it.mdId && typeof _mangadexJson === 'function' && typeof mapMangaDexNode === 'function') {
      try {
        const mdResp = await _mangadexJson(`https://api.mangadex.org/manga/${encodeURIComponent(it.mdId)}?includes[]=cover_art&includes[]=author&includes[]=artist`, 6000);
        if (mdResp?.data) {
          const mdNode = mapMangaDexNode(mdResp.data, it.category === 'Ранобэ');
          return { confident: true, match: mdNode, candidates: [mdNode] };
        }
      } catch (e) {}
    }

    const qMain = cleanSearchQuery(it.title || it.titleEn || it.titleOrig);
    const qOrig = cleanSearchQuery(it.titleOrig || it.titleEn || it.romaji || '');
    if (!qMain && !qOrig) return { confident: false, match: null, candidates: [] };

    const evalAniCandidates = cands => {
      if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.scoreAndClassifyImportCatalogMatch === 'function') {
        return KirokuEngine.scoreAndClassifyImportCatalogMatch(it, cands, { allowCrossFilmToTv: false });
      }
      return { confident: false, match: null, candidates: cands };
    };

    const collected = [];
    // Шаг 3А: Shikimori GraphQL (сначала по основному, при отличии — также по оригинальному названию)
    try {
      const shMain = qMain ? await _shikiCatalogFallback(qMain, mType, { per: 6, format: it.category === 'Ранобэ' ? 'NOVEL' : undefined }) : [];
      if (Array.isArray(shMain) && shMain.length) collected.push(shMain);
      let curMerged = dedupImportCandidatesList(collected);
      let res = evalAniCandidates(curMerged);
      if (res.confident && res.match) {
        return { confident: true, match: res.match, candidates: res.candidates.slice(0, 5), needsFullEnrich: !isAniListBlockedNow() };
      }
      if (qOrig && normTitleStr(qOrig) !== normTitleStr(qMain)) {
        const shOrig = await _shikiCatalogFallback(qOrig, mType, { per: 6, format: it.category === 'Ранобэ' ? 'NOVEL' : undefined });
        if (Array.isArray(shOrig) && shOrig.length) collected.push(shOrig);
        curMerged = dedupImportCandidatesList(collected);
        res = evalAniCandidates(curMerged);
        if (res.confident && res.match) {
          return { confident: true, match: res.match, candidates: res.candidates.slice(0, 5), needsFullEnrich: !isAniListBlockedNow() };
        }
      }
    } catch (e) {
      if (isRateLimitErr(e)) throw e;
    }

    // Шаг 3Б: AniList GraphQL (предпочитаем латиницу / оригинал, если есть)
    const searchEn = qOrig || qMain;
    if (!isAniListBlockedNow() && searchEn) {
      const aniCands = await anilist(searchEn, mType, { per: 6 }).catch(e => {
        if (isRateLimitErr(e)) throw e;
        return [];
      });
      if (Array.isArray(aniCands) && aniCands.length) {
        collected.push(aniCands);
        const curMerged = dedupImportCandidatesList(collected);
        const res = evalAniCandidates(curMerged);
        if (res.confident && res.match) {
          try { await ruFull(res.match); } catch (e) {}
          return { confident: true, match: res.match, candidates: res.candidates.slice(0, 5) };
        }
      }
    }

    // Шаг 3В: Jikan v4 (+ MangaDex для манги/ранобэ)
    const extraTasks = [];
    if (typeof _jikanCatalogRaw === 'function' && searchEn) {
      extraTasks.push(_jikanCatalogRaw(searchEn, mType, { per: 6, format: it.category === 'Ранобэ' ? 'NOVEL' : undefined }).catch(e => {
        if (isRateLimitErr(e)) throw e;
        return [];
      }));
    }
    if (mType === 'MANGA' && typeof _mangadexCatalogRaw === 'function' && searchEn) {
      extraTasks.push(_mangadexCatalogRaw(searchEn, { per: 6, format: it.category === 'Ранобэ' ? 'NOVEL' : undefined }).catch(e => {
        if (isRateLimitErr(e)) throw e;
        return [];
      }));
    }
    if (extraTasks.length) {
      const extraLists = await Promise.all(extraTasks);
      extraLists.forEach(l => { if (Array.isArray(l) && l.length) collected.push(l); });
    }

    // Если это нумерованный полнометражный фильм франшизы (напр. «Наруто 6» 2009) и точного совпадения ещё нет — ищем все фильмы франшизы по базовому названию
    const numMovieInfoAni = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.extractNumberedMovieQueryInfo === 'function')
      ? KirokuEngine.extractNumberedMovieQueryInfo(it)
      : null;
    if (numMovieInfoAni && mType === 'ANIME') {
      const preRes = evalAniCandidates(dedupImportCandidatesList(collected));
      if (!preRes.confident) {
        try {
          const shMovies = await _shikiCatalogFallback(numMovieInfoAni.baseTitle, 'ANIME', { per: 12, format: 'MOVIE' }).catch(() => []);
          if (Array.isArray(shMovies) && shMovies.length) collected.push(shMovies);
        } catch (e) {}
        if (!isAniListBlockedNow()) {
          try {
            const aniMovies = await anilist(numMovieInfoAni.baseTitle, 'ANIME', { per: 12, format: 'MOVIE' }).catch(() => []);
            if (Array.isArray(aniMovies) && aniMovies.length) collected.push(aniMovies);
          } catch (e) {}
        }
      }
    }

    const finalMerged = dedupImportCandidatesList(collected);
    const finalRes = evalAniCandidates(finalMerged);
    const cleanFinalCands = Array.isArray(finalRes.filteredCandidates) ? finalRes.filteredCandidates : finalRes.candidates;
    if (finalRes.confident && finalRes.match) {
      try { await ruFull(finalRes.match); } catch (e) {}
      return { confident: true, match: finalRes.match, candidates: cleanFinalCands.slice(0, 5) };
    }
    return { confident: false, match: null, candidates: cleanFinalCands.slice(0, 5) };
  } else {
    const k = getActiveTmdbKey();
    // 1. Если у тайтла УЖЕ есть tmdb ('movie/123' или 'tv/123') — запрашиваем TMDB напрямую по этому ID
    if (it.tmdb && /^(movie|tv)\/\d+$/i.test(String(it.tmdb))) {
      try {
        const [mType, rawId] = String(it.tmdb).split('/');
        const d = await fetchTmdbJson(`https://api.themoviedb.org/3/${mType}/${rawId}?api_key=${encodeURIComponent(k)}&language=ru-RU&append_to_response=credits,videos,external_ids&include_video_language=ru,en,null`, 6000);
        if (d && d.id) {
          const orig = d.original_title || d.original_name || '';
          const dir = (d.credits?.crew || []).filter(c => c.job === 'Director').map(c => c.name);
          const by = (d.created_by || []).map(c => c.name);
          const castNames = (d.credits?.cast || []).slice(0, 6).map(c => c.name).filter(Boolean).join(', ');
          const vids = (d.videos?.results || []).filter(v => String(v.site || '').toLowerCase() === 'youtube');
          const pickedVid = vids.find(v => v.type === 'Trailer' && v.iso_639_1 === 'ru')
            || vids.find(v => v.type === 'Trailer' && v.official)
            || vids.find(v => v.type === 'Trailer')
            || vids[0];
          const p342 = d.poster_path ? 'https://image.tmdb.org/t/p/w342' + d.poster_path : '';
          const p500 = d.poster_path ? 'https://image.tmdb.org/t/p/w500' + d.poster_path : '';
          const normMeta = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeTmdbSeriesMetadata === 'function')
            ? KirokuEngine.normalizeTmdbSeriesMetadata(d, mType)
            : null;
          const matchObj = {
            title: d.title || d.name, en: orig, orig, alt: '',
            poster: p342,
            posterFallbacks: [p342, p500].filter(Boolean),
            banner: d.backdrop_path ? 'https://image.tmdb.org/t/p/w780' + d.backdrop_path : '',
            year: normMeta?.year || (d.release_date || d.first_air_date || '').slice(0, 4),
            ext: d.vote_count ? d.vote_average.toFixed(1) : '',
            tags: (d.genres || []).map(g => g.name || TG[g.id]).filter(Boolean),
            tmdb: mType + '/' + d.id, src: 'TMDB', desc: d.overview || '',
            mediaType: normMeta ? normMeta.mediaType : (mType === 'tv' ? 'tv' : 'movie'),
            category: normMeta ? normMeta.category : (mType === 'tv' ? 'Сериал' : 'Фильм'),
            format: normMeta ? normMeta.format : (mType === 'tv' ? 'TV' : 'MOVIE'),
            author: [...new Set([...by, ...dir])].slice(0, 2).join(', '),
            studio: (d.production_companies || []).slice(0, 2).map(c => c.name).join(', '),
            cast: castNames,
            trailerId: cleanYoutubeId(pickedVid?.key),
            imdbId: d.external_ids?.imdb_id || '',
            dur: normMeta ? normMeta.dur : (mType === 'tv' ? ((d.episode_run_time || [])[0] || d.last_episode_to_air?.runtime || 0) : (d.runtime || 0)),
            eps: normMeta ? normMeta.eps : (d.number_of_episodes || 0),
            seasons: normMeta ? normMeta.seasons : (d.number_of_seasons || 0),
            seasonsMeta: normMeta?.seasonsMeta,
            ongoing: normMeta ? normMeta.ongoing : (d.status === 'Returning Series' || d.status === 'In Production'),
            upcoming: normMeta ? normMeta.upcoming : false,
            releaseStatus: normMeta ? normMeta.releaseStatus : '',
            endDate: normMeta ? normMeta.endDate : (d.last_air_date || ''),
            endYear: normMeta ? normMeta.endYear : '',
            tmdbGenreIds: normMeta?.tmdbGenreIds,
            origLang: normMeta?.origLang || d.original_language || '',
            originCountry: normMeta?.originCountry,
            isTmdbAnime: Boolean(normMeta?.isTmdbAnime),
            isAnimatedSeries: Boolean(normMeta?.isAnimatedSeries)
          };
          return { confident: true, match: matchObj, candidates: [matchObj] };
        }
      } catch (e) {}
    }

    // 2. Поиск по imdbId (с одинарным слэшем /^tt\d+$/i!)
    if (it.imdbId && /^tt\d+$/i.test(it.imdbId)) {
      try {
        const fj = await fetchTmdbJson(`https://api.themoviedb.org/3/find/${encodeURIComponent(it.imdbId)}?api_key=${encodeURIComponent(k)}&language=ru-RU&external_source=imdb_id`, 6000);
        const hitM = (fj.movie_results || [])[0];
        const hitT = (fj.tv_results || [])[0];
        const x = hitM || hitT;
        if (x) {
          const mType = hitM ? 'movie' : 'tv';
          const orig = x.original_title || x.original_name || '';
          const p342 = x.poster_path ? 'https://image.tmdb.org/t/p/w342' + x.poster_path : '';
          const p500 = x.poster_path ? 'https://image.tmdb.org/t/p/w500' + x.poster_path : '';
          const matchObj = {
            title: x.title || x.name, en: orig, orig, alt: '',
            poster: p342,
            posterFallbacks: [p342, p500].filter(Boolean),
            year: (x.release_date || x.first_air_date || '').slice(0, 4),
            ext: x.vote_count ? x.vote_average.toFixed(1) : '',
            tags: (x.genre_ids || []).map(g => TG[g]).filter(Boolean),
            tmdb: mType + '/' + x.id, src: 'TMDB', desc: x.overview || '',
            category: mType === 'tv' ? 'Сериал' : 'Фильм',
            format: mType === 'tv' ? 'TV' : 'MOVIE'
          };
          try { Object.assign(matchObj, await tmdbInfo(matchObj)); } catch (e) {}
          return { confident: true, match: matchObj, candidates: [matchObj] };
        }
      } catch (e) {}
    }

    // 3. Поиск по русскому + оригинальному названию, с проверкой аниме-источников для импортов Кинопоиска
    const qMain = cleanSearchQuery(it.title || it.titleEn || it.titleOrig);
    const qOrig = cleanSearchQuery(it.titleOrig || it.titleEn || it.romaji || '');
    if (!qMain && !qOrig) return { confident: false, match: null, candidates: [] };

    const qMainClean = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.stripEditionSuffixesForSearch === 'function')
      ? KirokuEngine.stripEditionSuffixesForSearch(qMain)
      : qMain;
    const yearInt = parseInt(it.year, 10) || 0;
    const tmdbLists = [];
    if (qMainClean) tmdbLists.push(await tmdb(qMainClean).catch(() => []));
    if (qOrig && normTitleStr(qOrig) !== normTitleStr(qMainClean)) {
      tmdbLists.push(await tmdb(qOrig).catch(() => []));
    }
    let mergedCands = dedupImportCandidatesList(tmdbLists);

    const evalKino = list => (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.scoreAndClassifyImportCatalogMatch === 'function')
      ? KirokuEngine.scoreAndClassifyImportCatalogMatch(it, list, { allowCrossFilmToTv: true })
      : { confident: false, match: null, candidates: list };

    let res = evalKino(mergedCands);

    // Если /search/multi не дал уверенного совпадения, но известен год — делаем точечный запрос TMDB с фильтром по году (и при двоеточии/номере фильма — по базовой части названия)
    if (!res.confident && yearInt >= 1920 && yearInt <= 2100 && qMainClean) {
      const yearQueries = [qMainClean];
      if (qMainClean.includes(':')) {
        const beforeColon = qMainClean.split(':')[0].trim();
        if (beforeColon.length >= 4 && !yearQueries.includes(beforeColon)) yearQueries.push(beforeColon);
      }
      const numMovieKino = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.extractNumberedMovieQueryInfo === 'function')
        ? KirokuEngine.extractNumberedMovieQueryInfo(it)
        : null;
      if (numMovieKino && !yearQueries.includes(numMovieKino.baseTitle)) {
        yearQueries.push(numMovieKino.baseTitle);
      }
      const isTvOnly = it.category === 'Сериал';
      for (const yq of yearQueries) {
        if (res.confident) break;
        const yPath = isTvOnly
          ? `/search/tv?query=${encodeURIComponent(yq)}&first_air_date_year=${yearInt}`
          : `/search/movie?query=${encodeURIComponent(yq)}&year=${yearInt}`;
        const yHits = await tmdb('', yPath, isTvOnly ? 'tv' : 'movie').catch(() => []);
        if (Array.isArray(yHits) && yHits.length) {
          mergedCands = dedupImportCandidatesList([mergedCands, yHits]);
          res = evalKino(mergedCands);
        }
      }
    }

    // Если это потенциально аниме из файла Кинопоиска (ромадзи/CJK в оригинале, или в выдаче TMDB есть японская анимация, или нет уверенного TMDB-совпадения) — дотягиваем кандидатов из Shikimori
    const looksLikeAnimeImport = Boolean(
      /[\u3040-\u30ff\u4e00-\u9fff]/.test(qOrig)
      || /\b(?:no|wa|ga|wo|san|kun|chan|sama|monogatari|kishibe|yosuga|sora)\b/i.test(qOrig)
      || mergedCands.some(c => c && c.isTmdbAnime)
    );
    if ((!res.confident || looksLikeAnimeImport) && typeof _shikiCatalogFallback === 'function') {
      try {
        const aniQ = qOrig || qMain;
        const shList = await _shikiCatalogFallback(aniQ, 'ANIME', { per: 5 }).catch(() => []);
        if (Array.isArray(shList) && shList.length) {
          mergedCands = dedupImportCandidatesList([mergedCands, shList]);
          res = evalKino(mergedCands);
        }
      } catch (e) {}
    }

    const cleanKinoCands = Array.isArray(res.filteredCandidates) ? res.filteredCandidates : res.candidates;
    if (res.confident && res.match) {
      if (res.match.tmdb) {
        try { Object.assign(res.match, await tmdbInfo(res.match)); } catch (e) {}
        return { confident: true, match: res.match, candidates: cleanKinoCands.slice(0, 5) };
      }
      return { confident: true, match: res.match, candidates: cleanKinoCands.slice(0, 5), needsFullEnrich: !isAniListBlockedNow() };
    }
    return { confident: false, match: null, candidates: cleanKinoCands.slice(0, 5) };
  }
}

function updateCatalogLinkProgressUI(text, showStop = true) {
  const bar = $('catalogLinkProgressBar'), txt = $('catalogLinkProgressTxt'), revB = $('catalogLinkReviewBtn'), stopB = $('catalogLinkStopBtn');
  if (!bar || !txt) return;
  bar.style.display = text ? 'flex' : 'none';
  txt.textContent = text || '';
  if (stopB) stopB.style.display = showStop ? '' : 'none';
  if (revB) {
    revB.style.display = uncertainMatchesQueue.length ? '' : 'none';
    revB.textContent = `📋 Подтвердить спорные (${uncertainMatchesQueue.length})`;
  }
}

// Догрузка полных метаданных (описание, жанры, студия, автор, aniId) для совпадений из Shikimori
// пачками по 35 штук за 1 запрос к AniList (ускорение в 20–30 раз без 429) и фоллбэком на детальный API Shikimori
async function enrichItemsByMalIdsBatch(itemsWithMal, current) {
  const enriched = new Set();
  const valid = (itemsWithMal || []).filter(i => i && !KirokuEngine.hasManualOrigin(i) && Number(i.mal) > 0 && ['Аниме', 'Манга', 'Ранобэ'].includes(i.category));
  if (!valid.length) return enriched;

  if (!isAniListBlockedNow()) {
    for (const [mType, filterFn] of [['ANIME', i => i.category === 'Аниме'], ['MANGA', i => i.category !== 'Аниме']]) {
      const group = valid.filter(filterFn);
      if (!group.length) continue;
      const mals = [...new Set(group.map(i => Number(i.mal)).filter(Boolean))];
      for (let k = 0; k < mals.length; k += 35) {
        if (!current() || isAniListBlockedNow()) break;
        const chunkMals = mals.slice(k, k + 35);
        let aniListNodes = [];
        try {
          aniListNodes = await _anilistRaw(null, mType, { idMalIn: chunkMals, per: 50 });
        } catch (e) {}
        if (!current()) return enriched;
        for (const it of group) {
          if (!chunkMals.includes(Number(it.mal))) continue;
          const matches = (aniListNodes || []).filter(card => Number(card?.mal) === Number(it.mal) &&
            !KirokuEngine.catalogIdentityConflict(it, card));
          if (matches.length !== 1) continue;
          applyCatalogMatchToItem(it, matches[0], true);
          enriched.add(it);
        }
      }
    }
  }

  // Пакетная догрузка русских названий, описаний, жанров, студий и постеров через Shikimori GraphQL (до 50 ID за 1 запрос)
  const needShikiDetail = valid.filter(i => !i.description || !hasRu(i.description) || !(i.tags && i.tags.length) || !isValidPosterUrl(i.poster));
  for (const [mType, field, isAnime, filterFn] of [
    ['ANIME', 'animes', true, i => i.category === 'Аниме'],
    ['MANGA', 'mangas', false, i => i.category !== 'Аниме']
  ]) {
    const group = needShikiDetail.filter(filterFn);
    if (!group.length) continue;
    const shikiId = it => Number(it.shikiId || it.mal);
    const ids = [...new Set(group.map(shikiId).filter(Boolean))];
    const extraFields = isAnime
      ? 'episodes episodesAired duration origin studios{name} videos{url kind}'
      : 'chapters volumes publishers{name}';
    const gql = `query($ids:String,$limit:PositiveInt){${field}(ids:$ids,limit:$limit){id malId name russian english japanese synonyms kind status score airedOn{year} releasedOn{year} isCensored genres{id name russian} description poster{originalUrl mainUrl} ${extraFields}}}`;

    for (let k = 0; k < ids.length; k += 50) {
      if (!current()) return enriched;
      const chunk = ids.slice(k, k + 50);
      try {
        const gData = await shikiGraphQL(gql, { ids: chunk.join(','), limit: chunk.length });
        if (!current()) return enriched;
        const cards = (gData?.[field] || []).filter(node => chunk.includes(Number(node?.id)))
          .map(node => mapShikimoriGraphQLNode(node, mType, false));
        for (const it of group) {
          const hits = cards.filter(card => Number(card.shikiId) === shikiId(it) &&
            !KirokuEngine.catalogIdentityConflict(it, card));
          if (hits.length === 1) {
            const mapped = hits[0];
            enriched.add(it);
            if (mapped.desc && hasRu(mapped.desc) && (!it.description || !hasRu(it.description))) {
              it.description = mapped.desc;
            }
            if (Array.isArray(mapped.tags) && mapped.tags.length && (!it.tags || !it.tags.length)) {
              it.tags = mapped.tags;
            }
            applyCatalogMatchToItem(it, mapped, true);
          }
        }
      } catch (e) {}
    }
  }

  // Если у каких-то записей постер всё ещё пустой — дотягиваем через Jikan v4 (cdn.myanimelist.net)
  for (const it of valid) {
    if (!current()) return enriched;
    if (!isValidPosterUrl(it.poster) && Number(it.mal) > 0) {
      const jp = await _fetchJikanPoster(it.mal, it.category).catch(() => '');
      if (jp) { it.poster = jp; fix(it); enriched.add(it); }
    }
  }
  return enriched;
}

// Подбор и смена источника для записей из каталога или импорта.
async function applyManualItemCatalogBind(item, cand, opts = {}) {
  const noop = { action: 'noop', targetItem: null };
  if (!item || !cand || !items.includes(item) || KirokuEngine.hasManualOrigin(item)) return noop;
  const current = captureCatalogSession();
  const original = JSON.stringify(item);
  const unchanged = () => current() && items.includes(item) && JSON.stringify(item) === original;
  const automatic = Boolean(opts.automatic);
  const match = { ...cand };
  if (!automatic) {
    try {
      if (match.tmdb) Object.assign(match, await tmdbInfo(match));
      else if (['AniList', 'Jikan', 'MangaDex', 'Shikimori'].includes(match.src)) await ruFull(match);
    } catch (e) { /* Уже полученной карточки достаточно для ручного выбора. */ }
  }
  if (!unchanged() || (opts.dialog && dlgDone !== opts.dialog)) return noop;
  if (automatic && (!KirokuEngine.hasExternalCatalogIdPure(match) || KirokuEngine.catalogIdentityConflict(item, match) ||
      KirokuEngine.matchesConfirmedLink(item,match) || KirokuEngine.possibleVideoPair(item,match) ||
      (item.year && match.year && Number(item.year) !== Number(match.year) &&
        !KirokuEngine.haveSharedExternalCatalogId(item, match)))) return noop;

  const makePlan = (targetId, preferIncoming) => KirokuEngine.planManualItemBindToCatalog(items, item, match, {
    sameFn: same, mergeFn: mergeTwoDuplicateItems, targetId, preferIncoming,
    applyMatchFn: (it, card, fill, force) => applyCatalogMatchToItem(it, card, fill, force && !automatic),
    getDocIdFn: it => getCloudDocId({ ...it }), profObj: prof
  });
  let plan = makePlan();
  if (plan.action === 'choose' || plan.action === 'merge') {
    // Фоновый поиск никогда не удаляет карточки, даже с одинаковым номером.
    if (automatic) return noop;
    const snapshot = preparePreOperationJsonSnapshot('dedup');
    const targets = plan.candidates || items.filter(it => it.id === plan.targetItem.id);
    let select, priority;
    const confirmed = await dlgOpen(() => {
      $('dlgTitle').textContent = 'Объединить с записью в коллекции?';
      $('dlgText').textContent = 'После привязки останется одна карточка. Заметки и подборки объединятся. Сохраним снимок «До объединения».';
      const box = el('div', 'import-preview-list');
      const row = el('div', 'import-decision');
      row.append(el('b', null, importRecordLabel(item)), el('span', null, personalValuesLabel(item)));
      select = el('select');
      select.setAttribute('aria-label', 'Запись в коллекции');
      if (targets.length > 1) select.add(new Option('Выбери запись', ''));
      for (const target of targets) {
        select.add(new Option(importRecordLabel(target), String(target.id)));
        row.append(el('div', 'meta', importRecordLabel(target) + ' · ' + personalValuesLabel(target)));
      }
      priority = el('select');
      priority.setAttribute('aria-label', 'Оценка, критерии и дата при расхождении');
      priority.add(new Option('Оставить из коллекции', 'keep'));
      priority.add(new Option('Взять из этой записи', 'incoming'));
      const result = el('div', 'meta');
      select.onchange = priority.onchange = () => {
        $('dlgOk').disabled = !select.value;
        const chosen = select.value && makePlan(select.value, priority.value === 'incoming');
        result.textContent = chosen?.targetItem ? 'Итог · ' + personalValuesLabel(chosen.targetItem) : '';
      };
      select.onchange();
      row.append(select, el('span', null, 'Если различаются оценка, критерии или дата'), priority, result);
      box.append(row);
      $('dlgBody').replaceChildren(box);
    }, 'Объединить', false, () => Boolean(select.value));
    if (!confirmed || !unchanged()) return noop;
    if (!await persistPreOpSnapshotToSafetyCache(snapshot) || !unchanged() || !isCurrentBackupSnapshot(snapshot)) {
      if (current()) toast('Изменения отменены. Не удалось проверить снимок коллекции.', true);
      return noop;
    }
    plan = makePlan(select.value, priority.value === 'incoming');
    if (plan.action !== 'merge' || String(plan.targetItem.id) !== select.value) return noop;
    const saved = await saveMergedRecords({ ...plan, winners: [plan.targetItem] });
    if (!saved) return noop;
    return { ...plan, saved };
  }
  if (plan.action !== 'upgrade' || (automatic && !KirokuEngine.haveSharedExternalCatalogId(plan.targetItem, match))) return noop;
  if (!automatic) plan.targetItem.bindingUpdatedAt = Date.now();
  items = plan.nextItems;
  const index = uncertainMatchesQueue.findIndex(entry => entry.item.id === item.id);
  if (index >= 0) {
    uncertainMatchesQueue.splice(index, 1);
    saveUncertainMatchesCache();
  }
  if (!opts.skipCloudNow) {
    plan.saved = await batchSaveItems([plan.targetItem]);
    if (!current()) return noop;
  }
  return plan;
}

async function markItemAsSkippedForAutoMatch(it) {
  if (!it || !items.includes(it)) return;
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.markItemSkipAutoMatch === 'function') {
    KirokuEngine.markItemSkipAutoMatch(it, Date.now(), { mutate: true });
  } else {
    it.skipAutoMatch = true;
    it.updatedAt = Date.now();
  }
  const qIdx = uncertainMatchesQueue.findIndex(u => String(u?.item?.id) === String(it.id));
  if (qIdx > -1) uncertainMatchesQueue.splice(qIdx, 1);
  saveUncertainMatchesCache();
  saveLocalItems();
  try { await cloudSave(it); } catch (e) {}
}

async function startCatalogLinkingForList(targetList, manualTrigger = false, opts = {}) {
  const current = captureCatalogSession();
  if (!current()) return;
  if (catalogLinkJob?.current()) {
    if (manualTrigger) toast('Связывание с каталогом уже выполняется в фоне');
    return;
  }
  const now = Date.now();
  const queue = (targetList || []).filter(i => {
    if (!i || KirokuEngine.hasManualOrigin(i)) return false;
    if (i.skipAutoMatch === true && !opts.ignoreSkipFlag) return false;
    if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.isItemEligibleForAutoCatalogLink === 'function') {
      if (!KirokuEngine.isItemEligibleForAutoCatalogLink(i, {
        requireRichMeta: true, ignoreSkipFlag: opts.ignoreSkipFlag
      })) return false;
    } else {
      const isBrokenTv = Boolean(
        String(i.tmdb || '').startsWith('tv/')
        && ((i.category !== 'Сериал' && i.category !== 'Аниме') || num(i.eps) <= 1 || num(i.dur) === 105 || !i.releaseStatus)
      );
      if (!isBrokenTv && hasExternalCatalogId(i) && i.poster && i.description && (i.tags || []).length && num(i.eps || i.dur)) return false;
    }
    const lastTry = getItemLastLinkAttempt(i);
    if (!manualTrigger && lastTry && (now - lastTry) < 86400000) return false;
    return true;
  });

  if (!queue.length) {
    await restoreUncertainMatchesFromStorage();
    if (!current()) return;
    if (manualTrigger) {
      const skippedCnt = (targetList || []).filter(i => i && !KirokuEngine.hasManualOrigin(i) && i.skipAutoMatch).length;
      const skipHint = skippedCnt > 0 ? ` (пропущено вручную: ${skippedCnt} шт.)` : '';
      toast(`Все подходящие тайтлы уже привязаны к базам ✓${skipHint}`, false, { label: '🧹 Найти повторы', fn: () => findAndMergeDuplicatesModal() });
    }
    return;
  }

  const job = catalogLinkJob = { current, stopped: false };
  const running = () => current() && catalogLinkJob === job && !job.stopped;
  if (manualTrigger) hideModalElement('dataModal');
  try { localStorage.setItem(getUidStorageKey('catalogLinkPending'), '1'); } catch (e) {}

  let linked = 0, failed = 0, deferred = false, localFailure = false;
  const pending = new Set();
  const changed = it => {
    if (!user.isLocal) it.dirty = true;
    pending.add(it);
    updateSingleItemCardInDOM(it.id);
  };
  const flush = async () => {
    if (!current() || !pending.size) return;
    const live = new Set(items);
    const changedItems = [...pending].filter(it => live.has(it));
    pending.clear();
    if (!changedItems.length) return;
    try {
      const result = await batchSaveItems(changedItems);
      deferred ||= !result.synced;
      localFailure ||= !result.localSaved;
    } catch (e) {
      deferred = true;
      if (current()) localFailure ||= !await flushLocalItemsNow();
    }
  };

  // Работаем с копиями. Пока каталог отвечает, карточку могли изменить или удалить.
  const enrich = async (group, count) => {
    const originals = group.map(it => JSON.stringify(it));
    const copies = originals.map(json => JSON.parse(json));
    const enriched = await enrichItemsByMalIdsBatch(copies, running);
    if (!running()) return;
    group.forEach((it, i) => {
      if (!items.includes(it) || JSON.stringify(it) !== originals[i]) return;
      if (!enriched.has(copies[i])) {
        if (count) failed++;
        return;
      }
      if (count) linked++;
      recordItemLinkAttempt(it.id);
      if (!KirokuEngine.changedItemFields(copies[i], it).length) return;
      Object.assign(it, copies[i]);
      changed(it);
    });
  };

  try {
    const byMal = new Set(queue.filter(it => Number(it.mal) > 0 && (!it.aniId || !it.description || !it.tags?.length)));
    const known = [...byMal];
    for (let i = 0; i < known.length && running(); i += 105) {
      updateCatalogLinkProgressUI('Загружаю сведения по номерам · ' + (i + 1) + ' из ' + known.length);
      await enrich(known.slice(i, i + 105), true);
      if (pending.size >= 100) await flush();
    }

    const remaining = queue.filter(it => !byMal.has(it));
    const needDetails = [];
    for (let idx = 0; idx < remaining.length && running(); idx += 2) {
      const slice = remaining.slice(idx, idx + 2);
      updateCatalogLinkProgressUI('Ищу в каталоге · ' + (idx + 1) + ' из ' + remaining.length + ' · ' + slice[0].title);
      let rateLimit = false;
      await Promise.all(slice.map(async it => {
        if (!items.includes(it) || KirokuEngine.hasManualOrigin(it) || (it.skipAutoMatch && !opts.ignoreSkipFlag)) return;
        const original = JSON.stringify(it);
        try {
          const probe = { ...it };
          const res = await findCatalogMatchForItem(probe);
          if (!running() || !items.includes(it) || original !== JSON.stringify(it)) return;
          if (res.confident && res.match) {
            const plan = await applyManualItemCatalogBind(it, res.match, { automatic: true, skipCloudNow: true });
            if (!current()) return;
            if (plan.action === 'upgrade') {
              linked++;
              recordItemLinkAttempt(it.id);
              changed(plan.targetItem);
              if (res.needsFullEnrich && plan.targetItem.mal) needDetails.push(plan.targetItem);
              return;
            }
          }
          const options = res.match && !res.candidates?.length ? [res.match] : res.candidates || [];
          const candidates = KirokuEngine.filterAmbiguousCatalogCandidates(probe, options, {
            allowCrossFilmToTv: !['Аниме', 'Манга', 'Ранобэ'].includes(it.category), maxResults: 5
          });
          if (!candidates.length || hasExternalCatalogId(it)) { failed++; return; }
          const index = uncertainMatchesQueue.findIndex(entry => entry.item.id === it.id);
          const entry = { item: it, candidates };
          if (index >= 0) uncertainMatchesQueue[index] = entry;
          else uncertainMatchesQueue.push(entry);
          recordItemLinkAttempt(it.id);
        } catch (e) {
          failed++;
          if (e?.isRateLimit || e?.status === 429 || /429/.test(e?.message)) rateLimit = true;
        }
      }));
      if (!running()) break;
      if (needDetails.length >= 24) await enrich(needDetails.splice(0), false);
      if (!running()) break;
      if (pending.size >= 120) await flush();
      else if (pending.size) saveLocalItems();
      if (idx + 2 < remaining.length) await ruWait(rateLimit ? 4000 : 360);
    }
    if (needDetails.length && running()) await enrich(needDetails, false);
  } catch (e) {
    failed++;
  } finally {
    await flush();
    if (catalogLinkJob === job) catalogLinkJob = null;
  }
  if (!current()) return;
  try { localStorage.removeItem(getUidStorageKey('catalogLinkPending')); } catch (e) {}
  saveUncertainMatchesCache();
  refresh();
  const review = uncertainMatchesQueue.length;
  updateCatalogLinkProgressUI(review ? 'Нужна проверка совпадений · ' + review : '', false);
  const message = (job.stopped ? 'Поиск остановлен. ' : '') + 'Привязано — ' + linked + ' из ' + queue.length + '.' +
    (failed ? ' Нет ответа или подходящей карточки — ' + failed + '.' : '') +
    (localFailure ? ' Не удалось сохранить в браузере. Скачай JSON.' : deferred ? ' Ожидается синхронизация.' : '');
  if (manualTrigger || localFailure || review) {
    toast(message, localFailure, review
      ? { label: 'Проверить спорные', fn: () => current() && openUncertainMatchesConfirmDialog() }
      : { label: 'Найти повторы', fn: () => current() && findAndMergeDuplicatesModal() });
  }
}

if ($('cleanupAndEnrichBtn')) {
  $('cleanupAndEnrichBtn').onclick = async () => {
    const ok = await uiActionConfirm(getDataActionDialogCfg('cleanupAndEnrich'));
    if (!ok) return;
    const session = _cloudSessionToken;
    if (await findAndMergeDuplicatesModal() === false || session !== _cloudSessionToken) return;
    const needLink = items.filter(i =>
      typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.isItemEligibleForAutoCatalogLink === 'function'
        ? KirokuEngine.isItemEligibleForAutoCatalogLink(i, { requireRichMeta: false })
        : (!i.skipAutoMatch && (!hasExternalCatalogId(i) || !i.poster || (!num(i.eps) && !num(i.dur))))
    );
    await startCatalogLinkingForList(needLink, true);
  };
}
if ($('catalogLinkStopBtn')) {
  $('catalogLinkStopBtn').onclick = () => {
    if (catalogLinkJob) catalogLinkJob.stopped = true;
    try { localStorage.removeItem(getUidStorageKey('catalogLinkPending')); } catch (e) {}
    updateCatalogLinkProgressUI('⏹ Фоновое связывание приостановлено.', false);
  };
}
if ($('catalogLinkReviewBtn')) {
  $('catalogLinkReviewBtn').onclick = () => openUncertainMatchesConfirmDialog();
}

async function searchManualCandidatesForItem(queryStr, item, categoryOverride = '') {
  if (KirokuEngine.hasManualOrigin(item)) return [];
  const q = String(queryStr || '').trim();
  if (!q) return [];
  const tasks = [];
  const catName = String(categoryOverride || item?.category || '');
  const isAll = catName === 'Все' || !catName;
  const isReading = catName === 'Манга' || catName === 'Ранобэ';
  if (isAll) {
    tasks.push(tmdb(q).catch(() => []));
    if (typeof _shikiCatalogFallback === 'function') {
      tasks.push(_shikiCatalogFallback(q, 'ANIME', { per: 6 }).catch(() => []));
      tasks.push(_shikiCatalogFallback(q, 'MANGA', { per: 4 }).catch(() => []));
    }
    if (!isAniListBlockedNow()) {
      tasks.push(anilist(q, 'ANIME', { per: 6 }).catch(() => []));
    }
  } else if (isReading) {
    if (typeof _shikiCatalogFallback === 'function') {
      tasks.push(_shikiCatalogFallback(q, 'MANGA', { per: 6, format: catName === 'Ранобэ' ? 'NOVEL' : undefined }).catch(() => []));
    }
    if (!isAniListBlockedNow()) {
      tasks.push(anilist(q, 'MANGA', { per: 6 }).catch(() => []));
    }
    if (typeof _mangadexCatalogRaw === 'function') {
      tasks.push(_mangadexCatalogRaw(q, { per: 6, format: catName === 'Ранобэ' ? 'NOVEL' : undefined }).catch(() => []));
    }
  } else if (catName === 'Аниме') {
    if (typeof _shikiCatalogFallback === 'function') {
      tasks.push(_shikiCatalogFallback(q, 'ANIME', { per: 8 }).catch(() => []));
    }
    if (!isAniListBlockedNow()) {
      tasks.push(anilist(q, 'ANIME', { per: 6 }).catch(() => []));
    }
    if (typeof _jikanCatalogRaw === 'function') {
      tasks.push(_jikanCatalogRaw(q, 'ANIME', { per: 5 }).catch(() => []));
    }
  } else {
    tasks.push(tmdb(q).catch(() => []));
    if (typeof _shikiCatalogFallback === 'function') {
      tasks.push(_shikiCatalogFallback(q, 'ANIME', { per: 5 }).catch(() => []));
    }
  }
  const lists = await Promise.all(tasks);
  const merged = dedupImportCandidatesList(lists);
  const probeItem = categoryOverride && categoryOverride !== 'Все'
    ? { ...(item || {}), title: q, category: categoryOverride }
    : { ...(item || {}), title: q };
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.scoreAndClassifyImportCatalogMatch === 'function') {
    const res = KirokuEngine.scoreAndClassifyImportCatalogMatch(probeItem, merged, { allowCrossFilmToTv: true });
    return res.candidates.slice(0, 10);
  }
  return merged.slice(0, 10);
}

function buildMatchCandidatePickerCard(item, initialCandidates, opts = {}) {
  const { onPicked, onSkip, skipLabel = 'Не искать больше', showCategorySelect = true } = opts;
  const box = el('div');
  box.className = 'match-picker-card';
  box.style.cssText = 'padding:10px;border-radius:var(--radius-md);background:rgba(255,255,255,.04);border:1px solid var(--bd)';

  const topRow = el('div', 'row');
  topRow.style.cssText = 'justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap';
  const titleWrap = el('div');
  titleWrap.style.flex = '1';
  const origPart = [item.titleOrig, item.titleEn].filter(Boolean).filter((v, idx, arr) => v !== item.title && arr.indexOf(v) === idx).join(' / ');
  titleWrap.append(el('b', null, `В коллекции: «${item.title}» (${item.year || 'год не указан'}, ${catLabel(item)}${num(item.eps) ? ', ' + item.eps + ' эп.' : ''})`));
  if (origPart) {
    const sub = el('div', 'meta', `Оригинал: ${origPart}`);
    sub.style.marginTop = '2px';
    titleWrap.append(sub);
  }
  topRow.append(titleWrap);
  if (typeof onSkip === 'function') {
    const skipB = el('button', 'btn btn-s', skipLabel);
    skipB.type = 'button';
    skipB.title = 'Оставить карточку как есть и больше не предлагать её при автопоиске';
    skipB.style.cssText = 'padding:4px 9px;font-size:11.5px;white-space:nowrap';
    skipB.onclick = async () => {
      skipB.disabled = true;
      await onSkip(box);
    };
    topRow.append(skipB);
  }
  box.append(topRow);

  // Встроенный ручной поиск варианта с выбором категории прямо внутри карточки
  const searchRow = el('div', 'row');
  searchRow.style.cssText = 'gap:6px;margin-top:8px;flex-wrap:wrap';
  const searchInp = el('input');
  searchInp.type = 'search';
  searchInp.value = item.titleOrig || item.titleEn || item.title || '';
  searchInp.placeholder = 'Уточни название или оригинал для поиска…';
  searchInp.setAttribute('aria-label', `Поиск варианта для «${item.title}»`);
  searchInp.style.cssText = 'flex:1;min-width:140px;padding:6px 10px;font-size:12.5px';

  let catSel = null;
  if (showCategorySelect) {
    catSel = el('select');
    catSel.setAttribute('aria-label', 'Категория поиска');
    catSel.style.cssText = 'padding:6px 8px;font-size:12px;max-width:130px';
    ['Все', 'Аниме', 'Фильм', 'Сериал', 'Манга', 'Ранобэ'].forEach(c => {
      catSel.add(new Option(c === 'Все' ? 'Все базы' : c, c));
    });
    if (['Аниме', 'Фильм', 'Сериал', 'Манга', 'Ранобэ'].includes(item.category)) {
      catSel.value = item.category;
    } else {
      catSel.value = 'Все';
    }
  }

  const searchBtn = el('button', 'btn btn-s', '🔍 Найти');
  searchBtn.type = 'button';
  searchBtn.style.cssText = 'padding:6px 10px;font-size:12px;white-space:nowrap';
  if (catSel) searchRow.append(searchInp, catSel, searchBtn);
  else searchRow.append(searchInp, searchBtn);
  box.append(searchRow);

  const cList = el('div');
  cList.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin-top:8px';
  box.append(cList);

  const openCandidatePage = cand => {
    // Закрываем диалог без асинхронного history.back(). Страница займёт его место.
    if (dlgDone) dlgDone(null, true);
    // Просмотр не использует живую запись коллекции, даже при полном
    // совпадении названия и года. Флаг сохраняется при переходах по истории.
    openFullTitlePage({ ...structuredClone(cand), _candidatePreview: true });
  };

  const renderCandidates = list => {
    cList.replaceChildren();
    if (!Array.isArray(list) || !list.length) {
      cList.append(el('div', 'meta', 'Подходящих вариантов не найдено — уточни название, смени базу выше и нажми «Найти».'));
      return;
    }
    list.forEach(cand => {
      const r = el('div', 'u-res-row');
      r.style.cssText = 'padding:6px 8px;background:rgba(0,0,0,.25);gap:8px;align-items:center';

      const posterBtn = el('button', 'cand-preview-poster-btn');
      posterBtn.type = 'button';
      posterBtn.title = 'Открыть страницу тайтла';
      posterBtn.setAttribute('aria-label', `Открыть страницу: ${cand.title || cand.en || 'вариант'}`);
      const im = el('img');
      im.src = safePosterUrl(cand.poster);
      im.alt = cand.title || '';
      im.style.borderRadius = 'var(--radius-md)';
      posterBtn.append(im);
      posterBtn.onclick = () => openCandidatePage(cand);

      const inf = el('div');
      inf.style.cssText = 'flex:1;min-width:0';
      const candOrig = cand.orig || cand.en || cand.romaji || '';
      const candEpsTxt = num(cand.eps) ? ` · ${cand.eps} эп.` : '';
      const candSrcTxt = cand.src ? ` · ${cand.src}` : '';

      const titleBtn = el('button', 'cand-preview-title-btn', cand.title || candOrig || 'Без названия');
      titleBtn.type = 'button';
      titleBtn.title = 'Открыть страницу тайтла';
      titleBtn.onclick = () => openCandidatePage(cand);
      inf.append(titleBtn);

      if (candOrig && candOrig !== cand.title) {
        const origLine = el('div', 'meta', candOrig);
        origLine.style.fontSize = '11.5px';
        inf.append(origLine);
      }
      const metaRow = el('div', 'meta', `${catLabel(cand)} · ${cand.year || '?'}${candEpsTxt} · ★ ${cand.ext || '—'}${candSrcTxt}`);
      inf.append(metaRow);
      if (cand._matchReason) {
        const isWarn = /другой год|другой оригинал|другой тип|другой формат/i.test(String(cand._matchReason));
        const badge = el('span', 'chip', cand._matchReason);
        badge.style.cssText = `margin-top:4px;font-size:11px;display:inline-block;${isWarn ? 'border-color:rgba(248,113,113,.45);color:#fca5a5' : 'border-color:rgba(74,222,128,.4);color:#86efac'}`;
        inf.append(badge);
      }

      const actions = el('div', 'cand-row-actions');
      const eyeBtn = el('button', 'btn btn-s cand-preview-eye-btn', '👁');
      eyeBtn.type = 'button';
      eyeBtn.title = 'Открыть страницу тайтла';
      eyeBtn.setAttribute('aria-label', `Подробнее: ${cand.title || candOrig || 'вариант'}`);
      eyeBtn.onclick = () => openCandidatePage(cand);

      const pickB = el('button', 'btn', 'Привязать');
      pickB.type = 'button';
      pickB.style.cssText = 'padding:5px 10px;font-size:12px;white-space:nowrap';
      pickB.onclick = async () => {
        pickB.disabled = true;
        pickB.textContent = '⏳…';
        try {
          const current = captureCatalogSession();
          const bindRes = await applyManualItemCatalogBind(item, cand, { dialog: dlgDone });
          if (!current()) return;
          if (bindRes.action === 'noop') {
            pickB.disabled = false;
            pickB.textContent = 'Привязать';
            return;
          }
          if (bindRes.saved && !bindRes.saved.localSaved) {
            refresh();
            return toast('Не удалось сохранить в браузере. Скачай JSON до закрытия вкладки.', true);
          }
          if (typeof onPicked === 'function') onPicked(bindRes, box);
        } catch (err) {
          pickB.disabled = false;
          pickB.textContent = 'Привязать';
          toast('Не удалось привязать: ' + (err?.message || 'ошибка'), true);
        }
      };
      actions.append(eyeBtn, pickB);
      r.append(posterBtn, inf, actions);
      cList.append(r);
    });
  };

  const runManualSearch = async () => {
    const q = searchInp.value.trim();
    if (!q) return;
    searchBtn.disabled = true;
    searchBtn.textContent = '⏳…';
    cList.replaceChildren(el('div', 'meta', `Ищу «${q}» в Shikimori / AniList / TMDB / MangaDex…`));
    try {
      const found = await searchManualCandidatesForItem(q, item, catSel ? catSel.value : '');
      renderCandidates(found);
    } catch (e) {
      cList.replaceChildren(el('div', 'meta', 'Ошибка поиска — попробуй ещё раз.'));
    } finally {
      searchBtn.disabled = false;
      searchBtn.textContent = '🔍 Найти';
    }
  };
  searchBtn.onclick = runManualSearch;
  if (catSel) catSel.onchange = runManualSearch;
  searchInp.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); runManualSearch(); }
  };

  renderCandidates(initialCandidates || []);
  return box;
}

async function openSingleItemMatchPickerModal(it, initialCandidates = null, onResolved = null) {
  if (!it || KirokuEngine.hasManualOrigin(it) || !items.includes(it)) return;
  const current = captureCatalogSession();
  let cands = Array.isArray(initialCandidates) ? initialCandidates : null;
  if (!cands) {
    toast(`Ищу варианты для «${it.title}»…`);
    try {
      const searchProbe = hasExternalCatalogId(it)
        ? { ...it, aniId: 0, mal: 0, shikiId: '', kitsuId: 0, tmdb: '', imdbId: '', mdId: '' }
        : { ...it };
      const res = await findCatalogMatchForItem(searchProbe);
      cands = res.match && !res.candidates?.length ? [res.match] : res.candidates || [];
    } catch (e) {
      cands = [];
    }
  }
  if (!current() || !items.includes(it)) return;
  dlgOpen(() => {
    $('dlgTitle').textContent = hasExternalCatalogId(it)
      ? `🔄 Перепривязать тайтл: ${it.title}`
      : `🔗 Привязать к базе: ${it.title}`;
    $('dlgText').textContent = 'Нажми на постер или название, чтобы посмотреть страницу тайтла. При совпадении с записью в коллекции можно будет подтвердить объединение.';
    const body = $('dlgBody');
    body.replaceChildren();
    const card = buildMatchCandidatePickerCard(it, cands, {
      showCategorySelect: true,
      onPicked: bindRes => {
        const qIdx = uncertainMatchesQueue.findIndex(u => String(u?.item?.id) === String(it.id));
        if (qIdx > -1) {
          uncertainMatchesQueue.splice(qIdx, 1);
          saveUncertainMatchesCache();
        }
        if (dlgDone) dlgDone(true);
        refresh();
        if (typeof onResolved === 'function') onResolved(bindRes);
        const tgtTitle = bindRes?.targetItem?.title || it.title;
        if (bindRes?.action === 'merge') {
          toast(`Объединено с существующим тайтлом «${tgtTitle}» (ручной дубль удалён) ✓`);
        } else {
          toast(`Привязано к базе: «${tgtTitle}» ✓`);
        }
      }
    });
    body.append(card);
  }, 'Закрыть', false, () => true);
}
window.openSingleItemMatchPickerModal = openSingleItemMatchPickerModal;

// Внешние номера и название могут смениться при синхронизации, пока открыт список.
function originRevision(item) {
  return JSON.stringify([item.id,item.addedAt,item.updatedAt,item.bindingUpdatedAt,item.category,item.title,
    item.cardSource,item.src,item.importSource,item.isManual,item.aniId,item.mal,item.mdId,item.tmdb,item.videoKey]);
}

// Просмотр не открывает страницу тайтла и не запускает обогащение из каталога.
async function openOriginReview() {
  const current = captureCatalogSession();
  const active = () => current() && user && !window._readOnlyMode && isCurrentStorageSession() &&
    !isAccountDeletionInProgress() && $('dataModal').style.display === 'flex';
  if (!active()) return;
  const button = $('reviewOriginsBtn');
  if (button.disabled) return;
  const snapshots = [];
  let unavailable = false;
  button.disabled = true;
  try {
    const saved = await idbVault.get('weeklyAutoBackups_' + getBackupScopeUid());
    for (const entry of Array.isArray(saved) ? saved : []) {
      try {
        const copy = JSON.parse(entry.json);
        if (Array.isArray(copy?.items) && copy.items.length === entry.count) snapshots.push(copy.items);
        else unavailable = true;
      } catch { unavailable = true; }
    }
  } catch { unavailable = true; }
  finally { button.disabled = false; }
  if (!active() || dlgDone) return;

  const labels = { linked:'Ранее вручную', conflict:'Спорный источник', unknown:'Источник неизвестен',
    manual:'Сейчас вручную', import:'Импорт', catalog:'Указан каталог' };
  const priority = Object.keys(labels);
  const review = older => KirokuEngine.reviewCollectionOrigins(items, older)
    .map(row => ({...row,revision:originRevision(row.item)}))
    .sort((a,b) => priority.indexOf(a.group) - priority.indexOf(b.group));
  let rows = review(snapshots);
  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Название или ID';
  search.setAttribute('aria-label', search.placeholder);
  const category = el('select', 'import-source');
  category.setAttribute('aria-label', 'Тип тайтла');
  category.add(new Option('Все типы', ''));
  for (const name of CATS) {
    if (rows.some(row => row.item.category === name)) category.add(new Option(name, name));
  }
  const filter = el('select', 'import-source');
  filter.setAttribute('aria-label', 'Источник карточки');
  const count = el('div', 'meta');
  count.setAttribute('role','status');
  const list = el('div', 'import-preview-list');
  list.id = 'originResults';
  const file = el('input');
  file.type = 'file';
  file.accept = '.json,application/json';
  file.hidden = true;
  const compare = el('button', 'btn btn-s', 'Сравнить со старым бэкапом');
  compare.type = 'button';
  compare.onclick = () => file.click();
  file.onchange = async () => {
    const backup = file.files?.[0];
    file.value = '';
    if (!backup || !active()) return;
    compare.disabled = true;
    try {
      const copy = JSON.parse(await backup.text());
      if (!active() || !list.isConnected) return;
      if (!Array.isArray(copy?.items) || !copy.items.length ||
          !copy.items.every(it => it?.id && typeof it.title === 'string' && typeof it.category === 'string')) {
        return toast('Выбери JSON-бэкап Tracker с записями коллекции.', true);
      }
      rows = review([...snapshots,copy.items]);
      compare.textContent = 'Бэкап учтён · выбрать другой';
      filter.value = '';
      paint();
    } catch {
      if (active() && list.isConnected) toast('Не удалось прочитать бэкап. Проверь файл JSON.', true);
    } finally { compare.disabled = false; }
  };
  const paint = () => {
    const match = KirokuEngine.createCollectionSearch(search.value);
    const query = search.value.trim().toLowerCase();
    const found = rows.filter(({item,previousTitle,ids}) => (!category.value || item.category === category.value) &&
      (match(item) || (previousTitle && match({title:previousTitle})) || String(item.id) === query ||
        ids.some(id => id.toLowerCase().includes(query))));
    const groups = { '':'Все источники', ...labels, noId:'Без ID в базах' };
    const matches = (row, key) => key === 'noId' ? !row.ids.length : !key || row.group === key;
    const selected = filter.value;
    filter.replaceChildren();
    for (const [key,label] of Object.entries(groups)) {
      filter.add(new Option(label + ' (' + found.filter(row => matches(row,key)).length + ')', key));
    }
    filter.value = selected;
    const results = found.filter(row => matches(row,selected));
    count.textContent = 'Найдено ' + results.length + ' из ' + rows.length;
    list.replaceChildren();
    list.scrollTop = 0;
    let shown = 0;
    const more = el('button', 'btn btn-s', 'Показать ещё');
    more.type = 'button';
    const loadMore = () => {
      more.remove();
      for (const row of results.slice(shown, shown + 30)) {
        const { item, group, source, ids, previousTitle } = row;
        const line = el('div', 'import-decision');
        line.append(el('b', null, item.title), el('span', null,
          [catLabel(item),item.year,'№' + item.id,labels[group],source].filter(Boolean).join(' · ')),
          el('span','meta', ids.join(' · ') || 'Нет сохранённых ID баз'));
        if (previousTitle && group !== 'manual') {
          line.append(el('span', null, 'В старой копии была ручная отметка у «' + previousTitle + '»'));
        }
        if (group === 'conflict') line.append(el('span', null, 'Указан каталог, но есть и ручная отметка.'));
        if (['linked','unknown','conflict'].includes(group)) {
          if (item.confirmedLinks?.length) {
            line.append(el('span', null, 'Сначала отмени связь на странице тайтла.'));
          } else {
            const recover = el('button','btn btn-s',group === 'linked' ? 'Вернуть в ручные' : 'Я добавлял вручную');
            recover.type = 'button';
            recover.onclick = () => { if (list.isConnected && dlgDone) dlgDone(row); };
            line.append(recover);
          }
        }
        list.append(line);
        shown++;
      }
      if (shown < results.length) list.append(more);
    };
    more.onclick = loadMore;
    loadMore();
  };
  search.oninput = category.onchange = filter.onchange = paint;
  paint();
  while (active()) {
    const selected = await dlgOpen(() => {
      $('dlgTitle').textContent = 'Источники карточек';
      $('dlgText').textContent = 'Сверяем коллекцию со снимками этого браузера. ID базы мог появиться позже. Сравнение с бэкапом ничего не меняет.' +
        (unavailable ? ' Не все снимки удалось прочитать.' : '');
      $('dlgBody').replaceChildren(search,category,filter,count,list,compare,file);
      $('dlgCancel').style.display = 'none';
    }, 'Закрыть', false, () => null);
    if (list.isConnected) $('dlgBody').replaceChildren();
    if (!selected || !active()) return;
    if (await restoreManualTitle(selected.item, button, selected) !== false) return;
  }
}

async function restoreManualTitle(item, button, review = null) {
  const current = captureCatalogSession();
  const eligible = () => current() && !window._readOnlyMode && items.includes(item) && !isManualItemEditable(item) &&
    (review ? review.item === item && ['linked','unknown','conflict'].includes(review.group) &&
      originRevision(item) === review.revision &&
      $('dataModal').style.display === 'flex' && isCurrentStorageSession() && !isAccountDeletionInProgress() :
      KirokuEngine.hasManualOrigin(item));
  if (!eligible()) return review ? toast('Коллекция изменилась. Открой проверку заново.', true) : undefined;
  if (item.confirmedLinks?.length) {
    toast('Сначала отмени связи в разделе «Источник карточки», чтобы сохранить каждую запись.', true);
    return;
  }
  const before = JSON.stringify(item);
  const question = review ? 'Ты создавал эту карточку вручную? ' + catLabel(item) + ' · №' + item.id +
    ' · ' + (item.watchedEps || 0) + ' из ' + (item.eps || '?') + '\n' : '';
  const confirmed = await uiConfirm(question + 'Вернуть «' + item.title + '» в «' + getManualFolderName() +
    '»? Связь с каталогом будет снята. Текущие данные можно будет редактировать. Прогресс, оценки и история сохранятся.', 'Вернуть');
  if (!confirmed) return false;
  if (!current() || !button.isConnected) return;
  if (!eligible() || JSON.stringify(item) !== before) {
    toast('Карточка изменилась. Открой её заново и проверь данные.', true);
    return;
  }
  // Сохраняем тот же номер записи и документа. Удаление в очередь не ставим.
  const restored = KirokuEngine.makeManualTitle({ ...item });
  restored.bindingUpdatedAt = Math.max(Date.now(), Number(item.bindingUpdatedAt || 0) + 1);
  items = items.map(it => it === item ? restored : it);
  const index = uncertainMatchesQueue.findIndex(entry => String(entry.item.id) === String(item.id));
  if (index >= 0) {
    uncertainMatchesQueue.splice(index, 1);
    saveUncertainMatchesCache();
  }
  const saving = batchSaveItems([restored]);
  openFullTitlePage(restored, !review);
  refresh();
  try {
    const result = await saving;
    if (!current()) return;
    if (!result.localSaved) return toast('Не удалось сохранить изменения в браузере. Скачай копию до закрытия вкладки.', true);
    toast('Карточка возвращена в «' + getManualFolderName() + '».' + (result.synced ? '' : ' Ожидается синхронизация.'));
  } catch (e) {
    if (current()) toast('Облако пока не подтвердило возврат. Проверь синхронизацию.', true);
  }
}

async function openUncertainMatchesConfirmDialog() {
  const current = captureCatalogSession();
  await restoreUncertainMatchesFromStorage();
  if (!current()) return;
  // Очищаем очередь от уже привязанных, пропущенных или не имеющих чистых кандидатов записей
  let queueDirty = false;
  for (let i = uncertainMatchesQueue.length - 1; i >= 0; i--) {
    const entry = uncertainMatchesQueue[i];
    const liveIt = items.find(x => String(x.id) === String(entry?.item?.id));
    if (!liveIt || KirokuEngine.hasManualOrigin(liveIt) || liveIt.skipAutoMatch || hasExternalCatalogId(liveIt)) {
      uncertainMatchesQueue.splice(i, 1);
      queueDirty = true;
      continue;
    }
    entry.item = liveIt;
    const allowCross = !['Аниме', 'Манга', 'Ранобэ'].includes(String(liveIt.category || ''));
    if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.filterAmbiguousCatalogCandidates === 'function') {
      const clean = KirokuEngine.filterAmbiguousCatalogCandidates(liveIt, entry.candidates || [], { allowCrossFilmToTv: allowCross, maxResults: 5 });
      if (clean.length !== (entry.candidates || []).length) {
        entry.candidates = clean;
        queueDirty = true;
      }
      if (!clean.length) {
        uncertainMatchesQueue.splice(i, 1);
        queueDirty = true;
      }
    }
  }
  if (queueDirty) saveUncertainMatchesCache();

  if (!uncertainMatchesQueue.length) {
    updateCatalogLinkProgressUI('', false);
    return toast('Нет спорных совпадений для подтверждения ✓');
  }
  dlgOpen(() => {
    const syncDialogHeader = () => {
      $('dlgTitle').textContent = `📋 Подтверждение спорных совпадений (${uncertainMatchesQueue.length})`;
      updateCatalogLinkProgressUI(
        uncertainMatchesQueue.length ? `📋 Спорные совпадения для проверки: ${uncertainMatchesQueue.length} шт.` : '',
        false
      );
    };
    syncDialogHeader();
    $('dlgText').textContent = 'Постер, название и 👁 открывают только просмотр. Для привязки выбери «Привязать» и подтверди выбор. Кнопка «Пропустить (не искать)» запоминает пропуск.';
    const body = $('dlgBody'); body.replaceChildren();

    const isSafeBulkCandidate = entry => {
      const top = entry?.candidates?.[0];
      if (!top || entry.candidates.length !== 1 || KirokuEngine.isManualTitleItem(entry.item)) return false;
      const sc = Number(top._matchScore || 0);
      const rsn = String(top._matchReason || '');
      return sc >= 55 && !/другой год|другой оригинал|другой тип|другой формат/i.test(rsn);
    };
    const safeBulkCount = uncertainMatchesQueue.filter(isSafeBulkCandidate).length;

    const bulkRow = el('div', 'row');
    bulkRow.style.cssText = 'gap:8px;margin-bottom:8px;flex-wrap:wrap';
    if (safeBulkCount > 0) {
      const acceptSafeBtn = el('button', 'btn', `✨ Принять наиболее вероятные (${safeBulkCount})`);
      acceptSafeBtn.type = 'button';
      acceptSafeBtn.style.cssText = 'flex:1;padding:8px 12px;font-size:12.5px';
      acceptSafeBtn.onclick = async () => {
        acceptSafeBtn.disabled = true;
        acceptSafeBtn.textContent = '⏳ Привязываю проверенные записи…';
        let linked = 0;
        for (const entry of [...uncertainMatchesQueue]) {
          if (!current()) return;
          if (!isSafeBulkCandidate(entry)) continue;
          const res = await applyManualItemCatalogBind(entry.item, entry.candidates[0], { automatic: true });
          if (res.action === 'upgrade') linked++;
        }
        if (!current()) return;
        saveUncertainMatchesCache();
        syncDialogHeader();
        if (dlgDone) dlgDone(true);
        refresh();
        toast('Привязано — ' + linked + '. Осталось проверить — ' + uncertainMatchesQueue.length + '.');
      };
      bulkRow.append(acceptSafeBtn);
    }

    const dismissAllBtn = el('button', 'btn btn-s', '✕ Скрыть список');
    dismissAllBtn.type = 'button';
    dismissAllBtn.style.cssText = 'padding:8px 12px;font-size:12.5px';
    dismissAllBtn.onclick = () => {
      uncertainMatchesQueue.length = 0;
      saveUncertainMatchesCache();
      updateCatalogLinkProgressUI('', false);
      if (dlgDone) dlgDone(true);
      toast('Список спорных совпадений скрыт');
    };
    bulkRow.append(dismissAllBtn);
    body.append(bulkRow);

    const wrap = el('div');
    wrap.style.cssText = 'max-height:420px;overflow-y:auto;display:flex;flex-direction:column;gap:10px';
    let shownLimit = 20;
    const moreBtn = el('button', 'btn btn-s', '');
    moreBtn.type = 'button';
    moreBtn.style.cssText = 'width:100%;margin-top:8px;padding:8px 12px;font-size:12.5px';

    const renderQueueCards = () => {
      wrap.replaceChildren();
      const slice = uncertainMatchesQueue.slice(0, shownLimit);
      slice.forEach(entry => {
        const card = buildMatchCandidatePickerCard(entry.item, entry.candidates, {
          skipLabel: 'Пропустить (не искать)',
          showCategorySelect: true,
          onPicked: (bindRes, cardEl) => {
            const qIdx = uncertainMatchesQueue.indexOf(entry);
            if (qIdx > -1) uncertainMatchesQueue.splice(qIdx, 1);
            saveUncertainMatchesCache();
            cardEl.remove();
            syncDialogHeader();
            refresh();
            const tgtTitle = bindRes?.targetItem?.title || entry.item.title;
            if (bindRes?.action === 'merge') {
              toast(`Объединено с «${tgtTitle}» (ручной дубль удалён) ✓`);
            } else {
              toast(`Привязано к базе: «${tgtTitle}» ✓`);
            }
            if (!uncertainMatchesQueue.length && dlgDone) dlgDone(true);
          },
          onSkip: async cardEl => {
            await markItemAsSkippedForAutoMatch(entry.item);
            cardEl.remove();
            syncDialogHeader();
            toast(`«${entry.item.title}» оставлено как есть — больше не будет всплывать при автопоиске`);
            if (!uncertainMatchesQueue.length && dlgDone) dlgDone(true);
          }
        });
        wrap.append(card);
      });
      const leftCount = Math.max(0, uncertainMatchesQueue.length - shownLimit);
      if (leftCount > 0) {
        moreBtn.style.display = '';
        moreBtn.textContent = `Показать ещё (${Math.min(20, leftCount)} из оставшихся ${leftCount})`;
      } else {
        moreBtn.style.display = 'none';
      }
    };
    moreBtn.onclick = () => {
      shownLimit += 20;
      renderQueueCards();
    };
    renderQueueCards();
    body.append(wrap, moreBtn);
  }, 'Готово', false, () => true);
}
window.openUncertainMatchesConfirmDialog = openUncertainMatchesConfirmDialog;

// ---------- ВКЛАДКА «📥 Разобрать (N)» (Этап 2 п.5) ----------
function renderReviewItemsTab() {
  const box = $('reviewItemsBox');
  if (!box) return;
  box.replaceChildren();
  const revList = items.filter(i => i.needsReview);
  const reviewIds = new Set(revList.map(i => i.id));
  for (const id of reviewSelSet) if (!reviewIds.has(id)) reviewSelSet.delete(id);
  if (!revList.length) {
    box.append(el('div', 'msg', 'Нет записей на разбор.'));
    return;
  }

  const session = _cloudSessionToken;
  const hdr = el('div', 'row');
  const count = el('span', 'meta');
  count.setAttribute('aria-live', 'polite');
  hdr.append(el('h4', null, `📥 Записи на разбор (${revList.length})`), count);
  const bar = el('div', 'row review-actions');
  const btnAll = el('button', 'btn btn-s', `Выбрать все (${revList.length})`);
  const btnNone = el('button', 'btn btn-s', 'Снять выделение');
  const btnLink = el('button', 'btn btn-s', '🔗 Связать выбранные с каталогом');
  const btnApprove = el('button', 'btn btn-s', '✓ Убрать метку «На разбор»');
  const btnDel = el('button', 'btn btn-d', '🗑 Удалить выбранные');
  for (const btn of [btnAll, btnNone, btnLink, btnApprove, btnDel]) btn.type = 'button';

  const stSel = el('select');
  stSel.setAttribute('aria-label', 'Задать статус выбранным записям');
  const done = 'Просмотрено/Прочитано';
  const finishToday = 'finishToday';
  stSel.add(new Option('Задать статус выбранным…', ''));
  for (const status of STATS) {
    stSel.add(new Option(status === done ? 'Завершено · сохранить дату' : status, status));
    if (status === done) stSel.add(new Option('Завершено · указать сегодня', finishToday));
  }
  const boxes = new Map();
  const updateControls = () => {
    count.textContent = `Выделено: ${reviewSelSet.size}`;
    btnAll.disabled = reviewSelSet.size === revList.length;
    for (const control of [btnNone, stSel, btnApprove, btnDel]) control.disabled = !reviewSelSet.size;
    btnLink.hidden = revList.every(KirokuEngine.hasManualOrigin);
    btnLink.disabled = !revList.some(it => reviewSelSet.has(it.id) && !KirokuEngine.hasManualOrigin(it));
  };
  const selectAll = checked => {
    reviewSelSet.clear();
    boxes.forEach((cb, id) => {
      cb.checked = checked;
      if (checked) reviewSelSet.add(id);
    });
    updateControls();
  };
  btnAll.onclick = () => selectAll(true);
  btnNone.onclick = () => selectAll(false);
  updateControls();

  // После диалога проверяем состав выборки, включая обновления из другой вкладки.
  async function selectedFor(action, label, danger = false) {
    const chosen = revList.filter(i => reviewSelSet.has(i.id));
    if (!chosen.length || session !== _cloudSessionToken) return [];
    if ((danger || chosen.length > 1) &&
        !await uiConfirm(`${action} Количество записей — ${chosen.length}.`, label, danger)) return [];
    if (session !== _cloudSessionToken) return [];
    const current = new Set(items.filter(i => i.needsReview && reviewSelSet.has(i.id)));
    if (chosen.length !== current.size || chosen.some(i => !current.has(i))) {
      renderReviewItemsTab();
      toast('Список изменился. Проверь выбор ещё раз.', true);
      return [];
    }
    return chosen;
  }

  async function approve(hit, message) {
    if (!hit.length || session !== _cloudSessionToken) return;
    for (const it of hit) {
      it.needsReview = false;
      reviewSelSet.delete(it.id);
    }
    updateControls();
    const result = await batchSaveItems(hit);
    if (session !== _cloudSessionToken) return;
    refresh();
    renderReviewItemsTab();
    if (!result.localSaved) return toast('Не удалось сохранить изменения в браузере. Скачай копию до закрытия вкладки.', true);
    toast(message + (result.synced ? '' : ' Ожидается синхронизация.'));
  }

  stSel.onchange = async () => {
    const value = stSel.value;
    stSel.value = '';
    if (!value) return;
    const today = value === finishToday;
    const status = today ? done : value;
    const action = today ? 'Завершить выбранное сегодняшним числом?' : `Установить статус «${status}»?`;
    const hit = await selectedFor(action, 'Изменить');
    const nowMs = Date.now();
    for (const it of hit) {
      KirokuEngine.applyCollectionStatus(it, status, { nowMs, dateUnknown: !today });
      if (today) it.completedAt = nowMs;
    }
    await approve(hit, `Статус «${status}» установлен. Записей — ${hit.length}.`);
  };
  btnLink.onclick = async () => {
    const hit = await selectedFor('Связать выбранные записи с каталогом?', 'Связать');
    if (!hit.length) return;
    await startCatalogLinkingForList(hit, true);
    if (session === _cloudSessionToken) renderReviewItemsTab();
  };
  btnApprove.onclick = async () => {
    const hit = await selectedFor('Убрать метку «На разбор» у выбранных записей?', 'Подтвердить');
    await approve(hit, `Подтверждено записей — ${hit.length}.`);
  };
  btnDel.onclick = async () => {
    const hit = await selectedFor('Удалить выбранные записи из коллекции?', 'Удалить', true);
    if (!hit.length) return;
    reviewSelSet.clear();
    await batchDeleteItemsWithUndo(hit, `Удалено из разбора: ${hit.length} шт.`);
    if (session === _cloudSessionToken) renderReviewItemsTab();
  };

  bar.append(btnAll, btnNone, stSel, btnLink, btnApprove, btnDel);
  box.append(hdr, bar, el('div', 'meta', '«Сохранить дату» оставит неизвестную дату пустой. «Указать сегодня» заменит дату у выбранных записей.'));

  const listWrap = el('div'); listWrap.style.cssText = 'display:flex;flex-direction:column;gap:8px;max-height:60vh;overflow-y:auto';
  revList.forEach(it => {
    const row = el('div', 'u-res-row'); row.style.border = '1px solid var(--bd)';
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = reviewSelSet.has(it.id); cb.style.width = '18px'; cb.style.height = '18px';
    cb.setAttribute('aria-label', `Выбрать «${it.title}»`);
    boxes.set(it.id, cb);
    cb.onchange = () => {
      if (cb.checked) reviewSelSet.add(it.id);
      else reviewSelSet.delete(it.id);
      updateControls();
    };
    const im = el('img'); im.src = safePosterUrl(it.poster); im.style.borderRadius = 'var(--radius-md)';
    const inf = el('div'); inf.style.flex = '1';
    const manual = KirokuEngine.hasManualOrigin(it);
    const linkedTxt = manual ? 'Вручную' : hasExternalCatalogId(it) ? '✓ ID привязан' : '⚠ Без ID каталога';
    const origNote = it.titleOrig && it.titleOrig !== it.title ? ` · ${it.titleOrig}` : '';
    inf.append(
      el('b', null, `${it.title} (${it.year || '—'}, ${catLabel(it)})`),
      el('div', 'meta', `${linkedTxt}${origNote} · Текущий статус: ${it.status}${it.importSource ? ' · Импорт: ' + it.importSource : ''}`)
    );
    const pickMatchB = el('button', 'btn btn-s', '🎯 Подобрать совпадение'); pickMatchB.type = 'button';
    pickMatchB.onclick = () => {
      const queued = uncertainMatchesQueue.find(u => String(u?.item?.id) === String(it.id));
      openSingleItemMatchPickerModal(it, queued ? queued.candidates : null, () => renderReviewItemsTab());
    };
    const okB = el('button', 'btn', '✓ ОК'); okB.type = 'button';
    okB.setAttribute('aria-label', `Подтвердить «${it.title}»`);
    okB.onclick = () => {
      if (session !== _cloudSessionToken || !items.includes(it) || !it.needsReview) return renderReviewItemsTab();
      return approve([it], 'Запись подтверждена.');
    };
    im.alt = '';
    im.loading = 'lazy';
    row.append(cb, im, inf);
    if (!manual) row.append(pickMatchB);
    row.append(okB);
    listWrap.append(row);
  });
  box.append(listWrap);
}

// Безопасная отрисовка баннера выборки (без XSS через название подборки!)
function renderStatusAndCategoryBanner(knownFranchises) {
  const banner = $('statusSummaryBanner'); if (!banner) return;
  const details = $('selectionStats');
  const vis = getVisibleItems();
  const st = $('statusFilter').value, lf = $('listFilter').value;
  details.hidden = !vis.length;
  if (!vis.length) { banner.style.display = 'none'; return; }
  banner.style.display = 'flex'; banner.replaceChildren();
  const left = el('div'), right = el('div', 'status-summary-metrics');
  const stDisp = st === 'Все' ? '' : getStatusLabelForCategory(st, cat);
  const stLbl = st === 'Все' ? 'Все статусы' : `Список «${stDisp}»`;
  const lLbl = lf !== 'Все' ? ` · Подборка «${($('listFilter').selectedOptions[0]?.textContent || '').replace(/^(📁|🔒)\s*/, '')}»` : '';
  left.append(el('b', null, `📊 Статистика выборки (${stLbl}${lLbl})`), el('div', 'meta', 'Время просмотра включает повторы. В длине списка каждый тайтл учтён один раз.'));
  const addP = (l, v) => { const p = el('span', 'status-metric-pill'); p.append(document.createTextNode(l + ': '), el('b', null, v)); right.append(p); };
  addP('Тайтлов', String(lastList.length));
  if (lastList.length > 0 && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.groupItemsByFranchise === 'function') {
    const frCnt = knownFranchises ?? KirokuEngine.groupItemsByFranchise(lastList).multiPartCount;
    if (frCnt > 0) addP('📚 Франшиз', String(frCnt));
  }
  const addVideo = (label, list) => {
    if (!list.length) return;
    const m = KirokuEngine.computeMediaStats(list);
    const watched = !m.watchedMinutes && m.missingWatchTime ? 'время просмотра неизвестно'
      : `просмотрено ${formatWatchTimeRu(m.watchedMinutes, m.missingWatchTime)}`;
    const length = !m.lengthMinutes && m.missingLength ? 'длина списка неизвестна'
      : `длина списка ${formatWatchTimeRu(m.lengthMinutes, m.missingLength)}`;
    addP(label, `${list.length} шт. · ${watched} · ${length}`);
  };
  addVideo('🌸 Аниме', lastList.filter(i => i.category === 'Аниме'));
  addVideo('🎬 Кино и сериалы', lastList.filter(i => KINO.includes(i.category)));
  for (const category of ['Манга', 'Ранобэ']) {
    const list = lastList.filter(i => i.category === category);
    if (!list.length) continue;
    const m = KirokuEngine.computeMediaStats(list);
    const total = [m.totalChapters && `${m.totalChapters} гл.`, m.totalVolumes && `${m.totalVolumes} т.`].filter(Boolean).join(' · ');
    addP(`📖 ${category}`, `${list.length} шт. · прочитано ${m.chapters} гл.${total ? ' · в списке ' + total : ''}`);
  }
  banner.append(left, right);
}

// ---------- ОТРИСОВКА НОВОГО ГИБРИДНОГО ПРОФИЛЯ (Между Скриншотом 1 и Скриншотом 2) ----------
function renderAnixartHeroAndCategoryCards() {
  const vis = getVisibleItems();
  const media = KirokuEngine.computeMediaStats(vis);
  const { episodes: totalEpisodes, chapters: totalChapters, volumes: totalVolumes } = media;
  const favCount = vis.filter(i => i.fav).length;
  const ratedCount = vis.filter(i => num(i.rating) > 0).length;

  // Плашка «СЕЙЧАС СМОТРЮ» / «СЕЙЧАС ЧИТАЮ» на обложке с правильными единицами (сер. / гл. / мин.) и крестиком скрытия
  const nwBox = $('hybNowWatching');
  if (nwBox) {
    const watchingItem = vis.filter(i => i.status === 'Смотрю/Читаю').sort((a, b) => (b.updatedAt || b.id) - (a.updatedAt || a.id))[0];
    let storedHiddenId = '';
    try { storedHiddenId = localStorage.getItem(getUidStorageKey('hiddenNowWatchingId')) || ''; } catch (e) {}
    const hiddenNwId = String(prof.hiddenNowWatchingId || storedHiddenId || '');
    if (watchingItem && String(watchingItem.id) !== hiddenNwId) {
      const isReading = watchingItem.category === 'Манга' || watchingItem.category === 'Ранобэ';
      const nwTag = $('hybNwTag') || nwBox.querySelector('.hyb-nw-tag');
      if (nwTag) nwTag.textContent = isReading ? 'СЕЙЧАС ЧИТАЮ' : 'СЕЙЧАС СМОТРЮ';
      let volStr = '';
      if (isReading) {
        if (num(watchingItem.eps) > 0) volStr = ` · ${watchingItem.eps} гл.`;
        if (num(watchingItem.vols) > 0) volStr += ` (${watchingItem.vols} т.)`;
      } else if (watchingItem.category === 'Фильм') {
        if (num(watchingItem.dur) > 0) volStr = ` · ${watchingItem.dur} мин.`;
        else if (watchingItem.year) volStr = ` · ${watchingItem.year}`;
      } else {
        if (num(watchingItem.eps) > 0) volStr = ` · ${watchingItem.eps} сер.`;
      }
      nwBox.style.display = 'inline-flex';
      applyPosterImg($('hybNwPoster'), watchingItem.poster, watchingItem);
      $('hybNwTitle').textContent = watchingItem.title;
      $('hybNwSub').textContent = `${catLabel(watchingItem)}${volStr}`;
      nwBox.onclick = () => openFullTitlePage(watchingItem);
      const closeNwBtn = $('hybNwCloseBtn');
      if (closeNwBtn) {
        closeNwBtn.onclick = e => {
          e.stopPropagation();
          const curId = String(watchingItem.id);
          prof.hiddenNowWatchingId = curId;
          try { localStorage.setItem(getUidStorageKey('hiddenNowWatchingId'), curId); } catch (err) {}
          profCloud();
          nwBox.style.display = 'none';
        };
      }
    } else {
      nwBox.style.display = 'none';
    }
  }

  if ($('hybHeroTimeNum')) {
    $('hybHeroTimeNum').textContent = formatWatchTimeRu(media.watchedMinutes, media.missingWatchTime);
  }
  if ($('hybHeroTimeSub')) {
    const details = ['Время просмотра по данным коллекции'];
    if (media.rewatchMinutes) details.push(`из них на пересмотры ушло ${formatWatchTimeRu(media.rewatchMinutes)}`);
    if (media.missingWatchTime) details.push('для части записей не хватает данных');
    $('hybHeroTimeSub').textContent = details.join(' · ');
  }

  const frStats = KirokuEngine.computeFranchiseStats(vis);
  const qcBox = $('hybQuickCounters');
  if (qcBox) {
    qcBox.replaceChildren();
    const addQc = (val, lbl, onClickFn = null, tipText = '') => {
      const d = el(onClickFn ? 'button' : 'div', 'hyb-qc-item' + (onClickFn ? ' clickable' : ''));
      d.append(el('b', null, String(val)), el('span', null, lbl));
      if (onClickFn) {
        d.type = 'button';
        d.title = tipText || 'Нажми, чтобы открыть';
        d.onclick = onClickFn;
      }
      qcBox.append(d);
    };
    addQc(totalEpisodes.toLocaleString('ru-RU'), `${pluralRu(totalEpisodes, 'серия', 'серии', 'серий')} просмотрено`);
    addQc(totalChapters.toLocaleString('ru-RU'), `${pluralRu(totalChapters, 'глава', 'главы', 'глав')} прочитано (манга и ранобэ)`);
    addQc(totalVolumes.toLocaleString('ru-RU'), `${pluralRu(totalVolumes, 'том', 'тома', 'томов')} прочитано`);
    addQc(frStats.totalFranchises.toLocaleString('ru-RU'), pluralRu(frStats.totalFranchises, 'уникальная франшиза', 'уникальные франшизы', 'уникальных франшиз'), () => {
      applyMainTabView('collection');
      if ($('reviewItemsBox')) $('reviewItemsBox').style.display = 'none';
      if ($('favCharsViewBox')) $('favCharsViewBox').style.display = 'none';
      $('profColWrap').style.display = '';
      if (typeof setColGroupFranchises === 'function') setColGroupFranchises(true, true);
      else render(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, 'Нажми, чтобы открыть коллекцию с группировкой по франшизам');
    addQc(favCount, 'в любимом', () => {
      applyMainTabView('collection');
      if ($('reviewItemsBox')) $('reviewItemsBox').style.display = 'none';
      if ($('favCharsViewBox')) $('favCharsViewBox').style.display = 'none';
      $('profColWrap').style.display = '';
      $('statusFilter').value = 'Любимое';
      render(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, 'Нажми, чтобы открыть «Любимое»');
    const favCharsCount = Array.isArray(prof.favChars) ? prof.favChars.length : 0;
    addQc(favCharsCount, pluralRu(favCharsCount, 'любимый персонаж', 'любимых персонажа', 'любимых персонажей'), () => {
      if (typeof openFavCharsTab === 'function') openFavCharsTab();
    }, 'Нажми, чтобы открыть вкладку «Любимые персонажи»');
    addQc(ratedCount, pluralRu(ratedCount, 'оценка', 'оценки', 'оценок'));
  }

  if ($('hybTotalListCount')) {
    const frLabel = `${frStats.totalFranchises} ${pluralRu(frStats.totalFranchises, 'франшиза', 'франшизы', 'франшиз')}`;
    $('hybTotalListCount').textContent = `${vis.length} ${pluralRu(vis.length, 'тайтл', 'тайтла', 'тайтлов')} (${frLabel})`;
  }
  const tot = Math.max(1, vis.length);
  const wWatch = (vis.filter(i => i.status === 'Смотрю/Читаю' || i.status === 'Пересматриваю').length / tot * 100).toFixed(1);
  const wDone = (vis.filter(i => i.status === 'Просмотрено/Прочитано').length / tot * 100).toFixed(1);
  const wPlan = (vis.filter(i => i.status === 'В планах').length / tot * 100).toFixed(1);
  const wHold = (vis.filter(i => i.status === 'Отложено').length / tot * 100).toFixed(1);
  const wDrop = (vis.filter(i => i.status === 'Брошено').length / tot * 100).toFixed(1);
  if ($('hybProgressBar')) {
    $('hybProgressBar').innerHTML = `
      <i style="width:${wWatch}%;background:#10b981"></i>
      <i style="width:${wDone}%;background:#38bdf8"></i>
      <i style="width:${wPlan}%;background:#8b5cf6"></i>
      <i style="width:${wHold}%;background:#f59e0b"></i>
      <i style="width:${wDrop}%;background:#ef4444"></i>
    `;
  }

  const cardsRow = $('hybListCardsRow');
  if (cardsRow) {
    const profStLabels = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.getCollectionStatusLabels === 'function')
      ? KirokuEngine.getCollectionStatusLabels(vis, 'Все')
      : { watching: 'Смотрю / Читаю', completed: 'Просмотрено / Прочитано' };
    const LIST_DEFS = [
      { st: 'Смотрю/Читаю', title: profStLabels.watching, dot: '#10b981', flt: i => i.status === 'Смотрю/Читаю' || i.status === 'Пересматриваю' },
      { st: 'Просмотрено/Прочитано', title: profStLabels.completed, dot: '#38bdf8', flt: i => i.status === 'Просмотрено/Прочитано' },
      { st: 'В планах', title: 'В планах', dot: '#a855f7', flt: i => i.status === 'В планах' },
      { st: 'Отложено', title: 'Отложено', dot: '#f59e0b', flt: i => i.status === 'Отложено' },
      { st: 'Любимое', title: 'Любимое', dot: '#ec4899', flt: i => !!i.fav },
      { st: 'Брошено', title: 'Брошено', dot: '#ef4444', flt: i => i.status === 'Брошено' }
    ];
    const curSt = $('statusFilter').value;
    const formatCardCountText = count => `${count} ${pluralRu(count, 'тайтл', 'тайтла', 'тайтлов')}`;
    const computedDefs = LIST_DEFS.map(def => {
      const matched = vis.filter(def.flt);
      const posterItems = matched.filter(x => isValidPosterUrl(x.poster)).slice(0, 3);
      return { def, count: matched.length, posterItems };
    });
    const collageSig = [profStLabels.watching, profStLabels.completed, ...computedDefs.map(d => d.posterItems.map(x => x.poster).join(','))].join('|');
    if (cardsRow.dataset.collageSig === collageSig && cardsRow.children.length === LIST_DEFS.length) {
      computedDefs.forEach(({ def, count }, idx) => {
        const card = cardsRow.children[idx];
        if (!card) return;
        card.classList.toggle('active', curSt === def.st);
        const cntEl = card.querySelector('.hyb-lcard-cnt');
        if (cntEl) cntEl.textContent = formatCardCountText(count);
      });
    } else {
      cardsRow.dataset.collageSig = collageSig;
      cardsRow.replaceChildren();
      computedDefs.forEach(({ def, count, posterItems }) => {
        const card = el('button', 'hyb-lcard' + (curSt === def.st ? ' active' : ''));
        card.type = 'button';
        card.dataset.st = def.st;
        const collage = el('div', 'hyb-lcard-collage');
        for (let idx = 0; idx < 3; idx++) {
          if (posterItems[idx]) {
            const im = el('img', 'c-slot' + (idx === 0 ? ' main' : ''));
            im.loading = 'lazy';
            applyPosterImg(im, posterItems[idx].poster, posterItems[idx]);
            collage.append(im);
          } else {
            const empty = el('div', 'c-slot' + (idx === 0 ? ' main' : ''));
            collage.append(empty);
          }
        }
        const lbl = el('div', 'hyb-lcard-lbl');
        const dot = el('span'); dot.style.cssText = `width:8px;height:8px;border-radius:var(--radius-circle);background:${def.dot};display:inline-block`;
        lbl.append(dot, document.createTextNode(def.title));
        const cnt = el('div', 'hyb-lcard-cnt', formatCardCountText(count));
        card.append(collage, lbl, cnt);
        card.onclick = () => {
          applyMainTabView('collection');
          if ($('reviewItemsBox')) $('reviewItemsBox').style.display = 'none';
          if ($('favCharsViewBox')) $('favCharsViewBox').style.display = 'none';
          $('profColWrap').style.display = '';
          $('statusFilter').value = def.st;
          render(false);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        };
        cardsRow.append(card);
      });
    }
  }
}



function updateProfileMetaAndPrivacyUI() {
  if (!prof.createdAt) {
    const fbTime = user && !user.isLocal && user.metadata?.creationTime ? new Date(user.metadata.creationTime).getTime() : 0;
    prof.createdAt = fbTime || items.map(born).filter(Boolean).sort((a, b) => a - b)[0] || Date.now();
  }
  const regDate = new Date(prof.createdAt || Date.now());
  if ($('profSince')) {
    const daysOnSite = Math.max(1, Math.floor((Date.now() - regDate.getTime()) / 86400000));
    $('profSince').textContent = `Веду коллекцию с ${regDate.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })} (${daysOnSite} ${pluralRu(daysOnSite, 'день', 'дня', 'дней')})`;
    $('profSince').onclick = () => {
      const exact = regDate.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }) + ' в ' + regDate.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
      dlgOpen(() => { $('dlgTitle').textContent = '📅 Дата создания коллекции'; $('dlgText').textContent = `Профиль создан: ${exact}`; $('dlgBody').replaceChildren(); }, 'ОК', false, () => true);
    };
  }
}

// В профиле и на его экспортируемой карточке показываем один и тот же прогресс.
function profileCategorySummary(list, isRead) {
  const m = KirokuEngine.computeMediaStats(list);
  const counts = isRead
    ? [m.chapters && `${m.chapters.toLocaleString('ru-RU')} гл.`, m.volumes && `${m.volumes.toLocaleString('ru-RU')} т.`]
    : [m.episodes && `${m.episodes.toLocaleString('ru-RU')} сер.`, (m.watchedMinutes || m.missingWatchTime) && formatWatchTimeRu(m.watchedMinutes, m.missingWatchTime)];
  return [`Завершено ${m.completedItems}`, counts.filter(Boolean).join(' · ')];
}

function renderAnixartProfileExtras() {
  const vis = getVisibleItems();
  const typeGrid = $('anixTypeStatsGrid');
  if (typeGrid) {
    typeGrid.replaceChildren();
    const TYPE_DEFS = [
      ['Аниме', 'Аниме', false],
      ['Кино и сериалы', 'Фильмы и сериалы', false],
      ['Манга', 'Манга', true],
      ['Ранобэ', 'Ранобэ', true]
    ];
    TYPE_DEFS.forEach(([catKey, titleLbl, isRead]) => {
      const allOfType = vis.filter(i => catKey === 'Кино и сериалы' ? KINO.includes(i.category) : i.category === catKey);
      const card = el('button', 'anix-type-card');
      card.type = 'button';
      const top = el('b');
      top.append(document.createTextNode(titleLbl), el('span', 'chip', String(allOfType.length)));
      const subTxt = profileCategorySummary(allOfType, isRead).filter(Boolean).join(' · ');
      card.append(top, el('div', 'meta', subTxt));
      card.onclick = () => {
        applyMainTabView('collection');
        const btn = document.querySelector(`#catFilters .fb[data-c="${catKey}"]`);
        if (btn) btn.click();
      };
      typeGrid.append(card);
    });
  }
}





// ---------- Персонажи и сэйю + Галерея любимых персонажей (Б6) ----------
function enableDragToScroll(trackEl) {
  let isDown = false, startX = 0, scrollL = 0, movedDist = 0;
  trackEl.addEventListener('mousedown', e => {
    if (trackEl.classList.contains('expanded-grid')) return;
    isDown = true; movedDist = 0;
    trackEl.classList.add('dragging-track');
    startX = e.pageX - trackEl.offsetLeft;
    scrollL = trackEl.scrollLeft;
  });
  const stop = () => { isDown = false; trackEl.classList.remove('dragging-track'); };
  trackEl.addEventListener('mouseleave', stop);
  trackEl.addEventListener('mouseup', stop);
  trackEl.addEventListener('mousemove', e => {
    if (!isDown) return;
    e.preventDefault();
    const x = e.pageX - trackEl.offsetLeft;
    const walk = (x - startX) * 1.4;
    movedDist = Math.abs(walk);
    trackEl.scrollLeft = scrollL - walk;
  });
  trackEl._wasDragged = () => movedDist > 7;
}

const seiyuuRuCache = new Map();
const _charDetailsCache = new Map();
let _charPopupReqTok = 0;

async function loadCharacterExtendedDetails(ch) {
  if (!ch || typeof ch !== 'object') return null;
  const cacheKey = [
    ch.isLiveActor ? 'tmdb' : 'ani',
    ch.aniCharId || '',
    ch.shikiCharId || '',
    ch.malCharId || '',
    ch.tmdbPersonId || '',
    String(ch.enName || ch.name || '').trim().toLowerCase()
  ].join('|');
  if (_charDetailsCache.has(cacheKey)) {
    return _charDetailsCache.get(cacheKey);
  }

  const raw = {
    gender: ch.gender || '',
    age: ch.age || '',
    bloodType: ch.bloodType || '',
    dateOfBirth: ch.dateOfBirth || null,
    placeOfBirth: '',
    description: ''
  };

  if (ch.isLiveActor) {
    const tmdbPersonId = Number(ch.tmdbPersonId) || 0;
    const tk = typeof getActiveTmdbKey === 'function' ? getActiveTmdbKey() : '';
    if (tmdbPersonId > 0 && tk && typeof fetchTmdbJson === 'function') {
      try {
        const ruData = await fetchTmdbJson(
          `https://api.themoviedb.org/3/person/${tmdbPersonId}?api_key=${encodeURIComponent(tk)}&language=ru-RU`,
          4200
        );
        if (ruData && typeof ruData === 'object') {
          if (ruData.birthday) raw.birthday = ruData.birthday;
          if (ruData.place_of_birth) raw.placeOfBirth = ruData.place_of_birth;
          if (ruData.gender === 1) raw.gender = 'female';
          else if (ruData.gender === 2) raw.gender = 'male';
          else if (ruData.gender === 3) raw.gender = 'non-binary';
          if (ruData.biography) raw.description = ruData.biography;
        }
        if (!raw.description) {
          const enData = await fetchTmdbJson(
            `https://api.themoviedb.org/3/person/${tmdbPersonId}?api_key=${encodeURIComponent(tk)}&language=en-US`,
            4200
          );
          if (enData && typeof enData === 'object') {
            if (!raw.birthday && enData.birthday) raw.birthday = enData.birthday;
            if (!raw.placeOfBirth && enData.place_of_birth) raw.placeOfBirth = enData.place_of_birth;
            if (!raw.gender && enData.gender === 1) raw.gender = 'female';
            else if (!raw.gender && enData.gender === 2) raw.gender = 'male';
            if (enData.biography) raw.description = enData.biography;
          }
        }
      } catch (e) {}
    }
  } else {
    let shikiDesc = '';
    let resolvedShikiId = Number(ch.shikiCharId) || 0;
    let resolvedMalCharId = Number(ch.malCharId) || 0;
    let resolvedSourceTitle = String(ch.sourceTitle || '').trim();
    let resolvedSourceTitleEn = String(ch.sourceTitleEn || '').trim();
    let resolvedSourceMal = String(ch.sourceMal || '').trim();
    let resolvedSourceCat = String(ch.sourceCat || '').trim();
    let resolvedVaName = String(ch.vaName || '').trim();
    let resolvedVaImg = String(ch.vaImg || '').trim();
    const targetName = String(ch.enName || ch.name || '').trim();
    const normTarget = targetName ? ruN(targetName) : '';

    // 1. Shikimori (без VPN + готовое описание на русском + тайтл-источник и сэйю)
    try {
      if (resolvedShikiId > 0 && typeof shiki === 'function') {
        const sc = await shiki(`/api/characters/${resolvedShikiId}`);
        if (sc && typeof sc === 'object') {
          if (!resolvedMalCharId && Number(sc.id) > 0) resolvedMalCharId = Number(sc.id);
          if (sc.description) shikiDesc = String(sc.description).trim();
          if (!resolvedSourceTitle) {
            const firstAnime = Array.isArray(sc.animes) && sc.animes[0];
            const firstManga = Array.isArray(sc.mangas) && sc.mangas[0];
            const srcObj = firstAnime || firstManga || null;
            if (srcObj) {
              resolvedSourceTitle = String(srcObj.russian || srcObj.name || '').trim();
              resolvedSourceTitleEn = String(srcObj.name || '').trim();
              resolvedSourceMal = srcObj.id ? String(srcObj.id) : '';
              resolvedSourceCat = firstAnime ? 'Аниме' : (/novel/i.test(String(srcObj.kind || '')) ? 'Ранобэ' : 'Манга');
            }
          }
          if (!resolvedVaName && Array.isArray(sc.seyu) && sc.seyu[0]) {
            const sy = sc.seyu[0];
            resolvedVaName = String(sy.russian || sy.name || '').trim();
            const syImg = sy.image?.original || sy.image?.preview || '';
            if (syImg) resolvedVaImg = /^https?:\/\//i.test(syImg) ? syImg : ('https://shikimori.one' + syImg);
          }
        }
      } else if (normTarget && typeof shikiGraphQL === 'function') {
        const gRes = await shikiGraphQL(
          'query($s:String){characters(search:$s,limit:5){id malId name russian description}}',
          { s: targetName }
        );
        const list = Array.isArray(gRes?.characters) ? gRes.characters : [];
        const hit = list.find(c => ruN(c?.name || '') === normTarget || ruN(c?.russian || '') === normTarget) || list[0];
        if (hit) {
          if (!resolvedShikiId && Number(hit.id) > 0) resolvedShikiId = Number(hit.id);
          if (!resolvedMalCharId && Number(hit.malId) > 0) resolvedMalCharId = Number(hit.malId);
          if (hit.description) shikiDesc = String(hit.description).trim();
        }
      }
    } catch (e) {}

    // 2. AniList GraphQL (полные метаданные: возраст, пол, дата рождения, группа крови + подробное описание со спойлерами)
    let aniDesc = '';
    const needAniFacts = !raw.gender || !raw.age || !raw.bloodType || !raw.dateOfBirth;
    if ((needAniFacts || !shikiDesc) && typeof isAniListBlockedNow === 'function' && !isAniListBlockedNow() && typeof fetchAniListGraphQL === 'function') {
      const aniId = Number(ch.aniCharId) || 0;
      const aniLatQ = (aniId === 0 && hasRu(targetName) && typeof KirokuEngine !== 'undefined' && KirokuEngine.transliterateRuToLatVariants)
        ? (KirokuEngine.transliterateRuToLatVariants(targetName)[0] || targetName)
        : targetName;
      if (aniId > 0 || normTarget) {
        try {
          const q = aniId > 0
            ? 'query($id:Int){Character(id:$id){id name{full native} description(asHtml:false) gender age bloodType dateOfBirth{year month day}}}'
            : 'query($s:String){Character(search:$s){id name{full native} description(asHtml:false) gender age bloodType dateOfBirth{year month day}}}';
          const vars = aniId > 0 ? { id: aniId } : { s: aniLatQ };
          const aj = await fetchAniListGraphQL(q, vars, 2800);
          const ac = aj?.data?.Character || null;
          if (ac && (aniId > 0 || !hasRu(aniLatQ))) {
            if (!raw.gender && ac.gender) raw.gender = ac.gender;
            if (!raw.age && ac.age) raw.age = ac.age;
            if (!raw.bloodType && ac.bloodType) raw.bloodType = ac.bloodType;
            if (!raw.dateOfBirth && ac.dateOfBirth) raw.dateOfBirth = ac.dateOfBirth;
            if (ac.description) aniDesc = String(ac.description).trim();
          }
        } catch (e) {}
      }
    }

    // 3. Jikan v4 fallback (если не хватило ни Shikimori, ни AniList)
    let jikanDesc = '';
    if (!shikiDesc && !aniDesc && resolvedMalCharId > 0 && typeof _jikanJson === 'function') {
      try {
        const jd = await _jikanJson(`https://api.jikan.moe/v4/characters/${resolvedMalCharId}/full`, 4200);
        if (jd?.data?.about) jikanDesc = String(jd.data.about).trim();
      } catch (e) {}
    }

    if (shikiDesc && hasRu(shikiDesc)) {
      raw.description = shikiDesc;
    } else if (aniDesc) {
      raw.description = aniDesc;
    } else if (shikiDesc) {
      raw.description = shikiDesc;
    } else if (jikanDesc) {
      raw.description = jikanDesc;
    }

    if (resolvedSourceTitle) raw._resolvedSourceTitle = resolvedSourceTitle;
    if (resolvedSourceTitleEn) raw._resolvedSourceTitleEn = resolvedSourceTitleEn;
    if (resolvedSourceMal) raw._resolvedSourceMal = resolvedSourceMal;
    if (resolvedSourceCat) raw._resolvedSourceCat = resolvedSourceCat;
    if (resolvedVaName) raw._resolvedVaName = resolvedVaName;
    if (resolvedVaImg) raw._resolvedVaImg = resolvedVaImg;
  }

  if (raw.placeOfBirth && !hasRu(raw.placeOfBirth) && typeof ruChunk === 'function') {
    try {
      const trPlace = await ruChunk(raw.placeOfBirth);
      if (hasRu(trPlace)) raw.placeOfBirth = trPlace.trim();
    } catch (e) {}
  }

  const parsed = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.parseCharacterExtendedInfo === 'function')
    ? KirokuEngine.parseCharacterExtendedInfo(raw)
    : {
        facts: [],
        segments: raw.description ? [{ text: String(raw.description), isSpoiler: false }] : [],
        hasSpoilers: false,
        hasDescription: Boolean(raw.description)
      };

  if (raw._resolvedSourceTitle) parsed.sourceTitle = raw._resolvedSourceTitle;
  if (raw._resolvedSourceTitleEn) parsed.sourceTitleEn = raw._resolvedSourceTitleEn;
  if (raw._resolvedSourceMal) parsed.sourceMal = raw._resolvedSourceMal;
  if (raw._resolvedSourceCat) parsed.sourceCat = raw._resolvedSourceCat;
  if (raw._resolvedVaName) parsed.vaName = raw._resolvedVaName;
  if (raw._resolvedVaImg) parsed.vaImg = raw._resolvedVaImg;

  // Переводим открытые не-русские абзацы сразу; спойлеры — лениво при раскрытии (чтобы не тратить лишние запросы)
  if (Array.isArray(parsed.segments) && parsed.segments.length && typeof ruTranslate === 'function') {
    for (const seg of parsed.segments) {
      if (!seg.isSpoiler && seg.text && !hasRu(seg.text)) {
        try {
          const sample = seg.text.length > 2600 ? seg.text.slice(0, 2600) + '…' : seg.text;
          const tr = await ruTranslate(sample);
          if (tr && hasRu(tr)) seg.text = tr.trim();
        } catch (e) {}
      }
    }
  }

  _charDetailsCache.set(cacheKey, parsed);
  if (_charDetailsCache.size > 120) {
    _charDetailsCache.delete(_charDetailsCache.keys().next().value);
  }
  return parsed;
}

function renderCharacterExtendedUI(extWrap, factsRow, bioBox, info, isLoading = false) {
  if (!extWrap || !factsRow || !bioBox) return;
  factsRow.replaceChildren();
  bioBox.replaceChildren();

  const facts = Array.isArray(info?.facts) ? info.facts : [];
  facts.forEach(f => {
    const pill = el('span', 'char-pop-fact-pill');
    pill.append(el('span', null, `${f.label}:`), el('b', null, String(f.value)));
    factsRow.append(pill);
  });
  factsRow.style.display = facts.length ? 'flex' : 'none';

  const segments = Array.isArray(info?.segments) ? info.segments : [];
  if (isLoading && !segments.length) {
    const sk = el('div', 'char-pop-bio-loading');
    sk.setAttribute('aria-hidden', 'true');
    sk.append(el('div', 'sk-line w96'), el('div', 'sk-line w90'), el('div', 'sk-line w65'));
    bioBox.append(sk);
    bioBox.style.display = 'block';
    extWrap.style.display = 'flex';
    return;
  }

  if (!segments.length) {
    bioBox.style.display = 'none';
    extWrap.style.display = facts.length ? 'flex' : 'none';
    return;
  }

  segments.forEach((seg, idx) => {
    if (!seg || !seg.text) return;
    if (!seg.isSpoiler) {
      if (idx > 0) bioBox.append(document.createTextNode('\n\n'));
      bioBox.append(document.createTextNode(seg.text));
      return;
    }
    const spWrap = el('div', 'char-pop-spoiler-block');
    const spBtn = el('button', 'char-pop-spoiler-btn', '👁 Показать спойлер');
    spBtn.type = 'button';
    spBtn.setAttribute('aria-expanded', 'false');
    const spTxt = el('div', 'char-pop-spoiler-text', seg.text);
    spTxt.hidden = true;
    spBtn.onclick = async () => {
      const nextOpen = spTxt.hidden;
      spTxt.hidden = !nextOpen;
      spBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
      spBtn.textContent = nextOpen ? 'Скрыть спойлер' : '👁 Показать спойлер';
      if (nextOpen && !hasRu(seg.text) && typeof ruTranslate === 'function' && !seg._translatedTried) {
        seg._translatedTried = true;
        try {
          const sample = seg.text.length > 2600 ? seg.text.slice(0, 2600) + '…' : seg.text;
          const tr = await ruTranslate(sample);
          if (tr && hasRu(tr)) {
            seg.text = tr.trim();
            spTxt.textContent = seg.text;
          }
        } catch (e) {}
      }
    };
    spWrap.append(spBtn, spTxt);
    bioBox.append(spWrap);
  });

  bioBox.style.display = 'block';
  extWrap.style.display = 'flex';
}

async function openCharacterPopup(ch) {
  const modal = $('charPopupModal'); if (!modal || !ch) return;
  const reqTok = ++_charPopupReqTok;
  // Окно персонажа одно на весь сайт: пока грузится новая картинка, браузер продолжает показывать старую
  // (аватарку предыдущего открытого персонажа). Поэтому перед загрузкой сразу очищаем постер и аватар сэйю.
  const resetCharPopupImg = imgEl => {
    if (!imgEl) return;
    imgEl.onload = null;
    imgEl.onerror = null;
    stopPosterWatch(imgEl);
    imgEl.classList.remove('ld');
    imgEl.removeAttribute('src');
  };
  resetCharPopupImg($('charPopPoster'));
  resetCharPopupImg($('charPopVaAv'));
  applyPosterImg($('charPopPoster'), ch.img, null);
  const badge = $('charPopBadge');
  badge.textContent = ch.role === 'MAIN' ? 'Главный персонаж' : 'Второстепенный персонаж';
  badge.className = 'char-pop-badge' + (ch.role === 'MAIN' ? '' : ' char-pop-badge-sup');

  $('charPopRuName').textContent = ch.name || ch.enName || 'Персонаж';
  $('charPopEnName').textContent = ch.enName || ch.name || '';
  const srcBtn = $('charPopSourceBtn');
  if (srcBtn) {
    const srcName = String(ch.sourceTitle || ch.sourceTitleEn || '').trim();
    if (srcName) {
      const isReadSrc = ch.sourceCat === 'Манга' || ch.sourceCat === 'Ранобэ';
      srcBtn.textContent = `${isReadSrc ? '📖' : '🎬'} ${srcName} ↗`;
      srcBtn.title = `Открыть страницу тайтла «${srcName}»`;
      srcBtn.style.display = 'inline-flex';
      srcBtn.onclick = e => {
        e.stopPropagation();
        openFavCharacterSourceTitle(ch);
      };
    } else {
      srcBtn.style.display = 'none';
      srcBtn.onclick = null;
    }
  }

  const extWrap = $('charPopExtWrap');
  const factsRow = $('charPopFactsRow');
  const bioBox = $('charPopBioBox');
  const initialFactsInfo = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.parseCharacterExtendedInfo === 'function')
    ? KirokuEngine.parseCharacterExtendedInfo(ch)
    : { facts: [], segments: [] };
  renderCharacterExtendedUI(extWrap, factsRow, bioBox, initialFactsInfo, true);

  const vaBlock = $('charPopVaBlock');
  if (ch.vaName) {
    vaBlock.style.display = 'block';
    $('charPopVaHdr').textContent = ch.isLiveActor ? 'АКТЁР · РОЛЬ В КАДРЕ' : 'СЕЙЮ · ЯПОНСКАЯ ОЗВУЧКА';
    applyPosterImg($('charPopVaAv'), ch.vaImg, null);
    $('charPopVaEn').textContent = ch.vaName;
    $('charPopVaRu').textContent = seiyuuRuCache.get(ch.vaName) || ch.vaName;
    modal.style.display = 'flex';
    if (!hasRu($('charPopVaRu').textContent) && !seiyuuRuCache.has(ch.vaName)) {
      ruChunk(ch.vaName).then(tr => {
        if (reqTok !== _charPopupReqTok) return;
        if (hasRu(tr)) {
          seiyuuRuCache.set(ch.vaName, tr.trim());
          if (seiyuuRuCache.size > 150) seiyuuRuCache.delete(seiyuuRuCache.keys().next().value);
          $('charPopVaRu').textContent = tr.trim();
        }
      }).catch(() => {});
    }
    if (!hasRu($('charPopRuName').textContent) && ch.enName) {
      ruChunk(ch.enName).then(trC => {
        if (reqTok !== _charPopupReqTok) return;
        if (hasRu(trC)) $('charPopRuName').textContent = trC.trim();
      }).catch(() => {});
    }
  } else {
    vaBlock.style.display = 'none';
    modal.style.display = 'flex';
  }

  const favBtn = $('favCharToggleBtn');
  if (favBtn) {
    const getKey = x => (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.getFavCharacterKey === 'function')
      ? KirokuEngine.getFavCharacterKey(x)
      : String(x?.enName || x?.name || '').trim().toLowerCase();
    const syncFavCharBtn = () => {
      const favs = Array.isArray(prof.favChars) ? prof.favChars : [];
      const key = getKey(ch);
      const isFav = Boolean(key && favs.some(f => getKey(f) === key));
      favBtn.textContent = isFav ? '💔 Убрать из любимых персонажей' : '❤ Добавить персонажа в любимые';
    };
    syncFavCharBtn();
    favBtn.onclick = () => {
      prof.favChars = Array.isArray(prof.favChars) ? prof.favChars : [];
      const key = getKey(ch);
      const payload = {
        name: $('charPopRuName').textContent || ch.name,
        enName: ch.enName || ch.name,
        img: ch.img || FALL,
        vaName: $('charPopVaRu').textContent || ch.vaName || '',
        vaEn: ch.vaEn || ch.vaName || '',
        vaImg: ch.vaImg || '',
        role: ch.role || 'MAIN',
        isLiveActor: Boolean(ch.isLiveActor),
        aniCharId: Number(ch.aniCharId) || 0,
        shikiCharId: Number(ch.shikiCharId) || 0,
        malCharId: Number(ch.malCharId) || 0,
        tmdbPersonId: Number(ch.tmdbPersonId) || 0,
        gender: ch.gender || '',
        age: ch.age || '',
        bloodType: ch.bloodType || '',
        dateOfBirth: ch.dateOfBirth || null,
        sourceTitle: ch.sourceTitle || '',
        sourceTitleEn: ch.sourceTitleEn || '',
        sourceId: ch.sourceId != null ? String(ch.sourceId) : '',
        sourceCat: ch.sourceCat || '',
        sourceAniId: ch.sourceAniId || '',
        sourceMal: ch.sourceMal || '',
        sourceShikiId: ch.sourceShikiId || '',
        sourceTmdb: ch.sourceTmdb || '',
        sourceMdId: ch.sourceMdId || '',
        sourcePoster: ch.sourcePoster || '',
        sourceYear: ch.sourceYear || '',
        sourceFormat: ch.sourceFormat || ''
      };
      let wasAdded = false;
      if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.toggleFavoriteCharacter === 'function') {
        const res = KirokuEngine.toggleFavoriteCharacter(prof.favChars, payload);
        prof.favChars = res.list;
        wasAdded = res.added;
      } else if (prof.favChars.some(f => getKey(f) === key)) {
        prof.favChars = prof.favChars.filter(f => getKey(f) !== key);
        wasAdded = false;
      } else {
        prof.favChars.unshift({ ...payload, addedAt: Date.now() });
        wasAdded = true;
      }
      if (wasAdded) {
        toast(`Персонаж «${payload.name}» добавлен в «Любимые персонажи»!`);
      } else {
        toast(`Персонаж «${ch.name || payload.name}» убран из любимых`);
      }
      profCloud();
      refresh();
      if (typeof syncHybridStatusTabsUI === 'function') syncHybridStatusTabsUI();
      if ($('favCharsViewBox')?.style.display !== 'none') renderFavCharsTab();
      syncFavCharBtn();
    };
  }

  try {
    const extInfo = await loadCharacterExtendedDetails(ch);
    if (reqTok !== _charPopupReqTok || modal.style.display === 'none') return;
    if (!ch.sourceTitle && extInfo?.sourceTitle) {
      ch.sourceTitle = extInfo.sourceTitle;
      if (extInfo.sourceTitleEn) ch.sourceTitleEn = extInfo.sourceTitleEn;
      if (extInfo.sourceMal) ch.sourceMal = extInfo.sourceMal;
      if (extInfo.sourceCat) ch.sourceCat = extInfo.sourceCat;
      if (srcBtn) {
        const isReadSrc = ch.sourceCat === 'Манга' || ch.sourceCat === 'Ранобэ';
        srcBtn.textContent = `${isReadSrc ? '📖' : '🎬'} ${ch.sourceTitle} ↗`;
        srcBtn.title = `Открыть страницу тайтла «${ch.sourceTitle}»`;
        srcBtn.style.display = 'inline-flex';
        srcBtn.onclick = e => {
          e.stopPropagation();
          openFavCharacterSourceTitle(ch);
        };
      }
    }
    if (!ch.vaName && extInfo?.vaName && vaBlock) {
      ch.vaName = extInfo.vaName;
      if (extInfo.vaImg) ch.vaImg = extInfo.vaImg;
      vaBlock.style.display = 'block';
      $('charPopVaHdr').textContent = 'СЕЙЮ · ЯПОНСКАЯ ОЗВУЧКА';
      applyPosterImg($('charPopVaAv'), ch.vaImg || '', null);
      $('charPopVaEn').textContent = ch.vaName;
      $('charPopVaRu').textContent = ch.vaName;
    }
    renderCharacterExtendedUI(extWrap, factsRow, bioBox, extInfo, false);
  } catch (e) {
    if (reqTok === _charPopupReqTok && modal.style.display !== 'none') {
      renderCharacterExtendedUI(extWrap, factsRow, bioBox, initialFactsInfo, false);
    }
  }
}
if ($('charPopCloseBtn')) $('charPopCloseBtn').onclick = () => hideModalElement('charPopupModal');

let _favCharsSearchQuery = '';
function renderFavCharsTab() {
  const box = $('favCharsViewBox');
  if (!box) return;
  const allFavs = Array.isArray(prof.favChars) ? prof.favChars.filter(Boolean) : [];
  const q = _favCharsSearchQuery.trim().toLowerCase();
  const filtered = q
    ? allFavs.filter(fc =>
        String(fc.name || '').toLowerCase().includes(q)
        || String(fc.enName || '').toLowerCase().includes(q)
        || String(fc.vaName || '').toLowerCase().includes(q)
        || String(fc.sourceTitle || '').toLowerCase().includes(q)
      )
    : allFavs;

  const needSearch = allFavs.length > 6 || Boolean(_favCharsSearchQuery);
  let hdr = box.querySelector('.fav-chars-hdr');
  let bodyWrap = box.querySelector('.fav-chars-body');
  if (!hdr || !bodyWrap) {
    box.replaceChildren();
    hdr = el('div', 'fav-chars-hdr');
    const hdrLeft = el('div', 'fav-chars-hdr-left');
    hdrLeft.append(el('h3', null, 'Любимые персонажи'), el('span', 'fav-chars-cnt', ''));
    hdr.append(hdrLeft);
    bodyWrap = el('div', 'fav-chars-body');
    box.append(hdr, bodyWrap);
  }

  const cntEl = hdr.querySelector('.fav-chars-cnt');
  if (cntEl) {
    cntEl.textContent = allFavs.length ? `${filtered.length}${q ? ' из ' + allFavs.length : ''}` : 'Пока пусто';
  }

  let searchInp = hdr.querySelector('.fav-chars-search');
  if (needSearch) {
    if (!searchInp) {
      searchInp = el('input', 'fav-chars-search');
      searchInp.type = 'text';
      searchInp.placeholder = 'Поиск по имени, сэйю или тайтлу...';
      searchInp.oninput = () => {
        _favCharsSearchQuery = searchInp.value;
        renderFavCharsTab();
      };
      searchInp.onkeydown = e => {
        if (e.key === 'Escape' && searchInp.value) {
          e.preventDefault();
          e.stopPropagation();
          _favCharsSearchQuery = '';
          searchInp.value = '';
          renderFavCharsTab();
        }
      };
      hdr.append(searchInp);
    }
    if (searchInp.value !== _favCharsSearchQuery) searchInp.value = _favCharsSearchQuery;
  } else if (searchInp) {
    searchInp.remove();
  }

  bodyWrap.replaceChildren();

  if (!allFavs.length) {
    const empty = el('div', 'fav-chars-empty');
    empty.append(
      el('div', 'fav-chars-empty-ic', '🌟'),
      el('p', null, 'Здесь появятся ваши любимые персонажи. Откройте страницу любого аниме, манги, фильма или сериала, нажмите на карточку героя и выберите «Добавить персонажа в любимые».')
    );
    const goCatBtn = el('button', 'btn btn-s', 'Открыть каталог');
    goCatBtn.type = 'button';
    goCatBtn.onclick = () => applyMainTabView('catalog');
    empty.append(goCatBtn);
    bodyWrap.append(empty);
    return;
  }

  if (!filtered.length) {
    const empty = el('div', 'fav-chars-empty');
    empty.append(el('p', null, `По запросу «${_favCharsSearchQuery.trim()}» ничего не найдено.`));
    const clrBtn = el('button', 'btn btn-s', 'Сбросить поиск');
    clrBtn.type = 'button';
    clrBtn.onclick = () => { _favCharsSearchQuery = ''; renderFavCharsTab(); };
    empty.append(clrBtn);
    bodyWrap.append(empty);
    return;
  }

  const gridBox = el('div', 'fav-chars-grid');
  filtered.forEach(fc => {
    const card = el('div', 'fav-char-card');
    const art = el('div', 'fav-char-art');
    const img = el('img');
    img.loading = 'lazy';
    img.alt = fc.name || fc.enName || 'Персонаж';
    applyPosterImg(img, fc.img, null);
    art.append(img);

    const isMain = String(fc.role || 'MAIN').toUpperCase() === 'MAIN';
    art.append(el('span', 'fav-char-role' + (isMain ? ' is-main' : ''), isMain ? 'Главный' : 'Второстепенный'));

    // Кнопка-крестик удаления убрана, чтобы персонажа нельзя было удалить случайным нажатием.
    // Убрать персонажа из любимых можно в его окне: кнопка «Убрать из любимых персонажей».

    const info = el('div', 'fav-char-info');
    info.append(el('div', 'fav-char-name', fc.name || fc.enName || 'Персонаж'));
    if (fc.enName && fc.enName !== fc.name) {
      info.append(el('div', 'fav-char-en', fc.enName));
    }
    if (fc.vaName) {
      info.append(el('div', 'fav-char-va', `🎙 ${fc.vaName}`));
    }
    if (fc.sourceTitle || fc.sourceTitleEn) {
      const srcLabel = fc.sourceTitle || fc.sourceTitleEn;
      const isReadSrc = fc.sourceCat === 'Манга' || fc.sourceCat === 'Ранобэ';
      const srcLinkBtn = el('button', 'fav-char-src-btn');
      srcLinkBtn.type = 'button';
      srcLinkBtn.title = `Открыть страницу тайтла «${srcLabel}»`;
      srcLinkBtn.setAttribute('aria-label', `Открыть страницу тайтла ${srcLabel}`);
      const srcTxt = el('span', 'fav-char-src-txt', `${isReadSrc ? '📖' : '🎬'} ${srcLabel}`);
      const srcArr = el('span', 'fav-char-src-arr', '↗');
      srcArr.setAttribute('aria-hidden', 'true');
      srcLinkBtn.append(srcTxt, srcArr);
      srcLinkBtn.onclick = e => {
        e.stopPropagation();
        openFavCharacterSourceTitle(fc);
      };
      info.append(srcLinkBtn);
    }

    card.append(art, info);
    card.onclick = () => openCharacterPopup(fc);
    gridBox.append(card);
  });
  bodyWrap.append(gridBox);
}

function openFavCharacterSourceTitle(fc) {
  if (!fc) return;
  const resolved = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveFavCharacterSourceTarget === 'function')
    ? KirokuEngine.resolveFavCharacterSourceTarget(fc, items)
    : (() => {
        const name = String(fc.sourceTitle || fc.sourceTitleEn || '').trim();
        if (!name) return null;
        const low = name.toLowerCase();
        const found = items.find(it => String(it?.title || '').trim().toLowerCase() === low || String(it?.titleEn || '').trim().toLowerCase() === low);
        return found ? { matchedInCollection: true, item: found } : { matchedInCollection: false, item: { title: name, category: fc.sourceCat || 'Аниме' } };
      })();
  if (!resolved || !resolved.item) {
    toast('Не удалось определить тайтл для этого персонажа');
    return;
  }
  hideModalElement('charPopupModal');
  if (typeof openFullTitlePage === 'function') {
    openFullTitlePage(resolved.item);
  }
}
window.openFavCharacterSourceTitle = openFavCharacterSourceTitle;

function openFavCharsTab() {
  if (document.body.dataset.pview !== 'collection') {
    applyMainTabView('collection');
  }
  if ($('statusFilter')) $('statusFilter').value = 'Любимое';
  if ($('reviewItemsBox')) $('reviewItemsBox').style.display = 'none';
  if ($('profColWrap')) $('profColWrap').style.display = 'none';
  if ($('favSectionTabs')) $('favSectionTabs').style.display = 'flex';
  if ($('favCharsViewBox')) {
    $('favCharsViewBox').style.display = 'block';
    renderFavCharsTab();
  }
  if (typeof syncHybridStatusTabsUI === 'function') syncHybridStatusTabsUI();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
window.renderFavCharsTab = renderFavCharsTab;
window.openFavCharsTab = openFavCharsTab;

class CharacterSeiyuuManager {
  static cache = new Map();
  static _shikiUniverseSlugCache = new Map();
  static _mapShikiFormat(kind, isRelAnime) {
    const lk = String(kind || '').toLowerCase();
    if (lk === 'movie') return 'MOVIE';
    if (lk === 'tv') return 'TV';
    if (lk === 'ova') return 'OVA';
    if (lk === 'ona') return 'ONA';
    if (lk === 'special') return 'SPECIAL';
    if (lk === 'light_novel' || lk === 'novel') return 'NOVEL';
    if (lk === 'one_shot') return 'ONE_SHOT';
    return isRelAnime ? 'TV' : 'MANGA';
  }
  static _cacheKeyForItem(item) {
    if (!item) return '';
    return `${item.category}_${item.aniId || ''}_${item.mal || ''}_${item.tmdb || ''}_${item.titleEn || item.title}`;
  }
  // После открытия тайтла к исходному ID может добавиться второй. Используем
  // старый ключ только при совпадении обоих номеров с ответом каталога.
  static _matchingCacheKeys(item) {
    const keys = [this._cacheKeyForItem(item)];
    if (Number(item?.aniId) > 0 && Number(item?.mal) > 0) {
      for (const field of ['mal', 'aniId']) {
        const key = this._cacheKeyForItem({ ...item, [field]: null });
        const meta = this.cache.get(key)?.mediaMeta;
        if (Number(meta?.id) === Number(item.aniId) && Number(meta?.idMal) === Number(item.mal)) keys.push(key);
      }
    }
    return keys;
  }
  static clearCacheForItem(item) {
    for (const key of this._matchingCacheKeys(item)) this.cache.delete(key);
    this._shikiUniverseSlugCache.clear();
  }
  static async _kitsuJson(url, ms = 5000) {
    if (typeof ruJson !== 'function') throw new Error('ruJson unavailable');
    const cb = typeof window !== 'undefined' ? window._hostCircuitBreaker : null;
    if (cb && !cb.canTry('kitsu.io')) throw new Error('Kitsu temporarily paused');
    try {
      const data = await ruJson(url, ms);
      if (cb) cb.recordSuccess('kitsu.io');
      return data;
    } catch (e) {
      if (cb && (!e?.status || e.status >= 500 || e.name === 'AbortError')) {
        cb.recordFailure('kitsu.io');
      }
      throw e;
    }
  }
  static async _fetchShikiUniverseEdges(targets = {}) {
    const slugSet = new Set(
      (Array.isArray(targets?.slugs) ? targets.slugs : [])
        .map(s => String(s || '').trim().toLowerCase())
        .filter(Boolean)
    );
    const needAnimeLookup = !targets?.animeSlug && Number(targets?.fallbackAnimeMalId) > 0;
    const needMangaLookup = !targets?.mangaSlug && Number(targets?.fallbackMangaMalId) > 0;
    const canTryGql = typeof shikiGraphQL === 'function' && !(typeof isShikiGraphQLBlockedNow === 'function' && isShikiGraphQLBlockedNow());

    if (canTryGql && (needAnimeLookup || needMangaLookup) && slugSet.size < 3) {
      try {
        const parts = [];
        if (needAnimeLookup) parts.push(`a:animes(ids:"${Number(targets.fallbackAnimeMalId)}",limit:1){franchise related{relationKind anime{franchise} manga{franchise}}}`);
        if (needMangaLookup) parts.push(`m:mangas(ids:"${Number(targets.fallbackMangaMalId)}",limit:1){franchise related{relationKind anime{franchise} manga{franchise}}}`);
        if (parts.length) {
          const lRes = await shikiGraphQL(`query{${parts.join(' ')}}`, {}, null, 4200, { priority: 'high' });
          const collectFromNode = n => {
            const ps = String(n?.franchise || '').trim().toLowerCase();
            if (ps) slugSet.add(ps);
            for (const rel of (Array.isArray(n?.related) ? n.related : [])) {
              const rk = String(rel?.relationKind || '').trim().toLowerCase();
              if (rk === 'character' || rk === 'other') continue;
              const as = String(rel?.anime?.franchise || '').trim().toLowerCase();
              const ms = String(rel?.manga?.franchise || '').trim().toLowerCase();
              if (as) slugSet.add(as);
              if (ms) slugSet.add(ms);
            }
          };
          if (lRes?.a?.[0]) collectFromNode(lRes.a[0]);
          if (lRes?.m?.[0]) collectFromNode(lRes.m[0]);
        }
      } catch (e) {}
    }

    const slugList = [...slugSet].slice(0, 3);
    const nowMs = Date.now();
    const isPromoKind = k => ['pv', 'cm', 'music'].includes(String(k || '').trim().toLowerCase());
    const mapEntryToEdge = (entry, isRelAnime) => {
      if (!entry || isPromoKind(entry.kind)) return null;
      const rus = String(entry.russian || '').trim();
      const rom = String(entry.name || '').trim();
      if (!rus && !rom) return null;
      return {
        relationType: 'FRANCHISE_PART',
        node: {
          id: 0,
          idMal: Number(entry.malId || entry.id) || 0,
          title: {
            russian: rus,
            english: rus || rom,
            romaji: rom
          },
          format: CharacterSeiyuuManager._mapShikiFormat(entry.kind, isRelAnime),
          type: isRelAnime ? 'ANIME' : 'MANGA',
          coverImage: { large: typeof pickShikiGraphQLPoster === 'function' ? pickShikiGraphQLPoster(entry.poster) : '' },
          startDate: entry.airedOn || null,
          averageScore: entry.score ? Math.round(Number(entry.score) * 10) : 0
        }
      };
    };

    let gqlEdges = [];
    if (canTryGql && slugList.length) {
      const perSlugResults = await Promise.all(slugList.map(async slug => {
        const cached = CharacterSeiyuuManager._shikiUniverseSlugCache.get(slug);
        if (cached && (nowMs - cached.ts) < 600000) return cached.edges;
        try {
          const gRes = await shikiGraphQL(
            'query($f:String){animes(franchise:$f,limit:50){id malId name russian kind score airedOn{year} poster{mainUrl}} mangas(franchise:$f,limit:50){id malId name russian kind score airedOn{year} poster{mainUrl}}}',
            { f: slug },
            null,
            4200,
            { priority: 'high' }
          );
          const edges = [];
          for (const a of (Array.isArray(gRes?.animes) ? gRes.animes : [])) {
            const ed = mapEntryToEdge(a, true);
            if (ed) edges.push(ed);
          }
          for (const m of (Array.isArray(gRes?.mangas) ? gRes.mangas : [])) {
            const ed = mapEntryToEdge(m, false);
            if (ed) edges.push(ed);
          }
          CharacterSeiyuuManager._shikiUniverseSlugCache.set(slug, { ts: nowMs, edges });
          if (CharacterSeiyuuManager._shikiUniverseSlugCache.size > 60) {
            CharacterSeiyuuManager._shikiUniverseSlugCache.delete(CharacterSeiyuuManager._shikiUniverseSlugCache.keys().next().value);
          }
          return edges;
        } catch (e) {
          return [];
        }
      }));
      gqlEdges = perSlugResults.flat();
    }

    if (gqlEdges.length) return gqlEdges;

    // REST-фоллбэк дерева франшизы Shikimori (/api/{animes|mangas}/:id/franchise), если GraphQL заблокирован или вернул пусто
    if (typeof shiki === 'function' && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mapShikimoriRestFranchiseToEdges === 'function') {
      const restReqs = [];
      if (Number(targets?.fallbackAnimeMalId) > 0) {
        restReqs.push({ ep: 'animes', id: Number(targets.fallbackAnimeMalId), defType: 'ANIME' });
      }
      if (Number(targets?.fallbackMangaMalId) > 0) {
        restReqs.push({ ep: 'mangas', id: Number(targets.fallbackMangaMalId), defType: 'MANGA' });
      }
      if (restReqs.length) {
        const restSettled = await Promise.allSettled(
          restReqs.map(r => shiki(`/api/${r.ep}/${r.id}/franchise`, { priority: 'high' }).then(fr => KirokuEngine.mapShikimoriRestFranchiseToEdges(fr, { currentMalId: r.id, defaultType: r.defType })))
        );
        return restSettled.flatMap(r => (r.status === 'fulfilled' && Array.isArray(r.value)) ? r.value : []);
      }
    }

    return [];
  }
  static async _fetchAniListUniverseHopEdges(seedEdges = []) {
    if (isAniListBlockedNow() || typeof fetchAniListGraphQL !== 'function') return [];
    const prefOrder = rt => {
      const r = String(rt || '').toUpperCase();
      if (r === 'PREQUEL' || r === 'SEQUEL' || r === 'PARENT') return 0;
      if (r === 'ADAPTATION' || r === 'SOURCE') return 1;
      if (r === 'SIDE_STORY' || r === 'SPIN_OFF' || r === 'ALTERNATIVE') return 2;
      return 3;
    };
    const seenIds = new Set();
    const hopIds = [];
    const candidates = (Array.isArray(seedEdges) ? seedEdges : [])
      .filter(e => e?.node && Number(e.node.id) > 0 && !['CHARACTER', 'OTHER'].includes(String(e.relationType || '').toUpperCase()))
      .sort((a, b) => prefOrder(a.relationType) - prefOrder(b.relationType));
    for (const e of candidates) {
      const nid = Number(e.node.id);
      if (seenIds.has(nid)) continue;
      seenIds.add(nid);
      hopIds.push(nid);
      if (hopIds.length >= 6) break;
    }
    if (!hopIds.length) return [];
    try {
      const aliases = hopIds.map((id, idx) =>
        `n${idx}:Media(id:${id}){relations{edges{relationType node{id idMal title{romaji english} format type coverImage{large} startDate{year} averageScore}}}}`
      );
      const res = await fetchAniListGraphQL(`query{${aliases.join(' ')}}`, {}, 2800);
      const data = res?.data || {};
      const out = [];
      for (let i = 0; i < hopIds.length; i++) {
        const edges = data[`n${i}`]?.relations?.edges || [];
        for (const edge of edges) {
          if (!edge?.node) continue;
          const rt = String(edge.relationType || '').toUpperCase();
          if (rt === 'CHARACTER' || rt === 'OTHER') continue;
          out.push({ ...edge, relationType: 'FRANCHISE_PART' });
        }
      }
      return out;
    } catch (e) {
      return [];
    }
  }
  static async fetchChars(item, opts = {}) {
    if (!item) return { items: [] };
    if (item.src === 'Комиксы' || item.src === 'Google Books' || item.subKind === 'Комикс' || item.kind === 'Комикс') {
      return { items: [] };
    }
    const k = this._cacheKeyForItem(item);
    if (opts && opts.forceRetry) {
      this.clearCacheForItem(item);
    } else {
      for (const key of this._matchingCacheKeys(item)) {
        if (this.cache.has(key)) return this.cache.get(key);
      }
    }
    if (['Аниме', 'Манга', 'Ранобэ'].includes(item.category) || item.src === 'AniList') {
      const mType = item.category === 'Аниме' ? 'ANIME' : 'MANGA';
      const isAnime = item.category === 'Аниме';
      const hasDirectId = Boolean(Number(item.aniId) > 0 || Number(item.mal) > 0);
      const q = `query($id:Int,$mal:Int,$s:String,$t:MediaType){Media(id:$id,idMal:$mal,search:$s,type:$t){id idMal status bannerImage description(asHtml:false) format source duration episodes volumes chapters genres tags{name rank isMediaSpoiler} title{romaji english native} synonyms startDate{year month day} endDate{year month day} nextAiringEpisode{airingAt episode} trailer{id site} studios(isMain:true){nodes{name}} staff(perPage:12){edges{role node{name{full}}}} relations{edges{relationType node{id idMal title{romaji english} format type coverImage{large} startDate{year} averageScore}}} characters(page:1,sort:[ROLE,FAVOURITES_DESC,RELEVANCE],perPage:25){pageInfo{total hasNextPage} edges{role node{id gender age bloodType dateOfBirth{year month day} name{full native}image{large}favourites}voiceActors(language:JAPANESE,sort:[RELEVANCE,ID]){name{full native}image{large}}}}}}`;
      // Если запись пришла из MangaDex без mal/aniId — пробуем извлечь внешние ссылки из MangaDex
      if (!Number(item.aniId) && !Number(item.mal) && item.mdId && typeof _mangadexJson === 'function') {
        try {
          const mdInfo = await _mangadexJson(`https://api.mangadex.org/manga/${encodeURIComponent(item.mdId)}`, 3200);
          const links = mdInfo?.data?.attributes?.links || {};
          if (!item.mal && Number(links.mal) > 0) item.mal = Number(links.mal);
          if (!item.aniId && Number(links.al) > 0) item.aniId = Number(links.al);
        } catch (e) {}
      }

      const buildExtendedNorms = it => {
        const base = nset(it);
        const out = new Set(base);
        if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.transliterateRuToLatVariants === 'function') {
          for (const n of base) {
            if (/[а-яё]/i.test(n)) {
              for (const v of KirokuEngine.transliterateRuToLatVariants(n)) {
                const nv = normTitleStr(v);
                if (nv && nv.length >= 2) out.add(nv);
              }
            }
          }
        }
        return [...out];
      };
      const toLatQuery = raw => {
        const s = String(raw || '').trim();
        if (!s || /[a-z]/i.test(s) || !/[а-яё]/i.test(s)) return s;
        if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.transliterateRuToLatVariants === 'function') {
          const v = KirokuEngine.transliterateRuToLatVariants(s);
          if (Array.isArray(v) && v[0]) return v[0];
        }
        return s;
      };

      const rawSearchName = String(item.romaji || item.titleEn || item.en || item.title || '').trim();
      const vars = { t: mType };
      if (Number(item.aniId) > 0) vars.id = Number(item.aniId);
      else if (Number(item.mal) > 0) vars.mal = Number(item.mal);
      else vars.s = toLatQuery(rawSearchName) || rawSearchName;

      const fetchFallbackCreators = async (targetMalId, animeFlag, curAuthor, curStudio, knownRoles = null) => {
        let outAuthor = curAuthor || '';
        let outStudio = curStudio || '';
        if (!targetMalId || (outAuthor && outStudio)) return { author: outAuthor, studio: outStudio };
        const shikiRolesTask = (!knownRoles && typeof shiki === 'function' && !outAuthor)
          ? shiki(`/api/${animeFlag ? 'animes' : 'mangas'}/${targetMalId}/roles`, { priority: 'high' }).catch(() => null)
          : Promise.resolve(knownRoles);
        const jikanTask = (typeof _jikanJson === 'function')
          ? _jikanJson(
              animeFlag ? `https://api.jikan.moe/v4/anime/${targetMalId}/staff` : `https://api.jikan.moe/v4/manga/${targetMalId}`,
              3200,
              { priority: 'high' }
            ).catch(() => null)
          : Promise.resolve(null);

        const [roles, jData] = await Promise.all([shikiRolesTask, jikanTask]);
        if (Array.isArray(roles)) {
          const staffEntries = [];
          roles.forEach(r => {
            const pName = r?.person?.russian || r?.person?.name || '';
            if (!pName) return;
            const roleList = [...(r.roles || []), ...(r.roles_russian || [])].filter(Boolean);
            if (!roleList.length) staffEntries.push({ name: pName, role: '' });
            else roleList.forEach(rl => staffEntries.push({ name: pName, role: rl }));
          });
          const picked = (typeof KirokuEngine !== 'undefined' && KirokuEngine.pickPrimaryAuthorsFromStaff)
            ? KirokuEngine.pickPrimaryAuthorsFromStaff(staffEntries, animeFlag, 2).join(', ')
            : [...new Set(staffEntries.map(s => s.name))].slice(0, 2).join(', ');
          if (!outAuthor && picked) outAuthor = picked;
        }
        if (jData?.data) {
          if (animeFlag && !outAuthor && Array.isArray(jData.data)) {
            const pref = jData.data.filter(s => (s.positions || []).some(p => /original creator|director|series composition|story/i.test(p)));
            const picked = [...new Set((pref.length ? pref : jData.data).map(s => s.person?.name).filter(Boolean))].slice(0, 2).join(', ');
            if (picked) outAuthor = picked;
          } else if (!animeFlag) {
            const md = jData.data;
            if (!outAuthor && Array.isArray(md.authors)) {
              const picked = [...new Set(md.authors.map(a => a?.name).filter(Boolean))].slice(0, 2).join(', ');
              if (picked) outAuthor = picked;
            }
            if (!outStudio && Array.isArray(md.serializations)) {
              const picked = [...new Set(md.serializations.map(s => s?.name).filter(Boolean))].slice(0, 2).join(', ');
              if (picked) outStudio = picked;
            }
          }
        }
        return { author: outAuthor, studio: outStudio };
      };

      const field = isAnime ? 'animes' : 'mangas';
      const shCoreFields = isAnime
        ? 'id malId name russian english japanese status kind franchise score description airedOn{year month day} releasedOn{year month day} nextEpisodeAt duration episodes episodesAired studios{name} videos{url kind} related{relationKind relationText anime{id malId name russian kind score airedOn{year} poster{mainUrl} franchise} manga{id malId name russian kind score airedOn{year} poster{mainUrl} franchise}}'
        : 'id malId name russian english japanese status kind franchise score description airedOn{year month day} releasedOn{year month day} chapters volumes publishers{name} related{relationKind relationText anime{id malId name russian kind score airedOn{year} poster{mainUrl} franchise} manga{id malId name russian kind score airedOn{year} poster{mainUrl} franchise}}';
      const shRolesFields = ' characterRoles{rolesEn rolesRu character{id name russian poster{originalUrl mainUrl}}}';

      const buildShikiNodePromise = targetMalId => {
        if (!targetMalId || !SHK[item.category] || (typeof isShikiGraphQLBlockedNow === 'function' && isShikiGraphQLBlockedNow())) {
          return Promise.resolve(null);
        }
        return shikiGraphQL(`query($ids:String){${field}(ids:$ids,limit:1){${shCoreFields}${shRolesFields}}}`, { ids: String(targetMalId) }, null, 4200, { priority: 'high' })
          .then(d => d?.[field]?.[0] || null)
          .catch(async err => {
            // Облегчённый GraphQL-запрос запускаем только при ошибке самого запроса/сложности, не тратя время при сетевом таймауте
            if (err && err.isQueryError) {
              return shikiGraphQL(`query($ids:String){${field}(ids:$ids,limit:1){${shCoreFields}}}`, { ids: String(targetMalId) }, null, 3500, { priority: 'high' })
                .then(d => d?.[field]?.[0] || null)
                .catch(() => null);
            }
            return null;
          });
      };

      // Если malId уже известен, стартуем Shikimori GraphQL сразу в t=0 параллельно с AniList — экономит до 6 секунд!
      const earlyMalId = Number(item.mal || item.shikiId) || 0;
      const earlyShikiPromise = earlyMalId > 0 ? buildShikiNodePromise(earlyMalId) : null;
      const aniTimeoutMs = (typeof isAniListBlockedNow === 'function' && isAniListBlockedNow() && !opts?.forceRetry) ? 2200 : 4500;

      let media = null;
      try {
        const j = await fetchAniListGraphQL(q, vars, aniTimeoutMs, null, { bypassDirectCooldown: true, priority: 'high' });
        media = j?.data?.Media || null;
      } catch (aniErr) {}

      if (media && !hasDirectId) {
        const itemNorms = buildExtendedNorms(item);
        const mediaNorms = [media.title?.romaji, media.title?.english, media.title?.native, ...(media.synonyms || [])]
          .map(normTitleStr)
          .filter(Boolean);
        if (!itemNorms.some(n => mediaNorms.includes(n))) media = null;
      }

      if (media) {
        let rawEdges = media.characters?.edges || [];
        const malId = Number(media.idMal || item.mal) || 0;
        if (malId) opts.onMalId?.(malId);
        const page2Promise = (media.characters?.pageInfo?.hasNextPage && Number(media.id) > 0 && !isAniListBlockedNow())
          ? fetchAniListGraphQL(
              'query($id:Int,$t:MediaType){Media(id:$id,type:$t){characters(page:2,sort:[ROLE,FAVOURITES_DESC,RELEVANCE],perPage:25){edges{role node{id gender age bloodType dateOfBirth{year month day} name{full native}image{large}favourites}voiceActors(language:JAPANESE,sort:[RELEVANCE,ID]){name{full native}image{large}}}}}}',
              { id: Number(media.id), t: mType },
              2600,
              null,
              { priority: 'high' }
            ).then(j2 => j2?.data?.Media?.characters?.edges || []).catch(() => [])
          : Promise.resolve([]);

        const shikiPromise = (malId && SHK[item.category])
          ? ((earlyShikiPromise && malId === earlyMalId) ? earlyShikiPromise : buildShikiNodePromise(malId))
          : Promise.resolve(null);

        // Связи и авторы зависят от Shikimori, но не от второй страницы персонажей.
        const shNode = await shikiPromise;

        const staffEdges = media.staff?.edges || [];
        let aniAuthor = (typeof KirokuEngine !== 'undefined' && KirokuEngine.pickPrimaryAuthorsFromStaff)
          ? KirokuEngine.pickPrimaryAuthorsFromStaff(
              staffEdges.map(e => ({ name: e.node?.name?.full || '', role: e.role || '' })),
              isAnime,
              2
            ).join(', ')
          : [...new Set(staffEdges.filter(e => /original creator|story|director|author/i.test(String(e.role || ''))).map(e => e.node?.name?.full).filter(Boolean))].slice(0, 2).join(', ');
        let aniStudio = [...new Set((media.studios?.nodes || []).map(s => s?.name).filter(Boolean))].slice(0, 2).join(', ');

        if (shNode?.russian) {
          media.title = media.title || {};
          if (!media.title.russian) media.title.russian = shNode.russian;
        }
        if (!aniStudio && shNode) {
          const stNames = (shNode.studios || shNode.publishers || []).map(x => x?.name).filter(Boolean);
          if (stNames.length) aniStudio = [...new Set(stNames)].slice(0, 2).join(', ');
        }

        const baseRelEdges = Array.isArray(media.relations?.edges) ? media.relations.edges : [];
        const universePromise = (async () => {
          try {
            const frTargets = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.extractShikimoriFranchiseTargets === 'function')
              ? KirokuEngine.extractShikimoriFranchiseTargets(shNode, baseRelEdges)
              : { slugs: [], animeSlug: '', mangaSlug: '', fallbackAnimeMalId: 0, fallbackMangaMalId: 0 };
            if (malId > 0) {
              if (isAnime && !frTargets.fallbackAnimeMalId) frTargets.fallbackAnimeMalId = malId;
              if (!isAnime && !frTargets.fallbackMangaMalId) frTargets.fallbackMangaMalId = malId;
            }
            let edges = await CharacterSeiyuuManager._fetchShikiUniverseEdges(frTargets);
            if (!edges.length && baseRelEdges.length) {
              edges = await CharacterSeiyuuManager._fetchAniListUniverseHopEdges(baseRelEdges);
            }
            return edges;
          } catch (e) {
            return [];
          }
        })();
        const creatorsPromise = (malId && (!aniAuthor || !aniStudio))
          ? fetchFallbackCreators(malId, isAnime, aniAuthor || item.author || '', aniStudio || item.studio || '')
          : Promise.resolve({ author: aniAuthor, studio: aniStudio });

        const castPromise = page2Promise.then(page2Edges => {
          if (Array.isArray(page2Edges) && page2Edges.length) rawEdges = [...rawEdges, ...page2Edges];
          const baseAniItems = rawEdges.map(e => {
            const en = e.node?.name?.full || '', va = (e.voiceActors || [])[0];
            return {
              name: en,
              enName: en,
              role: e.role === 'MAIN' ? 'MAIN' : 'SUP',
              img: isValidPosterUrl(e.node?.image?.large) ? e.node.image.large : '',
              vaName: va?.name?.full || '',
              vaImg: isValidPosterUrl(va?.image?.large) ? va.image.large : '',
              isLiveActor: false,
              aniCharId: Number(e.node?.id) || 0,
              shikiCharId: 0,
              favourites: Number(e.node?.favourites) || 0,
              gender: e.node?.gender || '',
              age: e.node?.age || '',
              bloodType: e.node?.bloodType || '',
              dateOfBirth: e.node?.dateOfBirth || null
            };
          });

          // Объединяем персонажей AniList и полную базу ролей Shikimori (спасает от обрезания >25 и неточных idMal-связок AniList)
          const mergedCharItems = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mergeCatalogCharacterLists === 'function')
            ? KirokuEngine.mergeCatalogCharacterLists(baseAniItems, shNode?.characterRoles || [], {
                maxItems: 80,
                normFn: ruN,
                validPosterFn: isValidPosterUrl,
                pickPosterFn: pickShikiGraphQLPoster
              })
            : baseAniItems.slice(0, 60);
          opts.onCharacters?.({ items: mergedCharItems, isAnime });
          return mergedCharItems;
        });

        const [universeEdges, fbCr, mergedCharItems] = await Promise.all([universePromise, creatorsPromise, castPromise]);
        if (!aniAuthor && fbCr?.author) aniAuthor = fbCr.author;
        if (!aniStudio && fbCr?.studio) aniStudio = fbCr.studio;

        if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mergeFranchiseRelationEdges === 'function') {
          media.relations = {
            edges: KirokuEngine.mergeFranchiseRelationEdges(baseRelEdges, universeEdges, {
              currentAniId: Number(media.id || item.aniId) || 0,
              currentMalId: malId,
              currentType: mType,
              currentTitles: [media.title?.romaji, media.title?.english, media.title?.russian, item.title, item.titleEn, item.romaji]
            })
          };
        }

        media.author = aniAuthor;
        media.studio = aniStudio;
        media.episodesAired = (media.nextAiringEpisode && Number(media.nextAiringEpisode.episode) > 1)
          ? (Number(media.nextAiringEpisode.episode) - 1)
          : 0;

        const res = {
          mediaMeta: media,
          author: aniAuthor,
          studio: aniStudio,
          isAnime,
          isLiveAction: false,
          items: mergedCharItems
        };
        this.cache.set(k, res);
        if (this.cache.size > 120) this.cache.delete(this.cache.keys().next().value);
        return res;
      }

      // Фоллбэк без VPN: Shikimori GraphQL -> параллельный запуск Shikimori REST + Jikan v4 + Kitsu REST API
      let malId = earlyMalId;
      const itemNorms = buildExtendedNorms(item);
      if (!malId && rawSearchName) {
        const qSearch = rawSearchName;
        if (typeof isShikiGraphQLBlockedNow !== 'function' || !isShikiGraphQLBlockedNow()) {
          try {
            const sRes = await shikiGraphQL(`query($s:String){${field}(search:$s,limit:5){id malId name russian english synonyms}}`, { s: qSearch }, null, 3500, { priority: 'high' });
            const list = sRes?.[field] || [];
            const exact = list.find(x => [x.name, x.russian, x.english, ...(x.synonyms || [])].map(normTitleStr).some(n => n && itemNorms.includes(n))) || list[0];
            if (exact) malId = Number(exact.malId || exact.id) || 0;
          } catch (e) {}
        }
        if (!malId) {
          const idSearchTasks = [];
          if (typeof shiki === 'function') {
            idSearchTasks.push(
              shiki(`/api/${field}?search=${encodeURIComponent(qSearch)}&limit=5`, { priority: 'high' }).then(sList => {
                if (!Array.isArray(sList) || !sList.length) return 0;
                const exact = sList.find(x => [x.name, x.russian, ...(x.english || []), ...(x.synonyms || [])].map(normTitleStr).some(n => n && itemNorms.includes(n))) || sList[0];
                return Number(exact?.id) || 0;
              }).catch(() => 0)
            );
          }
          if (typeof _jikanJson === 'function') {
            const jEp = isAnime ? 'anime' : 'manga';
            const jSearchStr = toLatQuery(qSearch) || qSearch;
            idSearchTasks.push(
              _jikanJson(`https://api.jikan.moe/v4/${jEp}?q=${encodeURIComponent(jSearchStr)}&limit=5`, 3600, { priority: 'high' }).then(jSearch => {
                const jList = Array.isArray(jSearch?.data) ? jSearch.data : [];
                const exact = jList.find(x => [x.title, x.title_english, x.title_japanese, ...(x.title_synonyms || [])].map(normTitleStr).some(n => n && itemNorms.includes(n))) || jList[0];
                return Number(exact?.mal_id) || 0;
              }).catch(() => 0)
            );
          }
          const foundIds = await Promise.all(idSearchTasks);
          malId = foundIds.find(id => id > 0) || 0;
        }
      }

      let shMedia = null;
      let jikanCharsTask = Promise.resolve([]);
      let jikanCharsLoaded = false;
      if (malId > 0) {
        const shProm = (earlyShikiPromise && malId === earlyMalId) ? earlyShikiPromise : buildShikiNodePromise(malId);
        const jEpChar = isAnime ? 'anime' : 'manga';
        jikanCharsTask = typeof _jikanJson === 'function'
          ? _jikanJson(`https://api.jikan.moe/v4/${jEpChar}/${malId}/characters`, 3800, { priority: 'high' })
              .then(j => { jikanCharsLoaded = true; return Array.isArray(j?.data) ? j.data : []; })
              .catch(() => [])
          : Promise.resolve([]);
        // Начинаем недостающие REST-запросы сразу после ответа Shikimori.
        shMedia = await shProm;
      }

      const jikanMap = new Map();
      const runKitsuFetch = async (wantRels, wantChars) => {
        if (!wantRels && !wantChars) return { relLoaded: false, charsLoaded: false, mediaObj: null, relEdges: [], charItems: [] };
        try {
          const kType = isAnime ? 'anime' : 'manga';
          const aniIdNum = Number(item.aniId) || 0;
          const pickIncludedMedia = res => {
            const inc = Array.isArray(res?.included) ? res.included : [];
            return inc.find(x => String(x?.type || '').toLowerCase() === kType && x?.id) || null;
          };
          const mapTasks = [];
          if (malId > 0) {
            mapTasks.push(CharacterSeiyuuManager._kitsuJson(
              `https://kitsu.io/api/edge/mappings?filter[externalSite]=myanimelist/${kType}&filter[externalId]=${malId}&include=item`,
              3600
            ).then(pickIncludedMedia).catch(() => null));
          }
          if (aniIdNum > 0) {
            mapTasks.push(CharacterSeiyuuManager._kitsuJson(
              `https://kitsu.io/api/edge/mappings?filter[externalSite]=anilist/${kType}&filter[externalId]=${aniIdNum}&include=item`,
              3600
            ).then(pickIncludedMedia).catch(() => null));
          }
          let kMediaObj = null;
          if (mapTasks.length) {
            const mappedHits = await Promise.all(mapTasks);
            kMediaObj = mappedHits.find(Boolean) || null;
          }
          if (!kMediaObj && rawSearchName) {
            const kSearch = toLatQuery(rawSearchName) || rawSearchName;
            const searchRes = await CharacterSeiyuuManager._kitsuJson(
              `https://kitsu.io/api/edge/${kType}?filter[text]=${encodeURIComponent(kSearch)}&page[limit]=5`,
              3600
            ).catch(() => null);
            const kList = Array.isArray(searchRes?.data) ? searchRes.data : [];
            kMediaObj = kList.find(x => {
              const t = x?.attributes?.titles || {};
              return [x?.attributes?.canonicalTitle, t.en, t.en_jp, t.ja_jp].map(normTitleStr).some(n => n && itemNorms.includes(n));
            }) || kList[0] || null;
          }
          if (!kMediaObj?.id) return { relLoaded: false, charsLoaded: false, mediaObj: null, relEdges: [], charItems: [] };

          const kId = String(kMediaObj.id);
          const kRealType = String(kMediaObj.type || kType).toLowerCase();
          // Связи Kitsu можно искать сразу. Только для запроса ролей важен результат Jikan.
          const fetchKitsuCharacters = async () => {
            if (!wantChars) return null;
            await jikanCharsTask;
            if (jikanCharsLoaded) return null;
            return CharacterSeiyuuManager._kitsuJson(`https://kitsu.io/api/edge/${kRealType}/${kId}/characters?include=character&page[limit]=20`, 3800);
          };
          const [kRelRes, kCharRes] = await Promise.allSettled([
            wantRels
              ? CharacterSeiyuuManager._kitsuJson(`https://kitsu.io/api/edge/${kRealType}/${kId}/media-relationships?include=destination&page[limit]=20`, 3800)
              : Promise.resolve(null),
            fetchKitsuCharacters()
          ]);

          let kRelLoaded = false;
          let kRelEdges = [];
          if (wantRels && kRelRes.status === 'fulfilled' && kRelRes.value && Array.isArray(kRelRes.value.data)) {
            kRelLoaded = true;
            const directKitsuEdges = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mapKitsuRelationshipsToEdges === 'function')
              ? KirokuEngine.mapKitsuRelationshipsToEdges(kRelRes.value)
              : [];
            let hopKitsuEdges = [];
            const hopCandidate = directKitsuEdges.length < 15
              ? directKitsuEdges.find(e => (e.relationType === 'SEQUEL' || e.relationType === 'PARENT') && Number(e.kitsuId) > 0)
              : null;
            if (hopCandidate) {
              try {
                const hopType = hopCandidate.node?.type === 'ANIME' ? 'anime' : 'manga';
                const hopRes = await CharacterSeiyuuManager._kitsuJson(
                  `https://kitsu.io/api/edge/${hopType}/${hopCandidate.kitsuId}/media-relationships?include=destination&page[limit]=20`,
                  3000
                );
                if (hopRes && Array.isArray(hopRes.data)) {
                  hopKitsuEdges = KirokuEngine.mapKitsuRelationshipsToEdges(hopRes, { relationOverride: 'FRANCHISE_PART' });
                }
              } catch (e) {}
            }
            const kAttr = kMediaObj.attributes || {};
            const kIdNum = Number(kId) || 0;
            const filteredHop = hopKitsuEdges.filter(e => Number(e.kitsuId) !== kIdNum);
            const kitsuCurrentTitles = [
              kAttr.canonicalTitle, kAttr.titles?.en, kAttr.titles?.en_jp,
              item.title, item.titleEn, item.romaji
            ].filter(Boolean);
            kRelEdges = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mergeFranchiseRelationEdges === 'function')
              ? KirokuEngine.mergeFranchiseRelationEdges(directKitsuEdges, filteredHop, {
                  currentAniId: aniIdNum,
                  currentMalId: malId || 0,
                  currentType: isAnime ? 'ANIME' : 'MANGA',
                  currentTitles: kitsuCurrentTitles
                })
              : directKitsuEdges;
          }

          let kCharsLoaded = false;
          let kCharItems = [];
          if (wantChars && kCharRes.status === 'fulfilled' && kCharRes.value && Array.isArray(kCharRes.value.data)) {
            kCharsLoaded = true;
            if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mapKitsuCharactersToCharItems === 'function') {
              kCharItems = KirokuEngine.mapKitsuCharactersToCharItems(kCharRes.value, jikanMap, {
                maxItems: 80,
                normFn: ruN,
                validPosterFn: isValidPosterUrl
              });
            }
          }
          return { relLoaded: kRelLoaded, charsLoaded: kCharsLoaded, mediaObj: kMediaObj, relEdges: kRelEdges, charItems: kCharItems };
        } catch (e) {
          return { relLoaded: false, charsLoaded: false, mediaObj: null, relEdges: [], charItems: [] };
        }
      };

      let restRelEdges = [];
      let restRolesList = [];
      let restRelLoaded = false;
      let restRolesLoaded = false;
      let restFranchiseData = null;
      let jikanRelEdges = [];
      let jikanRelLoaded = false;
      let kitsuTask = null;

      if (!shMedia) {
        // Если GraphQL Shikimori недоступен — запускаем Shikimori REST, Jikan /relations и Kitsu ПАРАЛЛЕЛЬНО!
        const shikiRestTask = (malId > 0 && typeof shiki === 'function')
          ? Promise.allSettled([
              shiki(`/api/${field}/${malId}`, { priority: 'high' }),
              shiki(`/api/${field}/${malId}/related`, { priority: 'high' }),
              shiki(`/api/${field}/${malId}/franchise`, { priority: 'high' }),
              shiki(`/api/${field}/${malId}/roles`, { priority: 'high' })
            ])
          : Promise.resolve([]);
        const jikanRelTask = (malId > 0 && typeof _jikanJson === 'function')
          ? _jikanJson(`https://api.jikan.moe/v4/${isAnime ? 'anime' : 'manga'}/${malId}/relations`, 3600, { priority: 'high' }).catch(() => null)
          : Promise.resolve(null);
        kitsuTask = runKitsuFetch(true, true);

        const [restArr, jRel] = await Promise.all([shikiRestTask, jikanRelTask]);

        if (Array.isArray(restArr) && restArr.length === 4) {
          const [mainRes, relRes, frRes, rolesRes] = restArr;
          const restMain = (mainRes.status === 'fulfilled' && mainRes.value && typeof mainRes.value === 'object') ? mainRes.value : null;
          if (relRes.status === 'fulfilled' && Array.isArray(relRes.value)) {
            restRelLoaded = true;
            restRelEdges = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mapShikimoriRestRelatedToEdges === 'function')
              ? KirokuEngine.mapShikimoriRestRelatedToEdges(relRes.value)
              : [];
          }
          if (frRes.status === 'fulfilled' && frRes.value && typeof frRes.value === 'object') {
            restFranchiseData = frRes.value;
            if (Array.isArray(frRes.value.nodes)) restRelLoaded = true;
          }
          if (rolesRes.status === 'fulfilled' && Array.isArray(rolesRes.value)) {
            restRolesLoaded = true;
            restRolesList = rolesRes.value;
          }
          if (restMain) {
            const restYearRaw = String(restMain.aired_on || restMain.released_on || '').trim();
            const restYr = /^\d{4}/.test(restYearRaw) ? Number(restYearRaw.slice(0, 4)) : 0;
            const restEndRaw = String(restMain.released_on || '').trim();
            const restEndYr = /^\d{4}/.test(restEndRaw) ? Number(restEndRaw.slice(0, 4)) : 0;
            shMedia = {
              id: Number(restMain.id) || malId,
              malId: Number(restMain.id) || malId,
              name: restMain.name || '',
              russian: restMain.russian || '',
              english: Array.isArray(restMain.english) ? restMain.english : (restMain.english ? [restMain.english] : []),
              japanese: Array.isArray(restMain.japanese) ? restMain.japanese : (restMain.japanese ? [restMain.japanese] : []),
              status: restMain.status || '',
              kind: restMain.kind || '',
              franchise: restMain.franchise || '',
              score: restMain.score || 0,
              description: restMain.description || '',
              airedOn: restYr ? { year: restYr } : null,
              releasedOn: restEndYr ? { year: restEndYr } : null,
              nextEpisodeAt: restMain.next_episode_at || null,
              duration: Number(restMain.duration) || 0,
              episodes: Number(restMain.episodes) || 0,
              episodesAired: Number(restMain.episodes_aired) || 0,
              chapters: Number(restMain.chapters) || 0,
              volumes: Number(restMain.volumes) || 0,
              studios: Array.isArray(restMain.studios) ? restMain.studios : [],
              publishers: Array.isArray(restMain.publishers) ? restMain.publishers : [],
              videos: Array.isArray(restMain.videos) ? restMain.videos : [],
              related: null,
              characterRoles: null
            };
          }
        }
        if (jRel && Array.isArray(jRel.data)) {
          jikanRelLoaded = true;
          jikanRelEdges = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mapJikanRelationsToEdges === 'function')
            ? KirokuEngine.mapJikanRelationsToEdges(jRel)
            : [];
        }
      } else {
        // У shMedia есть основные данные: недостающие роли и связи добираем параллельно
        const needRolesRest = !Array.isArray(shMedia.characterRoles) && malId > 0 && typeof shiki === 'function';
        const hasGqlRel = Array.isArray(shMedia.related) && shMedia.related.length > 0;
        const needRelRest = !hasGqlRel && malId > 0 && typeof shiki === 'function';
        if (needRolesRest || needRelRest) {
          const [rrRes, relRes, frRes] = await Promise.allSettled([
            needRolesRest ? shiki(`/api/${field}/${malId}/roles`, { priority: 'high' }) : Promise.resolve(null),
            needRelRest ? shiki(`/api/${field}/${malId}/related`, { priority: 'high' }) : Promise.resolve(null),
            needRelRest ? shiki(`/api/${field}/${malId}/franchise`, { priority: 'high' }) : Promise.resolve(null)
          ]);
          if (rrRes.status === 'fulfilled' && Array.isArray(rrRes.value)) {
            restRolesLoaded = true;
            restRolesList = rrRes.value;
          }
          if (relRes.status === 'fulfilled' && Array.isArray(relRes.value)) {
            restRelLoaded = true;
            restRelEdges = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mapShikimoriRestRelatedToEdges === 'function')
              ? KirokuEngine.mapShikimoriRestRelatedToEdges(relRes.value)
              : [];
          }
          if (frRes.status === 'fulfilled' && frRes.value && typeof frRes.value === 'object') {
            restFranchiseData = frRes.value;
            if (Array.isArray(frRes.value.nodes)) restRelLoaded = true;
          }
        }
      }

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
      const mapShikiRelFmt = (knd, isRelAnime) => CharacterSeiyuuManager._mapShikiFormat(knd, isRelAnime);

      let shYtId = '';
      if (Array.isArray(shMedia?.videos)) {
        const pv = shMedia.videos.find(v => /pv|trailer/i.test(v.kind || '')) || shMedia.videos[0];
        shYtId = cleanYoutubeId(pv?.url);
      }

      const gqlShRelEdges = (Array.isArray(shMedia?.related) ? shMedia.related : []).map(rel => {
        const isRelAnime = Boolean(rel.anime);
        const relObj = rel.anime || rel.manga;
        if (!relObj) return null;
        const rk = REL_MAP[String(rel.relationKind || '').toLowerCase()] || 'OTHER';
        return {
          relationType: rk,
          node: {
            id: 0,
            idMal: Number(relObj.malId || relObj.id) || 0,
            title: { russian: relObj.russian || '', english: relObj.russian || relObj.name || '', romaji: relObj.name || '' },
            format: mapShikiRelFmt(relObj.kind, isRelAnime),
            type: isRelAnime ? 'ANIME' : 'MANGA',
            coverImage: { large: pickShikiGraphQLPoster(relObj.poster) },
            startDate: relObj.airedOn || null,
            averageScore: relObj.score ? Math.round(Number(relObj.score) * 10) : 0
          }
        };
      }).filter(Boolean);

      const baseShRelEdges = gqlShRelEdges.length ? gqlShRelEdges : (restRelEdges.length ? restRelEdges : jikanRelEdges);

      let fbStudio = [...new Set((shMedia?.studios || shMedia?.publishers || []).map(x => x?.name).filter(Boolean))].slice(0, 2).join(', ');
      let fbAuthor = '';
      let resolvedShDur = Number(shMedia?.duration) || 0;

      // Параллельно запускаем расширение вселенной франшизы, авторов и длительность (без последовательных задержек)
      const universeTask = (async () => {
        if (restFranchiseData && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mapShikimoriRestFranchiseToEdges === 'function') {
          return KirokuEngine.mapShikimoriRestFranchiseToEdges(restFranchiseData, {
            currentMalId: Number(shMedia?.malId || malId) || 0,
            defaultType: isAnime ? 'ANIME' : 'MANGA'
          });
        }
        if (shMedia || malId > 0) {
          try {
            const shTargets = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.extractShikimoriFranchiseTargets === 'function')
              ? KirokuEngine.extractShikimoriFranchiseTargets(shMedia, baseShRelEdges)
              : { slugs: [], animeSlug: '', mangaSlug: '', fallbackAnimeMalId: 0, fallbackMangaMalId: 0 };
            if (malId > 0) {
              if (isAnime && !shTargets.fallbackAnimeMalId) shTargets.fallbackAnimeMalId = malId;
              if (!isAnime && !shTargets.fallbackMangaMalId) shTargets.fallbackMangaMalId = malId;
            }
            return await CharacterSeiyuuManager._fetchShikiUniverseEdges(shTargets);
          } catch (e) {}
        }
        return [];
      })();

      const jikanRelLateTask = (!jikanRelLoaded && !restRelLoaded && !(Array.isArray(shMedia?.related) && shMedia.related.length) && malId > 0 && typeof _jikanJson === 'function')
        ? _jikanJson(`https://api.jikan.moe/v4/${isAnime ? 'anime' : 'manga'}/${malId}/relations`, 3600, { priority: 'high' }).catch(() => null)
        : Promise.resolve(null);

      const creatorsTask = (malId > 0 && (!fbAuthor || !fbStudio))
        ? fetchFallbackCreators(malId, isAnime, item.author || '', fbStudio || item.studio || '', restRolesLoaded ? restRolesList : null)
        : Promise.resolve({ author: fbAuthor, studio: fbStudio });

      const jikanDurTask = (isAnime && malId > 0 && resolvedShDur <= 0 && typeof _jikanJson === 'function')
        ? _jikanJson(`https://api.jikan.moe/v4/anime/${malId}`, 3400, { priority: 'high' }).catch(() => null)
        : Promise.resolve(null);

      const rawRoles = Array.isArray(shMedia?.characterRoles) ? shMedia.characterRoles : [];
      const castTask = jikanCharsTask.then(jikanChars => {
        (jikanChars || []).forEach(c => {
          const cName = c.character?.name || '';
          const normName = ruN(cName);
          if (!normName) return;
          const jpVa = (c.voice_actors || []).find(v => v.language === 'Japanese') || (c.voice_actors || [])[0];
          const cImg = c.character?.images?.jpg?.image_url || c.character?.images?.webp?.image_url || '';
          const vaImg = jpVa?.person?.images?.jpg?.image_url || '';
          jikanMap.set(normName, {
            name: cName,
            malCharId: Number(c.character?.mal_id) || 0,
            role: c.role === 'Main' ? 'MAIN' : 'SUP',
            favorites: Number(c.favorites) || 0,
            img: isValidPosterUrl(cImg) ? cImg : '',
            vaName: jpVa?.person?.name || '',
            vaImg: isValidPosterUrl(vaImg) ? vaImg : ''
          });
        });

        let charItems = [];
        if (rawRoles.length) {
          const sortedRoles = [...rawRoles].sort((a, b) => {
            const am = (a.rolesEn || []).some(r => /main/i.test(r)) ? 0 : 1;
            const bm = (b.rolesEn || []).some(r => /main/i.test(r)) ? 0 : 1;
            if (am !== bm) return am - bm;
            const fa = jikanMap.get(ruN(a.character?.name || ''))?.favorites || 0;
            const fb = jikanMap.get(ruN(b.character?.name || ''))?.favorites || 0;
            return fb - fa;
          }).slice(0, 80);
          charItems = sortedRoles.map(cr => {
            const en = cr.character?.name || '';
            const jHit = jikanMap.get(ruN(en));
            const shImg = pickShikiGraphQLPoster(cr.character?.poster);
            return {
              name: cr.character?.russian || en,
              enName: en,
              role: (cr.rolesEn || []).some(r => /main/i.test(r)) ? 'MAIN' : 'SUP',
              img: isValidPosterUrl(shImg) ? shImg : (jHit?.img || ''),
              vaName: jHit?.vaName || '',
              vaImg: jHit?.vaImg || '',
              isLiveActor: false,
              shikiCharId: Number(cr.character?.id) || 0,
              malCharId: Number(jHit?.malCharId) || 0
            };
          });
        } else if (restRolesList.length && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mapShikimoriRestRolesToCharItems === 'function') {
          charItems = KirokuEngine.mapShikimoriRestRolesToCharItems(restRolesList, jikanMap, {
            maxItems: 80,
            normFn: ruN,
            validPosterFn: isValidPosterUrl
          });
        } else if (jikanChars.length) {
          const sortedJikan = [...jikanChars].sort((a, b) => {
            const am = a.role === 'Main' ? 0 : 1;
            const bm = b.role === 'Main' ? 0 : 1;
            if (am !== bm) return am - bm;
            return (Number(b.favorites) || 0) - (Number(a.favorites) || 0);
          }).slice(0, 80);
          charItems = sortedJikan.map(c => {
            const jHit = jikanMap.get(ruN(c.character?.name || ''));
            return {
              name: c.character?.name || '',
              enName: c.character?.name || '',
              role: c.role === 'Main' ? 'MAIN' : 'SUP',
              img: jHit?.img || '',
              vaName: jHit?.vaName || '',
              vaImg: jHit?.vaImg || '',
              isLiveActor: false,
              malCharId: Number(c.character?.mal_id) || 0
            };
          });
        }
        if (charItems.length) opts.onCharacters?.({ items: charItems, isAnime });
        return charItems;
      });

      const [shUniverseEdges, lateJRel, fbCr, jDurInfo, cast, kitsu] = await Promise.all([
        universeTask, jikanRelLateTask, creatorsTask, jikanDurTask, castTask, kitsuTask
      ]);

      if (!jikanRelEdges.length && lateJRel && Array.isArray(lateJRel.data)) {
        jikanRelLoaded = true;
        jikanRelEdges = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mapJikanRelationsToEdges === 'function')
          ? KirokuEngine.mapJikanRelationsToEdges(lateJRel)
          : [];
      }
      if (fbCr?.author) fbAuthor = fbCr.author;
      if (!fbStudio && fbCr?.studio) fbStudio = fbCr.studio;
      if (resolvedShDur <= 0 && jDurInfo?.data?.duration && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.parseDurationToMinutes === 'function') {
        const parsedJDur = KirokuEngine.parseDurationToMinutes(jDurInfo.data.duration);
        if (parsedJDur > 0) resolvedShDur = parsedJDur;
      }

      const finalBaseRelEdges = baseShRelEdges.length ? baseShRelEdges : jikanRelEdges;
      let relEdges = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mergeFranchiseRelationEdges === 'function')
        ? KirokuEngine.mergeFranchiseRelationEdges(finalBaseRelEdges, shUniverseEdges, {
            currentAniId: Number(item.aniId) || 0,
            currentMalId: Number(shMedia?.malId || malId) || 0,
            currentType: isAnime ? 'ANIME' : 'MANGA',
            currentTitles: [shMedia?.name, shMedia?.russian, shMedia?.english, item.title, item.titleEn, item.romaji]
          })
        : finalBaseRelEdges;

      // Запасной источник Kitsu API (используем результат уже запущенного запроса или добираем при нехватке связей/персонажей)
      let charItems = cast;
      let kitsuResult = kitsu;
      const needKitsuRels = !restRelLoaded && !jikanRelLoaded && !relEdges.length;
      const needKitsuChars = !charItems.length && !jikanCharsLoaded && !restRolesLoaded && !rawRoles.length;
      if ((needKitsuRels || needKitsuChars) && !kitsuResult) {
        kitsuResult = await runKitsuFetch(needKitsuRels, needKitsuChars);
      }
      const kitsuRelLoaded = Boolean(kitsuResult?.relLoaded);
      const kitsuCharsLoaded = Boolean(kitsuResult?.charsLoaded);
      const kitsuMediaObj = kitsuResult?.mediaObj || null;
      if (needKitsuRels && kitsuResult?.relEdges?.length) {
        relEdges = kitsuResult.relEdges;
      }
      if (needKitsuChars && kitsuResult?.charItems?.length) {
        charItems = kitsuResult.charItems;
      }

      const kitsuMediaMeta = (!shMedia && kitsuMediaObj?.attributes) ? (() => {
        const ka = kitsuMediaObj.attributes;
        const parseDateObj = d => {
          const m = String(d || '').match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/);
          if (!m) return null;
          return { year: Number(m[1]), month: m[2] ? Number(m[2]) : undefined, day: m[3] ? Number(m[3]) : undefined };
        };
        const avgNum = Number(ka.averageRating);
        const stLow = String(ka.status || '').toLowerCase();
        return {
          idMal: malId || 0,
          title: {
            russian: '',
            english: String(ka.titles?.en || ka.canonicalTitle || '').trim(),
            romaji: String(ka.titles?.en_jp || ka.canonicalTitle || '').trim(),
            native: String(ka.titles?.ja_jp || '').trim()
          },
          description: ruClean(String(ka.synopsis || ka.description || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).trim(),
          status: stLow === 'current' ? 'RELEASING' : (stLow === 'upcoming' || stLow === 'tba') ? 'NOT_YET_RELEASED' : 'FINISHED',
          duration: Number(ka.episodeLength) || resolvedShDur || 0,
          episodes: isAnime ? (Number(ka.episodeCount) || 0) : 0,
          chapters: !isAnime ? (Number(ka.chapterCount) || 0) : 0,
          volumes: !isAnime ? (Number(ka.volumeCount) || 0) : 0,
          averageScore: Number.isFinite(avgNum) && avgNum > 0 ? Math.round(avgNum) : 0,
          extRating: Number.isFinite(avgNum) && avgNum > 0 ? (avgNum / 10).toFixed(1) : '',
          extSrc: Number.isFinite(avgNum) && avgNum > 0 ? 'Kitsu' : '',
          startDate: parseDateObj(ka.startDate),
          endDate: parseDateObj(ka.endDate),
          author: fbAuthor,
          studio: fbStudio,
          relations: { edges: relEdges }
        };
      })() : null;

      const mediaMeta = shMedia ? {
        idMal: Number(shMedia.malId || malId),
        title: {
          russian: String(shMedia.russian || '').trim(),
          english: Array.isArray(shMedia.english) ? String(shMedia.english.find(Boolean) || '').trim() : String(shMedia.english || '').trim(),
          romaji: String(shMedia.name || '').trim(),
          native: Array.isArray(shMedia.japanese) ? String(shMedia.japanese.find(Boolean) || '').trim() : String(shMedia.japanese || '').trim()
        },
        description: ruClean(shMedia.description || ''),
        status: shMedia.status === 'ongoing' ? 'RELEASING' : shMedia.status === 'anons' ? 'NOT_YET_RELEASED' : 'FINISHED',
        duration: resolvedShDur,
        episodes: Number(shMedia.episodes) || 0,
        episodesAired: Number(shMedia.episodesAired) || 0,
        chapters: Number(shMedia.chapters) || 0,
        volumes: Number(shMedia.volumes) || 0,
        averageScore: shMedia.score ? Math.round(Number(shMedia.score) * 10) : 0,
        extRating: shMedia.score && Number(shMedia.score) > 0 ? Number(shMedia.score).toFixed(1) : '',
        extSrc: shMedia.score && Number(shMedia.score) > 0 ? 'Shikimori' : '',
        startDate: shMedia.airedOn || null,
        endDate: shMedia.releasedOn || null,
        nextAiringEpisode: shMedia.nextEpisodeAt ? {
          airingAt: Math.floor(new Date(shMedia.nextEpisodeAt).getTime() / 1000),
          episode: (Number(shMedia.episodesAired) || 0) + 1
        } : null,
        trailer: shYtId ? { site: 'youtube', id: shYtId } : null,
        author: fbAuthor,
        studio: fbStudio,
        relations: { edges: relEdges }
      } : (kitsuMediaMeta || ((relEdges.length || fbAuthor || fbStudio || resolvedShDur > 0) ? {
        idMal: malId || 0,
        author: fbAuthor,
        studio: fbStudio,
        duration: resolvedShDur,
        relations: { edges: relEdges }
      } : null));

      // Ни один резервный источник не ответил — отмечаем сбой, чтобы показать кнопку повтора и не кэшировать пустоту
      const anyCharsApiOk = Boolean(shMedia && Array.isArray(shMedia.characterRoles)) || restRolesLoaded || jikanCharsLoaded || kitsuCharsLoaded;
      const anyRelApiOk = Boolean(shMedia && Array.isArray(shMedia.related)) || restRelLoaded || jikanRelLoaded || kitsuRelLoaded;
      const fbLoadFailed = !anyCharsApiOk && !anyRelApiOk && !charItems.length && !relEdges.length;
      const fbRelLoadFailed = !anyRelApiOk && !relEdges.length;
      const fbRes = {
        mediaMeta,
        author: fbAuthor,
        studio: fbStudio,
        isAnime,
        isLiveAction: false,
        items: charItems,
        loadFailed: fbLoadFailed,
        relLoadFailed: fbRelLoadFailed
      };
      if (!fbLoadFailed && !fbRelLoadFailed) {
        this.cache.set(k, fbRes);
        if (this.cache.size > 120) this.cache.delete(this.cache.keys().next().value);
      }
      return fbRes;
    }
    const tk = getActiveTmdbKey();
    if (tk && item.tmdb) {
      const d = await fetchTmdbJson(`https://api.themoviedb.org/3/${item.tmdb}?api_key=${encodeURIComponent(tk)}&language=ru-RU&append_to_response=credits,videos,external_ids&include_video_language=ru,en,null`, 6000);
      const cast = d?.credits?.cast || d?.cast || [];
      const dir = (d?.credits?.crew || []).filter(c => c.job === 'Director').map(c => c.name);
      const by = (d?.created_by || []).map(c => c.name);
      const vids = (d?.videos?.results || []).filter(v => String(v.site || '').toLowerCase() === 'youtube');
      const pickedVid = vids.find(v => v.type === 'Trailer' && v.iso_639_1 === 'ru')
        || vids.find(v => v.type === 'Trailer' && v.official)
        || vids.find(v => v.type === 'Trailer')
        || vids[0];
      const ytKey = cleanYoutubeId(pickedVid?.key);

      const validSeasons = Array.isArray(d?.seasons)
        ? d.seasons
            .filter(s => Number(s.season_number) > 0 && Number(s.episode_count) > 0)
            .sort((a, b) => Number(a.season_number) - Number(b.season_number))
        : [];
      const tmdbTypeStr = String(item.tmdb || '').startsWith('tv/') ? 'tv' : 'movie';
      const normTmdb = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeTmdbSeriesMetadata === 'function')
        ? KirokuEngine.normalizeTmdbSeriesMetadata(d, tmdbTypeStr)
        : null;
      const seasonsMeta = normTmdb?.seasonsMeta || validSeasons.map(s => ({ n: Number(s.season_number), eps: Number(s.episode_count) }));
      const tmdbDur = normTmdb ? normTmdb.dur : Number(tmdbTypeStr === 'tv' ? ((d?.episode_run_time || [])[0] || d?.last_episode_to_air?.runtime || 0) : (d?.runtime || 0));
      const tmdbEps = normTmdb ? normTmdb.eps : Number(d?.number_of_episodes || (seasonsMeta.length ? seasonsMeta.reduce((sum, x) => sum + x.eps, 0) : 0));
      const tmdbSeasons = normTmdb ? normTmdb.seasons : Number(d?.number_of_seasons || seasonsMeta.length || 0);
      const tmdbCountries = (d?.production_countries || []).map(c => c.name).filter(Boolean).slice(0, 3).join(', ');
      const tmdbTags = Array.isArray(d?.genres) ? d.genres.map(g => g.name || (typeof TG !== 'undefined' && TG[g.id]) || '').filter(Boolean) : [];

      let relationsEdges = [];
      let franchiseTitle = '';
      let franchiseIsTvSeasons = false;
      if (d?.belongs_to_collection?.id) {
        try {
          const colData = await fetchTmdbJson(`https://api.themoviedb.org/3/collection/${d.belongs_to_collection.id}?api_key=${encodeURIComponent(tk)}&language=ru-RU`, 5000);
          const parts = Array.isArray(colData?.parts) ? colData.parts : [];
          if (parts.length >= 2) {
            franchiseTitle = colData?.name || d.belongs_to_collection.name || '';
            const sortedParts = [...parts].sort((a, b) => {
              const da = a.release_date || '9999-99-99';
              const db = b.release_date || '9999-99-99';
              return da.localeCompare(db);
            });
            relationsEdges = sortedParts.map(p => ({
              relationType: 'COLLECTION_PART',
              node: {
                tmdb: 'movie/' + p.id,
                title: { english: p.title || p.original_title || 'Фильм', romaji: p.original_title || p.title || '' },
                format: 'MOVIE',
                type: 'TMDB_MOVIE',
                coverImage: { large: p.poster_path ? 'https://image.tmdb.org/t/p/w342' + p.poster_path : '' },
                startDate: { year: p.release_date ? Number(String(p.release_date).slice(0, 4)) : 0 },
                releaseDate: p.release_date || '',
                averageScore: p.vote_count ? Math.round((Number(p.vote_average) || 0) * 10) : 0,
                overview: p.overview || '',
                isCurrent: Number(p.id) === Number(d.id)
              }
            }));
          }
        } catch (colErr) {}
      } else if (String(item.tmdb).startsWith('tv/') && validSeasons.length >= 2) {
        franchiseIsTvSeasons = true;
        relationsEdges = validSeasons.map(s => ({
          relationType: 'TV_SEASON',
          node: {
            tmdb: item.tmdb,
            seasonNumber: Number(s.season_number),
            episodeCount: Number(s.episode_count),
            title: { english: s.name || `Сезон ${s.season_number}`, romaji: `Сезон ${s.season_number}` },
            format: 'TV',
            type: 'TMDB_SEASON',
            coverImage: {
              large: s.poster_path
                ? 'https://image.tmdb.org/t/p/w342' + s.poster_path
                : (d?.poster_path ? 'https://image.tmdb.org/t/p/w342' + d.poster_path : '')
            },
            startDate: { year: s.air_date ? Number(String(s.air_date).slice(0, 4)) : 0 },
            averageScore: s.vote_average ? Math.round(Number(s.vote_average) * 10) : 0,
            overview: s.overview || ''
          }
        }));
      }

      const res = {
        isAnime: false,
        isLiveAction: true,
        mediaMeta: {
          title: {
            russian: hasRu(d?.title || d?.name || '') ? String(d?.title || d?.name || '').trim() : '',
            english: (d?.original_language === 'en') ? String(d?.original_title || d?.original_name || '').trim() : '',
            romaji: '',
            native: String(d?.original_title || d?.original_name || '').trim()
          },
          bannerImage: d?.backdrop_path ? 'https://image.tmdb.org/t/p/w780' + d.backdrop_path : '',
          description: d?.overview || '',
          mediaType: normTmdb ? normTmdb.mediaType : tmdbTypeStr,
          category: normTmdb ? normTmdb.category : (tmdbTypeStr === 'tv' ? 'Сериал' : 'Фильм'),
          format: normTmdb ? normTmdb.format : (tmdbTypeStr === 'tv' ? 'TV' : 'MOVIE'),
          ongoing: normTmdb ? normTmdb.ongoing : (d?.status === 'Returning Series' || d?.status === 'In Production'),
          upcoming: normTmdb ? normTmdb.upcoming : (d?.status === 'Planned' || d?.status === 'Post Production' || d?.status === 'Rumored'),
          releaseStatus: normTmdb ? normTmdb.releaseStatus : '',
          status: normTmdb?.releaseStatus || ((d?.status === 'Returning Series' || d?.status === 'In Production')
            ? 'RELEASING'
            : (d?.status === 'Planned' || d?.status === 'Post Production' || d?.status === 'Rumored')
              ? 'NOT_YET_RELEASED'
              : (d?.status ? 'FINISHED' : '')),
          isOngoingTmdb: normTmdb ? normTmdb.ongoing : (d?.status === 'Returning Series' || d?.status === 'In Production'),
          isAnimatedSeries: Boolean(normTmdb?.isAnimatedSeries),
          isTmdbAnime: Boolean(normTmdb?.isTmdbAnime),
          tmdbGenreIds: normTmdb?.tmdbGenreIds,
          origLang: normTmdb?.origLang || d?.original_language || '',
          originCountry: normTmdb?.originCountry,
          nextEpAirDate: d?.next_episode_to_air?.air_date || d?.last_air_date || d?.first_air_date || '',
          endDateStr: d?.last_air_date || '',
          endDate: normTmdb?.endDate || d?.last_air_date || '',
          endYear: normTmdb?.endYear || '',
          nextEpNum: d?.next_episode_to_air?.episode_number || 0,
          trailer: ytKey ? { site: 'youtube', id: ytKey } : null,
          author: [...new Set([...by, ...dir])].slice(0, 2).join(', '),
          studio: (d?.production_companies || []).slice(0, 2).map(c => c.name).join(', '),
          countries: tmdbCountries,
          castNames: cast.slice(0, 6).map(c => c.name).filter(Boolean).join(', '),
          imdbId: d?.external_ids?.imdb_id || '',
          duration: tmdbDur,
          dur: tmdbDur,
          episodes: tmdbEps,
          eps: tmdbEps,
          seasons: tmdbSeasons,
          seasonsMeta: seasonsMeta.length ? seasonsMeta : undefined,
          tmdbTags,
          franchiseTitle,
          tmdbCollectionId: d?.belongs_to_collection?.id ? String(d.belongs_to_collection.id) : '',
          franchiseIsTvSeasons,
          relations: relationsEdges.length ? { edges: relationsEdges } : null
        },
        items: cast.slice(0, 20).map((c, idx) => ({ name: c.character || c.name, enName: c.original_name || c.name, role: idx < 4 ? 'MAIN' : 'SUP', img: c.profile_path ? 'https://image.tmdb.org/t/p/w342' + c.profile_path : FALL, vaName: c.name || '', vaImg: c.profile_path ? 'https://image.tmdb.org/t/p/w185' + c.profile_path : '', isLiveActor: true, tmdbPersonId: Number(c.id) || 0 }))
      };
      this.cache.set(k, res);
      if (this.cache.size > 120) this.cache.delete(this.cache.keys().next().value);
      return res;
    }
    return { items: [] };
  }
  static async render(box, item, opts = {}) {
    if (!box || !item) return { items: [] };
    box.style.display = 'block';
    const skHdr = el('div', 'jutsu-hdr');
    const skTitle = el('div', 'jutsu-hdr-title');
    skTitle.style.width = '220px';
    const skSub = el('div', 'sk-line h-sm w65');
    skSub.style.marginTop = '6px';
    skTitle.append(el('div', 'sk-line h-lg w85'), skSub);
    skHdr.append(skTitle);
    const skTrack = el('div', 'jutsu-track');
    skTrack.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 6; i++) {
      const c = el('div', 'j-char-card tp-sk-char');
      c.append(el('div', 'j-char-art sk-box'), el('div', 'sk-line w85'), el('div', 'sk-line h-sm w55'));
      skTrack.append(c);
    }
    box.replaceChildren(skHdr, skTrack);
    // Показываем полный состав один раз, не сбрасывая раскрытие и прокрутку при догрузке франшизы.
    let drawn = false;
    const showCharacters = data => {
      if (drawn || !box.isConnected || !data.items.length) return;
      drawn = true;
      box.replaceChildren();
      const hdr = el('div', 'jutsu-hdr'), tw = el('div', 'jutsu-hdr-title');
      const secTitle = data.isAnime ? 'Персонажи и сэйю' : data.isLiveAction ? 'Актёры и роли' : 'Персонажи';
      const secSub = data.isAnime ? 'Нажми на героя, чтобы открыть карточку сэйю или добавить в «Мои любимые герои»' : data.isLiveAction ? 'Главные актёры и исполнители ролей' : 'Главные и второстепенные герои';
      tw.innerHTML = `<h4><span style="color:#d946ef">👤</span> ${secTitle}</h4><div class="jutsu-hdr-sub">${secSub}</div>`;
      const nav = el('div', 'jutsu-nav-btns'), pB = el('button', 'jutsu-arrow', '←'), nB = el('button', 'jutsu-arrow', '→');
      pB.type = nB.type = 'button'; nav.append(pB, nB); hdr.append(tw, nav);
      const track = el('div', 'jutsu-track');
      enableDragToScroll(track);
      pB.onclick = () => track.scrollBy({ left: -380, behavior: 'smooth' }); nB.onclick = () => track.scrollBy({ left: 380, behavior: 'smooth' });
      let exp = Boolean(opts && opts.initialExpanded);
      const draw = () => {
        track.replaceChildren(); track.classList.toggle('expanded-grid', exp); nav.style.display = exp ? 'none' : 'flex';
        box.dataset.charsExpanded = exp ? '1' : '0';
        (exp ? data.items : data.items.slice(0, 8)).forEach(ch => {
          const c = el('div', 'j-char-card' + (ch.role === 'MAIN' ? ' is-main' : '')), art = el('div', 'j-char-art'), im = el('img', 'j-char-img');
          im.loading = 'lazy'; applyPosterImg(im, ch.img, null); art.append(im);
          if (ch.role === 'MAIN') art.append(el('span', 'j-main-badge', 'Главный'));
          if (ch.vaImg) { const vw = el('div', 'j-va-avatar'), vi = el('img'); vi.loading = 'lazy'; applyPosterImg(vi, ch.vaImg, null); vw.append(vi); art.append(vw); }
          c.append(art, el('div', 'j-char-name', ch.name));
          if (ch.vaName) c.append(el('div', 'j-va-name', ch.vaName));
          c.onclick = () => {
            if (track._wasDragged && track._wasDragged()) return;
            openCharacterPopup({
              ...ch,
              sourceTitle: item?.title || '',
              sourceTitleEn: item?.titleEn || '',
              sourceId: item?.id != null ? String(item.id) : '',
              sourceCat: item?.category || '',
              sourceAniId: item?.aniId || '',
              sourceMal: item?.mal || '',
              sourceShikiId: item?.shikiId || '',
              sourceTmdb: item?.tmdb || '',
              sourceMdId: item?.mdId || '',
              sourcePoster: item?.poster || '',
              sourceYear: item?.year || '',
              sourceFormat: item?.format || ''
            });
          };
          track.append(c);
        });
      };
      draw(); box.append(hdr, track);
      if (data.items.length > 8) {
        const w = el('div', 'jutsu-toggle-wrap'), b = el('button', 'jutsu-toggle-btn', exp ? 'СВЕРНУТЬ ▲' : `ПОКАЗАТЬ ВСЕХ (${data.items.length})`);
        b.type = 'button';
        b.onclick = () => {
          exp = !exp;
          b.textContent = exp ? 'СВЕРНУТЬ ▲' : `ПОКАЗАТЬ ВСЕХ (${data.items.length})`;
          draw();
          if (typeof opts?.onExpandToggle === 'function') opts.onExpandToggle(exp);
        };
        w.append(b); box.append(w);
      }
      opts.onCount?.(data.items.length);
    };
    try {
      const data = await this.fetchChars(item, { ...opts, onCharacters: showCharacters });
      if (!data.items.length) box.style.display = 'none';
      else showCharacters(data);
      return data;
    } catch (e) { box.style.display = 'none'; return { items: [], loadFailed: true, relLoadFailed: true }; }
  }
}

// ---------- Полная внутренняя страница тайтла: Дерево франшизы с галочками (Б1), Трейлер YouTube (Б2), Опенинги/Эндинги AnimeThemes (Б3) и фикс Ранобэ (Ошибка №11) ----------
// FORMAT_RU и REL_RU объявлены в начале модуля

const _fullPageHistoryItems = new Map();
const OPEN_TITLE_SESSION_KEY = 'kiroku_open_title_v1';

function saveOpenTitlePageSession(itemObj) {
  try {
    const raw = (typeof KirokuEngine !== 'undefined' && KirokuEngine.serializeTitlePageSnapshot)
      ? KirokuEngine.serializeTitlePageSnapshot(itemObj)
      : '';
    if (raw && user && isCurrentStorageSession()) {
      sessionStorage.setItem(OPEN_TITLE_SESSION_KEY, JSON.stringify({ uid: user.uid, epoch: readCacheEpoch(user.uid), raw }));
    }
  } catch (e) {}
}

function readOpenTitlePageSession() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(OPEN_TITLE_SESSION_KEY) || 'null');
    if (!user || saved?.uid !== user.uid || saved.epoch !== readCacheEpoch(user.uid) || !saved.raw) return null;
    const raw = saved.raw;
    return (typeof KirokuEngine !== 'undefined' && KirokuEngine.parseTitlePageSnapshot)
      ? KirokuEngine.parseTitlePageSnapshot(raw)
      : null;
  } catch (e) {
    return null;
  }
}

function clearOpenTitlePageSession() {
  try { sessionStorage.removeItem(OPEN_TITLE_SESSION_KEY); } catch (e) {}
}

async function openFullTitlePage(itemObj, fromHistory = false, opts = {}) {
  if (!itemObj) return;
  const restoreUi = (opts && opts.restoreUi && typeof opts.restoreUi === 'object') ? opts.restoreUi : null;
  if (!fromHistory && typeof syncCurrentHistoryStateSnapshot === 'function') {
    syncCurrentHistoryStateSnapshot();
  }
  closeAll(true);
  const page = $('titlePageView'); if (!page) return;
  $('catalogView').style.display = 'none';
  $('profileView').style.display = 'none';
  page.style.display = 'block';
  updateSectionHeader('title');
  if (typeof triggerViewEnterAnim === 'function') triggerViewEnterAnim(page);
  if (!fromHistory && !(restoreUi && Number(restoreUi.scrollY) > 0)) {
    window.scrollTo({ top: 0, behavior: opts && opts.instantScroll ? 'auto' : 'smooth' });
  }

  const preview = itemObj._candidatePreview === true;
  const inCol = preview ? null : items.includes(itemObj) ? itemObj : findInCollectionWithIndex(itemObj, getCatalogLookupIndex(true));
  const activeItem = inCol || itemObj;
  const isManualFp = KirokuEngine.hasManualOrigin(activeItem);
  const stateKey = (preview ? 'preview:' : '') + String(activeItem.id || activeItem.aniId || activeItem.mal || activeItem.tmdb || activeItem.title);
  _fullPageHistoryItems.set(stateKey, activeItem);
  if (_fullPageHistoryItems.size > 80) _fullPageHistoryItems.delete(_fullPageHistoryItems.keys().next().value);
  saveOpenTitlePageSession(activeItem);

  const curTab = document.querySelector('#mainTabs .tab.on')?.dataset.v || 'catalog';
  if (!fromHistory) {
    // Под окном уже есть снимок исходной страницы. Пропускаем закрытое окно при возврате.
    pushAppHistoryState({ tab: curTab, fullPage: true, titleKey: stateKey }, Boolean(history.state?.modal));
  }

  page.replaceChildren();
  const backWrap = el('div'); backWrap.style.marginBottom = '14px';
  const backBtn = el('button', 'btn btn-s', '← Назад'); backBtn.type = 'button';
  backBtn.onclick = () => {
    clearOpenTitlePageSession();
    if (history.state && history.state.fullPage) {
      history.back();
    } else {
      page.style.display = 'none';
      const activeTab = document.querySelector('#mainTabs .tab.on')?.dataset.v || 'catalog';
      applyMainTabView(activeTab, true);
    }
  };
  backWrap.append(backBtn);

  // Карточка тайтла в стиле Jut-su (Скриншот 5): слева постер, по центру информация, справа — мягкий фоновый арт главного героя / баннера
  const wrap = el('div', 'tp-wrap'), hero = el('div', 'tp-hero');
  wrap.dataset.simOpen = !isManualFp && restoreUi?.simExpanded ? '1' : '0';
  const heroArtBg = el('div', 'tp-hero-art-bg');
  const initialArt = safePosterUrl(isManualFp ? activeItem.poster : activeItem.banner || activeItem.poster);
  if (initialArt && initialArt !== FALL) {
    heroArtBg.style.backgroundImage = `url("${initialArt.replace(/["\\()\r\n]/g, '')}")`;
  }
  const posterImg = el('img', 'tp-poster');
  posterImg.alt = '';
  posterImg.tabIndex = 0;
  posterImg.setAttribute('role', 'button');
  posterImg.setAttribute('aria-label', 'Увеличить постер «' + activeItem.title + '»');
  applyPosterImg(posterImg, activeItem.poster, activeItem);
  const heroInfo = el('div', 'tp-hero-info');
  const badgesRow = el('div', 'row tp-badges-row'); badgesRow.style.marginBottom = '8px';
  const stPill = el('span', 'status', activeItem.status ? getStatusLabelForCategory(activeItem.status, activeItem.category) : 'В каталоге'); stPill.dataset.s = activeItem.status || 'В планах';
  badgesRow.append(stPill);
  if (activeItem.fav) badgesRow.append(el('span', 'chip', '❤ Любимое'));
  const ongBadgeEl = el('span', 'ong', 'ОНГОИНГ');
  if (!activeItem.ongoing) ongBadgeEl.style.display = 'none';
  badgesRow.append(ongBadgeEl);
  const catBadgeEl = el('span', 'chip', catLabel(activeItem));
  badgesRow.append(catBadgeEl);

  const titleH1 = el('h1'); titleH1.style.cssText = 'margin:0 0 6px;font-size:26px';
  const subNames = el('div', 'meta tp-subnames');
  if (typeof renderCollapsibleAltTitlesUI === 'function') {
    renderCollapsibleAltTitlesUI(titleH1, subNames, activeItem, null);
    if (restoreUi && restoreUi.altExpanded && subNames.childNodes.length) {
      subNames.classList.add('open');
      subNames.hidden = false;
      const altToggle = titleH1.querySelector('.title-alt-toggle-btn');
      if (altToggle) {
        altToggle.setAttribute('aria-expanded', 'true');
        altToggle.setAttribute('aria-label', 'Скрыть альтернативные названия');
        altToggle.title = 'Скрыть альтернативные названия';
      }
    }
  } else {
    titleH1.textContent = activeItem.title;
  }
  const specsGrid = el('div', 'tp-specs-grid');
  const tagsBox = el('div', 'chips tp-tags-row'); tagsBox.style.margin = '12px 0';
  const renderFullPageTagChips = listArr => {
    tagsBox.replaceChildren();
    (listArr || []).forEach(t => {
      const chip = el('button', 'chip tp-tag-chip', t);
      chip.type = 'button';
      chip.title = `Показать в каталоге по жанру/тегу: ${t}`;
      chip.onclick = () => {
        if (typeof openCatalogByTag === 'function') {
          openCatalogByTag(t, activeItem.category);
        }
      };
      tagsBox.append(chip);
    });
  };
  renderFullPageTagChips(activeItem.tags || []);
  const actRow = el('div', 'row tp-act-row'); actRow.style.marginTop = '12px';

  const addSpec = (lbl, val, specKey = '') => {
    if (!val) return null;
    const b = el('div', 'tp-spec-box');
    if (specKey) b.dataset.spec = specKey;
    b.append(el('span', null, lbl), el('b', null, String(val)));
    specsGrid.append(b);
    return b;
  };
  const formatReleaseStatusLabel = (item, meta = null) => {
    const st = typeof getItemReleaseState === 'function'
      ? getItemReleaseState(item, meta)
      : (Boolean(item?.ongoing || meta?.status === 'RELEASING' || meta?.isOngoingTmdb) ? 'ongoing'
        : Boolean(item?.upcoming || meta?.status === 'NOT_YET_RELEASED') ? 'upcoming' : 'finished');
    if (st === 'ongoing') return 'Онгоинг (выходит)';
    if (st === 'upcoming') return 'Анонс';
    return 'Завершён';
  };
  const formatReleasePeriodText = (item, meta = null) => {
    const startYr = item.year || (meta?.startDate?.year ? String(meta.startDate.year) : '');
    const relSt = typeof getItemReleaseState === 'function'
      ? getItemReleaseState(item, meta)
      : (Boolean(item.ongoing || meta?.status === 'RELEASING' || meta?.isOngoingTmdb) ? 'ongoing'
        : Boolean(item.upcoming || meta?.status === 'NOT_YET_RELEASED') ? 'upcoming' : 'finished');
    if (relSt === 'ongoing') {
      return startYr ? `${startYr} — выходит (онгоинг)` : 'выходит (онгоинг)';
    }
    if (relSt === 'upcoming') {
      return startYr ? `${startYr} (Анонс)` : 'Анонс';
    }
    let endFull = item.endDate || '';
    let endYr = item.endYear || '';
    if (!endFull && meta?.endDate?.year) {
      endYr = String(meta.endDate.year);
      endFull = [meta.endDate.day, meta.endDate.month, meta.endDate.year].filter(Boolean).map(n => String(n).padStart(2, '0')).join('.');
    } else if (!endFull && meta?.endDateStr) {
      const p = String(meta.endDateStr).slice(0, 10).split('-');
      if (p.length === 3) {
        endYr = p[0];
        endFull = `${p[2]}.${p[1]}.${p[0]}`;
      } else {
        endFull = String(meta.endDateStr);
      }
    }
    if (endFull && endFull !== startYr) {
      return startYr ? `${startYr} — ${endFull}` : endFull;
    }
    if (endYr && endYr !== startYr) {
      return startYr ? `${startYr} — ${endYr}` : endYr;
    }
    return startYr || 'Не указан';
  };
  const releaseSpecBox = addSpec('Годы / Дата выхода', formatReleasePeriodText(activeItem, null), 'release');
  const releaseStatusSpecBox = addSpec('Статус релиза', formatReleaseStatusLabel(activeItem, null), 'status');
  const formatSpecBox = addSpec('Тип произведения', displayFormatLabel(activeItem), 'format');
  const isKinoCategory = activeItem.category === 'Фильм' || activeItem.category === 'Сериал';
  const sourceSpecBox = addSpec(
    isKinoCategory && !activeItem.source ? 'Страна' : 'Первоисточник',
    isKinoCategory && !activeItem.source ? (activeItem.countries || 'Не указана') : (activeItem.source || 'Оригинал / Не указан'),
    'source'
  );
  const fillClickableSpecBox = (b, lbl, rawVal, kindType) => {
    if (!b) return b;
    const list = spl(rawVal);
    b.replaceChildren(el('span', null, lbl));
    if (!list.length) {
      b.append(el('b', null, 'Не указан'));
      return b;
    }
    const chips = el('div', 'chips');
    chips.style.margin = '2px 0 0';
    list.forEach(nameStr => {
      const ch = el('button', 'chip', nameStr + ' ↗');
      ch.type = 'button';
      ch.title = `Показать все работы: ${nameStr}`;
      ch.onclick = () => openCatalogByCreator(kindType, nameStr, activeItem.category);
      chips.append(ch);
    });
    b.append(chips);
    return b;
  };
  const addClickableSpec = (lbl, rawVal, kindType, specKey = '') => {
    const b = el('div', 'tp-spec-box');
    if (specKey) b.dataset.spec = specKey;
    fillClickableSpecBox(b, lbl, rawVal, kindType);
    specsGrid.append(b);
    return b;
  };
  const authorSpecBox = addClickableSpec('Автор / Режиссёр', activeItem.author, 'author', 'author');
  const studioSpecBox = addClickableSpec('Студия / Издатель', activeItem.studio, 'studio', 'studio');
  if (activeItem.cast) addSpec('В главных ролях', activeItem.cast, 'cast');
  let latestMediaMeta = null;
  if (isManualFp && isKinoCategory && activeItem.source && activeItem.countries) {
    addSpec('Страна', activeItem.countries, 'countries');
  }
  let metaFetchFinished = isManualFp;
  const formatFullPageDuration = (target, meta = latestMediaMeta) => {
    const isMovTgt = target && (target.category === 'Фильм' || String(target.format || '').toUpperCase() === 'MOVIE' || String(target.tmdb || '').startsWith('movie/'));
    const metaDur = num(meta?.duration || meta?.dur);
    const curDur = num(target?.dur);
    if (!metaFetchFinished && !isManualFp && metaDur <= 0 && (curDur <= 0 || (isMovTgt && curDur === 24))) {
      return 'Уточняется…';
    }
    if (typeof KirokuEngine !== 'undefined' && KirokuEngine.formatOngoingDurationSummary) {
      const summary = KirokuEngine.formatOngoingDurationSummary(target, meta, false);
      if (!summary.isOngoing && !isMovTgt && summary.plannedCount > 1 && (metaDur || curDur)) {
        const minutes = summary.plannedMinutes;
        const total = [Math.floor(minutes / 60) + ' ч', minutes % 60 + ' мин']
          .filter((_, i) => i ? minutes % 60 : minutes >= 60).join(' ');
        return `${summary.perUnitMin} мин · ${total} всего`;
      }
      return summary.durationLabel;
    }
    if (curDur <= 0 && metaDur <= 0) return 'Не указано';
    const effDur = metaDur > 0 ? metaDur : curDur;
    const base = isMovTgt
      ? (effDur >= 60 ? `${effDur} мин (${formatWatchTimeRu(effDur)})` : `${effDur} мин`)
      : num(target?.eps) > 0 ? `${effDur} мин. (${formatWatchTimeRu(num(target.eps) * effDur)} всего)` : `${effDur} мин.`;
    return base;
  };
  const formatFullPageEpisodes = (target, meta = latestMediaMeta) => {
    if (typeof KirokuEngine !== 'undefined' && KirokuEngine.formatOngoingDurationSummary) {
      return KirokuEngine.formatOngoingDurationSummary(target, meta).episodesLabel;
    }
    if (target.category === 'Фильм') return 'Полнометражный фильм';
    const e = num(target.eps);
    const s = num(target.seasons);
    if (e > 0 && s > 1) return `${e} эп. (${s} сез.)`;
    if (e > 0) return `${e} эп.`;
    if (s > 1) return `${s} сез.`;
    return 'Не указано';
  };
  let volumeSpecBox = null;
  let episodesSpecBox = null;
  let durationSpecBox = null;
  if (activeItem.category === 'Манга' || activeItem.category === 'Ранобэ') {
    volumeSpecBox = addSpec('Объём (Главы и Тома)', formatFullPageEpisodes(activeItem, null), 'volume');
  } else {
    episodesSpecBox = addSpec('Количество серий', formatFullPageEpisodes(activeItem, null), 'episodes');
    durationSpecBox = addSpec('Длительность', formatFullPageDuration(activeItem, null), 'duration');
  }
  const syncFullPageDuration = target => {
    if (!durationSpecBox || !target) return;
    const valEl = durationSpecBox.querySelector('b');
    if (valEl) valEl.textContent = formatFullPageDuration(target, latestMediaMeta);
  };
  const headlineMeta = el('div', 'tp-headline-meta');
  const extRatingSpecBox = addSpec('Рейтинг сообщества', '—', 'extRating');
  const myRatingSpecBox = addSpec('Моя оценка', '—', 'myRating');
  const syncFullPageRatingSpecs = (target, meta = null) => {
    const t = target || activeItem;
    const rInfo = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveTitleRatingDisplay === 'function')
      ? KirokuEngine.resolveTitleRatingDisplay(t)
      : {
          hasMyRating: num(t.rating) > 0,
          myRatingLabel: num(t.rating) > 0 ? `★ ${t.rating} / 10` : '',
          hasExtRating: num(t.extRating || t.ext) > 0,
          extRatingLabel: num(t.extRating || t.ext) > 0 ? `★ ${t.extRating || t.ext}${t.extSrc || t.src ? ` (${t.extSrc || t.src})` : ''}` : ''
        };
    let extLabel = rInfo.extRatingLabel;
    if (!extLabel && meta) {
      const mScore = num(meta.extRating) > 0
        ? String(meta.extRating)
        : (num(meta.averageScore) > 0 ? (num(meta.averageScore) / 10).toFixed(1) : '');
      if (mScore) {
        const mSrc = meta.extSrc || (meta.mediaType ? 'TMDB' : 'AniList');
        extLabel = `★ ${mScore} (${mSrc})`;
      }
    }
    headlineMeta.textContent = [extLabel, t.year, t.eps && !isReadCategory(t.category) ? t.eps + ' эп.' : ''].filter(Boolean).join(' · ');
    if (extRatingSpecBox) {
      if (extLabel) {
        extRatingSpecBox.style.display = '';
        const bEl = extRatingSpecBox.querySelector('b');
        if (bEl) bEl.textContent = extLabel;
      } else {
        extRatingSpecBox.style.display = 'none';
      }
    }
    if (myRatingSpecBox) {
      if (rInfo.hasMyRating) {
        myRatingSpecBox.style.display = '';
        const bEl = myRatingSpecBox.querySelector('b');
        if (bEl) bEl.textContent = rInfo.myRatingLabel;
      } else {
        myRatingSpecBox.querySelector('b').textContent = '—';
      }
    }
  };
  syncFullPageRatingSpecs(activeItem, null);
  let addedSpecBox = null;
  if (inCol) {
    const addDt = formatAddedDateRu(inCol);
    if (addDt) addedSpecBox = addSpec(`Добавлено в «${getStatusLabelForCategory(inCol.status, inCol.category)}»`, addDt, 'added');
  }
  const sourceSpec = addSpec('Источник карточки', KirokuEngine.cardSourceLabel(activeItem), 'cardSource');
  const showVideoLinks = item => {
    sourceSpec.querySelector('b').textContent = KirokuEngine.cardSourceLabel(item || activeItem);
    sourceSpec.querySelectorAll('button').forEach(button => button.remove());
    if (window._readOnlyMode) return;
    for (const link of item?.confirmedLinks || []) {
      const button = el('button', 'btn btn-s', 'Отменить связь с «' + link.card.title + '»');
      button.type = 'button';
      button.onclick = async () => {
        const primary = await undoVideoLink(item,link);
        if (primary && button.isConnected) openFullTitlePage(primary,true);
      };
      sourceSpec.append(button);
    }
  };
  showVideoLinks(inCol);
  const idsSpecBox = el('div', 'tp-spec-box');
  idsSpecBox.dataset.spec = 'ids';
  const fillFullPageIdsSpecBox = targetObj => {
    const badges = (!isManualFp && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.collectExternalIdBadges === 'function')
      ? KirokuEngine.collectExternalIdBadges(targetObj)
      : [];
    if (!badges.length) {
      idsSpecBox.style.display = 'none';
      return;
    }
    idsSpecBox.style.display = '';
    idsSpecBox.replaceChildren(el('span', null, 'ID в базах (нажми, чтобы скопировать)'));
    const row = el('div', 'chips');
    row.style.margin = '2px 0 0';
    badges.forEach(b => {
      const btn = el('button', 'tp-id-chip');
      btn.type = 'button';
      btn.title = `Скопировать ID (поиск в каталоге: ${b.query})`;
      btn.append(el('b', null, b.label + ':'), document.createTextNode(' ' + b.value));
      btn.onclick = async () => {
        const copyVal = b.fullValue || b.value;
        try { await navigator.clipboard.writeText(copyVal); toast(`Скопирован ${b.label} ID: ${copyVal}`); }
        catch (e) { toast(`${b.label} ID: ${copyVal}`); }
      };
      row.append(btn);
    });
    idsSpecBox.append(row);
  };
  fillFullPageIdsSpecBox(inCol || activeItem);
  specsGrid.append(idsSpecBox);

  const tpProgressBox = el('div', 'ep-tracker-bar tp-ep-tracker-wrap');
  tpProgressBox.style.display = 'none';
  const syncFullPageProgress = target => {
    // После сверки с другой вкладкой или устройством объект карточки мог смениться.
    if (target) target = items.find(it => it.id === target.id);
    if (typeof renderEpisodeProgressControl === 'function') {
      renderEpisodeProgressControl(tpProgressBox, target || null, updated => syncFullPageDuration(updated));
    }
    syncFullPageDuration(target || activeItem);
  };

  const fullPageSimBox = el('div', 'chips');
  fullPageSimBox.style.marginTop = '10px';
  const fullPageListsBox = el('div', 'chips');
  fullPageListsBox.style.margin = '6px 0 0';
  const renderFullPageListChips = targetIt => {
    fullPageListsBox.replaceChildren();
    if (!targetIt) return;
    if (isManualItemEditable(targetIt)) {
      const sysName = typeof getManualFolderName === 'function' ? getManualFolderName() : 'Добавлено вручную';
      const sysChip = el('button', 'chip chip-sys-list', '🔒 ' + sysName);
      sysChip.type = 'button';
      sysChip.title = 'Системная подборка для ручных тайтлов (нажми, чтобы открыть)';
      sysChip.onclick = () => {
        openCollectionMetadataFilter({ list: SYSTEM_MANUAL_LIST_KEY });
      };
      fullPageListsBox.append(sysChip);
    }
    const curLists = typeof getUserListsForItem === 'function'
      ? getUserListsForItem(targetIt)
      : (Array.isArray(targetIt.lists) ? targetIt.lists : []);
    curLists.forEach(listName => {
      const chip = el('button', 'chip chip-user-list', '📁 ' + listName);
      chip.type = 'button';
      chip.title = 'Открыть подборку (убрать можно через меню выбора подборок)';
      chip.onclick = () => {
        openCollectionMetadataFilter({ list: listName.toLowerCase() });
      };
      fullPageListsBox.append(chip);
    });
  };
  const notes = el('section', 'tp-notes');
  const paintNotes = item => {
    notes.replaceChildren();
    if (!item) return;
    const heading = el('div', 'row');
    heading.append(el('h3', null, 'Мои заметки'));
    if (!window._readOnlyMode) {
      const edit = el('button', 'btn btn-s', item._noteVariants?.length ? 'Сравнить заметки' : (item.myNote ? 'Изменить' : '＋ Добавить'));
      edit.type = 'button';
      edit.onclick = async () => {
        if (await editCollectionNote(item.id) && notes.isConnected) paintNotes(items.find(it => it.id === item.id));
      };
      heading.append(edit);
    }
    notes.append(heading, el('p', null, item.myNote || 'Заметок пока нет'));
    if (item.recBy) notes.append(el('span', 'meta', 'Посоветовал(а): ' + item.recBy));
    if (window._readOnlyMode) return;
    const tools = el('div', 'row');
    const pin = el('button', 'btn btn-s', item.pin ? 'Открепить' : 'Закрепить');
    pin.type = 'button';
    pin.onclick = () => {
      item.pin = !item.pin;
      cloudSave(item);
      refresh({ onlyList: true });
      pin.textContent = item.pin ? 'Открепить' : 'Закрепить';
    };
    tools.append(pin);
    notes.append(tools);
  };
  let curMatch = inCol;
  tpProgressBox.refreshProgress = () => {
    if (!curMatch || preview || page.style.display !== 'block' || tpProgressBox.querySelector('.ep-inline-input')) return;
    const live = items.find(it => it.id === curMatch.id);
    if (live && live.bindingUpdatedAt !== curMatch.bindingUpdatedAt) {
      if (getOpenModalsInStackOrder().length) return;
      // Нельзя оставлять действия для нового тайтла под заголовком прежнего.
      openFullTitlePage(live, true, { restoreUi: captureCurrentUiStateSnapshot() });
      return;
    }
    if (live) curMatch = live;
    syncFullPageProgress(live);
  };
  if (preview) {
    actRow.append(el('span', 'meta', 'Просмотр варианта · карточка в коллекции не меняется'));
  } else {
    const fmtFullPageStatusBtn = obj => {
      if (!obj) return '＋ Выбрать статус ▾';
      const lbl = getStatusLabelForCategory(obj.status, obj.category || activeItem.category);
      return `✓ ${lbl || obj.status}${obj.fav ? ' ❤' : ''} ▾`;
    };
    paintNotes(curMatch);
    renderFullPageListChips(curMatch);
    syncFullPageProgress(curMatch);
    const stB = el('button', 'btn qa-trigger', fmtFullPageStatusBtn(curMatch));
    stB.type = 'button';
    stB.onclick = e => {
      e.stopPropagation();
      openQuickAddStatusMenu(stB, curMatch || activeItem, updated => {
        if (!stB.isConnected) return;
        curMatch = updated || null;
        const edit = actRow.querySelector('#tpEditRating');
        if (edit) edit.style.display = curMatch ? '' : 'none';
        const manualEdit = actRow.querySelector('#tpEditManual');
        if (manualEdit) manualEdit.style.display = isManualItemEditable(curMatch) ? '' : 'none';
        const restore = actRow.querySelector('#tpRestoreManual');
        if (restore) restore.hidden = !curMatch || !KirokuEngine.hasManualOrigin(curMatch) || isManualItemEditable(curMatch);
        stB.textContent = fmtFullPageStatusBtn(updated);
        const nextLbl = updated ? getStatusLabelForCategory(updated.status, updated.category || activeItem.category) : 'В каталоге';
        stPill.textContent = nextLbl;
        stPill.dataset.s = updated ? updated.status : 'В планах';
        if (addedSpecBox && updated) {
          const lblSpan = addedSpecBox.querySelector('span');
          if (lblSpan) lblSpan.textContent = `Добавлено в «${nextLbl}»`;
        }
        paintNotes(updated);
        renderFullPageListChips(updated);
        syncFullPageProgress(updated);
        showVideoLinks(updated);
        syncFullPageRatingSpecs(updated || activeItem, latestMediaMeta);
      });
    };
    actRow.append(stB);

    if (curMatch && !isManualFp) {
      const isUnlinked = !hasExternalCatalogId(curMatch);
      const bindB = el('button', isUnlinked ? 'btn' : 'btn btn-s', isUnlinked ? '🔗 Привязать к базе' : '🔄 Перепривязать');
      bindB.type = 'button';
      bindB.id = 'tpBindToBaseBtn';
      bindB.title = isUnlinked
        ? 'Найти официальный тайтл в базе и подгрузить постер и описание'
        : 'Выбрать другой тайтл из базы, если подтянулись неверные обложка или описание';
      bindB.onclick = () => {
        openSingleItemMatchPickerModal(curMatch, null, bindRes => {
          const nextTarget = bindRes && bindRes.targetItem ? bindRes.targetItem : items.find(x => String(x.id) === String(curMatch.id));
          if (nextTarget) openFullTitlePage(nextTarget, true);
        });
      };
      actRow.append(bindB);
    }
    if (!window._readOnlyMode) {
      if (isManualItemEditable(curMatch)) {
        const manualEdit = el('button', 'btn btn-s', '✎ Редактировать карточку');
        manualEdit.id = 'tpEditManual';
        manualEdit.type = 'button';
        manualEdit.onclick = () => {
          const live = items.find(it => it.id === curMatch?.id);
          if (!isManualItemEditable(live)) return;
          openAdd(live);
          $('addModal').querySelector('.mc').scrollTop = 0;
        };
        actRow.append(manualEdit);
      } else if (curMatch && isManualFp) {
        const restore = el('button', 'btn btn-s', 'Вернуть в «' + getManualFolderName() + '»');
        restore.id = 'tpRestoreManual';
        restore.type = 'button';
        restore.onclick = () => restoreManualTitle(curMatch, restore);
        actRow.append(restore);
      }
      const edit = el('button', 'btn btn-s', '★ Моя оценка');
      edit.id = 'tpEditRating';
      edit.title = KirokuEngine.formatTitleRatingLine(curMatch) || 'Поставить оценку';
      edit.type = 'button';
      edit.style.display = curMatch ? '' : 'none';
      edit.onclick = () => {
        if (!curMatch) return;
        openAdd(curMatch, true);
        $('inputRating')?.scrollIntoView({ block: 'center' });
      };
      actRow.append(edit);
    }
  }
  if (opts.random) {
    const more = el('button', 'btn btn-s', '🎲 Ещё');
    more.type = 'button';
    more.onclick = () => cgRandom();
    actRow.append(more);
  }
  const simBtnFp = el('button', 'btn btn-s', '🔗 Похожие');
  simBtnFp.type = 'button';
  fullPageSimBox.dataset.simLoaded = '0';
  fullPageSimBox.style.display = 'none';
  const openOrToggleSimilarFp = async (forceOpen = false) => {
    if (fullPageSimBox.dataset.simLoaded === '1') {
      const nextOpen = forceOpen ? true : (wrap.dataset.simOpen !== '1');
      wrap.dataset.simOpen = nextOpen ? '1' : '0';
      fullPageSimBox.style.display = nextOpen ? 'flex' : 'none';
      simBtnFp.textContent = nextOpen ? '🔗 Похожие ▴' : '🔗 Похожие ▾';
      return;
    }
    simBtnFp.disabled = true;
    simBtnFp.textContent = '⏳ Ищу похожие…';
    fullPageSimBox.style.display = 'flex';
    wrap.dataset.simOpen = '1';
    await loadSimilarTitlesIntoBox(activeItem, fullPageSimBox);
    simBtnFp.disabled = false;
    fullPageSimBox.dataset.simLoaded = '1';
    wrap.dataset.simOpen = '1';
    fullPageSimBox.style.display = 'flex';
    simBtnFp.textContent = '🔗 Похожие ▴';
  };
  simBtnFp.onclick = () => { openOrToggleSimilarFp(false); };
  if (!isManualFp) actRow.append(simBtnFp);

  heroInfo.append(badgesRow, titleH1, subNames, headlineMeta);
  fullPageSimBox.classList.add('tp-similar');
  hero.append(heroArtBg, posterImg, heroInfo, actRow, tpProgressBox, fullPageSimBox);

  const pageRenderTok = (window._fullPageRenderTok = (window._fullPageRenderTok || 0) + 1);
  const dKeyFp = 'd_' + getRuCacheKey(activeItem);
  const dKeyOrig = itemObj !== activeItem ? ('d_' + getRuCacheKey(itemObj)) : dKeyFp;
  const cachedDescFp = RUC[dKeyFp] || RUC[dKeyOrig] || '';
  const initialDesc = isManualFp ? (activeItem.description ?? activeItem.desc ?? '')
    : KirokuEngine.resolveBestTitleDescription(activeItem, itemObj, cachedDescFp);
  if (!isManualFp && inCol && initialDesc && !inCol.description) {
    inCol.description = initialDesc;
    saveLocalItems();
  }

  const descSec = el('div', 'tp-desc-sec');
  const descHdr = el('h3', null, 'Описание и синопсис'); descHdr.style.margin = '22px 0 8px';
  const descBody = el('div', 'tp-desc-body');
  descBody.style.cssText = 'background:rgba(0,0,0,.25);padding:14px;border-radius:var(--radius-md);line-height:1.6;white-space:pre-wrap';
  if (initialDesc) {
    descBody.textContent = initialDesc;
  } else if (isManualFp) {
    descBody.textContent = 'Описание отсутствует.';
  } else {
    const skLines = el('div', 'tp-sk-lines');
    skLines.setAttribute('aria-hidden', 'true');
    skLines.append(el('div', 'sk-line w96'), el('div', 'sk-line w90'), el('div', 'sk-line w65'));
    descBody.append(skLines);
  }
  let descUserExpanded = Boolean(restoreUi?.descExpanded);
  const descToggleBtn = el('button', 'tp-desc-toggle-btn');
  descToggleBtn.type = 'button';
  descBody.id = 'title-description';
  descToggleBtn.setAttribute('aria-controls', descBody.id);
  const syncDescCollapsible = () => {
    const line = parseFloat(getComputedStyle(descBody).lineHeight);
    const collapsible = descBody.scrollHeight > 5 * line + 1;
    const expanded = collapsible && descUserExpanded;
    descSec.dataset.collapsible = collapsible ? '1' : '0';
    descSec.dataset.expanded = expanded ? '1' : '0';
    descToggleBtn.hidden = !collapsible;
    descToggleBtn.setAttribute('aria-expanded', String(expanded));
    descToggleBtn.textContent = expanded ? 'Свернуть ▴' : 'Читать полностью ▾';
  };
  descToggleBtn.onclick = () => {
    descUserExpanded = !descUserExpanded;
    syncDescCollapsible();
  };
  const overview = el('div', 'tp-overview');
  const story = el('div', 'tp-story');
  const facts = el('section', 'tp-facts');
  const sources = el('div', 'chips');
  const sourceUrl = isManualFp ? '' : KirokuEngine.buildExternalSourceUrlForCandidate(activeItem);
  const wikiUrl = 'https://ru.wikipedia.org/w/index.php?search=' + encodeURIComponent(activeItem.title);
  for (const [label, href] of [['Источник', sourceUrl], ['В Википедии', wikiUrl]]) {
    if (!href) continue;
    const link = el('a', 'chip', label);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    sources.append(link);
  }
  story.append(descHdr, descBody, descToggleBtn, tagsBox, fullPageListsBox, sources, notes);
  facts.append(el('h3', null, 'О произведении'), specsGrid);
  overview.append(story, facts);
  descSec.append(overview);

  const mediaPanel = el('div', 'tp-tab-panel tp-media-panel');
  const mediaRowSec = el('div', 'dash'); mediaRowSec.style.marginTop = '18px';
  const trailerBox = el('div', 'pb'); trailerBox.style.display = 'none';
  const themesBox = el('div', 'pb'); themesBox.style.display = 'none';
  mediaRowSec.append(trailerBox, themesBox);
  const mediaEmptyHint = el('div', 'tp-mob-empty', 'Встроенный трейлер и опенинги не найдены. Вы можете открыть поиск трейлера на YouTube кнопкой выше.');
  mediaEmptyHint.style.display = 'none';
  mediaPanel.append(mediaRowSec, mediaEmptyHint);

  const charsPanel = el('div', 'tp-tab-panel tp-chars-panel');
  const charsSec = el('div', 'jutsu-chars-sec'); charsSec.style.marginTop = '18px'; charsSec.style.display = 'none';
  const charsEmptyHint = el('div', 'tp-mob-empty', 'Список персонажей для этого тайтла пока недоступен.');
  charsEmptyHint.style.display = 'none';
  charsPanel.append(charsSec, charsEmptyHint);

  const franchisePanel = el('div', 'tp-tab-panel tp-franchise-panel');
  const franchiseSec = el('div'); franchiseSec.style.marginTop = '20px'; franchiseSec.style.display = isManualFp ? 'none' : 'block';
  const franchiseHdrRow = el('div', 'tp-fr-hdr-row');
  const franchiseHdr = el('h3', null, '🌳 Франшиза и порядок просмотра');
  const franchiseTabsBar = el('div', 'tp-fr-tabs');
  franchiseTabsBar.setAttribute('role', 'tablist');
  franchiseTabsBar.setAttribute('aria-label', 'Разделение франшизы на аниме и мангу');
  franchiseTabsBar.style.display = 'none';
  franchiseHdrRow.append(franchiseHdr, franchiseTabsBar);
  const franchiseBody = el('div', 'tp-fr-body');
  const relGrid = el('div', 'tp-rel-grid');
  if (!isManualFp) {
    for (let i = 0; i < 3; i++) {
      const skRel = el('div', 'tp-rel-card tp-sk-rel');
      skRel.setAttribute('aria-hidden', 'true');
      const skInf = el('div', 'tp-sk-rel-info');
      skInf.append(el('div', 'sk-line h-sm w40'), el('div', 'sk-line w85'), el('div', 'sk-line h-sm w65'));
      skRel.append(el('div', 'tp-sk-rel-img sk-box'), skInf);
      relGrid.append(skRel);
    }
  }
  franchiseBody.append(relGrid);
  franchiseSec.append(franchiseHdrRow, franchiseBody);
  const franchiseEmptyHint = el('div', 'tp-mob-empty', 'Связанных сезонов, сиквелов или адаптаций не найдено.');
  franchiseEmptyHint.style.display = 'none';
  franchisePanel.append(franchiseSec, franchiseEmptyHint);

  const mobTabsBar = el('div', 'tp-mob-tabs');
  mobTabsBar.setAttribute('role', 'tablist');
  mobTabsBar.setAttribute('aria-label', 'Разделы тайтла');
  const mobTabDefs = [
    ['chars', 'Персонажи'],
    ['franchise', 'Франшиза'],
    ['media', 'Медиа']
  ];
  const panels = { chars: charsPanel, franchise: franchisePanel, media: mediaPanel };
  const mobTabBtns = {};
  const activateTab = key => {
    wrap.dataset.mobTab = key;
    for (const [id, tab] of Object.entries(mobTabBtns)) {
      const selected = id === key;
      tab.classList.toggle('on', selected);
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panels[id].hidden = !selected;
    }
  };
  mobTabDefs.forEach(([key, label], index) => {
    const b = el('button', 'tp-mob-tab', label);
    b.type = 'button';
    b.dataset.tab = key;
    b.id = 'title-tab-' + key;
    b.setAttribute('role', 'tab');
    const panel = panels[key];
    panel.id = 'title-panel-' + key;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', b.id);
    b.setAttribute('aria-controls', panel.id);
    b.onclick = () => activateTab(key);
    b.onkeydown = e => {
      const step = { ArrowRight:1, ArrowLeft:-1, ArrowDown:1, ArrowUp:-1 }[e.key];
      if (!step && e.key !== 'Home' && e.key !== 'End') return;
      e.preventDefault();
      const last = mobTabDefs.length - 1;
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? last : (index + step + last + 1) % (last + 1);
      const target = mobTabDefs[next][0];
      activateTab(target);
      mobTabBtns[target].focus();
    };
    mobTabBtns[key] = b;
    mobTabsBar.append(b);
  });
  const savedTab = restoreUi?.mobTab;
  activateTab(mobTabDefs.some(([id]) => id === savedTab) ? savedTab : 'chars');

  wrap.append(hero, descSec, mobTabsBar, charsPanel, franchisePanel, mediaPanel);
  page.append(backWrap, wrap);
  syncDescCollapsible();
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(syncDescCollapsible).observe(descBody);
  }
  if (!isManualFp && restoreUi?.simExpanded) {
    openOrToggleSimilarFp(true);
  }
  if (restoreUi && Number(restoreUi.scrollY) > 0) {
    requestAnimationFrame(() => {
      if (window._fullPageRenderTok === pageRenderTok && page.style.display === 'block') {
        window.scrollTo(0, Number(restoreUi.scrollY) || 0);
      }
    });
  }

  // Запускаем подгрузку описания и персонажей параллельно (не блокируя синопсис ожиданием API персонажей/сэйю)
  const cleanRawDesc = raw => ruClean(String(raw || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).trim();
  const applyDescTextToPage = text => {
    if (window._fullPageRenderTok !== pageRenderTok) return;
    if (text) {
      descBody.textContent = text;
      syncDescCollapsible();
      if (hasRu(text)) RUC[dKeyFp] = text;
      if (inCol && inCol.description !== text) {
        inCol.description = text;
        saveLocalItems();
        updateSingleItemCardInDOM(inCol.id);
      }
      if (itemObj && !itemObj.desc) itemObj.desc = text;
    } else {
      descBody.textContent = 'Описание отсутствует.';
      syncDescCollapsible();
    }
  };

  let bestDescResolved = initialDesc;
  const earlyDescPromise = (async () => {
    if (isManualFp || window._fullPageRenderTok !== pageRenderTok) return;
    if (!bestDescResolved || !hasRu(bestDescResolved)) {
      try {
        const probe = { ...activeItem, desc: bestDescResolved || '' };
        if (activeItem.tmdb && typeof tmdbInfo === 'function' && !bestDescResolved) {
          const info = await tmdbInfo(probe);
          if (info?.desc || info?.description) probe.desc = cleanRawDesc(info.desc || info.description);
        } else if (activeItem.mal || activeItem.aniId || SHK[activeItem.category]) {
          await ruFull(probe);
        }
        const fetched = cleanRawDesc(probe.desc || probe.description || '');
        if (fetched && (!bestDescResolved || (hasRu(fetched) && !hasRu(bestDescResolved)))) {
          bestDescResolved = fetched;
          applyDescTextToPage(bestDescResolved);
        }
      } catch (e) {}
    }
    if (bestDescResolved && !hasRu(bestDescResolved)) {
      try {
        const tr = await ruTranslate(bestDescResolved);
        if (tr && hasRu(tr)) {
          bestDescResolved = tr;
          applyDescTextToPage(bestDescResolved);
        }
      } catch (e) {}
    }
  })();

  // При известном MAL ID список опенингов и эндингов не зависит от загрузки ролей.
  let themesRequested = false;
  // Ручные карточки не обогащаем даже по сохранившимся старым номерам.
  loadAnimeThemes(activeItem.mal);
  const cachedData = isManualFp ? null : await CharacterSeiyuuManager.render(charsSec, activeItem, {
    onMalId: loadAnimeThemes,
    onCount(count) {
      charsPanel.dataset.hasContent = '1';
      mobTabBtns.chars.textContent = `Персонажи (${count})`;
    },
    initialExpanded: Boolean(restoreUi && restoreUi.charsExpanded),
    forceRetry: Boolean(opts && opts.forceRetry)
  });
  if (window._fullPageRenderTok !== pageRenderTok) return;
  const mediaMeta = cachedData?.mediaMeta;
  if (!cachedData?.items?.length) charsPanel.dataset.hasContent = '0';

  // После завершения ранней подгрузки и получения mediaMeta применяем лучшее описание (или убираем заглушку)
  (async () => {
    await earlyDescPromise;
    if (isManualFp || window._fullPageRenderTok !== pageRenderTok) return;
    const metaDesc = cleanRawDesc(mediaMeta?.description || '');
    if (!bestDescResolved && metaDesc) bestDescResolved = metaDesc;
    else if (bestDescResolved && !hasRu(bestDescResolved) && metaDesc && hasRu(metaDesc)) bestDescResolved = metaDesc;
    if (bestDescResolved && !hasRu(bestDescResolved)) {
      try {
        const tr = await ruTranslate(bestDescResolved);
        if (tr && hasRu(tr)) bestDescResolved = tr;
      } catch (e) {}
    }
    applyDescTextToPage(bestDescResolved);
  })();

  if (releaseSpecBox && mediaMeta) {
    const bEl = releaseSpecBox.querySelector('b');
    if (bEl) bEl.textContent = formatReleasePeriodText(activeItem, mediaMeta);
  }
  if (releaseStatusSpecBox && mediaMeta) {
    const bEl = releaseStatusSpecBox.querySelector('b');
    if (bEl) bEl.textContent = formatReleaseStatusLabel(activeItem, mediaMeta);
  }
  {
    const foundAuthor = String(mediaMeta?.author || cachedData?.author || '').trim();
    const foundStudio = String(mediaMeta?.studio || cachedData?.studio || '').trim();
    let metaPatchedLocal = false;
    if (foundAuthor && !activeItem.author) {
      activeItem.author = foundAuthor;
      if (inCol && !inCol.author) { inCol.author = foundAuthor; metaPatchedLocal = true; }
      fillClickableSpecBox(authorSpecBox, 'Автор / Режиссёр', foundAuthor, 'author');
    }
    if (foundStudio && !activeItem.studio) {
      activeItem.studio = foundStudio;
      if (inCol && !inCol.studio) { inCol.studio = foundStudio; metaPatchedLocal = true; }
      fillClickableSpecBox(studioSpecBox, 'Студия / Издатель', foundStudio, 'studio');
    }
    const foundDur = num(mediaMeta?.duration);
    const foundEps = num(mediaMeta?.episodes || mediaMeta?.chapters);
    const foundVols = num(mediaMeta?.volumes);
    const foundSeasons = num(mediaMeta?.seasons);
    const foundSeasonsMeta = Array.isArray(mediaMeta?.seasonsMeta) && mediaMeta.seasonsMeta.length ? mediaMeta.seasonsMeta : null;

    if (mediaMeta && (String(activeItem.tmdb || '').startsWith('tv/') || mediaMeta.mediaType === 'tv') && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.reconcileTvSeriesItemMetadata === 'function') {
      const recActive = KirokuEngine.reconcileTvSeriesItemMetadata(activeItem, mediaMeta, { mutate: true });
      if (inCol && inCol !== activeItem) {
        const recCol = KirokuEngine.reconcileTvSeriesItemMetadata(inCol, mediaMeta, { mutate: true });
        if (recCol.changed) metaPatchedLocal = true;
      } else if (inCol && recActive.changed) {
        metaPatchedLocal = true;
      }
      if (recActive.changed || metaPatchedLocal) {
        fix(inCol || activeItem);
        if (catBadgeEl) catBadgeEl.textContent = catLabel(inCol || activeItem);
        if (ongBadgeEl) ongBadgeEl.style.display = (inCol || activeItem).ongoing ? '' : 'none';
        if (formatSpecBox) {
          const bEl = formatSpecBox.querySelector('b');
          if (bEl) bEl.textContent = displayFormatLabel(inCol || activeItem);
        }
        if (releaseSpecBox) {
          const bEl = releaseSpecBox.querySelector('b');
          if (bEl) bEl.textContent = formatReleasePeriodText(inCol || activeItem, mediaMeta);
        }
        if (releaseStatusSpecBox) {
          const bEl = releaseStatusSpecBox.querySelector('b');
          if (bEl) bEl.textContent = formatReleaseStatusLabel(inCol || activeItem, mediaMeta);
        }
      }
    } else {
      const shouldReplaceDurActive = foundDur > 0 && ((typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.shouldReplaceItemDurationWithCatalog === 'function')
        ? KirokuEngine.shouldReplaceItemDurationWithCatalog(activeItem, foundDur)
        : !num(activeItem.dur));
      if (shouldReplaceDurActive) {
        activeItem.dur = foundDur;
      }
      if (inCol && foundDur > 0) {
        const shouldReplaceDurCol = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.shouldReplaceItemDurationWithCatalog === 'function')
          ? KirokuEngine.shouldReplaceItemDurationWithCatalog(inCol, foundDur)
          : !num(inCol.dur);
        if (shouldReplaceDurCol) {
          inCol.dur = foundDur;
          metaPatchedLocal = true;
        }
      }
      if (foundEps > 0 && !num(activeItem.eps)) {
        activeItem.eps = foundEps;
        if (inCol && !num(inCol.eps)) { inCol.eps = foundEps; metaPatchedLocal = true; }
      }
      if (foundSeasons > 0 && !num(activeItem.seasons)) {
        activeItem.seasons = foundSeasons;
        if (inCol && !num(inCol.seasons)) { inCol.seasons = foundSeasons; metaPatchedLocal = true; }
      }
      if (foundSeasonsMeta && (!Array.isArray(activeItem.seasonsMeta) || !activeItem.seasonsMeta.length)) {
        activeItem.seasonsMeta = foundSeasonsMeta;
        if (inCol && (!Array.isArray(inCol.seasonsMeta) || !inCol.seasonsMeta.length)) {
          inCol.seasonsMeta = foundSeasonsMeta;
          metaPatchedLocal = true;
        }
      }
    }
    if (foundVols > 0 && !activeItem.volsCleared && !num(activeItem.vols)) {
      activeItem.vols = foundVols;
      if (inCol) metaPatchedLocal = true;
    }
    latestMediaMeta = mediaMeta || null;
    if (mediaMeta) {
      if (Number(mediaMeta.id) > 0 && !Number(activeItem.aniId) && activeItem.category !== 'Фильм' && activeItem.category !== 'Сериал') {
        activeItem.aniId = Number(mediaMeta.id);
      }
      if (Number(mediaMeta.idMal) > 0 && !Number(activeItem.mal)) {
        activeItem.mal = Number(mediaMeta.idMal);
      }
      if (mediaMeta.imdbId && !activeItem.imdbId) {
        activeItem.imdbId = mediaMeta.imdbId;
      }
      fillFullPageIdsSpecBox(curMatch || activeItem);
    }
    const foundAired = num(mediaMeta?.episodesAired) || (num(mediaMeta?.nextAiringEpisode?.episode) > 1 ? num(mediaMeta.nextAiringEpisode.episode) - 1 : 0);
    if (foundAired > 0) {
      activeItem.airedEps = foundAired;
    }
    if (episodesSpecBox) {
      const bEl = episodesSpecBox.querySelector('b');
      if (bEl) bEl.textContent = formatFullPageEpisodes(curMatch || activeItem, latestMediaMeta);
    }
    if (volumeSpecBox) {
      const bEl = volumeSpecBox.querySelector('b');
      const tgt = curMatch || activeItem;
      if (bEl) bEl.textContent = formatFullPageEpisodes(tgt, latestMediaMeta);
    }
    metaFetchFinished = true;
    if (latestMediaMeta?.title) {
      const mT = latestMediaMeta.title;
      const mRomaji = String(mT.romaji || '').trim();
      const mEn = String(mT.english || '').trim();
      const mNative = String(mT.native || '').trim();
      const mRu = String(mT.russian || '').trim();
      if (mRomaji && !activeItem.romaji) {
        activeItem.romaji = mRomaji;
        if (inCol && !inCol.romaji) { inCol.romaji = mRomaji; metaPatchedLocal = true; }
      }
      if (mEn && !activeItem.titleEn && !activeItem.en) {
        activeItem.titleEn = mEn;
        if (inCol && !inCol.titleEn) { inCol.titleEn = mEn; metaPatchedLocal = true; }
      }
      if (mNative && !activeItem.titleOrig && !activeItem.orig) {
        activeItem.titleOrig = mNative;
        if (inCol && !inCol.titleOrig) { inCol.titleOrig = mNative; metaPatchedLocal = true; }
      }
      if (mRu && !activeItem.titleRu) {
        activeItem.titleRu = mRu;
      }
      if (typeof renderCollapsibleAltTitlesUI === 'function') {
        renderCollapsibleAltTitlesUI(titleH1, subNames, curMatch || activeItem, latestMediaMeta, { preserveExpanded: true });
      }
    }
    syncFullPageDuration(curMatch || activeItem);
    syncFullPageRatingSpecs(curMatch || activeItem, latestMediaMeta);
    if (sourceSpecBox) {
      const foundSrc = mediaMeta?.source && typeof SRC !== 'undefined' ? (SRC[mediaMeta.source] || '') : '';
      const foundCountries = String(mediaMeta?.countries || '').trim();
      if (isKinoCategory && !activeItem.source && foundCountries) {
        activeItem.countries = foundCountries;
        const lblEl = sourceSpecBox.querySelector('span');
        const bEl = sourceSpecBox.querySelector('b');
        if (lblEl) lblEl.textContent = 'Страна';
        if (bEl) bEl.textContent = foundCountries;
      } else if (foundSrc && !activeItem.source) {
        activeItem.source = foundSrc;
        if (inCol && !inCol.source) { inCol.source = foundSrc; metaPatchedLocal = true; }
        const bEl = sourceSpecBox.querySelector('b');
        if (bEl) bEl.textContent = foundSrc;
      }
    }
    // Обновление тегов и исправление ошибочного одиночного тега «Яой» у манги по данным AniList/TMDB
    const freshMetaTags = [];
    if (Array.isArray(mediaMeta?.tmdbTags) && mediaMeta.tmdbTags.length) {
      freshMetaTags.push(...mediaMeta.tmdbTags);
    } else if (Array.isArray(mediaMeta?.genres) || Array.isArray(mediaMeta?.tags)) {
      (mediaMeta.genres || []).forEach(g => freshMetaTags.push((typeof RU !== 'undefined' && RU[g]) || g));
      const cleanMetaTags = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.filterAniListTags === 'function')
        ? KirokuEngine.filterAniListTags(mediaMeta.tags, 8)
        : (mediaMeta.tags || []).filter(t => !t.isMediaSpoiler && t.rank >= 65).slice(0, 8);
      const metaYuriSubtype = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.classifyAniListYuriSubtype === 'function')
        ? KirokuEngine.classifyAniListYuriSubtype(mediaMeta)
        : null;
      cleanMetaTags.forEach(t => {
        const low = String(t.name || '').trim().toLowerCase();
        const tagKey = (metaYuriSubtype && (low === 'yuri' || low === "girls' love" || low === 'girls love' || low === 'shoujo ai'))
          ? metaYuriSubtype
          : t.name;
        freshMetaTags.push(typeof ruTag === 'function' ? ruTag(tagKey) : tagKey);
      });
    }
    const cleanFreshTags = [...new Set(freshMetaTags.filter(Boolean))];
    const curTagList = Array.isArray(activeItem.tags) ? activeItem.tags : [];
    const hasSuspiciousSingleYaoi = (activeItem.category === 'Манга' || activeItem.category === 'Ранобэ')
      && curTagList.length === 1 && String(curTagList[0] || '').trim().toLowerCase() === 'яой';
    if (cleanFreshTags.length && (!curTagList.length || hasSuspiciousSingleYaoi || activeItem._shikiSuspiciousYaoiOnly)) {
      activeItem.tags = cleanFreshTags;
      activeItem._shikiSuspiciousYaoiOnly = false;
      if (inCol && (!Array.isArray(inCol.tags) || !inCol.tags.length || hasSuspiciousSingleYaoi)) {
        inCol.tags = cleanFreshTags;
        metaPatchedLocal = true;
      }
      renderFullPageTagChips(cleanFreshTags);
    }
    if (!tpProgressBox.querySelector('.ep-inline-input')) syncFullPageProgress(curMatch);
    if (metaPatchedLocal) {
      saveLocalItems();
      if (inCol && typeof cloudSave === 'function') cloudSave(inCol);
      if (inCol) updateSingleItemCardInDOM(inCol.id);
    }
  }
  if (mediaMeta?.castNames && !activeItem.cast) {
    activeItem.cast = mediaMeta.castNames;
    addSpec('В главных ролях', mediaMeta.castNames, 'cast');
  }
  if (mediaMeta?.imdbId && !activeItem.imdbId) activeItem.imdbId = mediaMeta.imdbId;

  // Вывод дня недели и даты выхода серий для онгоингов на полной странице тайтла
  const isOngoingNow = Boolean(activeItem.ongoing || mediaMeta?.status === 'RELEASING' || mediaMeta?.isOngoingTmdb);
  if (isOngoingNow) {
    const WEEKDAYS_ACC = ['воскресеньям', 'понедельникам', 'вторникам', 'средам', 'четвергам', 'пятницам', 'субботам'];
    const WEEKDAYS_NOM = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
    let scheduleText = '';
    if (mediaMeta?.nextAiringEpisode?.airingAt) {
      const airDate = new Date(mediaMeta.nextAiringEpisode.airingAt * 1000);
      const dayIdx = airDate.getDay();
      const dateStr = airDate.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
      const timeStr = airDate.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
      const epNum = mediaMeta.nextAiringEpisode.episode;
      scheduleText = `По ${WEEKDAYS_ACC[dayIdx]} (${WEEKDAYS_NOM[dayIdx]}) · ${epNum ? epNum + ' серия — ' : ''}${dateStr} в ${timeStr}`;
    } else if (mediaMeta?.nextEpAirDate) {
      const airDate = new Date(mediaMeta.nextEpAirDate + 'T12:00:00');
      if (!isNaN(airDate.getTime())) {
        const dayIdx = airDate.getDay();
        const dateStr = airDate.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
        scheduleText = `По ${WEEKDAYS_ACC[dayIdx]} (${WEEKDAYS_NOM[dayIdx]})${mediaMeta.nextEpNum ? ` · ${mediaMeta.nextEpNum} серия — ${dateStr}` : ''}`;
      }
    } else if (mediaMeta?.startDate?.year && mediaMeta?.startDate?.month && mediaMeta?.startDate?.day) {
      const stDate = new Date(mediaMeta.startDate.year, mediaMeta.startDate.month - 1, mediaMeta.startDate.day, 12, 0, 0);
      if (!isNaN(stDate.getTime())) {
        const dayIdx = stDate.getDay();
        scheduleText = `По ${WEEKDAYS_ACC[dayIdx]} (${WEEKDAYS_NOM[dayIdx]})`;
      }
    }
    if (scheduleText) {
      const schBox = el('div', 'tp-spec-box');
      schBox.dataset.spec = 'schedule';
      const schLbl = el('span');
      const deskIc = el('span', 'tp-desktop-ic', '📅 ');
      deskIc.style.display = 'inline';
      schLbl.append(deskIc, document.createTextNode('Расписание выхода (Онгоинг)'));
      schBox.append(schLbl, el('b', null, scheduleText));
      specsGrid.append(schBox);
    }
  }

  // Устанавливаем на правую часть шапки портрет главного героя или широкоформатный баннер (как на Jut-su, Скриншот 5)
  const mainCharImg = (cachedData?.items || []).find(c => c.role === 'MAIN' && c.img && c.img !== FALL)?.img || (cachedData?.items || [])[0]?.img || '';
  const bestArtUrl = safePosterUrl(isManualFp ? activeItem.poster : mediaMeta?.bannerImage || activeItem.banner || mainCharImg || activeItem.poster);
  if (bestArtUrl && bestArtUrl !== FALL) {
    heroArtBg.style.backgroundImage = `url("${bestArtUrl.replace(/["\\()\r\n]/g, '')}")`;
  }

  // Отрисовка Трейлера YouTube + кнопки открытия (Б2)
  const ytId = cleanYoutubeId(activeItem.trailerId) || cleanYoutubeId(mediaMeta?.trailer?.site === 'youtube' ? mediaMeta.trailer.id : '');
  if (ytId) {
    if (!activeItem.trailerId) activeItem.trailerId = ytId;
    trailerBox.style.display = 'block';
    mediaPanel.dataset.hasContent = '1';
    const th = el('div', 'row'); th.style.justifyContent = 'space-between'; th.style.marginBottom = '10px';
    th.append(el('h4', null, '🎬 Официальный трейлер'));
    const extYt = el('a', 'btn btn-s', 'Открыть на YouTube ↗');
    extYt.href = 'https://www.youtube.com/watch?v=' + encodeURIComponent(ytId);
    extYt.target = '_blank'; extYt.rel = 'noopener'; extYt.style.fontSize = '12px'; extYt.style.padding = '6px 10px';
    th.append(extYt);
    // Ленивый фасад YouTube (B1): не вешает загрузку страницы без VPN и не тратит сокеты до клика пользователя
    const facade = el('div', 'yt-facade');
    if (bestArtUrl && bestArtUrl !== FALL) {
      facade.style.backgroundImage = `url("${bestArtUrl.replace(/["\\()\r\n]/g, '')}")`;
    }
    const playBtn = el('button', 'btn yt-facade-btn', '▶ Загрузить плеер YouTube');
    playBtn.type = 'button';
    const note = el('div', 'yt-facade-note', 'Плеер загружается только по нажатию (если YouTube недоступен без VPN — открой ссылку выше)');
    playBtn.onclick = () => {
      const ifr = el('iframe');
      ifr.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(ytId) + '?autoplay=1';
      ifr.style.cssText = 'width:100%;aspect-ratio:16/9;border:0;border-radius:var(--radius-md);background:#000';
      ifr.allow = 'autoplay; fullscreen; picture-in-picture';
      ifr.allowFullscreen = true;
      facade.replaceWith(ifr);
    };
    facade.append(playBtn, note);
    trailerBox.append(th, facade);
  } else {
    mediaPanel.dataset.hasContent = mediaPanel.dataset.hasContent || '0';
    const ytSuffix = ['Аниме', 'Манга', 'Ранобэ'].includes(activeItem.category) ? ' anime trailer' : ' официальный трейлер';
    const searchYt = el('a', 'btn btn-s', '🎬 Найти трейлер на YouTube ↗');
    searchYt.href = 'https://www.youtube.com/results?search_query=' + encodeURIComponent((activeItem.titleEn || activeItem.title) + ytSuffix);
    searchYt.target = '_blank'; searchYt.rel = 'noopener';
    mediaPanel.prepend(searchYt);
  }

  // Загрузка Опенингов и Эндингов через открытый API AnimeThemes (Б3) с прокси-фоллбэком
  loadAnimeThemes(activeItem.mal || mediaMeta?.idMal);
  function loadAnimeThemes(malId) {
    if (isManualFp || themesRequested || activeItem.category !== 'Аниме' || !(Number(malId) > 0)) return;
    if (window._fullPageRenderTok !== pageRenderTok) return;
    themesRequested = true;
    const atUrl = `https://api.animethemes.moe/anime?filter[has]=resources&filter[site]=MyAnimeList&filter[external_id]=${encodeURIComponent(malId)}&include=animethemes.animethemeentries.videos.audio,animethemes.song.artists`;
    const fetchAnimeThemes = async () => {
      const cb = window._hostCircuitBreaker;
      if (!cb || cb.canTry('api.animethemes.moe')) {
        try {
          const d = await ruJson(atUrl, 3800);
          if (cb) cb.recordSuccess('api.animethemes.moe');
          return d;
        } catch (e) {
          if (cb) cb.recordFailure('api.animethemes.moe', { immediate: true, cooldownMs: 5 * 60 * 1000 });
        }
      }
      return fetchPublicJson('themes', atUrl, 4500, data => Array.isArray(data?.anime));
    };
    fetchAnimeThemes()
      .then(j => {
        if (window._fullPageRenderTok !== pageRenderTok) return;
        const themes = j?.anime?.[0]?.animethemes || [];
        if (!themes.length) return;
        themesBox.style.display = 'block';
        mediaPanel.dataset.hasContent = '1';
        themesBox.replaceChildren(el('h4', null, `🎵 Опенинги и Эндинги (${themes.length})`));
        const listWrap = el('div'); listWrap.style.cssText = 'display:flex;flex-direction:column;gap:8px;max-height:280px;overflow-y:auto';
        const playerBox = el('div'); playerBox.style.marginTop = '10px';
        themes.forEach(th => {
          const slug = th.slug || th.type || 'OP';
          const songTitle = th.song?.title || 'Без названия';
          const artist = (th.song?.artists || []).map(a => a.name).join(', ');
          const vid = th.animethemeentries?.[0]?.videos?.[0];
          const audioUrl = vid?.audio?.link || vid?.link || '';
          const row = el('div', 'row'); row.style.cssText = 'justify-content:space-between;padding:7px 10px;border-radius:var(--radius-sm);background:rgba(255,255,255,.04);border:1px solid var(--bd)';
          const inf = el('div');
          inf.append(el('b', null, `${slug} — ${songTitle}`), el('div', 'meta', artist || 'Оригинальный саундтрек'));
          row.append(inf);
          if (audioUrl) {
            const playB = el('button', 'btn btn-s', '▶ Слушать'); playB.type = 'button'; playB.style.padding = '5px 10px'; playB.style.fontSize = '12px';
            playB.onclick = () => {
              playerBox.replaceChildren();
              if (audioUrl.endsWith('.ogg') || audioUrl.endsWith('.mp3')) {
                const aud = el('audio'); aud.controls = true; aud.autoplay = true; aud.src = audioUrl; aud.style.width = '100%';
                playerBox.append(aud);
              } else {
                const vd = el('video'); vd.controls = true; vd.autoplay = true; vd.src = audioUrl; vd.style.cssText = 'width:100%;max-height:200px;border-radius:var(--radius-sm)';
                playerBox.append(vd);
              }
            };
            row.append(playB);
          }
          listWrap.append(row);
        });
        themesBox.append(listWrap, playerBox);
      }).catch(() => {});
  }

  // Дерево просмотра франшизы с пронумерованным маршрутом, отметками «✓ В коллекции» и защитой от дублирования одинаковых частей
  const rawRelEdges = mediaMeta?.relations?.edges || [];
  const relEdges = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mergeFranchiseRelationEdges === 'function')
    ? KirokuEngine.mergeFranchiseRelationEdges(rawRelEdges, [], {
        currentAniId: Number(activeItem.aniId || mediaMeta?.id) || 0,
        currentMalId: Number(activeItem.mal || mediaMeta?.idMal) || 0,
        currentType: isReadCategory(activeItem.category) ? 'MANGA' : (activeItem.category === 'Аниме' ? 'ANIME' : ''),
        currentTitles: [activeItem.title, activeItem.titleEn, activeItem.romaji, mediaMeta?.title?.russian, mediaMeta?.title?.english, mediaMeta?.title?.romaji]
      })
    : rawRelEdges;
  franchiseBody.replaceChildren();
  franchiseTabsBar.replaceChildren();
  franchiseTabsBar.style.display = 'none';
  franchisePanel.dataset.hasContent = relEdges.length > 0 ? '1' : '0';
  if (!relEdges.length) {
    if ((cachedData?.relLoadFailed || cachedData?.loadFailed) && !isManualFp) {
      // Сервер не ответил: не прячем блок молча, а объясняем и даём повторить загрузку со сбросом блокировок
      franchisePanel.dataset.hasContent = '1';
      franchiseSec.style.display = 'block';
      franchiseHdr.textContent = '\uD83C\uDF33 Франшиза и порядок просмотра';
      const failBox = el('div', 'tp-mob-empty');
      failBox.style.display = 'block';
      failBox.append(el('div', null, 'Не удалось загрузить франшизу и персонажей: сервер аниме-базы сейчас не ответил. Нажмите кнопку ниже, чтобы повторить запрос.'));
      const retryBtn = el('button', 'btn btn-s', '\uD83D\uDD04 Повторить загрузку');
      retryBtn.type = 'button';
      retryBtn.style.marginTop = '10px';
      retryBtn.onclick = () => {
        if (typeof CharacterSeiyuuManager.clearCacheForItem === 'function') {
          CharacterSeiyuuManager.clearCacheForItem(activeItem);
        }
        if (typeof resetAniListBlockCooldown === 'function') resetAniListBlockCooldown();
        if (typeof resetShikiGraphQLBlockCooldown === 'function') resetShikiGraphQLBlockCooldown();
        if (window._hostCircuitBreaker && typeof window._hostCircuitBreaker.reset === 'function') {
          window._hostCircuitBreaker.reset('api.jikan.moe');
          window._hostCircuitBreaker.reset('shiki_proxies');
          window._hostCircuitBreaker.reset('kitsu.io');
        }
        const uiSnap = typeof captureCurrentUiStateSnapshot === 'function' ? captureCurrentUiStateSnapshot() : null;
        openFullTitlePage(itemObj, true, { instantScroll: true, restoreUi: uiSnap, forceRetry: true });
      };
      failBox.append(retryBtn);
      franchiseBody.append(failBox);
    } else {
      franchiseSec.style.display = 'none';
    }
  }
  if (relEdges.length) {
    const isTvSeasonsList = Boolean(mediaMeta?.franchiseIsTvSeasons);
    const isTmdbMoviesList = !isTvSeasonsList && relEdges.every(e => e?.node?.type === 'TMDB_MOVIE');
    franchiseSec.style.display = 'block';

    const buildTpRelCardNode = (edge, stepNum) => {
      const node = edge?.node;
      if (!node) return null;
      if (node.type === 'TMDB_SEASON') {
        const sNum = Number(node.seasonNumber) || stepNum;
        const sEps = Number(node.episodeCount) || 0;
        const activeSeasonsMeta = (curMatch && Array.isArray(curMatch.seasonsMeta) && curMatch.seasonsMeta.length)
          ? curMatch.seasonsMeta
          : (mediaMeta?.seasonsMeta || []);
        const curPos = (curMatch && activeSeasonsMeta.length && typeof KirokuEngine !== 'undefined' && KirokuEngine.watchedEpsToSeasonEp)
          ? KirokuEngine.watchedEpsToSeasonEp(num(curMatch.watchedEps), activeSeasonsMeta)
          : null;
        const isCurrentSeason = Boolean(curMatch && num(curMatch.watchedEps) > 0 && curPos && curPos.season === sNum);
        const card = el('div', 'tp-rel-card' + (isCurrentSeason ? ' in-col' : ''));
        const im = el('img');
        applyPosterImg(im, node.coverImage?.large || activeItem.poster, activeItem);
        const inf = el('div'); inf.style.minWidth = '0';
        const sTitle = node.title?.english || `Сезон ${sNum}`;
        const stepBadge = el('span', 'tp-step-num', `#${sNum}${isCurrentSeason ? ' · Сейчас здесь' : ''}`);
        const tBold = el('b', null, sTitle);
        tBold.style.cssText = 'font-size:13px;display:block;margin:2px 0';
        const metaLine = el('div', 'meta', [
          sEps ? `${sEps} эп.` : '',
          node.startDate?.year || '',
          node.averageScore ? '★ ' + (node.averageScore / 10).toFixed(1) : ''
        ].filter(Boolean).join(' · '));
        metaLine.style.margin = '0';
        if (isCurrentSeason) metaLine.style.color = '#34d399';
        inf.append(stepBadge, tBold, metaLine);
        card.append(im, inf);
        card.title = curMatch ? `Перейти к сезону ${sNum} в трекере серий` : `Сезон ${sNum} (${sEps} эп.)`;
        card.onclick = () => {
          if (curMatch) curMatch = items.find(it => it.id === curMatch.id);
          if (curMatch && activeSeasonsMeta.length && typeof KirokuEngine !== 'undefined' && KirokuEngine.seasonEpToWatchedEps) {
            if (isItemProgressLocked(curMatch)) {
              toast(`В статусе «${getStatusLabelForCategory(curMatch.status, curMatch.category)}» прогресс зафиксирован. Смените статус для выбора сезона.`);
              return;
            }
            const nextW = KirokuEngine.seasonEpToWatchedEps(sNum, 1, activeSeasonsMeta);
            const res = KirokuEngine.setWatchedEps(curMatch, nextW);
            if (res.changed) {
              curMatch.updatedAt = Date.now();
              cloudSave(curMatch);
              refresh({ itemId: curMatch.id });
            }
            syncFullPageProgress(curMatch);
            tpProgressBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
            toast(`Выбран Сезон ${sNum}, серия 1`);
          } else {
            toast('Добавьте сериал в коллекцию, чтобы отмечать прогресс по сезонам');
          }
        };
        return card;
      }

      if (node.type === 'TMDB_MOVIE') {
        const titleStr = node.title?.english || node.title?.romaji || 'Фильм';
        const matchedInCol = findInCollectionWithIndex({
          tmdb: node.tmdb, title: titleStr, orig: node.title?.romaji, category: 'Фильм', year: node.startDate?.year || ''
        }, getCatalogLookupIndex());
        const card = el('div', 'tp-rel-card' + (matchedInCol || node.isCurrent ? ' in-col' : ''));
        const im = el('img');
        applyPosterImg(im, node.coverImage?.large, { category: 'Фильм' });
        const inf = el('div'); inf.style.minWidth = '0';
        const stepBadge = el('span', 'tp-step-num', `#${stepNum} · ${node.isCurrent ? 'Текущая часть' : 'Часть серии'}`);
        const tBold = el('b', null, titleStr); tBold.style.cssText = 'font-size:13px;display:block;margin:2px 0';
        const metaLine = el('div', 'meta', [
          'Фильм',
          node.startDate?.year || '',
          node.averageScore ? '★ ' + (node.averageScore / 10).toFixed(1) : '',
          matchedInCol ? `✓ В коллекции (${getStatusLabelForCategory(matchedInCol.status, matchedInCol.category)})` : ''
        ].filter(Boolean).join(' · '));
        metaLine.style.margin = '0';
        if (matchedInCol) metaLine.style.color = '#34d399';
        inf.append(stepBadge, tBold, metaLine);
        card.append(im, inf);
        card.onclick = () => {
          if (node.isCurrent) return;
          openFullTitlePage({
            tmdb: node.tmdb,
            title: titleStr,
            en: node.title?.romaji || '',
            orig: node.title?.romaji || '',
            poster: isValidPosterUrl(node.coverImage?.large) ? node.coverImage.large : '',
            year: node.startDate?.year ? String(node.startDate.year) : '',
            ext: node.averageScore ? (node.averageScore / 10).toFixed(1) : '',
            desc: node.overview || '',
            category: 'Фильм',
            src: 'TMDB',
            url: 'https://www.themoviedb.org/' + node.tmdb,
            tags: []
          });
        };
        return card;
      }

      const titleStr = node.title?.english || node.title?.romaji || 'Произведение';
      const resolvedCat = node.type === 'ANIME' ? 'Аниме' : node.format === 'NOVEL' ? 'Ранобэ' : 'Манга';
      const relatedTitle = {
        title: titleStr, category: resolvedCat, format: node.format,
        aniId: node.id, mal: node.idMal, year: node.startDate?.year, romaji: node.title?.romaji,
        ...(node.type === 'ANIME' ? { kitsuId: node.kitsuId, orig: node.title?.native } : {})
      };
      const matchedInCol = findInCollectionWithIndex(relatedTitle, getCatalogLookupIndex());
      const card = el('div', 'tp-rel-card' + (matchedInCol ? ' in-col' : ''));
      const im = el('img');
      applyPosterImg(im, node.coverImage?.large, { mal: node.idMal, category: resolvedCat });
      const inf = el('div'); inf.style.minWidth = '0';
      const stepBadge = el('span', 'tp-step-num', `#${stepNum} · ${REL_RU[edge.relationType] || edge.relationType}`);
      const tBold = el('b', null, titleStr); tBold.style.cssText = 'font-size:13px;display:block;margin:2px 0';
      const metaLine = el('div', 'meta', [
        FORMAT_RU[node.format] || resolvedCat,
        node.startDate?.year || '',
        node.averageScore ? '★ ' + (node.averageScore / 10).toFixed(1) : '',
        matchedInCol ? `✓ В коллекции (${getStatusLabelForCategory(matchedInCol.status, matchedInCol.category)})` : ''
      ].filter(Boolean).join(' · '));
      metaLine.style.margin = '0';
      if (matchedInCol) metaLine.style.color = '#34d399';
      inf.append(stepBadge, tBold, metaLine);
      card.append(im, inf);
      card.onclick = () => {
        openFullTitlePage({
          ...relatedTitle, en: node.title?.english || node.title?.romaji || titleStr,
          poster: isValidPosterUrl(node.coverImage?.large) ? node.coverImage.large : '',
          ext: node.averageScore ? (node.averageScore / 10).toFixed(1) : '',
          src: node.id ? 'AniList' : relatedTitle.kitsuId ? 'Kitsu' : 'Shikimori', tags: []
        });
      };
      return card;
    };

    const appendEntriesToGrid = (entries, targetGrid) => {
      entries.forEach((entry, idx) => {
        const card = buildTpRelCardNode(entry.edge || entry, entry.stepNumber || (idx + 1));
        if (card) targetGrid.append(card);
      });
    };

    if (isTvSeasonsList || isTmdbMoviesList) {
      if (isTvSeasonsList) {
        franchiseHdr.textContent = '📺 Сезоны и порядок просмотра';
        if (mobTabBtns.franchise) mobTabBtns.franchise.textContent = `Сезоны (${relEdges.length})`;
      } else {
        franchiseHdr.textContent = mediaMeta?.franchiseTitle
          ? `🌳 Франшиза: ${mediaMeta.franchiseTitle}`
          : '🌳 Франшиза и порядок просмотра';
        if (mobTabBtns.franchise) mobTabBtns.franchise.textContent = `Франшиза (${relEdges.length})`;
      }
      const ORDER_WEIGHT = { PREQUEL: 1, PARENT: 2, SEQUEL: 3, SIDE_STORY: 4, SPIN_OFF: 5, ADAPTATION: 6, SUMMARY: 7, ALTERNATIVE: 8 };
      const sortedEdges = isTvSeasonsList
        ? [...relEdges].sort((a, b) => (Number(a.node?.seasonNumber) || 0) - (Number(b.node?.seasonNumber) || 0))
        : [...relEdges].sort((a, b) => {
            const ya = Number(a.node?.startDate?.year) || 9999;
            const yb = Number(b.node?.startDate?.year) || 9999;
            if (ya !== yb) return ya - yb;
            const wa = ORDER_WEIGHT[a.relationType] || 9, wb = ORDER_WEIGHT[b.relationType] || 9;
            return wa - wb;
          });
      const singleGrid = el('div', 'tp-rel-grid');
      sortedEdges.forEach((edge, idx) => {
        const card = buildTpRelCardNode(edge, idx + 1);
        if (card) singleGrid.append(card);
      });
      franchiseBody.append(singleGrid);
    } else {
      const frPart = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.partitionFranchiseRelations === 'function')
        ? KirokuEngine.partitionFranchiseRelations(relEdges, {
            currentCategory: activeItem.category,
            currentType: isReadCategory(activeItem.category) ? 'MANGA' : (activeItem.category === 'Аниме' ? 'ANIME' : ''),
            preferredTab: restoreUi?.franchiseTab || ''
          })
        : null;

      if (mobTabBtns.franchise) mobTabBtns.franchise.textContent = `Франшиза (${relEdges.length})`;

      if (frPart && frPart.hasSplit) {
        franchiseHdr.textContent = '🌳 Франшиза и порядок просмотра';
        const tabBtnsMap = {};
        let activeFrTab = frPart.defaultTab || 'anime';

        const renderFrPartitionTab = tabKey => {
          activeFrTab = tabKey;
          wrap.dataset.franchiseTab = tabKey;
          Object.entries(tabBtnsMap).forEach(([k, btnEl]) => {
            const on = k === tabKey;
            btnEl.classList.toggle('on', on);
            btnEl.setAttribute('aria-selected', on ? 'true' : 'false');
          });
          franchiseBody.replaceChildren();
          if (tabKey === 'anime') {
            const g = el('div', 'tp-rel-grid');
            appendEntriesToGrid(frPart.anime, g);
            franchiseBody.append(g);
          } else if (tabKey === 'manga') {
            const g = el('div', 'tp-rel-grid');
            appendEntriesToGrid(frPart.manga, g);
            franchiseBody.append(g);
          } else {
            const renderSubsec = (titleText, countVal, entries) => {
              if (!entries.length) return;
              const sec = el('div', 'tp-fr-subsec');
              const sh = el('h4', 'tp-fr-subhdr');
              sh.append(document.createTextNode(titleText + ' '), el('span', 'tp-fr-subcnt', `(${countVal})`));
              const g = el('div', 'tp-rel-grid');
              appendEntriesToGrid(entries, g);
              sec.append(sh, g);
              franchiseBody.append(sec);
            };
            renderSubsec(frPart.animeSectionTitle, frPart.animeCount, frPart.anime);
            renderSubsec(frPart.mangaSectionTitle, frPart.mangaCount, frPart.manga);
            if (frPart.otherCount > 0) renderSubsec('🎞 Другие части', frPart.otherCount, frPart.other);
          }
        };

        frPart.tabs.forEach(tDef => {
          const isSel = tDef.key === activeFrTab;
          const b = el('button', 'tp-fr-tab' + (isSel ? ' on' : ''));
          b.type = 'button';
          b.dataset.tab = tDef.key;
          b.setAttribute('role', 'tab');
          b.setAttribute('aria-selected', isSel ? 'true' : 'false');
          const lbl = tDef.icon ? `${tDef.icon} ${tDef.label}` : tDef.label;
          b.append(document.createTextNode(lbl), el('span', 'tp-fr-tab-cnt', String(tDef.count)));
          b.onclick = () => renderFrPartitionTab(tDef.key);
          tabBtnsMap[tDef.key] = b;
          franchiseTabsBar.append(b);
        });
        franchiseTabsBar.style.display = 'inline-flex';
        renderFrPartitionTab(activeFrTab);
      } else if (frPart) {
        if (frPart.animeCount > 0 && frPart.mangaCount === 0 && frPart.otherCount === 0) {
          franchiseHdr.textContent = '🎬 Аниме-франшиза и порядок просмотра';
        } else if (frPart.mangaCount > 0 && frPart.animeCount === 0 && frPart.otherCount === 0) {
          franchiseHdr.textContent = frPart.hasNovel
            ? (frPart.hasNonNovelManga ? '📖 Франшиза · Манга и ранобэ' : '📖 Франшиза · Ранобэ')
            : '📖 Франшиза · Манга';
        } else {
          franchiseHdr.textContent = '🌳 Франшиза и порядок просмотра';
        }
        const entries = frPart.anime.length ? frPart.anime : (frPart.manga.length ? frPart.manga : frPart.other);
        const g = el('div', 'tp-rel-grid');
        appendEntriesToGrid(entries, g);
        franchiseBody.append(g);
      } else {
        franchiseHdr.textContent = '🌳 Франшиза и порядок просмотра';
        const g = el('div', 'tp-rel-grid');
        appendEntriesToGrid(relEdges.map((edge, idx) => ({ edge, stepNumber: idx + 1 })), g);
        franchiseBody.append(g);
      }
    }
  }
  if (restoreUi && Number(restoreUi.scrollY) > 0) {
    requestAnimationFrame(() => {
      if (window._fullPageRenderTok === pageRenderTok && $('titlePageView')?.style.display === 'block') {
        window.scrollTo(0, Number(restoreUi.scrollY) || 0);
      }
    });
  }
}

async function openCatalogByCreator(kindType, nameStr, itemCat, fromHistory = false) {
  if (!nameStr) return;
  if (!fromHistory && typeof syncCurrentHistoryStateSnapshot === 'function') {
    syncCurrentHistoryStateSnapshot();
  }
  applyMainTabView('catalog', true, { keepCreatorView: true });
  if (typeof _cgAbortCtrl !== 'undefined' && _cgAbortCtrl) {
    try { _cgAbortCtrl.abort(); } catch (e) {}
  }
  if (typeof clearCatalogSearchBoxOnly === 'function') {
    clearCatalogSearchBoxOnly();
  } else {
    if ($('cgSearch')) $('cgSearch').value = '';
    if ($('cgClear')) $('cgClear').style.display = 'none';
    if (typeof cg !== 'undefined') { cg.q = ''; cg.feedSeedPage = 1; }
    if ($('cgCreatorMatchesBar')) { $('cgCreatorMatchesBar').style.display = 'none'; $('cgCreatorMatchesBar').replaceChildren(); }
    if ($('cgCharacterMatchesBar')) { $('cgCharacterMatchesBar').style.display = 'none'; $('cgCharacterMatchesBar').replaceChildren(); }
    if ($('cgDidYouMeanBar')) { $('cgDidYouMeanBar').style.display = 'none'; $('cgDidYouMeanBar').replaceChildren(); }
  }
  resetRuCards();
  const myCreatorReq = (typeof cg !== 'undefined') ? ++cg.t : 0;
  window._cgInCreatorView = true;
  window._cgCurrentCreator = { kindType: String(kindType || 'author'), nameStr: String(nameStr).trim(), itemCat: String(itemCat || '') };
  if (typeof renderCatalogActiveChipsBar === 'function') renderCatalogActiveChipsBar();
  if (!fromHistory) {
    const snap = typeof captureCatalogHistorySnapshot === 'function'
      ? captureCatalogHistorySnapshot()
      : { g: typeof cg !== 'undefined' ? cg.g : 'Аниме', q: '', tags: [], creator: window._cgCurrentCreator };
    pushAppHistoryState({ tab: 'catalog', fullPage: false, catalogSnap: snap }, false);
  }
  cgGrid.replaceChildren(...Array.from({ length: 8 }, () => (typeof window.createCatalogCardSkeleton === 'function' ? window.createCatalogCardSkeleton() : el('div', 'sk'))));
  $('cgMore').style.display = 'none';
  $('catalogHeading').textContent = 'Работы автора или студии';
  if ($('cgHeroWrap')) $('cgHeroWrap').style.display = 'none';
  window.scrollTo({ top: 0, behavior: 'smooth' });
  toast(`Ищу все работы: ${nameStr}…`);
  const matchCreatorName = (q, cands) => (typeof KirokuEngine !== 'undefined' && KirokuEngine.isCreatorNameMatch)
    ? KirokuEngine.isCreatorNameMatch(q, cands)
    : true;
  const filterCreatorWorks = (entries, limit = 24) => (typeof KirokuEngine !== 'undefined' && KirokuEngine.filterAndDedupCreatorWorks)
    ? KirokuEngine.filterAndDedupCreatorWorks(entries, { limit })
    : entries.map(e => e.item).slice(0, limit);
  const mapShikiPersonWork = (w, personLabel) => {
    const isAn = Boolean(w && w.anime);
    const d = isAn ? w.anime : w?.manga;
    if (!d || !d.id) return null;
    const rawImg = d.image?.original || d.image?.preview || '';
    const poster = rawImg && !/missing_/i.test(rawImg)
      ? (rawImg.startsWith('http') ? rawImg : 'https://shikimori.one' + rawImg)
      : '';
    const knd = String(d.kind || '').toLowerCase();
    const isNovel = !isAn && (knd === 'light_novel' || knd === 'novel');
    const fmt = isAn
      ? (knd === 'movie' ? 'MOVIE' : knd === 'ova' ? 'OVA' : knd === 'ona' ? 'ONA' : knd === 'special' || knd === 'tv_special' ? 'SPECIAL' : knd === 'music' || knd === 'pv' || knd === 'cm' ? 'MUSIC' : 'TV')
      : (isNovel ? 'NOVEL' : knd === 'one_shot' ? 'ONE_SHOT' : 'MANGA');
    const titleRu = d.russian || d.name || '';
    const yr = String(d.aired_on || '').slice(0, 4);
    const sc = parseFloat(d.score) || 0;
    const item = {
      aniId: 0,
      mal: Number(d.id) || 0,
      shikiId: Number(d.id) || 0,
      format: fmt,
      isAdult: false,
      upcoming: d.status === 'anons',
      ongoing: d.status === 'ongoing',
      releaseStatus: d.status === 'ongoing' ? 'RELEASING' : d.status === 'anons' ? 'NOT_YET_RELEASED' : 'FINISHED',
      eps: isAn ? (Number(d.episodes) || Number(d.episodes_aired) || 0) : (Number(d.chapters) || 0),
      vols: isAn ? 0 : (Number(d.volumes) || 0),
      dur: 0,
      title: titleRu,
      en: d.name || '',
      romaji: d.name || '',
      orig: '',
      alt: d.name && d.name !== titleRu ? d.name : '',
      author: personLabel || nameStr,
      studio: '',
      src: 'Shikimori',
      url: d.url ? ('https://shikimori.one' + d.url) : '',
      poster,
      year: yr,
      ext: sc > 0 ? sc.toFixed(1) : '',
      tags: [],
      desc: '',
      category: isAn ? 'Аниме' : (isNovel ? 'Ранобэ' : 'Манга'),
      kind: isAn ? '' : (knd === 'manhwa' ? 'Манхва' : knd === 'manhua' ? 'Маньхуа' : 'Манга'),
      subKind: isAn ? '' : (knd === 'manhwa' ? 'Манхва' : knd === 'manhua' ? 'Маньхуа' : 'Манга')
    };
    // Отбрасываем рекламные ролики/клипы (pv/cm/music), чтобы не засорять список работ автора
    if (isAn && (knd === 'pv' || knd === 'cm')) return null;
    return {
      idKey: `${isAn ? 'A' : 'M'}:${d.id}`,
      role: w.role || '',
      isAnime: isAn,
      score: sc,
      popularity: sc * 100 + (isAn && knd === 'tv' ? 30 : 0),
      item
    };
  };

  try {
    let found = [];
    const isAni = ['Аниме', 'Манга', 'Ранобэ'].includes(itemCat);
    const hasCyrillicName = /[а-яё]/i.test(nameStr);
    if (isAni) {
      if (!isAniListBlockedNow() && (kindType === 'studio' || !hasCyrillicName)) {
        try {
          if (kindType === 'studio') {
            const q = 'query($s:String){Studio(search:$s){name media(sort:POPULARITY_DESC,perPage:24){nodes{id idMal isAdult format siteUrl countryOfOrigin bannerImage trailer{id site} title{romaji english native} synonyms coverImage{large} description(asHtml:false) startDate{year} averageScore episodes duration chapters volumes genres status source}}}}';
            const j = await fetchAniListGraphQL(q, { s: nameStr }, 2800);
            const stObj = j?.data?.Studio;
            const nodes = stObj?.media?.nodes || [];
            found = nodes.map(m => ({ ...mapAniListMediaNode(m, m.format === 'NOVEL' || m.format === 'MANGA' || m.format === 'ONE_SHOT' ? 'MANGA' : 'ANIME'), studio: stObj?.name || nameStr, author: '' }));
          } else {
            const q = 'query($s:String){Staff(search:$s){id name{full native alternative} staffMedia(sort:POPULARITY_DESC,perPage:50){edges{staffRole node{id idMal isAdult format siteUrl countryOfOrigin bannerImage trailer{id site} title{romaji english native} synonyms coverImage{large} description(asHtml:false) startDate{year} averageScore popularity episodes duration chapters volumes genres status source}}}}}';
            const j = await fetchAniListGraphQL(q, { s: nameStr }, 3200);
            const st = j?.data?.Staff;
            const candNames = [st?.name?.full, st?.name?.native, ...(st?.name?.alternative || [])].filter(Boolean);
            if (st && matchCreatorName(nameStr, candNames)) {
              const edges = st.staffMedia?.edges || [];
              const workEntries = edges
                .filter(e => e && e.node && e.node.format !== 'MUSIC')
                .map(e => {
                  const m = e.node;
                  const isManga = m.format === 'NOVEL' || m.format === 'MANGA' || m.format === 'ONE_SHOT';
                  const mapped = { ...mapAniListMediaNode(m, isManga ? 'MANGA' : 'ANIME'), author: st.name?.full || nameStr, studio: '' };
                  return {
                    idKey: `ani:${m.id || m.idMal}`,
                    role: e.staffRole || '',
                    isAnime: !isManga,
                    popularity: Number(m.popularity) || Number(m.averageScore) || 0,
                    score: Number(m.averageScore) || 0,
                    item: mapped
                  };
                });
              found = filterCreatorWorks(workEntries, 24);
            }
          }
        } catch (aniErr) {
          found = [];
        }
      }
      if (!found.length) {
        if (kindType === 'studio') {
          try {
            const stRes = await shiki(`/api/studios?search=${encodeURIComponent(nameStr)}`);
            const stPick = Array.isArray(stRes)
              ? (stRes.find(s => matchCreatorName(nameStr, [s.name, s.filtered_name])) || stRes[0])
              : null;
            const stId = stPick?.id;
            if (stId) {
              const g = await shikiGraphQL(
                'query($st:String){animes(studio:$st,limit:24,order:popularity){id malId name russian english japanese synonyms kind status score airedOn{year} isCensored genres{id name russian} description poster{originalUrl mainUrl} episodes duration origin studios{name} videos{url kind}}}',
                { st: String(stId) }
              );
              found = (g?.animes || []).map(d => mapShikimoriGraphQLNode(d, 'ANIME', false));
            }
          } catch (e) {}
        } else {
          // Надёжный поиск персоны по Shikimori REST (/api/people/search → /api/people/{id}):
          // поддерживает русские и английские имена и возвращает реальный список работ с точными ролями,
          // никогда не подменяя поиск автора поиском аниме по названию!
          try {
            const pRes = await shiki(`/api/people/search?search=${encodeURIComponent(nameStr)}`);
            const pList = Array.isArray(pRes) ? pRes : [];
            const pPick = pList.find(p => matchCreatorName(nameStr, [p.name, p.russian])) || null;
            if (pPick && pPick.id) {
              const detail = await shiki(`/api/people/${pPick.id}`);
              const personLabel = detail?.russian || detail?.name || pPick.russian || pPick.name || nameStr;
              const rawWorks = Array.isArray(detail?.works) ? detail.works : [];
              const workEntries = rawWorks
                .map(w => mapShikiPersonWork(w, personLabel))
                .filter(Boolean);
              found = filterCreatorWorks(workEntries, 24);
            }
          } catch (e) {}
        }
      }
    } else {
      const k = getActiveTmdbKey();
      if (kindType === 'studio') {
        const cj = await fetchTmdbJson(`https://api.themoviedb.org/3/search/company?api_key=${encodeURIComponent(k)}&query=${encodeURIComponent(nameStr)}`, 6000);
        const cid = cj?.results?.[0]?.id;
        if (cid) found = await tmdb(null, `/discover/movie?with_companies=${cid}&sort_by=popularity.desc`, 'movie', 1);
      } else {
        const pj = await fetchTmdbJson(`https://api.themoviedb.org/3/search/person?api_key=${encodeURIComponent(k)}&language=ru-RU&query=${encodeURIComponent(nameStr)}`, 6000);
        const pResults = Array.isArray(pj?.results) ? pj.results : [];
        const pMatch = pResults.find(p => matchCreatorName(nameStr, [p.name, p.original_name, ...(p.also_known_as || [])])) || pResults[0];
        const pid = pMatch?.id;
        if (pid) {
          const cr = await fetchTmdbJson(`https://api.themoviedb.org/3/person/${pid}/combined_credits?api_key=${encodeURIComponent(k)}&language=ru-RU`, 6000);
          const mapTmdbCredit = (x, roleStr) => ({
            idKey: `${x.media_type}/${x.id}`,
            role: roleStr,
            isAnime: false,
            popularity: (Number(x.vote_count) || 0) * 0.5 + (Number(x.popularity) || 0),
            score: Number(x.vote_average) || 0,
            item: {
              title: x.title || x.name, en: x.original_title || x.original_name || '', orig: x.original_title || x.original_name || '', alt: '',
              poster: x.poster_path ? 'https://image.tmdb.org/t/p/w342' + x.poster_path : '',
              year: (x.release_date || x.first_air_date || '').slice(0, 4),
              ext: x.vote_count ? x.vote_average.toFixed(1) : '', tags: (x.genre_ids || []).map(g => TG[g]).filter(Boolean),
              origLang: x.original_language, tmdbGenreIds: x.genre_ids, originCountry: x.origin_country,
              tmdb: x.media_type + '/' + x.id, src: 'TMDB', url: 'https://www.themoviedb.org/' + x.media_type + '/' + x.id,
              desc: x.overview || '', category: x.media_type === 'tv' ? 'Сериал' : 'Фильм'
            }
          });
          const entries = [
            ...(cr.crew || []).filter(x => x.media_type === 'movie' || x.media_type === 'tv').map(x => mapTmdbCredit(x, x.job || x.department || '')),
            ...(cr.cast || []).filter(x => x.media_type === 'movie' || x.media_type === 'tv').map(x => mapTmdbCredit(x, 'Cast'))
          ];
          found = filterCreatorWorks(entries, 24);
        }
      }
    }
    if ((typeof cg !== 'undefined' && myCreatorReq !== cg.t) || !window._cgInCreatorView) return;
    cgGrid.replaceChildren();
    if (!found.length) {
      cgGrid.append(el('div', 'msg', `Работы для «${nameStr}» не найдены.`));
      return;
    }
    if (found.some(KirokuEngine.isAnimeRecord)) found = collapseAnimeCards(found);
    if ($('cgSourceCaption')) $('cgSourceCaption').textContent = `🔎 Работы ${kindType === 'studio' ? 'студии' : 'автора/режиссёра'}: ${nameStr} (${found.length})`;
    found.forEach(cgCard);
    cgMarks();
    ruCards();
  } catch (e) {
    if ((typeof cg !== 'undefined' && myCreatorReq !== cg.t) || !window._cgInCreatorView) return;
    cgGrid.replaceChildren(el('div', 'msg', 'Не удалось загрузить работы: ' + e.message));
  }
}

// ---------- Управление аккаунтом и диагностика облака (режим одного пользователя) ----------
let navigationSession = Math.random().toString(36).slice(2);

function noteVersions(item) {
  const others = Array.isArray(item?._noteVariants) ? item._noteVariants : [];
  return [...new Set([String(item?.myNote || ''), ...others.filter(text => typeof text === 'string')])];
}

async function editCollectionNote(itemId) {
  if (!loaded || !user || window._readOnlyMode || isAccountDeletionInProgress()) return false;
  const item = items.find(it => itemId == null ? it._noteVariants?.length : it.id === itemId);
  if (!item) return false;
  const uid = user.uid, session = _cloudSessionToken;
  const current = () => user?.uid === uid && session === _cloudSessionToken && loaded &&
    isCurrentStorageSession() && !isAccountDeletionInProgress();
  const versions = noteVersions(item);
  const review = versions.length > 1;
  let input;
  const selected = await dlgOpen(() => {
    $('dlgTitle').textContent = review ? 'Какую заметку сохранить?' : 'Моя заметка';
    $('dlgText').textContent = item.title;
    const body = $('dlgBody');
    body.replaceChildren();
    if (!review) {
      input = el('textarea', 'collection-note-text');
      input.setAttribute('aria-label', 'Моя заметка');
      input.rows = 6;
      input.value = versions[0];
      body.append(input);
    } else {
      const group = el('div', 'note-choices');
      group.setAttribute('role', 'radiogroup');
      group.setAttribute('aria-label', 'Варианты заметки');
      const option = (caption, text) => {
        const label = el('label', 'note-choice');
        const radio = el('input');
        radio.type = 'radio';
        radio.name = 'noteVersion';
        // Когда одно устройство очистило заметку, по умолчанию сохраняем
        // непустой текст. Удаление остаётся отдельным осознанным выбором.
        if (!input && text !== '') {
          input = radio;
          radio.checked = true;
        }
        const content = el('span');
        content.append(el('strong', null, caption));
        if (text !== null) content.append(el('span', null, text || 'Заметка удалена'));
        label.append(radio, content);
        group.append(label);
        return radio;
      };
      const combined = versions.filter(Boolean);
      if (combined.length > 1) {
        const all = option(combined.length === 2 ? 'Сохранить оба текста' : 'Сохранить все тексты', null);
        all.value = 'all';
      }
      versions.forEach((text, i) => {
        option(i ? 'Другой вариант' + (versions.length > 2 ? ' ' + i : '') : 'В этой вкладке', text).value = String(i);
      });
      body.append(group);
    }
    requestAnimationFrame(() => { if (input?.isConnected && input.offsetWidth) input.focus(); });
  }, 'Сохранить', false, () => {
    if (!review) return input.value;
    const choice = $('dlgBody').querySelector('input:checked')?.value;
    return choice === 'all' ? versions.filter(Boolean).join('\n\n') : versions[Number(choice)];
  });
  if (selected == null || !current()) return false;
  const live = items.find(it => it.id === item.id);
  if (!live) {
    toast('Запись уже удалена на другом устройстве. Заметка не сохранена.', true);
    return false;
  }
  const latest = noteVersions(live);
  const changed = JSON.stringify(latest) !== JSON.stringify(versions);
  if (changed && review) {
    toast('Во время сверки заметка изменилась. Сравни версии ещё раз.', true);
    return false;
  }
  if (!review && selected === versions[0]) return true;
  live.myNote = selected;
  // Если во время набора пришёл новый текст, даём сравнить обе правки.
  const other = changed ? latest.filter(text => text !== selected) : [];
  if (other.length) live._noteVariants = other;
  else delete live._noteVariants;
  cloudSave(live);
  setSync();
  refresh({ onlyList: true });
  const saved = await flushLocalItemsNow();
  if (!current()) return false;
  if (!saved) toast('Браузер не подтвердил сохранение заметки. Скачай резервную копию.', true);
  else if (other.length) toast('Пришла другая версия. Сравни тексты перед отправкой.');
  return true;
}

function clearPrivateViews() {
  clearTimeout(_saveLocalItemsTimer);
  clearTimeout(_profLocalTimer);
  clearTimeout(_weeklyBackupTimer);
  clearTimeout(uiT);
  _saveLocalItemsTimer = _profLocalTimer = _weeklyBackupTimer = uiT = 0;
  _localItemsDirty = _pendingLocalSaveSafetyShrink = false;
  _lastLocalSavedProfJson = '';
  closeAll(true);
  closePosterLightbox();
  $('accountRemovalNotice')?.close();
  clearOpenTitlePageSession();
  _fullPageHistoryItems.clear();
  _historyUiStateMap.clear();
  navigationSession = Math.random().toString(36).slice(2);
  try { history.replaceState(null, ''); } catch (e) {}
  tabDone = false;
  window._fullPageRenderTok = (window._fullPageRenderTok || 0) + 1;
  _charPopupReqTok++;
  resetPrivateCatalogState();
  activeProgressPress?.stop();
  collectionGenreNames.clear();
  setCollectionGenres();
  $('tagFilter').replaceChildren();
  delete $('sortSelect').dataset.scope;
  CharacterSeiyuuManager.cache.clear();
  lastList = [];
  xf = null;
  posterValue = '';
  pf = null;
  pfTarget = '';
  $('titlePageView').style.display = 'none';
  $('accMenu')?.classList.remove('open');
  $('hybMorePop')?.classList.remove('open');
  $('hybNowWatching').style.display = 'none';
  $('hybNowWatching').onclick = null;
  if ($('hybNwCloseBtn')) $('hybNwCloseBtn').onclick = null;
  $('hybBanner').style.backgroundImage = 'none';
  document.documentElement.style.removeProperty('--bgimg');
  for (const id of ['titlePageView', 'itemsGrid', 'statsBody', 'profStrips',
      'franchiseModalTitle', 'franchiseModalSummary', 'franchiseModalTabs', 'franchiseModalList',
      'profName', 'profSince', 'profNameBdayLine', 'profBio', 'hybNwTitle', 'hybNwSub', 'hybListCardsRow',
      'pfAuthInfoBanner', 'pfAuthProvidersBox', 'chips', 'dlgBody', 'dlgTitle', 'dlgText', 'snapshotSelect',
      'snapshotCaption', 'posterLightboxTitle', 'toasts']) $(id)?.replaceChildren();
  for (const id of ['avatar', 'hdrAvatar', 'hybNwPoster', 'pfAv', 'posterLightboxImg']) $(id)?.removeAttribute('src');
  $('posterLightboxOrigLink')?.removeAttribute('href');
  document.querySelectorAll('#addModal input, #addModal textarea, #profModal input, #profModal textarea, ' +
    '#authScreen input, #searchInput, #cgSearch').forEach(field => {
    if (!['checkbox', 'radio', 'range', 'color', 'button'].includes(field.type)) field.value = '';
  });
}

// Вкладка с уже стёртой копией не должна записать её при закрытии или пробуждении.
function expireClearedSession() {
  if (!user || isCurrentStorageSession()) return;
  detachCurrentSession();
  toast('Копия этого профиля была удалена в другой вкладке. Открой профиль заново.');
}
window.addEventListener('storage', e => {
  if (!user) return;
  if (e.key === 'pendingFirebaseLogout' && e.newValue === user.uid && !user.isLocal) {
    detachCurrentSession();
    return;
  }
  if (!e.key || e.key === 'cacheEpoch_' + user.uid) expireClearedSession();
  if (!user || e.key !== 'accountDeletion_' + user.uid) return;
  if (isAccountDeletionInProgress()) {
    if (dlgDone) dlgDone(null);
    if (removalBusy) return;
    if (getAccountDeletionStage(user.uid)) return showRemovalRecovery(user.uid);
    removalNotice.close();
    resumeCloudSyncAfterAbortedAccountDeletion(user.uid);
  } else if (e.newValue) {
    detachCurrentSession();
    toast('В другой вкладке началось удаление профиля. Синхронизация остановлена.');
  }
});
window.addEventListener('pageshow', expireClearedSession);
document.addEventListener('visibilitychange', expireClearedSession);

function getAccountDeletionStage(uid) {
  try {
    const stage = localStorage.getItem('accountDeletion_' + uid);
    return ['documents', 'files', 'account'].includes(stage) ? stage : '';
  } catch (e) { return ''; }
}

function setAccountDeletionStage(uid, stage) {
  const key = 'accountDeletion_' + uid;
  if (stage) localStorage.setItem(key, stage);
  else localStorage.removeItem(key);
  if (localStorage.getItem(key) !== (stage || null)) throw new Error('Не удалось сохранить этап удаления.');
}

// Перед удалением каждого пакета проверяем сеанс и фактического владельца.
// Серверный запрос по userId не видит старые документы без этого поля.
function createAccountDocumentReader(uid, assertSession) {
  const profileId = 'prof_' + uid;
  const legacyIds = new Set(KirokuEngine.collectLegacyWipeCandidates(uid, prof, items));
  const requireServer = snap => {
    if (snap?.metadata?.fromCache !== false || snap.metadata.hasPendingWrites) {
      throw new Error('Нет подтверждения от сервера.');
    }
  };
  const requireOwner = snap => {
    requireServer(snap);
    const data = snap.data();
    if (!data || (Object.hasOwn(data, 'userId') ? data.userId !== uid : !KirokuEngine.isLegacyOwnerDocId(uid, snap.id))) {
      throw new Error('Не удалось проверить владельца документа.');
    }
  };
  const readOne = async id => {
    assertSession();
    const snap = await withCloudTimeout(getDocFromServer(doc(db, 'items', id)));
    requireServer(snap);
    if (!snap.exists()) return null;
    requireOwner(snap);
    return snap.data();
  };
  const queryOwnServerDocs = async () => {
    assertSession();
    const own = query(collection(db, 'items'), where('userId', '==', uid));
    const snap = await withCloudTimeout(getDocsFromServer(own));
    requireServer(snap);
    const ids = new Set();
    for (const record of snap.docs) {
      requireOwner(record);
      ids.add(record.id);
    }
    const serverProfile = await readOne(profileId);
    if (serverProfile) {
      ids.add(profileId);
      for (const id of KirokuEngine.collectLegacyWipeCandidates(uid, serverProfile, [])) legacyIds.add(id);
    }
    const missing = [...legacyIds].filter(id => id !== profileId && !ids.has(id));
    for (let i = 0; i < missing.length; i += 8) {
      await Promise.all(missing.slice(i, i + 8).map(async id => {
        if (await readOne(id)) ids.add(id);
      }));
    }
    assertSession();
    return { fromCache: false, docIds: [...ids] };
  };
  const deleteDocIdsInBatches = async ids => {
    // В отличие от отложенной записи транзакция не попадёт в офлайн-очередь.
    for (let i = 0; i < ids.length;) {
      const group = [];
      while (i < ids.length && group.length < 50) {
        const id = ids[i];
        if (id.startsWith('prof_') && group.length >= 6) break;
        group.push(id);
        i++;
      }
      assertSession();
      await runTransaction(db, async tx => {
        assertSession();
        const refs = group.map(id => doc(db, 'items', id));
        const docs = await Promise.all(refs.map(ref => tx.get(ref)));
        assertSession();
        docs.forEach((snap, j) => {
          requireServer(snap);
          if (!snap.exists()) return;
          requireOwner(snap);
          tx.delete(refs[j]);
        });
      }, { maxAttempts: 1 });
    }
  };
  return { queryOwnServerDocs, deleteDocIdsInBatches };
}

// Удаление из разных служб нельзя объединить в одну транзакцию.
// Повторная попытка всегда начинает с чтения того, что осталось на сервере.
async function eraseVerifiedCloudAccount(account, report) {
  const uid = account.uid;
  const session = _cloudSessionToken;
  let expectedStage = getAccountDeletionStage(uid);
  const assertSession = () => {
    if (session !== _cloudSessionToken || !isAccountDeletionInProgress() || !navigator.onLine ||
        getAccountDeletionStage(uid) !== expectedStage ||
        window.__FIREBASE_OFFLINE_FALLBACK || !user || user.isLocal || user.uid !== uid ||
        auth.currentUser !== account) throw new Error('Сеанс изменился или нет сети.');
  };
  assertSession();
  const reader = createAccountDocumentReader(uid, assertSession);
  const mark = stage => {
    assertSession();
    setAccountDeletionStage(uid, stage);
    expectedStage = stage;
    report(stage);
  };
  report('checking');
  await KirokuEngine.executeStrictCloudWipe({
    uid,
    queryOwnServerDocs: reader.queryOwnServerDocs,
    beforeDelete: () => listOwnedFirebaseStoragePathsViaRest(uid),
    deleteDocIdsInBatches: async ids => {
      mark('documents');
      await reader.deleteDocIdsInBatches(ids);
    }
  });
  mark('files');
  await deleteAllUserFirebaseStorageObjects(uid);
  assertSession();
  if ((await reader.queryOwnServerDocs()).docIds.length) {
    mark('documents');
    throw new Error('В облаке появились новые документы.');
  }
  mark('account');
  await deleteUser(account);
}

async function purgeUserLocalCaches(uid) {
  if (!uid) return false;
  const plan = KirokuEngine.collectUserLocalCacheKeysToPurge(uid);
  let cleared = true;
  try {
    const draft = JSON.parse(localStorage.getItem('draft') || 'null');
    if (draft && (!draft.userId || draft.userId === uid)) plan.localStorageKeys.push('draft');
  } catch (e) { plan.localStorageKeys.push('draft'); }
  try {
    if (localStorage.getItem('lastCloudUid') === uid) {
      plan.localStorageKeys.push('lastCloudUid', 'lastCloudName', 'lastCloudEmail');
    }
    if (uid === 'local_user') plan.localStorageKeys.push('useLocalMode');
  } catch (e) { cleared = false; }
  // При переполнении браузера сначала освобождаем место и повторяем сигнал.
  const keyEpoch = 'cacheEpoch_' + uid;
  const epoch = Date.now() + '_' + Math.random();
  try { localStorage.setItem(keyEpoch, epoch); } catch (e) {}
  for (const key of plan.localStorageKeys) {
    try { localStorage.removeItem(key); } catch (e) { cleared = false; }
  }
  try {
    if (localStorage.getItem(keyEpoch) !== epoch) localStorage.setItem(keyEpoch, epoch);
    if (localStorage.getItem(keyEpoch) !== epoch) cleared = false;
  } catch (e) { cleared = false; }
  try {
    if (uid === 'local_user') {
      clearLocalProgressDrafts();
      const exits = await idbVault.localExitKeys();
      if (exits) plan.idbKeys.push(...exits);
      else cleared = false;
    }
    if (!await idbVault.del(plan.idbKeys)) cleared = false;
    const checks = await Promise.all(plan.idbKeys.map(key => idbVault.get(key)));
    return cleared && checks.every(x => x === undefined) &&
      plan.localStorageKeys.every(key => localStorage.getItem(key) === null);
  } catch (e) { return false; }
}
window.purgeUserLocalCaches = purgeUserLocalCaches;

// ---------- Единый контроллер hover-списков (.cat-dd-wrap и др.) с задержкой закрытия 400 мс и поддержкой клика на смартфонах ----------
{
  const hoverTimers = new WeakMap();
  document.querySelectorAll('.pick-menu-wrap, .hyb-more-wrap, .toolbar-more-wrap').forEach(wrap => {
    wrap.addEventListener('mouseenter', () => {
      if (hoverTimers.has(wrap)) {
        clearTimeout(hoverTimers.get(wrap));
        hoverTimers.delete(wrap);
      }
      wrap.classList.add('hover-hold');
    });
    wrap.addEventListener('mouseleave', () => {
      const t = setTimeout(() => {
        wrap.classList.remove('hover-hold');
      }, 420);
      hoverTimers.set(wrap, t);
    });
  });

  // Делегированный обработчик для ВСЕХ .cat-dd-wrap (включая #colCatDropdownWrap, #animeKindFilters, #videoKindFilters, #kindFilters, #cgCatDropdownWrap, #cgSubKindDropdownWrap)
  document.addEventListener('mouseover', e => {
    const ddWrap = e.target.closest('.cat-dd-wrap');
    if (ddWrap) {
      if (hoverTimers.has(ddWrap)) {
        clearTimeout(hoverTimers.get(ddWrap));
        hoverTimers.delete(ddWrap);
      }
      document.querySelectorAll('.cat-dd-wrap.open').forEach(other => {
        if (other !== ddWrap && !other.dataset.pinned) {
          other.classList.remove('open', 'hover-hold');
        }
      });
      ddWrap.classList.add('open', 'hover-hold');
    }
  });

  document.addEventListener('mouseout', e => {
    const ddWrap = e.target.closest('.cat-dd-wrap');
    if (ddWrap && !ddWrap.contains(e.relatedTarget)) {
      if (hoverTimers.has(ddWrap)) clearTimeout(hoverTimers.get(ddWrap));
      const t = setTimeout(() => {
        ddWrap.classList.remove('hover-hold');
        if (!ddWrap.dataset.pinned) ddWrap.classList.remove('open');
      }, 400);
      hoverTimers.set(ddWrap, t);
    }
  });

  document.addEventListener('click', e => {
    const ddBtn = e.target.closest('.cat-dd-btn');
    if (ddBtn) {
      const ddWrap = ddBtn.closest('.cat-dd-wrap');
      if (ddWrap && !['cgCatDropdownWrap', 'cgSubKindDropdownWrap', 'colCatDropdownWrap'].includes(ddWrap.id)) {
        e.stopPropagation();
        const isPinned = ddWrap.dataset.pinned === '1';
        document.querySelectorAll('.cat-dd-wrap').forEach(other => {
          if (other !== ddWrap) {
            delete other.dataset.pinned;
            other.classList.remove('open', 'hover-hold');
          }
        });
        if (isPinned) {
          delete ddWrap.dataset.pinned;
          ddWrap.classList.remove('open', 'hover-hold');
        } else {
          ddWrap.dataset.pinned = '1';
          ddWrap.classList.add('open');
        }
        return;
      }
    }
    document.querySelectorAll('.cat-dd-wrap').forEach(w => {
      if (!w.contains(e.target)) {
        delete w.dataset.pinned;
        w.classList.remove('open', 'hover-hold');
      }
    });
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.cat-dd-wrap').forEach(w => {
        delete w.dataset.pinned;
        w.classList.remove('open', 'hover-hold');
      });
    }
  });
}

// ---------- Кнопка «🪪 Скачать PNG-визитку» в меню «Ещё ▾» профиля ----------
async function downloadProfilePngBusinessCard() {
  $('hybMorePop')?.classList.remove('open');
  toast('🎨 Рисую PNG-визитку профиля…');
  try {
    const W = 1200, H = 768;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    const rRect = (x, y, w, h, r) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    };

    const loadImgSafe = src => new Promise(res => {
      if (!src || src === FALL) return res(null);
      const im = new Image();
      if (!src.startsWith('data:')) im.crossOrigin = 'anonymous';
      const timer = setTimeout(() => res(null), 3500);
      im.onload = () => { clearTimeout(timer); res(im); };
      im.onerror = () => { clearTimeout(timer); res(null); };
      im.src = safePosterUrl(src);
    });

    // 1. Фон карточки
    ctx.fillStyle = '#0f1115';
    ctx.fillRect(0, 0, W, H);

    // 2. Шапка-обложка (210px)
    const bannerH = 210;
    const activeProf = prof;
    const coverImg = await loadImgSafe(activeProf.cover);
    ctx.save();
    rRect(24, 24, W - 48, bannerH, 18);
    ctx.clip();
    if (coverImg) {
      const k = Math.max((W - 48) / coverImg.width, bannerH / coverImg.height);
      const dw = coverImg.width * k, dh = coverImg.height * k;
      ctx.drawImage(coverImg, 24 + (W - 48 - dw) / 2, 24 + (bannerH - dh) / 2, dw, dh);
    } else {
      const g = ctx.createLinearGradient(24, 24, W - 24, 24 + bannerH);
      g.addColorStop(0, '#312e81');
      g.addColorStop(0.5, '#5c6ac4');
      g.addColorStop(1, '#1e1b4b');
      ctx.fillStyle = g;
      ctx.fillRect(24, 24, W - 48, bannerH);
    }
    const vig = ctx.createLinearGradient(0, 24, 0, 24 + bannerH);
    vig.addColorStop(0, 'rgba(15,17,21,0.15)');
    vig.addColorStop(1, 'rgba(15,17,21,0.88)');
    ctx.fillStyle = vig;
    ctx.fillRect(24, 24, W - 48, bannerH);
    ctx.restore();

    // 3. Круглый аватар
    const avX = 64, avY = 148, avR = 62;
    ctx.save();
    ctx.beginPath();
    ctx.arc(avX + avR, avY + avR, avR + 5, 0, Math.PI * 2);
    ctx.fillStyle = '#161920';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = activeProf.customColor || '#5c6ac4';
    ctx.stroke();
    ctx.restore();

    const avSrc = activeProf.avatar || (user && user.photoURL) || '';
    const avImg = await loadImgSafe(avSrc);
    ctx.save();
    ctx.beginPath();
    ctx.arc(avX + avR, avY + avR, avR, 0, Math.PI * 2);
    ctx.clip();
    if (avImg) {
      const k = Math.max((avR * 2) / avImg.width, (avR * 2) / avImg.height);
      const dw = avImg.width * k, dh = avImg.height * k;
      ctx.drawImage(avImg, avX + avR - dw / 2, avY + avR - dh / 2, dw, dh);
    } else {
      ctx.fillStyle = '#1c2029';
      ctx.fillRect(avX, avY, avR * 2, avR * 2);
    }
    ctx.restore();

    // 4. Имя, дата и статистика времени
    const vis = getVisibleItems();
    const media = KirokuEngine.computeMediaStats(vis);
    const favCount = vis.filter(i => i.fav).length;
    const ratedCount = vis.filter(i => num(i.rating) > 0).length;

    const nick = activeProf.name || (user && user.displayName) || 'Моя коллекция';
    ctx.fillStyle = '#f3f4f6';
    ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
    ctx.fillText(nick.slice(0, 28), 210, 205);

    const regDate = new Date(activeProf.createdAt || Date.now());
    ctx.fillStyle = '#9ca3af';
    ctx.font = '500 16px system-ui, -apple-system, sans-serif';
    ctx.fillText(`Коллекция с ${regDate.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' })}  •  Всего тайтлов: ${vis.length}`, 210, 232);

    // Большой блок времени справа
    ctx.textAlign = 'right';
    ctx.fillStyle = '#7c89e8';
    ctx.font = 'bold 36px system-ui, -apple-system, sans-serif';
    ctx.fillText(formatWatchTimeRu(media.watchedMinutes, media.missingWatchTime), W - 54, 198, W * 0.42);
    ctx.fillStyle = '#9ca3af';
    ctx.font = '500 15px system-ui, -apple-system, sans-serif';
    ctx.fillText(`${media.episodes.toLocaleString('ru-RU')} серий  •  ❤ ${favCount} в любимом  •  ★ ${ratedCount} оценок`, W - 54, 226);
    ctx.textAlign = 'left';

    // 5. Шесть карточек статусов
    const cardStLabels = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.getCollectionStatusLabels === 'function')
      ? KirokuEngine.getCollectionStatusLabels(vis, 'Все')
      : { watching: 'Смотрю / Читаю', completed: 'Просмотрено / Прочитано' };
    const stCards = [
      [cardStLabels.watching, vis.filter(i => i.status === 'Смотрю/Читаю' || i.status === 'Пересматриваю').length, '#10b981'],
      [cardStLabels.completed, vis.filter(i => i.status === 'Просмотрено/Прочитано').length, '#38bdf8'],
      ['В планах', vis.filter(i => i.status === 'В планах').length, '#a855f7'],
      ['Отложено', vis.filter(i => i.status === 'Отложено').length, '#f59e0b'],
      ['Любимое', favCount, '#ec4899'],
      ['Брошено', vis.filter(i => i.status === 'Брошено').length, '#ef4444']
    ];
    const cardW = (W - 48 - 60) / 6;
    stCards.forEach(([lbl, cnt, col], idx) => {
      const cx = 24 + idx * (cardW + 12), cy = 290;
      rRect(cx, cy, cardW, 92, 12);
      ctx.fillStyle = '#161920';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx + 22, cy + 30, 6, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();

      ctx.fillStyle = '#d1d5db';
      ctx.font = '600 16px system-ui, -apple-system, sans-serif';
      ctx.fillText(lbl, cx + 36, cy + 35);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
      ctx.fillText(String(cnt), cx + 18, cy + 72);
    });

    // 5б. Блок статистики по 4 категориям (как в Профиле)
    const TYPE_DEFS = [
      ['Аниме', 'Аниме', false, '#7c89e8'],
      ['Кино и сериалы', 'Фильмы и сериалы', false, '#38bdf8'],
      ['Манга', 'Манга', true, '#f59e0b'],
      ['Ранобэ', 'Ранобэ', true, '#10b981']
    ];
    const catCardW = (W - 48 - 36) / 4;
    TYPE_DEFS.forEach(([catKey, titleLbl, isRead, accentCol], idx) => {
      const allOfType = vis.filter(i => catKey === 'Кино и сериалы' ? KINO.includes(i.category) : i.category === catKey);
      const cx = 24 + idx * (catCardW + 12), cy = 402;
      rRect(cx, cy, catCardW, 96, 12);
      ctx.fillStyle = '#161920';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.stroke();

      ctx.fillStyle = '#f3f4f6';
      ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
      ctx.fillText(titleLbl, cx + 16, cy + 32);

      const badgeTxt = String(allOfType.length);
      ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
      const badgeW = Math.max(32, ctx.measureText(badgeTxt).width + 18);
      rRect(cx + catCardW - badgeW - 14, cy + 14, badgeW, 24, 12);
      ctx.fillStyle = 'rgba(124,137,232,0.18)';
      ctx.fill();
      ctx.fillStyle = accentCol;
      ctx.textAlign = 'center';
      ctx.fillText(badgeTxt, cx + catCardW - badgeW / 2 - 14, cy + 31);
      ctx.textAlign = 'left';

      const [line1, line2] = profileCategorySummary(allOfType, isRead);
      ctx.fillStyle = '#9ca3af';
      ctx.font = '500 13.5px system-ui, -apple-system, sans-serif';
      ctx.fillText(line1, cx + 16, cy + 60);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 13.5px system-ui, -apple-system, sans-serif';
      ctx.fillText(line2 || '—', cx + 16, cy + 81, catCardW - 32);
    });

    // 6. Нижний ряд: Любимые жанры (слева) и Топ тайтлов коллекции (справа)
    rRect(24, 518, 460, 224, 14);
    ctx.fillStyle = '#161920';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.stroke();

    ctx.fillStyle = '#f3f4f6';
    ctx.font = 'bold 18px system-ui, -apple-system, sans-serif';
    ctx.fillText('Любимые жанры', 44, 552);

    const topGenres = topBy(i => i.tags || []).slice(0, 5);
    if (!topGenres.length) {
      ctx.fillStyle = '#8b92a5';
      ctx.font = '15px system-ui, -apple-system, sans-serif';
      ctx.fillText('Жанры появятся после добавления тайтлов', 44, 590);
    } else {
      topGenres.forEach(([gName, gCnt], idx) => {
        const gy = 584 + idx * 29;
        ctx.fillStyle = '#d1d5db';
        ctx.font = '500 15px system-ui, -apple-system, sans-serif';
        ctx.fillText(gName.slice(0, 26), 44, gy);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#7c89e8';
        ctx.font = 'bold 15px system-ui, -apple-system, sans-serif';
        ctx.fillText(`${gCnt} шт.`, 464, gy);
        ctx.textAlign = 'left';
      });
    }

    rRect(502, 518, W - 526, 224, 14);
    ctx.fillStyle = '#161920';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.stroke();

    ctx.fillStyle = '#f3f4f6';
    ctx.font = 'bold 18px system-ui, -apple-system, sans-serif';
    ctx.fillText('Избранные и лучшие тайтлы коллекции', 524, 552);

    const bestItems = vis
      .slice()
      .sort((a, b) => (Number(b.fav) - Number(a.fav)) || (num(b.rating) - num(a.rating)) || ((b.updatedAt || 0) - (a.updatedAt || 0)))
      .slice(0, 5);
    bestItems.forEach((it, idx) => {
      const ty = 584 + idx * 29;
      ctx.fillStyle = '#e5e7eb';
      ctx.font = '500 15px system-ui, -apple-system, sans-serif';
      const titleClean = (it.fav ? '❤ ' : '') + it.title;
      ctx.fillText(titleClean.slice(0, 44), 524, ty);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#fbbf24';
      ctx.font = 'bold 15px system-ui, -apple-system, sans-serif';
      ctx.fillText(it.rating ? `★ ${it.rating}` : (it.extRating ? `★ ${it.extRating}` : it.status.split('/')[0]), W - 46, ty);
      ctx.textAlign = 'left';
    });

    const dataUrl = canvas.toDataURL('image/png');
    const fileName = `Kirokucho_Card_${nick.replace(/[^a-zA-Zа-яА-ЯёЁ0-9_-]/g, '_') || 'Profile'}.png`;
    const shouldDownload = await dlgOpen(() => {
      $('dlgTitle').textContent = '🪪 Предпросмотр PNG-визитки профиля';
      $('dlgText').textContent = 'Так выглядит твоя визитка. Нажми на картинку, чтобы увеличить, или кнопку «Скачать PNG», чтобы сохранить файл:';
      const body = $('dlgBody');
      body.replaceChildren();
      const prevImg = el('img');
      prevImg.src = dataUrl;
      prevImg.alt = 'PNG-визитка профиля';
      prevImg.style.cssText = 'width:100%;height:auto;border-radius:var(--radius-md);border:1px solid var(--bd);box-shadow:0 8px 28px rgba(0,0,0,.55);cursor:zoom-in';
      prevImg.onclick = () => openPosterLightbox(dataUrl, `PNG-визитка: ${nick}`);
      body.append(prevImg);
    }, '⬇ Скачать PNG', false, () => true);

    if (shouldDownload) {
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = fileName;
      a.click();
      toast('PNG-визитка профиля сохранена! 🪪');
    }
  } catch (err) {
    toast('Не удалось создать PNG-визитку: ' + err.message, true);
  }
}
if ($('downloadPngCardBtn')) $('downloadPngCardBtn').onclick = downloadProfilePngBusinessCard;

// ---------- Полноэкранное открытие постеров и фото по клику с масштабированием (колёсико, + / -, перетаскивание, пинч) ----------
function getHighResPosterUrl(src) {
  if (!src || src === FALL) return FALL;
  // Для TMDB автоматически подгружаем более высокое разрешение при открытии постера
  return String(src).replace('/w342/', '/w780/').replace('/w185/', '/w500/');
}

const _posterLbState = {
  scale: 1,
  tx: 0,
  ty: 0,
  dragging: false,
  dragMoved: false,
  startX: 0,
  startY: 0,
  origTx: 0,
  origTy: 0,
  pinchDist: 0,
  pinchStartScale: 1
};

function applyPosterLightboxTransform() {
  const img = $('posterLightboxImg');
  const stage = $('posterLightboxStage');
  if (!img) return;
  const sw = stage ? stage.clientWidth : window.innerWidth;
  const sh = stage ? stage.clientHeight : window.innerHeight;
  const iw = img.offsetWidth || img.clientWidth || 0;
  const ih = img.offsetHeight || img.clientHeight || 0;
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.clampPosterPanOffset === 'function') {
    const clamped = KirokuEngine.clampPosterPanOffset(_posterLbState.tx, _posterLbState.ty, _posterLbState.scale, sw, sh, iw, ih);
    _posterLbState.tx = clamped.tx;
    _posterLbState.ty = clamped.ty;
  } else if (_posterLbState.scale <= 1.001) {
    _posterLbState.tx = 0;
    _posterLbState.ty = 0;
  }
  img.style.transform = `translate3d(${_posterLbState.tx}px, ${_posterLbState.ty}px, 0) scale(${_posterLbState.scale})`;
  img.classList.toggle('is-zoomed', _posterLbState.scale > 1.01);
  img.classList.toggle('is-dragging', _posterLbState.dragging);
  const pctBtn = $('posterLightboxZoomResetBtn');
  if (pctBtn) pctBtn.textContent = `${Math.round(_posterLbState.scale * 100)}%`;
  const outBtn = $('posterLightboxZoomOutBtn');
  if (outBtn) outBtn.disabled = _posterLbState.scale <= 0.501;
  const inBtn = $('posterLightboxZoomInBtn');
  if (inBtn) inBtn.disabled = _posterLbState.scale >= 3.999;
}

function resetPosterLightboxZoom() {
  _posterLbState.scale = 1;
  _posterLbState.tx = 0;
  _posterLbState.ty = 0;
  _posterLbState.dragging = false;
  _posterLbState.dragMoved = false;
  _posterLbState.pinchDist = 0;
  applyPosterLightboxTransform();
}

function updatePosterLightboxZoom(actionOrDelta) {
  const nextScale = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.computePosterZoomScale === 'function')
    ? KirokuEngine.computePosterZoomScale(_posterLbState.scale, actionOrDelta)
    : (() => {
        let s = _posterLbState.scale;
        if (actionOrDelta === 'reset') s = 1;
        else if (actionOrDelta === 'in') s += 0.35;
        else if (actionOrDelta === 'out') s -= 0.35;
        else if (actionOrDelta === 'toggle') s = s > 1.05 ? 1 : 2;
        else if (typeof actionOrDelta === 'number') s += (actionOrDelta < 0 ? 0.2 : -0.2);
        else if (actionOrDelta && actionOrDelta.mode === 'factor') s *= (Number(actionOrDelta.factor) || 1);
        else if (actionOrDelta && typeof actionOrDelta.deltaY === 'number') s += (actionOrDelta.deltaY < 0 ? 0.2 : -0.2);
        return Math.round(Math.max(0.5, Math.min(4, s)) * 100) / 100;
      })();
  _posterLbState.scale = nextScale;
  if (nextScale <= 1.001) {
    _posterLbState.tx = 0;
    _posterLbState.ty = 0;
  }
  applyPosterLightboxTransform();
}

// У окна один <img> для всех тайтлов. Запасные адреса и ожидающие
// загрузки относятся только к тому постеру, с которым окно открыли.
function clearLightboxPoster(img) {
  stopPosterWatch(img);
  img.onload = img.onerror = null;
  img.hidden = true;
  img.removeAttribute('src');
  for (const key of ['posterReqTok', 'posterStep', 'posterCandIdx', 'posterFailed', 'rawPoster', 'fallbackPosters']) {
    delete img.dataset[key];
  }
}

function openPosterLightbox(src, titleText = '') {
  if (!src || src === FALL) return toast('У этого тайтла пока нет постера');
  const modal = $('posterLightboxModal');
  const img = $('posterLightboxImg');
  const ttl = $('posterLightboxTitle');
  const lnk = $('posterLightboxOrigLink');
  if (!modal || !img) return;
  const hiRes = getHighResPosterUrl(src);
  clearLightboxPoster(img);
  resetPosterLightboxZoom();
  const token = String(++_posterReqSeq);
  img.dataset.posterReqTok = token;
  img.onload = () => {
    stopPosterWatch(img);
    img.hidden = false;
    applyPosterLightboxTransform();
  };
  img.onerror = () => {
    if (hiRes !== src && img.getAttribute('src') === hiRes) {
      if (lnk) lnk.href = src;
      img.src = src;
      return;
    }
    handlePosterImgError(img, src, null);
  };
  // Сначала показываем текущую обложку со страницы. Улучшаем качество
  // только при успешной загрузке и пока открыт тот же просмотр.
  img.src = src;
  if (hiRes !== src) {
    const large = new Image();
    large.referrerPolicy = 'no-referrer';
    large.onload = () => {
      if (img.dataset.posterReqTok === token) img.src = hiRes;
    };
    large.onerror = () => {
      if (lnk && img.dataset.posterReqTok === token) lnk.href = src;
    };
    large.src = hiRes;
  }
  if (ttl) ttl.textContent = String(titleText || 'Постер').replace(/[▾▴]\s*$/, '').trim() || 'Постер';
  if (lnk) {
    lnk.href = hiRes;
    lnk.style.display = hiRes.startsWith('data:') ? 'none' : '';
  }
  modal.classList.add('open');
  document.documentElement.style.overflow = 'hidden';
}

function closePosterLightbox() {
  $('posterLightboxModal')?.classList.remove('open');
  const img = $('posterLightboxImg');
  if (img) clearLightboxPoster(img);
  $('posterLightboxOrigLink')?.removeAttribute('href');
  $('posterLightboxTitle')?.replaceChildren();
  resetPosterLightboxZoom();
  document.documentElement.style.overflow = '';
}

{
  const lbModal = $('posterLightboxModal');
  const lbStage = $('posterLightboxStage');
  const lbImg = $('posterLightboxImg');
  if (lbModal) {
    lbModal.onclick = e => {
      if (_posterLbState.dragMoved) {
        _posterLbState.dragMoved = false;
        return;
      }
      if (e.target === $('posterLightboxCloseBtn')) {
        closePosterLightbox();
      } else if (
        (e.target === lbModal || e.target === lbStage)
        && (_lastMouseDownTarget === lbModal || _lastMouseDownTarget === lbStage)
      ) {
        closePosterLightbox();
      }
    };
    lbModal.addEventListener('wheel', e => {
      if (!lbModal.classList.contains('open')) return;
      e.preventDefault();
      updatePosterLightboxZoom({ mode: 'wheel', deltaY: e.deltaY });
    }, { passive: false });
  }
  if ($('posterLightboxZoomInBtn')) $('posterLightboxZoomInBtn').onclick = () => updatePosterLightboxZoom('in');
  if ($('posterLightboxZoomOutBtn')) $('posterLightboxZoomOutBtn').onclick = () => updatePosterLightboxZoom('out');
  if ($('posterLightboxZoomResetBtn')) $('posterLightboxZoomResetBtn').onclick = () => updatePosterLightboxZoom('reset');
  if ($('posterLightboxCloseBtn')) $('posterLightboxCloseBtn').onclick = closePosterLightbox;

  if (lbImg) {
    lbImg.addEventListener('dblclick', e => {
      e.stopPropagation();
      updatePosterLightboxZoom('toggle');
    });
    lbImg.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch') return;
      if (_posterLbState.scale <= 1.01) return;
      e.preventDefault();
      _posterLbState.dragging = true;
      _posterLbState.dragMoved = false;
      _posterLbState.startX = e.clientX;
      _posterLbState.startY = e.clientY;
      _posterLbState.origTx = _posterLbState.tx;
      _posterLbState.origTy = _posterLbState.ty;
      try { lbImg.setPointerCapture(e.pointerId); } catch (err) {}
      applyPosterLightboxTransform();
    });
    lbImg.addEventListener('pointermove', e => {
      if (!_posterLbState.dragging) return;
      const dx = e.clientX - _posterLbState.startX;
      const dy = e.clientY - _posterLbState.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) _posterLbState.dragMoved = true;
      _posterLbState.tx = _posterLbState.origTx + dx;
      _posterLbState.ty = _posterLbState.origTy + dy;
      applyPosterLightboxTransform();
    });
    const endPointerDrag = e => {
      if (!_posterLbState.dragging) return;
      _posterLbState.dragging = false;
      try { lbImg.releasePointerCapture(e.pointerId); } catch (err) {}
      applyPosterLightboxTransform();
    };
    lbImg.addEventListener('pointerup', endPointerDrag);
    lbImg.addEventListener('pointercancel', endPointerDrag);
  }

  if (lbStage) {
    const touchDist = touches => {
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      return Math.hypot(dx, dy);
    };
    lbStage.addEventListener('touchstart', e => {
      if (!lbModal?.classList.contains('open')) return;
      if (e.touches.length === 2) {
        e.preventDefault();
        _posterLbState.dragging = false;
        _posterLbState.pinchDist = touchDist(e.touches);
        _posterLbState.pinchStartScale = _posterLbState.scale;
      } else if (e.touches.length === 1 && _posterLbState.scale > 1.01) {
        _posterLbState.dragging = true;
        _posterLbState.dragMoved = false;
        _posterLbState.startX = e.touches[0].clientX;
        _posterLbState.startY = e.touches[0].clientY;
        _posterLbState.origTx = _posterLbState.tx;
        _posterLbState.origTy = _posterLbState.ty;
      }
    }, { passive: false });
    lbStage.addEventListener('touchmove', e => {
      if (!lbModal?.classList.contains('open')) return;
      if (e.touches.length === 2 && _posterLbState.pinchDist > 0) {
        e.preventDefault();
        const curDist = touchDist(e.touches);
        const factor = curDist / _posterLbState.pinchDist;
        const base = _posterLbState.pinchStartScale;
        _posterLbState.scale = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.computePosterZoomScale === 'function')
          ? KirokuEngine.computePosterZoomScale(base, { mode: 'factor', factor })
          : Math.round(Math.max(0.5, Math.min(4, base * factor)) * 100) / 100;
        applyPosterLightboxTransform();
      } else if (e.touches.length === 1 && _posterLbState.dragging) {
        e.preventDefault();
        const dx = e.touches[0].clientX - _posterLbState.startX;
        const dy = e.touches[0].clientY - _posterLbState.startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) _posterLbState.dragMoved = true;
        _posterLbState.tx = _posterLbState.origTx + dx;
        _posterLbState.ty = _posterLbState.origTy + dy;
        applyPosterLightboxTransform();
      }
    }, { passive: false });
    lbStage.addEventListener('touchend', e => {
      if (e.touches.length < 2) _posterLbState.pinchDist = 0;
      if (e.touches.length === 0 && _posterLbState.dragging) {
        _posterLbState.dragging = false;
        applyPosterLightboxTransform();
      }
    });
  }
}

document.addEventListener('keydown', e => {
  if (!$('posterLightboxModal')?.classList.contains('open')) return;
  if (e.key === 'Escape') {
    closePosterLightbox();
  } else if (e.key === '+' || e.key === '=') {
    e.preventDefault();
    updatePosterLightboxZoom('in');
  } else if (e.key === '-' || e.key === '_') {
    e.preventDefault();
    updatePosterLightboxZoom('out');
  } else if (e.key === '0') {
    e.preventDefault();
    updatePosterLightboxZoom('reset');
  }
});

// Просмотр постера на странице, в карточке персонажа и форме редактирования.
document.addEventListener('keydown', e => {
  if (!e.defaultPrevented && (e.key === 'Enter' || e.key === ' ') &&
      e.target.matches?.('img[role="button"]')) {
    e.preventDefault();
    e.target.click();
  }
});
const _readCleanLightboxHeading = elNode => {
  if (!elNode) return '';
  const mainSpan = elNode.querySelector && elNode.querySelector('.title-alt-text');
  return String((mainSpan ? mainSpan.textContent : elNode.textContent) || '').trim();
};
document.addEventListener('click', e => {
  const t = e.target;
  if (!t || t.tagName !== 'IMG') return;
  if (t.classList.contains('tp-poster')) {
    e.stopPropagation();
    const h1 = _readCleanLightboxHeading(document.querySelector('#titlePageView h1')) || 'Постер';
    openPosterLightbox(t.src, h1);
  } else if (t.id === 'charPopPoster') {
    e.stopPropagation();
    openPosterLightbox(t.src, $('charPopRuName')?.textContent || 'Персонаж');
  } else if (t.id === 'posterPreview' && t.src && t.src !== FALL) {
    e.stopPropagation();
    openPosterLightbox(t.src, $('inputTitle')?.value || 'Предпросмотр постера');
  }
});


// После частичного удаления обычная синхронизация может вернуть уже удалённые
// записи. Возобновляем её только по явному выбору владельца.
const removalNotice = $('accountRemovalNotice');
let removalBusy = false;
removalNotice.oncancel = event => event.preventDefault();
removalNotice.addEventListener('keydown', event => {
  if (event.key === 'Escape') event.stopPropagation();
});

function showRemovalNotice(title, summary, recovery = false) {
  $('removalTitle').textContent = title;
  $('removalSummary').textContent = summary;
  $('removalActions').hidden = !recovery;
  if (!removalNotice.open) {
    removalNotice.showModal();
    $('removalTitle').focus();
  }
}

function showRemovalProgress(stage) {
  const messages = {
    checking: 'Проверяю доступ к документам и файлам в облаке.',
    documents: 'Удаляю документы коллекции и профиля.',
    files: 'Проверяю и удаляю загруженные изображения.',
    account: 'Завершаю удаление учётной записи.'
  };
  showRemovalNotice('Удаление аккаунта', messages[stage] + ' Не закрывай эту вкладку.');
}

// Решение «Оставить аккаунт» и выход не должны прервать удаление в другой
// вкладке. Проверяем блокировку повторно после подтверждения пользователем.
async function withAccountRemovalLock(uid, operation, onBusy) {
  if (!navigator.locks?.request) return operation();
  return navigator.locks.request('deleteAccount_' + uid, { ifAvailable: true },
    lock => lock ? operation() : onBusy());
}

async function showRemovalRecovery(uid, reason = '') {
  const stage = getAccountDeletionStage(uid);
  const session = _cloudSessionToken;
  const current = () => user?.uid === uid && !user.isLocal && session === _cloudSessionToken &&
    isAccountDeletionInProgress() && getAccountDeletionStage(uid) === stage;
  if (!stage || !current()) return;
  if (navigator.locks?.request) {
    showRemovalNotice('Проверяю состояние удаления', 'Если удаление идёт в другой вкладке, дождись его завершения.');
    try {
      await navigator.locks.request('deleteAccount_' + uid, { mode: 'shared' }, () => {});
    } catch (e) {
      if (current()) showRemovalNotice('Синхронизация приостановлена', 'Не удалось проверить другие вкладки. Закрой их и обнови страницу.');
      return;
    }
    if (!current() || removalBusy) return;
  }
  const runIfIdle = action => withAccountRemovalLock(uid, () => {
    if (current() && !removalBusy) return action();
  }, () => showRemovalRecovery(uid));
  const summary = {
    documents: 'Часть записей уже могла удалиться. Очистка документов не подтверждена.',
    files: 'При последней проверке документы были удалены. Очистка изображений не подтверждена.',
    account: 'Документы и изображения были удалены. Удаление самой учётной записи не подтверждено.'
  }[stage];
  const canDownload = items.length > 0 || hasLocalProfileData(prof);
  showRemovalNotice('Удаление не завершено', [reason, summary,
    'Синхронизация приостановлена. Можно повторить удаление после входа или оставить аккаунт.',
    canDownload ? 'Копия JSON содержит данные из этого браузера. Ссылки на удалённые файлы перестанут работать.' : ''
  ].filter(Boolean).join('\n\n'), true);
  $('removalDownload').hidden = !canDownload;
  $('removalDownload').onclick = () => {
    if (!current()) return;
    const snapshot = preparePreOperationJsonSnapshot('account_delete');
    $('removalSummary').textContent = summary + '\n\n' + (downloadPreOpJsonSnapshot(snapshot)
      ? 'Загрузка начата. Проверь файл в загрузках. Синхронизация по-прежнему приостановлена.'
      : 'Не удалось скачать копию. Проверь настройки загрузки в браузере.');
  };
  $('removalRetry').onclick = () => {
    if (!current() || removalBusy) return;
    removalNotice.close();
    $('deleteMyAccountBtn').click();
  };
  $('removalLogout').onclick = async () => {
    if (!current() || removalBusy) return;
    await runIfIdle(() => performAccountLogoutCleanup({ wipeLocal: false, targetUid: uid }));
  };
  $('removalKeep').onclick = async () => {
    if (!current() || removalBusy) return;
    removalNotice.close();
    const keep = await uiConfirm('Синхронизация возобновится. Записи из браузера могут вернуться в облако, а данные из облака — в браузер. Уже удалённые файлы восстановить нельзя. Продолжить?', 'Оставить аккаунт');
    if (!current()) return;
    if (!keep) return showRemovalRecovery(uid);
    try {
      await runIfIdle(() => {
        setAccountDeletionStage(uid, '');
        resumeCloudSyncAfterAbortedAccountDeletion(uid);
        toast('Аккаунт сохранён. Проверь коллекцию после синхронизации.');
      });
    } catch (e) {
      if (current()) showRemovalRecovery(uid, 'Браузер не смог сохранить выбор. Проверь доступ к хранилищу сайта.');
    }
  };
}

// Повторный вход подтверждает именно тот аккаунт, для которого было открыто окно.
async function confirmAccountIdentity(account, matches) {
  const email = (account.email || '').trim();
  const providers = (account.providerData || []).map(p => p.providerId);
  const google = providers.includes('google.com');
  const password = providers.includes('password');
  if (!email || (!google && !password)) return false;
  const mail = el('input');
  mail.type = 'email';
  mail.autocomplete = 'username';
  mail.placeholder = 'Введи адрес почты для подтверждения';
  mail.setAttribute('aria-label', mail.placeholder);
  const pass = el('input');
  pass.type = 'password';
  pass.autocomplete = 'current-password';
  pass.placeholder = google ? 'Текущий пароль, если не используешь Google' : 'Текущий пароль';
  pass.setAttribute('aria-label', pass.placeholder);
  const body = $('dlgBody');
  let googleOk = false;
  try {
    const confirmed = await dlgOpen(() => {
      $('dlgTitle').textContent = 'Подтверди удаление аккаунта';
      $('dlgText').textContent = 'Введи адрес ' + email + ' и подтверди вход ' +
        (google && password ? 'через Google или паролем.' : google ? 'через Google.' : 'паролем.');
      body.replaceChildren(mail);
      if (password) body.append(pass);
      if (google) {
        const button = el('button', 'btn btn-s', 'Подтвердить вход через Google');
        button.type = 'button';
        button.onclick = async () => {
          if (!matches() || !body.contains(button)) return;
          button.disabled = true;
          $('dlgOk').disabled = true;
          try {
            const provider = new GoogleAuthProvider();
            provider.setCustomParameters({ prompt: 'select_account', login_hint: email });
            await reauthenticateWithPopup(account, provider);
            if (!matches() || !body.contains(button)) return;
            googleOk = true;
            button.textContent = 'Вход через Google подтверждён';
            pass.value = '';
            pass.hidden = true;
          } catch (e) {
            if (matches() && body.contains(button)) {
              button.disabled = false;
              toast('Не удалось подтвердить вход через Google. Проверь выбранный аккаунт.', true);
            }
          } finally {
            if (body.contains(button)) $('dlgOk').disabled = false;
          }
        };
        body.append(button);
      }
    }, 'Удалить аккаунт навсегда', true, () => ({ password: pass.value }));
    if (!confirmed || !matches()) return null;
    if (mail.value.trim().toLowerCase() !== email.toLowerCase()) return false;
    if (googleOk) return true;
    if (!password || !confirmed.password) return false;
    const credential = EmailAuthProvider.credential(email, confirmed.password);
    confirmed.password = '';
    await reauthenticateWithCredential(account, credential);
    return matches();
  } finally {
    mail.value = pass.value = '';
    if (body.contains(mail)) body.replaceChildren();
  }
}

$('deleteMyAccountBtn').onclick = async () => {
  if (!user || removalBusy) return;
  if (!loaded) return toast('Дождись загрузки профиля и коллекции.', true);
  const uid = user.uid;
  const local = Boolean(user.isLocal);
  const account = auth.currentUser;
  const session = _cloudSessionToken;
  const initialStage = getAccountDeletionStage(uid);
  const sameUser = () => user?.uid === uid && Boolean(user.isLocal) === local &&
    (local || (account?.uid === uid && auth.currentUser === account)) && isCurrentStorageSession();
  const matches = () => session === _cloudSessionToken && sameUser() && getAccountDeletionStage(uid) === initialStage;
  let suspended = false;
  let deleted = false;
  let failure = '';
  removalBusy = true;
  document.body.classList.add('account-removal');
  try {
    if (!matches() || (!local && (!navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK))) {
      failure = 'Для удаления нужен действующий вход в аккаунт и доступ к сети.';
      return;
    }
    const snapshot = preparePreOperationJsonSnapshot('account_delete');
    const confirmed = await dlgOpen(() => {
      $('dlgTitle').textContent = local ? 'Удалить локальный профиль?' : 'Удалить аккаунт и коллекцию?';
      $('dlgText').textContent = (local
        ? 'Из этого браузера исчезнут локальный профиль, его коллекция и все хранящиеся здесь копии.'
        : 'Будут удалены учётная запись, профиль, коллекция, загруженные изображения и копии этого профиля в браузере. Закрой сайт на других устройствах. Внешние изображения сохраняются в JSON только как ссылки.') +
        '\nЗаписей в этом браузере — ' + items.length + '. Отменить удаление нельзя.';
      const offer = createPreOpSnapshotOfferElement(snapshot);
      $('dlgBody').replaceChildren(...(offer ? [offer] : []));
    }, local ? 'Удалить навсегда' : 'Продолжить удаление', true, () => true);
    if (!confirmed || !matches()) return;
    if (local) {
      await performAccountLogoutCleanup({ wipeLocal: true, targetUid: uid });
      return;
    }
    const verified = await confirmAccountIdentity(account, matches);
    if (verified === null || !matches()) return;
    if (!verified) {
      failure = 'Проверь адрес почты и подтверди вход в этот аккаунт.';
      return;
    }
    const remove = async () => {
      if (!matches()) return;
      showRemovalProgress('checking');
      suspended = true;
      await suspendCloudSyncForAccountDeletion();
      if (!sameUser() || _cloudSessionToken !== session + 1 || getAccountDeletionStage(uid) !== initialStage) return;
      await eraseVerifiedCloudAccount(account, showRemovalProgress);
      deleted = true;
      if (user?.uid === uid) detachCurrentSession();
      const cleared = await purgeUserLocalCaches(uid);
      setAccountDeletionStage(uid, '');
      toast(cleared ? 'Аккаунт удалён. Локальные копии этого профиля очищены.' :
        'Аккаунт удалён, но очистка браузера не подтверждена. Проверь хранилище сайта.', !cleared);
    };
    await withAccountRemovalLock(uid, remove, () => {
      failure = 'Удаление уже выполняется в другой вкладке.';
    });
  } catch (e) {
    if (deleted) failure = 'Аккаунт удалён. Не удалось завершить очистку браузера. Проверь хранилище сайта.';
    else if (local) failure = 'Очистку браузера подтвердить не удалось. Проверь хранилище сайта.';
    else if (!suspended) failure = 'Вход не подтверждён. Проверь сеть, почту и способ входа.';
    else if (getAccountDeletionStage(uid)) failure = 'Проверь соединение и повтори попытку.';
    else failure = 'Удаление не началось. Проверь сеть и доступ к облаку, файлам и хранилищу браузера.';
  } finally {
    removalBusy = false;
    document.body.classList.remove('account-removal');
    if (suspended && (sameUser() || !user)) removalNotice.close();
    if (!deleted && !local && user?.uid === uid && isAccountDeletionInProgress()) {
      if (getAccountDeletionStage(uid)) showRemovalRecovery(uid, failure);
      else if (suspended || initialStage) resumeCloudSyncAfterAbortedAccountDeletion(uid);
    }
    if (failure && !removalNotice.open && (!user || user.uid === uid)) toast(failure, true);
  }
};

// Кнопка «🩺 Проверка облака» (runCloudDiagnostics) в окне «Данные»
function renderTmdbMirrorDiagnosticsPanel(apiSummary, imgSummary) {
  const panel = el('div', 'tmdb-diag-panel');
  const diagText = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatTmdbMirrorDiagnosticsSummaryRu === 'function')
    ? KirokuEngine.formatTmdbMirrorDiagnosticsSummaryRu(apiSummary, imgSummary)
    : {
        ok: Number(apiSummary?.onlineCount || 0) > 0,
        warnOnlyUnofficial: Boolean(apiSummary?.activeFallbackOnly),
        statusBadge: Number(apiSummary?.onlineCount || 0) > 0 ? '✓ ОК' : '✕ Недоступно',
        noteText: ''
      };

  const head = el('div', 'tmdb-diag-head');
  const titleEl = el('div', 'tmdb-diag-title', '🎬 Зеркала TMDB (API и постеры)');
  const badgeCls = 'tmdb-diag-badge' + (!diagText.ok ? ' is-err' : (diagText.warnOnlyUnofficial ? ' is-warn' : ''));
  const badgeEl = el('span', badgeCls, diagText.statusBadge);
  head.append(titleEl, badgeEl);
  panel.append(head);

  if (diagText.noteText) {
    panel.append(el('div', 'tmdb-diag-note', diagText.noteText));
  }

  const appendRouteGroup = (groupTitle, summaryObj) => {
    const routes = Array.isArray(summaryObj?.routes) ? summaryObj.routes : [];
    if (!routes.length) return;
    const grp = el('div', 'tmdb-diag-group');
    grp.append(el('div', 'tmdb-diag-group-lbl', groupTitle));
    routes.forEach(r => {
      const row = el('div', 'tmdb-diag-row' + (r.isPreferred ? ' is-active' : ''));
      const nameWrap = el('div', 'tmdb-diag-name-wrap');
      nameWrap.append(el('span', 'tmdb-diag-name', r.label || r.id));
      if (r.isPreferred) {
        nameWrap.append(el('span', 'tmdb-diag-tag', '★ рабочее'));
      }
      if (!r.official) {
        nameWrap.append(el('span', 'tmdb-diag-tag is-unofficial', 'неофиц.'));
      }

      let statText = '• не проверялось';
      let statCls = 'is-idle';
      if (r.effectiveStatus === 'ok') {
        statText = r.latencyMs > 0 ? `✓ ${r.latencyMs} мс` : '✓ ОК';
        statCls = 'is-ok';
      } else if (r.effectiveStatus === 'blocked') {
        statText = `✕ ${r.lastError || 'недоступно'}${r.cooldownRemainingSec > 0 ? ` (${r.cooldownRemainingSec}с)` : ''}`;
        statCls = 'is-err';
      } else if (r.effectiveStatus === 'degraded') {
        statText = `⚠ ${r.lastError || 'сбой'}`;
        statCls = 'is-warn';
      }
      row.append(nameWrap, el('span', `tmdb-diag-stat ${statCls}`, statText));
      grp.append(row);
    });
    panel.append(grp);
  };

  appendRouteGroup('API-маршруты каталога и поиска', apiSummary);
  appendRouteGroup('CDN и зеркала постеров TMDB', imgSummary);
  return panel;
}

async function runCloudDiagnostics() {
  const box = $('cloudDiagResultBox');
  if (!box) return;
  box.style.display = 'block';
  const hasCloudSession = Boolean(user && !user.isLocal && typeof auth !== 'undefined' && auth && auth.currentUser);

  box.replaceChildren(el('div', 'meta', hasCloudSession
    ? '🩺 Проверяю Firestore, парсеры импорта и доступность зеркал TMDB…'
    : '🩺 Проверяю парсеры импорта и доступность зеркал TMDB (облако в локальном режиме пропущено)…'));
  const rows = [];
  const runStep = async (label, fn) => {
    try {
      const detail = await fn();
      if (detail && typeof detail === 'object' && detail._diagCustom) {
        rows.push({
          label,
          statusCls: detail.statusCls || 'diag-ok',
          statusText: detail.statusText || '✓ ОК',
          detail: detail.detail || 'ОК'
        });
      } else {
        rows.push({ label, statusCls: 'diag-ok', statusText: '✓ ОК', detail: String(detail || 'ОК') });
      }
    } catch (e) {
      rows.push({
        label,
        statusCls: 'diag-err',
        statusText: '✕ Ошибка',
        detail: (e.code ? `[${e.code}] ` : '') + (e.message || 'Отклонено')
      });
    }
  };

  if (hasCloudSession) {
    const uid = user.uid;
    const now = Date.now();

    await runStep('1. Загрузка своих документов (userId==uid, без составного индекса)', async () => {
      const s1 = await withCloudTimeout(getDocs(query(collection(db, 'items'), where('userId', '==', uid), limit(5))));
      return `ОК (прочитано документов: ${s1.docs.length})`;
    });

    await runStep('2. Запись и удаление тестового тайтла', async () => {
      const tmpId = `${uid}_diag_${now}`;
      await setDoc(doc(db, 'items', tmpId), {
        id: now,
        _docId: tmpId,
        kind: 'title',
        userId: uid,
        title: '__diag_test__',
        category: 'Фильм',
        status: 'В планах',
        updatedAt: now
      });
      await deleteDoc(doc(db, 'items', tmpId));
      return 'ОК (создан и удалён)';
    });

    await runStep('3. Запись и чтение документа профиля (prof_' + uid.slice(0, 6) + '…)', async () => {
      const diagProfRef = doc(db, 'items', 'prof_' + uid);
      const probePayload = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.buildCloudDiagnosticsProfileProbe === 'function')
        ? KirokuEngine.buildCloudDiagnosticsProfileProbe(uid, Date.now())
        : { kind: 'profile', isProfile: true, userId: uid, lastVisit: Date.now() };
      await withCloudTimeout(setDoc(diagProfRef, probePayload, { merge: true }));
      await withCloudTimeout(getDocFromServer(diagProfRef));
      return 'ОК (служебные поля записаны и прочитаны)';
    });
  } else {
    rows.push({
      label: '1–3. Облако Firestore (чтение, запись, профиль)',
      statusCls: 'diag-warn',
      statusText: '⏭ Локально',
      detail: 'Сейчас активен локальный режим или вход не выполнен'
    });
  }

  await runStep('4. Самопроверка парсеров (CSV/TSV/HTML/JSON/TXT/IMDb)', async () => {
    const pRes = runParserSelfTests();
    const okCnt = pRes.filter(x => x.ok).length;
    if (okCnt !== pRes.length) throw new Error(`Прошло ${okCnt} из ${pRes.length}`);
    return `ОК (${okCnt}/${pRes.length} форматов пройдено)`;
  });

  let tmdbApiSummary = null;
  let tmdbImgSummary = null;
  await runStep('5. Зеркала TMDB (API и постеры)', async () => {
    if (typeof window.probeTmdbMirrorsHealth === 'function') {
      const probed = await window.probeTmdbMirrorsHealth({ timeoutMs: 3800, probeImages: true });
      tmdbApiSummary = probed?.apiSummary || null;
      tmdbImgSummary = probed?.imgSummary || null;
    } else if (typeof window.getTmdbMirrorsStatusSummary === 'function') {
      const snap = window.getTmdbMirrorsStatusSummary();
      tmdbApiSummary = snap?.apiSummary || null;
      tmdbImgSummary = snap?.imgSummary || null;
    }
    const diagSummary = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatTmdbMirrorDiagnosticsSummaryRu === 'function')
      ? KirokuEngine.formatTmdbMirrorDiagnosticsSummaryRu(tmdbApiSummary, tmdbImgSummary)
      : {
          ok: Number(tmdbApiSummary?.onlineCount || 0) > 0,
          warnOnlyUnofficial: Boolean(tmdbApiSummary?.activeFallbackOnly),
          statusBadge: Number(tmdbApiSummary?.onlineCount || 0) > 0 ? '✓ ОК' : '✕ Ошибка',
          shortDetail: tmdbApiSummary?.preferredId || 'не проверено'
        };
    return {
      _diagCustom: true,
      statusCls: !diagSummary.ok ? 'diag-err' : (diagSummary.warnOnlyUnofficial ? 'diag-warn' : 'diag-ok'),
      statusText: diagSummary.statusBadge,
      detail: diagSummary.shortDetail
    };
  });

  const tbl = el('table', 'diag-table');
  const thead = el('thead'), trH = el('tr');
  ['Проверка', 'Статус', 'Результат'].forEach(h => trH.append(el('th', null, h)));
  thead.append(trH);
  const tbody = el('tbody');
  rows.forEach(r => {
    const tr = el('tr');
    tr.append(
      el('td', null, r.label),
      el('td', r.statusCls || 'diag-ok', r.statusText || '✓ ОК'),
      el('td', null, r.detail)
    );
    tbody.append(tr);
  });
  tbl.append(thead, tbody);

  if (tmdbApiSummary || tmdbImgSummary) {
    box.replaceChildren(tbl, renderTmdbMirrorDiagnosticsPanel(tmdbApiSummary, tmdbImgSummary));
  } else {
    box.replaceChildren(tbl);
  }
}
let _manualSyncBtnResetTimer = 0;
if ($('cloudDiagBtn')) {
  $('cloudDiagBtn').onclick = async () => {
    const btn = $('cloudDiagBtn');
    if (btn && btn.classList.contains('is-busy')) return;
    const ok = await uiActionConfirm(getDataActionDialogCfg('cloudDiag'));
    if (!ok) return;
    if (btn) {
      btn.classList.add('is-busy');
      btn.disabled = true;
      btn.replaceChildren(el('span', 'btn-spin-ic', '⟳'), document.createTextNode('Проверяем…'));
    }
    try {
      await runCloudDiagnostics();
    } finally {
      if (btn) {
        btn.classList.remove('is-busy');
        btn.disabled = false;
        btn.textContent = '🩺 Проверка облака';
      }
    }
  };
}
if ($('manualCloudSyncBtn')) {
  $('manualCloudSyncBtn').onclick = async () => {
    const btn = $('manualCloudSyncBtn');
    if (btn && btn.classList.contains('is-busy')) return;
    const ok = await uiActionConfirm(getDataActionDialogCfg('cloudSync'));
    if (!ok) return;
    clearTimeout(_manualSyncBtnResetTimer);
    if (btn) {
      btn.classList.add('is-busy');
      btn.disabled = true;
      btn.replaceChildren(el('span', 'btn-spin-ic', '⟳'), document.createTextNode('Сверяем…'));
    }
    setDataSyncStatusBox('busy', 'Сверяем коллекцию с облаком: загружаем свежие изменения и отправляем локальные правки…', true);
    let synced = false;
    try {
      if (typeof window.forceCloudSyncNow === 'function') {
        synced = Boolean(await window.forceCloudSyncNow(true));
      }
    } catch (e) {
      synced = false;
    } finally {
      const timeStr = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      if (btn) {
        btn.classList.remove('is-busy');
        btn.disabled = false;
      }
      if (synced) {
        if (btn) btn.textContent = '✓ Сверено';
        refreshDataModalTimestamps();
        setDataSyncStatusBox('ok', `✓ Коллекция сверена с облаком (${items.length} шт.) · ${timeStr}`);
        _manualSyncBtnResetTimer = setTimeout(() => {
          if (btn && !btn.classList.contains('is-busy')) btn.textContent = '⇄ Сверить с облаком';
        }, 2600);
      } else {
        if (btn) btn.textContent = '⇄ Сверить с облаком';
        const pending = getUnsyncedPendingCounts({ fresh: true });
        let reason = 'Не удалось полностью сверить с облаком. Повторим автоматически.';
        if (pending.noteConflicts) reason = 'Закрой окно данных и нажми «Сравнить заметки», чтобы выбрать сохранённый текст.';
        else if (!navigator.onLine) reason = 'Нет подключения к сети. Проверь отправку после подключения.';
        else if (cloudAccessError === 'resource-exhausted') reason = 'Исчерпан дневной лимит Firebase. Попробуй позже.';
        else if (pending.pendingImages) reason = 'Изображения ещё не отправлены. Проверь подключение и повтори отправку.';
        setDataSyncStatusBox('warn', `⚠ ${reason} (${timeStr})`);
      }
    }
  };
}

// ---------- В1. Индивидуальные значки за аниме (до 3 надетых одновременно + неоновая рамка для оценки 10!), В3. Капсула времени по дате просмотра, В4. Импорт Shikimori/AniList/MAL (аниме + манга + 1000+ записей + русские названия) ----------



// Список оценок и карточки Shikimori приходят разными запросами.
// target_id относится к id Shikimori, а malId может отличаться.
async function readShikimoriList(uid, targetType, current) {
  const rates = [], seen = new Set(), details = new Map(), warnings = [];
  const anime = targetType === 'Anime';
  const field = anime ? 'animes' : 'mangas';
  const label = anime ? 'Аниме' : 'Манга';
  for (let page = 1; current(); page++) {
    const path = '/api/v2/user_rates?user_id=' + uid + '&target_type=' + targetType + '&limit=1000&page=' + page;
    const rows = await shiki(path).catch(() => null);
    if (!current()) return;
    if (!Array.isArray(rows)) {
      warnings.push(label + ' — не получена страница ' + page + '. Размер оставшейся части неизвестен.');
      break;
    }
    if (!rows.length) break;
    const before = seen.size;
    for (const rate of rows) {
      const id = Number(rate?.target_id);
      if (Number.isSafeInteger(id) && id > 0) {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      rates.push(rate);
    }
    if (seen.size === before) {
      warnings.push(label + ' — на странице ' + page + ' нет новых номеров. Список может быть неполным.');
      break;
    }
  }
  const ids = [...seen];
  const query = 'query($ids:String,$limit:PositiveInt){' + field +
    '(ids:$ids,limit:$limit){id malId name russian english kind status score airedOn{year} releasedOn{year} genres{name russian} poster{originalUrl mainUrl} ' +
    (anime ? 'episodes duration' : 'chapters volumes') + '}}';
  let failed = false;
  for (let i = 0; i < ids.length && current(); i += 50) {
    const missing = new Set(ids.slice(i, i + 50));
    const collect = rows => {
      if (!Array.isArray(rows)) return;
      for (const card of rows) {
        const id = Number(card?.id);
        if (!missing.has(id)) continue;
        const title = [card.russian, card.english, card.name].find(v => typeof v === 'string' && v.trim());
        if (!title) continue;
        details.set(id, { ...card, title: title.trim() });
        missing.delete(id);
      }
    };
    try {
      const result = await shikiGraphQL(query, { ids: [...missing].join(','), limit: missing.size });
      collect(result?.[field]);
    } catch (e) { failed = true; }
    if (!current()) return;
    if (missing.size) {
      try {
        collect(await shiki('/api/' + field + '?ids=' + [...missing].join(',') + '&limit=' + missing.size));
      } catch (e) { failed = true; }
    }
  }
  const invalid = rates.length - ids.length;
  if (invalid) warnings.push(label + ' — без верного номера ' + invalid + '.');
  const absent = ids.filter(id => !details.has(id));
  if (absent.length) warnings.push(label + ' — ' + (failed ? 'ошибка загрузки карточек' : 'нет карточки или названия после повтора') +
    ' (' + absent.length + '). Номера ' + absent.slice(0, 5).join(', ') + (absent.length > 5 ? '…' : '.'));
  return { rates, details, warnings };
}

if ($('shikiImportBtn')) {
  $('shikiImportBtn').onclick = () => {
    const session = _cloudSessionToken, uid = user?.uid;
    const current = () => loaded && user?.uid === uid && session === _cloudSessionToken;
    $('hybMorePop')?.classList.remove('open');
    hideModalElement('dataModal');
    let iNick, iPlatform;
    return dlgOpen(() => {
      $('dlgTitle').textContent = '🌐 Импорт по никнейму (AniList / Shikimori)';
      $('dlgText').textContent = 'Ник и номер пользователя отправляются только выбранному сайту. Для загрузки общедоступных описаний возможны публичные прокси. До импорта покажем список для проверки.';
      const sel = el('select');
      sel.add(new Option('🅰 AniList — Аниме и манга', 'anilist'));
      sel.add(new Option('🌸 Shikimori — Аниме и манга', 'shiki'));
      const inp = el('input'); inp.placeholder = 'Твой никнейм на выбранном сайте';
      const fileBtn = el('button', 'btn btn-s', '📂 Или выбрать XML / JSON файл экспорта (MAL / Shikimori)');
      fileBtn.type = 'button';
      fileBtn.onclick = () => { closeAll(); $('malXmlFile').click(); };
      iPlatform = sel; iNick = inp;
      $('dlgBody').replaceChildren(sel, inp, fileBtn);
    }, 'Загрузить для предпросмотра', false, () => ({ p: iPlatform.value, n: iNick.value.trim() })).then(async res => {
      if (!res?.n || !current()) return;
      let total = 0;
      const warnings = [];
      const preview = (rows, label, key) => {
        if (!current()) return;
        return previewAndExecuteImport(rows, label + ' (' + res.n + ')', key + '_' + res.n + '_' + total,
          false, null, { total, online: true, incomplete: warnings.join(' ') });
      };
      toast(`Подключаюсь к ${res.p === 'shiki' ? 'Shikimori' : 'AniList'} (${res.n})…`);
      try {
        const candidates = [];
        if (res.p === 'anilist') {
          const ST_MAP = { COMPLETED: 'Просмотрено/Прочитано', CURRENT: 'Смотрю/Читаю', PLANNING: 'В планах', DROPPED: 'Брошено', PAUSED: 'Отложено', REPEATING: 'Пересматриваю' };
          for (const mediaType of ['ANIME', 'MANGA']) {
            const q = `query($u:String,$t:MediaType){MediaListCollection(userName:$u,type:$t){lists{entries{status progress notes score(format:POINT_10) repeat updatedAt completedAt{year month day} media{id idMal isAdult countryOfOrigin format duration episodes volumes chapters startDate{year} averageScore genres coverImage{large} title{romaji english}}}}}}`;
            const j = await fetchAniListGraphQL(q, { u: res.n, t: mediaType }, 6000).catch(() => null);
            if (!current()) return;
            const lists = j?.data?.MediaListCollection?.lists;
            if (!Array.isArray(lists) || j?.errors?.length || lists.some(l => !Array.isArray(l?.entries))) {
              warnings.push((mediaType === 'ANIME' ? 'Аниме' : 'Манга') + ' — AniList не вернул полный список. Число пропусков неизвестно.');
            }
            if (!Array.isArray(lists)) continue;
            const entries = lists.flatMap(l => Array.isArray(l?.entries) ? l.entries : []);
            total += entries.length;
            const mals = [...new Set(entries.map(e => e?.media?.idMal).filter(Boolean))];
            const ruMap = {};
            for (let i = 0; i < mals.length; i += 50) {
              if (!current()) return;
              try { Object.assign(ruMap, await ruTitles(mediaType === 'ANIME' ? 'animes' : 'mangas', mals.slice(i, i + 50))); } catch (e) {}
            }
            entries.forEach(e => {
              const m = e?.media; if (!m) return;
              const enTitle = m.title?.english || m.title?.romaji || '';
              const ruTitle = ruMap[m.idMal] || enTitle;
              if (!ruTitle.trim()) return;
              const catName = mediaType === 'ANIME' ? 'Аниме' : (m.format === 'NOVEL' ? 'Ранобэ' : 'Манга');
              const subK = catName === 'Манга' ? ({KR: 'Манхва', CN: 'Маньхуа', TW: 'Маньхуа', JP: 'Манга'}[m.countryOfOrigin] || 'Манга') : '';
              const knownSt = ST_MAP[e.status] || '';
              const status = knownSt || 'В планах';
              const isDone = status === 'Просмотрено/Прочитано' || status === 'Пересматриваю';
              const date = e.completedAt;
              const compDate = isDone && date?.year && date.month && date.day
                ? KirokuEngine.parseCollectionDate(`${date.year}-${date.month}-${date.day}`) : 0;
              candidates.push(prepareImportItem({
                aniId: m.id, mal: m.idMal || 0, isAdult: Boolean(m.isAdult),
                title: ruTitle, titleEn: enTitle, romaji: m.title?.romaji || '', category: catName, subKind: subK,
                format: m.format || '', status,
                needsReview: Boolean(!knownSt),
                rating: e.score ? String(e.score) : '', extRating: m.averageScore ? (m.averageScore / 10).toFixed(1) : '',
                cardSource: 'AniList', extSrc: 'AniList', poster: isValidPosterUrl(m.coverImage?.large) ? m.coverImage.large : '', year: m.startDate?.year || '',
                eps: (mediaType === 'ANIME' ? m.episodes : m.chapters) || 0,
                watchedEps: e.progress ?? 0,
                vols: m.volumes || 0, dur: m.duration || 0,
                rewatchCount: e.repeat || 0, completedAt: compDate,
                myNote: String(e.notes || '').trim(),
                tags: (m.genres || []).map(g => RU[g] || g)
              }));
            });
          }
          if (candidates.length < total) warnings.push('AniList не вернул карточку или название для части записей.');
          await preview(candidates, 'AniList', 'anilist');
        } else {
          const uInfo = await shiki(`/api/users/${encodeURIComponent(res.n)}?is_nickname=1`);
          if (!uInfo || !uInfo.id) throw new Error('пользователь Shikimori не найден');
          const ST_SHIKI = { completed: 'Просмотрено/Прочитано', watching: 'Смотрю/Читаю', planned: 'В планах', dropped: 'Брошено', on_hold: 'Отложено', rewatching: 'Пересматриваю' };
          for (const [targetType, catName] of [['Anime', 'Аниме'], ['Manga', 'Манга']]) {
            if (!current()) return;
            const result = await readShikimoriList(uInfo.id, targetType, current);
            if (!current() || !result) return;
            const isAn = targetType === 'Anime';
            total += result.rates.length;
            warnings.push(...result.warnings);
            result.rates.forEach(r => {
              const d = result.details.get(Number(r?.target_id));
              if (!d) return;
              const title = d.title;
              const resolvedCat = (catName === 'Манга' && (d.kind === 'light_novel' || d.kind === 'novel')) ? 'Ранобэ' : catName;
              const subK = resolvedCat === 'Манга' ? (d.kind === 'manhwa' ? 'Манхва' : d.kind === 'manhua' ? 'Маньхуа' : 'Манга') : '';
              const knownSt = ST_SHIKI[r.status] || '';
              const status = knownSt || 'В планах';
              const isDone = status === 'Просмотрено/Прочитано' || status === 'Пересматриваю';
              const compTs = isDone ? KirokuEngine.parseCollectionDate(r.completed_at || r.finished_at) : 0;
              const posterUrl = d.poster
                ? pickShikiGraphQLPoster(d.poster)
                : (d.image?.original && isValidPosterUrl(d.image.original) ? 'https://shikimori.io' + d.image.original : '');
              const yearVal = d.airedOn?.year || d.releasedOn?.year || (d.aired_on || '').slice(0, 4) || '';
              candidates.push(prepareImportItem({
                mal: Number(d.malId || d.id),
                shikiId: Number(r.target_id),
                format: String(d.kind || '').toUpperCase(),
                title,
                titleEn: d.english || d.name || '',
                romaji: d.name || '',
                category: resolvedCat,
                subKind: subK,
                status,
                needsReview: Boolean(!knownSt),
                rating: r.score ? String(r.score) : '',
                extRating: d.score ? String(d.score) : '',
                cardSource: 'Shikimori', extSrc: 'Shikimori',
                poster: posterUrl,
                year: yearVal ? String(yearVal) : '',
                eps: (isAn ? d.episodes : d.chapters) ?? 0,
                watchedEps: (isAn ? r.episodes : r.chapters) ?? 0,
                vols: d.volumes ?? r.volumes ?? 0,
                dur: d.duration ?? 0,
                rewatchCount: r.rewatches || 0,
                completedAt: compTs,
                myNote: String(r.text || '').trim(),
                tags: Array.isArray(d.genres) ? d.genres.map(g => g.russian || g.name).filter(Boolean) : []
              }));
            });
          }
          await preview(candidates, 'Shikimori', 'shiki');
        }
      } catch (err) {
        if (!current()) return;
        toast('Онлайн-запрос не удался (' + err.message + '). Если Shikimori недоступен без VPN — используй кнопку загрузки XML/JSON файла.', true);
      }
    });
  };
}

// ---------- Навигация и поддержка кнопки «Назад» в браузере (History API) ----------
let _suppressHistoryPush = false;
let _nextHistorySeq = 1;
const _historyUiStateMap = new Map();

function saveHistoryUiState(histId, uiState) {
  if (!histId || !uiState || typeof uiState !== 'object') return;
  _historyUiStateMap.set(histId, { ...uiState });
  if (_historyUiStateMap.size > 120) {
    _historyUiStateMap.delete(_historyUiStateMap.keys().next().value);
  }
}

function captureCurrentUiStateSnapshot() {
  const scrollY = Math.max(0, Math.round(window.scrollY || document.documentElement.scrollTop || 0));
  const page = $('titlePageView');
  if (page && page.style.display === 'block') {
    const tpWrap = page.querySelector('.tp-wrap');
    const descSec = page.querySelector('.tp-desc-sec');
    const subNames = page.querySelector('.tp-subnames');
    const charsSec = page.querySelector('.jutsu-chars-sec');
    return {
      scrollY,
      mobTab: tpWrap?.dataset.mobTab || 'chars',
      franchiseTab: tpWrap?.dataset.franchiseTab || '',
      descExpanded: descSec?.dataset.expanded === '1',
      altExpanded: Boolean(subNames && subNames.classList.contains('open') && !subNames.hidden),
      charsExpanded: charsSec?.dataset.charsExpanded === '1',
      simExpanded: tpWrap?.dataset.simOpen === '1'
    };
  }
  const curTab = document.querySelector('#mainTabs .tab.on')?.dataset.v || 'catalog';
  return {
    scrollY,
    collectionLimit: curTab === 'collection' ? currentRenderLimit : 0,
    // Сохраняем измеренные высоты и заглушки content-visibility:auto.
    // Без них в длинном списке браузер ограничивает scrollY первой оценкой высоты.
    collectionLayout: curTab === 'collection' && scrollY > 0 ? {
      width: grid.clientWidth,
      heights: Array.from(grid.children, card => {
        // contain-intrinsic-block-size задаёт высоту содержимого без рамки и отступов.
        const style = getComputedStyle(card);
        return parseFloat(style.height) - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
          - parseFloat(style.borderTopWidth) - parseFloat(style.borderBottomWidth);
      })
    } : null,
    favCharsOpen: Boolean(curTab === 'collection' && $('favCharsViewBox')?.style.display !== 'none')
  };
}

function pushAppHistoryState(stateObj, replace = false) {
  if (_suppressHistoryPush) return;
  try {
    const next = (stateObj && typeof stateObj === 'object') ? { ...stateObj } : {};
    next.session = navigationSession;
    if (!next.histId) {
      next.histId = 'h_' + Date.now() + '_' + (_nextHistorySeq++);
    }
    if (next.uiState) saveHistoryUiState(next.histId, next.uiState);
    if (replace) history.replaceState(next, '');
    else history.pushState(next, '');
  } catch (e) {}
}

function captureCollectionHistorySnapshot() {
  const raw = {
    q: $('searchInput')?.value || '',
    xf: xf ? { k: xf.k, v: xf.v } : null,
    genres: [...genreModes],
    list: $('listFilter')?.value || 'Все',
    status: $('statusFilter')?.value || 'Все',
    cat: typeof cat !== 'undefined' ? cat : 'Всё',
    kind: typeof kind !== 'undefined' ? kind : 'Все',
    animeSubKind, videoSubKind, progFilter,
    sort: readCollectionSort(), groupFranchises: colGroupFranchises, view,
    ongOnly: Boolean(typeof ongOnly !== 'undefined' && ongOnly),
    finOnly: Boolean(typeof finOnly !== 'undefined' && finOnly)
  };
  return (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.buildCollectionHistorySnapshot === 'function')
    ? KirokuEngine.buildCollectionHistorySnapshot(raw)
    : raw;
}

// После первого кадра браузер может сдвинуть список, уточнив высоты строк.
// Учитываем эту поправку только до первого действия пользователя.
async function restoreCollectionScroll(top, histId) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const options = { capture: true, passive: true, signal: controller.signal };
  for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown', 'popstate']) {
    window.addEventListener(event, cancel, options);
  }
  try {
    for (let frame = 0; frame < 5; frame++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (controller.signal.aborted || history.state?.histId !== histId) return;
      if (frame === 0 || Math.abs(window.scrollY - top) >= 1) {
        window.scrollTo({ left: 0, top, behavior: 'instant' });
      }
    }
  } finally {
    cancel();
  }
}

function restoreCollectionHistorySnapshot(snap, limit = 0) {
  if (!snap || typeof snap !== 'object') return false;
  const s = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.buildCollectionHistorySnapshot === 'function')
    ? KirokuEngine.buildCollectionHistorySnapshot(snap)
    : snap;
  if ($('searchInput')) $('searchInput').value = s.q || '';
  xf = s.xf ? { k: s.xf.k, v: s.xf.v } : null;
  setCollectionGenres(s.genres?.length ? s.genres : [[s.tag, 1]]);
  if ($('listFilter')) {
    const hasList = [...$('listFilter').options].some(o => o.value === s.list);
    $('listFilter').value = hasList ? s.list : 'Все';
  }
  if ($('statusFilter')) {
    const hasSt = [...$('statusFilter').options].some(o => o.value === s.status);
    $('statusFilter').value = hasSt ? s.status : 'Все';
  }
  if (typeof cat !== 'undefined' && s.cat) cat = s.cat;
  if (typeof kind !== 'undefined' && s.kind) kind = s.kind;
  animeSubKind = s.animeSubKind || 'Все';
  videoSubKind = s.videoSubKind || 'Все';
  progFilter = s.progFilter || 'all';
  // Воспроизводим конкретный экран, не меняя сохранённые настройки профиля.
  syncCollectionSort(s.sort);
  if (typeof s.groupFranchises === 'boolean') colGroupFranchises = s.groupFranchises;
  if (s.view) view = s.view;
  if (typeof syncCollectionCategoryButtons === 'function') syncCollectionCategoryButtons();
  ongOnly = Boolean(s.ongOnly);
  finOnly = Boolean(s.finOnly);
  $('ongBtn')?.classList.toggle('on', ongOnly);
  $('finBtn')?.classList.toggle('on', finOnly);
  if (typeof syncListFilterActionButtons === 'function') syncListFilterActionButtons();
  if (typeof renderMyListsFolderBlock === 'function') renderMyListsFolderBlock();
  // Сначала возвращаем догруженные порции, иначе браузер обрежет scrollY.
  if (limit > 0) currentRenderLimit = limit;
  render(false, limit > 0);
  return true;
}

function syncCurrentHistoryStateSnapshot() {
  if (_suppressHistoryPush) return;
  try {
    const curTab = document.querySelector('#mainTabs .tab.on')?.dataset.v || 'catalog';
    const isFull = $('titlePageView')?.style.display === 'block';
    const curState = (history.state && typeof history.state === 'object') ? { ...history.state } : { tab: curTab, fullPage: isFull };
    if (curState.modal || (curState.session && curState.session !== navigationSession)) return;
    curState.session = navigationSession;
    if (!curState.histId) {
      curState.histId = 'h_' + Date.now() + '_' + (_nextHistorySeq++);
    }
    const uiState = captureCurrentUiStateSnapshot();
    curState.uiState = uiState;
    saveHistoryUiState(curState.histId, uiState);

    if (isFull || curState.fullPage) {
      curState.fullPage = true;
      history.replaceState(curState, '');
      return;
    }
    curState.tab = curTab;
    curState.fullPage = false;
    if (curTab === 'catalog' && typeof captureCatalogHistorySnapshot === 'function') {
      curState.catalogSnap = captureCatalogHistorySnapshot();
    } else if (curTab === 'collection') {
      curState.collectionSnap = captureCollectionHistorySnapshot();
    }
    history.replaceState(curState, '');
  } catch (e) {}
}

function openCollectionMetadataFilter(patch = {}, opts = {}) {
  const fromModal = Boolean(opts && opts.fromModal);
  const hadModalState = Boolean(fromModal && history.state && history.state.modal);
  if (!fromModal) {
    syncCurrentHistoryStateSnapshot();
  }
  closeAll(true);
  clearOpenTitlePageSession();
  if ($('titlePageView')) $('titlePageView').style.display = 'none';
  applyMainTabView('collection', true);

  if ($('searchInput')) $('searchInput').value = '';
  if ('xf' in patch) {
    xf = patch.xf ? { k: patch.xf.k, v: patch.xf.v } : null;
    if (xf) setCollectionGenres();
  }
  if ('tag' in patch) {
    xf = null;
    const key = String(patch.tag || '').trim().toLowerCase();
    if (collectionGenreNames.has(key)) genreModes.set(key, 1);
    syncGenreButtons();
  }
  if ('list' in patch && $('listFilter')) {
    xf = null;
    setCollectionGenres();
    const lVal = String(patch.list || 'Все');
    const hasOpt = [...$('listFilter').options].some(o => o.value === lVal);
    $('listFilter').value = hasOpt ? lVal : 'Все';
    if (typeof syncListFilterActionButtons === 'function') syncListFilterActionButtons();
    if (typeof renderMyListsFolderBlock === 'function') renderMyListsFolderBlock();
  }
  render(false);
  if (typeof toList === 'function') toList();

  const nextState = {
    tab: 'collection',
    fullPage: false,
    collectionSnap: captureCollectionHistorySnapshot()
  };
  pushAppHistoryState(nextState, hadModalState);
}

function triggerViewEnterAnim(targetEl) {
  if (!targetEl || !targetEl.classList) return;
  if (targetEl._viewEnterTimer) {
    clearTimeout(targetEl._viewEnterTimer);
    targetEl._viewEnterTimer = 0;
  }
  targetEl.classList.remove('view-enter');
  void targetEl.offsetWidth;
  targetEl.classList.add('view-enter');
  const cleanup = () => {
    targetEl.classList.remove('view-enter');
    if (targetEl._viewEnterTimer) {
      clearTimeout(targetEl._viewEnterTimer);
      targetEl._viewEnterTimer = 0;
    }
  };
  targetEl.addEventListener('animationend', cleanup, { once: true });
  targetEl._viewEnterTimer = setTimeout(cleanup, 280);
}

// ---------- Переключение 3 главных вкладок: 🌐 Каталог / 📚 Моя коллекция / 👤 Профиль ----------
function setSideStatusesOpen(open) {
  $('sideStatuses').hidden = !open;
  $('collectionTab').setAttribute('aria-expanded', String(open));
}

function updateSectionHeader(mode) {
  $('sectionName').textContent = { catalog: 'Каталог', collection: 'Коллекция', profile: 'Профиль', title: 'Тайтл' }[mode];
  $('gridSizes').hidden = mode !== 'catalog' && mode !== 'collection';
}

function applyMainTabView(v, fromHistory = false, opts = {}) {
  const mode = (v === 'collection' || v === 'profile') ? v : 'catalog';
  const prevTab = document.querySelector('#mainTabs .tab.on')?.dataset.v || '';
  const wasFullPage = $('titlePageView')?.style.display === 'block';
  const wasCreatorView = Boolean(window._cgInCreatorView);
  const resetToHome = Boolean(opts && opts.resetToHome);
  const keepCreatorView = Boolean(opts && opts.keepCreatorView);

  if (!fromHistory && tabDone && prevTab && prevTab !== mode && !wasFullPage && typeof syncCurrentHistoryStateSnapshot === 'function') {
    syncCurrentHistoryStateSnapshot();
  }

  if (resetToHome) {
    closeAll(true);
    if (typeof closeQuickAddStatusMenu === 'function') closeQuickAddStatusMenu();
    if (typeof closePosterLightbox === 'function') closePosterLightbox();
    _fullPageHistoryItems.clear();
  }

  document.querySelectorAll('#mainTabs .tab').forEach(x => x.classList.toggle('on', x.dataset.v === mode));
  document.querySelectorAll('#botnav button').forEach(x => x.classList.toggle('on', x.dataset.go === mode));
  try { localStorage.setItem('lastTab', mode); } catch (e) {}
  if (!(opts && opts.preserveTitleSession)) clearOpenTitlePageSession();
  if ($('titlePageView')) $('titlePageView').style.display = 'none';
  $('catalogView').style.display = mode === 'catalog' ? '' : 'none';
  $('profileView').style.display = (mode === 'profile' || mode === 'collection') ? '' : 'none';

  // Разграничиваем Профиль и Коллекцию по образцу Anixart:
  // В «👤 Профиль» показываем только карточку профиля, статистику по типам, диаграмму, историю и оценки.
  // В «📚 Моя коллекция» показываем папки, вкладки статусов, фильтры и список/сетку тайтлов.
  const shellEl = document.querySelector('.hyb-profile-shell');
  const extrasEl = $('profAnixartExtrasSec');
  const listsBlock = $('myListsBlock');
  const subtabsBar = document.querySelector('.hyb-subtabs-bar');
  const colWrap = $('profColWrap');
  const revBox = $('reviewItemsBox');
  const favCharsBox = $('favCharsViewBox');
  const isCol = mode === 'collection';
  document.body.dataset.pview = mode;
  updateSectionHeader(mode);
  setSideStatusesOpen(isCol);
  if (shellEl) shellEl.style.display = isCol ? 'none' : '';
  if (extrasEl) extrasEl.style.display = isCol ? 'none' : '';
  if (listsBlock) listsBlock.style.display = isCol ? '' : 'none';
  if (subtabsBar) subtabsBar.style.display = isCol ? '' : 'none';
  const preserveFavCharsOnBack = Boolean(isCol && fromHistory && wasFullPage && !resetToHome && favCharsBox && favCharsBox.style.display !== 'none');
  if (revBox) revBox.style.display = 'none';
  if (favCharsBox && !preserveFavCharsOnBack) favCharsBox.style.display = 'none';
  if ($('favSectionTabs') && !isCol) $('favSectionTabs').style.display = 'none';
  if (colWrap) colWrap.style.display = (isCol && !preserveFavCharsOnBack) ? '' : 'none';
  if (isCol) {
    if (preserveFavCharsOnBack && typeof renderFavCharsTab === 'function') renderFavCharsTab();
    syncHybridStatusTabsUI();
  }

  if (prevTab !== mode || wasFullPage) {
    if (mode === 'catalog') {
      triggerViewEnterAnim($('catalogView'));
    } else if (isCol) {
      triggerViewEnterAnim(preserveFavCharsOnBack ? favCharsBox : colWrap);
    } else {
      triggerViewEnterAnim(shellEl);
    }
  }

  if (resetToHome && !keepCreatorView && wasCreatorView && mode !== 'catalog') {
    window._cgInCreatorView = false;
    window._cgCurrentCreator = null;
    if (typeof cg !== 'undefined') cg.t++;
    if ($('cgHeroWrap')) $('cgHeroWrap').style.display = '';
  }

  if (mode === 'catalog') {
    if (resetToHome && !keepCreatorView) {
      const hadSearch = Boolean((typeof cg !== 'undefined' && cg.q) || ($('cgSearch') && $('cgSearch').value.trim()));
      const heroHidden = Boolean($('cgHeroWrap') && $('cgHeroWrap').style.display === 'none');
      window._cgInCreatorView = false;
      window._cgCurrentCreator = null;
      if (wasCreatorView || hadSearch || heroHidden || !cgGrid.children.length) {
        if ($('cgSearch')) $('cgSearch').value = '';
        if ($('cgClear')) $('cgClear').style.display = 'none';
        if (typeof cg !== 'undefined') {
          cg.q = '';
          cg.feedSeedPage = 1;
        }
        if ($('cgHeroWrap')) $('cgHeroWrap').style.display = '';
        if (typeof cgLoad === 'function') cgLoad(true);
      } else {
        cgMarks();
      }
    } else {
      if (!cgGrid.children.length && typeof cgLoad === 'function') {
        cgLoad(true);
      } else {
        cgMarks();
      }
    }
  }

  if (mode === 'profile' && _profileViewDirty) {
    _profileViewDirty = false;
    profStats();
    renderAnixartHeroAndCategoryCards();
    renderAnixartProfileExtras();
  }

  if (resetToHome) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } else if (!fromHistory && prevTab !== mode && !(opts && opts.preserveScroll)) {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  if (!fromHistory && tabDone) {
    const nextState = { tab: mode, fullPage: false };
    if (mode === 'catalog' && typeof captureCatalogHistorySnapshot === 'function') {
      nextState.catalogSnap = captureCatalogHistorySnapshot();
    } else if (mode === 'collection') {
      nextState.collectionSnap = captureCollectionHistorySnapshot();
    }
    if (resetToHome && (wasFullPage || wasCreatorView)) {
      pushAppHistoryState(nextState, true);
    } else if (prevTab !== mode || wasFullPage) {
      pushAppHistoryState(nextState);
    }
  }
}

document.querySelectorAll('#mainTabs .tab').forEach(b => {
  b.onclick = () => {
    if (b.id === 'collectionTab' && document.body.dataset.pview === 'collection'
        && $('titlePageView').style.display === 'none' && window.innerWidth > 768) {
      setSideStatusesOpen($('sideStatuses').hidden);
      return;
    }
    applyMainTabView(b.dataset.v, false, { resetToHome: true });
  };
});

$('sideTheme').onclick = () => $('accThemeModalBtn').click();
$('sideAbout').onclick = () => $('aboutSiteBtn').click();
$('sideCreate').onclick = () => $('createListTopBtn').click();

let tabDone = false;
function homeTab() {
  if (tabDone) return; tabDone = true;
  const savedTitleSnap = readOpenTitlePageSession();
  let t = ''; try { t = localStorage.getItem('lastTab'); } catch (e) {}
  if (!['catalog', 'collection', 'profile'].includes(t)) t = 'catalog';
  applyMainTabView(t, true, { preserveTitleSession: Boolean(savedTitleSnap) });
  try {
    history.replaceState({ tab: t, fullPage: false, session: navigationSession }, '');
  } catch (e) {}
  if (savedTitleSnap) {
    const liveMatch = findInCollectionWithIndex(savedTitleSnap, getCatalogLookupIndex());
    if (!liveMatch && KirokuEngine.hasManualOrigin(savedTitleSnap)) return clearOpenTitlePageSession();
    openFullTitlePage(liveMatch || savedTitleSnap, false, { instantScroll: true });
  }
}

let _profileViewDirty = false;

function refresh(opts = {}) {
  collectionGroupingCache.delete(items);
  $('titlePageView')?.querySelector('.tp-ep-tracker-wrap')?.refreshProgress?.();
  if (typeof _cgLookupIdx !== 'undefined') _cgLookupIdx = null;
  const pview = document.body.dataset.pview || '';
  if (opts && opts.itemId != null) {
    const curSort = $('sortSelect').value;
    const curStFilter = $('statusFilter')?.value || 'Все';
    const needsResortOrRefilter = curSort === 'date' || curSort === 'rating' || curSort === 'ext' || curStFilter !== 'Все';
    if (needsResortOrRefilter || colGroupFranchises) {
      render(false, true);
      refreshOpenFranchiseModal();
    } else {
      const previousPage = collectionPage;
      updateSingleItemCardInDOM(opts.itemId);
      if (previousPage === collectionPage) {
        syncHybridStatusTabsUI();
        renderStatusAndCategoryBanner(getCollectionGrouping(getVisibleItems(), lastList, false).multiPartCount);
      }
    }
    refreshTags();
    refreshLists();
    if (pview === 'catalog') cgMarks();
    if (pview === 'profile') {
      _profileViewDirty = false;
      profStats();
      renderAnixartHeroAndCategoryCards();
      renderAnixartProfileExtras();
    } else {
      _profileViewDirty = true;
    }
    return;
  }
  if (opts && Array.isArray(opts.removedIds) && opts.removedIds.length) {
    refreshTags();
    refreshLists();
    render(false, true);
    if (pview === 'catalog') cgMarks();
    if (pview === 'profile') {
      _profileViewDirty = false;
      profStats();
      renderAnixartHeroAndCategoryCards();
      renderAnixartProfileExtras();
    } else {
      _profileViewDirty = true;
    }
    return;
  }
  if (opts && opts.onlyList) {
    render(false);
    if (pview === 'catalog') cgMarks();
    if (pview === 'profile') {
      _profileViewDirty = false;
      renderAnixartHeroAndCategoryCards();
      renderAnixartProfileExtras();
    } else {
      _profileViewDirty = true;
    }
    return;
  }
  refreshTags();
  refreshLists(opts && opts.listFilterValue != null ? opts.listFilterValue : null);
  render(false);
  updateProfileMetaAndPrivacyUI();
  if (pview === 'catalog' || !pview) cgMarks();
  if (pview === 'profile' || !pview) {
    _profileViewDirty = false;
    profStats();
    renderAnixartHeroAndCategoryCards();
    renderAnixartProfileExtras();
  } else {
    _profileViewDirty = true;
  }
  if ($('reviewItemsBox')?.style.display !== 'none') renderReviewItemsTab();
  if ($('favCharsViewBox')?.style.display !== 'none') renderFavCharsTab();
}

// Синхронизация прокрутки (включая тач-блокировку фона, мобильный свайп вниз для закрытия шторок и кнопки закрытия)
{
  const mods = [...document.querySelectorAll('.modal')];
  const lightbox = $('posterLightboxModal');
  const focusStack = [];
  const blocked = new Set();
  function syncModalFocus(top) {
    if (top === (focusStack.at(-1)?.dialog || null)) return;
    let target = null;
    const previous = focusStack.findIndex(entry => entry.dialog === top);
    if (!top || previous >= 0) {
      // При закрытии нескольких окон возвращаемся к вызову первого из них.
      target = focusStack.splice(previous + 1)[0]?.opener;
    } else {
      focusStack.push({ dialog: top, opener: document.activeElement });
    }
    for (const node of blocked) node.inert = false;
    blocked.clear();
    if (top) {
      top.tabIndex = -1;
      for (const node of document.body.children) {
        if (node === top || node.inert || node.matches('script, style, #accountRemovalNotice, #toasts')) continue;
        node.inert = true;
        blocked.add(node);
      }
    }
    if (!target?.isConnected || !target.getClientRects().length || (top && !top.contains(target))) {
      target = top ? dialogTabStops(top)[0] || top : $('accBtn');
    }
    target?.focus({ preventScroll: true });
    if (!top) scheduleLocalTabRefresh();
  }
  const resetModalSwipeVisual = m => {
    if (!m) return;
    m.style.backgroundColor = '';
    const mc = m.querySelector('.mc');
    if (mc) {
      mc.classList.remove('is-dragging');
      mc.style.transform = '';
    }
  };
  const sync = () => {
    mods.forEach(m => {
      if (!m.style.display || m.style.display === 'none') resetModalSwipeVisual(m);
    });
    const open = getOpenModalsInStackOrder()[0];
    const top = lightbox.classList.contains('open') ? lightbox : open;
    const locked = Boolean(top);
    document.documentElement.classList.toggle('modal-open', locked);
    document.body.classList.toggle('modal-open', locked);
    document.documentElement.style.overflow = locked ? 'hidden' : '';
    document.body.style.overflow = locked ? 'hidden' : '';
    document.documentElement.style.overscrollBehavior = locked ? 'none' : '';
    document.body.style.overscrollBehavior = locked ? 'none' : '';
    const hasOwnClose = Boolean(open && (open.querySelector('[id$="CloseBtn"], [id^="close"], #cropCancelBtn') ||
      open.querySelector('#dlgCancel')?.offsetWidth));
    $('modalX').classList.toggle('show', Boolean(open && !hasOwnClose));
    if (open && !hasOwnClose && $('modalX').parentElement !== open) open.append($('modalX'));
    syncModalFocus(top);
    if (open && top === open) {
      const curTab = document.querySelector('#mainTabs .tab.on')?.dataset.v || 'catalog';
      const isFull = $('titlePageView')?.style.display === 'block';
      const curTitleKey = history.state?.titleKey || '';
      const alreadyModalState = Boolean(history.state && history.state.modal);
      if (!alreadyModalState && typeof syncCurrentHistoryStateSnapshot === 'function') {
        syncCurrentHistoryStateSnapshot();
      }
      pushAppHistoryState({ tab: curTab, fullPage: isFull, titleKey: curTitleKey, modal: open.id }, alreadyModalState);
    }
  };
  const observer = new MutationObserver(sync);
  mods.forEach(m => observer.observe(m, {attributes:true, attributeFilter:['style']}));
  observer.observe(lightbox, {attributes:true, attributeFilter:['class']});

  let _mTouchX = 0;
  let _mTouchY = 0;
  let _swipeState = null;
  const findVerticalScrollerInModal = target => {
    let cur = target;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (cur.nodeType === 1) {
        const st = getComputedStyle(cur);
        const canScrollY = (st.overflowY === 'auto' || st.overflowY === 'scroll') && cur.scrollHeight > cur.clientHeight + 1;
        if (canScrollY) return cur;
        if (cur.classList && cur.classList.contains('mc')) return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  };
  const areAllScrollersAtTop = (target, mcEl) => {
    if (!mcEl || mcEl.scrollTop > 1) return false;
    let cur = target;
    while (cur && cur !== mcEl && cur !== document.body) {
      if (cur.nodeType === 1) {
        const st = getComputedStyle(cur);
        if ((st.overflowY === 'auto' || st.overflowY === 'scroll') && cur.scrollTop > 1) {
          return false;
        }
      }
      cur = cur.parentElement;
    }
    return true;
  };
  document.addEventListener('touchstart', e => {
    _swipeState = null;
    if (!document.documentElement.classList.contains('modal-open')) return;
    if (e.touches && e.touches.length === 1) {
      _mTouchX = e.touches[0].clientX;
      _mTouchY = e.touches[0].clientY;
      if (window.innerWidth <= 768) {
        const t = e.target;
        if (t && t.closest && !t.closest('#cropCanvas, input[type="range"], .qa-float-menu')) {
          const mcEl = t.closest('.modal .mc');
          const modalEl = mcEl ? mcEl.closest('.modal') : null;
          if (modalEl && modalEl.id !== 'cropModal' && areAllScrollersAtTop(t, mcEl)) {
            _swipeState = {
              modal: modalEl,
              mc: mcEl,
              startX: _mTouchX,
              startY: _mTouchY,
              lastY: _mTouchY,
              startTime: Date.now(),
              eligible: true,
              active: false
            };
          }
        }
      }
    }
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (!document.documentElement.classList.contains('modal-open')) return;
    if (!e.touches || !e.touches.length) return;
    const t = e.target;
    if (t && t.closest && (t.closest('#cropCanvas') || t.closest('input[type="range"]'))) return;

    if (_swipeState && _swipeState.eligible) {
      const dx = e.touches[0].clientX - _swipeState.startX;
      const dy = e.touches[0].clientY - _swipeState.startY;
      if (!_swipeState.active) {
        if ((Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) || dy < -6) {
          _swipeState.eligible = false;
        } else if (dy > 8 && Math.abs(dy) > Math.abs(dx) * 1.15) {
          _swipeState.active = true;
          _swipeState.mc.classList.add('is-dragging');
        }
      }
      if (_swipeState.active) {
        e.preventDefault();
        const pullY = Math.max(0, dy);
        _swipeState.lastY = e.touches[0].clientY;
        _swipeState.mc.style.transform = `translateY(${pullY}px)`;
        const bgAlpha = Math.max(0.12, 0.72 * (1 - pullY / 360));
        _swipeState.modal.style.backgroundColor = `rgba(0,0,0,${bgAlpha.toFixed(2)})`;
        return;
      }
    }

    const insideMc = t && t.closest ? t.closest('.modal .mc, .qa-float-menu') : null;
    if (!insideMc) {
      e.preventDefault();
      return;
    }
    const dx = e.touches[0].clientX - _mTouchX;
    const dy = e.touches[0].clientY - _mTouchY;
    if (Math.abs(dx) > Math.abs(dy)) return;
    const scroller = findVerticalScrollerInModal(t);
    if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 1) {
      e.preventDefault();
      return;
    }
    const atTop = scroller.scrollTop <= 0;
    const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
    if ((atTop && dy > 0) || (atBottom && dy < 0)) {
      e.preventDefault();
    }
  }, { passive: false });
  const finishModalSwipe = isCancel => {
    if (!_swipeState) return;
    const st = _swipeState;
    _swipeState = null;
    if (!st.active) return;
    const dy = Math.max(0, st.lastY - st.startY);
    const dt = Math.max(1, Date.now() - st.startTime);
    const velocity = dy / dt;
    st.mc.classList.remove('is-dragging');
    if (!isCancel && (dy > 95 || (dy > 40 && velocity > 0.55))) {
      st.mc.style.transform = 'translateY(100%)';
      st.modal.style.backgroundColor = 'rgba(0,0,0,0)';
      setTimeout(() => {
        resetModalSwipeVisual(st.modal);
        closeTopModal(false);
      }, 180);
    } else {
      st.mc.style.transform = '';
      st.modal.style.backgroundColor = '';
    }
  };
  document.addEventListener('touchend', () => finishModalSwipe(false), { passive: true });
  document.addEventListener('touchcancel', () => finishModalSwipe(true), { passive: true });
}
$('modalX').onclick = () => closeTopModal(false);
document.querySelectorAll('#accMenu .mi, #accMenu .mrow').forEach(n => n.addEventListener('click', e => e.stopPropagation()));
document.addEventListener('load', e => { if (e.target && e.target.tagName === 'IMG') e.target.classList.add('ld'); }, true);
document.addEventListener('error', e => { if (e.target && e.target.tagName === 'IMG') e.target.classList.add('ld'); }, true);

// Индивидуальный фоллбэк постеров без глобального отключения прокси (_wsrvDown удалён)
document.addEventListener('error', e => {
  const t = e.target;
  if (!t || t.tagName !== 'IMG') return;
  if (!t.onerror && t.dataset.posterFailed !== '1' && t.src !== FALL) {
    handlePosterImgError(t, t.dataset.rawPoster || '', null);
  }
}, true);

let _lastPageExitCloudFlushAt = 0;
function buildCurrentExitFlushPlan() {
  const isCloudUser = Boolean(user && !user.isLocal);
  const uid = isCloudUser ? user.uid : '';
  const pending = (typeof getUnsyncedPendingCounts === 'function')
    ? getUnsyncedPendingCounts()
    : { dirtyItems: items.filter(x => x && x.dirty).length, pendingDeletes: 0, dirtyProf: false, dirtyChunks: false, total: 0 };
  const input = {
    isCloudUser,
    isCloudBlocked: Boolean(typeof isCloudWriteBlocked === 'function' && isCloudWriteBlocked()),
    isInitialSyncDone: Boolean(isCloudUser && typeof isInitialCloudSyncDone === 'function' && isInitialCloudSyncDone(uid)),
    isInitialSyncBlocked: Boolean(isCloudUser && typeof isInitialCloudSyncBlocked === 'function' && isInitialCloudSyncBlocked(uid)),
    chunkStorageEnabled: Boolean(typeof isChunkStorageEnabled === 'function' && isChunkStorageEnabled()),
    hasPendingLocalItems: Boolean(typeof hasPendingLocalItemsSave === 'function' ? hasPendingLocalItemsSave() : Boolean(typeof _saveLocalItemsTimer !== 'undefined' && _saveLocalItemsTimer)),
    hasPendingLocalProf: Boolean(typeof _profLocalTimer !== 'undefined' && _profLocalTimer),
    hasChunkTimer: Boolean(typeof _chunkSyncTimer !== 'undefined' && _chunkSyncTimer),
    hasDirtyItems: pending.dirtyItems > 0,
    hasPendingDeletes: pending.pendingDeletes > 0,
    hasDirtyChunks: Boolean(pending.dirtyChunks),
    hasDirtyProf: Boolean(pending.dirtyProf),
    hasUiSyncTimer: Boolean(typeof hasPendingUiProfileSync === 'function' && hasPendingUiProfileSync()),
    hasLegacyTimers: Boolean(typeof _cloudSaveTimers !== 'undefined' && _cloudSaveTimers.size > 0),
    inFlightCloudOps: Number(typeof pend !== 'undefined' ? pend : 0)
  };
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.computePageExitFlushPlan === 'function') {
    return KirokuEngine.computePageExitFlushPlan(input);
  }
  const canCloud = input.isCloudUser && !input.isCloudBlocked && input.isInitialSyncDone && !input.isInitialSyncBlocked;
  const hasCol = input.hasChunkTimer || input.hasDirtyItems || input.hasPendingDeletes || input.hasDirtyChunks;
  return {
    flushLocalItems: input.hasPendingLocalItems || input.hasDirtyItems,
    flushLocalProf: input.hasPendingLocalProf || input.hasUiSyncTimer,
    markProfDirty: input.isCloudUser && input.hasUiSyncTimer,
    flushChunksNow: canCloud && input.chunkStorageEnabled && hasCol,
    flushLegacyNow: canCloud && !input.chunkStorageEnabled && (input.hasLegacyTimers || input.hasDirtyItems || input.hasPendingDeletes),
    flushProfCloudNow: canCloud && (input.hasDirtyProf || input.hasUiSyncTimer) && !(input.chunkStorageEnabled && hasCol),
    shouldWarnBeforeUnload: input.isCloudUser && (input.inFlightCloudOps > 0 || hasCol || input.hasDirtyProf || input.hasUiSyncTimer || input.hasLegacyTimers)
  };
}

function flushOnPageExit(reason = 'hidden') {
  if (!user || !isCurrentStorageSession() || isAccountDeletionInProgress()) return;
  const plan = buildCurrentExitFlushPlan();
  if (plan.markProfDirty && user && !user.isLocal) {
    try { localStorage.setItem('profDirty_' + user.uid, '1'); } catch (e) {}
  }
  // 1. Запускаем локальное сохранение до отправки в облако.
  if (plan.flushLocalItems && typeof flushLocalItemsNow === 'function') {
    flushLocalItemsNow(false, true);
  }
  if (plan.flushLocalProf && typeof profSaveLocal === 'function') {
    profSaveLocal(true);
  }

  // 2. Дедуплицируем сетевую отправку, когда браузер подряд стреляет visibilitychange(hidden) + pagehide
  const now = Date.now();
  if (now - _lastPageExitCloudFlushAt < 400) return;

  let dispatchedCloud = false;
  if (plan.flushChunksNow) {
    dispatchedCloud = true;
    if (typeof _chunkSyncTimer !== 'undefined' && _chunkSyncTimer) {
      clearTimeout(_chunkSyncTimer);
      _chunkSyncTimer = 0;
    }
    if (typeof flushPendingCloudChanges === 'function') {
      flushPendingCloudChanges(false).catch(() => {});
    } else if (typeof scheduleChunkCloudSync === 'function') {
      scheduleChunkCloudSync(true).catch(() => {});
    }
  } else if (plan.flushLegacyNow) {
    dispatchedCloud = true;
    if (_cloudSaveTimers.size) {
      const pendingFlush = [];
      _cloudSaveTimers.forEach((entry, docId) => {
        clearTimeout(entry.timer);
        const it = items.find(x => getCloudDocId(x) === docId);
        if (it) {
          it.dirty = true;
          if (!it._noteVariants?.length) pendingFlush.push(it);
        }
        entry.resolve();
      });
      _cloudSaveTimers.clear();
      if (pendingFlush.length && user && !user.isLocal) {
        const exitSession = _cloudSessionToken;
        const committedTs = new Map(pendingFlush.map(it => [String(it.id), Number(it.updatedAt || 0)]));
        const flushBatches = (typeof KirokuEngine !== 'undefined' && KirokuEngine.splitOperationsIntoBatches)
          ? KirokuEngine.splitOperationsIntoBatches(pendingFlush, 350)
          : [pendingFlush];
        (async () => {
          try {
            for (const slice of flushBatches) {
              if (exitSession !== _cloudSessionToken || isCloudWriteBlocked()) return;
              const b = writeBatch(db);
              slice.forEach(it => {
                const { docId, payload } = prepareTitleForCloud(it, user.uid);
                b.set(doc(db, 'items', docId), payload);
              });
              await track(b.commit());
              if (exitSession !== _cloudSessionToken) return;
              slice.forEach(it => {
                const ts = committedTs.get(String(it.id));
                const canClear = (typeof KirokuEngine !== 'undefined' && KirokuEngine.shouldClearDirtyAfterCommit)
                  ? KirokuEngine.shouldClearDirtyAfterCommit(it.updatedAt, ts)
                  : Number(it.updatedAt || 0) === Number(ts || 0);
                if (canClear && !it._noteVariants?.length) delete it.dirty;
              });
              window.invalidateDirtyItemsCache?.();
            }
            if (typeof flushLocalItemsNow === 'function') flushLocalItemsNow(false);
          } catch (err) {
            if (typeof handleCloudError === 'function') handleCloudError(err, true);
          }
        })();
      }
    }
    if (typeof flushPendingCloudChanges === 'function') {
      flushPendingCloudChanges(false).catch(() => {});
    }
  }

  if (plan.flushProfCloudNow) {
    dispatchedCloud = true;
    if (typeof flushPendingUiProfileSync === 'function' && typeof hasPendingUiProfileSync === 'function' && hasPendingUiProfileSync()) {
      flushPendingUiProfileSync().catch(() => {});
    } else if (typeof profCloud === 'function') {
      profCloud(false).catch(() => {});
    }
  }
  if (dispatchedCloud) _lastPageExitCloudFlushAt = now;
}

window.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    flushOnPageExit('visibilitychange');
  } else {
    scheduleLocalTabRefresh();
  }
});

window.addEventListener('pagehide', () => {
  flushOnPageExit('pagehide');
});

window.addEventListener('beforeunload', e => {
  const plan = buildCurrentExitFlushPlan();
  if (plan.markProfDirty && user && !user.isLocal) {
    try { localStorage.setItem('profDirty_' + user.uid, '1'); } catch (err) {}
  }
  if (plan.flushLocalItems && typeof flushLocalItemsNow === 'function') {
    flushLocalItemsNow(false, true);
  }
  if (plan.flushLocalProf && typeof profSaveLocal === 'function') {
    profSaveLocal(true);
  }
  if (plan.shouldWarnBeforeUnload) {
    flushOnPageExit('beforeunload');
    e.preventDefault();
    e.returnValue = '';
  }
});

if ($('restoreSafetyBackupBtn')) {
  $('restoreSafetyBackupBtn').onclick = async () => {
    const session = _cloudSessionToken;
    if (!(await uiActionConfirm(getDataActionDialogCfg('restoreSafetyBackup'))) || session !== _cloudSessionToken) return;
    const safetyKey = getUidStorageKey('safetyBackup');
    const localKey = getUidStorageKey('items');
    const pool = (await idbVault.get(safetyKey)) || (await idbVault.get(localKey)) || loadLocalItems();
    if (session !== _cloudSessionToken) return;
    if (!Array.isArray(pool) || !pool.length) {
      return toast('В локальном кэше этого браузера резервных записей не найдено', true);
    }
    const candidates = KirokuEngine.buildFullBackupPayload({ items: pool }).items.map(prepareImportItem);
    await previewAndExecuteImport(candidates, 'Страховочная копия браузера', '', false, null, { cache: true, total: pool.length });
  };
}

window.addEventListener('popstate', e => {
  if (window._ignoreNextModalPopState) {
    window._ignoreNextModalPopState = false;
    return;
  }
  if (!user || (e.state && e.state.session !== navigationSession)) return;
  _suppressHistoryPush = true;
  try {
    if ($('posterLightboxModal')?.classList.contains('open')) {
      closePosterLightbox();
      return;
    }
    if ($('qaFloatMenu')?.classList.contains('open')) {
      closeQuickAddStatusMenu();
      return;
    }
    const openMod = [...document.querySelectorAll('.modal')].find(m => m.style.display && m.style.display !== 'none');
    if (openMod && (!e.state || !e.state.modal)) {
      closeAll(true);
      return;
    }
    const savedUi = (e.state && (e.state.uiState || (e.state.histId && _historyUiStateMap.get(e.state.histId)))) || null;
    if (e.state && e.state.fullPage && e.state.titleKey) {
      const targetItem = _fullPageHistoryItems.get(e.state.titleKey) || items.find(i => String(i.id) === String(e.state.titleKey));
      if (targetItem && (!KirokuEngine.hasManualOrigin(targetItem) || items.some(it =>
        String(it.id) === String(targetItem.id) && KirokuEngine.hasManualOrigin(it)))) {
        openFullTitlePage(targetItem, true, { instantScroll: true, restoreUi: savedUi });
        return;
      }
    }
    if ($('titlePageView')?.style.display === 'block') {
      $('titlePageView').style.display = 'none';
    }
    const targetTab = (e.state && e.state.tab) || document.querySelector('#mainTabs .tab.on')?.dataset.v || 'catalog';
    applyMainTabView(targetTab, true, { preserveScroll: true });
    if (targetTab === 'catalog' && e.state && e.state.catalogSnap && typeof restoreCatalogHistorySnapshot === 'function') {
      restoreCatalogHistorySnapshot(e.state.catalogSnap);
    } else if (targetTab === 'catalog' && window._cgInCreatorView) {
      window._cgInCreatorView = false;
      window._cgCurrentCreator = null;
      if (typeof renderCatalogActiveChipsBar === 'function') renderCatalogActiveChipsBar();
      if (typeof cgLoad === 'function') cgLoad(true);
    } else if (targetTab === 'collection' && e.state && e.state.collectionSnap && typeof restoreCollectionHistorySnapshot === 'function') {
      restoreCollectionHistorySnapshot(e.state.collectionSnap, savedUi?.collectionLimit);
      const layout = savedUi?.collectionLayout;
      if (layout && layout.width === grid.clientWidth) {
        Array.from(grid.children).forEach((card, index) => {
          const height = layout.heights[index];
          if (height > 0) card.style.containIntrinsicBlockSize = 'auto ' + height + 'px';
        });
      }
    }
    if (savedUi && savedUi.favCharsOpen && targetTab === 'collection' && typeof openFavCharsTab === 'function') {
      openFavCharsTab();
    }
    if (savedUi && Number(savedUi.scrollY) > 0) {
      const top = Number(savedUi.scrollY);
      if (targetTab === 'collection' && !savedUi.favCharsOpen) {
        restoreCollectionScroll(top, e.state?.histId);
      } else {
        requestAnimationFrame(() => window.scrollTo(0, top));
      }
    }
  } finally {
    _suppressHistoryPush = false;
  }
});

// Плавающая кнопка «Наверх ↑» для длинных лент (Каталог, Моя коллекция, Профиль, Полная страница)
{
  const stBtn = $('scrollTopBtn');
  if (stBtn) {
    let _stTick = false;
    const updateScrollTopBtn = () => {
      _stTick = false;
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      stBtn.classList.toggle('show', y > 500);
    };
    window.addEventListener('scroll', () => {
      if (!_stTick) {
        _stTick = true;
        requestAnimationFrame(updateScrollTopBtn);
      }
    }, { passive: true });
    stBtn.onclick = () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    updateScrollTopBtn();
  }
}

// Мобильная горизонтальная навигация свайпом между 3 главными вкладками (Каталог ↔ Моя коллекция ↔ Профиль)
{
  let _tabSwipeStart = null;
  const findHorizontalScroller = target => {
    let cur = target;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (cur.nodeType === 1) {
        if (cur.classList && (cur.classList.contains('jutsu-track') || cur.classList.contains('cg-hero-track') || cur.classList.contains('hyb-status-tabs') || cur.classList.contains('tp-mob-tabs'))) {
          return cur;
        }
        const st = getComputedStyle(cur);
        if ((st.overflowX === 'auto' || st.overflowX === 'scroll') && cur.scrollWidth > cur.clientWidth) {
          return cur;
        }
      }
      cur = cur.parentElement;
    }
    return null;
  };
  const isMainSwipeAllowedNow = target => {
    if (window.innerWidth > 768) return false;
    if (!user) return false;
    const authScr = $('authScreen');
    if (authScr && getComputedStyle(authScr).display !== 'none') return false;
    if ($('titlePageView')?.style.display === 'block') return false;
    if (document.documentElement.classList.contains('modal-open')) return false;
    if (document.body.classList.contains('selmode')) return false;
    if ($('posterLightboxModal')?.classList.contains('open')) return false;
    if ($('qaFloatMenu')?.classList.contains('open') || $('accMenu')?.classList.contains('open')) return false;
    if ($('cgModeSheetBackdrop')?.style.display === 'flex') return false;
    if (document.querySelector('#cgFilters.fopen, .cat-dd-wrap.open, .toolbar-more-pop.open, .pick-menu-pop.open, .hyb-more-pop.open')) return false;
    if (!target || !target.closest) return false;
    if (target.closest('input, textarea, select, [contenteditable], #selbar, #gridSizes, .cg-hero-wrap, .jutsu-track')) return false;
    if (findHorizontalScroller(target)) return false;
    return true;
  };
  document.addEventListener('touchstart', e => {
    _tabSwipeStart = null;
    if (!e.touches || e.touches.length !== 1) return;
    if (!isMainSwipeAllowedNow(e.target)) return;
    _tabSwipeStart = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      t: Date.now()
    };
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (_tabSwipeStart && (!e.touches || e.touches.length !== 1)) {
      _tabSwipeStart = null;
    }
  }, { passive: true });
  document.addEventListener('touchcancel', () => {
    _tabSwipeStart = null;
  }, { passive: true });
  document.addEventListener('touchend', e => {
    if (!_tabSwipeStart) return;
    const st = _tabSwipeStart;
    _tabSwipeStart = null;
    if (!e.changedTouches || e.changedTouches.length !== 1) return;
    if (!isMainSwipeAllowedNow(e.target)) return;
    const dx = e.changedTouches[0].clientX - st.x;
    const dy = e.changedTouches[0].clientY - st.y;
    const dt = Date.now() - st.t;
    const curTab = document.querySelector('#mainTabs .tab.on')?.dataset.v || 'catalog';
    const res = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveSwipeNextMainTab === 'function')
      ? KirokuEngine.resolveSwipeNextMainTab(curTab, dx, dy, dt)
      : null;
    if (res && res.shouldSwitch && res.nextTab) {
      applyMainTabView(res.nextTab, false, { resetToHome: false });
    }
  }, { passive: true });
}
