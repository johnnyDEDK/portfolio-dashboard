import type { SecurityFundamentals } from '../fundamentalsMapper';
import { getFundamentalsKey } from '../watchlistAdvisor';
import type { PortfolioSnapshot, Security } from '../types';
import type { NewsEntity } from './types';

interface MoveMetrics {
  ret1dPct: number | null;
  ret5dPct: number | null;
  dailyVolPct: number | null;
  sigma1d: number | null;
  sigma5d: number | null;
  maxAbsSigma: number;
  dominantMovePct: number | null;
  dominantMoveHorizon: '1T' | '5T';
}

function computeMoveMetrics(sec: Security): MoveMetrics {
  const prices = sec.prices.filter((p) => p.close > 0);
  if (sec.latest && sec.latest.close > 0) {
    const last = prices[prices.length - 1];
    if (!last || sec.latest.epochDay > last.epochDay) prices.push(sec.latest);
    else if (sec.latest.epochDay === last.epochDay) prices[prices.length - 1] = sec.latest;
  }

  if (prices.length < 6) {
    return {
      ret1dPct: null,
      ret5dPct: null,
      dailyVolPct: null,
      sigma1d: null,
      sigma5d: null,
      maxAbsSigma: 0,
      dominantMovePct: null,
      dominantMoveHorizon: '1T',
    };
  }

  const last = prices[prices.length - 1].close;
  const prev1 = prices[prices.length - 2].close;
  const prev5 = prices[Math.max(0, prices.length - 6)].close;

  const ret1dPct = Number((((last - prev1) / prev1) * 100).toFixed(2));
  const ret5dPct = Number((((last - prev5) / prev5) * 100).toFixed(2));

  const slice = prices.slice(-252);
  const logRets: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    const r = Math.log(slice[i].close / slice[i - 1].close);
    if (Number.isFinite(r) && Math.abs(r) < 0.6) logRets.push(r);
  }

  let dailyVolPct: number | null = null;
  if (logRets.length >= 20) {
    const mean = logRets.reduce((a, b) => a + b, 0) / logRets.length;
    const variance =
      logRets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, logRets.length - 1);
    dailyVolPct = Number((Math.sqrt(variance) * 100).toFixed(2));
  }

  const sigma1d =
    dailyVolPct != null && dailyVolPct > 0.05 ? Number((ret1dPct / dailyVolPct).toFixed(2)) : null;
  const sigma5d =
    dailyVolPct != null && dailyVolPct > 0.05
      ? Number((ret5dPct / (dailyVolPct * Math.sqrt(5))).toFixed(2))
      : null;

  const abs1 = Math.abs(sigma1d ?? 0);
  const abs5 = Math.abs(sigma5d ?? 0);
  const maxAbsSigma = Number(Math.max(abs1, abs5).toFixed(2));
  const dominantMoveHorizon: '1T' | '5T' = abs1 >= abs5 ? '1T' : '5T';
  const dominantMovePct = dominantMoveHorizon === '1T' ? ret1dPct : ret5dPct;

  return {
    ret1dPct,
    ret5dPct,
    dailyVolPct,
    sigma1d,
    sigma5d,
    maxAbsSigma,
    dominantMovePct,
    dominantMoveHorizon,
  };
}

