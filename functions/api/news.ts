/**
 * Cloudflare Pages Function: GET /api/news
 * Privacy-preserving: receives ONLY public identifiers (TradingView symbol, search query, language, or crypto flag) —
 * never any portfolio amounts, shares, or user data.
 *
 * Aggregates:
 *  1) TradingView News Headlines (primary: Dow Jones, Reuters, EQS/Regulatory, Analyst targets, US/EU/Crypto)
 *  2) Google News RSS (DE/EN complement for German coverage & ETF macro themes)
 *  3) Yahoo Finance News Search API (automatic resilient fallback when TV/GNews return 0 on datacenter IPs)
 *  4) CoinDesk RSS (when crypto=1)
 *
 * Edge-cached for 15 minutes ONLY when items.length > 0 (never caches empty error responses!).
 */

interface RawApiNewsItem {
  id: string;
  title: string;
  url: string;
  source: string;
  publishedAt: number; // unix ms
  origin: 'tv' | 'gnews' | 'coindesk' | 'yahoo';
  lang: 'de' | 'en';
}

interface UpstreamFetchResult {
  items: RawApiNewsItem[];
  status: number;
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssXml(
  xml: string,
  origin: 'gnews' | 'coindesk',
  lang: 'de' | 'en',
  limit: number
): RawApiNewsItem[] {
  const items: RawApiNewsItem[] = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/g;
  let match: RegExpExecArray | null;

  while ((match = itemRe.exec(xml)) !== null && items.length < limit) {
    const block = match[1];
    const rawTitle =
      (block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/) || [])[1] || '';
    const rawLink =
      (block.match(/<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/) || [])[1] || '';
    const rawDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '';
    const rawSource =
      (block.match(/<source[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/source>/) || [])[1] || '';

    let title = decodeHtmlEntities(rawTitle);
    const source = decodeHtmlEntities(rawSource) || (origin === 'coindesk' ? 'CoinDesk' : 'Google News');

    // Google News titles often end with " - Publisher Name"
    if (origin === 'gnews' && source && title.endsWith(` - ${source}`)) {
      title = title.slice(0, -(source.length + 3)).trim();
    }

    const url = decodeHtmlEntities(rawLink);
    const parsedMs = rawDate ? Date.parse(rawDate) : Date.now();
    const publishedAt = Number.isFinite(parsedMs) ? parsedMs : Date.now();

    if (!title || !url) continue;
    items.push({
      id: `${origin}:${url.slice(-48)}:${publishedAt}`,
      title,
      url,
      source,
      publishedAt,
      origin,
      lang,
    });
  }

  return items;
}

async function fetchTradingViewNews(tvSymbol: string, limit = 8): Promise<UpstreamFetchResult> {
  try {
    const resp = await fetch(
      `https://news-headlines.tradingview.com/v2/view/headlines/symbol?client=web&lang=en&symbol=${encodeURIComponent(
        tvSymbol
      )}`,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json, text/plain, */*',
          Origin: 'https://www.tradingview.com',
          Referer: 'https://www.tradingview.com/',
        },
      }
    );
    if (!resp.ok) return { items: [], status: resp.status };
    const json = (await resp.json()) as {
      items?: Array<{
        id?: string;
        title?: string;
        published?: number;
        provider?: string;
        source?: string;
        storyPath?: string;
        link?: string;
      }>;
    };

    const out: RawApiNewsItem[] = [];
    for (const it of (json.items || []).slice(0, limit)) {
      const title = decodeHtmlEntities(String(it.title || ''));
      if (!title) continue;
      const url = it.link
        ? String(it.link)
        : it.storyPath
        ? `https://www.tradingview.com${it.storyPath}`
        : `https://www.tradingview.com/symbols/${tvSymbol.replace(':', '-')}/news/`;
      const pubSec = Number(it.published);
      const publishedAt = Number.isFinite(pubSec) && pubSec > 1e9 ? pubSec * 1000 : Date.now();
      const source = String(it.source || it.provider || 'TradingView')
        .replace(/-/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());

      out.push({
        id: `tv:${it.id || `${tvSymbol}:${publishedAt}`}`,
        title,
        url,
        source,
        publishedAt,
        origin: 'tv',
        lang: 'en',
      });
    }
    return { items: out, status: resp.status };
  } catch {
    return { items: [], status: 0 };
  }
}

async function fetchGoogleNewsRss(
  query: string,
  lang: 'de' | 'en',
  limit = 8
): Promise<UpstreamFetchResult> {
  try {
    const localeParams =
      lang === 'de' ? 'hl=de&gl=DE&ceid=DE:de' : 'hl=en-US&gl=US&ceid=US:en';
    const fullQuery = `${query} when:14d`;
    const resp = await fetch(
      `https://news.google.com/rss/search?q=${encodeURIComponent(fullQuery)}&${localeParams}`,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/rss+xml, application/xml, text/xml, */*',
        },
      }
    );
    if (!resp.ok) return { items: [], status: resp.status };
    const xml = await resp.text();
    return { items: parseRssXml(xml, 'gnews', lang, limit), status: resp.status };
  } catch {
    return { items: [], status: 0 };
  }
}

/**
 * Clean a query or TradingView symbol into a concise Yahoo Finance News Search query.
 * E.g. "NASDAQ:AAPL" -> "AAPL", '"Allianz" Aktie OR Dividende' -> "Allianz"
 */
