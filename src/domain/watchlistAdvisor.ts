import type { HistoricalPrice, PortfolioSnapshot, Security } from './types';
import type { SecurityFundamentals } from './fundamentalsMapper';
import { canonicalizeCompanyName } from './etfDataMapper';
import { computeLookThroughReport } from './lookthrough';
import type { LiveEtfData } from './etfDataMapper';
import { isoToEpochDay } from './currency';
import {
  classifyStockArchetype,
  computeFinancialPbToJustifiedRatio,
  isMetricApplicable,
  type StockArchetypeProfile,
} from './stockArchetype';

export type RecommendationTier = 'STRONG_BUY' | 'BUY' | 'HOLD' | 'CAUTION' | 'AVOID';

export type TrendRegime =
  | 'strong_uptrend'
  | 'uptrend_pullback'
  | 'recovery'
  | 'downtrend'
  | 'insufficient';

export interface WatchlistChartPoint {
  date: string;
  close: number;
  sma50: number | null;
  sma200: number | null;
}

export interface WatchlistTechnicals {
  currentPrice: number;
  asOfDate: string;
  dayChangePct: number | null;
  sma20: number | null;
  sma50: number | null;
  sma200: number | null;
  distSma20Pct: number | null;
  distSma50Pct: number | null;
  distSma200Pct: number | null;
  goldenCross: boolean | null;
  recentGoldenCross: boolean;
  recentDeathCross: boolean;
  trendRegime: TrendRegime;
  rsi14: number | null;
  macdLine: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  bbUpper: number | null;
  bbLower: number | null;
  bbPercentB: number | null; // 0..1
  ret1MPct: number | null;
  ret3MPct: number | null;
  ret6MPct: number | null;
  ret12MPct: number | null;
  momentum12Ex1Pct: number | null; // Jegadeesh-Titman 12-1M momentum
  relStrength12MPct: number | null; // vs portfolio/benchmark
  high52w: number | null;
  low52w: number | null;
  drawdownFrom52wHighPct: number | null;
  range52wPosPct: number | null; // 0..100
  drawdownFromAthPct: number | null;
  vol1YPct: number | null;
  maxDrawdown1YPct: number | null;
  sharpe1Y: number | null;
  chartSeries: WatchlistChartPoint[];
}

export interface WatchlistPortfolioFit {
  alreadyOwnedDirectPct: number;
  alreadyOwnedIndirectEtfPct: number;
  totalExistingExposurePct: number;
  totalExistingExposureEur: number;
  indirectSources: string[]; // ETF names holding this stock indirectly
  portfolioCorrelation: number | null; // -1..+1 weekly log-return correlation with user's portfolio
  recommendedWeightPct: number; // volatility-adjusted target weight
  recommendedAmountEur: number;
  tranchesNote: string;
}

export interface PillarScore {
  id: 'technical' | 'valuation' | 'quality' | 'growth' | 'analyst' | 'riskFit';
  label: string;
  score: number | null; // 0..100
  weight: number; // base weight
  summary: string;
}

export interface ForensicFlag {
  id: string;
  severity: 'danger' | 'warning';
  title: string;
  detail: string;
}

export interface WatchlistEvaluation {
  security: Security;
  fundamentalsKey: string;
  fundamentals: SecurityFundamentals | null;
  archetype: StockArchetypeProfile;
  financialPbToJustified: { justifiedPb: number; pbToJustified: number } | null;
  /** Implied 5-year annual earnings/FCF growth (%) priced into today's multiple at 9.5% required return */
  impliedGrowth5YPct: number | null;
  /** Non-compensatory forensic red-flag gates (leverage, dividend trap, cash conversion, SBC, earnings cliff) */
  forensicFlags: ForensicFlag[];
  /** True when a severe ('danger') forensic gate capped the recommendation at CAUTION */
  cappedByForensicGate: boolean;
  /** Quantitative research completeness score (0..100%) */
  dataConfidencePct: number;
  dataConfidenceLabel: 'Hoch' | 'Mittel' | 'Begrenzt';
  isEtf: boolean;
  technicals: WatchlistTechnicals;
  portfolioFit: WatchlistPortfolioFit;
  pillars: PillarScore[];
  compositeScore: number; // 0..100
  recommendation: RecommendationTier;
  recommendationLabel: string;
  hasFundamentals: boolean;
  ruleOf40: number | null;
  daysToEarnings: number | null;
  bullPoints: string[];
  bearPoints: string[];
  entryStrategy: string;
  executiveSummary: string;
}

export function getFundamentalsKey(s: Security): string {
  const isin = s.isin?.trim().toUpperCase();
  if (isin && /^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)) return isin;
  const ticker = s.tickerSymbol?.trim().toUpperCase();
  if (ticker) return ticker;
  return s.name.trim().toUpperCase();
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** Remove isolated 1-day corrupt split/quote glitches (>75% drop and immediate bounce back). */
function sanitizePrices(raw: HistoricalPrice[]): HistoricalPrice[] {
  if (raw.length < 3) return raw.filter((p) => p.close > 0);
  const clean: HistoricalPrice[] = [];
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    if (p.close <= 0) continue;
    if (i > 0 && i < raw.length - 1) {
      const prev = raw[i - 1].close;
      const next = raw[i + 1].close;
      if (prev > 0 && next > 0) {
        const rPrev = p.close / prev;
        const rNext = p.close / next;
        const prevNextRatio = Math.max(prev, next) / Math.min(prev, next);
        if (prevNextRatio < 1.2 && ((rPrev < 0.25 && rNext < 0.25) || (rPrev > 4 && rNext > 4))) {
          continue;
        }
      }
    }
    clean.push(p);
  }
  return clean;
}

function computeSma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) sum += values[i];
  return sum / period;
}

function computeEmaSeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = new Array(values.length);
  out[0] = values[0];
  for (let i = 1; i < values.length; i++) {
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

/** Wilder's 14-day RSI */
function computeRsi14(closes: number[]): number | null {
  const period = 14;
  if (closes.length <= period) return null;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgGain === 0 && avgLoss === 0) return 50;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

/** Find close price on or before `targetEpochDay`. */
function findPriceAtOrBefore(prices: HistoricalPrice[], targetEpochDay: number): HistoricalPrice | null {
  let lo = 0;
  let hi = prices.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (prices[mid].epochDay <= targetEpochDay) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best >= 0 ? prices[best] : null;
}

function computeTechnicals(
  security: Security,
  benchmarkRet12MPct: number | null,
  asOfEpochDay: number
): WatchlistTechnicals {
  const prices = sanitizePrices(security.prices);
  const latest = security.latest;
  if (latest && latest.close > 0) {
    const last = prices[prices.length - 1];
    if (!last || latest.epochDay > last.epochDay) {
      prices.push(latest);
    } else if (latest.epochDay === last.epochDay) {
      prices[prices.length - 1] = latest;
    }
  }

  if (prices.length === 0) {
    return {
      currentPrice: 0,
      asOfDate: '',
      dayChangePct: null,
      sma20: null,
      sma50: null,
      sma200: null,
      distSma20Pct: null,
      distSma50Pct: null,
      distSma200Pct: null,
      goldenCross: null,
      recentGoldenCross: false,
      recentDeathCross: false,
      trendRegime: 'insufficient',
      rsi14: null,
      macdLine: null,
      macdSignal: null,
      macdHistogram: null,
      bbUpper: null,
      bbLower: null,
      bbPercentB: null,
      ret1MPct: null,
      ret3MPct: null,
      ret6MPct: null,
      ret12MPct: null,
      momentum12Ex1Pct: null,
      relStrength12MPct: null,
      high52w: null,
      low52w: null,
      drawdownFrom52wHighPct: null,
      range52wPosPct: null,
      drawdownFromAthPct: null,
      vol1YPct: null,
      maxDrawdown1YPct: null,
      sharpe1Y: null,
      chartSeries: [],
    };
  }

  const closes = prices.map((p) => p.close);
  const lastBar = prices[prices.length - 1];
  const prevBar = prices.length >= 2 ? prices[prices.length - 2] : null;
  const currentPrice = lastBar.close;
  const dayChangePct =
    prevBar && prevBar.close > 0 ? ((currentPrice - prevBar.close) / prevBar.close) * 100 : null;

  const sma20 = computeSma(closes, 20);
  const sma50 = computeSma(closes, 50);
  const sma200 = computeSma(closes, 200);
  const distSma20Pct = sma20 ? ((currentPrice - sma20) / sma20) * 100 : null;
  const distSma50Pct = sma50 ? ((currentPrice - sma50) / sma50) * 100 : null;
  const distSma200Pct = sma200 ? ((currentPrice - sma200) / sma200) * 100 : null;

  const goldenCross = sma50 != null && sma200 != null ? sma50 > sma200 : null;
  let recentGoldenCross = false;
  let recentDeathCross = false;
  if (closes.length >= 215) {
    const prevCloses = closes.slice(0, closes.length - 15);
    const prev50 = computeSma(prevCloses, 50);
    const prev200 = computeSma(prevCloses, 200);
    if (prev50 != null && prev200 != null && sma50 != null && sma200 != null) {
      if (prev50 <= prev200 && sma50 > sma200) recentGoldenCross = true;
      if (prev50 >= prev200 && sma50 < sma200) recentDeathCross = true;
    }
  }

  let trendRegime: TrendRegime = 'insufficient';
  if (sma50 != null && sma200 != null) {
    if (currentPrice > sma50 && sma50 > sma200) trendRegime = 'strong_uptrend';
    else if (currentPrice > sma50 && currentPrice > sma200) trendRegime = 'recovery';
    else if (currentPrice > sma200 && currentPrice <= sma50) trendRegime = 'uptrend_pullback';
    else if (currentPrice > sma50 && currentPrice <= sma200) trendRegime = 'recovery';
    else trendRegime = 'downtrend';
  } else if (sma50 != null) {
    trendRegime = currentPrice >= sma50 ? 'strong_uptrend' : 'downtrend';
  }

  const rsi14 = computeRsi14(closes);

  // MACD (12, 26, 9)
  let macdLine: number | null = null;
  let macdSignal: number | null = null;
  let macdHistogram: number | null = null;
  if (closes.length >= 35) {
    const ema12 = computeEmaSeries(closes, 12);
    const ema26 = computeEmaSeries(closes, 26);
    const macdSeries = ema12.map((v, i) => v - ema26[i]);
    const sigSeries = computeEmaSeries(macdSeries, 9);
    macdLine = macdSeries[macdSeries.length - 1];
    macdSignal = sigSeries[sigSeries.length - 1];
    macdHistogram = macdLine - macdSignal;
  }

  // Bollinger Bands (20, 2σ)
  let bbUpper: number | null = null;
  let bbLower: number | null = null;
  let bbPercentB: number | null = null;
  if (sma20 != null && closes.length >= 20) {
    let varSum = 0;
    for (let i = closes.length - 20; i < closes.length; i++) {
      const d = closes[i] - sma20;
      varSum += d * d;
    }
    const sd = Math.sqrt(varSum / 20);
    bbUpper = sma20 + 2 * sd;
    bbLower = sma20 - 2 * sd;
    if (bbUpper > bbLower) {
      bbPercentB = (currentPrice - bbLower) / (bbUpper - bbLower);
    }
  }

  // Multi-horizon returns by calendar days (with upper staleness bounds so multi-year gaps never distort returns)
  const lastEp = lastBar.epochDay;
  const p1m = findPriceAtOrBefore(prices, lastEp - 30);
  const p3m = findPriceAtOrBefore(prices, lastEp - 91);
  const p6m = findPriceAtOrBefore(prices, lastEp - 182);
  const p12m = findPriceAtOrBefore(prices, lastEp - 365);

  const p1mValid = p1m && p1m.close > 0 && lastEp - p1m.epochDay <= 45 ? p1m : null;
  const p3mValid = p3m && p3m.close > 0 && lastEp - p3m.epochDay <= 110 ? p3m : null;
  const p6mValid = p6m && p6m.close > 0 && lastEp - p6m.epochDay <= 205 ? p6m : null;
  const p12mValid = p12m && p12m.close > 0 && lastEp - p12m.epochDay <= 400 ? p12m : null;

  const ret1MPct = p1mValid ? ((currentPrice - p1mValid.close) / p1mValid.close) * 100 : null;
  const ret3MPct = p3mValid ? ((currentPrice - p3mValid.close) / p3mValid.close) * 100 : null;
  const ret6MPct = p6mValid ? ((currentPrice - p6mValid.close) / p6mValid.close) * 100 : null;
  const ret12MPct = p12mValid ? ((currentPrice - p12mValid.close) / p12mValid.close) * 100 : null;
  const momentum12Ex1Pct =
    p12mValid && p1mValid ? ((p1mValid.close - p12mValid.close) / p12mValid.close) * 100 : null;
  // Only compare 12M relative strength against the portfolio if this security's quote is reasonably fresh (<= 14d lag)
  const isFreshQuote = asOfEpochDay - lastEp <= 14;
  const relStrength12MPct =
    isFreshQuote && ret12MPct != null && benchmarkRet12MPct != null
      ? ret12MPct - benchmarkRet12MPct
      : null;

  // 52-week range & ATH drawdown
  const bars1Y = prices.filter((p) => p.epochDay >= lastEp - 365);
  let high52w: number | null = null;
  let low52w: number | null = null;
  let maxDrawdown1YPct: number | null = null;
  if (bars1Y.length >= 10) {
    let hi = -Infinity;
    let lo = Infinity;
    let peak = -Infinity;
    let maxDd = 0;
    for (const b of bars1Y) {
      if (b.close > hi) hi = b.close;
      if (b.close < lo) lo = b.close;
      if (b.close > peak) peak = b.close;
      if (peak > 0) {
        const dd = ((b.close - peak) / peak) * 100;
        if (dd < maxDd) maxDd = dd;
      }
    }
    high52w = hi;
    low52w = lo;
    maxDrawdown1YPct = maxDd;
  }

  const drawdownFrom52wHighPct =
    high52w && high52w > 0 ? ((currentPrice - high52w) / high52w) * 100 : null;
  const range52wPosPct =
    high52w != null && low52w != null && high52w > low52w
      ? ((currentPrice - low52w) / (high52w - low52w)) * 100
      : null;

  let ath = 0;
  for (const c of closes) if (c > ath) ath = c;
  const drawdownFromAthPct = ath > 0 ? ((currentPrice - ath) / ath) * 100 : null;

  // 1Y Volatility & Sharpe (gap-normalized: skips multi-week data holes and normalizes per-calendar-day variance)
  let vol1YPct: number | null = null;
  let sharpe1Y: number | null = null;
  if (bars1Y.length >= 25) {
    // Normalize each log return by sqrt(dtDays / 1.45) to handle weekends, holidays, crypto 365d, and sparse quotes cleanly
    const normRets: number[] = [];
    let totalSpanDays = 0;
    for (let i = 1; i < bars1Y.length; i++) {
      const dt = bars1Y[i].epochDay - bars1Y[i - 1].epochDay;
      if (dt <= 0 || dt > 10) continue; // skip multi-week data gaps (e.g. 39d holes)
      const r = Math.log(bars1Y[i].close / bars1Y[i - 1].close);
      if (Number.isFinite(r) && Math.abs(r) < 1.2) {
        normRets.push(r / Math.sqrt(dt));
        totalSpanDays += dt;
      }
    }
    if (normRets.length >= 20 && totalSpanDays >= 45) {
      const mean = normRets.reduce((s, r) => s + r, 0) / normRets.length;
      const variancePerDay =
        normRets.reduce((s, r) => s + (r - mean) * (r - mean), 0) / (normRets.length - 1);
      const annVol = Math.sqrt(variancePerDay * 365) * 100;
      vol1YPct = annVol;
      if (annVol > 0.5 && ret12MPct != null) {
        sharpe1Y = (ret12MPct - 2.5) / annVol;
      }
    }
  }

  // Build compact chart series (last 1.5 years / 548 calendar days, downsampled to <= 140 points with SMA 50 & SMA 200)
  const cutoffEpoch = lastEp - 548;
  let chartStart = 0;
  for (let i = 0; i < prices.length; i++) {
    if (prices[i].epochDay >= cutoffEpoch) {
      chartStart = i;
      break;
    }
  }
  const windowLen = prices.length - chartStart;
  const step = Math.max(1, Math.floor(windowLen / 140));
  const chartSeries: WatchlistChartPoint[] = [];
  for (let i = chartStart; i < prices.length; i++) {
    if ((i - chartStart) % step !== 0 && i !== prices.length - 1) continue;
    let s50: number | null = null;
    if (i >= 49) {
      let sum = 0;
      for (let j = i - 49; j <= i; j++) sum += closes[j];
      s50 = Number((sum / 50).toFixed(2));
    }
    let s200: number | null = null;
    if (i >= 199) {
      let sum = 0;
      for (let j = i - 199; j <= i; j++) sum += closes[j];
      s200 = Number((sum / 200).toFixed(2));
    }
    chartSeries.push({
      date: prices[i].date,
      close: Number(closes[i].toFixed(2)),
      sma50: s50,
      sma200: s200,
    });
  }

  return {
    currentPrice,
    asOfDate: lastBar.date,
    dayChangePct,
    sma20,
    sma50,
    sma200,
    distSma20Pct,
    distSma50Pct,
    distSma200Pct,
    goldenCross,
    recentGoldenCross,
    recentDeathCross,
    trendRegime,
    rsi14,
    macdLine,
    macdSignal,
    macdHistogram,
    bbUpper,
    bbLower,
    bbPercentB,
    ret1MPct,
    ret3MPct,
    ret6MPct,
    ret12MPct,
    momentum12Ex1Pct,
    relStrength12MPct,
    high52w,
    low52w,
    drawdownFrom52wHighPct,
    range52wPosPct,
    drawdownFromAthPct,
    vol1YPct,
    maxDrawdown1YPct,
    sharpe1Y,
    chartSeries,
  };
}

/**
 * Weekly (7-calendar-day) Pearson log-return correlation between a security and the UN-downsampled
 * portfolio daily TTWROR index over the last 1–2 years.
 *
 * Why weekly instead of daily: eliminates the Epps / non-synchronous close-time bias between US/Tradegate
 * quotes (22:00 CET) and Xetra ETFs (17:30 CET) — e.g. Amazon (`AMZ.TG`) moves from a misleading
 * 0.06 daily correlation to its true ~0.50+ weekly correlation with a tech-heavy portfolio!
 */
function computePortfolioCorrelation(
  security: Security,
  portfolioDailyIndex: Array<{ epochDay: number; date: string; ttwrorIndex: number }>
): number | null {
  if (portfolioDailyIndex.length < 100) return null;
  const prices = sanitizePrices(security.prices);
  if (prices.length < 40) return null;

  const portByDay = new Map<number, number>();
  for (const pt of portfolioDailyIndex) {
    portByDay.set(pt.epochDay, pt.ttwrorIndex);
  }

  const lastPortDay = portfolioDailyIndex[portfolioDailyIndex.length - 1].epochDay;
  const firstPortDay = portfolioDailyIndex[0].epochDay;
  const lastSecDay = prices[prices.length - 1].epochDay;
  const endDay = Math.min(lastPortDay, lastSecDay);

  // Sample non-overlapping 7-calendar-day anchors backwards up to 104 weeks (2Y)
  const xs: number[] = [];
  const ys: number[] = [];
  let anchor = endDay;

  for (let w = 0; w < 104 && anchor - 7 >= firstPortDay; w++) {
    const prevAnchor = anchor - 7;
    const pNow = findPriceAtOrBefore(prices, anchor);
    const pPrev = findPriceAtOrBefore(prices, prevAnchor);
    const portNow = portByDay.get(anchor);
    const portPrev = portByDay.get(prevAnchor);

    // Require fresh quotes within 5 calendar days of each weekly anchor so multi-week data gaps never inject 0 returns
    if (
      pNow &&
      pPrev &&
      anchor - pNow.epochDay <= 5 &&
      prevAnchor - pPrev.epochDay <= 5 &&
      pNow.epochDay > pPrev.epochDay &&
      pNow.close > 0 &&
      pPrev.close > 0 &&
      portNow != null &&
      portPrev != null &&
      portNow > 0 &&
      portPrev > 0
    ) {
      const rx = Math.log(pNow.close / pPrev.close);
      const ry = Math.log(portNow / portPrev);
      if (Number.isFinite(rx) && Number.isFinite(ry) && Math.abs(rx) < 0.8 && Math.abs(ry) < 0.4) {
        xs.push(rx);
        ys.push(ry);
      }
    }
    anchor = prevAnchor;
  }

  if (xs.length < 20) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
  const my = ys.reduce((s, v) => s + v, 0) / ys.length;
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    cov += dx * dy;
    vx += dx * dx;
    vy += dy * dy;
  }
  if (vx <= 0 || vy <= 0) return null;
  return clamp(cov / Math.sqrt(vx * vy), -1, 1);
}

