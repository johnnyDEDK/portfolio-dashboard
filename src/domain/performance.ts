import {
  CurrencyConverter,
  epochDayToIso,
  getLatestAndPrevPrice,
  getPriceOnOrBefore,
  isoToEpochDay,
} from './currency';
import type {
  AccountBalance,
  PerformanceSummary,
  PortfolioClient,
  Security,
  SecurityHolding,
  TimeRangeKey,
  TimeSeriesPoint,
} from './types';

export interface DailyState {
  epochDay: number;
  date: string;
  securitiesValue: number;
  cashValue: number;
  totalValue: number;
  inboundFlow: number; // external inflows (>= 0)
  outboundFlow: number; // external outflows (>= 0)
  externalFlow: number; // inboundFlow - outboundFlow
  netSecurityBuys: number; // purchases + inbound deliveries - sales - outbound deliveries
  cumulativeInvested: number;
  dividends: number;
  interest: number;
  fees: number;
  taxes: number;
}

/**
 * Computes full daily valuation history once so switching time ranges (1M/1Y/YTD/ALL) is instantaneous.
 */
export class PerformanceCalculator {
  private readonly daily: DailyState[];
  private readonly holdings: SecurityHolding[];
  private readonly closedHoldings: SecurityHolding[];
  private readonly accounts: AccountBalance[];

  constructor(
    client: PortfolioClient,
    converter: CurrencyConverter,
    holdings: SecurityHolding[],
    closedHoldings: SecurityHolding[],
    accounts: AccountBalance[],
    asOfEpochDay: number
  ) {
    this.holdings = holdings;
    this.closedHoldings = closedHoldings;
    this.accounts = accounts;
    this.daily = buildDailyHistory(client, converter, asOfEpochDay);
  }

  /**
   * Exposes the daily state slice and previous day before the slice for benchmark / what-if simulations.
   */
  getRangeSlice(range: TimeRangeKey): { slice: DailyState[]; prevBeforeSlice: DailyState | null } {
    if (this.daily.length === 0) return { slice: [], prevBeforeSlice: null };
    const lastDay = this.daily[this.daily.length - 1];
    const startEpochDay = computeStartDay(lastDay.epochDay, range, this.daily[0].epochDay);
    let startIdx = 0;
    for (let i = 0; i < this.daily.length; i++) {
      if (this.daily[i].epochDay >= startEpochDay) {
        startIdx = i;
        break;
      }
    }
    return {
      slice: this.daily.slice(startIdx),
      prevBeforeSlice: startIdx > 0 ? this.daily[startIdx - 1] : null,
    };
  }

  /**
   * Returns the UN-downsampled daily TTWROR index (`1.0` = start of range) for accurate
   * statistical analytics (weekly correlations, beta, etc.) without chart downsampling gaps.
   */
  getDailyTtwrorIndex(
    range: TimeRangeKey
  ): Array<{ epochDay: number; date: string; ttwrorIndex: number }> {
    const { slice, prevBeforeSlice } = this.getRangeSlice(range);
    if (slice.length === 0) return [];
    let ttwrorIndex = 1.0;
    let prevVal = prevBeforeSlice ? prevBeforeSlice.totalValue : 0;
    const out: Array<{ epochDay: number; date: string; ttwrorIndex: number }> = [];
    for (const d of slice) {
      const denom = prevVal + d.inboundFlow;
      if (denom > 0.01) {
        const dailyReturn = (d.totalValue - prevVal - d.externalFlow) / denom;
        if (Number.isFinite(dailyReturn) && dailyReturn > -0.99 && dailyReturn < 5) {
          ttwrorIndex *= 1 + dailyReturn;
        }
      }
      prevVal = d.totalValue;
      out.push({ epochDay: d.epochDay, date: d.date, ttwrorIndex });
    }
    return out;
  }

