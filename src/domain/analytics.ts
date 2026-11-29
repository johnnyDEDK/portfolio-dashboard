import { CurrencyConverter, getLatestAndPrevPrice, getPriceOnOrBefore, isoToEpochDay } from './currency';
import { isLikelyEtfOrIndex } from './benchmark';
import { computeXirr, type DailyState, PerformanceCalculator } from './performance';
import type {
  AttributionAnalytics,
  CashAndTaxAnalytics,
  CashRatioPoint,
  ClosedPositionPostMortem,
  CorrelationMatrixData,
  DeepAnalytics,
  MonthlyReturnYearRow,
  PortfolioClient,
  RiskAnalytics,
  RollingReturnStats,
  SecurityAttributionItem,
  SecurityHolding,
  UnderwaterPoint,
  YearlyCapitalVelocity,
} from './types';

/** Official German CPI (Destatis VPI) annual inflation rates for real-return calculation */
const DE_ANNUAL_INFLATION: Record<number, number> = {
  2015: 0.005,
  2016: 0.005,
  2017: 0.015,
  2018: 0.018,
  2019: 0.014,
  2020: 0.005,
  2021: 0.031,
  2022: 0.069,
  2023: 0.059,
  2024: 0.022,
  2025: 0.022,
  2026: 0.021,
};

export function computeDeepAnalytics(
  client: PortfolioClient,
  converter: CurrencyConverter,
  perfCalc: PerformanceCalculator,
  holdings: SecurityHolding[],
  closedHoldings: SecurityHolding[],
  asOfEpochDay: number
): DeepAnalytics {
  const { slice: allDaily } = perfCalc.getRangeSlice('ALL');
  const perfAll = perfCalc.getSummary('ALL');

  const risk = computeRiskAnalytics(allDaily, perfAll.ttwrorAnnualizedPct);
  const cashAndTax = computeCashAndTaxAnalytics(
    client,
    converter,
    allDaily,
    holdings,
    perfAll.ttwrorPct,
    perfAll.ttwrorAnnualizedPct,
    perfAll.irrPct,
    perfAll.maxDrawdownPct
  );
  const attribution = computeAttributionAnalytics(
    client,
    converter,
    holdings,
    closedHoldings,
    perfAll.totalGain,
    asOfEpochDay
  );

  return { risk, cashAndTax, attribution };
}

// ============================================================================
// 1. RISK & CONSISTENCY ANALYTICS
// ============================================================================

