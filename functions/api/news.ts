/**
 * Cloudflare Pages Function: GET /api/news
 * Privacy-preserving: receives ONLY public identifiers (TradingView symbol, search query, language, or crypto flag) —
 * never any portfolio amounts, shares, or user data.
 *
 * Aggregates:
 *  1) TradingView News Headlines (primary: Dow Jones, Reuters, EQS/Regulatory, Analyst targets, US/EU/Crypto)
 *  2) Google News RSS (DE/EN complement for German coverage & ETF macro themes)
 *  3) CoinDesk RSS (when crypto=1)
 *
 * Edge-cached for 15 minutes (Cache-Control: public, max-age=900) so refreshing the News tab
 * stays fast and well within Cloudflare Free Tier subrequest limits (max 2 upstream fetches per call).
 */

interface RawApiNewsItem {
  id: string;
  title: string;
  url: string;
  source: string;
  publishedAt: number; // unix ms
  origin: 'tv' | 'gnews' | 'coindesk';
  lang: 'de' | 'en';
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
    let source = decodeHtmlEntities(rawSource) || (origin === 'coindesk' ? 'CoinDesk' : 'Google News');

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

async function fetchTradingViewNews(tvSymbol: string, limit = 8): Promise<RawApiNewsItem[]> {
  try {
    const resp = await fetch(
      `https://news-headlines.tradingview.com/v2/view/headlines/symbol?client=web&lang=en&symbol=${encodeURIComponent(
        tvSymbol
      )}`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
          Accept: 'application/json',
        },
      }
    );
    if (!resp.ok) return [];
    const json = (await resp.json()) as {
      items?: Array<{
        id?: string;
        title?: string;
        published?: number;
        provider?: string;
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
      const source = String(it.provider || 'TradingView')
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
    return out;
  } catch {
    return [];
  }
}

async function fetchGoogleNewsRss(
  query: string,
  lang: 'de' | 'en',
  limit = 8
): Promise<RawApiNewsItem[]> {
  try {
    const localeParams =
      lang === 'de' ? 'hl=de&gl=DE&ceid=DE:de' : 'hl=en-US&gl=US&ceid=US:en';
    const fullQuery = `${query} when:14d`;
    const resp = await fetch(
      `https://news.google.com/rss/search?q=${encodeURIComponent(fullQuery)}&${localeParams}`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
          Accept: 'application/rss+xml, application/xml, text/xml',
        },
      }
    );
    if (!resp.ok) return [];
    const xml = await resp.text();
    return parseRssXml(xml, 'gnews', lang, limit);
  } catch {
    return [];
  }
}

async function fetchCoinDeskRss(limit = 20): Promise<RawApiNewsItem[]> {
  try {
    const resp = await fetch('https://www.coindesk.com/arc/outboundfeeds/rss/', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
        Accept: 'application/rss+xml, application/xml, text/xml',
      },
    });
    if (!resp.ok) return [];
    const xml = await resp.text();
    return parseRssXml(xml, 'coindesk', 'en', limit);
  } catch {
    return [];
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
    const items = await fetchCoinDeskRss(20);
    return new Response(JSON.stringify({ items, fetchedAt: Date.now() }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=900',
      },
    });
  }

  if (!tvSymbol && !gnewsQuery) {
    return new Response(JSON.stringify({ error: 'Parameter tv oder q erforderlich' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const validTv = /^[A-Z0-9._:-]{2,32}$/.test(tvSymbol) ? tvSymbol : '';

  const [tvItems, gnewsItems] = await Promise.all([
    validTv ? fetchTradingViewNews(validTv, 8) : Promise.resolve([]),
    gnewsQuery ? fetchGoogleNewsRss(gnewsQuery, lang, 8) : Promise.resolve([]),
  ]);

  const items = [...tvItems, ...gnewsItems];
  return new Response(JSON.stringify({ items, fetchedAt: Date.now() }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=900',
    },
  });
}
