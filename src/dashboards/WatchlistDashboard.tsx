import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Award,
  Binoculars,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { PortfolioSnapshot } from '../domain/types';
import type { SecurityFundamentals } from '../domain/fundamentalsMapper';
import type { LiveEtfData } from '../domain/etfDataMapper';
import {
  evaluateWatchlist,
  getFundamentalsKey,
  type RecommendationTier,
  type WatchlistEvaluation,
} from '../domain/watchlistAdvisor';
import { formatCurrency, formatPercent, formatShortDate } from '../components/Formatters';
import { InfoTip } from '../components/InfoTip';
import { KpiCard } from '../components/KpiCard';
import { loadPref, savePref } from '../storage/db';

const FUNDAMENTALS_CACHE_KEY = 'watchlist_fundamentals_v1';
const LIVE_ETF_CACHE_KEY = 'live_etf_cache_v1';

type FilterMode = 'all' | 'buy' | 'hold' | 'caution';
type SortMode = 'score' | 'upside' | 'pe' | 'momentum' | 'rsi';

interface WatchlistDashboardProps {
  snapshot: PortfolioSnapshot;
  privacyMode: boolean;
}

const TIER_STYLES: Record<
  RecommendationTier,
  { badge: string; ring: string; bar: string }
> = {
  STRONG_BUY: {
    badge: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
    ring: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
    bar: 'bg-emerald-400',
  },
  BUY: {
    badge: 'bg-teal-500/15 text-teal-300 border-teal-500/35',
    ring: 'bg-teal-500/15 text-teal-300 border-teal-500/35',
    bar: 'bg-teal-400',
  },
  HOLD: {
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    ring: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    bar: 'bg-amber-400',
  },
  CAUTION: {
    badge: 'bg-orange-500/15 text-orange-300 border-orange-500/35',
    ring: 'bg-orange-500/15 text-orange-300 border-orange-500/35',
    bar: 'bg-orange-400',
  },
  AVOID: {
    badge: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
    ring: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
    bar: 'bg-rose-400',
  },
};

function fmtNum(v: number | null | undefined, digits = 1, suffix = ''): string {
  if (v == null || !Number.isFinite(v)) return '–';
  return `${v.toLocaleString('de-DE', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}${suffix}`;
}

