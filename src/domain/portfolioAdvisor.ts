import type { LiveEtfData } from './etfDataMapper';
import type { SecurityFundamentals } from './fundamentalsMapper';
import { classifySecurityLookThrough } from './lookthrough';
import { computeRemainingBankLossPots } from './proAudit';
import type { PortfolioSnapshot, SecurityHolding } from './types';
import {
  evaluateWatchlist,
  type WatchlistEvaluation,
} from './watchlistAdvisor';

export type HoldingAction =
  | 'SELL_CANDIDATE'
  | 'TRIM_REBALANCE'
  | 'TAX_LOCKED_HOLD'
  | 'ADD_CANDIDATE'
  | 'CORE_HOLD';

export type HoldingTaxClass =
  | 'STOCK'
  | 'EQUITY_ETF'
  | 'MIXED_ETF'
  | 'REIT_ETF'
  | 'BOND_OR_COMMODITY'
  | 'CRYPTO';

export interface HoldingBankTaxContext {
  /** All bank/depot names holding this security */
  depotNames: string[];
  /** Primary bank/depot holding the largest share of this security */
  primaryBankName: string;
  /** User-configured FSA for this bank (null if not set in Tax Cockpit) */
  bankConfiguredFsaEur: number | null;
  /** Implied FSA already consumed at this bank YTD */
  bankImpliedFsaUsedEur: number;
  /** Remaining tax-free FSA buffer at this bank (EUR, >= 0) */
  bankRemainingFsaEur: number;
  /** Market value (EUR) of this holding trimmable 100% tax-free via THIS bank's remaining FSA */
  taxFreeTrimViaFsaEur: number;
  /** Bank-internal matching loss pot (automatic bank offset without Anlage KAP) */
  sameBankLossPotEur: number;
  /** Matching loss pot at OTHER banks (requires Verlustbescheinigung by Dec 15!) */
  crossBankLossPotEur: number;
  /** True when the offsetting loss pot is only at a DIFFERENT bank (Dec-15 deadline applies) */
  requiresCrossBankCertDec15: boolean;
}

export interface HoldingTaxImpact {
  taxClass: HoldingTaxClass;
  taxClassLabel: string;
  teilfreistellungPct: number; // 0, 15, 30, 60 (or 100 for tax-free crypto)
  effectiveTaxRatePct: number; // e.g. 26.375% stock, 18.4625% equity ETF
  unrealizedGainEur: number;
  unrealizedGainPct: number;
  estimatedTaxOnFullSaleEur: number; // >= 0
  taxLossCreditEur: number; // > 0 when holding is in loss (harvestable tax shield)
  netProceedsAfterTaxEur: number;
  taxDragPctOfValue: number; // % of position value lost to tax on full sale
  /**
   * Break-even outperformance (%) a replacement investment must earn just to recover
   * the immediate German capital gains tax triggered by selling this holding:
   *   hurdle = taxDrag / (1 - taxDrag)
   */
  reinvestmentHurdlePct: number;
  /** Matching German loss pot available at THIS bank (YTD realized + open harvestable losses in compatible pot) */
  availableLossPotOffsetEur: number;
  /** Estimated tax on full sale AFTER offsetting THIS bank's matching loss pot + remaining FSA */
  taxAfterLossPotEur: number;
  /** Direct EUR tax savings achievable at THIS bank via matching loss pot + remaining FSA */
  taxSavingsViaLossPotEur: number;
  /** Market value (EUR) of this winning position that can be trimmed 100% tax-free at THIS bank (loss pot + FSA) */
  taxFreeTrimValueEur: number;
  /** Concrete German tax-optimization advice tailored to this position, its bank silo & FSA */
  taxOptimizationTip: string | null;
  /** Per-bank / per-depot German tax silo context (§ 43a Abs. 3 EStG) */
  bankTaxContext?: HoldingBankTaxContext;
  /** Crypto § 23 EStG fields (only populated for crypto holdings) */
  cryptoTaxFreeSharePct?: number;
  cryptoNextUnlockDate?: string | null;
  cryptoDaysToNextUnlock?: number | null;
}

export interface PortfolioTaxOptimizationSummary {
  /** Existing YTD realized loss pot in Aktien-Topf (>= 0) */
  existingStockLossPotEur: number;
  /** Existing YTD realized loss pot in Sonstiger Topf (>= 0) */
  existingOtherLossPotEur: number;
  /** Open unrealized losses > 50 € in single stocks (Aktien-Topf) */
  harvestableStockLossEur: number;
  /** Open unrealized losses > 50 € in ETFs (taxable portion after TFS entering Sonstiger Topf) */
  harvestableOtherLossTaxableEur: number;
  /** Combined tax-shield value (EUR) of all harvestable + existing loss pots */
  totalPotentialTaxShieldEur: number;
  /** Immediate cash tax refund achievable against YTD realized gains/dividends/interest */
  immediateYtdRefundPotentialEur: number;
  /** Open positions with harvestable loss (> 50 €) */
  lossCandidateUuids: string[];
  topStockLossNames: string[];
  topOtherLossNames: string[];
  /** Concrete pair-trade suggestion (harvest losers to tax-free trim an overweight/weak winner) */
  suggestedPairTrade: {
    winnerName: string;
    winnerBankName?: string;
    winnerWeightPct: number;
    taxFreeTrimValueEur: number;
    taxSavedEur: number;
    potLabel: string;
    loserNames: string[];
    requiresDec15Cert?: boolean;
  } | null;
  /** Remaining configured FSA across banks that can still be used tax-free this year */
  totalRemainingFsaEur: number;
  /** Banks that have realized losses while another bank has taxable gains (Dec-15 Verlustbescheinigung needed) */
  crossBankDec15AlertBanks: string[];
}

export interface HoldingResearchEvaluation extends WatchlistEvaluation {
  holding: SecurityHolding;
  isCrypto: boolean;
  portfolioWeightPct: number; // % of total portfolio (incl. cash)
  securitiesWeightPct: number; // % of securities value
  taxImpact: HoldingTaxImpact;
  holdingAction: HoldingAction;
  holdingActionLabel: string;
  holdingActionReason: string;
  isOverweightConcentration: boolean;
  isOverheated: boolean;
  isOversold: boolean;
  isInDowntrend: boolean;
}

export interface PortfolioResearchSummary {
  totalHoldingsCount: number;
  fundamentalsCoveredCount: number;
  /** Market-value weighted composite score across all evaluated holdings (0..100) */
  weightedPortfolioScore: number;
  /** Market-value weighted 12M analyst target upside (%) across covered holdings */
  weightedAnalystUpsidePct: number | null;
  /** Implied EUR upside across covered holdings based on 12M Wall Street targets */
  impliedUpsideEur: number | null;
  upsideCoveredValueEur: number;
  /** Market-value weighted aggregate fundamentals across covered single stocks */
  weightedStockPe: number | null;
  weightedStockRoicPct: number | null;
  weightedStockRevGrowthPct: number | null;
  /** Earnings radar (<= 14 days): holdings & total portfolio exposure at risk */
  earningsSoon: HoldingResearchEvaluation[];
  earningsSoonValueEur: number;
  earningsSoonWeightPct: number;
  /** Action buckets */
  sellCandidates: HoldingResearchEvaluation[];
  trimCandidates: HoldingResearchEvaluation[];
  taxLockedHolds: HoldingResearchEvaluation[];
  addCandidates: HoldingResearchEvaluation[];
  /** Tax-Loss Harvesting & Concentration insights */
  sellCandidatesTotalValueEur: number;
  harvestableTaxCreditFromSellsEur: number;
  taxOptimization: PortfolioTaxOptimizationSummary;
  overweightSingleStocks: HoldingResearchEvaluation[];
  overheatedCount: number;
  downtrendCount: number;
  expensiveEtfs: HoldingResearchEvaluation[];
  /** Top 3–5 concrete CIO action alerts for the executive summary card */
  cioInsights: Array<{
    tone: 'danger' | 'warning' | 'positive' | 'info';
    title: string;
    detail: string;
  }>;
}

const DE_ABGELTUNG_WITH_SOLI = 0.26375;

