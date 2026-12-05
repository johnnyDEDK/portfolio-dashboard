import {
  mapExtraEtfToFundamentals,
  mapTradingViewRow,
  pickBestTradingViewRow,
  pickPrimaryYahooQuote,
  TV_SCANNER_COLUMNS,
  type SecurityFundamentals,
} from '../../src/domain/fundamentalsMapper';

async function searchYahooPrimary(query: string) {
  try {
    const resp = await fetch(
      `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(
        query
      )}&quotesCount=6&newsCount=0`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Accept: 'application/json',
        },
      }
    );
    if (!resp.ok) return null;
    const raw = await resp.json();
    return pickPrimaryYahooQuote(raw);
  } catch {
    return null;
  }
}

async function queryTradingViewStock(
  baseTicker: string,
  key: string,
  nameHint?: string,
  fallbackSector?: string | null,
  fallbackIndustry?: string | null
): Promise<SecurityFundamentals | null> {
  try {
    const resp = await fetch('https://scanner.tradingview.com/global/scan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        filter: [
          { left: 'name', operation: 'equal', right: baseTicker.toUpperCase() },
          { left: 'is_primary', operation: 'equal', right: true },
          { left: 'type', operation: 'in_range', right: ['stock', 'dr'] },
        ],
        columns: [...TV_SCANNER_COLUMNS],
        range: [0, 15],
      }),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { data?: Array<{ s?: string; d?: unknown[] }> };
    const best = pickBestTradingViewRow(json.data ?? [], baseTicker, nameHint);
    if (!best) return null;
    return mapTradingViewRow(key, best, fallbackSector, fallbackIndustry);
  } catch {
    return null;
  }
}

async function queryExtraEtf(isin: string, key: string): Promise<SecurityFundamentals | null> {
  try {
    const resp = await fetch(
      `https://extraetf.com/api-v2/detail/?isin=${encodeURIComponent(isin)}`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Accept: 'application/json',
        },
      }
    );
    if (!resp.ok) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const raw = (await resp.json()) as { results?: any[] };
    return mapExtraEtfToFundamentals(key, raw?.results?.[0]);
  } catch {
    return null;
  }
}

/**
 * Clean a German broker security name (e.g. "SNOWFLAKE INC. A DL-,0001", "TWILIO INC.")
 * into a concise search query for Yahoo Finance symbol resolution.
 */
