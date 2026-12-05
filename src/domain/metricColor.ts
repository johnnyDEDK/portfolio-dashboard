import {
  computeFinancialPbToJustifiedRatio,
  isMetricApplicable,
  type StockArchetypeId,
} from './stockArchetype';

/**
 * Continuous Red → Yellow → Green color gradient engine for financial metrics.
 *
 * Maps a normalized quality score in [0, 1] (0 = bad/red, 0.5 = medium/yellow, 1 = good/green)
 * to dark-mode-calibrated HSL colors with high legibility on slate-900 / slate-950 surfaces.
 *
 * When a `StockArchetypeId` is provided:
 * - Structurally non-applicable metrics (`N/A`) return `null` (rendered neutrally, never red/green).
 * - Thresholds adapt to the business model (e.g., Justified P/B vs. ROE for Financials,
 *   cycle-peak dampener on ultra-low P/E for Cyclicals, structural leverage tolerance for Utilities/REITs).
 */

export function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0.5;
  return Math.max(0, Math.min(1, v));
}

/**
 * Piecewise linear mapping where higher values are better:
 *   v <= bad  -> 0.0 (red)
 *   v == mid  -> 0.5 (yellow)
 *   v >= good -> 1.0 (green)
 */
export function higherIsBetter(
  val: number | null | undefined,
  bad: number,
  mid: number,
  good: number
): number | null {
  if (val == null || !Number.isFinite(val)) return null;
  if (val <= bad) return 0;
  if (val >= good) return 1;
  if (val <= mid) {
    return 0.5 * ((val - bad) / (mid - bad));
  }
  return 0.5 + 0.5 * ((val - mid) / (good - mid));
}

/**
 * Piecewise linear mapping where lower values are better:
 *   v <= good -> 1.0 (green)
 *   v == mid  -> 0.5 (yellow)
 *   v >= bad  -> 0.0 (red)
 */
export function lowerIsBetter(
  val: number | null | undefined,
  good: number,
  mid: number,
  bad: number
): number | null {
  if (val == null || !Number.isFinite(val)) return null;
  if (val <= good) return 1;
  if (val >= bad) return 0;
  if (val <= mid) {
    return 1 - 0.5 * ((val - good) / (mid - good));
  }
  return 0.5 - 0.5 * ((val - mid) / (bad - mid));
}

/**
 * Sweet-spot mapping: 1.0 inside [optLow, optHigh], ramping smoothly to 0 at lowBad and highBad.
 */
export function sweetSpot(
  val: number | null | undefined,
  lowBad: number,
  optLow: number,
  optHigh: number,
  highBad: number
): number | null {
  if (val == null || !Number.isFinite(val)) return null;
  if (val >= optLow && val <= optHigh) return 1;
  if (val < optLow) {
    if (val <= lowBad) return 0;
    return (val - lowBad) / (optLow - lowBad);
  }
  if (val >= highBad) return 0;
  return 1 - (val - optHigh) / (highBad - optHigh);
}

/**
 * Converts a [0, 1] quality score into a crisp dark-mode HSL text color:
 *   0.00 -> hsl(356, 88%, 68%)  (rose red)
 *   0.25 -> hsl(22,  92%, 65%)  (warm orange)
 *   0.50 -> hsl(46,  94%, 63%)  (golden amber/yellow)
 *   0.75 -> hsl(98,  72%, 60%)  (lime green)
 *   1.00 -> hsl(154, 72%, 56%)  (emerald green)
 */
export function scoreToGradientColor(score: number | null | undefined): string | undefined {
  if (score == null || !Number.isFinite(score)) return undefined;
  const s = clamp01(score);

  // Two-segment interpolation: [0..0.5] Red -> Yellow, [0.5..1] Yellow -> Emerald Green
  let hue: number;
  let sat: number;
  let light: number;

  if (s <= 0.5) {
    const t = s / 0.5;
    hue = 0 + t * 46; // 0° (red) -> 46° (amber-yellow)
    sat = 88 + t * 6; // 88% -> 94%
    light = 68 - t * 5; // 68% -> 63%
  } else {
    const t = (s - 0.5) / 0.5;
    hue = 46 + t * 108; // 46° (amber-yellow) -> 154° (emerald)
    sat = 94 - t * 22; // 94% -> 72%
    light = 63 - t * 7; // 63% -> 56%
  }

  return `hsl(${Math.round(hue)}, ${Math.round(sat)}%, ${Math.round(light)}%)`;
}

