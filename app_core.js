// === ЧАСТЬ 1: Ядро, облако Firebase, авторизация, темы, профиль и карточки коллекции (app_core.js) ===
// Публичный резервный ключ TMDB (используется на зеркалах без VPN и при отсутствии серверного прокси или личного ключа)
const DEFAULT_TMDB_KEY = "ff768a3ef9a051ab90138e3a560e43e8";

// Защита от XSS (экранирование пользовательских строк при вставке)
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

// ИСПРАВЛЕНИЕ БАГА №1: Функция хэширования sha256Hex для отпечатков импортируемых файлов (с фоллбэком для file://)
async function sha256Hex(str) {
  const s = String(str ?? '');
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    }
  } catch (e) {}
  let h1 = 0xdeadbeef ^ s.length, h2 = 0x41c6ce57 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0') + '_' + s.length;
}
const _jikanPosterCache = new Map();
function isValidPosterUrl(u) {
  if (!u || typeof u !== 'string') return false;
  const s = u.trim();
  if (!s) return false;
  if (/missing_original|missing_preview|missing_x|stub|no-image/i.test(s)) return false;
  return true;
}

function cleanYoutubeId(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const urlMatch = s.match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/))([A-Za-z0-9_-]{6,20})/);
  if (urlMatch) return urlMatch[1];
  const idMatch = s.match(/^([A-Za-z0-9_-]{6,20})$/);
  return idMatch ? idMatch[1] : '';
}

function getPosterFallbackCandidates(rawPosterUrl, itemRef) {
  const list = [];
  const push = u => {
    if (!isValidPosterUrl(u)) return;
    const s = String(u).trim();
    if (!list.includes(s)) list.push(s);
  };
  push(rawPosterUrl);
  if (itemRef && typeof itemRef === 'object') {
    push(itemRef.poster);
    if (Array.isArray(itemRef.posterFallbacks)) {
      itemRef.posterFallbacks.forEach(push);
    }
  }
  return list.slice(0, 6);
}

const _tmdbPosterCache = new Map();
let _posterReqSeq = 0;

async function _fetchJikanPoster(malId, category) {
  const idNum = Number(malId);
  if (!idNum || idNum <= 0) return '';
  const ep = category === 'Аниме' ? 'anime' : 'manga';
  const cacheKey = ep + '_' + idNum;
  if (_jikanPosterCache.has(cacheKey)) return _jikanPosterCache.get(cacheKey);
  const p = (async () => {
    try {
      const j = await _jikanJson(`https://api.jikan.moe/v4/${ep}/${idNum}`, 6000);
      const u = j?.data?.images?.jpg?.large_image_url || j?.data?.images?.jpg?.image_url || j?.data?.images?.webp?.large_image_url || '';
      const valid = isValidPosterUrl(u) ? u : '';
      if (!valid) _jikanPosterCache.delete(cacheKey);
      return valid;
    } catch (e) {
      _jikanPosterCache.delete(cacheKey);
      return '';
    }
  })();
  _jikanPosterCache.set(cacheKey, p);
  return p;
}

async function _fetchTmdbFreshPoster(tmdbId) {
  const rawId = String(tmdbId || '').trim();
  if (!/^(movie|tv)\/\d+$/i.test(rawId)) return '';
  if (typeof fetchTmdbJson !== 'function' || typeof getActiveTmdbKey !== 'function') return '';
  if (_tmdbPosterCache.has(rawId)) return _tmdbPosterCache.get(rawId);
  const p = (async () => {
    try {
      const k = getActiveTmdbKey();
      const d = await fetchTmdbJson(`https://api.themoviedb.org/3/${rawId}?api_key=${encodeURIComponent(k)}&language=ru-RU`, 5500);
      const u = d?.poster_path ? ('https://image.tmdb.org/t/p/w342' + d.poster_path) : '';
      const valid = isValidPosterUrl(u) ? u : '';
      if (!valid) _tmdbPosterCache.delete(rawId);
      return valid;
    } catch (e) {
      _tmdbPosterCache.delete(rawId);
      return '';
    }
  })();
  _tmdbPosterCache.set(rawId, p);
  return p;
}

// Предпочитаемое зеркало картинок TMDB в текущей сессии (автоматически выбирается при недоступности wsrv.nl/image.tmdb.org)
let _preferredTmdbImgHost = (() => {
  try {
    const saved = String(sessionStorage.getItem('kiroku_tmdb_img_host_v1') || '').trim().toLowerCase();
    const allowed = (typeof KirokuEngine !== 'undefined' && Array.isArray(KirokuEngine.TMDB_IMAGE_MIRROR_HOSTS))
      ? KirokuEngine.TMDB_IMAGE_MIRROR_HOSTS
      : ['imagetmdb.com', 'imagetmdb.cub.red', 'nl.imagetmdb.com', 'imagetmdb.cub.black', 'imagetmdb.cubnotrip.top'];
    return allowed.includes(saved) ? saved : '';
  } catch (e) {
    return '';
  }
})();
let _wsrvTmdbFailCount = 0;
const _hostCircuitBreaker = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.createHostCircuitBreaker === 'function')
  ? KirokuEngine.createHostCircuitBreaker({ failureThreshold: 3, baseCooldownMs: 90 * 1000, maxCooldownMs: 5 * 60 * 1000 })
  : { canTry: () => true, recordFailure: () => ({ blocked: false }), recordSuccess: () => {}, getState: () => ({ blocked: false }) };
window._hostCircuitBreaker = _hostCircuitBreaker;

function _rememberWorkingTmdbImgHost(loadedSrc) {
  try {
    const u = new URL(loadedSrc);
    const host = String(u.hostname || '').toLowerCase();
    const allowed = (typeof KirokuEngine !== 'undefined' && Array.isArray(KirokuEngine.TMDB_IMAGE_MIRROR_HOSTS))
      ? KirokuEngine.TMDB_IMAGE_MIRROR_HOSTS
      : ['imagetmdb.com', 'imagetmdb.cub.red', 'nl.imagetmdb.com', 'imagetmdb.cub.black', 'imagetmdb.cubnotrip.top'];
    if (allowed.includes(host) && (_wsrvTmdbFailCount >= 2 || _preferredTmdbImgHost)) {
      _preferredTmdbImgHost = host;
      try { sessionStorage.setItem('kiroku_tmdb_img_host_v1', host); } catch (e) {}
    }
  } catch (e) {}
}

function _getTmdbMirrorChain(rawUrl) {
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.buildTmdbPosterMirrorUrls === 'function') {
    return KirokuEngine.buildTmdbPosterMirrorUrls(rawUrl, _preferredTmdbImgHost);
  }
  const m = String(rawUrl || '').match(/^https?:\/\/image\.tmdb\.org(\/t\/p\/[^\s]+)$/i);
  if (!m) return [];
  const p = m[1];
  const canonical = 'https://image.tmdb.org' + p;
  const list = [];
  const push = x => { if (x && !list.includes(x)) list.push(x); };
  if (_preferredTmdbImgHost) push(`https://${_preferredTmdbImgHost}${p}`);
  push('https://wsrv.nl/?url=' + encodeURIComponent(canonical));
  push('https://imagetmdb.com' + p);
  push('https://imagetmdb.cub.red' + p);
  push('https://nl.imagetmdb.com' + p);
  push('https://i0.wp.com/image.tmdb.org' + p);
  push(canonical);
  return list;
}

// Проксирование постеров Shikimori, TMDB и MangaDex через wsrv.nl и зеркала TMDB для стабильной загрузки в РФ без VPN
function safePosterUrl(u) {
  if (!isValidPosterUrl(u)) return FALL;
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.buildProxyFallbackPosterUrl === 'function') {
    const built = KirokuEngine.buildProxyFallbackPosterUrl(u, {
      preferredTmdbHost: _preferredTmdbImgHost,
      wsrvBlocked: !_hostCircuitBreaker.canTry('wsrv.nl')
    });
    return built || FALL;
  }
  let s = u.trim();
  if (s.startsWith('data:image/')) return s;
  if (s.startsWith('//')) s = 'https:' + s;
  if (!/^https?:\/\//i.test(s)) return FALL;
  return s;
}

function _armPosterStallWatchdog(imgEl, reqTok, raw, itemRef, timeoutMs = 7500) {
  if (!imgEl) return;
  if (imgEl._posterStallTimer) {
    clearTimeout(imgEl._posterStallTimer);
    imgEl._posterStallTimer = 0;
  }
  const src = String(imgEl.src || '');
  if (!src || src === FALL || src.startsWith('data:')) return;
  imgEl._posterStallTimer = setTimeout(() => {
    imgEl._posterStallTimer = 0;
    if ((imgEl.dataset.posterReqTok || '') !== reqTok || imgEl.dataset.posterFailed === '1') return;
    if (!imgEl.isConnected || (imgEl.complete && imgEl.naturalWidth > 0)) return;
    const isVisibleOrEager = imgEl.loading !== 'lazy' || (() => {
      try {
        const r = imgEl.getBoundingClientRect();
        return r.width > 0 && r.top < (window.innerHeight || 900) + 600;
      } catch (e) { return false; }
    })();
    if (isVisibleOrEager) {
      handlePosterImgError(imgEl, raw, itemRef);
    }
  }, timeoutMs);
}

function _finalizePosterFailure(imgEl) {
  if (!imgEl) return;
  if (imgEl._posterStallTimer) {
    clearTimeout(imgEl._posterStallTimer);
    imgEl._posterStallTimer = 0;
  }
  imgEl.dataset.posterFailed = '1';
  imgEl.onerror = null;
  imgEl.src = FALL;
  imgEl.classList.add('ld');
  if (typeof imgEl._onPosterFinalFail === 'function') {
    try { imgEl._onPosterFinalFail(); } catch (e) {}
  }
}

// Многоступенчатый индивидуальный фоллбэк постера для каждого <img>:
// Для TMDB: wsrv.nl -> imagetmdb.com -> imagetmdb.cub.red -> nl.imagetmdb.com -> imagetmdb.cub.black -> imagetmdb.cubnotrip.top -> i0.wp.com -> прямой URL
// Для остальных источников: 1) wsrv.nl -> 2) i0.wp.com -> 3) прямой URL
// При исчерпании всех CDN-кандидатов -> 4) Jikan v4 (аниме/манга/ранобэ) или TMDB fresh poster (фильмы/сериалы) -> 5) FALL
function handlePosterImgError(imgEl, rawPosterUrl, itemRef) {
  if (!imgEl || imgEl.dataset.posterFailed === '1') return;
  const reqTok = imgEl.dataset.posterReqTok || '';
  if (imgEl._posterStallTimer) {
    clearTimeout(imgEl._posterStallTimer);
    imgEl._posterStallTimer = 0;
  }
  if (imgEl.src && imgEl.src.includes('wsrv.nl')) {
    _hostCircuitBreaker.recordFailure('wsrv.nl');
    if (imgEl.src.includes('image.tmdb.org')) _wsrvTmdbFailCount++;
  }
  let candidates = [];
  try {
    const parsed = JSON.parse(imgEl.dataset.fallbackPosters || '[]');
    if (Array.isArray(parsed)) candidates = parsed.filter(isValidPosterUrl);
  } catch (e) {}
  for (const extra of getPosterFallbackCandidates(rawPosterUrl, itemRef)) {
    if (!candidates.includes(extra)) candidates.push(extra);
  }
  if (!candidates.length && imgEl.src) {
    if (imgEl.src.includes('wsrv.nl/?url=')) {
      try {
        const extracted = new URL(imgEl.src).searchParams.get('url');
        if (isValidPosterUrl(extracted)) candidates.push(extracted);
      } catch (e) {}
    } else if (!imgEl.src.startsWith('data:') && isValidPosterUrl(imgEl.src)) {
      candidates.push(imgEl.src);
    }
  }
  if (candidates.length) {
    imgEl.dataset.fallbackPosters = JSON.stringify(candidates);
  }

  let candIdx = Number(imgEl.dataset.posterCandIdx || 0);
  let step = Number(imgEl.dataset.posterStep || 0);
  const currentSrc = imgEl.src || '';

  while (candIdx < candidates.length) {
    const raw = candidates[candIdx];
    imgEl.dataset.rawPoster = raw;
    imgEl.dataset.posterCandIdx = String(candIdx);

    const tmdbChain = _getTmdbMirrorChain(raw);
    if (tmdbChain.length) {
      let nextIdx = step;
      if (nextIdx === 0) {
        const curPos = tmdbChain.indexOf(currentSrc);
        nextIdx = curPos >= 0 ? curPos + 1 : 0;
      }
      const wsrvBlocked = !_hostCircuitBreaker.canTry('wsrv.nl');
      while (nextIdx < tmdbChain.length && (tmdbChain[nextIdx] === currentSrc || (wsrvBlocked && tmdbChain[nextIdx].includes('wsrv.nl')))) {
        nextIdx++;
      }
      if (nextIdx < tmdbChain.length) {
        imgEl.dataset.posterStep = String(nextIdx + 1);
        imgEl.src = tmdbChain[nextIdx];
        _armPosterStallWatchdog(imgEl, reqTok, raw, itemRef, 6500);
        return;
      }
      candIdx++;
      step = 0;
      continue;
    }

    if (step === 0 && currentSrc.includes('wsrv.nl')) step = 1;
    else if (step === 0 && currentSrc.includes('i0.wp.com/')) step = 2;

    if (step < 1 && /^https?:\/\//i.test(raw) && !currentSrc.includes('wsrv.nl') && _hostCircuitBreaker.canTry('wsrv.nl')) {
      imgEl.dataset.posterStep = '1';
      imgEl.src = 'https://wsrv.nl/?url=' + encodeURIComponent(raw);
      _armPosterStallWatchdog(imgEl, reqTok, raw, itemRef, 6500);
      return;
    }
    if (step < 2 && /^https?:\/\//i.test(raw)) {
      imgEl.dataset.posterStep = '2';
      imgEl.src = 'https://i0.wp.com/' + raw.replace(/^https?:\/\//i, '');
      _armPosterStallWatchdog(imgEl, reqTok, raw, itemRef, 6500);
      return;
    }
    if (step < 3 && /^https?:\/\//i.test(raw) && currentSrc !== raw) {
      imgEl.dataset.posterStep = '3';
      imgEl.src = raw;
      _armPosterStallWatchdog(imgEl, reqTok, raw, itemRef, 6500);
      return;
    }
    candIdx++;
    step = 0;
  }

  const malId = Number(itemRef?.mal || imgEl.dataset.malId || 0);
  const itemCat = itemRef?.category || imgEl.dataset.itemCat || 'Аниме';
  if (imgEl.dataset.posterJikanTried !== '1' && malId > 0 && ['Аниме', 'Манга', 'Ранобэ'].includes(itemCat)) {
    imgEl.dataset.posterJikanTried = '1';
    _fetchJikanPoster(malId, itemCat).then(jUrl => {
      if ((imgEl.dataset.posterReqTok || '') !== reqTok) return;
      if (jUrl && isValidPosterUrl(jUrl) && !candidates.includes(jUrl)) {
        if (itemRef && typeof itemRef === 'object') {
          if (!isValidPosterUrl(itemRef.poster)) itemRef.poster = jUrl;
          itemRef.posterFallbacks = [...new Set([...(itemRef.posterFallbacks || []), jUrl])].slice(0, 6);
        }
        imgEl.dataset.rawPoster = jUrl;
        imgEl.dataset.posterCandIdx = String(candidates.length);
        imgEl.dataset.posterStep = '3';
        imgEl.dataset.fallbackPosters = JSON.stringify([...candidates, jUrl]);
        imgEl.src = safePosterUrl(jUrl);
      } else {
        _finalizePosterFailure(imgEl);
      }
    });
    return;
  }

  const tmdbId = String(itemRef?.tmdb || imgEl.dataset.tmdbId || '').trim();
  if (imgEl.dataset.posterTmdbTried !== '1' && /^(movie|tv)\/\d+$/i.test(tmdbId) && ['Фильм', 'Сериал', 'Мультфильм'].includes(itemCat)) {
    imgEl.dataset.posterTmdbTried = '1';
    _fetchTmdbFreshPoster(tmdbId).then(tUrl => {
      if ((imgEl.dataset.posterReqTok || '') !== reqTok) return;
      if (tUrl && isValidPosterUrl(tUrl) && !candidates.includes(tUrl)) {
        if (itemRef && typeof itemRef === 'object') {
          itemRef.poster = tUrl;
          itemRef.posterFallbacks = [...new Set([tUrl, ...(itemRef.posterFallbacks || [])])].slice(0, 6);
        }
        imgEl.dataset.rawPoster = tUrl;
        imgEl.dataset.posterCandIdx = String(candidates.length);
        imgEl.dataset.posterStep = '0';
        imgEl.dataset.fallbackPosters = JSON.stringify([...candidates, tUrl]);
        imgEl.src = safePosterUrl(tUrl);
      } else {
        _finalizePosterFailure(imgEl);
      }
    });
    return;
  }

  _finalizePosterFailure(imgEl);
}

function applyPosterImg(imgEl, rawPosterUrl, itemRef) {
  if (!imgEl) return;
  const reqTok = String(++_posterReqSeq);
  imgEl.dataset.posterReqTok = reqTok;
  delete imgEl.dataset.posterStep;
  delete imgEl.dataset.posterCandIdx;
  delete imgEl.dataset.posterJikanTried;
  delete imgEl.dataset.posterTmdbTried;
  delete imgEl.dataset.posterFailed;
  imgEl.referrerPolicy = 'no-referrer';
  imgEl.decoding = 'async';
  if (imgEl._posterStallTimer) {
    clearTimeout(imgEl._posterStallTimer);
    imgEl._posterStallTimer = 0;
  }
  imgEl.onload = () => {
    if (imgEl._posterStallTimer) {
      clearTimeout(imgEl._posterStallTimer);
      imgEl._posterStallTimer = 0;
    }
    imgEl.classList.add('ld');
    if (imgEl.src && imgEl.src.includes('wsrv.nl')) {
      _hostCircuitBreaker.recordSuccess('wsrv.nl');
    }
    if (Number(imgEl.dataset.posterStep || 0) > 0 && imgEl.src) {
      _rememberWorkingTmdbImgHost(imgEl.src);
    }
  };
  const candidates = getPosterFallbackCandidates(rawPosterUrl, itemRef);
  const raw = candidates[0] || '';
  if (raw) imgEl.dataset.rawPoster = raw;
  else delete imgEl.dataset.rawPoster;
  if (candidates.length) imgEl.dataset.fallbackPosters = JSON.stringify(candidates);
  else delete imgEl.dataset.fallbackPosters;
  if (itemRef?.mal) imgEl.dataset.malId = String(itemRef.mal);
  else delete imgEl.dataset.malId;
  if (itemRef?.tmdb) imgEl.dataset.tmdbId = String(itemRef.tmdb);
  else delete imgEl.dataset.tmdbId;
  if (itemRef?.category) imgEl.dataset.itemCat = String(itemRef.category);
  else delete imgEl.dataset.itemCat;
  imgEl.onerror = () => handlePosterImgError(imgEl, raw, itemRef);
  const targetSrc = safePosterUrl(raw);
  imgEl.src = targetSrc;
  if (targetSrc === FALL || (imgEl.complete && imgEl.naturalWidth > 0)) {
    imgEl.classList.add('ld');
  } else {
    _armPosterStallWatchdog(imgEl, reqTok, raw, itemRef, 7500);
  }
  if (!raw && Number(itemRef?.mal) > 0 && ['Аниме', 'Манга', 'Ранобэ'].includes(itemRef?.category)) {
    _fetchJikanPoster(itemRef.mal, itemRef.category).then(jUrl => {
      if ((imgEl.dataset.posterReqTok || '') !== reqTok) return;
      if (jUrl && isValidPosterUrl(jUrl) && (!imgEl.src || imgEl.src === FALL)) {
        if (typeof itemRef === 'object') itemRef.poster = jUrl;
        imgEl.dataset.rawPoster = jUrl;
        imgEl.dataset.fallbackPosters = JSON.stringify([jUrl]);
        imgEl.src = safePosterUrl(jUrl);
      }
    });
  } else if (!raw && itemRef?.tmdb && /^(movie|tv)\/\d+$/i.test(String(itemRef.tmdb)) && ['Фильм', 'Сериал', 'Мультфильм'].includes(itemRef?.category)) {
    _fetchTmdbFreshPoster(itemRef.tmdb).then(tUrl => {
      if ((imgEl.dataset.posterReqTok || '') !== reqTok) return;
      if (tUrl && isValidPosterUrl(tUrl) && (!imgEl.src || imgEl.src === FALL)) {
        if (typeof itemRef === 'object') itemRef.poster = tUrl;
        imgEl.dataset.rawPoster = tUrl;
        imgEl.dataset.fallbackPosters = JSON.stringify([tUrl]);
        imgEl.src = safePosterUrl(tUrl);
      }
    });
  }
}

function safeCssBgUrl(u) {
  const clean = safePosterUrl(u);
  if (!clean || clean === FALL) return '';
  return `url("${clean.replace(/["\\()\r\n]/g, '')}")`;
}

const firebaseConfig = (typeof window !== 'undefined' && window.__FIREBASE_CONFIG__ && typeof window.__FIREBASE_CONFIG__ === 'object')
  ? window.__FIREBASE_CONFIG__
  : null;
if (!firebaseConfig || !firebaseConfig.projectId) {
  throw new Error('Firebase config missing (window.__FIREBASE_CONFIG__)');
}
const app = initializeApp(firebaseConfig);
if (typeof window !== 'undefined' && typeof window.__initFirebaseAppCheck === 'function' && !window.__FIREBASE_OFFLINE_FALLBACK) {
  Promise.resolve(window.__initFirebaseAppCheck(app)).catch(() => {});
}
const auth = getAuth(app);
const db = (() => {
  try {
    if (typeof initializeFirestore === 'function') {
      // Используем быстрый штатный WebChannel + Fetch Streams и авто-переключение на long-polling только если сеть/прокси режет стримы
      const opts = {
        ignoreUndefinedProperties: true,
        experimentalAutoDetectLongPolling: true
      };
      if (typeof memoryLocalCache === 'function') {
        opts.localCache = memoryLocalCache();
      }
      return initializeFirestore(app, opts);
    }
  } catch (fsErr) {
    console.warn('Firestore init fallback:', fsErr);
    try {
      if (typeof initializeFirestore === 'function') {
        return initializeFirestore(app, {
          ignoreUndefinedProperties: true,
          experimentalAutoDetectLongPolling: true
        });
      }
    } catch (fsErr2) {}
  }
  return getFirestore(app);
})();
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

const $ = id => document.getElementById(id);
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };

