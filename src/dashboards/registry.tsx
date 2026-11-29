import type { ReactNode } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { PortfolioSnapshot, TimeRangeKey, TransactionType } from '../domain/types';
import { formatCurrency, formatPercent, formatShortDate } from '../components/Formatters';

export interface WidgetRenderContext {
  snapshot: PortfolioSnapshot;
  range: TimeRangeKey;
  privacyMode: boolean;
}

export interface DashboardWidgetDef {
  id: string;
  title: string;
  description: string;
  category: 'Performance' | 'Holdings' | 'Cashflow' | 'Allokation';
  span: 'half' | 'full';
  render: (ctx: WidgetRenderContext) => ReactNode;
}

const TX_LABELS: Record<TransactionType, string> = {
  PURCHASE: 'Kauf',
  SALE: 'Verkauf',
  INBOUND_DELIVERY: 'Einlieferung',
  OUTBOUND_DELIVERY: 'Auslieferung',
  SECURITY_TRANSFER: 'Umbuchung WP',
  CASH_TRANSFER: 'Umbuchung',
  DEPOSIT: 'Einlage',
  REMOVAL: 'Entnahme',
  DIVIDEND: 'Dividende',
  INTEREST: 'Zinsen',
  INTEREST_CHARGE: 'Zinsbelastung',
  TAX: 'Steuer',
  TAX_REFUND: 'Steuerrück.',
  FEE: 'Gebühr',
  FEE_REFUND: 'Gebührenerst.',
};

/**
 * Central Widget Registry for Custom Dashboards.
 * To add a new dashboard widget, simply append a new `DashboardWidgetDef` entry here!
 */