function computeRiskAnalytics(
  daily: DailyState[],
  cagrPct: number | null
): RiskAnalytics {
  if (daily.length < 2) {
    return {
      cagrPct,
      volatilityPct: null,
      semivolatilityPct: null,
      sharpeRatio0: null,
      sharpeRatio2: null,
      sortinoRatio: null,
      calmarRatio: null,
      maxDrawdownPct: 0,
      maxDrawdownDurationDays: 0,
      currentDrawdownPct: 0,
      daysSincePeak: 0,
      bestMonth: null,
      worstMonth: null,
      positiveMonthsPct: 0,
      underwaterSeries: [],
      monthlyHeatmap: [],
      rolling: [],
    };
  }

  let idx = 1.0;
  let peakIdx = 1.0;
  let peakDay = daily[0].epochDay;
  let maxDrawdown = 0;
  let maxDrawdownDurationDays = 0;
  let prevVal = 0;

  const idxSeries: number[] = [];
  const underwaterFull: UnderwaterPoint[] = [];
  const weekdayReturns: number[] = [];

  // Track monthly compounded returns: YYYY-MM -> compound factor
  const monthlyFactor = new Map<string, number>();

  for (let i = 0; i < daily.length; i++) {
    const d = daily[i];
    const denom = prevVal + d.inboundFlow;
    let r = 0;
    if (denom > 1) {
      const candidate = (d.totalValue - prevVal - d.externalFlow) / denom;
      if (Number.isFinite(candidate) && candidate > -0.99 && candidate < 5) {
        r = candidate;
        idx *= 1 + r;
      }
    }
    prevVal = d.totalValue;
    idxSeries.push(idx);

    if (idx >= peakIdx) {
      peakIdx = idx;
      peakDay = d.epochDay;
    } else {
      const dur = d.epochDay - peakDay;
      if (dur > maxDrawdownDurationDays) maxDrawdownDurationDays = dur;
    }

    const dd = peakIdx > 0 ? (idx - peakIdx) / peakIdx : 0;
    if (dd < maxDrawdown) maxDrawdown = dd;
    underwaterFull.push({ date: d.date, drawdownPct: Number((dd * 100).toFixed(2)) });

    if (isWeekday(d.epochDay)) {
      weekdayReturns.push(r);
    }

    const ym = d.date.slice(0, 7);
    monthlyFactor.set(ym, (monthlyFactor.get(ym) ?? 1.0) * (1 + r));
  }

  const lastDay = daily[daily.length - 1];
  const currentDrawdownPct = peakIdx > 0 ? ((idx - peakIdx) / peakIdx) * 100 : 0;
  const daysSincePeak = lastDay.epochDay - peakDay;

  // Volatility & Downside Deviation (annualized on trading days)
  const volatilityPct = computeStdDevAnnualized(weekdayReturns);
  const semivolatilityPct = computeDownsideDevAnnualized(weekdayReturns);

  const sharpeRatio0 =
    cagrPct != null && volatilityPct != null && volatilityPct > 0.01
      ? cagrPct / volatilityPct
      : null;
  const sharpeRatio2 =
    cagrPct != null && volatilityPct != null && volatilityPct > 0.01
      ? (cagrPct - 2.0) / volatilityPct
      : null;
  const sortinoRatio =
    cagrPct != null && semivolatilityPct != null && semivolatilityPct > 0.01
      ? cagrPct / semivolatilityPct
      : null;
  const calmarRatio =
    cagrPct != null && Math.abs(maxDrawdown) > 0.001
      ? cagrPct / Math.abs(maxDrawdown * 100)
      : null;

  // Build monthly heatmap table
  const yearMap = new Map<number, { months: Array<number | null>; factor: number }>();
  let bestMonth: { ym: string; pct: number } | null = null;
  let worstMonth: { ym: string; pct: number } | null = null;
  let posMonths = 0;
  let totalMonths = 0;

  for (const [ym, factor] of monthlyFactor.entries()) {
    const pct = (factor - 1) * 100;
    const year = Number(ym.slice(0, 4));
    const mIdx = Number(ym.slice(5, 7)) - 1;
    let row = yearMap.get(year);
    if (!row) {
      row = { months: new Array(12).fill(null), factor: 1.0 };
      yearMap.set(year, row);
    }
    row.months[mIdx] = Number(pct.toFixed(2));
    row.factor *= factor;

    totalMonths++;
    if (pct >= 0) posMonths++;
    if (!bestMonth || pct > bestMonth.pct) bestMonth = { ym, pct };
    if (!worstMonth || pct < worstMonth.pct) worstMonth = { ym, pct };
  }

  const monthlyHeatmap: MonthlyReturnYearRow[] = Array.from(yearMap.entries())
    .sort((a, b) => b[0] - a[0]) // newest year on top
    .map(([year, row]) => ({
      year,
      months: row.months,
      yearReturnPct: Number(((row.factor - 1) * 100).toFixed(2)),
    }));

  // Rolling 1Y, 3Y, 5Y annualized returns
  const rolling: RollingReturnStats[] = [];
  for (const winYears of [1, 3, 5] as const) {
    const stats = computeRollingWindow(daily, idxSeries, winYears);
    if (stats) rolling.push(stats);
  }

  return {
    cagrPct,
    volatilityPct,
    semivolatilityPct,
    sharpeRatio0,
    sharpeRatio2,
    sortinoRatio,
    calmarRatio,
    maxDrawdownPct: maxDrawdown * 100,
    maxDrawdownDurationDays,
    currentDrawdownPct,
    daysSincePeak,
    bestMonth,
    worstMonth,
    positiveMonthsPct: totalMonths > 0 ? (posMonths / totalMonths) * 100 : 0,
    underwaterSeries: downsample(underwaterFull, 240),
    monthlyHeatmap,
    rolling,
  };
}

