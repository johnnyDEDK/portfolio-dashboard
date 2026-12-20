import { CurrencyConverter, getLatestAndPrevPrice, isoToEpochDay } from './currency';
import { computeXirr } from './performance';
import type { AccountBalance, PortfolioClient, SecurityHolding } from './types';

interface FifoLot {
  shares: number;
  costPerShare: number; // in base currency
}

interface SecurityAccumulator {
  lots: FifoLot[];
  realizedGain: number;
  dividendsReceived: number;
  feesPaid: number;
  taxesPaid: number;
  lastPurchasePriceInBase: number;
  cashflows: Array<{ day: number; amount: number }>;
  cashflowsExDiv: Array<{ day: number; amount: number }>;
}

export interface HoldingsResult {
  holdings: SecurityHolding[];
  closedHoldings: SecurityHolding[];
  accounts: AccountBalance[];
  portfolioSecurityValues: Map<string, number>; // portfolioUuid -> market value in base
}

const SHARE_EPSILON = 1e-6;

export function calculateHoldingsAndAccounts(
  client: PortfolioClient,
  converter: CurrencyConverter,
  asOfEpochDay: number
): HoldingsResult {
  const secAcc = new Map<string, SecurityAccumulator>();
  const getAcc = (uuid: string): SecurityAccumulator => {
    let acc = secAcc.get(uuid);
    if (!acc) {
      acc = {
        lots: [],
        realizedGain: 0,
        dividendsReceived: 0,
        feesPaid: 0,
        taxesPaid: 0,
        lastPurchasePriceInBase: 0,
        cashflows: [],
        cashflowsExDiv: [],
      };
      secAcc.set(uuid, acc);
    }
    return acc;
  };

  // Track shares per (portfolioUuid, securityUuid) for per-depot allocation
  const portfolioShares = new Map<string, Map<string, number>>();
  const addPortfolioShares = (portfolioUuid: string | undefined, securityUuid: string | undefined, delta: number) => {
    if (!portfolioUuid || !securityUuid) return;
    let map = portfolioShares.get(portfolioUuid);
    if (!map) {
      map = new Map();
      portfolioShares.set(portfolioUuid, map);
    }
    map.set(securityUuid, (map.get(securityUuid) ?? 0) + delta);
  };

  // Track cash balances per account (in account currency)
  const accountBalances = new Map<string, number>();
  for (const a of client.accounts) {
    accountBalances.set(a.uuid, 0);
  }
  const addCash = (accountUuid: string | undefined, delta: number) => {
    if (!accountUuid) return;
    accountBalances.set(accountUuid, (accountBalances.get(accountUuid) ?? 0) + delta);
  };

  for (const tx of client.transactions) {
    const day = isoToEpochDay(tx.date);
    const amountBase = converter.toBase(tx.amount, tx.currencyCode, day);

    let txFeesBase = 0;
    let txTaxesBase = 0;
    for (const u of tx.units) {
      if (u.type === 'FEE') txFeesBase += converter.toBase(u.amount, u.currencyCode, day);
      if (u.type === 'TAX') txTaxesBase += converter.toBase(u.amount, u.currencyCode, day);
    }

    switch (tx.type) {
      case 'PURCHASE': {
        addCash(tx.accountUuid, -tx.amount);
        if (tx.securityUuid && tx.shares > 0) {
          addPortfolioShares(tx.portfolioUuid, tx.securityUuid, tx.shares);
          const acc = getAcc(tx.securityUuid);
          const costPerShare = amountBase / tx.shares;
          acc.lots.push({ shares: tx.shares, costPerShare });
          acc.lastPurchasePriceInBase = costPerShare;
          acc.feesPaid += txFeesBase;
          acc.taxesPaid += txTaxesBase;
          acc.cashflows.push({ day, amount: -amountBase });
          acc.cashflowsExDiv.push({ day, amount: -amountBase });
        }
        break;
      }
      case 'INBOUND_DELIVERY': {
        if (tx.securityUuid && tx.shares > 0) {
          addPortfolioShares(tx.portfolioUuid, tx.securityUuid, tx.shares);
          const acc = getAcc(tx.securityUuid);
          const costPerShare = amountBase / tx.shares;
          acc.lots.push({ shares: tx.shares, costPerShare });
          acc.lastPurchasePriceInBase = costPerShare;
          acc.feesPaid += txFeesBase;
          acc.taxesPaid += txTaxesBase;
          acc.cashflows.push({ day, amount: -amountBase });
          acc.cashflowsExDiv.push({ day, amount: -amountBase });
        }
        break;
      }
      case 'SALE': {
        addCash(tx.accountUuid, tx.amount);
        if (tx.securityUuid && tx.shares > 0) {
          addPortfolioShares(tx.portfolioUuid, tx.securityUuid, -tx.shares);
          const acc = getAcc(tx.securityUuid);
          const costRemoved = removeFifoShares(acc.lots, tx.shares);
          acc.realizedGain += amountBase - costRemoved;
          acc.feesPaid += txFeesBase;
          acc.taxesPaid += txTaxesBase;
          acc.cashflows.push({ day, amount: amountBase });
          acc.cashflowsExDiv.push({ day, amount: amountBase });
        }
        break;
      }
      case 'OUTBOUND_DELIVERY': {
        if (tx.securityUuid && tx.shares > 0) {
          addPortfolioShares(tx.portfolioUuid, tx.securityUuid, -tx.shares);
          const acc = getAcc(tx.securityUuid);
          const costRemoved = removeFifoShares(acc.lots, tx.shares);
          acc.realizedGain += amountBase - costRemoved;
          acc.feesPaid += txFeesBase;
          acc.taxesPaid += txTaxesBase;
          acc.cashflows.push({ day, amount: amountBase });
          acc.cashflowsExDiv.push({ day, amount: amountBase });
        }
        break;
      }
      case 'SECURITY_TRANSFER': {
        if (tx.securityUuid && tx.shares > 0) {
          addPortfolioShares(tx.portfolioUuid, tx.securityUuid, -tx.shares);
          addPortfolioShares(tx.otherPortfolioUuid, tx.securityUuid, tx.shares);
        }
        break;
      }
      case 'CASH_TRANSFER': {
        addCash(tx.accountUuid, -tx.amount);
        // For cross-currency transfers, gross value unit holds target fx amount if present
        const grossFx = tx.units.find((u) => u.type === 'GROSS_VALUE' && u.fxAmount != null);
        addCash(tx.otherAccountUuid, grossFx?.fxAmount ?? tx.amount);
        break;
      }
      case 'DEPOSIT':
      case 'INTEREST':
      case 'TAX_REFUND':
      case 'FEE_REFUND': {
        addCash(tx.accountUuid, tx.amount);
        if (tx.securityUuid) {
          const acc = getAcc(tx.securityUuid);
          if (tx.type === 'TAX_REFUND') {
            acc.taxesPaid -= amountBase;
            acc.cashflows.push({ day, amount: amountBase });
            acc.cashflowsExDiv.push({ day, amount: amountBase });
          }
          if (tx.type === 'FEE_REFUND') {
            acc.feesPaid -= amountBase;
            acc.cashflows.push({ day, amount: amountBase });
            acc.cashflowsExDiv.push({ day, amount: amountBase });
          }
        }
        break;
      }
      case 'REMOVAL':
      case 'INTEREST_CHARGE': {
        addCash(tx.accountUuid, -tx.amount);
        break;
      }
      case 'DIVIDEND': {
        addCash(tx.accountUuid, tx.amount);
        if (tx.securityUuid) {
          const acc = getAcc(tx.securityUuid);
          acc.dividendsReceived += amountBase;
          acc.taxesPaid += txTaxesBase;
          acc.feesPaid += txFeesBase;
          acc.cashflows.push({ day, amount: amountBase });
        }
        break;
      }
      case 'TAX': {
        addCash(tx.accountUuid, -tx.amount);
        if (tx.securityUuid) {
          const acc = getAcc(tx.securityUuid);
          acc.taxesPaid += amountBase;
          acc.cashflows.push({ day, amount: -amountBase });
          acc.cashflowsExDiv.push({ day, amount: -amountBase });
        }
        break;
      }
      case 'FEE': {
        addCash(tx.accountUuid, -tx.amount);
        if (tx.securityUuid) {
          const acc = getAcc(tx.securityUuid);
          acc.feesPaid += amountBase;
          acc.cashflows.push({ day, amount: -amountBase });
          acc.cashflowsExDiv.push({ day, amount: -amountBase });
        }
        break;
      }
    }
  }

  // Build AccountBalance list
  const accounts: AccountBalance[] = client.accounts.map((account) => {
    const balance = accountBalances.get(account.uuid) ?? 0;
    const balanceInBase = converter.toBase(balance, account.currencyCode, asOfEpochDay);
    return { account, balance, balanceInBase };
  });

  // Build SecurityHolding lists
  const securityMap = new Map(client.securities.map((s) => [s.uuid, s]));
  const openHoldings: SecurityHolding[] = [];
  const closedHoldings: SecurityHolding[] = [];

  for (const security of client.securities) {
    const acc = secAcc.get(security.uuid);
    if (!acc) continue;

    let shares = 0;
    let costBasis = 0;
    for (const lot of acc.lots) {
      shares += lot.shares;
      costBasis += lot.shares * lot.costPerShare;
    }

    const { latest, prev } = getLatestAndPrevPrice(security);
    const currentPrice = latest > 0 ? latest : acc.lastPurchasePriceInBase;
    const currentPriceInBase =
      latest > 0 ? converter.toBase(latest, security.currencyCode, asOfEpochDay) : acc.lastPurchasePriceInBase;

    const isOpen = shares > SHARE_EPSILON;
    const marketValue = isOpen ? shares * currentPriceInBase : 0;
    const avgBuyPrice = isOpen && shares > 0 ? costBasis / shares : 0;
    const unrealizedGain = isOpen ? marketValue - costBasis : 0;
    const unrealizedGainPct = isOpen && costBasis > 0.005 ? (unrealizedGain / costBasis) * 100 : 0;

    let dayChangePct: number | null = null;
    let dayChangeValue: number | null = null;
    if (isOpen && latest > 0 && prev != null && prev > 0) {
      dayChangePct = ((latest - prev) / prev) * 100;
      const prevInBase = converter.toBase(prev, security.currencyCode, asOfEpochDay);
      dayChangeValue = shares * (currentPriceInBase - prevInBase);
    }

    // Per-security annualized XIRR (incl. dividends vs. excl. dividends)
    // Require >= 30 days holding duration so short-term trades don't explode into +700% annualization artifacts!
    const xirrFlows = [...acc.cashflows];
    const xirrFlowsExDiv = [...acc.cashflowsExDiv];
    if (isOpen && marketValue > 0.01) {
      xirrFlows.push({ day: asOfEpochDay, amount: marketValue });
      xirrFlowsExDiv.push({ day: asOfEpochDay, amount: marketValue });
    }
    const minFlowDay =
      xirrFlows.length > 0 ? Math.min(...xirrFlows.map((f) => f.day)) : asOfEpochDay;
    const maxFlowDay =
      xirrFlows.length > 0 ? Math.max(...xirrFlows.map((f) => f.day)) : asOfEpochDay;
    const hasMinHoldingPeriod = maxFlowDay - minFlowDay >= 30;

    const rawXirr = hasMinHoldingPeriod ? computeXirr(xirrFlows) : null;
    const xirrPct = rawXirr != null && Math.abs(rawXirr) < 10 ? rawXirr * 100 : null;
    const rawXirrExDiv = hasMinHoldingPeriod ? computeXirr(xirrFlowsExDiv) : null;
    const xirrExDivPct =
      rawXirrExDiv != null && Math.abs(rawXirrExDiv) < 10 ? rawXirrExDiv * 100 : null;

    const holding: SecurityHolding = {
      security,
      shares: isOpen ? shares : 0,
      currentPrice,
      currentPriceInBase,
      marketValue,
      costBasis: isOpen ? costBasis : 0,
      avgBuyPrice,
      unrealizedGain,
      unrealizedGainPct,
      realizedGain: acc.realizedGain,
      dividendsReceived: acc.dividendsReceived,
      feesPaid: acc.feesPaid,
      taxesPaid: acc.taxesPaid,
      xirrPct,
      xirrExDivPct,
      weightPct: 0,
      dayChangePct,
      dayChangeValue,
    };

    if (isOpen) {
      openHoldings.push(holding);
    } else if (
      Math.abs(acc.realizedGain) > 0.01 ||
      acc.dividendsReceived > 0.01 ||
      acc.feesPaid > 0.01
    ) {
      closedHoldings.push(holding);
    }
  }

  // Sort open holdings by market value descending and assign weight %
  openHoldings.sort((a, b) => b.marketValue - a.marketValue);
  const totalSecValue = openHoldings.reduce((s, h) => s + h.marketValue, 0);
  if (totalSecValue > 0) {
    for (const h of openHoldings) {
      h.weightPct = (h.marketValue / totalSecValue) * 100;
    }
  }

  closedHoldings.sort((a, b) => Math.abs(b.realizedGain) - Math.abs(a.realizedGain));

  // Compute per-portfolio market values
  const portfolioSecurityValues = new Map<string, number>();
  for (const [portfolioUuid, secSharesMap] of portfolioShares.entries()) {
    let val = 0;
    for (const [secUuid, sh] of secSharesMap.entries()) {
      if (sh <= SHARE_EPSILON) continue;
      const sec = securityMap.get(secUuid);
      if (!sec) continue;
      const { latest } = getLatestAndPrevPrice(sec);
      const priceBase =
        latest > 0
          ? converter.toBase(latest, sec.currencyCode, asOfEpochDay)
          : (secAcc.get(secUuid)?.lastPurchasePriceInBase ?? 0);
      val += sh * priceBase;
    }
    portfolioSecurityValues.set(portfolioUuid, val);
  }

  return {
    holdings: openHoldings,
    closedHoldings,
    accounts,
    portfolioSecurityValues,
  };
}

function removeFifoShares(lots: FifoLot[], sharesToRemove: number): number {
  let remaining = sharesToRemove;
  let totalCostRemoved = 0;
  while (remaining > SHARE_EPSILON && lots.length > 0) {
    const head = lots[0];
    if (head.shares <= remaining + SHARE_EPSILON) {
      totalCostRemoved += head.shares * head.costPerShare;
      remaining -= head.shares;
      lots.shift();
    } else {
      totalCostRemoved += remaining * head.costPerShare;
      head.shares -= remaining;
      remaining = 0;
    }
  }
  return totalCostRemoved;
}
