import { parseYahooChartPayload } from '../../src/domain/quoteMapper';

const ALLOWED_RANGES = new Set(['5d', '1mo', '3mo', '6mo']);

/**
 * Cloudflare Pages Function: GET /api/quotes?ticker=ALV.DE&range=1mo
 * Privacy-preserving: receives ONLY a public Yahoo ticker symbol (never any portfolio amounts,
 * shares, or user data) and returns normalized daily close bars + latest market price.
 */
export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const ticker = (url.searchParams.get('ticker') || '').trim();
  const rangeParam = (url.searchParams.get('range') || '1mo').trim();
  const range = ALLOWED_RANGES.has(rangeParam) ? rangeParam : '1mo';

  if (!/^[A-Za-z0-9._=^-]{1,20}$/.test(ticker)) {
    return jsonResponse({ error: 'Ungültiger Ticker' }, 400);
  }

  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
  let lastStatus = 502;

  for (const host of hosts) {
    try {
      const upstream = await fetch(
        `https://${host}/v8/finance/chart/${encodeURIComponent(ticker)}?range=${range}&interval=1d`,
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
      const mapped = parseYahooChartPayload(ticker, raw);
      if (!mapped) {
        return jsonResponse({ error: 'Keine Kursdaten gefunden', ticker }, 404);
      }

      return new Response(JSON.stringify(mapped), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          // Cache for 60s at Cloudflare edge
          'Cache-Control': 'public, max-age=60',
        },
      });
    } catch {
      // Try next Yahoo host
    }
  }

  return jsonResponse({ error: `Yahoo Upstream HTTP ${lastStatus}`, ticker }, 502);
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