function fmtMarketCap(v: number | null | undefined, currency: string): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '–';
  const sym = currency === 'EUR' ? '€' : currency === 'USD' ? '$' : currency;
  if (v >= 1e12) return `${(v / 1e12).toFixed(2).replace('.', ',')} Bio. ${sym}`;
  if (v >= 1e9) return `${(v / 1e9).toFixed(1).replace('.', ',')} Mrd. ${sym}`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(0)} Mio. ${sym}`;
  return `${v.toFixed(0)} ${sym}`;
}

export function WatchlistDashboard({ snapshot, privacyMode }: WatchlistDashboardProps) {
  const watchlists = snapshot.client.watchlists;
  const [selectedWlIdx, setSelectedWlIdx] = useState(0);
  const [fundamentalsMap, setFundamentalsMap] = useState<Record<string, SecurityFundamentals>>({});
  const [liveEtfCache, setLiveEtfCache] = useState<Record<string, LiveEtfData>>({});
  const [cacheLoaded, setCacheLoaded] = useState(false);

  const [loadingFund, setLoadingFund] = useState(false);
  const [fundProgress, setFundProgress] = useState<{ done: number; total: number } | null>(null);
  const [fundStatus, setFundStatus] = useState<string | null>(null);

  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [sortMode, setSortMode] = useState<SortMode>('score');
  const [expandedUuid, setExpandedUuid] = useState<string | null>(null);
  const autoFetchedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      loadPref<Record<string, SecurityFundamentals>>(FUNDAMENTALS_CACHE_KEY, {}),
      loadPref<Record<string, LiveEtfData>>(LIVE_ETF_CACHE_KEY, {}),
    ]).then(([fCache, etfCache]) => {
      if (cancelled) return;
      setFundamentalsMap(fCache);
      setLiveEtfCache(etfCache);
      setCacheLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const activeWatchlist = watchlists[selectedWlIdx] ?? watchlists[0] ?? null;

  const activeSecurities = useMemo(() => {
    if (!activeWatchlist) return [];
    const byUuid = new Map(snapshot.client.securities.map((s) => [s.uuid, s]));
    return activeWatchlist.securityUuids
      .map((u) => byUuid.get(u))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
  }, [activeWatchlist, snapshot.client.securities]);

  const handleRefreshFundamentals = useCallback(async () => {
    if (activeSecurities.length === 0 || loadingFund) return;
    setLoadingFund(true);
    setFundStatus(null);
    setFundProgress({ done: 0, total: activeSecurities.length });

    const nextMap: Record<string, SecurityFundamentals> = { ...fundamentalsMap };
    let ok = 0;
    let fail = 0;
    let done = 0;

    // Fetch in concurrent batches of 3
    const batchSize = 3;
    for (let i = 0; i < activeSecurities.length; i += batchSize) {
      const batch = activeSecurities.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (sec) => {
          const key = getFundamentalsKey(sec);
          try {
            const params = new URLSearchParams();
            if (sec.isin) params.set('isin', sec.isin);
            if (sec.tickerSymbol) params.set('ticker', sec.tickerSymbol);
            params.set('name', sec.name);
            const resp = await fetch(`/api/fundamentals?${params.toString()}`);
            const ct = resp.headers.get('content-type') || '';
            if (resp.ok && ct.includes('json')) {
              const data = (await resp.json()) as SecurityFundamentals;
              if (data && data.symbol) {
                nextMap[key] = { ...data, key };
                ok++;
              } else {
                fail++;
              }
            } else {
              fail++;
            }
          } catch {
            fail++;
          } finally {
            done++;
            setFundProgress({ done, total: activeSecurities.length });
          }
        })
      );
    }

    setFundamentalsMap(nextMap);
    await savePref(FUNDAMENTALS_CACHE_KEY, nextMap);
    setLoadingFund(false);
    setFundProgress(null);

    if (ok > 0) {
      setFundStatus(
        `${ok} von ${activeSecurities.length} Titeln mit aktuellen Fundamentaldaten & Analystenzielen aktualisiert${
          fail > 0 ? ` (${fail} ohne Daten)` : ''
        }.`
      );
    } else {
      setFundStatus(
        'Fundamentaldaten-API aktuell nicht erreichbar — Technische Analyse & Depot-Fit bleiben voll aktiv.'
      );
    }
  }, [activeSecurities, fundamentalsMap, loadingFund]);

  // Auto-load fundamentals once on first visit if none of the active watchlist securities are cached yet
  useEffect(() => {
    if (!cacheLoaded || autoFetchedRef.current || activeSecurities.length === 0) return;
    const missingCount = activeSecurities.filter(
      (s) => !fundamentalsMap[getFundamentalsKey(s)]
    ).length;
    if (missingCount === activeSecurities.length) {
      autoFetchedRef.current = true;
      void handleRefreshFundamentals();
    } else {
      autoFetchedRef.current = true;
    }
  }, [cacheLoaded, activeSecurities, fundamentalsMap, handleRefreshFundamentals]);

  const evaluations = useMemo(() => {
    if (!activeWatchlist) return [];
    return evaluateWatchlist(
      snapshot,
      activeWatchlist.securityUuids,
      fundamentalsMap,
      liveEtfCache
    );
  }, [snapshot, activeWatchlist, fundamentalsMap, liveEtfCache]);

  const filteredEvaluations = useMemo(() => {
    let list = evaluations.filter((ev) => {
      if (filterMode === 'buy') {
        return ev.recommendation === 'STRONG_BUY' || ev.recommendation === 'BUY';
      }
      if (filterMode === 'hold') return ev.recommendation === 'HOLD';
      if (filterMode === 'caution') {
        return ev.recommendation === 'CAUTION' || ev.recommendation === 'AVOID';
      }
      return true;
    });

    list = [...list].sort((a, b) => {
      switch (sortMode) {
        case 'score':
          return b.compositeScore - a.compositeScore;
        case 'upside':
          return (b.fundamentals?.targetUpsidePct ?? -999) - (a.fundamentals?.targetUpsidePct ?? -999);
        case 'pe': {
          const pa = a.fundamentals?.peTtm && a.fundamentals.peTtm > 0 ? a.fundamentals.peTtm : 9999;
          const pb = b.fundamentals?.peTtm && b.fundamentals.peTtm > 0 ? b.fundamentals.peTtm : 9999;
          return pa - pb;
        }
        case 'momentum':
          return (b.technicals.ret12MPct ?? -999) - (a.technicals.ret12MPct ?? -999);
        case 'rsi':
          return (a.technicals.rsi14 ?? 999) - (b.technicals.rsi14 ?? 999);
      }
    });
    return list;
  }, [evaluations, filterMode, sortMode]);

  const ccy = snapshot.baseCurrency;

  if (watchlists.length === 0) {
    return (
      <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-8 text-center space-y-3 mt-4">
        <Binoculars className="w-9 h-9 text-indigo-400 mx-auto" />
        <h2 className="text-base font-bold text-white">Keine Watchlist in der Portfolio-Datei</h2>
        <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
          Lege in Portfolio Performance unter <strong>Wertpapiere → Watchlists</strong> eine Watchlist
          mit beobachteten Aktien oder ETFs an und lade die Datei erneut. Alle Titel werden hier
          automatisch nach KGV, Qualität, Momentum, Analystenzielen und Depot-Fit bewertet.
        </p>
      </div>
    );
  }

  const buyCount = evaluations.filter(
    (e) => e.recommendation === 'STRONG_BUY' || e.recommendation === 'BUY'
  ).length;
  const topPick = evaluations[0] ?? null;
  const upsides = evaluations
    .map((e) => e.fundamentals?.targetUpsidePct)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const avgUpside = upsides.length > 0 ? upsides.reduce((s, v) => s + v, 0) / upsides.length : null;
  const earningsSoon = evaluations.filter(
    (e) => e.daysToEarnings != null && e.daysToEarnings >= 0 && e.daysToEarnings <= 14
  );
  const fundCoveredCount = evaluations.filter((e) => e.hasFundamentals).length;

  return (
    <div className="space-y-4">
      {/* Header & Watchlist selector + Fundamentals Refresh Bar */}
      <section className="rounded-2xl bg-slate-900/90 border border-slate-800/90 p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-400 shrink-0" />
              <h2 className="text-sm font-bold text-white truncate">
                Investment-Research · {activeWatchlist?.name}
              </h2>
              <InfoTip
                title="6-Säulen Investment-Research-Modell"
                body="Jeder Watchlist-Titel wird auf Basis von 6 institutionellen Säulen (0–100 Punkte) bewertet: Bewertung (25 %: KGV, PEG, EV/EBITDA, FCF-Rendite, KUV/Wachstum), Qualität & Moat (20 %: ROIC, ROE, Margen, Rule of 40, Bilanz), Technik & Einstiegs-Timing (20 %: SMA 20/50/200, RSI-14, MACD, Bollinger, 12-1M Momentum), Wachstum (15 %: Umsatz & EPS YoY), Wall-Street-Konsens & Earnings-Radar (10 %) sowie Risiko & Depot-Fit (10 %: Volatilität, echte Korrelation & Überschneidung zu deinem Depot). Bei jedem Live-Kurs-Update werden alle Kennzahlen automatisch neu berechnet. Keine Anlageberatung im rechtlichen Sinne."
              />
            </div>
            <p className="text-[11px] text-slate-400">
              {fundCoveredCount}/{evaluations.length} Titel mit Fundamentaldaten &amp; Analystenkonsens
              {' · '}Technik &amp; Depot-Fit werden bei jedem Kurs-Update automatisch neu berechnet.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleRefreshFundamentals()}
            disabled={loadingFund}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/35 text-indigo-200 text-xs font-semibold transition-colors disabled:opacity-60 shrink-0"
          >
            {loadingFund ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            {loadingFund && fundProgress
              ? `Lade (${fundProgress.done}/${fundProgress.total})…`
              : 'Fundamentaldaten & Analysten aktualisieren'}
          </button>
        </div>

        {watchlists.length > 1 && (
          <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-800/80">
            {watchlists.map((wl, idx) => (
              <button
                key={`${wl.name}-${idx}`}
                type="button"
                onClick={() => setSelectedWlIdx(idx)}
                className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                  idx === selectedWlIdx
                    ? 'bg-indigo-500 text-white'
                    : 'bg-slate-950/70 text-slate-400 border border-slate-800 hover:text-slate-200'
                }`}
              >
                {wl.name} ({wl.securityUuids.length})
              </button>
            ))}
          </div>
        )}

        {fundStatus && (
          <div className="text-[11px] text-indigo-200/90 bg-indigo-500/10 border border-indigo-500/25 rounded-xl px-3 py-2 flex items-center gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
            <span>{fundStatus}</span>
          </div>
        )}
      </section>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <KpiCard
          label="Kauf-Kandidaten"
          value={`${buyCount} / ${evaluations.length}`}
          subValue="Score ≥ 65 (Kauf / Starker Kauf)"
          tone={buyCount > 0 ? 'positive' : 'neutral'}
          icon={<Award className="w-4 h-4 text-emerald-400" />}
        />
        <KpiCard
          label="Top-Pick aktuell"
          value={topPick ? `${topPick.compositeScore}/100` : '–'}
          subValue={topPick ? `${topPick.security.name} · ${topPick.recommendationLabel}` : 'Keine Titel'}
          tone={topPick && topPick.compositeScore >= 65 ? 'positive' : 'neutral'}
          icon={<Target className="w-4 h-4 text-indigo-400" />}
        />
        <KpiCard
          label="Ø Analysten-Upside"
          value={avgUpside != null ? formatPercent(avgUpside) : '–'}
          subValue={upsides.length > 0 ? `Basis: ${upsides.length} Kursziele (12M)` : 'Fundamentaldaten laden'}
          tone={avgUpside != null ? (avgUpside >= 10 ? 'positive' : avgUpside < 0 ? 'negative' : 'neutral') : 'neutral'}
          icon={<TrendingUp className="w-4 h-4 text-sky-400" />}
        />
        <KpiCard
          label="Earnings-Radar (≤14T)"
          value={`${earningsSoon.length} Titel`}
          subValue={
            earningsSoon.length > 0
              ? earningsSoon.map((e) => e.fundamentals?.symbol || e.security.tickerSymbol || e.security.name).join(', ')
              : 'Keine akuten Quartalszahlen'
          }
          tone={earningsSoon.length > 0 ? 'accent' : 'neutral'}
          icon={<CalendarClock className="w-4 h-4 text-amber-400" />}
        />
      </div>

      {/* Filter & Sort Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', `Alle (${evaluations.length})`],
              ['buy', `Kauf (${buyCount})`],
              ['hold', `Beobachten (${evaluations.filter((e) => e.recommendation === 'HOLD').length})`],
              [
                'caution',
                `Vorsicht (${
                  evaluations.filter((e) => e.recommendation === 'CAUTION' || e.recommendation === 'AVOID')
                    .length
                })`,
              ],
            ] as Array<[FilterMode, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilterMode(id)}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                filterMode === id
                  ? 'bg-indigo-500 text-white font-semibold'
                  : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-slate-500 mr-0.5">Sortierung:</span>
          {(
            [
              ['score', 'Score'],
              ['upside', 'Upside %'],
              ['pe', 'KGV'],
              ['momentum', '12M Mom.'],
              ['rsi', 'RSI niedrig'],
            ] as Array<[SortMode, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSortMode(id)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                sortMode === id
                  ? 'bg-slate-200 text-slate-950 font-semibold'
                  : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Research Cards */}
      <div className="space-y-3">
        {filteredEvaluations.length === 0 ? (
          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-8 text-center text-xs text-slate-400">
            Keine Watchlist-Titel in dieser Filterkategorie.
          </div>
        ) : (
          filteredEvaluations.map((ev) => (
            <WatchlistCard
              key={ev.security.uuid}
              ev={ev}
              ccy={ccy}
              privacyMode={privacyMode}
              expanded={expandedUuid === ev.security.uuid}
              onToggle={() =>
                setExpandedUuid((prev) => (prev === ev.security.uuid ? null : ev.security.uuid))
              }
            />
          ))
        )}
      </div>
    </div>
  );
}

