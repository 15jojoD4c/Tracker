// === ЧАСТЬ 1D: Модальные окна, темы, переводы и карточки (app_modals.js) ===
// ---------- Модальные окна ----------
let cropDone = null;

// Приоритет модальных окон от самого верхнего к нижнему (по z-index)
const MODAL_STACK_ORDER = ['cropModal', 'dlgModal', 'charPopupModal', 'aboutSiteModal', 'themeModal', 'dataModal', 'profModal', 'sequelsModal', 'statsModal', 'addModal', 'franchiseModal'];

function getOpenModalsInStackOrder() {
  return MODAL_STACK_ORDER.map(id => $(id)).filter(m => m && m.style.display && m.style.display !== 'none');
}

let _ignoreModalPopTimer = null;
function popModalHistorySafely() {
  window._ignoreNextModalPopState = true;
  clearTimeout(_ignoreModalPopTimer);
  _ignoreModalPopTimer = setTimeout(() => { window._ignoreNextModalPopState = false; }, 500);
  try { history.back(); } catch (e) { window._ignoreNextModalPopState = false; }
}

function hideModalElement(modalElOrId, fromPopState = false) {
  const m = typeof modalElOrId === 'string' ? $(modalElOrId) : modalElOrId;
  if (!m || !m.style.display || m.style.display === 'none') return;
  m.style.display = 'none';
  if (m.id === 'addModal') resetAddModalSessionState();
  const remaining = getOpenModalsInStackOrder();
  if (!fromPopState && remaining.length === 0 && history.state && history.state.modal) {
    popModalHistorySafely();
  }
}

function closeTopModal(fromPopState = false) {
  if (typeof closeQuickAddStatusMenu === 'function' && $('qaFloatMenu')?.classList.contains('open')) {
    closeQuickAddStatusMenu();
    return;
  }
  const openList = getOpenModalsInStackOrder();
  if (!openList.length) return;
  const topModal = openList[0];
  if (topModal.id === 'cropModal' && cropDone) {
    cropDone(null);
    return;
  }
  if (topModal.id === 'dlgModal') {
    if (dlgDone) dlgDone(null);
    else hideModalElement(topModal, fromPopState);
    return;
  }
  hideModalElement(topModal, fromPopState);
}

const closeAll = (fromPopState = false) => {
  if (dlgDone) dlgDone(null);
  if (cropDone) cropDone(null);
  if (typeof closeQuickAddStatusMenu === 'function') closeQuickAddStatusMenu();
  const openList = getOpenModalsInStackOrder();
  MODAL_STACK_ORDER.forEach(id => {
    if ($(id)) $(id).style.display = 'none';
  });
  resetAddModalSessionState();
  if (!fromPopState && openList.length > 0 && history.state && history.state.modal) {
    popModalHistorySafely();
  }
};

['closeAddBtn', 'closeStatsBtn', 'closeStatsTopBtn', 'closeSequelsBtn', 'closeSequelsTopBtn', 'closeAboutSiteBtn', 'doneAboutSiteBtn', 'closeFranchiseBtn', 'closeFranchiseTopBtn'].forEach(id => {
  if ($(id)) $(id).onclick = () => closeTopModal(false);
});

const getSiteGithubRepoUrl = () => {
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveGithubRepoUrl === 'function') {
    return KirokuEngine.resolveGithubRepoUrl(window.location, 'https://github.com/15jojoD4c/Tracker');
  }
  return 'https://github.com/15jojoD4c/Tracker';
};

function syncGithubRepoLinks() {
  const url = getSiteGithubRepoUrl();
  const shortText = url.replace(/^https?:\/\//i, '');
  if ($('aboutGithubLink')) {
    $('aboutGithubLink').href = url;
    $('aboutGithubLink').textContent = `${shortText} ↗`;
  }
  if ($('aboutGithubOpenBtn')) $('aboutGithubOpenBtn').href = url;
}
syncGithubRepoLinks();

const openAboutSiteModal = () => {
  syncGithubRepoLinks();
  $('accMenu')?.classList.remove('open');
  if ($('aboutSiteModal')) $('aboutSiteModal').style.display = 'flex';
};
if ($('aboutSiteBtn')) $('aboutSiteBtn').onclick = openAboutSiteModal;
if ($('accAboutBtn')) $('accAboutBtn').onclick = openAboutSiteModal;
if ($('copyAboutTgBtn')) {
  $('copyAboutTgBtn').onclick = async () => {
    const handle = '@Ueste';
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(handle);
      } else {
        const ta = document.createElement('textarea');
        ta.value = handle;
        ta.style.cssText = 'position:fixed;opacity:0';
        document.body.append(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      toast('Telegram @Ueste скопирован');
    } catch (e) {
      toast('Telegram: @Ueste');
    }
  };
}
if ($('copyAboutGhBtn')) {
  $('copyAboutGhBtn').onclick = async () => {
    const url = getSiteGithubRepoUrl();
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.cssText = 'position:fixed;opacity:0';
        document.body.append(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      toast('Ссылка на GitHub скопирована');
    } catch (e) {
      toast(url);
    }
  };
}

let _lastMouseDownTarget = null;
document.addEventListener('mousedown', e => {
  _lastMouseDownTarget = e.target;
}, true);

document.addEventListener('click', e => {
  const t = e.target;
  if (!t || typeof t.closest !== 'function') return;
  if (!t.closest('.folder-actions')) document.querySelector('.folder-actions[open]')?.removeAttribute('open');
  if (!t.closest('#hybMoreWrap')) $('hybMorePop')?.classList.remove('open');
  if (!t.closest('#colMoreWrap')) $('colMorePop')?.classList.remove('open');
  if (!t.closest('#cgPickMenuWrap')) $('cgPickMenuPop')?.classList.remove('open');
  if (!t.closest('#cgCatDropdownWrap')) {
    const w = $('cgCatDropdownWrap');
    if (w) { delete w.dataset.pinned; w.classList.remove('open', 'hover-hold'); }
  }
  if (!t.closest('#colCatDropdownWrap')) {
    const w = $('colCatDropdownWrap');
    if (w) { delete w.dataset.pinned; w.classList.remove('open', 'hover-hold'); }
  }
  if (!t.closest('.acc')) $('accMenu')?.classList.remove('open');
  if ($('qaFloatMenu')?.classList.contains('open') && !t.closest('#qaFloatMenu') && !t.closest('.qa') && !t.closest('.card-dots-btn') && !t.closest('.qa-trigger')) {
    closeQuickAddStatusMenu();
  }
  const clickedDirectlyOnBackdrop = (_lastMouseDownTarget === t);
  if (t.id === 'dlgModal') {
    if (!clickedDirectlyOnBackdrop) return;
    if (dlgDone) dlgDone(null);
    return;
  }
  if (t.classList.contains('modal') && clickedDirectlyOnBackdrop) {
    if (t.id === 'cropModal' && cropDone) { cropDone(null); return; }
    hideModalElement(t, false);
  }
});

// Для радиогруппы одна остановка Tab. Стрелки остаются за браузером.
function dialogTabStops(dialog) {
  const selector = 'input:not([type=hidden]), select, textarea, button, a[href], summary, [tabindex]';
  return [...dialog.querySelectorAll(selector)].filter(node =>
    node.tabIndex >= 0 && !node.matches(':disabled') && node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden' &&
    (node.type !== 'radio' || node.checked || !node.name ||
      ![...dialog.querySelectorAll('input[type=radio]:checked')].some(other => other.name === node.name)));
}

document.addEventListener('keydown', e => {
  if (e.defaultPrevented || $('accountRemovalNotice')?.open) return;
  const lightbox = $('posterLightboxModal')?.classList.contains('open');
  if (e.key === 'Tab') {
    const dialog = lightbox ? $('posterLightboxModal') : getOpenModalsInStackOrder()[0];
    if (!dialog) return;
    const stops = dialogTabStops(dialog);
    const first = stops[0], last = stops.at(-1);
    const active = document.activeElement;
    if (!stops.includes(active) || active === (e.shiftKey ? first : last)) {
      e.preventDefault();
      ((e.shiftKey ? last : first) || dialog).focus();
    }
    return;
  }
  if (lightbox) return;
  if (e.key === 'Escape') {
    document.querySelector('.folder-actions[open]')?.removeAttribute('open');
    $('accMenu')?.classList.remove('open');
    $('hybMorePop')?.classList.remove('open');
    $('colMorePop')?.classList.remove('open');
    $('cgPickMenuPop')?.classList.remove('open');
    ['cgCatDropdownWrap', 'colCatDropdownWrap'].forEach(id => {
      const w = $(id);
      if (w) { delete w.dataset.pinned; w.classList.remove('open', 'hover-hold'); }
    });
    if ($('qaFloatMenu')?.classList.contains('open')) {
      closeQuickAddStatusMenu();
      return;
    }
    closeTopModal(false);
  }
});

const _bindPosterPreviewImg = () => {
  const img = $('posterPreview');
  if (!img) return;
  img._onPosterFinalFail = pvDraw;
  applyPosterImg(img, posterValue, null);
  if (posterValue && posterValue !== FALL) {
    img.tabIndex = 0;
    img.setAttribute('role', 'button');
    img.setAttribute('aria-label', 'Увеличить постер');
  } else {
    img.removeAttribute('tabindex');
    img.removeAttribute('role');
    img.removeAttribute('aria-label');
  }
  const baseErr = img.onerror;
  img.onerror = () => {
    if (baseErr) baseErr();
    pvDraw();
  };
  pvDraw();
};
function setPoster(v) {
  posterValue = v || ''; const data = posterValue.startsWith('data:');
  $('inputPoster').value = data ? '' : posterValue;
  $('inputPoster').placeholder = data ? 'Загружен свой файл ✓' : 'Ссылка на постер (URL)';
  _bindPosterPreviewImg();
}
function compressPosterImageToDataUrl(img, maxW = 360, maxH = 540, maxChars = 95000) {
  const natW = Math.max(1, img.naturalWidth || img.width || 1);
  const natH = Math.max(1, img.naturalHeight || img.height || 1);
  let scale = Math.min(1, maxW / natW, maxH / natH);
  const qualities = [0.82, 0.72, 0.62, 0.52];
  let best = '';
  for (let pass = 0; pass < 3; pass++) {
    const w = Math.max(120, Math.round(natW * scale));
    const h = Math.max(120, Math.round(natH * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#181a24';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    for (const q of qualities) {
      best = c.toDataURL('image/jpeg', q);
      if (best.length <= maxChars) return best;
    }
    scale *= 0.8;
  }
  return best;
}

$('inputPoster').oninput = () => {
  delete _addModalSessionState.posterRead;
  posterValue = $('inputPoster').value.trim();
  _bindPosterPreviewImg();
  draftSave();
};
$('clearPoster').onclick = () => {
  delete _addModalSessionState.posterRead;
  setPoster('');
  draftSave();
};

// Пока читается файл, пользователь может выбрать другой, вставить ссылку или снять обложку.
function readEditorPoster(file) {
  const form = _addModalSessionState, session = _cloudSessionToken;
  const img = new Image(), url = URL.createObjectURL(file);
  const current = () => form === _addModalSessionState && session === _cloudSessionToken && form.posterRead === task;
  img.src = url;
  const task = img.decode().then(() => {
    if (!current()) return;
    const dataUrl = compressPosterImageToDataUrl(img);
    setPoster(dataUrl);
    draftSave();
    toast(`Обложка загружена (${Math.max(1, Math.round(dataUrl.length * 0.75 / 1024))} КБ)`);
  }).catch(() => {
    if (!current()) return;
    toast('Не удалось прочитать картинку. Выбери другой файл.', true);
    return false;
  }).finally(() => {
    URL.revokeObjectURL(url);
    if (form.posterRead === task) delete form.posterRead;
  });
  form.posterRead = task;
}
$('inputPosterFile').onchange = e => {
  const file = e.target.files[0];
  if (file) readEditorPoster(file);
  e.target.value = '';
};

const parseTags = s => { const seen = new Set(); return s.split(',').map(t => t.trim()).filter(t => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase())); };

function afHint() {
  $('inputKind').style.display = $('inputCategory').value === 'Манга' ? '' : 'none';
}
$('inputCategory').onchange = afHint;

// ---- Перевод и получение русских названий/описаний
const SHK = {'Аниме': 'animes', 'Манга': 'mangas', 'Ранобэ': 'ranobe'}, SHD = ['shikimori.io', 'shikimori.one'], WDP = {animes: 'P4086', mangas: 'P4087', ranobe: 'P4087'};
const hasRu = t => /[а-яё]/i.test(t || ''), ruN = t => (t || '').toLowerCase().replace(/[^a-z0-9а-яё]+/g, ''), ruWait = ms => new Promise(r => setTimeout(r, ms));
const ruClean = t => (t || '').replace(/\[(character|person|anime|manga|ranobe|url|user)[^\]]*\]([^\[]*)\[\/\1\]/gi, '$2').replace(/\[\/?[a-z_]+(?:=[^\]]*)?\]/gi, '').replace(/\n{3,}/g, '\n\n').trim();
const ruJson = async (url, ms = 7000, signal = null) => {
  const ctrl = new AbortController();
  const cancel = () => ctrl.abort();
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, ms);
  try {
    const response = await fetch(url, { signal: ctrl.signal });
    if (!response.ok) {
      const error = new Error('HTTP ' + response.status);
      error.status = response.status;
      throw error;
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
};

// Публичные прокси только для открытых данных Shikimori, MangaDex и AnimeThemes.
const publicProxyRoutes = {
  'corsproxy.io': 'https://corsproxy.io/?',
  'api.allorigins.win': 'https://api.allorigins.win/raw?url=',
  'api.codetabs.com': 'https://api.codetabs.com/v1/proxy?quest='
};
const recentProxy = new Map();

async function fetchPublicJson(source, url, timeout, validate, signal = null) {
  if (/\/(users|user_rates)(?:[/?]|$)|[?&](?:user_id|token|key|api_key|access_token)=/i.test(url)) {
    throw new Error('Для этого адреса нужно прямое подключение.');
  }
  const hosts = [source === 'themes' ? 'api.codetabs.com' : 'corsproxy.io', 'api.allorigins.win'];
  const available = hosts.filter(host => _hostCircuitBreaker.canTry(host));
  if (!available.length) throw new Error('Public proxies temporarily paused');
  const recent = recentProxy.get(source);
  const preferred = recent && recent.until > Date.now() && available.includes(recent.host);
  if (preferred && available[0] !== recent.host) available.reverse();

  const ctrl = new AbortController();
  const cancel = () => ctrl.abort();
  signal?.throwIfAborted();
  signal?.addEventListener('abort', cancel, { once: true });
  const request = async host => {
    try {
      const data = await ruJson(publicProxyRoutes[host] + encodeURIComponent(url), timeout, ctrl.signal);
      ctrl.signal.throwIfAborted();
      if (!validate(data)) throw new Error('Unexpected proxy response');
      _hostCircuitBreaker.recordSuccess(host);
      return { data, host };
    } catch (err) {
      // Остановка проигравшего запроса и отсутствие конкретной записи не означают сбой прокси.
      if (!ctrl.signal.aborted && (!err.status || err.status >= 500 || [403, 429].includes(err.status))) {
        _hostCircuitBreaker.recordFailure(host, { immediate: true, cooldownMs: 120000 });
      }
      throw err;
    }
  };

  let timer;
  try {
    const first = request(available[0]);
    const attempts = [first];
    if (available.length > 1) {
      // Если прошлый победитель не отвечает, не ждём весь таймаут.
      const headStart = new Promise(resolve => {
        if (!preferred) return resolve();
        timer = setTimeout(resolve, 220);
        first.catch(resolve);
      });
      attempts.push(headStart.then(() => {
        ctrl.signal.throwIfAborted();
        return request(available[1]);
      }));
    }
    const result = await Promise.any(attempts);
    recentProxy.set(source, { host: result.host, until: Date.now() + 300000 });
    return result.data;
  } finally {
    clearTimeout(timer);
    cancel();
    signal?.removeEventListener('abort', cancel);
  }
}

// Троттлинг-очередь для Shikimori (макс. 2 одновременных запроса, интервал >= 260 мс, 1 авто-повтор при 429)
// Ожидание лимита запросов тоже прерывается при вводе нового названия.
function waitForCatalogRequest(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason || new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

// Интервал отсчитываем от реального старта. Отменённый поиск не резервирует время.
function createCatalogQueue(limit, interval) {
  const queue = [];
  let active = 0, lastStart = 0, timer;
  function drain() {
    if (active >= limit || !queue.length || timer) return;
    const wait = lastStart + interval - Date.now();
    if (wait > 0) {
      timer = setTimeout(() => { timer = null; drain(); }, wait);
      return;
    }
    const job = queue.shift();
    job.signal?.removeEventListener('abort', job.cancel);
    active++;
    lastStart = Date.now();
    Promise.resolve().then(() => {
      job.signal?.throwIfAborted();
      return job.fn();
    }).then(job.resolve, job.reject).finally(() => { active--; drain(); });
    drain();
  }
  return (fn, opts = {}) => new Promise((resolve, reject) => {
    const signal = opts.signal;
    signal?.throwIfAborted();
    const job = { fn, signal, resolve, reject, cancel: () => {
      const i = queue.indexOf(job);
      if (i >= 0) queue.splice(i, 1);
      reject(signal.reason);
    } };
    signal?.addEventListener('abort', job.cancel, { once: true });
    if (opts.priority === 'high') queue.unshift(job);
    else queue.push(job);
    drain();
  });
}

const _enqueueShiki = createCatalogQueue(2, 260);
const _enqueueJikan = createCatalogQueue(2, 380);
const _enqueueMangaDex = createCatalogQueue(3, 240);
const _jikanRespCache = new Map();
const _jikanInflight = new Map();
async function _jikanJson(url, ms = 5500, opts = {}) {
  const cached = _jikanRespCache.get(url);
  if (cached && (Date.now() - cached.t) < 300000) return cached.data;
  if (!_hostCircuitBreaker.canTry('api.jikan.moe')) {
    throw new Error('Jikan temporarily paused (cooldown)');
  }
  opts.signal?.throwIfAborted();
  if (!opts.signal && _jikanInflight.has(url)) return _jikanInflight.get(url);
  const prom = _enqueueJikan(async () => {
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const data = await ruJson(url, ms, opts.signal);
        _hostCircuitBreaker.recordSuccess('api.jikan.moe');
        _jikanRespCache.set(url, { t: Date.now(), data });
        if (_jikanRespCache.size > 150) _jikanRespCache.delete(_jikanRespCache.keys().next().value);
        return data;
      } catch (e) {
        opts.signal?.throwIfAborted();
        lastErr = e;
        if (attempt === 0 && (e?.status === 429 || /429/.test(e?.message || ''))) {
          await waitForCatalogRequest(ruWait(1250), opts.signal);
          continue;
        }
        if (!e?.status || e.status >= 500 || e.name === 'AbortError') {
          _hostCircuitBreaker.recordFailure('api.jikan.moe');
        }
        break;
      }
    }
    throw lastErr || new Error('Jikan request failed');
  }, opts).finally(() => {
    if (!opts.signal) _jikanInflight.delete(url);
  });
  if (!opts.signal) _jikanInflight.set(url, prom);
  return prom;
}

