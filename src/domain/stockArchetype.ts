import type { SecurityFundamentals } from './fundamentalsMapper';

export type StockArchetypeId =
  | 'FINANCIAL'
  | 'HIGH_GROWTH_TECH'
  | 'QUALITY_COMPOUNDER'
  | 'CYCLICAL'
  | 'REIT_UTILITY'
  | 'DEFENSIVE_INCOME'
  | 'ETF'
  | 'CRYPTO';

export type MetricId =
  | 'peTtm'
  | 'pegRatio'
  | 'evToEbitda'
  | 'psRatio'
  | 'pbRatio'
  | 'fcfYieldPct'
  | 'roicPct'
  | 'roePct'
  | 'grossMarginPct'
  | 'operatingMarginPct'
  | 'fcfMarginPct'
  | 'ruleOf40'
  | 'revenueGrowthYoYPct'
  | 'epsGrowthYoYPct'
  | 'debtToEquity'
  | 'currentRatio'
  | 'dividendYieldPct';

/**
 * How a fundamental metric applies to a given stock archetype:
 * - 'primary'   : Core valuation/quality anchor for this business model (high weight)
 * - 'secondary' : Useful supporting context (moderate weight)
 * - 'caution'   : Structurally noisy or inverted (e.g. cyclical TTM P/E peak trap) — dampened
 * - 'na'        : Structurally invalid/meaningless for this archetype — excluded from score & neutral in UI
 */
export type MetricApplicability = 'primary' | 'secondary' | 'caution' | 'na';

export interface PillarWeights {
  valuation: number;
  quality: number;
  technical: number;
  growth: number;
  analyst: number;
  riskFit: number;
}

export interface StockArchetypeProfile {
  id: StockArchetypeId;
  label: string;
  shortLabel: string;
  badgeTone: 'indigo' | 'emerald' | 'sky' | 'amber' | 'violet' | 'teal' | 'slate';
  description: string;
  /** Human-readable list of the 3–4 primary metrics driving the fundamental score */
  primaryMetricsSummary: string;
  /** Human-readable list of metrics explicitly excluded as N/A for this archetype */
  excludedMetricsSummary: string | null;
  /** Honest disclosure of archetype-critical data unavailable in the TTM scanner feed */
  dataGapCaveat: string | null;
  pillarWeights: PillarWeights;
  metricApplicability: Record<MetricId, MetricApplicability>;
}

