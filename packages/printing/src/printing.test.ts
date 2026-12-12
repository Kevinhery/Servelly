import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  columns,
  encodeCp858,
  EscPos,
  drawerDocument,
  FileTransport,
  kitchenTicketDocument,
  KITCHEN_LABELS_FR,
  LABELS_FR,
  receiptDocument,
  reportDocument,
  renderEscPos,
  renderText,
  TcpTransport,
  wrap,
  type ReceiptData,
} from './index';

const branding = {
  name: 'Chez Mama',
  headerLines: ['Av. du Commerce 12, Gombe', 'RCCM CD/KIN/00-0000'],
  footerLines: ['Merci et à bientôt !'],
};

const sample: ReceiptData = {
  kind: 'receipt',
  number: 'P1-000042',
  date: '06/12/2026 19:30',
  place: 'Table 4 · 3 couverts',
  waiter: 'Serveuse',
  station: 'P1',
  lines: [
    { quantity: 2, name: 'Primus 72 cl', amount: '6 000 FC' },
    {
      quantity: 1,
      name: 'Brochettes de chèvre sauce pili-pili',
      amount: '8 000 FC',
      details: ['Sans oignon'],
    },
  ],
  totals: [{ label: 'Total', value: '14 000 FC', bold: true }],
  payments: [
    { label: 'Espèces', value: '20 000 FC' },
    { label: 'Rendu', value: '6 000 FC' },
  ],
};

describe('page de code PC858', () => {
  it('encode accents et €, remplace l’inconnu par ?', () => {
    expect(encodeCp858('é')).toEqual([0x82]);
    expect(encodeCp858('€')).toEqual([0xd5]);
    expect(encodeCp858('à bientôt')).toEqual([
      0x85, 0x20, 0x62, 0x69, 0x65, 0x6e, 0x74, 0x93, 0x74,
    ]);
    expect(encodeCp858('漢')).toEqual([0x3f]);
    // Espace fine insécable des montants formatés en français
    expect(encodeCp858('6 000')).toEqual([0x36, 0x20, 0x30, 0x30, 0x30]);
  });
});

describe('mise en page', () => {
  it('coupe les lignes mot par mot', () => {
    expect(wrap('Brochettes de chèvre sauce pili-pili', 16)).toEqual([
      'Brochettes de',
      'chèvre sauce',
      'pili-pili',
    ]);
  });

  it('aligne libellé à gauche et montant à droite', () => {
    const [line] = columns('Total', '14 000 FC', 32);
    expect(line).toHaveLength(32);
    expect(line?.startsWith('Total')).toBe(true);
    expect(line?.endsWith('14 000 FC')).toBe(true);
  });

  it('garde le montant sur la dernière ligne d’un libellé long', () => {
    const lines = columns('1 x Brochettes de chèvre sauce pili-pili extra', '8 000 FC', 32);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.at(-1)?.endsWith('8 000 FC')).toBe(true);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(32);
  });
});

describe('F3.7 / F14.3 ticket client', () => {
  it('contient les mentions, les lignes, les totaux et le pied de page', () => {
    const text = renderText(receiptDocument(sample, branding, LABELS_FR, 58));
    expect(text).toContain('Chez Mama');
    expect(text).toContain('RCCM CD/KIN/00-0000');
    expect(text).toContain('FACTURE P1-000042');
    expect(text).toContain('Sans oignon');
    expect(text).toMatch(/Total\s+14 000 FC/);
    expect(text).toMatch(/Rendu\s+6 000 FC/);
    expect(text).toContain('Merci et à bientôt !');
    for (const l of text.split('\n')) expect(l.length).toBeLessThanOrEqual(32);
  });

  it('la note avant paiement le dit clairement', () => {
    const text = renderText(
      receiptDocument({ ...sample, kind: 'bill', payments: undefined }, branding, LABELS_FR),
    );
    expect(text).toContain('NOTE P1-000042');
    expect(text).toContain('ne vaut pas reçu');
  });

  it('la facture nominative porte le client ; un duplicata est marqué', () => {
    const text = renderText(
      receiptDocument(
        {
          ...sample,
          kind: 'invoice',
          reprint: true,
          customer: { name: 'Société Kivu SARL', lines: ['NIF A1234567B'] },
        },
        branding,
        LABELS_FR,
      ),
    );
    expect(text).toContain('FACTURE P1-000042');
    expect(text).toContain('DUPLICATA');
    expect(text).toContain('Client : Société Kivu SARL');
  });

  it('E13 (F15.1) — commande, TVA par taux, taux du jour', () => {
    const text = renderText(
      receiptDocument(
        {
          ...sample,
          number: 'FP1-000007',
          orderRef: 'P1-000042',
          taxes: [
            { label: 'Total HT CDF', value: '12 069 FC' },
            { label: 'TVA 16 % CDF', value: '1 931 FC' },
          ],
          rate: '1 $ = 2 800 FC',
        },
        branding,
        LABELS_FR,
        58,
      ),
    );
    expect(text).toContain('FACTURE FP1-000007');
    expect(text).toContain('Commande P1-000042');
    expect(text).toMatch(/TVA 16 % CDF\s+1 931 FC/);
    expect(text).toContain('Taux : 1 $ = 2 800 FC');
  });

  it('un avoir rappelle la facture d’origine', () => {
    const text = renderText(
      receiptDocument(
        { ...sample, kind: 'credit_note', number: 'AV-P1-000001', originalRef: 'FP1-000007' },
        branding,
        LABELS_FR,
      ),
    );
    expect(text).toContain('AVOIR AV-P1-000001');
    expect(text).toContain('Sur facture FP1-000007');
  });

  it('le flux ESC/POS initialise, choisit PC858 et coupe le papier', () => {
    const bytes = renderEscPos(receiptDocument(sample, branding, LABELS_FR));
    expect([...bytes.slice(0, 5)]).toEqual([0x1b, 0x40, 0x1b, 0x74, 19]);
    expect([...bytes.slice(-4)]).toEqual([0x1d, 0x56, 0x42, 3]);
  });
});

