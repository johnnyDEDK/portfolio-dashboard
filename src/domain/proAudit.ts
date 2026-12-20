import { CurrencyConverter, epochDayToIso, getPriceOnOrBefore, isoToEpochDay } from './currency';
import { isGermanWithholdingInstitution } from './accountClassification';
import { classifySecurityLookThrough } from './lookthrough';
import { computeXirr, type DailyState, PerformanceCalculator } from './performance';
import type {
  AccountBalance,
  PortfolioClient,
  Security,
  SecurityHolding,
} from './types';

// ============================================================================
// TYPES
// ============================================================================

export type SleeveKey = 'etfs' | 'stocks' | 'crypto';

export interface SleeveMetrics {
  key: SleeveKey;
  label: string;
  color: string;
  currentValue: number;
  shareOfSecuritiesPct: number;
  totalProfit: number;
  ttwrorPct: number;
  ttwrorPaPct: number | null;
  xirrPct: number | null;
  volatilityPct: number | null;
  maxDrawdownPct: number;
  openCount: number;
  closedCount: number;
}

export interface StockPickEval {
  securityUuid: string;
  name: string;
  isOpen: boolean;
  holdingDays: number;
  investedCapital: number;
  currentValue: number;
  xirrPct: number;
  benchmarkXirrPct: number;
  alphaPaPct: number;
  activeEuroDiff: number; // actualProfit - hypotheticalBenchmarkProfit
  beatBenchmark: boolean;
  totalProfit: number;
}

export interface SleeveComparisonReport {
  sleeves: SleeveMetrics[];
  benchmarkName: string;
  stockPickingHitRatePct: number | null;
  stockPickingAvgAlphaPaPct: number | null;
  stockPickingWeightedAlphaPaPct: number | null; // capital-weighted alpha p.a.
  stockPickingTotalActiveEuroDiff: number; // sum of activeEuroDiff across all evaluated picks
  evaluatedStockPicks: StockPickEval[];
}

export interface CryptoFifoLotInfo {
  purchaseDate: string;
  unlockDate: string;
  daysHeld: number;
  daysUntilTaxFree: number; // 0 if already tax-free (> 365 days)
  isTaxFree: boolean;
  shares: number;
  costBasis: number;
  currentValue: number;
  unrealizedGain: number;
}

export interface CryptoSecurityTaxStatus {
  securityUuid: string;
  name: string;
  totalValue: number;
  taxFreeValue: number;
  taxableValue: number;
  taxFreeGain: number;
  taxableGain: number;
  nextUnlockDate: string | null;
  lots: CryptoFifoLotInfo[];
}

export interface TaxLossCandidate {
  securityUuid: string;
  name: string;
  pot: 'Aktien-Topf' | 'Sonstiger Topf (ETF)' | 'Krypto (§ 23)';
  marketValue: number;
  costBasis: number;
  unrealizedLoss: number; // negative
  unrealizedLossPct: number;
}

export interface VorabpauschaleDepotEstimate {
  depotName: string;
  etfValue: number;
  estimatedTaxEur: number;
}

export interface BankDepotPositionTaxInfo {
  securityUuid: string;
  name: string;
  depotName: string;
  pot: 'Aktien-Topf' | 'Sonstiger Topf (ETF)' | 'Krypto (§ 23)';
  shares: number;
  costBasis: number; // Strictly from THIS depot's FIFO lots (§ 20 Abs. 4 S. 7 EStG)
  marketValue: number;
  unrealizedGain: number;
  unrealizedGainPct: number;
  tfsFactor: number; // 1.0 stocks, 0.7 equity ETFs
  taxableGain: number; // unrealizedGain * tfsFactor
}

export interface BankTaxActionSuggestion {
  kind: 'USE_REMAINING_FSA' | 'BANK_INTERNAL_TLH' | 'CROSS_BANK_CERT_DEC15';
  title: string;
  detail: string;
  securityName?: string;
  suggestedSellValueEur?: number;
  estimatedTaxSavedEur?: number;
}

export interface BankTaxEntityBreakdown {
  entityId: string;
  name: string;
  /** True for German domestic withholding institutions (§ 43a EStG); false for foreign P2P/brokers (Mintos, eToro, IBKR, Equate, etc.) */
  isGermanWithholdingBroker: boolean;
  depotNames: string[];
  accountNames: string[];
  dividendsTaxable: number;
  interestGross: number;
  realizedStockNet: number;
  realizedOtherNet: number;
  taxableIncomeEstimate: number;
  taxesPaid: number;
  /** Reverse-engineered implicitly exempted income: max(0, taxableIncomeEstimate - taxesPaid / 0.26375) */
  impliedFsaUsed: number;
  openPositions: BankDepotPositionTaxInfo[];
  harvestableStockLoss: number;
  harvestableOtherLoss: number;
  suggestions: BankTaxActionSuggestion[];
}

export interface YearlyTaxSummary {
  year: number;
  dividendsTaxable: number;
  interestGross: number;
  realizedStockNet: number;
  realizedOtherNet: number;
  taxableIncomeEstimate: number;
  taxesPaid: number;
  impliedFsaUsedTotal: number;
  banks: BankTaxEntityBreakdown[];
  crossBankHints: string[];
}

export interface GermanTaxReport {
  taxYear: number;
  // Crypto § 23 EStG
  cryptoHoldings: CryptoSecurityTaxStatus[];
  cryptoTotalTaxFreeValue: number;
  cryptoTotalTaxableValue: number;
  cryptoTotalTaxFreeGain: number;
  cryptoTotalTaxableGain: number;
  // YTD Sparer-Pauschbetrag
  ytdDividendsTaxable: number; // after 30% Teilfreistellung for equity ETFs
  ytdInterestGross: number;
  ytdRealizedStockNet: number;
  ytdRealizedOtherNet: number; // ETFs after 30% Teilfreistellung
  ytdTaxableIncomeEstimate: number;
  ytdTaxesPaid: number;
  // Tax-loss harvesting
  lossCandidates: TaxLossCandidate[];
  totalHarvestableStockLoss: number;
  totalHarvestableOtherLoss: number;
  // Vorabpauschale (next January)
  basiszinsPct: number;
  estimatedVorabpauschaleTaxTotal: number;
  vorabpauschaleByDepot: VorabpauschaleDepotEstimate[];
  // Per-Bank / Per-Depot Multi-Year Tax Breakdown (§ 43a & § 20 Abs. 4 S. 7 EStG)
  availableTaxYears: number[];
  yearlyBreakdowns: Record<number, YearlyTaxSummary>;
}

export interface EtfTerItem {
  securityUuid: string;
  name: string;
  isin?: string;
  marketValue: number;
  terPct: number; // annual % e.g. 0.20
  annualCostEur: number;
  terSource: 'isin' | 'estimated';
}

export interface RedundantIndexGroup {
  indexGroup: string;
  totalValue: number;
  minTerPct: number;
  maxTerPct: number;
  etfs: Array<{ name: string; isin?: string; value: number; terPct: number }>;
}

export interface AccountYieldAuditItem {
  accountUuid: string;
  name: string;
  currencyCode: string;
  currentBalance: number;
  avgBalance12M: number;
  interestLast12M: number;
  effectiveApyPct: number;
  isIdle: boolean; // balance >= 1000 & APY < 1%
  exceedsDepositInsurance: boolean; // > 100,000 EUR
}

export interface CostAndHygieneReport {
  etfTerItems: EtfTerItem[];
  weightedEtfTerPct: number;
  weightedTotalPortfolioTerPct: number;
  annualHiddenCostEur: number;
  compoundedDrag15YrEur: number;
  redundantIndexGroups: RedundantIndexGroup[];
  accountYields: AccountYieldAuditItem[];
  totalIdleCashEur: number;
  weightedCashApyPct: number;
}

export interface PositionRiskContribution {
  securityUuid: string;
  name: string;
  sleeve: SleeveKey;
  capitalWeightPct: number; // % of securities
  riskSharePct: number; // % of portfolio equity variance
  volatilityPct: number;
  riskToWeightRatio: number; // > 1.3 = risk amplifier, < 0.8 = stabilizer
}

export interface RiskParityAndVarReport {
  // Historical VaR & CVaR
  monthlyVar95Pct: number | null;
  monthlyVar95Eur: number | null;
  monthlyCvar95Pct: number | null;
  monthlyCvar95Eur: number | null;
  dailyVar95Pct: number | null;
  dailyVar95Eur: number | null;
  dailyVar99Eur: number | null;
  // Risk contribution per holding
  positionRisks: PositionRiskContribution[];
  top5RiskSharePct: number;
  // Gain ratio of total portfolio (for accurate net-of-tax SWR)
  portfolioGainFraction: number; // unrealizedGain / totalValue
  etfShareOfGains: number; // fraction of gains eligible for 30% Teilfreistellung
}

export interface ProAuditReport {
  sleeves: SleeveComparisonReport;
  tax: GermanTaxReport;
  costAndHygiene: CostAndHygieneReport;
  riskAndVar: RiskParityAndVarReport;
}

// ============================================================================
// ETF TER & INDEX FAMILY LOOKUP
// ============================================================================

const ETF_TER_BY_ISIN: Record<string, { terPct: number; indexGroup: string }> = {
  IE00B4L5Y983: { terPct: 0.2, indexGroup: 'MSCI World' },
  IE00B0M62Q58: { terPct: 0.5, indexGroup: 'MSCI World' },
  IE00BK5BQT80: { terPct: 0.22, indexGroup: 'Global All-World (ACWI / FTSE)' },
  LU1829220216: { terPct: 0.45, indexGroup: 'Global All-World (ACWI / FTSE)' },
  IE00B3YLTY66: { terPct: 0.17, indexGroup: 'Global All-World (ACWI / FTSE)' },
  IE00BF4RFH31: { terPct: 0.35, indexGroup: 'MSCI World Small Cap' },
  IE00BYYHSQ67: { terPct: 0.38, indexGroup: 'Global Dividend' },
  IE00B8GKDB10: { terPct: 0.29, indexGroup: 'Global Dividend' },
  IE00BK5BR626: { terPct: 0.29, indexGroup: 'Global Dividend' },
  LU1829221024: { terPct: 0.22, indexGroup: 'Nasdaq-100' },
  LU0908500753: { terPct: 0.07, indexGroup: 'Europa (STOXX 600)' },
  IE00BK5BR733: { terPct: 0.22, indexGroup: 'Emerging Markets' },
  IE00B3VVMM84: { terPct: 0.22, indexGroup: 'Emerging Markets' },
  IE00BKM4GZ66: { terPct: 0.18, indexGroup: 'Emerging Markets' },
  LU0533033667: { terPct: 0.3, indexGroup: 'MSCI World IT' },
  LU0533033238: { terPct: 0.3, indexGroup: 'MSCI World Health Care' },
  IE00BG0J4C88: { terPct: 0.4, indexGroup: 'Digital Security' },
  IE00B1XNHC34: { terPct: 0.65, indexGroup: 'Global Clean Energy' },
  LU1737652823: { terPct: 0.24, indexGroup: 'Global REITs' },
  DE000ETF7011: { terPct: 0.7, indexGroup: 'Multi-Asset Portfolio' },
};

