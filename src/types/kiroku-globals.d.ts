// Ambient declarations for Kirokucho browser runtime globals and cross-module boundaries
// used by client JS files checked via // @ts-check.

declare const KirokuEngine: Record<string, any> & {
  createCollectionSearch: (query: string) => (item: Record<string, unknown>) => boolean;
  tabSnapshotMatches: (item: Record<string, unknown>, previous: Record<string, unknown>) => boolean;
  TMDB_IMAGE_MIRROR_HOSTS?: string[];
  SYSTEM_MANUAL_LIST_KEY?: string;
  DEFAULT_MANUAL_LIST_NAME?: string;
  createHostCircuitBreaker?: (opts?: any) => {
    canTry: (host: string, nowMs?: number) => boolean;
    recordFailure: (host: string, opts?: any) => { blocked: boolean; blockedUntil?: number; failures?: number };
    recordSuccess: (host: string) => void;
    getState: (host: string, nowMs?: number) => { blocked: boolean; failures?: number; remainingMs?: number };
    reset: (host?: string) => void;
  };
  buildTmdbPosterMirrorUrls?: (rawUrl: string, preferredHost?: string) => string[];
  buildProxyFallbackPosterUrl?: (rawUrl: string, opts?: any) => string;
  isManualTitleItem?: (item: any) => boolean;
  hasManualOrigin: (item: any) => boolean;
  reviewCollectionOrigins: (list: any[], snapshots?: any[][]) => Array<{
    item: any; group: string; source: string; ids: string[]; previousTitle: string;
  }>;
  makeManualTitle: (item: any) => any;
  resolveManualListName?: (profObj?: any) => string;
  isSystemManualListRef?: (val: any, profObj?: any) => boolean;
  stripSystemManualListFromUserLists?: (lists: any, profObj?: any) => string[];
  itemMatchesListFilter?: (item: any, filterVal: any, profObj?: any) => boolean;
  orderCustomListsForDisplay?: (customLists: any, itemLists: any, sysKey?: string, sysName?: string) => Array<[string, string]>;
  filterAndListCollections?: (allFolders: any, itemLists: any, query: any, countsMap: any, opts?: any) => {
    totalCount: number;
    query: string;
    canCreateNew: boolean;
    items: Array<{
      name: string;
      key: string;
      inList: boolean;
      count: number;
      isSystem: boolean;
      locked: boolean;
    }>;
  };
  resolveDisplayFormatLabel?: (item: any, formatRuMap?: Record<string, string>) => string;
  isReadCategory?: (cat: any) => boolean;
  getStatusLabelForCategory?: (status: any, cat: any) => string;
  normalizeLocalSaveOptions?: (optsOrForceEmpty?: boolean | { forceEmpty?: boolean; allowSafetyShrink?: boolean }) => {
    forceEmpty: boolean;
    allowSafetyShrink: boolean;
  };
  pickFresherLocalItems?: (opts: any) => { items: any[]; source?: string };
  isRasterBase64DataUrl?: (val: any, minLength?: number) => boolean;
  parseBase64ImageDataUrl?: (dataUrl: string) => { mimeType: string; ext: string; base64Body: string; estimatedBytes: number } | null;
  computeMediaFingerprintHex?: (rawStr: string) => string;
  buildFirebaseStorageMediaPath?: (opts: any) => string;
  buildFirebaseStorageDownloadUrl?: (bucket: string, objectPath: string, downloadToken?: string) => string;
  extractFirebaseStorageObjectPath?: (rawUrl: string, expectedBucket?: string) => { bucket: string; path: string } | null;
  collectOwnedFirebaseStoragePaths?: (itemsList: any[], profObj: any, uid: string, expectedBucket?: string) => string[];
  collectSupersededStorageUrls?: (prevUrls: any[], activeUrls: any[], uid: string, expectedBucket?: string) => string[];
  decodeBase64BodyToUint8Array?: (base64Body: string) => Uint8Array;
  extractStorageDownloadUrlFromMeta?: (meta: any, fallbackBucket: string, fallbackPath: string) => string;
  collectBase64MediaUploadTasks?: (itemsList: any[], minLength?: number) => any[];
  applyUploadedMediaUrlToItems?: (task: any, uploadedUrl: string, liveById?: Map<string, any> | null, minLength?: number) => void;
  collectItemsWithRasterBase64Media?: (itemsList: any[], minLength?: number) => any[];
  countDirtyItemsPure?: (list: any[]) => number;
  buildSyncIndicatorRenderSignature?: (uiState: any) => string;
  resolveCloudStatusBannerState?: (opts: any) => {
    visible: boolean;
    mode: string;
    dismissKey: string;
    title: string;
    desc: string;
    showFlush: boolean;
    showRetry: boolean;
    showBackup: boolean;
    showDismiss: boolean;
    renderSig: string;
  };
  resolveMassReplaceAvailability?: (params?: any) => {
    available: boolean;
    reasonCode: string;
    shortReason: string;
    title: string;
    message: string;
    toastMessage: string;
    canDownloadCopy: boolean;
    downloadLabel: string;
  };
  TMDB_MIRROR_PERSIST_TTL_MS?: number;
  TMDB_MIRROR_FAIL_COOLDOWN_MS?: number;
  describeTmdbMirrorInfo?: (routeId: string, proxyOrigin?: string) => {
    id: string;
    kind: string;
    official: boolean;
    label: string;
    host: string;
  };
  parseRememberedTmdbMirrorEntry?: (rawVal: any, allowedIds?: any, opts?: any) => {
    id: string;
    kind: string;
    latencyMs: number;
    updatedAt: number;
    label: string;
  } | null;
  serializeRememberedTmdbMirrorEntry?: (entry: any, nowMs?: number) => string;
  createTmdbMirrorHealthMonitor?: (opts?: any) => {
    setRoutes: (routesList: any[]) => void;
    setPreferredId: (id: string, meta?: any) => void;
    chooseBestWorkingId: (nowMs?: number) => string;
    recordSuccess: (id: string, latencyMs?: number, nowMs?: number, recOpts?: any) => any;
    recordFailure: (id: string, errorMsg?: string, nowMs?: number, customCooldownMs?: number) => any;
    getSummary: (nowMs?: number) => any;
  };
  formatTmdbMirrorDiagnosticsSummaryRu?: (apiSummary: any, imgSummary: any) => {
    ok: boolean;
    imgOk: boolean;
    warnOnlyUnofficial: boolean;
    statusBadge: string;
    shortDetail: string;
    noteText: string;
  };
  INITIAL_CLOUD_RETRY_DELAYS_MS?: readonly number[];
  DEFAULT_CLOUD_QUOTA_COOLDOWN_MIN?: number;
  DEFAULT_CLOUD_QUOTA_COOLDOWN_MS?: number;
  DEFAULT_CLOUD_QUOTA_RESET_HOUR_MSK?: number;
  CLOUD_RETRY_SETTINGS_STORAGE_KEY?: string;
  normalizeCloudRetryDelaysMs?: (rawInput: any, fallbackDelays?: readonly number[]) => number[];
  formatRetryDelaysSecondsText?: (delaysMs?: any) => string;
  normalizeCloudRetrySettings?: (raw?: any) => {
    initialRetryDelaysMs: number[];
    retryDelaysSecText: string;
    quotaCooldownMinutes: number;
    quotaCooldownMs: number;
    waitUntilResetHour: boolean;
    resetHourMode: 'pacific' | 'msk';
    resetHourMsk: number;
    updatedAt: number;
  };
  formatUtcPlus3ClockLabel?: (tsMs: number) => string;
  computeNextFirestoreQuotaResetMs?: (opts?: any) => {
    resetAtMs: number;
    resetHourMode: 'pacific' | 'msk';
    resetHourMsk: number;
    labelMsk: string;
  };
  resolveQuotaBlockedUntilMs?: (opts?: any) => {
    blockedUntilMs: number;
    mode: 'until_reset' | 'cooldown';
    resetAtMs: number;
    labelMsk: string;
    cooldownMs: number;
  };
  resolveActiveCloudRetryConfig?: (readStorageFn?: any, defaults?: any) => {
    initialRetryDelaysMs: number[];
    retryDelaysSecText: string;
    quotaCooldownMinutes: number;
    quotaCooldownMs: number;
    waitUntilResetHour: boolean;
    resetHourMode: 'pacific' | 'msk';
    resetHourMsk: number;
    updatedAt: number;
  };
  transliterateRuToLatVariants?: (rawText: string) => string[];
  buildFuzzySearchProbeTerms?: (rawQuery: string, opts?: any) => {
    exactVariants: string[];
    fuzzyProbes: string[];
    latProbes: string[];
  };
  computePhoneticEditSimilarity?: (rawA: string, rawB: string) => number;
  scoreFuzzyQueryMatch?: (rawQuery: string, rawCandidates: string | string[]) => {
    score: number;
    matchedName: string;
    isExact: boolean;
    isPrefix: boolean;
    isFuzzy: boolean;
  };
  rankCatalogCharacterMatches?: (candidates: any[], rawQuery: string, opts?: any) => any[];
  buildDidYouMeanSuggestions?: (opts: any) => any[];
  mergeCatalogCharacterLists?: (primaryItems: any[], extraRoles: any[], opts?: any) => any[];
  classifyFranchiseRelationMediaBucket?: (entry: any) => 'anime' | 'manga' | 'other';
  partitionFranchiseRelations?: (edges: any[], opts?: any) => {
    hasSplit: boolean;
    isTvSeasons: boolean;
    anime: Array<{ edge: any; stepNumber: number; bucket: string }>;
    manga: Array<{ edge: any; stepNumber: number; bucket: string }>;
    other: Array<{ edge: any; stepNumber: number; bucket: string }>;
    animeCount: number;
    mangaCount: number;
    otherCount: number;
    totalCount: number;
    animeTabLabel: string;
    animeSectionTitle: string;
    mangaTabLabel: string;
    mangaSectionTitle: string;
    hasNovel: boolean;
    hasNonNovelManga: boolean;
    defaultTab: string;
    tabs: Array<{ key: string; label: string; icon: string; count: number }>;
  };
  partitionFranchisePartsForModal?: (parts: any[], opts?: any) => {
    hasSplit: boolean;
    animeEntries: Array<{ item: any; stepNumber: number; bucket: string }>;
    mangaEntries: Array<{ item: any; stepNumber: number; bucket: string }>;
    screenEntries: Array<{ item: any; stepNumber: number; bucket: string }>;
    animeSectionTitle: string;
    mangaSectionTitle: string;
    screenSectionTitle: string;
    mangaTabLabel: string;
    modalKicker: string;
    defaultTab: string;
    tabs: Array<{ key: string; label: string; icon: string; count: number }>;
    totalCount: number;
  };
  extractShikimoriFranchiseTargets?: (shNode: any, seedEdges?: any[]) => {
    slugs: string[];
    primarySlug: string;
    animeSlug: string;
    mangaSlug: string;
    fallbackAnimeMalId: number;
    fallbackMangaMalId: number;
  };
  mergeFranchiseRelationEdges?: (primaryEdges: any[], universeEdges: any[], opts?: any) => any[];
};

