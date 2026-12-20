import type { LiveEtfData } from '../etfDataMapper';
import type { SecurityFundamentals } from '../fundamentalsMapper';
import {
  ACCOUNT_CATEGORY_LABELS,
  classifyAccountCategory,
  isLiquidCashCategory,
  type AccountCategory,
} from '../accountClassification';
import { computeLookThroughReport, type LookThroughOverride } from '../lookthrough';
import { evaluatePortfolioHoldings } from '../portfolioAdvisor';
import { pickDefaultBenchmarkIds } from '../benchmark';
import type { PortfolioSnapshot, TimeRangeKey } from '../types';
import { evaluateWatchlist } from '../watchlistAdvisor';

export type AiContextSectionId =
  | 'overview'
  | 'holdings'
  | 'benchmarks'
  | 'riskAndAnalytics'
  | 'lookThrough'
  | 'sleevesAndHygiene'
  | 'taxCockpit'
  | 'dividends'
  | 'portfolioResearch'
  | 'watchlists';

export const ALL_AI_CONTEXT_SECTIONS: AiContextSectionId[] = [
  'overview',
  'holdings',
  'benchmarks',
  'riskAndAnalytics',
  'lookThrough',
  'sleevesAndHygiene',
  'taxCockpit',
  'dividends',
  'portfolioResearch',
  'watchlists',
];

export interface CollectAiContextOptions {
  fileName?: string;
  liveQuotesActive?: boolean;
  /** When true, strips absolute monetary amounts (EUR/shares) and exports only percentages, ratios & scores */
  anonymizeAmounts?: boolean;
  fundamentalsMap?: Record<string, SecurityFundamentals>;
  liveEtfCache?: Record<string, LiveEtfData>;
  lookThroughOverrides?: Record<string, LookThroughOverride>;
  selectedBenchmarkIds?: string[];
  sections?: AiContextSectionId[];
}

