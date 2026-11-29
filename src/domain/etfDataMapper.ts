import type {
  AssetBucket,
  CurrencyBucket,
  RegionBucket,
  SectorBucket,
} from './lookthrough';

export interface LiveEtfHolding {
  isin: string;
  name: string;
  weight: number; // 0..1
}

export interface LiveEtfData {
  isin: string;
  name: string;
  updatedAt: string; // YYYY-MM-DD from provider
  fetchedAt: number; // epoch ms
  terPct: number | null;
  assetClass: Partial<Record<AssetBucket, number>>;
  regions: Partial<Record<RegionBucket, number>>;
  currencies: Partial<Record<CurrencyBucket, number>>;
  sectors: Partial<Record<SectorBucket, number>>;
  topHoldings: LiveEtfHolding[];
  /** True when the ETF's raw breakdown reported synthetic TRS/Swap derivatives instead of real equities */
  isSyntheticSwap?: boolean;
  /** Index name reported by provider or extracted from TRS swap line */
  indexName?: string;
  /** Suggested physical-replication twin ETF ISIN for live constituent look-through */
  physicalTwinIsin?: string;
  /** Set once constituents/currencies were resolved live via a physical twin ETF */
  resolvedViaTwinIsin?: string;
}

/**
 * Detects synthetic swap / derivative / collateral entries that providers (e.g. Amundi/Lyxor swap ETFs)
 * emit in place of individual index constituents (like "TRS MSCI ACWI NR USD", "TRS NASDAQ 100 NR USD").
 */
export function isSyntheticSwapHoldingName(name: string): boolean {
  const upper = name.trim().toUpperCase();
  if (!upper) return true;
  if (/^(?:TRS|SWAP|TOTAL RETURN SWAP|INDEX SWAP|UNFUNDED SWAP)\b/.test(upper)) return true;
  if (/\bTRS\b/.test(upper) && /\b(NR|TR|PR|USD|EUR|INDEX|MSCI|NASDAQ|STOXX|S&P|FTSE)\b/.test(upper)) {
    return true;
  }
  if (/\b(TOTAL RETURN SWAP|INDEX SWAP|EQUITY SWAP|CASH COLLATERAL|FX FORWARD|INDEX FUTURE)\b/.test(upper)) {
    return true;
  }
  return false;
}

/**
 * Maps a swap ETF's underlying index name (or TRS swap label / fund name) to a widely-held
 * 100% physical-replication UCITS ETF ISIN on extraETF so we can fetch live real constituents
 * and true underlying currency exposure.
 */