/**
 * Convenience: returns a soft translucent background matching the same gradient score.
 */
export function scoreToGradientBg(score: number | null | undefined, alpha = 0.14): string | undefined {
  if (score == null || !Number.isFinite(score)) return undefined;
  const s = clamp01(score);
  const hue = s <= 0.5 ? (s / 0.5) * 46 : 46 + ((s - 0.5) / 0.5) * 108;
  const sat = s <= 0.5 ? 90 : 78;
  const light = 54;
  return `hsla(${Math.round(hue)}, ${sat}%, ${light}%, ${alpha})`;
}

// ============================================================================
// Financial Metric Scoring Curves (0 = bad/red, 0.5 = medium/yellow, 1 = good/green)
// ============================================================================

export function scorePe(
  pe: number | null | undefined,
  isEtf = false,
  archetype?: StockArchetypeId
): number | null {
  if (pe == null || !Number.isFinite(pe)) return null;
  if (archetype && !isMetricApplicable(archetype, 'peTtm')) return null;
  if (archetype === 'HIGH_GROWTH_TECH') {
    // Pre-profit / heavily reinvesting growth tech shouldn't scream red on TTM P/E
    if (pe <= 0) return null;
    return lowerIsBetter(pe, 28, 55, 110);
  }
  if (pe <= 0) return 0.05; // Loss-making
  if (isEtf || archetype === 'ETF') return lowerIsBetter(pe, 14, 22, 36);
  if (archetype === 'FINANCIAL') return lowerIsBetter(pe, 9, 14, 22);
  if (archetype === 'CYCLICAL') {
    // Classic cyclical P/E trap: ultra-low TTM P/E (< 7x) often marks peak-cycle earnings!
    if (pe < 7) return 0.5;
    return lowerIsBetter(pe, 9, 16, 30);
  }
  if (archetype === 'REIT_UTILITY' || archetype === 'DEFENSIVE_INCOME') {
    return lowerIsBetter(pe, 13, 20, 32);
  }
  return lowerIsBetter(pe, 15, 28, 60);
}

export function scorePeg(
  peg: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (peg == null || !Number.isFinite(peg)) return null;
  if (archetype && !isMetricApplicable(archetype, 'pegRatio')) return null;
  if (peg <= 0) return 0.05;
  return lowerIsBetter(peg, 0.9, 1.7, 3.2);
}

export function scoreEvEbitda(
  v: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  if (archetype && !isMetricApplicable(archetype, 'evToEbitda')) return null;
  if (v <= 0) return 0.05;
  if (archetype === 'CYCLICAL') return lowerIsBetter(v, 5.5, 10, 18);
  if (archetype === 'REIT_UTILITY') return lowerIsBetter(v, 9, 14, 22);
  return lowerIsBetter(v, 10, 18, 35);
}

export function scorePs(
  v: number | null | undefined,
  archetype?: StockArchetypeId,
  revGrowthPct?: number | null
): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  if (archetype && !isMetricApplicable(archetype, 'psRatio')) return null;
  if (v <= 0) return 0.05;
  if (archetype === 'HIGH_GROWTH_TECH' && revGrowthPct != null && Number.isFinite(revGrowthPct)) {
    const g = Math.max(5, revGrowthPct);
    const psToGrowth = v / g;
    return lowerIsBetter(psToGrowth, 0.22, 0.42, 0.85);
  }
  return lowerIsBetter(v, 2, 7, 18);
}

export function scorePb(
  v: number | null | undefined,
  archetype?: StockArchetypeId,
  roePct?: number | null
): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  if (archetype && !isMetricApplicable(archetype, 'pbRatio')) return null;
  if (v <= 0) return 0.1; // Negative book value
  if (archetype === 'FINANCIAL') {
    const justified = computeFinancialPbToJustifiedRatio(v, roePct);
    if (justified) {
      return lowerIsBetter(justified.pbToJustified, 0.78, 1.05, 1.5);
    }
    return lowerIsBetter(v, 1.0, 1.8, 3.0);
  }
  if (archetype === 'CYCLICAL' || archetype === 'REIT_UTILITY') {
    return lowerIsBetter(v, 1.0, 2.0, 4.0);
  }
  return lowerIsBetter(v, 2, 6, 16);
}

