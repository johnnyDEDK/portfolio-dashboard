import { unzipSync } from 'fflate';
import { getPClientType } from './clientProto';
import { parsePortfolioXml } from './xmlParser';
import type {
  Account,
  HistoricalPrice,
  Portfolio,
  PortfolioClient,
  Security,
  Taxonomy,
  TaxonomyAssignment,
  TaxonomyClassification,
  Transaction,
  TransactionType,
  TransactionUnit,
  TransactionUnitType,
  Watchlist,
  PPDashboard,
} from '../domain/types';

/** Portfolio Performance binary protobuf signature (6 ASCII bytes) */
const BINARY_MAGIC = 'PPPBV1';

/** Portfolio Performance fixed-point scaling constants (from Values.java) */
export const AMOUNT_SCALE = 100; // Values.Amount: 2 decimals
export const SHARE_SCALE = 100_000_000; // Values.Share: 8 decimals
export const QUOTE_SCALE = 100_000_000; // Values.Quote: 8 decimals
export const WEIGHT_SCALE = 10_000; // Taxonomy weights: 10000 = 100%

const MS_PER_DAY = 86_400_000;

interface RawDecimalValue {
  scale?: number;
  precision?: number;
  value?: Uint8Array;
}

interface RawTimestamp {
  seconds?: number | { toNumber(): number };
  nanos?: number;
}

function toNum(v: unknown): number {
  if (v == null) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Number(v);
  if (typeof v === 'object' && 'toNumber' in v && typeof (v as { toNumber: unknown }).toNumber === 'function') {
    return (v as { toNumber(): number }).toNumber();
  }
  return Number(v);
}

/**
 * Decodes Java BigDecimal serialized as PDecimalValue (two's complement big-endian BigInteger + scale).
 */
export function decodeDecimalValue(dec?: RawDecimalValue | null): number | null {
  if (!dec || !dec.value || dec.value.length === 0) return null;
  const bytes = dec.value;
  let unscaled = 0n;
  for (let i = 0; i < bytes.length; i++) {
    unscaled = (unscaled << 8n) | BigInt(bytes[i]);
  }
  if (bytes[0] & 0x80) {
    unscaled -= 1n << BigInt(bytes.length * 8);
  }
  const scale = dec.scale ?? 0;
  return Number(unscaled) / Math.pow(10, scale);
}

/** Converts epoch day (days since 1970-01-01) to ISO YYYY-MM-DD (UTC). */
export function epochDayToIso(epochDay: number): string {
  const d = new Date(epochDay * MS_PER_DAY);
  return d.toISOString().slice(0, 10);
}

/** Converts google.protobuf.Timestamp to ISO YYYY-MM-DD and epoch milliseconds. */
function timestampToDateInfo(ts?: RawTimestamp | null): { date: string; timestamp: number } {
  if (!ts) return { date: '1970-01-01', timestamp: 0 };
  const secs = toNum(ts.seconds);
  const ms = secs * 1000;
  const iso = new Date(ms).toISOString().slice(0, 10);
  return { date: iso, timestamp: ms };
}

const TX_TYPE_MAP: Record<number, TransactionType> = {
  0: 'PURCHASE',
  1: 'SALE',
  2: 'INBOUND_DELIVERY',
  3: 'OUTBOUND_DELIVERY',
  4: 'SECURITY_TRANSFER',
  5: 'CASH_TRANSFER',
  6: 'DEPOSIT',
  7: 'REMOVAL',
  8: 'DIVIDEND',
  9: 'INTEREST',
  10: 'INTEREST_CHARGE',
  11: 'TAX',
  12: 'TAX_REFUND',
  13: 'FEE',
  14: 'FEE_REFUND',
};

const UNIT_TYPE_MAP: Record<number, TransactionUnitType> = {
  0: 'GROSS_VALUE',
  1: 'TAX',
  2: 'FEE',
};

