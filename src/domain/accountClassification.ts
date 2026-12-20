export type AccountCategory =
  | 'LIQUID_CASH'
  | 'BROKER_CASH'
  | 'ROBO_ADVISOR'
  | 'P2P_ILLIQUID';

export const ACCOUNT_CATEGORY_LABELS: Record<AccountCategory, string> = {
  LIQUID_CASH: 'Liquides Cash',
  BROKER_CASH: 'Broker-Guthaben',
  ROBO_ADVISOR: 'Robo-Advisor (investiert)',
  P2P_ILLIQUID: 'P2P / Crowdlending (illiquide)',
};

const ROBO_ADVISOR_RE =
  /allvest|allest|quirion|ginmon|oskar|growney|liqid|visualvest|whitebox|scalable\s*wealth/i;

const P2P_ILLIQUID_RE =
  /mintos|crowdestor|reinvest24|bondora|estateguru|auxmoney|twino|viainvest|robocash|peerberry|lendermarket|swaper|iuvo|exporo|bergf[uü]rst|inrento|heavyfinance|income\s*marketplace/i;

const FOREIGN_NON_DE_WITHHOLDING_RE =
  /mintos|crowdestor|reinvest24|bondora|estateguru|twino|viainvest|robocash|peerberry|lendermarket|swaper|iuvo|etor+o|interactive\s*brokers|ibkr|degiro|captrader|lynx|freedom24|equate|computershare|schwab|coinbase|kraken|binance|revolut|wise\b/i;

const GERMAN_WITHHOLDING_RE =
  /trade\s*republic|consors|ing\b|comdirect|dkb|flatex|scalable|1822|ebase|fnz|smartbroker|baader|sbroker|postbank|sparkasse|volksbank|deutsche\s*bank|commerzbank|hypovereinsbank|hvb|n26|c24|onvista|maxblue|targobank|quirion|allvest|allest|finanzen\.net|zero\b|traders\s*place|justtrade/i;

const BROKER_CASH_RE = /etor+o|interactive\s*brokers|ibkr|degiro|freedom24|captrader|lynx/i;

/**
 * Classifies a Portfolio Performance Account into true Liquid Cash vs Broker Cash vs
 * invested Robo-Advisor vs illiquid P2P/Crowdlending.
 * Prevents Robo-Advisors (Allvest/Quirion) and illiquid P2P (Mintos/Crowdestor/Reinvest24)
 * from distorting cash ratio and cash-drag metrics!
 */
export function classifyAccountCategory(
  name: string,
  hasLinkedPortfolio = false
): AccountCategory {
  const trimmed = name.trim();
  if (ROBO_ADVISOR_RE.test(trimmed)) return 'ROBO_ADVISOR';
  if (P2P_ILLIQUID_RE.test(trimmed)) return 'P2P_ILLIQUID';
  if (BROKER_CASH_RE.test(trimmed)) return 'BROKER_CASH';
  if (hasLinkedPortfolio) return 'LIQUID_CASH';
  return 'LIQUID_CASH';
}

/** True only for genuinely liquid cash reserves (excludes Robo-Advisors & illiquid P2P) */
export function isLiquidCashCategory(category: AccountCategory): boolean {
  return category === 'LIQUID_CASH' || category === 'BROKER_CASH';
}

/**
 * Determines whether a bank/broker/account is a German domestic withholding institution
 * subject to § 43a Abs. 3 Satz 4 EStG (Verlustbescheinigung by Dec 15).
 * Foreign P2P/brokers (e.g. Mintos, Crowdestor, Reinvest24, eToro, IBKR, Equate) do NOT
 * withhold German Abgeltungsteuer and do NOT issue a Verlustbescheinigung — their income
 * and losses are always declared directly in Anlage KAP.
 */
export function isGermanWithholdingInstitution(
  name: string,
  hasGermanTaxWithheld = false
): boolean {
  const trimmed = name.trim();
  if (FOREIGN_NON_DE_WITHHOLDING_RE.test(trimmed)) return false;
  if (GERMAN_WITHHOLDING_RE.test(trimmed)) return true;
  return hasGermanTaxWithheld;
}
