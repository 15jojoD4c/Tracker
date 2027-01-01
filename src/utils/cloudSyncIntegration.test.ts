import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENGINE_SRC = fs.readFileSync(path.join(REPO_ROOT, 'kiroku_engine.js'), 'utf8');
const SYNC_SRC = fs.readFileSync(path.join(REPO_ROOT, 'app_sync.js'), 'utf8');
const CLOUD_SRC = fs.readFileSync(path.join(REPO_ROOT, 'app_cloud.js'), 'utf8');
const APP_SRC = fs.readFileSync(path.join(REPO_ROOT, 'app.js'), 'utf8');
const accountStart = APP_SRC.indexOf('function getAccountDeletionStage(uid)');
const accountEnd = APP_SRC.indexOf('window.purgeUserLocalCaches = purgeUserLocalCaches;');
assert.ok(accountStart >= 0 && accountEnd > accountStart);
const ACCOUNT_SRC = APP_SRC.slice(accountStart, accountEnd);
const appPart = (start: string, end: string) => {
  const offset = APP_SRC.indexOf(start);
  const stop = APP_SRC.indexOf(end, offset + start.length);
  assert.ok(offset >= 0 && stop > offset, start);
  return APP_SRC.slice(offset, stop);
};
const COLLECTION_SRC = [
  appPart('function getBackupScopeUid()', 'function getManualBackupMeta('),
  appPart('async function batchSaveItems(', 'window.exportData ='),
  appPart('function clearRestoredItemDeletes(', 'function describeImportUpdate('),
  appPart('function noteVersions(', 'function clearPrivateViews(')
].join('\n');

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
  failWritePredicate: ((ops: Array<{ type: 'set' | 'delete'; id: string }>) => string) | null;
  failStorageStatus: number | null;
}

interface SharedStorageBackend {
  localStorageMap: Map<string, string>;
  idbMap: Map<string, any>;
}

interface SharedServerBackend {
  serverDocs: Map<string, Record<string, any>>;
  storageFiles: Map<string, { bucket: string; contentType: string; bytes: Uint8Array; token: string }>;
}

