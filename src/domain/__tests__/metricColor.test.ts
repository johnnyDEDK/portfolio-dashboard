import { describe, expect, it } from 'vitest';
import {
  scoreBeta,
  scoreCorrelation,
  scoreDaysToEarnings,
  scoreDebtToEquity,
  scoreDividendYield,
  scorePe,
  scorePeg,
  scoreRoic,
  scoreRsi14,
  scoreToGradientColor,
  scoreVolatility1Y,
} from '../metricColor';

describe('Continuous Metric Color Gradient Engine', () => {
  it('interpolates smoothly from red (0) via yellow (0.5) to emerald green (1)', () => {
    expect(scoreToGradientColor(0)).toBe('hsl(0, 88%, 68%)');
    expect(scoreToGradientColor(0.25)).toBe('hsl(23, 91%, 66%)');
    expect(scoreToGradientColor(0.5)).toBe('hsl(46, 94%, 63%)');
    expect(scoreToGradientColor(0.75)).toBe('hsl(100, 83%, 60%)');
    expect(scoreToGradientColor(1)).toBe('hsl(154, 72%, 56%)');
    expect(scoreToGradientColor(null)).toBeUndefined();
  });

  it('scores fundamental, technical, and risk metrics with proper financial direction', () => {
    // Lower is better: PEG, P/E, Volatility, Beta, Correlation
    expect(scorePeg(0.7)).toBe(1);
    expect(scorePeg(1.7)).toBeCloseTo(0.5, 2);
    expect(scorePeg(3.5)).toBe(0);

    expect(scorePe(-10)).toBeLessThan(0.1);
    expect(scorePe(15)).toBe(1);
    expect(scorePe(21.4)!).toBeGreaterThan(0.7);
    expect(scorePe(65)).toBe(0);

    expect(scoreVolatility1Y(16)).toBe(1);
    expect(scoreVolatility1Y(49)!).toBeLessThan(0.1);

    expect(scoreBeta(0.8)).toBe(1);
    expect(scoreBeta(1.96)!).toBeLessThan(0.05);

    expect(scoreCorrelation(0.21)).toBe(1);
    expect(scoreCorrelation(0.53)!).toBeGreaterThan(0.45);
    expect(scoreCorrelation(0.53)!).toBeLessThan(0.6);
    expect(scoreCorrelation(0.88)).toBe(0);

    // Higher is better: ROIC, Earnings runway
    expect(scoreRoic(24.1)).toBe(1);
    expect(scoreRoic(0)).toBe(0);
    expect(scoreDaysToEarnings(66)).toBe(1);
    expect(scoreDaysToEarnings(3)).toBe(0);

    // Negative shareholder equity -> red penalty
    expect(scoreDebtToEquity(-1.2)!).toBeLessThan(0.1);
    expect(scoreDebtToEquity(0.41)!).toBeGreaterThan(0.85);

    // Sweet-spot: RSI-14
    expect(scoreRsi14(45)).toBe(1);
    expect(scoreRsi14(78)).toBe(0);

    // Zero dividend yield stays neutral (null) for growth stocks
    expect(scoreDividendYield(0)).toBeNull();
    expect(scoreDividendYield(4)).toBe(1);
  });
});