// ---- Диалоги внутри страницы
let dlgDone = null;
function dlgOpen(build, okLabel, danger, getVal) {
  return new Promise(res => {
    if (dlgDone) dlgDone(null);
    const m = $('dlgModal'), done = v => {
      if (dlgDone !== done) return;
      dlgDone = null;
      hideModalElement(m);
      res(v);
    };
    dlgDone = done;
    const ok = $('dlgOk');
    const cancel = $('dlgCancel');
    if (ok) { ok.style.display = ''; ok.disabled = false; ok.textContent = okLabel; ok.className = 'btn' + (danger ? ' btn-d' : ''); }
    if (cancel) { cancel.style.display = ''; cancel.disabled = false; }
    build();
    ok.onclick = () => done(getVal());
    cancel.onclick = () => done(null);
    m.style.display = 'flex';
  });
}
const uiConfirm = (msg, okLabel = 'Продолжить', danger = false) => dlgOpen(() => { $('dlgTitle').textContent = 'Подтверждение'; $('dlgText').textContent = msg; $('dlgBody').replaceChildren(); }, okLabel, danger, () => true).then(v => v === true);
function uiActionConfirm(cfg, onConfirmSync = null) {
  const title = (cfg && cfg.title) || 'Подтверждение';
  const msg = (cfg && cfg.message) || '';
  const okLabel = (cfg && cfg.okLabel) || 'Продолжить';
  const danger = Boolean(cfg && cfg.danger);
  const canProceed = !(cfg && cfg.canProceed === false);
  return dlgOpen(() => {
    $('dlgTitle').textContent = title;
    $('dlgText').textContent = msg;
    $('dlgBody').replaceChildren();
    if ($('dlgCancel')) $('dlgCancel').style.display = canProceed ? '' : 'none';
  }, okLabel, danger, () => {
    if (canProceed && typeof onConfirmSync === 'function') {
      try { onConfirmSync(); } catch (e) {}
    }
    return canProceed;
  }).then(v => v === true);
}
function uiPrompt(title, def = '', ph = '', subText = '') {
  let inp; return dlgOpen(() => { inp = el('input'); inp.value = def; inp.placeholder = ph; $('dlgTitle').textContent = title; $('dlgText').textContent = subText || ''; $('dlgBody').replaceChildren(inp); inp.onkeydown = e => { if (e.key === 'Enter') $('dlgOk').click(); }; setTimeout(() => inp.focus(), 40); }, 'Сохранить', false, () => inp.value);
}
function uiListDialog(name, desc, cn, cols, opts = {}) {
  const isSystem = Boolean(opts && opts.isSystem);
  let iName, iDesc, cur = cn || '';
  return dlgOpen(() => {
    iName = el('input'); iDesc = el('input'); const sw = el('div', 'c-swatches');
    iName.value = name || ''; iName.placeholder = isSystem ? DEFAULT_MANUAL_LIST_NAME : 'Название подборки'; iDesc.value = desc || ''; iDesc.placeholder = 'Описание (необязательно)';
    const paint = () => [...sw.children].forEach(b => b.classList.toggle('on', b.dataset.c === cur));
    [['', '#64748b'], ...Object.entries(cols)].forEach(([k, hex]) => { const b = el('button', 'c-sw'); b.type = 'button'; b.dataset.c = k; b.style.background = hex; b.title = k || 'Без цвета'; b.onclick = () => { cur = k; paint(); }; sw.append(b); }); paint();
    const f = (l, x) => { const w = el('div', 'fld'); w.append(el('label', null, l), x); return w; };
    $('dlgTitle').textContent = isSystem ? 'Настройка системной подборки' : 'Настройка подборки';
    $('dlgText').textContent = isSystem
      ? 'Системную подборку нельзя удалить, но можно переименовать, добавить описание и выбрать цвет. В неё автоматически попадают все тайтлы, добавленные вручную.'
      : 'Оставь название пустым, чтобы удалить подборку (тайтлы останутся в коллекции).';
    $('dlgBody').replaceChildren(f('Название', iName), f('Описание', iDesc), f('Цвет метки', sw));
  }, 'Сохранить', false, () => ({name: iName.value.trim(), desc: iDesc.value.trim(), cn: cur}));
}

const SYSTEM_MANUAL_LIST_KEY = (typeof KirokuEngine !== 'undefined' && KirokuEngine.SYSTEM_MANUAL_LIST_KEY)
  ? KirokuEngine.SYSTEM_MANUAL_LIST_KEY
  : '__sys_manual__';
const DEFAULT_MANUAL_LIST_NAME = (typeof KirokuEngine !== 'undefined' && KirokuEngine.DEFAULT_MANUAL_LIST_NAME)
  ? KirokuEngine.DEFAULT_MANUAL_LIST_NAME
  : 'Добавлено вручную';

function isManualItemEditable(it) {
  if (!it) return false;
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.isManualTitleItem === 'function') {
    return KirokuEngine.isManualTitleItem(it);
  }
  if (typeof hasExternalCatalogId === 'function' && hasExternalCatalogId(it)) return false;
  return !it.aniId && !it.mal && !it.tmdb && !it.shikiId && !it.mdId && !it.imdbId;
}

function getManualFolderName(targetProf = prof) {
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveManualListName === 'function') {
    return KirokuEngine.resolveManualListName(targetProf);
  }
  const raw = targetProf && typeof targetProf === 'object' ? targetProf.manualFolderName : '';
  return String(raw || '').trim() || DEFAULT_MANUAL_LIST_NAME;
}

function isSystemManualFolder(val, targetProf = prof) {
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.isSystemManualListRef === 'function') {
    return KirokuEngine.isSystemManualListRef(val, targetProf);
  }
  const low = String(val || '').trim().toLowerCase();
  return Boolean(low && (low === SYSTEM_MANUAL_LIST_KEY || low === getManualFolderName(targetProf).toLowerCase()));
}

function stripSystemManualFromLists(lists, targetProf = prof) {
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.stripSystemManualListFromUserLists === 'function') {
    return KirokuEngine.stripSystemManualListFromUserLists(lists, targetProf);
  }
  const sysLow = getManualFolderName(targetProf).toLowerCase();
  return (Array.isArray(lists) ? lists : []).filter(v => {
    const low = String(v || '').trim().toLowerCase();
    return Boolean(low && low !== SYSTEM_MANUAL_LIST_KEY && low !== sysLow);
  });
}

function getUserListsForItem(it) {
  return stripSystemManualFromLists(it && Array.isArray(it.lists) ? it.lists : []);
}

function itemMatchesCollectionListFilter(i, lf) {
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.itemMatchesListFilter === 'function') {
    return KirokuEngine.itemMatchesListFilter(i, lf, prof);
  }
  const clean = String(lf || 'Все').trim();
  if (!clean || clean === 'Все' || clean.toLowerCase() === 'все') return true;
  if (clean.toLowerCase() === SYSTEM_MANUAL_LIST_KEY) return isManualItemEditable(i);
  return (i.lists || []).some(t => String(t || '').toLowerCase() === clean.toLowerCase());
}

function syncListFilterActionButtons() {
  const sel = $('listFilter');
  if (!sel) return;
  const val = sel.value || 'Все';
  const canManage = val !== 'Все';
  const canDelete = canManage && val !== SYSTEM_MANUAL_LIST_KEY;
  if ($('manageListBtn')) $('manageListBtn').style.display = canManage ? '' : 'none';
  if ($('deleteListBtn')) $('deleteListBtn').style.display = canDelete ? '' : 'none';
}

function getAllUserCollectionNames() {
  const sysName = getManualFolderName();
  const itemLists = (items || []).flatMap(x => x.lists || []);
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.orderCustomListsForDisplay === 'function') {
    return KirokuEngine.orderCustomListsForDisplay(prof.customLists || [], itemLists, SYSTEM_MANUAL_LIST_KEY, sysName)
      .map(([, name]) => name);
  }
  const seen = new Map();
  const sysLow = sysName.toLowerCase();
  const add = raw => {
    const nm = String(raw || '').trim();
    if (!nm) return;
    const key = nm.toLowerCase();
    if (key === SYSTEM_MANUAL_LIST_KEY || key === sysLow) return;
    if (!seen.has(key)) seen.set(key, nm);
  };
  (prof.customLists || []).forEach(add);
  itemLists.forEach(add);
  return [...seen.values()];
}

async function openAddToCollectionModal(targetItem, onUpdated = null) {
  if (!targetItem) return;
  const resolveColItem = () => {
    if (targetItem.id != null) {
      const byId = items.find(x => String(x.id) === String(targetItem.id));
      if (byId) return byId;
    }
    if (typeof same === 'function') {
      const bySame = items.find(x => same(x, targetItem));
      if (bySame) return bySame;
    }
    return null;
  };

  let searchInput = null;
  let listBox = null;

  const computeCountsMap = () => {
    const map = {};
    (items || []).forEach(x => {
      (x.lists || []).forEach(l => {
        const k = String(l || '').trim().toLowerCase();
        if (k) map[k] = (map[k] || 0) + 1;
      });
    });
    return map;
  };

  const toggleFolderForItem = async (folderName, isCreate = false) => {
    const cleanName = String(folderName || '').trim();
    if (!cleanName) return;
    if (isSystemManualFolder(cleanName)) {
      toast('Системная подборка для ручных тайтлов наполняется автоматически', true);
      return;
    }
    let colItem = resolveColItem();
    if (!colItem && typeof quickAdd === 'function') {
      colItem = await quickAdd(targetItem, 'В планах');
    }
    if (!colItem) return;

    prof.customLists = prof.customLists || [];
    let addedNewFolder = false;
    if (!prof.customLists.some(x => x.toLowerCase() === cleanName.toLowerCase())) {
      prof.customLists.push(cleanName);
      addedNewFolder = true;
    }

    colItem.lists = getUserListsForItem(colItem);
    const existsInItem = colItem.lists.some(x => x.toLowerCase() === cleanName.toLowerCase());
    if (existsInItem && !isCreate) {
      colItem.lists = colItem.lists.filter(x => x.toLowerCase() !== cleanName.toLowerCase());
      toast(`Убрано из подборки «${cleanName}»`);
    } else if (!existsInItem) {
      colItem.lists.push(cleanName);
      toast(isCreate ? `Подборка «${cleanName}» создана и тайтл добавлен` : `Добавлено в подборку «${cleanName}»`);
    }

    cloudSave(colItem);
    profCloud(!addedNewFolder);
    refreshLists();
    if (typeof renderMyListsFolderBlock === 'function') renderMyListsFolderBlock();
    if (typeof refresh === 'function') refresh({ itemId: colItem.id });
    if (isCreate && searchInput) searchInput.value = '';
    renderList();
    if (typeof onUpdated === 'function') onUpdated(colItem);
  };

  const renderList = () => {
    if (!listBox) return;
    listBox.replaceChildren();
    const colItem = resolveColItem();
    const curLists = colItem ? getUserListsForItem(colItem) : [];
    const allFolders = getAllUserCollectionNames();
    const countsMap = computeCountsMap();
    const query = searchInput ? searchInput.value : '';
    const sysName = getManualFolderName();
    const sysCount = (items || []).filter(isManualItemEditable).length;
    const isTargetManual = isManualItemEditable(colItem || targetItem);

    const data = (typeof KirokuEngine !== 'undefined' && KirokuEngine.filterAndListCollections)
      ? KirokuEngine.filterAndListCollections(allFolders, curLists, query, countsMap, {
          systemManualName: sysName,
          systemManualCount: sysCount,
          isManualItem: isTargetManual
        })
      : {
          totalCount: allFolders.length + 1,
          query: String(query || '').trim(),
          canCreateNew: Boolean(String(query || '').trim() && !isSystemManualFolder(query) && !allFolders.some(f => f.toLowerCase() === String(query || '').trim().toLowerCase())),
          items: [
            ...((!query || sysName.toLowerCase().includes(String(query).trim().toLowerCase()))
              ? [{ name: sysName, key: SYSTEM_MANUAL_LIST_KEY, inList: isTargetManual, count: sysCount, isSystem: true, locked: true }]
              : []),
            ...allFolders
              .filter(f => !query || f.toLowerCase().includes(String(query).trim().toLowerCase()))
              .map(name => ({
                name,
                key: name.toLowerCase(),
                inList: curLists.some(x => x.toLowerCase() === name.toLowerCase()),
                count: countsMap[name.toLowerCase()] || 0,
                isSystem: false,
                locked: false
              }))
          ]
        };

    if (data.canCreateNew) {
      const createBtn = el('button', 'col-picker-item col-picker-create');
      createBtn.type = 'button';
      createBtn.append(
        el('span', 'col-picker-item-left', `＋ Создать подборку «${data.query}» и добавить`),
        el('span', 'col-picker-item-right', 'Новая')
      );
      createBtn.onclick = () => toggleFolderForItem(data.query, true);
      listBox.append(createBtn);
    }

    if (!data.items.length) {
      const msg = data.totalCount === 0
        ? 'Подборок пока нет — введи название выше, чтобы создать первую.'
        : 'Подходящих подборок не найдено. Нажми кнопку выше, чтобы создать новую.';
      listBox.append(el('div', 'col-picker-empty', msg));
      return;
    }

    data.items.forEach(entry => {
      if (entry.isSystem || entry.locked) {
        const lockBtn = el('button', 'col-picker-item col-picker-locked' + (entry.inList ? ' on' : ''));
        lockBtn.type = 'button';
        lockBtn.disabled = true;
        lockBtn.setAttribute('aria-disabled', 'true');
        lockBtn.dataset.folder = SYSTEM_MANUAL_LIST_KEY;
        lockBtn.title = entry.inList
          ? 'Системная подборка: ручной тайтл находится в ней автоматически (убрать можно только удалив тайтл из коллекции)'
          : 'Системная подборка: сюда автоматически попадают только тайтлы, добавленные вручную';
        const left = el('span', 'col-picker-item-left', `${entry.inList ? '✓ 🔒' : '🔒'} ${entry.name}`);
        const right = el('span', 'col-picker-item-right', `${entry.count} шт. · ${entry.inList ? 'Авто (нельзя убрать)' : 'Только ручные'}`);
        lockBtn.append(left, right);
        listBox.append(lockBtn);
        return;
      }
      const rowBtn = el('button', 'col-picker-item' + (entry.inList ? ' on' : ''));
      rowBtn.type = 'button';
      rowBtn.dataset.folder = entry.name;
      const left = el('span', 'col-picker-item-left', `${entry.inList ? '✓' : '📁'} ${entry.name}`);
      const right = el('span', 'col-picker-item-right', `${entry.count} шт. · ${entry.inList ? 'В подборке' : '+ Добавить'}`);
      rowBtn.append(left, right);
      rowBtn.onclick = () => toggleFolderForItem(entry.name, false);
      listBox.append(rowBtn);
    });
  };

  await dlgOpen(() => {
    if ($('dlgCancel')) $('dlgCancel').style.display = 'none';
    $('dlgTitle').textContent = '📁 Добавить в подборку';
    $('dlgText').textContent = targetItem.title ? `Тайтл: «${targetItem.title}». Выбери одну или несколько подборок:` : 'Выбери одну или несколько подборок:';
    const body = $('dlgBody');
    body.replaceChildren();
    searchInput = el('input', 'col-picker-search');
    searchInput.type = 'text';
    searchInput.placeholder = 'Поиск по моим подборкам или название новой…';
    searchInput.oninput = renderList;
    searchInput.onkeydown = e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const firstBtn = listBox?.querySelector('.col-picker-item');
        if (firstBtn) firstBtn.click();
      }
    };
    listBox = el('div', 'col-picker-list');
    body.append(searchInput, listBox);
    renderList();
    setTimeout(() => searchInput && searchInput.focus({ preventScroll: true }), 40);
  }, 'Готово', false, () => true);
}

const CATS = ['Фильм','Сериал','Аниме','Манга','Ранобэ','Мультфильм'];
const num = v => parseFloat(v) || 0;

