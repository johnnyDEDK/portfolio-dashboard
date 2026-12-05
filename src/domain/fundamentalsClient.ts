import type { Security } from './types';
import {
  buildCompanySearchCandidates,
  foldLatinText,
  getKnownPrimaryTicker,
  getTradingViewExchangeTickers,
  mapExtraEtfToFundamentals,
  mapTradingViewRow,
  pickBestTradingViewDescriptionRow,
  pickBestTradingViewRow,
  TV_SCANNER_COLUMNS,
  type SecurityFundamentals,
} from './fundamentalsMapper';
import { getFundamentalsKey } from './watchlistAdvisor';

const TV_SCAN_URL = 'https://scanner.tradingview.com/global/scan';

/**
 * Simple CORS POST to TradingView Scanner (`Content-Type: text/plain` avoids CORS preflight
 * and TradingView echoes `Access-Control-Allow-Origin: <origin>` directly to the browser!).
 */
async function postTradingViewDirect(
  body: Record<string, unknown>
): Promise<Array<{ s?: string; d?: unknown[] }> | null> {
  try {
    const resp = await fetch(TV_SCAN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      credentials: 'omit',
      body: JSON.stringify(body),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { data?: Array<{ s?: string; d?: unknown[] }> };
    return Array.isArray(json?.data) ? json.data : null;
  } catch {
    return null;
  }
}

async function fetchExtraEtfDirect(
  isin: string,
  key: string
): Promise<SecurityFundamentals | null> {
  try {
    const resp = await fetch(
      `https://extraetf.com/api-v2/detail/?isin=${encodeURIComponent(isin)}`,
      { credentials: 'omit' }
    );
    if (!resp.ok) return null;
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('json')) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const raw = (await resp.json()) as { results?: any[] };
    return mapExtraEtfToFundamentals(key, raw?.results?.[0]);
  } catch {
    return null;
  }
}

const US_BANK_FDIC_CERT_CLIENT: Record<string, number> = {
  JPM: 628,
  C: 7213,
  GS: 33124,
  STT: 14,
  BAC: 3510,
  WFC: 3511,
  MS: 32992,
  AXP: 27471,
  SCHW: 57450,
  USB: 6548,
  PNC: 6384,
  BK: 639,
};

async function fetchFdicBankDirectFallback(symbol: string): Promise<{
  bankCet1RatioPct: number | null;
  bankNetInterestMarginPct: number | null;
  bankNplRatioPct: number | null;
} | null> {
  const cert = US_BANK_FDIC_CERT_CLIENT[symbol.trim().toUpperCase()];
  if (!cert) return null;
  try {
    const resp = await fetch(
      `https://api.fdic.gov/banks/financials?filters=CERT:${cert}&fields=REPDTE,NIMY,IDT1CER,NCLNLSR&sort_by=REPDTE&sort_order=DESC&limit=1`,
      { credentials: 'omit' }
    );
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      data?: Array<{ data?: { IDT1CER?: number; NIMY?: number; NCLNLSR?: number } }>;
    };
    const row = json.data?.[0]?.data;
    if (!row) return null;
    const toNum = (v: unknown, min: number, max: number): number | null =>
      typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Number(v.toFixed(2)) : null;
    return {
      bankCet1RatioPct: toNum(row.IDT1CER, 2, 45),
      bankNetInterestMarginPct: toNum(row.NIMY, -2, 25),
      bankNplRatioPct: toNum(row.NCLNLSR, 0, 35),
    };
  } catch {
    return null;
  }
}

