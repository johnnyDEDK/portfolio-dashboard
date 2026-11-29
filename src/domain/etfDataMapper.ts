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

  // 3. Currencies from currency_allocations
  const rawCurrencies: Record<string, number> = {};
  const currencyList: Array<{ code?: string; value?: number }> = Array.isArray(pb.currency_allocations)
    ? pb.currency_allocations
    : [];
  for (const c of currencyList) {
    const code = String(c.code || '').toUpperCase();
    const val = Number(c.value) || 0;
    if (val <= 0) continue;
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

  // 5. Top holdings from pb.items
  const topHoldings: LiveEtfHolding[] = [];
  if (Array.isArray(pb.items)) {
    for (const h of pb.items) {
      const wPct = Number(h.weight) || 0;
      const name = String(h.name || h.name_short || '').trim();
      if (!name || wPct <= 0) continue;
      topHoldings.push({
        isin: String(h.isin || '').trim().toUpperCase(),
        name,
        weight: Number((wPct / 100).toFixed(5)),
      });
    }
  }

  const terNum = item.ter != null ? Number(item.ter) : null;
  const updatedAt =
    String(pb.index_date_last_update || item.nav_date || new Date().toISOString().slice(0, 10)).slice(0, 10);

  return {
    isin: isin.toUpperCase(),
    name: String(item.fondname || item.fondname_shareclass || isin),
    updatedAt,
    fetchedAt: Date.now(),
    terPct: terNum != null && Number.isFinite(terNum) ? terNum : null,
    assetClass: normalizeWeights<AssetBucket>(rawAssets),
    regions: normalizeWeights<RegionBucket>(rawRegions),
    currencies: normalizeWeights<CurrencyBucket>(rawCurrencies),
    sectors: normalizeWeights<SectorBucket>(rawSectors),
    topHoldings,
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
  DE000A0D9PT0: 'MTU Aero Engines',
  DK0062498333: 'Novo Nordisk',
  US6701002056: 'Novo Nordisk',
  DK0060094928: 'Ørsted',
  CH0038863350: 'Nestlé',
  CH0012032048: 'Roche',
  CH0012005267: 'Novartis',
  GB0009895292: 'AstraZeneca',
  FR0000121014: 'LVMH',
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
  if (upper.includes('VISA')) return 'Visa';
  if (upper.includes('MASTERCARD')) return 'Mastercard';
  return name.trim();
}
