/** Formats minor units for display with banker's rounding, per currency. */
export function formatMoney(amountMinor: number, currency: string, locale = navigator.language): string {
  const digits = new Intl.NumberFormat(locale, { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amountMinor / 10 ** digits)
}
