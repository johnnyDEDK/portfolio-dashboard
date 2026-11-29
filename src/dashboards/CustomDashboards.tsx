import { useState } from 'react';
import {
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  SlidersHorizontal,
  Check,
  LayoutGrid,
} from 'lucide-react';
import type { PortfolioSnapshot, TimeRangeKey } from '../domain/types';
import type { CustomDashboardConfig } from '../storage/db';
import { getWidgetById, WIDGET_REGISTRY } from './registry';
import { InfoTip } from '../components/InfoTip';
import { TimeRangeSelector } from '../components/TimeRangeSelector';

export const DEFAULT_CUSTOM_DASHBOARDS: CustomDashboardConfig[] = [
  {
    id: 'custom-daily-check',
    name: 'Tages-Check',
    icon: 'zap',
    widgetIds: ['kpi-summary', 'list-day-movers', 'list-top-movers'],
  },
  {
    id: 'custom-cashflow',
    name: 'Cashflow & Buchungen',
    icon: 'wallet',
    widgetIds: ['chart-dividends-yearly-mini', 'list-accounts-mini', 'list-recent-transactions'],
  },
];

interface CustomDashboardsProps {
  snapshot: PortfolioSnapshot;
  range: TimeRangeKey;
  onRangeChange: (r: TimeRangeKey) => void;
  privacyMode: boolean;
  dashboards: CustomDashboardConfig[];
  onSaveDashboards: (next: CustomDashboardConfig[]) => void;
}

export function CustomDashboards({
  snapshot,
  range,
  onRangeChange,
  privacyMode,
  dashboards,
  onSaveDashboards,
}: CustomDashboardsProps) {
  const [activeId, setActiveId] = useState<string>(() => dashboards[0]?.id ?? '');
  const [editing, setEditing] = useState(false);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);

  const current = dashboards.find((d) => d.id === activeId) ?? dashboards[0];

  const handleCreate = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const created: CustomDashboardConfig = {
      id: `custom-${Date.now()}`,
      name: trimmed,
      icon: 'grid',
      widgetIds: ['kpi-summary', 'chart-wealth-mini'],
    };
    const next = [...dashboards, created];
    onSaveDashboards(next);
    setActiveId(created.id);
    setNewName('');
    setCreating(false);
    setEditing(true);
  };

  const handleDeleteCurrent = () => {
    if (!current) return;
    const next = dashboards.filter((d) => d.id !== current.id);
    onSaveDashboards(next);
    setActiveId(next[0]?.id ?? '');
    setEditing(false);
  };

  const toggleWidget = (widgetId: string) => {
    if (!current) return;
    const exists = current.widgetIds.includes(widgetId);
    const widgetIds = exists
      ? current.widgetIds.filter((id) => id !== widgetId)
      : [...current.widgetIds, widgetId];
    onSaveDashboards(dashboards.map((d) => (d.id === current.id ? { ...d, widgetIds } : d)));
  };

  const moveWidget = (index: number, delta: -1 | 1) => {
    if (!current) return;
    const target = index + delta;
    if (target < 0 || target >= current.widgetIds.length) return;
    const copy = [...current.widgetIds];
    [copy[index], copy[target]] = [copy[target], copy[index]];
    onSaveDashboards(dashboards.map((d) => (d.id === current.id ? { ...d, widgetIds: copy } : d)));
  };

  return (
    <div className="space-y-4">
      {/* Top selector bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
          {dashboards.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => {
                setActiveId(d.id);
                setEditing(false);
              }}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold shrink-0 transition-colors ${
                d.id === current?.id
                  ? 'bg-indigo-500 text-white'
                  : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              {d.name}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-900 text-indigo-300 border border-dashed border-indigo-500/50 hover:bg-indigo-500/10 shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Neu
          </button>
        </div>

        {current && (
          <div className="flex items-center gap-2">
            <InfoTip
              title="Eigene Dashboards & Widget-System"
              body="Erstelle beliebig viele eigene Dashboard-Ansichten („+ Neu“), kombiniere vorhandene Widgets frei und ändere ihre Reihenfolge. Alle Layouts werden lokal im Browser (IndexedDB) gespeichert. Neue eigene Widgets lassen sich direkt in src/dashboards/registry.tsx registrieren."
            />
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                editing
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800'
              }`}
            >
              {editing ? <Check className="w-3.5 h-3.5" /> : <SlidersHorizontal className="w-3.5 h-3.5" />}
              {editing ? 'Fertig' : 'Widgets bearbeiten'}
            </button>
          </div>
        )}
      </div>

      {/* Create new dashboard inline form */}
      {creating && (
        <div className="rounded-2xl bg-slate-900 border border-indigo-500/40 p-3.5 flex items-center gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
            placeholder="Name des neuen Dashboards (z. B. Sparplan-Cockpit)…"
            className="flex-1 rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
            autoFocus
          />
          <button
            type="button"
            onClick={handleCreate}
            className="px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-bold"
          >
            Erstellen
          </button>
        </div>
      )}

      {/* Time range bar */}
      <TimeRangeSelector value={range} onChange={onRangeChange} />

      {/* Widget picker when editing */}
      {editing && current && (
        <section className="rounded-2xl bg-slate-900/95 border border-indigo-500/40 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-100">Widgets für „{current.name}“</h3>
              <p className="text-xs text-slate-400">
                Wähle Widgets aus oder füge neue Komponenten in <code>src/dashboards/registry.tsx</code> hinzu.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDeleteCurrent}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 text-xs font-semibold shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Dashboard löschen
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {WIDGET_REGISTRY.map((w) => {
              const selected = current.widgetIds.includes(w.id);
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => toggleWidget(w.id)}
                  className={`p-3 rounded-xl border text-left transition-colors flex items-start justify-between gap-2 ${
                    selected
                      ? 'bg-indigo-500/15 border-indigo-500/50 text-slate-100'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-100">{w.title}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">{w.description}</div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                      selected ? 'bg-indigo-500 text-white' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {selected ? 'Aktiv' : '+ Add'}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Render active custom dashboard widgets */}
      {!current || current.widgetIds.length === 0 ? (
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-10 text-center space-y-2">
          <LayoutGrid className="w-8 h-8 text-slate-600 mx-auto" />
          <p className="text-sm text-slate-400">
            Noch keine Widgets in diesem Dashboard. Klicke oben auf <strong>Widgets bearbeiten</strong>.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {current.widgetIds.map((wid, idx) => {
            const def = getWidgetById(wid);
            if (!def) return null;
            return (
              <section
                key={wid}
                className={`rounded-3xl bg-slate-900/90 border border-slate-800/80 p-4 space-y-3 ${
                  def.span === 'full' ? 'lg:col-span-2' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    {def.title}
                  </h3>
                  {editing && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveWidget(idx, -1)}
                        disabled={idx === 0}
                        className="p-1 rounded-lg bg-slate-800 text-slate-300 disabled:opacity-30"
                        aria-label="Nach oben"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveWidget(idx, 1)}
                        disabled={idx === current.widgetIds.length - 1}
                        className="p-1 rounded-lg bg-slate-800 text-slate-300 disabled:opacity-30"
                        aria-label="Nach unten"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleWidget(wid)}
                        className="p-1 rounded-lg bg-rose-500/15 text-rose-400"
                        aria-label="Entfernen"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
                {def.render({ snapshot, range, privacyMode })}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
