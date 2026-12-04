import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENGINE_SRC = fs.readFileSync(path.join(REPO_ROOT, 'kiroku_engine.js'), 'utf8');
const CLOUD_SRC = fs.readFileSync(path.join(REPO_ROOT, 'app_cloud.js'), 'utf8');

function deepClone<T>(val: T): T {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  return JSON.parse(JSON.stringify(val));
}

function makeFirestoreErr(code: string, message?: string): Error & { code: string } {
  const err = new Error(message || code) as Error & { code: string };
  err.code = code;
  return err;
}

function encodeRestValue(val: any): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(encodeRestValue) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = encodeRestValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeRestDoc(projectId: string, docId: string, data: Record<string, any>) {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (v !== undefined) fields[k] = encodeRestValue(v);
  }
  return {
    name: `projects/${projectId}/databases/(default)/documents/items/${docId}`,
    fields,
  };
}

interface MockFirestoreFaults {
  forceFromCacheReads: boolean;
  failReadCode: string;
  failReadOnceCode: string;
  failReadDocIds: Set<string>;
  failWriteCode: string;
  failWriteOnceCode: string;
  failChunkWriteCode: string;
  failQueryCode: string;
  restStatusOverride: number | null;
}

interface SharedStorageBackend {
  localStorageMap: Map<string, string>;
  idbMap: Map<string, any>;
}

interface SharedServerBackend {
  serverDocs: Map<string, Record<string, any>>;
}

function createSharedServer(initialDocs: Record<string, Record<string, any>> = {}): SharedServerBackend {
  const serverDocs = new Map<string, Record<string, any>>();
  for (const [id, data] of Object.entries(initialDocs)) {
    serverDocs.set(id, deepClone(data));
  }
  return { serverDocs };
}

function createSharedStorage(): SharedStorageBackend {
  return {
    localStorageMap: new Map<string, string>(),
    idbMap: new Map<string, any>(),
  };
}

interface CloudHarnessOptions {
  server?: SharedServerBackend;
  storage?: SharedStorageBackend;
  online?: boolean;
  offlineFallback?: boolean;
  uid?: string;
  email?: string;
  displayName?: string;
  signedIn?: boolean;
  localModeBoot?: boolean;
  projectId?: string;
}

