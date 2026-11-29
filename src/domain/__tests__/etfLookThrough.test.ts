import { describe, expect, it } from 'vitest';
import {
  isSyntheticSwapHoldingName,
  mapExtraEtfPayload,
  mergeSwapWithPhysicalTwin,
  resolvePhysicalTwinIsin,
  type LiveEtfData,
} from '../etfDataMapper';
import { computeLookThroughReport } from '../lookthrough';
import type { SecurityHolding } from '../types';

describe('Swap ETF physical twin resolution & Look-Through sanitization', () => {
  it('detects synthetic TRS/Swap holding lines accurately', () => {
    expect(isSyntheticSwapHoldingName('TRS MSCI ACWI NR USD')).toBe(true);
    expect(isSyntheticSwapHoldingName('TRS NASDAQ 100 NR USD')).toBe(true);
    expect(isSyntheticSwapHoldingName('TRS MSCI World/Health Care NR USD')).toBe(true);
    expect(isSyntheticSwapHoldingName('TRS MSCI World/Information Tech NR USD')).toBe(true);
    expect(isSyntheticSwapHoldingName('Total Return Swap S&P 500')).toBe(true);
    expect(isSyntheticSwapHoldingName('Taiwan Semiconductor Manufacturing')).toBe(false);
    expect(isSyntheticSwapHoldingName('Apple Inc.')).toBe(false);
    expect(isSyntheticSwapHoldingName('Nvidia Corp')).toBe(false);
  });

  it('maps all swap ETF indices to their 100% physical UCITS twin ISINs', () => {
    expect(resolvePhysicalTwinIsin('MSCI All Country World (ACWI)', 'TRS MSCI ACWI NR USD')).toBe(
      'IE00B6R52259'
    );
    expect(resolvePhysicalTwinIsin('NASDAQ 100', 'TRS NASDAQ 100 NR USD')).toBe('IE00B53SZB19');
    expect(resolvePhysicalTwinIsin('', 'TRS MSCI World/Health Care NR USD')).toBe('IE00BM67HK77');
    expect(resolvePhysicalTwinIsin('', 'TRS MSCI World/Information Tech NR USD')).toBe(
      'IE00BM67HT60'
    );
  });

  it('filters TRS items and Unknown currency on swap payloads and merges cleanly with physical twin', () => {
    const swap = mapExtraEtfPayload('LU1829221024', {
      fondname: 'Amundi Core Nasdaq-100 Swap UCITS ETF (Acc)',
      index_name: 'NASDAQ 100',
      ter: 0.22,
      portfolio_breakdown: {
        asset_allocation_stock: 100,
        items: [{ name: 'TRS NASDAQ 100 NR USD', weight: 100, isin: '' }],
        currency_allocations: [{ name: 'Unbekannt', value: 100, code: 'Unbekannt' }],
        country_stocks_exposure_list: [{ code: 'US', value: 96.5 }],
        global_stock_exposure_list: [{ code: 'technology', value: 51.0 }],
        index_date_last_update: '2026-11-25',
      },
    });

    expect(swap).not.toBeNull();
    expect(swap!.isSyntheticSwap).toBe(true);
    expect(swap!.topHoldings).toEqual([]);
    expect(swap!.currencies).toEqual({});
    expect(swap!.physicalTwinIsin).toBe('IE00B53SZB19');

    const twin = mapExtraEtfPayload('IE00B53SZB19', {
      fondname: 'iShares Nasdaq 100 UCITS ETF',
      ter: 0.33,
      portfolio_breakdown: {
        asset_allocation_stock: 100,
        items: [
          { name: 'NVIDIA CORP', weight: 9.2, isin: 'US67066G1040' },
          { name: 'APPLE INC', weight: 8.8, isin: 'US0378331005' },
        ],
        currency_allocations: [{ code: 'USD', value: 100 }],
        country_stocks_exposure_list: [{ code: 'US', value: 97 }],
        global_stock_exposure_list: [{ code: 'technology', value: 52 }],
        index_date_last_update: '2026-11-26',
      },
    });

    const merged = mergeSwapWithPhysicalTwin(swap!, twin!);
    expect(merged.isin).toBe('LU1829221024');
    expect(merged.terPct).toBe(0.22); // preserves user's real ETF TER
    expect(merged.resolvedViaTwinIsin).toBe('IE00B53SZB19');
    expect(merged.currencies.USD).toBeCloseTo(1, 3);
    expect(merged.topHoldings.length).toBe(2);
    expect(merged.topHoldings[0].name).toBe('NVIDIA CORP');
  });

  it('sanitizes stale IndexedDB liveCache containing TRS entries automatically', () => {
    const holding: SecurityHolding = {
      security: {
        uuid: 'h-swap-1',
        name: 'MUL-LYX.MSCI A.C.W.UC.ETF',
        currencyCode: 'EUR',
        isin: 'LU1829220216',
        isRetired: false,
        prices: [],
      },
      shares: 100,
      currentPrice: 450,
      currentPriceInBase: 450,
      marketValue: 45000,
      costBasis: 30000,
      avgBuyPrice: 300,
      unrealizedGain: 15000,
      unrealizedGainPct: 50,
      realizedGain: 0,
      dividendsReceived: 0,
      feesPaid: 0,
      taxesPaid: 0,
      xirrPct: 10,
      xirrExDivPct: 8,
      weightPct: 100,
      dayChangePct: null,
      dayChangeValue: null,
    };

    const staleCache: Record<string, LiveEtfData> = {
      LU1829220216: {
        isin: 'LU1829220216',
        name: 'Amundi MSCI ACWI',
        updatedAt: '2026-11-25',
        fetchedAt: Date.now(),
        terPct: 0.45,
        assetClass: { 'Aktien (ETFs)': 1 },
        regions: { 'USA / Nordamerika': 0.64, Europa: 0.15, 'Schwellenländer (EM)': 0.11 },
        currencies: { Sonstige: 1 }, // old bogus "Unbekannt" mapping
        sectors: { 'IT & Technologie': 0.25 },
        topHoldings: [{ isin: '', name: 'TRS MSCI ACWI NR USD', weight: 1 }],
      },
    };

    const report = computeLookThroughReport([holding], [], {}, staleCache);
    expect(report.overlaps.some((o) => o.company.includes('TRS'))).toBe(false);
    expect(report.overlaps.some((o) => o.company === 'Nvidia')).toBe(true);
    expect(report.overlaps.some((o) => o.company.includes('TSMC'))).toBe(true);
    // Bogus "Sonstige: 100%" replaced cleanly by real USD/EUR currency fallback
    const usdSlice = report.currencies.find((c) => c.name === 'USD');
    expect(usdSlice && usdSlice.pct > 50).toBe(true);
  });

  it('classifies EURO STOXX 50 with ~8.5% ASML and preserves non-Top-10 holdings like ASML in live World ETF cache', () => {
    const euroStoxx50: SecurityHolding = {
      security: {
        uuid: 'h-es50',
        name: 'iShares Core EURO STOXX 50 UCITS ETF',
        currencyCode: 'EUR',
        isin: 'IE00B53L3W79',
        isRetired: false,
        prices: [],
      },
      shares: 100,
      currentPrice: 200,
      currentPriceInBase: 200,
      marketValue: 20000,
      costBasis: 15000,
      avgBuyPrice: 150,
      unrealizedGain: 5000,
      unrealizedGainPct: 33.3,
      realizedGain: 0,
      dividendsReceived: 0,
      feesPaid: 0,
      taxesPaid: 0,
      xirrPct: 10,
      xirrExDivPct: 10,
      weightPct: 50,
      dayChangePct: null,
      dayChangeValue: null,
    };

    const msciWorld: SecurityHolding = {
      ...euroStoxx50,
      security: {
        uuid: 'h-world',
        name: 'iShares Core MSCI World UCITS ETF',
        currencyCode: 'EUR',
        isin: 'IE00B4L5Y983',
        isRetired: false,
        prices: [],
      },
      marketValue: 20000,
    };

    // Simulate liveCache for MSCI World containing ONLY Top 10 US mega-caps (no ASML in Top 10)
    const liveCache: Record<string, LiveEtfData> = {
      IE00B4L5Y983: {
        isin: 'IE00B4L5Y983',
        name: 'iShares Core MSCI World',
        updatedAt: '2026-11-28',
        fetchedAt: Date.now(),
        terPct: 0.2,
        assetClass: { 'Aktien (ETFs)': 1 },
        regions: { 'USA / Nordamerika': 0.72, Europa: 0.16, Japan: 0.06, 'Pazifik / Sonstige': 0.06 },
        currencies: { USD: 0.72, EUR: 0.1, JPY: 0.06, GBP: 0.04, CHF: 0.03, Sonstige: 0.05 },
        sectors: { 'IT & Technologie': 0.26, Finanzen: 0.16 },
        topHoldings: [
          { isin: 'US67066G1040', name: 'NVIDIA CORP', weight: 0.055 },
          { isin: 'US0378331005', name: 'APPLE INC', weight: 0.049 },
          { isin: 'US5949181045', name: 'MICROSOFT CORP', weight: 0.045 },
          { isin: 'US0231351067', name: 'AMAZON.COM INC', weight: 0.03 },
          { isin: 'US02079K1079', name: 'ALPHABET INC', weight: 0.028 },
          { isin: 'US30303M1027', name: 'META PLATFORMS', weight: 0.021 },
          { isin: 'US11135F1012', name: 'BROADCOM INC', weight: 0.018 },
          { isin: 'US88160R1014', name: 'TESLA INC', weight: 0.014 },
          { isin: 'US5324571083', name: 'ELI LILLY', weight: 0.011 },
          { isin: 'US46625H1005', name: 'JPMORGAN CHASE', weight: 0.01 },
        ],
      },
    };

    const report = computeLookThroughReport([euroStoxx50, msciWorld], [], {}, liveCache);
    const asml = report.overlaps.find((o) => o.company === 'ASML');
    expect(asml).toBeDefined();
    // 8.5% of 20k (= 1700€) + 0.5% of 20k (= 100€) = 1800€ = 4.5% of 40k!
    expect(asml!.indirectPct).toBeCloseTo(4.5, 1);
    expect(asml!.sources.length).toBe(2);
    expect(resolvePhysicalTwinIsin('EURO STOXX 50 NR EUR', '')).toBe('IE00B53L3W79');
  });
});
