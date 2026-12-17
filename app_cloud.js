// === ЧАСТЬ 1B: Облачная синхронизация, очереди, восстановление и авторизация (app_cloud.js) ===
let _accountDeletionInProgress = false;
const isAccountDeletionInProgress = () => Boolean(_accountDeletionInProgress);
const endAccountDeletionSuspension = () => { _accountDeletionInProgress = false; };
const _explicitEmptyDeleteUids = new Set();

function isQuotaError(err) {
  if (!err) return false;
  const code = String(err.code || '').toLowerCase();
  const msg = String(err.message || err || '').toLowerCase();
  return code.includes('resource-exhausted') || /resource[-_ ]?exhausted|quota exceeded|daily usage limit/i.test(msg);
}

function isNetworkError(err) {
  if (!err) return false;
  const code = String(err.code || '').toLowerCase();
  const msg = String(err.message || err || '').toLowerCase();
  return ['unavailable', 'deadline-exceeded', 'aborted'].some(c => code.includes(c)) || /offline|network|failed to get document because the client is offline/i.test(msg);
}

function getQuotaStorageKey(forUid) {
  return 'cloudQuotaUntil_' + (forUid || (user && user.uid) || 'anon');
}

function loadQuotaCooldownForUid(forUid) {
  try {
    const until = Number(localStorage.getItem(getQuotaStorageKey(forUid)) || 0);
    if (until > Date.now()) {
      cloudQuotaBlockedUntil = until;
      cloudAccessError = 'resource-exhausted';
      syncBad = true;
      return until;
    }
    if (until) localStorage.removeItem(getQuotaStorageKey(forUid));
  } catch (e) {}
  cloudQuotaBlockedUntil = 0;
  return 0;
}

function isCloudQuotaBlocked() {
  if (cloudQuotaBlockedUntil && Date.now() < cloudQuotaBlockedUntil) return true;
  if (cloudQuotaBlockedUntil && Date.now() >= cloudQuotaBlockedUntil) {
    cloudQuotaBlockedUntil = 0;
    try { localStorage.removeItem(getQuotaStorageKey()); } catch (e) {}
  }
  return false;
}

function isCloudWriteBlocked() {
  return !user || user.isLocal || Boolean(window.__FIREBASE_OFFLINE_FALLBACK) || !navigator.onLine || !auth.currentUser || isCloudQuotaBlocked();
}

function getPendingDeletesKey(forUid) {
  return 'pendingCloudDeletes_' + (forUid || (user && user.uid) || 'local_user');
}

function getPendingDeletes(forUid) {
  try {
    const arr = JSON.parse(localStorage.getItem(getPendingDeletesKey(forUid)) || '[]');
    return Array.isArray(arr) ? arr.filter(Boolean).map(String) : [];
  } catch (e) { return []; }
}

function setPendingDeletes(ids, forUid) {
  const clean = [...new Set((ids || []).filter(Boolean).map(String))];
  const key = getPendingDeletesKey(forUid);
  try {
    if (clean.length) localStorage.setItem(key, JSON.stringify(clean));
    else localStorage.removeItem(key);
  } catch (e) {}
  idbVault.set(key, clean);
  return clean;
}

function addPendingDeletes(docIds, forUid) {
  if (!docIds || !docIds.length) return;
  const cur = getPendingDeletes(forUid);
  setPendingDeletes([...cur, ...docIds], forUid);
}

function removePendingDeletes(docIds, forUid) {
  if (!docIds || !docIds.length) return;
  const rm = new Set(docIds.map(String));
  setPendingDeletes(getPendingDeletes(forUid).filter(id => !rm.has(String(id))), forUid);
}

async function hydratePendingDeletesFromIdb(forUid) {
  const uid = forUid || (user && user.uid) || '';
  if (!uid || uid === 'local_user') return [];
  try {
    const idbList = await idbVault.get(getPendingDeletesKey(uid));
    if (Array.isArray(idbList) && idbList.length) {
      const merged = setPendingDeletes([...getPendingDeletes(uid), ...idbList], uid);
      return merged;
    }
  } catch (e) {}
  return getPendingDeletes(uid);
}

function getCloudSyncMetaKey(forUid) {
  return 'cloudSyncMeta_' + (forUid || (user && user.uid) || 'anon');
}

function getCloudSyncMeta(forUid) {
  try {
    const raw = JSON.parse(localStorage.getItem(getCloudSyncMetaKey(forUid)) || '{}');
    return (raw && typeof raw === 'object') ? raw : {};
  } catch (e) { return {}; }
}

function setCloudSyncMeta(patch, forUid) {
  const key = getCloudSyncMetaKey(forUid);
  const next = { ...getCloudSyncMeta(forUid), ...(patch || {}) };
  try { localStorage.setItem(key, JSON.stringify(next)); } catch (e) {}
  idbVault.set(key, next);
  return next;
}

let _pendingAutoRetryTimer = 0;
let _pendingAutoRetryCount = 0;
let _pendingAutoRetryUid = '';

function resetPendingQueueAutoRetry() {
  clearTimeout(_pendingAutoRetryTimer);
  _pendingAutoRetryTimer = 0;
  _pendingAutoRetryCount = 0;
  _pendingAutoRetryUid = '';
}

function schedulePendingQueueAutoRetry(forUid) {
  const uid = forUid || (user && !user.isLocal ? user.uid : '');
  if (!uid || !user || user.isLocal || user.uid !== uid) return;
  if (_pendingAutoRetryTimer && _pendingAutoRetryUid === uid) return;

  const pendingCounts = getUnsyncedPendingCounts();
  const hasTransientError = Boolean(syncBad || cloudAccessError === 'timeout' || cloudAccessError === 'unavailable');
  const plan = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.computePendingAutoRetryPlan === 'function')
    ? KirokuEngine.computePendingAutoRetryPlan({
        isCloudUser: Boolean(user && !user.isLocal),
        isOnline: navigator.onLine,
        isOfflineFallback: Boolean(window.__FIREBASE_OFFLINE_FALLBACK),
        isQuotaBlocked: isCloudQuotaBlocked(),
        isInitialSyncPending: needsInitialCloudSync(uid),
        hasPendingChanges: pendingCounts.total > 0,
        hasTransientError,
        attemptCount: _pendingAutoRetryUid === uid ? _pendingAutoRetryCount : 0
      })
    : { shouldSchedule: false, delayMs: 0, nextAttempt: 0 };

  if (!plan.shouldSchedule) return;
  clearTimeout(_pendingAutoRetryTimer);
  _pendingAutoRetryUid = uid;
  _pendingAutoRetryCount = plan.nextAttempt;
  const sessionToken = _cloudSessionToken;
  _pendingAutoRetryTimer = setTimeout(async () => {
    _pendingAutoRetryTimer = 0;
    if (!user || user.isLocal || user.uid !== uid || sessionToken !== _cloudSessionToken) return;
    if (!navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK || isCloudQuotaBlocked()) return;
    const latestPending = getUnsyncedPendingCounts();
    if (latestPending.total === 0 && !syncBad && cloudAccessError !== 'timeout' && cloudAccessError !== 'unavailable') {
      resetPendingQueueAutoRetry();
      return;
    }
    await reconcileAndFlushCloudOnResume(uid, sessionToken, 'online', 0);
    const stillPending = getUnsyncedPendingCounts();
    if (stillPending.total === 0 && !syncBad && !cloudAccessError) {
      resetPendingQueueAutoRetry();
    } else if (navigator.onLine && !isCloudQuotaBlocked() && !window.__FIREBASE_OFFLINE_FALLBACK) {
      schedulePendingQueueAutoRetry(uid);
    }
  }, plan.delayMs);
}

function clearCloudErrorState(forUid) {
  cloudAccessError = '';
  syncBad = false;
  cloudQuotaBlockedUntil = 0;
  _quotaToastShown = false;
  resetPendingQueueAutoRetry();
  try { localStorage.removeItem(getQuotaStorageKey(forUid)); } catch (e) {}
  setSync();
}

function getActiveCloudRetryConfig() {
  if (typeof window.getCloudRetrySettings === 'function') return window.getCloudRetrySettings();
  const base = { initialRetryDelaysMs: INITIAL_CLOUD_RETRY_DELAYS_MS, quotaCooldownMs: CLOUD_QUOTA_COOLDOWN_MS };
  return (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveActiveCloudRetryConfig === 'function')
    ? KirokuEngine.resolveActiveCloudRetryConfig(k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, base)
    : { ...base, waitUntilResetHour: true, resetHourMode: 'pacific', resetHourMsk: 11 };
}

function handleCloudError(err, silent = false) {
  if (!err) return;
  if (isQuotaError(err)) {
    const retryCfg = getActiveCloudRetryConfig();
    const quotaPlan = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveQuotaBlockedUntilMs === 'function')
      ? KirokuEngine.resolveQuotaBlockedUntilMs({ nowMs: Date.now(), settings: retryCfg, fallbackCooldownMs: retryCfg.quotaCooldownMs })
      : { blockedUntilMs: Date.now() + (retryCfg.quotaCooldownMs || CLOUD_QUOTA_COOLDOWN_MS), mode: 'cooldown', labelMsk: '' };
    cloudAccessError = 'resource-exhausted';
    syncBad = true;
    cloudQuotaBlockedUntil = quotaPlan.blockedUntilMs;
    try { localStorage.setItem(getQuotaStorageKey(), String(cloudQuotaBlockedUntil)); } catch (e) {}
    _cloudBannerDismissedKey = '';
    resetPendingQueueAutoRetry();
    clearTimeout(_initialCloudRetryTimer);
    _initialCloudRetryTimer = 0;
    setSync();
    if (!silent && !_quotaToastShown) {
      _quotaToastShown = true;
      const waitMsg = quotaPlan.mode === 'until_reset' && quotaPlan.labelMsk
        ? `Повторы отключены до сброса квоты (~${quotaPlan.labelMsk}). `
        : `Повтор через ~${Math.max(1, Math.round((retryCfg.quotaCooldownMs || CLOUD_QUOTA_COOLDOWN_MS) / 60000))} мин. `;
      toast(`Дневной лимит Firebase исчерпан. ${waitMsg}Все изменения сохраняются локально в браузере.`, true);
    }
    return;
  }
  const errCode = String(err?.code || '').toLowerCase();
  if (errCode.includes('deadline-exceeded') && navigator.onLine) {
    cloudAccessError = 'timeout';
    syncBad = true;
    setSync();
    schedulePendingQueueAutoRetry();
    if (!silent) {
      toast('Сервер Firebase отвечает слишком долго. Изменения сохранены локально — повторим автоматически.', true);
    }
    return;
  }
  if (isNetworkError(err) || !navigator.onLine) {
    cloudAccessError = 'unavailable';
    syncBad = true;
    setSync();
    if (navigator.onLine) schedulePendingQueueAutoRetry();
    return;
  }
  cloudAccessError = err?.code || err?.message || 'error';
  syncBad = true;
  setSync();
  if (!silent) {
    toast('Ошибка облака (' + cloudAccessError + '). Изменения сохранены локально.', true);
  }
}

const _dirtyCountCache = {
  valid: false,
  itemsRef: null,
  itemsLen: -1,
  count: 0,
  recomputeCalls: 0,
  cacheHits: 0
};
let _lastAccountBadgeEl = null;
let _lastSyncIndicatorEl = null;
let _lastSyncIndicatorSig = '';
let _lastCloudBannerEl = null;
let _lastCloudBannerSig = '';
let _syncDomRenderCount = 0;
let _bannerDomRenderCount = 0;

function invalidateDirtyItemsCache() {
  _dirtyCountCache.valid = false;
}
window.invalidateDirtyItemsCache = invalidateDirtyItemsCache;

function getSyncRenderDiagnostics() {
  return {
    dirtyCacheValid: _dirtyCountCache.valid,
    dirtyCacheCount: _dirtyCountCache.count,
    dirtyRecomputeCalls: _dirtyCountCache.recomputeCalls,
    dirtyCacheHits: _dirtyCountCache.cacheHits,
    syncDomRenderCount: _syncDomRenderCount,
    bannerDomRenderCount: _bannerDomRenderCount,
    lastSyncIndicatorSig: _lastSyncIndicatorSig,
    lastCloudBannerSig: _lastCloudBannerSig
  };
}

const updateAccountBadge = () => {
  const b = $('accountBadge');
  if (!b) return;
  // Приватность в шапке: никогда не показываем email-адрес пользователя в верхней панели
  if (_lastAccountBadgeEl === b && b.style.display === 'none' && b.textContent === '') return;
  _lastAccountBadgeEl = b;
  b.textContent = '';
  b.style.display = 'none';
};

function getUnsyncedPendingCounts(opts = {}) {
  const forceFresh = Boolean(opts && opts.fresh);
  let dirtyItems;
  if (!forceFresh && _dirtyCountCache.valid && _dirtyCountCache.itemsRef === items && _dirtyCountCache.itemsLen === items.length) {
    dirtyItems = _dirtyCountCache.count;
    _dirtyCountCache.cacheHits++;
  } else {
    dirtyItems = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.countDirtyItemsPure === 'function')
      ? KirokuEngine.countDirtyItemsPure(items)
      : items.reduce((acc, x) => acc + (x && x.dirty ? 1 : 0), 0);
    _dirtyCountCache.valid = true;
    _dirtyCountCache.itemsRef = items;
    _dirtyCountCache.itemsLen = items.length;
    _dirtyCountCache.count = dirtyItems;
    _dirtyCountCache.recomputeCalls++;
  }
  const isCloud = Boolean(user && !user.isLocal);
  const pendingDeletes = isCloud ? getPendingDeletes(user.uid).length : 0;
  let dirtyProf = false;
  let dirtyChunks = false;
  try {
    dirtyProf = Boolean(isCloud && localStorage.getItem('profDirty_' + user.uid) === '1');
    dirtyChunks = Boolean(isCloud && localStorage.getItem('colChunksDirty_' + user.uid) === '1');
  } catch (e) {}
  const uiSyncPending = Boolean(isCloud && typeof hasPendingUiProfileSync === 'function' && hasPendingUiProfileSync());
  const effDirtyProf = Boolean(dirtyProf || uiSyncPending);
  const extraChunkMarker = (dirtyChunks && dirtyItems === 0 && pendingDeletes === 0) ? 1 : 0;
  return {
    dirtyItems,
    pendingDeletes,
    dirtyProf: effDirtyProf,
    dirtyChunks,
    total: dirtyItems + pendingDeletes + (effDirtyProf ? 1 : 0) + extraChunkMarker
  };
}

async function triggerOneClickPendingFlush() {
  if (!user || user.isLocal) return false;
  resetPendingQueueAutoRetry();
  const needServerRecovery = !isInitialCloudSyncDone(user.uid)
    || isInitialCloudSyncBlocked(user.uid)
    || cloudAccessError === 'unavailable'
    || cloudAccessError === 'timeout';
  if (needServerRecovery && typeof window.forceCloudSyncNow === 'function') {
    return window.forceCloudSyncNow(true);
  }
  if (typeof flushPendingCloudChanges === 'function') {
    const ok = await flushPendingCloudChanges(true);
    if (ok) return true;
  }
  if (typeof window.forceCloudSyncNow === 'function') {
    return window.forceCloudSyncNow(true);
  }
  return false;
}

function renderCloudStatusBanner(precomputedPending = null) {
  const box = $('cloudStatusBanner');
  if (!box) return;
  const pending = precomputedPending || (user ? getUnsyncedPendingCounts() : { dirtyItems: 0, pendingDeletes: 0, dirtyProf: false, dirtyChunks: false, total: 0 });
  const pendingBreakdown = (user && pending.total > 0 && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatPendingQueueBreakdownRu === 'function')
    ? KirokuEngine.formatPendingQueueBreakdownRu(pending)
    : '';
  const isAuthOrInitialLoading = Boolean(
    user && !user.isLocal
    && (isInitialCloudLoading || ((!_authStateResolved || _activatingCloudSessionUid === user.uid) && !isInitialCloudSyncDone(user.uid) && !window.__FIREBASE_OFFLINE_FALLBACK && navigator.onLine && !cloudAccessError && !isCloudQuotaBlocked() && !isInitialCloudSyncBlocked(user.uid)))
  );
  const canFlush = typeof window.forceCloudSyncNow === 'function';
  const canBackup = typeof window.exportData === 'function';

  const bannerState = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveCloudStatusBannerState === 'function')
    ? KirokuEngine.resolveCloudStatusBannerState({
        hasUser: Boolean(user),
        isLocal: Boolean(user && user.isLocal),
        isAuthOrInitialLoading,
        cloudAccessError,
        isQuotaBlocked: isCloudQuotaBlocked(),
        cloudQuotaBlockedUntil,
        isOfflineFallback: Boolean(window.__FIREBASE_OFFLINE_FALLBACK),
        isOnline: Boolean(navigator.onLine),
        itemsCount: items.length,
        pendingTotal: pending.total,
        pendingBreakdown,
        dismissedKey: _cloudBannerDismissedKey,
        canFlush,
        canBackup,
        nowMs: Date.now()
      })
    : { visible: false, mode: '', dismissKey: '', title: '', desc: '', showFlush: false, showRetry: false, showBackup: false, showDismiss: false, renderSig: 'hidden' };

  if (_lastCloudBannerEl === box && _lastCloudBannerSig === bannerState.renderSig) {
    return;
  }
  _lastCloudBannerEl = box;
  _lastCloudBannerSig = bannerState.renderSig;
  _bannerDomRenderCount++;

  if (!bannerState.visible) {
    box.style.display = 'none';
    if (box.childElementCount > 0 || (Array.isArray(box.children) && box.children.length > 0)) box.replaceChildren();
    return;
  }

  box.className = 'cloud-status-banner ' + bannerState.mode;
  box.style.display = 'flex';
  const body = el('div', 'cloud-banner-body');
  body.append(el('div', 'cloud-banner-title', bannerState.title), el('div', 'cloud-banner-desc', bannerState.desc));

  const actions = el('div', 'cloud-banner-actions');
  if (bannerState.showFlush) {
    const bFlush = el('button', 'btn', '☁ Отправить сейчас');
    bFlush.type = 'button';
    bFlush.onclick = () => triggerOneClickPendingFlush();
    actions.append(bFlush);
  }
  if (bannerState.showRetry) {
    const bRetry = el('button', 'btn', '↻ Повторить');
    bRetry.type = 'button';
    bRetry.onclick = () => {
      resetPendingQueueAutoRetry();
      window.forceCloudSyncNow(true);
    };
    actions.append(bRetry);
  }
  if (bannerState.showBackup) {
    const bExp = el('button', 'btn btn-s', '⬇ Скачать бэкап');
    bExp.type = 'button';
    bExp.onclick = () => window.exportData();
    actions.append(bExp);
  }
  if (bannerState.showDismiss) {
    const bHide = el('button', 'btn btn-s', '✕ Скрыть');
    bHide.type = 'button';
    bHide.onclick = () => {
      _cloudBannerDismissedKey = bannerState.dismissKey;
      renderCloudStatusBanner();
    };
    actions.append(bHide);
  }
  box.replaceChildren(body, actions);
}

const setSync = () => {
  updateAccountBadge();
  const e = $('syncState');
  const pending = getUnsyncedPendingCounts();
  if (e) {
    const isAuthOrInitialLoading = Boolean(
      user && !user.isLocal
      && (isInitialCloudLoading || ((!_authStateResolved || _activatingCloudSessionUid === user.uid) && !isInitialCloudSyncDone(user.uid) && !window.__FIREBASE_OFFLINE_FALLBACK && navigator.onLine && !cloudAccessError && !isCloudQuotaBlocked() && !isInitialCloudSyncBlocked(user.uid)))
    );
    const pendingBreakdown = (pending.total > 0 && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatPendingQueueBreakdownRu === 'function')
      ? KirokuEngine.formatPendingQueueBreakdownRu(pending)
      : '';
    const lastSyncTs = (user && !user.isLocal) ? getLastCloudSyncTimestamp(user.uid) : 0;
    const lastSyncLabel = (lastSyncTs && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatLastActivityTimestampRu === 'function')
      ? KirokuEngine.formatLastActivityTimestampRu(lastSyncTs)
      : '';

    const uiState = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveSyncIndicatorState === 'function')
      ? KirokuEngine.resolveSyncIndicatorState({
          isLocal: Boolean(user && user.isLocal),
          isManualSyncActive: Boolean(_manualCloudSyncActive),
          isInitialLoading: isAuthOrInitialLoading,
          isOfflineFallback: Boolean(window.__FIREBASE_OFFLINE_FALLBACK),
          isOnline: Boolean(navigator.onLine),
          cloudAccessError,
          isQuotaBlocked: isCloudQuotaBlocked(),
          isSaving: Boolean(pend),
          pendingTotal: pending.total,
          pendingBreakdown,
          syncBad: Boolean(syncBad),
          lastSyncLabel
        })
      : {
          cls: pending.total > 0 ? 'sync warn clickable has-cnt' : 'sync clickable',
          icon: pending.total > 0 ? '⏳' : '☁',
          label: pending.total > 0 ? `Отправить (${pending.total})` : 'Синхронизировано',
          mobileBadgeCount: pending.total,
          tooltip: 'Нажми для синхронизации с облаком',
          action: pending.total > 0 ? 'flush_pending' : 'force_sync'
        };

    const nextSig = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.buildSyncIndicatorRenderSignature === 'function')
      ? KirokuEngine.buildSyncIndicatorRenderSignature(uiState)
      : `${uiState.cls}|${uiState.icon}|${uiState.label}|${uiState.mobileBadgeCount}|${uiState.tooltip}|${uiState.action}`;
    const hasDomChildren = e.childElementCount > 0 || (Array.isArray(e.children) && e.children.length > 0);
    if (_lastSyncIndicatorEl !== e || _lastSyncIndicatorSig !== nextSig || !hasDomChildren) {
      _lastSyncIndicatorEl = e;
      _lastSyncIndicatorSig = nextSig;
      _syncDomRenderCount++;
      e.className = uiState.cls;
      e.title = uiState.tooltip;
      e.dataset.syncAction = uiState.action;
      e.setAttribute('role', 'button');
      e.setAttribute('tabindex', '0');
      e.setAttribute('aria-label', uiState.label);
      const children = [el('span', 'sync-ic', uiState.icon), el('span', 'sync-lbl', ' ' + uiState.label)];
      if (uiState.mobileBadgeCount > 0) {
        children.push(el('span', 'sync-cnt', String(uiState.mobileBadgeCount > 99 ? '99+' : uiState.mobileBadgeCount)));
      }
      e.replaceChildren(...children);
    }

    if (e.dataset.syncBound !== '1') {
      e.dataset.syncBound = '1';
      const handleSyncClick = () => {
        const curAction = String(e.dataset.syncAction || '');
        if (curAction === 'noop') return;
        if (curAction === 'flush_pending') {
          triggerOneClickPendingFlush();
          return;
        }
        if (curAction === 'force_sync' && user && !user.isLocal && typeof window.forceCloudSyncNow === 'function') {
          resetPendingQueueAutoRetry();
          window.forceCloudSyncNow(true);
          return;
        }
        _cloudBannerDismissedKey = '';
        renderCloudStatusBanner();
        const banner = $('cloudStatusBanner');
        if (banner && banner.style.display !== 'none') {
          banner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } else if (user && !user.isLocal && typeof window.forceCloudSyncNow === 'function') {
          window.forceCloudSyncNow(true);
        } else if (user && user.isLocal) {
          toast('Локальный режим: данные хранятся только в этом браузере.');
        }
      };
      e.onclick = handleSyncClick;
      e.onkeydown = ev => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          handleSyncClick();
        }
      };
    }
  }
  renderCloudStatusBanner(pending);
};

