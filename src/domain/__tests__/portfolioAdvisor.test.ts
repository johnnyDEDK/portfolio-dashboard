import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parsePortfolioBinary } from '../../parser/portfolioParser';
import { buildPortfolioSnapshot } from '../engine';
import type { SecurityFundamentals } from '../fundamentalsMapper';
import { evaluatePortfolioHoldings } from '../portfolioAdvisor';

const foundPortfolio = readdirSync(process.cwd()).find((f) => f.endsWith('.portfolio'));
const SAMPLE_FILE = foundPortfolio ? resolve(process.cwd(), foundPortfolio) : '';

function makeFund(overrides: Partial<SecurityFundamentals>): SecurityFundamentals {
  return {
    key: 'TEST',
    symbol: 'TEST',
    exchange: 'XETR',
    description: 'Test Corp',
    currency: 'EUR',
    sector: 'Finance',
    industry: 'Insurance',
    isEtf: false,
    closeInListingCcy: 100,
    marketCap: 100e9,
    peTtm: 18,
    pegRatio: 1.4,
    pbRatio: 2.5,
    psRatio: 2.0,
    evToEbitda: 12,
    fcfYieldPct: 4.5,
    dividendYieldPct: 2.5,
    roePct: 16,
    roicPct: 14,
    grossMarginPct: 45,
    operatingMarginPct: 18,
    netMarginPct: 12,
    freeCashFlow: 4.5e9,
    fcfMarginPct: 15,
    debtToEquity: 0.4,
    currentRatio: 1.6,
    revenueGrowthYoYPct: 10,
    epsGrowthYoYPct: 12,
    beta: 1.0,
    tvTechnicalRating: 0.2,
    analystRating: 'Buy',
    targetPrice1Y: 120,
    targetUpsidePct: 20,
    nextEarningsDate: null,
    terPct: null,
    fetchedAt: Date.now(),
    ...overrides,
  };
}

