import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ShieldAlert,
  Wallet,
  Target,
  Layers,
  Award,
  Receipt,
  Sparkles,
  Flame,
  TrendingDown,
  TrendingUp,
  Info,
} from 'lucide-react';
import { runMonteCarloProjection } from '../domain/analytics';
import { computeLookThroughReport } from '../domain/lookthrough';
import { computeMacroStressTests, computeMctrRiskBudget } from '../domain/portfolioRiskBudget';
import { LookThroughSection } from './LookThroughSection';
import {
  NetSwrCalculatorBlock,
  RiskParityAndVarBlock,
  SleevesAndAuditSection,
  TaxCockpitSection,
} from './ProAuditSections';
import type { PortfolioSnapshot } from '../domain/types';
import {
  formatCurrency,
  formatMonthLabel,
  formatPercent,
  formatShortDate,
  MONTH_NAMES_SHORT,
} from '../components/Formatters';
import { InfoTip } from '../components/InfoTip';
import {
  ChartRangeSlider,
  ChartZoomToolbar,
  ZoomableChartBox,
  useChartZoom,
} from '../components/ChartZoomControls';
import { KpiCard } from '../components/KpiCard';

type SubTab = 'risk' | 'cash' | 'attribution' | 'lookthrough' | 'sleeves' | 'tax' | 'forecast';

interface AnalyticsDashboardProps {
  snapshot: PortfolioSnapshot;
  privacyMode: boolean;
}

export function AnalyticsDashboard({ snapshot, privacyMode }: AnalyticsDashboardProps) {
  const [subTab, setSubTab] = useState<SubTab>('risk');
  const deep = useMemo(() => snapshot.getDeepAnalytics(), [snapshot]);
  const audit = useMemo(() => snapshot.getProAudit(), [snapshot]);
  const perfAll = useMemo(() => snapshot.getPerformance('ALL'), [snapshot]);

  return (
    <div className="space-y-4">
      {/* Sub-navigation pills — wraps cleanly on mobile so all 7 sections are immediately visible */}
      <div
        role="tablist"
        aria-label="Analyse-Bereiche"
        className="flex flex-wrap items-center gap-1.5"
      >
        {(
          [
            ['risk', 'Risiko', ShieldAlert],
            ['cash', 'Cash & Real', Wallet],
            ['attribution', 'Attribution', Target],
            ['lookthrough', 'Durchleuchtung', Layers],
            ['sleeves', 'Sleeves & TER', Award],
            ['tax', 'Steuer-Cockpit', Receipt],
            ['forecast', 'Prognose & FI', Sparkles],
          ] as const
        ).map(([id, label, Icon]) => {
          const active = subTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSubTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl text-xs font-semibold transition-colors ${
                active
                  ? 'bg-indigo-500 text-white shadow-sm shadow-indigo-500/30'
                  : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              {label}
            </button>
          );
        })}
      </div>

      {subTab === 'risk' && (
        <>
          <RiskSection deep={deep} audit={audit} ccy={snapshot.baseCurrency} privacyMode={privacyMode} />
          <ForwardRiskAndStressSection snapshot={snapshot} privacyMode={privacyMode} />
        </>
      )}
      {subTab === 'cash' && (
        <CashAndTaxSection deep={deep} totalValue={perfAll.totalValue} ccy={snapshot.baseCurrency} privacyMode={privacyMode} />
      )}
      {subTab === 'attribution' && (
        <AttributionSection
          deep={deep}
          openCount={snapshot.holdings.length}
          ccy={snapshot.baseCurrency}
          privacyMode={privacyMode}
        />
      )}
      {subTab === 'lookthrough' && (
        <LookThroughSection snapshot={snapshot} privacyMode={privacyMode} />
      )}
      {subTab === 'sleeves' && (
        <SleevesAndAuditSection audit={audit} ccy={snapshot.baseCurrency} privacyMode={privacyMode} />
      )}
      {subTab === 'tax' && (
        <TaxCockpitSection audit={audit} ccy={snapshot.baseCurrency} privacyMode={privacyMode} />
      )}
      {subTab === 'forecast' && (
        <ForecastAndStressSection
          deep={deep}
          audit={audit}
          totalValue={perfAll.totalValue}
          securitiesValue={perfAll.securitiesValue}
          cashValue={perfAll.cashValue}
          ccy={snapshot.baseCurrency}
          privacyMode={privacyMode}
        />
      )}
    </div>
  );
}

// ============================================================================
// SUB-TAB 1: RISK & CONSISTENCY
// ============================================================================

