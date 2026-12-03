import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BoxSelect, Focus, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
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
  isYZoomed: boolean;
  yScale: 'linear' | 'log';
  canUseLog: boolean;
  yDomain: [number, number] | ['auto', 'auto'];
  clipOutliers: boolean;
  boxSelectArmed: boolean;
  setStartIdx: (idx: number) => void;
  setEndIdx: (idx: number) => void;
  setYScale: (scale: 'linear' | 'log') => void;
  setBoxSelectArmed: (armed: boolean) => void;
  toggleClipOutliers: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomToRecentFraction: (fraction: number) => void;
  applyBoxZoom: (
    xFrac0: number,
    xFrac1: number,
    yFracTop: number,
    yFracBottom: number,
    axes?: { zoomX: boolean; zoomY: boolean }
  ) => void;
  applyPinchZoom: (
    xScale: number,
    yScale: number,
    xCenterFrac: number,
    yCenterFrac: number
  ) => void;
  resetZoom: () => void;
}

/** Pure helper: compute percentile (0..1) on a sorted ascending array */
export function quantileSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = Math.max(0, Math.min(sorted.length - 1, p * (sorted.length - 1)));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/** Pure helper: map a top-down fraction [0..1] on a Y-axis domain to a numeric value */
export function mapYFractionToValue(
  fracFromTop: number,
  lo: number,
  hi: number,
  scale: 'linear' | 'log'
): number {
  const f = Math.max(0, Math.min(1, fracFromTop));
  if (scale === 'log' && lo > 0 && hi > lo) {
    const lnHi = Math.log(hi);
    const lnLo = Math.log(lo);
    return Math.exp(lnHi - f * (lnHi - lnLo));
  }
  return hi - f * (hi - lo);
}

