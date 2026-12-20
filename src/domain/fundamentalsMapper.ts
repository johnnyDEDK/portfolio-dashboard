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
  // Forward Estimates, Forensic Quality & Multi-Year Trajectory (empirically verified TV + SEC EDGAR columns)
  peForward?: number | null;
  epsForecastNextFy?: number | null;
  revenueForecastNextFy?: number | null;
  revenueGrowthForwardPct?: number | null;
  evToSalesForward?: number | null;
  evToRevenue?: number | null;
  rndToRevenuePct?: number | null;
  sbcPctOfRevenue?: number | null;
  fcfMarginExSbcPct?: number | null;
  shareDilutionYoYPct?: number | null; // + = dilution, - = net buybacks
  netDebt?: number | null;
  ebitdaTtm?: number | null;
  netDebtToEbitda?: number | null;
  operatingCashFlowTtm?: number | null;
  netIncomeTtm?: number | null;
  /** FCF / Net Income (%) or OCF / Net Income (%) when profitable — institutional earnings-quality check */
  cashConversionPct?: number | null;
  dividendPayoutRatioPct?: number | null;
  revenueCagr5YPct?: number | null;
  piotroskiFScore?: number | null; // 0..9
  altmanZScore?: number | null; // < 1.8 distress, > 3.0 safe
  // US-Bank specific institutional metrics (SEC EDGAR 10-K/10-Q US-GAAP)
  bankEfficiencyRatioPct?: number | null; // NoninterestExpense / RevenuesNetOfInterestExpense (%) — lower is better (< 55% elite)
  bankRotcePct?: number | null; // Return on Tangible Common Equity (%) — higher is better (> 15% elite)
  bankPriceToTbv?: number | null; // Price / Tangible Book Value (x)
  bankLoanLossProvisionPct?: number | null; // Loan Loss Provision / RevenuesNetOfInterestExpense (%) — credit risk monitor
  // US-Bank regulatory capital & credit ratios (official free US-FDIC BankFind API)
  bankCet1RatioPct?: number | null; // Common Equity Tier 1 (CET1) Capital Ratio (%) — >= 12% fortress, < 9.5% warning
  bankNetInterestMarginPct?: number | null; // Net Interest Margin (NIM %)
  bankNplRatioPct?: number | null; // Non-Performing / Noncurrent Loans (% of total loans) — < 1% clean, > 2.5% stress
  // US-SaaS / Software leading indicators (SEC EDGAR ASC 606 10-K/10-Q)
  saasRpoUsd?: number | null; // Remaining Performance Obligations (contracted backlog in USD)
  saasRpoGrowthYoYPct?: number | null; // RPO YoY growth (%) — leading growth indicator
  saasDeferredRevGrowthYoYPct?: number | null; // Short-term Deferred Revenue YoY growth (%)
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
  // Empirically verified forward & forensic columns (d[31]..d[39])
  'earnings_per_share_forecast_next_fy',
  'net_debt',
  'ebitda_ttm',
  'cash_f_operating_activities_ttm',
  'net_income_ttm',
  'dividend_payout_ratio_ttm',
  'total_revenue_cagr_5y',
  'enterprise_value_to_revenue_ttm',
  'piotroski_f_score_ttm',
  'altman_z_score_ttm',
  // Empirically verified Forward Revenue & R&D columns (d[41]..d[44])
  'revenue_forecast_next_fy',
  'total_revenue_ttm',
  'enterprise_value_current',
  'research_and_dev_ratio_ttm',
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

  // Derived forward & forensic metrics (d[31]..d[40], safely null on legacy 31-col rows)
  const epsForecastNextFy = numOrNull(d[31]);
  const peForward =
    close != null && close > 0 && epsForecastNextFy != null && epsForecastNextFy > 0.05
      ? Number((close / epsForecastNextFy).toFixed(2))
      : null;
  const netDebt = numOrNull(d[32]);
  const ebitdaTtm = numOrNull(d[33]);
  const netDebtToEbitda =
    netDebt != null && ebitdaTtm != null && ebitdaTtm > 0
      ? Number((netDebt / ebitdaTtm).toFixed(2))
      : null;
  const operatingCashFlowTtm = numOrNull(d[34]);
  const netIncomeTtm = numOrNull(d[35]);
  // Cash conversion: prefer FCF / Net Income when both valid; fall back to OCF / Net Income
  let cashConversionPct: number | null = null;
  if (netIncomeTtm != null && netIncomeTtm > 0) {
    const cf = freeCashFlow ?? operatingCashFlowTtm;
    if (cf != null) {
      cashConversionPct = Number(Math.max(-200, Math.min(300, (cf / netIncomeTtm) * 100)).toFixed(1));
    }
  }
  const dividendPayoutRatioPct = numOrNull(d[36]);
  const revenueCagr5YPct = numOrNull(d[37]);
  const evToRevenue = numOrNull(d[38]);
  const piotroskiFScore = numOrNull(d[39]);
  const altmanZScore = numOrNull(d[40]);
  const revenueForecastNextFy = numOrNull(d[41]);
  const totalRevenueTtm = numOrNull(d[42]);
  const enterpriseValueCurrent = numOrNull(d[43]);
  const rndToRevenuePct = numOrNull(d[44]);

  const revenueGrowthForwardPct =
    revenueForecastNextFy != null &&
    totalRevenueTtm != null &&
    totalRevenueTtm > 0
      ? Number((((revenueForecastNextFy - totalRevenueTtm) / totalRevenueTtm) * 100).toFixed(1))
      : null;
  const evToSalesForward =
    enterpriseValueCurrent != null &&
    enterpriseValueCurrent > 0 &&
    revenueForecastNextFy != null &&
    revenueForecastNextFy > 0
      ? Number((enterpriseValueCurrent / revenueForecastNextFy).toFixed(2))
      : null;

  const roePct = numOrNull(d[13]);
  const rawRoicPct = numOrNull(d[14]);
  const grossMarginPct = numOrNull(d[15]);
  const operatingMarginPct = numOrNull(d[16]);
  const netMarginPct = numOrNull(d[17]);
  // Cross-field sanity guard: TradingView occasionally emits a corrupted negative ROIC
  // (e.g. -25% for Novo Nordisk ADRs) despite strongly positive margins and ROE.
  const roicPct =
    rawRoicPct != null &&
    rawRoicPct < 0 &&
    (operatingMarginPct ?? 0) > 10 &&
    (netMarginPct ?? 0) > 5 &&
    (roePct ?? 0) > 10
      ? null
      : rawRoicPct;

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
    peForward,
    epsForecastNextFy,
    revenueForecastNextFy,
    revenueGrowthForwardPct,
    evToSalesForward,
    pegRatio: numOrNull(d[9]),
    pbRatio: numOrNull(d[10]),
    psRatio: numOrNull(d[11]),
    evToRevenue,
    rndToRevenuePct,
    evToEbitda: numOrNull(d[12]),
    fcfYieldPct,
    roePct,
    roicPct,
    grossMarginPct,
    operatingMarginPct,
    netMarginPct,
    freeCashFlow,
    fcfMarginPct: numOrNull(d[19]),
    revenueGrowthYoYPct: numOrNull(d[20]),
    revenueCagr5YPct,
    epsGrowthYoYPct: numOrNull(d[21]),
    debtToEquity: numOrNull(d[22]),
    currentRatio: numOrNull(d[23]),
    netDebt,
    ebitdaTtm,
    netDebtToEbitda,
    operatingCashFlowTtm,
    netIncomeTtm,
    cashConversionPct,
    dividendYieldPct: numOrNull(d[24]),
    dividendPayoutRatioPct,
    piotroskiFScore,
    altmanZScore,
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
 * Well-known primary stock ticker lookup by ISIN so German/EU broker tickers
 * (e.g. AMZ.TG, 5Q5.DE, FOO.DE, 931.BE, ASME.DE) resolve instantaneously without any proxy search.
 */