export const WIDGET_REGISTRY: DashboardWidgetDef[] = [
  {
    id: 'kpi-summary',
    title: 'Performance-KPIs',
    description: 'Gesamtvermögen, TTWROR, IZF und Max. Drawdown auf einen Blick.',
    category: 'Performance',
    span: 'full',
    render: ({ snapshot, range, privacyMode }) => {
      const perf = snapshot.getPerformance(range);
      const ccy = snapshot.baseCurrency;
      return (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-sm">
          <div className="rounded-xl bg-slate-950/70 p-3 border border-slate-800/70">
            <div className="text-[11px] text-slate-400">Gesamtvermögen</div>
            <div className="font-bold text-white tabular-nums mt-0.5">
              {formatCurrency(perf.totalValue, ccy, privacyMode)}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/70 p-3 border border-slate-800/70">
            <div className="text-[11px] text-slate-400">TTWROR ({range})</div>
            <div
              className={`font-bold tabular-nums mt-0.5 ${
                perf.ttwrorPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {formatPercent(perf.ttwrorPct)}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/70 p-3 border border-slate-800/70">
            <div className="text-[11px] text-slate-400">XIRR (p.a.)</div>
            <div
              className={`font-bold tabular-nums mt-0.5 ${
                (perf.irrPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {formatPercent(perf.irrPct)}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/70 p-3 border border-slate-800/70">
            <div className="text-[11px] text-slate-400">Max. Drawdown</div>
            <div className="font-bold text-slate-200 tabular-nums mt-0.5">
              {formatPercent(perf.maxDrawdownPct)}
            </div>
          </div>
        </div>
      );
    },
  },
  {
    id: 'chart-wealth-mini',
    title: 'Vermögensverlauf',
    description: 'Gesamtvermögen über den gewählten Zeitraum.',
    category: 'Performance',
    span: 'full',
    render: ({ snapshot, range, privacyMode }) => {
      const perf = snapshot.getPerformance(range);
      const ccy = snapshot.baseCurrency;
      return (
        <div className="h-48 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={perf.timeSeries} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
              <XAxis dataKey="date" tickFormatter={formatShortDate} tick={{ fill: '#64748b', fontSize: 10 }} tickLine={false} axisLine={false} minTickGap={40} />
              <YAxis tick={{ fill: '#64748b', fontSize: 10 }} tickLine={false} axisLine={false} tickFormatter={(v: number) => (privacyMode ? '••' : formatCurrency(v, ccy, false, { compact: true, decimals: 0 }).replace(' €', ''))} />
              <Tooltip
                contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '0.75rem', fontSize: '12px' }}
                labelFormatter={(l) => formatShortDate(String(l))}
                formatter={(v) => [formatCurrency(Number(v ?? 0), ccy, privacyMode), 'Vermögen']}
              />
              <Area type="monotone" dataKey="totalValue" stroke="#818cf8" strokeWidth={2} fill="#6366f1" fillOpacity={0.2} dot={false} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      );
    },
  },
  {
    id: 'list-top-movers',
    title: 'Top Gewinner & Verlierer',
    description: 'Stärkste und schwächste Positionen nach unrealisierter Rendite.',
    category: 'Holdings',
    span: 'half',
    render: ({ snapshot }) => {
      const sorted = [...snapshot.holdings].sort((a, b) => b.unrealizedGainPct - a.unrealizedGainPct);
      const winners = sorted.slice(0, 3);
      const losers = sorted.slice(-3).reverse();
      return (
        <div className="space-y-3 text-xs">
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-emerald-400 uppercase tracking-wider">Top Gewinner</div>
            {winners.map((h) => (
              <div key={h.security.uuid} className="flex items-center justify-between gap-2">
                <span className="text-slate-200 truncate">{h.security.name}</span>
                <span className="font-bold text-emerald-400 tabular-nums shrink-0">
                  {formatPercent(h.unrealizedGainPct)}
                </span>
              </div>
            ))}
          </div>
          <div className="space-y-1.5 pt-2 border-t border-slate-800/80">
            <div className="text-[11px] font-semibold text-rose-400 uppercase tracking-wider">Schwächste</div>
            {losers.map((h) => (
              <div key={h.security.uuid} className="flex items-center justify-between gap-2">
                <span className="text-slate-200 truncate">{h.security.name}</span>
                <span className={`font-bold tabular-nums shrink-0 ${h.unrealizedGainPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {formatPercent(h.unrealizedGainPct)}
                </span>
              </div>
            ))}
          </div>
        </div>
      );
    },
  },
  {
    id: 'list-day-movers',
    title: 'Tages-Bewegungen',
    description: 'Positionen mit der größten heutigen Kursänderung.',
    category: 'Holdings',
    span: 'half',
    render: ({ snapshot, privacyMode }) => {
      const ccy = snapshot.baseCurrency;
      const withDay = snapshot.holdings
        .filter((h) => h.dayChangePct != null)
        .sort((a, b) => Math.abs(b.dayChangePct ?? 0) - Math.abs(a.dayChangePct ?? 0))
        .slice(0, 6);
      if (withDay.length === 0) {
        return <div className="text-xs text-slate-500">Keine Tagesänderungen verfügbar.</div>;
      }
      return (
        <div className="divide-y divide-slate-800/60 text-xs">
          {withDay.map((h) => {
            const pos = (h.dayChangePct ?? 0) >= 0;
            return (
              <div key={h.security.uuid} className="py-2 flex items-center justify-between gap-2">
                <span className="text-slate-200 truncate">{h.security.name}</span>
                <div className="text-right shrink-0 tabular-nums">
                  <span className={`font-bold ${pos ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {formatPercent(h.dayChangePct)}
                  </span>
                  {h.dayChangeValue != null && (
                    <span className="text-slate-500 ml-1.5">
                      {formatCurrency(h.dayChangeValue, ccy, privacyMode, { signed: true, decimals: 0 })}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      );
    },
  },
  {
    id: 'chart-dividends-yearly-mini',
    title: 'Dividenden pro Jahr',
    description: 'Jährliche Netto-Dividenden im Balkendiagramm.',
    category: 'Cashflow',
    span: 'half',
    render: ({ snapshot, privacyMode }) => {
      const ccy = snapshot.baseCurrency;
      return (
        <div className="h-44 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={snapshot.dividends.yearly} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
              <XAxis dataKey="year" tick={{ fill: '#94a3b8', fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fill: '#64748b', fontSize: 10 }} tickLine={false} axisLine={false} tickFormatter={(v: number) => (privacyMode ? '••' : `${Math.round(v)}`)} />
              <Tooltip
                contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '0.75rem', fontSize: '12px' }}
                formatter={(v) => [formatCurrency(Number(v ?? 0), ccy, privacyMode), 'Dividenden']}
              />
              <Bar dataKey="net" fill="#10b981" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      );
    },
  },
  {
    id: 'chart-depots-mini',
    title: 'Verteilung nach Depots & Konten',
    description: 'Donut-Chart der Vermögensaufteilung auf Depots und Cash.',
    category: 'Allokation',
    span: 'half',
    render: ({ snapshot, privacyMode }) => {
      const ccy = snapshot.baseCurrency;
      const alloc =
        snapshot.allocations.find((a) => a.taxonomyId === '__builtin_depots') ?? snapshot.allocations[0];
      if (!alloc) return <div className="text-xs text-slate-500">Keine Daten.</div>;
      return (
        <div className="h-44 w-full flex items-center gap-3">
          <div className="w-36 h-36 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={alloc.nodes} dataKey="value" nameKey="name" innerRadius="55%" outerRadius="88%" stroke="none" isAnimationActive={false}>
                  {alloc.nodes.map((n) => (
                    <Cell key={n.id} fill={n.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '0.75rem', fontSize: '12px' }}
                  formatter={(v) => formatCurrency(Number(v ?? 0), ccy, privacyMode)}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex-1 min-w-0 space-y-1.5 text-xs overflow-y-auto max-h-40">
            {alloc.nodes.slice(0, 6).map((n) => (
              <div key={n.id} className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: n.color }} />
                  <span className="text-slate-300 truncate">{n.name}</span>
                </div>
                <span className="font-semibold text-slate-100 tabular-nums shrink-0">
                  {n.actualPct.toFixed(1)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      );
    },
  },
  {
    id: 'list-recent-transactions',
    title: 'Letzte Buchungen',
    description: 'Die 15 aktuellsten Transaktionen aus deiner .portfolio Datei.',
    category: 'Cashflow',
    span: 'full',
    render: ({ snapshot, privacyMode }) => {
      const secMap = new Map(snapshot.client.securities.map((s) => [s.uuid, s.name]));
      const recent = [...snapshot.client.transactions].reverse().slice(0, 15);
      return (
        <div className="divide-y divide-slate-800/70 text-xs max-h-80 overflow-y-auto">
          {recent.map((tx) => {
            const secName = tx.securityUuid ? secMap.get(tx.securityUuid) : undefined;
            const isInflow = ['DEPOSIT', 'SALE', 'DIVIDEND', 'INTEREST', 'TAX_REFUND', 'FEE_REFUND'].includes(tx.type);
            return (
              <div key={tx.uuid} className="py-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-semibold text-slate-300 shrink-0">
                      {TX_LABELS[tx.type]}
                    </span>
                    <span className="text-slate-100 font-medium truncate">
                      {secName || tx.note || 'Kontobuchung'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{formatShortDate(tx.date)}</div>
                </div>
                <div
                  className={`font-bold tabular-nums shrink-0 ${
                    isInflow ? 'text-emerald-400' : 'text-slate-200'
                  }`}
                >
                  {formatCurrency(tx.amount, tx.currencyCode, privacyMode)}
                </div>
              </div>
            );
          })}
        </div>
      );
    },
  },
  {
    id: 'list-accounts-mini',
    title: 'Kontostände',
    description: 'Aktuelle Salden aller aktiven Verrechnungskonten.',
    category: 'Cashflow',
    span: 'half',
    render: ({ snapshot, privacyMode }) => {
      const ccy = snapshot.baseCurrency;
      const active = snapshot.accounts.filter((a) => Math.abs(a.balanceInBase) > 0.01);
      return (
        <div className="divide-y divide-slate-800/60 text-xs">
          {active.map((a) => (
            <div key={a.account.uuid} className="py-2 flex items-center justify-between gap-2">
              <span className="text-slate-200 truncate">{a.account.name}</span>
              <span className="font-bold text-slate-100 tabular-nums shrink-0">
                {formatCurrency(a.balanceInBase, ccy, privacyMode)}
              </span>
            </div>
          ))}
        </div>
      );
    },
  },
];

export function getWidgetById(id: string): DashboardWidgetDef | undefined {
  return WIDGET_REGISTRY.find((w) => w.id === id);
}
