import { describe, expect, it } from 'vitest';
import {
  isoToEpochDay,
  lastWeekdayIso,
  parseExtraEtfChartPayload,
  parseFlexibleNumber,
  parseIngChartPayload,
  parseTradegatePayload,
  parseYahooChartPayload,
  prevWeekdayIso,
} from '../quoteMapper';
import { applyLiveQuotesToPortfolio, type LiveQuoteOverlay } from '../quoteUpdater';
import type { PortfolioClient } from '../types';

describe('quoteMapper & quoteUpdater', () => {
  it('parses German and English numbers cleanly', () => {
    expect(parseFlexibleNumber('464,40')).toBeCloseTo(464.4, 4);
    expect(parseFlexibleNumber('1.234,56')).toBeCloseTo(1234.56, 4);
    expect(parseFlexibleNumber(43.712)).toBeCloseTo(43.712, 4);
    expect(parseFlexibleNumber('0')).toBeNull();
    expect(parseFlexibleNumber('')).toBeNull();
  });

  it('handles weekend weekday clamping accurately', () => {
    // 2026-11-29 is a Sunday
    expect(lastWeekdayIso('2026-11-29')).toBe('2026-11-27');
    expect(prevWeekdayIso('2026-11-27')).toBe('2026-11-26');
    // Monday -> previous weekday is Friday
    expect(prevWeekdayIso('2026-11-30')).toBe('2026-11-27');
  });

  it('parses Tradegate BSX stock & ETF payloads', () => {
    const stock = parseTradegatePayload('DE0008404005', {
      bid: '463,10',
      ask: '464,50',
      last: '464,40',
      close: 459.1,
      delta: 1.15,
    });
    expect(stock).not.toBeNull();
    expect(stock!.last).toBeCloseTo(464.4, 4);
    expect(stock!.previousClose).toBeCloseTo(459.1, 4);
    expect(stock!.deltaPct).toBeCloseTo(1.15, 4);

    const etf = parseTradegatePayload('IE00BKM4GZ66', {
      bid: 43.533,
      last: 43.712,
      close: 42.497,
      delta: 2.86,
    });
    expect(etf).not.toBeNull();
    expect(etf!.last).toBeCloseTo(43.712, 4);
  });

  it('parses Yahoo Finance v8 chart payloads', () => {
    const mapped = parseYahooChartPayload('ALV.DE', {
      chart: {
        result: [
          {
            meta: {
              currency: 'EUR',
              gmtoffset: 3600,
              regularMarketPrice: 463.4,
              regularMarketTime: 1795797519, // 2026-11-27 CET
              chartPreviousClose: 451.8,
            },
            timestamp: [1795680000, 1795766400],
            indicators: {
              quote: [{ close: [459.4, 463.4] }],
            },
          },
        ],
      },
    });
    expect(mapped).not.toBeNull();
    expect(mapped!.currency).toBe('EUR');
    expect(mapped!.regularMarketPrice).toBeCloseTo(463.4, 4);
    expect(mapped!.prices.length).toBeGreaterThanOrEqual(2);
  });

  it('parses ING-DiBa EUR historical chart payload with accurate Europe/Berlin dates', () => {
    const mapped = parseIngChartPayload('DE0008404005', {
      instruments: [
        {
          isin: 'DE0008404005',
          data: [
            [1701039600000, 231.1], // 2023-11-27 00:00 CET
            [1795734000000, 464.4], // 2026-11-27 00:00 CET
          ],
        },
      ],
    });
    expect(mapped).not.toBeNull();
    expect(mapped!.provider).toBe('ing');
    expect(mapped!.currency).toBe('EUR');
    expect(mapped!.prices[0]).toEqual({ date: '2023-11-27', close: 231.1 });
    expect(mapped!.prices[1]).toEqual({ date: '2026-11-27', close: 464.4 });
    expect(mapped!.regularMarketDate).toBe('2026-11-27');
  });

  it('parses extraETF historical chart payload', () => {
    const mapped = parseExtraEtfChartPayload('IE00BKM4GZ66', {
      results: {
        currency: 'EUR',
        price: [
          { date: '2025-01-01', value: 32.74 },
          { date: '2026-11-27', value: 43.5 },
        ],
      },
    });
    expect(mapped).not.toBeNull();
    expect(mapped!.provider).toBe('extraetf');
    expect(mapped!.prices.length).toBe(2);
    expect(mapped!.regularMarketPrice).toBeCloseTo(43.5, 4);
  });

  it('merges live quote overlay without mutating base portfolio', () => {
    const base: PortfolioClient = {
      version: 70,
      baseCurrency: 'EUR',
      securities: [
        {
          uuid: 'sec-1',
          name: 'Test ETF',
          currencyCode: 'EUR',
          isin: 'IE00BKM4GZ66',
          tickerSymbol: 'IS3N.DE',
          isRetired: false,
          prices: [
            { epochDay: isoToEpochDay('2026-11-25'), date: '2026-11-25', close: 42.0 },
            { epochDay: isoToEpochDay('2026-11-26'), date: '2026-11-26', close: 42.5 },
          ],
          latest: { epochDay: isoToEpochDay('2026-11-26'), date: '2026-11-26', close: 42.5 },
        },
      ],
      accounts: [],
      portfolios: [],
      transactions: [],
      taxonomies: [],
      watchlists: [],
      dashboards: [],
      properties: {},
    };

    const overlay: LiveQuoteOverlay = {
      updatedAt: Date.now(),
      fileFingerprint: 'test',
      entries: {
        'sec-1': {
          securityUuid: 'sec-1',
          prices: [
            { epochDay: isoToEpochDay('2026-11-27'), date: '2026-11-27', close: 43.71 },
          ],
          latest: { epochDay: isoToEpochDay('2026-11-27'), date: '2026-11-27', close: 43.71 },
          source: 'tradegate',
          fetchedAt: Date.now(),
        },
      },
      stats: {
        totalTargets: 1,
        updated: 1,
        skipped: 0,
        sources: { ing: 0, yahoo: 0, extraetf: 0, tradegate: 1, coingecko: 0 },
        skippedNames: [],
      },
    };

    const merged = applyLiveQuotesToPortfolio(base, overlay);
    expect(merged.securities[0].prices.length).toBe(3);
    expect(merged.securities[0].latest?.close).toBeCloseTo(43.71, 4);
    // Base remains untouched
    expect(base.securities[0].prices.length).toBe(2);
    expect(base.securities[0].latest?.close).toBeCloseTo(42.5, 4);
  });
});