/** Clean German broker security name into a readable company name */
export function cleanCompanyLabel(name: string): string {
  const cleaned = name
    .replace(/\b(DL|EO|SF|NK|DK|HD|O\.?N\.?|CL\.?\s*[A-Z]|ADR|SPONS|UCITS|ETF|ACC|DIST|DEO|AEO|USD|EUR|REG\.?S|INH\.?)[-,.\d/]*\b/gi, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(INC\.?|CORP\.?|AG|SE|NV|N\.V\.|PLC|LTD\.?|A\/S|HOLDING[S]?|HLDGS|GRP|GROUP|CO\.?)\b/gi, ' ')
    .replace(/[-,/]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || name.trim();
}

interface CuratedStockOverride {
  match: RegExp;
  shortLabel: string;
  tvSymbol: string;
  gnewsQuery: string;
  lang: 'de' | 'en';
}

const CURATED_STOCK_OVERRIDES: CuratedStockOverride[] = [
  { match: /\ballianz\b/i, shortLabel: 'Allianz', tvSymbol: 'XETR:ALV', gnewsQuery: '"Allianz" Aktie OR Quartalszahlen OR Dividende', lang: 'de' },
  { match: /\bmünchener rück|munich re\b/i, shortLabel: 'Münchener Rück', tvSymbol: 'XETR:MUV2', gnewsQuery: '"Münchener Rück" OR "Munich Re" Aktie', lang: 'de' },
  { match: /\bmtu aero\b/i, shortLabel: 'MTU Aero Engines', tvSymbol: 'XETR:MTX', gnewsQuery: '"MTU Aero Engines" Aktie OR Quartalszahlen', lang: 'de' },
  { match: /\bbayer\b/i, shortLabel: 'Bayer', tvSymbol: 'XETR:BAYN', gnewsQuery: '"Bayer" Aktie OR Glyphosat OR Pharma', lang: 'de' },
  { match: /\bsap\b/i, shortLabel: 'SAP', tvSymbol: 'XETR:SAP', gnewsQuery: '"SAP" Aktie OR Cloud OR Quartalszahlen', lang: 'de' },
  { match: /\basml\b/i, shortLabel: 'ASML', tvSymbol: 'EURONEXT:ASML', gnewsQuery: '"ASML" stock OR earnings OR lithography', lang: 'en' },
  { match: /\bnovo.?nordisk\b/i, shortLabel: 'Novo Nordisk', tvSymbol: 'OMXCOP:NOVO_B', gnewsQuery: '"Novo Nordisk" stock OR Wegovy OR earnings', lang: 'en' },
  { match: /\borsted|ørsted\b/i, shortLabel: 'Ørsted', tvSymbol: 'OMXCOP:ORSTED', gnewsQuery: '"Orsted" OR "Ørsted" stock OR offshore wind', lang: 'en' },
  { match: /\bmaersk|møller|moller\b/i, shortLabel: 'Maersk', tvSymbol: 'OMXCOP:MAERSK_B', gnewsQuery: '"Maersk" stock OR freight rates', lang: 'en' },
  { match: /\bnvidia\b/i, shortLabel: 'NVIDIA', tvSymbol: 'NASDAQ:NVDA', gnewsQuery: '"Nvidia" stock OR earnings OR AI chips', lang: 'en' },
  { match: /\bsea\s*ltd|sea limited\b/i, shortLabel: 'Sea Limited', tvSymbol: 'NYSE:SE', gnewsQuery: '"Sea Limited" OR "Shopee" stock OR earnings', lang: 'en' },
  { match: /\bmeta platforms\b/i, shortLabel: 'Meta', tvSymbol: 'NASDAQ:META', gnewsQuery: '"Meta Platforms" stock OR earnings', lang: 'en' },
  { match: /\bmicrosoft\b/i, shortLabel: 'Microsoft', tvSymbol: 'NASDAQ:MSFT', gnewsQuery: '"Microsoft" stock OR Azure OR earnings', lang: 'en' },
  { match: /\balphabet|google\b/i, shortLabel: 'Alphabet', tvSymbol: 'NASDAQ:GOOGL', gnewsQuery: '"Alphabet" OR "Google" stock OR earnings', lang: 'en' },
  { match: /\bapple\b/i, shortLabel: 'Apple', tvSymbol: 'NASDAQ:AAPL', gnewsQuery: '"Apple" stock OR iPhone OR earnings', lang: 'en' },
  { match: /\bamazon\b/i, shortLabel: 'Amazon', tvSymbol: 'NASDAQ:AMZN', gnewsQuery: '"Amazon" stock OR AWS OR earnings', lang: 'en' },
  { match: /\bsnowflake\b/i, shortLabel: 'Snowflake', tvSymbol: 'NYSE:SNOW', gnewsQuery: '"Snowflake" stock OR earnings OR AI', lang: 'en' },
  { match: /\bmongodb\b/i, shortLabel: 'MongoDB', tvSymbol: 'NASDAQ:MDB', gnewsQuery: '"MongoDB" stock OR earnings', lang: 'en' },
  { match: /\btwilio\b/i, shortLabel: 'Twilio', tvSymbol: 'NYSE:TWLO', gnewsQuery: '"Twilio" stock OR earnings', lang: 'en' },
  { match: /\bsalesforce\b/i, shortLabel: 'Salesforce', tvSymbol: 'NYSE:CRM', gnewsQuery: '"Salesforce" stock OR earnings', lang: 'en' },
  { match: /\bjpmorgan\b/i, shortLabel: 'JPMorgan', tvSymbol: 'NYSE:JPM', gnewsQuery: '"JPMorgan" stock OR earnings OR Dimon', lang: 'en' },
  { match: /\bgoldman sachs\b/i, shortLabel: 'Goldman Sachs', tvSymbol: 'NYSE:GS', gnewsQuery: '"Goldman Sachs" stock OR earnings', lang: 'en' },
  { match: /\bnext\s?era\b/i, shortLabel: 'NextEra Energy', tvSymbol: 'NYSE:NEE', gnewsQuery: '"NextEra Energy" stock OR earnings', lang: 'en' },
  { match: /\bintuitive surg/i, shortLabel: 'Intuitive Surgical', tvSymbol: 'NASDAQ:ISRG', gnewsQuery: '"Intuitive Surgical" stock OR da Vinci', lang: 'en' },
  { match: /\bibm\b/i, shortLabel: 'IBM', tvSymbol: 'NYSE:IBM', gnewsQuery: '"IBM" stock OR earnings OR AI', lang: 'en' },
  { match: /\btencent\b/i, shortLabel: 'Tencent', tvSymbol: 'HKEX:700', gnewsQuery: '"Tencent" stock OR earnings', lang: 'en' },
  { match: /\bmeituan\b/i, shortLabel: 'Meituan', tvSymbol: 'HKEX:3690', gnewsQuery: '"Meituan" stock OR earnings', lang: 'en' },
  { match: /\bxiaomi\b/i, shortLabel: 'Xiaomi', tvSymbol: 'HKEX:1810', gnewsQuery: '"Xiaomi" stock OR EV OR earnings', lang: 'en' },
];

interface EtfThemeRule {
  id: string;
  label: string;
  shortLabel: string;
  match: RegExp;
  tvSymbol: string;
  gnewsQuery: string;
  lang: 'de' | 'en';
}

const ETF_THEME_RULES: EtfThemeRule[] = [
  {
    id: 'THEME_CLEAN_ENERGY',
    label: 'Clean Energy & Zinsen (ETF-Thema)',
    shortLabel: 'Clean Energy',
    match: /clean\s*energy|cl\.?\s*energy|solar|wind|iqqh/i,
    tvSymbol: 'NASDAQ:ICLN',
    gnewsQuery: '"clean energy" OR solar ETF stocks interest rates',
    lang: 'en',
  },
  {
    id: 'THEME_CYBERSECURITY',
    label: 'Cybersecurity & Digital Security (ETF-Thema)',
    shortLabel: 'Cybersecurity',
    match: /digital\s*sec|digitil\.?\s*secur|cyber|l0ck/i,
    tvSymbol: 'NASDAQ:CIBR',
    gnewsQuery: 'cybersecurity stocks sector earnings',
    lang: 'en',
  },
  {
    id: 'THEME_HEALTHCARE',
    label: 'Healthcare & Pharma (ETF-Thema)',
    shortLabel: 'Healthcare',
    match: /health\s*care|hctrue|pharma|biotech/i,
    tvSymbol: 'AMEX:XLV',
    gnewsQuery: 'healthcare pharma biotech stocks sector',
    lang: 'en',
  },
  {
    id: 'THEME_WORLD_IT',
    label: 'Global IT & Halbleiter (ETF-Thema)',
    shortLabel: 'Tech / IT',
    match: /ittrue|information\s*tech|nasdaq|lyms|tnow/i,
    tvSymbol: 'NASDAQ:QQQ',
    gnewsQuery: 'Nasdaq 100 tech stocks semiconductor earnings',
    lang: 'en',
  },
  {
    id: 'THEME_REAL_ESTATE',
    label: 'Immobilien / REITs (ETF-Thema)',
    shortLabel: 'REITs / Immo',
    match: /epra|nareit|e\.n\.g\.|real\s*estate|reit|10aj/i,
    tvSymbol: 'AMEX:VNQ',
    gnewsQuery: 'REIT real estate stocks interest rates Fed ECB',
    lang: 'en',
  },
  {
    id: 'THEME_EUROPE',
    label: 'Europa & EZB (STOXX 600 / EMU)',
    shortLabel: 'Europa / EZB',
    match: /stoxx|europe|emu|lyp6|vfem/i,
    tvSymbol: 'XETR:EXSA',
    gnewsQuery: 'STOXX 600 OR DAX OR EZB Zinsen Börse',
    lang: 'de',
  },
  {
    id: 'THEME_EMERGING_MARKETS',
    label: 'Emerging Markets & China (ETF-Thema)',
    shortLabel: 'Emerging Markets',
    match: /emerging|emimi|vfea|is3n/i,
    tvSymbol: 'AMEX:EEM',
    gnewsQuery: 'emerging markets stocks China stimulus India',
    lang: 'en',
  },
  {
    id: 'THEME_SMALL_CAP',
    label: 'Global Small Caps & Zinsen',
    shortLabel: 'Small Caps',
    match: /small\s*cap|iusn/i,
    tvSymbol: 'AMEX:IWM',
    gnewsQuery: 'small cap stocks Russell 2000 interest rates',
    lang: 'en',
  },
  {
    id: 'THEME_GLOBAL_EQUITY',
    label: 'Weltmarkt & Makro (MSCI World / All-World)',
    shortLabel: 'Weltmarkt / Makro',
    match: /msci|ftse|all.?world|acwi|a\.c\.w|a\.w\.|ptf\s*st|vwce|eunl|spyi|vgwd|vgwe|qdvw|lyy0|iqqw/i,
    tvSymbol: 'AMEX:SPY',
    gnewsQuery: 'S&P 500 OR MSCI World Fed Zinsen Aktienmarkt',
    lang: 'de',
  },
];

function detectCryptoCoin(sec: Security): { id: string; label: string; shortLabel: string; tvSymbol: string; gnewsQuery: string } | null {
  const upper = `${sec.name} ${sec.tickerSymbol || ''}`.toUpperCase();
  if (/\b(BITCOIN|BTC)\b/.test(upper)) {
    return {
      id: 'CRYPTO_BTC',
      label: 'Bitcoin (BTC)',
      shortLabel: 'Bitcoin',
      tvSymbol: 'BITSTAMP:BTCUSD',
      gnewsQuery: 'Bitcoin price ETF flows Fed',
    };
  }
  if (/\b(ETHEREUM|ETH)\b/.test(upper)) {
    return {
      id: 'CRYPTO_ETH',
      label: 'Ethereum (ETH)',
      shortLabel: 'Ethereum',
      tvSymbol: 'BITSTAMP:ETHUSD',
      gnewsQuery: 'Ethereum price ETH ETF upgrade',
    };
  }
  if (/\b(SOLANA|SOL)\b/.test(upper)) {
    return {
      id: 'CRYPTO_SOL',
      label: 'Solana (SOL)',
      shortLabel: 'Solana',
      tvSymbol: 'COINBASE:SOLUSD',
      gnewsQuery: 'Solana price SOL ETF ecosystem',
    };
  }
  return null;
}

function inferTvSymbolFromTicker(ticker?: string): string | null {
  if (!ticker) return null;
  const t = ticker.trim().toUpperCase();
  const suffixMap: Record<string, string> = {
    '.DE': 'XETR',
    '.MU': 'MUN',
    '.TG': 'TRADEGATE',
    '.CO': 'OMXCOP',
    '.AS': 'EURONEXT',
    '.PA': 'EURONEXT',
    '.MI': 'MIL',
    '.L': 'LSE',
    '.HK': 'HKEX',
    '.SW': 'SIX',
  };
  for (const [suf, ex] of Object.entries(suffixMap)) {
    if (t.endsWith(suf)) {
      const base = t.slice(0, -suf.length);
      if (base) return `${ex}:${base}`;
    }
  }
  if (/^[A-Z]{1,5}$/.test(t)) return `NASDAQ:${t}`;
  return null;
}

/**
 * Resolves all open portfolio holdings + all watchlist titles into a compact,
 * deduplicated list of `NewsEntity` targets (collapsing redundant broad ETFs
 * into shared macro/theme buckets so we fetch ~25–32 high-signal targets instead of 50+).
 */
export function resolvePortfolioNewsEntities(
  snapshot: PortfolioSnapshot,
  fundamentalsMap: Record<string, SecurityFundamentals> = {}
): NewsEntity[] {
  const perf = snapshot.getPerformance('1Y');
  const totalPortfolioValue = Math.max(1, perf.totalValue);

  const watchlistUuids = new Set<string>();
  for (const wl of snapshot.client.watchlists) {
    for (const id of wl.securityUuids) watchlistUuids.add(id);
  }

  const holdingByUuid = new Map(snapshot.holdings.map((h) => [h.security.uuid, h]));
  const allUuids = new Set<string>([
    ...snapshot.holdings.map((h) => h.security.uuid),
    ...watchlistUuids,
  ]);

  const entityMap = new Map<string, NewsEntity>();

  for (const uuid of allUuids) {
    const sec = snapshot.client.securities.find((s) => s.uuid === uuid);
    if (!sec) continue;

    const holding = holdingByUuid.get(uuid);
    const inPortfolio = Boolean(holding);
    const inWatchlist = watchlistUuids.has(uuid);
    const weightPct = holding
      ? Number(((holding.marketValue / totalPortfolioValue) * 100).toFixed(2))
      : 0;
    const moves = computeMoveMetrics(sec);

    const fKey = getFundamentalsKey(sec);
    const fund = fundamentalsMap[fKey] ?? null;

    // 1. Crypto
    const crypto = detectCryptoCoin(sec);
    if (crypto) {
      const existing = entityMap.get(crypto.id);
      if (existing) {
        existing.inPortfolio = existing.inPortfolio || inPortfolio;
        existing.inWatchlist = existing.inWatchlist || inWatchlist;
        existing.portfolioWeightPct = Number((existing.portfolioWeightPct + weightPct).toFixed(2));
        if (moves.maxAbsSigma > existing.maxAbsSigma) Object.assign(existing, moves);
        if (!existing.securityNames.includes(sec.name)) existing.securityNames.push(sec.name);
      } else {
        entityMap.set(crypto.id, {
          id: crypto.id,
          label: crypto.label,
          shortLabel: crypto.shortLabel,
          bucket: 'CRYPTO',
          inPortfolio,
          inWatchlist,
          portfolioWeightPct: weightPct,
          tvSymbol: crypto.tvSymbol,
          gnewsQuery: crypto.gnewsQuery,
          lang: 'en',
          securityNames: [sec.name],
          ...moves,
        });
      }
      continue;
    }

    // 2. ETFs -> collapse into thematic / macro buckets
    const isEtf =
      fund?.isEtf ||
      /\b(ETF|UCITS|MSCI|FTSE|STOXX|NASDAQ-100|S&P 500|A\.C\.W|A\.W\.|PTF ST|HCTRUE|ITTRUE|DLD|DLA|DEO|AEO)\b/i.test(
        sec.name
      );

    if (isEtf) {
      const rule =
        ETF_THEME_RULES.find((r) => r.match.test(`${sec.name} ${sec.tickerSymbol || ''}`)) ??
        ETF_THEME_RULES[ETF_THEME_RULES.length - 1];

      const existing = entityMap.get(rule.id);
      if (existing) {
        existing.inPortfolio = existing.inPortfolio || inPortfolio;
        existing.inWatchlist = existing.inWatchlist || inWatchlist;
        existing.portfolioWeightPct = Number((existing.portfolioWeightPct + weightPct).toFixed(2));
        if (moves.maxAbsSigma > existing.maxAbsSigma) {
          existing.ret1dPct = moves.ret1dPct;
          existing.ret5dPct = moves.ret5dPct;
          existing.dailyVolPct = moves.dailyVolPct;
          existing.sigma1d = moves.sigma1d;
          existing.sigma5d = moves.sigma5d;
          existing.maxAbsSigma = moves.maxAbsSigma;
          existing.dominantMovePct = moves.dominantMovePct;
          existing.dominantMoveHorizon = moves.dominantMoveHorizon;
        }
        if (!existing.securityNames.includes(sec.name)) existing.securityNames.push(sec.name);
      } else {
        entityMap.set(rule.id, {
          id: rule.id,
          label: rule.label,
          shortLabel: rule.shortLabel,
          bucket: 'ETF_THEME',
          inPortfolio,
          inWatchlist,
          portfolioWeightPct: weightPct,
          tvSymbol: rule.tvSymbol,
          gnewsQuery: rule.gnewsQuery,
          lang: rule.lang,
          securityNames: [sec.name],
          ...moves,
        });
      }
      continue;
    }

    // 3. Single Stock
    const curated = CURATED_STOCK_OVERRIDES.find((c) => c.match.test(sec.name));
    const cleanName = curated?.shortLabel ?? cleanCompanyLabel(sec.name);
    const entityId = fKey || sec.uuid;

    // Prefer curated primary TV symbol, then cached fundamentals exchange:symbol, then ticker suffix
    const fundTvSymbol =
      fund?.exchange && fund?.symbol
        ? `${fund.exchange.toUpperCase()}:${fund.symbol.toUpperCase()}`
        : null;
    const tvSymbol = curated?.tvSymbol ?? fundTvSymbol ?? inferTvSymbolFromTicker(sec.tickerSymbol);
    const isGermanIsin = sec.isin?.toUpperCase().startsWith('DE') || sec.isin?.toUpperCase().startsWith('AT');
    const lang: 'de' | 'en' = curated?.lang ?? (isGermanIsin ? 'de' : 'en');
    const gnewsQuery =
      curated?.gnewsQuery ??
      (lang === 'de'
        ? `"${cleanName}" Aktie OR Quartalszahlen`
        : `"${cleanName}" stock OR earnings`);

    const bucket = inPortfolio ? 'HOLDING_STOCK' : 'WATCHLIST_STOCK';
    const existing = entityMap.get(entityId);
    if (existing) {
      existing.inPortfolio = existing.inPortfolio || inPortfolio;
      existing.inWatchlist = existing.inWatchlist || inWatchlist;
      existing.portfolioWeightPct = Number((existing.portfolioWeightPct + weightPct).toFixed(2));
      if (inPortfolio) existing.bucket = 'HOLDING_STOCK';
    } else {
      entityMap.set(entityId, {
        id: entityId,
        label: sec.name,
        shortLabel: cleanName,
        bucket,
        inPortfolio,
        inWatchlist,
        portfolioWeightPct: weightPct,
        tvSymbol,
        gnewsQuery,
        lang,
        securityNames: [sec.name],
        ...moves,
      });
    }
  }

  // Sort by highest priority first: biggest movers & largest portfolio weights first
  return Array.from(entityMap.values()).sort((a, b) => {
    const scoreA = a.maxAbsSigma * 2 + a.portfolioWeightPct * 0.4 + (a.inPortfolio ? 2 : 0);
    const scoreB = b.maxAbsSigma * 2 + b.portfolioWeightPct * 0.4 + (b.inPortfolio ? 2 : 0);
    return scoreB - scoreA;
  });
}
