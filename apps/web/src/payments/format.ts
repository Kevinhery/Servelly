/** Taux affiché : rate_scaled (CDF pour 1 USD × 10 000) → « 2 850 » ou « 2 850,5 » (sans flottant) */
export function formatRate(rateScaled: number, locale: string): string {
  const whole = new Intl.NumberFormat(locale).format(Math.floor(rateScaled / 10_000));
  const decimals = String(rateScaled % 10_000)
    .padStart(4, '0')
    .replace(/0+$/, '');
  const sep = locale.startsWith('fr') ? ',' : '.';
  return decimals ? `${whole}${sep}${decimals}` : whole;
}
