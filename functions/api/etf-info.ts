import { mapExtraEtfPayload } from '../../src/domain/etfDataMapper';

/**
 * Cloudflare Pages Function: GET /api/etf-info?isin=IE00B4L5Y983
 * Privacy-preserving: only receives a public ISIN (never any portfolio amounts, shares, or user data)
 * and returns normalized ETF look-through holdings, regions, sectors, currencies, and TER.
 */
export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const isin = (url.searchParams.get('isin') || '').trim().toUpperCase();

  if (!/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)) {
    return jsonResponse({ error: 'Ungültige ISIN' }, 400);
  }

  try {
    const upstream = await fetch(
      `https://extraetf.com/api-v2/detail/?isin=${encodeURIComponent(isin)}`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; PortfolioDashboard/1.0)',
          Accept: 'application/json',
        },
      }
    );

    if (!upstream.ok) {
      return jsonResponse({ error: `Upstream HTTP ${upstream.status}`, isin }, 502);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const raw = (await upstream.json()) as { results?: any[] };
    const first = raw?.results?.[0];
    if (!first) {
      return jsonResponse({ error: 'ETF nicht gefunden', isin }, 404);
    }

    const mapped = mapExtraEtfPayload(isin, first);
    if (!mapped) {
      return jsonResponse({ error: 'Keine Breakdown-Daten verfügbar', isin }, 404);
    }

    return new Response(JSON.stringify(mapped), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        // Cache for 24h at Cloudflare edge so repeated refreshes are instant
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Abruf fehlgeschlagen', isin },
      502
    );
  }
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