// Схема Варианта А: каждый тайтл имеет kind === 'title', а подвид манги (Манга/Манхва/Маньхуа/Комикс/Додзинси) хранится в subKind
const MANGA_SUBKINDS = ['Манга', 'Манхва', 'Маньхуа', 'Комикс', 'Додзинси'];
const fix = i => {
  if (!i || typeof i !== 'object') return i;
  if (i.category === 'Манхва') { i.category = 'Манга'; i.subKind = 'Манхва'; }
  else if (i.category === 'Маньхуа') { i.category = 'Манга'; i.subKind = 'Маньхуа'; }
  else if (i.category === 'Додзинси') { i.category = 'Манга'; i.subKind = 'Додзинси'; }
  else if (i.category === 'Манга') {
    if (!i.subKind) {
      if (i.kind && MANGA_SUBKINDS.includes(i.kind)) i.subKind = i.kind;
      else if (i.format === 'DOUJIN') i.subKind = 'Додзинси';
      else i.subKind = 'Манга';
    }
  } else if (i.category === 'Мультфильм') {
    i.category = (num(i.eps) > 1 || num(i.seasons) > 0 || String(i.tmdb || '').startsWith('tv/')) ? 'Сериал' : 'Фильм';
  }
  if (String(i.tmdb || '').startsWith('tv/') && i.category !== 'Аниме' && i.category !== 'Сериал') {
    i.category = 'Сериал';
    if (!i.format || String(i.format).toUpperCase() === 'MOVIE' || String(i.format).toUpperCase() === 'FILM') {
      i.format = 'TV';
    }
  }
  if (i.status === 'Любимое') {
    i.fav = true;
    i.status = i.prevSt && i.prevSt !== 'Любимое' ? i.prevSt : 'Просмотрено/Прочитано';
  }
  i.kind = 'title';
  i.archived = false;
  i.needsReview = Boolean(i.needsReview ?? false);
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeItemProgress === 'function') {
    KirokuEngine.normalizeItemProgress(i);
  } else {
    const tot = Math.max(0, Math.floor(num(i.eps)));
    let w = Math.max(0, Math.floor(num(i.watchedEps)));
    if (tot > 0) w = Math.min(w, tot);
    if (i.status === 'Просмотрено/Прочитано' && tot > 0 && w < tot) w = tot;
    i.watchedEps = w;
  }
  if (Array.isArray(i.posterFallbacks)) {
    i.posterFallbacks = [...new Set(i.posterFallbacks.filter(isValidPosterUrl))].slice(0, 6);
    if (!i.posterFallbacks.length) delete i.posterFallbacks;
  }
  return i;
};
const getMangaSubKind = i => {
  if (!i) return '';
  if (i.subKind && MANGA_SUBKINDS.includes(i.subKind)) return i.subKind;
  if (i.kind && MANGA_SUBKINDS.includes(i.kind)) return i.kind;
  return i.category === 'Манга' ? 'Манга' : '';
};
const catLabel = i => {
  if (!i) return '';
  if (i.category === 'Манга') {
    const sk = getMangaSubKind(i);
    return sk && sk !== 'Манга' ? sk : 'Манга';
  }
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.isAnimatedTvSeries === 'function' && KirokuEngine.isAnimatedTvSeries(i)) {
    return 'Мультсериал';
  }
  return i.category || '';
};
const STATS = ['В планах','Смотрю/Читаю','Просмотрено/Прочитано','Отложено','Пересматриваю','Брошено'];
const FORMAT_RU = {
  TV: 'TV-сериал', TV_SHORT: 'Короткометражный TV', MOVIE: 'Полнометражный фильм',
  SPECIAL: 'Спешл (Special)', OVA: 'OVA', ONA: 'Веб-сериал (ONA)', MUSIC: 'Музыкальное видео',
  MANGA: 'Манга', MANHWA: 'Манхва', MANHUA: 'Маньхуа', DOUJIN: 'Додзинси', NOVEL: 'Ранобэ / Новелла', ONE_SHOT: 'Ваншот'
};
const displayFormatLabel = i => {
  if (!i) return '';
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveDisplayFormatLabel === 'function') {
    return KirokuEngine.resolveDisplayFormatLabel(i, FORMAT_RU);
  }
  if (i.category === 'Манга') {
    const sk = getMangaSubKind(i);
    if (sk && sk !== 'Манга') return sk;
  }
  return (i.format && FORMAT_RU[i.format]) ? FORMAT_RU[i.format] : catLabel(i);
};
const REL_RU = {
  PREQUEL: 'Предыстория (Приквел)', SEQUEL: 'Продолжение (Сиквел)', PARENT: 'Основная вселенная',
  SIDE_STORY: 'Ответвление (Спин-офф)', ADAPTATION: 'Адаптация / Первоисточник',
  ALTERNATIVE: 'Альтернативная версия', SPIN_OFF: 'Спин-офф', SUMMARY: 'Рекап'
};
let selMode = false;
const selSet = new Set();
const reviewSelSet = new Set();
const uncertainMatchesQueue = [];
const isReadCategory = c => KirokuEngine.isReadCategory(c);
const getStatusLabelForCategory = (st, c) => KirokuEngine.getStatusLabelForCategory(st, c);
function formatAddedDateRu(it) {
  const ts = Number(it?.addedAt) || born(it);
  return ts ? new Date(ts).toLocaleDateString('ru-RU') : '';
}
const FALL = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="280" viewBox="0 0 200 280"><rect width="200" height="280" fill="%23222534"/><text x="50%" y="50%" fill="%23777" font-family="Arial, sans-serif" font-size="16" text-anchor="middle" dominant-baseline="middle">Нет постера</text></svg>';

let user = null, items = [], loaded = false, cat = 'Всё', kind = 'Все', curId = null, unsub = null, posterValue = '', view = (localStorage.getItem('view') === 'list' ? 'list' : 'grid'), ongOnly = false, finOnly = false, progFilter = 'all', xf = null, lastList = [], afTok = 0;
let isInitialCloudLoading = false;
let _manualCloudSyncActive = false;
let _initialCloudRetryTimer = 0;
let _initialCloudRetryCount = 0;
let _initialCloudAttemptInFlight = null;
let _authStateResolved = false;
let _cloudEmptyNoticeDismissed = false;
const INITIAL_CLOUD_RETRY_DELAYS_MS = [3000, 10000, 30000, 60000];
let profTried = false;
let prof = {name: '', bio: '', mood: '', realName: '', bday: '', avatar: '', cover: '', coverColor: 0, bgAll: false};
let pf = null, pfTarget = '';
const grid = $('itemsGrid');

const resetProfObjectToDefault = () => {
  Object.keys(prof).forEach(k => delete prof[k]);
  Object.assign(prof, { name: '', bio: '', mood: '', realName: '', bday: '', avatar: '', cover: '', coverColor: 0, bgAll: false });
};
const getUidStorageKey = prefix => prefix + '_' + (user && user.uid ? user.uid : 'local_user');

let _cloudProfLoaded = false;
const isBase64DataUrl = v => typeof v === 'string' && v.startsWith('data:');

