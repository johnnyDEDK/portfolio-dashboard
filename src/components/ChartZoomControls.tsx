import { useEffect, useMemo, useState } from 'react';
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { formatShortDate } from './Formatters';

export interface ChartZoomOptions<T> {
  /** Unique key that resets zoom when switching entity/range (e.g. security UUID or range key) */
  resetKey?: string;
  /** Numeric keys on each datum used to auto-compute tight Y-axis bounds & validate log scale */
  valueKeys: Array<keyof T>;
  /** Enable Linear / Log Y-axis switcher (automatically guarded when slice contains <= 0) */
  allowLogScale?: boolean;
  /** Minimum number of visible points when zoomed in */
  minWindowPoints?: number;
}

export interface ChartZoomState<T> {
  slicedData: T[];
  startIdx: number;
  endIdx: number;
  totalPoints: number;
  isZoomed: boolean;
  yScale: 'linear' | 'log';
  canUseLog: boolean;
  yDomain: [number, number] | ['auto', 'auto'];
  setStartIdx: (idx: number) => void;
  setEndIdx: (idx: number) => void;
  setYScale: (scale: 'linear' | 'log') => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomToRecentFraction: (fraction: number) => void;
  resetZoom: () => void;
}

/**
 * Reusable zoom, pan, auto-Y-rescaling, and Linear/Log scale hook for all Recharts time-series graphs.
 * Solves outlier/split compression by dynamically recomputing Y bounds strictly on the visible slice.
 */
export function useChartZoom<T extends object>(
  data: T[],
  options: ChartZoomOptions<T>
): ChartZoomState<T> {
  const { resetKey, valueKeys, allowLogScale = true, minWindowPoints = 6 } = options;
  const totalPoints = data.length;
  const maxIdx = Math.max(0, totalPoints - 1);

  const [startIdx, setStartRaw] = useState(0);
  const [endIdx, setEndRaw] = useState(maxIdx);
  const [yScalePref, setYScalePref] = useState<'linear' | 'log'>('linear');

  // Reset window cleanly whenever the underlying dataset identity or length changes
  useEffect(() => {
    setStartRaw(0);
    setEndRaw(Math.max(0, data.length - 1));
  }, [resetKey, data.length]);

  const clampedStart = Math.max(0, Math.min(startIdx, Math.max(0, maxIdx - minWindowPoints)));
  const clampedEnd = Math.min(maxIdx, Math.max(endIdx, Math.min(maxIdx, clampedStart + minWindowPoints)));

  const slicedData = useMemo(
    () => (totalPoints > 0 ? data.slice(clampedStart, clampedEnd + 1) : []),
    [data, totalPoints, clampedStart, clampedEnd]
  );

  const { yDomain, canUseLog } = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    let allPositive = true;

    for (const row of slicedData) {
      for (const k of valueKeys) {
        const v = (row as Record<string, unknown>)[String(k)];
        if (typeof v === 'number' && Number.isFinite(v)) {
          if (v < min) min = v;
          if (v > max) max = v;
          if (v <= 0) allPositive = false;
        }
      }
    }

    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      return { yDomain: ['auto', 'auto'] as ['auto', 'auto'], canUseLog: false };
    }

    const span = max - min;
    const pad = span > 0 ? span * 0.06 : Math.abs(max || 1) * 0.05;
    let lo = min - pad;
    const hi = max + pad;
    if (allPositive && lo <= 0) {
      lo = min * 0.94;
    }

    return {
      yDomain: [Number(lo.toFixed(4)), Number(hi.toFixed(4))] as [number, number],
      canUseLog: allowLogScale && allPositive && min > 0,
    };
  }, [slicedData, valueKeys, allowLogScale]);

  const yScale: 'linear' | 'log' = canUseLog ? yScalePref : 'linear';
  const isZoomed = totalPoints > minWindowPoints && (clampedStart > 0 || clampedEnd < maxIdx);

  const setStartIdx = (idx: number) => {
    const next = Math.max(0, Math.min(idx, clampedEnd - minWindowPoints));
    setStartRaw(next);
  };

  const setEndIdx = (idx: number) => {
    const next = Math.min(maxIdx, Math.max(idx, clampedStart + minWindowPoints));
    setEndRaw(next);
  };

  const zoomIn = () => {
    const curLen = clampedEnd - clampedStart;
    if (curLen <= minWindowPoints) return;
    // Zoom toward the right (most recent data) slightly more than left — financial convention
    const cutLeft = Math.max(1, Math.round(curLen * 0.28));
    const cutRight = Math.max(0, Math.round(curLen * 0.08));
    const nextStart = Math.min(clampedEnd - minWindowPoints, clampedStart + cutLeft);
    const nextEnd = Math.max(nextStart + minWindowPoints, clampedEnd - cutRight);
    setStartRaw(nextStart);
    setEndRaw(nextEnd);
  };

  const zoomOut = () => {
    const curLen = clampedEnd - clampedStart;
    const expand = Math.max(2, Math.round(curLen * 0.35));
    setStartRaw(Math.max(0, clampedStart - expand));
    setEndRaw(Math.min(maxIdx, clampedEnd + Math.round(expand * 0.5)));
  };

  const zoomToRecentFraction = (fraction: number) => {
    if (fraction >= 1) {
      setStartRaw(0);
      setEndRaw(maxIdx);
      return;
    }
    const len = Math.max(minWindowPoints, Math.round(totalPoints * fraction));
    setStartRaw(Math.max(0, maxIdx - len + 1));
    setEndRaw(maxIdx);
  };

  const resetZoom = () => {
    setStartRaw(0);
    setEndRaw(maxIdx);
  };

  return {
    slicedData,
    startIdx: clampedStart,
    endIdx: clampedEnd,
    totalPoints,
    isZoomed,
    yScale,
    canUseLog,
    yDomain,
    setStartIdx,
    setEndIdx,
    setYScale: setYScalePref,
    zoomIn,
    zoomOut,
    zoomToRecentFraction,
    resetZoom,
  };
}