// Троттлинг-очередь, кэш и прокси-фоллбэк для MangaDex API (работает без ключей и с обходом блокировок в РФ)
const _mangadexRespCache = new Map();
const _mangadexInflight = new Map();
let _mangadexDirectBlockedUntil = 0;
async function _mangadexJson(url, ms = 4200, opts = {}) {
  const cached = _mangadexRespCache.get(url);
  if (cached && (Date.now() - cached.t) < 300000) return cached.data;
  opts.signal?.throwIfAborted();
  if (!opts.signal && _mangadexInflight.has(url)) return _mangadexInflight.get(url);
  const prom = _enqueueMangaDex(async () => {
    const tryProxy = () => fetchPublicJson('mangadex', url, 3200,
      data => data?.result === 'ok' && data.data != null, opts.signal);
    let data = null;
    if (Date.now() >= _mangadexDirectBlockedUntil) {
      try {
        data = await ruJson(url, ms, opts.signal);
      } catch (e) {
        opts.signal?.throwIfAborted();
        if (e?.status === 429) {
          await waitForCatalogRequest(ruWait(1000), opts.signal);
          try {
            data = await ruJson(url, ms, opts.signal);
          } catch (retryErr) {
            data = await tryProxy();
          }
        } else {
          _mangadexDirectBlockedUntil = Date.now() + 5 * 60 * 1000;
          data = await tryProxy();
        }
      }
    } else {
      data = await tryProxy();
    }
    _mangadexRespCache.set(url, { t: Date.now(), data });
    if (_mangadexRespCache.size > 120) _mangadexRespCache.delete(_mangadexRespCache.keys().next().value);
    return data;
  }, opts).finally(() => {
    if (!opts.signal) _mangadexInflight.delete(url);
  });
  if (!opts.signal) _mangadexInflight.set(url, prom);
  return prom;
}

let _shikiDirectBlockedUntil = 0;
async function shiki(path, opts = {}) {
  // Имя и номер владельца списка не передаются публичным посредникам.
  const directOnly = opts.directOnly || /\/(users|user_rates)(?:[/?]|$)/i.test(path);
  return _enqueueShiki(async () => {
    opts.signal?.throwIfAborted();
    let lastErr = null;
    if (directOnly || Date.now() >= _shikiDirectBlockedUntil) {
      for (let attempt = 0; attempt < 2; attempt++) {
        for (const d of SHD) {
          try {
            return await ruJson('https://' + d + path, 3800, opts.signal);
          } catch (e) {
            opts.signal?.throwIfAborted();
            lastErr = e;
            if (e?.status === 429 || /429/.test(e?.message || '')) break;
            if (e?.status >= 400 && e?.status < 500 && e?.status !== 403) break;
          }
        }
        if (attempt === 0) {
          const is429 = lastErr?.status === 429 || /429/.test(lastErr?.message || '');
          if (!is429) break;
          await waitForCatalogRequest(ruWait(1200), opts.signal);
        }
      }
    }
    const isDirectClientErr = lastErr?.status >= 400 && lastErr?.status < 500 && lastErr?.status !== 403 && lastErr?.status !== 429;
    if (directOnly && lastErr?.status !== 404) throw new Error('Нет прямого соединения с Shikimori. Повтори позже или загрузи файл списка.');
    if (directOnly || isDirectClientErr) throw lastErr;
    // Если прямой доступ к Shikimori заблокирован в РФ без VPN — пробуем через CORS-прокси (с предохранителем от зависания)
    if (lastErr?.status !== 429) {
      const target = 'https://shikimori.one' + path;
      const data = await fetchPublicJson('shiki', target, 3000,
        value => Array.isArray(value) || Boolean(value && (value.id || value.links || value.nodes)), opts.signal);
      _shikiDirectBlockedUntil = Date.now() + 3 * 60 * 1000;
      return data;
    }
    throw lastErr || new Error('Shikimori REST error');
  }, opts);
}

const _shikiGqlBlockedHosts = new Map();
let _preferredShikiGqlEp = '';
function isShikiGraphQLBlockedNow() {
  const now = Date.now();
  return (_shikiGqlBlockedHosts.get('https://shikimori.io/api/graphql') || 0) > now
    && (_shikiGqlBlockedHosts.get('https://shikimori.one/api/graphql') || 0) > now;
}
function resetShikiGraphQLBlockCooldown() {
  _shikiGqlBlockedHosts.clear();
  _shikiDirectBlockedUntil = 0;
  _preferredShikiGqlEp = '';
  if (typeof window !== 'undefined' && window._hostCircuitBreaker && typeof window._hostCircuitBreaker.reset === 'function') {
    window._hostCircuitBreaker.reset('corsproxy.io');
    window._hostCircuitBreaker.reset('api.allorigins.win');
  }
}
window.resetShikiGraphQLBlockCooldown = resetShikiGraphQLBlockCooldown;

async function shikiGraphQL(query, variables = {}, extSignal = null, timeoutMs = 4500, opts = {}) {
  if (isShikiGraphQLBlockedNow()) {
    throw new Error('Shikimori GraphQL temporarily unavailable');
  }
  const reqTimeout = Math.max(1500, Number(timeoutMs) || 4500);
  return _enqueueShiki(async () => {
    if (extSignal && extSignal.aborted) throw new Error('Aborted');
    const now = Date.now();
    const rawEndpoints = ['https://shikimori.io/api/graphql', 'https://shikimori.one/api/graphql']
      .filter(ep => (_shikiGqlBlockedHosts.get(ep) || 0) <= now);
    if (!rawEndpoints.length) throw new Error('Shikimori GraphQL temporarily unavailable');
    const endpoints = (_preferredShikiGqlEp && rawEndpoints.includes(_preferredShikiGqlEp))
      ? [_preferredShikiGqlEp, ...rawEndpoints.filter(ep => ep !== _preferredShikiGqlEp)]
      : rawEndpoints;

    const callEndpoint = async (ep, epTimeoutMs, cancelSignal = null) => {
      if ((extSignal && extSignal.aborted) || (cancelSignal && cancelSignal.aborted)) throw new Error('Aborted');
      const ctrl = new AbortController();
      const onExtAbort = () => ctrl.abort();
      if (extSignal) extSignal.addEventListener('abort', onExtAbort, { once: true });
      if (cancelSignal) cancelSignal.addEventListener('abort', onExtAbort, { once: true });
      const timer = setTimeout(() => ctrl.abort(), epTimeoutMs);
      try {
        const resp = await fetch(ep, {
          method: 'POST',
          signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ query, variables })
        });
        if (resp.status === 429) {
          const err429 = new Error('HTTP 429');
          err429.status = 429;
          err429.isRateLimit = true;
          throw err429;
        }
        if (!resp.ok) {
          const httpErr = new Error('HTTP ' + resp.status);
          // 400/404/422 — ошибка конкретного запроса, а не недоступность сервера
          if (resp.status >= 400 && resp.status < 500 && resp.status !== 403) httpErr.isQueryError = true;
          throw httpErr;
        }
        const j = await resp.json();
        if (j.errors && !j.data) {
          const gqlErr = new Error(j.errors[0]?.message || 'Shikimori GraphQL error');
          gqlErr.isQueryError = true;
          throw gqlErr;
        }
        _preferredShikiGqlEp = ep;
        return j.data || {};
      } catch (e) {
        if ((extSignal && extSignal.aborted) || (cancelSignal && cancelSignal.aborted)) throw e;
        if (!e?.status && e?.name !== 'AbortError' && _preferredShikiGqlEp === ep) {
          _preferredShikiGqlEp = '';
        }
        if (e?.status !== 429 && !e?.isRateLimit && !e?.isQueryError) {
          if (_preferredShikiGqlEp === ep) _preferredShikiGqlEp = '';
          const isTimeout = e && e.name === 'AbortError';
          const blockMs = isTimeout ? 45 * 1000 : (ep.includes('shikimori.one') ? 2 * 60 * 1000 : 90 * 1000);
          _shikiGqlBlockedHosts.set(ep, Date.now() + blockMs);
        }
        throw e;
      } finally {
        clearTimeout(timer);
        if (extSignal) extSignal.removeEventListener('abort', onExtAbort);
        if (cancelSignal) cancelSignal.removeEventListener('abort', onExtAbort);
      }
    };

    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      // На холодном старте при 2 доступных зеркалах запускаем резервное через 450 мс, чтобы не ждать двойной таймаут при зависании одного домена
      if (attempt === 0 && endpoints.length >= 2 && !_preferredShikiGqlEp) {
        try {
          return await waitForCatalogRequest(new Promise((resolve, reject) => {
            let settled = false;
            let pending = 2;
            let err0 = null;
            let err1 = null;
            const raceCtrl = new AbortController();
            const runOne = (idx, delayMs) => {
              const exec = () => {
                if (settled) return;
                callEndpoint(endpoints[idx], reqTimeout, raceCtrl.signal).then(
                  data => {
                    if (!settled) {
                      settled = true;
                      raceCtrl.abort();
                      resolve(data);
                    }
                  },
                  e => {
                    if (idx === 0) err0 = e; else err1 = e;
                    if (!settled && e?.isQueryError) {
                      settled = true;
                      raceCtrl.abort();
                      reject(e);
                      return;
                    }
                    pending--;
                    if (!settled && pending <= 0) {
                      settled = true;
                      reject(err1 || err0);
                    }
                  }
                );
              };
              if (delayMs > 0) {
                const t = setTimeout(exec, delayMs);
                if (extSignal) extSignal.addEventListener('abort', () => clearTimeout(t), { once: true });
                raceCtrl.signal.addEventListener('abort', () => clearTimeout(t), { once: true });
              } else exec();
            };
            runOne(0, 0);
            runOne(1, 450);
          }), extSignal);
        } catch (hedgedErr) {
          lastErr = hedgedErr;
          if (extSignal && extSignal.aborted) throw hedgedErr;
          if (hedgedErr?.isQueryError) throw hedgedErr;
          if (hedgedErr?.status === 429 || hedgedErr?.isRateLimit) {
            await waitForCatalogRequest(ruWait(1200), extSignal);
            continue;
          }
          break;
        }
      }

      let hit429 = false;
      for (let i = 0; i < endpoints.length; i++) {
        const ep = endpoints[i];
        const epTimeout = (endpoints.length > 1 && i === 0) ? Math.min(reqTimeout, 2800) : reqTimeout;
        try {
          return await callEndpoint(ep, epTimeout);
        } catch (e) {
          lastErr = e;
          if (extSignal && extSignal.aborted) throw e;
          if (e?.status === 429 || e?.isRateLimit) {
            hit429 = true;
            break;
          } else if (e?.isQueryError) {
            throw e;
          }
        }
      }
      if (hit429 && attempt === 0) {
        if (extSignal && extSignal.aborted) throw new Error('Aborted');
        await waitForCatalogRequest(ruWait(1200), extSignal);
        continue;
      }
      break;
    }
    throw lastErr || new Error('Shikimori GraphQL error');
  }, { ...opts, signal: extSignal });
}