// IndexedDB-хранилище без лимита в 5 МБ (мгновенно сохраняет и восстанавливает 500+ тайтлов, аватар и обложку даже при обновлении кода)
const idbVault = (() => {
  let dbProm = null;
  let _idbErrWarned = false;
  const warnIdbWriteError = err => {
    console.warn('[idbVault] Ошибка записи в IndexedDB:', err);
    if (_idbErrWarned) return;
    _idbErrWarned = true;
    try {
      if (typeof toast === 'function') {
        toast('Не удалось сохранить локально, данные могут пропасть при очистке', true);
      }
    } catch (e) {}
  };
  const open = () => {
    if (dbProm) return dbProm;
    dbProm = new Promise((res, rej) => {
      if (typeof indexedDB === 'undefined') return rej(new Error('No IDB'));
      const req = indexedDB.open('MediaTrackerVaultDB_v1', 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      };
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    return dbProm;
  };
  return {
    async get(key) {
      try {
        const d = await open();
        return await new Promise((res, rej) => {
          const tx = d.transaction('kv', 'readonly');
          const r = tx.objectStore('kv').get(key);
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
      } catch (e) { return null; }
    },
    async set(key, val) {
      try {
        const d = await open();
        await new Promise((res, rej) => {
          const tx = d.transaction('kv', 'readwrite');
          tx.objectStore('kv').put(val, key);
          tx.oncomplete = () => res(true);
          tx.onerror = () => rej(tx.error);
          tx.onabort = () => rej(tx.error || new Error('IDB transaction aborted'));
        });
      } catch (e) {
        warnIdbWriteError(e);
      }
    },
    async del(key) {
      try {
        const d = await open();
        await new Promise((res, rej) => {
          const tx = d.transaction('kv', 'readwrite');
          tx.objectStore('kv').delete(key);
          tx.oncomplete = () => res(true);
          tx.onerror = () => rej(tx.error);
          tx.onabort = () => rej(tx.error || new Error('IDB transaction aborted'));
        });
      } catch (e) {
        warnIdbWriteError(e);
      }
    }
  };
})();

const stripItemBase64ForLocal = it => {
  if (!it || typeof it !== 'object') return it;
  if (!isBase64DataUrl(it.poster) && !isBase64DataUrl(it.badgeCharImg)) return it;
  const copy = { ...it };
  if (isBase64DataUrl(copy.poster)) {
    copy.poster = '';
    copy._posterInIdb = 1;
  }
  if (isBase64DataUrl(copy.badgeCharImg)) {
    copy.badgeCharImg = '';
    copy._badgeInIdb = 1;
  }
  return copy;
};

function stripUndefinedDeep(val) {
  if (Array.isArray(val)) return val.map(stripUndefinedDeep).filter(v => v !== undefined);
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = stripUndefinedDeep(v);
    }
    return out;
  }
  return val;
}

// В IndexedDB сохраняем полный профиль с base64-аватаром и обложкой, а для localStorage вырезаем base64 (экономия лимита 5 МБ)
const prepareProfForIDB = pObj => {
  const copy = { ...(pObj || {}) };
  if (Array.isArray(copy.favChars)) {
    copy.favChars = copy.favChars.map(fc => isBase64DataUrl(fc?.img) ? { ...fc, img: '' } : fc);
  }
  return copy;
};

const prepareProfForLocal = pObj => {
  const copy = prepareProfForIDB(pObj);
  if (isBase64DataUrl(copy.avatar)) copy.avatar = '';
  if (isBase64DataUrl(copy.cover)) copy.cover = '';
  return copy;
};

let _saveLocalItemsTimer = 0;
let _localItemsDirty = false;
const hasPendingLocalItemsSave = () => Boolean(_localItemsDirty || _saveLocalItemsTimer);
const LOCAL_STORAGE_FULL_POSTERS_MAX_CHARS = 1200000;
const flushLocalItemsNow = (forceEmpty = false) => {
  clearTimeout(_saveLocalItemsTimer);
  _saveLocalItemsTimer = 0;
  _localItemsDirty = false;
  if (!loaded) return;
  const uidKey = getUidStorageKey('items');
  const idbItems = items.map(it => (it && typeof it === 'object') ? { ...it } : it);
  const slimItems = items.map(stripItemBase64ForLocal);
  const safetyKey = getUidStorageKey('safetyBackup');
  const nowTs = Date.now();
  const metaPayload = { count: slimItems.length, updatedAt: nowTs };

  if (!forceEmpty && slimItems.length === 0) {
    const existingLocal = loadLocalItems();
    let metaCnt = 0;
    try { metaCnt = Number(JSON.parse(localStorage.getItem(uidKey + '_meta') || '{}').count || 0); } catch (e) {}
    if (existingLocal.length > 0 || metaCnt > 0) return;
    // Дополнительно проверяем IndexedDB перед записью пустого массива, чтобы не затереть коллекцию при сбое localStorage
    idbVault.get(uidKey).then(existingIdb => {
      if (Array.isArray(existingIdb) && existingIdb.length > 0) return;
      idbVault.set(uidKey, []);
      idbVault.set(uidKey + '_meta', metaPayload);
      if (user && user.isLocal) {
        idbVault.set('localItems', []);
        idbVault.set('localItems_meta', metaPayload);
      }
    });
    return;
  }

  // Сначала синхронно обновляем localStorage + timestamp (успевает сохраниться даже при мгновенном закрытии вкладки)
  // Если полная коллекция вместе с загруженными обложками укладывается в безопасный бюджет (~2.4 МБ), пишем её целиком; иначе мягко откатываемся к slimItems с пометками _posterInIdb
  const writeLsPayload = payloadStr => {
    localStorage.setItem(uidKey, payloadStr);
    if (user && user.isLocal) localStorage.setItem('localItems', payloadStr);
  };
  try {
    if (idbItems.length <= 1500) {
      const fullJson = JSON.stringify(idbItems);
      if (fullJson.length <= LOCAL_STORAGE_FULL_POSTERS_MAX_CHARS) {
        try {
          writeLsPayload(fullJson);
        } catch (quotaErr) {
          writeLsPayload(JSON.stringify(slimItems));
        }
      } else {
        writeLsPayload(JSON.stringify(slimItems));
      }
    } else {
      // При огромной коллекции (1500–10000+ тайтлов) основная копия живёт в IndexedDB, не переполняя 5 МБ localStorage
      const compactItems = slimItems.map(x => ({ ...x, description: (x.description || '').slice(0, 120) }));
      writeLsPayload(JSON.stringify(compactItems));
    }
    localStorage.setItem(uidKey + '_meta', JSON.stringify(metaPayload));
    if (user && user.isLocal) localStorage.setItem('localItems_meta', JSON.stringify(metaPayload));
  } catch (e) {
    try {
      localStorage.removeItem('ruCache');
      localStorage.removeItem(safetyKey);
      writeLsPayload(JSON.stringify(slimItems));
      localStorage.setItem(uidKey + '_meta', JSON.stringify(metaPayload));
      if (user && user.isLocal) localStorage.setItem('localItems_meta', JSON.stringify(metaPayload));
    } catch (e2) {}
  }

  // IndexedDB — основное хранилище без лимита 5 МБ: сохраняем полные тайтлы ВМЕСТЕ со своими загруженными base64-постерами
  idbVault.set(uidKey, idbItems).then(() => idbVault.set(uidKey + '_meta', metaPayload));
  if (user && user.isLocal) {
    idbVault.set('localItems', idbItems).then(() => idbVault.set('localItems_meta', metaPayload));
  }

  const allowSafetyShrink = Boolean(window._userInitiatedDelete || forceEmpty);
  if (slimItems.length > 0) {
    idbVault.get(safetyKey).then(prevSafety => {
      if (allowSafetyShrink || !Array.isArray(prevSafety) || slimItems.length >= prevSafety.length) {
        idbVault.set(safetyKey, idbItems);
        if (slimItems.length <= 400) {
          try { localStorage.setItem(safetyKey, JSON.stringify(slimItems)); } catch (e) {}
        } else {
          try { localStorage.removeItem(safetyKey); } catch (e) {}
        }
      }
    });
  } else if (forceEmpty) {
    idbVault.set(safetyKey, []);
    try { localStorage.removeItem(safetyKey); } catch (e) {}
  }
};

const saveLocalItems = (forceEmpty = false) => {
  if (!loaded) return;
  _localItemsDirty = true;
  if (forceEmpty) {
    flushLocalItemsNow(true);
    return;
  }
  clearTimeout(_saveLocalItemsTimer);
  _saveLocalItemsTimer = setTimeout(() => flushLocalItemsNow(false), 350);
};

const isTitleDoc = x => x && (
  x.kind === 'title' ||
  MANGA_SUBKINDS.includes(x.kind) ||
  (!x.kind && !x.isProfile && !x.isWallComment && !x.isRecInbox && !x.isReport && !x.secretCredKey)
);

const loadLocalItems = (forUid) => {
  try {
    const uidKey = 'items_' + (forUid || (user && user.uid) || 'local_user');
    const raw = localStorage.getItem(uidKey) || (forUid === 'local_user' ? (localStorage.getItem('localItems') || localStorage.getItem('offlineItemsCache')) : '[]') || '[]';
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isTitleDoc).map(fix) : [];
  } catch (e) { return []; }
};

const loadLocalItemsAsync = async (forUid) => {
  const eff = forUid || (user && user.uid) || 'local_user';
  const uidKey = 'items_' + eff;
  let lsRawStr = null;
  let lsMeta = null;
  try {
    lsRawStr = localStorage.getItem(uidKey);
    if (lsRawStr === null && eff === 'local_user') {
      lsRawStr = localStorage.getItem('localItems') || localStorage.getItem('offlineItemsCache');
    }
    const rawMeta = localStorage.getItem(uidKey + '_meta') || (eff === 'local_user' ? localStorage.getItem('localItems_meta') : null);
    if (rawMeta) lsMeta = JSON.parse(rawMeta);
  } catch (e) {}

  let lsItems = null;
  if (lsRawStr !== null) {
    try {
      const parsed = JSON.parse(lsRawStr);
      if (Array.isArray(parsed)) lsItems = parsed;
    } catch (e) {}
  }

  let idbItems = null;
  let idbMeta = null;
  try {
    const primaryIdb = await idbVault.get(uidKey);
    if (Array.isArray(primaryIdb)) {
      idbItems = primaryIdb;
      idbMeta = await idbVault.get(uidKey + '_meta');
    } else if (eff === 'local_user') {
      const legacyIdb = await idbVault.get('localItems');
      if (Array.isArray(legacyIdb)) {
        idbItems = legacyIdb;
        idbMeta = await idbVault.get('localItems_meta');
      }
    }
  } catch (e) {}

  const picked = (typeof KirokuEngine !== 'undefined' && KirokuEngine.pickFresherLocalItems)
    ? KirokuEngine.pickFresherLocalItems({
        idbItems,
        idbUpdatedAt: Number(idbMeta?.updatedAt || 0),
        lsItems,
        lsUpdatedAt: Number(lsMeta?.updatedAt || 0),
        lsMetaCount: lsMeta && lsMeta.count !== undefined ? Number(lsMeta.count) : null
      })
    : { items: Array.isArray(idbItems) && (!Array.isArray(lsItems) || idbItems.length >= lsItems.length) ? idbItems : (lsItems || []) };

  return (Array.isArray(picked.items) ? picked.items : []).filter(isTitleDoc).map(fix);
};

let _profLocalTimer = 0;
let _lastSavedProfJson = '';
let _lastLocalSavedProfJson = '';
const profSaveLocal = (immediate = false) => {
  const run = () => {
    _profLocalTimer = 0;
    const uid = (user && user.uid) || 'local_user';
    const lsData = prepareProfForLocal(prof);
    const json = JSON.stringify(lsData);
    const cacheSig = uid + '|' + json + '|' + (prof.avatar || '').length + '|' + (prof.cover || '').length;
    if (!immediate && cacheSig === _lastLocalSavedProfJson) return;
    _lastLocalSavedProfJson = cacheSig;

    const idbData = prepareProfForIDB(prof);
    idbVault.set('prof_' + uid, idbData);
    if (uid === 'local_user') idbVault.set('prof', idbData);
    try {
      localStorage.setItem('prof_' + uid, json);
      if (uid === 'local_user') localStorage.setItem('prof', json);
    } catch (e) {
      try { localStorage.removeItem('ruCache'); } catch (e2) {}
    }
  };
  if (immediate) {
    clearTimeout(_profLocalTimer);
    run();
  } else {
    clearTimeout(_profLocalTimer);
    _profLocalTimer = setTimeout(run, 350);
  }
};

let pend = 0, syncBad = false, cloudAccessError = '';
let cloudQuotaBlockedUntil = 0;
let _quotaToastShown = false;
let _cloudBannerDismissedKey = '';
let _activeCloudSessionUid = '';
let _activatingCloudSessionUid = '';
let _cloudSyncInFlight = null;
let _colRevBumpTimer = 0;

const CLOUD_QUOTA_COOLDOWN_MS = 15 * 60 * 1000;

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

function handleCloudError(err, silent = false) {
  if (!err) return;
  if (isQuotaError(err)) {
    cloudAccessError = 'resource-exhausted';
    syncBad = true;
    cloudQuotaBlockedUntil = Date.now() + CLOUD_QUOTA_COOLDOWN_MS;
    try { localStorage.setItem(getQuotaStorageKey(), String(cloudQuotaBlockedUntil)); } catch (e) {}
    _cloudBannerDismissedKey = '';
    resetPendingQueueAutoRetry();
    setSync();
    if (!silent && !_quotaToastShown) {
      _quotaToastShown = true;
      toast('Дневной лимит Firebase исчерпан. Все изменения сохраняются локально в браузере.', true);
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

const updateAccountBadge = () => {
  const b = $('accountBadge');
  if (!b) return;
  // Приватность в шапке: никогда не показываем email-адрес пользователя в верхней панели
  b.textContent = '';
  b.style.display = 'none';
};

function getUnsyncedPendingCounts() {
  const isCloud = Boolean(user && !user.isLocal);
  const dirtyItems = items.filter(x => x && x.dirty).length;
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

function renderCloudStatusBanner() {
  const box = $('cloudStatusBanner');
  if (!box) return;
  if (!user) {
    box.style.display = 'none';
    box.replaceChildren();
    return;
  }

  const pending = getUnsyncedPendingCounts();
  const pendingBreakdown = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatPendingQueueBreakdownRu === 'function')
    ? KirokuEngine.formatPendingQueueBreakdownRu(pending)
    : '';
  const pendingDetailTxt = pendingBreakdown ? ` (${pendingBreakdown})` : '';
  let mode = '';
  let title = '';
  let desc = '';
  let dismissKey = '';
  let showRetry = false;
  let showFlush = false;
  let showBackup = items.length > 0;
  let showDismiss = false;

  const isAuthOrInitialLoading = Boolean(
    !user.isLocal
    && (isInitialCloudLoading || ((!_authStateResolved || _activatingCloudSessionUid === user.uid) && !window.__FIREBASE_OFFLINE_FALLBACK && navigator.onLine && !cloudAccessError && !isCloudQuotaBlocked() && !isInitialCloudSyncBlocked(user.uid)))
  );

  if (user.isLocal) {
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
  } else if (cloudAccessError === 'resource-exhausted' || isCloudQuotaBlocked()) {
    mode = 'is-quota';
    dismissKey = 'quota_' + Math.floor(cloudQuotaBlockedUntil / 60000);
    title = '⏳ Исчерпан дневной лимит облака Firebase (Spark)';
    desc = 'Бесплатный дневной лимит Firestore (50 000 чтений / 20 000 записей) временно исчерпан до суточного сброса (обычно ~10:00–11:00 МСК).'
      + (items.length
        ? ` Показана локальная копия (${items.length} тайтлов). Все новые изменения сохраняются в этом браузере.`
        : ' Твои облачные данные не удалены — они станут доступны после сброса квоты.');
    if (pending.total > 0) desc += ` В очереди на отправку в облако: ${pending.total}${pendingDetailTxt}.`;
    showRetry = true;
    showDismiss = true;
  } else if (window.__FIREBASE_OFFLINE_FALLBACK || !navigator.onLine || cloudAccessError === 'unavailable') {
    mode = 'is-offline';
    dismissKey = 'offline';
    title = '📡 Нет связи с сервером Firebase (офлайн-режим)';
    desc = 'Приложение работает с локальным кэшем браузера. Новые изменения записываются локально'
      + (pending.total > 0 ? ` (ожидают синхронизации: ${pending.total}${pendingDetailTxt})` : '')
      + ' и будут отправлены в облако автоматически при восстановлении связи.';
    showRetry = true;
    showDismiss = items.length > 0;
  } else if (cloudAccessError === 'timeout') {
    mode = 'is-error';
    dismissKey = 'timeout';
    title = '⏱ Сервер Firebase отвечает слишком долго';
    desc = 'Запрос к облаку превысил время ожидания, но интернет активен. Локальные изменения сохранены в браузере'
      + (pending.total > 0 ? ` (в очереди: ${pending.total}${pendingDetailTxt})` : '')
      + ' — автоматический повтор уже запущен, либо нажми «Повторить» сейчас.';
    showRetry = true;
    showDismiss = true;
  } else if (cloudAccessError) {
    mode = 'is-error';
    dismissKey = 'err_' + cloudAccessError;
    title = `⚠ Облачная синхронизация ограничена (${cloudAccessError})`;
    desc = 'Показана локальная копия коллекции из памяти браузера. Новые изменения сохраняются локально'
      + (pending.total > 0 ? ` (в очереди: ${pending.total}${pendingDetailTxt})` : '') + '.';
    showRetry = true;
    showDismiss = items.length > 0;
  } else if (pending.total > 0) {
    mode = 'is-pending';
    dismissKey = 'pending';
    title = `⏳ Не отправлено в облако: ${pending.total}${pendingDetailTxt}`;
    desc = 'Локальные правки сохранены в браузере и готовы к отправке в Firestore в 1 клик.';
    showFlush = true;
    showDismiss = true;
  }

  if (!mode || (_cloudBannerDismissedKey && _cloudBannerDismissedKey === dismissKey)) {
    box.style.display = 'none';
    box.replaceChildren();
    return;
  }

  box.className = 'cloud-status-banner ' + mode;
  box.style.display = 'flex';

  const body = el('div', 'cloud-banner-body');
  body.append(el('div', 'cloud-banner-title', title), el('div', 'cloud-banner-desc', desc));

  const actions = el('div', 'cloud-banner-actions');
  if (showFlush && typeof window.forceCloudSyncNow === 'function') {
    const bFlush = el('button', 'btn', '☁ Отправить сейчас');
    bFlush.type = 'button';
    bFlush.onclick = () => triggerOneClickPendingFlush();
    actions.append(bFlush);
  }
  if (showRetry && typeof window.forceCloudSyncNow === 'function') {
    const bRetry = el('button', 'btn', '↻ Повторить');
    bRetry.type = 'button';
    bRetry.onclick = () => {
      resetPendingQueueAutoRetry();
      window.forceCloudSyncNow(true);
    };
    actions.append(bRetry);
  }
  if (showBackup && typeof window.exportData === 'function') {
    const bExp = el('button', 'btn btn-s', '⬇ Скачать бэкап');
    bExp.type = 'button';
    bExp.onclick = () => window.exportData();
    actions.append(bExp);
  }
  if (showDismiss) {
    const bHide = el('button', 'btn btn-s', '✕ Скрыть');
    bHide.type = 'button';
    bHide.onclick = () => {
      _cloudBannerDismissedKey = dismissKey;
      box.style.display = 'none';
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
      && (isInitialCloudLoading || ((!_authStateResolved || _activatingCloudSessionUid === user.uid) && !window.__FIREBASE_OFFLINE_FALLBACK && navigator.onLine && !cloudAccessError && !isCloudQuotaBlocked() && !isInitialCloudSyncBlocked(user.uid)))
    );
    const pendingBreakdown = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatPendingQueueBreakdownRu === 'function')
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

    const handleSyncClick = () => {
      if (uiState.action === 'noop') return;
      if (uiState.action === 'flush_pending') {
        triggerOneClickPendingFlush();
        return;
      }
      if (uiState.action === 'force_sync' && user && !user.isLocal && typeof window.forceCloudSyncNow === 'function') {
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
  renderCloudStatusBanner();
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

async function readDocViaRestFallback(docId, timeoutMs = CLOUD_REST_TIMEOUT_MS, cachedToken = '', _retriedAuth = false) {
  if (!docId || !navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK || !auth.currentUser || typeof fetch !== 'function') {
    return null;
  }
  const projectId = (firebaseConfig && firebaseConfig.projectId) || '';
  if (!projectId) return null;
  let token = String(cachedToken || '');
  if (!token) {
    try {
      token = await withCloudTimeout(auth.currentUser.getIdToken(_retriedAuth), 6000);
    } catch (e) {
      return null;
    }
  }
  if (!token) return null;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : 0;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/items/${encodeURIComponent(String(docId))}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token },
      signal: ctrl ? ctrl.signal : undefined
    });
    if (res.status === 401 && !_retriedAuth) {
      return await readDocViaRestFallback(docId, timeoutMs, '', true);
    }
    if (res.status === 404) {
      return {
        id: String(docId),
        exists: () => false,
        data: () => undefined,
        metadata: { fromCache: false }
      };
    }
    if (res.status === 429) {
      const qErr = new Error('Firestore quota exceeded');
      qErr.code = 'resource-exhausted';
      throw qErr;
    }
    if (res.status === 403) {
      const pErr = new Error('Firestore permission denied');
      pErr.code = 'permission-denied';
      throw pErr;
    }
    if (!res.ok) return null;
    const raw = await res.json();
    const decoded = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.decodeFirestoreRestDocument === 'function')
      ? KirokuEngine.decodeFirestoreRestDocument(raw)
      : {};
    return {
      id: String(docId),
      exists: () => true,
      data: () => decoded,
      metadata: { fromCache: false }
    };
  } catch (err) {
    if (err && (err.code === 'resource-exhausted' || err.code === 'permission-denied')) throw err;
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function readDocsViaRestQuery(uid, timeoutMs = CLOUD_REST_TIMEOUT_MS, cachedToken = '', _retriedAuth = false) {
  if (!uid || !navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK || !auth.currentUser || typeof fetch !== 'function') {
    return null;
  }
  const projectId = (firebaseConfig && firebaseConfig.projectId) || '';
  if (!projectId) return null;
  let token = String(cachedToken || '');
  if (!token) {
    try {
      token = await withCloudTimeout(auth.currentUser.getIdToken(_retriedAuth), 6000);
    } catch (e) {
      return null;
    }
  }
  if (!token) return null;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : 0;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents:runQuery`;
    const body = {
      structuredQuery: {
        from: [{ collectionId: 'items' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'userId' },
            op: 'EQUAL',
            value: { stringValue: String(uid) }
          }
        }
      }
    };
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    });
    if (res.status === 401 && !_retriedAuth) {
      return await readDocsViaRestQuery(uid, timeoutMs, '', true);
    }
    if (res.status === 429) {
      const qErr = new Error('Firestore quota exceeded');
      qErr.code = 'resource-exhausted';
      throw qErr;
    }
    if (res.status === 403) {
      const pErr = new Error('Firestore permission denied');
      pErr.code = 'permission-denied';
      throw pErr;
    }
    if (!res.ok) return null;
    const rows = await res.json();
    const docs = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.decodeFirestoreRestQueryResponse === 'function')
      ? KirokuEngine.decodeFirestoreRestQueryResponse(rows)
      : [];
    return { docs, metadata: { fromCache: false } };
  } catch (err) {
    if (err && (err.code === 'resource-exhausted' || err.code === 'permission-denied')) throw err;
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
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
  if (window._accountDeletionInProgress) return;
  if (!user || user.isLocal || !effUid || !navigator.onLine || window.__FIREBASE_OFFLINE_FALLBACK || isCloudQuotaBlocked() || !auth.currentUser) return;
  if (sessionToken !== _cloudSessionToken || _activeCloudSessionUid !== effUid) return;

  if (_resumeReconcileInFlight) {
    // Не теряем событие online/visible, если оно пришло во время предыдущего прохода
    _resumeReconcileQueued = { effUid, sessionToken, reason, hiddenDurationMs };
    return;
  }

  const pendingCounts = getUnsyncedPendingCounts();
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
  }
}
function markInitialCloudSyncBlocked(uid) {
  if (!uid) return;
  if (_initialCloudSyncDoneUid !== uid) _initialCloudSyncBlockedUid = uid;
}
function isExplicitEmptyDeletePending(uid) {
  if (!uid) return false;
  try { return localStorage.getItem('explicitEmptyDelete_' + uid) === '1'; } catch (e) { return false; }
}
function setExplicitEmptyDeletePending(uid, flag) {
  if (!uid) return;
  const key = 'explicitEmptyDelete_' + uid;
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

async function saveCollectionChunksToCloud(uid, listToPack, opts = {}) {
  if (window._accountDeletionInProgress) return false;
  if (!uid || !user || user.isLocal || !isChunkStorageEnabled()) return false;
  const itemsArr = Array.isArray(listToPack) ? listToPack : [];

  // Жёсткая защита: пока первичная облачная синхронизация для uid не завершена (или завершилась ошибкой),
  // запрещаем перезаписывать prof_col_* и prof.colCount, чтобы не стереть коллекцию на новом устройстве!
  const syncMeta = getCloudSyncMeta(uid);
  const knownCloudCount = (prof && prof.colCount != null)
    ? Number(prof.colCount)
    : (syncMeta && syncMeta.colCount != null ? Number(syncMeta.colCount) : null);
  const explicitEmptyAllowed = Boolean(opts.explicitEmptyAllowed || window._explicitEmptyAllowed || isExplicitEmptyDeletePending(uid));
  const guard = (typeof KirokuEngine !== 'undefined' && KirokuEngine.canWriteCollectionChunksToCloud)
    ? KirokuEngine.canWriteCollectionChunksToCloud({
        initialCloudSyncDone: isInitialCloudSyncDone(uid),
        initialCloudSyncBlocked: isInitialCloudSyncBlocked(uid),
        localCount: itemsArr.length,
        knownCloudCount,
        explicitEmptyAllowed,
        forceAllowOverwrite: Boolean(opts.forceAllowOverwrite)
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
  if (!opts.skipServerRevCheck && !opts.forceAllowOverwrite) {
    try {
      const pSnap = await readDocResilient(doc(db, 'items', 'prof_' + uid), true, CLOUD_READ_SDK_TIMEOUT_MS);
      const decision = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.evaluateServerRevBeforeChunkWrite === 'function')
        ? KirokuEngine.evaluateServerRevBeforeChunkWrite({
            skipServerRevCheck: Boolean(opts.skipServerRevCheck),
            forceAllowOverwrite: Boolean(opts.forceAllowOverwrite),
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
          if (user && !user.isLocal && user.uid === uid && !window._accountDeletionInProgress) {
            return await saveCollectionChunksToCloud(uid, listToPack, { ...opts, _tokenRefreshedRetry: true });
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
  const latestSyncMeta = getCloudSyncMeta(uid);
  const writeRevState = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.computeCollectionWriteRevState === 'function')
    ? KirokuEngine.computeCollectionWriteRevState({
        nowMs: Date.now(),
        currentColRev: Number(prof?.colRev || latestSyncMeta?.colRev || 0),
        currentClearedRev: Number(prof?.colClearedRev || latestSyncMeta?.colClearedRev || 0),
        localAckClearedRev: Number(latestSyncMeta?.ackClearedRev || 0),
        itemCount: packSnapshot.length,
        explicitEmptyAllowed,
        forceAllowOverwrite: Boolean(opts.forceAllowOverwrite),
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

    const excessChunkIds = new Set();
    for (let oldIdx = chunks.length; oldIdx < prevCount; oldIdx++) {
      excessChunkIds.add(`prof_col_${uid}_${oldIdx}`);
    }
    if (Array.isArray(opts.extraOldChunkDocIds)) {
      opts.extraOldChunkDocIds.forEach(dId => { if (dId) excessChunkIds.add(String(dId)); });
    }
    const excessList = [...excessChunkIds];

    let autoDirtyProf = false;
    if (!opts.extraProfPayload) {
      try { autoDirtyProf = localStorage.getItem('profDirty_' + uid) === '1'; } catch (e) {}
    }
    const effectiveExtraProf = (opts.extraProfPayload && typeof opts.extraProfPayload === 'object')
      ? opts.extraProfPayload
      : (autoDirtyProf ? buildCleanProfPayloadForCloud(uid, false) : null);

    const profMetaUpdate = stripUndefinedDeep({
      ...(effectiveExtraProf || {}),
      kind: 'profile',
      isProfile: true,
      userId: uid,
      colStorageV2: true,
      colChunkCount: chunks.length,
      colChunkRev: revVal,
      colChunkWriter: SESSION_WRITER_ID,
      colRev: revVal,
      colCount: packSnapshot.length,
      ...(nextColClearedRev > 0 ? { colClearedRev: nextColClearedRev } : {}),
      schemaMigratedV4: true
    });
    const profMetaBytes = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.utf8ByteLength === 'function')
      ? KirokuEngine.utf8ByteLength(JSON.stringify(profMetaUpdate))
      : JSON.stringify(profMetaUpdate).length * 2;

    const combineInOneBatch = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.canCombineChunksAndProfileInSingleBatch === 'function')
      ? KirokuEngine.canCombineChunksAndProfileInSingleBatch(chunkBatches, excessList.length, profMetaBytes)
      : false;

    if (combineInOneBatch) {
      // Быстрый атомарный путь: 1 writeBatch (чанки + удаление лишних + prof_${uid}) вместо 2 последовательных round-trip!
      const singleBatch = writeBatch(db);
      (chunkBatches[0] || []).forEach(ch => {
        singleBatch.set(doc(db, 'items', `prof_col_${uid}_${ch.chunkIdx}`), {
          kind: 'profile',
          isProfile: true,
          isColChunk: true,
          userId: uid,
          chunkIdx: ch.chunkIdx,
          chunkTotal: ch.chunkTotal,
          chunkRev: revVal,
          count: ch.count,
          payloadJson: ch.payloadJson
        });
      });
      excessList.forEach(dId => singleBatch.delete(doc(db, 'items', dId)));
      singleBatch.set(doc(db, 'items', 'prof_' + uid), profMetaUpdate, { merge: true });
      await track(singleBatch.commit());
    } else {
      // Многобатчевый путь для очень больших коллекций (>1 батча или >300 лишних чанков)
      for (const batchChunks of chunkBatches) {
        const b = writeBatch(db);
        batchChunks.forEach(ch => {
          b.set(doc(db, 'items', `prof_col_${uid}_${ch.chunkIdx}`), {
            kind: 'profile',
            isProfile: true,
            isColChunk: true,
            userId: uid,
            chunkIdx: ch.chunkIdx,
            chunkTotal: ch.chunkTotal,
            chunkRev: revVal,
            count: ch.count,
            payloadJson: ch.payloadJson
          });
        });
        await track(b.commit());
      }

      let tailDeletes = excessList;
      if (excessList.length > 300) {
        const preDeletes = excessList.slice(0, excessList.length - 300);
        tailDeletes = excessList.slice(excessList.length - 300);
        for (let i = 0; i < preDeletes.length; i += 350) {
          const bDel = writeBatch(db);
          preDeletes.slice(i, i + 350).forEach(dId => bDel.delete(doc(db, 'items', dId)));
          await track(bDel.commit());
        }
      }

      const finalBatch = writeBatch(db);
      tailDeletes.forEach(dId => finalBatch.delete(doc(db, 'items', dId)));
      finalBatch.set(doc(db, 'items', 'prof_' + uid), profMetaUpdate, { merge: true });
      await track(finalBatch.commit());
    }

    prof.colStorageV2 = true;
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
    if (items !== packSnapshot) clearDirtyForList(items);

    const livePendingDeletesNow = getPendingDeletes(uid);
    const hasMidFlightMutations = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.hasUncommittedCollectionMutations === 'function')
      ? KirokuEngine.hasUncommittedCollectionMutations({
          committedIds,
          committedTsMap,
          liveItems: items,
          livePendingDeletes: livePendingDeletesNow,
          committedPendingDeletes
        })
      : (hasStillDirty || livePendingDeletesNow.length > 0);
    if (hasMidFlightMutations) hasStillDirty = true;

    if (hasStillDirty) {
      try { localStorage.setItem('colChunksDirty_' + uid, '1'); } catch (e) {}
    } else {
      try { localStorage.removeItem('colChunksDirty_' + uid); } catch (e) {}
      recordLastCloudSyncTimestamp(uid);
      resetPendingQueueAutoRetry();
    }
    profSaveLocal(true);
    flushLocalItemsNow(items.length === 0 && explicitEmptyAllowed);
    setSync();
    if (hasStillDirty && !isCloudWriteBlocked()) {
      setTimeout(() => {
        if (user && !user.isLocal && user.uid === uid && !isCloudWriteBlocked()) {
          scheduleChunkCloudSync(false);
        }
      }, 400);
    }
    return true;
  } catch (err) {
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
        if (user && !user.isLocal && user.uid === uid && !window._accountDeletionInProgress) {
          return await saveCollectionChunksToCloud(uid, listToPack, { ...opts, _tokenRefreshedRetry: true });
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
  const fetchAll = async (useServer, allowPrefetched) => {
    let usedPrefetched = false;
    const snaps = await Promise.all(
      Array.from({ length: cnt }, (_, idx) => {
        const docId = `prof_col_${uid}_${idx}`;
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
  if (window._accountDeletionInProgress) return Promise.resolve(false);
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
  if (window._accountDeletionInProgress) return;
  if (!user || user.isLocal) return;
  if (!isInitialCloudSyncDone(user.uid) || isInitialCloudSyncBlocked(user.uid)) return;
  const uid = user.uid;
  const syncMeta = getCloudSyncMeta(uid);
  const explicitClear = Boolean(
    items.length === 0
    && (bumpOpts.isExplicitEmptyClear || window._explicitEmptyAllowed || isExplicitEmptyDeletePending(uid))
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
  if (window._accountDeletionInProgress) return Promise.resolve(false);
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
    const cleanProfPayload = buildCleanProfPayloadForCloud(uid, true);
    const profFingerprint = JSON.stringify({ ...cleanProfPayload, lastVisit: 0, colRev: 0, colCount: 0, colClearedRev: 0 });
    if (profFingerprint === _lastSavedProfJson) {
      try { localStorage.removeItem('profDirty_' + uid); } catch (e) {}
      setSync();
      return Promise.resolve(true);
    }
    if (typeof uiT !== 'undefined' && uiT) {
      clearTimeout(uiT);
      uiT = 0;
    }
    _lastSavedProfJson = profFingerprint;
    return track(setDoc(doc(db, 'items', 'prof_' + uid), cleanProfPayload, { merge: true })).then(() => {
      try { localStorage.removeItem('profDirty_' + uid); } catch (e) {}
      profSaveLocal(true);
      recordLastCloudSyncTimestamp(uid);
      if (getUnsyncedPendingCounts().total === 0) resetPendingQueueAutoRetry();
      setSync();
      return true;
    }).catch(e => {
      _lastSavedProfJson = '';
      try { localStorage.setItem('profDirty_' + uid, '1'); } catch (e2) {}
      handleCloudError(e, false);
      return false;
    });
  }
  return Promise.resolve(true);
};

// Очередь и дебаунс сохранения документов в Firestore (устраняет гонки запросов при быстрых кликах подряд)
const _cloudSaveTimers = new Map();
const _cloudSaveChains = new Map();
const _localPendingWrites = new Map();

const cloudSave = it => {
  if (!it || window._accountDeletionInProgress) return Promise.resolve();
  it.updatedAt = Date.now();
  fix(it);
  if (!user || user.isLocal) {
    saveLocalItems();
    setSync();
    return Promise.resolve();
  }
  if (isCloudWriteBlocked()) {
    it.dirty = true;
    if (isChunkStorageEnabled()) {
      try { localStorage.setItem('colChunksDirty_' + user.uid, '1'); } catch (e) {}
    }
    saveLocalItems();
    setSync();
    return Promise.resolve();
  }
  it.dirty = true;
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
        saveLocalItems();
        setSync();
        resolve();
        return;
      }
      const committedUpdatedAt = Number(latestItem.updatedAt || 0);
      const { payload } = prepareTitleForCloud(latestItem, user.uid);
      const prevChain = _cloudSaveChains.get(docId) || Promise.resolve();
      const nextChain = prevChain
        .catch(() => {})
        .then(() => track(setDoc(doc(db, 'items', docId), payload)))
        .then(() => {
          const canClear = (typeof KirokuEngine !== 'undefined' && KirokuEngine.shouldClearDirtyAfterCommit)
            ? KirokuEngine.shouldClearDirtyAfterCommit(latestItem.updatedAt, committedUpdatedAt)
            : Number(latestItem.updatedAt || 0) === committedUpdatedAt;
          if (latestItem.dirty && canClear) {
            delete latestItem.dirty;
            flushLocalItemsNow(false);
          }
          scheduleColRevBump();
          setSync();
        })
        .catch(e => {
          latestItem.dirty = true;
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
  if (window._accountDeletionInProgress) return false;
  if (!user || user.isLocal || isCloudWriteBlocked()) return false;
  const uid = user.uid;
  if (!isInitialCloudSyncDone(uid) || isInitialCloudSyncBlocked(uid)) return false;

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
                prefetchedChunks: syncOpts.prefetchedChunks,
                token: syncOpts.token || '',
                fastRest: Boolean(syncOpts.fastRest || items.length === 0)
              });
            } catch (firstChunkErr) {
              const firstCode = String(firstChunkErr?.code || '').toLowerCase();
              if (firstCode.includes('permission-denied') && auth.currentUser && typeof auth.currentUser.getIdToken === 'function') {
                const freshTok = await withCloudTimeout(auth.currentUser.getIdToken(true), 6000).catch(() => '');
                unpacked = await loadCollectionChunksFromCloud(effUid, chunkCnt, Boolean(force), {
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

        // Если в ответе userId==effUid уже есть чанки prof_col_*, распаковываем их только если набор чанков полный!
        const discoveredChunks = docsList
          .filter(d => d.id.startsWith(`prof_col_${effUid}_`) || Boolean(d.data()?.isColChunk))
          .map(d => d.data());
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
      const expectedRemoteItems = !Boolean(window._explicitEmptyAllowed || isExplicitEmptyDeletePending(effUid))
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
      const explicitEmpty = Boolean(window._explicitEmptyAllowed || isExplicitEmptyDeletePending(effUid));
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
        setTimeout(() => restoreUncertainMatchesFromStorage(), 800);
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
            ? KirokuEngine.buildSpeculativeColdStartDocIds(effUid, 1)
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
      ['colStorageV2', 'colChunkCount', 'colChunkRev', 'colChunkWriter', 'colRev', 'colCount', 'colClearedRev', 'schemaMigratedV4'].forEach(k => {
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
        ? KirokuEngine.buildSpeculativeColdStartDocIds(effUid, 1)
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

  const quotaBlockedNow = isCloudQuotaBlocked();
  const delayMs = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.computeInitialCloudNextDelayMs === 'function')
    ? KirokuEngine.computeInitialCloudNextDelayMs({
        attemptIndex: _initialCloudRetryCount,
        quotaBlockedUntil: cloudQuotaBlockedUntil,
        nowMs: Date.now(),
        delays: INITIAL_CLOUD_RETRY_DELAYS_MS
      })
    : INITIAL_CLOUD_RETRY_DELAYS_MS[Math.min(_initialCloudRetryCount, INITIAL_CLOUD_RETRY_DELAYS_MS.length - 1)];

  if (!quotaBlockedNow) {
    _initialCloudRetryCount++;
  }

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
  if (window._accountDeletionInProgress) return;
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
          setTimeout(() => restoreUncertainMatchesFromStorage(), 800);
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
  const pass = ($('passAuthInput')?.value || '').trim();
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
  window._accountDeletionInProgress = false;
  window._explicitEmptyAllowed = false;
  window._migrationRetriedOnEmpty = false;
  _chunkStorageDenied = false;
  _initialCloudSyncDoneUid = '';
  _initialCloudSyncBlockedUid = '';
  _cloudSyncInFlight = null;
  _initialCloudAttemptInFlight = null;
  _chunkSyncInFlight = null;
  clearTimeout(_chunkSyncTimer);
  _chunkSyncTimer = 0;
  _lastSavedProfJson = '';
  _quotaToastShown = false;
  _cloudBannerDismissedKey = '';
  _cloudEmptyNoticeDismissed = false;
  isInitialCloudLoading = false;
  stopInitialCloudSyncRetries();
  clearTimeout(_colRevBumpTimer);
  if (typeof uncertainMatchesQueue !== 'undefined') uncertainMatchesQueue.length = 0;
  if (typeof selSet !== 'undefined') selSet.clear();
  if (typeof reviewSelSet !== 'undefined') reviewSelSet.clear();
  if ($('reviewItemsBox')) { $('reviewItemsBox').replaceChildren(); $('reviewItemsBox').style.display = 'none'; }
  if ($('favCharsViewBox')) { $('favCharsViewBox').replaceChildren(); $('favCharsViewBox').style.display = 'none'; }
  if ($('favSectionTabs')) $('favSectionTabs').style.display = 'none';
}

async function suspendCloudSyncForAccountDeletion() {
  window._accountDeletionInProgress = true;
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
  await Promise.allSettled([_chunkSyncInFlight, _cloudSyncInFlight, _initialCloudAttemptInFlight].filter(Boolean));
}

function resumeCloudSyncAfterAbortedAccountDeletion(uid) {
  window._accountDeletionInProgress = false;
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
      ? 'Стереть локальную коллекцию и настройки на этом устройстве'
      : 'Стереть локальный кэш этого аккаунта на данном устройстве (для общего ПК/телефона)');
    wipeText.style.cssText = 'flex:1;min-width:0';
    wipeWrap.append(wipeChk, wipeText);

    const statusBox = el('div', 'meta');
    statusBox.id = 'logoutSyncStatus';
    statusBox.style.cssText = 'display:none;font-size:12.5px;line-height:1.45;padding:8px 10px;border-radius:10px;background:rgba(255,255,255,.04);border:1px solid var(--bd)';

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
          statusBox.textContent = '✓ Резервная копия (.json) скачана.';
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
      textEl.textContent = 'Все изменения синхронизированы с облаком.\nЕсли ты на общем устройстве, отметь очистку локального кэша ниже.';
      const syncBtnLook = () => {
        okBtn.textContent = wipeChk.checked ? 'Выйти и стереть кэш' : 'Выйти';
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

let _logoutFlowInFlight = false;
$('logoutBtn').onclick = async () => {
  if (_logoutFlowInFlight) return;
  _logoutFlowInFlight = true;
  try {
    const targetUid = (user && user.uid) ? String(user.uid) : '';
    const isLocalUser = Boolean(!user || user.isLocal);
    const pendingCounts = (!isLocalUser && typeof getUnsyncedPendingCounts === 'function')
      ? getUnsyncedPendingCounts()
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

  // Мгновенно показываем интерфейс из локального IndexedDB/localStorage БЕЗ дублирующего запуска запросов в Firestore
  if (localStorage.getItem('useLocalMode') === '1') {
    document.body.classList.remove('auth-checking');
    startLocalMode();
  } else {
    const cachedUid = localStorage.getItem('lastCloudUid');
    if (cachedUid && !user) {
      document.body.classList.remove('auth-checking');
      hydrateLocalSessionView({
        uid: cachedUid,
        email: localStorage.getItem('lastCloudEmail') || '',
        displayName: localStorage.getItem('lastCloudName') || 'Моя коллекция',
        photoURL: ''
      });
    }
  }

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

  const counts = computed.counts;
  const reviewCount = items.filter(i => i.needsReview && matchesSelectedCategory(i)).length;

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

  const plusBtn = el('button', 'ep-step-btn', '+');
  plusBtn.type = 'button';
  plusBtn.disabled = locked || (total > 0 && curVal >= total);
  plusBtn.title = locked ? 'Смените статус для редактирования' : `Прибавить +1 ${unit}`;
  plusBtn.onclick = e => {
    e.stopPropagation();
    commitChange(curVal + 1);
  };

  ctrl.append(minusBtn, valBtn, plusBtn);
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
let lastGroupedList = [];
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

  const countBadge = el('div', 'fr-count-badge', `📚 ${formatFranchisePartsCountRu(group.count)}`);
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
  bd.append(st2, el('span', 'chip', `📚 ${formatFranchisePartsCountRu(group.count)}`));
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
  const listEl = $('franchiseModalList');
  const badgeEl = $('franchiseModalBadge');
  const kickerEl = $('franchiseModalKicker');
  if (!titleEl || !sumEl || !listEl || !group) return;

  const rawGroupItems = Array.isArray(group.items) ? group.items : (Array.isArray(group.parts) ? group.parts : []);
  const dedupParts = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.deduplicateFranchiseParts === 'function')
    ? KirokuEngine.deduplicateFranchiseParts(rawGroupItems)
    : rawGroupItems;

  const partCountForBadge = Math.max(dedupParts.length, Number(group.partCount || group.count) || 0);
  const scopeInfo = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveFranchiseScopeInfo === 'function')
    ? KirokuEngine.resolveFranchiseScopeInfo({ ...group, partCount: partCountForBadge, parts: dedupParts })
    : { kind: partCountForBadge === 3 ? 'trilogy' : 'franchise', label: partCountForBadge === 3 ? 'Трилогия' : 'Франшиза', count: partCountForBadge };

  if (kickerEl) {
    kickerEl.textContent = '📚 Франшиза';
  }
  if (badgeEl) {
    badgeEl.textContent = scopeInfo.label;
    badgeEl.style.display = 'inline-flex';
  }

  titleEl.textContent = group.title || 'Франшиза';

  sumEl.replaceChildren();
  const addChip = txt => sumEl.append(el('span', 'fr-sum-chip', txt));
  addChip(`${scopeInfo.label} · ${formatFranchisePartsCountRu(partCountForBadge)}`);
  if (group.category) addChip(group.category);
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

  dedupParts.forEach((rawPart, partIdx) => {
    const liveMatch = mode === 'collection'
      ? (getVisibleItems().find(x => String(x.id) === String(rawPart.id)) || null)
      : null;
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
    const titleNode = el('div', 'fr-part-title', `${partIdx + 1}. ${livePart.title}`);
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
    listEl.append(row);
  });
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
    render(false);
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
  if (existingNode && !matches) {
    existingNode.remove();
    lastList = lastList.filter(x => String(x.id) !== String(itemId));
    const visLen = getVisibleItems().length;
    $('countInfo').textContent = `Показано: ${Math.min(currentRenderLimit, lastList.length)} из ${lastList.length} (всего: ${visLen})`;
    if (!lastList.length) render(false);
    refreshOpenFranchiseModal();
    return true;
  }
  if (!existingNode && matches) {
    render(false);
    refreshOpenFranchiseModal();
    return true;
  }
  return false;
}

function render(appendMore = false) {
  const isAppend = appendMore === true;
  const pageSize = getActiveRenderPageSize();
  if (!isAppend) {
    currentRenderLimit = pageSize;
    grid.replaceChildren();
  }
  grid.className = 'grid' + (view === 'list' ? ' list' : '');
  if (typeof syncColSearchClearBtn === 'function') syncColSearchClearBtn();
  if ($('viewBtn')) {
    $('viewBtn').textContent = view === 'list' ? 'Вид: Список' : 'Вид: Сетка';
  }
  const _moreFilterCount = (ongOnly || finOnly ? 1 : 0) + (progFilter !== 'all' ? 1 : 0) + ($('tagFilter')?.value && $('tagFilter').value !== 'Все' ? 1 : 0) + ($('listFilter')?.value && $('listFilter').value !== 'Все' ? 1 : 0);
  if ($('colMoreBtn')) {
    $('colMoreBtn').classList.toggle('has-filter', _moreFilterCount > 0);
    $('colMoreBtn').textContent = _moreFilterCount > 0 ? `Дополнительно (${_moreFilterCount}) ▾` : 'Дополнительно ▾';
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
  if (canGroupFranchises) {
    const grouped = KirokuEngine.groupItemsByFranchise(list);
    const sortedGroups = grouped.groups.slice().sort((a, b) => {
      if (typeof KirokuEngine.compareCollectionItems === 'function') {
        return KirokuEngine.compareCollectionItems(a, b, so);
      }
      return (Number(b.lastActionAt) || 0) - (Number(a.lastActionAt) || 0);
    });
    lastGroupedList = sortedGroups;
    renderEntries = sortedGroups;
    const shownG = Math.min(currentRenderLimit, sortedGroups.length);
    const frWord = pluralRu(sortedGroups.length, 'франшиза', 'франшизы', 'франшиз');
    const titWord = pluralRu(list.length, 'тайтл', 'тайтла', 'тайтлов');
    $('countInfo').textContent = `Показано: ${shownG} из ${sortedGroups.length} ${frWord} (${list.length} ${titWord}${list.length !== visItems.length ? `, всего: ${visItems.length}` : ''})`;
  } else {
    lastGroupedList = [];
    const visFrCount = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.groupItemsByFranchise === 'function' && visItems.length > 0)
      ? KirokuEngine.groupItemsByFranchise(visItems).totalFranchises
      : 0;
    const frHint = visFrCount > 0 && visFrCount < visItems.length ? `, франшиз: ${visFrCount}` : '';
    $('countInfo').textContent = `Показано: ${Math.min(currentRenderLimit, list.length)} из ${list.length} (всего: ${visItems.length}${frHint})`;
  }

  const xb = $('xfBtn');
  if (xb) {
    // xf теперь отображается в общей полосе чипов #chips вместе с быстрым сбросом всех фильтров
    xb.style.display = 'none';
  }
  renderStatusAndCategoryBanner();
  if (!renderEntries.length) {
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

  const startIdx = isAppend ? Math.max(0, currentRenderLimit - pageSize) : 0;
  const slice = renderEntries.slice(startIdx, currentRenderLimit);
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
  $('colLoadMoreBtn').onclick = () => {
    currentRenderLimit += getActiveRenderPageSize();
    render(true);
  };
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => {
      const totalAvail = lastGroupedList.length ? lastGroupedList.length : lastList.length;
      if (entries[0]?.isIntersecting && totalAvail > currentRenderLimit) {
        currentRenderLimit += getActiveRenderPageSize();
        render(true);
      }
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

// ---------- Модальные окна ----------
let cropDone = null;

// Приоритет модальных окон от самого верхнего к нижнему (по z-index)
const MODAL_STACK_ORDER = ['cropModal', 'dlgModal', 'charPopupModal', 'aboutSiteModal', 'themeModal', 'dataModal', 'profModal', 'sequelsModal', 'statsModal', 'addModal', 'detailModal', 'rndModal', 'franchiseModal'];

function getOpenModalsInStackOrder() {
  const open = MODAL_STACK_ORDER.map(id => $(id)).filter(m => m && m.style.display && m.style.display !== 'none');
  const rndIdx = open.findIndex(m => m.id === 'rndModal' && m.classList.contains('over-dlg'));
  if (rndIdx > 0) {
    const [rndEl] = open.splice(rndIdx, 1);
    const cropIdx = open.findIndex(m => m.id === 'cropModal');
    open.splice(cropIdx >= 0 ? cropIdx + 1 : 0, 0, rndEl);
  }
  return open;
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
  if (m.id === 'rndModal') m.classList.remove('over-dlg');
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
  if (!fromPopState && openList.length > 0 && history.state && history.state.modal) {
    popModalHistorySafely();
  }
};

['closeAddBtn', 'closeDetailBtn', 'closeStatsBtn', 'closeStatsTopBtn', 'closeSequelsBtn', 'closeSequelsTopBtn', 'rndClose', 'closeAboutSiteBtn', 'doneAboutSiteBtn', 'closeFranchiseBtn', 'closeFranchiseTopBtn'].forEach(id => {
  if ($(id)) $(id).onclick = () => closeTopModal(false);
});

const getSiteGithubRepoUrl = () => {
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveGithubRepoUrl === 'function') {
    return KirokuEngine.resolveGithubRepoUrl(window.location, 'https://github.com/Ueste/Kirokucho');
  }
  return 'https://github.com/Ueste/Kirokucho';
};

function syncGithubRepoLinks() {
  const url = getSiteGithubRepoUrl();
  const shortText = url.replace(/^https?:\/\//i, '');
  if ($('aboutGithubLink')) {
    $('aboutGithubLink').href = url;
    $('aboutGithubLink').textContent = `${shortText} ↗`;
  }
  if ($('aboutGithubOpenBtn')) $('aboutGithubOpenBtn').href = url;
  if ($('footerGithubLink')) $('footerGithubLink').href = url;
}
syncGithubRepoLinks();

const openAboutSiteModal = () => {
  syncGithubRepoLinks();
  $('accMenu')?.classList.remove('open');
  if ($('aboutSiteModal')) $('aboutSiteModal').style.display = 'flex';
};
if ($('aboutSiteBtn')) $('aboutSiteBtn').onclick = openAboutSiteModal;
if ($('accAboutBtn')) $('accAboutBtn').onclick = openAboutSiteModal;
if ($('footerAboutBtn')) $('footerAboutBtn').onclick = openAboutSiteModal;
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

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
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

$('inputPoster').oninput = () => { posterValue = $('inputPoster').value.trim(); _bindPosterPreviewImg(); draftSave(); };
$('clearPoster').onclick = () => { setPoster(''); draftSave(); };
$('inputPosterFile').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  const img = new Image(), url = URL.createObjectURL(f);
  img.onload = () => {
    try {
      const dataUrl = compressPosterImageToDataUrl(img, 360, 540, 95000);
      setPoster(dataUrl);
      draftSave();
      toast(`Обложка загружена (${Math.max(1, Math.round(dataUrl.length * 0.75 / 1024))} КБ)`);
    } catch (err) {
      toast('Не удалось обработать картинку.', true);
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  img.onerror = () => { URL.revokeObjectURL(url); toast('Не удалось прочитать картинку.', true); };
  img.src = url; e.target.value = '';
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
const ruJson = async (u, ms = 7000) => { const c = new AbortController(), t = setTimeout(() => c.abort(), ms); try { const r = await fetch(u, {signal: c.signal}); if (!r.ok) { const err = new Error('HTTP ' + r.status); err.status = r.status; throw err; } return await r.json(); } finally { clearTimeout(t); } };

// Троттлинг-очередь для Shikimori (макс. 2 одновременных запроса, интервал >= 260 мс, 1 авто-повтор при 429)
const _shikiQueue = [];
let _shikiActive = 0;
let _shikiLastRunAt = 0;
function _drainShikiQueue() {
  while (_shikiActive < 2 && _shikiQueue.length > 0) {
    const job = _shikiQueue.shift();
    _shikiActive++;
    (async () => {
      try {
        const now = Date.now();
        const waitMs = Math.max(0, (_shikiLastRunAt + 260) - now);
        _shikiLastRunAt = now + waitMs;
        if (waitMs > 0) await ruWait(waitMs);
        const res = await job.fn();
        job.resolve(res);
      } catch (err) {
        job.reject(err);
      } finally {
        _shikiActive--;
        _drainShikiQueue();
      }
    })();
  }
}
function _enqueueShiki(fn) {
  return new Promise((resolve, reject) => {
    _shikiQueue.push({ fn, resolve, reject });
    _drainShikiQueue();
  });
}

// Троттлинг-очередь и кэш для Jikan v4 (строго <= 3 запросов/сек: интервал >= 380 мс, авто-повтор при 429)
const _jikanQueue = [];
let _jikanActive = 0;
let _jikanLastRunAt = 0;
const _jikanRespCache = new Map();
const _jikanInflight = new Map();
function _drainJikanQueue() {
  while (_jikanActive < 2 && _jikanQueue.length > 0) {
    const job = _jikanQueue.shift();
    _jikanActive++;
    (async () => {
      try {
        const now = Date.now();
        const waitMs = Math.max(0, (_jikanLastRunAt + 380) - now);
        _jikanLastRunAt = now + waitMs;
        if (waitMs > 0) await ruWait(waitMs);
        const res = await job.fn();
        job.resolve(res);
      } catch (err) {
        job.reject(err);
      } finally {
        _jikanActive--;
        _drainJikanQueue();
      }
    })();
  }
}
function _enqueueJikan(fn) {
  return new Promise((resolve, reject) => {
    _jikanQueue.push({ fn, resolve, reject });
    _drainJikanQueue();
  });
}
async function _jikanJson(url, ms = 5500) {
  const cached = _jikanRespCache.get(url);
  if (cached && (Date.now() - cached.t) < 300000) return cached.data;
  if (!_hostCircuitBreaker.canTry('api.jikan.moe')) {
    throw new Error('Jikan temporarily paused (cooldown)');
  }
  if (_jikanInflight.has(url)) return _jikanInflight.get(url);
  const prom = _enqueueJikan(async () => {
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const data = await ruJson(url, ms);
        _hostCircuitBreaker.recordSuccess('api.jikan.moe');
        _jikanRespCache.set(url, { t: Date.now(), data });
        if (_jikanRespCache.size > 150) _jikanRespCache.delete(_jikanRespCache.keys().next().value);
        return data;
      } catch (e) {
        lastErr = e;
        if (attempt === 0 && (e?.status === 429 || /429/.test(e?.message || ''))) {
          await ruWait(1250);
          continue;
        }
        if (!e?.status || e.status >= 500 || e.name === 'AbortError') {
          _hostCircuitBreaker.recordFailure('api.jikan.moe');
        }
        break;
      }
    }
    throw lastErr || new Error('Jikan request failed');
  }).finally(() => {
    _jikanInflight.delete(url);
  });
  _jikanInflight.set(url, prom);
  return prom;
}

// Троттлинг-очередь, кэш и прокси-фоллбэк для MangaDex API (работает без ключей и с обходом блокировок в РФ)
const _mangadexQueue = [];
let _mangadexActive = 0;
let _mangadexLastRunAt = 0;
const _mangadexRespCache = new Map();
const _mangadexInflight = new Map();
let _mangadexDirectBlockedUntil = 0;
let _mangadexProxyBlockedUntil = 0;
function _drainMangadexQueue() {
  while (_mangadexActive < 3 && _mangadexQueue.length > 0) {
    const job = _mangadexQueue.shift();
    _mangadexActive++;
    (async () => {
      try {
        const now = Date.now();
        const waitMs = Math.max(0, (_mangadexLastRunAt + 240) - now);
        _mangadexLastRunAt = now + waitMs;
        if (waitMs > 0) await ruWait(waitMs);
        const res = await job.fn();
        job.resolve(res);
      } catch (err) {
        job.reject(err);
      } finally {
        _mangadexActive--;
        _drainMangadexQueue();
      }
    })();
  }
}
function _enqueueMangaDex(fn) {
  return new Promise((resolve, reject) => {
    _mangadexQueue.push({ fn, resolve, reject });
    _drainMangadexQueue();
  });
}
async function _mangadexJson(url, ms = 4200) {
  const cached = _mangadexRespCache.get(url);
  if (cached && (Date.now() - cached.t) < 300000) return cached.data;
  if (Date.now() < _mangadexDirectBlockedUntil && Date.now() < _mangadexProxyBlockedUntil) {
    throw new Error('MangaDex temporarily unavailable (cached)');
  }
  if (_mangadexInflight.has(url)) return _mangadexInflight.get(url);
  const prom = _enqueueMangaDex(async () => {
    const tryProxy = async () => {
      if (Date.now() < _mangadexProxyBlockedUntil) {
        throw new Error('MangaDex proxy temporarily unavailable');
      }
      const proxies = [
        'https://corsproxy.io/?' + encodeURIComponent(url),
        'https://api.allorigins.win/raw?url=' + encodeURIComponent(url)
      ];
      try {
        return await Promise.any(proxies.map(pu => ruJson(pu, 3200)));
      } catch (proxyErr) {
        _mangadexProxyBlockedUntil = Date.now() + 2 * 60 * 1000;
        throw proxyErr;
      }
    };
    let data = null;
    if (Date.now() >= _mangadexDirectBlockedUntil) {
      try {
        data = await ruJson(url, ms);
      } catch (e) {
        if (e?.status === 429) {
          await ruWait(1000);
          try {
            data = await ruJson(url, ms);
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
  }).finally(() => {
    _mangadexInflight.delete(url);
  });
  _mangadexInflight.set(url, prom);
  return prom;
}

let _shikiDirectBlockedUntil = 0;
async function shiki(path) {
  return _enqueueShiki(async () => {
    let lastErr = null;
    if (Date.now() >= _shikiDirectBlockedUntil) {
      for (let attempt = 0; attempt < 2; attempt++) {
        for (const d of SHD) {
          try {
            return await ruJson('https://' + d + path, 6000);
          } catch (e) {
            lastErr = e;
            if (e?.status === 429 || /429/.test(e?.message || '')) break;
          }
        }
        if (attempt === 0) {
          const is429 = lastErr?.status === 429 || /429/.test(lastErr?.message || '');
          if (!is429) break;
          await ruWait(1200);
        }
      }
    }
    // Если прямой доступ к Shikimori заблокирован в РФ без VPN — пробуем через CORS-прокси
    if (!lastErr || (lastErr.status !== 429)) {
      try {
        const target = 'https://shikimori.one' + path;
        const pData = await Promise.any([
          ruJson('https://corsproxy.io/?' + encodeURIComponent(target), 6000),
          ruJson('https://api.allorigins.win/raw?url=' + encodeURIComponent(target), 6000)
        ]);
        _shikiDirectBlockedUntil = Date.now() + 3 * 60 * 1000;
        return pData;
      } catch (proxyErr) {}
    }
    throw lastErr || new Error('Shikimori REST error');
  });
}

const _shikiGqlBlockedHosts = new Map();
function isShikiGraphQLBlockedNow() {
  const now = Date.now();
  return (_shikiGqlBlockedHosts.get('https://shikimori.io/api/graphql') || 0) > now
    && (_shikiGqlBlockedHosts.get('https://shikimori.one/api/graphql') || 0) > now;
}

async function shikiGraphQL(query, variables = {}, extSignal = null) {
  if (isShikiGraphQLBlockedNow()) {
    throw new Error('Shikimori GraphQL temporarily unavailable');
  }
  return _enqueueShiki(async () => {
    if (extSignal && extSignal.aborted) throw new Error('Aborted');
    const now = Date.now();
    const endpoints = ['https://shikimori.io/api/graphql', 'https://shikimori.one/api/graphql']
      .filter(ep => (_shikiGqlBlockedHosts.get(ep) || 0) <= now);
    if (!endpoints.length) throw new Error('Shikimori GraphQL temporarily unavailable');

    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      let hit429 = false;
      for (const ep of endpoints) {
        if (extSignal && extSignal.aborted) throw new Error('Aborted');
        const ctrl = new AbortController();
        const onExtAbort = () => ctrl.abort();
        if (extSignal) extSignal.addEventListener('abort', onExtAbort, { once: true });
        const timer = setTimeout(() => ctrl.abort(), 4500);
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
          if (!resp.ok) throw new Error('HTTP ' + resp.status);
          const j = await resp.json();
          if (j.errors && !j.data) throw new Error(j.errors[0]?.message || 'Shikimori GraphQL error');
          return j.data || {};
        } catch (e) {
          lastErr = e;
          if (extSignal && extSignal.aborted) throw e;
          if (e?.status === 429 || e?.isRateLimit) {
            hit429 = true;
            break;
          } else {
            const isTimeout = e && e.name === 'AbortError';
            const blockMs = ep.includes('shikimori.one') ? 5 * 60 * 1000 : (isTimeout ? 45 * 1000 : 2 * 60 * 1000);
            _shikiGqlBlockedHosts.set(ep, Date.now() + blockMs);
          }
        } finally {
          clearTimeout(timer);
          if (extSignal) extSignal.removeEventListener('abort', onExtAbort);
        }
      }
      if (hit429 && attempt === 0) {
        if (extSignal && extSignal.aborted) throw new Error('Aborted');
        await ruWait(1200);
        continue;
      }
      break;
    }
    throw lastErr || new Error('Shikimori GraphQL error');
  });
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
let ruWarned = false, ruBusy = false;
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
async function wdBatch(mals, prop) {
  const q = `SELECT ?m ?l ?a WHERE { VALUES ?m { ${mals.map(m => `"${m}"`).join(' ')} } ?i wdt:${prop} ?m . OPTIONAL { ?i rdfs:label ?l FILTER(LANG(?l)="ru") } OPTIONAL { ?a schema:about ?i; schema:isPartOf <https://ru.wikipedia.org/> } }`;
  const j = await ruJson('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), 9000), out = {};
  j.results.bindings.forEach(b => { out[b.m.value] = {ru: b.l ? b.l.value : '', wiki: b.a ? decodeURIComponent(b.a.value.split('/wiki/')[1] || '') : ''}; }); return out;
}
const ruWikiDesc = async t => (await ruJson('https://ru.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(t), 6000)).extract || '';
async function ruToEn(q, type = '') {
  const s = await ruJson('https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&origin=*&language=ru&uselang=ru&type=item&limit=10&search=' + encodeURIComponent(q), 5500);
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
  const e = await ruJson('https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&origin=*&props=labels&languages=en&ids=' + c.id, 5500);
  return e.entities?.[c.id]?.labels?.en?.value || '';
}
async function ruTitles(kind, mals) {
  const out = {};
  const cleanIds = [...new Set((mals || []).map(Number).filter(n => n > 0))];
  if (!cleanIds.length) return out;
  try {
    const field = kind === 'animes' ? 'animes' : 'mangas';
    const q = `query($ids:String,$limit:PositiveInt){${field}(ids:$ids,limit:$limit){id malId name russian poster{originalUrl mainUrl}}}`;
    for (let i = 0; i < cleanIds.length; i += 50) {
      const slice = cleanIds.slice(i, i + 50);
      const data = await shikiGraphQL(q, { ids: slice.join(','), limit: slice.length });
      (data?.[field] || []).forEach(x => {
        const mid = Number(x.malId || x.id);
        if (mid && x.russian) out[mid] = x.russian;
      });
    }
  } catch (e) {
    try {
      for (let i = 0; i < cleanIds.length; i += 50) {
        (await shiki(`/api/${kind}?ids=${cleanIds.slice(i, i + 50).join(',')}&limit=50`)).forEach(x => {
          if (x.russian) out[x.id] = x.russian;
        });
      }
    } catch (e2) {}
  }
  const miss = cleanIds.filter(m => !out[m]);
  if (miss.length) { try { const w = await wdBatch(miss, WDP[kind]); miss.forEach(m => { if (w[m] && hasRu(w[m].ru)) out[m] = w[m].ru; }); } catch (e) {} }
  return out;
}
function ruFull(r) {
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
          if (Number(x.volumes) > 0 && !r.vols) r.vols = Number(x.volumes);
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
async function ruPreview(r) {
  if (!r) return;
  if (r.tmdb && typeof tmdbInfo === 'function') {
    const needsTmdb = !r.author || !r.studio || !r.trailerId || !r.dur || (r.category === 'Сериал' && (!r.eps || !r.seasons));
    if (needsTmdb) {
      try {
        const info = await tmdbInfo(r);
        Object.assign(r, info);
        r.ruDone = 1;
        if (rndR === r) {
          if (typeof formatRndMetaLine === 'function') $('rndMeta').textContent = formatRndMetaLine(r);
          $('rndCredits').textContent = [r.author && 'Режиссёр: ' + r.author, r.studio && 'Студия: ' + r.studio, r.countries && 'Страна: ' + r.countries, r.cast && 'В ролях: ' + r.cast].filter(Boolean).join('  •  ');
          if (r.desc) $('rndDesc').textContent = r.desc;
          if (typeof rndTagChips === 'function') rndTagChips(r);
        }
      } catch (e) {}
    }
    return;
  }
  if (r.ruDone) return;
  if (!['AniList', 'Jikan', 'MangaDex', 'Shikimori'].includes(r.src)) return;
  if (!r.desc) $('rndDesc').textContent = 'Загружаю описание на русском…';
  else if (!hasRu(r.desc)) $('rndDesc').textContent = 'Перевожу на русский…';
  await ruFull(r);
  if (rndR === r) {
    renderCollapsibleAltTitlesUI($('rndTitle'), $('rndNames'), r, null, { preserveExpanded: true });
    if (typeof formatRndMetaLine === 'function') $('rndMeta').textContent = formatRndMetaLine(r);
    $('rndDesc').textContent = r.desc || 'Описание отсутствует.';
    $('rndCredits').textContent = [r.author && 'Автор: ' + r.author, r.studio && 'Студия: ' + r.studio, r.source && 'Источник: ' + r.source].filter(Boolean).join('  •  ');
    if (typeof rndTagChips === 'function') rndTagChips(r);
  }
}
const getRuCacheKey = r => (SHK[r.category] || 'media') + '_' + (r.mal || r.aniId || r.tmdb || ruN(r.title));
const ruSet = (c, ru) => {
  const r = c._r;
  r.ruTitle = 1;
  if (!ru) return;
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
  if (!r || r.ruDescDone) return;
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
  })();
  return r._descTranslating;
}

async function ruCards() {
  const allCards = [...cgGrid.children].filter(c => c._r);
  allCards.forEach(c => {
    const tKey = getRuCacheKey(c._r);
    if (!hasRu(c._r.title) && RUC['t_' + tKey] && hasRu(RUC['t_' + tKey])) {
      ruSet(c, RUC['t_' + tKey]);
    }
    const dKey = 'd_' + tKey;
    if (RUC[dKey] && hasRu(RUC[dKey])) ruSetDesc(c, RUC[dKey]);
  });

  const cards = allCards.filter(c => c._r.mal && SHK[c._r.category] && !c._r.ruTitle);
  const key = c => SHK[c._r.category] + c._r.mal;
  cards.filter(c => RUC[key(c)]).forEach(c => ruSet(c, RUC[key(c)]));
  for (const kind of ['animes', 'mangas', 'ranobe']) {
    const grp = cards.filter(c => !c._r.ruTitle && SHK[c._r.category] === kind);
    if (!grp.length) continue;
    try {
      const t = await ruTitles(kind, [...new Set(grp.map(c => c._r.mal))]);
      let addedNew = false;
      grp.forEach(c => {
        const ru = t[c._r.mal];
        if (ru && RUC[kind + c._r.mal] !== ru) addedNew = true;
        if (ru) RUC[kind + c._r.mal] = ru;
        ruSet(c, ru);
      });
      saveRuCacheLocal();
    } catch (e) {}
  }
}

const spl = v => (v || '').split(',').map(x => x.trim()).filter(Boolean);


// ---- Темы и цвета оформления
const THEMES = [['', '🌌 Стекло'], ['black', '⬛ Чёрная'], ['white', '⬜ Белая'], ['neon', '🌸 Неон'], ['mocha', '☕ Мокко']];
const ACC = [['#8b5cf6', '#c084fc'], ['#e0245e', '#ff86ad'], ['#0d7d73', '#5eead4'], ['#c2410c', '#fbbf24'], ['#0369a1', '#7dd3fc']];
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
  if (window._accountDeletionInProgress) return;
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
    const themeColors = { white: '#f4f5f8', black: '#000000', neon: '#090812', mocha: '#14110f', '': '#0f1115' };
    metaTheme.setAttribute('content', themeColors[t] || '#0f1115');
  }
  [...$('accTh').children].forEach(b => b.classList.toggle('on', b.dataset.t === t));
  if ($('accThHint') && window.KirokuEngine?.getThemeDescriptionHint) {
    $('accThHint').textContent = window.KirokuEngine.getThemeDescriptionHint(t);
  }
  if (!quiet) { prof.theme = t; profSaveLocal(); uiSync(); }
}
THEMES.forEach(([t, n]) => { const b = el('button', null, n); b.type = 'button'; b.dataset.t = t; b.onclick = e => { e.stopPropagation(); setTheme(t); }; $('accTh').append(b); });
try { setTheme(localStorage.getItem('theme') || '', true); } catch (e) {}

function applyAccent() {
  const r = document.documentElement.style, c = prof.customColor;
  if (!c && accIdx() === 0) { ['--ac', '--ach', '--on'].forEach(v => r.removeProperty(v)); return; }
  const [a, h] = c ? [c, mixW(c, 0.3)] : (ACC[accIdx()] || ACC[0]);
  r.setProperty('--ac', a); r.setProperty('--ach', h); r.setProperty('--on', hexL(a) > 0.4 ? '#111' : '#fff');
}
function setAcc(k) { prof.customColor = ''; prof.acc = k; try { localStorage.setItem('acc', k); } catch (e) {} profSaveLocal(); applyAccent(); uiSync(); }
applyAccent();
ACC.forEach(([a], k) => { const b = el('button'); b.type = 'button'; b.style.background = a; b.title = 'Цвет оформления'; b.onclick = e => { e.stopPropagation(); setAcc(k); }; $('accSw').append(b); });

const GRAD = ['linear-gradient(135deg,#6d28d9,#be185d)', 'linear-gradient(135deg,#ff5d8f,#f59e0b)', 'linear-gradient(135deg,#0f766e,#2dd4bf)', 'linear-gradient(135deg,#111827,#4b5563)', 'linear-gradient(135deg,#7c2d12,#f59e0b)', 'linear-gradient(135deg,#1e3a8a,#a78bfa)'];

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
    const curCw = Number(localStorage.getItem('cw') || $('sizeSel')?.value || 190);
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
  document.body.classList.remove('cs-sharp', 'cs-minimal');
  if (settings.cardStyle) document.body.classList.add('cs-' + settings.cardStyle);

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
  const styleHintEl = $('pfCardStyleHint');
  if (styleHintEl && eng?.getProfileCardStyleHint) {
    styleHintEl.textContent = eng.getProfileCardStyleHint($('pfCardStyle')?.value || '');
  }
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
function renderAuthProvidersInProfileModal() {
  const box = $('pfAuthProvidersBox');
  const sec = $('pfAuthProvidersSection');
  if (!box || !sec) return;
  box.replaceChildren();
  const curUser = auth.currentUser;
  if (!user || user.isLocal || !curUser) {
    sec.style.display = 'none';
    return;
  }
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
        await linkWithPopup(auth.currentUser, freshProvider);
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
    const newPass = (passInp.value || '').trim();
    if (!targetEmail || !targetEmail.includes('@')) return toast('Укажи корректный Email', true);
    if (newPass.length < 6) return toast('Пароль должен содержать минимум 6 символов', true);
    savePassBtn.disabled = true;
    try {
      if (hasPassword) {
        await updatePassword(auth.currentUser, newPass);
        toast('Пароль успешно обновлён! Теперь можно входить и через Google, и по почте с паролем.');
      } else {
        const cred = EmailAuthProvider.credential(targetEmail, newPass);
        await linkWithCredential(auth.currentUser, cred);
        toast('Вход по почте и паролю привязан! Теперь оба способа ведут в этот аккаунт.');
      }
      passInp.value = '';
      renderAuthProvidersInProfileModal();
    } catch (e) {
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
                await reauthenticateWithPopup(auth.currentUser, prov);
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
          pass: (passInputEl?.value || '').trim(),
          googleDone
        }));
        if (!confirmed) return;
        if (confirmed.googleDone) {
          reauthed = true;
        } else {
          if (!confirmed.pass) {
            eHint.className = 'auth-email-change-hint err';
            eHint.textContent = 'Нужно ввести текущий пароль или подтвердить через Google.';
            return toast('Введи текущий пароль для подтверждения', true);
          }
          const cred = EmailAuthProvider.credential(emailStr, confirmed.pass);
          await reauthenticateWithCredential(auth.currentUser, cred);
          reauthed = true;
        }
      } else if (hasGoogle) {
        const prov = new GoogleAuthProvider();
        prov.setCustomParameters({ prompt: 'select_account', login_hint: emailStr || undefined });
        await reauthenticateWithPopup(auth.currentUser, prov);
        reauthed = true;
      }

      if (!reauthed && emailStr) {
        return toast('Не удалось подтвердить личность перед сменой почты.', true);
      }

      if (typeof verifyBeforeUpdateEmail !== 'function') {
        throw new Error('Функция подтверждения почты недоступна в офлайн-режиме');
      }
      await verifyBeforeUpdateEmail(auth.currentUser, nextEmail);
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
  $('pfCardStyle').value = pf.cardStyle || '';
  $('pfCustomColor').value = pf.customColor || (ACC[accIdx()] || ACC[0])[0];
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
if ($('pfCardStyle')) $('pfCardStyle').onchange = pfSyncHints;
$('pfCustomColor').oninput = () => { pf.customColor = $('pfCustomColor').value; };
$('pfColReset').onclick = () => { pf.customColor = ''; $('pfCustomColor').value = ACC[0][0]; };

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
    bgAll: $('pfBgAll').checked,
    cardStyle: $('pfCardStyle').value,
    customColor: pf.customColor || ''
  });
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

  // 1) Всегда первой — защищённая системная подборка для ручных тайтлов (без кнопки удаления, но с переименованием)
  const sysPill = el('div', 'folder-pill folder-pill-sys' + (curFilter === SYSTEM_MANUAL_LIST_KEY ? ' active' : ''));
  sysPill.dataset.folderKey = SYSTEM_MANUAL_LIST_KEY;
  const sysMeta = activeProf.manualFolderMeta || (activeProf.listMeta || {})[SYSTEM_MANUAL_LIST_KEY] || {};
  const sysDot = el('span');
  const sysHex = (sysMeta.cn && LCOL[sysMeta.cn]) ? LCOL[sysMeta.cn] : '#38bdf8';
  sysDot.style.cssText = `width:8px;height:8px;border-radius:50%;background:${sysHex};display:inline-block`;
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
    dot.style.cssText = `width:8px;height:8px;border-radius:50%;background:${colHex};display:inline-block`;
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
  });
}