describe('F4.2 bon de préparation', () => {
  it('sans prix, en gros, avec les notes', () => {
    const doc = kitchenTicketDocument(
      {
        prepStation: 'Cuisine',
        number: 'P1-000042',
        place: 'Table 4',
        waiter: 'Serveuse',
        time: '19:31',
        lines: [{ quantity: 1, name: 'Poulet braisé', notes: ['Bien cuit'] }],
      },
      KITCHEN_LABELS_FR,
    );
    const text = renderText(doc);
    expect(text).toContain('CUISINE');
    expect(text).toContain('1 x Poulet braisé');
    expect(text).toContain('> Bien cuit');
    expect(text).not.toMatch(/FC|\$/);
  });
});

describe('F3.8 tiroir-caisse', () => {
  it('impulsion ESC p', () => {
    expect([...new EscPos().openDrawer().toBytes()]).toEqual([0x1b, 0x70, 0, 50, 100]);
  });
});

describe('transports', () => {
  it('FileTransport ajoute le flux au fichier', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'servelly-')), 'out.bin');
    const t = new FileTransport(path);
    await t.send(Uint8Array.from([1, 2]));
    await t.send(Uint8Array.from([3]));
    expect([...readFileSync(path)]).toEqual([1, 2, 3]);
  });

  it('TcpTransport envoie le flux au port de l’imprimante', async () => {
    const received: number[] = [];
    const server = createServer((s) => s.on('data', (d) => received.push(...d)));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    await new TcpTransport('127.0.0.1', port).send(Uint8Array.from([0x1b, 0x40]));
    await new Promise((r) => setTimeout(r, 50));
    server.close();
    expect(received).toEqual([0x1b, 0x40]);
  });

  it('TcpTransport échoue si l’imprimante est éteinte', async () => {
    await expect(
      new TcpTransport('127.0.0.1', 1, 1000).send(Uint8Array.from([1])),
    ).rejects.toThrow();
  });
});

describe('F11.4 gabarit des rapports X et Z', () => {
  it('titre, rubriques en colonnes, empreinte et duplicata', () => {
    const doc = reportDocument(
      {
        title: 'RAPPORT Z N° 000001',
        subtitle: ['Journée n° 1'],
        sections: [
          { title: 'Ventes', rows: [{ label: 'Additions payées', value: '3', bold: true }] },
        ],
        footer: ['Empreinte : abc'],
        reprint: 'DUPLICATA',
      },
      { name: 'Chez Mama', headerLines: [], footerLines: [] },
      58,
    );
    const text = renderText(doc);
    // Titre en double largeur : coupé à 16 colonnes sur 58 mm
    expect(text).toMatch(/RAPPORT Z N°\s+000001/);
    expect(text).toContain('DUPLICATA');
    expect(text.split('\n').find((l) => l.startsWith('Additions payées'))?.length).toBe(32);
    expect(text).toContain('Empreinte : abc');
    expect(doc.blocks.at(-1)).toEqual({ kind: 'cut' });
  });

  it('F3.8 impulsion du tiroir seule', () => {
    const bytes = Buffer.from(renderEscPos(drawerDocument())).toString('latin1');
    expect(bytes).toContain('\x1bp\x00');
    expect(drawerDocument().blocks).toEqual([{ kind: 'drawer' }]);
  });
});

describe('Lot B — logo imprimé', () => {
  it('GS v 0 centré au-dessus du nom, « [LOGO] » dans l’aperçu', () => {
    const logo = { width: 16, height: 2, data: new Uint8Array([0xff, 0x00, 0x0f, 0xf0]) };
    const doc = receiptDocument(sample, { ...branding, logo }, LABELS_FR, 58);
    expect(renderText(doc).split('\n')[0]?.trim()).toBe('[LOGO]');
    const bytes = Array.from(renderEscPos(doc));
    const at = bytes.findIndex((b, i) => b === 0x1d && bytes[i + 1] === 0x76);
    expect(bytes.slice(at, at + 12)).toEqual([
      0x1d, 0x76, 0x30, 0, 2, 0, 2, 0, 0xff, 0, 0x0f, 0xf0,
    ]);
    // Alignement centré juste avant l'image
    expect(bytes.slice(at - 3, at)).toEqual([0x1b, 0x61, 1]);
  });
});
