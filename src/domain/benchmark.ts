import { CurrencyConverter, getPriceOnOrBefore } from './currency';
import { computeXirr, type DailyState, PerformanceCalculator } from './performance';
import type {
  BenchmarkCandidate,
  BenchmarkComparisonResult,
  BenchmarkMetrics,
  PortfolioClient,
  Security,
  SecurityHolding,
  TimeRangeKey,
} from './types';

export const BENCHMARK_COLORS = [
  '#10b981', // emerald
  '#f59e0b', // amber
  '#38bdf8', // sky
  '#ec4899', // pink
  '#a78bfa', // violet
];

const SYNTHETIC_BENCHMARKS: Array<{ id: string; name: string; annualRate: number }> = [
  { id: 'synthetic:3', name: 'Referenz +3 % p.a.', annualRate: 0.03 },
  { id: 'synthetic:5', name: 'Referenz +5 % p.a.', annualRate: 0.05 },
  { id: 'synthetic:7', name: 'Referenz +7 % p.a.', annualRate: 0.07 },
  { id: 'synthetic:10', name: 'Referenz +10 % p.a.', annualRate: 0.1 },
];

export function buildBenchmarkCandidates(
  client: PortfolioClient,
  holdings: SecurityHolding[]
): BenchmarkCandidate[] {
  const holdingMap = new Map(holdings.map((h) => [h.security.uuid, h]));

  const secCandidates: BenchmarkCandidate[] = client.securities
    .filter((s) => s.prices.length >= 10)
    .map((s) => {
      const h = holdingMap.get(s.uuid);
      return {
        id: s.uuid,
        name: s.name,
        isin: s.isin,
        ticker: s.tickerSymbol,
        kind: 'security' as const,
        priceStartDate: s.prices[0]?.date,
        priceEndDate: s.prices[s.prices.length - 1]?.date,
        priceCount: s.prices.length,
        isHeld: Boolean(h),
        marketValue: h?.marketValue ?? 0,
      };
    })
    .sort((a, b) => {
      // Prioritize ETFs/indices with long histories and large holdings
      const aEtf = isLikelyEtfOrIndex(a.name) ? 1 : 0;
      const bEtf = isLikelyEtfOrIndex(b.name) ? 1 : 0;
      if (aEtf !== bEtf) return bEtf - aEtf;
      if (b.marketValue !== a.marketValue) return b.marketValue - a.marketValue;
      return b.priceCount - a.priceCount;
    });

  const synthCandidates: BenchmarkCandidate[] = SYNTHETIC_BENCHMARKS.map((s) => ({
    id: s.id,
    name: s.name,
    kind: 'synthetic',
    priceCount: 9999,
    isHeld: false,
    marketValue: 0,
  }));

  return [...secCandidates, ...synthCandidates];
}

export function isLikelyEtfOrIndex(name: string): boolean {
  const upper = name.toUpperCase();
  return (
    upper.includes('ETF') ||
    upper.includes('MSCI') ||
    upper.includes('S&P') ||
    upper.includes('FTSE') ||
    upper.includes('WORLD') ||
    upper.includes('ALL-WORLD') ||
    upper.includes('NASDAQ') ||
    upper.includes('STOXX') ||
    upper.includes('DAX') ||
    upper.includes('ISHARES') ||
    upper.includes('VANGUARD') ||
    upper.includes('XTRACKERS') ||
    upper.includes('AMUNDI') ||
    upper.includes('SPDR') ||
    upper.includes('INVESCO') ||
    upper.includes('CORE')
  );
}

/**
 * Picks smart default benchmarks (up to 2 ETFs/indices with longest price coverage + 7% reference).
 */
export function pickDefaultBenchmarkIds(candidates: BenchmarkCandidate[]): string[] {
  const securities = candidates.filter((c) => c.kind === 'security' && c.priceCount >= 200);
  const picks: string[] = [];
  for (const c of securities) {
    if (picks.length >= 2) break;
    picks.push(c.id);
  }
  if (picks.length < 2) {
    picks.push('synthetic:7');
  }
  return picks;
}