// ============================================================================
// MAIN ORCHESTRATOR
// ============================================================================

export function computeProAudit(
  client: PortfolioClient,
  converter: CurrencyConverter,
  perfCalc: PerformanceCalculator,
  holdings: SecurityHolding[],
  closedHoldings: SecurityHolding[],
  accounts: AccountBalance[],
  asOfEpochDay: number
): ProAuditReport {
  const { slice: allDaily } = perfCalc.getRangeSlice('ALL');
  const perfAll = perfCalc.getSummary('ALL');

  const sleeveBySec = new Map<string, SleeveKey>();
  for (const h of [...holdings, ...closedHoldings]) {
    sleeveBySec.set(h.security.uuid, detectSleeve(h));
  }

  const sleeves = computeSleeveComparison(
    client,
    converter,
    holdings,
    closedHoldings,
    sleeveBySec,
    allDaily,
    asOfEpochDay
  );

  const tax = computeGermanTaxReport(
    client,
    converter,
    holdings,
    sleeveBySec,
    asOfEpochDay
  );

  const costAndHygiene = computeCostAndHygiene(
    client,
    converter,
    holdings,
    accounts,
    sleeveBySec,
    perfAll.totalValue,
    asOfEpochDay
  );

  const riskAndVar = computeRiskParityAndVar(
    allDaily,
    holdings,
    sleeveBySec,
    perfAll.totalValue,
    asOfEpochDay
  );

  return { sleeves, tax, costAndHygiene, riskAndVar };
}

function detectSleeve(holding: SecurityHolding): SleeveKey {
  const lt = classifySecurityLookThrough(holding);
  if ((lt.assetClass.Krypto ?? 0) >= 0.5) return 'crypto';
  const upper = holding.security.name.toUpperCase();
  // Catch ETFs / mutual funds (especially legacy closed funds) that shouldn't enter single-stock picking audits
  if (
    /\b(ETF|UCITS|MSCI|FTSE|STOXX|XTR\.|X\(IE\)|LYX\.|ISHARES|VANGUARD|AMUNDI|SPDR|INVESCO|FONDS|FUND|CORP\.?BD|1C|1D)\b/.test(
      upper
    ) ||
    upper.startsWith('DWS ') ||
    upper.startsWith('VONTOBEL-')
  ) {
    return 'etfs';
  }
  if ((lt.assetClass.Einzelaktien ?? 0) >= 0.5) return 'stocks';
  return 'etfs';
}

// ============================================================================
// 1. SLEEVE COMPARISON (ETFs vs Single Stocks vs Crypto) & STOCK-PICKING AUDIT
// ============================================================================

function computeSleeveComparison(
  client: PortfolioClient,
  converter: CurrencyConverter,
  holdings: SecurityHolding[],
  closedHoldings: SecurityHolding[],
  sleeveBySec: Map<string, SleeveKey>,
  allDaily: DailyState[],
  asOfEpochDay: number
): SleeveComparisonReport {
  const secMap = new Map<string, Security>(client.securities.map((s) => [s.uuid, s]));
  const totalSecValue = holdings.reduce((s, h) => s + h.marketValue, 0);

  const sleeveMeta: Array<{ key: SleeveKey; label: string; color: string }> = [
    { key: 'etfs', label: 'ETFs & Fonds', color: '#6366f1' },
    { key: 'stocks', label: 'Einzelaktien', color: '#38bdf8' },
    { key: 'crypto', label: 'Krypto', color: '#f97316' },
  ];

  // Pre-group transactions by epochDay per sleeve
  const txBySleeveDay = new Map<SleeveKey, Map<number, typeof client.transactions>>();
  for (const m of sleeveMeta) txBySleeveDay.set(m.key, new Map());

  for (const tx of client.transactions) {
    if (!tx.securityUuid) continue;
    const sk = sleeveBySec.get(tx.securityUuid);
    if (!sk) continue;
    const day = isoToEpochDay(tx.date);
    const map = txBySleeveDay.get(sk)!;
    const arr = map.get(day) ?? [];
    arr.push(tx);
    map.set(day, arr);
  }

  const firstDay = allDaily[0]?.epochDay ?? asOfEpochDay;
  const lastDay = allDaily[allDaily.length - 1]?.epochDay ?? asOfEpochDay;

  const sleeves: SleeveMetrics[] = sleeveMeta.map(({ key, label, color }) => {
    const dayMap = txBySleeveDay.get(key)!;
    const sharesHeld = new Map<string, number>();
    const fallbackPrice = new Map<string, number>();

    let idx = 1.0;
    let peak = 1.0;
    let maxDD = 0;
    let prevVal = 0;
    let firstActiveDay = -1;
    let totalIn = 0;
    let totalOut = 0;
    const weekdayReturns: number[] = [];
    const xirrFlows: Array<{ day: number; amount: number }> = [];

    for (let day = firstDay; day <= lastDay; day++) {
      let inFlow = 0;
      let outFlow = 0;
      const txs = dayMap.get(day);
      if (txs) {
        for (const tx of txs) {
          const amt = converter.toBase(tx.amount, tx.currencyCode, day);
          switch (tx.type) {
            case 'PURCHASE':
            case 'INBOUND_DELIVERY':
              inFlow += amt;
              if (tx.securityUuid && tx.shares > 0) {
                sharesHeld.set(tx.securityUuid, (sharesHeld.get(tx.securityUuid) ?? 0) + tx.shares);
                fallbackPrice.set(tx.securityUuid, amt / tx.shares);
              }
              break;
            case 'SALE':
            case 'OUTBOUND_DELIVERY':
              outFlow += amt;
              if (tx.securityUuid && tx.shares > 0) {
                const next = (sharesHeld.get(tx.securityUuid) ?? 0) - tx.shares;
                if (next <= 1e-6) sharesHeld.delete(tx.securityUuid);
                else sharesHeld.set(tx.securityUuid, next);
              }
              break;
            case 'DIVIDEND':
            case 'TAX_REFUND':
            case 'FEE_REFUND':
              outFlow += amt;
              break;
            case 'TAX':
            case 'FEE':
              inFlow += amt;
              break;
          }
        }
      }

      totalIn += inFlow;
      totalOut += outFlow;
      if (inFlow > 0.001) xirrFlows.push({ day, amount: -inFlow });
      if (outFlow > 0.001) xirrFlows.push({ day, amount: outFlow });

      let val = 0;
      for (const [u, sh] of sharesHeld.entries()) {
        if (sh <= 1e-6) continue;
        const sec = secMap.get(u);
        if (!sec) continue;
        const q = getPriceOnOrBefore(sec.prices, day);
        const p = q > 0 ? converter.toBase(q, sec.currencyCode, day) : (fallbackPrice.get(u) ?? 0);
        val += sh * p;
      }

      if (firstActiveDay === -1 && (val > 1 || inFlow > 1)) {
        firstActiveDay = day;
      }

      const denom = prevVal + inFlow;
      let r = 0;
      if (denom > 1) {
        const delta = val - prevVal - (inFlow - outFlow);
        const cand = delta / denom;
        if (Number.isFinite(cand) && cand > -0.99 && cand < 5) {
          r = cand;
          idx *= 1 + r;
        }
      }
      prevVal = val;

      if (firstActiveDay >= 0) {
        if (idx > peak) peak = idx;
        const dd = peak > 0 ? (idx - peak) / peak : 0;
        if (dd < maxDD) maxDD = dd;
        if (key === 'crypto' || isWeekday(day)) weekdayReturns.push(r);
      }
    }

    const openInSleeve = holdings.filter((h) => sleeveBySec.get(h.security.uuid) === key);
    const closedInSleeve = closedHoldings.filter((h) => sleeveBySec.get(h.security.uuid) === key);
    const currentValue = openInSleeve.reduce((s, h) => s + h.marketValue, 0);
    if (currentValue > 0.01) {
      xirrFlows.push({ day: lastDay, amount: currentValue });
    }
    const rawXirr = computeXirr(xirrFlows);
    const xirrPct = rawXirr != null && Math.abs(rawXirr) < 10 ? rawXirr * 100 : null;

    const spanDays = firstActiveDay >= 0 ? Math.max(1, lastDay - firstActiveDay) : 1;
    const ttwrorPct = (idx - 1) * 100;
    const ttwrorPaPct =
      spanDays >= 30 && idx > 0 ? (Math.pow(idx, 365 / spanDays) - 1) * 100 : null;

    return {
      key,
      label,
      color,
      currentValue,
      shareOfSecuritiesPct: totalSecValue > 0 ? (currentValue / totalSecValue) * 100 : 0,
      totalProfit: currentValue + totalOut - totalIn,
      ttwrorPct,
      ttwrorPaPct,
      xirrPct,
      volatilityPct: computeStdDevAnnualized(weekdayReturns, key === 'crypto' ? 365 : 252),
      maxDrawdownPct: maxDD * 100,
      openCount: openInSleeve.length,
      closedCount: closedInSleeve.length,
    };
  });

  // Stock-Picking Scorecard vs Core World ETF
  const benchmarkSec =
    client.securities.find((s) => s.isin === 'IE00B4L5Y983' && s.prices.length > 500) ??
    client.securities.find((s) => s.isin === 'IE00BK5BQT80' && s.prices.length > 500) ??
    client.securities.find((s) => s.name.toUpperCase().includes('WORLD') && s.prices.length > 500);

  const benchmarkName = benchmarkSec?.name ?? 'Referenz +8 % p.a.';
  const getBenchPrice = (day: number): number => {
    if (benchmarkSec) {
      const q = getPriceOnOrBefore(benchmarkSec.prices, day);
      return q > 0 ? converter.toBase(q, benchmarkSec.currencyCode, day) : 100;
    }
    return 100 * Math.pow(1.08, (day - firstDay) / 365);
  };

  const evaluatedStockPicks: StockPickEval[] = [];
  const allStocks: Array<{ h: SecurityHolding; isOpen: boolean }> = [
    ...holdings.filter((h) => sleeveBySec.get(h.security.uuid) === 'stocks').map((h) => ({ h, isOpen: true })),
    ...closedHoldings.filter((h) => sleeveBySec.get(h.security.uuid) === 'stocks').map((h) => ({ h, isOpen: false })),
  ];

  for (const { h, isOpen } of allStocks) {
    if (h.xirrPct == null) continue;
    const txs = client.transactions.filter((t) => t.securityUuid === h.security.uuid);
    if (txs.length === 0) continue;

    const startDay = isoToEpochDay(txs[0].date);
    const endDay = isOpen ? asOfEpochDay : isoToEpochDay(txs[txs.length - 1].date);
    const holdingDays = endDay - startDay;
    if (holdingDays < 90) continue;

    // Replay exact proportional buy/sell timing into the accumulating benchmark World ETF:
    // - On BUY: invest the same EUR amount into benchmark shares
    // - On SELL: liquidate the EXACT SAME FRACTION of benchmark shares as stock shares sold
    //   (prevents closed winners from clamping simShares to 0 and wiping out positive alpha!)
    // - On DIVIDEND: do NOT gift stock dividends to the accumulating ETF (its NAV already reinvests its own dividends)
    let simShares = 0;
    let stockSharesHeld = 0;
    let totalInflows = 0;
    let benchOutflows = 0;
    const benchFlows: Array<{ day: number; amount: number }> = [];
    for (const tx of txs) {
      const d = isoToEpochDay(tx.date);
      const amt = converter.toBase(tx.amount, tx.currencyCode, d);
      const bp = getBenchPrice(d);
      if (bp <= 0) continue;
      if (tx.type === 'PURCHASE' || tx.type === 'INBOUND_DELIVERY') {
        simShares += amt / bp;
        stockSharesHeld += tx.shares;
        totalInflows += amt;
        benchFlows.push({ day: d, amount: -amt });
      } else if (tx.type === 'SALE' || tx.type === 'OUTBOUND_DELIVERY') {
        const sellFrac =
          stockSharesHeld > 1e-8 ? Math.min(1, tx.shares / stockSharesHeld) : 1;
        const benchSharesToSell = simShares * sellFrac;
        const benchProceeds = benchSharesToSell * bp;
        simShares = Math.max(0, simShares - benchSharesToSell);
        stockSharesHeld = Math.max(0, stockSharesHeld - tx.shares);
        if (benchProceeds > 0.01) {
          benchOutflows += benchProceeds;
          benchFlows.push({ day: d, amount: benchProceeds });
        }
      }
    }

    const endBenchVal = Math.max(0, simShares * getBenchPrice(endDay));
    if (endBenchVal > 0.01) {
      benchFlows.push({ day: endDay, amount: endBenchVal });
    }
    const benchXirrRaw = computeXirr(benchFlows);
    const benchmarkXirrPct =
      benchXirrRaw != null && Math.abs(benchXirrRaw) < 5
        ? benchXirrRaw * 100
        : ((getBenchPrice(endDay) / getBenchPrice(startDay)) ** (365 / holdingDays) - 1) * 100;

    const totalProfit = h.unrealizedGain + h.realizedGain + h.dividendsReceived;
    const benchProfit = endBenchVal + benchOutflows - totalInflows;
    const activeEuroDiff = totalProfit - benchProfit;
    const alphaPaPct = h.xirrPct - benchmarkXirrPct;
    evaluatedStockPicks.push({
      securityUuid: h.security.uuid,
      name: h.security.name,
      isOpen,
      holdingDays,
      investedCapital: totalInflows,
      currentValue: h.marketValue,
      xirrPct: h.xirrPct,
      benchmarkXirrPct,
      alphaPaPct,
      activeEuroDiff,
      beatBenchmark: alphaPaPct > 0,
      totalProfit,
    });
  }

  evaluatedStockPicks.sort((a, b) => b.alphaPaPct - a.alphaPaPct);
  const winners = evaluatedStockPicks.filter((p) => p.beatBenchmark).length;
  const stockPickingHitRatePct =
    evaluatedStockPicks.length > 0 ? (winners / evaluatedStockPicks.length) * 100 : null;
  const stockPickingAvgAlphaPaPct =
    evaluatedStockPicks.length > 0
      ? evaluatedStockPicks.reduce((s, p) => s + p.alphaPaPct, 0) / evaluatedStockPicks.length
      : null;

  // Capital-weighted alpha p.a. (weighted by invested capital in each stock pick)
  const totalPickCapital = evaluatedStockPicks.reduce((s, p) => s + p.investedCapital, 0);
  const stockPickingWeightedAlphaPaPct =
    totalPickCapital > 0
      ? evaluatedStockPicks.reduce((s, p) => s + p.alphaPaPct * p.investedCapital, 0) /
        totalPickCapital
      : null;
  const stockPickingTotalActiveEuroDiff = evaluatedStockPicks.reduce(
    (s, p) => s + p.activeEuroDiff,
    0
  );

  return {
    sleeves: sleeves.filter((s) => s.openCount > 0 || s.closedCount > 0),
    benchmarkName,
    stockPickingHitRatePct,
    stockPickingAvgAlphaPaPct,
    stockPickingWeightedAlphaPaPct,
    stockPickingTotalActiveEuroDiff,
    evaluatedStockPicks,
  };
}

