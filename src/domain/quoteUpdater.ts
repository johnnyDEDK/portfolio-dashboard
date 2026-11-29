import type { HistoricalPrice, PortfolioClient, Security } from './types';
import {
  epochDayToIso,
  isoToEpochDay,
  lastWeekdayIso,
  parseExtraEtfChartPayload,
  parseTradegatePayload,
  prevWeekdayIso,
  toLocalIsoDate,
  type QuoteRange,
  type YahooQuoteResponse,
} from './quoteMapper';

export type QuoteSource = 'ing' | 'yahoo' | 'extraetf' | 'tradegate' | 'coingecko';

export interface LiveQuoteOverlayEntry {
  securityUuid: string;
  prices: HistoricalPrice[];
  latest: HistoricalPrice;
  source: QuoteSource;
  fetchedAt: number;
}

export interface LiveQuoteOverlay {
  updatedAt: number;
  fileFingerprint: string;
  entries: Record<string, LiveQuoteOverlayEntry>;
  stats: {
    totalTargets: number;
    updated: number;
    skipped: number;
    sources: {
      ing: number;
      yahoo: number;
      extraetf: number;
      tradegate: number;
      coingecko: number;
    };
    skippedNames: string[];
  };
}

const KNOWN_CRYPTO_TICKER_MAP: Record<string, string> = {
  BTC: 'bitcoin',
  'BTC-EUR': 'bitcoin',
  'BTC-USD': 'bitcoin',
  ETH: 'ethereum',
  'ETH-EUR': 'ethereum',
  'ETH-USD': 'ethereum',
  SOL: 'solana',
  'SOL-EUR': 'solana',
  'SOL-USD': 'solana',
  ADA: 'cardano',
  XRP: 'ripple',
  DOT: 'polkadot',
  LINK: 'chainlink',
  LTC: 'litecoin',
  AVAX: 'avalanche-2',
  BNB: 'binancecoin',
  MATIC: 'matic-network',
  POL: 'polygon-ecosystem-token',
};

/**
 * Deterministic fingerprint for a loaded `.portfolio` / `.xml` file so cached overlays only apply
 * to the exact same file snapshot (uploading a newer file cleanly resets stale overlays).
 */
export function getPortfolioFingerprint(client: PortfolioClient, fileName: string): string {
  let maxEpoch = 0;
  for (const s of client.securities) {
    const d = s.latest?.epochDay ?? s.prices[s.prices.length - 1]?.epochDay ?? 0;
    if (d > maxEpoch) maxEpoch = d;
  }
  return `${fileName}|${client.securities.length}|${client.transactions.length}|${maxEpoch}`;
}

/**
 * Pure merge of a `LiveQuoteOverlay` onto a base `PortfolioClient` without mutating the base object.
 */
export function applyLiveQuotesToPortfolio(
  client: PortfolioClient,
  overlay: LiveQuoteOverlay | null
): PortfolioClient {
  if (!overlay || Object.keys(overlay.entries).length === 0) return client;

  const securities: Security[] = client.securities.map((s) => {
    const entry = overlay.entries[s.uuid];
    if (!entry) return s;

    const byDay = new Map<number, HistoricalPrice>();
    for (const p of s.prices) {
      byDay.set(p.epochDay, p);
    }
    for (const p of entry.prices) {
      byDay.set(p.epochDay, p);
    }

    const mergedPrices = Array.from(byDay.values()).sort((a, b) => a.epochDay - b.epochDay);
    let latest = s.latest;
    if (!latest || entry.latest.epochDay >= latest.epochDay) {
      latest = entry.latest;
    }
    const lastBar = mergedPrices[mergedPrices.length - 1];
    if (lastBar && (!latest || lastBar.epochDay > latest.epochDay)) {
      latest = lastBar;
    }

    return {
      ...s,
      prices: mergedPrices,
      latest,
    };
  });

  return {
    ...client,
    securities,
  };
}

function getCoinGeckoId(s: Security): string | null {
  if (s.coinGeckoId) return s.coinGeckoId.toLowerCase();
  const ticker = s.tickerSymbol?.trim().toUpperCase();
  if (ticker && KNOWN_CRYPTO_TICKER_MAP[ticker]) {
    return KNOWN_CRYPTO_TICKER_MAP[ticker];
  }
  if (s.feed === 'COINGECKO') {
    const lower = s.name.trim().toLowerCase();
    if (lower.includes('bitcoin')) return 'bitcoin';
    if (lower.includes('ethereum')) return 'ethereum';
    if (lower.includes('solana')) return 'solana';
  }
  return null;
}

