import { readFileSync } from 'node:fs';
import { Linter } from 'eslint';
import globals from 'globals';

// Скрипты страницы выполняются в одной глобальной области в порядке загрузки.
const html = readFileSync('index.html', 'utf8');
const files = [...html.matchAll(/loadScript(?:Ordered)?\("\.\/(\w+\.js)\?v=/g)].map(m=>m[1]);
if (files.length !== 8) throw Error('Проверь порядок загрузки скриптов в index.html');
// Firebase подключается динамически, движок поддерживает также запуск в Node.
const external = [
  'module', 'Buffer', 'KirokuEngine', 'initializeApp', 'getAuth', 'getFirestore', 'initializeFirestore',
  'memoryLocalCache', 'GoogleAuthProvider', 'EmailAuthProvider', 'collection', 'createUserWithEmailAndPassword',
  'deleteDoc', 'deleteUser', 'disableNetwork', 'doc', 'enableNetwork', 'getDoc', 'getDocFromServer',
  'getDocs', 'getDocsFromServer', 'getRedirectResult', 'limit', 'linkWithCredential', 'linkWithPopup',
  'onAuthStateChanged', 'onSnapshot', 'query', 'reauthenticateWithCredential', 'reauthenticateWithPopup',
  'runTransaction', 'sendEmailVerification', 'sendPasswordResetEmail', 'setDoc', 'signInWithEmailAndPassword',
  'signInWithPopup', 'signInWithRedirect', 'signOut', 'updatePassword', 'verifyBeforeUpdateEmail', 'where', 'writeBatch'
];
const sdk = Object.fromEntries(external.map(name => [name, 'readonly']));
let code = '';
const boundaries = [];
for (const file of files) {
  boundaries.unshift({ file, first: code.split('\n').length });
  code += readFileSync(file, 'utf8') + '\n;\n';
}
const errors = new Linter().verify(code, {
  languageOptions: { sourceType:'script', globals: { ...globals.browser, ...sdk } },
  rules: { 'no-undef':'error', 'no-const-assign':'error', 'no-dupe-keys':'error', 'no-unreachable':'error' }
});
for (const e of errors) {
  const {file,first} = boundaries.find(b=>b.first<=e.line);
  console.error(file+':'+(e.line-first+1)+':'+e.column, e.message);
}
if (errors.length) process.exitCode = 1;
