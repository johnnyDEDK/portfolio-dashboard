import type { LiveEtfData } from './etfDataMapper';
import type { SecurityFundamentals } from './fundamentalsMapper';
import { classifySecurityLookThrough } from './lookthrough';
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
  /** Crypto § 23 EStG fields (only populated for crypto holdings) */
  cryptoTaxFreeSharePct?: number;
  cryptoNextUnlockDate?: string | null;
  cryptoDaysToNextUnlock?: number | null;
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
  liveEtfCache?: Record<string, LiveEtfData>
): {
  evaluations: HoldingResearchEvaluation[];
  summary: PortfolioResearchSummary;
} {
  const holdings = snapshot.holdings;
  const holdingByUuid = new Map(holdings.map((h) => [h.security.uuid, h]));
  const perfAll = snapshot.getPerformance('ALL');
  const totalPortfolioValue = Math.max(1, perfAll.totalValue);
  const totalSecuritiesValue = Math.max(1, perfAll.securitiesValue);

  // Pull exact FIFO § 23 EStG crypto tax-free lot status from ProAudit
  const proAudit = snapshot.getProAudit();
  const cryptoTaxByUuid = new Map(
    proAudit.tax.cryptoHoldings.map((c) => [c.securityUuid, c])
  );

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

    // 1. Exact German Tax Impact on Sale
    const taxClassInfo = classifyHoldingTax(holding, base.isEtf, isCrypto, liveEtfCache);
    const effectiveRate = isCrypto
      ? 0.42 // conservative top marginal income tax rate if sold inside 1-year lock-up (§ 23 EStG)
      : DE_ABGELTUNG_WITH_SOLI * (1 - taxClassInfo.teilfreistellungPct / 100);

    let estimatedTaxOnFullSaleEur = 0;
    let taxLossCreditEur = 0;
    let cryptoTaxFreeSharePct: number | undefined;
    let cryptoNextUnlockDate: string | null | undefined;
    let cryptoDaysToNextUnlock: number | null | undefined;

    if (isCrypto) {
      const cTax = cryptoTaxByUuid.get(holding.security.uuid);
      if (cTax) {
        cryptoTaxFreeSharePct =
          cTax.totalValue > 0 ? (cTax.taxFreeValue / cTax.totalValue) * 100 : 100;
        cryptoNextUnlockDate = cTax.nextUnlockDate;
        const lockedLots = cTax.lots.filter((l) => !l.isTaxFree);
        cryptoDaysToNextUnlock =
          lockedLots.length > 0 ? Math.min(...lockedLots.map((l) => l.daysUntilTaxFree)) : null;
        // Only unrealized gain on STILL-LOCKED lots (< 1 year) triggers income tax!
        const lockedGain = lockedLots.reduce((s, l) => s + l.unrealizedGain, 0);
        if (lockedGain > 0) {
          estimatedTaxOnFullSaleEur = lockedGain * effectiveRate;
        }
      } else if (holding.unrealizedGain > 0) {
        estimatedTaxOnFullSaleEur = holding.unrealizedGain * effectiveRate;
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

    // 3. Tax-Aware Portfolio Manager Holding Verdict
    let holdingAction: HoldingAction = 'CORE_HOLD';
    let holdingActionLabel = 'Halten (Kern)';
    let holdingActionReason = '';

    const hasHeavyTaxLock = taxDragPctOfValue >= 7.5 || reinvestmentHurdlePct >= 8.5;
    const cryptoNearUnlock =
      isCrypto && cryptoDaysToNextUnlock != null && cryptoDaysToNextUnlock <= 90;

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
        )} € Steuer (Reinvestitions-Hürde +${reinvestmentHurdlePct.toFixed(
          1
        )} %) — eher laufen lassen oder über Neugeld verwässern.`;
      } else {
        holdingAction = 'SELL_CANDIDATE';
        holdingActionLabel = 'Verkauf prüfen';
        holdingActionReason =
          taxLossCreditEur >= 30
            ? `Schwaches Chance-Risiko-Profil (${base.compositeScore}/100) im Buchverlust — Verkauf aktiviert ~${Math.round(
                taxLossCreditEur
              )} € Steuervorteil für bessere Alternativen.`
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
            hasHeavyTaxLock
              ? ` Wegen hoher Steuerlast (Hürde +${reinvestmentHurdlePct.toFixed(
                  1
                )} %) vorrangig über neue Sparraten verwässern oder gezielt gegen Verlusttopf-Positionen teilverkaufen.`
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
      base.compositeScore >= 68 &&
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
    const holderStrategy = `${holdingActionReason} ${
      taxImpact.estimatedTaxOnFullSaleEur > 50
        ? `Steuer-Check bei Vollverkauf: ~${Math.round(
            taxImpact.estimatedTaxOnFullSaleEur
          ).toLocaleString('de-DE')} € (${taxImpact.taxClassLabel}, Reinvestitions-Hürde +${taxImpact.reinvestmentHurdlePct.toFixed(
            1
          )} %).`
        : taxImpact.taxLossCreditEur > 30
        ? `Steuer-Check: Buchverlust bietet ~${Math.round(
            taxImpact.taxLossCreditEur
          ).toLocaleString('de-DE')} € steuerliches Verrechnungspotenzial (${taxImpact.taxClassLabel}).`
        : isCrypto && (taxImpact.cryptoTaxFreeSharePct ?? 0) >= 99
        ? 'Steuer-Check: 100 % steuerfrei veräußerbar (> 1 Jahr Haltedauer nach § 23 EStG).'
        : ''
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

  // Build crisp, high-signal CIO Insights (what an institutional PM checks first)
  const cioInsights: PortfolioResearchSummary['cioInsights'] = [];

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
      overweightSingleStocks,
      overheatedCount,
      downtrendCount,
      expensiveEtfs,
      cioInsights: cioInsights.slice(0, 5),
    },
  };
}