const ARCHETYPE_PROFILES: Record<StockArchetypeId, StockArchetypeProfile> = {
  FINANCIAL: {
    id: 'FINANCIAL',
    label: 'Bank / Versicherung',
    shortLabel: 'Finanzwert',
    badgeTone: 'amber',
    description:
      'Banken, Versicherer & Rückversicherer nutzen Kundeneinlagen und Prämienreserven als operatives Kapital. Klassische Industrie-Kennzahlen (EV/EBITDA, Verschuldungsgrad, Current Ratio, ROIC, Rule of 40) sind bilanziell nicht sinnvoll und werden ausgeblendet.',
    primaryMetricsSummary: 'KBV relativ zum ROE (Justified P/B), ROE, KGV, Nettomarge & Dividendenrendite',
    excludedMetricsSummary: 'EV/EBITDA, ROIC, Brutto-/Op.-/FCF-Marge, FCF-Rendite, Debt/Equity, Current Ratio, KUV, Rule of 40',
    dataGapCaveat:
      'TTM-Feed enthält keine bankspezifischen Kernquoten (CET1-Quote, Nettozinsmarge) bzw. Combined Ratio bei Versicherern — Bewertung stützt sich auf KBV-vs.-ROE-Relation & KGV.',
    pillarWeights: {
      valuation: 0.28,
      quality: 0.24,
      technical: 0.18,
      growth: 0.08,
      analyst: 0.12,
      riskFit: 0.10,
    },
    metricApplicability: {
      peTtm: 'primary',
      pegRatio: 'secondary',
      evToEbitda: 'na',
      psRatio: 'na',
      pbRatio: 'primary',
      fcfYieldPct: 'na',
      roicPct: 'na',
      roePct: 'primary',
      grossMarginPct: 'na',
      operatingMarginPct: 'na',
      fcfMarginPct: 'na',
      ruleOf40: 'na',
      revenueGrowthYoYPct: 'secondary',
      epsGrowthYoYPct: 'secondary',
      debtToEquity: 'na',
      currentRatio: 'na',
      dividendYieldPct: 'primary',
    },
  },

  HIGH_GROWTH_TECH: {
    id: 'HIGH_GROWTH_TECH',
    label: 'High-Growth / Deep Tech',
    shortLabel: 'High-Growth',
    badgeTone: 'violet',
    description:
      'Schnell wachsende Software-, Cloud-, KI- oder Plattformunternehmen reinvestieren stark in Wachstum & F&E. TTM-KGV und Dividenden greifen hier zu kurz; entscheidend sind Umsatzdynamik, Rule of 40, KUV-zu-Wachstum und Bruttomarge.',
    primaryMetricsSummary: 'Umsatzwachstum YoY, Rule of 40, KUV ÷ Wachstum, Brutto- & FCF-Marge',
    excludedMetricsSummary: 'KBV, Dividendenrendite, EV/EBITDA (bei hoher Reinvestition)',
    dataGapCaveat:
      'Enthält Forward-Umsatz, F&E-Quote sowie (für US-Aktien via SEC EDGAR) exakte SBC-, Verwässerungs- & RPO-Auftragsbestandsdaten. Nur Net-Dollar-Retention (NDR) steht als Non-GAAP-KPI ausschließlich im Fließtext der Quartalsberichte.',
    pillarWeights: {
      valuation: 0.18,
      quality: 0.20,
      technical: 0.20,
      growth: 0.24,
      analyst: 0.10,
      riskFit: 0.08,
    },
    metricApplicability: {
      peTtm: 'caution',
      pegRatio: 'secondary',
      evToEbitda: 'na',
      psRatio: 'primary',
      pbRatio: 'na',
      fcfYieldPct: 'secondary',
      roicPct: 'secondary',
      roePct: 'secondary',
      grossMarginPct: 'primary',
      operatingMarginPct: 'secondary',
      fcfMarginPct: 'primary',
      ruleOf40: 'primary',
      revenueGrowthYoYPct: 'primary',
      epsGrowthYoYPct: 'secondary',
      debtToEquity: 'secondary',
      currentRatio: 'secondary',
      dividendYieldPct: 'na',
    },
  },

  QUALITY_COMPOUNDER: {
    id: 'QUALITY_COMPOUNDER',
    label: 'Qualitäts-Compounder',
    shortLabel: 'Compounder',
    badgeTone: 'emerald',
    description:
      'Hochprofitable Burggraben-Unternehmen mit starker Kapitalrendite (ROIC), Preissetzungsmacht und verlässlichem Free Cashflow. Bewertet im GARP-Verhältnis (PEG, FCF-Rendite, ROIC, Margen & organisches Wachstum).',
    primaryMetricsSummary: 'ROIC, PEG-Ratio, FCF-Rendite, Brutto-/FCF-Marge, Umsatz- & EPS-Wachstum',
    excludedMetricsSummary: 'KBV (bei Asset-Light/Rückkäufen verzerrt), Rule of 40 (außer Software)',
    dataGapCaveat:
      'Enthält Forward-KGV (FY+1), Forward-Umsatz & 5J-Umsatz-CAGR. Qualitative Faktoren (Burggraben, Preissetzungsmacht, Management) separat prüfen.',
    pillarWeights: {
      valuation: 0.24,
      quality: 0.26,
      technical: 0.18,
      growth: 0.14,
      analyst: 0.10,
      riskFit: 0.08,
    },
    metricApplicability: {
      peTtm: 'secondary',
      pegRatio: 'primary',
      evToEbitda: 'secondary',
      psRatio: 'secondary',
      pbRatio: 'na',
      fcfYieldPct: 'primary',
      roicPct: 'primary',
      roePct: 'secondary',
      grossMarginPct: 'primary',
      operatingMarginPct: 'primary',
      fcfMarginPct: 'primary',
      ruleOf40: 'na',
      revenueGrowthYoYPct: 'primary',
      epsGrowthYoYPct: 'primary',
      debtToEquity: 'secondary',
      currentRatio: 'secondary',
      dividendYieldPct: 'na',
    },
  },

  CYCLICAL: {
    id: 'CYCLICAL',
    label: 'Zykliker / Industrie',
    shortLabel: 'Zykliker',
    badgeTone: 'sky',
    description:
      'Konjunktur-, Fracht-, Rohstoff- oder Investitionsgüter-Titel durchlaufen Gewinnzyklen. Ein extrem niedriges TTM-KGV signalisiert oft ein Zyklus-Hoch (Falle!), kein Schnäppchen. Entscheidend sind EV/EBITDA, KBV, Bilanzsicherheit und Free Cashflow.',
    primaryMetricsSummary: 'EV/EBITDA, KBV, FCF-Rendite, Bilanz (Debt/Equity & Current Ratio), ROIC',
    excludedMetricsSummary: 'PEG-Ratio (bricht bei Gewinnzyklen), Rule of 40',
    dataGapCaveat:
      'Zykliker-Hinweis: TTM-KGV und TTM-EPS-Wachstum sind am Zyklus-Hoch optisch am besten (Falle) und am Tief am schlechtesten — mit Mid-Cycle-Margen & Auftragsbestand abgleichen.',
    pillarWeights: {
      valuation: 0.26,
      quality: 0.22,
      technical: 0.22,
      growth: 0.08,
      analyst: 0.10,
      riskFit: 0.12,
    },
    metricApplicability: {
      peTtm: 'caution',
      pegRatio: 'na',
      evToEbitda: 'primary',
      psRatio: 'secondary',
      pbRatio: 'primary',
      fcfYieldPct: 'primary',
      roicPct: 'primary',
      roePct: 'secondary',
      grossMarginPct: 'secondary',
      operatingMarginPct: 'primary',
      fcfMarginPct: 'secondary',
      ruleOf40: 'na',
      revenueGrowthYoYPct: 'secondary',
      epsGrowthYoYPct: 'caution',
      debtToEquity: 'primary',
      currentRatio: 'primary',
      dividendYieldPct: 'secondary',
    },
  },

  REIT_UTILITY: {
    id: 'REIT_UTILITY',
    label: 'Versorger / Infrastruktur / REIT',
    shortLabel: 'Versorger/REIT',
    badgeTone: 'teal',
    description:
      'Kapitalintensive, regulierte oder sachwertgedeckte Geschäftsmodelle (Energieversorger, Netze, Windparks, REITs). Höhere Verschuldung (D/E 0,8–2,0) und Current Ratio < 1 sind strukturell normal; entscheidend sind EV/EBITDA, Dividende, KBV und operative Marge.',
    primaryMetricsSummary: 'EV/EBITDA, Dividendenrendite, KBV, Operative Marge & FCF-Rendite',
    excludedMetricsSummary: 'PEG-Ratio, KUV, Current Ratio, Rule of 40',
    dataGapCaveat:
      'TTM-Feed enthält kein FFO/AFFO (REITs) und keine Zinsdeckungsquote (Interest Coverage) — Ausschüttungsdeckung und Refinanzierungskosten separat prüfen.',
    pillarWeights: {
      valuation: 0.26,
      quality: 0.22,
      technical: 0.18,
      growth: 0.08,
      analyst: 0.12,
      riskFit: 0.14,
    },
    metricApplicability: {
      peTtm: 'secondary',
      pegRatio: 'na',
      evToEbitda: 'primary',
      psRatio: 'na',
      pbRatio: 'primary',
      fcfYieldPct: 'primary',
      roicPct: 'secondary',
      roePct: 'secondary',
      grossMarginPct: 'na',
      operatingMarginPct: 'primary',
      fcfMarginPct: 'secondary',
      ruleOf40: 'na',
      revenueGrowthYoYPct: 'secondary',
      epsGrowthYoYPct: 'secondary',
      debtToEquity: 'secondary',
      currentRatio: 'na',
      dividendYieldPct: 'primary',
    },
  },

  DEFENSIVE_INCOME: {
    id: 'DEFENSIVE_INCOME',
    label: 'Defensiv / Dividenden-Wert',
    shortLabel: 'Defensiv',
    badgeTone: 'indigo',
    description:
      'Reife, cashflow-starke Substanz- und Dividendenwerte mit moderatem Wachstum. Bewertet nach FCF-Rendite, KGV, EV/EBITDA, Dividendenrendite, Kapitalrendite und Bilanzqualität — ohne Abzug für niedriges Umsatzwachstum.',
    primaryMetricsSummary: 'FCF-Rendite, KGV, EV/EBITDA, Dividendenrendite, ROIC & Bilanz',
    excludedMetricsSummary: 'Rule of 40, KUV',
    dataGapCaveat: null,
    pillarWeights: {
      valuation: 0.28,
      quality: 0.24,
      technical: 0.16,
      growth: 0.08,
      analyst: 0.10,
      riskFit: 0.14,
    },
    metricApplicability: {
      peTtm: 'primary',
      pegRatio: 'secondary',
      evToEbitda: 'primary',
      psRatio: 'na',
      pbRatio: 'secondary',
      fcfYieldPct: 'primary',
      roicPct: 'primary',
      roePct: 'secondary',
      grossMarginPct: 'secondary',
      operatingMarginPct: 'primary',
      fcfMarginPct: 'primary',
      ruleOf40: 'na',
      revenueGrowthYoYPct: 'secondary',
      epsGrowthYoYPct: 'secondary',
      debtToEquity: 'primary',
      currentRatio: 'secondary',
      dividendYieldPct: 'primary',
    },
  },

  ETF: {
    id: 'ETF',
    label: 'ETF / Indexfonds',
    shortLabel: 'ETF',
    badgeTone: 'slate',
    description:
      'Breit gestreuter Indexfonds. Bewertet anhand laufender Kostenquote (TER), Fondsvolumen (AUM), Index-KGV, Ausschüttung, Charttechnik und Depot-Korrelation.',
    primaryMetricsSummary: 'TER (Kostenquote), Fondsvolumen (AUM), Index-KGV, Trend & Depot-Fit',
    excludedMetricsSummary: 'Einzelaktien-Bilanzkennzahlen & Analysten-Kursziele',
    dataGapCaveat: null,
    pillarWeights: {
      valuation: 0.25,
      quality: 0.20,
      technical: 0.25,
      growth: 0.0,
      analyst: 0.0,
      riskFit: 0.30,
    },
    metricApplicability: {
      peTtm: 'primary',
      pegRatio: 'na',
      evToEbitda: 'na',
      psRatio: 'na',
      pbRatio: 'na',
      fcfYieldPct: 'na',
      roicPct: 'na',
      roePct: 'na',
      grossMarginPct: 'na',
      operatingMarginPct: 'na',
      fcfMarginPct: 'na',
      ruleOf40: 'na',
      revenueGrowthYoYPct: 'na',
      epsGrowthYoYPct: 'na',
      debtToEquity: 'na',
      currentRatio: 'na',
      dividendYieldPct: 'secondary',
    },
  },

  CRYPTO: {
    id: 'CRYPTO',
    label: 'Krypto-Asset',
    shortLabel: 'Krypto',
    badgeTone: 'amber',
    description:
      'Digitales Asset ohne Unternehmensgewinne oder Cashflows. Bewertet rein über Trend/Momentum, Volatilität, Depot-Korrelation und deutsche § 23 EStG 1-Jahres-Haltefrist.',
    primaryMetricsSummary: 'Trend (SMA 50/200), Momentum, Volatilität, Korrelation & § 23 EStG Frist',
    excludedMetricsSummary: 'Alle Unternehmens-Fundamentaldaten',
    dataGapCaveat: 'Krypto-Assets besitzen keine Fundamentaldaten — Bewertung basiert ausschließlich auf Technik, Risiko & Steuerfrist.',
    pillarWeights: {
      valuation: 0.0,
      quality: 0.0,
      technical: 0.55,
      growth: 0.0,
      analyst: 0.0,
      riskFit: 0.45,
    },
    metricApplicability: {
      peTtm: 'na',
      pegRatio: 'na',
      evToEbitda: 'na',
      psRatio: 'na',
      pbRatio: 'na',
      fcfYieldPct: 'na',
      roicPct: 'na',
      roePct: 'na',
      grossMarginPct: 'na',
      operatingMarginPct: 'na',
      fcfMarginPct: 'na',
      ruleOf40: 'na',
      revenueGrowthYoYPct: 'na',
      epsGrowthYoYPct: 'na',
      debtToEquity: 'na',
      currentRatio: 'na',
      dividendYieldPct: 'na',
    },
  },
};