function computeRollingWindow(
  daily: DailyState[],
  idxSeries: number[],
  windowYears: 1 | 3 | 5
): RollingReturnStats | null {
  const windowDays = Math.round(windowYears * 365.25);
  if (daily.length <= windowDays + 10) return null;

  const values: number[] = [];
  const fullSeries: Array<{ date: string; cagrPct: number }> = [];

  for (let i = windowDays; i < daily.length; i++) {
    const startIdx = idxSeries[i - windowDays];
    const endIdx = idxSeries[i];
    if (startIdx <= 0 || endIdx <= 0) continue;
    const actualDays = daily[i].epochDay - daily[i - windowDays].epochDay;
    if (actualDays <= 0) continue;
    const cagr = (Math.pow(endIdx / startIdx, 365 / actualDays) - 1) * 100;
    if (!Number.isFinite(cagr)) continue;
    values.push(cagr);
    fullSeries.push({ date: daily[i].date, cagrPct: Number(cagr.toFixed(2)) });
  }

  if (values.length < 10) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = values.filter((v) => v >= 0).length;

  return {
    windowYears,
    minPct: sorted[0],
    medianPct: sorted[Math.floor(sorted.length / 2)],
    maxPct: sorted[sorted.length - 1],
    positiveSharePct: (pos / values.length) * 100,
    series: downsample(fullSeries, 180),
  };
}

// ============================================================================
// 2. CASH DRAG, CAPITAL VELOCITY & TAX / REAL RETURN ANALYTICS
// ============================================================================

