import type { HistoricalPrice, PortfolioSnapshot, Security } from './types';
import type { SecurityFundamentals } from './fundamentalsMapper';
import { canonicalizeCompanyName } from './etfDataMapper';
import { computeLookThroughReport } from './lookthrough';
import type { LiveEtfData } from './etfDataMapper';
import { isoToEpochDay } from './currency';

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

export interface WatchlistEvaluation {
  security: Security;
  fundamentalsKey: string;
  fundamentals: SecurityFundamentals | null;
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

  // Build compact chart series (last ~180 trading days, downsampled to <= 90 points with SMA 50 & SMA 200)
  const chartStart = Math.max(0, prices.length - 180);
  const windowLen = prices.length - chartStart;
  const step = Math.max(1, Math.floor(windowLen / 90));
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

  // 1) Primary Trend (SMA 200 & SMA 50)
  if (t.trendRegime === 'strong_uptrend') s += 16;
  else if (t.trendRegime === 'uptrend_pullback') s += 18; // Pullback in intact uptrend = prime entry!
  else if (t.trendRegime === 'recovery') s += 5;
  else if (t.trendRegime === 'downtrend') s -= 16;

  if (t.recentGoldenCross) s += 8;
  if (t.recentDeathCross) s -= 10;

  // Distance to SMA 200: avoid chasing > +30% overextended, reward healthy zone -5%..+18%
  if (t.distSma200Pct != null) {
    if (t.distSma200Pct > 35) s -= 10;
    else if (t.distSma200Pct >= -3 && t.distSma200Pct <= 15) s += 6;
    else if (t.distSma200Pct < -25) s -= 8;
  }

  // 2) RSI-14 timing
  if (t.rsi14 != null) {
    if (t.rsi14 >= 32 && t.rsi14 <= 52) s += 10; // healthy pullback / accumulation
    else if (t.rsi14 < 32) s += t.trendRegime === 'downtrend' ? 2 : 12; // oversold bounce in uptrend
    else if (t.rsi14 > 72) s -= 12; // overbought chasing risk
    else if (t.rsi14 > 65) s -= 4;
  }

  // 3) MACD direction
  if (t.macdHistogram != null) {
    if (t.macdHistogram > 0) s += 5;
    else s -= 4;
  }

  // 4) Bollinger %B entry zone
  if (t.bbPercentB != null) {
    if (t.bbPercentB <= 0.25) s += 6;
    else if (t.bbPercentB >= 0.92) s -= 6;
  }