  getSummary(range: TimeRangeKey): PerformanceSummary {
    if (this.daily.length === 0) {
      const today = new Date().toISOString().slice(0, 10);
      return {
        totalValue: 0,
        startTotalValue: 0,
        securitiesValue: 0,
        cashValue: 0,
        securitiesDeltaInRange: 0,
        cashDeltaInRange: 0,
        investedCapital: 0,
        openCostBasisTotal: 0,
        netFlowsInRange: 0,
        netSecuritiesInvestedInRange: 0,
        totalGain: 0,
        unrealizedGain: 0,
        realizedGain: 0,
        dividendsTotal: 0,
        interestTotal: 0,
        feesTotal: 0,
        taxesTotal: 0,
        ttwrorPct: 0,
        ttwrorAnnualizedPct: null,
        irrPct: null,
        dayChangeValue: 0,
        dayChangePct: 0,
        maxDrawdownPct: 0,
        rangeStart: today,
        rangeEnd: today,
        timeSeries: [],
      };
    }

    const lastDay = this.daily[this.daily.length - 1];
    const startEpochDay = computeStartDay(lastDay.epochDay, range, this.daily[0].epochDay);

    let startIdx = 0;
    for (let i = 0; i < this.daily.length; i++) {
      if (this.daily[i].epochDay >= startEpochDay) {
        startIdx = i;
        break;
      }
    }

    const slice = this.daily.slice(startIdx);
    const prevBeforeSlice = startIdx > 0 ? this.daily[startIdx - 1] : null;

    // Calculate TTWROR series & max drawdown over the selected range
    let ttwrorIndex = 1.0;
    let peakIndex = 1.0;
    let maxDrawdown = 0;

    let rangeDividends = 0;
    let rangeInterest = 0;
    let rangeFees = 0;
    let rangeTaxes = 0;
    let rangeNetFlows = 0;
    let rangeNetSecBuys = 0;

    const cashflowsForIrr: Array<{ day: number; amount: number }> = [];
    const startValue = prevBeforeSlice ? prevBeforeSlice.totalValue : 0;
    const irrStartDay = prevBeforeSlice ? prevBeforeSlice.epochDay : slice[0].epochDay;
    if (startValue > 0.01) {
      cashflowsForIrr.push({ day: irrStartDay, amount: -startValue });
    }

    const fullSeries: TimeSeriesPoint[] = [];
    let prevVal = startValue;

    for (let i = 0; i < slice.length; i++) {
      const d = slice[i];
      rangeDividends += d.dividends;
      rangeInterest += d.interest;
      rangeFees += d.fees;
      rangeTaxes += d.taxes;
      rangeNetFlows += d.externalFlow;
      rangeNetSecBuys += d.netSecurityBuys;

      if (Math.abs(d.externalFlow) > 0.001) {
        cashflowsForIrr.push({ day: d.epochDay, amount: -d.externalFlow });
      }

      // Daily return matching Portfolio Performance ClientIndex.java:
      // delta = totalValue - prevVal - (inbound - outbound), denom = prevVal + inbound
      const denom = prevVal + d.inboundFlow;
      if (denom > 1) {
        const delta = d.totalValue - prevVal - d.externalFlow;
        const dailyReturn = delta / denom;
        if (Number.isFinite(dailyReturn) && dailyReturn > -0.99 && dailyReturn < 5) {
          ttwrorIndex *= 1 + dailyReturn;
        }
      }
      prevVal = d.totalValue;

      if (ttwrorIndex > peakIndex) peakIndex = ttwrorIndex;
      const dd = peakIndex > 0 ? (ttwrorIndex - peakIndex) / peakIndex : 0;
      if (dd < maxDrawdown) maxDrawdown = dd;

      fullSeries.push({
        date: d.date,
        totalValue: d.totalValue,
        securitiesValue: d.securitiesValue,
        cashValue: d.cashValue,
        investedCapital: d.cumulativeInvested,
        gain: d.totalValue - d.cumulativeInvested,
        ttwrorPct: (ttwrorIndex - 1) * 100,
      });
    }

    const endValue = lastDay.totalValue;
    if (endValue > 0.01) {
      cashflowsForIrr.push({ day: lastDay.epochDay, amount: endValue });
    }

    const irr = computeXirr(cashflowsForIrr);

    // Current snapshot totals from holdings + accounts (authoritative)
    const securitiesValue = this.holdings.reduce((s, h) => s + h.marketValue, 0);
    const cashValue = this.accounts.reduce((s, a) => s + a.balanceInBase, 0);
    const totalValue = securitiesValue + cashValue;
    const unrealizedGain = this.holdings.reduce((s, h) => s + h.unrealizedGain, 0);
    const realizedGain =
      this.holdings.reduce((s, h) => s + h.realizedGain, 0) +
      this.closedHoldings.reduce((s, h) => s + h.realizedGain, 0);

    // Day change ("Letzter Tag"): compare latest total value against previous trading day close
    let dayChangeValue = 0;
    let dayChangePct = 0;
    if (this.daily.length >= 2) {
      // Find the most recent weekday (Mon-Fri), then pick the trading day immediately before it
      let latestTradingIdx = this.daily.length - 1;
      while (latestTradingIdx > 0 && !isWeekday(this.daily[latestTradingIdx].epochDay)) {
        latestTradingIdx--;
      }
      let prevTradingIdx = Math.max(0, latestTradingIdx - 1);
      while (prevTradingIdx > 0 && !isWeekday(this.daily[prevTradingIdx].epochDay)) {
        prevTradingIdx--;
      }
      const prevDay = this.daily[prevTradingIdx];
      let flowsSincePrev = 0;
      let inboundSincePrev = 0;
      for (let i = prevTradingIdx + 1; i < this.daily.length; i++) {
        flowsSincePrev += this.daily[i].externalFlow;
        inboundSincePrev += this.daily[i].inboundFlow;
      }
      dayChangeValue = totalValue - prevDay.totalValue - flowsSincePrev;
      const dayBase = prevDay.totalValue + inboundSincePrev;
      dayChangePct = dayBase > 0.01 ? (dayChangeValue / dayBase) * 100 : 0;
    }

    // Range gain: endValue - startValue - rangeNetFlows
    const totalGain =
      range === 'ALL'
        ? totalValue - lastDay.cumulativeInvested
        : endValue - startValue - rangeNetFlows;

    const spanDays = Math.max(1, lastDay.epochDay - slice[0].epochDay);
    const ttwrorPct = (ttwrorIndex - 1) * 100;
    const ttwrorAnnualizedPct =
      spanDays >= 30 && ttwrorIndex > 0
        ? (Math.pow(ttwrorIndex, 365 / spanDays) - 1) * 100
        : null;

    // Downsample chart series to max ~260 points for smooth mobile rendering (always keeping first & last)
    const timeSeries = downsampleSeries(fullSeries, 260);

    const startSecuritiesValue = prevBeforeSlice ? prevBeforeSlice.securitiesValue : 0;
    const startCashValue = prevBeforeSlice ? prevBeforeSlice.cashValue : 0;
    const openCostBasisTotal = this.holdings.reduce((s, h) => s + h.costBasis, 0);

    return {
      totalValue,
      startTotalValue: startValue,
      securitiesValue,
      cashValue,
      securitiesDeltaInRange: securitiesValue - startSecuritiesValue,
      cashDeltaInRange: cashValue - startCashValue,
      investedCapital: lastDay.cumulativeInvested,
      openCostBasisTotal,
      netFlowsInRange: rangeNetFlows,
      netSecuritiesInvestedInRange: rangeNetSecBuys,
      totalGain,
      unrealizedGain,
      realizedGain,
      dividendsTotal: rangeDividends,
      interestTotal: rangeInterest,
      feesTotal: rangeFees,
      taxesTotal: rangeTaxes,
      ttwrorPct,
      ttwrorAnnualizedPct,
      irrPct: irr != null ? irr * 100 : null,
      dayChangeValue,
      dayChangePct,
      maxDrawdownPct: maxDrawdown * 100,
      rangeStart: slice[0].date,
      rangeEnd: lastDay.date,
      timeSeries,
    };
  }
}

