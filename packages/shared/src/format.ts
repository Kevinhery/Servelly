/**
 * Affichage et saisie des montants et des heures dans l'interface.
 * Aucun nombre flottant : les montants restent des entiers en unité mineure
 * (CDF en francs, USD en cents) ; la saisie est lue comme du texte.
 */
export type CurrencyCode = 'CDF' | 'USD';

function groupDigits(value: number, locale: string): string {
  // Entier seulement : Intl ne sert qu'à grouper les milliers
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value);
}

/** 3000 CDF → « 3 000 FC » ; 550 USD → « 5,50 $ » (fr) ou « $5.50 » (en) */
export function formatMoney(amount: number, currency: CurrencyCode, locale = 'fr'): string {
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  if (currency === 'CDF') return `${sign}${groupDigits(abs, locale)} FC`;
  const major = Math.trunc(abs / 100);
  const cents = String(abs % 100).padStart(2, '0');
  if (locale.startsWith('en')) return `${sign}$${groupDigits(major, locale)}.${cents}`;
  return `${sign}${groupDigits(major, locale)},${cents} $`;
}

/** Montant en unité mineure → texte modifiable (« 3000 », « 5.50 ») */
export function moneyToInput(amount: number, currency: CurrencyCode): string {
  if (currency === 'CDF') return String(amount);
  return `${Math.trunc(amount / 100)}.${String(amount % 100).padStart(2, '0')}`;
}

/**
 * Texte saisi → entier en unité mineure, ou null si invalide.
 * « 3 000 » → 3000 CDF ; « 5,5 » → 550 USD. Pas de centimes en CDF.
 */
export function parseMoneyInput(text: string, currency: CurrencyCode): number | null {
  const clean = text.replace(/[\s\u00a0\u202f]/g, '');
  const match = /^(\d{1,12})(?:[.,](\d{1,2}))?$/.exec(clean);
  if (!match) return null;
  const [, major = '0', minor] = match;
  if (currency === 'CDF') {
    if (minor !== undefined && !/^0+$/.test(minor)) return null;
    return Number(major);
  }
  return Number(major) * 100 + Number((minor ?? '0').padEnd(2, '0'));
}

/** 1050 → « 17:30 » */
export function minuteToTime(minute: number): string {
  return `${String(Math.trunc(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** « 17:30 » → 1050, ou null si invalide */
export function timeToMinute(text: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Lot F — les 12 derniers mois « AAAA-MM », du plus ancien au mois de `now` (UTC) */
export function lastMonths(now: Date, count = 12): string[] {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - (count - 1 - i), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}