export interface PortfolioAiContext {
  schemaVersion: '1.0';
  meta: {
    generatedAt: string;
    asOfDate: string;
    baseCurrency: string;
    fileName: string | null;
    anonymized: boolean;
    liveQuotesActive: boolean;
    openHoldingsCount: number;
    closedHoldingsCount: number;
    watchlistsCount: number;
    fundamentalsCachedCount: number;
    liveEtfCachedCount: number;
    includedSections: AiContextSectionId[];
  };
  overview?: {
    totalValue: number | null;
    securitiesValue: number | null;
    cashValue: number | null;
    cashSharePct: number;
    /** True liquid cash (excludes Robo-Advisors & illiquid P2P modeled as PP Accounts) */
    liquidCashValue: number | null;
    liquidCashSharePct: number;
    roboAdvisorAccountsValue: number | null;
    p2pIlliquidAccountsValue: number | null;
    investedCapital: number | null;
    openCostBasisTotal: number | null;
    unrealizedGain: number | null;
    realizedGain: number | null;
    totalGainAll: number | null;
    dayChangeValue: number | null;
    dayChangePct: number;
    dividendsTotalAll: number | null;
    interestTotalAll: number | null;
    taxesTotalAll: number | null;
    feesTotalAll: number | null;
    performanceByRange: Array<{
      range: TimeRangeKey;
      rangeStart: string;
      rangeEnd: string;
      ttwrorPct: number;
      ttwrorAnnualizedPct: number | null;
      xirrPct: number | null;
      totalGain: number | null;
      netFlows: number | null;
      maxDrawdownPct: number;
    }>;
  };
  holdings?: {
    open: Array<{
      name: string;
      isin: string | null;
      ticker: string | null;
      currency: string;
      shares: number | null;
      currentPriceInBase: number;
      marketValue: number | null;
      weightOfSecuritiesPct: number;
      weightOfPortfolioPct: number;
      costBasisFifo: number | null;
      avgBuyPriceFifo: number;
      unrealizedGain: number | null;
      unrealizedGainPct: number;
      realizedGain: number | null;
      xirrInclDivPct: number | null;
      xirrExclDivPct: number | null;
      dividendsNet: number | null;
      feesPaid: number | null;
      taxesPaid: number | null;
      dayChangePct: number | null;
    }>;
    cashAccounts: Array<{
      name: string;
      currency: string;
      category: AccountCategory;
      categoryLabel: string;
      balanceInBase: number | null;
    }>;
    closedSummary: {
      count: number;
      totalRealizedGain: number | null;
      topRealizedWinners: Array<{ name: string; realizedGain: number | null; xirrPct: number | null }>;
      topRealizedLosers: Array<{ name: string; realizedGain: number | null; xirrPct: number | null }>;
    };
  };
  benchmarks?: {
    range: TimeRangeKey;
    rangeStart: string;
    rangeEnd: string;
    portfolio: {
      ttwrorPct: number;
      ttwrorAnnualizedPct: number | null;
      xirrPct: number | null;
      maxDrawdownPct: number;
      volatilityPct: number | null;
    };
    comparisons: Array<{
      name: string;
      ttwrorPct: number;
      ttwrorAnnualizedPct: number | null;
      xirrPct: number | null;
      alphaTtwrorPct: number | null;
      alphaXirrPct: number | null;
      whatIfDiffValue: number | null;
      maxDrawdownPct: number;
      volatilityPct: number | null;
      beta: number | null;
      correlation: number | null;
      upCapturePct: number | null;
      downCapturePct: number | null;
    }>;
  };
  riskAndAnalytics?: {
    risk: {
      cagrPct: number | null;
      volatilityPct: number | null;
      semivolatilityPct: number | null;
      sharpeRatio0: number | null;
      sharpeRatio2: number | null;
      sortinoRatio: number | null;
      calmarRatio: number | null;
      maxDrawdownPct: number;
      maxDrawdownDurationDays: number;
      currentDrawdownPct: number;
      daysSincePeak: number;
      positiveMonthsPct: number;
      bestMonth: { ym: string; pct: number } | null;
      worstMonth: { ym: string; pct: number } | null;
      rolling: Array<{
        windowYears: number;
        minPct: number;
        medianPct: number;
        maxPct: number;
        positiveSharePct: number;
      }>;
    };
    varAndRiskParity: {
      dailyVar95Pct: number | null;
      dailyVar95Eur: number | null;
      dailyVar99Eur: number | null;
      monthlyVar95Pct: number | null;
      monthlyVar95Eur: number | null;
      monthlyCvar95Pct: number | null;
      monthlyCvar95Eur: number | null;
      top5RiskSharePct: number;
      topRiskDrivers: Array<{
        name: string;
        capitalWeightPct: number;
        riskSharePct: number;
        riskToWeightRatio: number;
      }>;
    };
    cashDragAndRealReturn: {
      currentCashPct: number;
      avgCashPct: number;
      securitiesOnlyTtwrorPaPct: number | null;
      totalPortfolioTtwrorPaPct: number | null;
      cashDragPaPct: number | null;
      drawdownCushionPct: number;
      avgMonthlySavingsLast12M: number | null;
      crossoverYearsCount: number;
      cumulativeInflationPct: number;
      realTtwrorPct: number;
      realCagrPct: number | null;
    };
    attribution: {
      effectivePositionsHhi: number;
      top5WeightPct: number;
      top10WeightPct: number;
      top5GainSharePct: number;
      smallTailCountBelow1Pct: number;
      smallTailWeightPct: number;
      avgPairwiseCorrelationTop10: number | null;
      topWinners: Array<{ name: string; totalContribution: number | null; xirrPct: number | null; isOpen: boolean }>;
      topLosers: Array<{ name: string; totalContribution: number | null; xirrPct: number | null; isOpen: boolean }>;
      closedPostMortemNetDiff: number | null;
    };
  };
  lookThrough?: {
    coveragePct: number;
    assetClasses: Array<{ name: string; pct: number; value: number | null }>;
    regions: Array<{ name: string; pct: number; value: number | null }>;
    currencies: Array<{ name: string; pct: number; value: number | null }>;
    sectors: Array<{ name: string; pct: number; value: number | null }>;
    topSingleStockOverlaps: Array<{
      company: string;
      directPct: number;
      indirectPct: number;
      totalPct: number;
      totalValue: number | null;
      sources: string[];
    }>;
  };
  sleevesAndHygiene?: {
    sleeves: Array<{
      label: string;
      shareOfSecuritiesPct: number;
      currentValue: number | null;
      openCount: number;
      closedCount: number;
      xirrPct: number | null;
      ttwrorPaPct: number | null;
      totalProfit: number | null;
      maxDrawdownPct: number;
      volatilityPct: number | null;
    }>;
    stockPickingScorecard: {
      benchmarkName: string;
      evaluatedCount: number;
      hitRatePct: number | null;
      avgAlphaPaPct: number | null;
      weightedAlphaPaPct: number | null;
      totalActiveEuroDiff: number | null;
      topOutperformers: Array<{ name: string; alphaPaPct: number; activeEuroDiff: number | null; isOpen: boolean }>;
      topUnderperformers: Array<{ name: string; alphaPaPct: number; activeEuroDiff: number | null; isOpen: boolean }>;
    };
    etfCostsAndHygiene: {
      weightedEtfTerPct: number;
      weightedTotalPortfolioTerPct: number;
      annualHiddenCostEur: number | null;
      compoundedDrag15YrEur: number | null;
      redundantIndexGroups: Array<{
        indexGroup: string;
        etfCount: number;
        totalValue: number | null;
        minTerPct: number;
        maxTerPct: number;
      }>;
      weightedCashApyPct: number;
      totalIdleCashEur: number | null;
    };
  };
  taxCockpit?: {
    taxYear: number;
    basiszinsPct: number;
    ytdTaxableIncomeEstimate: number | null;
    ytdDividendsTaxable: number | null;
    ytdInterestGross: number | null;
    ytdRealizedStockNet: number | null;
    ytdRealizedOtherNet: number | null;
    ytdTaxesPaid: number | null;
    totalHarvestableStockLoss: number | null;
    totalHarvestableOtherLoss: number | null;
    estimatedVorabpauschaleTaxTotal: number | null;
    lossCandidates: Array<{
      name: string;
      pot: string;
      unrealizedLoss: number | null;
      unrealizedLossPct: number;
    }>;
    cryptoHoldings: Array<{
      name: string;
      totalValue: number | null;
      taxFreeSharePct: number;
      taxFreeValue: number | null;
      taxableValue: number | null;
      nextUnlockDate: string | null;
    }>;
  };
  dividends?: {
    trailing12MonthsNet: number | null;
    ytdNet: number | null;
    totalNet: number | null;
    totalTaxes: number | null;
    totalInterest: number | null;
    yearly: Array<{ year: number; net: number | null; interest: number | null }>;
    topPayers: Array<{
      name: string;
      netTotal: number | null;
      count: number;
      yieldOnCostPct: number | null;
    }>;
  };
  portfolioResearch?: {
    summary: {
      weightedPortfolioScore: number;
      fundamentalsCoveredCount: number;
      totalHoldingsCount: number;
      weightedAnalystUpsidePct: number | null;
      impliedUpsideEur: number | null;
      weightedStockPe: number | null;
      weightedStockRoicPct: number | null;
      weightedStockRevGrowthPct: number | null;
      earningsSoonCount: number;
      earningsSoonWeightPct: number;
      sellCandidatesCount: number;
      trimCandidatesCount: number;
      taxLockedHoldsCount: number;
      addCandidatesCount: number;
      downtrendCount: number;
      overheatedCount: number;
      taxOptimization: {
        availableStockLossPotEur: number | null;
        availableOtherLossPotTaxableEur: number | null;
        totalPotentialTaxShieldEur: number | null;
        immediateYtdRefundPotentialEur: number | null;
        suggestedPairTrade: {
          winnerName: string;
          taxFreeTrimValueEur: number | null;
          taxSavedEur: number | null;
          potLabel: string;
          loserNames: string[];
        } | null;
      };
      cioInsights: Array<{ tone: string; title: string; detail: string }>;
    };
    holdings: Array<AiResearchItem & {
      portfolioWeightPct: number;
      holdingAction: string;
      holdingActionLabel: string;
      holdingActionReason: string;
      taxClass: string;
      unrealizedGainPct: number;
      estimatedTaxOnFullSaleEur: number | null;
      taxLossCreditEur: number | null;
      reinvestmentHurdlePct: number;
      taxFreeTrimValueEur: number | null;
      taxOptimizationTip: string | null;
    }>;
  };
  watchlists?: Array<{
    name: string;
    items: AiResearchItem[];
  }>;
}