export function getArchetypeProfile(id: StockArchetypeId): StockArchetypeProfile {
  return ARCHETYPE_PROFILES[id];
}

export function isMetricApplicable(archetypeId: StockArchetypeId, metric: MetricId): boolean {
  return ARCHETYPE_PROFILES[archetypeId].metricApplicability[metric] !== 'na';
}

export function getMetricApplicability(
  archetypeId: StockArchetypeId,
  metric: MetricId
): MetricApplicability {
  return ARCHETYPE_PROFILES[archetypeId].metricApplicability[metric];
}

/**
 * Computes the justified P/B multiple for a Financial (bank/insurer) using the
 * simplified Gordon Growth / Excess-Return relationship:
 *   Justified P/B ≈ (ROE - g) / (COE - g)
 * With COE = 10% and terminal growth g = 3%, denominator = 7%:
 *   ROE 10% -> justified P/B ~ 1.0x
 *   ROE 17% -> justified P/B ~ 2.0x
 *   ROE 24% -> justified P/B ~ 3.0x
 * Returns `pb / justifiedPb` where:
 *   < 0.80 = undervalued relative to ROE
 *   ~ 1.00 = fairly priced for its ROE
 *   > 1.35 = expensive relative to ROE
 */
export function computeFinancialPbToJustifiedRatio(
  pbRatio: number | null | undefined,
  roePct: number | null | undefined
): { justifiedPb: number; pbToJustified: number } | null {
  if (
    pbRatio == null ||
    roePct == null ||
    !Number.isFinite(pbRatio) ||
    !Number.isFinite(roePct) ||
    pbRatio <= 0
  ) {
    return null;
  }
  const coe = 10.0;
  const g = 3.0;
  // Floor justified P/B at 0.35x for very low ROE so ratio remains well-behaved
  const justifiedPb = Math.max(0.35, (roePct - g) / (coe - g));
  const pbToJustified = pbRatio / justifiedPb;
  return {
    justifiedPb: Number(justifiedPb.toFixed(2)),
    pbToJustified: Number(pbToJustified.toFixed(2)),
  };
}

