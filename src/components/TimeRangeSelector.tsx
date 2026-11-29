import type { TimeRangeKey } from '../domain/types';

const RANGES: Array<{ key: TimeRangeKey; label: string }> = [
  { key: '1M', label: '1M' },
  { key: '3M', label: '3M' },
  { key: '6M', label: '6M' },
  { key: 'YTD', label: 'YTD' },
  { key: '1Y', label: '1J' },
  { key: '3Y', label: '3J' },
  { key: '5Y', label: '5J' },
  { key: 'ALL', label: 'Max' },
];

interface TimeRangeSelectorProps {
  value: TimeRangeKey;
  onChange: (next: TimeRangeKey) => void;
}

export function TimeRangeSelector({ value, onChange }: TimeRangeSelectorProps) {
  return (
    <div
      role="group"
      aria-label="Zeitraum auswählen"
      className="grid grid-cols-8 sm:inline-flex gap-1 w-full sm:w-auto rounded-xl bg-slate-950/70 border border-slate-800/80 p-1"
    >
      {RANGES.map((r) => {
        const active = r.key === value;
        return (
          <button
            key={r.key}
            type="button"
            onClick={() => onChange(r.key)}
            className={`px-1 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold text-center transition-colors ${
              active
                ? 'bg-indigo-500 text-white shadow-sm shadow-indigo-500/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
            }`}
          >
            {r.label}
          </button>
        );
      })}
    </div>
  );
}