function pickShikiGraphQLPoster(p) {
  const cand = [p?.originalUrl, p?.mainUrl].find(isValidPosterUrl);
  return cand || '';
}
const RUC = (() => {
  try {
    const parsed = JSON.parse(localStorage.getItem('ruCache') || '{}');
    return (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.pruneRuCacheEntries === 'function')
      ? KirokuEngine.pruneRuCacheEntries(parsed, { maxEntries: 300, maxBytes: 100 * 1024 })
      : parsed;
  } catch (e) { return {}; }
})();
let _ruCacheSaveTimer = 0;
function saveRuCacheLocal(immediate = false) {
  const flush = () => {
    _ruCacheSaveTimer = 0;
    try {
      const trimmed = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.pruneRuCacheEntries === 'function')
        ? KirokuEngine.pruneRuCacheEntries(RUC, { maxEntries: 300, maxBytes: 100 * 1024 })
        : Object.fromEntries(Object.entries(RUC).filter(([k, v]) => v && !k.startsWith('d_') && typeof v === 'string').slice(-300));
      localStorage.setItem('ruCache', JSON.stringify(trimmed));
    } catch (e) {}
  };
  if (immediate) {
    clearTimeout(_ruCacheSaveTimer);
    flush();
    return;
  }
  clearTimeout(_ruCacheSaveTimer);
  _ruCacheSaveTimer = setTimeout(flush, 600);
}
if (typeof window !== 'undefined') {
  const runIdleQuotaGuard = () => {
    try {
      if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.compactLocalStorageQuotaGuard === 'function') {
        KirokuEngine.compactLocalStorageQuotaGuard(localStorage);
      }
    } catch (e) {}
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(runIdleQuotaGuard, { timeout: 2500 });
  else setTimeout(runIdleQuotaGuard, 1800);
}
let ruWarned = false;
const ruWarn = () => { if (!ruWarned) { ruWarned = true; toast('Не удалось получить русский текст — оставил как есть.', true); } };
async function ruChunk(p) {
  if (!p || !p.trim()) return '';
  try {
    const j = await ruJson('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ru&dt=t&q=' + encodeURIComponent(p), 6500);
    const t = (j && Array.isArray(j[0])) ? j[0].map(x => x && x[0] ? x[0] : '').join('') : '';
    if (t && hasRu(t)) return t;
  } catch (e) {}
  try {
    const j2 = await ruJson('https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=ru&q=' + encodeURIComponent(p), 6500);
    const t2 = Array.isArray(j2) ? (typeof j2[0] === 'string' ? j2[0] : (Array.isArray(j2[0]) ? j2[0][0] : '')) : (j2?.sentences ? j2.sentences.map(s => s.trans || '').join('') : '');
    if (t2 && hasRu(t2)) return t2;
  } catch (e) {}
  let out = '';
  for (let i = 0; i < p.length; i += 450) {
    try {
      const j3 = await ruJson('https://api.mymemory.translated.net/get?langpair=en|ru&q=' + encodeURIComponent(p.slice(i, i + 450)), 6500);
      out += j3?.responseData?.translatedText || p.slice(i, i + 450);
    } catch (e) {
      out += p.slice(i, i + 450);
    }
  }
  return out;
}
async function ruTranslate(t) {
  if (!t) return '';
  const cleaned = String(t).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/\((?:Source|Note):[^)]*\)/gi, '').trim();
  if (!cleaned || hasRu(cleaned)) return cleaned;
  const parts = []; let rest = cleaned;
  while (rest.length > 1200) {
    let i = rest.lastIndexOf('. ', 1200);
    if (i < 200) i = 1200;
    parts.push(rest.slice(0, i + 1));
    rest = rest.slice(i + 1);
  }
  parts.push(rest);
  let out = '';
  for (const p of parts) out += (out ? ' ' : '') + await ruChunk(p);
  return out.trim() || cleaned;
}
async function wdBatch(mals, prop, signal = null) {
  const q = `SELECT ?m ?l ?a WHERE { VALUES ?m { ${mals.map(m => `"${m}"`).join(' ')} } ?i wdt:${prop} ?m . OPTIONAL { ?i rdfs:label ?l FILTER(LANG(?l)="ru") } OPTIONAL { ?a schema:about ?i; schema:isPartOf <https://ru.wikipedia.org/> } }`;
  const j = await ruJson('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), 9000, signal), out = {};
  j.results.bindings.forEach(b => { out[b.m.value] = {ru: b.l ? b.l.value : '', wiki: b.a ? decodeURIComponent(b.a.value.split('/wiki/')[1] || '') : ''}; }); return out;
}
const ruWikiDesc = async t => (await ruJson('https://ru.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(t), 6000)).extract || '';
async function ruToEn(q, type = '', signal = null) {
  const s = await ruJson('https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&origin=*&language=ru&uselang=ru&type=item&limit=10&search=' + encodeURIComponent(q), 5500, signal);
  const hits = Array.isArray(s?.search) ? s.search : [];
  if (!hits.length) return '';
  const isAnime = type === 'ANIME' || type === 'Аниме';
  const isManga = type === 'MANGA' || type === 'Манга' || type === 'Ранобэ';
  const prefRe = isAnime
    ? /аниме|мультсериал|anime|манг|ранобэ/i
    : isManga
      ? /манг|манхв|маньху|вебтун|комикс|ранобэ|новелл|webtoon|manhwa|manhua|manga|аниме/i
      : /аниме|манг|манхв|маньху|вебтун|ранобэ|новелл|комикс/i;
  const c = hits.find(x => prefRe.test(x.description || ''))
    || hits.find(x => /серия|произведение|франшиз|роман|книг|сериал|фильм/i.test(x.description || ''))
    || hits[0];
  if (!c) return '';
  const e = await ruJson('https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&origin=*&props=labels&languages=en&ids=' + c.id, 5500, signal);
  return e.entities?.[c.id]?.labels?.en?.value || '';
}
async function ruTitles(kind, mals, signal = null) {
  const out = {};
  const cleanIds = [...new Set((mals || []).map(Number).filter(n => n > 0))];
  if (!cleanIds.length) return out;
  try {
    const field = kind === 'animes' ? 'animes' : 'mangas';
    const q = `query($ids:String,$limit:PositiveInt){${field}(ids:$ids,limit:$limit){id malId name russian poster{originalUrl mainUrl}}}`;
    for (let i = 0; i < cleanIds.length; i += 50) {
      const slice = cleanIds.slice(i, i + 50);
      const data = await shikiGraphQL(q, { ids: slice.join(','), limit: slice.length }, signal);
      (data?.[field] || []).forEach(x => {
        const mid = Number(x.malId || x.id);
        if (mid && x.russian) out[mid] = x.russian;
      });
    }
  } catch (e) {
    if (signal?.aborted) return out;
    try {
      for (let i = 0; i < cleanIds.length; i += 50) {
        (await shiki(`/api/${kind}?ids=${cleanIds.slice(i, i + 50).join(',')}&limit=50`, { signal })).forEach(x => {
          if (x.russian) out[x.id] = x.russian;
        });
      }
    } catch (e2) {}
  }
  const miss = cleanIds.filter(m => !out[m]);
  if (miss.length && !signal?.aborted) { try { const w = await wdBatch(miss, WDP[kind], signal); miss.forEach(m => { if (w[m] && hasRu(w[m].ru)) out[m] = w[m].ru; }); } catch (e) {} }
  return out;
}
function ruFull(r) {
  if (KirokuEngine.hasManualOrigin(r)) return Promise.resolve(r);
  return r.ruP ||= (async () => {
    let ru = '', d = '';
    if (r.mal && SHK[r.category]) {
      try {
        const isAnime = r.category === 'Аниме';
        const field = isAnime ? 'animes' : 'mangas';
        const extraFields = isAnime
          ? 'episodes duration origin studios{name} videos{url kind}'
          : 'chapters volumes publishers{name}';
        const q = `query($ids:String){${field}(ids:$ids,limit:1){id malId name russian english japanese synonyms kind status score airedOn{year} releasedOn{year} isCensored genres{id name russian} description poster{originalUrl mainUrl} ${extraFields}}}`;
        const gData = await shikiGraphQL(q, { ids: String(r.mal) });
        let x = (gData?.[field] || [])[0] || null;
        if (!x) x = await shiki(`/api/${SHK[r.category]}/${r.mal}`).catch(() => null);
        if (x) {
          ru = x.russian || '';
          d = ruClean(x.description);
          const isSuspYaoi = !isAnime && typeof KirokuEngine !== 'undefined' && KirokuEngine.isShikimoriSuspiciousYaoiOnlyGenres
            && KirokuEngine.isShikimoriSuspiciousYaoiOnlyGenres(x.genres, false);
          if (isSuspYaoi || r._shikiSuspiciousYaoiOnly) {
            try {
              const restManga = await shiki(`/api/${SHK[r.category]}/${r.mal}`);
              if (Array.isArray(restManga?.genres) && restManga.genres.length) {
                x.genres = restManga.genres;
                const cleanRu = restManga.genres.map(g => g.russian || g.name).filter(Boolean);
                if (cleanRu.length) {
                  r.tags = (typeof KirokuEngine !== 'undefined' && KirokuEngine.sanitizeSuspiciousShikiTags)
                    ? KirokuEngine.sanitizeSuspiciousShikiTags(r.tags, cleanRu)
                    : cleanRu;
                  r.rawGenres = restManga.genres.map(g => g.name).filter(Boolean);
                  r.rawTags = r.rawGenres;
                  r._shikiSuspiciousYaoiOnly = false;
                }
              }
            } catch (eRest) {}
          } else if (Array.isArray(x.genres) && x.genres.length && (!r.tags || !r.tags.length)) {
            r.tags = x.genres.map(g => g.russian || g.name).filter(Boolean);
          }
          if (Array.isArray(x.studios) && x.studios.length && !r.studio) {
            r.studio = x.studios.map(s => s.filtered_name || s.name).filter(Boolean).slice(0, 2).join(', ');
          }
          if (Array.isArray(x.publishers) && x.publishers.length && !r.studio) {
            r.studio = x.publishers.map(p => p.name).filter(Boolean).slice(0, 2).join(', ');
          }
          const shDurNum = Number(x.duration) || 0;
          if (shDurNum > 0 && ((typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.shouldReplaceItemDurationWithCatalog === 'function')
            ? KirokuEngine.shouldReplaceItemDurationWithCatalog(r, shDurNum)
            : !num(r.dur))) {
            r.dur = shDurNum;
          }
          if (Number(x.episodes || x.chapters) > 0 && !r.eps) r.eps = Number(x.episodes || x.chapters);
          if (Number(x.volumes) > 0 && !r.vols && !r.volsCleared) r.vols = Number(x.volumes);
          if (ru && !r.titleRu) r.titleRu = ru;
          if (x.name && !r.romaji) r.romaji = String(x.name).trim();
          const xEnVal = Array.isArray(x.english) ? (x.english.find(Boolean) || '') : (x.english || '');
          if ((xEnVal || x.name) && !r.en) r.en = String(xEnVal || x.name).trim();
          const xJpVal = Array.isArray(x.japanese) ? (x.japanese.find(Boolean) || '') : (x.japanese || '');
          if (xJpVal && !r.orig) r.orig = String(xJpVal).trim();
          if (Array.isArray(x.synonyms) && x.synonyms.length && !r.alt) {
            r.alt = [x.name, ...x.synonyms].filter(s => s && s !== ru && s !== r.en).slice(0, 5).join(', ');
          }
          const pUrl = x.poster ? pickShikiGraphQLPoster(x.poster) : (x.image?.original ? 'https://shikimori.io' + x.image.original : '');
          if (!isValidPosterUrl(r.poster) && isValidPosterUrl(pUrl)) r.poster = pUrl;
          if (Array.isArray(x.videos) && !r.trailerId) {
            const pv = x.videos.find(v => /pv|trailer/i.test(v.kind || '')) || x.videos[0];
            const cleaned = cleanYoutubeId(pv?.url);
            if (cleaned) r.trailerId = cleaned;
          }
        }
      } catch (e) {}
      if (!isValidPosterUrl(r.poster)) {
        const jPoster = await _fetchJikanPoster(r.mal, r.category);
        if (jPoster) r.poster = jPoster;
      }
      if (!ru || !hasRu(d)) { try { const w = (await wdBatch([r.mal], WDP[SHK[r.category]]))[r.mal]; if (w) { if (!ru && hasRu(w.ru)) ru = w.ru; if (!hasRu(d) && w.wiki) d = await ruWikiDesc(w.wiki); } } catch (e) {} }
    }
    if (ru && !hasRu(r.title)) { if (!r.en) r.en = r.title; r.title = ru; }
    if (hasRu(d)) r.desc = d; else if (r.desc && !hasRu(r.desc)) { try { r.desc = await ruTranslate(r.desc); } catch (e) { ruWarn(); } }
    r.ruDone = 1; return r;
  })();
}
const getRuCacheKey = r => (SHK[r.category] || 'media') + '_' + (r.mal || r.aniId || r.tmdb || ruN(r.title));
const skipCatalogTranslation = r => typeof KirokuEngine !== 'undefined' && KirokuEngine.hasManualOrigin(r);
const ruSet = (c, ru) => {
  const r = c._r;
  if (!ru) return;
  r.ruTitle = 1;
  if (!r.en) r.en = r.title;
  r.title = ru;
  const h = c.querySelector('.title');
  if (h) { h.textContent = ru; h.title = ru; }
  document.querySelectorAll('#cgHeroTrack .cg-hero-card').forEach(hc => {
    if (hc._r === r) {
      const ht = hc.querySelector('.cg-hero-title');
      if (ht) ht.textContent = ru;
    }
  });
};
const ruSetDesc = (c, ruDesc) => {
  const r = c?._r;
  if (!r || !ruDesc) return;
  r.desc = ruDesc;
  r.ruDescDone = 1;
  const pEl = c.querySelector('.ov p');
  if (pEl) pEl.textContent = ruDesc;
};

async function ensureCardRuDescription(c) {
  const r = c?._r;
  if (!r || r.ruDescDone || skipCatalogTranslation(r)) return;
  const dKey = 'd_' + getRuCacheKey(r);
  if (RUC[dKey] && hasRu(RUC[dKey])) {
    ruSetDesc(c, RUC[dKey]);
    return;
  }
  if (!r.desc || hasRu(r.desc)) {
    r.ruDescDone = 1;
    return;
  }
  if (r._descTranslating) return r._descTranslating;
  r._descTranslating = (async () => {
    try {
      const tr = await ruTranslate(r.desc);
      if (tr && hasRu(tr)) {
        RUC[dKey] = tr;
        ruSetDesc(c, tr);
        saveRuCacheLocal();
      }
    } catch (e) {}
  })().finally(() => { delete r._descTranslating; });
  return r._descTranslating;
}

let ruCardSession;

function resetRuCards() {
  if (!ruCardSession) return;
  ruCardSession.observer?.disconnect();
  clearTimeout(ruCardSession.timer);
  ruCardSession.controller.abort();
  ruCardSession = null;
}

function createRuCardSession() {
  const controller = new AbortController();
  const { signal } = controller;
  const visible = new Set();
  const running = new Map();
  const session = { controller, observer: null, timer: 0 };
  let translatedAnime = false;

  async function flush() {
    session.timer = 0;
    if (signal.aborted) return;
    const groups = new Map();
    for (const card of visible) {
      const r = card._r;
      if (!cgGrid.contains(card) || r.ruTitle) continue;
      const kind = SHK[r.category], id = Number(r.mal);
      if (!kind || !id) continue;
      const key = kind + id;
      if (RUC[key]) {
        ruSet(card, RUC[key]);
        if (r.category === 'Аниме') translatedAnime = true;
        continue;
      }
      if (!running.has(key)) {
        running.set(key, new Set());
        if (!groups.has(kind)) groups.set(kind, []);
        groups.get(kind).push(id);
      }
      running.get(key).add(card);
    }
    if (translatedAnime) {
      translatedAnime = false;
      reconcileSeenAnime();
    }
    for (const [kind, ids] of groups) {
      for (let i = 0; i < ids.length; i += 50) {
        if (signal.aborted) return;
        const batch = ids.slice(i, i + 50);
        const wanted = batch.filter(id => [...running.get(kind + id)].some(c => visible.has(c) && cgGrid.contains(c)));
        const titles = wanted.length ? await ruTitles(kind, wanted, signal).catch(() => ({})) : {};
        if (signal.aborted) return;
        let changed = false;
        for (const id of batch) {
          const key = kind + id, title = titles[id];
          if (title) {
            RUC[key] = title;
            changed = true;
            for (const card of running.get(key)) {
              if (cgGrid.contains(card)) ruSet(card, title);
            }
          }
          running.delete(key);
        }
        if (changed) {
          saveRuCacheLocal();
          if (kind === SHK['Аниме']) reconcileSeenAnime();
        }
      }
    }
  }

  function schedule() {
    if (!session.timer && !signal.aborted) session.timer = setTimeout(flush, 60);
  }

  if (typeof IntersectionObserver !== 'undefined') {
    session.observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      schedule();
    });
  }
  session.forget = card => { session.observer?.unobserve(card); visible.delete(card); };
  session.watch = card => {
    const r = card._r;
    if (skipCatalogTranslation(r)) return;
    const key = getRuCacheKey(r);
    const cached = RUC['t_' + key] || RUC[SHK[r.category] + r.mal];
    if (!hasRu(r.title) && cached) {
      ruSet(card, cached);
      if (r.category === 'Аниме') { translatedAnime = true; schedule(); }
    }
    if (hasRu(RUC['d_' + key])) ruSetDesc(card, RUC['d_' + key]);
    if (r.ruTitle || !r.mal || !SHK[r.category]) return;
    if (session.observer) session.observer.observe(card);
    else { visible.add(card); schedule(); }
  };
  return session;
}

function ruCards() {
  if (ruCardSession) return;
  ruCardSession = createRuCardSession();
  for (const card of cgGrid.children) if (card._r) ruCardSession.watch(card);
}

const spl = v => (v || '').split(',').map(x => x.trim()).filter(Boolean);


// ---- Темы и цвета оформления
const THEMES = [['', 'Стекло'], ['black', 'Чёрная'], ['white', 'Белая'], ['neon', 'Неон'], ['mocha', 'Мокко']];
const ACC = [['#51d893', '#64dda2'], ['#e0245e', '#ff86ad'], ['#0d7d73', '#5eead4'], ['#c2410c', '#fbbf24'], ['#0369a1', '#7dd3fc'], ['#8b5cf6', '#c084fc']];
const accIdx = () => { try { return +localStorage.getItem('acc') || 0; } catch (e) { return 0; } };
const hexL = h => { const n = parseInt(h.slice(1), 16); const c = [n >> 16, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const mixW = (h, k) => { const n = parseInt(h.slice(1), 16); return '#' + [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.round(v + (255 - v) * k).toString(16).padStart(2, '0')).join(''); };
let uiT = 0;
const hasPendingUiProfileSync = () => Boolean(uiT);
const flushPendingUiProfileSync = () => {
  if (!uiT) return Promise.resolve(true);
  clearTimeout(uiT);
  uiT = 0;
  return profCloud(false);
};
const uiSync = () => {
  if (typeof isAccountDeletionInProgress === 'function' && isAccountDeletionInProgress()) return;
  if (typeof window.refreshDataModalTimestamps === 'function') { try { window.refreshDataModalTimestamps(); } catch (e) {} }
  if (user && !user.isLocal) {
    try { localStorage.setItem('profDirty_' + user.uid, '1'); } catch (e) {}
  }
  clearTimeout(uiT);
  uiT = setTimeout(() => {
    uiT = 0;
    profCloud(false);
  }, 1500);
  setSync();
};

function setTheme(t, quiet) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('theme', t); } catch (e) {}
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    const themeColors = { white: '#f6f5f0', black: '#000000', neon: '#090812', mocha: '#14110f', '': '#0e1213' };
    metaTheme.setAttribute('content', themeColors[t] || '#0f1115');
  }
  for (const b of $('accTh').children) {
    b.classList.toggle('on', b.dataset.t === t);
    b.setAttribute('aria-pressed', String(b.dataset.t === t));
  }
  if ($('accThHint') && window.KirokuEngine?.getThemeDescriptionHint) {
    $('accThHint').textContent = window.KirokuEngine.getThemeDescriptionHint(t);
  }
  if (!quiet) { prof.theme = t; profSaveLocal(); uiSync(); }
}
THEMES.forEach(([t, n]) => { const b = el('button', null, n); b.type = 'button'; b.dataset.t = t; b.onclick = e => { e.stopPropagation(); setTheme(t); }; $('accTh').append(b); });
try { setTheme(localStorage.getItem('theme') || '', true); } catch (e) {}

function applyAccent() {
  const r = document.documentElement.style, c = String(prof.customColor || '');
  const index = accIdx();
  $('pfCustomColor').value = c || (ACC[index] || ACC[0])[0];
  $('pfColReset').disabled = !c;
  [...$('accSw').children].forEach((button, k) => {
    const selected = c ? c.toLowerCase() === ACC[k][0] : k === index;
    button.setAttribute('aria-pressed', String(selected));
  });
  if (!c && index === 0) { ['--ac', '--ach', '--on'].forEach(v => r.removeProperty(v)); return; }
  const [a, h] = c ? [c, mixW(c, 0.3)] : (ACC[accIdx()] || ACC[0]);
  r.setProperty('--ac', a); r.setProperty('--ach', h); r.setProperty('--on', hexL(a) > 0.4 ? '#111' : '#fff');
}
function setAcc(k) {
  // Старые профили знают индексы 0–4. Дополнительный оттенок хранится как свой цвет.
  prof.customColor = k > 4 ? ACC[k][0] : '';
  prof.acc = k > 4 ? 0 : k;
  try { localStorage.setItem('acc', String(prof.acc)); } catch (e) {}
  profSaveLocal();
  applyAccent();
  uiSync();
}
ACC.forEach(([a], k) => {
  const b = el('button');
  b.type = 'button';
  b.style.background = a;
  b.title = ['Зелёный', 'Розовый', 'Бирюзовый', 'Оранжевый', 'Синий', 'Фиолетовый'][k];
  b.setAttribute('aria-label', b.title);
  b.onclick = e => { e.stopPropagation(); setAcc(k); };
  $('accSw').append(b);
});
applyAccent();

const GRAD = ['linear-gradient(135deg,#6d28d9,#be185d)', 'linear-gradient(135deg,#ff5d8f,#f59e0b)', 'linear-gradient(135deg,#0f766e,#2dd4bf)', 'linear-gradient(135deg,#111827,#4b5563)', 'linear-gradient(135deg,#7c2d12,#f59e0b)', 'linear-gradient(135deg,#1e3a8a,#a78bfa)'];

function applyCardStyle(style) {
  document.body.classList.toggle('cs-sharp', style === 'sharp');
  document.body.classList.toggle('cs-minimal', style === 'minimal');
  $('pfCardStyle').value = style || '';
  if (window.KirokuEngine?.getProfileCardStyleHint) {
    $('pfCardStyleHint').textContent = KirokuEngine.getProfileCardStyleHint(style);
  }
}

$('pfCardStyle').onchange = e => {
  prof.cardStyle = e.target.value;
  applyCardStyle(prof.cardStyle);
  profSaveLocal(true);
  uiSync();
};
function saveCustomAccent(color) {
  prof.customColor = color;
  applyAccent();
  profSaveLocal(true);
  uiSync();
}
$('pfCustomColor').onchange = e => saveCustomAccent(e.target.value);
$('pfColReset').onclick = () => saveCustomAccent('');

if ($('accThemeModalBtn')) {
  $('accThemeModalBtn').onclick = () => {
    $('accMenu')?.classList.remove('open');
    $('themeModal').style.display = 'flex';
  };
}
if ($('closeThemeModalBtn')) $('closeThemeModalBtn').onclick = () => hideModalElement('themeModal');
if ($('doneThemeModalBtn')) $('doneThemeModalBtn').onclick = () => hideModalElement('themeModal');

function profPaint() {
  const settings = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.extractNormalizedProfileSettings === 'function')
    ? KirokuEngine.extractNormalizedProfileSettings(prof)
    : {
        hasTheme: prof.theme != null,
        theme: prof.theme || '',
        hasAcc: prof.acc != null,
        acc: Number(prof.acc) || 0,
        customColor: prof.customColor || '',
        cardStyle: prof.cardStyle || '',
        hasCardView: prof.cardView === 'grid' || prof.cardView === 'list',
        cardView: (prof.cardView === 'grid' || prof.cardView === 'list') ? prof.cardView : null,
        hasCardSize: prof.cardSize != null && Number.isFinite(Number(prof.cardSize)),
        cardSize: prof.cardSize != null ? Number(prof.cardSize) : null,
        bgAll: !!prof.bgAll,
        coverColor: Number(prof.coverColor) || 0
      };

  const curTheme = document.documentElement.dataset.theme || '';
  if (settings.hasTheme) {
    if (settings.theme !== curTheme) setTheme(settings.theme, true);
  } else if (_cloudProfLoaded && curTheme !== '') {
    setTheme('', true);
  }

  if (settings.hasAcc) {
    if (settings.acc !== accIdx()) {
      try { localStorage.setItem('acc', String(settings.acc)); } catch (e) {}
    }
  } else if (_cloudProfLoaded && accIdx() !== 0) {
    try { localStorage.setItem('acc', '0'); } catch (e) {}
  }
  applyAccent();

  if (settings.hasCardSize && typeof setSize === 'function') {
    const curCw = Number(localStorage.getItem('cw') || 190);
    if (curCw !== settings.cardSize || document.documentElement.style.getPropertyValue('--cw') !== settings.cardSize + 'px') {
      setSize(settings.cardSize, false, false);
    }
  }

  let viewChanged = false;
  if (settings.hasCardView && settings.cardView) {
    try { localStorage.setItem('view', settings.cardView); } catch (e) {}
    if (view !== settings.cardView) {
      view = settings.cardView;
      viewChanged = true;
    }
    if (grid) grid.className = 'grid' + (view === 'list' ? ' list' : '');
    if ($('viewBtn')) $('viewBtn').textContent = view === 'list' ? 'Вид: Список' : 'Вид: Сетка';
  }

  const u = user || {};
  const fallbackName = u.displayName || (u.email ? u.email.split('@')[0] : 'Пользователь');
  const av = safePosterUrl(prof.avatar || u.photoURL || '') || FALL;
  const rawCover = prof.cover || '';
  const bg = rawCover ? safeCssBgUrl(rawCover) : settings.coverColor ? GRAD[settings.coverColor - 1] : '';
  $('avatar').src = av;
  $('hdrAvatar').src = av;
  $('profName').textContent = prof.name || prof.displayName || fallbackName;
  $('profBio').textContent = prof.bio || '';
  $('profBio').style.display = prof.bio ? '' : 'none';

  const nbLine = $('profNameBdayLine');
  if (nbLine) {
    const parts = [];
    if (prof.realName) parts.push(`Имя: ${prof.realName}`);
    if (prof.bday) parts.push(`День рождения: ${prof.bday}`);
    nbLine.style.display = parts.length ? 'flex' : 'none';
    nbLine.textContent = parts.join('   ·   ');
  }

  const banner = $('hybBanner');
  if (banner) {
    banner.style.backgroundImage = bg || GRAD[0];
  }
  if ($('quickCoverChangeBtn')) $('quickCoverChangeBtn').style.display = '';
  document.documentElement.style.setProperty('--bgimg', bg || 'none');
  document.body.classList.toggle('bgimg', !!(settings.bgAll && bg));
  applyCardStyle(settings.cardStyle);

  if (viewChanged && loaded && typeof render === 'function') {
    render(false);
  }
}