export function scoreFcfYield(
  v: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (archetype && !isMetricApplicable(archetype, 'fcfYieldPct')) return null;
  if (archetype === 'HIGH_GROWTH_TECH') return higherIsBetter(v, -2, 1.5, 4.5);
  return higherIsBetter(v, 0, 2.5, 6);
}

export function scoreRoic(
  v: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (archetype && !isMetricApplicable(archetype, 'roicPct')) return null;
  if (archetype === 'REIT_UTILITY') return higherIsBetter(v, 2, 6, 11);
  if (archetype === 'CYCLICAL') return higherIsBetter(v, 2, 9, 17);
  return higherIsBetter(v, 2, 11, 22);
}

export function scoreRoe(
  v: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (archetype && !isMetricApplicable(archetype, 'roePct')) return null;
  if (archetype === 'FINANCIAL') return higherIsBetter(v, 6, 12, 18);
  return higherIsBetter(v, 2, 12, 25);
}

export function scoreGrossMargin(
  v: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (archetype && !isMetricApplicable(archetype, 'grossMarginPct')) return null;
  if (archetype === 'HIGH_GROWTH_TECH') return higherIsBetter(v, 45, 65, 80);
  if (archetype === 'CYCLICAL') return higherIsBetter(v, 12, 26, 45);
  return higherIsBetter(v, 20, 45, 70);
}

export function scoreOperatingMargin(
  v: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (archetype && !isMetricApplicable(archetype, 'operatingMarginPct')) return null;
  if (archetype === 'HIGH_GROWTH_TECH') return higherIsBetter(v, -15, 5, 22);
  if (archetype === 'CYCLICAL') return higherIsBetter(v, 0, 9, 20);
  return higherIsBetter(v, 0, 15, 30);
}

export function scoreFcfMargin(
  v: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (archetype && !isMetricApplicable(archetype, 'fcfMarginPct')) return null;
  if (archetype === 'HIGH_GROWTH_TECH') return higherIsBetter(v, -5, 10, 25);
  return higherIsBetter(v, 0, 12, 25);
}

export function scoreRuleOf40(
  v: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (archetype && !isMetricApplicable(archetype, 'ruleOf40')) return null;
  return higherIsBetter(v, 15, 38, 60);
}

export function scoreRevenueGrowth(
  v: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (archetype && !isMetricApplicable(archetype, 'revenueGrowthYoYPct')) return null;
  if (archetype === 'HIGH_GROWTH_TECH') return higherIsBetter(v, 5, 18, 35);
  if (archetype === 'FINANCIAL' || archetype === 'REIT_UTILITY' || archetype === 'DEFENSIVE_INCOME') {
    return higherIsBetter(v, -2, 4, 11);
  }
  return higherIsBetter(v, -5, 8, 22);
}

export function scoreEpsGrowth(
  v: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (archetype && !isMetricApplicable(archetype, 'epsGrowthYoYPct')) return null;
  if (archetype === 'CYCLICAL') {
    if (v != null && Number.isFinite(v) && v > 65) return 0.55; // Peak-cycle surge caution
    return higherIsBetter(v, -15, 6, 25);
  }
  if (archetype === 'FINANCIAL' || archetype === 'REIT_UTILITY' || archetype === 'DEFENSIVE_INCOME') {
    return higherIsBetter(v, -5, 6, 15);
  }
  return higherIsBetter(v, -10, 10, 25);
}

export function scoreDebtToEquity(
  v: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  if (archetype && !isMetricApplicable(archetype, 'debtToEquity')) return null;
  if (v < 0) return 0.05; // Negative shareholder equity
  if (archetype === 'REIT_UTILITY') return lowerIsBetter(v, 0.8, 1.7, 3.0);
  if (archetype === 'CYCLICAL') return lowerIsBetter(v, 0.3, 0.8, 1.8);
  return lowerIsBetter(v, 0.3, 1.0, 2.5);
}

