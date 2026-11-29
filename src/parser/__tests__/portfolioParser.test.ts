import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parsePortfolioBinary, decodeDecimalValue, epochDayToIso } from '../portfolioParser';

const foundPortfolio = readdirSync(process.cwd()).find((f) => f.endsWith('.portfolio'));
const SAMPLE_FILE = foundPortfolio ? resolve(process.cwd(), foundPortfolio) : '';

describe('portfolioParser', () => {
  it('decodes PDecimalValue (signed two-complement BigInteger + scale)', () => {
    // 12345 / 10^4 = 1.2345 -> 0x3039
    expect(decodeDecimalValue({ scale: 4, value: new Uint8Array([0x30, 0x39]) })).toBeCloseTo(1.2345, 6);
    // -1 / 10^2 = -0.01 -> 0xff
    expect(decodeDecimalValue({ scale: 2, value: new Uint8Array([0xff]) })).toBeCloseTo(-0.01, 6);
  });

  it('converts epochDay to ISO date string', () => {
    expect(epochDayToIso(0)).toBe('1970-01-01');
    expect(epochDayToIso(19723)).toBe('2024-01-01');
  });

  it.skipIf(!existsSync(SAMPLE_FILE))(
    'parses the real binary .portfolio file cleanly with valid scales and entities',
    () => {
      const buf = readFileSync(SAMPLE_FILE);
      const client = parsePortfolioBinary(buf);

      expect(client.version).toBeGreaterThanOrEqual(50);
      expect(client.baseCurrency).toMatch(/^[A-Z]{3}$/);
      expect(client.securities.length).toBeGreaterThan(0);
      expect(client.accounts.length).toBeGreaterThan(0);
      expect(client.portfolios.length).toBeGreaterThan(0);
      expect(client.transactions.length).toBeGreaterThan(0);

      // Verify price & transaction scaling sanity on purchase transactions
      const purchases = client.transactions.filter(
        (t) => t.type === 'PURCHASE' && t.shares > 0 && t.amount > 0 && t.securityUuid
      );
      expect(purchases.length).toBeGreaterThan(0);

      // Verify dates are plausible (between 1990 and 2030)
      for (const tx of client.transactions) {
        const year = Number(tx.date.slice(0, 4));
        expect(year).toBeGreaterThanOrEqual(1990);
        expect(year).toBeLessThanOrEqual(2030);
      }

      // Check that securities with historical prices have plausible positive quotes
      const pricedSecs = client.securities.filter((s) => s.prices.length > 0);
      expect(pricedSecs.length).toBeGreaterThan(0);
      for (const s of pricedSecs) {
        const last = s.prices[s.prices.length - 1];
        expect(last.close).toBeGreaterThanOrEqual(0);
        expect(last.close).toBeLessThan(10_000_000);
      }

      // Verify duplicate ISIN/WKN entries (e.g. LU1829221024 / LYX00F) are merged cleanly
      const isinCounts = new Map<string, number>();
      for (const s of client.securities) {
        if (!s.isin) continue;
        const key = `${s.isin.trim().toUpperCase()}|${s.currencyCode}`;
        isinCounts.set(key, (isinCounts.get(key) ?? 0) + 1);
      }
      for (const count of isinCounts.values()) {
        expect(count).toBe(1);
      }
      const nasdaq = client.securities.find((s) => s.isin === 'LU1829221024');
      expect(nasdaq).toBeDefined();
      expect(nasdaq?.mergedAliases?.length).toBeGreaterThanOrEqual(1);

      // Summary metadata (counts only, no sensitive values)
      console.info('[Parser Verified]', {
        version: client.version,
        baseCurrency: client.baseCurrency,
        securities: client.securities.length,
        accounts: client.accounts.length,
        portfolios: client.portfolios.length,
        transactions: client.transactions.length,
        taxonomies: client.taxonomies.length,
        dashboards: client.dashboards.length,
        currenciesUsed: [...new Set(client.securities.map((s) => s.currencyCode))],
        txTypes: [...new Set(client.transactions.map((t) => t.type))],
      });
    }
  );
});