function computeCashAndTaxAnalytics(
  client: PortfolioClient,
  converter: CurrencyConverter,
  daily: DailyState[],
  holdings: SecurityHolding[],
  totalTtwrorPct: number,
  totalTtwrorPaPct: number | null,
  totalXirrPct: number | null,
  totalMaxDrawdownPct: number
): CashAndTaxAnalytics {
  // Group security-sleeve flows by epochDay
  const secFlowByDay = new Map<number, { inFlow: number; outFlow: number }>();
  const addSecFlow = (day: number, inDelta: number, outDelta: number) => {
    let entry = secFlowByDay.get(day);
    if (!entry) {
      entry = { inFlow: 0, outFlow: 0 };
      secFlowByDay.set(day, entry);
    }
    entry.inFlow += inDelta;
    entry.outFlow += outDelta;
  };

  for (const tx of client.transactions) {
    const day = isoToEpochDay(tx.date);
    const amt = converter.toBase(tx.amount, tx.currencyCode, day);
    switch (tx.type) {
      case 'PURCHASE':
      case 'INBOUND_DELIVERY':
        addSecFlow(day, amt, 0);
        break;
      case 'SALE':
      case 'OUTBOUND_DELIVERY':
      case 'DIVIDEND':
        addSecFlow(day, 0, amt);
        break;
      case 'TAX':
      case 'FEE':
        if (tx.securityUuid) addSecFlow(day, amt, 0);
        break;
      case 'TAX_REFUND':
      case 'FEE_REFUND':
        if (tx.securityUuid) addSecFlow(day, 0, amt);
        break;
    }
  }

  let secIdx = 1.0;
  let secPeak = 1.0;
  let secMaxDD = 0;
  let prevSecVal = 0;
  let firstSecDay = -1;
  const secXirrFlows: Array<{ day: number; amount: number }> = [];

  const cashSeriesFull: CashRatioPoint[] = [];
  let sumCashPct = 0;
  let countCashPct = 0;
  let minCashPct = 100;
  let maxCashPct = 0;

  // Yearly capital velocity
  const yearTracker = new Map<
    number,
    { startVal: number; endVal: number; netDeposits: number }
  >();
  let prevTotalForYear = 0;

  for (let i = 0; i < daily.length; i++) {
    const d = daily[i];
    const sf = secFlowByDay.get(d.epochDay);
    const sIn = sf?.inFlow ?? 0;
    const sOut = sf?.outFlow ?? 0;

    if (sIn > 0.001) secXirrFlows.push({ day: d.epochDay, amount: -sIn });
    if (sOut > 0.001) secXirrFlows.push({ day: d.epochDay, amount: sOut });

    if (firstSecDay === -1 && (d.securitiesValue > 1 || sIn > 1)) {
      firstSecDay = d.epochDay;
    }

    const secDenom = prevSecVal + sIn;
    if (secDenom > 1) {
      const secDelta = d.securitiesValue - prevSecVal - (sIn - sOut);
      const rSec = secDelta / secDenom;
      if (Number.isFinite(rSec) && rSec > -0.99 && rSec < 5) {
        secIdx *= 1 + rSec;
      }
    }
    prevSecVal = d.securitiesValue;

    if (secIdx > secPeak) secPeak = secIdx;
    const sdd = secPeak > 0 ? (secIdx - secPeak) / secPeak : 0;
    if (sdd < secMaxDD) secMaxDD = sdd;

    // Cash ratio
    if (d.totalValue > 10) {
      const cashPct = Math.max(0, Math.min(100, (d.cashValue / d.totalValue) * 100));
      sumCashPct += cashPct;
      countCashPct++;
      if (cashPct < minCashPct) minCashPct = cashPct;
      if (cashPct > maxCashPct) maxCashPct = cashPct;
      cashSeriesFull.push({
        date: d.date,
        cashPct: Number(cashPct.toFixed(1)),
        cashValue: Number(d.cashValue.toFixed(0)),
        securitiesValue: Number(d.securitiesValue.toFixed(0)),
      });
    }

    // Yearly velocity
    const year = Number(d.date.slice(0, 4));
    let yt = yearTracker.get(year);
    if (!yt) {
      yt = { startVal: prevTotalForYear, endVal: d.totalValue, netDeposits: 0 };
      yearTracker.set(year, yt);
    }
    yt.netDeposits += d.externalFlow;
    yt.endVal = d.totalValue;
    prevTotalForYear = d.totalValue;
  }

  const lastDay = daily[daily.length - 1];
  const endSecVal = lastDay?.securitiesValue ?? 0;
  if (endSecVal > 0.01 && lastDay) {
    secXirrFlows.push({ day: lastDay.epochDay, amount: endSecVal });
  }
  const secRawXirr = computeXirr(secXirrFlows);
  const securitiesOnlyXirrPct =
    secRawXirr != null && Math.abs(secRawXirr) < 10 ? secRawXirr * 100 : null;

  const secSpanDays =
    firstSecDay >= 0 && lastDay ? Math.max(1, lastDay.epochDay - firstSecDay) : 1;
  const securitiesOnlyTtwrorPct = (secIdx - 1) * 100;
  const securitiesOnlyTtwrorPaPct =
    secSpanDays >= 30 && secIdx > 0
      ? (Math.pow(secIdx, 365 / secSpanDays) - 1) * 100
      : null;

  const cashDragPaPct =
    totalTtwrorPaPct != null && securitiesOnlyTtwrorPaPct != null
      ? totalTtwrorPaPct - securitiesOnlyTtwrorPaPct
      : null;
  const securitiesOnlyMaxDrawdownPct = secMaxDD * 100;
  const drawdownCushionPct = Math.abs(securitiesOnlyMaxDrawdownPct) - Math.abs(totalMaxDrawdownPct);

  const yearlyVelocity: YearlyCapitalVelocity[] = Array.from(yearTracker.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([year, yt]) => ({
      year,
      netDeposits: Number(yt.netDeposits.toFixed(0)),
      investmentGain: Number((yt.endVal - yt.startVal - yt.netDeposits).toFixed(0)),
      endValue: Number(yt.endVal.toFixed(0)),
    }));

  const crossoverYearsCount = yearlyVelocity.filter(
    (y) => y.investmentGain > 0 && y.investmentGain > y.netDeposits
  ).length;

  // Average monthly net deposits over last 12M and 3Y
  const lastEpoch = lastDay?.epochDay ?? 0;
  let flows12M = 0;
  let flows3Y = 0;
  for (const d of daily) {
    if (d.epochDay > lastEpoch - 365) flows12M += d.externalFlow;
    if (d.epochDay > lastEpoch - 365 * 3) flows3Y += d.externalFlow;
  }
  const spanDays = daily.length > 1 ? Math.max(1, lastEpoch - daily[0].epochDay) : 1;
  const spanYears = spanDays / 365.25;
  const months12 = Math.min(12, Math.max(1, spanDays / 30.44));
  const months36 = Math.min(36, Math.max(1, spanDays / 30.44));

  // Unrealized tax breakdown (ETFs with 30% Teilfreistellung vs individual stocks)
  let unrealizedGainEtf = 0;
  let unrealizedGainOther = 0;
  for (const h of holdings) {
    if (h.unrealizedGain <= 0) continue;
    if (isLikelyEtfOrIndex(h.security.name)) {
      unrealizedGainEtf += h.unrealizedGain;
    } else {
      unrealizedGainOther += h.unrealizedGain;
    }
  }

  // Cumulative German CPI inflation over exact holding period
  let inflationFactor = 1.0;
  if (daily.length > 1) {
    const startYear = Number(daily[0].date.slice(0, 4));
    const endYear = Number(lastDay.date.slice(0, 4));
    for (let y = startYear; y <= endYear; y++) {
      const rate = DE_ANNUAL_INFLATION[y] ?? 0.02;
      const yStart = isoToEpochDay(`${y}-01-01`);
      const yEnd = isoToEpochDay(`${y}-12-31`) + 1;
      const overlapStart = Math.max(daily[0].epochDay, yStart);
      const overlapEnd = Math.min(lastDay.epochDay + 1, yEnd);
      const frac = Math.max(0, (overlapEnd - overlapStart) / (yEnd - yStart));
      inflationFactor *= Math.pow(1 + rate, frac);
    }
  }
  const cumulativeInflationPct = (inflationFactor - 1) * 100;
  const realFactor = (1 + totalTtwrorPct / 100) / inflationFactor;
  const realTtwrorPct = (realFactor - 1) * 100;
  const realCagrPct =
    spanYears >= 0.25 && realFactor > 0
      ? (Math.pow(realFactor, 1 / spanYears) - 1) * 100
      : null;

  const currentCashPct =
    lastDay && lastDay.totalValue > 10
      ? Math.max(0, Math.min(100, (lastDay.cashValue / lastDay.totalValue) * 100))
      : 0;

  return {
    totalTtwrorPct,
    totalTtwrorPaPct,
    totalXirrPct,
    totalMaxDrawdownPct,
    securitiesOnlyTtwrorPct,
    securitiesOnlyTtwrorPaPct,
    securitiesOnlyXirrPct,
    securitiesOnlyMaxDrawdownPct,
    cashDragPaPct,
    drawdownCushionPct,
    currentCashPct,
    avgCashPct: countCashPct > 0 ? sumCashPct / countCashPct : 0,
    minCashPct: countCashPct > 0 ? minCashPct : 0,
    maxCashPct: countCashPct > 0 ? maxCashPct : 0,
    cashRatioSeries: downsample(cashSeriesFull, 220),
    yearlyVelocity,
    avgMonthlySavingsLast12M: flows12M / months12,
    avgMonthlySavingsLast3Y: flows3Y / months36,
    crossoverYearsCount,
    unrealizedGainEtf,
    unrealizedGainOther,
    cumulativeInflationPct,
    realTtwrorPct,
    realCagrPct,
    spanYears,
  };
}

