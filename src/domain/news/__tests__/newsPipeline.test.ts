import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { deduplicateSecurities, parsePortfolioBinary } from '../../../parser/portfolioParser';
import { buildPortfolioSnapshot } from '../../engine';
import {
  buildNewsFeed,
  classifyCatalyst,
  classifySourceTier,
  isClickbaitHeadline,
  resolvePortfolioNewsEntities,
  type RawNewsItem,
} from '../index';

const REAL_PORTFOLIO_PATH = path.resolve(
  process.cwd(),
  'PortfolioPerformance_binary.backup-after-open.backup-after-open.backup.portfolio'
);

describe('News Entity Resolution & Signal Pipeline', () => {
  it('filters clickbait, classifies source tiers, and tags primary catalysts accurately', () => {
    expect(isClickbaitHeadline('3 Stocks to Buy Before Friday')).toBe(true);
    expect(isClickbaitHeadline("Here's Why Nvidia Stock Is Up Today")).toBe(true);
    expect(isClickbaitHeadline('Orsted Target Raised to DKK170 From DKK155 by Deutsche Bank')).toBe(
      false
    );

    expect(classifySourceTier('Reuters')).toBe('PRIMARY');
    expect(classifySourceTier('Dow Jones')).toBe('PRIMARY');
    expect(classifySourceTier('Simply Wall St.')).toBe('LOW_SIGNAL');
    expect(classifySourceTier('TipRanks')).toBe('LOW_SIGNAL');

    expect(classifyCatalyst('Nvidia Beats Estimates on Strong AI Data Center Earnings').type).toBe(
      'EARNINGS'
    );
    expect(classifyCatalyst('Orsted Target Raised to DKK170 From DKK155 by Deutsche Bank').type).toBe(
      'ANALYST'
    );
    expect(classifyCatalyst('MTU Aero Engines AG Reports Manager Acquisition').type).toBe(
      'REGULATORY'
    );
    expect(classifyCatalyst('Fed Interest Rate Decision Weighs on Clean Energy Cost of Capital').type).toBe(
      'MACRO_RATES'
    );
  });

  it('deduplicates syndicated wire copies, merges multi-entity links, and ranks by materiality', () => {
    const now = Date.now();
    const entities = [
      {
        id: 'US67066G1040',
        label: 'NVIDIA CORP.',
        shortLabel: 'NVIDIA',
        bucket: 'WATCHLIST_STOCK' as const,
        inPortfolio: false,
        inWatchlist: true,
        portfolioWeightPct: 0,
        tvSymbol: 'NASDAQ:NVDA',
        gnewsQuery: '"Nvidia" stock',
        lang: 'en' as const,
        securityNames: ['NVIDIA CORP.'],
        ret1dPct: 4.5,
        ret5dPct: 19.3,
        dailyVolPct: 3.1,
        sigma1d: 1.45,
        sigma5d: 2.74,
        maxAbsSigma: 2.74,
        dominantMovePct: 19.3,
        dominantMoveHorizon: '5T' as const,
      },
      {
        id: 'KYG875721634',
        label: 'TENCENT HLDGS',
        shortLabel: 'Tencent',
        bucket: 'HOLDING_STOCK' as const,
        inPortfolio: true,
        inWatchlist: false,
        portfolioWeightPct: 0.3,
        tvSymbol: 'HKEX:700',
        gnewsQuery: '"Tencent" stock',
        lang: 'en' as const,
        securityNames: ['TENCENT HLDGS'],
        ret1dPct: 5.2,
        ret5dPct: 7.1,
        dailyVolPct: 2.1,
        sigma1d: 2.41,
        sigma5d: 1.47,
        maxAbsSigma: 2.41,
        dominantMovePct: 5.2,
        dominantMoveHorizon: '1T' as const,
      },
    ];

    const rawByEntityId: Record<string, RawNewsItem[]> = {
      US67066G1040: [
        {
          id: '1',
          title: '3 Stocks to Buy Before Nvidia Earnings',
          url: 'https://example.com/clickbait',
          source: 'Motley Fool',
          publishedAt: now - 1000,
          origin: 'gnews',
          lang: 'en',
        },
        {
          id: '2',
          title: 'Nvidia Faces China AI Chip Spending Pullback as Tencent and Alibaba Cut Orders',
          url: 'https://reuters.com/nvda-china',
          source: 'Reuters',
          publishedAt: now - 3600_000,
          origin: 'tv',
          lang: 'en',
        },
        {
          id: '3',
          title: 'Nvidia Valuation Check After Recent Rally',
          url: 'https://simplywall.st/nvda',
          source: 'Simply Wall St.',
          publishedAt: now - 1800_000,
          origin: 'gnews',
          lang: 'en',
        },
      ],
      KYG875721634: [
        {
          id: '4',
          title: 'Nvidia Faces China AI Chip Spending Pullback as Tencent and Alibaba Reduce Orders',
          url: 'https://syndicated.example.com/nvda-china',
          source: 'Benzinga',
          publishedAt: now - 3500_000,
          origin: 'tv',
          lang: 'en',
        },
      ],
    };

    const feed = buildNewsFeed(entities, rawByEntityId, now);

    expect(feed.stats.clickbaitDroppedCount).toBe(1);
    expect(feed.stats.duplicatesCollapsedCount).toBe(1);
    expect(feed.stats.lowSignalDemotedCount).toBe(1);
    expect(feed.stats.cleanStoriesCount).toBe(1);

    // Canonical story must be Reuters (PRIMARY) and merged across BOTH NVIDIA and Tencent!
    const top = feed.stories[0];
    expect(top.source).toBe('Reuters');
    expect(top.sourceTier).toBe('PRIMARY');
    expect(top.duplicateCount).toBe(1);
    expect(top.entities.map((e) => e.shortLabel).sort()).toEqual(['NVIDIA', 'Tencent']);

    // Simply Wall St. must be demoted below Reuters
    expect(feed.stories[1].isLowSignal).toBe(true);

    // Move-attribution cards pair both movers with the Reuters story
    expect(feed.movers.length).toBe(2);
    expect(feed.movers[0].topStory?.source).toBe('Reuters');
  });

  it('resolves all real portfolio holdings & watchlist titles cleanly with ETF theme collapsing', () => {
    if (!fs.existsSync(REAL_PORTFOLIO_PATH)) return;
    const buf = fs.readFileSync(REAL_PORTFOLIO_PATH);
    const client = deduplicateSecurities(parsePortfolioBinary(new Uint8Array(buf)));
    const snapshot = buildPortfolioSnapshot(client);

    const entities = resolvePortfolioNewsEntities(snapshot);

    // 41 holdings + 9 watchlist = 50 securities collapsed into ~35-42 deduplicated targets
    expect(entities.length).toBeGreaterThanOrEqual(25);
    expect(entities.length).toBeLessThan(45);

    // Broad global ETFs collapsed into 1 shared THEME_GLOBAL_EQUITY bucket
    const globalTheme = entities.find((e) => e.id === 'THEME_GLOBAL_EQUITY');
    expect(globalTheme).toBeDefined();
    expect(globalTheme!.securityNames.length).toBeGreaterThanOrEqual(4);

    // Ambiguous Sea Limited disambiguated cleanly
    const sea = entities.find((e) => e.shortLabel === 'Sea Limited');
    expect(sea).toBeDefined();
    expect(sea!.tvSymbol).toBe('NYSE:SE');
    expect(sea!.gnewsQuery).toContain('Sea Limited');

    // Allianz uses XETR:ALV and German locale
    const alv = entities.find((e) => e.shortLabel === 'Allianz');
    expect(alv).toBeDefined();
    expect(alv!.tvSymbol).toBe('XETR:ALV');
    expect(alv!.lang).toBe('de');

    // Crypto coins resolved
    expect(entities.some((e) => e.id === 'CRYPTO_BTC')).toBe(true);
    expect(entities.some((e) => e.id === 'CRYPTO_ETH')).toBe(true);
    expect(entities.some((e) => e.id === 'CRYPTO_SOL')).toBe(true);
  });
});
