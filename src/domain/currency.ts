import type { HistoricalPrice, Security, Transaction } from './types';

const MS_PER_DAY = 86_400_000;

export function isoToEpochDay(iso: string): number {
  return Math.floor(Date.parse(iso + 'T00:00:00Z') / MS_PER_DAY);
}

export function epochDayToIso(epochDay: number): string {
  return new Date(epochDay * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * Binary search for the latest historical price on or before `epochDay`.
 * Matches Portfolio Performance's `Security.getSecurityPrice(date)`:
 * if `epochDay` precedes the earliest recorded price, returns the earliest price.
 */
export function getPriceOnOrBefore(prices: HistoricalPrice[], epochDay: number): number {
  if (prices.length === 0) return 0;
  if (epochDay <= prices[0].epochDay) return prices[0].close;
  if (epochDay >= prices[prices.length - 1].epochDay) return prices[prices.length - 1].close;

  let lo = 0;
  let hi = prices.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const d = prices[mid].epochDay;
    if (d === epochDay) return prices[mid].close;
    if (d < epochDay) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return hi >= 0 ? prices[hi].close : prices[0].close;
}

/**
 * Returns the newest available price (comparing `security.latest` and `security.prices`)
 * along with the previous trading day's price.
 */
export function getLatestAndPrevPrice(security: Security): { latest: number; prev: number | null; latestDay: number } {
  const prices = security.prices;
  const lastHist = prices.length > 0 ? prices[prices.length - 1] : null;
  const hasLatest = Boolean(security.latest && security.latest.close > 0);
  const useLatest =
    hasLatest && (!lastHist || security.latest!.epochDay >= lastHist.epochDay);

  if (useLatest && security.latest) {
    const latestDay = security.latest.epochDay;
    let prev: number | null = null;
    for (let i = prices.length - 1; i >= 0; i--) {
      if (prices[i].epochDay < latestDay && prices[i].close > 0) {
        prev = prices[i].close;
        break;
      }
    }
    return { latest: security.latest.close, prev, latestDay };
  }

  if (!lastHist) {
    return { latest: 0, prev: null, latestDay: 0 };
  }

  const prev = prices.length >= 2 ? prices[prices.length - 2].close : null;
  return { latest: lastHist.close, prev, latestDay: lastHist.epochDay };
}

/**
 * Lightweight FX rate resolver built from transaction FX units (when foreign currencies are used).
 * Falls back to 1.0 if currency matches baseCurrency or no rate is known.
 */
export class CurrencyConverter {
  private readonly baseCurrency: string;
  private readonly ratesByCurrency = new Map<string, Array<{ epochDay: number; rate: number }>>();

  constructor(baseCurrency: string, transactions: Transaction[]) {
    this.baseCurrency = baseCurrency;
    for (const tx of transactions) {
      const day = isoToEpochDay(tx.date);
      for (const unit of tx.units) {
        if (unit.fxCurrencyCode && unit.fxRateToBase && unit.fxRateToBase > 0 && unit.fxCurrencyCode !== baseCurrency) {
          let list = this.ratesByCurrency.get(unit.fxCurrencyCode);
          if (!list) {
            list = [];
            this.ratesByCurrency.set(unit.fxCurrencyCode, list);
          }
          list.push({ epochDay: day, rate: unit.fxRateToBase });
        }
      }
    }
    for (const list of this.ratesByCurrency.values()) {
      list.sort((a, b) => a.epochDay - b.epochDay);
    }
  }

  toBase(amount: number, currencyCode: string | undefined, epochDay: number): number {
    if (!currencyCode || currencyCode === this.baseCurrency) return amount;
    const list = this.ratesByCurrency.get(currencyCode);
    if (!list || list.length === 0) return amount;
    // Binary search nearest on or before epochDay
    let lo = 0;
    let hi = list.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (list[mid].epochDay <= epochDay) lo = mid + 1;
      else hi = mid - 1;
    }
    const entry = list[Math.max(0, hi)];
    return amount * entry.rate;
  }
}
