export function formatCurrency(
  value: number,
  currency = 'EUR',
  privacyMode = false,
  options?: { signed?: boolean; compact?: boolean; decimals?: number }
): string {
  if (privacyMode) return '•••• ' + (currency === 'EUR' ? '€' : currency);

  const absVal = Math.abs(value);
  const sign = options?.signed ? (value > 0 ? '+' : value < 0 ? '−' : '') : value < 0 ? '−' : '';

  if (options?.compact && absVal >= 1_000_000) {
    const formatted = new Intl.NumberFormat('de-DE', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 2,
    }).format(absVal / 1_000_000);
    return `${sign}${formatted} Mio. ${currency === 'EUR' ? '€' : currency}`;
  }
  if (options?.compact && absVal >= 10_000) {
    const formatted = new Intl.NumberFormat('de-DE', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    }).format(absVal / 1_000);
    return `${sign}${formatted} Tsd. ${currency === 'EUR' ? '€' : currency}`;
  }

  const decimals = options?.decimals ?? 2;
  const formatted = new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(absVal);

  return `${sign}${formatted}`;
}

export function formatPercent(value: number | null | undefined, signed = true, decimals = 2): string {
  if (value == null || !Number.isFinite(value)) return '–';
  const sign = signed ? (value > 0 ? '+' : value < 0 ? '−' : '') : value < 0 ? '−' : '';
  const formatted = new Intl.NumberFormat('de-DE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Math.abs(value));
  return `${sign}${formatted} %`;
}

export function formatShares(shares: number): string {
  return new Intl.NumberFormat('de-DE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: shares < 10 ? 4 : 2,
  }).format(shares);
}

export function formatShortDate(iso: string): string {
  if (!iso || iso.length < 10) return iso;
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y.slice(2)}`;
}

export function formatMonthLabel(ym: string): string {
  const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  const [y, m] = ym.split('-');
  const idx = Number(m) - 1;
  return `${MONTHS[idx] ?? m} ${y.slice(2)}`;
}

export const MONTH_NAMES_SHORT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
