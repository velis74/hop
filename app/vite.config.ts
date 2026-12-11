import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
import vuetify from 'vite-plugin-vuetify';
import { cachedIcons } from 'vue-cached-icon/vite';

const djangoTarget = process.env.HOP_DJANGO_URL ?? 'http://127.0.0.1:8100';
const fastApiTarget = process.env.HOP_API_URL ?? 'http://127.0.0.1:8101';

// Every `vuetify/components/*` entry is pre-bundled: one served raw next to pre-bundled ones gets its own overlay
// stack, and an overlay opened from a dialog renders behind it.
const require = createRequire(import.meta.url);
const vuetifyComponents = join(dirname(require.resolve('vuetify/package.json')), 'lib/components');
const vuetifyComponentEntries = readdirSync(vuetifyComponents, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && /^V[A-Z]/u.test(entry.name))
  .map((entry) => `vuetify/components/${entry.name}`);

export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    vue(),
    vuetify({ autoImport: true }),
    // The SVGs of the icons that vue-cached-icon shows by name, bundled so that they show without the network; the
    // version of the Material Design icons is that of the icon font.
    cachedIcons({
      packages: ['@dynamicforms/*'],
      versions: { mdi: (require('@mdi/font/package.json') as { version: string }).version },
    }),
  ],
  // The API base of the native app (`app/src/native/platform.ts`); the web build uses the relative `/api/v1`.
  define: { __HOP_API_URL__: JSON.stringify(fastApiTarget) },
  optimizeDeps: { include: vuetifyComponentEntries },
  server: {
    host: '127.0.0.1',
    port: 5180,
    strictPort: true,
    proxy: {
      '/api': { target: fastApiTarget },
      // The social providers' callbacks.
      '/accounts': { target: djangoTarget },
      '/admin': { target: djangoTarget },
      // Django admin assets.
      '/static': { target: djangoTarget },
    },
  },
  preview: { host: '127.0.0.1', port: 5180, strictPort: true },
  // Built to the repository root's `dist`, the web directory of the Capacitor shell and of a deployment.
  build: { outDir: join(import.meta.dirname, '..', 'dist'), emptyOutDir: true },
});