const CLOUD_OP_TIMEOUT_MS = 35000;
const CLOUD_READ_SDK_TIMEOUT_MS = 20000;
const CLOUD_REST_TIMEOUT_MS = 12000;

const withCloudTimeout = (p, timeoutMs = CLOUD_OP_TIMEOUT_MS, onLateSuccess = null) => {
  let timer = 0;
  let timedOut = false;
  const base = Promise.resolve(p);
  base.then(
    val => {
      if (timedOut && typeof onLateSuccess === 'function') {
        try { onLateSuccess(val); } catch (e) {}
      }
    },
    () => {}
  );
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      const err = new Error('Превышено время ожидания ответа Firestore');
      err.code = 'deadline-exceeded';
      reject(err);
    }, timeoutMs);
  });
  return Promise.race([base, timeoutPromise]).finally(() => {
    clearTimeout(timer);
  });
};

let _firestoreResetInFlight = null;
async function resetFirestoreNetworkTransport() {
  if (window.__FIREBASE_OFFLINE_FALLBACK || !navigator.onLine) return false;
  if (typeof disableNetwork !== 'function' || typeof enableNetwork !== 'function') return false;
  if (_firestoreResetInFlight) return _firestoreResetInFlight;
  _firestoreResetInFlight = (async () => {
    try {
      await withCloudTimeout(disableNetwork(db), 4000).catch(() => {});
      await withCloudTimeout(enableNetwork(db), 4000).catch(() => {});
      return true;
    } catch (e) {
      return false;
    } finally {
      _firestoreResetInFlight = null;
    }
  })();
  return _firestoreResetInFlight;
}

let _firestorePreferFastRest = false;

async function _firestoreRestFetch(url, method, body, timeoutMs = CLOUD_REST_TIMEOUT_MS, cachedToken = '', _retriedAuth = false, extraHeaders = null) {
  if (!navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK || !auth?.currentUser || typeof fetch !== 'function') return null;
  let token = String(cachedToken || '');
  if (!token) {
    try { token = await withCloudTimeout(auth.currentUser.getIdToken(_retriedAuth), 6000); } catch (e) { return null; }
  }
  if (!token) return null;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : 0;
  try {
    const headers = Object.assign({ Authorization: 'Bearer ' + token }, extraHeaders || {});
    const res = await fetch(url, { method, headers, body, signal: ctrl ? ctrl.signal : undefined });
    if (res.status === 401 && !_retriedAuth) {
      return await _firestoreRestFetch(url, method, body, timeoutMs, '', true, extraHeaders);
    }
    return res;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function readDocViaRestFallback(docId, timeoutMs = CLOUD_REST_TIMEOUT_MS, cachedToken = '') {
  const projectId = (firebaseConfig && firebaseConfig.projectId) || '';
  if (!docId || !projectId) return null;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/items/${encodeURIComponent(String(docId))}`;
  try {
    const res = await _firestoreRestFetch(url, 'GET', undefined, timeoutMs, cachedToken);
    if (!res) return null;
    if (res.status === 404) return { id: String(docId), exists: () => false, data: () => undefined, metadata: { fromCache: false } };
    if (res.status === 429) { const e = new Error('Firestore quota exceeded'); e.code = 'resource-exhausted'; throw e; }
    if (res.status === 403) { const e = new Error('Firestore permission denied'); e.code = 'permission-denied'; throw e; }
    if (!res.ok) return null;
    const raw = await res.json();
    const decoded = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.decodeFirestoreRestDocument === 'function')
      ? KirokuEngine.decodeFirestoreRestDocument(raw) : {};
    return { id: String(docId), exists: () => true, data: () => decoded, metadata: { fromCache: false } };
  } catch (err) {
    if (err && (err.code === 'resource-exhausted' || err.code === 'permission-denied')) throw err;
    return null;
  }
}

async function readDocsViaRestQuery(uid, timeoutMs = CLOUD_REST_TIMEOUT_MS, cachedToken = '') {
  const projectId = (firebaseConfig && firebaseConfig.projectId) || '';
  if (!uid || !projectId) return null;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents:runQuery`;
  const body = JSON.stringify({
    structuredQuery: {
      from: [{ collectionId: 'items' }],
      where: { fieldFilter: { field: { fieldPath: 'userId' }, op: 'EQUAL', value: { stringValue: String(uid) } } }
    }
  });
  try {
    const res = await _firestoreRestFetch(url, 'POST', body, timeoutMs, cachedToken, false, { 'Content-Type': 'application/json' });
    if (!res) return null;
    if (res.status === 429) { const e = new Error('Firestore quota exceeded'); e.code = 'resource-exhausted'; throw e; }
    if (res.status === 403) { const e = new Error('Firestore permission denied'); e.code = 'permission-denied'; throw e; }
    if (!res.ok) return null;
    const rows = await res.json();
    const docs = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.decodeFirestoreRestQueryResponse === 'function')
      ? KirokuEngine.decodeFirestoreRestQueryResponse(rows) : [];
    return { docs, metadata: { fromCache: false } };
  } catch (err) {
    if (err && (err.code === 'resource-exhausted' || err.code === 'permission-denied')) throw err;
    return null;
  }
}

// --- B10: Firebase Storage для пользовательских base64-обложек, аватаров и постеров ---
const CLOUD_STORAGE_UPLOAD_TIMEOUT_MS = 15000;
let _storageUploadBlockedUntil = 0;
let _storageUploadBlockedReason = '';
const _storageUrlCacheByUidFp = new Map();
let _profCloudChain = Promise.resolve();
let _lastCommittedProfStorageUrls = [];
let _legacyMediaMigrationUid = '';
let _legacyMediaMigrationTimer = 0;

function getFirebaseStorageBucket() {
  try {
    const b = (typeof window !== 'undefined' && window.__FIREBASE_CONFIG__?.storageBucket)
      || (typeof firebaseConfig !== 'undefined' && firebaseConfig?.storageBucket) || '';
    return String(b || '').trim();
  } catch (e) { return ''; }
}

function isStorageUploadBlocked() {
  return Date.now() < _storageUploadBlockedUntil;
}

async function _getStorageAuthHeaders(forceRefreshToken = false) {
  if (!auth || !auth.currentUser || typeof auth.currentUser.getIdToken !== 'function') return null;
  let token = '';
  try { token = await withCloudTimeout(auth.currentUser.getIdToken(Boolean(forceRefreshToken)), 6000); } catch (e) { return null; }
  if (!token) return null;
  const headers = { Authorization: 'Firebase ' + token };
  try {
    const appCheckInst = typeof window !== 'undefined' ? window.__FIREBASE_APP_CHECK_INSTANCE__ : null;
    if (appCheckInst && typeof appCheckInst.getToken === 'function') {
      const ac = await withCloudTimeout(appCheckInst.getToken(false), 1500);
      if (ac && ac.token) headers['X-Firebase-AppCheck'] = ac.token;
    }
  } catch (e) {}
  return headers;
}

async function _storageFetch(url, method, body, extraHeaders, timeoutMs = CLOUD_REST_TIMEOUT_MS, _retriedAuth = false) {
  if (!navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK || typeof fetch !== 'function') return null;
  const authHeaders = await _getStorageAuthHeaders(_retriedAuth);
  if (!authHeaders) return { status: 0, noToken: true };
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : 0;
  try {
    const headers = Object.assign(authHeaders, extraHeaders || {});
    const res = await fetch(url, { method, headers, body, signal: ctrl ? ctrl.signal : undefined });
    if (res.status === 401 && !_retriedAuth) {
      return await _storageFetch(url, method, body, extraHeaders, timeoutMs, true);
    }
    return res;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function uploadDataUrlToFirebaseStorage(uid, dataUrl, opts = {}) {
  if (isAccountDeletionInProgress()) return { ok: false, url: '', reason: 'deleting', transient: false };
  if (!uid || !user || user.isLocal || user.uid !== uid) return { ok: false, url: '', reason: 'no-user', transient: false };
  if (!navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK || isCloudQuotaBlocked()) return { ok: false, url: '', reason: 'offline', transient: true };
  if (isStorageUploadBlocked()) return { ok: false, url: '', reason: _storageUploadBlockedReason || 'blocked', transient: _storageUploadBlockedReason === 'quota' };
  const bucket = getFirebaseStorageBucket();
  if (!bucket || typeof KirokuEngine === 'undefined' || !KirokuEngine.isRasterBase64DataUrl?.(dataUrl, opts.minLength ?? 256)) {
    return { ok: false, url: '', reason: bucket ? 'not-raster-data-url' : 'unconfigured', transient: false };
  }
  const parsed = KirokuEngine.parseBase64ImageDataUrl(dataUrl);
  if (!parsed) return { ok: false, url: '', reason: 'invalid-data-url', transient: false };

  const fp = KirokuEngine.computeMediaFingerprintHex(dataUrl);
  const cacheKey = `${uid}:${fp}`;
  if (_storageUrlCacheByUidFp.has(cacheKey)) return { ok: true, url: _storageUrlCacheByUidFp.get(cacheKey), cached: true };

  const objectPath = KirokuEngine.buildFirebaseStorageMediaPath({ uid, kind: opts.kind || 'poster', itemId: opts.itemId ?? '', ext: parsed.ext, fingerprint: fp });
  if (!objectPath) return { ok: false, url: '', reason: 'bad-path', transient: false };

  let bytes;
  try { bytes = KirokuEngine.decodeBase64BodyToUint8Array(parsed.base64Body); } catch (e) { return { ok: false, url: '', reason: 'decode-error', transient: false }; }

  try {
    const uploadUrl = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket)}/o?uploadType=media&name=${encodeURIComponent(objectPath)}`;
    const res = await _storageFetch(uploadUrl, 'POST', bytes, { 'Content-Type': parsed.mimeType }, Number(opts.timeoutMs) || CLOUD_STORAGE_UPLOAD_TIMEOUT_MS);
    if (!res || res.noToken) return { ok: false, url: '', reason: res ? 'no-token' : 'offline', transient: true };
    if (res.status === 403 || res.status === 404) {
      _storageUploadBlockedReason = res.status === 404 ? 'bucket-not-found' : 'permission-denied';
      _storageUploadBlockedUntil = Date.now() + 10 * 60 * 1000;
      return { ok: false, url: '', reason: _storageUploadBlockedReason, transient: false };
    }
    if (res.status === 429) {
      _storageUploadBlockedReason = 'quota';
      _storageUploadBlockedUntil = Date.now() + 5 * 60 * 1000;
      return { ok: false, url: '', reason: 'quota', transient: true };
    }
    if (!res.ok) return { ok: false, url: '', reason: 'http-' + res.status, transient: true };
    const meta = await res.json().catch(() => ({}));
    const finalUrl = KirokuEngine.extractStorageDownloadUrlFromMeta(meta, bucket, objectPath);
    if (!finalUrl) return { ok: false, url: '', reason: 'empty-url', transient: true };
    _storageUploadBlockedUntil = 0;
    _storageUploadBlockedReason = '';
    if (_storageUrlCacheByUidFp.size > 400) _storageUrlCacheByUidFp.clear();
    _storageUrlCacheByUidFp.set(cacheKey, finalUrl);
    return { ok: true, url: finalUrl, path: meta?.name || objectPath };
  } catch (err) {
    return { ok: false, url: '', reason: 'network', transient: true };
  }
}

async function deleteFirebaseStorageObjectByUrlOrPath(uid, urlOrPath) {
  const bucket = getFirebaseStorageBucket();
  if (!uid || !urlOrPath || !bucket || typeof KirokuEngine === 'undefined') return false;
  let objectBucket = bucket;
  let objectPath = '';
  if (typeof urlOrPath === 'string' && urlOrPath.startsWith(`users/${uid}/`)) {
    objectPath = urlOrPath;
  } else {
    const info = KirokuEngine.extractFirebaseStorageObjectPath?.(String(urlOrPath), bucket);
    if (!info || !info.path.startsWith(`users/${uid}/`)) return false;
    objectBucket = info.bucket || bucket;
    objectPath = info.path;
  }
  try {
    const res = await _storageFetch(`https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(objectBucket)}/o/${encodeURIComponent(objectPath)}`, 'DELETE');
    return Boolean(res && !res.noToken && (res.ok || res.status === 404));
  } catch (e) { return false; }
}

async function listOwnedFirebaseStoragePathsViaRest(uid) {
  const bucket = getFirebaseStorageBucket();
  if (!uid || !bucket) return [];
  const prefix = `users/${uid}/`;
  const paths = [];
  let pageToken = '';
  try {
    for (let page = 0; page < 10; page++) {
      const url = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket)}/o?prefix=${encodeURIComponent(prefix)}&maxResults=500${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`;
      const res = await _storageFetch(url, 'GET');
      if (!res || res.noToken || !res.ok) break;
      const data = await res.json().catch(() => ({}));
      if (Array.isArray(data.items)) {
        data.items.forEach(entry => { if (entry && typeof entry.name === 'string' && entry.name.startsWith(prefix)) paths.push(entry.name); });
      }
      pageToken = String(data.nextPageToken || '').trim();
      if (!pageToken) break;
    }
  } catch (e) {}
  return paths;
}

async function deleteAllUserFirebaseStorageObjects(uid, itemsList = items, profObj = prof) {
  const bucket = getFirebaseStorageBucket();
  if (!uid || !bucket || !navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK) return 0;
  const knownPaths = KirokuEngine?.collectOwnedFirebaseStoragePaths?.(itemsList, profObj, uid, bucket) || [];
  const listedPaths = await listOwnedFirebaseStoragePathsViaRest(uid);
  const allPaths = [...new Set([...knownPaths, ...listedPaths])];
  if (!allPaths.length) return 0;
  let deleted = 0;
  let idx = 0;
  await Promise.all(Array.from({ length: Math.min(6, allPaths.length) }, async () => {
    while (idx < allPaths.length) {
      if (await deleteFirebaseStorageObjectByUrlOrPath(uid, allPaths[idx++])) deleted++;
    }
  }));
  return deleted;
}
window.deleteAllUserFirebaseStorageObjects = deleteAllUserFirebaseStorageObjects;

async function offloadProfileMediaToStorage(uid, targetProf = prof) {
  if (!uid || !targetProf || typeof targetProf !== 'object' || isAccountDeletionInProgress() || typeof KirokuEngine === 'undefined') {
    return { uploadedCount: 0, failedCount: 0, changed: false };
  }
  let uploadedCount = 0, failedCount = 0, changed = false;
  for (const job of [{ key: 'cover', kind: 'profile_cover' }, { key: 'avatar', kind: 'profile_avatar' }]) {
    const rawVal = targetProf[job.key];
    if (!KirokuEngine.isRasterBase64DataUrl?.(rawVal, 256)) continue;
    const res = await uploadDataUrlToFirebaseStorage(uid, rawVal, { kind: job.kind });
    if (res.ok && res.url) {
      uploadedCount++;
      if (targetProf[job.key] === rawVal) { targetProf[job.key] = res.url; changed = true; }
    } else failedCount++;
  }
  if (changed && targetProf === prof) {
    profSaveLocal(true);
    try { if (typeof profPaint === 'function') profPaint(); } catch (e) {}
  }
  return { uploadedCount, failedCount, changed };
}

async function offloadCollectionBase64MediaToStorage(uid, itemsSnapshot, opts = {}) {
  const list = Array.isArray(itemsSnapshot) ? itemsSnapshot : [];
  if (!uid || !list.length || isAccountDeletionInProgress() || typeof KirokuEngine === 'undefined' || !KirokuEngine.collectBase64MediaUploadTasks) {
    return { uploadedCount: 0, failedCount: 0, transientRemainingLargeCount: 0 };
  }
  const tasks = KirokuEngine.collectBase64MediaUploadTasks(list, 256);
  if (!tasks.length) return { uploadedCount: 0, failedCount: 0, transientRemainingLargeCount: 0 };

  const liveById = new Map();
  for (const li of (Array.isArray(opts.liveItems) ? opts.liveItems : [])) {
    if (li && li.id != null) liveById.set(String(li.id), li);
  }
  let uploadedCount = 0, failedCount = 0, transientRemainingLargeCount = 0, nextTaskIdx = 0;
  await Promise.all(Array.from({ length: Math.min(3, tasks.length) }, async () => {
    while (nextTaskIdx < tasks.length) {
      if (isAccountDeletionInProgress() || !user || user.isLocal || user.uid !== uid) return;
      const t = tasks[nextTaskIdx++];
      const res = await uploadDataUrlToFirebaseStorage(uid, t.raw, { kind: t.kind, itemId: t.item.id });
      if (res.ok && res.url) {
        uploadedCount++;
        KirokuEngine.applyUploadedMediaUrlToItems(t, res.url, liveById, 256);
      } else {
        failedCount++;
        if (res.transient && String(t.raw || '').length > 120000) transientRemainingLargeCount++;
      }
    }
  }));
  return { uploadedCount, failedCount, transientRemainingLargeCount };
}

function scheduleLegacyBase64MediaMigrationToStorage(uid) {
  if (!uid || _legacyMediaMigrationUid === uid || isAccountDeletionInProgress()) return;
  if (!user || user.isLocal || user.uid !== uid || !navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK) return;
  if (isCloudWriteBlocked() || isStorageUploadBlocked() || !getFirebaseStorageBucket() || typeof KirokuEngine === 'undefined') return;
  const hasProfMedia = KirokuEngine.isRasterBase64DataUrl?.(prof?.cover, 256) || KirokuEngine.isRasterBase64DataUrl?.(prof?.avatar, 256);
  const mediaItems = KirokuEngine.collectItemsWithRasterBase64Media?.(items, 256) || [];
  if (!hasProfMedia && !mediaItems.length) { _legacyMediaMigrationUid = uid; return; }

  clearTimeout(_legacyMediaMigrationTimer);
  _legacyMediaMigrationTimer = setTimeout(async () => {
    _legacyMediaMigrationTimer = 0;
    if (_legacyMediaMigrationUid === uid || isAccountDeletionInProgress()) return;
    if (!user || user.isLocal || user.uid !== uid || isCloudWriteBlocked() || isStorageUploadBlocked()) return;
    _legacyMediaMigrationUid = uid;
    try {
      if (hasProfMedia) await profCloud(false);
      if (mediaItems.length && user && !user.isLocal && user.uid === uid && !isCloudWriteBlocked() && !isStorageUploadBlocked()) {
        if (isChunkStorageEnabled()) await runSerializedChunkWrite(uid, items, { silent: true });
        else {
          for (const it of mediaItems.slice(0, 20)) {
            if (!user || user.isLocal || user.uid !== uid || isCloudWriteBlocked() || isStorageUploadBlocked()) break;
            await legacyCloudSaveSingleItemNowForMigration(uid, it);
          }
        }
      }
    } catch (e) {}
  }, 1500);
}

async function legacyCloudSaveSingleItemNowForMigration(uid, it) {
  if (!it || !uid || isAccountDeletionInProgress() || isCloudWriteBlocked()) return false;
  const mediaRes = await offloadCollectionBase64MediaToStorage(uid, [it], { liveItems: items });
  if (!mediaRes.uploadedCount) return false;
  const { payload } = prepareTitleForCloud(it, uid);
  await track(setDoc(doc(db, 'items', getCloudDocId(it)), payload));
  flushLocalItemsNow(false);
  return true;
}

function isColdUnavailableErr(err) {
  const c = String(err?.code || '').toLowerCase();
  const m = String(err?.message || '').toLowerCase();
  return c.includes('unavailable') || c.includes('failed-precondition') || /offline|failed to get document/i.test(m);
}

async function readDocResilient(docRef, forceServer = false, timeoutMs = CLOUD_READ_SDK_TIMEOUT_MS, opts = {}) {
  const onLateOk = () => {
    if (cloudAccessError === 'timeout' && !isCloudQuotaBlocked()) clearCloudErrorState();
  };
  const canRest = Boolean(forceServer && navigator.onLine && !window.__FIREBASE_OFFLINE_FALLBACK && auth.currentUser && docRef && docRef.id);
  const sdkRead = async () => {
    if (forceServer && navigator.onLine && typeof getDocFromServer === 'function') {
      return await withCloudTimeout(getDocFromServer(docRef), timeoutMs, onLateOk);
    }
    return await withCloudTimeout(getDoc(docRef), timeoutMs, onLateOk);
  };

  if (canRest && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.runHedgedCloudRead === 'function') {
    const hedgeDelayMs = (opts.fastRest || _firestorePreferFastRest) ? 0 : 750;
    const raced = await KirokuEngine.runHedgedCloudRead(
      sdkRead,
      () => readDocViaRestFallback(docRef.id, CLOUD_REST_TIMEOUT_MS, opts.token || ''),
      {
        hedgeDelayMs,
        isValidResult: snap => Boolean(snap)
      }
    );
    if (raced.winner === 'rest') {
      _firestorePreferFastRest = true;
      if (cloudAccessError === 'timeout' && !isCloudQuotaBlocked()) clearCloudErrorState();
    }
    return raced.result;
  }

  let lastErr = null;
  if (forceServer && navigator.onLine && typeof getDocFromServer === 'function') {
    try {
      return await withCloudTimeout(getDocFromServer(docRef), timeoutMs, onLateOk);
    } catch (srvErr) {
      lastErr = srvErr;
      const errCode = String(srvErr?.code || '').toLowerCase();
      if (!isColdUnavailableErr(srvErr) && !errCode.includes('deadline-exceeded')) throw srvErr;
    }
  }
  if (!lastErr) {
    try {
      return await withCloudTimeout(getDoc(docRef), timeoutMs, onLateOk);
    } catch (sdkErr) {
      lastErr = sdkErr;
    }
  }
  const lastCode = String(lastErr?.code || '').toLowerCase();
  if ((lastCode.includes('deadline-exceeded') || isColdUnavailableErr(lastErr)) && navigator.onLine && docRef && docRef.id) {
    const restSnap = await readDocViaRestFallback(docRef.id, CLOUD_REST_TIMEOUT_MS, opts.token || '');
    if (restSnap) {
      _firestorePreferFastRest = true;
      if (cloudAccessError === 'timeout' && !isCloudQuotaBlocked()) clearCloudErrorState();
      return restSnap;
    }
  }
  throw lastErr;
}

