import {
  canonicalizeCompanyName,
  isSyntheticSwapHoldingName,
  type LiveEtfData,
} from './etfDataMapper';
import type { AccountBalance, SecurityHolding } from './types';

export type AssetBucket =
  | 'Aktien (ETFs)'
  | 'Einzelaktien'
  | 'Anleihen'
  | 'Immobilien (REITs)'
  | 'Rohstoffe'
  | 'Krypto'
  | 'Cash';

export type RegionBucket =
  | 'USA / Nordamerika'
  | 'Europa'
  | 'Schwellenländer (EM)'
  | 'Japan'
  | 'Pazifik / Sonstige';

export type CurrencyBucket = 'EUR' | 'USD' | 'HKD / CNY' | 'GBP' | 'JPY' | 'CHF' | 'DKK / Nordics' | 'Sonstige';

export type SectorBucket =
  | 'IT & Technologie'
  | 'Finanzen'
  | 'Kommunikation'
  | 'Gesundheit'
  | 'Konsum'
  | 'Industrie'
  | 'Energie & Versorger'
  | 'Immobilien'
  | 'Rohstoffe & Sonstige';

export interface SecurityLookThroughProfile {
  source: 'live' | 'isin' | 'index' | 'heuristic' | 'manual';
  label: string; // e.g. "MSCI World Index", "Einzelaktie (USA · IT)"
  updatedAt?: string; // YYYY-MM-DD when source === 'live'
  assetClass: Partial<Record<AssetBucket, number>>; // sums to 1
  regions: Partial<Record<RegionBucket, number>>; // sums to 1 (for equity/REIT/bond portion)
  currencies: Partial<Record<CurrencyBucket, number>>; // sums to 1
  sectors: Partial<Record<SectorBucket, number>>; // sums to 1 (for equity/REIT portion)
  /** Approximate weights (0..1) of major individual mega-cap stocks inside this ETF (or 1.0 if this IS the stock) */
  topStocks?: Record<string, number>;
}

export interface LookThroughOverride {
  assetBucket: AssetBucket;
  regionBucket: RegionBucket;
  currencyBucket: CurrencyBucket;
  sectorBucket: SectorBucket;
}

export interface ExposureSlice {
  name: string;
  value: number;
  pct: number;
  color: string;
}

export interface OverlapItem {
  company: string;
  directValue: number;
  indirectValue: number;
  totalValue: number;
  directPct: number; // % of securities
  indirectPct: number; // % of securities
  totalPct: number; // % of securities
  sources: string[]; // ETF names contributing indirect exposure
}

export interface ClassifiedHoldingItem {
  securityUuid: string;
  name: string;
  isin?: string;
  marketValue: number;
  profile: SecurityLookThroughProfile;
}

export interface LookThroughReport {
  coveragePct: number; // % of holdings classified by ISIN/index/manual (non-generic)
  totalValue: number;
  securitiesValue: number;
  assetClasses: ExposureSlice[];
  regions: ExposureSlice[];
  currencies: ExposureSlice[];
  sectors: ExposureSlice[];
  overlaps: OverlapItem[];
  classifiedHoldings: ClassifiedHoldingItem[];
}

// ============================================================================
// STANDARD INDEX / ETF LOOK-THROUGH TEMPLATES (Representative UCITS weights)
// ============================================================================

const IDX_MSCI_WORLD: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'MSCI World (Industrieländer)',
  assetClass: { 'Aktien (ETFs)': 1 },
  regions: { 'USA / Nordamerika': 0.72, Europa: 0.16, Japan: 0.06, 'Pazifik / Sonstige': 0.06 },
  currencies: { USD: 0.71, EUR: 0.09, JPY: 0.06, GBP: 0.04, CHF: 0.03, 'DKK / Nordics': 0.02, Sonstige: 0.05 },
  sectors: {
    'IT & Technologie': 0.25,
    Finanzen: 0.16,
    Industrie: 0.11,
    Gesundheit: 0.11,
    Konsum: 0.17,
    Kommunikation: 0.08,
    'Energie & Versorger': 0.07,
    Immobilien: 0.02,
    'Rohstoffe & Sonstige': 0.03,
  },
  topStocks: {
    Nvidia: 0.052,
    Apple: 0.048,
    Microsoft: 0.044,
    Amazon: 0.029,
    Alphabet: 0.028,
    'Meta Platforms': 0.02,
    Broadcom: 0.017,
    Tesla: 0.014,
    'Eli Lilly': 0.011,
    'JPMorgan Chase': 0.01,
    'Berkshire Hathaway': 0.009,
    Visa: 0.008,
    ASML: 0.005,
    'Novo Nordisk': 0.005,
    SAP: 0.004,
  },
};

