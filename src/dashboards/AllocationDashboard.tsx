import { useEffect, useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { Scale, RotateCcw } from 'lucide-react';
import type { PortfolioSnapshot } from '../domain/types';
import { formatCurrency, formatPercent } from '../components/Formatters';
import { InfoTip } from '../components/InfoTip';
import { loadPref, savePref } from '../storage/db';

interface AllocationDashboardProps {
  snapshot: PortfolioSnapshot;
  privacyMode: boolean;
}

type TargetWeightsStore = Record<string, Record<string, number>>; // taxonomyId -> nodeId -> targetPct (0..100)

const TARGET_PREF_KEY = 'rebalancing_targets_v1';

export function AllocationDashboard({ snapshot, privacyMode }: AllocationDashboardProps) {
  const [selectedTaxId, setSelectedTaxId] = useState<string>(
    () => snapshot.allocations[0]?.taxonomyId ?? ''
  );
  const [editRebalance, setEditRebalance] = useState(false);
  const [customTargets, setCustomTargets] = useState<TargetWeightsStore>({});

  useEffect(() => {
    void loadPref<TargetWeightsStore>(TARGET_PREF_KEY, {}).then(setCustomTargets);
  }, []);

  const currentTax =
    snapshot.allocations.find((a) => a.taxonomyId === selectedTaxId) ?? snapshot.allocations[0];

  if (!currentTax) {
    return (
      <div className="rounded-2xl bg-slate-900 border border-slate-800 p-8 text-center text-sm text-slate-400">
        Keine Allokationsdaten verfügbar.
      </div>
    );
  }

  const ccy = snapshot.baseCurrency;
  const savedForTax = customTargets[currentTax.taxonomyId] ?? {};

  const updateTarget = (nodeId: string, raw: string) => {
    const num = Math.max(0, Math.min(100, Number(raw.replace(',', '.')) || 0));
    const next: TargetWeightsStore = {
      ...customTargets,
      [currentTax.taxonomyId]: {
        ...savedForTax,
        [nodeId]: num,
      },
    };
    setCustomTargets(next);
    void savePref(TARGET_PREF_KEY, next);
  };

  const resetTargets = () => {
    const next = { ...customTargets };
    delete next[currentTax.taxonomyId];
    setCustomTargets(next);
    void savePref(TARGET_PREF_KEY, next);
  };

  const enrichedNodes = currentTax.nodes.map((node) => {
    const targetPct =
      savedForTax[node.id] !== undefined ? savedForTax[node.id] : node.targetPct;
    const deltaValue =
      targetPct != null ? (targetPct / 100) * currentTax.totalClassifiedValue - node.value : null;
    return { ...node, effectiveTargetPct: targetPct, effectiveDelta: deltaValue };
  });

  const targetSum = enrichedNodes.reduce((s, n) => s + (n.effectiveTargetPct ?? 0), 0);
  const hasAnyTarget = enrichedNodes.some((n) => n.effectiveTargetPct != null && n.effectiveTargetPct > 0);

  return (
    <div className="space-y-4">
      {/* Taxonomy selector pills */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
          {snapshot.allocations.map((tax) => (
            <button
              key={tax.taxonomyId}
              type="button"
              onClick={() => setSelectedTaxId(tax.taxonomyId)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold shrink-0 transition-colors ${
                tax.taxonomyId === currentTax.taxonomyId
                  ? 'bg-indigo-500 text-white'
                  : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {tax.taxonomyName}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <InfoTip
            title="Asset-Allokation & Rebalancing"
            body="Visualisiert die Aufteilung deines Vermögens nach deinen Portfolio-Performance-Taxonomien sowie automatischen Ansichten (Wertpapiere vs. Cash, Depots & Konten, Top-Holdings). Klicke auf „Rebalancing“, um eigene Ziel-Gewichtungen (%) zu definieren — sie werden lokal gespeichert und zeigen sofort den exakten Nachkauf- oder Reduktionsbetrag an."
            tip="Die weiße Markierungslinie im Balken zeigt dein eingestelltes Ziel-Gewicht im Vergleich zur aktuellen Ist-Gewichtung."
          />
          <button
            type="button"
            onClick={() => setEditRebalance((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
              editRebalance
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800'
            }`}
          >
            <Scale className="w-3.5 h-3.5" />
            Rebalancing
          </button>
        </div>
      </div>

      {/* Donut + List Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        {/* Donut Card */}
        <section className="lg:col-span-2 rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 flex flex-col items-center justify-center relative">
          <div className="h-60 w-full relative">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={enrichedNodes}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius="62%"
                  outerRadius="88%"
                  paddingAngle={2}
                  stroke="none"
                  isAnimationActive={false}
                >
                  {enrichedNodes.map((n) => (
                    <Cell key={n.id} fill={n.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: '0.75rem',
                    fontSize: '12px',
                  }}
                  formatter={(value) => formatCurrency(Number(value ?? 0), ccy, privacyMode)}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-6">
              <span className="text-[11px] uppercase tracking-wider text-slate-400">Summe</span>
              <span className="text-base sm:text-lg font-extrabold text-white tabular-nums">
                {formatCurrency(currentTax.totalClassifiedValue, ccy, privacyMode, { compact: true })}
              </span>
            </div>
          </div>

          {currentTax.unclassifiedValue > 1 && (
            <div className="text-xs text-slate-400 mt-1">
              Nicht klassifiziert: {formatCurrency(currentTax.unclassifiedValue, ccy, privacyMode)}
            </div>
          )}
        </section>

        {/* Allocation Breakdown & Rebalancing */}
        <section className="lg:col-span-3 rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Gewichtung {editRebalance || hasAnyTarget ? '& Rebalancing' : ''}
            </h3>
            {editRebalance && (
              <div className="flex items-center gap-3 text-xs">
                <span
                  className={`tabular-nums font-semibold ${
                    Math.abs(targetSum - 100) < 0.1 ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  Ziel-Summe: {targetSum.toFixed(1)}%
                </span>
                <button
                  type="button"
                  onClick={resetTargets}
                  className="text-slate-400 hover:text-slate-200 inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              </div>
            )}
          </div>

          <div className="space-y-3">
            {enrichedNodes.map((n) => (
              <div key={n.id} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-3 h-3 rounded-full shrink-0"
                      style={{ backgroundColor: n.color }}
                    />
                    <span className="font-medium text-slate-100 truncate">{n.name}</span>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                    <span className="text-slate-400 text-xs">
                      {formatCurrency(n.value, ccy, privacyMode)}
                    </span>
                    <span className="font-bold text-slate-100 w-14 text-right">
                      {formatPercent(n.actualPct, false, 1)}
                    </span>
                    {editRebalance && (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={1}
                          value={n.effectiveTargetPct ?? ''}
                          placeholder="Ziel"
                          onChange={(e) => updateTarget(n.id, e.target.value)}
                          className="w-16 rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-xs text-right text-slate-100 focus:outline-none focus:border-indigo-400"
                        />
                        <span className="text-xs text-slate-500">%</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Progress bar */}
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden relative">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${Math.min(100, Math.max(0.5, n.actualPct))}%`,
                      backgroundColor: n.color,
                    }}
                  />
                  {n.effectiveTargetPct != null && n.effectiveTargetPct > 0 && (
                    <div
                      className="absolute top-0 bottom-0 w-0.5 bg-white/90"
                      style={{ left: `${Math.min(100, n.effectiveTargetPct)}%` }}
                      title={`Ziel: ${n.effectiveTargetPct}%`}
                    />
                  )}
                </div>

                {/* Rebalancing action badge */}
                {n.effectiveDelta != null && Math.abs(n.effectiveDelta) >= 1 && (
                  <div className="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                    <span>Ziel: {formatPercent(n.effectiveTargetPct, false, 1)}</span>
                    <span
                      className={
                        n.effectiveDelta > 0
                          ? 'text-emerald-400 font-semibold'
                          : 'text-amber-400 font-semibold'
                      }
                    >
                      {n.effectiveDelta > 0
                        ? `Nachkaufen: ${formatCurrency(n.effectiveDelta, ccy, privacyMode, { signed: true })}`
                        : `Reduzieren: ${formatCurrency(n.effectiveDelta, ccy, privacyMode, { signed: true })}`}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