// ---- Подписи полей формы (без поля inputRecBy и inputMyNote)
const LBL = {inputCategory: 'Категория', inputStatus: 'Статус просмотра', inputTitle: 'Название (русское) *', inputTitleEn: 'Английское название', inputRomaji: 'Романдзи (латиница)', inputTitleOrig: 'Оригинальное название', inputAlt: 'Синонимы (через запятую)', inputPoster: 'Ссылка на постер (URL)', inputYear: 'Год выхода', inputRating: 'Моя личная оценка (1–10, необязательно)', inputCompletedAt: 'Дата просмотра / завершения', inputRewatchCount: 'Счётчик пересмотров (раз)', inputExtRating: 'Сторонний рейтинг (0–10)', inputExtSrcSelect: 'Источник рейтинга', inputExtSrc: 'Своя площадка (вручную)', inputAuthor: 'Автор / режиссёр', inputStudio: 'Студия', inputSource: 'Первоисточник', inputTags: 'Жанры и теги (через запятую)', inputLists: 'Подборки (через запятую)', inputEps: 'Серий или глав', inputWatchedEps: 'Просмотрено серий / прочитано глав', inputVols: 'Томов (для манги и ранобэ)', inputDur: 'Минут на серию или фильм', inputDescription: 'Синопсис / описание'};
Object.entries(LBL).forEach(([id, t]) => { const e = $(id); if (!e) return; const w = el('div', 'fld'); e.replaceWith(w); w.append(el('label', null, t), e); });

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
const starPaint = () => [...stars.children].forEach((b, k) => b.classList.toggle('on', k < +$('inputRating').value));
for (let k = 1; k <= 10; k++) { const b = el('button', null, '★'); b.type = 'button'; b.title = 'Оценка ' + k; b.onclick = () => { $('inputRating').value = +$('inputRating').value === k ? '' : k; starPaint(); draftSave(); pvDraw(); }; stars.append(b); }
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
      criteriaActiveInForm = !criteriaActiveInForm;
      cGrid.style.display = criteriaActiveInForm ? 'grid' : 'none';
      toggleBtn.textContent = criteriaActiveInForm ? '✕ Убрать оценку по 4 критериям (оставить обычную)' : '🎛 Оценить по 4 критериям (Сюжет, Рисовка, Персонажи, Музыка)';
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
  if (fld) fld.style.display = isMovie ? 'none' : '';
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
  setFldLbl('inputEps', isRead ? 'Всего глав' : (c === 'Фильм' ? 'Частей / серий' : 'Всего серий'));
  setFldLbl('inputWatchedEps', isRead ? 'Прочитано глав' : 'Просмотрено серий');
  const o = $('inputOngoing').parentElement; if (o) o.style.display = c === 'Фильм' ? 'none' : '';
  syncInputStatusOptionsForCategory(c);
  syncWatchedEpsFieldInAddModal();
  if ($('addSysTagsPicker') && $('addSysTagsPicker').style.display !== 'none') renderAddSysTagsPicker();
}
$('inputCategory').addEventListener('change', catFields);
$('inputStatus')?.addEventListener('change', syncWatchedEpsFieldInAddModal);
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

