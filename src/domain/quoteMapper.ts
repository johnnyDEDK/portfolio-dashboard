export interface MappedQuoteBar {
  date: string; // YYYY-MM-DD
  close: number;
}

export interface YahooQuoteResponse {
  ticker: string;
  currency: string;
  regularMarketPrice: number;
  regularMarketDate: string; // YYYY-MM-DD
  previousClose?: number;
  prices: MappedQuoteBar[];
}

export interface TradegateQuoteResponse {
  isin: string;
  currency: 'EUR';
  last: number;
  previousClose?: number;
  deltaPct?: number;
}

/** Convert YYYY-MM-DD to UTC epoch day (matches Portfolio Performance PHistoricalPrice.date). */
export function isoToEpochDay(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Convert epoch day back to YYYY-MM-DD. */
export function epochDayToIso(epochDay: number): string {
  const dt = new Date(epochDay * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Return YYYY-MM-DD for a Date in local time. */
export function toLocalIsoDate(dt: Date = new Date()): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Return the most recent Mon-Fri YYYY-MM-DD on or before `iso`. */
export function lastWeekdayIso(iso: string): string {
  let day = isoToEpochDay(iso);
  while (true) {
    const dow = new Date(day * 86_400_000).getUTCDay();
    if (dow !== 0 && dow !== 6) return epochDayToIso(day);
    day -= 1;
  }
}

/** Return the previous Mon-Fri YYYY-MM-DD strictly before `iso`. */
export function prevWeekdayIso(iso: string): string {
  let day = isoToEpochDay(iso) - 1;
  while (true) {
    const dow = new Date(day * 86_400_000).getUTCDay();
    if (dow !== 0 && dow !== 6) return epochDayToIso(day);
    day -= 1;
  }
}

/** Parse German or English formatted number strings (e.g. "464,40", "1.234,50", 43.712). */
export function parseFlexibleNumber(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  // If both "." and "," appear, assume German thousands "." + decimal ","
  let normalized = trimmed;
  if (normalized.includes(',') && normalized.includes('.')) {
    normalized = normalized.replace(/\./g, '').replace(',', '.');
  } else if (normalized.includes(',')) {
    normalized = normalized.replace(',', '.');
  }
  const n = Number(normalized);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Format a UNIX timestamp (seconds) shifted by exchange GMT offset into YYYY-MM-DD. */
function unixToExchangeDate(unixSec: number, gmtOffsetSec: number): string {
  const dt = new Date((unixSec + gmtOffsetSec) * 1000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parse Yahoo Finance v8 chart JSON into normalized daily close bars + latest market price.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseYahooChartPayload(ticker: string, raw: any): YahooQuoteResponse | null {
  const res = raw?.chart?.result?.[0];
  if (!res || !res.meta) return null;

  const meta = res.meta;
  const currency = typeof meta.currency === 'string' ? meta.currency.toUpperCase() : '';
  const gmtOffset = typeof meta.gmtoffset === 'number' ? meta.gmtoffset : 0;

  const timestamps: number[] = Array.isArray(res.timestamp) ? res.timestamp : [];
  const closes: Array<number | null> = Array.isArray(res.indicators?.quote?.[0]?.close)
    ? res.indicators.quote[0].close
    : [];

  const byDate = new Map<string, number>();
  const len = Math.min(timestamps.length, closes.length);
  for (let i = 0; i < len; i++) {
    const ts = timestamps[i];
    const c = closes[i];
    if (typeof ts === 'number' && typeof c === 'number' && Number.isFinite(c) && c > 0) {
      const iso = unixToExchangeDate(ts, gmtOffset);
      byDate.set(iso, c);
    }
  }

  const regPrice =
    typeof meta.regularMarketPrice === 'number' &&
    Number.isFinite(meta.regularMarketPrice) &&
    meta.regularMarketPrice > 0
      ? meta.regularMarketPrice
      : null;

  const regTime =
    typeof meta.regularMarketTime === 'number' && meta.regularMarketTime > 0
      ? meta.regularMarketTime
      : timestamps[timestamps.length - 1];

  const regDate = regTime ? unixToExchangeDate(regTime, gmtOffset) : '';

  if (regPrice && regDate) {
    byDate.set(regDate, regPrice);
  }

  const prices: MappedQuoteBar[] = Array.from(byDate.entries())
    .map(([date, close]) => ({ date, close }))
    .sort((a, b) => a.date.localeCompare(b.date));

  if (prices.length === 0) return null;

  const lastBar = prices[prices.length - 1];
  const previousClose =
    typeof meta.chartPreviousClose === 'number' && meta.chartPreviousClose > 0
      ? meta.chartPreviousClose
      : prices.length >= 2
      ? prices[prices.length - 2].close
      : undefined;

  return {
    ticker: ticker.toUpperCase(),
    currency: currency || 'EUR',
    regularMarketPrice: regPrice ?? lastBar.close,
    regularMarketDate: regDate || lastBar.date,
    previousClose,
    prices,
  };
}

/**
 * Parse Tradegate BSX (`https://www.tradegatebsx.com/refresh.php?isin=...`) JSON payload.
 * Always quoted in EUR for Xetra/Tradegate-traded stocks & ETFs.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseTradegatePayload(isin: string, raw: any): TradegateQuoteResponse | null {
  if (!raw || typeof raw !== 'object') return null;

  const last =
    parseFlexibleNumber(raw.last) ??
    parseFlexibleNumber(raw.bid) ??
    parseFlexibleNumber(raw.close);
  if (!last) return null;

  const previousClose = parseFlexibleNumber(raw.close) ?? undefined;
  const deltaPct =
    typeof raw.delta === 'number' && Number.isFinite(raw.delta) ? raw.delta : undefined;

  return {
    isin: isin.toUpperCase(),
    currency: 'EUR',
    last,
    previousClose,
    deltaPct,
  };
}