function buildDailyHistory(
  client: PortfolioClient,
  converter: CurrencyConverter,
  asOfEpochDay: number
): DailyState[] {
  if (client.transactions.length === 0) return [];

  const firstDay = isoToEpochDay(client.transactions[0].date);
  const lastDay = Math.max(asOfEpochDay, isoToEpochDay(client.transactions[client.transactions.length - 1].date));

  const securityMap = new Map<string, Security>(client.securities.map((s) => [s.uuid, s]));
  const accountCurrencyMap = new Map<string, string>(client.accounts.map((a) => [a.uuid, a.currencyCode]));

  // Group transactions by epochDay
  const txByDay = new Map<number, typeof client.transactions>();
  for (const tx of client.transactions) {
    const day = isoToEpochDay(tx.date);
    let list = txByDay.get(day);
    if (!list) {
      list = [];
      txByDay.set(day, list);
    }
    list.push(tx);
  }

  const sharesHeld = new Map<string, number>();
  const lastFallbackPrice = new Map<string, number>();
  const cashByAccount = new Map<string, number>();

  let cumulativeInvested = 0;
  const result: DailyState[] = [];

  for (let day = firstDay; day <= lastDay; day++) {
    let inboundFlow = 0;
    let outboundFlow = 0;
    let netSecurityBuys = 0;
    let dividends = 0;
    let interest = 0;
    let fees = 0;
    let taxes = 0;

    const dayTxs = txByDay.get(day);
    if (dayTxs) {
      for (const tx of dayTxs) {
        const amountBase = converter.toBase(tx.amount, tx.currencyCode, day);

        for (const u of tx.units) {
          if (u.type === 'FEE') fees += converter.toBase(u.amount, u.currencyCode, day);
          if (u.type === 'TAX') taxes += converter.toBase(u.amount, u.currencyCode, day);
        }

        const addCash = (accUuid: string | undefined, delta: number) => {
          if (!accUuid) return;
          cashByAccount.set(accUuid, (cashByAccount.get(accUuid) ?? 0) + delta);
        };

        switch (tx.type) {
          case 'DEPOSIT':
            addCash(tx.accountUuid, tx.amount);
            inboundFlow += amountBase;
            break;
          case 'REMOVAL':
            addCash(tx.accountUuid, -tx.amount);
            outboundFlow += amountBase;
            break;
          case 'PURCHASE':
            addCash(tx.accountUuid, -tx.amount);
            netSecurityBuys += amountBase;
            if (tx.securityUuid && tx.shares > 0) {
              sharesHeld.set(tx.securityUuid, (sharesHeld.get(tx.securityUuid) ?? 0) + tx.shares);
              lastFallbackPrice.set(tx.securityUuid, amountBase / tx.shares);
            }
            break;
          case 'SALE':
            addCash(tx.accountUuid, tx.amount);
            netSecurityBuys -= amountBase;
            if (tx.securityUuid && tx.shares > 0) {
              const next = (sharesHeld.get(tx.securityUuid) ?? 0) - tx.shares;
              if (next <= 1e-6) sharesHeld.delete(tx.securityUuid);
              else sharesHeld.set(tx.securityUuid, next);
            }
            break;
          case 'INBOUND_DELIVERY':
            if (tx.securityUuid && tx.shares > 0) {
              sharesHeld.set(tx.securityUuid, (sharesHeld.get(tx.securityUuid) ?? 0) + tx.shares);
              lastFallbackPrice.set(tx.securityUuid, amountBase / tx.shares);
            }
            inboundFlow += amountBase;
            netSecurityBuys += amountBase;
            break;
          case 'OUTBOUND_DELIVERY':
            if (tx.securityUuid && tx.shares > 0) {
              const next = (sharesHeld.get(tx.securityUuid) ?? 0) - tx.shares;
              if (next <= 1e-6) sharesHeld.delete(tx.securityUuid);
              else sharesHeld.set(tx.securityUuid, next);
            }
            outboundFlow += amountBase;
            netSecurityBuys -= amountBase;
            break;
          case 'CASH_TRANSFER': {
            addCash(tx.accountUuid, -tx.amount);
            const grossFx = tx.units.find((u) => u.type === 'GROSS_VALUE' && u.fxAmount != null);
            addCash(tx.otherAccountUuid, grossFx?.fxAmount ?? tx.amount);
            break;
          }
          case 'DIVIDEND':
            addCash(tx.accountUuid, tx.amount);
            dividends += amountBase;
            break;
          case 'INTEREST':
            addCash(tx.accountUuid, tx.amount);
            interest += amountBase;
            break;
          case 'INTEREST_CHARGE':
            addCash(tx.accountUuid, -tx.amount);
            interest -= amountBase;
            break;
          case 'TAX':
            addCash(tx.accountUuid, -tx.amount);
            taxes += amountBase;
            break;
          case 'TAX_REFUND':
            addCash(tx.accountUuid, tx.amount);
            taxes -= amountBase;
            break;
          case 'FEE':
            addCash(tx.accountUuid, -tx.amount);
            fees += amountBase;
            break;
          case 'FEE_REFUND':
            addCash(tx.accountUuid, tx.amount);
            fees -= amountBase;
            break;
          case 'SECURITY_TRANSFER':
            // Net total shares unchanged across portfolios
            break;
        }
      }
    }

    const externalFlow = inboundFlow - outboundFlow;
    cumulativeInvested += externalFlow;

    // Evaluate securities market value on `day`
    let securitiesValue = 0;
    for (const [secUuid, shares] of sharesHeld.entries()) {
      if (shares <= 1e-6) continue;
      const sec = securityMap.get(secUuid);
      if (!sec) continue;
      const quote =
        day === asOfEpochDay
          ? getLatestAndPrevPrice(sec).latest || getPriceOnOrBefore(sec.prices, day)
          : getPriceOnOrBefore(sec.prices, day);
      const priceBase =
        quote > 0
          ? converter.toBase(quote, sec.currencyCode, day)
          : (lastFallbackPrice.get(secUuid) ?? 0);
      securitiesValue += shares * priceBase;
    }

    // Evaluate cash value on `day`
    let cashValue = 0;
    for (const [accUuid, bal] of cashByAccount.entries()) {
      if (Math.abs(bal) < 1e-4) continue;
      cashValue += converter.toBase(bal, accountCurrencyMap.get(accUuid), day);
    }

    result.push({
      epochDay: day,
      date: epochDayToIso(day),
      securitiesValue,
      cashValue,
      totalValue: securitiesValue + cashValue,
      inboundFlow,
      outboundFlow,
      externalFlow,
      netSecurityBuys,
      cumulativeInvested,
      dividends,
      interest,
      fees,
      taxes,
    });
  }

  return result;
}