let exTok = 0, exP = Promise.resolve();

function openAdd(item) {
  exTok++; exP = Promise.resolve();
  $('formTitle').textContent = item ? 'Редактировать тайтл' : 'Добавить тайтл';
  $('saveNextBtn').style.display = item ? 'none' : '';
  const i = item || {id: '', title: '', category: 'Фильм', status: 'В планах', fav: false, year: '', rating: '', extRating: '', extSrc: '', description: '', titleEn: '', romaji: '', titleOrig: '', alt: '', tags: [], lists: [], author: '', studio: '', source: '', ongoing: false, eps: '', vols: '', dur: '', myNote: '', rewatchCount: 0, completedAt: 0};
  $('editId').value = i.id;
  $('inputTitle').value = i.title;
  $('inputCategory').value = i.category;
  $('inputStatus').value = STATS.includes(i.status) ? i.status : 'Просмотрено/Прочитано';
  $('inputFavHeart').checked = !!i.fav;
  $('inputYear').value = i.year || '';
  $('inputRating').value = i.rating || '';
  $('inputCompletedAt').value = i.completedAt ? new Date(i.completedAt).toISOString().slice(0, 10) : '';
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
  window._editingRecBy = i.recBy || '';
  $('inputAuthor').value = i.author || '';
  $('inputStudio').value = i.studio || '';
  $('inputSource').value = i.source || '';
  $('inputOngoing').checked = !!i.ongoing;
  $('inputKind').value = getMangaSubKind(i) || 'Манга';
  window._afPickedMeta = null;
  $('inputEps').value = i.eps || '';
  if ($('inputWatchedEps')) $('inputWatchedEps').value = num(i.watchedEps) || '';
  $('inputVols').value = i.vols || '';
  $('inputDur').value = i.dur || '';
  if ($('otherTitlesBox') && $('toggleOtherTitlesBtn')) {
    const hasExtraNames = Boolean((i.titleEn || '').trim() || (i.romaji || '').trim() || (i.titleOrig || '').trim() || (i.alt || '').trim());
    $('otherTitlesBox').style.display = hasExtraNames ? 'flex' : 'none';
    $('toggleOtherTitlesBtn').textContent = (hasExtraNames ? '▾ ' : '▸ ') + 'Другие названия (Английское, Романдзи, Оригинальное, Синонимы)';
  }
  setAddFormManualMode(true, false);

  const c = i.criteria || null;
  criteriaActiveInForm = !!c;
  if ($('criteriaSlidersGrid')) {
    $('criteriaSlidersGrid').style.display = criteriaActiveInForm ? 'grid' : 'none';
    if ($('criteriaToggleBtn')) $('criteriaToggleBtn').textContent = criteriaActiveInForm ? '✕ Убрать оценку по 4 критериям (оставить обычную)' : '🎛 Оценить по 4 критериям (Сюжет, Рисовка, Персонажи, Музыка)';
    [['critStory', 'story'], ['critArt', 'art'], ['critChars', 'chars'], ['critMusic', 'music']].forEach(([id, k]) => {
      const v = (c && c[k]) || (num(i.rating) ? Math.round(num(i.rating)) : 8);
      if ($(id)) $(id).value = v;
      if ($(id + 'Val')) $(id + 'Val').textContent = v;
    });
  }

  setPoster(i.poster);
  afHint();
  starPaint();
  catFields();
  pvDraw();
  $('addModal').style.display = 'flex';
}