export interface AiResearchItem {
  name: string;
  symbol: string;
  isin: string | null;
  isEtf: boolean;
  archetypeId: string;
  archetypeLabel: string;
  compositeScore: number;
  recommendation: string;
  recommendationLabel: string;
  hasFundamentals: boolean;
  pillars: Record<string, number | null>;
  fundamentals: {
    peTtm: number | null;
    pegRatio: number | null;
    evToEbitda: number | null;
    psRatio: number | null;
    pbRatio: number | null;
    fcfYieldPct: number | null;
    roicPct: number | null;
    roePct: number | null;
    grossMarginPct: number | null;
    operatingMarginPct: number | null;
    fcfMarginPct: number | null;
    ruleOf40: number | null;
    revenueGrowthYoYPct: number | null;
    epsGrowthYoYPct: number | null;
    debtToEquity: number | null;
    currentRatio: number | null;
    dividendYieldPct: number | null;
    terPct: number | null;
    beta: number | null;
    analystRating: string | null;
    targetUpsidePct: number | null;
    nextEarningsDate: string | null;
    daysToEarnings: number | null;
  } | null;
  technicals: {
    currentPrice: number;
    currency: string;
    distSma20Pct: number | null;
    distSma50Pct: number | null;
    distSma200Pct: number | null;
    goldenCross: boolean | null;
    trendRegime: string;
    rsi14: number | null;
    bbPercentB: number | null;
    macdHistogram: number | null;
    ret1MPct: number | null;
    ret3MPct: number | null;
    ret12MPct: number | null;
    momentum12Ex1Pct: number | null;
    relStrength12MPct: number | null;
    drawdownFrom52wHighPct: number | null;
    vol1YPct: number | null;
    sharpe1Y: number | null;
  };
  portfolioFit: {
    existingExposurePct: number;
    indirectSources: string[];
    weeklyCorrelation: number | null;
    recommendedWeightPct: number;
  };
  bullPoints: string[];
  bearPoints: string[];
  strategy: string;
}