function scoreTechnicals(t: WatchlistTechnicals): { score: number; summary: string } {
  if (t.trendRegime === 'insufficient') {
    return { score: 50, summary: 'Zu wenig Kurshistorie für vollständige Charttechnik.' };
  }

  let s = 50;

  // 1) Primary Trend (SMA 200 & SMA 50) — calibrated so normal uptrend lands ~62–72, not 95+
  if (t.trendRegime === 'strong_uptrend') s += 12;
  else if (t.trendRegime === 'uptrend_pullback') s += 14; // Pullback in intact uptrend = prime entry!
  else if (t.trendRegime === 'recovery') s += 3;
  else if (t.trendRegime === 'downtrend') s -= 18;

  if (t.recentGoldenCross) s += 6;
  if (t.recentDeathCross) s -= 10;

  // Distance to SMA 200: avoid chasing > +30% overextended, reward healthy zone -3%..+15%
  if (t.distSma200Pct != null) {
    if (t.distSma200Pct > 35) s -= 12;
    else if (t.distSma200Pct >= -3 && t.distSma200Pct <= 15) s += 4;
    else if (t.distSma200Pct < -25) s -= 10;
  }

  // 2) RSI-14 timing
  if (t.rsi14 != null) {
    if (t.rsi14 >= 32 && t.rsi14 <= 52) s += 6; // healthy pullback / accumulation
    else if (t.rsi14 < 32) s += t.trendRegime === 'downtrend' ? 0 : 8; // oversold bounce in uptrend
    else if (t.rsi14 > 72) s -= 14; // overbought chasing risk
    else if (t.rsi14 > 65) s -= 5;
  }

  // 3) MACD direction
  if (t.macdHistogram != null) {
    if (t.macdHistogram > 0) s += 3;
    else s -= 4;
  }

  // 4) Bollinger %B entry zone
  if (t.bbPercentB != null) {
    if (t.bbPercentB <= 0.25) s += 4;
    else if (t.bbPercentB >= 0.92) s -= 6;
  }

  // 5) 12-1M Academic Momentum & Relative Strength
  if (t.momentum12Ex1Pct != null) {
    if (t.momentum12Ex1Pct > 25) s += 7;
    else if (t.momentum12Ex1Pct > 5) s += 3;
    else if (t.momentum12Ex1Pct < -20) s -= 10;
  }
  if (t.relStrength12MPct != null) {
    if (t.relStrength12MPct > 10) s += 4;
    else if (t.relStrength12MPct < -15) s -= 6;
  }

  const finalScore = Math.round(clamp(s, 5, 98));
  const regimeText: Record<TrendRegime, string> = {
    strong_uptrend: 'Intakter Aufwärtstrend (über SMA 50 & 200)',
    uptrend_pullback: 'Pullback im Aufwärtstrend (über SMA 200, unter SMA 50)',
    recovery: 'Bodenbildung / Erholung (über SMA 50, unter SMA 200)',
    downtrend: 'Abwärtstrend (unter SMA 50 & 200)',
    insufficient: 'Wenig Daten',
  };
  return { score: finalScore, summary: regimeText[t.trendRegime] };
}

/**
 * Reverse-DCF: Solves for the 5-year annual earnings/FCF growth rate (g)
 * implicitly priced into today's multiple at a 9.5% required return (r) and
 * 3.0% perpetual terminal growth rate (gTerm -> terminal multiple 15.4x).
 */
export function computeReverseDcfImpliedGrowth5Y(
  f: SecurityFundamentals | null,
  archetypeId: StockArchetypeProfile['id']
): number | null {
  if (!f || f.isEtf || archetypeId === 'ETF' || archetypeId === 'CRYPTO') return null;
  const multiple =
    f.peForward != null && f.peForward > 0 && f.peForward < 200
      ? f.peForward
      : f.peTtm != null && f.peTtm > 0 && f.peTtm < 200
      ? f.peTtm
      : f.fcfYieldPct != null && f.fcfYieldPct > 0.5
      ? 100 / f.fcfYieldPct
      : null;
  if (multiple == null) return null;

  const r = 0.095;
  const gTerm = 0.03;
  const termMultiple = 1 / (r - gTerm); // ~15.38x

  const pvForGrowth = (g: number): number => {
    let pv = 0;
    let cf = 1;
    for (let yr = 1; yr <= 5; yr++) {
      cf *= 1 + g;
      pv += cf / (1 + r) ** yr;
    }
    const tv = (cf * (1 + gTerm)) * termMultiple / (1 + r) ** 5;
    return pv + tv;
  };

  let lo = -0.20;
  let hi = 0.55;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (pvForGrowth(mid) < multiple) lo = mid;
    else hi = mid;
  }
  return Number((((lo + hi) / 2) * 100).toFixed(1));
}

/**
 * Non-compensatory forensic red-flag gates.
 * A 'danger' gate caps the verdict at CAUTION regardless of momentum or analyst hype.
 */
