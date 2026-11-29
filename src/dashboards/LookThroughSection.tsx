import { useEffect, useMemo, useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import {
  mapExtraEtfPayload,
  mergeSwapWithPhysicalTwin,
  type LiveEtfData,
} from '../domain/etfDataMapper';
import {
  classifySecurityLookThrough,
  computeLookThroughReport,
  type AssetBucket,
  type CurrencyBucket,
  type ExposureSlice,
  type LookThroughOverride,
  type RegionBucket,
  type SectorBucket,
} from '../domain/lookthrough';
import type { PortfolioSnapshot } from '../domain/types';
import { formatCurrency, formatPercent, formatShortDate } from '../components/Formatters';
import { InfoTip } from '../components/InfoTip';
import { KpiCard } from '../components/KpiCard';
import { loadPref, savePref } from '../storage/db';

const OVERRIDES_KEY = 'lookthrough_overrides_v1';
const LIVE_ETF_CACHE_KEY = 'live_etf_cache_v1';

const ASSET_OPTIONS: AssetBucket[] = [
  'Aktien (ETFs)',
  'Einzelaktien',
  'Anleihen',
  'Immobilien (REITs)',
  'Rohstoffe',
  'Krypto',
  'Cash',
];

const REGION_OPTIONS: RegionBucket[] = [
  'USA / Nordamerika',
  'Europa',
  'Schwellenländer (EM)',
  'Japan',
  'Pazifik / Sonstige',
];

const CURRENCY_OPTIONS: CurrencyBucket[] = [
  'EUR',
  'USD',
  'HKD / CNY',
  'GBP',
  'JPY',
  'CHF',
  'DKK / Nordics',
  'Sonstige',
];

const SECTOR_OPTIONS: SectorBucket[] = [
  'IT & Technologie',
  'Finanzen',
  'Kommunikation',
  'Gesundheit',
  'Konsum',
  'Industrie',
  'Energie & Versorger',
  'Immobilien',
  'Rohstoffe & Sonstige',
];

interface LookThroughSectionProps {
  snapshot: PortfolioSnapshot;
  privacyMode: boolean;
}

export function LookThroughSection({ snapshot, privacyMode }: LookThroughSectionProps) {
  const [overrides, setOverrides] = useState<Record<string, LookThroughOverride>>({});
  const [liveCache, setLiveCache] = useState<Record<string, LiveEtfData>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [refreshProgress, setRefreshProgress] = useState<{ done: number; total: number } | null>(null);
  const [refreshStatus, setRefreshStatus] = useState<string | null>(null);
  const [showAllOverlaps, setShowAllOverlaps] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
  const [showAllInspector, setShowAllInspector] = useState(false);
  const [editingUuid, setEditingUuid] = useState<string | null>(null);

  useEffect(() => {
    void loadPref<Record<string, LookThroughOverride>>(OVERRIDES_KEY, {}).then(setOverrides);
    void loadPref<Record<string, LiveEtfData>>(LIVE_ETF_CACHE_KEY, {}).then(setLiveCache);
  }, []);

  // Identify open ETF / fund holdings that have an ISIN eligible for live extraETF lookup
  const etfIsins = useMemo(() => {
    const isins: string[] = [];
    for (const h of snapshot.holdings) {
      const isin = h.security.isin?.trim().toUpperCase();
      if (!isin || !/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)) continue;
      const base = classifySecurityLookThrough(h);
      const isFund =
        (base.assetClass['Aktien (ETFs)'] ?? 0) > 0 ||
        (base.assetClass['Immobilien (REITs)'] ?? 0) > 0 ||
        (base.assetClass['Anleihen'] ?? 0) > 0;
      if (isFund) isins.push(isin);
    }
    return Array.from(new Set(isins));
  }, [snapshot.holdings]);

  const liveMatchedCount = useMemo(
    () => etfIsins.filter((isin) => Boolean(liveCache[isin])).length,
    [etfIsins, liveCache]
  );

  const latestLiveDate = useMemo(() => {
    let best = '';
    for (const isin of etfIsins) {
      const d = liveCache[isin]?.updatedAt;
      if (d && d > best) best = d;
    }
    return best || null;
  }, [etfIsins, liveCache]);

  const handleRefreshLiveEtfs = async () => {
    if (etfIsins.length === 0 || refreshing) return;
    setRefreshing(true);
    setRefreshStatus(null);
    setRefreshProgress({ done: 0, total: etfIsins.length });

    const nextCache: Record<string, LiveEtfData> = { ...liveCache };
    let okCount = 0;
    let failCount = 0;
    let done = 0;
    let lastErrorReason = '';

    // Deduplicated cache for physical-replication twin ETFs (used when a user holds synthetic swap ETFs
    // whose extraETF breakdown only reports "TRS <Index Name>" instead of real individual stocks)
    const twinFetchMap = new Map<string, Promise<LiveEtfData | null>>();

    const fetchRawEtfByIsin = async (isin: string): Promise<LiveEtfData | null> => {
      // 1) Direct browser fetch (extraetf.com sends Access-Control-Allow-Origin: *; no custom headers -> no preflight)
      try {
        const directResp = await fetch(
          `https://extraetf.com/api-v2/detail/?isin=${encodeURIComponent(isin)}`,
          { credentials: 'omit' }
        );
        if (directResp.ok) {
          const ct = directResp.headers.get('content-type') || '';
          if (ct.includes('json')) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const raw = (await directResp.json()) as { results?: any[] };
            const mapped = mapExtraEtfPayload(isin, raw?.results?.[0]);
            if (mapped) return mapped;
            lastErrorReason = 'Keine Breakdown-Daten';
          }
        } else {
          lastErrorReason = `extraETF HTTP ${directResp.status}`;
        }
      } catch (err) {
        lastErrorReason = err instanceof Error ? err.message : 'Direktabruf blockiert';
      }

      // 2) Fallback: Cloudflare Pages Function / local Vite dev middleware
      try {
        const proxyResp = await fetch(`/api/etf-info?isin=${encodeURIComponent(isin)}`);
        const ct = proxyResp.headers.get('content-type') || '';
        if (proxyResp.ok && ct.includes('json')) {
          const data = (await proxyResp.json()) as LiveEtfData;
          if (data && data.isin) return data;
        } else {
          lastErrorReason = `Proxy HTTP ${proxyResp.status}`;
        }
      } catch (err) {
        lastErrorReason = err instanceof Error ? err.message : 'Netzwerkfehler';
      }

      return null;
    };

    const fetchLiveEtfByIsin = async (isin: string): Promise<LiveEtfData | null> => {
      const data = await fetchRawEtfByIsin(isin);
      if (!data) return null;

      // If this is a synthetic swap ETF (e.g. Amundi/Lyxor reporting only "TRS MSCI ACWI NR USD"),
      // automatically fetch its physical-replication twin ETF on the same index for real Top-10 holdings & currencies!
      if (
        data.isSyntheticSwap &&
        data.topHoldings.length === 0 &&
        data.physicalTwinIsin &&
        data.physicalTwinIsin !== data.isin
      ) {
        const twinIsin = data.physicalTwinIsin;
        let twinPromise = twinFetchMap.get(twinIsin);
        if (!twinPromise) {
          twinPromise = fetchRawEtfByIsin(twinIsin);
          twinFetchMap.set(twinIsin, twinPromise);
        }
        const twinData = await twinPromise;
        if (twinData && twinData.topHoldings.length > 0) {
          return mergeSwapWithPhysicalTwin(data, twinData);
        }
      }

      return data;
    };

    // Fetch in concurrent batches of 4 for speed without hammering upstream
    const batchSize = 4;
    for (let i = 0; i < etfIsins.length; i += batchSize) {
      const batch = etfIsins.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (isin) => {
          try {
            const data = await fetchLiveEtfByIsin(isin);
            if (data) {
              nextCache[isin] = data;
              okCount++;
            } else {
              failCount++;
            }
          } finally {
            done++;
            setRefreshProgress({ done, total: etfIsins.length });
          }
        })
      );
    }

    setLiveCache(nextCache);
    await savePref(LIVE_ETF_CACHE_KEY, nextCache);
    setRefreshing(false);
    setRefreshProgress(null);

    if (okCount > 0) {
      setRefreshStatus(
        `${okCount} von ${etfIsins.length} ETFs live aktualisiert${
          failCount > 0 ? ` (${failCount} nutzen Offline-Profil)` : ''
        }.`
      );
    } else {
      setRefreshStatus(
        `Live-Abruf fehlgeschlagen (${lastErrorReason || 'offline oder blockiert'}) — Offline-Profile bleiben aktiv.`
      );
    }
  };

  const report = useMemo(
    () => computeLookThroughReport(snapshot.holdings, snapshot.accounts, overrides, liveCache),
    [snapshot.holdings, snapshot.accounts, overrides, liveCache]
  );

  const ccy = snapshot.baseCurrency;
  const usaPct = report.regions.find((r) => r.name === 'USA / Nordamerika')?.pct ?? 0;
  const usdPct = report.currencies.find((c) => c.name === 'USD')?.pct ?? 0;
  const topSector = report.sectors[0];
  const topOverlap = report.overlaps.find((o) => o.directValue > 1 && o.indirectValue > 1) ?? report.overlaps[0];

  const updateOverride = (uuid: string, next: LookThroughOverride) => {
    const updated = { ...overrides, [uuid]: next };
    setOverrides(updated);
    void savePref(OVERRIDES_KEY, updated);
  };

  const resetOverride = (uuid: string) => {
    const updated = { ...overrides };
    delete updated[uuid];
    setOverrides(updated);
    void savePref(OVERRIDES_KEY, updated);
    setEditingUuid(null);
  };

  return (
    <div className="space-y-4">
      {/* Live ETF Look-Through Update Bar */}
      {etfIsins.length > 0 && (
        <section className="rounded-2xl bg-slate-900/90 border border-slate-800/90 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
              {liveMatchedCount > 0 ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <Layers className="w-4 h-4 text-indigo-400 shrink-0" />
              )}
              <span>
                {liveMatchedCount > 0
                  ? `${liveMatchedCount} / ${etfIsins.length} ETFs mit Live-Daten${
                      latestLiveDate ? ` (Stand ${formatShortDate(latestLiveDate)})` : ''
                    }`
                  : `Offline-Schätzwerte aktiv (${etfIsins.length} ETFs)`}
              </span>
              <InfoTip
                title="Live ETF-Daten aktualisieren (Datenschutzsicher)"
                body="Ruft aktuelle Top-10-Holdings, Länder-, Währungs- und Sektor-Gewichte deiner ETFs über /api/etf-info (extraETF) ab und speichert sie lokal im Browser (IndexedDB). Es werden ausschließlich öffentliche ISINs übertragen — niemals deine Beträge, Stückzahlen oder Depotdaten."
              />
            </div>
            <p className="text-[11px] text-slate-400">
              {refreshStatus ??
                'Aktualisiere die ETF-Zusammensetzung on-the-fly für exakte Top-Einzeltitel (inkl. TSMC, Broadcom, ASML etc.), Länder & Sektoren.'}
            </p>
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefreshLiveEtfs()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-60 text-white text-xs font-bold shrink-0 transition-colors"
          >
            {refreshing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {refreshProgress ? `${refreshProgress.done} / ${refreshProgress.total} ETFs…` : 'Lädt…'}
              </>
            ) : (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                ETF-Daten live aktualisieren
              </>
            )}
          </button>
        </section>
      )}

      {/* Top KPI Summary */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="USA-Exposure (Wertp.)"
          value={formatPercent(usaPct, false, 1)}
          subValue={`Durchleuchtung: ${report.coveragePct.toFixed(0)} % erkannt`}
          tone={usaPct > 65 ? 'negative' : 'accent'}
          info={{
            title: 'Echtes USA-Exposure (Look-Through)',
            body: 'Summiert deine US-Einzelaktien plus die jeweiligen US-Anteile innerhalb aller Welt-, All-World-, Nasdaq- und Branchen-ETFs. ADRs wie Novo Nordisk (US-ISIN, aber dänische Firma) werden korrekt Europa zugeordnet.',
            tip: 'Im MSCI World liegt der USA-Anteil bei ~72 %, im FTSE All-World bei ~64 %.',
          }}
        />
        <KpiCard
          label="USD-Währungsrisiko"
          value={formatPercent(usdPct, false, 1)}
          subValue="Ökonomisches FX-Risiko (inkl. Cash)"
          tone={usdPct > 55 ? 'negative' : 'neutral'}
          info={{
            title: 'Ökonomisches Währungsrisiko vs. Handelswährung',
            body: 'Auch wenn deine ETFs und US-Aktien auf Xetra in EUR gehandelt werden, trägst du bei ungesicherten Fonds das volle Wechselkursrisiko der zugrunde liegenden Unternehmenswährungen (v. a. USD). Dein EUR-Cash-Puffer senkt die USD-Quote im Gesamtvermögen.',
          }}
        />
        <KpiCard
          label="Größter Sektor"
          value={topSector ? formatPercent(topSector.pct, false, 1) : '–'}
          subValue={topSector?.name ?? 'Keine Daten'}
          tone="accent"
          info={{
            title: 'Größter Aktien-Sektor (Look-Through)',
            body: 'Kombiniert Sektor-Anteile aus allen Aktien-ETFs (z. B. MSCI World, Nasdaq-100, IT-ETF) mit deinen direkten Einzelaktien.',
            tip: 'Über 30–35 % in einem einzelnen Sektor (z. B. Tech) bedeutet eine spürbare Branchenwette.',
          }}
        />
        <KpiCard
          label="Größtes Einzel-Klumpenrisiko"
          value={topOverlap ? formatPercent(topOverlap.totalPct, false, 1) : '–'}
          subValue={
            topOverlap
              ? `${topOverlap.company} (${topOverlap.directPct.toFixed(1)}% direkt + ${topOverlap.indirectPct.toFixed(1)}% ETF)`
              : 'Keine Überschneidung'
          }
          tone={(topOverlap?.totalPct ?? 0) > 6 ? 'negative' : 'neutral'}
          info={{
            title: 'Doppel-Exposure (Direktaktie + ETF)',
            body: 'Zeigt die Einzelaktie mit dem höchsten kombinierten Gewicht im Wertpapierdepot — wenn du eine Firma sowohl direkt als Einzelaktie hältst als auch indirekt über Welt-/Tech-ETFs.',
          }}
        />
      </section>

      {/* 4 Breakdown Cards */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <BreakdownCard
          title="Anlageklassen (Look-Through)"
          subtitle="Inkl. Aufteilung von Multi-Asset-ETFs, REITs, Krypto & Cash"
          slices={report.assetClasses}
          ccy={ccy}
          privacyMode={privacyMode}
          info={{
            title: 'Echte Anlageklassen',
            body: 'Trennt Aktien-ETFs, Einzelaktien, Immobilien (REITs), Anleihen, Rohstoffe, Krypto und Cash sauber auf. Multi-Asset-ETFs (z. B. Portfolio-ETF mit 60/30/10) werden anteilig auf ihre wahren Anlageklassen aufgeschlüsselt.',
          }}
        />
        <BreakdownCard
          title="Regionen (Look-Through)"
          subtitle="Bezogen auf Wertpapiere — nach echtem Unternehmenssitz"
          slices={report.regions}
          ccy={ccy}
          privacyMode={privacyMode}
          info={{
            title: 'Regionale Durchleuchtung',
            body: 'Schlüsselt alle globalen und regionalen ETFs sowie Einzelaktien (inkl. ADRs und Cayman-Listings wie Tencent/Xiaomi → Schwellenländer) auf ihre tatsächlichen Wirtschaftsregionen auf.',
          }}
        />
        <BreakdownCard
          title="Ökonomische Währungs-Exposure"
          subtitle="Bezogen auf Gesamtvermögen (inkl. EUR-Cash)"
          slices={report.currencies}
          ccy={ccy}
          privacyMode={privacyMode}
          info={{
            title: 'Währungsrisiko (Look-Through)',
            body: 'Zeigt, welchen Währungen dein Gesamtvermögen wirtschaftlich ausgesetzt ist — unabhängig davon, dass die Kurse in Portfolio Performance in EUR angezeigt werden.',
          }}
        />
        <BreakdownCard
          title="Sektoren (Aktien & REITs)"
          subtitle="Kombiniert ETF-Branchengewichte + Einzelaktien"
          slices={report.sectors}
          ccy={ccy}
          privacyMode={privacyMode}
          info={{
            title: 'Branchen-Durchleuchtung',
            body: 'Aggregiert die Branchengewichte deiner Aktien-ETFs, Branchen-ETFs, REITs und Einzelaktien. Krypto, Cash, Anleihen und Rohstoffe sind hier bewusst ausgeklammert.',
          }}
        />
      </section>

      {/* ETF <-> Single-Stock Overlap Card */}
      {report.overlaps.length > 0 && (
        <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-100">
                  Doppel-Exposure &amp; Top-Einzeltitel (Direkt + über ETFs)
                </h3>
                <InfoTip
                  title="ETF- & Einzelaktien-Überschneidung (Overlap)"
                  body="Berechnet dein echtes Gesamtgewicht in großen Einzeltiteln: Direkt gehaltene Aktien (violett) plus der geschätzte indirekte Anteil über deine ETFs (türkis). So entdeckst du versteckte Klumpenrisiken (z. B. Apple, Microsoft, Alphabet oder SAP)."
                  tip="Ein Gesamtgewicht über 5 % in einer einzelnen Firma ist eine bewusste Einzelwette — gut zu wissen, ob sie gewollt ist."
                />
              </div>
              <p className="text-xs text-slate-400">
                Geschätztes kombiniertes Gewicht im Wertpapierdepot (violett = Direktbestand, türkis = indirekt über ETFs).
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {(showAllOverlaps ? report.overlaps : report.overlaps.slice(0, 10)).map((o) => {
              const hasBoth = o.directValue > 1 && o.indirectValue > 1;
              const maxScale = Math.max(10, report.overlaps[0]?.totalPct ?? 10);
              const directWidth = (o.directPct / maxScale) * 100;
              const indirectWidth = (o.indirectPct / maxScale) * 100;

              return (
                <div key={o.company} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-semibold text-slate-100 truncate">{o.company}</span>
                      {hasBoth && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px] font-semibold shrink-0">
                          Doppelt (Aktie + ETF)
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                      <span className="text-slate-400">
                        {formatCurrency(o.totalValue, ccy, privacyMode, { compact: true })}
                      </span>
                      <span className="font-bold text-white w-12 text-right">
                        {formatPercent(o.totalPct, false, 1)}
                      </span>
                    </div>
                  </div>

                  {/* Stacked bar */}
                  <div className="h-2 rounded-full bg-slate-800 overflow-hidden flex">
                    {o.directPct > 0 && (
                      <div
                        className="h-full bg-indigo-500"
                        style={{ width: `${Math.min(100, directWidth)}%` }}
                        title={`Direkt: ${o.directPct.toFixed(2)} %`}
                      />
                    )}
                    {o.indirectPct > 0 && (
                      <div
                        className="h-full bg-sky-400"
                        style={{ width: `${Math.min(100 - directWidth, indirectWidth)}%` }}
                        title={`Indirekt über ETFs: ${o.indirectPct.toFixed(2)} %`}
                      />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                    <span>
                      Direkt: {formatPercent(o.directPct, false, 2)} · ETFs: {formatPercent(o.indirectPct, false, 2)}
                    </span>
                    {o.sources.length > 0 && (
                      <span className="truncate max-w-xs">
                        via {o.sources.slice(0, 3).join(', ')}
                        {o.sources.length > 3 ? ` +${o.sources.length - 3}` : ''}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {report.overlaps.length > 10 && (
            <div className="pt-1 flex justify-end">
              <button
                type="button"
                onClick={() => setShowAllOverlaps((v) => !v)}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-indigo-300 transition-colors"
              >
                {showAllOverlaps
                  ? 'Nur Top 10 anzeigen'
                  : `Alle ${report.overlaps.length} Einzeltitel anzeigen`}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Transparent Classification Inspector & Manual Overrides */}
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowInspector((v) => !v)}
          className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors"
        >
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <Layers className="w-4 h-4 text-indigo-400" />
            Zuordnungen prüfen &amp; manuell anpassen ({report.classifiedHoldings.length} Positionen)
          </div>
          {showInspector ? (
            <ChevronUp className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          )}
        </button>

        {showInspector && (
          <div className="border-t border-slate-800 divide-y divide-slate-800/70">
            {(showAllInspector
              ? report.classifiedHoldings
              : report.classifiedHoldings.slice(0, 10)
            ).map((item) => {
              const isEditing = editingUuid === item.securityUuid;
              const currentOverride = overrides[item.securityUuid];
              const badgeColor =
                item.profile.source === 'live'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : item.profile.source === 'manual'
                  ? 'bg-teal-500/15 text-teal-300'
                  : item.profile.source === 'isin'
                  ? 'bg-indigo-500/15 text-indigo-300'
                  : item.profile.source === 'index'
                  ? 'bg-sky-500/15 text-sky-300'
                  : 'bg-amber-500/15 text-amber-300';

              const defaultOverride: LookThroughOverride = currentOverride ?? {
                assetBucket: (Object.keys(item.profile.assetClass)[0] as AssetBucket) ?? 'Einzelaktien',
                regionBucket: (Object.keys(item.profile.regions)[0] as RegionBucket) ?? 'USA / Nordamerika',
                currencyBucket: (Object.keys(item.profile.currencies)[0] as CurrencyBucket) ?? 'USD',
                sectorBucket: (Object.keys(item.profile.sectors)[0] as SectorBucket) ?? 'IT & Technologie',
              };

              return (
                <div key={item.securityUuid} className="p-3.5 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-100 truncate">{item.name}</div>
                      <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span className={`px-1.5 py-0.5 rounded font-semibold text-[10px] ${badgeColor}`}>
                          {item.profile.source === 'live'
                            ? `Live${item.profile.updatedAt ? ` · ${formatShortDate(item.profile.updatedAt)}` : ''}`
                            : item.profile.source === 'manual'
                            ? 'Manuell'
                            : item.profile.source === 'isin'
                            ? 'ISIN-Offline'
                            : item.profile.source === 'index'
                            ? 'Index-Offline'
                            : 'Heuristik'}
                        </span>
                        <span className="truncate">{item.profile.label}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingUuid(isEditing ? null : item.securityUuid)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 shrink-0"
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      {isEditing ? 'Fertig' : 'Ändern'}
                    </button>
                  </div>

                  {isEditing && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                      <select
                        value={defaultOverride.assetBucket}
                        onChange={(e) =>
                          updateOverride(item.securityUuid, {
                            ...defaultOverride,
                            assetBucket: e.target.value as AssetBucket,
                          })
                        }
                        className="rounded-lg bg-slate-950 border border-slate-700 px-2 py-1.5 text-slate-200"
                      >
                        {ASSET_OPTIONS.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                      <select
                        value={defaultOverride.regionBucket}
                        onChange={(e) =>
                          updateOverride(item.securityUuid, {
                            ...defaultOverride,
                            regionBucket: e.target.value as RegionBucket,
                          })
                        }
                        className="rounded-lg bg-slate-950 border border-slate-700 px-2 py-1.5 text-slate-200"
                      >
                        {REGION_OPTIONS.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                      <select
                        value={defaultOverride.currencyBucket}
                        onChange={(e) =>
                          updateOverride(item.securityUuid, {
                            ...defaultOverride,
                            currencyBucket: e.target.value as CurrencyBucket,
                          })
                        }
                        className="rounded-lg bg-slate-950 border border-slate-700 px-2 py-1.5 text-slate-200"
                      >
                        {CURRENCY_OPTIONS.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                      <select
                        value={defaultOverride.sectorBucket}
                        onChange={(e) =>
                          updateOverride(item.securityUuid, {
                            ...defaultOverride,
                            sectorBucket: e.target.value as SectorBucket,
                          })
                        }
                        className="rounded-lg bg-slate-950 border border-slate-700 px-2 py-1.5 text-slate-200"
                      >
                        {SECTOR_OPTIONS.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                      {currentOverride && (
                        <button
                          type="button"
                          onClick={() => resetOverride(item.securityUuid)}
                          className="col-span-2 sm:col-span-4 inline-flex items-center gap-1 text-[11px] text-amber-300 hover:underline pt-0.5"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Auf automatische Erkennung zurücksetzen
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {report.classifiedHoldings.length > 10 && (
              <div className="p-3 flex justify-end bg-slate-950/40">
                <button
                  type="button"
                  onClick={() => setShowAllInspector((v) => !v)}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-indigo-300 transition-colors"
                >
                  {showAllInspector
                    ? 'Nur Top 10 anzeigen'
                    : `Alle ${report.classifiedHoldings.length} Positionen anzeigen`}
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function BreakdownCard({
  title,
  subtitle,
  slices,
  ccy,
  privacyMode,
  info,
}: {
  title: string;
  subtitle: string;
  slices: ExposureSlice[];
  ccy: string;
  privacyMode: boolean;
  info: { title: string; body: string; tip?: string };
}) {
  return (
    <div className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3.5">
      <div>
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-bold text-slate-100">{title}</h3>
          <InfoTip {...info} />
        </div>
        <p className="text-xs text-slate-400">{subtitle}</p>
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-4">
        <div className="w-40 h-40 shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={slices}
                dataKey="value"
                nameKey="name"
                innerRadius="56%"
                outerRadius="88%"
                paddingAngle={2}
                stroke="none"
                isAnimationActive={false}
              >
                {slices.map((s) => (
                  <Cell key={s.name} fill={s.color} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0f172a',
                  borderColor: '#334155',
                  borderRadius: '0.75rem',
                  fontSize: '12px',
                }}
                formatter={(v) => formatCurrency(Number(v ?? 0), ccy, privacyMode)}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>

        <div className="flex-1 w-full space-y-2 text-xs">
          {slices.map((s) => (
            <div key={s.name} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="text-slate-200 font-medium truncate">{s.name}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0 tabular-nums">
                  <span className="text-slate-500 text-[11px]">
                    {formatCurrency(s.value, ccy, privacyMode, { compact: true })}
                  </span>
                  <span className="font-bold text-slate-100 w-11 text-right">
                    {s.pct.toFixed(1)}%
                  </span>
                </div>
              </div>
              <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.min(100, Math.max(0.8, s.pct))}%`,
                    backgroundColor: s.color,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