// ============================================================================
// 2. GERMAN TAX COCKPIT (§ 23 Crypto FIFO, Sparer-Pauschbetrag, TLH, Vorabpauschale)
// ============================================================================

const DE_ABGELTUNG_RATE = 0.26375;

/**
 * Exact remaining (un-offset) German loss pots at a single bank per § 20 Abs. 6 EStG:
 * - Aktien-Verlusttopf: can ONLY be offset against stock gains within the same bank.
 * - Sonstiger Verlusttopf: automatically offset against dividends, interest, ETF gains
 *   AND positive stock gains within the same bank!
 */
export function computeRemainingBankLossPots(
  bank: Pick<
    BankTaxEntityBreakdown,
    'dividendsTaxable' | 'interestGross' | 'realizedStockNet' | 'realizedOtherNet'
  >
): { remainingStockLossPot: number; remainingOtherLossPot: number } {
  const remainingStockLossPot = Math.max(0, -bank.realizedStockNet);
  const otherOffsets =
    bank.dividendsTaxable + bank.interestGross + Math.max(0, bank.realizedStockNet);
  const remainingOtherLossPot = Math.max(0, -(bank.realizedOtherNet + otherOffsets));
  return { remainingStockLossPot, remainingOtherLossPot };
}

/**
 * Pure German tax advisor helper (§ 43a Abs. 3 & § 20 Abs. 6/9 EStG):
 * Computes concrete bank-specific sell/trim/FSA/Dec-15 loss-certificate suggestions for one bank entity,
 * optionally using the user's configured Freistellungsauftrag (FSA) for that bank.
 */
