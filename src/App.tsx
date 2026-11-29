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
} from 'lucide-react';
import { parsePortfolioBinary } from './parser/portfolioParser';
import { buildPortfolioSnapshot } from './domain/engine';
import type { PortfolioSnapshot, TimeRangeKey } from './domain/types';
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
import { BenchmarkDashboard } from './dashboards/BenchmarkDashboard';
import { AnalyticsDashboard } from './dashboards/AnalyticsDashboard';
import { AllocationDashboard } from './dashboards/AllocationDashboard';
import { DividendsDashboard } from './dashboards/DividendsDashboard';
import { CustomDashboards, DEFAULT_CUSTOM_DASHBOARDS } from './dashboards/CustomDashboards';
import { ImportModal } from './components/ImportModal';

type NavTab = 'overview' | 'holdings' | 'benchmark' | 'analytics' | 'allocation' | 'dividends' | 'custom';

const NAV_ITEMS: Array<{ id: NavTab; label: string; shortLabel: string; icon: typeof TrendingUp; mobileBottom?: boolean }> = [
  { id: 'overview', label: 'Übersicht', shortLabel: 'Start', icon: TrendingUp, mobileBottom: true },
  { id: 'holdings', label: 'Holdings', shortLabel: 'Holdings', icon: Briefcase, mobileBottom: true },
  { id: 'benchmark', label: 'ETF-Vergleich', shortLabel: 'Vergleich', icon: GitCompareArrows, mobileBottom: true },
  { id: 'analytics', label: 'Analyse', shortLabel: 'Analyse', icon: BarChart3, mobileBottom: true },
  { id: 'allocation', label: 'Allokation', shortLabel: 'Allok.', icon: PieChart, mobileBottom: true },
  { id: 'dividends', label: 'Dividenden', shortLabel: 'Divid.', icon: Coins, mobileBottom: true },
  { id: 'custom', label: 'Dashboards', shortLabel: 'Custom', icon: LayoutGrid, mobileBottom: false },
];

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [range, setRange] = useState<TimeRangeKey>('1Y');
  const [privacyMode, setPrivacyMode] = useState(false);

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
      const snap = buildPortfolioSnapshot(client);
      const updatedAt = Date.now();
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
        const [handledAuth, cached, savedCustom, savedPrivacy] = await Promise.all([
          handleDropboxAuthCallback().catch((e) => {
            setSyncError(e instanceof Error ? e.message : String(e));
            return false;
          }),
          loadCachedPortfolio().catch(() => null),
          loadPref<CustomDashboardConfig[]>('custom_dashboards_v1', DEFAULT_CUSTOM_DASHBOARDS),
          loadPref<boolean>('privacy_mode_v1', false),
        ]);

        if (cancelled) return;
        setCustomDashboards(savedCustom);
        setPrivacyMode(savedPrivacy);

        if (cached) {
          const client = parsePortfolioBinary(cached.buffer);
          const snap = buildPortfolioSnapshot(client);
          if (!cancelled) {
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
            {meta?.source === 'dropbox' && (
              <button
                type="button"
                onClick={() => void handleDropboxRefresh()}
                disabled={syncing}
                className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-sky-400 hover:bg-slate-800 disabled:opacity-50"
                title="Aus Dropbox aktualisieren"
                aria-label="Aus Dropbox aktualisieren"
              >
                <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
              </button>
            )}
            <button
              type="button"
              onClick={handleTogglePrivacy}
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:bg-slate-800"
              title={privacyMode ? 'Beträge anzeigen' : 'Beträge verbergen (Privacy Mode)'}
              aria-label="Privacy Mode umschalten"
            >
              {privacyMode ? <EyeOff className="w-4 h-4 text-amber-400" /> : <Eye className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('custom')}
              className={`md:hidden p-2 rounded-xl border transition-colors ${
                activeTab === 'custom'
                  ? 'bg-indigo-500/20 border-indigo-500/40 text-indigo-300'
                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
              }`}
              title="Eigene Dashboards"
              aria-label="Eigene Dashboards"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="md:hidden p-2 rounded-xl bg-slate-900 border border-slate-800 text-indigo-400 hover:bg-slate-800"
              title="Datei / Dropbox wählen"
              aria-label="Datei oder Dropbox wählen"
            >
              <FolderOpen className="w-4 h-4" />
            </button>
          </div>
        </header>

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
        <main className="flex-1 w-full max-w-6xl mx-auto px-3 sm:px-6 py-3.5 sm:py-4 pb-24 md:pb-8">
          {!snapshot ? (
            <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-10 text-center space-y-4 mt-8">
              <h2 className="text-lg font-bold text-white">Willkommen im Portfolio Dashboard</h2>
              <p className="text-sm text-slate-400 max-w-md mx-auto">
                Lade deine Portfolio Performance Binärdatei (.portfolio) lokal oder verbinde sie direkt mit deiner Dropbox.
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
                <HoldingsDashboard snapshot={snapshot} privacyMode={privacyMode} />
              )}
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

      {/* Mobile Bottom Navigation Bar */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-slate-950/95 backdrop-blur-lg border-t border-slate-800/90 px-1 pt-1 pb-safe">
        <div className="grid grid-cols-6 gap-0.5">
          {NAV_ITEMS.filter((item) => item.mobileBottom).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl transition-colors ${
                  active
                    ? 'text-indigo-400 bg-indigo-500/10'
                    : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                {active && (
                  <span className="absolute top-0.5 w-5 h-0.5 rounded-full bg-indigo-400" />
                )}
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-semibold leading-tight truncate max-w-full">
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Import / Dropbox Modal */}
      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onLoadBuffer={loadFromBuffer}
        hasLoadedData={snapshot !== null}
      />
    </div>
  );
}

export default App;
