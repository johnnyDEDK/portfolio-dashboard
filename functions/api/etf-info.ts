import {
  mapExtraEtfPayload,
  mergeSwapWithPhysicalTwin,
  type LiveEtfData,
} from '../../src/domain/etfDataMapper';

async function fetchFromExtraEtf(isin: string): Promise<{ data: LiveEtfData | null; status: number }> {
  const upstream = await fetch(
    `https://extraetf.com/api-v2/detail/?isin=${encodeURIComponent(isin)}`,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Accept: 'application/json, text/plain, */*',
      },
    }
  );
  if (!upstream.ok) return { data: null, status: upstream.status };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = (await upstream.json()) as { results?: any[] };
  const first = raw?.results?.[0];
  if (!first) return { data: null, status: 404 };
  const mapped = mapExtraEtfPayload(isin, first);
  return { data: mapped, status: mapped ? 200 : 404 };
}

/**
 * Cloudflare Pages Function: GET /api/etf-info?isin=IE00B4L5Y983
 * Privacy-preserving: only receives a public ISIN (never any portfolio amounts, shares, or user data)
 * and returns normalized ETF look-through holdings, regions, sectors, currencies, and TER.
 * Automatically resolves synthetic swap ETFs ("TRS <Index>") via their physical-replication twin ETF.
 */
export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const isin = (url.searchParams.get('isin') || '').trim().toUpperCase();

  if (!/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)) {
    return jsonResponse({ error: 'Ungültige ISIN' }, 400);
  }

  try {
    const primary = await fetchFromExtraEtf(isin);
    if (!primary.data) {
      return jsonResponse(
        { error: primary.status === 404 ? 'ETF nicht gefunden' : `Upstream HTTP ${primary.status}`, isin },
        primary.status === 404 ? 404 : 502
      );
    }

    let result = primary.data;
    if (
      result.isSyntheticSwap &&
      result.topHoldings.length === 0 &&
      result.physicalTwinIsin &&
      result.physicalTwinIsin !== result.isin
    ) {
      const twin = await fetchFromExtraEtf(result.physicalTwinIsin);
      if (twin.data && twin.data.topHoldings.length > 0) {
        result = mergeSwapWithPhysicalTwin(result, twin.data);
      }
    }

    return new Response(JSON.stringify(result), {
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
