import { cloudGridRoute, geocodeRoute, healthRoute, ovationRoute, spaceWeatherRoute, weatherRoute } from './routes.ts';
import { getReports, postReport } from './reports.ts';
import { runArchive } from './archive.ts';
import { errorJson, rateLimit, type Env } from './support.ts';
import { redact } from '../providers/http.ts';

/**
 * Kajo Worker: serves the static app (via the ASSETS binding) and a small JSON API that
 * proxies, validates, normalises and caches upstream data. No secrets reach the browser,
 * and upstream providers never see the visitor's IP or precise location.
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
    if (!rateLimit(ip, 'api', 240, 120)) return errorJson(429, 'Too many requests. Please slow down.');

    try {
      if (request.method === 'GET') {
        switch (url.pathname) {
          case '/api/space-weather':
            return await spaceWeatherRoute(ctx);
          case '/api/ovation':
            return await ovationRoute(ctx);
          case '/api/weather':
            return await weatherRoute(url, env, ctx);
          case '/api/cloud-grid':
            return await cloudGridRoute(url, env, ctx);
          case '/api/geocode':
            if (!rateLimit(ip, 'geocode', 30, 20)) return errorJson(429, 'Too many searches.');
            return await geocodeRoute(url, env, ctx);
          case '/api/reports':
            return await getReports(env);
          case '/api/health':
            return healthRoute(env);
        }
      } else if (request.method === 'POST' && url.pathname === '/api/reports') {
        return await postReport(request, env, ip);
      }
      return errorJson(404, 'Not found.');
    } catch (e) {
      console.error('API error', url.pathname, e instanceof Error ? redact(`${e.name}: ${e.message}`) : 'unknown');
      return errorJson(500, 'Internal error.');
    }
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runArchive(env, new Date(controller.scheduledTime))
        .then((msg) => console.log('archive:', msg))
        .catch((e) => console.error('archive failed', e instanceof Error ? redact(e.message) : 'unknown')),
    );
  },
} satisfies ExportedHandler<Env>;