/**
 * Deterministic valuation-archetype classifier using sector, industry, security name,
 * and financial lifecycle signals from TradingView / Yahoo Finance.
 */
export function classifyStockArchetype(
  fund: SecurityFundamentals | null,
  securityName: string,
  isEtf: boolean
): StockArchetypeProfile {
  const upperName = securityName.toUpperCase();
  if (
    /\b(BITCOIN|ETHEREUM|SOLANA|CRYPTO|BTC|ETH|SOL|XRP|ADA)\b/.test(upperName) &&
    !isEtf
  ) {
    return ARCHETYPE_PROFILES.CRYPTO;
  }
  if (isEtf || fund?.isEtf) {
    return ARCHETYPE_PROFILES.ETF;
  }

  const sector = (fund?.sector || '').toLowerCase();
  const industry = (fund?.industry || '').toLowerCase();
  const combined = `${sector} ${industry} ${securityName.toLowerCase()}`;

  // 1. REITs & Utilities (check before Financials because TradingView puts REITs under Finance!)
  if (
    sector.includes('utilit') ||
    sector.includes('real estate') ||
    industry.includes('reit') ||
    industry.includes('real estate') ||
    industry.includes('electric') ||
    industry.includes('water utilit') ||
    industry.includes('gas distributor') ||
    industry.includes('renewable') ||
    industry.includes('power') ||
    /\b(orsted|ørsted|nextera|rwe|e\.on|iberdrola|enel|vonovia|realty income|prologis)\b/i.test(
      securityName
    )
  ) {
    return ARCHETYPE_PROFILES.REIT_UTILITY;
  }

  // 2. Financials (Banks, Insurers, Reinsurers, Investment Banks, Asset Managers)
  if (
    sector.includes('financ') ||
    industry.includes('bank') ||
    industry.includes('insur') ||
    industry.includes('broker') ||
    industry.includes('capital market') ||
    industry.includes('credit') ||
    industry.includes('investment manager') ||
    /\b(allianz|münchener rück|munich re|jpmorgan|goldman sachs|deutsche bank|commerzbank|hannover rück|axa|zurich|berkshire|ubs|ing|bnp|hsbc|citigroup|morgan stanley|blackrock)\b/i.test(
      securityName
    )
  ) {
    return ARCHETYPE_PROFILES.FINANCIAL;
  }

  // 3. Cyclicals (Energy, Materials, Shipping/Marine, Airlines, Autos, Chemicals, Mining, Aerospace/Machinery)
  const isCyclicalSector =
    sector.includes('energy') ||
    sector.includes('mineral') ||
    sector.includes('material') ||
    sector.includes('transportation') ||
    sector.includes('process industries') ||
    sector.includes('producer manufacturing') ||
    industry.includes('marine') ||
    industry.includes('shipping') ||
    industry.includes('airline') ||
    industry.includes('auto') ||
    industry.includes('chemical') ||
    industry.includes('steel') ||
    industry.includes('mining') ||
    industry.includes('oil') ||
    industry.includes('aerospace') ||
    industry.includes('machinery') ||
    industry.includes('construction') ||
    /\b(maersk|møller|moller|bayer|basf|lufthansa|volkswagen|bmw|mercedes|porsche|mtu aero|rheinmetall|siemens energy|exxon|chevron|shell|bp|rio tinto|bhp|glencore)\b/i.test(
      securityName
    );

  // 4. Tech / Software / Internet / Biotech lifecycle split: HIGH_GROWTH_TECH vs QUALITY_COMPOUNDER
  // Note: TradingView names the Healthcare sector "Health Technology" — exclude it from software/tech!
  const isTechOrInnovation =
    !isCyclicalSector &&
    ((sector.includes('technology') && !sector.includes('health')) ||
      sector.includes('communications') ||
      industry.includes('software') ||
      industry.includes('internet') ||
      industry.includes('semiconductor') ||
      industry.includes('biotech') ||
      industry.includes('cloud') ||
      industry.includes('e-commerce') ||
      /\b(snowflake|mongodb|twilio|datadog|cloudflare|palantir|crowdstrike|sea ltd|meituan|xiaomi|shopify|uber|airbnb|spotify|nvidia|asml|microsoft|alphabet|google|meta|apple|amazon|salesforce|sap|tencent|servicenow)\b/i.test(
        securityName
      ));

  if (isTechOrInnovation) {
    if (!fund) {
      // Name-based fallback when fundamentals aren't loaded yet
      if (/\b(snowflake|mongodb|twilio|datadog|cloudflare|palantir|sea ltd|meituan|shopify|spotify)\b/i.test(securityName)) {
        return ARCHETYPE_PROFILES.HIGH_GROWTH_TECH;
      }
      return ARCHETYPE_PROFILES.QUALITY_COMPOUNDER;
    }

    const unprofitableOrThin =
      (fund.netMarginPct != null && fund.netMarginPct < 8) ||
      (fund.operatingMarginPct != null && fund.operatingMarginPct < 10) ||
      fund.peTtm == null ||
      fund.peTtm <= 0;

    const strongCompounderProfitability =
      (fund.roicPct != null && fund.roicPct >= 14) ||
      (fund.operatingMarginPct != null && fund.operatingMarginPct >= 20 && (fund.fcfMarginPct ?? 0) >= 15);

    const highGrowthSignal =
      (fund.revenueGrowthYoYPct != null && fund.revenueGrowthYoYPct >= 15) ||
      (fund.psRatio != null && fund.psRatio >= 7 && (fund.grossMarginPct ?? 0) >= 55);

    // Mature IT Services / Dividend Tech (e.g. IBM) -> Defensive Income
    if (
      (fund.revenueGrowthYoYPct == null || fund.revenueGrowthYoYPct < 8) &&
      (fund.dividendYieldPct != null && fund.dividendYieldPct >= 2.2) &&
      (fund.peTtm != null && fund.peTtm > 0 && fund.peTtm <= 35)
    ) {
      return ARCHETYPE_PROFILES.DEFENSIVE_INCOME;
    }

    if (unprofitableOrThin || (highGrowthSignal && !strongCompounderProfitability)) {
      return ARCHETYPE_PROFILES.HIGH_GROWTH_TECH;
    }
    return ARCHETYPE_PROFILES.QUALITY_COMPOUNDER;
  }

  if (isCyclicalSector) {
    // Exceptional wide-moat industrial with sustained ROIC >= 22% & high gross margin >= 50% can still be compounder,
    // otherwise treat as Cyclical so peak-earnings traps are caught.
    if (
      fund &&
      fund.roicPct != null &&
      fund.roicPct >= 22 &&
      fund.grossMarginPct != null &&
      fund.grossMarginPct >= 50
    ) {
      return ARCHETYPE_PROFILES.QUALITY_COMPOUNDER;
    }
    return ARCHETYPE_PROFILES.CYCLICAL;
  }

  // 5. Defensive / Dividend Staples & Telecom
  const isDefensiveSector =
    sector.includes('consumer non-durables') ||
    sector.includes('consumer defensive') ||
    sector.includes('consumer staples') ||
    industry.includes('telecom') ||
    industry.includes('beverage') ||
    industry.includes('household') ||
    industry.includes('food') ||
    industry.includes('tobacco') ||
    combined.includes('ibm');

  if (isDefensiveSector) {
    return ARCHETYPE_PROFILES.DEFENSIVE_INCOME;
  }

  // 6. Healthcare / MedTech / Consumer Services / General: split by moat/growth vs mature dividend
  if (fund) {
    if (
      (fund.dividendYieldPct != null && fund.dividendYieldPct >= 2.5) &&
      (fund.revenueGrowthYoYPct == null || fund.revenueGrowthYoYPct < 8)
    ) {
      return ARCHETYPE_PROFILES.DEFENSIVE_INCOME;
    }
    if (
      (fund.roicPct != null && fund.roicPct >= 14) ||
      (fund.grossMarginPct != null && fund.grossMarginPct >= 50) ||
      (fund.revenueGrowthYoYPct != null && fund.revenueGrowthYoYPct >= 10)
    ) {
      return ARCHETYPE_PROFILES.QUALITY_COMPOUNDER;
    }
    if (fund.operatingMarginPct != null && fund.operatingMarginPct < 10) {
      return ARCHETYPE_PROFILES.CYCLICAL;
    }
  }

  return ARCHETYPE_PROFILES.QUALITY_COMPOUNDER;
}
