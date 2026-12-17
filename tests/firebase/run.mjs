import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const cliPackage = require.resolve('firebase-tools/package.json');
const cli = path.resolve(path.dirname(cliPackage), require(cliPackage).bin.firebase);
const cache = path.join(import.meta.dirname, 'node_modules', '.cache');

// У эмулятора свои настройки. Не используем сохранённый вход владельца
// и не требуем разрешения на запись в домашнюю папку при завершении CLI.
const result = spawnSync(process.execPath, [
  cli, 'emulators:exec', '--config', 'firebase.emulators.json', '--project', 'demo-kirokucho',
  '--only', 'firestore,storage', 'node --test tests/firebase/rules.test.mjs'
], {
  cwd: path.resolve(import.meta.dirname, '../..'),
  stdio: 'inherit',
  env: {
    ...process.env,
    XDG_CONFIG_HOME: path.join(cache, 'config'),
    FIREBASE_EMULATORS_PATH: process.env.FIREBASE_EMULATORS_PATH || path.join(cache, 'emulators')
  }
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