  // 5) 12-1M Academic Momentum & Relative Strength
  if (t.momentum12Ex1Pct != null) {
    if (t.momentum12Ex1Pct > 25) s += 10;
    else if (t.momentum12Ex1Pct > 5) s += 5;
    else if (t.momentum12Ex1Pct < -20) s -= 10;
  }
  if (t.relStrength12MPct != null) {
    if (t.relStrength12MPct > 10) s += 6;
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

function scoreValuation(f: SecurityFundamentals): { score: number | null; summary: string } {
  if (f.isEtf) {
    let s = 60;
    if (f.terPct != null) {
      if (f.terPct <= 0.2) s += 20;
      else if (f.terPct <= 0.4) s += 10;
      else if (f.terPct > 0.65) s -= 12;
    }
    if (f.peTtm != null) {
      if (f.peTtm <= 16) s += 14;
      else if (f.peTtm <= 22) s += 5;
      else if (f.peTtm > 30) s -= 10;
    }
    if (f.dividendYieldPct != null && f.dividendYieldPct >= 2.0) s += 5;
    return {
      score: Math.round(clamp(s, 15, 95)),
      summary: f.terPct != null ? `ETF-Kostenquote TER ${f.terPct.toFixed(2)} %` : 'ETF-Bewertung',
    };
  }

  let pts = 0;
  let count = 0;

  // 1) PEG Ratio (Peter Lynch GARP gold standard)
  if (f.pegRatio != null && f.pegRatio > 0 && f.pegRatio < 10) {
    count += 2;
    if (f.pegRatio < 0.8) pts += 95 * 2;
    else if (f.pegRatio < 1.2) pts += 82 * 2;
    else if (f.pegRatio < 1.8) pts += 65 * 2;
    else if (f.pegRatio < 2.5) pts += 45 * 2;
    else pts += 25 * 2;
  }

  // 2) P/E TTM (growth-aware!)
  if (f.peTtm != null && f.peTtm > 0) {
    count += 1.5;
    const revG = f.revenueGrowthYoYPct ?? 0;
    const adjPe = revG > 20 ? f.peTtm * 0.72 : revG > 10 ? f.peTtm * 0.85 : f.peTtm;
    if (adjPe < 14) pts += 92 * 1.5;
    else if (adjPe < 20) pts += 78 * 1.5;
    else if (adjPe < 28) pts += 62 * 1.5;
    else if (adjPe < 40) pts += 42 * 1.5;
    else pts += 20 * 1.5;
  } else if (f.netMarginPct != null && f.netMarginPct < 0) {
    // Unprofitable company penalty on P/E dimension
    count += 1;
    pts += 32;
  }

  // 3) Free Cash Flow Yield (institutional reality check!)
  if (f.fcfYieldPct != null) {
    count += 1.8;
    if (f.fcfYieldPct >= 6) pts += 95 * 1.8;
    else if (f.fcfYieldPct >= 4) pts += 82 * 1.8;
    else if (f.fcfYieldPct >= 2) pts += 64 * 1.8;
    else if (f.fcfYieldPct >= 0.5) pts += 45 * 1.8;
    else pts += 18 * 1.8;
  }

  // 4) EV/EBITDA
  if (f.evToEbitda != null && f.evToEbitda > 0 && f.evToEbitda < 150) {
    count += 1.2;
    if (f.evToEbitda < 10) pts += 90 * 1.2;
    else if (f.evToEbitda < 16) pts += 76 * 1.2;
    else if (f.evToEbitda < 24) pts += 58 * 1.2;
    else if (f.evToEbitda < 35) pts += 38 * 1.2;
    else pts += 18 * 1.2;
  }

  // 5) P/S relative to revenue growth (crucial for SaaS / Cloud stocks like SNOW, MDB, TWLO!)
  if (f.psRatio != null && f.psRatio > 0) {
    count += 1;
    const g = Math.max(5, f.revenueGrowthYoYPct ?? 5);
    const psToGrowth = f.psRatio / g; // < 0.25 cheap, 0.25-0.45 fair, > 0.6 expensive
    if (psToGrowth < 0.2) pts += 88;
    else if (psToGrowth < 0.35) pts += 72;
    else if (psToGrowth < 0.55) pts += 52;
    else if (psToGrowth < 0.8) pts += 34;
    else pts += 18;
  }

  if (count === 0) return { score: null, summary: 'Keine Bewertungsdaten' };
  const score = Math.round(clamp(pts / count, 8, 98));
  const summary =
    score >= 75
      ? 'Attraktiv bewertet (starke Cashflow-/GARP-Relation)'
      : score >= 55
      ? 'Fair bewertet im Verhältnis zum Wachstum'
      : 'Ambitioniert bewertet — Sicherheitsmarge gering';
  return { score, summary };
}

function scoreQuality(f: SecurityFundamentals): {
  score: number | null;
  ruleOf40: number | null;
  summary: string;
} {
  if (f.isEtf) {
    const aum = f.marketCap ?? 0;
    const s = aum >= 5e9 ? 88 : aum >= 1e9 ? 78 : aum >= 250e6 ? 68 : 55;
    return {
      score: s,
      ruleOf40: null,
      summary: aum >= 1e9 ? 'Großer, liquider ETF (geringes Schließungsrisiko)' : 'Solide ETF-Struktur',
    };
  }

  const ruleOf40 =
    f.revenueGrowthYoYPct != null && f.fcfMarginPct != null
      ? Number((f.revenueGrowthYoYPct + f.fcfMarginPct).toFixed(1))
      : null;

  let pts = 0;
  let count = 0;

  // 1) ROIC (Buffett / Terry Smith moat indicator)
  if (f.roicPct != null) {
    count += 2;
    if (f.roicPct >= 25) pts += 96 * 2;
    else if (f.roicPct >= 15) pts += 82 * 2;
    else if (f.roicPct >= 8) pts += 62 * 2;
    else if (f.roicPct >= 0) pts += 40 * 2;
    else pts += 15 * 2;
  } else if (f.roePct != null) {
    count += 1.5;
    if (f.roePct >= 25) pts += 90 * 1.5;
    else if (f.roePct >= 15) pts += 76 * 1.5;
    else if (f.roePct >= 8) pts += 58 * 1.5;
    else if (f.roePct >= 0) pts += 38 * 1.5;
    else pts += 15 * 1.5;
  }

  // 2) Gross Margin (pricing power / moat)
  if (f.grossMarginPct != null) {
    count += 1.2;
    if (f.grossMarginPct >= 65) pts += 92 * 1.2;
    else if (f.grossMarginPct >= 45) pts += 75 * 1.2;
    else if (f.grossMarginPct >= 28) pts += 56 * 1.2;
    else pts += 35 * 1.2;
  }

  // 3) FCF Margin or Operating Margin
  if (f.fcfMarginPct != null) {
    count += 1.5;
    if (f.fcfMarginPct >= 25) pts += 94 * 1.5;
    else if (f.fcfMarginPct >= 15) pts += 78 * 1.5;
    else if (f.fcfMarginPct >= 5) pts += 58 * 1.5;
    else if (f.fcfMarginPct >= 0) pts += 40 * 1.5;
    else pts += 15 * 1.5;
  } else if (f.operatingMarginPct != null) {
    count += 1.2;
    if (f.operatingMarginPct >= 25) pts += 92 * 1.2;
    else if (f.operatingMarginPct >= 12) pts += 72 * 1.2;
    else if (f.operatingMarginPct >= 0) pts += 48 * 1.2;
    else pts += 18 * 1.2;
  }

  // 4) Balance sheet health (Debt/Equity + Current Ratio) — guard negative equity (< 0)!
  if (f.debtToEquity != null) {
    count += 1.2;
    if (f.debtToEquity < 0) pts += 25 * 1.2; // Negative shareholders' equity -> distressed / high leverage risk
    else if (f.debtToEquity < 0.3) pts += 92 * 1.2;
    else if (f.debtToEquity < 0.8) pts += 75 * 1.2;
    else if (f.debtToEquity < 1.5) pts += 52 * 1.2;
    else pts += 25 * 1.2;
  }
  if (f.currentRatio != null) {
    count += 0.8;
    if (f.currentRatio >= 2.0) pts += 90 * 0.8;
    else if (f.currentRatio >= 1.2) pts += 72 * 0.8;
    else if (f.currentRatio >= 0.9) pts += 50 * 0.8;
    else pts += 28 * 0.8;
  }

  // 5) Rule of 40 bonus/anchor for growth tech
  if (ruleOf40 != null) {
    count += 1;
    if (ruleOf40 >= 60) pts += 96;
    else if (ruleOf40 >= 40) pts += 80;
    else if (ruleOf40 >= 25) pts += 58;
    else pts += 30;
  }

  if (count === 0) return { score: null, ruleOf40, summary: 'Keine Qualitätsdaten' };
  const score = Math.round(clamp(pts / count, 10, 98));
  const summary =
    score >= 78
      ? 'Herausragender Burggraben & starke Bilanzqualität'
      : score >= 58
      ? 'Solide Profitabilität & gesunde Kapitalstruktur'
      : 'Qualitäts- oder Bilanzrisiken (niedrige Margen / hohe Verschuldung)';
  return { score, ruleOf40, summary };
}

function scoreGrowth(f: SecurityFundamentals): { score: number | null; summary: string } {
  if (f.isEtf) return { score: null, summary: 'ETF (Indexwachstum)' };
  let pts = 0;
  let count = 0;

  if (f.revenueGrowthYoYPct != null) {
    count += 1.6;
    if (f.revenueGrowthYoYPct >= 30) pts += 95 * 1.6;
    else if (f.revenueGrowthYoYPct >= 18) pts += 82 * 1.6;
    else if (f.revenueGrowthYoYPct >= 8) pts += 66 * 1.6;
    else if (f.revenueGrowthYoYPct >= 2) pts += 48 * 1.6;
    else pts += 20 * 1.6;
  }

  if (f.epsGrowthYoYPct != null) {
    count += 1.4;
    if (f.epsGrowthYoYPct >= 35) pts += 95 * 1.4;
    else if (f.epsGrowthYoYPct >= 15) pts += 80 * 1.4;
    else if (f.epsGrowthYoYPct >= 5) pts += 62 * 1.4;
    else if (f.epsGrowthYoYPct >= -5) pts += 42 * 1.4;
    else pts += 18 * 1.4;
  }

  // Operating leverage bonus: EPS growing faster than revenue
  if (
    f.revenueGrowthYoYPct != null &&
    f.epsGrowthYoYPct != null &&
    f.revenueGrowthYoYPct > 5 &&
    f.epsGrowthYoYPct > f.revenueGrowthYoYPct
  ) {
    pts += 12;
  }

  if (count === 0) return { score: null, summary: 'Keine Wachstumsdaten' };
  const score = Math.round(clamp(pts / count, 10, 98));
  const summary =
    score >= 78
      ? 'Starkes strukturelles Umsatz- & Gewinnwachstum'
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

  let s = 50;
  if (f.analystRating === 'StrongBuy') s = 86;
  else if (f.analystRating === 'Buy') s = 74;
  else if (f.analystRating === 'Hold') s = 50;
  else if (f.analystRating === 'Sell') s = 26;
  else if (f.analystRating === 'StrongSell') s = 14;

  if (f.targetUpsidePct != null) {
    if (f.targetUpsidePct >= 35) s += 12;
    else if (f.targetUpsidePct >= 15) s += 6;
    else if (f.targetUpsidePct < 0) s -= 12;
  }

  // Slight caution if earnings are imminent (< 10 days)
  if (daysToEarnings != null && daysToEarnings >= 0 && daysToEarnings <= 10) {
    s -= 4;
  }

  const finalScore = Math.round(clamp(s, 10, 96));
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
  let s = 62;
  if (t.vol1YPct != null) {
    if (t.vol1YPct <= 22) s += 14;
    else if (t.vol1YPct <= 35) s += 4;
    else if (t.vol1YPct > 55) s -= 14;
    else if (t.vol1YPct > 42) s -= 6;
  }
  if (t.sharpe1Y != null) {
    if (t.sharpe1Y >= 1.2) s += 14;
    else if (t.sharpe1Y >= 0.5) s += 6;
    else if (t.sharpe1Y < 0) s -= 10;
  }
  if (fit.portfolioCorrelation != null) {
    if (fit.portfolioCorrelation < 0.35) s += 12; // strong diversifier!
    else if (fit.portfolioCorrelation < 0.6) s += 4;
    else if (fit.portfolioCorrelation > 0.78) s -= 8; // high overlap with portfolio beta
  }
  if (fit.totalExistingExposurePct >= 5) s -= 12;
  else if (fit.totalExistingExposurePct >= 2) s -= 5;

  if (beta != null && beta > 1.8) s -= 6;

  const finalScore = Math.round(clamp(s, 15, 96));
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
  if (score >= 65) return { tier: 'BUY', label: 'Kauf' };
  if (score >= 50) return { tier: 'HOLD', label: 'Beobachten' };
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

    // 6 Pillars
    const pTech = scoreTechnicals(technicals);
    const pVal = fund ? scoreValuation(fund) : { score: null, summary: 'Fundamentaldaten noch nicht geladen' };
    const pQual = fund
      ? scoreQuality(fund)
      : { score: null, ruleOf40: null, summary: 'Fundamentaldaten noch nicht geladen' };
    const pGrowth = fund ? scoreGrowth(fund) : { score: null, summary: 'Fundamentaldaten noch nicht geladen' };
    const pAnalyst = fund
      ? scoreAnalyst(fund, daysToEarnings)
      : { score: null, summary: 'Analystendaten noch nicht geladen' };
    const pRisk = scoreRiskAndFit(technicals, portfolioFit, fund?.beta ?? null);

    const pillars: PillarScore[] = [
      { id: 'valuation', label: 'Bewertung', score: pVal.score, weight: 0.25, summary: pVal.summary },
      { id: 'quality', label: 'Qualität & Moat', score: pQual.score, weight: 0.20, summary: pQual.summary },
      { id: 'technical', label: 'Technik & Timing', score: pTech.score, weight: 0.20, summary: pTech.summary },
      { id: 'growth', label: 'Wachstum', score: pGrowth.score, weight: 0.15, summary: pGrowth.summary },
      { id: 'analyst', label: 'Analysten', score: pAnalyst.score, weight: 0.10, summary: pAnalyst.summary },
      { id: 'riskFit', label: 'Risiko & Depot-Fit', score: pRisk.score, weight: 0.10, summary: pRisk.summary },
    ];

    // Weighted composite score across all available pillars.
    // Guard: if fundamentals are missing for a single stock (70% of model weight absent!),
    // shrink gently toward neutral (50) and cap verdict at HOLD so a purely technical spike
    // never triggers a false "Starker Kauf" claiming strong valuation/quality!
    let weightedSum = 0;
    let weightSum = 0;
    for (const p of pillars) {
      if (p.score != null) {
        weightedSum += p.score * p.weight;
        weightSum += p.weight;
      }
    }
    const missingFundamentalsOnStock = !fund && !isEtf;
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

    // Build data-backed Bull Case, Bear Case & Actionable Entry Strategy
    const bullPoints: string[] = [];
    const bearPoints: string[] = [];

    if (fund) {
      if (fund.roicPct != null && fund.roicPct >= 18) {
        bullPoints.push(
          `Starker Burggraben (Moat): ROIC von ${fund.roicPct.toFixed(1)} % zeigt außergewöhnliche Kapitaleffizienz.`
        );
      } else if (fund.roePct != null && fund.roePct >= 22) {
        bullPoints.push(`Hohe Eigenkapitalrendite (ROE ${fund.roePct.toFixed(1)} %).`);
      }

      if (fund.pegRatio != null && fund.pegRatio > 0 && fund.pegRatio < 1.2) {
        bullPoints.push(
          `Attraktives GARP-Profil: PEG-Ratio ${fund.pegRatio.toFixed(2)} (KGV ${
            fund.peTtm != null ? fund.peTtm.toFixed(1) : '–'
          }x im Verhältnis zum Gewinnwachstum günstig).`
        );
      } else if (fund.fcfYieldPct != null && fund.fcfYieldPct >= 4.5) {
        bullPoints.push(
          `Hohe Free-Cashflow-Rendite von ${fund.fcfYieldPct.toFixed(1)} % (starke Innenfinanzierungskraft).`
        );
      }

      if (pQual.ruleOf40 != null && pQual.ruleOf40 >= 40) {
        bullPoints.push(
          `Rule of 40 erfüllt (${pQual.ruleOf40.toFixed(0)} Pkt.: Umsatzwachstum ${fund.revenueGrowthYoYPct?.toFixed(
            1
          )} % + FCF-Marge ${fund.fcfMarginPct?.toFixed(1)} %).`
        );
      } else if (fund.revenueGrowthYoYPct != null && fund.revenueGrowthYoYPct >= 15) {
        bullPoints.push(
          `Dynamisches Umsatzwachstum (+${fund.revenueGrowthYoYPct.toFixed(1)} % YoY${
            fund.epsGrowthYoYPct != null && fund.epsGrowthYoYPct > 15
              ? `, EPS +${fund.epsGrowthYoYPct.toFixed(1)} %`
              : ''
          }).`
        );
      }

      if (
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

      // Bear points (Fundamentals)
      if (fund.netMarginPct != null && fund.netMarginPct < 0) {
        bearPoints.push(
          `Auf GAAP-Basis noch unprofitabel (Nettomarge ${fund.netMarginPct.toFixed(1)} %${
            fund.operatingMarginPct != null ? `, op. Marge ${fund.operatingMarginPct.toFixed(1)} %` : ''
          }) — stark zins- und wachstumssensitiv.`
        );
      }
      if (fund.peTtm != null && fund.peTtm > 45 && (fund.pegRatio == null || fund.pegRatio > 1.8)) {
        bearPoints.push(`Hohes KGV (${fund.peTtm.toFixed(1)}x) — wenig Sicherheitsmarge bei Wachstumsdelle.`);
      } else if (fund.psRatio != null && fund.psRatio > 12) {
        bearPoints.push(`Anspruchsvolles KUV (${fund.psRatio.toFixed(1)}x Umsatz) preist viel Zukunft ein.`);
      }
      if (fund.debtToEquity != null && fund.debtToEquity < 0) {
        bearPoints.push(
          `Negatives Eigenkapital (Debt/Equity ${fund.debtToEquity.toFixed(2)}) — erhöhte bilanzielle Hebelwirkung genau prüfen.`
        );
      } else if (fund.debtToEquity != null && fund.debtToEquity > 1.2) {
        bearPoints.push(`Erhöhte Verschuldung (Debt/Equity ${fund.debtToEquity.toFixed(2)}) schränkt Flexibilität ein.`);
      }
      if (fund.revenueGrowthYoYPct != null && fund.revenueGrowthYoYPct < 3) {
        bearPoints.push(
          `Schwaches/negatives Umsatzwachstum (${fund.revenueGrowthYoYPct.toFixed(1)} % YoY) — Turnaround-Risiko.`
        );
      }
      if (daysToEarnings != null && daysToEarnings >= 0 && daysToEarnings <= 14) {
        bearPoints.push(
          `Event-Risiko: Nächste Quartalszahlen bereits in ${daysToEarnings} Tagen (${fund.nextEarningsDate}) — erhöhtes Kurslücken-Risiko!`
        );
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

    // Concise 1-sentence Executive CIO Verdict
    const executiveSummary = missingFundamentalsOnStock
      ? `Nur Technik & Depot-Fit (${compositeScore}/100): Fundamentaldaten & Analystenkonsens fehlen — bitte „Fundamentaldaten aktualisieren“ klicken für eine vollständige Kaufbewertung.`
      : tier === 'STRONG_BUY'
      ? `Top-Kandidat (${compositeScore}/100): Starke Kombination aus Qualität, Bewertung und Trend spricht für einen gestaffelten Aufbau.`
      : tier === 'BUY'
      ? `Kaufkandidat (${compositeScore}/100): Überzeugendes Chance-Risiko-Profil — ideal über 2–3 Tranchen aufbauen.`
      : tier === 'HOLD'
      ? `Neutral / Beobachten (${compositeScore}/100): Stärken und Risiken halten sich die Waage — auf klaren Trigger warten.`
      : tier === 'CAUTION'
      ? `Zurückhaltung (${compositeScore}/100): Aktuell unattraktives Chance-Risiko-Verhältnis (Bewertung, Qualität oder Trend belasten).`
      : `Meiden (${compositeScore}/100): Deutliche fundamentale oder technische Warnsignale — Kapital besser in stärkere Alternativen allokieren.`;

    evaluations.push({
      security: sec,
      fundamentalsKey: fKey,
      fundamentals: fund,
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
