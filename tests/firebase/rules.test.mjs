// Проверки используют только эмуляторы на этом компьютере и вымышленные профили.
import { after, test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertFails, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { createMockUserToken } from '@firebase/util';
import { collection, deleteDoc, disableNetwork, doc, enableNetwork, getDocFromServer, getDocsFromServer, query, runTransaction,
  setDoc, setLogLevel, updateDoc, where, writeBatch } from 'firebase/firestore';
import { deleteObject, getMetadata, listAll, ref, uploadBytes } from 'firebase/storage';

const projectId = 'demo-kirokucho';
const config = JSON.parse(readFileSync(new URL('../../firebase.emulators.json', import.meta.url), 'utf8'));
const emulator = name => ({
  host: '127.0.0.1',
  port: config.emulators[name].port,
  rules: readFileSync(new URL('../../' + name + '.rules', import.meta.url), 'utf8')
});
const env = await initializeTestEnvironment({ projectId, firestore: emulator('firestore'), storage: emulator('storage') });
after(() => env.cleanup());
setLogLevel('silent');
const own = (database, id) => query(collection(database, 'items'), where('userId', '==', id));
const runId = Date.now();
function fixture(label) {
  const uid = 'reader_' + runId + '_' + label;
  const owner = env.authenticatedContext(uid);
  const other = env.authenticatedContext(uid + '_two');
  const guest = env.unauthenticatedContext();
  const db = owner.firestore();
  const item = (id, database = db) => doc(database, 'items', id);
  const profile = { kind: 'profile', isProfile: true, userId: uid };
  const chunk = { ...profile, isColChunk: true, chunkIdx: 0, chunkTotal: 1, chunkRev: 123, payloadJson: '[]' };
  const title = { userId: uid, kind: 'title', title: 'Книга', id: 8 };
  const seed = async () => {
    const batch = writeBatch(db);
    batch.set(item('prof_' + uid), profile);
    batch.set(item('prof_col_' + uid + '_r123_0'), chunk);
    batch.set(item(uid + '_8'), title);
    await batch.commit();
  };
  return { uid, owner, other, guest, db, item, profile, chunk, title, seed };
}

test('Новый владелец видит отсутствие профиля, создаёт и повторно читает его', async () => {
  const { uid, item, profile } = fixture('profile');
  const p = item('prof_' + uid);
  assert.equal((await getDocFromServer(p)).exists(), false);
  await setDoc(p, { ...profile, name: 'Профиль' });
  assert.equal((await getDocFromServer(p)).data().name, 'Профиль');
  await updateDoc(p, { name: 'Новое имя' });
  assert.equal((await getDocFromServer(p)).data().name, 'Новое имя');
});

test('Можно сохранить простую и версионную части и сменить активную версию в транзакции', async () => {
  const { uid, db, item, profile, chunk, title } = fixture('chunks');
  await setDoc(item('prof_' + uid), profile);
  for (const prefix of ['prof_col_' + uid + '_', 'prof_col_' + uid + '_r123_']) {
    const part = item(prefix + '0');
    await setDoc(part, chunk);
    await updateDoc(part, { count: 0 });
    assert.equal((await getDocFromServer(part)).data().chunkRev, 123);
    await runTransaction(db, async tx => {
      const current = item('prof_' + uid);
      assert.equal((await tx.get(current)).data().userId, uid);
      tx.update(current, { colChunkPrefix: prefix, colChunkCount: 1 });
    });
  }
  await setDoc(item(uid + '_8'), title);
  const ownDocs = await getDocsFromServer(own(db, uid));
  assert.equal(ownDocs.size, 4);
  assert.ok(ownDocs.docs.every(d => d.data().userId === uid));
});

test('Гость и другой профиль не могут читать, менять или стирать личные данные', async () => {
  const { uid, item, db, other, guest, profile, chunk, title, seed } = fixture('privacy');
  await seed();
  for (const database of [other.firestore(), guest.firestore()]) {
    for (const id of ['prof_' + uid, 'prof_col_' + uid + '_r123_0', uid + '_8']) {
      const ref = item(id, database);
      await assertFails(getDocFromServer(ref));
      await assertFails(updateDoc(ref, { userId: uid + '_two' }));
      await assertFails(deleteDoc(ref));
    }
    await assertFails(getDocsFromServer(own(database, uid)));
    await assertFails(getDocsFromServer(collection(database, 'items')));
  }
  await assertFails(getDocsFromServer(collection(db, 'items')));
  await assertFails(setDoc(item(uid + '_two_8'), title));
  await assertFails(setDoc(item('prof_col_' + uid + '_two_0'), chunk));
  await assertFails(setDoc(item('prof_' + uid + '_two'), profile));
  await assertFails(setDoc(item('wall_' + uid), title));
  await assertFails(updateDoc(item('prof_' + uid), { role: 'admin' }));
  await assertFails(updateDoc(item(uid + '_8'), { userId: uid + '_two' }));
  await assertFails(setDoc(item('prof_col_' + uid + '_1'), { ...chunk, chunkIdx: -1 }));
});

test('Старые данные доступны только владельцу, включая профиль и части без поля userId', async () => {
  const { uid, item, title } = fixture('legacy');
  const legacy = uid + '_old';
  const client = env.authenticatedContext(legacy).firestore();
  const ids = ['prof_' + legacy, 'prof_rucache_' + legacy, 'prof_col_' + legacy + '_0', legacy + '_55'];
  await env.withSecurityRulesDisabled(async context => {
    const seed = context.firestore();
    for (const id of ids) await setDoc(item(id, seed), { kind: 'profile' });
    await setDoc(item('oldItem' + uid, seed), { ...title, userId: legacy });
  });
  for (const id of [...ids, 'oldItem' + uid]) {
    assert.equal((await getDocFromServer(item(id, client))).exists(), true);
    await assertFails(getDocFromServer(item(id)));
    await assertFails(deleteDoc(item(id)));
    await deleteDoc(item(id, client));
  }
});

test('Явный владелец важнее совпавшего префикса, включая старые записи', async () => {
  const { uid, item, profile, chunk, title } = fixture('mismatch');
  const records = [
    ['prof_' + uid, profile],
    ['prof_col_' + uid + '_0', chunk],
    [uid + '_9', title]
  ];
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    for (const [id, data] of records) await setDoc(item(id, db), { ...data, userId: uid + '_two' });
  });
  for (const [id, data] of records) {
    await assertFails(getDocFromServer(item(id)));
    await assertFails(setDoc(item(id), data));
    await assertFails(deleteDoc(item(id)));
  }
});