function unwrapPortfolioBytes(rawBytes: Uint8Array): Uint8Array {
  // Check if ZIP archive (PK\x03\x04)
  if (
    rawBytes.length >= 4 &&
    rawBytes[0] === 0x50 &&
    rawBytes[1] === 0x4b &&
    rawBytes[2] === 0x03 &&
    rawBytes[3] === 0x04
  ) {
    const entries = unzipSync(rawBytes);
    const dataEntry =
      entries['data.portfolio'] ??
      entries['data.xml'] ??
      Object.entries(entries).find(([name]) => name.endsWith('.portfolio') || name.endsWith('.xml'))?.[1] ??
      Object.values(entries)[0];

    if (!dataEntry) {
      throw new Error('ZIP-Archiv enthält keine Portfolio-Performance-Datei (.portfolio oder .xml).');
    }
    return dataEntry;
  }

  return rawBytes;
}

function isXmlPayload(payload: Uint8Array): boolean {
  let offset = 0;
  // Skip UTF-8 BOM (EF BB BF)
  if (payload.length >= 3 && payload[0] === 0xef && payload[1] === 0xbb && payload[2] === 0xbf) {
    offset = 3;
  }
  // Skip ASCII whitespace
  while (
    offset < payload.length &&
    (payload[offset] === 0x20 ||
      payload[offset] === 0x09 ||
      payload[offset] === 0x0a ||
      payload[offset] === 0x0d)
  ) {
    offset++;
  }
  const head = new TextDecoder('ascii').decode(payload.subarray(offset, offset + 16));
  return head.startsWith('<?xml') || head.startsWith('<client');
}

/**
 * Parses a Portfolio Performance file — supports BOTH:
 *  - Binary `.portfolio` (ZIP or raw PPPBV1 Protobuf)
 *  - XML `.xml` (plain or ZIP-compressed, both XPath-relative and ID-based XStream formats)
 * into a clean, normalized, deduplicated `PortfolioClient` object.
 */