function createSharedServer(initialDocs: Record<string, Record<string, any>> = {}): SharedServerBackend {
  const serverDocs = new Map<string, Record<string, any>>();
  for (const [id, data] of Object.entries(initialDocs)) {
    serverDocs.set(id, deepClone(data));
  }
  return { serverDocs, storageFiles: new Map() };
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
    failWritePredicate: null,
    failStorageStatus: null,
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

  const checkWriteFaults = (docIds: string[], ops: Array<{ type: 'set' | 'delete'; id: string }> = []) => {
    if (!state.online || !state.networkEnabled || state.offlineFallback) {
      throw makeFirestoreErr('unavailable', 'Client is offline');
    }
    if (typeof faults.failWritePredicate === 'function') {
      const predCode = faults.failWritePredicate(ops.length ? ops : docIds.map(id => ({ type: 'set', id })));
      if (predCode) throw makeFirestoreErr(predCode, `Simulated predicate write error: ${predCode}`);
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
      checkWriteFaults([docRef.id], [{ type: 'set', id: docRef.id }]);
      const next = mergeDocData(server.serverDocs.get(docRef.id), data, Boolean(setOpts?.merge));
      server.serverDocs.set(docRef.id, next);
      cacheDocs.set(docRef.id, deepClone(next));
      state.writeLog.push({ op: 'setDoc', id: docRef.id });
      emitSnapshotForDoc(docRef.id, false);
    },

    deleteDoc: async (docRef: any) => {
      checkWriteFaults([docRef.id], [{ type: 'delete', id: docRef.id }]);
      server.serverDocs.delete(docRef.id);
      cacheDocs.delete(docRef.id);
      state.writeLog.push({ op: 'deleteDoc', id: docRef.id });
      emitSnapshotForDoc(docRef.id, false);
    },

    // Как в Firestore, проверяем версии всех прочитанных документов перед общей записью.
    // Два клиента не могут одновременно подтвердить правки от одной и той же версии.
    runTransaction: async (_db: any, execute: (tx: any) => Promise<any>, options: any = {}) => {
      for (let attempt = 1; ; attempt++) {
        const reads = new Map<string, unknown>();
        const batch = firestoreApi.writeBatch(_db);
        const result = await execute({
          get: (ref: any) => {
            if (!reads.has(ref.id)) reads.set(ref.id, server.serverDocs.get(ref.id));
            return firestoreApi.getDocFromServer(ref);
          },
          delete: (ref: any) => batch.delete(ref),
          update: (ref: any, data: any) => {
            if (!server.serverDocs.has(ref.id)) throw makeFirestoreErr('not-found');
            return batch.set(ref, data, { merge: true });
          },
          set: (ref: any, data: any, setOpts: any) => batch.set(ref, data, setOpts),
        });
        if ([...reads].some(([id, value]) => server.serverDocs.get(id) !== value)) {
          if (attempt < (options.maxAttempts ?? 5)) continue;
          throw makeFirestoreErr('aborted');
        }
        await batch.commit();
        return result;
      }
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
          checkWriteFaults(ops.map(o => o.id), ops.map(o => ({ type: o.type, id: o.id })));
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

    if (url.endsWith('/documents:batchGet')) {
      const prefix = 'projects/' + projectId + '/databases/(default)/documents/items/';
      const { documents } = JSON.parse(init.body);
      assert.equal(init.method, 'POST');
      assert.ok(init.headers.Authorization.startsWith('Bearer '));
      return finish(200, documents.map((name: string) => {
        assert.ok(name.startsWith(prefix));
        const id = name.slice(prefix.length);
        const data = server.serverDocs.get(id);
        const readTime = new Date().toISOString();
        return data ? { found: encodeRestDoc(projectId, id, data), readTime } : { missing: name, readTime };
      }));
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
          rows.push({ document: encodeRestDoc(projectId, id, data), readTime: new Date().toISOString() });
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

    if (url.startsWith('https://firebasestorage.googleapis.com/v0/b/')) {
      if (faults.failStorageStatus !== null) {
        return finish(faults.failStorageStatus, { error: { message: 'Storage fault' } });
      }
      const parsedUrl = new URL(url);
      const bktMatch = parsedUrl.pathname.match(/^\/v0\/b\/([^/]+)\/o(?:\/(.+))?$/);
      if (!bktMatch) return finish(404, {});
      const bucket = decodeURIComponent(bktMatch[1] || '');
      const method = String(init?.method || 'GET').toUpperCase();
      if (method === 'POST' && parsedUrl.searchParams.get('uploadType') === 'media') {
        const objName = String(parsedUrl.searchParams.get('name') || '');
        if (!objName) return finish(400, {});
        const token = 'tok_' + (server.storageFiles.size + 1) + '_' + Math.random().toString(36).slice(2, 7);
        const bodyBytes = init?.body instanceof Uint8Array ? new Uint8Array(init.body) : new Uint8Array(0);
        const contentType = String(init?.headers?.['Content-Type'] || 'image/jpeg');
        server.storageFiles.set(objName, { bucket, contentType, bytes: bodyBytes, token });
        return finish(200, { name: objName, bucket, downloadTokens: token });
      }
      if (method === 'GET' && !bktMatch[2]) {
        const prefix = String(parsedUrl.searchParams.get('prefix') || '');
        const items: Array<{ name: string; bucket: string }> = [];
        for (const [name, entry] of server.storageFiles.entries()) {
          if (entry.bucket === bucket && (!prefix || name.startsWith(prefix))) {
            items.push({ name, bucket });
          }
        }
        return finish(200, { items });
      }
      if (method === 'DELETE' && bktMatch[2]) {
        const objName = decodeURIComponent(bktMatch[2]);
        if (!server.storageFiles.has(objName)) return finish(404, {});
        server.storageFiles.delete(objName);
        return finish(204, {});
      }
      return finish(404, {});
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
    async localExitKeys() {
      return [...storage.idbMap.keys()].filter(k => k.startsWith('localExit_'));
    },
    async get(k: string, withMeta = false) {
      if (withMeta) return { items: deepClone(storage.idbMap.get(k)), meta: deepClone(storage.idbMap.get(k + '_meta')) };
      return storage.idbMap.has(k) ? deepClone(storage.idbMap.get(k)) : undefined;
    },
    async set(k: string, v: any, meta?: any, merge?: (value: any, version: any) => any) {
      if (merge) {
        const next = merge(storage.idbMap.get(k), storage.idbMap.get(k + '_meta'));
        v = next.items;
        meta = next.meta;
      }
      storage.idbMap.set(String(k), deepClone(v));
      if (meta) storage.idbMap.set(k + '_meta', deepClone(meta));
      return true;
    },
    async del(k: string | string[]) {
      for (const key of Array.isArray(k) ? k : [k]) storage.idbMap.delete(key);
      return true;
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
    replaceChildrenCalls: 0,
    get childElementCount() { return this.children.length; },
    onclick: null as any,
    onchange: null as any,
    onkeydown: null as any,
    setAttribute(k: string, v: string) { this.attrs[k] = String(v); },
    getAttribute(k: string) { return this.attrs[k] ?? null; },
    append(...nodes: any[]) { this.children.push(...nodes); },
    replaceChildren(...nodes: any[]) { this.replaceChildrenCalls++; this.children = [...nodes]; },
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
    Uint8Array,
    Buffer,
    URL,
    atob: globalThis.atob,
    btoa: globalThis.btoa,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: trackedSetTimeout,
    clearTimeout: trackedClearTimeout,
    fetch: mockFetch,
    crypto: globalThis.crypto,
    TextEncoder,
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
    firebaseConfig: { projectId, storageBucket: 'kiroku-test.firebasestorage.app' },
    __FIREBASE_CONFIG__: { projectId, storageBucket: 'kiroku-test.firebasestorage.app' },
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
      sandbox.invalidateDirtyItemsCache?.();
      if (!sandbox.loaded) return;
      const uid = sandbox.user?.uid || 'local_user';
      const key = `items_${uid}`;
      if (!sandbox.user?.isLocal) sandbox.saveEditedFields(uid, sandbox.items);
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
      return true;
    },
    saveLocalItems: (optsOrForceEmpty: any = false) => {
      sandbox.invalidateDirtyItemsCache?.();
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
    createFastDuplicateIndex: () => ({ add() {} }),
    isCurrentStorageSession: () => true,
    restoreUncertainMatchesFromStorage: () => {},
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
  vm.runInContext(SYNC_SRC, ctx, { filename: 'app_sync.js' });
  vm.runInContext(CLOUD_SRC, ctx, { filename: 'app_cloud.js' });
  vm.runInContext(COLLECTION_SRC, ctx, { filename: 'app.js' });
  vm.runInContext(ACCOUNT_SRC, ctx, { filename: 'app.js' });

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
    runSerializedChunkWrite,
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
    deleteAllUserFirebaseStorageObjects,
    setSync,
    renderCloudStatusBanner,
    getUnsyncedPendingCounts,
    invalidateDirtyItemsCache: window.invalidateDirtyItemsCache,
    getSyncRenderDiagnostics,
    getEl: id => $(id),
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

test('Integration (B9): transactional chunk replace writes r{rev} chunks first, switches prof_{uid} pointer, then deletes old chunks and keeps incremental writes consistent', async () => {
  const uid = 'uid_b9_tx_1';
  const server = createSharedServer(
    packServerChunksForMock(uid, [
      { id: 1001, title: 'Старый тайтл 1', category: 'Аниме', status: 'В планах', updatedAt: 1000 },
      { id: 1002, title: 'Старый тайтл 2', category: 'Фильм', status: 'Просмотрено/Прочитано', updatedAt: 1000 },
    ], {}, 1000, 'device_old')
  );
  const h = createCloudTestHarness({ server, uid, online: true });
  try {
    await h.api.activateCloudUserSession({
      uid,
      email: 'tx@test.dev',
      displayName: 'TxUser',
      metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
      getIdToken: async () => 'tok',
    });
    assert.equal(h.api.getState().items.length, 2);

    const writeStartIdx = h.state.writeLog.length;
    const replacedItems = [
      h.sandbox.fix({ id: 2001, title: 'Новый импорт A', category: 'Аниме', status: 'Смотрю/Читаю', watchedEps: 3, updatedAt: 5000 }),
      h.sandbox.fix({ id: 2002, title: 'Новый импорт B', category: 'Манга', status: 'В планах', updatedAt: 5000 }),
    ];

    const txOk = await h.api.saveCollectionChunksToCloud(uid, replacedItems, {
      forceAllowOverwrite: true,
      throwOnError: true,
      transactionalChunkReplace: true,
      extraOldChunkDocIds: [`prof_col_${uid}_0`],
    });
    assert.equal(txOk, true);
    h.sandbox.items = replacedItems;

    const profDoc = h.getServerDoc(`prof_${uid}`) || {};
    const newPrefix = String(profDoc.colChunkPrefix || '');
    assert.ok(newPrefix.startsWith(`prof_col_${uid}_r`) && newPrefix.endsWith('_'));
    assert.equal(profDoc.colChunkCount, 1);
    assert.equal(profDoc.colCount, 2);

    // Verify strict 3-phase ordering: Phase 1 (r{rev} chunk set) -> Phase 2 (prof_{uid} switch) -> Phase 3 (old chunk delete) with no spurious extra writes
    const txOps = h.state.writeLog.slice(writeStartIdx);
    const setChunkIdx = txOps.findIndex(op => op.op === 'batch.set' && op.id === `${newPrefix}0`);
    const switchProfIdx = txOps.findIndex(op => op.op === 'batch.set' && op.id === `prof_${uid}`);
    const deleteOldIdx = txOps.findIndex(op => op.op === 'batch.delete' && op.id === `prof_col_${uid}_0`);
    assert.ok(setChunkIdx >= 0);
    assert.ok(switchProfIdx > setChunkIdx);
    assert.ok(deleteOldIdx > switchProfIdx);
    assert.equal(txOps.length, deleteOldIdx + 1);

    // Old unversioned chunk must be deleted; new versioned chunk must exist with replaced items
    assert.equal(h.getServerDoc(`prof_col_${uid}_0`), undefined);
    const newChunkDoc = h.getServerDoc(`${newPrefix}0`);
    assert.ok(newChunkDoc?.payloadJson, 'new chunk doc missing');
    assert.ok(String(newChunkDoc?.payloadJson || '').includes('Новый импорт A'));

    // Device 2 clean boot must read replaced collection seamlessly via colChunkPrefix
    const h2 = createCloudTestHarness({ server, uid, online: true });
    try {
      await h2.api.activateCloudUserSession({
        uid,
        email: 'tx@test.dev',
        displayName: 'TxUser',
        metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
        getIdToken: async () => 'tok',
      });
      const d2Items = h2.api.getState().items;
      assert.equal(d2Items.length, 2);
      const item2001 = d2Items.find((x: any) => x.id === 2001);
      assert.ok(item2001);
      assert.equal(item2001.watchedEps, 3);
      assert.ok(d2Items.some((x: any) => x.id === 2002));
      assert.equal(h2.api.getState().prof.colChunkPrefix, newPrefix);

      // Subsequent incremental edit on Device 2 must keep writing to the active colChunkPrefix
      h2.sandbox.items[0].rating = '9';
      h2.sandbox.items[0].dirty = true;
      const incOk = await h2.api.saveCollectionChunksToCloud(uid, h2.sandbox.items, { silent: false });
      assert.equal(incOk, true);
      assert.equal(h2.getServerDoc(`prof_col_${uid}_0`), undefined);
      assert.equal(h2.getServerDoc(`prof_${uid}`)?.colChunkPrefix, newPrefix);
      const loadedAgain = await h2.api.loadCollectionChunksFromCloud(uid, 1, true);
      assert.equal(loadedAgain[0].rating, '9');
    } finally {
      h2.dispose();
    }
  } finally {
    h.dispose();
  }
});

test('Integration (B9): abort during pointer switch leaves old collection intact, and Phase 3 cleanup error defers old chunks safely without corrupting new collection', async () => {
  const uid = 'uid_b9_faults_1';
  const server = createSharedServer(
    packServerChunksForMock(uid, [
      { id: 3001, title: 'Базовый сохранный тайтл', category: 'Аниме', status: 'Просмотрено/Прочитано', updatedAt: 1000 },
    ], {}, 1000, 'device_init')
  );
  const h = createCloudTestHarness({ server, uid, online: true });
  try {
    await h.api.activateCloudUserSession({
      uid,
      email: 'fault@test.dev',
      displayName: 'FaultUser',
      metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
      getIdToken: async () => 'tok',
    });

    // 1. Fail Phase 2 (prof_{uid} pointer switch) AFTER Phase 1 wrote new chunk -> old pointer & old chunk MUST remain untouched!
    h.faults.failWritePredicate = ops => (ops.some(o => o.type === 'set' && o.id === `prof_${uid}`) ? 'unavailable' : '');
    const draftNew = [h.sandbox.fix({ id: 4001, title: 'Черновик замены', category: 'Фильм', status: 'В планах', updatedAt: 2000 })];
    await assert.rejects(
      () => h.api.saveCollectionChunksToCloud(uid, draftNew, {
        forceAllowOverwrite: true,
        throwOnError: true,
        transactionalChunkReplace: true,
        extraOldChunkDocIds: [`prof_col_${uid}_0`],
      }),
      (err: any) => err?.code === 'unavailable'
    );
    h.faults.failWritePredicate = null;

    // prof_{uid} still points to unversioned rev 1000 and prof_col_{uid}_0 still holds #3001!
    assert.equal(h.getServerDoc(`prof_${uid}`)?.colRev, 1000);
    assert.equal(h.getServerDoc(`prof_${uid}`)?.colChunkPrefix || '', '');
    assert.ok(h.getServerDoc(`prof_col_${uid}_0`)?.payloadJson.includes('Базовый сохранный тайтл'));

    // 2. Now allow Phase 1 + Phase 2, but fail Phase 3 (deleting old prof_col_{uid}_0) with quota!
    h.faults.failWritePredicate = ops => (ops.some(o => o.type === 'delete' && o.id === `prof_col_${uid}_0`) ? 'resource-exhausted' : '');
    const finalNew = [h.sandbox.fix({ id: 5001, title: 'Новая активная коллекция', category: 'Сериал', status: 'Смотрю/Читаю', updatedAt: 6000 })];
    const phase3DeferredOk = await h.api.saveCollectionChunksToCloud(uid, finalNew, {
      forceAllowOverwrite: true,
      throwOnError: true,
      transactionalChunkReplace: true,
      extraOldChunkDocIds: [`prof_col_${uid}_0`],
    });
    h.faults.failWritePredicate = null;

    // New collection MUST be live on server, while old prof_col_{uid}_0 is queued for later deletion
    assert.equal(phase3DeferredOk, true);
    h.sandbox.items = finalNew;
    const activePrefix = String(h.getServerDoc(`prof_${uid}`)?.colChunkPrefix || '');
    assert.ok(activePrefix.startsWith(`prof_col_${uid}_r`));
    assert.ok(h.api.getPendingDeletes(uid).includes(`prof_col_${uid}_0`));
    assert.ok(h.getServerDoc(`prof_col_${uid}_0`), 'old chunk briefly still exists before deferred cleanup');

    // Device 2 booting via BOTH direct chunk load AND fallback userId query (even with old chunk still present) must see ONLY #5001!
    const h2 = createCloudTestHarness({ server, uid, online: true });
    try {
      await h2.api.activateCloudUserSession({
        uid,
        email: 'fault@test.dev',
        displayName: 'FaultUser',
        metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
        getIdToken: async () => 'tok',
      });
      assert.equal(h2.api.getState().items.length, 1);
      assert.equal(h2.api.getState().items[0].id, 5001);

      // Force fallback path by blocking direct chunk doc read once
      h2.faults.failReadDocIds.add(`${activePrefix}0`);
      const fallbackPullOk = await h2.api.syncItemsFromCloud(uid, true, { profFromServer: true });
      h2.faults.failReadDocIds.delete(`${activePrefix}0`);
      assert.equal(fallbackPullOk, true);
      assert.equal(h2.api.getState().items.length, 1);
      assert.equal(h2.api.getState().items[0].id, 5001);
    } finally {
      h2.dispose();
    }

    // After quota cooldown expires, flushPendingCloudChanges cleans up the orphaned prof_col_{uid}_0
    h.sandbox.cloudQuotaBlockedUntil = Date.now() - 1000;
    h.api.clearCloudErrorState(uid);
    const cleanupFlushed = await h.api.flushPendingCloudChanges(false);
    assert.equal(cleanupFlushed, true);
    assert.equal(h.getServerDoc(`prof_col_${uid}_0`), undefined);
    assert.equal(h.api.getPendingDeletes(uid).includes(`prof_col_${uid}_0`), false);
    assert.ok(h.getServerDoc(`${activePrefix}0`)?.payloadJson.includes('Новая активная коллекция'));
  } finally {
    h.dispose();
  }
});

test('Integration (B10): base64 cover, avatar, and item posters offload to Firebase Storage URLs, clean up replaced covers, sync to Device 2, and wipe on account delete', async () => {
  const uid = 'uid_b10_storage_1';
  const server = createSharedServer(packServerChunksForMock(uid, [], {}, 1000, 'init'));
  const bigCoverDataUrl = 'data:image/jpeg;base64,' + Buffer.from('A'.repeat(240000)).toString('base64');
  const avatarDataUrl = 'data:image/png;base64,' + Buffer.from('B'.repeat(2400)).toString('base64');
  const posterDataUrl = 'data:image/jpeg;base64,' + Buffer.from('C'.repeat(48000)).toString('base64');
  const replacedCoverDataUrl = 'data:image/webp;base64,' + Buffer.from('D'.repeat(20000)).toString('base64');

  const h = createCloudTestHarness({ server, uid, online: true });
  try {
    await h.api.activateCloudUserSession({
      uid,
      email: 'storage@test.dev',
      displayName: 'StorageUser',
      metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
      getIdToken: async () => 'tok',
    });

    // 1. Save profile with huge base64 cover (>300KB) and avatar -> uploaded to Storage, prof_{uid} keeps URLs only!
    h.sandbox.prof.cover = bigCoverDataUrl;
    h.sandbox.prof.avatar = avatarDataUrl;
    const profOk = await h.api.profCloud(false);
    assert.equal(profOk, true);

    const profDoc = h.getServerDoc(`prof_${uid}`) || {};
    assert.match(String(profDoc.cover || ''), /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/kiroku-test\.firebasestorage\.app\/o\/users%2Fuid_b10_storage_1%2Fprofile%2Fcover_/);
    assert.match(String(profDoc.avatar || ''), /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/kiroku-test\.firebasestorage\.app\/o\/users%2Fuid_b10_storage_1%2Fprofile%2Favatar_/);
    assert.equal(String(profDoc.cover).includes('data:image'), false);
    const firstCoverUrl = String(profDoc.cover);

    // 2. Replace profile cover -> new cover uploaded AND previous cover deleted from Storage!
    h.sandbox.prof.cover = replacedCoverDataUrl;
    const profOk2 = await h.api.profCloud(false);
    assert.equal(profOk2, true);
    await new Promise(r => setTimeout(r, 20));
    const profDoc2 = h.getServerDoc(`prof_${uid}`) || {};
    assert.notEqual(profDoc2.cover, firstCoverUrl);
    const oldCoverPath = decodeURIComponent(firstCoverUrl.split('/o/')[1].split('?')[0]);
    assert.equal(server.storageFiles.has(oldCoverPath), false);

    // 3. Save collection item with base64 poster -> offloaded to Storage BEFORE packing Firestore chunk!
    const customItem = h.sandbox.fix({
      id: 7701,
      title: 'Тайтл с кастомным постером',
      category: 'Аниме',
      status: 'Смотрю/Читаю',
      poster: posterDataUrl,
      posterFallbacks: [posterDataUrl, 'https://cdn.example.com/fallback.jpg'],
      updatedAt: 5000,
    });
    h.sandbox.items = [customItem];
    const saveChunksOk = await h.api.saveCollectionChunksToCloud(uid, h.sandbox.items, { silent: false });
    assert.equal(saveChunksOk, true);

    const chunk0 = h.getServerDoc(`prof_col_${uid}_0`);
    assert.ok(chunk0?.payloadJson);
    assert.equal(String(chunk0.payloadJson).includes('data:image/'), false);
    assert.ok(String(chunk0.payloadJson).includes('firebasestorage.googleapis.com'));
    assert.match(String(h.sandbox.items[0].poster || ''), /^https:\/\/firebasestorage\.googleapis\.com\//);
    assert.deepEqual(h.sandbox.items[0].posterFallbacks, ['https://cdn.example.com/fallback.jpg']);

    // 4. Device 2 boots cleanly and receives Storage URLs for cover, avatar, and poster!
    const h2 = createCloudTestHarness({ server, uid, online: true });
    try {
      await h2.api.activateCloudUserSession({
        uid,
        email: 'storage@test.dev',
        displayName: 'StorageUser',
        metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
        getIdToken: async () => 'tok',
      });
      assert.equal(h2.api.getState().prof.cover, profDoc2.cover);
      assert.equal(h2.api.getState().prof.avatar, profDoc.avatar);
      assert.equal(h2.api.getState().items[0].poster, h.sandbox.items[0].poster);
    } finally {
      h2.dispose();
    }

    // 5. Account wipe deletes all owned Storage files cleanly
    assert.ok(server.storageFiles.size >= 3);
    await assert.rejects(() => h.sandbox.deleteAllUserFirebaseStorageObjects(uid));
    await h.api.suspendCloudSyncForAccountDeletion();
    h.sandbox.setAccountDeletionStage(uid, 'files');
    const wipedStorageCount = await h.sandbox.deleteAllUserFirebaseStorageObjects(uid);
    assert.ok(wipedStorageCount >= 3);
    assert.equal(server.storageFiles.size, 0);
  } finally {
    h.dispose();
  }
});

test('Integration (B10): Storage 403/quota preserves local base64 safely, and existing Firestore base64 posters auto-migrate to Storage once available', async () => {
  const uid = 'uid_b10_fallback_1';
  const legacyPoster = 'data:image/jpeg;base64,' + Buffer.from('E'.repeat(12000)).toString('base64');
  const server = createSharedServer(
    packServerChunksForMock(uid, [
      { id: 8801, title: 'Старый тайтл с base64', category: 'Фильм', status: 'В планах', poster: legacyPoster, updatedAt: 1000 },
    ], {}, 1000, 'device_legacy')
  );

  // Boot Device 1 -> background migration detects legacy base64 poster on synced item and migrates to Storage!
  const h = createCloudTestHarness({ server, uid, online: true });
  try {
    await h.api.activateCloudUserSession({
      uid,
      email: 'migrate@test.dev',
      displayName: 'MigrateUser',
      metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
      getIdToken: async () => 'tok',
    });
    // Wait for the migrated URL in the committed chunk, not just the upload.
    const deadline = Date.now() + 10000;
    while (true) {
      const url = String(h.sandbox.items[0]?.poster || '');
      const payload = h.getServerDoc(`prof_col_${uid}_0`)?.payloadJson;
      if (url.startsWith('https://firebasestorage.googleapis.com/') && payload?.includes(url)) break;
      assert.ok(Date.now() < deadline, 'Migrated poster URL missing from Firestore');
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    const chunkAfterMigrate = h.getServerDoc(`prof_col_${uid}_0`);
    assert.ok(chunkAfterMigrate?.payloadJson);
    assert.equal(String(chunkAfterMigrate.payloadJson).includes('data:image/'), false);
    assert.match(String(h.sandbox.items[0].poster || ''), /^https:\/\/firebasestorage\.googleapis\.com\//);
    assert.equal(server.storageFiles.size, 1);

    // Now simulate Storage 403 permission-denied on a new base64 item poster -> must keep local base64 safely without crashing Firestore save!
    const fallbackPoster = 'data:image/png;base64,' + Buffer.from('F'.repeat(8000)).toString('base64');
    h.faults.failStorageStatus = 403;
    h.sandbox.items.push(h.sandbox.fix({
      id: 8802,
      title: 'Офлайн/403 постер',
      category: 'Аниме',
      status: 'В планах',
      poster: fallbackPoster,
      updatedAt: 6000,
    }));
    const savedWithStorageBlocked = await h.api.saveCollectionChunksToCloud(uid, h.sandbox.items, { silent: true });
    assert.equal(savedWithStorageBlocked, true);
    assert.equal(h.sandbox.items[1].poster, fallbackPoster);
  } finally {
    h.dispose();
  }
});

test('Integration (B11): setSync skips redundant DOM rebuilds and getUnsyncedPendingCounts caches dirty count with exact invalidation', async () => {
  const uid = 'uid_b11_perf_1';
  const server = createSharedServer(
    packServerChunksForMock(uid, [
      { id: 9101, title: 'Кэш-тайтл 1', category: 'Аниме', status: 'Смотрю/Читаю', updatedAt: 1000 },
      { id: 9102, title: 'Кэш-тайтл 2', category: 'Фильм', status: 'Просмотрено/Прочитано', updatedAt: 2000 },
    ], {}, 1000, 'init')
  );
  const h = createCloudTestHarness({ server, uid, online: true });
  try {
    h.sandbox.exportData = () => {};
    h.api.startApp();
    await h.triggerAuthSignIn({
      uid,
      email: 'b11@test.dev',
      displayName: 'B11User',
      metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
      getIdToken: async () => 'tok',
    });

    const syncEl = h.api.getEl('syncState');
    const bannerEl = h.api.getEl('cloudStatusBanner');
    assert.ok(syncEl.children.length > 0);
    assert.equal(bannerEl.style.display, 'none');

    // Warm one setSync() call so cache is valid on current clean state, then snapshot baselines
    h.api.setSync();
    const baseDiag = h.api.getSyncRenderDiagnostics();
    const baseSyncReplace = syncEl.replaceChildrenCalls;
    const baseBannerReplace = bannerEl.replaceChildrenCalls;

    // 1. Calling setSync() 15 times with unchanged state must do 0 DOM rebuilds and 15 cache hits
    for (let i = 0; i < 15; i++) {
      h.api.setSync();
    }
    const afterLoopDiag = h.api.getSyncRenderDiagnostics();
    assert.equal(afterLoopDiag.dirtyRecomputeCalls, baseDiag.dirtyRecomputeCalls);
    assert.equal(afterLoopDiag.dirtyCacheHits, baseDiag.dirtyCacheHits + 15);
    assert.equal(afterLoopDiag.syncDomRenderCount, baseDiag.syncDomRenderCount);
    assert.equal(afterLoopDiag.bannerDomRenderCount, baseDiag.bannerDomRenderCount);
    assert.equal(syncEl.replaceChildrenCalls, baseSyncReplace);
    assert.equal(bannerEl.replaceChildrenCalls, baseBannerReplace);
    assert.equal(syncEl.dataset.syncBound, '1');

    // 2. Direct getUnsyncedPendingCounts() reads hit cache until invalidated
    const c1 = h.api.getUnsyncedPendingCounts();
    const c2 = h.api.getUnsyncedPendingCounts();
    assert.equal(c1.dirtyItems, 0);
    assert.equal(c2.dirtyItems, 0);
    assert.equal(h.api.getSyncRenderDiagnostics().dirtyRecomputeCalls, baseDiag.dirtyRecomputeCalls);
    assert.equal(h.api.getSyncRenderDiagnostics().dirtyCacheHits, baseDiag.dirtyCacheHits + 17);

    // 3. Mark one item dirty + saveLocalItems() (invalidates cache) -> triggers exact 1 rebuild of syncState & banner
    h.sandbox.items[0].dirty = true;
    h.sandbox.saveLocalItems();
    h.api.setSync();
    const afterDirtyDiag = h.api.getSyncRenderDiagnostics();
    assert.equal(afterDirtyDiag.dirtyRecomputeCalls, baseDiag.dirtyRecomputeCalls + 1);
    assert.equal(h.api.getUnsyncedPendingCounts().dirtyItems, 1);
    assert.equal(afterDirtyDiag.syncDomRenderCount, baseDiag.syncDomRenderCount + 1);
    assert.equal(afterDirtyDiag.bannerDomRenderCount, baseDiag.bannerDomRenderCount + 1);
    assert.equal(syncEl.replaceChildrenCalls, baseSyncReplace + 1);
    assert.equal(bannerEl.replaceChildrenCalls, baseBannerReplace + 1);
    assert.equal(bannerEl.style.display, 'flex');

    // Repeat setSync() 10 more times while dirty -> still 0 extra DOM rebuilds
    const dirtySyncDom = afterDirtyDiag.syncDomRenderCount;
    const dirtyBannerDom = afterDirtyDiag.bannerDomRenderCount;
    for (let i = 0; i < 10; i++) h.api.setSync();
    assert.equal(h.api.getSyncRenderDiagnostics().syncDomRenderCount, dirtySyncDom);
    assert.equal(h.api.getSyncRenderDiagnostics().bannerDomRenderCount, dirtyBannerDom);

    // 4. Dismiss banner via button onclick -> hides banner cleanly; clicking syncState restores banner on offline state
    const actionsDiv = bannerEl.children[1];
    const hideBtn = actionsDiv.children[actionsDiv.children.length - 1];
    assert.ok(typeof hideBtn?.onclick === 'function');
    hideBtn.onclick();
    assert.equal(bannerEl.style.display, 'none');

    // Switch offline so syncState click action is 'show_banner', then verify reopen works
    h.setOnline(false);
    h.api.setSync();
    syncEl.onclick();
    assert.equal(bannerEl.style.display, 'flex');
    assert.ok(bannerEl.children.length > 0);

    // 5. Come back online and flush dirty item to cloud -> cache invalidates & DOM settles back cleanly
    h.setOnline(true);
    const savedOk = await h.api.saveCollectionChunksToCloud(uid, h.sandbox.items, { silent: false });
    assert.equal(savedOk, true);
    h.api.setSync();
    const settledCounts = h.api.getUnsyncedPendingCounts();
    assert.equal(settledCounts.dirtyItems, 0);
    assert.equal(bannerEl.style.display, 'none');
  } finally {
    h.dispose();
  }
});

test('Integration (B14): quota pauses requests until known reset hour by default and honors configurable retry/cooldown settings', async () => {
  const uid = 'uid_b14_1';
  const server = createSharedServer(
    packServerChunksForMock(uid, [
      { id: 901, title: 'B14 Title', category: 'Аниме', status: 'Смотрю/Читаю', updatedAt: 1000 }
    ], {}, 1000)
  );
  const storage = {
    localStorageMap: new Map<string, string>(),
    idbMap: new Map<string, any>()
  };
  storage.localStorageMap.set(
    'kiroku_cloud_retry_settings_v1',
    JSON.stringify({
      initialRetryDelaysMs: [2000, 7000],
      quotaCooldownMinutes: 30,
      waitUntilResetHour: true,
      resetHourMode: 'msk',
      resetHourMsk: 11
    })
  );

  const h = createCloudTestHarness({ server, storage, uid, online: true });
  try {
    await h.api.activateCloudUserSession({
      uid,
      email: 'b14@test.dev',
      displayName: 'B14',
      metadata: { creationTime: '2025-01-01T00:00:00.000Z' },
      getIdToken: async () => 'tok',
    });

    // Trigger resource-exhausted while waitUntilResetHour=true -> blocked until next 11:02 MSK (> 30 min)
    h.faults.failWriteCode = 'resource-exhausted';
    h.sandbox.items[0].rating = '10';
    h.sandbox.items[0].dirty = true;
    const writeOk = await h.api.saveCollectionChunksToCloud(uid, h.sandbox.items, { silent: false });
    assert.equal(writeOk, false);

    const expectedReset = h.sandbox.KirokuEngine.computeNextFirestoreQuotaResetMs({
      nowMs: Date.now() - 1000,
      resetHourMode: 'msk',
      resetHourMsk: 11
    });
    const blockedUntil = h.api.getState().cloudQuotaBlockedUntil;
    assert.ok(blockedUntil >= expectedReset.resetAtMs - 2000 && blockedUntil <= expectedReset.resetAtMs + 5000);

    const readsAtQuota = h.state.readLog.length;
    const writesAtQuota = h.state.writeLog.length;

    // Clear simulated write error and verify automatic flushes/syncs do NOT repeat requests before reset hour
    h.faults.failWriteCode = '';
    const flushBlocked = await h.api.flushPendingCloudChanges(false);
    const autoSyncBlocked = await h.api.forceCloudSyncNow(false);
    assert.equal(flushBlocked, false);
    assert.equal(autoSyncBlocked, false);
    assert.equal(h.state.writeLog.length, writesAtQuota);
    assert.equal(h.state.readLog.length, readsAtQuota);

    // Switch settings to fixed cooldown (waitUntilResetHour=false, quotaCooldownMinutes=25)
    storage.localStorageMap.set(
      'kiroku_cloud_retry_settings_v1',
      JSON.stringify({
        initialRetryDelaysMs: [4000, 12000],
        quotaCooldownMinutes: 25,
        waitUntilResetHour: false,
        resetHourMode: 'msk',
        resetHourMsk: 11
      })
    );
    h.api.clearCloudErrorState(uid);
    h.faults.failWriteCode = 'resource-exhausted';
    h.sandbox.items[0].dirty = true;
    const writeCooldownFail = await h.api.saveCollectionChunksToCloud(uid, h.sandbox.items, { silent: false });
    assert.equal(writeCooldownFail, false);
    const cooldownDelta = h.api.getState().cloudQuotaBlockedUntil - Date.now();
    assert.ok(cooldownDelta > 24 * 60 * 1000 && cooldownDelta <= 25 * 60 * 1000 + 2000);
  } finally {
    h.dispose();
  }
});

test('Startup keeps the previous account hidden until authentication resolves', async () => {
  const uid = 'current_user';
  const h = createCloudTestHarness({ server: createSharedServer({}), uid, online: true });
  try {
    let revealed = false;
    h.sandbox.document.body.classList.remove = (name: string) => {
      if (name === 'auth-checking') revealed = true;
    };
    h.sandbox.localStorage.setItem('lastCloudUid', 'previous_user');
    h.api.startApp();
    await Promise.resolve();
    assert.equal(revealed, false);
    await h.triggerAuthSignIn();
    assert.equal(revealed, true);
    assert.notEqual(h.api.getState().user?.uid, 'previous_user');
  } finally {
    h.dispose();
  }
});

for (const fault of [
  'empty', 'stale-preview', 'newer-server', 'stale-cache', 'different-count', 'incomplete-chunks',
  'pending-delete', 'account-changed', 'changed-before-switch', 'server-read-failed'
]) {
  test('Импорт с заменой сохраняет исходную коллекцию при сбое — ' + fault, async () => {
    const uid = 'import_guard';
    const old = [{ id: 21, title: 'Исходная запись', category: 'Фильм', status: 'В планах', updatedAt: 100 }];
    const server = createSharedServer(packServerChunksForMock(uid, old));
    const h = createCloudTestHarness({ server, uid });
    try {
      await h.api.activateCloudUserSession(h.sandbox.auth.currentUser);
      const oldProfile = h.getServerDoc('prof_' + uid)!;
      const newProfile = { ...oldProfile, colRev: 2000, colChunkWriter: 'phone' };
      const offset = h.state.writeLog.length;
      const target = fault === 'empty' ? [] : [{ ...old[0], id: 22, title: 'Из файла' }];
      if (fault === 'newer-server') h.setServerDoc('prof_' + uid, newProfile, false);
      if (fault === 'stale-cache') h.faults.forceFromCacheReads = true;
      if (fault === 'different-count') h.setServerDoc('prof_' + uid, { ...oldProfile, colCount: 2 }, false);
      if (fault === 'incomplete-chunks') h.setServerDoc('prof_col_' + uid + '_0', null, false);
      if (fault === 'pending-delete') h.api.addPendingDeletes(['42'], uid);
      if (fault === 'account-changed') h.sandbox.auth = { currentUser: { uid: 'other' } };
      if (fault === 'server-read-failed') h.faults.failQueryCode = 'unavailable';
      if (fault === 'changed-before-switch') {
        const run = h.sandbox.runTransaction;
        h.sandbox.runTransaction = (...args: any[]) => {
          h.setServerDoc('prof_' + uid, newProfile, false);
          return run(...args);
        };
      }
      await assert.rejects(() => h.api.runSerializedChunkWrite(uid, target, {
        transactionalChunkReplace: true, throwOnError: true,
        expectedRevision: fault === 'stale-preview' ? 999 : 1000, expectedCount: 1, sameCollection: () => true
      }), (err: any) => err.code === (fault === 'server-read-failed' ? 'unavailable' : 'import-conflict'));
      const writes = h.state.writeLog.slice(offset);
      if (fault !== 'changed-before-switch') assert.equal(writes.length, 0);
      else {
        const staged = writes.find(op => op.id.startsWith('prof_col_' + uid + '_r'));
        assert.ok(staged);
        assert.equal(h.getServerDoc(staged.id), undefined);
        assert.ok(h.getServerDoc('prof_col_' + uid + '_0'));
        assert.ok(writes.every(op => op.id === staged.id));
      }
      assert.equal(h.getServerDoc('prof_' + uid)?.colRev,
        fault === 'newer-server' || fault === 'changed-before-switch' ? 2000 : 1000);
      assert.equal(h.api.getState().items[0].id, 21);
      assert.equal(h.api.getState().pendingCounts.dirtyChunks, false);
      assert.deepEqual([...h.api.getPendingDeletes(uid)], fault === 'pending-delete' ? ['42'] : []);
    } finally { h.dispose(); }
  });
}

test('Смена пользователя очищает только временные метки удаления предыдущей сессии', async () => {
  const h = createCloudTestHarness({ uid: 'old_profile' });
  try {
    await h.api.activateCloudUserSession(h.sandbox.auth.currentUser);
    h.sandbox._recentlyDeletedIds.add('11');
    h.api.addPendingDeletes(['old_profile_11'], 'old_profile');
    assert.equal(await h.api.performAccountLogoutCleanup({ wipeLocal: true, targetUid: 'different_profile' }), false);
    assert.equal(h.api.getState().user.uid, 'old_profile');
    assert.equal(h.sandbox._recentlyDeletedIds.size, 1);
    await h.api.performAccountLogoutCleanup({ wipeLocal: false, targetUid: 'old_profile' });
    assert.equal(h.sandbox._recentlyDeletedIds.size, 0);
    assert.deepEqual([...h.api.getPendingDeletes('old_profile')], ['old_profile_11']);
  } finally { h.dispose(); }
});

for (const fault of ['lost-reply', 'different-draft']) {
  test('Потерянный ответ проверяется по указателю, чужие черновики не удаляются — ' + fault, async () => {
    const uid = 'cleanup_guard';
    const old = [{ id: 21, title: 'Исходник', category: 'Фильм', status: 'В планах' }];
    const h = createCloudTestHarness({ server: createSharedServer(packServerChunksForMock(uid, old)), uid });
    try {
      await h.api.activateCloudUserSession(h.sandbox.auth.currentUser);
      const run = h.sandbox.runTransaction;
      let draftId = '';
      h.sandbox.runTransaction = async (...args: any[]) => {
        if (draftId) return run(...args);
        draftId = [...h.server.serverDocs.keys()].find(id => id.startsWith('prof_col_' + uid + '_r'))!;
        if (fault === 'lost-reply') await run(...args);
        else h.setServerDoc(draftId, { ...h.getServerDoc(draftId), importAttempt: 'other' }, false);
        throw makeFirestoreErr('unavailable');
      };
      const write = h.api.runSerializedChunkWrite(uid, [{ ...old[0], id: 22 }], {
        transactionalChunkReplace: true, throwOnError: true, expectedRevision: 1000, expectedCount: 1
      });
      if (fault === 'lost-reply') {
        assert.equal(await write, true);
        assert.equal(h.getServerDoc('prof_col_' + uid + '_0'), undefined);
        assert.equal(h.api.getState().prof.colCount, 1);
      } else {
        await assert.rejects(write);
        assert.ok(h.getServerDoc('prof_col_' + uid + '_0'));
      }
      assert.ok(h.getServerDoc(draftId));
      if (fault === 'lost-reply') assert.equal(h.getServerDoc('prof_' + uid)?.colChunkPrefix + '0', draftId);
      else assert.equal(h.getServerDoc(draftId)?.importAttempt, 'other');
      assert.deepEqual([...h.api.getPendingDeletes(uid)], []);
    } finally { h.dispose(); }
  });
}

// Настоящий порядок действий из app.js, имитация отказов на каждом шаге.
async function createRemovalFixture() {
  const uid = 'delete_test';
  const h = createCloudTestHarness({ uid });
  const account = h.sandbox.auth.currentUser;
  await h.api.activateCloudUserSession(account);
  await h.api.suspendCloudSyncForAccountDeletion();
  const ownPath = 'users/' + uid + '/poster.png';
  const file = { bucket: h.sandbox.firebaseConfig.storageBucket, token: 'demo', contentType: 'image/png', bytes: new Uint8Array([1]) };
  h.server.storageFiles.set(ownPath, file);
  h.server.storageFiles.set('users/other/photo.png', file);
  h.setServerDoc('prof_' + uid, { userId: uid, kind: 'profile', colChunkCount: 1 }, false);
  h.setServerDoc('prof_col_' + uid + '_0', { kind: 'profile', isColChunk: true }, false);
  h.setServerDoc(uid + '_23', { kind: 'title', title: 'Без userId' }, false);
  h.setServerDoc('other_56', { userId: 'other', kind: 'title' }, false);
  h.sandbox.items = [{ _docId: uid + '_23' }, { _docId: 'other_56' }];
  const stages: string[] = [];
  h.sandbox.deleteUser = async (u: any) => { assert.equal(u, account); stages.push('deleted'); };
  const erase = () => h.sandbox.eraseVerifiedCloudAccount(account, (stage: string) => stages.push(stage));
  return { h, uid, ownPath, stages, erase };
}

for (const fault of ['files-denied', 'cache', 'pending', 'account-switch', 'wrong-owner', 'local-quota', 'fallback']) {
  test('Проверка перед удалением отменяет операцию без потерь — ' + fault, async () => {
    const { h, uid, ownPath, stages, erase } = await createRemovalFixture();
    try {
      if (fault === 'files-denied') h.faults.failStorageStatus = 403;
      if (fault === 'cache') h.faults.forceFromCacheReads = true;
      if (fault === 'fallback') h.state.offlineFallback = true;
      if (fault === 'wrong-owner') h.setServerDoc('prof_col_' + uid + '_0', { userId: 'other' }, false);
      if (fault === 'local-quota') h.sandbox.localStorage.setItem = () => { throw new Error('quota'); };
      if (fault === 'pending' || fault === 'account-switch') {
        const original = h.sandbox.getDocsFromServer;
        h.sandbox.getDocsFromServer = async (q: any) => {
          const result = await original(q);
          if (fault === 'pending') result.metadata.hasPendingWrites = true;
          else h.sandbox.auth.currentUser = { uid: 'other' };
          return result;
        };
      }
      await assert.rejects(erase);
      assert.equal(h.sandbox.getAccountDeletionStage(uid), '');
      assert.ok(h.getServerDoc('prof_' + uid));
      assert.ok(h.getServerDoc('prof_col_' + uid + '_0'));
      assert.ok(h.getServerDoc(uid + '_23'));
      assert.ok(h.server.storageFiles.has(ownPath));
      assert.equal(stages.includes('deleted'), false);
    } finally { h.dispose(); }
  });
}

test('Повторная попытка после сбоя базы, хранилища и удаления учётной записи сохраняет другие профили', async () => {
  const { h, uid, ownPath, stages, erase } = await createRemovalFixture();
  try {
    h.faults.failWriteCode = 'permission-denied';
    await assert.rejects(erase);
    assert.equal(h.sandbox.getAccountDeletionStage(uid), 'documents');
    assert.ok(h.server.storageFiles.has(ownPath));
    h.faults.failWriteCode = '';
    const fetch = h.sandbox.fetch;
    h.sandbox.fetch = (url: string, opts: any) => opts.method === 'DELETE' ? { ok: false, status: 403 } : fetch(url, opts);
    await assert.rejects(erase);
    assert.equal(h.sandbox.getAccountDeletionStage(uid), 'files');
    assert.equal(h.server.serverDocs.size, 1);
    assert.ok(h.server.storageFiles.has(ownPath));
    h.api.resumeCloudSyncAfterAbortedAccountDeletion(uid);
    assert.equal(h.api.getState().accountDeletionInProgress, true);
    assert.equal(h.api.getState().unsubActive, false);
    h.sandbox.fetch = fetch;
    const deleteUser = h.sandbox.deleteUser;
    h.sandbox.deleteUser = async () => { throw new Error('requires-recent-login'); };
    await assert.rejects(erase, /requires-recent-login/);
    assert.equal(h.sandbox.getAccountDeletionStage(uid), 'account');
    assert.equal(h.server.storageFiles.has(ownPath), false);
    assert.equal(stages.includes('deleted'), false);
    h.sandbox.deleteUser = deleteUser;
    await erase();
    assert.deepEqual(stages.slice(-4), ['checking', 'files', 'account', 'deleted']);
    assert.deepEqual([...h.server.serverDocs.keys()], ['other_56']);
    assert.deepEqual([...h.server.storageFiles.keys()], ['users/other/photo.png']);
  } finally { h.dispose(); }
});

test('Сброс отметки удаления в другой вкладке останавливает очистку файлов до первого запроса на удаление', async () => {
  const { h, uid, ownPath, stages, erase } = await createRemovalFixture();
  try {
    const fetch = h.sandbox.fetch;
    h.sandbox.fetch = (url: string, opts: any) => {
      if (opts.method === 'GET' && h.sandbox.getAccountDeletionStage(uid) === 'files') {
        h.sandbox.setAccountDeletionStage(uid, '');
      }
      return fetch(url, opts);
    };
    await assert.rejects(erase);
    assert.ok(h.server.storageFiles.has(ownPath));
    assert.equal(stages.includes('deleted'), false);
    assert.equal(h.sandbox.getAccountDeletionStage(uid), '');
  } finally { h.dispose(); }
});

test('Новые документы во время очистки изображений не оставляют пользователя без входа', async () => {
  const { h, uid, stages, erase } = await createRemovalFixture();
  try {
    const fetch = h.sandbox.fetch;
    h.sandbox.fetch = (url: string, opts: any) => {
      if (opts.method === 'DELETE') h.setServerDoc(uid + '_75', { userId: uid }, false);
      return fetch(url, opts);
    };
    await assert.rejects(erase, /новые документы/);
    assert.equal(stages.includes('deleted'), false);
    assert.equal(h.sandbox.getAccountDeletionStage(uid), 'documents');
    assert.ok(h.getServerDoc(uid + '_75'));
  } finally { h.dispose(); }
});

test('При новом входе после сбоя остаётся локальная копия и ожидается решение владельца', async () => {
  const uid = 'recover_test';
  const h = createCloudTestHarness({ uid });
  try {
    h.sandbox.setAccountDeletionStage(uid, 'files');
    h.storage.idbMap.set('items_' + uid, [{ kind: 'title', id: 42, category: 'Аниме', title: 'Сохранено' }]);
    let prompt = '';
    h.sandbox.showRemovalRecovery = (id: string) => { prompt = id; };
    await h.api.activateCloudUserSession(h.sandbox.auth.currentUser);
    assert.equal(prompt, uid);
    assert.equal(h.api.getState().unsubActive, false);
    assert.equal(h.api.getState().items[0].title, 'Сохранено');
    assert.equal(h.state.writeLog.length, 0);
    h.sandbox.setAccountDeletionStage(uid, '');
    h.api.resumeCloudSyncAfterAbortedAccountDeletion(uid);
    assert.equal(h.api.getState().accountDeletionInProgress, false);
    assert.equal(h.api.getState().unsubActive, true);
  } finally { h.dispose(); }
});

test('Выход без SDK скрывает старый профиль и завершается до следующего входа', async () => {
  const uid = 'logout_test';
  const h = createCloudTestHarness({ uid, offlineFallback: true });
  try {
    const account = h.sandbox.auth.currentUser;
    await h.api.activateCloudUserSession(account);
    assert.equal(await h.api.performAccountLogoutCleanup({ targetUid: uid }), false);
    assert.equal(h.api.getState().user, null);
    assert.equal(h.storage.localStorageMap.has('lastCloudEmail'), false);
    assert.equal(h.storage.localStorageMap.get('pendingFirebaseLogout'), uid);
    h.state.offlineFallback = false;
    h.api.startApp();
    await h.triggerAuthSignIn(account);
    assert.equal(h.api.getState().user, null);
    assert.equal(h.state.signOutCount, 1);
    assert.equal(h.storage.localStorageMap.has('pendingFirebaseLogout'), false);
    await h.triggerAuthSignIn(account);
    assert.equal(h.api.getState().user.uid, uid);
  } finally { h.dispose(); }
});

test('Удаление кэша проверяет оба хранилища и сохраняет черновик и копии другого человека', async () => {
  const h = createCloudTestHarness({ uid: 'local_user' });
  try {
    const { localStorageMap: ls, idbMap: idb } = h.storage;
    for (const k of ['draft_other', 'draft_local_user', 'prof', 'prof_other', 'localItems']) ls.set(k, 'demo');
    for (const k of ['weeklyAutoBackups_local_user', 'weeklyAutoBackups_other', 'prof', 'prof_other', 'localItems_meta', 'localExit_test']) idb.set(k, 'demo');
    ls.set('draft', JSON.stringify({ userId: 'other' }));
    assert.equal(await h.sandbox.purgeUserLocalCaches('local_user'), true);
    assert.ok(ls.has('draft') && ls.has('draft_other') && ls.has('prof_other') && ls.has('cacheEpoch_local_user'));
    assert.ok(!ls.has('prof') && !ls.has('localItems') && !ls.has('draft_local_user'));
    assert.deepEqual([...idb.keys()], ['weeklyAutoBackups_other', 'prof_other']);
    h.sandbox.idbVault.del = async () => true;
    assert.equal(await h.sandbox.purgeUserLocalCaches('other'), false);
  } finally { h.dispose(); }
});

test('Смена профиля отменяет отложенную поштучную запись из предыдущего сеанса', async () => {
  const h = createCloudTestHarness({ uid: 'first' });
  try {
    await h.api.activateCloudUserSession(h.sandbox.auth.currentUser);
    h.api.setChunkStorageDenied(true);
    const original = h.sandbox.fix({ id: 18, title: 'Первая коллекция', category: 'Фильм' });
    h.sandbox.items = [original];
    const pending = h.api.cloudSave(original);
    const next = { ...h.sandbox.auth.currentUser, uid: 'second' };
    h.sandbox.auth.currentUser = next;
    await h.api.activateCloudUserSession(next);
    await pending;
    assert.equal(h.getServerDoc('first_18'), undefined);
    assert.equal(h.getServerDoc('second_18'), undefined);
    assert.equal(h.api.getState().items.length, 0);
  } finally { h.dispose(); }
});

test('Опоздавший ответ со списком прежнего пользователя не заменяет открытую коллекцию', async () => {
  const h = createCloudTestHarness({ uid: 'previous' });
  try {
    await h.api.activateCloudUserSession(h.sandbox.auth.currentUser);
    h.api.setChunkStorageDenied(true);
    const read = h.sandbox.readDocsResilient;
    let finish!: (result: any) => void;
    h.sandbox.readDocsResilient = () => new Promise(resolve => { finish = resolve; });
    const request = h.api.syncItemsFromCloud('previous', true);
    assert.ok(finish);
    h.sandbox.readDocsResilient = read;
    const account = { ...h.sandbox.auth.currentUser, uid: 'next' };
    h.sandbox.auth.currentUser = account;
    await h.api.activateCloudUserSession(account);
    h.sandbox.items = [{ id: 5, title: 'Текущий профиль', category: 'Фильм' }];
    finish({
      metadata: { fromCache: false },
      docs: [{ id: 'previous_8', data: () => ({ id: 8, kind: 'title', title: 'Прежний профиль', userId: 'previous' }) }]
    });
    assert.equal(await request, false);
    assert.equal(h.api.getState().items.length, 1);
    assert.equal(h.api.getState().items[0].title, 'Текущий профиль');
    assert.equal(h.getServerDoc('next_8'), undefined);
  } finally { h.dispose(); }
});

test('Возврат удалённой обложки получает действующую ссылку, аватар с теми же байтами не исчезает', async () => {
  const uid = 'profile_pictures';
  const h = createCloudTestHarness({ uid });
  try {
    await h.api.activateCloudUserSession(h.sandbox.auth.currentUser);
    const picture = (value: string) => 'data:image/png;base64,' + Buffer.from(value.repeat(600)).toString('base64');
    const pathOf = (url: string) => decodeURIComponent(url.split('/o/')[1].split('?')[0]);
    h.sandbox.prof.cover = h.sandbox.prof.avatar = picture('a');
    assert.equal(await h.api.profCloud(), true);
    const { cover, avatar } = h.getServerDoc('prof_' + uid)!;
    assert.notEqual(cover, avatar);
    h.sandbox.prof.cover = picture('b');
    assert.equal(await h.api.profCloud(), true);
    assert.ok(!h.server.storageFiles.has(pathOf(cover)));
    assert.ok(h.server.storageFiles.has(pathOf(avatar)));
    h.sandbox.prof.cover = picture('a');
    assert.equal(await h.api.profCloud(), true);
    const restored = h.getServerDoc('prof_' + uid)!.cover;
    assert.notEqual(restored, cover);
    const uploaded = h.server.storageFiles.get(pathOf(restored));
    assert.ok(uploaded && restored.endsWith(uploaded.token));
    assert.ok(h.server.storageFiles.has(pathOf(avatar)));
  } finally { h.dispose(); }
});

const syncTitle = (id: number, patch: Record<string,any> = {}) => ({
  kind: 'title', id, title: 'Запись ' + id, category: 'Сериал', status: 'Смотрю/Читаю',
  watchedEps: 2, eps: 24, myNote: 'Старая заметка', updatedAt: 100, ...patch
});
function activeCollection(h: ReturnType<typeof createCloudTestHarness>, uid: string) {
  const profile = h.getServerDoc('prof_' + uid)!;
  const prefix = profile.colChunkPrefix || 'prof_col_' + uid + '_';
  const chunks = Array.from({length: profile.colChunkCount}, (_, idx) => h.getServerDoc(prefix + idx));
  assert.ok(chunks.every(ch => ch?.chunkRev === profile.colChunkRev));
  const result = h.sandbox.KirokuEngine.unpackCollectionChunks(chunks);
  assert.equal(result.length, profile.colCount);
  return [...result];
}

async function startPair(initial = [syncTitle(1)]) {
  const uid = 'same_owner';
  const server = createSharedServer(packServerChunksForMock(uid, initial));
  const a = createCloudTestHarness({ server, uid });
  const b = createCloudTestHarness({ server, uid });
  await Promise.all([a, b].map(h => h.api.activateCloudUserSession(h.sandbox.auth.currentUser)));
  const save = (h: typeof a) => h.api.runSerializedChunkWrite(uid, h.sandbox.items);
  return { a, b, uid, save, dispose() { a.dispose(); b.dispose(); } };
}

test('Ручная карточка остаётся ручной после правок на двух устройствах и очистки полей', async () => {
  const {a,b,uid,save,dispose} = await startPair([
    syncTitle(2, {cardSource:'TVMaze', videoKey:'tvmaze:62', fav:true})
  ]);
  try {
    const engine = a.sandbox.KirokuEngine;
    const manualIds = (rows: any[]) => [...rows].filter(engine.isManualTitleItem).map(row => row.id);
    const picture = 'data:image/png;base64,' + 'AQID'.repeat(500);
    a.sandbox.items.push(engine.makeManualTitle(syncTitle(1, {
      title:'Моё издание', category:'Манга', fav:true, rating:'8', addedAt:90, dirty:true,
      poster:picture, description:'Рукопись', eps:50
    })));
    assert.equal(await save(a), true);
    assert.equal(await b.api.forceCloudSyncNow(true), true);
    assert.deepEqual(manualIds(b.sandbox.items), [1]);
    const book = b.sandbox.items.find((i: any) => i.id === 1);
    assert.deepEqual([book.title,book.description,book.eps], ['Моё издание','Рукопись',50]);
    assert.match(book.poster, /^https:\/\/firebasestorage\.googleapis\.com\//);
    Object.assign(book, {title:'Мой том', description:'', poster:'', eps:75, dirty:true, updatedAt:200});
    assert.equal(await save(b), true);
    assert.equal(await a.api.forceCloudSyncNow(true), true);
    for (const rows of [a.sandbox.items, activeCollection(a,uid)]) {
      assert.equal(rows.length, 2);
      assert.deepEqual(manualIds(rows), [1]);
      const saved = rows.find((i: any) => i.id === 1);
      assert.deepEqual([saved.manualOnly,saved.title,saved.poster,saved.description,saved.eps],
        [true,'Мой том',undefined,undefined,75]);
      assert.deepEqual([saved.status, saved.watchedEps, saved.fav, saved.rating, saved.myNote, saved.addedAt],
        ['Смотрю/Читаю', 2, true, '8', 'Старая заметка', 90]);
      assert.equal(rows.find((i: any) => i.id === 2).videoKey,'tvmaze:62');
    }
  } finally { dispose(); }
});

test('Возврат без сети синхронизируется после перезапуска под прежним номером без удаления', async () => {
  const {a,b,uid,dispose} = await startPair([
    syncTitle(1,{category:'Манга',cardSource:'Вручную',isManual:false,mdId:'wrong',bindingUpdatedAt:50,
      myNote:'Замечание',rating:'8',watchedEps:15,addedAt:20,completedAt:40}),
    syncTitle(2,{category:'Манга',cardSource:'MangaDex',isManual:false,mdId:'official'}),
    syncTitle(3,{category:'Манга',isManual:true,aniId:707,mal:808,extSrc:'AniList',watchedEps:17,fav:true})
  ]);
  try {
    const s = a.sandbox;
    Object.assign(s,{staleLocalSession:-1,uiConfirm:async()=>true,getManualFolderName:()=> 'Свои',
      isManualItemEditable:s.KirokuEngine.isManualTitleItem,openFullTitlePage(){}});
    vm.runInContext(appPart('function captureCatalogSession()', 'async function restoreUncertainMatchesFromStorage(') +
      appPart('async function restoreManualTitle(', 'async function openUncertainMatchesConfirmDialog('),s);
    a.setOnline(false);
    s.uncertainMatchesQueue.push({item:s.items[0],candidates:[]});
    for (const it of [...s.items]) await s.restoreManualTitle(it,{isConnected:true});
    assert.equal(s.uncertainMatchesQueue.length,0);
    assert.deepEqual([...a.api.getPendingDeletes(uid)],[]);
    assert.equal(activeCollection(a,uid)[0].mdId,'wrong');
    const fresh = createCloudTestHarness({server:a.server,uid,storage:a.storage});
    try {
      await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
      assert.equal(await fresh.api.forceCloudSyncNow(true),true);
      assert.equal(await b.api.forceCloudSyncNow(true),true);
      for (const rows of [activeCollection(a,uid),fresh.sandbox.items,b.sandbox.items]) {
        assert.deepEqual([...rows].map(it=>it.id),[1,2,3]);
        const [manual,catalog,legacy] = rows;
        assert.deepEqual([manual.isManual,manual.mdId,manual.myNote,manual.rating,manual.watchedEps,
          manual.addedAt,manual.completedAt],[true,undefined,'Замечание','8',15,20,40]);
        assert.deepEqual([catalog.isManual,catalog.mdId,catalog.cardSource],[false,'official','MangaDex']);
        assert.deepEqual([legacy.manualOnly,legacy.cardSource,legacy.aniId,legacy.mal,legacy.watchedEps,legacy.fav],
          [true,'Вручную',undefined,undefined,17,true]);
      }
      assert.equal(fresh.api.getUnsyncedPendingCounts().total,0);
    } finally { fresh.dispose(); }
  } finally { dispose(); }
});

for (const manualFirst of [true,false]) {
  test('Возврат в ручные и офлайн-прогресс после перезагрузки. Сначала ' + (manualFirst ? 'возврат' : 'прогресс'), async () => {
    const {a,b,uid,save,dispose} = await startPair([syncTitle(1, {
      category:'Манга', status:'Пересматриваю', cardSource:'Вручную', isManual:false,
      mdId:'old', bindingUpdatedAt:50, addedAt:10, completedAt:40, lastCompletedAt:60,
      rewatchCount:2, rating:'8', fav:true, eps:80, poster:'https://test.invalid/old'
    })]);
    try {
      const {KirokuEngine:engine} = a.sandbox;
      const manual = engine.makeManualTitle(a.sandbox.items[0]);
      Object.assign(manual, {bindingUpdatedAt:200, updatedAt:200, title:'Мой том', eps:100, poster:'', dirty:true});
      b.setOnline(false);
      // На второй копии ещё видны сведения из каталога, которых не было при возврате.
      Object.assign(b.sandbox.items[0], {aniId:500, description:'Из каталога', tags:['Чужой жанр'],
        poster:'https://test.invalid/new', watchedEps:27, progressUpdatedAt:300, rating:'9', dirty:true, updatedAt:300});
      b.sandbox.saveLocalItems();
      if (manualFirst) assert.equal(await save(a),true);
      const fresh = createCloudTestHarness({server:b.server,uid,storage:b.storage});
      try {
        await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
        assert.equal(await fresh.api.forceCloudSyncNow(true),true);
        if (!manualFirst) assert.equal(await save(a),true);
        for (const device of [fresh,a]) assert.equal(await device.api.forceCloudSyncNow(true),true);
        for (const rows of [a.sandbox.items,fresh.sandbox.items,activeCollection(a,uid)]) {
          assert.equal(rows.length,1);
          const [it] = rows;
          assert.ok(engine.isManualTitleItem(it));
          assert.deepEqual([it.id,it.title,it.eps,it.mdId,it.aniId,it.poster,it.description,it.tags],
            [1,'Мой том',100,undefined,undefined,undefined,undefined,undefined]);
          assert.deepEqual([it.status,it.watchedEps,it.progressUpdatedAt,it.rating,it.fav,it.myNote],
            ['Пересматриваю',27,300,'9',true,'Старая заметка']);
          assert.deepEqual([it.addedAt,it.completedAt,it.lastCompletedAt,it.rewatchCount],[10,40,60,2]);
        }
      } finally { fresh.dispose(); }
    } finally { dispose(); }
  });
}

for (const manualFirst of [true,false]) {
  test('Одновременная правка числа глав не обрезает прогресс, первой сохранена ' + (manualFirst ? 'карточка' : 'отметка'), async () => {
    const {a,b,uid,save,dispose} = await startPair([syncTitle(1,{
      category:'Манга',cardSource:'Вручную',isManual:false,mdId:'wrong',eps:42,watchedEps:7
    })]);
    try {
      const manual = a.sandbox.KirokuEngine.makeManualTitle(a.sandbox.items[0]);
      Object.assign(manual,{eps:10,updatedAt:250,dirty:true});
      Object.assign(b.sandbox.items[0],{watchedEps:12,progressUpdatedAt:300,updatedAt:300,dirty:true});
      const [first,second] = manualFirst ? [a,b] : [b,a];
      assert.ok(await save(first));
      assert.ok(await save(second));
      const [copy] = second.sandbox.readSyncReviews(uid);
      assert.deepEqual([copy.reason,copy.item.eps,copy.item.watchedEps],['total',10,7]);
      const fresh = createCloudTestHarness({server:a.server,uid});
      try {
        await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
        for (const [it] of [activeCollection(a,uid),fresh.sandbox.items]) {
          assert.deepEqual([it.isManual,Number(it.eps)||0,it.watchedEps,it.mdId],[true,0,12,undefined]);
        }
      } finally { fresh.dispose(); }
    } finally { dispose(); }
  });
}

test('Старое окно с номерами предпросмотра и старый облачный документ не подменяют ручные поля', () => {
  const h = createCloudTestHarness();
  try {
    const s = h.sandbox, e = s.KirokuEngine;
    s.user = s.auth.currentUser;
    const base = syncTitle(1,{category:'Манга',cardSource:'Вручную',isManual:true,poster:'',description:'',eps:0});
    const manual = e.makeManualTitle({...base,title:'Мой том',updatedAt:200});
    const old = {...base,aniId:77,mal:22,poster:'https://test.invalid/p',description:'Чужое',eps:42,
      watchedEps:7,tags:['Старые'],fav:true,updatedAt:300};
    const check = (it:any) => {
      assert.deepEqual([it.manualOnly,it.title,it.poster,it.description,it.eps,it.aniId,it.mal,it.tags],
        [true,'Мой том','','',0,undefined,undefined,undefined]);
      assert.deepEqual([it.fav,it.watchedEps],[true,7]);
    };
    vm.runInContext(appPart('function mergeTwoDuplicateItems(', 'function detectCollectionDuplicateGroups('),s);
    for (const [a,b] of [[manual,old],[old,manual]]) {
      check(e.mergeDirtyItemWithRemote(a,b,base).item);
      const [merged] = s.deduplicateListByIdAndCleanupCloud([{...a,_docId:'1'},{...b,_docId:s.user.uid+'_1'}],false);
      check(merged);
      assert.equal(merged._docId,s.user.uid+'_1');
    }
    assert.ok(!e.isManualTitleItem({...manual,confirmedLinks:[{saved:base}]}));
    assert.ok(!e.isManualTitleItem({...manual,cardSource:'MangaDex'}));
  } finally { h.dispose(); }
});

test('Очищенная без сети обложка ручной карточки не возвращается после перезапуска и изменения избранного', async () => {
  const picture = 'data:image/png;base64,MGI=';
  const {a,b,uid,save,dispose} = await startPair([syncTitle(1,{
    isManual:true, cardSource:'Вручную', poster:picture
  })]);
  try {
    a.setOnline(false);
    const engine = a.sandbox.KirokuEngine;
    const it = engine.makeManualTitle(a.sandbox.items[0]);
    Object.assign(it, {poster:'',dirty:true,updatedAt:400});
    a.sandbox.saveLocalItems();
    Object.assign(b.sandbox.items[0], {fav:true,dirty:true,updatedAt:600});
    assert.ok(await save(b));
    const fresh = createCloudTestHarness({server:a.server,uid,storage:a.storage});
    try {
      await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
      assert.equal(await fresh.api.forceCloudSyncNow(true),true);
      const [merged] = activeCollection(a,uid);
      assert.deepEqual([merged.fav,merged.poster,merged._syncBase],[true,undefined,undefined]);
      const cached = [{...merged,poster:picture}];
      assert.equal(engine.preserveLocalUploadedPostersOnCloudMerge([merged],cached)[0].poster,undefined);
      assert.equal(engine.hydrateStrippedBase64FromIdb([merged],cached)[0].poster,undefined);
      assert.equal(engine.hydrateStrippedBase64FromIdb([{...merged,_posterInIdb:1}],cached)[0].poster,picture);
    } finally { fresh.dispose(); }
  } finally { dispose(); }
});

test('Прежняя очередь без исходного снимка не привязывает ручную запись и сохраняет вторую карточку для сравнения', () => {
  const h = createCloudTestHarness();
  try {
    const engine = h.sandbox.KirokuEngine;
    const manual = engine.makeManualTitle(syncTitle(1,{title:'Мой фильм',category:'Фильм',updatedAt:200}));
    const old = syncTitle(1,{title:'Каталог',category:'Фильм',isManual:false,tmdb:'movie/1',
      cardSource:'Вручную', updatedAt:300, poster:'https://test.invalid/1', rating:'9'});
    const second = syncTitle(2,{category:'Аниме',aniId:21,myNote:'Другой вариант'});
    // Такой снимок оставляли старые версии, где привязка ещё была доступна.
    const linked = {...old,confirmedLinks:[{card:{title:second.title,aniId:21},saved:second}]};
    for (const [left,right] of [[manual,linked],[linked,manual]]) {
      const {items,reviews} = engine.mergeCloudListWithDirtyLocal([right],[{...left,dirty:true}]);
      const tabReviews:any[] = [];
      const tabs = engine.mergeTabCollection(new Map(),[left],[right],tabReviews);
      for (const [it] of [items,tabs]) {
        assert.ok(engine.isManualTitleItem(it));
        assert.deepEqual([it.title,it.rating,it.poster,it.tmdb,it.confirmedLinks],['Мой фильм','9',undefined,undefined,undefined]);
      }
      for (const [review] of [reviews,tabReviews]) {
        assert.deepEqual([review.reason,review.item.id,review.item.myNote],['deleted',2,'Другой вариант']);
      }
    }
  } finally { h.dispose(); }
});

test('Два устройства сохраняют одновременно. Обе новые записи доступны после повторного входа', async () => {
  const {a, b, uid, save, dispose} = await startPair();
  try {
    a.sandbox.items.push(syncTitle(2, {dirty:true}));
    b.sandbox.items.push(syncTitle(3, {dirty:true}));
    assert.deepEqual(await Promise.all([save(a), save(b)]), [true, true]);
    assert.deepEqual(activeCollection(a, uid).map(x => x.id).sort(), [1,2,3]);
    const fresh = createCloudTestHarness({server: a.server, uid});
    try {
      await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
      assert.deepEqual([...fresh.sandbox.items].map(x => x.id).sort(), [1,2,3]);
    } finally { fresh.dispose(); }
  } finally { dispose(); }
});

test('Сохранение профиля с другого устройства не отменяет замену и не портит счётчик или указатель', async () => {
  const {a,b,uid,dispose} = await startPair();
  try {
    await a.api.runSerializedChunkWrite(uid, [syncTitle(2), syncTitle(3)], {
      transactionalChunkReplace:true, expectedRevision:1000, expectedCount:1, throwOnError:true
    });
    const before = a.getServerDoc('prof_' + uid)!;
    b.sandbox.prof.name = 'Другое имя';
    b.sandbox.prof.theme = 'light';
    assert.equal(await b.api.profCloud(false), true);
    const after = b.getServerDoc('prof_' + uid)!;
    assert.equal(after.name, 'Другое имя');
    assert.equal(after.theme, 'light');
    assert.equal(a.sandbox.KirokuEngine.sameCollectionVersion(before, after), true);
    assert.deepEqual(activeCollection(b, uid).map(x => x.id), [2,3]);
  } finally { dispose(); }
});

for (const first of ['note', 'progress']) {
  test('Правка уже заполненной заметки и прогресс не отменяют друг друга. Сначала ' + first, async () => {
    const {a, b, uid, save, dispose} = await startPair();
    try {
      Object.assign(a.sandbox.items[0], { myNote:'Новая заметка', updatedAt:200, dirty:true });
      Object.assign(b.sandbox.items[0], { watchedEps:5, updatedAt:300, dirty:true });
      for (const h of first === 'note' ? [a,b] : [b,a]) assert.equal(await save(h), true);
      const [merged] = activeCollection(a, uid);
      assert.equal(merged.myNote, 'Новая заметка');
      assert.equal(merged.watchedEps, 5);
      assert.equal(merged._syncBase, undefined);
    } finally { dispose(); }
  });
}

test('После двух удалений при заполненном localStorage вся очередь остаётся в IndexedDB и переживает повторный вход', async () => {
  const uid = 'offline_queue';
  const server = createSharedServer(packServerChunksForMock(uid, [syncTitle(1),syncTitle(2),syncTitle(3)]));
  const storage = createSharedStorage();
  const key = 'pendingCloudDeletes_' + uid;
  const first = createCloudTestHarness({uid, storage, server});
  try {
    await first.api.activateCloudUserSession(first.sandbox.auth.currentUser);
    first.setOnline(false);
    const set = first.sandbox.localStorage.setItem;
    first.sandbox.localStorage.setItem = (k:string,v:string) => {
      if (k === key) throw new Error('QuotaExceededError');
      set(k,v);
    };
    for (const id of [2, 3]) {
      first.sandbox.items = first.sandbox.items.filter((it:any) => it.id !== id);
      first.api.addPendingDeletes([uid + '_' + id], uid);
      first.sandbox.saveLocalItems();
    }
    assert.deepEqual([...first.api.getPendingDeletes(uid)], [uid+'_2',uid+'_3']);
    assert.deepEqual(storage.idbMap.get(key), [uid+'_2',uid+'_3']);
  } finally { first.dispose(); }
  const next = createCloudTestHarness({uid, storage, server, online:false});
  try {
    await next.api.activateCloudUserSession(next.sandbox.auth.currentUser);
    assert.deepEqual([...next.api.getPendingDeletes(uid)], [uid+'_2',uid+'_3']);
    next.setOnline(true);
    await next.api.forceCloudSyncNow(true);
    assert.deepEqual(activeCollection(next, uid).map(x => x.id), [1]);
    assert.deepEqual([...next.api.getPendingDeletes(uid)], []);
    assert.deepEqual(storage.idbMap.get(key), []);
  } finally { next.dispose(); }
});

test('Одиночный документ старого формата остаётся в очереди до подтверждённого удаления. Текущая часть защищена', async () => {
  const {a,uid,dispose} = await startPair();
  try {
    const id = uid + '_4', active = 'prof_col_' + uid + '_0';
    a.setServerDoc(id, {userId:uid, ...syncTitle(4)}, false);
    a.api.addPendingDeletes([active, id, uid + '_5'],uid);
    a.faults.failWritePredicate = ops => ops.some(op => op.id === id && op.type === 'delete') ? 'permission-denied' : '';
    assert.equal(await a.api.flushPendingCloudChanges(), false);
    assert.ok(a.api.getPendingDeletes(uid).includes(id));
    assert.ok(a.getServerDoc(id));
    assert.ok(a.getServerDoc(active));
    a.faults.failWritePredicate = null;
    assert.equal(await a.api.flushPendingCloudChanges(), true);
    assert.deepEqual([...a.api.getPendingDeletes(uid)], []);
    assert.equal(a.getServerDoc(id), undefined);
    assert.deepEqual(activeCollection(a, uid).map(x => x.id), [1]);
  } finally { dispose(); }
});

test('Две версии заметки переживают отмену и повторный вход. Выбор не меняет остальную карточку', async () => {
  const { a, b, uid, save, dispose } = await startPair();
  try {
    Object.assign(a.sandbox.items[0], { myNote: 'С компьютера', dirty: true, updatedAt: 200 });
    Object.assign(b.sandbox.items[0], { myNote: 'С телефона', watchedEps: 9, dirty: true, updatedAt: 250 });
    assert.equal(await save(a), true);
    assert.equal(await save(b), false);
    const [remote] = activeCollection(a, uid);
    assert.equal(remote.myNote, 'С компьютера');
    assert.equal(remote.watchedEps, 9);
    assert.equal(remote._noteVariants, undefined);
    const before = b.state.writeLog.length;
    b.sandbox.dlgOpen = async () => null;
    assert.equal(await b.sandbox.editCollectionNote(), false);
    assert.equal(await b.api.forceCloudSyncNow(true), false);
    assert.equal(b.state.writeLog.length, before, 'Ожидание выбора не вызывает повторную запись');
    assert.equal(b.api.getUnsyncedPendingCounts().noteConflicts, 1);
    const fresh = createCloudTestHarness({ server: b.server, uid, storage: b.storage });
    try {
      await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
      assert.equal(await fresh.api.forceCloudSyncNow(false), true);
      const it = fresh.sandbox.items[0];
      assert.deepEqual([...fresh.sandbox.noteVersions(it)], ['С телефона', 'С компьютера']);
      fresh.sandbox.dlgOpen = async () => 'С телефона\n\nС компьютера';
      assert.equal(await fresh.sandbox.editCollectionNote(), true);
      assert.equal(await save(fresh), true);
      const [combined] = activeCollection(a, uid);
      assert.equal(combined.myNote, 'С телефона\n\nС компьютера');
      assert.equal(combined.watchedEps, 9);
      assert.equal(fresh.api.getUnsyncedPendingCounts().total, 0);
    } finally { fresh.dispose(); }
  } finally { dispose(); }
});

test('Несохранённая правка прогресса после перезапуска не затирает новую заметку', async () => {
  const { a, b, uid, save, dispose } = await startPair();
  try {
    b.setOnline(false);
    Object.assign(b.sandbox.items[0], { watchedEps: 12, dirty: true, updatedAt: 400 });
    b.sandbox.saveLocalItems();
    const [copy] = b.storage.idbMap.get('items_' + uid);
    assert.deepEqual(copy._syncBase, { watchedEps: 2 });
    Object.assign(a.sandbox.items[0], { myNote: 'После отключения сети', dirty: true, updatedAt: 300 });
    await save(a);
    const fresh = createCloudTestHarness({ server: b.server, uid, storage: b.storage });
    try {
      await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
      assert.equal(await fresh.api.forceCloudSyncNow(true), true);
      const [restored] = activeCollection(a, uid);
      assert.equal(restored.myNote, 'После отключения сети');
      assert.equal(restored.watchedEps, 12);
      assert.equal(restored._syncBase, undefined);
    } finally { fresh.dispose(); }
  } finally { dispose(); }
});

test('После отказа Storage прошлые ссылки доступны, новые файлы остаются в очереди до явного повтора', async () => {
  const fields = ['poster', 'banner', 'badgeCharImg'];
  const old = Object.fromEntries(fields.map(key => [key, 'https://example.test/old/' + key]));
  const { a, uid, save, dispose } = await startPair([syncTitle(1, old)]);
  try {
    const next = Object.fromEntries(fields.map((key, i) => [key, 'data:image/png;base64,' + 'AQID'.repeat(31000 + i)]));
    a.faults.failStorageStatus = 403;
    Object.assign(a.sandbox.items[0], next, { dirty: true, fav: true, updatedAt: 200 });
    assert.equal(await save(a), false);
    const [row] = activeCollection(a, uid);
    assert.equal(row.fav, true);
    const backup = a.sandbox.KirokuEngine.buildFullBackupPayload({ items: a.sandbox.items }).items[0];
    for (const k of fields) {
      assert.equal(row[k], old[k]);
      assert.ok(backup[k] === next[k], k);
    }
    const counts = a.api.getUnsyncedPendingCounts();
    assert.equal(counts.pendingImages, 3);
    assert.equal(counts.total, 1);
    const writes = a.state.writeLog.length;
    assert.equal(await a.api.flushPendingCloudChanges(), false);
    assert.equal(a.state.writeLog.length, writes);
    a.faults.failStorageStatus = null;
    assert.equal(await a.sandbox.triggerOneClickPendingFlush(), true);
    const [uploaded] = activeCollection(a, uid);
    for (const k of fields) assert.ok(uploaded[k]?.startsWith('https://firebasestorage.googleapis.com/'), k);
    assert.equal(a.api.getUnsyncedPendingCounts().total, 0);
  } finally { dispose(); }
});

for (const mode of ['success', 'false', 'offline', 'server-refused', 'changed-source', 'changed-account']) {
  test('Перенос сохраняет исходную локальную коллекцию. Сценарий ' + mode, async () => {
    const { a, uid, dispose } = await startPair();
    try {
      const source = [syncTitle(1, { title: 'Отдельная запись', myNote: 'Из браузера' })];
      const localKey = 'items_local_user';
      a.storage.idbMap.set(localKey, source);
      a.sandbox.dlgOpen = async () => {
        if (mode === 'offline') a.setOnline(false);
        if (mode === 'server-refused') a.faults.failWriteCode = 'resource-exhausted';
        if (mode === 'changed-source') source[0].myNote = 'Свежий текст';
        if (mode === 'changed-account') a.sandbox.auth.currentUser.uid = 'other';
        if (mode === 'false') a.sandbox.runSerializedChunkWrite = async () => false;
        return 'migrate';
      };
      const ok = await a.sandbox.checkMigrateLocalItemsToCloud(true);
      assert.equal(ok, mode === 'success');
      assert.equal(a.storage.localStorageMap.get('localMigrateDone_' + uid), ok ? '1' : undefined);
      assert.deepEqual(a.storage.idbMap.get(localKey), source);
      const after = activeCollection(a, uid);
      assert.equal(after.length, ok ? 2 : 1);
      if (ok) {
        assert.equal(after[1].title, 'Отдельная запись');
        assert.notEqual(after[1].id, after[0].id);
      } else if (['false', 'server-refused'].includes(mode)) {
        assert.equal(a.api.getUnsyncedPendingCounts().dirtyItems, 1);
        assert.equal(a.storage.idbMap.get('items_' + uid).length, 2);
      } else assert.equal(a.sandbox.items.length, 1);
    } finally { dispose(); }
  });
}

test('Изменение подборки во время отправки не теряется даже в ту же миллисекунду', async () => {
  const { a, uid, save, dispose } = await startPair([syncTitle(1, { lists: ['Семья'] })]);
  try {
    const item = a.sandbox.items[0];
    Object.assign(item, { dirty: true, rating: '8', updatedAt: 200 });
    const run = a.sandbox.runTransaction;
    a.sandbox.runTransaction = (...args: any[]) => {
      a.sandbox.runTransaction = run;
      item.lists.push('Вечер');
      return run(...args);
    };
    assert.equal(await save(a), false);
    assert.deepEqual([...activeCollection(a, uid)[0].lists], ['Семья']);
    assert.equal(a.api.getUnsyncedPendingCounts().dirtyItems, 1);
    assert.equal(await save(a), true);
    assert.deepEqual([...activeCollection(a, uid)[0].lists], ['Семья', 'Вечер']);
  } finally { dispose(); }
});

test('Одновременная отправка нескольких пакетов с одинаковым временем не смешивает две версии', async () => {
  const { a, b, uid, save, dispose } = await startPair();
  try {
    for (const [h, start] of [[a, 10], [b, 20]] as const) {
      h.sandbox.Date = class extends Date { static now() { return 1797512556190; } };
      for (let n = 0; n < 9; n++) {
        h.sandbox.items.push(syncTitle(n + start, { dirty: true, description: 'x'.repeat(341000) }));
      }
    }
    assert.deepEqual(await Promise.all([save(a), save(b)]), [true, true]);
    const profile = a.getServerDoc('prof_' + uid)!;
    assert.equal(profile.colChunkCount, 18);
    const all = activeCollection(a, uid);
    assert.deepEqual(all.map(it => it.id).sort((x, y) => x - y), [1, ...Array.from({ length: 19 }, (_, i) => i + 10).filter(n => n !== 19)]);
    const prefix = 'prof_col_' + uid + '_r1797512556190';
    const starts = [a, b].map(h => h.state.writeLog.find(op => op.id.startsWith(prefix))?.id);
    assert.ok(starts.every(Boolean));
    assert.notEqual(starts[0], starts[1]);
    const left = [...a.server.serverDocs.keys()].filter(id => id.startsWith('prof_col_'));
    assert.equal(left.length, profile.colChunkCount);
    assert.ok(left.every(id => id.startsWith(profile.colChunkPrefix)));
  } finally { dispose(); }
});

test('Ошибка второго пакета оставляет целую исходную коллекцию и доступные для повтора правки', async () => {
  const { a, uid, save, dispose } = await startPair();
  try {
    for (let n = 0; n < 9; n++) {
      a.sandbox.items.push(syncTitle(10 + n, { dirty: true, description: 'x'.repeat(341000) }));
    }
    a.faults.failWritePredicate = ops => ops.some(op => op.type === 'set' && op.id.endsWith('_8')) ? 'unavailable' : '';
    assert.equal(await save(a), false);
    assert.deepEqual(activeCollection(a, uid).map(it => it.id), [1]);
    assert.equal(a.api.getUnsyncedPendingCounts().dirtyItems, 9);
    assert.ok(![...a.server.serverDocs.keys()].some(id => id.startsWith('prof_col_' + uid + '_r')));
    a.faults.failWritePredicate = null;
    assert.equal(await save(a), true);
    assert.equal(activeCollection(a, uid).length, 10);
  } finally { dispose(); }
});

test('После потери связи старая версия в ответе сервера не разрешает удалить ещё переключаемую коллекцию', async () => {
  const { a, uid, dispose } = await startPair();
  try {
    const run = a.sandbox.runTransaction;
    let complete: (() => Promise<any>) | undefined;
    a.sandbox.runTransaction = async (...args: any[]) => {
      a.sandbox.runTransaction = run;
      complete = () => run(...args);
      throw makeFirestoreErr('deadline-exceeded');
    };
    await assert.rejects(() => a.api.runSerializedChunkWrite(uid, [syncTitle(33)], {
      transactionalChunkReplace: true, throwOnError: true, expectedRevision: 1000, expectedCount: 1
    }), { code: 'deadline-exceeded' });
    assert.deepEqual(activeCollection(a, uid).map(it => it.id), [1]);
    assert.ok(complete);
    await complete();
    assert.deepEqual(activeCollection(a, uid).map(it => it.id), [33]);
  } finally { dispose(); }
});

test('Повторная очистка старого документа не скрывает фильм, возвращённый на другом устройстве', async () => {
  const { a, b, uid, save, dispose } = await startPair([syncTitle(1), syncTitle(2)]);
  try {
    const id = uid + '_2';
    a.setServerDoc(id, { ...syncTitle(2), userId: uid }, false);
    a.faults.failWritePredicate = ops => ops.some(op => op.type === 'delete' && op.id === id) ? 'unavailable' : '';
    await a.sandbox.batchDeleteItemsWithUndo([a.sandbox.items[1]]);
    assert.ok(a.api.getPendingDeletes(uid).includes(id));
    assert.equal(a.sandbox._recentlyDeletedIds.size, 0);
    assert.deepEqual(activeCollection(a, uid).map(it => it.id), [1]);
    await b.api.forceCloudSyncNow(false);
    b.sandbox.items.push(syncTitle(2, { dirty: true, myNote: 'Возвращён из файла', updatedAt: Date.now() }));
    assert.equal(await save(b), true);
    const fresh = createCloudTestHarness({ server: a.server, uid, storage: a.storage });
    try {
      await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
      await fresh.api.forceCloudSyncNow(true);
      assert.equal(fresh.sandbox.items.find((it: any) => it.id === 2)?.myNote, 'Возвращён из файла');
      assert.equal(activeCollection(fresh, uid).find(it => it.id === 2)?.myNote, 'Возвращён из файла');
      assert.deepEqual([...fresh.api.getPendingDeletes(uid)], []);
    } finally { fresh.dispose(); }
  } finally { dispose(); }
});

test('При одной правке из трёх частей целиком передаётся только изменённая', async () => {
  const { a, uid, save, dispose } = await startPair([1, 2, 3].map(id => syncTitle(id, { description: 'x'.repeat(342000) })));
  try {
    let full = 0, revisions = 0, bytes = 0;
    // Размер JSON для частей коллекции, без служебных данных транспорта и профиля.
    const run = a.sandbox.runTransaction;
    a.sandbox.runTransaction = (db: any, execute: any, opts: any) => run(db, (tx: any) => execute({
      ...tx,
      update(ref: any, data: any) {
        assert.deepEqual(Object.keys(data), ['chunkRev']);
        revisions++;
        bytes += Buffer.byteLength(JSON.stringify(data));
        tx.update(ref, data);
      },
      set(ref: any, data: any, options: any) {
        if (data.isColChunk) {
          full++;
          bytes += Buffer.byteLength(JSON.stringify(data));
        }
        tx.set(ref, data, options);
      }
    }), opts);
    Object.assign(a.sandbox.items[1], { dirty: true, updatedAt: 200, watchedEps: 4 });
    assert.equal(await save(a), true);
    assert.deepEqual([full, revisions], [1, 2]);
    assert.ok(bytes >= 342000 && bytes < 350000, String(bytes));
    const partialBytes = bytes;
    bytes = 0;
    assert.deepEqual(activeCollection(a, uid).map(it => it.watchedEps), [2, 4, 2]);

    // В браузере без Web Crypto нет надёжного сравнения, выдаём полные документы.
    a.sandbox.crypto = undefined;
    Object.assign(a.sandbox.items[0], { dirty: true, updatedAt: 300, watchedEps: 5 });
    assert.equal(await save(a), true);
    assert.deepEqual([full, revisions], [4, 2]);
    assert.ok(bytes > 2.9 * partialBytes && bytes < 3.1 * partialBytes, String(bytes));
    assert.deepEqual(activeCollection(a, uid).map(it => it.watchedEps), [5, 4, 2]);
  } finally { dispose(); }
});

test('Профиль обновился дважды во время чтения. Последняя версия приходит без ручной сверки', async () => {
  const { a, uid, dispose } = await startPair();
  try {
    const load = a.sandbox.loadCollectionChunksFromCloud;
    let resume!: () => void;
    const pause = new Promise<void>(resolve => { resume = resolve; });
    let markRead!: () => void;
    const captured = new Promise<void>(resolve => { markRead = resolve; });
    const revisions: number[] = [];
    a.sandbox.loadCollectionChunksFromCloud = async (...args: any[]) => {
      const first = !revisions.length;
      revisions.push(args[3].version.colRev);
      const result = await load(...args);
      if (first) {
        markRead();
        await pause;
      }
      return result;
    };
    const reading = a.api.syncItemsFromCloud(uid, true, { profFromServer: true });
    await captured;
    for (const rev of [2000, 3000]) {
      const docs = packServerChunksForMock(uid, [syncTitle(1, { myNote: 'Версия ' + rev })], {}, rev, 'phone');
      a.setServerDoc('prof_col_' + uid + '_0', docs['prof_col_' + uid + '_0'], false);
      a.setServerDoc('prof_' + uid, docs['prof_' + uid]);
    }
    resume();
    await reading;
    const limit = Date.now() + 2000;
    while (a.sandbox.items[0]?.myNote !== 'Версия 3000' && Date.now() < limit) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(a.sandbox.items[0].myNote, 'Версия 3000');
    assert.deepEqual(revisions, [1000, 3000]);
  } finally { dispose(); }
});

test('Устаревшая отметка об очистке из кэша не удаляет локальные записи', async () => {
  const { a, uid, dispose } = await startPair();
  try {
    Object.assign(a.sandbox.prof, { colCount: 0, colChunkCount: 0, colRev: 2000, colClearedRev: 2000 });
    assert.equal(await a.api.syncItemsFromCloud(uid, true, { profFromServer: false }), false);
    assert.equal(a.sandbox.items[0]?.myNote, 'Старая заметка');
    assert.equal(activeCollection(a, uid).length, 1);
  } finally { dispose(); }
});

for (const mode of ['confirmed', 'failed', 'stale']) {
  test('Перенос дополняет существующую запись только после проверки снимка. Сценарий ' + mode, async () => {
    const { a, uid, dispose } = await startPair();
    try {
      const source = [syncTitle(1, { myNote: 'Другой текст' })];
      a.storage.idbMap.set('items_local_user', source);
      a.sandbox.dlgOpen = async () => 'migrate';
      a.sandbox.findDuplicateMatch = (_: any, pool: any[]) => pool[0];
      a.sandbox.mergeTwoDuplicateItems = (old: any, local: any) => ({ ...old, myNote: local.myNote });
      a.sandbox.preparePreOperationJsonSnapshot = (key: string) => ({ key, note: a.sandbox.items[0].myNote });
      a.sandbox.isCurrentBackupSnapshot = () => true;
      let saved: any;
      a.sandbox.persistPreOpSnapshotToSafetyCache = async (value: any) => {
        saved = value;
        if (mode === 'stale') source[0].myNote = 'Свежая правка';
        return mode !== 'failed';
      };
      const ok = await a.sandbox.checkMigrateLocalItemsToCloud(true);
      assert.deepEqual(saved, {key: 'import_merge', note: 'Старая заметка'});
      assert.equal(ok, mode === 'confirmed');
      assert.equal(activeCollection(a, uid)[0].myNote, ok ? 'Другой текст' : 'Старая заметка');
      assert.equal(a.sandbox.items[0].myNote, ok ? 'Другой текст' : 'Старая заметка');
      assert.deepEqual(a.storage.idbMap.get('items_local_user'), source);
    } finally { dispose(); }
  });
}

test('Возврат сети и показ страницы во время чтения IndexedDB дожидаются локальных правок', async () => {
  const uid = 'slow_local_read';
  const server = createSharedServer(packServerChunksForMock(uid, [syncTitle(1, { myNote: 'С компьютера' })]));
  const h = createCloudTestHarness({ server, uid });
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  try {
    let entered!: () => void;
    const reached = new Promise<void>(resolve => { entered = resolve; });
    h.sandbox.loadLocalItemsAsync = async () => {
      entered();
      await paused;
      return [syncTitle(1, { watchedEps: 8, dirty: true, _syncBase: { watchedEps: 2 } })];
    };
    h.storage.localStorageMap.set('colChunksDirty_' + uid, '1');
    const login = h.api.activateCloudUserSession(h.sandbox.auth.currentUser);
    await reached;
    for (const reason of ['pageshow', 'visible', 'online']) h.sandbox.triggerInitialCloudSyncResume(reason);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.state.readLog.length, 0);
    assert.equal(h.state.writeLog.length, 0);
    assert.equal(h.api.getState().initialSyncDone, false);
    assert.equal(await h.api.forceCloudSyncNow(true), false);
    release();
    await login;
    const limit = Date.now() + 2000;
    while ((!h.api.getState().initialSyncDone || h.api.getUnsyncedPendingCounts().total) && Date.now() < limit) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const row = activeCollection(h, uid)[0];
    assert.equal(row.myNote, 'С компьютера');
    assert.equal(row.watchedEps, 8);
    assert.equal(h.sandbox.items[0].myNote, row.myNote);
    assert.equal(h.sandbox.items[0].watchedEps, row.watchedEps);
  } finally { release(); h.dispose(); }
});

for (const mode of ['online', 'reload', 'other-device']) {
  test('Удаление последней записи без сети завершается после подключения. Сценарий ' + mode, async () => {
    const { a, b, uid, save, dispose } = await startPair();
    let next;
    try {
      a.setOnline(false);
      await a.sandbox.batchDeleteItemsWithUndo(a.sandbox.items);
      assert.equal(a.api.getPendingDeletes(uid).length, 1);
      if (mode === 'other-device') {
        b.sandbox.items.push(syncTitle(2, { dirty: true }));
        assert.equal(await save(b), true);
      }
      if (mode === 'reload') {
        next = createCloudTestHarness({ server: a.server, uid, storage: a.storage, online:false });
        await next.api.activateCloudUserSession(next.sandbox.auth.currentUser);
      }
      const h = next || a;
      h.setOnline(true);
      assert.equal(await h.api.forceCloudSyncNow(true), true);
      assert.deepEqual(activeCollection(h, uid).map(x => x.id), mode === 'other-device' ? [2] : []);
      assert.deepEqual([...h.api.getPendingDeletes(uid)], []);
      assert.equal(h.sandbox.isExplicitEmptyDeletePending(uid), false);
    } finally { next?.dispose(); dispose(); }
  });
}

for (const mode of ['cleanup', 'shared-tab']) {
  test('Соседняя вкладка не возвращает удалённую коллекцию. Сценарий ' + mode, async () => {
    const { a, b, uid, save, dispose } = await startPair();
    try {
      if (mode === 'cleanup') {
        a.faults.failWritePredicate = ops => ops.some(op => op.type === 'delete') ? 'permission-denied' : '';
      }
      await a.sandbox.batchDeleteItemsWithUndo(a.sandbox.items);
      if (mode === 'cleanup') {
        assert.ok(a.api.getPendingDeletes(uid).length);
        a.faults.failWritePredicate = null;
        assert.equal(await a.api.flushPendingCloudChanges(), true);
      } else {
        b.api.setCloudSyncMeta(a.api.getCloudSyncMeta(uid), uid);
      }
      assert.equal(await b.api.forceCloudSyncNow(true), true);
      assert.equal(b.sandbox.items.length, 0);
      b.sandbox.items.push(syncTitle(2, { dirty: true }));
      assert.equal(await save(b), true);
      assert.deepEqual(activeCollection(a, uid).map(it => it.id), [2]);
    } finally { dispose(); }
  });
}

test('Старое поштучное хранилище не отправляет заметку до выбора текста', async () => {
  const { a, uid, dispose } = await startPair();
  try {
    a.api.setChunkStorageDenied(true);
    const it = a.sandbox.items[0];
    Object.assign(it, { myNote: 'Локальная', _noteVariants: ['Другая'], dirty: true });
    assert.equal(await a.api.flushPendingCloudChanges(), false);
    await a.api.cloudSave(it);
    assert.equal(a.getServerDoc(uid + '_1'), undefined);
    assert.equal(it.dirty, true);
    assert.deepEqual(it._noteVariants, ['Другая']);
    delete it._noteVariants;
    assert.equal(await a.api.flushPendingCloudChanges(), true);
    assert.equal(a.getServerDoc(uid + '_1')?.myNote, 'Локальная');
  } finally { dispose(); }
});

test('После повторного импорта тот же номер не удаляется при сверке и следующем входе', async () => {
  const {a, uid, dispose} = await startPair([syncTitle(1), syncTitle(2)]);
  try {
    const doc = uid + '_2';
    a.setServerDoc(doc, {...syncTitle(2), userId:uid}, false);
    a.faults.failWritePredicate = ops => ops.some(op => op.type === 'delete' && op.id === doc) ? 'unavailable' : '';
    await a.sandbox.batchDeleteItemsWithUndo([a.sandbox.items[1]]);
    assert.ok(a.api.getPendingDeletes(uid).includes(doc));
    const restored = syncTitle(2, {myNote:'Из JSON', updatedAt:Date.now()});
    a.sandbox._recentlyDeletedIds.add('2');
    a.sandbox.clearRestoredItemDeletes([restored], 'другой-профиль');
    assert.ok(a.api.getPendingDeletes(uid).includes(doc));
    a.sandbox.clearRestoredItemDeletes([restored], uid);
    assert.ok(!a.sandbox._recentlyDeletedIds.has('2'));
    assert.ok(!a.api.getPendingDeletes(uid).includes(doc));
    a.faults.failWritePredicate = null;
    a.sandbox.items.push(restored);
    assert.ok((await a.sandbox.batchSaveItems([restored])).synced);
    await a.api.forceCloudSyncNow(false);
    const fresh = createCloudTestHarness({server:a.server, uid, storage:a.storage});
    try {
      await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
      await fresh.api.forceCloudSyncNow(true);
      assert.equal(fresh.sandbox.items.find((it:any) => it.id === 2)?.myNote, 'Из JSON');
      assert.equal(activeCollection(fresh, uid).find(it => it.id === 2)?.myNote, 'Из JSON');
    } finally { fresh.dispose(); }
  } finally { dispose(); }
});

test('Перенос из локального режима сохраняет спорную запись отдельно от двух одноимённых в облаке', async () => {
  const versions = [1984,2021].map((year,i) => syncTitle(i+1, {title:'Дюна', year, category:'Фильм', rating:''}));
  const {a, uid, dispose} = await startPair(versions);
  try {
    const source = [syncTitle(3,{title:'Дюна',category:'Фильм',rating:'7'})];
    a.storage.idbMap.set('items_local_user', source);
    a.sandbox.dlgOpen = async () => 'migrate';
    a.sandbox.createFastDuplicateIndex = (pool:any[]) => ({add() {}, findAll:() => pool});
    assert.ok(await a.sandbox.checkMigrateLocalItemsToCloud(true));
    assert.deepEqual(activeCollection(a, uid).map(it => [it.id,it.rating || '']), [[1,''],[2,''],[3,'7']]);
    assert.deepEqual(a.storage.idbMap.get('items_local_user'), source);
  } finally { dispose(); }
});

test('Обложка А → Б на другом устройстве → А получает новую действующую ссылку', async () => {
  const uid = 'photo-test';
  const server = createSharedServer(packServerChunksForMock(uid, [], {}, 1000, 'init'));
  const a = createCloudTestHarness({ server, uid });
  const b = createCloudTestHarness({ server, uid });
  const picture = (value: string) => 'data:image/png;base64,' + Buffer.from(value.repeat(600)).toString('base64');
  const cover = () => a.getServerDoc('prof_' + uid)!.cover;
  const pathOf = (url: string) => decodeURIComponent(url.split('/o/')[1].split('?')[0]);
  try {
    await a.api.activateCloudUserSession(a.sandbox.auth.currentUser);
    a.sandbox.prof.cover = picture('a');
    assert.equal(await a.api.profCloud(), true);
    const first = cover();
    await b.api.activateCloudUserSession(b.sandbox.auth.currentUser);
    assert.equal(b.sandbox.prof.cover, first);
    b.sandbox.prof.cover = picture('b');
    assert.equal(await b.api.profCloud(), true);
    const second = cover();
    for (let i = 0; i < 100 && a.sandbox.prof.cover !== second; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(a.sandbox.prof.cover, second);
    assert.ok(!server.storageFiles.has(pathOf(first)));
    a.sandbox.prof.cover = picture('a');
    assert.equal(await a.api.profCloud(), true);
    const restored = cover();
    const file = server.storageFiles.get(pathOf(restored));
    assert.ok(file && restored.endsWith(file.token));
    assert.ok(!server.storageFiles.has(pathOf(second)));
  } finally { a.dispose(); b.dispose(); }
});

test('Объединённое аниме сохраняется после сверки со вторым устройством и повторного входа', async () => {
  const film = {category:'Аниме', format:'MOVIE', status:'Просмотрено/Прочитано',
    eps:1, watchedEps:1, year:2016, completedAt:1600000000000};
  const {a,b,uid,dispose} = await startPair([
    syncTitle(1,{...film, title:'A Silent Voice', titleOrig:'聲の形', mal:28851, aniId:20954,
      rating:'9', myNote:'Кино', addedAt:1500000000000}),
    syncTitle(2,{...film, title:'Форма голоса', titleOrig:'映画 聲の形', category:'Фильм',
      tmdb:'movie/378064', isTmdbAnime:true, myNote:'Пересмотр', fav:true, lists:['Лучшее'],
      addedAt:1550000000000, rewatchCount:2, lastCompletedAt:1700000000000}),
    syncTitle(3)
  ]);
  try {
    const s = a.sandbox;
    Object.assign(s, {num:(v:any) => Number(v)||0, hasRu:(v:string) => /[А-я]/.test(v), saveUncertainMatchesCache() {}});
    vm.runInContext(appPart('function mergeTwoDuplicateItems(', 'function detectCollectionDuplicateGroups(') +
      appPart('function hasExternalCatalogId(', 'function getLinkAttemptsMap(') +
      appPart('async function saveMergedRecords(', 'async function commitDuplicateGroupsMerge('), s);
    const plan = vm.runInContext(`KirokuEngine.planDuplicateMerge(items, [items.filter(x=>x.id !== 3)],
      it => it.id === 1 ? 1 : 0, mergeTwoDuplicateItems, {uid:user.uid, getDocIdFn:getCloudDocId})`, s);
    assert.ok((await s.saveMergedRecords(plan)).synced);
    await b.api.forceCloudSyncNow(true);
    const fresh = createCloudTestHarness({server:a.server,uid,storage:a.storage});
    try {
      await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
      await fresh.api.forceCloudSyncNow(true);
      for (const list of [activeCollection(a,uid), b.sandbox.items, fresh.sandbox.items]) {
        assert.deepEqual([...list].map(it => it.id).sort(),[1,3]);
        const kept = list.find((it:any) => it.id === 1);
        assert.deepEqual([kept.mal,kept.aniId,kept.tmdb,kept.status,kept.fav,kept.rating,kept.watchedEps,
          kept.addedAt, kept.completedAt, kept.lastCompletedAt, kept.rewatchCount, kept.myNote, ...kept.lists],
          [28851,20954,'movie/378064',film.status,true,'9',1,1500000000000,1600000000000,1700000000000,2,'Кино\nПересмотр','Лучшее']);
      }
    } finally { fresh.dispose(); }
  } finally { dispose(); }
});

test('Подтверждённая пара и её отмена синхронизируются без потери новых правок и дат', async () => {
  const film = {title:'Форма голоса',format:'MOVIE',year:2016,status:'Просмотрено/Прочитано',
    completedAt:1600000000000,eps:1,watchedEps:1};
  const {a,b,uid,dispose} = await startPair([
    syncTitle(1,{...film,category:'Аниме',cardSource:'AniList',mal:28851,extSrc:'TMDB',extRating:'8.7',rating:'9',myNote:'А'}),
    syncTitle(2,{...film,category:'Фильм',cardSource:'iTunes',videoKey:'itunes:12345',rating:'7',myNote:'Б',fav:true,
      lastCompletedAt:1700000000000,rewatchCount:2,lists:['Кино']}),
    syncTitle(3)
  ]);
  try {
    const s = a.sandbox;
    Object.assign(s,{saveUncertainMatchesCache(){}});
    vm.runInContext(appPart('async function saveMergedRecords(', 'async function commitDuplicateGroupsMerge('),s);
    const plan = vm.runInContext(`KirokuEngine.planDuplicateMerge(items, [items.filter(x=>x.id !== 3)],
      it => it.id === 1 ? 1 : 0, KirokuEngine.linkSavedPair, {uid:user.uid,getDocIdFn:getCloudDocId})`,s);
    assert.ok((await s.saveMergedRecords(plan)).synced);
    await b.api.forceCloudSyncNow(true);
    const second = b.sandbox;
    const item = second.items.find((x:any)=>x.id===1);
    assert.equal(second.items.length,2);
    assert.equal(item.confirmedLinks[0].card.videoKey,'itunes:12345');
    assert.deepEqual([item.fav,item.myNote,item.rating,item.cardSource,item.extSrc,item.rewatchCount],
      [true,'А\nБ','9','AniList','TMDB',2]);
    item.rating = '10';
    const restored = second.KirokuEngine.separateVideoLink(item,item.confirmedLinks[0]);
    second.clearRestoredItemDeletes(restored,uid);
    second.items = [...restored,second.items.find((x:any)=>x.id===3)];
    assert.ok((await second.batchSaveItems(restored)).synced);
    await a.api.forceCloudSyncNow(true);
    const fresh = createCloudTestHarness({server:a.server,uid,storage:a.storage});
    try {
      await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
      await fresh.api.forceCloudSyncNow(true);
      for (const list of [activeCollection(a,uid),s.items,fresh.sandbox.items]) {
        assert.equal(list.length,3);
        const first = list.find((x:any)=>x.id===1), other = list.find((x:any)=>x.id===2);
        assert.ok(!first.confirmedLinks?.length && !first.fav);
        assert.deepEqual([first.rating,first.myNote,first.completedAt,first.cardSource,first.extSrc],
          ['10','А',film.completedAt,'AniList','TMDB']);
        assert.deepEqual([other.myNote,other.fav,other.rating,other.lastCompletedAt,other.rewatchCount,other.videoKey],
          ['Б',true,'7',1700000000000,2,'itunes:12345']);
      }
    } finally {fresh.dispose();}
  } finally {dispose();}
});

test('Одновременная отвязка одной карточки и привязка другой не возвращают старую связь', async () => {
  const link = (id:number) => ({card:{category:'Фильм',title:'Пример',year:2016,videoKey:'itunes:'+id,cardSource:'iTunes'}});
  const {a,b,uid,save,dispose} = await startPair([syncTitle(1,{confirmedLinks:[link(10)]})]);
  try {
    const first = a.sandbox.items[0], second = b.sandbox.items[0];
    delete first.confirmedLinks;
    first.dirty = true;
    second.confirmedLinks = [link(10),link(20)];
    second.dirty = true;
    assert.deepEqual(await Promise.all([save(a),save(b)]),[true,true]);
    await a.api.forceCloudSyncNow(true);
    await b.api.forceCloudSyncNow(true);
    for (const list of [activeCollection(a,uid),a.sandbox.items,b.sandbox.items]) {
      assert.deepEqual([...list[0].confirmedLinks].map(link=>link.card.videoKey),['itunes:20']);
    }
  } finally {dispose();}
});

test('A Silent Voice удаляется из избранного и коллекции. Повтор и новый вход сохраняют «Форму голоса»', async () => {
  const film = { status: 'Просмотрено/Прочитано', eps: 1, watchedEps: 1, completedAt: 90 };
  const original = syncTitle(1, { ...film, title: 'Форма голоса', category: 'Аниме', mal: 28851, rating: '9' });
  const duplicate = syncTitle(2, { ...film, title: 'A Silent Voice', category: 'Фильм', fav: true });
  const { a, b, uid, dispose } = await startPair([original, duplicate]);
  const id = uid + '_2';
  const check = (list: any[]) => {
    assert.equal(list.length, 1);
    const [row] = list;
    for (const key of ['id', 'title', 'rating', 'status', 'completedAt', 'watchedEps', 'myNote', 'mal']) {
      assert.equal(row[key], (original as Record<string, any>)[key], key);
    }
    assert.ok(!row.fav);
  };
  try {
    a.setServerDoc(id, { ...duplicate, userId: uid }, false);
    a.faults.failWritePredicate = ops => ops.some(op => op.id === id && op.type === 'delete') ? 'permission-denied' : '';
    await a.sandbox.batchDeleteItemsWithUndo([a.sandbox.items.find((row: any) => row.id === 2)]);
    check(activeCollection(a, uid));
    assert.deepEqual([...a.api.getPendingDeletes(uid)], [id]);
    assert.equal(a.api.getState().cloudAccessError, 'permission-denied');
    const before = a.state.refreshTokenCount;
    assert.equal(await a.api.forceCloudSyncNow(true), false);
    assert.ok(a.state.refreshTokenCount > before);
    assert.deepEqual([...a.api.getPendingDeletes(uid)], [id]);

    // Другой клиент уже удалил отдельный документ. Сбой подтверждения
    // транзакции для отсутствующего тайтла не должен зациклить повтор.
    a.faults.failWritePredicate = null;
    await b.sandbox.deleteDoc(b.sandbox.doc(b.sandbox.db, 'items', id));
    const transaction = a.sandbox.runTransaction;
    a.sandbox.runTransaction = (db: any, execute: any, opts: any) => transaction(db, (tx: any) => execute({
      ...tx, get: (ref: any) => {
        if (ref.id === id) throw makeFirestoreErr('permission-denied');
        return tx.get(ref);
      }
    }), opts);
    assert.equal(await a.sandbox.triggerOneClickPendingFlush(), true);
    assert.equal(a.api.getState().cloudAccessError, '');
    assert.equal(a.api.getUnsyncedPendingCounts().total, 0);
    assert.deepEqual([...a.api.getPendingDeletes(uid)], []);
    check(activeCollection(a, uid));
    assert.equal(await b.api.forceCloudSyncNow(true), true);
    check(b.sandbox.items);
    const fresh = createCloudTestHarness({ server: a.server, uid, storage: a.storage });
    try {
      await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
      check(fresh.sandbox.items);
      assert.deepEqual([...fresh.api.getPendingDeletes(uid)], []);
    } finally { fresh.dispose(); }
  } finally { dispose(); }
});

test('Поштучное удаление после сбоя пропускает отсутствующий ID и оставляет оригинал', async () => {
  const uid = 'old_owner';
  const original = { ...syncTitle(1), userId: uid };
  const legacy = { ...syncTitle(2), userId: uid };
  const h = createCloudTestHarness({ uid, server: createSharedServer({
    [uid + '_1']: original, '2': legacy, ['prof_' + uid]: { kind: 'profile', isProfile: true, userId: uid, colCount: 2 }
  }) });
  try {
    h.faults.failWritePredicate = ops => ops.some(op => op.id.startsWith('prof_col_')) ? 'permission-denied' : '';
    await h.api.activateCloudUserSession(h.sandbox.auth.currentUser);
    assert.equal(h.api.getState().chunkStorageDenied, true);
    const missing = uid + '_2';
    h.faults.failWritePredicate = ops => ops.some(op => op.type === 'delete' && !h.getServerDoc(op.id)) ? 'permission-denied' : '';
    h.setOnline(false);
    await h.sandbox.batchDeleteItemsWithUndo([h.sandbox.items.find((it: any) => it.id === 2)]);
    assert.ok(h.api.getPendingDeletes(uid).includes(missing));
    h.setOnline(true);
    assert.equal(await h.api.flushPendingCloudChanges(), true);
    assert.deepEqual(h.getServerDoc(uid + '_1'), original);
    assert.equal(h.getServerDoc('2'), undefined);
    assert.deepEqual([...h.api.getPendingDeletes(uid)], []);
    assert.ok(!h.state.writeLog.some(op => op.id === missing));
  } finally { h.dispose(); }
});

test('Отказ при проверке отсутствующей записи сохраняет очередь до ответа сервера после перезагрузки', async () => {
  const { a, uid, dispose } = await startPair([syncTitle(1), syncTitle(2, { fav: true })]);
  const id = uid + '_2';
  let fresh;
  try {
    const read = a.sandbox.getDocFromServer;
    a.sandbox.getDocFromServer = (ref: any) => {
      if (ref.id === id) throw makeFirestoreErr('permission-denied');
      return read(ref);
    };
    a.faults.failQueryCode = 'permission-denied';
    await a.sandbox.batchDeleteItemsWithUndo([a.sandbox.items[1]]);
    assert.equal(a.api.getState().cloudAccessError, 'permission-denied');
    assert.deepEqual([...a.api.getPendingDeletes(uid)], [id]);
    assert.deepEqual(activeCollection(a, uid).map(row => row.id), [1]);

    fresh = createCloudTestHarness({ server: a.server, storage: a.storage, uid, online: false });
    await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
    assert.deepEqual([...fresh.api.getPendingDeletes(uid)], [id]);
    fresh.setOnline(true);
    const serverRead = fresh.sandbox.getDocFromServer;
    for (const metadata of [{ fromCache: true }, { fromCache: false, hasPendingWrites: true }]) {
      fresh.sandbox.getDocFromServer = async (ref: any) => {
        const snap = await serverRead(ref);
        return ref.id === id ? { ...snap, metadata } : snap;
      };
      assert.equal(await fresh.api.forceCloudSyncNow(true), false);
      assert.deepEqual([...fresh.api.getPendingDeletes(uid)], [id]);
    }
    fresh.sandbox.getDocFromServer = serverRead;
    assert.equal(await fresh.api.forceCloudSyncNow(true), true);
    assert.deepEqual([...fresh.api.getPendingDeletes(uid)], []);
    assert.deepEqual(activeCollection(fresh, uid).map(row => row.id), [1]);
    assert.ok(!fresh.state.writeLog.some(op => op.id === id));
  } finally { fresh?.dispose(); dispose(); }
});

test('Удаление по очереди не снимает новую команду с тем же ID во время ответа сервера', async () => {
  const { a, uid, dispose } = await startPair([syncTitle(1), syncTitle(2)]);
  const id = uid + '_2';
  try {
    const read = a.sandbox.getDocFromServer;
    a.sandbox.getDocFromServer = async (ref: any) => {
      const snap = await read(ref);
      if (ref.id === id) {
        a.sandbox.getDocFromServer = read;
        // Повторное удаление после возврата карточки уже относится к следующей версии.
        a.api.addPendingDeletes([id], uid);
      }
      return snap;
    };
    await a.sandbox.batchDeleteItemsWithUndo([a.sandbox.items[1]]);
    assert.deepEqual([...a.sandbox.pendingTitleDeletes(uid)], [id]);
    assert.equal(await a.api.flushPendingCloudChanges(), true);
    assert.deepEqual([...a.api.getPendingDeletes(uid)], []);
    assert.deepEqual(activeCollection(a, uid).map(row => row.id), [1]);
  } finally { dispose(); }
});

test('818 карточек и одно удаление. Повтор после сбоя чтения не перезаписывает коллекцию', () => checkPendingRetry('unavailable'));
test('818 карточек и одно удаление. После перезагрузки get по-прежнему запрещён правилами', () => checkPendingRetry('permission-denied'));

async function checkPendingRetry(code: 'permission-denied' | 'unavailable') {
  const film = { status: 'Просмотрено/Прочитано', eps: 1, watchedEps: 1, completedAt: 90 };
  const rows = Array.from({ length: 818 }, (_, n) => syncTitle(n + 1, { description: 'я'.repeat(560) }));
  rows[0] = syncTitle(1, { ...film, title: 'Форма голоса', category: 'Аниме', mal: 28851, rating: '9' });
  const duplicate = syncTitle(819, { ...film, title: 'A Silent Voice', category: 'Фильм', fav: true });
  const { a, uid, dispose } = await startPair([...rows, duplicate]);
  const id = uid + '_819';
  let fresh;
  try {
    const blockRead = (h: typeof a) => {
      const read = h.sandbox.getDocFromServer;
      h.sandbox.getDocFromServer = (ref: any) => {
        if (ref.id === id) throw makeFirestoreErr(code);
        return read(ref);
      };
    };
    blockRead(a);
    a.faults.restStatusOverride = 503;
    a.faults.failQueryCode = 'permission-denied';
    await a.sandbox.batchDeleteItemsWithUndo([a.sandbox.items.find((row: any) => row.id === 819)]);
    const saved = activeCollection(a, uid);
    assert.equal(saved.length, 818);
    assert.equal(a.api.getState().cloudAccessError, code);
    assert.deepEqual([...a.api.getPendingDeletes(uid)], [id]);
    const version = a.getServerDoc('prof_' + uid)?.colRev;
    assert.ok(a.getServerDoc('prof_' + uid)?.colChunkCount > 1);

    // После перезагрузки доступна выборка владельца, но прямое чтение по-прежнему не работает.
    fresh = createCloudTestHarness({ server: a.server, uid, storage: a.storage, online: false });
    await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
    assert.deepEqual([...fresh.api.getPendingDeletes(uid)], [id]);
    blockRead(fresh);
    fresh.setOnline(true);
    assert.equal(await fresh.api.forceCloudSyncNow(true), true);
    assert.deepEqual([...fresh.api.getPendingDeletes(uid)], []);
    assert.equal(fresh.api.getUnsyncedPendingCounts().total, 0);
    assert.equal(fresh.api.getState().cloudAccessError, '');
    assert.equal(fresh.getServerDoc('prof_' + uid)?.colRev, version);
    if (code === 'permission-denied') {
      assert.ok(fresh.state.readLog.some(req => req.op === 'getDocsFromServer'));
    } else {
      assert.ok(fresh.state.restLog.some(req => req.url.endsWith('/documents:batchGet') && req.status === 200));
    }
    assert.deepEqual(fresh.state.writeLog, []);
    assert.deepEqual(deepClone(activeCollection(fresh, uid)), deepClone(saved));
    assert.equal(fresh.sandbox.items.length, 818);
    assert.ok(!fresh.sandbox.items.some((row: any) => row.id === 819));
    const kept = fresh.sandbox.items.find((row: any) => row.id === 1);
    assert.deepEqual([kept.title, kept.rating, kept.status, kept.watchedEps, kept.completedAt, !!kept.fav],
      ['Форма голоса', '9', film.status, 1, 90, false]);
  } finally { fresh?.dispose(); dispose(); }
}

test('Повтор очистки без доступа к записи коллекции завершает только подтверждённое удаление', async () => {
  const { a, uid, dispose } = await startPair([syncTitle(1), syncTitle(2)]);
  const id = uid + '_2';
  try {
    a.faults.failReadDocIds.add(id);
    a.faults.restStatusOverride = 503;
    await a.sandbox.batchDeleteItemsWithUndo([a.sandbox.items[1]]);
    assert.deepEqual([...a.api.getPendingDeletes(uid)], [id]);
    const writes = a.state.writeLog.length;
    a.faults.failWriteCode = 'unavailable';
    a.faults.restStatusOverride = null;
    a.faults.failReadDocIds.clear();
    assert.equal(await a.sandbox.triggerOneClickPendingFlush(), true);
    assert.deepEqual([...a.api.getPendingDeletes(uid)], []);
    assert.equal(a.state.writeLog.length, writes);
    assert.deepEqual(activeCollection(a, uid).map(row => row.id), [1]);
  } finally { dispose(); }
});

test('Резервная проверка не снимает удаление по HTTP 404, неполному ответу или ответу о другом документе', async () => {
  const { a, uid, dispose } = await startPair();
  const id = uid + '_2';
  try {
    a.api.addPendingDeletes([id], uid, true);
    a.faults.failReadDocIds.add(id);
    const fetch = a.sandbox.fetch;
    const readTime = new Date().toISOString();
    const wrongPath = 'projects/' + a.sandbox.firebaseConfig.projectId + '/databases/(default)/documents/items/' + uid + '_1';
    for (const [status, body] of [[404, {}], [200, []], [200, [{ readTime }]], [200, [{ readTime, missing: wrongPath }]], [403, {}]]) {
      if (status === 403) a.faults.failQueryCode = 'permission-denied';
      a.sandbox.fetch = async (url: string, opts: any) => url.endsWith('/documents:batchGet')
        ? { ok: status === 200, status, json: async () => body } : fetch(url, opts);
      assert.equal(await a.api.flushPendingCloudChanges(), false);
      assert.deepEqual([...a.api.getPendingDeletes(uid)], [id]);
    }
    assert.equal(a.api.getState().cloudAccessError, 'permission-denied');
    assert.deepEqual(a.state.writeLog, []);
    a.sandbox.fetch = fetch;
    a.faults.failQueryCode = '';
    assert.equal(await a.api.forceCloudSyncNow(true), true);
    assert.deepEqual([...a.api.getPendingDeletes(uid)], []);
  } finally { dispose(); }
});

test('Резервная проверка существующего документа требует подтверждения транзакции и не мешает новой правке', async () => {
  const { a, uid, dispose } = await startPair();
  const id = uid + '_2';
  try {
    a.setServerDoc(id, { ...syncTitle(2, { fav: true }), userId: uid }, false);
    a.api.addPendingDeletes([id], uid, true);
    const read = a.sandbox.getDocFromServer;
    a.sandbox.getDocFromServer = (ref: any) => {
      if (ref.id === id) throw makeFirestoreErr('deadline-exceeded');
      return read(ref);
    };
    a.faults.failWritePredicate = ops => ops.some(op => op.id === id && op.type === 'delete') ? 'permission-denied' : '';
    assert.equal(await a.api.flushPendingCloudChanges(), false);
    assert.equal(a.api.getState().cloudAccessError, 'permission-denied');
    assert.ok(a.getServerDoc(id));
    assert.deepEqual([...a.api.getPendingDeletes(uid)], [id]);
    Object.assign(a.sandbox.items[0], { myNote: 'Новая заметка', dirty: true, updatedAt: 300 });
    a.faults.failWritePredicate = null;
    assert.equal(await a.api.forceCloudSyncNow(true), true);
    assert.equal(a.getServerDoc(id), undefined);
    assert.equal(activeCollection(a, uid)[0].myNote, 'Новая заметка');
    assert.deepEqual([...a.api.getPendingDeletes(uid)], []);
    assert.ok(a.state.restLog.some(req => req.url.endsWith('/documents:batchGet')));
  } finally { dispose(); }
});

test('Резервная проверка старого ID принимает только подтверждённую выборку владельца', async () => {
  const { a, uid, dispose } = await startPair();
  try {
    a.api.addPendingDeletes(['42'], uid, true);
    a.faults.failQueryCode = 'unavailable';
    const fetch = a.sandbox.fetch;
    const readTime = new Date().toISOString();
    const wrongOwner = encodeRestDoc(a.sandbox.firebaseConfig.projectId, '99', { userId: 'other' });
    for (const body of [[], [{}], [{ document: wrongOwner, readTime }]]) {
      a.sandbox.fetch = async () => ({ status: 200, ok: true, json: async () => body });
      assert.equal(await a.api.flushPendingCloudChanges(), false);
      assert.deepEqual([...a.api.getPendingDeletes(uid)], ['42']);
    }
    a.sandbox.fetch = fetch;
    assert.equal(await a.api.forceCloudSyncNow(true), true);
    assert.deepEqual([...a.api.getPendingDeletes(uid)], []);
    assert.deepEqual(a.state.writeLog, []);
    assert.ok(a.state.restLog.some(req => req.url.endsWith('/documents:runQuery')));
  } finally { dispose(); }
});

test('Повтор очистки через «Отправить сейчас» и «Повторить» убирает предупреждение только после ответа сервера', async () => {
  const { a, uid, dispose } = await startPair();
  try {
    const id = uid + '_2';
    a.api.addPendingDeletes([id], uid, true);
    a.faults.failReadDocIds.add(id);
    a.faults.restStatusOverride = 503;
    a.api.setSync();
    const banner = a.api.getEl('cloudStatusBanner');
    const action = () => banner.children[1].children[0];
    assert.match(action().textContent, /Отправить сейчас/);
    assert.equal(await action().onclick(), false);
    assert.match(banner.children[0].children[0].textContent, /Нет связи с сервером Firebase/);
    assert.match(action().textContent, /Повторить/);
    assert.deepEqual([...a.api.getPendingDeletes(uid)], [id]);

    a.faults.restStatusOverride = null;
    let retry;
    a.sandbox.forceCloudSyncNow = (manual: boolean) => (retry = a.api.forceCloudSyncNow(manual));
    action().onclick();
    assert.equal(await retry, true);
    assert.equal(banner.style.display, 'none');
    assert.deepEqual([...a.api.getPendingDeletes(uid)], []);
    assert.deepEqual(a.state.writeLog, []);
  } finally { dispose(); }
});

test('Сверка удаления не принимает устаревшие, неполные данные или карточку, которая ещё есть в облаке', async () => {
  const { a, uid, dispose } = await startPair();
  const id = uid + '_2', profile = 'prof_' + uid, part = 'prof_col_' + uid + '_0';
  const published = a.getServerDoc(profile)!;
  const chunk = a.getServerDoc(part)!;
  const flush = () => a.sandbox.removeVerifiedDocuments(uid, [id], () => true, { published, acknowledge: true });
  const retained = async (code = 'collection-conflict') => {
    await assert.rejects(flush(), { code });
    assert.deepEqual([...a.api.getPendingDeletes(uid)], [id]);
  };
  try {
    a.api.addPendingDeletes([id], uid, true);
    a.sandbox.getDocFromServer = () => { throw makeFirestoreErr('permission-denied'); };
    a.faults.forceFromCacheReads = true;
    await retained();
    a.faults.forceFromCacheReads = false;
    a.setServerDoc(profile, { ...published, colRev: published.colRev + 1 }, false);
    await retained();
    a.setServerDoc(profile, published, false);
    for (const invalid of [null, { ...chunk, chunkRev: published.colChunkRev + 1 },
      { ...chunk, payloadJson: '[]' }, { ...chunk, payloadJson: JSON.stringify([syncTitle(2)]) }]) {
      a.setServerDoc(part, invalid, false);
      await retained();
    }
    a.setServerDoc(part, chunk, false);
    a.setServerDoc(id, { ...syncTitle(2), userId: uid }, false);
    await retained('permission-denied');
    assert.ok(a.getServerDoc(id));
    a.setServerDoc(id, null, false);
    await flush();
    assert.deepEqual([...a.api.getPendingDeletes(uid)], []);
    assert.deepEqual(a.state.writeLog, []);
  } finally { dispose(); }
});

test('Сверка удаления после отказа batchGet использует один запрос владельца для нескольких групп', async () => {
  const { a, uid, dispose } = await startPair();
  try {
    const ids = Array.from({ length: 8 }, (_, i) => uid + '_' + (i + 2));
    a.api.addPendingDeletes(ids, uid, true);
    for (const id of ids) a.faults.failReadDocIds.add(id);
    const fetch = a.sandbox.fetch;
    a.sandbox.fetch = async (url: string, opts: any) => url.endsWith('/documents:batchGet')
      ? { ok: false, status: 403, json: async () => ({}) } : fetch(url, opts);
    a.faults.failQueryCode = 'unavailable';
    assert.equal(await a.api.flushPendingCloudChanges(), true);
    assert.deepEqual([...a.api.getPendingDeletes(uid)], []);
    assert.equal(a.state.restLog.filter(req => req.url.endsWith('/documents:runQuery')).length, 1);
    assert.deepEqual(a.state.writeLog, []);
  } finally { dispose(); }
});

for (const phoneFirst of [true, false]) {
  test('Более поздняя оценка не меняет время прогресса. Первым отправляет ' + (phoneFirst ? 'телефон' : 'ПК'), async () => {
    const {a,b,uid,save,dispose} = await startPair([syncTitle(1,{watchedEps:7})]);
    try {
      Object.assign(a.sandbox.items[0], {watchedEps:16, progressUpdatedAt:300, updatedAt:300, dirty:true});
      Object.assign(b.sandbox.items[0], {watchedEps:8, progressUpdatedAt:200, rating:'9', updatedAt:400, dirty:true});
      for (const device of phoneFirst ? [b,a] : [a,b]) assert.equal(await save(device),true);
      for (const device of [a,b]) assert.equal(await device.api.forceCloudSyncNow(true),true);
      for (const [row] of [activeCollection(a,uid), a.sandbox.items, b.sandbox.items]) {
        assert.deepEqual([row.watchedEps,row.progressUpdatedAt,row.rating],[16,300,'9']);
      }
      Object.assign(b.sandbox.items[0], {watchedEps:4, progressUpdatedAt:600, updatedAt:600, dirty:true});
      Object.assign(a.sandbox.items[0], {watchedEps:17, progressUpdatedAt:500, updatedAt:700, dirty:true, fav:true});
      await save(b);
      await save(a);
      const [reduced] = activeCollection(a,uid);
      assert.deepEqual([reduced.watchedEps,reduced.fav,reduced.rating],[4,true,'9']);
    } finally {dispose();}
  });
}

for (const link of [false, true]) {
  test('Офлайн-правка и перезапуск не возвращают A Silent Voice после ' + (link ? 'объединения' : 'удаления'), async () => {
    const film = {format:'MOVIE',year:2016,status:'Просмотрено/Прочитано',completedAt:95,watchedEps:1,eps:1};
    const {a,b,uid,dispose} = await startPair([
      syncTitle(1,{...film,title:'Форма голоса',category:'Аниме',aniId:20954,rating:'8',fav:true}),
      syncTitle(2,{...film,title:'A Silent Voice',category:'Фильм',tmdb:'movie/378064',rating:'6'})
    ]);
    try {
      b.setOnline(false);
      Object.assign(b.sandbox.items[1], {rating:'9', dirty:true, updatedAt:200});
      b.sandbox.items.push(syncTitle(3,{dirty:true}));
      b.sandbox.saveLocalItems();
      const [first,other] = a.sandbox.items;
      if (link) {
        const kept = a.sandbox.KirokuEngine.linkSavedPair(first,other);
        a.sandbox.items = [kept];
        await a.sandbox.batchSaveItems([kept]);
      } else {
        await a.sandbox.batchDeleteItemsWithUndo([other]);
      }
      const fresh = createCloudTestHarness({server:b.server,uid,storage:b.storage});
      try {
        await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
        for (let n=0;n<2;n++) assert.equal(await fresh.api.forceCloudSyncNow(true),true);
        const rows = activeCollection(a,uid);
        assert.deepEqual(rows.map(row=>row.id),[1,3]);
        assert.deepEqual([rows[0].rating,rows[0].fav,rows[0].completedAt],['8',true,95]);
        assert.equal(fresh.api.getUnsyncedPendingCounts().total,0);
        const copies = JSON.parse(b.storage.localStorageMap.get('syncReviews_' + uid) || '[]');
        assert.equal(copies.length,1);
        assert.deepEqual([copies[0].reason,copies[0].item.id,copies[0].item.rating],['deleted',2,'9']);
        assert.equal(a.storage.localStorageMap.has('syncReviews_' + uid),false);
        if (link) {
          const restored = fresh.sandbox.KirokuEngine.separateVideoLink(rows[0],rows[0].confirmedLinks[0]);
          fresh.sandbox.items = [...restored,rows[1]];
          await fresh.sandbox.batchSaveItems(restored);
          assert.deepEqual(activeCollection(a,uid).map(it=>it.id).sort(),[1,2,3]);
        }
      } finally {fresh.dispose();}
    } finally {dispose();}
  });
}

test('Две привязки после перезапуска не смешивают ID и описание, альтернативу видит только её владелец', async () => {
  const {a,b,uid,save,dispose} = await startPair([syncTitle(1,{category:'Манга',isManual:true,cardSource:'Вручную'})]);
  try {
    b.setOnline(false);
    Object.assign(b.sandbox.items[0],{title:'Осень',mdId:'manga-b',description:'Б',isManual:false,dirty:true,updatedAt:300});
    b.sandbox.saveLocalItems();
    Object.assign(a.sandbox.items[0],{title:'Весна',aniId:5,mal:6,description:'А',isManual:false,dirty:true,updatedAt:200});
    await save(a);
    const fresh = createCloudTestHarness({server:b.server,uid,storage:b.storage});
    try {
      await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
      await fresh.api.forceCloudSyncNow(true);
      for (const [it] of [activeCollection(a,uid),fresh.sandbox.items]) {
        assert.deepEqual([it.title,it.description,it.aniId,it.mal,it.mdId],['Весна','А',5,6,undefined]);
      }
      const [copy] = fresh.sandbox.readSyncReviews(uid);
      assert.deepEqual([copy.reason,copy.item.mdId,copy.item.aniId,copy.item.description],['binding','manga-b',undefined,'Б']);
      assert.equal(fresh.sandbox.readSyncReviews('other').length,0);
      assert.ok(fresh.sandbox.KirokuEngine.collectUserLocalCacheKeysToPurge(uid).localStorageKeys.includes('syncReviews_'+uid));
    } finally {fresh.dispose();}
  } finally {dispose();}
});

test('Удаление без сети сохраняет отдельной копией более позднюю оценку из облака', async () => {
  const {a,b,uid,save,dispose} = await startPair([syncTitle(1),syncTitle(2,{rating:'6'})]);
  try {
    a.setOnline(false);
    await a.sandbox.batchDeleteItemsWithUndo([a.sandbox.items[1]]);
    Object.assign(b.sandbox.items[1],{rating:'9',updatedAt:200,dirty:true});
    await save(b);
    a.setOnline(true);
    assert.equal(await a.api.forceCloudSyncNow(true),true);
    assert.deepEqual(activeCollection(a,uid).map(it=>it.id),[1]);
    const [copy] = a.sandbox.readSyncReviews(uid);
    assert.deepEqual([copy.reason,copy.item.id,copy.item.rating],['deleted',2,'9']);
    assert.equal(a.api.getUnsyncedPendingCounts().total,0);
  } finally {dispose();}
});

for (const mode of ['оценка', 'заметка без смены даты', 'только соседняя карточка']) {
  test('Перезагрузка после удаления без сети, правка в облаке — ' + mode, async () => {
    const {a,b,uid,save,dispose} = await startPair([syncTitle(1),syncTitle(2,{rating:'6',fav:true})]);
    const key = 'pendingCloudDeletes_' + uid;
    try {
      a.setOnline(false);
      if (mode === 'заметка без смены даты') {
        const set = a.sandbox.localStorage.setItem;
        a.sandbox.localStorage.setItem = (k:string,v:string) => {
          if (k.startsWith(key)) throw new Error('QuotaExceededError');
          set(k,v);
        };
      }
      await a.sandbox.batchDeleteItemsWithUndo([a.sandbox.items[1]]);
      Object.assign(b.sandbox.items[0],{watchedEps:8,dirty:true,updatedAt:250});
      if (mode === 'оценка') Object.assign(b.sandbox.items[1],{rating:'9',dirty:true,updatedAt:200});
      if (mode === 'заметка без смены даты') Object.assign(b.sandbox.items[1],{myNote:'Новая заметка',dirty:true});
      await save(b);
      const fresh = createCloudTestHarness({server:a.server,uid,storage:a.storage,online:false});
      try {
        await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
        assert.deepEqual([...fresh.api.getPendingDeletes(uid)],[uid+'_2']);
        fresh.setOnline(true);
        for (let n=0;n<2;n++) assert.equal(await fresh.api.forceCloudSyncNow(true),true);
        assert.deepEqual(activeCollection(fresh,uid).map(it=>[it.id,it.watchedEps]),[[1,8]]);
        const copies = fresh.sandbox.readSyncReviews(uid);
        assert.equal(copies.length,mode === 'только соседняя карточка' ? 0 : 1);
        if (copies.length) {
          const {reason,item} = copies[0];
          assert.deepEqual([reason,item.id,item.fav,item.watchedEps],['deleted',2,true,2]);
          assert.equal(item.rating,mode === 'оценка' ? '9' : '6');
          assert.equal(item.myNote,mode === 'оценка' ? 'Старая заметка' : 'Новая заметка');
        }
        assert.equal(fresh.api.getUnsyncedPendingCounts().total,0);
        assert.equal(b.sandbox.readSyncReviews(uid).length,0);
        assert.equal(JSON.stringify(a.storage.idbMap.get(key+'_meta')).includes(uid+'_2'),false);
      } finally {fresh.dispose();}
    } finally {dispose();}
  });
}

test('Восстановление завершается в браузере до ответа облака и переживает перезагрузку', async () => {
  const {a,uid,dispose} = await startPair();
  try {
    const tab = a.sandbox;
    tab.saveSyncReviews(uid,[{reason:'deleted',item:syncTitle(2,{rating:'9'})}]);
    tab.dlgOpen = async () => 'restore';
    let duringWrite = -1;
    tab.runSerializedChunkWrite = async () => {
      duringWrite = tab.readSyncReviews(uid).length;
      return false;
    };
    await tab.reviewSyncVersions();
    assert.equal(duringWrite,0);
    assert.equal(a.api.getUnsyncedPendingCounts().total,1);
    const fresh = createCloudTestHarness({server:a.server,uid,storage:a.storage});
    try {
      await fresh.api.activateCloudUserSession(fresh.sandbox.auth.currentUser);
      assert.equal(await fresh.api.forceCloudSyncNow(true),true);
      assert.deepEqual(activeCollection(fresh,uid).map(it=>[it.id,it.rating]),[[1,undefined],[2,'9']]);
      assert.equal(fresh.sandbox.readSyncReviews(uid).length,0);
      assert.equal(fresh.api.getUnsyncedPendingCounts().total,0);
    } finally {fresh.dispose();}
  } finally {dispose();}
});

test('При отказе локального хранилища и облака сохраняется копия для сравнения', async () => {
  const {a,uid,dispose} = await startPair();
  try {
    a.setOnline(false);
    const tab = a.sandbox;
    tab.saveSyncReviews(uid,[{reason:'deleted',item:syncTitle(2,{rating:'9'})}]);
    tab.dlgOpen = async () => 'restore';
    tab.flushLocalItemsNow = async () => false;
    await tab.reviewSyncVersions();
    assert.equal(tab.readSyncReviews(uid)[0].item.rating,'9');
    assert.deepEqual(activeCollection(a,uid).map(it=>it.id),[1]);
  } finally {dispose();}
});

test('Старая спорная версия не создаёт дубль и переносит оценку только при совпадении каталожного ID', async () => {
  const film = {...syncTitle(1),category:'Фильм',tmdb:'movie/378064',rating:'6',fav:true};
  const {a,uid,dispose} = await startPair([film]);
  try {
    const tab = a.sandbox;
    for (const tmdb of ['movie/42',film.tmdb]) {
      const row = {reason:'deleted',item:{...film,tmdb,rating:'9',fav:false}};
      tab.saveSyncReviews(uid,[row]);
      tab.dlgOpen = async () => 'restore';
      await tab.reviewSyncVersions();
      assert.equal(tab.items.length,1);
      assert.equal(tab.readSyncReviews(uid).length,1);
      tab.dlgOpen = async () => 'rating';
      await tab.reviewSyncVersions();
      const matches = tmdb === film.tmdb;
      assert.deepEqual(activeCollection(a,uid).map(it=>[it.id,it.rating,it.fav]),[[1,matches ? '9' : '6',true]]);
      assert.equal(tab.readSyncReviews(uid).length,matches ? 0 : 1);
      if (!matches) tab.saveSyncReviews(uid,[],row);
    }
  } finally {dispose();}
});