/**
 * Reusable X+Y zoom, box-select, 2-finger pinch, outlier-clipping, and Linear/Log scale hook
 * for all Recharts time-series graphs.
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
  const [customYDomain, setCustomYDomain] = useState<[number, number] | null>(null);
  const [clipOutliers, setClipOutliers] = useState(false);
  const [boxSelectArmed, setBoxSelectArmed] = useState(false);

  // Reset window cleanly whenever the underlying dataset identity or length changes
  useEffect(() => {
    setStartRaw(0);
    setEndRaw(Math.max(0, data.length - 1));
    setCustomYDomain(null);
    setClipOutliers(false);
    setBoxSelectArmed(false);
  }, [resetKey, data.length]);

  const clampedStart = Math.max(0, Math.min(startIdx, Math.max(0, maxIdx - minWindowPoints)));
  const clampedEnd = Math.min(
    maxIdx,
    Math.max(endIdx, Math.min(maxIdx, clampedStart + minWindowPoints))
  );

  const slicedData = useMemo(
    () => (totalPoints > 0 ? data.slice(clampedStart, clampedEnd + 1) : []),
    [data, totalPoints, clampedStart, clampedEnd]
  );

  const { autoYDomain, autoAllPositive, autoMin } = useMemo(() => {
    const values: number[] = [];
    let min = Infinity;
    let max = -Infinity;
    let allPositive = true;

    for (const row of slicedData) {
      for (const k of valueKeys) {
        const v = (row as Record<string, unknown>)[String(k)];
        if (typeof v === 'number' && Number.isFinite(v)) {
          values.push(v);
          if (v < min) min = v;
          if (v > max) max = v;
          if (v <= 0) allPositive = false;
        }
      }
    }

    if (!Number.isFinite(min) || !Number.isFinite(max) || values.length === 0) {
      return {
        autoYDomain: ['auto', 'auto'] as ['auto', 'auto'],
        autoAllPositive: false,
        autoMin: 0,
      };
    }

    let loBase = min;
    let hiBase = max;

    if (clipOutliers && values.length >= 12) {
      values.sort((a, b) => a - b);
      const pLo = quantileSorted(values, 0.05);
      const pHi = quantileSorted(values, 0.95);
      if (pHi > pLo) {
        loBase = pLo;
        hiBase = pHi;
      }
    }

    const span = hiBase - loBase;
    const pad = span > 0 ? span * (clipOutliers ? 0.1 : 0.06) : Math.abs(hiBase || 1) * 0.05;
    let lo = loBase - pad;
    const hi = hiBase + pad;
    if (allPositive && lo <= 0) {
      lo = Math.max(loBase * 0.92, 1e-6);
    }

    return {
      autoYDomain: [Number(lo.toFixed(4)), Number(hi.toFixed(4))] as [number, number],
      autoAllPositive: allPositive,
      autoMin: lo,
    };
  }, [slicedData, valueKeys, clipOutliers]);

  const yDomain: [number, number] | ['auto', 'auto'] = customYDomain ?? autoYDomain;
  const effectiveMin = customYDomain ? customYDomain[0] : autoMin;
  const canUseLog =
    allowLogScale &&
    (customYDomain ? customYDomain[0] > 0 && customYDomain[1] > customYDomain[0] : autoAllPositive && effectiveMin > 0);
  const yScale: 'linear' | 'log' = canUseLog ? yScalePref : 'linear';

  const isXZoomed = totalPoints > minWindowPoints && (clampedStart > 0 || clampedEnd < maxIdx);
  const isYZoomed = customYDomain !== null || clipOutliers;
  const isZoomed = isXZoomed || isYZoomed;

  const setStartIdx = useCallback(
    (idx: number) => {
      const next = Math.max(0, Math.min(idx, clampedEnd - minWindowPoints));
      setStartRaw(next);
      setCustomYDomain(null);
    },
    [clampedEnd, minWindowPoints]
  );

  const setEndIdx = useCallback(
    (idx: number) => {
      const next = Math.min(maxIdx, Math.max(idx, clampedStart + minWindowPoints));
      setEndRaw(next);
      setCustomYDomain(null);
    },
    [maxIdx, clampedStart, minWindowPoints]
  );

  const toggleClipOutliers = useCallback(() => {
    setCustomYDomain(null);
    setClipOutliers((prev) => !prev);
  }, []);

  const zoomIn = useCallback(() => {
    const curLen = clampedEnd - clampedStart;
    if (curLen <= minWindowPoints) return;
    const cutLeft = Math.max(1, Math.round(curLen * 0.28));
    const cutRight = Math.max(0, Math.round(curLen * 0.08));
    const nextStart = Math.min(clampedEnd - minWindowPoints, clampedStart + cutLeft);
    const nextEnd = Math.max(nextStart + minWindowPoints, clampedEnd - cutRight);
    setStartRaw(nextStart);
    setEndRaw(nextEnd);
    setCustomYDomain(null);
  }, [clampedStart, clampedEnd, minWindowPoints]);

  const zoomOut = useCallback(() => {
    if (customYDomain !== null) {
      setCustomYDomain(null);
      return;
    }
    if (clipOutliers && !isXZoomed) {
      setClipOutliers(false);
      return;
    }
    const curLen = clampedEnd - clampedStart;
    const expand = Math.max(2, Math.round(curLen * 0.35));
    setStartRaw(Math.max(0, clampedStart - expand));
    setEndRaw(Math.min(maxIdx, clampedEnd + Math.round(expand * 0.5)));
  }, [customYDomain, clipOutliers, isXZoomed, clampedStart, clampedEnd, maxIdx]);

  const zoomToRecentFraction = useCallback(
    (fraction: number) => {
      setCustomYDomain(null);
      if (fraction >= 1) {
        setStartRaw(0);
        setEndRaw(maxIdx);
        setClipOutliers(false);
        return;
      }
      const len = Math.max(minWindowPoints, Math.round(totalPoints * fraction));
      setStartRaw(Math.max(0, maxIdx - len + 1));
      setEndRaw(maxIdx);
    },
    [maxIdx, minWindowPoints, totalPoints]
  );

  const applyBoxZoom = useCallback(
    (
      xFrac0: number,
      xFrac1: number,
      yFracTop: number,
      yFracBottom: number,
      axes: { zoomX: boolean; zoomY: boolean } = { zoomX: true, zoomY: true }
    ) => {
      if (axes.zoomX && totalPoints > minWindowPoints) {
        const f0 = Math.max(0, Math.min(1, Math.min(xFrac0, xFrac1)));
        const f1 = Math.max(0, Math.min(1, Math.max(xFrac0, xFrac1)));
        const curSpan = clampedEnd - clampedStart;
        let nextStart = clampedStart + Math.floor(f0 * curSpan);
        let nextEnd = clampedStart + Math.ceil(f1 * curSpan);
        if (nextEnd - nextStart < minWindowPoints) {
          const mid = Math.round((nextStart + nextEnd) / 2);
          nextStart = Math.max(0, Math.min(maxIdx - minWindowPoints, mid - Math.floor(minWindowPoints / 2)));
          nextEnd = Math.min(maxIdx, nextStart + minWindowPoints);
        }
        setStartRaw(nextStart);
        setEndRaw(nextEnd);
      }

      if (axes.zoomY && typeof yDomain[0] === 'number' && typeof yDomain[1] === 'number') {
        const [curLo, curHi] = yDomain;
        const topF = Math.max(0, Math.min(1, Math.min(yFracTop, yFracBottom)));
        const botF = Math.max(0, Math.min(1, Math.max(yFracTop, yFracBottom)));
        const nextHi = mapYFractionToValue(topF, curLo, curHi, yScale);
        const nextLo = mapYFractionToValue(botF, curLo, curHi, yScale);
        if (Number.isFinite(nextLo) && Number.isFinite(nextHi) && nextHi > nextLo) {
          setCustomYDomain([Number(nextLo.toFixed(4)), Number(nextHi.toFixed(4))]);
        }
      } else if (axes.zoomX && !axes.zoomY) {
        // Horizontal-only selection auto-rescales Y cleanly on the new X window
        setCustomYDomain(null);
      }

      setBoxSelectArmed(false);
    },
    [totalPoints, minWindowPoints, clampedStart, clampedEnd, maxIdx, yDomain, yScale]
  );

  const applyPinchZoom = useCallback(
    (xScale: number, yScaleFactor: number, xCenterFrac: number, yCenterFrac: number) => {
      // xScale > 1 means fingers spread apart (zoom in); < 1 means fingers pinched together (zoom out)
      if (Math.abs(xScale - 1) > 0.08 && totalPoints > minWindowPoints) {
        const curSpan = clampedEnd - clampedStart;
        const newSpan = Math.max(
          minWindowPoints,
          Math.min(maxIdx, Math.round(curSpan / Math.max(0.25, Math.min(4, xScale))))
        );
        const centerIdx = clampedStart + xCenterFrac * curSpan;
        let nextStart = Math.round(centerIdx - xCenterFrac * newSpan);
        let nextEnd = nextStart + newSpan;
        if (nextStart < 0) {
          nextEnd = Math.min(maxIdx, nextEnd - nextStart);
          nextStart = 0;
        }
        if (nextEnd > maxIdx) {
          nextStart = Math.max(0, nextStart - (nextEnd - maxIdx));
          nextEnd = maxIdx;
        }
        setStartRaw(nextStart);
        setEndRaw(nextEnd);
      }

      if (
        Math.abs(yScaleFactor - 1) > 0.12 &&
        typeof yDomain[0] === 'number' &&
        typeof yDomain[1] === 'number'
      ) {
        const [curLo, curHi] = yDomain;
        const clampedFactor = Math.max(0.3, Math.min(3.5, yScaleFactor));
        if (clampedFactor < 0.85 && customYDomain !== null) {
          // Pinching together vertically restores auto-Y if zoomed far out
          const span = (curHi - curLo) / clampedFactor;
          if (typeof autoYDomain[0] === 'number' && typeof autoYDomain[1] === 'number') {
            if (span >= (autoYDomain[1] - autoYDomain[0]) * 0.95) {
              setCustomYDomain(null);
              return;
            }
          }
        }
        const centerVal = mapYFractionToValue(yCenterFrac, curLo, curHi, yScale);
        const halfTop = (curHi - centerVal) / clampedFactor;
        const halfBot = (centerVal - curLo) / clampedFactor;
        const nextLo = centerVal - halfBot;
        const nextHi = centerVal + halfTop;
        if (Number.isFinite(nextLo) && Number.isFinite(nextHi) && nextHi > nextLo) {
          setCustomYDomain([Number(nextLo.toFixed(4)), Number(nextHi.toFixed(4))]);
        }
      }
    },
    [totalPoints, minWindowPoints, clampedStart, clampedEnd, maxIdx, yDomain, yScale, customYDomain, autoYDomain]
  );

  const resetZoom = useCallback(() => {
    setStartRaw(0);
    setEndRaw(maxIdx);
    setCustomYDomain(null);
    setClipOutliers(false);
    setBoxSelectArmed(false);
  }, [maxIdx]);

  return {
    slicedData,
    startIdx: clampedStart,
    endIdx: clampedEnd,
    totalPoints,
    isZoomed,
    isYZoomed,
    yScale,
    canUseLog,
    yDomain,
    clipOutliers,
    boxSelectArmed,
    setStartIdx,
    setEndIdx,
    setYScale: setYScalePref,
    setBoxSelectArmed,
    toggleClipOutliers,
    zoomIn,
    zoomOut,
    zoomToRecentFraction,
    applyBoxZoom,
    applyPinchZoom,
    resetZoom,
  };
}

/**
 * Interactive X+Y Box-Zoom & Mobile 2-Finger Pinch wrapper around any Recharts chart.
 * - Desktop: Click & drag directly inside the chart to draw an X+Y zoom rectangle; double-click resets.
 * - Mobile: 1 finger scrolls normally; 2-finger pinch zooms X & Y; or tap the Box-Select button to drag a rectangle with 1 finger.
 */
