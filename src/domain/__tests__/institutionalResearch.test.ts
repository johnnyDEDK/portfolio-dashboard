import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { deduplicateSecurities, parsePortfolioBinary } from '../../parser/portfolioParser';
import { buildPortfolioSnapshot } from '../engine';
import type { SecurityFundamentals } from '../fundamentalsMapper';
import { computeLookThroughReport } from '../lookthrough';
import { computeMacroStressTests, computeMctrRiskBudget } from '../portfolioRiskBudget';
import {
  computeReverseDcfImpliedGrowth5Y,
  evaluateWatchlist,
} from '../watchlistAdvisor';
import type { PortfolioClient, Security } from '../types';

const REAL_PORTFOLIO_PATH = path.resolve(
  process.cwd(),
  'PortfolioPerformance_binary.backup-after-open.backup-after-open.backup.portfolio'
);

function makePriceSeries(start: number, end: number, days = 260) {
  const out = [];
  const baseEp = 20000;
  for (let i = 0; i < days; i++) {
    const close = start + ((end - start) * i) / (days - 1);
    const date = new Date((baseEp + i) * 86_400_000).toISOString().slice(0, 10);
    out.push({ date, epochDay: baseEp + i, close });
  }
  return out;
}

function makeSnapshot(securities: Security[]) {
  const client: PortfolioClient = {
    version: 1,
    baseCurrency: 'EUR',
    securities,
    accounts: [{ uuid: 'a1', name: 'Cash', currencyCode: 'EUR', isRetired: false }],
    portfolios: [{ uuid: 'p1', name: 'Depot', referenceAccountUuid: 'a1', isRetired: false }],
    transactions: [
      {
        uuid: 't1',
        type: 'DEPOSIT',
        date: '2024-10-01',
        timestamp: Date.parse('2024-10-01T00:00:00Z'),
        amount: 10000,
        currencyCode: 'EUR',
        accountUuid: 'a1',
        shares: 0,
        units: [],
      },
    ],
    watchlists: [{ name: 'WL', securityUuids: securities.map((s) => s.uuid) }],
    taxonomies: [],
    dashboards: [],
    properties: {},
  };
  return buildPortfolioSnapshot(client);
}

function baseFund(overrides: Partial<SecurityFundamentals>): SecurityFundamentals {
  return {
    key: 'K',
    symbol: 'SYM',
    exchange: 'NASDAQ',
    description: 'Test',
    currency: 'USD',
    sector: 'Technology Services',
    industry: 'Packaged Software',
    isEtf: false,
    closeInListingCcy: 100,
    marketCap: 40e9,
    peTtm: 22,
    peForward: 19,
    pegRatio: 1.2,
    pbRatio: 5,
    psRatio: 5,
    evToEbitda: 14,
    fcfYieldPct: 4.5,
    dividendYieldPct: 0,
    roePct: 22,
    roicPct: 20,
    grossMarginPct: 70,
    operatingMarginPct: 26,
    netMarginPct: 20,
    freeCashFlow: 1.8e9,
    fcfMarginPct: 22,
    debtToEquity: 0.3,
    currentRatio: 2.0,
    netDebtToEbitda: 0.5,
    cashConversionPct: 105,
    dividendPayoutRatioPct: 0,
    revenueCagr5YPct: 16,
    piotroskiFScore: 7,
    altmanZScore: 4.5,
    revenueGrowthYoYPct: 15,
    epsGrowthYoYPct: 18,
    beta: 1.0,
    tvTechnicalRating: 0.4,
    analystRating: 'StrongBuy',
    targetPrice1Y: 130,
    targetUpsidePct: 30,
    nextEarningsDate: null,
    terPct: null,
    fetchedAt: Date.now(),
    ...overrides,
  };
}

