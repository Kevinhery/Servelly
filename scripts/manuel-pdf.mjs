// Manuel d'utilisation en PDF : docs/guides/manuel.md (+ images) → docs/guides/manuel.pdf
// Le Markdown devient une page HTML (couverture, sommaire, chapitres), imprimée
// en PDF par le Chromium de Playwright, déjà utilisé pour les tests : aucune
// dépendance de plus.
//   pnpm guides:manuel
import { createRequire } from 'node:module';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps', 'web', 'package.json'));
const { chromium } = require('@playwright/test');
const dir = join(root, 'docs', 'guides');
const font = pathToFileURL(
  join(
    root,
    'apps/web/node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2',
  ),
).href;
const logo = readFileSync(join(root, 'apps/web/public/favicon.svg'), 'utf8');

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) =>
  esc(s)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/«\s/g, '«&nbsp;')
    .replace(/\s([»:;?!])/g, '&nbsp;$1');

/** Markdown simple : titres, paragraphes, listes, tableaux, images, encadrés */
function toHtml(md) {
  const lines = md.replace(/\r/g, '').split('\n');
  const out = [];
  const toc = [];
  let title = '';
  let intro = [];
  let i = 0;
  let inChapter = false;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) {
      i++;
      continue;
    }
    if (l.startsWith('# ')) {
      title = l.slice(2);
      i++;
      continue;
    }
    if (l.startsWith('## ')) {
      if (inChapter) out.push('</section>');
      const id = `c${toc.length + 1}`;
      toc.push({ id, text: l.slice(3) });
      out.push(`<section class="chapter"><h2 id="${id}">${inline(l.slice(3))}</h2>`);
      inChapter = true;
      i++;
      continue;
    }
    const target = inChapter ? out : intro;
    const img = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(l.trim());
    if (img) {
      const src = pathToFileURL(join(dir, img[2])).href;
      target.push(
        `<figure><img src="${src}" alt=""><figcaption>${inline(img[1])}</figcaption></figure>`,
      );
      i++;
      continue;
    }
    if (l.startsWith('>')) {
      const buf = [];
      while (i < lines.length && lines[i].startsWith('>'))
        buf.push(lines[i++].replace(/^>\s?/, ''));
      target.push(`<aside>${inline(buf.join(' '))}</aside>`);
      continue;
    }
    if (l.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        const cells = lines[i++]
          .split('|')
          .slice(1, -1)
          .map((c) => c.trim());
        if (!cells.every((c) => /^-+$/.test(c))) rows.push(cells);
      }
      const [head, ...body] = rows;
      target.push(
        `<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`,
      );
      continue;
    }
    const list = /^(\s*)(-|\d+\.)\s/.exec(l);
    if (list) {
      const ordered = list[2] !== '-';
      const items = [];
      while (i < lines.length && lines[i].trim()) {
        const m = /^(\s*)(-|\d+\.)\s(.*)$/.exec(lines[i]);
        if (m && m[1].length === 0) items.push(m[3]);
        else items[items.length - 1] += ' ' + lines[i].trim();
        i++;
      }
      const tag = ordered ? 'ol' : 'ul';
      target.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join('')}</${tag}>`);
      continue;
    }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !/^(#|!\[|>|\||\s*(-|\d+\.)\s)/.test(lines[i]))
      buf.push(lines[i++].trim());
    target.push(`<p>${inline(buf.join(' '))}</p>`);
  }
  if (inChapter) out.push('</section>');
  return { title, intro: intro.join('\n'), toc, body: out.join('\n') };
}

const { title, intro, toc, body } = toHtml(readFileSync(join(dir, 'manuel.md'), 'utf8'));
const today = new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Servelly — ${esc(title)}</title>
<style>
@font-face { font-family: Manrope; src: url("${font}") format("woff2"); font-weight: 200 800; }
@page { size: A4; margin: 18mm 17mm 20mm; }
@page :first { margin: 0; }
:root { --ink: #10232b; --muted: #5b6b70; --primary: #0f3d4c; --accent: #f2a33a; --line: #e2ddd2; --paper: #fbf9f4; }
* { box-sizing: border-box; }
body { font-family: Manrope, sans-serif; color: var(--ink); font-size: 10.5pt; line-height: 1.55; margin: 0; }
.cover { height: 257mm; display: flex; flex-direction: column; justify-content: space-between; page-break-after: always;
  background: var(--primary); color: var(--paper); padding: 30mm 22mm 24mm; height: 296mm; overflow: hidden; }
.cover .brand { display: flex; align-items: center; gap: 12px; font-size: 20pt; font-weight: 800; letter-spacing: -0.01em; }
.cover .brand svg { width: 46px; height: 46px; }
.cover h1 { font-size: 40pt; line-height: 1.05; margin: 0 0 10mm; font-weight: 800; letter-spacing: -0.02em; }
.cover .tag { color: var(--accent); font-size: 14pt; font-weight: 700; margin-bottom: 8mm; }
.cover .lead { font-size: 12pt; max-width: 135mm; opacity: .9; }
.cover .lead p { margin: 0 0 3mm; }
.cover .lead aside { border: 0; background: rgba(255,255,255,.08); color: var(--paper); }
.cover .mods { display: flex; gap: 6mm; font-size: 10pt; }
.cover .mods div { border-top: 2px solid var(--accent); padding-top: 3mm; width: 45mm; }
.cover .mods b { display: block; font-size: 12pt; }
.cover .foot { font-size: 9pt; opacity: .7; }
.toc { page-break-after: always; }
.toc h2 { border: 0; }
.toc ol { list-style: none; padding: 0; columns: 1; }
.toc li { display: flex; border-bottom: 1px dotted var(--line); padding: 1.5mm 0; font-size: 10.5pt; }
.toc a { color: var(--ink); text-decoration: none; flex: 1; }
.toc .n { color: var(--muted); }
h2 { font-size: 19pt; font-weight: 800; color: var(--primary); margin: 0 0 5mm; padding-bottom: 3mm; border-bottom: 3px solid var(--accent);
  letter-spacing: -0.01em; page-break-after: avoid; }
.chapter { page-break-before: always; }
p { margin: 0 0 3.2mm; }
p:has(+ figure), ol:has(+ figure) { page-break-after: avoid; }
ul, ol { margin: 0 0 4mm; padding-left: 6mm; }
li { margin-bottom: 1.6mm; }
strong { font-weight: 700; color: #0b2a35; }
figure { margin: 3mm 0 6mm; page-break-inside: avoid; }
figure img { width: 100%; border: 1px solid var(--line); border-radius: 6px; display: block; }
figcaption { font-size: 8.5pt; color: var(--muted); margin-top: 1.5mm; text-align: center; }
aside { background: #fdf3e3; border-left: 4px solid var(--accent); padding: 3mm 4mm; margin: 0 0 5mm; border-radius: 0 6px 6px 0; font-size: 10pt;
  page-break-inside: avoid; }
table { width: 100%; border-collapse: collapse; margin: 2mm 0 6mm; font-size: 9.5pt; page-break-inside: avoid; }
th { background: var(--primary); color: var(--paper); text-align: left; font-weight: 700; padding: 2.4mm 3mm; }
td { padding: 2.4mm 3mm; border-bottom: 1px solid var(--line); vertical-align: top; }
tr:nth-child(even) td { background: #f6f3ec; }
code { font-family: Consolas, monospace; font-size: 9pt; background: #f1ede4; padding: 0 1mm; border-radius: 3px; }
</style></head><body>
<div class="cover">
  <div class="brand">${logo}Servelly</div>
  <div>
    <div class="tag">Servez mieux, gérez simplement</div>
    <h1>${esc(title)}</h1>
    <div class="lead">${intro}</div>
  </div>
  <div>
    <div class="mods"><div><b>Servelly Table</b>Restaurant</div><div><b>Servelly Bar</b>Bar et lounge</div><div><b>Servelly Stay</b>Hôtel</div></div>
    <p class="foot">Édition de ${today}</p>
  </div>
</div>
<div class="toc"><h2>Sommaire</h2><ol>${toc.map((t) => `<li><a href="#${t.id}">${inline(t.text)}</a><span class="n" data-n="${t.id}"></span></li>`).join('')}</ol></div>
${body}
</body></html>`;

