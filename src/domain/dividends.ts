import { CurrencyConverter, isoToEpochDay } from './currency';
import type {
  DividendBySecurity,
  DividendMonthlyPoint,
  DividendSummary,
  DividendYearlyPoint,
  PortfolioClient,
  SecurityHolding,
} from './types';

export function calculateDividends(
  client: PortfolioClient,
  converter: CurrencyConverter,
  holdings: SecurityHolding[],
  asOfEpochDay: number
): DividendSummary {
  const securityMap = new Map(client.securities.map((s) => [s.uuid, s]));
  const holdingMap = new Map(holdings.map((h) => [h.security.uuid, h]));

  const monthlyMap = new Map<string, DividendMonthlyPoint>();
  const yearlyMap = new Map<number, DividendYearlyPoint>();
  const secMap = new Map<
    string,
    { securityUuid: string; name: string; net: number; gross: number; taxes: number; count: number; ttmNet: number }
  >();

  let totalNet = 0;
  let totalGross = 0;
  let totalTaxes = 0;
  let totalInterest = 0;
  let trailing12MonthsNet = 0;
  let ytdNet = 0;

  const asOfDate = new Date(asOfEpochDay * 86_400_000);
  const currentYear = asOfDate.getUTCFullYear();
  const ttmCutoffDay = asOfEpochDay - 365;

  const ensureMonth = (ym: string, year: number, monthIndex: number): DividendMonthlyPoint => {
    let m = monthlyMap.get(ym);
    if (!m) {
      m = { month: ym, year, monthIndex, gross: 0, taxes: 0, net: 0, interest: 0 };
      monthlyMap.set(ym, m);
    }
    return m;
  };

  const ensureYear = (year: number): DividendYearlyPoint => {
    let y = yearlyMap.get(year);
    if (!y) {
      y = { year, net: 0, gross: 0, taxes: 0, interest: 0, monthlyAvg: 0, byMonth: new Array(12).fill(0) };
      yearlyMap.set(year, y);
    }
    return y;
  };

  for (const tx of client.transactions) {
    if (tx.type !== 'DIVIDEND' && tx.type !== 'INTEREST' && tx.type !== 'INTEREST_CHARGE') {
      continue;
    }

    const day = isoToEpochDay(tx.date);
    const year = Number(tx.date.slice(0, 4));
    const monthIndex = Number(tx.date.slice(5, 7)) - 1;
    const ym = tx.date.slice(0, 7);

    const amountBase = converter.toBase(tx.amount, tx.currencyCode, day);
    const m = ensureMonth(ym, year, monthIndex);
    const y = ensureYear(year);

    if (tx.type === 'DIVIDEND') {
      let taxesBase = 0;
      let feesBase = 0;
      for (const u of tx.units) {
        if (u.type === 'TAX') taxesBase += converter.toBase(u.amount, u.currencyCode, day);
        if (u.type === 'FEE') feesBase += converter.toBase(u.amount, u.currencyCode, day);
      }
      const net = amountBase;
      const gross = amountBase + taxesBase + feesBase;

      totalNet += net;
      totalGross += gross;
      totalTaxes += taxesBase;

      if (day >= ttmCutoffDay && day <= asOfEpochDay) {
        trailing12MonthsNet += net;
      }
      if (year === currentYear) {
        ytdNet += net;
      }

      m.net += net;
      m.gross += gross;
      m.taxes += taxesBase;

      y.net += net;
      y.gross += gross;
      y.taxes += taxesBase;
      y.byMonth[monthIndex] += net;

      if (tx.securityUuid) {
        const sec = securityMap.get(tx.securityUuid);
        let entry = secMap.get(tx.securityUuid);
        if (!entry) {
          entry = {
            securityUuid: tx.securityUuid,
            name: sec?.name ?? 'Wertpapier',
            net: 0,
            gross: 0,
            taxes: 0,
            count: 0,
            ttmNet: 0,
          };
          secMap.set(tx.securityUuid, entry);
        }
        entry.net += net;
        entry.gross += gross;
        entry.taxes += taxesBase;
        entry.count += 1;
        if (day >= ttmCutoffDay && day <= asOfEpochDay) {
          entry.ttmNet += net;
        }
      }
    } else if (tx.type === 'INTEREST') {
      totalInterest += amountBase;
      m.interest += amountBase;
      y.interest += amountBase;
    } else if (tx.type === 'INTEREST_CHARGE') {
      totalInterest -= amountBase;
      m.interest -= amountBase;
      y.interest -= amountBase;
    }
  }

  const monthly = Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month));
  const yearly = Array.from(yearlyMap.values())
    .sort((a, b) => a.year - b.year)
    .map((y) => {
      const monthsElapsed = y.year === currentYear ? Math.max(1, asOfDate.getUTCMonth() + 1) : 12;
      return { ...y, monthlyAvg: y.net / monthsElapsed };
    });

  const bySecurity: DividendBySecurity[] = Array.from(secMap.values())
    .map((s) => {
      const h = holdingMap.get(s.securityUuid);
      const yieldOnCostPct =
        h && h.costBasis > 1 && s.ttmNet > 0 ? (s.ttmNet / h.costBasis) * 100 : null;
      return {
        securityUuid: s.securityUuid,
        name: s.name,
        net: s.net,
        gross: s.gross,
        taxes: s.taxes,
        count: s.count,
        yieldOnCostPct,
      };
    })
    .sort((a, b) => b.net - a.net);

  return {
    totalNet,
    totalGross,
    totalTaxes,
    totalInterest,
    trailing12MonthsNet,
    ytdNet,
    monthly,
    yearly,
    bySecurity,
  };
}