const IDX_ACWI: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'Global All-World (ACWI / FTSE All-World)',
  assetClass: { 'Aktien (ETFs)': 1 },
  regions: {
    'USA / Nordamerika': 0.64,
    Europa: 0.15,
    'Schwellenländer (EM)': 0.11,
    Japan: 0.05,
    'Pazifik / Sonstige': 0.05,
  },
  currencies: {
    USD: 0.63,
    EUR: 0.08,
    'HKD / CNY': 0.04,
    JPY: 0.05,
    GBP: 0.04,
    CHF: 0.02,
    Sonstige: 0.14,
  },
  sectors: {
    'IT & Technologie': 0.25,
    Finanzen: 0.16,
    Industrie: 0.11,
    Gesundheit: 0.11,
    Konsum: 0.17,
    Kommunikation: 0.08,
    'Energie & Versorger': 0.07,
    Immobilien: 0.02,
    'Rohstoffe & Sonstige': 0.03,
  },
  topStocks: {
    Nvidia: 0.046,
    Apple: 0.042,
    Microsoft: 0.039,
    Amazon: 0.025,
    Alphabet: 0.024,
    'Meta Platforms': 0.017,
    Broadcom: 0.015,
    'TSMC (Taiwan Semiconductor)': 0.012,
    Tesla: 0.011,
    'Eli Lilly': 0.009,
    'JPMorgan Chase': 0.009,
    'Berkshire Hathaway': 0.008,
    Tencent: 0.005,
    ASML: 0.004,
    'Novo Nordisk': 0.004,
    SAP: 0.003,
  },
};

const IDX_NASDAQ_100: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'Nasdaq-100 Index',
  assetClass: { 'Aktien (ETFs)': 1 },
  regions: { 'USA / Nordamerika': 0.97, Europa: 0.02, 'Schwellenländer (EM)': 0.01 },
  currencies: { USD: 0.98, EUR: 0.02 },
  sectors: {
    'IT & Technologie': 0.51,
    Kommunikation: 0.16,
    Konsum: 0.19,
    Gesundheit: 0.06,
    Industrie: 0.05,
    'Energie & Versorger': 0.02,
    'Rohstoffe & Sonstige': 0.01,
  },
  topStocks: {
    Nvidia: 0.09,
    Apple: 0.088,
    Microsoft: 0.082,
    Broadcom: 0.058,
    Amazon: 0.055,
    Alphabet: 0.052,
    'Meta Platforms': 0.048,
    Tesla: 0.035,
    ASML: 0.01,
    'Intuitive Surgical': 0.012,
  },
};

const IDX_SP500: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'S&P 500 Index',
  assetClass: { 'Aktien (ETFs)': 1 },
  regions: { 'USA / Nordamerika': 1.0 },
  currencies: { USD: 1.0 },
  sectors: {
    'IT & Technologie': 0.31,
    Finanzen: 0.13,
    Gesundheit: 0.11,
    Konsum: 0.16,
    Kommunikation: 0.09,
    Industrie: 0.09,
    'Energie & Versorger': 0.06,
    Immobilien: 0.02,
    'Rohstoffe & Sonstige': 0.03,
  },
  topStocks: {
    Nvidia: 0.072,
    Apple: 0.068,
    Microsoft: 0.064,
    Amazon: 0.038,
    Alphabet: 0.037,
    'Meta Platforms': 0.026,
    Broadcom: 0.022,
    Tesla: 0.018,
    'Berkshire Hathaway': 0.016,
    'Eli Lilly': 0.015,
    'JPMorgan Chase': 0.014,
  },
};

const IDX_EM: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'Emerging Markets (Schwellenländer)',
  assetClass: { 'Aktien (ETFs)': 1 },
  regions: { 'Schwellenländer (EM)': 1.0 },
  currencies: { 'HKD / CNY': 0.25, USD: 0.05, Sonstige: 0.7 },
  sectors: {
    'IT & Technologie': 0.32,
    Finanzen: 0.21,
    Konsum: 0.14,
    Kommunikation: 0.07,
    Industrie: 0.07,
    'Energie & Versorger': 0.06,
    Gesundheit: 0.04,
    'Rohstoffe & Sonstige': 0.09,
  },
  topStocks: {
    'TSMC (Taiwan Semiconductor)': 0.115,
    'Samsung Electronics': 0.045,
    'SK hynix': 0.028,
    Tencent: 0.035,
    Alibaba: 0.02,
    Meituan: 0.011,
    Xiaomi: 0.009,
  },
};

const IDX_EUROPE_600: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'STOXX Europe 600',
  assetClass: { 'Aktien (ETFs)': 1 },
  regions: { Europa: 1.0 },
  currencies: { EUR: 0.52, GBP: 0.23, CHF: 0.14, 'DKK / Nordics': 0.11 },
  sectors: {
    Finanzen: 0.2,
    Industrie: 0.17,
    Gesundheit: 0.15,
    Konsum: 0.19,
    'IT & Technologie': 0.08,
    'Energie & Versorger': 0.1,
    Kommunikation: 0.03,
    'Rohstoffe & Sonstige': 0.08,
  },
  topStocks: {
    ASML: 0.026,
    SAP: 0.023,
    'Novo Nordisk': 0.022,
    AstraZeneca: 0.02,
    Nestlé: 0.019,
    Roche: 0.019,
    Novartis: 0.019,
    LVMH: 0.015,
    Siemens: 0.014,
    Allianz: 0.011,
    'Münchener Rück': 0.007,
  },
};