async function readDocsResilient(qRef, forceServer = false, timeoutMs = CLOUD_OP_TIMEOUT_MS, opts = {}) {
  const onLateOk = () => {
    if (cloudAccessError === 'timeout' && !isCloudQuotaBlocked()) clearCloudErrorState();
  };
  const restUid = String(opts.restUid || '').trim();
  const canRest = Boolean(forceServer && restUid && navigator.onLine && !window.__FIREBASE_OFFLINE_FALLBACK && auth.currentUser);
  const sdkQuery = async () => {
    if (forceServer && navigator.onLine && typeof getDocsFromServer === 'function') {
      return await withCloudTimeout(getDocsFromServer(qRef), timeoutMs, onLateOk);
    }
    return await withCloudTimeout(getDocs(qRef), timeoutMs, onLateOk);
  };

  if (canRest && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.runHedgedCloudRead === 'function') {
    const hedgeDelayMs = (opts.fastRest || _firestorePreferFastRest) ? 0 : 1200;
    const raced = await KirokuEngine.runHedgedCloudRead(
      sdkQuery,
      () => readDocsViaRestQuery(restUid, CLOUD_REST_TIMEOUT_MS, opts.token || ''),
      {
        hedgeDelayMs,
        isValidResult: snap => Boolean(snap && Array.isArray(snap.docs))
      }
    );
    if (raced.winner === 'rest') {
      _firestorePreferFastRest = true;
      if (cloudAccessError === 'timeout' && !isCloudQuotaBlocked()) clearCloudErrorState();
    }
    return raced.result;
  }

  if (forceServer && navigator.onLine && typeof getDocsFromServer === 'function') {
    try {
      return await withCloudTimeout(getDocsFromServer(qRef), timeoutMs, onLateOk);
    } catch (srvErr) {
      if (!isColdUnavailableErr(srvErr)) throw srvErr;
    }
  }
  return await withCloudTimeout(getDocs(qRef), timeoutMs, onLateOk);
}

const track = (p, timeoutMs = CLOUD_OP_TIMEOUT_MS) => {
  pend++;
  setSync();
  let settled = false;
  const donePend = () => {
    if (settled) return;
    settled = true;
    pend = Math.max(0, pend - 1);
  };
  const onLateOk = () => {
    if (!pend && cloudAccessError === 'timeout' && !isCloudQuotaBlocked()) {
      clearCloudErrorState();
    }
  };
  return withCloudTimeout(p, timeoutMs, onLateOk).then(res => {
    donePend();
    if (!pend && !isCloudQuotaBlocked()) {
      syncBad = false;
      cloudAccessError = '';
    }
    return res;
  }, e => {
    donePend();
    handleCloudError(e, true);
    throw e;
  }).finally(() => {
    donePend();
    setSync();
  });
};
let _lastHiddenAt = 0;
let _resumeReconcileInFlight = false;
let _resumeReconcileQueued = null;

async function reconcileAndFlushCloudOnResume(effUid, sessionToken, reason, hiddenDurationMs = 0) {
  if (isAccountDeletionInProgress()) return;
  if (!user || user.isLocal || !effUid || !navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK || isCloudQuotaBlocked() || !auth.currentUser) return;
  if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;

  if (_resumeReconcileInFlight) {
    // Не теряем событие online/visible, если оно пришло во время предыдущего прохода
    _resumeReconcileQueued = { effUid, sessionToken, reason, hiddenDurationMs };
    return;
  }

  const pendingCounts = getUnsyncedPendingCounts({ fresh: true });
  const hasPendingChanges = pendingCounts.total > 0;
  const plan = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.shouldReconcileBeforeCloudFlush === 'function')
    ? KirokuEngine.shouldReconcileBeforeCloudFlush({
        hasPendingChanges,
        isOnline: navigator.onLine,
        isCloudBlocked: Boolean(window.__FIREBASE_OFFLINE_FALLBACK || isCloudQuotaBlocked()),
        reason,
        hiddenDurationMs
      })
    : { action: hasPendingChanges ? 'reconcile_then_flush' : 'none' };

  if (!plan || plan.action === 'none') return;

  _resumeReconcileInFlight = true;
  try {
    if (cloudAccessError === 'timeout' || cloudAccessError === 'unavailable') {
      await resetFirestoreNetworkTransport();
      if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;
    }
    if (!unsub && _activeCloudSessionUid === effUid) {
      attachCloudProfileListener(effUid, sessionToken, isInitialCloudSyncDone(effUid));
    }

    if (cloudAccessError && typeof window.forceCloudSyncNow === 'function') {
      await window.forceCloudSyncNow(false);
      return;
    }

    if (plan.action === 'flush_only') {
      const ok = await flushPendingCloudChanges(false);
      if (!ok && navigator.onLine && !isCloudQuotaBlocked()) schedulePendingQueueAutoRetry(effUid);
      return;
    }

    // Проверяем серверный colRev в prof_{uid} ДО отправки локальных чанков, чтобы не перезатереть правки с другого устройства!
    let remoteNewerFromOtherDevice = false;
    try {
      const pSnap = await readDocResilient(doc(db, 'items', 'prof_' + effUid), true, CLOUD_READ_SDK_TIMEOUT_MS);
      if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;
      if (pSnap && pSnap.exists() && !pSnap.metadata?.fromCache) {
        clearCloudErrorState(effUid);
        const pd = pSnap.data();
        const localSyncMeta = getCloudSyncMeta(effUid);
        const localRev = Number(localSyncMeta.colRev || prof.colRev || 0);
        const remoteRev = Number(pd.colRev || 0);
        const remoteClearedRev = Number(pd.colClearedRev || 0);
        const localAckClearedRev = Number(localSyncMeta.ackClearedRev || 0);
        const remoteColCount = pd.colCount != null ? Number(pd.colCount) : null;
        const remoteWriter = String(pd.colChunkWriter || '');
        applyServerProfileDocToLocal(effUid, pd, false);
        const remoteClearedUnacked = Boolean(
          remoteClearedRev > 0
          && remoteClearedRev > localAckClearedRev
          && (remoteColCount === null || remoteColCount === 0)
        );
        if ((remoteClearedUnacked || remoteRev > localRev) && remoteWriter !== SESSION_WRITER_ID) {
          remoteNewerFromOtherDevice = true;
        }
      }
    } catch (probeErr) {
      // Если сервер недоступен при проверке — не рискуем затирать удалённую коллекцию вслепую
      handleCloudError(probeErr, true);
      return;
    }

    if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;
    if (remoteNewerFromOtherDevice) {
      // syncItemsFromCloud сам объединит удалённые правки с локальными dirty/pendingDeletes и отправит результат в облако!
      await syncItemsFromCloud(effUid, true, { profFromServer: true });
    } else if (plan.action === 'reconcile_then_flush') {
      const ok = await flushPendingCloudChanges(false, { skipServerRevCheck: true });
      if (!ok && navigator.onLine && !isCloudQuotaBlocked()) schedulePendingQueueAutoRetry(effUid);
    } else if (plan.action === 'pull_if_remote_newer') {
      recordLastCloudSyncTimestamp(effUid);
      setSync();
    }
  } finally {
    _resumeReconcileInFlight = false;
    const queued = _resumeReconcileQueued;
    _resumeReconcileQueued = null;
    if (queued && navigator.onLine && queued.sessionToken === _cloudSessionToken && _activeCloudSessionUid === queued.effUid) {
      setTimeout(() => {
        reconcileAndFlushCloudOnResume(queued.effUid, queued.sessionToken, queued.reason, queued.hiddenDurationMs);
      }, 150);
    }
  }
}

function triggerInitialCloudSyncResume(reason, hiddenDurationMs = 0) {
  if (window.__FIREBASE_OFFLINE_FALLBACK) {
    if (reason === 'online' && typeof window.retryFirebaseBootstrap === 'function') {
      setTimeout(() => {
        if (navigator.onLine && window.__FIREBASE_OFFLINE_FALLBACK) {
          window.retryFirebaseBootstrap(false);
        }
      }, 600);
    }
    return;
  }
  if (!user || user.isLocal || !navigator.onLine || !auth.currentUser) return;
  const effUid = user.uid;
  const sessionToken = _cloudSessionToken;
  if (_activeCloudSessionUid !== effUid) return;

  if (isCloudQuotaBlocked()) {
    if (needsInitialCloudSync(effUid) && !_initialCloudRetryTimer) {
      scheduleInitialCloudLoadRetry(effUid, sessionToken);
    }
    return;
  }

  if (needsInitialCloudSync(effUid)) {
    runInitialCloudSyncAttempt(effUid, sessionToken, { showLoadingIfEmpty: true });
    return;
  }

  const delayMs = reason === 'online' ? 500 : 250;
  setTimeout(() => {
    reconcileAndFlushCloudOnResume(effUid, sessionToken, reason, hiddenDurationMs);
  }, delayMs);
}

addEventListener('online', () => {
  resetPendingQueueAutoRetry();
  setSync();
  if (user && !user.isLocal && items.length === 0) render();
  triggerInitialCloudSyncResume('online', 0);
});
addEventListener('offline', () => {
  resetPendingQueueAutoRetry();
  setSync();
  if (user && !user.isLocal && items.length === 0) render();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    _lastHiddenAt = Date.now();
  } else if (document.visibilityState === 'visible') {
    const hiddenMs = _lastHiddenAt > 0 ? Math.max(0, Date.now() - _lastHiddenAt) : 0;
    _lastHiddenAt = 0;
    triggerInitialCloudSyncResume('visible', hiddenMs);
  }
});
addEventListener('pageshow', () => {
  const hiddenMs = _lastHiddenAt > 0 ? Math.max(0, Date.now() - _lastHiddenAt) : 0;
  _lastHiddenAt = 0;
  triggerInitialCloudSyncResume('pageshow', hiddenMs);
});

// Гарантируем, что ID документа тайтла никогда не начинается с зарезервированных префиксов prof_, wall_, rec_, bans_, fr_, dm_
const getCloudDocId = item => {
  let raw = item._docId ? String(item._docId) : ((user && user.uid ? user.uid + '_' : 'item_') + String(item.id));
  if (/^(prof_|wall_|rec_|rep_|ban_|bans_|fr_|dm_)/i.test(raw)) {
    raw = (user && user.uid ? user.uid + '_' : 'item_') + String(item.id || Date.now());
    item._docId = raw;
  }
  return raw;
};

// Очищаем служебные поля и undefined перед сохранением документа в Firestore
const prepareTitleForCloud = (it, uid) => {
  fix(it);
  const docId = getCloudDocId(it);
  const cleanCopy = { ...it };
  delete cleanCopy._knownStatusFromImport;
  delete cleanCopy.lastLinkAttempt;
  delete cleanCopy._normCache;
  delete cleanCopy.dirty;
  return {
    docId,
    payload: stripUndefinedDeep({
      ...cleanCopy,
      _docId: docId,
      kind: 'title',
      userId: uid
    })
  };
};

// Проверка и склейка дублей с одинаковым id (например, если в облаке лежал старый документ "{id}" без префикса и новый "{uid}_{id}" — Этап 1 п.2)
function deduplicateListByIdAndCleanupCloud(rawList, cleanCloud = false) {
  const byId = new Map();
  const orphanDocIdsToDelete = [];
  const preferredPrefix = (user && user.uid) ? (user.uid + '_') : '';
  (rawList || []).forEach(it => {
    if (!it) return;
    if (!it.id) it.id = newId();
    const key = String(it.id);
    if (!byId.has(key)) {
      byId.set(key, it);
      return;
    }
    const prev = byId.get(key);
    const prevPrefixed = preferredPrefix && String(prev._docId || '').startsWith(preferredPrefix);
    const curPrefixed = preferredPrefix && String(it._docId || '').startsWith(preferredPrefix);
    let keeper = prev, duplicate = it;
    if (curPrefixed && !prevPrefixed) { keeper = it; duplicate = prev; }
    const merged = (typeof mergeTwoDuplicateItems === 'function') ? mergeTwoDuplicateItems(keeper, duplicate) : keeper;
    merged._docId = keeper._docId || ((preferredPrefix || 'item_') + merged.id);
    byId.set(key, merged);
    if (duplicate._docId && duplicate._docId !== merged._docId) {
      orphanDocIdsToDelete.push(duplicate._docId);
    }
  });
  if (cleanCloud && orphanDocIdsToDelete.length && user && !user.isLocal) {
    if (isCloudWriteBlocked()) {
      addPendingDeletes(orphanDocIdsToDelete, user.uid);
    } else {
      (async () => {
        for (let i = 0; i < orphanDocIdsToDelete.length; i += 350) {
          const chunk = orphanDocIdsToDelete.slice(i, i + 350);
          try {
            const b = writeBatch(db);
            chunk.forEach(dId => b.delete(doc(db, 'items', dId)));
            await b.commit();
          } catch (err) {
            addPendingDeletes(chunk, user.uid);
            handleCloudError(err, true);
            break;
          }
        }
      })();
    }
  }
  return [...byId.values()];
}

const SESSION_WRITER_ID = 's_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
let _chunkStorageDenied = false;
let _chunkSyncTimer = 0;
let _chunkSyncInFlight = null;
let _chunkCommitInFlight = null;

// Флаги первичной облачной синхронизации и токен сессии (защита от перезаписи облака и утечки слушателей)
let _initialCloudSyncDoneUid = '';
let _initialCloudSyncBlockedUid = '';
let _cloudSessionToken = 0;
let _hydratedLocalUid = '';
let _hydrateLocalPromise = null;

function isInitialCloudSyncDone(uid) {
  return Boolean(uid && _initialCloudSyncDoneUid === uid);
}
function isInitialCloudSyncBlocked(uid) {
  return Boolean(uid && _initialCloudSyncBlockedUid === uid);
}
function needsInitialCloudSync(uid) {
  return Boolean(uid && user && !user.isLocal && _activeCloudSessionUid === uid && (!isInitialCloudSyncDone(uid) || isInitialCloudSyncBlocked(uid)));
}
function stopInitialCloudSyncRetries() {
  clearTimeout(_initialCloudRetryTimer);
  _initialCloudRetryTimer = 0;
  _initialCloudRetryCount = 0;
}
function requestPersistentStorageSafe() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
      Promise.resolve(navigator.storage.persist()).catch(() => {});
    }
  } catch (e) {}
}
function recordLastCloudSyncTimestamp(uid, ts = Date.now()) {
  if (!uid) return;
  try { localStorage.setItem('lastCloudSync_' + uid, String(Number(ts) || Date.now())); } catch (e) {}
  if (typeof window.refreshDataModalTimestamps === 'function') window.refreshDataModalTimestamps();
}
function getLastCloudSyncTimestamp(uid) {
  if (!uid) return 0;
  try { return Number(localStorage.getItem('lastCloudSync_' + uid) || 0) || 0; } catch (e) { return 0; }
}
window.recordLastCloudSyncTimestamp = recordLastCloudSyncTimestamp;
window.getLastCloudSyncTimestamp = getLastCloudSyncTimestamp;
function markInitialCloudSyncDone(uid) {
  if (!uid) return;
  _initialCloudSyncDoneUid = uid;
  if (_initialCloudSyncBlockedUid === uid) _initialCloudSyncBlockedUid = '';
  recordLastCloudSyncTimestamp(uid);
  if (_activeCloudSessionUid === uid) {
    stopInitialCloudSyncRetries();
    if (typeof window.scheduleWeeklyBackupCheck === 'function') {
      window.scheduleWeeklyBackupCheck(900);
    }
    scheduleLegacyBase64MediaMigrationToStorage(uid);
  }
}
function markInitialCloudSyncBlocked(uid) {
  if (!uid) return;
  if (_initialCloudSyncDoneUid !== uid) _initialCloudSyncBlockedUid = uid;
}
function isExplicitEmptyDeletePending(uid) {
  if (!uid) return false;
  const cleanUid = String(uid);
  if (_explicitEmptyDeleteUids.has(cleanUid)) return true;
  try { return localStorage.getItem('explicitEmptyDelete_' + cleanUid) === '1'; } catch (e) { return false; }
}
function setExplicitEmptyDeletePending(uid, flag) {
  if (!uid) return;
  const cleanUid = String(uid);
  const key = 'explicitEmptyDelete_' + cleanUid;
  if (flag) _explicitEmptyDeleteUids.add(cleanUid);
  else _explicitEmptyDeleteUids.delete(cleanUid);
  try {
    if (flag) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
  } catch (e) {}
  if (flag) idbVault.set(key, '1');
  else idbVault.del(key);
}

function isChunkStorageEnabled() {
  return Boolean(typeof KirokuEngine !== 'undefined' && !_chunkStorageDenied);
}

function buildCleanProfPayloadForCloud(uid, allowCoverToast = true) {
  const safeProf = { ...prof };
  delete safeProf.email;
  delete safeProf.ownerEmail;
  delete safeProf.statsSummary;
  delete safeProf.friends;
  if (!_cloudProfLoaded) {
    if (!safeProf.avatar) delete safeProf.avatar;
    if (!safeProf.cover) delete safeProf.cover;
    if (!safeProf.coverColor) delete safeProf.coverColor;
  }
  const rawPayload = stripUndefinedDeep({
    ...safeProf,
    kind: 'profile',
    isProfile: true,
    userId: uid
  });
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.sanitizeProfilePayloadForFirestoreLimit === 'function') {
    const guarded = KirokuEngine.sanitizeProfilePayloadForFirestoreLimit(rawPayload, 900000);
    if (allowCoverToast) {
      if (guarded.strippedCover && guarded.strippedAvatar) {
        toast('Обложка и аватар слишком большие для облака и сохранены локально. Выбери изображения меньшего размера.', true);
      } else if (guarded.strippedCover) {
        toast('Обложка слишком большая для облака (>750 КБ) и сохранена локально в IndexedDB. Выбери изображение меньшего размера.', true);
      } else if (guarded.strippedAvatar) {
        toast('Аватар слишком большой для облака и сохранён локально в IndexedDB. Выбери изображение меньшего размера.', true);
      }
    }
    return guarded.payload;
  }
  if (rawPayload.cover && String(rawPayload.cover).startsWith('data:') && String(rawPayload.cover).length > 750000) {
    delete rawPayload.cover;
    if (allowCoverToast) {
      toast('Обложка слишком большая для облака (>750 КБ) и сохранена локально в IndexedDB. Выбери изображение меньшего размера.', true);
    }
  }
  return rawPayload;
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
  const unconfirmed = snap => snap?.metadata?.fromCache !== false || snap.metadata.hasPendingWrites;
  if (!canContinue() || unconfirmed(owned) || owned.docs.some(unconfirmed)) throw KirokuEngine.cloudImportConflict();
  const plan = KirokuEngine.planCloudImportReplace({
    uid, revision, count, profile: prof, items, isTitleDoc, documents: owned.docs.map(d => ({ id: d.id, data: d.data() }))
  });
  const switchProfile = update => runTransaction(db, async tx => {
    const ref = doc(db, 'items', 'prof_' + uid);
    const snap = await tx.get(ref);
    if (!canContinue() || unconfirmed(snap) || !plan.matchesProfile(snap.data())) throw KirokuEngine.cloudImportConflict();
    tx.set(ref, update, { merge: true });
  });
  const attempt = SESSION_WRITER_ID + '_' + Date.now();
  // При потерянном ответе сервер мог успеть включить эту версию. Удаляем
  // только подтверждённые неактивные части своей попытки в той же сессии.
  const discardDraft = async (prefix, batches) => {
    for (const batch of batches) {
      if (user?.uid !== uid || auth.currentUser?.uid !== uid || session !== _cloudSessionToken || isCloudWriteBlocked()) return;
      await runTransaction(db, async tx => {
        const profile = await tx.get(doc(db, 'items', 'prof_' + uid));
        const active = profile.data();
        if (unconfirmed(profile) || active?.userId !== uid || !active.colStorageV2 ||
            KirokuEngine.normalizeChunkPrefixForUid(uid, active.colChunkPrefix) === prefix) return;
        const refs = batch.map(ch => doc(db, 'items', prefix + ch.chunkIdx));
        const snaps = await Promise.all(refs.map(ref => tx.get(ref)));
        snaps.forEach((snap, i) => {
          const value = snap.data();
          if (!unconfirmed(snap) && value?.userId === uid && value.isColChunk && value.importAttempt === attempt) tx.delete(refs[i]);
        });
      }, { maxAttempts: 1 });
    }
  };
  return { canContinue, obsoleteIds: plan.obsoleteIds, switchProfile, session, attempt, discardDraft };
}

async function saveCollectionChunksToCloud(uid, listToPack, opts = {}) {
  if (opts._isInternalCommitPass) {
    return await _saveCollectionChunksToCloudImpl(uid, listToPack, opts);
  }
  const prevCommit = _chunkCommitInFlight || Promise.resolve();
  const curCommit = prevCommit.catch(() => {}).then(() => _saveCollectionChunksToCloudImpl(uid, listToPack, opts));
  _chunkCommitInFlight = curCommit;
  try {
    return await curCommit;
  } finally {
    if (_chunkCommitInFlight === curCommit) _chunkCommitInFlight = null;
  }
}

