import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ExternalLink,
  Filter,
  Loader2,
  Newspaper,
  RefreshCw,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { InfoTip } from '../components/InfoTip';
import type { SecurityFundamentals } from '../domain/fundamentalsMapper';
import {
  buildNewsFeed,
  fetchPortfolioNewsBatch,
  resolvePortfolioNewsEntities,
  type CatalystType,
  type NewsFeedResult,
  type RawNewsItem,
} from '../domain/news';
import type { PortfolioSnapshot } from '../domain/types';
import { loadPref } from '../storage/db';

type ScopeFilter = 'all' | 'portfolio' | 'watchlist' | 'etf' | 'crypto';

const CATALYST_STYLES: Record<CatalystType, string> = {
  EARNINGS: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  REGULATORY: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  M_AND_A: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  ANALYST: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  CRYPTO_FLOWS: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  MACRO_RATES: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  GENERAL: 'bg-slate-800 text-slate-300 border-slate-700',
};

const CATALYST_OPTIONS: Array<{ id: CatalystType | 'ALL'; label: string }> = [
  { id: 'ALL', label: 'Alle Katalysatoren' },
  { id: 'EARNINGS', label: 'Earnings' },
  { id: 'ANALYST', label: 'Analysten' },
  { id: 'REGULATORY', label: 'Regulatorik' },
  { id: 'M_AND_A', label: 'M&A' },
  { id: 'MACRO_RATES', label: 'Makro & Zinsen' },
  { id: 'CRYPTO_FLOWS', label: 'Krypto-Flows' },
];

function formatRelativeAge(ts: number): string {
  const diffMin = Math.max(1, Math.round((Date.now() - ts) / 60_000));
  if (diffMin < 60) return `vor ${diffMin} Min.`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `vor ${diffH} Std.`;
  const diffD = Math.round(diffH / 24);
  if (diffD === 1) return 'gestern';
  if (diffD <= 14) return `vor ${diffD} Tagen`;
  return new Date(ts).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
}

function formatSignedPct(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '–';
  return `${v >= 0 ? '+' : ''}${v.toFixed(1).replace('.', ',')} %`;
}