const PRIMARY_TICKER_BY_ISIN: Record<string, string> = {
  US0231351067: 'AMZN',
  US8334451098: 'SNOW',
  US60937P1066: 'MDB',
  US90138F1021: 'TWLO',
  US67066G1040: 'NVDA',
  US79466L3024: 'CRM',
  US81141R1005: 'SE',
  DE000BAY0017: 'BAYN',
  NL0010273215: 'ASML',
  US0378331005: 'AAPL',
  US5949181045: 'MSFT',
  US02079K1079: 'GOOGL',
  US02079K3059: 'GOOG',
  US30303M1027: 'META',
  US88160R1014: 'TSLA',
  US11135F1012: 'AVGO',
  US5324571083: 'LLY',
  US0846707026: 'BRK.B',
  US46625H1005: 'JPM',
  US38141G1040: 'GS',
  US92826C8394: 'V',
  US57636Q1040: 'MA',
  US65339F1012: 'NEE',
  US46120E6023: 'ISRG',
  US4592001014: 'IBM',
  US8740391003: 'TSM',
  TW0002330008: 'TSM',
  DE0007164600: 'SAP',
  DE0008404005: 'ALV',
  DE0008430026: 'MUV2',
  DE0007236101: 'SIE',
  DE0007030009: 'RHM',
  DE000A0D9PT0: 'MTX',
  DK0062498333: 'NOVO_B',
  US6701002056: 'NVO',
  DK0010244425: 'MAERSK_A',
  DK0010244508: 'MAERSK_B',
  FR0000121014: 'MC',
  FR0000120073: 'AI',
  FR0000120321: 'OR',
  FR0000120271: 'TTE',
  NL0000235190: 'AIR',
  DE0005557508: 'DTE',
  DE0007100000: 'MBG',
  CH0038863350: 'NESN',
  US64110L1061: 'NFLX',
  US00724F1012: 'ADBE',
  US0079031078: 'AMD',
  US69608A1088: 'PLTR',
  US22788C1053: 'CRWD',
  US23804L1035: 'DDOG',
  US18915M1071: 'NET',
  US6974351057: 'PANW',
  US81762P1021: 'NOW',
  US82509L1076: 'SHOP',
  US8522341036: 'XYZ',
  US90353T1007: 'UBER',
  US0090661010: 'ABNB',
  US83406F1021: 'SPOT',
  US2561631068: 'DOCU',
  US6792951054: 'OKTA',
  US22160K1051: 'COST',
  US9311421039: 'WMT',
  US1912161007: 'KO',
  US7134481081: 'PEP',
  US4781601046: 'JNJ',
  US91324P1021: 'UNH',
};

