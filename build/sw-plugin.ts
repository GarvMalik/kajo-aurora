import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';

/**
 * Emits /sw.js for the client build with a precache list of the hashed app-shell files.
 * The service worker source (src/sw/sw.js) is plain JavaScript with two placeholders.
 */
export function serviceWorker(): Plugin {
  return {
    name: 'kajo-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const env = (this as unknown as { environment?: { name: string } }).environment;
      if (env && env.name !== 'client') return;
      const files = Object.keys(bundle)
        // App shell only: main bundle, styles and Latin font subsets. The large map chunk and
        // other font subsets are cached on first use by the runtime cache-first rule.
        .filter((f) => /\.(js|css|woff2|svg|png|webmanifest|html)$/.test(f))
        .filter((f) => !f.includes('MapPage') && !f.includes('maplibre') && !f.endsWith('.map'))
        .filter((f) => !/\.woff2$/.test(f) || /-latin-(wght|400)/.test(f))
        .map((f) => `/${f}`);
      const shell = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/favicon.svg', ...files];
      const version = createHash('sha256').update(shell.join('|')).digest('hex').slice(0, 12);
      const src = readFileSync(new URL('../src/sw/sw.js', import.meta.url), 'utf8')
        .replace('__PRECACHE__', JSON.stringify([...new Set(shell)]))
        .replace('__VERSION__', version);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}
