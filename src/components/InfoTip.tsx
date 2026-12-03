import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info, X } from 'lucide-react';

export interface InfoTipContent {
  title: string;
  body: string;
  formula?: string;
  tip?: string;
}

interface InfoTipProps {
  title: string;
  body: string;
  formula?: string;
  tip?: string;
  className?: string;
}

/**
 * Mobile- & desktop-friendly Info icon that opens a crisp, non-clipping explanation card.
 */
export function InfoTip({ title, body, formula, tip, className = '' }: InfoTipProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        className={`inline-flex items-center justify-center rounded-full p-1 -m-1 text-slate-400 hover:text-indigo-300 hover:bg-slate-800/80 transition-colors shrink-0 ${className}`}
        aria-label={`Info: ${title}`}
        title={title}
      >
        <Info className="w-3.5 h-3.5" />
      </button>

      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[60] bg-slate-950/75 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={title}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-slate-900 border border-slate-700/80 shadow-2xl p-5 pb-safe space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 flex items-center justify-center shrink-0">
                    <Info className="w-4 h-4" />
                  </span>
                  <h4 className="text-sm font-bold text-white leading-snug">{title}</h4>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
                  aria-label="Schließen"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{body}</p>

              {formula && (
                <div className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2 text-[11px] font-mono text-indigo-300">
                  {formula}
                </div>
              )}

              {tip && (
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-xs text-emerald-200/90 leading-relaxed">
                  <strong className="text-emerald-300">Richtwert:</strong> {tip}
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