export function scoreCurrentRatio(
  v: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (archetype && !isMetricApplicable(archetype, 'currentRatio')) return null;
  return higherIsBetter(v, 0.8, 1.4, 2.2);
}

export function scoreTer(v: number | null | undefined): number | null {
  return lowerIsBetter(v, 0.12, 0.30, 0.65);
}

export function scoreDividendYield(
  v: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (v == null || !Number.isFinite(v) || v <= 0) return null; // 0% is normal for growth stocks (keep neutral)
  if (archetype && !isMetricApplicable(archetype, 'dividendYieldPct')) return null;
  if (archetype === 'REIT_UTILITY') {
    if (v > 9.5) return lowerIsBetter(v, 7.5, 10, 15);
    return higherIsBetter(v, 1.5, 3.5, 6.0);
  }
  if (v > 8) return lowerIsBetter(v, 6, 9, 14); // Very high yield -> dividend-cut warning
  return higherIsBetter(v, 0.2, 1.5, 4.0);
}

export function scoreSmaDist(v: number | null | undefined, window: 20 | 50 | 200): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  if (window === 20) {
    if (v > 12) return lowerIsBetter(v, 10, 16, 26); // Short-term overheated
    return higherIsBetter(v, -10, 0, 6);
  }
  if (window === 50) {
    if (v > 20) return lowerIsBetter(v, 16, 26, 40);
    return higherIsBetter(v, -14, 0, 10);
  }
  // SMA 200: above = bull trend, way overextended > 40% gently cools toward amber
  if (v > 40) return lowerIsBetter(v, 35, 55, 85);
  return higherIsBetter(v, -18, 0, 14);
}

export function scoreRsi14(v: number | null | undefined): number | null {
  return sweetSpot(v, 18, 34, 52, 76);
}

export function scoreBollingerPctB(v: number | null | undefined): number | null {
  // v is in 0..1 (displayed as 0%..100%); attractive entry zone 0.15..0.55
  if (v == null || !Number.isFinite(v)) return null;
  return sweetSpot(v * 100, -15, 15, 55, 105);
}

export function scoreMacdHist(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  return v >= 0 ? 0.88 : 0.12;
}

export function scoreMomentum(v: number | null | undefined, horizon: '1M' | '3M' | '12M'): number | null {
  if (horizon === '1M') return higherIsBetter(v, -12, 0, 10);
  if (horizon === '3M') return higherIsBetter(v, -18, 2, 18);
  return higherIsBetter(v, -20, 8, 35);
}

export function scoreRelStrength(v: number | null | undefined): number | null {
  return higherIsBetter(v, -20, 0, 20);
}

export function scoreDrawdown(v: number | null | undefined): number | null {
  // v <= 0 (e.g. -15.8%)
  return higherIsBetter(v, -45, -18, -3);
}

export function scoreVolatility1Y(v: number | null | undefined): number | null {
  return lowerIsBetter(v, 16, 30, 52);
}

export function scoreSharpe1Y(v: number | null | undefined): number | null {
  return higherIsBetter(v, -0.3, 0.5, 1.5);
}

export function scoreBeta(v: number | null | undefined): number | null {
  return lowerIsBetter(v, 0.8, 1.3, 2.0);
}

export function scoreTargetUpside(v: number | null | undefined): number | null {
  return higherIsBetter(v, -10, 8, 28);
}

export function scoreDaysToEarnings(days: number | null | undefined): number | null {
  if (days == null || !Number.isFinite(days) || days < 0) return null;
  return higherIsBetter(days, 3, 14, 30);
}

export function scoreCorrelation(v: number | null | undefined): number | null {
  // Lower correlation to existing depot = better diversifier
  return lowerIsBetter(v, 0.25, 0.55, 0.85);
}

export function scoreComposite(score0to100: number | null | undefined): number | null {
  if (score0to100 == null || !Number.isFinite(score0to100)) return null;
  return higherIsBetter(score0to100, 30, 58, 82);
}