function cleanSearchName(name: string): string {
  return name
    .replace(/\b(DL|EO|SF|NK|O\.?N\.?|CL\.?[A-Z]|ADR|UCITS|ETF|ACC|DIST|DEO|AEO|USD|EUR)[-,.\d/]*\b/gi, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

let secTickerMapCache: Map<string, string> | null = null;

/** Verified official US-FDIC CERT IDs for major US banks (free api.fdic.gov Call Report data) */
const US_BANK_FDIC_CERT: Record<string, number> = {
  JPM: 628, // JPMorgan Chase Bank, N.A.
  C: 7213, // Citibank, N.A.
  GS: 33124, // Goldman Sachs Bank USA
  STT: 14, // State Street Bank and Trust Company
  BAC: 3510, // Bank of America, N.A.
  WFC: 3511, // Wells Fargo Bank, N.A.
  MS: 32992, // Morgan Stanley Bank, N.A.
  AXP: 27471, // American Express National Bank
  SCHW: 57450, // Charles Schwab Bank
  USB: 6548, // U.S. Bank N.A.
  PNC: 6384, // PNC Bank, N.A.
  BK: 639, // Bank of New York Mellon
};

async function fetchFdicBankRatios(ticker: string): Promise<{
  bankCet1RatioPct: number | null;
  bankNetInterestMarginPct: number | null;
  bankNplRatioPct: number | null;
}> {
  const empty = { bankCet1RatioPct: null, bankNetInterestMarginPct: null, bankNplRatioPct: null };
  const cert = US_BANK_FDIC_CERT[ticker.trim().toUpperCase()];
  if (!cert) return empty;
  try {
    const resp = await fetch(
      `https://api.fdic.gov/banks/financials?filters=CERT:${cert}&fields=REPDTE,NIMY,IDT1CER,NCLNLSR&sort_by=REPDTE&sort_order=DESC&limit=1`,
      { headers: { Accept: 'application/json' } }
    );
    if (!resp.ok) return empty;
    const json = (await resp.json()) as {
      data?: Array<{ data?: { IDT1CER?: number; NIMY?: number; NCLNLSR?: number } }>;
    };
    const row = json.data?.[0]?.data;
    if (!row) return empty;
    const toNum = (v: unknown, min: number, max: number): number | null =>
      typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Number(v.toFixed(2)) : null;
    return {
      bankCet1RatioPct: toNum(row.IDT1CER, 2, 45),
      bankNetInterestMarginPct: toNum(row.NIMY, -2, 25),
      bankNplRatioPct: toNum(row.NCLNLSR, 0, 35),
    };
  } catch {
    return empty;
  }
}

async function getSecCikForTicker(ticker: string): Promise<string | null> {
  const sym = ticker.trim().toUpperCase().replace(/[^A-Z0-9.-]/g, '');
  if (!sym) return null;
  if (!secTickerMapCache) {
    try {
      const resp = await fetch('https://www.sec.gov/files/company_tickers.json', {
        headers: {
          'User-Agent': 'PortfolioDashboardResearch research@portfoliofrontend.local',
          Accept: 'application/json',
        },
      });
      if (!resp.ok) return null;
      const json = (await resp.json()) as Record<string, { ticker?: string; cik_str?: number | string }>;
      const map = new Map<string, string>();
      for (const entry of Object.values(json)) {
        if (entry?.ticker && entry?.cik_str != null) {
          map.set(String(entry.ticker).toUpperCase(), String(entry.cik_str).padStart(10, '0'));
        }
      }
      secTickerMapCache = map;
    } catch {
      return null;
    }
  }
  return secTickerMapCache.get(sym) ?? null;
}

/**
 * Fetches official US-GAAP Stock-Based Compensation (SBC % of Revenue), YoY Share Dilution (%),
 * and US-Bank institutional ratios (Cost-Income Efficiency Ratio, Tangible Common Equity, Loan Loss Provision %)
 * from the free, official SEC EDGAR CompanyFacts XBRL API (10-K/10-Q).
 */
async function fetchSecEdgarSbcAndDilution(
  ticker: string,
  fcfMarginPct: number | null
): Promise<{
  sbcPctOfRevenue: number | null;
  fcfMarginExSbcPct: number | null;
  shareDilutionYoYPct: number | null;
  bankEfficiencyRatioPct: number | null;
  bankLoanLossProvisionPct: number | null;
  tangibleCommonEquityUsd: number | null;
  saasRpoUsd: number | null;
  saasRpoGrowthYoYPct: number | null;
  saasDeferredRevGrowthYoYPct: number | null;
  bankCet1RatioPct: number | null;
  bankNetInterestMarginPct: number | null;
  bankNplRatioPct: number | null;
}> {
  const empty = {
    sbcPctOfRevenue: null,
    fcfMarginExSbcPct: null,
    shareDilutionYoYPct: null,
    bankEfficiencyRatioPct: null,
    bankLoanLossProvisionPct: null,
    tangibleCommonEquityUsd: null,
    saasRpoUsd: null,
    saasRpoGrowthYoYPct: null,
    saasDeferredRevGrowthYoYPct: null,
    bankCet1RatioPct: null,
    bankNetInterestMarginPct: null,
    bankNplRatioPct: null,
  };
  try {
    const [cik, fdic] = await Promise.all([getSecCikForTicker(ticker), fetchFdicBankRatios(ticker)]);
    if (!cik) return { ...empty, ...fdic };

    const resp = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, {
      headers: {
        'User-Agent': 'PortfolioDashboardResearch research@portfoliofrontend.local',
        Accept: 'application/json',
      },
    });
    if (!resp.ok) return empty;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const facts = (await resp.json()) as any;
    const usGaap = facts?.facts?.['us-gaap'] || {};
    const dei = facts?.facts?.dei || {};

    type FactRow = { form?: string; fp?: string; end?: string; val?: number };
    const getFyRows = (concept: string): FactRow[] => {
      const units: FactRow[] = usGaap[concept]?.units?.USD || [];
      return units
        .filter((u) => u.form === '10-K' && u.fp === 'FY' && typeof u.val === 'number' && u.end)
        .sort((a, b) => String(b.end).localeCompare(String(a.end)));
    };
    const getLatestRows = (concept: string): FactRow[] => {
      const units: FactRow[] = usGaap[concept]?.units?.USD || [];
      return units
        .filter((u) => (u.form === '10-K' || u.form === '10-Q') && typeof u.val === 'number' && u.end)
        .sort((a, b) => String(b.end).localeCompare(String(a.end)));
    };

    const sbcRows =
      getFyRows('AllocatedShareBasedCompensationExpense').length > 0
        ? getFyRows('AllocatedShareBasedCompensationExpense')
        : getFyRows('ShareBasedCompensation');
    const latestSbc = sbcRows[0] ?? null;

    // Match revenue on the EXACT same fiscal-year end date as SBC so ratios are apples-to-apples!
    const revCandidates = [
      ...getFyRows('RevenueFromContractWithCustomerExcludingAssessedTax'),
      ...getFyRows('Revenues'),
      ...getFyRows('SalesRevenueNet'),
      ...getFyRows('RevenuesNetOfInterestExpense'),
    ];
    let sbcPctOfRevenue: number | null = null;
    if (latestSbc?.end && typeof latestSbc.val === 'number' && latestSbc.val >= 0) {
      const samePeriodRev = revCandidates
        .filter((r) => r.end === latestSbc.end && typeof r.val === 'number' && r.val > 0)
        .sort((a, b) => (b.val ?? 0) - (a.val ?? 0))[0];
      if (samePeriodRev?.val && samePeriodRev.val > 0) {
        const pct = (latestSbc.val / samePeriodRev.val) * 100;
        if (pct >= 0 && pct <= 120) sbcPctOfRevenue = Number(pct.toFixed(1));
      }
    }

    const fcfMarginExSbcPct =
      fcfMarginPct != null && sbcPctOfRevenue != null
        ? Number((fcfMarginPct - sbcPctOfRevenue).toFixed(1))
        : null;

    const sharesRows: FactRow[] = (dei.EntityCommonStockSharesOutstanding?.units?.shares || [])
      .filter((u: FactRow) => typeof u.val === 'number' && u.val > 0 && u.end)
      .sort((a: FactRow, b: FactRow) => String(b.end).localeCompare(String(a.end)));

    let shareDilutionYoYPct: number | null = null;
    if (sharesRows.length >= 2 && sharesRows[0].end) {
      const latestMs = Date.parse(sharesRows[0].end);
      const prevYear = sharesRows.find(
        (r) => r.end && latestMs - Date.parse(r.end) >= 300 * 86_400_000 && latestMs - Date.parse(r.end) <= 460 * 86_400_000
      );
      if (prevYear?.val && sharesRows[0].val) {
        const dil = ((sharesRows[0].val - prevYear.val) / prevYear.val) * 100;
        // Guard against unadjusted stock splits (> 40% jump in 1 year)
        if (Math.abs(dil) < 40) {
          shareDilutionYoYPct = Number(dil.toFixed(2));
        }
      }
    }

    // US-Bank Institutional Ratios (Efficiency Ratio, Loan Loss Provision %, Tangible Common Equity)
    let bankEfficiencyRatioPct: number | null = null;
    let bankLoanLossProvisionPct: number | null = null;
    let tangibleCommonEquityUsd: number | null = null;

    const bankRevFy = getFyRows('RevenuesNetOfInterestExpense');
    const nonIntExpFy = getFyRows('NoninterestExpense');
    if (bankRevFy.length > 0 && nonIntExpFy.length > 0) {
      const latestBankRev = bankRevFy[0];
      const sameExp = nonIntExpFy.find((e) => e.end === latestBankRev.end);
      if (
        latestBankRev.val &&
        latestBankRev.val > 0 &&
        sameExp?.val != null &&
        sameExp.val > 0
      ) {
        const eff = (sameExp.val / latestBankRev.val) * 100;
        if (eff >= 15 && eff <= 150) {
          bankEfficiencyRatioPct = Number(eff.toFixed(1));
        }
      }

      const provFy = [
        ...getFyRows('ProvisionForLoanLeaseAndOtherLosses'),
        ...getFyRows('ProvisionForLoanAndLeaseLosses'),
        ...getFyRows('ProvisionForLoanLossesExpensed'),
      ];
      const sameProv = provFy.find((p) => p.end === latestBankRev.end);
      if (latestBankRev.val && latestBankRev.val > 0 && sameProv?.val != null) {
        const provPct = (sameProv.val / latestBankRev.val) * 100;
        if (provPct >= -15 && provPct <= 80) {
          bankLoanLossProvisionPct = Number(provPct.toFixed(1));
        }
      }
    }

    // Tangible Common Equity (StockholdersEquity - Goodwill - Intangibles) from latest 10-Q/10-K
    if (bankRevFy.length > 0 || nonIntExpFy.length > 0) {
      const eqRow = getLatestRows('StockholdersEquity')[0];
      if (eqRow?.val && eqRow.val > 0 && eqRow.end) {
        const gwRow =
          getLatestRows('Goodwill').find((g) => g.end === eqRow.end) ??
          getLatestRows('Goodwill')[0];
        const intRow =
          getLatestRows('IntangibleAssetsNetExcludingGoodwill').find((g) => g.end === eqRow.end) ??
          null;
        const tce = eqRow.val - (gwRow?.val ?? 0) - (intRow?.val ?? 0);
        if (tce > 0) {
          tangibleCommonEquityUsd = Math.round(tce);
        }
      }
    }

    // US-SaaS / Software ASC 606 Leading Indicators: Remaining Performance Obligations (RPO) & Deferred Revenue YoY
    const computeLatestAndYoY = (
      concept: string
    ): { latestVal: number | null; yoyPct: number | null } => {
      const rows = getLatestRows(concept).filter((r) => typeof r.val === 'number' && r.val > 0 && r.end);
      if (rows.length === 0) return { latestVal: null, yoyPct: null };
      // Deduplicate by end date keeping highest (full consolidated) value
      const byEnd = new Map<string, number>();
      for (const r of rows) {
        const key = String(r.end);
        const prev = byEnd.get(key);
        if (prev == null || (r.val ?? 0) > prev) byEnd.set(key, r.val as number);
      }
      const unique = [...byEnd.entries()]
        .map(([end, val]) => ({ end, val, ms: Date.parse(end) }))
        .filter((x) => Number.isFinite(x.ms))
        .sort((a, b) => b.ms - a.ms);
      if (unique.length === 0) return { latestVal: null, yoyPct: null };
      const latest = unique[0];
      const prior = unique.find(
        (x) => latest.ms - x.ms >= 320 * 86_400_000 && latest.ms - x.ms <= 420 * 86_400_000
      );
      let yoyPct: number | null = null;
      if (prior && prior.val > 0) {
        const g = ((latest.val - prior.val) / prior.val) * 100;
        if (g >= -90 && g <= 400) yoyPct = Number(g.toFixed(1));
      }
      return { latestVal: Math.round(latest.val), yoyPct };
    };

    const rpo = computeLatestAndYoY('RevenueRemainingPerformanceObligation');
    const defRev = computeLatestAndYoY('ContractWithCustomerLiabilityCurrent');

    return {
      sbcPctOfRevenue,
      fcfMarginExSbcPct,
      shareDilutionYoYPct,
      bankEfficiencyRatioPct,
      bankLoanLossProvisionPct,
      tangibleCommonEquityUsd,
      saasRpoUsd: rpo.latestVal,
      saasRpoGrowthYoYPct: rpo.yoyPct,
      saasDeferredRevGrowthYoYPct: defRev.yoyPct,
      bankCet1RatioPct: fdic.bankCet1RatioPct,
      bankNetInterestMarginPct: fdic.bankNetInterestMarginPct,
      bankNplRatioPct: fdic.bankNplRatioPct,
    };
  } catch {
    return empty;
  }
}

/**
 * Cloudflare Pages Function: GET /api/fundamentals?isin=...&ticker=...&name=...
 * Also supports fast SEC EDGAR US-GAAP enrichment: GET /api/fundamentals?secTicker=SNOW&fcfMargin=24
 * Privacy-preserving: receives ONLY public identifiers (ISIN / ticker / security name),
 * never any portfolio amounts, shares, or user data.
 */
export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const secTicker = (url.searchParams.get('secTicker') || '').trim().toUpperCase();
  if (secTicker && /^[A-Z0-9.-]{1,10}$/.test(secTicker)) {
    const fcfParam = url.searchParams.get('fcfMargin');
    const fcfMargin = fcfParam != null && fcfParam !== '' && Number.isFinite(Number(fcfParam)) ? Number(fcfParam) : null;
    const secData = await fetchSecEdgarSbcAndDilution(secTicker, fcfMargin);
    return new Response(JSON.stringify(secData), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  }

  const isin = (url.searchParams.get('isin') || '').trim().toUpperCase();
  const ticker = (url.searchParams.get('ticker') || '').trim();
  const name = (url.searchParams.get('name') || '').trim();

  const validIsin = /^[A-Z]{2}[A-Z0-9]{10}$/.test(isin) ? isin : '';
  const validTicker = /^[A-Za-z0-9._=^-]{1,20}$/.test(ticker) ? ticker : '';
  const cacheKey = validIsin || validTicker.toUpperCase() || name.toUpperCase();

  if (!cacheKey) {
    return jsonResponse({ error: 'ISIN, Ticker oder Name erforderlich' }, 400);
  }

  try {
    // 1) Resolve canonical primary symbol via Yahoo Finance Search (ISIN -> cleaned name -> ticker)
    let resolved = validIsin ? await searchYahooPrimary(validIsin) : null;
    if (!resolved && name) {
      const cleaned = cleanSearchName(name);
      if (cleaned.length >= 2) {
        resolved = await searchYahooPrimary(cleaned);
      }
    }
    if (!resolved && validTicker) {
      resolved = await searchYahooPrimary(validTicker);
    }

    const isLikelyEtf =
      resolved?.isEtf ||
      /\b(ETF|UCITS|MSCI|FTSE|STOXX|S&P 500|NASDAQ-100)\b/i.test(name);

    // 2) For ETFs, fetch extraETF fundamentals (TER, AUM, Dividend Yield, Index, P/E)
    if (isLikelyEtf && validIsin) {
      const etfFund = await queryExtraEtf(validIsin, cacheKey);
      if (etfFund) {
        return okJson(etfFund);
      }
    }

    // 3) For Stocks/ADRs, fetch full 30+ metric fundamental + Wall Street analyst package from TradingView Scanner
    const baseTicker =
      resolved?.baseTicker ||
      (validTicker.includes('.') ? validTicker.split('.')[0].toUpperCase() : validTicker.toUpperCase());

    if (baseTicker) {
      const tvData = await queryTradingViewStock(
        baseTicker,
        cacheKey,
        name,
        resolved?.sector,
        resolved?.industry
      );
      if (tvData) {
        return okJson(tvData);
      }
    }

    // 4) Last fallback: if valid ISIN might be an ETF not recognized by name
    if (validIsin) {
      const etfFund = await queryExtraEtf(validIsin, cacheKey);
      if (etfFund) return okJson(etfFund);
    }

    return jsonResponse({ error: 'Keine Fundamentaldaten gefunden', key: cacheKey }, 404);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Abruf fehlgeschlagen', key: cacheKey },
      502
    );
  }
}

function okJson(body: SecurityFundamentals): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      // Cache fundamentals for 6 hours at Cloudflare Edge
      'Cache-Control': 'public, max-age=21600',
    },
  });
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
