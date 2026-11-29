import type { HistoricalPrice, PortfolioClient, Security } from './types';
import {
  isoToEpochDay,
  lastWeekdayIso,
  parseTradegatePayload,
  prevWeekdayIso,
  toLocalIsoDate,
  type YahooQuoteResponse,
} from './quoteMapper';

export type QuoteSource = 'yahoo' | 'tradegate' | 'coingecko';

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
    sources: { yahoo: number; tradegate: number; coingecko: number };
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
 * Deterministic fingerprint for a loaded `.portfolio` file so cached overlays only apply
 * to the exact same file snapshot (uploading a newer Dropbox file cleanly resets stale overlays).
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
 * Pure merge of a `LiveQuoteOverlay` onto a base `ParsedPortfolio` without mutating the base object.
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
 * Guard against mismatched currencies, unadjusted stock splits, or wrong exchange tickers
 * corrupting portfolio valuation.
 */
function isPricePlausible(newPrice: number, lastFilePrice: number | undefined, gapDays: number): boolean {
  if (!Number.isFinite(newPrice) || newPrice <= 0) return false;
  if (!lastFilePrice || lastFilePrice <= 0) return true;
  const ratio = newPrice / lastFilePrice;
  // Allow wider moves when file is older (e.g. > 30 days) or for crypto
  const minRatio = gapDays > 45 ? 0.15 : 0.35;
  const maxRatio = gapDays > 45 ? 6.0 : 2.8;
  return ratio >= minRatio && ratio <= maxRatio;
}

function pickYahooRange(gapDays: number): '5d' | '1mo' | '3mo' | '6mo' {
  if (gapDays <= 4) return '5d';
  if (gapDays <= 25) return '1mo';
  if (gapDays <= 80) return '3mo';
  return '6mo';
}

