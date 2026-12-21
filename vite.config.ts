import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

import {
  UNBUNDLED_COPY_ASSETS,
  createAutoAppVersionPlugin,
} from './src/utils/appVersionPlugin.ts';

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      createAutoAppVersionPlugin(import.meta.dirname),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          if (!fs.existsSync(distDir)) {
            return;
          }
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distSrcAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distSrcAssets, {recursive: true, force: true});
          }
          const rootAssets = path.resolve(import.meta.dirname, 'assets');
          const distRootAssets = path.resolve(distDir, 'assets');
          if (fs.existsSync(rootAssets)) {
            fs.cpSync(rootAssets, distRootAssets, {recursive: true, force: true});
          }
          for (const file of UNBUNDLED_COPY_ASSETS) {
            const srcFile = path.resolve(import.meta.dirname, file);
            if (fs.existsSync(srcFile)) {
              fs.copyFileSync(srcFile, path.resolve(distDir, file));
            }
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      host: '127.0.0.1',
      port: 3000,
      allowedHosts: (process.env.TRACKER_ALLOWED_HOSTS || '').split(',').map(s => s.trim()).filter(Boolean),
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