function createCloudTestHarness(opts: CloudHarnessOptions = {}) {
  const server = opts.server || createSharedServer();
  const storage = opts.storage || createSharedStorage();
  const cacheDocs = new Map<string, Record<string, any>>();
  for (const [id, docData] of server.serverDocs.entries()) {
    cacheDocs.set(id, deepClone(docData));
  }

  const state = {
    online: opts.online !== undefined ? opts.online : true,
    offlineFallback: Boolean(opts.offlineFallback),
    networkEnabled: true,
    idTokenVersion: 1,
    refreshTokenCount: 0,
    signOutCount: 0,
    toasts: [] as Array<{ msg: string; err: boolean }>,
    readLog: [] as Array<{ op: string; id: string; forceServer: boolean }>,
    writeLog: [] as Array<{ op: string; id: string }>,
    restLog: [] as Array<{ url: string; status: number }>,
  };

  const faults: MockFirestoreFaults = {
    forceFromCacheReads: false,
    failReadCode: '',
    failReadOnceCode: '',
    failReadDocIds: new Set<string>(),
    failWriteCode: '',
    failWriteOnceCode: '',
    failChunkWriteCode: '',
    failQueryCode: '',
    restStatusOverride: null,
  };

  const snapshotListeners = new Map<string, Set<{ onNext: (snap: any) => void; onError: (err: any) => void }>>();
  const activeTimers = new Set<ReturnType<typeof setTimeout>>();

  const trackedSetTimeout = (fn: (...args: any[]) => void, ms?: number, ...args: any[]) => {
    const id = setTimeout(() => {
      activeTimers.delete(id);
      fn(...args);
    }, ms);
    activeTimers.add(id);
    return id;
  };
  const trackedClearTimeout = (id: any) => {
    if (id) {
      activeTimers.delete(id);
      clearTimeout(id);
    }
  };

  const projectId = opts.projectId || 'kirokucho-test-proj';

  let currentAuthUser: any = opts.signedIn === false
    ? null
    : {
        uid: opts.uid || 'user_test_1',
        email: opts.email || 'tester@example.com',
        displayName: opts.displayName || 'Tester',
        photoURL: '',
        metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
        getIdToken: async (forceRefresh = false) => {
          if (forceRefresh) state.refreshTokenCount++;
          return `mock-token-${currentAuthUser?.uid || 'anon'}-v${state.idTokenVersion + (forceRefresh ? 1 : 0)}`;
        },
      };

  const makeSnap = (id: string, data: Record<string, any> | undefined, fromCache: boolean, hasPendingWrites = false) => ({
    id,
    exists: () => data !== undefined,
    data: () => (data !== undefined ? deepClone(data) : undefined),
    metadata: { fromCache, hasPendingWrites },
  });

  const emitSnapshotForDoc = (docId: string, fromCache = false) => {
    const subs = snapshotListeners.get(docId);
    if (!subs || subs.size === 0) return;
    const store = fromCache ? cacheDocs : server.serverDocs;
    const snap = makeSnap(docId, store.get(docId), fromCache, false);
    for (const sub of [...subs]) {
      try {
        sub.onNext(snap);
      } catch {}
    }
  };

  const consumeOneShotFault = (key: 'failReadOnceCode' | 'failWriteOnceCode') => {
    const c = faults[key];
    if (c) faults[key] = '';
    return c;
  };

  const mergeDocData = (existing: Record<string, any> | undefined, incoming: Record<string, any>, merge = false) => {
    const next = merge && existing ? deepClone(existing) : {};
    for (const [k, v] of Object.entries(incoming || {})) {
      if (v !== undefined) next[k] = deepClone(v);
    }
    return next;
  };

  const checkWriteFaults = (docIds: string[]) => {
    if (!state.online || !state.networkEnabled || state.offlineFallback) {
      throw makeFirestoreErr('unavailable', 'Client is offline');
    }
    const onceCode = consumeOneShotFault('failWriteOnceCode');
    if (onceCode) throw makeFirestoreErr(onceCode, `Simulated write error: ${onceCode}`);
    if (faults.failWriteCode) {
      throw makeFirestoreErr(faults.failWriteCode, `Simulated write error: ${faults.failWriteCode}`);
    }
    if (faults.failChunkWriteCode && docIds.some(id => id.includes('_col_'))) {
      throw makeFirestoreErr(faults.failChunkWriteCode, `Simulated chunk write error: ${faults.failChunkWriteCode}`);
    }
  };

  const checkServerReadFault = (docId = '') => {
    if (docId && faults.failReadDocIds.has(docId)) {
      throw makeFirestoreErr('unavailable', `Forced read error for ${docId}`);
    }
    const onceCode = consumeOneShotFault('failReadOnceCode');
    if (onceCode) throw makeFirestoreErr(onceCode, `Simulated read error: ${onceCode}`);
    if (faults.failReadCode) {
      throw makeFirestoreErr(faults.failReadCode, `Simulated read error: ${faults.failReadCode}`);
    }
  };

  const firestoreApi = {
    db: { __mockDb: true },
    doc: (_db: any, col: string, id: string) => ({ col, id: String(id), path: `${col}/${id}` }),
    collection: (_db: any, col: string) => ({ col: String(col) }),
    where: (field: string, op: string, value: any) => ({ type: 'where', field, op, value }),
    query: (colRef: any, ...constraints: any[]) => ({ colRef, constraints }),

    getDocFromServer: async (docRef: any) => {
      state.readLog.push({ op: 'getDocFromServer', id: docRef.id, forceServer: true });
      if (!state.online || !state.networkEnabled || state.offlineFallback) {
        throw makeFirestoreErr('unavailable', 'Failed to get document because the client is offline');
      }
      checkServerReadFault(docRef.id);
      if (faults.forceFromCacheReads) {
        return makeSnap(docRef.id, cacheDocs.get(docRef.id), true);
      }
      const data = server.serverDocs.get(docRef.id);
      if (data !== undefined) cacheDocs.set(docRef.id, deepClone(data));
      else cacheDocs.delete(docRef.id);
      return makeSnap(docRef.id, data, false);
    },

    getDoc: async (docRef: any) => {
      state.readLog.push({ op: 'getDoc', id: docRef.id, forceServer: false });
      const onceCode = consumeOneShotFault('failReadOnceCode');
      if (onceCode) throw makeFirestoreErr(onceCode, `Simulated read error: ${onceCode}`);
      if (faults.failReadCode) throw makeFirestoreErr(faults.failReadCode, `Simulated read error: ${faults.failReadCode}`);
      if (!state.online || !state.networkEnabled || state.offlineFallback || faults.forceFromCacheReads) {
        return makeSnap(docRef.id, cacheDocs.get(docRef.id), true);
      }
      if (faults.failReadDocIds.has(docRef.id)) {
        return makeSnap(docRef.id, cacheDocs.get(docRef.id), true);
      }
      const data = server.serverDocs.get(docRef.id);
      if (data !== undefined) cacheDocs.set(docRef.id, deepClone(data));
      return makeSnap(docRef.id, data, false);
    },

    getDocsFromServer: async (qRef: any) => {
      state.readLog.push({ op: 'getDocsFromServer', id: 'query', forceServer: true });
      if (!state.online || !state.networkEnabled || state.offlineFallback) {
        throw makeFirestoreErr('unavailable', 'Client is offline');
      }
      if (faults.failQueryCode) throw makeFirestoreErr(faults.failQueryCode, `Query failed: ${faults.failQueryCode}`);
      checkServerReadFault();
      const useCache = faults.forceFromCacheReads;
      const store = useCache ? cacheDocs : server.serverDocs;
      const matched: any[] = [];
      for (const [id, data] of store.entries()) {
        const ok = (qRef.constraints || []).every((c: any) => c.type !== 'where' || (c.op === '==' && data[c.field] === c.value));
        if (ok) {
          if (!useCache) cacheDocs.set(id, deepClone(data));
          matched.push(makeSnap(id, data, useCache));
        }
      }
      return { docs: matched, metadata: { fromCache: useCache } };
    },

    getDocs: async (qRef: any) => {
      state.readLog.push({ op: 'getDocs', id: 'query', forceServer: false });
      if (faults.failQueryCode) throw makeFirestoreErr(faults.failQueryCode, `Query failed: ${faults.failQueryCode}`);
      const onceCode = consumeOneShotFault('failReadOnceCode');
      if (onceCode) throw makeFirestoreErr(onceCode, `Simulated read error: ${onceCode}`);
      if (faults.failReadCode) throw makeFirestoreErr(faults.failReadCode, `Simulated read error: ${faults.failReadCode}`);
      const fromCache = !state.online || !state.networkEnabled || state.offlineFallback || faults.forceFromCacheReads;
      const store = fromCache ? cacheDocs : server.serverDocs;
      const matched: any[] = [];
      for (const [id, data] of store.entries()) {
        const ok = (qRef.constraints || []).every((c: any) => c.type !== 'where' || (c.op === '==' && data[c.field] === c.value));
        if (ok) {
          if (!fromCache) cacheDocs.set(id, deepClone(data));
          matched.push(makeSnap(id, data, fromCache));
        }
      }
      return { docs: matched, metadata: { fromCache } };
    },

    setDoc: async (docRef: any, data: Record<string, any>, setOpts: { merge?: boolean } = {}) => {
      checkWriteFaults([docRef.id]);
      const next = mergeDocData(server.serverDocs.get(docRef.id), data, Boolean(setOpts?.merge));
      server.serverDocs.set(docRef.id, next);
      cacheDocs.set(docRef.id, deepClone(next));
      state.writeLog.push({ op: 'setDoc', id: docRef.id });
      emitSnapshotForDoc(docRef.id, false);
    },

    deleteDoc: async (docRef: any) => {
      checkWriteFaults([docRef.id]);
      server.serverDocs.delete(docRef.id);
      cacheDocs.delete(docRef.id);
      state.writeLog.push({ op: 'deleteDoc', id: docRef.id });
      emitSnapshotForDoc(docRef.id, false);
    },

    writeBatch: (_db: any) => {
      const ops: Array<{ type: 'set' | 'delete'; id: string; data?: Record<string, any>; merge?: boolean }> = [];
      return {
        set(docRef: any, data: Record<string, any>, setOpts: { merge?: boolean } = {}) {
          ops.push({ type: 'set', id: docRef.id, data: deepClone(data), merge: Boolean(setOpts?.merge) });
          return this;
        },
        delete(docRef: any) {
          ops.push({ type: 'delete', id: docRef.id });
          return this;
        },
        async commit() {
          checkWriteFaults(ops.map(o => o.id));
          const touched = new Set<string>();
          for (const op of ops) {
            if (op.type === 'set') {
              const next = mergeDocData(server.serverDocs.get(op.id), op.data || {}, Boolean(op.merge));
              server.serverDocs.set(op.id, next);
              cacheDocs.set(op.id, deepClone(next));
              state.writeLog.push({ op: 'batch.set', id: op.id });
            } else {
              server.serverDocs.delete(op.id);
              cacheDocs.delete(op.id);
              state.writeLog.push({ op: 'batch.delete', id: op.id });
            }
            touched.add(op.id);
          }
          for (const docId of touched) emitSnapshotForDoc(docId, false);
        },
      };
    },

    onSnapshot: (docRef: any, onNext: (snap: any) => void, onError?: (err: any) => void) => {
      let subs = snapshotListeners.get(docRef.id);
      if (!subs) {
        subs = new Set();
        snapshotListeners.set(docRef.id, subs);
      }
      const entry = { onNext, onError: onError || (() => {}) };
      subs.add(entry);
      const t = trackedSetTimeout(() => {
        if (!subs?.has(entry)) return;
        const fromCache = !state.online || !state.networkEnabled || state.offlineFallback || faults.forceFromCacheReads;
        const store = fromCache ? cacheDocs : server.serverDocs;
        try {
          onNext(makeSnap(docRef.id, store.get(docRef.id), fromCache, false));
        } catch {}
      }, 0);
      return () => {
        trackedClearTimeout(t);
        subs?.delete(entry);
      };
    },

    disableNetwork: async () => {
      state.networkEnabled = false;
    },
    enableNetwork: async () => {
      state.networkEnabled = true;
    },
  };

  let authChangeCallback: ((u: any) => void) | null = null;
  const mockAuth = {
    get currentUser() {
      return currentAuthUser;
    },
    set currentUser(u: any) {
      currentAuthUser = u;
    },
    onAuthStateChanged(_auth: any, cb: (u: any) => void) {
      authChangeCallback = cb;
    },
    signOut: async () => {
      state.signOutCount++;
      currentAuthUser = null;
    },
    getRedirectResult: async () => null,
  };

  const mockFetch = async (url: string, init: any = {}) => {
    const finish = (status: number, bodyObj: any = {}) => {
      state.restLog.push({ url, status });
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => bodyObj,
      };
    };

    if (!state.online || state.offlineFallback) {
      throw makeFirestoreErr('unavailable', 'Network down');
    }
    if (faults.restStatusOverride !== null) {
      return finish(faults.restStatusOverride, {});
    }

    if (url.includes('/documents:runQuery')) {
      if (faults.failQueryCode === 'resource-exhausted' || faults.failReadCode === 'resource-exhausted') {
        return finish(429, { error: { message: 'Quota exceeded' } });
      }
      if (faults.failQueryCode === 'permission-denied' || faults.failReadCode === 'permission-denied') {
        return finish(403, { error: { message: 'Permission denied' } });
      }
      const parsed = JSON.parse(init?.body || '{}');
      const targetUid = parsed?.structuredQuery?.where?.fieldFilter?.value?.stringValue || '';
      const rows: any[] = [];
      for (const [id, data] of server.serverDocs.entries()) {
        if (!targetUid || data.userId === targetUid) {
          rows.push({ document: encodeRestDoc(projectId, id, data) });
        }
      }
      return finish(200, rows);
    }

    const match = url.match(/\/documents\/items\/([^/?]+)$/);
    if (match) {
      const docId = decodeURIComponent(match[1]);
      if (faults.failReadCode === 'resource-exhausted') return finish(429, {});
      if (faults.failReadCode === 'permission-denied') return finish(403, {});
      const data = server.serverDocs.get(docId);
      if (!data) return finish(404, {});
      return finish(200, encodeRestDoc(projectId, docId, data));
    }

    return finish(404, {});
  };

  const localStorageMock = {
    get length() {
      return storage.localStorageMap.size;
    },
    key(idx: number) {
      return [...storage.localStorageMap.keys()][idx] ?? null;
    },
    getItem(k: string) {
      return storage.localStorageMap.has(k) ? storage.localStorageMap.get(k)! : null;
    },
    setItem(k: string, v: string) {
      storage.localStorageMap.set(String(k), String(v));
    },
    removeItem(k: string) {
      storage.localStorageMap.delete(String(k));
    },
    clear() {
      storage.localStorageMap.clear();
    },
  };

  const idbVaultMock = {
    async get(k: string) {
      return storage.idbMap.has(k) ? deepClone(storage.idbMap.get(k)) : null;
    },
    async set(k: string, v: any) {
      storage.idbMap.set(String(k), deepClone(v));
    },
    async del(k: string) {
      storage.idbMap.delete(String(k));
    },
  };

  const domElements = new Map<string, any>();
  const makeDomEl = (tag = 'div', cls = '', txt = '') => ({
    tagName: String(tag).toUpperCase(),
    className: cls || '',
    textContent: txt || '',
    innerText: txt || '',
    value: '',
    type: '',
    checked: false,
    disabled: false,
    title: '',
    src: '',
    style: {} as Record<string, string>,
    dataset: {} as Record<string, string>,
    children: [] as any[],
    attrs: {} as Record<string, string>,
    onclick: null as any,
    onchange: null as any,
    onkeydown: null as any,
    setAttribute(k: string, v: string) { this.attrs[k] = String(v); },
    getAttribute(k: string) { return this.attrs[k] ?? null; },
    append(...nodes: any[]) { this.children.push(...nodes); },
    replaceChildren(...nodes: any[]) { this.children = [...nodes]; },
    add(opt: any) { this.children.push(opt); },
    scrollIntoView() {},
  });
  const getElById = (id: string) => {
    if (!domElements.has(id)) domElements.set(id, makeDomEl('div'));
    return domElements.get(id);
  };

  const windowListeners = new Map<string, Array<(ev?: any) => void>>();
  const docListeners = new Map<string, Array<(ev?: any) => void>>();
  let visibilityState = 'visible';

  const MANGA_SUBKINDS = ['Манга', 'Манхва', 'Маньхуа', 'Комикс', 'Додзинси'];
  const fix = (i: any) => {
    if (!i || typeof i !== 'object') return i;
    if (i.category === 'Манхва') { i.category = 'Манга'; i.subKind = 'Манхва'; }
    else if (i.category === 'Маньхуа') { i.category = 'Манга'; i.subKind = 'Маньхуа'; }
    else if (i.category === 'Додзинси') { i.category = 'Манга'; i.subKind = 'Додзинси'; }
    else if (i.category === 'Манга' && !i.subKind) {
      i.subKind = (i.kind && MANGA_SUBKINDS.includes(i.kind)) ? i.kind : 'Манга';
    }
    return i;
  };
  let nextItemIdSeq = 50000;
  const newId = () => ++nextItemIdSeq;
  const born = (it: any) => Number(it?.addedAt || it?.id || 0);
  const isTitleDoc = (x: any) => Boolean(
    x && (
      x.kind === 'title' ||
      MANGA_SUBKINDS.includes(x.kind) ||
      (!x.kind && !x.isProfile && !x.isWallComment && !x.isRecInbox && !x.isReport && !x.secretCredKey)
    )
  );
  const stripUndefinedDeep = (val: any): any => {
    if (Array.isArray(val)) return val.map(stripUndefinedDeep).filter(v => v !== undefined);
    if (val && typeof val === 'object') {
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(val)) {
        if (v !== undefined) out[k] = stripUndefinedDeep(v);
      }
      return out;
    }
    return val;
  };

  const sandbox: Record<string, any> = {
    console,
    Math,
    Date,
    JSON,
    Object,
    Array,
    Map,
    Set,
    Promise,
    Error,
    Number,
    String,
    Boolean,
    RegExp,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: trackedSetTimeout,
    clearTimeout: trackedClearTimeout,
    fetch: mockFetch,
    AbortController: globalThis.AbortController,
    location: { protocol: 'https:', hostname: 'kirokucho.test' },
    Option: function (text: string, value: string) { return { text, value }; },
    localStorage: localStorageMock,
    sessionStorage: createSharedStorage().localStorageMap,
    navigator: {
      get onLine() { return state.online; },
      storage: { persist: async () => true },
    },
    document: {
      body: { classList: { add() {}, remove() {} }, dataset: {} },
      get visibilityState() { return visibilityState; },
      createElement: (tag: string) => makeDomEl(tag),
      addEventListener: (ev: string, fn: (e?: any) => void) => {
        if (!docListeners.has(ev)) docListeners.set(ev, []);
        docListeners.get(ev)!.push(fn);
      },
    },
    addEventListener: (ev: string, fn: (e?: any) => void) => {
      if (!windowListeners.has(ev)) windowListeners.set(ev, []);
      windowListeners.get(ev)!.push(fn);
    },
    firebaseConfig: { projectId },
    auth: mockAuth,
    GoogleAuthProvider: function () { return { setCustomParameters() {} }; },
    signInWithPopup: async () => {},
    signInWithRedirect: async () => {},
    getRedirectResult: mockAuth.getRedirectResult,
    onAuthStateChanged: mockAuth.onAuthStateChanged,
    signOut: mockAuth.signOut,
    createUserWithEmailAndPassword: async () => ({ user: null }),
    signInWithEmailAndPassword: async () => ({ user: null }),
    sendEmailVerification: async () => {},
    sendPasswordResetEmail: async () => {},
    ...firestoreApi,
    $: getElById,
    el: (tag: string, cls: string | null, txt = '') => makeDomEl(tag, cls || '', txt),
    toast: (msg: string, isErr = false) => { state.toasts.push({ msg: String(msg), err: Boolean(isErr) }); },
    MANGA_SUBKINDS,
    fix,
    born,
    newId,
    isTitleDoc,
    stripUndefinedDeep,
    idbVault: idbVaultMock,
    FALL: 'data:image/svg+xml;utf8,fallback',
    user: null,
    items: [],
    loaded: false,
    unsub: null,
    pend: 0,
    syncBad: false,
    cloudAccessError: '',
    cloudQuotaBlockedUntil: 0,
    _quotaToastShown: false,
    _cloudBannerDismissedKey: '',
    _activeCloudSessionUid: '',
    _activatingCloudSessionUid: '',
    _cloudSyncInFlight: null,
    _colRevBumpTimer: 0,
    CLOUD_QUOTA_COOLDOWN_MS: 15 * 60 * 1000,
    isInitialCloudLoading: false,
    _manualCloudSyncActive: false,
    _initialCloudRetryTimer: 0,
    _initialCloudRetryCount: 0,
    _initialCloudAttemptInFlight: null,
    _authStateResolved: false,
    _cloudEmptyNoticeDismissed: false,
    INITIAL_CLOUD_RETRY_DELAYS_MS: [50, 100, 200, 400],
    profTried: false,
    prof: { name: '', bio: '', mood: '', realName: '', bday: '', avatar: '', cover: '', coverColor: 0, bgAll: false },
    _cloudProfLoaded: false,
    uiT: 0,
    _localItemsDirty: false,
    _saveLocalItemsTimer: 0,
    _profLocalTimer: 0,
    _lastSavedProfJson: '',
    _lastLocalSavedProfJson: '',
    _recentlyDeletedIds: new Set<string>(),
    selSet: new Set<any>(),
    reviewSelSet: new Set<any>(),
    uncertainMatchesQueue: [] as any[],
    cgGrid: makeDomEl('div'),
    cgLoad: () => {},
    refresh: () => {},
    render: () => {},
    homeTab: () => {},
    profPaint: () => {},
    refreshLists: () => {},
    renderMyListsFolderBlock: () => {},
    closeAll: () => {},
    hideModalElement: (m: any) => { if (m?.style) m.style.display = 'none'; },
    hasPendingUiProfileSync: () => false,
    dlgDone: null,
    getUidStorageKey: (prefix: string) => `${prefix}_${sandbox.user?.uid || 'local_user'}`,
    resetProfObjectToDefault: () => {
      for (const k of Object.keys(sandbox.prof)) delete sandbox.prof[k];
      Object.assign(sandbox.prof, { name: '', bio: '', mood: '', realName: '', bday: '', avatar: '', cover: '', coverColor: 0, bgAll: false });
    },
    flushLocalItemsNow: (forceEmpty = false) => {
      if (!sandbox.loaded) return;
      const uid = sandbox.user?.uid || 'local_user';
      const key = `items_${uid}`;
      const list = sandbox.items.map((x: any) => ({ ...x }));
      if (!forceEmpty && list.length === 0) {
        const prev = JSON.parse(localStorageMock.getItem(key) || '[]');
        if (Array.isArray(prev) && prev.length > 0) return;
      }
      const meta = { count: list.length, updatedAt: Date.now() };
      localStorageMock.setItem(key, JSON.stringify(list));
      localStorageMock.setItem(`${key}_meta`, JSON.stringify(meta));
      idbVaultMock.set(key, list);
      idbVaultMock.set(`${key}_meta`, meta);
      if (list.length > 0) {
        idbVaultMock.set(`safetyBackup_${uid}`, list);
      } else if (forceEmpty) {
        idbVaultMock.set(`safetyBackup_${uid}`, []);
      }
    },
    saveLocalItems: (optsOrForceEmpty: any = false) => {
      sandbox.flushLocalItemsNow(Boolean(typeof optsOrForceEmpty === 'object' ? optsOrForceEmpty?.forceEmpty : optsOrForceEmpty));
    },
    loadLocalItems: (forUid = '') => {
      const uid = forUid || sandbox.user?.uid || 'local_user';
      try {
        const raw = JSON.parse(localStorageMock.getItem(`items_${uid}`) || '[]');
        return Array.isArray(raw) ? raw.filter(isTitleDoc).map(fix) : [];
      } catch {
        return [];
      }
    },
    loadLocalItemsAsync: async (forUid = '') => {
      const uid = forUid || sandbox.user?.uid || 'local_user';
      const idbVal = await idbVaultMock.get(`items_${uid}`);
      if (Array.isArray(idbVal)) return idbVal.filter(isTitleDoc).map(fix);
      return sandbox.loadLocalItems(uid);
    },
    profSaveLocal: () => {
      const uid = sandbox.user?.uid || 'local_user';
      const json = JSON.stringify(sandbox.prof);
      localStorageMock.setItem(`prof_${uid}`, json);
      idbVaultMock.set(`prof_${uid}`, deepClone(sandbox.prof));
    },
    mergeTwoDuplicateItems: (a: any, b: any) => ({ ...b, ...a }),
    findDuplicateMatch: () => null,
    batchSaveItems: async () => {},
  };

  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  Object.defineProperty(sandbox, '__FIREBASE_OFFLINE_FALLBACK', {
    get: () => state.offlineFallback,
    set: (v: boolean) => { state.offlineFallback = Boolean(v); },
    enumerable: true,
    configurable: true,
  });

  if (opts.localModeBoot) {
    storage.localStorageMap.set('useLocalMode', '1');
  }

  const ctx = vm.createContext(sandbox);
  vm.runInContext(ENGINE_SRC, ctx, { filename: 'kiroku_engine.js' });
  vm.runInContext(CLOUD_SRC, ctx, { filename: 'app_cloud.js' });

  // Expose top-level lexically-scoped functions/helpers from app_cloud.js inside the same VM scope
  const bridge = vm.runInContext(`({
    getState: () => ({
      user,
      items,
      loaded,
      prof,
      syncBad,
      cloudAccessError,
      cloudQuotaBlockedUntil,
      isInitialCloudLoading,
      initialSyncDone: user && user.uid ? isInitialCloudSyncDone(user.uid) : false,
      initialSyncBlocked: user && user.uid ? isInitialCloudSyncBlocked(user.uid) : false,
      chunkStorageDenied: _chunkStorageDenied,
      accountDeletionInProgress: isAccountDeletionInProgress(),
      sessionWriterId: SESSION_WRITER_ID,
      pendingCounts: typeof getUnsyncedPendingCounts === 'function' ? getUnsyncedPendingCounts() : null,
      unsubActive: Boolean(unsub),
    }),
    setChunkStorageDenied: (v) => { _chunkStorageDenied = Boolean(v); },
    activateCloudUserSession,
    syncItemsFromCloud,
    saveCollectionChunksToCloud,
    loadCollectionChunksFromCloud,
    flushPendingCloudChanges,
    reconcileAndFlushCloudOnResume,
    forcePullProfileAndCollectionFromServer,
    runInitialCloudSyncAttempt,
    forceCloudSyncNow: window.forceCloudSyncNow,
    cloudSave,
    profCloud,
    handleCloudError,
    clearCloudErrorState,
    loadQuotaCooldownForUid,
    isCloudQuotaBlocked,
    isCloudWriteBlocked,
    addPendingDeletes,
    removePendingDeletes,
    getPendingDeletes,
    hydratePendingDeletesFromIdb,
    setExplicitEmptyDeletePending,
    isExplicitEmptyDeletePending,
    getCloudSyncMeta,
    setCloudSyncMeta,
    getLastCloudSyncTimestamp,
    readDocViaRestFallback,
    readDocsViaRestQuery,
    suspendCloudSyncForAccountDeletion,
    resumeCloudSyncAfterAbortedAccountDeletion,
    performAccountLogoutCleanup,
    startApp: window.startApp,
  })`, ctx);

  return {
    sandbox,
    server,
    storage,
    cacheDocs,
    state,
    faults,
    api: bridge,
    setOnline(online: boolean) {
      state.online = online;
    },
    setServerDoc(docId: string, data: Record<string, any> | null, emit = true) {
      if (data === null) server.serverDocs.delete(docId);
      else server.serverDocs.set(docId, deepClone(data));
      if (emit) emitSnapshotForDoc(docId, false);
    },
    getServerDoc(docId: string) {
      const d = server.serverDocs.get(docId);
      return d ? deepClone(d) : undefined;
    },
    triggerAuthSignIn(u = currentAuthUser) {
      currentAuthUser = u;
      if (authChangeCallback) return authChangeCallback(u);
      return Promise.resolve();
    },
    dispatchWindowEvent(name: string) {
      for (const fn of windowListeners.get(name) || []) fn();
    },
    dispatchVisibilityChange(nextState: 'hidden' | 'visible') {
      visibilityState = nextState;
      for (const fn of docListeners.get('visibilitychange') || []) fn();
    },
    dispose() {
      for (const t of [...activeTimers]) {
        clearTimeout(t);
        activeTimers.delete(t);
      }
    },
  };
}

