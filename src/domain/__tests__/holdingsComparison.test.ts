import { describe, expect, it } from 'vitest';
import { isoToEpochDay } from '../currency';
import { buildPortfolioSnapshot } from '../engine';
import {
  PORTFOLIO_SERIES_KEY,
  buildHoldingsComparison,
  computeVisibleSeriesReturn,
  rankHoldingsByRangeReturn,
} from '../holdingsComparison';
import type { PortfolioClient } from '../types';

function makeTestClient(): PortfolioClient {
  return {
    version: 70,
    baseCurrency: 'EUR',
    accounts: [{ uuid: 'acc-1', name: 'Cash', currencyCode: 'EUR', isRetired: false }],
    portfolios: [
      {
        uuid: 'port-1',
        name: 'Depot',
        referenceAccountUuid: 'acc-1',
        isRetired: false,
      },
    ],
    securities: [
      {
        uuid: 'sec-a',
        name: 'Alpha AG',
        currencyCode: 'EUR',
        tickerSymbol: 'ALP',
        isRetired: false,
        prices: [
          { date: '2025-01-02', epochDay: isoToEpochDay('2025-01-02'), close: 100 },
          { date: '2025-06-01', epochDay: isoToEpochDay('2025-06-01'), close: 120 },
          { date: '2025-12-01', epochDay: isoToEpochDay('2025-12-01'), close: 150 },
        ],
      },
      {
        uuid: 'sec-b',
        name: 'Beta IPO Corp',
        currencyCode: 'EUR',
        tickerSymbol: 'BET',
        isRetired: false,
        prices: [
          // Starts late (> 7 days after 2025-01-02)
          { date: '2025-06-01', epochDay: isoToEpochDay('2025-06-01'), close: 200 },
          { date: '2025-12-01', epochDay: isoToEpochDay('2025-12-01'), close: 180 },
        ],
      },
    ],
    transactions: [
      {
        uuid: 't1',
        type: 'DEPOSIT',
        date: '2025-01-02',
        timestamp: Date.parse('2025-01-02'),
        amount: 5000,
        currencyCode: 'EUR',
        shares: 0,
        accountUuid: 'acc-1',
        units: [],
      },
      {
        uuid: 't2',
        type: 'PURCHASE',
        date: '2025-01-02',
        timestamp: Date.parse('2025-01-02'),
        amount: 1000,
        currencyCode: 'EUR',
        shares: 10,
        portfolioUuid: 'port-1',
        accountUuid: 'acc-1',
        securityUuid: 'sec-a',
        units: [],
      },
      {
        uuid: 't3',
        type: 'PURCHASE',
        date: '2025-06-01',
        timestamp: Date.parse('2025-06-01'),
        amount: 2000,
        currencyCode: 'EUR',
        shares: 10,
        portfolioUuid: 'port-1',
        accountUuid: 'acc-1',
        securityUuid: 'sec-b',
        units: [],
      },
    ],
    taxonomies: [],
    watchlists: [],
    dashboards: [],
    properties: {},
  };
}

describe('Depot Single & Multi-Stock Comparison Engine', () => {
  it('supports single-stock absolute price mode with FIFO avg buy price', () => {
    const snap = buildPortfolioSnapshot(makeTestClient());
    const res = buildHoldingsComparison(snap, ['sec-a'], 'ALL', 'price', false);

    expect(res.mode).toBe('price');
    expect(res.series).toHaveLength(1);
    expect(res.series[0].fifoAvgBuyPrice).toBeCloseTo(100, 2);
    expect(res.series[0].periodReturnPct).toBeCloseTo(50, 2);
    expect(res.rows[0]['sec-a']).toBeCloseTo(100, 2);
    expect(res.rows[res.rows.length - 1]['sec-a']).toBeCloseTo(150, 2);
  });

  it('auto-switches to indexed % mode for 2+ stocks, flags late starts, and computes zoomed returns', () => {
    const snap = buildPortfolioSnapshot(makeTestClient());
    // Even if 'price' was requested, 2+ stocks MUST normalize to indexed %
    const res = buildHoldingsComparison(snap, ['sec-a', 'sec-b'], 'ALL', 'price', true);

    expect(res.mode).toBe('indexed');
    expect(res.series).toHaveLength(2);

    const alpha = res.series.find((s) => s.uuid === 'sec-a')!;
    const beta = res.series.find((s) => s.uuid === 'sec-b')!;

    expect(alpha.lateStartLabel).toBeNull();
    expect(alpha.periodReturnPct).toBeCloseTo(50, 2);
    expect(beta.lateStartLabel).toBe('06/25');
    expect(beta.periodReturnPct).toBeCloseTo(-10, 2);

    // Alpha starts at 0%, ends at +50%; Beta starts at 0% on 2025-06-01, ends at -10%
    const firstRow = res.rows[0];
    const lastRow = res.rows[res.rows.length - 1];
    expect(firstRow['sec-a']).toBeCloseTo(0, 2);
    expect(firstRow['sec-b']).toBeUndefined();
    expect(lastRow['sec-a']).toBeCloseTo(50, 2);
    expect(lastRow['sec-b']).toBeCloseTo(-10, 2);
    expect(typeof lastRow[PORTFOLIO_SERIES_KEY]).toBe('number');

    // Zoomed sub-window (June -> Dec): Alpha went 120 -> 150 = +25%
    const zoomedSlice = res.rows.filter((r) => r.date >= '2025-06-01');
    const alphaZoomedRet = computeVisibleSeriesReturn(zoomedSlice, 'sec-a', 'indexed');
    expect(alphaZoomedRet).toBeCloseTo(25, 1);

    // Preset ranking over '6M' (June -> Dec): Alpha +25% beats Beta -10%
    const ranked6m = rankHoldingsByRangeReturn(snap, snap.holdings, '6M');
    expect(ranked6m).toHaveLength(2);
    expect(ranked6m[0].holding.security.uuid).toBe('sec-a');
    expect(ranked6m[0].returnPct).toBeCloseTo(25, 1);
    expect(ranked6m[1].holding.security.uuid).toBe('sec-b');
    expect(ranked6m[1].returnPct).toBeCloseTo(-10, 1);
  });
});
