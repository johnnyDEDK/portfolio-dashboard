import { CurrencyConverter, epochDayToIso, isoToEpochDay } from './currency';
import type { PortfolioSnapshot, SecurityHolding, TimeRangeKey } from './types';

export const MAX_COMPARE_SECURITIES = 8;

export const COMPARE_PALETTE = [
  '#818cf8', // Indigo
  '#34d399', // Emerald
  '#fbbf24', // Amber
  '#fb7185', // Rose
  '#38bdf8', // Sky
  '#c084fc', // Violet
  '#fb923c', // Orange
  '#2dd4bf', // Teal
] as const;

export const PORTFOLIO_SERIES_KEY = '__portfolio__';

export type ComparisonChartMode = 'indexed' | 'price';

export interface ComparisonSeriesMeta {
  uuid: string;
  key: string; // dataKey in chart rows (equals uuid)
  name: string;
  ticker?: string;
  currencyCode: string;
  color: string;
  isClosed: boolean;
  hasPriceHistory: boolean;
  /** First date in the selected window where this security had a valid price */
  firstDateInRange: string | null;
  /** Non-null if security's price history starts > 7 days after the timeframe start */
  lateStartLabel: string | null;
  /** Base price in baseCurrency at firstDateInRange */
  basePriceInBase: number | null;
  /** Latest price in baseCurrency at end of selected range */
  endPriceInBase: number | null;
  /** Full-range % return ((end / base - 1) * 100) */
  periodReturnPct: number | null;
  /** FIFO avg buy price in baseCurrency (only for open holdings, used in single-stock price mode) */
  fifoAvgBuyPrice: number | null;
}

export interface ComparisonChartRow {
  date: string;
  [seriesKey: string]: string | number | undefined;
}

export interface HoldingsComparisonResult {
  mode: ComparisonChartMode;
  range: TimeRangeKey;
  rangeStartDate: string;
  rangeEndDate: string;
  series: ComparisonSeriesMeta[];
  rows: ComparisonChartRow[];
  portfolioPeriodReturnPct: number | null;
}

function computeRangeStartDay(lastDay: number, range: TimeRangeKey, firstDay: number): number {
  const lastDate = new Date(lastDay * 86_400_000);
  switch (range) {
    case '1M':
      return Math.max(firstDay, lastDay - 30);
    case '3M':
      return Math.max(firstDay, lastDay - 91);
    case '6M':
      return Math.max(firstDay, lastDay - 182);
    case 'YTD': {
      const jan1 = Date.UTC(lastDate.getUTCFullYear(), 0, 1) / 86_400_000;
      return Math.max(firstDay, Math.floor(jan1));
    }
    case '1Y':
      return Math.max(firstDay, lastDay - 365);
    case '3Y':
      return Math.max(firstDay, lastDay - 365 * 3);
    case '5Y':
      return Math.max(firstDay, lastDay - 365 * 5);
    case 'ALL':
    default:
      return firstDay;
  }
}

function formatMonthYearShort(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length < 2) return isoDate;
  return `${parts[1]}/${parts[0].slice(2)}`;
}

/**
 * Pure domain engine for Depot single-stock & multi-stock simultaneous comparison.
 * - Converts historical prices into `snapshot.baseCurrency` via `CurrencyConverter`.
 * - In `indexed` mode: rebases each security to 0.0% at its own first available price in the range.
 * - In `price` mode (1 security): plots actual price in `baseCurrency` (with optional FIFO Ø line).
 * - Optionally overlays the Portfolio TTWROR curve (also rebased to 0.0% in `indexed` mode).
 */