function packServerChunksForMock(
  uid: string,
  itemsList: any[],
  extraProf: Record<string, any> = {},
  colRev = 1000,
  writerId = 'device_seed'
) {
  const ctx = vm.createContext({ JSON, Object, Array, Map, Set, Math, Number, String, Boolean, Error, Date });
  const KirokuEngine = vm.runInContext(`${ENGINE_SRC}; KirokuEngine;`, ctx);
  const chunks = KirokuEngine.packCollectionChunks(itemsList);
  const docs: Record<string, Record<string, any>> = {};
  docs[`prof_${uid}`] = {
    kind: 'profile',
    isProfile: true,
    userId: uid,
    name: 'Tester',
    theme: 'dark',
    colStorageV2: true,
    colChunkCount: chunks.length,
    colChunkRev: colRev,
    colChunkWriter: writerId,
    colRev,
    colCount: itemsList.length,
    schemaMigratedV4: true,
    ...extraProf,
  };
  for (const ch of chunks) {
    docs[`prof_col_${uid}_${ch.chunkIdx}`] = {
      kind: 'profile',
      isProfile: true,
      isColChunk: true,
      userId: uid,
      chunkIdx: ch.chunkIdx,
      chunkTotal: ch.chunkTotal,
      chunkRev: colRev,
      count: ch.count,
      payloadJson: ch.payloadJson,
    };
  }
  return docs;
}