describe('Institutional Research Gates, Reverse DCF & Euler MCTR', () => {
  it('caps a dividend-trap + overleveraged stock at CAUTION despite bullish momentum & analysts', () => {
    const sec: Security = {
      uuid: 'sec-trap',
      name: 'HighYield Trap Corp',
      isin: 'US0000000001',
      tickerSymbol: 'TRAP',
      currencyCode: 'USD',
      isRetired: false,
      prices: makePriceSeries(80, 105),
      latest: { date: '2025-06-18', epochDay: 20259, close: 105 },
    };
    const fund = baseFund({
      key: 'US0000000001',
      sector: 'Consumer Non-Durables',
      industry: 'Food: Major Diversified',
      peTtm: 11,
      peForward: 12,
      dividendYieldPct: 7.2,
      dividendPayoutRatioPct: 130, // Uncovered dividend!
      netDebtToEbitda: 5.1, // Critical leverage!
      revenueGrowthYoYPct: 2,
      epsGrowthYoYPct: 1,
      analystRating: 'StrongBuy',
      targetUpsidePct: 25,
    });

    const [ev] = evaluateWatchlist(makeSnapshot([sec]), [sec.uuid], { US0000000001: fund });
    expect(ev.cappedByForensicGate).toBe(true);
    expect(ev.recommendation).toBe('CAUTION');
    expect(ev.forensicFlags.some((f) => f.id === 'dividend_trap')).toBe(true);
    expect(ev.forensicFlags.some((f) => f.id === 'leverage_danger')).toBe(true);
  });

  it('rewards earnings inflection (Fwd P/E << TTM) over earnings cliff (Fwd P/E >> TTM)', () => {
    const sInflect: Security = {
      uuid: 'sec-inflect',
      name: 'Inflection Co',
      isin: 'US0000000002',
      tickerSymbol: 'INFL',
      currencyCode: 'USD',
      isRetired: false,
      prices: makePriceSeries(90, 100),
      latest: { date: '2025-06-18', epochDay: 20259, close: 100 },
    };
    const sCliff: Security = {
      uuid: 'sec-cliff',
      name: 'Earnings Cliff Co',
      isin: 'US0000000003',
      tickerSymbol: 'CLIF',
      currencyCode: 'USD',
      isRetired: false,
      prices: makePriceSeries(90, 100),
      latest: { date: '2025-06-18', epochDay: 20259, close: 100 },
    };

    const fInflect = baseFund({
      key: 'US0000000002',
      peTtm: 32,
      peForward: 16,
      pegRatio: null,
    });
    const fCliff = baseFund({
      key: 'US0000000003',
      peTtm: 16,
      peForward: 28,
      pegRatio: null,
    });

    const evals = evaluateWatchlist(
      makeSnapshot([sInflect, sCliff]),
      [sInflect.uuid, sCliff.uuid],
      { US0000000002: fInflect, US0000000003: fCliff }
    );
    const evInflect = evals.find((e) => e.security.uuid === 'sec-inflect')!;
    const evCliff = evals.find((e) => e.security.uuid === 'sec-cliff')!;

    const valInflect = evInflect.pillars.find((p) => p.id === 'valuation')!.score!;
    const valCliff = evCliff.pillars.find((p) => p.id === 'valuation')!.score!;
    expect(valInflect).toBeGreaterThan(valCliff + 5);
    expect(evCliff.forensicFlags.some((f) => f.id === 'earnings_cliff')).toBe(true);
    expect(evInflect.forensicFlags.some((f) => f.id === 'earnings_cliff')).toBe(false);
  });

  it('computes sensible Reverse-DCF implied 5Y growth rates across multiples', () => {
    const g15 = computeReverseDcfImpliedGrowth5Y(baseFund({ peForward: 15.4 }), 'QUALITY_COMPOUNDER')!;
    const g28 = computeReverseDcfImpliedGrowth5Y(baseFund({ peForward: 28 }), 'QUALITY_COMPOUNDER')!;
    const g45 = computeReverseDcfImpliedGrowth5Y(baseFund({ peForward: 45 }), 'QUALITY_COMPOUNDER')!;
    expect(g15).toBeGreaterThan(-1);
    expect(g15).toBeLessThan(6);
    expect(g28).toBeGreaterThan(10);
    expect(g45).toBeGreaterThan(g28 + 5);
  });

  it('penalizes heavy SBC/dilution and rewards buybacks & Forward EV/Sales directly in pillar scores', () => {
    const sClean: Security = {
      uuid: 'sec-clean',
      name: 'Clean SaaS Co',
      isin: 'US0000000010',
      tickerSymbol: 'CLN',
      currencyCode: 'USD',
      isRetired: false,
      prices: makePriceSeries(80, 100),
      latest: { date: '2025-06-18', epochDay: 20259, close: 100 },
    };
    const sDilutive: Security = {
      uuid: 'sec-dil',
      name: 'Dilutive SaaS Co',
      isin: 'US0000000011',
      tickerSymbol: 'DIL',
      currencyCode: 'USD',
      isRetired: false,
      prices: makePriceSeries(80, 100),
      latest: { date: '2025-06-18', epochDay: 20259, close: 100 },
    };

    const shared = {
      sector: 'Technology Services',
      industry: 'Packaged Software',
      peTtm: null,
      peForward: null,
      pegRatio: null,
      psRatio: 10,
      evToSalesForward: 7.5,
      grossMarginPct: 75,
      netMarginPct: -6,
      fcfMarginPct: 24,
      revenueGrowthYoYPct: 28,
      revenueGrowthForwardPct: 28,
    };

    const fClean = baseFund({
      key: 'US0000000010',
      ...shared,
      sbcPctOfRevenue: 8,
      fcfMarginExSbcPct: 16,
      shareDilutionYoYPct: -2.0, // net buybacks!
    });
    const fDil = baseFund({
      key: 'US0000000011',
      ...shared,
      sbcPctOfRevenue: 34,
      fcfMarginExSbcPct: -10,
      shareDilutionYoYPct: 4.5, // heavy dilution!
    });

    const evals = evaluateWatchlist(
      makeSnapshot([sClean, sDilutive]),
      [sClean.uuid, sDilutive.uuid],
      { US0000000010: fClean, US0000000011: fDil }
    );
    const evClean = evals.find((e) => e.security.uuid === 'sec-clean')!;
    const evDil = evals.find((e) => e.security.uuid === 'sec-dil')!;

    const qClean = evClean.pillars.find((p) => p.id === 'quality')!.score!;
    const qDil = evDil.pillars.find((p) => p.id === 'quality')!.score!;
    expect(qClean).toBeGreaterThan(qDil + 15);
    expect(evClean.compositeScore).toBeGreaterThan(evDil.compositeScore);
    expect(evClean.bullPoints.some((b) => b.includes('Rückkäufe'))).toBe(true);
    expect(evDil.cappedByForensicGate).toBe(true);
    expect(evDil.recommendation).toBe('CAUTION');
  });

  it('satisfies Euler MCTR 100% risk-sum invariant and produces realistic stress tests on real portfolio', () => {
    if (!fs.existsSync(REAL_PORTFOLIO_PATH)) return;
    const buf = fs.readFileSync(REAL_PORTFOLIO_PATH);
    const client = deduplicateSecurities(parsePortfolioBinary(new Uint8Array(buf)));
    const snapshot = buildPortfolioSnapshot(client);

    const budget = computeMctrRiskBudget(snapshot.holdings);
    expect(budget.items.length).toBe(snapshot.holdings.length);
    // Euler decomposition invariant: sum of all risk shares === 100.0%
    expect(budget.totalRiskShareSumPct).toBeGreaterThanOrEqual(99.6);
    expect(budget.totalRiskShareSumPct).toBeLessThanOrEqual(100.4);
    expect(budget.portfolioAnnVolPct).toBeGreaterThan(5);
    expect(budget.top5RiskConcentrationPct).toBeGreaterThan(20);

    const lt = computeLookThroughReport(snapshot.holdings, snapshot.accounts);
    const stresses = computeMacroStressTests(snapshot, lt);
    expect(stresses.length).toBe(4);
    for (const s of stresses) {
      expect(s.estimatedImpactPct).toBeLessThan(0);
      expect(s.estimatedImpactEur).toBeLessThan(0);
    }
  });

  it('blocks overpriced quality-hype stocks from BUY via conjunctive Valuation/Reverse-DCF gate', () => {
    const sHype: Security = {
      uuid: 'sec-hype',
      name: 'Overpriced Quality Hype Inc',
      isin: 'US0000000020',
      tickerSymbol: 'HYPE',
      currencyCode: 'USD',
      isRetired: false,
      prices: makePriceSeries(70, 120),
      latest: { date: '2025-06-18', epochDay: 20259, close: 120 },
    };
    const fHype = baseFund({
      key: 'US0000000020',
      peTtm: 110,
      peForward: 75,
      pegRatio: 2.8,
      evToEbitda: 70,
      fcfYieldPct: 0.9,
      roicPct: 45,
      grossMarginPct: 82,
      fcfMarginPct: 48,
      netDebtToEbitda: -2.0,
      piotroskiFScore: 8,
      revenueGrowthYoYPct: 65,
      epsGrowthYoYPct: 120,
      analystRating: 'StrongBuy',
      targetUpsidePct: 30,
    });

    const [ev] = evaluateWatchlist(makeSnapshot([sHype]), [sHype.uuid], { US0000000020: fHype });
    expect(ev.recommendation).toBe('HOLD');
    expect(['Beobachten', 'Zu teuer']).toContain(ev.recommendationLabel);
    if (ev.compositeScore >= 68) {
      expect(ev.recommendationLabel).toBe('Zu teuer');
      expect(ev.executiveSummary).toContain('Kein Kauf');
    }
  });

  it('blocks falling-knife downtrends from BUY even with cheap multiples and StrongBuy consensus', () => {
    const sKnife: Security = {
      uuid: 'sec-knife',
      name: 'Falling Knife Corp',
      isin: 'US0000000021',
      tickerSymbol: 'KNIF',
      currencyCode: 'USD',
      isRetired: false,
      prices: makePriceSeries(140, 75), // steep downtrend below SMA200
      latest: { date: '2025-06-18', epochDay: 20259, close: 75 },
    };
    const fKnife = baseFund({
      key: 'US0000000021',
      peTtm: 12,
      peForward: 11,
      pegRatio: 0.7,
      evToEbitda: 8,
      fcfYieldPct: 7.5,
      roicPct: 24,
      revenueGrowthYoYPct: 16,
      epsGrowthYoYPct: 18,
      analystRating: 'StrongBuy',
      targetUpsidePct: 55,
    });

    const [ev] = evaluateWatchlist(makeSnapshot([sKnife]), [sKnife.uuid], { US0000000021: fKnife });
    expect(ev.recommendation).toBe('HOLD');
    expect(ev.recommendationLabel).toBe('Abwärtstrend');
  });

  it('de-biases standard Wall Street Buy consensus so an average market stock lands in HOLD, not BUY', () => {
    const sAvg: Security = {
      uuid: 'sec-avg',
      name: 'Average Index Corp',
      isin: 'US0000000022',
      tickerSymbol: 'AVG',
      currencyCode: 'USD',
      isRetired: false,
      prices: makePriceSeries(95, 102),
      latest: { date: '2025-06-18', epochDay: 20259, close: 102 },
    };
    const fAvg = baseFund({
      key: 'US0000000022',
      peTtm: 23,
      peForward: 21,
      pegRatio: 1.9,
      evToEbitda: 16,
      fcfYieldPct: 3.1,
      roicPct: 12,
      grossMarginPct: 42,
      fcfMarginPct: 12,
      revenueGrowthYoYPct: 7,
      epsGrowthYoYPct: 8,
      analystRating: 'Buy',
      targetUpsidePct: 13,
    });

    const [ev] = evaluateWatchlist(makeSnapshot([sAvg]), [sAvg.uuid], { US0000000022: fAvg });
    const analystPillar = ev.pillars.find((p) => p.id === 'analyst')!.score!;
    expect(analystPillar).toBeLessThanOrEqual(62);
    expect(ev.recommendation).toBe('HOLD');
  });

  it('evaluates US-Bank SEC EDGAR efficiency ratio, ROTCE, P/TBV, and credit provisioning in Quality & Gates', () => {
    const sElite: Security = {
      uuid: 'sec-bank-elite',
      name: 'JPMorgan Elite Bank',
      isin: 'US0000000030',
      tickerSymbol: 'JPM',
      currencyCode: 'USD',
      isRetired: false,
      prices: makePriceSeries(90, 120),
      latest: { date: '2025-06-18', epochDay: 20259, close: 120 },
    };
    const sStressed: Security = {
      uuid: 'sec-bank-stress',
      name: 'Stressed Regional Bank',
      isin: 'US0000000031',
      tickerSymbol: 'STRB',
      currencyCode: 'USD',
      isRetired: false,
      prices: makePriceSeries(90, 120),
      latest: { date: '2025-06-18', epochDay: 20259, close: 120 },
    };

    const shared = {
      sector: 'Finance',
      industry: 'Major Banks',
      peTtm: 12,
      peForward: 11.5,
      pbRatio: 1.5,
      roePct: 12,
      netMarginPct: 18,
    };

    const fElite = baseFund({
      key: 'US0000000030',
      ...shared,
      bankEfficiencyRatioPct: 54.4,
      bankRotcePct: 19.2,
      bankPriceToTbv: 1.9,
      bankLoanLossProvisionPct: 6.2,
      bankCet1RatioPct: 14.2,
      bankNetInterestMarginPct: 2.9,
      bankNplRatioPct: 0.76,
    });
    const fStressed = baseFund({
      key: 'US0000000031',
      ...shared,
      bankEfficiencyRatioPct: 77.5,
      bankRotcePct: 7.4,
      bankPriceToTbv: 1.9,
      bankLoanLossProvisionPct: 26.0,
      bankCet1RatioPct: 8.6, // triggers Red Flag!
      bankNetInterestMarginPct: 1.4,
      bankNplRatioPct: 3.1,
    });

    const evals = evaluateWatchlist(
      makeSnapshot([sElite, sStressed]),
      [sElite.uuid, sStressed.uuid],
      { US0000000030: fElite, US0000000031: fStressed }
    );
    const evElite = evals.find((e) => e.security.uuid === 'sec-bank-elite')!;
    const evStressed = evals.find((e) => e.security.uuid === 'sec-bank-stress')!;

    expect(evElite.archetype.id).toBe('FINANCIAL');
    expect(evElite.pillars.find((p) => p.id === 'quality')!.score!).toBeGreaterThan(
      evStressed.pillars.find((p) => p.id === 'quality')!.score! + 25
    );
    expect(evElite.pillars.find((p) => p.id === 'valuation')!.score!).toBeGreaterThan(
      evStressed.pillars.find((p) => p.id === 'valuation')!.score! + 15
    );
    expect(evStressed.forensicFlags.some((fl) => fl.id === 'bank_credit_stress')).toBe(true);
    expect(evStressed.forensicFlags.some((fl) => fl.id === 'bank_inefficiency')).toBe(true);
    expect(evStressed.forensicFlags.some((fl) => fl.id === 'bank_low_cet1')).toBe(true);
    expect(evStressed.forensicFlags.some((fl) => fl.id === 'bank_high_npl')).toBe(true);
    expect(evStressed.cappedByForensicGate).toBe(true);
    expect(evStressed.recommendation).toBe('CAUTION');
  });

  it('rewards accelerating SaaS RPO YoY backlog growth and flags decelerating RPO in Growth & Thesis', () => {
    const sAccel: Security = {
      uuid: 'sec-rpo-accel',
      name: 'Accelerating Cloud SaaS',
      isin: 'US0000000040',
      tickerSymbol: 'ACCL',
      currencyCode: 'USD',
      isRetired: false,
      prices: makePriceSeries(90, 110),
      latest: { date: '2025-06-18', epochDay: 20259, close: 110 },
    };
    const sDecel: Security = {
      uuid: 'sec-rpo-decel',
      name: 'Decelerating Cloud SaaS',
      isin: 'US0000000041',
      tickerSymbol: 'DECL',
      currencyCode: 'USD',
      isRetired: false,
      prices: makePriceSeries(90, 110),
      latest: { date: '2025-06-18', epochDay: 20259, close: 110 },
    };

    const shared = {
      sector: 'Technology Services',
      industry: 'Packaged Software',
      psRatio: 8,
      evToSalesForward: 6.5,
      grossMarginPct: 74,
      fcfMarginPct: 22,
      revenueGrowthYoYPct: 22,
      revenueGrowthForwardPct: 22,
    };

    const fAccel = baseFund({
      key: 'US0000000040',
      ...shared,
      saasRpoUsd: 9_600_000_000,
      saasRpoGrowthYoYPct: 34.0,
      saasDeferredRevGrowthYoYPct: 28.0,
    });
    const fDecel = baseFund({
      key: 'US0000000041',
      ...shared,
      saasRpoUsd: 2_100_000_000,
      saasRpoGrowthYoYPct: 1.5,
      saasDeferredRevGrowthYoYPct: 2.0,
    });

    const evals = evaluateWatchlist(
      makeSnapshot([sAccel, sDecel]),
      [sAccel.uuid, sDecel.uuid],
      { US0000000040: fAccel, US0000000041: fDecel }
    );
    const evAccel = evals.find((e) => e.security.uuid === 'sec-rpo-accel')!;
    const evDecel = evals.find((e) => e.security.uuid === 'sec-rpo-decel')!;

    expect(evAccel.pillars.find((p) => p.id === 'growth')!.score!).toBeGreaterThan(
      evDecel.pillars.find((p) => p.id === 'growth')!.score! + 10
    );
    expect(evAccel.bullPoints.some((b) => b.includes('RPO'))).toBe(true);
    expect(evDecel.bearPoints.some((b) => b.includes('RPO'))).toBe(true);
  });
});