function imgData(file, w, h, q) {
  return new Promise((ok, no) => { const fr = new FileReader(); fr.onerror = no; fr.onload = () => { const im = new Image(); im.onerror = no; im.onload = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; const k = Math.max(w / im.width, h / im.height), sw = w / k, sh = h / k; c.getContext('2d').drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, 0, 0, w, h); ok(c.toDataURL('image/jpeg', q)); }; im.src = fr.result; }; fr.readAsDataURL(file); });
}

function openImageCropperModal(file, targetW, targetH, quality = 0.78, titleText = 'Кадрирование изображения') {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = reject;
    fr.onload = () => {
      const im = new Image();
      im.onerror = reject;
      im.onload = () => {
        const modal = $('cropModal'), canvas = $('cropCanvas'), zoomInp = $('cropZoomInput');
        if (!modal || !canvas || !zoomInp) {
          imgData(file, targetW, targetH, quality).then(resolve, reject);
          return;
        }
        $('cropModalTitle').textContent = titleText;
        const previewW = targetW > targetH ? 480 : 240;
        const previewH = Math.round(previewW * (targetH / targetW));
        canvas.width = previewW;
        canvas.height = previewH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          imgData(file, targetW, targetH, quality).then(resolve, reject);
          return;
        }

        let zoom = 1, panX = 0, panY = 0, dragging = false, startX = 0, startY = 0;
        zoomInp.value = '1';

        const clampPan = () => {
          const baseScale = Math.max(previewW / im.width, previewH / im.height) * zoom;
          const drawW = im.width * baseScale;
          const drawH = im.height * baseScale;
          const maxOffX = Math.max(0, (drawW - previewW) / 2);
          const maxOffY = Math.max(0, (drawH - previewH) / 2);
          panX = Math.max(-maxOffX, Math.min(maxOffX, panX));
          panY = Math.max(-maxOffY, Math.min(maxOffY, panY));
        };

        const drawPreview = () => {
          clampPan();
          ctx.clearRect(0, 0, previewW, previewH);
          const baseScale = Math.max(previewW / im.width, previewH / im.height) * zoom;
          const drawW = im.width * baseScale;
          const drawH = im.height * baseScale;
          const dx = (previewW - drawW) / 2 + panX;
          const dy = (previewH - drawH) / 2 + panY;
          ctx.drawImage(im, dx, dy, drawW, drawH);
          if (targetW === targetH) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, previewW, previewH);
            ctx.arc(previewW / 2, previewH / 2, Math.min(previewW, previewH) / 2 - 4, 0, Math.PI * 2, true);
            ctx.fillStyle = 'rgba(10, 12, 16, 0.52)';
            ctx.fill();
            ctx.beginPath();
            ctx.arc(previewW / 2, previewH / 2, Math.min(previewW, previewH) / 2 - 4, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.restore();
          }
        };

        const onDown = (clientX, clientY) => {
          dragging = true;
          startX = clientX - panX;
          startY = clientY - panY;
        };
        const onMove = (clientX, clientY) => {
          if (!dragging) return;
          panX = clientX - startX;
          panY = clientY - startY;
          drawPreview();
        };
        const onUp = () => { dragging = false; };

        canvas.onmousedown = e => onDown(e.clientX, e.clientY);
        canvas.onmousemove = e => onMove(e.clientX, e.clientY);
        window.addEventListener('mouseup', onUp);
        canvas.ontouchstart = e => { if (e.touches[0]) onDown(e.touches[0].clientX, e.touches[0].clientY); };
        canvas.ontouchmove = e => { if (e.touches[0]) { e.preventDefault(); onMove(e.touches[0].clientX, e.touches[0].clientY); } };
        canvas.ontouchend = onUp;

        zoomInp.oninput = () => {
          zoom = parseFloat(zoomInp.value) || 1;
          drawPreview();
        };
        $('cropResetBtn').onclick = () => {
          zoom = 1; panX = 0; panY = 0; zoomInp.value = '1';
          drawPreview();
        };

        if (cropDone) cropDone(null);
        const finish = resultDataUrl => {
          if (cropDone !== finish) return;
          cropDone = null;
          window.removeEventListener('mouseup', onUp);
          hideModalElement(modal);
          resolve(resultDataUrl);
        };
        cropDone = finish;
        $('cropCancelBtn').onclick = () => finish(null);
        $('cropCloseBtn').onclick = () => finish(null);
        $('cropApplyBtn').onclick = () => {
          const outCanvas = document.createElement('canvas');
          outCanvas.width = targetW;
          outCanvas.height = targetH;
          const outCtx = outCanvas.getContext('2d');
          if (!outCtx) { finish(null); return; }
          const ratio = targetW / previewW;
          const baseScale = Math.max(previewW / im.width, previewH / im.height) * zoom;
          const drawW = im.width * baseScale * ratio;
          const drawH = im.height * baseScale * ratio;
          const dx = ((previewW - im.width * baseScale) / 2 + panX) * ratio;
          const dy = ((previewH - im.height * baseScale) / 2 + panY) * ratio;
          outCtx.drawImage(im, dx, dy, drawW, drawH);
          let q = quality;
          let dataUrl = outCanvas.toDataURL('image/jpeg', q);
          while (dataUrl.length > 720000 && q > 0.32) {
            q = Math.max(0.3, +(q - 0.1).toFixed(2));
            dataUrl = outCanvas.toDataURL('image/jpeg', q);
          }
          finish(dataUrl);
        };

        modal.style.display = 'flex';
        drawPreview();
      };
      im.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
function pfSyncHints() {
  if (!pf) return;
  const eng = window.KirokuEngine;
  const bgHintEl = $('pfBgAllHint');
  if (bgHintEl && eng?.getProfileBgAllHint) {
    const hasBg = Boolean(pf.cover || pf.coverColor);
    const info = eng.getProfileBgAllHint(Boolean($('pfBgAll')?.checked), hasBg);
    bgHintEl.textContent = info.text;
    bgHintEl.classList.toggle('warn', Boolean(info.warn));
  }
}
function pfDraw() {
  $('pfAv').src = pf.avatar || (user && user.photoURL) || FALL;
  [...$('pfGrad').children].forEach((b, k) => b.classList.toggle('on', pf.coverColor === k + 1 && !pf.cover));
  pfSyncHints();
}

// ---------- ОБРАБОТЧИКИ АВТОРИЗАЦИИ ----------
$('localModeBtn').onclick = () => startLocalMode('Включён локальный режим');

function updateAuthAvailability() {
  const offline = !navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK;
  $('authUnavailable').hidden = !offline;
  $('authRetry').hidden = !navigator.onLine;
  $('authScreen').classList.toggle('auth-unavailable', Boolean(offline));
  $('authUnavailableText').textContent = navigator.onLine
    ? 'Служба входа сейчас недоступна. Можно повторить подключение или открыть локальную коллекцию.'
    : 'Нет сети. Можно открыть локальную коллекцию на этом устройстве.';
  for (const id of ['loginBtn', 'emailLoginBtn', 'emailRegBtn', 'emailResetBtn']) $(id).disabled = Boolean(offline);
}
window.addEventListener('online', updateAuthAvailability);
window.addEventListener('offline', updateAuthAvailability);
updateAuthAvailability();
$('authRetry').onclick = async () => {
  updateAuthAvailability();
  if (!navigator.onLine || !window.__FIREBASE_OFFLINE_FALLBACK) return;
  $('authRetry').disabled = true;
  try {
    if (!await window.retryFirebaseBootstrap(true)) {
      $('authUnavailableText').textContent = 'Подключиться не удалось. Проверь сеть или открой локальную коллекцию.';
    }
  }
  finally { $('authRetry').disabled = false; }
};

function canUseAccountService() {
  if (navigator.onLine && !window.__FIREBASE_OFFLINE_FALLBACK) return true;
  toast('Служба входа недоступна. Проверь соединение и повтори попытку или открой локальный режим.', true);
  return false;
}