export function parsePortfolioBinary(input: ArrayBuffer | Uint8Array): PortfolioClient {
  const rawBytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const payload = unwrapPortfolioBytes(rawBytes);

  if (payload.length < BINARY_MAGIC.length) {
    throw new Error('Datei ist zu kurz für eine gültige Portfolio-Performance-Datei.');
  }

  // Auto-detect XML format (plain or ZIP-compressed XML)
  if (isXmlPayload(payload)) {
    const xmlText = new TextDecoder('utf-8').decode(payload);
    return deduplicateSecurities(parsePortfolioXml(xmlText));
  }

  const magic = new TextDecoder('ascii').decode(payload.subarray(0, BINARY_MAGIC.length));
  if (magic !== BINARY_MAGIC) {
    if (magic.startsWith('PP')) {
      throw new Error(
        'Diese Datei scheint passwortverschlüsselt zu sein. Bitte speichere sie in Portfolio Performance unverschlüsselt (.xml oder .portfolio Binärformat).'
      );
    }
    throw new Error(
      `Unbekanntes Dateiformat ("${magic}"). Unterstützt werden Portfolio Performance .xml- und unverschlüsselte .portfolio-Dateien.`
    );
  }

  const protoBytes = payload.subarray(BINARY_MAGIC.length);
  const PClient = getPClientType();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const decoded: any = PClient.decode(protoBytes);

  const baseCurrency: string = decoded.baseCurrency || 'EUR';

  const securities: Security[] = (decoded.securities ?? []).map(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (s: any): Security => {
      const prices: HistoricalPrice[] = (s.prices ?? [])
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .map((p: any) => {
          const day = toNum(p.date);
          return {
            epochDay: day,
            date: epochDayToIso(day),
            close: toNum(p.close) / QUOTE_SCALE,
          };
        })
        .sort((a: HistoricalPrice, b: HistoricalPrice) => a.epochDay - b.epochDay);

      let latest: HistoricalPrice | undefined;
      const lastHist = prices.length > 0 ? prices[prices.length - 1] : undefined;
      if (s.latest && toNum(s.latest.close) > 0) {
        const day = toNum(s.latest.date);
        const latestQuote: HistoricalPrice = {
          epochDay: day,
          date: epochDayToIso(day),
          close: toNum(s.latest.close) / QUOTE_SCALE,
        };
        // Only prefer `latest` if it is at least as recent as the newest historical price
        latest = !lastHist || latestQuote.epochDay >= lastHist.epochDay ? latestQuote : lastHist;
      } else if (lastHist) {
        latest = lastHist;
      }

      // Extract optional CoinGecko coin ID from PP `properties` (`FEED` -> `COINGECKOCOINID`)
      let coinGeckoId: string | undefined;
      for (const prop of s.properties ?? []) {
        if (prop?.key === 'FEED' && prop?.value?.map?.entries) {
          for (const entry of prop.value.map.entries) {
            if (entry?.key === 'COINGECKOCOINID' && entry?.value?.string) {
              coinGeckoId = String(entry.value.string).trim();
            }
          }
        }
      }

      return {
        uuid: s.uuid ?? '',
        name: s.name ?? 'Unbenannt',
        currencyCode: s.currencyCode || baseCurrency,
        targetCurrencyCode: s.targetCurrencyCode || undefined,
        isin: s.isin || undefined,
        tickerSymbol: s.tickerSymbol || undefined,
        wkn: s.wkn || undefined,
        feed: s.feed || undefined,
        coinGeckoId,
        note: s.note || undefined,
        isRetired: Boolean(s.isRetired),
        prices,
        latest,
      };
    }
  );

  const accounts: Account[] = (decoded.accounts ?? []).map(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (a: any): Account => ({
      uuid: a.uuid ?? '',
      name: a.name ?? 'Konto',
      currencyCode: a.currencyCode || baseCurrency,
      note: a.note || undefined,
      isRetired: Boolean(a.isRetired),
    })
  );

  const portfolios: Portfolio[] = (decoded.portfolios ?? []).map(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (p: any): Portfolio => ({
      uuid: p.uuid ?? '',
      name: p.name ?? 'Depot',
      note: p.note || undefined,
      isRetired: Boolean(p.isRetired),
      referenceAccountUuid: p.referenceAccount || undefined,
    })
  );

  const transactions: Transaction[] = (decoded.transactions ?? [])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((t: any): Transaction => {
      const { date, timestamp } = timestampToDateInfo(t.date);
      const units: TransactionUnit[] = (t.units ?? []).map(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (u: any): TransactionUnit => ({
          type: UNIT_TYPE_MAP[toNum(u.type)] ?? 'GROSS_VALUE',
          amount: toNum(u.amount) / AMOUNT_SCALE,
          currencyCode: u.currencyCode || t.currencyCode || baseCurrency,
          fxAmount: u.fxAmount != null ? toNum(u.fxAmount) / AMOUNT_SCALE : undefined,
          fxCurrencyCode: u.fxCurrencyCode || undefined,
          fxRateToBase: decodeDecimalValue(u.fxRateToBase) ?? undefined,
        })
      );

      return {
        uuid: t.uuid ?? '',
        type: TX_TYPE_MAP[toNum(t.type)] ?? 'DEPOSIT',
        accountUuid: t.account || undefined,
        portfolioUuid: t.portfolio || undefined,
        otherAccountUuid: t.otherAccount || undefined,
        otherPortfolioUuid: t.otherPortfolio || undefined,
        otherUuid: t.otherUuid || undefined,
        date,
        timestamp,
        currencyCode: t.currencyCode || baseCurrency,
        amount: toNum(t.amount) / AMOUNT_SCALE,
        shares: t.shares != null ? toNum(t.shares) / SHARE_SCALE : 0,
        note: t.note || undefined,
        securityUuid: t.security || undefined,
        units,
        source: t.source || undefined,
      };
    })
    .sort((a: Transaction, b: Transaction) => a.timestamp - b.timestamp);

  const taxonomies: Taxonomy[] = (decoded.taxonomies ?? []).map(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (tx: any): Taxonomy => ({
      id: tx.id ?? '',
      name: tx.name ?? 'Taxonomie',
      dimensions: tx.dimensions ?? [],
      classifications: (tx.classifications ?? []).map(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c: any): TaxonomyClassification => ({
          id: c.id ?? '',
          parentId: c.parentId || undefined,
          name: c.name ?? 'Kategorie',
          note: c.note || undefined,
          color: c.color || '#6366f1',
          weight: toNum(c.weight) / WEIGHT_SCALE,
          rank: toNum(c.rank),
          assignments: (c.assignments ?? []).map(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (a: any): TaxonomyAssignment => ({
              investmentVehicleUuid: a.investmentVehicle ?? '',
              weight: toNum(a.weight) / WEIGHT_SCALE,
              rank: toNum(a.rank),
            })
          ),
        })
      ),
    })
  );

  const watchlists: Watchlist[] = (decoded.watchlists ?? []).map(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (w: any): Watchlist => ({
      name: w.name ?? 'Watchlist',
      securityUuids: w.securities ?? [],
    })
  );

  const dashboards: PPDashboard[] = (decoded.dashboards ?? []).map(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (d: any): PPDashboard => ({
      id: d.id ?? d.name ?? '',
      name: d.name ?? 'Dashboard',
      columns: (d.columns ?? []).map(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (col: any) => ({
          weight: toNum(col.weight) || 1,
          widgets: (col.widgets ?? []).map(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (w: any) => ({
              type: w.type ?? '',
              label: w.label ?? '',
              configuration: w.configuration ?? {},
            })
          ),
        })
      ),
    })
  );

  const properties: Record<string, string> = decoded.properties ?? {};

  return deduplicateSecurities({
    version: toNum(decoded.version),
    baseCurrency,
    securities,
    accounts,
    portfolios,
    transactions,
    taxonomies,
    watchlists,
    dashboards,
    properties,
  });
}

