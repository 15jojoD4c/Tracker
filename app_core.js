// @ts-check
// === ЧАСТЬ 1A: Базовое ядро, утилиты, диалоги, состояние и локальное хранилище (app_core.js) ===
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

const _jikanPosterCache = new Map();
const _tmdbPosterCache = new Map();
let _posterReqSeq = 0;

// Один запрос для одновременных обращений. Неудачу не запоминаем, а при
// переполнении вытесняем ссылку, которой дольше всего не пользовались.
function cachedPoster(cache, key, fetchUrl) {
  const now = Date.now();
  const hit = cache.get(key);
  cache.delete(key);
  if (hit && now < hit.expires) {
    cache.set(key, hit);
    return hit.promise;
  }
  const promise = Promise.resolve().then(fetchUrl).then(url => {
    return isValidPosterUrl(url) ? url : '';
  }).catch(() => '').then(url => {
    if (!url && cache.get(key)?.promise === promise) cache.delete(key);
    return url;
  });
  cache.set(key, { promise, expires: now + 30 * 60 * 1000 });
  if (cache.size > 256) cache.delete(cache.keys().next().value);
  return promise;
}

async function _fetchJikanPoster(malId, category) {
  const idNum = Number(malId);
  if (!idNum || idNum <= 0) return '';
  const ep = category === 'Аниме' ? 'anime' : 'manga';
  return cachedPoster(_jikanPosterCache, ep + '_' + idNum, async () => {
    const j = await _jikanJson('https://api.jikan.moe/v4/' + ep + '/' + idNum, 6000);
    const images = j?.data?.images;
    return images?.jpg?.large_image_url || images?.jpg?.image_url || images?.webp?.large_image_url;
  });
}

async function _fetchTmdbFreshPoster(tmdbId) {
  const rawId = String(tmdbId || '').trim();
  if (!/^(movie|tv)\/\d+$/i.test(rawId)) return '';
  if (typeof fetchTmdbJson !== 'function' || typeof getActiveTmdbKey !== 'function') return '';
  return cachedPoster(_tmdbPosterCache, rawId, async () => {
    const k = getActiveTmdbKey();
    const d = await fetchTmdbJson('https://api.themoviedb.org/3/' + rawId + '?api_key=' + encodeURIComponent(k) + '&language=ru-RU', 5500);
    return d?.poster_path ? ('https://image.tmdb.org/t/p/w342' + d.poster_path) : '';
  });
}

// Предпочитаемое зеркало картинок TMDB в текущей сессии и между перезапусками (автоматически выбирается при недоступности wsrv.nl/image.tmdb.org)
const TMDB_IMG_MIRROR_STORAGE_KEY = 'kiroku_tmdb_img_mirror_v1';
const _allowedTmdbImgHosts = (typeof KirokuEngine !== 'undefined' && Array.isArray(KirokuEngine.TMDB_IMAGE_MIRROR_HOSTS))
  ? KirokuEngine.TMDB_IMAGE_MIRROR_HOSTS
  : ['imagetmdb.com', 'imagetmdb.cub.red', 'nl.imagetmdb.com', 'imagetmdb.cub.black', 'imagetmdb.cubnotrip.top'];

const _tmdbImgMirrorMonitor = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.createTmdbMirrorHealthMonitor === 'function')
  ? KirokuEngine.createTmdbMirrorHealthMonitor({
      routes: ['wsrv.nl', ..._allowedTmdbImgHosts].map(id => ({ id })),
      preferredId: ''
    })
  : {
      setRoutes: () => {},
      setPreferredId: () => {},
      chooseBestWorkingId: () => '',
      recordSuccess: () => null,
      recordFailure: () => null,
      getSummary: () => ({ preferredId: '', onlineCount: 0, totalCount: 0, routes: [] })
    };
window._tmdbImgMirrorMonitor = _tmdbImgMirrorMonitor;

let _preferredTmdbImgHost = (() => {
  try {
    const lsRaw = localStorage.getItem(TMDB_IMG_MIRROR_STORAGE_KEY);
    const ssRaw = sessionStorage.getItem('kiroku_tmdb_img_host_v1');
    const raw = lsRaw || ssRaw || '';
    if (!raw) return '';
    if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.parseRememberedTmdbMirrorEntry === 'function') {
      const parsed = KirokuEngine.parseRememberedTmdbMirrorEntry(raw, _allowedTmdbImgHosts);
      if (parsed && parsed.id) {
        _tmdbImgMirrorMonitor.setPreferredId(parsed.id, parsed);
        return parsed.id;
      }
      return '';
    }
    const saved = String(raw).trim().toLowerCase();
    return _allowedTmdbImgHosts.includes(saved) ? saved : '';
  } catch (e) {
    return '';
  }
})();
let _wsrvTmdbFailCount = 0;
const _hostCircuitBreaker = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.createHostCircuitBreaker === 'function')
  ? KirokuEngine.createHostCircuitBreaker({ failureThreshold: 3, baseCooldownMs: 90 * 1000, maxCooldownMs: 5 * 60 * 1000 })
  : { canTry: () => true, recordFailure: () => ({ blocked: false }), recordSuccess: () => {}, getState: () => ({ blocked: false }) };
window._hostCircuitBreaker = _hostCircuitBreaker;

function _persistPreferredTmdbImgHost(host, latencyMs = 0) {
  const clean = String(host || '').trim().toLowerCase();
  if (!clean || !_allowedTmdbImgHosts.includes(clean)) {
    _preferredTmdbImgHost = '';
    try { localStorage.removeItem(TMDB_IMG_MIRROR_STORAGE_KEY); } catch (e) {}
    try { sessionStorage.removeItem('kiroku_tmdb_img_host_v1'); } catch (e) {}
    return;
  }
  _preferredTmdbImgHost = clean;
  try { sessionStorage.setItem('kiroku_tmdb_img_host_v1', clean); } catch (e) {}
  try {
    const serialized = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.serializeRememberedTmdbMirrorEntry === 'function')
      ? KirokuEngine.serializeRememberedTmdbMirrorEntry({ id: clean, kind: 'mirror', latencyMs, updatedAt: Date.now() })
      : JSON.stringify({ id: clean, kind: 'mirror', latencyMs: Math.round(Number(latencyMs) || 0), updatedAt: Date.now() });
    if (serialized) localStorage.setItem(TMDB_IMG_MIRROR_STORAGE_KEY, serialized);
  } catch (e) {}
}

