import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

export const UNBUNDLED_VERSIONED_ASSETS = [
  'style.css',
  'mobile.css',
  'kiroku_engine.js',
  'app_core.js',
  'app_sync.js',
  'app_cloud.js',
  'app_collection.js',
  'app_modals.js',
  'app_catalog.js',
  'app.js',
] as const;

export const UNBUNDLED_COPY_ASSETS = [
  'favicon.ico',
  ...UNBUNDLED_VERSIONED_ASSETS,
] as const;

export function extractBaseAppVersion(html: string, fallback = 'auto'): string {
  const m = String(html || '').match(/\b(?:const|let|var)\s+APP_VER\s*=\s*(["'])([^"']+)\1/);
  if (!m || !m[2]) return fallback;
  const cleaned = m[2].trim().replace(/-[0-9a-f]{6,}$/i, '');
  return cleaned || fallback;
}

export function computeUnbundledAssetsHash(
  rootDir: string,
  assetFiles: readonly string[] = UNBUNDLED_VERSIONED_ASSETS
): string {
  const hash = crypto.createHash('sha256');
  const sorted = [...assetFiles].sort();
  for (const file of sorted) {
    const absPath = path.resolve(rootDir, file);
    hash.update(file);
    hash.update('\0');
    if (fs.existsSync(absPath)) {
      hash.update(fs.readFileSync(absPath));
    }
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 8);
}

export function computeAutoAppVersion(
  rootDir: string,
  html: string,
  assetFiles: readonly string[] = UNBUNDLED_VERSIONED_ASSETS
): string {
  const baseVer = extractBaseAppVersion(html, 'auto');
  const shortHash = computeUnbundledAssetsHash(rootDir, assetFiles);
  return `${baseVer}-${shortHash}`;
}

export function rewriteIndexHtmlAppVersion(
  html: string,
  nextVersion: string,
  assetFiles: readonly string[] = UNBUNDLED_VERSIONED_ASSETS
): string {
  const safeVer = String(nextVersion || '').trim();
  if (!safeVer || !html) return html;

  let out = String(html).replace(
    /(\b(?:const|let|var)\s+APP_VER\s*=\s*)(["'])[^"']*\2/g,
    `$1$2${safeVer}$2`
  );

  for (const file of assetFiles) {
    const escapedFile = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const assetAttrRe = new RegExp(
      `((?:href|src)\\s*=\\s*)(["'])(\\.\\/${escapedFile})(?:\\?v=[^"'\\s]*)?\\2`,
      'g'
    );
    out = out.replace(assetAttrRe, `$1$2$3?v=${safeVer}$2`);
  }

  return out;
}

export function createAutoAppVersionPlugin(
  rootDir: string,
  assetFiles: readonly string[] = UNBUNDLED_VERSIONED_ASSETS
): Plugin {
  return {
    name: 'auto-app-ver-plugin',
    transformIndexHtml: {
      order: 'pre',
      handler(html: string): string {
        const nextVer = computeAutoAppVersion(rootDir, html, assetFiles);
        return rewriteIndexHtmlAppVersion(html, nextVer, assetFiles);
      },
    },
  };
}