async function _saveCollectionChunksToCloudImpl(uid, listToPack, opts = {}) {
  invalidateDirtyItemsCache();
  if (isAccountDeletionInProgress()) return false;
  if (!uid || !user || user.isLocal || !isChunkStorageEnabled()) return false;
  const itemsArr = Array.isArray(listToPack) ? listToPack : [];
  const isTransactionalReplace = Boolean(opts.transactionalChunkReplace);
  const replacement = isTransactionalReplace ? await prepareCloudImportReplace(uid, itemsArr, opts) : null;

  // Жёсткая защита: пока первичная облачная синхронизация для uid не завершена (или завершилась ошибкой),
  // запрещаем перезаписывать prof_col_* и prof.colCount, чтобы не стереть коллекцию на новом устройстве!
  const syncMeta = getCloudSyncMeta(uid);
  const knownCloudCount = (prof && prof.colCount != null)
    ? Number(prof.colCount)
    : (syncMeta && syncMeta.colCount != null ? Number(syncMeta.colCount) : null);
  const explicitEmptyAllowed = Boolean(opts.explicitEmptyAllowed || isExplicitEmptyDeletePending(uid));
  const guard = (typeof KirokuEngine !== 'undefined' && KirokuEngine.canWriteCollectionChunksToCloud)
    ? KirokuEngine.canWriteCollectionChunksToCloud({
        initialCloudSyncDone: isInitialCloudSyncDone(uid),
        initialCloudSyncBlocked: isInitialCloudSyncBlocked(uid),
        localCount: itemsArr.length,
        knownCloudCount,
        explicitEmptyAllowed,
        forceAllowOverwrite: !replacement && Boolean(opts.forceAllowOverwrite)
      })
    : { allowed: isInitialCloudSyncDone(uid) && !isInitialCloudSyncBlocked(uid), reason: 'fallback' };

  if (!guard.allowed) {
    try { localStorage.setItem('colChunksDirty_' + uid, '1'); } catch (e) {}
    setSync();
    if (opts.throwOnError) {
      const err = new Error('Запись в облако отложена до завершения первичной синхронизации (' + guard.reason + ')');
      err.code = 'initial-sync-pending';
      throw err;
    }
    return false;
  }

  if (isCloudWriteBlocked()) {
    try { localStorage.setItem('colChunksDirty_' + uid, '1'); } catch (e) {}
    setSync();
    return false;
  }

  let packSnapshot = itemsArr.slice();
  if (!replacement && !opts.skipServerRevCheck && !opts.forceAllowOverwrite) {
    try {
      const pSnap = await readDocResilient(doc(db, 'items', 'prof_' + uid), true, CLOUD_READ_SDK_TIMEOUT_MS);
      const decision = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.evaluateServerRevBeforeChunkWrite === 'function')
        ? KirokuEngine.evaluateServerRevBeforeChunkWrite({
            skipServerRevCheck: Boolean(opts.skipServerRevCheck),
            forceAllowOverwrite: !replacement && Boolean(opts.forceAllowOverwrite),
            serverExists: Boolean(pSnap && pSnap.exists()),
            serverFromCache: Boolean(pSnap && pSnap.metadata?.fromCache),
            remoteColRev: pSnap && pSnap.exists() ? Number(pSnap.data()?.colRev || 0) : 0,
            remoteClearedRev: pSnap && pSnap.exists() ? Number(pSnap.data()?.colClearedRev || 0) : 0,
            remoteColCount: pSnap && pSnap.exists() && pSnap.data()?.colCount != null ? Number(pSnap.data().colCount) : null,
            remoteWriter: pSnap && pSnap.exists() ? String(pSnap.data()?.colChunkWriter || '') : '',
            localKnownRev: Number(syncMeta?.colRev || prof?.colRev || 0),
            localAckClearedRev: Number(syncMeta?.ackClearedRev || 0),
            sessionWriter: SESSION_WRITER_ID
          })
        : { action: 'proceed' };

      if (decision.action === 'abort_unverified') {
        try { localStorage.setItem('colChunksDirty_' + uid, '1'); } catch (e) {}
        if (navigator.onLine && !isCloudQuotaBlocked()) schedulePendingQueueAutoRetry(uid);
        setSync();
        if (opts.throwOnError) {
          const cacheErr = new Error('Не удалось проверить актуальность версии коллекции на сервере.');
          cacheErr.code = 'unavailable';
          throw cacheErr;
        }
        return false;
      }

      if (decision.action === 'sync_before_write') {
        // Не ждём активную загрузку из облака — она сама ждёт flushPendingCloudChanges (избегаем deadlock)
        if (_cloudSyncInFlight) {
          try { localStorage.setItem('colChunksDirty_' + uid, '1'); } catch (e) {}
          if (navigator.onLine && !isCloudQuotaBlocked()) schedulePendingQueueAutoRetry(uid);
          setSync();
          if (opts.throwOnError) {
            const busyErr = new Error('Идёт загрузка изменений из облака — запись отложена и будет повторена автоматически.');
            busyErr.code = 'unavailable';
            throw busyErr;
          }
          return false;
        }
        const pd = pSnap.data();
        const profConfirmedFromServer = Boolean(pSnap && pSnap.exists() && !pSnap.metadata?.fromCache);
        applyServerProfileDocToLocal(uid, pd, !profConfirmedFromServer);
        const syncedOk = await syncItemsFromCloud(uid, true, { deferPostSyncPush: true, profFromServer: profConfirmedFromServer });
        if (!syncedOk || isInitialCloudSyncBlocked(uid)) {
          try { localStorage.setItem('colChunksDirty_' + uid, '1'); } catch (e) {}
          if (navigator.onLine && !isCloudQuotaBlocked()) schedulePendingQueueAutoRetry(uid);
          setSync();
          if (opts.throwOnError) {
            const syncErr = new Error('На другом устройстве есть более новые изменения — не удалось завершить сверку перед записью.');
            syncErr.code = 'unavailable';
            throw syncErr;
          }
          return false;
        }
        if (itemsArr !== items && itemsArr.length && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mergeCloudListWithDirtyLocal === 'function') {
          const reMerged = KirokuEngine.mergeCloudListWithDirtyLocal(items, itemsArr);
          items = deduplicateListByIdAndCleanupCloud(reMerged.items.map(fix), false);
        }
        if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.filterUnpackedItemsByDeletes === 'function') {
          items = KirokuEngine.filterUnpackedItemsByDeletes(items, getPendingDeletes(uid), window._recentlyDeletedIds, uid);
        }
        packSnapshot = items.slice();
        if (
          packSnapshot.length === 0
          && !explicitEmptyAllowed
          && !opts.forceAllowOverwrite
          && Number(prof?.colCount || 0) === 0
          && Number(prof?.colClearedRev || 0) >= Number(prof?.colRev || 0)
        ) {
          const staleDeletes = getPendingDeletes(uid);
          if (staleDeletes.length) removePendingDeletes(staleDeletes, uid);
          try { localStorage.removeItem('colChunksDirty_' + uid); } catch (e) {}
          setExplicitEmptyDeletePending(uid, false);
          flushLocalItemsNow(true);
          recordLastCloudSyncTimestamp(uid);
          resetPendingQueueAutoRetry();
          setSync();
          return true;
        }
      }
    } catch (probeErr) {
      const probePermPlan = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.evaluateChunkPermissionDeniedAction === 'function')
        ? KirokuEngine.evaluateChunkPermissionDeniedAction({
            errorCode: probeErr?.code,
            errorMessage: probeErr?.message,
            colStorageV2Active: Boolean(prof?.colStorageV2 || Number(prof?.colChunkCount || 0) > 0),
            alreadyRetriedWithFreshToken: Boolean(opts._tokenRefreshedRetry)
          })
        : { isPermissionDenied: String(probeErr?.code || '').toLowerCase().includes('permission-denied'), shouldRefreshTokenRetry: !opts._tokenRefreshedRetry && String(probeErr?.code || '').toLowerCase().includes('permission-denied') };
      if (probePermPlan.shouldRefreshTokenRetry && typeof auth !== 'undefined' && auth.currentUser && typeof auth.currentUser.getIdToken === 'function') {
        try {
          await withCloudTimeout(auth.currentUser.getIdToken(true), 6000);
          if (user && !user.isLocal && user.uid === uid && !isAccountDeletionInProgress()) {
            return await _saveCollectionChunksToCloudImpl(uid, listToPack, { ...opts, _tokenRefreshedRetry: true, _isInternalCommitPass: true });
          }
        } catch (refreshErr) {}
      }
      try { localStorage.setItem('colChunksDirty_' + uid, '1'); } catch (e) {}
      if (!opts.silent) handleCloudError(probeErr, true);
      else if (navigator.onLine && !isCloudQuotaBlocked()) schedulePendingQueueAutoRetry(uid);
      if (opts.throwOnError) throw probeErr;
      return false;
    }
  }

  const mediaOffloadRes = await offloadCollectionBase64MediaToStorage(uid, packSnapshot, { liveItems: replacement ? [] : items });
  if (replacement && (!replacement.canContinue() ||
      packSnapshot.some(it => KirokuEngine.isRasterBase64DataUrl(it.poster, 120001)))) throw KirokuEngine.cloudImportConflict();

  const committedIds = new Set();
  const committedTsMap = new Map();
  const committedPendingDeletes = getPendingDeletes(uid);
  packSnapshot.forEach(it => {
    if (it && it.id != null) {
      const k = String(it.id);
      committedIds.add(k);
      committedTsMap.set(k, Number(it.updatedAt || 0));
    }
  });
  const chunks = KirokuEngine.packCollectionChunks(packSnapshot);
  const prevCount = Math.max(0, Number(prof.colChunkCount || 0));
  const defaultPrefix = `prof_col_${uid}_`;
  const prevPrefix = KirokuEngine.normalizeChunkPrefixForUid(uid, prof.colChunkPrefix);
  const latestSyncMeta = getCloudSyncMeta(uid);
  const writeRevState = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.computeCollectionWriteRevState === 'function')
    ? KirokuEngine.computeCollectionWriteRevState({
        nowMs: Date.now(),
        currentColRev: Number(prof?.colRev || latestSyncMeta?.colRev || 0),
        currentClearedRev: Number(prof?.colClearedRev || latestSyncMeta?.colClearedRev || 0),
        localAckClearedRev: Number(latestSyncMeta?.ackClearedRev || 0),
        itemCount: packSnapshot.length,
        explicitEmptyAllowed,
        forceAllowOverwrite: !replacement && Boolean(opts.forceAllowOverwrite),
        knownCloudCount
      })
    : {
        colRev: Date.now(),
        colClearedRev: packSnapshot.length === 0 ? Date.now() : Number(prof?.colClearedRev || 0)
      };
  const revVal = writeRevState.colRev;
  const nextColClearedRev = Number(writeRevState.colClearedRev || 0);
  try {
    // 1. Готовим батчи чанков, список лишних старых чанков и метаданные профиля prof_${uid}
    const chunkBatches = (typeof KirokuEngine !== 'undefined' && KirokuEngine.splitChunksIntoBatches)
      ? KirokuEngine.splitChunksIntoBatches(chunks, 8, 5500000)
      : (chunks.length ? [chunks] : []);

    let autoDirtyProf = false;
    if (!opts.extraProfPayload) {
      try { autoDirtyProf = localStorage.getItem('profDirty_' + uid) === '1'; } catch (e) {}
    }
    const effectiveExtraProf = (opts.extraProfPayload && typeof opts.extraProfPayload === 'object')
      ? opts.extraProfPayload
      : (autoDirtyProf ? buildCleanProfPayloadForCloud(uid, false) : null);

    // План записи: useVersionedPrefix=false — «на месте» в 1 writeBatch; true — под новым префиксом prof_col_{uid}_r{rev}_
    const buildChunkWritePlan = useVersionedPrefix => {
      const activeChunkPrefix = !chunks.length ? '' : useVersionedPrefix
        ? KirokuEngine.buildChunkPrefixForRev(uid, revVal) : prevPrefix;
      const writeChunkPrefix = activeChunkPrefix || defaultPrefix;
      const profStoredChunkPrefix = (activeChunkPrefix && activeChunkPrefix !== defaultPrefix) ? activeChunkPrefix : '';
      const activeChunkDocIdSet = new Set(chunks.map(ch => `${writeChunkPrefix}${ch.chunkIdx}`));
      const stalePendingChunkDeletes = committedPendingDeletes.filter(
        dId => dId && String(dId).startsWith(defaultPrefix) && !activeChunkDocIdSet.has(String(dId))
      );

      const excessList = replacement?.obsoleteIds || KirokuEngine.collectSupersededChunkDocIds({
        uid, activePrefix: activeChunkPrefix, newChunkCount: chunks.length, prevPrefix, prevChunkCount: prevCount,
        discoveredChunkDocIds: [...(Array.isArray(opts.extraOldChunkDocIds) ? opts.extraOldChunkDocIds : []), ...stalePendingChunkDeletes]
      });

      const profMetaUpdate = stripUndefinedDeep({
        ...(effectiveExtraProf || {}),
        kind: 'profile', isProfile: true, userId: uid, colStorageV2: true,
        colChunkPrefix: profStoredChunkPrefix, colChunkCount: chunks.length, colChunkRev: revVal,
        colChunkWriter: SESSION_WRITER_ID, colRev: revVal, colCount: packSnapshot.length,
        ...(nextColClearedRev > 0 ? { colClearedRev: nextColClearedRev } : {}),
        schemaMigratedV4: true
      });
      const profMetaBytes = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.utf8ByteLength === 'function')
        ? KirokuEngine.utf8ByteLength(JSON.stringify(profMetaUpdate))
        : JSON.stringify(profMetaUpdate).length * 2;
      const canCombineInOneBatch = !useVersionedPrefix && ((typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.canCombineChunksAndProfileInSingleBatch === 'function')
        ? KirokuEngine.canCombineChunksAndProfileInSingleBatch(chunkBatches, excessList.length, profMetaBytes)
        : false);

      return { writeChunkPrefix, profStoredChunkPrefix, activeChunkDocIdSet, excessList, profMetaUpdate, canCombineInOneBatch };
    };

    // Импорт с заменой и большие коллекции (>1 батча) пишутся 3-фазно под новым rev, чтобы обрыв не смешал чанки версий
    let useVersionedChunkWrite = isTransactionalReplace;
    let writePlan = buildChunkWritePlan(useVersionedChunkWrite);
    if (!useVersionedChunkWrite && !writePlan.canCombineInOneBatch) {
      useVersionedChunkWrite = true;
      writePlan = buildChunkWritePlan(true);
    }
    const { writeChunkPrefix, profStoredChunkPrefix, activeChunkDocIdSet, excessList, profMetaUpdate } = writePlan;

    if (useVersionedChunkWrite) {
      // Фаза 1–2: пишем новые чанки под новым rev, затем переключаем указатель в prof_{uid}
      try {
        for (const batchChunks of chunkBatches) {
          const b = writeBatch(db);
          batchChunks.forEach(ch => {
            b.set(doc(db, 'items', `${writeChunkPrefix}${ch.chunkIdx}`), {
              kind: 'profile', isProfile: true, isColChunk: true, userId: uid,
              ...(replacement ? { importAttempt: replacement.attempt } : {}),
              chunkIdx: ch.chunkIdx, chunkTotal: ch.chunkTotal, chunkRev: revVal, count: ch.count, payloadJson: ch.payloadJson
            });
          });
          await track(b.commit());
        }
        if (replacement) {
          // Не обрываем подтверждение по локальному таймеру. После сетевого таймаута
          // сервер всё ещё мог принять запись и сделать новые документы активными.
          await replacement.switchProfile(profMetaUpdate);
          if (user?.uid !== uid || replacement.session !== _cloudSessionToken) throw KirokuEngine.cloudImportConflict();
        } else {
          await track(setDoc(doc(db, 'items', 'prof_' + uid), profMetaUpdate, { merge: true }));
        }
      } catch (versionedWriteErr) {
        if (replacement) {
          await replacement.discardDraft(writeChunkPrefix, chunkBatches).catch(() => {});
        } else if (writeChunkPrefix !== prevPrefix && writeChunkPrefix !== defaultPrefix) {
          const orphanIds = [...activeChunkDocIdSet].filter(id => id && id !== 'prof_' + uid && id !== 'prof_rucache_' + uid);
          if (orphanIds.length) addPendingDeletes(orphanIds, uid);
        }
        throw versionedWriteErr;
      }
    } else {
      // Быстрый атомарный путь: 1 writeBatch (чанки + удаление лишних + prof_${uid}) вместо 2 последовательных round-trip!
      const singleBatch = writeBatch(db);
      (chunkBatches[0] || []).forEach(ch => {
        singleBatch.set(doc(db, 'items', `${writeChunkPrefix}${ch.chunkIdx}`), {
          kind: 'profile', isProfile: true, isColChunk: true, userId: uid,
          chunkIdx: ch.chunkIdx, chunkTotal: ch.chunkTotal, chunkRev: revVal, count: ch.count, payloadJson: ch.payloadJson
        });
      });
      excessList.forEach(dId => singleBatch.delete(doc(db, 'items', dId)));
      singleBatch.set(doc(db, 'items', 'prof_' + uid), profMetaUpdate, { merge: true });
      await track(singleBatch.commit());
    }

    prof.colStorageV2 = true;
    prof.colChunkPrefix = profStoredChunkPrefix;
    prof.colChunkCount = chunks.length;
    prof.colChunkRev = revVal;
    prof.colChunkWriter = SESSION_WRITER_ID;
    prof.colRev = revVal;
    prof.colCount = packSnapshot.length;
    if (nextColClearedRev > 0) prof.colClearedRev = nextColClearedRev;
    prof.schemaMigratedV4 = true;
    const prevAckClearedRev = Number(getCloudSyncMeta(uid)?.ackClearedRev || 0);
    setCloudSyncMeta({
      colRev: revVal,
      colCount: packSnapshot.length,
      ...(nextColClearedRev > 0 ? {
        colClearedRev: nextColClearedRev,
        ackClearedRev: Math.max(prevAckClearedRev, nextColClearedRev)
      } : {}),
      lastFullSyncAt: Date.now(),
      schemaMigratedV4: true
    }, uid);
    setExplicitEmptyDeletePending(uid, false);
    if (effectiveExtraProf) {
      try { localStorage.removeItem('profDirty_' + uid); } catch (e) {}
      _lastSavedProfJson = JSON.stringify({ ...effectiveExtraProf, lastVisit: 0, colRev: 0, colCount: 0, colClearedRev: 0 });
    }
    if (committedPendingDeletes.length) {
      removePendingDeletes(committedPendingDeletes, uid);
    }

    // Фаза 3 (после переключения указателя в prof_{uid}): удаляем устаревшие старые чанки.
    // Если очистка оборвалась (квота/сеть), новая коллекция уже активна на сервере, а остаток старых чанков ставится в pendingDeletes.
    if (useVersionedChunkWrite && excessList.length) {
      let delIdx = 0;
      try {
        for (; delIdx < excessList.length; delIdx += 350) {
          const bDel = writeBatch(db);
          excessList.slice(delIdx, delIdx + 350).forEach(dId => bDel.delete(doc(db, 'items', dId)));
          await track(bDel.commit());
        }
      } catch (cleanupErr) {
        const remainingOld = excessList.slice(delIdx).filter(id => id && !activeChunkDocIdSet.has(id) && id !== 'prof_' + uid && id !== 'prof_rucache_' + uid);
        const pending = replacement ? KirokuEngine.filterPendingDeletesAgainstActiveItems(remainingOld, packSnapshot, uid) : remainingOld;
        if (pending.length) addPendingDeletes(pending, uid);
        if (user?.uid === uid) handleCloudError(cleanupErr, true);
      }
    }

    if (replacement && (user?.uid !== uid || replacement.session !== _cloudSessionToken)) return false;
    const preserveExternalItemsOnReplace = isTransactionalReplace || Boolean(opts.forceAllowOverwrite);
    let hasStillDirty = false;
    const clearDirtyForList = targetList => {
      targetList.forEach(it => {
        if (!it || !it.dirty) return;
        const committedTs = committedTsMap.get(String(it.id));
        const canClear = (typeof KirokuEngine !== 'undefined' && KirokuEngine.shouldClearDirtyAfterCommit)
          ? KirokuEngine.shouldClearDirtyAfterCommit(it.updatedAt, committedTs)
          : Number(it.updatedAt || 0) === Number(committedTs || 0);
        if (canClear) delete it.dirty;
        else hasStillDirty = true;
      });
    };
    clearDirtyForList(packSnapshot);
    if (!preserveExternalItemsOnReplace && items !== packSnapshot) clearDirtyForList(items);
    invalidateDirtyItemsCache();

    const livePendingDeletesNow = getPendingDeletes(uid);
    const hasMidFlightMutations = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.hasUncommittedCollectionMutations === 'function')
      ? KirokuEngine.hasUncommittedCollectionMutations({
          committedIds,
          committedTsMap,
          liveItems: preserveExternalItemsOnReplace ? packSnapshot : items,
          livePendingDeletes: livePendingDeletesNow,
          committedPendingDeletes
        })
      : (hasStillDirty || livePendingDeletesNow.length > 0);
    if (hasMidFlightMutations) hasStillDirty = true;
    const hasDeferredLargeMedia = Number(mediaOffloadRes?.transientRemainingLargeCount || 0) > 0;
    if (hasDeferredLargeMedia) hasStillDirty = true;

    if (hasStillDirty) {
      try { localStorage.setItem('colChunksDirty_' + uid, '1'); } catch (e) {}
    } else {
      try { localStorage.removeItem('colChunksDirty_' + uid); } catch (e) {}
      recordLastCloudSyncTimestamp(uid);
      resetPendingQueueAutoRetry();
    }
    profSaveLocal(true);
    if (!preserveExternalItemsOnReplace || items === packSnapshot) {
      flushLocalItemsNow(items.length === 0 && explicitEmptyAllowed);
    }
    setSync();
    if (hasStillDirty && !hasDeferredLargeMedia && !isCloudWriteBlocked()) {
      setTimeout(() => {
        if (user && !user.isLocal && user.uid === uid && !isCloudWriteBlocked()) {
          scheduleChunkCloudSync(false);
        }
      }, 400);
    }
    return true;
  } catch (err) {
    // Не отправляем старую коллекцию повторно и не переходим на поштучную запись
    // после неподтверждённой замены. Действующую версию определит следующая сверка.
    if (replacement) throw err;
    const permPlan = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.evaluateChunkPermissionDeniedAction === 'function')
      ? KirokuEngine.evaluateChunkPermissionDeniedAction({
          errorCode: err?.code,
          errorMessage: err?.message,
          colStorageV2Active: Boolean(prof?.colStorageV2 || Number(prof?.colChunkCount || 0) > 0),
          alreadyRetriedWithFreshToken: Boolean(opts._tokenRefreshedRetry)
        })
      : (() => {
          const code = String(err?.code || '').toLowerCase();
          const isPd = code.includes('permission-denied') || code.includes('permission_denied');
          const v2Active = Boolean(prof?.colStorageV2 || Number(prof?.colChunkCount || 0) > 0);
          return {
            isPermissionDenied: isPd,
            shouldRefreshTokenRetry: isPd && !opts._tokenRefreshedRetry,
            shouldDisableChunkStorage: isPd && Boolean(opts._tokenRefreshedRetry) && !v2Active,
            shouldClearChunksDirtyFlag: isPd && Boolean(opts._tokenRefreshedRetry) && !v2Active,
            shouldFallbackToLegacy: isPd && Boolean(opts._tokenRefreshedRetry) && !v2Active
          };
        })();

    if (permPlan.shouldRefreshTokenRetry && typeof auth !== 'undefined' && auth.currentUser && typeof auth.currentUser.getIdToken === 'function') {
      try {
        await withCloudTimeout(auth.currentUser.getIdToken(true), 6000);
        if (user && !user.isLocal && user.uid === uid && !isAccountDeletionInProgress()) {
          return await _saveCollectionChunksToCloudImpl(uid, listToPack, { ...opts, _tokenRefreshedRetry: true, _isInternalCommitPass: true });
        }
      } catch (refreshErr) {}
    }

    if (permPlan.shouldDisableChunkStorage) {
      _chunkStorageDenied = true;
      if (permPlan.shouldClearChunksDirtyFlag) {
        try { localStorage.removeItem('colChunksDirty_' + uid); } catch (e) {}
      }
      setSync();
      return false;
    }

    try { localStorage.setItem('colChunksDirty_' + uid, '1'); } catch (e) {}
    if (!opts.silent) handleCloudError(err, true);
    else if (navigator.onLine && !isCloudQuotaBlocked()) schedulePendingQueueAutoRetry(uid);
    setSync();
    if (opts.throwOnError) throw err;
    return false;
  }
}

async function loadCollectionChunksFromCloud(uid, chunkCount, forceServer = false, opts = {}) {
  const cnt = Math.max(0, Number(chunkCount || 0));
  if (!uid || cnt === 0) return [];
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
    const anyFromCache = snaps.some(s => Boolean(s?.metadata?.fromCache));
    const check = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.validateLoadedChunks === 'function')
      ? KirokuEngine.validateLoadedChunks(docs, cnt)
      : { valid: docs.length === cnt, missingIndices: [], revMismatch: false };
    return { docs, anyFromCache, usedPrefetched, valid: check.valid, revMismatch: Boolean(check.revMismatch) };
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
  if (!res.valid || !res.docs.length) return null;
  return KirokuEngine.unpackCollectionChunks(res.docs).map(fix);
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
  const prev = _chunkSyncInFlight || Promise.resolve();
  const cur = prev.catch(() => {}).then(() => saveCollectionChunksToCloud(uid, listSnapshot, opts));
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