async function enrichUsStockWithSecEdgar(
  f: SecurityFundamentals
): Promise<SecurityFundamentals> {
  const ex = f.exchange.toUpperCase();
  const isUsListing =
    !f.isEtf &&
    (ex === 'NASDAQ' || ex === 'NYSE' || ex === 'AMEX' || f.currency === 'USD') &&
    /^[A-Z]{1,5}$/.test(f.symbol.toUpperCase());
  if (!isUsListing) return f;

  try {
    const params = new URLSearchParams({ secTicker: f.symbol.toUpperCase() });
    if (f.fcfMarginPct != null) params.set('fcfMargin', String(f.fcfMarginPct));
    const resp = await fetch(`/api/fundamentals?${params.toString()}`);
    const ct = resp.headers.get('content-type') || '';
    if (!resp.ok || !ct.includes('json')) {
      // Static-host fallback: try direct CORS fetch to official US-FDIC API for US banks
      const fdic = await fetchFdicBankDirectFallback(f.symbol);
      return fdic ? { ...f, ...fdic } : f;
    }
    const sec = (await resp.json()) as {
      sbcPctOfRevenue?: number | null;
      fcfMarginExSbcPct?: number | null;
      shareDilutionYoYPct?: number | null;
      bankEfficiencyRatioPct?: number | null;
      bankLoanLossProvisionPct?: number | null;
      tangibleCommonEquityUsd?: number | null;
      saasRpoUsd?: number | null;
      saasRpoGrowthYoYPct?: number | null;
      saasDeferredRevGrowthYoYPct?: number | null;
      bankCet1RatioPct?: number | null;
      bankNetInterestMarginPct?: number | null;
      bankNplRatioPct?: number | null;
    };
    const tce = sec.tangibleCommonEquityUsd;
    const bankRotcePct =
      tce && tce > 0 && f.netIncomeTtm != null && f.currency === 'USD'
        ? Number(((f.netIncomeTtm / tce) * 100).toFixed(1))
        : f.bankRotcePct ?? null;
    const bankPriceToTbv =
      tce && tce > 0 && f.marketCap != null && f.marketCap > 0 && f.currency === 'USD'
        ? Number((f.marketCap / tce).toFixed(2))
        : f.bankPriceToTbv ?? null;

    return {
      ...f,
      sbcPctOfRevenue: sec.sbcPctOfRevenue ?? f.sbcPctOfRevenue ?? null,
      fcfMarginExSbcPct: sec.fcfMarginExSbcPct ?? f.fcfMarginExSbcPct ?? null,
      shareDilutionYoYPct: sec.shareDilutionYoYPct ?? f.shareDilutionYoYPct ?? null,
      bankEfficiencyRatioPct: sec.bankEfficiencyRatioPct ?? f.bankEfficiencyRatioPct ?? null,
      bankLoanLossProvisionPct: sec.bankLoanLossProvisionPct ?? f.bankLoanLossProvisionPct ?? null,
      bankRotcePct,
      bankPriceToTbv,
      saasRpoUsd: sec.saasRpoUsd ?? f.saasRpoUsd ?? null,
      saasRpoGrowthYoYPct: sec.saasRpoGrowthYoYPct ?? f.saasRpoGrowthYoYPct ?? null,
      saasDeferredRevGrowthYoYPct: sec.saasDeferredRevGrowthYoYPct ?? f.saasDeferredRevGrowthYoYPct ?? null,
      bankCet1RatioPct: sec.bankCet1RatioPct ?? f.bankCet1RatioPct ?? null,
      bankNetInterestMarginPct: sec.bankNetInterestMarginPct ?? f.bankNetInterestMarginPct ?? null,
      bankNplRatioPct: sec.bankNplRatioPct ?? f.bankNplRatioPct ?? null,
    };
  } catch {
    return f;
  }
}

async function fetchViaProxyFallback(
  sec: Security,
  key: string
): Promise<SecurityFundamentals | null> {
  try {
    const params = new URLSearchParams();
    if (sec.isin) params.set('isin', sec.isin);
    if (sec.tickerSymbol) params.set('ticker', sec.tickerSymbol);
    params.set('name', sec.name);
    const resp = await fetch(`/api/fundamentals?${params.toString()}`);
    const ct = resp.headers.get('content-type') || '';
    if (!resp.ok || !ct.includes('json')) return null;
    const data = (await resp.json()) as SecurityFundamentals;
    if (data && data.symbol) return { ...data, key };
    return null;
  } catch {
    return null;
  }
}

function hasUsableFundamentals(f: SecurityFundamentals | null): f is SecurityFundamentals {
  if (!f) return false;
  return (
    f.marketCap != null ||
    f.peTtm != null ||
    f.psRatio != null ||
    f.evToEbitda != null ||
    f.targetPrice1Y != null ||
    f.revenueGrowthYoYPct != null
  );
}

/**
 * Sanity check that a TradingView row returned from a regional ticker lookup (e.g. `TRADEGATE:DP4A`)
 * actually matches the expected security name when both have distinctive words.
 */
function rowMatchesSecurityName(rowDesc: string, secName: string): boolean {
  const descFold = foldLatinText(rowDesc).toLowerCase();
  const secWords = foldLatinText(secName)
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(
      (w) =>
        w.length >= 4 &&
        !['inc', 'corp', 'holding', 'holdings', 'group', 'limited', 'class', 'shares', 'aktiengesellschaft'].includes(w)
    );
  if (secWords.length === 0) return true;
  return secWords.some((w) => descFold.includes(w));
}

