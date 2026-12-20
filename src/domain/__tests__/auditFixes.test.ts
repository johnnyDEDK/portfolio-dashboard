import { describe, expect, it } from 'vitest';
import {
  classifyAccountCategory,
  isGermanWithholdingInstitution,
  isLiquidCashCategory,
} from '../accountClassification';
import { isoToEpochDay } from '../currency';
import { buildPortfolioSnapshot } from '../engine';
import { mapTradingViewRow } from '../fundamentalsMapper';
import { evaluatePortfolioHoldings } from '../portfolioAdvisor';
import { computeBankSellAdvice, type BankTaxEntityBreakdown } from '../proAudit';
import type { PortfolioClient } from '../types';

describe('Audit & Tax Logic Fixes (Dec 2026)', () => {
  it('1. classifies Robo-Advisors & P2P separately from liquid cash and identifies German withholding brokers', () => {
    expect(classifyAccountCategory('TradeRepublic', true)).toBe('LIQUID_CASH');
    expect(classifyAccountCategory('Consorsbank', true)).toBe('LIQUID_CASH');
    expect(classifyAccountCategory('ING Sparkonto', false)).toBe('LIQUID_CASH');
    expect(classifyAccountCategory('eTorro', false)).toBe('BROKER_CASH');
    expect(classifyAccountCategory('Allvest 90%', false)).toBe('ROBO_ADVISOR');
    expect(classifyAccountCategory('Allest 90% short', false)).toBe('ROBO_ADVISOR');
    expect(classifyAccountCategory('Quirion', false)).toBe('ROBO_ADVISOR');
    expect(classifyAccountCategory('Mintos', false)).toBe('P2P_ILLIQUID');
    expect(classifyAccountCategory('crowdestor', false)).toBe('P2P_ILLIQUID');
    expect(classifyAccountCategory('reinvest24', false)).toBe('P2P_ILLIQUID');

    expect(isLiquidCashCategory('LIQUID_CASH')).toBe(true);
    expect(isLiquidCashCategory('BROKER_CASH')).toBe(true);
    expect(isLiquidCashCategory('ROBO_ADVISOR')).toBe(false);
    expect(isLiquidCashCategory('P2P_ILLIQUID')).toBe(false);

    expect(isGermanWithholdingInstitution('Mintos', false)).toBe(false);
    expect(isGermanWithholdingInstitution('crowdestor', false)).toBe(false);
    expect(isGermanWithholdingInstitution('eTorro', false)).toBe(false);
    expect(isGermanWithholdingInstitution('Equate', false)).toBe(false);
    expect(isGermanWithholdingInstitution('TradeRepublic', true)).toBe(true);
    expect(isGermanWithholdingInstitution('Consorsbank', false)).toBe(true);
  });

  it('2. suppresses Dec-15 Verlustbescheinigung for foreign P2P (Mintos) and after Dec 15 for German banks', () => {
    const trTaxPaying: BankTaxEntityBreakdown = {
      entityId: 'acc:tr',
      name: 'TradeRepublic',
      isGermanWithholdingBroker: true,
      depotNames: ['TradeRepublic'],
      accountNames: ['TradeRepublic'],
      dividendsTaxable: 2000,
      interestGross: 0,
      realizedStockNet: 0,
      realizedOtherNet: 0,
      taxableIncomeEstimate: 2000,
      taxesPaid: 527.5,
      impliedFsaUsed: 0,
      openPositions: [],
      harvestableStockLoss: 0,
      harvestableOtherLoss: 0,
      suggestions: [],
    };
    const mintosLoss: BankTaxEntityBreakdown = {
      entityId: 'acc:mintos',
      name: 'Mintos',
      isGermanWithholdingBroker: false,
      depotNames: [],
      accountNames: ['Mintos'],
      dividendsTaxable: 0,
      interestGross: 0,
      realizedStockNet: 0,
      realizedOtherNet: -500,
      taxableIncomeEstimate: 0,
      taxesPaid: 0,
      impliedFsaUsed: 0,
      openPositions: [],
      harvestableStockLoss: 0,
      harvestableOtherLoss: 0,
      suggestions: [],
    };
    const deBankLoss: BankTaxEntityBreakdown = {
      ...mintosLoss,
      entityId: 'acc:cb',
      name: 'Consorsbank',
      isGermanWithholdingBroker: true,
    };

    // Foreign P2P (Mintos): NEVER triggers German § 43a Dec-15 certificate even on Dec 10!
    const mintosBeforeDec15 = computeBankSellAdvice(
      mintosLoss,
      null,
      [trTaxPaying, mintosLoss],
      '2026-12-10'
    );
    expect(mintosBeforeDec15.some((s) => s.kind === 'CROSS_BANK_CERT_DEC15')).toBe(false);

    // German domestic bank: triggers before Dec 15, suppressed after Dec 15 (e.g. Dec 19)!
    const deBeforeDec15 = computeBankSellAdvice(
      deBankLoss,
      null,
      [trTaxPaying, deBankLoss],
      '2026-12-10'
    );
    expect(deBeforeDec15.some((s) => s.kind === 'CROSS_BANK_CERT_DEC15')).toBe(true);

    const deAfterDec15 = computeBankSellAdvice(
      deBankLoss,
      null,
      [trTaxPaying, deBankLoss],
      '2026-12-19'
    );
    expect(deAfterDec15.some((s) => s.kind === 'CROSS_BANK_CERT_DEC15')).toBe(false);
  });

  it('3 & 4 & 5b. prevents pair-trade double counting, fixes § 23 crypto loss logic, and suppresses <30d XIRR artifacts', () => {
    const client: PortfolioClient = {
      version: 70,
      baseCurrency: 'EUR',
      accounts: [{ uuid: 'acc-tr', name: 'TradeRepublic', currencyCode: 'EUR', isRetired: false }],
      portfolios: [
        { uuid: 'port-tr', name: 'TradeRepublic', referenceAccountUuid: 'acc-tr', isRetired: false },
      ],
      securities: [
        {
          uuid: 'sec-winner',
          name: 'Alphabet Inc.',
          currencyCode: 'EUR',
          isRetired: false,
          prices: [
            { date: '2026-01-05', epochDay: isoToEpochDay('2026-01-05'), close: 100 },
            { date: '2026-12-19', epochDay: isoToEpochDay('2026-12-19'), close: 180 },
          ],
        },
        {
          uuid: 'sec-loser',
          name: 'Novo Nordisk',
          currencyCode: 'EUR',
          isRetired: false,
          prices: [
            { date: '2026-01-05', epochDay: isoToEpochDay('2026-01-05'), close: 100 },
            { date: '2026-12-19', epochDay: isoToEpochDay('2026-12-19'), close: 50 },
          ],
        },
        {
          uuid: 'sec-btc',
          name: 'Bitcoin',
          currencyCode: 'EUR',
          isRetired: false,
          prices: [
            { date: '2026-01-05', epochDay: isoToEpochDay('2026-01-05'), close: 90000 },
            { date: '2026-12-19', epochDay: isoToEpochDay('2026-12-19'), close: 70000 },
          ],
        },
        {
          uuid: 'sec-fastly',
          name: 'Fastly Inc.',
          currencyCode: 'EUR',
          isRetired: false,
          prices: [
            { date: '2026-12-10', epochDay: isoToEpochDay('2026-12-10'), close: 10 },
            { date: '2026-12-19', epochDay: isoToEpochDay('2026-12-19'), close: 12 },
          ],
        },
      ],
      transactions: [
        {
          uuid: 't0',
          type: 'DEPOSIT',
          date: '2026-01-05',
          timestamp: Date.parse('2026-01-05'),
          amount: 10000,
          currencyCode: 'EUR',
          shares: 0,
          accountUuid: 'acc-tr',
          units: [],
        },
        // Buy & sell Alphabet partially to create +1,000 € realized stock gain YTD at TradeRepublic!
        {
          uuid: 't1',
          type: 'PURCHASE',
          date: '2026-01-05',
          timestamp: Date.parse('2026-01-05'),
          amount: 2000,
          currencyCode: 'EUR',
          shares: 20,
          portfolioUuid: 'port-tr',
          accountUuid: 'acc-tr',
          securityUuid: 'sec-winner',
          units: [],
        },
        {
          uuid: 't2',
          type: 'SALE',
          date: '2026-06-01',
          timestamp: Date.parse('2026-06-01'),
          amount: 2000,
          currencyCode: 'EUR',
          shares: 10,
          portfolioUuid: 'port-tr',
          accountUuid: 'acc-tr',
          securityUuid: 'sec-winner',
          units: [],
        },
        // Buy Novo Nordisk -> -500 € unrealized loss (< +1,000 € YTD realized stock gain at same bank!)
        {
          uuid: 't3',
          type: 'PURCHASE',
          date: '2026-01-05',
          timestamp: Date.parse('2026-01-05'),
          amount: 1000,
          currencyCode: 'EUR',
          shares: 10,
          portfolioUuid: 'port-tr',
          accountUuid: 'acc-tr',
          securityUuid: 'sec-loser',
          units: [],
        },
        // Buy Bitcoin on 2026-01-05 -> still < 1 year on 2026-12-19 (17 days left), IN LOSS (-400 €)!
        {
          uuid: 't4',
          type: 'PURCHASE',
          date: '2026-01-05',
          timestamp: Date.parse('2026-01-05'),
          amount: 1800,
          currencyCode: 'EUR',
          shares: 0.02,
          portfolioUuid: 'port-tr',
          accountUuid: 'acc-tr',
          securityUuid: 'sec-btc',
          units: [],
        },
        // Short-term Fastly trade held for only 9 days -> must NOT emit exploded annualized XIRR!
        {
          uuid: 't5',
          type: 'PURCHASE',
          date: '2026-12-10',
          timestamp: Date.parse('2026-12-10'),
          amount: 1000,
          currencyCode: 'EUR',
          shares: 100,
          portfolioUuid: 'port-tr',
          accountUuid: 'acc-tr',
          securityUuid: 'sec-fastly',
          units: [],
        },
      ],
      taxonomies: [],
      watchlists: [],
      dashboards: [],
      properties: {},
    };

    const snap = buildPortfolioSnapshot(client);

    // Fix 5b: Fastly held only 9 days -> xirrPct must be null (no +730% artifact)
    const fastlyHolding = snap.holdings.find((h) => h.security.uuid === 'sec-fastly')!;
    expect(fastlyHolding.xirrPct).toBeNull();
    expect(fastlyHolding.unrealizedGainPct).toBeCloseTo(20, 1);

    const { evaluations } = evaluatePortfolioHoldings(snap, {}, undefined, { 'acc:acc-tr': 0 });

    // Fix 3: TradeRepublic has +1,000 € realized stock gain YTD and -500 € Novo loss ->
    // 0 € remaining stock loss buffer for trimming Alphabet (no double-counting!)
    const alphabetEval = evaluations.find((e) => e.security.uuid === 'sec-winner')!;
    expect(alphabetEval.taxImpact.bankTaxContext?.sameBankLossPotEur).toBe(0);

    // Fix 4: Bitcoin in LOSS (< 1Y, 17 days until 1Y expiry) -> NEVER TAX_LOCKED_HOLD, must suggest § 23 Verlust-Harvesting!
    const btcEval = evaluations.find((e) => e.security.uuid === 'sec-btc')!;
    expect(btcEval.holdingAction).not.toBe('TAX_LOCKED_HOLD');
    expect(btcEval.taxImpact.taxOptimizationTip).toContain('Verlust-Harvesting');
  });

  it('5a. discards corrupted negative TradingView ROIC when margins and ROE are strongly positive (Novo Nordisk)', () => {
    const fakeRow: unknown[] = new Array(50).fill(null);
    fakeRow[0] = 'NVO';
    fakeRow[1] = 'Novo Nordisk A/S';
    fakeRow[2] = 'NYSE';
    fakeRow[3] = 'USD';
    fakeRow[4] = 'Health Technology';
    fakeRow[5] = 'Pharmaceuticals';
    fakeRow[6] = 100; // close
    fakeRow[7] = 400e9; // marketCap
    fakeRow[13] = 75; // ROE +75%
    fakeRow[14] = -25; // corrupted ROIC -25%
    fakeRow[15] = 84; // gross margin 84%
    fakeRow[16] = 44; // operating margin 44%
    fakeRow[17] = 35; // net margin 35%

    const mapped = mapTradingViewRow('NVO', { s: 'NYSE:NVO', d: fakeRow })!;
    expect(mapped).not.toBeNull();
    expect(mapped.roePct).toBe(75);
    expect(mapped.operatingMarginPct).toBe(44);
    expect(mapped.roicPct).toBeNull();
  });
});
