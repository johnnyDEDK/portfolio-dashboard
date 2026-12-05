import { loadPref, savePref } from '../../storage/db';
import type { NewsEntity, RawNewsItem } from './types';

export const NEWS_CACHE_KEY = 'portfolio_news_v1';
export const NEWS_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

export interface CachedEntityNews {
  fetchedAt: number;
  items: RawNewsItem[];
}

export type NewsCacheStore = Record<string, CachedEntityNews>;

export async function loadNewsCache(): Promise<NewsCacheStore> {
  return loadPref<NewsCacheStore>(NEWS_CACHE_KEY, {});
}

export async function saveNewsCache(store: NewsCacheStore): Promise<void> {
  try {
    await savePref(NEWS_CACHE_KEY, store);
  } catch {
    // ignore quota / private-mode errors
  }
}

interface ApiNewsMeta {
  tvStatus?: number;
  gnewsStatus?: number;
  yahooStatus?: number;
  tvCount?: number;
  gnewsCount?: number;
  yahooCount?: number;
}

interface EntityFetchOutcome {
  items: RawNewsItem[];
  errorKind: 'none' | 'http' | 'html_fallback' | 'network' | 'empty_upstream';
  detail?: string;
}

interface Rss2JsonItem {
  title?: string;
  pubDate?: string;
  link?: string;
  guid?: string;
  author?: string;
}

function parseRss2JsonDate(raw?: string): number {
  if (!raw) return Date.now();
  // rss2json returns "YYYY-MM-DD HH:MM:SS" in UTC
  const iso = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : Date.now();
}

/**
 * Direct browser CORS fallback via rss2json.com (supports Access-Control-Allow-Origin)
 * when `/api/news` is unavailable (e.g. static hosting, Docker/Nginx, or `vite preview`).
 * Privacy-preserving: sends ONLY public stock/theme search query, never portfolio amounts.
 */
async function fetchViaRss2JsonDirect(
  rssUrl: string,
  origin: 'gnews' | 'coindesk',
  lang: 'de' | 'en',
  limit = 8
): Promise<RawNewsItem[]> {
  try {
    const resp = await fetch(
      `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(rssUrl)}`,
      { credentials: 'omit' }
    );
    if (!resp.ok) return [];
    const json = (await resp.json()) as { status?: string; items?: Rss2JsonItem[] };
    if (json.status !== 'ok' || !Array.isArray(json.items)) return [];

    const out: RawNewsItem[] = [];
    for (const it of json.items.slice(0, limit)) {
      let title = String(it.title || '').replace(/\s+/g, ' ').trim();
      const url = String(it.link || '').trim();
      if (!title || !url) continue;

      let source = origin === 'coindesk' ? 'CoinDesk' : 'Google News';
      if (origin === 'gnews') {
        // Google News RSS titles end with " - Publisher Name"
        const sepIdx = title.lastIndexOf(' - ');
        if (sepIdx > 12 && sepIdx < title.length - 3) {
          source = title.slice(sepIdx + 3).trim();
          title = title.slice(0, sepIdx).trim();
        }
      }

      const publishedAt = parseRss2JsonDate(it.pubDate);
      out.push({
        id: `${origin}:${(it.guid || url).slice(-48)}:${publishedAt}`,
        title,
        url,
        source,
        publishedAt,
        origin,
        lang,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchEntityNewsDirectCors(entity: NewsEntity): Promise<RawNewsItem[]> {
  const query = entity.gnewsQuery || entity.shortLabel;
  if (!query) return [];
  const localeParams =
    entity.lang === 'de' ? 'hl=de&gl=DE&ceid=DE:de' : 'hl=en-US&gl=US&ceid=US:en';
  const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(
    `${query} when:14d`
  )}&${localeParams}`;
  return fetchViaRss2JsonDirect(rssUrl, 'gnews', entity.lang, 8);
}

async function fetchCryptoWireDirectCors(): Promise<RawNewsItem[]> {
  return fetchViaRss2JsonDirect(
    'https://www.coindesk.com/arc/outboundfeeds/rss/',
    'coindesk',
    'en',
    15
  );
}

async function fetchEntityNewsFromApi(
  entity: NewsEntity,
  forceRefresh: boolean
): Promise<EntityFetchOutcome> {
  const params = new URLSearchParams();
  if (entity.tvSymbol) params.set('tv', entity.tvSymbol);
  if (entity.gnewsQuery) params.set('q', entity.gnewsQuery);
  params.set('lang', entity.lang);
  if (forceRefresh) params.set('_t', String(Date.now()));

  try {
    const resp = await fetch(`/api/news?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      cache: forceRefresh ? 'no-store' : 'default',
    });
    if (!resp.ok) {
      return { items: [], errorKind: 'http', detail: `HTTP ${resp.status}` };
    }
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      return {
        items: [],
        errorKind: 'html_fallback',
        detail: `Content-Type „${ct || 'unbekannt'}“ statt JSON (Proxy /api/news nicht aktiv)`,
      };
    }
    const json = (await resp.json()) as { items?: RawNewsItem[]; meta?: ApiNewsMeta };
    const items = Array.isArray(json.items) ? json.items : [];
    if (items.length === 0 && json.meta) {
      const m = json.meta;
      return {
        items: [],
        errorKind: 'empty_upstream',
        detail: `TV:${m.tvStatus ?? 0} · GNews:${m.gnewsStatus ?? 0} · Yahoo:${m.yahooStatus ?? 0}`,
      };
    }
    return { items, errorKind: 'none' };
  } catch (err) {
    return {
      items: [],
      errorKind: 'network',
      detail: err instanceof Error ? err.message : 'Netzwerkfehler',
    };
  }
}