export function comparePortfolioWithBenchmarks(
  client: PortfolioClient,
  converter: CurrencyConverter,
  perfCalc: PerformanceCalculator,
  range: TimeRangeKey,
  benchmarkIds: string[]
): BenchmarkComparisonResult {
  const perf = perfCalc.getSummary(range);
  const { slice, prevBeforeSlice } = perfCalc.getRangeSlice(range);

  if (slice.length === 0) {
    const emptyPort: BenchmarkMetrics = {
      id: 'portfolio',
      name: 'Mein Portfolio',
      color: '#818cf8',
      kind: 'portfolio',
      ttwrorPct: 0,
      ttwrorAnnualizedPct: null,
      xirrPct: null,
      alphaTtwrorPct: 0,
      alphaXirrPct: null,
      maxDrawdownPct: 0,
      volatilityPct: null,
      beta: 1,
      correlation: 1,
      upCapturePct: 100,
      downCapturePct: 100,
      hypotheticalEndValue: 0,
      hypotheticalDiffValue: 0,
    };
    return {
      range,
      rangeStart: perf.rangeStart,
      rangeEnd: perf.rangeEnd,
      portfolio: emptyPort,
      benchmarks: [],
      ttwrorSeries: [],
      wealthSeries: [],
    };
  }

  const securityMap = new Map<string, Security>(client.securities.map((s) => [s.uuid, s]));
  const totalDays = Math.max(1, slice[slice.length - 1].epochDay - slice[0].epochDay);

  // Compute daily portfolio TTWROR & weekday returns
  const portTtwrorByIdx: number[] = [];
  const portDailyReturnsByIdx: number[] = [];
  const portWeekdayReturns: number[] = [];
  let portIdx = 1.0;
  let prevPortVal = prevBeforeSlice ? prevBeforeSlice.totalValue : 0;

  for (let i = 0; i < slice.length; i++) {
    const d = slice[i];
    const denom = prevPortVal + d.inboundFlow;
    let r = 0;
    if (denom > 1) {
      const candidateR = (d.totalValue - prevPortVal - d.externalFlow) / denom;
      if (Number.isFinite(candidateR) && candidateR > -0.99 && candidateR < 5) {
        r = candidateR;
        portIdx *= 1 + r;
      }
    }
    prevPortVal = d.totalValue;
    portTtwrorByIdx.push((portIdx - 1) * 100);
    portDailyReturnsByIdx.push(r);
    if (isWeekday(d.epochDay)) {
      portWeekdayReturns.push(r);
    }
  }

  const portfolioAnnualized = annualizeReturn(perf.ttwrorPct, totalDays);
  const portfolioMetrics: BenchmarkMetrics = {
    id: 'portfolio',
    name: 'Mein Portfolio',
    color: '#818cf8',
    kind: 'portfolio',
    ttwrorPct: perf.ttwrorPct,
    ttwrorAnnualizedPct: portfolioAnnualized,
    xirrPct: perf.irrPct,
    alphaTtwrorPct: 0,
    alphaXirrPct: 0,
    maxDrawdownPct: perf.maxDrawdownPct,
    volatilityPct: computeAnnualizedVolatility(portWeekdayReturns),
    beta: 1,
    correlation: 1,
    upCapturePct: 100,
    downCapturePct: 100,
    hypotheticalEndValue: perf.totalValue,
    hypotheticalDiffValue: 0,
  };

  // Evaluate each requested benchmark
  const benchmarks: BenchmarkMetrics[] = [];
  const benchTtwrorArrays = new Map<string, Array<number | null>>();
  const benchWealthArrays = new Map<string, Array<number | null>>();

  const uniqueIds = Array.from(new Set(benchmarkIds)).slice(0, 5);

  uniqueIds.forEach((id, colorIdx) => {
    const color = BENCHMARK_COLORS[colorIdx % BENCHMARK_COLORS.length];
    const synth = SYNTHETIC_BENCHMARKS.find((s) => s.id === id);

    if (synth) {
      const sim = simulateBenchmark({
        id: synth.id,
        name: synth.name,
        color,
        kind: 'synthetic',
        slice,
        prevBeforeSlice,
        portfolioMetrics,
        portDailyReturnsByIdx,
        getPrice: (day) => 100 * Math.pow(1 + synth.annualRate, (day - slice[0].epochDay) / 365),
      });
      benchmarks.push(sim.metrics);
      benchTtwrorArrays.set(id, sim.ttwrorByIdx);
      benchWealthArrays.set(id, sim.wealthByIdx);
      return;
    }

    const sec = securityMap.get(id);
    if (!sec || sec.prices.length === 0) return;

    const sim = simulateBenchmark({
      id: sec.uuid,
      name: sec.name,
      color,
      kind: 'security',
      slice,
      prevBeforeSlice,
      portfolioMetrics,
      portDailyReturnsByIdx,
      getPrice: (day) => {
        if (day < sec.prices[0].epochDay) return 0;
        const raw = getPriceOnOrBefore(sec.prices, day);
        return raw > 0 ? converter.toBase(raw, sec.currencyCode, day) : 0;
      },
    });
    benchmarks.push(sim.metrics);
    benchTtwrorArrays.set(id, sim.ttwrorByIdx);
    benchWealthArrays.set(id, sim.wealthByIdx);
  });

  // Downsample indices cleanly (max ~240 points)
  const indices = sampleIndices(slice.length, 240);
  const ttwrorSeries: Array<Record<string, number | string>> = [];
  const wealthSeries: Array<Record<string, number | string>> = [];

  for (const idx of indices) {
    const d = slice[idx];
    const tRow: Record<string, number | string> = {
      date: d.date,
      portfolio: Number(portTtwrorByIdx[idx].toFixed(2)),
    };
    const wRow: Record<string, number | string> = {
      date: d.date,
      portfolio: Number(d.totalValue.toFixed(2)),
    };

    for (const b of benchmarks) {
      const tVal = benchTtwrorArrays.get(b.id)?.[idx];
      if (tVal != null && Number.isFinite(tVal)) {
        tRow[b.id] = Number(tVal.toFixed(2));
      }
      const wVal = benchWealthArrays.get(b.id)?.[idx];
      if (wVal != null && Number.isFinite(wVal)) {
        wRow[b.id] = Number(wVal.toFixed(2));
      }
    }

    ttwrorSeries.push(tRow);
    wealthSeries.push(wRow);
  }

  return {
    range,
    rangeStart: slice[0].date,
    rangeEnd: slice[slice.length - 1].date,
    portfolio: portfolioMetrics,
    benchmarks,
    ttwrorSeries,
    wealthSeries,
  };
}

