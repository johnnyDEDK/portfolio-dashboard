/**
 * Continuous Red → Yellow → Green color gradient engine for financial metrics.
 *
 * Maps a normalized quality score in [0, 1] (0 = bad/red, 0.5 = medium/yellow, 1 = good/green)
 * to dark-mode-calibrated HSL colors with high legibility on slate-900 / slate-950 surfaces.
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

export function scorePe(pe: number | null | undefined, isEtf = false): number | null {
  if (pe == null || !Number.isFinite(pe)) return null;
  if (pe <= 0) return 0.05; // Loss-making
  return isEtf ? lowerIsBetter(pe, 14, 22, 36) : lowerIsBetter(pe, 15, 28, 60);
}

export function scorePeg(peg: number | null | undefined): number | null {
  if (peg == null || !Number.isFinite(peg)) return null;
  if (peg <= 0) return 0.05;
  return lowerIsBetter(peg, 0.9, 1.7, 3.2);
}

export function scoreEvEbitda(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  if (v <= 0) return 0.05;
  return lowerIsBetter(v, 10, 18, 35);
}

export function scorePs(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  if (v <= 0) return 0.05;
  return lowerIsBetter(v, 2, 7, 18);
}

export function scorePb(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  if (v <= 0) return 0.1; // Negative book value
  return lowerIsBetter(v, 2, 6, 16);
}

export function scoreFcfYield(v: number | null | undefined): number | null {
  return higherIsBetter(v, 0, 2.5, 6);
}

export function scoreRoic(v: number | null | undefined): number | null {
  return higherIsBetter(v, 2, 11, 22);
}

export function scoreRoe(v: number | null | undefined): number | null {
  return higherIsBetter(v, 2, 12, 25);
}

export function scoreGrossMargin(v: number | null | undefined): number | null {
  return higherIsBetter(v, 20, 45, 70);
}

export function scoreOperatingMargin(v: number | null | undefined): number | null {
  return higherIsBetter(v, 0, 15, 30);
}

export function scoreFcfMargin(v: number | null | undefined): number | null {
  return higherIsBetter(v, 0, 12, 25);
}

export function scoreRuleOf40(v: number | null | undefined): number | null {
  return higherIsBetter(v, 15, 38, 60);
}

export function scoreRevenueGrowth(v: number | null | undefined): number | null {
  return higherIsBetter(v, -5, 8, 22);
}

export function scoreEpsGrowth(v: number | null | undefined): number | null {
  return higherIsBetter(v, -10, 10, 25);
}

export function scoreDebtToEquity(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  if (v < 0) return 0.05; // Negative shareholder equity
  return lowerIsBetter(v, 0.3, 1.0, 2.5);
}

export function scoreCurrentRatio(v: number | null | undefined): number | null {
  return higherIsBetter(v, 0.8, 1.4, 2.2);
}

export function scoreTer(v: number | null | undefined): number | null {
  return lowerIsBetter(v, 0.12, 0.30, 0.65);
}

export function scoreDividendYield(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v) || v <= 0) return null; // 0% is normal for growth stocks (keep neutral)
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