function scheduleColRevBump(bumpOpts = {}) {
  if (isAccountDeletionInProgress()) return;
  if (!user || user.isLocal) return;
  if (!isInitialCloudSyncDone(user.uid) || isInitialCloudSyncBlocked(user.uid)) return;
  const uid = user.uid;
  const syncMeta = getCloudSyncMeta(uid);
  const explicitClear = Boolean(
    items.length === 0
    && (bumpOpts.isExplicitEmptyClear || isExplicitEmptyDeletePending(uid))
  );
  const writeRevState = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.computeCollectionWriteRevState === 'function')
    ? KirokuEngine.computeCollectionWriteRevState({
        nowMs: Date.now(),
        currentColRev: Number(prof?.colRev || syncMeta?.colRev || 0),
        currentClearedRev: Number(prof?.colClearedRev || syncMeta?.colClearedRev || 0),
        localAckClearedRev: Number(syncMeta?.ackClearedRev || 0),
        itemCount: items.length,
        explicitEmptyAllowed: explicitClear,
        forceAllowOverwrite: explicitClear,
        knownCloudCount: prof?.colCount != null ? Number(prof.colCount) : null
      })
    : {
        colRev: Date.now(),
        colClearedRev: explicitClear ? Date.now() : Number(prof?.colClearedRev || 0)
      };
  const nextRev = writeRevState.colRev;
  const nextClearedRev = Number(writeRevState.colClearedRev || 0);
  prof.colRev = nextRev;
  prof.colCount = items.length;
  if (nextClearedRev > 0) prof.colClearedRev = nextClearedRev;
  prof.colChunkWriter = SESSION_WRITER_ID;
  setCloudSyncMeta({
    colRev: nextRev,
    colCount: items.length,
    ...(nextClearedRev > 0 ? {
      colClearedRev: nextClearedRev,
      ackClearedRev: Math.max(Number(syncMeta?.ackClearedRev || 0), nextClearedRev)
    } : {}),
    lastFullSyncAt: Date.now()
  }, uid);
  profSaveLocal();
  if (isChunkStorageEnabled() && prof.colStorageV2) {
    return;
  }
  if (isCloudWriteBlocked()) {
    try { localStorage.setItem('profDirty_' + uid, '1'); } catch (e) {}
    return;
  }
  clearTimeout(_colRevBumpTimer);
  _colRevBumpTimer = setTimeout(() => {
    if (!user || user.isLocal || user.uid !== uid) return;
    if (isCloudWriteBlocked() || !isInitialCloudSyncDone(uid) || isInitialCloudSyncBlocked(uid)) return;
    const revVal = Number(prof.colRev || Date.now());
    const clearedVal = Number(prof.colClearedRev || 0);
    setCloudSyncMeta({
      colRev: revVal,
      colCount: items.length,
      ...(clearedVal > 0 ? { colClearedRev: clearedVal } : {}),
      lastFullSyncAt: Date.now()
    }, uid);
    setDoc(doc(db, 'items', 'prof_' + uid), {
      kind: 'profile',
      isProfile: true,
      userId: uid,
      colRev: revVal,
      colCount: items.length,
      ...(clearedVal > 0 ? { colClearedRev: clearedVal } : {}),
      colChunkWriter: SESSION_WRITER_ID,
      schemaMigratedV4: Boolean(prof.schemaMigratedV4)
    }, { merge: true }).catch(err => handleCloudError(err, true));
  }, 2600);
}

const profCloud = (onlyWatchingCheck = false) => {
  if (isAccountDeletionInProgress()) return Promise.resolve(false);
  if (!user) return Promise.resolve(false);
  if (!prof.createdAt) {
    const fbTime = !user.isLocal && user.metadata?.creationTime ? new Date(user.metadata.creationTime).getTime() : 0;
    prof.createdAt = fbTime || Date.now();
  }
  prof.displayName = prof.name || user.displayName || (user.email ? user.email.split('@')[0] : 'Моя коллекция');
  if (!prof.name) prof.name = prof.displayName;

  const watchingNow = items
    .filter(i => i.status === 'Смотрю/Читаю')
    .sort((a, b) => (b.updatedAt || b.id) - (a.updatedAt || a.id))[0];
  const safeNwPoster = watchingNow && watchingNow.poster && !String(watchingNow.poster).startsWith('data:') ? watchingNow.poster : '';
  const nextWatching = watchingNow ? { id: watchingNow.id, title: watchingNow.title, poster: safeNwPoster, category: watchingNow.category } : null;

  if (onlyWatchingCheck) {
    if (JSON.stringify(prof.nowWatching || null) === JSON.stringify(nextWatching)) return Promise.resolve(true);
  }

  prof.nowWatching = nextWatching;
  const nowTs = Date.now();
  const visitChanged = !prof.lastVisit || (nowTs - Number(prof.lastVisit)) > 6 * 3600 * 1000;
  if (visitChanged) prof.lastVisit = nowTs;
  profSaveLocal();

  if (!user.isLocal && !onlyWatchingCheck) {
    const uid = user.uid;
    if (isCloudWriteBlocked()) {
      try { localStorage.setItem('profDirty_' + uid, '1'); } catch (e) {}
      setSync();
      return Promise.resolve(false);
    }
    const runProfSave = async () => {
      if (isAccountDeletionInProgress() || !user || user.isLocal || user.uid !== uid || isCloudWriteBlocked()) return false;
      const prevUrlsSnapshot = [..._lastCommittedProfStorageUrls];
      const bucket = getFirebaseStorageBucket();
      await offloadProfileMediaToStorage(uid, prof);
      if (isAccountDeletionInProgress() || !user || user.isLocal || user.uid !== uid || isCloudWriteBlocked()) return false;

      const curWatching = items
        .filter(i => i.status === 'Смотрю/Читаю')
        .sort((a, b) => (b.updatedAt || b.id) - (a.updatedAt || a.id))[0];
      const curNwPoster = curWatching && curWatching.poster && !String(curWatching.poster).startsWith('data:') ? curWatching.poster : '';
      prof.nowWatching = curWatching ? { id: curWatching.id, title: curWatching.title, poster: curNwPoster, category: curWatching.category } : null;

      const cleanProfPayload = buildCleanProfPayloadForCloud(uid, true);
      const profFingerprint = JSON.stringify({ ...cleanProfPayload, lastVisit: 0, colRev: 0, colCount: 0, colClearedRev: 0 });
      if (profFingerprint === _lastSavedProfJson) {
        try { localStorage.removeItem('profDirty_' + uid); } catch (e) {}
        setSync();
        return true;
      }
      if (typeof uiT !== 'undefined' && uiT) {
        clearTimeout(uiT);
        uiT = 0;
      }
      _lastSavedProfJson = profFingerprint;
      try {
        await track(setDoc(doc(db, 'items', 'prof_' + uid), cleanProfPayload, { merge: true }));
        try { localStorage.removeItem('profDirty_' + uid); } catch (e) {}
        profSaveLocal(true);
        recordLastCloudSyncTimestamp(uid);
        if (getUnsyncedPendingCounts().total === 0) resetPendingQueueAutoRetry();
        setSync();

        const activeProfUrls = [cleanProfPayload.cover, cleanProfPayload.avatar].filter(u => typeof u === 'string' && u.length > 0);
        if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.collectSupersededStorageUrls === 'function' && prevUrlsSnapshot.length) {
          const toDeleteUrls = KirokuEngine.collectSupersededStorageUrls(prevUrlsSnapshot, activeProfUrls, uid, bucket);
          toDeleteUrls.forEach(oldUrl => {
            deleteFirebaseStorageObjectByUrlOrPath(uid, oldUrl).catch(() => {});
          });
        }
        _lastCommittedProfStorageUrls = activeProfUrls.filter(u => Boolean(KirokuEngine?.extractFirebaseStorageObjectPath?.(u, bucket)));
        return true;
      } catch (e) {
        _lastSavedProfJson = '';
        try { localStorage.setItem('profDirty_' + uid, '1'); } catch (e2) {}
        handleCloudError(e, false);
        return false;
      }
    };
    const nextProfChain = _profCloudChain.catch(() => {}).then(runProfSave);
    _profCloudChain = nextProfChain;
    return nextProfChain;
  }
  return Promise.resolve(true);
};

// Очередь и дебаунс сохранения документов в Firestore (устраняет гонки запросов при быстрых кликах подряд)
const _cloudSaveTimers = new Map();
const _cloudSaveChains = new Map();
const _localPendingWrites = new Map();

const cloudSave = it => {
  if (!it || isAccountDeletionInProgress()) return Promise.resolve();
  it.updatedAt = Date.now();
  fix(it);
  if (!user || user.isLocal) {
    saveLocalItems();
    setSync();
    return Promise.resolve();
  }
  if (isCloudWriteBlocked()) {
    it.dirty = true;
    invalidateDirtyItemsCache();
    if (isChunkStorageEnabled()) {
      try { localStorage.setItem('colChunksDirty_' + user.uid, '1'); } catch (e) {}
    }
    saveLocalItems();
    setSync();
    return Promise.resolve();
  }
  it.dirty = true;
  invalidateDirtyItemsCache();
  if (isChunkStorageEnabled()) {
    try { localStorage.setItem('colChunksDirty_' + user.uid, '1'); } catch (e) {}
  }
  saveLocalItems();

  // Компактное чанковое сохранение: вместо 1 записи на каждый тайтл и шторма чтений — 1 сжатая запись с дебаунсом 1.8 сек
  if (isChunkStorageEnabled()) {
    return scheduleChunkCloudSync(false).then(ok => {
      if (!ok && _chunkStorageDenied) {
        return legacyCloudSaveSingleItem(it);
      }
    });
  }
  return legacyCloudSaveSingleItem(it);
};

function legacyCloudSaveSingleItem(it) {
  const docId = getCloudDocId(it);
  _localPendingWrites.set(docId, it.updatedAt);

  if (_cloudSaveTimers.has(docId)) {
    clearTimeout(_cloudSaveTimers.get(docId).timer);
    _cloudSaveTimers.get(docId).resolve();
  }

  return new Promise(resolve => {
    const timer = setTimeout(() => {
      _cloudSaveTimers.delete(docId);
      const latestItem = items.find(x => x.id === it.id) || it;
      if (isCloudWriteBlocked()) {
        latestItem.dirty = true;
        invalidateDirtyItemsCache();
        saveLocalItems();
        setSync();
        resolve();
        return;
      }
      const committedUpdatedAt = Number(latestItem.updatedAt || 0);
      const legacyUid = user.uid;
      const prevChain = _cloudSaveChains.get(docId) || Promise.resolve();
      const nextChain = prevChain
        .catch(() => {})
        .then(async () => {
          await offloadCollectionBase64MediaToStorage(legacyUid, [latestItem], { liveItems: items });
          const { payload } = prepareTitleForCloud(latestItem, legacyUid);
          return await track(setDoc(doc(db, 'items', docId), payload));
        })
        .then(() => {
          const canClear = (typeof KirokuEngine !== 'undefined' && KirokuEngine.shouldClearDirtyAfterCommit)
            ? KirokuEngine.shouldClearDirtyAfterCommit(latestItem.updatedAt, committedUpdatedAt)
            : Number(latestItem.updatedAt || 0) === committedUpdatedAt;
          if (latestItem.dirty && canClear) {
            delete latestItem.dirty;
            invalidateDirtyItemsCache();
            flushLocalItemsNow(false);
          }
          scheduleColRevBump();
          setSync();
        })
        .catch(e => {
          latestItem.dirty = true;
          invalidateDirtyItemsCache();
          flushLocalItemsNow(false);
          handleCloudError(e, false);
        })
        .finally(() => {
          if (_cloudSaveChains.get(docId) === nextChain) _cloudSaveChains.delete(docId);
          resolve();
        });
      _cloudSaveChains.set(docId, nextChain);
    }, 450);
    _cloudSaveTimers.set(docId, { timer, resolve });
  });
}

async function startLocalMode(msg) {
  _authStateResolved = true;
  _cloudSessionToken++;
  if (unsub) { unsub(); unsub = null; }
  _activeCloudSessionUid = '';
  _hydratedLocalUid = '';
  _hydrateLocalPromise = null;
  clearCloudErrorState();
  if (typeof resetSessionMemoryState === 'function') resetSessionMemoryState();
  requestPersistentStorageSafe();
  try { localStorage.setItem('useLocalMode', '1'); } catch (e) {}
  resetProfObjectToDefault();
  try { Object.assign(prof, JSON.parse(localStorage.getItem('prof_local_user') || localStorage.getItem('prof') || '{}')); } catch (e) {}
  const idbProf = (await idbVault.get('prof_local_user')) || (await idbVault.get('prof'));
  if (idbProf && typeof idbProf === 'object') {
    Object.assign(prof, { ...idbProf, avatar: prof.avatar || idbProf.avatar || '', cover: prof.cover || idbProf.cover || '' });
  }
  user = { uid: 'local_user', isLocal: true, displayName: prof.name || 'Моя коллекция', email: '', photoURL: prof.avatar || '', metadata: { creationTime: new Date().toISOString() } };
  $('authScreen').style.display = 'none'; $('appScreen').style.display = 'block';
  $('hdrAvatar').src = user.photoURL || FALL; $('profName').textContent = user.displayName; $('avatar').src = user.photoURL || FALL;
  items = await loadLocalItemsAsync('local_user'); loaded = true; setSync(); refresh(); profPaint();
  if (!cgGrid.children.length) cgLoad(true); homeTab();
  if (typeof window.scheduleWeeklyBackupCheck === 'function') {
    window.scheduleWeeklyBackupCheck(600);
  }
  if (msg) toast(msg);
}

// Перенос локальной коллекции в облако (Этап 1 п.7):
// Спрашивает один раз на аккаунт и устройство, запоминает отказ, позволяет удалить локальную копию,
// объединяет локальные данные с облачными без потери полей, а также вызывается кнопкой из окна «Данные»
async function checkMigrateLocalItemsToCloud(manual = false) {
  if (!user || user.isLocal) {
    if (manual) toast('Перенос доступен только при входе в облачный аккаунт', true);
    return;
  }
  const declineKey = 'localMigrateDeclined_' + user.uid;
  const doneKey = 'localMigrateDone_' + user.uid;
  if (!manual && (localStorage.getItem(declineKey) === '1' || localStorage.getItem(doneKey) === '1')) return;

  try {
    const localArr = await loadLocalItemsAsync('local_user');
    if (!localArr.length) {
      if (manual) toast('Локальная копия на этом устройстве пуста.');
      return;
    }

    const toInsert = [];
    const toMerge = [];
    localArr.forEach(loc => {
      const match = findDuplicateMatch(loc, items);
      if (!match) {
        toInsert.push(loc);
      } else {
        // Проверяем, есть ли в локальной записи дополнительные данные (оценка, заметка, списки), которых нет в облачной
        const merged = mergeTwoDuplicateItems(match, loc);
        if (JSON.stringify(merged) !== JSON.stringify(match)) {
          toMerge.push(merged);
        }
      }
    });

    if (!toInsert.length && !toMerge.length) {
      try { localStorage.setItem(doneKey, '1'); } catch (e) {}
      if (manual) {
        if (await uiConfirm(`Все записи из локальной копии (${localArr.length} шт.) уже присутствуют в твоём облачном аккаунте.\nУдалить локальную копию с устройства?`, 'Удалить локальную копию', true)) {
          localStorage.removeItem('localItems');
          localStorage.removeItem('items_local_user');
          await Promise.allSettled([idbVault.del('localItems'), idbVault.del('items_local_user')]);
          toast('Локальная копия очищена ✓');
        }
      }
      return;
    }

    let actionChoice = 'migrate';
    const ok = await dlgOpen(() => {
      $('dlgTitle').textContent = `☁ Найдена локальная коллекция (${localArr.length} шт.)`;
      $('dlgText').textContent = `Новых тайтлов для добавления: ${toInsert.length} шт.\nСуществующих тайтлов для дополнения данными: ${toMerge.length} шт.\nОблачные данные не стираются — записи аккуратно объединятся.`;
      const body = $('dlgBody'); body.replaceChildren();
      const sel = el('select');
      sel.add(new Option(`☁ Перенести и объединить с облаком (+${toInsert.length} новых, ${toMerge.length} дополнить)`, 'migrate'));
      sel.add(new Option('⏭ Не переносить сейчас (больше не спрашивать при входе)', 'decline'));
      sel.add(new Option('🗑 Удалить локальную копию без переноса', 'delete_local'));
      sel.onchange = () => { actionChoice = sel.value; };
      body.append(sel);
    }, 'Выполнить', false, () => actionChoice);

    if (!ok) {
      if (!manual) {
        try { localStorage.setItem(declineKey, '1'); } catch (e) {}
      }
      return;
    }

    if (ok === 'decline') {
      try { localStorage.setItem(declineKey, '1'); } catch (e) {}
      toast('Хорошо! Перенести локальную коллекцию всегда можно вручную в окне «💾 Данные».');
      return;
    }

    if (ok === 'delete_local') {
      if (!(await uiConfirm(`Точно удалить локальную копию (${localArr.length} тайтлов) с этого устройства без переноса?`, 'Удалить локальную копию', true))) return;
      localStorage.removeItem('localItems');
      localStorage.removeItem('items_local_user');
      await Promise.allSettled([idbVault.del('localItems'), idbVault.del('items_local_user')]);
      try { localStorage.setItem(doneKey, '1'); } catch (e) {}
      toast('Локальная копия удалена.');
      return;
    }

    // Выполняем перенос и объединение с откатом при ошибке облака (Этап 1 п.3)
    const prevSnapshot = items.map(x => ({ ...x }));
    const usedIds = new Set(items.map(i => String(i.id)));
    const preparedInsert = toInsert.map(loc => {
      let idVal = Number(loc.id) || 0;
      while (!idVal || usedIds.has(String(idVal))) idVal = newId();
      usedIds.add(String(idVal));
      return fix({ ...loc, id: idVal, _docId: user.uid + '_' + idVal });
    });

    const allToSave = [...preparedInsert, ...toMerge];
    await batchSaveItems(allToSave, { requireCloud: true });

    toMerge.forEach(m => {
      const idx = items.findIndex(x => x.id === m.id);
      if (idx > -1) items[idx] = m;
    });
    items.push(...preparedInsert);
    items = deduplicateListByIdAndCleanupCloud(items, false);
    saveLocalItems();
    localStorage.removeItem('localItems');
    localStorage.removeItem('items_local_user');
    await Promise.allSettled([idbVault.del('localItems'), idbVault.del('items_local_user')]);
    try {
      localStorage.setItem(doneKey, '1');
      localStorage.removeItem(declineKey);
    } catch (e) {}
    refresh();
    toast(`Локальная коллекция перенесена: +${preparedInsert.length} новых, обновлено ${toMerge.length} шт.!`);
  } catch (e) {
    toast('Ошибка переноса локальной коллекции: ' + (e.code || e.message), true);
  }
}

async function flushPendingCloudChanges(showToast = false, flushOpts = {}) {
  if (isAccountDeletionInProgress()) return false;
  if (!user || user.isLocal || isCloudWriteBlocked()) return false;
  const uid = user.uid;
  if (!isInitialCloudSyncDone(uid) || isInitialCloudSyncBlocked(uid)) return false;

  // Ждём текущую запись чанков, но не бесконечно: при превышении лимита откладываем отправку и повторяем позже
  const flushWaitDeadline = Date.now() + 90000;
  while (_chunkSyncInFlight || _chunkCommitInFlight) {
    const waitLeftMs = flushWaitDeadline - Date.now();
    if (waitLeftMs <= 0) {
      if (navigator.onLine && !isCloudQuotaBlocked()) schedulePendingQueueAutoRetry(uid);
      setSync();
      return false;
    }
    let flushWaitTimer = 0;
    await Promise.race([
      Promise.allSettled([_chunkSyncInFlight, _chunkCommitInFlight].filter(Boolean)),
      new Promise(resolve => { flushWaitTimer = setTimeout(resolve, waitLeftMs); })
    ]);
    clearTimeout(flushWaitTimer);
  }
  if (isAccountDeletionInProgress()) return false;
  if (!user || user.isLocal || user.uid !== uid || isCloudWriteBlocked()) return false;
  if (!isInitialCloudSyncDone(uid) || isInitialCloudSyncBlocked(uid)) return false;

  invalidateDirtyItemsCache();
  const pendingDeletes = getPendingDeletes(uid);
  const dirtyItems = items.filter(x => x && x.dirty);
  let dirtyProf = false;
  let dirtyChunks = false;
  try {
    dirtyProf = localStorage.getItem('profDirty_' + uid) === '1';
    dirtyChunks = localStorage.getItem('colChunksDirty_' + uid) === '1';
  } catch (e) {}
  if (typeof hasPendingUiProfileSync === 'function' && hasPendingUiProfileSync()) {
    dirtyProf = true;
    clearTimeout(uiT);
    uiT = 0;
  }
  if (!pendingDeletes.length && !dirtyItems.length && !dirtyProf && !dirtyChunks) return true;

  try {
    if (isChunkStorageEnabled() && (dirtyItems.length || pendingDeletes.length || dirtyChunks)) {
      // Объединяем грязный профиль прямо в финальный writeBatch сохранения чанков — без дублирующей записи в prof_!
      if (dirtyProf) {
        await offloadProfileMediaToStorage(uid, prof);
      }
      const extraProfPayload = dirtyProf ? buildCleanProfPayloadForCloud(uid, false) : null;
      const ok = await runSerializedChunkWrite(uid, items, {
        silent: !showToast,
        throwOnError: false,
        extraProfPayload,
        skipServerRevCheck: Boolean(flushOpts?.skipServerRevCheck)
      });
      if (ok) {
        if (pendingDeletes.length) removePendingDeletes(pendingDeletes, uid);
        recordLastCloudSyncTimestamp(uid);
        resetPendingQueueAutoRetry();
        setSync();
        if (showToast) toast('Отложенные локальные изменения отправлены в облако ✓');
        return true;
      }
      if (isChunkStorageEnabled()) {
        // Если коллекция пуста и сохранение чанков было отклонено защитой пустой перезаписи,
        // но есть несохранённый профиль (dirtyProf) — отправляем профиль независимо, чтобы не зависала плашка изменений!
        if (dirtyProf && items.length === 0) {
          _lastSavedProfJson = '';
          const profOk = await profCloud(false);
          if (profOk) recordLastCloudSyncTimestamp(uid);
          setSync();
          if (profOk && !dirtyItems.length && !pendingDeletes.length) {
            resetPendingQueueAutoRetry();
            if (showToast) toast('Профиль синхронизирован с облаком ✓');
            return true;
          }
        }
        if (navigator.onLine && !isCloudQuotaBlocked()) schedulePendingQueueAutoRetry(uid);
        return false;
      }
    }

    if (dirtyChunks && !isChunkStorageEnabled()) {
      try { localStorage.removeItem('colChunksDirty_' + uid); } catch (e) {}
    }

    if (pendingDeletes.length) {
      for (let i = 0; i < pendingDeletes.length; i += 350) {
        const chunk = pendingDeletes.slice(i, i + 350);
        const b = writeBatch(db);
        chunk.forEach(dId => b.delete(doc(db, 'items', dId)));
        await track(b.commit());
        removePendingDeletes(chunk, uid);
      }
    }
    if (dirtyItems.length) {
      for (let i = 0; i < dirtyItems.length; i += 350) {
        const chunk = dirtyItems.slice(i, i + 350);
        const committedTs = new Map(chunk.map(dIt => [String(dIt.id), Number(dIt.updatedAt || 0)]));
        const b = writeBatch(db);
        chunk.forEach(dIt => {
          const { docId, payload } = prepareTitleForCloud(dIt, uid);
          b.set(doc(db, 'items', docId), payload);
        });
        await track(b.commit());
        chunk.forEach(dIt => {
          const ts = committedTs.get(String(dIt.id));
          const canClear = (typeof KirokuEngine !== 'undefined' && KirokuEngine.shouldClearDirtyAfterCommit)
            ? KirokuEngine.shouldClearDirtyAfterCommit(dIt.updatedAt, ts)
            : Number(dIt.updatedAt || 0) === Number(ts || 0);
          if (canClear) delete dIt.dirty;
        });
        invalidateDirtyItemsCache();
      }
      flushLocalItemsNow(false);
    }
    if (dirtyProf) {
      _lastSavedProfJson = '';
      const profOk = await profCloud(false);
      if (!profOk) {
        setSync();
        return false;
      }
    }
    if (dirtyItems.length || pendingDeletes.length) {
      scheduleColRevBump();
    }
    try { localStorage.removeItem('colChunksDirty_' + uid); } catch (e) {}
    recordLastCloudSyncTimestamp(uid);
    setSync();
    if (showToast) toast('Отложенные локальные изменения отправлены в облако ✓');
    return true;
  } catch (err) {
    handleCloudError(err, !showToast);
    return false;
  }
}