function simulateBenchmark(params: {
  id: string;
  name: string;
  color: string;
  kind: 'security' | 'synthetic';
  slice: DailyState[];
  prevBeforeSlice: DailyState | null;
  portfolioMetrics: BenchmarkMetrics;
  portDailyReturnsByIdx: number[];
  getPrice: (epochDay: number) => number;
}): {
  metrics: BenchmarkMetrics;
  ttwrorByIdx: Array<number | null>;
  wealthByIdx: Array<number | null>;
} {
  const { id, name, color, kind, slice, prevBeforeSlice, portfolioMetrics, portDailyReturnsByIdx, getPrice } = params;

  // Find first index in slice with valid price > 0
  let firstValidIdx = -1;
  for (let i = 0; i < slice.length; i++) {
    if (getPrice(slice[i].epochDay) > 0) {
      firstValidIdx = i;
      break;
    }
  }

  if (firstValidIdx === -1) {
    return {
      metrics: {
        id,
        name,
        color,
        kind,
        ttwrorPct: 0,
        ttwrorAnnualizedPct: null,
        xirrPct: null,
        alphaTtwrorPct: portfolioMetrics.ttwrorPct,
        alphaXirrPct: null,
        maxDrawdownPct: 0,
        volatilityPct: null,
        beta: null,
        correlation: null,
        upCapturePct: null,
        downCapturePct: null,
        hypotheticalEndValue: null,
        hypotheticalDiffValue: null,
        coverageWarning: 'Keine historischen Kurse im gewählten Zeitraum',
      },
      ttwrorByIdx: new Array(slice.length).fill(null),
      wealthByIdx: new Array(slice.length).fill(null),
    };
  }

  const coverageWarning =
    firstValidIdx > 5
      ? `Kurse erst ab ${formatIsoShort(slice[firstValidIdx].date)}`
      : undefined;

  // Reference start price (prefer day before slice if available)
  const basePrice =
    firstValidIdx === 0 && prevBeforeSlice && getPrice(prevBeforeSlice.epochDay) > 0
      ? getPrice(prevBeforeSlice.epochDay)
      : getPrice(slice[firstValidIdx].epochDay);

  const ttwrorByIdx: Array<number | null> = new Array(slice.length).fill(null);
  const wealthByIdx: Array<number | null> = new Array(slice.length).fill(null);
  const weekdayReturns: number[] = [];
  const pairedPortReturns: number[] = [];
  const pairedBenchReturns: number[] = [];

  // Initialize what-if money-weighted ETF simulation using exact same cashflows as portfolio
  const initialCapital =
    firstValidIdx === 0
      ? prevBeforeSlice
        ? prevBeforeSlice.totalValue
        : 0
      : slice[firstValidIdx - 1].totalValue;

  const initialDay =
    firstValidIdx === 0
      ? prevBeforeSlice
        ? prevBeforeSlice.epochDay
        : slice[0].epochDay
      : slice[firstValidIdx - 1].epochDay;

  let simShares = initialCapital > 0 && basePrice > 0 ? initialCapital / basePrice : 0;
  const xirrFlows: Array<{ day: number; amount: number }> = [];
  if (initialCapital > 0.01) {
    xirrFlows.push({ day: initialDay, amount: -initialCapital });
  }

  let peakPrice = basePrice;
  let maxDrawdown = 0;
  let prevPrice = basePrice;

  for (let i = firstValidIdx; i < slice.length; i++) {
    const d = slice[i];
    const price = getPrice(d.epochDay);
    if (price <= 0) continue;

    // TTWROR (pure price performance of benchmark)
    const cumRetPct = (price / basePrice - 1) * 100;
    ttwrorByIdx[i] = cumRetPct;

    if (price > peakPrice) peakPrice = price;
    const dd = peakPrice > 0 ? (price - peakPrice) / peakPrice : 0;
    if (dd < maxDrawdown) maxDrawdown = dd;

    if (isWeekday(d.epochDay) && prevPrice > 0) {
      const br = price / prevPrice - 1;
      weekdayReturns.push(br);
      pairedPortReturns.push(portDailyReturnsByIdx[i] ?? 0);
      pairedBenchReturns.push(br);
    }
    prevPrice = price;

    // Money-weighted what-if simulation: apply portfolio's external cashflows into this ETF
    if (Math.abs(d.externalFlow) > 0.001) {
      if (d.externalFlow > 0) {
        simShares += d.externalFlow / price;
        xirrFlows.push({ day: d.epochDay, amount: -d.externalFlow });
      } else {
        // On net withdrawal, cap liquidation at currently held benchmark shares (cannot go short)
        const maxWithdraw = simShares * price;
        const actualWithdraw = Math.min(maxWithdraw, Math.abs(d.externalFlow));
        simShares = Math.max(0, simShares - actualWithdraw / price);
        if (actualWithdraw > 0.001) {
          xirrFlows.push({ day: d.epochDay, amount: actualWithdraw });
        }
      }
    }
    wealthByIdx[i] = simShares * price;
  }

  const lastPrice = prevPrice;
  const ttwrorPct = basePrice > 0 ? (lastPrice / basePrice - 1) * 100 : 0;
  const spanDays = Math.max(1, slice[slice.length - 1].epochDay - slice[firstValidIdx].epochDay);
  const ttwrorAnnualizedPct = annualizeReturn(ttwrorPct, spanDays);

  // Align portfolio TTWROR to the exact same [firstValidIdx..end] window for apples-to-apples alpha
  let alignedPortfolioTtwrorPct = portfolioMetrics.ttwrorPct;
  if (firstValidIdx > 0) {
    let portIdx = 1.0;
    for (let i = firstValidIdx; i < slice.length; i++) {
      const r = portDailyReturnsByIdx[i] ?? 0;
      if (Number.isFinite(r) && r > -0.99 && r < 5) portIdx *= 1 + r;
    }
    alignedPortfolioTtwrorPct = (portIdx - 1) * 100;
  }

  const hypotheticalEndValue = Math.max(0, simShares * lastPrice);
  if (hypotheticalEndValue > 0.01) {
    xirrFlows.push({ day: slice[slice.length - 1].epochDay, amount: hypotheticalEndValue });
  }
  const rawXirr = computeXirr(xirrFlows);
  const xirrPct = rawXirr != null && Math.abs(rawXirr) < 10 ? rawXirr * 100 : null;

  const portfolioEndVal = portfolioMetrics.hypotheticalEndValue ?? 0;
  const hypotheticalDiffValue = portfolioEndVal - hypotheticalEndValue;
  const relStats =
    kind === 'security'
      ? computeRelativeRiskStats(pairedPortReturns, pairedBenchReturns)
      : { beta: null, correlation: null, upCapturePct: null, downCapturePct: null };

  return {
    metrics: {
      id,
      name,
      color,
      kind,
      ttwrorPct,
      ttwrorAnnualizedPct,
      xirrPct,
      alphaTtwrorPct: alignedPortfolioTtwrorPct - ttwrorPct,
      alphaXirrPct:
        portfolioMetrics.xirrPct != null && xirrPct != null
          ? portfolioMetrics.xirrPct - xirrPct
          : null,
      maxDrawdownPct: maxDrawdown * 100,
      volatilityPct: computeAnnualizedVolatility(weekdayReturns),
      beta: relStats.beta,
      correlation: relStats.correlation,
      upCapturePct: relStats.upCapturePct,
      downCapturePct: relStats.downCapturePct,
      hypotheticalEndValue,
      hypotheticalDiffValue,
      coverageWarning,
    },
    ttwrorByIdx,
    wealthByIdx,
  };
}

