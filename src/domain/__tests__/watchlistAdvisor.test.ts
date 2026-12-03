import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parsePortfolioBinary } from '../../parser/portfolioParser';
import { buildPortfolioSnapshot } from '../engine';
import { evaluateWatchlist, getFundamentalsKey } from '../watchlistAdvisor';
import {
  buildCleanCompanySearchTerm,
  buildCompanySearchCandidates,
  getKnownPrimaryTicker,
  getTradingViewExchangeTickers,
  mapTradingViewRow,
  pickBestTradingViewDescriptionRow,
  pickPrimaryYahooQuote,
  type SecurityFundamentals,
} from '../fundamentalsMapper';

const foundPortfolio = readdirSync(process.cwd()).find((f) => f.endsWith('.portfolio'));
const SAMPLE_FILE = foundPortfolio ? resolve(process.cwd(), foundPortfolio) : '';

describe('Watchlist Investment Research Advisor', () => {
  it('cleans broker security names and picks exact TradingView matches over substring hits', () => {
    expect(buildCleanCompanySearchTerm('TWILIO INC.').toUpperCase()).toBe('TWILIO');
    expect(buildCleanCompanySearchTerm('SNOWFLAKE INC. A DL-,0001').toUpperCase()).toBe('SNOWFLAKE');
    expect(buildCleanCompanySearchTerm('SEA LTD CL.A(ADR)/1').toUpperCase()).toBe('SEA LIMITED');
    expect(getKnownPrimaryTicker('US8334451098', '5Q5.DE')).toBe('SNOW');
    expect(getKnownPrimaryTicker('US81141R1005', '931.BE')).toBe('SE');
    expect(getKnownPrimaryTicker(undefined, 'TWH.MU')).toBeNull();

    const best = pickBestTradingViewDescriptionRow(
      [
        { s: 'NASDAQ:LRCX', d: ['LRCX', 'Lam Research Corporation', 'NASDAQ', 'USD', '', '', 192, 240e9] },
        { s: 'NASDAQ:STX', d: ['STX', 'Seagate Technology Holdings', 'NASDAQ', 'USD', '', '', 509, 116e9] },
        { s: 'NYSE:SE', d: ['SE', 'Sea Limited Sponsored ADR Class A', 'NYSE', 'USD', '', '', 69, 41e9] },
      ],
      'SEA LTD CL.A(ADR)/1',
      'Sea Limited'
    );
    expect(best?.s).toBe('NYSE:SE');

    // European / German broker tickers (e.g. Maersk DP4A.TG) resolve directly via exchange mapping AND multi-candidate search
    expect(getTradingViewExchangeTickers('DP4A.TG')).toContain('TRADEGATE:DP4A');
    expect(getTradingViewExchangeTickers('TWH.MU')).toContain('MUN:TWH');
    expect(getTradingViewExchangeTickers('MAERSK-A.CO')).toContain('OMXCOP:MAERSK_A');
    const maerskCandidates = buildCompanySearchCandidates('AP MOLLER-MAERSK A/S-A');
    expect(maerskCandidates.some((c) => c.toUpperCase() === 'MAERSK')).toBe(true);

    const bestMaersk = pickBestTradingViewDescriptionRow(
      [
        { s: 'OMXCOP:MAERSK_A', d: ['MAERSK_A', 'A.P. Møller - Mærsk A/S Class A', 'OMXCOP', 'DKK', '', '', 18000, 40e9] },
      ],
      'AP MOLLER-MAERSK A/S-A',
      'MAERSK'
    );
    expect(bestMaersk?.s).toBe('OMXCOP:MAERSK_A');
  });

  it('resolves primary Yahoo quote symbol from ISIN search results', () => {
    const best = pickPrimaryYahooQuote({
      quotes: [
        { symbol: 'US8334451098.SG', exchange: 'STU', quoteType: 'EQUITY', score: 20001 },
        {
          symbol: 'SNOW',
          exchange: 'NYQ',
          quoteType: 'EQUITY',
          score: 29723,
          sectorDisp: 'Technology',
          industryDisp: 'Software—Application',
        },
      ],
    });
    expect(best).not.toBeNull();
    expect(best!.baseTicker).toBe('SNOW');
    expect(best!.isEtf).toBe(false);
    expect(best!.sector).toBe('Technology');
  });

  it('maps TradingView Scanner row into complete institutional fundamentals', () => {
    const mapped = mapTradingViewRow('US67066G1040', {
      s: 'NASDAQ:NVDA',
      d: [
        'NVDA',
        'NVIDIA Corporation',
        'NASDAQ',
        'USD',
        'Electronic Technology',
        'Semiconductors',
        150.49,
        3626809132385,
        16.17,
        0.123,
        null,
        9.98,
        14.65,
        117.36,
        104.46,
        74.93,
        66.15,
        62.53,
        148723000000,
        41.11,
        93.33,
        130.52,
        0.143,
        4.08,
        0.35,
        2.06,
        -0.46,
        239.79,
        59.34,
        'Buy',
        1803470400,
      ],
    });
    expect(mapped).not.toBeNull();
    expect(mapped!.symbol).toBe('NVDA');
    expect(mapped!.peTtm).toBeCloseTo(16.17, 2);
    expect(mapped!.roicPct).toBeCloseTo(104.46, 2);
    expect(mapped!.fcfYieldPct).toBeCloseTo(4.1, 1);
    expect(mapped!.analystRating).toBe('Buy');
    expect(mapped!.targetUpsidePct).toBeCloseTo(59.34, 2);
  });

  it.skipIf(!SAMPLE_FILE || !existsSync(SAMPLE_FILE))(
    'evaluates all 9 watchlist titles from real .portfolio file with technicals, correlation & fundamentals',
    () => {
      const buf = readFileSync(SAMPLE_FILE);
      const client = parsePortfolioBinary(buf);
      expect(client.watchlists.length).toBeGreaterThanOrEqual(1);

      const wl = client.watchlists[0];
      expect(wl.securityUuids.length).toBeGreaterThanOrEqual(9);

      const snap = buildPortfolioSnapshot(client);

      // Provide sample fundamentals for NVIDIA (strong compounder) & Bayer (challenged turnaround)
      const tomorrowIso = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
      const fundMap: Record<string, SecurityFundamentals> = {
        US67066G1040: {
          key: 'US67066G1040',
          symbol: 'NVDA',
          exchange: 'NASDAQ',
          description: 'NVIDIA Corporation',
          currency: 'USD',
          sector: 'Electronic Technology',
          industry: 'Semiconductors',
          isEtf: false,
          closeInListingCcy: 150.49,
          marketCap: 3.62e12,
          peTtm: 16.2,
          pegRatio: 0.12,
          pbRatio: null,
          psRatio: 9.98,
          evToEbitda: 14.65,
          fcfYieldPct: 4.1,
          dividendYieldPct: 0.35,
          roePct: 117.4,
          roicPct: 104.5,
          grossMarginPct: 74.9,
          operatingMarginPct: 66.2,
          netMarginPct: 62.5,
          freeCashFlow: 148.7e9,
          fcfMarginPct: 41.1,
          debtToEquity: 0.14,
          currentRatio: 4.08,
          revenueGrowthYoYPct: 93.3,
          epsGrowthYoYPct: 130.5,
          beta: 2.06,
          tvTechnicalRating: 0.2,
          analystRating: 'StrongBuy',
          targetPrice1Y: 239.8,
          targetUpsidePct: 59.3,
          nextEarningsDate: null,
          terPct: null,
          fetchedAt: Date.now(),
        },
        DE000BAY0017: {
          key: 'DE000BAY0017',
          symbol: 'BAYN',
          exchange: 'XETR',
          description: 'Bayer AG',
          currency: 'EUR',
          sector: 'Health Technology',
          industry: 'Pharmaceuticals',
          isEtf: false,
          closeInListingCcy: 52.9,
          marketCap: 56.9e9,
          peTtm: null,
          pegRatio: null,
          pbRatio: 1.78,
          psRatio: 1.13,
          evToEbitda: 8.6,
          fcfYieldPct: 2.1,
          dividendYieldPct: 0.2,
          roePct: -4.9,
          roicPct: -2.5,
          grossMarginPct: 58.0,
          operatingMarginPct: 12.5,
          netMarginPct: -3.2,
          freeCashFlow: 1.2e9,
          fcfMarginPct: 2.5,
          debtToEquity: 1.49,
          currentRatio: 1.05,
          revenueGrowthYoYPct: -0.2,
          epsGrowthYoYPct: -40.0,
          beta: 1.09,
          tvTechnicalRating: 0.08,
          analystRating: 'Hold',
          targetPrice1Y: 55.0,
          targetUpsidePct: 4.0,
          nextEarningsDate: tomorrowIso, // imminent earnings warning test
          terPct: null,
          fetchedAt: Date.now(),
        },
      };

      const evals = evaluateWatchlist(snap, wl.securityUuids, fundMap);
      expect(evals.length).toBe(wl.securityUuids.length);

      let withSma200 = 0;
      for (const ev of evals) {
        expect(ev.compositeScore).toBeGreaterThanOrEqual(0);
        expect(ev.compositeScore).toBeLessThanOrEqual(100);
        if (ev.technicals.sma200 != null) withSma200++;
        expect(ev.bullPoints.length).toBeGreaterThan(0);
        expect(ev.bearPoints.length).toBeGreaterThan(0);
        expect(getFundamentalsKey(ev.security).length).toBeGreaterThan(0);
      }
      expect(withSma200).toBeGreaterThanOrEqual(Math.floor(evals.length * 0.85));

      const nvda = evals.find((e) => e.security.isin === 'US67066G1040')!;
      const bayer = evals.find((e) => e.security.isin === 'DE000BAY0017')!;
      const amzn = evals.find((e) => e.security.isin === 'US0231351067')!;
      const asml = evals.find((e) => e.security.isin === 'NL0010273215')!;
      expect(nvda.compositeScore).toBeGreaterThan(bayer.compositeScore + 15);
      // NVDA may be gated to HOLD ('Abwärtstrend') if its real chart is currently below SMA200
      if ((nvda.pillars.find((p) => p.id === 'technical')?.score ?? 0) >= 46) {
        expect(nvda.recommendation === 'STRONG_BUY' || nvda.recommendation === 'BUY').toBe(true);
      } else {
        expect(nvda.recommendation).toBe('HOLD');
      }
      expect(nvda.archetype.id).toBe('QUALITY_COMPOUNDER');
      expect(nvda.ruleOf40).toBeNull(); // Rule of 40 restricted to HIGH_GROWTH_TECH
      expect(bayer.archetype.id).toBe('CYCLICAL');
      // Guard: stocks without loaded fundamentals must NEVER falsely get STRONG_BUY or BUY
      expect(amzn.hasFundamentals).toBe(false);
      expect(amzn.recommendation === 'STRONG_BUY' || amzn.recommendation === 'BUY').toBe(false);
      // ASML indirect ETF exposure and source ETFs are tracked cleanly
      expect(asml.portfolioFit.alreadyOwnedIndirectEtfPct).toBeGreaterThan(0.15);
      expect(asml.portfolioFit.indirectSources.length).toBeGreaterThan(0);
      // Audited fix: Amazon weekly correlation to tech-heavy portfolio must be realistic (> 0.35, not bogus 0.06!)
      expect(amzn.portfolioFit.portfolioCorrelation).not.toBeNull();
      expect(amzn.portfolioFit.portfolioCorrelation!).toBeGreaterThan(0.35);
      // Bayer imminent earnings warning triggers!
      expect(bayer.daysToEarnings).toBeGreaterThanOrEqual(2);
      expect(bayer.daysToEarnings).toBeLessThanOrEqual(4);
      expect(bayer.bearPoints.some((p) => p.includes('Quartalszahlen'))).toBe(true);

      // Audited fix: Stock-Picking Scorecard preserves positive alpha on closed winners (e.g. ASML/NVIDIA)
      const audit = snap.getProAudit();
      const closedWinners = audit.sleeves.evaluatedStockPicks.filter(
        (p) => !p.isOpen && p.alphaPaPct > 5 && p.activeEuroDiff > 100
      );
      expect(closedWinners.length).toBeGreaterThan(3);
      // Closed ETFs should not pollute single-stock picking audit
      expect(
        audit.sleeves.evaluatedStockPicks.some((p) => p.name.toUpperCase().includes('XTR.'))
      ).toBe(false);

      console.log(
        '[Watchlist Advisor Verified]',
        evals.map((e) => ({
          name: e.security.name.slice(0, 22),
          score: e.compositeScore,
          verdict: e.recommendationLabel,
          rsi: e.technicals.rsi14?.toFixed(0),
          sma200Dist: e.technicals.distSma200Pct?.toFixed(1) + '%',
          corr: e.portfolioFit.portfolioCorrelation?.toFixed(2),
          overlapPct: e.portfolioFit.totalExistingExposurePct.toFixed(1) + '%',
        }))
      );
      console.log('[Stock-Picking Scorecard Post-Audit]', {
        evaluated: audit.sleeves.evaluatedStockPicks.length,
        hitRatePct: audit.sleeves.stockPickingHitRatePct?.toFixed(1),
        avgAlphaPa: audit.sleeves.stockPickingAvgAlphaPaPct?.toFixed(2),
        weightedAlphaPa: audit.sleeves.stockPickingWeightedAlphaPaPct?.toFixed(2),
        totalActiveEur: Math.round(audit.sleeves.stockPickingTotalActiveEuroDiff),
      });
    }
  );
});