export function resolvePhysicalTwinIsin(
  indexName?: string,
  swapHoldingName?: string,
  fondName?: string
): string | null {
  const haystack = `${indexName || ''} | ${swapHoldingName || ''} | ${fondName || ''}`.toUpperCase();
  if (!haystack.trim()) return null;

  // Sector-specific MSCI World indices (must come before generic MSCI World!)
  if (haystack.includes('MSCI WORLD') && (haystack.includes('INFORMATION TECH') || haystack.includes('INFO TECH') || haystack.includes('WORLD/IT'))) {
    return 'IE00BM67HT60'; // Xtrackers MSCI World Information Technology (physical)
  }
  if (haystack.includes('MSCI WORLD') && (haystack.includes('HEALTH CARE') || haystack.includes('HEALTHCARE'))) {
    return 'IE00BM67HK77'; // Xtrackers MSCI World Health Care (physical)
  }
  if (haystack.includes('MSCI WORLD') && haystack.includes('FINANCIAL')) {
    return 'IE00BM67HL84';
  }
  if (haystack.includes('MSCI WORLD') && haystack.includes('CONSUMER DISCRETIONARY')) {
    return 'IE00BM67HP23';
  }
  if (haystack.includes('MSCI WORLD') && haystack.includes('CONSUMER STAPLES')) {
    return 'IE00BM67HN09';
  }
  if (haystack.includes('MSCI WORLD') && haystack.includes('INDUSTRIAL')) {
    return 'IE00BM67HV82';
  }
  if (haystack.includes('MSCI WORLD') && haystack.includes('ENERGY')) {
    return 'IE00BM67HM91';
  }
  if (haystack.includes('MSCI WORLD') && haystack.includes('UTILIT')) {
    return 'IE00BM67HQ30';
  }
  if (haystack.includes('MSCI WORLD') && haystack.includes('MATERIAL')) {
    return 'IE00BM67HS53';
  }
  if (haystack.includes('MSCI WORLD') && haystack.includes('COMMUNICATION')) {
    return 'IE00BM67HR47';
  }
  if (haystack.includes('MSCI WORLD') && haystack.includes('SMALL CAP')) {
    return 'IE00BF4RFH31';
  }

  // Broad & regional indices
  if (haystack.includes('NASDAQ 100') || haystack.includes('NASDAQ-100') || haystack.includes('NDX')) {
    return 'IE00B53SZB19'; // iShares Nasdaq 100 UCITS ETF (physical)
  }
  if (haystack.includes('ACWI IMI')) {
    return 'IE00B3YLTY66'; // SPDR MSCI ACWI IMI (physical)
  }
  if (haystack.includes('ACWI') || haystack.includes('ALL COUNTRY WORLD')) {
    return 'IE00B6R52259'; // iShares MSCI ACWI UCITS ETF (physical)
  }
  if (haystack.includes('FTSE ALL-WORLD') || haystack.includes('FTSE ALL WORLD')) {
    return 'IE00BK5BQT80'; // Vanguard FTSE All-World (physical)
  }
  if (haystack.includes('S&P 500') || haystack.includes('S&P500')) {
    return 'IE00B5BMR087'; // iShares Core S&P 500 (physical)
  }
  if (haystack.includes('MSCI EMERGING') || haystack.includes('MSCI EM ')) {
    return 'IE00BKM4GZ66'; // iShares Core MSCI EM IMI (physical)
  }
  if (haystack.includes('MSCI USA')) {
    return 'IE00B52SFT06'; // iShares MSCI USA (physical)
  }
  if (haystack.includes('STOXX EUROPE 600') || haystack.includes('STOXX 600')) {
    return 'DE0002635307'; // iShares STOXX Europe 600 (physical)
  }
  if (
    haystack.includes('EURO STOXX 50') ||
    haystack.includes('EUROSTOXX 50') ||
    haystack.includes('EU.ST.50') ||
    haystack.includes('E.STOXX 50') ||
    haystack.includes('SX5E')
  ) {
    return 'IE00B53L3W79'; // iShares Core EURO STOXX 50 (physical)
  }
  if (
    haystack.includes('EURO STOXX') ||
    haystack.includes('EUROSTOXX') ||
    haystack.includes('MSCI EMU')
  ) {
    return 'IE00B53QG562'; // iShares Core MSCI EMU (physical)
  }
  if (haystack.includes('MSCI EUROPE')) {
    return 'IE00B4K48X80'; // iShares Core MSCI Europe (physical)
  }
  if (haystack.includes('MSCI WORLD')) {
    return 'IE00B4L5Y983'; // iShares Core MSCI World (physical)
  }
  if (haystack.includes('MSCI JAPAN') || haystack.includes('TOPIX')) {
    return 'IE00B4L5YX21'; // iShares Core MSCI Japan IMI (physical)
  }
  if (haystack.includes('MSCI INDIA')) {
    return 'IE00BZCQB185';
  }
  if (haystack.includes('MSCI CHINA')) {
    return 'IE00BJ5JPG56';
  }
  if (haystack.includes('RUSSELL 2000')) {
    return 'IE00BJ38QD84';
  }
  if (haystack.includes('DAX')) {
    return 'DE0005933931';
  }
  if (haystack.includes('FTSE 100')) {
    return 'IE0005042456';
  }
  if (haystack.includes('WATER')) {
    return 'IE00B1TXK627';
  }
  if (haystack.includes('CLEAN ENERGY') || haystack.includes('NEW ENERGY')) {
    return 'IE00B1XNHC34';
  }
  if (haystack.includes('SEMICONDUCTOR')) {
    return 'IE000I8KRLL9';
  }
  if (haystack.includes('ROBOTICS') || haystack.includes('AUTOMATION')) {
    return 'IE00BYZK4552';
  }

  return null;
}