async function syncItemsFromCloud(effUid, force = false, syncOpts = {}) {
  if (!effUid || !user || user.isLocal) return;
  if (_cloudSyncInFlight) return _cloudSyncInFlight;
  if (!force && (isCloudQuotaBlocked() || window.__FIREBASE_OFFLINE_FALLBACK || !navigator.onLine)) {
    markInitialCloudSyncBlocked(effUid);
    return;
  }
  if (!auth.currentUser && !window.__FIREBASE_OFFLINE_FALLBACK) {
    markInitialCloudSyncBlocked(effUid);
    return;
  }

  _cloudSyncInFlight = (async () => {
    try {
      let ownList = null;
      let loadedFromChunks = false;
      let profConfirmedFromServer = Boolean(syncOpts && syncOpts.profFromServer);
      const pendingDeletesArr = getPendingDeletes(effUid);

      // 1. Быстрая загрузка из компактных чанков (1–2 чтения Firestore на 500+ тайтлов вместо 500 чтений!)
      let checkingLegacyAfterEmptyV2 = false;
      if (isChunkStorageEnabled() && prof.colStorageV2) {
        const chunkCnt = Math.max(0, Number(prof.colChunkCount || 0));
        if (chunkCnt === 0) {
          if (items.length === 0) {
            // Если в профиле colStorageV2=true и chunkCnt===0 при пустой локальной коллекции — сначала проверяем legacy-документы на сервере!
            checkingLegacyAfterEmptyV2 = true;
          } else {
            ownList = [];
            loadedFromChunks = true;
          }
        } else {
          try {
            let unpacked = null;
            try {
              unpacked = await loadCollectionChunksFromCloud(effUid, chunkCnt, Boolean(force), {
                chunkPrefix: prof.colChunkPrefix || '',
                prefetchedChunks: syncOpts.prefetchedChunks,
                token: syncOpts.token || '',
                fastRest: Boolean(syncOpts.fastRest || items.length === 0)
              });
            } catch (firstChunkErr) {
              const firstCode = String(firstChunkErr?.code || '').toLowerCase();
              if (firstCode.includes('permission-denied') && auth.currentUser && typeof auth.currentUser.getIdToken === 'function') {
                const freshTok = await withCloudTimeout(auth.currentUser.getIdToken(true), 6000).catch(() => '');
                unpacked = await loadCollectionChunksFromCloud(effUid, chunkCnt, Boolean(force), {
                  chunkPrefix: prof.colChunkPrefix || '',
                  token: freshTok || syncOpts.token || '',
                  fastRest: Boolean(syncOpts.fastRest || items.length === 0)
                });
              } else {
                throw firstChunkErr;
              }
            }
            if (Array.isArray(unpacked)) {
              // Фильтруем распакованные чанки по pendingDeletes и _recentlyDeletedIds, чтобы удалённые офлайн тайтлы не воскресали!
              const filteredUnpacked = (typeof KirokuEngine !== 'undefined' && KirokuEngine.filterUnpackedItemsByDeletes)
                ? KirokuEngine.filterUnpackedItemsByDeletes(unpacked, pendingDeletesArr, window._recentlyDeletedIds, effUid)
                : unpacked;
              ownList = deduplicateListByIdAndCleanupCloud(filteredUnpacked, false);
              loadedFromChunks = true;
            }
          } catch (chunkErr) {
            const code = String(chunkErr?.code || '').toLowerCase();
            if (code.includes('permission-denied')) {
              if (!prof.colStorageV2) _chunkStorageDenied = true;
            } else if (
              isQuotaError(chunkErr)
              || (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.shouldFallbackAfterCloudReadError === 'function' && !KirokuEngine.shouldFallbackAfterCloudReadError(chunkErr))
            ) {
              throw chunkErr;
            }
            // При ошибке структуры/отсутствия чанка пробуем fallback-запрос по userId ниже
          }
        }
      }

      // 2. Однополевой fallback-запрос (БЕЗ составного индекса kind+userId, подхватывает даже старые записи без kind=="title"!)
      let snapFromCache = false;
      if (!loadedFromChunks) {
        const mustReadServer = Boolean((force || checkingLegacyAfterEmptyV2) && navigator.onLine);
        const queryOpts = { restUid: effUid, token: syncOpts.token || '', fastRest: Boolean(syncOpts.fastRest || items.length === 0) };
        let docsList = [];
        try {
          const snapAll = await readDocsResilient(query(collection(db, 'items'), where('userId', '==', effUid)), mustReadServer, CLOUD_OP_TIMEOUT_MS, queryOpts);
          snapFromCache = Boolean(snapAll?.metadata?.fromCache);
          docsList = snapAll.docs;
        } catch (singleErr) {
          const canFallbackQuery = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.shouldFallbackAfterCloudReadError === 'function')
            ? KirokuEngine.shouldFallbackAfterCloudReadError(singleErr)
            : !isQuotaError(singleErr);
          if (!canFallbackQuery) throw singleErr;
          const snapFallback = await readDocsResilient(query(collection(db, 'items'), where('kind', '==', 'title'), where('userId', '==', effUid)), mustReadServer, CLOUD_OP_TIMEOUT_MS);
          snapFromCache = Boolean(snapFallback?.metadata?.fromCache);
          docsList = snapFallback.docs;
        }
        if (!snapFromCache) clearCloudErrorState(effUid);

        // Если прямой запрос prof_{uid} ранее не прошёл, восстанавливаем профиль прямо из ответа userId==effUid
        const recoveredProfDoc = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.extractProfileDocFromCloudDocs === 'function')
          ? KirokuEngine.extractProfileDocFromCloudDocs(docsList, effUid)
          : null;
        if (recoveredProfDoc && (!_cloudProfLoaded || (!snapFromCache && Number(recoveredProfDoc.colRev || 0) > Number(prof.colRev || 0)))) {
          applyServerProfileDocToLocal(effUid, recoveredProfDoc, snapFromCache);
        }
        if (recoveredProfDoc && !snapFromCache) {
          profConfirmedFromServer = true;
        }

        // Если в ответе userId==effUid уже есть чанки prof_col_*, отбираем только активную ревизию по prof.colChunkPrefix / chunkRev!
        const rawDiscoveredChunkEntries = docsList
          .filter(d => d.id.startsWith(`prof_col_${effUid}_`) || Boolean(d.data()?.isColChunk))
          .map(d => ({ id: d.id, data: d.data() }));
        const discoveredChunks = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.selectActiveDiscoveredChunks === 'function')
          ? KirokuEngine.selectActiveDiscoveredChunks(rawDiscoveredChunkEntries, prof, effUid)
          : rawDiscoveredChunkEntries.map(e => e.data);
        const pendingDelSet = new Set(pendingDeletesArr);
        const extractedLegacyDocs = deduplicateListByIdAndCleanupCloud(
          docsList
            .filter(d => {
              if (d.id.startsWith('prof_')) return false;
              const raw = d.data();
              if (!raw || raw.isProfile || raw.isColChunk || raw.kind === 'profile') return false;
              if (!isTitleDoc(raw)) return false;
              const rawId = raw.id;
              if (pendingDelSet.has(d.id) || (rawId != null && pendingDelSet.has(String(rawId))) || (rawId != null && pendingDelSet.has(`${effUid}_${rawId}`))) return false;
              if (window._recentlyDeletedIds && (window._recentlyDeletedIds.has(d.id) || window._recentlyDeletedIds.has(String(rawId)) || window._recentlyDeletedIds.has(`${effUid}_${rawId}`))) return false;
              return true;
            })
            .map(d => fix({ ...d.data(), _docId: d.id })),
          false
        );
        if (discoveredChunks.length > 0 && isChunkStorageEnabled()) {
          const expectedChunks = Math.max(Number(prof.colChunkCount || 0), ...discoveredChunks.map(c => Number(c?.chunkTotal || 0)), 1);
          const validDiscovered = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.validateLoadedChunks === 'function')
            ? KirokuEngine.validateLoadedChunks(discoveredChunks, expectedChunks).valid
            : discoveredChunks.length >= expectedChunks;
          if (!validDiscovered) {
            const err = new Error('Получен неполный набор облачных чанков коллекции');
            err.code = 'unavailable';
            throw err;
          }
          const unpackedFromFallback = KirokuEngine.unpackCollectionChunks(discoveredChunks).map(fix);
          const filteredFromFallback = (typeof KirokuEngine !== 'undefined' && KirokuEngine.filterUnpackedItemsByDeletes)
            ? KirokuEngine.filterUnpackedItemsByDeletes(unpackedFromFallback, pendingDeletesArr, window._recentlyDeletedIds, effUid)
            : unpackedFromFallback;
          ownList = deduplicateListByIdAndCleanupCloud(filteredFromFallback, false);
          loadedFromChunks = true;
          prof.colStorageV2 = true;
          prof.colChunkCount = Math.max(Number(prof.colChunkCount || 0), expectedChunks);
          profSaveLocal(true);
        } else if (extractedLegacyDocs.length > 0) {
          ownList = extractedLegacyDocs;
        } else if (prof.colStorageV2 && Number(prof.colChunkCount || 0) > 0 && isChunkStorageEnabled()) {
          // Профиль ожидает V2-чанки, но они не прочитались полностью — не допускаем обрезку коллекции!
          const err = new Error('Не удалось загрузить облачные чанки коллекции');
          err.code = 'unavailable';
          throw err;
        } else {
          ownList = extractedLegacyDocs;
        }
      } else {
        clearCloudErrorState(effUid);
      }

      // Защита legacy-коллекции на новом устройстве: если профиль не переведён на V2 (или V2 с 0 чанков при пустой коллекции), ответ пришёл пустым из кэша/офлайна — блокируем запись чанков!
      const explicitEmptyFromOpts = Boolean(syncOpts && syncOpts.explicitEmptyAllowed);
      const expectedRemoteItems = !Boolean(explicitEmptyFromOpts || isExplicitEmptyDeletePending(effUid))
        && (Number(prof.colCount || 0) > 0 || Number(prof.colChunkCount || 0) > 0);
      const blockLegacyEmpty = (!loadedFromChunks && (
        (checkingLegacyAfterEmptyV2 && ownList.length === 0 && (snapFromCache || !navigator.onLine)) ||
        (typeof KirokuEngine !== 'undefined' && KirokuEngine.shouldBlockLegacyEmptyInitialSync
          ? KirokuEngine.shouldBlockLegacyEmptyInitialSync({
              colStorageV2: Boolean(prof.colStorageV2),
              loadedCount: ownList.length,
              fromCache: snapFromCache,
              isOnline: navigator.onLine
            })
          : (!prof.colStorageV2 && ownList.length === 0 && (snapFromCache || !navigator.onLine)))
      )) || (ownList.length === 0 && expectedRemoteItems);
      if (blockLegacyEmpty) {
        markInitialCloudSyncBlocked(effUid);
        loaded = true;
        profPaint();
        refresh();
        homeTab();
        setSync();
        return false;
      }

      if (ownList.length > 0) {
        try { localStorage.setItem('cloudHadSynced_' + effUid, '1'); } catch (e) {}
      }

      // Умное объединение несинхронизированных локальных правок (dirty: true) с облаком по updatedAt и дополняющим полям
      const dirtyLocalItems = items.filter(x => x && x.dirty);
      let dirtyMergedNeedsPush = dirtyLocalItems.length;
      if (dirtyLocalItems.length) {
        if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mergeCloudListWithDirtyLocal === 'function') {
          const mergeRes = KirokuEngine.mergeCloudListWithDirtyLocal(ownList, items);
          ownList = mergeRes.items.map(fix);
          dirtyMergedNeedsPush = mergeRes.dirtyStillPendingCount;
        } else {
          dirtyLocalItems.forEach(dIt => {
            const oIdx = ownList.findIndex(o => String(o.id) === String(dIt.id));
            if (oIdx > -1) {
              if ((dIt.updatedAt || 0) >= (ownList[oIdx].updatedAt || 0)) ownList[oIdx] = dIt;
            } else {
              ownList.push(dIt);
            }
          });
        }
        if (dirtyMergedNeedsPush > 0 && isChunkStorageEnabled()) {
          try { localStorage.setItem('colChunksDirty_' + effUid, '1'); } catch (e) {}
        }
      }

      // Сохраняем локально загруженные base64-обложки, если облачный документ пришёл без постера и не новее локального
      if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.preserveLocalUploadedPostersOnCloudMerge === 'function' && items.length > 0) {
        ownList = KirokuEngine.preserveLocalUploadedPostersOnCloudMerge(ownList, items);
      }

      const syncMetaBefore = getCloudSyncMeta(effUid);
      const explicitEmpty = Boolean(explicitEmptyFromOpts || isExplicitEmptyDeletePending(effUid));
      const prevCount = items.length;
      if (
        !profConfirmedFromServer
        && !snapFromCache
        && ownList.length === 0
        && prevCount > 0
        && Number(prof.colCount || 0) === 0
        && Number(prof.colClearedRev || 0) > Number(syncMetaBefore.ackClearedRev || 0)
        && navigator.onLine
        && !isCloudQuotaBlocked()
      ) {
        try {
          const verifyProfSnap = await readDocResilient(doc(db, 'items', 'prof_' + effUid), true, CLOUD_READ_SDK_TIMEOUT_MS, { token: syncOpts.token || '' });
          if (verifyProfSnap && verifyProfSnap.exists() && !verifyProfSnap.metadata?.fromCache) {
            applyServerProfileDocToLocal(effUid, verifyProfSnap.data(), false);
            profConfirmedFromServer = true;
          }
        } catch (verifyProfErr) {}
      }

      const emptyPlan = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.evaluateEmptyCloudReconciliation === 'function')
        ? KirokuEngine.evaluateEmptyCloudReconciliation({
            prevCount,
            ownListCount: ownList.length,
            explicitEmptyLocal: explicitEmpty,
            profFromServer: profConfirmedFromServer,
            snapFromCache,
            remoteColCount: prof.colCount != null ? Number(prof.colCount) : null,
            remoteColRev: Number(prof.colRev || 0),
            remoteClearedRev: Number(prof.colClearedRev || 0),
            localAckClearedRev: Number(syncMetaBefore.ackClearedRev || 0)
          })
        : {
            action: ownList.length > 0 ? 'apply_non_empty' : (explicitEmpty ? 'apply_empty' : (prevCount === 0 ? 'restore_safety_or_empty' : 'keep_local_protect')),
            forceResetLocal: Boolean(explicitEmpty && ownList.length === 0),
            shouldClearDirtyChunksFlag: false,
            ackClearedRev: 0,
            updateSyncMetaColRev: !(!explicitEmpty && prevCount > 0 && ownList.length === 0)
          };

      if (emptyPlan.action === 'apply_empty' || emptyPlan.action === 'apply_remote_clear') {
        items = [];
        loaded = true;
        if (emptyPlan.shouldClearDirtyChunksFlag) {
          try { localStorage.removeItem('colChunksDirty_' + effUid); } catch (e) {}
          if (pendingDeletesArr.length) removePendingDeletes(pendingDeletesArr, effUid);
        }
        if (explicitEmpty) setExplicitEmptyDeletePending(effUid, false);
        saveLocalItems(true);
      } else if (emptyPlan.action === 'restore_safety_or_empty') {
        const sb = await idbVault.get(getUidStorageKey('safetyBackup'));
        if (Array.isArray(sb) && sb.length > 0 && items.length === 0) {
          items = deduplicateListByIdAndCleanupCloud(sb.filter(isTitleDoc).map(fix), false);
          loaded = true;
          refresh();
          toast(`Восстановлено из локальной страховочной копии: ${items.length} тайтлов`);
        } else {
          items = [];
          loaded = true;
        }
      } else if (emptyPlan.action === 'keep_local_protect') {
        loaded = true;
      } else {
        items = ownList;
        loaded = true;
        saveLocalItems(explicitEmpty && items.length === 0);
      }

      // Первичная облачная синхронизация успешно завершена и слита с локальными dirty-правками — снимаем блокировку записи чанков
      markInitialCloudSyncDone(effUid);

      const nextAckClearedRev = Math.max(
        Number(syncMetaBefore.ackClearedRev || 0),
        Number(emptyPlan.ackClearedRev || 0)
      );
      setCloudSyncMeta({
        lastFullSyncAt: Date.now(),
        ...(emptyPlan.updateSyncMetaColRev ? { colRev: Number(prof.colRev || 0) } : {}),
        ...(Number(prof.colClearedRev || 0) > 0 ? { colClearedRev: Number(prof.colClearedRev || 0) } : {}),
        ...(nextAckClearedRev > 0 ? { ackClearedRev: nextAckClearedRev } : {}),
        colCount: items.length
      }, effUid);

      let hasDirtyChunks = false;
      let hasDirtyProf = false;
      try {
        hasDirtyChunks = localStorage.getItem('colChunksDirty_' + effUid) === '1';
        hasDirtyProf = localStorage.getItem('profDirty_' + effUid) === '1';
      } catch (e) {}

      // Если загрузили старым способом (500 отдельных доков), 1 раз упаковываем в компактные чанки, чтобы все будущие загрузки стоили 1–2 чтения!
      if (!syncOpts?.deferPostSyncPush) {
        if (!loadedFromChunks && isChunkStorageEnabled() && items.length > 0 && !isCloudWriteBlocked()) {
          const extraProfPayload = hasDirtyProf ? buildCleanProfPayloadForCloud(effUid, false) : null;
          const packedOk = await runSerializedChunkWrite(effUid, items, { silent: true, extraProfPayload, skipServerRevCheck: true }).catch(() => false);
          if (packedOk && pendingDeletesArr.length) removePendingDeletes(pendingDeletesArr, effUid);
        } else if (dirtyMergedNeedsPush > 0 || pendingDeletesArr.length || hasDirtyChunks || hasDirtyProf) {
          await flushPendingCloudChanges(false, { skipServerRevCheck: true });
        }
      }

      if (!profTried) {
        profTried = true;
        setTimeout(() => checkMigrateLocalItemsToCloud(false), 1200);
        setTimeout(() => { if (typeof restoreUncertainMatchesFromStorage === 'function') restoreUncertainMatchesFromStorage(); }, 800);
      }
      profPaint();
      refresh();
      homeTab();
      setSync();
      return true;
    } catch (err) {
      // Железобетонная защита: при ошибке квоты или сети НИКОГДА не затираем текущие items и блокируем перезапись облака до успешного sync!
      markInitialCloudSyncBlocked(effUid);
      if (items.length === 0) {
        const fallbackLocal = await loadLocalItemsAsync(effUid);
        if (fallbackLocal.length > 0) {
          items = deduplicateListByIdAndCleanupCloud(fallbackLocal, false);
        } else if (!isExplicitEmptyDeletePending(effUid)) {
          const sb = await idbVault.get(getUidStorageKey('safetyBackup'));
          if (Array.isArray(sb) && sb.length > 0) {
            items = deduplicateListByIdAndCleanupCloud(sb.filter(isTitleDoc).map(fix), false);
          }
        }
      }
      loaded = true;
      handleCloudError(err, false);
      profPaint();
      refresh();
      homeTab();
      return false;
    } finally {
      _cloudSyncInFlight = null;
    }
  })();

  return _cloudSyncInFlight;
}

window.flushLocalItemsNow = flushLocalItemsNow;
window.profSaveLocal = profSaveLocal;

