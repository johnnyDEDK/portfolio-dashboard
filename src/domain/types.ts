import type { ProAuditReport } from './proAudit';

export interface HistoricalPrice {
  epochDay: number;
  date: string; // YYYY-MM-DD
  close: number;
}

export interface Security {
  uuid: string;
  name: string;
  currencyCode: string;
  targetCurrencyCode?: string;
  isin?: string;
  tickerSymbol?: string;
  wkn?: string;
  feed?: string;
  coinGeckoId?: string;
  note?: string;
  isRetired: boolean;
  prices: HistoricalPrice[];
  latest?: HistoricalPrice;
  mergedAliases?: string[]; // names of duplicate PP entries merged via identical ISIN/WKN
}

export interface Account {
  uuid: string;
  name: string;
  currencyCode: string;
  note?: string;
  isRetired: boolean;
}

export interface Portfolio {
  uuid: string;
  name: string;
  note?: string;
  isRetired: boolean;
  referenceAccountUuid?: string;
}

export type TransactionType =
  | 'PURCHASE'
  | 'SALE'
  | 'INBOUND_DELIVERY'
  | 'OUTBOUND_DELIVERY'
  | 'SECURITY_TRANSFER'
  | 'CASH_TRANSFER'
  | 'DEPOSIT'
  | 'REMOVAL'
  | 'DIVIDEND'
  | 'INTEREST'
  | 'INTEREST_CHARGE'
  | 'TAX'
  | 'TAX_REFUND'
  | 'FEE'
  | 'FEE_REFUND';

export type TransactionUnitType = 'GROSS_VALUE' | 'TAX' | 'FEE';

export interface TransactionUnit {
  type: TransactionUnitType;
  amount: number;
  currencyCode: string;
  fxAmount?: number;
  fxCurrencyCode?: string;
  fxRateToBase?: number;
}

export interface Transaction {
  uuid: string;
  type: TransactionType;
  accountUuid?: string;
  portfolioUuid?: string;
  otherAccountUuid?: string;
  otherPortfolioUuid?: string;
  otherUuid?: string;
  date: string; // YYYY-MM-DD
  timestamp: number; // ms
  currencyCode: string;
  amount: number;
  shares: number;
  note?: string;
  securityUuid?: string;
  units: TransactionUnit[];
  source?: string;
}

export interface TaxonomyAssignment {
  investmentVehicleUuid: string;
  weight: number; // 0..1
  rank: number;
}

export interface TaxonomyClassification {
  id: string;
  parentId?: string;
  name: string;
  note?: string;
  color: string;
  weight: number; // 0..1 (target weight in taxonomy)
  rank: number;
  assignments: TaxonomyAssignment[];
}

export interface Taxonomy {
  id: string;
  name: string;
  dimensions: string[];
  classifications: TaxonomyClassification[];
}

export interface Watchlist {
  name: string;
  securityUuids: string[];
}

export interface PPDashboardWidget {
  type: string;
  label: string;
  configuration: Record<string, string>;
}

export interface PPDashboardColumn {
  weight: number;
  widgets: PPDashboardWidget[];
}

export interface PPDashboard {
  id: string;
  name: string;
  columns: PPDashboardColumn[];
}

export interface PortfolioClient {
  version: number;
  baseCurrency: string;
  securities: Security[];
  accounts: Account[];
  portfolios: Portfolio[];
  transactions: Transaction[];
  taxonomies: Taxonomy[];
  watchlists: Watchlist[];
  dashboards: PPDashboard[];
  properties: Record<string, string>;
}

// --- Calculated Domain Models ---

export type TimeRangeKey = '1M' | '3M' | '6M' | 'YTD' | '1Y' | '3Y' | '5Y' | 'ALL';

export interface SecurityHolding {
  security: Security;
  shares: number;
  currentPrice: number; // in security currency
  currentPriceInBase: number;
  marketValue: number; // in base currency
  costBasis: number; // FIFO cost basis in base currency
  avgBuyPrice: number; // costBasis / shares in base currency
  unrealizedGain: number;
  unrealizedGainPct: number;
  realizedGain: number;
  dividendsReceived: number;
  feesPaid: number;
  taxesPaid: number;
  xirrPct: number | null; // annualized XIRR p.a. incl. dividends for this security
  xirrExDivPct: number | null; // annualized XIRR p.a. excl. dividends (pure price/trade return)
  weightPct: number; // 0..100 of total securities or total net worth
  dayChangePct: number | null;
  dayChangeValue: number | null;
}

export interface AccountBalance {
  account: Account;
  balance: number; // in account currency
  balanceInBase: number;
}