/**
 * Reverse-DCF implied 5Y growth: lower implied growth = higher margin of safety (green).
 * When historical 5Y revenue CAGR is known, compares implied expectations directly vs. achieved growth.
 */
export function scoreReverseDcf(
  impliedGrowth5YPct: number | null | undefined,
  historicalCagr5YPct?: number | null
): number | null {
  if (impliedGrowth5YPct == null || !Number.isFinite(impliedGrowth5YPct)) return null;
  if (historicalCagr5YPct != null && Number.isFinite(historicalCagr5YPct)) {
    const gap = impliedGrowth5YPct - historicalCagr5YPct;
    return lowerIsBetter(gap, -4, 3, 12);
  }
  return lowerIsBetter(impliedGrowth5YPct, 4, 11, 22);
}

/** Piotroski F-Score (0–9): >= 7 strong balance-sheet & cashflow momentum, <= 2 warning */
export function scorePiotroski(fScore: number | null | undefined): number | null {
  if (fScore == null || !Number.isFinite(fScore)) return null;
  return higherIsBetter(fScore, 2, 5, 8);
}

/** Forward EV/Sales: lower is cheaper; higher tolerance for High-Growth Tech */
export function scoreEvToSales(
  evToSales: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (evToSales == null || !Number.isFinite(evToSales) || evToSales <= 0) return null;
  if (archetype === 'FINANCIAL' || archetype === 'ETF' || archetype === 'CRYPTO') return null;
  if (archetype === 'HIGH_GROWTH_TECH') return lowerIsBetter(evToSales, 4, 9, 18);
  return lowerIsBetter(evToSales, 2, 5, 11);
}

/** R&D % of revenue: innovation intensity indicator (neutral for Financials/REITs/Utilities) */
export function scoreRndToRevenue(
  rndPct: number | null | undefined,
  archetype?: StockArchetypeId
): number | null {
  if (rndPct == null || !Number.isFinite(rndPct)) return null;
  if (archetype === 'FINANCIAL' || archetype === 'REIT_UTILITY' || archetype === 'ETF' || archetype === 'CRYPTO') {
    return null;
  }
  return higherIsBetter(rndPct, 2, 10, 22);
}

/** US-Bank Cost-Income Efficiency Ratio (%): lower is better (< 55% elite, > 72% weak) */
export function scoreBankEfficiencyRatio(effPct: number | null | undefined): number | null {
  if (effPct == null || !Number.isFinite(effPct)) return null;
  return lowerIsBetter(effPct, 52, 62, 74);
}

/** US-Bank ROTCE (Return on Tangible Common Equity %): higher is better (> 16% elite, < 8% weak) */
export function scoreBankRotce(rotcePct: number | null | undefined): number | null {
  if (rotcePct == null || !Number.isFinite(rotcePct)) return null;
  return higherIsBetter(rotcePct, 6, 12, 18);
}

/** US-Bank Loan Loss Provision (% of net revenues): lower is cleaner credit quality */
export function scoreBankLoanLossProvision(provPct: number | null | undefined): number | null {
  if (provPct == null || !Number.isFinite(provPct)) return null;
  return lowerIsBetter(provPct, 6, 13, 24);
}

/** US-Bank CET1 Capital Ratio (FDIC %): >= 13% fortress (green), < 9.5% warning (red) */
export function scoreBankCet1(cet1Pct: number | null | undefined): number | null {
  if (cet1Pct == null || !Number.isFinite(cet1Pct)) return null;
  return higherIsBetter(cet1Pct, 9, 11.5, 14);
}

/** US-Bank Net Interest Margin (FDIC NIM %): higher spread = stronger core banking profitability */
export function scoreBankNim(nimPct: number | null | undefined): number | null {
  if (nimPct == null || !Number.isFinite(nimPct)) return null;
  return higherIsBetter(nimPct, 1.2, 2.3, 3.5);
}

/** US-Bank Non-Performing Loans (FDIC NPL %): lower is cleaner credit book (< 0.8% green, > 2.5% red) */
export function scoreBankNpl(nplPct: number | null | undefined): number | null {
  if (nplPct == null || !Number.isFinite(nplPct)) return null;
  return lowerIsBetter(nplPct, 0.7, 1.5, 2.8);
}