export function evaluateForensicGates(
  f: SecurityFundamentals | null,
  archetype: StockArchetypeProfile
): ForensicFlag[] {
  if (!f || f.isEtf || archetype.id === 'ETF' || archetype.id === 'CRYPTO') return [];
  const flags: ForensicFlag[] = [];
  const archId = archetype.id;

  // 1. Leverage / Net Debt to EBITDA Gate (excluded for FINANCIAL; higher bar for REIT_UTILITY)
  if (archId !== 'FINANCIAL' && f.netDebtToEbitda != null) {
    const dangerLimit = archId === 'REIT_UTILITY' ? 6.5 : 4.2;
    const warnLimit = archId === 'REIT_UTILITY' ? 5.0 : 3.0;
    if (f.netDebtToEbitda > dangerLimit) {
      flags.push({
        id: 'leverage_danger',
        severity: 'danger',
        title: `Kritische Verschuldung (Net Debt/EBITDA ${f.netDebtToEbitda.toFixed(1)}x)`,
        detail: `Nettoverschuldung liegt über ${dangerLimit}x EBITDA — hohes Refinanzierungs- und Zinsrisiko.`,
      });
    } else if (f.netDebtToEbitda > warnLimit) {
      flags.push({
        id: 'leverage_warn',
        severity: 'warning',
        title: `Erhöhte Nettoverschuldung (${f.netDebtToEbitda.toFixed(1)}x EBITDA)`,
        detail: `Schuldenabbau und Zinsdeckung im Blick behalten.`,
      });
    }
  }

  // 2. Altman Z-Score Distress Gate (non-Financial, non-Utility/REIT)
  if (
    archId !== 'FINANCIAL' &&
    archId !== 'REIT_UTILITY' &&
    f.altmanZScore != null &&
    f.altmanZScore < 1.8
  ) {
    flags.push({
      id: 'altman_distress',
      severity: 'warning',
      title: `Altman Z-Score kritisch (${f.altmanZScore.toFixed(2)})`,
      detail: `Werte unter 1,8 deuten statistisch auf erhöhten Bilanzstress hin.`,
    });
  }

  // 3. Uncovered Dividend Trap Gate (non-REIT)
  if (
    archId !== 'REIT_UTILITY' &&
    f.dividendYieldPct != null &&
    f.dividendYieldPct >= 2.5 &&
    f.dividendPayoutRatioPct != null &&
    f.dividendPayoutRatioPct > 95
  ) {
    flags.push({
      id: 'dividend_trap',
      severity: 'danger',
      title: `Ungedeckte Dividende (Payout ${f.dividendPayoutRatioPct.toFixed(0)} %)`,
      detail: `Ausschüttung von ${f.dividendYieldPct.toFixed(1)} % übersteigt den laufenden Gewinn — Kürzungsrisiko (Dividendenfalle).`,
    });
  }

  // 4. Cash-Conversion / Accruals Quality Gate (profitable non-Financials)
  if (
    archId !== 'FINANCIAL' &&
    f.netIncomeTtm != null &&
    f.netIncomeTtm > 0 &&
    f.cashConversionPct != null &&
    f.cashConversionPct < 55
  ) {
    flags.push({
      id: 'cash_conversion',
      severity: 'warning',
      title: `Schwache Cash-Conversion (${f.cashConversionPct.toFixed(0)} %)`,
      detail: `Freier Cashflow liegt deutlich unter dem ausgewiesenen GAAP-Gewinn — Ergebnisqualität & Working Capital prüfen.`,
    });
  }

  // 5. SBC Dilution / Cash-Burn Gate (exact SEC EDGAR US-GAAP when available, else FCF-vs-GAAP proxy)
  if (f.sbcPctOfRevenue != null || f.shareDilutionYoYPct != null) {
    const highSbc = f.sbcPctOfRevenue != null && f.sbcPctOfRevenue >= 18;
    const highDilution = f.shareDilutionYoYPct != null && f.shareDilutionYoYPct >= 3.5;
    const severeDilutionAndNegRealFcf =
      (f.shareDilutionYoYPct != null && f.shareDilutionYoYPct >= 5.0 && (f.fcfMarginExSbcPct ?? 0) < 0) ||
      (f.sbcPctOfRevenue != null && f.sbcPctOfRevenue >= 30 && (f.fcfMarginExSbcPct ?? 0) < -5);

    if (severeDilutionAndNegRealFcf) {
      flags.push({
        id: 'sbc_dilution_danger',
        severity: 'danger',
        title: `Starke Verwässerung & SBC (SBC ${f.sbcPctOfRevenue?.toFixed(1) ?? '–'} % · FCF exkl. SBC ${f.fcfMarginExSbcPct?.toFixed(1) ?? '–'} %)`,
        detail: `Echter Owner-Earnings-FCF nach Stock-Based Compensation ist deutlich negativ${
          f.shareDilutionYoYPct != null ? ` (Aktienanzahl ${f.shareDilutionYoYPct >= 0 ? '+' : ''}${f.shareDilutionYoYPct.toFixed(1)} % YoY)` : ''
        }.`,
      });
    } else if (highSbc || highDilution) {
      flags.push({
        id: 'sbc_dilution',
        severity: 'warning',
        title: `Erhöhte SBC-Vergütung (${f.sbcPctOfRevenue != null ? `SBC ${f.sbcPctOfRevenue.toFixed(1)} % v. Umsatz` : ''}${
          f.sbcPctOfRevenue != null && f.shareDilutionYoYPct != null ? ' · ' : ''
        }${f.shareDilutionYoYPct != null ? `Aktien ${f.shareDilutionYoYPct >= 0 ? '+' : ''}${f.shareDilutionYoYPct.toFixed(1)} % YoY` : ''})`,
        detail:
          f.fcfMarginExSbcPct != null
            ? `Reale FCF-Marge nach Abzug der Stock-Based Compensation beträgt ${f.fcfMarginExSbcPct.toFixed(1)} % (SEC 10-K).`
            : `Aktienbasierte Vergütung schmälert den realen Aktionärsgewinn.`,
      });
    }
  } else if (archId === 'HIGH_GROWTH_TECH') {
    if (f.netMarginPct != null && f.netMarginPct < -10 && (f.fcfMarginPct == null || f.fcfMarginPct < 0)) {
      flags.push({
        id: 'cash_burn',
        severity: 'danger',
        title: `Cash-Burn & unprofitabel (Nettomarge ${f.netMarginPct.toFixed(1)} %)`,
        detail: `Negativer Cashflow bei hohen GAAP-Verlusten — Finanzierungs- und Verwässerungsrisiko.`,
      });
    } else if (f.netMarginPct != null && f.netMarginPct < -5 && (f.fcfMarginPct ?? 0) >= 10) {
      flags.push({
        id: 'sbc_dilution',
        severity: 'warning',
        title: `SBC-/Verwässerungs-Check (FCF ${f.fcfMarginPct?.toFixed(0)} % vs. GAAP ${f.netMarginPct.toFixed(1)} %)`,
        detail: `Große Lücke zwischen positivem FCF und negativem GAAP-Gewinn deutet oft auf hohe Stock-Based Compensation (Aktienverwässerung) hin.`,
      });
    }
  }

  // 6. Piotroski F-Score Accounting Deterioration Gate
  if (f.piotroskiFScore != null && f.piotroskiFScore <= 2) {
    flags.push({
      id: 'piotroski_weak',
      severity: 'danger',
      title: `Piotroski F-Score schwach (${f.piotroskiFScore}/9)`,
      detail: `Mehrere Bilanz- und Profitabilitätstrends verschlechtern sich gleichzeitig.`,
    });
  }

  // 7. Forward Earnings Cliff Gate (Forward P/E > 1.25x TTM P/E -> analysts expect earnings drop!)
  if (
    f.peForward != null &&
    f.peTtm != null &&
    f.peTtm > 0 &&
    f.peForward > f.peTtm * 1.25
  ) {
    flags.push({
      id: 'earnings_cliff',
      severity: 'warning',
      title: `Gewinn-Klippe erwartet (Fwd-KGV ${f.peForward.toFixed(1)}x vs. TTM ${f.peTtm.toFixed(1)}x)`,
      detail: `Analysten erwarten sinkende Gewinne im nächsten Geschäftsjahr — optisch günstiges TTM-KGV kann täuschen.`,
    });
  }

  // 8. US-Bank Credit Provisioning & Cost-Income Stress Gate (SEC EDGAR 10-K/10-Q)
  if (archId === 'FINANCIAL') {
    if (f.bankLoanLossProvisionPct != null && f.bankLoanLossProvisionPct >= 22) {
      flags.push({
        id: 'bank_credit_stress',
        severity: 'warning',
        title: `Hohe Kreditrisikovorsorge (${f.bankLoanLossProvisionPct.toFixed(1)} % d. Erträge)`,
        detail: `Überdurchschnittlich hohe Rückstellungen für Kreditausfälle laut SEC 10-K — Kreditbuch-Qualität genau beobachten.`,
      });
    }
    if (f.bankEfficiencyRatioPct != null && f.bankEfficiencyRatioPct >= 75) {
      flags.push({
        id: 'bank_inefficiency',
        severity: 'warning',
        title: `Hohe Cost-Income-Ratio (${f.bankEfficiencyRatioPct.toFixed(1)} %)`,
        detail: `Verwaltungsaufwand verschlingt über 75 % der Bank-Erträge (SEC 10-K) — operative Effizienz schwach.`,
      });
    }
    if (f.bankCet1RatioPct != null && f.bankCet1RatioPct < 9.5) {
      flags.push({
        id: 'bank_low_cet1',
        severity: 'danger',
        title: `Niedrige CET1-Kapitalquote (${f.bankCet1RatioPct.toFixed(1)} %)`,
        detail: `Harte Kernkapitalquote (FDIC Call Report) unter 9,5 % — geringer Puffer gegen Kredit- oder Zinsstress.`,
      });
    }
    if (f.bankNplRatioPct != null && f.bankNplRatioPct >= 2.5) {
      flags.push({
        id: 'bank_high_npl',
        severity: 'warning',
        title: `Erhöhte Problemkredite / NPL (${f.bankNplRatioPct.toFixed(2)} %)`,
        detail: `Über 2,5 % notleidende Kredite im Kreditbuch (FDIC Call Report) — Abschreibungsrisiko prüfen.`,
      });
    }
  }

  return flags;
}

function computeDataConfidence(
  f: SecurityFundamentals | null,
  t: WatchlistTechnicals,
  archetype: StockArchetypeProfile
): { pct: number; label: 'Hoch' | 'Mittel' | 'Begrenzt' } {
  if (archetype.id === 'CRYPTO') {
    const pct = t.sma200 != null ? 55 : 30;
    return { pct, label: pct >= 50 ? 'Mittel' : 'Begrenzt' };
  }
  if (archetype.id === 'ETF') {
    let pts = 35;
    if (t.sma200 != null) pts += 25;
    if (f?.terPct != null) pts += 20;
    if (f?.peTtm != null || f?.marketCap != null) pts += 20;
    const pct = Math.min(100, pts);
    return { pct, label: pct >= 75 ? 'Hoch' : pct >= 50 ? 'Mittel' : 'Begrenzt' };
  }

  let pts = 0;
  if (t.sma200 != null) pts += 15;
  if (f) {
    pts += 20; // Base TTM fundamentals present
    if (f.peForward != null) pts += 18; // Forward FY+1 estimate!
    if (f.revenueCagr5YPct != null) pts += 12; // 5Y trajectory
    if (f.netDebtToEbitda != null || archetype.id === 'FINANCIAL') pts += 10;
    if (f.cashConversionPct != null || f.piotroskiFScore != null || archetype.id === 'FINANCIAL') pts += 10;
    if (f.analystRating != null || f.targetUpsidePct != null) pts += 15;
  }
  const pct = Math.min(100, pts);
  const label = pct >= 75 ? 'Hoch' : pct >= 48 ? 'Mittel' : 'Begrenzt';
  return { pct, label };
}