function WatchlistCard({
  ev,
  ccy,
  privacyMode,
  expanded,
  onToggle,
}: {
  ev: WatchlistEvaluation;
  ccy: string;
  privacyMode: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const style = TIER_STYLES[ev.recommendation];
  const f = ev.fundamentals;
  const t = ev.technicals;
  const fit = ev.portfolioFit;

  return (
    <article className="rounded-2xl bg-slate-900/90 border border-slate-800/90 overflow-hidden transition-colors hover:border-slate-700">
      {/* Clickable Summary Header */}
      <button
        type="button"
        onClick={onToggle}
        className="w-full p-3.5 sm:p-4 text-left space-y-3"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm sm:text-base font-bold text-white truncate max-w-full">
                {ev.security.name}
              </span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${style.badge}`}
              >
                {ev.recommendationLabel}
              </span>
              {ev.daysToEarnings != null && ev.daysToEarnings >= 0 && ev.daysToEarnings <= 14 && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/35 shrink-0">
                  <AlertTriangle className="w-3 h-3" />
                  Earnings in {ev.daysToEarnings}T
                </span>
              )}
              {fit.totalExistingExposurePct >= 0.5 && (
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-300 border border-sky-500/25 shrink-0">
                  Im Depot: {fit.totalExistingExposurePct.toFixed(1)} %
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
              <span className="font-mono text-slate-300">
                {f?.symbol || ev.security.tickerSymbol || ev.security.isin || '–'}
              </span>
              {f?.industry && (
                <>
                  <span>·</span>
                  <span className="truncate">{f.industry}</span>
                </>
              )}
              {t.asOfDate && (
                <>
                  <span>·</span>
                  <span>Kurs {formatShortDate(t.asOfDate)}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="text-right">
              <div className="text-sm font-bold text-slate-100 tabular-nums">
                {t.currentPrice > 0 ? formatCurrency(t.currentPrice, ev.security.currencyCode, false) : '–'}
              </div>
              {t.dayChangePct != null && (
                <div
                  className={`text-[11px] font-semibold tabular-nums ${
                    t.dayChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {formatPercent(t.dayChangePct)}
                </div>
              )}
            </div>

            <div
              className={`w-12 h-12 rounded-2xl border flex flex-col items-center justify-center shrink-0 ${style.ring}`}
              title="6-Säulen Gesamt-Score (0–100)"
            >
              <span className="text-base font-black leading-none tabular-nums">
                {ev.compositeScore}
              </span>
              <span className="text-[9px] opacity-75 font-semibold mt-0.5">/ 100</span>
            </div>

            {expanded ? (
              <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
            )}
          </div>
        </div>

        {/* Compact 4-Metric Preview Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
          <div className="rounded-xl bg-slate-950/60 border border-slate-800/80 px-2.5 py-1.5">
            <div className="text-slate-500">KGV / PEG</div>
            <div className="font-semibold text-slate-200 tabular-nums mt-0.5">
              {f?.peTtm != null ? `${fmtNum(f.peTtm, 1)}x` : '–'}
              {f?.pegRatio != null && f.pegRatio > 0 ? (
                <span className="text-slate-400 font-normal"> · PEG {fmtNum(f.pegRatio, 2)}</span>
              ) : ev.ruleOf40 != null ? (
                <span className="text-slate-400 font-normal"> · R40 {ev.ruleOf40.toFixed(0)}</span>
              ) : null}
            </div>
          </div>

          <div className="rounded-xl bg-slate-950/60 border border-slate-800/80 px-2.5 py-1.5">
            <div className="text-slate-500">SMA 200 / RSI-14</div>
            <div className="font-semibold text-slate-200 tabular-nums mt-0.5">
              <span
                className={
                  t.distSma200Pct == null
                    ? 'text-slate-400'
                    : t.distSma200Pct >= 0
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }
              >
                {t.distSma200Pct != null ? formatPercent(t.distSma200Pct) : '–'}
              </span>
              <span className="text-slate-400 font-normal">
                {' '}
                · RSI {t.rsi14 != null ? t.rsi14.toFixed(0) : '–'}
              </span>
            </div>
          </div>

          <div className="rounded-xl bg-slate-950/60 border border-slate-800/80 px-2.5 py-1.5">
            <div className="text-slate-500">Momentum 12M</div>
            <div
              className={`font-semibold tabular-nums mt-0.5 ${
                t.ret12MPct == null
                  ? 'text-slate-400'
                  : t.ret12MPct >= 0
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }`}
            >
              {t.ret12MPct != null ? formatPercent(t.ret12MPct) : '–'}
              {t.drawdownFrom52wHighPct != null && (
                <span className="text-slate-500 font-normal">
                  {' '}
                  ({t.drawdownFrom52wHighPct.toFixed(0)}% v. 52W)
                </span>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-slate-950/60 border border-slate-800/80 px-2.5 py-1.5">
            <div className="text-slate-500">Analysten-Ziel</div>
            <div className="font-semibold tabular-nums mt-0.5">
              {f?.targetUpsidePct != null ? (
                <span className={f.targetUpsidePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {formatPercent(f.targetUpsidePct)}
                  {f.analystRating && (
                    <span className="text-slate-400 font-normal">
                      {' '}
                      · {f.analystRating === 'StrongBuy' ? 'Strong Buy' : f.analystRating}
                    </span>
                  )}
                </span>
              ) : (
                <span className="text-slate-500">–</span>
              )}
            </div>
          </div>
        </div>

        {/* 1-Line CIO Executive Summary */}
        <p className="text-xs text-slate-300 leading-relaxed">{ev.executiveSummary}</p>
      </button>

      {/* Expanded Institutional Equity Research Dossier */}
      {expanded && (
        <div className="px-3.5 sm:px-4 pb-4 pt-3 border-t border-slate-800/80 bg-slate-950/45 space-y-4">
          {/* 1. 6-Pillar Score Breakdown */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              6-Säulen-Bewertungsmodell
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {ev.pillars.map((p) => {
                const barColor =
                  p.score == null
                    ? 'bg-slate-700'
                    : p.score >= 75
                    ? 'bg-emerald-400'
                    : p.score >= 55
                    ? 'bg-sky-400'
                    : p.score >= 40
                    ? 'bg-amber-400'
                    : 'bg-rose-400';
                return (
                  <div
                    key={p.id}
                    className="rounded-xl bg-slate-900/80 border border-slate-800/80 p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-200">
                        {p.label}{' '}
                        <span className="text-[10px] text-slate-500 font-normal">
                          ({Math.round(p.weight * 100)}%)
                        </span>
                      </span>
                      <span className="font-bold tabular-nums text-slate-100">
                        {p.score != null ? `${p.score}` : '–'}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${barColor}`}
                        style={{ width: `${p.score ?? 0}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-slate-400 leading-snug">{p.summary}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 2. Embedded Technical Chart: Price + SMA 50 + SMA 200 */}
          {t.chartSeries.length > 5 && (
            <div className="rounded-2xl bg-slate-900/80 border border-slate-800/80 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-200">
                  Charttechnik (letzte ~180 Handelstage)
                </span>
                <div className="flex items-center gap-3 text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-0.5 bg-sky-400" /> Kurs
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-0.5 bg-amber-400" /> SMA 50
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-0.5 bg-violet-400" /> SMA 200
                  </span>
                </div>
              </div>
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={t.chartSeries}
                    margin={{ top: 6, right: 6, left: -10, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                    <XAxis
                      dataKey="date"
                      tickFormatter={formatShortDate}
                      tick={{ fill: '#64748b', fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={34}
                    />
                    <YAxis
                      domain={['auto', 'auto']}
                      tick={{ fill: '#64748b', fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      width={48}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '0.75rem',
                        fontSize: '11px',
                      }}
                      labelFormatter={(l) => formatShortDate(String(l))}
                      formatter={(val, name) => {
                        const lbl =
                          name === 'sma50' ? 'SMA 50' : name === 'sma200' ? 'SMA 200' : 'Kurs';
                        return [
                          formatCurrency(Number(val ?? 0), ev.security.currencyCode, false),
                          lbl,
                        ];
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="close"
                      stroke="#38bdf8"
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="sma50"
                      stroke="#f59e0b"
                      strokeWidth={1.4}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="sma200"
                      stroke="#a78bfa"
                      strokeWidth={1.4}
                      strokeDasharray="4 4"
                      dot={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* 3. Deep Metrics Grid: Valuation, Quality/Growth, Technicals, Wall Street & Depot-Fit */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {/* Valuation & Quality */}
            <div className="rounded-xl bg-slate-900/80 border border-slate-800/80 p-3 space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-indigo-300">
                Bewertung, Qualität &amp; Wachstum
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 tabular-nums">
                <MetricLine label="Marktkapitalisierung" value={fmtMarketCap(f?.marketCap, f?.currency || ccy)} />
                <MetricLine label="KGV (TTM)" value={f?.peTtm != null ? `${fmtNum(f.peTtm, 1)}x` : '–'} />
                <MetricLine label="PEG-Ratio (GARP)" value={fmtNum(f?.pegRatio, 2)} />
                <MetricLine label="EV / EBITDA" value={f?.evToEbitda != null ? `${fmtNum(f.evToEbitda, 1)}x` : '–'} />
                <MetricLine label="KUV (P/S) / KBV" value={`${fmtNum(f?.psRatio, 1, 'x')} / ${fmtNum(f?.pbRatio, 1, 'x')}`} />
                <MetricLine label="FCF-Rendite" value={fmtNum(f?.fcfYieldPct, 1, ' %')} />
                <MetricLine label="ROIC / ROE" value={`${fmtNum(f?.roicPct, 1, '%')} / ${fmtNum(f?.roePct, 1, '%')}`} />
                <MetricLine label="Brutto- / Op. Marge" value={`${fmtNum(f?.grossMarginPct, 1, '%')} / ${fmtNum(f?.operatingMarginPct, 1, '%')}`} />
                <MetricLine label="FCF-Marge / Rule of 40" value={`${fmtNum(f?.fcfMarginPct, 1, '%')} / ${ev.ruleOf40 != null ? ev.ruleOf40.toFixed(0) : '–'}`} />
                <MetricLine label="Umsatz / EPS YoY" value={`${f?.revenueGrowthYoYPct != null ? formatPercent(f.revenueGrowthYoYPct) : '–'} / ${f?.epsGrowthYoYPct != null ? formatPercent(f.epsGrowthYoYPct) : '–'}`} />
                <MetricLine label="Debt/Equity / Cur. Ratio" value={`${fmtNum(f?.debtToEquity, 2)} / ${fmtNum(f?.currentRatio, 2)}`} />
                <MetricLine
                  label={ev.isEtf ? 'ETF TER / Dividende' : 'Dividendenrendite'}
                  value={
                    ev.isEtf
                      ? `${fmtNum(f?.terPct, 2, ' %')} / ${fmtNum(f?.dividendYieldPct, 2, ' %')}`
                      : fmtNum(f?.dividendYieldPct, 2, ' %')
                  }
                />
              </div>
            </div>

            {/* Technicals, Analysts & Portfolio Fit */}
            <div className="rounded-xl bg-slate-900/80 border border-slate-800/80 p-3 space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
                Technik, Momentum, Analysten &amp; Depot-Fit
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 tabular-nums">
                <MetricLine
                  label="SMA 20 / SMA 50"
                  value={`${t.distSma20Pct != null ? formatPercent(t.distSma20Pct) : '–'} / ${t.distSma50Pct != null ? formatPercent(t.distSma50Pct) : '–'}`}
                />
                <MetricLine
                  label="SMA 200 / Cross"
                  value={`${t.distSma200Pct != null ? formatPercent(t.distSma200Pct) : '–'} · ${t.goldenCross == null ? '–' : t.goldenCross ? 'Golden' : 'Death'}`}
                />
                <MetricLine
                  label="RSI-14 / Bollinger %B"
                  value={`${t.rsi14 != null ? t.rsi14.toFixed(0) : '–'} / ${t.bbPercentB != null ? `${Math.round(t.bbPercentB * 100)} %` : '–'}`}
                />
                <MetricLine
                  label="MACD-Histogramm"
                  value={t.macdHistogram != null ? `${t.macdHistogram >= 0 ? '+' : ''}${t.macdHistogram.toFixed(2)} (${t.macdHistogram >= 0 ? 'Bull' : 'Bear'})` : '–'}
                />
                <MetricLine
                  label="Momentum 1M / 3M"
                  value={`${t.ret1MPct != null ? formatPercent(t.ret1MPct) : '–'} / ${t.ret3MPct != null ? formatPercent(t.ret3MPct) : '–'}`}
                />
                <MetricLine
                  label="12-1M Mom. / Rel. Stärke"
                  value={`${t.momentum12Ex1Pct != null ? formatPercent(t.momentum12Ex1Pct) : '–'} / ${t.relStrength12MPct != null ? formatPercent(t.relStrength12MPct) : '–'}`}
                />
                <MetricLine
                  label="52W-Abstand / ATH-DD"
                  value={`${t.drawdownFrom52wHighPct != null ? formatPercent(t.drawdownFrom52wHighPct) : '–'} / ${t.drawdownFromAthPct != null ? formatPercent(t.drawdownFromAthPct) : '–'}`}
                />
                <MetricLine
                  label="Vola 1J / Sharpe / Beta"
                  value={`${fmtNum(t.vol1YPct, 0, '%')} / ${fmtNum(t.sharpe1Y, 2)} / ${fmtNum(f?.beta, 2)}`}
                />
                <MetricLine
                  label="Kursziel 12M Ø"
                  value={
                    f?.targetPrice1Y != null
                      ? `${f.targetPrice1Y.toFixed(2)} ${f.currency} (${formatPercent(f.targetUpsidePct)})`
                      : '–'
                  }
                />
                <MetricLine
                  label="Nächste Earnings"
                  value={
                    f?.nextEarningsDate
                      ? `${formatShortDate(f.nextEarningsDate)}${ev.daysToEarnings != null ? ` (${ev.daysToEarnings}T)` : ''}`
                      : '–'
                  }
                />
                <MetricLine
                  label="Korrelation zum Depot"
                  value={
                    fit.portfolioCorrelation != null
                      ? `${fit.portfolioCorrelation.toFixed(2)} (${
                          fit.portfolioCorrelation < 0.4
                            ? 'Diversifikator'
                            : fit.portfolioCorrelation > 0.75
                            ? 'Hoch'
                            : 'Moderat'
                        })`
                      : '–'
                  }
                />
                <MetricLine
                  label="Zielgröße (Risk-Parity)"
                  value={`~${fit.recommendedWeightPct.toFixed(1)} % (${formatCurrency(
                    fit.recommendedAmountEur,
                    ccy,
                    privacyMode,
                    { compact: true }
                  )})`}
                />
              </div>
            </div>
          </div>

          {/* 4. Bull Case vs. Bear Case */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl bg-emerald-500/8 border border-emerald-500/25 p-3 space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-emerald-300">
                <TrendingUp className="w-3.5 h-3.5" />
                Bull Case (Was dafür spricht)
              </div>
              <ul className="space-y-1 text-slate-200 list-disc list-inside leading-relaxed">
                {ev.bullPoints.map((pt, idx) => (
                  <li key={idx}>{pt}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl bg-rose-500/8 border border-rose-500/25 p-3 space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-rose-300">
                <TrendingDown className="w-3.5 h-3.5" />
                Bear Case &amp; Red Flags
              </div>
              <ul className="space-y-1 text-slate-200 list-disc list-inside leading-relaxed">
                {ev.bearPoints.map((pt, idx) => (
                  <li key={idx}>{pt}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* 5. Concrete Entry & Sizing Strategy */}
          <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/30 p-3 text-xs space-y-1">
            <div className="flex items-center gap-1.5 font-bold text-indigo-300">
              <ShieldAlert className="w-3.5 h-3.5" />
              Konkrete Einstiegs- &amp; Positionsstrategie
            </div>
            <p className="text-slate-200 leading-relaxed">{ev.entryStrategy}</p>
          </div>
        </div>
      )}
    </article>
  );
}

function MetricLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col py-0.5 border-b border-slate-800/50">
      <span className="text-[10px] text-slate-500">{label}</span>
      <span className="text-xs font-semibold text-slate-200 truncate">{value}</span>
    </div>
  );
}
