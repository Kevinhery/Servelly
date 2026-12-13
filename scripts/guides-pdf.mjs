// E14 (L5) — guides PDF à partir des fichiers Markdown de docs/guides.
// Petit convertisseur (titres, paragraphes, listes, tableaux, gras, code) avec
// pdfkit, déjà utilisé par le serveur : aucune dépendance de plus.
//   pnpm guides:pdf
import { createRequire } from 'node:module';
import { createWriteStream, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'packages', 'server', 'package.json'));
const PDFDocument = require('pdfkit');
const dir = join(root, 'docs', 'guides');

const ACCENT = '#0f766e';
const TEXT = '#1f2937';
const MUTED = '#6b7280';
const MARGIN = 56;

/** Morceaux de texte avec gras (**…**) et code (`…`) */
function spans(text) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push({ t: text.slice(last, m.index), f: 'Helvetica' });
    const s = m[0];
    out.push(
      s.startsWith('**')
        ? { t: s.slice(2, -2), f: 'Helvetica-Bold' }
        : { t: s.slice(1, -1), f: 'Courier' },
    );
    last = m.index + s.length;
  }
  if (last < text.length) out.push({ t: text.slice(last), f: 'Helvetica' });
  return out.map((s) => ({ ...s, t: s.t.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') }));
}

function rich(doc, text, x, options = {}) {
  const parts = spans(text);
  // pdfkit : la largeur se donne au premier morceau seulement, les suivants continuent la ligne
  parts.forEach((p, i) => {
    const continued = i < parts.length - 1;
    doc.font(p.f);
    if (i === 0) doc.text(p.t, x, doc.y, { ...options, continued });
    else doc.text(p.t, { continued });
  });
}

function table(doc, rows) {
  const width = doc.page.width - 2 * MARGIN;
  const cols = rows[0].length;
  const widths = cols === 2 ? [width * 0.42, width * 0.58] : Array(cols).fill(width / cols);
  const plain = (s) => s.replace(/\*\*|`/g, '');
  rows.forEach((row, r) => {
    doc.fontSize(9.5);
    const heights = row.map((c, i) =>
      doc.font(r === 0 ? 'Helvetica-Bold' : 'Helvetica').heightOfString(plain(c), {
        width: widths[i] - 10,
      }),
    );
    const h = Math.max(...heights) + 10;
    if (doc.y + h > doc.page.height - MARGIN) doc.addPage();
    const y = doc.y;
    if (r === 0) doc.rect(MARGIN, y, width, h).fill('#e6f2f1');
    let x = MARGIN;
    row.forEach((c, i) => {
      doc
        .fillColor(TEXT)
        .font(r === 0 ? 'Helvetica-Bold' : 'Helvetica')
        .text(plain(c), x + 5, y + 5, { width: widths[i] - 10 });
      x += widths[i];
    });
    doc
      .moveTo(MARGIN, y + h)
      .lineTo(MARGIN + width, y + h)
      .strokeColor('#d1d5db')
      .lineWidth(0.5)
      .stroke();
    doc.x = MARGIN;
    doc.y = y + h;
  });
  doc.moveDown(0.6);
}

function render(markdown, file) {
  const doc = new PDFDocument({ size: 'A4', margin: MARGIN, bufferPages: true });
  doc.pipe(createWriteStream(file));
  const lines = markdown.replace(/\r/g, '').split('\n');
  let title = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (line.startsWith('# ')) {
      title = line.slice(2);
      doc.fillColor(ACCENT).font('Helvetica-Bold').fontSize(24).text('Servelly', MARGIN);
      doc.fillColor(TEXT).fontSize(20).text(title).moveDown(0.6);
    } else if (line.startsWith('## ')) {
      if (doc.y > doc.page.height - 160) doc.addPage();
      doc.moveDown(0.5).fillColor(ACCENT).font('Helvetica-Bold').fontSize(14);
      doc.text(line.slice(3), MARGIN).moveDown(0.3);
    } else if (line.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        const cells = lines[i]
          .split('|')
          .slice(1, -1)
          .map((c) => c.trim());
        if (!cells.every((c) => /^-+$/.test(c))) rows.push(cells);
        i++;
      }
      i--;
      table(doc, rows);
    } else if (/^(\d+\.|-) /.test(line)) {
      // Élément de liste (avec ses lignes de suite indentées)
      let text = line.replace(/^(\d+\.|-) /, '');
      const bullet = /^\d+\./.test(line) ? line.split(' ')[0] : '•';
      while (i + 1 < lines.length && /^ {2,}\S/.test(lines[i + 1])) text += ` ${lines[++i].trim()}`;
      doc.fillColor(TEXT).fontSize(11).font('Helvetica-Bold');
      const y = doc.y;
      doc.text(bullet, MARGIN + 6, y, { width: 18 });
      doc.y = y;
      rich(doc, text, MARGIN + 26, { width: doc.page.width - 2 * MARGIN - 26, lineGap: 2 });
      doc.moveDown(0.25);
    } else {
      let text = line;
      while (i + 1 < lines.length && lines[i + 1].trim() && !/^(#|\||\d+\. |- )/.test(lines[i + 1]))
        text += ` ${lines[++i].trim()}`;
      doc.fillColor(TEXT).fontSize(11);
      rich(doc, text, MARGIN, { width: doc.page.width - 2 * MARGIN, lineGap: 2 });
      doc.moveDown(0.5);
    }
  }
  // Pied de page : titre et numéro de page
  const range = doc.bufferedPageRange();
  for (let p = 0; p < range.count; p++) {
    doc.switchToPage(p);
    doc.page.margins.bottom = 0;
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(MUTED)
      .text(
        `Servelly · ${title} · page ${p + 1} sur ${range.count}`,
        MARGIN,
        doc.page.height - 36,
        {
          width: doc.page.width - 2 * MARGIN,
          align: 'center',
          lineBreak: false,
        },
      );
  }
  doc.end();
}

// Le manuel illustré a son propre script (pnpm guides:manuel)
for (const name of readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'manuel.md')) {
  const out = join(dir, name.replace(/\.md$/, '.pdf'));
  render(readFileSync(join(dir, name), 'utf8'), out);
  console.warn(`${out}`);
}