function isWeekday(epochDay: number): boolean {
  const dow = (((epochDay + 4) % 7) + 7) % 7;
  return dow >= 1 && dow <= 5;
}

function computeStartDay(lastDay: number, range: TimeRangeKey, firstDay: number): number {
  const lastDate = new Date(lastDay * 86_400_000);
  switch (range) {
    case '1M':
      return Math.max(firstDay, lastDay - 30);
    case '3M':
      return Math.max(firstDay, lastDay - 91);
    case '6M':
      return Math.max(firstDay, lastDay - 182);
    case 'YTD': {
      const jan1 = Date.UTC(lastDate.getUTCFullYear(), 0, 1) / 86_400_000;
      return Math.max(firstDay, Math.floor(jan1));
    }
    case '1Y':
      return Math.max(firstDay, lastDay - 365);
    case '3Y':
      return Math.max(firstDay, lastDay - 365 * 3);
    case '5Y':
      return Math.max(firstDay, lastDay - 365 * 5);
    case 'ALL':
    default:
      return firstDay;
  }
}

function downsampleSeries(points: TimeSeriesPoint[], maxPoints: number): TimeSeriesPoint[] {
  if (points.length <= maxPoints) return points;
  const out: TimeSeriesPoint[] = [];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints - 1; i++) {
    out.push(points[Math.round(i * step)]);
  }
  out.push(points[points.length - 1]);
  return out;
}