interface Window {
  getCloudRetrySettings?: () => {
    initialRetryDelaysMs: number[];
    retryDelaysSecText: string;
    quotaCooldownMinutes: number;
    quotaCooldownMs: number;
    waitUntilResetHour: boolean;
    resetHourMode: 'pacific' | 'msk';
    resetHourMsk: number;
    updatedAt: number;
  };
  setCloudRetrySettings?: (raw: any, opts?: any) => any;
  resetCloudRetrySettings?: () => any;
  __FIREBASE_CONFIG__?: {
    apiKey: string;
    authDomain?: string;
    projectId: string;
    storageBucket?: string;
    messagingSenderId?: string;
    appId?: string;
  };
  __FIREBASE_OFFLINE_FALLBACK?: boolean;
  __appCheckReady?: Promise<unknown>;
  __getAppCheckToken?: (force: boolean) => Promise<{token: string}>;
  __initFirebaseAppCheck?: (app: any) => Promise<any>;
  _hostCircuitBreaker?: any;
  KirokuEngine?: typeof KirokuEngine;
  startApp?: () => void;
  refreshDataModalTimestamps?: () => void;
  scheduleWeeklyBackupCheck?: (delayMs?: number) => void;
  hasQueuedLocalWrite?: () => boolean;
  coordinateLocalSave?: (write: (stamp?: number) => boolean | Promise<boolean | undefined> | undefined, closing: boolean) => boolean | Promise<boolean | undefined> | undefined;
  getAccountDeletionStage?: (uid: string) => '' | 'documents' | 'files' | 'account';
  deleteAllUserFirebaseStorageObjects?: (uid: string) => Promise<number>;
  purgeUserLocalCaches?: (uid: string) => Promise<boolean>;
  invalidateDirtyItemsCache?: () => void;
  _tmdbApiMirrorMonitor?: any;
  _tmdbImgMirrorMonitor?: any;
  probeTmdbMirrorsHealth?: (opts?: any) => Promise<{ apiSummary: any; imgSummary: any }>;
  probeTmdbImageMirrorsHealth?: (opts?: any) => Promise<any>;
  getTmdbMirrorsStatusSummary?: () => { apiSummary: any; imgSummary: any };
}

