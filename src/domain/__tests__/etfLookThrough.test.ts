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
});