// ИСПРАВЛЕНИЕ ОШИБКИ №4: Черновик теперь сохраняет и восстанавливает ссылку на постер (posterValue)!
const DF = Object.keys(LBL).concat('inputExtSrc');
const draftClear = () => { try { localStorage.removeItem('draft'); } catch (e) {} };
function draftSave() {
  if ($('editId').value) return;
  const d = {};
  DF.forEach(k => { if ($(k)) { const v = $(k).value; if (v && v.length < 3000) d[k] = v; } });
  if (posterValue && !posterValue.startsWith('data:') && posterValue.length < 4000) d._posterValue = posterValue;
  if (!d.inputTitle) return;
  try { localStorage.setItem('draft', JSON.stringify(d)); } catch (e) {}
}
function draftRestore() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem('draft') || 'null'); } catch (e) {}
  if (!d || !d.inputTitle) return;
  DF.forEach(k => { if (k !== 'inputExtSrcSelect' && d[k] != null && $(k)) $(k).value = d[k]; });
  syncExtSrcSelectFromValue($('inputExtSrc')?.value || '');
  if (d._posterValue) setPoster(d._posterValue);
  starPaint(); catFields(); pvDraw();
  toast('Восстановил несохранённый черновик (включая постер)', false, {label: 'Очистить', fn: () => { draftClear(); openAdd(null); }});
}
$('addModal').addEventListener('input', draftSave);
$('addModal').addEventListener('change', draftSave);
$('closeAddBtn').addEventListener('click', draftClear);
$('openModalBtn').onclick = () => { openAdd(null); draftRestore(); };

function setAddFormManualMode() {
  const manEl = $('manualTitlesSec');
  if (manEl) manEl.style.display = 'flex';
}

['dragover', 'drop'].forEach(ev => $('posterPreview').addEventListener(ev, async e => {
  e.preventDefault(); if (ev !== 'drop') return;
  const f = e.dataTransfer && e.dataTransfer.files[0];
  if (!f || !f.type.startsWith('image/')) return toast('Перетащи сюда картинку (jpg, png, webp)', true);
  try {
    const d = await new Promise((ok, no) => {
      const im = new Image(), url = URL.createObjectURL(f);
      im.onload = () => { try { ok(compressPosterImageToDataUrl(im, 360, 540, 95000)); } catch (err) { no(err); } finally { URL.revokeObjectURL(url); } };
      im.onerror = err => { URL.revokeObjectURL(url); no(err); };
      im.src = url;
    });
    setPoster(d); draftSave();
    toast(`Обложка загружена (${Math.max(1, Math.round(d.length * 0.75 / 1024))} КБ)`);
  } catch (e2) { toast('Не удалось прочитать картинку', true); }
}));

let saving = false, again = false;
$('saveNextBtn').onclick = () => { again = true; $('saveItemBtn').click(); };
$('saveItemBtn').onclick = async () => {
  if (saving) return;
  saving = true;
  try {
    await Promise.race([exP.catch(() => {}), new Promise(r => setTimeout(r, 5000))]);
    const title = $('inputTitle').value.trim(), year = $('inputYear').value, editId = $('editId').value;
    if (!title) return toast('Название обязательно!');
    if (year && (year < 1900 || year > 2100)) return toast('Год должен быть между 1900 и 2100');
    const extNorm = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeExternalRatingInput === 'function')
      ? KirokuEngine.normalizeExternalRatingInput($('inputExtRating').value, $('inputExtSrc').value)
      : { valid: true, rating: String($('inputExtRating').value || '').trim(), source: String($('inputExtSrc').value || '').trim() };
    if (!extNorm.valid) return toast('Сторонний рейтинг должен быть числом от 0 до 10', true);
    const category = $('inputCategory').value;
    const picked = window._afPickedMeta || {};
    const candidateCheck = {
      title,
      titleEn: $('inputTitleEn').value.trim(),
      titleOrig: $('inputTitleOrig').value.trim(),
      alt: $('inputAlt').value.trim(),
      year,
      category,
      aniId: picked.aniId || 0,
      mal: picked.mal || 0,
      tmdb: picked.tmdb || ''
    };
    if (!editId) {
      const dupHit = findDuplicateMatch(candidateCheck, items);
      if (dupHit && !(await uiConfirm(`Тайтл «${dupHit.title}» (${dupHit.year || '—'}, ${dupHit.status}) уже есть в твоей коллекции.\nВсё равно добавить дубликат?`, 'Всё равно добавить'))) return;
    }

    const statusVal = $('inputStatus').value;
    const dateInputVal = $('inputCompletedAt').value;
    const isDoneSt = (statusVal === 'Просмотрено/Прочитано' || statusVal === 'Пересматриваю');
    let completedAtTs = dateInputVal ? new Date(dateInputVal + 'T12:00:00').getTime() : 0;
    if (!completedAtTs && isDoneSt) completedAtTs = Date.now();
    if (!isDoneSt && !dateInputVal) completedAtTs = 0;

    const oldRec = editId ? items.find(x => String(x.id) === String(editId)) : null;
    let finalPoster = posterValue || ($('inputPoster')?.value || '').trim();
    if (finalPoster.startsWith('//')) finalPoster = 'https:' + finalPoster;
    const nowActionTs = Date.now();
    const resolvedId = editId
      ? (oldRec ? oldRec.id : (Number.isFinite(Number(editId)) ? Number(editId) : String(editId)))
      : newId();
    const it = {
      id: resolvedId,
      addedAt: oldRec?.addedAt || (editId ? born(oldRec || {}) : nowActionTs) || nowActionTs,
      updatedAt: nowActionTs,
      lastActionAt: nowActionTs,
      kind: 'title',
      title, category,
      subKind: category === 'Манга' ? $('inputKind').value : '',
      status: statusVal,
      needsReview: false,
      fav: $('inputFavHeart').checked,
      poster: finalPoster,
      year,
      rating: $('inputRating').value,
      completedAt: completedAtTs,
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
      source: $('inputSource').value,
      ongoing: $('inputOngoing').checked,
      tags: parseTags($('inputTags').value),
      lists: stripSystemManualFromLists(parseTags($('inputLists').value)),
      recBy: window._editingRecBy || picked.recBy || '',
      eps: +$('inputEps').value || 0,
      watchedEps: Math.max(0, Math.floor(+$('inputWatchedEps')?.value || 0)),
      vols: +$('inputVols').value || 0,
      dur: +$('inputDur').value || 0,
      aniId: picked.aniId || 0,
      mal: picked.mal || 0,
      tmdb: picked.tmdb || '',
      format: picked.format || '',
      isAdult: Boolean(picked.isAdult),
      isManual: !picked.aniId && !picked.mal && !picked.shikiId && !picked.mdId && !(picked.tmdb && String(picked.tmdb).includes('/')) && !picked.imdbId && (!oldRec || isManualItemEditable(oldRec))
    };
    syncItemProgressOnStatusChange(it, statusVal);

    if (criteriaActiveInForm) {
      it.criteria = {
        story: num($('critStory').value),
        art: num($('critArt').value),
        chars: num($('critChars').value),
        music: num($('critMusic').value)
      };
    } else {
      it.criteria = null;
    }

    if (picked.trailerId) it.trailerId = picked.trailerId;
    const old = oldRec || items.find(x => String(x.id) === String(it.id));
    if (old) {
      ['myNote', 'skipAutoMatch', 'posterFallbacks', 'banner', 'cast', 'endYear', 'endDate', 'releaseStatus', 'upcoming', 'isAnimatedSeries', 'pin', 'seasons', 'seasonsMeta', 'format', 'aniId', 'mal', 'shikiId', 'mdId', 'tmdb', 'imdbId', 'vols', 'trailerId', 'badgeCharImg', 'badgeCharName', '_docId', 'importBatchId', 'importSource', 'isAdult', 'isTmdbAnime', 'origLang', 'originCountry', 'tmdbGenreIds'].forEach(k => {
        if (old[k] && !it[k]) it[k] = old[k];
      });
      if (it.aniId || it.mal || it.shikiId || it.mdId || (it.tmdb && String(it.tmdb).includes('/')) || it.imdbId) {
        it.isManual = false;
      }
    } else if (user && user.uid) {
      it._docId = user.uid + '_' + it.id;
    }

    const k = items.findIndex(x => String(x.id) === String(it.id));
    if (k > -1) items[k] = it; else items.push(it);
    if (editId) {
      refresh();
      const returnTarget = window._editReturnTarget || 'detail';
      window._editReturnTarget = '';
      closeAll(true);
      if (returnTarget === 'fullPage' && $('titlePageView')?.style.display === 'block' && typeof openFullTitlePage === 'function') {
        openFullTitlePage(it, true);
      } else {
        openDetail(it.id);
      }
    } else {
      refresh();
      closeAll(again ? true : false);
    }
    cloudSave(it); flushLocalItemsNow(false); profCloud(true); draftClear();
    if (again && !editId) { toast('Добавлено: ' + it.title); openAdd(null); }
  } finally { saving = false; again = false; }
};

// ИСПРАВЛЕНИЕ ОШИБКИ №2: Итоги года и Капсула времени используют дату просмотра completedAt, если она есть, иначе дату добавления
const born = i => { const v = Number(i.id); return v > 1e14 ? v / 1000 : v > 1e11 && v < 1e13 ? v : 0; };
const toList = () => {
  if (document.body.dataset.pview !== 'collection' && typeof applyMainTabView === 'function') {
    applyMainTabView('collection');
  }
  $('profColWrap').style.display = '';
  $('searchInput').scrollIntoView({behavior: 'smooth'});
};

function detailExtra(id) {
  const i = items.find(x => x.id === id); if (!i) return;
  const box = $('detailExtra'); if (!box) return;
  box.replaceChildren();
  const btn = (t, fn) => { const b = el('button', 'btn btn-s', t); b.type = 'button'; b.onclick = fn; box.append(b); };
  {
    btn(i.pin ? '📌 Открепить' : '📌 Закрепить', () => { i.pin = !i.pin; cloudSave(i); refresh({ onlyList: true }); detailExtra(id); });
    btn('📁＋ В подборку', () => {
      openAddToCollectionModal(i, () => {
        if (String(curId) === String(id)) openDetail(id);
      });
    });
  }

  const simB = el('button', 'btn btn-s', '🔗 Похожие');
  simB.type = 'button';
  const simContainer = el('div', 'chips');
  simContainer.style.width = '100%';
  simContainer.style.display = 'none';
  let simLoaded = false;
  let simExpanded = false;
  simB.onclick = async () => {
    if (simLoaded) {
      simExpanded = !simExpanded;
      simContainer.style.display = simExpanded ? 'flex' : 'none';
      simB.textContent = simExpanded ? '🔗 Похожие ▴' : '🔗 Похожие ▾';
      return;
    }
    simB.disabled = true;
    simB.textContent = '⏳ Ищу похожие…';
    simContainer.style.display = 'flex';
    try {
      await loadSimilarTitlesIntoBox(i, simContainer);
      simLoaded = true;
      simExpanded = true;
      simB.textContent = '🔗 Похожие ▴';
    } finally {
      simB.disabled = false;
    }
  };
  box.append(simB);

  const a = el('a', 'btn btn-s', '📖 В Википедии');
  a.href = 'https://ru.wikipedia.org/w/index.php?search=' + encodeURIComponent(i.title);
  a.target = '_blank'; a.rel = 'noopener';
  box.append(a);
  if (i.recBy) box.append(el('span', 'meta', 'Посоветовал(а): ' + i.recBy));
  box.append(simContainer);
}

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