/**
 * Compact zoom + Linear/Log toolbar for chart headers.
 */
export function ChartZoomToolbar<T>({
  zoom,
  compact = false,
}: {
  zoom: ChartZoomState<T>;
  compact?: boolean;
}) {
  if (zoom.totalPoints <= 8) return null;

  return (
    <div className="inline-flex items-center gap-1 flex-wrap">
      {zoom.canUseLog && (
        <div className="inline-flex rounded-lg bg-slate-950/90 border border-slate-800 p-0.5 text-[10px]">
          <button
            type="button"
            onClick={() => zoom.setYScale('linear')}
            className={`px-1.5 py-0.5 rounded-md font-semibold transition-colors ${
              zoom.yScale === 'linear'
                ? 'bg-slate-700 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Lineare Y-Achse"
          >
            Lin
          </button>
          <button
            type="button"
            onClick={() => zoom.setYScale('log')}
            className={`px-1.5 py-0.5 rounded-md font-semibold transition-colors ${
              zoom.yScale === 'log'
                ? 'bg-indigo-500 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
            title="Logarithmische Y-Achse (prozentuale Bewegungen gleich gewichtet — ideal bei starken Ausschlägen)"
          >
            Log
          </button>
        </div>
      )}

      {!compact && (
        <div className="hidden sm:inline-flex rounded-lg bg-slate-950/90 border border-slate-800 p-0.5 text-[10px]">
          {(
            [
              [0.33, '⅓'],
              [0.6, '⅔'],
              [1, 'Alle'],
            ] as const
          ).map(([frac, lbl]) => (
            <button
              key={lbl}
              type="button"
              onClick={() => zoom.zoomToRecentFraction(frac)}
              className="px-1.5 py-0.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 font-medium transition-colors"
              title={frac === 1 ? 'Gesamten Zeitraum zeigen' : 'Auf jüngsten Ausschnitt zoomen'}
            >
              {lbl}
            </button>
          ))}
        </div>
      )}

      <div className="inline-flex items-center rounded-lg bg-slate-950/90 border border-slate-800 p-0.5">
        <button
          type="button"
          onClick={zoom.zoomIn}
          className="p-1 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
          title="Hineinzoomen (Y-Achse skaliert automatisch neu)"
          aria-label="Hineinzoomen"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={zoom.zoomOut}
          disabled={!zoom.isZoomed}
          className="p-1 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-35 transition-colors"
          title="Herauszoomen"
          aria-label="Herauszoomen"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        {zoom.isZoomed && (
          <button
            type="button"
            onClick={zoom.resetZoom}
            className="p-1 rounded-md text-indigo-300 hover:text-white hover:bg-indigo-500/25 transition-colors"
            title="Zoom zurücksetzen"
            aria-label="Zoom zurücksetzen"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Compact dual-range timeline scrubber directly beneath any time-series chart.
 * Lets users crop out early spikes/splits or zoom into any sub-period on both desktop & touch.
 */
export function ChartRangeSlider<T extends { date?: string }>({
  zoom,
  data,
}: {
  zoom: ChartZoomState<T>;
  data: T[];
}) {
  if (zoom.totalPoints <= 10) return null;

  const maxIdx = zoom.totalPoints - 1;
  const leftPct = (zoom.startIdx / maxIdx) * 100;
  const rightPct = (zoom.endIdx / maxIdx) * 100;
  const startDate = data[zoom.startIdx]?.date;
  const endDate = data[zoom.endIdx]?.date;

  return (
    <div className="pt-1 space-y-1 select-none">
      <div className="relative h-5 flex items-center">
        {/* Track */}
        <div className="w-full h-1.5 rounded-full bg-slate-800/90 relative overflow-hidden">
          <div
            className="absolute top-0 bottom-0 bg-indigo-500/70 rounded-full"
            style={{ left: `${leftPct}%`, width: `${Math.max(2, rightPct - leftPct)}%` }}
          />
        </div>
        {/* Start handle */}
        <input
          type="range"
          min={0}
          max={maxIdx}
          value={zoom.startIdx}
          onChange={(e) => zoom.setStartIdx(Number(e.target.value))}
          aria-label="Zoom Startzeitpunkt"
          className="chart-range-input absolute inset-0 w-full appearance-none bg-transparent pointer-events-none [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-indigo-400 [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-slate-950 [&::-webkit-slider-thumb]:cursor-ew-resize [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-indigo-400 [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-slate-950"
        />
        {/* End handle */}
        <input
          type="range"
          min={0}
          max={maxIdx}
          value={zoom.endIdx}
          onChange={(e) => zoom.setEndIdx(Number(e.target.value))}
          aria-label="Zoom Endzeitpunkt"
          className="chart-range-input absolute inset-0 w-full appearance-none bg-transparent pointer-events-none [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-sky-400 [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-slate-950 [&::-webkit-slider-thumb]:cursor-ew-resize [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-sky-400 [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-slate-950"
        />
      </div>
      {(startDate || endDate) && (
        <div className="flex items-center justify-between text-[10px] text-slate-500 tabular-nums">
          <span>{startDate ? formatShortDate(startDate) : ''}</span>
          {zoom.isZoomed && (
            <span className="text-indigo-300 font-medium">
              Ausschnitt ({zoom.slicedData.length}/{zoom.totalPoints} Punkte)
            </span>
          )}
          <span>{endDate ? formatShortDate(endDate) : ''}</span>
        </div>
      )}
    </div>
  );
}
