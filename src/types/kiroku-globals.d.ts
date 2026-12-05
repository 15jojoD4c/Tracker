// Ambient declarations for Kirokucho browser runtime globals and cross-module boundaries
// used by client JS files checked via // @ts-check.

declare const KirokuEngine: Record<string, any> & {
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
  resolveAddModalReturnTarget?: (...args: any[]) => any;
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
};

interface Window {
  __FIREBASE_CONFIG__?: {
    apiKey: string;
    authDomain?: string;
    projectId: string;
    storageBucket?: string;
    messagingSenderId?: string;
    appId?: string;
  };
  __FIREBASE_OFFLINE_FALLBACK?: boolean;
  __initFirebaseAppCheck?: (app: any) => Promise<any>;
  _hostCircuitBreaker?: any;
  KirokuEngine?: typeof KirokuEngine;
  startApp?: () => void;
  refreshDataModalTimestamps?: () => void;
  scheduleWeeklyBackupCheck?: (delayMs?: number) => void;
  deleteAllUserFirebaseStorageObjects?: (uid: string, itemsList?: any[], profObj?: any) => Promise<number>;
  invalidateDirtyItemsCache?: () => void;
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

// Cross-module functions defined in app_cloud.js / app_collection.js / app_modals.js / app_catalog.js / app.js
declare function _jikanJson(url: string, timeoutMs?: number): Promise<any>;
declare function fetchTmdbJson(url: string, timeoutMs?: number): Promise<any>;
declare function getActiveTmdbKey(): string;
declare function hideModalElement(el: HTMLElement | null): void;
declare function hasExternalCatalogId(item: any): boolean;
declare function same(a: any, b: any): boolean;
declare function toast(msg: string, isErr?: boolean, act?: { label: string; fn: () => void } | null): void;
declare function quickAdd(item: any, status?: string): Promise<any>;
declare function cloudSave(item: any, opts?: any): void;
declare function profCloud(skipCustomLists?: boolean): void;
declare function refreshLists(): void;
declare function renderMyListsFolderBlock(): void;
declare function refresh(opts?: any): void;
declare function born(item: any): number;