/**
 * Merges duplicate `PSecurity` entries that share the same ISIN (or same WKN if ISIN is absent)
 * and the same currency — common in Portfolio Performance after broker switches or ETF renames.
 */
export function deduplicateSecurities(client: PortfolioClient): PortfolioClient {
  const byIsin = new Map<string, Security[]>();
  const byWkn = new Map<string, Security[]>();

  for (const s of client.securities) {
    const ccy = (s.currencyCode || client.baseCurrency).toUpperCase();
    const isin = s.isin?.trim().toUpperCase();
    const wkn = s.wkn?.trim().toUpperCase();
    if (isin) {
      const key = `${isin}|${ccy}`;
      const arr = byIsin.get(key) ?? [];
      arr.push(s);
      byIsin.set(key, arr);
    } else if (wkn) {
      const key = `${wkn}|${ccy}`;
      const arr = byWkn.get(key) ?? [];
      arr.push(s);
      byWkn.set(key, arr);
    }
  }

  // Also link WKN-only securities to an ISIN group with matching WKN + currency
  for (const [wknKey, wknList] of byWkn.entries()) {
    const [wkn, ccy] = wknKey.split('|');
    for (const isinGroup of byIsin.values()) {
      const sample = isinGroup[0];
      const sampleCcy = (sample.currencyCode || client.baseCurrency).toUpperCase();
      if (sampleCcy === ccy && sample.wkn?.trim().toUpperCase() === wkn) {
        isinGroup.push(...wknList);
        byWkn.delete(wknKey);
        break;
      }
    }
  }

  const groups: Security[][] = [
    ...[...byIsin.values()].filter((g) => g.length > 1),
    ...[...byWkn.values()].filter((g) => g.length > 1),
  ];

  if (groups.length === 0) return client;

  const uuidRemap = new Map<string, string>();
  const mergedByCanonicalUuid = new Map<string, Security>();
  const droppedUuids = new Set<string>();

  for (const group of groups) {
    // Pick canonical security: active preferred, then newest quote date, then most prices
    const sorted = [...group].sort((a, b) => {
      if (a.isRetired !== b.isRetired) return a.isRetired ? 1 : -1;
      const aDay = a.latest?.epochDay ?? a.prices[a.prices.length - 1]?.epochDay ?? 0;
      const bDay = b.latest?.epochDay ?? b.prices[b.prices.length - 1]?.epochDay ?? 0;
      if (aDay !== bDay) return bDay - aDay;
      return b.prices.length - a.prices.length;
    });

    const canonical = sorted[0];
    const priceByDay = new Map<number, HistoricalPrice>();
    // Fill from duplicates first, then overwrite with canonical prices so canonical wins on ties
    for (let i = sorted.length - 1; i >= 0; i--) {
      for (const p of sorted[i].prices) {
        priceByDay.set(p.epochDay, p);
      }
    }
    const mergedPrices = Array.from(priceByDay.values()).sort((a, b) => a.epochDay - b.epochDay);

    let bestLatest = canonical.latest;
    const aliases: string[] = [];
    let isin = canonical.isin;
    let wkn = canonical.wkn;
    let tickerSymbol = canonical.tickerSymbol;

    for (let i = 1; i < sorted.length; i++) {
      const dup = sorted[i];
      uuidRemap.set(dup.uuid, canonical.uuid);
      droppedUuids.add(dup.uuid);
      if (dup.name && dup.name !== canonical.name && !aliases.includes(dup.name)) {
        aliases.push(dup.name);
      }
      if (!isin && dup.isin) isin = dup.isin;
      if (!wkn && dup.wkn) wkn = dup.wkn;
      if (!tickerSymbol && dup.tickerSymbol) tickerSymbol = dup.tickerSymbol;
      if (!canonical.feed && dup.feed) canonical.feed = dup.feed;
      if (!canonical.coinGeckoId && dup.coinGeckoId) canonical.coinGeckoId = dup.coinGeckoId;
      if (dup.latest && (!bestLatest || dup.latest.epochDay > bestLatest.epochDay)) {
        bestLatest = dup.latest;
      }
    }

    const lastMerged = mergedPrices[mergedPrices.length - 1];
    if (lastMerged && (!bestLatest || lastMerged.epochDay >= bestLatest.epochDay)) {
      bestLatest = lastMerged;
    }

    mergedByCanonicalUuid.set(canonical.uuid, {
      ...canonical,
      isin,
      wkn,
      tickerSymbol,
      prices: mergedPrices,
      latest: bestLatest,
      mergedAliases: aliases.length > 0 ? aliases : undefined,
    });
  }

  const securities = client.securities
    .filter((s) => !droppedUuids.has(s.uuid))
    .map((s) => mergedByCanonicalUuid.get(s.uuid) ?? s);

  const transactions = client.transactions.map((tx) => {
    if (!tx.securityUuid) return tx;
    const mapped = uuidRemap.get(tx.securityUuid);
    return mapped ? { ...tx, securityUuid: mapped } : tx;
  });

  const watchlists = client.watchlists.map((w) => ({
    ...w,
    securityUuids: Array.from(new Set(w.securityUuids.map((u) => uuidRemap.get(u) ?? u))),
  }));

  const taxonomies = client.taxonomies.map((tax) => ({
    ...tax,
    classifications: tax.classifications.map((c) => {
      const weightByVehicle = new Map<string, { weight: number; rank: number }>();
      for (const a of c.assignments) {
        const targetUuid = uuidRemap.get(a.investmentVehicleUuid) ?? a.investmentVehicleUuid;
        const existing = weightByVehicle.get(targetUuid);
        if (existing) {
          existing.weight = Math.min(1, existing.weight + a.weight);
        } else {
          weightByVehicle.set(targetUuid, { weight: a.weight, rank: a.rank });
        }
      }
      return {
        ...c,
        assignments: Array.from(weightByVehicle.entries()).map(([uuid, info]) => ({
          investmentVehicleUuid: uuid,
          weight: info.weight,
          rank: info.rank,
        })),
      };
    }),
  }));

  return {
    ...client,
    securities,
    transactions,
    watchlists,
    taxonomies,
  };
}
