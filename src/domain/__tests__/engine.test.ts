import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parsePortfolioBinary } from '../../parser/portfolioParser';
import { runMonteCarloProjection } from '../analytics';
import { computeLookThroughReport } from '../lookthrough';
import { buildPortfolioSnapshot } from '../engine';
import { computeXirr } from '../performance';
import type { PortfolioClient } from '../types';

const foundPortfolio = readdirSync(process.cwd()).find((f) => f.endsWith('.portfolio'));
const SAMPLE_FILE = foundPortfolio ? resolve(process.cwd(), foundPortfolio) : '';

describe('domain calculation engine', () => {
  it('computes exact XIRR for simple annual cashflows', () => {
    // Invest 1000 on day 0, get 1100 on day 365 -> exact 10% IRR
    const irr = computeXirr([
      { day: 19000, amount: -1000 },
      { day: 19365, amount: 1100 },
    ]);
    expect(irr).not.toBeNull();
    expect(irr!).toBeCloseTo(0.1, 4);
  });

  it('computes FIFO cost basis, unrealized/realized gains, dividends, and TTWROR accurately on synthetic portfolio', () => {
    const client: PortfolioClient = {
      version: 70,
      baseCurrency: 'EUR',
      accounts: [{ uuid: 'acc-1', name: 'Cash', currencyCode: 'EUR', isRetired: false }],
      portfolios: [{ uuid: 'port-1', name: 'Depot', isRetired: false }],
      securities: [
        {
          uuid: 'sec-1',
          name: 'ACME ETF',
          currencyCode: 'EUR',
          isRetired: false,
          prices: [
            { epochDay: 19723, date: '2024-01-01', close: 100 },
            { epochDay: 19905, date: '2024-07-01', close: 120 },
            { epochDay: 20088, date: '2024-12-31', close: 150 },
          ],
          latest: { epochDay: 20088, date: '2024-12-31', close: 150 },
        },
      ],
      transactions: [
        {
          uuid: 't1',
          type: 'DEPOSIT',
          accountUuid: 'acc-1',
          date: '2024-01-01',
          timestamp: Date.parse('2024-01-01T00:00:00Z'),
          currencyCode: 'EUR',
          amount: 1000,
          shares: 0,
          units: [],
        },
        {
          uuid: 't2',
          type: 'PURCHASE',
          accountUuid: 'acc-1',
          portfolioUuid: 'port-1',
          securityUuid: 'sec-1',
          date: '2024-01-01',
          timestamp: Date.parse('2024-01-01T01:00:00Z'),
          currencyCode: 'EUR',
          amount: 1000,
          shares: 10,
          units: [],
        },
        {
          uuid: 't3',
          type: 'SALE',
          accountUuid: 'acc-1',
          portfolioUuid: 'port-1',
          securityUuid: 'sec-1',
          date: '2024-07-01',
          timestamp: Date.parse('2024-07-01T00:00:00Z'),
          currencyCode: 'EUR',
          amount: 480, // 4 shares @ 120
          shares: 4,
          units: [],
        },
        {
          uuid: 't4',
          type: 'DIVIDEND',
          accountUuid: 'acc-1',
          securityUuid: 'sec-1',
          date: '2024-10-01',
          timestamp: Date.parse('2024-10-01T00:00:00Z'),
          currencyCode: 'EUR',
          amount: 30,
          shares: 6,
          units: [{ type: 'TAX', amount: 10, currencyCode: 'EUR' }],
        },
      ],
      taxonomies: [],
      watchlists: [],
      dashboards: [],
      properties: {},
    };

    const snap = buildPortfolioSnapshot(client);
    expect(snap.holdings).toHaveLength(1);

    const h = snap.holdings[0];
    expect(h.shares).toBeCloseTo(6, 6);
    expect(h.costBasis).toBeCloseTo(600, 2); // 6 remaining FIFO shares @ 100
    expect(h.marketValue).toBeCloseTo(900, 2); // 6 @ 150
    expect(h.unrealizedGain).toBeCloseTo(300, 2);
    expect(h.realizedGain).toBeCloseTo(80, 2); // 480 - 400
    expect(h.dividendsReceived).toBeCloseTo(30, 2);

    // Cash = 1000 - 1000 + 480 + 30 = 510
    expect(snap.accounts[0].balanceInBase).toBeCloseTo(510, 2);

    // Dividends
    expect(snap.dividends.totalNet).toBeCloseTo(30, 2);
    expect(snap.dividends.totalGross).toBeCloseTo(40, 2);
    expect(snap.dividends.totalTaxes).toBeCloseTo(10, 2);

    // Performance ALL: total = 900 + 510 = 1410, invested = 1000, gain = 410 (+41% TTWROR)
    const perf = snap.getPerformance('ALL');
    expect(perf.totalValue).toBeCloseTo(1410, 2);
    expect(perf.totalGain).toBeCloseTo(410, 2);
    expect(perf.ttwrorPct).toBeCloseTo(41, 1);

    // Per-holding XIRR should be positive & finite
    expect(h.xirrPct).not.toBeNull();
    expect(h.xirrPct!).toBeGreaterThan(30);

    // Benchmark comparison against synthetic +7% p.a. and sec-1
    const cmp = snap.compareBenchmarks('ALL', ['sec-1', 'synthetic:7']);
    expect(cmp.benchmarks).toHaveLength(2);
    const synth7 = cmp.benchmarks.find((b) => b.id === 'synthetic:7')!;
    expect(synth7.xirrPct).not.toBeNull();
    expect(synth7.xirrPct!).toBeCloseTo(7, 1);
    expect(synth7.ttwrorPct).toBeCloseTo(7, 1);
    expect(cmp.ttwrorSeries.length).toBeGreaterThan(10);
    expect(cmp.wealthSeries.length).toBeGreaterThan(10);
  });

  it.skipIf(!existsSync(SAMPLE_FILE))(
    'calculates complete snapshot and all time ranges on real .portfolio file cleanly & fast',
    () => {
      const t0 = performance.now();
      const client = parsePortfolioBinary(readFileSync(SAMPLE_FILE));
      const snap = buildPortfolioSnapshot(client);
      const perfAll = snap.getPerformance('ALL');
      const perf1Y = snap.getPerformance('1Y');
      const perfYtd = snap.getPerformance('YTD');
      const elapsedMs = Math.round(performance.now() - t0);

      // Invariants: no NaN/Infinity anywhere
      for (const p of [perfAll, perf1Y, perfYtd]) {
        expect(Number.isFinite(p.totalValue)).toBe(true);
        expect(Number.isFinite(p.ttwrorPct)).toBe(true);
        expect(Number.isFinite(p.maxDrawdownPct)).toBe(true);
        expect(p.maxDrawdownPct).toBeLessThanOrEqual(0);
        expect(p.timeSeries.length).toBeGreaterThan(1);
      }

      // Weight sum of open holdings ≈ 100%
      const weightSum = snap.holdings.reduce((s, h) => s + h.weightPct, 0);
      expect(weightSum).toBeCloseTo(100, 1);

      // Allocations available even when PP taxonomies === 0
      expect(snap.allocations.length).toBeGreaterThanOrEqual(3);

      // Accounting identity:
      // totalValue = securitiesValue + cashValue = investedCapital + totalGain
      expect(perfAll.totalValue).toBeCloseTo(perfAll.securitiesValue + perfAll.cashValue, 2);
      expect(perfAll.totalValue).toBeCloseTo(perfAll.investedCapital + perfAll.totalGain, 2);

      // totalGain = unrealized + realized (open+closed) + dividendsNet + interestNet - standaloneTaxes - standaloneFees
      let standaloneTaxes = 0;
      let standaloneFees = 0;
      for (const tx of client.transactions) {
        if (tx.type === 'TAX') standaloneTaxes += tx.amount;
        if (tx.type === 'TAX_REFUND') standaloneTaxes -= tx.amount;
        if (tx.type === 'FEE') standaloneFees += tx.amount;
        if (tx.type === 'FEE_REFUND') standaloneFees -= tx.amount;
      }
      const reconstructedGain =
        perfAll.unrealizedGain +
        perfAll.realizedGain +
        perfAll.dividendsTotal +
        perfAll.interestTotal -
        standaloneTaxes -
        standaloneFees;
      expect(perfAll.totalGain).toBeCloseTo(reconstructedGain, 0);

      // Verify per-holding XIRR incl. vs excl. dividends
      const divPaying = snap.holdings.find(
        (h) => h.dividendsReceived > 50 && h.xirrPct != null && h.xirrExDivPct != null
      );
      expect(divPaying).toBeDefined();
      expect(divPaying!.xirrPct!).toBeGreaterThan(divPaying!.xirrExDivPct!);

      // Benchmark comparison on real portfolio file
      expect(snap.benchmarkCandidates.length).toBeGreaterThan(5);
      const topTwo = snap.benchmarkCandidates.slice(0, 2).map((c) => c.id);
      const cmp = snap.compareBenchmarks('1Y', [...topTwo, 'synthetic:7']);
      expect(cmp.benchmarks).toHaveLength(3);
      for (const b of cmp.benchmarks) {
        expect(Number.isFinite(b.ttwrorPct)).toBe(true);
        expect(b.maxDrawdownPct).toBeLessThanOrEqual(0);
      }
      // Security benchmarks should have beta & correlation
      expect(cmp.benchmarks[0].beta).not.toBeNull();
      expect(cmp.benchmarks[0].correlation).not.toBeNull();

      // Deep analytics verification on real portfolio file
      const deep = snap.getDeepAnalytics();
      expect(deep.risk.sharpeRatio0).not.toBeNull();
      expect(deep.risk.sortinoRatio).not.toBeNull();
      expect(deep.risk.calmarRatio).not.toBeNull();
      expect(deep.risk.maxDrawdownDurationDays).toBeGreaterThan(0);
      expect(deep.risk.monthlyHeatmap.length).toBeGreaterThanOrEqual(8);
      expect(deep.risk.rolling.length).toBe(3); // 1Y, 3Y, 5Y
      expect(deep.risk.underwaterSeries.length).toBeGreaterThan(50);

      expect(Number.isFinite(deep.cashAndTax.securitiesOnlyTtwrorPct)).toBe(true);
      expect(deep.cashAndTax.cashRatioSeries.length).toBeGreaterThan(50);
      expect(deep.cashAndTax.yearlyVelocity.length).toBeGreaterThanOrEqual(8);
      expect(deep.cashAndTax.cumulativeInflationPct).toBeGreaterThan(10);

      expect(deep.attribution.contributions.length).toBeGreaterThan(20);
      expect(deep.attribution.effectivePositions).toBeGreaterThan(1);
      expect(deep.attribution.correlation.matrix.length).toBeGreaterThanOrEqual(2);

      const mc = runMonteCarloProjection({
        startValue: perfAll.totalValue,
        monthlySavings: 1500,
        expectedAnnualReturnPct: 8,
        annualVolatilityPct: 16,
        horizonYears: 15,
        goalAmount: 1_000_000,
      });
      expect(mc.points).toHaveLength(16);
      expect(mc.finalP90).toBeGreaterThan(mc.finalP50);
      expect(mc.finalP50).toBeGreaterThan(mc.finalP10);

      // True Look-Through exposure verification
      const lt = computeLookThroughReport(snap.holdings, snap.accounts);
      expect(lt.coveragePct).toBeGreaterThan(95);
      expect(lt.assetClasses.reduce((s, x) => s + x.pct, 0)).toBeCloseTo(100, 1);
      expect(lt.regions.reduce((s, x) => s + x.pct, 0)).toBeCloseTo(100, 1);
      expect(lt.currencies.reduce((s, x) => s + x.pct, 0)).toBeCloseTo(100, 1);
      expect(lt.sectors.reduce((s, x) => s + x.pct, 0)).toBeCloseTo(100, 1);
      expect(lt.overlaps.length).toBeGreaterThan(3);
      // Verify TSMC appears prominently in Look-Through overlaps
      const tsmc = lt.overlaps.find((o) => o.company.includes('TSMC'));
      expect(tsmc).toBeDefined();
      expect(tsmc!.indirectPct).toBeGreaterThan(0.5);

      // Pro-Audit verification (Sleeves, German Tax Cockpit, TER/Cash Audit, Risk Parity & VaR)
      const audit = snap.getProAudit();
      expect(audit.sleeves.sleeves.length).toBe(3); // ETFs, Stocks, Crypto
      expect(audit.sleeves.evaluatedStockPicks.length).toBeGreaterThan(5);
      expect(audit.sleeves.stockPickingWeightedAlphaPaPct).not.toBeNull();
      expect(Number.isFinite(audit.sleeves.stockPickingTotalActiveEuroDiff)).toBe(true);
      expect(audit.tax.cryptoHoldings.length).toBeGreaterThanOrEqual(1);
      expect(audit.tax.estimatedVorabpauschaleTaxTotal).toBeGreaterThanOrEqual(0);
      expect(audit.costAndHygiene.weightedEtfTerPct).toBeGreaterThan(0.1);
      expect(audit.costAndHygiene.redundantIndexGroups.length).toBeGreaterThanOrEqual(1);
      expect(audit.costAndHygiene.accountYields.length).toBeGreaterThan(0);
      expect(audit.riskAndVar.monthlyVar95Pct).not.toBeNull();
      expect(audit.riskAndVar.positionRisks.length).toBeGreaterThan(10);
      const riskShareSum = audit.riskAndVar.positionRisks.reduce((s, r) => s + r.riskSharePct, 0);
      expect(riskShareSum).toBeCloseTo(100, 1);
      // Isolated 1-day quote glitches (e.g. SPDR MSCI ACWI IMI split tick on 2026-02-20) must not distort risk
      const spdrRisk = audit.riskAndVar.positionRisks.find((r) =>
        r.name.includes('SPDR MSCI ACWI IMI')
      );
      if (spdrRisk) {
        expect(spdrRisk.riskToWeightRatio).toBeLessThan(2.0);
      }

      console.info('[Engine Verified]', {
        elapsedMs,
        asOfDate: snap.asOfDate,
        openHoldings: snap.holdings.length,
        closedHoldings: snap.closedHoldings.length,
        dividendYears: snap.dividends.yearly.length,
        allocations: snap.allocations.map((a) => a.taxonomyName),
        seriesPointsAll: perfAll.timeSeries.length,
        hasIrrAll: perfAll.irrPct !== null,
        accountingDiffEur: Number((perfAll.totalGain - reconstructedGain).toFixed(2)),
        maxDdDurationDays: deep.risk.maxDrawdownDurationDays,
        effectivePositions: Number(deep.attribution.effectivePositions.toFixed(1)),
        postMortemCount: deep.attribution.closedPostMortem.length,
        lookThroughCoveragePct: Number(lt.coveragePct.toFixed(1)),
        lookThroughOverlapCount: lt.overlaps.length,
        weightedEtfTerPct: Number(audit.costAndHygiene.weightedEtfTerPct.toFixed(2)),
        redundantGroups: audit.costAndHygiene.redundantIndexGroups.length,
        cryptoCoinsTracked: audit.tax.cryptoHoldings.length,
        stockPicksEvaluated: audit.sleeves.evaluatedStockPicks.length,
      });
    }
  );
});