$('loginBtn').onclick = async () => {
  if (!canUseAccountService()) return;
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
  if (!canUseAccountService()) return;
  const email = ($('emailAuthInput')?.value || '').trim();
  const pass = String($('passAuthInput')?.value ?? '');
  if (!email || !email.includes('@')) return toast('Введи корректный адрес электронной почты', true);
  if (!pass || pass.length < 6) return toast('Пароль должен содержать минимум 6 символов', true);
  try { localStorage.removeItem('useLocalMode'); } catch (e) {}
  try {
    if (isRegister) {
      const cred = await createUserWithEmailAndPassword(auth, email, pass);
      if (cred.user && !cred.user.emailVerified) {
        try {
          await sendEmailVerification(cred.user);
          toast('Аккаунт создан. Проверь письмо для подтверждения адреса.');
        } catch (e) { toast('Аккаунт создан, но письмо отправить не удалось. Повтори отправку при следующем входе.', true); }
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
  if (!canUseAccountService()) return;
  const email = ($('emailAuthInput')?.value || '').trim();
  if (!email || !email.includes('@')) return toast('Сначала введи свою почту в поле Email выше.', true);
  try {
    await sendPasswordResetEmail(auth, email);
    toast('Если этот адрес зарегистрирован, на него придёт письмо для сброса пароля.');
  } catch (e) {
    toast('Не удалось запросить сброс пароля. Проверь адрес и соединение.', true);
  }
};

function renderAuthProvidersInProfileModal() {
  const box = $('pfAuthProvidersBox');
  const sec = $('pfAuthProvidersSection');
  if (!box || !sec) return;
  box.replaceChildren();
  const curUser = auth.currentUser;
  if (!user || user.isLocal || !curUser || user.uid !== curUser.uid) {
    sec.style.display = 'none';
    return;
  }
  const ownsSession = captureCloudOwner(curUser.uid);
  const current = () => auth.currentUser === curUser && ownsSession();
  sec.style.display = 'flex';
  const providers = (curUser.providerData || []).map(p => p.providerId);
  const hasGoogle = providers.includes('google.com');
  const hasPassword = providers.includes('password');
  const emailStr = curUser.email || user.email || '';

  // 1. Строка Google
  const gRow = el('div', 'auth-provider-row');
  const gLeft = el('div');
  gLeft.innerHTML = `<b>Google аккаунт</b><div class="meta" style="margin:2px 0 0">${hasGoogle ? esc(emailStr || 'Привязан') : 'Не привязан — можно подключить для быстрого входа'}</div>`;
  gRow.append(gLeft);
  if (hasGoogle) {
    gRow.append(el('span', 'auth-provider-badge', '✓ Подключено'));
  } else {
    const linkGBtn = el('button', 'btn btn-s', 'Привязать Google');
    linkGBtn.type = 'button';
    linkGBtn.style.cssText = 'padding:6px 12px;font-size:12px;white-space:nowrap';
    linkGBtn.onclick = async () => {
      try {
        const freshProvider = new GoogleAuthProvider();
        freshProvider.setCustomParameters({ prompt: 'select_account' });
        if (!current() || !canUseAccountService()) return;
        await linkWithPopup(curUser, freshProvider);
        if (!current()) return;
        toast('Вход через Google успешно привязан к твоему аккаунту!');
        renderAuthProvidersInProfileModal();
      } catch (e) {
        if (e.code === 'auth/credential-already-in-use' || e.code === 'auth/email-already-in-use') {
          toast('Этот Google-аккаунт уже привязан к другому профилю.', true);
        } else if (e.code !== 'auth/popup-closed-by-user') {
          toast('Не удалось привязать Google: ' + (e.message || e.code), true);
        }
      }
    };
    gRow.append(linkGBtn);
  }
  box.append(gRow);

  // 2. Строка Почта и пароль
  const pRow = el('div', 'auth-provider-row');
  pRow.style.flexDirection = 'column';
  pRow.style.alignItems = 'stretch';
  const pTop = el('div', 'row');
  pTop.style.justifyContent = 'space-between';
  const pLeft = el('div');
  pLeft.innerHTML = `<b>Почта и пароль</b><div class="meta" style="margin:2px 0 0">${hasPassword ? `Вход по почте ${esc(emailStr)} и паролю активен` : `Задай пароль для ${esc(emailStr || 'своей почты')}, чтобы входить и через Google, и по паролю`}</div>`;
  pTop.append(pLeft);
  if (hasPassword) {
    pTop.append(el('span', 'auth-provider-badge', '✓ Подключено'));
  }
  pRow.append(pTop);

  const pForm = el('div', 'row');
  pForm.style.marginTop = '6px';
  pForm.style.gap = '8px';
  let emailInp = null;
  if (!emailStr) {
    emailInp = el('input');
    emailInp.type = 'email';
    emailInp.placeholder = 'Твой Email';
    emailInp.style.flex = '1';
    pForm.append(emailInp);
  }
  const passInp = el('input');
  passInp.type = 'password';
  passInp.placeholder = hasPassword ? 'Новый пароль (мин. 6 символов)' : 'Придумай пароль для входа (мин. 6 символов)';
  passInp.style.flex = '1';
  const savePassBtn = el('button', 'btn btn-s', hasPassword ? 'Сменить пароль' : 'Привязать пароль');
  savePassBtn.type = 'button';
  savePassBtn.style.cssText = 'padding:7px 12px;font-size:12px;white-space:nowrap';
  savePassBtn.onclick = async () => {
    const targetEmail = (emailStr || emailInp?.value || '').trim();
    const newPass = String(passInp.value ?? '');
    if (!targetEmail || !targetEmail.includes('@')) return toast('Укажи корректный Email', true);
    if (newPass.length < 6) return toast('Пароль должен содержать минимум 6 символов', true);
    savePassBtn.disabled = true;
    try {
      if (hasPassword) {
        if (!current() || !canUseAccountService()) return;
        await updatePassword(curUser, newPass);
        if (!current()) return;
        toast('Пароль обновлён.');
      } else {
        const cred = EmailAuthProvider.credential(targetEmail, newPass);
        if (!current() || !canUseAccountService()) return;
        await linkWithCredential(curUser, cred);
        if (!current()) return;
        toast('Вход по почте и паролю привязан! Теперь оба способа ведут в этот аккаунт.');
      }
      passInp.value = '';
      renderAuthProvidersInProfileModal();
    } catch (e) {
      if (!current()) return;
      if (e.code === 'auth/requires-recent-login') {
        toast('Для безопасности перезайди в аккаунт и сразу задай пароль.', true);
      } else if (e.code === 'auth/provider-already-linked') {
        toast('Почта и пароль уже привязаны к аккаунту.');
        renderAuthProvidersInProfileModal();
      } else {
        toast('Ошибка привязки пароля: ' + (e.message || e.code), true);
      }
    } finally {
      savePassBtn.disabled = false;
    }
  };
  pForm.append(passInp, savePassBtn);
  pRow.append(pForm);
  box.append(pRow);

  // 3. Смена электронной почты (с обязательным подтверждением на новом ящике)
  const eRow = el('div', 'auth-provider-row');
  eRow.style.flexDirection = 'column';
  eRow.style.alignItems = 'stretch';
  const eTop = el('div', 'row');
  eTop.style.justifyContent = 'space-between';
  const eLeft = el('div');
  const verifiedBadgeText = curUser.emailVerified ? '✓ Подтверждена' : '⚠ Не подтверждена';
  const eTitle = el('b', null, 'Смена электронной почты');
  const eSub = el('div', 'meta', emailStr ? `Текущая почта: ${emailStr}` : 'Почта пока не указана');
  eSub.style.margin = '2px 0 0';
  eLeft.append(eTitle, eSub);
  eTop.append(eLeft);
  if (emailStr) {
    const vBadge = el('span', 'auth-provider-badge', verifiedBadgeText);
    if (!curUser.emailVerified) {
      vBadge.style.background = 'rgba(245,158,11,.14)';
      vBadge.style.color = '#fbbf24';
      vBadge.style.borderColor = 'rgba(245,158,11,.35)';
    }
    eTop.append(vBadge);
  }
  eRow.append(eTop);

  const eForm = el('div', 'row');
  eForm.style.marginTop = '6px';
  eForm.style.gap = '8px';
  const newEmailInp = el('input');
  newEmailInp.id = 'pfChangeEmailInp';
  newEmailInp.type = 'email';
  newEmailInp.placeholder = 'Новый Email (придёт письмо со ссылкой)';
  newEmailInp.style.flex = '1';
  const changeEmailBtn = el('button', 'btn btn-s', 'Сменить почту');
  changeEmailBtn.id = 'pfChangeEmailBtn';
  changeEmailBtn.type = 'button';
  changeEmailBtn.style.cssText = 'padding:7px 12px;font-size:12px;white-space:nowrap';
  const eHint = el('div', 'auth-email-change-hint', 'На новый адрес придёт ссылка подтверждения. После перехода по ней старая почта перестанет принимать вход, а будущие коды будут приходить на новую.');
  eHint.id = 'pfChangeEmailHint';

  changeEmailBtn.onclick = async () => {
    const nextEmail = (newEmailInp.value || '').trim();
    if (!nextEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(nextEmail)) {
      eHint.className = 'auth-email-change-hint err';
      eHint.textContent = 'Укажи корректный новый адрес электронной почты.';
      return toast('Укажи корректный новый Email', true);
    }
    if (emailStr && nextEmail.toLowerCase() === emailStr.toLowerCase()) {
      eHint.className = 'auth-email-change-hint err';
      eHint.textContent = 'Новый адрес совпадает с текущим.';
      return toast('Этот Email уже привязан к аккаунту', true);
    }

    changeEmailBtn.disabled = true;
    try {
      let reauthed = false;
      if (hasPassword && emailStr) {
        let passInputEl = null;
        let googleDone = false;
        const confirmed = await dlgOpen(() => {
          $('dlgTitle').textContent = 'Подтверждение смены почты';
          $('dlgText').textContent = `Чтобы отправить письмо подтверждения на ${nextEmail}, подтверди текущий аккаунт (${emailStr}):`;
          const body = $('dlgBody');
          body.replaceChildren();
          if (hasGoogle) {
            const gReBtn = el('button', 'btn btn-s', '🔐 Подтвердить через Google');
            gReBtn.type = 'button';
            gReBtn.style.cssText = 'width:100%;font-size:13px;padding:9px 12px';
            gReBtn.onclick = async () => {
              try {
                const prov = new GoogleAuthProvider();
                prov.setCustomParameters({ prompt: 'select_account', login_hint: emailStr });
                if (!current() || !canUseAccountService()) return;
                await reauthenticateWithPopup(curUser, prov);
                if (!current()) return;
                googleDone = true;
                gReBtn.textContent = '✓ Подтверждено через Google';
                gReBtn.disabled = true;
              } catch (err) {
                if (err.code !== 'auth/popup-closed-by-user') toast('Ошибка подтверждения Google: ' + (err.message || err.code), true);
              }
            };
            body.append(gReBtn);
          }
          passInputEl = el('input');
          passInputEl.type = 'password';
          passInputEl.placeholder = 'Текущий пароль от аккаунта';
          body.append(passInputEl);
        }, 'Отправить письмо', false, () => ({
          pass: String(passInputEl?.value ?? ''),
          googleDone
        }));
        if (!confirmed || !current()) return;
        if (confirmed.googleDone) {
          reauthed = true;
        } else {
          if (!confirmed.pass) {
            eHint.className = 'auth-email-change-hint err';
            eHint.textContent = 'Нужно ввести текущий пароль или подтвердить через Google.';
            return toast('Введи текущий пароль для подтверждения', true);
          }
          const cred = EmailAuthProvider.credential(emailStr, confirmed.pass);
          if (!current() || !canUseAccountService()) return;
          await reauthenticateWithCredential(curUser, cred);
          if (!current()) return;
          reauthed = true;
        }
      } else if (hasGoogle) {
        const prov = new GoogleAuthProvider();
        prov.setCustomParameters({ prompt: 'select_account', login_hint: emailStr || undefined });
        if (!current() || !canUseAccountService()) return;
        await reauthenticateWithPopup(curUser, prov);
        if (!current()) return;
        reauthed = true;
      }

      if (!reauthed && emailStr) {
        return toast('Не удалось подтвердить личность перед сменой почты.', true);
      }

      if (typeof verifyBeforeUpdateEmail !== 'function') {
        throw new Error('Функция подтверждения почты недоступна в офлайн-режиме');
      }
      if (!current() || !canUseAccountService()) return;
      await verifyBeforeUpdateEmail(curUser, nextEmail);
      if (!current()) return;
      newEmailInp.value = '';
      eHint.className = 'auth-email-change-hint ok';
      eHint.textContent = `✓ Письмо со ссылкой подтверждения отправлено на ${nextEmail}. Перейди по ссылке из письма (проверь также папку «Спам»), после чего перезайди или обнови страницу — новой почтой станет ${nextEmail}, а старая перестанет работать.`;
      toast(`Ссылка подтверждения отправлена на ${nextEmail}!`);
    } catch (e) {
      const code = String(e?.code || '');
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return;
      let msg = e?.message || code || 'Неизвестная ошибка';
      if (code === 'auth/email-already-in-use') {
        msg = 'Этот адрес уже занят другим аккаунтом.';
      } else if (code === 'auth/invalid-email') {
        msg = 'Некорректный формат электронной почты.';
      } else if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        msg = 'Неверный текущий пароль.';
      } else if (code === 'auth/requires-recent-login') {
        msg = 'Выйди и заново войди в аккаунт, затем повтори смену почты.';
      } else if (code === 'auth/too-many-requests') {
        msg = 'Слишком много запросов. Подожди немного и попробуй снова.';
      } else if (code === 'auth/operation-not-allowed') {
        msg = 'В настройках Firebase нужно включить «Email enumeration / Update email verification».';
      }
      eHint.className = 'auth-email-change-hint err';
      eHint.textContent = msg;
      toast(msg, true);
    } finally {
      changeEmailBtn.disabled = false;
    }
  };
  eForm.append(newEmailInp, changeEmailBtn);
  eRow.append(eForm, eHint);
  box.append(eRow);
}

function pfOpen() {
  pf = {...prof};
  $('deleteMyAccountBtn').textContent = user?.isLocal ? 'Удалить локальный профиль' : 'Удалить аккаунт';
  const hint = document.querySelector('.removal-hint');
  if (hint) hint.textContent = user?.isLocal
    ? 'Удаление локальной коллекции и её копий в этом браузере.'
    : 'Удаление коллекции, профиля и учётной записи. Перед этим можно скачать копию.';
  if ($('pfAuthInfoBanner')) {
    const mailTxt = user && user.email ? `Аккаунт: ${user.email} (единая коллекция для всех привязанных способов входа)` : 'Локальный режим (без облачной синхронизации)';
    $('pfAuthInfoBanner').textContent = `🔐 ${mailTxt}`;
  }
  renderAuthProvidersInProfileModal();
  $('pfName').value = pf.name || (user && user.displayName) || '';
  $('pfRealName').value = pf.realName || '';
  $('pfBday').value = pf.bday || '';
  $('pfBio').value = pf.bio || '';
  $('pfBgAll').checked = !!pf.bgAll;
  pfDraw();
  $('profModal').style.display = 'flex';
}
GRAD.forEach((g, k) => { const b = el('button', 'gsw'); b.type = 'button'; b.style.background = g; b.title = 'Цвет фона'; b.onclick = () => { pf.coverColor = k + 1; pf.cover = ''; pfDraw(); }; $('pfGrad').append(b); });
$('profEditBtn').onclick = pfOpen;
$('menuSettingsBtn').onclick = pfOpen;
if ($('quickCoverChangeBtn')) {
  $('quickCoverChangeBtn').onclick = () => {
    pf = { ...prof };
    pfTarget = 'quickCover';
    $('pfFile').value = '';
    $('pfFile').click();
  };
}
['pfAvBtn', 'pfCvBtn'].forEach(id => $(id).onclick = () => { pfTarget = id; $('pfFile').value = ''; $('pfFile').click(); });
$('pfFile').onchange = async () => {
  const f = $('pfFile').files[0]; if (!f) return;
  try {
    if (pfTarget === 'pfAvBtn') {
      const cropped = await openImageCropperModal(f, 180, 180, 0.8, 'Кадрирование аватара');
      if (cropped) pf.avatar = cropped;
    } else {
      const cropped = await openImageCropperModal(f, 1100, 320, 0.78, 'Кадрирование обложки профиля');
      if (cropped) {
        pf.cover = cropped;
        pf.coverColor = 0;
        if (pfTarget === 'quickCover') {
          prof.cover = cropped;
          prof.coverColor = 0;
          profCloud();
          profPaint();
          toast('Обложка профиля обновлена');
          return;
        }
      }
    }
    if (pf) pfDraw();
  } catch (e) { toast('Не удалось прочитать картинку — попробуй другой файл.', true); }
};
$('pfAvDel').onclick = () => { pf.avatar = ''; pfDraw(); };
$('pfCvDel').onclick = () => { pf.cover = ''; pf.coverColor = 0; pfDraw(); };
$('pfCancel').onclick = () => hideModalElement('profModal');
if ($('pfBgAll')) $('pfBgAll').onchange = pfSyncHints;
$('pfSave').onclick = () => {
  const oldName = (prof.name || (user && user.displayName) || '').trim();
  const newName = $('pfName').value.trim() || oldName || 'Пользователь';
  delete prof.like;
  delete prof.dislike;
  delete prof.mood;
  delete prof.nickHistory;
  Object.assign(prof, {
    name: newName,
    displayName: newName,
    realName: $('pfRealName').value.trim(),
    bday: $('pfBday').value.trim(),
    bio: $('pfBio').value.trim(),
    avatar: pf.avatar || '',
    cover: pf.cover || '',
    coverColor: pf.coverColor || 0,
    bgAll: $('pfBgAll').checked
  });
  if (typeof setSync === 'function') setSync();
  profCloud();
  profPaint();
  refresh();
  hideModalElement('profModal');
  toast('Настройки профиля сохранены!');
};

const kv = (h, l, v) => { if (!v) return; const d = el('div'); d.append(el('span', null, l + ': '), document.createTextNode(v)); h.append(d); };
const LCOL = {красный: '#ef4444', оранжевый: '#f59e0b', жёлтый: '#eab308', зелёный: '#22c55e', голубой: '#38bdf8', синий: '#3b82f6', фиолетовый: '#8b5cf6', розовый: '#ec4899'};

// Явное удаление подборки с подтверждением (тайтлы остаются в коллекции, убирается только метка подборки — Этап 3 п.1)
async function deleteCollectionFolder(name) {
  if (!name || name === 'Все') return;
  if (isSystemManualFolder(name)) {
    toast('Системную подборку нельзя удалить — её можно только переименовать.', true);
    return;
  }
  const allNames = [...(prof.customLists || []), ...items.flatMap(i => i.lists || [])];
  const canonical = allNames.find(x => x && x.toLowerCase() === name.toLowerCase()) || name;
  if (isSystemManualFolder(canonical)) {
    toast('Системную подборку нельзя удалить — её можно только переименовать.', true);
    return;
  }
  const hit = items.filter(i => (i.lists || []).some(x => x.toLowerCase() === canonical.toLowerCase()));
  if (!(await uiConfirm(`Удалить подборку «${canonical}»?\nУберётся только сама подборка, а все тайтлы (${hit.length} шт.) останутся в твоей коллекции.`, '🗑 Удалить только подборку', true))) return;

  if (prof.listMeta) delete prof.listMeta[canonical];
  prof.customLists = (prof.customLists || []).filter(x => x.toLowerCase() !== canonical.toLowerCase());
  hit.forEach(i => {
    i.lists = (i.lists || []).filter(x => x.toLowerCase() !== canonical.toLowerCase());
  });
  profCloud();
  if (hit.length) await batchSaveItems(hit);
  if ($('listFilter') && $('listFilter').value.toLowerCase() === canonical.toLowerCase()) {
    $('listFilter').value = 'Все';
  }
  refresh();
  toast(`Подборка «${canonical}» удалена (тайтлы сохранены в коллекции)`);
}

async function listEdit(name) {
  if (!name) return;
  if (isSystemManualFolder(name)) {
    const curSysName = getManualFolderName();
    const curMeta = prof.manualFolderMeta || (prof.listMeta && prof.listMeta[SYSTEM_MANUAL_LIST_KEY]) || {};
    const res = await uiListDialog(curSysName, curMeta.desc || '', curMeta.cn || 'голубой', LCOL, { isSystem: true });
    if (!res) return;
    const nn = res.name;
    if (!nn) {
      toast('Название системной подборки нельзя оставить пустым.', true);
      return;
    }
    const existingUser = getAllUserCollectionNames();
    if (existingUser.some(x => x.toLowerCase() === nn.toLowerCase())) {
      toast(`Подборка «${nn}» уже существует. Выбери другое название.`, true);
      return;
    }
    prof.manualFolderName = nn;
    prof.manualFolderMeta = { desc: res.desc, cn: res.cn };
    profCloud();
    const curLf = $('listFilter')?.value || 'Все';
    refresh({ listFilterValue: curLf });
    toast('Системная подборка сохранена: ' + nn);
    return;
  }

  const allNames = [...(prof.customLists || []), ...items.flatMap(i => i.lists || [])];
  const canonical = allNames.find(x => x && x.toLowerCase() === name.toLowerCase()) || name;
  const hit = items.filter(i => (i.lists || []).some(x => x.toLowerCase() === canonical.toLowerCase()));
  prof.listMeta = prof.listMeta || {};
  const lm = prof.listMeta[canonical] || {};
  const res = await uiListDialog(canonical, lm.desc || '', lm.cn || '', LCOL);
  if (!res) return;
  const nn = res.name;
  if (!nn) {
    return deleteCollectionFolder(canonical);
  }
  if (isSystemManualFolder(nn)) {
    toast(`Название «${nn}» занято системной подборкой. Выбери другое название.`, true);
    return;
  }
  const prevMetaKey = Object.keys(prof.listMeta).find(k => k.toLowerCase() === canonical.toLowerCase());
  if (prevMetaKey) delete prof.listMeta[prevMetaKey];
  prof.customLists = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.renameCustomListInOrder === 'function')
    ? KirokuEngine.renameCustomListInOrder(prof.customLists || [], canonical, nn)
    : (() => {
        const cur = Array.isArray(prof.customLists) ? prof.customLists.slice() : [];
        const idx = cur.findIndex(x => String(x || '').toLowerCase() === canonical.toLowerCase());
        if (idx >= 0) cur[idx] = nn;
        else cur.push(nn);
        return cur;
      })();
  prof.listMeta[nn] = { desc: res.desc || '', cn: res.cn || '' };
  if (nn !== canonical && hit.length) {
    hit.forEach(i => {
      i.lists = (i.lists || []).filter(x => x.toLowerCase() !== canonical.toLowerCase());
      if (!i.lists.includes(nn)) i.lists.push(nn);
    });
    await batchSaveItems(hit);
  }
  profCloud();
  const prevVal = ($('listFilter')?.value || '').toLowerCase();
  refresh({ listFilterValue: prevVal === canonical.toLowerCase() ? nn.toLowerCase() : ($('listFilter')?.value || 'Все') });
  toast('Подборка сохранена: ' + nn);
}

// Отрисовка отдельного блока «📁 Мои подборки» (Этап 3 п.1 + защищённая системная папка «Добавлено вручную»)
function filterSideFolders() {
  const panel = $('sideFolders');
  const search = $('sideFolderSearch');
  const total = panel.children.length;
  $('sideFolderCount').textContent = String(total);
  search.hidden = total <= 8;
  if (search.hidden) search.value = '';
  const query = search.value.trim().toLowerCase();
  let matches = 0;
  for (const row of panel.children) {
    row.hidden = !row.dataset.name.includes(query);
    if (!row.hidden) matches++;
  }
  $('sideFolderEmpty').hidden = matches > 0;
}
$('sideFolderSearch').oninput = () => {
  filterSideFolders();
  $('sideFolders').scrollTop = 0;
};

function makeSideFolder(label, count, pill, color, system = false) {
  const row = el('div', 'side-folder');
  row.dataset.name = label.toLowerCase();
  const selected = pill.classList.contains('active');
  const shortcut = el('button', 'side-link');
  shortcut.type = 'button';
  shortcut.title = [label, pill.title].filter(Boolean).join(' — ');
  shortcut.style.setProperty('--folder-color', color);
  shortcut.append(el('span', 'side-name', label), el('span', 'side-count', String(count)));
  shortcut.classList.toggle('selected', selected);
  shortcut.setAttribute('aria-pressed', String(selected));
  shortcut.onclick = () => {
    if ($('titlePageView').style.display === 'block') applyMainTabView('collection');
    pill.click();
    window.scrollTo({ top: 0 });
  };

  const menu = el('details', 'folder-actions');
  menu.setAttribute('name', 'sideFolderActions');
  const trigger = el('summary', null, '⋯');
  trigger.title = 'Действия с подборкой «' + label + '»';
  trigger.setAttribute('aria-label', trigger.title);
  menu.append(trigger);
  // Используем те же действия, что и на телефоне, включая подтверждение удаления.
  for (const action of pill.querySelectorAll('.fp-act')) {
    const button = el('button', null, action.classList.contains('del') ? 'Удалить подборку' : 'Изменить подборку');
    button.type = 'button';
    button.title = action.title;
    button.onclick = () => {
      menu.open = false;
      action.click();
    };
    menu.append(button);
  }
  if (system) menu.append(el('small', null, '🔒 Системная подборка. Удалить нельзя.'));
  menu.ontoggle = () => {
    if (menu.open) row.scrollIntoView({ block: 'nearest' });
  };
  row.append(shortcut, menu);
  return row;
}

function renderMyListsFolderBlock() {
  const block = $('myListsBlock'), gridEl = $('myListsFoldersGrid'), metaEl = $('myListsCountMeta'), resetB = $('resetListFilterBtn'), createTopB = $('createListTopBtn');
  if (!block || !gridEl) return;
  const activeProf = prof;
  if (createTopB) createTopB.style.display = '';

  const visItems = getVisibleItems();
  const sysName = getManualFolderName(activeProf);
  const sysLow = sysName.toLowerCase();
  const sysCnt = visItems.filter(isManualItemEditable).length;

  const countsMap = new Map();
  const itemListNames = [];
  visItems.forEach(i => {
    (i.lists || []).forEach(n => {
      const clean = String(n || '').trim();
      if (!clean) return;
      const k = clean.toLowerCase();
      if (k === SYSTEM_MANUAL_LIST_KEY || k === sysLow) return;
      itemListNames.push(clean);
      countsMap.set(k, (countsMap.get(k) || 0) + 1);
    });
  });

  const entries = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.orderCustomListsForDisplay === 'function')
    ? KirokuEngine.orderCustomListsForDisplay(activeProf.customLists || [], itemListNames, SYSTEM_MANUAL_LIST_KEY, sysName)
    : (() => {
        const displayMap = new Map();
        (activeProf.customLists || []).forEach(n => {
          const clean = String(n || '').trim();
          if (!clean) return;
          const k = clean.toLowerCase();
          if (k === SYSTEM_MANUAL_LIST_KEY || k === sysLow) return;
          if (!displayMap.has(k)) displayMap.set(k, clean);
        });
        itemListNames.forEach(clean => {
          const k = clean.toLowerCase();
          if (!displayMap.has(k)) displayMap.set(k, clean);
        });
        return [...displayMap.entries()];
      })();
  const totalFolders = entries.length + 1;
  const curFilter = ($('listFilter')?.value || 'Все').toLowerCase();
  if (metaEl) metaEl.textContent = `${totalFolders} ${pluralRu(totalFolders, 'папка', 'папки', 'папок')}`;
  if (typeof syncMyListsCollapseUI === 'function') syncMyListsCollapseUI(curFilter !== 'все');
  if (resetB) {
    resetB.style.display = curFilter !== 'все' ? '' : 'none';
    resetB.onclick = () => {
      $('listFilter').value = 'Все';
      syncListFilterActionButtons();
      render();
      renderMyListsFolderBlock();
    };
  }

  gridEl.replaceChildren();
  const sideFolders = $('sideFolders');
  const previousScroll = sideFolders.scrollTop;
  const shortcuts = document.createDocumentFragment();

  // 1) Всегда первой — защищённая системная подборка для ручных тайтлов (без кнопки удаления, но с переименованием)
  const sysPill = el('div', 'folder-pill folder-pill-sys' + (curFilter === SYSTEM_MANUAL_LIST_KEY ? ' active' : ''));
  sysPill.dataset.folderKey = SYSTEM_MANUAL_LIST_KEY;
  const sysMeta = activeProf.manualFolderMeta || (activeProf.listMeta || {})[SYSTEM_MANUAL_LIST_KEY] || {};
  const sysDot = el('span');
  const sysHex = (sysMeta.cn && LCOL[sysMeta.cn]) ? LCOL[sysMeta.cn] : '#38bdf8';
  sysDot.style.cssText = `width:8px;height:8px;border-radius:var(--radius-circle);background:${sysHex};display:inline-block`;
  const sysLbl = el('span', null, `🔒 ${sysName} (${sysCnt})`);
  sysPill.title = sysMeta.desc || 'Системная подборка: сюда автоматически попадают тайтлы, добавленные вручную (нельзя удалить, можно переименовать)';
  sysPill.append(sysDot, sysLbl);
  sysPill.onclick = () => {
    if (document.body.dataset.pview !== 'collection' && typeof applyMainTabView === 'function') {
      applyMainTabView('collection');
    }
    if ($('reviewItemsBox')) $('reviewItemsBox').style.display = 'none';
    if ($('favCharsViewBox')) $('favCharsViewBox').style.display = 'none';
    $('profColWrap').style.display = '';
    $('listFilter').value = ($('listFilter').value === SYSTEM_MANUAL_LIST_KEY) ? 'Все' : SYSTEM_MANUAL_LIST_KEY;
    syncListFilterActionButtons();
    render();
    renderMyListsFolderBlock();
  };
  const sysEdB = el('button', 'fp-act', '✏');
  sysEdB.type = 'button';
  sysEdB.title = 'Переименовать / цвет системной подборки';
  sysEdB.setAttribute('aria-label', `Переименовать системную подборку ${sysName}`);
  sysEdB.onclick = e => { e.stopPropagation(); listEdit(SYSTEM_MANUAL_LIST_KEY); };
  sysPill.append(sysEdB);
  gridEl.append(sysPill);
  shortcuts.append(makeSideFolder(sysName, sysCnt, sysPill, sysHex, true));

  // 2) Пользовательские подборки (в сохранённом пользователем порядке, с редактированием и удалением)
  const listMetaByLower = new Map();
  Object.entries(activeProf.listMeta || {}).forEach(([k, v]) => {
    if (k && v && typeof v === 'object') listMetaByLower.set(k.toLowerCase(), v);
  });
  entries.forEach(([lowKey, dispName]) => {
    const cnt = countsMap.get(lowKey) || 0;
    const pill = el('div', 'folder-pill' + (curFilter === lowKey ? ' active' : ''));
    const lm = (activeProf.listMeta || {})[dispName] || listMetaByLower.get(lowKey) || {};
    const dot = el('span');
    const colHex = (lm.cn && LCOL[lm.cn]) ? LCOL[lm.cn] : '#a855f7';
    dot.style.cssText = `width:8px;height:8px;border-radius:var(--radius-circle);background:${colHex};display:inline-block`;
    const lbl = el('span', null, `📁 ${dispName} (${cnt})`);
    if (lm.desc) pill.title = lm.desc;
    pill.append(dot, lbl);

    pill.onclick = () => {
      if (document.body.dataset.pview !== 'collection' && typeof applyMainTabView === 'function') {
        applyMainTabView('collection');
      }
      if ($('reviewItemsBox')) $('reviewItemsBox').style.display = 'none';
      if ($('favCharsViewBox')) $('favCharsViewBox').style.display = 'none';
      $('profColWrap').style.display = '';
      $('listFilter').value = ($('listFilter').value.toLowerCase() === lowKey) ? 'Все' : lowKey;
      syncListFilterActionButtons();
      render();
      renderMyListsFolderBlock();
    };

    const edB = el('button', 'fp-act', '✏');
    edB.type = 'button'; edB.title = 'Переименовать / цвет подборки';
    edB.setAttribute('aria-label', `Переименовать подборку ${dispName}`);
    edB.onclick = e => { e.stopPropagation(); listEdit(dispName); };
    const delB = el('button', 'fp-act del', '🗑');
    delB.type = 'button'; delB.title = 'Удалить подборку (тайтлы останутся)';
    delB.setAttribute('aria-label', `Удалить подборку ${dispName}`);
    delB.onclick = e => { e.stopPropagation(); deleteCollectionFolder(dispName); };
    pill.append(edB, delB);
    gridEl.append(pill);
    shortcuts.append(makeSideFolder(dispName, cnt, pill, colHex));
  });
  sideFolders.replaceChildren(shortcuts);
  filterSideFolders();
  sideFolders.scrollTop = previousScroll;
}

