import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
  Briefcase,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Loader2,
  Receipt,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type { PortfolioSnapshot } from '../domain/types';
import type { SecurityFundamentals } from '../domain/fundamentalsMapper';
import { fetchWatchlistFundamentalsBatch } from '../domain/fundamentalsClient';
import type { LiveEtfData } from '../domain/etfDataMapper';
import {
  evaluateWatchlist,
  getFundamentalsKey,
  type RecommendationTier,
  type WatchlistEvaluation,
} from '../domain/watchlistAdvisor';
import {
  evaluatePortfolioHoldings,
  type HoldingAction,
  type HoldingResearchEvaluation,
} from '../domain/portfolioAdvisor';
import {
  isMetricApplicable,
  type StockArchetypeProfile,
} from '../domain/stockArchetype';
import {
  scoreBankCet1,
  scoreBankEfficiencyRatio,
  scoreBankLoanLossProvision,
  scoreBankNim,
  scoreBankNpl,
  scoreBankRotce,
  scoreBeta,
  scoreBollingerPctB,
  scoreComposite,
  scoreCorrelation,
  scoreCurrentRatio,
  scoreDaysToEarnings,
  scoreDebtToEquity,
  scoreDividendYield,
  scoreDrawdown,
  scoreEpsGrowth,
  scoreEvEbitda,
  scoreEvToSales,
  scoreFcfMargin,
  scoreFcfYield,
  scoreGrossMargin,
  scoreMacdHist,
  scoreMomentum,
  scoreOperatingMargin,
  scorePb,
  scorePe,
  scorePeg,
  scorePiotroski,
  scorePs,
  scoreRelStrength,
  scoreRevenueGrowth,
  scoreReverseDcf,
  scoreRndToRevenue,
  scoreRoe,
  scoreRoic,
  scoreRsi14,
  scoreRuleOf40,
  scoreSharpe1Y,
  scoreSmaDist,
  scoreTargetUpside,
  scoreTer,
  scoreToGradientColor,
  scoreVolatility1Y,
} from '../domain/metricColor';
import { formatCurrency, formatPercent, formatShortDate } from '../components/Formatters';
import { InfoTip, type InfoTipContent } from '../components/InfoTip';
import {
  ChartRangeSlider,
  ChartZoomToolbar,
  ZoomableChartBox,
  useChartZoom,
} from '../components/ChartZoomControls';
import { KpiCard } from '../components/KpiCard';
import { loadPref, savePref } from '../storage/db';

const FUNDAMENTALS_CACHE_KEY = 'watchlist_fundamentals_v1';
const LIVE_ETF_CACHE_KEY = 'live_etf_cache_v1';
const TAX_FSA_PREF_KEY = 'tax_fsa_by_bank_v1';

export type ResearchMode = 'portfolio' | 'watchlist';
type WatchlistFilterMode = 'all' | 'buy' | 'hold' | 'caution';
type WatchlistSortMode = 'score' | 'upside' | 'pe' | 'momentum' | 'rsi';
type PortfolioFilterMode =
  | 'all'
  | 'sell'
  | 'trim'
  | 'taxLock'
  | 'lossPot'
  | 'add'
  | 'stocks'
  | 'etfs';
type PortfolioSortMode =
  | 'weight'
  | 'scoreAsc'
  | 'scoreDesc'
  | 'upside'
  | 'taxHurdle'
  | 'pe'
  | 'rsi';

interface WatchlistDashboardProps {
  snapshot: PortfolioSnapshot;
  privacyMode: boolean;
  initialMode?: ResearchMode;
  initialFocusUuid?: string | null;
  onFocusHandled?: () => void;
}

const HOLDING_ACTION_STYLES: Record<
  HoldingAction,
  { badge: string; ring: string }
> = {
  SELL_CANDIDATE: {
    badge: 'bg-rose-500/20 text-rose-300 border-rose-500/45',
    ring: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
  },
  TRIM_REBALANCE: {
    badge: 'bg-orange-500/20 text-orange-300 border-orange-500/45',
    ring: 'bg-orange-500/15 text-orange-300 border-orange-500/40',
  },
  TAX_LOCKED_HOLD: {
    badge: 'bg-amber-500/20 text-amber-300 border-amber-500/45',
    ring: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  },
  ADD_CANDIDATE: {
    badge: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/45',
    ring: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  },
  CORE_HOLD: {
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
    ring: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  },
};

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

const PILLAR_INFO: Record<string, InfoTipContent> = {
  valuation: {
    title: 'Säule: Bewertung (25 %)',
    body: 'Misst, wie teuer oder günstig ein Unternehmen im Verhältnis zu Gewinnen, Cashflows und Wachstum ist. Bewertet KGV (wachstumsadjustiert), PEG-Ratio, Free-Cashflow-Rendite, EV/EBITDA und KUV/Wachstum (bei ETFs: TER & Index-KGV).',
    tip: 'Score ≥ 75 bedeutet attraktive Sicherheitsmarge (Margin of Safety); unter 45 ist viel Zukunft bereits eingepreist.',
  },
  quality: {
    title: 'Säule: Qualität & Moat (20 %)',
    body: 'Prüft die strukturelle Wettbewerbsstärke (Burggraben) nach Warren Buffett / Terry Smith: Kapitalrendite (ROIC/ROE), Brutto- & FCF-Marge, Rule of 40 sowie Bilanzgesundheit (Verschuldung & Liquidität).',
    tip: 'Unternehmen mit ROIC > 15 %, hoher FCF-Marge und niedriger Verschuldung überstehen Krisen deutlich besser.',
  },
  technical: {
    title: 'Säule: Technik & Einstiegs-Timing (20 %)',
    body: 'Kombiniert langfristigen Trend (SMA 50 & SMA 200), Golden/Death Cross, Wilder RSI-14, MACD, Bollinger-Bänder (%B) und akademisches 12-1M-Momentum plus Relative Stärke gegenüber deinem Depot.',
    tip: 'Ideal sind Rücksetzer (Pullbacks) an SMA 50/200 in einem intakten Langfrist-Aufwärtstrend bei RSI 32–52.',
  },
  growth: {
    title: 'Säule: Wachstum (15 %)',
    body: 'Bewertet Umsatz- und Gewinnwachstum (EPS YoY) sowie Operating Leverage (ob der Gewinn pro Aktie schneller wächst als der Umsatz — Zeichen steigender Skalierung und Margen).',
  },
  analyst: {
    title: 'Säule: Wall-Street-Konsens & Event-Risk (10 %)',
    body: 'Aggregiert das aktuelle Konsens-Rating der Wall-Street-Analysten (Strong Buy bis Strong Sell) sowie das implizite 12-Monats-Kurspotenzial und berücksichtigt anstehende Quartalszahlen (≤ 10 Tage).',
    tip: 'Analystenziele sind kein Garant, liefern aber eine hilfreiche Markterwartungs-Referenz.',
  },
  riskFit: {
    title: 'Säule: Risiko & Depot-Fit (10 %)',
    body: 'Prüft, wie gut der Titel konkret zu DEINEM Depot passt: 1J-Volatilität, Sharpe Ratio, Beta, echte Wochenrendite-Korrelation zu deinem Portfolio und ob du die Aktie bereits direkt oder über ETFs hältst.',
    tip: 'Niedrige Korrelation (< 0,40) verbessert das Risiko-Rendite-Profil des Gesamtdepots; hohes bestehendes Exposure reduziert die Zielgröße.',
  },
};

