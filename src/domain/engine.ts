import { computeDeepAnalytics } from './analytics';
import { buildBenchmarkCandidates, comparePortfolioWithBenchmarks } from './benchmark';
import { CurrencyConverter, epochDayToIso, isoToEpochDay } from './currency';
import { calculateDividends } from './dividends';
import { calculateHoldingsAndAccounts } from './holdings';
import { PerformanceCalculator } from './performance';
import { computeProAudit, type ProAuditReport } from './proAudit';
import { calculateAllocations } from './taxonomy';
import type {
  BenchmarkComparisonResult,
  DeepAnalytics,
  PerformanceSummary,
  PortfolioClient,
  PortfolioSnapshot,
  TimeRangeKey,
} from './types';

/**
 * Main calculation facade: converts a parsed `PortfolioClient` into a ready-to-render
 * `PortfolioSnapshot` with memoized performance views across all time ranges.
 */
export function buildPortfolioSnapshot(client: PortfolioClient): PortfolioSnapshot {
  // Determine latest data date from prices & transactions
  let asOfEpochDay = 0;
  for (const s of client.securities) {
    if (s.latest && s.latest.epochDay > asOfEpochDay) {
      asOfEpochDay = s.latest.epochDay;
    }
    if (s.prices.length > 0) {
      const last = s.prices[s.prices.length - 1].epochDay;
      if (last > asOfEpochDay) asOfEpochDay = last;
    }
  }
  for (const tx of client.transactions) {
    const d = isoToEpochDay(tx.date);
    if (d > asOfEpochDay) asOfEpochDay = d;
  }
  if (asOfEpochDay === 0) {
    asOfEpochDay = Math.floor(Date.now() / 86_400_000);
  }

  const converter = new CurrencyConverter(client.baseCurrency, client.transactions);
  const { holdings, closedHoldings, accounts, portfolioSecurityValues } =
    calculateHoldingsAndAccounts(client, converter, asOfEpochDay);

  const dividends = calculateDividends(client, converter, holdings, asOfEpochDay);
  const allocations = calculateAllocations(client, holdings, accounts, portfolioSecurityValues);
  const perfCalc = new PerformanceCalculator(
    client,
    converter,
    holdings,
    closedHoldings,
    accounts,
    asOfEpochDay
  );

  const perfCache = new Map<TimeRangeKey, PerformanceSummary>();
  const getPerformance = (range: TimeRangeKey): PerformanceSummary => {
    let cached = perfCache.get(range);
    if (!cached) {
      cached = perfCalc.getSummary(range);
      perfCache.set(range, cached);
    }
    return cached;
  };

  const benchmarkCandidates = buildBenchmarkCandidates(client, holdings);
  const compareBenchmarks = (
    range: TimeRangeKey,
    benchmarkIds: string[]
  ): BenchmarkComparisonResult =>
    comparePortfolioWithBenchmarks(client, converter, perfCalc, range, benchmarkIds);

  let cachedDeepAnalytics: DeepAnalytics | null = null;
  const getDeepAnalytics = (): DeepAnalytics => {
    if (!cachedDeepAnalytics) {
      cachedDeepAnalytics = computeDeepAnalytics(
        client,
        converter,
        perfCalc,
        holdings,
        closedHoldings,
        asOfEpochDay
      );
    }
    return cachedDeepAnalytics;
  };

  let cachedProAudit: ProAuditReport | null = null;
  const getProAudit = (): ProAuditReport => {
    if (!cachedProAudit) {
      cachedProAudit = computeProAudit(
        client,
        converter,
        perfCalc,
        holdings,
        closedHoldings,
        accounts,
        asOfEpochDay
      );
    }
    return cachedProAudit;
  };

  return {
    client,
    asOfDate: epochDayToIso(asOfEpochDay),
    baseCurrency: client.baseCurrency,
    holdings,
    closedHoldings,
    accounts,
    dividends,
    allocations,
    benchmarkCandidates,
    getPerformance,
    getDailyTtwrorIndex: (range: TimeRangeKey) => perfCalc.getDailyTtwrorIndex(range),
    compareBenchmarks,
    getDeepAnalytics,
    getProAudit,
  };
}