// ============================================================================
// 3. ATTRIBUTION, CONCENTRATION, CORRELATION & CLOSED POST-MORTEM
// ============================================================================

function computeAttributionAnalytics(
  client: PortfolioClient,
  converter: CurrencyConverter,
  holdings: SecurityHolding[],
  closedHoldings: SecurityHolding[],
  totalPortfolioGain: number,
  asOfEpochDay: number
): AttributionAnalytics {
  // Standalone taxes & fees per security (not already inside purchase/sale/dividend net amounts)
  const standaloneBySec = new Map<string, number>();
  for (const tx of client.transactions) {
    if (!tx.securityUuid) continue;
    const day = isoToEpochDay(tx.date);
    const amt = converter.toBase(tx.amount, tx.currencyCode, day);
    if (tx.type === 'TAX' || tx.type === 'FEE') {
      standaloneBySec.set(tx.securityUuid, (standaloneBySec.get(tx.securityUuid) ?? 0) - amt);
    } else if (tx.type === 'TAX_REFUND' || tx.type === 'FEE_REFUND') {
      standaloneBySec.set(tx.securityUuid, (standaloneBySec.get(tx.securityUuid) ?? 0) + amt);
    }
  }

  const allHoldings: Array<{ h: SecurityHolding; isOpen: boolean }> = [
    ...holdings.map((h) => ({ h, isOpen: true })),
    ...closedHoldings.map((h) => ({ h, isOpen: false })),
  ];

  const contributions: SecurityAttributionItem[] = allHoldings
    .map(({ h, isOpen }) => {
      const standaloneAdj = standaloneBySec.get(h.security.uuid) ?? 0;
      const totalContribution =
        h.unrealizedGain + h.realizedGain + h.dividendsReceived + standaloneAdj;
      return {
        securityUuid: h.security.uuid,
        name: h.security.name,
        isOpen,
        marketValue: h.marketValue,
        weightPct: h.weightPct,
        totalContribution,
        unrealizedGain: h.unrealizedGain,
        realizedGain: h.realizedGain,
        dividendsReceived: h.dividendsReceived,
        xirrPct: h.xirrPct,
      };
    })
    .sort((a, b) => b.totalContribution - a.totalContribution);

  const positiveSum = contributions.reduce(
    (s, c) => s + (c.totalContribution > 0 ? c.totalContribution : 0),
    0
  );
  const top5Gain = contributions
    .slice(0, 5)
    .reduce((s, c) => s + Math.max(0, c.totalContribution), 0);
  const top5GainSharePct = positiveSum > 0 ? (top5Gain / positiveSum) * 100 : 0;

  // Concentration metrics on open holdings
  const sortedOpen = [...holdings].sort((a, b) => b.weightPct - a.weightPct);
  const top5WeightPct = sortedOpen.slice(0, 5).reduce((s, h) => s + h.weightPct, 0);
  const top10WeightPct = sortedOpen.slice(0, 10).reduce((s, h) => s + h.weightPct, 0);

  let hhi = 0;
  let smallTailCount = 0;
  let smallTailWeightPct = 0;
  for (const h of sortedOpen) {
    const w = h.weightPct / 100;
    hhi += w * w;
    if (h.weightPct < 1.0) {
      smallTailCount++;
      smallTailWeightPct += h.weightPct;
    }
  }
  const effectivePositions = hhi > 1e-6 ? 1 / hhi : 0;

  // Correlation Matrix for top 10 open holdings over last 1Y (weekdays)
  const correlation = computeTopHoldingsCorrelation(sortedOpen.slice(0, 10), asOfEpochDay);

  // Closed positions post-mortem ("Verkauft vs. Gehalten")
  const closedPostMortem = computeClosedPostMortem(client, converter, closedHoldings, asOfEpochDay);
  const closedPostMortemNetDiff = closedPostMortem.reduce(
    (s, item) => s + item.missedOrSavedValue,
    0
  );

  return {
    totalPortfolioGain,
    contributions,
    top5GainSharePct,
    top5WeightPct,
    top10WeightPct,
    hhi,
    effectivePositions,
    smallTailCount,
    smallTailWeightPct,
    correlation,
    closedPostMortem,
    closedPostMortemNetDiff,
  };
}

