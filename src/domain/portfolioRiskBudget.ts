import type { LookThroughReport } from './lookthrough';
import type { PortfolioSnapshot, SecurityHolding } from './types';

export interface MctrHoldingItem {
  uuid: string;
  name: string;
  capitalWeightPct: number;
  /** Exact Euler percentage share of total portfolio volatility (all holdings sum to 100.0%) */
  riskSharePct: number;
  /** riskSharePct / capitalWeightPct (> 1.3x = risk amplifier, < 0.7x = risk dampener) */
  riskToWeightRatio: number;
  standaloneVolPct: number;
}

export interface PortfolioRiskBudget {
  portfolioAnnVolPct: number;
  totalRiskShareSumPct: number; // Always ~100.0% (Euler invariant)
  top5RiskConcentrationPct: number;
  items: MctrHoldingItem[];
}

export interface StressTestScenario {
  id: string;
  label: string;
  assumption: string;
  estimatedImpactPct: number;
  estimatedImpactEur: number;
  mainDriver: string;
}

/**
 * Extracts weekly Friday/week-end log returns over the last ~104 weeks
 * to eliminate US/EU timezone close mismatches in the covariance matrix.
 */
function buildWeeklyReturnsMap(holding: SecurityHolding): Map<number, number> {
  const prices = holding.security.prices.filter((p) => p.close > 0);
  if (prices.length < 15) return new Map();

  // Group by week index (floor(epochDay / 7)), keeping last close in each week
  const weekClose = new Map<number, number>();
  const lastEp = prices[prices.length - 1].epochDay;
  const startEp = lastEp - 740; // ~2 years
  for (const p of prices) {
    if (p.epochDay < startEp) continue;
    weekClose.set(Math.floor(p.epochDay / 7), p.close);
  }

  const weeks = Array.from(weekClose.keys()).sort((a, b) => a - b);
  const rets = new Map<number, number>();
  for (let i = 1; i < weeks.length; i++) {
    if (weeks[i] - weeks[i - 1] > 3) continue; // skip long data holes
    const p0 = weekClose.get(weeks[i - 1])!;
    const p1 = weekClose.get(weeks[i])!;
    const r = Math.log(p1 / p0);
    if (Number.isFinite(r) && Math.abs(r) < 0.75) {
      rets.set(weeks[i], r);
    }
  }
  return rets;
}

/**
 * Computes exact Marginal Contribution to Risk (MCTR) via Euler decomposition:
 *   CR_i = w_i * (Σ w)_i / σ_p
 *   ∑ CR_i = σ_p  =>  ∑ riskSharePct_i = 100.0%
 */
export function computeMctrRiskBudget(holdings: SecurityHolding[]): PortfolioRiskBudget {
  const active = holdings.filter((h) => h.marketValue > 0);
  if (active.length === 0) {
    return {
      portfolioAnnVolPct: 0,
      totalRiskShareSumPct: 0,
      top5RiskConcentrationPct: 0,
      items: [],
    };
  }

  const totalVal = active.reduce((s, h) => s + h.marketValue, 0);
  const weights = active.map((h) => h.marketValue / totalVal);
  const n = active.length;

  const retMaps = active.map((h) => buildWeeklyReturnsMap(h));
  const means = retMaps.map((m) => {
    if (m.size === 0) return 0;
    let s = 0;
    for (const v of m.values()) s += v;
    return s / m.size;
  });

  // Standalone weekly variance (fallback 0.000625 => ~18% ann vol if sparse history)
  const DEFAULT_WEEKLY_VAR = (0.18 ** 2) / 52;
  const vars = retMaps.map((m, i) => {
    if (m.size < 8) return DEFAULT_WEEKLY_VAR;
    const mu = means[i];
    let s = 0;
    for (const v of m.values()) s += (v - mu) ** 2;
    return Math.max(1e-8, s / (m.size - 1));
  });

  // Pairwise covariance matrix Σ (N × N)
  const cov: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    cov[i][i] = vars[i];
    for (let j = i + 1; j < n; j++) {
      const mi = retMaps[i];
      const mj = retMaps[j];
      let sumProd = 0;
      let overlap = 0;
      const mui = means[i];
      const muj = means[j];
      for (const [wk, ri] of mi.entries()) {
        const rj = mj.get(wk);
        if (rj !== undefined) {
          sumProd += (ri - mui) * (rj - muj);
          overlap++;
        }
      }
      // Shrink slightly toward moderate correlation if overlap is tiny
      const c =
        overlap >= 12
          ? sumProd / (overlap - 1)
          : 0.45 * Math.sqrt(vars[i] * vars[j]);
      cov[i][j] = c;
      cov[j][i] = c;
    }
  }

  // Compute Σ w and total portfolio weekly variance w^T Σ w
  const sigmaW = new Array<number>(n).fill(0);
  let portVarWeekly = 0;
  for (let i = 0; i < n; i++) {
    let rowSum = 0;
    for (let j = 0; j < n; j++) rowSum += cov[i][j] * weights[j];
    sigmaW[i] = rowSum;
    portVarWeekly += weights[i] * rowSum;
  }

  portVarWeekly = Math.max(1e-10, portVarWeekly);
  const portStdWeekly = Math.sqrt(portVarWeekly);
  const portfolioAnnVolPct = Number((portStdWeekly * Math.sqrt(52) * 100).toFixed(1));

  const items: MctrHoldingItem[] = active.map((h, i) => {
    const capW = weights[i] * 100;
    const riskSharePct = ((weights[i] * sigmaW[i]) / portVarWeekly) * 100;
    const standaloneVolPct = Number((Math.sqrt(vars[i] * 52) * 100).toFixed(1));
    return {
      uuid: h.security.uuid,
      name: h.security.name,
      capitalWeightPct: Number(capW.toFixed(2)),
      riskSharePct: Number(riskSharePct.toFixed(2)),
      riskToWeightRatio: capW > 0.05 ? Number((riskSharePct / capW).toFixed(2)) : 1,
      standaloneVolPct,
    };
  });

  items.sort((a, b) => b.riskSharePct - a.riskSharePct);

  const totalRiskShareSumPct = Number(
    items.reduce((s, it) => s + it.riskSharePct, 0).toFixed(1)
  );
  const top5RiskConcentrationPct = Number(
    items.slice(0, 5).reduce((s, it) => s + it.riskSharePct, 0).toFixed(1)
  );

  return {
    portfolioAnnVolPct,
    totalRiskShareSumPct,
    top5RiskConcentrationPct,
    items,
  };
}

