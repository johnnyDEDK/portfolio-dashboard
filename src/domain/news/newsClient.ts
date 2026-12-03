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

async function fetchCryptoWireFromApi(forceRefresh: boolean): Promise<RawNewsItem[]> {
  try {
    const qs = forceRefresh ? `crypto=1&_t=${Date.now()}` : 'crypto=1';
    const resp = await fetch(`/api/news?${qs}`, {
      headers: { Accept: 'application/json' },
      cache: forceRefresh ? 'no-store' : 'default',
    });
    if (!resp.ok) return [];
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return [];
    const json = (await resp.json()) as { items?: RawNewsItem[] };
    return Array.isArray(json.items) ? json.items : [];
  } catch {
    return [];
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
 * Fetches news for all resolved `NewsEntity` targets using our edge-cached Cloudflare Function
 * (`/api/news`) + 15-minute IndexedDB cache with bounded concurrency (5 parallel requests).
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

  // Optional shared CoinDesk wire if any crypto entity needs refresh
  const hasCryptoToFetch = toFetch.some((e) => e.bucket === 'CRYPTO');
  const cryptoWire = hasCryptoToFetch ? await fetchCryptoWireFromApi(forceRefresh) : [];

  const concurrency = 5;
  let cursor = 0;
  let htmlFallbackCount = 0;
  let httpErrorSample: string | null = null;
  let networkErrorSample: string | null = null;
  let emptyUpstreamSample: string | null = null;

  async function worker() {
    while (cursor < toFetch.length) {
      const idx = cursor++;
      const entity = toFetch[idx];
      const outcome = await fetchEntityNewsFromApi(entity, forceRefresh);
      if (outcome.errorKind === 'html_fallback') htmlFallbackCount++;
      else if (outcome.errorKind === 'http' && !httpErrorSample) httpErrorSample = outcome.detail ?? null;
      else if (outcome.errorKind === 'network' && !networkErrorSample) networkErrorSample = outcome.detail ?? null;
      else if (outcome.errorKind === 'empty_upstream' && !emptyUpstreamSample) {
        emptyUpstreamSample = outcome.detail ?? null;
      }

      const merged =
        entity.bucket === 'CRYPTO'
          ? [...outcome.items, ...filterCryptoItemsForEntity(entity.id, cryptoWire)]
          : outcome.items;

      if (merged.length > 0) {
        rawByEntityId[entity.id] = merged;
        cache[entity.id] = { fetchedAt: Date.now(), items: merged };
      } else if (cache[entity.id]?.items?.length) {
        // Keep stale cache if network/proxy temporarily unavailable
        rawByEntityId[entity.id] = cache[entity.id].items;
      } else {
        rawByEntityId[entity.id] = [];
      }

      completed++;
      onProgress?.(completed, targetEntities.length, entity.shortLabel);
    }
  }

  if (toFetch.length > 0) {
    await Promise.all(
      Array.from({ length: Math.min(concurrency, toFetch.length) }, () => worker())
    );
    await saveNewsCache(cache);
  }

  const totalLoaded = Object.values(rawByEntityId).reduce((s, arr) => s + arr.length, 0);
  let diagnosticNote: string | null = null;
  if (totalLoaded === 0 && toFetch.length > 0) {
    if (htmlFallbackCount > 0) {
      diagnosticNote =
        'Der Endpunkt /api/news antwortet mit HTML statt JSON (entweder lokale Vorschau ohne API-Proxy oder alter PWA-Service-Worker — einmal Hard-Reload Shift+Reload oder Dev-Server neu starten).';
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