export function ZoomableChartBox<T>({
  zoom,
  className = '',
  children,
}: {
  zoom: ChartZoomState<T>;
  className?: string;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [dragBox, setDragBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    mode: 'XY' | 'X' | 'Y';
  } | null>(null);
  const [pinchHint, setPinchHint] = useState<string | null>(null);

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    plotLeft: number;
    plotTop: number;
    plotWidth: number;
    plotHeight: number;
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);

  const pinchRef = useRef<{
    active: boolean;
    dx0: number;
    dy0: number;
    lastDx: number;
    lastDy: number;
    xCenterFrac: number;
    yCenterFrac: number;
  } | null>(null);

  const getPlotRect = useCallback(() => {
    const el = containerRef.current;
    if (!el) return null;
    const containerRect = el.getBoundingClientRect();
    const grid = el.querySelector('.recharts-cartesian-grid') as SVGGElement | null;
    if (grid) {
      const gr = grid.getBoundingClientRect();
      if (gr.width > 20 && gr.height > 20) {
        return {
          left: gr.left - containerRect.left,
          top: gr.top - containerRect.top,
          width: gr.width,
          height: gr.height,
          containerLeft: containerRect.left,
          containerTop: containerRect.top,
        };
      }
    }
    return {
      left: 48,
      top: 8,
      width: Math.max(40, containerRect.width - 60),
      height: Math.max(40, containerRect.height - 32),
      containerLeft: containerRect.left,
      containerTop: containerRect.top,
    };
  }, []);

  // Mobile 2-finger pinch-to-zoom (never blocks 1-finger vertical page scrolling!)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      const plot = getPlotRect();
      if (!plot) return;
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dx0 = Math.max(18, Math.abs(t1.clientX - t0.clientX));
      const dy0 = Math.max(18, Math.abs(t1.clientY - t0.clientY));
      const cx = (t0.clientX + t1.clientX) / 2 - plot.containerLeft - plot.left;
      const cy = (t0.clientY + t1.clientY) / 2 - plot.containerTop - plot.top;
      pinchRef.current = {
        active: true,
        dx0,
        dy0,
        lastDx: dx0,
        lastDy: dy0,
        xCenterFrac: Math.max(0, Math.min(1, cx / plot.width)),
        yCenterFrac: Math.max(0, Math.min(1, cy / plot.height)),
      };
      setPinchHint('Pinch-Zoom aktiv…');
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!pinchRef.current?.active || e.touches.length !== 2) return;
      e.preventDefault();
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dx = Math.max(18, Math.abs(t1.clientX - t0.clientX));
      const dy = Math.max(18, Math.abs(t1.clientY - t0.clientY));
      pinchRef.current.lastDx = dx;
      pinchRef.current.lastDy = dy;
      const sx = Math.round((dx / pinchRef.current.dx0) * 100);
      const sy = Math.round((dy / pinchRef.current.dy0) * 100);
      setPinchHint(`Zoom X ${sx}% · Y ${sy}%`);
    };

    const onTouchEnd = () => {
      const p = pinchRef.current;
      if (!p?.active) return;
      pinchRef.current = null;
      setPinchHint(null);
      const xScale = p.lastDx / p.dx0;
      const yScaleFactor = p.lastDy / p.dy0;
      zoom.applyPinchZoom(xScale, yScaleFactor, p.xCenterFrac, p.yCenterFrac);
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [getPlotRect, zoom]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Allow mouse left-click drag anytime; on touch/pen only when boxSelectArmed is explicitly toggled
    const isMouseDrag = e.pointerType === 'mouse' && e.button === 0;
    const isArmedTouchDrag = e.pointerType !== 'mouse' && zoom.boxSelectArmed;
    if (!isMouseDrag && !isArmedTouchDrag) return;
    if (zoom.totalPoints <= 8) return;

    const plot = getPlotRect();
    if (!plot) return;

    const relX = e.clientX - plot.containerLeft;
    const relY = e.clientY - plot.containerTop;
    if (
      relX < plot.left - 8 ||
      relX > plot.left + plot.width + 8 ||
      relY < plot.top - 8 ||
      relY > plot.top + plot.height + 8
    ) {
      return;
    }

    const clampedX = Math.max(plot.left, Math.min(plot.left + plot.width, relX));
    const clampedY = Math.max(plot.top, Math.min(plot.top + plot.height, relY));

    dragRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      plotLeft: plot.left,
      plotTop: plot.top,
      plotWidth: plot.width,
      plotHeight: plot.height,
      startX: clampedX,
      startY: clampedY,
      curX: clampedX,
      curY: clampedY,
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on synthetic events
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d?.active || d.pointerId !== e.pointerId) return;
    const el = containerRef.current;
    if (!el) return;
    const cr = el.getBoundingClientRect();
    const curX = Math.max(d.plotLeft, Math.min(d.plotLeft + d.plotWidth, e.clientX - cr.left));
    const curY = Math.max(d.plotTop, Math.min(d.plotTop + d.plotHeight, e.clientY - cr.top));
    d.curX = curX;
    d.curY = curY;

    const dx = Math.abs(curX - d.startX);
    const dy = Math.abs(curY - d.startY);
    if (!d.moved && Math.max(dx, dy) < 8) return;
    d.moved = true;

    const zoomX = dx >= 14;
    const zoomY = dy >= 14;
    const mode: 'XY' | 'X' | 'Y' = zoomX && zoomY ? 'XY' : zoomY ? 'Y' : 'X';

    setDragBox({
      left: zoomX ? Math.min(d.startX, curX) : d.plotLeft,
      top: zoomY ? Math.min(d.startY, curY) : d.plotTop,
      width: zoomX ? dx : d.plotWidth,
      height: zoomY ? dy : d.plotHeight,
      mode,
    });
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const d = dragRef.current;
    if (!d?.active || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragBox(null);

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }

    if (cancelled || !d.moved) {
      if (zoom.boxSelectArmed) zoom.setBoxSelectArmed(false);
      return;
    }

    const dx = Math.abs(d.curX - d.startX);
    const dy = Math.abs(d.curY - d.startY);
    const zoomX = dx >= 14;
    const zoomY = dy >= 14;
    if (!zoomX && !zoomY) return;

    const xFrac0 = (Math.min(d.startX, d.curX) - d.plotLeft) / d.plotWidth;
    const xFrac1 = (Math.max(d.startX, d.curX) - d.plotLeft) / d.plotWidth;
    const yFracTop = (Math.min(d.startY, d.curY) - d.plotTop) / d.plotHeight;
    const yFracBottom = (Math.max(d.startY, d.curY) - d.plotTop) / d.plotHeight;

    zoom.applyBoxZoom(xFrac0, xFrac1, yFracTop, yFracBottom, { zoomX, zoomY });
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishDrag(e, false)}
      onPointerCancel={(e) => finishDrag(e, true)}
      onDoubleClick={() => {
        if (zoom.isZoomed) zoom.resetZoom();
      }}
      className={`relative select-none ${
        zoom.boxSelectArmed
          ? 'touch-none cursor-crosshair ring-1 ring-indigo-500/60 rounded-xl'
          : 'touch-pan-y cursor-crosshair'
      } ${className}`}
      title="Ziehen = Ausschnitt (X+Y) zoomen · Doppelklick = Zurücksetzen"
    >
      {children}

      {/* Armed 1-finger Box-Select banner (mobile & desktop feedback) */}
      {zoom.boxSelectArmed && !dragBox && (
        <div className="pointer-events-none absolute top-1.5 left-1/2 -translate-x-1/2 z-20 px-2.5 py-0.5 rounded-full bg-indigo-500/90 text-white text-[10px] font-semibold shadow-md whitespace-nowrap">
          Rechteck aufziehen (X + Y Zoom)
        </div>
      )}

      {/* Pinch zoom HUD (mobile 2-finger feedback) */}
      {pinchHint && (
        <div className="pointer-events-none absolute top-1.5 left-1/2 -translate-x-1/2 z-20 px-2.5 py-0.5 rounded-full bg-slate-900/95 border border-indigo-400/60 text-indigo-200 text-[10px] font-semibold shadow-md whitespace-nowrap tabular-nums">
          {pinchHint}
        </div>
      )}

      {/* Live X+Y selection rectangle */}
      {dragBox && (
        <div
          className="pointer-events-none absolute z-20 rounded-md border border-indigo-400 bg-indigo-500/15 shadow-inner"
          style={{
            left: dragBox.left,
            top: dragBox.top,
            width: dragBox.width,
            height: dragBox.height,
          }}
        >
          <span className="absolute -top-5 left-0 px-1.5 py-0.5 rounded bg-indigo-500 text-white text-[9px] font-bold tracking-wide shadow whitespace-nowrap">
            {dragBox.mode === 'XY'
              ? 'X + Y Zoom'
              : dragBox.mode === 'Y'
              ? 'Y-Achse Zoom'
              : 'Zeitraum Zoom'}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Compact zoom + Linear/Log + Outlier Focus + Box-Select toolbar for chart headers.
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
            title="Logarithmische Y-Achse (prozentuale Bewegungen gleich gewichtet)"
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
          onClick={() => zoom.setBoxSelectArmed(!zoom.boxSelectArmed)}
          className={`p-1 rounded-md transition-colors ${
            zoom.boxSelectArmed
              ? 'bg-indigo-500 text-white'
              : 'text-slate-300 hover:text-white hover:bg-slate-800'
          }`}
          title="Ausschnitt wählen (Rechteck für X+Y-Zoom ziehen — auch auf Touch mit 1 Finger)"
          aria-label="Ausschnitt wählen"
          aria-pressed={zoom.boxSelectArmed}
        >
          <BoxSelect className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={zoom.toggleClipOutliers}
          className={`p-1 rounded-md transition-colors ${
            zoom.clipOutliers
              ? 'bg-amber-500/25 text-amber-300'
              : 'text-slate-300 hover:text-white hover:bg-slate-800'
          }`}
          title="Y-Ausreißer kappen (P5–P95 Fokus: kappt extreme Spitzen vertikal, behält den gesamten Zeitraum)"
          aria-label="Y-Ausreißer kappen"
          aria-pressed={zoom.clipOutliers}
        >
          <Focus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={zoom.zoomIn}
          className="p-1 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
          title="Hineinzoomen"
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
            title="X- & Y-Zoom zurücksetzen (oder Doppelklick im Chart)"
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
        <div className="flex items-center justify-between text-[10px] text-slate-500 tabular-nums gap-2">
          <span>{startDate ? formatShortDate(startDate) : ''}</span>
          {zoom.isZoomed ? (
            <span className="text-indigo-300 font-medium truncate">
              {zoom.isYZoomed
                ? zoom.clipOutliers
                  ? `Y-Fokus (P5–P95) · ${zoom.slicedData.length}/${zoom.totalPoints}`
                  : `X+Y Zoom · ${zoom.slicedData.length}/${zoom.totalPoints}`
                : `Ausschnitt (${zoom.slicedData.length}/${zoom.totalPoints})`}
            </span>
          ) : (
            <span className="hidden sm:inline text-slate-600">
              Rechteck ziehen = X+Y Zoom · Doppelklick = Reset
            </span>
          )}
          <span>{endDate ? formatShortDate(endDate) : ''}</span>
        </div>
      )}
    </div>
  );
}