/**
 * Guard against mismatched currencies (e.g. GBp 100x off) or unadjusted stock splits.
 * When checking a full historical series, compare the bar nearest to `lastFileEpoch` (the overlap point)
 * so legitimate multi-year rallies (+200% over 2 years) are accepted while splits/wrong currencies are caught!
 */
function isSeriesPlausible(
  bars: HistoricalPrice[],
  lastFileEpoch: number,
  lastFilePrice: number | undefined,
  gapDays: number
): boolean {
  if (bars.length === 0) return false;
  if (!lastFilePrice || lastFilePrice <= 0) return true;

  // Find bar closest to lastFileEpoch
  let closest = bars[0];
  let bestDist = Math.abs(bars[0].epochDay - lastFileEpoch);
  for (const b of bars) {
    const d = Math.abs(b.epochDay - lastFileEpoch);
    if (d < bestDist) {
      bestDist = d;
      closest = b;
    }
  }

  const ratio = closest.close / lastFilePrice;
  if (bestDist <= 10) {
    // Same week -> should align closely (allows minor exchange/bid-ask spread or small dividend/currency drift)
    return ratio >= 0.65 && ratio <= 1.5;
  }
  // Larger gap without overlapping bar (e.g. spot-only quote) -> allow wider move proportional to gap
  const minRatio = gapDays > 180 ? 0.1 : gapDays > 45 ? 0.2 : 0.35;
  const maxRatio = gapDays > 180 ? 10.0 : gapDays > 45 ? 5.0 : 2.8;
  return ratio >= minRatio && ratio <= maxRatio;
}

function pickQuoteRange(gapDays: number): QuoteRange {
  if (gapDays <= 4) return '5d';
  if (gapDays <= 25) return '1mo';
  if (gapDays <= 80) return '3mo';
  if (gapDays <= 165) return '6mo';
  if (gapDays <= 340) return '1y';
  if (gapDays <= 700) return '2y';
  if (gapDays <= 1750) return '5y';
  return 'max';
}

async function fetchHistoricalViaProxy(
  isin: string | null,
  ticker: string | null,
  currency: string,
  range: QuoteRange
): Promise<YahooQuoteResponse | null> {
  try {
    const params = new URLSearchParams({ range, currency });
    if (isin) params.set('isin', isin);
    if (ticker) params.set('ticker', ticker);
    const resp = await fetch(`/api/quotes?${params.toString()}`);
    const ct = resp.headers.get('content-type') || '';
    if (!resp.ok || !ct.includes('json')) return null;
    const data = (await resp.json()) as YahooQuoteResponse;
    if (!data || !Array.isArray(data.prices) || data.prices.length === 0) return null;
    return data;
  } catch {
    return null;
  }
}

async function fetchExtraEtfChart(
  isin: string,
  fromIso: string,
  toIso: string
): Promise<YahooQuoteResponse | null> {
  try {
    // Simple CORS GET (extraetf.com sends Access-Control-Allow-Origin: *; no custom headers -> no preflight)
    const resp = await fetch(
      `https://extraetf.com/api-v2/chart/?isin=${encodeURIComponent(
        isin
      )}&date_from=${encodeURIComponent(fromIso)}&date_to=${encodeURIComponent(toIso)}`,
      { credentials: 'omit' }
    );
    if (!resp.ok) return null;
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('json')) return null;
    const raw = await resp.json();
    return parseExtraEtfChartPayload(isin, raw);
  } catch {
    return null;
  }
}

async function fetchTradegateQuote(isin: string) {
  try {
    // Simple CORS GET (tradegatebsx.com sends Access-Control-Allow-Origin: *; no custom headers -> no preflight)
    const resp = await fetch(
      `https://www.tradegatebsx.com/refresh.php?isin=${encodeURIComponent(isin)}`,
      { credentials: 'omit' }
    );
    if (!resp.ok) return null;
    const raw = await resp.json();
    return parseTradegatePayload(isin, raw);
  } catch {
    return null;
  }
}