test('Отсутствующий кэш нельзя удалить. Подтверждённые документы удаляются одним пакетом', async () => {
  const { uid, item, db, seed } = fixture('wipe');
  await seed();
  const missing = item('prof_rucache_' + uid);
  assert.equal((await getDocFromServer(missing)).exists(), false);
  await assertFails(deleteDoc(missing));
  const batch = writeBatch(db);
  const docs = await getDocsFromServer(own(db, uid));
  assert.equal(docs.size, 3);
  docs.forEach(d => batch.delete(d.ref));
  await batch.commit();
  assert.equal((await getDocsFromServer(own(db, uid))).size, 0);
});

test('Список и файлы Storage видны владельцу, неподходящие файлы отклоняются', async () => {
  const { uid, owner, other, guest } = fixture('files');
  const bucket = 'gs://' + projectId + '.appspot.com';
  const storage = owner.storage(bucket);
  const path = 'users/' + uid + '/posters/8.jpg';
  const photo = ref(storage, path);
  const jpeg = { contentType: 'image/jpeg' };
  const data = Uint8Array.of(255, 216, 255, 217);
  await uploadBytes(photo, data, jpeg);
  assert.equal((await getMetadata(photo)).size, data.length);
  assert.equal((await listAll(ref(storage, 'users/' + uid + '/posters'))).items.length, 1);
  for (const ctx of [guest, other]) {
    const client = ctx.storage(bucket);
    await assertFails(getMetadata(ref(client, path)));
    await assertFails(listAll(ref(client, 'users/' + uid)));
    await assertFails(uploadBytes(ref(client, path), data, jpeg));
    await assertFails(deleteObject(ref(client, path)));
  }
  await assertFails(uploadBytes(photo, data, {contentType: 'text/plain'}));
  await assertFails(uploadBytes(photo, new Uint8Array(2 * 1024 * 1024 + 1), jpeg));
  await deleteObject(photo);
  assert.equal((await listAll(ref(storage, 'users/' + uid + '/posters'))).items.length, 0);
});

