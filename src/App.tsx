import { useCallback, useEffect, useState } from 'react';
import {
  TrendingUp,
  Briefcase,
  GitCompareArrows,
  BarChart3,
  PieChart,
  Coins,
  LayoutGrid,
  Eye,
  EyeOff,
  RefreshCw,
  FolderOpen,
  Loader2,
  Activity,
  RotateCcw,
  Binoculars,
  Sparkles,
  Newspaper,
  MoreHorizontal,
  X,
} from 'lucide-react';
import { parsePortfolioBinary } from './parser/portfolioParser';
import { buildPortfolioSnapshot } from './domain/engine';
import {
  applyLiveQuotesToPortfolio,
  fetchLiveQuotesForPortfolio,
  getPortfolioFingerprint,
  type LiveQuoteOverlay,
  type QuoteUpdateProgress,
} from './domain/quoteUpdater';
import type { PortfolioClient, PortfolioSnapshot, TimeRangeKey } from './domain/types';
import {
  loadCachedPortfolio,
  loadPref,
  saveCachedPortfolio,
  savePref,
  type CustomDashboardConfig,
} from './storage/db';
import {
  downloadDropboxFile,
  getSavedDropboxPath,
  handleDropboxAuthCallback,
  isDropboxConnected,
} from './storage/dropbox';
import { OverviewDashboard } from './dashboards/OverviewDashboard';
import { HoldingsDashboard } from './dashboards/HoldingsDashboard';
import { WatchlistDashboard } from './dashboards/WatchlistDashboard';
import { NewsDashboard } from './dashboards/NewsDashboard';
import { BenchmarkDashboard } from './dashboards/BenchmarkDashboard';
import { AnalyticsDashboard } from './dashboards/AnalyticsDashboard';
import { AllocationDashboard } from './dashboards/AllocationDashboard';
import { DividendsDashboard } from './dashboards/DividendsDashboard';
import { CustomDashboards, DEFAULT_CUSTOM_DASHBOARDS } from './dashboards/CustomDashboards';
import { ImportModal } from './components/ImportModal';
import { AiExportModal } from './components/AiExportModal';

type NavTab = 'overview' | 'holdings' | 'watchlist' | 'news' | 'benchmark' | 'analytics' | 'allocation' | 'dividends' | 'custom';

const NAV_ITEMS: Array<{ id: NavTab; label: string; shortLabel: string; icon: typeof TrendingUp; mobileBottom?: boolean }> = [
  { id: 'overview', label: 'Übersicht', shortLabel: 'Start', icon: TrendingUp, mobileBottom: true },
  { id: 'holdings', label: 'Holdings', shortLabel: 'Depot', icon: Briefcase, mobileBottom: true },
  { id: 'watchlist', label: 'Research', shortLabel: 'Research', icon: Binoculars, mobileBottom: true },
  { id: 'news', label: 'News', shortLabel: 'News', icon: Newspaper, mobileBottom: true },
  { id: 'benchmark', label: 'ETF-Vergleich', shortLabel: 'Vergleich', icon: GitCompareArrows, mobileBottom: false },
  { id: 'analytics', label: 'Analyse', shortLabel: 'Analyse', icon: BarChart3, mobileBottom: false },
  { id: 'allocation', label: 'Allokation', shortLabel: 'Allokation', icon: PieChart, mobileBottom: false },
  { id: 'dividends', label: 'Dividenden', shortLabel: 'Dividenden', icon: Coins, mobileBottom: false },
  { id: 'custom', label: 'Dashboards', shortLabel: 'Dashboards', icon: LayoutGrid, mobileBottom: false },
];