const IDX_EURO_STOXX_50: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'EURO STOXX 50 (Eurozone Blue Chips)',
  assetClass: { 'Aktien (ETFs)': 1 },
  regions: { Europa: 1.0 },
  currencies: { EUR: 1.0 },
  sectors: {
    Finanzen: 0.22,
    Industrie: 0.19,
    'IT & Technologie': 0.17,
    Konsum: 0.17,
    'Energie & Versorger': 0.09,
    Gesundheit: 0.06,
    Kommunikation: 0.04,
    'Rohstoffe & Sonstige': 0.06,
  },
  topStocks: {
    ASML: 0.085,
    SAP: 0.072,
    LVMH: 0.055,
    Siemens: 0.048,
    'Schneider Electric': 0.042,
    TotalEnergies: 0.04,
    Allianz: 0.038,
    Sanofi: 0.034,
    'Air Liquide': 0.031,
    Airbus: 0.029,
    'Banco Santander': 0.027,
    "L'Oréal": 0.026,
    'Deutsche Telekom': 0.026,
    Iberdrola: 0.025,
    'Münchener Rück': 0.022,
  },
};

const IDX_EURO_STOXX: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'EURO STOXX / MSCI EMU (Eurozone)',
  assetClass: { 'Aktien (ETFs)': 1 },
  regions: { Europa: 1.0 },
  currencies: { EUR: 1.0 },
  sectors: {
    Finanzen: 0.21,
    Industrie: 0.18,
    'IT & Technologie': 0.14,
    Konsum: 0.17,
    'Energie & Versorger': 0.1,
    Gesundheit: 0.07,
    Kommunikation: 0.04,
    'Rohstoffe & Sonstige': 0.09,
  },
  topStocks: {
    ASML: 0.052,
    SAP: 0.045,
    LVMH: 0.032,
    Siemens: 0.03,
    'Schneider Electric': 0.025,
    TotalEnergies: 0.024,
    Allianz: 0.024,
    Sanofi: 0.021,
    'Air Liquide': 0.019,
    Airbus: 0.018,
  },
};

const IDX_WORLD_SMALL_CAP: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'MSCI World Small Cap',
  assetClass: { 'Aktien (ETFs)': 1 },
  regions: { 'USA / Nordamerika': 0.62, Europa: 0.18, Japan: 0.12, 'Pazifik / Sonstige': 0.08 },
  currencies: { USD: 0.61, EUR: 0.09, JPY: 0.12, GBP: 0.06, CHF: 0.02, Sonstige: 0.1 },
  sectors: {
    Industrie: 0.2,
    Finanzen: 0.15,
    Konsum: 0.18,
    'IT & Technologie': 0.12,
    Gesundheit: 0.1,
    Immobilien: 0.08,
    'Energie & Versorger': 0.07,
    Kommunikation: 0.03,
    'Rohstoffe & Sonstige': 0.07,
  },
};

const IDX_WORLD_HIGH_DIV: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'Global High Dividend Yield',
  assetClass: { 'Aktien (ETFs)': 1 },
  regions: {
    'USA / Nordamerika': 0.45,
    Europa: 0.28,
    'Schwellenländer (EM)': 0.12,
    Japan: 0.08,
    'Pazifik / Sonstige': 0.07,
  },
  currencies: { USD: 0.44, EUR: 0.15, GBP: 0.08, JPY: 0.08, CHF: 0.06, 'HKD / CNY': 0.05, Sonstige: 0.14 },
  sectors: {
    Finanzen: 0.27,
    Konsum: 0.18,
    Industrie: 0.12,
    'Energie & Versorger': 0.15,
    Gesundheit: 0.11,
    'IT & Technologie': 0.07,
    Kommunikation: 0.04,
    'Rohstoffe & Sonstige': 0.06,
  },
  topStocks: {
    'JPMorgan Chase': 0.022,
    Allianz: 0.008,
  },
};

const IDX_WORLD_IT: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'MSCI World Information Technology',
  assetClass: { 'Aktien (ETFs)': 1 },
  regions: { 'USA / Nordamerika': 0.89, Europa: 0.07, Japan: 0.03, 'Pazifik / Sonstige': 0.01 },
  currencies: { USD: 0.89, EUR: 0.06, JPY: 0.03, Sonstige: 0.02 },
  sectors: { 'IT & Technologie': 1.0 },
  topStocks: {
    Apple: 0.185,
    Microsoft: 0.175,
    Nvidia: 0.18,
    Broadcom: 0.065,
    ASML: 0.024,
    SAP: 0.015,
    IBM: 0.012,
  },
};

const IDX_WORLD_HEALTHCARE: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'MSCI World Health Care',
  assetClass: { 'Aktien (ETFs)': 1 },
  regions: { 'USA / Nordamerika': 0.72, Europa: 0.22, Japan: 0.04, 'Pazifik / Sonstige': 0.02 },
  currencies: { USD: 0.72, CHF: 0.09, EUR: 0.05, 'DKK / Nordics': 0.05, GBP: 0.04, JPY: 0.04, Sonstige: 0.01 },
  sectors: { Gesundheit: 1.0 },
  topStocks: {
    'Novo Nordisk': 0.045,
    'Intuitive Surgical': 0.022,
  },
};

const IDX_DIGITAL_SECURITY: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'Digital Security / Cybersecurity ETF',
  assetClass: { 'Aktien (ETFs)': 1 },
  regions: { 'USA / Nordamerika': 0.78, Europa: 0.1, Japan: 0.05, 'Schwellenländer (EM)': 0.05, 'Pazifik / Sonstige': 0.02 },
  currencies: { USD: 0.78, EUR: 0.07, JPY: 0.05, Sonstige: 0.1 },
  sectors: { 'IT & Technologie': 0.86, Industrie: 0.08, Kommunikation: 0.06 },
};

