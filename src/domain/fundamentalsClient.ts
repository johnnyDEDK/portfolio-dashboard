import type { Security } from './types';
import {
  buildCleanCompanySearchTerm,
  getKnownPrimaryTicker,
  mapExtraEtfToFundamentals,
  mapTradingViewRow,
  pickBestTradingViewDescriptionRow,
  pickBestTradingViewRow,
  TV_SCANNER_COLUMNS,
  type SecurityFundamentals,
} from './fundamentalsMapper';
import { getFundamentalsKey } from './watchlistAdvisor';

const TV_SCAN_URL = 'https://scanner.tradingview.com/global/scan';

/**
 * Simple CORS POST to TradingView Scanner (`Content-Type: text/plain` avoids CORS preflight
 * and TradingView echoes `Access-Control-Allow-Origin: <origin>` directly to the browser!).
 */
async function postTradingViewDirect(
  body: Record<string, unknown>
): Promise<Array<{ s?: string; d?: unknown[] }> | null> {
  try {
    const resp = await fetch(TV_SCAN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      credentials: 'omit',
      body: JSON.stringify(body),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { data?: Array<{ s?: string; d?: unknown[] }> };
    return Array.isArray(json?.data) ? json.data : null;
  } catch {
    return null;
  }
}

async function fetchExtraEtfDirect(
  isin: string,
  key: string
): Promise<SecurityFundamentals | null> {
  try {
    const resp = await fetch(
      `https://extraetf.com/api-v2/detail/?isin=${encodeURIComponent(isin)}`,
      { credentials: 'omit' }
    );
    if (!resp.ok) return null;
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('json')) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const raw = (await resp.json()) as { results?: any[] };
    return mapExtraEtfToFundamentals(key, raw?.results?.[0]);
  } catch {
    return null;
  }
}

async function fetchViaProxyFallback(
  sec: Security,
  key: string
): Promise<SecurityFundamentals | null> {
  try {
    const params = new URLSearchParams();
    if (sec.isin) params.set('isin', sec.isin);
    if (sec.tickerSymbol) params.set('ticker', sec.tickerSymbol);
    params.set('name', sec.name);
    const resp = await fetch(`/api/fundamentals?${params.toString()}`);
    const ct = resp.headers.get('content-type') || '';
    if (!resp.ok || !ct.includes('json')) return null;
    const data = (await resp.json()) as SecurityFundamentals;
    if (data && data.symbol) return { ...data, key };
    return null;
  } catch {
    return null;
  }
}

/**
 * Fetches complete institutional fundamentals & Wall Street analyst consensus for a batch of
 * watchlist securities — 100% directly from the browser (TradingView Scanner CORS + extraETF CORS),
 * with automatic fallback to `/api/fundamentals`!
 *
 * Privacy-preserving: sends ONLY public tickers, company names, or ISINs — never portfolio balances.
 */
export async function fetchWatchlistFundamentalsBatch(
  securities: Security[],
  onProgress?: (p: { done: number; total: number }) => void
): Promise<{
  results: Record<string, SecurityFundamentals>;
  okCount: number;
  failCount: number;
}> {
  const results: Record<string, SecurityFundamentals> = {};
  const total = securities.length;
  let done = 0;
  onProgress?.({ done: 0, total });

  const etfs: Security[] = [];
  const stocksWithTicker: Array<{ sec: Security; ticker: string; key: string }> = [];
  const stocksByName: Array<{ sec: Security; key: string }> = [];

  for (const sec of securities) {
    const key = getFundamentalsKey(sec);
    const isLikelyEtf = /\b(ETF|UCITS|MSCI|FTSE|STOXX|S&P 500|NASDAQ-100|CORE)\b/i.test(sec.name);
    if (isLikelyEtf && sec.isin && /^[A-Z]{2}[A-Z0-9]{10}$/i.test(sec.isin)) {
      etfs.push(sec);
      continue;
    }

    const knownTicker = getKnownPrimaryTicker(sec.isin, sec.tickerSymbol);
    if (knownTicker) {
      stocksWithTicker.push({ sec, ticker: knownTicker, key });
    } else {
      stocksByName.push({ sec, key });
    }
  }

  // 1) Batch ALL known-ticker stocks in ONE single super-fast TradingView Scanner CORS call!
  if (stocksWithTicker.length > 0) {
    const uniqueTickers = Array.from(new Set(stocksWithTicker.map((x) => x.ticker)));
    const rows = await postTradingViewDirect({
      filter: [
        { left: 'name', operation: 'in_range', right: uniqueTickers },
        { left: 'is_primary', operation: 'equal', right: true },
        { left: 'type', operation: 'in_range', right: ['stock', 'dr'] },
      ],
      columns: [...TV_SCANNER_COLUMNS],
      range: [0, Math.max(40, uniqueTickers.length * 4)],
    });

    for (const item of stocksWithTicker) {
      const best = rows ? pickBestTradingViewRow(rows, item.ticker, item.sec.name) : null;
      const mapped = best ? mapTradingViewRow(item.key, best) : null;
      if (mapped) {
        results[item.key] = mapped;
        done++;
        onProgress?.({ done, total });
      } else {
        // Queue for name-based lookup if ticker didn't match (e.g. regional German ticker)
        stocksByName.push({ sec: item.sec, key: item.key });
      }
    }
  }

  // 2) Resolve remaining stocks by cleaned company name directly via TradingView Scanner CORS
  //    (with automatic /api/fundamentals proxy fallback!)
  const batchSize = 3;
  for (let i = 0; i < stocksByName.length; i += batchSize) {
    const batch = stocksByName.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async ({ sec, key }) => {
        try {
          const searchTerm = buildCleanCompanySearchTerm(sec.name);
          const rows = await postTradingViewDirect({
            filter: [
              { left: 'description', operation: 'match', right: searchTerm },
              { left: 'is_primary', operation: 'equal', right: true },
              { left: 'type', operation: 'in_range', right: ['stock', 'dr'] },
            ],
            sort: { sortBy: 'market_cap_basic', sortOrder: 'desc' },
            columns: [...TV_SCANNER_COLUMNS],
            range: [0, 12],
          });

          const best = rows
            ? pickBestTradingViewDescriptionRow(rows, sec.name, searchTerm)
            : null;
          let mapped = best ? mapTradingViewRow(key, best) : null;

          if (!mapped) {
            mapped = await fetchViaProxyFallback(sec, key);
          }
          if (mapped) {
            results[key] = mapped;
          }
        } finally {
          done++;
          onProgress?.({ done, total });
        }
      })
    );
  }

  // 3) Resolve ETFs directly via extraETF CORS `*` (with /api/fundamentals fallback)
  for (let i = 0; i < etfs.length; i += batchSize) {
    const batch = etfs.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (sec) => {
        const key = getFundamentalsKey(sec);
        try {
          let mapped = sec.isin ? await fetchExtraEtfDirect(sec.isin.trim().toUpperCase(), key) : null;
          if (!mapped) {
            mapped = await fetchViaProxyFallback(sec, key);
          }
          if (mapped) {
            results[key] = mapped;
          }
        } finally {
          done++;
          onProgress?.({ done, total });
        }
      })
    );
  }

  const okCount = Object.keys(results).length;
  return {
    results,
    okCount,
    failCount: Math.max(0, total - okCount),
  };
}