test('Integration (B6): offline edits and deletes persist locally across queue block and flush atomically when back online', async () => {
  const uid = 'uid_offline_1';
  const server = createSharedServer(
    packServerChunksForMock(uid, [
      { id: 101, title: 'Атака титанов', category: 'Аниме', status: 'Смотрю/Читаю', watchedEps: 4, eps: 24, updatedAt: 1000 },
      { id: 102, title: 'Удаляемый тайтл', category: 'Фильм', status: 'В планах', updatedAt: 1000 },
    ], {}, 1000)
  );
  const h = createCloudTestHarness({ server, uid, online: true });
  try {
    await h.api.activateCloudUserSession({
      uid,
      email: 'u@test.dev',
      displayName: 'U',
      metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
      getIdToken: async () => 'tok',
    });

    assert.equal(h.api.getState().initialSyncDone, true);
    assert.equal(h.api.getState().items.length, 2);

    // Go offline, edit #101, delete #102, edit profile
    h.setOnline(false);
    const itemsRef = h.sandbox.items;
    itemsRef[0].status = 'Просмотрено/Прочитано';
    itemsRef[0].rating = '9';
    itemsRef[0].watchedEps = 24;
    await h.api.cloudSave(itemsRef[0]);

    // Simulate user deletion of #102 while offline
    h.sandbox.items = itemsRef.filter((x: any) => x.id !== 102);
    h.api.addPendingDeletes([`${uid}_102`], uid);
    h.sandbox.localStorage.setItem(`colChunksDirty_${uid}`, '1');
    h.sandbox.saveLocalItems();

    h.sandbox.prof.theme = 'light';
    await h.api.profCloud(false);

    assert.equal(h.api.isCloudWriteBlocked(), true);
    const blockedFlush = await h.api.flushPendingCloudChanges(false);
    assert.equal(blockedFlush, false);
    assert.ok(h.api.getState().pendingCounts.total >= 2);
    // Server must still retain original pre-offline state
    assert.equal(h.getServerDoc(`prof_${uid}`)?.colRev, 1000);

    // Come back online and reconcile + flush
    h.setOnline(true);
    await h.api.reconcileAndFlushCloudOnResume(uid, h.sandbox._cloudSessionToken ?? 1, 'online', 5000);
    // Flush may run via resume flow; verify server chunks now reflect edits & removal
    if (h.api.getState().pendingCounts.total > 0) {
      const ok = await h.api.flushPendingCloudChanges(false);
      assert.equal(ok, true);
    }

    assert.equal(h.api.getPendingDeletes(uid).length, 0);
    assert.equal(h.api.getState().pendingCounts.total, 0);
    assert.ok(h.api.getLastCloudSyncTimestamp(uid) > 0);
    assert.equal(h.getServerDoc(`prof_${uid}`)?.theme, 'light');
    assert.equal(h.getServerDoc(`prof_${uid}`)?.colCount, 1);

    // Verify a second clean device loading from server sees updated #101 and NO #102
    const h2 = createCloudTestHarness({ server, uid, online: true });
    try {
      await h2.api.activateCloudUserSession({
        uid,
        email: 'u@test.dev',
        displayName: 'U',
        metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
        getIdToken: async () => 'tok',
      });
      const device2Items = h2.api.getState().items;
      assert.equal(device2Items.length, 1);
      assert.equal(device2Items[0].id, 101);
      assert.equal(device2Items[0].status, 'Просмотрено/Прочитано');
      assert.equal(device2Items[0].rating, '9');
    } finally {
      h2.dispose();
    }
  } finally {
    h.dispose();
  }
});