window.forceCloudSyncNow = async function forceCloudSyncNow(manual = true) {
  if (!user || user.isLocal) {
    if (manual) toast('Сейчас включён локальный режим без облака.');
    return false;
  }
  if (!navigator.onLine) {
    setSync();
    if (items.length === 0) render();
    if (manual) toast('Нет подключения к сети — работаем на локальном кэше.', true);
    return false;
  }
  if (window.__FIREBASE_OFFLINE_FALLBACK) {
    setSync();
    if (items.length === 0) render();
    if (typeof window.retryFirebaseBootstrap === 'function') {
      return await window.retryFirebaseBootstrap(manual);
    } else if (manual) {
      toast('Firebase SDK не загрузился при старте — обнови страницу для подключения к облаку.', true);
    }
    return false;
  }
  if (!auth.currentUser) {
    if (manual) toast('Сессия авторизации ещё инициализируется, подожди пару секунд.', true);
    return false;
  }
  if (!manual && isCloudQuotaBlocked()) {
    if (needsInitialCloudSync(user.uid) && !_initialCloudRetryTimer) {
      scheduleInitialCloudLoadRetry(user.uid, _cloudSessionToken);
    }
    return false;
  }
  // Не допускаем параллельных загрузок из облака
  if (_initialCloudAttemptInFlight) {
    const prevOk = await _initialCloudAttemptInFlight;
    if (!manual || prevOk) {
      if (manual && prevOk && !cloudAccessError) toast('Синхронизация с облаком завершена ✓');
      return prevOk;
    }
  }
  if (_cloudSyncInFlight) {
    const prevSyncOk = await _cloudSyncInFlight;
    if (!manual || prevSyncOk) {
      if (manual && prevSyncOk && !cloudAccessError) toast('Синхронизация с облаком завершена ✓');
      return prevSyncOk;
    }
  }

  const effUid = user.uid;
  const sessionToken = _cloudSessionToken;
  if (_activeCloudSessionUid !== effUid) return false;

  // При ручном клике сбрасываем временный кулдаун и при таймауте/обрыве переподключаем транспорт Firestore
  const hadTransportIssue = cloudAccessError === 'timeout' || cloudAccessError === 'unavailable';
  clearTimeout(_initialCloudRetryTimer);
  _initialCloudRetryTimer = 0;
  _cloudEmptyNoticeDismissed = false;
  if (manual) {
    _initialCloudRetryCount = 0;
    clearCloudErrorState(effUid);
  }
  const showCalmLoad = items.length === 0;
  if (manual) _manualCloudSyncActive = true;
  if (showCalmLoad) {
    isInitialCloudLoading = true;
  }
  setSync();
  if (showCalmLoad) render();

  const runPromise = (async () => {
    try {
      if (hadTransportIssue) {
        await resetFirestoreNetworkTransport();
      }
      if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
      let cachedToken = '';
      if (auth.currentUser && typeof auth.currentUser.getIdToken === 'function') {
        try { cachedToken = await withCloudTimeout(auth.currentUser.getIdToken(), 6000); } catch (tokErr) {}
      }
      if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
      const prefetchedChunks = new Map();
      const specPlan = (items.length === 0 && navigator.onLine && isChunkStorageEnabled())
        ? ((typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.buildSpeculativeColdStartDocIds === 'function')
            ? KirokuEngine.buildSpeculativeColdStartDocIds(effUid, 1, prof?.colChunkPrefix || '')
            : { profileDocId: 'prof_' + effUid, chunkDocIds: [`prof_col_${effUid}_0`] })
        : { profileDocId: 'prof_' + effUid, chunkDocIds: [] };
      const specChunkTasks = specPlan.chunkDocIds.map(docId =>
        readDocResilient(doc(db, 'items', docId), true, CLOUD_READ_SDK_TIMEOUT_MS, { fastRest: true, token: cachedToken })
          .then(snap => { if (snap && snap.exists()) prefetchedChunks.set(docId, snap); })
          .catch(() => {})
      );
      let serverProfReadOk = false;
      const pSnap = await readDocResilient(doc(db, 'items', specPlan.profileDocId), navigator.onLine, CLOUD_READ_SDK_TIMEOUT_MS, { fastRest: true, token: cachedToken });
      if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
      serverProfReadOk = Boolean(pSnap && !pSnap.metadata?.fromCache);
      if (serverProfReadOk) {
        clearCloudErrorState(effUid);
      }
      if (pSnap.exists()) {
        const pd = pSnap.data();
        applyServerProfileDocToLocal(effUid, pd, Boolean(pSnap.metadata?.fromCache));
      }
      if (specChunkTasks.length && prof.colStorageV2 && Number(prof.colChunkCount || 0) > 0) {
        await Promise.allSettled(specChunkTasks);
      }
      if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
      // Сначала загружаем и сливаем облако с локальными dirty-правками, затем гарантируем отправку оставшейся очереди
      const manualSyncOk = await syncItemsFromCloud(effUid, true, { prefetchedChunks, token: cachedToken, fastRest: true, profFromServer: serverProfReadOk });
      if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
      const serverConfirmed = Boolean(
        manualSyncOk
        && isInitialCloudSyncDone(effUid)
        && !isInitialCloudSyncBlocked(effUid)
        && (items.length > 0 || (serverProfReadOk && Number(prof.colCount || 0) === 0 && Number(prof.colChunkCount || 0) === 0))
      );
      if (!serverConfirmed && items.length === 0) {
        if (_initialCloudSyncDoneUid === effUid) _initialCloudSyncDoneUid = '';
        markInitialCloudSyncBlocked(effUid);
      }
      if (!unsub && _activeCloudSessionUid === effUid && !isCloudQuotaBlocked()) {
        attachCloudProfileListener(effUid, sessionToken, serverConfirmed);
      }
      if (serverConfirmed) {
        stopInitialCloudSyncRetries();
        recordLastCloudSyncTimestamp(effUid);
        const pendingLeft = getUnsyncedPendingCounts();
        let dirtyChunksLeft = false;
        try { dirtyChunksLeft = localStorage.getItem('colChunksDirty_' + effUid) === '1'; } catch (e) {}
        if (pendingLeft.total > 0 || dirtyChunksLeft) {
          await flushPendingCloudChanges(false);
        }
      } else if (needsInitialCloudSync(effUid)) {
        scheduleInitialCloudLoadRetry(effUid, sessionToken);
      }
      if (showCalmLoad) isInitialCloudLoading = false;
      setSync();
      if (showCalmLoad) render();
      if (manual && serverConfirmed && !cloudAccessError) toast('Синхронизация с облаком завершена ✓');
      else if (manual && !serverConfirmed && !cloudAccessError) toast('Не удалось полностью подтвердить синхронизацию — повторим автоматически.', true);
      return serverConfirmed;
    } catch (err) {
      if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
      if (showCalmLoad) isInitialCloudLoading = false;
      markInitialCloudSyncBlocked(effUid);
      handleCloudError(err, !manual);
      if (needsInitialCloudSync(effUid)) {
        scheduleInitialCloudLoadRetry(effUid, sessionToken);
      }
      if (showCalmLoad) render();
      return false;
    } finally {
      if (manual) _manualCloudSyncActive = false;
      if (_initialCloudAttemptInFlight === runPromise) {
        _initialCloudAttemptInFlight = null;
      }
      setSync();
    }
  })();
  _initialCloudAttemptInFlight = runPromise;
  return runPromise;
};

async function hydrateLocalSessionView(uObj) {
  if (!uObj || !uObj.uid) return;
  const effUid = uObj.uid;
  user = uObj;

  // Устраняем двойную гидрацию при старте (startApp + onAuthStateChanged для одного и того же uid)
  if (_hydratedLocalUid === effUid && _hydrateLocalPromise) {
    await _hydrateLocalPromise;
    const defaultName = uObj.displayName || (uObj.email ? uObj.email.split('@')[0] : 'Моя коллекция');
    $('hdrAvatar').src = prof.avatar || uObj.photoURL || FALL;
    $('profName').textContent = prof.name || defaultName;
    $('avatar').src = prof.avatar || uObj.photoURL || FALL;
    setSync();
    return;
  }

  _hydratedLocalUid = effUid;
  const runHydrate = (async () => {
    loadQuotaCooldownForUid(effUid);
    resetProfObjectToDefault();
    try { Object.assign(prof, JSON.parse(localStorage.getItem('prof_' + effUid) || '{}')); } catch (e) {}
    delete prof.friends;

    const idbProf = await idbVault.get('prof_' + effUid);
    if (idbProf && typeof idbProf === 'object') {
      if (!prof.avatar && idbProf.avatar) prof.avatar = idbProf.avatar;
      if (!prof.cover && idbProf.cover) prof.cover = idbProf.cover;
      Object.assign(prof, { ...idbProf, avatar: prof.avatar || idbProf.avatar || '', cover: prof.cover || idbProf.cover || '' });
    }

    const defaultName = uObj.displayName || (uObj.email ? uObj.email.split('@')[0] : 'Моя коллекция');
    $('authScreen').style.display = 'none';
    $('appScreen').style.display = 'block';
    $('hdrAvatar').src = prof.avatar || uObj.photoURL || FALL;
    $('profName').textContent = prof.name || defaultName;
    $('avatar').src = prof.avatar || uObj.photoURL || FALL;

    await hydratePendingDeletesFromIdb(effUid);
    let cachedLocal = await loadLocalItemsAsync(effUid);
    const hydrateSyncMeta = getCloudSyncMeta(effUid);
    const hydrateClearedEmpty = Boolean(
      Number(hydrateSyncMeta.colClearedRev || 0) > 0
      && Number(hydrateSyncMeta.ackClearedRev || 0) >= Number(hydrateSyncMeta.colClearedRev || 0)
      && Number(hydrateSyncMeta.colCount || 0) === 0
    );
    if (!cachedLocal.length && !isExplicitEmptyDeletePending(effUid) && !hydrateClearedEmpty) {
      const sb = await idbVault.get('safetyBackup_' + effUid);
      if (Array.isArray(sb) && sb.length) cachedLocal = sb.filter(isTitleDoc).map(fix);
    }
    items = deduplicateListByIdAndCleanupCloud(cachedLocal, false);
    loaded = true;
    setSync();
    profPaint();
    refresh();
    homeTab();
    // При пустой облачной коллекции на вкладке «Моя коллекция»/«Профиль» не конкурируем с приоритетной загрузкой из Firebase
    const activeStartTab = document.body.dataset.pview || 'catalog';
    if (!cgGrid.children.length && (activeStartTab === 'catalog' || items.length > 0 || uObj.isLocal)) {
      cgLoad(true);
    }
  })();
  _hydrateLocalPromise = runHydrate;
  try {
    await runHydrate;
  } catch (e) {
    if (_hydrateLocalPromise === runHydrate) {
      _hydratedLocalUid = '';
      _hydrateLocalPromise = null;
    }
    throw e;
  }
}

function applyServerProfileDocToLocal(effUid, pd, isFromCache = false) {
  let hasLocalDirtyProf = false;
  try { hasLocalDirtyProf = localStorage.getItem('profDirty_' + effUid) === '1'; } catch (e) {}

  let restoredVisuals = false;
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mergeProfileDocsForSync === 'function') {
    const mergedRes = KirokuEngine.mergeProfileDocsForSync(prof, pd, { hasLocalDirtyProf });
    Object.keys(prof).forEach(k => delete prof[k]);
    Object.assign(prof, mergedRes.profile);
    restoredVisuals = Boolean(mergedRes.restoredVisuals);
  } else {
    const localAvatarBackup = prof.avatar || '';
    const localCoverBackup = prof.cover || '';
    const localCoverColBackup = prof.coverColor || 0;
    const { isProfile, kind: _k, userId: _u, _docId, statsSummary, friends: _fr, ...rest } = pd;
    if (hasLocalDirtyProf) {
      ['colStorageV2', 'colChunkPrefix', 'colChunkCount', 'colChunkRev', 'colChunkWriter', 'colRev', 'colCount', 'colClearedRev', 'schemaMigratedV4'].forEach(k => {
        if (rest[k] !== undefined) prof[k] = rest[k];
      });
      if ((!Array.isArray(prof.customLists) || !prof.customLists.length) && Array.isArray(rest.customLists) && rest.customLists.length) {
        prof.customLists = rest.customLists;
      }
      if ((!prof.listMeta || !Object.keys(prof.listMeta).length) && rest.listMeta && typeof rest.listMeta === 'object') {
        prof.listMeta = rest.listMeta;
      }
      if (!prof.manualFolderName && rest.manualFolderName) prof.manualFolderName = rest.manualFolderName;
      if (!prof.manualFolderMeta && rest.manualFolderMeta && typeof rest.manualFolderMeta === 'object') prof.manualFolderMeta = rest.manualFolderMeta;
    } else {
      Object.assign(prof, rest);
      if (!prof.avatar && localAvatarBackup) { prof.avatar = localAvatarBackup; restoredVisuals = true; }
      if (!prof.cover && localCoverBackup && !prof.coverColor) { prof.cover = localCoverBackup; restoredVisuals = true; }
      if (!prof.cover && !prof.coverColor && localCoverColBackup) { prof.coverColor = localCoverColBackup; restoredVisuals = true; }
    }
  }

  if (pd.schemaMigratedV4) {
    try { localStorage.setItem('schemaMigratedV4_' + effUid, '1'); } catch (e) {}
    setCloudSyncMeta({ schemaMigratedV4: true }, effUid);
  }

  _cloudProfLoaded = true;
  if (!isFromCache && pd && pd.cloudRetrySettings && typeof pd.cloudRetrySettings === 'object' && typeof window.setCloudRetrySettings === 'function') {
    const curLocalCfg = typeof window.getCloudRetrySettings === 'function' ? window.getCloudRetrySettings() : { updatedAt: 0 };
    if (Number(pd.cloudRetrySettings.updatedAt || 0) > Number(curLocalCfg.updatedAt || 0)) {
      window.setCloudRetrySettings(pd.cloudRetrySettings, { preserveUpdatedAt: true });
    }
  }
  if (!isFromCache && pd) {
    const bkt = getFirebaseStorageBucket();
    const serverMediaUrls = [pd.cover, pd.avatar].filter(
      u => typeof u === 'string' && Boolean(KirokuEngine?.extractFirebaseStorageObjectPath?.(u, bkt))
    );
    _lastCommittedProfStorageUrls = [...new Set([..._lastCommittedProfStorageUrls, ...serverMediaUrls])];
  }
  if (!hasLocalDirtyProf) {
    const safeProfSnapshot = stripUndefinedDeep({ ...prof, kind: 'profile', isProfile: true, userId: effUid });
    delete safeProfSnapshot.email; delete safeProfSnapshot.ownerEmail; delete safeProfSnapshot.statsSummary; delete safeProfSnapshot.friends;
    _lastSavedProfJson = JSON.stringify({ ...safeProfSnapshot, lastVisit: 0, colRev: 0, colCount: 0, colClearedRev: 0 });
  }
  profSaveLocal(true);
  if (restoredVisuals && !isCloudWriteBlocked() && !isFromCache) profCloud();
  profPaint();
  if (typeof refreshLists === 'function') refreshLists();
  if (typeof renderMyListsFolderBlock === 'function') renderMyListsFolderBlock();
}

async function forcePullProfileAndCollectionFromServer(effUid, sessionToken) {
  if (!effUid || !navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK || isCloudQuotaBlocked()) return false;
  if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
  if (cloudAccessError === 'timeout' || cloudAccessError === 'unavailable') {
    await resetFirestoreNetworkTransport();
    if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
  }
  let cachedToken = '';
  if (auth.currentUser && typeof auth.currentUser.getIdToken === 'function') {
    try { cachedToken = await withCloudTimeout(auth.currentUser.getIdToken(), 6000); } catch (tokErr) {}
    if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
  }

  // На холодном старте (после очистки кэша/данных) читаем профиль и 1-й чанк коллекции ПАРАЛЛЕЛЬНО за 1 сетевой запрос (REST + SDK race)!
  const prefetchedChunks = new Map();
  const isColdEmpty = items.length === 0;
  const specPlan = (isColdEmpty && isChunkStorageEnabled())
    ? ((typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.buildSpeculativeColdStartDocIds === 'function')
        ? KirokuEngine.buildSpeculativeColdStartDocIds(effUid, 1, prof?.colChunkPrefix || '')
        : { profileDocId: 'prof_' + effUid, chunkDocIds: [`prof_col_${effUid}_0`] })
    : { profileDocId: 'prof_' + effUid, chunkDocIds: [] };
  const readOpts = { fastRest: isColdEmpty, token: cachedToken };

  const specChunkTasks = specPlan.chunkDocIds.map(docId =>
    readDocResilient(doc(db, 'items', docId), true, CLOUD_READ_SDK_TIMEOUT_MS, readOpts)
      .then(snap => { if (snap && snap.exists()) prefetchedChunks.set(docId, snap); })
      .catch(() => {})
  );

  let serverProfReadOk = false;
  try {
    const sProfSnap = await readDocResilient(doc(db, 'items', specPlan.profileDocId), true, CLOUD_READ_SDK_TIMEOUT_MS, readOpts);
    if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
    serverProfReadOk = Boolean(sProfSnap && !sProfSnap.metadata?.fromCache);
    if (sProfSnap && sProfSnap.exists()) {
      if (serverProfReadOk) clearCloudErrorState(effUid);
      applyServerProfileDocToLocal(effUid, sProfSnap.data(), Boolean(sProfSnap.metadata?.fromCache));
    } else if (serverProfReadOk) {
      clearCloudErrorState(effUid);
    }
  } catch (profErr) {
    // Если сервер ответил таймаутом/квотой — не запускаем следом ещё один тяжёлый запрос всей коллекции
    const canContinue = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.shouldFallbackAfterCloudReadError === 'function')
      ? KirokuEngine.shouldFallbackAfterCloudReadError(profErr)
      : !isQuotaError(profErr);
    if (!canContinue) {
      markInitialCloudSyncBlocked(effUid);
      handleCloudError(profErr, true);
      return false;
    }
  }
  if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
  if (specChunkTasks.length && prof.colStorageV2 && Number(prof.colChunkCount || 0) > 0) {
    await Promise.allSettled(specChunkTasks);
  }
  if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
  const syncedOk = await syncItemsFromCloud(effUid, true, { prefetchedChunks, token: cachedToken, fastRest: isColdEmpty, profFromServer: serverProfReadOk });
  if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
  if (!syncedOk || !isInitialCloudSyncDone(effUid) || isInitialCloudSyncBlocked(effUid)) return false;
  const profConfirmedFromServer = Boolean(serverProfReadOk || (_cloudProfLoaded && !cloudAccessError));
  // Если после ответа с сервера коллекция пуста, но профиль не прочитался с сервера или ожидает документы — не подтверждаем пустую коллекцию!
  if (items.length === 0 && (!profConfirmedFromServer || Number(prof.colCount || 0) > 0 || Number(prof.colChunkCount || 0) > 0)) {
    if (_initialCloudSyncDoneUid === effUid) _initialCloudSyncDoneUid = '';
    markInitialCloudSyncBlocked(effUid);
    return false;
  }
  return true;
}