/**
 * Computes annualized XIRR / IZF using Newton-Raphson with bisection fallback.
 */
export function computeXirr(cashflows: Array<{ day: number; amount: number }>): number | null {
  if (cashflows.length < 2) return null;
  const hasPos = cashflows.some((c) => c.amount > 0);
  const hasNeg = cashflows.some((c) => c.amount < 0);
  if (!hasPos || !hasNeg) return null;

  const t0 = cashflows[0].day;
  const totalDays = cashflows[cashflows.length - 1].day - t0;
  if (totalDays < 7) return null; // Too short to annualize meaningfully

  const npv = (rate: number): number => {
    let sum = 0;
    for (const cf of cashflows) {
      const years = (cf.day - t0) / 365.0;
      sum += cf.amount / Math.pow(1 + rate, years);
    }
    return sum;
  };

  const dNpv = (rate: number): number => {
    let sum = 0;
    for (const cf of cashflows) {
      const years = (cf.day - t0) / 365.0;
      if (years === 0) continue;
      sum -= (years * cf.amount) / Math.pow(1 + rate, years + 1);
    }
    return sum;
  };

  // Try Newton-Raphson from a few starting guesses
  for (const guess of [0.08, 0.0, 0.2, -0.1]) {
    let r = guess;
    for (let iter = 0; iter < 50; iter++) {
      if (r <= -0.9999 || r > 50) break;
      const f = npv(r);
      if (Math.abs(f) < 1e-4) return r;
      const df = dNpv(r);
      if (Math.abs(df) < 1e-12) break;
      const next = r - f / df;
      if (!Number.isFinite(next)) break;
      if (Math.abs(next - r) < 1e-7) {
        if (Math.abs(npv(next)) < 1e-2) return next;
        break;
      }
      r = next;
    }
  }

  // Fallback: bisection on [-0.99, 10.0]
  let lo = -0.99;
  let hi = 10.0;
  let fLo = npv(lo);
  const fHi = npv(hi);
  if (fLo * fHi > 0) return null;

  for (let iter = 0; iter < 80; iter++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-4 || hi - lo < 1e-7) return mid;
    if (fLo * fMid <= 0) {
      hi = mid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}