function scoreValuation(
  f: SecurityFundamentals,
  archetype: StockArchetypeProfile
): {
  score: number | null;
  summary: string;
  financialPbToJustified: { justifiedPb: number; pbToJustified: number } | null;
} {
  // Effective P/E: prefer Forward FY+1 P/E (65% weight) blended with TTM P/E (35%) when available!
  const effectivePe =
    f.peForward != null && f.peForward > 0
      ? f.peTtm != null && f.peTtm > 0
        ? f.peForward * 0.65 + f.peTtm * 0.35
        : f.peForward
      : f.peTtm;
  const hasEarningsCliff =
    f.peForward != null && f.peTtm != null && f.peTtm > 0 && f.peForward > f.peTtm * 1.25;

  if (f.isEtf || archetype.id === 'ETF') {
    let s = 52;
    if (f.terPct != null) {
      if (f.terPct <= 0.2) s += 14;
      else if (f.terPct <= 0.35) s += 6;
      else if (f.terPct > 0.5) s -= 14;
    }
    if (f.peTtm != null) {
      if (f.peTtm <= 16) s += 10;
      else if (f.peTtm <= 22) s += 3;
      else if (f.peTtm > 30) s -= 10;
    }
    if (f.dividendYieldPct != null && f.dividendYieldPct >= 2.0) s += 4;
    return {
      score: Math.round(clamp(s, 15, 90)),
      summary: f.terPct != null ? `ETF-Kostenquote TER ${f.terPct.toFixed(2)} %` : 'ETF-Bewertung',
      financialPbToJustified: null,
    };
  }

  let pts = 0;
  let count = 0;
  let financialPbToJustified: { justifiedPb: number; pbToJustified: number } | null = null;

  // --- FINANCIAL (Banks / Insurers): Justified P/B (or P/TBV vs. ROTCE) + Financial P/E + Dividend Yield ---
  if (archetype.id === 'FINANCIAL') {
    // Prefer Tangible Book Value vs. ROTCE when SEC EDGAR US-Bank data is available, else standard P/B vs. ROE
    const effectivePb = f.bankPriceToTbv != null && f.bankPriceToTbv > 0 ? f.bankPriceToTbv : f.pbRatio;
    const effectiveRoe = f.bankRotcePct != null ? f.bankRotcePct : f.roePct;
    financialPbToJustified = computeFinancialPbToJustifiedRatio(effectivePb, effectiveRoe);
    if (financialPbToJustified) {
      count += 2.4;
      const r = financialPbToJustified.pbToJustified;
      if (r <= 0.78) pts += 94 * 2.4;
      else if (r <= 1.0) pts += 80 * 2.4;
      else if (r <= 1.25) pts += 62 * 2.4;
      else if (r <= 1.5) pts += 42 * 2.4;
      else pts += 24 * 2.4;
    } else if (f.pbRatio != null && f.pbRatio > 0) {
      count += 1.6;
      if (f.pbRatio < 1.0) pts += 88 * 1.6;
      else if (f.pbRatio < 1.6) pts += 72 * 1.6;
      else if (f.pbRatio < 2.4) pts += 54 * 1.6;
      else pts += 30 * 1.6;
    }

    if (effectivePe != null && effectivePe > 0) {
      count += 1.8;
      let pePts =
        effectivePe < 9 ? 92 : effectivePe < 13 ? 78 : effectivePe < 17 ? 60 : effectivePe < 22 ? 40 : 22;
      if (hasEarningsCliff) pePts = Math.max(18, pePts - 18);
      pts += pePts * 1.8;
    } else if (f.netMarginPct != null && f.netMarginPct < 0) {
      count += 1.2;
      pts += 22 * 1.2;
    }

    if (f.dividendYieldPct != null && f.dividendYieldPct > 0) {
      count += 1.2;
      if (f.dividendYieldPct >= 3.0 && f.dividendYieldPct <= 7.5) pts += 88 * 1.2;
      else if (f.dividendYieldPct >= 1.5 && f.dividendYieldPct < 3.0) pts += 72 * 1.2;
      else if (f.dividendYieldPct > 7.5 && f.dividendYieldPct <= 9.5) pts += 58 * 1.2;
      else if (f.dividendYieldPct > 9.5) pts += 36 * 1.2; // yield trap risk
      else pts += 54 * 1.2;
    }

    if (count === 0) return { score: null, summary: 'Keine Finanz-Bewertungsdaten', financialPbToJustified };
    const score = Math.round(clamp(pts / count, 10, 96));
    const summary = financialPbToJustified
      ? score >= 75
        ? `Attraktives KBV relativ zum ROE (faires KBV ~${financialPbToJustified.justifiedPb.toFixed(1)}x)`
        : score >= 55
        ? `Fair bewertet im Verhältnis zur Eigenkapitalrendite (faires KBV ~${financialPbToJustified.justifiedPb.toFixed(1)}x)`
        : `Aufschlag zum fairen KBV (~${financialPbToJustified.justifiedPb.toFixed(1)}x) — wenig Sicherheitsmarge`
      : score >= 75
      ? 'Attraktive Finanzwert-Bewertung (KGV/KBV)'
      : score >= 55
      ? 'Faire Bank-/Versicherungs-Bewertung'
      : 'Ambitionierte Bewertung für einen Finanzwert';
    return { score, summary, financialPbToJustified };
  }

  // --- HIGH_GROWTH_TECH (SaaS / Cloud / Deep Tech): Forward EV/Sales-to-Growth + PEG + FCF Yield (caution on TTM P/E) ---
  if (archetype.id === 'HIGH_GROWTH_TECH') {
    const salesMult =
      f.evToSalesForward != null && f.evToSalesForward > 0
        ? f.evToSalesForward
        : f.psRatio != null && f.psRatio > 0
        ? f.psRatio
        : null;
    if (salesMult != null) {
      count += 2.2;
      const fwdG = f.revenueGrowthForwardPct ?? f.revenueGrowthYoYPct ?? 5;
      const g = Math.max(5, fwdG);
      const multToGrowth = salesMult / g;
      let sPts =
        multToGrowth < 0.22
          ? 92
          : multToGrowth < 0.38
          ? 76
          : multToGrowth < 0.58
          ? 56
          : multToGrowth < 0.85
          ? 36
          : 18;
      // Penalize sharp forward growth deceleration (> 8pp slowdown vs TTM)
      if (
        f.revenueGrowthForwardPct != null &&
        f.revenueGrowthYoYPct != null &&
        f.revenueGrowthForwardPct < f.revenueGrowthYoYPct - 8
      ) {
        sPts = Math.max(15, sPts - 10);
      }
      pts += sPts * 2.2;
    }

    if (f.pegRatio != null && f.pegRatio > 0 && f.pegRatio < 10) {
      count += 1.4;
      if (f.pegRatio < 1.0) pts += 92 * 1.4;
      else if (f.pegRatio < 1.5) pts += 78 * 1.4;
      else if (f.pegRatio < 2.2) pts += 60 * 1.4;
      else if (f.pegRatio < 3.0) pts += 42 * 1.4;
      else pts += 24 * 1.4;
    }

    if (f.fcfYieldPct != null) {
      count += 1.0;
      if (f.fcfYieldPct >= 4.0) pts += 90 * 1.0;
      else if (f.fcfYieldPct >= 2.0) pts += 74 * 1.0;
      else if (f.fcfYieldPct >= 0.5) pts += 58 * 1.0;
      else if (f.fcfYieldPct >= -1.0) pts += 44 * 1.0;
      else pts += 24 * 1.0;
    }

    // Modest weight on positive Forward/TTM P/E; never harshly punish reinvesting growth stocks for negative GAAP P/E
    if (effectivePe != null && effectivePe > 0) {
      count += 0.6;
      const revG = f.revenueGrowthForwardPct ?? f.revenueGrowthYoYPct ?? 0;
      const adjPe = revG > 25 ? effectivePe * 0.6 : revG > 15 ? effectivePe * 0.75 : effectivePe;
      if (adjPe < 25) pts += 84 * 0.6;
      else if (adjPe < 40) pts += 66 * 0.6;
      else if (adjPe < 65) pts += 46 * 0.6;
      else pts += 28 * 0.6;
    }

    if (count === 0) return { score: null, summary: 'Keine Wachstums-Bewertungsdaten', financialPbToJustified: null };
    const score = Math.round(clamp(pts / count, 10, 96));
    const summary =
      score >= 75
        ? 'Attraktives Forward-EV/Sales-zu-Wachstums-Verhältnis (High-Growth)'
        : score >= 55
        ? 'Faire Wachstums-Bewertung gemessen am Forward-Umsatztempo'
        : 'Hohes Umsatz-Multiple — starkes Wachstum bereits eingepreist';
    return { score, summary, financialPbToJustified: null };
  }

  // --- CYCLICAL (Shipping, Energy, Materials, Autos, Industrials): EV/EBITDA + P/B + FCF Yield + Cycle-Peak Guard ---
  if (archetype.id === 'CYCLICAL') {
    const isPeakTrapRisk =
      f.peTtm != null &&
      f.peTtm > 0 &&
      f.peTtm < 7 &&
      ((f.epsGrowthYoYPct != null && f.epsGrowthYoYPct > 35) ||
        (f.revenueGrowthYoYPct != null && f.revenueGrowthYoYPct > 25));

    if (f.evToEbitda != null && f.evToEbitda > 0 && f.evToEbitda < 100) {
      count += 2.2;
      if (f.evToEbitda < 6) pts += (isPeakTrapRisk ? 64 : 88) * 2.2;
      else if (f.evToEbitda < 10) pts += 76 * 2.2;
      else if (f.evToEbitda < 14) pts += 58 * 2.2;
      else if (f.evToEbitda < 20) pts += 38 * 2.2;
      else pts += 20 * 2.2;
    }

    if (f.pbRatio != null && f.pbRatio > 0) {
      count += 1.8;
      if (f.pbRatio < 1.0) pts += 90 * 1.8;
      else if (f.pbRatio < 1.6) pts += 74 * 1.8;
      else if (f.pbRatio < 2.5) pts += 56 * 1.8;
      else if (f.pbRatio < 4.0) pts += 38 * 1.8;
      else pts += 22 * 1.8;
    }

    if (f.fcfYieldPct != null) {
      count += 1.6;
      if (f.fcfYieldPct >= 7) pts += (isPeakTrapRisk ? 70 : 92) * 1.6;
      else if (f.fcfYieldPct >= 4) pts += 76 * 1.6;
      else if (f.fcfYieldPct >= 1.5) pts += 56 * 1.6;
      else if (f.fcfYieldPct >= 0) pts += 38 * 1.6;
      else pts += 20 * 1.6;
    }

    if (f.peTtm != null && f.peTtm > 0) {
      count += 0.8;
      if (isPeakTrapRisk) {
        // Classic cyclical trap: ultra-low TTM P/E on surging EPS -> neutral/cautious, NOT 92/100!
        pts += 48 * 0.8;
      } else if (f.peTtm < 10) pts += 82 * 0.8;
      else if (f.peTtm < 16) pts += 68 * 0.8;
      else if (f.peTtm < 24) pts += 50 * 0.8;
      else pts += 30 * 0.8;
    }

    if (count === 0) return { score: null, summary: 'Keine Zykliker-Bewertungsdaten', financialPbToJustified: null };
    const score = Math.round(clamp(pts / count, 10, 94));
    const summary = isPeakTrapRisk
      ? 'Zyklus-Hoch-Vorsicht: Niedriges TTM-KGV kann Spitzengewinne spiegeln'
      : score >= 75
      ? 'Günstige Substanz-/EV-EBITDA-Bewertung im Zyklus'
      : score >= 55
      ? 'Solide Zykliker-Bewertung (EV/EBITDA & KBV)'
      : 'Ambitionierte Zykliker-Bewertung — Zyklusrisiko beachten';
    return { score, summary, financialPbToJustified: null };
  }

  // --- REIT_UTILITY (Utilities, Renewables, Infrastructure, REITs): EV/EBITDA + Dividend + P/B + FCF ---
  if (archetype.id === 'REIT_UTILITY') {
    if (f.evToEbitda != null && f.evToEbitda > 0 && f.evToEbitda < 100) {
      count += 2.0;
      if (f.evToEbitda < 10) pts += 88 * 2.0;
      else if (f.evToEbitda < 14) pts += 74 * 2.0;
      else if (f.evToEbitda < 18) pts += 58 * 2.0;
      else if (f.evToEbitda < 23) pts += 40 * 2.0;
      else pts += 22 * 2.0;
    }

    if (f.dividendYieldPct != null && f.dividendYieldPct > 0) {
      count += 1.8;
      if (f.dividendYieldPct >= 3.5 && f.dividendYieldPct <= 7.5) pts += 90 * 1.8;
      else if (f.dividendYieldPct >= 2.0 && f.dividendYieldPct < 3.5) pts += 74 * 1.8;
      else if (f.dividendYieldPct > 7.5 && f.dividendYieldPct <= 9.5) pts += 56 * 1.8;
      else if (f.dividendYieldPct > 9.5) pts += 34 * 1.8;
      else pts += 50 * 1.8;
    }

    if (f.pbRatio != null && f.pbRatio > 0) {
      count += 1.4;
      if (f.pbRatio < 1.2) pts += 86 * 1.4;
      else if (f.pbRatio < 2.0) pts += 70 * 1.4;
      else if (f.pbRatio < 3.0) pts += 52 * 1.4;
      else pts += 30 * 1.4;
    }

    if (f.peTtm != null && f.peTtm > 0) {
      count += 1.0;
      if (f.peTtm < 15) pts += 86 * 1.0;
      else if (f.peTtm < 22) pts += 70 * 1.0;
      else if (f.peTtm < 30) pts += 52 * 1.0;
      else pts += 30 * 1.0;
    }

    if (f.fcfYieldPct != null) {
      count += 1.0;
      if (f.fcfYieldPct >= 4.5) pts += 86 * 1.0;
      else if (f.fcfYieldPct >= 2.0) pts += 68 * 1.0;
      else if (f.fcfYieldPct >= 0) pts += 50 * 1.0;
      else pts += 32 * 1.0; // Heavy capex buildout is common for renewables/utilities
    }

    if (count === 0) return { score: null, summary: 'Keine Infrastruktur-Bewertungsdaten', financialPbToJustified: null };
    const score = Math.round(clamp(pts / count, 10, 95));
    const summary =
      score >= 75
        ? 'Attraktive Versorger-/REIT-Bewertung (EV/EBITDA & Dividende)'
        : score >= 55
        ? 'Faire Infrastruktur-/Ausschüttungs-Bewertung'
        : 'Hohe Bewertung — Zins- & Capex-Risiko beachten';
    return { score, summary, financialPbToJustified: null };
  }

  // --- DEFENSIVE_INCOME (Staples, Telecom, Mature Dividend): FCF Yield + P/E + EV/EBITDA + Dividend ---
  if (archetype.id === 'DEFENSIVE_INCOME') {
    if (f.fcfYieldPct != null) {
      count += 2.0;
      if (f.fcfYieldPct >= 6) pts += 94 * 2.0;
      else if (f.fcfYieldPct >= 4) pts += 80 * 2.0;
      else if (f.fcfYieldPct >= 2.5) pts += 64 * 2.0;
      else if (f.fcfYieldPct >= 1.0) pts += 44 * 2.0;
      else pts += 22 * 2.0;
    }

    if (effectivePe != null && effectivePe > 0) {
      count += 1.8;
      let pePts =
        effectivePe < 14 ? 92 : effectivePe < 20 ? 76 : effectivePe < 27 ? 58 : effectivePe < 35 ? 38 : 20;
      if (hasEarningsCliff) pePts = Math.max(18, pePts - 18);
      pts += pePts * 1.8;
    }

    if (f.evToEbitda != null && f.evToEbitda > 0 && f.evToEbitda < 100) {
      count += 1.6;
      if (f.evToEbitda < 10) pts += 90 * 1.6;
      else if (f.evToEbitda < 15) pts += 74 * 1.6;
      else if (f.evToEbitda < 21) pts += 56 * 1.6;
      else pts += 30 * 1.6;
    }

    if (f.dividendYieldPct != null && f.dividendYieldPct > 0) {
      count += 1.4;
      if (f.dividendYieldPct >= 2.5 && f.dividendYieldPct <= 6.5) pts += 88 * 1.4;
      else if (f.dividendYieldPct >= 1.5 && f.dividendYieldPct < 2.5) pts += 70 * 1.4;
      else if (f.dividendYieldPct > 7.5) pts += 42 * 1.4;
      else pts += 54 * 1.4;
    }

    if (count === 0) return { score: null, summary: 'Keine Bewertungsdaten', financialPbToJustified: null };
    const score = Math.round(clamp(pts / count, 10, 96));
    const summary =
      score >= 75
        ? 'Attraktive Substanz- & Cashflow-Bewertung'
        : score >= 55
        ? 'Fair bewerteter Defensiv-/Dividendentitel'
        : 'Für einen reifen Substanzwert ambitioniert bewertet';
    return { score, summary, financialPbToJustified: null };
  }

  // --- QUALITY_COMPOUNDER (Default): GARP (PEG + FCF Yield + Growth-Adjusted P/E + EV/EBITDA + P/S-to-Growth) ---
  if (f.pegRatio != null && f.pegRatio > 0 && f.pegRatio < 10) {
    count += 2.0;
    if (f.pegRatio < 0.85) pts += 90 * 2.0;
    else if (f.pegRatio < 1.25) pts += 76 * 2.0;
    else if (f.pegRatio < 1.8) pts += 58 * 2.0;
    else if (f.pegRatio < 2.4) pts += 40 * 2.0;
    else pts += 20 * 2.0;
  }

  if (effectivePe != null && effectivePe > 0) {
    count += 1.8;
    const revG = f.revenueGrowthYoYPct ?? 0;
    const adjPe = revG > 20 ? effectivePe * 0.85 : effectivePe;
    let pePts = adjPe < 14 ? 88 : adjPe < 19 ? 72 : adjPe < 26 ? 56 : adjPe < 36 ? 38 : 18;
    if (hasEarningsCliff) pePts = Math.max(15, pePts - 20);
    pts += pePts * 1.8;
  } else if (f.netMarginPct != null && f.netMarginPct < 0) {
    count += 1.0;
    pts += 28;
  }

  if (f.fcfYieldPct != null) {
    count += 1.8;
    if (f.fcfYieldPct >= 6) pts += 90 * 1.8;
    else if (f.fcfYieldPct >= 4) pts += 76 * 1.8;
    else if (f.fcfYieldPct >= 2.2) pts += 58 * 1.8;
    else if (f.fcfYieldPct >= 0.8) pts += 40 * 1.8;
    else pts += 16 * 1.8;
  }

  if (f.evToEbitda != null && f.evToEbitda > 0 && f.evToEbitda < 150) {
    count += 1.2;
    if (f.evToEbitda < 10) pts += 86 * 1.2;
    else if (f.evToEbitda < 15) pts += 72 * 1.2;
    else if (f.evToEbitda < 22) pts += 54 * 1.2;
    else if (f.evToEbitda < 32) pts += 34 * 1.2;
    else pts += 16 * 1.2;
  }

  if (f.psRatio != null && f.psRatio > 0) {
    count += 0.8;
    const g = Math.max(5, f.revenueGrowthYoYPct ?? 5);
    const psToGrowth = f.psRatio / g;
    if (psToGrowth < 0.2) pts += 88 * 0.8;
    else if (psToGrowth < 0.35) pts += 72 * 0.8;
    else if (psToGrowth < 0.55) pts += 52 * 0.8;
    else if (psToGrowth < 0.8) pts += 34 * 0.8;
    else pts += 18 * 0.8;
  }

  if (count === 0) return { score: null, summary: 'Keine Bewertungsdaten', financialPbToJustified: null };
  const score = Math.round(clamp(pts / count, 8, 98));
  const summary =
    score >= 75
      ? 'Attraktiv bewertet (starke Cashflow-/GARP-Relation)'
      : score >= 55
      ? 'Fair bewertet im Verhältnis zu Qualität & Wachstum'
      : 'Ambitioniert bewertet — Sicherheitsmarge gering';
  return { score, summary, financialPbToJustified: null };
}