export interface TimeSeriesPoint {
  date: string; // YYYY-MM-DD
  totalValue: number;
  securitiesValue: number;
  cashValue: number;
  investedCapital: number; // cumulative net external cashflows
  gain: number;
  ttwrorPct: number; // cumulative TTWROR % from range start
}

export interface PerformanceSummary {
  totalValue: number;
  startTotalValue: number;
  securitiesValue: number;
  cashValue: number;
  securitiesDeltaInRange: number;
  cashDeltaInRange: number;
  investedCapital: number;
  openCostBasisTotal: number;
  netFlowsInRange: number;
  netSecuritiesInvestedInRange: number;
  totalGain: number;
  unrealizedGain: number;
  realizedGain: number;
  dividendsTotal: number;
  interestTotal: number;
  feesTotal: number;
  taxesTotal: number;
  ttwrorPct: number;
  ttwrorAnnualizedPct: number | null;
  irrPct: number | null; // annualized IZF / XIRR
  dayChangeValue: number;
  dayChangePct: number;
  maxDrawdownPct: number;
  rangeStart: string;
  rangeEnd: string;
  timeSeries: TimeSeriesPoint[];
}

export interface DividendMonthlyPoint {
  month: string; // YYYY-MM
  year: number;
  monthIndex: number; // 0..11
  gross: number;
  taxes: number;
  net: number;
  interest: number;
}

export interface DividendYearlyPoint {
  year: number;
  net: number;
  gross: number;
  taxes: number;
  interest: number;
  monthlyAvg: number;
  byMonth: number[]; // length 12
}

export interface DividendBySecurity {
  securityUuid: string;
  name: string;
  net: number;
  gross: number;
  taxes: number;
  count: number;
  yieldOnCostPct: number | null;
}

export interface DividendSummary {
  totalNet: number;
  totalGross: number;
  totalTaxes: number;
  totalInterest: number;
  trailing12MonthsNet: number;
  ytdNet: number;
  monthly: DividendMonthlyPoint[];
  yearly: DividendYearlyPoint[];
  bySecurity: DividendBySecurity[];
}

export interface AllocationNode {
  id: string;
  name: string;
  color: string;
  value: number;
  actualPct: number; // 0..100
  targetPct: number | null; // 0..100 if configured
  deltaValue: number | null; // targetValue - actualValue (rebalancing amount)
  children: AllocationNode[];
}

export interface TaxonomyAllocation {
  taxonomyId: string;
  taxonomyName: string;
  totalClassifiedValue: number;
  unclassifiedValue: number;
  nodes: AllocationNode[];
}

export interface BenchmarkCandidate {
  id: string;
  name: string;
  isin?: string;
  ticker?: string;
  kind: 'security' | 'synthetic';
  priceStartDate?: string;
  priceEndDate?: string;
  priceCount: number;
  isHeld: boolean;
  marketValue: number;
}

export interface BenchmarkMetrics {
  id: string;
  name: string;
  color: string;
  kind: 'portfolio' | 'security' | 'synthetic';
  ttwrorPct: number;
  ttwrorAnnualizedPct: number | null;
  xirrPct: number | null;
  alphaTtwrorPct: number;
  alphaXirrPct: number | null;
  maxDrawdownPct: number;
  volatilityPct: number | null;
  beta: number | null;
  correlation: number | null;
  upCapturePct: number | null;
  downCapturePct: number | null;
  hypotheticalEndValue: number | null;
  hypotheticalDiffValue: number | null;
  coverageWarning?: string;
}

export interface BenchmarkComparisonResult {
  range: TimeRangeKey;
  rangeStart: string;
  rangeEnd: string;
  portfolio: BenchmarkMetrics;
  benchmarks: BenchmarkMetrics[];
  ttwrorSeries: Array<Record<string, number | string>>;
  wealthSeries: Array<Record<string, number | string>>;
}

// --- Deep Financial Analytics Models ---

export interface UnderwaterPoint {
  date: string;
  drawdownPct: number; // <= 0
}

export interface MonthlyReturnYearRow {
  year: number;
  months: Array<number | null>; // 12 entries (0..11), % return
  yearReturnPct: number;
}

export interface RollingReturnStats {
  windowYears: 1 | 3 | 5;
  minPct: number;
  medianPct: number;
  maxPct: number;
  positiveSharePct: number;
  series: Array<{ date: string; cagrPct: number }>;
}