/**
 * Forward-looking Macro & FX Stress-Test Matrix grounded in actual Look-Through exposures.
 */
export function computeMacroStressTests(
  snapshot: PortfolioSnapshot,
  lookThrough: LookThroughReport
): StressTestScenario[] {
  const perf = snapshot.getPerformance('1Y');
  const totalVal = Math.max(1, perf.totalValue);

  const getSlicePct = (
    slices: Array<{ name: string; pct: number }>,
    match: RegExp
  ): number =>
    slices
      .filter((s) => match.test(s.name))
      .reduce((sum, s) => sum + s.pct, 0) / 100;

  const cashFrac = getSlicePct(lookThrough.assetClasses, /cash|tagesgeld/i);
  const cryptoFrac = getSlicePct(lookThrough.assetClasses, /krypto|crypto/i);
  const bondFrac = getSlicePct(lookThrough.assetClasses, /anleihen|bond/i);
  const reitFrac = getSlicePct(lookThrough.assetClasses, /immobilien|reit/i);
  const equityFrac = Math.max(0, 1 - cashFrac - cryptoFrac - bondFrac - reitFrac);

  const techFrac = getSlicePct(lookThrough.sectors, /technolog|kommunikation|it/i);
  const finFrac = getSlicePct(lookThrough.sectors, /finanz|bank|versicherung/i);
  const utilFrac = getSlicePct(lookThrough.sectors, /versorger|utilit|immobilien/i);
  const usFrac = getSlicePct(lookThrough.regions, /usa|nordamerika|us\b/i);
  const nonTechEquityFrac = Math.max(0, equityFrac - techFrac);

  const buildScenario = (
    id: string,
    label: string,
    assumption: string,
    impactFrac: number,
    mainDriver: string
  ): StressTestScenario => ({
    id,
    label,
    assumption,
    estimatedImpactPct: Number((impactFrac * 100).toFixed(1)),
    estimatedImpactEur: Math.round(impactFrac * totalVal),
    mainDriver,
  });

  // 1. Global Equity Crash -20%
  const crashImpact =
    equityFrac * -0.20 + cryptoFrac * -0.35 + reitFrac * -0.18 + bondFrac * 0.03;

  // 2. Tech & Growth Shock -30%
  const techShockImpact =
    techFrac * -0.30 + cryptoFrac * -0.35 + nonTechEquityFrac * -0.10 + reitFrac * -0.08;

  // 3. USD Weakness -10% vs EUR (affects US look-through equity + USD-priced crypto)
  const usdExposureFrac = Math.min(1, usFrac + cryptoFrac);
  const fxImpact = usdExposureFrac * -0.10;

  // 4. Rate Shock +150 bps (hurts long-duration Tech, Utilities/REITs, Bonds; helps Financials & Cash)
  const rateImpact =
    techFrac * -0.15 +
    (reitFrac + utilFrac) * -0.18 +
    bondFrac * -0.10 +
    finFrac * 0.04 +
    Math.max(0, equityFrac - techFrac - finFrac - utilFrac) * -0.07 +
    cashFrac * 0.015;

  return [
    buildScenario(
      'equity_crash',
      'Globaler Aktien-Crash (−20 %)',
      'Aktien −20 %, Krypto −35 %, REITs −18 %, Anleihen +3 %, Cash 0 %',
      crashImpact,
      `Aktienquote ${(equityFrac * 100).toFixed(0)} % · Cash-Puffer ${(cashFrac * 100).toFixed(0)} %`
    ),
    buildScenario(
      'tech_shock',
      'Tech- & Growth-Schock (−30 %)',
      'IT/Tech & Komm. −30 %, Krypto −35 %, übrige Aktien −10 %',
      techShockImpact,
      `Tech-/Komm.-Anteil (Look-Through) ${(techFrac * 100).toFixed(0)} %`
    ),
    buildScenario(
      'usd_drop',
      'US-Dollar-Schwäche (−10 %)',
      'EUR/USD steigt +10 % (unabgesichertes USD-Exposure −10 %)',
      fxImpact,
      `USD-Exposure (USA + Krypto) ~${(usdExposureFrac * 100).toFixed(0)} %`
    ),
    buildScenario(
      'rate_shock',
      'Zinsschock (+150 bps)',
      'Tech −15 %, REITs/Versorger −18 %, Anleihen −10 %, Finanzen +4 %',
      rateImpact,
      `Finanzwerte ${(finFrac * 100).toFixed(0)} % dämpfen vs. Tech/Versorger ${((techFrac + utilFrac + reitFrac) * 100).toFixed(0)} %`
    ),
  ];
}