/**
 * Maps Yahoo / Portfolio Performance exchange suffixes (e.g. `.TG`, `.DE`, `.MU`, `.CO`, `.AS`)
 * directly to TradingView `EXCHANGE:SYMBOL` tickers for exact 1-shot lookup in `symbols.tickers`.
 * TradingView populates full fundamentals & EUR-converted analyst targets on German listings
 * (e.g. `TRADEGATE:DP4A`, `XETR:5Q5`, `MUN:TWH`, `XETR:ASME`).
 */
const SUFFIX_TO_TV_EXCHANGES: Record<string, string[]> = {
  TG: ['TRADEGATE', 'XETR', 'FWB', 'GETTEX'],
  DE: ['XETR', 'TRADEGATE', 'FWB', 'GETTEX'],
  F: ['FWB', 'XETR', 'TRADEGATE'],
  MU: ['MUN', 'GETTEX', 'XETR', 'TRADEGATE'],
  BE: ['BER', 'TRADEGATE', 'XETR', 'FWB'],
  SG: ['SWB', 'XETR', 'TRADEGATE'],
  DU: ['DUS', 'XETR', 'TRADEGATE'],
  HA: ['HAN', 'XETR', 'TRADEGATE'],
  HM: ['HAM', 'XETR', 'TRADEGATE'],
  AS: ['EURONEXT'],
  PA: ['EURONEXT'],
  BR: ['EURONEXT'],
  CO: ['OMXCOP'],
  ST: ['OMXSTO'],
  HE: ['OMXHEX'],
  OL: ['OSL'],
  L: ['LSE'],
  SW: ['SIX'],
  VX: ['SIX'],
  MI: ['MIL'],
  MC: ['BME'],
  VI: ['VIE'],
  TO: ['TSX'],
  HK: ['HKEX'],
  T: ['TSE'],
  AX: ['ASX'],
};