export interface RiskAnalytics {
  cagrPct: number | null;
  volatilityPct: number | null;
  semivolatilityPct: number | null;
  sharpeRatio0: number | null; // rf = 0% (Portfolio Performance default)
  sharpeRatio2: number | null; // rf = 2%
  sortinoRatio: number | null; // rf = 0%
  calmarRatio: number | null;
  maxDrawdownPct: number;
  maxDrawdownDurationDays: number;
  currentDrawdownPct: number;
  daysSincePeak: number;
  bestMonth: { ym: string; pct: number } | null;
  worstMonth: { ym: string; pct: number } | null;
  positiveMonthsPct: number;
  underwaterSeries: UnderwaterPoint[];
  monthlyHeatmap: MonthlyReturnYearRow[];
  rolling: RollingReturnStats[];
}

export interface CashRatioPoint {
  date: string;
  cashPct: number;
  cashValue: number;
  securitiesValue: number;
}

export interface YearlyCapitalVelocity {
  year: number;
  netDeposits: number;
  investmentGain: number;
  endValue: number;
}

export interface CashAndTaxAnalytics {
  // Securities-only vs Total Portfolio
  totalTtwrorPct: number;
  totalTtwrorPaPct: number | null;
  totalXirrPct: number | null;
  totalMaxDrawdownPct: number;
  securitiesOnlyTtwrorPct: number;
  securitiesOnlyTtwrorPaPct: number | null;
  securitiesOnlyXirrPct: number | null;
  securitiesOnlyMaxDrawdownPct: number;
  cashDragPaPct: number | null; // totalTtwrorPa - securitiesOnlyTtwrorPa
  drawdownCushionPct: number; // |secMaxDD| - |totalMaxDD|
  // Cash ratio history
  currentCashPct: number;
  avgCashPct: number;
  minCashPct: number;
  maxCashPct: number;
  cashRatioSeries: CashRatioPoint[];
  // Savings vs Compounding
  yearlyVelocity: YearlyCapitalVelocity[];
  avgMonthlySavingsLast12M: number;
  avgMonthlySavingsLast3Y: number;
  crossoverYearsCount: number;
  // Tax & Real Return
  unrealizedGainEtf: number;
  unrealizedGainOther: number;
  cumulativeInflationPct: number;
  realTtwrorPct: number;
  realCagrPct: number | null;
  spanYears: number;
}

export interface SecurityAttributionItem {
  securityUuid: string;
  name: string;
  isOpen: boolean;
  marketValue: number;
  weightPct: number;
  totalContribution: number; // unrealized + realized + dividends - standalone taxes/fees
  unrealizedGain: number;
  realizedGain: number;
  dividendsReceived: number;
  xirrPct: number | null;
}

export interface CorrelationMatrixData {
  labels: string[];
  shortLabels: string[];
  matrix: Array<Array<number | null>>; // NxN in [-1, 1]
  avgPairwiseCorrelation: number | null;
}

export interface ClosedPositionPostMortem {
  securityUuid: string;
  name: string;
  lastSaleDate: string;
  sharesSoldLastCycle: number;
  realizedGain: number;
  proceedsAtSale: number;
  valueIfHeldToday: number;
  missedOrSavedValue: number; // proceedsAtSale - valueIfHeldToday (+ = good sell, - = sold too early)
  missedOrSavedPct: number;
}

export interface AttributionAnalytics {
  totalPortfolioGain: number;
  contributions: SecurityAttributionItem[];
  top5GainSharePct: number;
  top5WeightPct: number;
  top10WeightPct: number;
  hhi: number; // 0..1
  effectivePositions: number; // 1 / hhi
  smallTailCount: number; // open holdings with < 1% weight
  smallTailWeightPct: number;
  correlation: CorrelationMatrixData;
  closedPostMortem: ClosedPositionPostMortem[];
  closedPostMortemNetDiff: number;
}

export interface DeepAnalytics {
  risk: RiskAnalytics;
  cashAndTax: CashAndTaxAnalytics;
  attribution: AttributionAnalytics;
}

export interface PortfolioSnapshot {
  client: PortfolioClient;
  asOfDate: string;
  baseCurrency: string;
  holdings: SecurityHolding[];
  closedHoldings: SecurityHolding[];
  accounts: AccountBalance[];
  dividends: DividendSummary;
  allocations: TaxonomyAllocation[];
  benchmarkCandidates: BenchmarkCandidate[];
  getPerformance: (range: TimeRangeKey) => PerformanceSummary;
  getDailyTtwrorIndex: (
    range: TimeRangeKey
  ) => Array<{ epochDay: number; date: string; ttwrorIndex: number }>;
  compareBenchmarks: (range: TimeRangeKey, benchmarkIds: string[]) => BenchmarkComparisonResult;
  getDeepAnalytics: () => DeepAnalytics;
  getProAudit: () => ProAuditReport;
}
