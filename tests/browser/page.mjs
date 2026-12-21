import { chromium } from 'playwright';
import { resolve, sep } from 'node:path';

export async function launch() {
  return chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
}

// Тестовый домен никогда не выходит в сеть, включая запросы к Firebase.
export async function openTracker(context, { width = 390, root = '.', prefix = '/', local = true } = {}) {
  const page = await context.newPage();
  const requests = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(8000);
  await page.setViewportSize({ width, height: 844 });
  await page.route('**/*', async route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== 'http://localhost:3000' || !pathname.startsWith(prefix)) return route.abort();
    const file = resolve(root, pathname.slice(prefix.length) || 'index.html');
    if (!file.startsWith(resolve(root) + sep)) return route.abort();
    requests.push(pathname);
    try {
      await route.fulfill({ path: file });
    } catch { await route.abort(); }
  });
  if (local) await page.addInitScript(() => {
    localStorage.setItem('useLocalMode', '1');
    localStorage.setItem('lastTab', 'collection');
  });
  await page.goto('http://localhost:3000' + prefix);
  if (local) await page.waitForFunction(() => window.startApp && loaded && user?.isLocal)
    .catch(e => { throw Error([root, prefix, ...requests, ...errors, e.message].join(' ')); });
  else await page.locator('#localModeBtn').waitFor();
  return { page, requests, errors };
}