export function getTradingViewExchangeTickers(ticker?: string): string[] {
  const clean = ticker?.trim().toUpperCase() || '';
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === clean.length - 1) return [];
  const base = clean.slice(0, dotIdx);
  const suffix = clean.slice(dotIdx + 1);
  if (!/^[A-Z0-9_-]{1,12}$/.test(base)) return [];
  const exchanges = SUFFIX_TO_TV_EXCHANGES[suffix];
  if (!exchanges) return [];
  // Nordic / share-class tickers on TradingView use underscores (e.g. MAERSK-A.CO -> OMXCOP:MAERSK_A)
  const tvSymbol = suffix === 'CO' || suffix === 'ST' || suffix === 'HE' ? base.replace(/-/g, '_') : base;
  return exchanges.map((ex) => `${ex}:${tvSymbol}`);
}

export function getKnownPrimaryTicker(isin?: string, ticker?: string): string | null {
  const cleanIsin = isin?.trim().toUpperCase();
  if (cleanIsin && PRIMARY_TICKER_BY_ISIN[cleanIsin]) {
    return PRIMARY_TICKER_BY_ISIN[cleanIsin];
  }
  const cleanTicker = ticker?.trim().toUpperCase() || '';
  // Direct US ticker without regional German/EU exchange suffix (e.g. NVDA, MDB, AAPL, MSFT)
  if (/^[A-Z]{1,5}$/.test(cleanTicker)) {
    return cleanTicker;
  }
  // Xetra primary German stocks (e.g. BAYN.DE, SAP.DE, ALV.DE) when 3-4 letters (not German numeric WKN-like codes like 5Q5.DE or 931.BE)
  if (/^[A-Z]{3,4}\.DE$/.test(cleanTicker)) {
    return cleanTicker.split('.')[0];
  }
  return null;
}

/**
 * Fold diacritics and Nordic/German ligatures so "A.P. Møller - Mærsk", "Ørsted",
 * "Münchener Rück", "L'Oréal", and "Nestlé" match ASCII broker names cleanly.
 */
export function foldLatinText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[øØ]/g, 'o')
    .replace(/[æÆ]/g, 'ae')
    .replace(/[ß]/g, 'ss')
    .replace(/[łŁ]/g, 'l');
}

const NOISE_NAME_WORDS = new Set([
  'inc',
  'corp',
  'corporation',
  'holding',
  'holdings',
  'group',
  'ag',
  'se',
  'nv',
  'sa',
  'plc',
  'co',
  'kgaa',
  'as',
  'a',
  'b',
  'c',
  's',
  'cl',
  'class',
  'adr',
  'gdr',
  'reg',
  'shs',
  'shares',
  'nam',
  'inh',
  'vz',
  'st',
  'on',
  'the',
  'and',
  'ap',
  'dl',
  'eo',
  'sf',
  'nk',
  'ucits',
  'etf',
  'acc',
  'dist',
  'deo',
  'aeo',
]);

/**
 * Generates up to 3 clean search candidates for TradingView description lookup from German broker
 * security names (e.g. "AP MOLLER-MAERSK A/S-A" -> ["MOLLER MAERSK", "MAERSK", "MOLLER"],
 * "SEA LTD CL.A(ADR)/1" -> ["SEA LIMITED", "SEA"], "SNOWFLAKE INC. A DL-,0001" -> ["SNOWFLAKE"]).
 */