/**
 * Merges a synthetic swap ETF's metadata (ISIN, real TER, name, regions/sectors) with its
 * physical-replication twin ETF's real live Top-10 holdings and underlying currency exposure.
 */
export function mergeSwapWithPhysicalTwin(
  swapData: LiveEtfData,
  twinData: LiveEtfData
): LiveEtfData {
  const hasRealCurrencies =
    Object.keys(swapData.currencies).length > 0 &&
    (swapData.currencies['Sonstige'] ?? 0) < 0.95;

  return {
    ...swapData,
    updatedAt: twinData.updatedAt || swapData.updatedAt,
    regions:
      Object.keys(swapData.regions).length > 0 ? swapData.regions : twinData.regions,
    sectors:
      Object.keys(swapData.sectors).length > 0 ? swapData.sectors : twinData.sectors,
    currencies: hasRealCurrencies ? swapData.currencies : twinData.currencies,
    topHoldings: twinData.topHoldings,
    isSyntheticSwap: true,
    resolvedViaTwinIsin: twinData.isin,
  };
}

const EUROPE_CODES = new Set([
  'DE', 'FR', 'GB', 'UK', 'CH', 'NL', 'IT', 'ES', 'SE', 'DK', 'NO', 'FI',
  'IE', 'BE', 'AT', 'PT', 'PL', 'CZ', 'HU', 'GR', 'LU', 'CY', 'IS', 'RO', 'BG', 'HR',
]);
const NORTH_AMERICA_CODES = new Set(['US', 'CA']);
const EM_CODES = new Set([
  'CN', 'TW', 'KR', 'IN', 'BR', 'ZA', 'MX', 'SA', 'AE', 'ID', 'TH', 'MY',
  'PH', 'TR', 'CL', 'CO', 'PE', 'QA', 'KW', 'EG', 'VN', 'PK', 'AR', 'RU',
  'KY', 'HK',
]);

function normalizeWeights<T extends string>(map: Record<string, number>): Partial<Record<T, number>> {
  const total = Object.values(map).reduce((s, v) => s + (v > 0 ? v : 0), 0);
  if (total <= 0) return {};
  const out: Partial<Record<T, number>> = {};
  for (const [k, v] of Object.entries(map)) {
    if (v > 0) {
      out[k as T] = Number((v / total).toFixed(4));
    }
  }
  return out;
}