export function buildHoldingsComparison(
  snapshot: PortfolioSnapshot,
  selectedUuids: string[],
  range: TimeRangeKey,
  requestedMode: ComparisonChartMode,
  includePortfolio: boolean
): HoldingsComparisonResult {
  const cappedUuids = selectedUuids.slice(0, MAX_COMPARE_SECURITIES);
  // Multi-stock mode ALWAYS uses indexed % for apples-to-apples comparison
  const mode: ComparisonChartMode = cappedUuids.length > 1 ? 'indexed' : requestedMode;

  const holdingByUuid = new Map<string, { holding: SecurityHolding; isClosed: boolean }>();
  for (const h of snapshot.holdings) {
    holdingByUuid.set(h.security.uuid, { holding: h, isClosed: false });
  }
  for (const h of snapshot.closedHoldings) {
    if (!holdingByUuid.has(h.security.uuid)) {
      holdingByUuid.set(h.security.uuid, { holding: h, isClosed: true });
    }
  }

  const converter = new CurrencyConverter(snapshot.baseCurrency, snapshot.client.transactions);
  const asOfDay = isoToEpochDay(snapshot.asOfDate);

  // Gather per-security sorted price maps (epochDay -> priceInBase)
  interface PreparedSec {
    uuid: string;
    holding: SecurityHolding;
    isClosed: boolean;
    color: string;
    dayPrices: Array<{ day: number; date: string; price: number }>;
  }

  const prepared: PreparedSec[] = [];
  let earliestAvailableDay = asOfDay;
  let latestAvailableDay = 0;

  cappedUuids.forEach((uuid, idx) => {
    const entry = holdingByUuid.get(uuid);
    if (!entry) return;
    const { holding, isClosed } = entry;
    const sec = holding.security;
    const color = COMPARE_PALETTE[idx % COMPARE_PALETTE.length];
    const dayPrices: Array<{ day: number; date: string; price: number }> = [];

    for (const p of sec.prices) {
      if (!Number.isFinite(p.close) || p.close <= 0) continue;
      const day = isoToEpochDay(p.date);
      const priceInBase = converter.toBase(p.close, sec.currencyCode, day);
      if (Number.isFinite(priceInBase) && priceInBase > 0) {
        dayPrices.push({ day, date: p.date, price: priceInBase });
      }
    }
    dayPrices.sort((a, b) => a.day - b.day);

    if (dayPrices.length > 0) {
      if (dayPrices[0].day < earliestAvailableDay) earliestAvailableDay = dayPrices[0].day;
      const lastD = dayPrices[dayPrices.length - 1].day;
      if (lastD > latestAvailableDay) latestAvailableDay = lastD;
    }

    prepared.push({ uuid, holding, isClosed, color, dayPrices });
  });

  const endDay = latestAvailableDay > 0 ? latestAvailableDay : asOfDay;
  const startDay = computeRangeStartDay(endDay, range, earliestAvailableDay);
  const rangeStartDate = epochDayToIso(startDay);
  const rangeEndDate = epochDayToIso(endDay);

  // Build unified date axis across all selected securities (and portfolio if enabled)
  const dateDaySet = new Set<number>();
  for (const s of prepared) {
    for (const dp of s.dayPrices) {
      if (dp.day >= startDay && dp.day <= endDay) {
        dateDaySet.add(dp.day);
      }
    }
  }

  const portfolioDailyMap = new Map<number, number>();
  let portfolioBaseIdx: number | null = null;
  let portfolioPeriodReturnPct: number | null = null;

  if (includePortfolio && mode === 'indexed' && prepared.length > 0) {
    const ttwrorPoints = snapshot.getDailyTtwrorIndex(range);
    for (const pt of ttwrorPoints) {
      if (pt.epochDay >= startDay && pt.epochDay <= endDay && Number.isFinite(pt.ttwrorIndex)) {
        portfolioDailyMap.set(pt.epochDay, pt.ttwrorIndex);
        dateDaySet.add(pt.epochDay);
      }
    }
    const sortedPfDays = Array.from(portfolioDailyMap.keys()).sort((a, b) => a - b);
    if (sortedPfDays.length >= 2) {
      portfolioBaseIdx = portfolioDailyMap.get(sortedPfDays[0])!;
      const endIdx = portfolioDailyMap.get(sortedPfDays[sortedPfDays.length - 1])!;
      if (portfolioBaseIdx > 0) {
        portfolioPeriodReturnPct = ((endIdx / portfolioBaseIdx) - 1) * 100;
      }
    }
  }

  const allDays = Array.from(dateDaySet).sort((a, b) => a - b);
  // Downsample to <= 240 points for crisp, smooth Recharts performance on mobile & desktop
  const maxPoints = 240;
  let sampledDays = allDays;
  if (allDays.length > maxPoints) {
    const step = (allDays.length - 1) / (maxPoints - 1);
    const out: number[] = [];
    for (let i = 0; i < maxPoints; i++) {
      out.push(allDays[Math.round(i * step)]);
    }
    sampledDays = Array.from(new Set(out)).sort((a, b) => a - b);
  }

  // Binary search helper: find latest price on or before `day` ONLY if `day >= firstDayInSeries`
  const lookupOnOrBefore = (
    arr: Array<{ day: number; date: string; price: number }>,
    targetDay: number
  ): number | null => {
    if (arr.length === 0 || targetDay < arr[0].day) return null;
    let lo = 0;
    let hi = arr.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].day <= targetDay) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans >= 0 ? arr[ans].price : null;
  };

  // Determine each security's baseline inside the selected window
  const seriesMeta: ComparisonSeriesMeta[] = prepared.map((s) => {
    const inRange = s.dayPrices.filter((dp) => dp.day >= startDay && dp.day <= endDay);
    // Use price on/before startDay if security already existed before startDay, else its first in-range point
    const preStartPrice = lookupOnOrBefore(s.dayPrices, startDay);
    const firstInRange = inRange[0] ?? null;
    const basePrice = preStartPrice ?? firstInRange?.price ?? null;
    const firstDateInRange =
      preStartPrice != null ? rangeStartDate : firstInRange?.date ?? null;
    const firstDayInRange =
      preStartPrice != null ? startDay : firstInRange?.day ?? null;

    const endPrice =
      inRange.length > 0
        ? inRange[inRange.length - 1].price
        : lookupOnOrBefore(s.dayPrices, endDay);

    const periodReturnPct =
      basePrice != null && basePrice > 0 && endPrice != null
        ? ((endPrice / basePrice) - 1) * 100
        : null;

    const lateStartLabel =
      firstDayInRange != null && firstDayInRange - startDay > 7 && firstDateInRange
        ? formatMonthYearShort(firstDateInRange)
        : null;

    return {
      uuid: s.uuid,
      key: s.uuid,
      name: s.holding.security.name,
      ticker: s.holding.security.tickerSymbol,
      currencyCode: s.holding.security.currencyCode,
      color: s.color,
      isClosed: s.isClosed,
      hasPriceHistory: s.dayPrices.length >= 2,
      firstDateInRange,
      lateStartLabel,
      basePriceInBase: basePrice,
      endPriceInBase: endPrice,
      periodReturnPct,
      fifoAvgBuyPrice: !s.isClosed && s.holding.avgBuyPrice > 0 ? s.holding.avgBuyPrice : null,
    };
  });

  const metaByUuid = new Map(seriesMeta.map((m) => [m.uuid, m]));

  // Build chart rows
  let lastPfVal: number | undefined;
  const rows: ComparisonChartRow[] = sampledDays.map((day) => {
    const row: ComparisonChartRow = { date: epochDayToIso(day) };

    for (const s of prepared) {
      const meta = metaByUuid.get(s.uuid)!;
      if (meta.basePriceInBase == null || meta.basePriceInBase <= 0) continue;
      const p = lookupOnOrBefore(s.dayPrices, day);
      if (p == null) continue;
      if (mode === 'indexed') {
        row[s.uuid] = Number((((p / meta.basePriceInBase) - 1) * 100).toFixed(2));
      } else {
        row[s.uuid] = Number(p.toFixed(4));
      }
    }

    if (includePortfolio && mode === 'indexed' && portfolioBaseIdx != null && portfolioBaseIdx > 0) {
      const pfIdx = portfolioDailyMap.get(day);
      if (pfIdx != null) {
        lastPfVal = Number((((pfIdx / portfolioBaseIdx) - 1) * 100).toFixed(2));
      }
      if (lastPfVal != null) {
        row[PORTFOLIO_SERIES_KEY] = lastPfVal;
      }
    }

    return row;
  });

  return {
    mode,
    range,
    rangeStartDate,
    rangeEndDate,
    series: seriesMeta,
    rows,
    portfolioPeriodReturnPct,
  };
}

