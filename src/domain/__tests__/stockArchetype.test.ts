import { describe, expect, it } from 'vitest';
import type { SecurityFundamentals } from '../fundamentalsMapper';
import {
  classifyStockArchetype,
  computeFinancialPbToJustifiedRatio,
  isMetricApplicable,
} from '../stockArchetype';
import {
  scoreCurrentRatio,
  scoreDebtToEquity,
  scoreEvEbitda,
  scoreFcfYield,
  scoreGrossMargin,
  scorePb,
  scorePe,
  scorePeg,
  scorePs,
  scoreRoe,
  scoreRoic,
  scoreRuleOf40,
} from '../metricColor';
import { evaluateWatchlist } from '../watchlistAdvisor';
import { buildPortfolioSnapshot } from '../engine';
import type { PortfolioClient, Security } from '../types';

function makePriceSeries(startPrice: number, endPrice: number, days = 260) {
  const prices = [];
  const startEpoch = 20000;
  for (let i = 0; i < days; i++) {
    const t = i / (days - 1);
    const close = startPrice + (endPrice - startPrice) * t;
    const d = new Date((startEpoch + i) * 86_400_000).toISOString().slice(0, 10);
    prices.push({ date: d, epochDay: startEpoch + i, close });
  }
  return prices;
}

function makeTestSnapshot(securities: Security[]) {
  const client: PortfolioClient = {
    version: 1,
    baseCurrency: 'EUR',
    securities,
    accounts: [{ uuid: 'acc-1', name: 'Cash', currencyCode: 'EUR', isRetired: false }],
    portfolios: [{ uuid: 'pf-1', name: 'Depot', referenceAccountUuid: 'acc-1', isRetired: false }],
    transactions: [
      {
        uuid: 'tx-1',
        type: 'DEPOSIT',
        date: '2024-10-01',
        timestamp: Date.parse('2024-10-01T00:00:00Z'),
        amount: 10000,
        currencyCode: 'EUR',
        accountUuid: 'acc-1',
        shares: 0,
        units: [],
      },
    ],
    watchlists: [{ name: 'Test', securityUuids: securities.map((s) => s.uuid) }],
    taxonomies: [],
    dashboards: [],
    properties: {},
  };
  return buildPortfolioSnapshot(client);
}

function baseFund(overrides: Partial<SecurityFundamentals>): SecurityFundamentals {
  return {
    key: 'TEST',
    symbol: 'TEST',
    exchange: 'XETR',
    description: 'Test Corp',
    currency: 'EUR',
    sector: 'Technology Services',
    industry: 'Packaged Software',
    isEtf: false,
    closeInListingCcy: 100,
    marketCap: 50e9,
    peTtm: 22,
    pegRatio: 1.3,
    pbRatio: 4,
    psRatio: 5,
    evToEbitda: 15,
    fcfYieldPct: 4,
    dividendYieldPct: 1,
    roePct: 20,
    roicPct: 18,
    grossMarginPct: 65,
    operatingMarginPct: 25,
    netMarginPct: 20,
    freeCashFlow: 2e9,
    fcfMarginPct: 22,
    debtToEquity: 0.4,
    currentRatio: 1.8,
    revenueGrowthYoYPct: 14,
    epsGrowthYoYPct: 16,
    beta: 1.0,
    tvTechnicalRating: 0.3,
    analystRating: 'Buy',
    targetPrice1Y: 120,
    targetUpsidePct: 20,
    nextEarningsDate: null,
    terPct: null,
    fetchedAt: Date.now(),
    ...overrides,
  };
}