function detectCrypto(name: string): boolean {
  const upper = name.toUpperCase();
  return (
    upper.includes('BITCOIN') ||
    upper.includes('ETHEREUM') ||
    upper.includes('SOLANA') ||
    upper.includes('CRYPTO') ||
    /\b(BTC|ETH|SOL|XRP|ADA)\b/.test(upper)
  );
}

function classifyHoldingTax(
  holding: SecurityHolding,
  isEtf: boolean,
  isCrypto: boolean,
  liveEtfCache?: Record<string, LiveEtfData>
): {
  taxClass: HoldingTaxClass;
  taxClassLabel: string;
  teilfreistellungPct: number;
} {
  if (isCrypto) {
    return {
      taxClass: 'CRYPTO',
      taxClassLabel: 'Krypto (§ 23 EStG · 1J-Frist)',
      teilfreistellungPct: 0,
    };
  }

  const profile = classifySecurityLookThrough(holding, undefined, liveEtfCache);
  const equityEtfW = profile.assetClass['Aktien (ETFs)'] ?? 0;
  const reitW = profile.assetClass['Immobilien (REITs)'] ?? 0;
  const bondOrCommW = (profile.assetClass['Anleihen'] ?? 0) + (profile.assetClass['Rohstoffe'] ?? 0);

  if (reitW >= 0.51 && isEtf) {
    return {
      taxClass: 'REIT_ETF',
      taxClassLabel: 'Immobilien-ETF (60 % TFS)',
      teilfreistellungPct: 60,
    };
  }
  if (equityEtfW >= 0.51) {
    return {
      taxClass: 'EQUITY_ETF',
      taxClassLabel: 'Aktien-ETF (30 % TFS)',
      teilfreistellungPct: 30,
    };
  }
  if (equityEtfW >= 0.25 && isEtf) {
    return {
      taxClass: 'MIXED_ETF',
      taxClassLabel: 'Mischfonds (15 % TFS)',
      teilfreistellungPct: 15,
    };
  }
  if (bondOrCommW >= 0.51) {
    return {
      taxClass: 'BOND_OR_COMMODITY',
      taxClassLabel: 'Anleihen / Rohstoffe (0 % TFS)',
      teilfreistellungPct: 0,
    };
  }
  if (isEtf) {
    return {
      taxClass: 'EQUITY_ETF',
      taxClassLabel: 'Aktien-ETF (30 % TFS)',
      teilfreistellungPct: 30,
    };
  }
  return {
    taxClass: 'STOCK',
    taxClassLabel: 'Einzelaktie (Aktien-Topf · 26,38 %)',
    teilfreistellungPct: 0,
  };
}

/**
 * Evaluates ALL open portfolio holdings (stocks, ETFs, crypto) using the full 6-pillar
 * institutional model + German tax-aware sell/trim/lock-in decision logic + CIO portfolio summary.
 */
