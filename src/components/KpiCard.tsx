import type { ReactNode } from 'react';
import { InfoTip, type InfoTipContent } from './InfoTip';

interface KpiCardProps {
  label: string;
  value: string;
  subValue?: ReactNode;
  tone?: 'neutral' | 'positive' | 'negative' | 'accent';
  icon?: ReactNode;
  info?: InfoTipContent;
}

export function KpiCard({ label, value, subValue, tone = 'neutral', icon, info }: KpiCardProps) {
  const toneClass =
    tone === 'positive'
      ? 'text-emerald-400'
      : tone === 'negative'
      ? 'text-rose-400'
      : tone === 'accent'
      ? 'text-indigo-300'
      : 'text-slate-100';

  return (
    <div className="rounded-2xl bg-slate-900/90 border border-slate-800/80 p-3 sm:p-4 flex flex-col justify-between gap-1.5 min-w-0">
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1 min-w-0">
          <span className="text-[10px] sm:text-[11px] font-medium uppercase tracking-wider text-slate-400 truncate">
            {label}
          </span>
          {info && <InfoTip {...info} />}
        </div>
        {icon && <span className="text-slate-500 shrink-0 hidden sm:inline-flex">{icon}</span>}
      </div>
      <div className={`text-base sm:text-xl font-bold tabular-nums tracking-tight leading-tight ${toneClass}`}>
        {value}
      </div>
      {subValue && (
        <div className="text-[11px] sm:text-xs text-slate-400 tabular-nums leading-snug">{subValue}</div>
      )}
    </div>
  );
}
