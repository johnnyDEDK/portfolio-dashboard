export type AnalystConsensusRating =
  | 'StrongBuy'
  | 'Buy'
  | 'Hold'
  | 'Sell'
  | 'StrongSell'
  | null;

export interface SecurityFundamentals {
  key: string; // ISIN or ticker key used to cache
  symbol: string;
  exchange: string;
  description: string;
  currency: string;
  sector: string | null;
  industry: string | null;
  isEtf: boolean;
  // Valuation
  closeInListingCcy: number | null;
  marketCap: number | null;
  peTtm: number | null;
  pegRatio: number | null;
  pbRatio: number | null;
  psRatio: number | null;
  evToEbitda: number | null;
  fcfYieldPct: number | null;
  dividendYieldPct: number | null;
  // Quality & Profitability
  roePct: number | null;
  roicPct: number | null;
  grossMarginPct: number | null;
  operatingMarginPct: number | null;
  netMarginPct: number | null;
  freeCashFlow: number | null;
  fcfMarginPct: number | null;
  debtToEquity: number | null;
  currentRatio: number | null;
  // Growth
  revenueGrowthYoYPct: number | null;
  epsGrowthYoYPct: number | null;
  // Risk & Analyst Consensus
  beta: number | null;
  tvTechnicalRating: number | null; // -1..+1
  analystRating: AnalystConsensusRating;
  targetPrice1Y: number | null;
  targetUpsidePct: number | null;
  nextEarningsDate: string | null; // YYYY-MM-DD
  // ETF-specific
  terPct: number | null;
  fetchedAt: number;
}

export const TV_SCANNER_COLUMNS = [
  'name',
  'description',
  'exchange',
  'currency',
  'sector',
  'industry',
  'close',
  'market_cap_basic',
  'price_earnings_ttm',
  'price_earnings_growth_ttm',
  'price_book_fq',
  'price_sales_current',
  'enterprise_value_ebitda_ttm',
  'return_on_equity',
  'return_on_invested_capital',
  'gross_margin',
  'operating_margin',
  'net_margin',
  'free_cash_flow_ttm',
  'free_cash_flow_margin_ttm',
  'total_revenue_yoy_growth_ttm',
  'earnings_per_share_diluted_yoy_growth_ttm',
  'debt_to_equity',
  'current_ratio',
  'dividends_yield_current',
  'beta_1_year',
  'Recommend.All',
  'price_target_1y',
  'price_target_1y_delta',
  'AnalystRating',
  'earnings_release_next_date',
] as const;