function scoreQuality(
  f: SecurityFundamentals,
  archetype: StockArchetypeProfile
): {
  score: number | null;
  ruleOf40: number | null;
  summary: string;
} {
  if (f.isEtf || archetype.id === 'ETF') {
    const aum = f.marketCap ?? 0;
    const s = aum >= 5e9 ? 88 : aum >= 1e9 ? 78 : aum >= 250e6 ? 68 : 55;
    return {
      score: s,
      ruleOf40: null,
      summary: aum >= 1e9 ? 'Großer, liquider ETF (geringes Schließungsrisiko)' : 'Solide ETF-Struktur',
    };
  }

  // Rule of 40 is strictly restricted to HIGH_GROWTH_TECH (never applied to banks, insurers, utilities, cyclicals)
  const ruleOf40 =
    archetype.id === 'HIGH_GROWTH_TECH' &&
    f.revenueGrowthYoYPct != null &&
    f.fcfMarginPct != null
      ? Number((f.revenueGrowthYoYPct + f.fcfMarginPct).toFixed(1))
      : null;

  let pts = 0;
  let count = 0;

  // --- FINANCIAL (Banks / Insurers): ROE/ROTCE + Net Margin + SEC Bank Efficiency Ratio & Credit Provisioning ---
  if (archetype.id === 'FINANCIAL') {
    const capitalReturn = f.bankRotcePct != null ? f.bankRotcePct : f.roePct;
    if (capitalReturn != null) {
      count += 2.5;
      if (capitalReturn >= 16) pts += 94 * 2.5;
      else if (capitalReturn >= 12) pts += 80 * 2.5;
      else if (capitalReturn >= 8) pts += 62 * 2.5;
      else if (capitalReturn >= 4) pts += 40 * 2.5;
      else pts += 18 * 2.5;
    }
    if (f.netMarginPct != null) {
      count += 1.4;
      if (f.netMarginPct >= 20) pts += 90 * 1.4;
      else if (f.netMarginPct >= 12) pts += 76 * 1.4;
      else if (f.netMarginPct >= 6) pts += 58 * 1.4;
      else if (f.netMarginPct >= 0) pts += 38 * 1.4;
      else pts += 15 * 1.4;
    }
    if (f.bankEfficiencyRatioPct != null) {
      count += 1.6;
      // Cost-Income-Ratio: < 55% elite (e.g. JPM), 55-63% solid, 63-72% mediocre, >= 72% weak
      if (f.bankEfficiencyRatioPct <= 55) pts += 92 * 1.6;
      else if (f.bankEfficiencyRatioPct <= 63) pts += 76 * 1.6;
      else if (f.bankEfficiencyRatioPct <= 72) pts += 54 * 1.6;
      else pts += 26 * 1.6;
    }
    if (f.bankLoanLossProvisionPct != null) {
      count += 1.0;
      if (f.bankLoanLossProvisionPct <= 8) pts += 86 * 1.0;
      else if (f.bankLoanLossProvisionPct <= 14) pts += 68 * 1.0;
      else if (f.bankLoanLossProvisionPct <= 22) pts += 46 * 1.0;
      else pts += 20 * 1.0;
    }
    if (f.bankCet1RatioPct != null) {
      count += 1.4;
      if (f.bankCet1RatioPct >= 13) pts += 94 * 1.4;
      else if (f.bankCet1RatioPct >= 11) pts += 80 * 1.4;
      else if (f.bankCet1RatioPct >= 9.5) pts += 58 * 1.4;
      else pts += 22 * 1.4;
    }
    if (f.bankNplRatioPct != null) {
      count += 1.0;
      if (f.bankNplRatioPct <= 0.8) pts += 90 * 1.0;
      else if (f.bankNplRatioPct <= 1.5) pts += 72 * 1.0;
      else if (f.bankNplRatioPct <= 2.5) pts += 48 * 1.0;
      else pts += 20 * 1.0;
    }
    if (f.bankNetInterestMarginPct != null) {
      count += 0.8;
      if (f.bankNetInterestMarginPct >= 3.0) pts += 86 * 0.8;
      else if (f.bankNetInterestMarginPct >= 2.2) pts += 70 * 0.8;
      else if (f.bankNetInterestMarginPct >= 1.5) pts += 54 * 0.8;
      else pts += 36 * 0.8;
    }
    if (count === 0) return { score: null, ruleOf40: null, summary: 'Keine Finanz-Qualitätsdaten (ROE)' };
    const score = Math.round(clamp(pts / count, 12, 96));
    const summary =
      f.bankEfficiencyRatioPct != null
        ? score >= 78
          ? `Starke Bank-Qualität (Cost-Income ${f.bankEfficiencyRatioPct.toFixed(0)} % · ${
              f.bankRotcePct != null ? `ROTCE ${f.bankRotcePct.toFixed(1)} %` : `ROE ${f.roePct?.toFixed(1) ?? '–'} %`
            })`
          : score >= 58
          ? `Solide Bank-Profitabilität (Cost-Income ${f.bankEfficiencyRatioPct.toFixed(0)} %)`
          : `Belastete Bank-Effizienz oder Kreditrisiko (Cost-Income ${f.bankEfficiencyRatioPct.toFixed(0)} %)`
        : score >= 78
        ? 'Hohe Eigenkapitalrendite (ROE) & starke Ertragsqualität'
        : score >= 58
        ? 'Solide Profitabilität im Bank-/Versicherungssektor'
        : 'Unterdurchschnittliche Eigenkapitalrendite (ROE)';
    return { score, ruleOf40: null, summary };
  }

  // --- HIGH_GROWTH_TECH: SBC-Aware Rule of 40 + Gross Margin + Owner-Earnings FCF Margin + Dilution/Balance Sheet ---
  if (archetype.id === 'HIGH_GROWTH_TECH') {
    // When SEC EDGAR SBC data is available, blend 70% SBC-adjusted FCF margin with 30% headline FCF margin
    const effectiveFcfM =
      f.fcfMarginExSbcPct != null && f.fcfMarginPct != null
        ? f.fcfMarginExSbcPct * 0.7 + f.fcfMarginPct * 0.3
        : f.fcfMarginExSbcPct ?? f.fcfMarginPct;
    const effectiveR40 =
      f.revenueGrowthYoYPct != null && effectiveFcfM != null
        ? Number(((f.revenueGrowthForwardPct ?? f.revenueGrowthYoYPct) + effectiveFcfM).toFixed(1))
        : ruleOf40;

    if (effectiveR40 != null) {
      count += 2.2;
      if (effectiveR40 >= 55) pts += 96 * 2.2;
      else if (effectiveR40 >= 38) pts += 82 * 2.2;
      else if (effectiveR40 >= 22) pts += 58 * 2.2;
      else pts += 28 * 2.2;
    }
    if (f.grossMarginPct != null) {
      count += 2.0;
      if (f.grossMarginPct >= 72) pts += 94 * 2.0;
      else if (f.grossMarginPct >= 60) pts += 78 * 2.0;
      else if (f.grossMarginPct >= 45) pts += 56 * 2.0;
      else pts += 30 * 2.0;
    }
    if (effectiveFcfM != null) {
      count += 1.6;
      if (effectiveFcfM >= 22) pts += 94 * 1.6;
      else if (effectiveFcfM >= 10) pts += 78 * 1.6;
      else if (effectiveFcfM >= 0) pts += 58 * 1.6;
      else if (effectiveFcfM >= -10) pts += 38 * 1.6;
      else pts += 18 * 1.6;
    }
    if (f.shareDilutionYoYPct != null) {
      count += 1.2;
      if (f.shareDilutionYoYPct <= -1.5) pts += 92 * 1.2; // net buybacks!
      else if (f.shareDilutionYoYPct <= 1.0) pts += 74 * 1.2;
      else if (f.shareDilutionYoYPct <= 3.0) pts += 48 * 1.2;
      else pts += 22 * 1.2; // heavy dilution
    }
    if (f.debtToEquity != null) {
      count += 1.0;
      if (f.debtToEquity < 0) pts += 28 * 1.0;
      else if (f.debtToEquity < 0.4) pts += 90 * 1.0;
      else if (f.debtToEquity < 1.0) pts += 72 * 1.0;
      else pts += 40 * 1.0;
    }
    if (f.currentRatio != null) {
      count += 0.8;
      if (f.currentRatio >= 2.0) pts += 92 * 0.8;
      else if (f.currentRatio >= 1.3) pts += 74 * 0.8;
      else if (f.currentRatio >= 1.0) pts += 52 * 0.8;
      else pts += 28 * 0.8;
    }
    if (count === 0) return { score: null, ruleOf40, summary: 'Keine Qualitätsdaten' };
    const score = Math.round(clamp(pts / count, 12, 98));
    const summary =
      f.sbcPctOfRevenue != null && f.sbcPctOfRevenue >= 20 && score < 68
        ? `SBC-bereinigte Qualität belastet (SBC ${f.sbcPctOfRevenue.toFixed(0)} % v. Umsatz)`
        : score >= 78
        ? 'Starkes SaaS-/Tech-Profil (hohe Bruttomarge & Rule of 40)'
        : score >= 58
        ? 'Solide Unit-Economics & Cash-Runway'
        : 'Schwache Margen-, SBC- oder Rule-of-40-Balance';
    return { score, ruleOf40, summary };
  }

  // --- CYCLICAL: Balance Sheet Resilience first, then ROIC & Operating Margin ---
  if (archetype.id === 'CYCLICAL') {
    if (f.debtToEquity != null) {
      count += 2.0;
      if (f.debtToEquity < 0) pts += 20 * 2.0;
      else if (f.debtToEquity < 0.35) pts += 94 * 2.0;
      else if (f.debtToEquity < 0.8) pts += 76 * 2.0;
      else if (f.debtToEquity < 1.4) pts += 52 * 2.0;
      else pts += 24 * 2.0;
    }
    if (f.currentRatio != null) {
      count += 1.4;
      if (f.currentRatio >= 1.8) pts += 90 * 1.4;
      else if (f.currentRatio >= 1.2) pts += 72 * 1.4;
      else if (f.currentRatio >= 0.9) pts += 48 * 1.4;
      else pts += 24 * 1.4;
    }
    if (f.roicPct != null) {
      count += 1.6;
      if (f.roicPct >= 18) pts += 92 * 1.6;
      else if (f.roicPct >= 10) pts += 76 * 1.6;
      else if (f.roicPct >= 5) pts += 56 * 1.6;
      else pts += 26 * 1.6;
    }
    if (f.operatingMarginPct != null) {
      count += 1.4;
      if (f.operatingMarginPct >= 16) pts += 90 * 1.4;
      else if (f.operatingMarginPct >= 9) pts += 72 * 1.4;
      else if (f.operatingMarginPct >= 3) pts += 50 * 1.4;
      else pts += 22 * 1.4;
    }
    if (f.fcfMarginPct != null) {
      count += 1.0;
      if (f.fcfMarginPct >= 12) pts += 88 * 1.0;
      else if (f.fcfMarginPct >= 5) pts += 70 * 1.0;
      else if (f.fcfMarginPct >= 0) pts += 48 * 1.0;
      else pts += 22 * 1.0;
    }
    if (count === 0) return { score: null, ruleOf40: null, summary: 'Keine Qualitätsdaten' };
    const score = Math.round(clamp(pts / count, 10, 96));
    const summary =
      score >= 76
        ? 'Wetterfeste Zykliker-Bilanz & solide Kapitalrendite'
        : score >= 56
        ? 'Ausreichende Bilanzpuffer & zyklische Profitabilität'
        : 'Erhöhtes Bilanz- oder Margenrisiko im Abschwung';
    return { score, ruleOf40: null, summary };
  }

  // --- REIT_UTILITY: Operating Margin + ROE/ROIC + Utility-calibrated Debt/Equity (no Current Ratio / Gross Margin) ---
  if (archetype.id === 'REIT_UTILITY') {
    if (f.operatingMarginPct != null) {
      count += 2.0;
      if (f.operatingMarginPct >= 24) pts += 92 * 2.0;
      else if (f.operatingMarginPct >= 15) pts += 76 * 2.0;
      else if (f.operatingMarginPct >= 8) pts += 56 * 2.0;
      else pts += 24 * 2.0;
    }
    if (f.roePct != null) {
      count += 1.4;
      if (f.roePct >= 12) pts += 88 * 1.4;
      else if (f.roePct >= 8) pts += 72 * 1.4;
      else if (f.roePct >= 4) pts += 52 * 1.4;
      else pts += 24 * 1.4;
    }
    if (f.roicPct != null) {
      count += 1.2;
      if (f.roicPct >= 9) pts += 88 * 1.2;
      else if (f.roicPct >= 6) pts += 72 * 1.2;
      else if (f.roicPct >= 3) pts += 54 * 1.2;
      else pts += 26 * 1.2;
    }
    if (f.debtToEquity != null) {
      count += 1.2;
      // Regulated utilities & REITs carry structural asset-backed leverage
      if (f.debtToEquity < 0) pts += 22 * 1.2;
      else if (f.debtToEquity < 0.9) pts += 90 * 1.2;
      else if (f.debtToEquity < 1.6) pts += 76 * 1.2;
      else if (f.debtToEquity < 2.3) pts += 56 * 1.2;
      else if (f.debtToEquity < 3.2) pts += 36 * 1.2;
      else pts += 20 * 1.2;
    }
    if (count === 0) return { score: null, ruleOf40: null, summary: 'Keine Qualitätsdaten' };
    const score = Math.round(clamp(pts / count, 12, 95));
    const summary =
      score >= 76
        ? 'Stabile regulierte Margen & tragfähige Infrastruktur-Bilanz'
        : score >= 56
        ? 'Solide Versorger-/REIT-Ertragsstruktur'
        : 'Schwache Ertragskraft oder sehr hohe Verschuldung';
    return { score, ruleOf40: null, summary };
  }

  // --- QUALITY_COMPOUNDER & DEFENSIVE_INCOME: ROIC + Gross/Op/FCF Margins + Balance Sheet (no Rule of 40) ---
  if (f.roicPct != null) {
    count += 2.2;
    if (f.roicPct >= 25) pts += 96 * 2.2;
    else if (f.roicPct >= 15) pts += 82 * 2.2;
    else if (f.roicPct >= 8) pts += 62 * 2.2;
    else if (f.roicPct >= 0) pts += 40 * 2.2;
    else pts += 15 * 2.2;
  } else if (f.roePct != null) {
    count += 1.5;
    if (f.roePct >= 25) pts += 90 * 1.5;
    else if (f.roePct >= 15) pts += 76 * 1.5;
    else if (f.roePct >= 8) pts += 58 * 1.5;
    else if (f.roePct >= 0) pts += 38 * 1.5;
    else pts += 15 * 1.5;
  }

  if (f.grossMarginPct != null) {
    count += 1.3;
    if (f.grossMarginPct >= 65) pts += 92 * 1.3;
    else if (f.grossMarginPct >= 45) pts += 76 * 1.3;
    else if (f.grossMarginPct >= 28) pts += 58 * 1.3;
    else pts += 35 * 1.3;
  }

  if (f.fcfMarginPct != null) {
    count += 1.6;
    if (f.fcfMarginPct >= 25) pts += 94 * 1.6;
    else if (f.fcfMarginPct >= 15) pts += 78 * 1.6;
    else if (f.fcfMarginPct >= 6) pts += 58 * 1.6;
    else if (f.fcfMarginPct >= 0) pts += 40 * 1.6;
    else pts += 15 * 1.6;
  } else if (f.operatingMarginPct != null) {
    count += 1.4;
    if (f.operatingMarginPct >= 25) pts += 92 * 1.4;
    else if (f.operatingMarginPct >= 12) pts += 72 * 1.4;
    else if (f.operatingMarginPct >= 0) pts += 48 * 1.4;
    else pts += 18 * 1.4;
  }

  if (f.debtToEquity != null) {
    const w = archetype.id === 'DEFENSIVE_INCOME' ? 1.4 : 1.0;
    count += w;
    if (f.debtToEquity < 0) pts += 25 * w;
    else if (f.debtToEquity < 0.35) pts += 92 * w;
    else if (f.debtToEquity < 0.9) pts += 75 * w;
    else if (f.debtToEquity < 1.6) pts += 52 * w;
    else pts += 26 * w;
  }
  if (f.currentRatio != null) {
    count += 0.8;
    if (f.currentRatio >= 1.8) pts += 90 * 0.8;
    else if (f.currentRatio >= 1.2) pts += 72 * 0.8;
    else if (f.currentRatio >= 0.9) pts += 52 * 0.8;
    else pts += 28 * 0.8;
  }

  // Institutional quality & capital-discipline enrichments (Net Debt/EBITDA, Cash Conversion, Piotroski, Buybacks/Dilution)
  if (f.netDebtToEbitda != null) {
    count += 1.0;
    if (f.netDebtToEbitda < 0) pts += 94 * 1.0; // Net cash fortress
    else if (f.netDebtToEbitda < 1.5) pts += 80 * 1.0;
    else if (f.netDebtToEbitda < 3.0) pts += 58 * 1.0;
    else if (f.netDebtToEbitda < 4.2) pts += 36 * 1.0;
    else pts += 18 * 1.0;
  }
  if (f.cashConversionPct != null) {
    count += 0.8;
    if (f.cashConversionPct >= 90) pts += 90 * 0.8;
    else if (f.cashConversionPct >= 70) pts += 72 * 0.8;
    else if (f.cashConversionPct >= 55) pts += 52 * 0.8;
    else pts += 32 * 0.8;
  }
  if (f.piotroskiFScore != null) {
    count += 0.9;
    if (f.piotroskiFScore >= 7) pts += 90 * 0.9;
    else if (f.piotroskiFScore >= 5) pts += 70 * 0.9;
    else if (f.piotroskiFScore >= 3) pts += 45 * 0.9;
    else pts += 18 * 0.9;
  }
  if (f.shareDilutionYoYPct != null) {
    count += 0.9;
    if (f.shareDilutionYoYPct <= -1.5) pts += 92 * 0.9; // net share buybacks!
    else if (f.shareDilutionYoYPct <= 1.0) pts += 72 * 0.9;
    else if (f.shareDilutionYoYPct <= 3.0) pts += 48 * 0.9;
    else pts += 24 * 0.9;
  }

  if (count === 0) return { score: null, ruleOf40: null, summary: 'Keine Qualitätsdaten' };
  const score = Math.round(clamp(pts / count, 10, 98));
  const summary =
    score >= 78
      ? 'Herausragender Burggraben & starke Bilanzqualität'
      : score >= 58
      ? 'Solide Profitabilität & gesunde Kapitalstruktur'
      : 'Qualitäts- oder Bilanzrisiken (niedrige Margen / hohe Verschuldung)';
  return { score, ruleOf40: null, summary };
}

