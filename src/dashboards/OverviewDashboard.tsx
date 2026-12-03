import { useMemo, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TrendingDown, TrendingUp, Wallet, Percent, Activity, ShieldAlert } from 'lucide-react';
import type { PortfolioSnapshot, TimeRangeKey } from '../domain/types';
import { formatCurrency, formatPercent, formatShortDate } from '../components/Formatters';
import { InfoTip } from '../components/InfoTip';
import {
  ChartRangeSlider,
  ChartZoomToolbar,
  ZoomableChartBox,
  useChartZoom,
} from '../components/ChartZoomControls';
import { KpiCard } from '../components/KpiCard';
import { TimeRangeSelector } from '../components/TimeRangeSelector';

interface OverviewDashboardProps {
  snapshot: PortfolioSnapshot;
  range: TimeRangeKey;
  onRangeChange: (r: TimeRangeKey) => void;
  privacyMode: boolean;
}

const RANGE_LABELS: Record<TimeRangeKey, string> = {
  '1M': '1M',
  '3M': '3M',
  '6M': '6M',
  YTD: 'YTD',
  '1Y': '1J',
  '3Y': '3J',
  '5Y': '5J',
  ALL: 'Gesamt',
};

export function OverviewDashboard({
  snapshot,
  range,
  onRangeChange,
  privacyMode,
}: OverviewDashboardProps) {
  const [chartMode, setChartMode] = useState<'wealth' | 'ttwror'>('wealth');
  const perf = useMemo(() => snapshot.getPerformance(range), [snapshot, range]);
  const mainZoom = useChartZoom(perf.timeSeries, {
    resetKey: `${range}-${chartMode}`,
    valueKeys: chartMode === 'wealth' ? ['totalValue', 'investedCapital'] : ['ttwrorPct'],
    allowLogScale: chartMode === 'wealth',
  });
  const ccy = snapshot.baseCurrency;
  const rangeLabel = RANGE_LABELS[range];

  const isDayPos = perf.dayChangeValue >= 0;
  const isGainPos = perf.totalGain >= 0;
  const isTtwrorPos = perf.ttwrorPct >= 0;

  return (
    <div className="space-y-4">
      {/* Hero Net Worth Card */}
      <section className="rounded-3xl bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950/50 border border-slate-800/90 p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span>Gesamtvermögen</span>
              <InfoTip
                title="Gesamtvermögen & Verlaufschart"
                body="Summe aller offenen Wertpapier-Marktwerte plus aller Kontosalden (Cash) zum aktuellen Stand. Im Modus „Vermögen“ siehst du deinen Vermögensverlauf (violett) im Vergleich zum kumulierten investierten Kapital (gestrichelt); im Modus „TTWROR %“ die reine prozentuale Wertentwicklung."
                formula="Gesamtvermögen = Wertpapiere + Cash = Investiertes Kapital + Gesamtgewinn"
              />
              <span className="text-slate-600">•</span>
              <span>Stand {formatShortDate(snapshot.asOfDate)}</span>
            </div>
            <div className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white tabular-nums">
              {formatCurrency(perf.totalValue, ccy, privacyMode)}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold tabular-nums ${
                  isDayPos
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : 'bg-rose-500/15 text-rose-400'
                }`}
              >
                {isDayPos ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                Heute {formatCurrency(perf.dayChangeValue, ccy, privacyMode, { signed: true })} (
                {formatPercent(perf.dayChangePct)})
              </span>
              <InfoTip
                title="Tagesveränderung (Heute)"
                body="Wertveränderung deiner offenen Wertpapiere gegenüber dem jeweils vorherigen verfügbaren Schlusskurs — ohne eigene Ein- oder Auszahlungen."
              />
              <span className="text-xs text-slate-400 tabular-nums">
                {snapshot.holdings.length} Positionen
              </span>
            </div>
          </div>

          {/* Chart mode switch */}
          <div className="inline-flex rounded-xl bg-slate-950/80 border border-slate-800 p-1">
            <button
              type="button"
              onClick={() => setChartMode('wealth')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                chartMode === 'wealth' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Vermögen
            </button>
            <button
              type="button"
              onClick={() => setChartMode('ttwror')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                chartMode === 'ttwror' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              TTWROR %
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <TimeRangeSelector value={range} onChange={onRangeChange} />
          <ChartZoomToolbar zoom={mainZoom} />
        </div>

        {/* Main Chart */}
        <ZoomableChartBox zoom={mainZoom} className="h-56 sm:h-72 w-full pt-1">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={mainZoom.slicedData} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
              <defs>
                <linearGradient id="wealthGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#6366f1" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="#6366f1" stopOpacity={0.0} />
                </linearGradient>
                <linearGradient id="ttwrorGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={isTtwrorPos ? '#10b981' : '#f43f5e'} stopOpacity={0.35} />
                  <stop offset="100%" stopColor={isTtwrorPos ? '#10b981' : '#f43f5e'} stopOpacity={0.0} />
                </linearGradient>
              </defs>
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
                scale={mainZoom.yScale}
                domain={mainZoom.yDomain}
                allowDataOverflow
                tick={{ fill: '#64748b', fontSize: 10 }}
                tickLine={false}
                axisLine={false}
                width={52}
                tickFormatter={(v: number) =>
                  chartMode === 'ttwror'
                    ? `${v.toFixed(0)}%`
                    : privacyMode
                    ? '•••'
                    : formatCurrency(v, ccy, false, { compact: true, decimals: 0 }).replace(' €', '')
                }
              />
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
                  if (name === 'ttwrorPct') return [formatPercent(num), 'TTWROR'];
                  if (name === 'investedCapital') return [formatCurrency(num, ccy, privacyMode), 'Investiert'];
                  return [formatCurrency(num, ccy, privacyMode), 'Gesamtvermögen'];
                }}
              />
              {chartMode === 'wealth' && (
                <Area
                  type="monotone"
                  dataKey="totalValue"
                  stroke="#818cf8"
                  strokeWidth={2.2}
                  fill="url(#wealthGrad)"
                  dot={false}
                  isAnimationActive={false}
                />
              )}
              {chartMode === 'wealth' && (
                <Line
                  type="monotone"
                  dataKey="investedCapital"
                  stroke="#94a3b8"
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                  dot={false}
                  isAnimationActive={false}
                />
              )}
              {chartMode === 'ttwror' && (
                <Area
                  type="monotone"
                  dataKey="ttwrorPct"
                  stroke={isTtwrorPos ? '#10b981' : '#f43f5e'}
                  strokeWidth={2.2}
                  fill="url(#ttwrorGrad)"
                  dot={false}
                  isAnimationActive={false}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </ZoomableChartBox>
        <ChartRangeSlider zoom={mainZoom} data={perf.timeSeries} />
      </section>

      {/* Core KPI Grid */}
      <section className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <KpiCard
          label={`TTWROR (${rangeLabel})`}
          value={formatPercent(perf.ttwrorPct)}
          subValue={
            perf.ttwrorAnnualizedPct != null
              ? `Annualisiert: ${formatPercent(perf.ttwrorAnnualizedPct)} p.a.`
              : 'Zeitgewichtete Rendite'
          }
          tone={perf.ttwrorPct >= 0 ? 'positive' : 'negative'}
          icon={<Percent className="w-4 h-4" />}
          info={{
            title: 'TTWROR (True Time-Weighted Rate of Return)',
            body: 'Die zeitgewichtete Rendite misst die reine Anlagestrategie-Performance und eliminiert den Einfluss von Ein- und Auszahlungen. Ideal, um dein Portfolio fair mit ETFs oder Fonds zu vergleichen.',
            formula: 'TTWROR = ∏ (1 + Tagesrendite) − 1',
            tip: 'Wenn dein XIRR höher ist als dein annualisierter TTWROR, hat dein Einzahlungs-Timing (z. B. Nachkaufen in Schwächephasen) zusätzliche Rendite erzeugt.',
          }}
        />
        <KpiCard
          label={`XIRR (${rangeLabel})`}
          value={formatPercent(perf.irrPct)}
          subValue="Interner Zinsfuß / IZF (p.a.)"
          tone={perf.irrPct == null ? 'neutral' : perf.irrPct >= 0 ? 'positive' : 'negative'}
          icon={<Activity className="w-4 h-4" />}
          info={{
            title: 'XIRR / Interner Zinsfuß (IZF p.a.)',
            body: 'Die geldgewichtete, annualisierte Jahresrendite deines tatsächlich investierten Kapitals. Anders als TTWROR berücksichtigt XIRR exakt, wann und wie viel Geld du eingezahlt oder entnommen hast — vergleichbar mit dem Jahreszins eines Sparkontos.',
            formula: '∑ Cashflow_i / (1 + XIRR)^(Tage_i / 365) = 0',
            tip: 'Für Zeiträume unter 1 Jahr wird XIRR hochgerechnet (p.a.) und kann daher stark schwanken — am aussagekräftigsten ab 1J+.',
          }}
        />
        <KpiCard
          label={`Gewinn (${rangeLabel})`}
          value={formatCurrency(perf.totalGain, ccy, privacyMode, { signed: true })}
          subValue={
            range === 'ALL'
              ? `Unrealisiert: ${formatCurrency(perf.unrealizedGain, ccy, privacyMode, { signed: true, compact: true })}`
              : `Startwert: ${formatCurrency(perf.startTotalValue, ccy, privacyMode, { compact: true })}`
          }
          tone={isGainPos ? 'positive' : 'negative'}
          icon={isGainPos ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
          info={{
            title: 'Gesamtgewinn im Zeitraum (Delta)',
            body: 'Der gesamte absolute Vermögenszuwachs aus Anlageerfolg — also alle unrealisierten und realisierten Kursgewinne plus Dividenden und Zinsen abzüglich Steuern und Gebühren (ohne eigene Einzahlungen).',
            formula: 'Gewinn = Endwert − Startwert − Netto-Einlagen',
          }}
        />
        <KpiCard
          label={range === 'ALL' ? 'Investiertes Kapital' : `Netto-Einlagen (${rangeLabel})`}
          value={
            range === 'ALL'
              ? formatCurrency(perf.investedCapital, ccy, privacyMode)
              : formatCurrency(perf.netFlowsInRange, ccy, privacyMode, { signed: true })
          }
          subValue={
            range === 'ALL' ? (
              <div className="space-y-0.5">
                <div>
                  WP-Einstand:{' '}
                  <span className="text-slate-200 font-medium">
                    {formatCurrency(perf.openCostBasisTotal, ccy, privacyMode, { compact: true })}
                  </span>{' '}
                  · Cash:{' '}
                  <span className="text-sky-300 font-medium">
                    {formatCurrency(perf.cashValue, ccy, privacyMode, { compact: true })}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500">
                  Realisierter G/V: {formatCurrency(perf.realizedGain, ccy, privacyMode, { signed: true, compact: true })}
                </div>
              </div>
            ) : (
              <div className="space-y-0.5">
                <div>
                  In WP:{' '}
                  <span className="text-indigo-300 font-medium">
                    {formatCurrency(perf.netSecuritiesInvestedInRange, ccy, privacyMode, { signed: true, compact: true })}
                  </span>{' '}
                  · Δ Cash:{' '}
                  <span className="text-sky-300 font-medium">
                    {formatCurrency(perf.cashDeltaInRange, ccy, privacyMode, { signed: true, compact: true })}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500">
                  Gesamt: {formatCurrency(perf.investedCapital, ccy, privacyMode, { compact: true })} (Cash aktuell:{' '}
                  {perf.totalValue > 0 ? `${((perf.cashValue / perf.totalValue) * 100).toFixed(1)} %` : '0 %'})
                </div>
              </div>
            )
          }
          icon={<Wallet className="w-4 h-4" />}
          info={{
            title: 'Investiertes Kapital, Wertpapier-Käufe & Cash',
            body: 'Bei Teilzeiträumen (z. B. 1J) siehst du deine Netto-Einzahlungen, direkt darunter wie viel netto in Wertpapiere investiert wurde („In WP“ = Käufe − Verkäufe) und wie stark sich dein Cash-Bestand verändert hat („Δ Cash“). Bei „Max“ siehst du dein gesamtes eingezahltes Kapital sowie den aktuellen FIFO-Einstandswert deiner offenen Wertpapiere vs. Cash.',
            tip: 'Hinweis: Da Dividenden, Zinsen und realisierte Gewinne ebenfalls aufs Cash-Konto fließen, können „In WP“ und „Δ Cash“ zusammen leicht höher sein als die reinen Netto-Einlagen.',
          }}
        />
        <KpiCard
          label={range === 'ALL' ? 'Wertpapiere / Cash' : `Δ Wertpapiere (${rangeLabel})`}
          value={
            range === 'ALL'
              ? formatCurrency(perf.securitiesValue, ccy, privacyMode, { compact: true })
              : formatCurrency(perf.securitiesDeltaInRange, ccy, privacyMode, { signed: true, compact: true })
          }
          subValue={
            range === 'ALL' ? (
              <div>
                Cash:{' '}
                <span className="text-sky-300 font-medium">
                  {formatCurrency(perf.cashValue, ccy, privacyMode, { compact: true })}
                </span>{' '}
                ({perf.totalValue > 0 ? `${((perf.cashValue / perf.totalValue) * 100).toFixed(1)} %` : '0 %'})
              </div>
            ) : (
              <div>
                WP aktuell:{' '}
                <span className="text-slate-200 font-medium">
                  {formatCurrency(perf.securitiesValue, ccy, privacyMode, { compact: true })}
                </span>{' '}
                · Cash:{' '}
                <span className="text-sky-300 font-medium">
                  {formatCurrency(perf.cashValue, ccy, privacyMode, { compact: true })}
                </span>
              </div>
            )
          }
          tone={
            range === 'ALL'
              ? 'accent'
              : perf.securitiesDeltaInRange >= 0
              ? 'positive'
              : 'negative'
          }
          info={{
            title: 'Wertpapiere vs. Cash (Liquidität)',
            body: 'Bei „Max“ siehst du den aktuellen Marktwert aller offenen Wertpapiere und deinen Cash-Bestand inkl. Cash-Quote (%). Bei Teilzeiträumen wird der Wertpapier-Zuwachs (Δ Wertpapiere) im Zeitraum sowie der aktuelle Stand von Wertpapieren und Cash angezeigt.',
          }}
        />
        <KpiCard
          label={`Max. Drawdown (${rangeLabel})`}
          value={formatPercent(perf.maxDrawdownPct, true)}
          subValue={`${formatShortDate(perf.rangeStart)} – ${formatShortDate(perf.rangeEnd)}`}
          tone={perf.maxDrawdownPct < -15 ? 'negative' : 'neutral'}
          icon={<ShieldAlert className="w-4 h-4" />}
          info={{
            title: 'Maximaler Drawdown',
            body: 'Der größte prozentuale Rückgang von einem bisherigen Höchststand (Peak) zu einem nachfolgenden Tiefpunkt (Trough) innerhalb des gewählten Zeitraums — gemessen auf Basis der TTWROR-Kurve, sodass Ein-/Auszahlungen das Bild nicht verzerren.',
            tip: 'Ein reines Welt-Aktienportfolio hat historisch oft −30 % bis −50 % Drawdown. Unter −20 % spricht für eine solide Risikosteuerung oder Cash-Puffer.',
          }}
        />
      </section>

      {/* Cashflow & Costs Strip for Selected Range */}
      <section className="rounded-2xl bg-slate-900/90 border border-slate-800/80 p-4">
        <div className="flex items-center gap-1.5 mb-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Erträge &amp; Kosten ({rangeLabel})
          </h3>
          <InfoTip
            title="Erträge & Kosten im Zeitraum"
            body="Zeigt deine im gewählten Zeitraum zugeflossenen Netto-Dividenden (nach Quellen-/Abgeltungssteuer) und Kontozinsen sowie alle angefallenen Steuern und Transaktionsgebühren."
          />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
          <div className="rounded-xl bg-slate-950/60 p-3 border border-slate-800/60">
            <div className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <span>Dividenden (Netto)</span>
              <InfoTip
                title="Netto-Dividenden im Zeitraum"
                body="Alle im gewählten Zeitraum gutgeschriebenen Ausschüttungen deiner Aktien und ETFs nach Abzug von Quellen- und Abgeltungssteuer."
              />
            </div>
            <div className="font-bold text-emerald-400 tabular-nums mt-0.5">
              {formatCurrency(perf.dividendsTotal, ccy, privacyMode)}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/60 p-3 border border-slate-800/60">
            <div className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <span>Zinsen (Netto)</span>
              <InfoTip
                title="Kontozinsen im Zeitraum"
                body="Summe aller Zinsgutschriften (abzüglich Zinsbelastungen) auf deinen Verrechnungs- und Tagesgeldkonten im gewählten Zeitraum."
              />
            </div>
            <div className="font-bold text-sky-400 tabular-nums mt-0.5">
              {formatCurrency(perf.interestTotal, ccy, privacyMode)}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/60 p-3 border border-slate-800/60">
            <div className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <span>Steuern</span>
              <InfoTip
                title="Gezahlte Steuern im Zeitraum"
                body="Summe aller verbuchten Abgeltungs-, Quellen- und Vorabpauschale-Steuern abzüglich Steuerrückerstattungen im gewählten Zeitraum."
              />
            </div>
            <div className="font-bold text-amber-400 tabular-nums mt-0.5">
              {formatCurrency(perf.taxesTotal, ccy, privacyMode)}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/60 p-3 border border-slate-800/60">
            <div className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <span>Gebühren</span>
              <InfoTip
                title="Gebühren im Zeitraum"
                body="Summe aller verbuchten Order-, Depot- und Kontoführungsgebühren im gewählten Zeitraum (laufende ETF-TER-Kosten werden separat unter Analyse → Sleeves & TER ausgewiesen)."
              />
            </div>
            <div className="font-bold text-rose-400 tabular-nums mt-0.5">
              {formatCurrency(perf.feesTotal, ccy, privacyMode)}
            </div>
          </div>
        </div>
      </section>

      {/* Top Positions Quick View */}
      {snapshot.holdings.length > 0 && (
        <section className="rounded-2xl bg-slate-900/90 border border-slate-800/80 p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Größte Positionen
            </h3>
            <span className="text-[11px] text-slate-500">Top 5 nach Marktwert</span>
          </div>
          <div className="divide-y divide-slate-800/70">
            {snapshot.holdings.slice(0, 5).map((h) => (
              <div key={h.security.uuid} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-100 truncate">{h.security.name}</div>
                  <div className="text-xs text-slate-400 tabular-nums">
                    Anteil {formatPercent(h.weightPct, false, 1)}
                    {h.security.isin ? ` • ${h.security.isin}` : ''}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-bold text-slate-100 tabular-nums">
                    {formatCurrency(h.marketValue, ccy, privacyMode)}
                  </div>
                  <div
                    className={`text-xs font-medium tabular-nums ${
                      h.unrealizedGain >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatPercent(h.unrealizedGainPct)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