function computeTopHoldingsCorrelation(
  topHoldings: SecurityHolding[],
  asOfEpochDay: number
): CorrelationMatrixData {
  const candidates = topHoldings.filter((h) => h.security.prices.length >= 40);
  const n = candidates.length;
  const labels = candidates.map((h) => h.security.name);
  const shortLabels = candidates.map((h) => {
    const clean = h.security.name.replace(/^(iShares|Vanguard|Xtrackers|Amundi|Invesco|SPDR)\s+/i, '');
    return clean.length > 14 ? clean.slice(0, 13) + '…' : clean;
  });

  if (n < 2) {
    return { labels, shortLabels, matrix: [], avgPairwiseCorrelation: null };
  }

  // Build aligned weekly (7-calendar-day) log-return series over up to 2Y (104 weeks)
  // Using weekly returns eliminates cross-exchange daily close-time lag (US 22:00 vs Xetra 17:30)
  // and weekend/holiday forward-fill zeros!
  const anchors: number[] = [];
  for (let w = 104; w >= 0; w--) {
    anchors.push(asOfEpochDay - w * 7);
  }

  const returnSeries: Array<Array<number | null>> = candidates.map((h) => {
    const prices = h.security.prices;
    const raw = anchors.map((d) => getPriceOnOrBefore(prices, d));
    // Sanitize isolated 1-point quote glitches
    for (let i = 1; i < raw.length - 1; i++) {
      const prev = raw[i - 1];
      const cur = raw[i];
      const next = raw[i + 1];
      if (prev > 0 && cur > 0 && next > 0) {
        const ratio = cur / prev;
        if ((ratio < 0.55 || ratio > 1.8) && Math.abs(next / prev - 1) < 0.2) {
          raw[i] = (prev + next) / 2;
        }
      }
    }
    const rets: Array<number | null> = [];
    const firstPriceDay = prices[0]?.epochDay ?? asOfEpochDay;
    for (let i = 1; i < raw.length; i++) {
      if (anchors[i - 1] < firstPriceDay || raw[i - 1] <= 0 || raw[i] <= 0) {
        rets.push(null);
      } else {
        const lr = Math.log(raw[i] / raw[i - 1]);
        rets.push(Number.isFinite(lr) && Math.abs(lr) < 0.8 ? lr : null);
      }
    }
    return rets;
  });

  const matrix: Array<Array<number | null>> = Array.from({ length: n }, () =>
    new Array(n).fill(null)
  );
  let pairSum = 0;
  let pairCount = 0;

  for (let i = 0; i < n; i++) {
    matrix[i][i] = 1;
    for (let j = i + 1; j < n; j++) {
      const xs: number[] = [];
      const ys: number[] = [];
      for (let k = 0; k < returnSeries[i].length; k++) {
        const a = returnSeries[i][k];
        const b = returnSeries[j][k];
        if (a != null && b != null) {
          xs.push(a);
          ys.push(b);
        }
      }
      const corr = xs.length >= 20 ? pearsonCorrelation(xs, ys) : null;
      matrix[i][j] = corr;
      matrix[j][i] = corr;
      if (corr != null) {
        pairSum += corr;
        pairCount++;
      }
    }
  }

  return {
    labels,
    shortLabels,
    matrix,
    avgPairwiseCorrelation: pairCount > 0 ? pairSum / pairCount : null,
  };
}

