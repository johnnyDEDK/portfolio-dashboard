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

/**
 * Cloudflare Pages Function: GET /api/fundamentals?isin=...&ticker=...&name=...
 * Privacy-preserving: receives ONLY public identifiers (ISIN / ticker / security name),
 * never any portfolio amounts, shares, or user data.
 * Returns comprehensive institutional valuation, quality, growth, and Wall Street analyst consensus data.
 */
export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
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
