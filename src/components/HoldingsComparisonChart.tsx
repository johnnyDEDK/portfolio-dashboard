import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Check,
  ChevronDown,
  ChevronUp,
  LineChart as LineChartIcon,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { PortfolioSnapshot, SecurityHolding, TimeRangeKey } from '../domain/types';
import {
  COMPARE_PALETTE,
  MAX_COMPARE_SECURITIES,
  PORTFOLIO_SERIES_KEY,
  buildHoldingsComparison,
  computeVisibleSeriesReturn,
  rankHoldingsByRangeReturn,
  type ComparisonChartMode,
} from '../domain/holdingsComparison';
import { formatCurrency, formatPercent, formatShortDate } from './Formatters';
import { InfoTip } from './InfoTip';
import { TimeRangeSelector } from './TimeRangeSelector';
import {
  ChartRangeSlider,
  ChartZoomToolbar,
  ZoomableChartBox,
  useChartZoom,
} from './ChartZoomControls';

interface HoldingsComparisonChartProps {
  snapshot: PortfolioSnapshot;
  /** Currently active Depot tab list (open or closed holdings) for quick presets */
  activeHoldings: SecurityHolding[];
  isClosedTab: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedIds: string[];
  onChangeSelectedIds: (next: string[]) => void;
}

export function HoldingsComparisonChart({
  snapshot,
  activeHoldings,
  isClosedTab,
  open,
  onOpenChange,
  selectedIds,
  onChangeSelectedIds,
}: HoldingsComparisonChartProps) {
  const [range, setRange] = useState<TimeRangeKey>('1Y');
  const [activePreset, setActivePreset] = useState<'top5' | 'best5' | 'worst5' | null>(null);
  const [preferredSingleMode, setPreferredSingleMode] = useState<ComparisonChartMode>('price');
  const [showPortfolio, setShowPortfolio] = useState(false);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const pickerRef = useRef<HTMLDivElement>(null);

  const ccy = snapshot.baseCurrency;
  const effectiveMode: ComparisonChartMode =
    selectedIds.length > 1 ? 'indexed' : preferredSingleMode;

  // Close inline picker on outside click
  useEffect(() => {
    if (!pickerOpen) return;
    const onDown = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [pickerOpen]);

  // All securities from open + closed holdings that have >= 2 price points
  const allComparableHoldings = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ holding: SecurityHolding; isClosed: boolean }> = [];
    for (const h of snapshot.holdings) {
      if (h.security.prices.length >= 2 && !seen.has(h.security.uuid)) {
        seen.add(h.security.uuid);
        list.push({ holding: h, isClosed: false });
      }
    }
    for (const h of snapshot.closedHoldings) {
      if (h.security.prices.length >= 2 && !seen.has(h.security.uuid)) {
        seen.add(h.security.uuid);
        list.push({ holding: h, isClosed: true });
      }
    }
    return list;
  }, [snapshot.holdings, snapshot.closedHoldings]);

  const comparableActive = useMemo(
    () => activeHoldings.filter((h) => h.security.prices.length >= 2),
    [activeHoldings]
  );

  const computePresetIds = (kind: 'top5' | 'best5' | 'worst5', targetRange: TimeRangeKey): string[] => {
    if (kind === 'top5') {
      const pool = [...comparableActive].sort((a, b) =>
        isClosedTab ? b.realizedGain - a.realizedGain : b.marketValue - a.marketValue
      );
      return pool.slice(0, 5).map((h) => h.security.uuid);
    }
    const ranked = rankHoldingsByRangeReturn(snapshot, comparableActive, targetRange);
    if (kind === 'best5') {
      return ranked.slice(0, 5).map((r) => r.holding.security.uuid);
    }
    // worst5: lowest return first
    return [...ranked]
      .reverse()
      .slice(0, 5)
      .map((r) => r.holding.security.uuid);
  };

  const applyPreset = (kind: 'top5' | 'best5' | 'worst5', targetRange: TimeRangeKey = range) => {
    const next = computePresetIds(kind, targetRange);
    if (next.length > 0) {
      setActivePreset(kind);
      onChangeSelectedIds(next);
      onOpenChange(true);
    }
  };

  const handleRangeChange = (nextRange: TimeRangeKey) => {
    setRange(nextRange);
    if (activePreset === 'best5' || activePreset === 'worst5') {
      const next = computePresetIds(activePreset, nextRange);
      if (next.length > 0) {
        onChangeSelectedIds(next);
      }
    }
  };

  const handleToggleOpen = () => {
    if (!open && selectedIds.length === 0 && comparableActive.length > 0) {
      // Auto-populate Top 5 on first open so user never lands on an empty chart
      applyPreset('top5');
      return;
    }
    onOpenChange(!open);
  };

  const toggleSecurity = (uuid: string) => {
    setActivePreset(null);
    if (selectedIds.includes(uuid)) {
      onChangeSelectedIds(selectedIds.filter((id) => id !== uuid));
      if (focusedKey === uuid) setFocusedKey(null);
    } else if (selectedIds.length < MAX_COMPARE_SECURITIES) {
      onChangeSelectedIds([...selectedIds, uuid]);
    }
  };

  const comparison = useMemo(
    () =>
      buildHoldingsComparison(
        snapshot,
        selectedIds,
        range,
        effectiveMode,
        showPortfolio && effectiveMode === 'indexed'
      ),
    [snapshot, selectedIds, range, effectiveMode, showPortfolio]
  );

  const valueKeys = useMemo(() => {
    const keys = comparison.series.map((s) => s.key);
    if (showPortfolio && comparison.mode === 'indexed' && keys.length > 0) {
      keys.push(PORTFOLIO_SERIES_KEY);
    }
    return keys;
  }, [comparison.series, comparison.mode, showPortfolio]);

  const zoom = useChartZoom(comparison.rows, {
    resetKey: `${range}-${comparison.mode}-${selectedIds.join(',')}-${showPortfolio}`,
    valueKeys,
    allowLogScale: comparison.mode === 'price',
  });

  // Compute dynamic return badges across the currently visible (possibly zoomed) window
  const visibleReturnsByKey = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const s of comparison.series) {
      map.set(s.key, computeVisibleSeriesReturn(zoom.slicedData, s.key, comparison.mode));
    }
    if (showPortfolio && comparison.mode === 'indexed') {
      map.set(
        PORTFOLIO_SERIES_KEY,
        computeVisibleSeriesReturn(zoom.slicedData, PORTFOLIO_SERIES_KEY, 'indexed')
      );
    }
    return map;
  }, [comparison.series, comparison.mode, zoom.slicedData, showPortfolio]);

  const pickerFiltered = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return allComparableHoldings.slice(0, 40);
    return allComparableHoldings.filter(
      ({ holding: h }) =>
        h.security.name.toLowerCase().includes(q) ||
        (h.security.isin?.toLowerCase().includes(q) ?? false) ||
        (h.security.tickerSymbol?.toLowerCase().includes(q) ?? false) ||
        (h.security.wkn?.toLowerCase().includes(q) ?? false)
    );
  }, [allComparableHoldings, pickerSearch]);

  const seriesMetaByKey = useMemo(
    () => new Map(comparison.series.map((s) => [s.key, s])),
    [comparison.series]
  );

  const singleSeries = comparison.series.length === 1 ? comparison.series[0] : null;
  const atLimit = selectedIds.length >= MAX_COMPARE_SECURITIES;

  // --- COLLAPSED BAR (~48px) ---
  if (!open) {
    return (
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800/90 px-3.5 py-2.5 flex items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={handleToggleOpen}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left group"
        >
          <div className="w-8 h-8 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center shrink-0 group-hover:bg-indigo-500/25 transition-colors">
            <LineChartIcon className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-100">Kursvergleich</span>
              {selectedIds.length > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-[11px] font-semibold text-indigo-300 tabular-nums">
                  <span className="inline-flex items-center -space-x-1">
                    {selectedIds.slice(0, 4).map((id, i) => (
                      <span
                        key={id}
                        className="w-2 h-2 rounded-full ring-1 ring-slate-900"
                        style={{ backgroundColor: COMPARE_PALETTE[i % COMPARE_PALETTE.length] }}
                      />
                    ))}
                  </span>
                  <span>{selectedIds.length} ausgewählt</span>
                </span>
              )}
            </div>
            <p className="hidden sm:block text-xs text-slate-400 truncate">
              Einzelkurs oder bis zu {MAX_COMPARE_SECURITIES} Positionen gleichzeitig vergleichen
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {selectedIds.length === 0 && comparableActive.length > 0 && (
            <button
              type="button"
              onClick={() => applyPreset('top5')}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800/90 hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-slate-200 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              Top 5
            </button>
          )}
          <button
            type="button"
            onClick={handleToggleOpen}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/35 text-xs font-semibold text-indigo-300 transition-colors"
          >
            <span>Öffnen</span>
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  // --- EXPANDED WORKBENCH CARD ---
  return (
    <section className="rounded-3xl bg-slate-900/95 border border-slate-800/90 p-4 sm:p-5 space-y-3.5 shadow-xl shadow-slate-950/40">
      {/* Row 1: Header + Mode Switcher + Portfolio Overlay + Collapse */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center shrink-0">
            <LineChartIcon className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="text-sm sm:text-base font-bold text-slate-100 truncate">
                {selectedIds.length === 1
                  ? 'Kursentwicklung'
                  : selectedIds.length > 1
                  ? `Kursvergleich (${selectedIds.length})`
                  : 'Kursvergleich'}
              </h2>
              <InfoTip
                title="Einzel- & Mehrwertpapier-Kursvergleich"
                body="Im Modus „% Vergleich“ starten alle ausgewählten Wertpapiere bei 0,0 % am Beginn des gewählten Zeitraums (in deiner Basiswährung umgerechnet) — so lassen sich Aktien und ETFs mit völlig unterschiedlichen Kursniveaus fair vergleichen. Bei 1 ausgewähltem Titel kannst du auf „Kurs“ umschalten (inkl. FIFO-Ø-Kaufkurs). Tippe auf ein Chip in der Legende, um eine Linie hervorzuheben."
              />
            </div>
            <p className="text-[11px] text-slate-400">
              {comparison.mode === 'indexed'
                ? `Indexierte Entwicklung in % (${ccy}) · Tippe unten in der Liste zum Hinzufügen`
                : singleSeries
                ? `Kursverlauf in ${ccy}${
                    singleSeries.currencyCode !== ccy ? ` (Original: ${singleSeries.currencyCode})` : ''
                  }`
                : 'Wähle Wertpapiere aus deinem Depot'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Y-Axis Mode Segmented Control */}
          <div className="inline-flex rounded-xl bg-slate-950/80 border border-slate-800 p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setPreferredSingleMode('indexed')}
              className={`px-2.5 py-1 rounded-lg transition-colors ${
                comparison.mode === 'indexed'
                  ? 'bg-indigo-500 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              % Vergleich
            </button>
            <button
              type="button"
              disabled={selectedIds.length > 1}
              onClick={() => setPreferredSingleMode('price')}
              title={
                selectedIds.length > 1
                  ? 'Absoluter Kurs ist nur bei 1 ausgewähltem Wertpapier sinnvoll'
                  : `Kurs in ${ccy} anzeigen`
              }
              className={`px-2.5 py-1 rounded-lg transition-colors ${
                comparison.mode === 'price'
                  ? 'bg-indigo-500 text-white'
                  : selectedIds.length > 1
                  ? 'text-slate-600 cursor-not-allowed'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Kurs ({ccy})
            </button>
          </div>

          {/* Optional Portfolio TTWROR Overlay */}
          {comparison.mode === 'indexed' && selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => setShowPortfolio((v) => !v)}
              title="Eigene Depot-TTWROR-Kurve als gestrichelte Referenzlinie einblenden"
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition-colors ${
                showPortfolio
                  ? 'bg-slate-200 text-slate-950 border-slate-200'
                  : 'bg-slate-950/70 text-slate-300 border-slate-800 hover:border-slate-700'
              }`}
            >
              {showPortfolio ? '✓ Depot' : '+ Depot'}
            </button>
          )}

          {/* Collapse Button */}
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Kursvergleich einklappen"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-800 border border-slate-700/70 text-xs font-medium text-slate-300 transition-colors"
          >
            <ChevronUp className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Einklappen</span>
          </button>
        </div>
      </div>

      {/* Row 2: Timeframe Selector + Quick-Pick Presets & Inline Search Picker */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <TimeRangeSelector value={range} onChange={handleRangeChange} />

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => applyPreset('top5')}
            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
              activePreset === 'top5'
                ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/50'
                : 'bg-slate-950/70 hover:bg-slate-800 text-slate-300 border-slate-800'
            }`}
          >
            Top 5
          </button>
          <button
            type="button"
            onClick={() => applyPreset('best5')}
            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
              activePreset === 'best5'
                ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                : 'bg-slate-950/70 hover:bg-slate-800 text-emerald-300 border-slate-800'
            }`}
          >
            Beste 5
          </button>
          <button
            type="button"
            onClick={() => applyPreset('worst5')}
            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
              activePreset === 'worst5'
                ? 'bg-rose-500/20 text-rose-200 border-rose-400/50'
                : 'bg-slate-950/70 hover:bg-slate-800 text-rose-300 border-slate-800'
            }`}
          >
            Schlechteste 5
          </button>

          {/* Inline Searchable Security Picker */}
          <div className="relative" ref={pickerRef}>
            <button
              type="button"
              onClick={() => setPickerOpen((o) => !o)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/35 transition-colors"
            >
              <Plus className="w-3 h-3" />
              <span>Hinzufügen</span>
            </button>

            {pickerOpen && (
              <div className="absolute right-0 mt-1.5 z-40 w-72 sm:w-80 rounded-2xl bg-slate-900 border border-slate-700/90 shadow-2xl p-2.5 space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={pickerSearch}
                    onChange={(e) => setPickerSearch(e.target.value)}
                    placeholder="Wertpapier, ISIN, Ticker…"
                    autoFocus
                    className="w-full rounded-xl bg-slate-950 border border-slate-800 pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="max-h-60 overflow-y-auto divide-y divide-slate-800/60">
                  {pickerFiltered.length === 0 ? (
                    <div className="py-4 text-center text-xs text-slate-500">
                      Keine passenden Wertpapiere mit Kursdaten.
                    </div>
                  ) : (
                    pickerFiltered.map(({ holding: h, isClosed }) => {
                      const idx = selectedIds.indexOf(h.security.uuid);
                      const isSel = idx >= 0;
                      const disabled = !isSel && atLimit;
                      return (
                        <button
                          key={h.security.uuid}
                          type="button"
                          disabled={disabled}
                          onClick={() => toggleSecurity(h.security.uuid)}
                          className={`w-full py-2 px-2 flex items-center justify-between gap-2 text-left rounded-lg transition-colors ${
                            disabled
                              ? 'opacity-45 cursor-not-allowed'
                              : 'hover:bg-slate-800/70'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-medium text-slate-100 truncate">
                                {h.security.name}
                              </span>
                              {isClosed && (
                                <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 shrink-0">
                                  Archiv
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-500 font-mono truncate">
                              {[h.security.tickerSymbol, h.security.isin].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                              isSel
                                ? 'border-transparent text-slate-950'
                                : 'border-slate-700 text-slate-500'
                            }`}
                            style={
                              isSel
                                ? { backgroundColor: COMPARE_PALETTE[idx % COMPARE_PALETTE.length] }
                                : undefined
                            }
                          >
                            {isSel ? <Check className="w-3 h-3 stroke-[3]" /> : <Plus className="w-3 h-3" />}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
                <div className="flex items-center justify-between text-[10px] text-slate-500 pt-1 border-t border-slate-800">
                  <span>
                    {selectedIds.length} / {MAX_COMPARE_SECURITIES} ausgewählt
                  </span>
                  <button
                    type="button"
                    onClick={() => setPickerOpen(false)}
                    className="text-indigo-400 hover:text-indigo-300 font-semibold"
                  >
                    Fertig
                  </button>
                </div>
              </div>
            )}
          </div>

          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setActivePreset(null);
                onChangeSelectedIds([]);
                setFocusedKey(null);
              }}
              title="Alle aus dem Vergleich entfernen"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors"
            >
              <Trash2 className="w-3 h-3" />
              <span>Leeren</span>
            </button>
          )}
        </div>
      </div>

      {/* Row 3: Interactive Focusable Legend Chips */}
      {comparison.series.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {comparison.series.map((s) => {
            const ret = visibleReturnsByKey.get(s.key) ?? s.periodReturnPct;
            const isFocused = focusedKey === s.key;
            const isDimmed = focusedKey != null && !isFocused;
            return (
              <div
                key={s.key}
                onMouseEnter={() => setFocusedKey(s.key)}
                onMouseLeave={() => setFocusedKey((prev) => (prev === s.key ? null : prev))}
                className={`inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full border text-xs transition-all select-none ${
                  isFocused
                    ? 'bg-slate-800 border-slate-600 shadow-sm'
                    : isDimmed
                    ? 'bg-slate-950/40 border-slate-800/60 opacity-45'
                    : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setFocusedKey((prev) => (prev === s.key ? null : s.key))}
                  className="inline-flex items-center gap-1.5 min-w-0"
                  title="Klicken/Tippen zum Hervorheben dieser Linie"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="font-medium text-slate-200 max-w-[130px] sm:max-w-[180px] truncate">
                    {s.name}
                  </span>
                  {s.isClosed && (
                    <span className="text-[9px] px-1 py-0.2 rounded bg-slate-800 text-slate-400">
                      Archiv
                    </span>
                  )}
                  {s.lateStartLabel && (
                    <span
                      className="text-[9px] px-1 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30"
                      title={`Kursdaten starten erst ab ${s.firstDateInRange} (0%-Basis ab diesem Datum)`}
                    >
                      ab {s.lateStartLabel}
                    </span>
                  )}
                  {ret != null && (
                    <span
                      className={`font-bold tabular-nums ${
                        ret >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {formatPercent(ret)}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => toggleSecurity(s.uuid)}
                  aria-label={`${s.name} entfernen`}
                  className="p-0.5 rounded-full text-slate-500 hover:text-slate-100 hover:bg-slate-700/80 transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}

          {showPortfolio && comparison.mode === 'indexed' && (
            <div
              onMouseEnter={() => setFocusedKey(PORTFOLIO_SERIES_KEY)}
              onMouseLeave={() =>
                setFocusedKey((prev) => (prev === PORTFOLIO_SERIES_KEY ? null : prev))
              }
              className={`inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full border text-xs transition-all ${
                focusedKey === PORTFOLIO_SERIES_KEY
                  ? 'bg-slate-800 border-slate-500'
                  : focusedKey != null
                  ? 'bg-slate-950/40 border-slate-800/60 opacity-45'
                  : 'bg-slate-950/70 border-slate-700/80'
              }`}
            >
              <button
                type="button"
                onClick={() =>
                  setFocusedKey((prev) =>
                    prev === PORTFOLIO_SERIES_KEY ? null : PORTFOLIO_SERIES_KEY
                  )
                }
                className="inline-flex items-center gap-1.5"
              >
                <span className="w-3 h-0.5 border-t-2 border-dashed border-slate-300 shrink-0" />
                <span className="font-medium text-slate-200">Gesamtdepot (TTWROR)</span>
                {visibleReturnsByKey.get(PORTFOLIO_SERIES_KEY) != null && (
                  <span
                    className={`font-bold tabular-nums ${
                      (visibleReturnsByKey.get(PORTFOLIO_SERIES_KEY) ?? 0) >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {formatPercent(visibleReturnsByKey.get(PORTFOLIO_SERIES_KEY) ?? 0)}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowPortfolio(false)}
                aria-label="Gesamtdepot ausblenden"
                className="p-0.5 rounded-full text-slate-500 hover:text-slate-100 hover:bg-slate-700/80"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {zoom.isZoomed && (
            <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-300/90 px-2 py-0.5 rounded-full bg-indigo-500/10 border border-indigo-500/25">
              Ausschnitt
            </span>
          )}
        </div>
      )}

      {/* Row 4: Chart or Empty State */}
      {selectedIds.length === 0 ? (
        <div className="rounded-2xl bg-slate-950/60 border border-dashed border-slate-800 p-6 sm:p-8 text-center space-y-3">
          <p className="text-sm text-slate-300 font-medium">
            Wähle Wertpapiere über das Vergleichs-Symbol in deiner Depot-Liste oder starte direkt mit einem Preset:
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => applyPreset('top5')}
              className="px-3.5 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold transition-colors"
            >
              Top 5 Positionen
            </button>
            <button
              type="button"
              onClick={() => applyPreset('best5')}
              className="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-xs font-semibold transition-colors"
            >
              Beste 5 Performer
            </button>
            <button
              type="button"
              onClick={() => applyPreset('worst5')}
              className="px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 text-xs font-semibold transition-colors"
            >
              Schlechteste 5
            </button>
          </div>
        </div>
      ) : comparison.rows.length < 2 ? (
        <div className="rounded-2xl bg-slate-950/60 border border-slate-800 p-6 text-center text-xs text-slate-400">
          Für die ausgewählten Wertpapiere liegen im Zeitraum <strong>{range}</strong> nicht genügend Kursdaten vor. Wähle einen längeren Zeitraum.
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-end">
            <ChartZoomToolbar zoom={zoom} />
          </div>

          <ZoomableChartBox zoom={zoom} className="h-64 sm:h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={zoom.slicedData}
                margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={(d) => formatShortDate(String(d))}
                  stroke="#64748b"
                  fontSize={11}
                  minTickGap={34}
                  tickLine={false}
                />
                <YAxis
                  domain={zoom.yDomain}
                  scale={zoom.yScale}
                  allowDataOverflow={zoom.isYZoomed || zoom.yScale === 'log'}
                  stroke="#64748b"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  width={comparison.mode === 'indexed' ? 52 : 60}
                  tickFormatter={(v) =>
                    comparison.mode === 'indexed'
                      ? `${Number(v) >= 0 ? '+' : ''}${Number(v).toFixed(0)}%`
                      : formatCurrency(Number(v), ccy, false, { compact: true })
                  }
                />

                {comparison.mode === 'indexed' && (
                  <ReferenceLine y={0} stroke="#475569" strokeDasharray="4 4" />
                )}

                {comparison.mode === 'price' &&
                  singleSeries?.fifoAvgBuyPrice != null && (
                    <ReferenceLine
                      y={singleSeries.fifoAvgBuyPrice}
                      stroke="#f59e0b"
                      strokeDasharray="4 4"
                      label={{
                        value: `FIFO Ø ${formatCurrency(singleSeries.fifoAvgBuyPrice, ccy, false)}`,
                        position: 'insideTopRight',
                        fill: '#fbbf24',
                        fontSize: 10,
                      }}
                    />
                  )}

                <Tooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const sorted = [...payload]
                      .filter((p) => typeof p.value === 'number' && Number.isFinite(p.value))
                      .sort((a, b) => Number(b.value) - Number(a.value));
                    if (sorted.length === 0) return null;

                    return (
                      <div className="rounded-xl bg-slate-950/95 border border-slate-700/90 px-3 py-2.5 shadow-2xl text-xs space-y-1.5 min-w-[190px] max-w-[270px]">
                        <div className="text-[11px] font-semibold text-slate-300 border-b border-slate-800 pb-1">
                          {formatShortDate(String(label))}
                        </div>
                        <div className="space-y-1 tabular-nums">
                          {sorted.map((entry) => {
                            const key = String(entry.dataKey);
                            const val = Number(entry.value);
                            const isPf = key === PORTFOLIO_SERIES_KEY;
                            const meta = seriesMetaByKey.get(key);
                            const displayName = isPf
                              ? 'Gesamtdepot (TTWROR)'
                              : meta?.name ?? key;
                            return (
                              <div
                                key={key}
                                className="flex items-center justify-between gap-3"
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: entry.color || '#cbd5e1' }}
                                  />
                                  <span className="text-slate-200 truncate">{displayName}</span>
                                </div>
                                <span
                                  className={`font-bold shrink-0 ${
                                    comparison.mode === 'indexed'
                                      ? val >= 0
                                        ? 'text-emerald-400'
                                        : 'text-rose-400'
                                      : 'text-slate-100'
                                  }`}
                                >
                                  {comparison.mode === 'indexed'
                                    ? formatPercent(val)
                                    : formatCurrency(val, ccy, false)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  }}
                />

                {comparison.series.map((s) => {
                  const isFocused = focusedKey === s.key;
                  const isDimmed = focusedKey != null && !isFocused;
                  return (
                    <Line
                      key={s.key}
                      type="monotone"
                      dataKey={s.key}
                      name={s.name}
                      stroke={s.color}
                      strokeWidth={isFocused ? 2.8 : comparison.series.length === 1 ? 2.4 : 2}
                      strokeOpacity={isDimmed ? 0.18 : 1}
                      dot={false}
                      activeDot={{ r: 4, strokeWidth: 0 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                  );
                })}

                {showPortfolio && comparison.mode === 'indexed' && (
                  <Line
                    type="monotone"
                    dataKey={PORTFOLIO_SERIES_KEY}
                    name="Gesamtdepot (TTWROR)"
                    stroke="#cbd5e1"
                    strokeWidth={focusedKey === PORTFOLIO_SERIES_KEY ? 2.6 : 1.8}
                    strokeDasharray="5 4"
                    strokeOpacity={
                      focusedKey != null && focusedKey !== PORTFOLIO_SERIES_KEY ? 0.2 : 0.85
                    }
                    dot={false}
                    activeDot={{ r: 3.5, strokeWidth: 0 }}
                    connectNulls
                    isAnimationActive={false}
                  />
                )}
              </LineChart>
            </ResponsiveContainer>
          </ZoomableChartBox>

          <ChartRangeSlider zoom={zoom} data={comparison.rows} />
        </div>
      )}
    </section>
  );
}
