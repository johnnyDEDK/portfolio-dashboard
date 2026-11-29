import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Coins, Calendar, Sparkles, Landmark } from 'lucide-react';
import type { PortfolioSnapshot } from '../domain/types';
import {
  formatCurrency,
  formatMonthLabel,
  formatPercent,
  MONTH_NAMES_SHORT,
} from '../components/Formatters';
import { InfoTip } from '../components/InfoTip';
import { KpiCard } from '../components/KpiCard';

interface DividendsDashboardProps {
  snapshot: PortfolioSnapshot;
  privacyMode: boolean;
}

export function DividendsDashboard({ snapshot, privacyMode }: DividendsDashboardProps) {
  const [view, setView] = useState<'yearly' | 'monthly' | 'heatmap'>('yearly');
  const div = snapshot.dividends;
  const ccy = snapshot.baseCurrency;

  const last24Months = div.monthly.slice(-24);
  const last5Years = div.yearly.slice(-5).reverse();

  // Compute max monthly cell value for heatmap color scaling
  const maxMonthVal = last5Years.reduce(
    (max, y) => Math.max(max, ...y.byMonth),
    1
  );

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Letzte 12 Monate"
          value={formatCurrency(div.trailing12MonthsNet, ccy, privacyMode)}
          subValue={`Ø ${formatCurrency(div.trailing12MonthsNet / 12, ccy, privacyMode)} / Monat`}
          tone="positive"
          icon={<Coins className="w-4 h-4" />}
          info={{
            title: 'Trailing 12 Months (TTM) Dividenden',
            body: 'Summe aller Netto-Dividenden der letzten 365 Tage (nach Steuern und Gebühren). Der Monatsdurchschnitt darunter zeigt dein aktuelles passives Dividenden-Einkommen pro Monat.',
          }}
        />
        <KpiCard
          label="Laufendes Jahr (YTD)"
          value={formatCurrency(div.ytdNet, ccy, privacyMode)}
          subValue="Dividenden Netto"
          tone="accent"
          icon={<Calendar className="w-4 h-4" />}
          info={{
            title: 'Year-to-Date (YTD) Dividenden',
            body: 'Alle im laufenden Kalenderjahr bisher ausgezahlten Netto-Dividenden.',
          }}
        />
        <KpiCard
          label="Dividenden Gesamt"
          value={formatCurrency(div.totalNet, ccy, privacyMode)}
          subValue={`Steuern: ${formatCurrency(div.totalTaxes, ccy, privacyMode, { compact: true })}`}
          icon={<Sparkles className="w-4 h-4" />}
          info={{
            title: 'Kumulierte Dividenden (Gesamt)',
            body: 'Alle seit Beginn des Portfolios erhaltenen Netto-Dividenden sowie die insgesamt darauf einbehaltenen Steuern.',
          }}
        />
        <KpiCard
          label="Zinsen Gesamt"
          value={formatCurrency(div.totalInterest, ccy, privacyMode)}
          subValue="Kontozinsen Netto"
          icon={<Landmark className="w-4 h-4" />}
          info={{
            title: 'Kontozinsen (Netto)',
            body: 'Summe aller Zinserträge auf deinen Verrechnungs- und Tagesgeldkonten abzüglich etwaiger Zinsbelastungen.',
          }}
        />
      </section>

      {/* Main Chart Card */}
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-slate-100">Ausschüttungen &amp; Cashflow</h3>
            <InfoTip
              title="Ausschüttungs-Ansichten"
              body="Wechsle zwischen Jahresvergleich (Wachstum deines passiven Cashflows), 24-Monatsverlauf und der Monats-Matrix (Heatmap), um sofort deine dividendenstarken Quartalsmonate zu erkennen."
            />
          </div>
          <div className="inline-flex rounded-xl bg-slate-950/80 border border-slate-800 p-1">
            {(
              [
                ['yearly', 'Jahre'],
                ['monthly', '24 Monate'],
                ['heatmap', 'Monats-Matrix'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setView(k)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                  view === k ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {view === 'yearly' && (
          <div className="h-64 sm:h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={div.yearly} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis dataKey="year" tick={{ fill: '#94a3b8', fontSize: 12 }} tickLine={false} axisLine={false} />
                <YAxis
                  tick={{ fill: '#64748b', fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v: number) =>
                    privacyMode ? '•••' : formatCurrency(v, ccy, false, { compact: true, decimals: 0 }).replace(' €', '')
                  }
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: '0.75rem',
                    fontSize: '12px',
                  }}
                  formatter={(value, name) => [
                    formatCurrency(Number(value ?? 0), ccy, privacyMode),
                    name === 'net' ? 'Dividenden (Netto)' : 'Zinsen',
                  ]}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="net" name="Dividenden (Netto)" stackId="a" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="interest" name="Zinsen" stackId="a" fill="#38bdf8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {view === 'monthly' && (
          <div className="h-64 sm:h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={last24Months} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis
                  dataKey="month"
                  tickFormatter={formatMonthLabel}
                  tick={{ fill: '#94a3b8', fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={24}
                />
                <YAxis
                  tick={{ fill: '#64748b', fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v: number) => (privacyMode ? '•••' : `${Math.round(v)}`)}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: '0.75rem',
                    fontSize: '12px',
                  }}
                  labelFormatter={(l) => formatMonthLabel(String(l))}
                  formatter={(value, name) => [
                    formatCurrency(Number(value ?? 0), ccy, privacyMode),
                    name === 'net' ? 'Dividenden (Netto)' : 'Zinsen',
                  ]}
                />
                <Bar dataKey="net" name="Dividenden (Netto)" stackId="m" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="interest" name="Zinsen" stackId="m" fill="#38bdf8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {view === 'heatmap' && (
          <div className="space-y-1">
            <div className="sm:hidden text-[11px] text-slate-500 text-right">← seitlich wischen →</div>
            <div className="overflow-x-auto -mx-1 px-1">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="text-slate-400">
                    <th className="sticky left-0 z-10 bg-slate-900 text-left py-2 pr-2 font-semibold">Jahr</th>
                    {MONTH_NAMES_SHORT.map((m) => (
                      <th key={m} className="text-center py-2 px-1 font-medium">
                        {m}
                      </th>
                    ))}
                    <th className="text-right py-2 pl-2 font-semibold">Summe</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 tabular-nums">
                  {last5Years.map((y) => (
                    <tr key={y.year}>
                      <td className="sticky left-0 z-10 bg-slate-900 py-2 pr-2 font-bold text-slate-200">{y.year}</td>
                      {y.byMonth.map((val, idx) => {
                        const intensity = val > 0 ? Math.max(0.15, Math.min(1, val / maxMonthVal)) : 0;
                        return (
                          <td key={idx} className="p-1 text-center">
                            <div
                              className="rounded-md py-1.5 px-1 text-[11px] font-medium"
                              style={{
                                backgroundColor:
                                  intensity > 0
                                    ? `rgba(16, 185, 129, ${(intensity * 0.55).toFixed(2)})`
                                    : 'rgba(15, 23, 42, 0.5)',
                                color: intensity > 0.3 ? '#ecfdf5' : '#64748b',
                              }}
                            >
                              {val > 0 ? (privacyMode ? '•' : Math.round(val)) : '–'}
                            </div>
                          </td>
                        );
                      })}
                      <td className="py-2 pl-2 text-right font-bold text-emerald-400">
                        {formatCurrency(y.net, ccy, privacyMode, { decimals: 0 })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Top Dividend Payers */}
      {div.bySecurity.length > 0 && (
        <section className="rounded-2xl bg-slate-900/90 border border-slate-800/80 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Top Dividendenzahler (Gesamt)
              </h3>
              <InfoTip
                title="Yield on Cost (YoC)"
                body="Yield on Cost (Einstandsrendite) setzt die Netto-Dividenden der letzten 12 Monate ins Verhältnis zu deinem ursprünglichen FIFO-Einstandswert — nicht zum aktuellen Kurs. Bei langjährig gehaltenen Wachstums- oder Dividendenwerten steigt dein persönlicher YoC oft weit über die aktuelle Dividendenrendite."
                formula="YoC = Dividenden (letzte 12M) / FIFO-Einstandswert"
              />
            </div>
            <span className="text-[11px] text-slate-500">inkl. Yield on Cost (12M)</span>
          </div>
          <div className="divide-y divide-slate-800/70">
            {div.bySecurity.slice(0, 15).map((item) => (
              <div key={item.securityUuid} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-100 truncate">{item.name}</div>
                  <div className="text-xs text-slate-400 tabular-nums">
                    {item.count} Ausschüttungen
                    {item.yieldOnCostPct != null ? ` • YoC ${formatPercent(item.yieldOnCostPct, false)}` : ''}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-bold text-emerald-400 tabular-nums">
                    {formatCurrency(item.net, ccy, privacyMode)}
                  </div>
                  {item.taxes > 0.01 && (
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      Brutto {formatCurrency(item.gross, ccy, privacyMode)}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
