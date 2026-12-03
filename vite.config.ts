import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mapExtraEtfPayload } from './src/domain/etfDataMapper';
import {
  mapRangeToIngTimeRange,
  parseIngChartPayload,
  parseYahooChartPayload,
  type QuoteRange,
} from './src/domain/quoteMapper';
import { onRequestGet as fundamentalsHandler } from './functions/api/fundamentals';
import { onRequestGet as newsHandler } from './functions/api/news';

/**
 * Dev-server-only middleware for:
 *  1) `/__dev/local-portfolio` — 1-click load of workspace `.portfolio` file during local dev
 *  2) `/api/etf-info?isin=...` — local dev mirror of Cloudflare Pages Function `functions/api/etf-info.ts`
 * Completely inactive in production builds (`vite build`).
 */
function devLocalPortfolioPlugin(): Plugin {
  return {
    name: 'dev-local-portfolio',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev/local-portfolio', (_req, res) => {
        const files = readdirSync(process.cwd()).filter(
          (f) => f.endsWith('.portfolio') || f.endsWith('.xml')
        );
        if (files.length === 0) {
          res.statusCode = 404;
          res.end('No .portfolio file found in workspace root');
          return;
        }
        const fileName = files[0];
        const buf = readFileSync(resolve(process.cwd(), fileName));
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Portfolio-Filename', encodeURIComponent(fileName));
        res.end(buf);
      });

      server.middlewares.use('/api/etf-info', async (req, res) => {
        const url = new URL(req.url || '/', 'http://localhost');
        const isin = (url.searchParams.get('isin') || '').trim().toUpperCase();
        if (!/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Ungültige ISIN' }));
          return;
        }
        try {
          const upstream = await fetch(
            `https://extraetf.com/api-v2/detail/?isin=${encodeURIComponent(isin)}`,
            { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' } }
          );
          if (!upstream.ok) {
            res.statusCode = 502;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: `HTTP ${upstream.status}`, isin }));
            return;
          }
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const raw = (await upstream.json()) as { results?: any[] };
          const mapped = mapExtraEtfPayload(isin, raw?.results?.[0]);
          if (!mapped) {
            res.statusCode = 404;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Keine Breakdown-Daten', isin }));
            return;
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify(mapped));
        } catch (err) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Fehler', isin }));
        }
      });
      server.middlewares.use('/api/quotes', async (req, res) => {
        const url = new URL(req.url || '/', 'http://localhost');
        const isin = (url.searchParams.get('isin') || '').trim().toUpperCase();
        const ticker = (url.searchParams.get('ticker') || '').trim();
        const currency = (url.searchParams.get('currency') || 'EUR').trim().toUpperCase();
        const rangeParam = (url.searchParams.get('range') || '1mo').trim() as QuoteRange;
        const allowed: QuoteRange[] = ['5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', 'max'];
        const range: QuoteRange = allowed.includes(rangeParam) ? rangeParam : '1mo';

        const validIsin = /^[A-Z]{2}[A-Z0-9]{10}$/.test(isin) ? isin : '';
        const validTicker = /^[A-Za-z0-9._=^-]{1,20}$/.test(ticker) ? ticker : '';

        if (!validIsin && !validTicker) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Ungültige ISIN / Ticker' }));
          return;
        }

        // 1) ING-DiBa EUR historical chart
        if (validIsin && currency === 'EUR') {
          const ingRange = mapRangeToIngTimeRange(range);
          const ingUrls = [
            `https://component-api.wertpapiere.ing.de/api/v1/charts/shm/${encodeURIComponent(validIsin)}?timeRange=${ingRange}&exchangeId=2779&currencyId=814`,
            `https://component-api.wertpapiere.ing.de/api/v1/charts/shm/${encodeURIComponent(validIsin)}?timeRange=${ingRange}&currencyId=814`,
          ];
          for (const ingUrl of ingUrls) {
            try {
              const upstream = await fetch(ingUrl, {
                headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json, text/plain, */*' },
              });
              if (!upstream.ok) continue;
              const raw = await upstream.json();
              const mapped = parseIngChartPayload(validIsin, raw);
              if (mapped && mapped.prices.length > 0) {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify(mapped));
                return;
              }
            } catch {
              // try next
            }
          }
        }

        // 2) Yahoo Finance v8 chart fallback
        if (validTicker) {
          const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
          let lastStatus = 502;
          for (const host of hosts) {
            try {
              const upstream = await fetch(
                `https://${host}/v8/finance/chart/${encodeURIComponent(validTicker)}?range=${range}&interval=1d`,
                { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json, text/plain, */*' } }
              );
              lastStatus = upstream.status;
              if (!upstream.ok) continue;
              const raw = await upstream.json();
              const mapped = parseYahooChartPayload(validTicker, raw);
              if (mapped && mapped.prices.length > 0) {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify({ ...mapped, provider: 'yahoo' }));
                return;
              }
            } catch {
              // try next host
            }
          }
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: `Yahoo HTTP ${lastStatus}`, ticker: validTicker }));
          return;
        }

        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Keine historischen Kursdaten', isin: validIsin }));
      });

      server.middlewares.use('/api/fundamentals', async (req, res) => {
        try {
          const webReq = new Request(`http://localhost/api/fundamentals${req.url || ''}`);
          const webResp = await fundamentalsHandler({ request: webReq });
          res.statusCode = webResp.status;
          webResp.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(await webResp.text());
        } catch (err) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Fehler' }));
        }
      });

      server.middlewares.use('/api/news', async (req, res) => {
        try {
          const webReq = new Request(`http://localhost/api/news${req.url || ''}`);
          const webResp = await newsHandler({ request: webReq });
          res.statusCode = webResp.status;
          webResp.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(await webResp.text());
        } catch (err) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Fehler' }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    devLocalPortfolioPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png'],
      workbox: {
        navigateFallbackDenylist: [/^\/api\//],
        clientsClaim: true,
        skipWaiting: true,
        cleanupOutdatedCaches: true,
      },
      manifest: {
        name: 'Portfolio Dashboard',
        short_name: 'Portfolio',
        description: 'Mobile-first Portfolio Performance Viewer & Custom Dashboards',
        theme_color: '#0f172a',
        background_color: '#020617',
        display: 'standalone',
        orientation: 'portrait-primary',
        icons: [
          {
            src: 'icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: 'icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
  },
});
