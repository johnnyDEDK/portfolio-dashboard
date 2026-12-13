import { useMemo } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { GitCompareArrows, X } from 'lucide-react';
import type { PortfolioSnapshot, SecurityHolding, TransactionType } from '../domain/types';
import {
  formatCurrency,
  formatPercent,
  formatShares,
  formatShortDate,
} from './Formatters';
import { InfoTip } from './InfoTip';
import { ChartRangeSlider, ChartZoomToolbar, ZoomableChartBox, useChartZoom } from './ChartZoomControls';

interface SecurityDetailModalProps {
  holding: SecurityHolding | null;
  snapshot: PortfolioSnapshot;
  privacyMode: boolean;
  onClose: () => void;
  onCompare?: (securityUuid: string) => void;
}

const TX_LABELS: Record<TransactionType, string> = {
  PURCHASE: 'Kauf',
  SALE: 'Verkauf',
  INBOUND_DELIVERY: 'Einlieferung',
  OUTBOUND_DELIVERY: 'Auslieferung',
  SECURITY_TRANSFER: 'Umbuchung',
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

interface PriceChartRow {
  date: string;
  close: number;
  buyPrice?: number;
  sellPrice?: number;
}

export function SecurityDetailModal({
  holding,
  snapshot,
  privacyMode,
  onClose,
  onCompare,
}: SecurityDetailModalProps) {
  const secTxs = useMemo(() => {
    if (!holding) return [];
    return snapshot.client.transactions
      .filter((t) => t.securityUuid === holding.security.uuid)
      .sort((a, b) => b.timestamp - a.timestamp);
  }, [holding, snapshot.client.transactions]);

  const chartData = useMemo((): PriceChartRow[] => {
    if (!holding) return [];
    const prices = holding.security.prices;
    if (prices.length === 0) return [];

    // Compute share-weighted execution price per date for buys & sells (in transaction/base currency)
    const buyAgg = new Map<string, { amount: number; shares: number }>();
    const sellAgg = new Map<string, { amount: number; shares: number }>();
    let firstTxDate = prices[0].date;

    for (const tx of secTxs) {
      if (tx.date < firstTxDate) firstTxDate = tx.date;
      if ((tx.type === 'PURCHASE' || tx.type === 'INBOUND_DELIVERY') && tx.shares > 0) {
        const prev = buyAgg.get(tx.date) ?? { amount: 0, shares: 0 };
        prev.amount += tx.amount;
        prev.shares += tx.shares;
        buyAgg.set(tx.date, prev);
      } else if ((tx.type === 'SALE' || tx.type === 'OUTBOUND_DELIVERY') && tx.shares > 0) {
        const prev = sellAgg.get(tx.date) ?? { amount: 0, shares: 0 };
        prev.amount += tx.amount;
        prev.shares += tx.shares;
        sellAgg.set(tx.date, prev);
      }
    }

    const buyByDate = new Map<string, number>();
    for (const [d, agg] of buyAgg.entries()) {
      buyByDate.set(d, agg.amount / agg.shares);
    }
    const sellByDate = new Map<string, number>();
    for (const [d, agg] of sellAgg.entries()) {
      sellByDate.set(d, agg.amount / agg.shares);
    }

    // Filter price series from earliest transaction (if transactions exist)
    const earliestTx = secTxs.length > 0 ? secTxs[secTxs.length - 1].date : prices[0].date;
    const filtered = prices.filter((p) => p.date >= earliestTx || p.date >= prices[Math.max(0, prices.length - 260)].date);
    const source = filtered.length >= 20 ? filtered : prices;

    // Downsample while ALWAYS preserving exact buy/sell dates
    const step = Math.max(1, Math.floor(source.length / 240));
    const rows: PriceChartRow[] = [];
    const seenDates = new Set<string>();

    for (let i = 0; i < source.length; i++) {
      const p = source[i];
      const buyExec = buyByDate.get(p.date);
      const sellExec = sellByDate.get(p.date);
      if (i % step === 0 || i === source.length - 1 || buyExec != null || sellExec != null) {
        seenDates.add(p.date);
        rows.push({
          date: p.date,
          close: Number(p.close.toFixed(4)),
          // Plot markers at the ACTUAL execution price (so a single purchase sits exactly on the FIFO Ø line)
          buyPrice: buyExec != null ? Number(buyExec.toFixed(4)) : undefined,
          sellPrice: sellExec != null ? Number(sellExec.toFixed(4)) : undefined,
        });
      }
    }

    // Attach buy/sell markers whose date fell on a weekend/holiday to nearest next trading day
    const attachNearest = (map: Map<string, number>, key: 'buyPrice' | 'sellPrice') => {
      for (const [txDate, execPrice] of map.entries()) {
        if (seenDates.has(txDate)) continue;
        const target = rows.find((r) => r.date >= txDate) ?? rows[rows.length - 1];
        if (target) target[key] = Number(execPrice.toFixed(4));
      }
    };
    attachNearest(buyByDate, 'buyPrice');
    attachNearest(sellByDate, 'sellPrice');

    return rows;
  }, [holding, secTxs]);

  const secZoom = useChartZoom(chartData, {
    resetKey: holding?.security.uuid ?? 'none',
    valueKeys: ['close', 'buyPrice', 'sellPrice'],
    allowLogScale: true,
  });

  if (!holding) return null;
  const ccy = snapshot.baseCurrency;
  const isOpen = holding.shares > 1e-6;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-2xl rounded-t-3xl sm:rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-800">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-white truncate">{holding.security.name}</h2>
            <p className="text-xs text-slate-400 font-mono truncate">
              {[holding.security.isin, holding.security.wkn, holding.security.tickerSymbol]
                .filter(Boolean)
                .join(' · ') || holding.security.currencyCode}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onCompare && holding.security.prices.length >= 2 && (
              <button
                type="button"
                onClick={() => {
                  onCompare(holding.security.uuid);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/35 text-xs font-semibold text-indigo-300 transition-colors"
                title="In den Depot-Kursvergleich übernehmen"
              >
                <GitCompareArrows className="w-3.5 h-3.5" />
                <span>Vergleichen</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
              aria-label="Schließen"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {/* KPI strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="text-slate-500">{isOpen ? 'Marktwert' : 'Realisierter G/V'}</div>
              <div className="text-sm font-bold text-white tabular-nums mt-0.5">
                {isOpen
                  ? formatCurrency(holding.marketValue, ccy, privacyMode)
                  : formatCurrency(holding.realizedGain, ccy, privacyMode, { signed: true })}
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-500">
                <span>XIRR (p.a.)</span>
                <InfoTip
                  title="XIRR inkl. & exkl. Dividenden"
                  body="Der interne Zinsfuß (IZF / XIRR) misst deine persönliche jährliche Rendite unter Berücksichtigung aller Kauf-/Verkaufszeitpunkte. „inkl. Div.“ enthält alle Dividenden-Cashflows, „exkl. Div.“ zeigt die reine Kurs-/Handelsrendite p.a."
                />
              </div>
              <div
                className={`text-sm font-bold tabular-nums mt-0.5 ${
                  holding.xirrPct == null
                    ? 'text-slate-400'
                    : holding.xirrPct >= 0
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }`}
              >
                {formatPercent(holding.xirrPct)}{' '}
                <span className="text-[10px] font-medium text-slate-500">inkl. Div.</span>
              </div>
              <div
                className={`text-[11px] font-semibold tabular-nums mt-0.5 ${
                  holding.xirrExDivPct == null
                    ? 'text-slate-500'
                    : holding.xirrExDivPct >= 0
                    ? 'text-emerald-400/80'
                    : 'text-rose-400/80'
                }`}
              >
                {formatPercent(holding.xirrExDivPct)}{' '}
                <span className="text-[10px] font-normal text-slate-500">exkl. Div.</span>
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-500">
                <span>Aktueller Kurs</span>
                <InfoTip
                  title="Aktueller Kurs & FIFO Ø"
                  body="Zeigt den aktuellsten Kurs in deiner Basiswährung sowie deinen steuerlichen durchschnittlichen Einstandskurs nach dem First-In-First-Out-Prinzip (FIFO) inkl. Kaufgebühren."
                />
              </div>
              <div className="text-sm font-bold text-slate-100 tabular-nums mt-0.5">
                {formatCurrency(holding.currentPriceInBase, ccy, false)}
              </div>
              {isOpen && (
                <div className="text-[11px] text-slate-500 tabular-nums">
                  FIFO Ø {formatCurrency(holding.avgBuyPrice, ccy, false)}
                </div>
              )}
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="text-slate-500">Dividenden</div>
              <div className="text-sm font-bold text-emerald-400 tabular-nums mt-0.5">
                {formatCurrency(holding.dividendsReceived, ccy, privacyMode)}
              </div>
            </div>
          </div>

          {/* Price Chart with Buy/Sell Markers */}
          {chartData.length > 2 ? (
            <section className="rounded-2xl bg-slate-950/60 border border-slate-800 p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-300">
                  Kursverlauf &amp; Einstiegspunkte
                  <InfoTip
                    title="Kursverlauf & Kauf-/Verkaufspunkte"
                    body="Die blaue Linie zeigt die historischen Schlusskurse aus deiner Portfolio-Datei. Grüne bzw. rote Punkte markieren deinen tatsächlichen Ausführungskurs (Kaufbetrag ÷ Stückzahl); die gelbe Linie zeigt deinen aktuellen FIFO-Durchschnittskurs."
                  />
                </span>
                <div className="flex items-center gap-3 text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" /> Kauf
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-400" /> Verkauf
                  </span>
                  {isOpen && holding.avgBuyPrice > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <span className="w-3 h-0.5 bg-amber-400" /> FIFO Ø
                    </span>
                  )}
                  <ChartZoomToolbar zoom={secZoom} compact />
                </div>
              </div>
              <ZoomableChartBox zoom={secZoom} className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={secZoom.slicedData} margin={{ top: 8, right: 8, left: -6, bottom: 0 }}>
                    <defs>
                      <linearGradient id="secPriceGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.3} />
                        <stop offset="100%" stopColor="#38bdf8" stopOpacity={0.0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                    <XAxis
                      dataKey="date"
                      tickFormatter={formatShortDate}
                      tick={{ fill: '#64748b', fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      minTickGap={36}
                    />
                    <YAxis
                      scale={secZoom.yScale}
                      domain={secZoom.yDomain}
                      allowDataOverflow
                      tick={{ fill: '#64748b', fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      width={52}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '0.75rem',
                        fontSize: '12px',
                      }}
                      labelFormatter={(l) => formatShortDate(String(l))}
                      formatter={(val, name) => {
                        const label =
                          name === 'buyPrice'
                            ? 'Kaufkurs (Ausführung)'
                            : name === 'sellPrice'
                            ? 'Verkaufskurs (Ausführung)'
                            : 'Kurs (Schluss)';
                        return [formatCurrency(Number(val ?? 0), ccy, false), label];
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="close"
                      stroke="#38bdf8"
                      strokeWidth={2}
                      fill="url(#secPriceGrad)"
                      dot={false}
                      isAnimationActive={false}
                    />
                    {isOpen && holding.avgBuyPrice > 0 && (
                      <ReferenceLine
                        y={holding.avgBuyPrice}
                        stroke="#f59e0b"
                        strokeDasharray="4 4"
                        strokeWidth={1.4}
                      />
                    )}
                    <Scatter
                      dataKey="buyPrice"
                      fill="#10b981"
                      stroke="#022c22"
                      strokeWidth={1.5}
                      isAnimationActive={false}
                    />
                    <Scatter
                      dataKey="sellPrice"
                      fill="#f43f5e"
                      stroke="#4c0519"
                      strokeWidth={1.5}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </ZoomableChartBox>
              <ChartRangeSlider zoom={secZoom} data={chartData} />
            </section>
          ) : (
            <div className="rounded-2xl bg-slate-950/60 border border-slate-800 p-4 text-xs text-slate-500 text-center">
              Keine historischen Kursdaten für dieses Wertpapier vorhanden.
            </div>
          )}

          {/* Transaction history */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Buchungshistorie ({secTxs.length})
            </h3>
            <div className="rounded-2xl bg-slate-950/60 border border-slate-800 divide-y divide-slate-800/70 max-h-56 overflow-y-auto">
              {secTxs.map((tx) => {
                const isBuy = tx.type === 'PURCHASE' || tx.type === 'INBOUND_DELIVERY';
                const isSell = tx.type === 'SALE' || tx.type === 'OUTBOUND_DELIVERY';
                const isDiv = tx.type === 'DIVIDEND';
                return (
                  <div key={tx.uuid} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`px-2 py-0.5 rounded font-semibold shrink-0 text-[10px] ${
                          isBuy
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : isSell
                            ? 'bg-rose-500/15 text-rose-400'
                            : isDiv
                            ? 'bg-sky-500/15 text-sky-400'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {TX_LABELS[tx.type]}
                      </span>
                      <span className="text-slate-400 tabular-nums">{formatShortDate(tx.date)}</span>
                      {tx.shares > 0 && (
                        <span className="text-slate-500 tabular-nums truncate">
                          {formatShares(tx.shares)} Stk.
                        </span>
                      )}
                    </div>
                    <span className="font-bold text-slate-100 tabular-nums shrink-0">
                      {formatCurrency(tx.amount, tx.currencyCode, privacyMode)}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