export function computeBankSellAdvice(
  bank: BankTaxEntityBreakdown,
  userFsaEur: number | null,
  allBanks: BankTaxEntityBreakdown[],
  asOfDate?: string
): BankTaxActionSuggestion[] {
  const out: BankTaxActionSuggestion[] = [];

  // 1) Remaining FSA at THIS bank (only when user explicitly entered an FSA > 0)
  if (userFsaEur != null && userFsaEur > 0) {
    const remainingFsa = userFsaEur - bank.taxableIncomeEstimate;
    if (remainingFsa >= 50) {
      // Pick best winner in THIS bank's depot(s) (prefer ETFs with 30% TFS, then stocks)
      const winners = bank.openPositions
        .filter((p) => p.pot !== 'Krypto (§ 23)' && p.taxableGain >= 50 && p.marketValue > 0)
        .sort((a, b) => {
          const aIsEtf = a.pot === 'Sonstiger Topf (ETF)' ? 1 : 0;
          const bIsEtf = b.pot === 'Sonstiger Topf (ETF)' ? 1 : 0;
          if (aIsEtf !== bIsEtf) return bIsEtf - aIsEtf;
          return b.taxableGain - a.taxableGain;
        });
      const best = winners[0];
      if (best) {
        const taxablePerEur = best.taxableGain / best.marketValue;
        const sellVal = Math.min(best.marketValue, remainingFsa / Math.max(0.01, taxablePerEur));
        const usedFsa = Math.min(remainingFsa, best.taxableGain);
        const taxSaved = usedFsa * DE_ABGELTUNG_RATE;
        out.push({
          kind: 'USE_REMAINING_FSA',
          title: `Rest-Freibetrag nutzen (~${Math.round(remainingFsa)} € offen)`,
          detail: `Bei ${bank.name} sind noch ~${Math.round(remainingFsa)} € vom hinterlegten Freistellungsauftrag (${Math.round(
            userFsaEur
          )} €) ungenutzt. Ein Teilverkauf von ${best.name} (~${Math.round(
            sellVal
          ).toLocaleString('de-DE')} € im Depot ${best.depotName}) schöpft den Freibetrag steuerfrei aus (~${Math.round(
            taxSaved
          )} € zukünftige Steuer gespart).`,
          securityName: best.name,
          suggestedSellValueEur: Math.round(sellVal),
          estimatedTaxSavedEur: Math.round(taxSaved),
        });
      }
    }
  }

  // 2) Bank-internal Tax-Loss Harvesting (§ 43a Abs. 3 EStG — strictly within THIS bank!)
  // 2a) Other/ETF loss vs taxes paid at THIS bank (ETF losses offset dividends, interest & ETF gains)
  if (bank.taxesPaid >= 25 && bank.harvestableOtherLoss >= 50) {
    const etfLoser = bank.openPositions
      .filter((p) => p.pot === 'Sonstiger Topf (ETF)' && p.unrealizedGain <= -50)
      .sort((a, b) => a.unrealizedGain - b.unrealizedGain)[0];
    if (etfLoser) {
      const usableTaxableLoss = Math.min(Math.abs(etfLoser.taxableGain), bank.taxesPaid / DE_ABGELTUNG_RATE);
      const refund = usableTaxableLoss * DE_ABGELTUNG_RATE;
      if (refund >= 15) {
        out.push({
          kind: 'BANK_INTERNAL_TLH',
          title: `Bankinterne Steuererstattung (~${Math.round(refund)} €)`,
          detail: `${bank.name} hat bereits ${Math.round(bank.taxesPaid)} € Steuern abgeführt. Realisierung des ETF-Verlusts in ${etfLoser.name} (${Math.round(
            etfLoser.unrealizedGain
          )} € im Depot ${etfLoser.depotName}) erstattet direkt bankintern ~${Math.round(refund)} € Steuer.`,
          securityName: etfLoser.name,
          suggestedSellValueEur: Math.round(etfLoser.marketValue),
          estimatedTaxSavedEur: Math.round(refund),
        });
      }
    }
  }

  // 2b) Stock loss vs realized stock gains (or big stock winners) in the SAME bank!
  const stockLoser = bank.openPositions
    .filter((p) => p.pot === 'Aktien-Topf' && p.unrealizedGain <= -50)
    .sort((a, b) => a.unrealizedGain - b.unrealizedGain)[0];
  if (stockLoser) {
    if (bank.realizedStockNet >= 80) {
      const offset = Math.min(Math.abs(stockLoser.unrealizedGain), bank.realizedStockNet);
      const refund = offset * DE_ABGELTUNG_RATE;
      if (refund >= 15) {
        out.push({
          kind: 'BANK_INTERNAL_TLH',
          title: `Aktien-Verlust bankintern verrechnen (~${Math.round(refund)} €)`,
          detail: `Bei ${bank.name} wurden bereits +${Math.round(bank.realizedStockNet)} € Aktiengewinne realisiert. Ein Verkauf von ${stockLoser.name} (${Math.round(
            stockLoser.unrealizedGain
          )} €) verrechnet sich direkt im Aktien-Topf von ${bank.name} (~${Math.round(refund)} € Steuerersparnis).`,
          securityName: stockLoser.name,
          suggestedSellValueEur: Math.round(stockLoser.marketValue),
          estimatedTaxSavedEur: Math.round(refund),
        });
      }
    } else {
      const stockWinnerSameBank = bank.openPositions
        .filter((p) => p.pot === 'Aktien-Topf' && p.unrealizedGain >= 300)
        .sort((a, b) => b.unrealizedGain - a.unrealizedGain)[0];
      if (stockWinnerSameBank && stockWinnerSameBank.marketValue > 0) {
        const gainRatio = stockWinnerSameBank.unrealizedGain / stockWinnerSameBank.marketValue;
        const taxFreeTrim = Math.min(
          stockWinnerSameBank.marketValue,
          Math.abs(stockLoser.unrealizedGain) / Math.max(0.01, gainRatio)
        );
        const taxSaved = Math.min(Math.abs(stockLoser.unrealizedGain), stockWinnerSameBank.unrealizedGain) * DE_ABGELTUNG_RATE;
        if (taxFreeTrim >= 250 && taxSaved >= 20) {
          out.push({
            kind: 'BANK_INTERNAL_TLH',
            title: `Bankinterner Paar-Trade: ${stockWinnerSameBank.name} steuerfrei trimmen`,
            detail: `Im selben Institut (${bank.name}) lässt sich der Buchverlust von ${stockLoser.name} (${Math.round(
              stockLoser.unrealizedGain
            )} €) direkt mit einem Teilverkauf von ${stockWinnerSameBank.name} (~${Math.round(
              taxFreeTrim
            ).toLocaleString('de-DE')} € steuerfrei, ~${Math.round(taxSaved)} € Steuer gespart) verrechnen.`,
            securityName: stockWinnerSameBank.name,
            suggestedSellValueEur: Math.round(taxFreeTrim),
            estimatedTaxSavedEur: Math.round(taxSaved),
          });
        }
      }
    }
  }

  // 3) Cross-Bank Loss Certificate Hint (Deadline Dec 15!)
  // ONLY valid for German domestic withholding institutions (§ 43a Abs. 3 S. 4 EStG) AND before Dec 15!
  // Foreign P2P/brokers (e.g. Mintos, Crowdestor, eToro, IBKR) do NOT issue Verlustbescheinigungen (always Anlage KAP).
  const refDate = asOfDate || new Date().toISOString().slice(0, 10);
  const refYear = refDate.slice(0, 4);
  const isPastDec15 = refDate > `${refYear}-12-15`;
  const { remainingStockLossPot, remainingOtherLossPot } = computeRemainingBankLossPots(bank);
  const hasRealizedLossHere = remainingStockLossPot >= 80 || remainingOtherLossPot >= 80;
  const otherTaxPayingBank = allBanks.find(
    (b) => b.entityId !== bank.entityId && b.taxesPaid >= 50
  );
  if (bank.isGermanWithholdingBroker && !isPastDec15 && hasRealizedLossHere && otherTaxPayingBank) {
    const potParts: string[] = [];
    if (remainingStockLossPot >= 80) {
      potParts.push(`Aktien-Verlusttopf ${Math.round(remainingStockLossPot).toLocaleString('de-DE')} €`);
    }
    if (remainingOtherLossPot >= 80) {
      potParts.push(`Sonst. Verlusttopf ${Math.round(remainingOtherLossPot).toLocaleString('de-DE')} €`);
    }
    out.push({
      kind: 'CROSS_BANK_CERT_DEC15',
      title: 'Frist 15.12.: Verlustbescheinigung prüfen',
      detail: `Bei ${bank.name} verbleibt ein offener Verlusttopf (${potParts.join(' · ')}), während ${
        otherTaxPayingBank.name
      } bereits ${Math.round(
        otherTaxPayingBank.taxesPaid
      )} € Steuern abgeführt hat. Für eine bankübergreifende Verrechnung über die Anlage KAP muss bis 15. Dezember eine Verlustbescheinigung bei ${
        bank.name
      } beantragt werden.`,
    });
  }

  return out;
}