export function NewsDashboard({ snapshot }: { snapshot: PortfolioSnapshot }) {
  const [fundamentalsMap, setFundamentalsMap] = useState<Record<string, SecurityFundamentals>>({});
  const [rawByEntityId, setRawByEntityId] = useState<Record<string, RawNewsItem[]>>({});
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [diagnosticNote, setDiagnosticNote] = useState<string | null>(null);

  const [scope, setScope] = useState<ScopeFilter>('all');
  const [catalystFilter, setCatalystFilter] = useState<CatalystType | 'ALL'>('ALL');
  const [entityFilterId, setEntityFilterId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showLowSignal, setShowLowSignal] = useState(false);

  useEffect(() => {
    void loadPref<Record<string, SecurityFundamentals>>('watchlist_fundamentals_v1', {}).then(
      (saved) => {
        if (saved && typeof saved === 'object') setFundamentalsMap(saved);
      }
    );
  }, []);

  const entities = useMemo(
    () => resolvePortfolioNewsEntities(snapshot, fundamentalsMap),
    [snapshot, fundamentalsMap]
  );

  const runFetch = useCallback(
    async (forceRefresh = false) => {
      if (entities.length === 0) return;
      setLoading(true);
      setProgress({ done: 0, total: entities.length, label: '' });
      try {
        const res = await fetchPortfolioNewsBatch(entities, {
          forceRefresh,
          onProgress: (done, total, label) => setProgress({ done, total, label }),
        });
        setRawByEntityId(res.rawByEntityId);
        setUpdatedAt(res.cacheUpdatedAt);
        setDiagnosticNote(res.diagnosticNote);
      } finally {
        setLoading(false);
        setProgress(null);
        setLoadedOnce(true);
      }
    },
    [entities]
  );

  // Auto-load on first visit (served instantly from 15-min IndexedDB cache if fresh)
  useEffect(() => {
    if (!loadedOnce && entities.length > 0) {
      void runFetch(false);
    }
  }, [entities.length, loadedOnce, runFetch]);

  const feed: NewsFeedResult = useMemo(
    () => buildNewsFeed(entities, rawByEntityId),
    [entities, rawByEntityId]
  );

  const filteredStories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return feed.stories.filter((s) => {
      if (!showLowSignal && s.isLowSignal) return false;
      if (catalystFilter !== 'ALL' && s.catalyst !== catalystFilter) return false;
      if (entityFilterId && !s.entities.some((e) => e.id === entityFilterId)) return false;

      if (scope === 'portfolio' && !s.entities.some((e) => e.inPortfolio && e.bucket === 'HOLDING_STOCK')) {
        return false;
      }
      if (scope === 'watchlist' && !s.entities.some((e) => e.inWatchlist)) {
        return false;
      }
      if (scope === 'etf' && !s.entities.some((e) => e.bucket === 'ETF_THEME')) {
        return false;
      }
      if (scope === 'crypto' && !s.entities.some((e) => e.bucket === 'CRYPTO')) {
        return false;
      }

      if (q) {
        const hay = `${s.title} ${s.source} ${s.entities.map((e) => e.shortLabel).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [feed.stories, showLowSignal, catalystFilter, entityFilterId, scope, searchQuery]);

  const activeEntityFilter = entityFilterId
    ? entities.find((e) => e.id === entityFilterId) ?? null
    : null;

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <section className="rounded-2xl bg-slate-900/90 border border-slate-800/90 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Newspaper className="w-4 h-4 text-indigo-400" />
              <h2 className="text-sm sm:text-base font-bold text-white">
                Markt- &amp; Depot-News (Move-Attribution)
              </h2>
              <InfoTip
                title="Signal-gefilterte Depot-News"
                body="Sammelt News für alle deine Aktien, thematischen ETF-Cluster (z. B. Clean Energy, Cybersecurity, Makro) und Kryptos über TradingView-Primärwires (Reuters, Dow Jones, EQS), Google News (DE/EN) und CoinDesk. Clickbait wird entfernt, Duplikate gebündelt und Meldungen nach Relevanz (Katalysator × Primärquelle × σ-Bewegung × Depotgewicht) sortiert."
              />
            </div>
            <p className="text-xs text-slate-400">
              {feed.stats.entitiesResolved} Themen &amp; Titel überwacht ·{' '}
              {feed.stats.cleanStoriesCount} relevante Meldungen
              {feed.stats.duplicatesCollapsedCount > 0
                ? ` · ${feed.stats.duplicatesCollapsedCount} Duplikate gebündelt`
                : ''}
              {feed.stats.clickbaitDroppedCount > 0
                ? ` · ${feed.stats.clickbaitDroppedCount} Clickbait gefiltert`
                : ''}
              {updatedAt
                ? ` · Stand ${new Date(updatedAt).toLocaleTimeString('de-DE', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })} Uhr`
                : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void runFetch(true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/35 text-xs font-semibold text-indigo-200 disabled:opacity-50 transition-colors"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>{loading ? 'Aktualisiere…' : 'News aktualisieren'}</span>
          </button>
        </div>

        {/* Live progress bar */}
        {loading && progress && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-indigo-300">
              <span>
                Lade Primär-Wires &amp; RSS ({progress.done}/{progress.total})
                {progress.label ? ` · ${progress.label}` : '…'}
              </span>
              <span className="tabular-nums">
                {Math.round((progress.done / Math.max(1, progress.total)) * 100)} %
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-indigo-500 transition-all duration-200"
                style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {/* 1. Move-Drivers Strip (Volatility-Normalized Top Movers + #1 Attributed Headline) */}
      {feed.movers.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center gap-1.5 px-1 text-xs font-bold uppercase tracking-wider text-slate-300">
            <Activity className="w-3.5 h-3.5 text-amber-400" />
            <span>Was bewegt dein Depot? (Top σ-Mover)</span>
            <InfoTip
              title="Volatilitäts-normierte Move-Attribution (σ)"
              body="Zeigt die Titel mit den statistisch ungewöhnlichsten Kursbewegungen (gemessen in Standardabweichungen σ der eigenen 1J-Tagesvolatilität) direkt gepaart mit der wichtigsten zugehörigen Meldung."
              formula="σ (1T) = Tagesrendite ÷ Tagesvolatilität (1J)"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {feed.movers.map(({ entity, topStory, supportingStoriesCount }) => {
              const isPos = (entity.dominantMovePct ?? 0) >= 0;
              return (
                <div
                  key={entity.id}
                  className="rounded-2xl bg-slate-900/90 border border-slate-800/90 p-3 space-y-2 flex flex-col justify-between"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setEntityFilterId((prev) => (prev === entity.id ? null : entity.id))
                        }
                        className="text-left group"
                      >
                        <div className="text-xs font-bold text-white group-hover:text-indigo-300 transition-colors">
                          {entity.shortLabel}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {entity.inPortfolio
                            ? `Depot ${entity.portfolioWeightPct.toFixed(1)} %`
                            : entity.inWatchlist
                            ? 'Watchlist'
                            : entity.bucket === 'ETF_THEME'
                            ? 'ETF-Thema'
                            : 'Krypto'}
                        </div>
                      </button>

                      <div className="text-right shrink-0 tabular-nums">
                        <div
                          className={`inline-flex items-center gap-1 text-xs font-bold ${
                            isPos ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {isPos ? (
                            <TrendingUp className="w-3.5 h-3.5" />
                          ) : (
                            <TrendingDown className="w-3.5 h-3.5" />
                          )}
                          <span>{formatSignedPct(entity.dominantMovePct)}</span>
                          <span className="text-[10px] text-slate-500 font-normal">
                            ({entity.dominantMoveHorizon})
                          </span>
                        </div>
                        {entity.maxAbsSigma >= 1.2 && (
                          <div className="text-[10px] font-semibold text-amber-300">
                            {entity.maxAbsSigma.toFixed(1)}σ Bewegung
                          </div>
                        )}
                      </div>
                    </div>

                    {topStory ? (
                      <a
                        href={topStory.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block rounded-xl bg-slate-950/70 hover:bg-slate-800/70 border border-slate-800/80 p-2.5 space-y-1 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-1.5 text-[10px]">
                          <span
                            className={`font-semibold px-1.5 py-0.5 rounded-md border ${
                              CATALYST_STYLES[topStory.catalyst]
                            }`}
                          >
                            {topStory.catalystLabel}
                          </span>
                          <span className="text-slate-400 truncate">
                            {topStory.source} · {formatRelativeAge(topStory.publishedAt)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-200 font-medium leading-snug line-clamp-2">
                          {topStory.title}
                        </p>
                      </a>
                    ) : (
                      <div className="rounded-xl bg-slate-950/40 border border-slate-800/60 p-2.5 text-[11px] text-slate-500">
                        {loading ? 'Lade Meldungen…' : 'Keine aktuelle Primärmeldung gefunden.'}
                      </div>
                    )}
                  </div>

                  {supportingStoriesCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setEntityFilterId(entity.id)}
                      className="text-[10px] text-indigo-300 hover:text-indigo-200 font-medium text-left"
                    >
                      +{supportingStoriesCount} weitere Meldungen zu {entity.shortLabel} anzeigen →
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. Filter Bar */}
      <section className="rounded-2xl bg-slate-900/90 border border-slate-800/90 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Scope Pills */}
          {(
            [
              { id: 'all', label: 'Alle' },
              { id: 'portfolio', label: 'Depot-Aktien' },
              { id: 'watchlist', label: 'Watchlist' },
              { id: 'etf', label: 'ETFs & Makro' },
              { id: 'crypto', label: 'Krypto' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setScope(item.id)}
              className={`px-2.5 py-1 rounded-xl text-xs font-semibold border transition-colors ${
                scope === item.id
                  ? 'bg-indigo-500/20 text-indigo-200 border-indigo-500/40'
                  : 'bg-slate-950/60 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}

          {/* Search */}
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Titel, Thema oder Quelle filtern…"
              className="w-full pl-8 pr-3 py-1 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500/50"
            />
          </div>
        </div>

        {/* Catalyst Pills + Low-Signal Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-slate-500 mr-0.5" />
            {CATALYST_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCatalystFilter(opt.id)}
                className={`px-2 py-0.5 rounded-lg text-[11px] font-medium border transition-colors ${
                  catalystFilter === opt.id
                    ? 'bg-slate-700 text-white border-slate-500'
                    : 'bg-slate-950/50 text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {activeEntityFilter && (
              <button
                type="button"
                onClick={() => setEntityFilterId(null)}
                className="text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-indigo-500/20 text-indigo-200 border border-indigo-500/40"
              >
                Filter: {activeEntityFilter.shortLabel} ×
              </button>
            )}
            {feed.stats.lowSignalDemotedCount > 0 && (
              <button
                type="button"
                onClick={() => setShowLowSignal((v) => !v)}
                className="text-[11px] text-slate-400 hover:text-slate-200 underline"
              >
                {showLowSignal
                  ? 'SEO-Artikel ausblenden'
                  : `+${feed.stats.lowSignalDemotedCount} SEO-Artikel anzeigen`}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* 3. Materiality-Ranked News Feed */}
      <section className="space-y-2">
        {filteredStories.length === 0 ? (
          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-8 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-200">
              {loading
                ? 'Lade aktuelle Markt- & Depot-News…'
                : feed.stats.rawHeadlinesCount === 0
                ? 'Keine News geladen'
                : 'Keine Meldungen für diesen Filter'}
            </p>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              {feed.stats.rawHeadlinesCount === 0
                ? diagnosticNote ||
                  'Der News-Proxy (/api/news) läuft serverseitig auf Cloudflare Pages. Klicke auf „News aktualisieren“ oder öffne die deployte App.'
                : 'Versuche einen anderen Katalysator- oder Bereichsfilter.'}
            </p>
          </div>
        ) : (
          filteredStories.slice(0, 60).map((story) => (
            <article
              key={story.id}
              className={`rounded-2xl bg-slate-900/90 border p-3.5 transition-colors hover:border-slate-700 ${
                story.isLowSignal ? 'border-slate-800/60 opacity-70' : 'border-slate-800/90'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-2">
                  {/* Meta Row */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span
                      className={`font-semibold px-2 py-0.5 rounded-full border ${
                        CATALYST_STYLES[story.catalyst]
                      }`}
                    >
                      {story.catalystLabel}
                    </span>
                    <span className="font-semibold text-slate-300">{story.source}</span>
                    {story.sourceTier === 'PRIMARY' && (
                      <span className="inline-flex items-center gap-0.5 text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-1.5 py-0.5 rounded-full font-medium">
                        <Sparkles className="w-2.5 h-2.5" />
                        Primärquelle
                      </span>
                    )}
                    {story.duplicateCount > 0 && (
                      <span className="text-slate-400 bg-slate-800/80 px-1.5 py-0.5 rounded-full">
                        +{story.duplicateCount} ähnlich
                      </span>
                    )}
                    <span className="text-slate-500">· {formatRelativeAge(story.publishedAt)}</span>
                  </div>

                  {/* Headline */}
                  <a
                    href={story.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group inline-flex items-start gap-1.5 text-sm font-semibold text-slate-100 hover:text-indigo-300 leading-snug transition-colors"
                  >
                    <span>{story.title}</span>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-500 group-hover:text-indigo-300 shrink-0 mt-0.5" />
                  </a>

                  {/* Linked Portfolio / Watchlist Entity Pills */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {story.entities.map((en) => (
                      <button
                        key={en.id}
                        type="button"
                        onClick={() =>
                          setEntityFilterId((prev) => (prev === en.id ? null : en.id))
                        }
                        className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-950/80 hover:bg-slate-800 text-slate-300 border border-slate-800 transition-colors tabular-nums"
                      >
                        <span>{en.shortLabel}</span>
                        {en.portfolioWeightPct >= 0.1 && (
                          <span className="text-slate-500">{en.portfolioWeightPct.toFixed(1)}%</span>
                        )}
                        {en.dominantMovePct != null && Math.abs(en.dominantMovePct) >= 0.5 && (
                          <span
                            className={
                              en.dominantMovePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }
                          >
                            {formatSignedPct(en.dominantMovePct)}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Materiality Score Pill */}
                <div className="shrink-0 text-right hidden sm:block">
                  <div className="inline-flex items-center gap-1 text-[10px] text-slate-500">
                    <span>Relevanz</span>
                    <InfoTip
                      title="Materialitäts-Score (10–100)"
                      body="Gewichtet jede Meldung nach Katalysator-Typ (Earnings/Regulatorik > Marktnews), Quellenqualität (Primärwire vs. Standard), Aktualität, ungewöhnlicher Kursbewegung (σ) und deinem Depotgewicht."
                    />
                  </div>
                  <div className="text-xs font-bold tabular-nums text-indigo-300">
                    {story.materialityScore}
                  </div>
                </div>
              </div>
            </article>
          ))
        )}
      </section>
    </div>
  );
}
