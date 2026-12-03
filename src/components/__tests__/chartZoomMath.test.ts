import { describe, expect, it } from 'vitest';
import { mapYFractionToValue, quantileSorted } from '../ChartZoomControls';

describe('ChartZoomControls math helpers', () => {
  it('maps top-down plot fractions linearly onto Y domain', () => {
    expect(mapYFractionToValue(0, 10, 50, 'linear')).toBeCloseTo(50, 6);
    expect(mapYFractionToValue(1, 10, 50, 'linear')).toBeCloseTo(10, 6);
    expect(mapYFractionToValue(0.25, 10, 50, 'linear')).toBeCloseTo(40, 6);
    expect(mapYFractionToValue(0.5, -20, 20, 'linear')).toBeCloseTo(0, 6);
  });

  it('maps top-down plot fractions logarithmically onto positive Y domain', () => {
    // Midpoint on log scale between 10 and 1000 is geometric mean = 100
    expect(mapYFractionToValue(0.5, 10, 1000, 'log')).toBeCloseTo(100, 6);
    expect(mapYFractionToValue(0, 10, 1000, 'log')).toBeCloseTo(1000, 6);
    expect(mapYFractionToValue(1, 10, 1000, 'log')).toBeCloseTo(10, 6);
  });

  it('computes P5–P95 quantiles cleanly to clip extreme mid-series spikes', () => {
    // 20 normal values around 10..12 plus 1 extreme spike at 48
    const sorted = [
      9.8, 10.0, 10.2, 10.4, 10.5, 10.6, 10.8, 11.0, 11.1, 11.2,
      11.3, 11.5, 11.6, 11.7, 11.8, 11.9, 12.0, 12.1, 12.2, 12.3, 48.0,
    ];
    const p05 = quantileSorted(sorted, 0.05);
    const p95 = quantileSorted(sorted, 0.95);
    expect(p05).toBeCloseTo(10.0, 2);
    expect(p95).toBeLessThan(13.0); // Extreme 48.0 spike clipped out!
  });
});
