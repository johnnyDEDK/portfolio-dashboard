import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildPortfolioSnapshot } from '../engine';
import { computeBankSellAdvice, computeRemainingBankLossPots } from '../proAudit';
import { evaluatePortfolioHoldings } from '../portfolioAdvisor';
import type { PortfolioClient } from '../types';
import { deduplicateSecurities, parsePortfolioBinary } from '../../parser/portfolioParser';

function findRealPortfolioPath(): string | null {
  const files = fs.readdirSync(process.cwd()).filter((f) => f.endsWith('.portfolio'));
  return files.length > 0 ? path.resolve(process.cwd(), files[0]) : null;
}
const REAL_PORTFOLIO_PATH = findRealPortfolioPath();

function makeSyntheticClient(): PortfolioClient {
  return {
    version: 70,
    baseCurrency: 'EUR',
    accounts: [
      { uuid: 'acc-tr', name: 'TradeRepublic', currencyCode: 'EUR', isRetired: false },
      { uuid: 'acc-cb', name: 'Consorsbank', currencyCode: 'EUR', isRetired: false },
    ],
    portfolios: [
      { uuid: 'port-tr', name: 'TradeRepublic Depot', referenceAccountUuid: 'acc-tr', isRetired: false },
      { uuid: 'port-cb', name: 'Consorsbank Depot', referenceAccountUuid: 'acc-cb', isRetired: false },
    ],
    securities: [
      {
        uuid: 'sec-stock',
        name: 'Allianz SE',
        isin: 'DE0008404005',
        currencyCode: 'EUR',
        isRetired: false,
        prices: [
          { date: '2024-01-10', epochDay: 19732, close: 50 },
          { date: '2026-06-01', epochDay: 20605, close: 130 },
          { date: '2026-11-20', epochDay: 20777, close: 140 },
        ],
        latest: { date: '2026-11-20', epochDay: 20777, close: 140 },
      },
      {
        uuid: 'sec-loser',
        name: 'Bayer AG',
        isin: 'DE000BAY0017',
        currencyCode: 'EUR',
        isRetired: false,
        prices: [
          { date: '2025-01-10', epochDay: 20098, close: 100 },
          { date: '2026-06-01', epochDay: 20605, close: 60 },
        ],
        latest: { date: '2026-11-20', epochDay: 20777, close: 60 },
      },
      {
        uuid: 'sec-etf',
        name: 'iShares Core MSCI World UCITS ETF',
        isin: 'IE00B4L5Y983',
        currencyCode: 'EUR',
        isRetired: false,
        prices: [
          { date: '2025-01-10', epochDay: 20098, close: 80 },
          { date: '2026-11-20', epochDay: 20777, close: 120 },
        ],
        latest: { date: '2026-11-20', epochDay: 20777, close: 120 },
      },
    ],
    transactions: [
      // Deposits
      { uuid: 't0', type: 'DEPOSIT', date: '2024-01-05', timestamp: Date.parse('2024-01-05'), amount: 10000, currencyCode: 'EUR', shares: 0, accountUuid: 'acc-cb', units: [] },
      { uuid: 't1', type: 'DEPOSIT', date: '2025-01-05', timestamp: Date.parse('2025-01-05'), amount: 10000, currencyCode: 'EUR', shares: 0, accountUuid: 'acc-tr', units: [] },

      // Depot-separated FIFO test (§ 20 Abs. 4 S. 7 EStG):
      // Same stock bought cheap at Consorsbank (10 shares @ 50 € = 500 €) and later expensive at TradeRepublic (10 shares @ 120 € = 1200 €)
      { uuid: 't2', type: 'PURCHASE', date: '2024-01-10', timestamp: Date.parse('2024-01-10'), amount: 500, currencyCode: 'EUR', shares: 10, portfolioUuid: 'port-cb', accountUuid: 'acc-cb', securityUuid: 'sec-stock', units: [] },
      { uuid: 't3', type: 'PURCHASE', date: '2026-02-01', timestamp: Date.parse('2026-02-01'), amount: 1200, currencyCode: 'EUR', shares: 10, portfolioUuid: 'port-tr', accountUuid: 'acc-tr', securityUuid: 'sec-stock', units: [] },
      // Sell 5 shares at TradeRepublic @ 130 € = 650 € -> per-depot FIFO gain MUST be 650 - 5*120 = +50 € (NOT 650 - 5*50 = +400 €!)
      { uuid: 't4', type: 'SALE', date: '2026-06-01', timestamp: Date.parse('2026-06-01'), amount: 650, currencyCode: 'EUR', shares: 5, portfolioUuid: 'port-tr', accountUuid: 'acc-tr', securityUuid: 'sec-stock', units: [] },

      // Bank-silo loss at Consorsbank: buy 10 Bayer @ 100 €, sell 10 @ 60 € -> -400 € realized stock loss at Consorsbank
      { uuid: 't5', type: 'PURCHASE', date: '2025-01-10', timestamp: Date.parse('2025-01-10'), amount: 1000, currencyCode: 'EUR', shares: 10, portfolioUuid: 'port-cb', accountUuid: 'acc-cb', securityUuid: 'sec-loser', units: [] },
      { uuid: 't6', type: 'SALE', date: '2026-06-01', timestamp: Date.parse('2026-06-01'), amount: 600, currencyCode: 'EUR', shares: 10, portfolioUuid: 'port-cb', accountUuid: 'acc-cb', securityUuid: 'sec-loser', units: [] },

      // ETF winner at Consorsbank (20 shares @ 80 € = 1600 €, now 2400 € -> +800 € gross, +560 € taxable after 30% TFS)
      { uuid: 't7', type: 'PURCHASE', date: '2025-01-10', timestamp: Date.parse('2025-01-10'), amount: 1600, currencyCode: 'EUR', shares: 20, portfolioUuid: 'port-cb', accountUuid: 'acc-cb', securityUuid: 'sec-etf', units: [] },

      // Reverse-engineered FSA test at TradeRepublic:
      // 1400 € gross interest + 50 € realized stock gain = 1450 € taxable; 118.6875 € tax paid (450 € * 0.26375) -> implied FSA used = exactly 1000.00 €!
      {
        uuid: 't8',
        type: 'INTEREST',
        date: '2026-10-01',
        timestamp: Date.parse('2026-10-01'),
        amount: 1400 - 118.6875,
        currencyCode: 'EUR',
        shares: 0,
        accountUuid: 'acc-tr',
        units: [{ type: 'TAX', amount: 118.6875, currencyCode: 'EUR' }],
      },
    ],
    taxonomies: [],
    watchlists: [],
    dashboards: [],
    properties: {},
  };
}