function openDetail(id) {
  const i = getVisibleItems().find(x => x.id === id) || items.find(x => x.id === id);
  if (!i) return;
  curId = id;
  applyPosterImg($('detailPoster'), i.poster, i);
  renderCollapsibleAltTitlesUI($('detailTitle'), $('detailNames'), i, null);
  const detStLabel = getStatusLabelForCategory(i.status, i.category);
  $('detailStatus').textContent = detStLabel + (i.fav ? ' · ❤ Любимое' : '');
  $('detailStatus').dataset.s = i.status;
  const isMovieDetail = i.category === 'Фильм' || String(i.format || '').toUpperCase() === 'MOVIE' || String(i.tmdb || '').startsWith('movie/');
  let detailDurPending = Boolean(
    !isManualItemEditable(i) && (
      (i.tmdb && String(i.tmdb).startsWith('movie/') && (!num(i.dur) || num(i.dur) === 24))
      || (i.category === 'Аниме' && (i.mal || i.aniId) && isMovieDetail && (!num(i.dur) || num(i.dur) === 24))
    )
  );
  const buildDetailMetaText = () => {
    const curStLbl = getStatusLabelForCategory(i.status, i.category);
    const addStr = formatAddedDateRu(i);
    const compStr = (addStr ? ` • Добавлено в «${curStLbl}»: ${addStr}` : '') + (i.completedAt ? ' • Завершено ' + new Date(i.completedAt).toLocaleDateString('ru-RU') : '');
    const curRelState = getItemReleaseState(i);
    const curRelText = curRelState === 'ongoing' ? ' • ● Онгоинг' : curRelState === 'upcoming' ? ' • Анонс' : ' • Завершён';
    const ongSummary = (curRelState === 'ongoing' && typeof KirokuEngine !== 'undefined' && KirokuEngine.formatOngoingDurationSummary)
      ? KirokuEngine.formatOngoingDurationSummary(i)
      : null;
    const ongNote = ongSummary && ongSummary.shortBadge ? ` • ${ongSummary.shortBadge}` : '';
    const isMov = i.category === 'Фильм' || String(i.format || '').toUpperCase() === 'MOVIE' || String(i.tmdb || '').startsWith('movie/');
    const epsPart = (i.eps && !isMov)
      ? (' • ' + i.eps + (i.category === 'Манга' || i.category === 'Ранобэ' ? ' гл.' : ' эп.'))
      : '';
    const durVal = num(i.dur);
    let durPart = '';
    if (durVal > 0 && !(detailDurPending && isMov && durVal === 24)) {
      const hmStr = (isMov && durVal >= 60 && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatDurationMinsRu === 'function')
        ? ` (${KirokuEngine.formatDurationMinsRu(durVal)})`
        : '';
      durPart = ` • ${durVal} мин${hmStr}`;
    }
    return `${catLabel(i)} • ${i.year || 'Год не указан'}${curRelText}${compStr}${i.seasons > 1 ? ' • ' + i.seasons + ' ' + pluralRu(i.seasons, 'сезон', 'сезона', 'сезонов') : ''}${epsPart}${i.vols ? ' • ' + i.vols + ' ' + pluralRu(i.vols, 'том', 'тома', 'томов') : ''}${durPart}${ongNote}`;
  };
  $('detailMeta').textContent = buildDetailMetaText();

  const cr = $('detailCredits'); cr.replaceChildren();
  [['Автор', 'author'], ['Студия', 'studio'], ['Источник', 'source']].forEach(([lab, k]) => {
    const v = (k === 'source' ? [i.source] : (i[k] || '').split(',').map(x => x.trim())).filter(Boolean);
    if (!v.length) return;
    const row = el('div', 'cr'); row.append(el('span', 'meta', lab + ':'));
    v.forEach(x => {
      const c = el('button', 'chip', x);
      c.type = 'button';
      c.onclick = () => {
        if (typeof openCollectionMetadataFilter === 'function') {
          openCollectionMetadataFilter({ xf: { k, v: x } }, { fromModal: true });
        } else {
          closeAll();
          if ($('searchInput')) $('searchInput').value = '';
          xf = { k, v: x };
          render();
          toList();
        }
      };
      row.append(c);
    });
    cr.append(row);
  });
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.collectExternalIdBadges === 'function') {
    const idBadges = KirokuEngine.collectExternalIdBadges(i);
    if (idBadges.length) {
      const idRow = el('div', 'cr');
      idRow.append(el('span', 'meta', 'ID:'));
      idBadges.forEach(b => {
        const chip = el('button', 'tp-id-chip');
        chip.type = 'button';
        chip.title = `Скопировать ID для поиска (${b.query})`;
        chip.append(el('b', null, b.label + ':'), document.createTextNode(' ' + b.value));
        chip.onclick = async () => {
          const copyVal = b.fullValue || b.value;
          try { await navigator.clipboard.writeText(copyVal); toast(`Скопирован ${b.label} ID: ${copyVal}`); }
          catch (e) { toast(`${b.label} ID: ${copyVal}`); }
        };
        idRow.append(chip);
      });
      cr.append(idRow);
    }
  }

  const ratingTxt = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatTitleRatingLine === 'function')
    ? KirokuEngine.formatTitleRatingLine(i)
    : (() => {
        const parts = [];
        if (num(i.rating) > 0) parts.push(`★ Моя оценка: ${i.rating}/10`);
        if (num(i.extRating) > 0) parts.push(`${parts.length ? '' : '★ '}Рейтинг сообщества: ${i.extRating}${i.extSrc ? ` (${i.extSrc})` : ''}`);
        let txt = parts.join(' | ');
        if (num(i.rating) > 0 && i.criteria) {
          const c = i.criteria;
          txt += ` · [Сюжет: ${c.story} | Рисовка: ${c.art} | Герои: ${c.chars} | Музыка: ${c.music}]`;
        }
        return txt;
      })();
  $('detailRating').textContent = ratingTxt;
  $('detailRating').style.display = ratingTxt ? '' : 'none';

  const tg = $('detailTags'); tg.replaceChildren();
  (i.tags || []).forEach(t => {
    const c = el('button', 'chip', t);
    c.type = 'button';
    c.onclick = () => {
      if (typeof openCollectionMetadataFilter === 'function') {
        openCollectionMetadataFilter({ tag: t.toLowerCase() }, { fromModal: true });
      } else {
        closeAll();
        if ($('searchInput')) $('searchInput').value = '';
        $('tagFilter').value = t.toLowerCase();
        render();
        toList();
      }
    };
    tg.append(c);
  });
  if (isManualItemEditable(i)) {
    const sysName = getManualFolderName();
    const sysChip = el('button', 'chip chip-sys-list', '🔒 ' + sysName);
    sysChip.type = 'button';
    sysChip.title = 'Системная подборка для ручных тайтлов (нажми, чтобы открыть)';
    sysChip.onclick = () => {
      if (typeof openCollectionMetadataFilter === 'function') {
        openCollectionMetadataFilter({ list: SYSTEM_MANUAL_LIST_KEY }, { fromModal: true });
      } else {
        closeAll();
        if ($('searchInput')) $('searchInput').value = '';
        $('listFilter').value = SYSTEM_MANUAL_LIST_KEY;
        syncListFilterActionButtons();
        render();
        renderMyListsFolderBlock();
        toList();
      }
    };
    tg.append(sysChip);
  }
  getUserListsForItem(i).forEach(listName => {
    const chip = el('button', 'chip chip-user-list', '📁 ' + listName);
    chip.type = 'button';
    chip.title = 'Открыть подборку (убрать можно через кнопку «В подборку»)';
    chip.onclick = () => {
      if (typeof openCollectionMetadataFilter === 'function') {
        openCollectionMetadataFilter({ list: listName.toLowerCase() }, { fromModal: true });
      } else {
        closeAll();
        if ($('searchInput')) $('searchInput').value = '';
        $('listFilter').value = listName.toLowerCase();
        syncListFilterActionButtons();
        render();
        renderMyListsFolderBlock();
        toList();
      }
    };
    tg.append(chip);
  });

  const dKeyDetail = 'd_' + getRuCacheKey(i);
  const resolvedDetDesc = (typeof KirokuEngine !== 'undefined' && KirokuEngine.resolveBestTitleDescription)
    ? KirokuEngine.resolveBestTitleDescription(i, null, RUC[dKeyDetail] || '')
    : (i.description || i.desc || RUC[dKeyDetail] || '');
  if (resolvedDetDesc && !i.description) {
    i.description = resolvedDetDesc;
    saveLocalItems();
  }
  $('detailDescription').textContent = resolvedDetDesc || (isManualItemEditable(i) ? 'Описание отсутствует.' : 'Загружаю описание…');
  if (!resolvedDetDesc && !isManualItemEditable(i)) {
    (async () => {
      try {
        const probe = { ...i, desc: '' };
        if (i.tmdb && typeof tmdbInfo === 'function') {
          const info = await tmdbInfo(probe);
          if (info?.desc || info?.description) probe.desc = info.desc || info.description;
        } else if (i.mal || i.aniId || SHK[i.category]) {
          await ruFull(probe);
        }
        const fetched = String(probe.desc || probe.description || '').trim();
        if (fetched) {
          i.description = fetched;
          if (hasRu(fetched)) RUC[dKeyDetail] = fetched;
          saveLocalItems();
          if (String(curId) === String(id) && $('detailDescription')) $('detailDescription').textContent = fetched;
          updateSingleItemCardInDOM(i.id);
        } else if (String(curId) === String(id) && $('detailDescription')) {
          $('detailDescription').textContent = 'Описание отсутствует.';
        }
      } catch (e) {
        if (String(curId) === String(id) && $('detailDescription')) $('detailDescription').textContent = 'Описание отсутствует.';
      }
    })();
  } else if (resolvedDetDesc && !hasRu(resolvedDetDesc)) {
    ruTranslate(resolvedDetDesc).then(tr => {
      if (tr && hasRu(tr)) {
        i.description = tr;
        RUC[dKeyDetail] = tr;
        if (String(curId) === String(id) && $('detailDescription')) $('detailDescription').textContent = tr;
        saveLocalItems();
      }
    }).catch(() => {});
  }

  const ds = $('detailStatusSel');
  ds.style.display = '';
  ds.replaceChildren(...STATS.map(x => new Option(getStatusLabelForCategory(x, i.category), x)));
  ds.value = STATS.includes(i.status) ? i.status : 'Просмотрено/Прочитано';
  ds.onchange = () => {
    i.status = ds.value;
    i.needsReview = false;
    if (i.status === 'Просмотрено/Прочитано' && !i.completedAt) i.completedAt = Date.now();
    else if (i.status === 'В планах') i.completedAt = 0;
    syncItemProgressOnStatusChange(i, i.status);
    const lbl = getStatusLabelForCategory(i.status, i.category);
    $('detailStatus').textContent = lbl + (i.fav ? ' · ❤ Любимое' : '');
    $('detailStatus').dataset.s = i.status;
    renderEpisodeProgressControl($('detailProgressWrap'), i);
    i.lastActionAt = Date.now();
    i.updatedAt = i.lastActionAt;
    cloudSave(i); profCloud(true); refresh({ itemId: i.id }); toast('Статус изменён: ' + lbl);
  };

  renderEpisodeProgressControl($('detailProgressWrap'), i);
  // Ленивая подгрузка и авто-починка метаданных для сериалов, фильмов TMDB и аниме (тип, статус, сезоны, серии, реальная длительность)
  const needsTmdbTvRepair = Boolean(
    i.tmdb && String(i.tmdb).startsWith('tv/') && typeof tmdbInfo === 'function' && (
      !Array.isArray(i.seasonsMeta) || !i.seasonsMeta.length
      || (i.category !== 'Сериал' && i.category !== 'Аниме')
      || num(i.eps) <= 1
      || num(i.dur) === 105
      || num(i.dur) >= 85
      || !i.releaseStatus
    )
  );
  const needsTmdbMovieDurRepair = Boolean(
    !needsTmdbTvRepair && i.tmdb && String(i.tmdb).startsWith('movie/') && typeof tmdbInfo === 'function' && (
      !num(i.dur) || num(i.dur) === 24
    )
  );
  const needsAnimeDurRepair = Boolean(
    !needsTmdbTvRepair && !needsTmdbMovieDurRepair
    && i.category === 'Аниме' && (i.mal || i.aniId) && typeof ruFull === 'function'
    && (!num(i.dur) || (num(i.dur) === 24 && (isMovieDetail || num(i.eps) <= 1)))
  );
  if (needsTmdbTvRepair) {
    tmdbInfo(i).then(info => {
      if (!info || typeof info !== 'object') return;
      let changed = false;
      if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.reconcileTvSeriesItemMetadata === 'function') {
        const rec = KirokuEngine.reconcileTvSeriesItemMetadata(i, info, { mutate: true });
        if (rec && rec.changed) changed = true;
      } else {
        if (Array.isArray(info.seasonsMeta) && info.seasonsMeta.length) { i.seasonsMeta = info.seasonsMeta; changed = true; }
        if (info.seasons && !i.seasons) { i.seasons = info.seasons; changed = true; }
        if (info.eps && num(i.eps) <= 1) { i.eps = info.eps; changed = true; }
        if (info.dur && (!num(i.dur) || num(i.dur) === 105)) { i.dur = info.dur; changed = true; }
      }
      if (Array.isArray(info.tags) && info.tags.length && (!Array.isArray(i.tags) || !i.tags.length)) {
        i.tags = [...info.tags];
        changed = true;
      }
      if (changed) {
        fix(i);
        saveLocalItems();
        if (typeof cloudSave === 'function') cloudSave(i);
        if (String(curId) === String(id)) {
          $('detailMeta').textContent = buildDetailMetaText();
          renderEpisodeProgressControl($('detailProgressWrap'), i);
        }
        updateSingleItemCardInDOM(i.id);
      }
    }).catch(() => {});
  } else if (needsTmdbMovieDurRepair) {
    tmdbInfo(i).then(info => {
      detailDurPending = false;
      const dbDur = num(info?.dur);
      let changed = false;
      if (dbDur > 0 && ((typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.shouldReplaceItemDurationWithCatalog === 'function')
        ? KirokuEngine.shouldReplaceItemDurationWithCatalog(i, dbDur)
        : (!num(i.dur) || num(i.dur) === 24))) {
        i.dur = dbDur;
        changed = true;
      }
      if (info?.ext && !num(i.extRating)) {
        i.extRating = String(info.ext);
        i.extSrc = 'TMDB';
        changed = true;
      }
      if (changed) {
        fix(i);
        saveLocalItems();
        if (typeof cloudSave === 'function') cloudSave(i);
        updateSingleItemCardInDOM(i.id);
      }
      if (String(curId) === String(id)) {
        $('detailMeta').textContent = buildDetailMetaText();
        const nextRatingTxt = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatTitleRatingLine === 'function')
          ? KirokuEngine.formatTitleRatingLine(i)
          : $('detailRating').textContent;
        $('detailRating').textContent = nextRatingTxt;
        $('detailRating').style.display = nextRatingTxt ? '' : 'none';
      }
    }).catch(() => {
      detailDurPending = false;
      if (String(curId) === String(id)) $('detailMeta').textContent = buildDetailMetaText();
    });
  } else if (needsAnimeDurRepair) {
    const probe = { ...i };
    ruFull(probe).then(() => {
      detailDurPending = false;
      const dbDur = num(probe.dur);
      let changed = false;
      if (dbDur > 0 && ((typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.shouldReplaceItemDurationWithCatalog === 'function')
        ? KirokuEngine.shouldReplaceItemDurationWithCatalog(i, dbDur)
        : (!num(i.dur) || num(i.dur) === 24))) {
        i.dur = dbDur;
        changed = true;
      }
      if (changed) {
        fix(i);
        saveLocalItems();
        if (typeof cloudSave === 'function') cloudSave(i);
        updateSingleItemCardInDOM(i.id);
      }
      if (String(curId) === String(id)) {
        $('detailMeta').textContent = buildDetailMetaText();
      }
    }).catch(() => {
      detailDurPending = false;
      if (String(curId) === String(id)) $('detailMeta').textContent = buildDetailMetaText();
    });
  }

  const favB = $('detailFavToggleBtn');
  const rewB = $('detailRewatchPlusBtn');
  const rewMinB = $('detailRewatchMinusBtn');
  const syncDetailQuickState = () => {
    const lbl = getStatusLabelForCategory(i.status, i.category);
    $('detailStatus').textContent = lbl + (i.fav ? ' · ❤ Любимое' : '');
    $('detailStatus').dataset.s = i.status;
    if (ds) ds.value = STATS.includes(i.status) ? i.status : 'Просмотрено/Прочитано';
    $('detailMeta').textContent = buildDetailMetaText();
    const isReadItem = isReadCategory(i.category);
    if (favB) favB.textContent = i.fav ? '❤ В любимом' : '🤍 В любимое';
    if (rewB) rewB.textContent = `🔁 ${isReadItem ? 'Перечитано' : 'Пересмотрено'}: ${num(i.rewatchCount)} раз (+1)`;
    if (rewMinB) rewMinB.style.display = num(i.rewatchCount) > 0 ? '' : 'none';
    renderEpisodeProgressControl($('detailProgressWrap'), i);
  };

  // Отдельная кнопка-сердечко «Любимое» (при добавлении в Любимое тайтл автоматически становится просмотренным/прочитанным)
  if (favB) {
    favB.style.display = '';
    favB.textContent = i.fav ? '❤ В любимом' : '🤍 В любимое';
    favB.onclick = () => {
      i.fav = !i.fav;
      if (i.fav && i.status !== 'Просмотрено/Прочитано' && i.status !== 'Пересматриваю') {
        i.status = 'Просмотрено/Прочитано';
        if (!i.completedAt) i.completedAt = Date.now();
        syncItemProgressOnStatusChange(i, i.status);
      }
      i.lastActionAt = Date.now();
      i.updatedAt = i.lastActionAt;
      cloudSave(i); profCloud(true); refresh({ itemId: i.id }); syncDetailQuickState();
      toast(i.fav ? `Добавлено в «❤ Любимое» и «${getStatusLabelForCategory(i.status, i.category)}»!` : 'Убрано из «❤ Любимое»');
    };
  }

  // Счётчик повторных просмотров/прочтений (+1, -1, откат и возврат прежнего статуса и прогресса)
  if (rewB) {
    const isReadItem = isReadCategory(i.category);
    rewB.style.display = '';
    rewB.textContent = `🔁 ${isReadItem ? 'Перечитано' : 'Пересмотрено'}: ${num(i.rewatchCount)} раз (+1)`;
    rewB.onclick = () => {
      const prevCount = num(i.rewatchCount);
      const prevSt = i.status;
      const prevWatched = num(i.watchedEps);
      const prevCompAt = num(i.completedAt);
      i.rewatchCount = prevCount + 1;
      if (i.status !== 'Просмотрено/Прочитано' && i.status !== 'Пересматриваю') {
        i.prevStBeforeRewatch = prevSt;
        i.status = 'Просмотрено/Прочитано';
        if (!i.completedAt) i.completedAt = Date.now();
        syncItemProgressOnStatusChange(i, i.status);
      }
      i.lastActionAt = Date.now();
      i.updatedAt = i.lastActionAt;
      cloudSave(i); profCloud(true); refresh({ itemId: i.id }); syncDetailQuickState();
      toast(`${isReadItem ? 'Перечитано раз' : 'Пересмотров'}: ${i.rewatchCount}`, false, {
        label: '↩ Отменить',
        fn: () => {
          i.rewatchCount = prevCount;
          if (i.prevStBeforeRewatch) { i.status = i.prevStBeforeRewatch; delete i.prevStBeforeRewatch; }
          else { i.status = prevSt; }
          i.watchedEps = prevWatched;
          i.completedAt = prevCompAt;
          cloudSave(i); profCloud(true); refresh({ itemId: i.id });
          if (String(curId) === String(id)) syncDetailQuickState();
        }
      });
    };
  }
  if (rewMinB) {
    rewMinB.style.display = num(i.rewatchCount) > 0 ? '' : 'none';
    rewMinB.onclick = () => {
      const prevCount = num(i.rewatchCount);
      if (prevCount <= 0) return;
      i.rewatchCount = prevCount - 1;
      cloudSave(i); profCloud(true); refresh({ itemId: i.id }); syncDetailQuickState();
      toast(`Пересмотров уменьшено: ${i.rewatchCount}`);
    };
  }

  $('deleteItemBtn').style.display = '';
  const isManualItem = isManualItemEditable(i);
  const isUnlinkedItem = Boolean(
    isManualItem
    || (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.hasExternalCatalogIdPure === 'function'
      ? !KirokuEngine.hasExternalCatalogIdPure(i)
      : (typeof hasExternalCatalogId === 'function' ? !hasExternalCatalogId(i) : false))
  );
  const bindBtn = $('bindToBaseBtn');
  if (bindBtn) {
    bindBtn.style.display = '';
    bindBtn.textContent = isUnlinkedItem ? '🔗 Привязать к базе' : '🔄 Перепривязать';
    bindBtn.className = isUnlinkedItem ? 'btn' : 'btn btn-s';
    bindBtn.title = isUnlinkedItem
      ? 'Найти официальный тайтл в базе и подгрузить постер и описание'
      : 'Выбрать другой тайтл из базы, если подтянулись неверные обложка или описание';
  }
  $('editItemBtn').style.display = isManualItem ? '' : 'none';

  detailExtra(id);
  const charsSec = $('detailCharsSec');
  if (charsSec) {
    charsSec.style.display = 'block';
    const hintBtn = el('button', 'chars-fullpage-hint');
    hintBtn.type = 'button';
    hintBtn.innerHTML = '<span>👤 Персонажи, сэйю, трейлер и франшиза доступны на полной странице тайтла</span><span>Открыть →</span>';
    hintBtn.onclick = () => {
      if (typeof openFullTitlePage === 'function') openFullTitlePage(i);
    };
    charsSec.replaceChildren(hintBtn);
  }
  $('detailModal').style.display = 'flex';
}



if ($('bindToBaseBtn')) {
  $('bindToBaseBtn').onclick = () => {
    const i = items.find(x => String(x.id) === String(curId));
    if (!i || typeof openSingleItemMatchPickerModal !== 'function') return;
    openSingleItemMatchPickerModal(i, null, bindRes => {
      const target = bindRes && bindRes.targetItem ? bindRes.targetItem : items.find(x => String(x.id) === String(i.id));
      if (target && $('detailModal') && $('detailModal').style.display !== 'none') {
        openDetail(target.id);
      }
    });
  };
}
$('editItemBtn').onclick = () => {
  const i = items.find(x => String(x.id) === String(curId));
  if (!i || !isManualItemEditable(i)) return;
  window._editReturnTarget = 'detail';
  closeAll(true);
  openAdd(i);
};
$('deleteItemBtn').onclick = async () => {
  if (!(await uiConfirm('Точно удалить этот тайтл из коллекции?', 'Удалить', true))) return;
  const id = curId; closeAll(); removeItem(id, true);
};