function computeRelativeRiskStats(
  portR: number[],
  benchR: number[]
): {
  beta: number | null;
  correlation: number | null;
  upCapturePct: number | null;
  downCapturePct: number | null;
} {
  const n = Math.min(portR.length, benchR.length);
  if (n < 20) {
    return { beta: null, correlation: null, upCapturePct: null, downCapturePct: null };
  }

  let meanP = 0;
  let meanB = 0;
  for (let i = 0; i < n; i++) {
    meanP += portR[i];
    meanB += benchR[i];
  }
  meanP /= n;
  meanB /= n;

  let cov = 0;
  let varP = 0;
  let varB = 0;
  let upPortSum = 0;
  let upBenchSum = 0;
  let downPortSum = 0;
  let downBenchSum = 0;

  for (let i = 0; i < n; i++) {
    const dp = portR[i] - meanP;
    const db = benchR[i] - meanB;
    cov += dp * db;
    varP += dp * dp;
    varB += db * db;

    if (benchR[i] > 0.0005) {
      upPortSum += portR[i];
      upBenchSum += benchR[i];
    } else if (benchR[i] < -0.0005) {
      downPortSum += portR[i];
      downBenchSum += benchR[i];
    }
  }

  const beta = varB > 1e-12 ? cov / varB : null;
  const correlation = varP > 1e-12 && varB > 1e-12 ? cov / Math.sqrt(varP * varB) : null;
  const upCapturePct = upBenchSum > 1e-4 ? (upPortSum / upBenchSum) * 100 : null;
  const downCapturePct = downBenchSum < -1e-4 ? (downPortSum / downBenchSum) * 100 : null;

  return { beta, correlation, upCapturePct, downCapturePct };
}

function isWeekday(epochDay: number): boolean {
  // 1970-01-01 was Thursday (4)
  const dow = (((epochDay + 4) % 7) + 7) % 7;
  return dow >= 1 && dow <= 5;
}

function annualizeReturn(totalReturnPct: number, days: number): number | null {
  if (days < 30) return null;
  const factor = 1 + totalReturnPct / 100;
  if (factor <= 0) return null;
  return (Math.pow(factor, 365 / days) - 1) * 100;
}

function computeAnnualizedVolatility(dailyReturns: number[]): number | null {
  if (dailyReturns.length < 15) return null;
  const n = dailyReturns.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += dailyReturns[i];
  mean /= n;

  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const diff = dailyReturns[i] - mean;
    sumSq += diff * diff;
  }
  const stdDev = Math.sqrt(sumSq / (n - 1));
  return stdDev * Math.sqrt(252) * 100;
}

function sampleIndices(length: number, maxPoints: number): number[] {
  if (length <= maxPoints) {
    return Array.from({ length }, (_, i) => i);
  }
  const out: number[] = [];
  const step = (length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints - 1; i++) {
    out.push(Math.round(i * step));
  }
  out.push(length - 1);
  return out;
}

function formatIsoShort(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y.slice(2)}`;
}