async function fetchYahooQuote(
  ticker: string,
  range: '5d' | '1mo' | '3mo' | '6mo'
): Promise<YahooQuoteResponse | null> {
  try {
    const resp = await fetch(
      `/api/quotes?ticker=${encodeURIComponent(ticker)}&range=${range}`
    );
    const ct = resp.headers.get('content-type') || '';
    if (!resp.ok || !ct.includes('json')) return null;
    const data = (await resp.json()) as YahooQuoteResponse;
    if (!data || !Array.isArray(data.prices) || data.prices.length === 0) return null;
    return data;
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
  targets: Array<{ security: Security; coinId: string; gapDays: number }>,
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

  for (const { security, coinId, gapDays } of targets) {
    const vs = security.currencyCode.toLowerCase();
    const barsByDay = new Map<number, HistoricalPrice>();

    // 2) Fill missing daily bars if the file is older than 1 day
    if (gapDays > 1) {
      const days = Math.min(90, Math.max(7, gapDays + 2));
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
              barsByDay.set(ep, { epochDay: ep, date: iso, close: price });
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
    if (!isPricePlausible(latest.close, lastFilePrice, Math.max(gapDays, 60))) continue;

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
 * Fetch live & missing historical quotes for all open holdings in `client`.
 * Privacy-preserving: sends ONLY public tickers, ISINs, or CoinGecko IDs (never balances/shares).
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
  const sources = { yahoo: 0, tradegate: 0, coingecko: 0 };
  const skippedNames: string[] = [];

  let done = 0;
  const total = targets.length;
  onProgress?.({ done: 0, total });

  // Split crypto vs equities/ETFs
  const cryptoTargets: Array<{ security: Security; coinId: string; gapDays: number }> = [];
  const equityTargets: Array<{ security: Security; lastFileEpoch: number; gapDays: number }> = [];

  for (const s of targets) {
    const lastFileEpoch =
      s.latest?.epochDay ?? s.prices[s.prices.length - 1]?.epochDay ?? todayEpoch - 14;
    const gapDays = Math.max(1, todayEpoch - lastFileEpoch);
    const coinId = getCoinGeckoId(s);
    if (coinId) {
      cryptoTargets.push({ security: s, coinId, gapDays });
    } else {
      equityTargets.push({ security: s, lastFileEpoch, gapDays });
    }
  }

  // 1) Fetch crypto via CoinGecko directly from browser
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

  // Lazy FX rate cache (USD -> EUR via Yahoo EURUSD=X) in case any ticker is quoted in USD
  let eurPerUsdPromise: Promise<number | null> | null = null;
  const getEurPerUsd = (): Promise<number | null> => {
    if (!eurPerUsdPromise) {
      eurPerUsdPromise = fetchYahooQuote('EURUSD=X', '5d').then((q) =>
        q && q.regularMarketPrice > 0.5 && q.regularMarketPrice < 2.0
          ? 1 / q.regularMarketPrice
          : null
      );
    }
    return eurPerUsdPromise;
  };

  // Track if Yahoo /api/quotes is available at all; if the first batch gets zero Yahoo hits
  // (e.g. offline/rate-limited Function), we still smoothly resolve via Tradegate BSX!
  const fetchOneEquity = async (
    s: Security,
    lastFileEpoch: number,
    gapDays: number
  ): Promise<void> => {
    const lastFilePrice = s.latest?.close ?? s.prices[s.prices.length - 1]?.close;
    const isin = s.isin?.trim().toUpperCase();
    const validIsin = isin && /^[A-Z]{2}[A-Z0-9]{10}$/.test(isin) ? isin : null;
    const ticker = s.tickerSymbol?.trim();
    const secCcy = s.currencyCode.toUpperCase();
    const now = Date.now();

    let yahooBars: HistoricalPrice[] = [];
    let yahooLatest: HistoricalPrice | null = null;

    // 2a) Try Yahoo Finance via /api/quotes for full missing daily closes + live quote
    if (ticker && s.feed !== 'MANUAL') {
      const yq = await fetchYahooQuote(ticker, pickYahooRange(gapDays));
      if (yq) {
        let fxMultiplier = 1;
        let currencyOk = yq.currency === secCcy;
        if (!currencyOk && yq.currency === 'USD' && secCcy === 'EUR') {
          const fx = await getEurPerUsd();
          if (fx) {
            fxMultiplier = fx;
            currencyOk = true;
          }
        }
        // Yahoo sometimes reports GBp (pence) for London stocks
        if (!currencyOk && yq.currency === 'GBP' && secCcy === 'GBX') {
          fxMultiplier = 100;
          currencyOk = true;
        }

        if (currencyOk) {
          const convertedPrice = yq.regularMarketPrice * fxMultiplier;
          if (isPricePlausible(convertedPrice, lastFilePrice, gapDays)) {
            yahooBars = yq.prices
              .map((b) => ({
                epochDay: isoToEpochDay(b.date),
                date: b.date,
                close: b.close * fxMultiplier,
              }))
              .filter((b) => b.epochDay >= lastFileEpoch);

            const regEpoch = isoToEpochDay(yq.regularMarketDate);
            yahooLatest = {
              epochDay: regEpoch,
              date: yq.regularMarketDate,
              close: convertedPrice,
            };
            if (!yahooBars.some((b) => b.epochDay === regEpoch)) {
              yahooBars.push(yahooLatest);
            }
          }
        }
      }
    }

    // 2b) Try Tradegate BSX directly in browser (Access-Control-Allow-Origin: *) for EUR ISINs
    // whenever Yahoo didn't succeed OR Yahoo is older than the latest trading weekday.
    const needTradegate =
      secCcy === 'EUR' &&
      Boolean(validIsin) &&
      s.feed !== 'MANUAL' &&
      (!yahooLatest || yahooLatest.epochDay < tradeDayEpoch);

    if (needTradegate && validIsin) {
      const tg = await fetchTradegateQuote(validIsin);
      if (tg && isPricePlausible(tg.last, lastFilePrice, gapDays)) {
        const mergedByDay = new Map<number, HistoricalPrice>();
        for (const b of yahooBars) mergedByDay.set(b.epochDay, b);

        // Add Tradegate previous close if newer than the file and not already provided by Yahoo
        if (
          tg.previousClose &&
          prevTradeDayEpoch > lastFileEpoch &&
          !mergedByDay.has(prevTradeDayEpoch) &&
          isPricePlausible(tg.previousClose, lastFilePrice, gapDays)
        ) {
          mergedByDay.set(prevTradeDayEpoch, {
            epochDay: prevTradeDayEpoch,
            date: prevTradeDayIso,
            close: tg.previousClose,
          });
        }

        const tgLatest: HistoricalPrice = {
          epochDay: tradeDayEpoch,
          date: tradeDayIso,
          close: tg.last,
        };
        mergedByDay.set(tradeDayEpoch, tgLatest);

        const bars = Array.from(mergedByDay.values()).sort((a, b) => a.epochDay - b.epochDay);
        entries[s.uuid] = {
          securityUuid: s.uuid,
          prices: bars,
          latest: tgLatest,
          source: yahooBars.length > 0 ? 'yahoo' : 'tradegate',
          fetchedAt: now,
        };
        if (yahooBars.length > 0) sources.yahoo++;
        else sources.tradegate++;
        return;
      }
    }

    if (yahooLatest && yahooBars.length > 0) {
      entries[s.uuid] = {
        securityUuid: s.uuid,
        prices: yahooBars.sort((a, b) => a.epochDay - b.epochDay),
        latest: yahooLatest,
        source: 'yahoo',
        fetchedAt: now,
      };
      sources.yahoo++;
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