function scoreGrowth(
  f: SecurityFundamentals,
  archetype: StockArchetypeProfile
): { score: number | null; summary: string } {
  if (f.isEtf || archetype.id === 'ETF') return { score: null, summary: 'ETF (Indexwachstum)' };
  let pts = 0;
  let count = 0;

  const isMatureArchetype =
    archetype.id === 'FINANCIAL' ||
    archetype.id === 'REIT_UTILITY' ||
    archetype.id === 'DEFENSIVE_INCOME';

  // Blend Forward FY+1 Revenue Growth (60%) with TTM Revenue Growth (40%) when available
  const effectiveRevGrowth =
    f.revenueGrowthForwardPct != null && f.revenueGrowthYoYPct != null
      ? f.revenueGrowthForwardPct * 0.6 + f.revenueGrowthYoYPct * 0.4
      : f.revenueGrowthForwardPct ?? f.revenueGrowthYoYPct;

  if (effectiveRevGrowth != null) {
    const w = archetype.id === 'HIGH_GROWTH_TECH' ? 2.2 : 1.6;
    count += w;
    let gPts: number;
    if (isMatureArchetype) {
      // Steady 4–10% growth is strong for banks, insurers, utilities & staples
      gPts =
        effectiveRevGrowth >= 11
          ? 92
          : effectiveRevGrowth >= 5
          ? 78
          : effectiveRevGrowth >= 1
          ? 62
          : effectiveRevGrowth >= -3
          ? 44
          : 22;
    } else if (archetype.id === 'HIGH_GROWTH_TECH') {
      gPts =
        effectiveRevGrowth >= 32
          ? 96
          : effectiveRevGrowth >= 20
          ? 82
          : effectiveRevGrowth >= 12
          ? 64
          : effectiveRevGrowth >= 5
          ? 44
          : 20;
    } else {
      gPts =
        effectiveRevGrowth >= 28
          ? 95
          : effectiveRevGrowth >= 15
          ? 82
          : effectiveRevGrowth >= 7
          ? 66
          : effectiveRevGrowth >= 2
          ? 48
          : 20;
    }
    // Acceleration / deceleration adjustment vs. 5Y CAGR or TTM
    if (f.revenueGrowthForwardPct != null && f.revenueGrowthYoYPct != null) {
      const accel = f.revenueGrowthForwardPct - f.revenueGrowthYoYPct;
      if (accel >= 4) gPts = Math.min(98, gPts + 5);
      else if (archetype.id === 'HIGH_GROWTH_TECH' && accel <= -8) gPts = Math.max(15, gPts - 8);
    }
    pts += gPts * w;
  }

  if (f.epsGrowthYoYPct != null) {
    const w = archetype.id === 'HIGH_GROWTH_TECH' ? 0.8 : archetype.id === 'CYCLICAL' ? 0.9 : 1.4;
    count += w;
    if (archetype.id === 'CYCLICAL') {
      // Dampen extreme cyclical EPS surges (> 65%) to avoid rewarding peak-cycle spikes
      if (f.epsGrowthYoYPct > 65) pts += 58 * w;
      else if (f.epsGrowthYoYPct >= 15) pts += 78 * w;
      else if (f.epsGrowthYoYPct >= 0) pts += 60 * w;
      else if (f.epsGrowthYoYPct >= -15) pts += 40 * w;
      else pts += 22 * w;
    } else if (isMatureArchetype) {
      if (f.epsGrowthYoYPct >= 15) pts += 92 * w;
      else if (f.epsGrowthYoYPct >= 7) pts += 78 * w;
      else if (f.epsGrowthYoYPct >= 0) pts += 60 * w;
      else if (f.epsGrowthYoYPct >= -10) pts += 40 * w;
      else pts += 20 * w;
    } else {
      if (f.epsGrowthYoYPct >= 35) pts += 95 * w;
      else if (f.epsGrowthYoYPct >= 15) pts += 80 * w;
      else if (f.epsGrowthYoYPct >= 5) pts += 62 * w;
      else if (f.epsGrowthYoYPct >= -5) pts += 42 * w;
      else pts += 18 * w;
    }
  }

  // Operating leverage bonus (not applied to cyclical peak spikes)
  if (
    archetype.id !== 'CYCLICAL' &&
    f.revenueGrowthYoYPct != null &&
    f.epsGrowthYoYPct != null &&
    f.revenueGrowthYoYPct > 4 &&
    f.epsGrowthYoYPct > f.revenueGrowthYoYPct
  ) {
    pts += 10;
  }

  // SEC EDGAR ASC 606 Leading Growth Indicators (RPO & Deferred Revenue YoY)
  if (f.saasRpoGrowthYoYPct != null) {
    const w = archetype.id === 'HIGH_GROWTH_TECH' ? 1.3 : 0.8;
    count += w;
    if (f.saasRpoGrowthYoYPct >= 30) pts += 94 * w;
    else if (f.saasRpoGrowthYoYPct >= 20) pts += 80 * w;
    else if (f.saasRpoGrowthYoYPct >= 10) pts += 62 * w;
    else if (f.saasRpoGrowthYoYPct >= 0) pts += 42 * w;
    else pts += 18 * w;
  } else if (f.saasDeferredRevGrowthYoYPct != null) {
    const w = archetype.id === 'HIGH_GROWTH_TECH' ? 0.9 : 0.5;
    count += w;
    if (f.saasDeferredRevGrowthYoYPct >= 25) pts += 90 * w;
    else if (f.saasDeferredRevGrowthYoYPct >= 14) pts += 74 * w;
    else if (f.saasDeferredRevGrowthYoYPct >= 5) pts += 56 * w;
    else pts += 30 * w;
  }

  if (count === 0) return { score: null, summary: 'Keine Wachstumsdaten' };
  const score = Math.round(clamp(pts / count, 10, 98));
  const summary =
    archetype.id === 'CYCLICAL' && f.epsGrowthYoYPct != null && f.epsGrowthYoYPct > 65
      ? 'Starker TTM-Gewinnsprung — Zyklus-Spitzen-Effekt prüfen'
      : score >= 78
      ? isMatureArchetype
        ? 'Starkes, stetiges Ertragswachstum für diesen Sektor'
        : 'Starkes strukturelles Umsatz- & Gewinnwachstum'
      : score >= 55
      ? 'Moderates, nachhaltiges Wachstum'
      : 'Stagnierendes oder rückläufiges Wachstum';
  return { score, summary };
}

function scoreAnalyst(
  f: SecurityFundamentals,
  daysToEarnings: number | null
): { score: number | null; summary: string } {
  if (f.isEtf) return { score: null, summary: 'Keine Einzel-Analystenziele für ETFs' };
  if (!f.analystRating && f.targetUpsidePct == null) {
    return { score: null, summary: 'Kein Analystenkonsens verfügbar' };
  }

  // De-biased sell-side consensus: Wall Street averages ~65% "Buy" ratings with ~+15% target upside.
  // Standard "Buy" is therefore calibrated near neutral (55), "Hold" is a soft sell (42), and cap is 82.
  let s = 48;
  if (f.analystRating === 'StrongBuy') s = 64;
  else if (f.analystRating === 'Buy') s = 55;
  else if (f.analystRating === 'Hold') s = 42;
  else if (f.analystRating === 'Sell') s = 22;
  else if (f.analystRating === 'StrongSell') s = 10;

  if (f.targetUpsidePct != null) {
    if (f.targetUpsidePct >= 45) s += 10;
    else if (f.targetUpsidePct >= 25) s += 5;
    else if (f.targetUpsidePct >= 12) s += 1;
    else if (f.targetUpsidePct < -5) s -= 12;
    else if (f.targetUpsidePct < 3) s -= 6;
  }

  // Slight caution if earnings are imminent (< 10 days)
  if (daysToEarnings != null && daysToEarnings >= 0 && daysToEarnings <= 10) {
    s -= 5;
  }

  const finalScore = Math.round(clamp(s, 10, 82));
  const ratingMap: Record<string, string> = {
    StrongBuy: 'Strong Buy',
    Buy: 'Buy',
    Hold: 'Hold',
    Sell: 'Sell',
    StrongSell: 'Strong Sell',
  };
  const label = f.analystRating ? ratingMap[f.analystRating] : 'Konsens';
  const upsideTxt =
    f.targetUpsidePct != null
      ? ` (${f.targetUpsidePct >= 0 ? '+' : ''}${f.targetUpsidePct.toFixed(1)} % Kurspotenzial)`
      : '';
  return { score: finalScore, summary: `Wall-Street-Konsens: ${label}${upsideTxt}` };
}

function scoreRiskAndFit(
  t: WatchlistTechnicals,
  fit: WatchlistPortfolioFit,
  beta: number | null
): { score: number; summary: string } {
  let s = 50;
  if (t.vol1YPct != null) {
    if (t.vol1YPct <= 20) s += 12;
    else if (t.vol1YPct <= 32) s += 4;
    else if (t.vol1YPct > 55) s -= 16;
    else if (t.vol1YPct > 42) s -= 8;
  }
  if (t.sharpe1Y != null) {
    if (t.sharpe1Y >= 1.2) s += 12;
    else if (t.sharpe1Y >= 0.5) s += 5;
    else if (t.sharpe1Y < 0) s -= 10;
  }
  if (fit.portfolioCorrelation != null) {
    if (fit.portfolioCorrelation < 0.35) s += 10; // strong diversifier!
    else if (fit.portfolioCorrelation < 0.55) s += 3;
    else if (fit.portfolioCorrelation > 0.75) s -= 8; // high overlap with portfolio beta
  }
  if (fit.totalExistingExposurePct >= 5) s -= 12;
  else if (fit.totalExistingExposurePct >= 2) s -= 5;

  if (beta != null && beta > 1.8) s -= 6;

  const finalScore = Math.round(clamp(s, 15, 92));
  const summary =
    fit.portfolioCorrelation != null && fit.portfolioCorrelation < 0.4
      ? `Guter Diversifikator (Korrelation ${fit.portfolioCorrelation.toFixed(2)} zum Depot)`
      : fit.totalExistingExposurePct >= 2
      ? `Bereits ${fit.totalExistingExposurePct.toFixed(1)} % Exposure im Depot vorhanden`
      : t.vol1YPct != null && t.vol1YPct > 45
      ? `Erhöhte Volatilität (${t.vol1YPct.toFixed(0)} % p.a.) — kleinere Tranchen sinnvoll`
      : 'Ausgewogenes Risiko- & Depot-Profil';
  return { score: finalScore, summary };
}

function mapScoreToRecommendation(score: number): {
  tier: RecommendationTier;
  label: string;
} {
  if (score >= 78) return { tier: 'STRONG_BUY', label: 'Starker Kauf' };
  if (score >= 68) return { tier: 'BUY', label: 'Kauf' };
  if (score >= 48) return { tier: 'HOLD', label: 'Beobachten' };
  if (score >= 36) return { tier: 'CAUTION', label: 'Abwarten' };
  return { tier: 'AVOID', label: 'Meiden' };
}

/**
 * Evaluates an entire Watchlist (all securities in the selected watchlist) with institutional
 * 6-pillar technical, fundamental, Wall Street analyst, and portfolio-fit analysis.
 * Automatically recalculates cleanly whenever live quotes or fundamentals update.
 */