async function fetchCoinGeckoQuotes(
  targets: Array<{ security: Security; coinId: string; lastFileEpoch: number; gapDays: number }>,
  todayIso: string
): Promise<Map<string, LiveQuoteOverlayEntry>> {
  const result = new Map<string, LiveQuoteOverlayEntry>();
  if (targets.length === 0) return result;

  const uniqueIds = Array.from(new Set(targets.map((t) => t.coinId)));
  const currencies = Array.from(
    new Set(targets.map((t) => t.security.currencyCode.toLowerCase()))
  );
  const vsParam = currencies.join(',') || 'eur';

  // 1) Batch spot prices in a single CORS call
  let spotData: Record<string, Record<string, number>> = {};
  try {
    const spotResp = await fetch(
      `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(
        uniqueIds.join(',')
      )}&vs_currencies=${encodeURIComponent(vsParam)}`,
      { credentials: 'omit' }
    );
    if (spotResp.ok) {
      spotData = (await spotResp.json()) as Record<string, Record<string, number>>;
    }
  } catch {
    // continue and try market_chart
  }

  const todayEpoch = isoToEpochDay(todayIso);
  const now = Date.now();

  for (const { security, coinId, lastFileEpoch, gapDays } of targets) {
    const vs = security.currencyCode.toLowerCase();
    const barsByDay = new Map<number, HistoricalPrice>();

    // 2) Fill missing daily bars (up to 365 days on CoinGecko free tier)
    if (gapDays > 1) {
      const days = Math.min(365, Math.max(7, gapDays + 2));
      try {
        const histResp = await fetch(
          `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(
            coinId
          )}/market_chart?vs_currency=${encodeURIComponent(vs)}&days=${days}&interval=daily`,
          { credentials: 'omit' }
        );
        if (histResp.ok) {
          const histJson = (await histResp.json()) as { prices?: Array<[number, number]> };
          for (const pair of histJson.prices ?? []) {
            const [tsMs, price] = pair;
            if (typeof tsMs === 'number' && typeof price === 'number' && price > 0) {
              const dt = new Date(tsMs);
              const iso = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(
                2,
                '0'
              )}-${String(dt.getUTCDate()).padStart(2, '0')}`;
              const ep = isoToEpochDay(iso);
              if (ep >= lastFileEpoch) {
                barsByDay.set(ep, { epochDay: ep, date: iso, close: price });
              }
            }
          }
        }
      } catch {
        // spot price still works
      }
    }

    const spot = spotData[coinId]?.[vs];
    if (typeof spot === 'number' && Number.isFinite(spot) && spot > 0) {
      barsByDay.set(todayEpoch, { epochDay: todayEpoch, date: todayIso, close: spot });
    }

    const bars = Array.from(barsByDay.values()).sort((a, b) => a.epochDay - b.epochDay);
    if (bars.length === 0) continue;

    const latest = bars[bars.length - 1];
    const lastFilePrice = security.latest?.close ?? security.prices[security.prices.length - 1]?.close;
    if (!isSeriesPlausible(bars, lastFileEpoch, lastFilePrice, Math.max(gapDays, 180))) continue;

    result.set(security.uuid, {
      securityUuid: security.uuid,
      prices: bars,
      latest,
      source: 'coingecko',
      fetchedAt: now,
    });
  }

  return result;
}

export interface QuoteUpdateProgress {
  done: number;
  total: number;
  currentName?: string;
}

/**
 * Fetch live & complete missing historical daily closes for all open holdings in `client`.
 * Privacy-preserving: sends ONLY public ISINs, tickers, or CoinGecko IDs (never balances/shares).
 */
export async function fetchLiveQuotesForPortfolio(
  client: PortfolioClient,
  openSecurityUuids: Set<string>,
  fileName: string,
  onProgress?: (p: QuoteUpdateProgress) => void
): Promise<LiveQuoteOverlay> {
  const targets = client.securities.filter((s) => openSecurityUuids.has(s.uuid));
  const todayIso = toLocalIsoDate();
  const todayEpoch = isoToEpochDay(todayIso);
  const tradeDayIso = lastWeekdayIso(todayIso);
  const tradeDayEpoch = isoToEpochDay(tradeDayIso);
  const prevTradeDayIso = prevWeekdayIso(tradeDayIso);
  const prevTradeDayEpoch = isoToEpochDay(prevTradeDayIso);

  const entries: Record<string, LiveQuoteOverlayEntry> = {};
  const sources = { ing: 0, yahoo: 0, extraetf: 0, tradegate: 0, coingecko: 0 };
  const skippedNames: string[] = [];

  let done = 0;
  const total = targets.length;
  onProgress?.({ done: 0, total });

  // Split crypto vs equities/ETFs
  const cryptoTargets: Array<{
    security: Security;
    coinId: string;
    lastFileEpoch: number;
    gapDays: number;
  }> = [];
  const equityTargets: Array<{ security: Security; lastFileEpoch: number; gapDays: number }> = [];

  for (const s of targets) {
    const lastFileEpoch =
      s.latest?.epochDay ?? s.prices[s.prices.length - 1]?.epochDay ?? todayEpoch - 14;
    const gapDays = Math.max(1, todayEpoch - lastFileEpoch);
    const coinId = getCoinGeckoId(s);
    if (coinId) {
      cryptoTargets.push({ security: s, coinId, lastFileEpoch, gapDays });
    } else {
      equityTargets.push({ security: s, lastFileEpoch, gapDays });
    }
  }

  // 1) Fetch crypto via CoinGecko directly from browser (up to 365 days history + spot)
  if (cryptoTargets.length > 0) {
    const cgMap = await fetchCoinGeckoQuotes(cryptoTargets, todayIso);
    for (const { security } of cryptoTargets) {
      const entry = cgMap.get(security.uuid);
      if (entry) {
        entries[security.uuid] = entry;
        sources.coingecko++;
      } else {
        skippedNames.push(security.name);
      }
      done++;
      onProgress?.({ done, total, currentName: security.name });
    }
  }

  // Lazy FX rate cache (USD -> EUR via /api/quotes EURUSD=X) in case any Yahoo ticker is quoted in USD
  let eurPerUsdPromise: Promise<number | null> | null = null;
  const getEurPerUsd = (): Promise<number | null> => {
    if (!eurPerUsdPromise) {
      eurPerUsdPromise = fetchHistoricalViaProxy(null, 'EURUSD=X', 'USD', '5d').then((q) =>
        q && q.regularMarketPrice > 0.5 && q.regularMarketPrice < 2.0
          ? 1 / q.regularMarketPrice
          : null
      );
    }
    return eurPerUsdPromise;
  };

  const fetchOneEquity = async (
    s: Security,
    lastFileEpoch: number,
    gapDays: number
  ): Promise<void> => {
    const lastFilePrice = s.latest?.close ?? s.prices[s.prices.length - 1]?.close;
    const isin = s.isin?.trim().toUpperCase();
    const validIsin = isin && /^[A-Z]{2}[A-Z0-9]{10}$/.test(isin) ? isin : null;
    const ticker = s.tickerSymbol?.trim() || null;
    const secCcy = s.currencyCode.toUpperCase();
    const now = Date.now();

    if (s.feed === 'MANUAL') {
      skippedNames.push(s.name);
      return;
    }

    let histBars: HistoricalPrice[] = [];
    let histLatest: HistoricalPrice | null = null;
    let histSource: QuoteSource | null = null;

    // 2a) Try /api/quotes (ING-DiBa EUR full history -> Yahoo Finance full multi-year history)
    if (validIsin || ticker) {
      const q = await fetchHistoricalViaProxy(validIsin, ticker, secCcy, pickQuoteRange(gapDays));
      if (q) {
        let fxMultiplier = 1;
        let currencyOk = q.currency === secCcy;
        if (!currencyOk && q.currency === 'USD' && secCcy === 'EUR') {
          const fx = await getEurPerUsd();
          if (fx) {
            fxMultiplier = fx;
            currencyOk = true;
          }
        }
        if (!currencyOk && q.currency === 'GBP' && secCcy === 'GBX') {
          fxMultiplier = 100;
          currencyOk = true;
        }

        if (currencyOk) {
          const allBars: HistoricalPrice[] = q.prices.map((b) => ({
            epochDay: isoToEpochDay(b.date),
            date: b.date,
            close: b.close * fxMultiplier,
          }));
          if (isSeriesPlausible(allBars, lastFileEpoch, lastFilePrice, gapDays)) {
            histBars = allBars.filter((b) => b.epochDay >= lastFileEpoch);
            const regEpoch = isoToEpochDay(q.regularMarketDate);
            histLatest = {
              epochDay: regEpoch,
              date: q.regularMarketDate,
              close: q.regularMarketPrice * fxMultiplier,
            };
            if (!histBars.some((b) => b.epochDay === regEpoch)) {
              histBars.push(histLatest);
            }
            histSource = q.provider === 'ing' ? 'ing' : 'yahoo';
          }
        }
      }
    }

    // 2b) Direct browser fallback for ETFs: extraETF historical chart API (CORS `*`, multi-year daily EUR bars!)
    if (histBars.length === 0 && validIsin && secCcy === 'EUR') {
      const fromIso = epochDayToIso(Math.max(lastFileEpoch - 5, todayEpoch - 3650));
      const xq = await fetchExtraEtfChart(validIsin, fromIso, todayIso);
      if (xq && xq.currency === secCcy) {
        const allBars: HistoricalPrice[] = xq.prices.map((b) => ({
          epochDay: isoToEpochDay(b.date),
          date: b.date,
          close: b.close,
        }));
        if (isSeriesPlausible(allBars, lastFileEpoch, lastFilePrice, gapDays)) {
          histBars = allBars.filter((b) => b.epochDay >= lastFileEpoch);
          if (histBars.length > 0) {
            histLatest = histBars[histBars.length - 1];
            histSource = 'extraetf';
          }
        }
      }
    }

    // 2c) Supplement with direct browser Tradegate BSX for today's freshest EUR quote (or spot fallback)
    const needTradegate =
      secCcy === 'EUR' &&
      Boolean(validIsin) &&
      (!histLatest || histLatest.epochDay < tradeDayEpoch);

    if (needTradegate && validIsin) {
      const tg = await fetchTradegateQuote(validIsin);
      if (tg) {
        const tgLatest: HistoricalPrice = {
          epochDay: tradeDayEpoch,
          date: tradeDayIso,
          close: tg.last,
        };
        const refPrice = histLatest?.close ?? lastFilePrice;
        const refEpoch = histLatest?.epochDay ?? lastFileEpoch;
        const refGap = Math.max(1, tradeDayEpoch - refEpoch);

        if (isSeriesPlausible([tgLatest], refEpoch, refPrice, refGap)) {
          const mergedByDay = new Map<number, HistoricalPrice>();
          for (const b of histBars) mergedByDay.set(b.epochDay, b);

          if (
            tg.previousClose &&
            prevTradeDayEpoch > lastFileEpoch &&
            !mergedByDay.has(prevTradeDayEpoch) &&
            isSeriesPlausible(
              [{ epochDay: prevTradeDayEpoch, date: prevTradeDayIso, close: tg.previousClose }],
              refEpoch,
              refPrice,
              refGap
            )
          ) {
            mergedByDay.set(prevTradeDayEpoch, {
              epochDay: prevTradeDayEpoch,
              date: prevTradeDayIso,
              close: tg.previousClose,
            });
          }

          mergedByDay.set(tradeDayEpoch, tgLatest);
          const bars = Array.from(mergedByDay.values()).sort((a, b) => a.epochDay - b.epochDay);
          const src: QuoteSource = histSource ?? 'tradegate';

          entries[s.uuid] = {
            securityUuid: s.uuid,
            prices: bars,
            latest: tgLatest,
            source: src,
            fetchedAt: now,
          };
          sources[src]++;
          return;
        }
      }
    }

    if (histLatest && histBars.length > 0 && histSource) {
      entries[s.uuid] = {
        securityUuid: s.uuid,
        prices: histBars.sort((a, b) => a.epochDay - b.epochDay),
        latest: histLatest,
        source: histSource,
        fetchedAt: now,
      };
      sources[histSource]++;
      return;
    }

    skippedNames.push(s.name);
  };

  // Process equities in concurrent batches of 5
  const batchSize = 5;
  for (let i = 0; i < equityTargets.length; i += batchSize) {
    const batch = equityTargets.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async ({ security, lastFileEpoch, gapDays }) => {
        try {
          await fetchOneEquity(security, lastFileEpoch, gapDays);
        } finally {
          done++;
          onProgress?.({ done, total, currentName: security.name });
        }
      })
    );
  }

  return {
    updatedAt: Date.now(),
    fileFingerprint: getPortfolioFingerprint(client, fileName),
    entries,
    stats: {
      totalTargets: total,
      updated: Object.keys(entries).length,
      skipped: skippedNames.length,
      sources,
      skippedNames,
    },
  };
}