export function WatchlistDashboard({
  snapshot,
  privacyMode,
  initialMode = 'portfolio',
  initialFocusUuid = null,
  onFocusHandled,
}: WatchlistDashboardProps) {
  const watchlists = snapshot.client.watchlists;
  const [researchMode, setResearchMode] = useState<ResearchMode>(initialMode);
  const [selectedWlIdx, setSelectedWlIdx] = useState(0);
  const [fundamentalsMap, setFundamentalsMap] = useState<Record<string, SecurityFundamentals>>({});
  const [liveEtfCache, setLiveEtfCache] = useState<Record<string, LiveEtfData>>({});
  const [userFsaByBank, setUserFsaByBank] = useState<Record<string, number>>({});
  const [cacheLoaded, setCacheLoaded] = useState(false);

  const [loadingFund, setLoadingFund] = useState(false);
  const [fundProgress, setFundProgress] = useState<{ done: number; total: number } | null>(null);
  const [fundStatus, setFundStatus] = useState<string | null>(null);

  const [wlFilterMode, setWlFilterMode] = useState<WatchlistFilterMode>('all');
  const [wlSortMode, setWlSortMode] = useState<WatchlistSortMode>('score');
  const [pfFilterMode, setPfFilterMode] = useState<PortfolioFilterMode>('all');
  const [pfSortMode, setPfSortMode] = useState<PortfolioSortMode>('weight');
  const [searchQuery, setSearchQuery] = useState('');

  const [expandedUuid, setExpandedUuid] = useState<string | null>(initialFocusUuid);
  const [mobileSheetOpen, setMobileSheetOpen] = useState<boolean>(Boolean(initialFocusUuid));
  const [cioExpanded, setCioExpanded] = useState(false);
  const autoFetchedModesRef = useRef<Set<ResearchMode>>(new Set());

  // Sync deep-link focus when navigating from Holdings -> Research
  useEffect(() => {
    if (initialFocusUuid) {
      setResearchMode('portfolio');
      setPfFilterMode('all');
      setSearchQuery('');
      setExpandedUuid(initialFocusUuid);
      setMobileSheetOpen(true);
      onFocusHandled?.();
    }
  }, [initialFocusUuid, onFocusHandled]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      loadPref<Record<string, SecurityFundamentals>>(FUNDAMENTALS_CACHE_KEY, {}),
      loadPref<Record<string, LiveEtfData>>(LIVE_ETF_CACHE_KEY, {}),
      loadPref<Record<string, number>>(TAX_FSA_PREF_KEY, {}),
    ]).then(([fCache, etfCache, fsaByBank]) => {
      if (cancelled) return;
      setFundamentalsMap(fCache);
      setLiveEtfCache(etfCache);
      setUserFsaByBank(fsaByBank && typeof fsaByBank === 'object' ? fsaByBank : {});
      setCacheLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [snapshot]);

  const activeWatchlist = watchlists[selectedWlIdx] ?? watchlists[0] ?? null;

  const watchlistSecurities = useMemo(() => {
    if (!activeWatchlist) return [];
    const byUuid = new Map(snapshot.client.securities.map((s) => [s.uuid, s]));
    return activeWatchlist.securityUuids
      .map((u) => byUuid.get(u))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
  }, [activeWatchlist, snapshot.client.securities]);

  const portfolioSecurities = useMemo(
    () => snapshot.holdings.map((h) => h.security),
    [snapshot.holdings]
  );

  const activeSecurities =
    researchMode === 'portfolio' ? portfolioSecurities : watchlistSecurities;

  const handleRefreshFundamentals = useCallback(async () => {
    if (activeSecurities.length === 0 || loadingFund) return;
    setLoadingFund(true);
    setFundStatus(null);
    setFundProgress({ done: 0, total: activeSecurities.length });

    try {
      const { results, okCount, failCount } = await fetchWatchlistFundamentalsBatch(
        activeSecurities,
        setFundProgress
      );

      const nextMap: Record<string, SecurityFundamentals> = {
        ...fundamentalsMap,
        ...results,
      };
      setFundamentalsMap(nextMap);
      await savePref(FUNDAMENTALS_CACHE_KEY, nextMap);

      if (okCount > 0) {
        setFundStatus(
          `${okCount} Titel mit aktuellen Fundamentaldaten & Analystenzielen aktualisiert${
            failCount > 0 ? ` (${failCount} ohne Fundamentaldaten)` : ''
          }.`
        );
      } else {
        setFundStatus(
          'Fundamentaldaten aktuell nicht erreichbar (offline oder blockiert) — Technische Analyse, Steuer-Check & Depot-Fit bleiben voll aktiv.'
        );
      }
    } finally {
      setLoadingFund(false);
      setFundProgress(null);
    }
  }, [activeSecurities, fundamentalsMap, loadingFund]);

  // Auto-load fundamentals once per mode on first visit if almost none of the active securities are cached yet
  useEffect(() => {
    if (
      !cacheLoaded ||
      loadingFund ||
      autoFetchedModesRef.current.has(researchMode) ||
      activeSecurities.length === 0
    ) {
      return;
    }
    const cachedCount = activeSecurities.filter(
      (s) => Boolean(fundamentalsMap[getFundamentalsKey(s)])
    ).length;
    autoFetchedModesRef.current.add(researchMode);
    if (cachedCount === 0) {
      void handleRefreshFundamentals();
    }
  }, [cacheLoaded, loadingFund, researchMode, activeSecurities, fundamentalsMap, handleRefreshFundamentals]);

  // Watchlist evaluations
  const watchlistEvaluations = useMemo(() => {
    if (!activeWatchlist) return [];
    return evaluateWatchlist(
      snapshot,
      activeWatchlist.securityUuids,
      fundamentalsMap,
      liveEtfCache
    );
  }, [snapshot, activeWatchlist, fundamentalsMap, liveEtfCache]);

  // Portfolio Holdings evaluations + CIO Summary (incorporating per-bank tax silos & saved FSA)
  const portfolioResearch = useMemo(
    () => evaluatePortfolioHoldings(snapshot, fundamentalsMap, liveEtfCache, userFsaByBank),
    [snapshot, fundamentalsMap, liveEtfCache, userFsaByBank]
  );

  const filteredWatchlist = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = watchlistEvaluations.filter((ev) => {
      if (q) {
        const hit =
          ev.security.name.toLowerCase().includes(q) ||
          (ev.security.isin?.toLowerCase().includes(q) ?? false) ||
          (ev.security.tickerSymbol?.toLowerCase().includes(q) ?? false) ||
          (ev.fundamentals?.symbol.toLowerCase().includes(q) ?? false);
        if (!hit) return false;
      }
      if (wlFilterMode === 'buy') {
        return ev.recommendation === 'STRONG_BUY' || ev.recommendation === 'BUY';
      }
      if (wlFilterMode === 'hold') return ev.recommendation === 'HOLD';
      if (wlFilterMode === 'caution') {
        return ev.recommendation === 'CAUTION' || ev.recommendation === 'AVOID';
      }
      return true;
    });

    list = [...list].sort((a, b) => {
      switch (wlSortMode) {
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
  }, [watchlistEvaluations, wlFilterMode, wlSortMode, searchQuery]);

  const filteredPortfolio = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = portfolioResearch.evaluations.filter((ev) => {
      if (q) {
        const hit =
          ev.security.name.toLowerCase().includes(q) ||
          (ev.security.isin?.toLowerCase().includes(q) ?? false) ||
          (ev.security.tickerSymbol?.toLowerCase().includes(q) ?? false) ||
          (ev.fundamentals?.symbol.toLowerCase().includes(q) ?? false);
        if (!hit) return false;
      }
      if (pfFilterMode === 'sell') return ev.holdingAction === 'SELL_CANDIDATE';
      if (pfFilterMode === 'trim') return ev.holdingAction === 'TRIM_REBALANCE';
      if (pfFilterMode === 'taxLock') return ev.holdingAction === 'TAX_LOCKED_HOLD';
      if (pfFilterMode === 'lossPot') {
        return portfolioResearch.summary.taxOptimization.lossCandidateUuids.includes(
          ev.security.uuid
        );
      }
      if (pfFilterMode === 'add') return ev.holdingAction === 'ADD_CANDIDATE';
      if (pfFilterMode === 'stocks') return !ev.isEtf && !ev.isCrypto;
      if (pfFilterMode === 'etfs') return ev.isEtf;
      return true;
    });

    list = [...list].sort((a, b) => {
      switch (pfSortMode) {
        case 'weight':
          return b.holding.marketValue - a.holding.marketValue;
        case 'scoreAsc':
          return a.compositeScore - b.compositeScore;
        case 'scoreDesc':
          return b.compositeScore - a.compositeScore;
        case 'upside':
          return (b.fundamentals?.targetUpsidePct ?? -999) - (a.fundamentals?.targetUpsidePct ?? -999);
        case 'taxHurdle':
          return b.taxImpact.reinvestmentHurdlePct - a.taxImpact.reinvestmentHurdlePct;
        case 'pe': {
          const pa = a.fundamentals?.peTtm && a.fundamentals.peTtm > 0 ? a.fundamentals.peTtm : 9999;
          const pb = b.fundamentals?.peTtm && b.fundamentals.peTtm > 0 ? b.fundamentals.peTtm : 9999;
          return pa - pb;
        }
        case 'rsi':
          return (a.technicals.rsi14 ?? 999) - (b.technicals.rsi14 ?? 999);
      }
    });
    return list;
  }, [portfolioResearch.evaluations, pfFilterMode, pfSortMode, searchQuery]);

  const ccy = snapshot.baseCurrency;
  const pfSummary = portfolioResearch.summary;

  // Watchlist summary stats
  const buyCount = watchlistEvaluations.filter(
    (e) => e.recommendation === 'STRONG_BUY' || e.recommendation === 'BUY'
  ).length;
  const topPick = watchlistEvaluations[0] ?? null;
  const wlUpsides = watchlistEvaluations
    .map((e) => e.fundamentals?.targetUpsidePct)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const avgWlUpside =
    wlUpsides.length > 0 ? wlUpsides.reduce((s, v) => s + v, 0) / wlUpsides.length : null;
  const wlEarningsSoon = watchlistEvaluations.filter(
    (e) => e.daysToEarnings != null && e.daysToEarnings >= 0 && e.daysToEarnings <= 14
  );
  const wlFundCoveredCount = watchlistEvaluations.filter((e) => e.hasFundamentals).length;

  // Active list & selected security for Desktop Master-Detail + ArrowUp/ArrowDown keyboard nav
  const activeFilteredList: WatchlistEvaluation[] =
    researchMode === 'portfolio' ? filteredPortfolio : filteredWatchlist;

  const activeSelectedUuid = useMemo(() => {
    if (expandedUuid && activeFilteredList.some((e) => e.security.uuid === expandedUuid)) {
      return expandedUuid;
    }
    return activeFilteredList[0]?.security.uuid ?? null;
  }, [expandedUuid, activeFilteredList]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (activeFilteredList.length === 0) return;
      // Only handle keyboard list stepping on desktop viewports (>= 1024px)
      if (window.innerWidth < 1024) return;
      const idx = activeFilteredList.findIndex((x) => x.security.uuid === activeSelectedUuid);
      const nextIdx =
        e.key === 'ArrowDown'
          ? Math.min(activeFilteredList.length - 1, idx + 1)
          : Math.max(0, idx - 1);
      if (nextIdx !== idx && activeFilteredList[nextIdx]) {
        e.preventDefault();
        setExpandedUuid(activeFilteredList[nextIdx].security.uuid);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeFilteredList, activeSelectedUuid]);

  const handleSelectSecurity = useCallback((uuid: string) => {
    setExpandedUuid(uuid);
    // Only open the mobile slide-up sheet on viewports below lg (1024px).
    // Mounting the hidden mobile sheet on desktop would lock document.body.style.overflow = 'hidden'.
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setMobileSheetOpen(true);
    }
  }, []);

  // Automatically close mobile sheet if viewport is resized to desktop (lg+)
  useEffect(() => {
    if (!mobileSheetOpen || typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMobileSheetOpen(false);
    };
    if (mq.matches) {
      setMobileSheetOpen(false);
      return;
    }
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [mobileSheetOpen]);

  const desktopSelectedEv = useMemo(() => {
    if (!activeSelectedUuid) return null;
    return activeFilteredList.find((e) => e.security.uuid === activeSelectedUuid) ?? null;
  }, [activeFilteredList, activeSelectedUuid]);

  const desktopSelectedHolding = useMemo(() => {
    if (!activeSelectedUuid) return undefined;
    return portfolioResearch.evaluations.find((e) => e.security.uuid === activeSelectedUuid);
  }, [portfolioResearch.evaluations, activeSelectedUuid]);

  return (
    <div className="space-y-4">
      {/* Top Mode Switcher & Fundamentals Refresh Bar */}
      <section className="rounded-2xl bg-slate-900/90 border border-slate-800/90 p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl bg-slate-950 border border-slate-800 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setResearchMode('portfolio');
                    setFundStatus(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    researchMode === 'portfolio'
                      ? 'bg-indigo-500 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Briefcase className="w-3.5 h-3.5" />
                  Mein Depot ({snapshot.holdings.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResearchMode('watchlist');
                    setFundStatus(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    researchMode === 'watchlist'
                      ? 'bg-indigo-500 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Binoculars className="w-3.5 h-3.5" />
                  Watchlist ({activeWatchlist?.securityUuids.length ?? 0})
                </button>
              </div>
              <InfoTip
                title="6-Säulen Investment-Research (Depot & Watchlist)"
                body="Bewertet sowohl deine bestehenden Depot-Positionen (ETFs & Einzelaktien) als auch deine Watchlist im selben 6-Säulen-Modell (0–100 Punkte): Bewertung (25 %), Qualität & Moat (20 %), Technik & Timing (20 %), Wachstum (15 %), Wall-Street-Konsens & Earnings (10 %) sowie Risiko & Depot-Fit (10 %). Für Bestandspositionen integriert das Modell zusätzlich die deutsche Abgeltungssteuer, 30 % ETF-Teilfreistellung, Krypto-1J-Frist (§ 23 EStG) und Reinvestitions-Hürde, um echte Verkaufs- und Trim-Kandidaten von Steuer-Lock-In-Positionen zu trennen. Keine Anlageberatung."
              />
            </div>
            <p className="text-[11px] text-slate-400">
              {researchMode === 'portfolio' ? (
                <>
                  {pfSummary.fundamentalsCoveredCount}/{pfSummary.totalHoldingsCount} Positionen mit
                  Fundamentaldaten &amp; Analystenkonsens · inkl. DE-Steuer- &amp; Verkaufs-Check.
                </>
              ) : (
                <>
                  {wlFundCoveredCount}/{watchlistEvaluations.length} Watchlist-Titel mit
                  Fundamentaldaten &amp; Analystenkonsens · Live-Neuberechnung bei jedem Kurs-Update.
                </>
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleRefreshFundamentals()}
            disabled={loadingFund || activeSecurities.length === 0}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/35 text-indigo-200 text-xs font-semibold transition-colors disabled:opacity-60 shrink-0"
          >
            {loadingFund ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            {loadingFund && fundProgress
              ? `Lade (${fundProgress.done}/${fundProgress.total})…`
              : researchMode === 'portfolio'
              ? 'Depot-Fundamentaldaten aktualisieren'
              : 'Watchlist-Fundamentaldaten aktualisieren'}
          </button>
        </div>

        {researchMode === 'watchlist' && watchlists.length > 1 && (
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

      {/* ===================================================================== */}
      {/* PORTFOLIO RESEARCH MODE (ALL EXISTING HOLDINGS + TAX-AWARE CIO REVIEW) */}
      {/* ===================================================================== */}
      {researchMode === 'portfolio' ? (
        <>
          {/* 1. Portfolio CIO Executive KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <KpiCard
              label="Depot-Score (gew.)"
              value={`${pfSummary.weightedPortfolioScore}/100`}
              subValue={`${pfSummary.fundamentalsCoveredCount}/${pfSummary.totalHoldingsCount} Positionen fundamental abgedeckt`}
              tone={
                pfSummary.weightedPortfolioScore >= 65
                  ? 'positive'
                  : pfSummary.weightedPortfolioScore < 50
                  ? 'negative'
                  : 'neutral'
              }
              icon={<Award className="w-4 h-4 text-indigo-400" />}
              info={{
                title: 'Kapitalgewichteter Depot-Score',
                body: 'Marktwert-gewichteter Durchschnitt der 6-Säulen-Scores über alle offenen Positionen deines Depots — große Kernpositionen zählen entsprechend stärker als kleine Nebenwerte.',
              }}
            />
            <KpiCard
              label="Ø Analysten-Upside"
              value={
                pfSummary.weightedAnalystUpsidePct != null
                  ? formatPercent(pfSummary.weightedAnalystUpsidePct)
                  : '–'
              }
              subValue={
                pfSummary.impliedUpsideEur != null
                  ? `Implizit ${formatCurrency(pfSummary.impliedUpsideEur, ccy, privacyMode, {
                      signed: true,
                      compact: true,
                    })} (12M)`
                  : 'Fundamentaldaten laden'
              }
              tone={
                pfSummary.weightedAnalystUpsidePct != null
                  ? pfSummary.weightedAnalystUpsidePct >= 8
                    ? 'positive'
                    : pfSummary.weightedAnalystUpsidePct < 0
                    ? 'negative'
                    : 'neutral'
                  : 'neutral'
              }
              icon={<TrendingUp className="w-4 h-4 text-sky-400" />}
              info={{
                title: 'Kapitalgewichtetes Wall-Street-Kurspotenzial (12M)',
                body: 'Gewichtet das 12-Monats-Kurspotenzial der Analysten nach dem Marktwert deiner abgedeckten Einzelaktien und errechnet daraus das implizite Euro-Potenzial deines Aktienbuchs.',
                formula: '∑ (Marktwert_i × Upside_i) ÷ ∑ Marktwert_i',
              }}
            />
            <KpiCard
              label="Earnings-Radar (≤14T)"
              value={`${pfSummary.earningsSoon.length} Titel`}
              subValue={
                pfSummary.earningsSoon.length > 0
                  ? `${pfSummary.earningsSoonWeightPct.toFixed(1)} % Depot (${formatCurrency(
                      pfSummary.earningsSoonValueEur,
                      ccy,
                      privacyMode,
                      { compact: true }
                    )})`
                  : 'Keine akuten Quartalszahlen'
              }
              tone={pfSummary.earningsSoon.length > 0 ? 'accent' : 'neutral'}
              icon={<CalendarClock className="w-4 h-4 text-amber-400" />}
              info={{
                title: 'Depot-Earnings-Radar (14 Tage)',
                body: 'Zeigt nicht nur die Anzahl der Depot-Aktien mit anstehenden Quartalszahlen, sondern vor allem wie viel Prozent und Euro deines Gesamtvermögens akut Event-Risiko tragen.',
              }}
            />
            <KpiCard
              label="Verkauf / Trim / Steuer"
              value={`${pfSummary.sellCandidates.length} Verk. · ${pfSummary.trimCandidates.length} Trim`}
              subValue={
                pfSummary.taxOptimization.totalPotentialTaxShieldEur >= 40
                  ? `Verlusttopf-Steuervorteil: +${formatCurrency(
                      pfSummary.taxOptimization.totalPotentialTaxShieldEur,
                      ccy,
                      privacyMode,
                      { compact: true, decimals: 0 }
                    )}${
                      pfSummary.taxLockedHolds.length > 0
                        ? ` · Lock: ${pfSummary.taxLockedHolds.length}`
                        : ''
                    }`
                  : pfSummary.taxLockedHolds.length > 0
                  ? `Steuer-Lock-In: ${pfSummary.taxLockedHolds.length} Positionen`
                  : 'Kein akuter Verkaufsdruck'
              }
              tone={pfSummary.sellCandidates.length > 0 ? 'negative' : pfSummary.trimCandidates.length > 0 ? 'accent' : 'positive'}
              icon={<Scale className="w-4 h-4 text-rose-400" />}
              info={{
                title: 'Steueradjustierter Handlungsbedarf & Verlusttöpfe',
                body: 'Kombiniert Verkaufskandidaten, Klumpen-Trimming und deine aktuellen deutschen Verlusttöpfe (YTD realisiert + offene Tax-Loss-Harvesting-Positionen getrennt nach Aktien-Topf und Sonstigem Topf).',
              }}
            />
          </div>

          {/* 2. Collapsible Institutional CIO Portfolio Diagnostics & Tax-Loss Brief */}
          <section className="rounded-2xl bg-slate-900/90 border border-slate-800/90 overflow-hidden">
            <button
              type="button"
              onClick={() => setCioExpanded((v) => !v)}
              className="w-full px-3.5 sm:px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-slate-800/40 transition-colors"
              aria-expanded={cioExpanded}
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                    CIO Diagnose &amp; Steuer-Optimierung
                  </h3>
                  {pfSummary.taxOptimization.totalPotentialTaxShieldEur >= 40 && (
                    <span className="text-[10px] font-semibold text-emerald-300 bg-emerald-500/12 border border-emerald-500/30 px-2 py-0.5 rounded-full tabular-nums">
                      Steuervorteil ~{formatCurrency(pfSummary.taxOptimization.totalPotentialTaxShieldEur, ccy, privacyMode, { decimals: 0 })}
                    </span>
                  )}
                </div>
                {!cioExpanded && (
                  <p className="text-[11px] text-slate-400 truncate tabular-nums">
                    Aktien-KGV {pfSummary.weightedStockPe != null ? `${fmtNum(pfSummary.weightedStockPe, 1)}x` : '–'} · ROIC{' '}
                    {pfSummary.weightedStockRoicPct != null ? fmtNum(pfSummary.weightedStockRoicPct, 1, ' %') : '–'} · Unter SMA 200:{' '}
                    {pfSummary.downtrendCount}/{pfSummary.totalHoldingsCount}
                    {pfSummary.cioInsights.length > 0 ? ` · ${pfSummary.cioInsights.length} Hinweise` : ''}
                  </p>
                )}
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-300 shrink-0">
                <span className="hidden sm:inline">{cioExpanded ? 'Einklappen' : 'Details'}</span>
                {cioExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </span>
            </button>

            {cioExpanded && (
              <div className="px-3.5 sm:px-4 pb-4 pt-1 border-t border-slate-800/80 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <span>Aktienbuch-Qualität &amp; Verlusttöpfe</span>
                    <InfoTip
                      title="Was institutionelle Portfoliomanager täglich prüfen"
                      body="Aggregiert dein gesamtes Aktienbuch wie einen eigenen Fonds: Harmonisches Portfolio-KGV (vermeidet Verzerrung durch teure Ausreißer), kapitalgewichtete Kapitalrendite (ROIC), Umsatzdynamik, Trend-Breite (wie viele Titel unter SMA 200 liegen) sowie konkrete steueradjustierte Handlungssignale."
                    />
                  </div>
                  {pfSummary.addCandidates.length > 0 && (
                    <span className="text-[11px] font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-0.5 rounded-full">
                      {pfSummary.addCandidates.length} Nachkauf-Kandidaten im Depot
                    </span>
                  )}
                </div>

            {/* Aggregate Stock Book Valuation / Quality / Breadth Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs tabular-nums">
              <div className="rounded-xl bg-slate-950/65 border border-slate-800/80 px-3 py-2">
                <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                  <span>Aktien-KGV (harm.)</span>
                  <InfoTip
                    title="Harmonisches Portfolio-KGV"
                    body="Institutionell korrekter KGV-Durchschnitt deiner Einzelaktien (über Gewinnrendite E/P gewichtet), damit eine einzelne Aktie mit KGV 100 den Schnitt nicht künstlich verzerrt."
                    formula="∑ Gewicht_i ÷ ∑ (Gewicht_i ÷ KGV_i)"
                  />
                </div>
                <div className="text-sm font-bold mt-0.5">
                  <ColoredVal
                    text={pfSummary.weightedStockPe != null ? `${fmtNum(pfSummary.weightedStockPe, 1)}x` : '–'}
                    score={scorePe(pfSummary.weightedStockPe, false)}
                  />
                </div>
              </div>

              <div className="rounded-xl bg-slate-950/65 border border-slate-800/80 px-3 py-2">
                <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                  <span>Ø ROIC (gew.)</span>
                  <InfoTip
                    title="Kapitalgewichteter ROIC"
                    body="Durchschnittliche Kapitalrendite deiner abgedeckten Einzelaktien — zeigt die strukturelle Burggraben-Qualität deines Aktienbuchs (> 15 % = Qualitätsdepot)."
                  />
                </div>
                <div className="text-sm font-bold mt-0.5">
                  <ColoredVal
                    text={pfSummary.weightedStockRoicPct != null ? fmtNum(pfSummary.weightedStockRoicPct, 1, ' %') : '–'}
                    score={scoreRoic(pfSummary.weightedStockRoicPct)}
                  />
                </div>
              </div>

              <div className="rounded-xl bg-slate-950/65 border border-slate-800/80 px-3 py-2">
                <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                  <span>Ø Umsatz YoY</span>
                  <InfoTip
                    title="Gewichtetes Umsatzwachstum"
                    body="Kapitalgewichtetes jährliches Umsatzwachstum deiner abgedeckten Einzelaktien — zeigt die organische Wachstumsdynamik deines Depots."
                  />
                </div>
                <div className="text-sm font-bold mt-0.5">
                  <ColoredVal
                    text={
                      pfSummary.weightedStockRevGrowthPct != null
                        ? formatPercent(pfSummary.weightedStockRevGrowthPct)
                        : '–'
                    }
                    score={scoreRevenueGrowth(pfSummary.weightedStockRevGrowthPct)}
                  />
                </div>
              </div>

              <div className="rounded-xl bg-slate-950/65 border border-slate-800/80 px-3 py-2">
                <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                  <span>Unter SMA 200</span>
                  <InfoTip
                    title="Marktbreite (Abwärtstrends)"
                    body="Anzahl deiner offenen Depot-Positionen, die aktuell unterhalb ihrer 50- und 200-Tage-Linie notieren."
                  />
                </div>
                <div
                  className={`text-sm font-bold mt-0.5 ${
                    pfSummary.downtrendCount === 0
                      ? 'text-emerald-400'
                      : pfSummary.downtrendCount >= 8
                      ? 'text-rose-400'
                      : 'text-amber-300'
                  }`}
                >
                  {pfSummary.downtrendCount} / {pfSummary.totalHoldingsCount}
                </div>
              </div>

              <div className="rounded-xl bg-slate-950/65 border border-slate-800/80 px-3 py-2 col-span-2 sm:col-span-1">
                <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                  <span>Überhitzt (RSI≥72)</span>
                  <InfoTip
                    title="Kurzfristig überhitzte Positionen"
                    body="Positionen mit RSI-14 ≥ 72 — statistisch oft reif für eine kurze Verschnaufpause oder Teilgewinnmitnahme bei übergewichteten Einzelaktien."
                  />
                </div>
                <div
                  className={`text-sm font-bold mt-0.5 ${
                    pfSummary.overheatedCount === 0 ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {pfSummary.overheatedCount} Titel
                </div>
              </div>
            </div>

            {/* Dedicated German Tax-Loss Optimization & Pair-Trade Strip */}
            {pfSummary.taxOptimization.totalPotentialTaxShieldEur >= 40 && (
              <div className="rounded-xl bg-emerald-950/25 border border-emerald-500/30 p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 font-bold text-emerald-300 text-[11px] uppercase tracking-wider">
                    <Receipt className="w-3.5 h-3.5" />
                    <span>Steueroptimierung &amp; Verlusttöpfe (DE § 20 Abs. 6 EStG)</span>
                    <InfoTip
                      title="Verlusttöpfe & steuerneutrales Rebalancing"
                      body="Berücksichtigt exakt deine bestehenden YTD-Verlusttöpfe sowie alle offenen Tax-Loss-Harvesting-Positionen (> 50 € Buchverlust). Wichtig im deutschen Steuerrecht: Der Aktien-Verlusttopf darf NUR gegen Einzelaktien-Gewinne verrechnet werden; der Sonstige Topf (ETFs) gegen ETFs, Dividenden, Zinsen UND Aktiengewinne."
                    />
                  </div>
                  {pfSummary.taxOptimization.lossCandidateUuids.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setPfFilterMode((prev) => (prev === 'lossPot' ? 'all' : 'lossPot'))
                      }
                      className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border border-emerald-500/35 transition-colors"
                    >
                      {pfFilterMode === 'lossPot'
                        ? 'Alle Positionen zeigen'
                        : `${pfSummary.taxOptimization.lossCandidateUuids.length} Verlust-Titel filtern`}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 tabular-nums">
                  <div className="rounded-lg bg-slate-950/60 border border-slate-800/80 px-2.5 py-1.5">
                    <div className="text-[10px] text-slate-400">Aktien-Verlusttopf (verfügbar)</div>
                    <div className="font-bold text-emerald-300 mt-0.5">
                      {formatCurrency(
                        pfSummary.taxOptimization.existingStockLossPotEur +
                          pfSummary.taxOptimization.harvestableStockLossEur,
                        ccy,
                        privacyMode,
                        { decimals: 0 }
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate">
                      {pfSummary.taxOptimization.topStockLossNames.length > 0
                        ? `Offen: ${pfSummary.taxOptimization.topStockLossNames.slice(0, 2).join(', ')}`
                        : pfSummary.taxOptimization.existingStockLossPotEur > 0
                        ? 'Bereits YTD realisiert'
                        : 'Kein offener Aktienverlust'}
                    </div>
                  </div>

                  <div className="rounded-lg bg-slate-950/60 border border-slate-800/80 px-2.5 py-1.5">
                    <div className="text-[10px] text-slate-400">Sonst. Topf (ETF · nach TFS)</div>
                    <div className="font-bold text-sky-300 mt-0.5">
                      {formatCurrency(
                        pfSummary.taxOptimization.existingOtherLossPotEur +
                          pfSummary.taxOptimization.harvestableOtherLossTaxableEur,
                        ccy,
                        privacyMode,
                        { decimals: 0 }
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate">
                      {pfSummary.taxOptimization.topOtherLossNames.length > 0
                        ? `Offen: ${pfSummary.taxOptimization.topOtherLossNames.slice(0, 2).join(', ')}`
                        : 'Für ETFs, Dividenden & Zinsen'}
                    </div>
                  </div>

                  <div className="rounded-lg bg-slate-950/60 border border-slate-800/80 px-2.5 py-1.5">
                    <div className="text-[10px] text-slate-400">Steuerersparnis-Potenzial</div>
                    <div className="font-bold text-emerald-400 mt-0.5">
                      ~{formatCurrency(pfSummary.taxOptimization.totalPotentialTaxShieldEur, ccy, privacyMode, { decimals: 0 })}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {pfSummary.taxOptimization.immediateYtdRefundPotentialEur >= 50
                        ? `Davon ~${formatCurrency(
                            pfSummary.taxOptimization.immediateYtdRefundPotentialEur,
                            ccy,
                            privacyMode,
                            { decimals: 0 }
                          )} YTD erstattbar`
                        : 'Bei Verrechnung gegen Gewinne'}
                    </div>
                  </div>
                </div>

                {pfSummary.taxOptimization.suggestedPairTrade && (
                  <p className="text-[11px] text-emerald-100/90 leading-relaxed">
                    <strong>Konkreter Paar-Trade:</strong> Durch Realisierung im{' '}
                    <strong>{pfSummary.taxOptimization.suggestedPairTrade.potLabel}</strong>
                    {pfSummary.taxOptimization.suggestedPairTrade.loserNames.length > 0
                      ? ` (${pfSummary.taxOptimization.suggestedPairTrade.loserNames
                          .slice(0, 2)
                          .join(', ')})`
                      : ''}{' '}
                    lassen sich bis zu{' '}
                    <strong className="text-emerald-300 tabular-nums">
                      {formatCurrency(
                        pfSummary.taxOptimization.suggestedPairTrade.taxFreeTrimValueEur,
                        ccy,
                        privacyMode,
                        { decimals: 0 }
                      )}
                    </strong>{' '}
                    bei <strong>{pfSummary.taxOptimization.suggestedPairTrade.winnerName}</strong>{' '}
                    komplett steuerfrei abbauen (Steuerersparnis ~
                    {formatCurrency(
                      pfSummary.taxOptimization.suggestedPairTrade.taxSavedEur,
                      ccy,
                      privacyMode,
                      { decimals: 0 }
                    )}
                    ).
                  </p>
                )}
              </div>
            )}

            {/* Concrete CIO Insights */}
            {pfSummary.cioInsights.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                {pfSummary.cioInsights.map((ins, i) => {
                  const toneClasses =
                    ins.tone === 'danger'
                      ? 'bg-rose-500/8 border-rose-500/30 text-rose-200'
                      : ins.tone === 'warning'
                      ? 'bg-amber-500/8 border-amber-500/30 text-amber-200'
                      : ins.tone === 'positive'
                      ? 'bg-emerald-500/8 border-emerald-500/30 text-emerald-200'
                      : 'bg-sky-500/8 border-sky-500/30 text-sky-200';
                  return (
                    <div key={i} className={`rounded-xl border px-3 py-2 space-y-0.5 ${toneClasses}`}>
                      <div className="font-bold text-[11px]">{ins.title}</div>
                      <p className="text-[11px] text-slate-300 leading-snug">{ins.detail}</p>
                    </div>
                  );
                })}
              </div>
            )}
              </div>
            )}
          </section>

          {/* 3. Search + Portfolio Filter & Sort Controls */}
          <div className="space-y-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Depot-Position nach Name, ISIN oder Ticker filtern…"
                className="w-full rounded-xl bg-slate-900 border border-slate-800 pl-10 pr-4 py-2 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['all', `Alle (${pfSummary.totalHoldingsCount})`],
                    ['sell', `Verkauf prüfen (${pfSummary.sellCandidates.length})`],
                    ['trim', `Trimmen (${pfSummary.trimCandidates.length})`],
                    ['taxLock', `Steuer-Halten (${pfSummary.taxLockedHolds.length})`],
                    [
                      'lossPot',
                      `Verlusttöpfe (${pfSummary.taxOptimization.lossCandidateUuids.length})`,
                    ],
                    ['add', `Aufstocken (${pfSummary.addCandidates.length})`],
                    [
                      'stocks',
                      `Aktien (${
                        portfolioResearch.evaluations.filter((e) => !e.isEtf && !e.isCrypto).length
                      })`,
                    ],
                    ['etfs', `ETFs (${portfolioResearch.evaluations.filter((e) => e.isEtf).length})`],
                  ] as Array<[PortfolioFilterMode, string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPfFilterMode(id)}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                      pfFilterMode === id
                        ? id === 'sell'
                          ? 'bg-rose-500 text-white font-semibold'
                          : id === 'trim'
                          ? 'bg-orange-500 text-white font-semibold'
                          : id === 'taxLock'
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : id === 'lossPot'
                          ? 'bg-teal-500 text-slate-950 font-semibold'
                          : id === 'add'
                          ? 'bg-emerald-500 text-slate-950 font-semibold'
                          : 'bg-indigo-500 text-white font-semibold'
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
                    ['weight', 'Gewicht'],
                    ['scoreAsc', 'Score ↑'],
                    ['scoreDesc', 'Score ↓'],
                    ['upside', 'Upside %'],
                    ['taxHurdle', 'Steuer-Hürde'],
                    ['pe', 'KGV'],
                    ['rsi', 'RSI'],
                  ] as Array<[PortfolioSortMode, string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPfSortMode(id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                      pfSortMode === id
                        ? 'bg-slate-200 text-slate-950 font-semibold'
                        : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 4. Portfolio Research Master-Detail Workbench (lg+: 2-pane split; <lg: list + slide-up sheet) */}
          {filteredPortfolio.length === 0 ? (
            <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-8 text-center text-xs text-slate-400">
              Keine Depot-Positionen in dieser Filterkategorie.
            </div>
          ) : (
            <div className="lg:grid lg:grid-cols-[360px_minmax(0,1fr)] xl:grid-cols-[400px_minmax(0,1fr)] lg:gap-4 lg:items-start">
              <div className="space-y-2.5 lg:max-h-[calc(100vh-140px)] lg:overflow-y-auto lg:pr-1">
                {filteredPortfolio.map((ev) => (
                  <WatchlistCard
                    key={ev.security.uuid}
                    ev={ev}
                    holdingEval={ev}
                    ccy={ccy}
                    privacyMode={privacyMode}
                    activeSortMode={pfSortMode}
                    isSelected={activeSelectedUuid === ev.security.uuid}
                    onOpen={() => handleSelectSecurity(ev.security.uuid)}
                  />
                ))}
              </div>

              {desktopSelectedEv && (
                <div className="hidden lg:block sticky top-16">
                  <SecurityResearchSheet
                    ev={desktopSelectedEv}
                    holdingEval={desktopSelectedHolding}
                    ccy={ccy}
                    privacyMode={privacyMode}
                    isDesktopPane
                    onClose={() => setMobileSheetOpen(false)}
                  />
                </div>
              )}
            </div>
          )}
        </>
      ) : watchlists.length === 0 ? (
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-8 text-center space-y-3 mt-4">
          <Binoculars className="w-9 h-9 text-indigo-400 mx-auto" />
          <h2 className="text-base font-bold text-white">Keine Watchlist in der Portfolio-Datei</h2>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            Lege in Portfolio Performance unter <strong>Wertpapiere → Watchlists</strong> eine Watchlist
            mit beobachteten Aktien oder ETFs an und lade die Datei erneut. Alle Titel werden hier
            automatisch nach KGV, Qualität, Momentum, Analystenzielen und Depot-Fit bewertet.
          </p>
        </div>
      ) : (
        <>
          {/* Watchlist Summary KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <KpiCard
              label="Kauf-Kandidaten"
              value={`${buyCount} / ${watchlistEvaluations.length}`}
              subValue="Score ≥ 68 + alle Conviction-Gates erfüllt"
              tone={buyCount > 0 ? 'positive' : 'neutral'}
              icon={<Award className="w-4 h-4 text-emerald-400" />}
              info={{
                title: 'Kauf-Kandidaten (Score ≥ 68 + Conviction-Gates)',
                body: 'Anzahl der Watchlist-Titel, die sowohl mindestens 68/100 Punkte erreichen als auch alle nicht-kompensatorischen Kauf-Hürden bestehen (Bewertung ≥ 56, Qualität ≥ 58, kein Abwärtstrend, Daten-Konfidenz ≥ 55 % und keine Forensik-Red-Flag).',
                tip: 'Hohe Qualität mit zu hoher Bewertung erscheint bewusst unter „Beobachten · Zu teuer“ statt als blinde Kaufempfehlung.',
              }}
            />
            <KpiCard
              label="Top-Pick aktuell"
              value={topPick ? `${topPick.compositeScore}/100` : '–'}
              subValue={topPick ? `${topPick.security.name} · ${topPick.recommendationLabel}` : 'Keine Titel'}
              tone={topPick && topPick.compositeScore >= 65 ? 'positive' : 'neutral'}
              icon={<Target className="w-4 h-4 text-indigo-400" />}
              info={{
                title: 'Top-Pick der Watchlist',
                body: 'Der Titel mit dem aktuell höchsten gewichteten Gesamt-Score aus Bewertung, Qualität, Technik, Wachstum, Analystenkonsens und Depot-Fit.',
              }}
            />
            <KpiCard
              label="Ø Analysten-Upside"
              value={avgWlUpside != null ? formatPercent(avgWlUpside) : '–'}
              subValue={wlUpsides.length > 0 ? `Basis: ${wlUpsides.length} Kursziele (12M)` : 'Fundamentaldaten laden'}
              tone={avgWlUpside != null ? (avgWlUpside >= 10 ? 'positive' : avgWlUpside < 0 ? 'negative' : 'neutral') : 'neutral'}
              icon={<TrendingUp className="w-4 h-4 text-sky-400" />}
              info={{
                title: 'Durchschnittliches Analysten-Kurspotenzial',
                body: 'Mittlerer Abstand zwischen aktuellem Kurs und den 12-Monats-Konsenskurszielen der Wall-Street-Analysten über alle bewerteten Watchlist-Aktien.',
                formula: '(Konsens-Kursziel 12M − aktueller Kurs) ÷ aktueller Kurs',
              }}
            />
            <KpiCard
              label="Earnings-Radar (≤14T)"
              value={`${wlEarningsSoon.length} Titel`}
              subValue={
                wlEarningsSoon.length > 0
                  ? wlEarningsSoon.map((e) => e.fundamentals?.symbol || e.security.tickerSymbol || e.security.name).join(', ')
                  : 'Keine akuten Quartalszahlen'
              }
              tone={wlEarningsSoon.length > 0 ? 'accent' : 'neutral'}
              icon={<CalendarClock className="w-4 h-4 text-amber-400" />}
              info={{
                title: 'Earnings-Event-Radar',
                body: 'Warnt vor Titeln, die in den nächsten 14 Tagen Quartalszahlen veröffentlichen. Rund um Earnings treten oft Kurssprünge von ±10–20 % auf.',
                tip: 'Vor Zahlen besser keine Vollposition eröffnen — lieber nach dem Bericht oder maximal 1/3 als erste Tranche.',
              }}
            />
          </div>

          {/* Watchlist Filter & Sort Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', `Alle (${watchlistEvaluations.length})`],
                  ['buy', `Kauf (${buyCount})`],
                  ['hold', `Beobachten (${watchlistEvaluations.filter((e) => e.recommendation === 'HOLD').length})`],
                  [
                    'caution',
                    `Vorsicht (${
                      watchlistEvaluations.filter((e) => e.recommendation === 'CAUTION' || e.recommendation === 'AVOID')
                        .length
                    })`,
                  ],
                ] as Array<[WatchlistFilterMode, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setWlFilterMode(id)}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                    wlFilterMode === id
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
                ] as Array<[WatchlistSortMode, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setWlSortMode(id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                    wlSortMode === id
                      ? 'bg-slate-200 text-slate-950 font-semibold'
                      : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Watchlist Research Master-Detail Workbench (lg+: 2-pane split; <lg: list + slide-up sheet) */}
          {filteredWatchlist.length === 0 ? (
            <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-8 text-center text-xs text-slate-400">
              Keine Watchlist-Titel in dieser Filterkategorie.
            </div>
          ) : (
            <div className="lg:grid lg:grid-cols-[360px_minmax(0,1fr)] xl:grid-cols-[400px_minmax(0,1fr)] lg:gap-4 lg:items-start">
              <div className="space-y-2.5 lg:max-h-[calc(100vh-140px)] lg:overflow-y-auto lg:pr-1">
                {filteredWatchlist.map((ev) => (
                  <WatchlistCard
                    key={ev.security.uuid}
                    ev={ev}
                    ccy={ccy}
                    privacyMode={privacyMode}
                    activeSortMode={wlSortMode}
                    isSelected={activeSelectedUuid === ev.security.uuid}
                    onOpen={() => handleSelectSecurity(ev.security.uuid)}
                  />
                ))}
              </div>

              {desktopSelectedEv && (
                <div className="hidden lg:block sticky top-16">
                  <SecurityResearchSheet
                    ev={desktopSelectedEv}
                    holdingEval={desktopSelectedHolding}
                    ccy={ccy}
                    privacyMode={privacyMode}
                    isDesktopPane
                    onClose={() => setMobileSheetOpen(false)}
                  />
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Mobile-only (< lg) Slide-Up Detail Sheet (preserves exact list scroll position) */}
      {mobileSheetOpen && desktopSelectedEv && (
        <SecurityResearchSheet
          ev={desktopSelectedEv}
          holdingEval={desktopSelectedHolding}
          ccy={ccy}
          privacyMode={privacyMode}
          onClose={() => setMobileSheetOpen(false)}
        />
      )}
    </div>
  );
}

const ARCHETYPE_BADGE_STYLES: Record<StockArchetypeProfile['badgeTone'], string> = {
  amber: 'bg-amber-500/12 text-amber-300 border-amber-500/30',
  violet: 'bg-violet-500/12 text-violet-300 border-violet-500/30',
  emerald: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30',
  sky: 'bg-sky-500/12 text-sky-300 border-sky-500/30',
  teal: 'bg-teal-500/12 text-teal-300 border-teal-500/30',
  indigo: 'bg-indigo-500/12 text-indigo-300 border-indigo-500/30',
  slate: 'bg-slate-700/40 text-slate-300 border-slate-600/50',
};

function WatchlistCard({
  ev,
  holdingEval,
  ccy,
  privacyMode,
  activeSortMode,
  isSelected = false,
  onOpen,
}: {
  ev: WatchlistEvaluation;
  holdingEval?: HoldingResearchEvaluation;
  ccy: string;
  privacyMode: boolean;
  activeSortMode?: WatchlistSortMode | PortfolioSortMode;
  isSelected?: boolean;
  onOpen: () => void;
}) {
  const tierStyle = TIER_STYLES[ev.recommendation];
  const actionStyle = holdingEval ? HOLDING_ACTION_STYLES[holdingEval.holdingAction] : null;
  const f = ev.fundamentals;
  const t = ev.technicals;
  const fit = ev.portfolioFit;
  const tax = holdingEval?.taxImpact;
  const arch = ev.archetype;
  const archId = arch.id;

  // Highlight the exact value being sorted by right in the list row (Score & Weight are already always visible)
  const sortBadge: { label: string; value: string; cls: string } | null = (() => {
    switch (activeSortMode) {
      case 'upside': {
        const u = f?.targetUpsidePct;
        return {
          label: 'Upside',
          value: u != null ? formatPercent(u) : '–',
          cls:
            u == null
              ? 'bg-slate-800/80 text-slate-400 border-slate-700'
              : u >= 15
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
              : u >= 0
              ? 'bg-sky-500/15 text-sky-300 border-sky-500/35'
              : 'bg-rose-500/15 text-rose-300 border-rose-500/35',
        };
      }
      case 'pe': {
        const pe = f?.peTtm && f.peTtm > 0 ? f.peTtm : null;
        return {
          label: 'KGV',
          value: pe != null ? `${fmtNum(pe, 1)}x` : '–',
          cls:
            pe == null
              ? 'bg-slate-800/80 text-slate-400 border-slate-700'
              : pe <= 18
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
              : pe <= 35
              ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
              : 'bg-rose-500/15 text-rose-300 border-rose-500/35',
        };
      }
      case 'momentum': {
        const m = t.ret12MPct;
        return {
          label: '12M',
          value: m != null ? formatPercent(m) : '–',
          cls:
            m == null
              ? 'bg-slate-800/80 text-slate-400 border-slate-700'
              : m >= 0
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
              : 'bg-rose-500/15 text-rose-300 border-rose-500/35',
        };
      }
      case 'rsi': {
        const rsi = t.rsi14;
        return {
          label: 'RSI',
          value: rsi != null ? fmtNum(rsi, 0) : '–',
          cls:
            rsi == null
              ? 'bg-slate-800/80 text-slate-400 border-slate-700'
              : rsi <= 35
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
              : rsi >= 70
              ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
              : 'bg-indigo-500/15 text-indigo-200 border-indigo-500/35',
        };
      }
      case 'taxHurdle': {
        const h = tax?.reinvestmentHurdlePct;
        return {
          label: 'Steuer-Hürde',
          value: h != null ? (h > 0.05 ? `+${h.toFixed(1)} %` : '0,0 %') : '–',
          cls:
            h == null
              ? 'bg-slate-800/80 text-slate-400 border-slate-700'
              : h >= 5
              ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
              : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
        };
      }
      default:
        return null;
    }
  })();

  // Strict badge budget: show at most ONE high-priority secondary alert pill on the list row
  const priorityAlert: { label: string; cls: string } | null =
    ev.daysToEarnings != null && ev.daysToEarnings >= 0 && ev.daysToEarnings <= 14
      ? {
          label: `Earnings in ${ev.daysToEarnings}T`,
          cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
        }
      : holdingEval && tax && tax.taxLossCreditEur >= 50
      ? {
          label: `Verlusttopf +${formatCurrency(tax.taxLossCreditEur, ccy, privacyMode, {
            compact: true,
            decimals: 0,
          })}`,
          cls: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
        }
      : holdingEval && tax && tax.taxFreeTrimValueEur >= 500 && tax.taxSavingsViaLossPotEur >= 50
      ? {
          label: `Steuerfrei trimmbar`,
          cls: 'bg-teal-500/10 text-teal-300 border-teal-500/30',
        }
      : holdingEval && tax && tax.reinvestmentHurdlePct >= 5
      ? {
          label: `Steuer-Hürde +${tax.reinvestmentHurdlePct.toFixed(1)} %`,
          cls: 'bg-amber-500/10 text-amber-300 border-amber-500/25',
        }
      : !holdingEval && fit.totalExistingExposurePct >= 0.1
      ? {
          label: `Im Depot: ${fit.totalExistingExposurePct.toFixed(1)} %${
            fit.alreadyOwnedDirectPct < 0.05 && fit.alreadyOwnedIndirectEtfPct >= 0.1 ? ' (ETFs)' : ''
          }`,
          cls: 'bg-sky-500/10 text-sky-300 border-sky-500/25',
        }
      : null;

  return (
    <article
      className={`rounded-2xl border overflow-hidden transition-colors active:bg-slate-800/60 ${
        isSelected
          ? 'bg-slate-900 border-slate-800/90 lg:bg-indigo-500/12 lg:border-indigo-500/50 lg:shadow-md lg:shadow-indigo-500/10'
          : 'bg-slate-900/90 border-slate-800/90 hover:border-slate-700'
      }`}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={onOpen}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpen();
          }
        }}
        className="w-full p-3 sm:p-3.5 text-left space-y-2.5 cursor-pointer"
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-bold text-white truncate max-w-full">
                {ev.security.name}
              </span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${
                  actionStyle ? actionStyle.badge : tierStyle.badge
                }`}
              >
                {holdingEval ? holdingEval.holdingActionLabel : ev.recommendationLabel}
              </span>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                  ARCHETYPE_BADGE_STYLES[arch.badgeTone]
                }`}
                title={`${arch.label}: ${arch.primaryMetricsSummary}`}
              >
                {arch.shortLabel}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
              <span className="font-mono text-slate-300">
                {f?.symbol || ev.security.tickerSymbol || ev.security.isin || '–'}
              </span>
              {holdingEval && (
                <>
                  <span>·</span>
                  <span className="tabular-nums text-slate-300">
                    {holdingEval.portfolioWeightPct.toFixed(1)} %
                  </span>
                  <span>·</span>
                  <span
                    className={`font-semibold tabular-nums ${
                      holdingEval.holding.unrealizedGain >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatPercent(holdingEval.holding.unrealizedGainPct)}
                  </span>
                </>
              )}
              {sortBadge && (
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border tabular-nums ${sortBadge.cls}`}
                  title={`Aktive Sortier-Kennzahl: ${sortBadge.label}`}
                >
                  {sortBadge.label}: {sortBadge.value}
                </span>
              )}
              {priorityAlert &&
                !(activeSortMode === 'taxHurdle' && priorityAlert.label.startsWith('Steuer-Hürde')) && (
                  <span
                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border tabular-nums ${priorityAlert.cls}`}
                  >
                    {priorityAlert.label}
                  </span>
                )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="text-right">
              <div className="text-xs sm:text-sm font-bold text-slate-100 tabular-nums">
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
              className={`w-11 h-11 rounded-2xl border flex flex-col items-center justify-center shrink-0 ${
                actionStyle ? actionStyle.ring : tierStyle.ring
              }`}
              title="6-Säulen Gesamt-Score (0–100)"
            >
              <span className="text-sm font-black leading-none tabular-nums">
                {ev.compositeScore}
              </span>
              <span className="text-[9px] opacity-75 font-semibold mt-0.5">/ 100</span>
            </div>

            <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
          </div>
        </div>

        {/* Compact 4-Metric Preview Strip (shown on <lg; hidden on lg+ desktop left rail since full dossier is open on the right) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px] lg:hidden">
          <div className="rounded-xl bg-slate-950/60 border border-slate-800/80 px-2.5 py-1.5">
            {archId === 'FINANCIAL' ? (
              <>
                <div className="text-[10px] text-slate-400">KBV / ROE</div>
                <div className="font-semibold tabular-nums mt-0.5">
                  <ColoredVal
                    text={f?.pbRatio != null ? `${fmtNum(f.pbRatio, 2)}x` : '–'}
                    score={scorePb(f?.pbRatio, archId, f?.roePct)}
                  />
                  <span className="text-slate-500 font-normal"> · </span>
                  <ColoredVal
                    text={f?.roePct != null ? `${fmtNum(f.roePct, 1)}%` : '–'}
                    score={scoreRoe(f?.roePct, archId)}
                  />
                </div>
              </>
            ) : archId === 'HIGH_GROWTH_TECH' ? (
              <>
                <div className="text-[10px] text-slate-400">KUV / Rule of 40</div>
                <div className="font-semibold tabular-nums mt-0.5">
                  <ColoredVal
                    text={f?.psRatio != null ? `${fmtNum(f.psRatio, 1)}x` : '–'}
                    score={scorePs(f?.psRatio, archId, f?.revenueGrowthYoYPct)}
                  />
                  {ev.ruleOf40 != null ? (
                    <>
                      <span className="text-slate-500 font-normal"> · R40 </span>
                      <ColoredVal
                        text={ev.ruleOf40.toFixed(0)}
                        score={scoreRuleOf40(ev.ruleOf40, archId)}
                      />
                    </>
                  ) : f?.revenueGrowthYoYPct != null ? (
                    <>
                      <span className="text-slate-500 font-normal"> · </span>
                      <ColoredVal
                        text={formatPercent(f.revenueGrowthYoYPct)}
                        score={scoreRevenueGrowth(f.revenueGrowthYoYPct, archId)}
                      />
                    </>
                  ) : null}
                </div>
              </>
            ) : archId === 'CYCLICAL' || archId === 'REIT_UTILITY' ? (
              <>
                <div className="text-[10px] text-slate-400">
                  {archId === 'REIT_UTILITY' ? 'EV/EBITDA / Div.' : 'EV/EBITDA / KBV'}
                </div>
                <div className="font-semibold tabular-nums mt-0.5">
                  <ColoredVal
                    text={f?.evToEbitda != null ? `${fmtNum(f.evToEbitda, 1)}x` : '–'}
                    score={scoreEvEbitda(f?.evToEbitda, archId)}
                  />
                  {archId === 'REIT_UTILITY' ? (
                    <>
                      <span className="text-slate-500 font-normal"> · </span>
                      <ColoredVal
                        text={f?.dividendYieldPct != null ? `${fmtNum(f.dividendYieldPct, 1)}%` : '–'}
                        score={scoreDividendYield(f?.dividendYieldPct, archId)}
                      />
                    </>
                  ) : (
                    <>
                      <span className="text-slate-500 font-normal"> · </span>
                      <ColoredVal
                        text={f?.pbRatio != null ? `${fmtNum(f.pbRatio, 1)}x` : '–'}
                        score={scorePb(f?.pbRatio, archId)}
                      />
                    </>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="text-[10px] text-slate-400">KGV / PEG</div>
                <div className="font-semibold tabular-nums mt-0.5">
                  <ColoredVal
                    text={f?.peTtm != null ? `${fmtNum(f.peTtm, 1)}x` : '–'}
                    score={scorePe(f?.peTtm, ev.isEtf, archId)}
                  />
                  {f?.pegRatio != null && f.pegRatio > 0 && isMetricApplicable(archId, 'pegRatio') ? (
                    <>
                      <span className="text-slate-500 font-normal"> · </span>
                      <ColoredVal text={fmtNum(f.pegRatio, 2)} score={scorePeg(f.pegRatio, archId)} />
                    </>
                  ) : f?.fcfYieldPct != null && isMetricApplicable(archId, 'fcfYieldPct') ? (
                    <>
                      <span className="text-slate-500 font-normal"> · FCF </span>
                      <ColoredVal
                        text={`${fmtNum(f.fcfYieldPct, 1)}%`}
                        score={scoreFcfYield(f.fcfYieldPct, archId)}
                      />
                    </>
                  ) : null}
                </div>
              </>
            )}
          </div>

          <div className="rounded-xl bg-slate-950/60 border border-slate-800/80 px-2.5 py-1.5">
            <div className="text-[10px] text-slate-400">SMA 200 / RSI</div>
            <div className="font-semibold tabular-nums mt-0.5">
              <ColoredVal
                text={t.distSma200Pct != null ? formatPercent(t.distSma200Pct) : '–'}
                score={scoreSmaDist(t.distSma200Pct, 200)}
              />
              <span className="text-slate-500 font-normal"> · </span>
              <ColoredVal
                text={t.rsi14 != null ? t.rsi14.toFixed(0) : '–'}
                score={scoreRsi14(t.rsi14)}
              />
            </div>
          </div>

          <div className="rounded-xl bg-slate-950/60 border border-slate-800/80 px-2.5 py-1.5">
            <div className="text-[10px] text-slate-400">Momentum 12M</div>
            <div className="font-semibold tabular-nums mt-0.5">
              <ColoredVal
                text={t.ret12MPct != null ? formatPercent(t.ret12MPct) : '–'}
                score={scoreMomentum(t.ret12MPct, '12M')}
              />
              {t.drawdownFrom52wHighPct != null && (
                <>
                  <span className="text-slate-500 font-normal"> (</span>
                  <ColoredVal
                    text={`${t.drawdownFrom52wHighPct.toFixed(0)}%`}
                    score={scoreDrawdown(t.drawdownFrom52wHighPct)}
                    className="font-normal"
                  />
                  <span className="text-slate-500 font-normal">)</span>
                </>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-slate-950/60 border border-slate-800/80 px-2.5 py-1.5">
            <div className="text-[10px] text-slate-400">Analysten 12M</div>
            <div className="font-semibold tabular-nums mt-0.5 truncate">
              {f?.targetUpsidePct != null ? (
                <>
                  <ColoredVal
                    text={formatPercent(f.targetUpsidePct)}
                    score={scoreTargetUpside(f.targetUpsidePct)}
                  />
                  {f.analystRating && (
                    <span className="text-slate-400 font-normal">
                      {' '}
                      · {f.analystRating === 'StrongBuy' ? 'Strong Buy' : f.analystRating}
                    </span>
                  )}
                </>
              ) : (
                <span className="text-slate-500">–</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

type SheetTab = 'overview' | 'fundamental' | 'taxFit' | 'thesis';

function SecurityResearchSheet({
  ev,
  holdingEval,
  ccy,
  privacyMode,
  isDesktopPane = false,
  onClose,
}: {
  ev: WatchlistEvaluation;
  holdingEval?: HoldingResearchEvaluation;
  ccy: string;
  privacyMode: boolean;
  isDesktopPane?: boolean;
  onClose: () => void;
}) {
  const [sheetTab, setSheetTab] = useState<SheetTab>('overview');
  const tierStyle = TIER_STYLES[ev.recommendation];
  const actionStyle = holdingEval ? HOLDING_ACTION_STYLES[holdingEval.holdingAction] : null;
  const f = ev.fundamentals;
  const t = ev.technicals;
  const fit = ev.portfolioFit;
  const tax = holdingEval?.taxImpact;
  const arch = ev.archetype;
  const archId = arch.id;

  const techChartZoom = useChartZoom(t.chartSeries, {
    resetKey: ev.security.uuid,
    valueKeys: ['close', 'sma50', 'sma200'],
    allowLogScale: true,
    minWindowPoints: 8,
  });

  // Lock background scroll & support Escape to close ONLY for mobile modal sheet (never on desktop!)
  useEffect(() => {
    if (isDesktopPane) return;
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [isDesktopPane, onClose]);

  const panelContent = (
    <div
      role={isDesktopPane ? undefined : 'dialog'}
      aria-modal={isDesktopPane ? undefined : true}
      aria-label={ev.security.name}
      className={
        isDesktopPane
          ? 'w-full rounded-2xl border border-slate-800/90 bg-slate-950/90 flex flex-col overflow-hidden shadow-xl max-h-[calc(100vh-100px)]'
          : 'w-full h-[92dvh] rounded-t-3xl border-t border-slate-700/80 bg-slate-950 flex flex-col overflow-hidden shadow-2xl'
      }
      onClick={isDesktopPane ? undefined : (e) => e.stopPropagation()}
    >
      {/* Sticky Sheet / Pane Header */}
      <div className="shrink-0 px-4 pt-3.5 pb-3 border-b border-slate-800/90 bg-slate-900/95 space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-base sm:text-lg font-bold text-white truncate max-w-full">
                {ev.security.name}
              </h3>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${
                  actionStyle ? actionStyle.badge : tierStyle.badge
                }`}
              >
                {holdingEval ? holdingEval.holdingActionLabel : ev.recommendationLabel}
              </span>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                  ARCHETYPE_BADGE_STYLES[arch.badgeTone]
                }`}
              >
                {arch.shortLabel}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400 tabular-nums">
              <span className="font-mono text-slate-300">
                {f?.symbol || ev.security.tickerSymbol || ev.security.isin || '–'}
              </span>
              {t.currentPrice > 0 && (
                <>
                  <span>·</span>
                  <span className="font-semibold text-slate-100">
                    {formatCurrency(t.currentPrice, ev.security.currencyCode, false)}
                  </span>
                </>
              )}
              {t.dayChangePct != null && (
                <span className={t.dayChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  ({formatPercent(t.dayChangePct)})
                </span>
              )}
              {f?.industry && (
                <>
                  <span>·</span>
                  <span className="truncate">{f.industry}</span>
                </>
              )}
              {isDesktopPane && (
                <span className="hidden xl:inline text-[10px] text-slate-500 ml-1">
                  · ↑/↓ zum Wechseln
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              className={`w-11 h-11 rounded-2xl border flex flex-col items-center justify-center ${
                actionStyle ? actionStyle.ring : tierStyle.ring
              }`}
            >
              <span className="text-sm font-black leading-none tabular-nums">
                {ev.compositeScore}
              </span>
              <span className="text-[9px] opacity-75 font-semibold mt-0.5">/ 100</span>
            </div>
            {!isDesktopPane && (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                aria-label="Detailansicht schließen"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* 4 Clean Sub-Tabs inside the Detail Sheet / Desktop Pane */}
        <div className="grid grid-cols-4 gap-1 bg-slate-950/80 p-1 rounded-xl border border-slate-800/80">
          {(
            [
              { id: 'overview', label: 'Überblick' },
              { id: 'fundamental', label: 'Fundamental' },
              { id: 'taxFit', label: holdingEval ? 'Steuer & Fit' : 'Depot-Fit' },
              { id: 'thesis', label: 'These' },
            ] as Array<{ id: SheetTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSheetTab(tab.id)}
              className={`min-h-[36px] px-2 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors ${
                sheetTab === tab.id
                  ? 'bg-indigo-500 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Sheet / Pane Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {/* Executive CIO Summary + Reverse DCF + Forensic Gates (Overview tab) */}
          {sheetTab === 'overview' && (
            <div className="space-y-3">
              <div className="rounded-2xl bg-slate-900/90 border border-slate-800/90 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-300">
                    CIO-Triage · {arch.label}
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border tabular-nums ${
                      ev.dataConfidencePct >= 75
                        ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                        : ev.dataConfidencePct >= 48
                        ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    <span>Daten-Konfidenz: {ev.dataConfidencePct} % ({ev.dataConfidenceLabel})</span>
                    <InfoTip
                      title="Daten-Konfidenz (Vollständigkeit)"
                      body="Misst, wie vollständig die quantitative Datenbasis für diesen Titel ist: TTM-Fundamentaldaten, Forward-Schätzungen (FY+1), 5J-Umsatz-CAGR, Forensik-Kennzahlen (Net Debt/EBITDA, Cash-Conversion, Piotroski), Analystenkonsens und 200-Tage-Kurshistorie."
                    />
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                  {ev.executiveSummary}
                </p>
                {holdingEval &&
                  holdingEval.holdingActionReason.trim() !== ev.executiveSummary.trim() && (
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {holdingEval.holdingActionReason}
                    </p>
                  )}

                {/* Reverse-DCF Implied Expectations Strip */}
                {(ev.impliedGrowth5YPct != null || f?.peForward != null || f?.piotroskiFScore != null) && (
                  <div className="grid grid-cols-3 gap-2 pt-1 tabular-nums">
                    <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 px-2.5 py-1.5">
                      <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                        <span>Reverse DCF</span>
                        <InfoTip
                          title="Eingepreistes 5J-Wachstum (Reverse DCF)"
                          body="Berechnet rückwärts aus dem aktuellen Kurs, welches jährliche Gewinn-/FCF-Wachstum über die nächsten 5 Jahre bei 9,5 % Zielrendite bereits eingepreist ist."
                          formula="Kurs = ∑ FCF_t / (1 + 9,5 %)^t + Terminal Value"
                          tip="Gut (grün): ≤ 4 % p.a. eingepreist oder deutlich unter der eigenen 5J-Umsatz-CAGR (hohe Sicherheitsmarge; negative Werte = Markt preist Schrumpfung ein). Vorsicht (rot): ≥ 20 % p.a. bzw. > +10 Pp. über der historischen CAGR — viel Optimismus eingepreist."
                        />
                      </div>
                      <div className="text-xs font-bold mt-0.5">
                        <ColoredVal
                          text={ev.impliedGrowth5YPct != null ? `${formatPercent(ev.impliedGrowth5YPct)} p.a.` : '–'}
                          score={scoreReverseDcf(ev.impliedGrowth5YPct, f?.revenueCagr5YPct)}
                        />
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 px-2.5 py-1.5">
                      <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                        <span>Fwd / TTM KGV</span>
                        <InfoTip
                          title="Forward-KGV (FY+1) vs. TTM-KGV"
                          body="Vergleicht das erwartete KGV für das nächste Geschäftsjahr (Analystenkonsens) mit dem rückwärtsgewandten 12M-KGV. Beide Werte werden nach dem Branchen-Archetyp farblich bewertet."
                          formula="Fwd KGV = Aktueller Kurs ÷ erwartetes EPS (FY+1)"
                          tip="Gut (grün): Fwd KGV deutlich niedriger als TTM KGV (Gewinnbeschleunigung) und unter Branchen-Median (z. B. < 12x Finanzen, < 18x Compounder, < 28x High-Growth). Schlecht (rot): Fwd KGV > +25 % über TTM KGV (Gewinn-Klippe) oder extrem hoch."
                        />
                      </div>
                      <div className="text-xs font-bold mt-0.5">
                        <MetricPair
                          aText={f?.peForward != null ? `${fmtNum(f.peForward, 1)}x` : '–'}
                          aScore={scorePe(f?.peForward, ev.isEtf, archId)}
                          bText={f?.peTtm != null ? `${fmtNum(f.peTtm, 1)}x` : '–'}
                          bScore={scorePe(f?.peTtm, ev.isEtf, archId)}
                        />
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 px-2.5 py-1.5">
                      {archId === 'FINANCIAL' ? (
                        f?.bankEfficiencyRatioPct != null ? (
                          <>
                            <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                              <span>Effizienz / ROTCE</span>
                              <InfoTip
                                title="Bank Cost-Income-Ratio & ROTCE (SEC 10-K/10-Q)"
                                body="Spezifische Bank-Kernkennzahlen aus offiziellen SEC-EDGAR-Daten (da der klassische Piotroski F-Score für Banken bilanziell nicht definiert ist): Cost-Income-Ratio (Verwaltungsaufwand ÷ Nettoerträge) und Return on Tangible Common Equity (ROTCE)."
                                tip="Cost-Income: ≤ 55 % Weltklasse (grün), 55–65 % solide (gelb), > 72 % ineffizient (rot). ROTCE: ≥ 16 % stark (grün), 10–14 % solide (gelb), < 8 % schwach (rot)."
                              />
                            </div>
                            <div className="text-xs font-bold mt-0.5">
                              <span className="inline-flex items-center gap-1">
                                <ColoredVal
                                  text={`${fmtNum(f.bankEfficiencyRatioPct, 1)}%`}
                                  score={scoreBankEfficiencyRatio(f.bankEfficiencyRatioPct)}
                                />
                                <span className="text-slate-500 font-normal">·</span>
                                <ColoredVal
                                  text={f.bankRotcePct != null ? `${fmtNum(f.bankRotcePct, 1)}%` : '–'}
                                  score={scoreBankRotce(f.bankRotcePct)}
                                />
                              </span>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                              <span>ROE / 5J-CAGR</span>
                              <InfoTip
                                title="Eigenkapitalrendite (ROE) & 5J-Ertragswachstum"
                                body="Für Banken und Versicherer ist der klassische Piotroski F-Score bilanziell nicht definiert. Stattdessen ist die Eigenkapitalrendite (ROE) zusammen mit dem 5-Jahres-Ertragswachstum der maßgebliche Qualitäts-Anker."
                                tip="ROE: ≥ 15 % sehr stark (grün), 10–13 % solide (gelb), < 7 % schwach (rot). 5J-CAGR: > +8 % p.a. stark für Finanzwerte."
                              />
                            </div>
                            <div className="text-xs font-bold mt-0.5">
                              <span className="inline-flex items-center gap-1">
                                <ColoredVal
                                  text={f?.roePct != null ? `${fmtNum(f.roePct, 1)}%` : '–'}
                                  score={scoreRoe(f?.roePct, archId)}
                                />
                                <span className="text-slate-500 font-normal">·</span>
                                <ColoredVal
                                  text={f?.revenueCagr5YPct != null ? formatPercent(f.revenueCagr5YPct) : '–'}
                                  score={scoreRevenueGrowth(f?.revenueCagr5YPct, archId)}
                                />
                              </span>
                            </div>
                          </>
                        )
                      ) : (
                        <>
                          <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                            <span>Piotroski / 5J-CAGR</span>
                            <InfoTip
                              title="Piotroski F-Score & 5-Jahres-Umsatzwachstum"
                              body="Der Piotroski F-Score (0–9) prüft 9 Bilanz-, Cashflow- und Profitabilitätstrends. Daneben steht das durchschnittliche jährliche Umsatzwachstum der letzten 5 Jahre (5J-CAGR)."
                              tip="Piotroski: 7–9/9 = sehr stark (grün), 4–6/9 = solide/neutral (gelb), 0–2/9 = Warnsignal (rot). 5J-CAGR: > +12 % p.a. stark (grün), 0–6 % moderat (gelb), negativ = schrumpfend (rot)."
                            />
                          </div>
                          <div className="text-xs font-bold mt-0.5">
                            <span className="inline-flex items-center gap-1">
                              <ColoredVal
                                text={f?.piotroskiFScore != null ? `${f.piotroskiFScore}/9` : '–'}
                                score={scorePiotroski(f?.piotroskiFScore)}
                              />
                              <span className="text-slate-500 font-normal">·</span>
                              <ColoredVal
                                text={f?.revenueCagr5YPct != null ? formatPercent(f.revenueCagr5YPct) : '–'}
                                score={scoreRevenueGrowth(f?.revenueCagr5YPct, archId)}
                              />
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}

                <p className="text-[10px] text-slate-500 pt-0.5">
                  Quantitatives Triage-Signal — qualitative Faktoren (Burggraben, Management, Rechtsrisiken, Guidance) separat prüfen.
                </p>
              </div>

              {/* Non-Compensatory Forensic Red-Flag Gates */}
              {ev.forensicFlags.length > 0 && (
                <div className="rounded-2xl bg-rose-950/25 border border-rose-500/35 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-rose-300">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Forensische Prüfhinweise ({ev.forensicFlags.length})
                    </span>
                    {ev.cappedByForensicGate && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-200 border border-rose-500/40">
                        Urteil gedeckelt
                      </span>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    {ev.forensicFlags.map((fl) => (
                      <div
                        key={fl.id}
                        className={`rounded-xl px-2.5 py-1.5 border ${
                          fl.severity === 'danger'
                            ? 'bg-rose-500/12 border-rose-500/30 text-rose-200'
                            : 'bg-amber-500/10 border-amber-500/25 text-amber-200'
                        }`}
                      >
                        <div className="font-semibold text-[11px]">{fl.title}</div>
                        <div className="text-[11px] text-slate-300 leading-snug">{fl.detail}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB: Steuer & Fit -> Portfolio Holder German Tax & Position Management Panel */}
          {sheetTab === 'taxFit' && holdingEval && tax && (
            <div className="rounded-2xl bg-slate-900/90 border border-amber-500/25 p-3 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                  <Receipt className="w-3.5 h-3.5" />
                  <span>Bestands- &amp; DE-Steuer-Check (bei Verkauf)</span>
                  <InfoTip
                    title="Steuerbewusstes Positions-Management (DE)"
                    body="Bei Bestandspositionen reicht der reine Score nicht — ein Verkauf löst deutsche Abgeltungssteuer + Soli (26,375 %, bei Aktien-ETFs effektiv 18,46 % dank 30 % Teilfreistellung) bzw. bei Krypto unter 1 Jahr den Einkommensteuersatz aus. Die Reinvestitions-Hürde zeigt exakt, wie viel % ein Ersatz-Investment mehr verdienen muss, um die sofortige Steuerlast überhaupt wieder einzuholen."
                    formula="Reinvestitions-Hürde = Steueranteil ÷ (1 − Steueranteil)"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400 font-medium">
                  {tax.bankTaxContext && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800/90 border border-slate-700/80 text-slate-200 font-semibold">
                      Depot: {tax.bankTaxContext.depotNames.join(' + ')}
                    </span>
                  )}
                  <span>{tax.taxClassLabel}</span>
                </div>
              </div>

              {tax.bankTaxContext && !holdingEval.isCrypto && (
                <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-300 bg-slate-950/60 border border-slate-800/80 rounded-xl px-2.5 py-1.5 tabular-nums">
                  <span>
                    <span className="text-slate-400">Bank-FSA frei:</span>{' '}
                    {tax.bankTaxContext.bankConfiguredFsaEur != null ? (
                      <strong className={tax.bankTaxContext.bankRemainingFsaEur >= 50 ? 'text-emerald-300' : 'text-slate-300'}>
                        {formatCurrency(tax.bankTaxContext.bankRemainingFsaEur, ccy, privacyMode, { decimals: 0 })}
                      </strong>
                    ) : (
                      <span className="text-slate-400">im Steuer-Cockpit eintragen</span>
                    )}
                  </span>
                  <span className="text-slate-700">·</span>
                  <span>
                    <span className="text-slate-400">Verlusttopf im selben Depot:</span>{' '}
                    <strong className={tax.bankTaxContext.sameBankLossPotEur >= 50 ? 'text-emerald-300' : 'text-slate-300'}>
                      {formatCurrency(tax.bankTaxContext.sameBankLossPotEur, ccy, privacyMode, { decimals: 0 })}
                    </strong>
                  </span>
                  {tax.taxFreeTrimValueEur >= 150 && (
                    <>
                      <span className="text-slate-700">·</span>
                      <span className="text-emerald-300 font-semibold">
                        Steuerfrei trimmbar: bis {formatCurrency(tax.taxFreeTrimValueEur, ccy, privacyMode, { decimals: 0 })}
                      </span>
                    </>
                  )}
                  {tax.bankTaxContext.requiresCrossBankCertDec15 && (
                    <>
                      <span className="text-slate-700">·</span>
                      <span className="text-amber-300 font-semibold">
                        ⚠ Fremdbank-Verlusttopf: Frist 15.12. (Verlustbescheinigung)
                      </span>
                    </>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-2.5">
                  <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                    <span>Buchgewinn (FIFO)</span>
                    <InfoTip
                      title="Unrealisierter FIFO-Gewinn & XIRR"
                      body="Aktueller Buchgewinn bzw. -verlust deiner offenen Position gegenüber deinem FIFO-Einstandswert sowie deine persönliche Jahresrendite (XIRR inkl. Dividenden)."
                    />
                  </div>
                  <div
                    className={`font-bold mt-0.5 ${
                      tax.unrealizedGainEur >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatCurrency(tax.unrealizedGainEur, ccy, privacyMode, {
                      signed: true,
                      compact: true,
                    })}{' '}
                    ({formatPercent(tax.unrealizedGainPct)})
                  </div>
                  <div className="text-[10px] text-slate-500">
                    XIRR: {formatPercent(holdingEval.holding.xirrPct)} p.a.
                  </div>
                </div>

                <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-2.5">
                  <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                    <span>
                      {tax.taxLossCreditEur > 0 ? 'Steuer-Gutschrift' : 'Steuer bei Vollverkauf'}
                    </span>
                    <InfoTip
                      title="Steuerwirkung eines Verkaufs"
                      body={
                        tax.taxLossCreditEur > 0
                          ? 'Bei einem Buchverlust entsteht ein nutzbarer Verlusttopf (Aktien-Topf gegen Aktiengewinne; ETF/Sonstiger Topf gegen ETFs, Dividenden & Zinsen).'
                          : 'Geschätzte Steuerlast bei sofortigem Komplettverkauf ohne Berücksichtigung des Sparer-Pauschbetrags oder bereits gezahlter Vorabpauschalen.'
                      }
                    />
                  </div>
                  {tax.taxLossCreditEur > 0 ? (
                    <div className="font-bold text-emerald-400 mt-0.5">
                      +{formatCurrency(tax.taxLossCreditEur, ccy, privacyMode, { decimals: 0 })}
                    </div>
                  ) : tax.estimatedTaxOnFullSaleEur > 0 ? (
                    <div className="font-bold text-amber-400 mt-0.5">
                      −{formatCurrency(tax.estimatedTaxOnFullSaleEur, ccy, privacyMode, { decimals: 0 })}
                    </div>
                  ) : (
                    <div className="font-bold text-emerald-400 mt-0.5">0 € (steuerfrei)</div>
                  )}
                  <div className="text-[10px] text-slate-500">
                    {holdingEval.isCrypto && tax.cryptoTaxFreeSharePct != null
                      ? `${tax.cryptoTaxFreeSharePct.toFixed(0)} % steuerfrei (§ 23)`
                      : `Eff. Steuersatz ${tax.effectiveTaxRatePct.toFixed(1)} %`}
                  </div>
                </div>

                <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-2.5">
                  <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                    <span>Reinvestitions-Hürde</span>
                    <InfoTip
                      title="Steuerliche Reinvestitions-Hürde"
                      body="Um wie viel Prozent ein neues Investment besser laufen (oder dieser Titel fallen) muss, damit sich der steuerpflichtige Wechsel überhaupt lohnt. Bei > 8–10 % Hürde ist „Steuer-Halten“ oft rationaler als Umschichten."
                      formula="Hürde = (Steuer ÷ Marktwert) ÷ (1 − Steuer ÷ Marktwert)"
                    />
                  </div>
                  <div
                    className={`font-bold mt-0.5 ${
                      tax.reinvestmentHurdlePct >= 8.5
                        ? 'text-rose-400'
                        : tax.reinvestmentHurdlePct >= 4
                        ? 'text-amber-300'
                        : 'text-emerald-400'
                    }`}
                  >
                    {tax.reinvestmentHurdlePct > 0.05
                      ? `+${tax.reinvestmentHurdlePct.toFixed(1)} %`
                      : '0,0 % (frei)'}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Steuer-Abzug {tax.taxDragPctOfValue.toFixed(1)} % v. Wert
                  </div>
                </div>

                <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-2.5">
                  <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                    <span>Netto-Erlös</span>
                    <InfoTip
                      title="Frei verfügbarer Netto-Erlös"
                      body="Geschätzter Auszahlungsbetrag nach Steuerabzug bei vollständigem Verkauf dieser Position heute."
                    />
                  </div>
                  <div className="font-bold text-slate-100 mt-0.5">
                    {formatCurrency(tax.netProceedsAfterTaxEur, ccy, privacyMode, { compact: true })}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {holdingEval.isCrypto && tax.cryptoNextUnlockDate
                      ? `Frei ab ${formatShortDate(tax.cryptoNextUnlockDate)}`
                      : `Brutto ${formatCurrency(holdingEval.holding.marketValue, ccy, privacyMode, {
                          compact: true,
                        })}`}
                  </div>
                </div>
              </div>

              {tax.taxOptimizationTip && (
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-[11px] text-emerald-200 leading-relaxed flex items-start gap-2">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-emerald-300">Steueroptimierung:</strong>{' '}
                    {tax.taxOptimizationTip}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* TAB: Steuer & Fit -> Portfolio Fit, Correlation, ETF Overlap & Risk-Parity Target Card */}
          {sheetTab === 'taxFit' && (
            <div className="rounded-2xl bg-slate-900/90 border border-slate-800/90 p-3.5 space-y-3 text-xs">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-300">
                <Scale className="w-3.5 h-3.5" />
                <span>Depot-Fit, Korrelation &amp; Positionsgröße</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5 tabular-nums">
                <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-2.5">
                  <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                    <span>Wochen-Korrelation</span>
                    <InfoTip
                      title="Wochen-Korrelation zum Depot"
                      body="Misst den Gleichlauf wöchentlicher Log-Renditen zwischen diesem Titel und deinem bestehenden Gesamtdepot (−1 bis +1). Unter 0,40 wirkt der Titel als echter Diversifikator."
                    />
                  </div>
                  <div className="text-sm font-bold mt-0.5">
                    <ColoredVal
                      text={
                        fit.portfolioCorrelation != null
                          ? `${fit.portfolioCorrelation.toFixed(2)}`
                          : '–'
                      }
                      score={scoreCorrelation(fit.portfolioCorrelation)}
                    />
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {fit.portfolioCorrelation == null
                      ? 'Wenig Historie'
                      : fit.portfolioCorrelation < 0.4
                      ? 'Starker Diversifikator'
                      : fit.portfolioCorrelation < 0.72
                      ? 'Moderater Gleichlauf'
                      : 'Hoher Gleichlauf'}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-2.5">
                  <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                    <span>Zielgröße (Risk-Parity)</span>
                    <InfoTip
                      title="Volatilitäts-adjustierte Zielgröße"
                      body="Berechnet nach dem Risk-Parity-Prinzip eine disziplinierte maximale Positionsgröße (schwankungsstarke Titel bekommen kleinere Gewichte) abzüglich deines bereits vorhandenen Direkt- und ETF-Exposures."
                    />
                  </div>
                  <div className="text-sm font-bold text-slate-100 mt-0.5">
                    ~{fit.recommendedWeightPct.toFixed(1)} %
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {formatCurrency(fit.recommendedAmountEur, ccy, privacyMode, { compact: true })}{' '}
                    Zukauf-Kapazität
                  </div>
                </div>
              </div>
              <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-2.5 space-y-1">
                <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                  <span>Gesamtes Depot-Exposure (Direkt + ETFs)</span>
                  <InfoTip
                    title="Durchleuchtetes Gesamt-Exposure"
                    body="Addiert deine direkte Position mit dem indirekten Anteil dieses Unternehmens über alle deine gehaltenen ETFs (Look-Through-Analyse), damit du Klumpenrisiken sofort erkennst."
                  />
                </div>
                <div className="text-xs font-semibold text-sky-300 tabular-nums">
                  {fit.totalExistingExposurePct >= 0.05
                    ? `${fit.totalExistingExposurePct.toFixed(2)} % (${formatCurrency(
                        fit.totalExistingExposureEur,
                        ccy,
                        privacyMode,
                        { compact: true }
                      )})`
                    : '0,0 % (noch nicht im Depot enthalten)'}
                </div>
                {fit.indirectSources.length > 0 && (
                  <div className="text-[11px] text-slate-400">
                    Indirekt via ETFs: {fit.indirectSources.join(', ')}
                  </div>
                )}
              </div>
              <div className="text-[11px] text-slate-300 leading-relaxed">
                <strong className="text-slate-200">Tranchen-Hinweis:</strong> {fit.tranchesNote}
              </div>
            </div>
          )}

          {/* 1. 6-Pillar Score Breakdown (shown on Overview & Fundamental) */}
          {(sheetTab === 'overview' || sheetTab === 'fundamental') && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <span>6-Säulen-Bewertungsmodell</span>
                <span
                  className={`normal-case tracking-normal text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                    ARCHETYPE_BADGE_STYLES[arch.badgeTone]
                  }`}
                >
                  Raster: {arch.label}
                </span>
                <InfoTip
                  title={`Bewertungs-Raster: ${arch.label}`}
                  body={`${arch.description} Primäre Kennzahlen: ${arch.primaryMetricsSummary}.${
                    arch.excludedMetricsSummary
                      ? ` Bewusst als n/a ausgeblendet (neutral): ${arch.excludedMetricsSummary}.`
                      : ''
                  }`}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {ev.pillars.map((p) => {
                const pColor = scoreToGradientColor(scoreComposite(p.score));
                const pInfo = PILLAR_INFO[p.id];
                return (
                  <div
                    key={p.id}
                    className="rounded-xl bg-slate-900/80 border border-slate-800/80 p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-200">
                        {p.label}{' '}
                        <span className="text-[10px] text-slate-500 font-normal">
                          ({Math.round(p.weight * 100)}%)
                        </span>
                        {pInfo && <InfoTip {...pInfo} />}
                      </span>
                      <span
                        className="font-bold tabular-nums text-slate-100"
                        style={pColor ? { color: pColor } : undefined}
                      >
                        {p.score != null ? `${p.score}` : '–'}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${p.score ?? 0}%`,
                          backgroundColor: pColor ?? '#334155',
                        }}
                      />
                    </div>
                    <div className="text-[11px] text-slate-400 leading-snug">{p.summary}</div>
                  </div>
                );
              })}
            </div>
            {arch.dataGapCaveat &&
              !(archId === 'FINANCIAL' && f?.bankCet1RatioPct != null && f?.bankEfficiencyRatioPct != null) && (
                <div className="rounded-xl bg-slate-900/60 border border-slate-800/80 px-3 py-1.5 text-[11px] text-slate-400 leading-snug flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400/80 shrink-0 mt-0.5" />
                  <span>
                    {archId === 'FINANCIAL' && f?.bankEfficiencyRatioPct != null
                      ? 'SEC-EDGAR-Bankdaten aktiv (Cost-Income-Ratio, ROTCE, P/TBV & Kreditrisikovorsorge) — regulatorische CET1-Quote nur für FDIC-US-Banken verfügbar.'
                      : archId === 'FINANCIAL' && f?.bankCet1RatioPct != null
                      ? 'FDIC-Bankdaten aktiv (CET1-Quote, Nettozinsmarge & NPL).'
                      : arch.dataGapCaveat}
                  </span>
                </div>
              )}
          </div>
          )}

          {/* 2. Embedded Technical Chart: Price + SMA 50 + SMA 200 (Overview tab) */}
          {sheetTab === 'overview' && t.chartSeries.length > 5 && (
            <div className="rounded-2xl bg-slate-900/80 border border-slate-800/80 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                  Charttechnik (letzte 1,5 Jahre)
                  <InfoTip
                    title="Gleitende Durchschnitte, Zoom & Log-Skala"
                    body="Die SMA 50 (gelb) zeigt den mittelfristigen Trend, die SMA 200 (violett gestrichelt) den langfristigen Bullen-/Bärenmarkt-Filter. Nutze den Zeitachsen-Regler, Zoom +/− oder „Log“ bei starken Kursausschlägen/Splits — die Y-Achse skaliert automatisch neu auf den sichtbaren Ausschnitt."
                    tip="Rücksetzer an die SMA 50 oder SMA 200 in einem übergeordneten Aufwärtstrend bieten oft das beste Chance-Risiko-Verhältnis."
                  />
                </span>
                <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-0.5 bg-sky-400" /> Kurs
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-0.5 bg-amber-400" /> SMA 50
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-0.5 bg-violet-400" /> SMA 200
                  </span>
                  <ChartZoomToolbar zoom={techChartZoom} compact />
                </div>
              </div>
              <ZoomableChartBox zoom={techChartZoom} className="h-48 sm:h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={techChartZoom.slicedData}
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
                      scale={techChartZoom.yScale}
                      domain={techChartZoom.yDomain}
                      allowDataOverflow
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
              </ZoomableChartBox>
              <ChartRangeSlider zoom={techChartZoom} data={t.chartSeries} />
            </div>
          )}

          {/* 3. Deep Metrics Grid: Valuation, Quality/Growth, Technicals, Wall Street & Depot-Fit (Fundamental tab) */}
          {sheetTab === 'fundamental' && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-end gap-2 text-[10px] text-slate-400 px-1">
              <span>Schwach</span>
              <span
                className="inline-block w-20 h-1.5 rounded-full"
                style={{
                  background:
                    'linear-gradient(90deg, hsl(0,88%,68%) 0%, hsl(46,94%,63%) 50%, hsl(154,72%,56%) 100%)',
                }}
              />
              <span>Stark</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {/* Valuation & Quality */}
              <div className="rounded-xl bg-slate-900/80 border border-slate-800/80 p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-indigo-300">
                  <span>Bewertung, Qualität &amp; Wachstum</span>
                  <InfoTip
                    title="Fundamentale Kennzahlen"
                    body="Zeigt die wichtigsten Kennzahlen aus Bilanz, GuV und Cashflow-Rechnung der Primärnotierung. Die Farben zeigen fließend von Rot (schwach/teuer) über Gelb (mittel) bis Grün (stark/günstig). Tippe auf das i-Symbol für Definition und Richtwerte."
                  />
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 tabular-nums">
                  <MetricLine
                    label="Marktkapitalisierung"
                    value={fmtMarketCap(f?.marketCap, f?.currency || ccy)}
                    info={{
                      title: 'Marktkapitalisierung',
                      body: 'Gesamtwert aller ausgegebenen Aktien an der Börse (bzw. Fondsvolumen AUM bei ETFs). Large Caps (> 10 Mrd.) sind meist stabiler als Small Caps.',
                    }}
                  />
                  <MetricLine
                    label="KGV (TTM)"
                    value={
                      <ColoredVal
                        text={f?.peTtm != null ? `${fmtNum(f.peTtm, 1)}x` : '–'}
                        score={scorePe(f?.peTtm, ev.isEtf, archId)}
                      />
                    }
                    info={{
                      title: 'Kurs-Gewinn-Verhältnis (KGV / P/E TTM)',
                      body: 'Verhältnis von aktuellem Aktienkurs zum Gewinn pro Aktie der letzten 12 Monate (Trailing Twelve Months). Die Farbskala passt sich automatisch an den Bewertungs-Archetyp an (z. B. enger bei Banken, Zyklus-Hoch-Dämpfer bei Zyklikern).',
                      formula: 'Aktienkurs ÷ Gewinn je Aktie (TTM)',
                      tip: 'Günstig (grün): < 10x Finanzen, < 16x Standard/Compounder, < 28x High-Growth. Teuer (rot): > 22x Finanzen, > 50x Standard oder negativ (Verlust).',
                    }}
                  />
                  <MetricLine
                    label={`PEG-Ratio${!isMetricApplicable(archId, 'pegRatio') && !ev.isEtf ? ' (n/a)' : ' (GARP)'}`}
                    value={
                      <ColoredVal
                        text={fmtNum(f?.pegRatio, 2)}
                        score={scorePeg(f?.pegRatio, archId)}
                        className={!isMetricApplicable(archId, 'pegRatio') ? 'text-slate-500 font-normal' : undefined}
                      />
                    }
                    info={{
                      title: 'PEG-Ratio (Price/Earnings-to-Growth)',
                      body: 'Setzt das KGV ins Verhältnis zum Gewinnwachstum (GARP). Bei Zyklikern, Versorgern/REITs und ETFs strukturell nicht aussagekräftig und daher neutral gestellt.',
                      formula: 'KGV ÷ jährliches EPS-Wachstum (%)',
                      tip: 'Günstig (grün): < 1,2 (Wachstum attraktiv bepreist). Fair (gelb): 1,5–2,0. Teuer (rot): > 2,5 oder negativ.',
                    }}
                  />
                  <MetricLine
                    label={`EV / EBITDA${!isMetricApplicable(archId, 'evToEbitda') && !ev.isEtf ? ' (n/a)' : ''}`}
                    value={
                      <ColoredVal
                        text={f?.evToEbitda != null ? `${fmtNum(f.evToEbitda, 1)}x` : '–'}
                        score={scoreEvEbitda(f?.evToEbitda, archId)}
                        className={!isMetricApplicable(archId, 'evToEbitda') ? 'text-slate-500 font-normal' : undefined}
                      />
                    }
                    info={{
                      title: 'Enterprise Value / EBITDA',
                      body: 'Unternehmenswert (inkl. Schulden minus Cash) geteilt durch das operative Ergebnis vor Zinsen, Steuern und Abschreibungen. Bei Banken/Versicherern bilanziell nicht anwendbar (neutral).',
                      tip: 'Günstig (grün): < 10x (Industrie/Zykliker) bzw. < 16x (Qualitäts-Compounder). Teuer (rot): > 28x.',
                    }}
                  />
                  <MetricLine
                    label={
                      archId === 'FINANCIAL' && ev.financialPbToJustified
                        ? `KUV (n/a) / KBV (fair ~${ev.financialPbToJustified.justifiedPb.toFixed(1)}x)`
                        : 'KUV (P/S) / KBV'
                    }
                    value={
                      <MetricPair
                        aText={fmtNum(f?.psRatio, 1, 'x')}
                        aScore={scorePs(f?.psRatio, archId, f?.revenueGrowthYoYPct)}
                        bText={fmtNum(f?.pbRatio, 1, 'x')}
                        bScore={scorePb(f?.pbRatio, archId, f?.roePct)}
                      />
                    }
                    info={{
                      title: 'KUV (Kurs-Umsatz) & KBV (Kurs-Buchwert)',
                      body: 'KUV ist primär für High-Growth/SaaS relevant (relativ zum Umsatzwachstum). KBV ist der zentrale Anker für Finanzwerte (relativ zum ROE bewertet), Zykliker und REITs/Versorger.',
                      tip: 'KUV: < 3x günstig (grün), > 12x teuer (rot, außer bei Hypergrowth). KBV bei Banken/Versicherern: unter dem fairen KBV (ROE ÷ Eigenkapitalkosten) = günstig (grün).',
                    }}
                  />
                  <MetricLine
                    label={`FCF-Rendite${!isMetricApplicable(archId, 'fcfYieldPct') && !ev.isEtf ? ' (n/a)' : ''}`}
                    value={
                      <ColoredVal
                        text={fmtNum(f?.fcfYieldPct, 1, ' %')}
                        score={scoreFcfYield(f?.fcfYieldPct, archId)}
                        className={!isMetricApplicable(archId, 'fcfYieldPct') ? 'text-slate-500 font-normal' : undefined}
                      />
                    }
                    info={{
                      title: 'Free-Cashflow-Rendite (FCF Yield)',
                      body: 'Frei verfügbarer Cashflow der letzten 12 Monate geteilt durch die Marktkapitalisierung. Bei Banken/Versicherern wegen operativer Einlagen-/Prämienflüsse nicht anwendbar.',
                      formula: 'Free Cash Flow (TTM) ÷ Marktkapitalisierung',
                      tip: 'Stark (grün): > 5 % (attraktive freie Cash-Generierung). Mittel (gelb): 2–4 %. Schwach (rot): < 1 % oder negativ.',
                    }}
                  />
                  <MetricLine
                    label={archId === 'FINANCIAL' ? 'ROIC (n/a) / ROE' : 'ROIC / ROE'}
                    value={
                      <MetricPair
                        aText={fmtNum(f?.roicPct, 1, '%')}
                        aScore={scoreRoic(f?.roicPct, archId)}
                        bText={fmtNum(f?.roePct, 1, '%')}
                        bScore={scoreRoe(f?.roePct, archId)}
                      />
                    }
                    info={{
                      title: 'ROIC & ROE (Kapitalrenditen)',
                      body: 'ROIC misst die Verzinsung des gesamten eingesetzten Kapitals (zentral für Compounder & Industrie). Bei Banken & Versicherern ist stattdessen die Eigenkapitalrendite (ROE) der maßgebliche Qualitäts-Anker.',
                      tip: 'Stark (grün): ROIC > 15 % bzw. ROE > 15 % (starkes Geschäftsmodell/Moat). Mittel (gelb): 8–12 %. Schwach (rot): < 6 % oder negativ.',
                    }}
                  />
                  <MetricLine
                    label={
                      !isMetricApplicable(archId, 'grossMarginPct') && !ev.isEtf
                        ? 'Brutto (n/a) / Op. Marge'
                        : 'Brutto- / Op. Marge'
                    }
                    value={
                      <MetricPair
                        aText={fmtNum(f?.grossMarginPct, 1, '%')}
                        aScore={scoreGrossMargin(f?.grossMarginPct, archId)}
                        bText={fmtNum(f?.operatingMarginPct, 1, '%')}
                        bScore={scoreOperatingMargin(f?.operatingMarginPct, archId)}
                      />
                    }
                    info={{
                      title: 'Bruttomarge & Operative Marge',
                      body: 'Schwellenwerte passen sich automatisch an die Branche an (z. B. > 65 % bei Software vs. 20–40 % bei Zyklikern; bei Finanzwerten nicht anwendbar).',
                      tip: 'Stark (grün): Bruttomarge > 60 % (Tech) bzw. > 35 % (Industrie) und Op. Marge > 20 %. Schwach (rot): Op. Marge < 5 % oder negativ.',
                    }}
                  />
                  <MetricLine
                    label={
                      archId === 'HIGH_GROWTH_TECH'
                        ? 'FCF-Marge / Rule of 40'
                        : 'FCF-Marge / R40 (n/a)'
                    }
                    value={
                      <MetricPair
                        aText={fmtNum(f?.fcfMarginPct, 1, '%')}
                        aScore={scoreFcfMargin(f?.fcfMarginPct, archId)}
                        bText={ev.ruleOf40 != null ? ev.ruleOf40.toFixed(0) : '–'}
                        bScore={scoreRuleOf40(ev.ruleOf40, archId)}
                      />
                    }
                    info={{
                      title: 'FCF-Marge & Rule of 40',
                      body: 'Die Rule of 40 (Umsatzwachstum % + FCF-Marge %) wird ausschließlich für High-Growth-/SaaS-Aktien berechnet und bewertet — nicht für Banken, Versicherer, Versorger oder Zykliker.',
                      formula: 'Rule of 40 = Umsatzwachstum YoY (%) + FCF-Marge (%)',
                      tip: 'FCF-Marge: > 20 % stark (grün), < 5 % schwach (rot). Rule of 40: ≥ 40 hervorragend (grün), 25–39 solide (gelb), < 20 schwach (rot).',
                    }}
                  />
                  <MetricLine
                    label="Umsatz / EPS YoY"
                    value={
                      <MetricPair
                        aText={f?.revenueGrowthYoYPct != null ? formatPercent(f.revenueGrowthYoYPct) : '–'}
                        aScore={scoreRevenueGrowth(f?.revenueGrowthYoYPct, archId)}
                        bText={f?.epsGrowthYoYPct != null ? formatPercent(f.epsGrowthYoYPct) : '–'}
                        bScore={scoreEpsGrowth(f?.epsGrowthYoYPct, archId)}
                      />
                    }
                    info={{
                      title: 'Umsatz- & Gewinnwachstum (YoY)',
                      body: 'Veränderung von Jahresumsatz und verwässertem EPS (TTM). Reife Branchen (Finanzen, Versorger, Defensiv) werden nicht für moderates 4–10%-Wachstum abgestraft; Zykliker-Spitzen (> 65 %) werden gedämpft.',
                      tip: 'Stark (grün): > +12 % Umsatz- bzw. > +15 % EPS-Wachstum. Schwach (rot): schrumpfend (< 0 %).',
                    }}
                  />
                  <MetricLine
                    label={
                      !isMetricApplicable(archId, 'debtToEquity') && !ev.isEtf
                        ? 'Debt/Eq. / Cur. (n/a)'
                        : !isMetricApplicable(archId, 'currentRatio') && !ev.isEtf
                        ? 'Debt/Eq. / Cur. (n/a)'
                        : 'Debt/Equity / Cur. Ratio'
                    }
                    value={
                      <MetricPair
                        aText={fmtNum(f?.debtToEquity, 2)}
                        aScore={scoreDebtToEquity(f?.debtToEquity, archId)}
                        bText={fmtNum(f?.currentRatio, 2)}
                        bScore={scoreCurrentRatio(f?.currentRatio, archId)}
                      />
                    }
                    info={{
                      title: 'Verschuldungsgrad & Liquidität',
                      body: 'Bei Banken & Versicherern sind Debt/Equity und Current Ratio wegen Kundeneinlagen/Rückstellungen nicht anwendbar (neutral). Bei Versorgern & REITs ist höheres D/E (0,8–2,0) strukturell normal.',
                      tip: 'Debt/Equity: < 0,6 konservativ (grün), > 2,0 hoch (rot). Current Ratio: > 1,5 komfortabel (grün), < 1,0 angespannt (rot).',
                    }}
                  />
                  <MetricLine
                    label={ev.isEtf ? 'ETF TER / Dividende' : 'Dividendenrendite'}
                    value={
                      ev.isEtf ? (
                        <MetricPair
                          aText={fmtNum(f?.terPct, 2, ' %')}
                          aScore={scoreTer(f?.terPct)}
                          bText={fmtNum(f?.dividendYieldPct, 2, ' %')}
                          bScore={scoreDividendYield(f?.dividendYieldPct, archId)}
                        />
                      ) : (
                        <ColoredVal
                          text={fmtNum(f?.dividendYieldPct, 2, ' %')}
                          score={scoreDividendYield(f?.dividendYieldPct, archId)}
                        />
                      )
                    }
                    info={{
                      title: ev.isEtf ? 'ETF TER & Ausschüttungsrendite' : 'Dividendenrendite',
                      body: ev.isEtf
                        ? 'TER (Total Expense Ratio) sind die laufenden jährlichen Fondskosten; daneben die aktuelle Ausschüttungsrendite.'
                        : 'Aktuelle jährliche Dividende im Verhältnis zum Aktienkurs. Primäre Kennzahl bei Finanzwerten, Versorgern/REITs und Defensivtiteln; bei Wachstumsaktien neutral.',
                      tip: ev.isEtf
                        ? 'TER: ≤ 0,20 % sehr günstig (grün), 0,25–0,45 % mittel (gelb), > 0,60 % teuer (rot).'
                        : 'Bei Dividendentiteln sind 2,5–6,0 % attraktiv (grün); extrem hohe Renditen (> 9 %) können auf eine drohende Dividendenkürzung hindeuten.',
                    }}
                  />
                  {!ev.isEtf && (f?.evToSalesForward != null || f?.revenueGrowthForwardPct != null) && (
                    <MetricLine
                      label="Fwd EV/Sales / Umsatz"
                      value={
                        <MetricPair
                          aText={f?.evToSalesForward != null ? `${fmtNum(f.evToSalesForward, 1)}x` : '–'}
                          aScore={scoreEvToSales(f?.evToSalesForward, archId)}
                          bText={
                            f?.revenueGrowthForwardPct != null
                              ? formatPercent(f.revenueGrowthForwardPct)
                              : '–'
                          }
                          bScore={scoreRevenueGrowth(f?.revenueGrowthForwardPct, archId)}
                        />
                      }
                      info={{
                        title: 'Forward EV/Sales & Forward-Umsatzwachstum (FY+1)',
                        body: 'Unternehmenswert geteilt durch den erwarteten Jahresumsatz des nächsten Geschäftsjahres (FY+1) sowie das implizite Forward-Umsatzwachstum laut Analystenkonsens.',
                        tip: 'Gut (grün): Fwd EV/Sales < 4x (High-Growth) bzw. < 2x (Standard) bei zweistelligem Forward-Umsatzwachstum. Teuer (rot): > 15x EV/Sales ohne entsprechendes Hypergrowth.',
                      }}
                    />
                  )}
                  {!ev.isEtf && f?.rndToRevenuePct != null && (
                    <MetricLine
                      label="F&E-Quote (R&D)"
                      value={
                        <ColoredVal
                          text={`${fmtNum(f.rndToRevenuePct, 1)} %`}
                          score={scoreRndToRevenue(f.rndToRevenuePct, archId)}
                        />
                      }
                      info={{
                        title: 'Forschungs- & Entwicklungsquote (R&D % vom Umsatz)',
                        body: 'Anteil des Umsatzes, der direkt in Forschung & Entwicklung reinvestiert wird.',
                        tip: 'Bei Tech, Halbleitern & Pharma sind 15–30 % ein starker Burggraben- & Innovations-Indikator (grün); < 2 % deutet auf geringe F&E-Intensität hin.',
                      }}
                    />
                  )}
                  {!ev.isEtf &&
                    archId === 'FINANCIAL' &&
                    (f?.bankCet1RatioPct != null || f?.bankNetInterestMarginPct != null || f?.bankNplRatioPct != null) && (
                      <MetricLine
                        label="FDIC Bank: CET1 / NIM / NPL"
                        value={
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <ColoredVal
                              text={f?.bankCet1RatioPct != null ? `${fmtNum(f.bankCet1RatioPct, 1)}%` : '–'}
                              score={scoreBankCet1(f?.bankCet1RatioPct)}
                            />
                            <span className="text-slate-600">/</span>
                            <ColoredVal
                              text={
                                f?.bankNetInterestMarginPct != null
                                  ? `${fmtNum(f.bankNetInterestMarginPct, 2)}%`
                                  : '–'
                              }
                              score={scoreBankNim(f?.bankNetInterestMarginPct)}
                            />
                            <span className="text-slate-600">/</span>
                            <ColoredVal
                              text={f?.bankNplRatioPct != null ? `${fmtNum(f.bankNplRatioPct, 2)}%` : '–'}
                              score={scoreBankNpl(f?.bankNplRatioPct)}
                            />
                          </span>
                        }
                        info={{
                          title: 'Offizielle US-FDIC Bank-Kernquoten (Call Report)',
                          body: 'Harte Kernkapitalquote (CET1), Nettozinsmarge (NIM) und notleidende Kredite (NPL % vom Kreditbuch) der US-Banktochter laut offizieller FDIC-Aufsichtsmeldung.',
                          tip: 'Stark (grün): CET1 ≥ 13 %, NIM ≥ 2,8 %, NPL ≤ 0,8 %. Warnsignal (rot): CET1 < 9,5 % (Red Flag) oder NPL ≥ 2,5 %.',
                        }}
                      />
                    )}
                  {!ev.isEtf &&
                    archId === 'FINANCIAL' &&
                    (f?.bankEfficiencyRatioPct != null || f?.bankRotcePct != null || f?.bankLoanLossProvisionPct != null) && (
                      <MetricLine
                        label="SEC Bank: CIR / ROTCE / Risikovors."
                        value={
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <ColoredVal
                              text={f?.bankEfficiencyRatioPct != null ? `${fmtNum(f.bankEfficiencyRatioPct, 1)}%` : '–'}
                              score={scoreBankEfficiencyRatio(f?.bankEfficiencyRatioPct)}
                            />
                            <span className="text-slate-600">/</span>
                            <ColoredVal
                              text={f?.bankRotcePct != null ? `${fmtNum(f.bankRotcePct, 1)}%` : '–'}
                              score={scoreBankRotce(f?.bankRotcePct)}
                            />
                            <span className="text-slate-600">/</span>
                            <ColoredVal
                              text={f?.bankLoanLossProvisionPct != null ? `${fmtNum(f.bankLoanLossProvisionPct, 1)}%` : '–'}
                              score={scoreBankLoanLossProvision(f?.bankLoanLossProvisionPct)}
                            />
                          </span>
                        }
                        info={{
                          title: 'SEC EDGAR Bank-Kennzahlen (10-K/10-Q)',
                          body: 'Cost-Income-Ratio (CIR = Verwaltungsaufwand ÷ Nettoerträge), ROTCE (Eigenkapitalrendite auf materielles Eigenkapital ohne Goodwill) und Kreditrisikovorsorge in % der Nettoerträge.',
                          tip: 'Gut (grün): CIR ≤ 55 %, ROTCE ≥ 16 %, Risikovorsorge ≤ 8 %. Warnsignal (rot): CIR ≥ 72 %, ROTCE < 8 % oder Risikovorsorge ≥ 22 %.',
                        }}
                      />
                    )}
                  {!ev.isEtf &&
                    (f?.saasRpoUsd != null || f?.saasRpoGrowthYoYPct != null || f?.saasDeferredRevGrowthYoYPct != null) && (
                      <MetricLine
                        label="SEC SaaS: RPO / RPO YoY / Def.Rev"
                        value={
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <span className="text-slate-200">
                              {f?.saasRpoUsd != null ? fmtMarketCap(f.saasRpoUsd, 'USD') : '–'}
                            </span>
                            <span className="text-slate-600">/</span>
                            <ColoredVal
                              text={f?.saasRpoGrowthYoYPct != null ? formatPercent(f.saasRpoGrowthYoYPct) : '–'}
                              score={scoreRevenueGrowth(f?.saasRpoGrowthYoYPct, archId)}
                            />
                            <span className="text-slate-600">/</span>
                            <ColoredVal
                              text={
                                f?.saasDeferredRevGrowthYoYPct != null
                                  ? formatPercent(f.saasDeferredRevGrowthYoYPct)
                                  : '–'
                              }
                              score={scoreRevenueGrowth(f?.saasDeferredRevGrowthYoYPct, archId)}
                            />
                          </span>
                        }
                        info={{
                          title: 'SEC EDGAR (ASC 606): RPO-Auftragsbestand & Deferred Revenue',
                          body: 'Remaining Performance Obligations (RPO) sind vertraglich gesicherte, noch nicht als Umsatz verbuchte Kundenverträge; Deferred Revenue sind bereits bezahlte Abo-Vorauszahlungen. Beide sind wichtige Frühindikatoren für künftiges SaaS-Wachstum.',
                          tip: 'Stark (grün): RPO-Wachstum ≥ +20 % YoY (ideal: schneller als aktuelles Umsatzwachstum). Warnsignal (rot): RPO-Wachstum < +5 % oder negativ.',
                        }}
                      />
                    )}
                  {!ev.isEtf && (f?.sbcPctOfRevenue != null || f?.shareDilutionYoYPct != null) && (
                    <MetricLine
                      label="SBC / FCF ex SBC / Akt. YoY"
                      value={
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <span
                            className={
                              (f?.sbcPctOfRevenue ?? 0) >= 20
                                ? 'text-rose-400'
                                : (f?.sbcPctOfRevenue ?? 0) >= 10
                                ? 'text-amber-300'
                                : 'text-emerald-400'
                            }
                          >
                            {f?.sbcPctOfRevenue != null ? `${fmtNum(f.sbcPctOfRevenue, 1)}%` : '–'}
                          </span>
                          <span className="text-slate-600">/</span>
                          <span
                            className={
                              (f?.fcfMarginExSbcPct ?? 0) < 0 ? 'text-rose-400' : 'text-emerald-400'
                            }
                          >
                            {f?.fcfMarginExSbcPct != null ? `${fmtNum(f.fcfMarginExSbcPct, 1)}%` : '–'}
                          </span>
                          <span className="text-slate-600">/</span>
                          <span
                            className={
                              (f?.shareDilutionYoYPct ?? 0) >= 3
                                ? 'text-rose-400'
                                : (f?.shareDilutionYoYPct ?? 0) < 0
                                ? 'text-emerald-400'
                                : 'text-slate-300'
                            }
                          >
                            {f?.shareDilutionYoYPct != null
                              ? formatPercent(f.shareDilutionYoYPct)
                              : '–'}
                          </span>
                        </span>
                      }
                      info={{
                        title: 'SEC EDGAR: Stock-Based Compensation & Verwässerung',
                        body: 'Offizielle US-GAAP-Daten (10-K/10-Q): SBC in % vom Umsatz, reale FCF-Marge nach Abzug von SBC (Owner Earnings) und jährliche Veränderung der Aktienanzahl (+ = Verwässerung, − = Aktienrückkäufe).',
                        tip: 'Gut (grün): SBC < 10 % vom Umsatz, positive FCF-Marge ex SBC und sinkende Aktienanzahl (Rückkäufe < 0 %). Warnsignal (rot): SBC ≥ 20 %, negativer FCF nach SBC oder ≥ +3 % Verwässerung pro Jahr.',
                      }}
                    />
                  )}
                </div>
              </div>

              {/* Technicals, Analysts & Portfolio Fit */}
              <div className="rounded-xl bg-slate-900/80 border border-slate-800/80 p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-300">
                  <span>Technik, Momentum, Analysten &amp; Depot-Fit</span>
                  <InfoTip
                    title="Charttechnik, Marktkonsens & Depot-Integration"
                    body="Alle technischen Werte, die Korrelation und die empfohlene Positionsgröße werden direkt aus deinen aktuellen Kursen und deinem realen Depot berechnet — bei jedem Klick auf „Kurse“ live aktualisiert."
                  />
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 tabular-nums">
                  <MetricLine
                    label="SMA 20 / SMA 50"
                    value={
                      <MetricPair
                        aText={t.distSma20Pct != null ? formatPercent(t.distSma20Pct) : '–'}
                        aScore={scoreSmaDist(t.distSma20Pct, 20)}
                        bText={t.distSma50Pct != null ? formatPercent(t.distSma50Pct) : '–'}
                        bScore={scoreSmaDist(t.distSma50Pct, 50)}
                      />
                    }
                    info={{
                      title: 'Abstand zu SMA 20 & SMA 50',
                      body: 'Prozentualer Abstand des aktuellen Kurses zur 20-Tage- (kurzfristig) bzw. 50-Tage-Durchschnittslinie (mittelfristig).',
                      tip: 'Leicht negative Werte (-2 % bis -6 %) bei positivem SMA-200-Abstand sind oft gute Pullback-Einstiege.',
                    }}
                  />
                  <MetricLine
                    label="SMA 200 / Cross"
                    value={
                      <span className="inline-flex items-center gap-1">
                        <ColoredVal
                          text={t.distSma200Pct != null ? formatPercent(t.distSma200Pct) : '–'}
                          score={scoreSmaDist(t.distSma200Pct, 200)}
                        />
                        <span className="text-slate-500">·</span>
                        <ColoredVal
                          text={t.goldenCross == null ? '–' : t.goldenCross ? 'Golden' : 'Death'}
                          score={t.goldenCross == null ? null : t.goldenCross ? 1 : 0.05}
                        />
                      </span>
                    }
                    info={{
                      title: '200-Tage-Linie & Golden/Death Cross',
                      body: 'Über der SMA 200 gilt der langfristige Trend als intakt. „Golden“ bedeutet SMA 50 > SMA 200 (Aufwärtstrend), „Death“ bedeutet SMA 50 < SMA 200 (Abwärtstrend).',
                      tip: 'Gut (grün): Kurs 0 % bis +15 % über SMA 200 + Golden Cross. Vorsicht (rot): deutlich unter SMA 200 + Death Cross.',
                    }}
                  />
                  <MetricLine
                    label="RSI-14 / Bollinger %B"
                    value={
                      <MetricPair
                        aText={t.rsi14 != null ? t.rsi14.toFixed(0) : '–'}
                        aScore={scoreRsi14(t.rsi14)}
                        bText={t.bbPercentB != null ? `${Math.round(t.bbPercentB * 100)} %` : '–'}
                        bScore={scoreBollingerPctB(t.bbPercentB)}
                      />
                    }
                    info={{
                      title: 'Wilder RSI-14 & Bollinger %B',
                      body: 'RSI-14 misst Überkauftheit (> 70) bzw. Überverkauftheit (< 30) der letzten 14 Handelstage. Bollinger %B zeigt die Lage innerhalb der 20-Tage-±2σ-Bänder (0 % = unteres Band, 100 % = oberes Band).',
                      tip: 'Attraktiv (grün): RSI 30–50 und Bollinger %B < 30 % (kein Überhitzungsrisiko). Überkauft (rot): RSI > 70 / %B > 95 %.',
                    }}
                  />
                  <MetricLine
                    label="MACD-Histogramm"
                    value={
                      <ColoredVal
                        text={
                          t.macdHistogram != null
                            ? `${t.macdHistogram >= 0 ? '+' : ''}${t.macdHistogram.toFixed(2)} (${
                                t.macdHistogram >= 0 ? 'Bull' : 'Bear'
                              })`
                            : '–'
                        }
                        score={scoreMacdHist(t.macdHistogram)}
                      />
                    }
                    info={{
                      title: 'MACD-Histogramm (12, 26, 9)',
                      body: 'Differenz zwischen der MACD-Linie (EMA 12 − EMA 26) und ihrer 9-Tage-Signallinie. Positive Werte („Bull“) zeigen zunehmendes Aufwärtsmomentum, negative („Bear“) Abwärtsdruck.',
                      tip: 'Grün (Bull, > 0): kurzfristiges Momentum dreht nach oben. Rot (Bear, < 0): Abwärtsdruck dominiert.',
                    }}
                  />
                  <MetricLine
                    label="Momentum 1M / 3M"
                    value={
                      <MetricPair
                        aText={t.ret1MPct != null ? formatPercent(t.ret1MPct) : '–'}
                        aScore={scoreMomentum(t.ret1MPct, '1M')}
                        bText={t.ret3MPct != null ? formatPercent(t.ret3MPct) : '–'}
                        bScore={scoreMomentum(t.ret3MPct, '3M')}
                      />
                    }
                    info={{
                      title: 'Kurz- & Mittelfrist-Momentum',
                      body: 'Reine Kursentwicklung über den letzten Monat (30 Tage) und das letzte Quartal (91 Tage) auf Basis deiner Kurshistorie.',
                      tip: 'Stark (grün): +5 % bis +18 % stetiges Momentum. Schwach (rot): < −12 % deutlicher Rücksetzer.',
                    }}
                  />
                  <MetricLine
                    label="12-1M Mom. / Rel. Stärke"
                    value={
                      <MetricPair
                        aText={t.momentum12Ex1Pct != null ? formatPercent(t.momentum12Ex1Pct) : '–'}
                        aScore={scoreMomentum(t.momentum12Ex1Pct, '12M')}
                        bText={t.relStrength12MPct != null ? formatPercent(t.relStrength12MPct) : '–'}
                        bScore={scoreRelStrength(t.relStrength12MPct)}
                      />
                    }
                    info={{
                      title: '12-1M Momentum & Relative Stärke',
                      body: 'Das akademische 12-1M-Momentum (Jegadeesh & Titman) misst die Rendite von vor 12 Monaten bis vor 1 Monat (klammert kurzfristige 1M-Gegenbewegungen aus). Relative Stärke = 12M-Rendite minus 1J-TTWROR deines Depots.',
                      tip: 'Stark (grün): 12-1M > +15 % und positive Relative Stärke (> 0 % = Outperformance gegenüber deinem Depot). Schwach (rot): beides deutlich negativ.',
                    }}
                  />
                  <MetricLine
                    label="52W-Abstand / ATH-DD"
                    value={
                      <MetricPair
                        aText={
                          t.drawdownFrom52wHighPct != null ? formatPercent(t.drawdownFrom52wHighPct) : '–'
                        }
                        aScore={scoreDrawdown(t.drawdownFrom52wHighPct)}
                        bText={t.drawdownFromAthPct != null ? formatPercent(t.drawdownFromAthPct) : '–'}
                        bScore={scoreDrawdown(t.drawdownFromAthPct)}
                      />
                    }
                    info={{
                      title: 'Abstand zum 52-Wochen-Hoch & Allzeithoch',
                      body: 'Zeigt, wie viel Prozent der Kurs aktuell unter seinem 52-Wochen-Hoch bzw. unter dem höchsten Kurs deiner gespeicherten Historie (ATH) liegt.',
                      tip: 'Intakter Trend (grün): 0 % bis −15 % vom Hoch. Warnzeichen (rot): > −35 % unter dem Hoch — vor Nachkauf Fundamentaldaten & Trendbruch prüfen.',
                    }}
                  />
                  <MetricLine
                    label="Vola 1J / Sharpe / Beta"
                    value={
                      <span className="inline-flex items-center gap-1">
                        <ColoredVal
                          text={fmtNum(t.vol1YPct, 0, '%')}
                          score={scoreVolatility1Y(t.vol1YPct)}
                        />
                        <span className="text-slate-600">/</span>
                        <ColoredVal
                          text={fmtNum(t.sharpe1Y, 2)}
                          score={scoreSharpe1Y(t.sharpe1Y)}
                        />
                        <span className="text-slate-600">/</span>
                        <ColoredVal text={fmtNum(f?.beta, 2)} score={scoreBeta(f?.beta)} />
                      </span>
                    }
                    info={{
                      title: 'Volatilität, Sharpe Ratio & Beta',
                      body: 'Vola 1J = annualisierte Kursschwankung p.a.; Sharpe 1J = Überrendite über 2,5 % risikofreiem Zins je Risikoeinheit; Beta = Schwankungshebel gegenüber dem Gesamtmarkt.',
                      tip: 'Gut (grün): Vola < 20 %, Sharpe > 1,0, Beta < 1,0. Hohes Risiko (rot): Vola > 45 %, Sharpe < 0 oder Beta > 1,8 (kleinere Positionsgröße wählen).',
                    }}
                  />
                  <MetricLine
                    label="Kursziel 12M Ø"
                    value={
                      f?.targetPrice1Y != null ? (
                        <span>
                          <span className="text-slate-200">
                            {f.targetPrice1Y.toFixed(2)} {f.currency}{' '}
                          </span>
                          <ColoredVal
                            text={`(${formatPercent(f.targetUpsidePct)})`}
                            score={scoreTargetUpside(f.targetUpsidePct)}
                          />
                        </span>
                      ) : (
                        '–'
                      )
                    }
                    info={{
                      title: 'Wall-Street-Konsenskursziel (12M)',
                      body: 'Durchschnittliches 12-Monats-Kursziel der deckenden Investmentbank-Analysten in der Heimatwährung der Aktie samt implizitem Aufwärtspotenzial.',
                      tip: 'Attraktiv (grün): > +15 % Upside. Neutral (gelb): 0 bis +12 %. Ausgereizt (rot): negatives Upside (Kurs liegt bereits über dem Konsensziel).',
                    }}
                  />
                  <MetricLine
                    label="Nächste Earnings"
                    value={
                      f?.nextEarningsDate ? (
                        <ColoredVal
                          text={`${formatShortDate(f.nextEarningsDate)}${
                            ev.daysToEarnings != null ? ` (${ev.daysToEarnings}T)` : ''
                          }`}
                          score={scoreDaysToEarnings(ev.daysToEarnings)}
                        />
                      ) : (
                        '–'
                      )
                    }
                    info={{
                      title: 'Nächster Quartalsbericht (Earnings)',
                      body: 'Erwartetes Datum der nächsten Quartalszahlen. Liegt der Termin innerhalb von 14 Tagen, warnt das System automatisch vor erhöhtem Gap-Risiko.',
                      tip: 'Entspannt (grün): > 30 Tage bis Zahlen. Erhöhtes Gap-Risiko (gelb/rot): ≤ 14 Tage — idealerweise keine Vollposition direkt vor dem Bericht eröffnen.',
                    }}
                  />
                  <MetricLine
                    label="Korrelation zum Depot"
                    value={
                      fit.portfolioCorrelation != null ? (
                        <ColoredVal
                          text={`${fit.portfolioCorrelation.toFixed(2)} (${
                            fit.portfolioCorrelation < 0.4
                              ? 'Diversifikator'
                              : fit.portfolioCorrelation > 0.75
                              ? 'Hoch'
                              : 'Moderat'
                          })`}
                          score={scoreCorrelation(fit.portfolioCorrelation)}
                        />
                      ) : (
                        '–'
                      )
                    }
                    info={{
                      title: 'Wochen-Korrelation zum bestehenden Depot',
                      body: 'Misst auf Basis wöchentlicher Log-Renditen (vermeidet Zeitzonen-Verzerrungen zwischen US- und Xetra-Schlusskursen!), wie stark dieser Titel im Gleichlauf mit deinem aktuellen Depot schwankt (-1 bis +1).',
                      tip: 'Unter 0,40 = echter Diversifikator; 0,40–0,75 = moderater Gleichlauf; über 0,75 = verstärkt bestehende Schwankungen.',
                    }}
                  />
                  <MetricLine
                    label="Zielgröße (Risk-Parity)"
                    value={
                      <span
                        className={
                          fit.recommendedWeightPct > 0 ? 'text-slate-200' : 'text-slate-400'
                        }
                      >
                        ~{fit.recommendedWeightPct.toFixed(1)} % (
                        {formatCurrency(fit.recommendedAmountEur, ccy, privacyMode, {
                          compact: true,
                        })}
                        )
                      </span>
                    }
                    info={{
                      title: 'Volatilitäts-adjustierte Zielgröße & Bestehendes Exposure',
                      body:
                        fit.totalExistingExposurePct >= 0.05
                          ? `Berechnet eine vernünftige Zielgewichtung nach dem Risk-Parity-Prinzip abzüglich deines bereits bestehenden Depot-Exposures von ${fit.totalExistingExposurePct.toFixed(
                              2
                            )} % (${formatCurrency(fit.totalExistingExposureEur, ccy, privacyMode, {
                              compact: true,
                            })}${
                              fit.indirectSources.length > 0
                                ? ` via ${fit.indirectSources.slice(0, 4).join(', ')}${
                                    fit.indirectSources.length > 4
                                      ? ` +${fit.indirectSources.length - 4} weitere`
                                      : ''
                                  }`
                                : ''
                            }).`
                          : 'Berechnet eine vernünftige Zielgewichtung nach dem Risk-Parity-Prinzip: Schwankungsstärkere Titel erhalten automatisch kleinere Zielgewichte als ruhige Titel; bereits vorhandenes Direkt-/ETF-Exposure wird angerechnet.',
                    }}
                  />
                </div>
                {fit.totalExistingExposurePct >= 0.05 && (
                  <div className="pt-1.5 border-t border-slate-800/60 text-[11px] text-sky-300/90 flex flex-wrap items-center justify-between gap-1">
                    <span>
                      Bereits im Depot:{' '}
                      <strong className="tabular-nums">
                        {fit.totalExistingExposurePct.toFixed(2)} % (
                        {formatCurrency(fit.totalExistingExposureEur, ccy, privacyMode, {
                          compact: true,
                        })}
                        )
                      </strong>
                      {fit.alreadyOwnedDirectPct >= 0.05 && fit.alreadyOwnedIndirectEtfPct >= 0.05
                        ? ` · Direkt ${fit.alreadyOwnedDirectPct.toFixed(1)} % + ETFs ${fit.alreadyOwnedIndirectEtfPct.toFixed(1)} %`
                        : fit.alreadyOwnedIndirectEtfPct >= 0.05
                        ? ' via ETFs'
                        : ' direkt'}
                    </span>
                    {fit.indirectSources.length > 0 && (
                      <span className="text-[10px] text-slate-400 truncate max-w-full">
                        {fit.indirectSources.slice(0, 3).join(', ')}
                        {fit.indirectSources.length > 3
                          ? ` +${fit.indirectSources.length - 3}`
                          : ''}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
          )}

          {/* 4. Bull Case vs. Bear Case (Thesis tab) */}
          {sheetTab === 'thesis' && (
          <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl bg-emerald-500/8 border border-emerald-500/25 p-3 space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-emerald-300">
                <TrendingUp className="w-3.5 h-3.5" />
                Bull Case (Was dafür spricht)
                <InfoTip
                  title="Bull Case (Kaufargumente)"
                  body="Automatisch aus den Live-Kennzahlen abgeleitete Stärken (z. B. hoher ROIC, günstiges PEG, erfüllte Rule of 40, starker Trend, positives Analystenziel oder niedriger Gleichlauf zum Depot)."
                />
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
                <InfoTip
                  title="Bear Case & Risiken"
                  body="Wesentliche Risikofaktoren und Warnsignale (z. B. fehlende Profitabilität, hohe Bewertung/Verschuldung, Abwärtstrend, überkaufter RSI, anstehende Earnings oder bereits vorhandenes ETF-Exposure)."
                />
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
              <InfoTip
                title="Einstiegs- & Tranchen-Strategie"
                body="Leitet aus Gesamturteil, RSI/SMA-Lage, Volatilität und Earnings-Kalender eine disziplinierte Umsetzungsstrategie ab (Limit-Zonen, Tranchen-Aufteilung und Risikobudget)."
              />
            </div>
            <p className="text-slate-200 leading-relaxed">{ev.entryStrategy}</p>
          </div>
          </>
          )}
      </div>
    </div>
  );

  if (isDesktopPane) {
    return panelContent;
  }

  return (
    <div
      className="lg:hidden fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end"
      onClick={onClose}
    >
      {panelContent}
    </div>
  );
}

function ColoredVal({
  text,
  score,
  className = '',
}: {
  text: string;
  score: number | null | undefined;
  className?: string;
}) {
  const isMissing = text === '–';
  const color = isMissing ? undefined : scoreToGradientColor(score);
  return (
    <span
      className={`${isMissing ? 'text-slate-500' : color ? '' : 'text-slate-200'} ${className}`}
      style={color ? { color } : undefined}
    >
      {text}
    </span>
  );
}

function MetricPair({
  aText,
  aScore,
  bText,
  bScore,
}: {
  aText: string;
  aScore: number | null | undefined;
  bText: string;
  bScore: number | null | undefined;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      <ColoredVal text={aText} score={aScore} />
      <span className="text-slate-600">/</span>
      <ColoredVal text={bText} score={bScore} />
    </span>
  );
}

function MetricLine({
  label,
  value,
  info,
}: {
  label: string;
  value: ReactNode;
  info?: InfoTipContent;
}) {
  return (
    <div className="flex flex-col py-0.5 border-b border-slate-800/50">
      <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
        <span className="truncate">{label}</span>
        {info && <InfoTip {...info} />}
      </span>
      <span className="text-xs font-semibold text-slate-200 truncate">{value}</span>
    </div>
  );
}