// Запускаем обработчик очереди Tracker с SDK сайта и правилами из репозитория.
function deletionQueue({ db, uid }, ids, items = []) {
  const pending = new Set(ids);
  const app = createContext({
    items, db, doc, collection, where, query, getDocFromServer, getDocsFromServer, runTransaction, fix: row => row,
    firebaseConfig: { projectId }, CLOUD_REST_TIMEOUT_MS: 12000,
    async _firestoreRestFetch(url, method, body, timeout, token, headers) {
      const path = '/v1/projects/' + projectId + '/databases/(default)/documents:batchGet';
      assert.equal(url, 'https://firestore.googleapis.com' + path);
      const response = await fetch('http://127.0.0.1:' + config.emulators.firestore.port + path, {
        method, body, signal: AbortSignal.timeout(timeout), redirect: 'error',
        headers: { ...headers, Authorization: 'Bearer ' + createMockUserToken({ sub: uid }, projectId) }
      });
      return { ok: response.ok, status: response.status, data: await response.json() };
    },
    isCloudWriteBlocked: () => false,
    isTitleDoc: data => data.kind === 'title',
    withCloudTimeout: task => task,
    removePendingDeletes(ids, owner) {
      assert.equal(owner, uid);
      ids.forEach(id => pending.delete(id));
    }
  });
  for (const file of ['kiroku_engine.js', 'app_sync.js']) {
    runInContext(readFileSync(new URL('../../' + file, import.meta.url), 'utf8'), app, { filename: file });
  }
  return {
    pending,
    flush: options => app.removeVerifiedDocuments(uid, [...pending], () => true, { ...options, acknowledge: true })
  };
}

test('После удаления дубля из части коллекции можно подтвердить отсутствие его отдельной записи', async () => {
  const { uid, db, item, profile, chunk, title } = fixture('duplicate');
  const current = 'prof_col_' + uid + '_0';
  const published = { ...profile, colStorageV2: true, colChunkCount: 1, colCount: 1, colRev: 123, colChunkRev: 123 };
  const original = { ...title, title: 'Форма голоса', rating: '9' };
  await setDoc(item(current), { ...chunk, payloadJson: JSON.stringify([original]) });
  await setDoc(item('prof_' + uid), published);
  const duplicate = uid + '_9';
  assert.equal((await getDocFromServer(item(duplicate))).exists(), false);
  await assertFails(deleteDoc(item(duplicate)));

  const { pending, flush } = deletionQueue({ db, uid }, [duplicate]);
  await assert.rejects(flush({ legacyTitles: true }), { code: 'collection-conflict' });
  assert.ok(pending.has(duplicate));
  await flush({ published });
  assert.equal(pending.size, 0);
  assert.deepEqual(JSON.parse((await getDocFromServer(item(current))).data().payloadJson), [original]);
});

test('Поштучное хранение. Несуществующий ID не блокирует удаление реального дубля', async () => {
  const { uid, db, item, profile, title } = fixture('legacy_delete');
  const original = { ...title, title: 'Форма голоса' };
  const duplicate = { ...title, title: 'A Silent Voice', id: 9, fav: true };
  const legacyId = '9';
  const missing = uid + '_9';
  await setDoc(item('prof_' + uid), profile);
  await setDoc(item(uid + '_8'), original);
  await env.withSecurityRulesDisabled(ctx => setDoc(item(legacyId, ctx.firestore()), duplicate));

  // Прежний пакет целиком отклонялся, даже если настоящий дубль принадлежал владельцу.
  const batch = writeBatch(db);
  batch.delete(item(missing));
  batch.delete(item(legacyId));
  await assertFails(batch.commit());
  assert.deepEqual((await getDocFromServer(item(legacyId))).data(), duplicate);

  const ids = [missing, legacyId];
  const { pending, flush } = deletionQueue({ db, uid }, ids, [original]);
  await flush({ legacyTitles: true });
  assert.equal(pending.size, 0);
  // Повтор после потери подтверждения. Прямое чтение исчезнувшего старого ID запрещено.
  await assertFails(getDocFromServer(item(legacyId)));
  ids.forEach(id => pending.add(id));
  await flush({ legacyTitles: true });
  assert.equal(pending.size, 0);
  assert.deepEqual((await getDocFromServer(item(uid + '_8'))).data(), original);
});