const IDX_CLEAN_ENERGY: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'Global Clean Energy ETF',
  assetClass: { 'Aktien (ETFs)': 1 },
  regions: { 'USA / Nordamerika': 0.42, Europa: 0.28, 'Schwellenländer (EM)': 0.22, 'Pazifik / Sonstige': 0.08 },
  currencies: { USD: 0.42, EUR: 0.18, 'DKK / Nordics': 0.08, 'HKD / CNY': 0.15, Sonstige: 0.17 },
  sectors: { 'Energie & Versorger': 0.62, Industrie: 0.22, 'IT & Technologie': 0.16 },
  topStocks: {
    'NextEra Energy': 0.05,
    Ørsted: 0.035,
  },
};

const IDX_GLOBAL_REIT: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'FTSE EPRA/Nareit Global Property (REITs)',
  assetClass: { 'Immobilien (REITs)': 1 },
  regions: { 'USA / Nordamerika': 0.63, Europa: 0.13, Japan: 0.09, 'Pazifik / Sonstige': 0.1, 'Schwellenländer (EM)': 0.05 },
  currencies: { USD: 0.63, EUR: 0.08, JPY: 0.09, GBP: 0.04, Sonstige: 0.16 },
  sectors: { Immobilien: 1.0 },
};

const IDX_MULTI_ASSET_PORTFOLIO: Omit<SecurityLookThroughProfile, 'source'> = {
  label: 'Multi-Asset ETF (60 % Aktien / 30 % Anleihen / 10 % Rohstoffe)',
  assetClass: { 'Aktien (ETFs)': 0.6, Anleihen: 0.3, Rohstoffe: 0.1 },
  regions: { 'USA / Nordamerika': 0.34, Europa: 0.38, 'Schwellenländer (EM)': 0.18, Japan: 0.06, 'Pazifik / Sonstige': 0.04 },
  currencies: { EUR: 0.44, USD: 0.36, JPY: 0.05, 'HKD / CNY': 0.06, Sonstige: 0.09 },
  sectors: {
    'IT & Technologie': 0.18,
    Finanzen: 0.17,
    Industrie: 0.13,
    Konsum: 0.17,
    Gesundheit: 0.11,
    'Energie & Versorger': 0.09,
    Kommunikation: 0.07,
    'Rohstoffe & Sonstige': 0.08,
  },
};

// ============================================================================
// EXACT ISIN CATALOG (Well-known UCITS ETFs & Major Global Single Stocks)
// ============================================================================

