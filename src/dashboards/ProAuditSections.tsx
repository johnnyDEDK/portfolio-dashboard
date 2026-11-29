import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  Coins,
  Copy,
  Landmark,
  Receipt,
  Scissors,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { ProAuditReport } from '../domain/proAudit';
import type { PortfolioSnapshot } from '../domain/types';
import { formatCurrency, formatPercent, formatShares, formatShortDate } from '../components/Formatters';
import { InfoTip } from '../components/InfoTip';
import { KpiCard } from '../components/KpiCard';

// ============================================================================
// SUB-TAB: SLEEVES & AUDIT (ETFs vs Stocks vs Crypto, TER, Redundancy, Cash APY)
// ============================================================================

export function SleevesAndAuditSection({
  audit,
  ccy,
  privacyMode,
}: {
  audit: ProAuditReport;
  ccy: string;
  privacyMode: boolean;
}) {
  const { sleeves, costAndHygiene } = audit;
  const [targetCashApy, setTargetCashApy] = useState<number>(2.5);
  const [pickSort, setPickSort] = useState<'euro' | 'alpha' | 'capital'>('euro');
  const [showAllPicks, setShowAllPicks] = useState<boolean>(false);

  const sortedPicks = [...sleeves.evaluatedStockPicks].sort((a, b) => {
    if (pickSort === 'euro') return b.activeEuroDiff - a.activeEuroDiff;
    if (pickSort === 'capital') return b.investedCapital - a.investedCapital;
    return b.alphaPaPct - a.alphaPaPct;
  });
  const visiblePicks = showAllPicks ? sortedPicks : sortedPicks.slice(0, 12);

  const sleeveBarData = sleeves.sleeves.map((s) => ({
    name: s.label,
    xirr: s.xirrPct != null ? Number(s.xirrPct.toFixed(2)) : 0,
    ttwrorPa: s.ttwrorPaPct != null ? Number(s.ttwrorPaPct.toFixed(2)) : Number(s.ttwrorPct.toFixed(2)),
  }));

  const missedInterestYr = costAndHygiene.accountYields.reduce((sum, a) => {
    if (!a.isIdle) return sum;
    const gap = Math.max(0, targetCashApy - a.effectiveApyPct);
    return sum + a.currentBalance * (gap / 100);
  }, 0);

  return (
    <div className="space-y-4">
      {/* 1. Sleeve Comparison: ETFs vs Stocks vs Crypto */}
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm sm:text-base font-bold text-white">
              Strategie-Vergleich: ETFs vs. Einzelaktien vs. Krypto
            </h3>
            <InfoTip
              title="Sleeve-Performance (Isoliert)"
              body="Teilt dein Wertpapierdepot in 3 isolierte Töpfe (ETFs, Einzelaktien, Krypto) und berechnet für jeden Topf separat TTWROR, XIRR, Volatilität, Max. Drawdown und Gesamtgewinn. So siehst du ehrlich, welche Strategie dein Vermögen antreibt — und welche eher Risiko hinzufügt."
            />
          </div>
          <p className="text-xs text-slate-400">
            Isolierte Rendite &amp; Risiko pro Anlage-Sleeve über deine gesamte Depot-Historie.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {sleeves.sleeves.map((s) => (
            <div
              key={s.key}
              className="rounded-2xl bg-slate-950/70 border border-slate-800 p-4 space-y-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                  <span className="text-sm font-bold text-white">{s.label}</span>
                </div>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {s.shareOfSecuritiesPct.toFixed(1)} % Anteil
                </span>
              </div>

              <div className="text-base font-extrabold text-slate-100 tabular-nums">
                {formatCurrency(s.currentValue, ccy, privacyMode)}
                <span className="text-[11px] font-normal text-slate-500 ml-1.5">
                  ({s.openCount} offen · {s.closedCount} Archiv)
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-800/70 tabular-nums">
                <div>
                  <div className="inline-flex items-center gap-1 text-slate-400">
                    <span>XIRR (p.a.)</span>
                    <InfoTip
                      title="Sleeve XIRR (p.a.)"
                      body="Geldgewichtete Jahresrendite (Interner Zinsfuß) aller Käufe, Verkäufe und Dividenden innerhalb dieses Anlage-Topfes (inkl. geschlossener Positionen)."
                    />
                  </div>
                  <div className={`font-bold ${(s.xirrPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {formatPercent(s.xirrPct)}
                  </div>
                </div>
                <div>
                  <div className="inline-flex items-center gap-1 text-slate-400">
                    <span>TTWROR p.a.</span>
                    <InfoTip
                      title="Sleeve TTWROR (p.a.)"
                      body="Annualisierte zeitgewichtete Rendite dieses Anlage-Topfes — bereinigt um Ein- und Auszahlungszeitpunkte."
                    />
                  </div>
                  <div className={`font-bold ${(s.ttwrorPaPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {formatPercent(s.ttwrorPaPct)}
                  </div>
                </div>
                <div>
                  <div className="inline-flex items-center gap-1 text-slate-400">
                    <span>Gesamtgewinn</span>
                    <InfoTip
                      title="Sleeve Gesamtgewinn"
                      body="Absoluter Euro-Erfolgsbeitrag (unrealisierte + realisierte Kursgewinne + Dividenden − Gebühren/Steuern) über die gesamte Historie dieses Topfes."
                    />
                  </div>
                  <div className={`font-semibold ${s.totalProfit >= 0 ? 'text-emerald-300' : 'text-rose-400'}`}>
                    {formatCurrency(s.totalProfit, ccy, privacyMode, { signed: true, compact: true })}
                  </div>
                </div>
                <div>
                  <div className="inline-flex items-center gap-1 text-slate-400">
                    <span>Max. DD / Vola</span>
                    <InfoTip
                      title="Maximaler Drawdown & Volatilität"
                      body="Tiefster historischer Rückgang (Max. Drawdown) sowie annualisierte Schwankungsbreite (Volatilität p.a., bei Krypto auf 365 Handelstage skaliert) dieses Anlage-Topfes."
                    />
                  </div>
                  <div className="text-slate-300 font-semibold">
                    {formatPercent(s.maxDrawdownPct, true, 0)} / {formatPercent(s.volatilityPct, false, 0)}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="h-48 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={sleeveBarData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 12 }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fill: '#64748b', fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={(v: number) => `${v}%`} />
              <ReferenceLine y={0} stroke="#334155" />
              <Tooltip
                contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '0.75rem', fontSize: '12px' }}
                formatter={(v, name) => [formatPercent(Number(v ?? 0)), name === 'xirr' ? 'XIRR (p.a.)' : 'TTWROR (p.a.)']}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="xirr" name="XIRR (p.a.)" fill="#818cf8" radius={[4, 4, 0, 0]} />
              <Bar dataKey="ttwrorPa" name="TTWROR (p.a.)" fill="#10b981" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* 2. Stock-Picking Scorecard vs World ETF */}
      {sleeves.evaluatedStockPicks.length > 0 && (
        <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
                  <Award className="w-4 h-4 text-amber-400" />
                  Stock-Picking Scorecard (vs. {sleeves.benchmarkName})
                </h3>
                <InfoTip
                  title="Ungewichtet vs. Kapitalgewichtetes Alpha"
                  body="Vergleicht jede Einzelaktie (gehalten ≥ 90 Tage, offen & geschlossen) über ihre exakt gleichen Ein- und Auszahlungen mit deinem Welt-ETF. Das gewichtete Alpha gewichtet jede Aktie nach ihrem investierten Kapital — so verzerrt eine kleine 300-€-Zockerposition nicht das Ergebnis deiner großen Kernpositionen. Der „Aktive €-Mehrwert“ zeigt die konkrete Euro-Differenz gegenüber dem Welt-ETF."
                  formula="Gewichtetes Alpha = ∑ (Investiert_i × Alpha_i) / ∑ Investiert_i"
                  tip="Entscheidend für dein Vermögen sind das gewichtete Alpha und der aktive €-Mehrwert — nicht nur die ungewichtete Trefferquote."
                />
              </div>
              <p className="text-xs text-slate-400">
                Ausgewertet: {sleeves.evaluatedStockPicks.length} Einzelaktien (gehalten ≥ 90 Tage)
              </p>
            </div>

            <div className="inline-flex rounded-xl bg-slate-950 border border-slate-800 p-0.5 text-[11px]">
              {(
                [
                  ['euro', '€-Mehrwert'],
                  ['alpha', 'Alpha %'],
                  ['capital', 'Kapital'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setPickSort(k)}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-colors ${
                    pickSort === k ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* 4-Metric Scorecard Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-400">
                <span>Trefferquote</span>
                <InfoTip
                  title="Stock-Picking Trefferquote"
                  body="Anteil deiner Einzelaktien (gehalten ≥ 90 Tage), deren XIRR höher war als ein zeitgleicher Kauf des Referenz-Welt-ETFs."
                />
              </div>
              <div className="text-sm font-bold text-white tabular-nums mt-0.5">
                {sleeves.stockPickingHitRatePct != null ? `${sleeves.stockPickingHitRatePct.toFixed(0)} %` : '–'}
              </div>
              <div className="text-[10px] text-slate-500">schlugen den Welt-ETF</div>
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-400">
                <span>Ø Alpha (ungewichtet)</span>
                <InfoTip
                  title="Ungewichtetes Ø Alpha (p.a.)"
                  body="Einfacher Durchschnitt der XIRR-Überrendite (Aktie minus Welt-ETF) über alle Einzelaktien — eine kleine Position zählt hier genauso viel wie eine Kernposition."
                />
              </div>
              <div
                className={`text-sm font-bold tabular-nums mt-0.5 ${
                  (sleeves.stockPickingAvgAlphaPaPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatPercent(sleeves.stockPickingAvgAlphaPaPct)} p.a.
              </div>
              <div className="text-[10px] text-slate-500">jede Aktie gleich gewichtet</div>
            </div>
            <div className="rounded-xl bg-indigo-950/40 border border-indigo-500/40 p-3">
              <div className="inline-flex items-center gap-1 text-indigo-300">
                <span>Gewichtetes Alpha</span>
                <InfoTip
                  title="Kapitalgewichtetes Alpha (p.a.)"
                  body="Gewichtet das jährliche Alpha jeder Einzelaktie nach dem darin investierten Kapital — die entscheidende Kennzahl für deinen tatsächlichen Vermögenserfolg."
                  formula="∑ (Investiert_i × Alpha_i) ÷ ∑ Investiert_i"
                />
              </div>
              <div
                className={`text-sm font-bold tabular-nums mt-0.5 ${
                  (sleeves.stockPickingWeightedAlphaPaPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatPercent(sleeves.stockPickingWeightedAlphaPaPct)} p.a.
              </div>
              <div className="text-[10px] text-slate-400">nach investiertem Kapital</div>
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-400">
                <span>Aktiver €-Mehrwert</span>
                <InfoTip
                  title="Aktiver Euro-Mehrwert"
                  body="Exakte Euro-Differenz zwischen dem Gesamtergebnis (Endwert + Verkäufe + Dividenden) deiner Einzelaktien und einem zeitgleichen, betragsgleichen Investment in den Welt-ETF."
                />
              </div>
              <div
                className={`text-sm font-bold tabular-nums mt-0.5 ${
                  sleeves.stockPickingTotalActiveEuroDiff >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatCurrency(sleeves.stockPickingTotalActiveEuroDiff, ccy, privacyMode, {
                  signed: true,
                  compact: true,
                })}
              </div>
              <div className="text-[10px] text-slate-500">vs. gleicher Einsatz in ETF</div>
            </div>
          </div>

          <div className="divide-y divide-slate-800/70 text-xs">
            {visiblePicks.map((p) => (
              <div key={p.securityUuid} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-100 truncate">
                    {p.name}
                    {!p.isOpen && (
                      <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                        Archiv
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    Einsatz {formatCurrency(p.investedCapital, ccy, privacyMode, { compact: true })} · Aktie{' '}
                    {formatPercent(p.xirrPct)} vs. ETF {formatPercent(p.benchmarkXirrPct)} ({(p.holdingDays / 365).toFixed(1)} J)
                  </div>
                </div>
                <div className="text-right shrink-0 tabular-nums space-y-0.5">
                  <div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        p.beatBenchmark
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-rose-500/15 text-rose-400'
                      }`}
                    >
                      {formatPercent(p.alphaPaPct)} p.a.
                    </span>
                  </div>
                  <div
                    className={`text-[11px] font-semibold ${
                      p.activeEuroDiff >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {formatCurrency(p.activeEuroDiff, ccy, privacyMode, { signed: true, compact: true })}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {sortedPicks.length > 12 && (
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setShowAllPicks((v) => !v)}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-indigo-300 transition-colors"
              >
                {showAllPicks
                  ? 'Nur Top 12 anzeigen'
                  : `Alle ${sortedPicks.length} Einzelaktien anzeigen`}
              </button>
            </div>
          )}
        </section>
      )}

      {/* 3. Hidden ETF TER & Redundancy Audit */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
              <Coins className="w-4 h-4 text-amber-400" />
              Versteckte ETF-Kosten (TER-Drag)
            </h3>
            <InfoTip
              title="Laufende ETF-Kosten (TER)"
              body="ETF-Verwaltungsgebühren (TER) werden täglich unsichtbar aus dem Fondsvermögen entnommen und tauchen nie als Gebühren-Buchung in Portfolio Performance auf. Der 15-Jahres-Effekt zeigt den Zinseszins-Verlust dieser laufenden Kosten."
              tip="Ein gewichteter ETF-TER unter 0,25 % p.a. gilt als sehr kosteneffizient."
            />
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-400">
                <span>Ø ETF-TER</span>
                <InfoTip
                  title="Gewichtete ETF-Kostenquote (TER)"
                  body="Kapitalgewichteter Durchschnitt der laufenden jährlichen Verwaltungsgebühren (Total Expense Ratio) über alle deine ETFs. Darunter der Anteil bezogen auf das gesamte Wertpapierdepot."
                />
              </div>
              <div className="text-sm font-bold text-amber-300 tabular-nums mt-0.5">
                {costAndHygiene.weightedEtfTerPct.toFixed(2)} % p.a.
              </div>
              <div className="text-[10px] text-slate-500 tabular-nums">
                Gesamt: {costAndHygiene.weightedTotalPortfolioTerPct.toFixed(2)} %
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-400">
                <span>Kosten / Jahr</span>
                <InfoTip
                  title="Jährliche implizite ETF-Kosten"
                  body="Geschätzter Euro-Betrag, der pro Jahr laufend direkt aus dem Fondsvermögen deiner ETFs entnommen wird."
                  formula="∑ (ETF-Marktwert_i × TER_i)"
                />
              </div>
              <div className="text-sm font-bold text-rose-400 tabular-nums mt-0.5">
                {formatCurrency(costAndHygiene.annualHiddenCostEur, ccy, privacyMode, { decimals: 0 })}
              </div>
              <div className="text-[10px] text-slate-500">unsichtbar im Kurs</div>
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-400">
                <span>15J Zinseszins-Drag</span>
                <InfoTip
                  title="15-Jahres-Zinseszins-Effekt der TER"
                  body="Zeigt, wie viel Endvermögen dir in 15 Jahren (bei 7 % Bruttorendite p.a.) allein durch die laufenden ETF-Verwaltungsgebühren inklusive entgangenem Zinseszins fehlt."
                />
              </div>
              <div className="text-sm font-bold text-amber-400 tabular-nums mt-0.5">
                {formatCurrency(costAndHygiene.compoundedDrag15YrEur, ccy, privacyMode, { compact: true, decimals: 0 })}
              </div>
              <div className="text-[10px] text-slate-500">bei 7 % p.a.</div>
            </div>
          </div>

          <div className="divide-y divide-slate-800/70 max-h-56 overflow-y-auto text-xs">
            {costAndHygiene.etfTerItems.slice(0, 10).map((item) => (
              <div key={item.securityUuid} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-slate-200 font-medium truncate">{item.name}</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    TER {item.terPct.toFixed(2)} % · Wert {formatCurrency(item.marketValue, ccy, privacyMode, { compact: true })}
                  </div>
                </div>
                <span className="font-bold text-amber-300 tabular-nums shrink-0">
                  {formatCurrency(item.annualCostEur, ccy, privacyMode, { decimals: 0 })}/J
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* ETF Redundancy Detector */}
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
              <Copy className="w-4 h-4 text-sky-400" />
              ETF-Redundanz Check (Doppelte Indizes)
            </h3>
            <InfoTip
              title="Doppelte ETFs auf denselben Index"
              body="Erkennt ETFs in deinem Depot, die denselben oder nahezu identischen Index abbilden (z. B. mehrere MSCI World-, All-World- oder Emerging-Markets-ETFs). Verkaufen lohnt wegen Steuern oft nicht — aber neue Sparpläne lassen sich auf den günstigsten ETF bündeln."
            />
          </div>

          {costAndHygiene.redundantIndexGroups.length === 0 ? (
            <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 p-5 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              Keine doppelten Index-ETFs erkannt — sehr saubere Struktur!
            </div>
          ) : (
            <div className="space-y-2.5 max-h-72 overflow-y-auto">
              {costAndHygiene.redundantIndexGroups.map((g) => (
                <div key={g.indexGroup} className="rounded-2xl bg-slate-950/70 border border-slate-800 p-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sky-300">
                      {g.etfs.length}× {g.indexGroup}
                    </span>
                    <span className="text-slate-300 font-semibold tabular-nums">
                      {formatCurrency(g.totalValue, ccy, privacyMode, { compact: true })} · TER{' '}
                      {g.minTerPct.toFixed(2)}–{g.maxTerPct.toFixed(2)} %
                    </span>
                  </div>
                  <div className="space-y-1 pl-2 border-l-2 border-slate-800">
                    {g.etfs.map((e, i) => (
                      <div key={i} className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                        <span className="truncate">{e.name}</span>
                        <span className="tabular-nums shrink-0">
                          {e.terPct.toFixed(2)} % · {formatCurrency(e.value, ccy, privacyMode, { compact: true })}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 4. Idle Cash & Per-Account APY Audit */}
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
                <Landmark className="w-4 h-4 text-emerald-400" />
                Cash-Zins-Audit (Effektive Verzinsung je Konto, 12M)
              </h3>
              <InfoTip
                title="Idle-Cash & Einlagensicherung"
                body="Berechnet für jedes aktive Konto die realisierte Jahresverzinsung (Zinsen der letzten 12 Monate ÷ durchschnittlicher Kontostand). Konten über 1.000 € mit unter 1 % Zins werden als „Unverzinst / Idle“ markiert. Zusätzlich wird das EU-Einlagensicherungslimit von 100.000 € je Konto geprüft."
              />
            </div>
            <p className="text-xs text-slate-400">
              Ø Cash-Verzinsung: <strong className="text-white">{costAndHygiene.weightedCashApyPct.toFixed(2)} %</strong> ·
              Unverzinstes Cash (&lt;1 %):{' '}
              <strong className="text-amber-300">
                {formatCurrency(costAndHygiene.totalIdleCashEur, ccy, privacyMode)}
              </strong>{' '}
              → entgangener Zins bei {targetCashApy.toFixed(1)} %:{' '}
              <strong className="text-emerald-400">
                ~{formatCurrency(missedInterestYr, ccy, privacyMode, { decimals: 0 })}/Jahr
              </strong>
            </p>
          </div>
          <div className="inline-flex rounded-xl bg-slate-950 border border-slate-800 p-0.5 text-xs">
            {[2.0, 2.5, 3.0].map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setTargetCashApy(r)}
                className={`px-2.5 py-1 rounded-lg font-semibold ${
                  targetCashApy === r ? 'bg-indigo-500 text-white' : 'text-slate-400'
                }`}
              >
                {r.toFixed(1)} %
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-slate-800/70 text-xs">
          {costAndHygiene.accountYields.map((a) => (
            <div key={a.accountUuid} className="py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-slate-100 truncate">{a.name}</span>
                  {a.isIdle && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px] font-semibold shrink-0">
                      Idle (&lt;1 %)
                    </span>
                  )}
                  {a.exceedsDepositInsurance && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] font-semibold shrink-0">
                      &gt;100k Einlagensich.
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  Zinsen 12M: {formatCurrency(a.interestLast12M, ccy, privacyMode)} · Ø Saldo:{' '}
                  {formatCurrency(a.avgBalance12M, ccy, privacyMode, { compact: true })}
                </div>
              </div>
              <div className="text-right shrink-0 tabular-nums">
                <div className="font-bold text-slate-100">
                  {formatCurrency(a.currentBalance, ccy, privacyMode)}
                </div>
                <div
                  className={`text-[11px] font-semibold ${
                    a.effectiveApyPct >= 2 ? 'text-emerald-400' : a.isIdle ? 'text-amber-400' : 'text-slate-400'
                  }`}
                >
                  {a.effectiveApyPct.toFixed(2)} % p.a.
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

// ============================================================================
// SUB-TAB: GERMAN TAX COCKPIT
// ============================================================================

export function TaxCockpitSection({
  audit,
  ccy,
  privacyMode,
}: {
  audit: ProAuditReport;
  ccy: string;
  privacyMode: boolean;
}) {
  const { tax } = audit;
  const [allowance, setAllowance] = useState<number>(1000);
  const [expandedCrypto, setExpandedCrypto] = useState<string | null>(null);

  const usedAllowance = Math.min(allowance, tax.ytdTaxableIncomeEstimate);
  const remainingAllowance = Math.max(0, allowance - tax.ytdTaxableIncomeEstimate);
  const allowancePct = allowance > 0 ? (usedAllowance / allowance) * 100 : 100;

  return (
    <div className="space-y-4">
      {/* 1. YTD Sparer-Pauschbetrag Tracker */}
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-1.5">
                <Receipt className="w-4 h-4 text-indigo-400" />
                Sparer-Pauschbetrag {tax.taxYear} (YTD)
              </h3>
              <InfoTip
                title="Jährlicher Sparer-Pauschbetrag (DE)"
                body="Schätzt deine steuerpflichtigen Kapitalerträge im laufenden Kalenderjahr (Dividenden inkl. 30 % ETF-Teilfreistellung, Kontozinsen sowie realisierte Kursgewinne). Nicht genutzter Freibetrag verfällt am 31.12. unwiderruflich."
                tip="Wenn noch Freibetrag offen ist, kann ein gezielter Teilverkauf + Neukauf eines ETFs im Plus (Steuerstundung / Step-Up) jährlich bis zu 264 € (Single) bzw. 528 € (Verheiratet) Steuern sparen."
              />
            </div>
            <p className="text-xs text-slate-400">
              Geschätzte steuerpflichtige Kapitalerträge {tax.taxYear}:{' '}
              <strong className="text-white">
                {formatCurrency(tax.ytdTaxableIncomeEstimate, ccy, privacyMode)}
              </strong>{' '}
              · Bereits abgeführte Steuern YTD:{' '}
              <strong className="text-amber-300">
                {formatCurrency(tax.ytdTaxesPaid, ccy, privacyMode)}
              </strong>
            </p>
          </div>

          <div className="inline-flex rounded-xl bg-slate-950 border border-slate-800 p-0.5 text-xs">
            {[1000, 2000].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setAllowance(v)}
                className={`px-3 py-1 rounded-lg font-semibold ${
                  allowance === v ? 'bg-indigo-500 text-white' : 'text-slate-400'
                }`}
              >
                {v} €
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between text-xs tabular-nums">
            <span className="text-slate-300 font-semibold">
              Ausgeschöpft: {formatCurrency(usedAllowance, ccy, privacyMode)} ({allowancePct.toFixed(0)} %)
            </span>
            <span className={remainingAllowance > 0 ? 'text-amber-300 font-bold' : 'text-emerald-400 font-bold'}>
              {remainingAllowance > 0
                ? `Noch ${formatCurrency(remainingAllowance, ccy, privacyMode)} offen bis 31.12.`
                : 'Vollständig ausgeschöpft ✓'}
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full ${remainingAllowance === 0 ? 'bg-emerald-500' : 'bg-indigo-500'}`}
              style={{ width: `${Math.min(100, allowancePct)}%` }}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
            <div className="inline-flex items-center gap-1 text-slate-400">
              <span>Dividenden (stpfl.)</span>
              <InfoTip
                title="Steuerpflichtige Dividenden YTD"
                body="Brutto-Dividenden des laufenden Kalenderjahres nach Berücksichtigung der 30 % Teilfreistellung bei Aktien-ETFs."
              />
            </div>
            <div className="font-bold text-slate-100 tabular-nums mt-0.5">
              {formatCurrency(tax.ytdDividendsTaxable, ccy, privacyMode)}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
            <div className="inline-flex items-center gap-1 text-slate-400">
              <span>Zinsen (Brutto)</span>
              <InfoTip
                title="Kontozinsen YTD (Brutto)"
                body="Im laufenden Jahr erhaltene Zinserträge auf Verrechnungs- und Tagesgeldkonten vor Abgeltungssteuer."
              />
            </div>
            <div className="font-bold text-slate-100 tabular-nums mt-0.5">
              {formatCurrency(tax.ytdInterestGross, ccy, privacyMode)}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
            <div className="inline-flex items-center gap-1 text-slate-400">
              <span>Aktien-Topf YTD</span>
              <InfoTip
                title="Realisierte Aktiengewinne / -verluste YTD"
                body="Saldo aller im laufenden Jahr nach FIFO realisierten Gewinne und Verluste aus Einzelaktien. Verluste hier dürfen steuerlich nur mit Aktiengewinnen verrechnet werden."
              />
            </div>
            <div
              className={`font-bold tabular-nums mt-0.5 ${
                tax.ytdRealizedStockNet >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {formatCurrency(tax.ytdRealizedStockNet, ccy, privacyMode, { signed: true })}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
            <div className="inline-flex items-center gap-1 text-slate-400">
              <span>ETF/Sonst. Topf YTD</span>
              <InfoTip
                title="ETF- & Sonstiger Verrechnungstopf YTD"
                body="Saldo aller realisierten ETF-Gewinne/-Verluste (nach Teilfreistellung) sowie sonstiger Kapitalerträge im laufenden Jahr — voll verrechenbar mit Dividenden und Zinsen."
              />
            </div>
            <div
              className={`font-bold tabular-nums mt-0.5 ${
                tax.ytdRealizedOtherNet >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {formatCurrency(tax.ytdRealizedOtherNet, ccy, privacyMode, { signed: true })}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Crypto § 23 EStG 1-Year FIFO Holding Period Tracker */}
      {tax.cryptoHoldings.length > 0 && (
        <section className="rounded-3xl bg-slate-900/90 border border-orange-500/30 p-4 sm:p-5 space-y-3.5">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-orange-400" />
                Krypto 1-Jahres-Frist (§ 23 EStG · FIFO-Tranchen)
              </h3>
              <InfoTip
                title="Private Veräußerungsgeschäfte (§ 23 EStG)"
                body="In Deutschland sind Kryptowährungen nach einer Haltedauer von mehr als 365 Tagen (FIFO-Prinzip: älteste Coins zuerst) zu 100 % steuerfrei. Ein Verkauf auch nur 1 Tag zu früh löst hingegen den persönlichen Einkommensteuersatz (bis 45 %) aus!"
                tip="Prüfe vor jedem Krypto-Verkauf genau, wie viele Stücke bereits grün (steuerfrei) sind."
              />
            </div>
            <p className="text-xs text-slate-400">
              Steuerfrei (&gt; 365 Tage):{' '}
              <strong className="text-emerald-400">
                {formatCurrency(tax.cryptoTotalTaxFreeValue, ccy, privacyMode)}
              </strong>{' '}
              (Gewinn {formatCurrency(tax.cryptoTotalTaxFreeGain, ccy, privacyMode, { signed: true })}) · Noch in Frist:{' '}
              <strong className="text-amber-300">
                {formatCurrency(tax.cryptoTotalTaxableValue, ccy, privacyMode)}
              </strong>
            </p>
          </div>

          <div className="space-y-2.5">
            {tax.cryptoHoldings.map((c) => {
              const isOpen = expandedCrypto === c.securityUuid;
              const freePct = c.totalValue > 0 ? (c.taxFreeValue / c.totalValue) * 100 : 100;
              return (
                <div key={c.securityUuid} className="rounded-2xl bg-slate-950/70 border border-slate-800 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setExpandedCrypto(isOpen ? null : c.securityUuid)}
                    className="w-full p-3.5 text-left space-y-2 hover:bg-slate-800/30 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-white">{c.name}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            c.taxableValue < 1
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {freePct.toFixed(0)} % steuerfrei
                        </span>
                      </div>
                      <span className="font-bold text-slate-100 tabular-nums">
                        {formatCurrency(c.totalValue, ccy, privacyMode)}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-amber-500/30 overflow-hidden">
                      <div className="h-full bg-emerald-500" style={{ width: `${freePct}%` }} />
                    </div>
                    <div className="flex justify-between text-[11px] text-slate-400 tabular-nums">
                      <span>
                        Steuerfrei: {formatCurrency(c.taxFreeValue, ccy, privacyMode)} · In Frist:{' '}
                        {formatCurrency(c.taxableValue, ccy, privacyMode)}
                      </span>
                      <span>
                        {c.nextUnlockDate ? `Nächste Tranche frei: ${formatShortDate(c.nextUnlockDate)}` : 'Alle Tranchen frei ✓'}
                      </span>
                    </div>
                  </button>

                  {isOpen && (
                    <div className="border-t border-slate-800 divide-y divide-slate-800/60 px-3.5 py-2 text-[11px] max-h-48 overflow-y-auto">
                      {c.lots.map((lot, idx) => (
                        <div key={idx} className="py-1.5 flex items-center justify-between gap-2 tabular-nums">
                          <div>
                            <span className="text-slate-200 font-medium">
                              Kauf {formatShortDate(lot.purchaseDate)}
                            </span>
                            <span className="text-slate-500 ml-2">{formatShares(lot.shares)} Stk.</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-slate-300">
                              {formatCurrency(lot.currentValue, ccy, privacyMode)}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded font-semibold ${
                                lot.isTaxFree
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : 'bg-amber-500/15 text-amber-300'
                              }`}
                            >
                              {lot.isTaxFree
                                ? 'Steuerfrei'
                                : `noch ${lot.daysUntilTaxFree} T (${formatShortDate(lot.unlockDate)})`}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. Tax-Loss Harvesting Scanner & January Vorabpauschale */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Tax-Loss Harvesting */}
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
              <Scissors className="w-4 h-4 text-rose-400" />
              Tax-Loss Harvesting (Verlusttöpfe)
            </h3>
            <InfoTip
              title="Verlustverrechnung & getrennte Töpfe (DE)"
              body="Listet offene Positionen im Minus (> 50 € Buchverlust). Wichtig im deutschen Steuerrecht: Verluste aus dem Aktien-Topf dürfen NUR mit Aktiengewinnen verrechnet werden — nicht mit ETFs, Dividenden oder Zinsen! ETF-Verluste (Sonstiger Topf) sind dagegen voll verrechenbar."
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-400">
                <span>Hebbarer Aktien-Verlust</span>
                <InfoTip
                  title="Hebbarer Aktien-Verlusttopf"
                  body="Summe der unrealisierten Buchverluste (> 50 €) in offenen Einzelaktien. Durch Realisierung können diese mit realisierten Aktiengewinnen steuermindernd verrechnet werden."
                />
              </div>
              <div className="font-bold text-rose-400 tabular-nums mt-0.5">
                −{formatCurrency(tax.totalHarvestableStockLoss, ccy, privacyMode)}
              </div>
            </div>
            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
              <div className="inline-flex items-center gap-1 text-slate-400">
                <span>Hebbarer ETF-Verlust</span>
                <InfoTip
                  title="Hebbarer ETF- / Sonstiger Verlusttopf"
                  body="Summe der unrealisierten Buchverluste (> 50 €) in offenen ETFs/Fonds — steuerlich flexibel verrechenbar mit ETF-Gewinnen, Dividenden und Zinsen."
                />
              </div>
              <div className="font-bold text-amber-400 tabular-nums mt-0.5">
                −{formatCurrency(tax.totalHarvestableOtherLoss, ccy, privacyMode)}
              </div>
            </div>
          </div>

          {tax.lossCandidates.length === 0 ? (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-4 text-xs text-emerald-300">
              Alle offenen Positionen liegen im Plus oder unter 50 € Buchverlust!
            </div>
          ) : (
            <div className="divide-y divide-slate-800/70 max-h-56 overflow-y-auto text-xs">
              {tax.lossCandidates.map((c) => (
                <div key={c.securityUuid} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-slate-200 font-medium truncate">{c.name}</div>
                    <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-slate-300 font-semibold">
                      {c.pot}
                    </span>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <div className="font-bold text-rose-400">
                      {formatCurrency(c.unrealizedLoss, ccy, privacyMode, { signed: true })}
                    </div>
                    <div className="text-[11px] text-slate-500">{formatPercent(c.unrealizedLossPct)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* January Vorabpauschale Estimator */}
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-sky-400" />
              Vorabpauschale (Januar-Liquiditätscheck)
            </h3>
            <InfoTip
              title="ETF-Vorabpauschale (§ 18 InvStG · BMF Basiszins)"
              body={`Jeden Januar ziehen deutsche Broker die Steuer auf die Vorabpauschale für das Vorjahr ein. Diese Schätzung nutzt den offiziellen BMF-Basiszins (${tax.basiszinsPct.toFixed(2).replace('.', ',')} %), berücksichtigt die jeweilige Fonds-Teilfreistellung (z. B. 30 % Aktien-ETF, 15 % Mischfonds), zieht Ausschüttungen ab und deckelt korrekt auf den tatsächlichen Wertzuwachs.`}
              formula="Steuer ≈ max(0, min(max(0, Startwert × Basiszins × 0,7 − Ausschüttungen); Wertzuwachs)) × (1 − TFS) × 26,375 %"
            />
          </div>

          <div className="rounded-xl bg-sky-950/30 border border-sky-500/30 p-3.5 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs text-sky-300">Geschätzte Steuer im Januar (Gesamt)</div>
              <div className="text-[11px] text-slate-400">
                Basiszins {tax.basiszinsPct.toFixed(2)} % · vor Freibetrag
              </div>
            </div>
            <div className="text-lg font-extrabold text-white tabular-nums">
              ~{formatCurrency(tax.estimatedVorabpauschaleTaxTotal, ccy, privacyMode, { decimals: 0 })}
            </div>
          </div>

          <div className="divide-y divide-slate-800/70 max-h-56 overflow-y-auto text-xs">
            {tax.vorabpauschaleByDepot.map((d) => (
              <div key={d.depotName} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-slate-200 font-medium truncate">{d.depotName}</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    ETF-Bestand: {formatCurrency(d.etfValue, ccy, privacyMode, { compact: true })}
                  </div>
                </div>
                <span className="font-bold text-sky-300 tabular-nums shrink-0">
                  ~{formatCurrency(d.estimatedTaxEur, ccy, privacyMode, { decimals: 0 })}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

// ============================================================================
// EMBEDDED BLOCK 1: VaR / CVaR & RISK CONTRIBUTION (for Risiko Sub-Tab)
// ============================================================================

export function RiskParityAndVarBlock({
  audit,
  ccy,
  privacyMode,
}: {
  audit: ProAuditReport;
  ccy: string;
  privacyMode: boolean;
}) {
  const rv = audit.riskAndVar;
  const [showAllRisks, setShowAllRisks] = useState(false);
  const [riskSort, setRiskSort] = useState<'risk' | 'ratio' | 'weight'>('risk');

  const sortedRisks = [...rv.positionRisks].sort((a, b) => {
    if (riskSort === 'ratio') return b.riskToWeightRatio - a.riskToWeightRatio;
    if (riskSort === 'weight') return b.capitalWeightPct - a.capitalWeightPct;
    return b.riskSharePct - a.riskSharePct;
  });
  const visibleRisks = showAllRisks ? sortedRisks : sortedRisks.slice(0, 10);

  return (
    <div className="space-y-4">
      {/* VaR & Expected Shortfall Strip */}
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            Tail-Risiko: Value-at-Risk (VaR) &amp; Expected Shortfall (CVaR)
          </h3>
          <InfoTip
            title="Historischer VaR & Expected Shortfall (CVaR)"
            body="Value-at-Risk (95 %) zeigt den Verlust, der historisch nur in 1 von 20 Monaten überschritten wurde. Expected Shortfall (CVaR 95 %) geht noch weiter und zeigt den durchschnittlichen Verlust, WENN ein solcher 5-%-Ausreißermonat eintritt — bezogen auf dein heutiges Vermögen."
          />
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiCard
            label="Monats-VaR (95 %)"
            value={rv.monthlyVar95Eur != null ? formatCurrency(rv.monthlyVar95Eur, ccy, privacyMode, { compact: true }) : '–'}
            subValue={rv.monthlyVar95Pct != null ? `${formatPercent(rv.monthlyVar95Pct, true, 1)} (1-in-20 Monat)` : undefined}
            tone="negative"
            info={{
              title: 'Historischer Monats-VaR (95 %)',
              body: '5-%-Quantil deiner historischen Monatsrenditen übertragen auf dein aktuelles Gesamtvermögen. In 95 % der Monate blieb der Verlust geringer; im Schnitt in 1 von 20 Monaten fiel er stärker aus.',
            }}
          />
          <KpiCard
            label="Expected Shortfall (CVaR)"
            value={rv.monthlyCvar95Eur != null ? formatCurrency(rv.monthlyCvar95Eur, ccy, privacyMode, { compact: true }) : '–'}
            subValue={rv.monthlyCvar95Pct != null ? `Ø schlechteste 5 %: ${formatPercent(rv.monthlyCvar95Pct, true, 1)}` : undefined}
            tone="negative"
            info={{
              title: 'Expected Shortfall / Conditional VaR (95 %)',
              body: 'Durchschnittlicher Verlust in den schlimmsten 5 % aller historischen Monate. Aussagekräftiger als der reine VaR, weil er das wahre Ausmaß von Extrem-Monaten (Fat Tails) misst.',
            }}
          />
          <KpiCard
            label="Tages-VaR (95 %)"
            value={rv.dailyVar95Eur != null ? formatCurrency(rv.dailyVar95Eur, ccy, privacyMode, { compact: true }) : '–'}
            subValue={rv.dailyVar95Pct != null ? `${formatPercent(rv.dailyVar95Pct, true, 2)} an schlechten Tagen` : undefined}
            info={{
              title: 'Historischer Tages-VaR (95 %)',
              body: 'Tagesverlust, der historisch nur an etwa 1 von 20 Handelstagen (≈ 1× im Monat) überschritten wurde — skaliert auf dein heutiges Depotvolumen.',
            }}
          />
          <KpiCard
            label="Tages-VaR (99 %)"
            value={rv.dailyVar99Eur != null ? formatCurrency(rv.dailyVar99Eur, ccy, privacyMode, { compact: true }) : '–'}
            subValue="Extrem-Tag (1 % Tail)"
            info={{
              title: 'Historischer Tages-VaR (99 %)',
              body: 'Seltener Extrem-Tag-Verlust (1-%-Quantil, ca. 2–3 Handelstage pro Jahr wie Crash- oder Schocktage) bezogen auf dein heutiges Vermögen.',
            }}
          />
        </div>
      </section>

      {/* Marginal Risk Contribution vs Capital Weight */}
      {visibleRisks.length > 0 && (
        <section className="rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-100">
                  Risiko-Beitrag vs. Kapitalgewicht (Risk Parity Check)
                </h3>
                <InfoTip
                  title="Wer treibt deine Schwankungen wirklich?"
                  body="Kapitalgewicht ist nicht gleich Risikogewicht: Eine volatile Position (z. B. Krypto oder Tech-Einzelaktie) trägt oft 2–3× mehr zur Gesamt-Volatilität bei, als ihr Depotanteil vermuten lässt. Berechnet per exakter Euler-Zerlegung über Kovarianz (1J)."
                  formula="Risikoanteil_i = w_i × Cov(r_i, r_Portfolio) / Var(r_Portfolio)"
                />
              </div>
              <p className="text-xs text-slate-400">
                Deine Top-5 Risikotreiber erklären <strong className="text-white">{rv.top5RiskSharePct.toFixed(0)} %</strong> deiner gesamten Wertpapier-Schwankung.
              </p>
            </div>

            <div className="inline-flex rounded-xl bg-slate-950 border border-slate-800 p-0.5 text-[11px]">
              {(
                [
                  ['risk', 'Risiko %'],
                  ['ratio', 'Hebel'],
                  ['weight', 'Gewicht %'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setRiskSort(k)}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-colors ${
                    riskSort === k ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5 text-xs">
            {visibleRisks.map((p) => {
              const amplifier = p.riskToWeightRatio >= 1.35;
              const stabilizer = p.riskToWeightRatio <= 0.75;
              return (
                <div key={p.securityUuid} className="space-y-1">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-medium text-slate-100 truncate">{p.name}</span>
                      {amplifier && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] font-semibold shrink-0">
                          {p.riskToWeightRatio.toFixed(1)}× Hebel
                        </span>
                      )}
                      {stabilizer && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-semibold shrink-0">
                          Stabilisator
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 tabular-nums text-[11px]">
                      <span className="text-slate-400">Gewicht {p.capitalWeightPct.toFixed(1)} %</span>
                      <span className="font-bold text-rose-300 sm:w-20 text-right">
                        Risiko {p.riskSharePct.toFixed(1)} %
                      </span>
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-indigo-500/80 rounded-full"
                        style={{ width: `${Math.min(100, p.capitalWeightPct * 3)}%` }}
                      />
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-rose-400 rounded-full"
                        style={{ width: `${Math.min(100, p.riskSharePct * 3)}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-4 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-1.5 rounded bg-indigo-500" /> Kapitalgewicht
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-1.5 rounded bg-rose-400" /> Anteil am Gesamtrisiko
              </span>
            </div>

            {sortedRisks.length > 10 && (
              <button
                type="button"
                onClick={() => setShowAllRisks((v) => !v)}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-indigo-300 transition-colors"
              >
                {showAllRisks
                  ? 'Nur Top 10 anzeigen'
                  : `Alle ${sortedRisks.length} Positionen anzeigen`}
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

// ============================================================================
// EMBEDDED BLOCK 2: NET SWR / FINANCIAL INDEPENDENCE CALCULATOR
// ============================================================================

export function NetSwrCalculatorBlock({
  audit,
  totalValue,
  projectedMedianValue,
  horizonYears,
  ccy,
  privacyMode,
}: {
  audit: ProAuditReport;
  totalValue: number;
  projectedMedianValue: number;
  horizonYears: number;
  ccy: string;
  privacyMode: boolean;
}) {
  const [swrPct, setSwrPct] = useState<number>(3.5);
  const [monthlyNeed, setMonthlyNeed] = useState<number>(3000);
  const [useProjected, setUseProjected] = useState<boolean>(false);

  const capital = useProjected ? projectedMedianValue : totalValue;
  // In future projection, gain fraction rises toward ~60% due to compounding
  const gainFrac = useProjected
    ? Math.min(0.7, Math.max(audit.riskAndVar.portfolioGainFraction, 0.55))
    : audit.riskAndVar.portfolioGainFraction;

  // Effective tax rate on withdrawal: only gain portion is taxed, and ETF share gets 30% Teilfreistellung
  const effectiveTaxRateOnGain =
    audit.riskAndVar.etfShareOfGains * 0.7 * 0.26375 +
    (1 - audit.riskAndVar.etfShareOfGains) * 0.26375;
  const effectiveTaxOnWithdrawal = gainFrac * effectiveTaxRateOnGain;

  const grossMonthly = (capital * (swrPct / 100)) / 12;
  const taxMonthly = grossMonthly * effectiveTaxOnWithdrawal;
  const netMonthly = grossMonthly - taxMonthly;
  const fiCoveragePct = monthlyNeed > 0 ? (netMonthly / monthlyNeed) * 100 : 0;
  const requiredCapitalForFi =
    swrPct > 0 ? (monthlyNeed * 12) / ((swrPct / 100) * (1 - effectiveTaxOnWithdrawal)) : 0;

  return (
    <section className="rounded-3xl bg-slate-900/90 border border-emerald-500/30 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-emerald-400" />
              Entnahme- &amp; Finanzielle-Freiheit-Rechner (Netto nach DE-Steuern)
            </h3>
            <InfoTip
              title="Safe Withdrawal Rate (SWR) nach deutscher Steuer"
              body="Berechnet deine nachhaltige monatliche Netto-Entnahme (3–4 %-Regel). Anders als viele einfache Rechner wird die Abgeltungssteuer hier korrekt NUR auf den Gewinnanteil jeder Entnahme (inkl. 30 % ETF-Teilfreistellung) angewendet — nicht auf das gesamte entnommene Kapital."
              tip="3,5 % gilt in Europa (inkl. Inflation & Steuern) als deutlich konservativer und sicherer als die klassische US-4 %-Regel."
            />
          </div>
          <p className="text-xs text-slate-400">
            Basis: {useProjected ? `Median-Prognose in ${horizonYears}J` : 'Aktuelles Vermögen'} (
            {formatCurrency(capital, ccy, privacyMode, { compact: true })}) · Effektive Steuer auf Entnahme:{' '}
            <strong className="text-slate-200">{(effectiveTaxOnWithdrawal * 100).toFixed(1)} %</strong>
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-slate-950 border border-slate-800 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setUseProjected(false)}
            className={`px-3 py-1 rounded-lg font-semibold ${
              !useProjected ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'
            }`}
          >
            Heute
          </button>
          <button
            type="button"
            onClick={() => setUseProjected(true)}
            className={`px-3 py-1 rounded-lg font-semibold ${
              useProjected ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'
            }`}
          >
            In {horizonYears}J (P50)
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-1.5">
          <div className="flex justify-between">
            <span className="text-slate-400">Entnahmerate (SWR p.a.)</span>
            <span className="font-bold text-emerald-400 tabular-nums">{swrPct.toFixed(1)} %</span>
          </div>
          <input
            type="range"
            min={2.5}
            max={5.0}
            step={0.1}
            value={swrPct}
            onChange={(e) => setSwrPct(Number(e.target.value))}
            className="w-full accent-emerald-500"
          />
          <div className="flex gap-1.5 pt-0.5">
            {[3.0, 3.5, 4.0].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setSwrPct(v)}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                  Math.abs(swrPct - v) < 0.05 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
                }`}
              >
                {v.toFixed(1)} %
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-1.5">
          <div className="flex justify-between">
            <span className="text-slate-400">Wunsch-Einkommen (Netto / Monat)</span>
            <span className="font-bold text-white tabular-nums">
              {formatCurrency(monthlyNeed, ccy, privacyMode, { decimals: 0 })}
            </span>
          </div>
          <input
            type="range"
            min={1000}
            max={8000}
            step={250}
            value={monthlyNeed}
            onChange={(e) => setMonthlyNeed(Number(e.target.value))}
            className="w-full accent-indigo-500"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="rounded-xl bg-emerald-950/35 border border-emerald-500/35 p-3">
          <div className="inline-flex items-center gap-1 text-emerald-300/80">
            <span>Netto-Rente / Monat</span>
            <InfoTip
              title="Monatliche Netto-Entnahme"
              body="Nachhaltige monatliche Auszahlung aus deinem Kapital bei gewählter Entnahmerate (SWR) nach Abzug der deutschen Abgeltungssteuer auf den anteiligen Gewinn."
              formula="(Kapital × SWR ÷ 12) × (1 − effektive Entnahmesteuer)"
            />
          </div>
          <div className="text-base font-extrabold text-white tabular-nums mt-0.5">
            {formatCurrency(netMonthly, ccy, privacyMode, { decimals: 0 })}
          </div>
          <div className="text-[11px] text-slate-400 tabular-nums">
            Brutto {formatCurrency(grossMonthly, ccy, privacyMode, { decimals: 0 })} · Steuer −
            {formatCurrency(taxMonthly, ccy, privacyMode, { decimals: 0 })}
          </div>
        </div>
        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
          <div className="inline-flex items-center gap-1 text-slate-400">
            <span>FI-Deckungsgrad</span>
            <InfoTip
              title="Financial Independence Deckungsgrad"
              body="Prozentualer Anteil deines monatlichen Wunsch-Nettoeinkommens, der bereits dauerhaft aus deinem Depot gedeckt werden könnte. Ab 100 % ist finanzielle Freiheit erreicht."
            />
          </div>
          <div
            className={`text-base font-bold tabular-nums mt-0.5 ${
              fiCoveragePct >= 100 ? 'text-emerald-400' : 'text-indigo-300'
            }`}
          >
            {fiCoveragePct.toFixed(0)} %
          </div>
          <div className="text-[11px] text-slate-500">
            {fiCoveragePct >= 100 ? 'Ziel erreicht! 🎉' : 'deines Wunsch-Nettos'}
          </div>
        </div>
        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
          <div className="inline-flex items-center gap-1 text-slate-400">
            <span>Benötigtes FI-Kapital</span>
            <InfoTip
              title="Zielkapital für Finanzielle Freiheit"
              body="Gesamtvermögen, das bei gewählter Entnahmerate (SWR) und deinem effektiven Steuersatz notwendig ist, um dein monatliches Wunsch-Netto dauerhaft zu finanzieren."
              formula="(Wunsch-Netto × 12) ÷ (SWR × (1 − effektive Steuer))"
            />
          </div>
          <div className="text-base font-bold text-slate-100 tabular-nums mt-0.5">
            {formatCurrency(requiredCapitalForFi, ccy, privacyMode, { compact: true })}
          </div>
          <div className="text-[11px] text-slate-500">für {formatCurrency(monthlyNeed, ccy, privacyMode, { decimals: 0 })}/M netto</div>
        </div>
        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
          <div className="inline-flex items-center gap-1 text-slate-400">
            <span>Lücke bis FI</span>
            <InfoTip
              title="Kapitallücke bis zur Finanziellen Freiheit"
              body="Differenz zwischen benötigtem FI-Kapital und dem aktuell gewählten Basisvermögen (Heute oder P50-Prognose)."
            />
          </div>
          <div className="text-base font-bold text-amber-300 tabular-nums mt-0.5">
            {capital >= requiredCapitalForFi
              ? '0 €'
              : formatCurrency(requiredCapitalForFi - capital, ccy, privacyMode, { compact: true })}
          </div>
          <div className="text-[11px] text-slate-500">vor Krankenversicherung</div>
        </div>
      </div>
    </section>
  );
}

// Keep unused import check clean if Snapshot type referenced externally
export type _SnapshotRef = PortfolioSnapshot;