// Firebase SDK globals assigned dynamically onto window by index.html bootstrap
declare function initializeApp(config: any): any;
declare function getAuth(app?: any): any;
declare function getFirestore(app?: any): any;
declare function initializeFirestore(app: any, settings: any): any;
declare function memoryLocalCache(): any;
declare const GoogleAuthProvider: {
  new (): { setCustomParameters: (params: Record<string, any>) => void };
};

// Cross-module functions defined in app_sync.js / app_cloud.js / app_collection.js / app_modals.js / app_catalog.js / app.js
declare function _jikanJson(url: string, timeoutMs?: number, opts?: { priority?: string, signal?: AbortSignal }): Promise<any>;
declare function fetchTmdbJson(url: string, timeoutMs?: number, retried?: boolean, signal?: AbortSignal | null, deadline?: number): Promise<any>;
declare function getActiveTmdbKey(): string;
declare function hideModalElement(el: HTMLElement | null, fromPopState?: boolean): void;
declare function hasExternalCatalogId(item: any): boolean;
declare function same(a: any, b: any): boolean;
declare function getCatalogLookupIndex(forceRebuild?: boolean): unknown;
declare function findInCollectionWithIndex(item: any, index: unknown): any;
declare function toast(msg: string, isErr?: boolean, act?: { label: string; fn: () => void } | null): void;
declare function quickAdd(item: any, status?: string): Promise<any>;
declare function previewJsonBackup(raw: Record<string, unknown>, fingerprint: string): Promise<void>;
declare function previewAndExecuteImport(
  rows: Record<string, unknown>[], sourceName: string, fingerprint?: string, replaceAll?: boolean,
  profile?: Record<string, unknown> | null, info?: Record<string, unknown>
): Promise<void>;
declare function cloudSave(item: Record<string, unknown>): Promise<boolean | void>;
declare function profCloud(onlyWatchingCheck?: boolean): Promise<boolean>;
declare function refreshLists(): void;
declare function renderMyListsFolderBlock(): void;
declare function refresh(opts?: any): void;
declare function born(item: any): number;