/**
 * Fetches complete institutional fundamentals & Wall Street analyst consensus for a batch of
 * watchlist securities — 100% directly from the browser (TradingView Scanner CORS + extraETF CORS),
 * with automatic fallback to `/api/fundamentals`!
 *
 * 4-Tier Resolution Pipeline:
 *   1) Known primary tickers (`is_primary=true`, e.g. NVDA, AMZN, ASML, MAERSK_A) in 1 batch call
 *   2) Exact exchange-mapped regional tickers (`symbols.tickers`, e.g. `TRADEGATE:DP4A`, `MUN:TWH`,
 *      `XETR:5Q5`, `EURONEXT:ASML`, `OMXCOP:MAERSK_A`) in 1 batch call — resolves virtually EVERY
 *      European/German broker ticker automatically with full 29-31 column fundamentals!
 *   3) Smart multi-candidate company name search (hyphen-split + diacritic-folded, e.g.
 *      `AP MOLLER-MAERSK A/S-A` -> `"MAERSK"` -> `OMXCOP:MAERSK_A`)
 *   4) `/api/fundamentals` proxy fallback
 *
 * Privacy-preserving: sends ONLY public tickers, company names, or ISINs — never portfolio balances.
 */
export async function fetchWatchlistFundamentalsBatch(
  securities: Security[],
  onProgress?: (p: { done: number; total: number }) => void
): Promise<{
  results: Record<string, SecurityFundamentals>;
  okCount: number;
  failCount: number;
}> {
  const results: Record<string, SecurityFundamentals> = {};
  const total = securities.length;
  let done = 0;
  onProgress?.({ done: 0, total });

  const etfs: Security[] = [];
  const stocksWithPrimary: Array<{ sec: Security; ticker: string; key: string }> = [];
  const stocksRemaining: Array<{ sec: Security; key: string }> = [];

  let skippedCrypto = 0;
  for (const sec of securities) {
    const key = getFundamentalsKey(sec);
    const upperName = sec.name.toUpperCase();
    // Crypto coins have no equity fundamentals / P/E / Wall Street EPS targets
    if (
      upperName.includes('BITCOIN') ||
      upperName.includes('ETHEREUM') ||
      upperName.includes('SOLANA') ||
      upperName.includes('CRYPTO') ||
      /\b(BTC|ETH|SOL|XRP|ADA)\b/.test(upperName)
    ) {
      skippedCrypto++;
      done++;
      onProgress?.({ done, total });
      continue;
    }

    const isLikelyEtf = /\b(ETF|UCITS|MSCI|FTSE|STOXX|S&P 500|NASDAQ-100|CORE)\b/i.test(sec.name);
    if (isLikelyEtf && sec.isin && /^[A-Z]{2}[A-Z0-9]{10}$/i.test(sec.isin)) {
      etfs.push(sec);
      continue;
    }

    const knownTicker = getKnownPrimaryTicker(sec.isin, sec.tickerSymbol);
    if (knownTicker) {
      stocksWithPrimary.push({ sec, ticker: knownTicker, key });
    } else {
      stocksRemaining.push({ sec, key });
    }
  }

  // Tier 1: Batch ALL known primary-ticker stocks in ONE single fast TradingView Scanner CORS call
  if (stocksWithPrimary.length > 0) {
    const uniqueTickers = Array.from(new Set(stocksWithPrimary.map((x) => x.ticker)));
    const rows = await postTradingViewDirect({
      filter: [
        { left: 'name', operation: 'in_range', right: uniqueTickers },
        { left: 'is_primary', operation: 'equal', right: true },
        { left: 'type', operation: 'in_range', right: ['stock', 'dr'] },
      ],
      columns: [...TV_SCANNER_COLUMNS],
      range: [0, Math.max(40, uniqueTickers.length * 4)],
    });

    for (const item of stocksWithPrimary) {
      const best = rows ? pickBestTradingViewRow(rows, item.ticker, item.sec.name) : null;
      const mapped = best ? mapTradingViewRow(item.key, best) : null;
      if (hasUsableFundamentals(mapped)) {
        results[item.key] = mapped;
        done++;
        onProgress?.({ done, total });
      } else {
        stocksRemaining.push({ sec: item.sec, key: item.key });
      }
    }
  }

  // Tier 2: Direct exact exchange-mapped lookup (`TRADEGATE:DP4A`, `XETR:5Q5`, `MUN:TWH`, `OMXCOP:...`)
  // in ONE single batch call — resolves German/European broker tickers with zero hardcoding!
  const stocksByName: Array<{ sec: Security; key: string }> = [];
  if (stocksRemaining.length > 0) {
    const candidateMap = new Map<string, string[]>();
    const allTvTickers = new Set<string>();
    for (const item of stocksRemaining) {
      const tvTickers = getTradingViewExchangeTickers(item.sec.tickerSymbol);
      if (tvTickers.length > 0) {
        candidateMap.set(item.key, tvTickers);
        for (const t of tvTickers) allTvTickers.add(t);
      }
    }

    const rowBySymbol = new Map<string, { s?: string; d?: unknown[] }>();
    if (allTvTickers.size > 0) {
      const rows = await postTradingViewDirect({
        symbols: { tickers: Array.from(allTvTickers) },
        columns: [...TV_SCANNER_COLUMNS],
      });
      if (rows) {
        for (const r of rows) {
          if (r.s) rowBySymbol.set(r.s.toUpperCase(), r);
        }
      }
    }

    for (const item of stocksRemaining) {
      const candidates = candidateMap.get(item.key) ?? [];
      let matched: SecurityFundamentals | null = null;
      for (const sym of candidates) {
        const row = rowBySymbol.get(sym.toUpperCase());
        if (!row) continue;
        const mapped = mapTradingViewRow(item.key, row);
        if (hasUsableFundamentals(mapped) && rowMatchesSecurityName(mapped.description, item.sec.name)) {
          matched = mapped;
          break;
        }
      }

      if (matched) {
        results[item.key] = matched;
        done++;
        onProgress?.({ done, total });
      } else {
        stocksByName.push(item);
      }
    }
  }

  // Tier 3 + 4: Multi-candidate company name search directly via TradingView Scanner CORS
  //             (e.g. "AP MOLLER-MAERSK A/S-A" -> ["MOLLER MAERSK", "MAERSK", "MOLLER"]),
  //             with automatic `/api/fundamentals` proxy fallback.
  const batchSize = 3;
  for (let i = 0; i < stocksByName.length; i += batchSize) {
    const batch = stocksByName.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async ({ sec, key }) => {
        try {
          let mapped: SecurityFundamentals | null = null;
          const searchCandidates = buildCompanySearchCandidates(sec.name);

          for (const searchTerm of searchCandidates) {
            const rows = await postTradingViewDirect({
              filter: [
                { left: 'description', operation: 'match', right: searchTerm },
                { left: 'is_primary', operation: 'equal', right: true },
                { left: 'type', operation: 'in_range', right: ['stock', 'dr'] },
              ],
              sort: { sortBy: 'market_cap_basic', sortOrder: 'desc' },
              columns: [...TV_SCANNER_COLUMNS],
              range: [0, 12],
            });

            const best = rows
              ? pickBestTradingViewDescriptionRow(rows, sec.name, searchTerm)
              : null;
            const candidate = best ? mapTradingViewRow(key, best) : null;
            if (hasUsableFundamentals(candidate)) {
              mapped = candidate;
              break;
            }
          }

          if (!mapped) {
            mapped = await fetchViaProxyFallback(sec, key);
          }
          if (mapped) {
            results[key] = await enrichUsStockWithSecEdgar(mapped);
          }
        } finally {
          done++;
          onProgress?.({ done, total });
        }
      })
    );
  }

  // ETFs: Direct extraETF CORS `*` (with `/api/fundamentals` fallback)
  for (let i = 0; i < etfs.length; i += batchSize) {
    const batch = etfs.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (sec) => {
        const key = getFundamentalsKey(sec);
        try {
          let mapped = sec.isin ? await fetchExtraEtfDirect(sec.isin.trim().toUpperCase(), key) : null;
          if (!mapped) {
            mapped = await fetchViaProxyFallback(sec, key);
          }
          if (mapped) {
            results[key] = await enrichUsStockWithSecEdgar(mapped);
          }
        } finally {
          done++;
          onProgress?.({ done, total });
        }
      })
    );
  }

  const okCount = Object.keys(results).length;
  const eligibleTotal = Math.max(0, total - skippedCrypto);
  return {
    results,
    okCount,
    failCount: Math.max(0, eligibleTotal - okCount),
  };
}