/**
 * Maps an extraETF API v2 `results[0]` payload into our compact `LiveEtfData` schema.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapExtraEtfPayload(isin: string, item: any): LiveEtfData | null {
  if (!item || typeof item !== 'object') return null;
  const pb = item.portfolio_breakdown;
  if (!pb || typeof pb !== 'object') return null;

  const isReit =
    String(item.fondname || '').toUpperCase().includes('REIT') ||
    String(item.fondname || '').toUpperCase().includes('EPRA') ||
    String(item.fondname || '').toUpperCase().includes('PROPERTY') ||
    (Number(pb.global_stock_real_estate) || 0) >= 80;

  // 1. Asset class
  const rawAssets: Record<string, number> = {};
  const stockPct =
    (Number(pb.asset_allocation_stock) || 0) + (Number(pb.asset_allocation_preferred) || 0);
  const bondPct =
    (Number(pb.asset_allocation_bond) || 0) + (Number(pb.asset_allocation_convertible) || 0);
  const cashPct = Number(pb.asset_allocation_cash) || 0;
  const otherPct = Number(pb.asset_allocation_other) || 0;

  if (stockPct > 0) {
    rawAssets[isReit ? 'Immobilien (REITs)' : 'Aktien (ETFs)'] = stockPct;
  }
  if (bondPct > 0) rawAssets['Anleihen'] = bondPct;
  if (otherPct > 0) rawAssets['Rohstoffe'] = otherPct;
  if (cashPct > 2) rawAssets['Cash'] = cashPct;
  if (Object.keys(rawAssets).length === 0) {
    rawAssets[isReit ? 'Immobilien (REITs)' : 'Aktien (ETFs)'] = 100;
  }

  // 2. Regions from country_stocks_exposure_list (or country_bond_exposure_list)
  const rawRegions: Record<string, number> = {};
  const countryList: Array<{ code?: string; value?: number }> =
    Array.isArray(pb.country_stocks_exposure_list) && pb.country_stocks_exposure_list.length > 0
      ? pb.country_stocks_exposure_list
      : Array.isArray(pb.country_bond_exposure_list)
      ? pb.country_bond_exposure_list
      : [];

  for (const c of countryList) {
    const code = String(c.code || '').toUpperCase();
    const val = Number(c.value) || 0;
    if (val <= 0) continue;
    let bucket: RegionBucket = 'Pazifik / Sonstige';
    if (NORTH_AMERICA_CODES.has(code)) bucket = 'USA / Nordamerika';
    else if (EUROPE_CODES.has(code)) bucket = 'Europa';
    else if (code === 'JP') bucket = 'Japan';
    else if (EM_CODES.has(code)) bucket = 'Schwellenländer (EM)';
    rawRegions[bucket] = (rawRegions[bucket] ?? 0) + val;
  }

  // 3. Currencies from currency_allocations (ignore "Unbekannt"/"Unknown" emitted for swap ETFs)
  const rawCurrencies: Record<string, number> = {};
  const currencyList: Array<{ code?: string; value?: number }> = Array.isArray(pb.currency_allocations)
    ? pb.currency_allocations
    : [];
  for (const c of currencyList) {
    const code = String(c.code || '').toUpperCase();
    const val = Number(c.value) || 0;
    if (val <= 0 || !code || code === 'UNBEKANNT' || code === 'UNKNOWN' || code === 'OTHER') continue;
    let bucket: CurrencyBucket = 'Sonstige';
    if (code === 'EUR') bucket = 'EUR';
    else if (code === 'USD') bucket = 'USD';
    else if (code === 'HKD' || code === 'CNY' || code === 'CNH') bucket = 'HKD / CNY';
    else if (code === 'GBP') bucket = 'GBP';
    else if (code === 'JPY') bucket = 'JPY';
    else if (code === 'CHF') bucket = 'CHF';
    else if (code === 'DKK' || code === 'SEK' || code === 'NOK') bucket = 'DKK / Nordics';
    rawCurrencies[bucket] = (rawCurrencies[bucket] ?? 0) + val;
  }

  // 4. Sectors from global_stock_exposure_list
  const rawSectors: Record<string, number> = {};
  const sectorList: Array<{ code?: string; value?: number }> = Array.isArray(pb.global_stock_exposure_list)
    ? pb.global_stock_exposure_list
    : [];
  for (const s of sectorList) {
    const code = String(s.code || '').toLowerCase();
    const val = Number(s.value) || 0;
    if (val <= 0) continue;
    let bucket: SectorBucket = 'Rohstoffe & Sonstige';
    if (code === 'technology') bucket = 'IT & Technologie';
    else if (code === 'financial_services') bucket = 'Finanzen';
    else if (code === 'communication_services') bucket = 'Kommunikation';
    else if (code === 'healthcare') bucket = 'Gesundheit';
    else if (code === 'consumer_cyclical' || code === 'consumer_defense') bucket = 'Konsum';
    else if (code === 'industrials') bucket = 'Industrie';
    else if (code === 'energy' || code === 'utilities') bucket = 'Energie & Versorger';
    else if (code === 'real_estate') bucket = 'Immobilien';
    else bucket = 'Rohstoffe & Sonstige';
    rawSectors[bucket] = (rawSectors[bucket] ?? 0) + val;
  }

  // 5. Top holdings from pb.items — filter out synthetic TRS / Swap derivative lines
  const topHoldings: LiveEtfHolding[] = [];
  let sawSyntheticSwap = false;
  let swapHoldingLabel = '';
  if (Array.isArray(pb.items)) {
    for (const h of pb.items) {
      const wPct = Number(h.weight) || 0;
      const name = String(h.name || h.name_short || '').trim();
      if (!name || wPct <= 0) continue;
      if (isSyntheticSwapHoldingName(name)) {
        sawSyntheticSwap = true;
        if (!swapHoldingLabel) swapHoldingLabel = name;
        continue;
      }
      topHoldings.push({
        isin: String(h.isin || '').trim().toUpperCase(),
        name,
        weight: Number((wPct / 100).toFixed(5)),
      });
    }
  }

  const indexName = String(item.index_name || '').trim() || swapHoldingLabel || undefined;
  const fondName = String(item.fondname || item.fondname_shareclass || isin);
  const isSyntheticSwap = sawSyntheticSwap || (topHoldings.length === 0 && stockPct >= 50);
  const physicalTwinIsin = isSyntheticSwap
    ? resolvePhysicalTwinIsin(indexName, swapHoldingLabel, fondName) ?? undefined
    : undefined;

  const terNum = item.ter != null ? Number(item.ter) : null;
  const updatedAt =
    String(pb.index_date_last_update || item.nav_date || new Date().toISOString().slice(0, 10)).slice(0, 10);

  return {
    isin: isin.toUpperCase(),
    name: fondName,
    updatedAt,
    fetchedAt: Date.now(),
    terPct: terNum != null && Number.isFinite(terNum) ? terNum : null,
    assetClass: normalizeWeights<AssetBucket>(rawAssets),
    regions: normalizeWeights<RegionBucket>(rawRegions),
    currencies: normalizeWeights<CurrencyBucket>(rawCurrencies),
    sectors: normalizeWeights<SectorBucket>(rawSectors),
    topHoldings,
    isSyntheticSwap: isSyntheticSwap || undefined,
    indexName,
    physicalTwinIsin,
  };
}

/**
 * Canonicalizes company names & ISINs so direct stocks and ETF holdings (e.g. "Taiwan Semiconductor",
 * "TSMC", "APPLE INC.", "Alphabet Inc Class A / Class C") merge cleanly into one entity.
 */