const ISIN_PROFILES: Record<string, Omit<SecurityLookThroughProfile, 'source'>> = {
  // Global / World ETFs
  IE00B4L5Y983: IDX_MSCI_WORLD,
  IE00B0M62Q58: IDX_MSCI_WORLD,
  IE00BK5BQT80: IDX_ACWI,
  LU1829220216: IDX_ACWI,
  IE00B3YLTY66: IDX_ACWI,
  IE00BF4RFH31: IDX_WORLD_SMALL_CAP,
  IE00BYYHSQ67: { ...IDX_MSCI_WORLD, label: 'MSCI World Quality Dividend', sectors: IDX_WORLD_HIGH_DIV.sectors },
  IE00B8GKDB10: IDX_WORLD_HIGH_DIV,
  IE00BK5BR626: IDX_WORLD_HIGH_DIV,
  // Regional & Tech / Sector ETFs
  LU1829221024: IDX_NASDAQ_100,
  IE00B53SZB19: IDX_NASDAQ_100,
  IE00B5BMR087: IDX_SP500,
  LU0908500753: IDX_EUROPE_600,
  DE0002635307: IDX_EUROPE_600,
  IE00B4K48X80: IDX_EUROPE_600,
  IE00BK5BQX27: IDX_EUROPE_600,
  IE00B945VV12: IDX_EUROPE_600,
  // EURO STOXX 50 UCITS ETFs (ASML ~8.5 %)
  IE00B53L3W79: IDX_EURO_STOXX_50,
  IE0008471009: IDX_EURO_STOXX_50,
  LU0908501215: IDX_EURO_STOXX_50,
  FR0007054358: IDX_EURO_STOXX_50,
  DE0005933956: IDX_EURO_STOXX_50,
  LU0380865021: IDX_EURO_STOXX_50,
  LU1681047236: IDX_EURO_STOXX_50,
  LU0274211217: IDX_EURO_STOXX_50,
  DE000ETFL029: IDX_EURO_STOXX_50,
  DE000ETFL474: IDX_EURO_STOXX_50,
  // Broad EURO STOXX / MSCI EMU UCITS ETFs (ASML ~5.2 %)
  IE00B53QG562: IDX_EURO_STOXX,
  LU0908501058: IDX_EURO_STOXX,
  LU1681042609: IDX_EURO_STOXX,
  IE00BK5BR733: IDX_EM,
  IE00B3VVMM84: IDX_EM,
  IE00BKM4GZ66: IDX_EM,
  LU0533033667: IDX_WORLD_IT,
  LU0533033238: IDX_WORLD_HEALTHCARE,
  IE00BG0J4C88: IDX_DIGITAL_SECURITY,
  IE00B1XNHC34: IDX_CLEAN_ENERGY,
  LU1737652823: IDX_GLOBAL_REIT,
  DE000ETF7011: IDX_MULTI_ASSET_PORTFOLIO,

  // Major Single Stocks (accurate economic country/currency, even for ADRs & Cayman listings!)
  US0378331005: stockProfile('Apple', 'USA / Nordamerika', 'USD', 'IT & Technologie'),
  US5949181045: stockProfile('Microsoft', 'USA / Nordamerika', 'USD', 'IT & Technologie'),
  US02079K1079: stockProfile('Alphabet', 'USA / Nordamerika', 'USD', 'Kommunikation'),
  US02079K3059: stockProfile('Alphabet', 'USA / Nordamerika', 'USD', 'Kommunikation'),
  US30303M1027: stockProfile('Meta Platforms', 'USA / Nordamerika', 'USD', 'Kommunikation'),
  US67066G1040: stockProfile('Nvidia', 'USA / Nordamerika', 'USD', 'IT & Technologie'),
  US0231351067: stockProfile('Amazon', 'USA / Nordamerika', 'USD', 'Konsum'),
  US88160R1014: stockProfile('Tesla', 'USA / Nordamerika', 'USD', 'Konsum'),
  US4592001014: stockProfile('IBM', 'USA / Nordamerika', 'USD', 'IT & Technologie'),
  US38141G1040: stockProfile('Goldman Sachs', 'USA / Nordamerika', 'USD', 'Finanzen'),
  US46625H1005: stockProfile('JPMorgan Chase', 'USA / Nordamerika', 'USD', 'Finanzen'),
  US65339F1012: stockProfile('NextEra Energy', 'USA / Nordamerika', 'USD', 'Energie & Versorger'),
  US46120E6023: stockProfile('Intuitive Surgical', 'USA / Nordamerika', 'USD', 'Gesundheit'),
  // European & ADR Single Stocks
  US6701002056: stockProfile('Novo Nordisk', 'Europa', 'DKK / Nordics', 'Gesundheit'), // Danish ADR!
  DK0062498333: stockProfile('Novo Nordisk', 'Europa', 'DKK / Nordics', 'Gesundheit'),
  DK0060094928: stockProfile('Ørsted', 'Europa', 'DKK / Nordics', 'Energie & Versorger'),
  DE0008404005: stockProfile('Allianz', 'Europa', 'EUR', 'Finanzen'),
  DE0008430026: stockProfile('Münchener Rück', 'Europa', 'EUR', 'Finanzen'),
  DE0007164600: stockProfile('SAP', 'Europa', 'EUR', 'IT & Technologie'),
  DE000A0D9PT0: stockProfile('MTU Aero Engines', 'Europa', 'EUR', 'Industrie'),
  // China / Hong Kong (Cayman Islands KYG ISINs!)
  KYG875721634: stockProfile('Tencent', 'Schwellenländer (EM)', 'HKD / CNY', 'Kommunikation'),
  KYG9830T1067: stockProfile('Xiaomi', 'Schwellenländer (EM)', 'HKD / CNY', 'IT & Technologie'),
  KYG596691041: stockProfile('Meituan', 'Schwellenländer (EM)', 'HKD / CNY', 'Konsum'),
};

function stockProfile(
  company: string,
  region: RegionBucket,
  currency: CurrencyBucket,
  sector: SectorBucket
): Omit<SecurityLookThroughProfile, 'source'> {
  return {
    label: `Einzelaktie (${region} · ${sector})`,
    assetClass: { Einzelaktien: 1 },
    regions: { [region]: 1 },
    currencies: { [currency]: 1 },
    sectors: { [sector]: 1 },
    topStocks: { [company]: 1.0 },
  };
}

function matchIndexTemplateByName(upper: string): Omit<SecurityLookThroughProfile, 'source'> | null {
  if (upper.includes('NASDAQ')) return IDX_NASDAQ_100;
  if (upper.includes('S&P 500') || upper.includes('S&P500')) return IDX_SP500;
  if (upper.includes('ALL-WORLD') || upper.includes('ACWI') || upper.includes('A.W.') || upper.includes('A.C.W.')) {
    if (upper.includes('DIV') || upper.includes('H.D.Y.')) return IDX_WORLD_HIGH_DIV;
    return IDX_ACWI;
  }
  if (upper.includes('EMERGING') || upper.includes('EMIMI') || upper.includes('EM IMI') || upper.includes('MSCI EM') || upper.includes('FTSE EM')) {
    return IDX_EM;
  }
  // EURO STOXX 50 MUST be checked before generic EURO STOXX / STOXX Europe 600 (ASML is ~8.5% vs ~2.6%!)
  if (
    upper.includes('EURO STOXX 50') ||
    upper.includes('EUROSTOXX 50') ||
    upper.includes('EU.ST.50') ||
    upper.includes('E.STOXX 50') ||
    upper.includes('SX5E')
  ) {
    return IDX_EURO_STOXX_50;
  }
  if (
    upper.includes('EURO STOXX') ||
    upper.includes('EUROSTOXX') ||
    upper.includes('MSCI EMU') ||
    (/\bEMU\b/.test(upper) && !upper.includes('FTSE EM'))
  ) {
    return IDX_EURO_STOXX;
  }
  if (upper.includes('EUROPE') || upper.includes('STOXX') || upper.includes('DAX')) {
    return IDX_EUROPE_600;
  }
  if (upper.includes('WORLD')) {
    if (upper.includes('SMALL')) return IDX_WORLD_SMALL_CAP;
    if (upper.includes('IT') || upper.includes('TECH')) return IDX_WORLD_IT;
    if (upper.includes('HEALTH') || upper.includes('HCTR')) return IDX_WORLD_HEALTHCARE;
    if (upper.includes('DIV')) return IDX_WORLD_HIGH_DIV;
    return IDX_MSCI_WORLD;
  }
  if (upper.includes('REIT') || upper.includes('EPRA') || upper.includes('PROPERTY')) {
    return IDX_GLOBAL_REIT;
  }
  if (upper.includes('CLEAN ENERGY')) return IDX_CLEAN_ENERGY;
  if (upper.includes('SECURITY') || upper.includes('CYBER')) return IDX_DIGITAL_SECURITY;
  return null;
}

