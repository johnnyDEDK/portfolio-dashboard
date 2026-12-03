import type {
  CatalystType,
  MoverAttribution,
  NewsEntity,
  NewsFeedResult,
  RankedNewsItem,
  RawNewsItem,
  SourceTier,
} from './types';

/** Hard clickbait / listicle rejection filter */
const CLICKBAIT_RE =
  /\b(\d+\s+(stocks?|etfs?|coins?)\s+to\s+buy|top\s+\d+\s+stocks?|best\s+stocks?\s+to\s+buy|should\s+you\s+buy|is\s+it\s+time\s+to\s+buy|millionaire[- ]maker|buy\s+the\s+dip\s+now|wallstreetbets|here'?s\s+why\s+.+\s+stock\s+(moved|rose|fell|dropped|is\s+up|is\s+down)\s+today|aktien\s+f[üu]r\s+die\s+ewigkeit|jetzt\s+noch\s+einsteigen)\b/i;

/** Primary institutional financial wires */
const PRIMARY_SOURCE_RE =
  /\b(reuters|dow\s*jones|wall\s*street\s*journal|wsj|bloomberg|financial\s*times|ft|handelsblatt|manager\s*magazin|boersen-zeitung|börsen-zeitung|cnbc|barron'?s|coindesk|eqs|dgap|sec|tradingview|dpa-afx|wirtschaftswoche|faz|spiegel)\b/i;

/** Low-signal SEO / automated rewrite / syndication farms (demoted & hidden by default) */
const LOW_SIGNAL_SOURCE_RE =
  /\b(simply\s*wall\s*st|tipranks|24\/7\s*wall\s*st|motley\s*fool|zacks|investorplace|newsbtc|u\.today|zycrypto|cryptopotato|finbold|benzinga\s*insights|marketbeat|defense\s*world|etf\s*daily\s*news|stocknews)\b/i;

const CATALYST_RULES: Array<{ type: CatalystType; label: string; weight: number; re: RegExp }> = [
  {
    type: 'EARNINGS',
    label: 'Earnings & Zahlen',
    weight: 1.55,
    re: /\b(earnings|quartalszahlen|jahreszahlen|gesch[äa]ftszahlen|umsatz|gewinn|revenue|eps|guidance|ausblick|prognose|profit\s*warning|gewinnwarnung|beats?\s*estimates|misses?\s*estimates|q[1-4]\s*20\d\d|quarterly\s*results)\b/i,
  },
  {
    type: 'REGULATORY',
    label: 'Regulatorik / Ad-hoc',
    weight: 1.45,
    re: /\b(fda|ema|antitrust|kartell|lawsuit|klage|glyphosat|litigation|sec\s*filing|ad-hoc|manager\s*acquisition|directors'?\s*dealing|treasury\s*shares|buyback|aktienr[üu]ckkauf|sanction|tariff|z[öo]lle|export\s*curb|regulator|investigation|fine|bu[ßs]geld)\b/i,
  },
  {
    type: 'M_AND_A',
    label: 'M&A / Strategie',
    weight: 1.4,
    re: /\b(acquir|acquisition|[üu]bernahme|merger|fusion|spin-?off|abspaltung|ipo|buyout|takeover|stake|beteiligung|joint\s*venture|partnership|vertrag|deal\s*worth)\b/i,
  },
  {
    type: 'ANALYST',
    label: 'Analysten & Kursziel',
    weight: 1.3,
    re: /\b(upgrade|downgrade|price\s*target|kursziel|target\s*raised|target\s*cut|overweight|underweight|outperform|buy\s*rating|sell\s*rating|reiterates?|initiates?\s*coverage|deutsche\s*bank|goldman\s*sachs\s*raises|morgan\s*stanley\s*cuts|jpmorgan\s*upgrades|bofa)\b/i,
  },
  {
    type: 'CRYPTO_FLOWS',
    label: 'Krypto-Flows / On-Chain',
    weight: 1.25,
    re: /\b(etf\s*inflow|etf\s*outflow|spot\s*bitcoin|spot\s*eth|halving|staking|mainnet|hard\s*fork|whale|liquidation|stablecoin|sec\s*crypto|solana\s*etf|bitcoin\s*etf)\b/i,
  },
  {
    type: 'MACRO_RATES',
    label: 'Makro & Zinsen',
    weight: 1.2,
    re: /\b(fed\b|federal\s*reserve|ecb|ezb|interest\s*rate|leitzins|zinsen|inflation|cpi|payroll|arbeitsmarkt|recession|rezession|gdp|bip|treasury\s*yield|anleiherendite|cost\s*of\s*capital|oil\s*price|freight\s*rate|frachtraten)\b/i,
  },
];

export function classifySourceTier(source: string): SourceTier {
  if (LOW_SIGNAL_SOURCE_RE.test(source)) return 'LOW_SIGNAL';
  if (PRIMARY_SOURCE_RE.test(source)) return 'PRIMARY';
  return 'STANDARD';
}

export function classifyCatalyst(title: string): {
  type: CatalystType;
  label: string;
  weight: number;
} {
  for (const rule of CATALYST_RULES) {
    if (rule.re.test(title)) {
      return { type: rule.type, label: rule.label, weight: rule.weight };
    }
  }
  return { type: 'GENERAL', label: 'Marktnews', weight: 1.0 };
}

export function isClickbaitHeadline(title: string): boolean {
  return CLICKBAIT_RE.test(title);
}

function tokenizeHeadline(title: string): Set<string> {
  const stop = new Set([
    'stock', 'stocks', 'share', 'shares', 'aktie', 'aktien', 'today', 'heute',
    'after', 'with', 'from', 'that', 'this', 'what', 'about', 'into', 'over',
    'nach', 'über', 'fuer', 'durch', 'wird', 'sind', 'sein', 'mehr', 'neue',
  ]);
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9äöüß\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3 && !stop.has(w));
  return new Set(words);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

const SOURCE_TIER_WEIGHT: Record<SourceTier, number> = {
  PRIMARY: 1.35,
  STANDARD: 1.0,
  LOW_SIGNAL: 0.45,
};

function computeRecencyMultiplier(publishedAt: number, nowMs: number): number {
  const ageHours = Math.max(0, (nowMs - publishedAt) / 3_600_000);
  if (ageHours <= 12) return 1.35;
  if (ageHours <= 36) return 1.15;
  if (ageHours <= 96) return 0.95;
  if (ageHours <= 168) return 0.78;
  return 0.6;
}

function computeMaterialityScore(
  catalystWeight: number,
  sourceTier: SourceTier,
  publishedAt: number,
  entities: RankedNewsItem['entities'],
  nowMs: number
): number {
  const maxSigma = entities.reduce((m, e) => Math.max(m, e.maxAbsSigma), 0);
  const totalWeight = entities.reduce((s, e) => s + e.portfolioWeightPct, 0);
  const hasPortfolio = entities.some((e) => e.inPortfolio);

  const moveFactor = 1 + Math.min(3.0, maxSigma * 0.45);
  const exposureFactor = hasPortfolio
    ? 1.15 + Math.min(0.65, totalWeight * 0.04)
    : 0.95;
  const recency = computeRecencyMultiplier(publishedAt, nowMs);

  const raw =
    catalystWeight *
    SOURCE_TIER_WEIGHT[sourceTier] *
    recency *
    moveFactor *
    exposureFactor *
    28;

  return Math.round(Math.min(100, Math.max(10, raw)));
}

/**
 * Runs the full deterministic financial news signal pipeline:
 * 1) Clickbait rejection
 * 2) Source-tier scoring (Primary wire vs. Standard vs. Low-signal SEO farm)
 * 3) Shingle Jaccard deduplication across all entities (merging multi-entity matches!)
 * 4) Catalyst tagging
 * 5) Materiality ranking (Catalyst × SourceTier × Recency × Move σ × Portfolio Exposure)
 * 6) Move-Attribution pairing for top volatility-normalized movers (|σ| ≥ 1.5)
 */
export function buildNewsFeed(
  entities: NewsEntity[],
  rawByEntityId: Record<string, RawNewsItem[]>,
  nowMs = Date.now()
): NewsFeedResult {
  const entityById = new Map(entities.map((e) => [e.id, e]));

  let rawHeadlinesCount = 0;
  let clickbaitDroppedCount = 0;
  let duplicatesCollapsedCount = 0;
  const entitiesWithNewsSet = new Set<string>();

  interface Cluster {
    item: RankedNewsItem;
    tokens: Set<string>;
    entityIds: Set<string>;
    catalystWeight: number;
  }

  const clusters: Cluster[] = [];

  // Process primary-tier sources first so canonical cluster keeps the highest-quality wire headline
  const flatEntries: Array<{ entity: NewsEntity; raw: RawNewsItem; tier: SourceTier }> = [];
  for (const entity of entities) {
    const list = rawByEntityId[entity.id] ?? [];
    for (const raw of list) {
      rawHeadlinesCount++;
      if (isClickbaitHeadline(raw.title)) {
        clickbaitDroppedCount++;
        continue;
      }
      flatEntries.push({ entity, raw, tier: classifySourceTier(raw.source) });
    }
  }

  const tierOrder: Record<SourceTier, number> = { PRIMARY: 0, STANDARD: 1, LOW_SIGNAL: 2 };
  flatEntries.sort((a, b) => {
    const td = tierOrder[a.tier] - tierOrder[b.tier];
    if (td !== 0) return td;
    return b.raw.publishedAt - a.raw.publishedAt;
  });

  for (const { entity, raw, tier } of flatEntries) {
    const tokens = tokenizeHeadline(raw.title);
    const entityBadge = {
      id: entity.id,
      shortLabel: entity.shortLabel,
      bucket: entity.bucket,
      inPortfolio: entity.inPortfolio,
      inWatchlist: entity.inWatchlist,
      portfolioWeightPct: entity.portfolioWeightPct,
      dominantMovePct: entity.dominantMovePct,
      maxAbsSigma: entity.maxAbsSigma,
    };

    // Check for near-duplicate story (same URL or Jaccard >= 0.45)
    let matchedCluster: Cluster | null = null;
    for (const c of clusters) {
      if (c.item.url === raw.url || jaccardSimilarity(c.tokens, tokens) >= 0.45) {
        matchedCluster = c;
        break;
      }
    }

    if (matchedCluster) {
      duplicatesCollapsedCount++;
      matchedCluster.item.duplicateCount++;
      if (!matchedCluster.entityIds.has(entity.id)) {
        matchedCluster.entityIds.add(entity.id);
        matchedCluster.item.entities.push(entityBadge);
        entitiesWithNewsSet.add(entity.id);
      }
      continue;
    }

    const cat = classifyCatalyst(raw.title);
    entitiesWithNewsSet.add(entity.id);

    clusters.push({
      tokens,
      entityIds: new Set([entity.id]),
      catalystWeight: cat.weight,
      item: {
        id: raw.id,
        title: raw.title,
        url: raw.url,
        source: raw.source,
        sourceTier: tier,
        publishedAt: raw.publishedAt,
        origin: raw.origin,
        lang: raw.lang,
        catalyst: cat.type,
        catalystLabel: cat.label,
        duplicateCount: 0,
        entities: [entityBadge],
        materialityScore: 50,
        isLowSignal: tier === 'LOW_SIGNAL',
      },
    });
  }

  // Finalize materiality scores & sort
  const stories: RankedNewsItem[] = clusters.map((c) => {
    c.item.materialityScore = computeMaterialityScore(
      c.catalystWeight,
      c.item.sourceTier,
      c.item.publishedAt,
      c.item.entities,
      nowMs
    );
    return c.item;
  });

  stories.sort((a, b) => {
    // Clean stories always ahead of low-signal SEO farms
    if (a.isLowSignal !== b.isLowSignal) return a.isLowSignal ? 1 : -1;
    if (b.materialityScore !== a.materialityScore) return b.materialityScore - a.materialityScore;
    return b.publishedAt - a.publishedAt;
  });

  const lowSignalDemotedCount = stories.filter((s) => s.isLowSignal).length;
  const cleanStories = stories.filter((s) => !s.isLowSignal);

  // Build Move-Attribution cards for volatility-normalized movers (|σ| >= 1.5, or top 5)
  const significantMovers = entities
    .filter((e) => e.maxAbsSigma >= 1.5 && e.dominantMovePct != null)
    .sort((a, b) => b.maxAbsSigma - a.maxAbsSigma);

  const moverCandidates =
    significantMovers.length >= 3
      ? significantMovers.slice(0, 6)
      : [...entities]
          .filter((e) => e.dominantMovePct != null)
          .sort((a, b) => b.maxAbsSigma - a.maxAbsSigma)
          .slice(0, 5);

  const movers: MoverAttribution[] = moverCandidates.map((entity) => {
    const matchingClean = cleanStories.filter((s) =>
      s.entities.some((en) => en.id === entity.id)
    );
    const matchingAny =
      matchingClean.length > 0
        ? matchingClean
        : stories.filter((s) => s.entities.some((en) => en.id === entity.id));

    return {
      entity: entityById.get(entity.id) ?? entity,
      topStory: matchingAny[0] ?? null,
      supportingStoriesCount: Math.max(0, matchingAny.length - 1),
    };
  });

  return {
    movers,
    stories,
    entities,
    stats: {
      entitiesResolved: entities.length,
      entitiesWithNews: entitiesWithNewsSet.size,
      rawHeadlinesCount,
      clickbaitDroppedCount,
      duplicatesCollapsedCount,
      lowSignalDemotedCount,
      cleanStoriesCount: cleanStories.length,
    },
  };
}
