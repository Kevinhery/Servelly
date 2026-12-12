/**
 * Encodeur ESC/POS maison (ARCHITECTURE §4) : texte, gras, double taille,
 * alignement, coupe, ouverture du tiroir (`ESC p`), QR code.
 * Produit un flux d'octets ; l'envoi passe par un `PrinterTransport`.
 */
import { encodeCp858 } from './cp858';

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export type Align = 'left' | 'center' | 'right';

export class EscPos {
  private readonly bytes: number[] = [];

  /** Réinitialise l'imprimante et choisit la page de code PC858 (accents, €). */
  init(): this {
    this.bytes.push(ESC, 0x40, ESC, 0x74, 19);
    return this;
  }

  text(value: string): this {
    this.bytes.push(...encodeCp858(value));
    return this;
  }

  line(value = ''): this {
    return this.text(value).feed(1);
  }

  feed(lines = 1): this {
    for (let i = 0; i < lines; i++) this.bytes.push(LF);
    return this;
  }

  bold(on: boolean): this {
    this.bytes.push(ESC, 0x45, on ? 1 : 0);
    return this;
  }

  /** Taille des caractères : 1 (normale) ou 2 (double) en largeur et en hauteur. */
  size(width: 1 | 2, height: 1 | 2): this {
    this.bytes.push(GS, 0x21, ((width - 1) << 4) | (height - 1));
    return this;
  }

  align(value: Align): this {
    this.bytes.push(ESC, 0x61, value === 'left' ? 0 : value === 'center' ? 1 : 2);
    return this;
  }

  /** Avance le papier puis coupe (coupe partielle, la plus répandue). */
  cut(): this {
    this.bytes.push(GS, 0x56, 0x42, 3);
    return this;
  }

  /** F3.8 — impulsion d'ouverture du tiroir-caisse (broche 2, 100 ms / 200 ms). */
  openDrawer(pin: 0 | 1 = 0): this {
    this.bytes.push(ESC, 0x70, pin, 50, 100);
    return this;
  }

  /** QR code (modèle 2, correction M) ; données en ASCII. */
  qr(data: string, moduleSize = 6): this {
    const payload = encodeCp858(data);
    const len = payload.length + 3;
    this.bytes.push(GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00); // modèle 2
    this.bytes.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, moduleSize); // taille des modules
    this.bytes.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31); // correction M
    this.bytes.push(GS, 0x28, 0x6b, len & 0xff, len >> 8, 0x31, 0x50, 0x30, ...payload);
    this.bytes.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30); // impression
    return this;
  }

  /**
   * Lot B — image noir et blanc (logo) : `GS v 0`, 1 bit par point, ligne par
   * ligne, `width` multiple de 8. Commande comprise par les imprimantes ESC/POS courantes.
   */
  image(width: number, height: number, data: ArrayLike<number>): this {
    const x = width / 8;
    this.bytes.push(GS, 0x76, 0x30, 0, x & 0xff, x >> 8, height & 0xff, height >> 8);
    return this.raw(data);
  }

  /** Octets bruts (extension : logo bitmap préparé ailleurs). */
  raw(data: ArrayLike<number>): this {
    for (let i = 0; i < data.length; i++) this.bytes.push((data[i] ?? 0) & 0xff);
    return this;
  }

  toBytes(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}