export function classifySecurityLookThrough(
  holding: SecurityHolding,
  override?: LookThroughOverride,
  liveCache?: Record<string, LiveEtfData>
): SecurityLookThroughProfile {
  if (override) {
    return {
      source: 'manual',
      label: `Manuell (${override.assetBucket} · ${override.regionBucket})`,
      assetClass: { [override.assetBucket]: 1 },
      regions: { [override.regionBucket]: 1 },
      currencies: { [override.currencyBucket]: 1 },
      sectors: { [override.sectorBucket]: 1 },
    };
  }

  const isin = holding.security.isin?.trim().toUpperCase() ?? '';
  const name = holding.security.name ?? '';
  const upper = name.toUpperCase();

  // 0. Fresh Live ETF data from IndexedDB cache (fetched directly or via /api/etf-info)
  const live = isin && liveCache ? liveCache[isin] : undefined;
  if (live) {
    const topStocks: Record<string, number> = {};
    for (const item of live.topHoldings) {
      // Defensive filter: never pollute Top-Einzeltitel with synthetic TRS/Swap entries (even from older caches)
      if (isSyntheticSwapHoldingName(item.name)) continue;
      const canonical = canonicalizeCompanyName(item.name, item.isin);
      topStocks[canonical] = (topStocks[canonical] ?? 0) + item.weight;
    }
    const fallback =
      ISIN_PROFILES[isin] ??
      matchIndexTemplateByName(`${live.indexName || ''} ${live.name || ''} ${upper}`.toUpperCase()) ??
      undefined;
    const hasValidCurrencies =
      Object.keys(live.currencies).length > 0 && (live.currencies['Sonstige'] ?? 0) < 0.95;
    const validHoldingCount = Object.keys(topStocks).length;

    // extraETF only exposes Top 10 holdings: preserve non-Top-10 index constituents (e.g. ASML, SAP,
    // Novo Nordisk in MSCI World / ACWI / Nasdaq-100) from our fallback template when their weight
    // is <= the 10th live holding, without ever overriding any live Top-10 weight!
    if (validHoldingCount > 0 && fallback?.topStocks) {
      const liveWeights = Object.values(topStocks);
      const minLiveWeight = liveWeights.length >= 8 ? Math.min(...liveWeights) : 0.015;
      for (const [company, w] of Object.entries(fallback.topStocks)) {
        if (topStocks[company] == null && w > 0 && w <= minLiveWeight * 1.15) {
          topStocks[company] = w;
        }
      }
    }

    const label = live.resolvedViaTwinIsin
      ? `Live via Index-Zwilling (${validHoldingCount} Top-Titel)`
      : validHoldingCount > 0
      ? `Live-ETF-Daten (${validHoldingCount} Top-Titel)`
      : 'Live-Regionen + Index-Fallback (Swap-ETF)';

    return {
      source: 'live',
      label,
      updatedAt: live.updatedAt,
      assetClass:
        Object.keys(live.assetClass).length > 0
          ? live.assetClass
          : fallback?.assetClass ?? { 'Aktien (ETFs)': 1 },
      regions:
        Object.keys(live.regions).length > 0
          ? live.regions
          : fallback?.regions ?? { 'USA / Nordamerika': 1 },
      currencies: hasValidCurrencies
        ? live.currencies
        : fallback?.currencies ?? { USD: 1 },
      sectors:
        Object.keys(live.sectors).length > 0
          ? live.sectors
          : fallback?.sectors ?? { 'IT & Technologie': 1 },
      topStocks: validHoldingCount > 0 ? topStocks : fallback?.topStocks,
    };
  }

  // 1. Exact ISIN match (offline baseline)
  if (isin && ISIN_PROFILES[isin]) {
    return { source: 'isin', ...ISIN_PROFILES[isin] };
  }

  // 2. Crypto detection
  if (
    upper.includes('BITCOIN') ||
    upper.includes('ETHEREUM') ||
    upper.includes('SOLANA') ||
    upper.includes('CRYPTO') ||
    /\b(BTC|ETH|SOL|XRP|ADA)\b/.test(upper)
  ) {
    return {
      source: 'index',
      label: 'Kryptowährung',
      assetClass: { Krypto: 1 },
      regions: { 'Pazifik / Sonstige': 1 },
      currencies: { USD: 1 },
      sectors: { 'Rohstoffe & Sonstige': 1 },
    };
  }

  // 3. Commodities / Gold
  if (upper.includes('GOLD') || upper.includes('SILBER') || upper.includes('SILVER') || upper.includes('EUWAX') || upper.includes('COMMODIT')) {
    return {
      source: 'index',
      label: 'Rohstoffe / Edelmetalle',
      assetClass: { Rohstoffe: 1 },
      regions: { 'Pazifik / Sonstige': 1 },
      currencies: { USD: 1 },
      sectors: { 'Rohstoffe & Sonstige': 1 },
    };
  }

  // 4. Bonds / Money Market
  if (
    upper.includes('OVERNIGHT') ||
    upper.includes('XEON') ||
    upper.includes('BOND') ||
    upper.includes('TREASURY') ||
    upper.includes('ANLEIHE') ||
    upper.includes('AGGREGATE') ||
    upper.includes('GOVT')
  ) {
    const isUsd = upper.includes('USD') || upper.includes('TREASURY');
    return {
      source: 'index',
      label: 'Anleihen / Geldmarkt',
      assetClass: { Anleihen: 1 },
      regions: isUsd ? { 'USA / Nordamerika': 1 } : { Europa: 1 },
      currencies: isUsd ? { USD: 1 } : { EUR: 1 },
      sectors: { Finanzen: 1 },
    };
  }

  // 5. Index / ETF name pattern matching
  const matchedTemplate = matchIndexTemplateByName(upper);
  if (matchedTemplate) {
    return { source: 'index', ...matchedTemplate };
  }

  // 6. Generic fallback via ISIN country prefix for single stocks
  const prefix = isin.slice(0, 2);
  let region: RegionBucket = 'Pazifik / Sonstige';
  let currency: CurrencyBucket = 'Sonstige';
  if (prefix === 'US' || prefix === 'CA') {
    region = 'USA / Nordamerika';
    currency = 'USD';
  } else if (['DE', 'FR', 'NL', 'IT', 'ES', 'AT', 'BE', 'FI', 'IE', 'LU'].includes(prefix)) {
    region = 'Europa';
    currency = 'EUR';
  } else if (prefix === 'CH') {
    region = 'Europa';
    currency = 'CHF';
  } else if (prefix === 'GB') {
    region = 'Europa';
    currency = 'GBP';
  } else if (['DK', 'SE', 'NO'].includes(prefix)) {
    region = 'Europa';
    currency = 'DKK / Nordics';
  } else if (prefix === 'JP') {
    region = 'Japan';
    currency = 'JPY';
  } else if (['CN', 'HK', 'KY', 'TW', 'KR', 'IN', 'BR'].includes(prefix)) {
    region = 'Schwellenländer (EM)';
    currency = ['CN', 'HK', 'KY'].includes(prefix) ? 'HKD / CNY' : 'Sonstige';
  }

  return {
    source: 'heuristic',
    label: `Heuristik (${prefix || 'Unbekannt'})`,
    assetClass: { Einzelaktien: 1 },
    regions: { [region]: 1 },
    currencies: { [currency]: 1 },
    sectors: { 'Rohstoffe & Sonstige': 1 },
    topStocks: { [canonicalizeCompanyName(name, isin)]: 1.0 },
  };
}