async function fetchCryptoWireFromApi(forceRefresh: boolean): Promise<RawNewsItem[] | null> {
  try {
    const qs = forceRefresh ? `crypto=1&_t=${Date.now()}` : 'crypto=1';
    const resp = await fetch(`/api/news?${qs}`, {
      headers: { Accept: 'application/json' },
      cache: forceRefresh ? 'no-store' : 'default',
    });
    if (!resp.ok) return null;
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    const json = (await resp.json()) as { items?: RawNewsItem[] };
    return Array.isArray(json.items) ? json.items : [];
  } catch {
    return null;
  }
}

function filterCryptoItemsForEntity(entityId: string, wire: RawNewsItem[]): RawNewsItem[] {
  const re =
    entityId === 'CRYPTO_BTC'
      ? /\b(bitcoin|btc|satoshi|microstrategy|strategy)\b/i
      : entityId === 'CRYPTO_ETH'
      ? /\b(ethereum|ether|eth\b|vitalik|layer[- ]?2)\b/i
      : entityId === 'CRYPTO_SOL'
      ? /\b(solana|sol\b)\b/i
      : /crypto/i;
  return wire.filter((it) => re.test(it.title)).slice(0, 6);
}

/**
 * Fetches news for all resolved `NewsEntity` targets using `/api/news` (Cloudflare Pages Function /
 * Vite Dev Middleware) with automatic direct-browser CORS fallback (rss2json Google News + CoinDesk)
 * whenever `/api/news` is unavailable (e.g. static hosting, Docker/Nginx, or `vite preview`).
 */