// ---- Подписи полей формы (без поля inputRecBy и inputMyNote)
const LBL = {inputCategory: 'Категория', inputStatus: 'Статус просмотра', inputTitle: 'Название (русское) *', inputTitleEn: 'Английское название', inputRomaji: 'Романдзи (латиница)', inputTitleOrig: 'Оригинальное название', inputAlt: 'Синонимы (через запятую)', inputPoster: 'Ссылка на постер (URL)', inputYear: 'Год выхода', inputRating: 'Моя личная оценка (1–10, необязательно)', inputCompletedAt: 'Дата просмотра / завершения', inputRewatchCount: 'Счётчик пересмотров (раз)', inputExtRating: 'Сторонний рейтинг (0–10)', inputExtSrcSelect: 'Источник рейтинга', inputExtSrc: 'Своя площадка (вручную)', inputAuthor: 'Автор / режиссёр', inputStudio: 'Студия', inputSource: 'Первоисточник', inputTags: 'Жанры и теги (через запятую)', inputLists: 'Подборки (через запятую)', inputEps: 'Серий или глав', inputWatchedEps: 'Просмотрено серий / прочитано глав', inputVols: 'Томов (для манги и ранобэ)', inputDur: 'Минут на серию или фильм', inputDescription: 'Синопсис / описание'};
Object.assign(LBL, {
  inputFormat: 'Формат', inputReleaseEnd: 'Окончание выпуска',
  inputCountries: 'Страны', inputCast: 'В главных ролях'
});
Object.entries(LBL).forEach(([id, t]) => {
  const e = $(id);
  if (!e) return;
  const w = el('div', 'fld'), label = el('label', null, t);
  if (['inputCategory', 'inputYear', 'inputExtRating', 'inputEps', 'inputVols', 'inputDur', 'inputDescription'].includes(id)) {
    w.classList.add('card-data-field');
  }
  label.htmlFor = id;
  e.replaceWith(w);
  w.append(label, e);
});

function syncExtSrcSelectFromValue(rawVal) {
  const sel = $('inputExtSrcSelect');
  const inp = $('inputExtSrc');
  if (!sel || !inp) return;
  const customWrap = inp.closest('.fld') || inp;
  const clean = String(rawVal != null ? rawVal : inp.value || '').trim();
  if (!clean) {
    sel.value = '';
    inp.value = '';
    customWrap.style.display = 'none';
    return;
  }
  const presetOpt = [...sel.options].find(o => o.value && o.value !== '__custom__' && o.value.toLowerCase() === clean.toLowerCase());
  if (presetOpt) {
    sel.value = presetOpt.value;
    inp.value = presetOpt.value;
    customWrap.style.display = 'none';
  } else {
    sel.value = '__custom__';
    inp.value = clean;
    customWrap.style.display = '';
  }
}

if ($('inputExtSrcSelect') && $('inputExtSrc')) {
  const extSel = $('inputExtSrcSelect');
  const extInp = $('inputExtSrc');
  const customWrap = extInp.closest('.fld') || extInp;
  customWrap.style.display = 'none';
  extSel.addEventListener('change', () => {
    const v = extSel.value;
    if (v === '__custom__') {
      const isPresetNow = [...extSel.options].some(o => o.value && o.value !== '__custom__' && o.value.toLowerCase() === extInp.value.trim().toLowerCase());
      if (isPresetNow) extInp.value = '';
      customWrap.style.display = '';
      setTimeout(() => extInp.focus(), 20);
    } else {
      extInp.value = v;
      customWrap.style.display = 'none';
    }
    pvDraw();
    draftSave();
  });
}

if ($('toggleOtherTitlesBtn')) {
  $('toggleOtherTitlesBtn').onclick = () => {
    const box = $('otherTitlesBox');
    if (!box) return;
    const isHidden = box.style.display === 'none';
    box.style.display = isHidden ? 'flex' : 'none';
    $('toggleOtherTitlesBtn').textContent = (isHidden ? '▾ ' : '▸ ') + 'Другие названия (Английское, Романдзи, Оригинальное, Синонимы)';
  };
}

let _addSysTagsSearch = '';
function getAddModalSystemTagGroups(cat) {
  const isVid = cat === 'Фильм' || cat === 'Сериал' || cat === 'Мультфильм';
  if (isVid && typeof TG !== 'undefined') {
    const mainIds = [28, 12, 16, 35, 80, 18, 14, 27, 9648, 10749, 878, 53];
    const extraIds = [99, 10751, 36, 10402, 10752, 37, 10759, 10765, 10768, 10762, 10764, 10766];
    return [
      ['Основные жанры', mainIds.map(k => TG[k]).filter(Boolean)],
      ['Тематика и форматы', extraIds.map(k => TG[k]).filter(Boolean)]
    ];
  }
  if (typeof aniOptions === 'function') {
    const out = [];
    const seen = new Set();
    aniOptions().forEach(([grpName, pairs]) => {
      const labels = [];
      pairs.forEach(([, lbl]) => {
        const clean = String(lbl || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim();
        const finalLbl = clean || lbl;
        const low = finalLbl.toLowerCase();
        if (finalLbl && !seen.has(low)) {
          seen.add(low);
          labels.push(finalLbl);
        }
      });
      if (labels.length) out.push([grpName, labels]);
    });
    return out;
  }
  return [['Основные жанры', ['Экшен', 'Приключения', 'Комедия', 'Драма', 'Фэнтези', 'Романтика', 'Детектив', 'Психология', 'Триллер', 'Ужасы', 'Научная фантастика', 'Повседневность', 'Спорт', 'Сверхъестественное', 'Меха', 'Музыка', 'Исэкай', 'Школа', 'Сёнэн', 'Сэйнэн', 'Сёдзё', 'Дзёсэй', 'Юри', 'Яой']]];
}

function renderAddSysTagsPicker() {
  const box = $('addSysTagsPicker');
  if (!box || box.style.display === 'none') return;
  const cat = $('inputCategory')?.value || 'Фильм';
  const curSet = new Set(parseTags($('inputTags')?.value || '').map(x => x.toLowerCase()));
  const groups = getAddModalSystemTagGroups(cat);
  const qLow = _addSysTagsSearch.trim().toLowerCase();

  box.replaceChildren();
  const sInp = el('input', 'add-sys-tags-search');
  sInp.type = 'text';
  sInp.placeholder = 'Поиск жанра или тега…';
  sInp.value = _addSysTagsSearch;
  sInp.oninput = () => {
    _addSysTagsSearch = sInp.value;
    const pos = sInp.selectionStart || sInp.value.length;
    renderAddSysTagsPicker();
    const again = box.querySelector('.add-sys-tags-search');
    if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (e) {} }
  };
  box.append(sInp);

  let anyShown = false;
  groups.forEach(([gTitle, labels]) => {
    const filtered = qLow ? labels.filter(l => l.toLowerCase().includes(qLow)) : labels;
    if (!filtered.length) return;
    anyShown = true;
    const gWrap = el('div');
    gWrap.append(el('div', 'add-sys-tags-grp-title', gTitle));
    const chipsWrap = el('div', 'add-sys-tags-chips');
    filtered.forEach(lbl => {
      const isOn = curSet.has(lbl.toLowerCase());
      const btn = el('button', 'add-sys-tag-chip' + (isOn ? ' on' : ''), (isOn ? '✓ ' : '+ ') + lbl);
      btn.type = 'button';
      btn.onclick = () => {
        const res = (typeof KirokuEngine !== 'undefined' && KirokuEngine.toggleTagInCommaList)
          ? KirokuEngine.toggleTagInCommaList($('inputTags').value, lbl)
          : (() => {
              const arr = parseTags($('inputTags').value);
              const idx = arr.findIndex(x => x.toLowerCase() === lbl.toLowerCase());
              if (idx >= 0) arr.splice(idx, 1); else arr.push(lbl);
              return { value: arr.join(', '), active: idx < 0 };
            })();
        $('inputTags').value = res.value;
        pvDraw();
        draftSave();
        renderAddSysTagsPicker();
      };
      chipsWrap.append(btn);
    });
    gWrap.append(chipsWrap);
    box.append(gWrap);
  });
  if (!anyShown) box.append(el('div', 'meta', 'Ничего не найдено по запросу.'));
}

if ($('addSysTagsBtn')) {
  $('addSysTagsBtn').onclick = () => {
    const box = $('addSysTagsPicker');
    if (!box) return;
    const willOpen = box.style.display === 'none';
    box.style.display = willOpen ? 'flex' : 'none';
    $('addSysTagsBtn').classList.toggle('on', willOpen);
    $('addSysTagsBtn').textContent = willOpen ? '✕ Скрыть' : '🏷 Выбрать';
    if (willOpen) {
      _addSysTagsSearch = '';
      renderAddSysTagsPicker();
    }
  };
}
$('inputTags')?.addEventListener('input', () => {
  if ($('addSysTagsPicker') && $('addSysTagsPicker').style.display !== 'none') renderAddSysTagsPicker();
});

const stars = el('div', 'stars');
const starPaint = () => [...stars.children].forEach((b, k) => {
  b.classList.toggle('on', k < +$('inputRating').value);
  b.setAttribute('aria-pressed', String(k + 1 === +$('inputRating').value));
});
for (let k = 1; k <= 10; k++) { const b = el('button', null, '★'); b.type = 'button'; b.title = 'Оценка ' + k; b.setAttribute('aria-label', b.title + ' из 10'); b.onclick = () => { $('inputRating').value = +$('inputRating').value === k ? '' : k; starPaint(); draftSave(); pvDraw(); }; stars.append(b); }
$('inputRating').parentElement.append(stars);
$('inputRating').addEventListener('input', starPaint);

// ИСПРАВЛЕНИЕ ОШИБКИ №3: Критерии можно включать и выключать без возврата старых при сохранении
let criteriaActiveInForm = false;
{
  const criteriaMount = $('criteriaAnchor') || $('inputRating')?.parentElement;
  if (criteriaMount && !$('criteriaBox')) {
    const cBox = el('div', 'criteria-box'); cBox.id = 'criteriaBox';
    const toggleBtn = el('button', 'btn btn-s', '🎛 Оценить по 4 критериям (Сюжет, Рисовка, Персонажи, Музыка)');
    toggleBtn.type = 'button'; toggleBtn.id = 'criteriaToggleBtn'; toggleBtn.style.width = '100%'; toggleBtn.style.fontSize = '12px';
    const cGrid = el('div', 'criteria-grid'); cGrid.id = 'criteriaSlidersGrid'; cGrid.style.display = 'none';
    [['critStory', '📖 Сюжет и сценарий'], ['critArt', '🎨 Рисовка / Визуал'], ['critChars', '👥 Персонажи и химия'], ['critMusic', '🎵 Музыка и атмосфера']].forEach(([cid, label]) => {
      const item = el('div', 'crit-item'), top = el('div'), valB = el('b', null, '8'); valB.id = cid + 'Val';
      top.append(el('span', null, label), valB);
      const rng = el('input'); rng.type = 'range'; rng.id = cid; rng.min = '1'; rng.max = '10'; rng.step = '1'; rng.value = '8';
      rng.oninput = () => {
        valB.textContent = rng.value;
        const avg = (num($('critStory').value) + num($('critArt').value) + num($('critChars').value) + num($('critMusic').value)) / 4;
        $('inputRating').value = avg.toFixed(1).replace(/\.0$/, '');
        starPaint(); pvDraw();
      };
      item.append(top, rng); cGrid.append(item);
    });
    toggleBtn.onclick = () => {
      setCriteriaMode(!criteriaActiveInForm);
      draftSave();
    };
    cBox.append(toggleBtn, cGrid); criteriaMount.append(cBox);
  }
}

const CATL = {'Аниме': ['Режиссёр / автор оригинала', 'Студия'], 'Манга': ['Автор / художник', 'Издатель'], 'Ранобэ': ['Автор', 'Издатель'], 'Фильм': ['Режиссёр', 'Студия / компания'], 'Сериал': ['Создатель / режиссёр', 'Студия / канал'], 'Мультфильм': ['Режиссёр', 'Студия']};
function syncInputStatusOptionsForCategory(c) {
  const sel = $('inputStatus'); if (!sel) return;
  const cur = sel.value;
  sel.replaceChildren(...STATS.map(s => new Option(getStatusLabelForCategory(s, c), s)));
  if (STATS.includes(cur)) sel.value = cur;
}
function syncWatchedEpsFieldInAddModal() {
  const wInp = $('inputWatchedEps');
  if (!wInp) return;
  const c = $('inputCategory')?.value || '';
  const st = $('inputStatus')?.value || '';
  const tot = Math.max(0, Math.floor(num($('inputEps')?.value)));
  const isMovie = c === 'Фильм';
  const isRead = isReadCategory(c);
  const fld = wInp.closest('.fld');
  if (fld) fld.style.display = isMovie && !wInp.value && !wInp.validity.badInput ? 'none' : '';
  if (st === 'Просмотрено/Прочитано' && tot > 0) {
    wInp.value = String(tot);
    wInp.disabled = true;
    wInp.title = isRead
      ? 'Для статуса «Прочитано» проставлены все главы'
      : 'Для статуса «Просмотрено» проставлены все серии';
  } else {
    wInp.disabled = false;
    wInp.title = '';
  }
}
const manualFormats = {
  'Аниме': ['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA', 'MUSIC'],
  'Фильм': ['MOVIE'], 'Сериал': ['TV', 'TV_SHORT', 'ONA'],
  'Манга': ['MANGA', 'ONE_SHOT'], 'Ранобэ': ['NOVEL']
};
for (const [value, label] of Object.entries(FORMAT_RU)) {
  $('inputFormat').add(new Option(label, value));
}
function catFields() {
  const c = $('inputCategory').value, l = CATL[c], a = $('inputAuthor').previousSibling, t = $('inputStudio').previousSibling;
  if (l && a && t) { a.textContent = l[0]; t.textContent = l[1]; }
  const isRead = isReadCategory(c);
  const setFldLbl = (id, text) => {
    const lbl = $(id)?.closest('.fld')?.querySelector('label');
    if (lbl) lbl.textContent = text;
  };
  setFldLbl('inputStatus', isRead ? 'Статус чтения' : 'Статус просмотра');
  setFldLbl('inputCompletedAt', isRead ? 'Дата прочтения / завершения' : 'Дата просмотра / завершения');
  setFldLbl('inputRewatchCount', isRead ? 'Счётчик перечитываний (раз)' : 'Счётчик пересмотров (раз)');
  const comic = c === 'Манга' && $('inputKind').value === 'Комикс';
  const format = $('inputFormat');
  for (const option of format.options) {
    option.hidden = option.disabled = !!option.value && !manualFormats[c]?.includes(option.value);
  }
  if (format.selectedOptions[0]?.disabled) format.value = '';
  const showVideo = c === 'Фильм' || c === 'Сериал' || $('inputCast').value || $('inputCountries').value;
  $('manualVideoFields').style.display = showVideo ? '' : 'none';
  setFldLbl('inputEps', comic ? 'Всего выпусков' : isRead ? 'Всего глав' : (c === 'Фильм' ? 'Частей / серий' : 'Всего серий'));
  setFldLbl('inputWatchedEps', comic ? 'Прочитано выпусков' : isRead ? 'Прочитано глав' : 'Просмотрено серий');
  const o = $('inputOngoing').parentElement; if (o) o.style.display = c === 'Фильм' ? 'none' : 'flex';
  syncInputStatusOptionsForCategory(c);
  syncWatchedEpsFieldInAddModal();
  if ($('addSysTagsPicker') && $('addSysTagsPicker').style.display !== 'none') renderAddSysTagsPicker();
}
$('inputCategory').addEventListener('change', catFields);
$('inputKind')?.addEventListener('change', catFields);
$('inputStatus')?.addEventListener('change', () => {
  const form = _addModalSessionState;
  const status = $('inputStatus').value;
  const progress = $('inputWatchedEps');
  // Меняя выбор в выпадающем списке, можно вернуться к прежнему прогрессу.
  if (status === 'Просмотрено/Прочитано') {
    form.progressBeforeCompletion = progress.value;
  } else if (form.progressBeforeCompletion != null) {
    progress.value = form.progressBeforeCompletion;
    delete form.progressBeforeCompletion;
  } else if (status === 'Пересматриваю' && form.initialFields?.status === 'Просмотрено/Прочитано' &&
             Number(progress.value) === form.initialFields.watchedEps) {
    progress.value = '0';
  }
  syncWatchedEpsFieldInAddModal();
});
$('inputEps')?.addEventListener('input', syncWatchedEpsFieldInAddModal);