export function evaluatePortfolioHoldings(
  snapshot: PortfolioSnapshot,
  fundamentalsMap: Record<string, SecurityFundamentals>,
  liveEtfCache?: Record<string, LiveEtfData>,
  userFsaByBank?: Record<string, number>
): {
  evaluations: HoldingResearchEvaluation[];
  summary: PortfolioResearchSummary;
} {
  const holdings = snapshot.holdings;
  const holdingByUuid = new Map(holdings.map((h) => [h.security.uuid, h]));
  const perfAll = snapshot.getPerformance('ALL');
  const totalPortfolioValue = Math.max(1, perfAll.totalValue);
  const totalSecuritiesValue = Math.max(1, perfAll.securitiesValue);

  // Pull exact German Tax Cockpit data (YTD realized pots, per-bank silos, open Tax-Loss Harvesting & § 23 EStG crypto lots)
  const proAudit = snapshot.getProAudit();
  const taxCockpit = proAudit.tax;
  const cryptoTaxByUuid = new Map(
    taxCockpit.cryptoHoldings.map((c) => [c.securityUuid, c])
  );

  // Current-year per-bank German tax silos (§ 43a Abs. 3 EStG)
  const currentYearSummary = taxCockpit.yearlyBreakdowns?.[taxCockpit.taxYear];
  const currentYearBanks = currentYearSummary?.banks ?? [];
  const depotBanks = currentYearBanks.filter((b) => b.depotNames.length > 0);

  interface BankPoolInfo {
    id: string;
    name: string;
    configuredFsaEur: number | null;
    impliedFsaUsedEur: number;
    remainingFsaEur: number;
    stockLossPotEur: number;
    otherLossPotEur: number;
    combinedPotForStocksEur: number;
    realizedStockGainEur: number;
    realizedLossTotalEur: number;
    taxableIncomeEur: number;
    topStockLossNames: string[];
    topOtherLossNames: string[];
  }

  const bankPoolById = new Map<string, BankPoolInfo>();
  const banksForSecurity = new Map<string, Array<{ bankId: string; marketValue: number }>>();

  for (const bank of currentYearBanks) {
    const rawUserFsa = userFsaByBank?.[bank.entityId];
    let configuredFsaEur: number | null =
      rawUserFsa != null && Number.isFinite(rawUserFsa) && rawUserFsa >= 0 ? rawUserFsa : null;
    // If user hasn't configured per-bank FSA yet and there is only 1 depot bank, default to 1,000 € single-filer FSA
    if (
      configuredFsaEur == null &&
      depotBanks.length === 1 &&
      bank.depotNames.length > 0 &&
      (!userFsaByBank || Object.keys(userFsaByBank).length === 0)
    ) {
      configuredFsaEur = 1000;
    }
    const remainingFsaEur =
      configuredFsaEur != null ? Math.max(0, configuredFsaEur - bank.impliedFsaUsed) : 0;

    const {
      remainingStockLossPot: bankExistingStockLoss,
      remainingOtherLossPot: bankExistingOtherLoss,
    } = computeRemainingBankLossPots(bank);
    const bankStockLosers = bank.openPositions
      .filter((p) => p.pot === 'Aktien-Topf' && p.unrealizedGain < -50)
      .sort((a, b) => a.unrealizedGain - b.unrealizedGain);
    const bankOtherLosers = bank.openPositions
      .filter((p) => p.pot === 'Sonstiger Topf (ETF)' && p.unrealizedGain < -50)
      .sort((a, b) => a.unrealizedGain - b.unrealizedGain);

    const bankHarvestableStockLoss = bankStockLosers.reduce((s, p) => s + Math.abs(p.unrealizedGain), 0);
    const bankHarvestableOtherLossTaxable = bankOtherLosers.reduce(
      (s, p) => s + Math.abs(p.unrealizedGain) * p.tfsFactor,
      0
    );

    // Prevent double-counting (§ 43a Abs. 3 EStG):
    // If THIS bank already has positive realized stock gains YTD, harvesting open stock losses at THIS bank
    // is AUTOMATICALLY consumed first to refund tax on those YTD gains — only the excess remains for trimming winners!
    const bankYtdStockGain = Math.max(0, bank.realizedStockNet);
    const stockLossAvailableForTrimEur =
      bankExistingStockLoss + Math.max(0, bankHarvestableStockLoss - bankYtdStockGain);
    const otherLossPotEur = bankExistingOtherLoss + bankHarvestableOtherLossTaxable;

    bankPoolById.set(bank.entityId, {
      id: bank.entityId,
      name: bank.name,
      configuredFsaEur,
      impliedFsaUsedEur: bank.impliedFsaUsed,
      remainingFsaEur,
      stockLossPotEur: stockLossAvailableForTrimEur,
      otherLossPotEur,
      combinedPotForStocksEur: stockLossAvailableForTrimEur + otherLossPotEur,
      realizedStockGainEur: bankYtdStockGain,
      realizedLossTotalEur: bankExistingStockLoss + bankExistingOtherLoss,
      taxableIncomeEur: bank.taxableIncomeEstimate,
      topStockLossNames: bankStockLosers.slice(0, 3).map((p) => p.name),
      topOtherLossNames: bankOtherLosers.slice(0, 3).map((p) => p.name),
    });

    for (const pos of bank.openPositions) {
      const list = banksForSecurity.get(pos.securityUuid) ?? [];
      list.push({ bankId: bank.entityId, marketValue: pos.marketValue });
      banksForSecurity.set(pos.securityUuid, list);
    }
  }

  // Detect German domestic withholding banks that need a Dec-15 Verlustbescheinigung
  // (ONLY for German withholding institutions § 43a Abs. 3 S. 4 EStG, and ONLY before Dec 15!)
  const isPastDec15 = snapshot.asOfDate > `${taxCockpit.taxYear}-12-15`;
  const crossBankDec15AlertBanks: string[] = [];
  const totalRemainingFsaEur = Array.from(bankPoolById.values()).reduce(
    (s, b) => s + b.remainingFsaEur,
    0
  );
  if (!isPastDec15) {
    for (const rawBank of currentYearBanks) {
      if (!rawBank.isGermanWithholdingBroker) continue;
      const bank = bankPoolById.get(rawBank.entityId);
      if (!bank || bank.realizedLossTotalEur < 100) continue;
      const hasOtherBankWithGains = Array.from(bankPoolById.values()).some(
        (other) => other.id !== bank.id && other.taxableIncomeEur >= 200
      );
      if (hasOtherBankWithGains) {
        crossBankDec15AlertBanks.push(bank.name);
      }
    }
  }

  // German § 20 Abs. 6 EStG loss-pot pools (ONLY German withholding banks; foreign P2P/brokers go directly to Anlage KAP!):
  // - Aktien-Verlusttopf: ONLY offsettable against single-stock gains
  // - Sonstiger Verlusttopf: offsettable against ETFs, dividends, interest AND single-stock gains!
  const germanBanks = currentYearBanks.filter((b) => b.isGermanWithholdingBroker);
  const existingStockLossPotEur =
    germanBanks.length > 0
      ? germanBanks.reduce((s, b) => s + computeRemainingBankLossPots(b).remainingStockLossPot, 0)
      : Math.max(0, -taxCockpit.ytdRealizedStockNet);
  const existingOtherLossPotEur =
    germanBanks.length > 0
      ? germanBanks.reduce((s, b) => s + computeRemainingBankLossPots(b).remainingOtherLossPot, 0)
      : Math.max(
          0,
          -(
            taxCockpit.ytdRealizedOtherNet +
            taxCockpit.ytdDividendsTaxable +
            taxCockpit.ytdInterestGross +
            Math.max(0, taxCockpit.ytdRealizedStockNet)
          )
        );
  const harvestableStockLossEur = taxCockpit.totalHarvestableStockLoss;
  // Equity ETF losses enter Sonstiger Topf at 70% due to 30% Teilfreistellung
  const harvestableOtherLossTaxableEur = taxCockpit.totalHarvestableOtherLoss * 0.7;

  const stockLossCandidates = taxCockpit.lossCandidates.filter((c) => c.pot === 'Aktien-Topf');
  const otherLossCandidates = taxCockpit.lossCandidates.filter((c) => c.pot === 'Sonstiger Topf (ETF)');
  const topStockLossNames = stockLossCandidates.slice(0, 3).map((c) => c.name);
  const topOtherLossNames = otherLossCandidates.slice(0, 3).map((c) => c.name);

  // Total available taxable loss offsets across the depot
  const totalStockPotPoolEur = existingStockLossPotEur + harvestableStockLossEur;
  const totalOtherPotPoolEur = existingOtherLossPotEur + harvestableOtherLossTaxableEur;
  const totalCombinedPotForStocksEur = totalStockPotPoolEur + totalOtherPotPoolEur;

  // Identify top single-stock winner (for concrete loss-harvesting pairing advice on losing stocks)
  const topStockWinnerHolding = holdings
    .filter(
      (h) =>
        h.unrealizedGain > 500 &&
        !/ETF|UCITS|MSCI|FTSE|STOXX|BITCOIN|ETHEREUM|SOLANA/i.test(h.security.name)
    )
    .sort((a, b) => b.marketValue - a.marketValue)[0];

  // Reuse the exact 6-pillar technical + fundamental + Wall Street + correlation engine
  const baseEvals = evaluateWatchlist(
    snapshot,
    holdings.map((h) => h.security.uuid),
    fundamentalsMap,
    liveEtfCache
  );

  const evaluations: HoldingResearchEvaluation[] = [];

  for (const base of baseEvals) {
    const holding = holdingByUuid.get(base.security.uuid);
    if (!holding) continue;

    const isCrypto = detectCrypto(holding.security.name);
    const portfolioWeightPct = (holding.marketValue / totalPortfolioValue) * 100;
    const securitiesWeightPct = (holding.marketValue / totalSecuritiesValue) * 100;

    // 1. Exact German Tax Impact on Sale (including matching Verlusttöpfe!)
    const taxClassInfo = classifyHoldingTax(holding, base.isEtf, isCrypto, liveEtfCache);
    const tfsFactor = 1 - taxClassInfo.teilfreistellungPct / 100;
    const effectiveRate = isCrypto
      ? 0.42 // conservative top marginal income tax rate if sold inside 1-year lock-up (§ 23 EStG)
      : DE_ABGELTUNG_WITH_SOLI * tfsFactor;

    let estimatedTaxOnFullSaleEur = 0;
    let taxLossCreditEur = 0;
    let cryptoTaxFreeSharePct: number | undefined;
    let cryptoNextUnlockDate: string | null | undefined;
    let cryptoDaysToNextUnlock: number | null | undefined;
    let cryptoLockedGainEur = 0;

    if (isCrypto) {
      const cTax = cryptoTaxByUuid.get(holding.security.uuid);
      if (cTax) {
        cryptoTaxFreeSharePct =
          cTax.totalValue > 0 ? (cTax.taxFreeValue / cTax.totalValue) * 100 : 100;
        cryptoNextUnlockDate = cTax.nextUnlockDate;
        const lockedLots = cTax.lots.filter((l) => !l.isTaxFree);
        cryptoDaysToNextUnlock =
          lockedLots.length > 0 ? Math.min(...lockedLots.map((l) => l.daysUntilTaxFree)) : null;
        // Only unrealized gain on STILL-LOCKED lots (< 1 year) triggers income tax (§ 23 EStG)!
        cryptoLockedGainEur = lockedLots.reduce((s, l) => s + l.unrealizedGain, 0);
        if (cryptoLockedGainEur > 0) {
          estimatedTaxOnFullSaleEur = cryptoLockedGainEur * effectiveRate;
        }
      } else {
        cryptoLockedGainEur = holding.unrealizedGain;
        if (holding.unrealizedGain > 0) {
          estimatedTaxOnFullSaleEur = holding.unrealizedGain * effectiveRate;
        }
      }
    } else {
      if (holding.unrealizedGain > 0) {
        estimatedTaxOnFullSaleEur = holding.unrealizedGain * effectiveRate;
      } else if (holding.unrealizedGain < 0) {
        taxLossCreditEur = Math.abs(holding.unrealizedGain) * effectiveRate;
      }
    }

    const netProceedsAfterTaxEur = Math.max(0, holding.marketValue - estimatedTaxOnFullSaleEur);
    const taxDragPctOfValue =
      holding.marketValue > 0 ? (estimatedTaxOnFullSaleEur / holding.marketValue) * 100 : 0;
    const taxFrac = Math.min(0.49, taxDragPctOfValue / 100);
    const reinvestmentHurdlePct = taxFrac > 0 ? (taxFrac / (1 - taxFrac)) * 100 : 0;

    // Matching loss-pot & remaining-FSA offset for THIS position (strictly obeying § 43a Abs. 3 & § 20 Abs. 6 EStG!)
    // Taxable gain entering German tax base = unrealizedGain * tfsFactor (1.0 for stocks, 0.7 for equity ETFs)
    const taxableGainEur = !isCrypto && holding.unrealizedGain > 0 ? holding.unrealizedGain * tfsFactor : 0;
    const secBankEntries = (banksForSecurity.get(holding.security.uuid) ?? []).sort(
      (a, b) => b.marketValue - a.marketValue
    );
    const holdingBanks = secBankEntries
      .map((entry) => bankPoolById.get(entry.bankId))
      .filter((b): b is BankPoolInfo => b != null);
    const primaryBank = holdingBanks[0] ?? null;

    let sameBankLossPotEur = 0;
    let crossBankLossPotEur = 0;
    let bankRemainingFsaEur = 0;
    let sameBankLossNames: string[] = [];

    if (!isCrypto) {
      if (holdingBanks.length > 0) {
        const holdingBankIds = new Set(holdingBanks.map((b) => b.id));
        bankRemainingFsaEur = holdingBanks.reduce((s, b) => s + b.remainingFsaEur, 0);
        sameBankLossPotEur = holdingBanks.reduce(
          (s, b) =>
            s + (taxClassInfo.taxClass === 'STOCK' ? b.combinedPotForStocksEur : b.otherLossPotEur),
          0
        );
        crossBankLossPotEur = Array.from(bankPoolById.values())
          .filter((b) => !holdingBankIds.has(b.id))
          .reduce(
            (s, b) =>
              s + (taxClassInfo.taxClass === 'STOCK' ? b.combinedPotForStocksEur : b.otherLossPotEur),
            0
          );
        sameBankLossNames = Array.from(
          new Set(
            holdingBanks.flatMap((b) =>
              taxClassInfo.taxClass === 'STOCK'
                ? [...b.topStockLossNames, ...b.topOtherLossNames]
                : b.topOtherLossNames
            )
          )
        ).slice(0, 3);
      } else {
        // Fallback when no portfolio mapping is available
        sameBankLossPotEur =
          taxClassInfo.taxClass === 'STOCK' ? totalCombinedPotForStocksEur : totalOtherPotPoolEur;
        sameBankLossNames =
          taxClassInfo.taxClass === 'STOCK' ? topStockLossNames : topOtherLossNames;
      }
    }

    const availableLossPotOffsetEur = !isCrypto && taxableGainEur > 0 ? sameBankLossPotEur : 0;
    const directBankOffsetPoolEur =
      !isCrypto && taxableGainEur > 0 ? sameBankLossPotEur + bankRemainingFsaEur : 0;

    const offsetUsedEur = Math.min(taxableGainEur, directBankOffsetPoolEur);
    const taxAfterLossPotEur =
      !isCrypto && taxableGainEur > 0
        ? Math.max(0, taxableGainEur - offsetUsedEur) * DE_ABGELTUNG_WITH_SOLI
        : estimatedTaxOnFullSaleEur;
    const taxSavingsViaLossPotEur = Math.max(0, estimatedTaxOnFullSaleEur - taxAfterLossPotEur);

    // Exact EUR market value of THIS winning holding trimmable at 0 € tax at THIS bank (same-bank loss pot + remaining FSA)
    let taxFreeTrimValueEur = 0;
    let taxFreeTrimViaFsaEur = 0;
    if (!isCrypto && taxableGainEur > 1) {
      const taxableGainPerEurValue = taxableGainEur / Math.max(1, holding.marketValue);
      if (taxableGainPerEurValue > 0.005) {
        if (bankRemainingFsaEur >= 30) {
          taxFreeTrimViaFsaEur = Math.min(
            holding.marketValue,
            bankRemainingFsaEur / taxableGainPerEurValue
          );
        }
        if (directBankOffsetPoolEur >= 50) {
          taxFreeTrimValueEur = Math.min(
            holding.marketValue,
            directBankOffsetPoolEur / taxableGainPerEurValue
          );
        }
      }
    }

    const requiresCrossBankCertDec15 =
      !isCrypto &&
      taxableGainEur > 100 &&
      sameBankLossPotEur < 50 &&
      bankRemainingFsaEur < 50 &&
      crossBankLossPotEur >= 100;

    const bankTaxContext: HoldingBankTaxContext | undefined = primaryBank
      ? {
          depotNames: holdingBanks.map((b) => b.name),
          primaryBankName: primaryBank.name,
          bankConfiguredFsaEur: primaryBank.configuredFsaEur,
          bankImpliedFsaUsedEur: primaryBank.impliedFsaUsedEur,
          bankRemainingFsaEur,
          taxFreeTrimViaFsaEur,
          sameBankLossPotEur,
          crossBankLossPotEur,
          requiresCrossBankCertDec15,
        }
      : undefined;

    // Build tailored German tax optimization tip for THIS individual position (bank-silo & FSA aware!)
    let taxOptimizationTip: string | null = null;
    const bankLabel = primaryBank ? ` bei ${primaryBank.name}` : '';
    if (!isCrypto && holding.unrealizedGain < -50) {
      if (taxClassInfo.taxClass === 'STOCK') {
        const bankYtdStockGain = primaryBank ? primaryBank.realizedStockGainEur : Math.max(0, taxCockpit.ytdRealizedStockNet);
        if (bankYtdStockGain >= 100) {
          const refund = Math.min(bankYtdStockGain, Math.abs(holding.unrealizedGain)) * DE_ABGELTUNG_WITH_SOLI;
          taxOptimizationTip = `Aktien-Verlusttopf${bankLabel}: Verlust von ${Math.round(
            Math.abs(holding.unrealizedGain)
          ).toLocaleString('de-DE')} € holt bis zu ~${Math.round(refund).toLocaleString(
            'de-DE'
          )} € bereits gezahlte Aktien-Steuer direkt zurück.`;
        } else if (primaryBank) {
          // Prefer a winning stock in the SAME bank!
          const sameBankWinner = currentYearBanks
            .find((b) => b.entityId === primaryBank.id)
            ?.openPositions.filter((p) => p.pot === 'Aktien-Topf' && p.unrealizedGain > 300)
            .sort((a, b) => b.marketValue - a.marketValue)[0];
          if (sameBankWinner) {
            const winnerGainFrac = Math.max(
              0.05,
              sameBankWinner.unrealizedGain / Math.max(1, sameBankWinner.marketValue)
            );
            const trimVal = Math.min(
              sameBankWinner.marketValue,
              Math.abs(holding.unrealizedGain) / winnerGainFrac
            );
            taxOptimizationTip = `Aktien-Verlusttopf (bank-internes Tax-Loss Harvesting${bankLabel}): Realisierung (~${Math.round(
              taxLossCreditEur
            ).toLocaleString('de-DE')} € Steuervorteil) ermöglicht einen sofort steuerfreien Teilverkauf von bis zu ~${Math.round(
              trimVal
            ).toLocaleString('de-DE')} € bei ${sameBankWinner.name} (selbes Depot, ohne Verlustbescheinigung).`;
          } else if (topStockWinnerHolding) {
            taxOptimizationTip = `Aktien-Verlusttopf${bankLabel} (~${Math.round(
              taxLossCreditEur
            ).toLocaleString('de-DE')} € Steuervorteil): Für Verrechnung mit Gewinnen bei einer anderen Bank (z. B. ${topStockWinnerHolding.security.name}) ist bis zum 15.12. eine Verlustbescheinigung nötig.`;
          } else {
            taxOptimizationTip = `Aktien-Verlusttopf${bankLabel}: Realisierung sichert ~${Math.round(
              taxLossCreditEur
            ).toLocaleString('de-DE')} € Steuervorteil für zukünftige Aktiengewinne.`;
          }
        } else {
          taxOptimizationTip = `Aktien-Verlusttopf: Realisierung sichert ~${Math.round(
            taxLossCreditEur
          ).toLocaleString('de-DE')} € Steuervorteil für zukünftige Aktiengewinne.`;
        }
      } else {
        taxOptimizationTip = `Sonstiger Verlusttopf (ETF)${bankLabel}: Realisierung (~${Math.round(
          taxLossCreditEur
        ).toLocaleString('de-DE')} € Steuervorteil nach TFS) ist direkt${bankLabel} verrechenbar mit Dividenden, Zinsen, ETF- & Aktiengewinnen.`;
      }
    } else if (!isCrypto && taxSavingsViaLossPotEur >= 30 && taxFreeTrimValueEur >= 150) {
      const hasFsaPart = bankRemainingFsaEur >= 30 && taxFreeTrimViaFsaEur >= 100;
      const hasPotPart = sameBankLossPotEur >= 50;
      const potSrc =
        sameBankLossNames.length > 0
          ? `z. B. ${sameBankLossNames.slice(0, 2).join(', ')}`
          : taxClassInfo.taxClass === 'STOCK'
          ? 'Aktien-Verlusttopf'
          : 'Sonstiger Verlusttopf';
      if (hasFsaPart && hasPotPart) {
        taxOptimizationTip = `Steuerfrei${bankLabel} (Rest-FSA ~${Math.round(
          bankRemainingFsaEur
        ).toLocaleString('de-DE')} € + Verlusttopf ${potSrc}): Bis zu ${Math.round(
          taxFreeTrimValueEur
        ).toLocaleString('de-DE')} € lassen sich aktuell komplett steuerfrei verkaufen/trimmen (Steuerersparnis ~${Math.round(
          taxSavingsViaLossPotEur
        ).toLocaleString('de-DE')} €).`;
      } else if (hasFsaPart) {
        taxOptimizationTip = `Rest-FSA${bankLabel} (~${Math.round(
          bankRemainingFsaEur
        ).toLocaleString('de-DE')} € frei): Bis zu ${Math.round(
          taxFreeTrimViaFsaEur
        ).toLocaleString('de-DE')} € dieser Position lassen sich aktuell komplett steuerfrei verkaufen/rebalancen (Steuerersparnis ~${Math.round(
          taxSavingsViaLossPotEur
        ).toLocaleString('de-DE')} €).`;
      } else {
        taxOptimizationTip = `Bank-interner Verlusttopf${bankLabel} (${potSrc}): Bis zu ${Math.round(
          taxFreeTrimValueEur
        ).toLocaleString('de-DE')} € dieser Position lassen sich aktuell komplett steuerfrei verkaufen/trimmen (Steuerersparnis ~${Math.round(
          taxSavingsViaLossPotEur
        ).toLocaleString('de-DE')} €).`;
      }
    } else if (requiresCrossBankCertDec15) {
      taxOptimizationTip = `Bank-Silo-Hinweis (§ 43a EStG): Im Depot${bankLabel} liegt kein Verlusttopf/Rest-FSA. Bei einer anderen Bank existieren zwar ~${Math.round(
        crossBankLossPotEur
      ).toLocaleString('de-DE')} € passende Verluste — eine Verrechnung klappt aber nur per Verlustbescheinigung (Antrag bis 15.12.) über die Anlage KAP.`;
    } else if (
      isCrypto &&
      cryptoLockedGainEur > 50 &&
      cryptoDaysToNextUnlock != null &&
      cryptoDaysToNextUnlock <= 90
    ) {
      taxOptimizationTip = `§ 23 EStG Countdown: Nächste Krypto-Tranche im Gewinn wird in ${cryptoDaysToNextUnlock} Tagen (${cryptoNextUnlockDate}) zu 100 % steuerfrei — Verkauf unbedingt aufschieben!`;
    } else if (
      isCrypto &&
      cryptoLockedGainEur < -50 &&
      cryptoDaysToNextUnlock != null &&
      cryptoDaysToNextUnlock <= 90
    ) {
      taxOptimizationTip = `§ 23 EStG Verlust-Harvesting (Frist läuft am ${cryptoNextUnlockDate} ab!): Buchverlust von ~${Math.round(
        Math.abs(cryptoLockedGainEur)
      ).toLocaleString('de-DE')} € innerhalb der 1-Jahres-Frist verfällt nach Ablauf für immer — Verkauf (ggf. mit direktem Rückkauf) sichert den §-23-Verlustvortrag!`;
    } else if (isCrypto && (cryptoTaxFreeSharePct ?? 0) >= 99) {
      taxOptimizationTip =
        holding.unrealizedGain >= 0
          ? '100 % steuerfrei nach § 23 EStG (> 1 Jahr Haltedauer) — Rebalancing oder Gewinnmitnahme jederzeit ohne Steuerabzug möglich.'
          : '100 % steuerfrei nach § 23 EStG (> 1 Jahr Haltedauer) — Verkauf ist komplett steuerneutral (weder Steuerlast noch nutzbarer Verlustvortrag).';
    }

    const taxImpact: HoldingTaxImpact = {
      taxClass: taxClassInfo.taxClass,
      taxClassLabel: taxClassInfo.taxClassLabel,
      teilfreistellungPct: taxClassInfo.teilfreistellungPct,
      effectiveTaxRatePct: effectiveRate * 100,
      unrealizedGainEur: holding.unrealizedGain,
      unrealizedGainPct: holding.unrealizedGainPct,
      estimatedTaxOnFullSaleEur,
      taxLossCreditEur,
      netProceedsAfterTaxEur,
      taxDragPctOfValue,
      reinvestmentHurdlePct,
      availableLossPotOffsetEur,
      taxAfterLossPotEur,
      taxSavingsViaLossPotEur,
      taxFreeTrimValueEur,
      taxOptimizationTip,
      bankTaxContext,
      cryptoTaxFreeSharePct,
      cryptoNextUnlockDate,
      cryptoDaysToNextUnlock,
    };

    // 2. Risk / Technical Flags
    const isOverweightConcentration = !base.isEtf && !isCrypto && portfolioWeightPct >= 8.0;
    const isOverheated = base.technicals.rsi14 != null && base.technicals.rsi14 >= 72;
    const isOversold = base.technicals.rsi14 != null && base.technicals.rsi14 <= 30;
    const isInDowntrend = base.technicals.trendRegime === 'downtrend';

    const f = base.fundamentals;
    const analystBearish =
      f?.analystRating === 'Sell' ||
      f?.analystRating === 'StrongSell' ||
      (f?.targetUpsidePct != null && f.targetUpsidePct <= -10);

    // 3. Tax-Aware Portfolio Manager Holding Verdict (factoring in matching loss pots!)
    let holdingAction: HoldingAction = 'CORE_HOLD';
    let holdingActionLabel = 'Halten (Kern)';
    let holdingActionReason = '';

    // Effective hurdle AFTER using available matching loss pot!
    const effTaxFracAfterPot =
      holding.marketValue > 0 ? Math.min(0.49, taxAfterLossPotEur / holding.marketValue) : 0;
    const effHurdleAfterPotPct =
      effTaxFracAfterPot > 0 ? (effTaxFracAfterPot / (1 - effTaxFracAfterPot)) * 100 : 0;

    const hasHeavyTaxLockGross = taxDragPctOfValue >= 7.5 || reinvestmentHurdlePct >= 8.5;
    const lossPotUnlocksSale = hasHeavyTaxLockGross && effHurdleAfterPotPct < 4.5 && taxSavingsViaLossPotEur >= 100;
    const hasHeavyTaxLock = hasHeavyTaxLockGross && !lossPotUnlocksSale;
    // § 23 EStG Crypto:
    // - Tax-lock ONLY applies when locked lots (< 1Y) are in a GAIN (waiting makes gain 100% tax-free!).
    // - When locked lots (< 1Y) are in a LOSS, there is NO tax lock — selling BEFORE the 1Y deadline harvests a § 23 loss carryforward!
    const cryptoNearUnlock =
      isCrypto &&
      cryptoLockedGainEur > 50 &&
      cryptoDaysToNextUnlock != null &&
      cryptoDaysToNextUnlock <= 90;
    const cryptoLossExpiringSoon =
      isCrypto &&
      cryptoLockedGainEur < -50 &&
      cryptoDaysToNextUnlock != null &&
      cryptoDaysToNextUnlock <= 90;

    const fundamentallyWeak =
      (base.hasFundamentals && base.compositeScore < 46) ||
      (base.hasFundamentals && analystBearish && base.compositeScore < 54) ||
      (!base.hasFundamentals && !base.isEtf && isInDowntrend && base.compositeScore < 44);

    const severelyBroken = base.hasFundamentals && base.compositeScore < 34;

    if (severelyBroken && !cryptoNearUnlock) {
      holdingAction = 'SELL_CANDIDATE';
      holdingActionLabel = 'Verkauf prüfen';
      holdingActionReason =
        taxLossCreditEur >= 50
          ? `Schwacher Gesamt-Score (${base.compositeScore}/100) + steuerlicher Verlusttopf-Vorteil (~${Math.round(
              taxLossCreditEur
            )} € Steuergutschrift) — ideal für Tax-Loss Harvesting & Umschichtung.`
          : lossPotUnlocksSale
          ? `Schwacher Gesamt-Score (${base.compositeScore}/100) — durch Verrechnung mit deinem Verlusttopf lässt sich der Ausstieg fast steuerfrei umsetzen (Steuerersparnis ~${Math.round(
              taxSavingsViaLossPotEur
            )} €).`
          : `Deutliche fundamentale/technische Schwäche (${base.compositeScore}/100) überwiegt die Steuerlast (~${Math.round(
              estimatedTaxOnFullSaleEur
            )} €, Hürde +${reinvestmentHurdlePct.toFixed(1)} %).`;
    } else if (fundamentallyWeak && !base.isEtf) {
      if (cryptoNearUnlock) {
        holdingAction = 'TAX_LOCKED_HOLD';
        holdingActionLabel = 'Steuer-Halten';
        holdingActionReason = `Technisch schwach, aber nächste Krypto-Tranche wird bereits in ${cryptoDaysToNextUnlock} Tagen (§ 23 EStG) zu 100 % steuerfrei — Frist unbedingt abwarten!`;
      } else if (hasHeavyTaxLock && taxLossCreditEur <= 0) {
        holdingAction = 'TAX_LOCKED_HOLD';
        holdingActionLabel = 'Steuer-Halten';
        holdingActionReason = `Bewertung/Trend angeschlagen (${base.compositeScore}/100), aber Verkauf kostet ~${Math.round(
          estimatedTaxOnFullSaleEur
        )} € Steuer (Hürde +${reinvestmentHurdlePct.toFixed(1)} %)${
          taxFreeTrimValueEur >= 500
            ? ` — über deinen Verlusttopf wären aber bis zu ~${Math.round(
                taxFreeTrimValueEur
              ).toLocaleString('de-DE')} € steuerfrei trimmbar.`
            : ' — eher laufen lassen oder über Neugeld verwässern.'
        }`;
      } else {
        holdingAction = 'SELL_CANDIDATE';
        holdingActionLabel = 'Verkauf prüfen';
        holdingActionReason =
          cryptoLossExpiringSoon
            ? `Schwaches Chance-Risiko-Profil (${base.compositeScore}/100) im Buchverlust (< 1J) — Verkauf vor dem ${cryptoNextUnlockDate} sichert ~${Math.round(
                Math.abs(cryptoLockedGainEur)
              ).toLocaleString('de-DE')} € §-23-Verlustvortrag, bevor die Frist verfällt!`
            : isCrypto && (cryptoTaxFreeSharePct ?? 0) >= 99
            ? `Schwaches Chance-Risiko-Profil (${base.compositeScore}/100) — nach > 1 Jahr Haltedauer (§ 23 EStG) komplett steuerneutral umschichtbar (kein Steuerabzug, kein Verlustvortrag).`
            : taxLossCreditEur >= 30
            ? `Schwaches Chance-Risiko-Profil (${base.compositeScore}/100) im Buchverlust — Verkauf aktiviert ~${Math.round(
                taxLossCreditEur
              )} € Steuervorteil (${taxClassInfo.taxClass === 'STOCK' ? 'Aktien-Topf' : 'Sonstiger Topf'}).`
            : lossPotUnlocksSale
            ? `Angeschlagen (${base.compositeScore}/100) — dank Verrechnung mit deinem Verlusttopf (~${Math.round(
                taxSavingsViaLossPotEur
              )} € Steuerersparnis) ohne hohe Steuerfalle umschichtbar!`
            : analystBearish
            ? `Schwacher Score (${base.compositeScore}/100) & skeptischer Analystenkonsens bei geringer Steuerlast (Hürde nur +${reinvestmentHurdlePct.toFixed(
                1
              )} %).`
            : `Unterdurchschnittlicher Score (${base.compositeScore}/100) bei moderater Steuerlast (Hürde +${reinvestmentHurdlePct.toFixed(
                1
              )} %) — Kapitalallokation prüfen.`;
      }
    } else if (
      isOverweightConcentration ||
      (isOverheated && f?.targetUpsidePct != null && f.targetUpsidePct < -5 && portfolioWeightPct >= 3)
    ) {
      holdingAction = 'TRIM_REBALANCE';
      holdingActionLabel = 'Trimmen / Risiko';
      holdingActionReason = isOverweightConcentration
        ? `Klumpenrisiko: Einzelaktie macht ${portfolioWeightPct.toFixed(
            1
          )} % deines Gesamtdepots aus!${
            taxFreeTrimValueEur >= 500
              ? ` Steuer-Tipp: Durch Verrechnung mit deinem Verlusttopf (${
                  topStockLossNames.length > 0 ? topStockLossNames.slice(0, 2).join(', ') : 'Aktien-Topf'
                }) kannst du sofort bis zu ~${Math.round(taxFreeTrimValueEur).toLocaleString(
                  'de-DE'
                )} € komplett steuerfrei abbauen (~${Math.round(taxSavingsViaLossPotEur).toLocaleString(
                  'de-DE'
                )} € Steuer gespart).`
              : hasHeavyTaxLockGross
              ? ` Wegen hoher Steuerlast (Hürde +${reinvestmentHurdlePct.toFixed(
                  1
                )} %) vorrangig über neue Sparraten verwässern.`
              : ' Teilgewinnmitnahme / Rebalancing auf ~5–7 % Zielgewicht reduziert Einzelrisiko spürbar.'
          }`
        : `Kurzfristig überhitzt (RSI ${base.technicals.rsi14?.toFixed(
            0
          )}) und über Analysten-Kursziel (${f?.targetUpsidePct?.toFixed(
            1
          )} %) — Teilgewinnmitnahme prüfen.`;
    } else if (
      !isCrypto &&
      base.hasFundamentals &&
      (base.isEtf
        ? base.compositeScore >= 68 && (f?.terPct == null || f.terPct <= 0.3)
        : (base.recommendation === 'STRONG_BUY' || base.recommendation === 'BUY') &&
          base.compositeScore >= 68) &&
      base.portfolioFit.recommendedWeightPct >= 0.8 &&
      !isOverheated
    ) {
      holdingAction = 'ADD_CANDIDATE';
      holdingActionLabel = 'Aufstocken';
      holdingActionReason = `Hohe Überzeugung (${base.compositeScore}/100) und noch ~${base.portfolioFit.recommendedWeightPct.toFixed(
        1
      )} % Platz bis zur Risk-Parity-Zielgröße — attraktiver Nachkauf-Kandidat für frisches Kapital.`;
    } else {
      holdingAction = 'CORE_HOLD';
      holdingActionLabel = base.isEtf ? 'ETF halten' : 'Halten (Kern)';
      holdingActionReason = base.isEtf
        ? f?.terPct != null && f.terPct > 0.45
          ? `Solider ETF-Baustein, aber erhöhte TER (${f.terPct.toFixed(
              2
            )} %) — Altbestand steuerbedingt halten, neue Sparraten ggf. in günstigere Alternative (< 0,25 % TER) lenken.`
          : 'Solider, kosteneffizienter ETF-Kernbaustein — einfach weiterlaufen lassen.'
        : base.hasFundamentals
        ? `Solides Halte-Profil (${base.compositeScore}/100) ohne akuten Handlungsdruck.`
        : 'Technisch stabil — Fundamentaldaten laden für vollständiges Qualitäts- & Bewertungsurteil.';
    }

    // Override entryStrategy with portfolio-holder-specific tax-aware action advice!
    const holderStrategy = `${holdingActionReason}${
      taxOptimizationTip ? ` ${taxOptimizationTip}` : ''
    }`.trim();

    evaluations.push({
      ...base,
      entryStrategy: holderStrategy,
      executiveSummary: holdingActionReason,
      holding,
      isCrypto,
      portfolioWeightPct,
      securitiesWeightPct,
      taxImpact,
      holdingAction,
      holdingActionLabel,
      holdingActionReason,
      isOverweightConcentration,
      isOverheated,
      isOversold,
      isInDowntrend,
    });
  }

  // Default order: largest holdings first (matches user's mental model of their depot)
  evaluations.sort((a, b) => b.holding.marketValue - a.holding.marketValue);

  // ============================================================================
  // CIO PORTFOLIO RESEARCH EXECUTIVE SUMMARY
  // ============================================================================
  let weightedScoreNum = 0;
  let weightedScoreDen = 0;
  let upsideNum = 0;
  let upsideDen = 0;
  let impliedUpsideEurSum = 0;

  let peEarningsYieldSum = 0; // harmonic mean via E/P for financially accurate portfolio P/E!
  let peWeightSum = 0;
  let roicNum = 0;
  let roicDen = 0;
  let revNum = 0;
  let revDen = 0;

  for (const ev of evaluations) {
    const mv = ev.holding.marketValue;
    if (mv <= 0) continue;

    weightedScoreNum += ev.compositeScore * mv;
    weightedScoreDen += mv;

    const f = ev.fundamentals;
    if (f && !ev.isEtf && !ev.isCrypto) {
      if (f.targetUpsidePct != null && Number.isFinite(f.targetUpsidePct)) {
        upsideNum += f.targetUpsidePct * mv;
        upsideDen += mv;
        impliedUpsideEurSum += mv * (f.targetUpsidePct / 100);
      }
      if (f.peTtm != null && f.peTtm > 1 && f.peTtm < 150) {
        // Harmonic-mean portfolio P/E = sum(w) / sum(w / PE_i) — institutional standard!
        peEarningsYieldSum += mv / f.peTtm;
        peWeightSum += mv;
      }
      if (f.roicPct != null && Number.isFinite(f.roicPct)) {
        roicNum += f.roicPct * mv;
        roicDen += mv;
      }
      if (f.revenueGrowthYoYPct != null && Number.isFinite(f.revenueGrowthYoYPct)) {
        revNum += f.revenueGrowthYoYPct * mv;
        revDen += mv;
      }
    }
  }

  const weightedPortfolioScore =
    weightedScoreDen > 0 ? Math.round(weightedScoreNum / weightedScoreDen) : 50;
  const weightedAnalystUpsidePct = upsideDen > 0 ? upsideNum / upsideDen : null;
  const impliedUpsideEur = upsideDen > 0 ? impliedUpsideEurSum : null;
  const weightedStockPe =
    peEarningsYieldSum > 0 && peWeightSum > 0 ? peWeightSum / peEarningsYieldSum : null;
  const weightedStockRoicPct = roicDen > 0 ? roicNum / roicDen : null;
  const weightedStockRevGrowthPct = revDen > 0 ? revNum / revDen : null;

  const earningsSoon = evaluations
    .filter((e) => e.daysToEarnings != null && e.daysToEarnings >= 0 && e.daysToEarnings <= 14)
    .sort((a, b) => (a.daysToEarnings ?? 99) - (b.daysToEarnings ?? 99));
  const earningsSoonValueEur = earningsSoon.reduce((s, e) => s + e.holding.marketValue, 0);
  const earningsSoonWeightPct = (earningsSoonValueEur / totalPortfolioValue) * 100;

  const sellCandidates = evaluations.filter((e) => e.holdingAction === 'SELL_CANDIDATE');
  const trimCandidates = evaluations.filter((e) => e.holdingAction === 'TRIM_REBALANCE');
  const taxLockedHolds = evaluations.filter((e) => e.holdingAction === 'TAX_LOCKED_HOLD');
  const addCandidates = evaluations.filter((e) => e.holdingAction === 'ADD_CANDIDATE');

  const sellCandidatesTotalValueEur = sellCandidates.reduce(
    (s, e) => s + e.holding.marketValue,
    0
  );
  const harvestableTaxCreditFromSellsEur = sellCandidates.reduce(
    (s, e) => s + e.taxImpact.taxLossCreditEur,
    0
  );
  const overweightSingleStocks = evaluations.filter((e) => e.isOverweightConcentration);
  const overheatedCount = evaluations.filter((e) => e.isOverheated).length;
  const downtrendCount = evaluations.filter((e) => e.isInDowntrend).length;
  const expensiveEtfs = evaluations.filter(
    (e) => e.isEtf && e.fundamentals?.terPct != null && e.fundamentals.terPct > 0.45
  );

  // Compute Portfolio-Level Tax Optimization Summary (Verlusttöpfe + Tax-Neutral Pair-Trade!)
  const totalPotentialTaxShieldEur =
    (totalStockPotPoolEur + totalOtherPotPoolEur) * DE_ABGELTUNG_WITH_SOLI;

  const ytdStockRefund =
    taxCockpit.ytdRealizedStockNet > 50 && harvestableStockLossEur > 50
      ? Math.min(taxCockpit.ytdRealizedStockNet, harvestableStockLossEur) * DE_ABGELTUNG_WITH_SOLI
      : 0;
  const ytdOtherTaxableAboveFreibetrag = Math.max(
    0,
    taxCockpit.ytdDividendsTaxable +
      taxCockpit.ytdInterestGross +
      Math.max(0, taxCockpit.ytdRealizedOtherNet) -
      1000
  );
  const ytdOtherRefund =
    ytdOtherTaxableAboveFreibetrag > 50 && harvestableOtherLossTaxableEur > 50
      ? Math.min(ytdOtherTaxableAboveFreibetrag, harvestableOtherLossTaxableEur) *
        DE_ABGELTUNG_WITH_SOLI
      : 0;
  const immediateYtdRefundPotentialEur = ytdStockRefund + ytdOtherRefund;

  // Best tax-neutral pair trade: pair overweight/trim/tax-locked winner with SAME-BANK loss pot / remaining FSA!
  const pairWinnerCandidate =
    evaluations.find(
      (e) =>
        (e.holdingAction === 'TRIM_REBALANCE' || e.holdingAction === 'TAX_LOCKED_HOLD') &&
        e.taxImpact.taxFreeTrimValueEur >= 300
    ) ??
    evaluations.find(
      (e) => !e.isEtf && !e.isCrypto && e.taxImpact.taxFreeTrimValueEur >= 500
    ) ??
    evaluations.find((e) => e.taxImpact.taxFreeTrimValueEur >= 500) ??
    null;

  const pairBankCtx = pairWinnerCandidate?.taxImpact.bankTaxContext;
  const pairBankPool = pairBankCtx
    ? Array.from(bankPoolById.values()).find((b) => b.name === pairBankCtx.primaryBankName)
    : undefined;

  const suggestedPairTrade: PortfolioTaxOptimizationSummary['suggestedPairTrade'] =
    pairWinnerCandidate && pairWinnerCandidate.taxImpact.taxSavingsViaLossPotEur >= 40
      ? {
          winnerName: pairWinnerCandidate.security.name,
          winnerBankName: pairBankCtx?.primaryBankName,
          winnerWeightPct: pairWinnerCandidate.portfolioWeightPct,
          taxFreeTrimValueEur: pairWinnerCandidate.taxImpact.taxFreeTrimValueEur,
          taxSavedEur: pairWinnerCandidate.taxImpact.taxSavingsViaLossPotEur,
          potLabel:
            (pairBankCtx?.sameBankLossPotEur ?? 0) < 50 && (pairBankCtx?.bankRemainingFsaEur ?? 0) >= 30
              ? `Rest-FSA${pairBankCtx ? ` (${pairBankCtx.primaryBankName})` : ''}`
              : pairWinnerCandidate.taxImpact.taxClass === 'STOCK'
              ? `Aktien-Verlusttopf${pairBankCtx ? ` (${pairBankCtx.primaryBankName})` : ''}`
              : `Sonstiger Verlusttopf${pairBankCtx ? ` (${pairBankCtx.primaryBankName})` : ''}`,
          loserNames: pairBankPool
            ? pairWinnerCandidate.taxImpact.taxClass === 'STOCK'
              ? pairBankPool.topStockLossNames.length > 0
                ? pairBankPool.topStockLossNames
                : pairBankPool.topOtherLossNames
              : pairBankPool.topOtherLossNames
            : pairWinnerCandidate.taxImpact.taxClass === 'STOCK'
            ? topStockLossNames.length > 0
              ? topStockLossNames
              : topOtherLossNames
            : topOtherLossNames,
          requiresDec15Cert: false,
        }
      : null;

  const taxOptimization: PortfolioTaxOptimizationSummary = {
    existingStockLossPotEur,
    existingOtherLossPotEur,
    harvestableStockLossEur,
    harvestableOtherLossTaxableEur,
    totalPotentialTaxShieldEur,
    immediateYtdRefundPotentialEur,
    lossCandidateUuids: taxCockpit.lossCandidates.map((c) => c.securityUuid),
    topStockLossNames,
    topOtherLossNames,
    suggestedPairTrade,
    totalRemainingFsaEur,
    crossBankDec15AlertBanks,
  };

  // Build crisp, high-signal CIO Insights (what an institutional PM checks first)
  const cioInsights: PortfolioResearchSummary['cioInsights'] = [];

  // Cross-bank Dec-15 Verlustbescheinigung alert (§ 43a Abs. 3 S. 4 EStG)
  if (crossBankDec15AlertBanks.length > 0) {
    cioInsights.push({
      tone: 'warning',
      title: `Frist 15.12.: Verlustbescheinigung bei ${crossBankDec15AlertBanks.join(', ')}`,
      detail: `Realisierte Verluste liegen bei ${crossBankDec15AlertBanks.join(', ')}, während bei einer anderen Bank steuerpflichtige Erträge anfielen. Bankübergreifende Verrechnung gelingt nur per Antrag auf Verlustbescheinigung bis 15. Dezember (Anlage KAP).`,
    });
  }

  // ALWAYS surface concrete German Tax-Loss & Bank-FSA Optimization when real pots or unused FSA exist!
  if (totalPotentialTaxShieldEur >= 40 || totalRemainingFsaEur >= 100) {
    const parts: string[] = [];
    if (totalRemainingFsaEur >= 100) {
      parts.push(`Freier Bank-FSA: ~${Math.round(totalRemainingFsaEur).toLocaleString('de-DE')} €`);
    }
    if (totalStockPotPoolEur >= 50) {
      parts.push(
        `Aktien-Topf: ${Math.round(totalStockPotPoolEur).toLocaleString('de-DE')} €${
          topStockLossNames.length > 0 ? ` (${topStockLossNames.slice(0, 2).join(', ')})` : ''
        }`
      );
    }
    if (totalOtherPotPoolEur >= 50) {
      parts.push(
        `Sonst. Topf: ${Math.round(totalOtherPotPoolEur).toLocaleString('de-DE')} €${
          topOtherLossNames.length > 0 ? ` (${topOtherLossNames.slice(0, 2).join(', ')})` : ''
        }`
      );
    }
    const actionLine = suggestedPairTrade
      ? ` → Direkt${
          suggestedPairTrade.winnerBankName ? ` bei ${suggestedPairTrade.winnerBankName}` : ''
        }: Bis zu ${Math.round(suggestedPairTrade.taxFreeTrimValueEur).toLocaleString(
          'de-DE'
        )} € bei ${suggestedPairTrade.winnerName} komplett steuerfrei trimmbar (~${Math.round(
          suggestedPairTrade.taxSavedEur
        ).toLocaleString('de-DE')} € Steuer gespart).`
      : immediateYtdRefundPotentialEur >= 50
      ? ` → Sofortige Steuererstattung YTD von ~${Math.round(
          immediateYtdRefundPotentialEur
        ).toLocaleString('de-DE')} € vor dem 31.12. möglich.`
      : '';
    cioInsights.push({
      tone: 'positive',
      title:
        totalPotentialTaxShieldEur >= 40
          ? `Steueroptimierung: ~${Math.round(totalPotentialTaxShieldEur).toLocaleString(
              'de-DE'
            )} € Verlusttopf-Potenzial`
          : `Steuer-Tipp: ~${Math.round(totalRemainingFsaEur).toLocaleString(
              'de-DE'
            )} € Rest-FSA nutzbar`,
      detail: `${parts.join(' · ')}.${actionLine}`,
    });
  }

  if (sellCandidates.length > 0) {
    const names = sellCandidates
      .slice(0, 3)
      .map((e) => e.security.name)
      .join(', ');
    cioInsights.push({
      tone: 'danger',
      title: `${sellCandidates.length} Verkaufs-Kandidat${sellCandidates.length > 1 ? 'en' : ''} identifiziert`,
      detail: `${names}${sellCandidates.length > 3 ? ` (+${sellCandidates.length - 3})` : ''} zeigen schwache Bewertung/Qualität oder Abwärtstrend ohne übermäßige Steuerfalle${
        harvestableTaxCreditFromSellsEur >= 50
          ? ` — inklusive ~${Math.round(harvestableTaxCreditFromSellsEur).toLocaleString(
              'de-DE'
            )} € steuerlichem Verlusttopf-Vorteil!`
          : '.'
      }`,
    });
  }

  if (overweightSingleStocks.length > 0) {
    const top = overweightSingleStocks[0];
    cioInsights.push({
      tone: 'warning',
      title: `Einzelaktien-Klumpenrisiko: ${top.security.name} (${top.portfolioWeightPct.toFixed(1)} %)`,
      detail: `${overweightSingleStocks.length} Einzelaktie${
        overweightSingleStocks.length > 1 ? 'n' : ''
      } über 8 % Depotgewicht. Bei ${top.security.name} liegt die Steuer-Hürde bei +${top.taxImpact.reinvestmentHurdlePct.toFixed(
        1
      )} % — Reduktion idealerweise über frisches Kapital oder Verrechnung mit Verlusttopf-Verkäufen.`,
    });
  }

  if (earningsSoon.length > 0) {
    const list = earningsSoon
      .slice(0, 3)
      .map((e) => `${e.fundamentals?.symbol || e.security.name} (${e.daysToEarnings}T)`)
      .join(', ');
    cioInsights.push({
      tone: 'warning',
      title: `Earnings-Event-Risiko: ${earningsSoonWeightPct.toFixed(1)} % deines Depots`,
      detail: `In den nächsten 14 Tagen melden ${list}${
        earningsSoon.length > 3 ? ` (+${earningsSoon.length - 3})` : ''
      } Quartalszahlen — erhöhte Kursschwankung einkalkulieren.`,
    });
  }

  if (taxLockedHolds.length > 0) {
    cioInsights.push({
      tone: 'info',
      title: `${taxLockedHolds.length} Position${taxLockedHolds.length > 1 ? 'en' : ''} im Steuer-Lock-In`,
      detail: `${taxLockedHolds
        .slice(0, 3)
        .map((e) => e.security.name)
        .join(', ')} sind technisch/fundamental angeschlagen, aber ein Verkauf würde eine hohe Steuerlast auslösen (Reinvestitions-Hürde > 8,5 %) — Halten schlägt meist steuerschädliches Umschichten.`,
    });
  }

  if (addCandidates.length > 0) {
    cioInsights.push({
      tone: 'positive',
      title: `${addCandidates.length} starke Nachkauf-Kandidaten im Bestand`,
      detail: `${addCandidates
        .slice(0, 3)
        .map((e) => `${e.security.name} (${e.compositeScore}/100)`)
        .join(', ')} verbinden Top-Qualität mit freier Risk-Parity-Kapazität für neue Sparraten.`,
    });
  }

  if (expensiveEtfs.length > 0) {
    cioInsights.push({
      tone: 'info',
      title: `${expensiveEtfs.length} ETF${expensiveEtfs.length > 1 ? 's' : ''} mit hoher TER (> 0,45 %)`,
      detail: `${expensiveEtfs
        .slice(0, 2)
        .map((e) => `${e.security.name} (${e.fundamentals?.terPct?.toFixed(2)} %)`)
        .join(', ')} — Altbestand wegen Steuer behalten, neue Sparpläne auf günstigere Alternativen prüfen.`,
    });
  }

  return {
    evaluations,
    summary: {
      totalHoldingsCount: evaluations.length,
      fundamentalsCoveredCount: evaluations.filter((e) => e.hasFundamentals).length,
      weightedPortfolioScore,
      weightedAnalystUpsidePct,
      impliedUpsideEur,
      upsideCoveredValueEur: upsideDen,
      weightedStockPe,
      weightedStockRoicPct,
      weightedStockRevGrowthPct,
      earningsSoon,
      earningsSoonValueEur,
      earningsSoonWeightPct,
      sellCandidates,
      trimCandidates,
      taxLockedHolds,
      addCandidates,
      sellCandidatesTotalValueEur,
      harvestableTaxCreditFromSellsEur,
      taxOptimization,
      overweightSingleStocks,
      overheatedCount,
      downtrendCount,
      expensiveEtfs,
      cioInsights: cioInsights.slice(0, 5),
    },
  };
}