const LIVE_QUOTES_KEY = 'live_quotes_overlay_v1';

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [researchFocusUuid, setResearchFocusUuid] = useState<string | null>(null);
  const [range, setRange] = useState<TimeRangeKey>('1Y');
  const [privacyMode, setPrivacyMode] = useState(false);

  const [baseClient, setBaseClient] = useState<PortfolioClient | null>(null);
  const [quoteOverlay, setQuoteOverlay] = useState<LiveQuoteOverlay | null>(null);
  const [updatingQuotes, setUpdatingQuotes] = useState(false);
  const [quoteProgress, setQuoteProgress] = useState<QuoteUpdateProgress | null>(null);

  const [snapshot, setSnapshot] = useState<PortfolioSnapshot | null>(null);
  const [meta, setMeta] = useState<{
    fileName: string;
    source: 'local' | 'dropbox' | 'dev';
    dropboxPath?: string;
    updatedAt: number;
  } | null>(null);

  const [booting, setBooting] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [aiExportOpen, setAiExportOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [customDashboards, setCustomDashboards] = useState<CustomDashboardConfig[]>(
    DEFAULT_CUSTOM_DASHBOARDS
  );

  const loadFromBuffer = useCallback(
    async (
      buffer: ArrayBuffer,
      fileName: string,
      source: 'local' | 'dropbox' | 'dev',
      dropboxPath?: string
    ) => {
      const client = parsePortfolioBinary(buffer);
      const fingerprint = getPortfolioFingerprint(client, fileName);
      // Only reuse a saved live quote overlay if the loaded file snapshot is identical
      const savedOverlay = await loadPref<LiveQuoteOverlay | null>(LIVE_QUOTES_KEY, null);
      const activeOverlay =
        savedOverlay && savedOverlay.fileFingerprint === fingerprint ? savedOverlay : null;
      if (!activeOverlay && savedOverlay) {
        await savePref(LIVE_QUOTES_KEY, null);
      }

      const effectiveClient = applyLiveQuotesToPortfolio(client, activeOverlay);
      const snap = buildPortfolioSnapshot(effectiveClient);
      const updatedAt = Date.now();
      setBaseClient(client);
      setQuoteOverlay(activeOverlay);
      setSnapshot(snap);
      setMeta({ fileName, source, dropboxPath, updatedAt });
      setSyncError(null);
      await saveCachedPortfolio({ fileName, source, dropboxPath, updatedAt, buffer });
    },
    []
  );

  // Initial boot: handle Dropbox OAuth callback + load cached portfolio & preferences from IndexedDB
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [handledAuth, cached, savedCustom, savedPrivacy, savedOverlay] = await Promise.all([
          handleDropboxAuthCallback().catch((e) => {
            setSyncError(e instanceof Error ? e.message : String(e));
            return false;
          }),
          loadCachedPortfolio().catch(() => null),
          loadPref<CustomDashboardConfig[]>('custom_dashboards_v1', DEFAULT_CUSTOM_DASHBOARDS),
          loadPref<boolean>('privacy_mode_v1', false),
          loadPref<LiveQuoteOverlay | null>(LIVE_QUOTES_KEY, null),
        ]);

        if (cancelled) return;
        setCustomDashboards(savedCustom);
        setPrivacyMode(savedPrivacy);

        if (cached) {
          const client = parsePortfolioBinary(cached.buffer);
          const fingerprint = getPortfolioFingerprint(client, cached.fileName);
          const activeOverlay =
            savedOverlay && savedOverlay.fileFingerprint === fingerprint ? savedOverlay : null;
          const effectiveClient = applyLiveQuotesToPortfolio(client, activeOverlay);
          const snap = buildPortfolioSnapshot(effectiveClient);
          if (!cancelled) {
            setBaseClient(client);
            setQuoteOverlay(activeOverlay);
            setSnapshot(snap);
            setMeta({
              fileName: cached.fileName,
              source: cached.source,
              dropboxPath: cached.dropboxPath,
              updatedAt: cached.updatedAt,
            });
          }
        }

        if (handledAuth) {
          setImportOpen(true);
        } else if (!cached) {
          setImportOpen(true);
        }
      } catch (e) {
        if (!cancelled) {
          setSyncError(e instanceof Error ? e.message : String(e));
          setImportOpen(true);
        }
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleTogglePrivacy = () => {
    setPrivacyMode((prev) => {
      const next = !prev;
      void savePref('privacy_mode_v1', next);
      return next;
    });
  };

  const handleSaveCustomDashboards = (next: CustomDashboardConfig[]) => {
    setCustomDashboards(next);
    void savePref('custom_dashboards_v1', next);
  };

  const handleDropboxRefresh = async () => {
    const path = meta?.dropboxPath || getSavedDropboxPath();
    if (!path || !isDropboxConnected()) {
      setImportOpen(true);
      return;
    }
    setSyncing(true);
    setSyncError(null);
    try {
      const { buffer, fileName } = await downloadDropboxFile(path);
      await loadFromBuffer(buffer, fileName, 'dropbox', path);
    } catch (e) {
      setSyncError(e instanceof Error ? e.message : String(e));
    } finally {
      setSyncing(false);
    }
  };

  const handleUpdateLiveQuotes = async () => {
    if (!baseClient || !snapshot || !meta || updatingQuotes) return;
    setUpdatingQuotes(true);
    setSyncError(null);
    // Include ALL open holdings AND all watchlist securities so watchlist analytics stay 100% live!
    const targetUuids = new Set(snapshot.holdings.map((h) => h.security.uuid));
    for (const wl of baseClient.watchlists) {
      for (const uuid of wl.securityUuids) {
        targetUuids.add(uuid);
      }
    }
    setQuoteProgress({ done: 0, total: targetUuids.size });

    try {
      const overlay = await fetchLiveQuotesForPortfolio(
        baseClient,
        targetUuids,
        meta.fileName,
        setQuoteProgress
      );
      if (overlay.stats.updated === 0) {
        setSyncError(
          'Live-Kurs-Update fehlgeschlagen (keine Verbindung zu Tradegate/Yahoo/CoinGecko) — Dateikurse bleiben aktiv.'
        );
      } else {
        const merged = applyLiveQuotesToPortfolio(baseClient, overlay);
        const snap = buildPortfolioSnapshot(merged);
        setQuoteOverlay(overlay);
        setSnapshot(snap);
        await savePref(LIVE_QUOTES_KEY, overlay);
      }
    } catch (e) {
      setSyncError(e instanceof Error ? e.message : String(e));
    } finally {
      setUpdatingQuotes(false);
      setQuoteProgress(null);
    }
  };

  const handleResetLiveQuotes = async () => {
    if (!baseClient) return;
    setQuoteOverlay(null);
    setSnapshot(buildPortfolioSnapshot(baseClient));
    await savePref(LIVE_QUOTES_KEY, null);
  };

  if (booting) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-slate-950 text-slate-300">
        <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
        <span className="text-sm">Portfolio wird geladen…</span>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:flex-col w-60 shrink-0 border-r border-slate-800/80 bg-slate-950/90 p-4 sticky top-0 h-screen">
        <div className="flex items-center gap-2.5 px-2 pb-6">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-emerald-400 flex items-center justify-center font-black text-slate-950 shadow-lg shadow-indigo-500/20">
            PP
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-white leading-tight">Portfolio</div>
            <div className="text-[11px] text-slate-400 truncate">
              {meta ? meta.fileName : 'Keine Datei'}
            </div>
          </div>
        </div>

        <nav className="space-y-1 flex-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                  active
                    ? 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="pt-4 border-t border-slate-800/80 space-y-2">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 transition-colors"
          >
            <FolderOpen className="w-4 h-4 text-indigo-400" />
            Datei / Dropbox
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Sticky Top Header */}
        <header className="sticky top-0 z-30 bg-slate-950/85 backdrop-blur-md border-b border-slate-800/80 px-4 py-3 pt-safe flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="md:hidden w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500 to-emerald-400 flex items-center justify-center font-black text-xs text-slate-950 shrink-0">
              PP
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-white truncate">
                {NAV_ITEMS.find((i) => i.id === activeTab)?.label}
              </h1>
              {meta && (
                <p className="text-[11px] text-slate-400 truncate">
                  {meta.source === 'dropbox' ? 'Dropbox' : meta.source === 'dev' ? 'Dev' : 'Lokal'} ·{' '}
                  {meta.fileName}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {snapshot && (
              <button
                type="button"
                onClick={() => setAiExportOpen(true)}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/35 text-indigo-300 text-xs font-semibold transition-colors"
                title="Alle berechneten Dashboard-Daten für LLM / AI-Agent exportieren (.md / .json)"
                aria-label="AI / LLM Export öffnen"
              >
                <Sparkles className="w-4 h-4" />
                <span>AI Export</span>
              </button>
            )}
            {snapshot && (
              <button
                type="button"
                onClick={() => void handleUpdateLiveQuotes()}
                disabled={updatingQuotes}
                className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] min-w-[40px] px-2.5 py-2 rounded-xl border text-xs font-semibold transition-colors disabled:opacity-60 ${
                  quoteOverlay
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25'
                    : 'bg-slate-900 border-slate-800 text-emerald-400 hover:bg-slate-800'
                }`}
                title="Tagesaktuelle Kurse abrufen (Yahoo / Tradegate / CoinGecko)"
                aria-label="Live-Kurse aktualisieren"
              >
                {updatingQuotes ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Activity className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">
                  {updatingQuotes && quoteProgress
                    ? `${quoteProgress.done}/${quoteProgress.total}`
                    : 'Kurse'}
                </span>
              </button>
            )}
            {meta?.source === 'dropbox' && (
              <button
                type="button"
                onClick={() => void handleDropboxRefresh()}
                disabled={syncing}
                className="hidden sm:inline-flex items-center justify-center min-h-[40px] min-w-[40px] p-2 rounded-xl bg-slate-900 border border-slate-800 text-sky-400 hover:bg-slate-800 disabled:opacity-50"
                title="Aus Dropbox aktualisieren"
                aria-label="Aus Dropbox aktualisieren"
              >
                <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
              </button>
            )}
            <button
              type="button"
              onClick={handleTogglePrivacy}
              className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:bg-slate-800"
              title={privacyMode ? 'Beträge anzeigen' : 'Beträge verbergen (Privacy Mode)'}
              aria-label="Privacy Mode umschalten"
            >
              {privacyMode ? <EyeOff className="w-4 h-4 text-amber-400" /> : <Eye className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="md:hidden inline-flex items-center justify-center min-h-[40px] min-w-[40px] p-2 rounded-xl bg-slate-900 border border-slate-800 text-indigo-400 hover:bg-slate-800"
              title="Datei / Dropbox wählen"
              aria-label="Datei oder Dropbox wählen"
            >
              <FolderOpen className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Live Quotes status / progress strip */}
        {(updatingQuotes || quoteOverlay) && (
          <div className="mx-3 sm:mx-6 mt-2.5 px-3.5 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-200 flex items-center justify-between gap-2 flex-wrap">
            {updatingQuotes && quoteProgress ? (
              <span className="inline-flex items-center gap-2 min-w-0">
                <Loader2 className="w-3.5 h-3.5 text-emerald-400 animate-spin shrink-0" />
                <span className="truncate">
                  Aktualisiere Kurse ({quoteProgress.done}/{quoteProgress.total})
                  {quoteProgress.currentName ? ` · ${quoteProgress.currentName}` : '…'}
                </span>
              </span>
            ) : quoteOverlay ? (
              <>
                <span className="inline-flex items-center gap-1.5 flex-wrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <strong className="text-emerald-300">Live-Kurse aktiv</strong>
                  <span className="text-emerald-200/80">
                    · {quoteOverlay.stats.updated}/{quoteOverlay.stats.totalTargets} Positionen ·{' '}
                    {new Date(quoteOverlay.updatedAt).toLocaleTimeString('de-DE', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}{' '}
                    Uhr
                  </span>
                  <span className="text-emerald-300/60 hidden sm:inline">
                    (
                    {[
                      quoteOverlay.stats.sources.ing > 0
                        ? `${quoteOverlay.stats.sources.ing} ING`
                        : null,
                      quoteOverlay.stats.sources.yahoo > 0
                        ? `${quoteOverlay.stats.sources.yahoo} Yahoo`
                        : null,
                      quoteOverlay.stats.sources.extraetf > 0
                        ? `${quoteOverlay.stats.sources.extraetf} extraETF`
                        : null,
                      quoteOverlay.stats.sources.tradegate > 0
                        ? `${quoteOverlay.stats.sources.tradegate} Tradegate`
                        : null,
                      quoteOverlay.stats.sources.coingecko > 0
                        ? `${quoteOverlay.stats.sources.coingecko} CoinGecko`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                    )
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleResetLiveQuotes()}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-300 hover:text-white px-2 py-0.5 rounded-lg bg-slate-900/70 border border-slate-700/70 shrink-0"
                  title="Zurück auf die Originalkurse aus der .portfolio-Datei"
                >
                  <RotateCcw className="w-3 h-3" />
                  Dateikurse
                </button>
              </>
            ) : null}
          </div>
        )}

        {/* Optional error banner */}
        {syncError && (
          <div className="mx-4 mt-3 px-4 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-center justify-between gap-2">
            <span>{syncError}</span>
            <button
              type="button"
              onClick={() => setSyncError(null)}
              className="text-rose-200 underline shrink-0"
            >
              OK
            </button>
          </div>
        )}

        {/* Active Dashboard View */}
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-6 py-3.5 sm:py-4 pb-24 md:pb-8">
          {!snapshot ? (
            <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-10 text-center space-y-4 mt-8">
              <h2 className="text-lg font-bold text-white">Willkommen im Portfolio Dashboard</h2>
              <p className="text-sm text-slate-400 max-w-md mx-auto">
                Lade deine Portfolio Performance Datei (.xml oder .portfolio) lokal oder verbinde sie direkt mit deiner Dropbox.
              </p>
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white font-semibold text-sm"
              >
                <FolderOpen className="w-4 h-4" />
                Portfolio-Datei öffnen
              </button>
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewDashboard
                  snapshot={snapshot}
                  range={range}
                  onRangeChange={setRange}
                  privacyMode={privacyMode}
                />
              )}
              {activeTab === 'holdings' && (
                <HoldingsDashboard
                  snapshot={snapshot}
                  privacyMode={privacyMode}
                  onOpenResearch={(securityUuid) => {
                    setResearchFocusUuid(securityUuid);
                    setActiveTab('watchlist');
                  }}
                />
              )}
              {activeTab === 'watchlist' && (
                <WatchlistDashboard
                  snapshot={snapshot}
                  privacyMode={privacyMode}
                  initialFocusUuid={researchFocusUuid}
                  onFocusHandled={() => setResearchFocusUuid(null)}
                />
              )}
              {activeTab === 'news' && <NewsDashboard snapshot={snapshot} />}
              {activeTab === 'benchmark' && (
                <BenchmarkDashboard
                  snapshot={snapshot}
                  range={range}
                  onRangeChange={setRange}
                  privacyMode={privacyMode}
                />
              )}
              {activeTab === 'analytics' && (
                <AnalyticsDashboard snapshot={snapshot} privacyMode={privacyMode} />
              )}
              {activeTab === 'allocation' && (
                <AllocationDashboard snapshot={snapshot} privacyMode={privacyMode} />
              )}
              {activeTab === 'dividends' && (
                <DividendsDashboard snapshot={snapshot} privacyMode={privacyMode} />
              )}
              {activeTab === 'custom' && (
                <CustomDashboards
                  snapshot={snapshot}
                  range={range}
                  onRangeChange={setRange}
                  privacyMode={privacyMode}
                  dashboards={customDashboards}
                  onSaveDashboards={handleSaveCustomDashboards}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (5 Ergonomic Primary Slots: Start, Depot, Research, News, Mehr) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-slate-950/95 backdrop-blur-lg border-t border-slate-800/90 px-1.5 pt-1.5 pb-safe">
        <div className="grid grid-cols-5 gap-1">
          {NAV_ITEMS.filter((item) => item.mobileBottom).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id && !moreMenuOpen;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  setActiveTab(item.id);
                }}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[48px] py-1.5 rounded-xl transition-colors ${
                  active
                    ? 'text-indigo-400 bg-indigo-500/12'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {active && (
                  <span className="absolute top-0.5 w-6 h-0.5 rounded-full bg-indigo-400" />
                )}
                <Icon className="w-5 h-5" />
                <span className="text-[11px] font-semibold leading-tight">
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
          {(() => {
            const isSecondaryActive = NAV_ITEMS.some(
              (it) => !it.mobileBottom && it.id === activeTab
            );
            const active = moreMenuOpen || isSecondaryActive;
            return (
              <button
                type="button"
                onClick={() => setMoreMenuOpen((v) => !v)}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[48px] py-1.5 rounded-xl transition-colors ${
                  active
                    ? 'text-indigo-400 bg-indigo-500/12'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
                aria-expanded={moreMenuOpen}
                aria-label="Weitere Bereiche & Aktionen"
              >
                {active && (
                  <span className="absolute top-0.5 w-6 h-0.5 rounded-full bg-indigo-400" />
                )}
                <MoreHorizontal className="w-5 h-5" />
                <span className="text-[11px] font-semibold leading-tight">Mehr</span>
              </button>
            );
          })()}
        </div>
      </nav>

      {/* Mobile "Mehr" Slide-Up Sheet (Secondary Tabs + Utilities) */}
      {moreMenuOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-end"
          onClick={() => setMoreMenuOpen(false)}
        >
          <div
            className="w-full rounded-t-3xl bg-slate-900 border-t border-slate-700/80 p-4 pb-8 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">Weitere Bereiche</h3>
                <p className="text-[11px] text-slate-400">Analysen, Allokation &amp; Werkzeuge</p>
              </div>
              <button
                type="button"
                onClick={() => setMoreMenuOpen(false)}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl bg-slate-800 text-slate-300"
                aria-label="Menü schließen"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {NAV_ITEMS.filter((item) => !item.mobileBottom).map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMoreMenuOpen(false);
                    }}
                    className={`flex items-center gap-2.5 min-h-[52px] px-3.5 py-2.5 rounded-2xl border text-left transition-colors ${
                      isActive
                        ? 'bg-indigo-500/20 border-indigo-500/40 text-indigo-200'
                        : 'bg-slate-950/70 border-slate-800 text-slate-200 hover:bg-slate-800/80'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-indigo-400' : 'text-slate-400'}`} />
                    <span className="text-xs font-semibold">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-slate-800 grid grid-cols-2 gap-2">
              {snapshot && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setAiExportOpen(true);
                  }}
                  className="flex items-center justify-center gap-2 min-h-[46px] px-3 py-2 rounded-2xl bg-indigo-500/15 border border-indigo-500/35 text-xs font-semibold text-indigo-200"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>AI / LLM Export</span>
                </button>
              )}
              {meta?.source === 'dropbox' && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    void handleDropboxRefresh();
                  }}
                  disabled={syncing}
                  className="flex items-center justify-center gap-2 min-h-[46px] px-3 py-2 rounded-2xl bg-sky-500/12 border border-sky-500/30 text-xs font-semibold text-sky-200 disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                  <span>Dropbox Sync</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Import / Dropbox Modal */}
      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onLoadBuffer={loadFromBuffer}
        hasLoadedData={snapshot !== null}
      />

      {/* AI / LLM Context Export Modal */}
      {snapshot && (
        <AiExportModal
          open={aiExportOpen}
          onClose={() => setAiExportOpen(false)}
          snapshot={snapshot}
          fileName={meta?.fileName}
          liveQuotesActive={Boolean(quoteOverlay)}
          defaultAnonymize={privacyMode}
        />
      )}
    </div>
  );
}

export default App;