function buildYahooNewsQuery(tvSymbol: string, gnewsQuery: string): string {
  if (tvSymbol) {
    const parts = tvSymbol.split(':');
    const sym = (parts[parts.length - 1] || '').trim();
    if (sym && /^[A-Z0-9._-]{1,12}$/.test(sym)) return sym;
  }
  if (gnewsQuery) {
    const quoted = gnewsQuery.match(/"([^"]{2,40})"/);
    if (quoted?.[1]) return quoted[1].trim();
    return gnewsQuery
      .replace(/\b(OR|AND|Aktie|stock|earnings|Quartalszahlen|Dividende)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40);
  }
  return '';
}

async function fetchYahooFinanceNews(query: string, limit = 8): Promise<UpstreamFetchResult> {
  if (!query) return { items: [], status: 0 };
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
  let lastStatus = 0;

  for (const host of hosts) {
    try {
      const resp = await fetch(
        `https://${host}/v1/finance/search?q=${encodeURIComponent(
          query
        )}&newsCount=${limit}&quotesCount=0&enableFuzzyQuery=false`,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'application/json, text/plain, */*',
          },
        }
      );
      lastStatus = resp.status;
      if (!resp.ok) continue;
      const json = (await resp.json()) as {
        news?: Array<{
          uuid?: string;
          title?: string;
          publisher?: string;
          link?: string;
          providerPublishTime?: number;
        }>;
      };
      const out: RawApiNewsItem[] = [];
      for (const n of (json.news || []).slice(0, limit)) {
        const title = decodeHtmlEntities(String(n.title || ''));
        const url = String(n.link || '').trim();
        if (!title || !url) continue;
        const pubSec = Number(n.providerPublishTime);
        const publishedAt = Number.isFinite(pubSec) && pubSec > 1e9 ? pubSec * 1000 : Date.now();
        out.push({
          id: `yahoo:${n.uuid || `${query}:${publishedAt}`}`,
          title,
          url,
          source: decodeHtmlEntities(String(n.publisher || 'Yahoo Finance')),
          publishedAt,
          origin: 'yahoo',
          lang: 'en',
        });
      }
      if (out.length > 0) return { items: out, status: resp.status };
    } catch {
      // try next host
    }
  }
  return { items: [], status: lastStatus };
}

async function fetchCoinDeskRss(limit = 20): Promise<UpstreamFetchResult> {
  try {
    const resp = await fetch('https://www.coindesk.com/arc/outboundfeeds/rss/', {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/rss+xml, application/xml, text/xml, */*',
      },
    });
    if (!resp.ok) return { items: [], status: resp.status };
    const xml = await resp.text();
    return { items: parseRssXml(xml, 'coindesk', 'en', limit), status: resp.status };
  } catch {
    return { items: [], status: 0 };
  }
}

export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const tvSymbol = (url.searchParams.get('tv') || '').trim().toUpperCase().slice(0, 32);
  const gnewsQuery = (url.searchParams.get('q') || '').trim().slice(0, 120);
  const langParam = (url.searchParams.get('lang') || 'en').toLowerCase();
  const lang: 'de' | 'en' = langParam === 'de' ? 'de' : 'en';
  const cryptoFlag = url.searchParams.get('crypto') === '1';

  if (cryptoFlag) {
    const cd = await fetchCoinDeskRss(20);
    return new Response(
      JSON.stringify({
        items: cd.items,
        fetchedAt: Date.now(),
        meta: { coindeskStatus: cd.status, count: cd.items.length },
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': cd.items.length > 0 ? 'public, max-age=900' : 'no-store',
        },
      }
    );
  }

  if (!tvSymbol && !gnewsQuery) {
    return new Response(JSON.stringify({ error: 'Parameter tv oder q erforderlich' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const validTv = /^[A-Z0-9._:-]{2,32}$/.test(tvSymbol) ? tvSymbol : '';

  const [tvRes, gnewsRes] = await Promise.all([
    validTv ? fetchTradingViewNews(validTv, 8) : Promise.resolve({ items: [], status: 0 }),
    gnewsQuery ? fetchGoogleNewsRss(gnewsQuery, lang, 8) : Promise.resolve({ items: [], status: 0 }),
  ]);

  let yahooRes: UpstreamFetchResult = { items: [], status: 0 };
  const combinedPrimary = [...tvRes.items, ...gnewsRes.items];

  // Resilient fallback: if both TradingView & Google News returned 0 items (e.g. datacenter IP block),
  // query Yahoo Finance News Search API which works reliably on Cloudflare Workers.
  if (combinedPrimary.length === 0) {
    const yq = buildYahooNewsQuery(validTv, gnewsQuery);
    if (yq) {
      yahooRes = await fetchYahooFinanceNews(yq, 8);
    }
  }

  const items = [...combinedPrimary, ...yahooRes.items];
  return new Response(
    JSON.stringify({
      items,
      fetchedAt: Date.now(),
      meta: {
        tvStatus: tvRes.status,
        gnewsStatus: gnewsRes.status,
        yahooStatus: yahooRes.status,
        tvCount: tvRes.items.length,
        gnewsCount: gnewsRes.items.length,
        yahooCount: yahooRes.items.length,
      },
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        // Never edge-cache empty responses!
        'Cache-Control': items.length > 0 ? 'public, max-age=900' : 'no-store',
      },
    }
  );
}
