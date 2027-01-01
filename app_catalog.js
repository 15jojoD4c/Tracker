// === ЧАСТЬ 2: API AniList/TMDB, статистика, массовый выбор и Каталог (app_catalog.js) ===
// ---------- Автозаполнение и каталоги (AniList и TMDB с встроенным общим ключом) ----------
const decode = s => { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; };
const SRC = {ORIGINAL: 'Оригинал', MANGA: 'Манга', LIGHT_NOVEL: 'Ранобэ', VISUAL_NOVEL: 'Визуальная новелла', VIDEO_GAME: 'Игра', GAME: 'Игра', NOVEL: 'Книга', WEB_NOVEL: 'Книга', COMIC: 'Комикс'};
const RU = {Action:'Экшен',Adventure:'Приключения',Comedy:'Комедия',Drama:'Драма',Ecchi:'Этти',Fantasy:'Фэнтези',Horror:'Ужасы','Mahou Shoujo':'Махо-сёдзё',Mecha:'Меха',Music:'Музыка',Mystery:'Детектив',Psychological:'Психология',Romance:'Романтика','Sci-Fi':'Научная фантастика','Slice of Life':'Повседневность',Sports:'Спорт',Supernatural:'Сверхъестественное',Thriller:'Триллер',Hentai:'Хентай (18+)'};
const TG = {28:'Боевик',12:'Приключения',16:'Мультфильм',35:'Комедия',80:'Криминал',99:'Документальный',18:'Драма',10751:'Семейный',14:'Фэнтези',36:'История',27:'Ужасы',10402:'Музыка',9648:'Детектив',10749:'Мелодрама',878:'Фантастика',53:'Триллер',10752:'Военный',37:'Вестерн',10759:'Боевик и приключения',10765:'Фантастика и фэнтези',10768:'Война и политика',10770:'Телефильм',10762:'Детский',10763:'Новости',10764:'Реалити-шоу',10766:'Мыльная опера',10767:'Ток-шоу'};
const TAGRU = {"Josei":"Дзёсэй","Kids":"Детское","Seinen":"Сэйнэн","Shoujo":"Сёдзё","Shounen":"Сёнэн","Boys' Love":"Яой / Сёнэн-ай (Boys’ Love)","Boys Love":"Яой / Сёнэн-ай","Shounen Ai":"Яой / Сёнэн-ай","Girls' Love":"Сёдзё-ай","Girls Love":"Сёдзё-ай","Shoujo Ai":"Сёдзё-ай","Yaoi":"Яой","Yuri":"Юри","Harem":"Гарем","Female Harem":"Гарем","Reverse Harem":"Обратный гарем","Male Harem":"Обратный гарем","Mixed Gender Harem":"Смешанный гарем","Love Triangle":"Любовный треугольник","Unrequited Love":"Безответная любовь","Age Gap":"Разница в возрасте","Polyamorous":"Полиамория","Matchmaking":"Сватовство","Marriage":"Брак","Cohabitation":"Совместная жизнь","Heterosexual":"Гетеро","Bisexual":"Бисексуальность","Transgender":"Трансгендерность","LGBTQ+ Themes":"ЛГБТ-темы","Isekai":"Исэкай","Reincarnation":"Реинкарнация","Magic":"Магия","Super Power":"Суперсилы","Time Travel":"Путешествия во времени","Time Manipulation":"Манипуляции временем","Time Skip":"Скачок во времени","Time Loop":"Временная петля","Post-Apocalyptic":"Постапокалипсис","Dystopian":"Антиутопия","Cyberpunk":"Киберпанк","Steampunk":"Стимпанк","Alchemy":"Алхимия","Witch":"Ведьмы","Vampire":"Вампиры","Werewolf":"Оборотни","Zombie":"Зомби","Demons":"Демоны","Gods":"Боги","Ghost":"Призраки","Dragons":"Драконы","Elf":"Эльфы","Aliens":"Пришельцы","Robots":"Роботы","Ninja":"Ниндзя","Samurai":"Самураи","Pirates":"Пираты","Military":"Военное","War":"Война","Space":"Космос","Mythology":"Мифология","Religion":"Религия","Politics":"Политика","Royal Affairs":"Королевские интриги","Slavery":"Рабство","Survival":"Выживание","Revenge":"Месть","Crime":"Криминал","Detective":"Детектив","Police":"Полиция","Gangs":"Банды","Yakuza":"Якудза","Espionage":"Шпионаж","Assassins":"Убийцы","Terrorism":"Терроризм","Tragedy":"Трагедия","Parody":"Пародия","Satire":"Сатира","Coming of Age":"Взросление","Anti-Hero":"Антигерой","Bullying":"Буллинг","Body Horror":"Боди-хоррор","Gore":"Жестокость (гор)","Suicide":"Суицид","Death Game":"Игра на выживание","Battle Royale":"Королевская битва","Video Games":"Видеоигры","Virtual World":"Виртуальный мир","Game":"Игры","Idol":"Айдолы","Cute Girls Doing Cute Things":"Милые девочки","Iyashikei":"Ийясикэй (умиротворение)","Otaku Culture":"Культура отаку","Gender Bending":"Смена пола","Crossdressing":"Кроссдрессинг","Body Swapping":"Обмен телами","Super Hero":"Супергерои","Superhero":"Супергерои","Food":"Еда","Cosplay":"Косплей","Dancing":"Танцы","Band":"Музыкальная группа","Classic Literature":"Классическая литература","Fairy Tale":"Сказка","Kaiju":"Кайдзю","Cultivation":"Культивация","Wuxia":"Уся","Martial Arts":"Боевые искусства","Swordplay":"Фехтование","Gambling":"Азартные игры","Chuunibyou":"Тюнибё","Tsundere":"Цундере","Yandere":"Яндере","Kuudere":"Кудере","Dissociative Identities":"Раздвоение личности","Amnesia":"Амнезия","Memory Manipulation":"Манипуляции памятью","Mind Control":"Контроль разума","Twins":"Близнецы","Found Family":"Найденная семья","Family Life":"Семейная жизнь","Rural":"Деревня","Urban":"Город","School":"Школа","College":"Колледж","Work":"Работа","Medieval":"Средневековье","Historical":"Историческое","Ancient China":"Древний Китай","Afterlife":"Загробная жизнь","Angels":"Ангелы","Fairy":"Феи","Monster Girl":"Монстро-девочки","Anthropomorphism":"Антропоморфизм","Animals":"Животные","Ensemble Cast":"Большой ансамбль","Male Protagonist":"Мужской протагонист","Female Protagonist":"Женская протагонистка","Primarily Female Cast":"В основном женский каст","Primarily Male Cast":"В основном мужской каст","Primarily Child Cast":"В основном детский каст","Primarily Adult Cast":"В основном взрослый каст","Teacher":"Учитель","Student Council":"Студсовет","Full Color":"Цветная","4-koma":"4-кома","Anthology":"Антология","Episodic":"Эпизодическое","Gag Humor":"Гэг-юмор","Black Comedy":"Чёрная комедия","Slapstick":"Слэпстик","Surreal Comedy":"Сюрреалистичная комедия","Shapeshifting":"Превращения","Illusions":"Иллюзии","Lost Civilization":"Утраченная цивилизация","Rescue":"Спасение","Nudity":"Обнажёнка","Drugs":"Наркотики"};
const ruTag = n => TAGRU[n] || n;

function findCachedEnForRuQuery(qStr, type) {
  const normFn = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeSearchText === 'function')
    ? KirokuEngine.normalizeSearchText
    : s => String(s || '').toLowerCase().replace(/ё/g, 'е').trim();
  const ql = normFn(qStr);
  if (!ql) return '';
  const pools = [];
  for (const entry of ALC.values()) {
    if (Array.isArray(entry?.v)) pools.push(entry.v);
  }
  if (typeof _cgPageCache !== 'undefined' && _cgPageCache && typeof _cgPageCache.allValues === 'function') {
    for (const arr of _cgPageCache.allValues()) pools.push(arr);
  }
  for (const arr of pools) {
    for (const r of arr) {
      if (!r || !r.title) continue;
      if (type === 'ANIME' && r.category !== 'Аниме') continue;
      if (type === 'MANGA' && r.category === 'Аниме') continue;
      if (normFn(r.title).includes(ql) && (r.en || r.romaji || r.orig)) return r.en || r.romaji || r.orig;
    }
  }
  if (typeof items !== 'undefined' && Array.isArray(items)) {
    for (const it of items) {
      if (!it || !it.title || KirokuEngine.hasManualOrigin(it)) continue;
      if (type === 'ANIME' && it.category !== 'Аниме') continue;
      if (type === 'MANGA' && it.category !== 'Манга' && it.category !== 'Ранобэ') continue;
      if (normFn(it.title).includes(ql) && (it.titleEn || it.romaji)) return it.titleEn || it.romaji;
    }
  }
  return '';
}

async function ruToEnTranslate(qStr, signal) {
  try {
    const j = await ruJson('https://translate.googleapis.com/translate_a/single?client=gtx&sl=ru&tl=en&dt=t&q=' + encodeURIComponent(qStr), 5000, signal);
    const t = (j[0] || []).map(x => x[0]).join('').trim();
    if (t && !hasRu(t)) return t;
  } catch (e) {}
  return '';
}

const _ruSearchPlanCache = new Map();
async function resolveRuSearchPlan(qStr, type, o = {}, extSignal = null) {
  const rawQ = String(qStr || '').trim();
  const normFn = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeSearchText === 'function')
    ? KirokuEngine.normalizeSearchText
    : s => String(s || '').toLowerCase().replace(/ё/g, 'е').trim();
  const normQ = normFn(rawQ);
  if (!rawQ || !hasRu(rawQ) || !normQ) {
    return { malIds: [], enQueries: [], bestEnQuery: rawQ, translatedEn: '', hasStrongRuMatch: false };
  }

  const isAnime = type === 'ANIME' || type === 'Аниме';
  const isNovel = o.format === 'NOVEL';
  const cacheKey = `${isAnime ? 'A' : isNovel ? 'N' : 'M'}|${o.country || ''}|${o.doujin ? 1 : 0}|${o.ad === false ? 1 : 0}|${normQ}`;
  const cached = _ruSearchPlanCache.get(cacheKey);
  if (cached && (Date.now() - cached.t) < 600000) {
    return {
      malIds: [...cached.v.malIds],
      enQueries: [...cached.v.enQueries],
      bestEnQuery: cached.v.bestEnQuery,
      translatedEn: cached.v.translatedEn,
      hasStrongRuMatch: cached.v.hasStrongRuMatch
    };
  }

  const localMalIds = [];
  const localEnQueries = [];
  const seenMal = new Set();
  const seenEn = new Set();
  const pushMal = id => {
    const n = Number(id) || 0;
    if (n > 0 && !seenMal.has(n)) { seenMal.add(n); localMalIds.push(n); }
  };
  const pushEn = s => {
    const clean = String(s || '').trim();
    const k = normFn(clean);
    if (clean && k && !hasRu(clean) && !seenEn.has(k)) { seenEn.add(k); localEnQueries.push(clean); }
  };

  // 1. Мгновенный обратный поиск по локальному словарю русских названий RUC и коллекции пользователя
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.extractRuCacheMatches === 'function' && typeof RUC !== 'undefined') {
    const rucHits = KirokuEngine.extractRuCacheMatches(rawQ, RUC, isAnime ? 'ANIME' : (isNovel ? 'Ранобэ' : 'MANGA'));
    rucHits.forEach(h => pushMal(h.malId));
  }
  const cachedEn = findCachedEnForRuQuery(rawQ, isAnime ? 'ANIME' : 'MANGA');
  if (cachedEn) pushEn(cachedEn);
  if (typeof items !== 'undefined' && Array.isArray(items)) {
    for (const it of items) {
      if (!it || !it.title || KirokuEngine.hasManualOrigin(it)) continue;
      if (isAnime && it.category !== 'Аниме') continue;
      if (!isAnime && isNovel && it.category !== 'Ранобэ') continue;
      if (!isAnime && !isNovel && it.category !== 'Манга') continue;
      if (normFn(it.title).includes(normQ)) {
        if (it.mal) pushMal(it.mal);
        if (it.titleEn) pushEn(it.titleEn);
        if (it.romaji) pushEn(it.romaji);
      }
    }
  }

  // 2. Поиск на Shikimori GraphQL с фильтром kind (чтобы ранобэ не вытесняло мангу) и умным ранжированием кандидатов
  let shikiMalIds = [];
  let shikiEnQueries = [];
  let hasStrongRuMatch = false;
  if (typeof isShikiGraphQLBlockedNow !== 'function' || !isShikiGraphQLBlockedNow()) {
    try {
      const field = isAnime ? 'animes' : 'mangas';
      const shikiKind = isAnime
        ? (o.format === 'MOVIE' ? 'movie' : undefined)
        : isNovel
          ? 'light_novel,novel'
          : o.doujin
            ? 'doujin'
            : o.country === 'KR'
              ? 'manhwa'
              : o.country === 'CN'
                ? 'manhua'
                : 'manga,manhwa,manhua,one_shot,doujin';
      const qSh = isAnime
        ? 'query($s:String,$c:Boolean,$k:AnimeKindString){animes(search:$s,limit:12,censored:$c,kind:$k){id malId name russian english synonyms kind score franchise}}'
        : 'query($s:String,$c:Boolean,$k:MangaKindString){mangas(search:$s,limit:12,censored:$c,kind:$k){id malId name russian english synonyms kind score franchise}}';
      const dSh = await shikiGraphQL(qSh, { s: rawQ, c: o.ad === false, k: shikiKind }, extSignal, 4500, { priority: 'high' });
      const rawNodes = Array.isArray(dSh?.[field]) ? dSh[field] : [];
      if (rawNodes.length) {
        if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.rankShikimoriRuCandidates === 'function') {
          const ranked = KirokuEngine.rankShikimoriRuCandidates(rawNodes, rawQ, {
            isAnime,
            isNovel,
            country: o.country,
            doujin: o.doujin
          });
          shikiMalIds = ranked.malIds || [];
          shikiEnQueries = ranked.enQueries || [];
          hasStrongRuMatch = Boolean(ranked.hasStrongRuMatch);
        } else {
          shikiMalIds = rawNodes.map(x => Number(x.malId || x.id)).filter(Boolean);
          shikiEnQueries = rawNodes.map(x => x.english || x.name).filter(Boolean);
          hasStrongRuMatch = rawNodes.some(x => normFn(x.russian || '') === normQ);
        }
      }
    } catch (e) {}
  }

  // 3. Если Shikimori не дал точного русского совпадения (например, вебтун / неофициальный перевод вроде «Начало после конца», «Сладкий дом», «Сделано в Бездне») —
  // обязательно подключаем Wikidata и перевод, чтобы AniList нашёл тайтл по английскому названию!
  let googleEn = '';
  let wikiEn = '';
  if ((!hasStrongRuMatch || !shikiEnQueries.length) && !(extSignal && extSignal.aborted)) {
    const [wdRes, trRes] = await Promise.all([
      ruToEn(rawQ, isAnime ? 'ANIME' : (isNovel ? 'Ранобэ' : 'MANGA'), extSignal).catch(() => ''),
      ruToEnTranslate(rawQ, extSignal).catch(() => '')
    ]);
    if (wdRes && !hasRu(wdRes)) wikiEn = wdRes.trim();
    if (trRes && !hasRu(trRes)) googleEn = trRes.trim();
  }
  extSignal?.throwIfAborted();
  const translatedEn = googleEn || wikiEn || '';

  const finalMalIds = [];
  const finalSeenMal = new Set();
  for (const id of [...shikiMalIds, ...localMalIds]) {
    const n = Number(id) || 0;
    if (n > 0 && !finalSeenMal.has(n)) {
      finalSeenMal.add(n);
      finalMalIds.push(n);
    }
  }

  const finalEnQueries = [];
  const finalSeenEn = new Set();
  const addFinalEn = s => {
    const clean = String(s || '').trim();
    const k = normFn(clean);
    if (clean && k && !hasRu(clean) && !finalSeenEn.has(k)) {
      finalSeenEn.add(k);
      finalEnQueries.push(clean);
    }
  };
  if (hasStrongRuMatch) {
    shikiEnQueries.forEach(addFinalEn);
    localEnQueries.forEach(addFinalEn);
    addFinalEn(wikiEn);
    addFinalEn(googleEn);
  } else {
    addFinalEn(wikiEn);
    addFinalEn(googleEn);
    localEnQueries.forEach(addFinalEn);
    shikiEnQueries.forEach(addFinalEn);
  }

  const bestEnQuery = finalEnQueries[0] || '';
  const result = {
    malIds: finalMalIds.slice(0, 12),
    enQueries: finalEnQueries.slice(0, 5),
    bestEnQuery,
    translatedEn,
    hasStrongRuMatch
  };
  if (finalMalIds.length || finalEnQueries.length) {
    _ruSearchPlanCache.set(cacheKey, { t: Date.now(), v: result });
    if (_ruSearchPlanCache.size > 80) _ruSearchPlanCache.delete(_ruSearchPlanCache.keys().next().value);
  }
  return result;
}

// Маппинг объекта медиа AniList в карточку каталога
function mapAniListMediaNode(m, type = 'ANIME') {
  const t = m.title || {}, main = t.english || t.romaji || t.native || '';
  const stf = m.staff?.edges || [], pick = re => [...new Set(stf.filter(e => re.test(e.role)).map(e => e.node.name.full))].slice(0, 2).join(', ');
  const alt = [...new Set([t.romaji, ...(m.synonyms || [])].filter(x => x && x !== main && x !== t.english))].join(', ');
  const rawPoster = isValidPosterUrl(m.coverImage?.large) ? m.coverImage.large : '';
  const endYearStr = m.endDate?.year ? String(m.endDate.year) : '';
  const endDateStr = m.endDate?.year
    ? ([m.endDate.day, m.endDate.month, m.endDate.year].filter(Boolean).map(n => String(n).padStart(2, '0')).join('.') || endYearStr)
    : '';
  const cleanAniTags = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.filterAniListTags === 'function')
    ? KirokuEngine.filterAniListTags(m.tags)
    : (m.tags || []).filter(t => t && !t.isMediaSpoiler && (Number(t.rank) || 0) >= 65);
  const yuriSubtype = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.classifyAniListYuriSubtype === 'function')
    ? KirokuEngine.classifyAniListYuriSubtype(m)
    : null;
  const normalizedAniRawTags = cleanAniTags.map(t => {
    const low = String(t.name || '').trim().toLowerCase();
    if (yuriSubtype && (low === 'yuri' || low === "girls' love" || low === 'girls love' || low === 'shoujo ai')) {
      return yuriSubtype;
    }
    return t.name;
  });
  const relEdges = Array.isArray(m.relations?.edges) ? m.relations.edges : [];
  const relatedIds = [];
  const seenRelId = new Set();
  for (const edge of relEdges) {
    const rt = String(edge?.relationType || '').toUpperCase();
    if (!rt || rt === 'CHARACTER' || rt === 'OTHER') continue;
    const rn = edge?.node;
    if (!rn || (type && rn.type && rn.type !== type)) continue;
    if (Number(rn.id) > 0) {
      const kAni = 'ani:' + String(rn.id);
      if (!seenRelId.has(kAni)) { seenRelId.add(kAni); relatedIds.push(kAni); }
    }
    if (Number(rn.idMal) > 0) {
      const kMal = 'mal:' + String(rn.idMal);
      if (!seenRelId.has(kMal)) { seenRelId.add(kMal); relatedIds.push(kMal); }
    }
  }
  return {
    aniId: m.id || 0, mal: m.idMal || 0, isAdult: !!m.isAdult, format: m.format || '',
    banner: m.bannerImage || '',
    upcoming: m.status === 'NOT_YET_RELEASED',
    trailerId: (m.trailer && m.trailer.site === 'youtube') ? cleanYoutubeId(m.trailer.id) : '',
    rawGenres: m.genres || [], rawTags: normalizedAniRawTags,
    relatedIds: relatedIds.length ? relatedIds : undefined,
    vols: m.volumes || 0, eps: m.episodes || m.chapters || 0, airedEps: (m.nextAiringEpisode && Number(m.nextAiringEpisode.episode) > 1) ? (Number(m.nextAiringEpisode.episode) - 1) : 0, dur: m.duration || 0,
    title: main, en: t.english || '', romaji: t.romaji || '', orig: t.native || '', alt,
    author: type === 'ANIME' ? (pick(/Original Creator/i) || pick(/Director/i)) : (pick(/Story/i) || pick(/Art/i)),
    studio: (m.studios?.nodes || []).map(n => n.name).slice(0, 2).join(', '), source: SRC[m.source] || '', ongoing: m.status === 'RELEASING', releaseStatus: m.status || '', src: 'AniList', url: m.siteUrl, poster: rawPoster, year: m.startDate?.year || '',
    endYear: endYearStr, endDate: endDateStr,
    ext: m.averageScore ? (m.averageScore / 10).toFixed(1) : '', tags: [...new Set([...(m.genres || []).map(g => RU[g] || g), ...normalizedAniRawTags.slice(0, 8).map(n => ruTag(n))])],
    desc: m.description ? decode(m.description.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).trim() : '',
    category: type === 'ANIME' ? 'Аниме' : m.format === 'NOVEL' ? 'Ранобэ' : 'Манга',
    kind: {KR: 'Манхва', CN: 'Маньхуа', TW: 'Маньхуа', JP: 'Манга'}[m.countryOfOrigin] || (m.format === 'MANGA' || !m.countryOfOrigin ? 'Манга' : 'Комикс'),
    subKind: {KR: 'Манхва', CN: 'Маньхуа', TW: 'Маньхуа', JP: 'Манга'}[m.countryOfOrigin] || (m.format === 'MANGA' || !m.countryOfOrigin ? 'Манга' : 'Комикс')
  };
}

let _anilistDirectBlockedUntil = 0;
let _anilistRateLimitUntil = 0;
let _anilistConsecutiveTimeouts = 0;
const isAniListBlockedNow = () => Date.now() < Math.max(_anilistDirectBlockedUntil, _anilistRateLimitUntil);
function resetAniListBlockCooldown() {
  _anilistDirectBlockedUntil = 0;
  _anilistRateLimitUntil = 0;
  _anilistConsecutiveTimeouts = 0;
}
window.resetAniListBlockCooldown = resetAniListBlockCooldown;

const enqueueAniList = createCatalogQueue(2, 260);

async function fetchAniListGraphQL(query, variables = {}, timeoutMs = 2600, extSignal = null, opts = {}) {
  if (extSignal && extSignal.aborted) {
    const ab = new Error('Aborted');
    ab.name = 'AbortError';
    throw ab;
  }
  const now = Date.now();
  const isRateLimited = now < _anilistRateLimitUntil;
  const isDirectBlocked = now < _anilistDirectBlockedUntil;
  if (isRateLimited || (isDirectBlocked && !opts?.bypassDirectCooldown)) {
    const err = new Error('AniList unavailable (cached)');
    err.isAniListBlocked = true;
    if (isRateLimited) err.isRateLimit = true;
    throw err;
  }

  return enqueueAniList(async () => {
    const deadline = Date.now() + timeoutMs;
    const execOnce = async () => {
      if (extSignal && extSignal.aborted) {
        const ab = new Error('Aborted');
        ab.name = 'AbortError';
        throw ab;
      }
      const ctrl = new AbortController();
      const onExtAbort = () => ctrl.abort();
      if (extSignal) extSignal.addEventListener('abort', onExtAbort, { once: true });
      const timer = setTimeout(() => ctrl.abort(), Math.max(0, deadline - Date.now()));
      let r, j;
      try {
        r = await fetch('https://graphql.anilist.co', {
          method: 'POST',
          signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ query, variables })
        });
        if (r.ok) j = await waitForCatalogRequest(r.json(), ctrl.signal);
      } catch (netErr) {
        if (extSignal && extSignal.aborted) {
          const ab = new Error('Aborted');
          ab.name = 'AbortError';
          throw ab;
        }
        const isTimeout = netErr && netErr.name === 'AbortError';
        if (isTimeout) {
          _anilistConsecutiveTimeouts += 1;
          const cooldownMs = _anilistConsecutiveTimeouts >= 2 ? 90 * 1000 : 35 * 1000;
          _anilistDirectBlockedUntil = Date.now() + cooldownMs;
        } else {
          _anilistDirectBlockedUntil = Date.now() + 90 * 1000;
        }
        throw netErr;
      } finally {
        clearTimeout(timer);
        if (extSignal) extSignal.removeEventListener('abort', onExtAbort);
      }
      if (r.status === 429) {
        const err429 = new Error('HTTP 429 Too Many Requests');
        err429.status = 429;
        err429.isRateLimit = true;
        throw err429;
      }
      if (!r.ok) {
        if (r.status >= 500 || r.status === 403) _anilistDirectBlockedUntil = Date.now() + 90 * 1000;
        throw new Error('HTTP ' + r.status);
      }
      if (j.errors) throw new Error(j.errors[0].message);
      _anilistConsecutiveTimeouts = 0;
      _anilistDirectBlockedUntil = 0;
      return j;
    };

    try {
      return await execOnce();
    } catch (e) {
      if (e && e.isRateLimit && !(extSignal && extSignal.aborted)) {
        if (deadline - Date.now() <= 1200) {
          _anilistRateLimitUntil = Date.now() + 30000;
          throw e;
        }
        await waitForCatalogRequest(ruWait(1200), extSignal);
        try {
          return await execOnce();
        } catch (retryErr) {
          if (retryErr && retryErr.isRateLimit) {
            _anilistRateLimitUntil = Date.now() + 30000;
          }
          throw retryErr;
        }
      }
      throw e;
    }
  }, { ...opts, signal: extSignal });
}

const SHIKI_ANIME_GENRE_IDS = {
  Action: 1, Adventure: 2, Comedy: 4, Drama: 8, Ecchi: 9, Fantasy: 10, Horror: 14, Hentai: 12,
  'Mahou Shoujo': 124, Mecha: 18, Music: 19, Mystery: 7, Psychological: 40, Romance: 22,
  'Sci-Fi': 24, 'Slice of Life': 36, Sports: 30, Supernatural: 37, Thriller: 117,
  Yuri: 34, "Girls' Love": 129, 'Girls Love': 129, 'Shoujo Ai': 129, Yaoi: 33, "Boys' Love": 133, 'Boys Love': 133,
  Isekai: 130, Reincarnation: 106,
  Vampire: 32, Military: 38, School: 23, Mythology: 6, Space: 29, Gore: 105,
  Seinen: 42, Shounen: 27, Shoujo: 25, Josei: 43, Iyashikei: 140, Harem: 35,
  'Reverse Harem': 125, 'Video Games': 103, 'Time Travel': 111, Historical: 13,
  Detective: 39, Parody: 20, Samurai: 21, 'Martial Arts': 17
};
const SHIKI_MANGA_GENRE_IDS = {
  Action: 56, Adventure: 68, Comedy: 49, Drama: 50, Ecchi: 51, Fantasy: 57, Horror: 80, Hentai: 602,
  'Mahou Shoujo': 160, Mecha: 83, Music: 78, Mystery: 46, Psychological: 67, Romance: 62,
  'Sci-Fi': 53, 'Slice of Life': 54, Sports: 76, Supernatural: 48, Thriller: 153,
  Yuri: 75, "Girls' Love": 73, 'Girls Love': 73, 'Shoujo Ai': 73, Yaoi: 65, "Boys' Love": 55, 'Boys Love': 55,
  Isekai: 172, Reincarnation: 161,
  Vampire: 64, Military: 70, School: 60, Mythology: 72, Space: 85, Gore: 127,
  Seinen: 52, Shounen: 47, Shoujo: 63, Josei: 87, Iyashikei: 154, Harem: 71,
  'Reverse Harem': 164, 'Video Games': 175, 'Time Travel': 174, Historical: 69,
  Detective: 89, Parody: 86, Samurai: 88, 'Martial Arts': 66
};

function buildShikiGraphQLVars(search, type, o = {}) {
  const isAnime = type === 'ANIME' || type === 'Аниме';
  const isNovel = o.format === 'NOVEL';
  const gMap = isAnime ? SHIKI_ANIME_GENRE_IDS : SHIKI_MANGA_GENRE_IDS;
  const sortVal = (o.sort && o.sort[0]) || 'POPULARITY_DESC';
  const orderMap = {
    SCORE_DESC: 'ranked',
    TRENDING_DESC: 'popularity',
    POPULARITY_DESC: 'popularity',
    START_DATE_DESC: 'aired_on',
    FAVOURITES_DESC: 'popularity',
    SEARCH_MATCH: 'ranked'
  };
  const vars = {
    page: Math.max(1, Number(o.page) || 1),
    limit: Math.min(50, Math.max(1, Number(o.per) || 24)),
    order: orderMap[sortVal] || 'popularity'
  };
  if (search) vars.search = String(search);
  if (o.franchise) vars.franchise = String(o.franchise);
  if (o.idMal) vars.ids = String(o.idMal);
  else if (Array.isArray(o.idMalIn) && o.idMalIn.length) vars.ids = o.idMalIn.join(',');

  if (o.status === 'RELEASING') vars.status = 'ongoing';
  else if (o.status === 'NOT_YET_RELEASED') vars.status = 'anons';
  else if (o.status === 'FINISHED') vars.status = 'released';

  if (isAnime) {
    if (o.format === 'MOVIE') vars.kind = 'movie';
    else if (o.fn === 'MOVIE') vars.kind = 'tv,ova,ona,special';
  } else if (isNovel) {
    vars.kind = 'light_novel,novel';
  } else {
    if (o.doujin) vars.kind = 'doujin';
    else if (o.country === 'KR') vars.kind = 'manhwa';
    else if (o.country === 'CN') vars.kind = 'manhua';
    else if (o.country === 'JP') vars.kind = 'manga,one_shot';
    else if (o.fn === 'NOVEL') vars.kind = 'manga,manhwa,manhua,one_shot,doujin';
  }

  const yrFrom = Number(o.yrFrom) || (o.sg ? Math.floor((Number(o.sg) + 100) / 10000) : 0);
  const yrTo = Number(o.yrTo) || (o.sl ? (Math.floor(Number(o.sl) / 10000) - (Number(o.sl) % 10000 <= 101 ? 1 : 0)) : 0);
  if (o.se && o.sy) {
    vars.season = `${String(o.se).toLowerCase()}_${o.sy}`;
  } else if (yrFrom && yrTo) {
    vars.season = yrFrom === yrTo ? String(yrFrom) : `${yrFrom}_${yrTo}`;
  } else if (yrFrom) {
    vars.season = `${yrFrom}_${new Date().getFullYear() + 2}`;
  } else if (yrTo) {
    vars.season = `1950_${yrTo}`;
  }

  const genreTokens = [];
  [...(o.genre || []), ...(o.tag || [])].forEach(name => {
    const gid = gMap[name];
    if (gid) genreTokens.push(String(gid));
  });
  [...(o.genreNot || []), ...(o.tagNot || [])].forEach(name => {
    const gid = gMap[name];
    if (gid) genreTokens.push('!' + gid);
  });
  const hentaiId = isAnime ? 12 : 602;
  if (o.ad === false) {
    vars.censored = true;
    if (!genreTokens.includes('!' + hentaiId) && !genreTokens.includes(String(hentaiId))) {
      genreTokens.push('!' + hentaiId);
    }
  } else if (o.ad === true) {
    vars.censored = false;
    if (!genreTokens.includes(String(hentaiId))) genreTokens.push(String(hentaiId));
  } else {
    vars.censored = false;
  }
  if (genreTokens.length) vars.genre = [...new Set(genreTokens)].join(',');
  if (o.ag && Number(o.ag) >= 60) vars.score = Math.floor(Number(o.ag) / 10);
  return vars;
}

const JIKAN_ANIME_GENRE_IDS = {
  Action: 1, Adventure: 2, Comedy: 4, Drama: 8, Ecchi: 9, Fantasy: 10, Horror: 14, Hentai: 12,
  'Mahou Shoujo': 66, Mecha: 18, Music: 19, Mystery: 7, Psychological: 40, Romance: 22,
  'Sci-Fi': 24, 'Slice of Life': 36, Sports: 30, Supernatural: 37, Thriller: 41,
  Yuri: 26, "Girls' Love": 26, 'Shoujo Ai': 26, Yaoi: 28, "Boys' Love": 28, Isekai: 62, Reincarnation: 72,
  Vampire: 32, Military: 38, School: 23, Mythology: 6, Space: 29, Gore: 58,
  Seinen: 42, Shounen: 27, Shoujo: 25, Josei: 43, Iyashikei: 63, Harem: 35,
  'Reverse Harem': 73, 'Video Games': 79, 'Time Travel': 78, Historical: 13,
  Detective: 39, Parody: 20, Samurai: 21, 'Martial Arts': 17, 'Super Power': 31
};
const JIKAN_MANGA_GENRE_IDS = {
  Action: 1, Adventure: 2, Comedy: 4, Drama: 8, Ecchi: 9, Fantasy: 10, Horror: 14, Hentai: 12,
  'Mahou Shoujo': 66, Mecha: 18, Music: 19, Mystery: 7, Psychological: 40, Romance: 22,
  'Sci-Fi': 24, 'Slice of Life': 36, Sports: 30, Supernatural: 37, Thriller: 45,
  Yuri: 26, "Girls' Love": 26, 'Shoujo Ai': 26, Yaoi: 28, "Boys' Love": 28, Isekai: 62, Reincarnation: 73,
  Vampire: 32, Military: 38, School: 23, Mythology: 6, Space: 29, Gore: 58,
  Seinen: 41, Shounen: 27, Shoujo: 25, Josei: 42, Iyashikei: 63, Harem: 35,
  'Reverse Harem': 74, 'Video Games': 80, 'Time Travel': 79, Historical: 13,
  Detective: 39, Parody: 20, Samurai: 21, 'Martial Arts': 17, 'Super Power': 31
};
const MANGADEX_TAG_IDS = {
  Action: '391b0423-d847-456f-aff0-8b0cfc03066b',
  Adventure: '87cc87cd-a395-47af-b27a-93258283bbc6',
  Comedy: '4d32cc48-9f00-4cca-9b5a-a839f0764984',
  Drama: 'b9af3a63-f058-46de-a9a0-e0c13906197a',
  Fantasy: 'cdc58593-87dd-415e-bbc0-2693bf4b985b',
  Horror: 'cdad7e68-1419-41dd-bdce-27753074a640',
  Mystery: 'ee968100-4191-4968-93d3-f82d72be7e46',
  Psychological: '3b60b75c-a2d7-4860-ab56-05f391bb889c',
  Romance: '423e2eae-a7a2-4a8b-ac03-a8351462d71d',
  'Sci-Fi': '256c8bd9-4904-4360-bf4f-508a76d67183',
  'Slice of Life': 'e5301a23-ebd9-49dd-a0cb-2fe944c7fe94',
  Sports: '69964a64-2f90-4d33-beeb-f3ed2875eb4c',
  Supernatural: 'eabc5b4c-6aff-42f3-b657-3e90cbd00b75',
  Thriller: '07251805-a27e-4d59-b488-f0bfbec15168',
  Yuri: 'a3c67850-4684-404e-9b7f-c69850ee5da6',
  "Girls' Love": 'a3c67850-4684-404e-9b7f-c69850ee5da6',
  'Shoujo Ai': 'a3c67850-4684-404e-9b7f-c69850ee5da6',
  Yaoi: '5920b825-4181-4a17-beeb-9918b0ff7a30',
  "Boys' Love": '5920b825-4181-4a17-beeb-9918b0ff7a30',
  Isekai: 'ace04997-f6bd-436e-b261-779182193d3d',
  Reincarnation: '0bc90acb-ccc1-44ca-a34a-b9f3a73259d4',
  Vampire: 'd7d1730f-6eb0-4ba6-9437-602cac38664c',
  Demons: '39730448-9a5f-48a2-85b0-a70db87b1233',
  Military: 'ac72833b-c4e9-4878-b9db-6c8a4a99444a',
  School: 'caaa44eb-cd40-4177-b930-79d3ef2afe87',
  Historical: '33771934-028e-4cb3-8744-691e866a923e',
  Gore: 'b29d6a3d-1569-4e7a-8caf-7557bc92cd5d',
  Crime: '5ca48985-9a9d-4bd8-be29-80e469db1b51',
  Survival: '5fff9cde-849c-4d78-aab0-0d52b2ee1d25',
  Harem: 'aafb99c1-7f60-43fa-b75f-fc9502ce29c7',
  'Reverse Harem': '65761a2a-415e-47f3-bef2-a9dababba7a6',
  'Monster Girl': 'dd1f77c5-dea9-4e2b-97ae-2247b5caf991',
  'Time Travel': '292e862b-2d17-4062-90a2-0356caa4ae27',
  'Video Games': '9438db5a-7e2a-4ac0-b39e-e0d95a34b8a8',
  Magic: 'a1f53773-c69a-4ce5-8cab-fffcd90b1565',
  'Martial Arts': '799c202e-7daa-44eb-9cf7-8a3c0441531e',
  'Post-Apocalyptic': '9467335a-1b83-4497-9231-765337a00b96',
  Mecha: '50880a9d-5440-4732-9afb-8f457127e836',
  Music: 'f42fbf9e-188a-447b-9fdc-f19dc1e4d685',
  Samurai: '81183756-1453-4c81-aa9e-f6e1b63be016',
  Tragedy: 'f8f62932-27da-4fe4-8ee1-6779a8059ba3',
  Villainess: 'd14322ac-4d6f-4e9b-afd9-629d5f4d8a41',
  Doujinshi: 'b13b2a48-c720-44a9-9c77-39c9979373fb'
};
const DOUJIN_MANGADEX_TAG_ID = 'b13b2a48-c720-44a9-9c77-39c9979373fb';

const _shikiRestGenresCache = new Map();

function mapShikimoriGraphQLNode(d, type, isNovelHint = false, queryHint = null) {
  const isAnime = type === 'ANIME';
  const ruName = d.russian || d.english || d.name || '';
  const enName = d.english || d.name || '';
  const romajiName = d.name || '';
  const malNum = Number(d.malId || d.id) || 0;
  const shikiNum = Number(d.id) || 0;
  const catName = isAnime ? 'Аниме' : ((isNovelHint || d.kind === 'light_novel' || d.kind === 'novel') ? 'Ранобэ' : 'Манга');
  const subK = catName === 'Манга' ? (d.kind === 'doujin' ? 'Додзинси' : d.kind === 'manhwa' ? 'Манхва' : d.kind === 'manhua' ? 'Маньхуа' : 'Манга') : '';
  const fmt = d.kind === 'movie' ? 'MOVIE' : d.kind === 'tv' ? 'TV' : d.kind === 'ova' ? 'OVA' : d.kind === 'ona' ? 'ONA' : d.kind === 'special' ? 'SPECIAL' : (catName === 'Ранобэ' ? 'NOVEL' : d.kind === 'doujin' ? 'DOUJIN' : d.kind === 'one_shot' ? 'ONE_SHOT' : 'MANGA');
  const ep = SHK[catName] || (isAnime ? 'animes' : 'mangas');
  if (malNum && d.russian) RUC[ep + malNum] = d.russian;
  const posterUrl = pickShikiGraphQLPoster(d.poster);
  const posterFallbacks = [d.poster?.originalUrl, d.poster?.mainUrl].filter(isValidPosterUrl);
  const suspiciousYaoiOnly = typeof KirokuEngine !== 'undefined' && KirokuEngine.isShikimoriSuspiciousYaoiOnlyGenres
    ? KirokuEngine.isShikimoriSuspiciousYaoiOnlyGenres(d.genres, isAnime)
    : false;
  let rawGenres = (d.genres || []).map(g => g.name).filter(Boolean);
  const shikiYuriSubtype = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.classifyShikimoriYuriSubtype === 'function')
    ? KirokuEngine.classifyShikimoriYuriSubtype(d)
    : null;
  if (shikiYuriSubtype) {
    rawGenres = [...new Set(rawGenres.map(name => {
      const low = String(name || '').toLowerCase();
      if (low === 'yuri' || low === "girls' love" || low === 'girls love' || low === 'shoujo ai') return shikiYuriSubtype;
      return name;
    }))];
  }
  let ruTags = [...new Set((d.genres || []).map(g => {
    const low = String(g.name || '').toLowerCase();
    if (low === "girls' love" || low === 'girls love' || low === 'shoujo ai' || low === 'yuri') {
      if (shikiYuriSubtype === 'Shoujo Ai') return 'Сёдзё-ай';
      if (shikiYuriSubtype === 'Yuri') return 'Юри';
      return low === 'yuri' ? 'Юри' : 'Сёдзё-ай';
    }
    return g.russian || RU[g.name] || ruTag(g.name) || g.name;
  }).filter(Boolean))];
  // Серверный баг Shikimori GraphQL: манга с Сёдзё-ай (73) / Сёнэн-ай (55) приходит с единственным жанром Yaoi (65).
  // Если запрос был по Сёдзё-ай или Юри — сразу подставляем точный запрошенный тег и помечаем для уточнения из REST/AniList.
  if (suspiciousYaoiOnly && queryHint && !queryHint.queriedYaoi) {
    if (queryHint.queriedShoujoAi && !queryHint.queriedYuri) {
      rawGenres = ['Shoujo Ai'];
      ruTags = ['Сёдзё-ай'];
    } else if (queryHint.queriedYuri) {
      rawGenres = ['Yuri'];
      ruTags = ['Юри'];
    }
  }
  let ytId = '';
  if (Array.isArray(d.videos) && d.videos.length) {
    const pv = d.videos.find(v => /pv|trailer/i.test(v.kind || '')) || d.videos[0];
    ytId = cleanYoutubeId(pv?.url);
  }
  const altList = [...new Set([romajiName, ...(Array.isArray(d.synonyms) ? d.synonyms : [])].filter(s => s && s !== ruName && s !== enName))];
  return {
    aniId: 0,
    mal: malNum,
    shikiId: shikiNum,
    isAdult: d.rating === 'rx' || rawGenres.includes('Hentai') || rawGenres.includes('Erotica') || (d.isCensored === true && shikiYuriSubtype !== 'Shoujo Ai'),
    format: fmt,
    banner: '',
    upcoming: d.status === 'anons',
    trailerId: ytId,
    rawGenres,
    rawTags: rawGenres,
    vols: Number(d.volumes) || 0,
    eps: Number(d.episodes || d.chapters || d.episodesAired) || 0,
    airedEps: Number(d.episodesAired) || 0,
    dur: Number(d.duration) || 0,
    title: ruName,
    en: enName,
    romaji: romajiName,
    orig: d.japanese || romajiName,
    alt: altList.slice(0, 6).join(', '),
    author: '',
    studio: (d.studios || d.publishers || []).map(s => s.name).filter(Boolean).slice(0, 2).join(', '),
    source: SRC[String(d.origin || '').toUpperCase()] || '',
    ongoing: d.status === 'ongoing',
    releaseStatus: d.status || '',
    src: 'Shikimori',
    url: d.url ? (d.url.startsWith('http') ? d.url : 'https://shikimori.io' + d.url) : `https://shikimori.io/${ep}/${malNum}`,
    poster: posterUrl,
    posterFallbacks,
    year: String(d.airedOn?.year || d.releasedOn?.year || ''),
    endYear: d.releasedOn?.year ? String(d.releasedOn.year) : '',
    endDate: d.releasedOn?.year ? ([d.releasedOn.day, d.releasedOn.month, d.releasedOn.year].filter(Boolean).map(n => String(n).padStart(2, '0')).join('.') || String(d.releasedOn.year)) : '',
    ext: d.score && Number(d.score) > 0 ? Number(d.score).toFixed(1) : '',
    tags: ruTags,
    desc: ruClean(d.description || ''),
    ruTitle: d.russian ? 1 : 0,
    ruDone: d.description && hasRu(d.description) ? 1 : 0,
    _fromShikiFallback: true,
    _shikiSuspiciousYaoiOnly: suspiciousYaoiOnly,
    category: catName,
    kind: subK || catName,
    subKind: subK,
    franchiseKey: d.franchise ? ('shiki:' + String(d.franchise).trim().toLowerCase()) : ''
  };
}

// Уточнение истинных жанров манги через Shikimori REST (обходит баг GraphQL с Yaoi=65 вместо Shoujo Ai/Shounen Ai)
async function resolveSuspiciousShikiMangaGenres(cards, extSignal = null) {
  if (!Array.isArray(cards) || !cards.length) return cards;
  const suspects = cards.filter(c => c && c._shikiSuspiciousYaoiOnly && c.mal && c.category !== 'Аниме').slice(0, 10);
  if (!suspects.length) return cards;
  await Promise.all(suspects.map(async c => {
    if (extSignal && extSignal.aborted) return;
    const ep = SHK[c.category] || 'mangas';
    const key = ep + ':' + c.mal;
    let genres = _shikiRestGenresCache.get(key);
    if (!genres) {
      try {
        const rest = await shiki(`/api/${ep}/${c.mal}`, { signal: extSignal });
        if (Array.isArray(rest?.genres) && rest.genres.length) {
          genres = rest.genres;
          _shikiRestGenresCache.set(key, genres);
          if (_shikiRestGenresCache.size > 300) _shikiRestGenresCache.delete(_shikiRestGenresCache.keys().next().value);
        }
      } catch (e) {}
    }
    if (Array.isArray(genres) && genres.length) {
      const cleanRaw = genres.map(g => g.name).filter(Boolean);
      const cleanRu = genres.map(g => g.russian || RU[g.name] || ruTag(g.name) || g.name).filter(Boolean);
      if (cleanRaw.length) {
        c.rawGenres = cleanRaw;
        c.rawTags = cleanRaw;
      }
      if (cleanRu.length) {
        c.tags = (typeof KirokuEngine !== 'undefined' && KirokuEngine.sanitizeSuspiciousShikiTags)
          ? KirokuEngine.sanitizeSuspiciousShikiTags(c.tags, cleanRu)
          : cleanRu;
      }
      c._shikiSuspiciousYaoiOnly = false;
    }
  }));
  return cards;
}

function mapJikanNode(x, isAnime = true, isNovelHint = false) {
  const posterCandidates = [
    x.images?.jpg?.large_image_url,
    x.images?.webp?.large_image_url,
    x.images?.jpg?.image_url,
    x.images?.webp?.image_url
  ].filter(isValidPosterUrl);
  const posterU = posterCandidates[0] || '';
  const typeStr = String(x.type || '');
  const typeLow = typeStr.toLowerCase();
  const isDoujinType = typeLow === 'doujinshi' || typeLow === 'doujin';
  const catN = isAnime ? 'Аниме' : ((typeStr === 'Light Novel' || typeStr === 'Novel' || isNovelHint) ? 'Ранобэ' : 'Манга');
  const subK = catN === 'Манга' ? (isDoujinType ? 'Додзинси' : typeStr === 'Manhwa' ? 'Манхва' : typeStr === 'Manhua' ? 'Маньхуа' : 'Манга') : '';
  const fmt = isAnime
    ? (typeStr === 'Movie' ? 'MOVIE' : typeStr === 'OVA' ? 'OVA' : typeStr === 'ONA' ? 'ONA' : typeStr === 'Special' ? 'SPECIAL' : 'TV')
    : (catN === 'Ранобэ' ? 'NOVEL' : isDoujinType ? 'DOUJIN' : typeStr === 'One-shot' ? 'ONE_SHOT' : 'MANGA');
  const rawG = [...(x.genres || []), ...(x.explicit_genres || [])].map(g => g.name).filter(Boolean);
  const rawT = [...(x.themes || []), ...(x.demographics || [])].map(g => g.name).filter(Boolean);
  const isAdult = (x.rating || '').includes('Rx') || rawG.includes('Hentai');
  const durMin = isAnime
    ? ((typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.parseDurationToMinutes === 'function')
        ? KirokuEngine.parseDurationToMinutes(x.duration)
        : (parseInt(String(x.duration || '').match(/\d+/)?.[0] || '') || 0))
    : 0;
  return {
    aniId: 0,
    mal: Number(x.mal_id) || 0,
    isAdult,
    format: fmt,
    banner: '',
    upcoming: x.status === 'Not yet aired' || x.status === 'Not yet published',
    trailerId: cleanYoutubeId(x.trailer?.youtube_id),
    rawGenres: rawG,
    rawTags: [...rawG, ...rawT],
    vols: Number(x.volumes) || 0,
    eps: Number(x.episodes || x.chapters) || 0,
    dur: durMin,
    title: x.title_english || x.title || '',
    en: x.title_english || x.title || '',
    romaji: x.title || '',
    orig: x.title_japanese || '',
    alt: (x.title_synonyms || []).slice(0, 5).join(', '),
    author: (x.authors || []).map(a => a.name).slice(0, 2).join(', '),
    studio: (x.studios || x.serializations || []).map(s => s.name).slice(0, 2).join(', '),
    source: SRC[String(x.source || '').toUpperCase().replace(/\s+/g, '_')] || '',
    ongoing: Boolean(x.airing || x.publishing),
    releaseStatus: x.status || '',
    src: 'Jikan',
    url: x.url || '',
    poster: posterU,
    posterFallbacks: [...new Set(posterCandidates)],
    year: String(x.year || x.aired?.prop?.from?.year || x.published?.prop?.from?.year || ''),
    endYear: String(x.aired?.prop?.to?.year || x.published?.prop?.to?.year || ''),
    endDate: String(x.aired?.to || x.published?.to || '').slice(0, 10) || String(x.aired?.prop?.to?.year || x.published?.prop?.to?.year || ''),
    ext: x.score ? Number(x.score).toFixed(1) : '',
    tags: [...new Set([...rawG, ...rawT].map(n => RU[n] || ruTag(n) || n).filter(Boolean))],
    desc: x.synopsis || '',
    category: catN,
    kind: subK || catN,
    subKind: subK
  };
}

async function _jikanCatalogRaw(search, type, o = {}) {
  const isAnime = type === 'ANIME' || type === 'Аниме';
  const isNovel = o.format === 'NOVEL';
  const jEp = isAnime ? 'anime' : 'manga';
  const gMap = isAnime ? JIKAN_ANIME_GENRE_IDS : JIKAN_MANGA_GENRE_IDS;
  const p = new URLSearchParams();
  p.set('page', String(Math.max(1, Number(o.page) || 1)));
  p.set('limit', String(Math.min(25, Math.max(1, Number(o.per) || 20))));
  if (search) p.set('q', String(search));
  if (o.ad === false) p.set('sfw', 'true');
  if (o.status === 'RELEASING') p.set('status', isAnime ? 'airing' : 'publishing');
  else if (o.status === 'NOT_YET_RELEASED') p.set('status', 'upcoming');
  else if (o.status === 'FINISHED') p.set('status', 'complete');

  if (isAnime) {
    if (o.format === 'MOVIE') p.set('type', 'movie');
    else if (o.fn === 'MOVIE') p.set('type', 'tv');
  } else if (isNovel) {
    p.set('type', 'lightnovel');
  } else if (o.doujin) {
    p.set('type', 'doujin');
  } else if (o.country === 'KR') {
    p.set('type', 'manhwa');
  } else if (o.country === 'CN') {
    p.set('type', 'manhua');
  } else if (o.country === 'JP') {
    p.set('type', 'manga');
  }

  const yrFrom = Number(o.yrFrom) || (o.sg ? Math.floor((Number(o.sg) + 100) / 10000) : 0);
  const yrTo = Number(o.yrTo) || (o.sl ? (Math.floor(Number(o.sl) / 10000) - (Number(o.sl) % 10000 <= 101 ? 1 : 0)) : 0);
  if (yrFrom) p.set('start_date', `${yrFrom}-01-01`);
  if (yrTo) p.set('end_date', `${yrTo}-12-31`);

  const incIds = [...new Set([...(o.genre || []), ...(o.tag || [])].map(n => gMap[n]).filter(Boolean))];
  const excIds = [...new Set([...(o.genreNot || []), ...(o.tagNot || [])].map(n => gMap[n]).filter(Boolean))];
  if (o.ad === true && !incIds.includes(12)) incIds.push(12);
  if (incIds.length) p.set('genres', incIds.join(','));
  if (excIds.length) p.set('genres_exclude', excIds.join(','));
  if (o.ag && Number(o.ag) >= 60) p.set('min_score', String(Math.floor(Number(o.ag) / 10)));

  const sortVal = (o.sort && o.sort[0]) || 'POPULARITY_DESC';
  const orderMap = {
    SCORE_DESC: 'score',
    TRENDING_DESC: 'members',
    POPULARITY_DESC: 'popularity',
    START_DATE_DESC: 'start_date',
    FAVOURITES_DESC: 'favorites'
  };
  if (!search && orderMap[sortVal]) {
    p.set('order_by', orderMap[sortVal]);
    p.set('sort', sortVal === 'POPULARITY_DESC' ? 'asc' : 'desc');
  }

  const jResp = await _jikanJson(`https://api.jikan.moe/v4/${jEp}?${p.toString()}`, 6000, { priority: search ? 'high' : 'normal', signal: o.signal });
  let mapped = (Array.isArray(jResp?.data) ? jResp.data : []).map(x => mapJikanNode(x, isAnime, isNovel));
  if (isNovel) mapped = mapped.filter(x => x.category === 'Ранобэ');
  else if (!isAnime && o.fn === 'NOVEL') mapped = mapped.filter(x => x.category === 'Манга');
  if (isAnime) {
    if (o.el) mapped = mapped.filter(x => !x.eps || x.eps < o.el);
    if (o.eg) mapped = mapped.filter(x => x.eps > o.eg);
  } else {
    if (o.cl) mapped = mapped.filter(x => !x.eps || x.eps < o.cl);
    if (o.cg) mapped = mapped.filter(x => x.eps > o.cg);
  }
  return mapped;
}

function mapMangaDexNode(d, isNovelHint = false) {
  const attr = d?.attributes || {};
  const titles = attr.title || {};
  const altArr = Array.isArray(attr.altTitles) ? attr.altTitles : [];
  const pickAlt = lang => {
    for (const obj of altArr) {
      if (obj && obj[lang]) return obj[lang];
    }
    return '';
  };
  const ruTitle = titles.ru || pickAlt('ru') || '';
  const enTitle = titles.en || pickAlt('en') || Object.values(titles)[0] || '';
  const romajiTitle = titles['ja-ro'] || titles['ko-ro'] || titles['zh-ro'] || pickAlt('ja-ro') || enTitle;
  const origTitle = titles.ja || titles.ko || titles.zh || pickAlt('ja') || pickAlt('ko') || '';
  const allAlt = [...new Set(altArr.flatMap(o => Object.values(o || {})).filter(s => s && s !== ruTitle && s !== enTitle && s !== origTitle))].slice(0, 6).join(', ');
  const descObj = attr.description || {};
  const rawDesc = descObj.ru || descObj.en || Object.values(descObj).find(Boolean) || '';

  const rels = Array.isArray(d.relationships) ? d.relationships : [];
  const coverRel = rels.find(r => r.type === 'cover_art' && r.attributes?.fileName);
  const coverFile = coverRel?.attributes?.fileName || '';
  const cover512 = coverFile ? `https://uploads.mangadex.org/covers/${d.id}/${coverFile}.512.jpg` : '';
  const cover256 = coverFile ? `https://uploads.mangadex.org/covers/${d.id}/${coverFile}.256.jpg` : '';
  const authors = rels.filter(r => r.type === 'author' || r.type === 'artist').map(r => r.attributes?.name).filter(Boolean);

  const mdTags = (attr.tags || []).map(t => t.attributes?.name?.en).filter(Boolean);
  if (attr.publicationDemographic) {
    const demoCap = attr.publicationDemographic.charAt(0).toUpperCase() + attr.publicationDemographic.slice(1);
    mdTags.push(demoCap);
  }
  const isDoujinMd = (attr.tags || []).some(t => t?.id === DOUJIN_MANGADEX_TAG_ID || /^doujinshi$/i.test(t?.attributes?.name?.en || ''));
  const origLang = String(attr.originalLanguage || '').toLowerCase();
  const subK = (!isNovelHint && isDoujinMd)
    ? 'Додзинси'
    : (origLang === 'ko' ? 'Манхва' : (origLang === 'zh' || origLang === 'zh-hk') ? 'Маньхуа' : origLang === 'ja' ? 'Манга' : 'Комикс');
  const catN = isNovelHint ? 'Ранобэ' : 'Манга';
  const malId = Number(attr.links?.mal) || 0;
  const aniId = Number(attr.links?.al) || 0;
  const isAdult = attr.contentRating === 'pornographic' || attr.contentRating === 'erotica';
  return {
    aniId,
    mal: malId,
    mdId: d.id || '',
    isAdult,
    format: isNovelHint ? 'NOVEL' : isDoujinMd ? 'DOUJIN' : (attr.tags || []).some(t => t.attributes?.name?.en === 'Oneshot') ? 'ONE_SHOT' : 'MANGA',
    banner: '',
    upcoming: false,
    trailerId: '',
    rawGenres: mdTags,
    rawTags: mdTags,
    vols: parseInt(attr.lastVolume) || 0,
    eps: parseInt(attr.lastChapter) || 0,
    dur: 0,
    title: ruTitle || enTitle || romajiTitle || 'Без названия',
    en: enTitle,
    romaji: romajiTitle,
    orig: origTitle,
    alt: allAlt,
    author: [...new Set(authors)].slice(0, 2).join(', '),
    studio: '',
    source: '',
    ongoing: attr.status === 'ongoing',
    releaseStatus: attr.status || '',
    src: 'MangaDex',
    url: `https://mangadex.org/title/${d.id}`,
    poster: cover512,
    posterFallbacks: [cover512, cover256].filter(isValidPosterUrl),
    year: attr.year ? String(attr.year) : '',
    ext: '',
    tags: [...new Set(mdTags.map(n => RU[n] || ruTag(n) || n).filter(Boolean))],
    desc: ruClean(rawDesc),
    ruTitle: ruTitle ? 1 : 0,
    ruDone: rawDesc && hasRu(rawDesc) ? 1 : 0,
    category: catN,
    kind: subK,
    subKind: catN === 'Манга' ? subK : ''
  };
}

async function _mangadexCatalogRaw(search, o = {}) {
  const isNovel = o.format === 'NOVEL';
  const limit = Math.min(24, Math.max(1, Number(o.per) || 16));
  const page = Math.max(1, Number(o.page) || 1);
  const p = new URLSearchParams();
  p.set('limit', String(limit));
  p.set('offset', String((page - 1) * limit));
  p.append('includes[]', 'cover_art');
  p.append('includes[]', 'author');
  p.append('includes[]', 'artist');
  if (!search && !o.doujin) p.append('hasAvailableChapters', 'true');
  if (search) p.set('title', String(search));

  const ratings = o.ad === true ? ['erotica', 'pornographic'] : o.ad === undefined ? ['safe', 'suggestive', 'erotica', 'pornographic'] : ['safe', 'suggestive'];
  ratings.forEach(r => p.append('contentRating[]', r));

  if (o.doujin) {
    p.append('includedTags[]', DOUJIN_MANGADEX_TAG_ID);
  } else if (o.country === 'JP') p.append('originalLanguage[]', 'ja');
  else if (o.country === 'KR') p.append('originalLanguage[]', 'ko');
  else if (o.country === 'CN') { p.append('originalLanguage[]', 'zh'); p.append('originalLanguage[]', 'zh-hk'); }

  if (o.status === 'RELEASING') p.append('status[]', 'ongoing');
  else if (o.status === 'FINISHED') p.append('status[]', 'completed');

  const yrFrom = Number(o.yrFrom) || (o.sg ? Math.floor((Number(o.sg) + 100) / 10000) : 0);
  const yrTo = Number(o.yrTo) || (o.sl ? (Math.floor(Number(o.sl) / 10000) - (Number(o.sl) % 10000 <= 101 ? 1 : 0)) : 0);
  if (yrFrom && yrFrom === yrTo) p.set('year', String(yrFrom));

  const demos = new Set(['Shounen', 'Shoujo', 'Seinen', 'Josei']);
  [...(o.genre || []), ...(o.tag || [])].forEach(name => {
    if (demos.has(name)) p.append('publicationDemographic[]', name.toLowerCase());
    else if (MANGADEX_TAG_IDS[name]) p.append('includedTags[]', MANGADEX_TAG_IDS[name]);
  });
  [...(o.genreNot || []), ...(o.tagNot || [])].forEach(name => {
    if (MANGADEX_TAG_IDS[name]) p.append('excludedTags[]', MANGADEX_TAG_IDS[name]);
  });

  const sortVal = (o.sort && o.sort[0]) || 'POPULARITY_DESC';
  if (search) p.set('order[relevance]', 'desc');
  else if (sortVal === 'SCORE_DESC') p.set('order[rating]', 'desc');
  else if (sortVal === 'START_DATE_DESC') p.set('order[year]', 'desc');
  else p.set('order[followedCount]', 'desc');

  const jResp = await _mangadexJson(`https://api.mangadex.org/manga?${p.toString()}`, 6500, { priority: search ? 'high' : 'normal', signal: o.signal });
  let mapped = (Array.isArray(jResp?.data) ? jResp.data : []).map(d => mapMangaDexNode(d, isNovel));
  if (yrFrom) mapped = mapped.filter(x => !x.year || parseInt(x.year) >= yrFrom);
  if (yrTo) mapped = mapped.filter(x => !x.year || parseInt(x.year) <= yrTo);
  return mapped;
}

async function _kitsuCatalogRaw(search, type, o = {}, extSignal = null) {
  if (extSignal && extSignal.aborted) return [];
  const cb = typeof window !== 'undefined' ? window._hostCircuitBreaker : null;
  if (cb && !cb.canTry('kitsu.io')) return [];

  const isAnime = type === 'ANIME' || type === 'Аниме';
  const isNovel = o.format === 'NOVEL';
  const ep = isAnime ? 'anime' : 'manga';
  const limit = Math.min(20, Math.max(1, Number(o.per) || 20));
  const page = Math.max(1, Number(o.page) || 1);
  const p = new URLSearchParams();
  p.set('page[limit]', String(limit));
  p.set('page[offset]', String((page - 1) * limit));
  p.set('include', 'categories');

  if (search) p.set('filter[text]', String(search));
  if (o.status === 'RELEASING') p.set('filter[status]', 'current');
  else if (o.status === 'NOT_YET_RELEASED') p.set('filter[status]', 'upcoming');
  else if (o.status === 'FINISHED') p.set('filter[status]', 'finished');

  if (isAnime) {
    if (o.format === 'MOVIE') p.set('filter[subtype]', 'movie');
    else if (o.fn === 'MOVIE') p.set('filter[subtype]', 'TV,OVA,ONA,special');
  } else if (isNovel) {
    p.set('filter[subtype]', 'novel');
  } else if (o.doujin) {
    p.set('filter[subtype]', 'doujin');
  } else if (o.country === 'KR') {
    p.set('filter[subtype]', 'manhwa');
  } else if (o.country === 'CN') {
    p.set('filter[subtype]', 'manhua');
  } else if (o.fn === 'NOVEL') {
    p.set('filter[subtype]', 'manga,manhwa,manhua,oneshot,doujin');
  }

  const yrFrom = Number(o.yrFrom) || (o.sg ? Math.floor((Number(o.sg) + 100) / 10000) : 0);
  const yrTo = Number(o.yrTo) || (o.sl ? (Math.floor(Number(o.sl) / 10000) - (Number(o.sl) % 10000 <= 101 ? 1 : 0)) : 0);
  if (yrFrom && yrFrom === yrTo) p.set('filter[seasonYear]', String(yrFrom));

  if (!search) {
    const sortVal = (o.sort && o.sort[0]) || 'POPULARITY_DESC';
    if (sortVal === 'SCORE_DESC') p.set('sort', '-averageRating');
    else if (sortVal === 'START_DATE_DESC') p.set('sort', '-startDate');
    else p.set('sort', '-userCount');
  }

  const reqCats = [...(o.genre || []), ...(o.tag || [])]
    .map(n => String(n || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''))
    .filter(Boolean)
    .slice(0, 3);
  if (reqCats.length) p.set('filter[categories]', reqCats.join(','));

  const url = `https://kitsu.io/api/edge/${ep}?${p.toString()}`;
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (extSignal) extSignal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), 3400);
  let jResp = null;
  try {
    const resp = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/vnd.api+json' } });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    jResp = await resp.json();
    if (cb) cb.recordSuccess('kitsu.io');
  } catch (e) {
    if (cb && !extSignal?.aborted && (!e?.status || e.status >= 500 || e.name === 'AbortError')) {
      cb.recordFailure('kitsu.io');
    }
    throw e;
  } finally {
    clearTimeout(timer);
    if (extSignal) extSignal.removeEventListener('abort', onAbort);
  }

  const catTitleById = new Map();
  (Array.isArray(jResp?.included) ? jResp.included : []).forEach(inc => {
    if (inc && inc.id && String(inc.type || '').toLowerCase() === 'categories') {
      const title = String(inc.attributes?.title || '').trim();
      if (title) catTitleById.set(String(inc.id), title);
    }
  });

  const mapper = typeof KirokuEngine !== 'undefined' ? KirokuEngine.mapKitsuCatalogNodeToCard : null;
  if (!mapper) return [];

  let mapped = (Array.isArray(jResp?.data) ? jResp.data : []).map(item => {
    const catRefs = item?.relationships?.categories?.data || [];
    const genres = catRefs.map(ref => catTitleById.get(String(ref?.id))).filter(Boolean);
    return mapper(item, type, {
      isNovelHint: isNovel,
      format: o.format,
      genres,
      validPosterFn: isValidPosterUrl,
      genreTranslator: g => RU[g] || ruTag(g) || g
    });
  }).filter(Boolean);

  if (yrFrom) mapped = mapped.filter(x => !x.year || parseInt(x.year) >= yrFrom);
  if (yrTo) mapped = mapped.filter(x => !x.year || parseInt(x.year) <= yrTo);
  if (isNovel) mapped = mapped.filter(x => x.category === 'Ранобэ');
  else if (!isAnime && o.fn === 'NOVEL') mapped = mapped.filter(x => x.category === 'Манга');
  if (isAnime) {
    if (o.el) mapped = mapped.filter(x => !x.eps || x.eps < o.el);
    if (o.eg) mapped = mapped.filter(x => x.eps > o.eg);
  } else {
    if (o.cl) mapped = mapped.filter(x => !x.eps || x.eps < o.cl);
    if (o.cg) mapped = mapped.filter(x => x.eps > o.cg);
  }
  return mapped;
}

// Фоллбэк каталога через официальный Shikimori GraphQL API + Jikan v4 + MangaDex + Kitsu (работает в РФ без VPN и с VPN)
async function _shikiCatalogFallback(search, type, o = {}) {
  const isAnime = type === 'ANIME';
  try {
    if (typeof isShikiGraphQLBlockedNow === 'function' && isShikiGraphQLBlockedNow()) {
      throw new Error('Shikimori GraphQL blocked');
    }
    return await _shikiDirectOnly(search, type, o);
  } catch (gqlErr) {
    const fbTasks = [
      _jikanCatalogRaw(search, type, o).catch(() => []),
      _kitsuCatalogRaw(search, type, o).catch(() => [])
    ];
    if (!isAnime && !o.idMal && !o.idMalIn) fbTasks.push(_mangadexCatalogRaw(search, o).catch(() => []));
    const fbLists = await Promise.all(fbTasks);
    let mapped = interleaveAndDedupCatalogLists(fbLists);
    if (isAnime) {
      if (o.el) mapped = mapped.filter(x => !x.eps || x.eps < o.el);
      if (o.eg) mapped = mapped.filter(x => x.eps > o.eg);
    } else {
      if (o.cl) mapped = mapped.filter(x => !x.eps || x.eps < o.cl);
      if (o.cg) mapped = mapped.filter(x => x.eps > o.cg);
    }
    return mapped;
  }
}

// Прямой одиночный запрос к Shikimori GraphQL без каскадных повторов (для Primary-First водопада каталога)
async function _shikiDirectOnly(search, type, o = {}, extSignal = null) {
  if (typeof isShikiGraphQLBlockedNow === 'function' && isShikiGraphQLBlockedNow()) return [];
  if (extSignal && extSignal.aborted) return [];
  const isAnime = type === 'ANIME';
  const isNovel = o.format === 'NOVEL';
  const field = isAnime ? 'animes' : 'mangas';
  const typeDefs = isAnime
    ? '$page:PositiveInt,$limit:PositiveInt,$order:OrderEnum,$kind:AnimeKindString,$status:AnimeStatusString,$season:SeasonString,$score:Int,$genre:String,$censored:Boolean,$search:String,$ids:String,$franchise:String'
    : '$page:PositiveInt,$limit:PositiveInt,$order:OrderEnum,$kind:MangaKindString,$status:MangaStatusString,$season:SeasonString,$score:Int,$genre:String,$censored:Boolean,$search:String,$ids:String,$franchise:String';
  const argPass = 'page:$page,limit:$limit,order:$order,kind:$kind,status:$status,season:$season,score:$score,genre:$genre,censored:$censored,search:$search,ids:$ids,franchise:$franchise';
  const extraFields = isAnime
    ? 'episodes episodesAired duration origin rating studios{name} videos{url kind}'
    : 'chapters volumes publishers{name}';
  const gql = `query(${typeDefs}){${field}(${argPass}){id malId name russian english japanese synonyms franchise kind status score airedOn{year month day} releasedOn{year month day} isCensored genres{id name russian} description poster{originalUrl mainUrl} ${extraFields}}}`;

  const incAll = [...(o.genre || []), ...(o.tag || [])];
  const excAll = [...(o.genreNot || []), ...(o.tagNot || [])];
  const hasShoujoAi = incAll.some(t => t === 'Shoujo Ai' || t === "Girls' Love" || t === 'Girls Love');
  const hasYuri = incAll.some(t => t === 'Yuri');
  const hasYaoi = incAll.some(t => t === 'Yaoi' || t === "Boys' Love" || t === 'Boys Love' || t === 'Shounen Ai');
  const needsExactYuriYaoiCheck = hasShoujoAi || hasYuri || hasYaoi
    || excAll.some(t => ['Shoujo Ai', "Girls' Love", 'Girls Love', 'Yuri', 'Yaoi', "Boys' Love", 'Boys Love', 'Shounen Ai'].includes(t));
  const queryHint = { queriedShoujoAi: hasShoujoAi, queriedYuri: hasYuri, queriedYaoi: hasYaoi };
  let optsList = [o];
  // Сёдзё-ай (129/73) и Юри (34/75) на Shikimori — отдельные жанры, НЕ смешиваем их!
  if (hasYaoi) {
    const expandPair = (optsArr, targets, primary, alt) => optsArr.flatMap(cur => {
      const replaceNames = arr => (arr || []).map(x => targets.includes(x) ? primary : x);
      const replaceNamesAlt = arr => (arr || []).map(x => targets.includes(x) ? alt : x);
      return [
        { ...cur, genre: replaceNames(cur.genre), tag: replaceNames(cur.tag) },
        { ...cur, genre: replaceNamesAlt(cur.genre), tag: replaceNamesAlt(cur.tag) }
      ];
    });
    optsList = expandPair(optsList, ['Yaoi', "Boys' Love", 'Boys Love', 'Shounen Ai'], "Boys' Love", 'Yaoi');
  }

  const lists = await Promise.all(optsList.map(async optItem => {
    const vars = buildShikiGraphQLVars(search, type, optItem);
    const data = await shikiGraphQL(gql, vars, extSignal, 4500, { priority: search ? 'high' : 'normal' });
    const list = data?.[field];
    if (!Array.isArray(list)) return [];
    const filteredList = (hasShoujoAi !== hasYuri && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.classifyShikimoriYuriSubtype === 'function')
      ? list.filter(d => {
          if (!isAnime && KirokuEngine.isShikimoriSuspiciousYaoiOnlyGenres && KirokuEngine.isShikimoriSuspiciousYaoiOnlyGenres(d.genres, false)) return true;
          const st = KirokuEngine.classifyShikimoriYuriSubtype(d);
          return hasShoujoAi ? st === 'Shoujo Ai' : st === 'Yuri';
        })
      : list;
    return filteredList.map(d => mapShikimoriGraphQLNode(d, type, isNovel, queryHint));
  }));
  let mapped = lists.length === 1 ? lists[0] : interleaveAndDedupCatalogLists(lists);
  // Не тормозим выдачу каталога манги массовыми REST-дозапросами: синхронно уточняем (с коротким лимитом 900мс) только при активных фильтрах Юри/Сёдзё-ай/Яой
  if (!isAnime && mapped.length) {
    for (const c of mapped) {
      if (!c || !c._shikiSuspiciousYaoiOnly || !c.mal) continue;
      const ep = SHK[c.category] || 'mangas';
      const cachedGenres = _shikiRestGenresCache.get(ep + ':' + c.mal);
      if (Array.isArray(cachedGenres) && cachedGenres.length) {
        const cleanRaw = cachedGenres.map(g => g.name).filter(Boolean);
        const cleanRu = cachedGenres.map(g => g.russian || RU[g.name] || ruTag(g.name) || g.name).filter(Boolean);
        if (cleanRaw.length) { c.rawGenres = cleanRaw; c.rawTags = cleanRaw; }
        if (cleanRu.length) {
          c.tags = (typeof KirokuEngine !== 'undefined' && KirokuEngine.sanitizeSuspiciousShikiTags)
            ? KirokuEngine.sanitizeSuspiciousShikiTags(c.tags, cleanRu)
            : cleanRu;
        }
        c._shikiSuspiciousYaoiOnly = false;
      }
    }
    if (needsExactYuriYaoiCheck) {
      await Promise.race([
        resolveSuspiciousShikiMangaGenres(mapped, extSignal).catch(() => mapped),
        new Promise(res => setTimeout(res, 900))
      ]);
    }
  }
  if (isAnime) {
    if (o.el) mapped = mapped.filter(x => !x.eps || x.eps < o.el);
    if (o.eg) mapped = mapped.filter(x => x.eps > o.eg);
  } else {
    if (o.cl) mapped = mapped.filter(x => !x.eps || x.eps < o.cl);
    if (o.cg) mapped = mapped.filter(x => x.eps > o.cg);
  }
  return mapped;
}

function normalizeAniListGenresAndTags(o = {}) {
  const isYuriKey = s => s === 'Yuri' || s === "Girls' Love" || s === 'Girls Love' || s === 'Shoujo Ai';
  const isYaoiKey = s => s === 'Yaoi' || s === "Boys' Love" || s === 'Boys Love' || s === 'Shounen Ai';
  const mapTagName = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mapAniListTagAlias === 'function')
    ? KirokuEngine.mapAniListTagAlias
    : (s => isYuriKey(s) ? 'Yuri' : isYaoiKey(s) ? "Boys' Love" : s);

  const incAll = [...(o.genre || []), ...(o.tag || [])];
  const excAll = [...(o.genreNot || []), ...(o.tagNot || [])];
  const yuriMode = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.getAniListYuriFilterMode === 'function')
    ? KirokuEngine.getAniListYuriFilterMode(incAll, excAll)
    : { wantShoujoAi: false, wantExplicitYuri: false, excludeShoujoAi: false, excludeExplicitYuri: false };

  const g = [], tg = [];
  (o.genre || []).forEach(x => {
    if (isYuriKey(x) || isYaoiKey(x)) tg.push(mapTagName(x));
    else g.push(x);
  });
  (o.tag || []).forEach(x => tg.push(mapTagName(x)));

  const gn = [], tgn = [];
  const excludeBothYuri = yuriMode.excludeShoujoAi && yuriMode.excludeExplicitYuri;
  (o.genreNot || []).forEach(x => {
    if (isYuriKey(x)) {
      if (excludeBothYuri) tgn.push(mapTagName(x));
    } else if (isYaoiKey(x)) {
      tgn.push(mapTagName(x));
    } else {
      gn.push(x);
    }
  });
  (o.tagNot || []).forEach(x => {
    if (isYuriKey(x)) {
      if (excludeBothYuri) tgn.push(mapTagName(x));
    } else {
      tgn.push(mapTagName(x));
    }
  });

  // Разделение на уровне AniList API:
  // • Сёдзё-ай (лёгкая романтика) — исключаем Hentai, Ecchi и 18+
  // • Юри (откровенная / этти / 18+) — при включённом «Без 18+» берём Ecchi+Yuri, иначе фильтруем клиентски из расширенной выборки
  let adOverride = o.ad;
  let ppOverride = undefined;
  if (yuriMode.wantShoujoAi && !yuriMode.wantExplicitYuri) {
    if (!g.includes('Hentai') && !gn.includes('Hentai')) gn.push('Hentai');
    if (!g.includes('Ecchi') && !gn.includes('Ecchi')) gn.push('Ecchi');
    if (adOverride !== true) adOverride = false;
  } else if (yuriMode.wantExplicitYuri && !yuriMode.wantShoujoAi) {
    if (o.ad === false && !g.includes('Ecchi') && !gn.includes('Ecchi')) {
      g.push('Ecchi');
    } else {
      ppOverride = Math.min(50, Math.max(40, (o.per || 24) * 2));
    }
  }

  const tgUniq = tg.length ? [...new Set(tg)] : undefined;
  const tgnUniq = tgn.length ? [...new Set(tgn)] : undefined;
  const minTagRank = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.computeAniListQueryMinTagRank === 'function')
    ? KirokuEngine.computeAniListQueryMinTagRank(tgUniq, tgnUniq)
    : ((tgUniq || tgnUniq) ? 65 : undefined);

  return {
    g: g.length ? [...new Set(g)] : undefined,
    gn: gn.length ? [...new Set(gn)] : undefined,
    tg: tgUniq,
    tgn: tgnUniq,
    minTagRank,
    adOverride,
    ppOverride,
    yuriMode
  };
}

function filterAndMapAniListMediaList(mediaList, type, yuriMode) {
  const arr = Array.isArray(mediaList) ? mediaList : [];
  const useFilter = yuriMode && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.matchesAniListYuriFilter === 'function'
    && (yuriMode.wantShoujoAi || yuriMode.wantExplicitYuri || yuriMode.excludeShoujoAi || yuriMode.excludeExplicitYuri);
  const filtered = useFilter ? arr.filter(m => KirokuEngine.matchesAniListYuriFilter(m, yuriMode)) : arr;
  return filtered.map(m => mapAniListMediaNode(m, type));
}

async function _anilistRaw(search, type, o = {}) {
  const origSearch = search;
  // Если AniList недоступен (заблокирован без VPN) — мгновенно идём в Shikimori GraphQL + Jikan v4!
  if (isAniListBlockedNow()) {
    return await _shikiCatalogFallback(origSearch || '', type, o);
  }

  let ruPlan = null;
  if (hasRu(search)) {
    ruPlan = o._ruPlan || await resolveRuSearchPlan(search, type, o);
    if (ruPlan.bestEnQuery) search = ruPlan.bestEnQuery;
  }
  const { g, gn, tg, tgn, minTagRank, adOverride, ppOverride, yuriMode } = normalizeAniListGenresAndTags(o);
  const gql = 'query($s:String,$id:Int,$idMal:Int,$idMalIn:[Int],$t:MediaType,$p:Int,$pp:Int,$so:[MediaSort],$st:MediaStatus,$f:MediaFormat,$fn:MediaFormat,$c:CountryCode,$ad:Boolean,$pg:Int,$g:[String],$gn:[String],$sg:FuzzyDateInt,$sl:FuzzyDateInt,$ag:Int,$pl:Int,$el:Int,$eg:Int,$cl:Int,$cg:Int,$se:MediaSeason,$sy:Int,$tg:[String],$tgn:[String],$mtr:Int){Page(page:$p,perPage:$pp){media(search:$s,id:$id,idMal:$idMal,idMal_in:$idMalIn,type:$t,sort:$so,status:$st,format:$f,format_not:$fn,countryOfOrigin:$c,isAdult:$ad,popularity_greater:$pg,genre_in:$g,genre_not_in:$gn,startDate_greater:$sg,startDate_lesser:$sl,averageScore_greater:$ag,popularity_lesser:$pl,episodes_lesser:$el,episodes_greater:$eg,chapters_lesser:$cl,chapters_greater:$cg,season:$se,seasonYear:$sy,tag_in:$tg,tag_not_in:$tgn,minimumTagRank:$mtr){id idMal isAdult format siteUrl countryOfOrigin bannerImage trailer{id site} title{romaji english native} synonyms coverImage{large} description(asHtml:false) startDate{year month day} endDate{year month day} nextAiringEpisode{episode} averageScore episodes duration chapters volumes genres tags{name rank isMediaSpoiler} status source studios(isMain:true){nodes{name}} staff(perPage:12){edges{role node{name{full}}}} relations{edges{relationType node{id idMal type}}}}}}';
  const baseVars = { id: o.id || undefined, idMal: o.idMal || undefined, idMalIn: o.idMalIn || undefined, t: type, p: o.page || 1, pp: ppOverride || o.per || 10, so: o.sort || ['SEARCH_MATCH'], st: o.status, f: o.format, fn: o.fn, c: o.country, ad: adOverride, pg: o.pg, g, gn, sg: o.sg, sl: o.sl, ag: o.ag, pl: o.pl, el: o.el, eg: o.eg, cl: o.cl, cg: o.cg, se: o.se, sy: o.sy, tg, tgn, mtr: minTagRank };
  try {
    if (ruPlan && (o.page || 1) === 1 && !o.id && !o.idMal && !o.idMalIn && ruPlan.malIds.length) {
      const tasks = [
        fetchAniListGraphQL(gql, { ...baseVars, s: undefined, idMalIn: ruPlan.malIds.slice(0, 12), pp: Math.max(12, o.per || 12), so: ['POPULARITY_DESC'] }, 3600)
          .then(j => filterAndMapAniListMediaList(j.data?.Page?.media, type, yuriMode))
          .catch(() => [])
      ];
      const textQuery = ruPlan.bestEnQuery && !hasRu(ruPlan.bestEnQuery) ? ruPlan.bestEnQuery : '';
      if (textQuery) {
        tasks.push(
          fetchAniListGraphQL(gql, { ...baseVars, s: textQuery }, 3600)
            .then(j => filterAndMapAniListMediaList(j.data?.Page?.media, type, yuriMode))
            .catch(() => [])
        );
      }
      const parts = await Promise.all(tasks);
      const merged = interleaveAndDedupCatalogLists(parts);
      if (merged.length) return merged;
    }
    const j = await fetchAniListGraphQL(gql, { ...baseVars, s: search || undefined }, 2600);
    return filterAndMapAniListMediaList(j.data?.Page?.media, type, yuriMode);
  } catch (err) {
    if (!o.id) {
      const fbRes = await _shikiCatalogFallback(origSearch || search, type, o).catch(() => null);
      if (fbRes && fbRes.length) return fbRes;
    }
    throw err;
  }
}

// Прямой одиночный запрос к AniList GraphQL без каскадных повторов (для Primary-First водопада каталога)
async function _anilistDirectOnly(search, type, o = {}, extSignal = null) {
  if (isAniListBlockedNow()) return [];
  if (extSignal && extSignal.aborted) return [];
  let ruPlan = null;
  if (hasRu(search)) {
    ruPlan = o._ruPlan || await resolveRuSearchPlan(search, type, o, extSignal);
    if (extSignal && extSignal.aborted) return [];
    if (ruPlan.bestEnQuery) search = ruPlan.bestEnQuery;
  }
  const { g, gn, tg, tgn, minTagRank, adOverride, ppOverride, yuriMode } = normalizeAniListGenresAndTags(o);
  const gql = 'query($s:String,$id:Int,$idMal:Int,$idMalIn:[Int],$t:MediaType,$p:Int,$pp:Int,$so:[MediaSort],$st:MediaStatus,$f:MediaFormat,$fn:MediaFormat,$c:CountryCode,$ad:Boolean,$pg:Int,$g:[String],$gn:[String],$sg:FuzzyDateInt,$sl:FuzzyDateInt,$ag:Int,$pl:Int,$el:Int,$eg:Int,$cl:Int,$cg:Int,$se:MediaSeason,$sy:Int,$tg:[String],$tgn:[String],$mtr:Int){Page(page:$p,perPage:$pp){media(search:$s,id:$id,idMal:$idMal,idMal_in:$idMalIn,type:$t,sort:$so,status:$st,format:$f,format_not:$fn,countryOfOrigin:$c,isAdult:$ad,popularity_greater:$pg,genre_in:$g,genre_not_in:$gn,startDate_greater:$sg,startDate_lesser:$sl,averageScore_greater:$ag,popularity_lesser:$pl,episodes_lesser:$el,episodes_greater:$eg,chapters_lesser:$cl,chapters_greater:$cg,season:$se,seasonYear:$sy,tag_in:$tg,tag_not_in:$tgn,minimumTagRank:$mtr){id idMal isAdult format siteUrl countryOfOrigin bannerImage trailer{id site} title{romaji english native} synonyms coverImage{large} description(asHtml:false) startDate{year month day} endDate{year month day} nextAiringEpisode{episode} averageScore episodes duration chapters volumes genres tags{name rank isMediaSpoiler} status source studios(isMain:true){nodes{name}} staff(perPage:12){edges{role node{name{full}}}} relations{edges{relationType node{id idMal type}}}}}}';
  const reqTimeout = (search || o.id || o.idMal) ? 4500 : 3200;
  const baseVars = { id: o.id || undefined, idMal: o.idMal || undefined, idMalIn: o.idMalIn || undefined, t: type, p: o.page || 1, pp: ppOverride || o.per || 24, so: o.sort || ['POPULARITY_DESC'], st: o.status, f: o.format, fn: o.fn, c: o.country, ad: adOverride, pg: o.pg, g, gn, sg: o.sg, sl: o.sl, ag: o.ag, pl: o.pl, el: o.el, eg: o.eg, cl: o.cl, cg: o.cg, se: o.se, sy: o.sy, tg, tgn, mtr: minTagRank };

  // Для русского поиска на 1-й странице запрашиваем AniList И по точным MAL ID из Shikimori/RUC, И по лучшему EN/Romaji названию
  if (ruPlan && (o.page || 1) === 1 && !o.id && !o.idMal && !o.idMalIn) {
    const tasks = [];
    if (ruPlan.malIds.length) {
      tasks.push(
        fetchAniListGraphQL(gql, { ...baseVars, s: undefined, idMalIn: ruPlan.malIds.slice(0, 12), pp: Math.max(16, o.per || 24), so: ['POPULARITY_DESC'] }, reqTimeout, extSignal)
          .then(j => filterAndMapAniListMediaList(j.data?.Page?.media, type, yuriMode))
          .catch(() => [])
      );
    }
    const textQueries = [];
    if (ruPlan.bestEnQuery && !hasRu(ruPlan.bestEnQuery)) textQueries.push(ruPlan.bestEnQuery);
    if (!ruPlan.hasStrongRuMatch && ruPlan.translatedEn && !hasRu(ruPlan.translatedEn)
      && ruPlan.translatedEn.toLowerCase() !== (ruPlan.bestEnQuery || '').toLowerCase()) {
      textQueries.push(ruPlan.translatedEn);
    }
    textQueries.slice(0, 2).forEach(tq => {
      tasks.push(
        fetchAniListGraphQL(gql, { ...baseVars, s: tq, so: o.sort || ['SEARCH_MATCH'] }, reqTimeout, extSignal)
          .then(j => filterAndMapAniListMediaList(j.data?.Page?.media, type, yuriMode))
          .catch(() => [])
      );
    });
    if (tasks.length) {
      const parts = await Promise.all(tasks);
      return interleaveAndDedupCatalogLists(parts);
    }
    // Если русский запрос вообще не удалось перевести — не отправляем сырую кириллицу в AniList (он её не индексирует)
    if (hasRu(search)) return [];
  }

  const j = await fetchAniListGraphQL(gql, { ...baseVars, s: search || undefined }, reqTimeout, extSignal);
  return filterAndMapAniListMediaList(j.data?.Page?.media, type, yuriMode);
}

function getPersonalTmdbKey() {
  try {
    const raw = String(localStorage.getItem('tmdbKey') || '').trim();
    if (!raw || raw === DEFAULT_TMDB_KEY) return '';
    return raw;
  } catch (e) {
    return '';
  }
}

function getConfiguredTmdbProxyOrigin() {
  const candidates = [];
  try {
    if (typeof window !== 'undefined' && window.KIROKU_TMDB_PROXY_URL) {
      candidates.push(window.KIROKU_TMDB_PROXY_URL);
    }
  } catch (e) {}
  try {
    const lsProxy = localStorage.getItem('tmdbProxyUrl');
    if (lsProxy) candidates.push(lsProxy);
  } catch (e) {}
  const normalizeProxy = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeCustomTmdbProxyOrigin === 'function')
    ? KirokuEngine.normalizeCustomTmdbProxyOrigin
    : (u => (/^https:\/\//i.test(String(u || '').trim()) ? String(u).trim().replace(/\/+$/, '') : ''));
  for (const c of candidates) {
    const norm = normalizeProxy(c);
    if (norm) return norm;
  }
  return '';
}

const _rejectedPersonalTmdbKeyUntil = new Map();
let _lastInvalidPersonalKeyWarnTs = 0;
let _lastInvalidPersonalKeyWarnVal = '';
let _lastDefaultKeyWarnTs = 0;

function _warnInvalidPersonalTmdbKey(personalKey, usedMirrorFallback = false) {
  const now = Date.now();
  const keyStr = String(personalKey || '');
  if (_lastInvalidPersonalKeyWarnVal === keyStr && (now - _lastInvalidPersonalKeyWarnTs) < 60000) {
    return;
  }
  _lastInvalidPersonalKeyWarnVal = keyStr;
  _lastInvalidPersonalKeyWarnTs = now;
  if (typeof toast === 'function') {
    toast(
      usedMirrorFallback
        ? 'Личный ключ TMDB не подошёл — он сохранён, запрос выполнен через общий ключ.'
        : 'Личный ключ TMDB не подошёл (ключ сохранён и не удалён). Используется общий ключ.',
      true
    );
  }
}

function _warnDefaultTmdbKeyUnavailable() {
  const now = Date.now();
  if ((now - _lastDefaultKeyWarnTs) < 60000) return;
  _lastDefaultKeyWarnTs = now;
  if (typeof toast === 'function') {
    toast('Общий ключ TMDB временно отклонён или ограничен — использую резервные источники.', true);
  }
}

const getActiveTmdbKey = () => {
  const personal = getPersonalTmdbKey();
  if (personal) {
    const until = Number(_rejectedPersonalTmdbKeyUntil.get(personal)) || 0;
    if (until > Date.now()) return DEFAULT_TMDB_KEY;
    return personal;
  }
  return DEFAULT_TMDB_KEY;
};

// Запрос к TMDB с автоматическим обходом блокировки в РФ без VPN через проверенные зеркала (личный ключ уходит только на прямой api.themoviedb.org)
const TMDB_API_MIRROR_STORAGE_KEY = 'kiroku_tmdb_api_mirror_v1';
const _tmdbRouteBlockedUntil = new Map();

function _getTmdbApiRoutesForMonitor() {
  const routes = [];
  const proxyOrigin = getConfiguredTmdbProxyOrigin();
  if (proxyOrigin) {
    routes.push({ id: 'proxy', origin: proxyOrigin, kind: 'proxy', official: true });
  }
  const baseRoutes = (typeof KirokuEngine !== 'undefined' && Array.isArray(KirokuEngine.TMDB_API_ROUTES))
    ? KirokuEngine.TMDB_API_ROUTES
    : [
        { id: 'direct', origin: 'https://api.themoviedb.org/3', kind: 'direct' },
        { id: 'cub_red', origin: 'https://apitmdb.cub.red/3', kind: 'mirror' },
        { id: 'cub_black', origin: 'https://apitmdb.cub.black/3', kind: 'mirror' },
        { id: 'cub_notrip', origin: 'https://apitmdb.cubnotrip.top/3', kind: 'mirror' },
        { id: 'tmdb_alt', origin: 'https://api.tmdb.org/3', kind: 'mirror' }
      ];
  baseRoutes.forEach(r => routes.push({ ...r, official: r.kind === 'direct' || r.kind === 'proxy' }));
  return routes;
}

const _tmdbApiMirrorMonitor = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.createTmdbMirrorHealthMonitor === 'function')
  ? KirokuEngine.createTmdbMirrorHealthMonitor({ routes: _getTmdbApiRoutesForMonitor(), preferredId: '' })
  : {
      setRoutes: () => {},
      setPreferredId: () => {},
      chooseBestWorkingId: () => '',
      recordSuccess: () => null,
      recordFailure: () => null,
      getSummary: () => ({ preferredId: '', onlineCount: 0, totalCount: 0, routes: [] })
    };
window._tmdbApiMirrorMonitor = _tmdbApiMirrorMonitor;

let _tmdbStickyRoute = (() => {
  try {
    const allowedIds = _getTmdbApiRoutesForMonitor().map(r => r.id);
    const lsRaw = localStorage.getItem(TMDB_API_MIRROR_STORAGE_KEY);
    const ssRaw = sessionStorage.getItem('kiroku_tmdb_route_v1');
    const raw = lsRaw || ssRaw || '';
    if (!raw) return '';
    if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.parseRememberedTmdbMirrorEntry === 'function') {
      const parsed = KirokuEngine.parseRememberedTmdbMirrorEntry(raw, allowedIds);
      if (parsed && parsed.id) {
        _tmdbApiMirrorMonitor.setPreferredId(parsed.id, parsed);
        return parsed.id;
      }
      return '';
    }
    const clean = String(raw).trim();
    return allowedIds.includes(clean) ? clean : '';
  } catch (e) {
    return '';
  }
})();
let _tmdbRouteConfirmed = Boolean(_tmdbStickyRoute);

function _persistStickyTmdbRoute(routeId, latencyMs = 0) {
  const clean = String(routeId || '').trim();
  if (!clean) {
    _tmdbStickyRoute = '';
    _tmdbRouteConfirmed = false;
    try { sessionStorage.removeItem('kiroku_tmdb_route_v1'); } catch (e) {}
    try { localStorage.removeItem(TMDB_API_MIRROR_STORAGE_KEY); } catch (e) {}
    return;
  }
  _tmdbStickyRoute = clean;
  _tmdbRouteConfirmed = true;
  _tmdbRouteBlockedUntil.delete(clean);
  try { sessionStorage.setItem('kiroku_tmdb_route_v1', clean); } catch (e) {}
  try {
    const routeMeta = _getTmdbApiRoutesForMonitor().find(r => r.id === clean);
    const serialized = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.serializeRememberedTmdbMirrorEntry === 'function')
      ? KirokuEngine.serializeRememberedTmdbMirrorEntry({
          id: clean,
          kind: routeMeta ? routeMeta.kind : 'mirror',
          latencyMs,
          updatedAt: Date.now()
        })
      : JSON.stringify({ id: clean, kind: routeMeta ? routeMeta.kind : 'mirror', latencyMs: Math.round(Number(latencyMs) || 0), updatedAt: Date.now() });
    if (serialized) localStorage.setItem(TMDB_API_MIRROR_STORAGE_KEY, serialized);
  } catch (e) {}
}

function _saveStickyTmdbRoute(routeId, latencyMs = 0) {
  if (!routeId) return;
  _tmdbApiMirrorMonitor.setRoutes(_getTmdbApiRoutesForMonitor());
  if (latencyMs > 0) {
    _tmdbApiMirrorMonitor.recordSuccess(routeId, latencyMs);
  } else {
    _tmdbApiMirrorMonitor.setPreferredId(routeId, { updatedAt: Date.now() });
  }
  _persistStickyTmdbRoute(routeId, latencyMs);
}

function _markTmdbRouteFailed(routeId, errorMsg = '') {
  if (!routeId) return;
  const cooldownMs = (typeof KirokuEngine !== 'undefined' && Number(KirokuEngine.TMDB_MIRROR_FAIL_COOLDOWN_MS) > 0)
    ? Number(KirokuEngine.TMDB_MIRROR_FAIL_COOLDOWN_MS)
    : 2 * 60 * 1000;
  _tmdbRouteBlockedUntil.set(routeId, Date.now() + cooldownMs);
  _tmdbApiMirrorMonitor.setRoutes(_getTmdbApiRoutesForMonitor());
  _tmdbApiMirrorMonitor.recordFailure(routeId, errorMsg || 'не отвечает', Date.now(), cooldownMs);
  if (_tmdbStickyRoute === routeId) {
    const fallbackId = _tmdbApiMirrorMonitor.chooseBestWorkingId();
    _persistStickyTmdbRoute(fallbackId || '');
  }
}

window.getTmdbMirrorsStatusSummary = () => ({
  apiSummary: _tmdbApiMirrorMonitor.getSummary(),
  imgSummary: typeof window._tmdbImgMirrorMonitor?.getSummary === 'function'
    ? window._tmdbImgMirrorMonitor.getSummary()
    : null
});

window.probeTmdbMirrorsHealth = async (opts = {}) => {
  const timeoutMs = Math.max(1500, Number(opts.timeoutMs) || 4000);
  const proxyOrigin = getConfiguredTmdbProxyOrigin();
  const storedPersonalKey = getPersonalTmdbKey();
  const routesMeta = _getTmdbApiRoutesForMonitor();
  _tmdbApiMirrorMonitor.setRoutes(routesMeta);

  const probeTarget = `https://api.themoviedb.org/3/genre/movie/list?api_key=${encodeURIComponent(DEFAULT_TMDB_KEY)}&language=ru-RU`;
  const candidates = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.buildTmdbTransportCandidates === 'function')
    ? KirokuEngine.buildTmdbTransportCandidates(probeTarget, {
        preferredId: '',
        blockedUntil: {},
        nowMs: Date.now(),
        mirrorApiKey: DEFAULT_TMDB_KEY,
        directApiKey: storedPersonalKey || DEFAULT_TMDB_KEY,
        personalKeyUsed: false,
        proxyOrigin
      })
    : routesMeta.map(r => ({
        id: r.id,
        url: `${r.origin}/genre/movie/list?api_key=${encodeURIComponent(r.kind === 'direct' ? (storedPersonalKey || DEFAULT_TMDB_KEY) : DEFAULT_TMDB_KEY)}&language=ru-RU`,
        kind: r.kind,
        usesPersonalKey: false
      }));

  const validatePayload = data => (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.validateTmdbApiPayload === 'function')
    ? KirokuEngine.validateTmdbApiPayload(data)
    : { ok: Boolean(data && typeof data === 'object' && Array.isArray(data.genres)), isInvalidKey: Number(data?.status_code) === 7 };

  const probeOneApiRoute = async cand => {
    const startedAt = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(cand.url, { signal: ctrl.signal });
      let data = null;
      try { data = await r.json(); } catch (e) {}
      const lat = Math.max(1, Date.now() - startedAt);
      const check = validatePayload(data);
      if (r.status === 401 && check.isInvalidKey && cand.kind === 'direct' && storedPersonalKey) {
        // Повторим прямой домен с публичным ключом, если личный ключ не подошёл
        const pubUrl = cand.url.replace(/([?&]api_key=)[^&#]*/i, '$1' + encodeURIComponent(DEFAULT_TMDB_KEY));
        const r2 = await fetch(pubUrl, { signal: ctrl.signal });
        let data2 = null;
        try { data2 = await r2.json(); } catch (e) {}
        const lat2 = Math.max(1, Date.now() - startedAt);
        const check2 = validatePayload(data2);
        if (r2.ok && check2.ok) {
          _tmdbRouteBlockedUntil.delete(cand.id);
          _tmdbApiMirrorMonitor.recordSuccess(cand.id, lat2, Date.now(), { promotePreferred: false });
          return { id: cand.id, ok: true, latencyMs: lat2 };
        }
      }
      if (!r.ok || !check.ok) {
        const msg = r.status ? `HTTP ${r.status}` : 'некорректный ответ';
        _tmdbRouteBlockedUntil.set(cand.id, Date.now() + 2 * 60 * 1000);
        _tmdbApiMirrorMonitor.recordFailure(cand.id, msg);
        return { id: cand.id, ok: false, latencyMs: lat, error: msg };
      }
      _tmdbRouteBlockedUntil.delete(cand.id);
      _tmdbApiMirrorMonitor.recordSuccess(cand.id, lat, Date.now(), { promotePreferred: false });
      return { id: cand.id, ok: true, latencyMs: lat };
    } catch (e) {
      const lat = Math.max(1, Date.now() - startedAt);
      const msg = e?.name === 'AbortError' ? 'таймаут' : (e?.message || 'ошибка сети');
      _tmdbRouteBlockedUntil.set(cand.id, Date.now() + 2 * 60 * 1000);
      _tmdbApiMirrorMonitor.recordFailure(cand.id, msg);
      return { id: cand.id, ok: false, latencyMs: lat, error: msg };
    } finally {
      clearTimeout(timer);
    }
  };

  const apiResults = await Promise.all(candidates.map(probeOneApiRoute));
  const bestApiId = _tmdbApiMirrorMonitor.chooseBestWorkingId();
  if (bestApiId) {
    const bestRes = apiResults.find(x => x.id === bestApiId && x.ok);
    _tmdbApiMirrorMonitor.setPreferredId(bestApiId, { latencyMs: bestRes ? bestRes.latencyMs : 0, updatedAt: Date.now() });
    _persistStickyTmdbRoute(bestApiId, bestRes ? bestRes.latencyMs : 0);
  } else {
    _persistStickyTmdbRoute('');
  }

  let imgSummary = typeof window._tmdbImgMirrorMonitor?.getSummary === 'function'
    ? window._tmdbImgMirrorMonitor.getSummary()
    : null;
  if (opts.probeImages !== false && typeof window.probeTmdbImageMirrorsHealth === 'function') {
    imgSummary = await window.probeTmdbImageMirrorsHealth({ timeoutMs: Math.min(timeoutMs, 3800) });
  }

  return {
    apiSummary: _tmdbApiMirrorMonitor.getSummary(),
    imgSummary
  };
};

async function fetchTmdbJson(targetUrl, timeoutMs = 4500, _retriedDefaultKey = false, signal = null,
    deadline = Date.now() + Math.max(3000, Number(timeoutMs) || 4500) * 2) {
  signal?.throwIfAborted();
  const storedPersonalKey = getPersonalTmdbKey();
  const proxyOrigin = getConfiguredTmdbProxyOrigin();
  const urlApiKey = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.extractTmdbApiKeyFromUrl === 'function')
    ? KirokuEngine.extractTmdbApiKeyFromUrl(targetUrl)
    : '';
  const hasPersonalInRequest = !_retriedDefaultKey && Boolean(
    (storedPersonalKey && (!urlApiKey || urlApiKey === storedPersonalKey))
    || (urlApiKey && urlApiKey !== DEFAULT_TMDB_KEY)
  );
  const directKeyForAttempt = _retriedDefaultKey
    ? DEFAULT_TMDB_KEY
    : (hasPersonalInRequest ? (urlApiKey || storedPersonalKey || DEFAULT_TMDB_KEY) : DEFAULT_TMDB_KEY);

  const sanitizeMirrorFallbackUrl = u => String(u || '').replace(/([?&]api_key=)[^&#]*/i, '$1' + encodeURIComponent(DEFAULT_TMDB_KEY));
  const candidates = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.buildTmdbTransportCandidates === 'function')
    ? KirokuEngine.buildTmdbTransportCandidates(targetUrl, {
        preferredId: _tmdbStickyRoute,
        blockedUntil: _tmdbRouteBlockedUntil,
        nowMs: Date.now(),
        mirrorApiKey: DEFAULT_TMDB_KEY,
        directApiKey: directKeyForAttempt,
        personalKeyUsed: hasPersonalInRequest,
        proxyOrigin
      })
    : [
        { id: 'direct', url: sanitizeMirrorFallbackUrl(targetUrl).replace(DEFAULT_TMDB_KEY, encodeURIComponent(directKeyForAttempt)), kind: 'direct', usesPersonalKey: hasPersonalInRequest },
        { id: 'cub_red', url: sanitizeMirrorFallbackUrl(targetUrl).replace(/^https?:\/\/api\.themoviedb\.org\/3/i, 'https://apitmdb.cub.red/3'), kind: 'mirror', usesPersonalKey: false },
        { id: 'cub_black', url: sanitizeMirrorFallbackUrl(targetUrl).replace(/^https?:\/\/api\.themoviedb\.org\/3/i, 'https://apitmdb.cub.black/3'), kind: 'mirror', usesPersonalKey: false },
        { id: 'cub_notrip', url: sanitizeMirrorFallbackUrl(targetUrl).replace(/^https?:\/\/api\.themoviedb\.org\/3/i, 'https://apitmdb.cubnotrip.top/3'), kind: 'mirror', usesPersonalKey: false },
        { id: 'tmdb_alt', url: sanitizeMirrorFallbackUrl(targetUrl).replace(/^https?:\/\/api\.themoviedb\.org\/3/i, 'https://api.tmdb.org/3'), kind: 'mirror', usesPersonalKey: false }
      ];

  const validatePayload = data => (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.validateTmdbApiPayload === 'function')
    ? KirokuEngine.validateTmdbApiPayload(data)
    : { ok: Boolean(data && typeof data === 'object' && data.success !== false), isInvalidKey: Number(data?.status_code) === 7 };

  const controllers = new Set();
  const tryCandidate = async cand => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('Время ожидания TMDB истекло');
    const reqTimeout = Math.min(remaining, Math.max(1500, Math.floor(timeoutMs * 0.65)));
    const reqStartedAt = Date.now();
    const ctrl = new AbortController();
    controllers.add(ctrl);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, reqTimeout);
    try {
      const r = await fetch(cand.url, { signal: ctrl.signal });
      let data = null;
      try { data = await waitForCatalogRequest(r.json(), ctrl.signal); } catch (parseErr) {}
      ctrl.signal.throwIfAborted();
      const check = validatePayload(data);
      if (r.status === 401 && check.isInvalidKey) {
        const outcome = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.evaluateTmdbInvalidKeyOutcome === 'function')
          ? KirokuEngine.evaluateTmdbInvalidKeyOutcome({
              isInvalidKey: true,
              routeKind: cand.kind,
              usesPersonalKey: Boolean(cand.usesPersonalKey),
              hasOtherCandidates: candidates.length > 1,
              alreadyRetriedDefaultKey: _retriedDefaultKey
            })
          : {
              shouldDeleteStoredPersonalKey: false,
              shouldWarnPersonalKey: Boolean(cand.usesPersonalKey),
              shouldWarnDefaultKey: !cand.usesPersonalKey && candidates.length <= 1,
              shouldAbortOtherCandidates: false,
              shouldRetryWithDefaultKey: Boolean(cand.usesPersonalKey) && !_retriedDefaultKey,
              markRouteFailed: !cand.usesPersonalKey
            };
        const err = new Error('ключ TMDB не подошёл');
        err.isInvalidTmdbKey = true;
        err.wasPersonalKey = Boolean(cand.usesPersonalKey);
        err.routeId = cand.id;
        err.keyOutcome = outcome;
        if (outcome.markRouteFailed) {
          _markTmdbRouteFailed(cand.id, 'ключ не подошёл (401)');
        } else if (cand.usesPersonalKey && directKeyForAttempt) {
          _rejectedPersonalTmdbKeyUntil.set(directKeyForAttempt, Date.now() + 60000);
          if (_tmdbStickyRoute === cand.id) {
            _persistStickyTmdbRoute('');
          }
        }
        throw err;
      }
      if (!r.ok || !check.ok) {
        throw new Error('HTTP ' + r.status);
      }
      _saveStickyTmdbRoute(cand.id, Math.max(1, Date.now() - reqStartedAt));
      return data;
    } catch (e) {
      if (timedOut) _markTmdbRouteFailed(cand.id, 'таймаут');
      else if (!e?.isInvalidTmdbKey && !ctrl.signal.aborted) {
        _markTmdbRouteFailed(cand.id, e?.message || 'ошибка сети');
      }
      throw e;
    } finally {
      clearTimeout(timer);
      controllers.delete(ctrl);
    }
  };

  if (!candidates.length) throw new Error('TMDB URL missing');
  let invalidPersonalKeySeen = false;
  try {
    // Второй адрес подключается при задержке. Остальные занимают освободившиеся места.
    const result = await new Promise((resolve, reject) => {
      let next = 0, pending = 0, settled = false, timer;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        controllers.forEach(ctrl => ctrl.abort());
        fn(value);
      };
      const cancel = () => finish(reject, signal.reason);
      const launch = () => {
        if (settled || pending >= 2 || next >= candidates.length) return;
        pending++;
        tryCandidate(candidates[next++]).then(data => finish(resolve, data), err => {
          if (settled) return;
          pending--;
          if (err?.wasPersonalKey) invalidPersonalKeySeen = true;
          if (next < candidates.length) launch();
          else if (!pending) finish(reject, err);
        });
      };
      signal?.addEventListener('abort', cancel, { once: true });
      launch();
      if (candidates.length > 1) timer = setTimeout(launch, _tmdbRouteConfirmed ? 1200 : 400);
    });
    if (invalidPersonalKeySeen) {
      _warnInvalidPersonalTmdbKey(directKeyForAttempt, true);
    }
    return result;
  } catch (e) {
    signal?.throwIfAborted();
    const personalRejected = invalidPersonalKeySeen || Boolean(e?.isInvalidTmdbKey && e?.wasPersonalKey);
    if (personalRejected && !_retriedDefaultKey) {
      // Личный ключ НЕ удаляем из localStorage — предупреждаем пользователя и повторяем через общий ключ
      _warnInvalidPersonalTmdbKey(directKeyForAttempt, false);
      const fallbackUrl = sanitizeMirrorFallbackUrl(targetUrl);
      return await fetchTmdbJson(fallbackUrl, timeoutMs, true, signal, deadline);
    }
    if (e?.isInvalidTmdbKey && !e?.wasPersonalKey) {
      _warnDefaultTmdbKeyUnavailable();
    }
    throw e;
  }
}

async function _tmdbRaw(search, path, media, page = 1, signal = null) {
  const k = getActiveTmdbKey();
  const includeAdultTmdb = ($('cgAge')?.value || '') !== 'no';
  const targetUrl = path
    ? `https://api.themoviedb.org/3${path}${path.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(k)}&language=ru-RU&page=${page}`
    : `https://api.themoviedb.org/3/search/multi?api_key=${encodeURIComponent(k)}&language=ru-RU&include_adult=${includeAdultTmdb ? 'true' : 'false'}&query=${encodeURIComponent(search)}&page=${page}`;
  const j = await fetchTmdbJson(targetUrl, 4500, false, signal);
  const nowMs = Date.now();
  const isReturningFilter = Boolean(path && path.includes('with_status=0'));
  return (j.results || []).map(x => ({...x, media_type: x.media_type || media})).filter(x => x.media_type === 'movie' || x.media_type === 'tv').slice(0, path ? 20 : 12).map(x => {
    const orig = x.original_title || x.original_name || '', ids = x.genre_ids || [];
    const relDateStr = x.release_date || x.first_air_date || '';
    const isUpc = Boolean(relDateStr && new Date(relDateStr).getTime() > nowMs);
    const p342 = x.poster_path ? 'https://image.tmdb.org/t/p/w342' + x.poster_path : '';
    const p500 = x.poster_path ? 'https://image.tmdb.org/t/p/w500' + x.poster_path : '';
    const meta = KirokuEngine.normalizeTmdbSeriesMetadata(x, x.media_type);
    const originCountry = meta.originCountry || [];
    const origLang = x.original_language || '';
    const isTmdbAnime = ids.includes(16) && (origLang === 'ja' || originCountry.includes('JP'));
    const isAnimatedSeries = x.media_type === 'tv' && ids.includes(16) && !isTmdbAnime;
    return {
      title: x.title || x.name, en: origLang === 'en' ? orig : '', orig, alt: '',
      isAdult: Boolean(x.adult),
      poster: p342,
      posterFallbacks: [p342, p500].filter(Boolean),
      banner: x.backdrop_path ? 'https://image.tmdb.org/t/p/w780' + x.backdrop_path : '',
      ongoing: meta.ongoing || (!x.status && x.media_type === 'tv' && isReturningFilter && !isUpc),
      dur: meta.dur,
      eps: meta.eps,
      upcoming: isUpc,
      releaseStatus: x.status || (isUpc ? 'NOT_YET_RELEASED' : ''),
      year: relDateStr.slice(0, 4), ext: x.vote_count ? x.vote_average.toFixed(1) : '',
      tags: ids.map(g => TG[g]).filter(Boolean),
      tmdbGenreIds: ids,
      origLang,
      originCountry,
      isTmdbAnime,
      isAnimatedSeries,
      format: x.media_type === 'tv' ? 'TV' : 'MOVIE',
      tmdb: x.media_type + '/' + x.id, src: 'TMDB', url: 'https://www.themoviedb.org/' + x.media_type + '/' + x.id, desc: x.overview || '',
      category: x.media_type === 'tv' ? 'Сериал' : 'Фильм'
    };
  });
}

const ALC = new Map();
function cached(fn) {
  return async (...a) => {
    const k = JSON.stringify(a), h = ALC.get(k);
    if (h && Date.now() - h.t < 6e5) return h.v.map(r => ({...r}));
    const v = await fn(...a);
    if (Array.isArray(v) && v.length) {
      ALC.set(k, {t: Date.now(), v});
      if (ALC.size > 100) ALC.delete(ALC.keys().next().value);
    }
    return Array.isArray(v) ? v.map(r => ({...r})) : [];
  };
}
const anilist = cached(_anilistRaw);
const tmdb = cached(_tmdbRaw);
const _tmdbDetailCache = new Map();

async function tmdbInfo(r) {
  if (!r || !r.tmdb) return {};
  if (_tmdbDetailCache.has(r.tmdb)) return { ..._tmdbDetailCache.get(r.tmdb) };
  const k = getActiveTmdbKey();
  const d = await fetchTmdbJson(`https://api.themoviedb.org/3/${r.tmdb}?api_key=${encodeURIComponent(k)}&language=ru-RU&append_to_response=credits,videos,external_ids&include_video_language=ru,en,null`);
  const dir = (d.credits?.crew || []).filter(c => c.job === 'Director').map(c => c.name), by = (d.created_by || []).map(c => c.name);
  const castNames = (d.credits?.cast || []).slice(0, 6).map(c => c.name).filter(Boolean).join(', ');
  const vids = (d.videos?.results || []).filter(v => String(v.site || '').toLowerCase() === 'youtube');
  const pickedVid = vids.find(v => v.type === 'Trailer' && v.iso_639_1 === 'ru')
    || vids.find(v => v.type === 'Trailer' && v.official)
    || vids.find(v => v.type === 'Trailer')
    || vids[0];
  const trailerId = cleanYoutubeId(pickedVid?.key);
  const explicitType = String(r.tmdb).split('/')[0];
  const normMeta = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeTmdbSeriesMetadata === 'function')
    ? KirokuEngine.normalizeTmdbSeriesMetadata(d, explicitType)
    : null;
  const seasonsMeta = normMeta?.seasonsMeta || (Array.isArray(d.seasons)
    ? d.seasons
        .filter(s => Number(s.season_number) > 0 && Number(s.episode_count) > 0)
        .map(s => ({ n: Number(s.season_number), eps: Number(s.episode_count) }))
        .sort((a, b) => a.n - b.n)
    : []);
  const originCountry = normMeta?.originCountry || (Array.isArray(d.origin_country) ? d.origin_country : []);
  const origLang = normMeta?.origLang ?? (d.original_language || '');
  const genreIds = normMeta?.tmdbGenreIds || (Array.isArray(d.genres) ? d.genres.map(g => Number(g.id)).filter(Boolean) : []);
  const isTmdbAnime = normMeta ? normMeta.isTmdbAnime : (genreIds.includes(16) && (origLang === 'ja' || originCountry.includes('JP')));
  const isAnimatedSeries = normMeta ? normMeta.isAnimatedSeries : (explicitType === 'tv' && genreIds.includes(16) && !isTmdbAnime);
  const out = {
    mediaType: normMeta ? normMeta.mediaType : (explicitType === 'tv' ? 'tv' : 'movie'),
    category: normMeta ? normMeta.category : (explicitType === 'tv' ? 'Сериал' : 'Фильм'),
    format: normMeta ? normMeta.format : (explicitType === 'tv' ? 'TV' : 'MOVIE'),
    author: [...new Set([...by, ...dir])].slice(0, 2).join(', '),
    studio: (d.production_companies || []).slice(0, 2).map(c => c.name).join(', '),
    cast: castNames,
    countries: (d.production_countries || []).map(c => c.name).filter(Boolean).slice(0, 3).join(', '),
    ongoing: normMeta ? normMeta.ongoing : (d.status === 'Returning Series' || d.status === 'In Production'),
    upcoming: normMeta ? normMeta.upcoming : (d.status === 'Planned' || d.status === 'Post Production' || d.status === 'Rumored'),
    releaseStatus: normMeta ? normMeta.releaseStatus : '',
    dur: normMeta ? normMeta.dur : (explicitType === 'tv' ? ((d.episode_run_time || [])[0] || d.last_episode_to_air?.runtime || 0) : (d.runtime || 0)),
    eps: normMeta ? normMeta.eps : (d.number_of_episodes || (seasonsMeta.length ? seasonsMeta.reduce((s, x) => s + x.eps, 0) : 0)),
    seasons: normMeta ? normMeta.seasons : (d.number_of_seasons || seasonsMeta.length || 0),
    seasonsMeta: seasonsMeta.length ? seasonsMeta : undefined,
    tmdbGenreIds: genreIds.length ? genreIds : undefined,
    origLang,
    originCountry: originCountry.length ? originCountry : undefined,
    isTmdbAnime,
    isAnimatedSeries,
    trailerId,
    imdbId: d.external_ids?.imdb_id || '',
    tmdbCollectionId: d.belongs_to_collection?.id ? String(d.belongs_to_collection.id) : '',
    endDate: normMeta ? normMeta.endDate : (d.last_air_date || ''),
    endYear: normMeta ? normMeta.endYear : (d.last_air_date ? String(d.last_air_date).slice(0, 4) : ''),
    banner: d.backdrop_path ? 'https://image.tmdb.org/t/p/w780' + d.backdrop_path : ''
  };
  if (d.overview && (!r.desc || !hasRu(r.desc))) out.desc = d.overview;
  if (Array.isArray(d.genres) && d.genres.length) out.tags = d.genres.map(g => g.name || TG[g.id]).filter(Boolean);
  if (d.vote_count && d.vote_average) { out.ext = d.vote_average.toFixed(1); out.extSrc = 'TMDB'; }
  _tmdbDetailCache.set(r.tmdb, out);
  if (_tmdbDetailCache.size > 100) _tmdbDetailCache.delete(_tmdbDetailCache.keys().next().value);
  return { ...out };
}

// ---------- Расчёт времени просмотра и пересмотров (Б4) ----------
function formatWatchTimeRu(totalMinutes, missing = 0) {
  if (!totalMinutes) return missing ? 'нет данных' : '0 часов';
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor(totalMinutes / 60) % 24;
  const minutes = totalMinutes % 60;
  const duration = [
    days && `${days} ${pluralRu(days, 'день', 'дня', 'дней')}`,
    hours && `${hours} ${pluralRu(hours, 'час', 'часа', 'часов')}`,
    minutes && `${minutes} мин`
  ].filter(Boolean).join(' ');
  return missing ? `минимум ${duration}` : duration;
}

function isCompletedItem(item) {
  return KirokuEngine.hasCompletedItem(item);
}

// Фоновое связывание коллекции с каталогом объявлено ниже в блоке управления данными

// ---------- Статистика и блоки Профиля ----------
const MON = ['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'], PAL = ['#7c5cff','#38bdf8','#10b981','#f59e0b','#ec4899','#ef4444'];
function topBy(f) { const c = {}; getVisibleItems().forEach(i => f(i).forEach(x => c[x] = (c[x] || 0) + 1)); return Object.entries(c).sort((a, b) => b[1] - a[1]); }

function computeProgressChartData(visList, nowMs = Date.now()) {
  const list = Array.isArray(visList) ? visList.filter(Boolean) : [];
  const catDefs = [
    { key: 'Аниме', label: 'Аниме', color: '#7c5cff', match: i => i.category === 'Аниме' },
    { key: 'Кино и сериалы', label: 'Фильмы и сериалы', color: '#38bdf8', match: i => (typeof KINO !== 'undefined' ? KINO : ['Фильм', 'Сериал', 'Мультфильм']).includes(i.category) },
    { key: 'Манга', label: 'Манга', color: '#f59e0b', match: i => i.category === 'Манга' },
    { key: 'Ранобэ', label: 'Ранобэ', color: '#ec4899', match: i => i.category === 'Ранобэ' }
  ];
  const categories = catDefs.map(def => {
    const sub = list.filter(def.match);
    const done = sub.filter(isCompletedItem).length;
    const total = sub.length;
    return {
      key: def.key,
      label: def.label,
      color: def.color,
      done,
      total,
      pct: total ? Math.round((done / total) * 100) : 0
    };
  });
  const totalCount = list.length;
  const totalDone = list.filter(isCompletedItem).length;
  const totalPct = totalCount ? Math.round((totalDone / totalCount) * 100) : 0;

  const baseDate = new Date(nowMs);
  const months = [];
  const monthMap = new Map();
  for (let offset = 5; offset >= 0; offset--) {
    const d = new Date(baseDate.getFullYear(), baseDate.getMonth() - offset, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const bucket = {
      key,
      label: MON[d.getMonth()] || '',
      year: d.getFullYear(),
      added: 0,
      completed: 0
    };
    months.push(bucket);
    monthMap.set(key, bucket);
  }
  const toMonthKey = ts => {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    const d = new Date(n);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };
  list.forEach(it => {
    const addTs = Number(it.addedAt) || (typeof born === 'function' ? born(it) : 0);
    const addKey = toMonthKey(addTs);
    if (addKey && monthMap.has(addKey)) monthMap.get(addKey).added++;
    if (isCompletedItem(it)) {
      const compTs = KirokuEngine.parseCollectionDate(it.completedAt);
      const compKey = toMonthKey(compTs);
      if (compKey && monthMap.has(compKey)) monthMap.get(compKey).completed++;
    }
  });
  const maxMonthVal = Math.max(1, ...months.map(m => Math.max(m.added, m.completed)));
  return { categories, months, maxMonthVal, totalCount, totalDone, totalPct };
}

function buildProgressChartNode(visList) {
  const data = computeProgressChartData(visList);
  if (!data.totalCount) {
    return el('div', 'meta', 'Добавь тайтлы в коллекцию, чтобы увидеть график прогресса.');
  }
  const wrap = el('div', 'progress-chart-box');

  const catPanel = el('div', 'prog-panel');
  const catHdr = el('div', 'prog-panel-title');
  const catCountMeta = el('span', 'meta', `${data.totalDone} / ${data.totalCount} (${data.totalPct}%)`);
  catCountMeta.style.margin = '0';
  catHdr.append(el('span', null, 'Завершение по категориям'), catCountMeta);
  const catList = el('div', 'prog-cat-list');

  const rowsToRender = [
    ...data.categories.filter(c => c.total > 0),
    { key: 'all', label: 'Общий прогресс', color: '#10b981', done: data.totalDone, total: data.totalCount, pct: data.totalPct }
  ];
  rowsToRender.forEach(row => {
    const rEl = el('div', 'prog-cat-row');
    const meta = el('div', 'prog-cat-meta');
    meta.append(el('span', null, row.label), el('b', null, `${row.done} / ${row.total} (${row.pct}%)`));
    const track = el('div', 'prog-bar-track');
    const fill = el('div', 'prog-bar-fill');
    fill.style.width = `${row.pct}%`;
    fill.style.background = row.color;
    track.append(fill);
    rEl.append(meta, track);
    catList.append(rEl);
  });
  catPanel.append(catHdr, catList);

  const actPanel = el('div', 'prog-panel');
  const actHdr = el('div', 'prog-panel-title');
  const actSub = el('span', 'meta', 'за 6 месяцев');
  actSub.style.margin = '0';
  actHdr.append(el('span', null, 'Динамика активности'), actSub);

  const svgWrap = el('div', 'prog-svg-wrap');
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'prog-svg-chart');
  svg.setAttribute('viewBox', '0 0 320 150');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'График активности за последние 6 месяцев');

  const topPad = 18;
  const chartBottom = 124;
  const chartHeight = chartBottom - topPad;
  [0, 0.5, 1].forEach(ratio => {
    const y = Math.round(chartBottom - chartHeight * ratio) + 0.5;
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', '8');
    line.setAttribute('x2', '312');
    line.setAttribute('y1', String(y));
    line.setAttribute('y2', String(y));
    line.setAttribute('stroke', ratio === 0 ? 'rgba(148,163,184,0.35)' : 'rgba(148,163,184,0.14)');
    line.setAttribute('stroke-width', '1');
    svg.appendChild(line);
  });

  const colW = 300 / data.months.length;
  data.months.forEach((m, idx) => {
    const cx = 10 + colW * idx + colW / 2;
    const barW = 13;
    const gap = 4;
    const addH = m.added ? Math.max(4, Math.round((m.added / data.maxMonthVal) * chartHeight)) : 2;
    const compH = m.completed ? Math.max(4, Math.round((m.completed / data.maxMonthVal) * chartHeight)) : 2;

    const g = document.createElementNS(ns, 'g');
    const titleEl = document.createElementNS(ns, 'title');
    titleEl.textContent = `${m.label} ${m.year}: добавлено ${m.added}, завершено ${m.completed}`;
    g.appendChild(titleEl);

    const rectAdd = document.createElementNS(ns, 'rect');
    rectAdd.setAttribute('class', 'prog-svg-bar');
    rectAdd.setAttribute('x', String(Math.round(cx - barW - gap / 2)));
    rectAdd.setAttribute('y', String(chartBottom - addH));
    rectAdd.setAttribute('width', String(barW));
    rectAdd.setAttribute('height', String(addH));
    rectAdd.setAttribute('rx', '3');
    rectAdd.setAttribute('fill', '#7c5cff');
    rectAdd.setAttribute('fill-opacity', m.added ? '0.82' : '0.18');
    g.appendChild(rectAdd);

    const rectComp = document.createElementNS(ns, 'rect');
    rectComp.setAttribute('class', 'prog-svg-bar');
    rectComp.setAttribute('x', String(Math.round(cx + gap / 2)));
    rectComp.setAttribute('y', String(chartBottom - compH));
    rectComp.setAttribute('width', String(barW));
    rectComp.setAttribute('height', String(compH));
    rectComp.setAttribute('rx', '3');
    rectComp.setAttribute('fill', '#10b981');
    rectComp.setAttribute('fill-opacity', m.completed ? '0.92' : '0.18');
    g.appendChild(rectComp);

    const topCount = Math.max(m.added, m.completed);
    if (topCount > 0) {
      const valTxt = document.createElementNS(ns, 'text');
      valTxt.setAttribute('x', String(Math.round(cx)));
      valTxt.setAttribute('y', String(Math.max(11, chartBottom - Math.max(addH, compH) - 4)));
      valTxt.setAttribute('text-anchor', 'middle');
      valTxt.setAttribute('font-size', '10');
      valTxt.setAttribute('font-weight', '700');
      valTxt.setAttribute('fill', 'currentColor');
      valTxt.textContent = `${m.added}/${m.completed}`;
      g.appendChild(valTxt);
    }

    const lbl = document.createElementNS(ns, 'text');
    lbl.setAttribute('x', String(Math.round(cx)));
    lbl.setAttribute('y', '142');
    lbl.setAttribute('text-anchor', 'middle');
    lbl.setAttribute('font-size', '10.5');
    lbl.setAttribute('fill', '#94a3b8');
    lbl.textContent = m.label;
    g.appendChild(lbl);

    svg.appendChild(g);
  });

  const legend = el('div', 'prog-chart-legend');
  const legAdd = el('span');
  const dotAdd = el('i');
  dotAdd.style.background = '#7c5cff';
  legAdd.append(dotAdd, document.createTextNode('Добавлено'));
  const legComp = el('span');
  const dotComp = el('i');
  dotComp.style.background = '#10b981';
  legComp.append(dotComp, document.createTextNode('Завершено'));
  legend.append(legAdd, legComp);

  svgWrap.append(svg, legend);
  actPanel.append(actHdr, svgWrap, el('div', 'meta', 'По месяцам учитываются только завершения с известной датой.'));
  wrap.append(catPanel, actPanel);
  return wrap;
}

function buildStats(b) {
  const vis = getVisibleItems();
  b.replaceChildren();
  if (!vis.length) {
    b.append(el('div', 'msg', 'В коллекции пока нет тайтлов для расчёта статистики.'));
    return;
  }

  const total = vis.length;
  const avgMine = arr => {
    const rated = arr.filter(i => num(i.rating) > 0);
    return rated.length ? (rated.reduce((s, i) => s + num(i.rating), 0) / rated.length).toFixed(1).replace(/\.0$/, '') + ' / 10' : '—';
  };
  const pctStr = cnt => Math.round((cnt / Math.max(1, total)) * 100) + '%';

  // Верхние сводные показатели
  const kpiRow = el('div', 'stats-kpi-row');
  const addKpi = (val, lbl) => {
    const box = el('div', 'stats-kpi-box');
    box.append(el('b', null, String(val)), el('span', null, lbl));
    kpiRow.append(box);
  };
  const media = KirokuEngine.computeMediaStats(vis);
  const frStats = KirokuEngine.computeFranchiseStats(vis);
  const doneCount = media.completedItems;
  addKpi(`${total} шт.`, 'Всего в коллекции');
  addKpi(`${doneCount} шт. (${pctStr(doneCount)})`, 'Завершено хотя бы раз');
  addKpi(`${frStats.completedFranchises} из ${frStats.totalFranchises}`, 'Франшиз завершено');
  addKpi(avgMine(vis), 'Средняя оценка');
  addKpi(formatWatchTimeRu(media.watchedMinutes, media.missingWatchTime), 'Время просмотра');
  if (media.rewatches > 0) addKpi(String(media.rewatches), 'Завершённых пересмотров');
  b.append(kpiRow);
  b.append(el('div', 'meta', 'Франшиза считается завершённой, если в коллекции есть минимум две её части и каждая завершена хотя бы раз.'));
  if (media.missingWatchTime) {
    b.append(el('div', 'meta', `Время учтено частично. Не хватает данных о длительности или числе серий у ${media.missingWatchTime} ${pluralRu(media.missingWatchTime, 'тайтла', 'тайтлов', 'тайтлов')}.`));
  }

  // Круговые диаграммы (donut-графики) по статусам и по категориям с легендой
  const makeDonutCard = (title, entries) => {
    const card = el('div', 'stats-donut-card');
    card.append(el('h4', null, title));
    const activeEntries = entries.filter(e => e.count > 0);
    const sum = activeEntries.reduce((s, e) => s + e.count, 0) || 1;
    const row = el('div', 'row');
    row.style.gap = '14px';
    row.style.alignItems = 'center';
    const donut = el('div', 'donut');
    const legend = el('div', 'lg');
    legend.style.flex = '1';
    let acc = 0;
    const gradParts = [];
    activeEntries.forEach((entry, idx) => {
      const startPct = (acc / sum) * 100;
      acc += entry.count;
      const endPct = (acc / sum) * 100;
      const color = entry.color || PAL[idx % PAL.length];
      gradParts.push(`${color} ${startPct.toFixed(1)}% ${endPct.toFixed(1)}%`);
      const lgRow = el('div');
      lgRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12.5px';
      const left = el('span');
      left.style.cssText = 'display:inline-flex;align-items:center;gap:7px';
      const dot = el('i');
      dot.style.background = color;
      left.append(dot, document.createTextNode(entry.label));
      const right = el('b', null, `${entry.count} шт. (${Math.round((entry.count / sum) * 100)}%)`);
      right.style.fontSize = '12px';
      lgRow.append(left, right);
      legend.append(lgRow);
    });
    donut.style.background = gradParts.length ? `conic-gradient(${gradParts.join(',')})` : 'var(--bd)';
    row.append(donut, legend);
    card.append(row);
    return card;
  };

  const statusEntries = [
    { label: 'В планах', count: vis.filter(i => i.status === 'В планах').length, color: '#a855f7' },
    { label: 'Смотрю / Читаю', count: vis.filter(i => i.status === 'Смотрю/Читаю' || i.status === 'Пересматриваю').length, color: '#10b981' },
    { label: 'Просмотрено / Прочитано', count: vis.filter(i => i.status === 'Просмотрено/Прочитано').length, color: '#38bdf8' },
    { label: 'Отложено', count: vis.filter(i => i.status === 'Отложено').length, color: '#f59e0b' },
    { label: 'Брошено', count: vis.filter(i => i.status === 'Брошено').length, color: '#ef4444' }
  ];
  const typeDefs = [
    { label: 'Аниме', flt: i => i.category === 'Аниме', color: '#7c5cff' },
    { label: 'Фильмы', flt: i => i.category === 'Фильм' || i.category === 'Мультфильм', color: '#38bdf8' },
    { label: 'Сериалы', flt: i => i.category === 'Сериал', color: '#10b981' },
    { label: 'Манга', flt: i => i.category === 'Манга', color: '#f59e0b' },
    { label: 'Ранобэ', flt: i => i.category === 'Ранобэ', color: '#ec4899' }
  ];
  const catEntries = typeDefs.map(td => ({ label: td.label, count: vis.filter(td.flt).length, color: td.color }));

  const donutsGrid = el('div', 'stats-grid-2');
  donutsGrid.append(
    makeDonutCard('По статусам', statusEntries),
    makeDonutCard('По категориям', catEntries)
  );
  b.append(donutsGrid);

  const progWrap = el('div', 'anix-sec-card');
  progWrap.style.margin = '10px 0';
  progWrap.append(el('h4', null, '📈 График прогресса'), buildProgressChartNode(vis));
  b.append(progWrap);

  const addSection = (title, rows) => {
    if (!rows.length) return;
    const det = el('details', 'stats-acc');
    const sum = el('summary', 'stats-acc-sum');
    const meta = el('span', 'stats-acc-meta');
    meta.append(el('span', 'stats-acc-cnt', String(rows.length)), el('span', 'stats-acc-chev', '▸'));
    sum.append(el('span', null, title), meta);
    const body = el('div', 'stats-acc-body');
    rows.forEach(([label, valText]) => {
      const r = el('div', 'sr');
      r.append(el('span', null, label), el('span', 'sr-val', valText));
      body.append(r);
    });
    det.append(sum, body);
    b.append(det);
  };

  // 1. По типам (Аниме, Фильмы, Сериалы, Манга, Ранобэ): точное количество штук цифрами и средняя оценка
  const typeRows = typeDefs.map(td => {
    const arr = vis.filter(td.flt);
    return [td.label, `${arr.length} шт. · ср. оценка: ${avgMine(arr)}`];
  });
  addSection('По типам (количество и средняя оценка)', typeRows);

  // 2. По статусам (В планах, Смотрю, Просмотрено, Отложено, Брошено, Любимое): точное количество штук и доля в %
  const favCount = vis.filter(i => i.fav).length;
  const rewatchingCount = vis.filter(i => i.status === 'Пересматриваю').length;
  const statusRows = [
    ['В планах', statusEntries[0].count],
    ['Смотрю / Читаю', vis.filter(i => i.status === 'Смотрю/Читаю').length],
    ['Просмотрено / Прочитано', statusEntries[2].count],
    ['Отложено', statusEntries[3].count],
    ['Пересматриваю', rewatchingCount],
    ['Брошено', statusEntries[4].count],
    ['❤ Любимое', favCount]
  ].map(([lbl, cnt]) => [lbl, `${cnt} шт. (${pctStr(cnt)})`]);
  addSection('По статусам (количество и доля в коллекции)', statusRows);

  // 3. Частые жанры и теги: в процентах (%) от коллекции и количеством, без зелёных полосок
  const tc = {};
  vis.forEach(i => (i.tags || []).forEach(t => { tc[t] = (tc[t] || 0) + 1; }));
  const tagRows = Object.entries(tc)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([t, c]) => [t, `${pctStr(c)} (${c} шт.)`]);
  addSection('Частые жанры и теги', tagRows);

  // Дополнительные аккуратные сводки без полосок
  const myTop = vis.filter(i => num(i.rating) > 0).sort((a, b) => num(b.rating) - num(a.rating)).slice(0, 5);
  if (myTop.length) {
    addSection('Топ по моей оценке', myTop.map(i => [i.title, `★ ${i.rating} / 10`]));
  }
  const cntWithPct = f => {
    const c = {};
    vis.forEach(i => f(i).forEach(x => { c[x] = (c[x] || 0) + 1; }));
    return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t, n]) => [t, `${n} шт. (${pctStr(n)})`]);
  };
  const decMap = {};
  vis.forEach(i => { if (i.year) { const d = Math.floor(i.year / 10) * 10 + '-е'; decMap[d] = (decMap[d] || 0) + 1; } });
  const decRows = Object.entries(decMap).sort((a, b) => parseInt(a[0]) - parseInt(b[0])).map(([d, n]) => [d, `${n} шт. (${pctStr(n)})`]);
  addSection('По десятилетиям', decRows);
  addSection('Топ студий', cntWithPct(i => spl(i.studio)));
  addSection('Топ авторов и режиссёров', cntWithPct(i => spl(i.author)));
}

const openFullStatsModal = () => {
  $('hybMorePop')?.classList.remove('open');
  $('colMorePop')?.classList.remove('open');
  buildStats($('statsBody'));
  $('statsModal').style.display = 'flex';
};
if ($('statsBtn')) $('statsBtn').onclick = openFullStatsModal;
if ($('colStatsBtn')) $('colStatsBtn').onclick = openFullStatsModal;

// В мобильной шапке только значок. Текст в профиле повторяет его текущее состояние.
if ($('profileSync') && $('syncState')) {
  const button = $('profileSync');
  const source = $('syncState');
  const mirrorStatus = () => {
    const label = source.getAttribute('aria-label');
    button.hidden = !label;
    button.textContent = [source.querySelector('.sync-ic')?.textContent, label].join(' ');
    button.title = source.title;
    button.disabled = source.dataset.syncAction === 'noop';
  };
  new MutationObserver(mirrorStatus).observe(source, {childList:true});
  mirrorStatus();
  button.onclick = () => source.click();
}

function addProfileStripControls(header, strip) {
  for (const step of [-1, 1]) {
    const arrow = el('button', 'profile-arrow', step < 0 ? '‹' : '›');
    arrow.type = 'button';
    arrow.setAttribute('aria-label', step < 0 ? 'Прокрутить назад' : 'Прокрутить вперёд');
    arrow.onclick = () => strip.scrollBy({ left: Math.round(strip.clientWidth * 0.85) * step });
    header.append(arrow);
  }
}

function profStrips() {
  const vis = getVisibleItems();
  const box = $('profStrips'); if (!box) return;
  box.replaceChildren();
  const favList = vis
    .filter(i => i.fav)
    .sort((a, b) => (num(b.rating) || num(b.extRating)) - (num(a.rating) || num(a.extRating)))
    .slice(0, 18);

  if (favList.length) {
    const card = el('div', 'anix-sec-card');
    const hdr = el('div', 'prof-strip-hdr');
    hdr.append(el('h4', 'sec', `Любимые произведения (${favList.length})`));
    const w = el('div', 'strip');
    addProfileStripControls(hdr, w);
    card.append(hdr);
    favList.forEach(i => {
      const m = el('button', 'mini'), im = el('img');
      m.type = 'button';
      im.alt = '';
      im.loading = 'lazy'; applyPosterImg(im, i.poster, i);
      m.append(im, el('span', null, i.title));
      m.onclick = () => openFullTitlePage(i);
      w.append(m);
    });
    card.append(w);
    box.append(card);
  }

  const favChars = prof.favChars || [];
  if (favChars.length) {
    const card = el('div', 'anix-sec-card');
    const hdr = el('div', 'prof-strip-hdr');
    hdr.append(el('h4', 'sec', `Мои любимые герои (${favChars.length})`));
    const allBtn = el('button', 'btn btn-s prof-strip-all-btn', 'Все →');
    allBtn.type = 'button';
    allBtn.onclick = () => {
      if (typeof openFavCharsTab === 'function') openFavCharsTab();
    };
    hdr.append(allBtn);
    card.append(hdr);
    const w = el('div', 'strip profile-characters');
    addProfileStripControls(hdr, w);
    favChars.forEach(fc => {
      const m = el('button', 'mini'), im = el('img');
      m.type = 'button';
      im.alt = '';
      im.loading = 'lazy'; applyPosterImg(im, fc.img, null);
      m.append(im, el('span', null, fc.name));
      m.onclick = () => openCharacterPopup(fc);
      w.append(m);
    });
    card.append(w);
    box.append(card);
  }
}

function profStats() {
  profStrips();
}
if ($('hybMoreBtn')) {
  $('hybMoreBtn').onclick = e => {
    e.stopPropagation();
    $('hybMorePop')?.classList.toggle('open');
  };
}
if ($('colMoreBtn')) {
  $('colMoreBtn').onclick = e => {
    e.stopPropagation();
    $('colMorePop')?.classList.toggle('open');
  };
}
$('accBtn').onclick = e => { e.stopPropagation(); $('accMenu').classList.toggle('open'); };
$('accProfile').onclick = () => { document.querySelector('.tab[data-v="profile"]')?.click(); };

$('rndBtn').onclick = () => {
  if (!lastList.length) return toast('В текущем списке пусто. Попробуй сбросить фильтры.');
  openFullTitlePage(lastList[Math.floor(Math.random() * lastList.length)]);
};

// ---------- Чипы активных фильтров «Моей коллекции» с быстрым сбросом в один клик (Идея №4) ----------
function renderChips() {
  const box = $('chips'); if (!box) return; box.replaceChildren();
  const state = {
    searchQuery: $('searchInput')?.value || '',
    cat: typeof cat !== 'undefined' ? cat : 'Всё',
    kind: typeof kind !== 'undefined' ? kind : 'Все',
    animeSubKind: typeof animeSubKind !== 'undefined' ? animeSubKind : 'Все',
    videoSubKind: typeof videoSubKind !== 'undefined' ? videoSubKind : 'Все',
    status: $('statusFilter')?.value || 'Все',
    ongOnly: Boolean(ongOnly),
    finOnly: Boolean(finOnly),
    progFilter: typeof progFilter !== 'undefined' ? progFilter : 'all',
    genres: [...genreModes].map(([key, mode]) => ({key, mode, name: collectionGenreNames.get(key)})),
    listValue: $('listFilter')?.value || 'Все',
    listLabel: $('listFilter')?.selectedOptions?.[0]?.textContent || '',
    xf
  };
  const info = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.collectCollectionActiveFilters === 'function')
    ? KirokuEngine.collectCollectionActiveFilters(state)
    : (() => {
        const filters = [];
        if (state.searchQuery.trim()) filters.push({ key: 'search', label: '🔍 «' + state.searchQuery.trim() + '»' });
        if (state.cat !== 'Всё') filters.push({ key: 'cat', label: 'Категория: ' + (state.cat === 'Кино и сериалы' ? 'Фильмы и сериалы' : state.cat) });
        if (state.status !== 'Все') filters.push({ key: 'status', label: getStatusLabelForCategory(state.status, state.cat) });
        if (state.ongOnly) filters.push({ key: 'ongOnly', label: 'Онгоинг' });
        if (state.finOnly) filters.push({ key: 'finOnly', label: 'Завершено' });
        if (state.progFilter === 'in_progress') filters.push({ key: 'progFilter', label: '▶ В процессе' });
        else if (state.progFilter === 'unfinished') filters.push({ key: 'progFilter', label: '⏳ Недосмотрено' });
        for (const g of state.genres) filters.push({key:'tag', genre:g.key, label:(g.mode === 1 ? '✓ ' : '− ') + g.name});
        if (state.listValue !== 'Все') filters.push({ key: 'list', label: state.listLabel });
        if (state.xf && state.xf.v) filters.push({ key: 'xf', label: `${{author: 'Автор', studio: 'Студия', source: 'Источник'}[state.xf.k] || 'Фильтр'}: ${state.xf.v}` });
        return { filters, totalCount: filters.length, showResetAll: filters.length >= 2 };
      })();

  if (!info.filters.length) return;

  if (info.showResetAll) {
    const resetAllBtn = el('button', 'chip cg-chip-reset-all col-chip-reset-all', `✕ Сбросить (${info.totalCount})`);
    resetAllBtn.type = 'button';
    resetAllBtn.title = 'Сбросить все активные фильтры в один клик';
    resetAllBtn.setAttribute('aria-label', `Сбросить все активные фильтры (${info.totalCount})`);
    resetAllBtn.onclick = () => {
      if (typeof resetAllCollectionFilters === 'function') resetAllCollectionFilters(false);
    };
    box.append(resetAllBtn);
  }

  const removeHandlers = {
    progFilter: () => {
      if (typeof progFilter !== 'undefined') progFilter = 'all';
      $('progInProgressBtn')?.classList.remove('on');
      $('progUnfinishedBtn')?.classList.remove('on');
      render(false);
    },
    search: () => { if ($('searchInput')) $('searchInput').value = ''; render(false); },
    cat: () => { if (typeof resetCollectionCategoryToAll === 'function') resetCollectionCategoryToAll(true); },
    kind: () => {
      kind = 'Все';
      document.querySelectorAll('#kindFilters .kb').forEach(x => x.classList.toggle('on', x.dataset.k === 'Все'));
      if ($('colKindDropdownBtn')) $('colKindDropdownBtn').textContent = 'Вид: Все виды ▾';
      render(false);
    },
    animeSubKind: () => {
      animeSubKind = 'Все';
      document.querySelectorAll('#animeKindFilters .kb').forEach(x => x.classList.toggle('on', x.dataset.ak === 'Все'));
      if ($('colAnimeKindDropdownBtn')) $('colAnimeKindDropdownBtn').textContent = 'Вид: Все аниме ▾';
      render(false);
    },
    videoSubKind: () => {
      videoSubKind = 'Все';
      document.querySelectorAll('#videoKindFilters .kb').forEach(x => x.classList.toggle('on', x.dataset.vk === 'Все'));
      if ($('colVideoKindDropdownBtn')) $('colVideoKindDropdownBtn').textContent = 'Вид: Все ▾';
      render(false);
    },
    status: () => { if ($('statusFilter')) $('statusFilter').value = 'Все'; render(false); },
    ongOnly: () => { ongOnly = false; $('ongBtn')?.classList.remove('on'); render(false); },
    finOnly: () => { finOnly = false; $('finBtn')?.classList.remove('on'); render(false); },
    tag: key => { genreModes.delete(key); syncGenreButtons(); render(false); },
    list: () => {
      if ($('listFilter')) $('listFilter').value = 'Все';
      if (typeof syncListFilterActionButtons === 'function') syncListFilterActionButtons();
      if (typeof renderMyListsFolderBlock === 'function') renderMyListsFolderBlock();
      render(false);
    },
    xf: () => { xf = null; render(false); }
  };

  info.filters.forEach(f => {
    const c = el('button', 'chip', f.label + ' ✕');
    c.type = 'button';
    c.dataset.filterKey = f.key;
    c.title = 'Убрать фильтр: ' + f.label;
    c.onclick = f.key === 'tag' ? () => removeHandlers.tag(f.genre) : removeHandlers[f.key] || (() => render(false));
    box.append(c);
  });
}

window._recentlyDeletedIds = window._recentlyDeletedIds || new Set();

function selHas(id) {
  if (id == null) return false;
  return selSet.has(id) || selSet.has(Number(id)) || selSet.has(String(id));
}
function selAdd(id) {
  if (id == null) return;
  selSet.delete(String(id));
  selSet.delete(Number(id));
  const numId = Number(id);
  selSet.add(Number.isNaN(numId) ? String(id) : numId);
}
function selDelete(id) {
  selSet.delete(id);
  selSet.delete(Number(id));
  selSet.delete(String(id));
}

function collectionCardSelectionIds(card) {
  return card._selectionIds || (card.dataset.id ? [card.dataset.id] : []);
}

function syncCollectionCardSelection(card) {
  if (!card.classList.contains('card')) return;
  const ids = selMode ? collectionCardSelectionIds(card) : [];
  card.classList.toggle('sel', ids.length > 0 && ids.every(selHas));
}

function hiddenSelectionCount() {
  if (!selSet.size || lastList.length === items.length) return 0;
  let hidden = selSet.size;
  for (const i of lastList) {
    if (selHas(i.id) && --hidden === 0) break;
  }
  return hidden;
}

function selPaint() {
  [...grid.children].forEach(syncCollectionCardSelection);
  const link = $('selLinkCatBtn');
  if (link) {
    link.disabled = !selSet.size || !items.some(i => selHas(i.id) && !KirokuEngine.hasManualOrigin(i));
    link.hidden = selSet.size > 0 && link.disabled;
  }
  const hidden = hiddenSelectionCount();
  if ($('selN')) $('selN').textContent = 'Выбрано: ' + selSet.size + (hidden ? ' · Скрыто фильтрами: ' + hidden : '');
  if ($('selAllBtn')) $('selAllBtn').textContent = `Выбрать все (${lastList.length})`;
}

function selToggle(on) {
  selMode = on;
  if (!on) {
    selSet.clear();
    $('selSecGroup')?.classList.remove('open');
  }
  $('selbar').style.display = on ? 'flex' : 'none';
  $('selBtn').classList.toggle('on', on);
  document.body.classList.toggle('selmode', on);
  selPaint();
}
if ($('selMoreMobBtn')) {
  $('selMoreMobBtn').onclick = e => {
    e.stopPropagation();
    const grp = $('selSecGroup');
    if (!grp) return;
    const isOpen = grp.classList.toggle('open');
    $('selMoreMobBtn').textContent = isOpen ? '▴ Скрыть' : '⋯ Ещё';
  };
}

grid.addEventListener('click', e => {
  if (!selMode) return;
  const c = e.target.closest('.card');
  if (!c) return;
  e.preventDefault();
  e.stopPropagation();
  const ids = collectionCardSelectionIds(c);
  const selected = ids.every(selHas);
  ids.forEach(selected ? selDelete : selAdd);
  selPaint();
}, true);

$('selBtn').onclick = () => selToggle(!selMode);
$('selOff').onclick = () => selToggle(false);

if ($('selAllBtn')) {
  $('selAllBtn').onclick = () => {
    selSet.clear();
    lastList.forEach(i => selAdd(i.id));
    selPaint();
  };
}
if ($('selClearBtn')) {
  $('selClearBtn').onclick = () => {
    selSet.clear();
    selPaint();
  };
}
if ($('selInvBtn')) {
  $('selInvBtn').onclick = () => {
    lastList.forEach(i => {
      if (selHas(i.id)) selDelete(i.id);
      else selAdd(i.id);
    });
    selPaint();
  };
}
function syncBulkStatusSelects(activeCategory) {
  const targetCat = activeCategory !== undefined ? activeCategory : cat;
  if ($('selByStatus')) {
    $('selByStatus').replaceChildren(
      new Option('Выбрать всё в статусе…', ''),
      ...STATS.map(x => new Option(getStatusLabelForCategory(x, targetCat), x)),
      new Option('❤ В любимом', '__fav__')
    );
  }
  if ($('selSt')) {
    $('selSt').replaceChildren(
      new Option('Сменить статус…', ''),
      ...STATS.map(x => new Option(getStatusLabelForCategory(x, targetCat), x))
    );
  }
}
syncBulkStatusSelects(cat);
if ($('selByStatus')) {
  $('selByStatus').onchange = () => {
    const v = $('selByStatus').value;
    $('selByStatus').value = '';
    if (!v) return;
    const pool = (lastList || []).filter(i => v === '__fav__' ? !!i.fav : i.status === v);
    pool.forEach(i => selAdd(i.id));
    selPaint();
    toast(`Выделено в текущем списке: ${pool.length} шт.`);
  };
}

$('selSt').onchange = async () => {
  const v = $('selSt').value;
  $('selSt').value = '';
  if (!v || !selSet.size) return;
  const session = _cloudSessionToken;
  const hit = items.filter(i => selHas(i.id));
  if (!hit.length) return;
  const hidden = hiddenSelectionCount();
  if (hit.length > 1 || hidden) {
    const warning = hidden ? ` Из них скрыто фильтрами — ${hidden}.` : '';
    if (!await uiConfirm(`Установить статус «${v}» для выбранных записей (${hit.length})?${warning}`, 'Изменить')) return;
    if (session !== _cloudSessionToken) return;
    const current = new Set(items.filter(i => selHas(i.id)));
    if (hit.length !== current.size || hit.some(i => !current.has(i))) return toast('Список изменился. Проверь выбор ещё раз.', true);
  }
  hit.forEach(i => {
    KirokuEngine.applyCollectionStatus(i, v);
    i.needsReview = false;
  });
  const result = await batchSaveItems(hit);
  if (session !== _cloudSessionToken) return;
  profCloud(true);
  refresh();
  if (!result.localSaved) return toast('Не удалось сохранить изменения в браузере. Скачай копию до закрытия вкладки.', true);
  const allRead = hit.length > 0 && hit.every(i => isReadCategory(i.category));
  const allWatch = hit.length > 0 && hit.every(i => !isReadCategory(i.category));
  const lblCat = allRead ? 'Манга' : (allWatch ? 'Аниме' : 'Все');
  toast(`Статус «${getStatusLabelForCategory(v, lblCat)}» установлен для ${hit.length} тайтлов`);
};

$('selList').onclick = async () => {
  if (!selSet.size) return toast('Сначала выбери тайтлы');
  const existingFolders = typeof getAllUserCollectionNames === 'function'
    ? getAllUserCollectionNames()
    : [...new Set([...(prof.customLists || []), ...items.flatMap(i => i.lists || [])])].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ru'));
  let pickedName = '', newInput = null;
  const ok = await dlgOpen(() => {
    $('dlgTitle').textContent = `📁 Добавить в подборку (${selSet.size} шт.)`;
    $('dlgText').textContent = existingFolders.length ? 'Нажми на созданную подборку или введи новую ниже:' : 'Создай новую подборку для выбранных тайтлов:';
    const body = $('dlgBody'); body.replaceChildren();
    if (existingFolders.length) {
      const chipsWrap = el('div', 'chips');
      existingFolders.forEach(fn => {
        const b = el('button', 'btn btn-s', '📁 ' + fn);
        b.type = 'button';
        b.style.cssText = 'padding:7px 12px;font-size:13px';
        b.onclick = () => {
          pickedName = fn;
          $('dlgOk').click();
        };
        chipsWrap.append(b);
      });
      body.append(chipsWrap);
    }
    newInput = el('input');
    newInput.placeholder = 'Или название новой подборки…';
    newInput.onkeydown = e => { if (e.key === 'Enter') $('dlgOk').click(); };
    body.append(newInput);
  }, 'Добавить', false, () => (pickedName || (newInput?.value || '').trim()));

  const nm = (ok || '').trim();
  if (!nm) return;
  if (typeof isSystemManualFolder === 'function' && isSystemManualFolder(nm)) {
    return toast('Системная подборка для ручных тайтлов наполняется автоматически — вручную добавлять в неё нельзя.', true);
  }
  const hit = items.filter(i => selHas(i.id));
  prof.customLists = prof.customLists || [];
  if (!prof.customLists.some(x => x.toLowerCase() === nm.toLowerCase())) prof.customLists.push(nm);
  hit.forEach(i => {
    i.lists = typeof getUserListsForItem === 'function' ? getUserListsForItem(i) : (i.lists || []);
    if (!i.lists.some(x => x.toLowerCase() === nm.toLowerCase())) i.lists.push(nm);
  });
  profCloud();
  await batchSaveItems(hit);
  refresh();
  toast(`В подборку «${nm}» добавлено: ${hit.length}`);
};

if ($('selUnlist')) {
  $('selUnlist').onclick = async () => {
    if (!selSet.size) return toast('Сначала выбери тайтлы');
    const hit = items.filter(i => selHas(i.id));
    const rawFoldersInSel = [...new Set(hit.flatMap(i => (typeof getUserListsForItem === 'function' ? getUserListsForItem(i) : (i.lists || []))))];
    const foldersInSel = rawFoldersInSel.filter(Boolean).sort((a, b) => a.localeCompare(b, 'ru'));
    if (!foldersInSel.length) return toast('У выбранных тайтлов нет пользовательских подборок');
    let pickedFolder = null;
    const ok = await dlgOpen(() => {
      $('dlgTitle').textContent = `📁− Убрать из подборки (${hit.length} шт.)`;
      $('dlgText').textContent = 'Нажми на подборку, из которой хочешь убрать выбранные тайтлы:';
      const body = $('dlgBody'); body.replaceChildren();
      const chipsWrap = el('div', 'chips');
      foldersInSel.forEach(fn => {
        const b = el('button', 'btn btn-s', '✕ ' + fn);
        b.type = 'button';
        b.style.cssText = 'padding:7px 12px;font-size:13px';
        b.onclick = () => { pickedFolder = fn.toLowerCase(); $('dlgOk').click(); };
        chipsWrap.append(b);
      });
      const allB = el('button', 'btn btn-d', '🗑 Убрать из всех пользовательских подборок');
      allB.type = 'button';
      allB.style.cssText = 'padding:7px 12px;font-size:13px';
      allB.onclick = () => { pickedFolder = '__ALL__'; $('dlgOk').click(); };
      body.append(chipsWrap, allB);
    }, 'Готово', false, () => pickedFolder);

    if (!ok) return;
    hit.forEach(i => {
      if (ok === '__ALL__') i.lists = [];
      else i.lists = (typeof getUserListsForItem === 'function' ? getUserListsForItem(i) : (i.lists || [])).filter(x => x.toLowerCase() !== ok);
    });
    await batchSaveItems(hit);
    refresh();
    toast(ok === '__ALL__' ? `Убрано из всех пользовательских подборок (${hit.length} шт.)` : `Убрано из подборки (${hit.length} шт.)`);
  };
}

if ($('selFavBtn')) {
  $('selFavBtn').onclick = async () => {
    if (!selSet.size) return toast('Сначала выбери тайтлы');
    const hit = items.filter(i => selHas(i.id));
    const turnOn = hit.some(i => !i.fav);
    hit.forEach(i => { i.fav = turnOn; });
    await batchSaveItems(hit);
    refresh();
    toast(turnOn ? `Добавлено в ❤ Любимое: ${hit.length} шт.` : `Убрано из ❤ Любимого: ${hit.length} шт.`);
  };
}

if ($('selLinkCatBtn')) {
  $('selLinkCatBtn').onclick = async () => {
    if (!selSet.size) return toast('Сначала выбери тайтлы');
    const hit = items.filter(i => selHas(i.id) && !KirokuEngine.hasManualOrigin(i));
    if (!hit.length) return;
    selToggle(false);
    await startCatalogLinkingForList(hit, true);
  };
}

$('selDel').onclick = async () => {
  if (!selSet.size) return toast('Сначала выбери тайтлы');
  const toDelete = items.filter(i => selHas(i.id));
  if (!toDelete.length) return;
  const hiddenSelectedCount = hiddenSelectionCount();
  const hiddenNote = hiddenSelectedCount > 0
    ? `⚠ Внимание: из выбранных сейчас НЕ видно на экране (скрыто фильтрами): ${hiddenSelectedCount} шт.\n\nЧтобы подтвердить удаление, введи число ${toDelete.length}:`
    : `Все выбранные тайтлы видны в текущем списке.\nЧтобы подтвердить удаление, введи число ${toDelete.length}:`;
  const typedCount = await uiPrompt(
    `Удаление ${toDelete.length} тайтлов`,
    '',
    String(toDelete.length),
    hiddenNote
  );
  if (String(typedCount || '').trim() !== String(toDelete.length)) return toast('Массовое удаление отменено (число не совпало)');
  selToggle(false);
  await batchDeleteItemsWithUndo(toDelete, `Удалено тайтлов: ${toDelete.length}`);
};

document.querySelectorAll('#botnav button').forEach(b => b.onclick = () => {
  const g = b.dataset.go || 'catalog';
  document.querySelector(`.tab[data-v="${g}"]`)?.click();
  window.scrollTo({top: 0, behavior: 'smooth'});
});

const handleCreateNewListPrompt = async () => {
  const name = ((await uiPrompt('Создать новую подборку (папку)', '', 'Например: Любимое фэнтези, Шедевры...')) || '').trim();
  if (!name) return;
  if (typeof isSystemManualFolder === 'function' && isSystemManualFolder(name)) {
    return toast(`Название «${name}» уже занято системной подборкой. Выбери другое.`, true);
  }
  prof.customLists = prof.customLists || [];
  if (!prof.customLists.some(x => x.toLowerCase() === name.toLowerCase())) {
    prof.customLists.push(name);
    prof.listMeta = prof.listMeta || {};
    const existingMetaKey = Object.keys(prof.listMeta).find(k => k.toLowerCase() === name.toLowerCase());
    if (!existingMetaKey) prof.listMeta[name] = { desc: '', cn: '' };
  }
  profCloud(); refreshLists(name.toLowerCase()); render();
  toast(`Подборка «${name}» создана!`);
};
$('createListBtn').onclick = handleCreateNewListPrompt;
if ($('createListTopBtn')) $('createListTopBtn').onclick = handleCreateNewListPrompt;
if ($('deleteListBtn')) {
  $('deleteListBtn').onclick = () => {
    const curVal = $('listFilter').value;
    if (!curVal || curVal === 'Все') return;
    if (typeof isSystemManualFolder === 'function' && isSystemManualFolder(curVal)) {
      toast('Системную подборку нельзя удалить — её можно только переименовать.', true);
      return;
    }
    deleteCollectionFolder(curVal);
  };
}
$('manageListBtn').onclick = async () => {
  const curVal = $('listFilter').value;
  if (!curVal || curVal === 'Все') return;
  await listEdit(curVal);
};

// ---------- Каталог (AniList и TMDB) с кликабельной панелью жанров/тегов, полосой подкатегорий и живой подборкой ----------
// Часть 1 п.4: Убрана кнопка «✕ Не показывать в каталоге» (.hid / cgHid)
// Часть 1 п.5: Не восстанавливаем старые жанровые фильтры из localStorage при перезагрузке страницы, чтобы выдача не оказывалась скрыто урезанной на телефоне
const cg = {
  g: 'Аниме',
  page: 1,
  q: '',
  t: 0,
  hide: false,
  ongOnly: false,
  finOnly: false,
  groupFranchises: (() => { try { return localStorage.getItem('cgGroupFranchises') === '1'; } catch (e) { return false; } })(),
  min: 0,
  feedSeedPage: 1
}, cgGrid = $('cgGrid');
let _cgLookupIdx = null;
let _cgLookupCount = -1;
function getCatalogLookupIndex(forceRebuild = false) {
  if (forceRebuild || _cgLookupIdx?.pool !== items || _cgLookupCount !== items.length) {
    _cgLookupIdx = buildCollectionLookupIndex(items);
    _cgLookupCount = items.length;
  }
  return _cgLookupIdx;
}
const has = r => Boolean(findInCollectionWithIndex(r, getCatalogLookupIndex()));
const cgKey = r => r.url || r.title + '|' + r.category;
try { localStorage.removeItem('cgHid'); localStorage.removeItem('cgTagStateV2'); } catch (e) {}

// Кэш готовых страниц каталога (10 мин) + AbortController и дебаунс тегов
const _cgPageCache = (typeof window !== 'undefined' && window.KirokuEngine && window.KirokuEngine.createCatalogCache)
  ? window.KirokuEngine.createCatalogCache(600000, 60)
  : null;
let _cgAbortCtrl = null;
let _cgTagDebounceTimer = null;
function scheduleCgLoad(delayMs = 320) {
  clearTimeout(_cgTagDebounceTimer);
  _cgTagDebounceTimer = setTimeout(() => {
    _cgTagDebounceTimer = null;
    cgLoad(true);
  }, delayMs);
}

// Состояние кликабельных жанров и тегов: Map(key -> 1 (включить, зелёный) | -1 (исключить, красный))
const cgTagState = new Map();

function isCatalogItemFinished(r) {
  if (!r) return false;
  if (r.ongoing || r.upcoming) return false;
  const rawSt = String(r.releaseStatus || '').trim().toUpperCase();
  if (r.category === 'Сериал' && !rawSt) return false;
  if (rawSt) {
    if (['RELEASING', 'ONGOING', 'AIRING', 'PUBLISHING', 'NOT_YET_RELEASED', 'ANONS', 'UPCOMING', 'HIATUS', 'PLANNED', 'IN PRODUCTION', 'RETURNING SERIES', 'CURRENTLY AIRING', 'NOT YET AIRED', 'NOT YET PUBLISHED'].includes(rawSt)) {
      return false;
    }
  }
  if (typeof getItemReleaseState === 'function') {
    return getItemReleaseState(r) === 'finished';
  }
  return true;
}

const cgPass = r => !(cg.hide && has(r)) && (!cg.ongOnly || r.ongoing) && (!cg.finOnly || isCatalogItemFinished(r)) && num(r.ext) >= cg.min;

const CLASSIC_GENRES = [
  ['g:Action', 'Экшен'], ['g:Adventure', 'Приключения'], ['g:Comedy', 'Комедия'], ['g:Drama', 'Драма'],
  ['g:Ecchi', 'Этти'], ['g:Fantasy', 'Фэнтези'], ['g:Hentai', 'Хентай (18+)'], ['g:Mahou Shoujo', 'Махо-сёдзё'],
  ['g:Mecha', 'Меха'], ['g:Music', 'Музыка'], ['g:Mystery', 'Детектив'], ['g:Psychological', 'Психология'],
  ['g:Romance', 'Романтика'], ['g:Sci-Fi', 'Научная фантастика'], ['g:Slice of Life', 'Повседневность'],
  ['g:Sports', 'Спорт'], ['g:Supernatural', 'Сверхъестественное'], ['g:Thriller', 'Триллер'], ['g:Horror', 'Ужасы']
];
const ROMANCE_REL_TAGS = [
  ["t:Shoujo Ai", "Сёдзё-ай (лёгкая романтика)"],
  ["t:Yuri", "Юри (откровенная / этти / 18+)"],
  ["t:Yaoi", "Яой (Yaoi — мужская любовь)"],
  ["t:Age Gap", "Разница в возрасте (Age Gap)"], ["t:Love Triangle", "Любовный треугольник"],
  ["t:Unrequited Love", "Безответная любовь"], ["t:Harem", "Гарем"], ["t:Reverse Harem", "Обратный гарем"],
  ["t:Marriage", "Брак / Семейные узы"], ["t:Cohabitation", "Совместная жизнь"]
];
const THEME_PLOT_TAGS = [
  ["t:Magic", "Магия (Magic)"], ["t:Animals", "Животные (Animals)"],
  ["t:Gore", "Жестокость и насилие (Gore / Violence)"], ["t:Slavery", "Рабство (Slavery)"],
  ["t:Isekai", "Исэкай"], ["t:Reincarnation", "Реинкарнация"], ["t:Vampire", "Вампиры"], ["t:Demons", "Демоны"],
  ["t:Dragons", "Драконы"], ["t:Elf", "Эльфы"], ["t:Witch", "Ведьмы"], ["t:Cyberpunk", "Киберпанк"],
  ["t:Post-Apocalyptic", "Постапокалипсис"], ["t:Time Travel", "Путешествия во времени"],
  ["t:Survival", "Выживание"], ["t:Revenge", "Месть"], ["t:Detective", "Детектив"],
  ["t:Military", "Военное"], ["t:School", "Школа"], ["t:Mythology", "Мифология"], ["t:Space", "Космос"]
];
const EXTRA_SENSITIVE_TAGS = [
  ["t:Drugs", "Наркотики (Narcotics / Drugs)"], ["t:Crime", "Криминал и мафия"], ["t:Yakuza", "Якудза"],
  ["t:Bullying", "Буллинг / Травля"], ["t:Tragedy", "Трагедия"], ["t:Death Game", "Игра на выживание"],
  ["t:Body Horror", "Боди-хоррор"], ["t:Amnesia", "Амнезия"], ["t:Yandere", "Яндере"], ["t:Tsundere", "Цундере"],
  ["t:Anti-Hero", "Антигерой"], ["t:Monster Girl", "Монстро-девочки"], ["t:Idol", "Айдолы"],
  ["t:Video Games", "Видеоигры"], ["t:Iyashikei", "Ийясикэй (Умиротворение)"],
  ["t:Seinen", "Демография: Сэйнэн"], ["t:Shounen", "Демография: Сёнэн"],
  ["t:Shoujo", "Демография: Сёдзё"], ["t:Josei", "Демография: Дзёсэй"]
];
const CANONICAL_TAG_SYNONYMS = {
  "Shoujo Ai": ["Shoujo Ai", "Girls' Love", "Girls Love", "Сёдзё-ай", "Сёдзе-ай", "Сёдзё-ай (лёгкая романтика)"],
  "Girls' Love": ["Shoujo Ai", "Girls' Love", "Girls Love", "Сёдзё-ай", "Сёдзе-ай", "Сёдзё-ай (лёгкая романтика)"],
  "Girls Love": ["Shoujo Ai", "Girls' Love", "Girls Love", "Сёдзё-ай", "Сёдзе-ай", "Сёдзё-ай (лёгкая романтика)"],
  "Yuri": ["Yuri", "Юри", "Юри (откровенная / этти / 18+)", "Юри (Yuri — женская любовь)"],
  "Yaoi": ["Yaoi", "Boys' Love", "Boys Love", "Shounen Ai", "Яой", "Сёнен-ай", "Сёнэн-ай", "Яой / Сёнэн-ай", "Яой / Сёнэн-ай (Boys’ Love)", "Яой (Yaoi / Сёнэн-ай)", "Яой (Yaoi — мужская любовь)"],
  "Boys' Love": ["Yaoi", "Boys' Love", "Boys Love", "Shounen Ai", "Яой", "Сёнен-ай", "Сёнэн-ай", "Яой / Сёнэн-ай", "Яой / Сёнэн-ай (Boys’ Love)", "Яой (Yaoi / Сёнэн-ай)", "Яой (Yaoi — мужская любовь)"],
  "Boys Love": ["Yaoi", "Boys' Love", "Boys Love", "Shounen Ai", "Яой", "Сёнен-ай", "Сёнэн-ай", "Яой / Сёнэн-ай", "Яой / Сёнэн-ай (Boys’ Love)", "Яой (Yaoi / Сёнэн-ай)", "Яой (Yaoi — мужская любовь)"],
  "Shounen Ai": ["Yaoi", "Boys' Love", "Boys Love", "Shounen Ai", "Яой", "Сёнен-ай", "Сёнэн-ай", "Яой / Сёнэн-ай", "Яой / Сёнэн-ай (Boys’ Love)", "Яой (Yaoi / Сёнэн-ай)", "Яой (Yaoi — мужская любовь)"],
  "Gore": ["Gore", "Violence", "Graphic Violence", "Жестокость (гор)", "Жестокость и насилие"],
  "Drugs": ["Drugs", "Narcotics", "Наркотики"],
  "Harem": ["Harem", "Female Harem", "Mixed Gender Harem", "Гарем"],
  "Female Harem": ["Harem", "Female Harem", "Mixed Gender Harem", "Гарем"],
  "Reverse Harem": ["Reverse Harem", "Male Harem", "Обратный гарем"],
  "Male Harem": ["Reverse Harem", "Male Harem", "Обратный гарем"],
  "Time Travel": ["Time Travel", "Time Manipulation", "Time Loop", "Путешествия во времени", "Манипуляции временем"],
  "Time Manipulation": ["Time Travel", "Time Manipulation", "Time Loop", "Путешествия во времени", "Манипуляции временем"]
};
// Маппинг жанров Фильмов <-> Сериалов для TMDB (Часть 2 Важные баги: 28/12 <-> 10759, 14/878 <-> 10765, 10752 <-> 10768)
const TMDB_GENRE_EQUIV = {
  '28': ['28', '10759'],
  '12': ['12', '10759'],
  '10759': ['10759', '28', '12'],
  '14': ['14', '10765'],
  '878': ['878', '10765'],
  '10765': ['10765', '14', '878'],
  '10752': ['10752', '10768'],
  '10768': ['10768', '10752']
};
function mapTmdbGenreIdForMedia(idStr, mediaType) {
  const s = String(idStr);
  if (mediaType === 'tv') {
    if (s === '28' || s === '12') return '10759';
    if (s === '14' || s === '878') return '10765';
    if (s === '10752') return '10768';
  } else if (mediaType === 'movie') {
    if (s === '10759') return '28';
    if (s === '10765') return '878';
    if (s === '10768') return '10752';
  }
  return s;
}

function aniOptions() {
  const adult = ($('cgAge')?.value || '') !== 'no';
  const flt = arr => arr.filter(([v]) => (adult || v !== 'g:Hentai' || cgTagState.has(v)));
  const groupRomance = [
    ['g:Romance', 'Романтика'],
    ['t:Harem', 'Гарем'],
    ['t:Reverse Harem', 'Обратный гарем'],
    ['t:Love Triangle', 'Любовный треугольник'],
    ['t:Unrequited Love', 'Безответная любовь'],
    ['t:Age Gap', 'Разница в возрасте (Age Gap)'],
    ['t:Marriage', 'Брак / Семейные узы'],
    ['t:Cohabitation', 'Совместная жизнь'],
    ['t:Shoujo Ai', 'Сёдзё-ай (лёгкая романтика)'],
    ['t:Yuri', 'Юри (откровенная / этти / 18+)'],
    ['t:Yaoi', 'Яой (Yaoi / Сёнэн-ай)'],
    ['t:Tsundere', 'Цундере'],
    ['t:Yandere', 'Яндере'],
    ['g:Ecchi', 'Этти'],
    ['g:Hentai', 'Хентай (18+)']
  ];
  const groupAction = [
    ['g:Action', 'Экшен'],
    ['g:Adventure', 'Приключения'],
    ['g:Fantasy', 'Фэнтези'],
    ['g:Sci-Fi', 'Научная фантастика'],
    ['g:Supernatural', 'Сверхъестественное'],
    ['t:Magic', 'Магия (Magic)'],
    ['t:Isekai', 'Исэкай'],
    ['t:Reincarnation', 'Реинкарнация'],
    ['g:Mecha', 'Меха'],
    ['t:Military', 'Военное'],
    ['t:Space', 'Космос'],
    ['t:Cyberpunk', 'Киберпанк'],
    ['t:Post-Apocalyptic', 'Постапокалипсис'],
    ['t:Time Travel', 'Путешествия во времени'],
    ['t:Vampire', 'Вампиры'],
    ['t:Demons', 'Демоны'],
    ['t:Dragons', 'Драконы'],
    ['t:Elf', 'Эльфы'],
    ['t:Witch', 'Ведьмы'],
    ['t:Mythology', 'Мифология']
  ];
  const groupThriller = [
    ['g:Drama', 'Драма'],
    ['g:Thriller', 'Триллер'],
    ['g:Mystery', 'Детектив (Мистика)'],
    ['t:Detective', 'Детективное расследование'],
    ['g:Psychological', 'Психология'],
    ['g:Horror', 'Ужасы'],
    ['t:Crime', 'Криминал и мафия'],
    ['t:Yakuza', 'Якудза'],
    ['t:Survival', 'Выживание'],
    ['t:Revenge', 'Месть'],
    ['t:Tragedy', 'Трагедия'],
    ['t:Death Game', 'Игра на выживание'],
    ['t:Gore', 'Жестокость и насилие (Gore)'],
    ['t:Anti-Hero', 'Антигерой'],
    ['t:Slavery', 'Рабство (Slavery)'],
    ['t:Drugs', 'Наркотики (Drugs)'],
    ['t:Bullying', 'Буллинг / Травля'],
    ['t:Body Horror', 'Боди-хоррор'],
    ['t:Amnesia', 'Амнезия']
  ];
  const groupSlice = [
    ['g:Comedy', 'Комедия'],
    ['g:Slice of Life', 'Повседневность'],
    ['t:School', 'Школа'],
    ['g:Sports', 'Спорт'],
    ['g:Music', 'Музыка'],
    ['g:Mahou Shoujo', 'Махо-сёдзё'],
    ['t:Iyashikei', 'Ийясикэй (Умиротворение)'],
    ['t:Animals', 'Животные (Animals)'],
    ['t:Idol', 'Айдолы'],
    ['t:Video Games', 'Видеоигры'],
    ['t:Monster Girl', 'Монстро-девочки']
  ];
  const groupDemo = [
    ['t:Shounen', 'Демография: Сёнэн'],
    ['t:Seinen', 'Демография: Сэйнэн'],
    ['t:Shoujo', 'Демография: Сёдзё'],
    ['t:Josei', 'Демография: Дзёсэй']
  ];
  return [
    ['Романтика и отношения', flt(groupRomance)],
    ['Экшен и приключения', flt(groupAction)],
    ['Триллер, криминал и драма', flt(groupThriller)],
    ['Повседневность и комедия', flt(groupSlice)],
    ['Демография и дополнительные теги', flt(groupDemo)]
  ].filter(([, list]) => list.length > 0);
}

// Нижние меню вне .modal и шторки фильтров имеют свои способы закрытия.
function bindSheetDismiss(sheet, close) {
  let start = null;
  let dragging = false;
  sheet.addEventListener('touchstart', e => {
    start = null;
    dragging = false;
    if (window.innerWidth > 768 || e.touches.length !== 1 || e.target.closest('input, textarea, select, [contenteditable]')) return;
    for (let node = e.target; node; node = node.parentElement) {
      if (node.scrollTop > 0) return;
      if (node === sheet) break;
    }
    start = e.touches[0];
  }, { passive: true });
  sheet.addEventListener('touchmove', e => {
    if (!start) return;
    if (e.touches.length !== 1) { start = null; return; }
    const dy = e.touches[0].clientY - start.clientY;
    const dx = Math.abs(e.touches[0].clientX - start.clientX);
    if (Math.max(dx, Math.abs(dy)) < 8) return;
    if (dy < dx * 1.4 || dy < 0) { start = null; return; }
    dragging = true;
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  sheet.addEventListener('touchend', e => {
    if (start && dragging && e.changedTouches[0].clientY - start.clientY >= 72) close();
    start = null;
  }, { passive: true });
  sheet.addEventListener('touchcancel', () => { start = null; }, { passive: true });
}
bindSheetDismiss($('cgModeSheet'), closeCgModeSheet);
bindSheetDismiss($('qaFloatMenu'), closeQuickAddStatusMenu);
function bindMenuDismiss(menu) {
  const owner = menu.closest('.cat-dd-wrap') || menu;
  bindSheetDismiss(menu, () => {
    delete owner.dataset.pinned;
    owner.classList.remove('open', 'hover-hold');
  });
}
document.querySelectorAll('.cat-dd-menu, .pick-menu-pop, .toolbar-more-pop, .hyb-more-pop').forEach(bindMenuDismiss);

// Выпадающие кнопки выбора категории и подкатегории в каталоге (с открытием при наведении и клике)
function renderCatalogSubKindBar() {
  const bar = $('cgSubKindBar');
  if (!bar) return;
  bar.replaceChildren();
  const defs = [
    ['Все', 'Все категории'],
    ['Аниме', 'Аниме'],
    ['Кино и сериалы', 'Фильмы и сериалы'],
    ['Манга', 'Манга'],
    ['Ранобэ', 'Ранобэ']
  ];
  const curNorm = (cg.g === 'Фильм' || cg.g === 'Сериал') ? 'Кино и сериалы' : cg.g;
  const curLabel = (defs.find(d => d[0] === curNorm) || defs[1])[1];

  const wrap = el('div', 'cat-dd-wrap');
  wrap.id = 'cgCatDropdownWrap';
  const btn = el('button', 'cat-dd-btn', `Категория: ${curLabel} ▾`);
  btn.id = 'cgCatDropdownBtn';
  btn.type = 'button';
  btn.onclick = e => {
    e.stopPropagation();
    if (wrap.dataset.pinned === '1') {
      delete wrap.dataset.pinned;
      wrap.classList.remove('open', 'hover-hold');
    } else {
      wrap.dataset.pinned = '1';
      wrap.classList.add('open');
    }
  };

  const menu = el('div', 'cat-dd-menu');
  defs.forEach(([gVal, gLbl]) => {
    const itemBtn = el('button', curNorm === gVal ? 'on' : '', gLbl);
    itemBtn.type = 'button';
    itemBtn.onclick = e => {
      e.stopPropagation();
      delete wrap.dataset.pinned;
      wrap.classList.remove('open', 'hover-hold');
      cg.g = gVal;
      cg.feedSeedPage = 1;
      cgGenres();
      cgLoad(true);
    };
    menu.append(itemBtn);
  });

  wrap.append(btn, menu);
  bindMenuDismiss(menu);
  bar.append(wrap);

  // Дополнительный выпадающий фильтр подкатегорий (Вид аниме / Вид фильмов и сериалов / Вид манги) с открытием при наведении
  let subConfig = null;
  if (curNorm === 'Аниме' && $('cgAnimeKind')) {
    subConfig = {
      selectEl: $('cgAnimeKind'),
      prefix: 'Вид аниме',
      options: [
        ['', 'Все аниме'],
        ['TV', 'Аниме-сериалы (ТВ / OVA / ONA)'],
        ['MOVIE', 'Аниме-фильмы (Полнометражные)']
      ]
    };
  } else if (curNorm === 'Кино и сериалы' && $('cgVideoKind')) {
    subConfig = {
      selectEl: $('cgVideoKind'),
      prefix: 'Вид',
      options: [
        ['all', 'Все фильмы и сериалы'],
        ['movie', 'Только фильмы'],
        ['tv', 'Только сериалы']
      ]
    };
  } else if (curNorm === 'Манга' && $('cgKind')) {
    subConfig = {
      selectEl: $('cgKind'),
      prefix: 'Вид манги',
      options: [
        ['', 'Вся манга'],
        ['JP', 'Японская манга'],
        ['KR', 'Корейская манхва'],
        ['CN', 'Китайская маньхуа'],
        ['DOUJIN', 'Додзинси'],
        ['COMIC', 'Западные комиксы']
      ]
    };
  }

  if (subConfig) {
    const curSubVal = subConfig.selectEl.value;
    const curSubLbl = (subConfig.options.find(o => o[0] === curSubVal) || subConfig.options[0])[1];
    const subWrap = el('div', 'cat-dd-wrap');
    subWrap.id = 'cgSubKindDropdownWrap';
    const subBtn = el('button', 'cat-dd-btn', `${subConfig.prefix}: ${curSubLbl} ▾`);
    subBtn.id = 'cgSubKindDropdownBtn';
    subBtn.type = 'button';
    subBtn.onclick = e => {
      e.stopPropagation();
      if (subWrap.dataset.pinned === '1') {
        delete subWrap.dataset.pinned;
        subWrap.classList.remove('open', 'hover-hold');
      } else {
        subWrap.dataset.pinned = '1';
        subWrap.classList.add('open');
      }
    };
    const subMenu = el('div', 'cat-dd-menu');
    subConfig.options.forEach(([val, lbl]) => {
      const optBtn = el('button', curSubVal === val ? 'on' : '', lbl);
      optBtn.type = 'button';
      optBtn.onclick = e => {
        e.stopPropagation();
        delete subWrap.dataset.pinned;
        subWrap.classList.remove('open', 'hover-hold');
        subConfig.selectEl.value = val;
        cg.feedSeedPage = 1;
        updateActiveFiltersCounterUI();
        cgLoad(true);
      };
      subMenu.append(optBtn);
    });
    subWrap.append(subBtn, subMenu);
    bindMenuDismiss(subMenu);
    bar.append(subWrap);
  }
}

function updateCatalogFilterBtnState() {
  const btn = $('cgFltBtn'), panel = $('cgFilters');
  if (!btn || !panel) return;
  const isOpen = panel.classList.contains('fopen');
  const cnt = Number(btn.dataset.cnt || 0);
  btn.classList.toggle('on', isOpen || cnt > 0);
  btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  btn.textContent = `Фильтры${cnt > 0 ? ` (${cnt})` : ''} ${isOpen ? '▴' : '▾'}`;
}

function renderCatalogActiveChipsBar() {
  const bar = $('cgActiveChipsBar');
  if (!bar) return;
  bar.replaceChildren();
  const chips = [];
  const addChip = (lbl, onClear) => {
    const b = el('button', 'chip', lbl + ' ✕');
    b.type = 'button';
    b.onclick = onClear;
    chips.push(b);
  };
  if (window._cgInCreatorView && window._cgCurrentCreator && window._cgCurrentCreator.nameStr) {
    const cr = window._cgCurrentCreator;
    const crLbl = cr.kindType === 'studio' ? `🎬 Студия: ${cr.nameStr}` : `👤 Автор: ${cr.nameStr}`;
    addChip(crLbl, () => {
      window._cgInCreatorView = false;
      window._cgCurrentCreator = null;
      if ($('cgHeroWrap')) $('cgHeroWrap').style.display = '';
      cgLoad(true);
    });
  }
  if (cg.q) addChip(`🔍 «${cg.q}»`, () => { $('cgSearch').value = ''; cg.q = ''; $('cgClear').style.display = 'none'; cgLoad(true); });
  if (cg.g === 'Аниме' && $('cgAnimeKind')?.value) addChip(`Формат: ${$('cgAnimeKind').selectedOptions[0]?.textContent}`, () => { $('cgAnimeKind').value = ''; cgLoad(true); });
  if (cg.g === 'Кино и сериалы' && $('cgVideoKind')?.value && $('cgVideoKind').value !== 'all') addChip(`Тип: ${$('cgVideoKind').selectedOptions[0]?.textContent}`, () => { $('cgVideoKind').value = 'all'; cgLoad(true); });
  if (cg.g === 'Манга' && $('cgKind')?.value) addChip(`Вид: ${$('cgKind').selectedOptions[0]?.textContent}`, () => { $('cgKind').value = ''; cgLoad(true); });
  if ($('cgMode')?.value && $('cgMode').value !== 'actual') addChip(`Сортировка: ${$('cgMode').selectedOptions[0]?.textContent}`, () => { $('cgMode').value = 'actual'; cgLoad(true); });
  if ($('cgYear')?.value) addChip(`Год от: ${$('cgYear').value}`, () => { $('cgYear').value = ''; cgLoad(true); });
  if ($('cgYear2')?.value) addChip(`Год до: ${$('cgYear2').value}`, () => { $('cgYear2').value = ''; cgLoad(true); });
  if (cg.ongOnly) addChip('🟢 Только онгоинги', () => { cg.ongOnly = false; $('cgOngBtn')?.classList.remove('on'); updateActiveFiltersCounterUI(); cgLoad(true); });
  if (cg.finOnly) addChip('✓ Только завершённые', () => { cg.finOnly = false; $('cgFinBtn')?.classList.remove('on'); updateActiveFiltersCounterUI(); cgLoad(true); });
  if ($('cgLen')?.value) addChip(`Длина: ${$('cgLen').selectedOptions[0]?.textContent}`, () => { $('cgLen').value = ''; cgLoad(true); });
  if ($('cgCountry')?.value && ['Кино и сериалы', 'Фильм', 'Сериал'].includes(cg.g)) addChip(`Страна: ${$('cgCountry').selectedOptions[0]?.textContent}`, () => { $('cgCountry').value = ''; cgLoad(true); });
  if ($('cgAge')?.value) addChip($('cgAge').selectedOptions[0]?.textContent, () => { $('cgAge').value = ''; cgGenres(); cgLoad(true); });
  if (cg.min > 0) addChip(`★ от ${cg.min}+`, () => { cg.min = 0; $('cgMin').value = '0'; cgLoad(true); });
  if (cg.hide) addChip('👁 Скрыто добавленное', () => { cg.hide = false; $('cgHide').classList.remove('on'); cgLoad(true); });
  if (cg.groupFranchises) addChip('📚 По франшизам', () => {
    cg.groupFranchises = false;
    try { localStorage.setItem('cgGroupFranchises', '0'); } catch (e) {}
    if ($('cgFranchiseBtn')) { $('cgFranchiseBtn').classList.remove('on'); $('cgFranchiseBtn').setAttribute('aria-pressed', 'false'); }
    updateActiveFiltersCounterUI();
    rerenderCatalogGridFromSeen();
  });

  const allAniPairs = [...CLASSIC_GENRES, ...ROMANCE_REL_TAGS, ...THEME_PLOT_TAGS, ...EXTRA_SENSITIVE_TAGS];
  cgTagState.forEach((st, k) => {
    if (!st) return;
    let lbl = k;
    if (/^\d+$/.test(k)) lbl = TG[k] || k;
    else {
      const hit = allAniPairs.find(x => x[0] === k);
      if (hit) lbl = hit[1];
    }
    addChip(`${st === 1 ? '✓ ' : '✕ без: '}${lbl}`, () => {
      cgTagState.delete(k);
      cgGenres();
      cgLoad(true);
    });
  });

  if (!chips.length) {
    bar.style.display = 'none';
    return;
  }
  bar.style.display = 'flex';
  if (chips.length >= 2) {
    const resetAll = el('button', 'chip cg-chip-reset-all', `✕ Сбросить (${chips.length})`);
    resetAll.type = 'button';
    resetAll.title = 'Сбросить все активные фильтры каталога';
    resetAll.setAttribute('aria-label', `Сбросить все активные фильтры каталога (${chips.length})`);
    resetAll.onclick = () => $('cgReset')?.click();
    bar.append(resetAll);
  }
  chips.forEach(c => bar.append(c));
}

function syncCatalogSourceCaption(itemsSample = []) {
  const srcCap = $('cgSourceCaption');
  if (!srcCap) return;
  const isVideo = cg.g === 'Кино и сериалы' || cg.g === 'Фильм' || cg.g === 'Сериал';
  const modeLbl = $('cgMode')?.selectedOptions[0]?.textContent || 'Сейчас актуально';
  if (isVideo) {
    const vidSrcSet = new Set();
    (itemsSample || []).forEach(x => { if (x?.src) vidSrcSet.add(x.src); });
    const vidSrcLabel = vidSrcSet.size ? [...vidSrcSet].join(' + ') : 'TMDB';
    srcCap.textContent = `🌐 ${vidSrcLabel} (${cg.g}) · ${modeLbl}${cg.feedSeedPage > 1 ? ` · лента #${cg.feedSeedPage}` : ''}`;
    return;
  }
  const srcSet = new Set();
  (itemsSample || []).forEach(x => {
    if (Array.isArray(x?.mergedSources) && x.mergedSources.length) x.mergedSources.forEach(s => srcSet.add(s));
    else if (x?.src) srcSet.add(x.src);
  });
  const aniLabel = srcSet.size
    ? [...srcSet].join(' + ')
    : (isAniListBlockedNow() ? 'Shikimori + Jikan' : 'AniList + Shikimori');
  srcCap.textContent = `🌐 ${aniLabel} (${cg.g}) · ${modeLbl}${cg.feedSeedPage > 1 ? ` · лента #${cg.feedSeedPage}` : ''}`;
}

function updateActiveFiltersCounterUI() {
  const isVideo = cg.g === 'Кино и сериалы' || cg.g === 'Фильм' || cg.g === 'Сериал';
  let tagCnt = 0;
  cgTagState.forEach((st, k) => {
    if (!st) return;
    if (isVideo && /^\d+$/.test(k)) tagCnt++;
    else if (!isVideo && (k.startsWith('g:') || k.startsWith('t:'))) tagCnt++;
  });
  if ($('cgTagsCountBadge')) $('cgTagsCountBadge').textContent = tagCnt ? `(${tagCnt})` : '';
  if ($('cgTagsToggleBtn')) $('cgTagsToggleBtn').classList.toggle('on', tagCnt > 0 || ($('cgTagsPanel')?.style.display !== 'none'));

  let totalActive = tagCnt;
  if ($('cgYear')?.value) totalActive++;
  if ($('cgYear2')?.value) totalActive++;
  if (cg.ongOnly) totalActive++;
  if (cg.finOnly) totalActive++;
  if (cg.hide) totalActive++;
  if (cg.groupFranchises) totalActive++;
  if (cg.min > 0) totalActive++;
  if ($('cgKind')?.value && cg.g === 'Манга') totalActive++;
  if ($('cgAnimeKind')?.value && cg.g === 'Аниме') totalActive++;
  if ($('cgVideoKind')?.value && $('cgVideoKind').value !== 'all' && cg.g === 'Кино и сериалы') totalActive++;
  if ($('cgLen')?.value) totalActive++;
  if ($('cgAge')?.value) totalActive++;
  if ($('cgCountry')?.value && isVideo) totalActive++;
  const hint = $('cgFilterHint');
  if (hint) {
    const notes = [];
    if ($('cgAge')?.value) {
      notes.push(isVideo
        ? 'Для кино учитывается пометка 18+ в источнике. Она есть не у всех фильмов и сериалов.'
        : 'Фильтр 18+ учитывает пометки источников и жанр «Хентай». Разметка может быть неполной.');
    }
    if (isVideo && $('cgLen')?.value) notes.push('Для сериалов сравниваем длину одной серии.');
    if ($('cgLen')?.value || (isVideo && ($('cgCountry')?.value || cg.ongOnly || cg.finOnly))) {
      notes.push('Карточки без подтверждения выбранных параметров скрыты.');
    }
    hint.hidden = !notes.length;
    hint.textContent = notes.join(' ');
  }
  if ($('cgActiveFiltersBadge')) $('cgActiveFiltersBadge').textContent = totalActive ? `(${totalActive})` : '';
  if ($('cgFltBtn')) $('cgFltBtn').dataset.cnt = String(totalActive);
  updateCatalogFilterBtnState();

  syncCatalogSourceCaption();
  if (typeof syncCgModeMobBtn === 'function') syncCgModeMobBtn();
  renderCatalogSubKindBar();
  renderCatalogActiveChipsBar();
}

let _cgTagSearchQuery = '';
let _cgActiveTagTab = 'Популярные';

const POPULAR_ANI_TAG_KEYS = [
  'g:Action', 'g:Adventure', 'g:Comedy', 'g:Drama', 'g:Fantasy', 'g:Romance',
  'g:Mystery', 'g:Psychological', 'g:Thriller', 'g:Slice of Life', 'g:Sci-Fi',
  'g:Supernatural', 't:Isekai', 't:Reincarnation', 't:Magic', 't:School',
  't:Shoujo Ai', 't:Yuri', 't:Yaoi', 't:Harem', 't:Shounen', 't:Seinen', 't:Shoujo'
];
const POPULAR_VIDEO_TAG_IDS = ['28', '12', '35', '18', '14', '27', '9648', '10749', '878', '53', '80', '16', '10759', '10765'];

function cgGenres() {
  const isVideo = cg.g === 'Кино и сериалы' || cg.g === 'Фильм' || cg.g === 'Сериал';
  const baseGroups = isVideo
    ? [
        ['Основные жанры', [28, 12, 16, 35, 80, 18, 14, 27, 9648, 10749, 878, 53].map(k => [String(k), TG[k]]).filter(x => x[1])],
        ['Тематика и форматы', [99, 10751, 36, 10402, 10752, 37, 10759, 10765, 10768, 10762, 10764, 10766].map(k => [String(k), TG[k]]).filter(x => x[1])]
      ]
    : aniOptions().map(([title, list]) => {
        const shortMap = {
          'Романтика и отношения': 'Романтика и отношения',
          'Экшен и приключения': 'Экшен и фэнтези',
          'Триллер, криминал и драма': 'Драма и триллер',
          'Повседневность и комедия': 'Повседневность',
          'Демография и дополнительные теги': 'Демография и теги'
        };
        return [shortMap[title] || title, list];
      });

  const allUnique = [];
  const seenKeys = new Set();
  baseGroups.forEach(([, list]) => {
    list.forEach(([valKey, label]) => {
      if (!seenKeys.has(valKey)) {
        seenKeys.add(valKey);
        allUnique.push([valKey, label]);
      }
    });
  });

  const popList = (isVideo ? POPULAR_VIDEO_TAG_IDS : POPULAR_ANI_TAG_KEYS)
    .map(k => allUnique.find(([vk]) => vk === k))
    .filter(Boolean);

  const tabsData = [
    ['Все', allUnique],
    ['Популярные', popList.length ? popList : allUnique.slice(0, 16)],
    ...baseGroups
  ];

  if (!tabsData.some(([name]) => name === _cgActiveTagTab)) {
    _cgActiveTagTab = 'Популярные';
  }

  const panel = $('cgTagsPanel');
  if (panel) {
    panel.replaceChildren();
    const sWrap = el('div', 'cg-tags-search-wrap');
    const sInp = el('input', 'cg-tags-search');
    sInp.type = 'search';
    sInp.placeholder = 'Быстрый поиск жанра или тега (например: романтика, криминал, якудза, юри)…';
    sInp.value = _cgTagSearchQuery;
    const hintSpan = el('span', 'cg-tags-hint', '1 клик: ✓ включить · 2: ✕ исключить · 3: сброс');
    sWrap.append(sInp, hintSpan);

    const selectedStrip = el('div', 'cg-tags-selected-strip');
    const rebuildSelectedStrip = () => {
      selectedStrip.replaceChildren();
      const activePairs = allUnique
        .map(([valKey, label]) => ({ valKey, label, st: cgTagState.get(valKey) || 0 }))
        .filter(x => x.st !== 0);
      if (!activePairs.length) {
        selectedStrip.style.display = 'none';
        return;
      }
      selectedStrip.style.display = 'flex';
      selectedStrip.append(el('span', 'meta', 'Выбрано:'));
      activePairs.forEach(({ valKey, label, st }) => {
        const chip = el('button', 'cg-tchip', label);
        chip.type = 'button';
        chip.dataset.state = st === 1 ? 'inc' : 'exc';
        chip.title = 'Нажми, чтобы переключить (включить / исключить / убрать)';
        chip.onclick = () => {
          const next = st === 1 ? -1 : 0;
          if (next === 0) cgTagState.delete(valKey);
          else cgTagState.set(valKey, next);
          rebuildSelectedStrip();
          renderTabsAndChips();
          updateActiveFiltersCounterUI();
          scheduleCgLoad(320);
        };
        selectedStrip.append(chip);
      });
    };

    const tabsRow = el('div', 'cg-tag-tabs');
    const chipsGrid = el('div', 'cg-tag-chips');
    const emptyMsg = el('div', 'meta', 'По этому запросу жанры и теги не найдены');
    emptyMsg.style.display = 'none';
    emptyMsg.style.padding = '8px 2px';

    const renderTabsAndChips = () => {
      const ql = _cgTagSearchQuery.trim().toLowerCase();
      tabsRow.style.display = ql ? 'none' : 'flex';

      tabsRow.replaceChildren();
      tabsData.forEach(([tabName, tabList]) => {
        const activeCnt = tabList.filter(([vk]) => (cgTagState.get(vk) || 0) !== 0).length;
        const btn = el('button', 'cg-tag-tab' + (_cgActiveTagTab === tabName ? ' on' : ''), tabName + (activeCnt ? ` (${activeCnt})` : ''));
        btn.type = 'button';
        btn.onclick = () => {
          _cgActiveTagTab = tabName;
          renderTabsAndChips();
        };
        tabsRow.append(btn);
      });

      const sourceList = ql
        ? allUnique.filter(([vk, lbl]) => lbl.toLowerCase().includes(ql) || vk.toLowerCase().includes(ql))
        : (tabsData.find(([name]) => name === _cgActiveTagTab)?.[1] || allUnique);

      chipsGrid.replaceChildren();
      emptyMsg.style.display = sourceList.length ? 'none' : '';
      sourceList.forEach(([valKey, label]) => {
        const b = el('button', 'cg-tchip', label);
        b.type = 'button';
        b.dataset.k = valKey;
        b.title = label;
        const st = cgTagState.get(valKey) || 0;
        if (st === 1) b.dataset.state = 'inc';
        else if (st === -1) b.dataset.state = 'exc';
        b.onclick = () => {
          const cur = cgTagState.get(valKey) || 0;
          const next = cur === 0 ? 1 : cur === 1 ? -1 : 0;
          if (next === 0) cgTagState.delete(valKey);
          else cgTagState.set(valKey, next);
          rebuildSelectedStrip();
          renderTabsAndChips();
          updateActiveFiltersCounterUI();
          scheduleCgLoad(320);
        };
        chipsGrid.append(b);
      });
    };

    sInp.oninput = () => {
      _cgTagSearchQuery = sInp.value;
      renderTabsAndChips();
    };
    rebuildSelectedStrip();
    renderTabsAndChips();
    panel.append(sWrap, selectedStrip, tabsRow, chipsGrid, emptyMsg);
  }

  // Нативные <select> подкатегорий скрыты, так как управление вынесено в hover-список в #cgSubKindBar
  if ($('cgAnimeKind')) $('cgAnimeKind').style.display = 'none';
  if ($('cgKind')) $('cgKind').style.display = 'none';
  if ($('cgVideoKind')) $('cgVideoKind').style.display = 'none';
  $('cgCountry').style.display = isVideo ? '' : 'none';
  const L = cg.g === 'Аниме' ? [['', 'Любая длина'], ['s', 'Короткие (до 13 серий)'], ['m', 'До 26 серий'], ['l', 'Длинные (50+ серий)']] : isVideo ? [['', 'Любая длина'], ['s', 'До 100 минут'], ['m', 'До 130 минут'], ['l', 'Длинные (от 150 мин)']] : cg.g === 'Манга' ? [['', 'Любой объём'], ['s', 'Короткие (до 30 глав)'], ['m', 'До 100 глав'], ['l', 'Длинные (200+ глав)']] : [['', 'Любая длина']];
  const prevLen = $('cgLen').value;
  $('cgLen').replaceChildren(...L.map(([v, t]) => new Option(t, v)));
  if ([...$('cgLen').options].some(o => o.value === prevLen)) $('cgLen').value = prevLen;
  $('cgLen').style.display = L.length > 1 ? '' : 'none';
  updateActiveFiltersCounterUI();
}
cgGenres();

if ($('cgTagsToggleBtn')) {
  $('cgTagsToggleBtn').onclick = () => {
    const p = $('cgTagsPanel');
    if (!p) return;
    const show = p.style.display === 'none';
    p.style.display = show ? 'flex' : 'none';
    updateActiveFiltersCounterUI();
  };
}
if ($('cgAnimeKind')) $('cgAnimeKind').addEventListener('change', () => { updateActiveFiltersCounterUI(); cgLoad(true); });
if ($('cgVideoKind')) $('cgVideoKind').addEventListener('change', () => { updateActiveFiltersCounterUI(); cgLoad(true); });

function getActiveCatalogTagLists() {
  const isVideo = cg.g === 'Кино и сериалы' || cg.g === 'Фильм' || cg.g === 'Сериал';
  const incG = [], excG = [], incT = [], excT = [], incVid = [], excVid = [];
  cgTagState.forEach((st, k) => {
    if (!st) return;
    if (isVideo && /^\d+$/.test(k)) {
      if (st === 1) incVid.push(k);
      else if (st === -1) excVid.push(k);
    } else if (!isVideo) {
      if (k.startsWith('g:')) {
        if (st === 1) incG.push(k.slice(2));
        else if (st === -1) excG.push(k.slice(2));
      } else if (k.startsWith('t:')) {
        if (st === 1) incT.push(k.slice(2));
        else if (st === -1) excT.push(k.slice(2));
      }
    }
  });
  return { incG, excG, incT, excT, incVid, excVid };
}

function verifyCatalogItemMatchesFilters(r) {
  const { incG, excG, incT, excT, incVid, excVid } = getActiveCatalogTagLists();
  const ageMode = $('cgAge')?.value || '';
  const isVideo = cg.g === 'Кино и сериалы' || cg.g === 'Фильм' || cg.g === 'Сериал';
  if (!KirokuEngine.matchesCatalogDimensions(r, cg.g, $('cgLen')?.value, $('cgCountry')?.value)) return false;
  if (!KirokuEngine.matchesAdultFilter(r, ageMode)) return false;
  const yrBounds = (typeof KirokuEngine !== 'undefined' && KirokuEngine.buildFuzzyDateBounds)
    ? KirokuEngine.buildFuzzyDateBounds($('cgYear')?.value, $('cgYear2')?.value)
    : { yrFrom: parseInt($('cgYear')?.value) || 0, yrTo: parseInt($('cgYear2')?.value) || 0 };
  const yrFrom = yrBounds.yrFrom;
  const yrTo = yrBounds.yrTo;
  const itemYr = parseInt(r.year) || 0;
  if (yrFrom && itemYr && itemYr < yrFrom) return false;
  if (yrTo && itemYr && itemYr > yrTo) return false;
  if (cg.ongOnly && !r.ongoing) return false;
  if (cg.finOnly && !isCatalogItemFinished(r)) return false;

  // Строгое разделение категорий, чтобы манга/ранобэ/аниме/кино не перемешивались
  if (cg.g === 'Аниме' && r.category && r.category !== 'Аниме') return false;
  if (cg.g === 'Манга' && r.category && r.category !== 'Манга') return false;
  if (cg.g === 'Ранобэ' && r.category && r.category !== 'Ранобэ') return false;
  if (cg.g === 'Фильм' && r.category && r.category !== 'Фильм') return false;
  if (cg.g === 'Сериал' && r.category && r.category !== 'Сериал') return false;

  if (!isVideo && r.src !== 'TMDB') {
    if (cg.g === 'Аниме') {
      const ak = $('cgAnimeKind')?.value || '';
      if (ak === 'MOVIE' && r.format && r.format !== 'MOVIE') return false;
      if (ak === 'TV' && r.format && r.format === 'MOVIE') return false;
    } else if (cg.g === 'Манга') {
      const mk = $('cgKind')?.value || '';
      if (mk === 'COMIC' && (r.subKind || r.kind) !== 'Комикс') return false;
      if (mk === 'DOUJIN' && (r.subKind || r.kind) !== 'Додзинси') return false;
      if (mk === 'JP' && (r.subKind || r.kind || 'Манга') !== 'Манга') return false;
      if (mk === 'KR' && (r.subKind || r.kind) !== 'Манхва') return false;
      if (mk === 'CN' && (r.subKind || r.kind) !== 'Маньхуа') return false;
    }
    const itemHasGenre = gEn => {
      const gRu = RU[gEn] || gEn;
      return (r.rawGenres || []).some(x => x.toLowerCase() === gEn.toLowerCase()) || (r.tags || []).some(x => x.toLowerCase() === gRu.toLowerCase() || x.toLowerCase() === gEn.toLowerCase());
    };
    const itemHasTag = tEn => {
      const valid = (CANONICAL_TAG_SYNONYMS[tEn] || [tEn, ruTag(tEn)]).map(s => s.toLowerCase());
      return (r.rawGenres || []).some(x => valid.includes(x.toLowerCase())) || (r.rawTags || []).some(x => valid.includes(x.toLowerCase())) || (r.tags || []).some(x => valid.includes(x.toLowerCase()));
    };
    const hasTagInfo = (r.tags && r.tags.length) || (r.rawGenres && r.rawGenres.length) || (r.rawTags && r.rawTags.length);
    if (hasTagInfo) {
      for (const g of incG) if (!itemHasGenre(g)) return false;
      for (const g of excG) if (itemHasGenre(g)) return false;
      for (const t of incT) if (!itemHasTag(t)) return false;
      for (const t of excT) if (itemHasTag(t)) return false;
    }
  } else if (isVideo) {
    const vk = $('cgVideoKind')?.value || 'all';
    if (cg.g === 'Кино и сериалы') {
      if (vk === 'movie' && r.category !== 'Фильм') return false;
      if (vk === 'tv' && r.category !== 'Сериал') return false;
    }
    const matchesTmdbGenre = id => {
      const equivIds = TMDB_GENRE_EQUIV[String(id)] || [String(id)];
      return equivIds.some(eqId => TG[eqId] && (r.tags || []).includes(TG[eqId]));
    };
    for (const id of incVid) if (!matchesTmdbGenre(id)) return false;
    for (const id of excVid) if (matchesTmdbGenre(id)) return false;
  }
  return true;
}

// Аварийный резерв фильмов/сериалов (TVMaze + iTunes RU) на случай полной недоступности всех зеркал TMDB
let _itunesRuMoviesCache = null;
const videoFallbackState = new WeakMap();
let tvFeed = null;
async function _fetchVideoEmergencyFallback(m, page, q, yrFrom, yrTo, signal = null, status = {}) {
  const offset = (page - 1) * 20;
  const end = offset + 20;
  let items;
  if (m === 'tv' && q) {
    const raw = await ruJson('https://api.tvmaze.com/search/shows?q=' + encodeURIComponent(q), 5500, signal);
    if (!Array.isArray(raw)) throw new Error('TVMaze не вернул список');
    items = KirokuEngine.normalizeTvmazeShowsToCatalogItems(raw, raw.length);
  } else if (m === 'tv') {
    // Размер страницы TVMaze меняется. Храним границы страниц и только последние ответы.
    if (!tvFeed || Date.now() - tvFeed.t > 6e5) tvFeed = { t: Date.now(), starts: [0], pages: new Map() };
    const { starts, pages } = tvFeed;
    let n = starts.findLastIndex(start => start <= offset);
    items = [];
    while (starts[n] < end) {
      let batch = pages.get(n);
      if (!batch) {
        const raw = await ruJson('https://api.tvmaze.com/shows?page=' + n, 5500, signal)
          .catch(e => { if (n && e.status === 404) return []; throw e; });
        if (!Array.isArray(raw)) throw new Error('TVMaze не вернул список');
        batch = KirokuEngine.normalizeTvmazeShowsToCatalogItems(raw, raw.length);
        pages.set(n, batch);
        if (pages.size > 4) pages.delete(pages.keys().next().value);
      }
      if (!batch.length) break;
      items.push(...batch.slice(Math.max(0, offset - starts[n]), end - starts[n]));
      starts[n + 1] = starts[n] + batch.length;
      n++;
    }
    status.more = items.length === 20;
    return items;
  } else {
    if (!_itunesRuMoviesCache || Date.now() - _itunesRuMoviesCache.t > 6e5) {
      const feed = await ruJson('https://itunes.apple.com/ru/rss/topmovies/limit=50/json', 5500, signal);
      if (!Array.isArray(feed?.feed?.entry)) throw new Error('iTunes не вернул список');
      _itunesRuMoviesCache = { t: Date.now(), feed };
    }
    items = KirokuEngine.normalizeItunesRuMoviesToCatalogItems(_itunesRuMoviesCache.feed, { query: q, yrFrom, yrTo, limit: 50 });
  }
  status.more = items.length > end;
  return items.slice(offset, end);
}

async function _tmdbOrVideoFallback(path, m, page, q, yrFrom, yrTo, signal, fallbackPage) {
  try {
    return await tmdb(null, path, m, page, signal);
  } catch (err) {
    signal?.throwIfAborted();
    const status = {};
    if (signal) {
      if (!videoFallbackState.has(signal)) videoFallbackState.set(signal, {});
      videoFallbackState.get(signal)[m] = status;
    }
    try {
      return await _fetchVideoEmergencyFallback(m, fallbackPage, q, yrFrom, yrTo, signal, status);
    } catch (e) {
      signal?.throwIfAborted();
      status.failed = true;
      return [];
    }
  }
}

function showVideoSourceNotice(signal) {
  const notice = $('cgSourceNotice');
  const state = videoFallbackState.get(signal);
  const parts = [];
  if (state?.movie) parts.push(state.movie.failed ? 'iTunes тоже не отвечает.' : 'Фильмы ищем только среди 50 популярных в iTunes Россия.');
  if (state?.tv) parts.push(state.tv.failed ? 'TVMaze тоже не отвечает.' : 'Сериалы берём из TVMaze. Поиск по русским названиям ограничен.');
  notice.hidden = !parts.length;
  notice.textContent = parts.length ? 'Не удалось получить данные TMDB. ' + parts.join(' ') : '';
  return state;
}

// В /search нет статуса сериала, а для фильмов часто нет длительности и страны.
// Уточняем только недостающие поля текущей страницы, без актёров и трейлеров.
const tmdbFilterCache = KirokuEngine.createCatalogCache(600000, 120);
async function fillTmdbFilterDetails(rows, country, len, checkStatus, signal) {
  const pending = rows.filter(r => {
    if (!/^(tv|movie)\/\d+$/.test(r.tmdb) || r.src !== 'TMDB') return false;
    const needCountry = country && !r.originCountry?.length;
    const needLen = len && !(r.dur > 0);
    const needStatus = checkStatus && r.category === 'Сериал' && !r.releaseStatus && !r.ongoing && !r.upcoming;
    if (!needCountry && !needLen && !needStatus) return false;
    return KirokuEngine.matchesCatalogDimensions(r, r.category, needLen ? '' : len, needCountry ? '' : country);
  });
  let next = 0;
  const start = Date.now();
  const worker = async () => {
    while (next < pending.length && !signal?.aborted && Date.now() - start < 4000) {
      const r = pending[next++];
      let meta = _tmdbDetailCache.get(r.tmdb) || tmdbFilterCache.get(r.tmdb)?.[0];
      if (!meta) {
        try {
          const d = await fetchTmdbJson(`https://api.themoviedb.org/3/${r.tmdb}?api_key=${encodeURIComponent(getActiveTmdbKey())}&language=ru-RU`, 3000, false, signal);
          if (String(d?.id) !== r.tmdb.split('/')[1]) continue;
          meta = KirokuEngine.normalizeTmdbSeriesMetadata(d, r.tmdb.split('/')[0]);
          tmdbFilterCache.set(r.tmdb, [meta]);
        } catch (e) { continue; }
      }
      if (meta.originCountry?.length) r.originCountry = meta.originCountry;
      if (meta.dur) r.dur = meta.dur;
      if (meta.eps) r.eps = meta.eps;
      if (meta.releaseStatus) {
        r.ongoing = meta.ongoing;
        r.upcoming = r.upcoming || meta.upcoming;
        r.releaseStatus = meta.releaseStatus;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, pending.length) }, worker));
}

// Запрос фильмов/сериалов TMDB с маппингом жанров Movie <-> TV и поддержкой рейтинга/годов/онгоингов
async function cgFetchSingleVideo(m, page, q, mode, signal = null, fallbackPage = page) {
  const { incVid, excVid } = getActiveCatalogTagLists();
  const mappedInc = [...new Set(incVid.map(id => mapTmdbGenreIdForMedia(id, m)))];
  const mappedExc = [...new Set(excVid.map(id => mapTmdbGenreIdForMedia(id, m)))];
  const gens = mappedInc.join(','), withoutGens = mappedExc.join(','), len = $('cgLen').value;
  const yrBounds = (typeof KirokuEngine !== 'undefined' && KirokuEngine.buildFuzzyDateBounds)
    ? KirokuEngine.buildFuzzyDateBounds($('cgYear').value, $('cgYear2').value)
    : { yrFrom: parseInt($('cgYear').value) || 0, yrTo: parseInt($('cgYear2').value) || 0 };
  const yrFrom = yrBounds.yrFrom;
  const yrTo = yrBounds.yrTo;
  const hasExplicitYears = Boolean(yrFrom || yrTo);
  const iso = d => d.toISOString().slice(0, 10), today = iso(new Date()), ago = n => iso(new Date(Date.now() - n * 864e5));
  const mv = m === 'movie', dk = mv ? 'primary_release_date' : 'first_air_date', yk = mv ? 'primary_release_year' : 'first_air_date_year';
  const cty = cg.g === 'Все' ? '' : $('cgCountry').value;
  const rt = {s: '&with_runtime.lte=100', m: '&with_runtime.lte=130', l: '&with_runtime.gte=150'}[len] || '';
  const age = $('cgAge')?.value || '';
  const minVoteParam = cg.min > 0 ? `&vote_average.gte=${cg.min}&vote_count.gte=40` : '';
  const EX = {
    date: `sort_by=${dk}.desc${hasExplicitYears ? '' : `&${dk}.lte=${today}`}&vote_count.gte=20`,
    votes: 'sort_by=vote_count.desc&vote_count.gte=100',
    month: hasExplicitYears ? 'sort_by=popularity.desc' : `sort_by=popularity.desc&${dk}.gte=${ago(30)}&${dk}.lte=${today}`,
    hidden: 'sort_by=vote_average.desc&vote_count.gte=150&vote_count.lte=1500',
    classic: hasExplicitYears ? 'sort_by=vote_average.desc&vote_count.gte=300' : `sort_by=vote_average.desc&vote_count.gte=1000&${dk}.lte=1999-12-31`,
    rare: 'sort_by=vote_average.desc&vote_count.gte=50&vote_count.lte=400'
  };
  let yearFilterParams = '';
  if (yrFrom && yrTo) yearFilterParams = `&${dk}.gte=${yrFrom}-01-01&${dk}.lte=${yrTo}-12-31`;
  else if (yrFrom) yearFilterParams = `&${dk}.gte=${yrFrom}-01-01`;
  else if (yrTo) yearFilterParams = `&${dk}.lte=${yrTo}-12-31`;

  if (cg.ongOnly && mv) return [];
  const ongStatusParam = (cg.ongOnly && !mv)
    ? '&with_status=0'
    : (cg.finOnly ? (mv ? (hasExplicitYears ? '' : `&primary_release_date.lte=${today}`) : '&with_status=3') : '');
  const hasNarrowVideoFilters = Boolean(gens || withoutGens || yrFrom || yrTo || cty || rt || cg.ongOnly || cg.finOnly || cg.min > 0 || age === 'only');
  let path = '';
  if (q) {
    const checkStatus = !mv && (cg.ongOnly || cg.finOnly);
    path = `/search/${m}?query=${encodeURIComponent(q)}&include_adult=${age !== 'no'}${(yrFrom && yrTo && yrFrom === yrTo) ? '&' + (mv ? 'year' : yk) + '=' + yrFrom : ''}`;
    const rows = await _tmdbOrVideoFallback(path, m, page, q, yrFrom, yrTo, signal, fallbackPage);
    if (cty || len || checkStatus) await fillTmdbFilterDetails(rows, cty, len, checkStatus, signal);
    return rows;
  }
  if ((mode === 'actual' || !mode) && !hasNarrowVideoFilters) {
    return _tmdbOrVideoFallback(`/trending/${m}/week`, m, page, '', yrFrom, yrTo, signal, fallbackPage);
  }
  if (mode === 'trend' && !hasNarrowVideoFilters) {
    return _tmdbOrVideoFallback(`/trending/${m}/week`, m, page, '', yrFrom, yrTo, signal, fallbackPage);
  }
  if (hasNarrowVideoFilters || EX[mode] || mode === 'soon' || mode === 'trend' || mode === 'actual') {
    const baseDiscover = EX[mode]
      || (mode === 'top' ? 'sort_by=vote_average.desc&vote_count.gte=300'
        : (!hasExplicitYears && (mode === 'new' || mode === 'actual'))
          ? `sort_by=popularity.desc&${dk}.gte=${ago(180)}&${dk}.lte=${today}`
          : 'sort_by=popularity.desc');
    path = `/discover/${m}?` + baseDiscover
      + (gens ? '&with_genres=' + gens : '')
      + (withoutGens ? '&without_genres=' + withoutGens : '')
      + (age === 'only' ? '&include_adult=true' : '')
      + yearFilterParams
      + (mode === 'soon' && !cg.finOnly && !hasExplicitYears ? `&${dk}.gte=${today}` : '')
      + (cty ? '&with_origin_country=' + cty : '') + rt + ongStatusParam + minVoteParam;
  } else {
    path = mode === 'top' ? `/${m}/top_rated` : mode === 'new' ? (mv ? '/movie/now_playing' : '/tv/on_the_air') : `/${m}/popular`;
  }
  const rows = await _tmdbOrVideoFallback(path, m, page, q, yrFrom, yrTo, signal, fallbackPage);
  // /discover проверяет ограничения на сервере, но в самой карточке полей может не быть.
  for (const r of rows) {
    if (r.src !== 'TMDB') continue;
    if (cty) r.tmdbFilteredCountry = cty;
    if (rt) r.tmdbFilteredLength = len;
    if (!mv && ongStatusParam === '&with_status=3' && !r.releaseStatus) r.releaseStatus = 'FINISHED';
  }
  return rows;
}

function getCatalogItemDedupKeys(r) {
  if (!r) return [];
  const keys = [];
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.extractItemExternalIdSet === 'function') {
    const ids = KirokuEngine.extractItemExternalIdSet(r);
    ids.mals.forEach(m => keys.push(`mal_${ids.ns}_${m}`));
    if (ids.ani > 0) keys.push(`ani_${ids.ns}_${ids.ani}`);
    if (r.videoKey) keys.push(r.videoKey);
    if (ids.kitsu) keys.push(`kitsu_${ids.ns}_${ids.kitsu}`);
    if (ids.md) keys.push(`md_${ids.ns}_${ids.md}`);
    if (ids.tmdb) keys.push(`tmdb_${ids.tmdb}`);
    if (ids.imdb) keys.push(`imdb_${ids.imdb}`);
  } else {
    if (Number(r.mal) > 0) keys.push(`mal_${r.category}_${Number(r.mal)}`);
    if (Number(r.aniId) > 0) keys.push(`ani_${r.category}_${Number(r.aniId)}`);
    if (Number(r.shikiId) > 0) keys.push(`mal_${r.category}_${Number(r.shikiId)}`);
    if (r.mdId) keys.push(`md_${r.category}_${String(r.mdId)}`);
    if (r.tmdb) keys.push(`tmdb_${r.tmdb}`);
    if (r.imdbId) keys.push(`imdb_${r.imdbId}`);
  }
  const marker = getItemMarkers(r);
  const meta = getCachedItemNormMeta(r);
  const yr = parseInt(r.year, 10) || 0;
  const bucket = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeContentTypeBucket === 'function')
    ? KirokuEngine.normalizeContentTypeBucket(r)
    : '';
  for (const nt of (meta.primary.length ? meta.primary : [normTitleStr(r.title)]).filter(Boolean)) {
    keys.push(`title_${r.category}_${nt}_${marker}`);
    if (yr >= 1900 && bucket) keys.push(`tyt_${nt}_${yr}_${bucket}`);
  }
  return keys;
}

const changedCatalogCards = new WeakSet();
function enrichCatalogCardInPlace(target, src) {
  if (!target || !src || KirokuEngine.hasManualOrigin(target) || KirokuEngine.hasManualOrigin(src)) return;
  changedCatalogCards.add(target);
  if (!Number(target.aniId) && Number(src.aniId) > 0) target.aniId = src.aniId;
  if (!Number(target.mal) && Number(src.mal) > 0) target.mal = src.mal;
  if (!Number(target.shikiId) && Number(src.shikiId) > 0) target.shikiId = src.shikiId;
  if (!target.mdId && src.mdId) target.mdId = src.mdId;
  if (!target.kitsuId && src.kitsuId && KirokuEngine.isAnimeRecord(src)) target.kitsuId = src.kitsuId;
  if (src.parentTitles?.length && KirokuEngine.isAnimeRecord(src)) {
    target.parentTitles = [...new Set([...(target.parentTitles || []), ...src.parentTitles])];
  }
  if (src.isTmdbAnime) target.isTmdbAnime = true;
  if (!target.format && src.format) target.format = src.format;
  if (!target.tmdb && src.tmdb) target.tmdb = src.tmdb;
  if (!target.videoKey && src.videoKey) target.videoKey = src.videoKey;
  if (!target.imdbId && src.imdbId) target.imdbId = src.imdbId;
  if (!target.franchiseKey && src.franchiseKey) target.franchiseKey = src.franchiseKey;
  if (!target.tmdbCollectionId && src.tmdbCollectionId) target.tmdbCollectionId = src.tmdbCollectionId;
  if (Array.isArray(src.relatedIds) && src.relatedIds.length) {
    target.relatedIds = [...new Set([...(Array.isArray(target.relatedIds) ? target.relatedIds : []), ...src.relatedIds])];
  }

  // Сбор и объединение запасных постеров со всех баз (AniList, MAL/Jikan, MangaDex, Shikimori, TMDB) с выбором лучшего постера
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.pickBestPosterForMergedItem === 'function') {
    const bp = KirokuEngine.pickBestPosterForMergedItem(target, src);
    if (bp.poster) target.poster = bp.poster;
    if (bp.posterFallbacks.length) target.posterFallbacks = bp.posterFallbacks;
  } else {
    const allPosters = [];
    const pushPoster = u => {
      if (isValidPosterUrl(u) && !allPosters.includes(u.trim())) allPosters.push(u.trim());
    };
    pushPoster(target.poster);
    (target.posterFallbacks || []).forEach(pushPoster);
    pushPoster(src.poster);
    (src.posterFallbacks || []).forEach(pushPoster);
    if (allPosters.length) {
      if (!isValidPosterUrl(target.poster)) target.poster = allPosters[0];
      target.posterFallbacks = allPosters.slice(0, 6);
    }
  }

  if (!target.banner && src.banner) target.banner = src.banner;
  if (src.isAdult) target.isAdult = true;
  if (src.ongoing && !target.ongoing) target.ongoing = true;
  if (target.category === 'Манга' && (src.subKind === 'Додзинси' || src.kind === 'Додзинси' || src.format === 'DOUJIN')) {
    target.subKind = 'Додзинси';
    target.kind = 'Додзинси';
    if (!target.format || target.format === 'MANGA') target.format = 'DOUJIN';
  }

  // Взаимообогащение жанров и тегов из всех баз без потери специфичных тегов (Yuri, Yaoi, Isekai и т.п.)
  const mergeStrList = (a = [], b = []) => {
    const seen = new Set();
    const out = [];
    for (const s of [...a, ...b]) {
      const clean = String(s || '').trim();
      const key = clean.toLowerCase();
      if (!clean || seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
    return out;
  };
  // Защита от подмешивания ошибочного тега «Яой» из бага Shikimori GraphQL в карточки с доверенными жанрами AniList/MangaDex
  const srcSuspiciousYaoi = Boolean(src._shikiSuspiciousYaoiOnly);
  const targetSuspiciousYaoi = Boolean(target._shikiSuspiciousYaoiOnly);
  if (targetSuspiciousYaoi && !srcSuspiciousYaoi && Array.isArray(src.tags) && src.tags.length) {
    target.tags = mergeStrList([], src.tags);
    if (Array.isArray(src.rawGenres) && src.rawGenres.length) target.rawGenres = mergeStrList([], src.rawGenres);
    if (Array.isArray(src.rawTags) && src.rawTags.length) target.rawTags = mergeStrList([], src.rawTags);
    target._shikiSuspiciousYaoiOnly = false;
  } else if (!(srcSuspiciousYaoi && Array.isArray(target.tags) && target.tags.length)) {
    if (Array.isArray(src.tags) && src.tags.length) target.tags = mergeStrList(target.tags, src.tags);
    if (Array.isArray(src.rawGenres) && src.rawGenres.length) target.rawGenres = mergeStrList(target.rawGenres, src.rawGenres);
    if (Array.isArray(src.rawTags) && src.rawTags.length) target.rawTags = mergeStrList(target.rawTags, src.rawTags);
  }

  // Русское название и описание в приоритете (из Shikimori / MangaDex RU / TMDB)
  if (hasRu(src.title) && !hasRu(target.title)) {
    if (!target.en) target.en = target.title;
    target.title = src.title;
    target.ruTitle = 1;
  }
  if (src.desc && (!target.desc || (hasRu(src.desc) && !hasRu(target.desc)))) {
    target.desc = src.desc;
    if (hasRu(src.desc)) target.ruDone = 1;
  }

  if (!target.studio && src.studio) target.studio = src.studio;
  if (!target.author && src.author) target.author = src.author;
  if (!target.source && src.source) target.source = src.source;
  if (!target.romaji && src.romaji) target.romaji = src.romaji;
  if (!target.en && src.en) target.en = src.en;
  if (src.orig && (!target.orig || (target.src === 'TVMaze' && src.isTmdbAnime && target.orig === target.en))) {
    target.orig = src.orig;
  }
  if (src.isTmdbAnime && !target.seasons && src.seasons) target.seasons = src.seasons;
  if (!target.alt && src.alt) target.alt = src.alt;
  if (!target.trailerId && src.trailerId) target.trailerId = src.trailerId;
  if (!target.year && src.year) target.year = src.year;
  if (!target.endYear && src.endYear) target.endYear = src.endYear;
  if (!target.endDate && src.endDate) target.endDate = src.endDate;
  if (!num(target.eps) && num(src.eps)) target.eps = src.eps;
  if (!target.volsCleared && !num(target.vols) && num(src.vols)) target.vols = src.vols;
  if (!num(target.dur) && num(src.dur)) target.dur = src.dur;
  if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.pickBestExtRatingForMergedItem === 'function') {
    const br = KirokuEngine.pickBestExtRatingForMergedItem(target, src);
    if (br.ext) target.ext = br.ext;
    if (br.extSrc && br.ext) target.extSrc = br.extSrc;
  } else if (!target.ext && src.ext) {
    target.ext = src.ext;
  }

  const srcs = new Set(Array.isArray(target.mergedSources) ? target.mergedSources : (target.src ? [target.src] : []));
  if (Array.isArray(src.mergedSources)) src.mergedSources.forEach(s => srcs.add(s));
  else if (src.src) srcs.add(src.src);
  if (srcs.size) target.mergedSources = [...srcs];
  if (!src._fromShikiFallback) target._fromShikiFallback = false;
}

function findCatalogDedupHit(r, keyMap, fallbackList) {
  const keys = getCatalogItemDedupKeys(r);
  // Быстрый ответ возможен по общему внешнему номеру. Для одноимённых
  // изданий проверяем весь набор, иначе исход зависит от порядка выдачи.
  for (const key of keys) {
    const candidate = keyMap.get(key);
    if (candidate === r || (candidate && KirokuEngine.haveSharedExternalCatalogId(candidate, r) && same(candidate, r))) {
      return { existing: candidate, keys };
    }
  }
  const bySame = Array.isArray(fallbackList) ? findDuplicateMatch(r, fallbackList) : null;
  return { existing: bySame, keys };
}

function registerCatalogDedupKeys(r, keys, keyMap) {
  for (const k of keys) {
    if (!keyMap.has(k)) keyMap.set(k, r);
  }
}

// Поздний ответ может связать уже показанные карточки разными номерами
// или добавить оригинальное название. Перепроверяем только выдачу, не коллекцию.
function collapseAnimeCards(cards) {
  const index = createFastDuplicateIndex();
  const kept = [];
  for (const card of cards) {
    const earlier = KirokuEngine.isAnimeRecord(card) || card.tmdb ? index.find(card) : null;
    if (earlier && (KirokuEngine.isAnimeRecord(earlier) || KirokuEngine.isAnimeRecord(card))) {
      enrichCatalogCardInPlace(earlier, card);
      index.add(earlier);
    } else {
      kept.push(card);
      if (KirokuEngine.isAnimeRecord(card) || card.tmdb) index.add(card);
    }
  }
  return kept;
}

function interleaveAndDedupCatalogLists(lists) {
  const out = [];
  const keyMap = new Map();
  const maxLen = Math.max(0, ...lists.map(l => (l || []).length));
  for (let idx = 0; idx < maxLen; idx++) {
    for (const arr of lists) {
      const r = arr && arr[idx];
      if (!r) continue;
      const { existing: existingCard, keys } = findCatalogDedupHit(r, keyMap, out);
      if (existingCard) {
        enrichCatalogCardInPlace(existingCard, r);
        registerCatalogDedupKeys(existingCard, keys, keyMap);
        continue;
      }
      if (!Array.isArray(r.posterFallbacks)) {
        r.posterFallbacks = isValidPosterUrl(r.poster) ? [r.poster] : [];
      }
      if (r.src && !Array.isArray(r.mergedSources)) r.mergedSources = [r.src];
      out.push(r);
      registerCatalogDedupKeys(r, keys, keyMap);
    }
  }
  return out.some(r => KirokuEngine.isAnimeRecord(r) && changedCatalogCards.has(r))
    ? collapseAnimeCards(out) : out;
}

function getCachedCatalogMatchesForRuQuery(q, gFilter) {
  const normFn = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.normalizeSearchText === 'function')
    ? KirokuEngine.normalizeSearchText
    : s => String(s || '').toLowerCase().replace(/ё/g, 'е').trim();
  const ql = normFn(q);
  if (!ql || ql.length < 2) return [];
  const out = [];
  const seen = new Set();
  const pools = [];
  for (const entry of ALC.values()) {
    if (Array.isArray(entry?.v)) pools.push(entry.v);
  }
  if (typeof _cgPageCache !== 'undefined' && _cgPageCache && typeof _cgPageCache.allValues === 'function') {
    for (const arr of _cgPageCache.allValues()) pools.push(arr);
  }
  for (const arr of pools) {
    for (const r of arr) {
      if (!r || !r.title) continue;
      if (gFilter && gFilter !== 'Все') {
        if (gFilter === 'Кино и сериалы' && r.category !== 'Фильм' && r.category !== 'Сериал') continue;
        else if (gFilter !== 'Кино и сериалы' && r.category !== gFilter) continue;
      }
      const hay = normFn([r.title, r.en, r.romaji, r.orig, r.alt].filter(Boolean).join(' '));
      if (!hay.includes(ql)) continue;
      const k = r.aniId ? `ani_${r.aniId}` : r.mal ? `mal_${r.category}_${r.mal}` : r.tmdb ? `tmdb_${r.tmdb}` : r.title;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ ...r });
    }
  }
  return out;
}


// ---------- Каталог западных комиксов и графических романов (Каталог -> Манга -> Комикс) ----------
const CURATED_COMICS_DB = [
  { title: 'Хранители', en: 'Watchmen', author: 'Алан Мур, Дэйв Гиббонс', studio: 'DC Comics', year: '1986', ext: '9.1', eps: 12, vols: 1, tags: ['Фантастика', 'Драма', 'Детектив', 'Психология', 'Супергерои'], poster: 'https://upload.wikimedia.org/wikipedia/en/a/a2/Watchmen%2C_issue_1.jpg', desc: 'Альтернативная Америка 1985 года на грани ядерной войны. Убийство бывшего правительственного супергероя Комедианта заставляет Роршаха начать собственное расследование заговора.' },
  { title: 'Песочный человек', en: 'The Sandman', author: 'Нил Гейман', studio: 'DC / Vertigo', year: '1989', ext: '9.0', eps: 75, vols: 10, tags: ['Фэнтези', 'Драма', 'Ужасы', 'Сверхъестественное', 'Мифология'], poster: 'https://upload.wikimedia.org/wikipedia/en/9/9f/Sandman_no_1_%28DC_Comics%29.jpg', desc: 'Морфей, Повелитель Снов и один из Вечных, освобождается после 70-летнего плена у оккультистов и отправляется восстанавливать разрушенное Царство Сновидений.' },
  { title: 'Неуязвимый', en: 'Invincible', author: 'Роберт Киркман, Кори Уокер', studio: 'Image Comics', year: '2003', ext: '8.9', eps: 144, vols: 25, tags: ['Экшен', 'Фантастика', 'Драма', 'Супергерои', 'Приключения'], poster: 'https://upload.wikimedia.org/wikipedia/en/0/07/Invincible_1.png', desc: 'Семнадцатилетний Марк Грейсон — сын Омни-Мэна, самого могущественного супергероя Земли. Унаследовав сверхспособности отца, Марк узнаёт страшную правду о его настоящей миссии.' },
  { title: 'Ходячие мертвецы', en: 'The Walking Dead', author: 'Роберт Киркман, Тони Мур', studio: 'Image Comics', year: '2003', ext: '8.7', eps: 193, vols: 32, tags: ['Ужасы', 'Драма', 'Выживание', 'Постапокалипсис', 'Триллер'], poster: 'https://upload.wikimedia.org/wikipedia/en/8/8c/Walking_Dead_1.jpg', desc: 'Помощник шерифа Рик Граймс выходит из комы в мире, охваченном зомби-апокалипсисом, и возглавляет группу выживших, где главную опасность представляют не мертвецы, а люди.' },
  { title: 'Сага', en: 'Saga', author: 'Брайан К. Вон, Фиона Стэйплз', studio: 'Image Comics', year: '2012', ext: '8.9', eps: 66, vols: 11, ongoing: true, tags: ['Фантастика', 'Фэнтези', 'Драма', 'Романтика', 'Приключения'], poster: 'https://upload.wikimedia.org/wikipedia/en/7/7c/Saga_1_cover.jpg', desc: 'Эпическая космоопера о влюблённых солдатах из двух враждующих галактических рас — Алане и Марко, которые пытаются защитить свою новорождённую дочь Хейзел от обеих империй.' },
  { title: 'Бэтмен: Год первый', en: 'Batman: Year One', author: 'Фрэнк Миллер, Дэвид Маццукелли', studio: 'DC Comics', year: '1987', ext: '8.8', eps: 4, vols: 1, tags: ['Экшен', 'Криминал', 'Драма', 'Детектив', 'Супергерои'], poster: 'https://upload.wikimedia.org/wikipedia/en/5/52/Batman_Year_One.jpg', desc: 'История первого года Брюса Уэйна в роли Бэтмена и лейтенанта Джеймса Гордона в погрязшем в коррупции Готэме.' },
  { title: 'Бэтмен: Возвращение Тёмного рыцаря', en: 'Batman: The Dark Knight Returns', author: 'Фрэнк Миллер', studio: 'DC Comics', year: '1986', ext: '9.0', eps: 4, vols: 1, tags: ['Экшен', 'Драма', 'Криминал', 'Антиутопия', 'Супергерои'], poster: 'https://upload.wikimedia.org/wikipedia/en/7/74/Dark_knight_returns.jpg', desc: '55-летний Брюс Уэйн спустя десять лет после ухода на покой вновь надевает плащ Бэтмена, чтобы спасти Готэм от банды мутантов и сойтись в поединке с Суперменом.' },
  { title: 'Бэтмен: Долгий Хэллоуин', en: 'Batman: The Long Halloween', author: 'Джеф Лоэб, Тим Сейл', studio: 'DC Comics', year: '1996', ext: '8.9', eps: 13, vols: 1, tags: ['Детектив', 'Криминал', 'Драма', 'Триллер', 'Супергерои'], poster: 'https://upload.wikimedia.org/wikipedia/en/6/6f/Batman_The_Long_Halloween.jpg', desc: 'Загадочный серийный убийца по прозвищу Праздник совершает покушения на мафиозные кланы Готэма строго по праздничным дням календаря.' },
  { title: 'Бэтмен: Убийственная шутка', en: 'Batman: The Killing Joke', author: 'Алан Мур, Брайан Болланд', studio: 'DC Comics', year: '1988', ext: '8.7', eps: 1, vols: 1, tags: ['Психология', 'Триллер', 'Драма', 'Криминал', 'Супергерои'], poster: 'https://upload.wikimedia.org/wikipedia/en/3/32/Killingjoke.JPG', desc: 'Психологическое противостояние Бэтмена и Джокера, решившего доказать, что всего один безумный день способен свести с ума даже самого стойкого человека.' },
  { title: 'V — значит Вендетта', en: 'V for Vendetta', author: 'Алан Мур, Дэвид Ллойд', studio: 'DC / Vertigo', year: '1982', ext: '8.8', eps: 10, vols: 1, tags: ['Антиутопия', 'Драма', 'Триллер', 'Политика'], poster: 'https://upload.wikimedia.org/wikipedia/en/c/c0/V_for_vendettax.jpg', desc: 'В тоталитарной Великобритании недалёкого будущего таинственный анархист в маске Гая Фокса начинает одиночную войну против фашистского режима.' },
  { title: 'Город грехов', en: 'Sin City', author: 'Фрэнк Миллер', studio: 'Dark Horse Comics', year: '1991', ext: '8.6', eps: 40, vols: 7, tags: ['Криминал', 'Триллер', 'Экшен', 'Драма', 'Детектив'], poster: 'https://upload.wikimedia.org/wikipedia/en/f/f6/Sin_City_Hard_Goodbye.jpg', desc: 'Черно-белый неонуар о жестоких улицах Бэйсин-Сити, где громила Марв и другие антигерои ищут возмездия в мире продажных политиков и мафии.' },
  { title: 'Хеллбой', en: 'Hellboy', author: 'Майк Миньола', studio: 'Dark Horse Comics', year: '1994', ext: '8.5', eps: 90, vols: 12, tags: ['Фэнтези', 'Ужасы', 'Экшен', 'Сверхъестественное', 'Мифология'], poster: 'https://upload.wikimedia.org/wikipedia/en/9/91/Hellboy_-_Seed_of_Destruction_1.jpg', desc: 'Демон из Ада, призванный оккультистами в 1944 году, но воспитанный людьми, становится лучшим агентом Бюро паранормальных исследований и обороны.' },
  { title: 'Спаун', en: 'Spawn', author: 'Тодд Макфарлейн', studio: 'Image Comics', year: '1992', ext: '8.3', eps: 350, vols: 30, ongoing: true, tags: ['Экшен', 'Ужасы', 'Сверхъестественное', 'Антигерой', 'Супергерои'], poster: 'https://upload.wikimedia.org/wikipedia/en/0/05/Spawn_issue_1.jpg', desc: 'Наёмник Эл Симмонс после предательства и гибели заключает сделку с демоном Мэлболгией, чтобы ещё раз увидеть жену, и возвращается на Землю в облике Хеллспауна.' },
  { title: 'Проповедник', en: 'Preacher', author: 'Гарт Эннис, Стив Диллон', studio: 'DC / Vertigo', year: '1995', ext: '8.7', eps: 66, vols: 9, tags: ['Приключения', 'Фэнтези', 'Драма', 'Чёрная комедия', 'Сверхъестественное'], poster: 'https://upload.wikimedia.org/wikipedia/en/a/a1/Preacher1.jpg', desc: 'Техасский проповедник Джесси Кастер обретает сверхъестественный голос Слова Божьего и вместе с бывшей возлюбленной Тюлип и вампиром Кэссиди отправляется искать сбежавшего с Небес Бога.' },
  { title: 'Скотт Пилигрим', en: 'Scott Pilgrim', author: 'Брайан Ли О’Мэлли', studio: 'Oni Press', year: '2004', ext: '8.6', eps: 6, vols: 6, tags: ['Комедия', 'Романтика', 'Экшен', 'Повседневность', 'Музыка'], poster: 'https://upload.wikimedia.org/wikipedia/en/1/10/Scott_Pilgrim_1.jpg', desc: 'Беззаботный бас-гитарист из Торонто Скотт Пилигрим влюбляется в девушку своей мечты Рамону Флауэрс, но чтобы встречаться с ней, ему предстоит победить семерых её злых бывших.' },
  { title: 'Пацаны', en: 'The Boys', author: 'Гарт Эннис, Дарик Робертсон', studio: 'WildStorm / Dynamite', year: '2006', ext: '8.2', eps: 72, vols: 12, tags: ['Экшен', 'Чёрная комедия', 'Фантастика', 'Супергерои', 'Триллер'], poster: 'https://upload.wikimedia.org/wikipedia/en/f/f6/The_Boys_Issue_1.jpg', desc: 'Секретный отряд ЦРУ под руководством Билли Бутчера держит в узде коррумпированных и вышедших из-под контроля супергероев корпорации Vought.' },
  { title: 'Трансметрополитен', en: 'Transmetropolitan', author: 'Уоррен Эллис, Дарик Робертсон', studio: 'DC / Vertigo', year: '1997', ext: '8.8', eps: 60, vols: 10, tags: ['Киберпанк', 'Фантастика', 'Сатира', 'Политика', 'Драма'], poster: 'https://upload.wikimedia.org/wikipedia/en/4/4b/Transmetropolitan_1.jpg', desc: 'Гонзо-журналист Спайдер Иерусалим возвращается в безумный мегаполис будущего, чтобы с помощью правды и сатиры сокрушить двух продажных кандидатов в президенты.' },
  { title: 'Сказки', en: 'Fables', author: 'Билл Уиллингем', studio: 'DC / Vertigo', year: '2002', ext: '8.5', eps: 150, vols: 22, tags: ['Фэнтези', 'Детектив', 'Драма', 'Сказка', 'Мифология'], poster: 'https://upload.wikimedia.org/wikipedia/en/0/00/Fables1.jpg', desc: 'Герои классических сказок, изгнанные из своих волшебных земель таинственным Врагом, тайно живут в районе Нью-Йорка под присмотром шерифа Бигби Волка.' },
  { title: 'Лок и Ключ', en: 'Locke & Key', author: 'Джо Хилл, Габриэль Родригес', studio: 'IDW Publishing', year: '2008', ext: '8.6', eps: 37, vols: 6, tags: ['Ужасы', 'Фэнтези', 'Триллер', 'Детектив', 'Сверхъестественное'], poster: 'https://upload.wikimedia.org/wikipedia/en/9/9f/Locke_and_Key_Welcome_to_Lovecraft.jpg', desc: 'После трагической гибели отца трое детей семьи Лок переезжают в фамильное поместье Дом Ключей, где находят магические ключи, дарующие невероятные способности и пробуждающие древнее зло.' },
  { title: 'Человек-паук: Последняя охота Крэйвена', en: "Spider-Man: Kraven's Last Hunt", author: 'Дж. М. ДеМаттейс, Майк Зек', studio: 'Marvel Comics', year: '1987', ext: '8.8', eps: 6, vols: 1, tags: ['Экшен', 'Драма', 'Психология', 'Супергерои'], poster: 'https://upload.wikimedia.org/wikipedia/en/7/75/Web_of_Spider-Man_31.jpg', desc: 'Крэйвен-охотник одерживает победу над Человеком-пауком, хоронит его заживо и сам надевает чёрный костюм Паука, чтобы доказать своё превосходство.' },
  { title: 'Совершенный Человек-паук', en: 'Ultimate Spider-Man', author: 'Брайан Майкл Бендис, Марк Багли', studio: 'Marvel Comics', year: '2000', ext: '8.7', eps: 160, vols: 22, tags: ['Экшен', 'Приключения', 'Драма', 'Школа', 'Супергерои'], poster: 'https://upload.wikimedia.org/wikipedia/en/3/35/Ultimate_Spider-Man_1.png', desc: 'Современное переосмысление истории юного Питера Паркера — от укуса генетически изменённого паука до сражений с Зелёным Гоблином, Веномом и Зловещей Шестёркой.' },
  { title: 'Сорвиголова: Рождённый заново', en: 'Daredevil: Born Again', author: 'Фрэнк Миллер, Дэвид Маццукелли', studio: 'Marvel Comics', year: '1986', ext: '8.9', eps: 7, vols: 1, tags: ['Криминал', 'Драма', 'Экшен', 'Триллер', 'Супергерои'], poster: 'https://upload.wikimedia.org/wikipedia/en/6/64/Daredevil_227.jpg', desc: 'Узнав тайну личности Сорвиголовы, Кингпин методично разрушает жизнь адвоката Мэтта Мёрдока, толкая его на грань безумия в Адской Кухне.' },
  { title: 'Супермен: Все звёзды', en: 'All-Star Superman', author: 'Грант Моррисон, Фрэнк Куайтли', studio: 'DC Comics', year: '2005', ext: '8.7', eps: 12, vols: 2, tags: ['Фантастика', 'Приключения', 'Драма', 'Супергерои'], poster: 'https://upload.wikimedia.org/wikipedia/en/3/30/All_Star_Superman_1.jpg', desc: 'Получив смертельную дозу солнечной радиации из-за ловушки Лекса Лютора, Супермен решает совершить двенадцать великих подвигов в оставшееся ему время.' },
  { title: 'Маус', en: 'Maus', author: 'Арт Шпигельман', studio: 'Pantheon Books', year: '1980', ext: '9.2', eps: 12, vols: 2, tags: ['Историческое', 'Драма', 'Военное'], poster: 'https://upload.wikimedia.org/wikipedia/en/7/7d/Maus_%28volume_1%29_cover.jpg', desc: 'Единственный графический роман, удостоенный Пулитцеровской премии: биографическая история отца автора, пережившего Холокост.' }
];

async function fetchCatalogComics(page, q, mode, signal = null) {
  const ql = (q || '').toLowerCase().trim();
  const baseCurated = CURATED_COMICS_DB.map((c, idx) => ({
    id: 900000 + idx,
    title: c.title,
    en: c.en,
    orig: c.en,
    alt: '',
    author: c.author,
    studio: c.studio,
    year: c.year,
    ext: c.ext,
    eps: c.eps,
    vols: c.vols,
    ongoing: !!c.ongoing,
    tags: c.tags,
    rawGenres: c.tags,
    rawTags: c.tags,
    poster: c.poster,
    desc: c.desc,
    category: 'Манга',
    subKind: 'Комикс',
    kind: 'Комикс',
    source: 'Комикс',
    src: 'Комиксы',
    url: 'https://www.google.com/search?q=' + encodeURIComponent(c.en + ' comic')
  }));

  let filteredCurated = baseCurated;
  if (ql) {
    filteredCurated = baseCurated.filter(c =>
      [c.title, c.en, c.author, c.studio, ...(c.tags || [])].filter(Boolean).join(' ').toLowerCase().includes(ql)
    );
  }
  if (mode === 'top') filteredCurated.sort((a, b) => (parseFloat(b.ext) || 0) - (parseFloat(a.ext) || 0));
  else if (mode === 'date' || mode === 'new') filteredCurated.sort((a, b) => (parseInt(b.year) || 0) - (parseInt(a.year) || 0));
  else if (mode === 'classic') filteredCurated = filteredCurated.filter(c => (parseInt(c.year) || 2005) < 2000);

  // Дополняем живым поиском из Google Books API по комиксам / графическим романам
  let apiComics = [];
  try {
    const startIdx = Math.max(0, (page - 1) * 20);
    const gbQuery = ql ? `${q} subject:comics` : 'subject:comics';
    const order = mode === 'new' || mode === 'date' ? '&orderBy=newest' : '';
    const gbUrl = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(gbQuery)}&printType=books&maxResults=20&startIndex=${startIdx}${order}`;
    const gbJson = await ruJson(gbUrl, 4500, signal).catch(() => null);
    if (gbJson && Array.isArray(gbJson.items)) {
      apiComics = gbJson.items.map(it => {
        const info = it.volumeInfo || {};
        const titleStr = String(info.title || '').trim();
        if (!titleStr) return null;
        const thumb = (info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || '').replace(/^http:/i, 'https:');
        if (!thumb) return null;
        return {
          title: titleStr,
          en: titleStr,
          orig: titleStr,
          alt: info.subtitle || '',
          author: (info.authors || []).join(', '),
          studio: info.publisher || 'Comics',
          year: String(info.publishedDate || '').slice(0, 4),
          ext: info.averageRating ? Math.min(10, info.averageRating * 2).toFixed(1) : '',
          eps: 0, vols: 0,
          ongoing: false,
          tags: ['Комикс', ...(info.categories || []).slice(0, 3)],
          rawGenres: info.categories || [],
          rawTags: ['Superhero', 'Comics'],
          poster: thumb,
          desc: info.description ? String(info.description).replace(/<[^>]+>/g, '').trim() : '',
          category: 'Манга',
          subKind: 'Комикс',
          kind: 'Комикс',
          source: 'Комикс',
          src: 'Google Books',
          url: info.infoLink || ''
        };
      }).filter(Boolean);
    }
  } catch (e) {}

  const combined = page === 1
    ? interleaveAndDedupCatalogLists([filteredCurated, apiComics])
    : apiComics;
  const year = new Date().getFullYear();
  const result = combined.filter(it => {
    if (mode === 'new' && !(Number(it.year) >= year - 1 && Number(it.year) <= year)) return false;
    if (mode === 'classic' && !(Number(it.year) > 0 && Number(it.year) < 2000)) return false;
    return verifyCatalogItemMatchesFilters(it);
  });
  if (mode === 'new' || mode === 'date') result.sort((a, b) => num(b.year) - num(a.year));
  return result;
}

// Маппер одного результата TMDB (фильм/сериал) в карточку каталога — общий для прямого поиска по ID и подсказок «Возможно, вы имели в виду»
function mapTmdbSingle(d, mediaType) {
  if (!d || !d.id || d.success === false) return null;
  const meta = KirokuEngine.normalizeTmdbSeriesMetadata(d, mediaType);
  const orig = d.original_title || d.original_name || '';
  const relDateStr = d.release_date || d.first_air_date || '';
  const p342 = d.poster_path ? 'https://image.tmdb.org/t/p/w342' + d.poster_path : '';
  const p500 = d.poster_path ? 'https://image.tmdb.org/t/p/w500' + d.poster_path : '';
  return {
    title: d.title || d.name || orig || `TMDB #${d.id}`,
    en: d.original_language === 'en' ? orig : '',
    orig,
    alt: '',
    isAdult: Boolean(d.adult),
    originCountry: meta.originCountry,
    origLang: meta.origLang,
    tmdbGenreIds: meta.tmdbGenreIds,
    isTmdbAnime: meta.isTmdbAnime,
    seasons: meta.seasons,
    format: meta.format,
    dur: meta.dur,
    eps: meta.eps,
    poster: p342,
    posterFallbacks: [p342, p500].filter(Boolean),
    banner: d.backdrop_path ? 'https://image.tmdb.org/t/p/w780' + d.backdrop_path : '',
    ongoing: d.status === 'Returning Series' || d.status === 'In Production',
    upcoming: Boolean(relDateStr && new Date(relDateStr).getTime() > Date.now()),
    releaseStatus: d.status || '',
    year: relDateStr.slice(0, 4),
    ext: d.vote_count && d.vote_average ? d.vote_average.toFixed(1) : '',
    // Детальный ответ TMDB содержит genres[{id,name}], а результаты поиска/find — только genre_ids: поддерживаем оба формата
    tags: (Array.isArray(d.genres) && d.genres.length
      ? d.genres.map(x => TG[x.id] || x.name)
      : (Array.isArray(d.genre_ids) ? d.genre_ids : []).map(g => TG[g])).filter(Boolean),
    tmdb: `${mediaType}/${d.id}`,
    imdbId: d.imdb_id || d.external_ids?.imdb_id || '',
    src: 'TMDB',
    url: `https://www.themoviedb.org/${mediaType}/${d.id}`,
    desc: d.overview || '',
    category: mediaType === 'tv' ? 'Сериал' : 'Фильм'
  };
}

// Прямой поиск произведения по ID (число, al:123, mal:21, shiki:21, tmdb:tv/1396, tt..., md:uuid)
async function fetchCatalogByDirectId(idInfo, g, signal = null) {
  if (!idInfo) return [];
  const tasks = [];
  const allowAnime = g === 'Все' || g === 'Аниме';
  const allowManga = g === 'Все' || g === 'Манга' || g === 'Ранобэ';
  const allowMovie = g === 'Все' || g === 'Кино и сериалы' || g === 'Фильм';
  const allowTv = g === 'Все' || g === 'Кино и сериалы' || g === 'Сериал';

  if (idInfo.source === 'mangadex' && idInfo.mdId) {
    if (allowManga) {
      tasks.push(
        _mangadexJson(`https://api.mangadex.org/manga/${encodeURIComponent(idInfo.mdId)}?includes[]=cover_art&includes[]=author&includes[]=artist`, 5500, { signal })
          .then(j => (j?.data ? [mapMangaDexNode(j.data, g === 'Ранобэ')] : []))
          .catch(() => [])
      );
    }
  } else if (idInfo.source === 'imdb' && idInfo.imdbId) {
    if (allowMovie || allowTv) {
      const k = getActiveTmdbKey();
      tasks.push(
        fetchTmdbJson(`https://api.themoviedb.org/3/find/${encodeURIComponent(idInfo.imdbId)}?api_key=${encodeURIComponent(k)}&language=ru-RU&external_source=imdb_id`, 5500, false, signal)
          .then(j => {
            const out = [];
            if (allowMovie && Array.isArray(j?.movie_results)) j.movie_results.forEach(x => { const m = mapTmdbSingle(x, 'movie'); if (m) { m.imdbId = idInfo.imdbId; out.push(m); } });
            if (allowTv && Array.isArray(j?.tv_results)) j.tv_results.forEach(x => { const m = mapTmdbSingle(x, 'tv'); if (m) { m.imdbId = idInfo.imdbId; out.push(m); } });
            return out;
          })
          .catch(() => [])
      );
    }
  } else if (idInfo.numericId > 0) {
    const n = idInfo.numericId;
    const wantAl = idInfo.source === 'anilist' || idInfo.source === 'any';
    const wantMal = idInfo.source === 'mal' || idInfo.source === 'shiki' || idInfo.source === 'any';
    const wantTmdb = idInfo.source === 'tmdb' || idInfo.source === 'any';

    if (wantAl && !isAniListBlockedNow()) {
      if (allowAnime) tasks.push(_anilistDirectOnly(null, 'ANIME', { id: n, per: 2 }, signal).catch(() => []));
      if (allowManga) tasks.push(_anilistDirectOnly(null, 'MANGA', { id: n, per: 2 }, signal).catch(() => []));
    }
    if (wantMal) {
      if (!isAniListBlockedNow()) {
        if (allowAnime) tasks.push(_anilistDirectOnly(null, 'ANIME', { idMal: n, per: 2 }, signal).catch(() => []));
        if (allowManga) tasks.push(_anilistDirectOnly(null, 'MANGA', { idMal: n, per: 2 }, signal).catch(() => []));
      }
      if (typeof isShikiGraphQLBlockedNow !== 'function' || !isShikiGraphQLBlockedNow()) {
        if (allowAnime) tasks.push(_shikiDirectOnly('', 'ANIME', { idMal: n, per: 2 }, signal).catch(() => []));
        if (allowManga) tasks.push(_shikiDirectOnly('', 'MANGA', { idMal: n, per: 2 }, signal).catch(() => []));
      }
    }
    if (wantTmdb && (allowMovie || allowTv)) {
      const k = getActiveTmdbKey();
      const wantMovie = allowMovie && (!idInfo.tmdbType || idInfo.tmdbType === 'movie');
      const wantTv = allowTv && (!idInfo.tmdbType || idInfo.tmdbType === 'tv');
      if (wantMovie) {
        tasks.push(
          fetchTmdbJson(`https://api.themoviedb.org/3/movie/${n}?api_key=${encodeURIComponent(k)}&language=ru-RU`, 4500, false, signal)
            .then(d => { const m = mapTmdbSingle(d, 'movie'); return m ? [m] : []; })
            .catch(() => [])
        );
      }
      if (wantTv) {
        tasks.push(
          fetchTmdbJson(`https://api.themoviedb.org/3/tv/${n}?api_key=${encodeURIComponent(k)}&language=ru-RU`, 4500, false, signal)
            .then(d => { const m = mapTmdbSingle(d, 'tv'); return m ? [m] : []; })
            .catch(() => [])
        );
      }
    }
  }

  const lists = await Promise.all(tasks);
  let merged = interleaveAndDedupCatalogLists(lists);
  if (g === 'Аниме') merged = merged.filter(x => x.category === 'Аниме');
  else if (g === 'Манга') merged = merged.filter(x => x.category === 'Манга');
  else if (g === 'Ранобэ') merged = merged.filter(x => x.category === 'Ранобэ');
  else if (g === 'Фильм') merged = merged.filter(x => x.category === 'Фильм');
  else if (g === 'Сериал') merged = merged.filter(x => x.category === 'Сериал');
  else if (g === 'Кино и сериалы') merged = merged.filter(x => x.category === 'Фильм' || x.category === 'Сериал');
  return merged;
}

// Лёгкий поиск авторов, режиссёров и студий по запросу в поисковой строке каталога
async function searchCatalogCreators(q, g, signal = null) {
  const cleanQ = String(q || '').trim();
  if (cleanQ.length < 2) return [];
  if (typeof KirokuEngine !== 'undefined' && KirokuEngine.parseDirectIdQuery && KirokuEngine.parseDirectIdQuery(cleanQ)) return [];

  const isVideoOnly = g === 'Кино и сериалы' || g === 'Фильм' || g === 'Сериал';
  const isAniOnly = g === 'Аниме' || g === 'Манга' || g === 'Ранобэ';
  const tasks = [];

  if (!isVideoOnly) {
    const aniCat = isAniOnly ? g : 'Аниме';
    if (!isAniListBlockedNow() && !hasRu(cleanQ)) {
      tasks.push((async () => {
        try {
          const gql = 'query($s:String){staff:Page(page:1,perPage:3){staff(search:$s){id name{full native} staffMedia(perPage:1){nodes{id}}}} studios:Page(page:1,perPage:3){studios(search:$s){id name media(perPage:1){nodes{id}}}}}';
          const j = await fetchAniListGraphQL(gql, { s: cleanQ }, 3200, signal);
          const out = [];
          (j?.data?.staff?.staff || []).forEach(st => {
            if (st?.name?.full && st?.staffMedia?.nodes?.length) {
              out.push({ kindType: 'author', name: st.name.full, sub: 'Автор / Стафф', cat: aniCat });
            }
          });
          (j?.data?.studios?.studios || []).forEach(st => {
            if (st?.name && st?.media?.nodes?.length) {
              out.push({ kindType: 'studio', name: st.name, sub: 'Студия', cat: aniCat });
            }
          });
          return out;
        } catch (e) { return []; }
      })());
    }
    tasks.push((async () => {
      try {
        const out = [];
        const [pRes, stRes] = await Promise.all([
          shiki(`/api/people/search?search=${encodeURIComponent(cleanQ)}`, { priority: 'high', signal }).catch(() => []),
          shiki(`/api/studios?search=${encodeURIComponent(cleanQ)}`, { priority: 'high', signal }).catch(() => [])
        ]);
        if (Array.isArray(pRes)) {
          pRes.slice(0, 3).forEach(p => {
            const nm = p?.russian || p?.name || '';
            if (nm) out.push({ kindType: 'author', name: nm, sub: 'Автор / Режиссёр', cat: aniCat });
          });
        }
        if (Array.isArray(stRes)) {
          const qLowCheck = cleanQ.toLowerCase();
          const qWords = qLowCheck.split(/\s+/).filter(w => w.length >= 2);
          stRes.filter(s => {
            const nm = String(s?.name || s?.filtered_name || '').toLowerCase();
            return nm && (nm.includes(qLowCheck) || qWords.some(w => nm.includes(w)));
          }).slice(0, 2).forEach(s => {
            const nm = s?.name || s?.filtered_name || '';
            if (nm) out.push({ kindType: 'studio', name: nm, sub: 'Студия', cat: aniCat });
          });
        }
        return out;
      } catch (e) { return []; }
    })());
  }

  if (!isAniOnly) {
    const k = getActiveTmdbKey();
    const vidCat = g === 'Сериал' ? 'Сериал' : 'Фильм';
    tasks.push((async () => {
      try {
        const [pj, cj] = await Promise.all([
          fetchTmdbJson(`https://api.themoviedb.org/3/search/person?api_key=${encodeURIComponent(k)}&language=ru-RU&query=${encodeURIComponent(cleanQ)}`, 3600, false, signal).catch(() => null),
          fetchTmdbJson(`https://api.themoviedb.org/3/search/company?api_key=${encodeURIComponent(k)}&query=${encodeURIComponent(cleanQ)}`, 3600, false, signal).catch(() => null)
        ]);
        const out = [];
        (pj?.results || []).slice(0, 3).forEach(p => {
          if (p?.name && ((p.known_for && p.known_for.length) || p.popularity > 1)) {
            out.push({ kindType: 'author', name: p.name, sub: p.known_for_department === 'Directing' ? 'Режиссёр' : 'Актёр / Автор', cat: vidCat });
          }
        });
        (cj?.results || []).slice(0, 2).forEach(c => {
          if (c?.name) out.push({ kindType: 'studio', name: c.name, sub: 'Киностудия', cat: vidCat });
        });
        return out;
      } catch (e) { return []; }
    })());
  }

  const all = (await Promise.all(tasks)).flat();
  const qLow = cleanQ.toLowerCase();
  const rankName = name => {
    const nl = String(name || '').toLowerCase().trim();
    if (nl === qLow) return 0;
    if (nl.startsWith(qLow)) return 1;
    if (nl.includes(qLow)) return 2;
    return 3;
  };
  all.sort((a, b) => rankName(a.name) - rankName(b.name));
  const seen = new Set();
  const out = [];
  for (const m of all) {
    const key = `${m.kindType}|${m.name.toLowerCase().trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
    if (out.length >= 6) break;
  }
  return out;
}

function renderCatalogCreatorMatches(matches) {
  const bar = $('cgCreatorMatchesBar');
  if (!bar) return;
  if (!Array.isArray(matches) || !matches.length) {
    bar.style.display = 'none';
    bar.replaceChildren();
    return;
  }
  bar.replaceChildren();
  bar.append(el('span', 'cg-creators-lbl', '👤 Авторы и студии:'));
  matches.forEach(m => {
    const btn = el('button', 'cg-creator-chip');
    btn.type = 'button';
    btn.title = `Открыть все работы: ${m.name}`;
    const ico = m.kindType === 'studio' ? '🏢' : '✍';
    btn.append(
      document.createTextNode(`${ico} ${m.name} `),
      el('span', 'cg-creator-kind', `· ${m.sub} →`)
    );
    btn.onclick = () => {
      if (typeof openCatalogByCreator === 'function') {
        openCatalogByCreator(m.kindType, m.name, m.cat);
      }
    };
    bar.append(btn);
  });
  bar.style.display = 'flex';
}

const _cgCharSearchCache = new Map();

function _collectLocalCatalogCharacterPool() {
  const pool = [];
  if (typeof prof !== 'undefined' && Array.isArray(prof?.favChars)) {
    prof.favChars.forEach(fc => {
      if (fc && (fc.name || fc.enName)) pool.push({ ...fc });
    });
  }
  if (typeof CharacterSeiyuuManager !== 'undefined' && CharacterSeiyuuManager.cache instanceof Map) {
    for (const cached of CharacterSeiyuuManager.cache.values()) {
      const m = cached?.mediaMeta || null;
      const srcTitle = m?.title?.russian || m?.title?.english || m?.title?.romaji || '';
      const srcTitleEn = m?.title?.english || m?.title?.romaji || '';
      const srcCat = cached?.isAnime ? 'Аниме' : (m?.format === 'NOVEL' ? 'Ранобэ' : 'Манга');
      const srcPoster = m?.coverImage?.large || '';
      const srcYear = m?.startDate?.year ? String(m.startDate.year) : '';
      const srcFmt = m?.format || '';
      const list = Array.isArray(cached?.items) ? cached.items : [];
      list.forEach(ch => {
        if (!ch || (!ch.name && !ch.enName)) return;
        pool.push({
          ...ch,
          sourceTitle: ch.sourceTitle || srcTitle,
          sourceTitleEn: ch.sourceTitleEn || srcTitleEn,
          sourceCat: ch.sourceCat || srcCat,
          sourceAniId: ch.sourceAniId || (m?.id ? String(m.id) : ''),
          sourceMal: ch.sourceMal || (m?.idMal ? String(m.idMal) : ''),
          sourcePoster: ch.sourcePoster || srcPoster,
          sourceYear: ch.sourceYear || srcYear,
          sourceFormat: ch.sourceFormat || srcFmt
        });
      });
    }
  }
  return pool;
}

function _mapShikiCharSearchNode(c) {
  if (!c || (!c.name && !c.russian)) return null;
  const img = typeof pickShikiGraphQLPoster === 'function' ? pickShikiGraphQLPoster(c.poster) : '';
  return {
    name: String(c.russian || c.name || '').trim(),
    enName: String(c.name || c.russian || '').trim(),
    role: 'MAIN',
    img,
    vaName: '',
    vaImg: '',
    isLiveActor: false,
    aniCharId: 0,
    shikiCharId: Number(c.id) || 0,
    malCharId: Number(c.malId || c.id) || 0,
    favourites: 0
  };
}

function _mapAniCharSearchNode(c) {
  if (!c || !c.name?.full) return null;
  const mediaNodes = Array.isArray(c.media?.nodes) ? c.media.nodes.filter(Boolean) : [];
  const topMedia = mediaNodes[0] || null;
  const srcCat = topMedia
    ? (topMedia.type === 'ANIME' ? 'Аниме' : (topMedia.format === 'NOVEL' ? 'Ранобэ' : 'Манга'))
    : '';
  const srcTitleEn = topMedia?.title?.english || topMedia?.title?.romaji || '';
  const srcMal = Number(topMedia?.idMal) || 0;
  let srcTitle = srcTitleEn;
  if (srcMal && typeof RUC !== 'undefined' && topMedia) {
    const ep = srcCat === 'Аниме' ? 'animes' : (srcCat === 'Ранобэ' ? 'ranobe' : 'mangas');
    if (RUC[ep + srcMal]) srcTitle = RUC[ep + srcMal];
  }
  return {
    name: String(c.name.full).trim(),
    enName: String(c.name.full).trim(),
    role: 'MAIN',
    img: isValidPosterUrl(c.image?.large) ? c.image.large : '',
    vaName: '',
    vaImg: '',
    isLiveActor: false,
    aniCharId: Number(c.id) || 0,
    shikiCharId: 0,
    malCharId: 0,
    favourites: Number(c.favourites) || 0,
    gender: c.gender || '',
    age: c.age || '',
    bloodType: c.bloodType || '',
    dateOfBirth: c.dateOfBirth || null,
    sourceTitle: srcTitle,
    sourceTitleEn: srcTitleEn,
    sourceCat: srcCat,
    sourceAniId: topMedia?.id ? String(topMedia.id) : '',
    sourceMal: srcMal ? String(srcMal) : '',
    sourcePoster: isValidPosterUrl(topMedia?.coverImage?.large) ? topMedia.coverImage.large : '',
    sourceYear: topMedia?.startDate?.year ? String(topMedia.startDate.year) : '',
    sourceFormat: topMedia?.format || ''
  };
}

async function _queryShikiCharactersAliased(terms, limitPerAlias = 6, signal = null) {
  const cleanTerms = [...new Set((terms || []).map(s => String(s || '').trim()).filter(s => s.length >= 3))].slice(0, 4);
  if (!cleanTerms.length) return [];
  if (typeof isShikiGraphQLBlockedNow === 'function' && isShikiGraphQLBlockedNow()) return [];
  if (typeof shikiGraphQL !== 'function') return [];
  if (signal && signal.aborted) return [];
  const parts = cleanTerms.map((t, i) => `c${i}:characters(search:${JSON.stringify(t)},limit:${limitPerAlias}){id malId name russian poster{originalUrl mainUrl}}`);
  try {
    const data = await shikiGraphQL(`query{${parts.join(' ')}}`, {}, signal);
    if (!data || typeof data !== 'object') return [];
    const out = [];
    for (let i = 0; i < cleanTerms.length; i++) {
      const list = data[`c${i}`];
      if (Array.isArray(list)) {
        list.forEach(node => {
          const mapped = _mapShikiCharSearchNode(node);
          if (mapped) out.push(mapped);
        });
      }
    }
    return out;
  } catch (e) {
    return [];
  }
}

async function _queryAniCharactersAliased(terms, limitPerAlias = 5, signal = null) {
  const cleanTerms = [...new Set((terms || []).map(s => String(s || '').trim()).filter(s => s.length >= 3 && !hasRu(s)))].slice(0, 3);
  if (!cleanTerms.length) return [];
  if (isAniListBlockedNow()) return [];
  if (signal && signal.aborted) return [];
  const fields = 'id favourites gender age bloodType dateOfBirth{year month day} name{full native} image{large} media(page:1,perPage:2,sort:POPULARITY_DESC){nodes{id idMal type format title{romaji english} coverImage{large} startDate{year}}}';
  const parts = cleanTerms.map((t, i) => `c${i}:Page(page:1,perPage:${limitPerAlias}){characters(search:${JSON.stringify(t)},sort:[FAVOURITES_DESC,SEARCH_MATCH]){${fields}}}`);
  try {
    const j = await fetchAniListGraphQL(`query{${parts.join(' ')}}`, {}, 3600, signal);
    const data = j?.data;
    if (!data || typeof data !== 'object') return [];
    const out = [];
    for (let i = 0; i < cleanTerms.length; i++) {
      const list = data[`c${i}`]?.characters;
      if (Array.isArray(list)) {
        list.forEach(node => {
          const mapped = _mapAniCharSearchNode(node);
          if (mapped) out.push(mapped);
        });
      }
    }
    return out;
  } catch (e) {
    return [];
  }
}

async function searchCatalogCharacters(q, g, signal = null) {
  const cleanQ = String(q || '').trim();
  if (cleanQ.length < 2) return [];
  if (typeof KirokuEngine !== 'undefined' && KirokuEngine.parseDirectIdQuery && KirokuEngine.parseDirectIdQuery(cleanQ)) return [];
  if (g === 'Кино и сериалы' || g === 'Фильм' || g === 'Сериал') return [];

  const normKey = (typeof KirokuEngine !== 'undefined' && KirokuEngine.normalizeSearchText)
    ? KirokuEngine.normalizeSearchText(cleanQ)
    : cleanQ.toLowerCase();
  const cached = _cgCharSearchCache.get(normKey);
  if (cached && (Date.now() - cached.t) < 300000) {
    return cached.v.map(x => ({ ...x }));
  }

  const localPool = _collectLocalCatalogCharacterPool();
  const probes = (typeof KirokuEngine !== 'undefined' && KirokuEngine.buildFuzzySearchProbeTerms)
    ? KirokuEngine.buildFuzzySearchProbeTerms(cleanQ, { maxProbes: 5 })
    : { exactVariants: [], fuzzyProbes: [], latProbes: [] };

  const shikiPrimaryTerms = [
    cleanQ,
    ...probes.exactVariants.filter(hasRu),
    ...probes.exactVariants.filter(v => !hasRu(v))
  ].slice(0, 4);
  const aniPrimaryTerms = [
    ...(hasRu(cleanQ) ? [] : [cleanQ]),
    ...probes.exactVariants.filter(v => !hasRu(v))
  ].slice(0, 3);

  const [shPrimary, aniPrimary] = await Promise.all([
    _queryShikiCharactersAliased(shikiPrimaryTerms, 6, signal),
    _queryAniCharactersAliased(aniPrimaryTerms, 5, signal)
  ]);
  if (signal && signal.aborted) return [];

  let allCandidates = [...localPool, ...shPrimary, ...aniPrimary];
  let ranked = (typeof KirokuEngine !== 'undefined' && KirokuEngine.rankCatalogCharacterMatches)
    ? KirokuEngine.rankCatalogCharacterMatches(allCandidates, cleanQ, { minScore: 0.62, limit: 10 })
    : [];

  // Если точные зонды не нашли ни одного персонажа — делаем 1 опечаточный проход по усечённым/фонетическим основам
  if (!ranked.length && cleanQ.length >= 4 && (probes.fuzzyProbes.length || probes.latProbes.length) && !(signal && signal.aborted)) {
    const [shFuzzy, aniFuzzy] = await Promise.all([
      _queryShikiCharactersAliased(probes.fuzzyProbes.slice(0, 4), 6, signal),
      _queryAniCharactersAliased(probes.latProbes.slice(0, 3), 5, signal)
    ]);
    if (signal && signal.aborted) return [];
    allCandidates = [...allCandidates, ...shFuzzy, ...aniFuzzy];
    ranked = (typeof KirokuEngine !== 'undefined' && KirokuEngine.rankCatalogCharacterMatches)
      ? KirokuEngine.rankCatalogCharacterMatches(allCandidates, cleanQ, { minScore: 0.58, limit: 8 })
      : [];
  }

  // Сохраняем в кэш только непустой или полноценно проверенный результат
  if (!(signal && signal.aborted)) {
    _cgCharSearchCache.set(normKey, { t: Date.now(), v: ranked.map(x => ({ ...x })) });
    if (_cgCharSearchCache.size > 60) _cgCharSearchCache.delete(_cgCharSearchCache.keys().next().value);
  }
  return ranked;
}

async function searchFuzzyTitleFallbacks(q, g, signal = null) {
  const cleanQ = String(q || '').trim();
  if (cleanQ.length < 3) return [];
  if (typeof KirokuEngine === 'undefined' || typeof KirokuEngine.scoreFuzzyQueryMatch !== 'function') return [];
  if (KirokuEngine.parseDirectIdQuery && KirokuEngine.parseDirectIdQuery(cleanQ)) return [];

  const isVideo = g === 'Кино и сериалы' || g === 'Фильм' || g === 'Сериал';
  const candidateMap = new Map();
  const pushTitleCand = r => {
    if (!r || !r.title) return;
    if (g === 'Аниме' && r.category !== 'Аниме') return;
    if (g === 'Манга' && r.category !== 'Манга') return;
    if (g === 'Ранобэ' && r.category !== 'Ранобэ') return;
    if (g === 'Фильм' && r.category !== 'Фильм') return;
    if (g === 'Сериал' && r.category !== 'Сериал') return;
    if (g === 'Кино и сериалы' && r.category !== 'Фильм' && r.category !== 'Сериал' && r.category !== 'Мультфильм') return;
    const key = r.tmdb ? `t:${r.tmdb}` : (r.mal ? `m:${r.category}:${r.mal}` : (r.aniId ? `a:${r.category}:${r.aniId}` : `n:${String(r.title).toLowerCase()}`));
    const prev = candidateMap.get(key);
    if (!prev) candidateMap.set(key, r);
    else if (!hasRu(prev.title) && hasRu(r.title)) candidateMap.set(key, { ...prev, ...r });
  };

  // 1. Локальная коллекция и кэш каталога
  if (typeof items !== 'undefined' && Array.isArray(items)) items.forEach(pushTitleCand);
  for (const entry of ALC.values()) {
    if (Array.isArray(entry?.v)) entry.v.forEach(pushTitleCand);
  }
  if (typeof _cgPageCache !== 'undefined' && _cgPageCache && typeof _cgPageCache.allValues === 'function') {
    for (const arr of _cgPageCache.allValues()) {
      if (Array.isArray(arr)) arr.forEach(pushTitleCand);
    }
  }
  if (Array.isArray(CURATED_COMICS_DB)) {
    CURATED_COMICS_DB.forEach(c => pushTitleCand({
      ...c,
      title: c.title,
      en: c.en,
      category: 'Манга',
      subKind: 'Комикс'
    }));
  }

  // 2. Один алиасный запрос к Shikimori GraphQL / TMDB по усечённым основам
  const probes = KirokuEngine.buildFuzzySearchProbeTerms(cleanQ, { maxProbes: 4 });
  const words = cleanQ.toLowerCase().trim().split(/\s+/).filter(w => w.length >= 4);
  const extraWordProbes = words.length > 1 ? words.slice(0, 2) : [];
  const titleTerms = [...new Set([...probes.exactVariants.filter(hasRu), ...probes.fuzzyProbes, ...extraWordProbes])].slice(0, 3);

  if (!isVideo && titleTerms.length && (typeof isShikiGraphQLBlockedNow !== 'function' || !isShikiGraphQLBlockedNow()) && typeof shikiGraphQL === 'function') {
    const wantAnime = g === 'Все' || g === 'Аниме';
    const wantManga = g === 'Все' || g === 'Манга' || g === 'Ранобэ';
    const ageVal = $('cgAge')?.value || '';
    const censoredFlag = ageVal === 'only' ? false : (ageVal === 'no');
    const aFields = 'id malId name russian english japanese synonyms franchise kind status score airedOn{year month day} releasedOn{year month day} isCensored genres{id name russian} description poster{originalUrl mainUrl} episodes episodesAired duration origin rating studios{name} videos{url kind}';
    const mFields = 'id malId name russian english japanese synonyms franchise kind status score airedOn{year month day} releasedOn{year month day} isCensored genres{id name russian} description poster{originalUrl mainUrl} chapters volumes publishers{name}';
    const queryParts = [];
    const sliceTerms = (wantAnime && wantManga) ? titleTerms.slice(0, 2) : titleTerms;
    sliceTerms.forEach((term, idx) => {
      if (wantAnime) {
        queryParts.push(`a${idx}:animes(search:${JSON.stringify(term)},limit:6,order:popularity,censored:${censoredFlag}){${aFields}}`);
      }
      if (wantManga) {
        const kArg = g === 'Ранобэ' ? ',kind:"light_novel,novel"' : '';
        queryParts.push(`m${idx}:mangas(search:${JSON.stringify(term)},limit:6,order:popularity,censored:${censoredFlag}${kArg}){${mFields}}`);
      }
    });
    if (queryParts.length && !(signal && signal.aborted)) {
      try {
        const gData = await shikiGraphQL(`query{${queryParts.join(' ')}}`, {}, signal);
        if (gData && typeof gData === 'object') {
          Object.entries(gData).forEach(([alias, nodes]) => {
            if (!Array.isArray(nodes)) return;
            const isAn = alias.startsWith('a');
            nodes.forEach(d => {
              const card = mapShikimoriGraphQLNode(d, isAn ? 'ANIME' : 'MANGA', g === 'Ранобэ');
              if (card && verifyCatalogItemMatchesFilters(card) && cgPass(card)) pushTitleCand(card);
            });
          });
        }
      } catch (e) {}
    }
  } else if (isVideo && titleTerms.length && !(signal && signal.aborted)) {
    const k = getActiveTmdbKey();
    const vk = g === 'Фильм' ? 'movie' : g === 'Сериал' ? 'tv' : ($('cgVideoKind')?.value || 'all');
    const endpoints = vk === 'tv' ? ['tv'] : vk === 'movie' ? ['movie'] : ['movie', 'tv'];
    await Promise.all(endpoints.map(async ep => {
      try {
        const j = await fetchTmdbJson(`https://api.themoviedb.org/3/search/${ep}?api_key=${encodeURIComponent(k)}&language=ru-RU&query=${encodeURIComponent(titleTerms[0])}`, 3500, false, signal);
        (j?.results || []).slice(0, 6).forEach(x => {
          const card = mapTmdbSingle(x, ep);
          if (card && verifyCatalogItemMatchesFilters(card) && cgPass(card)) pushTitleCand(card);
        });
      } catch (e) {}
    }));
  }

  const scored = [];
  for (const r of candidateMap.values()) {
    const res = KirokuEngine.scoreFuzzyQueryMatch(cleanQ, [r.title, r.en, r.titleEn, r.romaji, r.orig].filter(Boolean));
    if (res.score >= 0.72) {
      scored.push({ item: r, score: res.score });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 12).map(s => s.item);
}

function renderCatalogCharacterMatches(chars) {
  const bar = $('cgCharacterMatchesBar');
  if (!bar) return;
  if (!Array.isArray(chars) || !chars.length) {
    bar.style.display = 'none';
    bar.replaceChildren();
    return;
  }
  bar.replaceChildren();
  const hdr = el('div', 'cg-chars-hdr');
  hdr.append(
    el('span', 'cg-chars-title', `👤 Персонажи (${chars.length})`),
    el('span', 'cg-chars-hint', 'Нажми на карточку, чтобы открыть биографию и тайтл')
  );
  const grid = el('div', 'cg-chars-grid');

  const getFavKey = typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.getFavCharacterKey === 'function'
    ? KirokuEngine.getFavCharacterKey
    : x => String(x?.enName || x?.name || '').trim().toLowerCase();
  const favKeySet = new Set((Array.isArray(prof?.favChars) ? prof.favChars : []).map(getFavKey).filter(Boolean));

  chars.forEach(ch => {
    const card = el('button', 'cg-char-card');
    card.type = 'button';
    card.title = `Открыть карточку персонажа: ${ch.name || ch.enName}`;

    const art = el('div', 'cg-char-art');
    const img = el('img');
    img.loading = 'lazy';
    img.alt = ch.name || ch.enName || 'Персонаж';
    applyPosterImg(img, ch.img, null);
    art.append(img);

    const info = el('div', 'cg-char-info');
    const cKey = getFavKey(ch);
    if (cKey && favKeySet.has(cKey)) {
      info.append(el('span', 'cg-char-badge is-fav', '❤ В любимых'));
    } else if (ch.matchedViaFuzzy) {
      info.append(el('span', 'cg-char-badge is-fuzzy', '≈ Похоже'));
    }
    info.append(el('div', 'cg-char-name', ch.name || ch.enName || 'Персонаж'));
    if (ch.enName && ch.enName !== ch.name) {
      info.append(el('div', 'cg-char-en', ch.enName));
    }
    const srcText = ch.sourceTitle
      ? `${(ch.sourceCat === 'Манга' || ch.sourceCat === 'Ранобэ') ? '📖' : '🎬'} ${ch.sourceTitle}`
      : 'Открыть карточку героя';
    info.append(el('div', 'cg-char-src', srcText));

    card.append(art, info);
    card.onclick = () => {
      if (typeof openCharacterPopup === 'function') openCharacterPopup(ch);
    };
    grid.append(card);
  });

  bar.append(hdr, grid);
  bar.style.display = 'flex';
}

function renderCatalogDidYouMean(suggestions) {
  const bar = $('cgDidYouMeanBar');
  if (!bar) return;
  if (!Array.isArray(suggestions) || !suggestions.length) {
    bar.style.display = 'none';
    bar.replaceChildren();
    return;
  }
  bar.replaceChildren();
  bar.append(el('span', 'cg-dym-lbl', '🔎 Возможно, вы имели в виду:'));
  suggestions.forEach(sug => {
    const chip = el('button', 'cg-dym-chip');
    chip.type = 'button';
    chip.title = `Искать «${sug.query}»`;
    chip.append(
      el('span', 'cg-dym-main', sug.label),
      sug.sub ? el('span', 'cg-dym-sub', `· ${sug.sub}`) : document.createTextNode('')
    );
    chip.onclick = () => {
      if ($('cgSearch')) $('cgSearch').value = sug.query;
      if ($('cgClear')) $('cgClear').style.display = 'grid';
      cgGo();
    };
    bar.append(chip);
  });
  bar.style.display = 'flex';
}

async function cgFetch(page, per, q, mode, optsOverride = null, signal = null, onResults = null) {
  const reported = new WeakSet();
  const report = rows => {
    if (q && onResults && !signal?.aborted && rows.length && !reported.has(rows)) {
      reported.add(rows);
      onResults(rows);
    }
    return rows;
  };
  const gather = tasks => Promise.all(tasks.map(task => task.then(report)));
  const g = cg.g;
  const effPage = (!q && page === 1 && cg.feedSeedPage > 1) ? cg.feedSeedPage : ((page > 1 && cg.feedSeedPage > 1) ? page + cg.feedSeedPage - 1 : page);
  const directId = (q && !optsOverride && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.parseDirectIdQuery === 'function')
    ? KirokuEngine.parseDirectIdQuery(q)
    : null;
  if (directId) {
    if (page > 1) return [];
    const matches = await fetchCatalogByDirectId(directId, g, signal);
    return matches.filter(verifyCatalogItemMatchesFilters);
  }

  const cachedHits = (q && page === 1 && !optsOverride) ? getCachedCatalogMatchesForRuQuery(q, g) : [];
  const { incG, excG, incT, excT, incVid, excVid } = getActiveCatalogTagLists();
  const len = $('cgLen')?.value || '';
  const yrBounds = (typeof KirokuEngine !== 'undefined' && KirokuEngine.buildFuzzyDateBounds)
    ? KirokuEngine.buildFuzzyDateBounds($('cgYear')?.value, $('cgYear2')?.value)
    : { yrFrom: parseInt($('cgYear')?.value) || 0, yrTo: parseInt($('cgYear2')?.value) || 0, sg: undefined, sl: undefined };
  const yrFrom = yrBounds.yrFrom;
  const yrTo = yrBounds.yrTo;
  const age = (optsOverride && 'age' in optsOverride) ? optsOverride.age : ($('cgAge')?.value || '');
  const subKind = g === 'Аниме'
    ? ($('cgAnimeKind')?.value || '')
    : g === 'Манга'
      ? ($('cgKind')?.value || '')
      : (g === 'Кино и сериалы' ? ($('cgVideoKind')?.value || 'all') : '');

  const cacheKey = (!optsOverride && _cgPageCache && window.KirokuEngine)
    ? window.KirokuEngine.buildCatalogCacheKey({
        g, sub: subKind, page: effPage, q, mode: mode || 'actual', age, len, yrFrom, yrTo,
        ongOnly: cg.ongOnly, finOnly: cg.finOnly, country: $('cgCountry')?.value || '', min: cg.min,
        tags: [...cgTagState.entries()].filter(([, st]) => st !== 0).map(([k, st]) => `${k}:${st}`)
      })
    : '';
  if (cacheKey && _cgPageCache) {
    const hit = _cgPageCache.get(cacheKey);
    if (hit && hit.length) return hit.map(x => ({ ...x }));
  }

  report(cachedHits);
  const saveCache = list => {
    if (!signal?.aborted && cacheKey && _cgPageCache && Array.isArray(list) && list.length &&
        !list.some(r => r.src === 'TVMaze' || r.src === 'iTunes') && !(signal && videoFallbackState.has(signal))) {
      _cgPageCache.set(cacheKey, list.map(x => ({ ...x })));
    }
    return list;
  };

  const resolvedAdFlag = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveAdultFilterFlag === 'function')
    ? KirokuEngine.resolveAdultFilterFlag(age)
    : (age === 'only' ? true : age === 'no' ? false : undefined);

  if (g === 'Все') {
    const allStatus = cg.ongOnly ? 'RELEASING' : (cg.finOnly ? 'FINISHED' : undefined);
    const hasYrs = Boolean(yrFrom || yrTo);
    const allSort = q ? 'SEARCH_MATCH' : (hasYrs ? 'POPULARITY_DESC' : 'TRENDING_DESC');
    const allBase = {
      signal, page: effPage, per: 10, sort: [allSort], status: allStatus, ad: resolvedAdFlag,
      yrFrom: yrFrom || undefined, yrTo: yrTo || undefined, sg: yrBounds.sg, sl: yrBounds.sl
    };
    const movieTask = cgFetchSingleVideo('movie', effPage, q, mode, signal, page).catch(() => []).then(report);
    const tvTask = cgFetchSingleVideo('tv', effPage, q, mode, signal, page).catch(() => []).then(report);
    const directShiki = type => q && (typeof isShikiGraphQLBlockedNow !== 'function' || !isShikiGraphQLBlockedNow())
      ? _shikiDirectOnly(q, type, allBase, signal).catch(() => []).then(report) : null;
    const shikiTasks = { ANIME: directShiki('ANIME'), MANGA: directShiki('MANGA') };
    const [ruPlanAnime, ruPlanManga] = (q && hasRu(q))
      ? await Promise.all([
          resolveRuSearchPlan(q, 'ANIME', allBase, signal).catch(() => null),
          resolveRuSearchPlan(q, 'MANGA', allBase, signal).catch(() => null)
        ])
      : [null, null];
    const fetchAllCategoryMedia = async (mType, ruPlan) => {
      if (q) {
        const qTasks = [];
        if (!isAniListBlockedNow()) {
          qTasks.push(_anilistDirectOnly(q, mType, { ...allBase, _ruPlan: ruPlan }, signal).catch(() => []));
        }
        if (shikiTasks[mType]) qTasks.push(shikiTasks[mType]);
        if (mType === 'MANGA') {
          qTasks.push(_mangadexCatalogRaw(ruPlan?.bestEnQuery || q, allBase).catch(() => []));
        }
        let mergedQ = interleaveAndDedupCatalogLists(await gather(qTasks)).filter(verifyCatalogItemMatchesFilters);
        if (mergedQ.length < 4 && !(signal && signal.aborted)) {
          const enQ = (hasRu(q) ? ruPlan?.bestEnQuery : q) || '';
          const fbQ = await gather([
            enQ ? _jikanCatalogRaw(enQ, mType, allBase).catch(() => []) : Promise.resolve([]),
            enQ ? _kitsuCatalogRaw(enQ, mType, allBase, signal).catch(() => []) : Promise.resolve([])
          ]);
          mergedQ = interleaveAndDedupCatalogLists([mergedQ, ...fbQ]).filter(verifyCatalogItemMatchesFilters);
        }
        return mergedQ;
      }

      const allSources = [];
      if (!isAniListBlockedNow()) {
        allSources.push({
          name: 'AniList',
          timeoutMs: 2800,
          run: sig => _anilistDirectOnly(null, mType, allBase, sig)
        });
      }
      if (typeof isShikiGraphQLBlockedNow !== 'function' || !isShikiGraphQLBlockedNow()) {
        allSources.push({
          name: 'Shikimori',
          timeoutMs: 3000,
          run: sig => _shikiDirectOnly('', mType, allBase, sig)
        });
      }
      if (mType === 'MANGA') {
        allSources.push({
          name: 'MangaDex',
          timeoutMs: 2800,
          run: sig => _mangadexCatalogRaw('', { ...allBase, signal: sig })
        });
      }
      allSources.push({
        name: 'Jikan',
        timeoutMs: 2800,
        run: sig => _jikanCatalogRaw('', mType, { ...allBase, signal: sig })
      });
      allSources.push({
        name: 'Kitsu',
        timeoutMs: 2800,
        run: sig => _kitsuCatalogRaw('', mType, allBase, sig)
      });

      if (typeof window !== 'undefined' && window.KirokuEngine && window.KirokuEngine.runPrimaryFirstWaterfall) {
        const wf = await window.KirokuEngine.runPrimaryFirstWaterfall(allSources, {
          minEnough: 6,
          filterFn: verifyCatalogItemMatchesFilters,
          dedupFn: interleaveAndDedupCatalogLists,
          signal,
          hedgeDelayMs: 550,
          parallelFallbacks: true
        });
        return Array.isArray(wf?.items) ? wf.items : [];
      }
      for (const s of allSources) {
        if (signal && signal.aborted) break;
        try {
          const part = (await s.run(signal)).filter(verifyCatalogItemMatchesFilters);
          if (part.length) return part;
        } catch (e) {}
      }
      return [];
    };

    const [aRes, mRes, fRes, sRes] = await Promise.all([
      fetchAllCategoryMedia('ANIME', ruPlanAnime).catch(() => []),
      fetchAllCategoryMedia('MANGA', ruPlanManga).catch(() => []),
      movieTask, tvTask
    ]);
    let allMerged = interleaveAndDedupCatalogLists([cachedHits, aRes, mRes, fRes, sRes]).filter(verifyCatalogItemMatchesFilters);
    if (q && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.rankCatalogSearchResults === 'function') {
      const combinedPlan = {
        malIds: [...(ruPlanAnime?.malIds || []), ...(ruPlanManga?.malIds || [])],
        enQueries: [...(ruPlanAnime?.enQueries || []), ...(ruPlanManga?.enQueries || [])],
        translatedEn: ruPlanManga?.translatedEn || ruPlanAnime?.translatedEn || '',
        hasStrongRuMatch: Boolean(ruPlanAnime?.hasStrongRuMatch || ruPlanManga?.hasStrongRuMatch)
      };
      allMerged = KirokuEngine.rankCatalogSearchResults(allMerged, q, combinedPlan);
    }
    return saveCache(allMerged);
  }

  if (g === 'Кино и сериалы' || g === 'Фильм' || g === 'Сериал') {
    const vk = g === 'Фильм' ? 'movie' : g === 'Сериал' ? 'tv' : ($('cgVideoKind')?.value || 'all');
    if (vk === 'movie' || vk === 'tv') {
      return saveCache((await cgFetchSingleVideo(vk, effPage, q, mode, signal, page)).filter(verifyCatalogItemMatchesFilters));
    }
    const [r1, r2] = await gather([
      cgFetchSingleVideo('movie', effPage, q, mode, signal, page).catch(() => []),
      cgFetchSingleVideo('tv', effPage, q, mode, signal, page).catch(() => [])
    ]);
    return saveCache(interleaveAndDedupCatalogLists([r1, r2]).filter(verifyCatalogItemMatchesFilters));
  }

  const iso = d => d.toISOString().slice(0, 10), today = iso(new Date()), ago = n => iso(new Date(Date.now() - n * 864e5)), num8 = t => Number(t.replace(/-/g, ''));
  const SO = {actual: 'TRENDING_DESC', top: 'SCORE_DESC', trend: 'TRENDING_DESC', date: 'START_DATE_DESC', votes: 'FAVOURITES_DESC', hidden: 'SCORE_DESC', classic: 'SCORE_DESC', rare: 'SCORE_DESC'};
  const baseOpts = {signal, page: effPage, per: Math.max(per || 24, 24), ad: resolvedAdFlag};
  if (cg.ongOnly) baseOpts.status = 'RELEASING';
  else if (cg.finOnly) baseOpts.status = 'FINISHED';
  if (incG.length) baseOpts.genre = incG;
  if (excG.length) baseOpts.genreNot = excG;
  if (incT.length) baseOpts.tag = incT;
  if (excT.length) baseOpts.tagNot = excT;

  const hasExplicitYears = Boolean(yrFrom || yrTo);
  if (yrFrom) { baseOpts.yrFrom = yrFrom; baseOpts.sg = yrBounds.sg; }
  if (yrTo) { baseOpts.yrTo = yrTo; baseOpts.sl = yrBounds.sl; }
  if (g === 'Аниме') {
    const ak = $('cgAnimeKind')?.value || '';
    if (ak === 'MOVIE') baseOpts.format = 'MOVIE';
    else if (ak === 'TV') baseOpts.fn = 'MOVIE';
    if (len === 's') baseOpts.el = 14; else if (len === 'm') baseOpts.el = 27; else if (len === 'l') baseOpts.eg = 49;
  }
  if (g === 'Манга') { if (len === 's') baseOpts.cl = 31; else if (len === 'm') baseOpts.cl = 101; else if (len === 'l') baseOpts.cg = 199; }
  if (g === 'Ранобэ') baseOpts.format = 'NOVEL';
  if (g === 'Манга') {
    baseOpts.fn = 'NOVEL';
    const mk = $('cgKind')?.value || '';
    if (mk === 'COMIC') {
      return saveCache(await fetchCatalogComics(effPage, q, mode, signal));
    }
    if (mk === 'DOUJIN') baseOpts.doujin = true;
    else if (mk === 'JP' || mk === 'KR' || mk === 'CN') baseOpts.country = mk;
  }

  const mType = g === 'Аниме' ? 'ANIME' : 'MANGA';
  const hasTagOrGenreFilter = Boolean(incG.length || excG.length || incT.length || excT.length);
  const effectiveSort = q
    ? 'SEARCH_MATCH'
    : ((mode === 'actual' || !mode) && (hasTagOrGenreFilter || hasExplicitYears) ? 'POPULARITY_DESC' : (SO[mode] || 'POPULARITY_DESC'));
  const o = { ...baseOpts, sort: [effectiveSort] };
  if (!q) {
    if (mode === 'top' && age !== 'only') o.pg = 3000;
    if (mode === 'new' && !cg.finOnly) o.status = 'RELEASING';
    if (mode === 'soon' && !cg.finOnly && !cg.ongOnly) o.status = 'NOT_YET_RELEASED';
    if (!hasExplicitYears) {
      if (mode === 'date') o.sl = num8(today);
      if (mode === 'month') { o.sg = num8(ago(30)); o.sl = num8(today); }
      if (mode === 'classic') { o.sl = 20000101; o.pg = 5000; }
    }
    if (mode === 'hidden') { o.ag = 75; o.pl = 60000; }
    if (mode === 'rare') { o.ag = 65; o.pl = 15000; }
  }
  if (cg.finOnly) o.status = 'FINISHED';
  else if (cg.ongOnly) o.status = 'RELEASING';

  // Выделенный режим «Додзинси»: AniList почти не индексирует додзинси, поэтому напрямую опрашиваем Shikimori + MangaDex + Jikan/MAL
  if (o.doujin && !optsOverride) {
    const doujinTasks = [];
    if (typeof isShikiGraphQLBlockedNow !== 'function' || !isShikiGraphQLBlockedNow()) {
      doujinTasks.push(_shikiDirectOnly(q || '', 'MANGA', o, signal).catch(() => []).then(report));
    }
    const doujinRuPlan = (q && hasRu(q)) ? await resolveRuSearchPlan(q, 'MANGA', o, signal).catch(() => null) : null;
    const doujinEnQ = (q && hasRu(q)) ? (doujinRuPlan?.bestEnQuery || '') : (q || '');
    doujinTasks.push(_mangadexCatalogRaw(doujinEnQ || q || '', { ...o, per: Math.min(20, o.per || 20) }).catch(() => []));
    const baseDoujin = await gather(doujinTasks);
    let mergedDoujin = interleaveAndDedupCatalogLists([cachedHits, ...baseDoujin]).filter(verifyCatalogItemMatchesFilters);
    if (mergedDoujin.length < 10 && !(signal && signal.aborted) && (!q || doujinEnQ)) {
      const jikanDoujin = await _jikanCatalogRaw(doujinEnQ, 'MANGA', { ...o, per: Math.min(20, o.per || 20) }).catch(() => []);
      mergedDoujin = interleaveAndDedupCatalogLists([mergedDoujin, jikanDoujin]).filter(verifyCatalogItemMatchesFilters);
    }
    if (q && typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.rankCatalogSearchResults === 'function') {
      mergedDoujin = KirokuEngine.rankCatalogSearchResults(mergedDoujin, q, doujinRuPlan);
    }
    return saveCache(mergedDoujin);
  }

  // При явном текстовом поиске (q) на 1-й странице опрашиваем AniList + Shikimori (+ MangaDex для манги) параллельно,
  // а для кириллицы предварительно строим план (RUC + Shikimori + Wikidata/Translate), чтобы находить мангу и на русском, и на английском.
  if (q && page === 1 && !optsOverride) {
    const shikiTask = (typeof isShikiGraphQLBlockedNow !== 'function' || !isShikiGraphQLBlockedNow())
      ? _shikiDirectOnly(q, mType, o, signal).catch(() => []).then(report) : null;
    const ruPlan = hasRu(q) ? await resolveRuSearchPlan(q, mType, o, signal).catch(() => null) : null;
    if (signal && signal.aborted) return [];
    const resolvedEnQ = hasRu(q) ? (ruPlan?.bestEnQuery || '') : q;
    const searchTasks = [];
    if (!isAniListBlockedNow()) {
      searchTasks.push(_anilistDirectOnly(q, mType, { ...o, _ruPlan: ruPlan }, signal).catch(() => []));
    }
    if (shikiTask) {
      searchTasks.push(shikiTask);
      // Если пользователь ввёл русское название, которого нет в Shikimori под этой формулировкой (напр. «Сделано в Бездне» вместо «Созданный в Бездне»),
      // дополнительный поиск по переведённому EN названию подтянет его и с Shikimori!
      if (hasRu(q) && ruPlan && !ruPlan.hasStrongRuMatch && ruPlan.translatedEn && !hasRu(ruPlan.translatedEn)) {
        searchTasks.push(_shikiDirectOnly(ruPlan.translatedEn, mType, { ...o, per: 12 }, signal).catch(() => []));
      }
    }
    if (mType === 'MANGA') {
      searchTasks.push(_mangadexCatalogRaw(resolvedEnQ || q, { ...o, per: Math.min(18, o.per || 18) }).catch(() => []));
    }
    const baseLists = await gather(searchTasks);
    let mergedSearch = interleaveAndDedupCatalogLists([cachedHits, ...baseLists]).filter(verifyCatalogItemMatchesFilters);
    if (mergedSearch.length < 8 && !(signal && signal.aborted) && resolvedEnQ) {
      const fbSearchLists = await gather([
        _jikanCatalogRaw(resolvedEnQ, mType, { ...o, per: Math.min(16, o.per || 16) }).catch(() => []),
        _kitsuCatalogRaw(resolvedEnQ, mType, { ...o, per: Math.min(16, o.per || 16) }, signal).catch(() => [])
      ]);
      mergedSearch = interleaveAndDedupCatalogLists([mergedSearch, ...fbSearchLists]).filter(verifyCatalogItemMatchesFilters);
    }
    if (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.rankCatalogSearchResults === 'function') {
      mergedSearch = KirokuEngine.rankCatalogSearchResults(mergedSearch, q, ruPlan);
    }
    return saveCache(mergedSearch);
  }

  // Primary-First водопад: сначала один быстрый живой источник (AniList или Shikimori),
  // а дополнительные интеграции подключаются ТОЛЬКО если первый источник недоступен или вернул < 12 подходящих тайтлов.
  const sources = [];
  if (!isAniListBlockedNow() && !o.doujin) {
    sources.push({
      name: 'AniList',
      timeoutMs: 3000,
      run: sig => _anilistDirectOnly(q || null, mType, o, sig)
    });
  }
  if (typeof isShikiGraphQLBlockedNow !== 'function' || !isShikiGraphQLBlockedNow()) {
    sources.push({
      name: 'Shikimori',
      timeoutMs: 3200,
      run: sig => _shikiDirectOnly(q || '', mType, o, sig)
    });
  }
  if (!optsOverride?.primaryOnly) {
    if (mType === 'MANGA') {
      sources.push({
        name: 'MangaDex',
        timeoutMs: 2800,
        run: sig => _mangadexCatalogRaw(q || '', { ...o, signal: sig, per: Math.min(20, o.per || 20) })
      });
    }
    sources.push({
      name: 'Jikan',
      timeoutMs: 2800,
      run: sig => _jikanCatalogRaw(q || '', mType, { ...o, signal: sig, per: Math.min(20, o.per || 20) })
    });
    sources.push({
      name: 'Kitsu',
      timeoutMs: 2800,
      run: sig => _kitsuCatalogRaw(q || '', mType, { ...o, per: Math.min(20, o.per || 20) }, sig)
    });
  } else if (sources.length > 1) {
    sources.length = 1;
  }

  let merged = [];
  if (typeof window !== 'undefined' && window.KirokuEngine && window.KirokuEngine.runPrimaryFirstWaterfall) {
    const wf = await window.KirokuEngine.runPrimaryFirstWaterfall(sources, {
      minEnough: optsOverride?.primaryOnly ? 1 : 12,
      filterFn: optsOverride ? null : verifyCatalogItemMatchesFilters,
      dedupFn: interleaveAndDedupCatalogLists,
      signal,
      timeoutMs: 3200,
      hedgeDelayMs: optsOverride?.primaryOnly ? 0 : 600,
      parallelFallbacks: !optsOverride?.primaryOnly
    });
    const wfItems = Array.isArray(wf?.items) ? wf.items : [];
    merged = cachedHits.length ? interleaveAndDedupCatalogLists([cachedHits, wfItems]) : wfItems;
  } else {
    for (const s of sources) {
      if (signal && signal.aborted) break;
      try {
        const part = await s.run(signal);
        const filtered = optsOverride ? (part || []) : (part || []).filter(verifyCatalogItemMatchesFilters);
        merged = interleaveAndDedupCatalogLists([merged, filtered]);
        if (merged.length >= 12) break;
      } catch (e) {}
    }
    if (cachedHits.length) merged = interleaveAndDedupCatalogLists([cachedHits, merged]);
  }
  return saveCache(merged);
}

const adding = new Set();
const QUICK_STATUS_OPTIONS = [
  ['В планах', 'В планах', '#5b6b8c', '📋'],
  ['Смотрю/Читаю', 'Смотрю / Читаю', '#2f8fe8', '▶'],
  ['Просмотрено/Прочитано', 'Просмотрено / Прочитано', '#1db57a', '●'],
  ['Отложено', 'Отложено', '#f59e0b', '⏸'],
  ['Брошено', 'Брошено', '#c2543e', '✕'],
  ['Любимое', 'В любимое', '#e0457b', '❤']
];
const SHORT_ST_ICON = {
  'В планах': '📋',
  'Смотрю/Читаю': '▶',
  'Просмотрено/Прочитано': '●',
  'Отложено': '⏸',
  'Пересматриваю': '🔁',
  'Брошено': '✕',
  'Любимое': '❤'
};

// Быстрый и строгий индекс по внешним ID и основным названиям (без коротких alt-синонимов, чтобы чужие тайтлы не помечались как добавленные)
function buildCollectionLookupIndex(pool = items) {
  const byId = new Map();
  for (const it of pool) if (it?.id != null) byId.set(String(it.id), it);
  return { pool, byId, duplicates: createFastDuplicateIndex(pool),
    hasLinks:pool.some(it => it.confirmedLinks?.length) };
}

function findInCollectionWithIndex(r, idx, onAmbiguous = null) {
  if (!r || !idx || r._candidatePreview) return null;
  const local = r.id != null && idx.byId.get(String(r.id));
  // Пока вкладка была без сети, владелец мог вернуть эту запись в ручные
  // на другом устройстве. Идентификаторы прежней привязки уже не актуальны.
  const addedAt = r.kind === 'title' ? r.addedAt : r.collectionAddedAt;
  if (local?.manualOnly && KirokuEngine.isManualTitleItem(local) && Number(addedAt) > 0 &&
      Number(local.addedAt) === Number(addedAt) && local.category === r.category) return local;
  // Сохранённая страница ручного тайтла открывает только его собственную
  // запись. Искать по заголовку или устаревшим номерам здесь нельзя.
  if (KirokuEngine.hasManualOrigin(r)) return KirokuEngine.hasManualOrigin(local) ? local : null;
  if (local && !KirokuEngine.isManualTitleItem(local) && (local === r || (r._docId && r._docId === local._docId) ||
      (!r._docId && r.kind === 'title' && !KirokuEngine.catalogIdentityConflict(local, r)))) return local;
  const matches = idx.duplicates.findAll(r).filter(it => !KirokuEngine.isManualTitleItem(it));
  if (matches.length > 1 && onAmbiguous) onAmbiguous(matches);
  return matches.length === 1 ? matches[0] : null;
}

function chooseVideoLink(card, candidates) {
  const label = it => [it.title, it.year, it.format || it.category, KirokuEngine.cardSourceLabel(it)].join(' · ');
  const select = el('select');
  select.id = 'videoLinkChoice';
  select.add(new Option('Выбери действие', ''));
  select.add(new Option('Добавить отдельно', 'separate'));
  candidates.forEach((it,i) => select.add(new Option((i+1) + '. Связать с «' + it.title + '» · ' + KirokuEngine.cardSourceLabel(it), String(i))));
  return dlgOpen(() => {
    $('dlgTitle').textContent = 'Возможный дубль';
    $('dlgText').textContent = 'Добавляется «' + label(card) + '». Свяжи только если это одно произведение. Связь можно отменить на странице тайтла.';
    $('dlgBody').replaceChildren(...candidates.map((it,i) =>
      el('div', 'meta', (i+1) + '. ' + label(it) + ' · ' + getStatusLabelForCategory(it.status,it.category))), select);
    $('dlgOk').disabled = true;
    select.onchange = () => { $('dlgOk').disabled = !select.value; };
  }, 'Подтвердить', false, () => select.value === 'separate' ? 'separate' : candidates[Number(select.value)]);
}

async function quickAdd(r, targetStatus = 'В планах', onUndo = null) {
  if (!r || !loaded || !user) return;
  const session = _cloudSessionToken;
  if (KirokuEngine.isAnimeRecord(r) && (r.idMal || r.malId || r.mal_id || r.shiki_id || r.anilistId)) {
    r = { ...r, mal: Number(r.mal || r.idMal || r.malId || r.mal_id) || 0,
      aniId: Number(r.aniId || r.anilistId) || 0, shikiId: Number(r.shikiId || r.shiki_id) || 0 };
  }
  const isFavPick = (targetStatus === 'Любимое' || targetStatus === '❤ Любимое');
  const resolvedSt = ['Просмотрено', 'Прочитано'].includes(targetStatus) ? 'Просмотрено/Прочитано'
    : ['Смотрю', 'Читаю'].includes(targetStatus) ? 'Смотрю/Читаю'
    : STATS.includes(targetStatus) ? targetStatus : 'В планах';

  // Несколько подходящих записей не означают, что тайтла нет в коллекции.
  let ambiguous = false;
  const checkMatches = matches => {
    if (!matches.some(it => KirokuEngine.isAnimeRecord(it) || KirokuEngine.isBackupVideo(it) || it.confirmedLinks?.length)) return;
    ambiguous = true;
    toast('В коллекции несколько совпадений. Проверь их перед изменением статуса.', false,
      { label: 'Найти повторы', fn: () => findAndMergeDuplicatesModal() });
  };
  const existing = findInCollectionWithIndex(r, getCatalogLookupIndex(true), checkMatches);
  if (ambiguous) return;
  if (!existing && KirokuEngine.hasManualOrigin(r)) return;
  if (existing) {
    const keys = isFavPick ? ['fav'] : ['status', 'watchedEps', 'completedAt', 'lastCompletedAt', 'rewatchCount', 'needsReview'];
    const previous = Object.fromEntries(keys.map(key => [key, existing[key]]));
    if (isFavPick) {
      // При добавлении через другую базу запоминаем только недостающие номера.
      if (existing !== r && !KirokuEngine.hasManualOrigin(existing) && !KirokuEngine.matchesConfirmedLink(existing,r) &&
          (KirokuEngine.isAnimeRecord(existing) || KirokuEngine.isAnimeRecord(r)) &&
          KirokuEngine.isExactCrossSourceDuplicate(existing, r).isDuplicate) {
        for (const key of ['aniId','mal','shikiId','kitsuId','tmdb','imdbId']) {
          if (!existing[key] && r[key]) existing[key] = r[key];
        }
      }
      existing.fav = !existing.fav;
    } else {
      if (existing !== r && r.kind !== 'title' && !KirokuEngine.hasManualOrigin(existing) &&
          !KirokuEngine.matchesConfirmedLink(existing,r)) applyCatalogMatchToItem(existing, r, true);
      KirokuEngine.applyCollectionStatus(existing, resolvedSt);
      existing.needsReview = false;
    }
    const changed = keys.filter(key => previous[key] !== existing[key]);
    const applied = Object.fromEntries(changed.map(key => [key, existing[key]]));
    existing.lastActionAt = Date.now();
    existing.updatedAt = existing.lastActionAt;
    const saving = cloudSave(existing, { flushLocal: true });
    profCloud(true);
    refresh({ itemId: existing.id });
    if (user.isLocal && await saving === false) return;
    if (session !== _cloudSessionToken) return;
    const stLbl = getStatusLabelForCategory(existing.status, existing.category);
    toast(
      isFavPick
        ? (existing.fav ? `«${existing.title}» отмечено как ❤ Любимое (${stLbl})` : `«${existing.title}» убрано из Любимого`)
        : `Статус «${existing.title}» изменён: ${stLbl}`,
      false,
      {
        label: 'Отменить',
        fn: () => {
          if (session !== _cloudSessionToken) return;
          const live = items.find(i => String(i.id) === String(existing.id));
          if (!live || changed.some(key => live[key] !== applied[key])) return toast('Запись уже изменилась. Проверь её в коллекции.', true);
          for (const key of changed) {
            if (previous[key] === undefined) delete live[key];
            else live[key] = previous[key];
          }
          live.updatedAt = live.lastActionAt = Date.now();
          cloudSave(live);
          refresh({ itemId: live.id });
          onUndo?.(live);
        }
      }
    );
    return existing;
  }

  const ak = r.url || r.title + '|' + r.category;
  if (adding.has(ak)) return;
  adding.add(ak);
  try {
    const newItemId = newId();
    const addedNow = Date.now();
    const it = fix({
      id: newItemId, _docId: (user && user.uid ? user.uid + '_' : '') + newItemId,
      addedAt: addedNow,
      updatedAt: addedNow,
      lastActionAt: addedNow,
      kind: 'title',
      isAdult: Boolean(r.isAdult),
      needsReview: false,
      fav: isFavPick,
      completedAt: 0,
      eps: num(r.eps), vols: num(r.vols), dur: num(r.dur), format: r.format || '',
      cardSource: KirokuEngine.cardSourceLabel(r), isManual: false,
      ...(r.videoKey ? {videoKey:r.videoKey} : {}),
      ...(r.seasons ? {seasons:r.seasons} : {}),
      ...(r.seasonNumber ? {seasonNumber:r.seasonNumber} : {}),
      extSrc: r.extSrc || r.src || '', title: r.title, category: r.category,
      subKind: r.category === 'Манга' ? (r.subKind || r.kind || 'Манга') : '',
      status: resolvedSt,
      poster: isValidPosterUrl(r.poster) ? r.poster : '',
      posterFallbacks: Array.isArray(r.posterFallbacks) ? r.posterFallbacks.filter(isValidPosterUrl).slice(0, 6) : undefined,
      year: r.year || '', rating: '', extRating: r.ext || r.extRating || '',
      description: r.desc || '', titleEn: r.en || (r.titleEn || ''), romaji: r.romaji || '', titleOrig: r.orig || (r.titleOrig || ''), alt: r.alt || '',
      tags: r.tags || [], author: r.author || '', studio: r.studio || '', source: r.source || '', ongoing: !!r.ongoing, upcoming: !!r.upcoming,
      trailerId: r.trailerId || '',
      shikiId: Number(r.shikiId) || 0,
      ...(r.kitsuId && KirokuEngine.isAnimeRecord(r) ? { kitsuId: Number(r.kitsuId) } : {}),
      mdId: r.mdId || '',
      franchiseKey: r.franchiseKey || '',
      tmdbCollectionId: r.tmdbCollectionId || '',
      relatedIds: Array.isArray(r.relatedIds) && r.relatedIds.length ? r.relatedIds.slice(0, 24) : undefined,
      tmdbGenreIds: Array.isArray(r.tmdbGenreIds) && r.tmdbGenreIds.length ? r.tmdbGenreIds.slice() : undefined,
      origLang: r.origLang || r.originalLanguage || undefined,
      originCountry: Array.isArray(r.originCountry) && r.originCountry.length ? r.originCountry.slice() : undefined,
      isTmdbAnime: r.isTmdbAnime === true ? true : undefined
    });
    if (r.tmdb) { try { Object.assign(it, await tmdbInfo(r)); } catch (e) {} }
    if (r.tmdb) it.tmdb = r.tmdb;
    if (it.ext) {
      const rating = KirokuEngine.pickBestExtRatingForMergedItem(r, {ext:it.ext,src:'TMDB'});
      it.extRating = rating.extRating;
      it.extSrc = rating.extSrc;
      delete it.ext;
    }
    if (r.imdbId && !it.imdbId) it.imdbId = r.imdbId;
    if (r.isTmdbAnime) it.isTmdbAnime = true;
    if (r.category === 'Аниме' && r.tmdb) it.category = 'Аниме';
    if (['AniList', 'Shikimori', 'Jikan', 'MangaDex'].includes(r.src) || r.aniId || r.mal || r.shikiId || r.mdId) {
      it.aniId = r.aniId || 0; it.mal = r.mal || 0;
      if (['AniList', 'Shikimori', 'Jikan', 'MangaDex'].includes(r.src) && (!r.ruDone || !r.desc)) {
        try {
          await ruFull(r);
          it.title = r.title;
          it.titleEn = r.en || it.titleEn || '';
          if (r.romaji) it.romaji = r.romaji;
          if (r.orig) it.titleOrig = r.orig;
          if (r.alt) it.alt = r.alt;
          it.description = r.desc || it.description || '';
          if (isValidPosterUrl(r.poster) && !isValidPosterUrl(it.poster)) it.poster = r.poster;
          if (Array.isArray(r.posterFallbacks) && r.posterFallbacks.length) {
            it.posterFallbacks = [...new Set([...(it.posterFallbacks || []), ...r.posterFallbacks].filter(isValidPosterUrl))].slice(0, 6);
          }
          if (Array.isArray(r.tags) && r.tags.length && (!it.tags || !it.tags.length)) it.tags = r.tags;
        } catch (e) {}
      }
    }
    if (!loaded || session !== _cloudSessionToken) return;
    KirokuEngine.applyCollectionStatus(it, resolvedSt, { previousStatus: 'В планах', nowMs: addedNow });
    // За время загрузки описания могли появиться новые ID или запись с другого устройства.
    const index = getCatalogLookupIndex(true);
    const lateMatch = findInCollectionWithIndex(it, index, checkMatches) || findInCollectionWithIndex(r, index, checkMatches);
    if (ambiguous) return;
    if (lateMatch) {
      cgMarks();
      if (KirokuEngine.isAnimeRecord(it) || KirokuEngine.isAnimeRecord(lateMatch)) {
        const update = isFavPick ? !lateMatch.fav : resolvedSt !== 'В планах' && lateMatch.status !== resolvedSt;
        if (update) return quickAdd(lateMatch, targetStatus, onUndo);
      }
      return lateMatch;
    }
    const possible = index.duplicates?.possible(it) || [];
    if (possible.length) {
      const choice = await chooseVideoLink(it, possible);
      if (!choice || !loaded || session !== _cloudSessionToken) return;
      const fresh = getCatalogLookupIndex(true).duplicates;
      if (fresh.findAll(it).length || (choice !== 'separate' &&
          (!items.includes(choice) || !KirokuEngine.possibleVideoPair(it,choice)))) {
        return toast('Коллекция изменилась. Проверь карточку ещё раз.', true);
      }
      if (choice !== 'separate') {
        choice.confirmedLinks = [...(choice.confirmedLinks || []), {card:KirokuEngine.linkIdentity(it)}];
        // У повторного добавления нет права сбрасывать существующий прогресс.
        if (isFavPick && !choice.fav) return quickAdd(choice, targetStatus, onUndo);
        if (!isFavPick && resolvedSt !== 'В планах' && choice.status === 'В планах') {
          return quickAdd(choice, targetStatus, onUndo);
        }
        const result = await batchSaveItems([choice]);
        if (session !== _cloudSessionToken) return;
        refresh({itemId:choice.id});
        if (!result.localSaved && !result.synced) toast('Не удалось сохранить связь.', true);
        else toast('Карточки связаны. Статус и прогресс сохранены.');
        return choice;
      }
    }
    it.lastActionAt = Date.now();
    it.updatedAt = it.lastActionAt;
    items.push(it);
    refresh();
    const saving = cloudSave(it, { flushLocal: true });
    profCloud(true);
    if (user.isLocal && await saving === false) return;
    if (session !== _cloudSessionToken) return;
    const addedStLbl = getStatusLabelForCategory(it.status, it.category);
    toast(`Добавлено (${isFavPick ? '❤ Любимое · ' + addedStLbl : addedStLbl}): ${it.title}`, false, {label: 'Отменить', fn: () => {
      if (session !== _cloudSessionToken || !items.includes(it)) return;
      removeItem(it.id);
      onUndo?.(null);
    }});
    return it;
  } finally { adding.delete(ak); }
}

// Меню выбора статуса с цветными точками и перехватом первого клика мимо через #qaMenuBackdrop (Часть 1 п.3 и п.8)
let _qaMenuHideTimer = 0;
let _qaLockCard = null;
function closeQuickAddStatusMenu() {
  $('qaFloatMenu')?.classList.remove('open');
  $('qaMenuBackdrop')?.classList.remove('open');
  if (_qaLockCard) { _qaLockCard.classList.remove('qa-hover-lock'); _qaLockCard = null; }
}

function openQuickAddStatusMenu(anchorBtn, r, onAfterPick = null, fromHover = false) {
  const menu = $('qaFloatMenu'), backdrop = $('qaMenuBackdrop');
  if (!menu || !anchorBtn || !r) return;
  clearTimeout(_qaMenuHideTimer);
  const hostCard = anchorBtn.closest('.card');
  if (_qaLockCard && _qaLockCard !== hostCard) _qaLockCard.classList.remove('qa-hover-lock');
  _qaLockCard = hostCard || null;
  if (_qaLockCard) _qaLockCard.classList.add('qa-hover-lock');

  const idxLookup = getCatalogLookupIndex();
  let existing = findInCollectionWithIndex(r, idxLookup);
  const itemCat = (existing && existing.category) || r.category || r.subKind || r.kind || (cg.g === 'Манга' || cg.g === 'Ранобэ' ? cg.g : '');
  menu.replaceChildren();

  const hdr = el('div', 'qa-menu-hdr');
  hdr.append(el('span', null, existing ? `В коллекции: ${getStatusLabelForCategory(existing.status, itemCat)}` : 'Добавить в список:'));
  menu.append(hdr);

  QUICK_STATUS_OPTIONS.forEach(([stKey, defaultLabel, dotColor, stIcon]) => {
    const stLabel = stKey === 'Любимое'
      ? (existing?.fav ? 'Убрать из любимого' : existing ? 'В любимое' : 'В любимое и в планы')
      : getStatusLabelForCategory(stKey, itemCat);
    const b = el('button'); b.type = 'button';
    const isAct = existing && ((stKey === 'Любимое' && existing.fav) || (stKey !== 'Любимое' && existing.status === stKey));
    if (isAct) b.classList.add('active');
    const leftSpan = el('span');
    leftSpan.style.cssText = 'display:inline-flex;align-items:center';
    const dot = el('span', 'st-dot');
    dot.style.background = dotColor;
    leftSpan.append(dot, document.createTextNode(`${stIcon} ${stLabel}`));
    b.append(leftSpan, el('span', 'meta', isAct ? '●' : ''));
    b.onclick = async e => {
      e.stopPropagation();
      closeQuickAddStatusMenu();
      anchorBtn.disabled = true;
      try {
        const updated = await quickAdd(r, stKey, onAfterPick);
        if (!updated) return;
        cgMarks();
        if (onAfterPick) onAfterPick(updated);
      } finally {
        anchorBtn.disabled = false;
      }
    };
    menu.append(b);
  });

  // Компактный пункт «📁 В подборку…» (раскрывает прокручиваемый список всех подборок без перегрузки постера)
  const calcListsBadgeCount = target => {
    if (!target) return 0;
    const uCnt = typeof getUserListsForItem === 'function' ? getUserListsForItem(target).length : (Array.isArray(target.lists) ? target.lists.length : 0);
    const sysCnt = (typeof isManualItemEditable === 'function' && isManualItemEditable(target)) ? 1 : 0;
    return uCnt + sysCnt;
  };
  const curListsCount = calcListsBadgeCount(existing);
  const folderToggleBtn = el('button');
  folderToggleBtn.type = 'button';
  folderToggleBtn.style.borderTop = '1px solid var(--bd)';
  folderToggleBtn.style.marginTop = '2px';
  folderToggleBtn.append(
    el('span', null, `📁 В подборку${curListsCount ? ` (${curListsCount})` : ''}`),
    el('span', 'meta', '▸')
  );
  const folderSub = el('div', 'qa-folder-sub');
  folderSub.style.display = 'none';

  const rebuildFolderSub = () => {
    folderSub.replaceChildren();
    // 1) Заблокированная системная папка «Добавлено вручную»
    const sysName = typeof getManualFolderName === 'function' ? getManualFolderName() : 'Добавлено вручную';
    const isTargetManual = typeof isManualItemEditable === 'function' && isManualItemEditable(existing || r);
    const sysBtn = el('button', 'qa-folder-item qa-folder-locked' + (isTargetManual ? ' on' : ''));
    sysBtn.type = 'button';
    sysBtn.disabled = true;
    sysBtn.setAttribute('aria-disabled', 'true');
    sysBtn.title = isTargetManual
      ? 'Системная подборка: ручной тайтл находится здесь автоматически (убрать можно только удалив тайтл)'
      : 'Системная подборка: сюда автоматически попадают только тайтлы, добавленные вручную';
    sysBtn.append(
      el('span', null, `${isTargetManual ? '✓ 🔒 ' : '🔒 '}${sysName}`),
      el('span', 'meta', isTargetManual ? 'авто' : 'только ручные')
    );
    folderSub.append(sysBtn);

    const allFolders = typeof getAllUserCollectionNames === 'function'
      ? getAllUserCollectionNames()
      : [...new Set([...(prof.customLists || []), ...items.flatMap(i => i.lists || [])])].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ru'));
    if (!allFolders.length) {
      const emptyHint = el('div', 'meta', 'Личных подборок пока нет');
      emptyHint.style.padding = '4px 8px';
      folderSub.append(emptyHint);
    } else {
      const curUserLists = existing ? (typeof getUserListsForItem === 'function' ? getUserListsForItem(existing) : (existing.lists || [])) : [];
      allFolders.forEach(folderName => {
        const hasF = curUserLists.some(x => x.toLowerCase() === folderName.toLowerCase());
        const fb = el('button', 'qa-folder-item' + (hasF ? ' on' : ''));
        fb.type = 'button';
        fb.append(
          el('span', null, `${hasF ? '✓ ' : '📁 '}${folderName}`),
          el('span', 'meta', hasF ? 'убрать' : '+')
        );
        fb.onclick = async ev => {
          ev.stopPropagation();
          if (typeof isSystemManualFolder === 'function' && isSystemManualFolder(folderName)) return;
          if (!existing) {
            existing = await quickAdd(r, 'В планах');
          }
          if (!existing) return;
          existing.lists = typeof getUserListsForItem === 'function' ? getUserListsForItem(existing) : (existing.lists || []);
          const existsNow = existing.lists.some(x => x.toLowerCase() === folderName.toLowerCase());
          if (existsNow) {
            existing.lists = existing.lists.filter(x => x.toLowerCase() !== folderName.toLowerCase());
            toast(`Убрано из подборки «${folderName}»`);
          } else {
            existing.lists.push(folderName);
            toast(`Добавлено в подборку «${folderName}»`);
          }
          cloudSave(existing);
          refreshLists();
          if (typeof renderMyListsFolderBlock === 'function') renderMyListsFolderBlock();
          refresh({ itemId: existing.id });
          const cnt = calcListsBadgeCount(existing);
          folderToggleBtn.firstChild.textContent = `📁 В подборку${cnt ? ` (${cnt})` : ''}`;
          rebuildFolderSub();
          if (onAfterPick) onAfterPick(existing);
        };
        folderSub.append(fb);
      });
    }
    const newFB = el('button', 'qa-folder-item');
    newFB.type = 'button';
    newFB.style.color = 'var(--ach)';
    newFB.append(el('span', null, '🔍 Все подборки / Новая…'));
    newFB.onclick = async ev => {
      ev.stopPropagation();
      closeQuickAddStatusMenu();
      if (typeof openAddToCollectionModal === 'function') {
        await openAddToCollectionModal(existing || r, updated => {
          if (onAfterPick) onAfterPick(updated);
        });
      }
    };
    folderSub.append(newFB);
  };

  folderToggleBtn.onclick = ev => {
    ev.stopPropagation();
    const isHidden = folderSub.style.display === 'none';
    if (isHidden) rebuildFolderSub();
    folderSub.style.display = isHidden ? 'flex' : 'none';
    folderToggleBtn.lastChild.textContent = isHidden ? '▾' : '▸';
    if (isHidden && window.innerWidth > 600) {
      const mRect = menu.getBoundingClientRect();
      if (mRect.bottom > window.innerHeight - 10) {
        const clampedTop = Math.max(10, window.innerHeight - mRect.height - 10);
        menu.style.top = clampedTop + 'px';
      }
    }
  };
  menu.append(folderToggleBtn, folderSub);

  if (existing) {
    const delB = el('button'); delB.type = 'button'; delB.style.color = '#fda4af';
    delB.append(el('span', null, '🗑 Удалить из коллекции'));
    delB.onclick = async e => {
      e.stopPropagation();
      closeQuickAddStatusMenu();
      if (anchorBtn.closest('#titlePageView')) {
        const session = _cloudSessionToken;
        if (!await uiConfirm('Точно удалить этот тайтл из коллекции?', 'Удалить', true)) return;
        if (session !== _cloudSessionToken || !anchorBtn.isConnected || !items.includes(existing)) return;
      }
      removeItem(existing.id, true);
      if (onAfterPick) onAfterPick(null);
    };
    menu.append(delB);
  }

  menu.classList.add('open');
  if (backdrop) backdrop.classList.toggle('open', !fromHover);
  if (window.innerWidth > 600) {
    const rect = anchorBtn.getBoundingClientRect();
    const menuW = 215;
    const menuH = menu.offsetHeight || 230;
    let left = Math.min(window.innerWidth - menuW - 10, Math.max(10, rect.right - menuW));
    let top = rect.top - menuH - 6;
    if (top < 10) top = Math.min(window.innerHeight - menuH - 10, rect.bottom + 6);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  } else {
    menu.style.left = '';
    menu.style.top = '';
  }
}

{
  const menu = $('qaFloatMenu'), backdrop = $('qaMenuBackdrop');
  if (menu) {
    menu.addEventListener('mouseenter', () => clearTimeout(_qaMenuHideTimer));
    menu.addEventListener('mouseleave', () => {
      if (window.matchMedia('(hover: hover)').matches) {
        _qaMenuHideTimer = setTimeout(() => closeQuickAddStatusMenu(), 220);
      }
    });
  }
  if (backdrop) {
    // Клик по подложке только закрывает меню и НЕ проваливается в карточку под ним (Часть 1 п.8)
    backdrop.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      closeQuickAddStatusMenu();
    });
  }
  window.addEventListener('scroll', () => {
    if (_qaLockCard || $('qaFloatMenu')?.classList.contains('open')) closeQuickAddStatusMenu();
  }, { passive: true });
}

function removeItem(id, undo) {
  const old = items.find(i => String(i.id) === String(id));
  if (!old) return;
  batchDeleteItemsWithUndo([old], 'Удалено: ' + old.title);
}

// Отрисовка меток на карточках каталога с использованием быстрого индекса по ID и названиям
function filterLinkedCatalogCards(cards) {
  const idx = getCatalogLookupIndex();
  if (!idx.hasLinks) return cards;
  const seen = new Set();
  return cards.filter(card => {
    const owner = findInCollectionWithIndex(card,idx);
    if (!owner?.confirmedLinks?.length) return true;
    if (seen.has(owner)) return false;
    seen.add(owner);
    return true;
  });
}

function cgMarks() {
  const idx = getCatalogLookupIndex(true);
  const seen = new Set();
  [...cgGrid.children].forEach(c => {
    if (c._franchiseGroup) {
      const grp = c._franchiseGroup;
      const pc = c.querySelector('.pc');
      const inCol = (grp.items || []).filter(p => Boolean(findInCollectionWithIndex(p, idx))).length;
      let st = pc?.querySelector('.status');
      if (inCol > 0) {
        if (!st && pc) { st = el('span', 'status'); pc.append(st); }
        if (st) {
          st.dataset.s = inCol === grp.count ? 'Просмотрено/Прочитано' : 'Смотрю/Читаю';
          st.textContent = `В колл.: ${inCol}/${grp.count}`;
        }
      } else if (st) {
        st.remove();
      }
      return;
    }
    if (!c._r) return;
    const b = c.querySelector('.qa'), m = findInCollectionWithIndex(c._r, idx), pc = c.querySelector('.pc');
    // Оставляем исходную выдачу в кэше. При отмене связи или смене
    // пользователя снова видны обе независимые карточки.
    if (m?.confirmedLinks?.length && seen.has(m)) {
      c.dataset.linkHidden = '1';
      c.style.display = 'none';
    } else if (c.dataset.linkHidden) {
      delete c.dataset.linkHidden;
      c.style.removeProperty('display');
    }
    if (m?.confirmedLinks?.length) seen.add(m);
    let st = pc.querySelector('.status');
    b.replaceChildren();
    if (m) {
      const colorKey = m.fav ? 'Любимое' : m.status;
      b.dataset.s = colorKey;
      const stLbl = getStatusLabelForCategory(m.status, m.category);
      const ic = el('span', 'qa-ic', m.fav ? '❤' : (SHORT_ST_ICON[m.status] || '●'));
      const lbl = el('span', 'qa-lbl', stLbl);
      b.append(ic, lbl);
      b.title = `В коллекции: ${stLbl}${m.fav ? ' (❤ В любимом)' : ''} — нажми для смены статуса`;
    } else {
      delete b.dataset.s;
      b.append(el('span', 'qa-ic', '＋'));
      b.title = 'Выбрать статус и добавить в коллекцию';
    }
    if (m) {
      if (!st) { st = el('span', 'status'); pc.append(st); }
      st.dataset.s = m.status;
      st.textContent = getStatusLabelForCategory(m.status, m.category) + (m.fav ? ' ❤' : '');
    } else if (st) {
      st.remove();
    }
  });
  if (typeof refreshOpenFranchiseModal === 'function') refreshOpenFranchiseModal();
}

function createCatalogCardSkeleton() {
  const card = el('div', 'card sk-card');
  card.setAttribute('aria-hidden', 'true');
  const poster = el('div', 'sk-poster');
  const info = el('div', 'ci');
  info.append(el('div', 'sk-line w85'), el('div', 'sk-line h-sm w55'));
  card.append(poster, info);
  return card;
}
window.createCatalogCardSkeleton = createCatalogCardSkeleton;

function renderCatalogHeroSkeleton() {
  const wrap = $('cgHeroWrap'), track = $('cgHeroTrack'), titleEl = $('cgHeroTitle');
  if (!wrap || !track) return;
  if (cg.q) {
    wrap.style.display = 'none';
    return;
  }
  wrap.style.display = 'block';
  if (titleEl) {
    titleEl.textContent = `Рекомендуем сегодня · ${cg.g === "Кино и сериалы" ? "Фильмы и сериалы" : cg.g}`;
  }
  track.replaceChildren(...Array.from({ length: 4 }, () => {
    const card = el('div', 'cg-hero-card cg-hero-sk');
    card.setAttribute('aria-hidden', 'true');
    const poster = el('div', 'cg-hero-sk-poster sk-box');
    const info = el('div', 'cg-hero-sk-info');
    info.append(
      el('div', 'sk-line h-sm w40'),
      el('div', 'sk-line h-lg w90'),
      el('div', 'sk-line w65'),
      el('div', 'sk-line h-sm w75')
    );
    card.append(poster, info);
    return card;
  }));
}

// Отрисовка верхнего слайдера «🔥 Рекомендуем сегодня» (Часть 1)
function renderCatalogHeroSlider(itemsList) {
  const wrap = $('cgHeroWrap'), track = $('cgHeroTrack'), titleEl = $('cgHeroTitle');
  if (!wrap || !track) return;
  if (cg.q || !itemsList || !itemsList.length) {
    wrap.style.display = 'none';
    return;
  }
  const picks = filterLinkedCatalogCards(itemsList).slice(0, 10);
  if (!picks.length) { wrap.style.display = 'none'; return; }
  wrap.style.display = 'block';
  if (titleEl) {
    titleEl.textContent = `Рекомендуем сегодня · ${cg.g === "Кино и сериалы" ? "Фильмы и сериалы" : cg.g}`;
  }
  track.replaceChildren();
  track.scrollLeft = 0;
  picks.forEach(r => {
    const card = el('div', 'cg-hero-card');
    card._r = r;
    const bg = el('div', 'cg-hero-card-bg');
    const bgImgUrl = safePosterUrl(r.banner || r.poster);
    if (bgImgUrl && bgImgUrl !== FALL) {
      bg.style.backgroundImage = `url("${bgImgUrl.replace(/["\\()\r\n]/g, '')}")`;
    }
    const pImg = el('img', 'cg-hero-poster');
    pImg.loading = 'lazy';
    applyPosterImg(pImg, r.poster, r);

    const body = el('div', 'cg-hero-info');
    const badges = el('div', 'cg-hero-badges');
    if (r.ongoing) badges.append(el('span', 'ong', 'ОНГОИНГ'));
    else if (r.upcoming) badges.append(el('span', 'anon-badge', 'АНОНС'));
    if (r.ext) badges.append(el('span', 'star', '★ ' + r.ext));

    const fmtStr = displayFormatLabel(r);
    const metaLine = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatMiniCardMetaLine === 'function')
      ? KirokuEngine.formatMiniCardMetaLine(r, fmtStr)
      : [r.year, fmtStr, (r.eps && r.category !== 'Фильм' && String(r.format || '').toUpperCase() !== 'MOVIE') ? (r.eps + (r.category === 'Манга' || r.category === 'Ранобэ' ? ' гл.' : ' эп.')) : ''].filter(Boolean).join(' • ');
    const sub = el('div', 'cg-hero-meta', metaLine);
    const tEl = el('button', 'cg-hero-title', r.title);
    tEl.type = 'button';
    body.append(tEl, sub, badges);
    card.append(bg, pImg, body);
    card.onclick = () => openFullTitlePage(r);
    track.append(card);
  });
}

function moveCatalogSlide(track, direction) {
  if (!track?.clientWidth || !track.children.length) return;
  const end = track.scrollWidth - track.clientWidth;
  if (end <= 0 || track.children.length < 2) return;
  // Координаты карточек учитывают зазоры и округление дробной ширины.
  const start = track.children[0].offsetLeft;
  const stops = Array.from(track.children, card => Math.min(end, card.offsetLeft - start));
  const x = track.scrollLeft;
  const next = direction > 0
    ? stops.find(left => left > x + 1) ?? 0
    : stops.reverse().find(left => left < x - 1) ?? end;
  track.scrollTo({ left: next, behavior: 'smooth' });
}
$('cgHeroPrevBtn').onclick = () => moveCatalogSlide($('cgHeroTrack'), -1);
$('cgHeroNextBtn').onclick = () => moveCatalogSlide($('cgHeroTrack'), 1);

// Карточка каталога с плашками «ОНГОИНГ» / «АНОНС» и полной строкой метаданных под постером (Часть 1)
function cgCard(r, idx = 0) {
  const card = el('div', 'card'), pc = el('div', 'pc'), img = el('img'), ov = el('div', 'ov'), add = el('button', 'qa');
  const cardPos = cgGrid.children.length;
  const imgStrategy = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.getCardImageLoadingStrategy === 'function')
    ? KirokuEngine.getCardImageLoadingStrategy(cardPos, { isAppend: cardPos >= 24, isMobile: window.innerWidth <= 768 })
    : { loading: 'lazy', decoding: 'async', fetchPriority: 'auto', animateEntrance: cardPos < 12 };
  if (imgStrategy.animateEntrance) card.style.setProperty('--card-i', String(Number.isFinite(idx) ? idx : cardPos));
  else card.classList.add('card-no-anim');
  add.type = 'button';
  card._r = r;
  img.loading = imgStrategy.loading;
  img.decoding = imgStrategy.decoding;
  if ('fetchPriority' in img) img.fetchPriority = imgStrategy.fetchPriority;
  applyPosterImg(img, r.poster, r);
  ov.append(el('p', null, r.desc || 'Описание отсутствует.')); add.title = 'Выбрать статус и добавить';
  add.addEventListener('mouseenter', () => {
    if (window.matchMedia('(hover: hover)').matches) openQuickAddStatusMenu(add, r, null, true);
  });
  add.addEventListener('mouseleave', () => {
    if (window.matchMedia('(hover: hover)').matches) {
      _qaMenuHideTimer = setTimeout(() => closeQuickAddStatusMenu(), 240);
    }
  });
  add.onclick = e => {
    e.stopPropagation();
    openQuickAddStatusMenu(add, r);
  };
  pc.append(img, ov, add);
  const rightBadges = el('div', 'pc-badges-right');
  if (r.ongoing) rightBadges.append(el('div', 'ong', 'ОНГОИНГ'));
  else if (r.upcoming) rightBadges.append(el('div', 'anon-badge', 'АНОНС'));
  if (rightBadges.children.length) pc.append(rightBadges);

  const info = el('div', 'ci'), row = el('div', 'cm');
  const fmtStr = displayFormatLabel(r);
  const metaLine = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.formatMiniCardMetaLine === 'function')
    ? KirokuEngine.formatMiniCardMetaLine(r, fmtStr)
    : [r.year, fmtStr, (r.eps && r.category !== 'Фильм' && String(r.format || '').toUpperCase() !== 'MOVIE') ? (r.eps + (r.category === 'Манга' || r.category === 'Ранобэ' ? ' гл.' : ' эп.')) : ''].filter(Boolean).join(' • ');
  const extScoreEl = Object.assign(el('span', 'star', r.ext ? '★ ' + r.ext : ''), {title: r.src ? 'Рейтинг сообщества: ' + r.src : 'Рейтинг сообщества'});
  if (!r.ext) extScoreEl.style.display = 'none';
  row.append(
    el('span', null, metaLine),
    extScoreEl
  );
  info.append(Object.assign(el('h3', 'title', r.title), {title: r.title}), row, el('div', 'tg', (r.tags || []).slice(0, 3).join(', ')));
  card.append(pc, info); card.tabIndex = 0;
  card.addEventListener('mouseenter', () => { ensureCardRuDescription(card); });
  card.onclick = () => {
    if ($('qaFloatMenu')?.classList.contains('open')) { closeQuickAddStatusMenu(); return; }
    openFullTitlePage(r);
  };
  card.onkeydown = e => {
    if (e.target === card && e.key === 'Enter') card.click();
  };
  card.style.setProperty('--card-i', String(cgGrid.children.length));
  cgGrid.append(card);
  ruCardSession?.watch(card);
}

function cgFranchiseCard(group, idx = 0) {
  const rep = group.representative || group.items[0];
  const card = el('div', 'card is-franchise');
  card._franchiseGroup = group;
  const cardPos = cgGrid.children.length;
  const imgStrategy = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.getCardImageLoadingStrategy === 'function')
    ? KirokuEngine.getCardImageLoadingStrategy(cardPos, { isAppend: cardPos >= 24, isMobile: window.innerWidth <= 768 })
    : { loading: 'lazy', decoding: 'async', fetchPriority: 'auto', animateEntrance: cardPos < 12 };
  if (imgStrategy.animateEntrance) card.style.setProperty('--card-i', String(Number.isFinite(idx) ? idx : cardPos));
  else card.classList.add('card-no-anim');

  const pc = el('div', 'pc');
  const img = el('img');
  img.loading = imgStrategy.loading;
  img.decoding = imgStrategy.decoding;
  if ('fetchPriority' in img) img.fetchPriority = imgStrategy.fetchPriority;
  applyPosterImg(img, group.poster || rep?.poster, rep);

  const ov = el('div', 'ov');
  const previewNames = group.items.slice(0, 4).map(p => p.title).join(' · ') + (group.count > 4 ? ` и ещё ${group.count - 4}` : '');
  ov.append(el('p', null, previewNames || rep?.desc || 'Нажмите, чтобы открыть все части франшизы.'));

  const partsLbl = `${group.count} ${pluralRu(group.count, 'часть', 'части', 'частей')}`;
  const frIcon = group.mediaFamily === 'read' ? '📖' : '🎬';
  const badge = el('div', 'fr-count-badge', `${frIcon} ${partsLbl}`);
  badge.title = `Во франшизе ${partsLbl}`;
  pc.append(img, ov, badge);

  const rightBadges = el('div', 'pc-badges-right');
  if (group.ongoing) rightBadges.append(el('div', 'ong', 'ОНГОИНГ'));
  else if (group.upcoming) rightBadges.append(el('div', 'anon-badge', 'АНОНС'));
  if (rightBadges.children.length) pc.append(rightBadges);

  const info = el('div', 'ci');
  const row = el('div', 'cm');
  const yearSpan = group.yearMin && group.yearMax && group.yearMin !== group.yearMax
    ? `${group.yearMin}–${group.yearMax}`
    : (group.yearMin ? String(group.yearMin) : '');
  const metaLine = [yearSpan, group.category || '', partsLbl].filter(Boolean).join(' • ');
  const extScoreEl = Object.assign(
    el('span', 'star', group.maxExtRating ? '★ ' + group.maxExtRating : ''),
    { title: group.extSrc ? 'Рейтинг сообщества: ' + group.extSrc : 'Рейтинг сообщества' }
  );
  if (!group.maxExtRating) extScoreEl.style.display = 'none';
  row.append(el('span', null, metaLine), extScoreEl);

  info.append(
    Object.assign(el('h3', 'title', group.title), { title: `${group.title} (${partsLbl})` }),
    row,
    el('div', 'tg', (group.tags || []).slice(0, 3).join(', '))
  );
  card.append(pc, info);
  card.tabIndex = 0;
  card.onclick = () => {
    if ($('qaFloatMenu')?.classList.contains('open')) { closeQuickAddStatusMenu(); return; }
    if (typeof openFranchiseModal === 'function') openFranchiseModal(group, 'catalog');
  };
  card.onkeydown = e => {
    if (e.key === 'Enter' && typeof openFranchiseModal === 'function') openFranchiseModal(group, 'catalog');
  };
  card.style.setProperty('--card-i', String(cgGrid.children.length));
  cgGrid.append(card);
}

function rerenderCatalogGridFromSeen() {
  if (!cgGrid || !Array.isArray(cgSeenItems) || !cgSeenItems.length) return;
  const groups = cg.groupFranchises && typeof KirokuEngine?.groupItemsByFranchise === 'function'
    ? KirokuEngine.groupItemsByFranchise(filterLinkedCatalogCards(cgSeenItems)).groups
    : cgSeenItems.map(item => ({ items: [item] }));
  // Сохраняем карточки и уже загруженные постеры при расширении выдачи.
  const focus = document.activeElement;
  const active = cgGrid.contains(focus) && focus.closest('.card');
  const focusedItem = active && (active._r || active._franchiseGroup?.items[0]);
  const old = new Map();
  const stale = new Set(cgGrid.children);
  for (const card of stale) {
    const key = card._r || card._franchiseGroup?.items[0];
    if (key) old.set(key, card);
  }
  const cards = groups.map((group, idx) => {
    const first = group.items[0];
    let card = old.get(first);
    const previous = card?._franchiseGroup;
    const reusable = group.isFranchise
      ? previous && previous.items.length === group.items.length &&
        group.items.every((item, i) => previous.items[i] === item && !changedCatalogCards.has(item))
      : card?._r === first && !changedCatalogCards.has(first);
    if (!reusable) {
      if (group.isFranchise) cgFranchiseCard(group, idx);
      else cgCard(first, idx);
      card = cgGrid.lastElementChild;
    }
    stale.delete(card);
    return card;
  });
  // Сначала убираем поглощённые части, чтобы не перемещать все карточки за ними.
  for (const card of stale) {
    ruCardSession?.forget(card);
    card.remove();
  }
  cards.forEach((card, idx) => {
    const here = cgGrid.children[idx];
    if (card !== here) cgGrid.insertBefore(card, here);
  });
  if (focusedItem && document.activeElement !== focus) {
    const index = groups.findIndex(group => group.items.includes(focusedItem));
    const target = focus.isConnected ? focus : cards[index];
    target?.focus({preventScroll:true});
  }
  cgSeenItems.forEach(item => changedCatalogCards.delete(item));
  cgMarks();
}
window.rerenderCatalogGridFromSeen = rerenderCatalogGridFromSeen;

const cgSeenKeys = new Map();
let cgSeenItems = [];

function collapseSeenAnime() {
  if (window._cgInCreatorView || !cgSeenItems.some(KirokuEngine.isAnimeRecord)) return false;
  const kept = collapseAnimeCards(cgSeenItems);
  if (kept.length === cgSeenItems.length) return false;
  cgSeenItems = kept;
  cgSeenKeys.clear();
  for (const r of kept) registerCatalogDedupKeys(r, getCatalogItemDedupKeys(r), cgSeenKeys);
  return true;
}

function reconcileSeenAnime() {
  if (collapseSeenAnime()) rerenderCatalogGridFromSeen();
  else cgMarks();
}

let _cgBusy = false;
const _shikiFranchiseExpCache = new Map();
let _cgExpandedShikiKeys = new Set();

async function expandCatalogSeenFranchisesIfNeeded(token, signal = null) {
  if (!cg.groupFranchises || !cg.q || token !== cg.t || (signal && signal.aborted)) return;
  if (typeof isShikiGraphQLBlockedNow === 'function' && isShikiGraphQLBlockedNow()) return;
  if (!Array.isArray(cgSeenItems) || !cgSeenItems.length) return;
  if (cg.g === 'Кино и сериалы' || cg.g === 'Фильм' || cg.g === 'Сериал') return;

  const slugScores = new Map();
  cgSeenItems.forEach((item, idx) => {
    if (!item || typeof item.franchiseKey !== 'string') return;
    if (!item.franchiseKey.startsWith('shiki:')) return;
    const slug = item.franchiseKey.slice(6).trim().toLowerCase();
    if (!slug) return;
    if (cg.g === 'Аниме' && item.category !== 'Аниме') return;
    if (cg.g === 'Манга' && item.category !== 'Манга') return;
    if (cg.g === 'Ранобэ' && item.category !== 'Ранобэ') return;
    const mType = item.category === 'Аниме' ? 'ANIME' : 'MANGA';
    const pairKey = mType + '|' + slug;
    const cur = slugScores.get(pairKey) || { mType, slug, score: 0, firstIdx: idx };
    cur.score += idx < 6 ? 3 : 1;
    slugScores.set(pairKey, cur);
  });
  if (!slugScores.size) return;

  const ageMode = $('cgAge')?.value || '';
  const adFlag = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveAdultFilterFlag === 'function')
    ? KirokuEngine.resolveAdultFilterFlag(ageMode)
    : (ageMode === 'only' ? true : ageMode === 'no' ? false : undefined);

  const topTargets = [...slugScores.values()]
    .sort((a, b) => (b.score - a.score) || (a.firstIdx - b.firstIdx))
    .slice(0, 2);

  let changed = false;
  for (const target of topTargets) {
    if (token !== cg.t || (signal && signal.aborted)) return;
    const expKey = `${target.mType}|${target.slug}|${ageMode}`;
    if (_cgExpandedShikiKeys.has(expKey)) continue;
    _cgExpandedShikiKeys.add(expKey);

    let fullList = null;
    const cachedHit = _shikiFranchiseExpCache.get(expKey);
    if (cachedHit && (Date.now() - cachedHit.t) < 6e5 && Array.isArray(cachedHit.v)) {
      fullList = cachedHit.v.map(x => ({ ...x }));
    } else {
      try {
        const p1 = await _shikiDirectOnly('', target.mType, {
          franchise: target.slug,
          page: 1,
          per: 50,
          ad: adFlag,
          sort: ['POPULARITY_DESC']
        }, signal);
        if (token !== cg.t || (signal && signal.aborted)) return;
        let combined = Array.isArray(p1) ? p1 : [];
        if (combined.length >= 50) {
          const p2 = await _shikiDirectOnly('', target.mType, {
            franchise: target.slug,
            page: 2,
            per: 50,
            ad: adFlag,
            sort: ['POPULARITY_DESC']
          }, signal).catch(() => []);
          if (token !== cg.t || (signal && signal.aborted)) return;
          if (Array.isArray(p2) && p2.length) {
            combined = interleaveAndDedupCatalogLists([combined, p2]);
          }
        }
        fullList = combined;
        if (fullList.length) {
          _shikiFranchiseExpCache.set(expKey, { t: Date.now(), v: fullList.map(x => ({ ...x })) });
          if (_shikiFranchiseExpCache.size > 40) {
            _shikiFranchiseExpCache.delete(_shikiFranchiseExpCache.keys().next().value);
          }
        }
      } catch (err) {
        fullList = [];
      }
    }

    if (!Array.isArray(fullList) || !fullList.length) continue;
    for (const r of fullList) {
      if (!r || !verifyCatalogItemMatchesFilters(r) || !cgPass(r)) continue;
      const { existing, keys } = findCatalogDedupHit(r, cgSeenKeys, cgSeenItems);
      if (existing) {
        enrichCatalogCardInPlace(existing, r);
        registerCatalogDedupKeys(existing, keys, cgSeenKeys);
        changed = true;
      } else {
        registerCatalogDedupKeys(r, keys, cgSeenKeys);
        cgSeenItems.push(r);
        changed = true;
      }
    }
  }

  if (changed && token === cg.t && !(signal && signal.aborted)) {
    collapseSeenAnime();
    rerenderCatalogGridFromSeen();
    ruCards();
  }
}

async function cgLoad(reset) {
  $('catalogHeading').textContent = cg.q ? 'Результаты поиска' : $('cgMode').selectedOptions[0]?.textContent || 'Каталог';
  if (reset) resetRuCards();
  window._cgInCreatorView = false;
  window._cgCurrentCreator = null;
  clearTimeout(_cgTagDebounceTimer);
  _cgTagDebounceTimer = null;
  updateActiveFiltersCounterUI();
  if (_cgAbortCtrl) {
    try { _cgAbortCtrl.abort(); } catch (e) {}
  }
  const myCtrl = new AbortController();
  _cgAbortCtrl = myCtrl;
  const signal = myCtrl.signal;

  const t = ++cg.t; let cleared = false, shown = 0, more = true;
  _cgBusy = true;
  getCatalogLookupIndex(true);
  let charSearchPromise = null;
  if (reset) {
    cg.page = 1;
    showVideoSourceNotice(signal);
    cgSeenKeys.clear();
    cgSeenItems = [];
    _cgExpandedShikiKeys = new Set();
    renderCatalogHeroSkeleton();
    cgGrid.replaceChildren(...Array.from({length: 12}, () => createCatalogCardSkeleton()));
    $('cgMore').style.display = 'none';
    renderCatalogCreatorMatches([]);
    renderCatalogCharacterMatches([]);
    renderCatalogDidYouMean([]);
    if (cg.q && cg.q.length >= 2) {
      searchCatalogCreators(cg.q, cg.g, signal).then(matches => {
        if (t !== cg.t || signal.aborted || window._cgInCreatorView) return;
        renderCatalogCreatorMatches(matches);
      }).catch(() => {});
      charSearchPromise = searchCatalogCharacters(cg.q, cg.g, signal).then(chars => {
        if (t !== cg.t || signal.aborted || window._cgInCreatorView) return [];
        renderCatalogCharacterMatches(chars);
        return chars;
      }).catch(() => []);
    }
  }
  try {
    let firstBatchVis = [];
    const append = res => {
      if (t !== cg.t || signal.aborted || window._cgInCreatorView) return;
      showVideoSourceNotice(signal);
      let groupChanged = false;
      const vis = res.filter(r => {
        if (!verifyCatalogItemMatchesFilters(r) || !cgPass(r)) return false;
        const { existing, keys } = findCatalogDedupHit(r, cgSeenKeys, cgSeenItems);
        if (existing) {
          // Поздний источник может связать уже показанные части одной франшизы.
          if (existing !== r && (cg.groupFranchises || KirokuEngine.isAnimeRecord(existing) || KirokuEngine.isAnimeRecord(r))) {
            enrichCatalogCardInPlace(existing, r);
            registerCatalogDedupKeys(existing, keys, cgSeenKeys);
          }
          if (changedCatalogCards.has(existing)) groupChanged = true;
          return false;
        }
        registerCatalogDedupKeys(r, keys, cgSeenKeys);
        cgSeenItems.push(r);
        return true;
      });
      if (vis.length > 0 && reset && !cleared) {
        cgGrid.replaceChildren();
        cleared = true;
      }
      if (!firstBatchVis.length && vis.length) firstBatchVis = vis;
      if (cg.groupFranchises) {
        if (groupChanged) collapseSeenAnime();
        if (vis.length > 0 || groupChanged) rerenderCatalogGridFromSeen();
      } else {
        vis.forEach(cgCard);
      }
      shown += vis.length;
    };
    for (let tries = 0; tries < 2; tries++) {
      const partial = reset && cg.q ? append : null;
      const res = await cgFetch(cg.page, 24, cg.q, $('cgMode').value, null, signal, partial);
      if (t !== cg.t || signal.aborted) return;
      append(res);
      cg.page++;
      const fallback = videoFallbackState.get(signal);
      more = res.length > 0 || Boolean(fallback?.movie?.more || fallback?.tv?.more);
      if (fallback && res.every(r => r.src === 'iTunes' || r.src === 'TVMaze')) {
        more = Boolean(fallback.movie?.more || fallback.tv?.more);
      }
      if (!more || shown >= 8 || !(cg.hide || cg.min)) break;
    }

    const foundChars = charSearchPromise ? (await charSearchPromise) : [];
    if (t !== cg.t || signal.aborted) return;

    const isDirectIdQ = Boolean(
      reset && cg.q && typeof KirokuEngine !== 'undefined' && KirokuEngine.parseDirectIdQuery && KirokuEngine.parseDirectIdQuery(cg.q)
    );
    const hasStrongTitleHit = Boolean(
      reset && cg.q && typeof KirokuEngine !== 'undefined' && KirokuEngine.scoreFuzzyQueryMatch && cgSeenItems.some(it =>
        KirokuEngine.scoreFuzzyQueryMatch(cg.q, [it?.title, it?.en, it?.titleEn, it?.romaji, it?.orig].filter(Boolean)).score >= 0.93
      )
    );
    let fuzzyTitleHits = [];
    if (reset && !videoFallbackState.has(signal) && (shown === 0 || (shown <= 3 && !hasStrongTitleHit)) && cg.q && cg.q.length >= 3 && !isDirectIdQ) {
      fuzzyTitleHits = await searchFuzzyTitleFallbacks(cg.q, cg.g, signal).catch(() => []);
      if (t !== cg.t || signal.aborted) return;
      const addedFuzzy = [];
      for (const r of fuzzyTitleHits) {
        if (!verifyCatalogItemMatchesFilters(r) || !cgPass(r)) continue;
        const { existing, keys } = findCatalogDedupHit(r, cgSeenKeys, cgSeenItems);
        if (existing) continue;
        registerCatalogDedupKeys(r, keys, cgSeenKeys);
        cgSeenItems.push(r);
        addedFuzzy.push(r);
      }
      if (addedFuzzy.length > 0) {
        if (!cleared) { cgGrid.replaceChildren(); cleared = true; }
        if (!firstBatchVis.length) firstBatchVis = addedFuzzy;
        if (cg.groupFranchises) rerenderCatalogGridFromSeen();
        else addedFuzzy.forEach(cgCard);
        shown += addedFuzzy.length;
        more = false;
      }
    }

    if (reset && cg.q && cg.q.length >= 3 && !isDirectIdQ && typeof KirokuEngine !== 'undefined' && KirokuEngine.buildDidYouMeanSuggestions) {
      const localSuggestionsPool = [
        ...(typeof items !== 'undefined' && Array.isArray(items) ? items : []),
        ...(Array.isArray(CURATED_COMICS_DB) ? CURATED_COMICS_DB.map(c => ({ ...c, category: 'Манга' })) : [])
      ];
      const dymSuggestions = KirokuEngine.buildDidYouMeanSuggestions({
        query: cg.q,
        characters: foundChars,
        titles: [...cgSeenItems, ...fuzzyTitleHits],
        localPool: localSuggestionsPool,
        maxSuggestions: 4
      });
      renderCatalogDidYouMean(dymSuggestions);
    }

    if (!cg.groupFranchises && cgSeenItems.some(it => changedCatalogCards.has(it)) && collapseSeenAnime()) {
      rerenderCatalogGridFromSeen();
    }
    firstBatchVis = firstBatchVis.filter(it => cgSeenItems.includes(it));
    syncCatalogSourceCaption(firstBatchVis);
    cgMarks();
    if (reset) {
      renderCatalogHeroSlider(firstBatchVis);
    }
    if (cg.groupFranchises && cg.q) {
      await expandCatalogSeenFranchisesIfNeeded(t, signal);
      if (t !== cg.t || signal.aborted) return;
    }
    if (reset && !shown) {
      if (Array.isArray(foundChars) && foundChars.length > 0) {
        if (!cleared) { cgGrid.replaceChildren(); cleared = true; }
        const note = el('div', 'msg cg-char-only-note', 'По запросу найдены персонажи (выше). Нажми на карточку героя, чтобы открыть его биографию и тайтл.');
        cgGrid.append(note);
        more = false;
      } else {
        const isVideo = cg.g === 'Кино и сериалы' || cg.g === 'Фильм' || cg.g === 'Сериал';
        const ageMode = $('cgAge')?.value || '';
        let hasHiddenAdult = false;
        if (!isVideo && ageMode === 'no') {
          try {
            const probe = await cgFetch(1, 8, cg.q, $('cgMode').value, { age: '', primaryOnly: true }, signal);
            if (t !== cg.t || signal.aborted) return;
            hasHiddenAdult = Array.isArray(probe) && probe.some(x => KirokuEngine.matchesAdultFilter(x, 'only'));
          } catch (probeErr) {}
        }
        if (!cleared) { cgGrid.replaceChildren(); cleared = true; }
        if (hasHiddenAdult) {
          const hintBox = el('div', 'cg-adult-hint');
          hintBox.append(
            el('b', null, '🔞 Результаты скрыты фильтром «Без 18+»'),
            el('p', null, 'По выбранному жанру или запросу есть тайтлы с возрастным рейтингом. Ты можешь включить отображение всех тайтлов в один клик.'),
            (() => {
              const btn = el('button', 'btn', '🔓 Показать все (вкл. 18+)');
              btn.type = 'button';
              btn.onclick = () => {
                if ($('cgAge')) $('cgAge').value = '';
                cg.feedSeedPage = 1;
                cgGenres();
                cgLoad(true);
              };
              return btn;
            })()
          );
          cgGrid.append(hintBox);
        } else {
          const emptyMsg = el('div', 'msg col-empty-filtered');
          if (videoFallbackState.has(signal)) {
            const retry = el('button', 'btn btn-s', 'Повторить поиск');
            retry.type = 'button';
            retry.onclick = () => cgLoad(true);
            emptyMsg.append(el('div', null, 'В доступной части каталога совпадений нет. Попробуй снова позже.'), retry);
          } else emptyMsg.append(el('div', null, more ? 'Под выбранные фильтры тут ничего не подошло — нажми «Показать ещё» или смени фильтры.' : 'Ничего не найдено по выбранным фильтрам.'));
          const hasCgFilters = Boolean(
            cg.q || cg.ongOnly || cg.finOnly || cg.hide || cg.min > 0 || cgTagState.size > 0
            || $('cgYear')?.value || $('cgYear2')?.value || $('cgLen')?.value || $('cgCountry')?.value || $('cgAge')?.value
            || $('cgKind')?.value || $('cgAnimeKind')?.value || ($('cgVideoKind')?.value && $('cgVideoKind').value !== 'all')
            || ($('cgMode')?.value && $('cgMode').value !== 'actual') || window._cgInCreatorView
          );
          if (hasCgFilters) {
            const resetBtn = el('button', 'btn btn-s col-empty-reset-btn', '✕ Сбросить все фильтры');
            resetBtn.type = 'button';
            resetBtn.onclick = () => $('cgReset')?.click();
            emptyMsg.append(resetBtn);
          }
          cgGrid.append(emptyMsg);
        }
      }
    } else if (reset && !cleared) {
      cgGrid.replaceChildren();
      cleared = true;
    }
    $('cgMore').style.display = more ? '' : 'none';
    ruCards();
  } catch (e) {
    if (t !== cg.t || signal.aborted || e?.name === 'AbortError') return;
    if (reset && !shown) {
      const m = el('div', 'msg', 'Ошибка загрузки: ' + e.message + ' '), rb = el('button', 'btn btn-s', 'Повторить');
      rb.onclick = () => cgLoad(true); m.append(rb); cgGrid.replaceChildren(m);
    } else toast('Ошибка загрузки: ' + e.message, true);
  } finally {
    if (t === cg.t) _cgBusy = false;
  }
}

['cgMode', 'cgKind', 'cgLen', 'cgCountry'].forEach(id => {
  if ($(id)) $(id).onchange = () => { cg.feedSeedPage = 1; updateActiveFiltersCounterUI(); cgLoad(true); };
});
$('cgAge').onchange = () => {
  if ($('cgAge').value === 'no' && cgTagState.has('g:Hentai')) {
    cgTagState.delete('g:Hentai');
    toast('Фильтр «Хентай (18+)» сброшен при переключении в режим «Без 18+»');
  }
  cg.feedSeedPage = 1;
  cgGenres();
  cgLoad(true);
};

let cgT; const cgGo = () => { clearTimeout(cgT); cg.q = $('cgSearch').value.trim(); cg.feedSeedPage = 1; cgLoad(true); };
$('cgSearch').oninput = () => { _cgAbortCtrl?.abort(); $('cgClear').style.display = $('cgSearch').value ? 'grid' : 'none'; clearTimeout(cgT); cgT = setTimeout(cgGo, 450); };
$('cgSearch').onkeydown = e => { if (e.key === 'Enter') cgGo(); };
if ($('cgOngBtn')) {
  $('cgOngBtn').onclick = e => {
    cg.ongOnly = !cg.ongOnly;
    if (cg.ongOnly && cg.finOnly) {
      cg.finOnly = false;
      $('cgFinBtn')?.classList.remove('on');
    }
    e.currentTarget.classList.toggle('on', cg.ongOnly);
    cg.feedSeedPage = 1;
    updateActiveFiltersCounterUI();
    cgLoad(true);
  };
}
if ($('cgFinBtn')) {
  $('cgFinBtn').onclick = e => {
    cg.finOnly = !cg.finOnly;
    if (cg.finOnly && cg.ongOnly) {
      cg.ongOnly = false;
      $('cgOngBtn')?.classList.remove('on');
    }
    e.currentTarget.classList.toggle('on', cg.finOnly);
    cg.feedSeedPage = 1;
    updateActiveFiltersCounterUI();
    cgLoad(true);
  };
}
$('cgHide').onclick = e => { cg.hide = !cg.hide; e.currentTarget.classList.toggle('on', cg.hide); updateActiveFiltersCounterUI(); cgLoad(true); };
if ($('cgFranchiseBtn')) {
  $('cgFranchiseBtn').classList.toggle('on', Boolean(cg.groupFranchises));
  $('cgFranchiseBtn').setAttribute('aria-pressed', cg.groupFranchises ? 'true' : 'false');
  $('cgFranchiseBtn').onclick = e => {
    cg.groupFranchises = !cg.groupFranchises;
    try { localStorage.setItem('cgGroupFranchises', cg.groupFranchises ? '1' : '0'); } catch (err) {}
    e.currentTarget.classList.toggle('on', cg.groupFranchises);
    e.currentTarget.setAttribute('aria-pressed', cg.groupFranchises ? 'true' : 'false');
    updateActiveFiltersCounterUI();
    rerenderCatalogGridFromSeen();
    if (cg.groupFranchises && cg.q) {
      expandCatalogSeenFranchisesIfNeeded(cg.t, _cgAbortCtrl?.signal || null).catch(() => {});
    }
  };
}
let cgY;
['cgYear', 'cgYear2'].forEach(id => {
  if ($(id)) $(id).oninput = () => {
    clearTimeout(cgY);
    const valStr = ($(id).value || '').trim();
    // Игнорируем неполный ввод (1-3 цифры), чтобы при наборе «2004» не запускался ложный поиск по году «20»
    if (valStr && !/^\d{4}$/.test(valStr)) return;
    cgY = setTimeout(() => { cg.feedSeedPage = 1; updateActiveFiltersCounterUI(); cgLoad(true); }, 500);
  };
});

// Кастомная мобильная шторка сортировки каталога (#cgModeMobBtn <-> #cgMode)
function syncCgModeMobBtn() {
  const sel = $('cgMode');
  const btn = $('cgModeMobBtn');
  if (!sel || !btn) return;
  const opt = sel.options[sel.selectedIndex];
  btn.textContent = (opt ? opt.textContent : 'Сейчас актуально') + ' ▾';
}
function closeCgModeSheet() {
  const bd = $('cgModeSheetBackdrop');
  if (bd) bd.style.display = 'none';
  if ($('cgModeMobBtn')) $('cgModeMobBtn').setAttribute('aria-expanded', 'false');
}
function openCgModeSheet() {
  const sel = $('cgMode');
  const bd = $('cgModeSheetBackdrop');
  const list = $('cgModeSheetList');
  if (!sel || !bd || !list) return;
  list.replaceChildren();
  [...sel.options].forEach(opt => {
    const isAct = opt.value === sel.value;
    const itemBtn = el('button', 'cg-mode-sheet-item' + (isAct ? ' active' : ''));
    itemBtn.type = 'button';
    itemBtn.append(document.createTextNode(opt.textContent), el('span', null, isAct ? '✓' : ''));
    itemBtn.onclick = () => {
      sel.value = opt.value;
      syncCgModeMobBtn();
      closeCgModeSheet();
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    };
    list.append(itemBtn);
  });
  bd.style.display = 'flex';
  if ($('cgModeMobBtn')) $('cgModeMobBtn').setAttribute('aria-expanded', 'true');
}
if ($('cgModeMobBtn')) $('cgModeMobBtn').onclick = () => openCgModeSheet();
if ($('cgModeSheetCloseBtn')) $('cgModeSheetCloseBtn').onclick = () => closeCgModeSheet();
if ($('cgModeSheetBackdrop')) {
  $('cgModeSheetBackdrop').onclick = e => {
    if (e.target === $('cgModeSheetBackdrop')) closeCgModeSheet();
  };
}
$('cgMode')?.addEventListener('change', syncCgModeMobBtn);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('cgModeSheetBackdrop')?.style.display === 'flex') closeCgModeSheet();
});
syncCgModeMobBtn();

function clearCatalogSearchBoxOnly() {
  clearTimeout(cgT);
  if ($('cgSearch')) $('cgSearch').value = '';
  if ($('cgClear')) $('cgClear').style.display = 'none';
  if (typeof cg !== 'undefined') {
    cg.q = '';
    cg.feedSeedPage = 1;
  }
  renderCatalogCreatorMatches([]);
  renderCatalogCharacterMatches([]);
  renderCatalogDidYouMean([]);
}

function captureCatalogHistorySnapshot() {
  const raw = {
    g: typeof cg !== 'undefined' ? cg.g : 'Аниме',
    q: ($('cgSearch')?.value != null ? $('cgSearch').value : (typeof cg !== 'undefined' ? cg.q : '')),
    tags: [...cgTagState.entries()],
    creator: (window._cgInCreatorView && window._cgCurrentCreator) ? { ...window._cgCurrentCreator } : null,
    mode: $('cgMode')?.value || 'actual',
    kind: $('cgKind')?.value || '',
    animeKind: $('cgAnimeKind')?.value || '',
    videoKind: $('cgVideoKind')?.value || 'all',
    year: $('cgYear')?.value || '',
    year2: $('cgYear2')?.value || '',
    len: $('cgLen')?.value || '',
    country: $('cgCountry')?.value || '',
    age: $('cgAge')?.value || '',
    min: typeof cg !== 'undefined' ? (Number(cg.min) || 0) : 0,
    ongOnly: Boolean(typeof cg !== 'undefined' && cg.ongOnly),
    finOnly: Boolean(typeof cg !== 'undefined' && cg.finOnly),
    hide: Boolean(typeof cg !== 'undefined' && cg.hide)
  };
  return (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.buildCatalogHistorySnapshot === 'function')
    ? KirokuEngine.buildCatalogHistorySnapshot(raw)
    : raw;
}

function restoreCatalogHistorySnapshot(snap) {
  if (!snap || typeof snap !== 'object') return false;
  const s = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.buildCatalogHistorySnapshot === 'function')
    ? KirokuEngine.buildCatalogHistorySnapshot(snap)
    : snap;
  const curSnap = captureCatalogHistorySnapshot();
  const hasRenderedCards = Boolean(cgGrid && cgGrid.querySelector('.card:not(.sk-card)'));
  const sameAsCurrent = hasRenderedCards
    && typeof KirokuEngine !== 'undefined'
    && typeof KirokuEngine.areCatalogHistorySnapshotsEquivalent === 'function'
    && KirokuEngine.areCatalogHistorySnapshotsEquivalent(curSnap, s);

  if (sameAsCurrent) {
    if (typeof cgMarks === 'function') cgMarks();
    return true;
  }

  clearTimeout(cgT);
  if (_cgTagDebounceTimer) {
    clearTimeout(_cgTagDebounceTimer);
    _cgTagDebounceTimer = null;
  }
  cg.g = s.g || 'Аниме';
  cg.feedSeedPage = 1;

  const qVal = String(s.q || '').trim();
  if ($('cgSearch')) $('cgSearch').value = qVal;
  if ($('cgClear')) $('cgClear').style.display = qVal ? 'grid' : 'none';
  cg.q = qVal;

  cgTagState.clear();
  (Array.isArray(s.tags) ? s.tags : []).forEach(([k, v]) => {
    if (k && v) cgTagState.set(k, v > 0 ? 1 : -1);
  });

  if ($('cgMode')) $('cgMode').value = s.mode || 'actual';
  if ($('cgKind')) $('cgKind').value = s.kind || '';
  if ($('cgAnimeKind')) $('cgAnimeKind').value = s.animeKind || '';
  if ($('cgVideoKind')) $('cgVideoKind').value = s.videoKind || 'all';
  if ($('cgYear')) $('cgYear').value = s.year || '';
  if ($('cgYear2')) $('cgYear2').value = s.year2 || '';
  if ($('cgCountry')) $('cgCountry').value = s.country || '';
  if ($('cgAge')) $('cgAge').value = s.age || '';
  cg.min = Number(s.min) || 0;
  if ($('cgMin')) $('cgMin').value = String(cg.min);
  cg.ongOnly = Boolean(s.ongOnly);
  cg.finOnly = Boolean(s.finOnly);
  cg.hide = Boolean(s.hide);
  $('cgOngBtn')?.classList.toggle('on', cg.ongOnly);
  $('cgFinBtn')?.classList.toggle('on', cg.finOnly);
  $('cgHide')?.classList.toggle('on', cg.hide);

  syncCgModeMobBtn();
  cgGenres();
  // Список вариантов длины зависит от восстановленной категории.
  if ($('cgLen')) $('cgLen').value = s.len || '';
  updateActiveFiltersCounterUI();

  if (s.creator && s.creator.nameStr && typeof openCatalogByCreator === 'function') {
    openCatalogByCreator(s.creator.kindType, s.creator.nameStr, s.creator.itemCat, true);
    return true;
  }

  window._cgInCreatorView = false;
  window._cgCurrentCreator = null;
  if ($('cgHeroWrap')) $('cgHeroWrap').style.display = qVal ? 'none' : '';
  cgLoad(true);
  return true;
}

function openCatalogByTag(rawTagLabel, itemCat, fromHistory = false) {
  const cleanLabel = String(rawTagLabel || '').trim();
  if (!cleanLabel) return false;
  const targetSec = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.mapItemCategoryToCatalogSection === 'function')
    ? KirokuEngine.mapItemCategoryToCatalogSection(itemCat)
    : (itemCat === 'Фильм' || itemCat === 'Сериал' ? 'Кино и сериалы' : (['Аниме', 'Манга', 'Ранобэ'].includes(itemCat) ? itemCat : 'Аниме'));
  const isVideo = targetSec === 'Кино и сериалы';
  const allAniPairs = [...CLASSIC_GENRES, ...ROMANCE_REL_TAGS, ...THEME_PLOT_TAGS, ...EXTRA_SENSITIVE_TAGS];
  const resolvedKey = (typeof KirokuEngine !== 'undefined' && typeof KirokuEngine.resolveCatalogTagKey === 'function')
    ? KirokuEngine.resolveCatalogTagKey(cleanLabel, isVideo, allAniPairs, TG)
    : '';

  if (!resolvedKey) {
    if (typeof openCollectionMetadataFilter === 'function') {
      openCollectionMetadataFilter({ tag: cleanLabel.toLowerCase() });
      return true;
    }
    return false;
  }

  if (!fromHistory && typeof syncCurrentHistoryStateSnapshot === 'function') {
    syncCurrentHistoryStateSnapshot();
  }
  if (typeof applyMainTabView === 'function') {
    applyMainTabView('catalog', true);
  }
  clearCatalogSearchBoxOnly();
  window._cgInCreatorView = false;
  window._cgCurrentCreator = null;

  cg.g = targetSec;
  cg.feedSeedPage = 1;
  cgTagState.clear();
  cgTagState.set(resolvedKey, 1);
  if ($('cgHeroWrap')) $('cgHeroWrap').style.display = 'none';
  updateActiveFiltersCounterUI();
  cgGenres();
  cgLoad(true);

  if (!fromHistory && typeof pushAppHistoryState === 'function') {
    pushAppHistoryState({
      tab: 'catalog',
      fullPage: false,
      catalogSnap: captureCatalogHistorySnapshot()
    }, false);
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
  return true;
}

$('cgReset').onclick = () => {
  cgTagState.clear();
  _cgTagSearchQuery = '';
  window._cgInCreatorView = false;
  window._cgCurrentCreator = null;
  ['cgYear2', 'cgLen', 'cgCountry', 'cgAge'].forEach(i => { if ($(i)) $(i).value = ''; });
  $('cgSearch').value = ''; cg.q = ''; $('cgYear').value = ''; $('cgKind').value = ''; $('cgMode').value = 'actual';
  syncCgModeMobBtn();
  renderCatalogCreatorMatches([]);
  renderCatalogCharacterMatches([]);
  renderCatalogDidYouMean([]);
  if ($('cgAnimeKind')) $('cgAnimeKind').value = '';
  if ($('cgVideoKind')) $('cgVideoKind').value = 'all';
  cg.hide = false; cg.ongOnly = false; cg.finOnly = false; cg.groupFranchises = false; cg.min = 0; cg.feedSeedPage = 1; $('cgMin').value = '0'; $('cgClear').style.display = 'none';
  try { localStorage.setItem('cgGroupFranchises', '0'); } catch (e) {}
  $('cgHide').classList.remove('on');
  $('cgOngBtn')?.classList.remove('on');
  $('cgFinBtn')?.classList.remove('on');
  if ($('cgFranchiseBtn')) {
    $('cgFranchiseBtn').classList.remove('on');
    $('cgFranchiseBtn').setAttribute('aria-pressed', 'false');
  }
  if ($('cgHeroWrap')) $('cgHeroWrap').style.display = '';
  cgGenres(); cgLoad(true);
};
$('cgMore').onclick = () => cgLoad(false);

// Автоматическая бесконечная подгрузка каталога при прокрутке к кнопке #cgMore
if (typeof IntersectionObserver !== 'undefined' && $('cgMore')) {
  const cgObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting && !_cgBusy && $('cgMore')?.style.display !== 'none' && $('catalogView')?.style.display !== 'none') {
        cgLoad(false);
      }
    }
  }, { rootMargin: '320px' });
  cgObserver.observe($('cgMore'));
}
$('cgMin').onchange = () => { cg.min = +$('cgMin').value || 0; updateActiveFiltersCounterUI(); cgLoad(true); };
$('cgClear').onclick = () => { $('cgSearch').value = ''; $('cgClear').style.display = 'none'; cgGo(); };
function setCgFiltersOpen(open) {
  const panel = $('cgFilters');
  const sheet = $('cgFilterSheet');
  if (!panel) return;
  const next = Boolean(open);
  if (sheet) {
    sheet.style.transition = '';
    sheet.style.transform = '';
  }
  panel.classList.toggle('fopen', next);
  const isMob = window.innerWidth <= 768;
  document.body.classList.toggle('cg-sheet-open', next && isMob);
  if (!next && _cgTagDebounceTimer) {
    clearTimeout(_cgTagDebounceTimer);
    _cgTagDebounceTimer = null;
    cgLoad(true);
  }
  updateCatalogFilterBtnState();
}

$('cgFltBtn').onclick = () => {
  const panel = $('cgFilters');
  if (!panel) return;
  setCgFiltersOpen(!panel.classList.contains('fopen'));
};
if ($('cgMobApplyBtn')) {
  $('cgMobApplyBtn').onclick = () => setCgFiltersOpen(false);
}
if ($('cgFilterSheetCloseBtn')) {
  $('cgFilterSheetCloseBtn').onclick = () => setCgFiltersOpen(false);
}
if ($('cgFilterBackdrop')) {
  $('cgFilterBackdrop').onclick = () => setCgFiltersOpen(false);
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('cgFilters')?.classList.contains('fopen') && $('cgModeSheetBackdrop')?.style.display !== 'flex') {
    setCgFiltersOpen(false);
  }
});
window.addEventListener('resize', () => {
  if (window.innerWidth > 768) document.body.classList.remove('cg-sheet-open');
});

// Свайп вниз по мобильной шторке фильтров для плавного закрытия
(() => {
  const sheet = $('cgFilterSheet');
  const body = $('cgFilterSheetBody');
  const hdr = $('cgFilterSheetHdr');
  if (!sheet) return;
  let start = null, dy = 0;
  const cancel = () => {
    start = null;
    dy = 0;
    sheet.style.transition = '';
    sheet.style.transform = '';
  };
  sheet.addEventListener('touchstart', e => {
    cancel();
    if (window.innerWidth > 768 || !$('cgFilters')?.classList.contains('fopen') ||
        e.touches.length !== 1 || e.target.closest('input, textarea, select, [contenteditable]')) return;
    const header = hdr?.contains(e.target);
    if (!header && body?.scrollTop > 0) return;
    const { clientX, clientY } = e.touches[0];
    start = { clientX, clientY, header, time: Date.now() };
  }, { passive: true });
  const distance = touch => {
    const y = touch.clientY - start.clientY;
    const x = Math.abs(touch.clientX - start.clientX);
    if (Math.max(x, Math.abs(y)) < 8) return 0;
    return y > x * 1.4 && (start.header || !body || body.scrollTop <= 0) ? y : -1;
  };
  sheet.addEventListener('touchmove', e => {
    if (!start) return;
    if (e.touches.length !== 1) return cancel();
    dy = distance(e.touches[0]);
    if (dy < 0) return cancel();
    if (!dy && !sheet.style.transform) return;
    sheet.style.transition = 'none';
    sheet.style.transform = 'translate3d(0,' + Math.min(dy, window.innerHeight) + 'px,0)';
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  sheet.addEventListener('touchend', e => {
    if (!start || !dy || !e.changedTouches.length) return cancel();
    const travel = distance(e.changedTouches[0]);
    const velocity = travel / Math.max(1, Date.now() - start.time);
    cancel();
    if (travel > 82 || (travel > 36 && velocity > 0.45)) setCgFiltersOpen(false);
  }, { passive: true });
  sheet.addEventListener('touchcancel', cancel, { passive: true });
})();

// Меню «🎲 Подобрать»
if ($('cgPickMenuBtn')) {
  $('cgPickMenuBtn').onclick = e => {
    e.stopPropagation();
    $('cgPickMenuPop')?.classList.toggle('open');
  };
}


// «✨ Для тебя» использует выбранные кликабельные жанры или любимые жанры из оценок коллекции
if ($('cgRec')) {
  $('cgRec').onclick = async () => {
    $('cgPickMenuPop')?.classList.remove('open');
    const isVideo = cg.g === 'Кино и сериалы' || cg.g === 'Фильм' || cg.g === 'Сериал';
    const { incG, incT, incVid } = getActiveCatalogTagLists();
    if (!incG.length && !incT.length && !incVid.length && items.length) {
      // Если жанры вручную не кликнуты — берём топ-2 жанра из высоко оценённых тайтлов пользователя
      const favGenres = {};
      items.filter(i => num(i.rating) >= 8 || i.fav).forEach(i => (i.tags || []).forEach(t => { favGenres[t] = (favGenres[t] || 0) + 1; }));
      const best = Object.entries(favGenres).sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]);
      best.forEach(ruName => {
        if (isVideo) {
          const id = Object.keys(TG).find(k => TG[k].toLowerCase() === ruName.toLowerCase());
          if (id) cgTagState.set(String(id), 1);
        } else {
          const gPair = CLASSIC_GENRES.find(([, l]) => l.toLowerCase() === ruName.toLowerCase());
          if (gPair) cgTagState.set(gPair[0], 1);
        }
      });
      cgGenres();
    }
    $('cgMode').value = 'top';
    cg.hide = true;
    $('cgHide').classList.add('on');
    await cgLoad(true);
    toast('✨ Подобрано для тебя с учётом выбранных жанров и топ-рейтинга!');
  };
}

// «🧭 Выбери за меня» (выбирает из запланированных в коллекции пользователя или из топа каталога)
if ($('cgPick')) {
  $('cgPick').onclick = () => {
    $('cgPickMenuPop')?.classList.remove('open');
    const planned = items.filter(i => i.status === 'В планах');
    if (planned.length) {
      const pick = planned[Math.floor(Math.random() * planned.length)];
      openFullTitlePage(pick);
      toast(`🧭 Выбрал из твоего списка «В планах»: ${pick.title}`);
    } else {
      cgRandom();
    }
  };
}

// Случайный выбор и рекомендации на странице тайтла
const simPreviewCache = new Map();
function readRandomHistory() {
  try {
    const seen = JSON.parse(localStorage.getItem(getUidStorageKey('rndSeen')) || '[]');
    if (Array.isArray(seen)) return new Set(seen.slice(-300));
  } catch (e) {}
  return new Set();
}

// Загрузка похожих тайтлов ТОЛЬКО по нажатию кнопки «🔗 Похожие» с сохранением кэша simPreviewCache (Этап 3 п.6)
async function loadSimilarTitlesIntoBox(r, targetBox) {
  if (!targetBox || !r || KirokuEngine.hasManualOrigin(r)) return;
  const skRow = el('div', 'tp-sk-chip-row');
  skRow.setAttribute('aria-hidden', 'true');
  [84, 114, 96, 76, 108].forEach(w => {
    const c = el('span', 'tp-sk-chip');
    c.style.width = w + 'px';
    skRow.append(c);
  });
  targetBox.replaceChildren(skRow);
  const cacheKey = `${r.category}_${r.aniId || r.mal || r.tmdb || r.title}`;
  try {
    let list = simPreviewCache.get(cacheKey);
    if (!list) {
      if (['Аниме', 'Манга', 'Ранобэ'].includes(r.category) && (r.aniId || r.mal)) {
        let ns = [];
        try {
          const useAni = Number(r.aniId) > 0;
          const q = useAni
            ? 'query($id:Int,$t:MediaType){Media(id:$id,type:$t){recommendations(perPage:6,sort:RATING_DESC){nodes{mediaRecommendation{id idMal title{romaji english}}}}}}'
            : 'query($m:Int,$t:MediaType){Media(idMal:$m,type:$t){recommendations(perPage:6,sort:RATING_DESC){nodes{mediaRecommendation{id idMal title{romaji english}}}}}}';
          const vars = useAni
            ? { id: Number(r.aniId), t: r.category === 'Аниме' ? 'ANIME' : 'MANGA' }
            : { m: Number(r.mal), t: r.category === 'Аниме' ? 'ANIME' : 'MANGA' };
          const j = await fetchAniListGraphQL(q, vars, 2800);
          ns = (j.data?.Media?.recommendations?.nodes || []).map(n => n.mediaRecommendation).filter(Boolean).map(x => ({mal: x.idMal, en: x.title.english || x.title.romaji}));
          let ru = {};
          if (ns.length) {
            try { ru = await ruTitles(r.category === 'Аниме' ? 'animes' : 'mangas', ns.map(x => x.mal).filter(Boolean)); } catch (e) {}
          }
          list = ns.map(x => ({ mal: x.mal, en: x.en, label: ru[x.mal] || x.en }));
        } catch (aniErr) {
          list = [];
        }
        // Фоллбэк без VPN: Shikimori /similar + Jikan v4 /recommendations
        if ((!list || !list.length) && Number(r.mal) > 0) {
          const shEp = SHK[r.category] || 'animes';
          try {
            const shSim = await shiki(`/api/${shEp}/${Number(r.mal)}/similar`);
            if (Array.isArray(shSim) && shSim.length) {
              list = shSim.slice(0, 6).map(x => ({
                mal: x.id,
                en: x.name || x.russian || '',
                label: x.russian || x.name || ''
              })).filter(x => x.label);
            }
          } catch (e) {}
          if (!list || !list.length) {
            try {
              const jEp = r.category === 'Аниме' ? 'anime' : 'manga';
              const jr = await _jikanJson(`https://api.jikan.moe/v4/${jEp}/${Number(r.mal)}/recommendations`, 5500);
              const recs = (jr?.data || []).slice(0, 6);
              const mals = recs.map(x => x.entry?.mal_id).filter(Boolean);
              let ru = {};
              if (mals.length) {
                try { ru = await ruTitles(shEp, mals); } catch (e) {}
              }
              list = recs.map(x => ({
                mal: x.entry?.mal_id || 0,
                en: x.entry?.title || '',
                label: ru[x.entry?.mal_id] || x.entry?.title || ''
              })).filter(x => x.label);
            } catch (e) {}
          }
        }
      } else if (r.tmdb && String(r.tmdb).includes('/')) {
        const k = getActiveTmdbKey();
        const j = await fetchTmdbJson(`https://api.themoviedb.org/3/${r.tmdb}/recommendations?api_key=${encodeURIComponent(k)}&language=ru-RU&page=1`, 6000);
        list = (j.results || []).slice(0, 6).map(x => ({ en: x.title || x.name, label: x.title || x.name }));
      } else {
        list = [];
      }
      simPreviewCache.set(cacheKey, list);
      if (simPreviewCache.size > 120) simPreviewCache.delete(simPreviewCache.keys().next().value);
    }
    targetBox.replaceChildren();
    if (!list || !list.length) {
      targetBox.append(el('span', 'meta', 'Похожих рекомендаций в базе не найдено.'));
      return;
    }
    targetBox.append(el('span', 'meta', 'Похожие:'));
    list.forEach(x => {
      const b = el('button', 'chip', x.label); b.type = 'button';
      b.onclick = () => {
        closeAll();
        document.querySelector('#mainTabs .tab[data-v="catalog"]')?.click();
        $('cgSearch').value = x.en;
        $('cgClear').style.display = 'grid';
        cgGo();
      };
      targetBox.append(b);
    });
  } catch (e) {
    targetBox.replaceChildren(el('span', 'meta', 'Не удалось загрузить похожие: ' + e.message));
  }
}

async function pickRandomCatalogItems(limit) {
  const session = _cloudSessionToken;
  let token = cg.t;
  const isCurrent = () => user && session === _cloudSessionToken && isCurrentStorageSession() && token === cg.t;
  $('cgPickMenuPop')?.classList.remove('open');
  const buttons = [$('cgRand'), $('cgThree')].filter(Boolean);
  buttons.forEach(b => { b.disabled = true; });
  try {
    const md = $('cgMode').value, q = cg.q;
    const rp = q ? 1 : 1 + Math.floor(Math.random() * (md === 'new' || md === 'soon' ? 3 : md === 'top' ? 10 : 20));
    const rndSeen = readRandomHistory();
    const pool = [];
    for (const page of rp === 1 ? [1] : [rp, 1]) {
      const rows = await cgFetch(page, 24, q, md, null, _cgAbortCtrl?.signal);
      if (!isCurrent()) return;
      getCatalogLookupIndex(true);
      for (const r of rows) {
        if (rndSeen.has(cgKey(r)) || has(r) || !verifyCatalogItemMatchesFilters(r) || !cgPass(r)) continue;
        pool.push(r);
      }
      if (pool.length) break;
    }
    if (!pool.length) {
      toast('Новых вариантов по этим условиям не нашлось. Попробуй ещё раз или измени фильтры.');
      return;
    }
    const picks = [];
    while (pool.length && picks.length < limit) {
      const [r] = pool.splice(Math.floor(Math.random() * pool.length), 1);
      const key = cgKey(r);
      if (!rndSeen.has(key)) {
        rndSeen.add(key);
        picks.push(r);
      }
    }
    try { localStorage.setItem(getUidStorageKey('rndSeen'), JSON.stringify([...rndSeen].slice(-300))); } catch (e) {}
    if (limit === 1) {
      const pick = picks[0];
      openFullTitlePage(pick, false, { random: true });
      return;
    }
    _cgAbortCtrl?.abort();
    _cgAbortCtrl = null;
    token = ++cg.t;
    _cgBusy = false;
    resetRuCards();
    cgSeenKeys.clear();
    cgSeenItems = picks;
    for (const r of picks) registerCatalogDedupKeys(r, getCatalogItemDedupKeys(r), cgSeenKeys);
    renderCatalogHeroSlider([]);
    renderCatalogCreatorMatches([]);
    renderCatalogCharacterMatches([]);
    renderCatalogDidYouMean([]);
    $('cgMore').style.display = 'none';
    $('catalogHeading').textContent = picks.length === 1 ? '1 случайный вариант' : `${picks.length} случайных варианта`;
    rerenderCatalogGridFromSeen();
    ruCards();
    toast($('catalogHeading').textContent);
  } catch (e) { if (isCurrent()) toast('Не удалось подобрать варианты. ' + e.message, true); }
  finally { buttons.forEach(b => { b.disabled = false; }); }
}

function cgRandom() { return pickRandomCatalogItems(1); }
function cgThree() { return pickRandomCatalogItems(3); }

$('cgThree').onclick = cgThree;
$('cgRand').onclick = cgRandom;
// ---------- Проверка вышедших и анонсированных сиквелов по коллекции ----------
let _sequelsScanAbort = null;
let _sequelsLastResults = [];
let _sequelsFilterMode = 'all';
const emptySequelsState = () => ({
  relationRecords: [], checkedColIds: new Set(), checkedKeys: new Set(),
  movieOffset: 0, aniGroupsScanned: false
});
let _sequelsScanState = emptySequelsState();

function resetPrivateCatalogState() {
  clearTimeout(cgT);
  cg.t++;
  cg.q = '';
  cg.page = 1;
  _cgAbortCtrl?.abort();
  _cgBusy = false;
  _cgLookupIdx = null;
  _cgLookupCount = -1;
  window._cgInCreatorView = false;
  cgSeenKeys.clear();
  cgSeenItems = [];
  simPreviewCache.clear();
  _sequelsScanAbort?.abort();
  _sequelsScanAbort = null;
  _sequelsLastResults = [];
  _sequelsScanState = emptySequelsState();
  for (const id of ['cgHeroTrack', 'cgGrid', 'cgCreatorMatchesBar', 'cgCharacterMatchesBar',
    'sequelsList', 'sequelsSummary', 'sequelsProgressTxt']) $(id)?.replaceChildren();
}

function renderSequelsListUI() {
  const listEl = $('sequelsList');
  const tabsEl = $('sequelsTabs');
  if (!listEl) return;
  const all = _sequelsLastResults || [];
  const outCount = all.filter(x => x.statusBucket === 'released' || x.statusBucket === 'ongoing').length;
  const anonsCount = all.filter(x => x.statusBucket === 'announced').length;

  if (tabsEl) {
    tabsEl.style.display = all.length ? 'flex' : 'none';
    const bAll = tabsEl.querySelector('[data-sf="all"]');
    const bOut = tabsEl.querySelector('[data-sf="out"]');
    const bAnons = tabsEl.querySelector('[data-sf="anons"]');
    if (bAll) { bAll.textContent = `Все (${all.length})`; bAll.classList.toggle('on', _sequelsFilterMode === 'all'); }
    if (bOut) { bOut.textContent = `Вышли / Онгоинг (${outCount})`; bOut.classList.toggle('on', _sequelsFilterMode === 'out'); }
    if (bAnons) { bAnons.textContent = `Анонсы (${anonsCount})`; bAnons.classList.toggle('on', _sequelsFilterMode === 'anons'); }
  }

  const filtered = all.filter(x => {
    if (_sequelsFilterMode === 'out') return x.statusBucket === 'released' || x.statusBucket === 'ongoing';
    if (_sequelsFilterMode === 'anons') return x.statusBucket === 'announced';
    return true;
  });

  listEl.replaceChildren();
  if (!filtered.length) {
    const empty = el('div', 'seq-empty', all.length
      ? 'В этой вкладке нет пропущенных продолжений.'
      : 'Пропущенных продолжений не найдено — все известные сиквелы уже есть в твоей коллекции!');
    listEl.append(empty);
    return;
  }

  const stLabels = { released: 'Вышел', ongoing: 'Онгоинг', announced: 'Анонс' };
  const stClasses = { released: 'is-released', ongoing: 'is-ongoing', announced: 'is-announced' };

  filtered.forEach(seq => {
    const card = el('div', 'seq-card');
    const img = el('img', 'seq-poster');
    img.alt = seq.title || '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    applyPosterImg(img, seq.poster, seq);

    const openPage = () => {
      hideModalElement('sequelsModal', false);
      if (typeof openFullTitlePage === 'function') openFullTitlePage(seq);
    };
    img.onclick = openPage;

    const info = el('div', 'seq-info');
    const ttl = el('div', 'seq-title', seq.title);
    ttl.onclick = openPage;
    info.append(ttl);

    if (seq.parentTitles && seq.parentTitles.length) {
      const parentStr = seq.parentTitles.slice(0, 2).join(', ');
      info.append(el('div', 'seq-parent', `Продолжение для: ${parentStr}`));
    }

    const metaRow = el('div', 'seq-meta-row');
    const pill = el('span', `seq-st ${stClasses[seq.statusBucket] || 'is-released'}`, stLabels[seq.statusBucket] || 'Вышел');
    metaRow.append(pill);

    const fmtLbl = typeof displayFormatLabel === 'function' ? displayFormatLabel(seq) : (seq.category || '');
    const metaParts = [fmtLbl, seq.year, seq.eps ? `${seq.eps} ${seq.category === 'Манга' || seq.category === 'Ранобэ' ? 'гл.' : 'эп.'}` : '', seq.extRating ? `★ ${seq.extRating}` : ''].filter(Boolean);
    if (metaParts.length) {
      metaRow.append(el('span', null, metaParts.join(' · ')));
    }
    info.append(metaRow);

    const alreadyOwned = !!has(seq);
    const addBtn = el('button', alreadyOwned ? 'btn btn-s seq-add-btn' : 'btn seq-add-btn', alreadyOwned ? '✓ В коллекции' : '＋ В планы');
    addBtn.type = 'button';
    addBtn.disabled = alreadyOwned;
    addBtn.onclick = async e => {
      e.stopPropagation();
      if (has(seq)) {
        addBtn.textContent = '✓ В коллекции';
        addBtn.className = 'btn btn-s seq-add-btn';
        addBtn.disabled = true;
        return;
      }
      addBtn.disabled = true;
      addBtn.textContent = '…';
      try {
        await quickAdd(seq, 'В планах');
        addBtn.textContent = '✓ В планах';
        addBtn.className = 'btn btn-s seq-add-btn';
      } catch (err) {
        addBtn.disabled = false;
        addBtn.textContent = '＋ В планы';
      }
    };

    card.append(img, info, addBtn);
    listEl.append(card);
  });
}

async function runSequelsCheckScan(opts = {}) {
  const loadMore = Boolean(opts && opts.loadMore);
  if (_sequelsScanAbort) {
    try { _sequelsScanAbort.abort(); } catch (e) {}
  }
  const ctrl = new AbortController();
  _sequelsScanAbort = ctrl;

  const summaryEl = $('sequelsSummary');
  const progWrap = $('sequelsProgressWrap');
  const progTxt = $('sequelsProgressTxt');
  const progBar = $('sequelsProgressBar');
  const listEl = $('sequelsList');
  const tabsEl = $('sequelsTabs');
  const rescanBtn = $('sequelsRescanBtn');
  const loadMoreBtn = $('sequelsLoadMoreBtn');

  const setProg = (pct, txt) => {
    if (_sequelsScanAbort !== ctrl) return;
    if (progWrap) progWrap.style.display = 'flex';
    if (progBar) progBar.style.width = `${Math.max(0, Math.min(100, Math.round(pct)))}%`;
    if (progTxt) progTxt.textContent = txt;
  };

  if (!loadMore) {
    _sequelsLastResults = [];
    _sequelsFilterMode = 'all';
    _sequelsScanState = emptySequelsState();
    if (tabsEl) tabsEl.style.display = 'none';
    if (listEl) listEl.replaceChildren();
    if (loadMoreBtn) loadMoreBtn.style.display = 'none';
  }
  if (rescanBtn) rescanBtn.disabled = true;
  if (loadMoreBtn) loadMoreBtn.disabled = true;

  const targetParents = (items || []).filter(i =>
    i && !KirokuEngine.hasManualOrigin(i) &&
    (i.status === 'Просмотрено/Прочитано' || i.status === 'Пересматриваю' || i.fav)
  );

  if (!targetParents.length) {
    if (progWrap) progWrap.style.display = 'none';
    if (summaryEl) summaryEl.textContent = 'В коллекции пока нет просмотренных, прочитанных или любимых тайтлов для проверки.';
    if (listEl) listEl.replaceChildren(el('div', 'seq-empty', 'Отметь хотя бы один тайтл как «Просмотрено/Прочитано» или «Любимое», и здесь появятся все его пропущенные продолжения.'));
    if (rescanBtn) rescanBtn.disabled = false;
    if (loadMoreBtn) loadMoreBtn.style.display = 'none';
    return;
  }

  const batchPlan = (typeof KirokuEngine !== 'undefined' && KirokuEngine.planSequelsCheckBatch)
    ? KirokuEngine.planSequelsCheckBatch({
        targetParents,
        movieOffset: loadMore ? _sequelsScanState.movieOffset : 0,
        includeAniGroups: !loadMore || !_sequelsScanState.aniGroupsScanned
      })
    : (() => {
        const aniAnime = targetParents.filter(i => i.category === 'Аниме' && (Number(i.aniId) > 0 || Number(i.mal) > 0 || Number(i.shikiId) > 0));
        const aniManga = targetParents.filter(i => (i.category === 'Манга' || i.category === 'Ранобэ') && (Number(i.aniId) > 0 || Number(i.mal) > 0 || Number(i.shikiId) > 0));
        const allMovies = targetParents.filter(i => i.category === 'Фильм' && i.tmdb);
        const offset = loadMore ? _sequelsScanState.movieOffset : 0;
        const mBatch = allMovies.slice(offset, offset + 18);
        const nextOff = offset + mBatch.length;
        return {
          aniAnimeParents: (!loadMore || !_sequelsScanState.aniGroupsScanned) ? aniAnime : [],
          aniMangaParents: (!loadMore || !_sequelsScanState.aniGroupsScanned) ? aniManga : [],
          aniAnimeTotalCount: aniAnime.length,
          aniMangaTotalCount: aniManga.length,
          allMovieParentsCount: allMovies.length,
          movieBatch: mBatch,
          movieOffset: offset,
          nextMovieOffset: nextOff,
          remainingMovies: Math.max(0, allMovies.length - nextOff),
          totalCheckable: aniAnime.length + aniManga.length + allMovies.length
        };
      })();

  const totalCheckable = batchPlan.totalCheckable;
  if (!totalCheckable) {
    if (progWrap) progWrap.style.display = 'none';
    if (summaryEl) summaryEl.textContent = `Найдено ${targetParents.length} просмотренных/любимых тайтлов, но они пока не привязаны к каталогу (AniList / Shikimori / TMDB).`;
    if (listEl) listEl.replaceChildren(el('div', 'seq-empty', 'Запусти «Данные → Навести порядок» для привязки коллекции к каталогу, после чего проверка сиквелов сможет найти все продолжения.'));
    if (rescanBtn) rescanBtn.disabled = false;
    if (loadMoreBtn) loadMoreBtn.style.display = 'none';
    return;
  }

  const getParentKey = p => (p && p.id != null)
    ? `id:${String(p.id)}`
    : `${p?.category || ''}:${p?.tmdb || p?.aniId || p?.mal || p?.shikiId || p?.title || ''}`;

  const checkedKeys = _sequelsScanState.checkedKeys;
  const relationRecords = _sequelsScanState.relationRecords;
  const checkedColIds = _sequelsScanState.checkedColIds;

  const markParentsChecked = parents => {
    (parents || []).forEach(p => {
      if (p) checkedKeys.add(getParentKey(p));
    });
  };
  const getCheckedCount = () => Math.min(totalCheckable, checkedKeys.size);
  const bumpProg = label => {
    const cnt = getCheckedCount();
    const pct = 10 + Math.round((cnt / Math.max(1, totalCheckable)) * 80);
    setProg(pct, label || `Проверено ${cnt} из ${totalCheckable}…`);
  };

  if (summaryEl) {
    summaryEl.textContent = loadMore
      ? `Проверяем следующие фильмы (${getCheckedCount()} из ${totalCheckable})…`
      : `Проверяем связи франшиз для ${totalCheckable} просмотренных и любимых тайтлов…`;
  }
  setProg(loadMore ? Math.max(10, Math.round((getCheckedCount() / Math.max(1, totalCheckable)) * 85)) : 8,
    loadMore ? `Загружаем следующую порцию фильмов…` : 'Загружаем деревья франшиз…');

  const mapAniRelNodeToCard = node => {
    const isAni = node.type === 'ANIME';
    const cat = isAni ? 'Аниме' : (node.format === 'NOVEL' ? 'Ранобэ' : 'Манга');
    const ttlObj = node.title || {};
    const main = ttlObj.english || ttlObj.romaji || ttlObj.native || '';
    return {
      aniId: Number(node.id) || 0,
      mal: Number(node.idMal) || 0,
      category: cat,
      format: node.format || '',
      status: node.status || '',
      releaseStatus: node.status || '',
      ongoing: node.status === 'RELEASING',
      upcoming: node.status === 'NOT_YET_RELEASED',
      title: main,
      titleEn: ttlObj.english || '',
      en: ttlObj.english || '',
      romaji: ttlObj.romaji || '',
      titleOrig: ttlObj.native || '',
      orig: ttlObj.native || '',
      year: node.startDate?.year ? String(node.startDate.year) : '',
      eps: Number(node.episodes || node.chapters) || 0,
      dur: Number(node.duration) || 0,
      extRating: node.averageScore ? (node.averageScore / 10).toFixed(1) : '',
      ext: node.averageScore ? (node.averageScore / 10).toFixed(1) : '',
      poster: isValidPosterUrl(node.coverImage?.large) ? node.coverImage.large : '',
      url: node.siteUrl || '',
      src: 'AniList'
    };
  };

  const scanAniBatchGroup = async (groupParents, mediaType) => {
    if (!groupParents.length || ctrl.signal.aborted) return;
    const byAniId = new Map();
    const byMalId = new Map();
    groupParents.forEach(p => {
      if (Number(p.aniId) > 0) byAniId.set(Number(p.aniId), p);
      const mid = Number(p.mal || p.shikiId) || 0;
      if (mid > 0) byMalId.set(mid, p);
    });

    const aniCoveredParentIds = new Set();
    const gqlById = `query($ids:[Int],$t:MediaType){Page(perPage:50){media(id_in:$ids,type:$t){id idMal relations{edges{relationType node{id idMal type format status startDate{year} episodes chapters duration averageScore title{romaji english native} coverImage{large} siteUrl}}}}}}`;
    const gqlByMal = `query($ids:[Int],$t:MediaType){Page(perPage:50){media(idMal_in:$ids,type:$t){id idMal relations{edges{relationType node{id idMal type format status startDate{year} episodes chapters duration averageScore title{romaji english native} coverImage{large} siteUrl}}}}}}`;

    const ingestAniMedia = mediaList => {
      (mediaList || []).forEach(m => {
        const parent = byAniId.get(Number(m.id)) || byMalId.get(Number(m.idMal));
        if (!parent) return;
        aniCoveredParentIds.add(String(parent.id));
        (m.relations?.edges || []).forEach(edge => {
          if (edge?.relationType === 'SEQUEL' && edge.node) {
            relationRecords.push({
              parentItem: parent,
              relationType: 'SEQUEL',
              node: mapAniRelNodeToCard(edge.node)
            });
          }
        });
      });
    };

    if (!isAniListBlockedNow()) {
      const aniIds = [...byAniId.keys()];
      for (let i = 0; i < aniIds.length; i += 40) {
        if (ctrl.signal.aborted) return;
        const slice = aniIds.slice(i, i + 40);
        try {
          const j = await fetchAniListGraphQL(gqlById, { ids: slice, t: mediaType }, 4500, ctrl.signal);
          ingestAniMedia(j?.data?.Page?.media);
        } catch (e) {}
        markParentsChecked(slice.map(id => byAniId.get(id)));
        bumpProg(`Проверяем ${mediaType === 'ANIME' ? 'аниме' : 'мангу и ранобэ'} (${getCheckedCount()} из ${totalCheckable})…`);
      }

      const remainingMalParents = groupParents
        .filter(p => !aniCoveredParentIds.has(String(p.id)) && (Number(p.mal || p.shikiId) > 0));
      const uniqMal = [...new Set(remainingMalParents.map(p => Number(p.mal || p.shikiId)))];
      for (let i = 0; i < uniqMal.length; i += 40) {
        if (ctrl.signal.aborted) return;
        const slice = uniqMal.slice(i, i + 40);
        try {
          const j = await fetchAniListGraphQL(gqlByMal, { ids: slice, t: mediaType }, 4500, ctrl.signal);
          ingestAniMedia(j?.data?.Page?.media);
        } catch (e) {}
        markParentsChecked(slice.map(id => byMalId.get(id)));
        bumpProg(`Проверяем ${mediaType === 'ANIME' ? 'аниме' : 'мангу и ранобэ'} (${getCheckedCount()} из ${totalCheckable})…`);
      }
    }

    // Shikimori GraphQL fallback для тех, кто не нашёлся в AniList (или если AniList недоступен)
    const missedForShiki = groupParents.filter(p => !aniCoveredParentIds.has(String(p.id)) && (Number(p.mal || p.shikiId) > 0));
    if (missedForShiki.length && !ctrl.signal.aborted && !(typeof isShikiGraphQLBlockedNow === 'function' && isShikiGraphQLBlockedNow())) {
      const shField = mediaType === 'ANIME' ? 'animes' : 'mangas';
      const shQ = `query($ids:String,$limit:PositiveInt){${shField}(ids:$ids,limit:$limit){id malId related{relationKind anime{id malId name russian kind status episodes episodesAired duration score airedOn{year} poster{mainUrl originalUrl}} manga{id malId name russian kind status chapters score airedOn{year} poster{mainUrl originalUrl}}}}}`;
      const uniqShIds = [...new Set(missedForShiki.map(p => Number(p.mal || p.shikiId)))];
      for (let i = 0; i < uniqShIds.length; i += 35) {
        if (ctrl.signal.aborted) return;
        const slice = uniqShIds.slice(i, i + 35);
        try {
          const data = await shikiGraphQL(shQ, { ids: slice.join(','), limit: slice.length }, ctrl.signal);
          (data?.[shField] || []).forEach(node => {
            const parent = byMalId.get(Number(node.malId || node.id));
            if (!parent) return;
            (node.related || []).forEach(rel => {
              const rk = String(rel.relationKind || '').toLowerCase();
              if (rk !== 'sequel') return;
              const obj = rel.anime || rel.manga;
              if (!obj) return;
              const isRelAni = Boolean(rel.anime);
              const knd = String(obj.kind || '').toLowerCase();
              const fmt = knd === 'movie' ? 'MOVIE' : knd === 'ova' ? 'OVA' : knd === 'ona' ? 'ONA' : knd === 'special' ? 'SPECIAL' : (knd === 'light_novel' || knd === 'novel') ? 'NOVEL' : (isRelAni ? 'TV' : 'MANGA');
              const cat = isRelAni ? 'Аниме' : (fmt === 'NOVEL' ? 'Ранобэ' : 'Манга');
              const st = obj.status === 'ongoing' ? 'RELEASING' : obj.status === 'anons' ? 'NOT_YET_RELEASED' : 'FINISHED';
              relationRecords.push({
                parentItem: parent,
                relationType: 'SEQUEL',
                node: {
                  aniId: 0,
                  mal: Number(obj.malId || obj.id) || 0,
                  shikiId: Number(obj.id || obj.malId) || 0,
                  category: cat,
                  format: fmt,
                  status: st,
                  releaseStatus: st,
                  ongoing: st === 'RELEASING',
                  upcoming: st === 'NOT_YET_RELEASED',
                  title: obj.russian || obj.name || '',
                  titleEn: obj.name || '',
                  en: obj.name || '',
                  year: obj.airedOn?.year ? String(obj.airedOn.year) : '',
                  eps: Number(obj.episodes || obj.chapters || obj.episodesAired) || 0,
                  airedEps: Number(obj.episodesAired) || 0,
                  dur: Number(obj.duration) || 0,
                  extRating: obj.score && Number(obj.score) > 0 ? Number(obj.score).toFixed(1) : '',
                  ext: obj.score && Number(obj.score) > 0 ? Number(obj.score).toFixed(1) : '',
                  poster: typeof pickShikiGraphQLPoster === 'function' ? pickShikiGraphQLPoster(obj.poster) : (obj.poster?.originalUrl || obj.poster?.mainUrl || ''),
                  src: 'Shikimori'
                }
              });
            });
          });
        } catch (e) {}
        markParentsChecked(slice.map(id => byMalId.get(id)));
        bumpProg(`Проверяем через Shikimori (${getCheckedCount()} из ${totalCheckable})…`);
      }
    }
    if (!ctrl.signal.aborted) {
      markParentsChecked(groupParents);
    }
  };

  try {
    if (batchPlan.aniAnimeParents.length || batchPlan.aniMangaParents.length) {
      await scanAniBatchGroup(batchPlan.aniAnimeParents, 'ANIME');
      await scanAniBatchGroup(batchPlan.aniMangaParents, 'MANGA');
      if (!ctrl.signal.aborted) {
        _sequelsScanState.aniGroupsScanned = true;
      }
    }

    // Проверка кинофраншиз (TMDB collections) для завершённых/любимых фильмов порциями
    let moviesScannedInBatch = 0;
    if (batchPlan.movieBatch.length && !ctrl.signal.aborted) {
      const key = getActiveTmdbKey();
      for (let i = 0; i < batchPlan.movieBatch.length; i += 3) {
        if (ctrl.signal.aborted) break;
        const chunk = batchPlan.movieBatch.slice(i, i + 3);
        await Promise.all(chunk.map(async mv => {
          try {
            const d = await fetchTmdbJson(`https://api.themoviedb.org/3/movie/${mv.tmdb}?api_key=${key}&language=ru-RU`, 4000);
            const colId = d?.belongs_to_collection?.id;
            if (!colId || checkedColIds.has(colId)) return;
            checkedColIds.add(colId);
            const colData = await fetchTmdbJson(`https://api.themoviedb.org/3/collection/${colId}?api_key=${key}&language=ru-RU`, 4000);
            const baseDate = String(d.release_date || `${mv.year || '0000'}-01-01`);
            (colData?.parts || []).forEach(part => {
              if (!part || String(part.id) === String(mv.tmdb)) return;
              const pDate = String(part.release_date || '');
              const isLater = pDate ? (pDate > baseDate) : true;
              if (!isLater) return;
              const yr = pDate ? Number(pDate.slice(0, 4)) : 0;
              const isFuture = !pDate || pDate > new Date().toISOString().slice(0, 10);
              const anime = KirokuEngine.normalizeTmdbSeriesMetadata(part, 'movie').isTmdbAnime;
              relationRecords.push({
                parentItem: mv,
                relationType: 'tmdb_collection_sequel',
                node: {
                  tmdb: anime ? 'movie/' + part.id : String(part.id),
                  ...(anime ? { isTmdbAnime:true } : {}),
                  category: 'Фильм',
                  format: 'MOVIE',
                  status: isFuture ? 'NOT_YET_RELEASED' : 'FINISHED',
                  releaseStatus: isFuture ? 'NOT_YET_RELEASED' : 'FINISHED',
                  upcoming: isFuture,
                  title: part.title || part.original_title || '',
                  titleOrig: part.original_title || '',
                  orig: part.original_title || '',
                  year: yr ? String(yr) : '',
                  dur: anime ? Number(part.runtime) || 0 : 110,
                  extRating: part.vote_average > 0 ? Number(part.vote_average).toFixed(1) : '',
                  ext: part.vote_average > 0 ? Number(part.vote_average).toFixed(1) : '',
                  poster: part.poster_path ? 'https://image.tmdb.org/t/p/w500' + part.poster_path : '',
                  url: 'https://www.themoviedb.org/movie/' + part.id,
                  src: 'TMDB'
                }
              });
            });
          } catch (e) {}
        }));
        moviesScannedInBatch += chunk.length;
        markParentsChecked(chunk);
        bumpProg(`Проверяем сиквелы фильмов (${getCheckedCount()} из ${totalCheckable})…`);
      }
    }
    if (_sequelsScanAbort !== ctrl) return;
    _sequelsScanState.movieOffset = batchPlan.movieOffset + moviesScannedInBatch;

    let missing = (typeof KirokuEngine !== 'undefined' && KirokuEngine.extractMissingSequels)
      ? KirokuEngine.extractMissingSequels(targetParents, relationRecords, node => !!has(node))
      : [];

    // Подтягиваем русские названия для найденных сиквелов с AniList
    if (missing.length && !ctrl.signal.aborted && typeof ruTitles === 'function') {
      setProg(94, 'Подбираем русские названия для найденных сиквелов…');
      try {
        const animeMals = missing.filter(x => x.category === 'Аниме' && x.mal > 0 && !hasRu(x.title)).map(x => x.mal);
        const mangaMals = missing.filter(x => (x.category === 'Манга' || x.category === 'Ранобэ') && x.mal > 0 && !hasRu(x.title)).map(x => x.mal);
        const [ruAni, ruMan] = await Promise.all([
          animeMals.length ? ruTitles('animes', animeMals).catch(() => ({})) : Promise.resolve({}),
          mangaMals.length ? ruTitles('mangas', mangaMals).catch(() => ({})) : Promise.resolve({})
        ]);
        missing.forEach(x => {
          const ruName = x.category === 'Аниме' ? ruAni[x.mal] : ruMan[x.mal];
          if (ruName) x.title = ruName;
        });
      } catch (e) {}
    }

    if (_sequelsScanAbort !== ctrl) return;
    if (missing.some(KirokuEngine.isAnimeRecord)) {
      missing = collapseAnimeCards(missing).filter(it => !KirokuEngine.isAnimeRecord(it) || !has(it));
    }
    _sequelsLastResults = missing;

    const checkedTotal = getCheckedCount();
    const remainingMovies = Math.max(0, batchPlan.allMovieParentsCount - _sequelsScanState.movieOffset);
    const summaryInfo = (typeof KirokuEngine !== 'undefined' && KirokuEngine.formatSequelsScanSummary)
      ? KirokuEngine.formatSequelsScanSummary({
          checkedCount: checkedTotal,
          totalCheckable,
          foundCount: missing.length,
          remainingCount: remainingMovies,
          aborted: ctrl.signal.aborted
        })
      : {
          hasMore: remainingMovies > 0,
          summaryText: `Проверено ${checkedTotal} из ${totalCheckable}. Найдено пропущенных продолжений: ${missing.length}.`,
          loadMoreLabel: remainingMovies > 0 ? `Проверить ещё (${Math.min(18, remainingMovies)} из ${remainingMovies})` : ''
        };

    if (summaryEl) {
      summaryEl.textContent = summaryInfo.summaryText;
    }
    if (loadMoreBtn) {
      if (summaryInfo.hasMore) {
        loadMoreBtn.style.display = '';
        loadMoreBtn.textContent = summaryInfo.loadMoreLabel || 'Проверить ещё';
      } else {
        loadMoreBtn.style.display = 'none';
      }
    }
    renderSequelsListUI();
  } finally {
    if (_sequelsScanAbort === ctrl) _sequelsScanAbort = null;
    if (progWrap) progWrap.style.display = 'none';
    if (rescanBtn) rescanBtn.disabled = false;
    if (loadMoreBtn) loadMoreBtn.disabled = false;
  }
}

function openSequelsCheckModal() {
  $('colMorePop')?.classList.remove('open');
  $('hybMorePop')?.classList.remove('open');
  const m = $('sequelsModal');
  if (!m) return;
  m.style.display = 'flex';
  runSequelsCheckScan({ loadMore: false });
}
window.openSequelsCheckModal = openSequelsCheckModal;
window.runSequelsCheckScan = runSequelsCheckScan;

if ($('checkSequelsBtn')) $('checkSequelsBtn').onclick = openSequelsCheckModal;
if ($('profCheckSequelsBtn')) $('profCheckSequelsBtn').onclick = openSequelsCheckModal;
if ($('sequelsRescanBtn')) $('sequelsRescanBtn').onclick = () => runSequelsCheckScan({ loadMore: false });
if ($('sequelsLoadMoreBtn')) $('sequelsLoadMoreBtn').onclick = () => runSequelsCheckScan({ loadMore: true });
if ($('sequelsStopBtn')) $('sequelsStopBtn').onclick = () => {
  if (_sequelsScanAbort) {
    try { _sequelsScanAbort.abort(); } catch (e) {}
  }
};
if ($('sequelsTabs')) {
  $('sequelsTabs').onclick = e => {
    const btn = e.target.closest('button[data-sf]');
    if (!btn) return;
    _sequelsFilterMode = btn.dataset.sf || 'all';
    renderSequelsListUI();
  };
}