function RiskSection({
  deep,
  audit,
  ccy,
  privacyMode,
}: {
  deep: ReturnType<PortfolioSnapshot['getDeepAnalytics']>;
  audit: ReturnType<PortfolioSnapshot['getProAudit']>;
  ccy: string;
  privacyMode: boolean;
}) {
  const r = deep.risk;
  const ddZoom = useChartZoom(r.underwaterSeries, {
    valueKeys: ['drawdownPct'],
    allowLogScale: false,
  });
  const [rollingWin, setRollingWin] = useState<1 | 3 | 5>(() =>
    r.rolling.some((x) => x.windowYears === 3) ? 3 : (r.rolling[0]?.windowYears ?? 1)
  );
  const currentRolling = r.rolling.find((x) => x.windowYears === rollingWin) ?? r.rolling[0];

  return (
    <div className="space-y-4">
      {/* Risk KPI Grid */}
      <section className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <KpiCard
          label="Sharpe Ratio"
          value={r.sharpeRatio0 != null ? r.sharpeRatio0.toFixed(2) : '–'}
          subValue={
            r.sharpeRatio2 != null
              ? `Bei 2 % risikofrei: ${r.sharpeRatio2.toFixed(2)}`
              : 'Rendite / Volatilität'
          }
          tone={(r.sharpeRatio0 ?? 0) >= 0.8 ? 'positive' : 'neutral'}
          info={{
            title: 'Sharpe Ratio',
            body: 'Misst deine risikoadjustierte Rendite: Wie viel Jahresrendite (CAGR) bekommst du pro Einheit Schwankung (Volatilität)? Der Hauptwert nutzt 0 % risikofreien Zins (wie Portfolio Performance), darunter siehst du den Wert mit 2 % risikofreiem Zins.',
            formula: 'Sharpe = (Rendite p.a. − risikofreier Zins) / Volatilität p.a.',
            tip: 'Ab 0,5 solide, ab 0,8 gut, über 1,0 sehr stark für ein langfristiges Portfolio.',
          }}
        />
        <KpiCard
          label="Sortino / Calmar"
          value={r.sortinoRatio != null ? r.sortinoRatio.toFixed(2) : '–'}
          subValue={`Calmar: ${r.calmarRatio != null ? r.calmarRatio.toFixed(2) : '–'} (CAGR / MaxDD)`}
          tone={(r.sortinoRatio ?? 0) >= 1.0 ? 'positive' : 'neutral'}
          info={{
            title: 'Sortino Ratio & Calmar Ratio',
            body: 'Die Sortino Ratio verbessert die Sharpe Ratio, indem sie nur negative Schwankungen (Abwärtsrisiko) bestraft — starke Aufwärtsbewegungen schaden dem Wert nicht. Die Calmar Ratio setzt deine Jahresrendite ins Verhältnis zum schlimmsten historischen Drawdown.',
            formula: 'Sortino = CAGR / Semivolatilität · Calmar = CAGR / |Max. Drawdown|',
            tip: 'Sortino > 1,0 und Calmar > 0,5 gelten als attraktives Chance-Risiko-Verhältnis.',
          }}
        />
        <KpiCard
          label="Volatilität / Semivola"
          value={formatPercent(r.volatilityPct, false)}
          subValue={`Downside (Semivola): ${formatPercent(r.semivolatilityPct, false)}`}
          info={{
            title: 'Volatilität & Semivolatilität (p.a.)',
            body: 'Die annualisierte Standardabweichung deiner täglichen Handelstags-Renditen. Sie beschreibt, wie stark dein Depot schwankt. Die Semivolatilität berücksichtigt ausschließlich Verlusttage.',
            formula: 'Volatilität p.a. = StdAbw(Tagesrenditen) × √252',
            tip: 'Weltweite Aktien-ETFs liegen typischerweise bei 14–18 % p.a.; Werte unter 14 % zeigen eine ruhigere Entwicklung (z. B. durch Cash-Puffer).',
          }}
        />
        <KpiCard
          label="Max. Drawdown & Dauer"
          value={formatPercent(r.maxDrawdownPct)}
          subValue={`Längste Talfahrt: ${r.maxDrawdownDurationDays} Tage`}
          tone="negative"
          info={{
            title: 'Maximaler Drawdown & Erholungsdauer',
            body: 'Der tiefste prozentuale Verlust vom Hoch zum Tief sowie die längste Zeitspanne in Kalendertagen, in der dein Portfolio unterhalb seines bisherigen Allzeithochs lag.',
            tip: 'Die Dauer ist psychologisch oft entscheidender als die Tiefe — sie zeigt, wie viel Geduld deine Strategie in Bärenmärkten erfordert.',
          }}
        />
        <KpiCard
          label="Aktueller Drawdown"
          value={formatPercent(r.currentDrawdownPct)}
          subValue={
            r.daysSincePeak === 0 ? 'Allzeithoch (ATH)!' : `${r.daysSincePeak} Tage seit letztem ATH`
          }
          tone={r.currentDrawdownPct > -1 ? 'positive' : 'neutral'}
          info={{
            title: 'Aktueller Drawdown (Abstand zum ATH)',
            body: 'Wie weit liegt deine TTWROR-Performancekurve heute unterhalb ihres höchsten jemals erreichten Stands (Allzeithoch / ATH)? 0,00 % bedeutet ein neues Allzeithoch.',
          }}
        />
        <KpiCard
          label="Positive Monate"
          value={formatPercent(r.positiveMonthsPct, false, 1)}
          subValue={
            r.bestMonth && r.worstMonth
              ? `Best ${formatPercent(r.bestMonth.pct, true, 1)} · Worst ${formatPercent(r.worstMonth.pct, true, 1)}`
              : undefined
          }
          tone={r.positiveMonthsPct >= 55 ? 'positive' : 'neutral'}
          info={{
            title: 'Monatliche Trefferquote (Win-Rate)',
            body: 'Prozentsatz aller Kalendermonate seit Depotstart, die mit positiver TTWROR-Rendite abgeschlossen wurden — plus dein stärkster und schwächster Einzelmonat.',
            tip: 'Bei breit gestreuten Aktienportfolios schließen historisch ca. 58–65 % aller Monate im Plus.',
          }}
        />
      </section>

      {/* Underwater Drawdown Chart */}
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-100">Underwater-Chart (Drawdown-Verlauf)</h3>
              <InfoTip
                title="Underwater-Chart (Verlustphasen)"
                body="Stellt grafisch dar, wann dein Portfolio „unter Wasser“ (unterhalb seines bisherigen Allzeithochs) war. Jedes Mal, wenn die rote Linie wieder 0 % berührt, wurde ein neues Allzeithoch erreicht."
              />
            </div>
            <p className="text-xs text-slate-400">
              Zeigt jeden Rückgang vom bisherigen Allzeithoch und wie lange die Erholung dauerte.
            </p>
          </div>
          <ChartZoomToolbar zoom={ddZoom} />
        </div>
        <ZoomableChartBox zoom={ddZoom} className="h-52 sm:h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={ddZoom.slicedData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
              <defs>
                <linearGradient id="ddGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#f43f5e" stopOpacity={0.05} />
                  <stop offset="100%" stopColor="#f43f5e" stopOpacity={0.45} />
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
                domain={ddZoom.isYZoomed ? ddZoom.yDomain : [ddZoom.yDomain[0], 0]}
                allowDataOverflow
                tick={{ fill: '#64748b', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => `${Math.round(v)}%`}
              />
              <ReferenceLine y={0} stroke="#475569" />
              <Tooltip
                contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '0.75rem', fontSize: '12px' }}
                labelFormatter={(l) => formatShortDate(String(l))}
                formatter={(v) => [formatPercent(Number(v ?? 0)), 'Drawdown']}
              />
              <Area
                type="monotone"
                dataKey="drawdownPct"
                stroke="#f43f5e"
                strokeWidth={1.8}
                fill="url(#ddGrad)"
                dot={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </ZoomableChartBox>
        <ChartRangeSlider zoom={ddZoom} data={r.underwaterSeries} />
      </section>

      {/* Monthly & Yearly Returns Heatmap */}
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-100">Monats- &amp; Jahresrenditen (TTWROR %)</h3>
              <InfoTip
                title="Monats- & Jahresrenditen Heatmap"
                body="Zeigt für jeden einzelnen Kalendermonat und jedes Jahr deine zeitgewichtete Rendite (TTWROR). Damit erkennst du sofort, ob deine Rendite gleichmäßig über die Jahre gewachsen ist oder vor allem von einzelnen Boom-Jahren stammt."
              />
            </div>
            <p className="text-xs text-slate-400">
              {r.bestMonth && r.worstMonth
                ? `Stärkster Monat: ${formatMonthLabel(r.bestMonth.ym)} (${formatPercent(r.bestMonth.pct)}) · Schwächster: ${formatMonthLabel(r.worstMonth.ym)} (${formatPercent(r.worstMonth.pct)})`
                : 'Monatliche Performance-Verteilung'}
            </p>
          </div>
        </div>
        <div className="sm:hidden text-[11px] text-slate-500 text-right">← seitlich wischen →</div>
        <div className="overflow-x-auto -mx-1 px-1">
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="text-slate-400">
                <th className="sticky left-0 z-10 bg-slate-900 text-left py-2 pr-2 font-semibold">Jahr</th>
                {MONTH_NAMES_SHORT.map((m) => (
                  <th key={m} className="text-center py-2 px-1 font-medium">
                    {m}
                  </th>
                ))}
                <th className="text-right py-2 pl-2 font-semibold">Jahr</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 tabular-nums">
              {r.monthlyHeatmap.map((row) => (
                <tr key={row.year}>
                  <td className="sticky left-0 z-10 bg-slate-900 py-1.5 pr-2 font-bold text-slate-200">{row.year}</td>
                  {row.months.map((val, idx) => {
                    if (val == null) {
                      return (
                        <td key={idx} className="p-0.5 text-center text-slate-600">
                          –
                        </td>
                      );
                    }
                    const intensity = Math.min(1, Math.abs(val) / 8);
                    const bg =
                      val >= 0
                        ? `rgba(16, 185, 129, ${(0.12 + intensity * 0.48).toFixed(2)})`
                        : `rgba(244, 63, 94, ${(0.12 + intensity * 0.48).toFixed(2)})`;
                    return (
                      <td key={idx} className="p-0.5 text-center">
                        <div
                          className="rounded py-1 px-1 font-medium"
                          style={{
                            backgroundColor: bg,
                            color: val >= 0 ? '#d1fae5' : '#ffe4e6',
                          }}
                        >
                          {val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)}
                        </div>
                      </td>
                    );
                  })}
                  <td
                    className={`py-1.5 pl-2 text-right font-bold ${
                      row.yearReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatPercent(row.yearReturnPct, true, 1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Rolling Returns */}
      {currentRolling && (
        <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-100">
                  Rollierende {currentRolling.windowYears}-Jahres-Rendite (p.a.)
                </h3>
                <InfoTip
                  title="Rollierende Renditen (Rolling Returns)"
                  body="Berechnet für jeden möglichen Endtag die annualisierte Rendite der jeweils vorhergehenden 1, 3 oder 5 Jahre. Das entfernt den Zufall des Startdatums und zeigt die realistische Bandbreite (Schlechtester / Median / Bester Zeitraum)."
                  tip="Je länger der Haltehorizont (z. B. 5J), desto höher sollte der Anteil positiver Zeiträume sein — idealerweise nahe 100 %."
                />
              </div>
              <p className="text-xs text-slate-400">
                Unabhängig vom Einstiegszeitpunkt: {currentRolling.positiveSharePct.toFixed(0)} % aller{' '}
                {currentRolling.windowYears}J-Zeiträume waren im Plus.
              </p>
            </div>
            <div className="inline-flex rounded-xl bg-slate-950/80 border border-slate-800 p-1">
              {r.rolling.map((win) => (
                <button
                  key={win.windowYears}
                  type="button"
                  onClick={() => setRollingWin(win.windowYears)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    win.windowYears === currentRolling.windowYears
                      ? 'bg-indigo-500 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {win.windowYears}J
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-400">
                <span>Schlechteste {currentRolling.windowYears}J</span>
                <InfoTip
                  title={`Schlechtester ${currentRolling.windowYears}-Jahres-Zeitraum`}
                  body={`Niedrigste annualisierte TTWROR-Rendite (p.a.), die ein Anleger über irgendein rollierendes ${currentRolling.windowYears}-Jahres-Fenster in deiner Historie erzielt hätte.`}
                />
              </div>
              <div className={`text-sm font-bold tabular-nums mt-0.5 ${currentRolling.minPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {formatPercent(currentRolling.minPct)} p.a.
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-400">
                <span>Median {currentRolling.windowYears}J</span>
                <InfoTip
                  title={`Typische (Median) ${currentRolling.windowYears}J-Rendite`}
                  body={`Der mittlere Wert aller rollierenden ${currentRolling.windowYears}-Jahres-Renditen — deutlich robuster gegen Ausreißer als ein einfacher Durchschnitt.`}
                />
              </div>
              <div className="text-sm font-bold text-indigo-300 tabular-nums mt-0.5">
                {formatPercent(currentRolling.medianPct)} p.a.
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-400">
                <span>Beste {currentRolling.windowYears}J</span>
                <InfoTip
                  title={`Bester ${currentRolling.windowYears}-Jahres-Zeitraum`}
                  body={`Höchste annualisierte TTWROR-Rendite (p.a.) über ein rollierendes ${currentRolling.windowYears}-Jahres-Fenster in deiner Historie.`}
                />
              </div>
              <div className="text-sm font-bold text-emerald-400 tabular-nums mt-0.5">
                {formatPercent(currentRolling.maxPct)} p.a.
              </div>
            </div>
          </div>

          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={currentRolling.series} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis dataKey="date" tickFormatter={formatShortDate} tick={{ fill: '#64748b', fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={36} />
                <YAxis tick={{ fill: '#64748b', fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={(v: number) => `${v}%`} />
                <ReferenceLine y={0} stroke="#475569" strokeDasharray="3 3" />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '0.75rem', fontSize: '12px' }}
                  labelFormatter={(l) => `Enddatum ${formatShortDate(String(l))}`}
                  formatter={(v) => [formatPercent(Number(v ?? 0)), `Rollierend ${currentRolling.windowYears}J p.a.`]}
                />
                <Area type="monotone" dataKey="cagrPct" stroke="#38bdf8" strokeWidth={2} fill="#38bdf8" fillOpacity={0.18} dot={false} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      <RiskParityAndVarBlock audit={audit} ccy={ccy} privacyMode={privacyMode} />
    </div>
  );
}

// ============================================================================
// SUB-TAB 2: CASH DRAG, CAPITAL VELOCITY & TAX / INFLATION
// ============================================================================

function CashAndTaxSection({
  deep,
  totalValue,
  ccy,
  privacyMode,
}: {
  deep: ReturnType<PortfolioSnapshot['getDeepAnalytics']>;
  totalValue: number;
  ccy: string;
  privacyMode: boolean;
}) {
  const ct = deep.cashAndTax;
  const [freibetrag, setFreibetrag] = useState<number>(1000);
  const [useTeilfreistellung, setUseTeilfreistellung] = useState<boolean>(true);

  // German Abgeltungssteuer + Soli = 26.375%, Equity ETFs 30% Teilfreistellung -> 70% taxable
  const taxableEtf = ct.unrealizedGainEtf * (useTeilfreistellung ? 0.7 : 1.0);
  const totalTaxable = Math.max(0, taxableEtf + ct.unrealizedGainOther - freibetrag);
  const estimatedTax = totalTaxable * 0.26375;
  const netLiquidationValue = totalValue - estimatedTax;

  return (
    <div className="space-y-4">
      {/* Securities-Only vs Total Portfolio (Cash Drag) */}
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3.5">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-slate-100">
              Cash-Drag Analyse: Nur Wertpapiere vs. Gesamtportfolio
            </h3>
            <InfoTip
              title="Cash-Drag & Drawdown-Puffer"
              body="Isoliert deine reinen Wertpapier-Investments (Käufe als Einlage, Verkäufe & Dividenden als Entnahme) und vergleicht sie mit deinem Gesamtportfolio inkl. Cash-Konten. Ein negativer Cash-Drag zeigt, wie viel Jahresrendite durch nicht investiertes Bargeld liegen blieb — der Drawdown-Puffer zeigt dafür, wie stark Cash deine Crashs abgefedert hat."
              formula="Cash-Drag = TTWROR p.a. (Gesamt) − TTWROR p.a. (Nur Wertpapiere)"
            />
          </div>
          <p className="text-xs text-slate-400">
            Vergleicht deine reine Wertpapier-Rendite mit dem Gesamtportfolio inkl. Cash-Quote (aktuell{' '}
            {ct.currentCashPct.toFixed(1)} %, Ø {ct.avgCashPct.toFixed(1)} %).
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-2xl bg-indigo-950/35 border border-indigo-500/35 p-4 space-y-2 text-xs">
            <div className="font-bold text-indigo-300 text-sm">Nur Wertpapiere (ohne Cash)</div>
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <div>
                <div className="inline-flex items-center gap-1 text-slate-400">
                  <span>TTWROR Gesamt</span>
                  <InfoTip
                    title="Reiner Wertpapier-TTWROR"
                    body="Kumulierte zeitgewichtete Rendite ausschließlich deiner investierten Wertpapiere (ohne Cash-Konten)."
                  />
                </div>
                <div className="text-base font-bold text-emerald-400 tabular-nums">
                  {formatPercent(ct.securitiesOnlyTtwrorPct)}
                </div>
              </div>
              <div>
                <div className="inline-flex items-center gap-1 text-slate-400">
                  <span>TTWROR p.a.</span>
                  <InfoTip
                    title="Wertpapier-TTWROR (p.a.)"
                    body="Annualisierte zeitgewichtete Jahresrendite deiner Wertpapiere ohne Verwässerung durch Bargeldbestände."
                  />
                </div>
                <div className="text-base font-bold text-white tabular-nums">
                  {formatPercent(ct.securitiesOnlyTtwrorPaPct)}
                </div>
              </div>
              <div>
                <div className="inline-flex items-center gap-1 text-slate-400">
                  <span>XIRR (p.a.)</span>
                  <InfoTip
                    title="Wertpapier-XIRR (p.a.)"
                    body="Geldgewichtete Jahresrendite aller Käufe, Verkäufe und Dividenden deiner Wertpapiere."
                  />
                </div>
                <div className="text-sm font-bold text-emerald-400 tabular-nums">
                  {formatPercent(ct.securitiesOnlyXirrPct)}
                </div>
              </div>
              <div>
                <div className="inline-flex items-center gap-1 text-slate-400">
                  <span>Max. Drawdown</span>
                  <InfoTip
                    title="Wertpapier Max. Drawdown"
                    body="Größter historischer Rückgang deiner reinen Wertpapiere — ohne abfedernden Cash-Puffer."
                  />
                </div>
                <div className="text-sm font-bold text-rose-400 tabular-nums">
                  {formatPercent(ct.securitiesOnlyMaxDrawdownPct)}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-slate-950/70 border border-slate-800 p-4 space-y-2 text-xs">
            <div className="font-bold text-slate-200 text-sm">Gesamtportfolio (inkl. Cash)</div>
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <div>
                <div className="inline-flex items-center gap-1 text-slate-400">
                  <span>TTWROR Gesamt</span>
                  <InfoTip
                    title="Gesamtportfolio TTWROR"
                    body="Kumulierte zeitgewichtete Rendite deines gesamten Vermögens inklusive aller Cash- und Tagesgeldkonten."
                  />
                </div>
                <div className="text-base font-bold text-emerald-400 tabular-nums">
                  {formatPercent(ct.totalTtwrorPct)}
                </div>
              </div>
              <div>
                <div className="inline-flex items-center gap-1 text-slate-400">
                  <span>TTWROR p.a.</span>
                  <InfoTip
                    title="Gesamtportfolio TTWROR (p.a.)"
                    body="Annualisierte Jahresrendite deines Gesamtvermögens inklusive Cash."
                  />
                </div>
                <div className="text-base font-bold text-white tabular-nums">
                  {formatPercent(ct.totalTtwrorPaPct)}
                </div>
              </div>
              <div>
                <div className="inline-flex items-center gap-1 text-slate-400">
                  <span>Cash-Drag (p.a.)</span>
                  <InfoTip
                    title="Jährlicher Cash-Drag"
                    body="Renditedifferenz pro Jahr zwischen Gesamtportfolio und reinen Wertpapieren. Ein negativer Wert zeigt die jährliche Rendite-Bremse durch uninvestiertes Cash."
                    formula="TTWROR p.a. (Gesamt) − TTWROR p.a. (Nur Wertpapiere)"
                  />
                </div>
                <div
                  className={`text-sm font-bold tabular-nums ${
                    (ct.cashDragPaPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {formatPercent(ct.cashDragPaPct)} p.a.
                </div>
              </div>
              <div>
                <div className="inline-flex items-center gap-1 text-slate-400">
                  <span>Drawdown-Puffer</span>
                  <InfoTip
                    title="Drawdown-Puffer durch Cash"
                    body="Zeigt um wie viele Prozentpunkte dein Cash-Bestand den tiefsten Crash im Vergleich zum reinen Wertpapierdepot abgemildert hat."
                  />
                </div>
                <div className="text-sm font-bold text-sky-400 tabular-nums">
                  {ct.drawdownCushionPct >= 0
                    ? `${ct.drawdownCushionPct.toFixed(2)} % abgefedert`
                    : `${ct.drawdownCushionPct.toFixed(2)} %`}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Cash ratio over time */}
        <div className="pt-2">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
            <span>Historische Cash-Quote (%)</span>
            <span className="tabular-nums">
              Ø {ct.avgCashPct.toFixed(1)} % · Spanne {ct.minCashPct.toFixed(0)}–{ct.maxCashPct.toFixed(0)} %
            </span>
          </div>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={ct.cashRatioSeries} margin={{ top: 6, right: 8, left: -14, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis dataKey="date" tickFormatter={formatShortDate} tick={{ fill: '#64748b', fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={36} />
                <YAxis domain={[0, 'auto']} tick={{ fill: '#64748b', fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={(v: number) => `${v}%`} />
                <ReferenceLine y={ct.avgCashPct} stroke="#94a3b8" strokeDasharray="4 4" />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '0.75rem', fontSize: '12px' }}
                  labelFormatter={(l) => formatShortDate(String(l))}
                  formatter={(v) => [`${Number(v ?? 0).toFixed(1)} %`, 'Cash-Quote']}
                />
                <Area type="monotone" dataKey="cashPct" stroke="#38bdf8" strokeWidth={1.8} fill="#38bdf8" fillOpacity={0.2} dot={false} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Capital Velocity: Savings vs Investment Gain */}
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-slate-100">
              Sparrate vs. Zinseszins (Capital Velocity)
            </h3>
            <InfoTip
              title="Capital Velocity & Crossover-Punkt"
              body="Stellt jedes Jahr deine neuen Netto-Einzahlungen (violett) deinem reinen Anlagegewinn (grün) gegenüber. Sobald der grüne Balken dauerhaft größer ist als der violette, wächst dein Vermögen stärker durch den Zinseszins-Effekt als durch frisches Sparen."
            />
          </div>
          <p className="text-xs text-slate-400">
            In <strong>{ct.crossoverYearsCount} von {ct.yearlyVelocity.length} Jahren</strong> hat dein Depotgewinn deine neuen Einlagen übertroffen (Crossover-Effekt). Ø Netto-Sparrate 12M:{' '}
            <strong className="text-slate-200">{formatCurrency(ct.avgMonthlySavingsLast12M, ccy, privacyMode)} / Monat</strong>.
          </p>
        </div>
        <div className="h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={ct.yearlyVelocity} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
              <XAxis dataKey="year" tick={{ fill: '#94a3b8', fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis
                tick={{ fill: '#64748b', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) =>
                  privacyMode ? '•••' : formatCurrency(v, ccy, false, { compact: true, decimals: 0 }).replace(' €', '')
                }
              />
              <ReferenceLine y={0} stroke="#475569" />
              <Tooltip
                contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '0.75rem', fontSize: '12px' }}
                formatter={(v, name) => [
                  formatCurrency(Number(v ?? 0), ccy, privacyMode, { signed: true }),
                  name === 'netDeposits' ? 'Netto-Einlagen' : 'Investment-Gewinn',
                ]}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="netDeposits" name="Netto-Einlagen" fill="#6366f1" radius={[4, 4, 0, 0]} />
              <Bar dataKey="investmentGain" name="Investment-Gewinn" fill="#10b981" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Net-of-Tax Liquidation & Real Inflation Return */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Deferred Tax Estimator */}
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-100">Netto-Vermögen nach Steuern (DE)</h3>
              <InfoTip
                title="Latente Steuerlast (Abgeltungssteuer)"
                body="Auf unrealisierte Kursgewinne fällt bei einem Verkauf in Deutschland Abgeltungssteuer + Solidaritätszuschlag (26,375 %, ohne Kirchensteuer) an. Bei Aktien-ETFs bleiben dank 30 % Teilfreistellung nur 70 % des Gewinns steuerpflichtig (effektiv 18,46 %). Dieser Rechner schätzt dein echtes frei verfügbares Netto-Vermögen."
                tip="Die Vorabpauschale bereits vergangener Jahre reduziert die reale Steuerlast beim Verkauf leicht — dieser Wert ist daher eine konservative Obergrenze."
              />
            </div>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 font-semibold">
              Schätzwert
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Berechnet die latente Abgeltungssteuer (26,375 % inkl. Soli) auf deine offenen Kursgewinne bei hypothetischem Komplettverkauf.
          </p>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-400">Sparer-Pauschbetrag:</span>
            {[0, 1000, 2000].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setFreibetrag(v)}
                className={`px-2.5 py-1 rounded-lg font-semibold ${
                  freibetrag === v
                    ? 'bg-indigo-500 text-white'
                    : 'bg-slate-950 text-slate-400 border border-slate-800'
                }`}
              >
                {v} €
              </button>
            ))}
            <button
              type="button"
              onClick={() => setUseTeilfreistellung((x) => !x)}
              className={`px-2.5 py-1 rounded-lg font-semibold ${
                useTeilfreistellung
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'bg-slate-950 text-slate-400 border border-slate-800'
              }`}
            >
              30 % ETF-Teilfreistellung {useTeilfreistellung ? 'AN' : 'AUS'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <span>Latente Steuerlast</span>
                <InfoTip
                  title="Geschätzte latente Abgeltungssteuer"
                  body="Steuerbetrag (26,375 % inkl. Soli, nach gewähltem Freibetrag und optionaler 30 % ETF-Teilfreistellung), der bei einem sofortigen Komplettverkauf aller offenen Buchgewinne fällig würde."
                />
              </div>
              <div className="text-base font-bold text-amber-400 tabular-nums mt-0.5">
                −{formatCurrency(estimatedTax, ccy, privacyMode)}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums">
                ETFs: {formatCurrency(ct.unrealizedGainEtf, ccy, privacyMode, { compact: true })} · Sonst.:{' '}
                {formatCurrency(ct.unrealizedGainOther, ccy, privacyMode, { compact: true })}
              </div>
            </div>
            <div className="rounded-xl bg-emerald-950/30 border border-emerald-500/30 p-3">
              <div className="inline-flex items-center gap-1 text-[11px] text-emerald-300/80">
                <span>Echtes Netto-Vermögen</span>
                <InfoTip
                  title="Netto-Liquidationswert"
                  body="Dein frei verfügbares Vermögen nach Abzug der geschätzten latenten Steuerlast auf offene Buchgewinne."
                  formula="Gesamtvermögen − latente Steuerlast"
                />
              </div>
              <div className="text-base font-bold text-white tabular-nums mt-0.5">
                {formatCurrency(netLiquidationValue, ccy, privacyMode)}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums">
                {totalValue > 0 ? ((netLiquidationValue / totalValue) * 100).toFixed(1) : '100'} % vom Brutto
              </div>
            </div>
          </div>
        </div>

        {/* Inflation-Adjusted Real Return */}
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-slate-100">Reale Rendite (nach DE-Inflation)</h3>
            <InfoTip
              title="Reale Kaufkraft-Rendite"
              body="Bereinigt deine nominale TTWROR-Rendite um die tatsächliche deutsche Verbraucherpreis-Inflation (Destatis VPI) über deinen exakten Anlagezeitraum — so siehst du deinen echten Kaufkraftzuwachs."
              formula="Real = (1 + Nominal) / (1 + kum. Inflation) − 1"
            />
          </div>
          <p className="text-xs text-slate-400">
            Bereinigt deine nominale Performance über {ct.spanYears.toFixed(1)} Jahre um die tatsächliche deutsche Verbraucherpreis-Inflation (Destatis VPI).
          </p>
          <div className="grid grid-cols-3 gap-2.5 pt-1 text-xs">
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-400">
                <span>Nominal TTWROR</span>
                <InfoTip
                  title="Nominale TTWROR-Rendite"
                  body="Unbereinigte Gesamt- und Jahresrendite in Euro vor Berücksichtigung der Geldentwertung."
                />
              </div>
              <div className="text-sm font-bold text-slate-200 tabular-nums mt-0.5">
                {formatPercent(ct.totalTtwrorPct)}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums">
                {formatPercent(ct.totalTtwrorPaPct)} p.a.
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-400">
                <span>Kum. Inflation</span>
                <InfoTip
                  title="Kumulierte deutsche Inflation"
                  body="Anstieg des deutschen Verbraucherpreisindex (Destatis VPI) über deine exakte Depot-Laufzeit."
                />
              </div>
              <div className="text-sm font-bold text-amber-400 tabular-nums mt-0.5">
                +{ct.cumulativeInflationPct.toFixed(1)} %
              </div>
              <div className="text-[11px] text-slate-500">Kaufkraftverlust</div>
            </div>
            <div className="rounded-xl bg-indigo-950/35 border border-indigo-500/35 p-3">
              <div className="inline-flex items-center gap-1 text-indigo-300">
                <span>Reale Rendite</span>
                <InfoTip
                  title="Inflationsbereinigte Kaufkraftrendite"
                  body="Dein tatsächlicher realer Vermögenszuwachs nach Inflation — gesamt und als jährliche Realrendite (CAGR real)."
                />
              </div>
              <div className="text-sm font-bold text-emerald-400 tabular-nums mt-0.5">
                {formatPercent(ct.realTtwrorPct)}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums">
                {formatPercent(ct.realCagrPct)} p.a. real
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

// ============================================================================
// SUB-TAB 3: ATTRIBUTION, CONCENTRATION, CORRELATION & CLOSED POST-MORTEM
// ============================================================================

function AttributionSection({
  deep,
  openCount,
  ccy,
  privacyMode,
}: {
  deep: ReturnType<PortfolioSnapshot['getDeepAnalytics']>;
  openCount: number;
  ccy: string;
  privacyMode: boolean;
}) {
  const attr = deep.attribution;
  const topWinners = attr.contributions.filter((c) => c.totalContribution > 0).slice(0, 8);
  const topLosers = [...attr.contributions]
    .filter((c) => c.totalContribution < 0)
    .sort((a, b) => a.totalContribution - b.totalContribution)
    .slice(0, 6);

  return (
    <div className="space-y-4">
      {/* Concentration & Pareto KPIs */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Effektive Positionen"
          value={attr.effectivePositions.toFixed(1)}
          subValue={`aus ${openCount} offenen Positionen (1/HHI)`}
          tone="accent"
          info={{
            title: 'Effektive Anzahl Positionen (1 / HHI)',
            body: 'Berechnet über den Herfindahl-Hirschman-Index (Summe der quadrierten Depotgewichte), wie vielen gleich großen Einzelpositionen dein Portfolio tatsächlich entspricht. Viele kleine Positionen erhöhen die Anzahl optisch, aber kaum die echte Streuung.',
            formula: 'N_eff = 1 / ∑ (w_i²)',
            tip: 'Wenn du z. B. 42 Positionen hältst, aber N_eff = 13 ist, verhalten sich die Gewichte wie 13 gleichgewichtete Kernpositionen.',
          }}
        />
        <KpiCard
          label="Top-5 / Top-10 Gewicht"
          value={`${attr.top5WeightPct.toFixed(1)} %`}
          subValue={`Top 10: ${attr.top10WeightPct.toFixed(1)} % der Wertpapiere`}
          info={{
            title: 'Konzentrations-Check (Top-5 / Top-10)',
            body: 'Zeigt, wie viel Prozent deines gesamten Wertpapier-Bestands in deinen 5 bzw. 10 größten Positionen stecken. Bei breiten Welt-ETFs ist eine hohe Top-5-Quote unkritisch — bei Einzelaktien weist sie auf Klumpenrisiko hin.',
          }}
        />
        <KpiCard
          label="Pareto (Top-5 Gewinn)"
          value={`${attr.top5GainSharePct.toFixed(0)} %`}
          subValue="Anteil der Top-5 am positiven Gewinn"
          info={{
            title: 'Pareto-Effekt (80/20-Analyse)',
            body: 'Misst, wie viel Prozent deiner gesamten positiven Wertpapier-Gewinne allein von deinen 5 erfolgreichsten Positionen stammen.',
          }}
        />
        <KpiCard
          label="Long-Tail (< 1 % Gewicht)"
          value={`${attr.smallTailCount} Pos.`}
          subValue={`zusammen nur ${attr.smallTailWeightPct.toFixed(1)} % Depotgewicht`}
          tone={attr.smallTailCount >= 12 ? 'negative' : 'neutral'}
          info={{
            title: 'Long-Tail / Kleinstpositionen',
            body: 'Anzahl offener Positionen mit jeweils unter 1 % Anteil am Wertpapierdepot. Selbst wenn sich eine 0,5 %-Position verdoppelt, hebt sie das Gesamtdepot nur um +0,5 % — oft lohnt es sich zu prüfen, ob solche Positionen aufgestockt oder bereinigt werden sollten.',
          }}
        />
      </section>

      {/* Top Contributors & Detractors */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-400">
            <TrendingUp className="w-4 h-4" />
            Größte Gewinntreiber (Gesamtbeitrag)
            <InfoTip
              title="Return Attribution (Gesamtbeitrag)"
              body="Gesamter Euro-Erfolgsbeitrag jeder Position über die gesamte Depot-Historie — inklusive offener und bereits verkaufter Wertpapiere."
              formula="Beitrag = Unrealisierter G/V + Realisierter G/V + Dividenden − separate Steuern/Gebühren"
            />
          </div>
          <div className="divide-y divide-slate-800/70">
            {topWinners.map((item) => (
              <div key={item.securityUuid} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-100 truncate">
                    {item.name}
                    {!item.isOpen && (
                      <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                        Verkauft
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    Div: {formatCurrency(item.dividendsReceived, ccy, privacyMode, { compact: true })}
                    {item.xirrPct != null ? ` · XIRR ${formatPercent(item.xirrPct)}` : ''}
                  </div>
                </div>
                <span className="font-bold text-emerald-400 tabular-nums shrink-0 text-sm">
                  {formatCurrency(item.totalContribution, ccy, privacyMode, { signed: true })}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-rose-400">
            <TrendingDown className="w-4 h-4" />
            Größte Verlustbringer (Bremsklötze)
          </div>
          {topLosers.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 text-center">Keine Positionen im Minus!</div>
          ) : (
            <div className="divide-y divide-slate-800/70">
              {topLosers.map((item) => (
                <div key={item.securityUuid} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-100 truncate">
                      {item.name}
                      {!item.isOpen && (
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                          Verkauft
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      Realisiert: {formatCurrency(item.realizedGain, ccy, privacyMode, { signed: true, compact: true })}
                    </div>
                  </div>
                  <span className="font-bold text-rose-400 tabular-nums shrink-0 text-sm">
                    {formatCurrency(item.totalContribution, ccy, privacyMode, { signed: true })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Top 10 Correlation Matrix */}
      {attr.correlation.matrix.length >= 2 && (
        <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-100">
                  Korrelationsmatrix (Top {attr.correlation.labels.length} Positionen, 1J)
                </h3>
                <InfoTip
                  title="Korrelationsmatrix (Diversifikations-Check)"
                  body="Misst den paarweisen Gleichlauf (Pearson-Korrelation von −1 bis +1) der wöchentlichen Log-Renditen deiner 10 größten Positionen über das letzte Jahr (vermeidet Zeitzonen-Verzerrungen zwischen US- und EU-Börsen). Rot (> 0,70) bedeutet starker Gleichlauf; Grün (< 0,35) zeigt echte Diversifikation."
                  tip="Eine durchschnittliche Korrelation unter 0,50 deutet auf gut diversifizierte Renditetreiber hin."
                />
              </div>
              <p className="text-xs text-slate-400">
                Werte nahe <strong>1,0</strong> bewegen sich im Gleichschritt (geringe Diversifikation); niedrige/negative Werte stabilisieren das Depot.
              </p>
            </div>
            {attr.correlation.avgPairwiseCorrelation != null && (
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-800 text-slate-200 tabular-nums">
                Ø Korrelation: {attr.correlation.avgPairwiseCorrelation.toFixed(2)}
              </span>
            )}
          </div>

          <div className="sm:hidden text-[11px] text-slate-500 text-right">← seitlich wischen →</div>
          <div className="overflow-x-auto -mx-1 px-1">
            <table className="w-full text-[10px] border-collapse">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 bg-slate-900 p-1 text-left text-slate-500" />
                  {attr.correlation.shortLabels.map((_, idx) => (
                    <th
                      key={idx}
                      className="p-1 text-center text-slate-400 font-medium max-w-[68px] truncate"
                      title={attr.correlation.labels[idx]}
                    >
                      #{idx + 1}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {attr.correlation.matrix.map((row, i) => (
                  <tr key={i}>
                    <td
                      className="sticky left-0 z-10 bg-slate-900 py-1 pr-2 text-slate-300 font-medium whitespace-nowrap"
                      title={attr.correlation.labels[i]}
                    >
                      <span className="text-slate-500 mr-1">#{i + 1}</span>
                      {attr.correlation.shortLabels[i]}
                    </td>
                    {row.map((val, j) => {
                      if (val == null) {
                        return (
                          <td key={j} className="p-0.5 text-center text-slate-600">
                            –
                          </td>
                        );
                      }
                      const isDiag = i === j;
                      const bg = isDiag
                        ? 'rgba(99, 102, 241, 0.25)'
                        : val >= 0.7
                        ? `rgba(244, 63, 94, ${(0.18 + (val - 0.7) * 1.4).toFixed(2)})`
                        : val >= 0.35
                        ? 'rgba(245, 158, 11, 0.20)'
                        : 'rgba(16, 185, 129, 0.25)';
                      return (
                        <td key={j} className="p-0.5 text-center">
                          <div
                            className="rounded py-1 px-1 font-semibold"
                            style={{
                              backgroundColor: bg,
                              color: isDiag ? '#c7d2fe' : '#f1f5f9',
                            }}
                          >
                            {val.toFixed(2)}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Closed Positions Post-Mortem */}
      {attr.closedPostMortem.length > 0 && (
        <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-100">
                  Verkaufs-Check (Post-Mortem: Verkauft vs. Gehalten)
                </h3>
                <InfoTip
                  title="Verkaufs-Check (Post-Mortem)"
                  body="Prüft anhand der weiteren Kursentwicklung nach deinem Ausstieg, ob deine Verkäufe rückblickend richtig waren. „Verlust vermieden“ (grün) = der Kurs ist nach dem Verkauf gefallen; „Entgangen“ (rot) = der Kurs ist weiter gestiegen."
                  tip="Hinweis: Wenn du den Verkaufserlös in eine noch bessere Position umgeschichtet hast, war ein Verkauf trotz steigender Kurse natürlich trotzdem sinnvoll."
                />
              </div>
              <p className="text-xs text-slate-400">
                Vergleicht deinen Verkaufserlös geschlossener Positionen mit ihrem heutigen Wert, falls du sie behalten hättest.
              </p>
            </div>
            <span
              className={`px-3 py-1 rounded-full text-xs font-bold tabular-nums ${
                attr.closedPostMortemNetDiff >= 0
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              Bilanz: {formatCurrency(attr.closedPostMortemNetDiff, ccy, privacyMode, { signed: true })}
            </span>
          </div>

          <div className="divide-y divide-slate-800/70">
            {attr.closedPostMortem.slice(0, 10).map((item) => {
              const goodSell = item.missedOrSavedValue >= 0;
              return (
                <div key={item.securityUuid} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-100 truncate">{item.name}</div>
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      Verkauft {formatShortDate(item.lastSaleDate)} für{' '}
                      {formatCurrency(item.proceedsAtSale, ccy, privacyMode)} → heute wert:{' '}
                      {formatCurrency(item.valueIfHeldToday, ccy, privacyMode)}
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <div className={`font-bold ${goodSell ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {goodSell ? 'Verlust vermieden' : 'Entgangen'}
                    </div>
                    <div className={`text-[11px] font-semibold ${goodSell ? 'text-emerald-300' : 'text-rose-300'}`}>
                      {formatCurrency(item.missedOrSavedValue, ccy, privacyMode, { signed: true })}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

// ============================================================================
// SUB-TAB 4: MONTE CARLO FORECAST & CRASH STRESS TEST
// ============================================================================

function ForecastAndStressSection({
  deep,
  audit,
  totalValue,
  securitiesValue,
  cashValue,
  ccy,
  privacyMode,
}: {
  deep: ReturnType<PortfolioSnapshot['getDeepAnalytics']>;
  audit: ReturnType<PortfolioSnapshot['getProAudit']>;
  totalValue: number;
  securitiesValue: number;
  cashValue: number;
  ccy: string;
  privacyMode: boolean;
}) {
  const defaultSavings = Math.max(0, Math.round(deep.cashAndTax.avgMonthlySavingsLast12M / 100) * 100);
  const defaultReturn = Math.max(3, Math.min(12, Math.round((deep.risk.cagrPct ?? 7) * 2) / 2));
  const defaultVol = Math.max(8, Math.min(30, Math.round(deep.risk.volatilityPct ?? 16)));
  const defaultGoal = totalValue < 500_000 ? 500_000 : totalValue < 1_000_000 ? 1_000_000 : 2_000_000;

  const [monthlySavings, setMonthlySavings] = useState<number>(defaultSavings || 1000);
  const [expectedReturn, setExpectedReturn] = useState<number>(defaultReturn);
  const [volatility, setVolatility] = useState<number>(defaultVol);
  const [horizonYears, setHorizonYears] = useState<number>(15);
  const [goalAmount, setGoalAmount] = useState<number>(defaultGoal);

  // Crash Stress Test state
  const [marketShockPct, setMarketShockPct] = useState<number>(-30);
  const [assumedBeta, setAssumedBeta] = useState<number>(1.0);

  const mc = useMemo(
    () =>
      runMonteCarloProjection({
        startValue: totalValue,
        monthlySavings,
        expectedAnnualReturnPct: expectedReturn,
        annualVolatilityPct: volatility,
        horizonYears,
        goalAmount,
      }),
    [totalValue, monthlySavings, expectedReturn, volatility, horizonYears, goalAmount]
  );

  // Stress test calculations
  const equityShockPct = Math.max(-95, marketShockPct * assumedBeta);
  const shockedSecurities = securitiesValue * (1 + equityShockPct / 100);
  const shockedTotal = shockedSecurities + cashValue;
  const shockedLossEur = shockedTotal - totalValue;
  const shockedTotalDropPct = totalValue > 0 ? (shockedLossEur / totalValue) * 100 : 0;
  const postCrashCashPct = shockedTotal > 0 ? (cashValue / shockedTotal) * 100 : 0;

  return (
    <div className="space-y-4">
      {/* Monte Carlo Forecast Card */}
      <section className="rounded-3xl bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950/40 border border-slate-800/90 p-4 sm:p-5 space-y-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-base font-bold text-white">Monte-Carlo Vermögensprognose (400 Szenarien)</h3>
            <InfoTip
              title="Monte-Carlo Simulation (P10 / P50 / P90)"
              body="Simuliert 400 mögliche zukünftige Marktverläufe mit zufälligen monatlichen Schwankungen (geometrische Brownsche Bewegung) auf Basis deiner eingestellten Sparrate, Rendite und Volatilität. P50 ist der mittlere Verlauf (Median), P10 ein pessimistisches Szenario (nur 10 % der Fälle laufen schlechter) und P90 ein optimistisches."
              tip="Die Regler starten automatisch mit deinen echten historischen Depot-Werten (Sparrate 12M, CAGR & Volatilität)."
            />
          </div>
          <p className="text-xs text-slate-400">
            Simuliert pessimistische (P10), mittlere (P50) und optimistische (P90) Pfade ab deinem aktuellen Vermögen.
          </p>
        </div>

        {/* Sliders */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-1.5">
            <div className="flex justify-between">
              <span className="text-slate-400">Sparrate / Monat</span>
              <span className="font-bold text-white tabular-nums">
                {formatCurrency(monthlySavings, ccy, privacyMode, { decimals: 0 })}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={6000}
              step={100}
              value={monthlySavings}
              onChange={(e) => setMonthlySavings(Number(e.target.value))}
              className="w-full accent-indigo-500"
            />
          </div>

          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-1.5">
            <div className="flex justify-between">
              <span className="text-slate-400">Erwartete Rendite</span>
              <span className="font-bold text-emerald-400 tabular-nums">{expectedReturn.toFixed(1)} % p.a.</span>
            </div>
            <input
              type="range"
              min={2}
              max={14}
              step={0.5}
              value={expectedReturn}
              onChange={(e) => setExpectedReturn(Number(e.target.value))}
              className="w-full accent-emerald-500"
            />
          </div>

          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-1.5">
            <div className="flex justify-between">
              <span className="text-slate-400">Volatilität</span>
              <span className="font-bold text-slate-200 tabular-nums">{volatility} % p.a.</span>
            </div>
            <input
              type="range"
              min={5}
              max={35}
              step={1}
              value={volatility}
              onChange={(e) => setVolatility(Number(e.target.value))}
              className="w-full accent-sky-500"
            />
          </div>

          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-1.5">
            <div className="flex justify-between">
              <span className="text-slate-400">Horizont / Ziel</span>
              <span className="font-bold text-indigo-300 tabular-nums">{horizonYears} Jahre</span>
            </div>
            <input
              type="range"
              min={5}
              max={30}
              step={1}
              value={horizonYears}
              onChange={(e) => setHorizonYears(Number(e.target.value))}
              className="w-full accent-indigo-500"
            />
          </div>
        </div>

        {/* Goal quick-picks */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-slate-400 mr-1">Vermögensziel:</span>
          {[500_000, 750_000, 1_000_000, 1_500_000, 2_000_000].map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGoalAmount(g)}
              className={`px-2.5 py-1 rounded-lg font-semibold tabular-nums ${
                goalAmount === g
                  ? 'bg-indigo-500 text-white'
                  : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {g >= 1_000_000 ? `${(g / 1_000_000).toFixed(g % 1_000_000 === 0 ? 0 : 1)} Mio. €` : `${g / 1000} Tsd. €`}
            </button>
          ))}
        </div>

        {/* Projection KPIs */}
        <div className="grid grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
            <div className="inline-flex items-center gap-1 text-slate-400">
              <span>Pessimistisch (P10)</span>
              <InfoTip
                title="10. Perzentil (Pessimistisch)"
                body="In 90 % der 400 simulierten Börsenszenarien endet dein Vermögen ÜBER diesem Wert — nur in den schlechtesten 10 % darunter."
              />
            </div>
            <div className="text-sm sm:text-base font-bold text-amber-300 tabular-nums mt-0.5">
              {formatCurrency(mc.finalP10, ccy, privacyMode, { compact: true })}
            </div>
            <div className="text-[11px] text-slate-500">
              Ziel: {mc.etaYearsP10 != null ? `in ${mc.etaYearsP10} J` : `> ${horizonYears} J`}
            </div>
          </div>
          <div className="rounded-xl bg-indigo-950/40 border border-indigo-500/40 p-3">
            <div className="inline-flex items-center gap-1 text-indigo-300">
              <span>Median (P50)</span>
              <InfoTip
                title="50. Perzentil (Median-Erwartung)"
                body="Der mittlere Verlauf der 400 Simulationen (die Hälfte läuft besser, die Hälfte schlechter) bei deiner gewählten jährlichen geometrischen Zielrendite (CAGR) und Volatilität."
              />
            </div>
            <div className="text-sm sm:text-base font-bold text-white tabular-nums mt-0.5">
              {formatCurrency(mc.finalP50, ccy, privacyMode, { compact: true })}
            </div>
            <div className="text-[11px] text-emerald-400 font-semibold">
              Ziel: {mc.etaYearsP50 != null ? `in ${mc.etaYearsP50} J` : `> ${horizonYears} J`}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
            <div className="inline-flex items-center gap-1 text-slate-400">
              <span>Optimistisch (P90)</span>
              <InfoTip
                title="90. Perzentil (Optimistisch)"
                body="Nur die besten 10 % der simulierten Marktverläufe erreichen oder übertreffen diesen Endwert."
              />
            </div>
            <div className="text-sm sm:text-base font-bold text-emerald-400 tabular-nums mt-0.5">
              {formatCurrency(mc.finalP90, ccy, privacyMode, { compact: true })}
            </div>
            <div className="text-[11px] text-slate-500">
              Ziel: {mc.etaYearsP90 != null ? `in ${mc.etaYearsP90} J` : `> ${horizonYears} J`}
            </div>
          </div>
        </div>

        {/* Chart */}
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={mc.points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
              <XAxis dataKey="year" tick={{ fill: '#94a3b8', fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis
                tick={{ fill: '#64748b', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                width={66}
                tickFormatter={(v: number) =>
                  privacyMode ? '•••' : formatCurrency(v, ccy, false, { compact: true, decimals: 0 }).replace(' €', '')
                }
              />
              <ReferenceLine y={goalAmount} stroke="#f59e0b" strokeDasharray="5 4" />
              <Tooltip
                contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '0.75rem', fontSize: '12px' }}
                formatter={(val, name) => {
                  const labels: Record<string, string> = {
                    p90: 'Optimistisch (P90)',
                    p50: 'Median (P50)',
                    p10: 'Pessimistisch (P10)',
                    invested: 'Eingezahltes Kapital',
                  };
                  return [formatCurrency(Number(val ?? 0), ccy, privacyMode), labels[String(name)] ?? String(name)];
                }}
              />
              <Area type="monotone" dataKey="p90" stroke="#10b981" strokeWidth={1.5} fill="#10b981" fillOpacity={0.12} dot={false} isAnimationActive={false} />
              <Area type="monotone" dataKey="p50" stroke="#818cf8" strokeWidth={2.5} fill="#6366f1" fillOpacity={0.2} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="p10" stroke="#f59e0b" strokeWidth={1.6} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="invested" stroke="#64748b" strokeWidth={1.4} strokeDasharray="4 4" dot={false} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Crash Stress Test Simulator */}
      <section className="rounded-3xl bg-slate-900/90 border border-rose-500/30 p-4 sm:p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Flame className="w-4 h-4 text-rose-400" />
                Crash-Stresstest Simulator
              </h3>
              <InfoTip
                title="Crash-Stresstest & Dry Powder"
                body="Simuliert einen plötzlichen Börseneinbruch auf deinen Wertpapieranteil (multipliziert mit deinem gewählten Depot-Beta), während dein Cash-Bestand stabil bleibt. „Dry Powder“ zeigt, wie viel Prozent Cash dir nach dem Crash zum günstigen Nachkaufen zur Verfügung stehen."
                formula="Neues Vermögen = Wertpapiere × (1 + Schock × Beta) + Cash"
              />
            </div>
            <p className="text-xs text-slate-400">
              Simuliert einen sofortigen Börsen-Crash auf deine Wertpapiere ({formatCurrency(securitiesValue, ccy, privacyMode, { compact: true })}) bei unverändertem Cash-Puffer ({formatCurrency(cashValue, ccy, privacyMode, { compact: true })}).
            </p>
          </div>
        </div>

        {/* Preset crash buttons */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {[
            { label: 'Korrektur −15 %', val: -15 },
            { label: 'Bärenmarkt −25 %', val: -25 },
            { label: 'COVID −34 %', val: -34 },
            { label: 'Finanzkrise −50 %', val: -50 },
          ].map((preset) => (
            <button
              key={preset.val}
              type="button"
              onClick={() => setMarketShockPct(preset.val)}
              className={`px-3 py-1.5 rounded-xl font-semibold transition-colors ${
                marketShockPct === preset.val
                  ? 'bg-rose-500 text-white'
                  : 'bg-slate-950 text-slate-300 border border-slate-800 hover:border-rose-500/40'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-1.5">
            <div className="flex justify-between">
              <span className="text-slate-400">Aktienmarkt-Schock</span>
              <span className="font-bold text-rose-400 tabular-nums">{marketShockPct} %</span>
            </div>
            <input
              type="range"
              min={-65}
              max={-5}
              step={1}
              value={marketShockPct}
              onChange={(e) => setMarketShockPct(Number(e.target.value))}
              className="w-full accent-rose-500"
            />
          </div>
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-1.5">
            <div className="flex justify-between">
              <span className="text-slate-400">Angenommenes Depot-Beta</span>
              <span className="font-bold text-slate-200 tabular-nums">{assumedBeta.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={1.6}
              step={0.05}
              value={assumedBeta}
              onChange={(e) => setAssumedBeta(Number(e.target.value))}
              className="w-full accent-amber-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl bg-rose-950/30 border border-rose-500/30 p-3">
            <div className="inline-flex items-center gap-1 text-rose-300/80">
              <span>Buchverlust</span>
              <InfoTip
                title="Simulierter Buchverlust (€)"
                body="Absoluter Wertverlust deiner Wertpapiere bei dem gewählten Markt-Schock multipliziert mit deinem Depot-Beta."
              />
            </div>
            <div className="text-base font-bold text-rose-400 tabular-nums mt-0.5">
              {formatCurrency(shockedLossEur, ccy, privacyMode, { signed: true })}
            </div>
            <div className="text-[11px] text-slate-400 tabular-nums">
              Wertpapiere: {equityShockPct.toFixed(1)} %
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
            <div className="inline-flex items-center gap-1 text-slate-400">
              <span>Neues Gesamtvermögen</span>
              <InfoTip
                title="Verbleibendes Gesamtvermögen"
                body="Wert deiner geschockten Wertpapiere zuzüglich deines unveränderten Cash-Bestands sowie der resultierende Gesamt-Drawdown."
              />
            </div>
            <div className="text-base font-bold text-white tabular-nums mt-0.5">
              {formatCurrency(shockedTotal, ccy, privacyMode)}
            </div>
            <div className="text-[11px] text-amber-400 tabular-nums">
              Gesamt-Drawdown: {shockedTotalDropPct.toFixed(1)} %
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
            <div className="inline-flex items-center gap-1 text-slate-400">
              <span>Cash-Puffer Wirkung</span>
              <InfoTip
                title="Abfederung durch Cash"
                body="Um wie viele Prozentpunkte dein Cash-Anteil den prozentualen Gesamtverlust im Vergleich zum reinen Wertpapier-Einbruch reduziert."
              />
            </div>
            <div className="text-base font-bold text-sky-400 tabular-nums mt-0.5">
              +{(Math.abs(equityShockPct) - Math.abs(shockedTotalDropPct)).toFixed(1)} %
            </div>
            <div className="text-[11px] text-slate-500">weniger Gesamtverlust</div>
          </div>
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
            <div className="inline-flex items-center gap-1 text-slate-400">
              <span>Dry Powder nach Crash</span>
              <InfoTip
                title="Dry Powder (Nachkauf-Liquidität)"
                body="Dein neuer Cash-Anteil am Gesamtvermögen nach dem Crash — so viel Liquidität steht dir für antizyklische Nachkäufe zu Tiefstkursen bereit."
              />
            </div>
            <div className="text-base font-bold text-emerald-400 tabular-nums mt-0.5">
              {postCrashCashPct.toFixed(1)} % Cash
            </div>
            <div className="text-[11px] text-slate-500">
              {formatCurrency(cashValue, ccy, privacyMode, { compact: true })} zum Nachkaufen
            </div>
          </div>
        </div>

        <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
          <Info className="w-3.5 h-3.5 shrink-0 text-slate-400" />
          Tipp: Im Tab <strong>ETF-Vergleich</strong> siehst du dein exaktes historisches Beta gegen deinen Referenz-ETF und kannst es hier direkt einstellen.
        </p>
      </section>

      <NetSwrCalculatorBlock
        audit={audit}
        totalValue={totalValue}
        projectedMedianValue={mc.finalP50}
        horizonYears={horizonYears}
        ccy={ccy}
        privacyMode={privacyMode}
      />
    </div>
  );
}

function ForwardRiskAndStressSection({
  snapshot,
  privacyMode,
}: {
  snapshot: PortfolioSnapshot;
  privacyMode: boolean;
}) {
  const ccy = snapshot.baseCurrency;
  const riskBudget = useMemo(
    () => computeMctrRiskBudget(snapshot.holdings),
    [snapshot.holdings]
  );
  const stressTests = useMemo(() => {
    const lt = computeLookThroughReport(snapshot.holdings, snapshot.accounts);
    return computeMacroStressTests(snapshot, lt);
  }, [snapshot]);

  return (
    <div className="space-y-4">
      {/* 1. Macro & FX Stress-Test Matrix */}
      <section className="rounded-2xl bg-slate-900/90 border border-slate-800/90 p-4 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            Makro- &amp; Währungs-Stresstests (Look-Through)
          </h3>
          <InfoTip
            title="Vorwärtsgerichtete Szenario-Stresstests"
            body="Schätzt die sofortige Auswirkung von 4 konkreten Markt-, Zins- und Währungsschocks direkt auf Basis deiner durchleuchteten Sektor-, Regionen- (USD) und Cash-Quoten."
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          {stressTests.map((sc) => (
            <div
              key={sc.id}
              className="rounded-xl bg-slate-950/75 border border-slate-800/80 p-3 space-y-1.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="font-bold text-slate-100">{sc.label}</div>
                <div className="text-right shrink-0 tabular-nums">
                  <div className="font-bold text-rose-400">
                    {formatPercent(sc.estimatedImpactPct)}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {formatCurrency(sc.estimatedImpactEur, ccy, privacyMode, {
                      signed: true,
                      compact: true,
                      decimals: 0,
                    })}
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-slate-400 leading-snug">{sc.assumption}</div>
              <div className="text-[10px] text-indigo-300/90 font-medium">{sc.mainDriver}</div>
            </div>
          ))}
        </div>
      </section>

      {/* 2. Marginal Contribution to Risk (Euler MCTR Risk Budget) */}
      {riskBudget.items.length > 0 && (
        <section className="rounded-2xl bg-slate-900/90 border border-slate-800/90 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Target className="w-4 h-4 text-amber-400 shrink-0" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                Risiko-Beitrag je Position (Euler MCTR)
              </h3>
              <InfoTip
                title="Marginal Contribution to Risk (Euler-Zerlegung)"
                body="Zeigt, wie viel Prozent deiner gesamten Portfolio-Schwankung (Volatilität) tatsächlich von jeder einzelnen Position verursacht werden — inklusive Korrelationen. Alle Positionen summieren sich exakt zu 100 %. Faktor > 1,3x = Risikoverstärker."
                formula="Risikoanteil_i = w_i · (Σ · w)_i ÷ σ_p²"
              />
            </div>
            <span className="text-[11px] font-semibold text-amber-300 bg-amber-500/10 border border-amber-500/25 px-2.5 py-0.5 rounded-full tabular-nums">
              Top 5 treiben {riskBudget.top5RiskConcentrationPct.toFixed(0)} % des Gesamtrisikos
            </span>
          </div>

          <div className="space-y-2 text-xs tabular-nums">
            {riskBudget.items.slice(0, 10).map((it) => {
              const isAmplifier = it.riskToWeightRatio >= 1.3;
              const isDampener = it.riskToWeightRatio <= 0.75;
              return (
                <div
                  key={it.uuid}
                  className="rounded-xl bg-slate-950/65 border border-slate-800/80 px-3 py-2 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-200 truncate">{it.name}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] text-slate-400">
                        Kapital {it.capitalWeightPct.toFixed(1)} %
                      </span>
                      <span className="font-bold text-slate-100">
                        Risiko {it.riskSharePct.toFixed(1)} %
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md border ${
                          isAmplifier
                            ? 'bg-rose-500/12 text-rose-300 border-rose-500/30'
                            : isDampener
                            ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
                            : 'bg-slate-800 text-slate-300 border-slate-700'
                        }`}
                      >
                        {it.riskToWeightRatio.toFixed(1)}x
                      </span>
                    </div>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden flex">
                    <div
                      className={`h-full rounded-full ${
                        isAmplifier ? 'bg-rose-400' : isDampener ? 'bg-emerald-400' : 'bg-indigo-400'
                      }`}
                      style={{ width: `${Math.min(100, it.riskSharePct * 2.5)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
