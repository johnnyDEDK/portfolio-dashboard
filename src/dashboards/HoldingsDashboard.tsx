import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  GitCompareArrows,
  Search,
  Landmark,
  LineChart as LineChartIcon,
  Sparkles,
} from 'lucide-react';
import type { PortfolioSnapshot, SecurityHolding } from '../domain/types';
import { COMPARE_PALETTE, MAX_COMPARE_SECURITIES } from '../domain/holdingsComparison';
import { formatCurrency, formatPercent, formatShares } from '../components/Formatters';
import { InfoTip } from '../components/InfoTip';
import { HoldingsComparisonChart } from '../components/HoldingsComparisonChart';
import { SecurityDetailModal } from '../components/SecurityDetailModal';
import { loadPref, savePref } from '../storage/db';

const DEPOT_COMPARE_PREF_KEY = 'depot_compare_v1';

type SortKey = 'marketValue' | 'xirrPct' | 'xirrExDivPct' | 'unrealizedGainPct' | 'unrealizedGain' | 'dayChangePct' | 'dividends' | 'name';

interface HoldingsDashboardProps {
  snapshot: PortfolioSnapshot;
  privacyMode: boolean;
  onOpenResearch?: (securityUuid: string) => void;
}

export function HoldingsDashboard({
  snapshot,
  privacyMode,
  onOpenResearch,
}: HoldingsDashboardProps) {
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('marketValue');
  const [showClosed, setShowClosed] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailHolding, setDetailHolding] = useState<SecurityHolding | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [workbenchInView, setWorkbenchInView] = useState(true);
  const workbenchRef = useRef<HTMLDivElement>(null);

  const ccy = snapshot.baseCurrency;
  const sourceList = showClosed ? snapshot.closedHoldings : snapshot.holdings;

  // Restore saved comparison selection (filtering to securities that exist in this snapshot)
  useEffect(() => {
    const validIds = new Set<string>([
      ...snapshot.holdings.filter((h) => h.security.prices.length >= 2).map((h) => h.security.uuid),
      ...snapshot.closedHoldings
        .filter((h) => h.security.prices.length >= 2)
        .map((h) => h.security.uuid),
    ]);
    void loadPref<string[] | null>(DEPOT_COMPARE_PREF_KEY, null).then((saved) => {
      if (Array.isArray(saved) && saved.length > 0) {
        const cleaned = saved.filter((id) => validIds.has(id)).slice(0, MAX_COMPARE_SECURITIES);
        if (cleaned.length > 0) setCompareIds(cleaned);
      }
    });
  }, [snapshot]);

  // Track whether the top comparison workbench is scrolled out of view (for the mobile/scroll jump pill)
  useEffect(() => {
    const el = workbenchRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => setWorkbenchInView(entry.isIntersecting),
      { threshold: 0.05 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [compareOpen]);

  const updateCompareIds = (next: string[]) => {
    const capped = Array.from(new Set(next)).slice(0, MAX_COMPARE_SECURITIES);
    setCompareIds(capped);
    void savePref(DEPOT_COMPARE_PREF_KEY, capped);
  };

  const scrollToWorkbench = () => {
    workbenchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleRowToggleCompare = (uuid: string) => {
    if (compareIds.includes(uuid)) {
      updateCompareIds(compareIds.filter((id) => id !== uuid));
    } else if (compareIds.length < MAX_COMPARE_SECURITIES) {
      updateCompareIds([...compareIds, uuid]);
      if (!compareOpen) {
        setCompareOpen(true);
        if (!workbenchInView) {
          requestAnimationFrame(() => scrollToWorkbench());
        }
      }
    }
  };

  const handleOpenInCompare = (uuid: string) => {
    if (!compareIds.includes(uuid) && compareIds.length < MAX_COMPARE_SECURITIES) {
      updateCompareIds([...compareIds, uuid]);
    }
    setCompareOpen(true);
    requestAnimationFrame(() => scrollToWorkbench());
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? sourceList.filter(
          (h) =>
            h.security.name.toLowerCase().includes(q) ||
            (h.security.isin?.toLowerCase().includes(q) ?? false) ||
            (h.security.tickerSymbol?.toLowerCase().includes(q) ?? false) ||
            (h.security.wkn?.toLowerCase().includes(q) ?? false) ||
            (h.security.mergedAliases?.some((a) => a.toLowerCase().includes(q)) ?? false)
        )
      : [...sourceList];

    list.sort((a, b) => {
      switch (sortBy) {
        case 'marketValue':
          return b.marketValue - a.marketValue;
        case 'xirrPct':
          return (b.xirrPct ?? -999) - (a.xirrPct ?? -999);
        case 'xirrExDivPct':
          return (b.xirrExDivPct ?? -999) - (a.xirrExDivPct ?? -999);
        case 'unrealizedGainPct':
          return b.unrealizedGainPct - a.unrealizedGainPct;
        case 'unrealizedGain':
          return (showClosed ? b.realizedGain : b.unrealizedGain) - (showClosed ? a.realizedGain : a.unrealizedGain);
        case 'dayChangePct':
          return (b.dayChangePct ?? -999) - (a.dayChangePct ?? -999);
        case 'dividends':
          return b.dividendsReceived - a.dividendsReceived;
        case 'name':
          return a.security.name.localeCompare(b.security.name);
      }
    });
    return list;
  }, [sourceList, query, sortBy, showClosed]);

  const activeAccounts = snapshot.accounts.filter((a) => Math.abs(a.balanceInBase) > 0.01);

  return (
    <div className="space-y-4">
      {/* Collapsible Inline Stock Development & Multi-Stock Comparison Workbench */}
      <div ref={workbenchRef} className="scroll-mt-4">
        <HoldingsComparisonChart
          snapshot={snapshot}
          activeHoldings={sourceList}
          isClosedTab={showClosed}
          open={compareOpen}
          onOpenChange={setCompareOpen}
          selectedIds={compareIds}
          onChangeSelectedIds={updateCompareIds}
        />
      </div>

      {/* Controls */}
      <div className="space-y-2.5">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Wertpapier, ISIN, WKN oder Ticker suchen…"
              className="w-full rounded-xl bg-slate-900 border border-slate-800 pl-10 pr-4 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div className="grid grid-cols-2 sm:inline-flex rounded-xl bg-slate-900 border border-slate-800 p-1 shrink-0">
            <button
              type="button"
              onClick={() => setShowClosed(false)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                !showClosed ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Offen ({snapshot.holdings.length})
            </button>
            <button
              type="button"
              onClick={() => setShowClosed(true)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                showClosed ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Archiv ({snapshot.closedHoldings.length})
            </button>
          </div>
        </div>

        {/* Sort chips — wraps cleanly on mobile */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['marketValue', 'Wert'],
                ['xirrPct', 'XIRR inkl. Div.'],
                ['xirrExDivPct', 'XIRR exkl. Div.'],
                ['unrealizedGainPct', 'Rendite %'],
                ['unrealizedGain', 'Gewinn €'],
                ['dayChangePct', 'Heute %'],
                ['dividends', 'Dividenden'],
                ['name', 'A–Z'],
              ] as Array<[SortKey, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSortBy(key)}
                className={`px-3 py-1 rounded-full text-xs font-medium shrink-0 transition-colors ${
                  sortBy === key
                    ? 'bg-slate-200 text-slate-950 font-semibold'
                    : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <InfoTip
            title="Holdings, FIFO & Position-XIRR"
            body="Zeigt alle offenen Wertpapiere (oder unter „Archiv“ komplett verkaufte Positionen). Einstandswert und realisierte Gewinne werden nach dem deutschen FIFO-Prinzip (First-In, First-Out) inkl. Gebühren berechnet. Tippe auf eine Position für Details, XIRR p.a. und den interaktiven Kurschart mit deinen Kauf-/Verkaufspunkten."
          />
        </div>
      </div>

      {/* Holdings List */}
      <div className="space-y-2">
        {filtered.length === 0 ? (
          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-8 text-center text-sm text-slate-400">
            Keine passenden Wertpapiere gefunden.
          </div>
        ) : (
          filtered.map((h) => {
            const compareIndex = compareIds.indexOf(h.security.uuid);
            const compareColor =
              compareIndex >= 0
                ? COMPARE_PALETTE[compareIndex % COMPARE_PALETTE.length]
                : null;
            const canCompare =
              h.security.prices.length >= 2 &&
              (compareIndex >= 0 || compareIds.length < MAX_COMPARE_SECURITIES);
            return (
              <HoldingRow
                key={h.security.uuid}
                holding={h}
                ccy={ccy}
                privacyMode={privacyMode}
                isClosed={showClosed}
                sortBy={sortBy}
                expanded={expandedId === h.security.uuid}
                compareColor={compareColor}
                canCompare={canCompare}
                atCompareLimit={compareIndex < 0 && compareIds.length >= MAX_COMPARE_SECURITIES}
                onToggleCompare={() => handleRowToggleCompare(h.security.uuid)}
                onOpenInCompare={() => handleOpenInCompare(h.security.uuid)}
                onToggle={() =>
                  setExpandedId((prev) => (prev === h.security.uuid ? null : h.security.uuid))
                }
                onOpenDetail={() => setDetailHolding(h)}
                onOpenResearch={
                  !showClosed && onOpenResearch ? () => onOpenResearch(h.security.uuid) : undefined
                }
              />
            );
          })
        )}
      </div>

      <SecurityDetailModal
        holding={detailHolding}
        snapshot={snapshot}
        privacyMode={privacyMode}
        onClose={() => setDetailHolding(null)}
        onCompare={handleOpenInCompare}
      />

      {/* Scroll-aware floating jump pill when selections exist and workbench is scrolled out of view */}
      {compareIds.length > 0 && !workbenchInView && (
        <div className="fixed bottom-20 sm:bottom-6 left-1/2 -translate-x-1/2 z-30 pointer-events-auto">
          <button
            type="button"
            onClick={() => {
              setCompareOpen(true);
              requestAnimationFrame(() => scrollToWorkbench());
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-indigo-600/95 hover:bg-indigo-500 text-white text-xs font-semibold shadow-2xl shadow-indigo-950/80 border border-indigo-400/40 backdrop-blur-md transition-colors"
          >
            <span className="inline-flex items-center -space-x-1">
              {compareIds.slice(0, 4).map((id, i) => (
                <span
                  key={id}
                  className="w-2.5 h-2.5 rounded-full ring-1 ring-indigo-950"
                  style={{ backgroundColor: COMPARE_PALETTE[i % COMPARE_PALETTE.length] }}
                />
              ))}
            </span>
            <span className="tabular-nums">
              {compareIds.length} im Chart · Nach oben
            </span>
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Cash Accounts */}
      {activeAccounts.length > 0 && (
        <section className="rounded-2xl bg-slate-900/90 border border-slate-800/80 p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <Landmark className="w-4 h-4 text-sky-400" />
            Konten / Liquidität ({activeAccounts.length})
          </div>
          <div className="divide-y divide-slate-800/70">
            {activeAccounts.map((a) => (
              <div key={a.account.uuid} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-100 truncate">{a.account.name}</div>
                  <div className="text-xs text-slate-500">{a.account.currencyCode}</div>
                </div>
                <div
                  className={`text-sm font-bold tabular-nums shrink-0 ${
                    a.balanceInBase >= 0 ? 'text-slate-100' : 'text-rose-400'
                  }`}
                >
                  {formatCurrency(a.balanceInBase, ccy, privacyMode)}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function getActiveSortBadge(
  h: SecurityHolding,
  sortBy: SortKey,
  ccy: string,
  privacyMode: boolean,
  isClosed: boolean
): { label: string; value: string; sub?: string; toneClass: string } | null {
  switch (sortBy) {
    case 'xirrPct':
      return {
        label: 'XIRR inkl. Div.',
        value: h.xirrPct != null ? `${formatPercent(h.xirrPct)} p.a.` : '–',
        toneClass:
          h.xirrPct == null
            ? 'text-slate-400'
            : h.xirrPct >= 0
            ? 'text-emerald-400'
            : 'text-rose-400',
      };
    case 'xirrExDivPct':
      return {
        label: 'XIRR exkl. Div.',
        value: h.xirrExDivPct != null ? `${formatPercent(h.xirrExDivPct)} p.a.` : '–',
        toneClass:
          h.xirrExDivPct == null
            ? 'text-slate-400'
            : h.xirrExDivPct >= 0
            ? 'text-emerald-400'
            : 'text-rose-400',
      };
    case 'unrealizedGainPct':
      return {
        label: 'Rendite',
        value: formatPercent(h.unrealizedGainPct),
        toneClass: h.unrealizedGainPct >= 0 ? 'text-emerald-400' : 'text-rose-400',
      };
    case 'unrealizedGain': {
      const g = isClosed ? h.realizedGain : h.unrealizedGain;
      return {
        label: isClosed ? 'Realisiert' : 'Gewinn',
        value: formatCurrency(g, ccy, privacyMode, { signed: true }),
        toneClass: g >= 0 ? 'text-emerald-400' : 'text-rose-400',
      };
    }
    case 'dayChangePct':
      return {
        label: 'Heute',
        value: h.dayChangePct != null ? formatPercent(h.dayChangePct) : '–',
        sub:
          h.dayChangeValue != null
            ? formatCurrency(h.dayChangeValue, ccy, privacyMode, { signed: true, compact: true })
            : undefined,
        toneClass:
          h.dayChangePct == null
            ? 'text-slate-400'
            : h.dayChangePct >= 0
            ? 'text-emerald-400'
            : 'text-rose-400',
      };
    case 'dividends':
      return {
        label: 'Dividenden',
        value: formatCurrency(h.dividendsReceived, ccy, privacyMode),
        toneClass: h.dividendsReceived > 0 ? 'text-emerald-400' : 'text-slate-400',
      };
    case 'marketValue':
    case 'name':
      return null;
  }
}

function HoldingRow({
  holding: h,
  ccy,
  privacyMode,
  isClosed,
  sortBy,
  expanded,
  compareColor,
  canCompare,
  atCompareLimit,
  onToggleCompare,
  onOpenInCompare,
  onToggle,
  onOpenDetail,
  onOpenResearch,
}: {
  holding: SecurityHolding;
  ccy: string;
  privacyMode: boolean;
  isClosed: boolean;
  sortBy: SortKey;
  expanded: boolean;
  compareColor: string | null;
  canCompare: boolean;
  atCompareLimit: boolean;
  onToggleCompare: () => void;
  onOpenInCompare: () => void;
  onToggle: () => void;
  onOpenDetail: () => void;
  onOpenResearch?: () => void;
}) {
  const gain = isClosed ? h.realizedGain : h.unrealizedGain;
  const gainPos = gain >= 0;
  const sortBadge = getActiveSortBadge(h, sortBy, ccy, privacyMode, isClosed);
  const isCompared = compareColor != null;

  return (
    <div
      className={`rounded-2xl bg-slate-900/90 border overflow-hidden transition-colors ${
        isCompared
          ? 'border-indigo-500/45 shadow-sm shadow-indigo-500/10'
          : 'border-slate-800/80 hover:border-slate-700'
      }`}
    >
      <div className="flex items-stretch">
        {/* 1-Tap Per-Row Compare Toggle */}
        <button
          type="button"
          disabled={!canCompare}
          onClick={onToggleCompare}
          aria-label={
            isCompared
              ? `${h.security.name} aus Kursvergleich entfernen`
              : `${h.security.name} im Kursvergleich anzeigen`
          }
          title={
            h.security.prices.length < 2
              ? 'Keine historischen Kursdaten vorhanden'
              : atCompareLimit
              ? `Max. ${MAX_COMPARE_SECURITIES} Wertpapiere gleichzeitig`
              : isCompared
              ? 'Aus dem Kursvergleich entfernen'
              : 'Im Kursvergleich anzeigen'
          }
          className={`pl-3 pr-1.5 sm:pl-3.5 sm:pr-2 flex items-center justify-center shrink-0 transition-colors ${
            !canCompare
              ? 'opacity-35 cursor-not-allowed'
              : 'hover:bg-slate-800/60 cursor-pointer'
          }`}
        >
          <span
            className={`w-6 h-6 rounded-lg border flex items-center justify-center transition-all ${
              isCompared
                ? 'border-transparent text-slate-950 shadow-sm'
                : 'border-slate-700/90 bg-slate-950/60 text-slate-400 hover:text-indigo-300 hover:border-indigo-500/50'
            }`}
            style={isCompared ? { backgroundColor: compareColor } : undefined}
          >
            {isCompared ? (
              <Check className="w-3.5 h-3.5 stroke-[3]" />
            ) : (
              <GitCompareArrows className="w-3.5 h-3.5" />
            )}
          </span>
        </button>

        <button
          type="button"
          onClick={onToggle}
          className="flex-1 min-w-0 py-3.5 pr-3.5 pl-1.5 sm:py-4 sm:pr-4 sm:pl-2 text-left flex items-center justify-between gap-3"
        >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-slate-100 truncate">{h.security.name}</span>
            {!isClosed && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 tabular-nums shrink-0">
                {h.weightPct.toFixed(1)}%
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-400 tabular-nums">
            {!isClosed ? (
              <>
                <span>{formatShares(h.shares)} Stk.</span>
                <span>•</span>
                <span>{formatCurrency(h.currentPriceInBase, ccy, false)}</span>
                {h.dayChangePct != null && (
                  <span className={h.dayChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    ({formatPercent(h.dayChangePct)} heute)
                  </span>
                )}
              </>
            ) : (
              <span>{h.security.isin || 'Geschlossene Position'}</span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3.5 shrink-0">
          {/* Standard Market Value / Gain block (always shown on sm+, or on mobile when no separate sort metric is active) */}
          <div className={`text-right ${sortBadge ? 'hidden sm:block' : ''}`}>
            <div className="text-sm font-bold text-slate-100 tabular-nums">
              {isClosed
                ? formatCurrency(h.realizedGain, ccy, privacyMode, { signed: true })
                : formatCurrency(h.marketValue, ccy, privacyMode)}
            </div>
            <div className={`text-xs font-semibold tabular-nums ${gainPos ? 'text-emerald-400' : 'text-rose-400'}`}>
              {isClosed
                ? 'Realisiert'
                : `${formatCurrency(h.unrealizedGain, ccy, privacyMode, { signed: true, compact: true })} (${formatPercent(
                    h.unrealizedGainPct
                  )})`}
            </div>
          </div>

          {/* Highlighted Active Sort Metric (displayed additionally on desktop, and prominently on mobile with market value underneath) */}
          {sortBadge && (
            <div className="text-right rounded-xl bg-slate-950/70 border border-slate-700/80 px-2.5 py-1 min-w-[96px] sm:min-w-[118px]">
              <div className="text-[10px] font-medium text-slate-400 leading-tight">
                {sortBadge.label}
              </div>
              <div className={`text-sm font-bold tabular-nums leading-snug ${sortBadge.toneClass}`}>
                {sortBadge.value}
              </div>
              {sortBadge.sub ? (
                <div className="text-[10px] text-slate-400 tabular-nums leading-tight">
                  {sortBadge.sub}
                </div>
              ) : (
                <div className="sm:hidden text-[10px] text-slate-400 tabular-nums leading-tight">
                  {isClosed
                    ? formatCurrency(h.realizedGain, ccy, privacyMode, { signed: true, compact: true })
                    : formatCurrency(h.marketValue, ccy, privacyMode, { compact: true })}
                </div>
              )}
            </div>
          )}

          {expanded ? (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          )}
        </div>
      </button>
      </div>

      {expanded && (
        <div className="px-4 pb-4 pt-2 border-t border-slate-800/80 bg-slate-950/40 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          {!isClosed && (
            <>
              <div>
                <div className="inline-flex items-center gap-1 text-slate-400">
                  <span>Einstandswert (FIFO)</span>
                  <InfoTip
                    title="Einstandswert (FIFO)"
                    body="Anschaffungskosten deiner aktuell noch gehaltenen Stücke nach dem deutschen First-In-First-Out-Prinzip (älteste Käufe werden bei Teilverkäufen zuerst ausgebucht), inklusive anteiliger Kaufgebühren."
                  />
                </div>
                <div className="font-semibold text-slate-200 tabular-nums mt-0.5">
                  {formatCurrency(h.costBasis, ccy, privacyMode)}
                </div>
              </div>
              <div>
                <div className="inline-flex items-center gap-1 text-slate-400">
                  <span>Ø Kaufkurs (FIFO)</span>
                  <InfoTip
                    title="Durchschnittlicher Kaufkurs (FIFO)"
                    body="Gewichteter Einstandskurs je aktuell gehaltenem Stück inkl. anteiliger Kaufgebühren."
                    formula="FIFO-Einstandswert ÷ aktuelle Stückzahl"
                  />
                </div>
                <div className="font-semibold text-slate-200 tabular-nums mt-0.5">
                  {formatCurrency(h.avgBuyPrice, ccy, false)}
                </div>
              </div>
            </>
          )}
          <div>
            <div className="inline-flex items-center gap-1 text-slate-400">
              <span>XIRR inkl. Div. (p.a.)</span>
              <InfoTip
                title="XIRR inkl. Dividenden (p.a.)"
                body="Annualisierte geldgewichtete Gesamtrendite dieser Position (Interner Zinsfuß) unter Berücksichtigung aller Käufe, Verkäufe, des aktuellen Marktwerts sowie sämtlicher zugeflossener Netto-Dividenden."
              />
            </div>
            <div
              className={`font-semibold tabular-nums mt-0.5 ${
                h.xirrPct == null
                  ? 'text-slate-400'
                  : h.xirrPct >= 0
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }`}
            >
              {formatPercent(h.xirrPct)}
            </div>
          </div>
          <div>
            <div className="inline-flex items-center gap-1 text-slate-400">
              <span>XIRR exkl. Div. (p.a.)</span>
              <InfoTip
                title="XIRR exkl. Dividenden (p.a.)"
                body="Reine annualisierte Kursrendite (Interner Zinsfuß) ohne Dividenden-Ausschüttungen. Die Differenz zu „XIRR inkl. Div.“ zeigt direkt den jährlichen Renditebeitrag deiner Dividenden."
              />
            </div>
            <div
              className={`font-semibold tabular-nums mt-0.5 ${
                h.xirrExDivPct == null
                  ? 'text-slate-400'
                  : h.xirrExDivPct >= 0
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }`}
            >
              {formatPercent(h.xirrExDivPct)}
            </div>
          </div>
          <div>
            <div className="inline-flex items-center gap-1 text-slate-400">
              <span>Realisierter G/V</span>
              <InfoTip
                title="Realisierter Gewinn / Verlust"
                body="Bereits durch (Teil-)Verkäufe festgeschriebener Kursgewinn oder -verlust nach FIFO-Methode abzüglich Verkaufsgebühren."
              />
            </div>
            <div
              className={`font-semibold tabular-nums mt-0.5 ${
                h.realizedGain >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {formatCurrency(h.realizedGain, ccy, privacyMode, { signed: true })}
            </div>
          </div>
          <div>
            <div className="inline-flex items-center gap-1 text-slate-400">
              <span>Dividenden (Netto)</span>
              <InfoTip
                title="Erhaltene Netto-Dividenden"
                body="Summe aller bisher für dieses Wertpapier gutgeschriebenen Ausschüttungen nach Abzug von Quellen- und Abgeltungssteuer."
              />
            </div>
            <div className="font-semibold text-emerald-400 tabular-nums mt-0.5">
              {formatCurrency(h.dividendsReceived, ccy, privacyMode)}
            </div>
          </div>
          <div>
            <div className="inline-flex items-center gap-1 text-slate-400">
              <span>Gebühren / Steuern</span>
              <InfoTip
                title="Transaktionsgebühren & Steuern"
                body="Gesamtsumme aller verbuchten Ordergebühren sowie einbehaltenen Steuern (auf Dividenden und Verkäufe) über die gesamte Historie dieser Position."
              />
            </div>
            <div className="font-semibold text-slate-300 tabular-nums mt-0.5">
              {formatCurrency(h.feesPaid, ccy, privacyMode)} / {formatCurrency(h.taxesPaid, ccy, privacyMode)}
            </div>
          </div>
          {(h.security.isin || h.security.wkn || h.security.tickerSymbol) && (
            <div>
              <div className="text-slate-500">Kennung</div>
              <div className="font-mono text-slate-300 mt-0.5 truncate">
                {[h.security.isin, h.security.wkn, h.security.tickerSymbol].filter(Boolean).join(' · ')}
              </div>
            </div>
          )}
          {h.security.mergedAliases && h.security.mergedAliases.length > 0 && (
            <div className="col-span-2 sm:col-span-4 text-[11px] text-indigo-300/90 bg-indigo-500/10 border border-indigo-500/25 rounded-lg px-2.5 py-1.5">
              Automatisch zusammengeführt (gleiche ISIN/WKN) mit:{' '}
              <strong>{h.security.mergedAliases.join(', ')}</strong>
            </div>
          )}
          <div className="col-span-2 sm:col-span-4 pt-1 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenDetail}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/35 text-indigo-300 text-xs font-semibold transition-colors"
            >
              <LineChartIcon className="w-3.5 h-3.5" />
              Kurschart, Kauf-/Verkaufspunkte &amp; Buchungen öffnen
            </button>
            {h.security.prices.length >= 2 && (
              <button
                type="button"
                onClick={onOpenInCompare}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                  isCompared
                    ? 'bg-sky-500/15 hover:bg-sky-500/25 border-sky-500/40 text-sky-200'
                    : 'bg-slate-800/90 hover:bg-slate-800 border-slate-700 text-slate-200'
                }`}
              >
                <GitCompareArrows className="w-3.5 h-3.5" />
                {isCompared ? 'Im Vergleich öffnen' : 'Im Vergleich zeigen'}
              </button>
            )}
            {onOpenResearch && (
              <button
                type="button"
                onClick={onOpenResearch}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-xs font-semibold transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Investment-Research &amp; Steuer-Check
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