const CANONICAL_BY_ISIN: Record<string, string> = {
  US0378331005: 'Apple',
  US5949181045: 'Microsoft',
  US67066G1040: 'Nvidia',
  US0231351067: 'Amazon',
  US02079K1079: 'Alphabet',
  US02079K3059: 'Alphabet',
  US30303M1027: 'Meta Platforms',
  US88160R1014: 'Tesla',
  US11135F1012: 'Broadcom',
  TW0002330008: 'TSMC (Taiwan Semiconductor)',
  US8740391003: 'TSMC (Taiwan Semiconductor)',
  KR7005930003: 'Samsung Electronics',
  KR7000660001: 'SK hynix',
  KYG875721634: 'Tencent',
  US01609W1027: 'Alibaba',
  KYG017191142: 'Alibaba',
  KYG9830T1067: 'Xiaomi',
  KYG596691041: 'Meituan',
  US5324571083: 'Eli Lilly',
  US0846707026: 'Berkshire Hathaway',
  US46625H1005: 'JPMorgan Chase',
  US38141G1040: 'Goldman Sachs',
  US4592001014: 'IBM',
  US65339F1012: 'NextEra Energy',
  US46120E6023: 'Intuitive Surgical',
  US92826C8394: 'Visa',
  US57636Q1040: 'Mastercard',
  NL0010273215: 'ASML',
  DE0007164600: 'SAP',
  DE0008404005: 'Allianz',
  DE0008430026: 'Münchener Rück',
  DE0007236101: 'Siemens',
  DE0005557508: 'Deutsche Telekom',
  DE000A0D9PT0: 'MTU Aero Engines',
  DK0062498333: 'Novo Nordisk',
  US6701002056: 'Novo Nordisk',
  DK0010244425: 'Maersk',
  DK0010244508: 'Maersk',
  DK0060094928: 'Ørsted',
  CH0038863350: 'Nestlé',
  CH0012032048: 'Roche',
  CH0012005267: 'Novartis',
  GB0009895292: 'AstraZeneca',
  FR0000121014: 'LVMH',
  FR0000121972: 'Schneider Electric',
  FR0000120271: 'TotalEnergies',
  FR0000120578: 'Sanofi',
  FR0000120073: 'Air Liquide',
  FR0000120321: "L'Oréal",
  NL0000235190: 'Airbus',
  ES0144580Y14: 'Iberdrola',
  ES0113900J37: 'Banco Santander',
};