describe('Valuation Archetype Engine & Invariants', () => {
  it('classifies healthy European insurer/bank as FINANCIAL and never penalizes D/E or Rule of 40', () => {
    const sec: Security = {
      uuid: 'sec-alv',
      name: 'Allianz SE',
      isin: 'DE0008404005',
      tickerSymbol: 'ALV.DE',
      currencyCode: 'EUR',
      isRetired: false,
      prices: makePriceSeries(260, 310),
      latest: { date: '2025-06-18', epochDay: 20259, close: 310 },
    };
    const fund = baseFund({
      key: 'DE0008404005',
      symbol: 'ALV',
      sector: 'Finance',
      industry: 'Multi-Line Insurance',
      peTtm: 11.8,
      pbRatio: 1.65,
      roePct: 16.5,
      netMarginPct: 14.0,
      dividendYieldPct: 4.6,
      revenueGrowthYoYPct: 5.2,
      epsGrowthYoYPct: 9.5,
      // Structurally meaningless for insurers — would previously crush Quality!
      debtToEquity: 3.4,
      currentRatio: 0.5,
      evToEbitda: null,
      roicPct: 2.1,
      fcfMarginPct: 3.0,
      grossMarginPct: 18.0,
    });

    const snapshot = makeTestSnapshot([sec]);
    const [ev] = evaluateWatchlist(snapshot, [sec.uuid], { DE0008404005: fund });

    expect(ev.archetype.id).toBe('FINANCIAL');
    expect(ev.ruleOf40).toBeNull();
    expect(ev.financialPbToJustified).not.toBeNull();
    // ROE 16.5% -> justified P/B = (16.5 - 3) / 7 = 1.93x; actual P/B 1.65x is undervalued!
    expect(ev.financialPbToJustified!.pbToJustified).toBeLessThan(0.95);

    const valPillar = ev.pillars.find((p) => p.id === 'valuation')!;
    const qualPillar = ev.pillars.find((p) => p.id === 'quality')!;
    expect(valPillar.score).toBeGreaterThanOrEqual(75);
    expect(qualPillar.score).toBeGreaterThanOrEqual(78);

    // Must NEVER emit industrial leverage or low-growth turnaround bear points for a healthy insurer
    expect(ev.bearPoints.some((b) => b.includes('Verschuldung'))).toBe(false);
    expect(ev.bearPoints.some((b) => b.includes('Turnaround'))).toBe(false);
    expect(ev.bullPoints.some((b) => b.includes('Eigenkapitalrendite'))).toBe(true);
    expect(ev.bullPoints.some((b) => b.includes('KBV'))).toBe(true);

    // Metric color consistency: N/A metrics MUST return null (neutral)
    expect(scoreDebtToEquity(3.4, 'FINANCIAL')).toBeNull();
    expect(scoreCurrentRatio(0.5, 'FINANCIAL')).toBeNull();
    expect(scoreEvEbitda(12, 'FINANCIAL')).toBeNull();
    expect(scoreRoic(2.1, 'FINANCIAL')).toBeNull();
    expect(scoreRuleOf40(10, 'FINANCIAL')).toBeNull();
    expect(scorePb(1.65, 'FINANCIAL', 16.5)).toBeGreaterThan(0.75);
    expect(scoreRoe(16.5, 'FINANCIAL')).toBeGreaterThan(0.8);
  });

  it('classifies high-growth SaaS/deep-tech as HIGH_GROWTH_TECH and rewards Rule of 40 without TTM P/E penalty', () => {
    const sec: Security = {
      uuid: 'sec-snow',
      name: 'SNOWFLAKE INC.',
      isin: 'US8334451098',
      tickerSymbol: 'SNOW',
      currencyCode: 'USD',
      isRetired: false,
      prices: makePriceSeries(140, 185),
      latest: { date: '2025-06-18', epochDay: 20259, close: 185 },
    };
    const fund = baseFund({
      key: 'US8334451098',
      symbol: 'SNOW',
      sector: 'Technology Services',
      industry: 'Packaged Software',
      peTtm: null,
      pegRatio: null,
      evToEbitda: null,
      psRatio: 11.0,
      pbRatio: 14.0,
      grossMarginPct: 74.0,
      operatingMarginPct: -12.0,
      netMarginPct: -9.0,
      fcfMarginPct: 24.0,
      fcfYieldPct: 2.1,
      revenueGrowthYoYPct: 29.0, // Rule of 40 = 53!
      epsGrowthYoYPct: null,
      debtToEquity: 0.35,
      currentRatio: 2.1,
      dividendYieldPct: 0,
    });

    const snapshot = makeTestSnapshot([sec]);
    const [ev] = evaluateWatchlist(snapshot, [sec.uuid], { US8334451098: fund });

    expect(ev.archetype.id).toBe('HIGH_GROWTH_TECH');
    expect(ev.ruleOf40).toBe(53);

    const qualPillar = ev.pillars.find((p) => p.id === 'quality')!;
    const growthPillar = ev.pillars.find((p) => p.id === 'growth')!;
    expect(qualPillar.score).toBeGreaterThanOrEqual(75);
    expect(growthPillar.score).toBeGreaterThanOrEqual(78);
    expect(ev.bullPoints.some((b) => b.includes('Rule of 40'))).toBe(true);

    // TTM P/E null or negative and P/B are neutral for HIGH_GROWTH_TECH
    expect(scorePe(-25, false, 'HIGH_GROWTH_TECH')).toBeNull();
    expect(scorePb(14, 'HIGH_GROWTH_TECH')).toBeNull();
    expect(scoreRuleOf40(53, 'HIGH_GROWTH_TECH')).toBeGreaterThan(0.75);
  });

  it('catches the cyclical peak-earnings trap (ultra-low TTM P/E + surging EPS)', () => {
    const sec: Security = {
      uuid: 'sec-maersk',
      name: 'AP MOLLER-MAERSK A/S-A',
      isin: 'DK0010244425',
      tickerSymbol: 'DP4A.TG',
      currencyCode: 'EUR',
      isRetired: false,
      prices: makePriceSeries(2800, 2400),
      latest: { date: '2025-06-18', epochDay: 20259, close: 2400 },
    };
    const fund = baseFund({
      key: 'DK0010244425',
      symbol: 'DP4A',
      sector: 'Transportation',
      industry: 'Marine Shipping',
      peTtm: 4.2,
      pegRatio: 0.05,
      evToEbitda: 3.8,
      pbRatio: 0.9,
      fcfYieldPct: 12.0,
      roicPct: 14.0,
      operatingMarginPct: 18.0,
      grossMarginPct: 28.0,
      fcfMarginPct: 14.0,
      revenueGrowthYoYPct: 32.0,
      epsGrowthYoYPct: 185.0, // Classic freight-rate cycle peak!
      debtToEquity: 0.3,
      currentRatio: 2.0,
    });

    const snapshot = makeTestSnapshot([sec]);
    const [ev] = evaluateWatchlist(snapshot, [sec.uuid], { DK0010244425: fund });

    expect(ev.archetype.id).toBe('CYCLICAL');
    expect(ev.ruleOf40).toBeNull();
    // Ultra-low P/E at cycle peak must NOT score bright green (1.0) — dampened to 0.5 amber
    expect(scorePe(4.2, false, 'CYCLICAL')).toBe(0.5);
    expect(scorePeg(0.05, 'CYCLICAL')).toBeNull();
    // Must explicitly warn about peak-cycle trap in bearPoints & valuation summary
    expect(ev.bearPoints.some((b) => b.includes('Zyklus-Hoch-Risiko'))).toBe(true);
    const valPillar = ev.pillars.find((p) => p.id === 'valuation')!;
    expect(valPillar.score).toBeLessThan(80);
  });

  it('calibrates REIT_UTILITY leverage & excludes Current Ratio / Rule of 40', () => {
    const sec: Security = {
      uuid: 'sec-nee',
      name: 'NEXTERA ENERGY INC.',
      isin: 'US65339F1012',
      tickerSymbol: 'NEE',
      currencyCode: 'USD',
      isRetired: false,
      prices: makePriceSeries(70, 76),
      latest: { date: '2025-06-18', epochDay: 20259, close: 76 },
    };
    const fund = baseFund({
      key: 'US65339F1012',
      symbol: 'NEE',
      sector: 'Utilities',
      industry: 'Electric Utilities',
      peTtm: 19.5,
      evToEbitda: 12.2,
      pbRatio: 2.1,
      dividendYieldPct: 3.6,
      operatingMarginPct: 26.0,
      roePct: 12.5,
      roicPct: 6.8,
      debtToEquity: 1.75, // Normal regulated utility leverage!
      currentRatio: 0.65, // Normal for utilities
      revenueGrowthYoYPct: 5.5,
      epsGrowthYoYPct: 8.0,
    });

    const snapshot = makeTestSnapshot([sec]);
    const [ev] = evaluateWatchlist(snapshot, [sec.uuid], { US65339F1012: fund });

    expect(ev.archetype.id).toBe('REIT_UTILITY');
    expect(ev.ruleOf40).toBeNull();
    expect(scoreCurrentRatio(0.65, 'REIT_UTILITY')).toBeNull();
    expect(scoreDebtToEquity(1.75, 'REIT_UTILITY')).toBeGreaterThan(0.45);
    expect(ev.bearPoints.some((b) => b.includes('Verschuldung'))).toBe(false);
    const qualPillar = ev.pillars.find((p) => p.id === 'quality')!;
    expect(qualPillar.score).toBeGreaterThanOrEqual(72);
  });

  it('keeps QUALITY_COMPOUNDER free of SaaS Rule of 40 & asset-light P/B distortion', () => {
    const fund = baseFund({
      sector: 'Health Technology',
      industry: 'Pharmaceuticals: Major',
      roicPct: 38.0,
      grossMarginPct: 84.0,
      operatingMarginPct: 44.0,
      fcfMarginPct: 28.0,
      pbRatio: 24.0, // High P/B due to buybacks & intangibles
      pegRatio: 1.15,
      revenueGrowthYoYPct: 18.0,
    });
    const arch = classifyStockArchetype(fund, 'NOVO-NORDISK A/S', false);
    expect(arch.id).toBe('QUALITY_COMPOUNDER');
    expect(isMetricApplicable('QUALITY_COMPOUNDER', 'pbRatio')).toBe(false);
    expect(isMetricApplicable('QUALITY_COMPOUNDER', 'ruleOf40')).toBe(false);
    expect(scorePb(24.0, 'QUALITY_COMPOUNDER')).toBeNull();
    expect(scoreRuleOf40(46, 'QUALITY_COMPOUNDER')).toBeNull();
  });

  it('enforces Score-Color consistency: every N/A metric returns null across all archetypes', () => {
    const archetypes = [
      'FINANCIAL',
      'HIGH_GROWTH_TECH',
      'QUALITY_COMPOUNDER',
      'CYCLICAL',
      'REIT_UTILITY',
      'DEFENSIVE_INCOME',
      'ETF',
      'CRYPTO',
    ] as const;

    for (const arch of archetypes) {
      if (!isMetricApplicable(arch, 'peTtm')) expect(scorePe(15, false, arch)).toBeNull();
      if (!isMetricApplicable(arch, 'pegRatio')) expect(scorePeg(1.2, arch)).toBeNull();
      if (!isMetricApplicable(arch, 'evToEbitda')) expect(scoreEvEbitda(12, arch)).toBeNull();
      if (!isMetricApplicable(arch, 'psRatio')) expect(scorePs(5, arch, 15)).toBeNull();
      if (!isMetricApplicable(arch, 'pbRatio')) expect(scorePb(2, arch, 15)).toBeNull();
      if (!isMetricApplicable(arch, 'fcfYieldPct')) expect(scoreFcfYield(4, arch)).toBeNull();
      if (!isMetricApplicable(arch, 'roicPct')) expect(scoreRoic(15, arch)).toBeNull();
      if (!isMetricApplicable(arch, 'roePct')) expect(scoreRoe(15, arch)).toBeNull();
      if (!isMetricApplicable(arch, 'grossMarginPct')) expect(scoreGrossMargin(50, arch)).toBeNull();
      if (!isMetricApplicable(arch, 'ruleOf40')) expect(scoreRuleOf40(45, arch)).toBeNull();
      if (!isMetricApplicable(arch, 'debtToEquity')) expect(scoreDebtToEquity(1.2, arch)).toBeNull();
      if (!isMetricApplicable(arch, 'currentRatio')) expect(scoreCurrentRatio(1.5, arch)).toBeNull();
    }
  });

  it('computes Justified P/B for Financials accurately', () => {
    const res = computeFinancialPbToJustifiedRatio(1.5, 17.0);
    expect(res).not.toBeNull();
    // (17 - 3) / (10 - 3) = 2.0x justified P/B -> 1.5 / 2.0 = 0.75
    expect(res!.justifiedPb).toBe(2.0);
    expect(res!.pbToJustified).toBe(0.75);
  });
});