// Сворачивание блока «Мои подборки» (экономит высоту в «Моей коллекции» на мобильных)
const MY_LISTS_COLLAPSE_KEY = 'kiroku_my_lists_collapsed';
function readMyListsCollapsedPref() {
  try {
    const saved = localStorage.getItem(MY_LISTS_COLLAPSE_KEY);
    if (saved === '1') return true;
    if (saved === '0') return false;
  } catch (e) {}
  return typeof window !== 'undefined' && window.innerWidth <= 768;
}
function syncMyListsCollapseUI(forceExpand = false) {
  const block = $('myListsBlock');
  const btn = $('myListsToggleBtn');
  if (!block || !btn) return;
  const collapsed = forceExpand ? false : readMyListsCollapsedPref();
  block.classList.toggle('is-collapsed', collapsed);
  btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  btn.title = collapsed ? 'Развернуть подборки' : 'Свернуть подборки';
}
if ($('myListsToggleBtn')) {
  $('myListsToggleBtn').addEventListener('click', () => {
    const block = $('myListsBlock');
    if (!block) return;
    const nextCollapsed = !block.classList.contains('is-collapsed');
    try { localStorage.setItem(MY_LISTS_COLLAPSE_KEY, nextCollapsed ? '1' : '0'); } catch (e) {}
    syncMyListsCollapseUI(false);
  });
  syncMyListsCollapseUI(false);
}

function pvDraw() {
  const b = $('pvCard'); b.replaceChildren();
  const stRaw = $('inputStatus').value, catVal = $('inputCategory').value;
  const pc = el('div', 'pvp'), im = el('img'), st = el('div', 'status', getStatusLabelForCategory(stRaw, catVal)), info = el('div');
  im.alt = ''; im.src = $('posterPreview').src || FALL; st.dataset.s = stRaw; pc.append(im, st);
  const myVal = ($('inputRating')?.value || '').trim();
  if (parseFloat(myVal.replace(',', '.')) > 0) pc.append(el('div', 'mine', '★ ' + myVal));
  const extRaw = ($('inputExtRating')?.value || '').trim();
  const extSrcVal = ($('inputExtSrc')?.value || '').trim();
  const extVal = extRaw ? ('★ ' + extRaw + (extSrcVal ? ' (' + extSrcVal + ')' : '')) : '';
  info.append(el('div', 'title', $('inputTitle').value || 'Название тайтла'), el('div', 'meta', [$('inputYear').value, catVal, extVal].filter(Boolean).join(' • ')), el('div', 'tg', $('inputTags').value));
  b.append(pc, info);
}
$('addModal').addEventListener('input', pvDraw); $('addModal').addEventListener('change', pvDraw); $('posterPreview').addEventListener('load', pvDraw);
function recheckEditorNumbers() {
  if (_addModalSessionState.invalidNumbers) validateAddFormNumbers();
}
$('addModal').addEventListener('input', recheckEditorNumbers);
stars.addEventListener('click', recheckEditorNumbers);

let _addModalSessionState = { initialFields: null };
function resetAddModalSessionState() {
  _addModalSessionState = { initialFields: null };
}

const editorNumberIds = {
  year: 'inputYear', rating: 'inputRating', extRating: 'inputExtRating',
  eps: 'inputEps', watchedEps: 'inputWatchedEps', vols: 'inputVols', dur: 'inputDur',
  rewatchCount: 'inputRewatchCount'
};

function showEditorNumberErrors(errors) {
  let first = null;
  for (const [key, id] of Object.entries(editorNumberIds)) {
    const input = $(id);
    if (input.getAttribute('aria-invalid') === 'true') {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
      $(id + 'Error')?.remove();
    }
    if (!errors[key]) continue;
    const hint = el('span', 'fld-hint warn', errors[key]);
    hint.id = id + 'Error';
    input.after(hint);
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', hint.id);
    first ||= input;
  }
  _addModalSessionState.invalidNumbers = !!first;
  return first;
}

function validateAddFormNumbers() {
  const raw = {};
  for (const [key, id] of Object.entries(editorNumberIds)) {
    const input = $(id);
    // У незаконченного числа браузер тоже возвращает пустую строку.
    if (_addModalSessionState.personalOnly && !personalEditKeys.includes(key)) continue;
    raw[key] = input.validity?.badInput ? NaN : input.value;
  }
  if (_addModalSessionState.personalOnly) raw.eps = _addModalSessionState.total;
  return showEditorNumberErrors(KirokuEngine.validateEditorNumbers(raw));
}

// В открытом редакторе значения дат и чисел могут отличаться от исходного
// формата. Сравниваем значения самой формы до и после редактирования.
const personalEditKeys = ['status', 'fav', 'rating', 'criteria', 'watchedEps', 'lists', 'completedAt', 'rewatchCount'];
function readReleaseEnd() {
  const value = $('inputReleaseEnd').value.trim();
  if (!value || /^\d{4}$/.test(value)) return { endYear: value, endDate: '' };
  const parts = value.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!parts && !iso) return null;
  const [day, month, year] = (parts ? parts.slice(1) : iso.slice(1).reverse()).map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return { endYear: String(year), endDate: value };
}
function readAddFormFields() {
  const category = $('inputCategory').value;
  const date = $('inputCompletedAt').value;
  let finalPoster = posterValue || ($('inputPoster')?.value || '').trim();
  if (finalPoster.startsWith('//')) finalPoster = 'https:' + finalPoster;
  const extNorm = KirokuEngine.normalizeExternalRatingInput($('inputExtRating').value, $('inputExtSrc').value);
  const fields = {
    title: $('inputTitle').value.trim(), category,
    subKind: category === 'Манга' ? $('inputKind').value : '',
    status: $('inputStatus').value,
    fav: $('inputFavHeart').checked,
    poster: finalPoster,
    year: $('inputYear').value,
    rating: $('inputRating').value,
    completedAt: KirokuEngine.parseCollectionDate(date),
    rewatchCount: +$('inputRewatchCount').value || 0,
    extRating: extNorm.rating,
    extSrc: extNorm.source,
    description: $('inputDescription').value.trim(),
    titleEn: $('inputTitleEn').value.trim(),
    romaji: $('inputRomaji') ? $('inputRomaji').value.trim() : '',
    titleOrig: $('inputTitleOrig').value.trim(),
    alt: $('inputAlt').value.trim(),
    author: $('inputAuthor').value.trim(),
    studio: $('inputStudio').value.trim(),
    source: $('inputSource').value.trim(),
    format: $('inputFormat').value,
    ...readReleaseEnd(),
    cast: $('inputCast').value.trim(),
    countries: $('inputCountries').value.trim(),
    ongoing: category !== 'Фильм' && $('inputOngoing').checked,
    tags: parseTags($('inputTags').value),
    lists: stripSystemManualFromLists(parseTags($('inputLists').value)),
    eps: +$('inputEps').value || 0,
    watchedEps: +$('inputWatchedEps').value || 0,
    vols: +$('inputVols').value || 0,
    dur: +$('inputDur').value || 0,
    criteria: readFormCriteria()
  };
  // Скрытые поля каталога не участвуют ни в сравнении, ни в сохранении.
  if (_addModalSessionState.personalOnly) {
    return { fields: Object.fromEntries(personalEditKeys.map(key => [key, fields[key]])) };
  }
  return { fields };
}

// Старая ручная запись может хранить текст в desc/en/orig и номера из
// предпросмотра. Приводим к полям формы на копии, до смены категории.
function editorItem(item) {
  return isManualItemEditable(item) ? KirokuEngine.makeManualTitle({ ...item }) : item;
}

function openAdd(item, personal = false) {
  item = editorItem(item);
  const personalOnly = Boolean(item && (personal || !isManualItemEditable(item)));
  $('formTitle').textContent = personalOnly ? 'Мои данные · ' + item.title : item ? 'Редактировать карточку' : 'Добавить тайтл';
  $('saveNextBtn').style.display = item ? 'none' : '';
  $('draftPosterHint').hidden = !!item;
  const i = item || {id: '', title: '', category: 'Фильм', status: 'В планах', fav: false, year: '', rating: '', extRating: '', extSrc: '', description: '', titleEn: '', romaji: '', titleOrig: '', alt: '', tags: [], lists: [], author: '', studio: '', source: '', ongoing: false, eps: '', vols: '', dur: '', myNote: '', rewatchCount: 0, completedAt: 0};
  _addModalSessionState = {
    initialFields: null, personalOnly, total: num(i.eps) || 0,
    manualSnapshot: item && !personalOnly ? KirokuEngine.snapshotItemFields(item) : null,
    volsCleared: i.volsCleared === true
  };
  showEditorNumberErrors({});
  $('editId').value = i.id;
  $('inputTitle').value = i.title;
  $('inputCategory').value = i.category;
  $('inputStatus').value = STATS.includes(i.status) ? i.status : 'Просмотрено/Прочитано';
  $('inputFavHeart').checked = !!i.fav;
  $('inputYear').value = i.year || '';
  $('inputRating').value = i.rating || '';
  $('inputCompletedAt').value = KirokuEngine.formatCollectionDateInput(i.completedAt);
  $('inputRewatchCount').value = num(i.rewatchCount) || '';
  $('inputExtRating').value = i.extRating || '';
  $('inputExtSrc').value = i.extSrc || '';
  syncExtSrcSelectFromValue(i.extSrc || '');
  $('inputDescription').value = i.description || '';
  $('inputTitleEn').value = i.titleEn || '';
  if ($('inputRomaji')) $('inputRomaji').value = i.romaji || '';
  $('inputTitleOrig').value = i.titleOrig || '';
  $('inputAlt').value = i.alt || '';
  $('inputTags').value = (i.tags || []).join(', ');
  $('inputLists').value = getUserListsForItem(i).join(', ');
  if ($('addSysTagsPicker')) $('addSysTagsPicker').style.display = 'none';
  if ($('addSysTagsBtn')) { $('addSysTagsBtn').classList.remove('on'); $('addSysTagsBtn').textContent = '🏷 Выбрать'; }
  $('inputAuthor').value = i.author || '';
  $('inputStudio').value = i.studio || '';
  $('inputSource').value = i.source || '';
  $('manualExtraFields').open = false;
  $('inputFormat').value = i.format || '';
  $('inputReleaseEnd').value = String(i.endDate || i.endYear || '');
  $('inputCast').value = String(i.cast || '');
  $('inputCountries').value = String(i.countries || '');
  $('inputOngoing').checked = !!i.ongoing;
  $('inputKind').value = getMangaSubKind(i) || 'Манга';
  $('inputEps').value = i.eps || '';
  if ($('inputWatchedEps')) $('inputWatchedEps').value = num(i.watchedEps) || '';
  $('inputVols').value = i.vols || '';
  $('inputDur').value = i.dur || '';
  if ($('otherTitlesBox') && $('toggleOtherTitlesBtn')) {
    const hasExtraNames = Boolean((i.titleEn || '').trim() || (i.romaji || '').trim() || (i.titleOrig || '').trim() || (i.alt || '').trim());
    $('otherTitlesBox').style.display = hasExtraNames ? 'flex' : 'none';
    $('toggleOtherTitlesBtn').textContent = (hasExtraNames ? '▾ ' : '▸ ') + 'Другие названия (Английское, Романдзи, Оригинальное, Синонимы)';
  }
  setAddFormManualMode(!personalOnly);

  fillFormCriteria(i.criteria, i.rating);
  setPoster(i.poster);
  afHint();
  starPaint();
  catFields();
  pvDraw();
  _addModalSessionState.initialFields = item ? readAddFormFields().fields : null;
  $('addModal').style.display = 'flex';
}

const DF = Object.keys(LBL).filter(k => k !== 'inputPoster' && k !== 'inputExtSrcSelect').concat('inputKind');
function draftClear() {
  if (!user || !isCurrentStorageSession()) return;
  try { localStorage.removeItem(getUidStorageKey('draft')); } catch (e) {}
}
const criteriaFields = [['critStory', 'story'], ['critArt', 'art'], ['critChars', 'chars'], ['critMusic', 'music']];

function setCriteriaMode(enabled) {
  criteriaActiveInForm = enabled;
  if ($('criteriaSlidersGrid')) $('criteriaSlidersGrid').style.display = enabled ? 'grid' : 'none';
  if ($('criteriaToggleBtn')) $('criteriaToggleBtn').textContent = enabled
    ? '✕ Убрать оценку по 4 критериям (оставить обычную)'
    : '🎛 Оценить по 4 критериям (Сюжет, Рисовка, Персонажи, Музыка)';
}

function readFormCriteria() {
  return criteriaActiveInForm
    ? Object.fromEntries(criteriaFields.map(([id, key]) => [key, num($(id).value)]))
    : null;
}

function fillFormCriteria(criteria, rating) {
  setCriteriaMode(Boolean(criteria));
  for (const [id, key] of criteriaFields) {
    const value = criteria?.[key] || Math.round(num(rating)) || 8;
    if ($(id)) $(id).value = value;
    if ($(id + 'Val')) $(id + 'Val').textContent = value;
  }
}

function draftSave() {
  if (!user || !loaded || !isCurrentStorageSession() || $('editId').value) return;
  const d = { inputFavHeart: $('inputFavHeart').checked, inputOngoing: $('inputOngoing').checked,
    criteria: readFormCriteria() };
  for (const k of DF) {
    const v = $(k)?.value;
    if (!v) continue;
    if (v.length < 3000) d[k] = v;
    else d._longFieldsSkipped = true;
  }
  if (posterValue) {
    if (/^\s*(?:data|blob):/i.test(posterValue) || posterValue.length >= 4000) d._posterSkipped = true;
    else d._posterValue = posterValue;
  }
  if (!d.inputTitle) return;
  try { localStorage.setItem(getUidStorageKey('draft'), JSON.stringify(d)); }
  catch (e) {
    if (!_addModalSessionState.draftFailed) toast('Не удалось сохранить черновик на устройстве.', true);
    _addModalSessionState.draftFailed = true;
  }
}
function draftRestore() {
  if (!user || !isCurrentStorageSession()) return;
  let d = null;
  try {
    const key = getUidStorageKey('draft');
    d = JSON.parse(localStorage.getItem(key) || 'null');
    if (!d) {
      // Не показываем общий черновик, если определить его владельца невозможно.
      const legacy = JSON.parse(localStorage.getItem('draft') || 'null');
      if (legacy?.userId === user.uid && legacy.inputTitle) {
        d = legacy;
        localStorage.setItem(key, JSON.stringify(d));
        localStorage.removeItem('draft');
      }
    }
  } catch (e) {}
  if (!d || !d.inputTitle) return;
  DF.forEach(k => { if (d[k] != null && $(k)) $(k).value = d[k]; });
  $('inputFavHeart').checked = d.inputFavHeart === true;
  $('inputOngoing').checked = d.inputOngoing === true;
  const validCriteria = d.criteria && criteriaFields.every(([, key]) => {
    const value = d.criteria[key];
    return Number.isInteger(value) && value >= 1 && value <= 10;
  });
  fillFormCriteria(validCriteria ? d.criteria : null, d.inputRating);
  syncExtSrcSelectFromValue($('inputExtSrc')?.value || '');
  const link = d._posterValue || d.inputPoster;
  if (typeof link === 'string' && !/^\s*(?:data|blob):/i.test(link)) setPoster(link);
  else if (link) d._posterSkipped = true;
  afHint(); starPaint(); catFields(); pvDraw();
  let message = 'Черновик восстановлен.';
  if (d.criteria && !validCriteria) message += ' Проверь оценку. Не удалось прочитать все четыре критерия.';
  if (d._posterSkipped) message += ' Выберите постер заново.';
  if (d._longFieldsSkipped) message += ' Поля от 3000 символов не сохранились.';
  const form = _addModalSessionState, session = _cloudSessionToken;
  toast(message, false, {label: 'Очистить', fn: () => {
    if (form !== _addModalSessionState || session !== _cloudSessionToken || !isCurrentStorageSession()) return;
    draftClear();
    openAdd(null);
  }});
}
$('addModal').addEventListener('input', draftSave);
$('addModal').addEventListener('change', draftSave);
$('closeAddBtn').addEventListener('click', () => { if (!$('editId').value) draftClear(); });
$('openModalBtn').onclick = () => { openAdd(null); draftRestore(); };

function setAddFormManualMode(enabled) {
  $('addModal').classList.toggle('personal-only', !enabled);
}

['dragover', 'drop'].forEach(ev => $('posterPreview').addEventListener(ev, e => {
  e.preventDefault(); if (ev !== 'drop') return;
  const f = e.dataTransfer && e.dataTransfer.files[0];
  if (!f || !f.type.startsWith('image/')) return toast('Перетащи сюда картинку (jpg, png, webp)', true);
  readEditorPoster(f);
}));