const htmlPath = join(dir, '.manuel.html');
writeFileSync(htmlPath, html);
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'networkidle' });
const pdfOptions = {
  format: 'A4',
  printBackground: true,
  preferCSSPageSize: true,
  displayHeaderFooter: true,
  headerTemplate: '<span></span>',
  footerTemplate:
    '<div style="width:100%;font-family:sans-serif;font-size:8px;color:#5b6b70;padding:0 17mm;display:flex;justify-content:space-between"><span>Servelly — Manuel d\'utilisation</span><span class="pageNumber"></span></div>',
};
const countPages = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
// Numéros du sommaire : chaque chapitre commence sur une nouvelle page ; on
// imprime chaque chapitre seul pour compter ses pages.
let next =
  1 +
  countPages(
    await page
      .evaluate(() =>
        document.querySelectorAll('.chapter').forEach((c) => (c.style.display = 'none')),
      )
      .then(() => page.pdf(pdfOptions)),
  );
const numbers = {};
for (const { id } of toc) {
  await page.evaluate((id) => {
    document.querySelectorAll('.cover,.toc,.chapter').forEach((c) => (c.style.display = 'none'));
    const c = document.getElementById(id).parentElement;
    c.style.display = '';
    c.style.pageBreakBefore = 'auto';
  }, id);
  numbers[id] = next;
  next += countPages(await page.pdf(pdfOptions));
}
await page.evaluate((numbers) => {
  document.querySelectorAll('.cover,.toc,.chapter').forEach((c) => {
    c.style.display = '';
    c.style.pageBreakBefore = '';
  });
  document.querySelectorAll('[data-n]').forEach((e) => (e.textContent = numbers[e.dataset.n]));
}, numbers);
await page.pdf({ ...pdfOptions, path: join(dir, 'manuel.pdf') });
await browser.close();
rmSync(htmlPath);
console.log('docs/guides/manuel.pdf', next - 1, 'pages');
