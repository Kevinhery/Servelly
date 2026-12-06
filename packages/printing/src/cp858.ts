/**
 * Conversion du texte en page de code PC858 (latin + €), comprise par la
 * plupart des imprimantes thermiques ESC/POS (sélection : `ESC t 19`).
 * Les caractères absents de la table sont remplacés par « ? ».
 */
const TABLE: Record<string, number> = {
  Ç: 0x80,
  ü: 0x81,
  é: 0x82,
  â: 0x83,
  ä: 0x84,
  à: 0x85,
  å: 0x86,
  ç: 0x87,
  ê: 0x88,
  ë: 0x89,
  è: 0x8a,
  ï: 0x8b,
  î: 0x8c,
  ì: 0x8d,
  Ä: 0x8e,
  Å: 0x8f,
  É: 0x90,
  æ: 0x91,
  Æ: 0x92,
  ô: 0x93,
  ö: 0x94,
  ò: 0x95,
  û: 0x96,
  ù: 0x97,
  ÿ: 0x98,
  Ö: 0x99,
  Ü: 0x9a,
  ø: 0x9b,
  '£': 0x9c,
  Ø: 0x9d,
  '×': 0x9e,
  á: 0xa0,
  í: 0xa1,
  ó: 0xa2,
  ú: 0xa3,
  ñ: 0xa4,
  Ñ: 0xa5,
  ª: 0xa6,
  º: 0xa7,
  '¿': 0xa8,
  '®': 0xa9,
  '¬': 0xaa,
  '½': 0xab,
  '¼': 0xac,
  '¡': 0xad,
  '«': 0xae,
  '»': 0xaf,
  Á: 0xb5,
  Â: 0xb6,
  À: 0xb7,
  '©': 0xb8,
  Ê: 0xd2,
  Ë: 0xd3,
  È: 0xd4,
  '€': 0xd5,
  Í: 0xd6,
  Î: 0xd7,
  Ï: 0xd8,
  Ó: 0xe0,
  ß: 0xe1,
  Ô: 0xe2,
  Ò: 0xe3,
  Ú: 0xe9,
  Û: 0xea,
  Ù: 0xeb,
  '°': 0xf8,
  '·': 0xfa,
  '±': 0xf1,
};

/** Équivalents simples pour la typographie courante (espaces fines, guillemets…), par point de code. */
const FALLBACK_CODES: ReadonlyArray<[number, string]> = [
  [0x00a0, ' '], // espace insécable
  [0x202f, ' '], // espace fine insécable
  [0x2009, ' '], // espace fine
  [0x2018, "'"],
  [0x2019, "'"],
  [0x201c, '"'],
  [0x201d, '"'],
  [0x2013, '-'],
  [0x2014, '-'],
  [0x2026, '...'],
  [0x0152, 'OE'],
  [0x0153, 'oe'],
];
const FALLBACK: Record<string, string> = Object.fromEntries(
  FALLBACK_CODES.map(([code, text]) => [String.fromCodePoint(code), text]),
);

/** Remplace la typographie courante (espaces fines, guillemets…) par un équivalent imprimable. */
export function normalize(text: string): string {
  let out = '';
  for (const ch of text) out += FALLBACK[ch] ?? ch;
  return out;
}

export function encodeCp858(text: string): number[] {
  const out: number[] = [];
  for (const ch of normalize(text)) {
    const code = ch.codePointAt(0) ?? 63;
    if (code >= 0x20 && code < 0x7f) out.push(code);
    else if (ch === '\n') out.push(0x0a);
    else out.push(TABLE[ch] ?? 0x3f);
  }
  return out;
}

/** Longueur imprimée d'un texte (un caractère = une colonne). */
export function printedLength(text: string): number {
  return [...normalize(text)].length;
}
