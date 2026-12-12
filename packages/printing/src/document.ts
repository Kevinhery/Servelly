/**
 * Document d'impression indépendant de l'imprimante : une liste de blocs que
 * l'on rend en texte (aperçu, tests) ou en ESC/POS (imprimante).
 * Largeurs : 58 mm = 32 colonnes, 80 mm = 48 colonnes.
 */
import { normalize, printedLength } from './cp858';
import { EscPos, type Align } from './escpos';

export type PaperWidth = 58 | 80;
export const COLUMNS: Record<PaperWidth, number> = { 58: 32, 80: 48 };

export type Block =
  | { kind: 'text'; text: string; align?: Align; bold?: boolean; double?: boolean }
  /** Ligne déjà mise en forme (colonnes) : imprimée telle quelle */
  | { kind: 'pre'; text: string; bold?: boolean }
  | { kind: 'rule'; char?: string }
  | { kind: 'feed'; lines?: number }
  | { kind: 'qr'; data: string }
  /** Lot B — logo : 1 bit par point (1 = noir), `width` multiple de 8 */
  | { kind: 'image'; width: number; height: number; data: Uint8Array }
  | { kind: 'drawer' }
  | { kind: 'cut' };

export interface PrintDocument {
  width: PaperWidth;
  blocks: Block[];
}

/** Coupe un texte en lignes d'au plus `width` colonnes, mot par mot. */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of normalize(text).split('\n')) {
    let current = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      let w = word;
      // Mot plus long que la ligne : coupé net
      while (printedLength(w) > width) {
        if (current) {
          lines.push(current);
          current = '';
        }
        lines.push([...w].slice(0, width).join(''));
        w = [...w].slice(width).join('');
      }
      if (!w) continue;
      if (!current) current = w;
      else if (printedLength(current) + 1 + printedLength(w) <= width) current += ` ${w}`;
      else {
        lines.push(current);
        current = w;
      }
    }
    lines.push(current);
  }
  return lines;
}

/**
 * Libellé à gauche, valeur à droite sur la même ligne ; le libellé trop long
 * passe sur plusieurs lignes et la valeur reste sur la dernière.
 */
export function columns(left: string, right: string, width: number): string[] {
  const r = normalize(right);
  const room = width - printedLength(r) - 1;
  const parts = wrap(left, Math.max(8, room));
  const last = parts.pop() ?? '';
  const pad = width - printedLength(last) - printedLength(r);
  if (pad >= 1) return [...parts, last + ' '.repeat(pad) + r];
  return [...parts, last, ' '.repeat(Math.max(0, width - printedLength(r))) + r];
}

function alignLine(line: string, align: Align, width: number): string {
  const gap = Math.max(0, width - printedLength(line));
  if (align === 'center') return ' '.repeat(Math.floor(gap / 2)) + line;
  if (align === 'right') return ' '.repeat(gap) + line;
  return line;
}

/** Aperçu texte, ligne par ligne (tests, impression dans un fichier lisible). */
export function renderText(doc: PrintDocument): string {
  const width = COLUMNS[doc.width];
  const out: string[] = [];
  for (const b of doc.blocks) {
    switch (b.kind) {
      case 'text': {
        const cols = b.double ? Math.floor(width / 2) : width;
        for (const l of wrap(b.text, cols)) out.push(alignLine(l, b.align ?? 'left', cols));
        break;
      }
      case 'pre':
        out.push([...normalize(b.text)].slice(0, width).join(''));
        break;
      case 'rule':
        out.push((b.char ?? '-').repeat(width));
        break;
      case 'feed':
        for (let i = 0; i < (b.lines ?? 1); i++) out.push('');
        break;
      case 'qr':
        out.push(alignLine(`[QR ${b.data}]`, 'center', width));
        break;
      case 'image':
        out.push(alignLine('[LOGO]', 'center', width));
        break;
      case 'drawer':
      case 'cut':
        break;
    }
  }
  return `${out.join('\n')}\n`;
}

/** Flux ESC/POS prêt à envoyer à l'imprimante. */
export function renderEscPos(doc: PrintDocument): Uint8Array {
  const width = COLUMNS[doc.width];
  const p = new EscPos().init();
  for (const b of doc.blocks) {
    switch (b.kind) {
      case 'text': {
        const cols = b.double ? Math.floor(width / 2) : width;
        p.align(b.align ?? 'left')
          .bold(!!b.bold)
          .size(b.double ? 2 : 1, b.double ? 2 : 1);
        for (const l of wrap(b.text, cols)) p.line(l);
        p.bold(false).size(1, 1).align('left');
        break;
      }
      case 'pre':
        p.bold(!!b.bold)
          .line([...normalize(b.text)].slice(0, width).join(''))
          .bold(false);
        break;
      case 'rule':
        p.line((b.char ?? '-').repeat(width));
        break;
      case 'feed':
        p.feed(b.lines ?? 1);
        break;
      case 'qr':
        p.align('center').qr(b.data).feed(1).align('left');
        break;
      case 'image':
        p.align('center').image(b.width, b.height, b.data).align('left');
        break;
      case 'drawer':
        p.openDrawer();
        break;
      case 'cut':
        p.feed(3).cut();
        break;
    }
  }
  return p.toBytes();
}