function _rememberWorkingTmdbImgHost(loadedSrc, latencyMs = 0, forcePersist = false) {
  try {
    const u = new URL(loadedSrc);
    const host = String(u.hostname || '').toLowerCase();
    if (host === 'wsrv.nl') {
      _tmdbImgMirrorMonitor.recordSuccess('wsrv.nl', latencyMs || 1, Date.now(), { promotePreferred: forcePersist });
      return;
    }
    if (_allowedTmdbImgHosts.includes(host)) {
      _tmdbImgMirrorMonitor.recordSuccess(host, latencyMs || 1, Date.now(), { promotePreferred: forcePersist || _wsrvTmdbFailCount >= 1 || !_preferredTmdbImgHost });
      if (forcePersist || _wsrvTmdbFailCount >= 1 || !_preferredTmdbImgHost) {
        _persistPreferredTmdbImgHost(host, latencyMs);
      }
    }
  } catch (e) {}
}

function _recordFailedTmdbImgSrc(failedSrc) {
  try {
    if (!failedSrc || String(failedSrc).startsWith('data:')) return;
    const u = new URL(failedSrc);
    const host = String(u.hostname || '').toLowerCase();
    if (host === 'wsrv.nl' || _allowedTmdbImgHosts.includes(host)) {
      _tmdbImgMirrorMonitor.recordFailure(host, 'Ошибка загрузки изображения');
      if (host === _preferredTmdbImgHost) {
        const nextWorking = _tmdbImgMirrorMonitor.chooseBestWorkingId();
        _persistPreferredTmdbImgHost(_allowedTmdbImgHosts.includes(nextWorking) ? nextWorking : '');
      }
    }
  } catch (e) {}
}

window.probeTmdbImageMirrorsHealth = async (opts = {}) => {
  const timeoutMs = Math.max(1500, Number(opts.timeoutMs) || 3800);
  const testPath = String(opts.testPath || '/t/p/w92/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg');
  const hostsToProbe = ['wsrv.nl', ..._allowedTmdbImgHosts];
  const probeOne = host => new Promise(resolve => {
    const startedAt = Date.now();
    const probeUrl = host === 'wsrv.nl'
      ? ('https://wsrv.nl/?url=' + encodeURIComponent('https://image.tmdb.org' + testPath))
      : (`https://${host}${testPath}`);
    if (typeof Image === 'undefined') {
      resolve({ host, ok: false, latencyMs: 0, error: 'Image API unavailable' });
      return;
    }
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    let done = false;
    const finish = (ok, errText = '') => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      const lat = Math.max(1, Date.now() - startedAt);
      if (ok) {
        _tmdbImgMirrorMonitor.recordSuccess(host, lat, Date.now(), { promotePreferred: false });
      } else {
        _tmdbImgMirrorMonitor.recordFailure(host, errText || 'не отвечает');
      }
      resolve({ host, ok, latencyMs: lat, error: errText });
    };
    const timer = setTimeout(() => finish(false, 'таймаут'), timeoutMs);
    img.onload = () => finish(img.naturalWidth > 0, img.naturalWidth > 0 ? '' : 'пустой ответ');
    img.onerror = () => finish(false, 'ошибка сети');
    img.src = probeUrl;
  });

  const results = await Promise.all(hostsToProbe.map(probeOne));
  const bestMirror = results
    .filter(r => r.ok && _allowedTmdbImgHosts.includes(r.host))
    .sort((a, b) => a.latencyMs - b.latencyMs)[0];
  const wsrvRes = results.find(r => r.host === 'wsrv.nl');
  if (bestMirror && (!wsrvRes?.ok || _preferredTmdbImgHost || _wsrvTmdbFailCount > 0)) {
    _persistPreferredTmdbImgHost(bestMirror.host, bestMirror.latencyMs);
  }
  const fastestOk = results.filter(r => r.ok).sort((a, b) => a.latencyMs - b.latencyMs)[0];
  if (fastestOk) {
    _tmdbImgMirrorMonitor.setPreferredId(fastestOk.host, { latencyMs: fastestOk.latencyMs, updatedAt: Date.now() });
  }
  return _tmdbImgMirrorMonitor.getSummary();
};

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

// Дальние ленивые изображения могут ждать прокрутки дольше сетевого таймаута.
const posterWatches = new WeakMap();
let activePosterWatches = 0;
const posterVisibility = typeof IntersectionObserver === 'undefined' ? null :
  new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      const watch = posterWatches.get(target);
      if (!watch) continue;
      if (!target.isConnected) stopPosterWatch(target);
      else if (isIntersecting) watch.start();
      else watch.pause();
    }
  }, { rootMargin: '600px 0px' });

function stopPosterWatch(img) {
  const watch = posterWatches.get(img);
  if (!watch) return;
  watch.pause();
  posterVisibility?.unobserve(img);
  posterWatches.delete(img);
  if (--activePosterWatches === 0) posterRemoval?.disconnect();
}

// Для ещё не видимой карточки при удалении нет события пересечения.
const posterRemoval = typeof MutationObserver === 'undefined' ? null : new MutationObserver(records => {
  for (const record of records) {
    for (const node of record.removedNodes) {
      if (!(node instanceof Element) || node.isConnected) continue;
      if (node.tagName === 'IMG') stopPosterWatch(node);
      else if (node.childElementCount) node.querySelectorAll('img[data-poster-req-tok]').forEach(stopPosterWatch);
    }
  }
});