describe('German Per-Bank Tax Cockpit (§ 20 & § 43a EStG)', () => {
  it('enforces per-depot FIFO, reverse-engineers exact FSA used, and detects cross-bank Dec-15 loss certificate need', () => {
    const snap = buildPortfolioSnapshot(makeSyntheticClient());
    const tax = snap.getProAudit().tax;
    const yr2026 = tax.yearlyBreakdowns[2026];
    expect(yr2026).toBeDefined();

    const tr = yr2026.banks.find((b) => b.name === 'TradeRepublic')!;
    const cb = yr2026.banks.find((b) => b.name === 'Consorsbank')!;
    expect(tr).toBeDefined();
    expect(cb).toBeDefined();

    // 1) Per-depot FIFO (§ 20 Abs. 4 S. 7 EStG): TradeRepublic sale realized +50 €, NOT +400 € from Consorsbank's older cheap lot!
    expect(tr.realizedStockNet).toBeCloseTo(50, 2);
    // Consorsbank still holds all 10 cheap Allianz shares at 500 € cost basis (unrealized gain = 1400 - 500 = +900 €)
    const cbAllianz = cb.openPositions.find((p) => p.securityUuid === 'sec-stock')!;
    expect(cbAllianz.shares).toBeCloseTo(10, 4);
    expect(cbAllianz.costBasis).toBeCloseTo(500, 2);

    // 2) Exact FSA reverse-engineering: 1450 € taxable - 118.6875 / 0.26375 (450 €) = 1000.00 € implicitly exempted!
    expect(tr.taxableIncomeEstimate).toBeCloseTo(1450, 2);
    expect(tr.taxesPaid).toBeCloseTo(118.6875, 2);
    expect(tr.impliedFsaUsed).toBeCloseTo(1000, 1);

    // 3) Bank-silo isolation: Consorsbank has -400 € stock loss while TradeRepublic paid taxes -> Dec 15 certificate hint!
    expect(cb.realizedStockNet).toBeCloseTo(-400, 2);
    expect(cb.suggestions.some((s) => s.kind === 'CROSS_BANK_CERT_DEC15')).toBe(true);
    expect(yr2026.crossBankHints.length).toBeGreaterThanOrEqual(1);

    // 4) Remaining-FSA sell advice when user enters a 500 € FSA at Consorsbank (which has 0 € taxable income + open ETF winner!)
    const cbAdvice = computeBankSellAdvice(cb, 500, yr2026.banks);
    const fsaTip = cbAdvice.find((s) => s.kind === 'USE_REMAINING_FSA');
    expect(fsaTip).toBeDefined();
    expect(fsaTip!.securityName).toContain('MSCI World');
    expect(fsaTip!.estimatedTaxSavedEur).toBeGreaterThan(100);

    // 5) CIO Cockpit / portfolioAdvisor integration: enforces bank silos, uses saved per-bank FSA & flags Dec-15 alert!
    const { evaluations, summary } = evaluatePortfolioHoldings(snap, {}, undefined, {
      [cb.entityId]: 500,
      [tr.entityId]: 500,
    });
    const etfEval = evaluations.find((e) => e.security.uuid === 'sec-etf')!;
    expect(etfEval).toBeDefined();
    expect(etfEval.taxImpact.bankTaxContext?.primaryBankName).toBe('Consorsbank');
    expect(etfEval.taxImpact.bankTaxContext?.bankRemainingFsaEur).toBeCloseTo(500, 1);
    expect(etfEval.taxImpact.bankTaxContext?.taxFreeTrimViaFsaEur).toBeGreaterThan(1000);
    expect(etfEval.taxImpact.taxOptimizationTip).toContain('Rest-FSA');
    expect(summary.taxOptimization.crossBankDec15AlertBanks).toContain('Consorsbank');
    expect(summary.cioInsights.some((i) => i.title.includes('15.12.'))).toBe(true);
  });

  it('satisfies cent-exact tax sum & per-depot FIFO share accounting identities on the real .portfolio file', () => {
    if (!REAL_PORTFOLIO_PATH || !fs.existsSync(REAL_PORTFOLIO_PATH)) return;
    const buf = fs.readFileSync(REAL_PORTFOLIO_PATH);
    const client = deduplicateSecurities(parsePortfolioBinary(new Uint8Array(buf)));
    const snap = buildPortfolioSnapshot(client);
    const tax = snap.getProAudit().tax;
    const curYear = tax.yearlyBreakdowns[tax.taxYear];

    // Regression: § 20 Abs. 6 S. 4 EStG — Sonstiger Verlust (-689 €) is automatically offset
    // against positive Aktiengewinne (+3,026 €) & dividends at the SAME bank -> 0 € remaining loss pot!
    const netted = computeRemainingBankLossPots({
      dividendsTaxable: 530,
      interestGross: 0,
      realizedStockNet: 3026,
      realizedOtherNet: -689,
    });
    expect(netted.remainingStockLossPot).toBe(0);
    expect(netted.remainingOtherLossPot).toBe(0);

    // On the real portfolio file, Consorsbank has net positive taxable income in 2026 -> no false Dec-15 cert alert!
    const realConsors = curYear.banks.find((b) => b.name.toLowerCase().includes('consors'));
    if (realConsors && realConsors.realizedStockNet > 0 && realConsors.taxableIncomeEstimate > 0) {
      expect(realConsors.suggestions.some((s) => s.kind === 'CROSS_BANK_CERT_DEC15')).toBe(false);
    }

    // Regression: distinct brokers sharing a referenceAccountUuid (e.g. Equate, ING, eTorro -> TradeRepublic)
    // must NEVER be merged into one tax silo!
    const realTr = curYear.banks.find((b) => b.name.toLowerCase().includes('traderepublic'));
    if (realTr) {
      expect(realTr.depotNames.length).toBe(1);
      expect(realTr.openPositions.some((p) => p.name.toLowerCase().includes('allianz'))).toBe(false);
    }

    // Accounting identity 1: sum of taxes paid across all banks === ytdTaxesPaid to the cent
    const sumBankTaxes = curYear.banks.reduce((s, b) => s + b.taxesPaid, 0);
    expect(sumBankTaxes).toBeCloseTo(tax.ytdTaxesPaid, 2);

    // Accounting identity 2: multiple historical years available for Steuerbescheinigung verification
    expect(tax.availableTaxYears.length).toBeGreaterThanOrEqual(3);
    expect(curYear.banks.length).toBeGreaterThanOrEqual(2);

    // Accounting identity 3: sum of per-depot FIFO shares across all banks matches open holdings
    const fifoSharesBySec = new Map<string, number>();
    for (const b of curYear.banks) {
      for (const pos of b.openPositions) {
        fifoSharesBySec.set(pos.securityUuid, (fifoSharesBySec.get(pos.securityUuid) ?? 0) + pos.shares);
      }
    }
    for (const h of snap.holdings) {
      const fifoSh = fifoSharesBySec.get(h.security.uuid) ?? 0;
      expect(fifoSh).toBeCloseTo(h.shares, 3);
    }
  });
});