function numOrNull(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function strOrNull(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
}

function normalizeAnalystRating(v: unknown): AnalystConsensusRating {
  const s = String(v || '').trim();
  if (s === 'StrongBuy' || s === 'Buy' || s === 'Hold' || s === 'Sell' || s === 'StrongSell') {
    return s;
  }
  return null;
}

/**
 * Extracts clean base ticker (e.g. "NVDA", "BAYN", "ASML") from a Yahoo Finance Search payload.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function pickPrimaryYahooQuote(raw: any): {
  symbol: string;
  baseTicker: string;
  isEtf: boolean;
  sector: string | null;
  industry: string | null;
} | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const quotes: any[] = Array.isArray(raw?.quotes) ? raw.quotes : [];
  const candidates = quotes.filter(
    (q) => q && typeof q.symbol === 'string' && (q.quoteType === 'EQUITY' || q.quoteType === 'ETF')
  );
  if (candidates.length === 0) return null;

  // Prefer primary US / main European listings over secondary regional German exchanges (SG/MU/BE/F)
  const scoreQuote = (q: { symbol: string; exchange?: string; score?: number; quoteType?: string }) => {
    let score = Number(q.score) || 0;
    const ex = String(q.exchange || '').toUpperCase();
    const sym = q.symbol.toUpperCase();
    if (q.quoteType === 'EQUITY') score += 5000;
    if (['NMS', 'NYQ', 'NGM', 'NCM', 'NAS'].includes(ex) && !sym.includes('.')) score += 10000;
    if (['GER', 'AMS', 'PAR', 'SWX', 'LSE', 'CPH'].includes(ex)) score += 6000;
    if (/\.(SG|MU|BE|HM|DU|HA|TG|F)$/.test(sym)) score -= 8000;
    return score;
  };

  candidates.sort((a, b) => scoreQuote(b) - scoreQuote(a));
  const best = candidates[0];
  const sym = String(best.symbol).toUpperCase();
  const baseTicker = sym.includes('.') ? sym.split('.')[0] : sym;

  return {
    symbol: sym,
    baseTicker,
    isEtf: best.quoteType === 'ETF',
    sector: strOrNull(best.sectorDisp || best.sector),
    industry: strOrNull(best.industryDisp || best.industry),
  };
}

/**
 * Maps a single TradingView Scanner `data[i]` row into `SecurityFundamentals`.
 */
export function mapTradingViewRow(
  key: string,
  row: { s?: string; d?: unknown[] },
  fallbackSector?: string | null,
  fallbackIndustry?: string | null
): SecurityFundamentals | null {
  if (!row || !Array.isArray(row.d) || row.d.length < 25) return null;
  const d = row.d;

  const close = numOrNull(d[6]);
  const marketCap = numOrNull(d[7]);
  const freeCashFlow = numOrNull(d[18]);
  const fcfYieldPct =
    freeCashFlow != null && marketCap != null && marketCap > 0
      ? Number(((freeCashFlow / marketCap) * 100).toFixed(2))
      : null;

  const nextEarningsSec = numOrNull(d[30]);
  let nextEarningsDate: string | null = null;
  if (nextEarningsSec != null && nextEarningsSec > 1_000_000_000) {
    nextEarningsDate = new Date(nextEarningsSec * 1000).toISOString().slice(0, 10);
  }

  return {
    key,
    symbol: strOrNull(d[0]) || key,
    exchange: strOrNull(d[2]) || '',
    description: strOrNull(d[1]) || key,
    currency: (strOrNull(d[3]) || 'USD').toUpperCase(),
    sector: strOrNull(d[4]) || fallbackSector || null,
    industry: strOrNull(d[5]) || fallbackIndustry || null,
    isEtf: false,
    closeInListingCcy: close,
    marketCap,
    peTtm: numOrNull(d[8]),
    pegRatio: numOrNull(d[9]),
    pbRatio: numOrNull(d[10]),
    psRatio: numOrNull(d[11]),
    evToEbitda: numOrNull(d[12]),
    fcfYieldPct,
    roePct: numOrNull(d[13]),
    roicPct: numOrNull(d[14]),
    grossMarginPct: numOrNull(d[15]),
    operatingMarginPct: numOrNull(d[16]),
    netMarginPct: numOrNull(d[17]),
    freeCashFlow,
    fcfMarginPct: numOrNull(d[19]),
    revenueGrowthYoYPct: numOrNull(d[20]),
    epsGrowthYoYPct: numOrNull(d[21]),
    debtToEquity: numOrNull(d[22]),
    currentRatio: numOrNull(d[23]),
    dividendYieldPct: numOrNull(d[24]),
    beta: numOrNull(d[25]),
    tvTechnicalRating: numOrNull(d[26]),
    targetPrice1Y: numOrNull(d[27]),
    targetUpsidePct: numOrNull(d[28]),
    analystRating: normalizeAnalystRating(d[29]),
    nextEarningsDate,
    terPct: null,
    fetchedAt: Date.now(),
  };
}

/**
 * Picks the best primary row from a TradingView Scanner response array for a target base ticker.
 */
export function pickBestTradingViewRow(
  rows: Array<{ s?: string; d?: unknown[] }>,
  baseTicker: string,
  nameHint?: string
): { s?: string; d?: unknown[] } | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const target = baseTicker.toUpperCase();
  const hintWords = (nameHint || '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !['INC', 'CORP', 'HOLDING', 'LTD', 'PLC', 'THE', 'CLASS', 'ADR'].includes(w));

  const scored = rows
    .filter((r) => Array.isArray(r.d) && String(r.d[0] || '').toUpperCase() === target)
    .map((r) => {
      const d = r.d!;
      const mcap = numOrNull(d[7]) ?? 0;
      const ex = String(d[2] || '').toUpperCase();
      const desc = String(d[1] || '').toUpperCase();
      let score = Math.log10(Math.max(1, mcap)) * 10;
      if (['NASDAQ', 'NYSE', 'EURONEXT', 'XETR', 'SWB', 'LSE', 'SIX', 'OMX'].includes(ex)) {
        score += 25;
      }
      if (d[27] != null) score += 15; // has analyst target price
      if (d[20] != null) score += 10; // has revenue growth
      for (const w of hintWords) {
        if (desc.includes(w)) score += 12;
      }
      return { r, score };
    })
    .sort((a, b) => b.score - a.score);

  return scored[0]?.r ?? null;
}

/**
 * Maps an extraETF API v2 payload into `SecurityFundamentals` for ETF watchlist items.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapExtraEtfToFundamentals(key: string, item: any): SecurityFundamentals | null {
  if (!item || typeof item !== 'object') return null;
  const terPct = numOrNull(item.ter);
  const aum = numOrNull(item.fund_size) ?? numOrNull(item.aum);
  const divYield = numOrNull(item.current_dividend_yield);
  const pb = item.portfolio_breakdown || {};

  return {
    key,
    symbol: strOrNull(item.isin) || key,
    exchange: 'UCITS ETF',
    description: strOrNull(item.fondname) || key,
    currency: (strOrNull(item.currency) || 'EUR').toUpperCase(),
    sector: 'ETF / Indexfonds',
    industry: strOrNull(item.index_name) || strOrNull(item.asset_class) || 'ETF',
    isEtf: true,
    closeInListingCcy: numOrNull(item.nav),
    marketCap: aum,
    peTtm: numOrNull(pb.price_earnings_ratio),
    pegRatio: null,
    pbRatio: numOrNull(pb.price_book_ratio),
    psRatio: null,
    evToEbitda: null,
    fcfYieldPct: null,
    dividendYieldPct: divYield,
    roePct: null,
    roicPct: null,
    grossMarginPct: null,
    operatingMarginPct: null,
    netMarginPct: null,
    freeCashFlow: null,
    fcfMarginPct: null,
    revenueGrowthYoYPct: null,
    epsGrowthYoYPct: null,
    debtToEquity: null,
    currentRatio: null,
    beta: null,
    tvTechnicalRating: null,
    analystRating: null,
    targetPrice1Y: null,
    targetUpsidePct: null,
    nextEarningsDate: null,
    terPct,
    fetchedAt: Date.now(),
  };
}