const BUCKET_COLORS: Record<string, string> = {
  // Asset classes
  'Aktien (ETFs)': '#6366f1',
  Einzelaktien: '#38bdf8',
  Cash: '#10b981',
  Anleihen: '#14b8a6',
  'Immobilien (REITs)': '#f59e0b',
  Rohstoffe: '#eab308',
  Krypto: '#f97316',
  // Regions
  'USA / Nordamerika': '#6366f1',
  Europa: '#38bdf8',
  'Schwellenländer (EM)': '#f59e0b',
  Japan: '#ec4899',
  'Pazifik / Sonstige': '#64748b',
  // Currencies
  USD: '#6366f1',
  EUR: '#10b981',
  'HKD / CNY': '#f59e0b',
  GBP: '#38bdf8',
  JPY: '#ec4899',
  CHF: '#ef4444',
  'DKK / Nordics': '#8b5cf6',
  Sonstige: '#64748b',
  // Sectors
  'IT & Technologie': '#6366f1',
  Finanzen: '#38bdf8',
  Kommunikation: '#ec4899',
  Gesundheit: '#10b981',
  Konsum: '#f59e0b',
  Industrie: '#8b5cf6',
  'Energie & Versorger': '#14b8a6',
  Immobilien: '#f97316',
  'Rohstoffe & Sonstige': '#64748b',
};