function _armPosterStallWatchdog(imgEl, reqTok, raw, itemRef, timeoutMs = 7500) {
  if (!imgEl) return;
  stopPosterWatch(imgEl);
  const src = imgEl.src;
  if (!src || src.startsWith('data:')) return;
  const pause = () => {
    clearTimeout(imgEl._posterStallTimer);
    imgEl._posterStallTimer = 0;
  };
  const start = () => {
    if (imgEl._posterStallTimer) return;
    imgEl._posterStallTimer = setTimeout(() => {
      stopPosterWatch(imgEl);
      if (imgEl.src !== src || imgEl.dataset.posterReqTok !== reqTok || imgEl.dataset.posterFailed === '1') return;
      if (!imgEl.isConnected || (imgEl.complete && imgEl.naturalWidth > 0)) return;
      handlePosterImgError(imgEl, raw, itemRef);
    }, timeoutMs);
  };
  posterWatches.set(imgEl, { start, pause });
  if (++activePosterWatches === 1) posterRemoval?.observe(document.body, { childList: true, subtree: true });
  if (imgEl.loading === 'lazy' && posterVisibility) posterVisibility.observe(imgEl);
  else start();
}

function _finalizePosterFailure(imgEl) {
  if (!imgEl) return;
  stopPosterWatch(imgEl);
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
// Для открытых каталогов доступны зеркала. Личные ссылки остаются на исходном сервере.
// При исчерпании всех CDN-кандидатов -> 4) Jikan v4 (аниме/манга/ранобэ) или TMDB fresh poster (фильмы/сериалы) -> 5) FALL
function handlePosterImgError(imgEl, rawPosterUrl, itemRef) {
  if (!imgEl || imgEl.dataset.posterFailed === '1') return;
  const reqTok = imgEl.dataset.posterReqTok || '';
  stopPosterWatch(imgEl);
  if (imgEl.src && imgEl.src.includes('wsrv.nl')) {
    _hostCircuitBreaker.recordFailure('wsrv.nl');
    if (imgEl.src.includes('image.tmdb.org')) _wsrvTmdbFailCount++;
  }
  if (imgEl.src) _recordFailedTmdbImgSrc(imgEl.src);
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

    const isPublic = KirokuEngine.isPublicCatalogPoster(raw);
    const tmdbChain = isPublic ? _getTmdbMirrorChain(raw) : [];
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

    if (isPublic && step < 1 && /^https?:\/\//i.test(raw) && !currentSrc.includes('wsrv.nl') && _hostCircuitBreaker.canTry('wsrv.nl')) {
      imgEl.dataset.posterStep = '1';
      imgEl.src = 'https://wsrv.nl/?url=' + encodeURIComponent(raw);
      _armPosterStallWatchdog(imgEl, reqTok, raw, itemRef, 6500);
      return;
    }
    if (isPublic && step < 2 && /^https?:\/\//i.test(raw)) {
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
        _armPosterStallWatchdog(imgEl, reqTok, jUrl, itemRef);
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
        _armPosterStallWatchdog(imgEl, reqTok, tUrl, itemRef);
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
  // Для ручной записи пробуем только выбранный постер. Старые резервные
  // ссылки и номера из предпросмотра не должны подменить или вернуть обложку.
  if (itemRef && KirokuEngine.hasManualOrigin(itemRef)) {
    rawPosterUrl = itemRef.poster;
    itemRef = null;
  }
  const reqTok = String(++_posterReqSeq);
  imgEl.dataset.posterReqTok = reqTok;
  delete imgEl.dataset.posterStep;
  delete imgEl.dataset.posterCandIdx;
  delete imgEl.dataset.posterJikanTried;
  delete imgEl.dataset.posterTmdbTried;
  delete imgEl.dataset.posterFailed;
  imgEl.referrerPolicy = 'no-referrer';
  imgEl.decoding = 'async';
  stopPosterWatch(imgEl);
  imgEl.onload = () => {
    stopPosterWatch(imgEl);
    imgEl.classList.add('ld');
    if (imgEl.src && imgEl.src.includes('wsrv.nl')) {
      _hostCircuitBreaker.recordSuccess('wsrv.nl');
      _tmdbImgMirrorMonitor.recordSuccess('wsrv.nl', 1, Date.now(), { promotePreferred: false });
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
        _armPosterStallWatchdog(imgEl, reqTok, jUrl, itemRef);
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
        _armPosterStallWatchdog(imgEl, reqTok, tUrl, itemRef);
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
  window.__appCheckReady = Promise.resolve(window.__initFirebaseAppCheck(app)).catch(() => null);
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
let dlgDone = /** @type {((v: any, keepHistory?: boolean) => void) | null} */ (null);
function dlgOpen(build, okLabel, danger, getVal) {
  return new Promise(res => {
    if (dlgDone) dlgDone(null);
    const m = $('dlgModal'), done = (v, keepHistory = false) => {
      if (dlgDone !== done) return;
      dlgDone = null;
      m?.querySelectorAll('input[type="password"]').forEach(field => {
        if (field instanceof HTMLInputElement) field.value = '';
      });
      if (ok) ok.onclick = null;
      if (cancel) cancel.onclick = null;
      hideModalElement(m, keepHistory);
      res(v);
    };
    dlgDone = done;
    const ok = /** @type {HTMLButtonElement | null} */ ($('dlgOk'));
    const cancel = /** @type {HTMLButtonElement | null} */ ($('dlgCancel'));
    if (ok) { ok.style.display = ''; ok.disabled = false; ok.textContent = okLabel; ok.className = 'btn' + (danger ? ' btn-d' : ''); }
    if (cancel) { cancel.style.display = ''; cancel.disabled = false; }
    build();
    if (ok) ok.onclick = () => done(getVal());
    if (cancel) cancel.onclick = () => done(null);
    if (m) m.style.display = 'flex';
  });
}
const uiConfirm = (msg, okLabel = 'Продолжить', danger = false) => dlgOpen(() => {
  const t = $('dlgTitle'), tx = $('dlgText'), b = $('dlgBody');
  if (t) t.textContent = 'Подтверждение';
  if (tx) tx.textContent = msg;
  if (b) b.replaceChildren();
}, okLabel, danger, () => true).then(v => v === true);
function uiActionConfirm(cfg, /** @type {(() => any) | null} */ onConfirmSync = null) {
  const title = (cfg && cfg.title) || 'Подтверждение';
  const msg = (cfg && cfg.message) || '';
  const okLabel = (cfg && cfg.okLabel) || 'Продолжить';
  const danger = Boolean(cfg && cfg.danger);
  const canProceed = !(cfg && cfg.canProceed === false);
  return dlgOpen(() => {
    const t = $('dlgTitle'), tx = $('dlgText'), b = $('dlgBody'), c = $('dlgCancel');
    if (t) t.textContent = title;
    if (tx) tx.textContent = msg;
    if (b) b.replaceChildren();
    if (c) c.style.display = canProceed ? '' : 'none';
  }, okLabel, danger, () => {
    if (canProceed && typeof onConfirmSync === 'function') {
      try { onConfirmSync(); } catch (e) {}
    }
    return canProceed;
  }).then(v => v === true);
}
function uiPrompt(title, def = '', ph = '', subText = '') {
  let inp = /** @type {HTMLInputElement | null} */ (null);
  return dlgOpen(() => {
    inp = /** @type {HTMLInputElement} */ (el('input'));
    inp.value = def;
    inp.placeholder = ph;
    const t = $('dlgTitle'), tx = $('dlgText'), b = $('dlgBody');
    if (t) t.textContent = title;
    if (tx) tx.textContent = subText || '';
    if (b) b.replaceChildren(inp);
    inp.onkeydown = e => { if (e.key === 'Enter') $('dlgOk')?.click(); };
    setTimeout(() => inp?.focus(), 40);
  }, 'Сохранить', false, () => (inp ? inp.value : ''));
}
function uiListDialog(name, desc, cn, cols, opts = {}) {
  const isSystem = Boolean(opts && opts.isSystem);
  let iName = /** @type {HTMLInputElement | null} */ (null);
  let iDesc = /** @type {HTMLInputElement | null} */ (null);
  let cur = cn || '';
  return dlgOpen(() => {
    iName = /** @type {HTMLInputElement} */ (el('input'));
    iDesc = /** @type {HTMLInputElement} */ (el('input'));
    const sw = el('div', 'c-swatches');
    iName.value = name || '';
    iName.placeholder = isSystem ? DEFAULT_MANUAL_LIST_NAME : 'Название подборки';
    iDesc.value = desc || '';
    iDesc.placeholder = 'Описание (необязательно)';
    const paint = () => [...sw.children].forEach(b => b.classList.toggle('on', /** @type {HTMLElement} */ (b).dataset.c === cur));
    [['', '#64748b'], ...Object.entries(cols)].forEach(([k, hex]) => {
      const b = /** @type {HTMLButtonElement} */ (el('button', 'c-sw'));
      b.type = 'button'; b.dataset.c = k; b.style.background = hex; b.title = k || 'Без цвета';
      b.onclick = () => { cur = k; paint(); };
      sw.append(b);
    });
    paint();
    const f = (l, x) => { const w = el('div', 'fld'); w.append(el('label', null, l), x); return w; };
    const t = $('dlgTitle'), tx = $('dlgText'), b = $('dlgBody');
    if (t) t.textContent = isSystem ? 'Настройка системной подборки' : 'Настройка подборки';
    if (tx) tx.textContent = isSystem
      ? 'Системную подборку нельзя удалить, но можно переименовать, добавить описание и выбрать цвет. В неё автоматически попадают все тайтлы, добавленные вручную.'
      : 'Оставь название пустым, чтобы удалить подборку (тайтлы останутся в коллекции).';
    if (b) b.replaceChildren(f('Название', iName), f('Описание', iDesc), f('Цвет метки', sw));
  }, 'Сохранить', false, () => ({ name: iName ? iName.value.trim() : '', desc: iDesc ? iDesc.value.trim() : '', cn: cur }));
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
  return false;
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
  const sel = /** @type {HTMLSelectElement | null} */ ($('listFilter'));
  if (!sel) return;
  const val = sel.value || 'Все';
  const canManage = val !== 'Все';
  const canDelete = canManage && val !== SYSTEM_MANUAL_LIST_KEY;
  const manageBtn = $('manageListBtn');
  const deleteBtn = $('deleteListBtn');
  if (manageBtn) manageBtn.style.display = canManage ? '' : 'none';
  if (deleteBtn) deleteBtn.style.display = canDelete ? '' : 'none';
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

async function openAddToCollectionModal(targetItem, /** @type {((colItem: any) => void) | null} */ onUpdated = null) {
  if (!targetItem) return;
  const resolveColItem = () => findInCollectionWithIndex(targetItem, getCatalogLookupIndex());

  let searchInput = /** @type {HTMLInputElement | null} */ (null);
  let listBox = /** @type {HTMLDivElement | null} */ (null);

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
      if (!listBox) return;
      if (entry.isSystem || entry.locked) {
        const lockBtn = /** @type {HTMLButtonElement} */ (el('button', 'col-picker-item col-picker-locked' + (entry.inList ? ' on' : '')));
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
      const rowBtn = /** @type {HTMLButtonElement} */ (el('button', 'col-picker-item' + (entry.inList ? ' on' : '')));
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
    const cancelBtn = $('dlgCancel');
    const titleEl = $('dlgTitle');
    const textEl = $('dlgText');
    if (cancelBtn) cancelBtn.style.display = 'none';
    if (titleEl) titleEl.textContent = '📁 Добавить в подборку';
    if (textEl) textEl.textContent = targetItem.title ? `Тайтл: «${targetItem.title}». Выбери одну или несколько подборок:` : 'Выбери одну или несколько подборок:';
    const body = $('dlgBody');
    if (!body) return;
    body.replaceChildren();
    searchInput = /** @type {HTMLInputElement} */ (el('input', 'col-picker-search'));
    searchInput.type = 'text';
    searchInput.placeholder = 'Поиск по моим подборкам или название новой…';
    searchInput.oninput = renderList;
    searchInput.onkeydown = e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const firstBtn = /** @type {HTMLElement | null} */ (listBox?.querySelector('.col-picker-item'));
        if (firstBtn) firstBtn.click();
      }
    };
    listBox = /** @type {HTMLDivElement} */ (el('div', 'col-picker-list'));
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
    const previous = KirokuEngine.readLegacyFavoriteStatus(i, STATS);
    if (!previous) i.needsReview = true;
    i.status = previous || 'В планах';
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
  ALTERNATIVE: 'Альтернативная версия', SPIN_OFF: 'Спин-офф', SUMMARY: 'Рекап',
  CHARACTER: 'Общие персонажи', OTHER: 'Другое', SOURCE: 'Первоисточник',
  COMPILATION: 'Компиляция', CONTAINS: 'Включает', FRANCHISE_PART: 'Часть вселенной'
};
let selMode = false;
const selSet = new Set();
const reviewSelSet = new Set();
const uncertainMatchesQueue = [];
const isReadCategory = c => Boolean(KirokuEngine.isReadCategory?.(c));
const getStatusLabelForCategory = (st, c) => (KirokuEngine.getStatusLabelForCategory ? KirokuEngine.getStatusLabelForCategory(st, c) : String(st || ''));
function formatAddedDateRu(it) {
  const ts = Number(it?.addedAt) || born(it);
  return ts ? new Date(ts).toLocaleDateString('ru-RU') : '';
}
const FALL = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="200" height="280" viewBox="0 0 200 280"><rect width="200" height="280" fill="%23222534"/><text x="50%" y="50%" fill="%23777" font-family="Arial, sans-serif" font-size="16" text-anchor="middle" dominant-baseline="middle">Нет постера</text></svg>';

let user = /** @type {any} */ (null), items = /** @type {any[]} */ ([]), loaded = false, cat = 'Всё', kind = 'Все', unsub = /** @type {any} */ (null), posterValue = '', view = (localStorage.getItem('view') === 'list' ? 'list' : 'grid'), ongOnly = false, finOnly = false, progFilter = 'all', xf = /** @type {any} */ (null), lastList = /** @type {any[]} */ ([]);
let isInitialCloudLoading = false;
let _manualCloudSyncActive = false;
let _initialCloudRetryTimer = /** @type {ReturnType<typeof setTimeout> | number} */ (0);
let _initialCloudRetryCount = 0;
let _initialCloudAttemptInFlight = /** @type {Promise<any> | null} */ (null);
let _authStateResolved = false;
let _cloudEmptyNoticeDismissed = false;
const INITIAL_CLOUD_RETRY_DELAYS_MS = [3000, 10000, 30000, 60000];
let profTried = false;
let prof = /** @type {Record<string, any>} */ ({name: '', bio: '', mood: '', realName: '', bday: '', avatar: '', cover: '', coverColor: 0, bgAll: false});
let pf = /** @type {Record<string, any> | null} */ (null), pfTarget = '';
const grid = $('itemsGrid');

const resetProfObjectToDefault = () => {
  Object.keys(prof).forEach(k => delete prof[k]);
  Object.assign(prof, { name: '', bio: '', mood: '', realName: '', bday: '', avatar: '', cover: '', coverColor: 0, bgAll: false });
};
const getUidStorageKey = prefix => prefix + '_' + (user && user.uid ? user.uid : 'local_user');

let _cloudProfLoaded = false;
const isBase64DataUrl = v => typeof v === 'string' && v.startsWith('data:');

// Перед записью проверяем отметку очистки и в «проснувшейся» вкладке,
// где событие storage ещё могло не выполниться.
let browserSession = /** @type {{uid: string, epoch: string} | null} */ (null);
function readCacheEpoch(uid) {
  try { return localStorage.getItem('cacheEpoch_' + uid) || ''; } catch (e) { return ''; }
}
function beginStorageSession(uid) {
  browserSession = { uid, epoch: readCacheEpoch(uid) };
}
function isCurrentStorageSession() {
  return !browserSession || (user?.uid === browserSession.uid && browserSession.epoch === readCacheEpoch(browserSession.uid));
}

// IndexedDB-хранилище без лимита в 5 МБ (мгновенно сохраняет и восстанавливает 500+ тайтлов, аватар и обложку даже при обновлении кода)
const idbVault = (() => {
  let dbProm = /** @type {Promise<IDBDatabase> | null} */ (null);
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
        if (d && !d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      };
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    return dbProm;
  };
  return {
    async localExitKeys() {
      try {
        const d = await open();
        return await new Promise((resolve, reject) => {
          const tx = d.transaction('kv', 'readonly');
          const keys = tx.objectStore('kv').getAllKeys(IDBKeyRange.bound('localExit_', 'localExit_\uffff'));
          tx.oncomplete = () => resolve(keys.result);
          tx.onabort = () => reject(tx.error);
        });
      } catch (e) { return null; }
    },
    async get(key, withMeta = false) {
      try {
        const d = await open();
        if (!d) return null;
        return await new Promise((res, rej) => {
          const tx = d.transaction('kv', 'readonly');
          const store = tx.objectStore('kv');
          const r = store.get(key);
          const meta = withMeta ? store.get(key + '_meta') : null;
          tx.oncomplete = () => res(meta ? { items: r.result, meta: meta.result } : r.result);
          tx.onabort = () => rej(tx.error);
          tx.onerror = () => rej(tx.error);
        });
      } catch (e) { return null; }
    },
    /**
     * @param {{ count: number, updatedAt: number, paired: boolean } | null} [meta]
     * @param {((value: any, meta: any) => {items: any, meta: any}) | null} [merge]
     */
    async set(key, val, meta = null, merge = null) {
      const session = browserSession;
      try {
        const d = await open();
        if (!d || session !== browserSession || !isCurrentStorageSession()) return false;
        await new Promise((res, rej) => {
          const tx = d.transaction('kv', 'readwrite');
          tx.oncomplete = () => res(true);
          tx.onerror = () => rej(tx.error);
          tx.onabort = () => rej(tx.error || new Error('IDB transaction aborted'));
          // Запись и её дата должны либо сохраниться вместе, либо вместе откатиться.
          const store = tx.objectStore('kv');
          try {
            if (merge) {
              // Чтение и изменение очереди идут в одной транзакции для всех вкладок.
              const prior = store.get(key);
              const version = store.get(key + '_meta');
              version.onsuccess = () => {
                if (session !== browserSession || !isCurrentStorageSession()) return tx.abort();
                const next = merge(prior.result, version.result);
                store.put(next.items, key);
                store.put(next.meta, key + '_meta');
              };
            } else {
              store.put(val, key);
              if (meta) store.put(meta, key + '_meta');
              // При перезагрузке страница может закрыться до автоподтверждения
              // транзакции. Все правки уходящей вкладки уже переданы в IndexedDB.
              if (key.startsWith('localExit_')) tx.commit?.();
            }
          } catch (e) {
            try { tx.abort(); } catch (_) {}
            rej(e);
          }
        });
        return true;
      } catch (e) {
        warnIdbWriteError(e);
        return false;
      }
    },
    async del(key) {
      try {
        const d = await open();
        if (!d) return false;
        await new Promise((res, rej) => {
          const tx = d.transaction('kv', 'readwrite');
          const store = tx.objectStore('kv');
          for (const id of Array.isArray(key) ? key : [key]) store.delete(id);
          tx.oncomplete = () => res(true);
          tx.onerror = () => rej(tx.error);
          tx.onabort = () => rej(tx.error || new Error('IDB transaction aborted'));
        });
        return true;
      } catch (e) {
        warnIdbWriteError(e);
        return false;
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

let _saveLocalItemsTimer = /** @type {ReturnType<typeof setTimeout> | number} */ (0);
let _localItemsDirty = false;
let _lastLocalItemsWrite = 0;
let _pendingLocalSaveSafetyShrink = false;
const hasPendingLocalItemsSave = () => Boolean(_localItemsDirty || _saveLocalItemsTimer || window.hasQueuedLocalWrite?.());
const LOCAL_STORAGE_FULL_POSTERS_MAX_CHARS = 1200000;
const resolveLocalSaveOptions = optsOrForceEmpty => {
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeLocalSaveOptions === 'function') {
    return KirokuEngine.normalizeLocalSaveOptions(optsOrForceEmpty);
  }
  if (optsOrForceEmpty && typeof optsOrForceEmpty === 'object') {
    const forceEmpty = Boolean(optsOrForceEmpty.forceEmpty);
    return { forceEmpty, allowSafetyShrink: Boolean(optsOrForceEmpty.allowSafetyShrink || forceEmpty) };
  }
  const forceEmpty = Boolean(optsOrForceEmpty);
  return { forceEmpty, allowSafetyShrink: forceEmpty };
};
/** @param {boolean | { forceEmpty?: boolean, allowSafetyShrink?: boolean }=} optsOrForceEmpty */
const flushLocalItemsNow = (optsOrForceEmpty = false, closing = false) => {
  const saveOpts = resolveLocalSaveOptions(optsOrForceEmpty);
  const forceEmpty = saveOpts.forceEmpty;
  const allowSafetyShrink = Boolean(saveOpts.allowSafetyShrink || _pendingLocalSaveSafetyShrink);
  _pendingLocalSaveSafetyShrink = false;
  clearTimeout(_saveLocalItemsTimer);
  _saveLocalItemsTimer = 0;
  _localItemsDirty = false;
  if (typeof window !== 'undefined' && typeof window.invalidateDirtyItemsCache === 'function') {
    window.invalidateDirtyItemsCache();
  }
  if (!loaded || !isCurrentStorageSession()) return false;
  const write = (stamp = 0) => writeLocalCollection(forceEmpty, allowSafetyShrink, stamp);
  return window.coordinateLocalSave ? window.coordinateLocalSave(write, closing) : write();
};

function writeLocalCollection(forceEmpty, allowSafetyShrink, previousStamp) {
  const uidKey = getUidStorageKey('items');
  const idbItems = items.map(it => (it && typeof it === 'object') ? { ...it } : it);
  const slimItems = items.map(stripItemBase64ForLocal);
  const safetyKey = getUidStorageKey('safetyBackup');
  const owner = user;
  const local = Boolean(owner?.isLocal);
  const nowTs = _lastLocalItemsWrite = Math.max(Date.now(), _lastLocalItemsWrite + 1, previousStamp + 1);
  const metaPayload = { count: slimItems.length, updatedAt: nowTs, paired: true };

  if (!forceEmpty && slimItems.length === 0) {
    const existingLocal = loadLocalItems();
    let metaCnt = 0;
    try { metaCnt = Number(JSON.parse(localStorage.getItem(uidKey + '_meta') || '{}').count || 0); } catch (e) {}
    if (existingLocal.length > 0 || metaCnt > 0) return;
    // Дополнительно проверяем IndexedDB перед записью пустого массива, чтобы не затереть коллекцию при сбое localStorage
    return idbVault.get(uidKey).then(existingIdb => {
      if (existingIdb === null || (Array.isArray(existingIdb) && existingIdb.length > 0) ||
          owner !== user || items.length || nowTs !== _lastLocalItemsWrite) return false;
      if (local) idbVault.set('localItems', [], metaPayload);
      return idbVault.set(uidKey, [], metaPayload);
    });
  }

  // Сначала синхронно обновляем localStorage + timestamp (успевает сохраниться даже при мгновенном закрытии вкладки)
  // Если полная коллекция вместе с загруженными обложками укладывается в безопасный бюджет (~2.4 МБ), пишем её целиком; иначе мягко откатываемся к slimItems с пометками _posterInIdb
  let fullLocalCopy = false;
  const writeLsPayload = (payloadStr, full = false) => {
    localStorage.setItem(uidKey, payloadStr);
    const complete = full || (slimItems.every((it, i) => it === items[i]) &&
      (slimItems.length <= 1500 || !slimItems.some(it => it.description?.length > 120)));
    const meta = JSON.stringify({ ...metaPayload, full: complete });
    localStorage.setItem(uidKey + '_meta', meta);
    fullLocalCopy = complete;
    if (local) {
      try {
        localStorage.setItem('localItems', payloadStr);
        localStorage.setItem('localItems_meta', meta);
      } catch (e) {} // Нехватка места для старого ключа не отменяет запись в основной.
    }
  };
  try {
    if (idbItems.length <= 1500) {
      const fullJson = JSON.stringify(idbItems);
      if (fullJson.length <= LOCAL_STORAGE_FULL_POSTERS_MAX_CHARS) {
        try {
          writeLsPayload(fullJson, true);
        } catch (quotaErr) {
          writeLsPayload(JSON.stringify(slimItems));
        }
      } else {
        writeLsPayload(JSON.stringify(slimItems));
      }
    } else {
      // При огромной коллекции (1500–10000+ тайтлов) основная копия живёт в IndexedDB, не переполняя 5 МБ localStorage
      const compactItems = slimItems.map(x => typeof x.description === 'string' && x.description.length > 120
        ? { ...x, description: x.description.slice(0, 120) } : x);
      writeLsPayload(JSON.stringify(compactItems));
    }
  } catch (e) {
    try {
      localStorage.removeItem('ruCache');
      localStorage.removeItem(safetyKey);
      writeLsPayload(JSON.stringify(slimItems));
    } catch (e2) {}
  }

  // IndexedDB — основное хранилище без лимита 5 МБ: сохраняем полные тайтлы ВМЕСТЕ со своими загруженными base64-постерами
  const writing = idbVault.set(uidKey, idbItems, metaPayload);
  if (local) idbVault.set('localItems', idbItems, metaPayload);

  if (slimItems.length > 0) {
    idbVault.get(safetyKey).then(prevSafety => {
      if (user !== owner || !isCurrentStorageSession() || nowTs !== _lastLocalItemsWrite) return;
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
  if (typeof window.scheduleWeeklyBackupCheck === 'function') {
    window.scheduleWeeklyBackupCheck(1400);
  }
  return writing.then(saved => {
    if (saved || fullLocalCopy) return true;
    if (owner === user && nowTs === _lastLocalItemsWrite && loaded) {
      _localItemsDirty = true;
      if (allowSafetyShrink) _pendingLocalSaveSafetyShrink = true;
    }
    return false;
  });
}

/** @param {boolean | { forceEmpty?: boolean, allowSafetyShrink?: boolean }=} optsOrForceEmpty */
const saveLocalItems = (optsOrForceEmpty = false) => {
  if (!loaded || !isCurrentStorageSession()) return;
  if (typeof window !== 'undefined' && typeof window.invalidateDirtyItemsCache === 'function') {
    window.invalidateDirtyItemsCache();
  }
  const saveOpts = resolveLocalSaveOptions(optsOrForceEmpty);
  _localItemsDirty = true;
  if (saveOpts.allowSafetyShrink) _pendingLocalSaveSafetyShrink = true;
  if (saveOpts.forceEmpty) {
    flushLocalItemsNow(saveOpts);
    return;
  }
  clearTimeout(_saveLocalItemsTimer);
  _saveLocalItemsTimer = setTimeout(() => flushLocalItemsNow({ forceEmpty: false, allowSafetyShrink: _pendingLocalSaveSafetyShrink }), 350);
};

const isTitleDoc = x => x && (
  x.kind === 'title' ||
  MANGA_SUBKINDS.includes(x.kind) ||
  (!x.kind && !x.isProfile && !x.isWallComment && !x.isRecInbox && !x.isReport && !x.secretCredKey)
);

const loadLocalItems = (forUid = '') => {
  try {
    const uidKey = 'items_' + (forUid || (user && user.uid) || 'local_user');
    const raw = localStorage.getItem(uidKey) || (forUid === 'local_user' ? (localStorage.getItem('localItems') || localStorage.getItem('offlineItemsCache')) : '[]') || '[]';
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isTitleDoc).map(fix) : [];
  } catch (e) { return []; }
};

/** @param {{updatedAt?: number} | null} [readInfo] */
const loadLocalItemsAsync = async (forUid = '', readInfo = null) => {
  const eff = forUid || (user && user.uid) || 'local_user';
  const uidKey = 'items_' + eff;
  let lsRawStr = /** @type {string | null} */ (null);
  let lsMeta = /** @type {any} */ (null);
  try {
    lsRawStr = localStorage.getItem(uidKey);
    if (lsRawStr === null && eff === 'local_user') {
      lsRawStr = localStorage.getItem('localItems') || localStorage.getItem('offlineItemsCache');
    }
    const rawMeta = localStorage.getItem(uidKey + '_meta') || (eff === 'local_user' ? localStorage.getItem('localItems_meta') : null);
    if (rawMeta) lsMeta = JSON.parse(rawMeta);
  } catch (e) {}

  let lsItems = /** @type {any[] | null} */ (null);
  if (lsRawStr !== null) {
    try {
      const parsed = JSON.parse(lsRawStr);
      if (Array.isArray(parsed)) lsItems = parsed;
    } catch (e) {}
  }

  let idbItems = /** @type {any[] | null} */ (null);
  let idbMeta = /** @type {any} */ (null);
  try {
    let copy = await idbVault.get(uidKey, true);
    if (!Array.isArray(copy?.items) && eff === 'local_user') copy = await idbVault.get('localItems', true);
    if (Array.isArray(copy?.items)) {
      idbItems = copy.items;
      idbMeta = copy.meta;
    }
  } catch (e) {}

  const picked = (typeof KirokuEngine !== 'undefined' && KirokuEngine.pickFresherLocalItems)
    ? KirokuEngine.pickFresherLocalItems({
        idbItems,
        idbUpdatedAt: Number(idbMeta?.updatedAt || 0),
        lsItems,
        lsUpdatedAt: Number(lsMeta?.updatedAt || 0),
        lsPaired: lsMeta?.paired === true,
        lsMetaCount: lsMeta && lsMeta.count !== undefined ? Number(lsMeta.count) : null
      })
    : { items: Array.isArray(idbItems) && (!Array.isArray(lsItems) || idbItems.length >= lsItems.length) ? idbItems : (lsItems || []) };

  if (readInfo) {
    readInfo.updatedAt = Number(picked.source === 'ls' ? lsMeta?.updatedAt : idbMeta?.updatedAt) || 0;
  }
  return (Array.isArray(picked.items) ? picked.items : []).filter(isTitleDoc).map(fix);
};

let _profLocalTimer = /** @type {ReturnType<typeof setTimeout> | number} */ (0);
let _lastSavedProfJson = '';
let _lastLocalSavedProfJson = '';
const profSaveLocal = (immediate = false) => {
  const session = browserSession;
  const run = () => {
    _profLocalTimer = 0;
    if (!user || session !== browserSession || !isCurrentStorageSession()) return false;
    const uid = (user && user.uid) || 'local_user';
    const lsData = prepareProfForLocal(prof);
    const json = JSON.stringify(lsData);
    const cacheSig = uid + '|' + json + '|' + (prof.avatar || '').length + '|' + (prof.cover || '').length;
    if (!immediate && cacheSig === _lastLocalSavedProfJson) return;
    _lastLocalSavedProfJson = cacheSig;

    const idbData = prepareProfForIDB(prof);
    const writing = idbVault.set('prof_' + uid, idbData);
    let completeLocalCopy = false;
    if (uid === 'local_user') idbVault.set('prof', idbData);
    try {
      localStorage.setItem('prof_' + uid, json);
      completeLocalCopy = !isBase64DataUrl(prof.avatar) && !isBase64DataUrl(prof.cover);
      if (uid === 'local_user') localStorage.setItem('prof', json);
    } catch (e) {
      try { localStorage.removeItem('ruCache'); } catch (e2) {}
    }
    return writing.then(saved => saved || completeLocalCopy);
  };
  if (immediate) {
    clearTimeout(_profLocalTimer);
    return run();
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
const CLOUD_RETRY_SETTINGS_KEY = (typeof KirokuEngine !== 'undefined' && KirokuEngine.CLOUD_RETRY_SETTINGS_STORAGE_KEY)
  ? KirokuEngine.CLOUD_RETRY_SETTINGS_STORAGE_KEY
  : 'kiroku_cloud_retry_settings_v1';

let _cachedCloudRetrySettings = /** @type {any} */ (null);
const getCloudRetryDefaultObject = () => ({
  initialRetryDelaysMs: [...INITIAL_CLOUD_RETRY_DELAYS_MS],
  quotaCooldownMs: CLOUD_QUOTA_COOLDOWN_MS,
  quotaCooldownMinutes: Math.max(1, Math.round(CLOUD_QUOTA_COOLDOWN_MS / 60000)),
  waitUntilResetHour: true,
  resetHourMode: 'pacific',
  resetHourMsk: 11,
  updatedAt: 0
});

const getCloudRetrySettings = () => {
  if (_cachedCloudRetrySettings) return { ..._cachedCloudRetrySettings, initialRetryDelaysMs: [..._cachedCloudRetrySettings.initialRetryDelaysMs] };
  /** @type {any} */
  let raw = null;
  try {
    const str = localStorage.getItem(CLOUD_RETRY_SETTINGS_KEY);
    if (str) raw = JSON.parse(str);
  } catch (e) {}
  const base = getCloudRetryDefaultObject();
  const norm = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeCloudRetrySettings === 'function')
    ? KirokuEngine.normalizeCloudRetrySettings(raw && typeof raw === 'object' ? { ...base, ...raw } : base)
    : base;
  _cachedCloudRetrySettings = norm;
  return { ...norm, initialRetryDelaysMs: [...norm.initialRetryDelaysMs] };
};

const setCloudRetrySettings = (rawInput, opts = {}) => {
  const norm = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeCloudRetrySettings === 'function')
    ? KirokuEngine.normalizeCloudRetrySettings({
        ...(rawInput && typeof rawInput === 'object' ? rawInput : {}),
        updatedAt: opts && opts.preserveUpdatedAt ? Number(rawInput?.updatedAt || 0) : Date.now()
      })
    : getCloudRetryDefaultObject();
  _cachedCloudRetrySettings = norm;
  try { localStorage.setItem(CLOUD_RETRY_SETTINGS_KEY, JSON.stringify(norm)); } catch (e) {}
  return { ...norm, initialRetryDelaysMs: [...norm.initialRetryDelaysMs] };
};

const resetCloudRetrySettings = () => {
  _cachedCloudRetrySettings = null;
  try { localStorage.removeItem(CLOUD_RETRY_SETTINGS_KEY); } catch (e) {}
  return getCloudRetrySettings();
};

window.getCloudRetrySettings = getCloudRetrySettings;
window.setCloudRetrySettings = setCloudRetrySettings;
window.resetCloudRetrySettings = resetCloudRetrySettings;