function r(v: number | null | undefined, digits = 2): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function rNum(v: number, digits = 2): number {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/**
 * Pure, UI-agnostic collector that gathers the complete calculated state of all dashboards
 * into a single schema-versioned `PortfolioAiContext` object — ready for Markdown export,
 * JSON download, or direct injection into any LLM API.
 */
export function collectPortfolioAiContext(
  snapshot: PortfolioSnapshot,
  options: CollectAiContextOptions = {}
): PortfolioAiContext {
  const anon = Boolean(options.anonymizeAmounts);
  const amt = (v: number | null | undefined, digits = 2): number | null =>
    anon ? null : r(v, digits);

  const sections = new Set<AiContextSectionId>(
    options.sections && options.sections.length > 0 ? options.sections : ALL_AI_CONTEXT_SECTIONS
  );
  const fundamentalsMap = options.fundamentalsMap ?? {};
  const liveEtfCache = options.liveEtfCache ?? {};
  const overrides = options.lookThroughOverrides ?? {};

  const perfAll = snapshot.getPerformance('ALL');
  const totalPortfolioValue = Math.max(1, perfAll.totalValue);

  const ctx: PortfolioAiContext = {
    schemaVersion: '1.0',
    meta: {
      generatedAt: new Date().toISOString(),
      asOfDate: snapshot.asOfDate,
      baseCurrency: snapshot.baseCurrency,
      fileName: options.fileName ?? null,
      anonymized: anon,
      liveQuotesActive: Boolean(options.liveQuotesActive),
      openHoldingsCount: snapshot.holdings.length,
      closedHoldingsCount: snapshot.closedHoldings.length,
      watchlistsCount: snapshot.client.watchlists.length,
      fundamentalsCachedCount: Object.keys(fundamentalsMap).length,
      liveEtfCachedCount: Object.keys(liveEtfCache).length,
      includedSections: Array.from(sections),
    },
  };

  // Classify PP accounts so Robo-Advisors (Allvest/Quirion) & illiquid P2P (Mintos/Crowdestor) are separated from true liquid cash
  const linkedRefAccUuids = new Set(
    snapshot.client.portfolios.map((p) => p.referenceAccountUuid).filter(Boolean)
  );
  let liquidCashRaw = 0;
  let roboAdvisorRaw = 0;
  let p2pIlliquidRaw = 0;
  for (const a of snapshot.accounts) {
    const cat = classifyAccountCategory(a.account.name, linkedRefAccUuids.has(a.account.uuid));
    if (isLiquidCashCategory(cat)) liquidCashRaw += a.balanceInBase;
    else if (cat === 'ROBO_ADVISOR') roboAdvisorRaw += a.balanceInBase;
    else if (cat === 'P2P_ILLIQUID') p2pIlliquidRaw += a.balanceInBase;
  }

  // 1. Overview & Multi-Horizon Performance
  if (sections.has('overview')) {
    const ranges: TimeRangeKey[] = ['1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y', 'ALL'];
    ctx.overview = {
      totalValue: amt(perfAll.totalValue),
      securitiesValue: amt(perfAll.securitiesValue),
      cashValue: amt(perfAll.cashValue),
      cashSharePct: rNum((perfAll.cashValue / totalPortfolioValue) * 100, 1),
      liquidCashValue: amt(liquidCashRaw),
      liquidCashSharePct: rNum((liquidCashRaw / totalPortfolioValue) * 100, 1),
      roboAdvisorAccountsValue: amt(roboAdvisorRaw),
      p2pIlliquidAccountsValue: amt(p2pIlliquidRaw),
      investedCapital: amt(perfAll.investedCapital),
      openCostBasisTotal: amt(perfAll.openCostBasisTotal),
      unrealizedGain: amt(perfAll.unrealizedGain),
      realizedGain: amt(perfAll.realizedGain),
      totalGainAll: amt(perfAll.totalGain),
      dayChangeValue: amt(perfAll.dayChangeValue),
      dayChangePct: rNum(perfAll.dayChangePct, 2),
      dividendsTotalAll: amt(perfAll.dividendsTotal),
      interestTotalAll: amt(perfAll.interestTotal),
      taxesTotalAll: amt(perfAll.taxesTotal),
      feesTotalAll: amt(perfAll.feesTotal),
      performanceByRange: ranges.map((rg) => {
        const p = snapshot.getPerformance(rg);
        return {
          range: rg,
          rangeStart: p.rangeStart,
          rangeEnd: p.rangeEnd,
          ttwrorPct: rNum(p.ttwrorPct, 2),
          ttwrorAnnualizedPct: r(p.ttwrorAnnualizedPct, 2),
          xirrPct: r(p.irrPct, 2),
          totalGain: amt(p.totalGain),
          netFlows: amt(p.netFlowsInRange),
          maxDrawdownPct: rNum(p.maxDrawdownPct, 2),
        };
      }),
    };
  }

  // 2. Holdings & Cash Accounts
  if (sections.has('holdings')) {
    const closedSorted = [...snapshot.closedHoldings].sort(
      (a, b) => b.realizedGain - a.realizedGain
    );
    const totalClosedRealized = snapshot.closedHoldings.reduce((s, h) => s + h.realizedGain, 0);
    ctx.holdings = {
      open: snapshot.holdings.map((h) => ({
        name: h.security.name,
        isin: h.security.isin ?? null,
        ticker: h.security.tickerSymbol ?? null,
        currency: h.security.currencyCode,
        shares: amt(h.shares, 4),
        currentPriceInBase: rNum(h.currentPriceInBase, 2),
        marketValue: amt(h.marketValue),
        weightOfSecuritiesPct: rNum(h.weightPct, 2),
        weightOfPortfolioPct: rNum((h.marketValue / totalPortfolioValue) * 100, 2),
        costBasisFifo: amt(h.costBasis),
        avgBuyPriceFifo: rNum(h.avgBuyPrice, 2),
        unrealizedGain: amt(h.unrealizedGain),
        unrealizedGainPct: rNum(h.unrealizedGainPct, 2),
        realizedGain: amt(h.realizedGain),
        xirrInclDivPct: r(h.xirrPct, 2),
        xirrExclDivPct: r(h.xirrExDivPct, 2),
        dividendsNet: amt(h.dividendsReceived),
        feesPaid: amt(h.feesPaid),
        taxesPaid: amt(h.taxesPaid),
        dayChangePct: r(h.dayChangePct, 2),
      })),
      cashAccounts: snapshot.accounts
        .filter((a) => Math.abs(a.balanceInBase) > 0.01)
        .map((a) => {
          const category = classifyAccountCategory(
            a.account.name,
            linkedRefAccUuids.has(a.account.uuid)
          );
          return {
            name: a.account.name,
            currency: a.account.currencyCode,
            category,
            categoryLabel: ACCOUNT_CATEGORY_LABELS[category],
            balanceInBase: amt(a.balanceInBase),
          };
        }),
      closedSummary: {
        count: snapshot.closedHoldings.length,
        totalRealizedGain: amt(totalClosedRealized),
        topRealizedWinners: closedSorted
          .filter((h) => h.realizedGain > 0)
          .slice(0, 6)
          .map((h) => ({
            name: h.security.name,
            realizedGain: amt(h.realizedGain),
            xirrPct: r(h.xirrPct, 2),
          })),
        topRealizedLosers: closedSorted
          .filter((h) => h.realizedGain < 0)
          .slice(-6)
          .reverse()
          .map((h) => ({
            name: h.security.name,
            realizedGain: amt(h.realizedGain),
            xirrPct: r(h.xirrPct, 2),
          })),
      },
    };
  }

  // 3. Benchmark Comparison
  if (sections.has('benchmarks')) {
    const validIds = new Set(snapshot.benchmarkCandidates.map((c) => c.id));
    const chosen =
      options.selectedBenchmarkIds && options.selectedBenchmarkIds.length > 0
        ? options.selectedBenchmarkIds.filter((id) => validIds.has(id))
        : [];
    const ids = chosen.length > 0 ? chosen : pickDefaultBenchmarkIds(snapshot.benchmarkCandidates);
    const cmp = snapshot.compareBenchmarks('ALL', ids);
    ctx.benchmarks = {
      range: 'ALL',
      rangeStart: cmp.rangeStart,
      rangeEnd: cmp.rangeEnd,
      portfolio: {
        ttwrorPct: rNum(cmp.portfolio.ttwrorPct, 2),
        ttwrorAnnualizedPct: r(cmp.portfolio.ttwrorAnnualizedPct, 2),
        xirrPct: r(cmp.portfolio.xirrPct, 2),
        maxDrawdownPct: rNum(cmp.portfolio.maxDrawdownPct, 2),
        volatilityPct: r(cmp.portfolio.volatilityPct, 2),
      },
      comparisons: cmp.benchmarks.map((b) => ({
        name: b.name,
        ttwrorPct: rNum(b.ttwrorPct, 2),
        ttwrorAnnualizedPct: r(b.ttwrorAnnualizedPct, 2),
        xirrPct: r(b.xirrPct, 2),
        alphaTtwrorPct: r(b.alphaTtwrorPct, 2),
        alphaXirrPct: r(b.alphaXirrPct, 2),
        whatIfDiffValue: amt(b.hypotheticalDiffValue),
        maxDrawdownPct: rNum(b.maxDrawdownPct, 2),
        volatilityPct: r(b.volatilityPct, 2),
        beta: r(b.beta, 2),
        correlation: r(b.correlation, 2),
        upCapturePct: r(b.upCapturePct, 1),
        downCapturePct: r(b.downCapturePct, 1),
      })),
    };
  }

  const needsDeep = sections.has('riskAndAnalytics');
  const needsAudit =
    sections.has('riskAndAnalytics') ||
    sections.has('sleevesAndHygiene') ||
    sections.has('taxCockpit');
  const deep = needsDeep ? snapshot.getDeepAnalytics() : null;
  const audit = needsAudit ? snapshot.getProAudit() : null;

  // 4. Risk, VaR, Cash Drag & Attribution
  if (sections.has('riskAndAnalytics') && deep && audit) {
    const rk = deep.risk;
    const ct = deep.cashAndTax;
    const attr = deep.attribution;
    const rv = audit.riskAndVar;

    ctx.riskAndAnalytics = {
      risk: {
        cagrPct: r(rk.cagrPct, 2),
        volatilityPct: r(rk.volatilityPct, 2),
        semivolatilityPct: r(rk.semivolatilityPct, 2),
        sharpeRatio0: r(rk.sharpeRatio0, 2),
        sharpeRatio2: r(rk.sharpeRatio2, 2),
        sortinoRatio: r(rk.sortinoRatio, 2),
        calmarRatio: r(rk.calmarRatio, 2),
        maxDrawdownPct: rNum(rk.maxDrawdownPct, 2),
        maxDrawdownDurationDays: rk.maxDrawdownDurationDays,
        currentDrawdownPct: rNum(rk.currentDrawdownPct, 2),
        daysSincePeak: rk.daysSincePeak,
        positiveMonthsPct: rNum(rk.positiveMonthsPct, 1),
        bestMonth: rk.bestMonth ? { ym: rk.bestMonth.ym, pct: rNum(rk.bestMonth.pct, 2) } : null,
        worstMonth: rk.worstMonth ? { ym: rk.worstMonth.ym, pct: rNum(rk.worstMonth.pct, 2) } : null,
        rolling: rk.rolling.map((w) => ({
          windowYears: w.windowYears,
          minPct: rNum(w.minPct, 2),
          medianPct: rNum(w.medianPct, 2),
          maxPct: rNum(w.maxPct, 2),
          positiveSharePct: rNum(w.positiveSharePct, 1),
        })),
      },
      varAndRiskParity: {
        dailyVar95Pct: r(rv.dailyVar95Pct, 2),
        dailyVar95Eur: amt(rv.dailyVar95Eur, 0),
        dailyVar99Eur: amt(rv.dailyVar99Eur, 0),
        monthlyVar95Pct: r(rv.monthlyVar95Pct, 2),
        monthlyVar95Eur: amt(rv.monthlyVar95Eur, 0),
        monthlyCvar95Pct: r(rv.monthlyCvar95Pct, 2),
        monthlyCvar95Eur: amt(rv.monthlyCvar95Eur, 0),
        top5RiskSharePct: rNum(rv.top5RiskSharePct, 1),
        topRiskDrivers: rv.positionRisks.slice(0, 10).map((p) => ({
          name: p.name,
          capitalWeightPct: rNum(p.capitalWeightPct, 2),
          riskSharePct: rNum(p.riskSharePct, 2),
          riskToWeightRatio: rNum(p.riskToWeightRatio, 2),
        })),
      },
      cashDragAndRealReturn: {
        currentCashPct: rNum(ct.currentCashPct, 1),
        avgCashPct: rNum(ct.avgCashPct, 1),
        securitiesOnlyTtwrorPaPct: r(ct.securitiesOnlyTtwrorPaPct, 2),
        totalPortfolioTtwrorPaPct: r(ct.totalTtwrorPaPct, 2),
        cashDragPaPct: r(ct.cashDragPaPct, 2),
        drawdownCushionPct: rNum(ct.drawdownCushionPct, 2),
        avgMonthlySavingsLast12M: amt(ct.avgMonthlySavingsLast12M, 0),
        crossoverYearsCount: ct.crossoverYearsCount,
        cumulativeInflationPct: rNum(ct.cumulativeInflationPct, 1),
        realTtwrorPct: rNum(ct.realTtwrorPct, 2),
        realCagrPct: r(ct.realCagrPct, 2),
      },
      attribution: {
        effectivePositionsHhi: rNum(attr.effectivePositions, 1),
        top5WeightPct: rNum(attr.top5WeightPct, 1),
        top10WeightPct: rNum(attr.top10WeightPct, 1),
        top5GainSharePct: rNum(attr.top5GainSharePct, 1),
        smallTailCountBelow1Pct: attr.smallTailCount,
        smallTailWeightPct: rNum(attr.smallTailWeightPct, 1),
        avgPairwiseCorrelationTop10: r(attr.correlation.avgPairwiseCorrelation, 2),
        topWinners: attr.contributions
          .filter((c) => c.totalContribution > 0)
          .slice(0, 8)
          .map((c) => ({
            name: c.name,
            totalContribution: amt(c.totalContribution),
            xirrPct: r(c.xirrPct, 2),
            isOpen: c.isOpen,
          })),
        topLosers: [...attr.contributions]
          .filter((c) => c.totalContribution < 0)
          .sort((a, b) => a.totalContribution - b.totalContribution)
          .slice(0, 6)
          .map((c) => ({
            name: c.name,
            totalContribution: amt(c.totalContribution),
            xirrPct: r(c.xirrPct, 2),
            isOpen: c.isOpen,
          })),
        closedPostMortemNetDiff: amt(attr.closedPostMortemNetDiff),
      },
    };
  }

  // 5. ETF & Stock Look-Through
  if (sections.has('lookThrough')) {
    const lt = computeLookThroughReport(snapshot.holdings, snapshot.accounts, overrides, liveEtfCache);
    ctx.lookThrough = {
      coveragePct: rNum(lt.coveragePct, 1),
      assetClasses: lt.assetClasses.map((s) => ({
        name: s.name,
        pct: rNum(s.pct, 1),
        value: amt(s.value, 0),
      })),
      regions: lt.regions.map((s) => ({
        name: s.name,
        pct: rNum(s.pct, 1),
        value: amt(s.value, 0),
      })),
      currencies: lt.currencies.map((s) => ({
        name: s.name,
        pct: rNum(s.pct, 1),
        value: amt(s.value, 0),
      })),
      sectors: lt.sectors.map((s) => ({
        name: s.name,
        pct: rNum(s.pct, 1),
        value: amt(s.value, 0),
      })),
      topSingleStockOverlaps: lt.overlaps.slice(0, 15).map((o) => ({
        company: o.company,
        directPct: rNum(o.directPct, 2),
        indirectPct: rNum(o.indirectPct, 2),
        totalPct: rNum(o.totalPct, 2),
        totalValue: amt(o.totalValue, 0),
        sources: o.sources,
      })),
    };
  }

  // 6. Sleeves, Stock-Picking Scorecard & TER Hygiene
  if (sections.has('sleevesAndHygiene') && audit) {
    const sl = audit.sleeves;
    const ch = audit.costAndHygiene;
    const byEuro = [...sl.evaluatedStockPicks].sort((a, b) => b.activeEuroDiff - a.activeEuroDiff);
    ctx.sleevesAndHygiene = {
      sleeves: sl.sleeves.map((s) => ({
        label: s.label,
        shareOfSecuritiesPct: rNum(s.shareOfSecuritiesPct, 1),
        currentValue: amt(s.currentValue, 0),
        openCount: s.openCount,
        closedCount: s.closedCount,
        xirrPct: r(s.xirrPct, 2),
        ttwrorPaPct: r(s.ttwrorPaPct, 2),
        totalProfit: amt(s.totalProfit, 0),
        maxDrawdownPct: rNum(s.maxDrawdownPct, 1),
        volatilityPct: r(s.volatilityPct, 1),
      })),
      stockPickingScorecard: {
        benchmarkName: sl.benchmarkName,
        evaluatedCount: sl.evaluatedStockPicks.length,
        hitRatePct: r(sl.stockPickingHitRatePct, 1),
        avgAlphaPaPct: r(sl.stockPickingAvgAlphaPaPct, 2),
        weightedAlphaPaPct: r(sl.stockPickingWeightedAlphaPaPct, 2),
        totalActiveEuroDiff: amt(sl.stockPickingTotalActiveEuroDiff, 0),
        topOutperformers: byEuro.slice(0, 6).map((p) => ({
          name: p.name,
          alphaPaPct: rNum(p.alphaPaPct, 2),
          activeEuroDiff: amt(p.activeEuroDiff, 0),
          isOpen: p.isOpen,
        })),
        topUnderperformers: byEuro
          .slice(-6)
          .reverse()
          .map((p) => ({
            name: p.name,
            alphaPaPct: rNum(p.alphaPaPct, 2),
            activeEuroDiff: amt(p.activeEuroDiff, 0),
            isOpen: p.isOpen,
          })),
      },
      etfCostsAndHygiene: {
        weightedEtfTerPct: rNum(ch.weightedEtfTerPct, 2),
        weightedTotalPortfolioTerPct: rNum(ch.weightedTotalPortfolioTerPct, 2),
        annualHiddenCostEur: amt(ch.annualHiddenCostEur, 0),
        compoundedDrag15YrEur: amt(ch.compoundedDrag15YrEur, 0),
        redundantIndexGroups: ch.redundantIndexGroups.map((g) => ({
          indexGroup: g.indexGroup,
          etfCount: g.etfs.length,
          totalValue: amt(g.totalValue, 0),
          minTerPct: rNum(g.minTerPct, 2),
          maxTerPct: rNum(g.maxTerPct, 2),
        })),
        weightedCashApyPct: rNum(ch.weightedCashApyPct, 2),
        totalIdleCashEur: amt(ch.totalIdleCashEur, 0),
      },
    };
  }

  // 7. German Tax Cockpit
  if (sections.has('taxCockpit') && audit) {
    const t = audit.tax;
    ctx.taxCockpit = {
      taxYear: t.taxYear,
      basiszinsPct: rNum(t.basiszinsPct, 2),
      ytdTaxableIncomeEstimate: amt(t.ytdTaxableIncomeEstimate),
      ytdDividendsTaxable: amt(t.ytdDividendsTaxable),
      ytdInterestGross: amt(t.ytdInterestGross),
      ytdRealizedStockNet: amt(t.ytdRealizedStockNet),
      ytdRealizedOtherNet: amt(t.ytdRealizedOtherNet),
      ytdTaxesPaid: amt(t.ytdTaxesPaid),
      totalHarvestableStockLoss: amt(t.totalHarvestableStockLoss),
      totalHarvestableOtherLoss: amt(t.totalHarvestableOtherLoss),
      estimatedVorabpauschaleTaxTotal: amt(t.estimatedVorabpauschaleTaxTotal, 0),
      lossCandidates: t.lossCandidates.map((c) => ({
        name: c.name,
        pot: c.pot,
        unrealizedLoss: amt(c.unrealizedLoss),
        unrealizedLossPct: rNum(c.unrealizedLossPct, 1),
      })),
      cryptoHoldings: t.cryptoHoldings.map((c) => ({
        name: c.name,
        totalValue: amt(c.totalValue),
        taxFreeSharePct: rNum(c.totalValue > 0 ? (c.taxFreeValue / c.totalValue) * 100 : 100, 1),
        taxFreeValue: amt(c.taxFreeValue),
        taxableValue: amt(c.taxableValue),
        nextUnlockDate: c.nextUnlockDate,
      })),
    };
  }

  // 8. Dividends & Interest
  if (sections.has('dividends')) {
    const d = snapshot.dividends;
    ctx.dividends = {
      trailing12MonthsNet: amt(d.trailing12MonthsNet),
      ytdNet: amt(d.ytdNet),
      totalNet: amt(d.totalNet),
      totalTaxes: amt(d.totalTaxes),
      totalInterest: amt(d.totalInterest),
      yearly: d.yearly.slice(-6).map((y) => ({
        year: y.year,
        net: amt(y.net),
        interest: amt(y.interest),
      })),
      topPayers: d.bySecurity.slice(0, 12).map((item) => ({
        name: item.name,
        netTotal: amt(item.net),
        count: item.count,
        yieldOnCostPct: r(item.yieldOnCostPct, 2),
      })),
    };
  }

  const mapEvalToResearchItem = (
    ev: ReturnType<typeof evaluateWatchlist>[number]
  ): AiResearchItem => {
    const f = ev.fundamentals;
    const t = ev.technicals;
    const pillars: Record<string, number | null> = {};
    for (const p of ev.pillars) pillars[p.id] = p.score;
    return {
      name: ev.security.name,
      symbol: f?.symbol || ev.security.tickerSymbol || ev.security.isin || ev.security.name,
      isin: ev.security.isin ?? null,
      isEtf: ev.isEtf,
      archetypeId: ev.archetype.id,
      archetypeLabel: ev.archetype.shortLabel,
      compositeScore: ev.compositeScore,
      recommendation: ev.recommendation,
      recommendationLabel: ev.recommendationLabel,
      hasFundamentals: ev.hasFundamentals,
      pillars,
      fundamentals: f
        ? {
            peTtm: r(f.peTtm, 1),
            pegRatio: r(f.pegRatio, 2),
            evToEbitda: r(f.evToEbitda, 1),
            psRatio: r(f.psRatio, 1),
            pbRatio: r(f.pbRatio, 1),
            fcfYieldPct: r(f.fcfYieldPct, 1),
            roicPct: r(f.roicPct, 1),
            roePct: r(f.roePct, 1),
            grossMarginPct: r(f.grossMarginPct, 1),
            operatingMarginPct: r(f.operatingMarginPct, 1),
            fcfMarginPct: r(f.fcfMarginPct, 1),
            ruleOf40: r(ev.ruleOf40, 0),
            revenueGrowthYoYPct: r(f.revenueGrowthYoYPct, 1),
            epsGrowthYoYPct: r(f.epsGrowthYoYPct, 1),
            debtToEquity: r(f.debtToEquity, 2),
            currentRatio: r(f.currentRatio, 2),
            dividendYieldPct: r(f.dividendYieldPct, 2),
            terPct: r(f.terPct, 2),
            beta: r(f.beta, 2),
            analystRating: f.analystRating,
            targetUpsidePct: r(f.targetUpsidePct, 1),
            nextEarningsDate: f.nextEarningsDate,
            daysToEarnings: ev.daysToEarnings,
          }
        : null,
      technicals: {
        currentPrice: rNum(t.currentPrice, 2),
        currency: ev.security.currencyCode,
        distSma20Pct: r(t.distSma20Pct, 1),
        distSma50Pct: r(t.distSma50Pct, 1),
        distSma200Pct: r(t.distSma200Pct, 1),
        goldenCross: t.goldenCross,
        trendRegime: t.trendRegime,
        rsi14: r(t.rsi14, 0),
        bbPercentB: t.bbPercentB != null ? rNum(t.bbPercentB * 100, 0) : null,
        macdHistogram: r(t.macdHistogram, 2),
        ret1MPct: r(t.ret1MPct, 1),
        ret3MPct: r(t.ret3MPct, 1),
        ret12MPct: r(t.ret12MPct, 1),
        momentum12Ex1Pct: r(t.momentum12Ex1Pct, 1),
        relStrength12MPct: r(t.relStrength12MPct, 1),
        drawdownFrom52wHighPct: r(t.drawdownFrom52wHighPct, 1),
        vol1YPct: r(t.vol1YPct, 0),
        sharpe1Y: r(t.sharpe1Y, 2),
      },
      portfolioFit: {
        existingExposurePct: rNum(ev.portfolioFit.totalExistingExposurePct, 2),
        indirectSources: ev.portfolioFit.indirectSources,
        weeklyCorrelation: r(ev.portfolioFit.portfolioCorrelation, 2),
        recommendedWeightPct: rNum(ev.portfolioFit.recommendedWeightPct, 1),
      },
      bullPoints: ev.bullPoints,
      bearPoints: ev.bearPoints,
      strategy: ev.entryStrategy,
    };
  };

  // 9. Portfolio Holdings Research (6-Pillar + German Tax-Aware CIO Review)
  if (sections.has('portfolioResearch')) {
    const pf = evaluatePortfolioHoldings(snapshot, fundamentalsMap, liveEtfCache);
    const s = pf.summary;
    const to = s.taxOptimization;
    ctx.portfolioResearch = {
      summary: {
        weightedPortfolioScore: s.weightedPortfolioScore,
        fundamentalsCoveredCount: s.fundamentalsCoveredCount,
        totalHoldingsCount: s.totalHoldingsCount,
        weightedAnalystUpsidePct: r(s.weightedAnalystUpsidePct, 1),
        impliedUpsideEur: amt(s.impliedUpsideEur, 0),
        weightedStockPe: r(s.weightedStockPe, 1),
        weightedStockRoicPct: r(s.weightedStockRoicPct, 1),
        weightedStockRevGrowthPct: r(s.weightedStockRevGrowthPct, 1),
        earningsSoonCount: s.earningsSoon.length,
        earningsSoonWeightPct: rNum(s.earningsSoonWeightPct, 1),
        sellCandidatesCount: s.sellCandidates.length,
        trimCandidatesCount: s.trimCandidates.length,
        taxLockedHoldsCount: s.taxLockedHolds.length,
        addCandidatesCount: s.addCandidates.length,
        downtrendCount: s.downtrendCount,
        overheatedCount: s.overheatedCount,
        taxOptimization: {
          availableStockLossPotEur: amt(to.existingStockLossPotEur + to.harvestableStockLossEur, 0),
          availableOtherLossPotTaxableEur: amt(
            to.existingOtherLossPotEur + to.harvestableOtherLossTaxableEur,
            0
          ),
          totalPotentialTaxShieldEur: amt(to.totalPotentialTaxShieldEur, 0),
          immediateYtdRefundPotentialEur: amt(to.immediateYtdRefundPotentialEur, 0),
          suggestedPairTrade: to.suggestedPairTrade
            ? {
                winnerName: to.suggestedPairTrade.winnerName,
                taxFreeTrimValueEur: amt(to.suggestedPairTrade.taxFreeTrimValueEur, 0),
                taxSavedEur: amt(to.suggestedPairTrade.taxSavedEur, 0),
                potLabel: to.suggestedPairTrade.potLabel,
                loserNames: to.suggestedPairTrade.loserNames,
              }
            : null,
        },
        cioInsights: s.cioInsights,
      },
      holdings: pf.evaluations.map((ev) => ({
        ...mapEvalToResearchItem(ev),
        portfolioWeightPct: rNum(ev.portfolioWeightPct, 2),
        holdingAction: ev.holdingAction,
        holdingActionLabel: ev.holdingActionLabel,
        holdingActionReason: ev.holdingActionReason,
        taxClass: ev.taxImpact.taxClassLabel,
        unrealizedGainPct: rNum(ev.taxImpact.unrealizedGainPct, 1),
        estimatedTaxOnFullSaleEur: amt(ev.taxImpact.estimatedTaxOnFullSaleEur, 0),
        taxLossCreditEur: amt(ev.taxImpact.taxLossCreditEur, 0),
        reinvestmentHurdlePct: rNum(ev.taxImpact.reinvestmentHurdlePct, 1),
        taxFreeTrimValueEur: amt(ev.taxImpact.taxFreeTrimValueEur, 0),
        taxOptimizationTip: ev.taxImpact.taxOptimizationTip,
      })),
    };
  }

  // 10. Watchlists Research
  if (sections.has('watchlists') && snapshot.client.watchlists.length > 0) {
    ctx.watchlists = snapshot.client.watchlists.map((wl) => ({
      name: wl.name,
      items: evaluateWatchlist(snapshot, wl.securityUuids, fundamentalsMap, liveEtfCache).map(
        mapEvalToResearchItem
      ),
    }));
  }

  return ctx;
}