export function buildCompanySearchCandidates(name: string): string[] {
  const cleaned = foldLatinText(name)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\bA\/S(?:-[A-Z])?\b/gi, ' ')
    .replace(/\bO\.?N\.?\b/gi, ' ')
    .replace(/\b(DL|EO|SF|NK|CL\.?[A-Z]|ADR|UCITS|ETF|ACC|DIST|DEO|AEO)[-,.\d/]*\b/gi, ' ')
    .replace(/\bLTD\.?\b/gi, 'Limited')
    .replace(/[-,/._&+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const rawTokens = cleaned.split(' ').filter((w) => w.length >= 2);
  const meaningful = rawTokens.filter(
    (w) => !NOISE_NAME_WORDS.has(w.toLowerCase()) && !/^\d+$/.test(w)
  );
  const tokens = meaningful.length > 0 ? meaningful : rawTokens;
  if (tokens.length === 0) return [name.trim().slice(0, 20)];

  const candidates: string[] = [];
  const push = (t: string) => {
    const trimmed = t.trim();
    if (trimmed.length >= 2 && !candidates.some((c) => c.toLowerCase() === trimmed.toLowerCase())) {
      candidates.push(trimmed);
    }
  };

  if (tokens[0].length <= 4 && tokens.length >= 2) {
    push(`${tokens[0]} ${tokens[1]}`);
  } else if (tokens.length >= 2 && tokens[1].toLowerCase() === 'limited') {
    push(`${tokens[0]} ${tokens[1]}`);
  } else {
    push(tokens[0]);
  }

  // Add the longest distinctive tokens (crucial for hyphenated/multi-word names like
  // "AP MOLLER-MAERSK" -> tries both "MOLLER" and "MAERSK"!)
  const byLength = [...tokens]
    .filter((t) => t.toLowerCase() !== 'limited' && t.length >= 4)
    .sort((a, b) => b.length - a.length);
  for (const tok of byLength) {
    push(tok);
  }

  // Also add combined first 2 tokens if not yet present
  if (tokens.length >= 2) {
    push(`${tokens[0]} ${tokens[1]}`);
  }

  return candidates.slice(0, 3);
}

/**
 * Cleans German broker security names (e.g. "SNOWFLAKE INC. A DL-,0001", "SEA LTD CL.A(ADR)/1",
 * "ASML HOLDING EO -,09", "TWILIO INC.") into a clean primary TradingView description search term.
 */
export function buildCleanCompanySearchTerm(name: string): string {
  return buildCompanySearchCandidates(name)[0] ?? name.trim().slice(0, 20);
}

/**
 * Picks the best primary row from a TradingView Scanner description-match result
 * by strongly prioritizing exact word/prefix matches over accidental substring hits
 * (e.g. "Sea Limited" beats "Lam Research" and "Seagate") and folding diacritics
 * (so "A.P. Møller - Mærsk" matches "MAERSK" / "MOLLER").
 */
export function pickBestTradingViewDescriptionRow(
  rows: Array<{ s?: string; d?: unknown[] }>,
  originalName: string,
  searchTerm: string
): { s?: string; d?: unknown[] } | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;

  const termLower = foldLatinText(searchTerm).toLowerCase().trim();
  const firstWord = termLower.split(/\s+/)[0] || termLower;
  const wordRegex = new RegExp(`\\b${firstWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  const origWords = foldLatinText(originalName)
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !NOISE_NAME_WORDS.has(w));

  const scored = rows
    .filter((r) => Array.isArray(r.d) && r.d.length >= 8)
    .map((r) => {
      const d = r.d!;
      const desc = foldLatinText(String(d[1] || ''));
      const descLower = desc.toLowerCase();
      const ex = String(d[2] || '').toUpperCase();
      const mcap = numOrNull(d[7]) ?? 0;

      let score = Math.log10(Math.max(1, mcap)) * 6;
      if (descLower.startsWith(termLower)) score += 90;
      else if (descLower.startsWith(firstWord + ' ') || descLower.startsWith(firstWord + ',') || descLower.startsWith(firstWord + '.')) {
        score += 75;
      } else if (wordRegex.test(desc)) {
        score += 55;
      } else {
        // Pure substring hit (e.g. "Research" matching "sea") -> heavy penalty
        score -= 60;
      }

      for (const w of origWords) {
        if (descLower.includes(w)) score += 12;
      }
      if (['NASDAQ', 'NYSE', 'EURONEXT', 'XETR', 'SWB', 'LSE', 'SIX', 'OMX', 'OMXCOP', 'OMXSTO', 'OSL', 'MIL', 'BME', 'TSE', 'TSX'].includes(ex)) {
        score += 20;
      }
      if (d[27] != null) score += 12; // has analyst price target
      return { r, score };
    })
    .sort((a, b) => b.score - a.score);

  if (!scored[0] || scored[0].score < 35) return null;
  return scored[0].r;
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