function computeClosedPostMortem(
  client: PortfolioClient,
  converter: CurrencyConverter,
  closedHoldings: SecurityHolding[],
  asOfEpochDay: number
): ClosedPositionPostMortem[] {
  const closedMap = new Map(closedHoldings.map((h) => [h.security.uuid, h]));
  // Track final holding cycle sales per closed security
  const cycleState = new Map<
    string,
    { held: number; soldShares: number; soldProceeds: number; lastSaleDay: number; lastSaleDate: string }
  >();

  for (const tx of client.transactions) {
    if (!tx.securityUuid || !closedMap.has(tx.securityUuid)) continue;
    const day = isoToEpochDay(tx.date);
    const amt = converter.toBase(tx.amount, tx.currencyCode, day);

    let st = cycleState.get(tx.securityUuid);
    if (!st) {
      st = { held: 0, soldShares: 0, soldProceeds: 0, lastSaleDay: 0, lastSaleDate: '' };
      cycleState.set(tx.securityUuid, st);
    }

    if (tx.type === 'PURCHASE' || tx.type === 'INBOUND_DELIVERY') {
      // If starting a fresh cycle after being flat, reset previous cycle sales
      if (st.held <= 1e-6) {
        st.soldShares = 0;
        st.soldProceeds = 0;
      }
      st.held += tx.shares;
    } else if (tx.type === 'SALE' || tx.type === 'OUTBOUND_DELIVERY') {
      st.held = Math.max(0, st.held - tx.shares);
      st.soldShares += tx.shares;
      st.soldProceeds += amt;
      st.lastSaleDay = day;
      st.lastSaleDate = tx.date;
    }
  }

  const results: ClosedPositionPostMortem[] = [];
  for (const h of closedHoldings) {
    const st = cycleState.get(h.security.uuid);
    if (!st || st.soldShares <= 1e-6 || st.soldProceeds <= 1) continue;

    const { latest, latestDay } = getLatestAndPrevPrice(h.security);
    // Require price data strictly after the last sale (at least 14 days later)
    if (latest <= 0 || latestDay <= st.lastSaleDay + 14) continue;

    const latestBase = converter.toBase(latest, h.security.currencyCode, asOfEpochDay);
    const valueIfHeldToday = st.soldShares * latestBase;
    const missedOrSavedValue = st.soldProceeds - valueIfHeldToday; // >0 = good exit, <0 = sold too early
    const missedOrSavedPct = (missedOrSavedValue / st.soldProceeds) * 100;

    results.push({
      securityUuid: h.security.uuid,
      name: h.security.name,
      lastSaleDate: st.lastSaleDate,
      sharesSoldLastCycle: st.soldShares,
      realizedGain: h.realizedGain,
      proceedsAtSale: st.soldProceeds,
      valueIfHeldToday,
      missedOrSavedValue,
      missedOrSavedPct,
    });
  }

  results.sort((a, b) => Math.abs(b.missedOrSavedValue) - Math.abs(a.missedOrSavedValue));
  return results;
}

// ============================================================================
// 4. MONTE CARLO PROJECTION (Client-side interactive forecast)
// ============================================================================

export interface MonteCarloPoint {
  year: number;
  label: string;
  invested: number;
  p10: number;
  p50: number;
  p90: number;
}

export interface MonteCarloResult {
  points: MonteCarloPoint[];
  etaYearsP10: number | null;
  etaYearsP50: number | null;
  etaYearsP90: number | null;
  finalP10: number;
  finalP50: number;
  finalP90: number;
  finalInvested: number;
}

