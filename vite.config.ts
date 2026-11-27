import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';
import { serviceWorker } from './build/sw-plugin.ts';
import pkg from './package.json' with { type: 'json' };

export default defineConfig({
  plugins: [react(), cloudflare(), serviceWorker()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    // MapLibre v6 resolves its worker next to its own module; pre-bundling breaks that in dev.
    exclude: ['maplibre-gl'],
  },
  build: {
    target: 'es2022',
    // No source maps in the deployed static files (they would be publicly downloadable).
    // Use `vite build --sourcemap` locally when you need them for debugging.
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
});