test('Integration (B6): multi-device colRev conflict triggers server sync-before-write and merges fields without overwriting remote additions', async () => {
  const uid = 'uid_conflict_1';
  const server = createSharedServer(
    packServerChunksForMock(uid, [
      { id: 201, title: 'Стальной алхимик', category: 'Аниме', status: 'Смотрю/Читаю', watchedEps: 10, eps: 64, updatedAt: 1000 },
    ], {}, 1000, 'device_A_old')
  );
  const h = createCloudTestHarness({ server, uid, online: true });
  try {
    await h.api.activateCloudUserSession({
      uid,
      email: 'u@test.dev',
      displayName: 'U',
      metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
      getIdToken: async () => 'tok',
    });

    // Meanwhile Device B writes newer colRev=2500 with updated watchedEps (updatedAt=4000) AND a new item #202
    const deviceBDocs = packServerChunksForMock(uid, [
      { id: 201, title: 'Стальной алхимик', category: 'Аниме', status: 'Смотрю/Читаю', watchedEps: 32, eps: 64, updatedAt: 4000 },
      { id: 202, title: 'С телефона', category: 'Фильм', status: 'В планах', updatedAt: 4000 },
    ], {}, 2500, 'device_B_mobile');
    for (const [docId, docData] of Object.entries(deviceBDocs)) {
      h.setServerDoc(docId, docData, false);
    }

    // Device A makes offline edits at earlier updatedAt=2000 before seeing rev 2500 (sets personal rating/myNote on #201 + adds #203)
    const item201 = h.sandbox.items[0];
    item201.rating = '10';
    item201.myNote = 'Заметка с ПК';
    item201.updatedAt = 2000;
    item201.dirty = true;
    const item203 = h.sandbox.fix({ id: 203, title: 'С ПК в офлайне', category: 'Манга', status: 'Читаю', updatedAt: 2000, dirty: true });
    h.sandbox.items.push(item203);

    const ok = await h.api.saveCollectionChunksToCloud(uid, h.sandbox.items, { silent: false });
    assert.equal(ok, true);

    // Merged state on both local & server must keep all 3 items and preserve both Device A's myNote/rating & Device B's watchedEps
    const mergedItems = h.api.getState().items;
    assert.equal(mergedItems.length, 3);
    const final201 = mergedItems.find((x: any) => x.id === 201);
    assert.equal(final201.rating, '10');
    assert.equal(final201.myNote, 'Заметка с ПК');
    assert.equal(final201.watchedEps, 32);
    assert.ok(mergedItems.some((x: any) => x.id === 202 && x.title === 'С телефона'));
    assert.ok(mergedItems.some((x: any) => x.id === 203 && x.title === 'С ПК в офлайне'));

    const serverProf = h.getServerDoc(`prof_${uid}`);
    assert.ok(Number(serverProf?.colRev) > 2500);
    assert.equal(serverProf?.colCount, 3);
  } finally {
    h.dispose();
  }
});