export function runMonteCarloProjection(params: {
  startValue: number;
  monthlySavings: number;
  expectedAnnualReturnPct: number;
  annualVolatilityPct: number;
  horizonYears: number;
  goalAmount: number;
  simulations?: number;
}): MonteCarloResult {
  const {
    startValue,
    monthlySavings,
    expectedAnnualReturnPct,
    annualVolatilityPct,
    horizonYears,
    goalAmount,
    simulations = 400,
  } = params;

  // expectedAnnualReturnPct is seeded from geometric CAGR (median compound return), which already
  // incorporates -0.5 * sigma^2 volatility drag — use log(1 + mu) * dt so P50 matches the target CAGR!
  const mu = Math.max(-0.95, expectedAnnualReturnPct / 100);
  const sigma = Math.max(0.01, annualVolatilityPct / 100);
  const dt = 1 / 12;
  const drift = Math.log(1 + mu) * dt;
  const volStep = sigma * Math.sqrt(dt);

  // Deterministic PRNG so slider changes are smooth and repeatable
  let seed = 0x5f3759df;
  const rand = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const randNormal = (): number => {
    const u1 = Math.max(1e-7, rand());
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };

  // Store values per year: [year][sim]
  const byYear: number[][] = Array.from({ length: horizonYears + 1 }, () =>
    new Array(simulations)
  );

  for (let s = 0; s < simulations; s++) {
    let val = startValue;
    byYear[0][s] = val;
    for (let y = 1; y <= horizonYears; y++) {
      for (let m = 0; m < 12; m++) {
        val = val * Math.exp(drift + volStep * randNormal()) + monthlySavings;
        if (val < 0) val = 0;
      }
      byYear[y][s] = val;
    }
  }

  const currentYear = new Date().getFullYear();
  const points: MonteCarloPoint[] = [];
  let etaYearsP10: number | null = null;
  let etaYearsP50: number | null = null;
  let etaYearsP90: number | null = null;

  for (let y = 0; y <= horizonYears; y++) {
    const sorted = [...byYear[y]].sort((a, b) => a - b);
    const p10 = sorted[Math.floor(simulations * 0.1)];
    const p50 = sorted[Math.floor(simulations * 0.5)];
    const p90 = sorted[Math.floor(simulations * 0.9)];
    const invested = startValue + monthlySavings * 12 * y;

    if (etaYearsP90 === null && p90 >= goalAmount) etaYearsP90 = y;
    if (etaYearsP50 === null && p50 >= goalAmount) etaYearsP50 = y;
    if (etaYearsP10 === null && p10 >= goalAmount) etaYearsP10 = y;

    points.push({
      year: currentYear + y,
      label: y === 0 ? 'Heute' : `+${y}J`,
      invested: Math.round(invested),
      p10: Math.round(p10),
      p50: Math.round(p50),
      p90: Math.round(p90),
    });
  }

  const last = points[points.length - 1];
  return {
    points,
    etaYearsP10,
    etaYearsP50,
    etaYearsP90,
    finalP10: last.p10,
    finalP50: last.p50,
    finalP90: last.p90,
    finalInvested: last.invested,
  };
}

// ============================================================================
// MATH HELPERS
// ============================================================================

function isWeekday(epochDay: number): boolean {
  const dow = (((epochDay + 4) % 7) + 7) % 7;
  return dow >= 1 && dow <= 5;
}

function computeStdDevAnnualized(returns: number[]): number | null {
  if (returns.length < 15) return null;
  const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
  let sumSq = 0;
  for (const r of returns) {
    const d = r - mean;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / (returns.length - 1)) * Math.sqrt(252) * 100;
}

function computeDownsideDevAnnualized(returns: number[]): number | null {
  if (returns.length < 15) return null;
  let sumNegSq = 0;
  for (const r of returns) {
    if (r < 0) sumNegSq += r * r;
  }
  return Math.sqrt(sumNegSq / returns.length) * Math.sqrt(252) * 100;
}

function pearsonCorrelation(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length);
  if (n < 20) return null;
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < n; i++) {
    meanA += a[i];
    meanB += b[i];
  }
  meanA /= n;
  meanB /= n;
  let cov = 0;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    cov += da * db;
    varA += da * da;
    varB += db * db;
  }
  if (varA < 1e-12 || varB < 1e-12) return null;
  return Number((cov / Math.sqrt(varA * varB)).toFixed(2));
}

function downsample<T>(arr: T[], maxPoints: number): T[] {
  if (arr.length <= maxPoints) return arr;
  const out: T[] = [];
  const step = (arr.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints - 1; i++) {
    out.push(arr[Math.round(i * step)]);
  }
  out.push(arr[arr.length - 1]);
  return out;
}