export function computeLookThroughReport(
  holdings: SecurityHolding[],
  accounts: AccountBalance[],
  overrides: Record<string, LookThroughOverride> = {},
  liveCache: Record<string, LiveEtfData> = {}
): LookThroughReport {
  const assetAcc = new Map<string, number>();
  const regionAcc = new Map<string, number>();
  const currencyAcc = new Map<string, number>();
  const sectorAcc = new Map<string, number>();

  const add = (map: Map<string, number>, key: string, val: number) => {
    if (val <= 0) return;
    map.set(key, (map.get(key) ?? 0) + val);
  };

  const classifiedHoldings: ClassifiedHoldingItem[] = [];
  let securitiesValue = 0;
  let coveredValue = 0;
  let regionBaseValue = 0;
  let equitySectorBaseValue = 0;

  // Overlap tracking: company -> { directValue, indirectValue, sources }
  const overlapMap = new Map<
    string,
    { directValue: number; indirectValue: number; sources: Set<string> }
  >();

  for (const h of holdings) {
    const val = h.marketValue;
    if (val <= 0.01) continue;
    securitiesValue += val;

    const profile = classifySecurityLookThrough(h, overrides[h.security.uuid], liveCache);
    if (profile.source !== 'heuristic') coveredValue += val;

    classifiedHoldings.push({
      securityUuid: h.security.uuid,
      name: h.security.name,
      isin: h.security.isin,
      marketValue: val,
      profile,
    });

    for (const [k, w] of Object.entries(profile.assetClass)) {
      add(assetAcc, k, val * (w ?? 0));
    }
    // Regions apply to Equities + REITs + Bonds (exclude Crypto & Commodities so they don't inflate "Pazifik / Sonstige")
    const regionEligibleShare =
      (profile.assetClass['Aktien (ETFs)'] ?? 0) +
      (profile.assetClass['Einzelaktien'] ?? 0) +
      (profile.assetClass['Immobilien (REITs)'] ?? 0) +
      (profile.assetClass['Anleihen'] ?? 0);
    if (regionEligibleShare > 0) {
      const regVal = val * regionEligibleShare;
      regionBaseValue += regVal;
      for (const [k, w] of Object.entries(profile.regions)) {
        add(regionAcc, k, regVal * (w ?? 0));
      }
    }
    for (const [k, w] of Object.entries(profile.currencies)) {
      add(currencyAcc, k, val * (w ?? 0));
    }

    // Sectors apply to equities + REITs (skip crypto/commodities/bonds so sector % is clean)
    const equityReitShare =
      (profile.assetClass['Aktien (ETFs)'] ?? 0) +
      (profile.assetClass['Einzelaktien'] ?? 0) +
      (profile.assetClass['Immobilien (REITs)'] ?? 0);
    if (equityReitShare > 0) {
      const secVal = val * equityReitShare;
      equitySectorBaseValue += secVal;
      for (const [k, w] of Object.entries(profile.sectors)) {
        add(sectorAcc, k, secVal * (w ?? 0));
      }
    }

    // Track company overlaps (canonicalized across direct stocks & live ETF holdings)
    if (profile.topStocks) {
      const isDirectStock = (profile.assetClass['Einzelaktien'] ?? 0) >= 0.99;
      for (const [rawCompany, weight] of Object.entries(profile.topStocks)) {
        const company = canonicalizeCompanyName(rawCompany, isDirectStock ? h.security.isin : undefined);
        let entry = overlapMap.get(company);
        if (!entry) {
          entry = { directValue: 0, indirectValue: 0, sources: new Set() };
          overlapMap.set(company, entry);
        }
        if (isDirectStock) {
          entry.directValue += val * weight;
        } else {
          entry.indirectValue += val * weight;
          entry.sources.add(h.security.name);
        }
      }
    }
  }

  // Add Cash accounts to Asset Class & Currency Exposure
  let cashTotal = 0;
  for (const a of accounts) {
    if (a.balanceInBase <= 0.01) continue;
    cashTotal += a.balanceInBase;
    add(assetAcc, 'Cash', a.balanceInBase);
    const accCcy = a.account.currencyCode.toUpperCase();
    const ccyKey: CurrencyBucket =
      accCcy === 'EUR'
        ? 'EUR'
        : accCcy === 'USD'
        ? 'USD'
        : accCcy === 'CHF'
        ? 'CHF'
        : accCcy === 'GBP'
        ? 'GBP'
        : accCcy === 'JPY'
        ? 'JPY'
        : accCcy === 'HKD' || accCcy === 'CNY' || accCcy === 'CNH'
        ? 'HKD / CNY'
        : accCcy === 'DKK' || accCcy === 'SEK' || accCcy === 'NOK'
        ? 'DKK / Nordics'
        : 'Sonstige';
    add(currencyAcc, ccyKey, a.balanceInBase);
  }

  const totalValue = securitiesValue + cashTotal;

  const toSlices = (map: Map<string, number>, denom: number): ExposureSlice[] =>
    Array.from(map.entries())
      .map(([name, value]) => ({
        name,
        value,
        pct: denom > 0 ? (value / denom) * 100 : 0,
        color: BUCKET_COLORS[name] ?? '#64748b',
      }))
      .sort((a, b) => b.value - a.value);

  // Build complete Overlap / single-company look-through list (sorted by combined weight)
  const overlaps: OverlapItem[] = Array.from(overlapMap.entries())
    .map(([company, d]) => {
      const total = d.directValue + d.indirectValue;
      return {
        company,
        directValue: d.directValue,
        indirectValue: d.indirectValue,
        totalValue: total,
        directPct: securitiesValue > 0 ? (d.directValue / securitiesValue) * 100 : 0,
        indirectPct: securitiesValue > 0 ? (d.indirectValue / securitiesValue) * 100 : 0,
        totalPct: securitiesValue > 0 ? (total / securitiesValue) * 100 : 0,
        sources: Array.from(d.sources),
      };
    })
    .filter((o) => o.totalValue > 1)
    .sort((a, b) => b.totalValue - a.totalValue);

  return {
    coveragePct: securitiesValue > 0 ? (coveredValue / securitiesValue) * 100 : 100,
    totalValue,
    securitiesValue,
    assetClasses: toSlices(assetAcc, totalValue),
    regions: toSlices(regionAcc, regionBaseValue),
    currencies: toSlices(currencyAcc, totalValue),
    sectors: toSlices(sectorAcc, equitySectorBaseValue),
    overlaps,
    classifiedHoldings,
  };
}