test('Integration (B6): unverified cache read aborts chunk overwrite and preserves remote collection integrity', async () => {
  const uid = 'uid_cache_guard';
  const server = createSharedServer(
    packServerChunksForMock(uid, [
      { id: 301, title: 'Надёжный тайтл', category: 'Аниме', status: 'Просмотрено/Прочитано', updatedAt: 1000 },
    ], {}, 1000)
  );
  const h = createCloudTestHarness({ server, uid, online: true });
  try {
    await h.api.activateCloudUserSession({
      uid,
      email: 'u@test.dev',
      displayName: 'U',
      metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
      getIdToken: async () => 'tok',
    });

    // Simulate cache-only / unverified profile read while online & REST unavailable
    h.faults.forceFromCacheReads = true;
    h.faults.restStatusOverride = 503;

    h.sandbox.items.push(h.sandbox.fix({ id: 302, title: 'Опасная запись', category: 'Фильм', dirty: true, updatedAt: 2000 }));
    const wrote = await h.api.saveCollectionChunksToCloud(uid, h.sandbox.items, { silent: true });
    assert.equal(wrote, false);
    assert.equal(h.sandbox.localStorage.getItem(`colChunksDirty_${uid}`), '1');
    // Server prof rev & count must stay untouched
    assert.equal(h.getServerDoc(`prof_${uid}`)?.colCount, 1);
  } finally {
    h.dispose();
  }
});

