export type NewsAssetBucket = 'HOLDING_STOCK' | 'WATCHLIST_STOCK' | 'ETF_THEME' | 'CRYPTO';

export type CatalystType =
  | 'EARNINGS'
  | 'ANALYST'
  | 'REGULATORY'
  | 'M_AND_A'
  | 'MACRO_RATES'
  | 'CRYPTO_FLOWS'
  | 'GENERAL';

export type SourceTier = 'PRIMARY' | 'STANDARD' | 'LOW_SIGNAL';

export interface RawNewsItem {
  id: string;
  title: string;
  url: string;
  source: string;
  publishedAt: number; // unix ms
  origin: 'tv' | 'gnews' | 'coindesk' | 'yahoo';
  lang: 'de' | 'en';
}

export interface NewsEntity {
  /** Stable deduplicated cache key (e.g. ISIN, theme ID, or coin ID) */
  id: string;
  label: string;
  shortLabel: string;
  bucket: NewsAssetBucket;
  /** True if owned directly in open holdings (or ETF theme held in depot) */
  inPortfolio: boolean;
  /** True if on at least one watchlist */
  inWatchlist: boolean;
  /** Combined portfolio weight (%) of this entity (or sum of ETFs in this theme) */
  portfolioWeightPct: number;
  /** TradingView EXCHANGE:SYMBOL for primary wire lookup */
  tvSymbol: string | null;
  /** Disambiguated Google News search query */
  gnewsQuery: string | null;
  /** Preferred Google News locale */
  lang: 'de' | 'en';
  /** Underlying security names represented by this entity (useful for ETF theme grouping) */
  securityNames: string[];
  /** Latest 1-day return (%) */
  ret1dPct: number | null;
  /** Latest 5-trading-day return (%) */
  ret5dPct: number | null;
  /** 1Y daily return volatility (%) */
  dailyVolPct: number | null;
  /** Volatility-normalized 1D move (z-score) */
  sigma1d: number | null;
  /** Volatility-normalized 5D move (z-score) */
  sigma5d: number | null;
  /** Max(|sigma1d|, |sigma5d|) */
  maxAbsSigma: number;
  /** Direction of the dominant move */
  dominantMovePct: number | null;
  dominantMoveHorizon: '1T' | '5T';
}

export interface RankedNewsItem {
  id: string;
  title: string;
  url: string;
  source: string;
  sourceTier: SourceTier;
  publishedAt: number;
  origin: 'tv' | 'gnews' | 'coindesk' | 'yahoo';
  lang: 'de' | 'en';
  catalyst: CatalystType;
  catalystLabel: string;
  /** Number of additional near-duplicate wire copies collapsed into this story */
  duplicateCount: number;
  /** Entities from portfolio/watchlist linked to this story */
  entities: Array<{
    id: string;
    shortLabel: string;
    bucket: NewsAssetBucket;
    inPortfolio: boolean;
    inWatchlist: boolean;
    portfolioWeightPct: number;
    dominantMovePct: number | null;
    maxAbsSigma: number;
  }>;
  /** Composite materiality score (Catalyst × SourceTier × Recency × Move σ × Exposure) */
  materialityScore: number;
  /** True if flagged as low-signal SEO/syndication rewrite (hidden by default) */
  isLowSignal: boolean;
}

export interface MoverAttribution {
  entity: NewsEntity;
  topStory: RankedNewsItem | null;
  supportingStoriesCount: number;
}

export interface NewsFeedStats {
  entitiesResolved: number;
  entitiesWithNews: number;
  rawHeadlinesCount: number;
  clickbaitDroppedCount: number;
  duplicatesCollapsedCount: number;
  lowSignalDemotedCount: number;
  cleanStoriesCount: number;
}

export interface NewsFeedResult {
  movers: MoverAttribution[];
  stories: RankedNewsItem[];
  entities: NewsEntity[];
  stats: NewsFeedStats;
}