let saving = false, again = false;
$('saveNextBtn').onclick = () => { again = true; $('saveItemBtn').click(); };
$('saveItemBtn').onclick = async () => {
  if (saving) return;
  saving = true;
  const form = _addModalSessionState;
  const session = _cloudSessionToken;
  const current = () => form === _addModalSessionState && session === _cloudSessionToken &&
    loaded && user && isCurrentStorageSession() && !isAccountDeletionInProgress();
  try {
    if (!current()) return;
    while (form.posterRead) {
      if (await form.posterRead === false || !current()) return;
    }
    const invalid = validateAddFormNumbers();
    if (invalid) {
      invalid.focus();
      invalid.scrollIntoView({ block: 'center' });
      return;
    }
    if (!form.personalOnly && !readReleaseEnd() && $('inputReleaseEnd').value !== form.manualSnapshot?.endDate) {
      $('manualExtraFields').open = true;
      $('inputReleaseEnd').focus();
      return toast('Укажи год окончания выпуска или дату в формате ДД.ММ.ГГГГ.', true);
    }
    const { fields } = readAddFormFields();
    const { title } = fields;
    const editId = $('editId').value;
    if (!form.personalOnly && !title) return toast('Название обязательно!');
    if (!editId) {
      KirokuEngine.makeManualTitle(fields);
      const dupHit = findDuplicateMatch(fields, items);
      if (dupHit && !(await uiConfirm(`Тайтл «${dupHit.title}» (${dupHit.year || '—'}, ${dupHit.status}) уже есть в твоей коллекции.\nВсё равно добавить дубликат?`, 'Всё равно добавить'))) return;
    }

    if (!current()) return;
    const oldRec = editId ? editorItem(items.find(x => String(x.id) === String(editId))) : null;
    if (editId && !oldRec) {
      toast('Запись уже удалена на другом устройстве. Правки остались в открытой форме.', true);
      return;
    }
    if (oldRec && !form.personalOnly && !isManualItemEditable(oldRec)) {
      if (form.manualSnapshot && KirokuEngine.changedItemFields(fields, form.initialFields).length) {
        const draft = { ...form.manualSnapshot, ...fields, isManual: true, cardSource: 'Вручную' };
        try {
          saveSyncReviews(user.uid, [{ reason: 'manual', item: draft }]);
        } catch (e) { return; } // Не закрываем форму, если нет места для копии.
        closeAll();
        setSync();
        refresh();
        return toast('Карточку уже привязали. Твои правки доступны в «Сравнить версии».');
      }
      return toast('Карточка уже привязана к каталогу. Открой её заново.', true);
    }
    const nowActionTs = Date.now();
    const edited = oldRec && form.initialFields
      ? KirokuEngine.mergeItemVersions(form.initialFields, { ...fields, updatedAt: nowActionTs }, oldRec).item
      : fields;
    if (!form.personalOnly && edited.eps > 0 && Number(edited.watchedEps) > Number(edited.eps)) {
      showEditorNumberErrors({ eps: 'Прогресс изменился на другом устройстве (' + edited.watchedEps +
        '). Укажи большее количество или оставь поле пустым.' })?.focus();
      return;
    }
    const it = {
      ...edited,
      id: oldRec?.id ?? newId(),
      addedAt: oldRec ? oldRec.addedAt || 0 : nowActionTs,
      updatedAt: nowActionTs,
      lastActionAt: nowActionTs,
      kind: 'title',
      needsReview: false,
      recBy: oldRec?.recBy || '',
      aniId: oldRec?.aniId || 0,
      mal: oldRec?.mal || 0,
      tmdb: oldRec?.tmdb || '',
      format: edited.format || '',
      isAdult: Boolean(oldRec?.isAdult),
      cardSource: !oldRec || isManualItemEditable(oldRec) ? 'Вручную' : KirokuEngine.cardSourceLabel(oldRec),
      isManual: !oldRec || isManualItemEditable(oldRec)
    };
    const initial = form.initialFields;
    if (oldRec && initial?.completedAt === fields.completedAt) {
      // Поле даты показывает только день. При правке других полей сохраняем точное время.
      it.completedAt = oldRec.completedAt || 0;
    } else {
      delete it.lastCompletedAt;
    }
    // В облаке нулевые значения не хранятся. Отличаем явную очистку от неизвестного числа томов.
    if (it.vols) delete it.volsCleared;
    else if (initial?.vols || oldRec?.volsCleared) it.volsCleared = true;
    if (!it.isManual || !oldRec || it.status !== oldRec.status || fields.watchedEps !== initial?.watchedEps) {
      KirokuEngine.applyCollectionStatus(it, it.status, {
        previousStatus: oldRec?.status || 'В планах',
        nowMs: nowActionTs,
        dateUnknown: Boolean(initial?.completedAt && !fields.completedAt),
        progressEdited: fields.watchedEps !== initial?.watchedEps,
        repeatsEdited: fields.rewatchCount !== initial?.rewatchCount
      });
    }

    const old = oldRec || items.find(x => String(x.id) === String(it.id));
    if (old && !it.isManual) {
      ['myNote', '_noteVariants', '_syncBase', 'confirmedLinks', 'videoKey', 'skipAutoMatch', 'posterFallbacks', 'banner', 'cast', 'endYear', 'endDate', 'releaseStatus', 'upcoming', 'isAnimatedSeries', 'pin', 'seasons', 'seasonsMeta', 'format', 'aniId', 'mal', 'shikiId', 'kitsuId', 'mdId', 'tmdb', 'imdbId', 'trailerId', 'badgeCharImg', 'badgeCharName', '_docId', 'importBatchId', 'importSource', 'isAdult', 'isTmdbAnime', 'origLang', 'originCountry', 'tmdbGenreIds'].forEach(k => {
        if (old[k] && !it[k]) it[k] = old[k];
      });
    } else if (!old && user && user.uid) {
      it._docId = user.uid + '_' + it.id;
    }

    if (it.isManual) KirokuEngine.makeManualTitle(it);
    const k = items.findIndex(x => String(x.id) === String(it.id));
    if (k > -1) items[k] = it; else items.push(it);
    if (editId) {
      refresh();
      const onPage = $('titlePageView')?.style.display === 'block';
      closeAll();
      if (onPage) openFullTitlePage(it, true, { restoreUi: captureCurrentUiStateSnapshot() });
    } else {
      refresh();
      closeAll(again ? true : false);
    }
    cloudSave(it); flushLocalItemsNow(false); profCloud(true);
    if (!editId) draftClear();
    if (again && !editId) { toast('Добавлено: ' + it.title); openAdd(null); }
  } finally { saving = false; again = false; }
};

// В старых записях время добавления можно извлечь из локального номера.
const born = i => { const v = Number(i.id); return v > 1e14 ? v / 1000 : v > 1e11 && v < 1e13 ? v : 0; };
const toList = () => {
  if (document.body.dataset.pview !== 'collection' && typeof applyMainTabView === 'function') {
    applyMainTabView('collection');
  }
  $('profColWrap').style.display = '';
  $('searchInput').scrollIntoView({behavior: 'smooth'});
};

function pluralRu(n, one, two, five) {
  const abs = Math.abs(n) % 100, n1 = abs % 10;
  if (abs > 10 && abs < 20) return five;
  if (n1 > 1 && n1 < 5) return two;
  return n1 === 1 ? one : five;
}

function renderCollapsibleAltTitlesUI(titleEl, panelEl, item, mediaMeta = null, opts = {}) {
  if (!titleEl) return [];
  const mainTitle = String(item?.title || '').trim();
  const entries = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.extractCleanAlternativeTitles === 'function')
    ? KirokuEngine.extractCleanAlternativeTitles(item, mediaMeta)
    : [];
  const preserveExpanded = Boolean(opts && opts.preserveExpanded);
  const wasExpanded = Boolean(preserveExpanded && panelEl && panelEl.classList.contains('open') && !panelEl.hidden);

  if (panelEl) {
    panelEl.classList.add('alt-names-panel');
    panelEl.replaceChildren();
  }

  const wrap = el('span', 'title-alt-wrap');
  const textSpan = el('span', 'title-alt-text', mainTitle);
  wrap.append(textSpan);

  const actions = el('span', 'title-alt-actions');
  if (mainTitle) {
    const mainCopyBtn = el('button', 'title-main-copy-btn', '📋');
    mainCopyBtn.type = 'button';
    mainCopyBtn.setAttribute('aria-label', 'Скопировать название');
    mainCopyBtn.title = 'Скопировать название';
    mainCopyBtn.onclick = async e => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(mainTitle);
        toast(`Скопировано: ${mainTitle}`);
      } catch (err) {
        try {
          const range = document.createRange();
          range.selectNodeContents(textSpan);
          const sel = window.getSelection();
          if (sel) { sel.removeAllRanges(); sel.addRange(range); }
          document.execCommand('copy');
          toast(`Скопировано: ${mainTitle}`);
        } catch (err2) {
          toast(mainTitle);
        }
      }
    };
    actions.append(mainCopyBtn);
  }

  if (!entries.length || !panelEl) {
    if (actions.childNodes.length) wrap.append(actions);
    titleEl.replaceChildren(wrap);
    titleEl.classList.remove('has-alt-titles');
    if (panelEl) {
      panelEl.classList.remove('open');
      panelEl.hidden = true;
    }
    return entries;
  }

  if (!panelEl.id) {
    panelEl.id = 'altNamesPanel_' + Math.random().toString(36).slice(2, 9);
  }

  const toggleBtn = el('button', 'title-alt-toggle-btn');
  toggleBtn.type = 'button';
  toggleBtn.setAttribute('aria-expanded', wasExpanded ? 'true' : 'false');
  toggleBtn.setAttribute('aria-controls', panelEl.id);
  toggleBtn.setAttribute('aria-label', wasExpanded ? 'Скрыть альтернативные названия' : 'Показать альтернативные названия');
  toggleBtn.title = wasExpanded ? 'Скрыть альтернативные названия' : 'Показать альтернативные названия';
  const caretSpan = el('span', 'title-alt-caret', '▾');
  caretSpan.setAttribute('aria-hidden', 'true');
  toggleBtn.append(caretSpan);

  toggleBtn.onclick = e => {
    e.stopPropagation();
    const nextOpen = !panelEl.classList.contains('open');
    panelEl.classList.toggle('open', nextOpen);
    panelEl.hidden = !nextOpen;
    toggleBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    const lbl = nextOpen ? 'Скрыть альтернативные названия' : 'Показать альтернативные названия';
    toggleBtn.setAttribute('aria-label', lbl);
    toggleBtn.title = lbl;
  };

  actions.append(toggleBtn);
  wrap.append(actions);
  titleEl.replaceChildren(wrap);
  titleEl.classList.add('has-alt-titles');

  entries.forEach(entry => {
    const row = el('div', 'alt-name-row');
    row.dataset.altKey = entry.key;
    const lbl = el('span', 'alt-name-lbl', entry.label);
    const val = el('span', 'alt-name-val', entry.value);
    const copyBtn = el('button', 'alt-name-copy', '📋');
    copyBtn.type = 'button';
    copyBtn.setAttribute('aria-label', `Скопировать ${entry.label.toLowerCase()} название`);
    copyBtn.title = 'Скопировать название';
    copyBtn.onclick = async e => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(entry.value);
        toast(`Скопировано: ${entry.value}`);
      } catch (err) {
        try {
          const range = document.createRange();
          range.selectNodeContents(val);
          const sel = window.getSelection();
          if (sel) { sel.removeAllRanges(); sel.addRange(range); }
          document.execCommand('copy');
          toast(`Скопировано: ${entry.value}`);
        } catch (err2) {
          toast(entry.value);
        }
      }
    };
    row.append(lbl, val, copyBtn);
    panelEl.append(row);
  });

  panelEl.classList.toggle('open', wasExpanded);
  panelEl.hidden = !wasExpanded;
  return entries;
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
    if (!choice || user?.uid !== targetUid) return;
    await performAccountLogoutCleanup({ wipeLocal: Boolean(choice.wipeLocal), targetUid });
  } finally {
    _logoutFlowInFlight = false;
  }
};

function showLogoutPreFlightDialog(plan, pendingCounts) {
  return new Promise(resolve => {
    if (dlgDone) dlgDone(null);
    const m = $('dlgModal');
    const okBtn = $('dlgOk');
    const cancelBtn = $('dlgCancel');
    let settled = false;
    const done = val => {
      if (dlgDone !== done || settled) return;
      settled = true;
      dlgDone = null;
      if (okBtn) okBtn.disabled = false;
      if (cancelBtn) cancelBtn.disabled = false;
      hideModalElement(m);
      resolve(val);
    };
    dlgDone = done;

    const titleEl = $('dlgTitle');
    const textEl = $('dlgText');
    const bodyEl = $('dlgBody');
    bodyEl.replaceChildren();

    if (okBtn) { okBtn.style.display = ''; okBtn.disabled = false; }
    if (cancelBtn) { cancelBtn.style.display = ''; cancelBtn.disabled = false; cancelBtn.textContent = 'Отмена'; }

    const wipeWrap = el('label', null);
    wipeWrap.style.cssText = 'display:flex;flex-wrap:nowrap;gap:10px;align-items:flex-start;cursor:pointer;font-size:13px;line-height:1.4;user-select:none';
    const wipeChk = document.createElement('input');
    wipeChk.type = 'checkbox';
    wipeChk.id = 'logoutWipeLocalChk';
    wipeChk.style.cssText = 'margin:2px 0 0;flex-shrink:0;width:16px;height:16px';
    const wipeText = el('span', null, plan.mode === 'local_confirm'
      ? 'Стереть коллекцию, профиль, черновик и снимки в этом браузере. Другие вкладки с этой коллекцией закроют её.'
      : 'Стереть копии этого профиля, черновик и снимки в браузере. Коллекция в облаке останется.');
    wipeText.style.cssText = 'flex:1;min-width:0';
    wipeWrap.append(wipeChk, wipeText);

    const statusBox = el('div', 'meta');
    statusBox.id = 'logoutSyncStatus';
    statusBox.style.cssText = 'display:none;font-size:12.5px;line-height:1.45;padding:8px 10px;border-radius:var(--radius-sm);background:rgba(255,255,255,.04);border:1px solid var(--bd)';

    const extraRow = el('div', 'row');
    extraRow.style.cssText = 'gap:8px;flex-wrap:wrap';

    let backupBtn = null;
    if (plan.canDownloadBackup && typeof window.exportData === 'function') {
      backupBtn = el('button', 'btn btn-s', '💾 Скачать бэкап (JSON)');
      backupBtn.type = 'button';
      backupBtn.onclick = () => {
        try {
          window.exportData();
          statusBox.style.display = 'block';
          statusBox.style.color = 'var(--ok, #4ade80)';
          statusBox.textContent = 'Проверь, что файл JSON появился в загрузках, прежде чем стирать данные.';
        } catch (e) {}
      };
      extraRow.append(backupBtn);
    }

    let skipFlushBtn = null;
    let confirmUnsafeWipe = false;

    if (plan.mode === 'cloud_pending') {
      const breakdown = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatPendingQueueBreakdownRu === 'function')
        ? KirokuEngine.formatPendingQueueBreakdownRu(pendingCounts)
        : `несинхронизированные изменения (${pendingCounts.total})`;
      titleEl.textContent = 'Несинхронизированные изменения';
      textEl.textContent = `В очереди перед выходом: ${breakdown}.\nЛучше отправить их в облако до выхода, чтобы они сразу появились на других устройствах.`;

      skipFlushBtn = el('button', 'btn btn-s', 'Выйти без отправки');
      skipFlushBtn.type = 'button';
      skipFlushBtn.onclick = () => {
        if (wipeChk.checked && !confirmUnsafeWipe) {
          confirmUnsafeWipe = true;
          skipFlushBtn.className = 'btn btn-d';
          skipFlushBtn.textContent = '⚠ Точно стереть неотправленное?';
          statusBox.style.display = 'block';
          statusBox.style.color = 'var(--red, #f87171)';
          statusBox.textContent = 'Несинхронизированные правки ещё не в облаке — при очистке устройства они будут потеряны! Нажми ещё раз для подтверждения или сними галочку.';
          return;
        }
        done({ wipeLocal: wipeChk.checked, skippedFlush: true });
      };
      extraRow.append(skipFlushBtn);

      wipeChk.onchange = () => {
        confirmUnsafeWipe = false;
        if (skipFlushBtn) {
          skipFlushBtn.className = 'btn btn-s';
          skipFlushBtn.textContent = 'Выйти без отправки';
        }
        if (wipeChk.checked) {
          statusBox.style.display = 'block';
          statusBox.style.color = 'var(--sub)';
          statusBox.textContent = 'Локальные данные будут удалены с этого устройства только после успешной отправки очереди.';
        } else if (statusBox.textContent.includes('Локальные данные будут удалены')) {
          statusBox.style.display = 'none';
        }
      };

      okBtn.textContent = 'Отправить в облако и выйти';
      okBtn.className = 'btn';
      okBtn.onclick = async () => {
        okBtn.disabled = true;
        cancelBtn.disabled = true;
        if (skipFlushBtn) skipFlushBtn.disabled = true;
        if (backupBtn) backupBtn.disabled = true;
        statusBox.style.display = 'block';
        statusBox.style.color = 'var(--sub)';
        statusBox.textContent = '⏳ Отправка изменений в облако...';
        let flushedOk = false;
        try {
          flushedOk = await triggerOneClickPendingFlush();
        } catch (e) {
          flushedOk = false;
        }
        if (settled || dlgDone !== done) return;
        const leftNow = getUnsyncedPendingCounts();
        if (flushedOk && leftNow.total === 0) {
          done({ wipeLocal: wipeChk.checked, flushed: true });
          return;
        }
        okBtn.disabled = false;
        cancelBtn.disabled = false;
        if (skipFlushBtn) skipFlushBtn.disabled = false;
        if (backupBtn) backupBtn.disabled = false;
        okBtn.textContent = '🔄 Повторить отправку';
        statusBox.style.color = 'var(--red, #f87171)';
        statusBox.textContent = navigator.onLine
          ? 'Не удалось отправить все изменения в облако. Повтори попытку, скачай бэкап (JSON) или нажми «Выйти без отправки» (кэш останется в браузере).'
          : 'Нет подключения к сети. Подключи интернет, скачай бэкап (JSON) или нажми «Выйти без отправки» (кэш останется в браузере).';
      };
    } else if (plan.mode === 'local_confirm') {
      titleEl.textContent = 'Выход из локального режима';
      textEl.textContent = 'Коллекция хранится только в памяти этого браузера. Ты можешь выйти к экрану входа с сохранением записей или стереть локальные данные на общем устройстве.';
      const syncBtnLook = () => {
        okBtn.textContent = wipeChk.checked ? 'Выйти и стереть данные' : 'Выйти к экрану входа';
        okBtn.className = wipeChk.checked ? 'btn btn-d' : 'btn';
      };
      wipeChk.onchange = syncBtnLook;
      syncBtnLook();
      okBtn.onclick = () => done({ wipeLocal: wipeChk.checked });
    } else {
      titleEl.textContent = 'Выход из аккаунта';
      const offline = !navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK;
      textEl.textContent = (offline
        ? 'Сейчас нет связи с облаком. Перед очисткой скачай JSON. Для завершения выхода открой сайт при доступной сети.'
        : 'В очереди на этом устройстве нет неотправленных изменений.') +
        '\nНа общем устройстве отметь очистку данных в браузере.';
      const syncBtnLook = () => {
        okBtn.textContent = wipeChk.checked ? 'Выйти и стереть копии' : 'Выйти';
        okBtn.className = wipeChk.checked ? 'btn btn-d' : 'btn';
      };
      wipeChk.onchange = syncBtnLook;
      syncBtnLook();
      okBtn.onclick = () => done({ wipeLocal: wipeChk.checked });
    }

    bodyEl.append(wipeWrap);
    if (extraRow.children.length) bodyEl.append(extraRow);
    bodyEl.append(statusBox);
    cancelBtn.onclick = () => done(null);
    m.style.display = 'flex';
  });
}