export function evaluateWatchlist(
  snapshot: PortfolioSnapshot,
  securityUuids: string[],
  fundamentalsMap: Record<string, SecurityFundamentals>,
  liveEtfCache?: Record<string, LiveEtfData>
): WatchlistEvaluation[] {
  const secByUuid = new Map(snapshot.client.securities.map((s) => [s.uuid, s]));
  const holdingByUuid = new Map(snapshot.holdings.map((h) => [h.security.uuid, h]));
  const holdingByIsin = new Map(
    snapshot.holdings
      .filter((h) => h.security.isin)
      .map((h) => [h.security.isin!.trim().toUpperCase(), h])
  );

  // Portfolio 1Y summary + UN-downsampled 3Y daily TTWROR index for weekly correlation
  const perf1Y = snapshot.getPerformance('1Y');
  const totalPortfolioValue = Math.max(1, perf1Y.totalValue);
  const benchmarkRet12MPct = Number.isFinite(perf1Y.ttwrorPct) ? perf1Y.ttwrorPct : null;
  const portfolioDailyIndex = snapshot.getDailyTtwrorIndex('3Y');
  const asOfEpochDay = isoToEpochDay(snapshot.asOfDate);

  // Indirect ETF overlap via Look-Through engine
  const ltReport = computeLookThroughReport(
    snapshot.holdings,
    snapshot.accounts,
    {},
    liveEtfCache
  );
  const overlapByCanonical = new Map(
    ltReport.overlaps.map((o) => [o.company.toUpperCase(), o])
  );

  const nowMs = Date.now();
  const evaluations: WatchlistEvaluation[] = [];

  for (const uuid of securityUuids) {
    const sec = secByUuid.get(uuid);
    if (!sec) continue;

    const fKey = getFundamentalsKey(sec);
    const rawFund = fundamentalsMap[fKey] ?? null;
    const isEtf =
      rawFund?.isEtf ||
      /\b(ETF|UCITS|MSCI|FTSE|STOXX|S&P 500|NASDAQ-100)\b/i.test(sec.name);

    const technicals = computeTechnicals(sec, benchmarkRet12MPct, asOfEpochDay);

    // Live-adjust targetUpsidePct when quote currency matches listing currency and price moved!
    let fund = rawFund;
    if (
      rawFund &&
      rawFund.targetPrice1Y != null &&
      technicals.currentPrice > 0 &&
      rawFund.currency === sec.currencyCode.toUpperCase()
    ) {
      const liveUpside = ((rawFund.targetPrice1Y - technicals.currentPrice) / technicals.currentPrice) * 100;
      fund = { ...rawFund, targetUpsidePct: Number(liveUpside.toFixed(1)) };
    }

    // Portfolio overlap & correlation
    const directHolding =
      holdingByUuid.get(sec.uuid) ??
      (sec.isin ? holdingByIsin.get(sec.isin.trim().toUpperCase()) : undefined);
    const alreadyOwnedDirectPct = directHolding
      ? (directHolding.marketValue / totalPortfolioValue) * 100
      : 0;

    const canonical = canonicalizeCompanyName(sec.name, sec.isin).toUpperCase();
    const ltMatch = overlapByCanonical.get(canonical);
    // Use totalPortfolioValue as consistent denominator for BOTH direct and indirect exposure %
    const directEur = directHolding ? directHolding.marketValue : 0;
    const indirectEur = ltMatch ? ltMatch.indirectValue : 0;
    const totalExistingExposureEur = directEur + indirectEur;
    const alreadyOwnedIndirectEtfPct = (indirectEur / totalPortfolioValue) * 100;
    const totalExistingExposurePct = alreadyOwnedDirectPct + alreadyOwnedIndirectEtfPct;
    const indirectSources = ltMatch ? ltMatch.sources : [];

    const portfolioCorrelation = computePortfolioCorrelation(sec, portfolioDailyIndex);

    // Volatility-adjusted (Risk-Parity) incremental target position sizing (subtracts full existing exposure!)
    const vol = technicals.vol1YPct ?? (isEtf ? 18 : 35);
    const rawTargetWeight = isEtf
      ? clamp((18 / Math.max(12, vol)) * 8, 4, 15)
      : clamp((22 / Math.max(15, vol)) * 3.5, 1.5, 5.5);
    const remainingCapacityWeight = Math.max(
      0,
      Number((rawTargetWeight - totalExistingExposurePct).toFixed(1))
    );
    const recommendedWeightPct = remainingCapacityWeight;
    const recommendedAmountEur = (recommendedWeightPct / 100) * totalPortfolioValue;

    // Days to next earnings release
    let daysToEarnings: number | null = null;
    if (fund?.nextEarningsDate) {
      const diffDays = Math.round((Date.parse(`${fund.nextEarningsDate}T12:00:00Z`) - nowMs) / 86_400_000);
      if (diffDays >= -1 && diffDays <= 180) daysToEarnings = diffDays;
    }

    const tranchesNote =
      daysToEarnings != null && daysToEarnings >= 0 && daysToEarnings <= 14
        ? `Earnings in ${daysToEarnings} Tagen (${fund?.nextEarningsDate}) — Ersttranche abwarten oder max. 1/3 vor Zahlen`
        : vol > 40
        ? 'Hohe Schwankung: Einstieg in 3 gestaffelten Tranchen (z. B. monatlich oder an SMA 50/200)'
        : 'Gestaffelter Einstieg in 2 Tranchen (50 % direkt, 50 % bei Pullback)';

    const portfolioFit: WatchlistPortfolioFit = {
      alreadyOwnedDirectPct,
      alreadyOwnedIndirectEtfPct,
      totalExistingExposurePct,
      totalExistingExposureEur,
      indirectSources,
      portfolioCorrelation,
      recommendedWeightPct,
      recommendedAmountEur,
      tranchesNote,
    };

    // Resolve Valuation Archetype (Financial, High-Growth Tech, Quality Compounder, Cyclical, Utility/REIT, Defensive, ETF, Crypto)
    const archetype = classifyStockArchetype(fund, sec.name, isEtf);
    const pw = archetype.pillarWeights;

    // 6 Pillars (archetype-aware scoring & pillar weights)
    const pTech = scoreTechnicals(technicals);
    const pVal =
      fund && archetype.id !== 'CRYPTO'
        ? scoreValuation(fund, archetype)
        : {
            score: null,
            summary:
              archetype.id === 'CRYPTO'
                ? 'Keine Fundamentalbewertung (Krypto)'
                : 'Fundamentaldaten noch nicht geladen',
            financialPbToJustified: null,
          };
    const pQual =
      fund && archetype.id !== 'CRYPTO'
        ? scoreQuality(fund, archetype)
        : {
            score: null,
            ruleOf40: null,
            summary:
              archetype.id === 'CRYPTO'
                ? 'Keine Bilanzdaten (Krypto)'
                : 'Fundamentaldaten noch nicht geladen',
          };
    const pGrowth =
      fund && archetype.id !== 'CRYPTO'
        ? scoreGrowth(fund, archetype)
        : {
            score: null,
            summary:
              archetype.id === 'CRYPTO'
                ? 'Kein Umsatzwachstum (Krypto)'
                : 'Fundamentaldaten noch nicht geladen',
          };
    const pAnalyst =
      fund && archetype.id !== 'CRYPTO'
        ? scoreAnalyst(fund, daysToEarnings)
        : {
            score: null,
            summary:
              archetype.id === 'CRYPTO'
                ? 'Kein Aktien-Analystenkonsens'
                : 'Analystendaten noch nicht geladen',
          };
    const pRisk = scoreRiskAndFit(technicals, portfolioFit, fund?.beta ?? null);

    const pillars: PillarScore[] = [
      { id: 'valuation', label: 'Bewertung', score: pVal.score, weight: pw.valuation, summary: pVal.summary },
      { id: 'quality', label: 'Qualität & Moat', score: pQual.score, weight: pw.quality, summary: pQual.summary },
      { id: 'technical', label: 'Technik & Timing', score: pTech.score, weight: pw.technical, summary: pTech.summary },
      { id: 'growth', label: 'Wachstum', score: pGrowth.score, weight: pw.growth, summary: pGrowth.summary },
      { id: 'analyst', label: 'Analysten', score: pAnalyst.score, weight: pw.analyst, summary: pAnalyst.summary },
      { id: 'riskFit', label: 'Risiko & Depot-Fit', score: pRisk.score, weight: pw.riskFit, summary: pRisk.summary },
    ];

    // Weighted composite score across all available pillars.
    // Guard: if fundamentals are missing for a single stock (non-ETF, non-Crypto),
    // shrink gently toward neutral (50) and cap verdict at HOLD so a purely technical spike
    // never triggers a false "Starker Kauf" claiming strong valuation/quality!
    let weightedSum = 0;
    let weightSum = 0;
    for (const p of pillars) {
      if (p.score != null && p.weight > 0) {
        weightedSum += p.score * p.weight;
        weightSum += p.weight;
      }
    }
    const missingFundamentalsOnStock = !fund && !isEtf && archetype.id !== 'CRYPTO';
    let compositeScore = weightSum > 0 ? Math.round(weightedSum / weightSum) : 50;
    if (missingFundamentalsOnStock && weightSum < 0.5) {
      const neutralPriorWeight = (1 - weightSum) * 0.5;
      compositeScore = Math.round(
        (weightedSum + 50 * neutralPriorWeight) / (weightSum + neutralPriorWeight)
      );
    }
    let { tier, label } = mapScoreToRecommendation(compositeScore);
    if (missingFundamentalsOnStock && (tier === 'STRONG_BUY' || tier === 'BUY')) {
      tier = 'HOLD';
      label = 'Nur Technik';
    }

    // Institutional Forensic Gates (non-compensatory red flags), Reverse-DCF Implied Growth & Data Confidence
    const impliedGrowth5YPct = computeReverseDcfImpliedGrowth5Y(fund, archetype.id);
    const forensicFlags = evaluateForensicGates(fund, archetype);
    const hasDangerGate = forensicFlags.some((fl) => fl.severity === 'danger');
    let cappedByForensicGate = false;
    if (hasDangerGate && (tier === 'STRONG_BUY' || tier === 'BUY' || tier === 'HOLD')) {
      tier = 'CAUTION';
      label = 'Red Flag';
      cappedByForensicGate = true;
    }
    const dataConf = computeDataConfidence(fund, technicals, archetype);

    // Conjunctive Institutional Conviction Gates (prevents linear-average buy inflation!)
    // A real BUY requires passing ALL core pillars simultaneously (Valuation, Quality, Trend, Growth, Confidence).
    let convictionGateReason: string | null = null;
    const isSingleStock = !isEtf && archetype.id !== 'CRYPTO' && !missingFundamentalsOnStock;
    const isMatureSector =
      archetype.id === 'FINANCIAL' ||
      archetype.id === 'REIT_UTILITY' ||
      archetype.id === 'DEFENSIVE_INCOME';

    if (isSingleStock && (tier === 'STRONG_BUY' || tier === 'BUY')) {
      const valScore = pVal.score;
      const qualScore = pQual.score;
      const techScore = pTech.score;
      const growthScore = pGrowth.score;
      const extremeReverseDcf =
        impliedGrowth5YPct != null &&
        impliedGrowth5YPct >= 22 &&
        (fund?.revenueCagr5YPct == null || impliedGrowth5YPct > fund.revenueCagr5YPct + 10);

      // 1) Hard BUY Gates (if failed -> capped at HOLD with transparent diagnostic label!)
      if (valScore == null || valScore < 56 || extremeReverseDcf) {
        tier = 'HOLD';
        label = 'Zu teuer';
        convictionGateReason =
          extremeReverseDcf && impliedGrowth5YPct != null
            ? `Reverse DCF preist +${impliedGrowth5YPct.toFixed(1)} % p.a. 5J-Wachstum ein (kaum Sicherheitsmarge)`
            : `Bewertung (${valScore ?? '–'}/100) bietet zu wenig Sicherheitsmarge gegenüber einem Welt-ETF`;
      } else if (qualScore == null || qualScore < 58) {
        tier = 'HOLD';
        label = 'Qualität schwach';
        convictionGateReason = `Qualität & Bilanz (${qualScore ?? '–'}/100) unter der institutionellen Kauf-Hürde (≥ 58)`;
      } else if (techScore < 46) {
        tier = 'HOLD';
        label = 'Abwärtstrend';
        convictionGateReason = `Charttechnik im Abwärtstrend (${techScore}/100) — Bodenbildung abwarten statt ins fallende Messer zu greifen`;
      } else if (growthScore != null && growthScore < (isMatureSector ? 44 : 50)) {
        tier = 'HOLD';
        label = 'Wachstum schwach';
        convictionGateReason = `Ertrags-/Umsatzdynamik (${growthScore}/100) unter Kauf-Mindesthürde`;
      } else if (dataConf.pct < 55) {
        tier = 'HOLD';
        label = 'Daten begrenzt';
        convictionGateReason = `Daten-Konfidenz nur ${dataConf.pct} % (Mindeststandard für Kauf: 55 %)`;
      } else if (forensicFlags.length >= 2) {
        tier = 'HOLD';
        label = 'Prüfhinweise';
        convictionGateReason = `${forensicFlags.length} aktive Forensik-Warnhinweise blockieren eine Kaufempfehlung`;
      } else if (tier === 'STRONG_BUY') {
        // 2) Stricter STRONG_BUY Gates (top-conviction elite tier only!)
        if (
          valScore < 68 ||
          qualScore < 70 ||
          techScore < 58 ||
          (growthScore != null && growthScore < (isMatureSector ? 55 : 62)) ||
          dataConf.pct < 72 ||
          forensicFlags.length > 0
        ) {
          tier = 'BUY';
          label = 'Kauf';
        }
      }
    }

    // Build archetype-consistent Bull Case & Bear Case (never citing N/A metrics!)
    const bullPoints: string[] = [];
    const bearPoints: string[] = [];
    const archId = archetype.id;

    if (fund && archId !== 'ETF' && archId !== 'CRYPTO') {
      // --- Archetype-specific Quality / Moat Bull Points ---
      if (archId === 'FINANCIAL') {
        if (fund.roePct != null && fund.roePct >= 13) {
          bullPoints.push(
            `Starke Eigenkapitalrendite (ROE ${fund.roePct.toFixed(1)} %) — überdurchschnittliche Profitabilität im Finanzsektor.`
          );
        }
        if (pVal.financialPbToJustified && pVal.financialPbToJustified.pbToJustified <= 0.95 && fund.pbRatio != null) {
          bullPoints.push(
            `Attraktives KBV (${fund.pbRatio.toFixed(2)}x) relativ zum ROE (faires KBV ~${pVal.financialPbToJustified.justifiedPb.toFixed(1)}x).`
          );
        }
        if (fund.dividendYieldPct != null && fund.dividendYieldPct >= 3.0 && fund.dividendYieldPct <= 7.5) {
          bullPoints.push(
            `Solide Ausschüttung (${fund.dividendYieldPct.toFixed(1)} % Dividendenrendite).`
          );
        }
      } else {
        if (isMetricApplicable(archId, 'roicPct') && fund.roicPct != null && fund.roicPct >= 18) {
          bullPoints.push(
            `Starker Burggraben (Moat): ROIC von ${fund.roicPct.toFixed(1)} % zeigt außergewöhnliche Kapitaleffizienz.`
          );
        } else if (isMetricApplicable(archId, 'roePct') && fund.roePct != null && fund.roePct >= 22) {
          bullPoints.push(`Hohe Eigenkapitalrendite (ROE ${fund.roePct.toFixed(1)} %).`);
        }

        if (isMetricApplicable(archId, 'pegRatio') && fund.pegRatio != null && fund.pegRatio > 0 && fund.pegRatio < 1.2) {
          bullPoints.push(
            `Attraktives GARP-Profil: PEG-Ratio ${fund.pegRatio.toFixed(2)} (KGV ${
              fund.peTtm != null ? fund.peTtm.toFixed(1) : '–'
            }x im Verhältnis zum Gewinnwachstum günstig).`
          );
        } else if (isMetricApplicable(archId, 'fcfYieldPct') && fund.fcfYieldPct != null && fund.fcfYieldPct >= 4.5) {
          bullPoints.push(
            `Hohe Free-Cashflow-Rendite von ${fund.fcfYieldPct.toFixed(1)} % (starke Innenfinanzierungskraft).`
          );
        } else if (
          (archId === 'REIT_UTILITY' || archId === 'DEFENSIVE_INCOME') &&
          fund.dividendYieldPct != null &&
          fund.dividendYieldPct >= 3.2 &&
          fund.dividendYieldPct <= 7.5
        ) {
          bullPoints.push(
            `Attraktive Ausschüttungsrendite (${fund.dividendYieldPct.toFixed(1)} % Dividende).`
          );
        }
      }

      // Rule of 40 ONLY for HIGH_GROWTH_TECH
      if (archId === 'HIGH_GROWTH_TECH' && pQual.ruleOf40 != null && pQual.ruleOf40 >= 40) {
        bullPoints.push(
          `Rule of 40 erfüllt (${pQual.ruleOf40.toFixed(0)} Pkt.: Umsatzwachstum ${fund.revenueGrowthYoYPct?.toFixed(
            1
          )} % + FCF-Marge ${fund.fcfMarginPct?.toFixed(1)} %).`
        );
      } else if (
        isMetricApplicable(archId, 'revenueGrowthYoYPct') &&
        fund.revenueGrowthYoYPct != null &&
        fund.revenueGrowthYoYPct >= (archId === 'FINANCIAL' || archId === 'REIT_UTILITY' || archId === 'DEFENSIVE_INCOME' ? 8 : 15)
      ) {
        bullPoints.push(
          `Dynamisches Umsatzwachstum (+${fund.revenueGrowthYoYPct.toFixed(1)} % YoY${
            archId !== 'CYCLICAL' && fund.epsGrowthYoYPct != null && fund.epsGrowthYoYPct > 15
              ? `, EPS +${fund.epsGrowthYoYPct.toFixed(1)} %`
              : ''
          }).`
        );
      }

      if (
        isMetricApplicable(archId, 'debtToEquity') &&
        isMetricApplicable(archId, 'currentRatio') &&
        fund.debtToEquity != null &&
        fund.debtToEquity >= 0 &&
        fund.debtToEquity < 0.35 &&
        (fund.currentRatio ?? 0) >= 1.5
      ) {
        bullPoints.push(
          `Sehr robuste Bilanz (Debt/Equity ${fund.debtToEquity.toFixed(2)}, Current Ratio ${fund.currentRatio?.toFixed(
            2
          )}).`
        );
      }

      if (fund.targetUpsidePct != null && fund.targetUpsidePct >= 15) {
        bullPoints.push(
          `Wall-Street-Konsens positiv (${fund.analystRating === 'StrongBuy' ? 'Strong Buy' : fund.analystRating || 'Buy'}): Kursziel Ø ${fund.targetPrice1Y?.toFixed(
            2
          )} ${fund.currency} (+${fund.targetUpsidePct.toFixed(1)} % Potenzial).`
        );
      }

      // --- Archetype-consistent Fundamental Bear Points ---
      // Cyclical Peak-Earnings Trap warning
      if (
        archId === 'CYCLICAL' &&
        fund.peTtm != null &&
        fund.peTtm > 0 &&
        fund.peTtm < 7 &&
        ((fund.epsGrowthYoYPct != null && fund.epsGrowthYoYPct > 35) ||
          (fund.revenueGrowthYoYPct != null && fund.revenueGrowthYoYPct > 25))
      ) {
        bearPoints.push(
          `Zyklus-Hoch-Risiko: Sehr niedriges TTM-KGV (${fund.peTtm.toFixed(1)}x) bei sprunghaftem Gewinnwachstum — bei Zyklikern oft Warnsignal nahe dem Gewinn-Peak.`
        );
      }

      // Financial overpriced P/B vs ROE warning
      if (
        archId === 'FINANCIAL' &&
        pVal.financialPbToJustified &&
        pVal.financialPbToJustified.pbToJustified > 1.35 &&
        fund.pbRatio != null
      ) {
        bearPoints.push(
          `KBV-Aufschlag: KBV ${fund.pbRatio.toFixed(2)}x liegt deutlich über dem ROE-gerechtfertigten Niveau (~${pVal.financialPbToJustified.justifiedPb.toFixed(1)}x).`
        );
      }

      // Unprofitable GAAP check: soften for HIGH_GROWTH_TECH if Rule of 40 >= 40 & positive FCF
      if (fund.netMarginPct != null && fund.netMarginPct < 0) {
        if (archId === 'HIGH_GROWTH_TECH' && (pQual.ruleOf40 ?? 0) >= 40 && (fund.fcfMarginPct ?? 0) >= 5) {
          bearPoints.push(
            `GAAP-Nettomarge noch negativ (${fund.netMarginPct.toFixed(1)} %, trotz positivem FCF) — Stock-Based Compensation & Zins-Sensitivität im Blick behalten.`
          );
        } else {
          bearPoints.push(
            `Auf GAAP-Basis noch unprofitabel (Nettomarge ${fund.netMarginPct.toFixed(1)} %${
              isMetricApplicable(archId, 'operatingMarginPct') && fund.operatingMarginPct != null
                ? `, op. Marge ${fund.operatingMarginPct.toFixed(1)} %`
                : ''
            }) — stark zins- und wachstumssensitiv.`
          );
        }
      }

      if (
        archId !== 'HIGH_GROWTH_TECH' &&
        isMetricApplicable(archId, 'peTtm') &&
        fund.peTtm != null &&
        fund.peTtm > (archId === 'FINANCIAL' ? 20 : 45) &&
        (fund.pegRatio == null || fund.pegRatio > 1.8)
      ) {
        bearPoints.push(`Hohes KGV (${fund.peTtm.toFixed(1)}x) — wenig Sicherheitsmarge bei Wachstumsdelle.`);
      } else if (
        isMetricApplicable(archId, 'psRatio') &&
        fund.psRatio != null &&
        fund.psRatio > (archId === 'HIGH_GROWTH_TECH' ? 16 : 12)
      ) {
        bearPoints.push(`Anspruchsvolles KUV (${fund.psRatio.toFixed(1)}x Umsatz) preist viel Zukunft ein.`);
      }

      // Debt/Equity bear point: NEVER emitted for FINANCIAL; higher threshold (2.4) for REIT_UTILITY!
      if (isMetricApplicable(archId, 'debtToEquity') && fund.debtToEquity != null) {
        const debtWarnThreshold = archId === 'REIT_UTILITY' ? 2.4 : 1.2;
        if (fund.debtToEquity < 0) {
          bearPoints.push(
            `Negatives Eigenkapital (Debt/Equity ${fund.debtToEquity.toFixed(2)}) — erhöhte bilanzielle Hebelwirkung genau prüfen.`
          );
        } else if (fund.debtToEquity > debtWarnThreshold) {
          bearPoints.push(
            `Erhöhte Verschuldung (Debt/Equity ${fund.debtToEquity.toFixed(2)}) schränkt Flexibilität ein.`
          );
        }
      }

      // Revenue growth bear point: mature sectors only warn when actually shrinking (< -1%)
      const revWarnThreshold =
        archId === 'FINANCIAL' || archId === 'REIT_UTILITY' || archId === 'DEFENSIVE_INCOME'
          ? -1
          : archId === 'HIGH_GROWTH_TECH'
          ? 10
          : 3;
      if (fund.revenueGrowthYoYPct != null && fund.revenueGrowthYoYPct < revWarnThreshold) {
        bearPoints.push(
          archId === 'HIGH_GROWTH_TECH'
            ? `Abkühlendes Umsatzwachstum (${fund.revenueGrowthYoYPct.toFixed(1)} % YoY) für einen High-Growth-Titel — Multiple-Kompressions-Risiko.`
            : `Schwaches/negatives Umsatzwachstum (${fund.revenueGrowthYoYPct.toFixed(1)} % YoY) — Turnaround-Risiko.`
        );
      }

      if (daysToEarnings != null && daysToEarnings >= 0 && daysToEarnings <= 14) {
        bearPoints.push(
          `Event-Risiko: Nächste Quartalszahlen bereits in ${daysToEarnings} Tagen (${fund.nextEarningsDate}) — erhöhtes Kurslücken-Risiko!`
        );
      }

      // Institutional Bull Points from newly integrated SEC EDGAR & Forensic signals
      if (fund.shareDilutionYoYPct != null && fund.shareDilutionYoYPct <= -1.5) {
        bullPoints.push(
          `Aktionärsfreundliche Rückkäufe: Aktienanzahl sank um ${Math.abs(fund.shareDilutionYoYPct).toFixed(1)} % YoY (SEC 10-K).`
        );
      }
      if (archId !== 'FINANCIAL' && fund.netDebtToEbitda != null && fund.netDebtToEbitda < -0.3) {
        bullPoints.push(
          `Netto-Cash-Bilanz (Net Debt/EBITDA ${fund.netDebtToEbitda.toFixed(1)}x) — mehr Liquidität als Finanzschulden.`
        );
      }
      if (fund.piotroskiFScore != null && fund.piotroskiFScore >= 8) {
        bullPoints.push(
          `Exzellente Bilanzdynamik: Piotroski F-Score ${fund.piotroskiFScore}/9 bestätigt steigende operative Qualität.`
        );
      }
      if (fund.saasRpoGrowthYoYPct != null && fund.saasRpoGrowthYoYPct >= 20) {
        bullPoints.push(
          `Starker SaaS-Auftragsbestand (RPO): +${fund.saasRpoGrowthYoYPct.toFixed(1)} % YoY laut SEC 10-Q/10-K — klarer Frühindikator für künftiges Umsatzwachstum.`
        );
      } else if (
        fund.saasRpoGrowthYoYPct != null &&
        fund.saasRpoGrowthYoYPct < 5 &&
        (fund.revenueGrowthYoYPct ?? 0) > 12
      ) {
        bearPoints.push(
          `Abkühlender RPO-Auftragsbestand (${fund.saasRpoGrowthYoYPct >= 0 ? '+' : ''}${fund.saasRpoGrowthYoYPct.toFixed(1)} % YoY vs. Umsatz +${fund.revenueGrowthYoYPct?.toFixed(1)} %) — Wachstum könnte sich verlangsamen.`
        );
      }

      // Mirror severe/forensic flags into Bear Case so Thesis tab & Forensic Gates stay 100% consistent
      for (const fl of forensicFlags) {
        if (!bearPoints.some((b) => b.includes(fl.title.slice(0, 18)))) {
          bearPoints.push(`${fl.title}: ${fl.detail}`);
        }
      }
    }

    // Technical Bull & Bear points
    if (technicals.trendRegime === 'uptrend_pullback') {
      bullPoints.push(
        `Attraktives Einstiegs-Timing: Rücksetzer unter die 50-Tage-Linie bei intaktem Langfrist-Aufwärtstrend (über SMA 200).`
      );
    } else if (technicals.trendRegime === 'strong_uptrend') {
      bullPoints.push(
        `Technisch sauberer Aufwärtstrend (Kurs über SMA 50 & SMA 200${
          technicals.recentGoldenCross ? ', frisches Golden Cross!' : ''
        }).`
      );
    }
    if (technicals.rsi14 != null && technicals.rsi14 < 35) {
      bullPoints.push(`RSI-14 bei ${technicals.rsi14.toFixed(0)} signalisiert kurzfristig überverkaufte Einstiegszone.`);
    }
    if (technicals.relStrength12MPct != null && technicals.relStrength12MPct > 12) {
      bullPoints.push(`Starke Relative Stärke (+${technicals.relStrength12MPct.toFixed(1)} %-Pkt. Outperformance vs. Depot auf 1J).`);
    }
    if (portfolioFit.portfolioCorrelation != null && portfolioFit.portfolioCorrelation < 0.4) {
      bullPoints.push(
        `Echter Diversifikator: Niedrige Korrelation (${portfolioFit.portfolioCorrelation.toFixed(2)}) zu deinem bestehenden Depot.`
      );
    }

    if (technicals.trendRegime === 'downtrend') {
      bearPoints.push(
        `Schwache Charttechnik: Kurs unter 50- und 200-Tage-Linie (${technicals.distSma200Pct?.toFixed(
          1
        )} % vs. SMA 200) — nicht ins fallende Messer greifen.`
      );
    }
    if (technicals.rsi14 != null && technicals.rsi14 > 70) {
      bearPoints.push(`Kurzfristig überkauft (RSI-14: ${technicals.rsi14.toFixed(0)}) — Rücksetzer für besseren Einstieg abwarten.`);
    }
    if (technicals.vol1YPct != null && technicals.vol1YPct > 42) {
      bearPoints.push(
        `Hohe Schwankungsbreite (${technicals.vol1YPct.toFixed(0)} % Vola p.a., Max DD 1J: ${technicals.maxDrawdown1YPct?.toFixed(
          1
        )} %).`
      );
    }
    if (portfolioFit.totalExistingExposurePct >= 1.5) {
      bearPoints.push(
        `Depot-Überschneidung: Bereits ${portfolioFit.totalExistingExposurePct.toFixed(1)} % Exposure (${
          portfolioFit.alreadyOwnedDirectPct > 0.1 ? `Direkt ${portfolioFit.alreadyOwnedDirectPct.toFixed(1)} %` : ''
        }${
          portfolioFit.alreadyOwnedDirectPct > 0.1 && portfolioFit.alreadyOwnedIndirectEtfPct > 0.1 ? ' + ' : ''
        }${
          portfolioFit.alreadyOwnedIndirectEtfPct > 0.1 ? `ETFs ${portfolioFit.alreadyOwnedIndirectEtfPct.toFixed(1)} %` : ''
        }).`
      );
    }

    if (missingFundamentalsOnStock) {
      bearPoints.unshift(
        'Keine Fundamentaldaten geladen (Bewertung, Bilanz & Analystenziele fehlen) — kein vollwertiges Kaufurteil möglich.'
      );
    }

    if (bullPoints.length === 0) {
      bullPoints.push('Beobachtungsposition mit potenzieller Turnaround- oder Bewertungs-Optionalität.');
    }
    if (bearPoints.length === 0) {
      bearPoints.push('Allgemeines Markt- und Sektorrisiko berücksichtigen; Positionsgröße diszipliniert begrenzen.');
    }

    // Concrete Entry Strategy
    let entryStrategy = '';
    if (missingFundamentalsOnStock) {
      entryStrategy = `Technik-Profil berechnet, aber Fundamentaldaten (KGV, Qualität, Analysten) fehlen noch. Erst Fundamentaldaten laden oder manuell prüfen, bevor eine Kaufentscheidung getroffen wird. Zielgröße laut Volatilität: ~${recommendedWeightPct.toFixed(
        1
      )} %.`;
    } else if (tier === 'STRONG_BUY' || tier === 'BUY') {
      const limitHint =
        technicals.rsi14 != null && technicals.rsi14 > 65 && technicals.sma20
          ? `Nicht dem Spike hinterherlaufen — erste Tranche limitiert nahe SMA 20 (${technicals.sma20.toFixed(
              2
            )} ${sec.currencyCode}). `
          : technicals.sma50 && technicals.currentPrice > technicals.sma50
          ? `Erste Tranche am aktuellen Niveau möglich, zweite Tranche bei Rücksetzer an SMA 50 (${technicals.sma50.toFixed(
              2
            )} ${sec.currencyCode}). `
          : '';
      entryStrategy = `${limitHint}Volatilitäts-adjustierte Zielgröße: ~${recommendedWeightPct.toFixed(
        1
      )} % des Depots. ${tranchesNote}.`;
    } else if (tier === 'HOLD') {
      const watchTrigger = technicals.sma200
        ? `Auf Ausbruch über SMA 200 (${technicals.sma200.toFixed(2)} ${sec.currencyCode}) oder Bewertungspullback warten.`
        : 'Kein akuter Handlungsdruck — auf günstigeres Chance-Risiko-Verhältnis warten.';
      entryStrategy = `${watchTrigger} ${tranchesNote}.`;
    } else {
      entryStrategy = `Aktuell kein Neukauf empfohlen. Erst bei fundamentaler Verbesserung (Margen/Wachstum) oder nachhaltiger Trendwende über SMA 50/200 neu bewerten.`;
    }

    // Concise 1-sentence Executive CIO Verdict (archetype-aware)
    const archTag = archetype.id !== 'ETF' && archetype.id !== 'CRYPTO' ? ` · ${archetype.shortLabel}` : '';
    const executiveSummary = missingFundamentalsOnStock
      ? `Nur Technik & Depot-Fit (${compositeScore}/100${archTag}): Fundamentaldaten & Analystenkonsens fehlen — bitte „Fundamentaldaten aktualisieren“ klicken für eine vollständige Kaufbewertung.`
      : convictionGateReason
      ? `Kein Kauf trotz ${compositeScore}/100 (${label}${archTag}): ${convictionGateReason} — erst bei besserem Chance-Risiko-Verhältnis aktiv werden.`
      : tier === 'STRONG_BUY'
      ? `Top-Conviction (${compositeScore}/100${archTag}): Alle 6 Säulen inklusive Sicherheitsmarge, Qualität und Trend überzeugen — ideal für einen gestaffelten Aufbau.`
      : tier === 'BUY'
      ? `Kaufkandidat (${compositeScore}/100${archTag}): Überzeugendes Chance-Risiko-Profil mit intakter Sicherheitsmarge im ${archetype.label}-Raster — ideal über 2–3 Tranchen aufbauen.`
      : tier === 'HOLD'
      ? `Neutral / Beobachten (${compositeScore}/100${archTag}): Stärken und Risiken halten sich im ${archetype.label}-Raster die Waage — auf klaren Trigger warten.`
      : tier === 'CAUTION'
      ? `Zurückhaltung (${compositeScore}/100${archTag}): Aktuell unattraktives Chance-Risiko-Verhältnis im ${archetype.label}-Raster.`
      : `Meiden (${compositeScore}/100${archTag}): Deutliche fundamentale oder technische Warnsignale — Kapital besser in stärkere Alternativen allokieren.`;

    evaluations.push({
      security: sec,
      fundamentalsKey: fKey,
      fundamentals: fund,
      archetype,
      financialPbToJustified: pVal.financialPbToJustified,
      impliedGrowth5YPct,
      forensicFlags,
      cappedByForensicGate,
      dataConfidencePct: dataConf.pct,
      dataConfidenceLabel: dataConf.label,
      isEtf,
      technicals,
      portfolioFit,
      pillars,
      compositeScore,
      recommendation: tier,
      recommendationLabel: label,
      hasFundamentals: Boolean(fund),
      ruleOf40: pQual.ruleOf40,
      daysToEarnings,
      bullPoints,
      bearPoints,
      entryStrategy,
      executiveSummary,
    });
  }

  // Sort by highest Composite Conviction Score first
  evaluations.sort((a, b) => b.compositeScore - a.compositeScore);
  return evaluations;
}
