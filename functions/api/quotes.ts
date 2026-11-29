import {
  mapRangeToIngTimeRange,
  parseIngChartPayload,
  parseYahooChartPayload,
  type QuoteRange,
} from '../../src/domain/quoteMapper';

const ALLOWED_RANGES = new Set<QuoteRange>(['5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', 'max']);

/**
 * Cloudflare Pages Function: GET /api/quotes?isin=DE0008404005&ticker=ALV.DE&currency=EUR&range=2y
 * Privacy-preserving: receives ONLY public identifiers (ISIN / ticker) and range — never any portfolio
 * amounts, shares, or user data.
 *
 * Resolution order for full multi-year daily close histories:
 *  1) ING-DiBa Germany historical chart API (for EUR securities with ISIN — stocks & ETFs, up to Max)
 *  2) Yahoo Finance v8 chart API (query1 / query2 fallback — any currency & multi-year range)
 */
export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const isin = (url.searchParams.get('isin') || '').trim().toUpperCase();
  const ticker = (url.searchParams.get('ticker') || '').trim();
  const currency = (url.searchParams.get('currency') || 'EUR').trim().toUpperCase();
  const rangeParam = (url.searchParams.get('range') || '1mo').trim() as QuoteRange;
  const range: QuoteRange = ALLOWED_RANGES.has(rangeParam) ? rangeParam : '1mo';

  const validIsin = /^[A-Z]{2}[A-Z0-9]{10}$/.test(isin) ? isin : '';
  const validTicker = /^[A-Za-z0-9._=^-]{1,20}$/.test(ticker) ? ticker : '';

  if (!validIsin && !validTicker) {
    return jsonResponse({ error: 'Ungültige ISIN / Ticker' }, 400);
  }

  // 1) ING-DiBa EUR historical chart (works for German stocks, US stocks in EUR, and ETFs; reliable on CF Workers)
  if (validIsin && currency === 'EUR') {
    const ingRange = mapRangeToIngTimeRange(range);
    const ingUrls = [
      `https://component-api.wertpapiere.ing.de/api/v1/charts/shm/${encodeURIComponent(validIsin)}?timeRange=${ingRange}&exchangeId=2779&currencyId=814`,
      `https://component-api.wertpapiere.ing.de/api/v1/charts/shm/${encodeURIComponent(validIsin)}?timeRange=${ingRange}&currencyId=814`,
    ];
    for (const ingUrl of ingUrls) {
      try {
        const resp = await fetch(ingUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Accept: 'application/json, text/plain, */*',
          },
        });
        if (!resp.ok) continue;
        const raw = await resp.json();
        const mapped = parseIngChartPayload(validIsin, raw);
        if (mapped && mapped.prices.length > 0) {
          return new Response(JSON.stringify(mapped), {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'public, max-age=300',
            },
          });
        }
      } catch {
        // try next source
      }
    }
  }

  // 2) Yahoo Finance v8 chart API (supports multi-year ranges 5d..max and all currencies)
  if (validTicker) {
    const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
    let lastStatus = 502;

    for (const host of hosts) {
      try {
        const upstream = await fetch(
          `https://${host}/v8/finance/chart/${encodeURIComponent(validTicker)}?range=${range}&interval=1d`,
          {
            headers: {
              'User-Agent': 'Mozilla/5.0',
              Accept: 'application/json, text/plain, */*',
            },
          }
        );

        lastStatus = upstream.status;
        if (!upstream.ok) continue;

        const raw = await upstream.json();
        const mapped = parseYahooChartPayload(validTicker, raw);
        if (mapped && mapped.prices.length > 0) {
          return new Response(JSON.stringify({ ...mapped, provider: 'yahoo' }), {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'public, max-age=300',
            },
          });
        }
      } catch {
        // try next host
      }
    }

    return jsonResponse({ error: `Upstream HTTP ${lastStatus}`, ticker: validTicker }, 502);
  }

  return jsonResponse({ error: 'Keine historischen Kursdaten gefunden', isin: validIsin }, 404);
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