test('Запрет на чтение чужой записи нельзя принять за подтверждение удаления', async () => {
  const { uid, db, item, title } = fixture('foreign_delete');
  const id = uid + '_8';
  const foreign = { ...title, userId: uid + '_two' };
  await env.withSecurityRulesDisabled(ctx => setDoc(item(id, ctx.firestore()), foreign));
  const { pending, flush } = deletionQueue({ db, uid }, [id]);
  await assert.rejects(flush({ legacyTitles: true }), { code: 'permission-denied' });
  assert.ok(pending.has(id));
  await env.withSecurityRulesDisabled(async ctx => {
    assert.deepEqual((await getDocFromServer(item(id, ctx.firestore()))).data(), foreign);
  });
});

test('При отключённом канале SDK ответ Firestore подтверждает только отсутствующий документ', async () => {
  const { uid, db, item, profile, title } = fixture('offline_check');
  const published = { ...profile, colStorageV2: true, colCount: 1, colChunkCount: 1 };
  const existing = uid + '_8', missing = uid + '_9', foreign = uid + '_10';
  await setDoc(item('prof_' + uid), published);
  await setDoc(item(existing), title);
  await env.withSecurityRulesDisabled(ctx => setDoc(item(foreign, ctx.firestore()), { ...title, userId: uid + '_two' }));
  await disableNetwork(db);
  try {
    await assert.rejects(getDocFromServer(item(missing)), { code: 'unavailable' });
    const first = deletionQueue({ db, uid }, [missing]);
    await first.flush({ published });
    assert.equal(first.pending.size, 0);
    const denied = deletionQueue({ db, uid }, [foreign]);
    await assert.rejects(denied.flush({ published }), { code: 'permission-denied' });
    assert.ok(denied.pending.has(foreign));
  } finally { await enableNetwork(db); }
  assert.deepEqual((await getDocFromServer(item(existing))).data(), title);
});

test('Правила с проверкой resource.data.userId. Повтор удаления из частей при отказе на чтение отсутствующего ID', async t => {
  // Отдельный проект эмулятора. Правила из репозитория разрешают get отсутствующего ID владельца.
  const strict = await initializeTestEnvironment({
    projectId: projectId + '-owner',
    firestore: { ...emulator('firestore'), rules: `
      rules_version = '2';
      service cloud.firestore {
        match /databases/{database}/documents {
          match /items/{docId} {
            allow read, delete: if request.auth != null && resource.data.userId == request.auth.uid;
            allow create: if request.auth != null && request.resource.data.userId == request.auth.uid;
            allow update: if request.auth != null && resource.data.userId == request.auth.uid
              && request.resource.data.userId == request.auth.uid;
          }
        }
      }` }
  });
  t.after(() => strict.cleanup());
  const uid = 'reader_' + runId;
  const db = strict.authenticatedContext(uid).firestore();
  const item = id => doc(db, 'items', id);
  const published = { kind: 'profile', isProfile: true, userId: uid, colStorageV2: true,
    colChunkCount: 1, colCount: 1, colRev: 123, colChunkRev: 123 };
  const original = { id: 8, title: 'Форма голоса', rating: '9', watchedEps: 1, completedAt: 90 };
  const current = 'prof_col_' + uid + '_0';
  await setDoc(item('prof_' + uid), published);
  await setDoc(item(current), { userId: uid, isColChunk: true, chunkIdx: 0, chunkTotal: 1,
    chunkRev: 123, payloadJson: JSON.stringify([original]) });
  const missing = uid + '_9', existing = uid + '_10';
  await setDoc(item(existing), { userId: uid, kind: 'title', id: 10, title: 'A Silent Voice', fav: true });
  await assert.rejects(getDocFromServer(item(missing)), { code: 'permission-denied' });
  await assertFails(getDocsFromServer(own(strict.authenticatedContext('other').firestore(), uid)));
  const { pending, flush } = deletionQueue({ db, uid }, [missing, existing], [original]);
  await flush({ published });
  assert.equal(pending.size, 0);
  assert.deepEqual((await getDocsFromServer(own(db, uid))).docs.map(s => s.id).sort(), [current, 'prof_' + uid].sort());

  // Потеряли локальное подтверждение, оба отдельных документа теперь недоступны.
  pending.add(existing);
  await flush({ published });
  assert.equal(pending.size, 0);
  assert.deepEqual((await getDocFromServer(item('prof_' + uid))).data(), published);
  assert.deepEqual(JSON.parse((await getDocFromServer(item(current))).data().payloadJson), [original]);
});