describe('Portfolio Holdings Research & Tax-Aware CIO Advisor', () => {
  it.skipIf(!SAMPLE_FILE || !existsSync(SAMPLE_FILE))(
    'evaluates all open holdings with German tax impact, concentration alerts, and CIO summary',
    () => {
      const buf = readFileSync(SAMPLE_FILE);
      const client = parsePortfolioBinary(buf);
      const snap = buildPortfolioSnapshot(client);

      // Find Allianz (large gain + >8% concentration), an Equity ETF, and a stock in loss
      const allianz = snap.holdings.find((h) => h.security.isin === 'DE0008404005');
      const msciAcwi = snap.holdings.find((h) => h.security.isin === 'LU1829220216');
      const lossStock = snap.holdings.find(
        (h) =>
          h.unrealizedGain < -50 &&
          !/ETF|UCITS|MSCI|FTSE|STOXX|BITCOIN|ETHEREUM|SOLANA/i.test(h.security.name)
      );
      const highGainStock = snap.holdings.find(
        (h) =>
          h.security.isin &&
          h.security.isin !== 'DE0008404005' &&
          h.unrealizedGainPct > 100 &&
          !/ETF|UCITS|MSCI|FTSE|STOXX|BITCOIN|ETHEREUM|SOLANA/i.test(h.security.name)
      );

      const soonIso = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
      const fundMap: Record<string, SecurityFundamentals> = {};

      if (allianz?.security.isin) {
        fundMap[allianz.security.isin] = makeFund({
          key: allianz.security.isin,
          symbol: 'ALV',
          peTtm: 14.5,
          roicPct: 18,
          revenueGrowthYoYPct: 8,
          targetUpsidePct: 12,
          nextEarningsDate: soonIso,
        });
      }

      if (lossStock?.security.isin) {
        // Weak fundamentals + Sell rating on a losing stock -> should trigger SELL_CANDIDATE + taxLossCreditEur!
        fundMap[lossStock.security.isin] = makeFund({
          key: lossStock.security.isin,
          symbol: 'WEAK',
          peTtm: 85,
          pegRatio: 4.5,
          roicPct: -5,
          roePct: -8,
          grossMarginPct: 18,
          operatingMarginPct: -4,
          netMarginPct: -6,
          fcfMarginPct: -3,
          fcfYieldPct: -2,
          revenueGrowthYoYPct: -8,
          epsGrowthYoYPct: -35,
          debtToEquity: 2.8,
          analystRating: 'Sell',
          targetUpsidePct: -15,
        });
      }

      if (highGainStock?.security.isin) {
        // Moderately weak fundamentals (score ~42) on a >100% winner -> heavy tax drag -> TAX_LOCKED_HOLD!
        fundMap[highGainStock.security.isin] = makeFund({
          key: highGainStock.security.isin,
          symbol: 'LOCKED',
          peTtm: 55,
          pegRatio: 3.1,
          roicPct: 6,
          roePct: 7,
          grossMarginPct: 28,
          operatingMarginPct: 5,
          netMarginPct: 2,
          fcfMarginPct: 3,
          fcfYieldPct: 1.0,
          revenueGrowthYoYPct: 1,
          epsGrowthYoYPct: -8,
          debtToEquity: 1.5,
          analystRating: 'Hold',
          targetUpsidePct: -4,
        });
      }

      const { evaluations, summary } = evaluatePortfolioHoldings(snap, fundMap);

      expect(evaluations.length).toBe(snap.holdings.length);
      expect(summary.totalHoldingsCount).toBe(snap.holdings.length);
      expect(summary.weightedPortfolioScore).toBeGreaterThanOrEqual(20);
      expect(summary.weightedPortfolioScore).toBeLessThanOrEqual(100);
      expect(summary.weightedStockPe).not.toBeNull();
      expect(summary.weightedStockRoicPct).not.toBeNull();

      // Allianz: single-stock concentration (>8%) + tax drag & earnings radar
      if (allianz) {
        const alvEv = evaluations.find((e) => e.security.uuid === allianz.security.uuid)!;
        expect(alvEv.isOverweightConcentration).toBe(true);
        expect(alvEv.holdingAction).toBe('TRIM_REBALANCE');
        expect(alvEv.taxImpact.effectiveTaxRatePct).toBeCloseTo(26.375, 2);
        expect(alvEv.taxImpact.reinvestmentHurdlePct).toBeGreaterThan(10);
        expect(summary.earningsSoon.some((e) => e.security.uuid === allianz.security.uuid)).toBe(true);
        expect(summary.earningsSoonWeightPct).toBeGreaterThan(8);
      }

      // Equity ETF: 30% Teilfreistellung -> effective tax rate 18.4625%
      if (msciAcwi) {
        const acwiEv = evaluations.find((e) => e.security.uuid === msciAcwi.security.uuid)!;
        expect(acwiEv.taxImpact.teilfreistellungPct).toBe(30);
        expect(acwiEv.taxImpact.effectiveTaxRatePct).toBeCloseTo(18.4625, 2);
      }

      // Weak losing stock -> SELL_CANDIDATE with harvestable Tax-Loss Credit!
      if (lossStock) {
        const lossEv = evaluations.find((e) => e.security.uuid === lossStock.security.uuid)!;
        expect(lossEv.holdingAction).toBe('SELL_CANDIDATE');
        expect(lossEv.taxImpact.taxLossCreditEur).toBeGreaterThan(10);
        expect(lossEv.taxImpact.reinvestmentHurdlePct).toBe(0);
      }

      // Weak high-gain stock -> TAX_LOCKED_HOLD (recognizes heavy German tax hurdle!) or unlocked via loss pot
      if (highGainStock) {
        const lockEv = evaluations.find((e) => e.security.uuid === highGainStock.security.uuid)!;
        expect(lockEv.taxImpact.reinvestmentHurdlePct).toBeGreaterThan(12);
        expect(
          lockEv.holdingAction === 'TAX_LOCKED_HOLD' ||
            lockEv.holdingAction === 'TRIM_REBALANCE' ||
            lockEv.holdingAction === 'SELL_CANDIDATE'
        ).toBe(true);
      }

      // German Tax-Loss Optimization & Pair-Trade matching must be populated from Tax Cockpit
      const taxOpt = summary.taxOptimization;
      expect(taxOpt.harvestableStockLossEur + taxOpt.harvestableOtherLossTaxableEur).toBeGreaterThan(0);
      expect(taxOpt.totalPotentialTaxShieldEur).toBeGreaterThan(40);
      expect(taxOpt.lossCandidateUuids.length).toBeGreaterThan(0);
      expect(taxOpt.suggestedPairTrade).not.toBeNull();
      expect(taxOpt.suggestedPairTrade!.taxFreeTrimValueEur).toBeGreaterThan(300);
      expect(taxOpt.suggestedPairTrade!.taxSavedEur).toBeGreaterThan(50);

      // Allianz (stock winner) must obey bank silos (§ 43a Abs. 3 EStG):
      // either same-bank tax-free trim if its depot has losses, OR cross-bank Dec-15 Verlustbescheinigung hint
      if (allianz) {
        const alvEv = evaluations.find((e) => e.security.uuid === allianz.security.uuid)!;
        const bCtx = alvEv.taxImpact.bankTaxContext;
        expect(bCtx).toBeDefined();
        if ((bCtx?.sameBankLossPotEur ?? 0) >= 50) {
          expect(alvEv.taxImpact.availableLossPotOffsetEur).toBeGreaterThan(0);
          expect(alvEv.taxImpact.taxFreeTrimValueEur).toBeGreaterThan(500);
          expect(alvEv.taxImpact.taxOptimizationTip).toContain('steuerfrei');
        } else if ((bCtx?.crossBankLossPotEur ?? 0) >= 100) {
          expect(bCtx?.requiresCrossBankCertDec15).toBe(true);
          expect(alvEv.taxImpact.taxOptimizationTip).toContain('Verlustbescheinigung');
        }
      }

      // Losing stock should carry concrete Aktien-Verlusttopf tip
      if (lossStock) {
        const lossEv = evaluations.find((e) => e.security.uuid === lossStock.security.uuid)!;
        expect(lossEv.taxImpact.taxOptimizationTip).toContain('Verlusttopf');
      }

      expect(summary.cioInsights.some((i) => i.title.includes('Steueroptimierung'))).toBe(true);
      console.log('[Tax Optimization Verified]', {
        stockPot: Math.round(taxOpt.existingStockLossPotEur + taxOpt.harvestableStockLossEur),
        otherPotTaxable: Math.round(taxOpt.existingOtherLossPotEur + taxOpt.harvestableOtherLossTaxableEur),
        taxShieldEur: Math.round(taxOpt.totalPotentialTaxShieldEur),
        pairTrade: taxOpt.suggestedPairTrade
          ? {
              winner: taxOpt.suggestedPairTrade.winnerName,
              taxFreeTrimEur: Math.round(taxOpt.suggestedPairTrade.taxFreeTrimValueEur),
              taxSavedEur: Math.round(taxOpt.suggestedPairTrade.taxSavedEur),
            }
          : null,
      });
    }
  );
});