function computeGermanTaxReport(
  client: PortfolioClient,
  converter: CurrencyConverter,
  holdings: SecurityHolding[],
  sleeveBySec: Map<string, SleeveKey>,
  asOfEpochDay: number
): GermanTaxReport {
  const taxYear = Number(epochDayToIso(asOfEpochDay).slice(0, 4));
  const yearStartDay = isoToEpochDay(`${taxYear}-01-01`);
  const holdingMap = new Map(holdings.map((h) => [h.security.uuid, h]));
  const portfolioNameMap = new Map(client.portfolios.map((p) => [p.uuid, p.name]));
  const accountNameMap = new Map(client.accounts.map((a) => [a.uuid, a.name]));

  // Map every Portfolio and Account to its German Tax Bank Entity (merging Depot + referenceAccountUuid!)
  interface BankEntityMeta {
    entityId: string;
    name: string;
    depotNames: Set<string>;
    accountNames: Set<string>;
  }
  const bankMetaById = new Map<string, BankEntityMeta>();
  const portfolioToBankId = new Map<string, string>();
  const accountToBankId = new Map<string, string>();

  const ensureBankMeta = (entityId: string, defaultName: string): BankEntityMeta => {
    let m = bankMetaById.get(entityId);
    if (!m) {
      m = { entityId, name: defaultName, depotNames: new Set(), accountNames: new Set() };
      bankMetaById.set(entityId, m);
    }
    return m;
  };

  const normalizeInstName = (s: string): string =>
    s
      .toLowerCase()
      .replace(
        /\b(depot|konto|verrechnungskonto|girokonto|tagesgeld|cash|broker|direkt|ag|gmbh|se)\b/g,
        ''
      )
      .replace(/[^a-z0-9]/g, '');

  const instNamesMatch = (a: string, b: string): boolean => {
    const na = normalizeInstName(a);
    const nb = normalizeInstName(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    return na.length >= 3 && nb.length >= 3 && (na.includes(nb) || nb.includes(na));
  };

  // Count how many portfolios share each referenceAccountUuid.
  // Users often point multiple DIFFERENT brokers' depots to a single cash account in PP —
  // we must NEVER merge distinct brokers (e.g. Equate, ING, eToro, TradeRepublic) into one tax silo!
  const refAccPortfolioCount = new Map<string, number>();
  for (const p of client.portfolios) {
    if (p.referenceAccountUuid) {
      refAccPortfolioCount.set(
        p.referenceAccountUuid,
        (refAccPortfolioCount.get(p.referenceAccountUuid) ?? 0) + 1
      );
    }
  }

  for (const p of client.portfolios) {
    const refAcc = p.referenceAccountUuid;
    const refAccName = refAcc ? accountNameMap.get(refAcc) : undefined;
    const isExclusiveRef = Boolean(refAcc && (refAccPortfolioCount.get(refAcc) ?? 0) === 1);
    const isSharedMatchingRef = Boolean(
      refAcc &&
        refAccName &&
        (refAccPortfolioCount.get(refAcc) ?? 0) > 1 &&
        instNamesMatch(p.name, refAccName)
    );
    const linkRefAcc = (isExclusiveRef || isSharedMatchingRef) && Boolean(refAcc);

    const entityId = linkRefAcc && refAcc ? `acc:${refAcc}` : `port:${p.uuid}`;
    const displayName = (linkRefAcc && refAccName ? refAccName : p.name) || 'Depot';
    const meta = ensureBankMeta(entityId, displayName);
    meta.depotNames.add(p.name);
    if (linkRefAcc && refAcc && refAccName) {
      meta.accountNames.add(refAccName);
      accountToBankId.set(refAcc, entityId);
    }
    portfolioToBankId.set(p.uuid, entityId);
  }

  // Link remaining accounts: attach to a uniquely name-matching portfolio if one exists,
  // otherwise keep as a standalone bank/account entity (e.g. Tagesgeld / Girokonto).
  for (const a of client.accounts) {
    if (accountToBankId.has(a.uuid)) continue;
    const matchingPortfolios = client.portfolios.filter((p) => instNamesMatch(p.name, a.name));
    if (matchingPortfolios.length === 1) {
      const targetEntityId = portfolioToBankId.get(matchingPortfolios[0].uuid)!;
      const meta = bankMetaById.get(targetEntityId)!;
      meta.accountNames.add(a.name);
      accountToBankId.set(a.uuid, targetEntityId);
    } else {
      const entityId = `acc:${a.uuid}`;
      const meta = ensureBankMeta(entityId, a.name);
      meta.accountNames.add(a.name);
      accountToBankId.set(a.uuid, entityId);
    }
  }

  const resolveBankIdForTx = (tx: PortfolioClient['transactions'][number]): string => {
    if (tx.portfolioUuid && portfolioToBankId.has(tx.portfolioUuid)) {
      return portfolioToBankId.get(tx.portfolioUuid)!;
    }
    if (tx.accountUuid && accountToBankId.has(tx.accountUuid)) {
      return accountToBankId.get(tx.accountUuid)!;
    }
    const fallbackId = 'bank:unassigned';
    ensureBankMeta(fallbackId, 'Sonstiges / Nicht zugeordnet');
    return fallbackId;
  };

  // Track exact PER-DEPOT FIFO lots (§ 20 Abs. 4 S. 7 EStG) + global crypto lots
  interface DatedLot {
    day: number;
    shares: number;
    costPerShare: number;
  }
  const lotsByDepotSec = new Map<string, DatedLot[]>(); // `${portKey}|${secUuid}` -> lots
  const depotKeyOf = (portUuid: string | undefined, secUuid: string) =>
    `${portUuid || 'GLOBAL'}|${secUuid}`;
  const getDepotLots = (portUuid: string | undefined, secUuid: string): DatedLot[] => {
    const k = depotKeyOf(portUuid, secUuid);
    let lots = lotsByDepotSec.get(k);
    if (!lots) {
      lots = [];
      lotsByDepotSec.set(k, lots);
    }
    return lots;
  };
  const popFifoFromLots = (lots: DatedLot[], sharesToPop: number): { poppedLots: DatedLot[]; costRemoved: number; remaining: number } => {
    let rem = sharesToPop;
    let costRemoved = 0;
    const poppedLots: DatedLot[] = [];
    while (rem > 1e-6 && lots.length > 0) {
      const head = lots[0];
      if (head.shares <= rem + 1e-6) {
        costRemoved += head.shares * head.costPerShare;
        poppedLots.push({ day: head.day, shares: head.shares, costPerShare: head.costPerShare });
        rem -= head.shares;
        lots.shift();
      } else {
        costRemoved += rem * head.costPerShare;
        poppedLots.push({ day: head.day, shares: rem, costPerShare: head.costPerShare });
        head.shares -= rem;
        rem = 0;
      }
    }
    return { poppedLots, costRemoved, remaining: rem };
  };

  const portfolioSharesBySec = new Map<string, Map<string, number>>(); // portfolioUuid -> secUuid -> shares

  // Multi-year per-bank accumulators
  interface BankYearAcc {
    dividendsTaxable: number;
    interestGross: number;
    realizedStockNet: number;
    realizedOtherNet: number;
    taxesPaid: number;
  }
  const yearBankMap = new Map<number, Map<string, BankYearAcc>>();
  const getBankYearAcc = (year: number, bankId: string): BankYearAcc => {
    let bm = yearBankMap.get(year);
    if (!bm) {
      bm = new Map();
      yearBankMap.set(year, bm);
    }
    let acc = bm.get(bankId);
    if (!acc) {
      acc = {
        dividendsTaxable: 0,
        interestGross: 0,
        realizedStockNet: 0,
        realizedOtherNet: 0,
        taxesPaid: 0,
      };
      bm.set(bankId, acc);
    }
    return acc;
  };

  const ytdDistributionsBySec = new Map<string, number>();

  for (const tx of client.transactions) {
    const day = isoToEpochDay(tx.date);
    if (day > asOfEpochDay) continue;
    const txYear = Number(tx.date.slice(0, 4));
    const inTaxYear = day >= yearStartDay && day <= asOfEpochDay;
    const amt = converter.toBase(tx.amount, tx.currencyCode, day);
    const bankId = resolveBankIdForTx(tx);
    const bankAcc = getBankYearAcc(txYear, bankId);

    let taxUnitAmt = 0;
    for (const u of tx.units) {
      if (u.type === 'TAX') taxUnitAmt += converter.toBase(u.amount, u.currencyCode, day);
    }
    if (taxUnitAmt !== 0) {
      bankAcc.taxesPaid += taxUnitAmt;
    }

    const addPortShares = (portUuid: string | undefined, secUuid: string | undefined, delta: number) => {
      if (!portUuid || !secUuid) return;
      let m = portfolioSharesBySec.get(portUuid);
      if (!m) {
        m = new Map();
        portfolioSharesBySec.set(portUuid, m);
      }
      m.set(secUuid, (m.get(secUuid) ?? 0) + delta);
    };

    if (tx.securityUuid) {
      const sleeve = sleeveBySec.get(tx.securityUuid) ?? 'etfs';

      if ((tx.type === 'PURCHASE' || tx.type === 'INBOUND_DELIVERY') && tx.shares > 0) {
        const lots = getDepotLots(tx.portfolioUuid, tx.securityUuid);
        lots.push({ day, shares: tx.shares, costPerShare: amt / tx.shares });
        addPortShares(tx.portfolioUuid, tx.securityUuid, tx.shares);
      } else if ((tx.type === 'SALE' || tx.type === 'OUTBOUND_DELIVERY') && tx.shares > 0) {
        addPortShares(tx.portfolioUuid, tx.securityUuid, -tx.shares);
        const primaryLots = getDepotLots(tx.portfolioUuid, tx.securityUuid);
        let { costRemoved, remaining } = popFifoFromLots(primaryLots, tx.shares);
        // Fallback only if legacy file recorded a sale without prior purchase in the same depot
        if (remaining > 1e-6) {
          for (const [k, otherLots] of lotsByDepotSec.entries()) {
            if (k.endsWith(`|${tx.securityUuid}`) && otherLots !== primaryLots && remaining > 1e-6) {
              const fb = popFifoFromLots(otherLots, remaining);
              costRemoved += fb.costRemoved;
              remaining = fb.remaining;
            }
          }
        }
        if (sleeve !== 'crypto') {
          const grossRealized = amt + taxUnitAmt - costRemoved;
          if (sleeve === 'stocks') {
            bankAcc.realizedStockNet += grossRealized;
          } else {
            // Equity ETFs: 30% Teilfreistellung -> 70% taxable
            bankAcc.realizedOtherNet += grossRealized * 0.7;
          }
        }
      } else if (tx.type === 'SECURITY_TRANSFER' && tx.shares > 0) {
        addPortShares(tx.portfolioUuid, tx.securityUuid, -tx.shares);
        addPortShares(tx.otherPortfolioUuid, tx.securityUuid, tx.shares);
        // Preserve original FIFO purchase dates & cost basis across depot transfer (§ 43 Abs. 1 S. 4 EStG)
        const srcLots = getDepotLots(tx.portfolioUuid, tx.securityUuid);
        const dstLots = getDepotLots(tx.otherPortfolioUuid, tx.securityUuid);
        const { poppedLots } = popFifoFromLots(srcLots, tx.shares);
        if (poppedLots.length > 0) {
          dstLots.push(...poppedLots);
          dstLots.sort((a, b) => a.day - b.day);
        }
      } else if (tx.type === 'DIVIDEND') {
        const grossDiv = amt + taxUnitAmt;
        if (inTaxYear) {
          ytdDistributionsBySec.set(
            tx.securityUuid,
            (ytdDistributionsBySec.get(tx.securityUuid) ?? 0) + grossDiv
          );
        }
        const factor = sleeve === 'etfs' ? 0.7 : 1.0;
        bankAcc.dividendsTaxable += grossDiv * factor;
      }
    }

    if (tx.type === 'INTEREST') bankAcc.interestGross += amt + taxUnitAmt;
    else if (tx.type === 'INTEREST_CHARGE') bankAcc.interestGross -= amt;
    else if (tx.type === 'TAX') bankAcc.taxesPaid += amt;
    else if (tx.type === 'TAX_REFUND') bankAcc.taxesPaid -= amt;
  }

  // Collect open per-depot positions grouped by Bank Entity (strictly from per-depot FIFO lots!)
  const openPositionsByBankId = new Map<string, BankDepotPositionTaxInfo[]>();
  for (const [k, lots] of lotsByDepotSec.entries()) {
    const activeLots = lots.filter((l) => l.shares > 1e-7);
    if (activeLots.length === 0) continue;
    const sep = k.indexOf('|');
    const portUuid = k.slice(0, sep);
    const secUuid = k.slice(sep + 1);
    const h = holdingMap.get(secUuid);
    if (!h) continue;

    const shares = activeLots.reduce((s, l) => s + l.shares, 0);
    const costBasis = activeLots.reduce((s, l) => s + l.shares * l.costPerShare, 0);
    const marketValue = shares * h.currentPriceInBase;
    if (marketValue < 0.5 && shares < 1e-5) continue;

    const sk = sleeveBySec.get(secUuid) ?? 'etfs';
    const pot: BankDepotPositionTaxInfo['pot'] =
      sk === 'stocks'
        ? 'Aktien-Topf'
        : sk === 'crypto'
        ? 'Krypto (§ 23)'
        : 'Sonstiger Topf (ETF)';
    const tfsFactor = sk === 'etfs' ? 0.7 : 1.0;
    const unrealizedGain = marketValue - costBasis;
    const unrealizedGainPct = costBasis > 0.01 ? (unrealizedGain / costBasis) * 100 : 0;
    const bankId =
      portUuid !== 'GLOBAL' && portfolioToBankId.has(portUuid)
        ? portfolioToBankId.get(portUuid)!
        : 'bank:unassigned';
    const depotName = portfolioNameMap.get(portUuid) ?? 'Depot';

    let list = openPositionsByBankId.get(bankId);
    if (!list) {
      list = [];
      openPositionsByBankId.set(bankId, list);
    }
    list.push({
      securityUuid: secUuid,
      name: h.security.name,
      depotName,
      pot,
      shares,
      costBasis,
      marketValue,
      unrealizedGain,
      unrealizedGainPct,
      tfsFactor,
      taxableGain: unrealizedGain * tfsFactor,
    });
  }

  // Build YearlyTaxSummary for every year with activity (ensuring current taxYear is always present)
  if (!yearBankMap.has(taxYear)) {
    yearBankMap.set(taxYear, new Map());
  }
  const availableTaxYears = [...yearBankMap.keys()].sort((a, b) => b - a);
  const yearlyBreakdowns: Record<number, YearlyTaxSummary> = {};

  for (const yr of availableTaxYears) {
    const bm = yearBankMap.get(yr) ?? new Map<string, BankYearAcc>();
    const allEntityIds = new Set<string>([
      ...bm.keys(),
      ...(yr === taxYear ? openPositionsByBankId.keys() : []),
    ]);

    const banks: BankTaxEntityBreakdown[] = [];
    for (const entityId of allEntityIds) {
      const acc = bm.get(entityId) ?? {
        dividendsTaxable: 0,
        interestGross: 0,
        realizedStockNet: 0,
        realizedOtherNet: 0,
        taxesPaid: 0,
      };
      const meta = bankMetaById.get(entityId);
      const openPositions = yr === taxYear ? openPositionsByBankId.get(entityId) ?? [] : [];

      const hasActivity =
        Math.abs(acc.dividendsTaxable) > 0.01 ||
        Math.abs(acc.interestGross) > 0.01 ||
        Math.abs(acc.realizedStockNet) > 0.01 ||
        Math.abs(acc.realizedOtherNet) > 0.01 ||
        Math.abs(acc.taxesPaid) > 0.01 ||
        openPositions.length > 0;
      if (!hasActivity) continue;

      const taxableIncomeEstimate = Math.max(
        0,
        acc.dividendsTaxable + acc.interestGross + Math.max(0, acc.realizedStockNet) + acc.realizedOtherNet
      );
      const taxedBase = Math.max(0, acc.taxesPaid) / DE_ABGELTUNG_RATE;
      const impliedFsaUsed = Math.max(0, taxableIncomeEstimate - taxedBase);

      const harvestableStockLoss = openPositions
        .filter((p) => p.pot === 'Aktien-Topf' && p.unrealizedGain <= -50)
        .reduce((s, p) => s + Math.abs(p.unrealizedGain), 0);
      const harvestableOtherLoss = openPositions
        .filter((p) => p.pot === 'Sonstiger Topf (ETF)' && p.unrealizedGain <= -50)
        .reduce((s, p) => s + Math.abs(p.unrealizedGain), 0);

      const bankDisplayName = meta?.name ?? 'Konto / Depot';
      const isGermanWithholdingBroker = isGermanWithholdingInstitution(
        bankDisplayName,
        acc.taxesPaid > 0.01
      );

      banks.push({
        entityId,
        name: bankDisplayName,
        isGermanWithholdingBroker,
        depotNames: meta ? [...meta.depotNames] : [],
        accountNames: meta ? [...meta.accountNames] : [],
        dividendsTaxable: acc.dividendsTaxable,
        interestGross: acc.interestGross,
        realizedStockNet: acc.realizedStockNet,
        realizedOtherNet: acc.realizedOtherNet,
        taxableIncomeEstimate,
        taxesPaid: acc.taxesPaid,
        impliedFsaUsed,
        openPositions,
        harvestableStockLoss,
        harvestableOtherLoss,
        suggestions: [],
      });
    }

    // Sort banks by highest taxesPaid + taxableIncomeEstimate first
    banks.sort(
      (a, b) =>
        b.taxesPaid + b.taxableIncomeEstimate * 0.1 - (a.taxesPaid + a.taxableIncomeEstimate * 0.1)
    );

    // Populate default bank-specific sell advice & cross-bank hints
    const crossBankHints: string[] = [];
    const asOfIso = epochDayToIso(asOfEpochDay);
    const isPastDec15 = asOfIso > `${taxYear}-12-15`;
    if (yr === taxYear) {
      for (const b of banks) {
        b.suggestions = computeBankSellAdvice(b, null, banks, asOfIso);
      }
      if (!isPastDec15) {
        const lossBanks = banks.filter((b) => {
          if (!b.isGermanWithholdingBroker) return false;
          const { remainingStockLossPot, remainingOtherLossPot } = computeRemainingBankLossPots(b);
          return remainingStockLossPot >= 80 || remainingOtherLossPot >= 80;
        });
        const taxBanks = banks.filter((b) => b.taxesPaid >= 50);
        for (const lb of lossBanks) {
          const otherTaxBank = taxBanks.find((tb) => tb.entityId !== lb.entityId);
          if (otherTaxBank) {
            crossBankHints.push(
              `Bankübergreifender Verlust: Bei ${lb.name} bestehen realisierte Verluste, während ${otherTaxBank.name} bereits ${Math.round(
                otherTaxBank.taxesPaid
              )} € Steuern abgeführt hat — bis 15.12. Verlustbescheinigung bei ${lb.name} beantragen für die Anlage KAP.`
            );
          }
        }
      }
    }

    const dividendsTaxable = banks.reduce((s, b) => s + b.dividendsTaxable, 0);
    const interestGross = banks.reduce((s, b) => s + b.interestGross, 0);
    const realizedStockNet = banks.reduce((s, b) => s + b.realizedStockNet, 0);
    const realizedOtherNet = banks.reduce((s, b) => s + b.realizedOtherNet, 0);
    const taxesPaid = banks.reduce((s, b) => s + b.taxesPaid, 0);
    const impliedFsaUsedTotal = banks.reduce((s, b) => s + b.impliedFsaUsed, 0);
    const taxableIncomeEstimate = Math.max(
      0,
      dividendsTaxable + interestGross + Math.max(0, realizedStockNet) + realizedOtherNet
    );

    yearlyBreakdowns[yr] = {
      year: yr,
      dividendsTaxable,
      interestGross,
      realizedStockNet,
      realizedOtherNet,
      taxableIncomeEstimate,
      taxesPaid,
      impliedFsaUsedTotal,
      banks,
      crossBankHints,
    };
  }

  const currentYearSummary = yearlyBreakdowns[taxYear];
  const ytdDividendsTaxable = currentYearSummary.dividendsTaxable;
  const ytdInterestGross = currentYearSummary.interestGross;
  const ytdRealizedStockNet = currentYearSummary.realizedStockNet;
  const ytdRealizedOtherNet = currentYearSummary.realizedOtherNet;
  const ytdTaxableIncomeEstimate = currentYearSummary.taxableIncomeEstimate;
  const ytdTaxesPaid = currentYearSummary.taxesPaid;

  // Build Crypto § 23 EStG 1-year FIFO breakdown (aggregating all per-depot lots for each crypto security)
  const cryptoHoldings: CryptoSecurityTaxStatus[] = [];
  let cryptoTotalTaxFreeValue = 0;
  let cryptoTotalTaxableValue = 0;
  let cryptoTotalTaxFreeGain = 0;
  let cryptoTotalTaxableGain = 0;

  for (const h of holdings) {
    if (sleeveBySec.get(h.security.uuid) !== 'crypto') continue;
    const rawLots: DatedLot[] = [];
    for (const [k, lots] of lotsByDepotSec.entries()) {
      if (k.endsWith(`|${h.security.uuid}`)) rawLots.push(...lots);
    }
    rawLots.sort((a, b) => a.day - b.day);
    const lots: CryptoFifoLotInfo[] = rawLots
      .filter((l) => l.shares > 1e-7)
      .map((l) => {
        const daysHeld = Math.max(0, asOfEpochDay - l.day);
        // Exact German § 23 EStG / §§ 187-188 BGB 1-year holding period (leap-year safe: +1 calendar year + 1 day)
        const purchaseDt = new Date(l.day * 86_400_000);
        const unlockDt = Date.UTC(
          purchaseDt.getUTCFullYear() + 1,
          purchaseDt.getUTCMonth(),
          purchaseDt.getUTCDate() + 1
        );
        const unlockEpochDay = Math.floor(unlockDt / 86_400_000);
        const isTaxFree = asOfEpochDay >= unlockEpochDay;
        const daysUntilTaxFree = isTaxFree ? 0 : Math.max(1, unlockEpochDay - asOfEpochDay);
        const costBasis = l.shares * l.costPerShare;
        const currentValue = l.shares * h.currentPriceInBase;
        return {
          purchaseDate: epochDayToIso(l.day),
          unlockDate: epochDayToIso(unlockEpochDay),
          daysHeld,
          daysUntilTaxFree,
          isTaxFree,
          shares: l.shares,
          costBasis,
          currentValue,
          unrealizedGain: currentValue - costBasis,
        };
      });

    const taxFreeValue = lots.filter((l) => l.isTaxFree).reduce((s, l) => s + l.currentValue, 0);
    const taxableValue = lots.filter((l) => !l.isTaxFree).reduce((s, l) => s + l.currentValue, 0);
    const taxFreeGain = lots.filter((l) => l.isTaxFree).reduce((s, l) => s + l.unrealizedGain, 0);
    const taxableGain = lots.filter((l) => !l.isTaxFree).reduce((s, l) => s + l.unrealizedGain, 0);
    const nextLocked = lots.find((l) => !l.isTaxFree);

    cryptoTotalTaxFreeValue += taxFreeValue;
    cryptoTotalTaxableValue += taxableValue;
    cryptoTotalTaxFreeGain += taxFreeGain;
    cryptoTotalTaxableGain += taxableGain;

    cryptoHoldings.push({
      securityUuid: h.security.uuid,
      name: h.security.name,
      totalValue: h.marketValue,
      taxFreeValue,
      taxableValue,
      taxFreeGain,
      taxableGain,
      nextUnlockDate: nextLocked?.unlockDate ?? null,
      lots,
    });
  }

  // Tax-Loss Harvesting Scanner (open holdings with > 50 EUR unrealized loss)
  const lossCandidates: TaxLossCandidate[] = [];
  let totalHarvestableStockLoss = 0;
  let totalHarvestableOtherLoss = 0;

  for (const h of holdings) {
    if (h.unrealizedGain >= -50) continue;
    const sk = sleeveBySec.get(h.security.uuid) ?? 'etfs';
    const pot: TaxLossCandidate['pot'] =
      sk === 'stocks'
        ? 'Aktien-Topf'
        : sk === 'crypto'
        ? 'Krypto (§ 23)'
        : 'Sonstiger Topf (ETF)';
    if (sk === 'stocks') totalHarvestableStockLoss += Math.abs(h.unrealizedGain);
    else if (sk === 'etfs') totalHarvestableOtherLoss += Math.abs(h.unrealizedGain);

    lossCandidates.push({
      securityUuid: h.security.uuid,
      name: h.security.name,
      pot,
      marketValue: h.marketValue,
      costBasis: h.costBasis,
      unrealizedLoss: h.unrealizedGain,
      unrealizedLossPct: h.unrealizedGainPct,
    });
  }
  lossCandidates.sort((a, b) => a.unrealizedLoss - b.unrealizedLoss);

  // Next-January Vorabpauschale Estimator (official BMF Basiszins per tax year per § 18 Abs. 4 InvStG)
  const BASISZINS_BY_YEAR: Record<number, number> = {
    2023: 2.55,
    2024: 2.29,
    2025: 2.53,
    2026: 3.20, // BMF official 2026 Basiszins (published Jan 2, 2026)
  };
  const basiszinsPct = BASISZINS_BY_YEAR[taxYear] ?? 3.20;
  const vorabpauschaleByDepot: VorabpauschaleDepotEstimate[] = [];
  let estimatedVorabpauschaleTaxTotal = 0;

  for (const [portUuid, secShares] of portfolioSharesBySec.entries()) {
    let depotEtfVal = 0;
    let depotTax = 0;

    for (const [secUuid, sh] of secShares.entries()) {
      if (sh <= 1e-6) continue;
      if (sleeveBySec.get(secUuid) !== 'etfs') continue;
      const h = holdingMap.get(secUuid);
      if (!h) continue;

      const startQuote = getPriceOnOrBefore(h.security.prices, yearStartDay);
      const endQuote = h.currentPriceInBase;
      const startVal = sh * (startQuote > 0 ? converter.toBase(startQuote, h.security.currencyCode, yearStartDay) : endQuote);
      const endVal = sh * endQuote;
      depotEtfVal += endVal;

      const ytdGain = endVal - startVal;
      const basisertrag = startVal * (basiszinsPct / 100) * 0.7;
      // Scale YTD distributions proportionally to this depot's share of total security shares
      const totalSecDist = ytdDistributionsBySec.get(secUuid) ?? 0;
      const depotShareFrac = h.shares > 1e-6 ? Math.min(1, sh / h.shares) : 1;
      const depotDist = totalSecDist * depotShareFrac;

      // Legal § 18 Abs. 1 InvStG formula: min(Basisertrag, Wertsteigerung + Ausschüttungen) - Ausschüttungen
      const mehrbetrag = Math.max(0, ytdGain + depotDist);
      const vorabGross = Math.max(0, Math.min(basisertrag, mehrbetrag) - depotDist);
      if (vorabGross <= 0) continue;

      // Asset-class-aware Teilfreistellung (§ 20 InvStG): Equity >= 51% -> 30%, Mixed >= 25% -> 15%, Bond/Other -> 0%
      const lt = classifySecurityLookThrough(h);
      const eqShare = (lt.assetClass['Aktien (ETFs)'] ?? 0) + (lt.assetClass['Einzelaktien'] ?? 0);
      const tfRate = eqShare >= 0.51 ? 0.30 : eqShare >= 0.25 ? 0.15 : 0;
      const taxDue = vorabGross * (1 - tfRate) * 0.26375;
      depotTax += taxDue;
    }

    if (depotEtfVal > 1) {
      estimatedVorabpauschaleTaxTotal += depotTax;
      vorabpauschaleByDepot.push({
        depotName: portfolioNameMap.get(portUuid) ?? 'Depot',
        etfValue: depotEtfVal,
        estimatedTaxEur: depotTax,
      });
    }
  }
  vorabpauschaleByDepot.sort((a, b) => b.estimatedTaxEur - a.estimatedTaxEur);

  return {
    taxYear,
    cryptoHoldings,
    cryptoTotalTaxFreeValue,
    cryptoTotalTaxableValue,
    cryptoTotalTaxFreeGain,
    cryptoTotalTaxableGain,
    ytdDividendsTaxable,
    ytdInterestGross,
    ytdRealizedStockNet,
    ytdRealizedOtherNet,
    ytdTaxableIncomeEstimate,
    ytdTaxesPaid,
    lossCandidates,
    totalHarvestableStockLoss,
    totalHarvestableOtherLoss,
    basiszinsPct,
    estimatedVorabpauschaleTaxTotal,
    vorabpauschaleByDepot,
    availableTaxYears,
    yearlyBreakdowns,
  };
}

// ============================================================================
// 3. HIDDEN ETF TER, REDUNDANT INDICES & IDLE CASH APY AUDIT
// ============================================================================

function computeCostAndHygiene(
  client: PortfolioClient,
  converter: CurrencyConverter,
  holdings: SecurityHolding[],
  accounts: AccountBalance[],
  sleeveBySec: Map<string, SleeveKey>,
  totalPortfolioValue: number,
  asOfEpochDay: number
): CostAndHygieneReport {
  const etfTerItems: EtfTerItem[] = [];
  const indexGroups = new Map<string, Array<{ name: string; isin?: string; value: number; terPct: number }>>();

  let totalEtfValue = 0;
  let annualHiddenCostEur = 0;

  for (const h of holdings) {
    if (sleeveBySec.get(h.security.uuid) !== 'etfs') continue;
    const isin = h.security.isin?.trim().toUpperCase();
    const known = isin ? ETF_TER_BY_ISIN[isin] : undefined;
    const terPct = known?.terPct ?? 0.25;
    const indexGroup = known?.indexGroup ?? classifySecurityLookThrough(h).label;
    const annualCostEur = h.marketValue * (terPct / 100);

    totalEtfValue += h.marketValue;
    annualHiddenCostEur += annualCostEur;

    etfTerItems.push({
      securityUuid: h.security.uuid,
      name: h.security.name,
      isin: h.security.isin,
      marketValue: h.marketValue,
      terPct,
      annualCostEur,
      terSource: known ? 'isin' : 'estimated',
    });

    const grp = indexGroups.get(indexGroup) ?? [];
    grp.push({ name: h.security.name, isin: h.security.isin, value: h.marketValue, terPct });
    indexGroups.set(indexGroup, grp);
  }

  etfTerItems.sort((a, b) => b.annualCostEur - a.annualCostEur);

  const weightedEtfTerPct = totalEtfValue > 0 ? (annualHiddenCostEur / totalEtfValue) * 100 : 0;
  const weightedTotalPortfolioTerPct =
    totalPortfolioValue > 0 ? (annualHiddenCostEur / totalPortfolioValue) * 100 : 0;

  // 15-year compounded drag on current ETF capital assuming 7% gross return
  const gross15 = totalEtfValue * Math.pow(1.07, 15);
  const net15 = totalEtfValue * Math.pow(1.07 - weightedEtfTerPct / 100, 15);
  const compoundedDrag15YrEur = Math.max(0, gross15 - net15);

  const redundantIndexGroups: RedundantIndexGroup[] = Array.from(indexGroups.entries())
    .filter(([, arr]) => arr.length >= 2)
    .map(([indexGroup, arr]) => {
      const sorted = [...arr].sort((a, b) => b.value - a.value);
      return {
        indexGroup,
        totalValue: sorted.reduce((s, e) => s + e.value, 0),
        minTerPct: Math.min(...sorted.map((e) => e.terPct)),
        maxTerPct: Math.max(...sorted.map((e) => e.terPct)),
        etfs: sorted,
      };
    })
    .sort((a, b) => b.totalValue - a.totalValue);

  // Per-account realized APY over last 12 months
  const ttmStart = asOfEpochDay - 365;
  const interestByAcc = new Map<string, number>();
  const balHistoryByAcc = new Map<string, Map<number, number>>(); // accUuid -> day -> delta
  const startBalByAcc = new Map<string, number>();

  for (const tx of client.transactions) {
    const day = isoToEpochDay(tx.date);
    const amt = converter.toBase(tx.amount, tx.currencyCode, day);
    const recordDelta = (accUuid: string | undefined, delta: number) => {
      if (!accUuid) return;
      if (day < ttmStart) {
        startBalByAcc.set(accUuid, (startBalByAcc.get(accUuid) ?? 0) + delta);
      } else if (day <= asOfEpochDay) {
        let m = balHistoryByAcc.get(accUuid);
        if (!m) {
          m = new Map();
          balHistoryByAcc.set(accUuid, m);
        }
        m.set(day, (m.get(day) ?? 0) + delta);
      }
    };

    let taxUnit = 0;
    for (const u of tx.units) {
      if (u.type === 'TAX') taxUnit += converter.toBase(u.amount, u.currencyCode, day);
    }

    switch (tx.type) {
      case 'DEPOSIT':
      case 'SALE':
      case 'DIVIDEND':
      case 'TAX_REFUND':
      case 'FEE_REFUND':
        recordDelta(tx.accountUuid, amt);
        break;
      case 'INTEREST':
        recordDelta(tx.accountUuid, amt);
        if (day >= ttmStart && day <= asOfEpochDay && tx.accountUuid) {
          interestByAcc.set(tx.accountUuid, (interestByAcc.get(tx.accountUuid) ?? 0) + amt + taxUnit);
        }
        break;
      case 'REMOVAL':
      case 'PURCHASE':
      case 'INTEREST_CHARGE':
      case 'TAX':
      case 'FEE':
        recordDelta(tx.accountUuid, -amt);
        break;
      case 'CASH_TRANSFER':
        recordDelta(tx.accountUuid, -amt);
        recordDelta(tx.otherAccountUuid, amt);
        break;
    }
  }

  const accountYields: AccountYieldAuditItem[] = [];
  let totalIdleCashEur = 0;
  let totalCashForWeighted = 0;

  for (const a of accounts) {
    if (a.balanceInBase <= 1) continue;
    let running = startBalByAcc.get(a.account.uuid) ?? 0;
    const dayMap = balHistoryByAcc.get(a.account.uuid);
    let balSum = 0;
    for (let d = ttmStart; d <= asOfEpochDay; d++) {
      const delta = dayMap?.get(d);
      if (delta) running += delta;
      balSum += Math.max(0, running);
    }
    const avgBalance12M = balSum / 366;
    const interestLast12M = interestByAcc.get(a.account.uuid) ?? 0;
    const effectiveApyPct =
      avgBalance12M > 50 ? Math.min(15, (interestLast12M / avgBalance12M) * 100) : 0;
    const isIdle = a.balanceInBase >= 1000 && effectiveApyPct < 1.0;

    if (isIdle) totalIdleCashEur += a.balanceInBase;
    totalCashForWeighted += a.balanceInBase;

    accountYields.push({
      accountUuid: a.account.uuid,
      name: a.account.name,
      currencyCode: a.account.currencyCode,
      currentBalance: a.balanceInBase,
      avgBalance12M,
      interestLast12M,
      effectiveApyPct,
      isIdle,
      exceedsDepositInsurance: a.balanceInBase > 100_000,
    });
  }
  accountYields.sort((a, b) => b.currentBalance - a.currentBalance);

  // Balance-weighted average of each account's effective 12M APY (prevents denominator spikes when cash was recently deployed)
  const weightedCashApyPct =
    totalCashForWeighted > 0
      ? accountYields.reduce((s, a) => s + a.currentBalance * a.effectiveApyPct, 0) /
        totalCashForWeighted
      : 0;

  return {
    etfTerItems,
    weightedEtfTerPct,
    weightedTotalPortfolioTerPct,
    annualHiddenCostEur,
    compoundedDrag15YrEur,
    redundantIndexGroups,
    accountYields,
    totalIdleCashEur,
    weightedCashApyPct,
  };
}

// ============================================================================
// 4. RISK CONTRIBUTION (RISK PARITY), VaR / CVaR & SWR DATA
// ============================================================================

function computeRiskParityAndVar(
  allDaily: DailyState[],
  holdings: SecurityHolding[],
  sleeveBySec: Map<string, SleeveKey>,
  totalPortfolioValue: number,
  asOfEpochDay: number
): RiskParityAndVarReport {
  // 1. Historical Daily & Monthly VaR / CVaR
  const dailyReturns: number[] = [];
  const monthlyFactor = new Map<string, number>();
  let prevVal = 0;

  for (const d of allDaily) {
    const denom = prevVal + d.inboundFlow;
    let r = 0;
    if (denom > 1) {
      const cand = (d.totalValue - prevVal - d.externalFlow) / denom;
      if (Number.isFinite(cand) && cand > -0.99 && cand < 5) r = cand;
    }
    prevVal = d.totalValue;
    if (isWeekday(d.epochDay)) dailyReturns.push(r);
    const ym = d.date.slice(0, 7);
    monthlyFactor.set(ym, (monthlyFactor.get(ym) ?? 1) * (1 + r));
  }

  const monthlyReturns = Array.from(monthlyFactor.values())
    .map((f) => (f - 1) * 100)
    .sort((a, b) => a - b);

  let monthlyVar95Pct: number | null = null;
  let monthlyCvar95Pct: number | null = null;
  if (monthlyReturns.length >= 12) {
    const idx5 = Math.max(0, Math.ceil(monthlyReturns.length * 0.05) - 1);
    monthlyVar95Pct = monthlyReturns[idx5];
    const tail = monthlyReturns.slice(0, idx5 + 1);
    monthlyCvar95Pct = tail.reduce((s, v) => s + v, 0) / tail.length;
  }

  const sortedDailyPct = dailyReturns.map((r) => r * 100).sort((a, b) => a - b);
  let dailyVar95Pct: number | null = null;
  let dailyVar99Pct: number | null = null;
  if (sortedDailyPct.length >= 40) {
    dailyVar95Pct = sortedDailyPct[Math.max(0, Math.ceil(sortedDailyPct.length * 0.05) - 1)];
    dailyVar99Pct = sortedDailyPct[Math.max(0, Math.ceil(sortedDailyPct.length * 0.01) - 1)];
  }

  // 2. Marginal Risk Contribution per open holding over last 1Y (weekdays)
  const startDay = asOfEpochDay - 365;
  const weekdays: number[] = [];
  for (let d = startDay; d <= asOfEpochDay; d++) {
    if (isWeekday(d)) weekdays.push(d);
  }

  const totalSecVal = holdings.reduce((s, h) => s + h.marketValue, 0);
  const pricedHoldings = holdings.filter(
    (h) => h.marketValue > 1 && h.security.prices.length >= 30
  );

  // Build aligned daily return vectors for each holding (sanitizing isolated 1-day quote-feed glitches
  // such as unadjusted split ticks that revert immediately on the next trading day)
  const holdingRets: number[][] = pricedHoldings.map((h) => {
    const rawPrices = weekdays.map((d) => getPriceOnOrBefore(h.security.prices, d));
    const cleanPrices = sanitizeSingleDayGlitches(rawPrices);
    const rets: number[] = [];
    for (let i = 1; i < cleanPrices.length; i++) {
      const prev = cleanPrices[i - 1];
      const cur = cleanPrices[i];
      rets.push(prev > 0 && cur > 0 ? cur / prev - 1 : 0);
    }
    return rets;
  });

  const weights = pricedHoldings.map((h) => (totalSecVal > 0 ? h.marketValue / totalSecVal : 0));
  const numSteps = Math.max(0, weekdays.length - 1);
  const portEqRets: number[] = new Array(numSteps).fill(0);
  for (let i = 0; i < pricedHoldings.length; i++) {
    const w = weights[i];
    const rVec = holdingRets[i];
    for (let t = 0; t < numSteps; t++) {
      portEqRets[t] += w * rVec[t];
    }
  }

  const portMean = numSteps > 0 ? portEqRets.reduce((s, v) => s + v, 0) / numSteps : 0;
  let portVar = 0;
  for (let t = 0; t < numSteps; t++) {
    const dp = portEqRets[t] - portMean;
    portVar += dp * dp;
  }

  const rawRisks = pricedHoldings.map((h, i) => {
    const rVec = holdingRets[i];
    const mean = numSteps > 0 ? rVec.reduce((s, v) => s + v, 0) / numSteps : 0;
    let cov = 0;
    let variance = 0;
    for (let t = 0; t < numSteps; t++) {
      const dr = rVec[t] - mean;
      const dp = portEqRets[t] - portMean;
      cov += dr * dp;
      variance += dr * dr;
    }
    const volPct = numSteps > 1 ? Math.sqrt(variance / (numSteps - 1)) * Math.sqrt(252) * 100 : 0;
    // Euler exact risk contribution: w_i * Cov(r_i, r_p) / Var(r_p)
    const contrib = portVar > 1e-12 ? (weights[i] * cov) / portVar : weights[i];
    return {
      securityUuid: h.security.uuid,
      name: h.security.name,
      sleeve: sleeveBySec.get(h.security.uuid) ?? 'etfs',
      capitalWeightPct: weights[i] * 100,
      riskShareRaw: Math.max(0, contrib),
      volatilityPct: volPct,
    };
  });

  const riskSum = rawRisks.reduce((s, r) => s + r.riskShareRaw, 0);
  const positionRisks: PositionRiskContribution[] = rawRisks
    .map((r) => {
      const riskSharePct = riskSum > 0 ? (r.riskShareRaw / riskSum) * 100 : r.capitalWeightPct;
      return {
        securityUuid: r.securityUuid,
        name: r.name,
        sleeve: r.sleeve,
        capitalWeightPct: r.capitalWeightPct,
        riskSharePct,
        volatilityPct: r.volatilityPct,
        riskToWeightRatio: r.capitalWeightPct > 0.05 ? riskSharePct / r.capitalWeightPct : 1,
      };
    })
    .sort((a, b) => b.riskSharePct - a.riskSharePct);

  const top5RiskSharePct = positionRisks.slice(0, 5).reduce((s, r) => s + r.riskSharePct, 0);

  // Portfolio unrealized gain fraction & ETF share of gains for SWR tax modeling
  let posGainTotal = 0;
  let posGainEtf = 0;
  for (const h of holdings) {
    if (h.unrealizedGain > 0) {
      posGainTotal += h.unrealizedGain;
      if (sleeveBySec.get(h.security.uuid) === 'etfs') {
        posGainEtf += h.unrealizedGain;
      }
    }
  }

  return {
    monthlyVar95Pct,
    monthlyVar95Eur: monthlyVar95Pct != null ? (monthlyVar95Pct / 100) * totalPortfolioValue : null,
    monthlyCvar95Pct,
    monthlyCvar95Eur: monthlyCvar95Pct != null ? (monthlyCvar95Pct / 100) * totalPortfolioValue : null,
    dailyVar95Pct,
    dailyVar95Eur: dailyVar95Pct != null ? (dailyVar95Pct / 100) * totalPortfolioValue : null,
    dailyVar99Eur: dailyVar99Pct != null ? (dailyVar99Pct / 100) * totalPortfolioValue : null,
    positionRisks,
    top5RiskSharePct,
    portfolioGainFraction: totalPortfolioValue > 0 ? Math.min(0.9, posGainTotal / totalPortfolioValue) : 0,
    etfShareOfGains: posGainTotal > 0 ? posGainEtf / posGainTotal : 0.7,
  };
}

function isWeekday(epochDay: number): boolean {
  const dow = (((epochDay + 4) % 7) + 7) % 7;
  return dow >= 1 && dow <= 5;
}

/**
 * Replaces isolated 1-day quote glitches (e.g. a split tick jumping >45% down/up and reverting
 * within ±20% of the previous day's price on the very next trading day) with linear interpolation.
 * Real crashes (which stay down) are untouched.
 */
function sanitizeSingleDayGlitches(prices: number[]): number[] {
  const out = [...prices];
  for (let i = 1; i < out.length - 1; i++) {
    const prev = out[i - 1];
    const cur = out[i];
    const next = out[i + 1];
    if (prev <= 0 || cur <= 0 || next <= 0) continue;
    const jumpRatio = cur / prev;
    const revertDiff = Math.abs(next / prev - 1);
    if ((jumpRatio < 0.55 || jumpRatio > 1.8) && revertDiff < 0.2) {
      out[i] = (prev + next) / 2;
    }
  }
  return out;
}

function computeStdDevAnnualized(returns: number[], periodsPerYear = 252): number | null {
  if (returns.length < 15) return null;
  const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
  let sumSq = 0;
  for (const r of returns) {
    const d = r - mean;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / (returns.length - 1)) * Math.sqrt(periodsPerYear) * 100;
}