test('Integration (B6): quota exceeded (resource-exhausted) enters cooldown, blocks extra Firestore writes, survives reload, and recovers', async () => {
  const uid = 'uid_quota_1';
  const storage = createSharedStorage();
  const server = createSharedServer(
    packServerChunksForMock(uid, [
      { id: 401, title: 'Квотный тайтл', category: 'Аниме', status: 'В планах', updatedAt: 1000 },
    ], {}, 1000)
  );
  const h = createCloudTestHarness({ server, storage, uid, online: true });
  try {
    await h.api.activateCloudUserSession({
      uid,
      email: 'q@test.dev',
      displayName: 'Q',
      metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
      getIdToken: async () => 'tok',
    });

    const initialWrites = h.state.writeLog.length;

    // Trigger quota exhaustion during write
    h.faults.failWriteCode = 'resource-exhausted';
    h.sandbox.items[0].rating = '8';
    h.sandbox.items[0].dirty = true;

    const writeOk = await h.api.saveCollectionChunksToCloud(uid, h.sandbox.items, { silent: false });
    assert.equal(writeOk, false);

    const st = h.api.getState();
    assert.equal(st.cloudAccessError, 'resource-exhausted');
    assert.equal(st.syncBad, true);
    assert.ok(st.cloudQuotaBlockedUntil > Date.now());
    assert.equal(h.api.isCloudQuotaBlocked(), true);
    assert.equal(h.api.isCloudWriteBlocked(), true);
    assert.equal(h.api.getState().items.length, 1);

    // Clear simulated write error, verify cooldown still suppresses writes until expiry
    h.faults.failWriteCode = '';
    const skippedDuringCooldown = await h.api.flushPendingCloudChanges(false);
    assert.equal(skippedDuringCooldown, false);
    assert.equal(h.state.writeLog.length, initialWrites);

    // Simulated reload hydrates persisted cooldown without touching Firestore
    const hReloaded = createCloudTestHarness({ server, storage, uid, online: true });
    try {
      await hReloaded.api.activateCloudUserSession({
        uid,
        email: 'q@test.dev',
        displayName: 'Q',
        metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
        getIdToken: async () => 'tok',
      });
      assert.equal(hReloaded.api.isCloudQuotaBlocked(), true);
      assert.equal(hReloaded.api.getState().cloudAccessError, 'resource-exhausted');

      // Simulate cooldown expiration and manual recovery sync
      hReloaded.sandbox.cloudQuotaBlockedUntil = Date.now() - 1000;
      const recovered = await hReloaded.api.forceCloudSyncNow(true);
      assert.equal(recovered, true);
      assert.equal(hReloaded.api.isCloudQuotaBlocked(), false);
      assert.equal(hReloaded.api.getState().cloudAccessError, '');
      assert.equal(hReloaded.api.getState().syncBad, false);
      assert.ok(hReloaded.getServerDoc(`prof_${uid}`)?.colRev >= 1000);
    } finally {
      hReloaded.dispose();
    }
  } finally {
    h.dispose();
  }
});

test('Integration (B6): REST fallback handles 429 quota, 404 missing, and 200 document/query decoding cleanly', async () => {
  const uid = 'uid_rest_1';
  const server = createSharedServer(
    packServerChunksForMock(uid, [
      { id: 501, title: 'REST Fallback', category: 'Ранобэ', status: 'Смотрю/Читаю', updatedAt: 1500 },
    ], {}, 1500)
  );
  const h = createCloudTestHarness({ server, uid, online: true });
  try {
    const docSnap = await h.api.readDocViaRestFallback(`prof_${uid}`);
    assert.equal(docSnap.exists(), true);
    assert.equal(docSnap.data().colCount, 1);

    const missingSnap = await h.api.readDocViaRestFallback('does_not_exist');
    assert.equal(missingSnap.exists(), false);

    const querySnap = await h.api.readDocsViaRestQuery(uid);
    assert.ok(Array.isArray(querySnap.docs) && querySnap.docs.length >= 2);

    h.faults.restStatusOverride = 429;
    await assert.rejects(
      () => h.api.readDocViaRestFallback(`prof_${uid}`),
      (err: any) => err?.code === 'resource-exhausted'
    );
  } finally {
    h.dispose();
  }
});

test('Integration (B6): deletion prevents resurrection during pull, supports explicit empty clear, strict cloud wipe, and account logout wipe', async () => {
  const uid = 'uid_delete_1';
  const storage = createSharedStorage();
  const server = createSharedServer(
    packServerChunksForMock(uid, [
      { id: 601, title: 'Первый', category: 'Аниме', status: 'В планах', updatedAt: 1000 },
      { id: 602, title: 'Второй (удалён)', category: 'Фильм', status: 'В планах', updatedAt: 1000 },
    ], {}, 1000)
  );
  const h = createCloudTestHarness({ server, storage, uid, online: true });
  try {
    await h.api.activateCloudUserSession({
      uid,
      email: 'd@test.dev',
      displayName: 'D',
      metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
      getIdToken: async () => 'tok',
    });

    // Mark #602 as deleted locally (pendingDeletes + _recentlyDeletedIds) BEFORE chunk push completes
    h.sandbox.items = h.sandbox.items.filter((x: any) => x.id !== 602);
    h.api.addPendingDeletes([`${uid}_602`], uid);
    h.sandbox._recentlyDeletedIds.add(`${uid}_602`);
    h.sandbox._recentlyDeletedIds.add('602');
    h.sandbox.localStorage.setItem(`colChunksDirty_${uid}`, '1');

    // A pull runs while server chunk STILL contains #602 -> must NOT resurrect #602
    const pullOk = await h.api.syncItemsFromCloud(uid, true, { profFromServer: true });
    assert.equal(pullOk, true);
    assert.equal(h.api.getState().items.length, 1);
    assert.equal(h.api.getState().items[0].id, 601);

    // Now delete the LAST remaining item #601 explicitly
    h.sandbox.items = [];
    h.api.addPendingDeletes([`${uid}_601`], uid);
    h.api.setExplicitEmptyDeletePending(uid, true);
    h.sandbox.flushLocalItemsNow(true);

    const clearOk = await h.api.saveCollectionChunksToCloud(uid, [], { explicitEmptyAllowed: true });
    assert.equal(clearOk, true);
    assert.equal(h.getServerDoc(`prof_${uid}`)?.colCount, 0);
    assert.equal(h.getServerDoc(`prof_${uid}`)?.colChunkCount, 0);
    assert.ok(Number(h.getServerDoc(`prof_${uid}`)?.colClearedRev) > 0);
    // Chunk doc 0 must have been deleted on server
    assert.equal(h.getServerDoc(`prof_col_${uid}_0`), undefined);
    assert.equal(h.api.isExplicitEmptyDeletePending(uid), false);

    // Seed an extra legacy doc and test strict cloud wipe + account deletion suspension
    h.setServerDoc(`${uid}_999`, { kind: 'title', userId: uid, id: 999, title: 'Legacy' }, false);
    await h.api.suspendCloudSyncForAccountDeletion();
    assert.equal(h.api.getState().accountDeletionInProgress, true);
    assert.equal(h.api.getState().unsubActive, false);

    // Background cloudSave while deletion is in progress must be a no-op
    await h.api.cloudSave({ id: 777, title: 'ShouldNotWrite', category: 'Аниме' });
    assert.equal(h.getServerDoc(`${uid}_777`), undefined);

    // Strict wipe must refuse cached (unverified) server responses
    h.faults.forceFromCacheReads = true;
    await assert.rejects(
      () => h.sandbox.KirokuEngine.executeStrictCloudWipe({
        uid,
        chunkCount: 0,
        localItems: [],
        queryOwnServerDocs: async () => {
          const snap = await h.sandbox.getDocsFromServer(
            h.sandbox.query(h.sandbox.collection(h.sandbox.db, 'items'), h.sandbox.where('userId', '==', uid))
          );
          return { docIds: snap.docs.map((d: any) => d.id), fromCache: Boolean(snap.metadata?.fromCache) };
        },
        deleteDocIdsInBatches: async (ids: string[]) => {
          const b = h.sandbox.writeBatch(h.sandbox.db);
          ids.forEach((id: string) => b.delete(h.sandbox.doc(h.sandbox.db, 'items', id)));
          await b.commit();
        },
      }),
      (err: any) => err?.code === 'unavailable'
    );
    h.faults.forceFromCacheReads = false;

    const wipeRes = await h.sandbox.KirokuEngine.executeStrictCloudWipe({
      uid,
      chunkCount: 0,
      localItems: [],
      queryOwnServerDocs: async () => {
        const snap = await h.sandbox.getDocsFromServer(
          h.sandbox.query(h.sandbox.collection(h.sandbox.db, 'items'), h.sandbox.where('userId', '==', uid))
        );
        return { docIds: snap.docs.map((d: any) => d.id), fromCache: Boolean(snap.metadata?.fromCache) };
      },
      deleteDocIdsInBatches: async (ids: string[]) => {
        const b = h.sandbox.writeBatch(h.sandbox.db);
        ids.forEach((id: string) => b.delete(h.sandbox.doc(h.sandbox.db, 'items', id)));
        await b.commit();
      },
    });
    assert.equal(wipeRes.verifiedEmpty, true);
    assert.ok(wipeRes.deletedCount >= 2);
    assert.equal(server.serverDocs.size, 0);

    await h.api.performAccountLogoutCleanup({ wipeLocal: true, targetUid: uid });
    assert.equal(h.state.signOutCount, 1);
    assert.equal(h.api.getState().user, null);
    assert.equal(storage.localStorageMap.get(`items_${uid}`), undefined);
    assert.equal(storage.localStorageMap.get(`prof_${uid}`), undefined);
    assert.equal(storage.idbMap.get(`items_${uid}`), undefined);
  } finally {
    h.dispose();
  }
});