async function runInitialCloudSyncAttempt(effUid, sessionToken, { showLoadingIfEmpty = true } = {}) {
  if (!effUid || sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
  if (!needsInitialCloudSync(effUid)) {
    stopInitialCloudSyncRetries();
    return true;
  }
  if (_initialCloudAttemptInFlight) {
    return _initialCloudAttemptInFlight;
  }
  if (_cloudSyncInFlight) {
    await _cloudSyncInFlight;
    if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
    if (!needsInitialCloudSync(effUid)) {
      stopInitialCloudSyncRetries();
      return true;
    }
  }
  if (window.__FIREBASE_OFFLINE_FALLBACK || !navigator.onLine || !auth.currentUser) {
    markInitialCloudSyncBlocked(effUid);
    isInitialCloudLoading = false;
    setSync();
    if (items.length === 0) render();
    return false;
  }
  if (isCloudQuotaBlocked()) {
    markInitialCloudSyncBlocked(effUid);
    isInitialCloudLoading = false;
    scheduleInitialCloudLoadRetry(effUid, sessionToken);
    setSync();
    if (items.length === 0) render();
    return false;
  }

  clearTimeout(_initialCloudRetryTimer);
  _initialCloudRetryTimer = 0;

  const showLoad = Boolean(showLoadingIfEmpty && items.length === 0);
  if (showLoad) {
    isInitialCloudLoading = true;
    setSync();
    render();
  }

  const attemptPromise = (async () => {
    try {
      const ok = await forcePullProfileAndCollectionFromServer(effUid, sessionToken);
      if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
      const done = Boolean(ok && !needsInitialCloudSync(effUid));
      if (done) {
        stopInitialCloudSyncRetries();
        isInitialCloudLoading = false;
        if (!unsub && !isCloudQuotaBlocked()) {
          attachCloudProfileListener(effUid, sessionToken, true);
        }
        setSync();
        render();
        return true;
      }
      isInitialCloudLoading = false;
      scheduleInitialCloudLoadRetry(effUid, sessionToken);
      setSync();
      if (items.length === 0) render();
      return false;
    } catch (err) {
      if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
      isInitialCloudLoading = false;
      markInitialCloudSyncBlocked(effUid);
      handleCloudError(err, true);
      scheduleInitialCloudLoadRetry(effUid, sessionToken);
      setSync();
      if (items.length === 0) render();
      return false;
    } finally {
      if (_initialCloudAttemptInFlight === attemptPromise) {
        _initialCloudAttemptInFlight = null;
      }
    }
  })();

  _initialCloudAttemptInFlight = attemptPromise;
  return attemptPromise;
}

function scheduleInitialCloudLoadRetry(effUid, sessionToken, onDone) {
  clearTimeout(_initialCloudRetryTimer);
  _initialCloudRetryTimer = 0;
  if (!effUid || sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return false;
  if (!needsInitialCloudSync(effUid)) {
    stopInitialCloudSyncRetries();
    return false;
  }
  if (window.__FIREBASE_OFFLINE_FALLBACK || !navigator.onLine) return false;

  const retryCfg = getActiveCloudRetryConfig();
  const retryDelays = (Array.isArray(retryCfg.initialRetryDelaysMs) && retryCfg.initialRetryDelaysMs.length) ? retryCfg.initialRetryDelaysMs : INITIAL_CLOUD_RETRY_DELAYS_MS;
  const quotaBlockedNow = isCloudQuotaBlocked();
  const delayMs = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.computeInitialCloudNextDelayMs === 'function')
    ? KirokuEngine.computeInitialCloudNextDelayMs({ attemptIndex: _initialCloudRetryCount, quotaBlockedUntil: cloudQuotaBlockedUntil, nowMs: Date.now(), delays: retryDelays })
    : retryDelays[Math.min(_initialCloudRetryCount, retryDelays.length - 1)];

  if (!quotaBlockedNow) _initialCloudRetryCount++;

  _initialCloudRetryTimer = setTimeout(async () => {
    _initialCloudRetryTimer = 0;
    if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;
    if (!needsInitialCloudSync(effUid)) {
      stopInitialCloudSyncRetries();
      if (typeof onDone === 'function') onDone(true);
      return;
    }
    if (!navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK) return;
    if (isCloudQuotaBlocked()) {
      scheduleInitialCloudLoadRetry(effUid, sessionToken, onDone);
      return;
    }
    const ok = await runInitialCloudSyncAttempt(effUid, sessionToken, { showLoadingIfEmpty: true });
    if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;
    if (typeof onDone === 'function') onDone(ok);
  }, delayMs);
  return true;
}

function attachCloudProfileListener(effUid, sessionToken, alreadyForceSynced = false) {
  if (isAccountDeletionInProgress()) return;
  if (!effUid || sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;
  // Перед созданием нового onSnapshot гарантированно отписываем предыдущий слушатель
  if (unsub) { unsub(); unsub = null; }

  // Слушаем ТОЛЬКО 1 документ профиля (вместо чтения всей коллекции из тысяч документов при каждом F5!)
  let initialProfileHandled = Boolean(alreadyForceSynced);
  let emptyCacheForceTried = Boolean(alreadyForceSynced);
  const finishOrRetryInitial = ok => {
    if (ok) {
      stopInitialCloudSyncRetries();
      initialProfileHandled = true;
      isInitialCloudLoading = false;
      setSync();
      render();
      return;
    }
    isInitialCloudLoading = false;
    scheduleInitialCloudLoadRetry(effUid, sessionToken, retryOk => {
      if (retryOk) initialProfileHandled = true;
    });
    setSync();
    if (items.length === 0) render();
  };
  unsub = onSnapshot(doc(db, 'items', 'prof_' + effUid),
    async pSnap => {
      if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;
      const isFromCache = Boolean(pSnap.metadata && pSnap.metadata.fromCache);
      if (!isFromCache && !isCloudQuotaBlocked()) clearCloudErrorState(effUid);

      const localSyncMeta = getCloudSyncMeta(effUid);
      let remoteColRev = 0;
      let remoteClearedRev = 0;
      let remoteColCount = null;

      if (pSnap.exists()) {
        const pd = pSnap.data();
        applyServerProfileDocToLocal(effUid, pd, isFromCache);
        remoteColRev = Number(pd.colRev || 0);
        remoteClearedRev = Number(pd.colClearedRev || 0);
        remoteColCount = (pd.colCount != null) ? Number(pd.colCount) : null;
      } else {
        // Если снимок пришёл из локального кэша и документа профиля ещё нет — при пустой коллекции и онлайне принудительно читаем с сервера!
        if (isFromCache) {
          if (items.length === 0 && navigator.onLine && !emptyCacheForceTried && !_initialCloudRetryTimer && !_initialCloudAttemptInFlight && !_cloudSyncInFlight && !window.__FIREBASE_OFFLINE_FALLBACK && !isCloudQuotaBlocked()) {
            emptyCacheForceTried = true;
            const forcedOk = await runInitialCloudSyncAttempt(effUid, sessionToken, { showLoadingIfEmpty: true });
            if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;
            if (forcedOk) initialProfileHandled = true;
          }
          return;
        }
        _cloudProfLoaded = true;
        if (!isCloudWriteBlocked()) profCloud();
      }

      // Если первый снимок пришёл из пустого локального кэша, принудительно дочитываем профиль и коллекцию напрямую с сервера
      if (isFromCache && items.length === 0 && navigator.onLine && !emptyCacheForceTried && !_initialCloudRetryTimer && !_initialCloudAttemptInFlight && !_cloudSyncInFlight && !window.__FIREBASE_OFFLINE_FALLBACK && !isCloudQuotaBlocked()) {
        emptyCacheForceTried = true;
        const forcedOk = await runInitialCloudSyncAttempt(effUid, sessionToken, { showLoadingIfEmpty: true });
        if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;
        if (forcedOk) {
          initialProfileHandled = true;
          return;
        }
      }

      const lastFullSyncAt = Number(localSyncMeta.lastFullSyncAt || 0);
      const localRev = Number(localSyncMeta.colRev || 0);
      const localAckClearedRev = Number(localSyncMeta.ackClearedRev || 0);
      const remoteWriter = pSnap.exists() ? String(pSnap.data()?.colChunkWriter || '') : '';
      const hasPendingWrites = Boolean(pSnap.metadata && pSnap.metadata.hasPendingWrites);
      const shouldPull = typeof KirokuEngine !== 'undefined'
        ? KirokuEngine.shouldPullCollectionFromCloud({
            hasPendingWrites,
            remoteWriter,
            sessionWriter: SESSION_WRITER_ID,
            remoteColRev,
            localRev,
            itemsCount: items.length,
            remoteColCount,
            remoteClearedRev,
            localAckClearedRev,
            lastFullSyncAt,
            initialProfileHandled,
            reconcileMs: 7 * 24 * 3600 * 1000
          })
        : (!initialProfileHandled && (items.length === 0 || (remoteColRev && remoteColRev > localRev)));

      if (shouldPull) {
        if (_initialCloudAttemptInFlight) return;
        const wasEmpty = items.length === 0 && navigator.onLine;
        if (wasEmpty && !isInitialCloudLoading) {
          isInitialCloudLoading = true;
          setSync();
          render();
        }
        const syncedOk = await syncItemsFromCloud(effUid, wasEmpty, { profFromServer: !isFromCache && pSnap.exists() });
        if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;
        const serverConfirmedEmpty = !isFromCache && Number(prof.colCount || 0) === 0 && Number(prof.colChunkCount || 0) === 0;
        const fullyLoaded = Boolean(syncedOk && isInitialCloudSyncDone(effUid) && !isInitialCloudSyncBlocked(effUid) && (items.length > 0 || serverConfirmedEmpty));
        if (!fullyLoaded && items.length === 0 && isInitialCloudSyncDone(effUid)) {
          _initialCloudSyncDoneUid = '';
          markInitialCloudSyncBlocked(effUid);
        }
        finishOrRetryInitial(fullyLoaded);
      } else {
        // Первичную синхронизацию подтверждаем только после реального ответа сервера (!isFromCache), а не по устаревшему кэшу!
        if (!isFromCache && (items.length > 0 || (Number(prof.colCount || 0) === 0 && Number(prof.colChunkCount || 0) === 0))) {
          initialProfileHandled = true;
          markInitialCloudSyncDone(effUid);
          if (isInitialCloudLoading) {
            isInitialCloudLoading = false;
            setSync();
            render();
          } else if (items.length === 0) {
            setSync();
            render();
          }
        }
        if (!profTried) {
          profTried = true;
          setTimeout(() => checkMigrateLocalItemsToCloud(false), 1200);
          setTimeout(() => { if (typeof restoreUncertainMatchesFromStorage === 'function') restoreUncertainMatchesFromStorage(); }, 800);
        }
        await flushPendingCloudChanges(false);
        // Не перерисовываем всю сетку refresh() впустую, если items не менялись — обновляем только профиль и стартовую вкладку!
        profPaint();
        homeTab();
      }

      // При использовании чанков миграция схемы не нужна и не тратит квоту чтений
      if (!prof.colStorageV2 && isInitialCloudSyncDone(effUid)) {
        const migratedLocal = localStorage.getItem('schemaMigratedV4_' + effUid) === '1';
        if (!migratedLocal && !prof.schemaMigratedV4 && !isCloudQuotaBlocked()) {
          const allItemsClean = items.length > 0 && items.every(x => x.kind === 'title' && String(x._docId || '').startsWith(effUid + '_'));
          if (allItemsClean) {
            try { localStorage.setItem('schemaMigratedV4_' + effUid, '1'); } catch (e) {}
            prof.schemaMigratedV4 = true;
            setCloudSyncMeta({ schemaMigratedV4: true }, effUid);
            setDoc(doc(db, 'items', 'prof_' + effUid), { kind: 'profile', isProfile: true, userId: effUid, schemaMigratedV4: true }, { merge: true }).catch(() => {});
          }
        }
      }
    },
    async err => {
      if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;
      // Firestore навсегда завершает onSnapshot после ошибки — обязательно сбрасываем unsub, чтобы можно было переподключиться!
      unsub = null;
      isInitialCloudLoading = false;
      markInitialCloudSyncBlocked(effUid);
      let restored = false;
      // Никогда не затираем локальную коллекцию из IDB пустым sync-ответом из localStorage!
      if (items.length === 0) {
        const fallbackLocal = await loadLocalItemsAsync(effUid);
        if (fallbackLocal.length > 0) {
          items = deduplicateListByIdAndCleanupCloud(fallbackLocal, false);
          restored = true;
        } else if (!isExplicitEmptyDeletePending(effUid)) {
          const sb = await idbVault.get(getUidStorageKey('safetyBackup'));
          if (Array.isArray(sb) && sb.length > 0) {
            items = deduplicateListByIdAndCleanupCloud(sb.filter(isTitleDoc).map(fix), false);
            restored = true;
          }
        }
      }
      loaded = true;
      handleCloudError(err, false);
      if (needsInitialCloudSync(effUid)) {
        scheduleInitialCloudLoadRetry(effUid, sessionToken);
      }
      profPaint();
      if (restored || items.length === 0) refresh();
      homeTab();
    });
}

async function activateCloudUserSession(uObj) {
  const effUid = uObj?.uid;
  if (!effUid) return;
  const reuseActive = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.shouldReuseActiveCloudSession === 'function')
    ? KirokuEngine.shouldReuseActiveCloudSession({
        activeUid: _activeCloudSessionUid,
        activatingUid: _activatingCloudSessionUid,
        incomingUid: effUid,
        hasListener: Boolean(unsub)
      })
    : (_activeCloudSessionUid === effUid && (Boolean(unsub) || _activatingCloudSessionUid === effUid));
  if (reuseActive) {
    user = uObj;
    if (uObj && uObj.email) {
      try { localStorage.setItem('lastCloudEmail', uObj.email); } catch (e) {}
    }
    setSync();
    return;
  }
  const myToken = ++_cloudSessionToken;
  if (unsub) { unsub(); unsub = null; }
  _activeCloudSessionUid = effUid;
  _activatingCloudSessionUid = effUid;
  if (typeof resetSessionMemoryState === 'function') resetSessionMemoryState();
  _cloudProfLoaded = false;

  requestPersistentStorageSafe();

  try {
    localStorage.setItem('lastCloudUid', effUid);
    if (uObj.email) localStorage.setItem('lastCloudEmail', uObj.email);
    if (uObj.displayName) localStorage.setItem('lastCloudName', uObj.displayName);
  } catch (e) {}
  profTried = false;

  try {
    // На чистом старте заранее ставим спокойное состояние загрузки до hydrateLocalSessionView, чтобы не мигал ложный красный экран ошибки
    if (navigator.onLine && !window.__FIREBASE_OFFLINE_FALLBACK && !isCloudQuotaBlocked()) {
      isInitialCloudLoading = true;
    }

    await hydrateLocalSessionView(uObj);
    // Защита от гонки и утечки слушателей после async-разрыва hydrateLocalSessionView
    if (myToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;

    if (items.length > 0 && isInitialCloudLoading) {
      isInitialCloudLoading = false;
      setSync();
    }

    // При активном кулдауне квоты Firebase НЕ открываем onSnapshot и не делаем облачных чтений — остаёмся на локальном кэше и ждём окончания паузы
    if (isCloudQuotaBlocked()) {
      isInitialCloudLoading = false;
      markInitialCloudSyncBlocked(effUid);
      scheduleInitialCloudLoadRetry(effUid, myToken);
      setSync();
      if (items.length === 0) render();
      return;
    }

    if (window.__FIREBASE_OFFLINE_FALLBACK || !navigator.onLine) {
      isInitialCloudLoading = false;
      markInitialCloudSyncBlocked(effUid);
      setSync();
      if (items.length === 0) render();
      return;
    }

    let initialForceSynced = false;
    if (items.length === 0 && navigator.onLine) {
      _initialCloudRetryCount = 0;
      _cloudEmptyNoticeDismissed = false;
      initialForceSynced = await runInitialCloudSyncAttempt(effUid, myToken, { showLoadingIfEmpty: true });
      if (myToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;
    }

    if (!unsub) {
      attachCloudProfileListener(effUid, myToken, initialForceSynced);
    }

    // Даже если локальная копия не пустая, страхуем первичную синхронизацию фоновым повтором на случай подвисшего onSnapshot на мобильном
    if (needsInitialCloudSync(effUid) && !_initialCloudRetryTimer && !_initialCloudAttemptInFlight) {
      scheduleInitialCloudLoadRetry(effUid, myToken);
    }
  } finally {
    if (myToken === _cloudSessionToken && _activatingCloudSessionUid === effUid) {
      _activatingCloudSessionUid = '';
      if (user && user.uid === effUid) setSync();
    }
  }
}

// ---------- ОБРАБОТЧИКИ АВТОРИЗАЦИИ ----------
$('localModeBtn').onclick = () => startLocalMode('Включён локальный режим');

// getRedirectResult вызывается внутри window.startApp() после загрузки всех скриптов

$('loginBtn').onclick = async () => {
  try { localStorage.removeItem('useLocalMode'); } catch (e) {}
  if (location.protocol === 'file:') {
    return toast('На file:// вход через Google блокируется браузером. Используй вход по Почте и Паролю или открой сайт по HTTPS.', true);
  }
  const freshProvider = new GoogleAuthProvider();
  freshProvider.setCustomParameters({ prompt: 'select_account' });
  try {
    await signInWithPopup(auth, freshProvider);
  } catch (e) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) {
      return signInWithRedirect(auth, freshProvider);
    }
    if (e.code === 'auth/unauthorized-domain') {
      return startLocalMode('Домен не добавлен в список разрешённых в Firebase Console (' + location.hostname + '). Включён локальный режим.');
    }
    if (!['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) {
      toast('Ошибка входа Google: ' + e.message, true);
    }
  }
};

async function handleEmailPasswordAuth(isRegister) {
  const email = ($('emailAuthInput')?.value || '').trim();
  const pass = String($('passAuthInput')?.value ?? '');
  if (!email || !email.includes('@')) return toast('Введи корректный адрес электронной почты', true);
  if (!pass || pass.length < 6) return toast('Пароль должен содержать минимум 6 символов', true);
  try { localStorage.removeItem('useLocalMode'); } catch (e) {}
  try {
    if (isRegister) {
      const cred = await createUserWithEmailAndPassword(auth, email, pass);
      if (cred.user && !cred.user.emailVerified) {
        await sendEmailVerification(cred.user).catch(() => {});
        toast('Аккаунт создан! На почту ' + email + ' отправлено письмо для подтверждения адреса.');
      } else {
        toast('Аккаунт успешно создан! Добро пожаловать.');
      }
    } else {
      const cred = await signInWithEmailAndPassword(auth, email, pass);
      if (cred.user && !cred.user.emailVerified) {
        toast('Вход выполнен. Почта ещё не подтверждена.', false, {
          label: 'Отправить письмо',
          fn: () => sendEmailVerification(cred.user).then(() => toast('Письмо для подтверждения отправлено на ' + email)).catch(err => toast('Ошибка: ' + err.message, true))
        });
      } else {
        toast('Вход выполнен!');
      }
    }
  } catch (e) {
    const code = e.code || '';
    if (code === 'auth/email-already-in-use') toast('Эта почта уже зарегистрирована! Если ты раньше входил через Google, войди через Google и привяжи пароль в «Настройках профиля», либо нажми «Забыли пароль? Сбросить на почту».', true);
    else if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') toast('Неверная почта или пароль. Если ты раньше входил через Google с этой почтой — войди через Google и задай пароль в «Настройках профиля» (или нажми «Забыли пароль?»).', true);
    else if (code === 'auth/weak-password') toast('Слишком простой пароль — укажи минимум 6 символов.', true);
    else toast('Ошибка авторизации: ' + e.message, true);
  }
}

$('emailLoginBtn').onclick = () => handleEmailPasswordAuth(false);
$('emailRegBtn').onclick = () => handleEmailPasswordAuth(true);
$('passAuthInput').onkeydown = e => { if (e.key === 'Enter') handleEmailPasswordAuth(false); };

$('emailResetBtn').onclick = async () => {
  const email = ($('emailAuthInput')?.value || '').trim();
  if (!email || !email.includes('@')) return toast('Сначала введи свою почту в поле Email выше.', true);
  try {
    await sendPasswordResetEmail(auth, email);
    toast('Письмо для сброса пароля отправлено на ' + email);
  } catch (e) {
    toast('Не удалось отправить письмо сброса: ' + e.message, true);
  }
};

function resetSessionMemoryState() {
  window._recentlyDeletedIds = new Set();
  _accountDeletionInProgress = false;
  _explicitEmptyDeleteUids.clear();
  _chunkStorageDenied = false;
  _storageUploadBlockedUntil = 0;
  _storageUploadBlockedReason = '';
  _storageUrlCacheByUidFp.clear();
  _lastCommittedProfStorageUrls = [];
  _legacyMediaMigrationUid = '';
  clearTimeout(_legacyMediaMigrationTimer);
  _legacyMediaMigrationTimer = 0;
  _initialCloudSyncDoneUid = '';
  _initialCloudSyncBlockedUid = '';
  _cloudSyncInFlight = null;
  _initialCloudAttemptInFlight = null;
  _chunkSyncInFlight = null;
  _chunkCommitInFlight = null;
  clearTimeout(_chunkSyncTimer);
  _chunkSyncTimer = 0;
  _lastSavedProfJson = '';
  _quotaToastShown = false;
  _cloudBannerDismissedKey = '';
  _cloudEmptyNoticeDismissed = false;
  _dirtyCountCache.valid = false;
  _dirtyCountCache.itemsRef = null;
  _dirtyCountCache.itemsLen = -1;
  _dirtyCountCache.count = 0;
  _lastAccountBadgeEl = null;
  _lastSyncIndicatorEl = null;
  _lastSyncIndicatorSig = '';
  _lastCloudBannerEl = null;
  _lastCloudBannerSig = '';
  isInitialCloudLoading = false;
  stopInitialCloudSyncRetries();
  clearTimeout(_colRevBumpTimer);
  if (typeof uncertainMatchesQueue !== 'undefined') uncertainMatchesQueue.length = 0;
  if (typeof selSet !== 'undefined') selSet.clear();
  if (typeof reviewSelSet !== 'undefined') reviewSelSet.clear();
  if ($('reviewItemsBox')) { $('reviewItemsBox').replaceChildren(); $('reviewItemsBox').style.display = 'none'; }
  if ($('favCharsViewBox')) { $('favCharsViewBox').replaceChildren(); $('favCharsViewBox').style.display = 'none'; }
  if ($('favSectionTabs')) $('favSectionTabs').style.display = 'none';
  if ($('backupReminderBanner')) { $('backupReminderBanner').style.display = 'none'; $('backupReminderBanner').replaceChildren(); }
}

async function suspendCloudSyncForAccountDeletion() {
  _accountDeletionInProgress = true;
  _cloudSessionToken++;
  if (unsub) {
    try { unsub(); } catch (e) {}
    unsub = null;
  }
  stopInitialCloudSyncRetries();
  resetPendingQueueAutoRetry();
  clearTimeout(_colRevBumpTimer);
  _colRevBumpTimer = 0;
  if (_chunkSyncTimer) {
    clearTimeout(_chunkSyncTimer);
    _chunkSyncTimer = 0;
  }
  if (_chunkSyncTimerResolve) {
    const prevResolve = _chunkSyncTimerResolve;
    _chunkSyncTimerResolve = null;
    try { prevResolve(false); } catch (e) {}
  }
  if (typeof uiT !== 'undefined' && uiT) {
    clearTimeout(uiT);
    uiT = 0;
  }
  clearTimeout(_saveLocalItemsTimer);
  _saveLocalItemsTimer = 0;
  clearTimeout(_profLocalTimer);
  _profLocalTimer = 0;
  if (typeof _cloudSaveTimers !== 'undefined' && _cloudSaveTimers.size) {
    _cloudSaveTimers.forEach(entry => {
      try { clearTimeout(entry.timer); } catch (e) {}
      try { entry.resolve(false); } catch (e) {}
    });
    _cloudSaveTimers.clear();
  }
  await Promise.allSettled([_chunkSyncInFlight, _chunkCommitInFlight, _cloudSyncInFlight, _initialCloudAttemptInFlight].filter(Boolean));
}

function resumeCloudSyncAfterAbortedAccountDeletion(uid) {
  _accountDeletionInProgress = false;
  if (!uid || !user || user.isLocal || user.uid !== uid || !auth.currentUser) return;
  if (!unsub && _activeCloudSessionUid === uid && typeof attachCloudProfileListener === 'function') {
    attachCloudProfileListener(uid, _cloudSessionToken, isInitialCloudSyncDone(uid));
  }
}

async function performAccountLogoutCleanup({ wipeLocal = false, targetUid = '' } = {}) {
  clearTimeout(_saveLocalItemsTimer);
  _saveLocalItemsTimer = 0;
  clearTimeout(uiT);
  uiT = 0;
  clearTimeout(_colRevBumpTimer);
  _colRevBumpTimer = 0;
  clearTimeout(_chunkSyncTimer);
  _chunkSyncTimer = 0;

  if (!wipeLocal && targetUid) {
    if (_localItemsDirty) flushLocalItemsNow(false);
    profSaveLocal(true);
  }
  _localItemsDirty = false;

  if (typeof closeAll === 'function') {
    try { closeAll(true); } catch (e) {}
  }

  try {
    localStorage.removeItem('useLocalMode');
    localStorage.removeItem('lastCloudUid');
    localStorage.removeItem('lastCloudEmail');
    localStorage.removeItem('lastCloudName');
    sessionStorage.removeItem('kiroku_open_title_v1');
  } catch (e) {}

  _cloudSessionToken++;
  if (unsub) { unsub(); unsub = null; }
  _activeCloudSessionUid = '';
  _activatingCloudSessionUid = '';
  _hydratedLocalUid = '';
  _hydrateLocalPromise = null;
  clearCloudErrorState();
  resetSessionMemoryState();
  resetProfObjectToDefault();
  user = null; items = []; loaded = false;

  if (wipeLocal && targetUid) {
    if (typeof window.purgeUserLocalCaches === 'function') {
      try { await window.purgeUserLocalCaches(targetUid); } catch (e) {}
    } else if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.collectUserLocalCacheKeysToPurge === 'function') {
      const p = KirokuEngine.collectUserLocalCacheKeysToPurge(targetUid);
      p.localStorageKeys.forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
      await Promise.allSettled(p.idbKeys.map(k => idbVault.del(k)));
    }
  }

  renderCloudStatusBanner();
  try { await signOut(auth); } catch (e) {}
  $('appScreen').style.display = 'none';
  $('authScreen').style.display = 'flex';
  if (wipeLocal) toast('Выход выполнен, локальные данные на этом устройстве очищены.');
}

let _logoutFlowInFlight = false;
$('logoutBtn').onclick = async () => {
  if (_logoutFlowInFlight) return;
  _logoutFlowInFlight = true;
  try {
    const targetUid = (user && user.uid) ? String(user.uid) : '';
    const isLocalUser = Boolean(!user || user.isLocal);
    const pendingCounts = (!isLocalUser && typeof getUnsyncedPendingCounts === 'function')
      ? getUnsyncedPendingCounts({ fresh: true })
      : { dirtyItems: 0, pendingDeletes: 0, dirtyProf: false, dirtyChunks: false, total: 0 };
    const hasPendingTimers = Boolean(
      _localItemsDirty
      || _saveLocalItemsTimer
      || uiT
      || _chunkSyncTimer
      || _colRevBumpTimer
    );
    const plan = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.evaluateLogoutPreFlightPlan === 'function')
      ? KirokuEngine.evaluateLogoutPreFlightPlan({
          hasUser: Boolean(user),
          isLocalUser,
          pendingTotal: pendingCounts.total,
          dirtyItems: pendingCounts.dirtyItems,
          pendingDeletes: pendingCounts.pendingDeletes,
          dirtyProf: pendingCounts.dirtyProf,
          dirtyChunks: pendingCounts.dirtyChunks,
          hasPendingTimers,
          isOnline: navigator.onLine,
          isCloudBlocked: Boolean(typeof isCloudWriteBlocked === 'function' && isCloudWriteBlocked()),
          itemCount: items.length
        })
      : { mode: pendingCounts.total > 0 ? 'cloud_pending' : (isLocalUser ? 'local_confirm' : 'cloud_clean'), needsPrompt: Boolean(user) };

    if (!plan.needsPrompt || plan.mode === 'none') {
      await performAccountLogoutCleanup({ wipeLocal: false, targetUid });
      return;
    }

    const choice = await showLogoutPreFlightDialog(plan, pendingCounts);
    if (!choice) return;
    await performAccountLogoutCleanup({ wipeLocal: Boolean(choice.wipeLocal), targetUid });
  } finally {
    _logoutFlowInFlight = false;
  }
};

let _appStarted = false;
window.startApp = function startApp() {
  if (_appStarted) return;
  _appStarted = true;

  // Дождаться onAuthStateChanged. Сохранённый UID сам по себе не подтверждает
  // текущую сессию. При недоступности SDK действует штатный офлайн-обработчик.
  getRedirectResult(auth).catch(e => {
    if (e && e.code === 'auth/unauthorized-domain') {
      startLocalMode('Домен ' + location.hostname + ' не добавлен в Firebase Authorized Domains. Включён локальный режим.');
    } else if (e && !['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) {
      toast('Ошибка входа Google: ' + (e.message || e.code), true);
    }
  });

  onAuthStateChanged(auth, u => {
    _authStateResolved = true;
    document.body.classList.remove('auth-checking');
    if (u) {
      try { localStorage.removeItem('useLocalMode'); } catch (e) {}
      return activateCloudUserSession(u);
    }
    if (localStorage.getItem('useLocalMode') === '1') return startLocalMode();
    try { localStorage.removeItem('lastCloudUid'); } catch (e) {}
    _cloudSessionToken++;
    if (unsub) { unsub(); unsub = null; }
    _activeCloudSessionUid = '';
    _activatingCloudSessionUid = '';
    _hydratedLocalUid = '';
    _hydrateLocalPromise = null;
    resetSessionMemoryState();
    items = []; loaded = false;
    $('appScreen').style.display = 'none'; $('authScreen').style.display = 'flex';
  });
};
