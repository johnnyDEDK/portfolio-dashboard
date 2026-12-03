import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Check, Info, Plus, Search, X, AlertTriangle } from 'lucide-react';
import { isLikelyEtfOrIndex, pickDefaultBenchmarkIds } from '../domain/benchmark';
import type { PortfolioSnapshot, TimeRangeKey } from '../domain/types';
import { formatCurrency, formatPercent, formatShortDate } from '../components/Formatters';
import { InfoTip } from '../components/InfoTip';
import {
  ChartRangeSlider,
  ChartZoomToolbar,
  ZoomableChartBox,
  useChartZoom,
} from '../components/ChartZoomControls';
import { TimeRangeSelector } from '../components/TimeRangeSelector';
import { loadPref, savePref } from '../storage/db';

const PREF_KEY = 'benchmark_selection_v1';

interface BenchmarkDashboardProps {
  snapshot: PortfolioSnapshot;
  range: TimeRangeKey;
  onRangeChange: (r: TimeRangeKey) => void;
  privacyMode: boolean;
}

export function BenchmarkDashboard({
  snapshot,
  range,
  onRangeChange,
  privacyMode,
}: BenchmarkDashboardProps) {
  const [chartMode, setChartMode] = useState<'ttwror' | 'wealth'>('ttwror');
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    pickDefaultBenchmarkIds(snapshot.benchmarkCandidates)
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [filterKind, setFilterKind] = useState<'etfs' | 'all' | 'synthetic'>('etfs');

  // Restore saved benchmark selection from IndexedDB (filtering out IDs not in this file)
  useEffect(() => {
    const validIds = new Set(snapshot.benchmarkCandidates.map((c) => c.id));
    void loadPref<string[] | null>(PREF_KEY, null).then((saved) => {
      if (saved && saved.length > 0) {
        const filtered = saved.filter((id) => validIds.has(id));
        if (filtered.length > 0) {
          setSelectedIds(filtered);
        }
      }
    });
  }, [snapshot.benchmarkCandidates]);

  const updateSelected = (next: string[]) => {
    const capped = next.slice(0, 5);
    setSelectedIds(capped);
    void savePref(PREF_KEY, capped);
  };

  const toggleBenchmark = (id: string) => {
    if (selectedIds.includes(id)) {
      updateSelected(selectedIds.filter((x) => x !== id));
    } else if (selectedIds.length < 5) {
      updateSelected([...selectedIds, id]);
    }
  };

  const comparison = useMemo(
    () => snapshot.compareBenchmarks(range, selectedIds),
    [snapshot, range, selectedIds]
  );

  const filteredCandidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.benchmarkCandidates.filter((c) => {
      if (filterKind === 'synthetic' && c.kind !== 'synthetic') return false;
      if (filterKind === 'etfs') {
        if (c.kind === 'synthetic') return false;
        if (!q && !isLikelyEtfOrIndex(c.name)) return false;
      }
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.isin?.toLowerCase().includes(q) ?? false) ||
        (c.ticker?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [snapshot.benchmarkCandidates, search, filterKind]);

  const ccy = snapshot.baseCurrency;
  const allRows = [comparison.portfolio, ...comparison.benchmarks];
  const chartData = chartMode === 'ttwror' ? comparison.ttwrorSeries : comparison.wealthSeries;
  const chartValueKeys = useMemo(() => allRows.map((r) => r.id), [allRows]);
  const benchZoom = useChartZoom(chartData, {
    resetKey: `${range}-${chartMode}-${chartValueKeys.join(',')}`,
    valueKeys: chartValueKeys,
    allowLogScale: chartMode === 'wealth',
  });

  const barComparisonData = allRows.map((row) => ({
    name: row.name.length > 18 ? row.name.slice(0, 17) + '…' : row.name,
    fullName: row.name,
    xirr: row.xirrPct != null ? Number(row.xirrPct.toFixed(2)) : null,
    ttwrorPa:
      row.ttwrorAnnualizedPct != null
        ? Number(row.ttwrorAnnualizedPct.toFixed(2))
        : Number(row.ttwrorPct.toFixed(2)),
    color: row.color,
  }));

  const showAnnualizedLabel = comparison.portfolio.ttwrorAnnualizedPct != null;

  return (
    <div className="space-y-4">
      {/* Top Chart Card */}
      <section className="rounded-3xl bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950/40 border border-slate-800/90 p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-white">Portfolio vs. ETFs &amp; Benchmarks</h2>
              <InfoTip
                title="Benchmark- & Was-wäre-wenn-Vergleich"
                body="Im Modus „TTWROR %“ starten dein Portfolio und alle gewählten ETFs am Anfang des Zeitraums bei 0 % — für einen fairen Strategie-Vergleich. Im Modus „Was-wäre-wenn (€)“ simulieren wir, was passiert wäre, wenn du jede einzelne Ein- und Auszahlung exakt am selben Tag in den jeweiligen ETF gesteckt hättest."
                tip="So siehst du ehrlich, ob deine aktive Auswahl einen einfachen Welt-ETF nach Sparplan-Timing (XIRR) geschlagen hat."
              />
            </div>
            <p className="text-xs text-slate-400">
              {chartMode === 'ttwror'
                ? 'Zeitgewichtete Rendite (TTWROR %) im direkten Vergleich'
                : 'Was-wäre-wenn: Gleiche Ein- & Auszahlungen komplett in den jeweiligen ETF investiert'}
            </p>
          </div>

          <div className="inline-flex rounded-xl bg-slate-950/80 border border-slate-800 p-1">
            <button
              type="button"
              onClick={() => setChartMode('ttwror')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                chartMode === 'ttwror' ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              TTWROR %
            </button>
            <button
              type="button"
              onClick={() => setChartMode('wealth')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                chartMode === 'wealth' ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Was-wäre-wenn (€)
            </button>
          </div>
        </div>

        <TimeRangeSelector value={range} onChange={onRangeChange} />

        {/* Active series chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-500/20 border border-indigo-500/40 text-xs font-semibold text-indigo-200">
            <span className="w-2.5 h-2.5 rounded-full bg-indigo-400" />
            Mein Portfolio
          </span>
          {comparison.benchmarks.map((b) => (
            <span
              key={b.id}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-800/90 border border-slate-700 text-xs font-medium text-slate-200 max-w-[220px]"
            >
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: b.color }} />
              <span className="truncate">{b.name}</span>
              <button
                type="button"
                onClick={() => toggleBenchmark(b.id)}
                className="text-slate-400 hover:text-white ml-0.5 shrink-0"
                aria-label={`${b.name} entfernen`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-900 hover:bg-slate-800 border border-dashed border-slate-600 text-xs font-semibold text-slate-300"
          >
            <Plus className="w-3.5 h-3.5" />
            {pickerOpen ? 'Auswahl schließen' : `ETF wählen (${selectedIds.length}/5)`}
          </button>
        </div>

        {/* Inline ETF Picker */}
        {pickerOpen && (
          <div className="rounded-2xl bg-slate-950/90 border border-slate-800 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ETF, Index, Wertpapier oder ISIN suchen…"
                  className="w-full rounded-xl bg-slate-900 border border-slate-700 pl-9 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
                />
              </div>
              <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-0.5 text-xs">
                {(
                  [
                    ['etfs', 'ETFs / Indizes'],
                    ['all', 'Alle Wertpapiere'],
                    ['synthetic', 'Referenz %'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setFilterKind(k)}
                    className={`px-2.5 py-1 rounded-lg font-medium transition-colors ${
                      filterKind === k ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto divide-y divide-slate-800/70 rounded-xl border border-slate-800/80 bg-slate-900/50">
              {filteredCandidates.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  Keine Treffer. Schalte auf „Alle Wertpapiere“ um.
                </div>
              ) : (
                filteredCandidates.map((c) => {
                  const selected = selectedIds.includes(c.id);
                  const disabled = !selected && selectedIds.length >= 5;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => toggleBenchmark(c.id)}
                      className={`w-full px-3 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                        selected
                          ? 'bg-indigo-500/15 text-white'
                          : disabled
                          ? 'opacity-40 cursor-not-allowed'
                          : 'hover:bg-slate-800/60 text-slate-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{c.name}</div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {c.kind === 'synthetic'
                            ? 'Konstante jährliche Vergleichsrendite'
                            : [
                                c.isin,
                                c.priceStartDate ? `Kurse ab ${formatShortDate(c.priceStartDate)}` : null,
                                c.isHeld ? 'Im Depot' : 'Nicht im Depot',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                        </div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 border ${
                          selected
                            ? 'bg-indigo-500 border-indigo-400 text-white'
                            : 'border-slate-700 text-transparent'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  );
                })
              )}
            </div>
            <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 shrink-0 text-slate-400" />
              Bis zu 5 Benchmarks gleichzeitig vergleichbar. Weitere ETFs (z. B. MSCI World / S&amp;P 500) kannst du direkt in Portfolio Performance anlegen.
            </p>
          </div>
        )}

        {/* Main Multi-Line Chart */}
        <div className="flex justify-end">
          <ChartZoomToolbar zoom={benchZoom} />
        </div>
        <ZoomableChartBox zoom={benchZoom} className="h-64 sm:h-80 w-full pt-1">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={benchZoom.slicedData} margin={{ top: 8, right: 8, left: -2, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={formatShortDate}
                tick={{ fill: '#64748b', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                minTickGap={36}
              />
              <YAxis
                scale={benchZoom.yScale}
                domain={benchZoom.yDomain}
                allowDataOverflow
                tick={{ fill: '#64748b', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                width={62}
                tickFormatter={(v: number) =>
                  chartMode === 'ttwror'
                    ? `${v.toFixed(0)}%`
                    : privacyMode
                    ? '•••'
                    : formatCurrency(v, ccy, false, { compact: true, decimals: 0 }).replace(' €', '')
                }
              />
              {chartMode === 'ttwror' && <ReferenceLine y={0} stroke="#334155" strokeDasharray="3 3" />}
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0f172a',
                  borderColor: '#334155',
                  borderRadius: '0.75rem',
                  fontSize: '12px',
                }}
                labelFormatter={(label) => formatShortDate(String(label))}
                formatter={(value, name) => {
                  const num = Number(value ?? 0);
                  const row = allRows.find((r) => r.id === name);
                  const label = row?.name ?? String(name);
                  return [
                    chartMode === 'ttwror'
                      ? formatPercent(num)
                      : formatCurrency(num, ccy, privacyMode),
                    label,
                  ];
                }}
              />
              <Line
                type="monotone"
                dataKey="portfolio"
                name="portfolio"
                stroke="#818cf8"
                strokeWidth={2.6}
                dot={false}
                isAnimationActive={false}
              />
              {comparison.benchmarks.map((b) => (
                <Line
                  key={b.id}
                  type="monotone"
                  dataKey={b.id}
                  name={b.id}
                  stroke={b.color}
                  strokeWidth={2}
                  strokeDasharray={b.kind === 'synthetic' ? '5 4' : undefined}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </ZoomableChartBox>
        <ChartRangeSlider zoom={benchZoom} data={chartData} />
      </section>

      {/* XIRR vs TTWROR Visual Bar Comparison */}
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-slate-100">
              XIRR vs. {showAnnualizedLabel ? 'TTWROR (p.a.)' : 'TTWROR'} im Vergleich
            </h3>
            <InfoTip
              title="Warum weichen XIRR und TTWROR voneinander ab?"
              body="TTWROR bewertet jeden Tag gleich (reine Kurs-/Dividenden-Performance). XIRR gewichtet Zeiten mit viel investiertem Kapital stärker. Wenn dein XIRR über dem TTWROR liegt, hast du besonders erfolgreich in günstigen Marktphasen nachgekauft."
            />
          </div>
          <p className="text-xs text-slate-400">
            XIRR berücksichtigt deinen genauen Einzahlungszeitpunkt (Sparplan/DCA-Simulation); TTWROR misst die reine Wertentwicklung ohne Cashflow-Timing.
          </p>
        </div>
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={barComparisonData} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: '#94a3b8', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                tick={{ fill: '#64748b', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => `${v}%`}
              />
              <ReferenceLine y={0} stroke="#334155" />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0f172a',
                  borderColor: '#334155',
                  borderRadius: '0.75rem',
                  fontSize: '12px',
                }}
                formatter={(value, name) => [
                  formatPercent(Number(value ?? 0)),
                  name === 'xirr' ? 'XIRR (p.a.)' : showAnnualizedLabel ? 'TTWROR (p.a.)' : 'TTWROR',
                ]}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="xirr" name="XIRR (p.a.)" fill="#818cf8" radius={[4, 4, 0, 0]} />
              <Bar
                dataKey="ttwrorPa"
                name={showAnnualizedLabel ? 'TTWROR (p.a.)' : 'TTWROR'}
                fill="#10b981"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Detailed Comparison Cards / Table */}
      <section className="space-y-2.5">
        <div className="flex items-center gap-1.5 px-1">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Kennzahlen-Vergleich ({formatShortDate(comparison.rangeStart)} – {formatShortDate(comparison.rangeEnd)})
          </h3>
          <InfoTip
            title="Alpha, Beta, Korrelation & Up/Down-Capture"
            body="Alpha = Mehrrendite deines Portfolios gegenüber dem ETF. Beta misst deine Marktsensitivität (Beta 0,8 = bei −10 % Markt fällt dein Depot im Schnitt −8 %). Up-Capture zeigt, wie viel % der positiven Markttage du mitnimmst; Down-Capture, wie viel % der Verlusttage dich treffen."
            tip="Ideal ist ein asymmetrisches Profil: Up-Capture möglichst hoch und Down-Capture deutlich niedriger (z. B. 90 % Up / 70 % Down)."
          />
        </div>
        <div className="space-y-2.5">
          {allRows.map((row) => {
            const isPortfolio = row.kind === 'portfolio';
            return (
              <div
                key={row.id}
                className={`rounded-2xl p-4 border space-y-3 ${
                  isPortfolio
                    ? 'bg-indigo-950/35 border-indigo-500/40'
                    : 'bg-slate-900/90 border-slate-800/80'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-3 h-3 rounded-full shrink-0"
                      style={{ backgroundColor: row.color }}
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate">{row.name}</div>
                      {row.coverageWarning && (
                        <div className="text-[11px] text-amber-400 flex items-center gap-1 mt-0.5">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          {row.coverageWarning}
                        </div>
                      )}
                    </div>
                  </div>
                  {!isPortfolio && row.alphaXirrPct != null && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums shrink-0 ${
                        row.alphaXirrPct >= 0
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-rose-500/15 text-rose-400'
                      }`}
                    >
                      Portfolio {formatPercent(row.alphaXirrPct)} XIRR
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                  <div>
                    <div className="inline-flex items-center gap-1 text-slate-400">
                      <span>XIRR (p.a.)</span>
                      <InfoTip
                        title="XIRR (p.a.) im Benchmark-Vergleich"
                        body="Annualisierte geldgewichtete Rendite unter Berücksichtigung deiner exakten Ein- und Auszahlungszeitpunkte. Beim Benchmark wird simuliert, als hättest du alle Cashflows exakt an denselben Tagen in den ETF investiert."
                      />
                    </div>
                    <div
                      className={`text-sm font-bold tabular-nums mt-0.5 ${
                        row.xirrPct == null
                          ? 'text-slate-400'
                          : row.xirrPct >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {formatPercent(row.xirrPct)}
                    </div>
                  </div>

                  <div>
                    <div className="inline-flex items-center gap-1 text-slate-400">
                      <span>TTWROR</span>
                      <InfoTip
                        title="TTWROR & Alpha"
                        body="Zeitgewichtete Gesamtrendite im Zeitraum ohne Einfluss deiner Ein- und Auszahlungen. Alpha zeigt die Über- bzw. Unterrendite deines Portfolios gegenüber diesem Benchmark über den exakt gleichen Überlappungszeitraum."
                      />
                    </div>
                    <div
                      className={`text-sm font-bold tabular-nums mt-0.5 ${
                        row.ttwrorPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {formatPercent(row.ttwrorPct)}
                    </div>
                    {!isPortfolio && (
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        Alpha: {formatPercent(row.alphaTtwrorPct)}
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="inline-flex items-center gap-1 text-slate-400">
                      <span>TTWROR p.a.</span>
                      <InfoTip
                        title="Annualisierter TTWROR (p.a.)"
                        body="Auf eine durchschnittliche Jahresrendite (CAGR) umgerechnete zeitgewichtete Performance — ab Zeiträumen von 1 Jahr sinnvoll vergleichbar."
                      />
                    </div>
                    <div className="text-sm font-semibold text-slate-200 tabular-nums mt-0.5">
                      {formatPercent(row.ttwrorAnnualizedPct)}
                    </div>
                  </div>

                  <div>
                    <div className="inline-flex items-center gap-1 text-slate-400">
                      <span>{isPortfolio ? 'Endwert' : 'Was-wäre-wenn'}</span>
                      <InfoTip
                        title={isPortfolio ? 'Aktueller Endwert' : 'Was-wäre-wenn Simulation (€)'}
                        body={
                          isPortfolio
                            ? 'Dein tatsächliches Gesamtvermögen am Ende des gewählten Zeitraums.'
                            : 'Hypothetischer Endwert, wenn du das Startkapital und jede einzelne Ein-/Auszahlung exakt am selben Tag komplett in diesen Benchmark investiert hättest. Darunter der Euro-Vorsprung oder -Rückstand deines Depots.'
                        }
                      />
                    </div>
                    <div className="text-sm font-semibold text-slate-100 tabular-nums mt-0.5">
                      {row.hypotheticalEndValue != null
                        ? formatCurrency(row.hypotheticalEndValue, ccy, privacyMode, { compact: true })
                        : '–'}
                    </div>
                    {!isPortfolio && row.hypotheticalDiffValue != null && (
                      <div
                        className={`text-[11px] tabular-nums font-medium ${
                          row.hypotheticalDiffValue >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {row.hypotheticalDiffValue >= 0 ? 'Portfolio ' : 'Portfolio '}
                        {formatCurrency(row.hypotheticalDiffValue, ccy, privacyMode, {
                          signed: true,
                          compact: true,
                        })}
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="inline-flex items-center gap-1 text-slate-400">
                      <span>Max. Drawdown</span>
                      <InfoTip
                        title="Maximaler Drawdown"
                        body="Größter prozentualer Rückgang von einem Zwischenhoch zum nachfolgenden Tief innerhalb des gewählten Zeitraums."
                      />
                    </div>
                    <div className="text-sm font-semibold text-slate-200 tabular-nums mt-0.5">
                      {formatPercent(row.maxDrawdownPct)}
                    </div>
                  </div>

                  <div>
                    <div className="inline-flex items-center gap-1 text-slate-400">
                      <span>Volatilität (p.a.)</span>
                      <InfoTip
                        title="Annualisierte Volatilität (p.a.)"
                        body="Standardabweichung der täglichen Renditen skaliert auf ein Börsenjahr (× √252). Je niedriger, desto ruhiger der Kursverlauf."
                      />
                    </div>
                    <div className="text-sm font-semibold text-slate-200 tabular-nums mt-0.5">
                      {formatPercent(row.volatilityPct, false)}
                    </div>
                  </div>
                </div>

                {!isPortfolio && (row.beta != null || row.upCapturePct != null) && (
                  <div className="pt-2.5 border-t border-slate-800/70 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-slate-400 tabular-nums">
                    {row.beta != null && (
                      <span className="inline-flex items-center gap-1">
                        Beta: <strong className="text-slate-200">{row.beta.toFixed(2)}</strong>
                        <InfoTip
                          title="Portfolio-Beta"
                          body="Misst, wie stark dein Depot auf Bewegungen dieses Benchmarks reagiert. Beta 0,80 = bei ±10 % Benchmark bewegt sich dein Depot im Schnitt ±8 %."
                          formula="Cov(r_Portfolio, r_Benchmark) ÷ Var(r_Benchmark)"
                        />
                      </span>
                    )}
                    {row.correlation != null && (
                      <span className="inline-flex items-center gap-1">
                        Korrelation: <strong className="text-slate-200">{row.correlation.toFixed(2)}</strong>
                        <InfoTip
                          title="Pearson-Korrelation zum Benchmark"
                          body="Misst den statistischen Gleichlauf (−1 bis +1) zwischen deinem Portfolio und diesem Benchmark. Werte nahe 1,0 bedeuten nahezu parallele Entwicklung."
                        />
                      </span>
                    )}
                    {row.upCapturePct != null && (
                      <span className="inline-flex items-center gap-1">
                        Up-Capture: <strong className="text-emerald-400">{row.upCapturePct.toFixed(0)} %</strong>
                        <InfoTip
                          title="Up-Capture Ratio"
                          body="Zeigt, wie viel Prozent der Gewinne du an positiven Handelstagen dieses Benchmarks mitnimmst. Über 100 % bedeutet stärkere Aufwärtsbewegung als der Benchmark."
                        />
                      </span>
                    )}
                    {row.downCapturePct != null && (
                      <span className="inline-flex items-center gap-1">
                        Down-Capture: <strong className="text-amber-300">{row.downCapturePct.toFixed(0)} %</strong>
                        <InfoTip
                          title="Down-Capture Ratio"
                          body="Zeigt, wie viel Prozent der Verluste an negativen Tagen dieses Benchmarks bei dir ankommen. Unter 100 % bedeutet besseren Schutz in Abwärtsphasen."
                        />
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