test('Integration (B6): legacy collection migrates automatically to V2 chunks on sign-in and falls back when chunks are permission-denied', async () => {
  const uid = 'uid_legacy_1';
  const server = createSharedServer({
    [`prof_${uid}`]: { kind: 'profile', isProfile: true, userId: uid, name: 'LegacyUser', colStorageV2: false },
    [`${uid}_11`]: { kind: 'title', userId: uid, id: 11, title: 'Старый тайтл 1', category: 'Аниме', status: 'Просмотрено/Прочитано' },
    [`${uid}_12`]: { kind: 'title', userId: uid, id: 12, title: 'Старый тайтл 2', category: 'Фильм', status: 'В планах' },
  });

  // 1. Permission-denied on chunk writes falls back gracefully to legacy single-doc mode
  const hDenied = createCloudTestHarness({ server, uid, online: true });
  try {
    hDenied.faults.failChunkWriteCode = 'permission-denied';
    await hDenied.api.activateCloudUserSession({
      uid,
      email: 'leg@test.dev',
      displayName: 'Legacy',
      metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
      getIdToken: async () => 'tok',
    });

    assert.equal(hDenied.api.getState().items.length, 2);
    assert.equal(hDenied.api.getState().chunkStorageDenied, true);
    assert.ok(hDenied.state.refreshTokenCount >= 1);
    assert.equal(hDenied.getServerDoc(`prof_col_${uid}_0`), undefined);
  } finally {
    hDenied.dispose();
  }

  // 2. When chunk writes are permitted, legacy docs pack cleanly into V2 chunks
  const hAllowed = createCloudTestHarness({ server, uid, online: true });
  try {
    await hAllowed.api.activateCloudUserSession({
      uid,
      email: 'leg@test.dev',
      displayName: 'Legacy',
      metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
      getIdToken: async () => 'tok',
    });

    assert.equal(hAllowed.api.getState().items.length, 2);
    assert.equal(hAllowed.getServerDoc(`prof_${uid}`)?.colStorageV2, true);
    assert.equal(hAllowed.getServerDoc(`prof_${uid}`)?.colChunkCount, 1);
    assert.ok(hAllowed.getServerDoc(`prof_col_${uid}_0`)?.payloadJson);
  } finally {
    hAllowed.dispose();
  }
});

test('Integration (B6): local-newer conflict keeps local progress/rating while backfilling remote meta, and remote clear wipes clean clients safely', async () => {
  const uid = 'uid_conflict_clear_1';
  const server = createSharedServer(
    packServerChunksForMock(uid, [
      { id: 801, title: 'Кланнад', category: 'Аниме', status: 'Смотрю/Читаю', watchedEps: 5, updatedAt: 1000 },
    ], {}, 1000, 'device_seed')
  );

  const h = createCloudTestHarness({ server, uid, online: true });
  try {
    await h.api.activateCloudUserSession({
      uid,
      email: 'c@test.dev',
      displayName: 'C',
      metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
      getIdToken: async () => 'tok',
    });

    // Remote device enriches metadata at updatedAt=2000 (colRev=1500)
    const remoteDocs = packServerChunksForMock(uid, [
      {
        id: 801,
        title: 'Кланнад',
        category: 'Аниме',
        status: 'Смотрю/Читаю',
        watchedEps: 8,
        poster: 'https://img.example/clannad.jpg',
        aniId: 2167,
        updatedAt: 2000,
      },
    ], {}, 1500, 'device_other');
    for (const [docId, docData] of Object.entries(remoteDocs)) {
      h.setServerDoc(docId, docData, false);
    }

    // Local device has EVEN NEWER updatedAt=5000 status completion (missing poster/aniId locally)
    const loc = h.sandbox.items[0];
    loc.status = 'Просмотрено/Прочитано';
    loc.watchedEps = 23;
    loc.rating = '10';
    loc.myNote = 'Шедевр';
    loc.updatedAt = 5000;
    loc.dirty = true;

    const ok = await h.api.saveCollectionChunksToCloud(uid, h.sandbox.items, { silent: false });
    assert.equal(ok, true);

    const saved = h.api.getState().items[0];
    assert.equal(saved.status, 'Просмотрено/Прочитано');
    assert.equal(saved.watchedEps, 23);
    assert.equal(saved.myNote, 'Шедевр');
    assert.equal(saved.poster, 'https://img.example/clannad.jpg');
    assert.equal(saved.aniId, 2167);

    // Simulate another device explicitly clearing the entire collection with a newer monotonic rev
    const curProf = h.getServerDoc(`prof_${uid}`) || {};
    const nextClearRev = Math.max(Date.now(), Number(curProf.colRev || 0)) + 1000;
    const clearedProf = {
      ...curProf,
      colChunkCount: 0,
      colChunkRev: nextClearRev,
      colRev: nextClearRev,
      colClearedRev: nextClearRev,
      colCount: 0,
      colChunkWriter: 'device_other',
    };
    h.setServerDoc(`prof_col_${uid}_0`, null, false);
    h.setServerDoc(`prof_${uid}`, clearedProf, false);

    const pullClearedOk = await h.api.forceCloudSyncNow(false);
    assert.equal(pullClearedOk, true);
    assert.equal(h.api.getState().items.length, 0);
  } finally {
    h.dispose();
  }
});