/**
 * Computes each holding's exact % return (in `snapshot.baseCurrency`) over the selected `TimeRangeKey`,
 * using the exact same FX conversion and start-day baseline as `buildHoldingsComparison`.
 * Used by "Beste 5" and "Schlechteste 5" presets so they always match the active timeframe!
 */
export function rankHoldingsByRangeReturn(
  snapshot: PortfolioSnapshot,
  holdings: SecurityHolding[],
  range: TimeRangeKey
): Array<{ holding: SecurityHolding; returnPct: number }> {
  const converter = new CurrencyConverter(snapshot.baseCurrency, snapshot.client.transactions);
  const asOfDay = isoToEpochDay(snapshot.asOfDate);

  // Determine common endDay across all candidate holdings (matching chart's endDay)
  let latestDay = 0;
  for (const h of holdings) {
    const prices = h.security.prices;
    if (prices.length === 0) continue;
    const d = isoToEpochDay(prices[prices.length - 1].date);
    if (d > latestDay) latestDay = d;
  }
  const endDay = latestDay > 0 ? latestDay : asOfDay;

  const ranked: Array<{ holding: SecurityHolding; returnPct: number }> = [];

  for (const h of holdings) {
    const sec = h.security;
    if (sec.prices.length < 2) continue;

    // Extract sorted valid prices
    const pts: Array<{ day: number; close: number }> = [];
    for (const p of sec.prices) {
      if (!Number.isFinite(p.close) || p.close <= 0) continue;
      pts.push({ day: isoToEpochDay(p.date), close: p.close });
    }
    if (pts.length < 2) continue;
    pts.sort((a, b) => a.day - b.day);

    const startDay = computeRangeStartDay(endDay, range, pts[0].day);

    // Find baseline price on/before startDay, or first price inside [startDay, endDay]
    let basePt: { day: number; close: number } | null = null;
    for (let i = pts.length - 1; i >= 0; i--) {
      if (pts[i].day <= startDay) {
        basePt = pts[i];
        break;
      }
    }
    if (!basePt) {
      basePt = pts.find((p) => p.day >= startDay && p.day <= endDay) ?? null;
    }

    // Find latest price on/before endDay
    let endPt: { day: number; close: number } | null = null;
    for (let i = pts.length - 1; i >= 0; i--) {
      if (pts[i].day <= endDay) {
        endPt = pts[i];
        break;
      }
    }

    if (!basePt || !endPt || endPt.day <= basePt.day) continue;

    const baseInBase = converter.toBase(basePt.close, sec.currencyCode, basePt.day);
    const endInBase = converter.toBase(endPt.close, sec.currencyCode, endPt.day);
    if (!Number.isFinite(baseInBase) || baseInBase <= 0 || !Number.isFinite(endInBase)) continue;

    const returnPct = ((endInBase / baseInBase) - 1) * 100;
    if (Number.isFinite(returnPct)) {
      ranked.push({ holding: h, returnPct });
    }
  }

  ranked.sort((a, b) => b.returnPct - a.returnPct);
  return ranked;
}

/**
 * Computes the dynamic % return across the currently visible (possibly zoomed) chart rows
 * for a given series key.
 */
export function computeVisibleSeriesReturn(
  visibleRows: ComparisonChartRow[],
  key: string,
  mode: ComparisonChartMode
): number | null {
  let first: number | null = null;
  let last: number | null = null;
  for (const r of visibleRows) {
    const v = r[key];
    if (typeof v === 'number' && Number.isFinite(v)) {
      if (first == null) first = v;
      last = v;
    }
  }
  if (first == null || last == null) return null;
  if (mode === 'indexed') {
    // Convert indexed % values back to growth factors: (1 + last/100) / (1 + first/100) - 1
    const baseFactor = 1 + first / 100;
    if (baseFactor <= 1e-6) return null;
    return (((1 + last / 100) / baseFactor) - 1) * 100;
  }
  if (first <= 0) return null;
  return ((last / first) - 1) * 100;
}