export function canonicalizeCompanyName(name: string, isin?: string): string {
  const cleanIsin = isin?.trim().toUpperCase() ?? '';
  if (cleanIsin && CANONICAL_BY_ISIN[cleanIsin]) {
    return CANONICAL_BY_ISIN[cleanIsin];
  }
  const upper = name.toUpperCase();
  if (upper.includes('TAIWAN SEMICONDUCTOR') || upper.includes('TSMC')) return 'TSMC (Taiwan Semiconductor)';
  if (upper.includes('APPLE')) return 'Apple';
  if (upper.includes('MICROSOFT')) return 'Microsoft';
  if (upper.includes('NVIDIA')) return 'Nvidia';
  if (upper.includes('AMAZON')) return 'Amazon';
  if (upper.includes('ALPHABET')) return 'Alphabet';
  if (upper.includes('META PLATFORMS')) return 'Meta Platforms';
  if (upper.includes('TESLA')) return 'Tesla';
  if (upper.includes('BROADCOM')) return 'Broadcom';
  if (upper.includes('SAMSUNG ELEC')) return 'Samsung Electronics';
  if (upper.includes('SK HYNIX')) return 'SK hynix';
  if (upper.includes('TENCENT')) return 'Tencent';
  if (upper.includes('ALIBABA')) return 'Alibaba';
  if (upper.includes('XIAOMI')) return 'Xiaomi';
  if (upper.includes('MEITUAN')) return 'Meituan';
  if (upper.includes('ELI LILLY')) return 'Eli Lilly';
  if (upper.includes('BERKSHIRE')) return 'Berkshire Hathaway';
  if (upper.includes('JPMORGAN')) return 'JPMorgan Chase';
  if (upper.includes('GOLDMAN SACHS')) return 'Goldman Sachs';
  if (upper.includes('ASML')) return 'ASML';
  if (upper.includes('NOVO NORDISK') || upper.includes('NOVO-NORDISK')) return 'Novo Nordisk';
  if (upper.includes('ALLIANZ')) return 'Allianz';
  if (upper.includes('MÜNCHENER RÜCK') || upper.includes('MUENCHENER RUECK') || upper.includes('MUNICH RE')) return 'Münchener Rück';
  if (upper === 'SAP' || upper.startsWith('SAP ')) return 'SAP';
  if (upper.includes('NEXTERA')) return 'NextEra Energy';
  if (upper.includes('INTUITIVE SURG')) return 'Intuitive Surgical';
  if (upper.includes('ORSTED') || upper.includes('ØRSTED')) return 'Ørsted';
  if (upper.includes('ASTRAZENECA')) return 'AstraZeneca';
  if (upper.includes('NOVARTIS')) return 'Novartis';
  if (upper.includes('ROCHE')) return 'Roche';
  if (upper.includes('NESTLE') || upper.includes('NESTLÉ')) return 'Nestlé';
  if (upper.includes('LVMH')) return 'LVMH';
  if (upper.includes('SIEMENS') && !upper.includes('ENERGY') && !upper.includes('HEALTH')) return 'Siemens';
  if (upper.includes('SCHNEIDER ELEC')) return 'Schneider Electric';
  if (upper.includes('TOTALENERG')) return 'TotalEnergies';
  if (upper.includes('SANOFI')) return 'Sanofi';
  if (upper.includes('AIR LIQUIDE')) return 'Air Liquide';
  if (upper.includes('AIRBUS')) return 'Airbus';
  if (upper.includes('MAERSK') || upper.includes('MÆRSK')) return 'Maersk';
  if (upper.includes('VISA')) return 'Visa';
  if (upper.includes('MASTERCARD')) return 'Mastercard';
  return name.trim();
}