export async function fetchPortfolioNewsBatch(
  entities: NewsEntity[],
  options: {
    forceRefresh?: boolean;
    onProgress?: (completed: number, total: number, currentLabel: string) => void;
  } = {}
): Promise<{
  rawByEntityId: Record<string, RawNewsItem[]>;
  cacheUpdatedAt: number;
  fetchedFromNetwork: number;
  diagnosticNote: string | null;
}> {
  const { forceRefresh = false, onProgress } = options;
  const now = Date.now();
  const cache = await loadNewsCache();
  const rawByEntityId: Record<string, RawNewsItem[]> = {};

  // Cap automatic batch size to top 36 highest-priority entities (all open depot holdings/themes/cryptos
  // plus top watchlist movers) so giant watchlists (100+ titles) never trigger upstream rate-limits!
  const prioritized = entities.filter((e) => e.inPortfolio);
  const watchlistOnly = entities.filter((e) => !e.inPortfolio);
  const maxTotal = Math.max(36, prioritized.length);
  const targetEntities = [
    ...prioritized,
    ...watchlistOnly.slice(0, Math.max(0, maxTotal - prioritized.length)),
  ];

  const toFetch: NewsEntity[] = [];
  for (const entity of targetEntities) {
    const cached = cache[entity.id];
    const isFresh =
      !forceRefresh &&
      cached &&
      now - cached.fetchedAt < NEWS_CACHE_TTL_MS &&
      cached.items.length > 0;
    if (isFresh) {
      rawByEntityId[entity.id] = cached.items;
    } else {
      toFetch.push(entity);
    }
  }

  let completed = targetEntities.length - toFetch.length;
  onProgress?.(completed, targetEntities.length, '');

  // Track whether server-side `/api/news` is active; if it returns HTML/404, switch immediately to
  // direct browser CORS fetch so News works on static/Docker/preview hosts too!
  let useDirectCorsFallback = false;

  // Optional shared CoinDesk wire if any crypto entity needs refresh
  const hasCryptoToFetch = toFetch.some((e) => e.bucket === 'CRYPTO');
  let cryptoWire: RawNewsItem[] = [];
  if (hasCryptoToFetch) {
    const apiWire = await fetchCryptoWireFromApi(forceRefresh);
    if (apiWire === null) {
      useDirectCorsFallback = true;
      cryptoWire = await fetchCryptoWireDirectCors();
    } else {
      cryptoWire = apiWire;
    }
  }

  // Probe the first entity if we haven't already detected direct-CORS fallback
  let probeStartIdx = 0;
  let httpErrorSample: string | null = null;
  let networkErrorSample: string | null = null;
  let emptyUpstreamSample: string | null = null;

  if (!useDirectCorsFallback && toFetch.length > 0) {
    const first = toFetch[0];
    const probe = await fetchEntityNewsFromApi(first, forceRefresh);
    if (probe.errorKind === 'html_fallback' || probe.errorKind === 'http') {
      useDirectCorsFallback = true;
      const directItems = await fetchEntityNewsDirectCors(first);
      const merged =
        first.bucket === 'CRYPTO'
          ? [...directItems, ...filterCryptoItemsForEntity(first.id, cryptoWire)]
          : directItems;
      if (merged.length > 0) {
        rawByEntityId[first.id] = merged;
        cache[first.id] = { fetchedAt: Date.now(), items: merged };
      } else {
        rawByEntityId[first.id] = cache[first.id]?.items ?? [];
      }
      completed++;
      onProgress?.(completed, targetEntities.length, first.shortLabel);
      probeStartIdx = 1;
    } else {
      if (probe.errorKind === 'network') networkErrorSample = probe.detail ?? null;
      else if (probe.errorKind === 'empty_upstream') emptyUpstreamSample = probe.detail ?? null;
      const merged =
        first.bucket === 'CRYPTO'
          ? [...probe.items, ...filterCryptoItemsForEntity(first.id, cryptoWire)]
          : probe.items;
      if (merged.length > 0) {
        rawByEntityId[first.id] = merged;
        cache[first.id] = { fetchedAt: Date.now(), items: merged };
      } else {
        rawByEntityId[first.id] = cache[first.id]?.items ?? [];
      }
      completed++;
      onProgress?.(completed, targetEntities.length, first.shortLabel);
      probeStartIdx = 1;
    }
  }

  // When running in direct-CORS fallback mode, cap to top 24 entities & 3 concurrent fetches
  // so it stays snappy (~3–4s) and well within free rate limits.
  const remaining = useDirectCorsFallback
    ? toFetch.slice(probeStartIdx, Math.max(probeStartIdx, 24))
    : toFetch.slice(probeStartIdx);
  const concurrency = useDirectCorsFallback ? 3 : 5;
  let cursor = 0;

  async function worker() {
    while (cursor < remaining.length) {
      const idx = cursor++;
      const entity = remaining[idx];
      let fetchedItems: RawNewsItem[];

      if (useDirectCorsFallback) {
        fetchedItems = await fetchEntityNewsDirectCors(entity);
      } else {
        const outcome = await fetchEntityNewsFromApi(entity, forceRefresh);
        if (outcome.errorKind === 'html_fallback' || outcome.errorKind === 'http') {
          useDirectCorsFallback = true;
          if (outcome.errorKind === 'http' && !httpErrorSample) httpErrorSample = outcome.detail ?? null;
          fetchedItems = await fetchEntityNewsDirectCors(entity);
        } else {
          if (outcome.errorKind === 'network' && !networkErrorSample) {
            networkErrorSample = outcome.detail ?? null;
          } else if (outcome.errorKind === 'empty_upstream' && !emptyUpstreamSample) {
            emptyUpstreamSample = outcome.detail ?? null;
          }
          fetchedItems = outcome.items;
        }
      }

      const merged =
        entity.bucket === 'CRYPTO'
          ? [...fetchedItems, ...filterCryptoItemsForEntity(entity.id, cryptoWire)]
          : fetchedItems;

      if (merged.length > 0) {
        rawByEntityId[entity.id] = merged;
        cache[entity.id] = { fetchedAt: Date.now(), items: merged };
      } else if (cache[entity.id]?.items?.length) {
        rawByEntityId[entity.id] = cache[entity.id].items;
      } else {
        rawByEntityId[entity.id] = [];
      }

      completed++;
      onProgress?.(completed, targetEntities.length, entity.shortLabel);
    }
  }

  if (remaining.length > 0) {
    await Promise.all(
      Array.from({ length: Math.min(concurrency, remaining.length) }, () => worker())
    );
    await saveNewsCache(cache);
  } else if (probeStartIdx > 0) {
    await saveNewsCache(cache);
  }

  const totalLoaded = Object.values(rawByEntityId).reduce((s, arr) => s + arr.length, 0);
  let diagnosticNote: string | null = null;
  if (totalLoaded === 0 && toFetch.length > 0) {
    if (useDirectCorsFallback) {
      diagnosticNote =
        'Weder /api/news noch der direkte Browser-Feed (rss2json) lieferten Meldungen — bitte Internetverbindung / AdBlocker prüfen.';
    } else if (httpErrorSample) {
      diagnosticNote = `News-Proxy /api/news lieferte ${httpErrorSample}.`;
    } else if (networkErrorSample) {
      diagnosticNote = `Netzwerkfehler beim Abruf von /api/news: ${networkErrorSample}.`;
    } else if (emptyUpstreamSample) {
      diagnosticNote = `Proxy /api/news erreichbar, aber alle Upstream-Feeds lieferten 0 Treffer (${emptyUpstreamSample}).`;
    }
  }

  const latestTs = Object.values(cache).reduce((m, c) => Math.max(m, c.fetchedAt), 0) || now;
  return {
    rawByEntityId,
    cacheUpdatedAt: latestTs,
    fetchedFromNetwork: toFetch.length,
    diagnosticNote,
  };
}
